import { isMomoContentUuid } from "../../../../momo-content-ai-contract.ts";
import {
  VEROXA_PRIVATE_MEDIA_ASSESSMENT_MAX_DIMENSION,
  VEROXA_PRIVATE_MEDIA_ASSESSMENT_MAX_SOURCE_BYTES,
  VEROXA_PRIVATE_MEDIA_ASSESSMENT_MIN_DIMENSION,
  VEROXA_PRIVATE_MEDIA_ASSESSMENT_MIN_SOURCE_BYTES,
  VEROXA_PRIVATE_MEDIA_MIME_TYPES,
  type VeroxaPrivateMediaMimeType,
} from "../../../../veroxa-private-media-assessment.ts";

export const momoUploadReadyWakeCanonicalBody = '{"schemaVersion":1}';
export const momoUploadReadyWakeContext =
  "veroxa:momo-upload-ready:v1\nPOST\n/api/internal/momo/upload-ready";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const SHA256 = /^[0-9a-f]{64}$/u;
const HMAC = /^[0-9a-f]{64}$/u;
const MAX_WAKE_BYTES = 1_024;
const EXACT_WAKE_JSON =
  /^\{[\t\n\r ]*"schemaVersion"[\t\n\r ]*:[\t\n\r ]*1[\t\n\r ]*\}$/u;

export type MomoUploadReadyStage =
  | "assessment"
  | "association"
  | "image"
  | "ready";

export type MomoUploadReadyImageCandidateStatus =
  | "reserved"
  | "provider_running"
  | "pending_review"
  | "approved"
  | "rejected"
  | "failed";

export function momoUploadReadyBoundImageAction(
  status: MomoUploadReadyImageCandidateStatus,
): "resume_provider" | "provider_review" | "reconcile_database" {
  if (status === "reserved") return "resume_provider";
  if (status === "provider_running") return "provider_review";
  return "reconcile_database";
}

export type MomoUploadReadyClaim = {
  workflowId: string;
  workflowState: "leased";
  workflowStage: MomoUploadReadyStage;
  restaurantId: string;
  assetId: string;
  processingAssetId: string | null;
  rightsId: string;
  instructionId: string;
  intakeId: string;
  actorId: string;
  sourceStoragePath: string;
  sourceStorageObjectId: string;
  sourceStorageObjectVersion: string;
  sourceMimeType: VeroxaPrivateMediaMimeType;
  sourceFileSize: number;
  sourceWidth: number;
  sourceHeight: number;
  sourceContentSha256: string;
  assessmentRequestHash: string;
  assessmentIdempotencyHash: string;
  assessmentId: string | null;
  associationId: string | null;
  contentAiRunId: string | null;
  contentAiRequestHash: string | null;
  imageCandidateId: string | null;
  imageRequestHash: string | null;
  imageIdempotencyHash: string | null;
  readyPackageId: string | null;
  leaseToken: string;
  stageAttemptCount: number;
};

export type MomoUploadReadyTransition = {
  workflowId: string;
  state: "pending" | "retry_wait" | "completed" | "dead_letter";
  stage: MomoUploadReadyStage;
  assessmentId: string | null;
  associationId: string | null;
  contentAiRunId: string | null;
  imageCandidateId: string | null;
  readyPackageId: string | null;
  nextAttemptAt: string | null;
  externalWriteAllowed: false;
};

export type MomoUploadReadyDependencies = {
  configured: boolean;
  wakeHmacSecret: string;
  randomUUID(): string;
  claim(input: {
    wakeNonce: string;
    signedAtMs: number;
    leaseToken: string;
  }): Promise<unknown>;
  runAssessment(claim: MomoUploadReadyClaim): Promise<unknown>;
  runAssociation(claim: MomoUploadReadyClaim): Promise<unknown>;
  runImage(claim: MomoUploadReadyClaim): Promise<unknown>;
  runReady(claim: MomoUploadReadyClaim): Promise<unknown>;
  fail(input: {
    workflowId: string;
    leaseToken: string;
    stage: MomoUploadReadyStage;
    errorCode: string;
    retryable: boolean;
  }): Promise<unknown>;
};

export class MomoUploadReadyStageError extends Error {
  readonly code: string;
  readonly retryable: boolean;

  constructor(code: string, retryable: boolean) {
    super(code);
    this.name = "MomoUploadReadyStageError";
    this.code = code;
    this.retryable = retryable;
  }
}

class WakeRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length &&
    actual.every((key, index) => key === expected[index]);
}

