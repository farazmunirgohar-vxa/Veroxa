const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const commitPattern = /^[a-f0-9]{40}$/;
const digestPattern = /^[a-f0-9]{64}$/;
export const controllerOperationResultFilename =
  "veroxa-controller-operation-result.json" as const;

interface TrustedControllerResultBase {
  schemaVersion: 1;
  recordKind: "veroxa_controller_operation_result";
  operationId: string;
  releaseId: string;
  pullRequestNumber: number;
  candidateHead: string;
  baseHead: string;
}

export interface TrustedVerificationDispatchResult
  extends TrustedControllerResultBase {
  operation: "append_event" | "merge";
  gate: string;
  status: "WORKING" | "BLOCKED" | "LIVE_VERIFIED" | "CLOSED";
  mergeCommit: string | null;
  eventSequence: number;
  eventCommentId: number;
}

export interface TrustedInitializeReleaseResult
  extends TrustedControllerResultBase {
  operation: "initialize_release";
  initialization: {
    receipt: {
      schemaVersion: 1;
      recordKind: "veroxa_release_initialization";
      state: "seed_pending";
      initializationKey: string;
      operationId: string;
      requestSha256: string;
      draftSha256: string;
      controllerRunId: number;
      controllerRunAttempt: number;
      controllerWorkflowSha: string;
      genesisControllerRunId: number;
      genesisControllerRunAttempt: number;
      genesisControllerWorkflowSha: string;
      predecessorReleaseId: string;
      predecessorIssueNumber: number;
      predecessorTailSha256: string;
      predecessorReservationCommentId: number;
      predecessorReservationSha256: string;
      seedCandidateHead: string;
      seedBaseHead: string;
    };
    issueNumber: number;
    issueUrl: string;
    issueBodySha256: string;
    genesisCommentId: number;
    genesisEventSha256: string;
  };
}

export type TrustedControllerOperationResult =
  | TrustedVerificationDispatchResult
  | TrustedInitializeReleaseResult;

type InitializationResultReceipt =
  TrustedInitializeReleaseResult["initialization"]["receipt"];

export interface TrustedInitializationResultExpectation {
  operationId: string;
  releaseId: string;
  pullRequestNumber: number;
  candidateHead: string;
  baseHead: string;
  receipt: Omit<InitializationResultReceipt, "state"> & {
    state: "seed_pending" | "initialized";
  };
  issueNumber: number;
  issueUrl: string;
  issueBodySha256: string;
  genesisCommentId: number;
  genesisEventSha256: string;
}

const canonicalValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, canonicalValue(value[key])]),
  );
};
const exactValue = (left: unknown, right: unknown): boolean =>
  JSON.stringify(canonicalValue(left)) === JSON.stringify(canonicalValue(right));

export const assertExactTrustedInitializationResult = (
  result: TrustedControllerOperationResult,
  expected: TrustedInitializationResultExpectation,
): TrustedInitializeReleaseResult => {
  const expectedReceipt: InitializationResultReceipt = {
    ...expected.receipt,
    state: "seed_pending",
  };
  if (
    result.operation !== "initialize_release" ||
    result.operationId !== expected.operationId ||
    result.releaseId !== expected.releaseId ||
    result.pullRequestNumber !== expected.pullRequestNumber ||
    result.candidateHead !== expected.candidateHead ||
    result.baseHead !== expected.baseHead ||
    !exactValue(result.initialization.receipt, expectedReceipt) ||
    result.initialization.issueNumber !== expected.issueNumber ||
    result.initialization.issueUrl !== expected.issueUrl ||
    result.initialization.issueBodySha256 !== expected.issueBodySha256 ||
    result.initialization.genesisCommentId !== expected.genesisCommentId ||
    result.initialization.genesisEventSha256 !== expected.genesisEventSha256
  ) {
    throw new Error(
      "initialization result artifact does not match its immutable receipt and ledger.",
    );
  }
  return result;
};

