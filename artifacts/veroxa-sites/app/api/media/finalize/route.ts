import type { SupabaseClient } from "@supabase/supabase-js";
import { isMomoContentUuid } from "../../../momo-content-ai-contract";
import {
  getMomoContentAiLifecycleBridgeConfig,
  invokeMomoContentAiLifecycleBridge,
  MomoContentAiLifecycleBridgeError,
  momoContentAiLifecycleBridgeFailure,
  type MomoContentAiLifecycleAcceptanceProofRejection,
  type MomoContentAiLifecycleBridgeErrorCode,
  type MomoContentAiLifecycleBridgeStage,
  type MomoContentAiLifecycleUpstreamAuthErrorCode,
} from "../../../momo-content-ai-lifecycle-bridge";
import {
  createVeroxaPrivateMediaStorageImageDecoder,
} from "../../../veroxa-private-media-supabase-image-decode";
import {
  getServerSupabasePublicConfig,
  getServerVeroxaContext,
} from "../../../veroxa-supabase-server";
import {
  hasMomoMediaFinalizeProjectAuthCookie,
  resolveMomoMediaFinalizeContext,
} from "./bearer-auth";
import { createMomoMediaFinalizeHandler } from "./core";

export const runtime = "edge";

const ACCEPTANCE_PROOF_PURPOSE = "internal-acceptance-auth-proof-v1";
const ACCEPTANCE_PROOF_USER_ID = "94ebed31-b137-4835-a53e-df4478dc815a";
const ACCEPTANCE_PROOF_RESTAURANT_ID =
  "0b1323dd-6df6-47d3-8c84-bb8614fdf0d8";

type AcceptanceProofBridgeDiagnostic = {
  operationStage?: "commit_bridge" | "finalize_bridge";
  bridgeStage?: MomoContentAiLifecycleBridgeStage;
  bridgeCode?: MomoContentAiLifecycleBridgeErrorCode;
  upstreamStatus?: number | null;
  upstreamAuthError?: MomoContentAiLifecycleUpstreamAuthErrorCode | null;
  upstreamProofRejection?: MomoContentAiLifecycleAcceptanceProofRejection | null;
};

type FinalizeActor = {
  role: "team" | "client";
  restaurantId: string | null;
  userId: string;
  acceptanceProofDiagnostic?: AcceptanceProofBridgeDiagnostic;
};

function captureAcceptanceProofBridgeFailure(
  diagnostic: AcceptanceProofBridgeDiagnostic | undefined,
  operationStage: "commit_bridge" | "finalize_bridge",
  error: unknown,
): void {
  if (!diagnostic || !(error instanceof MomoContentAiLifecycleBridgeError)) {
    return;
  }
  diagnostic.operationStage = operationStage;
  diagnostic.bridgeStage = error.stage;
  diagnostic.bridgeCode = error.code;
  diagnostic.upstreamStatus = error.httpStatus;
  diagnostic.upstreamAuthError = error.upstreamAuthError;
  diagnostic.upstreamProofRejection = error.upstreamAcceptanceProofRejection;
}

function acceptanceProofReachedExpiredSessionRpc(
  diagnostic: AcceptanceProofBridgeDiagnostic | undefined,
): boolean {
  return diagnostic?.operationStage === "commit_bridge" &&
    diagnostic.bridgeStage === "response_status" &&
    diagnostic.bridgeCode === "momo_content_ai_lifecycle_bridge_rejected" &&
    diagnostic.upstreamStatus === 410 &&
    diagnostic.upstreamAuthError === null &&
    diagnostic.upstreamProofRejection === "media_upload_session_expired";
}

function withAcceptanceProofBridgeDiagnostic(
  response: Response,
  diagnostic: AcceptanceProofBridgeDiagnostic | undefined,
): Response {
  const expiredSessionRpc = acceptanceProofReachedExpiredSessionRpc(diagnostic);
  const headers = new Headers(response.headers);
  headers.set(
    "x-veroxa-acceptance-proof-expired-session-rpc",
    expiredSessionRpc ? "observed" : "not_observed",
  );
  if (diagnostic?.operationStage && diagnostic.bridgeStage &&
    diagnostic.bridgeCode) {
    headers.set(
      "x-veroxa-acceptance-proof-operation-stage",
      diagnostic.operationStage,
    );
    headers.set("x-veroxa-acceptance-proof-bridge-stage", diagnostic.bridgeStage);
    headers.set("x-veroxa-acceptance-proof-bridge-code", diagnostic.bridgeCode);
    headers.set(
      "x-veroxa-acceptance-proof-upstream-status",
      diagnostic.upstreamStatus === null ||
          diagnostic.upstreamStatus === undefined
        ? "none"
        : String(diagnostic.upstreamStatus),
    );
    headers.set(
      "x-veroxa-acceptance-proof-upstream-auth-error",
      diagnostic.upstreamAuthError ?? "none",
    );
    headers.set(
      "x-veroxa-acceptance-proof-upstream-rejection",
      diagnostic.upstreamProofRejection ?? "none",
    );
  }
  const status = response.status === 503 && !expiredSessionRpc
    ? 502
    : response.status;
  return new Response(response.body, { status, headers });
}

