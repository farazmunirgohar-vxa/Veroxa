import { isMomoContentUuid } from "./momo-content-ai-contract.ts";

export type MomoTeamUploadReadyFailureCode =
  | "workflow_lease_expired"
  | "workflow_source_authority_stale"
  | "automatic_preparation_retryable_failure"
  | "automatic_preparation_terminal_failure";

export type MomoTeamUploadReadyMonitor = {
  workflow_id: string;
  asset_id: string;
  workflow_stage: "assessment" | "association" | "image";
  workflow_state: "pending" | "leased" | "retry_wait" | "dead_letter";
  stage_attempt_count: number;
  max_stage_attempts: 10;
  total_claim_count: number;
  due_at: string | null;
  dead_lettered_at: string | null;
  failure_code: MomoTeamUploadReadyFailureCode | null;
  exception_incident_id: string | null;
};

export type MomoClientUploadReadyStatus = {
  asset_id: string;
  preparation_stage:
    | "checking_media"
    | "preparing_content"
    | "enhancing_image"
    | "ready";
  preparation_status:
    | "preparing"
    | "retrying"
    | "needs_veroxa_attention"
    | "ready";
  retry_at: string | null;
  exception_recorded_at: string | null;
};

const TEAM_KEYS = [
  "asset_id",
  "dead_lettered_at",
  "due_at",
  "exception_incident_id",
  "failure_code",
  "max_stage_attempts",
  "stage_attempt_count",
  "total_claim_count",
  "workflow_id",
  "workflow_stage",
  "workflow_state",
] as const;

const CLIENT_KEYS = [
  "asset_id",
  "exception_recorded_at",
  "preparation_stage",
  "preparation_status",
  "retry_at",
] as const;

const TEAM_STAGES = new Set(["assessment", "association", "image"]);
const TEAM_STATES = new Set(["pending", "leased", "retry_wait", "dead_letter"]);
const TEAM_FAILURE_CODES = new Set<MomoTeamUploadReadyFailureCode>([
  "workflow_lease_expired",
  "workflow_source_authority_stale",
  "automatic_preparation_retryable_failure",
  "automatic_preparation_terminal_failure",
]);
const CLIENT_STAGES = new Set([
  "checking_media",
  "preparing_content",
  "enhancing_image",
  "ready",
]);
const CLIENT_STATUSES = new Set([
  "preparing",
  "retrying",
  "needs_veroxa_attention",
  "ready",
]);