function noStore(body: Record<string, unknown>, status: number): Response {
  return Response.json(body, {
    status,
    headers: {
      "cache-control": "no-store, max-age=0",
      "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
      "x-content-type-options": "nosniff",
    },
  });
}

function hexBytes(value: string): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(new ArrayBuffer(value.length / 2));
  for (let index = 0; index < value.length; index += 2) {
    result[index / 2] = Number.parseInt(value.slice(index, index + 2), 16);
  }
  return result;
}

async function boundedText(request: Request): Promise<string | null> {
  const header = request.headers.get("content-length");
  const declared = header === null ? null : Number(header);
  if (declared !== null && (!Number.isSafeInteger(declared) || declared < 0 ||
    declared > MAX_WAKE_BYTES) || !request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array)) return null;
      total += value.byteLength;
      if (total > MAX_WAKE_BYTES) {
        await reader.cancel("request_too_large");
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
  if (total < 2 || (declared !== null && declared !== total)) return null;
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

async function verifiedWake(
  request: Request,
  secret: string,
): Promise<{ wakeNonce: string; signedAtMs: number }> {
  if (request.method !== "POST") {
    throw new WakeRequestError("method_not_allowed", 405);
  }
  const url = new URL(request.url);
  if (url.pathname !== "/api/internal/momo/upload-ready" || url.search ||
    url.hash || !/^application\/json(?:[\t ]*;|$)/iu.test(
      request.headers.get("content-type")?.trim() || "",
    )) throw new WakeRequestError("invalid_request", 400);
  const raw = await boundedText(request);
  if (!raw) throw new WakeRequestError("invalid_request", 400);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new WakeRequestError("invalid_request", 400);
  }
  if (!EXACT_WAKE_JSON.test(raw) || !isRecord(body) ||
    !exactKeys(body, ["schemaVersion"]) || body.schemaVersion !== 1) {
    throw new WakeRequestError("invalid_request", 400);
  }
  const timestampText =
    request.headers.get("x-veroxa-upload-ready-timestamp-ms")?.trim() || "";
  const nonce =
    request.headers.get("x-veroxa-upload-ready-nonce")?.trim() || "";
  const signature =
    request.headers.get("x-veroxa-upload-ready-signature")?.trim() || "";
  const timestamp = Number(timestampText);
  if (!/^\d{13}$/u.test(timestampText) || !Number.isSafeInteger(timestamp) ||
    Math.abs(Date.now() - timestamp) > 60_000 || !UUID.test(nonce) ||
    !HMAC.test(signature) || !HMAC.test(secret)) {
    throw new WakeRequestError("upload_ready_access_required", 403);
  }
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      hexBytes(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const message = new TextEncoder().encode(
      `${momoUploadReadyWakeContext}\n${timestampText}\n${nonce}\n${momoUploadReadyWakeCanonicalBody}`,
    );
    if (!await crypto.subtle.verify(
      "HMAC",
      key,
      hexBytes(signature),
      message,
    )) throw new Error("invalid_signature");
  } catch {
    throw new WakeRequestError("upload_ready_access_required", 403);
  }
  return { wakeNonce: nonce.toLowerCase(), signedAtMs: timestamp };
}

function safeInteger(value: unknown): number | null {
  const numeric = typeof value === "string" && /^\d{1,16}$/u.test(value)
    ? Number(value)
    : value;
  return typeof numeric === "number" && Number.isSafeInteger(numeric)
    ? numeric
    : null;
}

function uuidOrNull(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string" && isMomoContentUuid(value)
    ? value.toLowerCase()
    : undefined;
}

function shaOrNull(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string" && SHA256.test(value)
    ? value
    : undefined;
}

