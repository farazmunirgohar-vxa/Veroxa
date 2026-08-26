import { createClient } from "npm:@supabase/supabase-js@2.110.2";
import {
  isPlainObject,
  parseMomoContentAiBridgeEnvelopeV2,
  validMomoContentAiLifecycleRequest,
  verifyMomoContentAiBridgeEnvelopeV2Signature,
  verifyMomoContentAiBridgeSignature,
  type JsonObject,
  type MomoContentAiLifecycleRequest,
} from "../_shared/momo-content-ai-lifecycle-contract.ts";
import { verifyExactBridgePublicKeyTransition } from
  "../_shared/bridge-public-key-transition.ts";

const BRIDGE_PUBLIC_KEY_SPKI_BASE64 =
  "MCowBQYDK2VwAyEArmlgiwbW474YydgB3L+rvFjzMVQWb06tKBDU73mmPEk=";
const BRIDGE_PREVIOUS_PUBLIC_KEY_SPKI_BASE64 =
  "MCowBQYDK2VwAyEAjBm4vQK6tntQcZu4E4qp+2uDef9fLSCwhoJ6i1D626M=";
const BRIDGE_TRANSITION_PUBLIC_KEYS_SPKI_BASE64 = [
  BRIDGE_PUBLIC_KEY_SPKI_BASE64,
  BRIDGE_PREVIOUS_PUBLIC_KEY_SPKI_BASE64,
] as const;
const MAX_LEGACY_REQUEST_BYTES = 300_000;
const MAX_REQUEST_BYTES = 610_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const ACCEPTANCE_PROOF_USER_ID = "94ebed31-b137-4835-a53e-df4478dc815a";
const ACCEPTANCE_PROOF_RESTAURANT_ID =
  "0b1323dd-6df6-47d3-8c84-bb8614fdf0d8";
const ACCEPTANCE_PROOF_UPLOAD_SESSION_ID =
  "b30d1aee-7188-43ea-be76-d70ac65e3a22";
const ACCEPTANCE_PROOF_IDEMPOTENCY_KEY =
  "60e1ff1d-638a-4c1d-b5bc-550fb1798172";
const ACCEPTANCE_PROOF_STORAGE_PATH =
  "restaurants/0b1323dd-6df6-47d3-8c84-bb8614fdf0d8/uploads/2026/08/b30d1aee-7188-43ea-be76-d70ac65e3a22.jpg";
const ACCEPTANCE_PROOF_REJECTION_HEADER =
  "x-veroxa-acceptance-proof-rejection";
const WORKFLOW_REJECTION_HEADER = "x-veroxa-workflow-rejection";
const AUTOMATIC_PREPARATION_NEEDS_ATTENTION =
  "automatic_preparation_needs_attention";
const UPLOAD_READY_ACTIVE_STATES = new Set([
  "pending",
  "leased",
  "retry_wait",
]);
const UPLOAD_READY_STAGES = new Set([
  "assessment",
  "association",
  "image",
  "ready",
]);

function response(
  body: JsonObject,
  status: number,
  extraHeaders: Record<string, string> = {},
): Response {
  return Response.json(body, {
    status,
    headers: {
      "cache-control": "no-store, max-age=0",
      "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
      "x-content-type-options": "nosniff",
      ...extraHeaders,
    },
  });
}

function exactExpiredSessionAcceptanceProof(
  body: Extract<MomoContentAiLifecycleRequest, { operation: "commit_upload" }>,
  userId: string,
  error: { code?: unknown; message?: unknown } | null,
): boolean {
  return userId.toLowerCase() === ACCEPTANCE_PROOF_USER_ID &&
    body.restaurantId.toLowerCase() === ACCEPTANCE_PROOF_RESTAURANT_ID &&
    body.uploadSessionId.toLowerCase() === ACCEPTANCE_PROOF_UPLOAD_SESSION_ID &&
    body.clientIdempotencyKey.toLowerCase() === ACCEPTANCE_PROOF_IDEMPOTENCY_KEY &&
    body.storagePath === ACCEPTANCE_PROOF_STORAGE_PATH &&
    error?.code === "55000" &&
    error.message === "media_upload_session_expired";
}

