import { createHash } from "node:crypto";
import {
  parseReleaseCheckpointEnvelope,
  type ReleaseCheckpointEnvelope,
} from "./release-checkpoint-artifact";
import {
  hasReleaseInitializationReceipt,
  isMaterializedReleaseSeed,
  isSeedPendingRelease,
  isVirginReleaseSeed,
  parseReleaseContract,
  releaseStages,
  type ReleaseContract,
} from "./release-controller";
import { isOneTimeControllerInstallRelease } from "./one-time-controller-install";
import {
  hasExactSuccessorPredecessorReservationPrefix,
  parseSuccessorPredecessorReservationComment,
  parseSuccessorReleaseDraft,
  renderSuccessorPredecessorReservationComment,
  successorInitializationKey,
  successorPredecessorTailSha256,
  successorReleaseDraftSha256,
  type SuccessorReleaseDraft,
} from "./successor-release-initialization";
import {
  createReleaseLedgerTailCommitment,
  formatReleaseEventComment,
  parseReleaseEventComment,
  parseReleaseLedgerTailCommitment,
  releaseEventSha256,
  stableJson,
  validateReleaseLedger,
  type GithubIssueCommentSnapshot,
  type GithubIssueSnapshot,
  type ReleaseLedgerTailCommitment,
  type ReleaseTransitionEvent,
} from "./release-ledger";
import type { ControllerOperationIntent } from "./controller-operation-provenance";

const commitPattern = /^[a-f0-9]{40}$/;
const sha256Pattern = /^[a-f0-9]{64}$/;

export function assertTrustedBoundaryFileUnchanged(
  path: string,
  candidateBytes: Uint8Array,
  trustedBytes: Uint8Array,
): void {
  const equal =
    candidateBytes.byteLength === trustedBytes.byteLength &&
    candidateBytes.every((byte, index) => byte === trustedBytes[index]);
  if (!equal) {
    throw new Error(
      `candidate changed trusted boundary ${path}; bootstrap review is required.`,
    );
  }
}
const controllerRunUrlPattern =
  /^https:\/\/github\.com\/farazmunirgohar-vxa\/Veroxa\/actions\/runs\/[1-9][0-9]*\/attempts\/[1-9][0-9]*$/u;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const exactKeys = (
  value: Record<string, unknown>,
  expected: readonly string[],
  path: string,
): void => {
  const expectedSet = new Set(expected);
  for (const key of Object.keys(value)) {
    if (!expectedSet.has(key))
      throw new Error(`${path}.${key} is unsupported.`);
  }
  for (const key of expected) {
    if (!(key in value)) throw new Error(`${path}.${key} is required.`);
  }
};

const positiveInteger = (value: unknown, path: string): number => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(`${path} must be a positive integer.`);
  }
  return value;
};