function parseClaim(
  value: unknown,
  expectedLeaseToken: string,
): MomoUploadReadyClaim | null {
  if (Array.isArray(value) && value.length !== 1) return null;
  const row = Array.isArray(value) ? value[0] : value;
  const keys = [
    "workflow_id", "workflow_state", "workflow_stage", "restaurant_id",
    "asset_id", "processing_asset_id", "rights_id", "instruction_id",
    "intake_id", "actor_id", "source_storage_path",
    "source_storage_object_id", "source_storage_object_version",
    "source_mime_type", "source_file_size", "source_width", "source_height",
    "source_content_sha256", "assessment_request_hash",
    "assessment_idempotency_hash", "assessment_id", "association_id",
    "content_ai_run_id", "content_ai_request_hash", "image_candidate_id",
    "image_request_hash", "image_idempotency_hash", "ready_package_id",
    "lease_token", "stage_attempt_count", "external_write_allowed",
  ];
  if (!isRecord(row) || !exactKeys(row, keys)) return null;
  const normalizedUuid = (candidate: unknown): string =>
    typeof candidate === "string" ? candidate.toLowerCase() : "";
  const workflowId = normalizedUuid(row.workflow_id);
  const restaurantId = normalizedUuid(row.restaurant_id);
  const assetId = normalizedUuid(row.asset_id);
  const rightsId = normalizedUuid(row.rights_id);
  const instructionId = normalizedUuid(row.instruction_id);
  const intakeId = normalizedUuid(row.intake_id);
  const actorId = normalizedUuid(row.actor_id);
  const storageObjectId = normalizedUuid(row.source_storage_object_id);
  const leaseToken = normalizedUuid(row.lease_token);
  const processingAssetId = uuidOrNull(row.processing_asset_id);
  const assessmentId = uuidOrNull(row.assessment_id);
  const associationId = uuidOrNull(row.association_id);
  const contentAiRunId = uuidOrNull(row.content_ai_run_id);
  const imageCandidateId = uuidOrNull(row.image_candidate_id);
  const readyPackageId = uuidOrNull(row.ready_package_id);
  const contentAiRequestHash = shaOrNull(row.content_ai_request_hash);
  const imageRequestHash = shaOrNull(row.image_request_hash);
  const imageIdempotencyHash = shaOrNull(row.image_idempotency_hash);
  const fileSize = safeInteger(row.source_file_size);
  const width = safeInteger(row.source_width);
  const height = safeInteger(row.source_height);
  const attempt = safeInteger(row.stage_attempt_count);
  const stage = row.workflow_stage;
  if (![workflowId, restaurantId, assetId, rightsId, instructionId, intakeId,
    actorId, storageObjectId, leaseToken].every(isMomoContentUuid) ||
    leaseToken !== expectedLeaseToken || row.workflow_state !== "leased" ||
    typeof stage !== "string" ||
    !["assessment", "association", "image"].includes(stage) ||
    processingAssetId === undefined || assessmentId === undefined ||
    associationId === undefined || contentAiRunId === undefined ||
    imageCandidateId === undefined || readyPackageId === undefined ||
    contentAiRequestHash === undefined || imageRequestHash === undefined ||
    imageIdempotencyHash === undefined ||
    typeof row.source_storage_path !== "string" ||
    row.source_storage_path.length < 40 ||
    row.source_storage_path.length > 500 ||
    !new RegExp(
      `^restaurants/${restaurantId}/uploads/[0-9]{4}/(0[1-9]|1[0-2])/` +
        "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-" +
        "[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.(jpg|jpeg|png|webp)$",
      "u",
    ).test(row.source_storage_path) ||
    typeof row.source_storage_object_version !== "string" ||
    row.source_storage_object_version.length < 1 ||
    row.source_storage_object_version.length > 200 ||
    !VEROXA_PRIVATE_MEDIA_MIME_TYPES.includes(
      row.source_mime_type as VeroxaPrivateMediaMimeType,
    ) || fileSize === null ||
    fileSize < VEROXA_PRIVATE_MEDIA_ASSESSMENT_MIN_SOURCE_BYTES ||
    fileSize > VEROXA_PRIVATE_MEDIA_ASSESSMENT_MAX_SOURCE_BYTES ||
    width === null || width < VEROXA_PRIVATE_MEDIA_ASSESSMENT_MIN_DIMENSION ||
    width > VEROXA_PRIVATE_MEDIA_ASSESSMENT_MAX_DIMENSION ||
    height === null || height < VEROXA_PRIVATE_MEDIA_ASSESSMENT_MIN_DIMENSION ||
    height > VEROXA_PRIVATE_MEDIA_ASSESSMENT_MAX_DIMENSION ||
    typeof row.source_content_sha256 !== "string" ||
    !SHA256.test(row.source_content_sha256) ||
    typeof row.assessment_request_hash !== "string" ||
    !SHA256.test(row.assessment_request_hash) ||
    typeof row.assessment_idempotency_hash !== "string" ||
    !SHA256.test(row.assessment_idempotency_hash) || attempt === null ||
    attempt < 1 || attempt > 10 || row.external_write_allowed !== false) {
    return null;
  }
  const imageIdentityComplete = imageCandidateId !== null &&
    imageRequestHash !== null && imageIdempotencyHash !== null;
  const imageIdentityEmpty = imageCandidateId === null &&
    imageRequestHash === null && imageIdempotencyHash === null;
  const stageEvidenceValid = stage === "assessment"
    ? assessmentId === null && associationId === null &&
      contentAiRunId === null && processingAssetId === null &&
      contentAiRequestHash === null && imageIdentityEmpty &&
      readyPackageId === null
    : stage === "association"
      ? assessmentId !== null && associationId === null &&
        contentAiRunId === null && processingAssetId === null &&
        contentAiRequestHash === null && imageIdentityEmpty &&
        readyPackageId === null
      : assessmentId !== null && associationId !== null &&
        contentAiRunId !== null && processingAssetId !== null &&
        contentAiRequestHash !== null &&
        (imageIdentityEmpty || imageIdentityComplete) &&
        readyPackageId === null;
  if (!stageEvidenceValid) return null;
  return {
    workflowId,
    workflowState: "leased",
    workflowStage: stage as MomoUploadReadyStage,
    restaurantId,
    assetId,
    processingAssetId,
    rightsId,
    instructionId,
    intakeId,
    actorId,
    sourceStoragePath: row.source_storage_path,
    sourceStorageObjectId: storageObjectId,
    sourceStorageObjectVersion: row.source_storage_object_version,
    sourceMimeType: row.source_mime_type as VeroxaPrivateMediaMimeType,
    sourceFileSize: fileSize,
    sourceWidth: width,
    sourceHeight: height,
    sourceContentSha256: row.source_content_sha256,
    assessmentRequestHash: row.assessment_request_hash,
    assessmentIdempotencyHash: row.assessment_idempotency_hash,
    assessmentId,
    associationId,
    contentAiRunId,
    contentAiRequestHash,
    imageCandidateId,
    imageRequestHash,
    imageIdempotencyHash,
    readyPackageId,
    leaseToken,
    stageAttemptCount: attempt,
  };
}