function dependencies(
  client: SupabaseClient,
  actor: FinalizeActor,
  serverVerifiedAccessToken?: string,
) {
  const acceptanceProofDiagnostic = actor.acceptanceProofDiagnostic;
  const bridge = () => getMomoContentAiLifecycleBridgeConfig();
  const bridgeOptions = (correlationId: string) =>
    serverVerifiedAccessToken
      ? { correlationId, serverVerifiedAccessToken }
      : { correlationId };
  return {
    decodeHighResolutionImage: createVeroxaPrivateMediaStorageImageDecoder({
      client,
      supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    }),
    async authenticate() {
      return {
        role: actor.role,
        restaurantId: actor.restaurantId,
        userId: actor.userId,
      };
    },
    async download(storagePath: string) {
      const { data, error } = await client.storage.from("restaurant-media")
        .download(storagePath);
      if (error || !data) throw new Error("media_download_failed");
      return data;
    },
    async info(storagePath: string) {
      const { data, error } = await client.storage.from("restaurant-media")
        .info(storagePath);
      if (error || !data) throw new Error("media_info_failed");
      return {
        id: data.id,
        version: data.version,
        name: data.name,
        bucketId: data.bucketId,
        size: data.size ?? -1,
        contentType: data.contentType ?? "",
      };
    },
    async commit(
      input: Record<string, unknown>,
      context: { correlationId: string },
    ) {
      const bridgeConfig = bridge();
      if (!bridgeConfig) {
        throw momoContentAiLifecycleBridgeFailure({
          stage: "configuration",
          code: "momo_content_ai_lifecycle_configuration_unavailable",
          correlationId: context.correlationId,
        });
      }
      try {
        return await invokeMomoContentAiLifecycleBridge<unknown>(
          client,
          bridgeConfig,
          { operation: "commit_upload", ...input },
          bridgeOptions(context.correlationId),
        );
      } catch (error) {
        captureAcceptanceProofBridgeFailure(
          acceptanceProofDiagnostic,
          "commit_bridge",
          error,
        );
        throw error;
      }
    },
    async finalize(
      input: Record<string, unknown>,
      context: { correlationId: string },
    ) {
      const bridgeConfig = bridge();
      if (!bridgeConfig) {
        throw momoContentAiLifecycleBridgeFailure({
          stage: "configuration",
          code: "momo_content_ai_lifecycle_configuration_unavailable",
          correlationId: context.correlationId,
        });
      }
      try {
        return await invokeMomoContentAiLifecycleBridge<unknown>(
          client,
          bridgeConfig,
          { operation: "finalize_upload", ...input },
          bridgeOptions(context.correlationId),
        );
      } catch (error) {
        captureAcceptanceProofBridgeFailure(
          acceptanceProofDiagnostic,
          "finalize_bridge",
          error,
        );
        throw error;
      }
    },
    async recordFailure(
      input: {
        restaurantId: string;
        assetId: string;
        failureStage: string;
        errorCode: string;
        outcome: string;
      },
      context: { correlationId: string },
    ) {
      const { data, error } = await client.rpc(
        "veroxa_record_momo_media_intake_failure_v1",
        {
          p_restaurant_id: input.restaurantId,
          p_asset_id: input.assetId,
          p_correlation_id: context.correlationId,
          p_failure_stage: input.failureStage,
          p_error_code: input.errorCode,
          p_outcome: input.outcome,
        },
      );
      const row = Array.isArray(data) ? data[0] : data;
      if (error || typeof row !== "object" || row === null ||
        Array.isArray(row)) throw new Error("intake_failure_record_unavailable");
      const receipt = row as Record<string, unknown>;
      if (!isMomoContentUuid(receipt.attempt_id) ||
        receipt.asset_id !== input.assetId ||
        !isMomoContentUuid(receipt.outbox_id) ||
        receipt.status !== "recorded" ||
        !isMomoContentUuid(receipt.correlation_id) ||
        !isMomoContentUuid(receipt.incident_id) ||
        receipt.external_write_allowed !== false) {
        throw new Error("intake_failure_receipt_invalid");
      }
      return {
        attemptId: receipt.attempt_id.toLowerCase(),
        assetId: receipt.asset_id,
        durableCorrelationId: receipt.correlation_id.toLowerCase(),
        status: receipt.status,
      };
    },
  };
}

export async function POST(request: Request): Promise<Response> {
  const config = getServerSupabasePublicConfig();
  const hadProjectAuthCookie = config
    ? hasMomoMediaFinalizeProjectAuthCookie(request, config)
    : false;
  const cookieContext = await getServerVeroxaContext();
  const resolved = await resolveMomoMediaFinalizeContext({
    request,
    config,
    cookieContext,
    hadProjectAuthCookie,
  });
  if (!resolved) {
    return createMomoMediaFinalizeHandler({
      ...dependencies({} as SupabaseClient, {
        role: "client",
        restaurantId: null,
        userId: "00000000-0000-4000-8000-000000000000",
      }),
      authenticate: async () => null,
    })(request);
  }
  const context = resolved.context;
  const diagnosticAuthorized =
    request.headers.get("x-veroxa-server-purpose") === ACCEPTANCE_PROOF_PURPOSE &&
    context.userId.toLowerCase() === ACCEPTANCE_PROOF_USER_ID &&
    context.access.restaurantId?.toLowerCase() === ACCEPTANCE_PROOF_RESTAURANT_ID;
  const diagnostic = diagnosticAuthorized
    ? {} satisfies AcceptanceProofBridgeDiagnostic
    : undefined;
  const response = await createMomoMediaFinalizeHandler(dependencies(
    context.client,
    {
      role: context.access.role,
      restaurantId: context.access.restaurantId,
      userId: context.userId,
      acceptanceProofDiagnostic: diagnostic,
    },
    resolved.serverVerifiedAccessToken))(request);
  return diagnosticAuthorized
    ? withAcceptanceProofBridgeDiagnostic(response, diagnostic)
    : response;
}