const stringAt = (value: unknown, path: string): string => {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${path} must be a non-empty string.`);
  }
  return value;
};

const commitAt = (value: unknown, path: string): string => {
  const commit = stringAt(value, path);
  if (!commitPattern.test(commit)) {
    throw new Error(`${path} must be a lowercase Git commit.`);
  }
  return commit;
};

export interface TrustedCheckpointIdentity {
  runId: number;
  runAttempt: number;
  checkRunId: number;
  artifactId: number;
  artifactName: string;
  artifactDigest: string;
  contractSha256: string;
}

interface TrustedControllerRequestBase {
  schemaVersion: 1;
  recordKind: "veroxa_trusted_release_request";
  releaseId: string;
  pullRequestNumber: number;
  expectedCandidateHead: string;
  expectedBaseHead: string;
  expectedLedgerTail: ReleaseLedgerTailCommitment;
  operationId: string;
}

export interface TrustedAppendRequest extends TrustedControllerRequestBase {
  operation: "append_event";
  checkpoint: null;
  event: ReleaseTransitionEvent;
}

export interface TrustedMergeRequest extends TrustedControllerRequestBase {
  operation: "merge";
  checkpoint: TrustedCheckpointIdentity;
  event: null;
}

export interface TrustedInitializeReleaseRequest {
  schemaVersion: 1;
  recordKind: "veroxa_trusted_release_request";
  operation: "initialize_release";
  releaseId: string;
  pullRequestNumber: number;
  expectedCandidateHead: string;
  expectedBaseHead: string;
  /** Must be null: the successor has no ledger before genesis. */
  expectedLedgerTail: null;
  predecessorLedgerTail: ReleaseLedgerTailCommitment;
  operationId: string;
  checkpoint: null;
  event: null;
}

export type TrustedControllerRequest =
  | TrustedAppendRequest
  | TrustedMergeRequest
  | TrustedInitializeReleaseRequest;

type TrustedControllerOperationInput =
  | (Omit<TrustedAppendRequest, "operationId"> & { operationId?: string })
  | (Omit<TrustedMergeRequest, "operationId"> & { operationId?: string })
  | (Omit<TrustedInitializeReleaseRequest, "operationId"> & {
      operationId?: string;
    });

export function trustedControllerOperationId(
  request: TrustedControllerOperationInput,
): string {
  const event = request.event
    ? {
        ...request.event,
        occurredAt: "controller-stamped",
        evidence: request.event.evidence.filter(
          (item) => item.kind !== "controller_operation",
        ),
      }
    : null;
  const canonical = {
    schemaVersion: request.schemaVersion,
    recordKind: request.recordKind,
    operation: request.operation,
    releaseId: request.releaseId,
    pullRequestNumber: request.pullRequestNumber,
    expectedCandidateHead: request.expectedCandidateHead,
    expectedBaseHead: request.expectedBaseHead,
    expectedLedgerTail: request.expectedLedgerTail,
    checkpoint: request.checkpoint,
    event,
    ...(request.operation === "initialize_release"
      ? { predecessorLedgerTail: request.predecessorLedgerTail }
      : {}),
  };
  return createHash("sha256").update(stableJson(canonical)).digest("hex");
}

const parseCheckpointIdentity = (value: unknown): TrustedCheckpointIdentity => {
  if (!isObject(value)) throw new Error("controller checkpoint is required.");
  exactKeys(
    value,
    [
      "runId",
      "runAttempt",
      "checkRunId",
      "artifactId",
      "artifactName",
      "artifactDigest",
      "contractSha256",
    ],
    "controller.checkpoint",
  );
  const artifactDigest = stringAt(
    value.artifactDigest,
    "controller.checkpoint.artifactDigest",
  );
  const contractSha256 = stringAt(
    value.contractSha256,
    "controller.checkpoint.contractSha256",
  );
  if (
    !/^sha256:[a-f0-9]{64}$/.test(artifactDigest) ||
    !sha256Pattern.test(contractSha256)
  ) {
    throw new Error("controller checkpoint digests are malformed.");
  }
  return {
    runId: positiveInteger(value.runId, "controller.checkpoint.runId"),
    runAttempt: positiveInteger(
      value.runAttempt,
      "controller.checkpoint.runAttempt",
    ),
    checkRunId: positiveInteger(
      value.checkRunId,
      "controller.checkpoint.checkRunId",
    ),
    artifactId: positiveInteger(
      value.artifactId,
      "controller.checkpoint.artifactId",
    ),
    artifactName: stringAt(
      value.artifactName,
      "controller.checkpoint.artifactName",
    ),
    artifactDigest,
    contractSha256,
  };
};

export function parseTrustedControllerRequest(
  value: unknown,
): TrustedControllerRequest {
  if (!isObject(value))
    throw new Error("controller request must be an object.");
  const operation = value.operation;
  exactKeys(
    value,
    operation === "initialize_release"
      ? [
          "schemaVersion",
          "recordKind",
          "operation",
          "releaseId",
          "pullRequestNumber",
          "expectedCandidateHead",
          "expectedBaseHead",
          "expectedLedgerTail",
          "predecessorLedgerTail",
          "operationId",
          "checkpoint",
          "event",
        ]
      : [
          "schemaVersion",
          "recordKind",
          "operation",
          "releaseId",
          "pullRequestNumber",
          "expectedCandidateHead",
          "expectedBaseHead",
          "expectedLedgerTail",
          "operationId",
          "checkpoint",
          "event",
        ],
    "controller",
  );
  if (
    value.schemaVersion !== 1 ||
    value.recordKind !== "veroxa_trusted_release_request" ||
    (value.operation !== "append_event" &&
      value.operation !== "merge" &&
      value.operation !== "initialize_release")
  ) {
    throw new Error("controller request identity is invalid.");
  }
  const operationId = stringAt(value.operationId, "controller.operationId");
  if (!sha256Pattern.test(operationId)) {
    throw new Error(
      "controller.operationId must be a lowercase SHA-256 digest.",
    );
  }
  const common = {
    schemaVersion: 1 as const,
    recordKind: "veroxa_trusted_release_request" as const,
    releaseId: stringAt(value.releaseId, "controller.releaseId"),
    pullRequestNumber: positiveInteger(
      value.pullRequestNumber,
      "controller.pullRequestNumber",
    ),
    expectedCandidateHead: commitAt(
      value.expectedCandidateHead,
      "controller.expectedCandidateHead",
    ),
    expectedBaseHead: commitAt(
      value.expectedBaseHead,
      "controller.expectedBaseHead",
    ),
    operationId,
  };
  if (value.operation === "initialize_release") {
    if (
      value.expectedLedgerTail !== null ||
      value.checkpoint !== null ||
      value.event !== null
    ) {
      throw new Error(
        "initialize_release requires no successor tail, checkpoint, or event.",
      );
    }
    const parsed: TrustedInitializeReleaseRequest = {
      ...common,
      operation: "initialize_release",
      expectedLedgerTail: null,
      predecessorLedgerTail: parseReleaseLedgerTailCommitment(
        value.predecessorLedgerTail,
      ),
      checkpoint: null,
      event: null,
    };
    if (trustedControllerOperationId(parsed) !== operationId) {
      throw new Error(
        "trusted initialize_release operationId is not canonical.",
      );
    }
    return parsed;
  }
  const base = {
    ...common,
    expectedLedgerTail: parseReleaseLedgerTailCommitment(
      value.expectedLedgerTail,
    ),
  };
  if (value.operation === "append_event") {
    if (value.checkpoint !== null || !isObject(value.event)) {
      throw new Error(
        "append_event requires one event and forbids merge checkpoint input.",
      );
    }
    const event = parseReleaseEventComment(
      formatReleaseEventComment(
        value.event as unknown as ReleaseTransitionEvent,
      ),
    );
    const provenance = event.evidence.filter(
      (item) => item.kind === "controller_operation",
    );
    if (provenance.length !== 1 || provenance[0]?.digest !== operationId) {
      throw new Error(
        "trusted append event must bind its exact controller operation digest.",
      );
    }
    const parsed: TrustedAppendRequest = {
      ...base,
      operation: "append_event",
      checkpoint: null,
      event,
    };
    if (trustedControllerOperationId(parsed) !== operationId) {
      throw new Error("trusted append operationId is not canonical.");
    }
    return parsed;
  }
  if (value.event !== null) {
    throw new Error("merge requests must not provide a ledger event.");
  }
  const checkpoint = parseCheckpointIdentity(value.checkpoint);
  const expectedArtifactName =
    `veroxa-release-checkpoint-v1-${base.releaseId}-` +
    `${base.expectedCandidateHead}-${checkpoint.runId}-${checkpoint.runAttempt}`;
  if (checkpoint.artifactName !== expectedArtifactName) {
    throw new Error(
      "trusted merge checkpoint artifact name does not match its exact release, candidate, run, and attempt.",
    );
  }
  const parsed: TrustedMergeRequest = {
    ...base,
    operation: "merge",
    checkpoint,
    event: null,
  };
  if (trustedControllerOperationId(parsed) !== operationId) {
    throw new Error("trusted merge operationId is not canonical.");
  }
  return parsed;
}

export interface TrustedPullRequestSnapshot {
  number: number;
  state: "open" | "closed";
  draft: boolean;
  mergeable: boolean | null;
  restAutoMergeRequestPresent: boolean;
  graphAutoMergeRequestPresent: boolean;
  repositoryAllowsAutoMerge: boolean;
  isInMergeQueue: boolean;
  isMergeQueueEnabled: boolean;
  mergeQueuePresent: boolean;
  mergeQueueEntryPresent: boolean;
  mergeStateStatus: string;
  activeMergeQueueRuleCount: number;
  merged: boolean;
  mergedAt: string | null;
  mergeCommitSha: string | null;
  mergeCommitParents: readonly string[] | null;
  mergeCommitTree: string | null;
  mainHead: string | null;
  mergeCommitOnBase: boolean;
  headSha: string;
  headRef: string;
  headRepository: string;
  baseSha: string;
  baseRef: string;
  baseRepository: string;
}

const safeMergeStateStatuses = new Set([
  "BEHIND",
  "BLOCKED",
  "CLEAN",
  "DIRTY",
  "DRAFT",
  "HAS_HOOKS",
  "UNKNOWN",
  "UNSTABLE",
]);

export function parseTrustedRepositoryAllowsAutoMerge(
  value: unknown,
  expectedRepository: string,
): boolean {
  if (
    !isObject(value) ||
    value.full_name !== expectedRepository ||
    value.default_branch !== "main" ||
    typeof value.allow_auto_merge !== "boolean"
  ) {
    throw new Error(
      "trusted repository auto-merge policy readback is missing or malformed.",
    );
  }
  return value.allow_auto_merge;
}

export function parseTrustedRestAutoMergeRequestPresent(
  value: unknown,
): boolean {
  if (
    !isObject(value) ||
    !("auto_merge" in value) ||
    (value.auto_merge !== null && !isObject(value.auto_merge))
  ) {
    throw new Error(
      "trusted REST pull-request auto_merge readback is missing or malformed.",
    );
  }
  return value.auto_merge !== null;
}

export interface TrustedPullRequestMergeAutomationGraphqlReadback {
  graphHeadSha: string;
  graphBaseSha: string;
  graphAutoMergeRequestPresent: boolean;
  isInMergeQueue: boolean;
  isMergeQueueEnabled: boolean;
  mergeQueuePresent: boolean;
  mergeQueueEntryPresent: boolean;
  mergeStateStatus: string;
}

export function parseTrustedPullRequestMergeAutomationGraphql(
  value: unknown,
  expectedRepository: string,
  expectedPullRequestNumber: number,
): TrustedPullRequestMergeAutomationGraphqlReadback {
  if (!isObject(value) || "errors" in value) {
    throw new Error("trusted pull-request merge-automation query failed.");
  }
  const data = isObject(value.data) ? value.data : {};
  const repository = isObject(data.repository) ? data.repository : {};
  const pull = isObject(repository.pullRequest)
    ? repository.pullRequest
    : {};
  if (
    repository.nameWithOwner !== expectedRepository ||
    pull.number !== expectedPullRequestNumber ||
    !("autoMergeRequest" in pull) ||
    (pull.autoMergeRequest !== null && !isObject(pull.autoMergeRequest)) ||
    typeof pull.isInMergeQueue !== "boolean" ||
    typeof pull.isMergeQueueEnabled !== "boolean" ||
    !("mergeQueue" in pull) ||
    (pull.mergeQueue !== null && !isObject(pull.mergeQueue)) ||
    !("mergeQueueEntry" in pull) ||
    (pull.mergeQueueEntry !== null && !isObject(pull.mergeQueueEntry)) ||
    typeof pull.mergeStateStatus !== "string"
  ) {
    throw new Error(
      "trusted pull-request merge-automation readback is missing or malformed.",
    );
  }
  return {
    graphHeadSha: commitAt(pull.headRefOid, "pull.headRefOid"),
    graphBaseSha: commitAt(pull.baseRefOid, "pull.baseRefOid"),
    graphAutoMergeRequestPresent: pull.autoMergeRequest !== null,
    isInMergeQueue: pull.isInMergeQueue,
    isMergeQueueEnabled: pull.isMergeQueueEnabled,
    mergeQueuePresent: pull.mergeQueue !== null,
    mergeQueueEntryPresent: pull.mergeQueueEntry !== null,
    mergeStateStatus: pull.mergeStateStatus,
  };
}

export function assertTrustedPullRequestRevisionReadback(
  restHeadSha: unknown,
  restBaseSha: unknown,
  graphHeadSha: unknown,
  graphBaseSha: unknown,
): void {
  const restHead = commitAt(restHeadSha, "REST pull.head.sha");
  const restBase = commitAt(restBaseSha, "REST pull.base.sha");
  const graphHead = commitAt(graphHeadSha, "GraphQL pull.headRefOid");
  const graphBase = commitAt(graphBaseSha, "GraphQL pull.baseRefOid");
  if (restHead !== graphHead || restBase !== graphBase) {
    throw new Error(
      "REST and GraphQL pull-request revisions changed during merge-automation readback.",
    );
  }
}

export function activeMergeQueueRuleCountFromGithubPages(
  pages: readonly unknown[],
): number {
  if (pages.length === 0) {
    throw new Error("active branch-rule readback has no pages.");
  }
  let count = 0;
  for (const [pageIndex, page] of pages.entries()) {
    if (!Array.isArray(page) || page.length > 100) {
      throw new Error(`active branch-rule page ${pageIndex + 1} is malformed.`);
    }
    for (const [ruleIndex, rule] of page.entries()) {
      if (!isObject(rule) || typeof rule.type !== "string") {
        throw new Error(
          `active branch rule ${pageIndex + 1}:${ruleIndex + 1} is malformed.`,
        );
      }
      if (rule.type === "merge_queue") count += 1;
    }
  }
  return count;
}

export function assertTrustedIndependentMergeAutomationDisabled(
  pull: TrustedPullRequestSnapshot,
): void {
  const booleanFields = [
    pull.restAutoMergeRequestPresent,
    pull.graphAutoMergeRequestPresent,
    pull.repositoryAllowsAutoMerge,
    pull.isInMergeQueue,
    pull.isMergeQueueEnabled,
    pull.mergeQueuePresent,
    pull.mergeQueueEntryPresent,
  ];
  if (
    booleanFields.some((value) => typeof value !== "boolean") ||
    typeof pull.mergeStateStatus !== "string" ||
    !safeMergeStateStatuses.has(pull.mergeStateStatus) ||
    !Number.isInteger(pull.activeMergeQueueRuleCount) ||
    pull.activeMergeQueueRuleCount < 0 ||
    pull.restAutoMergeRequestPresent ||
    pull.graphAutoMergeRequestPresent ||
    pull.repositoryAllowsAutoMerge ||
    pull.isInMergeQueue ||
    pull.isMergeQueueEnabled ||
    pull.mergeQueuePresent ||
    pull.mergeQueueEntryPresent ||
    pull.activeMergeQueueRuleCount !== 0
  ) {
    throw new Error(
      "trusted controller requires repository auto-merge disabled and no PR auto-merge, merge queue, merge group, or active merge-queue rule.",
    );
  }
}

export interface TrustedCheckRunSnapshot {
  id: number;
  name: string;
  headSha: string;
  status: string;
  conclusion: string | null;
  appSlug: string;
  detailsUrl: string;
  workflowPath: string;
  runId: number;
  runAttempt: number;
  pullRequestNumber: number;
  baseCommit: string;
  integrationCommit: string;
  integrationTree: string;
  attestationArtifactId: number;
}

export interface TrustedReviewThreadSnapshot {
  isResolved: boolean;
  isOutdated: boolean;
  authors: readonly {
    login: string;
    association: string;
  }[];
}

export interface TrustedControllerSnapshot {
  contract: ReleaseContract;
  issue: GithubIssueSnapshot;
  comments: readonly GithubIssueCommentSnapshot[];
  pullRequest: TrustedPullRequestSnapshot;
}

export interface TrustedReleaseInitializationSnapshot {
  predecessorContract: ReleaseContract;
  predecessorIssue: GithubIssueSnapshot;
  predecessorComments: readonly GithubIssueCommentSnapshot[];
  candidateContract: ReleaseContract;
  candidatePullRequest: TrustedPullRequestSnapshot;
}

export interface TrustedReleaseInitializationPlan {
  draft: SuccessorReleaseDraft;
  draftSha256: string;
  initializationKey: string;
  predecessorTailSha256: string;
}

/**
 * Derive the immutable successor ledger identity without consulting live PR,
 * branch, comment, or lock state. The controller uses this narrow identity
 * before semantic admission so an interrupted run can relock only the exact
 * predecessor and successor issues even after the route has drifted.
 */
export function deriveTrustedReleaseInitializationIdentity(
  request: TrustedInitializeReleaseRequest,
  predecessorContract: ReleaseContract,
  candidateContract: ReleaseContract,
): TrustedReleaseInitializationPlan {
  if (
    request.predecessorLedgerTail.releaseId !== predecessorContract.releaseId ||
    request.predecessorLedgerTail.issueNumber !==
      predecessorContract.mutableStateAuthority.issueNumber ||
    !isVirginReleaseSeed(candidateContract) ||
    candidateContract.releaseId !== request.releaseId ||
    candidateContract.releaseId === predecessorContract.releaseId ||
    candidateContract.mutableStateAuthority.repository !==
      predecessorContract.mutableStateAuthority.repository ||
    candidateContract.connectedSystems.github.pullRequestNumber !==
      request.pullRequestNumber ||
    candidateContract.connectedSystems.github.repository !==
      candidateContract.mutableStateAuthority.repository
  ) {
    throw new Error(
      "initialize_release immutable predecessor, seed, repository, or request identity drifted.",
    );
  }
  const draft = successorDraftFromContract(candidateContract);
  if (
    draft.pullRequestNumber !== request.pullRequestNumber ||
    draft.sourceBranch !== candidateContract.connectedSystems.github.sourceBranch
  ) {
    throw new Error("successor seed draft does not bind the requested PR.");
  }
  return {
    draft,
    draftSha256: successorReleaseDraftSha256(draft),
    initializationKey: successorInitializationKey(
      draft,
      request.expectedCandidateHead,
      request.expectedBaseHead,
    ),
    predecessorTailSha256: successorPredecessorTailSha256(
      request.predecessorLedgerTail,
    ),
  };
}

/**
 * Every successor operation remains serialized on the exact predecessor commit
 * admitted by initialize_release. A descendant carrying the same release ID is
 * not interchangeable authority and requires a new initialization.
 */
export function assertExactSuccessorOperationBase(
  contract: ReleaseContract,
  operationBaseHead: string,
): void {
  if (!hasReleaseInitializationReceipt(contract)) return;
  if (
    !commitPattern.test(operationBaseHead) ||
    operationBaseHead !== contract.initialization.seedBaseHead ||
    contract.initialization.controllerWorkflowSha !==
      contract.initialization.seedBaseHead ||
    contract.initialization.genesisControllerWorkflowSha !==
      contract.initialization.seedBaseHead
  ) {
    throw new Error(
      "successor operation base must equal its exact initialization seed base.",
    );
  }
}

/** Bind the receipt and artifact to the canonical initialize request itself. */
export function validateSuccessorInitializationIntent(
  contract: ReleaseContract,
  predecessorTail: ReleaseLedgerTailCommitment,
  genesisIntent: ControllerOperationIntent,
  finalizerIntent: ControllerOperationIntent,
): void {
  if (!hasReleaseInitializationReceipt(contract)) {
    throw new Error("successor initialization intent requires a receipt.");
  }
  const receipt = contract.initialization;
  const reconstructed = parseTrustedControllerRequest({
    schemaVersion: 1,
    recordKind: "veroxa_trusted_release_request",
    operation: "initialize_release",
    releaseId: contract.releaseId,
    pullRequestNumber: contract.connectedSystems.github.pullRequestNumber,
    expectedCandidateHead: receipt.seedCandidateHead,
    expectedBaseHead: receipt.seedBaseHead,
    expectedLedgerTail: null,
    predecessorLedgerTail: predecessorTail,
    operationId: receipt.operationId,
    checkpoint: null,
    event: null,
  });
  const expectedRequestSha256 = createHash("sha256")
    .update(stableJson(reconstructed))
    .digest("hex");
  const commonIntentMatches = (intent: ControllerOperationIntent): boolean =>
    intent.requestSha256 === expectedRequestSha256 &&
    intent.operationId === receipt.operationId &&
    intent.releaseId === contract.releaseId &&
    intent.operation === "initialize_release" &&
    intent.expectedCandidateHead === receipt.seedCandidateHead &&
    intent.expectedBaseHead === receipt.seedBaseHead &&
    intent.expectedLedgerTailSha256 === receipt.predecessorTailSha256;
  if (
    receipt.requestSha256 !== expectedRequestSha256 ||
    !commonIntentMatches(genesisIntent) ||
    !commonIntentMatches(finalizerIntent) ||
    genesisIntent.runId !== receipt.genesisControllerRunId ||
    genesisIntent.runAttempt !== receipt.genesisControllerRunAttempt ||
    genesisIntent.workflowSha !== receipt.genesisControllerWorkflowSha ||
    finalizerIntent.runId !== receipt.controllerRunId ||
    finalizerIntent.runAttempt !== receipt.controllerRunAttempt ||
    finalizerIntent.workflowSha !== receipt.controllerWorkflowSha
  ) {
    throw new Error(
      "successor initialization receipt and intent do not bind the canonical initialize request.",
    );
  }
}

/**
 * Bind a materialized successor receipt to the exact closed contract and
 * ledger that existed at its seed base. This is re-run by hosted checks and by
 * every trusted controller operation; receipt prose cannot rewrite lineage.
 */
export function validateSuccessorPredecessorLineage(
  successor: ReleaseContract,
  predecessor: ReleaseContract,
  predecessorIssue: GithubIssueSnapshot,
  predecessorComments: readonly GithubIssueCommentSnapshot[],
): ReleaseLedgerTailCommitment {
  if (!hasReleaseInitializationReceipt(successor)) {
    throw new Error("successor predecessor validation requires a receipt.");
  }
  const receipt = successor.initialization;
  if (
    receipt.controllerWorkflowSha !== receipt.seedBaseHead ||
    receipt.predecessorReleaseId !== predecessor.releaseId ||
    receipt.predecessorIssueNumber !==
      predecessor.mutableStateAuthority.issueNumber ||
    successor.mutableStateAuthority.repository !==
      predecessor.mutableStateAuthority.repository
  ) {
    throw new Error(
      "successor receipt does not bind the exact predecessor contract at its seed base.",
    );
  }
  const state = validateReleaseLedger(
    predecessor,
    predecessorIssue,
    predecessorComments,
  );
  const tail = createReleaseLedgerTailCommitment(predecessor, state);
  const expectedReservationBody = renderSuccessorPredecessorReservationComment({
    schemaVersion: 1,
    recordKind: "veroxa_successor_predecessor_reservation",
    predecessorTailSha256: receipt.predecessorTailSha256,
    initializationKey: receipt.initializationKey,
    operationId: receipt.operationId,
    releaseId: successor.releaseId,
    pullRequestNumber: successor.connectedSystems.github.pullRequestNumber,
    seedCandidateHead: receipt.seedCandidateHead,
    seedBaseHead: receipt.seedBaseHead,
  });
  const reservationComments = predecessorComments.filter(
    (comment) =>
      comment.authorLogin ===
        predecessor.controllerAuthority.commentAuthorLogin &&
      comment.authorId === predecessor.controllerAuthority.commentAuthorId &&
      comment.authorType === predecessor.controllerAuthority.commentAuthorType &&
      hasExactSuccessorPredecessorReservationPrefix(comment.body),
  );
  for (const comment of reservationComments) {
    parseSuccessorPredecessorReservationComment(comment.body);
  }
  const reservation = reservationComments[0];
  if (
    predecessorIssue.state !== "closed" ||
    state.currentGate !== "closed" ||
    state.status !== "CLOSED" ||
    successorPredecessorTailSha256(tail) !== receipt.predecessorTailSha256 ||
    reservationComments.length !== 1 ||
    !reservation ||
    reservation.id !== receipt.predecessorReservationCommentId ||
    reservation.body !== expectedReservationBody ||
    createHash("sha256").update(reservation.body).digest("hex") !==
      receipt.predecessorReservationSha256 ||
    reservation.createdAt !== reservation.updatedAt ||
    reservation.authorLogin !==
      predecessor.controllerAuthority.commentAuthorLogin ||
    reservation.authorId !== predecessor.controllerAuthority.commentAuthorId ||
    reservation.authorType !== predecessor.controllerAuthority.commentAuthorType
  ) {
    throw new Error(
      "successor receipt does not bind one exact terminal predecessor ledger tail.",
    );
  }
  return tail;
}

const successorDraftFromContract = (
  contract: ReleaseContract,
): SuccessorReleaseDraft =>
  parseSuccessorReleaseDraft({
    schemaVersion: 1,
    recordKind: "veroxa_successor_release_draft",
    releaseId: contract.releaseId,
    outcome: contract.outcome,
    acceptanceCriteria: contract.acceptanceCriteria,
    pullRequestNumber: contract.connectedSystems.github.pullRequestNumber,
    sourceBranch: contract.connectedSystems.github.sourceBranch,
  });

/**
 * Admit only a draft successor against a terminal predecessor. This deliberately
 * does not accept an existing successor issue: issue identity is created by the
 * serialized controller and reconciled by its immutable initialization marker.
 */
export function validateTrustedReleaseInitializationRequest(
  request: TrustedInitializeReleaseRequest,
  snapshot: TrustedReleaseInitializationSnapshot,
): TrustedReleaseInitializationPlan {
  const plan = deriveTrustedReleaseInitializationIdentity(
    request,
    snapshot.predecessorContract,
    snapshot.candidateContract,
  );
  const predecessorState = validateReleaseLedger(
    snapshot.predecessorContract,
    snapshot.predecessorIssue,
    snapshot.predecessorComments,
    null,
    request.predecessorLedgerTail,
  );
  if (
    predecessorState.currentGate !== "closed" ||
    predecessorState.status !== "CLOSED" ||
    snapshot.predecessorIssue.state !== "closed"
  ) {
    throw new Error(
      "initialize_release requires the exact predecessor ledger to be terminal and closed.",
    );
  }
  const candidate = snapshot.candidateContract;
  const pull = snapshot.candidatePullRequest;
  assertTrustedIndependentMergeAutomationDisabled(pull);
  if (
    pull.number !== request.pullRequestNumber ||
    pull.state !== "open" ||
    pull.draft !== true ||
    pull.merged ||
    pull.mergedAt !== null ||
    pull.mergeCommitSha !== null ||
    pull.headSha !== request.expectedCandidateHead ||
    pull.baseSha !== request.expectedBaseHead ||
    pull.headRef !== candidate.connectedSystems.github.sourceBranch ||
    pull.baseRef !== candidate.connectedSystems.github.branch ||
    pull.headRepository !== candidate.mutableStateAuthority.repository ||
    pull.baseRepository !== candidate.mutableStateAuthority.repository
  ) {
    throw new Error(
      "initialize_release requires the exact open draft PR, canonical source/base, and virgin v2 seed.",
    );
  }
  if (
    plan.draft.pullRequestNumber !== request.pullRequestNumber ||
    plan.draft.sourceBranch !== pull.headRef
  ) {
    throw new Error("successor seed draft does not bind the requested PR.");
  }
  return plan;
}

export type TrustedMergeRefState = "pre_cas" | "cas_applied";
export type TrustedMergeRefAction =
  | "write_cas"
  | "wait_for_reconciliation"
  | "reconcile_closed";

export function assertTrustedMergeWorkflowOrigin(
  workflowSha: string,
  request: Pick<TrustedMergeRequest, "expectedBaseHead">,
): void {
  if (
    !commitPattern.test(workflowSha) ||
    workflowSha !== request.expectedBaseHead
  ) {
    throw new Error(
      "trusted merge recovery must use the exact workflow from its expected base head.",
    );
  }
}

export function trustedMergeRefAction(
  refState: TrustedMergeRefState,
  pullRequestState: TrustedPullRequestSnapshot["state"],
): TrustedMergeRefAction {
  if (refState === "pre_cas") {
    if (pullRequestState !== "open") {
      throw new Error("a closed pull request cannot enter pre-CAS state.");
    }
    return "write_cas";
  }
  return pullRequestState === "open"
    ? "wait_for_reconciliation"
    : "reconcile_closed";
}

export function classifyTrustedMergeRefState(input: {
  mainHead: string;
  expectedBaseHead: string;
  integrationCommit: string;
  integrationOnMain: boolean;
  pullRequest: Pick<
    TrustedPullRequestSnapshot,
    "state" | "merged" | "mergeCommitSha"
  >;
}): TrustedMergeRefState {
  for (const [name, value] of [
    ["mainHead", input.mainHead],
    ["expectedBaseHead", input.expectedBaseHead],
    ["integrationCommit", input.integrationCommit],
  ] as const) {
    if (!commitPattern.test(value)) {
      throw new Error(`trusted merge ref ${name} is malformed.`);
    }
  }
  const pullRequest = input.pullRequest;
  if (
    pullRequest.state === "open" &&
    pullRequest.merged === false &&
    input.mainHead === input.expectedBaseHead
  ) {
    return "pre_cas";
  }
  if (
    pullRequest.state === "open" &&
    pullRequest.merged === false &&
    input.mainHead === input.integrationCommit &&
    input.integrationOnMain
  ) {
    return "cas_applied";
  }
  if (
    pullRequest.state === "closed" &&
    pullRequest.merged === true &&
    pullRequest.mergeCommitSha === input.integrationCommit &&
    input.mainHead === input.integrationCommit &&
    input.integrationOnMain
  ) {
    return "cas_applied";
  }
  throw new Error(
    "trusted merge ref state is neither exact pre-CAS nor recoverable post-CAS.",
  );
}

const validateSnapshotIdentity = (
  request: TrustedAppendRequest | TrustedMergeRequest,
  snapshot: TrustedControllerSnapshot,
) => {
  const { contract, pullRequest } = snapshot;
  if (
    contract.releaseId !== request.releaseId ||
    contract.connectedSystems.github.pullRequestNumber !==
      request.pullRequestNumber ||
    pullRequest.number !== request.pullRequestNumber ||
    pullRequest.headSha !== request.expectedCandidateHead ||
    pullRequest.headRef !== contract.connectedSystems.github.sourceBranch ||
    pullRequest.headRepository !== contract.mutableStateAuthority.repository ||
    pullRequest.baseRef !== contract.connectedSystems.github.branch ||
    pullRequest.baseRepository !== contract.mutableStateAuthority.repository
  ) {
    throw new Error(
      "trusted controller PR, branch, head, or contract identity drifted.",
    );
  }
  return validateReleaseLedger(
    contract,
    snapshot.issue,
    snapshot.comments,
    null,
    request.expectedLedgerTail,
  );
};

const assertPremergePullRequest = (
  request: TrustedAppendRequest | TrustedMergeRequest,
  snapshot: TrustedControllerSnapshot,
): void => {
  const pull = snapshot.pullRequest;
  assertTrustedIndependentMergeAutomationDisabled(pull);
  if (
    pull.state !== "open" ||
    pull.merged ||
    pull.baseSha !== request.expectedBaseHead ||
    pull.mergeCommitSha !== null ||
    pull.mergedAt !== null
  ) {
    throw new Error(
      "trusted premerge operation requires the exact open, unmerged PR and base.",
    );
  }
};

const assertPostmergePullRequest = (
  request: TrustedAppendRequest | TrustedMergeRequest,
  snapshot: TrustedControllerSnapshot,
  expectedMergeCommit: string | null,
  expectedTree: string | null = null,
): void => {
  const pull = snapshot.pullRequest;
  const exactLiveMain = pull.mainHead === expectedMergeCommit;
  const oneTimeControllerInstallRepair =
    isOneTimeControllerInstallRelease(snapshot.contract) &&
    pull.mergeCommitOnBase;
  if (
    pull.state !== "closed" ||
    !pull.merged ||
    !pull.mergedAt ||
    !pull.mergeCommitSha ||
    pull.mergeCommitSha !== expectedMergeCommit ||
    !pull.mergeCommitParents ||
    pull.mergeCommitParents.length !== 2 ||
    pull.mergeCommitParents[0] !== request.expectedBaseHead ||
    pull.mergeCommitParents[1] !== request.expectedCandidateHead ||
    (!exactLiveMain && !oneTimeControllerInstallRepair) ||
    (expectedTree !== null && pull.mergeCommitTree !== expectedTree)
  ) {
    throw new Error(
      "trusted postmerge operation requires the exact merged PR, two parents, tree, and exact live-main commit (except the named one-time controller-install repair).",
    );
  }
};

const semanticEvent = (event: ReleaseTransitionEvent): unknown => ({
  ...event,
  occurredAt: "controller-stamped",
  evidence: event.evidence.map((item) =>
    item.kind === "controller_operation"
      ? { ...item, url: "controller-run" }
      : item,
  ),
});

export function materializeTrustedAppendEvent(
  request: TrustedAppendRequest,
  controllerRunUrl: string,
  occurredAt: string,
): ReleaseTransitionEvent {
  if (
    Number.isNaN(Date.parse(occurredAt)) ||
    !controllerRunUrlPattern.test(controllerRunUrl)
  ) {
    throw new Error("trusted append materialization identity is malformed.");
  }
  return {
    ...request.event,
    occurredAt,
    evidence: request.event.evidence.map((item) =>
      item.kind === "controller_operation"
        ? { ...item, url: controllerRunUrl, digest: request.operationId }
        : item,
    ),
  };
}

export interface TrustedAppendAppliedState {
  applied: boolean;
  needsIssueClose: boolean;
  event: ReleaseTransitionEvent | null;
}

export function trustedAppendAppliedState(
  request: TrustedAppendRequest,
  snapshot: TrustedControllerSnapshot,
): TrustedAppendAppliedState {
  let state;
  try {
    state = validateReleaseLedger(
      snapshot.contract,
      request.event.to === "closed"
        ? { ...snapshot.issue, state: "closed" }
        : snapshot.issue,
      snapshot.comments,
    );
  } catch {
    return { applied: false, needsIssueClose: false, event: null };
  }
  const last = state.lastEvent;
  const operation = last.evidence.find(
    (item) => item.kind === "controller_operation",
  );
  const applied =
    operation?.digest === request.operationId &&
    stableJson(semanticEvent(last)) ===
      stableJson(semanticEvent(request.event));
  return {
    applied,
    needsIssueClose:
      applied &&
      request.event.to === "closed" &&
      snapshot.issue.state === "open",
    event: applied ? last : null,
  };
}

export function validateTrustedAppendRequest(
  request: TrustedAppendRequest,
  snapshot: TrustedControllerSnapshot,
  event: ReleaseTransitionEvent = request.event,
  commentCreatedAt: string = event.occurredAt,
): string {
  const state = validateSnapshotIdentity(request, snapshot);
  assertTrustedIndependentMergeAutomationDisabled(snapshot.pullRequest);
  if (isSeedPendingRelease(snapshot.contract)) {
    if (
      !isMaterializedReleaseSeed(snapshot.contract) ||
      state.currentGate !== "planned" ||
      state.status !== "WORKING" ||
      event.sequence !== 1 ||
      event.from !== "planned" ||
      event.to !== "built" ||
      event.status !== "WORKING" ||
      event.candidateHead !== request.expectedCandidateHead
    ) {
      throw new Error(
        "a materialized v2 seed admits only its exact planned-to-built first controller event before checkpoint materialization.",
      );
    }
  }
  if (
    releaseStages.indexOf(state.currentGate) < releaseStages.indexOf("merged")
  ) {
    assertPremergePullRequest(request, snapshot);
  } else {
    assertPostmergePullRequest(request, snapshot, state.mergeCommit);
  }
  // A source commit can legitimately replace the PR head while the ledger is
  // still pinned to its last accepted candidate. The first response must be a
  // same-gate blocker that retains that old candidate; only its following
  // WORKING recovery may bind the replacement head. Keep this exception
  // deliberately narrow so it cannot become a general stale-head append.
  const retainsPinnedCandidateInBlocker =
    event.status === "BLOCKED" &&
    event.from === state.currentGate &&
    event.to === state.currentGate &&
    state.candidateHead !== null &&
    event.candidateHead === state.candidateHead;
  if (
    event.releaseId !== request.releaseId ||
    event.sequence !== state.eventCount ||
    event.from !== state.currentGate ||
    event.previousEventSha256 !== state.lastEventSha256 ||
    (event.candidateHead !== null &&
      event.candidateHead !== request.expectedCandidateHead &&
      !retainsPinnedCandidateInBlocker) ||
    Number.isNaN(Date.parse(commentCreatedAt)) ||
    Math.abs(Date.parse(event.occurredAt) - Date.parse(commentCreatedAt)) >
      60_000
  ) {
    throw new Error(
      "trusted append event does not extend the exact live ledger tail and phase identity.",
    );
  }
  const syntheticComment: GithubIssueCommentSnapshot = {
    id: state.lastEventCommentId + 1,
    body: formatReleaseEventComment(event),
    createdAt: commentCreatedAt,
    updatedAt: commentCreatedAt,
    authorLogin: snapshot.contract.controllerAuthority.commentAuthorLogin,
    authorId: snapshot.contract.controllerAuthority.commentAuthorId,
    authorType: snapshot.contract.controllerAuthority.commentAuthorType,
  };
  validateReleaseLedger(
    snapshot.contract,
    event.to === "closed"
      ? { ...snapshot.issue, state: "closed" }
      : snapshot.issue,
    [...snapshot.comments, syntheticComment],
    event.candidateHead,
  );
  return formatReleaseEventComment(event);
}

const requiredChecks = {
  "CI Checks": ".github/workflows/ci.yml",
  "Sites Verify": ".github/workflows/sites-verify.yml",
  "Supabase Verify": ".github/workflows/supabase-verify.yml",
  "Veroxa Verify": ".github/workflows/veroxa-verify.yml",
} as const;

const authoritativeUnresolvedThreadCount = (
  contract: ReleaseContract,
  reviewThreads: readonly TrustedReviewThreadSnapshot[],
): number => {
  const trustedAssociations = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
  return reviewThreads.filter(
    (thread) =>
      !thread.isResolved &&
      !thread.isOutdated &&
      thread.authors.some(
        (author) =>
          author.login === contract.controllerAuthority.dispatcherLogin ||
          trustedAssociations.has(author.association),
      ),
  ).length;
};

const validateMergeEvidence = (
  request: TrustedMergeRequest,
  snapshot: TrustedControllerSnapshot,
  checkpointValue: unknown,
  checkRuns: readonly TrustedCheckRunSnapshot[],
  reviewThreads: readonly TrustedReviewThreadSnapshot[],
): ReleaseCheckpointEnvelope => {
  if (
    snapshot.contract.mutableStateAuthority.durableCheckpointHighWater === null
  ) {
    throw new Error(
      "trusted merge rejects a v2 seed until its first durable checkpoint is materialized.",
    );
  }
  const state = validateSnapshotIdentity(request, snapshot);
  if (
    state.currentGate !== "reviewed" ||
    state.status !== "WORKING" ||
    state.candidateHead !== request.expectedCandidateHead ||
    state.mergeCommit !== null ||
    authoritativeUnresolvedThreadCount(snapshot.contract, reviewThreads) !== 0
  ) {
    throw new Error(
      "trusted merge requires reviewed/WORKING state and zero authoritative unresolved review threads.",
    );
  }
  const checkpoint = parseReleaseCheckpointEnvelope(checkpointValue);
  if (
    checkpoint.contractSha256 !== request.checkpoint.contractSha256 ||
    checkpoint.admission.schemaVersion !== 3 ||
    checkpoint.admission.admissionClass !== "reviewed_candidate" ||
    checkpoint.admission.runId !== request.checkpoint.runId ||
    checkpoint.admission.runAttempt !== request.checkpoint.runAttempt ||
    checkpoint.admission.workflowHead !== request.expectedCandidateHead ||
    checkpoint.admission.releaseCandidateHead !==
      request.expectedCandidateHead ||
    checkpoint.admission.baseCommit !== request.expectedBaseHead ||
    checkpoint.git.candidateHead !== request.expectedCandidateHead ||
    checkpoint.git.releaseCandidateHead !== request.expectedCandidateHead ||
    checkpoint.git.baseCommit !== request.expectedBaseHead ||
    stableJson(checkpoint.ledgerTail) !== stableJson(request.expectedLedgerTail)
  ) {
    throw new Error(
      "trusted merge checkpoint does not bind the exact contract, run, candidate, base, and ledger tail.",
    );
  }
  for (const [name, workflowPath] of Object.entries(requiredChecks)) {
    const matching = checkRuns.filter(
      (check) =>
        check.name === name &&
        check.headSha === request.expectedCandidateHead &&
        check.status === "completed" &&
        check.conclusion === "success" &&
        check.appSlug === "github-actions" &&
        check.detailsUrl.includes(`/actions/runs/${check.runId}/`) &&
        check.workflowPath === workflowPath &&
        check.pullRequestNumber === request.pullRequestNumber &&
        check.baseCommit === request.expectedBaseHead &&
        check.integrationTree === checkpoint.git.checkoutTree &&
        check.attestationArtifactId > 0,
    );
    if (matching.length !== 1) {
      throw new Error(`trusted merge requires one exact successful ${name}.`);
    }
  }
  const ciCheck = checkRuns.find(
    (check) => check.id === request.checkpoint.checkRunId,
  );
  if (
    !ciCheck ||
    ciCheck.name !== "CI Checks" ||
    ciCheck.runId !== request.checkpoint.runId ||
    ciCheck.runAttempt !== request.checkpoint.runAttempt ||
    !ciCheck.detailsUrl.includes(`/actions/runs/${request.checkpoint.runId}/`)
  ) {
    throw new Error(
      "trusted merge CI check identity does not match the checkpoint.",
    );
  }
  return checkpoint;
};

export function validateTrustedMergeRequest(
  request: TrustedMergeRequest,
  snapshot: TrustedControllerSnapshot,
  checkpointValue: unknown,
  checkRuns: readonly TrustedCheckRunSnapshot[],
  reviewThreads: readonly TrustedReviewThreadSnapshot[],
): ReleaseCheckpointEnvelope {
  assertPremergePullRequest(request, snapshot);
  if (snapshot.pullRequest.draft || snapshot.pullRequest.mergeable !== true) {
    throw new Error("trusted merge requires an exact mergeable ready PR.");
  }
  return validateMergeEvidence(
    request,
    snapshot,
    checkpointValue,
    checkRuns,
    reviewThreads,
  );
}

export function validateTrustedMergeRecovery(
  request: TrustedMergeRequest,
  snapshot: TrustedControllerSnapshot,
  checkpointValue: unknown,
  checkRuns: readonly TrustedCheckRunSnapshot[],
  reviewThreads: readonly TrustedReviewThreadSnapshot[],
): ReleaseCheckpointEnvelope {
  const checkpoint = validateMergeEvidence(
    request,
    snapshot,
    checkpointValue,
    checkRuns,
    reviewThreads,
  );
  assertPostmergePullRequest(
    request,
    snapshot,
    checkpoint.git.checkoutCommit,
    checkpoint.git.checkoutTree,
  );
  return checkpoint;
}

export function mergeEventFor(
  request: TrustedMergeRequest,
  mergeCommit: string,
  occurredAt: string,
  controllerRunUrl: string,
): ReleaseTransitionEvent {
  if (
    !commitPattern.test(mergeCommit) ||
    Number.isNaN(Date.parse(occurredAt)) ||
    !controllerRunUrlPattern.test(controllerRunUrl)
  ) {
    throw new Error("trusted merge result identity is malformed.");
  }
  return {
    schemaVersion: 1,
    recordKind: "veroxa_release_transition",
    releaseId: request.releaseId,
    sequence: request.expectedLedgerTail.eventCount,
    from: "reviewed",
    to: "merged",
    status: "WORKING",
    candidateHead: request.expectedCandidateHead,
    occurredAt,
    previousEventSha256: request.expectedLedgerTail.finalEventSha256,
    evidence: [
      {
        kind: "merge_commit",
        url: `https://github.com/farazmunirgohar-vxa/Veroxa/commit/${mergeCommit}`,
        description:
          `Trusted serialized controller atomically advanced exact base ` +
          `${request.expectedBaseHead} to reviewed candidate ${request.expectedCandidateHead}.`,
        digest: null,
      },
      {
        kind: "controller_operation",
        url: controllerRunUrl,
        description: `Pinned controller operation ${request.operationId} performed the exact-base merge.`,
        digest: request.operationId,
      },
    ],
    blocker: null,
  };
}

