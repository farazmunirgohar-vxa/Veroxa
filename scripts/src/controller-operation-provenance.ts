export const controllerOperationArtifactPrefix =
  "veroxa-controller-operation-v1" as const;
export const controllerOperationIntentFilename =
  "veroxa-controller-operation-intent.json" as const;

export interface ControllerOperationIntent {
  schemaVersion: 1;
  recordKind: "veroxa_controller_operation_intent";
  operationId: string;
  requestSha256: string;
  releaseId: string;
  operation: "append_event" | "merge" | "initialize_release";
  runId: number;
  runAttempt: number;
  workflowSha: string;
  actorLogin: "farazmunirgohar-vxa";
  actorId: 287048686;
  triggeringActorLogin: "farazmunirgohar-vxa";
  expectedCandidateHead: string;
  expectedBaseHead: string;
  expectedLedgerTailSha256: string;
}

const commitPattern = /^[a-f0-9]{40}$/;
const digestPattern = /^[a-f0-9]{64}$/;
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isCompletedNonSkippedWorkflowRun = (value: unknown): boolean =>
  isObject(value) &&
  value.status === "completed" &&
  typeof value.conclusion === "string" &&
  value.conclusion !== "skipped";
const exactKeys = (
  value: Record<string, unknown>,
  keys: readonly string[],
): void => {
  const allowed = new Set(keys);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key))
      throw new Error(`controllerIntent.${key} is unsupported.`);
  }
  for (const key of keys) {
    if (!(key in value))
      throw new Error(`controllerIntent.${key} is required.`);
  }
};
const positiveInteger = (value: unknown, path: string): number => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(`${path} must be a positive integer.`);
  }
  return value;
};
const digestAt = (value: unknown, path: string): string => {
  if (typeof value !== "string" || !digestPattern.test(value)) {
    throw new Error(`${path} must be a lowercase SHA-256 digest.`);
  }
  return value;
};
const commitAt = (value: unknown, path: string): string => {
  if (typeof value !== "string" || !commitPattern.test(value)) {
    throw new Error(`${path} must be a lowercase Git commit.`);
  }
  return value;
};

export function parseControllerOperationIntent(
  value: unknown,
): ControllerOperationIntent {
  if (!isObject(value)) {
    throw new Error("controller operation intent must be an object.");
  }
  exactKeys(value, [
    "schemaVersion",
    "recordKind",
    "operationId",
    "requestSha256",
    "releaseId",
    "operation",
    "runId",
    "runAttempt",
    "workflowSha",
    "actorLogin",
    "actorId",
    "triggeringActorLogin",
    "expectedCandidateHead",
    "expectedBaseHead",
    "expectedLedgerTailSha256",
  ]);
  if (
    value.schemaVersion !== 1 ||
    value.recordKind !== "veroxa_controller_operation_intent" ||
    (value.operation !== "append_event" &&
      value.operation !== "merge" &&
      value.operation !== "initialize_release") ||
    value.actorLogin !== "farazmunirgohar-vxa" ||
    value.actorId !== 287048686 ||
    value.triggeringActorLogin !== "farazmunirgohar-vxa" ||
    typeof value.releaseId !== "string" ||
    value.releaseId.length < 3
  ) {
    throw new Error("controller operation intent identity is invalid.");
  }
  return {
    schemaVersion: 1,
    recordKind: "veroxa_controller_operation_intent",
    operationId: digestAt(value.operationId, "controllerIntent.operationId"),
    requestSha256: digestAt(
      value.requestSha256,
      "controllerIntent.requestSha256",
    ),
    releaseId: value.releaseId,
    operation: value.operation,
    runId: positiveInteger(value.runId, "controllerIntent.runId"),
    runAttempt: positiveInteger(
      value.runAttempt,
      "controllerIntent.runAttempt",
    ),
    workflowSha: commitAt(value.workflowSha, "controllerIntent.workflowSha"),
    actorLogin: "farazmunirgohar-vxa",
    actorId: 287048686,
    triggeringActorLogin: "farazmunirgohar-vxa",
    expectedCandidateHead: commitAt(
      value.expectedCandidateHead,
      "controllerIntent.expectedCandidateHead",
    ),
    expectedBaseHead: commitAt(
      value.expectedBaseHead,
      "controllerIntent.expectedBaseHead",
    ),
    expectedLedgerTailSha256: digestAt(
      value.expectedLedgerTailSha256,
      "controllerIntent.expectedLedgerTailSha256",
    ),
  };
}
