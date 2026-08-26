const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const commitPattern = /^[a-f0-9]{40}$/;
const digestPattern = /^[a-f0-9]{64}$/;

export interface TrustedVerificationDispatchResult {
  schemaVersion: 1;
  recordKind: "veroxa_controller_operation_result";
  operationId: string;
  operation: "append_event" | "merge";
  releaseId: string;
  pullRequestNumber: number;
  candidateHead: string;
  baseHead: string;
  gate: string;
  status: "WORKING" | "BLOCKED" | "LIVE_VERIFIED" | "CLOSED";
  mergeCommit: string | null;
  eventSequence: number;
  eventCommentId: number;
}

export const parseTrustedVerificationDispatchResult = (
  raw: unknown,
): TrustedVerificationDispatchResult => {
  if (!isObject(raw)) {
    throw new Error("controller result is malformed.");
  }
  const expectedKeys = new Set([
    "schemaVersion",
    "recordKind",
    "operationId",
    "operation",
    "releaseId",
    "pullRequestNumber",
    "candidateHead",
    "baseHead",
    "gate",
    "status",
    "mergeCommit",
    "eventSequence",
    "eventCommentId",
  ]);
  if (
    Object.keys(raw).some((key) => !expectedKeys.has(key)) ||
    Object.keys(raw).length !== expectedKeys.size ||
    raw.schemaVersion !== 1 ||
    raw.recordKind !== "veroxa_controller_operation_result" ||
    (raw.operation !== "append_event" && raw.operation !== "merge") ||
    typeof raw.operationId !== "string" ||
    !digestPattern.test(raw.operationId) ||
    typeof raw.releaseId !== "string" ||
    typeof raw.pullRequestNumber !== "number" ||
    !Number.isInteger(raw.pullRequestNumber) ||
    raw.pullRequestNumber < 1 ||
    typeof raw.candidateHead !== "string" ||
    !commitPattern.test(raw.candidateHead) ||
    typeof raw.baseHead !== "string" ||
    !commitPattern.test(raw.baseHead) ||
    typeof raw.gate !== "string" ||
    (raw.status !== "WORKING" &&
      raw.status !== "BLOCKED" &&
      raw.status !== "LIVE_VERIFIED" &&
      raw.status !== "CLOSED") ||
    (raw.mergeCommit !== null &&
      (typeof raw.mergeCommit !== "string" ||
        !commitPattern.test(raw.mergeCommit))) ||
    typeof raw.eventSequence !== "number" ||
    !Number.isInteger(raw.eventSequence) ||
    raw.eventSequence < 0 ||
    typeof raw.eventCommentId !== "number" ||
    !Number.isInteger(raw.eventCommentId) ||
    raw.eventCommentId < 1
  ) {
    throw new Error("controller result identity is invalid.");
  }
  return {
    schemaVersion: 1,
    recordKind: "veroxa_controller_operation_result",
    operationId: raw.operationId,
    operation: raw.operation,
    releaseId: raw.releaseId,
    pullRequestNumber: raw.pullRequestNumber,
    candidateHead: raw.candidateHead,
    baseHead: raw.baseHead,
    gate: raw.gate,
    status: raw.status,
    mergeCommit: raw.mergeCommit,
    eventSequence: raw.eventSequence,
    eventCommentId: raw.eventCommentId,
  };
};

export const verificationDispatchInputs = (
  result: TrustedVerificationDispatchResult,
  expectedHead: string,
): { pull_request_number: string; expected_head: string } => {
  if (!commitPattern.test(expectedHead)) {
    throw new Error("verification dispatch expected head is invalid.");
  }
  return {
    pull_request_number: String(result.pullRequestNumber),
    expected_head: expectedHead,
  };
};

export const verificationRunSelectionInput = (
  result: TrustedVerificationDispatchResult,
  repository: string,
  workflowPath: string,
): {
  repository: string;
  workflowPath: string;
  pullRequestNumber: number;
  candidateHead: string;
  baseHead: string;
} => ({
  repository,
  workflowPath,
  pullRequestNumber: result.pullRequestNumber,
  candidateHead: result.candidateHead,
  baseHead: result.baseHead,
});