function parseTransition(
  value: unknown,
  claim: MomoUploadReadyClaim,
): MomoUploadReadyTransition | null {
  if (Array.isArray(value) && value.length !== 1) return null;
  const row = Array.isArray(value) ? value[0] : value;
  const keys = [
    "workflow_id", "workflow_state", "workflow_stage", "assessment_id",
    "association_id", "content_ai_run_id", "processing_asset_id",
    "content_ai_request_hash", "image_candidate_id", "ready_package_id",
    "next_attempt_at", "external_write_allowed",
  ];
  if (!isRecord(row) || !exactKeys(row, keys)) return null;
  const workflowId = typeof row.workflow_id === "string"
    ? row.workflow_id.toLowerCase()
    : "";
  const state = row.workflow_state;
  const stage = row.workflow_stage;
  const assessmentId = uuidOrNull(row.assessment_id);
  const associationId = uuidOrNull(row.association_id);
  const contentAiRunId = uuidOrNull(row.content_ai_run_id);
  const processingAssetId = uuidOrNull(row.processing_asset_id);
  const contentAiRequestHash = shaOrNull(row.content_ai_request_hash);
  const imageCandidateId = uuidOrNull(row.image_candidate_id);
  const readyPackageId = uuidOrNull(row.ready_package_id);
  const nextAttemptAt = row.next_attempt_at === null
    ? null
    : typeof row.next_attempt_at === "string" &&
        !Number.isNaN(Date.parse(row.next_attempt_at))
      ? row.next_attempt_at
      : undefined;
  if (workflowId !== claim.workflowId || typeof state !== "string" ||
    typeof stage !== "string" ||
    !["pending", "retry_wait", "completed", "dead_letter"].includes(
      state,
    ) || !["assessment", "association", "image", "ready"].includes(
      stage,
    ) || assessmentId === undefined || associationId === undefined ||
    contentAiRunId === undefined || processingAssetId === undefined ||
    contentAiRequestHash === undefined || imageCandidateId === undefined ||
    readyPackageId === undefined || nextAttemptAt === undefined ||
    row.external_write_allowed !== false) return null;
  if ((state === "completed") !== (readyPackageId !== null) ||
    ((state === "completed") !== (stage === "ready")) ||
    (state === "retry_wait") !== (nextAttemptAt !== null)) return null;
  const stageEvidenceValid = stage === "assessment"
    ? assessmentId === null && associationId === null &&
      contentAiRunId === null && processingAssetId === null &&
      contentAiRequestHash === null && imageCandidateId === null &&
      readyPackageId === null
    : stage === "association"
      ? assessmentId !== null && associationId === null &&
        contentAiRunId === null && processingAssetId === null &&
        contentAiRequestHash === null && imageCandidateId === null &&
        readyPackageId === null
      : stage === "image"
        ? assessmentId !== null && associationId !== null &&
          contentAiRunId !== null && processingAssetId !== null &&
          contentAiRequestHash !== null && readyPackageId === null
        : assessmentId !== null && associationId !== null &&
          contentAiRunId !== null && processingAssetId !== null &&
          contentAiRequestHash !== null && imageCandidateId !== null &&
          readyPackageId !== null;
  if (!stageEvidenceValid) return null;
  return {
    workflowId,
    state: state as MomoUploadReadyTransition["state"],
    stage: stage as MomoUploadReadyStage,
    assessmentId,
    associationId,
    contentAiRunId,
    imageCandidateId,
    readyPackageId,
    nextAttemptAt,
    externalWriteAllowed: false,
  };
}