export function validateTrustedMergeEventAppend(
  request: TrustedMergeRequest,
  snapshot: TrustedControllerSnapshot,
  event: ReleaseTransitionEvent,
  commentCreatedAt: string = event.occurredAt,
): string {
  const state = validateSnapshotIdentity(request, snapshot);
  assertPostmergePullRequest(
    request,
    snapshot,
    snapshot.pullRequest.mergeCommitSha,
  );
  if (
    state.currentGate !== "reviewed" ||
    state.status !== "WORKING" ||
    event.releaseId !== request.releaseId ||
    event.sequence !== state.eventCount ||
    event.from !== "reviewed" ||
    event.to !== "merged" ||
    event.status !== "WORKING" ||
    event.candidateHead !== request.expectedCandidateHead ||
    event.previousEventSha256 !== state.lastEventSha256 ||
    Number.isNaN(Date.parse(commentCreatedAt)) ||
    Math.abs(Date.parse(event.occurredAt) - Date.parse(commentCreatedAt)) >
      60_000
  ) {
    throw new Error(
      "trusted merge event does not extend the exact reviewed live tail.",
    );
  }
  const syntheticComment: GithubIssueCommentSnapshot = {
    id: state.lastEventCommentId + 1,
    body: formatReleaseEventComment(event),
    createdAt: commentCreatedAt,
    updatedAt: commentCreatedAt,
    authorLogin: snapshot.contract.controllerAuthority.commentAuthorLogin,
    authorId: snapshot.contract.controllerAuthority.commentAuthorId,
    authorType: snapshot.contract.controllerAuthority.commentAuthorType,
  };
  validateReleaseLedger(
    snapshot.contract,
    snapshot.issue,
    [...snapshot.comments, syntheticComment],
    request.expectedCandidateHead,
  );
  return syntheticComment.body;
}

export function trustedMergeAppliedEvent(
  request: TrustedMergeRequest,
  snapshot: TrustedControllerSnapshot,
): ReleaseTransitionEvent | null {
  let state;
  try {
    state = validateReleaseLedger(
      snapshot.contract,
      snapshot.issue,
      snapshot.comments,
    );
  } catch {
    return null;
  }
  const last = state.lastEvent;
  const operation = last.evidence.find(
    (item) => item.kind === "controller_operation",
  );
  if (
    last.from !== "reviewed" ||
    last.to !== "merged" ||
    last.status !== "WORKING" ||
    last.sequence !== request.expectedLedgerTail.eventCount ||
    last.previousEventSha256 !== request.expectedLedgerTail.finalEventSha256 ||
    last.candidateHead !== request.expectedCandidateHead ||
    operation?.digest !== request.operationId ||
    !state.mergeCommit
  ) {
    return null;
  }
  try {
    assertPostmergePullRequest(
      request,
      snapshot,
      state.mergeCommit,
      snapshot.pullRequest.mergeCommitTree,
    );
  } catch {
    return null;
  }
  return last;
}

export const trustedEventSha256 = releaseEventSha256;
export { parseReleaseContract };