export const parseTrustedVerificationDispatchResult = (
  raw: unknown,
): TrustedControllerOperationResult => {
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
  const initializationKeys = new Set([
    "schemaVersion",
    "recordKind",
    "operationId",
    "operation",
    "releaseId",
    "pullRequestNumber",
    "candidateHead",
    "baseHead",
    "initialization",
  ]);
  const baseValid =
    raw.schemaVersion === 1 &&
    raw.recordKind === "veroxa_controller_operation_result" &&
    typeof raw.operationId === "string" &&
    digestPattern.test(raw.operationId) &&
    typeof raw.releaseId === "string" &&
    typeof raw.pullRequestNumber === "number" &&
    Number.isInteger(raw.pullRequestNumber) &&
    raw.pullRequestNumber >= 1 &&
    typeof raw.candidateHead === "string" &&
    commitPattern.test(raw.candidateHead) &&
    typeof raw.baseHead === "string" &&
    commitPattern.test(raw.baseHead);
  if (raw.operation === "initialize_release") {
    const initialization = raw.initialization;
    const receipt =
      isObject(initialization) && isObject(initialization.receipt)
        ? initialization.receipt
        : null;
    const receiptDigestKeys = receipt
      ? [
          "initializationKey",
          "operationId",
          "requestSha256",
          "draftSha256",
          "predecessorTailSha256",
          "predecessorReservationSha256",
        ]
      : [];
    const receiptKeys = [
      "schemaVersion",
      "recordKind",
      "state",
      "initializationKey",
      "operationId",
      "requestSha256",
      "draftSha256",
      "controllerRunId",
      "controllerRunAttempt",
      "controllerWorkflowSha",
      "genesisControllerRunId",
      "genesisControllerRunAttempt",
      "genesisControllerWorkflowSha",
      "predecessorReleaseId",
      "predecessorIssueNumber",
      "predecessorTailSha256",
      "predecessorReservationCommentId",
      "predecessorReservationSha256",
      "seedCandidateHead",
      "seedBaseHead",
    ];
    if (
      !baseValid ||
      Object.keys(raw).some((key) => !initializationKeys.has(key)) ||
      Object.keys(raw).length !== initializationKeys.size ||
      !isObject(initialization) ||
      Object.keys(initialization).sort().join(",") !==
        [
          "genesisCommentId",
          "genesisEventSha256",
          "issueBodySha256",
          "issueNumber",
          "issueUrl",
          "receipt",
        ]
          .sort()
          .join(",") ||
      !receipt ||
      Object.keys(receipt).length !== receiptKeys.length ||
      Object.keys(receipt).some((key) => !receiptKeys.includes(key)) ||
      receipt.schemaVersion !== 1 ||
      receipt.recordKind !== "veroxa_release_initialization" ||
      receipt.state !== "seed_pending" ||
      receipt.operationId !== raw.operationId ||
      receipt.seedCandidateHead !== raw.candidateHead ||
      receipt.seedBaseHead !== raw.baseHead ||
      receiptDigestKeys.some(
        (key) =>
          typeof receipt[key] !== "string" || !digestPattern.test(receipt[key]),
      ) ||
      typeof receipt.controllerRunId !== "number" ||
      !Number.isInteger(receipt.controllerRunId) ||
      receipt.controllerRunId < 1 ||
      typeof receipt.controllerRunAttempt !== "number" ||
      !Number.isInteger(receipt.controllerRunAttempt) ||
      receipt.controllerRunAttempt < 1 ||
      typeof receipt.controllerWorkflowSha !== "string" ||
      !commitPattern.test(receipt.controllerWorkflowSha) ||
      typeof receipt.genesisControllerRunId !== "number" ||
      !Number.isInteger(receipt.genesisControllerRunId) ||
      receipt.genesisControllerRunId < 1 ||
      typeof receipt.genesisControllerRunAttempt !== "number" ||
      !Number.isInteger(receipt.genesisControllerRunAttempt) ||
      receipt.genesisControllerRunAttempt < 1 ||
      typeof receipt.genesisControllerWorkflowSha !== "string" ||
      !commitPattern.test(receipt.genesisControllerWorkflowSha) ||
      typeof receipt.predecessorReleaseId !== "string" ||
      receipt.predecessorReleaseId.length < 3 ||
      typeof receipt.predecessorIssueNumber !== "number" ||
      !Number.isInteger(receipt.predecessorIssueNumber) ||
      receipt.predecessorIssueNumber < 1 ||
      typeof receipt.predecessorReservationCommentId !== "number" ||
      !Number.isInteger(receipt.predecessorReservationCommentId) ||
      receipt.predecessorReservationCommentId < 1 ||
      typeof receipt.seedCandidateHead !== "string" ||
      !commitPattern.test(receipt.seedCandidateHead) ||
      typeof receipt.seedBaseHead !== "string" ||
      !commitPattern.test(receipt.seedBaseHead) ||
      typeof initialization.issueNumber !== "number" ||
      !Number.isInteger(initialization.issueNumber) ||
      initialization.issueNumber < 1 ||
      typeof initialization.issueUrl !== "string" ||
      initialization.issueUrl !==
        `https://github.com/farazmunirgohar-vxa/Veroxa/issues/${initialization.issueNumber}` ||
      typeof initialization.issueBodySha256 !== "string" ||
      !digestPattern.test(initialization.issueBodySha256) ||
      typeof initialization.genesisCommentId !== "number" ||
      !Number.isInteger(initialization.genesisCommentId) ||
      initialization.genesisCommentId < 1 ||
      typeof initialization.genesisEventSha256 !== "string" ||
      !digestPattern.test(initialization.genesisEventSha256)
    ) {
      throw new Error("initialize_release result identity is invalid.");
    }
    return raw as unknown as TrustedInitializeReleaseResult;
  }
  if (
    Object.keys(raw).some((key) => !expectedKeys.has(key)) ||
    Object.keys(raw).length !== expectedKeys.size ||
    !baseValid ||
    (raw.operation !== "append_event" && raw.operation !== "merge") ||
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
  return raw as unknown as TrustedVerificationDispatchResult;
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