function processingFailure(error: unknown): MomoUploadReadyStageError {
  return error instanceof MomoUploadReadyStageError
    ? error
    : new MomoUploadReadyStageError(
      "upload_ready_stage_internal_unavailable",
      true,
    );
}

export function createMomoUploadReadyHandler(
  dependencies: MomoUploadReadyDependencies,
): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
    let wake: { wakeNonce: string; signedAtMs: number };
    try {
      wake = await verifiedWake(request, dependencies.wakeHmacSecret);
    } catch (error) {
      if (error instanceof WakeRequestError) {
        return noStore({ error: error.message }, error.status);
      }
      return noStore({ error: "invalid_request" }, 400);
    }
    if (!dependencies.configured) {
      return noStore({ error: "upload_ready_unavailable" }, 503);
    }
    const leaseToken = dependencies.randomUUID().toLowerCase();
    if (!isMomoContentUuid(leaseToken)) {
      return noStore({ error: "upload_ready_unavailable" }, 503);
    }
    let rawClaim: unknown;
    try {
      rawClaim = await dependencies.claim({ ...wake, leaseToken });
    } catch {
      return noStore({ error: "upload_ready_claim_unavailable" }, 503);
    }
    if (rawClaim === null || rawClaim === undefined ||
      (Array.isArray(rawClaim) && rawClaim.length === 0)) {
      return noStore({ status: "idle", externalWriteAllowed: false }, 200);
    }
    const claim = parseClaim(rawClaim, leaseToken);
    if (!claim) {
      return noStore({ error: "upload_ready_claim_invalid" }, 503);
    }

    let rawTransition: unknown;
    try {
      if (claim.workflowStage === "assessment") {
        rawTransition = await dependencies.runAssessment(claim);
      } else if (claim.workflowStage === "association") {
        rawTransition = await dependencies.runAssociation(claim);
      } else if (claim.workflowStage === "image") {
        rawTransition = await dependencies.runImage(claim);
      } else {
        rawTransition = await dependencies.runReady(claim);
      }
    } catch (error) {
      const failure = processingFailure(error);
      let recorded: unknown;
      try {
        recorded = await dependencies.fail({
          workflowId: claim.workflowId,
          leaseToken: claim.leaseToken,
          stage: claim.workflowStage,
          errorCode: failure.code,
          retryable: failure.retryable,
        });
      } catch {
        return noStore({ error: "upload_ready_failure_recording_uncertain" }, 503);
      }
      const transition = parseTransition(recorded, claim);
      if (!transition ||
        (!failure.retryable && transition.state !== "dead_letter") ||
        (failure.retryable && transition.state !== "retry_wait" &&
          transition.state !== "dead_letter")) {
        return noStore({ error: "upload_ready_failure_recording_invalid" }, 503);
      }
      return noStore({
        workflowId: transition.workflowId,
        status: transition.state,
        stage: transition.stage,
        errorCode: failure.code,
        nextAttemptAt: transition.nextAttemptAt,
        externalWriteAllowed: false,
      }, transition.state === "retry_wait" ? 202 : 409);
    }

    const transition = parseTransition(rawTransition, claim);
    if (!transition) {
      return noStore({ error: "upload_ready_transition_invalid" }, 503);
    }
    return noStore({
      workflowId: transition.workflowId,
      status: transition.state,
      stage: transition.stage,
      readyPackageId: transition.readyPackageId,
      nextAttemptAt: transition.nextAttemptAt,
      externalWriteAllowed: false,
    }, transition.state === "completed" ? 200 : 202);
  };
}