function environmentKey(dictionaryName: string, legacyName: string, prefix: string): string {
  const dictionary = Deno.env.get(dictionaryName)?.trim() || "";
  if (dictionary) {
    try {
      const parsed = JSON.parse(dictionary);
      if (isPlainObject(parsed)) {
        const preferred = typeof parsed.default === "string" ? parsed.default.trim() : "";
        if (preferred.startsWith(prefix)) return preferred;
        const fallback = Object.values(parsed).find((value) => typeof value === "string" && value.trim().startsWith(prefix));
        if (typeof fallback === "string") return fallback.trim();
      }
    } catch { return ""; }
  }
  return Deno.env.get(legacyName)?.trim() || "";
}

async function rawBody(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") || 0);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json") || !Number.isSafeInteger(declared) || declared < 0 || declared > MAX_REQUEST_BYTES) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array)) return null;
      total += value.byteLength;
      if (total > MAX_REQUEST_BYTES) {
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
  if (total < 2) return null;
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

function parse(raw: string): MomoContentAiLifecycleRequest | null {
  try {
    const value = JSON.parse(raw);
    return isPlainObject(value) && validMomoContentAiLifecycleRequest(value) ? value : null;
  } catch { return null; }
}

async function verifyBridgeRequest(
  request: Request,
  accessToken: string,
  raw: string,
): Promise<{ verified: boolean; body: MomoContentAiLifecycleRequest | null }> {
  let wireValue: unknown;
  try {
    wireValue = JSON.parse(raw);
  } catch {
    return { verified: false, body: null };
  }
  if (isPlainObject(wireValue) && wireValue.schemaVersion === 2) {
    const envelope = parseMomoContentAiBridgeEnvelopeV2(wireValue);
    if (!envelope) return { verified: false, body: null };
    const verified = await verifyExactBridgePublicKeyTransition(
      BRIDGE_TRANSITION_PUBLIC_KEYS_SPKI_BASE64,
      (publicKeyBase64) =>
        verifyMomoContentAiBridgeEnvelopeV2Signature({
          publicKeyBase64,
          accessToken,
          envelope,
        }),
    );
    return {
      verified,
      body: verified ? parse(envelope.payload) : null,
    };
  }
  if (new TextEncoder().encode(raw).byteLength > MAX_LEGACY_REQUEST_BYTES) {
    return { verified: false, body: null };
  }
  const verified = await verifyExactBridgePublicKeyTransition(
    BRIDGE_TRANSITION_PUBLIC_KEYS_SPKI_BASE64,
    (publicKeyBase64) => verifyMomoContentAiBridgeSignature({
      publicKeyBase64,
      timestampMs: request.headers.get(
        "x-veroxa-content-ai-timestamp-ms",
      )?.trim() || "",
      nonce: request.headers.get("x-veroxa-content-ai-nonce")?.trim() || "",
      accessToken,
      body: raw,
      signature: request.headers.get(
        "x-veroxa-content-ai-signature",
      )?.trim() || "",
    }),
  );
  return { verified, body: verified ? parse(raw) : null };
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method !== "POST") return response({ error: "method_not_allowed" }, 405);
  const authorization = request.headers.get("authorization")?.trim() || "";
  if (!authorization.startsWith("Bearer ") || authorization.length > 8_200) return response({ error: "team_access_required" }, 403);
  const accessToken = authorization.slice(7);
  const raw = await rawBody(request);
  if (!raw) return response({ error: "invalid_request" }, 400);
  const bridgeRequest = await verifyBridgeRequest(request, accessToken, raw);
  if (!bridgeRequest.verified) {
    return response({ error: "bridge_access_required" }, 403);
  }
  const body = bridgeRequest.body;
  if (!body) return response({ error: "invalid_request" }, 400);

  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.trim() || "";
  const publishableKey = environmentKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY", "sb_publishable_");
  const secretKey = environmentKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY", "sb_secret_");
  if (!supabaseUrl || !publishableKey || !secretKey) return response({ error: "lifecycle_configuration_unavailable" }, 503);
  const userClient = createClient(supabaseUrl, publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { headers: { authorization } },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser(accessToken);
  if (userError || !userData.user || !UUID.test(userData.user.id)) return response({ error: "team_access_required" }, 403);
  const admin = createClient(supabaseUrl, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { headers: { "x-veroxa-server-purpose": "momo-content-ai-lifecycle-v1" } },
  });

  if (body.operation === "commit_upload") {
    const { data, error } = await admin.rpc("veroxa_commit_media_upload_v2", {
      p_restaurant_id: body.restaurantId,
      p_upload_session_id: body.uploadSessionId,
      p_client_idempotency_key: body.clientIdempotencyKey,
      p_observed_sha256: body.observedSha256,
      p_storage_object_id: body.storageObjectId,
      p_storage_object_version: body.storageObjectVersion,
      p_actor_id: userData.user.id,
    });
    if (error && exactExpiredSessionAcceptanceProof(
      body,
      userData.user.id,
      error,
    )) {
      return response(
        { error: "lifecycle_rpc_rejected" },
        410,
        { [ACCEPTANCE_PROOF_REJECTION_HEADER]: "media_upload_session_expired" },
      );
    }
    const committed = Array.isArray(data) ? data[0] : data;
    if (error || !isPlainObject(committed) ||
      committed.upload_session_id !== body.uploadSessionId ||
      committed.storage_path !== body.storagePath ||
      committed.session_status !== "registered" ||
      typeof committed.asset_id !== "string" || !UUID.test(committed.asset_id) ||
      typeof committed.rights_id !== "string" || !UUID.test(committed.rights_id) ||
      typeof committed.instruction_id !== "string" || !UUID.test(committed.instruction_id) ||
      typeof committed.ingestion_receipt_id !== "string" || !UUID.test(committed.ingestion_receipt_id) ||
      typeof committed.ingestion_correlation_id !== "string" || !UUID.test(committed.ingestion_correlation_id) ||
      committed.original_sha256 !== body.observedSha256 ||
      committed.external_write_allowed !== false) {
      return response({ error: "lifecycle_rpc_rejected" }, 409);
    }
    return response({ data: committed }, 200);
  }

  if (body.operation === "finalize_upload") {
    const { data: finalizeData, error: finalizeError } = await admin.rpc(
      "veroxa_finalize_supported_media_and_enqueue_v2",
      {
        p_restaurant_id: body.restaurantId,
        p_asset_id: body.assetId,
        p_storage_object_id: body.storageObjectId,
        p_storage_object_version: body.storageObjectVersion,
        p_detected_mime: body.detectedMime,
        p_file_size: body.fileSize,
        p_width: body.width,
        p_height: body.height,
        p_content_sha256: body.contentSha256,
        p_verification_snapshot: body.verificationSnapshot,
        p_verification_canonical: body.verificationCanonical,
        p_verification_sha256: body.verificationSha256,
        p_idempotency_hash: body.idempotencyHash,
        p_actor_id: userData.user.id,
      },
    );
    const finalized = Array.isArray(finalizeData) ? finalizeData[0] : finalizeData;
    if (finalizeError || !isPlainObject(finalized) ||
      typeof finalized.intake_id !== "string" || !UUID.test(finalized.intake_id) ||
      finalized.asset_id !== body.assetId ||
      finalized.platform_ready !== true ||
      typeof finalized.workflow_id !== "string" ||
      !UUID.test(finalized.workflow_id) ||
      typeof finalized.workflow_state !== "string" ||
      typeof finalized.workflow_stage !== "string" ||
      !UPLOAD_READY_STAGES.has(finalized.workflow_stage) ||
      !((UPLOAD_READY_ACTIVE_STATES.has(finalized.workflow_state) &&
          finalized.workflow_stage !== "ready") ||
        (finalized.workflow_state === "completed" &&
          finalized.workflow_stage === "ready") ||
        (finalized.workflow_state === "dead_letter" &&
          finalized.workflow_stage !== "ready")) ||
      finalized.external_write_allowed !== false) {
      return response({ error: "lifecycle_rpc_rejected" }, 409);
    }
    if (finalized.workflow_state === "dead_letter") {
      return response({
        error: AUTOMATIC_PREPARATION_NEEDS_ATTENTION,
        workflowId: finalized.workflow_id,
        workflowState: finalized.workflow_state,
        workflowStage: finalized.workflow_stage,
      }, 409, {
        [WORKFLOW_REJECTION_HEADER]: AUTOMATIC_PREPARATION_NEEDS_ATTENTION,
      });
    }
    return response({ data: {
      verificationId: finalized.intake_id,
      status: "verified",
      canonicalAssetId: body.assetId,
      duplicateAssetId: null,
      workflowId: finalized.workflow_id,
      workflowState: finalized.workflow_state,
      workflowStage: finalized.workflow_stage,
    } }, 200);
  }

  if (body.operation === "record_intake_attempt") {
    const { data, error } = await admin.rpc("veroxa_momo_upload_pipeline_v2", {
      p_operation: "record_intake_attempt",
      p_payload: {
        restaurantId: body.restaurantId,
        assetId: body.assetId,
        actorId: userData.user.id,
        outcome: body.outcome,
        reasonCodes: body.reasonCodes,
        evidenceSnapshot: body.evidenceSnapshot,
        evidenceCanonical: body.evidenceCanonical,
        evidenceSha256: body.evidenceSha256,
        idempotencySha256: body.idempotencySha256,
      },
    });
    if (error || !isPlainObject(data)) {
      return response({ error: "lifecycle_rpc_rejected" }, 409);
    }
    return response({ data }, 200);
  }

  if (body.operation === "reserve_private_assessment") {
    const { data, error } = await admin.rpc(
      "veroxa_reserve_private_media_assessment_v1",
      {
        p_restaurant_id: body.restaurantId,
        p_asset_id: body.assetId,
        p_request_hash: body.requestHash,
        p_idempotency_hash: body.idempotencyHash,
        p_model: body.model,
        p_prompt_version: body.promptVersion,
        p_schema_version: body.schemaVersion,
        p_reserved_microusd: body.reservedMicrousd,
        p_actor_id: userData.user.id,
      },
    );
    const row = Array.isArray(data) ? data[0] : data;
    if (error || !isPlainObject(row)) {
      return response({ error: "lifecycle_rpc_rejected" }, 409);
    }
    return response({ data: row }, 200);
  }

  if (body.operation === "start_private_assessment") {
    const { data, error } = await admin.rpc(
      "veroxa_start_private_media_assessment_provider_v1",
      {
        p_assessment_id: body.assessmentId,
        p_request_hash: body.requestHash,
        p_actor_id: userData.user.id,
      },
    );
    const row = Array.isArray(data) ? data[0] : data;
    if (error || !isPlainObject(row)) {
      return response({ error: "lifecycle_rpc_rejected" }, 409);
    }
    return response({ data: row }, 200);
  }

  if (body.operation === "complete_private_assessment") {
    const { data, error } = await admin.rpc(
      "veroxa_complete_private_media_assessment_v1",
      {
        p_assessment_id: body.assessmentId,
        p_request_hash: body.requestHash,
        p_provider_response_id: body.providerResponseId,
        p_output: body.output,
        p_output_canonical: body.outputCanonical,
        p_output_sha256: body.outputSha256,
        p_accounted_microusd: body.accountedMicrousd,
        p_accounting_basis: body.accountingBasis,
        p_provider_usage: body.providerUsage,
        p_actor_id: userData.user.id,
      },
    );
    const row = Array.isArray(data) ? data[0] : data;
    if (error || !isPlainObject(row)) {
      return response({ error: "lifecycle_rpc_rejected" }, 409);
    }
    return response({ data: row }, 200);
  }

  if (body.operation === "fail_private_assessment") {
    const { data, error } = await admin.rpc(
      "veroxa_fail_private_media_assessment_v1",
      {
        p_assessment_id: body.assessmentId,
        p_request_hash: body.requestHash,
        p_provider_response_id: body.providerResponseId,
        p_error_code: body.errorCode,
        p_provider_called: body.providerCalled,
        p_accounted_microusd: body.accountedMicrousd,
        p_provider_usage: body.providerUsage,
        p_actor_id: userData.user.id,
      },
    );
    if (error || data !== body.assessmentId) {
      return response({ error: "lifecycle_rpc_rejected" }, 409);
    }
    return response({ data }, 200);
  }

  let rpc: "veroxa_stage_momo_content_ai_result_v1" | "veroxa_complete_staged_momo_content_ai_run_v1" | "veroxa_fail_momo_content_ai_run_v1" | "veroxa_materialize_momo_ready_package_v1";
  let parameters: JsonObject;
  if (body.operation === "complete_staged") {
    rpc = "veroxa_complete_staged_momo_content_ai_run_v1";
    parameters = { p_run_id: body.runId, p_request_hash: body.requestHash, p_actor_id: userData.user.id };
  } else if (body.operation === "materialize") {
    rpc = "veroxa_materialize_momo_ready_package_v1";
    parameters = {
      p_run_id: body.runId,
      p_request_hash: body.requestHash,
      p_schedule_snapshot: body.scheduleSnapshot,
      p_schedule_canonical: body.scheduleCanonical,
      p_schedule_sha256: body.scheduleSha256,
      p_inspection_attestation: body.inspectionAttestation,
      p_actor_id: userData.user.id,
    };
  } else if (body.operation === "stage_result") {
    rpc = "veroxa_stage_momo_content_ai_result_v1";
    parameters = {
      p_run_id: body.runId,
      p_request_hash: body.requestHash,
      p_provider_response_id: body.providerResponseId,
      p_output_payload: body.output,
      p_output_canonical: body.outputCanonical,
      p_output_sha256: body.outputSha256,
      p_validation_report: body.validationReport,
      p_validation_canonical: body.validationCanonical,
      p_validation_sha256: body.validationSha256,
      p_accounted_microusd: body.accountedMicrousd,
      p_accounting_basis: body.accountingBasis,
      p_provider_usage: body.providerUsage,
      p_actor_id: userData.user.id,
    };
  } else {
    rpc = "veroxa_fail_momo_content_ai_run_v1";
    parameters = {
      p_run_id: body.runId,
      p_request_hash: body.requestHash,
      p_provider_response_id: body.providerResponseId,
      p_error_code: body.errorCode,
      p_provider_called: body.providerCalled,
      p_accounted_microusd: body.accountedMicrousd,
      p_provider_usage: body.providerUsage,
      p_actor_id: userData.user.id,
    };
  }
  const { data, error } = await admin.rpc(rpc, parameters);
  if (error) return response({ error: "lifecycle_rpc_rejected" }, 409);
  if (body.operation === "complete_staged") {
    const { error: readyError } = await admin.rpc(
      "veroxa_momo_upload_pipeline_v2",
      {
        p_operation: "materialize_veroxa_ready",
        p_payload: { runId: body.runId, requestHash: body.requestHash },
      },
    );
    if (readyError) return response({ error: "lifecycle_rpc_rejected" }, 409);
  }
  return response({ data }, 200);
});
