import { isMomoContentUuid } from "./momo-content-ai-contract.ts";

export type MomoMediaFinalizeResult = {
  verificationId: string;
  status: "verified" | "duplicate";
  canonicalAssetId: string;
  duplicateAssetId: string | null;
};

export type MomoMediaFinalizeQueuedResult = MomoMediaFinalizeResult & {
  workflowId: string;
  workflowState: "pending" | "leased" | "retry_wait" | "completed";
  workflowStage: "assessment" | "association" | "image" | "ready";
};

export type MomoMediaFinalizeApiResult = MomoMediaFinalizeQueuedResult & {
  externalWriteAllowed: false;
};

export type MomoMediaFinalizeFailureReceipt = {
  status: "team_exception_recorded";
  attemptId: string;
  recoveryOwner: "veroxa_team";
  clientActionRequired: false;
  correlationId: string;
  durableCorrelationId: string;
} | {
  status: "exception_recording_unconfirmed";
  attemptId: null;
  recoveryOwner: null;
  clientActionRequired: false;
  correlationId: string;
  durableCorrelationId: null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(value).sort().join(",") === [...keys].sort().join(",");
}

function validResultInvariants(result: MomoMediaFinalizeResult, requestedAssetId: string): boolean {
  if (result.status === "verified") {
    return result.canonicalAssetId === requestedAssetId && result.duplicateAssetId === null;
  }
  return result.duplicateAssetId === requestedAssetId && result.canonicalAssetId !== requestedAssetId;
}

export function parseMomoMediaFinalizeResult(
  value: unknown,
  requestedAssetId: string,
): MomoMediaFinalizeResult | null {
  if (!isMomoContentUuid(requestedAssetId)) return null;
  if (typeof value === "string") {
    return isMomoContentUuid(value) ? {
      verificationId: value,
      status: "verified",
      canonicalAssetId: requestedAssetId,
      duplicateAssetId: null,
    } : null;
  }
  if (!isRecord(value) || !exactKeys(value, [
    "verificationId", "status", "canonicalAssetId", "duplicateAssetId",
  ])) return null;
  if (!isMomoContentUuid(value.verificationId) ||
    (value.status !== "verified" && value.status !== "duplicate") ||
    !isMomoContentUuid(value.canonicalAssetId) ||
    (value.duplicateAssetId !== null && !isMomoContentUuid(value.duplicateAssetId))) return null;
  const result: MomoMediaFinalizeResult = {
    verificationId: value.verificationId,
    status: value.status,
    canonicalAssetId: value.canonicalAssetId,
    duplicateAssetId: value.duplicateAssetId,
  };
  return validResultInvariants(result, requestedAssetId) ? result : null;
}

export function parseMomoMediaFinalizeApiResult(
  value: unknown,
  requestedAssetId: string,
): MomoMediaFinalizeApiResult | null {
  if (!isRecord(value) || !exactKeys(value, [
    "verificationId", "status", "canonicalAssetId", "duplicateAssetId",
    "workflowId", "workflowState", "workflowStage", "externalWriteAllowed",
  ]) || value.externalWriteAllowed !== false) return null;
  const result = parseMomoMediaFinalizeQueuedResult({
    verificationId: value.verificationId,
    status: value.status,
    canonicalAssetId: value.canonicalAssetId,
    duplicateAssetId: value.duplicateAssetId,
    workflowId: value.workflowId,
    workflowState: value.workflowState,
    workflowStage: value.workflowStage,
  }, requestedAssetId);
  return result ? { ...result, externalWriteAllowed: false } : null;
}

export function parseMomoMediaFinalizeQueuedResult(
  value: unknown,
  requestedAssetId: string,
): MomoMediaFinalizeQueuedResult | null {
  if (!isRecord(value) || !exactKeys(value, [
    "verificationId", "status", "canonicalAssetId", "duplicateAssetId",
    "workflowId", "workflowState", "workflowStage",
  ]) || !isMomoContentUuid(value.workflowId) ||
    typeof value.workflowState !== "string" ||
    typeof value.workflowStage !== "string" ||
    !["pending", "leased", "retry_wait", "completed"].includes(
      value.workflowState,
    ) || !["assessment", "association", "image", "ready"].includes(
      value.workflowStage,
    ) || ((value.workflowState === "completed") !==
      (value.workflowStage === "ready"))) {
    return null;
  }
  const result = parseMomoMediaFinalizeResult({
    verificationId: value.verificationId,
    status: value.status,
    canonicalAssetId: value.canonicalAssetId,
    duplicateAssetId: value.duplicateAssetId,
  }, requestedAssetId);
  return result
    ? {
      ...result,
      workflowId: value.workflowId.toLowerCase(),
      workflowState: value.workflowState as
        MomoMediaFinalizeQueuedResult["workflowState"],
      workflowStage: value.workflowStage as
        MomoMediaFinalizeQueuedResult["workflowStage"],
    }
    : null;
}

export function parseMomoMediaFinalizeFailureReceipt(
  value: unknown,
  responseCorrelationId?: string | null,
): MomoMediaFinalizeFailureReceipt | null {
  if (!isRecord(value) || !exactKeys(value, [
    "status", "attemptId", "recoveryOwner", "clientActionRequired",
    "correlationId", "durableCorrelationId",
  ]) || value.clientActionRequired !== false ||
    !isMomoContentUuid(value.correlationId) ||
    (responseCorrelationId &&
      value.correlationId !== responseCorrelationId.toLowerCase())) return null;
  if (value.status === "team_exception_recorded") {
    return isMomoContentUuid(value.attemptId) &&
        value.recoveryOwner === "veroxa_team" &&
        isMomoContentUuid(value.durableCorrelationId)
      ? {
        status: value.status,
        attemptId: value.attemptId.toLowerCase(),
        recoveryOwner: value.recoveryOwner,
        clientActionRequired: false,
        correlationId: value.correlationId.toLowerCase(),
        durableCorrelationId: value.durableCorrelationId.toLowerCase(),
      }
      : null;
  }
  return value.status === "exception_recording_unconfirmed" &&
      value.attemptId === null && value.recoveryOwner === null &&
      value.durableCorrelationId === null
    ? {
      status: value.status,
      attemptId: null,
      recoveryOwner: null,
      clientActionRequired: false,
      correlationId: value.correlationId.toLowerCase(),
      durableCorrelationId: null,
    }
    : null;
}
