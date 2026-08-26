import {
  parseReleaseCheckpointEnvelope,
  type ReleaseCheckpointEnvelope,
} from "./release-checkpoint-artifact";
import {
  parseReleaseContract,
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
    return { ...base, operation: "append_event", checkpoint: null, event };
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
  return {
    ...base,
    operation: "merge",
    checkpoint,
    event: null,
  };
}

export interface TrustedPullRequestSnapshot {
  number: number;
  state: "open" | "closed";
  draft: boolean;
  mergeable: boolean;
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
  pullRequestBaseSha: string;
}

export interface TrustedControllerSnapshot {
  contract: ReleaseContract;
  issue: GithubIssueSnapshot;
  comments: readonly GithubIssueCommentSnapshot[];
  pullRequest: TrustedPullRequestSnapshot;
}

const validateCommonSnapshot = (
  request: TrustedControllerRequest,
  snapshot: TrustedControllerSnapshot,
) => {
  const { contract, pullRequest } = snapshot;
  if (
    contract.releaseId !== request.releaseId ||
    contract.connectedSystems.github.pullRequestNumber !==
      request.pullRequestNumber ||
    pullRequest.number !== request.pullRequestNumber ||
    pullRequest.state !== "open" ||
    pullRequest.headSha !== request.expectedCandidateHead ||
    pullRequest.headRef !== contract.connectedSystems.github.sourceBranch ||
    pullRequest.headRepository !== contract.mutableStateAuthority.repository ||
    pullRequest.baseSha !== request.expectedBaseHead ||
    pullRequest.baseRef !== contract.connectedSystems.github.branch ||
    pullRequest.baseRepository !== contract.mutableStateAuthority.repository
  ) {
    throw new Error(
      "trusted controller PR, branch, base, head, or contract identity drifted.",
    );
  }
  return validateReleaseLedger(
    contract,
    snapshot.issue,
    snapshot.comments,
    request.expectedCandidateHead,
    request.expectedLedgerTail,
  );
};

export function validateTrustedAppendRequest(
  request: TrustedAppendRequest,
  snapshot: TrustedControllerSnapshot,
): string {
  const state = validateCommonSnapshot(request, snapshot);
  if (
    request.event.releaseId !== request.releaseId ||
    request.event.sequence !== state.eventCount ||
    request.event.from !== state.currentGate ||
    request.event.previousEventSha256 !== state.lastEventSha256
  ) {
    throw new Error(
      "trusted append event does not extend the exact live ledger tail.",
    );
  }
  const syntheticComment: GithubIssueCommentSnapshot = {
    id: state.lastEventCommentId + 1,
    body: formatReleaseEventComment(request.event),
    createdAt: request.event.occurredAt,
    updatedAt: request.event.occurredAt,
    authorLogin:
      snapshot.contract.mutableStateAuthority.repository.split("/")[0]!,
  };
  validateReleaseLedger(
    snapshot.contract,
    request.event.to === "closed"
      ? { ...snapshot.issue, state: "closed" }
      : snapshot.issue,
    [...snapshot.comments, syntheticComment],
    request.event.candidateHead,
  );
  return formatReleaseEventComment(request.event);
}

const requiredChecks = {
  "CI Checks": ".github/workflows/ci.yml",
  "Sites Verify": ".github/workflows/sites-verify.yml",
  "Supabase Verify": ".github/workflows/supabase-verify.yml",
  "Veroxa Verify": ".github/workflows/veroxa-verify.yml",
} as const;

export function validateTrustedMergeRequest(
  request: TrustedMergeRequest,
  snapshot: TrustedControllerSnapshot,
  checkpointValue: unknown,
  checkRuns: readonly TrustedCheckRunSnapshot[],
  unresolvedReviewThreads: number,
): ReleaseCheckpointEnvelope {
  const state = validateCommonSnapshot(request, snapshot);
  if (
    snapshot.pullRequest.draft ||
    snapshot.pullRequest.mergeable !== true ||
    state.currentGate !== "reviewed" ||
    state.status !== "WORKING" ||
    state.candidateHead !== request.expectedCandidateHead ||
    state.mergeCommit !== null ||
    unresolvedReviewThreads !== 0
  ) {
    throw new Error(
      "trusted merge requires an exact mergeable ready PR, reviewed/WORKING ledger, and zero unresolved review threads.",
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
        check.pullRequestBaseSha === request.expectedBaseHead,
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
}

export function mergeEventFor(
  request: TrustedMergeRequest,
  mergeCommit: string,
  occurredAt: string,
): ReleaseTransitionEvent {
  if (
    !commitPattern.test(mergeCommit) ||
    Number.isNaN(Date.parse(occurredAt))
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
          `Trusted serialized controller merged exact reviewed candidate ` +
          `${request.expectedCandidateHead} at base ${request.expectedBaseHead}.`,
        digest: null,
      },
    ],
    blocker: null,
  };
}

export const trustedEventSha256 = releaseEventSha256;
export { parseReleaseContract };
