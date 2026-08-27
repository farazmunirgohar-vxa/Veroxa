import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  createVeroxaPrivateMediaAssessmentHandler,
  type VeroxaPrivateMediaAssessmentReservation,
} from "../../../media/assessment/core.ts";
import {
  createMomoMediaAiPostHandler,
  type MomoMediaAiProviderUsage,
  type MomoMediaAiReservation,
  type MomoMediaAiReserveInput,
} from "../../../team/media-ai/improve/core.ts";
import {
  inspectMomoImageBytesFully,
  momoBytesSha256,
} from "../../../../momo-image-bytes.ts";
import {
  isMomoMediaAiUuid,
  momoReadyMediaAiAutomaticAttemptScope,
} from "../../../../momo-media-ai-contract.ts";
import { verifyMomoMediaAiOpenAiAccess } from
  "../../../../momo-media-ai-openai-access.ts";
import {
  VEROXA_PRIVATE_MEDIA_ASSESSMENT_MAX_DIMENSION,
  VEROXA_PRIVATE_MEDIA_ASSESSMENT_MAX_SOURCE_BYTES,
  VEROXA_PRIVATE_MEDIA_ASSESSMENT_MIN_DIMENSION,
  VEROXA_PRIVATE_MEDIA_ASSESSMENT_MIN_SOURCE_BYTES,
  VEROXA_PRIVATE_MEDIA_ASSESSMENT_RESERVED_MICROUSD,
  VEROXA_PRIVATE_MEDIA_MIME_TYPES,
  parseVeroxaPrivateMediaAssessment,
  type VeroxaMediaEvidenceClass,
  type VeroxaPrivateMediaMimeType,
} from "../../../../veroxa-private-media-assessment.ts";
import {
  createVeroxaPrivateMediaStorageImageDecoder,
} from "../../../../veroxa-private-media-supabase-image-decode.ts";
import {
  createMomoUploadReadyHandler,
  momoUploadReadyBoundImageAction,
  MomoUploadReadyStageError,
  type MomoUploadReadyClaim,
} from "./core.ts";

export const runtime = "edge";

const OPENAI_RESPONSES_URL = "https://api.openai.com/v1/responses";
const OPENAI_IMAGE_EDIT_URL = "https://api.openai.com/v1/images/edits";
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const SHA256 = /^[0-9a-f]{64}$/u;
const RESPONSE_ID = /^resp_[A-Za-z0-9_-]{8,195}$/u;
const HMAC_SECRET = /^[0-9a-f]{64}$/u;
const openAiKey = process.env.OPENAI_API_KEY?.trim() || "";
const wakeHmacSecret =
  process.env.VEROXA_MOMO_CONTENT_AI_DISPATCH_HMAC_SECRET?.trim() || "";

type RpcRow = Record<string, unknown>;

function serverSupabaseConfig(): { url: string; secretKey: string } | null {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim() || "";
  if (!rawUrl || !secretKey.startsWith("sb_secret_")) return null;
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:" || !url.hostname.endsWith(".supabase.co") ||
      url.username || url.password || url.port ||
      (url.pathname !== "/" && url.pathname !== "") || url.search ||
      url.hash) return null;
    return { url: url.origin, secretKey };
  } catch {
    return null;
  }
}

function adminClient(
  config: { url: string; secretKey: string } | null,
): SupabaseClient | null {
  return config
    ? createClient(config.url, config.secretKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
      global: {
        headers: {
          "x-veroxa-server-purpose": "momo-upload-ready-coordinator-v1",
        },
      },
    })
    : null;
}

function firstRow(value: unknown): RpcRow | null {
  const row = Array.isArray(value) ? value[0] : value;
  return typeof row === "object" && row !== null && !Array.isArray(row)
    ? row as RpcRow
    : null;
}

function optionalUuid(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  return typeof value === "string" && UUID.test(value)
    ? value.toLowerCase()
    : undefined;
}

