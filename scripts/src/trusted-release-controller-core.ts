import { createHash } from "node:crypto";
import {
  parseReleaseCheckpointEnvelope,
  type ReleaseCheckpointEnvelope,
} from "./release-checkpoint-artifact";
import {
  parseReleaseContract,
  releaseStages,
  type ReleaseContract,
} from "./release-controller";
import {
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

const commitPattern = /^[a-f0-9]{40}$/;
const sha256Pattern = /^[a-f0-9]{64}$/;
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

export type TrustedControllerRequest =
  | TrustedAppendRequest
  | TrustedMergeRequest;

export function trustedControllerOperationId(
  request: Omit<TrustedControllerRequest, "operationId"> & {
    operationId?: string;
  },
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
  exactKeys(
    value,
    [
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
    (value.operation !== "append_event" && value.operation !== "merge")
  ) {
    throw new Error("controller request identity is invalid.");
  }
  const operationId = stringAt(value.operationId, "controller.operationId");
  if (!sha256Pattern.test(operationId)) {
    throw new Error(
      "controller.operationId must be a lowercase SHA-256 digest.",
    );
  }
  const base = {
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
    expectedLedgerTail: parseReleaseLedgerTailCommitment(
      value.expectedLedgerTail,
    ),
    operationId,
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
  merged: boolean;
  mergedAt: string | null;
  mergeCommitSha: string | null;
  mergeCommitParents: readonly string[] | null;
  mergeCommitTree: string | null;
  mergeCommitOnBase: boolean;
  headSha: string;
  headRef: string;
  headRepository: string;
  baseSha: string;
  baseRef: string;
  baseRepository: string;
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

export type TrustedMergeRefState = "pre_cas" | "cas_applied";
export type TrustedMergeRefAction =
  | "write_cas"
  | "wait_for_reconciliation"
  | "reconcile_closed";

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
    input.integrationOnMain
  ) {
    return "cas_applied";
  }
  throw new Error(
    "trusted merge ref state is neither exact pre-CAS nor recoverable post-CAS.",
  );
}

const validateSnapshotIdentity = (
  request: TrustedControllerRequest,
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
  request: TrustedControllerRequest,
  snapshot: TrustedControllerSnapshot,
): void => {
  const pull = snapshot.pullRequest;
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
  request: TrustedControllerRequest,
  snapshot: TrustedControllerSnapshot,
  expectedMergeCommit: string | null,
  expectedTree: string | null = null,
): void => {
  const pull = snapshot.pullRequest;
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
    !pull.mergeCommitOnBase ||
    (expectedTree !== null && pull.mergeCommitTree !== expectedTree)
  ) {
    throw new Error(
      "trusted postmerge operation requires the exact merged PR, two parents, tree, and live-main ancestry.",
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
  if (
    releaseStages.indexOf(state.currentGate) < releaseStages.indexOf("merged")
  ) {
    assertPremergePullRequest(request, snapshot);
  } else {
    assertPostmergePullRequest(request, snapshot, state.mergeCommit);
  }
  if (
    event.releaseId !== request.releaseId ||
    event.sequence !== state.eventCount ||
    event.from !== state.currentGate ||
    event.previousEventSha256 !== state.lastEventSha256 ||
    (event.candidateHead !== null &&
      event.candidateHead !== request.expectedCandidateHead) ||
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
    checkpoint.admission.schemaVersion !== 2 ||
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