export const MOMO_CLIENT_UPLOAD_READY_STATUS_MAX_ROWS = 100;

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const exactKeys = (
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean =>
  Object.keys(value).sort().join(",") === [...expected].sort().join(",");

const timestamp = (value: unknown): string | null | "invalid" =>
  value === null
    ? null
    : typeof value === "string" && Number.isFinite(Date.parse(value))
      ? value
      : "invalid";

export function parseMomoTeamUploadReadyMonitor(
  value: unknown,
): MomoTeamUploadReadyMonitor[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const result: MomoTeamUploadReadyMonitor[] = [];
  const workflowIds = new Set<string>();
  const assetIds = new Set<string>();
  for (const candidate of value) {
    const row = record(candidate);
    if (!row || !exactKeys(row, TEAM_KEYS)) return null;
    const workflowId = typeof row.workflow_id === "string"
      ? row.workflow_id.toLowerCase()
      : "";
    const assetId = typeof row.asset_id === "string"
      ? row.asset_id.toLowerCase()
      : "";
    const stage = row.workflow_stage;
    const state = row.workflow_state;
    const dueAt = timestamp(row.due_at);
    const deadLetteredAt = timestamp(row.dead_lettered_at);
    const exceptionIncidentId = row.exception_incident_id === null
      ? null
      : typeof row.exception_incident_id === "string"
        ? row.exception_incident_id.toLowerCase()
        : "invalid";
    const failureCode = row.failure_code === null
      ? null
      : typeof row.failure_code === "string" &&
          TEAM_FAILURE_CODES.has(row.failure_code as MomoTeamUploadReadyFailureCode)
        ? (row.failure_code as MomoTeamUploadReadyFailureCode)
        : "invalid";
    if (
      !isMomoContentUuid(workflowId) ||
      !isMomoContentUuid(assetId) ||
      workflowIds.has(workflowId) ||
      assetIds.has(assetId) ||
      typeof stage !== "string" ||
      !TEAM_STAGES.has(stage) ||
      typeof state !== "string" ||
      !TEAM_STATES.has(state) ||
      !Number.isInteger(row.stage_attempt_count) ||
      Number(row.stage_attempt_count) < 0 ||
      Number(row.stage_attempt_count) > 10 ||
      row.max_stage_attempts !== 10 ||
      !Number.isInteger(row.total_claim_count) ||
      Number(row.total_claim_count) < 0 ||
      Number(row.total_claim_count) > 40 ||
      dueAt === "invalid" ||
      deadLetteredAt === "invalid" ||
      exceptionIncidentId === "invalid" ||
      (exceptionIncidentId !== null &&
        !isMomoContentUuid(exceptionIncidentId)) ||
      failureCode === "invalid" ||
      (["pending", "retry_wait"].includes(state) !== (dueAt !== null)) ||
      ((state === "dead_letter") !== (deadLetteredAt !== null)) ||
      (["retry_wait", "dead_letter"].includes(state) && failureCode === null) ||
      (!["retry_wait", "dead_letter", "leased"].includes(state) &&
        failureCode !== null) ||
      (exceptionIncidentId !== null &&
        (state !== "dead_letter" ||
          failureCode !== "automatic_preparation_terminal_failure"))
    ) return null;
    workflowIds.add(workflowId);
    assetIds.add(assetId);
    result.push({
      workflow_id: workflowId,
      asset_id: assetId,
      workflow_stage: stage as MomoTeamUploadReadyMonitor["workflow_stage"],
      workflow_state: state as MomoTeamUploadReadyMonitor["workflow_state"],
      stage_attempt_count: Number(row.stage_attempt_count),
      max_stage_attempts: 10,
      total_claim_count: Number(row.total_claim_count),
      due_at: dueAt,
      dead_lettered_at: deadLetteredAt,
      failure_code: failureCode,
      exception_incident_id: exceptionIncidentId,
    });
  }
  return result;
}

export function parseMomoClientUploadReadyStatuses(
  value: unknown,
): MomoClientUploadReadyStatus[] | null {
  if (
    !Array.isArray(value) ||
    value.length > MOMO_CLIENT_UPLOAD_READY_STATUS_MAX_ROWS
  ) return null;
  const result: MomoClientUploadReadyStatus[] = [];
  const assetIds = new Set<string>();
  for (const candidate of value) {
    const row = record(candidate);
    if (!row || !exactKeys(row, CLIENT_KEYS)) return null;
    const assetId = typeof row.asset_id === "string"
      ? row.asset_id.toLowerCase()
      : "";
    const stage = row.preparation_stage;
    const status = row.preparation_status;
    const retryAt = timestamp(row.retry_at);
    const exceptionRecordedAt = timestamp(row.exception_recorded_at);
    if (
      !isMomoContentUuid(assetId) ||
      assetIds.has(assetId) ||
      typeof stage !== "string" ||
      !CLIENT_STAGES.has(stage) ||
      typeof status !== "string" ||
      !CLIENT_STATUSES.has(status) ||
      retryAt === "invalid" ||
      exceptionRecordedAt === "invalid" ||
      ((status === "retrying") !== (retryAt !== null)) ||
      ((status === "needs_veroxa_attention") !==
        (exceptionRecordedAt !== null)) ||
      ((status === "ready") !== (stage === "ready"))
    ) return null;
    assetIds.add(assetId);
    result.push({
      asset_id: assetId,
      preparation_stage: stage as MomoClientUploadReadyStatus["preparation_stage"],
      preparation_status:
        status as MomoClientUploadReadyStatus["preparation_status"],
      retry_at: retryAt,
      exception_recorded_at: exceptionRecordedAt,
    });
  }
  return result;
}