function assessmentReservation(
  value: unknown,
): VeroxaPrivateMediaAssessmentReservation {
  const row = firstRow(value);
  const status = row?.assessment_status;
  const sourceMimeType = row?.source_mime_type;
  const evidenceClass = row?.evidence_class;
  const reused = optionalUuid(row?.reused_from_assessment_id);
  const responseId = row?.provider_response_id === null ||
      row?.provider_response_id === undefined
    ? null
    : typeof row.provider_response_id === "string" &&
        RESPONSE_ID.test(row.provider_response_id)
      ? row.provider_response_id
      : undefined;
  const outputSha256 = row?.output_sha256 === null ||
      row?.output_sha256 === undefined
    ? null
    : typeof row.output_sha256 === "string" && SHA256.test(row.output_sha256)
      ? row.output_sha256
      : undefined;
  const output = row?.output_payload === null ||
      row?.output_payload === undefined
    ? null
    : parseVeroxaPrivateMediaAssessment(row.output_payload);
  const size = Number(row?.source_file_size);
  const width = Number(row?.source_width);
  const height = Number(row?.source_height);
  if (!row || typeof row.assessment_id !== "string" ||
    !UUID.test(row.assessment_id) ||
    typeof status !== "string" ||
    !["reserved", "provider_running", "completed", "failed"].includes(status) ||
    typeof row.request_hash !== "string" ||
    !SHA256.test(row.request_hash) ||
    typeof row.source_storage_path !== "string" ||
    typeof row.source_storage_object_id !== "string" ||
    !UUID.test(row.source_storage_object_id) ||
    typeof row.source_storage_object_version !== "string" ||
    row.source_storage_object_version.length < 1 ||
    row.source_storage_object_version.length > 200 ||
    !VEROXA_PRIVATE_MEDIA_MIME_TYPES.includes(
      sourceMimeType as VeroxaPrivateMediaMimeType,
    ) || !Number.isSafeInteger(size) ||
    size < VEROXA_PRIVATE_MEDIA_ASSESSMENT_MIN_SOURCE_BYTES ||
    size > VEROXA_PRIVATE_MEDIA_ASSESSMENT_MAX_SOURCE_BYTES ||
    !Number.isSafeInteger(width) ||
    width < VEROXA_PRIVATE_MEDIA_ASSESSMENT_MIN_DIMENSION ||
    width > VEROXA_PRIVATE_MEDIA_ASSESSMENT_MAX_DIMENSION ||
    !Number.isSafeInteger(height) ||
    height < VEROXA_PRIVATE_MEDIA_ASSESSMENT_MIN_DIMENSION ||
    height > VEROXA_PRIVATE_MEDIA_ASSESSMENT_MAX_DIMENSION ||
    typeof row.source_content_sha256 !== "string" ||
    !SHA256.test(row.source_content_sha256) ||
    (evidenceClass !== "development_proxy" && evidenceClass !== "real_owner") ||
    reused === undefined || responseId === undefined ||
    outputSha256 === undefined || row.reserved_microusd !==
      VEROXA_PRIVATE_MEDIA_ASSESSMENT_RESERVED_MICROUSD ||
    (status === "completed" && (!output || !outputSha256)) ||
    (status !== "completed" && output !== null)) {
    throw new Error("private_media_assessment_reservation_invalid");
  }
  return {
    assessmentId: row.assessment_id.toLowerCase(),
    status: status as VeroxaPrivateMediaAssessmentReservation["status"],
    requestHash: row.request_hash,
    sourceStoragePath: row.source_storage_path,
    sourceStorageObjectId: row.source_storage_object_id.toLowerCase(),
    sourceStorageObjectVersion: row.source_storage_object_version,
    sourceMimeType: sourceMimeType as VeroxaPrivateMediaMimeType,
    sourceFileSize: size,
    sourceWidth: width,
    sourceHeight: height,
    sourceContentSha256: row.source_content_sha256,
    evidenceClass: evidenceClass as VeroxaMediaEvidenceClass,
    reusedFromAssessmentId: reused,
    providerResponseId: responseId,
    output,
    outputSha256,
    reservedMicrousd: row.reserved_microusd,
  };
}

function candidateReservation(value: unknown): MomoMediaAiReservation {
  const row = firstRow(value);
  const status = row?.candidate_status;
  const sourceMimeType = row?.source_mime_type;
  const intendedUse = row?.intended_use;
  const evidenceClass = row?.evidence_class;
  const contentAiRunId = row?.content_ai_run_id;
  const workflowReferenceId = row?.workflow_reference_id;
  const revisionFeedback = row?.revision_feedback;
  if (typeof row?.candidate_id !== "string" ||
    !isMomoMediaAiUuid(row.candidate_id) ||
    typeof status !== "string" ||
    ![
      "reserved", "provider_running", "pending_review", "approved", "rejected",
      "failed",
    ]
      .includes(status) ||
    typeof row.source_storage_path !== "string" ||
    typeof sourceMimeType !== "string" ||
    !["image/jpeg", "image/png", "image/webp"].includes(
      sourceMimeType,
    ) || typeof row.source_file_size !== "number" ||
    typeof row.source_content_sha256 !== "string" ||
    !SHA256.test(row.source_content_sha256) ||
    typeof row.output_width !== "number" ||
    typeof row.output_height !== "number" ||
    typeof intendedUse !== "string" ||
    !["facebook", "instagram", "google_business", "website"].includes(
      intendedUse,
    ) || typeof evidenceClass !== "string" ||
    !["development_proxy", "real_owner"].includes(evidenceClass) ||
    typeof row.reserved_microusd !== "number" ||
    !isMomoMediaAiUuid(contentAiRunId) ||
    !isMomoMediaAiUuid(workflowReferenceId) ||
    (revisionFeedback !== undefined && revisionFeedback !== null &&
      (typeof revisionFeedback !== "string" ||
        revisionFeedback !== revisionFeedback.trim() ||
        revisionFeedback.length < 4 || revisionFeedback.length > 1_000))) {
    throw new Error("momo_media_ai_reservation_invalid");
  }
  return {
    candidateId: row.candidate_id.toLowerCase(),
    status: status as MomoMediaAiReservation["status"],
    sourceStoragePath: row.source_storage_path,
    sourceMimeType: sourceMimeType as MomoMediaAiReservation["sourceMimeType"],
    sourceFileSize: row.source_file_size,
    sourceContentSha256: row.source_content_sha256,
    outputWidth: row.output_width,
    outputHeight: row.output_height,
    intendedUse: intendedUse as MomoMediaAiReservation["intendedUse"],
    evidenceClass: evidenceClass as MomoMediaAiReservation["evidenceClass"],
    reservedMicrousd: row.reserved_microusd,
    contentAiRunId: contentAiRunId.toLowerCase(),
    workflowReferenceId: workflowReferenceId.toLowerCase(),
    revisionFeedback: typeof revisionFeedback === "string"
      ? revisionFeedback
      : null,
  };
}

function storageConflict(
  error: { message?: string; statusCode?: string } | null,
): boolean {
  return Boolean(error && (error.statusCode === "409" ||
    /already exists|duplicate|conflict/iu.test(error.message || "")));
}

function requiredRpcId(value: unknown, expected: string): void {
  if (typeof value !== "string" || value !== expected) {
    throw new Error("momo_media_ai_rpc_result_invalid");
  }
}

async function responseError(response: Response): Promise<string> {
  try {
    const value = await response.json() as unknown;
    const error = firstRow(value)?.error;
    return typeof error === "string" && /^[a-z0-9_]{3,100}$/u.test(error)
      ? error
      : "upload_ready_stage_rejected";
  } catch {
    return "upload_ready_stage_rejected";
  }
}

function stageFailure(code: string, status: number): MomoUploadReadyStageError {
  const providerReviewCode =
    code === "private_media_assessment_in_progress"
      ? "upload_ready_assessment_provider_result_unreconciled"
      : code === "media_ai_in_progress"
        ? "upload_ready_image_provider_result_unreconciled"
        : null;
  if (providerReviewCode) {
    return new MomoUploadReadyStageError(providerReviewCode, false);
  }
  const retryable = status === 503 || status === 504 ||
    /in_progress|refresh_required/iu.test(code);
  return new MomoUploadReadyStageError(
    /^[a-z0-9_]{3,100}$/u.test(code)
      ? code
      : "upload_ready_stage_rejected",
    retryable,
  );
}

const configuration = serverSupabaseConfig();
const admin = adminClient(configuration);
const decodeHighResolutionImage = createVeroxaPrivateMediaStorageImageDecoder({
  client: admin,
  supabaseUrl: configuration?.url,
});

function requireAdmin(): SupabaseClient {
  if (!admin) throw new Error("upload_ready_configuration_unavailable");
  return admin;
}

async function completeStage(
  claim: MomoUploadReadyClaim,
  resultId: string,
): Promise<unknown> {
  const { data, error } = await requireAdmin().rpc(
    "veroxa_complete_momo_upload_ready_workflow_stage_v1",
    {
      p_workflow_id: claim.workflowId,
      p_lease_token: claim.leaseToken,
      p_stage: claim.workflowStage,
      p_result_id: resultId,
    },
  );
  if (error) throw new Error(error.message);
  return data;
}

async function runAssessment(claim: MomoUploadReadyClaim): Promise<unknown> {
  const idempotencyKey =
    `momo-upload-ready-assessment-v1:${claim.intakeId}`;
  const handler = createVeroxaPrivateMediaAssessmentHandler({
    enabled: process.env.VEROXA_MOMO_CONTENT_AI_ENABLED === "true",
    providerConfigured: Boolean(openAiKey),
    decodeHighResolutionImage,
    authenticate: async () => ({
      role: "client",
      restaurantId: claim.restaurantId,
      userId: claim.actorId,
    }),
    async reserve(input) {
      if (input.requestHash !== claim.assessmentRequestHash ||
        input.idempotencyHash !== claim.assessmentIdempotencyHash) {
        throw new Error("assessment_request_identity_mismatch");
      }
      const { data, error } = await requireAdmin().rpc(
        "veroxa_reserve_private_media_assessment_v1",
        {
          p_restaurant_id: input.restaurantId,
          p_asset_id: input.assetId,
          p_request_hash: input.requestHash,
          p_idempotency_hash: input.idempotencyHash,
          p_model: input.model,
          p_prompt_version: input.promptVersion,
          p_schema_version: input.schemaVersion,
          p_reserved_microusd: input.reservedMicrousd,
          p_actor_id: claim.actorId,
        },
      );
      if (error) throw new Error(error.message);
      const parsed = assessmentReservation(data);
      if (parsed.sourceStoragePath !== claim.sourceStoragePath ||
        parsed.sourceMimeType !== claim.sourceMimeType ||
        parsed.sourceFileSize !== claim.sourceFileSize ||
        parsed.sourceWidth !== claim.sourceWidth ||
        parsed.sourceHeight !== claim.sourceHeight ||
        parsed.sourceContentSha256 !== claim.sourceContentSha256) {
        throw new Error("assessment_source_claim_mismatch");
      }
      return parsed;
    },
    async start(input) {
      const { data, error } = await requireAdmin().rpc(
        "veroxa_start_private_media_assessment_provider_v1",
        {
          p_assessment_id: input.assessmentId,
          p_request_hash: input.requestHash,
          p_actor_id: claim.actorId,
        },
      );
      const row = firstRow(data);
      if (error || row?.assessment_id !== input.assessmentId ||
        typeof row.should_call !== "boolean" ||
        typeof row.assessment_status !== "string") {
        throw new Error("private_media_assessment_start_invalid");
      }
      return {
        assessmentId: row.assessment_id,
        shouldCall: row.should_call,
        status: row.assessment_status,
      };
    },
    async downloadSource(storagePath) {
      const { data, error } = await requireAdmin().storage
        .from("restaurant-media").download(storagePath, undefined, {
          cache: "no-store",
        });
      if (error || !data) throw new Error("private_media_download_failed");
      return data;
    },
    async sourceInfo(storagePath) {
      const { data, error } = await requireAdmin().storage
        .from("restaurant-media").info(storagePath);
      if (error || !data) throw new Error("private_media_info_failed");
      return {
        id: data.id,
        version: data.version,
        name: data.name,
        bucketId: data.bucketId,
        size: data.size ?? -1,
        contentType: data.contentType ?? "",
      };
    },
    async callOpenAI(rawBody) {
      const response = await fetch(OPENAI_RESPONSES_URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${openAiKey}`,
          "content-type": "application/json",
          "x-stainless-retry-count": "0",
        },
        body: rawBody,
        redirect: "manual",
        signal: AbortSignal.timeout(45_000),
      });
      if (response.status >= 300 && response.status < 400) {
        throw new Error("private_media_provider_redirect_rejected");
      }
      return response;
    },
    async complete(input) {
      const { data, error } = await requireAdmin().rpc(
        "veroxa_complete_private_media_assessment_v1",
        {
          p_assessment_id: input.assessmentId,
          p_request_hash: input.requestHash,
          p_provider_response_id: input.providerResponseId,
          p_output: input.output,
          p_output_canonical: input.outputCanonical,
          p_output_sha256: input.outputSha256,
          p_accounted_microusd: input.accountedMicrousd,
          p_accounting_basis: input.accountingBasis,
          p_provider_usage: input.providerUsage,
          p_actor_id: claim.actorId,
        },
      );
      const row = firstRow(data);
      if (error || row?.assessment_id !== input.assessmentId ||
        typeof row.assessment_status !== "string") {
        throw new Error("private_media_assessment_completion_invalid");
      }
      return {
        assessmentId: row.assessment_id,
        status: row.assessment_status,
      };
    },
    async fail(input) {
      const { data, error } = await requireAdmin().rpc(
        "veroxa_fail_private_media_assessment_v1",
        {
          p_assessment_id: input.assessmentId,
          p_request_hash: input.requestHash,
          p_provider_response_id: input.providerResponseId,
          p_error_code: input.errorCode,
          p_provider_called: input.providerCalled,
          p_accounted_microusd: input.accountedMicrousd,
          p_provider_usage: input.providerUsage,
          p_actor_id: claim.actorId,
        },
      );
      if (error || data !== input.assessmentId) {
        throw new Error("private_media_assessment_failure_invalid");
      }
    },
  });
  const body = JSON.stringify({
    restaurantId: claim.restaurantId,
    assetId: claim.assetId,
    idempotencyKey,
    privateAssessmentRequested: true,
  });
  const response = await handler(new Request(
    "https://veroxasystems.com/api/media/assessment",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(new TextEncoder().encode(body).byteLength),
        "idempotency-key": idempotencyKey,
      },
      body,
    },
  ));
  if (!response.ok) throw stageFailure(await responseError(response), response.status);
  const result = firstRow(await response.json());
  if (!result || !isMomoMediaAiUuid(result.assessmentId) ||
    result.status !== "completed" || result.externalWriteAllowed !== false) {
    throw new MomoUploadReadyStageError(
      "private_media_assessment_response_invalid",
      true,
    );
  }
  return completeStage(claim, result.assessmentId);
}

async function runAssociation(claim: MomoUploadReadyClaim): Promise<unknown> {
  const { data, error } = await requireAdmin().rpc(
    "veroxa_associate_and_advance_momo_upload_ready_v1",
    {
      p_workflow_id: claim.workflowId,
      p_lease_token: claim.leaseToken,
    },
  );
  if (error) throw new MomoUploadReadyStageError(
    "upload_ready_association_unavailable",
    true,
  );
  return data;
}

async function runImage(claim: MomoUploadReadyClaim): Promise<unknown> {
  if (!claim.processingAssetId || !claim.associationId ||
    !claim.contentAiRunId) {
    throw new MomoUploadReadyStageError("upload_ready_image_claim_invalid", false);
  }
  const scope = momoReadyMediaAiAutomaticAttemptScope({
    assetId: claim.processingAssetId,
    workflowReferenceId: claim.associationId,
    sourceContentSha256: claim.sourceContentSha256,
  });
  if (!scope) {
    throw new MomoUploadReadyStageError("upload_ready_image_scope_invalid", false);
  }
  const reserveImage = async (
    input: MomoMediaAiReserveInput | null,
  ): Promise<MomoMediaAiReservation> => {
    const { data, error } = await requireAdmin().rpc(
      "veroxa_reserve_initial_momo_ready_image_v1",
      {
        p_workflow_id: claim.workflowId,
        p_lease_token: claim.leaseToken,
      },
    );
    if (error) throw new Error(error.message);
    const row = firstRow(data);
    if (!row || row.actor_id !== claim.actorId ||
      row.external_write_allowed !== false ||
      (input !== null && (row.request_hash !== input.requestHash ||
        row.idempotency_hash !== input.idempotencyHash)) ||
      (claim.imageCandidateId !== null &&
        (row.candidate_id !== claim.imageCandidateId ||
          row.request_hash !== claim.imageRequestHash ||
          row.idempotency_hash !== claim.imageIdempotencyHash))) {
      throw new MomoUploadReadyStageError(
        "upload_ready_image_reservation_invalid",
        false,
      );
    }
    const parsed = candidateReservation(row);
    if (parsed.contentAiRunId !== claim.contentAiRunId ||
      parsed.workflowReferenceId !== claim.associationId ||
      parsed.sourceContentSha256 !== claim.sourceContentSha256) {
      throw new MomoUploadReadyStageError(
        "upload_ready_image_reservation_claim_mismatch",
        false,
      );
    }
    return parsed;
  };
  if (claim.imageCandidateId !== null) {
    if (!claim.imageRequestHash || !claim.imageIdempotencyHash) {
      throw new MomoUploadReadyStageError(
        "upload_ready_image_claim_invalid",
        false,
      );
    }
    const reservation = await reserveImage(null);
    const boundAction = momoUploadReadyBoundImageAction(reservation.status);
    if (boundAction === "provider_review") {
      throw new MomoUploadReadyStageError(
        "upload_ready_image_provider_result_unreconciled",
        false,
      );
    }
    if (boundAction === "reconcile_database") {
      return completeStage(claim, claim.imageCandidateId);
    }
  }
  const handler = createMomoMediaAiPostHandler({
    enabled: process.env.VEROXA_MEDIA_AI_ENABLED === "true",
    providerConfigured: Boolean(openAiKey),
    coordinatorOwnsReadyFinalization: true,
    authenticate: async () => ({
      role: "client",
      restaurantId: claim.restaurantId,
      userId: claim.actorId,
    }),
    async verifyProviderAccess() {
      return Boolean(openAiKey && await verifyMomoMediaAiOpenAiAccess(openAiKey));
    },
    reserve: reserveImage,
    async downloadSource(storagePath) {
      const { data, error } = await requireAdmin().storage
        .from("restaurant-media").download(storagePath, undefined, {
          cache: "no-store",
        });
      if (error || !data) throw new Error("media_ai_source_download_failed");
      return data;
    },
    async startProvider(input) {
      const { data, error } = await requireAdmin().rpc(
        "veroxa_start_momo_media_ai_provider_v2",
        {
          p_candidate_id: input.candidateId,
          p_request_hash: input.requestHash,
          p_actor_id: claim.actorId,
        },
      );
      const row = firstRow(data);
      if (error || row?.candidate_id !== input.candidateId ||
        typeof row.should_call !== "boolean" ||
        typeof row.candidate_status !== "string") {
        throw new Error("momo_media_ai_start_invalid");
      }
      return { shouldCall: row.should_call, status: row.candidate_status };
    },
    async callOpenAI(body) {
      const response = await fetch(OPENAI_IMAGE_EDIT_URL, {
        method: "POST",
        headers: { authorization: `Bearer ${openAiKey}` },
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(180_000),
      });
      if (response.status >= 300 && response.status < 400) {
        throw new Error("media_ai_provider_redirect_rejected");
      }
      return response;
    },
    async storeCandidate(input) {
      const storage = requireAdmin().storage.from("restaurant-media");
      const uploaded = await storage.upload(input.storagePath, input.output, {
        contentType: "image/png",
        upsert: false,
      });
      const uploadedByThisAttempt = !uploaded.error;
      if (uploaded.error && !storageConflict(uploaded.error)) {
        throw new Error("media_ai_candidate_upload_failed");
      }
      try {
        const info = await storage.info(input.storagePath);
        if (info.error || !info.data || info.data.size !== input.output.size ||
          String(info.data.contentType || "").split(";", 1)[0].trim() !==
            "image/png") throw new Error("media_ai_candidate_info_failed");
        const readback = await storage.download(
          input.storagePath,
          { cacheNonce: input.contentSha256 },
          { cache: "no-store" },
        );
        if (readback.error || !readback.data ||
          readback.data.size !== input.output.size) {
          throw new Error("media_ai_candidate_readback_failed");
        }
        const bytes = new Uint8Array(await readback.data.arrayBuffer());
        const inspection = await inspectMomoImageBytesFully(bytes);
        if (await momoBytesSha256(bytes) !== input.contentSha256 ||
          inspection?.mimeType !== "image/png" ||
          inspection.width !== input.width || inspection.height !== input.height) {
          throw new Error("media_ai_candidate_readback_mismatch");
        }
      } catch (error) {
        if (uploadedByThisAttempt) {
          const removed = await storage.remove([input.storagePath]);
          if (removed.error) throw new Error("media_ai_candidate_cleanup_failed", {
            cause: error,
          });
        }
        throw error;
      }
    },
    async complete(input: {
      candidateId: string;
      requestHash: string;
      providerRequestId: string;
      storagePath: string;
      fileSize: number;
      width: number;
      height: number;
      contentSha256: string;
      accountedMicrousd: number;
      accountingBasis: "provider_usage_estimate" | "conservative_reservation";
      providerUsage: MomoMediaAiProviderUsage | null;
    }) {
      const { data, error } = await requireAdmin().rpc(
        "veroxa_complete_momo_media_ai_candidate_v2",
        {
          p_candidate_id: input.candidateId,
          p_request_hash: input.requestHash,
          p_provider_request_id: input.providerRequestId,
          p_storage_path: input.storagePath,
          p_file_size: input.fileSize,
          p_width: input.width,
          p_height: input.height,
          p_content_sha256: input.contentSha256,
          p_accounted_microusd: input.accountedMicrousd,
          p_accounting_basis: input.accountingBasis,
          p_provider_usage: input.providerUsage,
          p_actor_id: claim.actorId,
        },
      );
      if (error) throw new Error(error.message);
      requiredRpcId(data, input.candidateId);
    },
    async fail(input) {
      const { data, error } = await requireAdmin().rpc(
        "veroxa_fail_momo_media_ai_candidate_v2",
        {
          p_candidate_id: input.candidateId,
          p_request_hash: input.requestHash,
          p_error_code: input.errorCode,
          p_actor_id: claim.actorId,
        },
      );
      if (error) throw new Error(error.message);
      requiredRpcId(data, input.candidateId);
    },
  });
  const body = JSON.stringify({
    restaurantId: claim.restaurantId,
    assetId: claim.processingAssetId,
    goal: scope.goal,
    preset: scope.preset,
    quality: scope.quality,
    altText: "Faithful enhanced food image for private Ready review.",
    standingAutomation: true,
    idempotencyKey: scope.idempotencyKey,
    readyWorkflow: true,
    workflowReferenceId: claim.associationId,
  });
  const response = await handler(new Request(
    "https://veroxasystems.com/api/momo/ready-image/prepare",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(new TextEncoder().encode(body).byteLength),
        "idempotency-key": scope.idempotencyKey,
      },
      body,
    },
  ));
  if (!response.ok) throw stageFailure(await responseError(response), response.status);
  const result = firstRow(await response.json());
  if (!result || !isMomoMediaAiUuid(result.candidateId) ||
    result.status !== "pending_review" ||
    (result.externalWriteAllowed !== false &&
      result.externalWriteAllowed !== undefined)) {
    throw new MomoUploadReadyStageError(
      "momo_ready_image_response_invalid",
      true,
    );
  }
  return completeStage(claim, result.candidateId);
}

const handler = createMomoUploadReadyHandler({
  configured: Boolean(admin && HMAC_SECRET.test(wakeHmacSecret) && openAiKey &&
    process.env.VEROXA_MOMO_CONTENT_AI_ENABLED === "true" &&
    process.env.VEROXA_MEDIA_AI_ENABLED === "true"),
  wakeHmacSecret,
  randomUUID: () => crypto.randomUUID(),
  async claim(input) {
    const { data, error } = await requireAdmin().rpc(
      "veroxa_claim_momo_upload_ready_workflow_v1",
      {
        p_wake_nonce: input.wakeNonce,
        p_signed_at_ms: input.signedAtMs,
        p_lease_token: input.leaseToken,
      },
    );
    if (error) throw new Error(error.message);
    return data;
  },
  runAssessment,
  runAssociation,
  runImage,
  async runReady() {
    throw new MomoUploadReadyStageError(
      "upload_ready_terminal_stage_claimed",
      false,
    );
  },
  async fail(input) {
    const { data, error } = await requireAdmin().rpc(
      "veroxa_fail_momo_upload_ready_workflow_v1",
      {
        p_workflow_id: input.workflowId,
        p_lease_token: input.leaseToken,
        p_stage: input.stage,
        p_error_code: input.errorCode,
        p_retryable: input.retryable,
      },
    );
    if (error) throw new Error(error.message);
    return data;
  },
});

export async function POST(request: Request): Promise<Response> {
  return handler(request);
}
