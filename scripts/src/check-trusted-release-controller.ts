import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseReleaseContract } from "./release-controller";
import {
  isExactCommitAncestorCompare,
  isOneTimeControllerInstallRelease,
} from "./one-time-controller-install";
import {
  isCompletedNonSkippedWorkflowRun,
  parseControllerOperationIntent,
} from "./controller-operation-provenance";
import {
  gitCommitTreeShaFromReadback,
  regularGitBlobBytesFromReadback,
  regularGitBlobDescriptorFromReadback,
} from "./git-object-readback";
import { postLockedLedgerComment } from "./locked-ledger-comment";
import {
  assertOwnerCommentRoute,
  parseOwnerControllerCommentEnvelope,
} from "./trusted-controller-comment-ingress";
import { parseHostedCheckAttestation } from "./hosted-check-attestation";
import {
  assertExactTrustedInitializationResult,
  parseTrustedVerificationDispatchResult,
  verificationDispatchInputs,
  verificationRunSelectionInput,
} from "./trusted-verification-dispatch-core";
import { selectExactVerificationRun } from "./verification-run-selection";
import { loadStableGithubIssueComments } from "./stable-github-comments";
import {
  classifyTrustedSuccessorLedgerIssue,
  hasExactSuccessorPredecessorReservationPrefix,
  isTrustedSuccessorLedgerMarkerMatch,
  isTrustedSuccessorLedgerPredecessorClaimMatch,
  parseSuccessorPredecessorReservationComment,
  parseSuccessorReleaseDraft,
  reconcileSuccessorPredecessorReservations,
  renderSuccessorReleaseLedgerBody,
  renderSuccessorPredecessorReservationComment,
  trustedSuccessorLedgerHeader,
} from "./successor-release-initialization";
import {
  assertExactReleaseLedgerIssueIdentity,
  createReleaseLedgerTailCommitment,
  formatReleaseEventComment,
  releaseEventSha256,
  releaseLedgerMarker,
  stableJson,
  validateReleaseLedger,
  type GithubIssueCommentSnapshot,
  type GithubIssueSnapshot,
  type ReleaseEvidence,
  type ReleaseTransitionEvent,
} from "./release-ledger";
import {
  activeMergeQueueRuleCountFromGithubPages,
  assertExactSuccessorOperationBase,
  assertTrustedIndependentMergeAutomationDisabled,
  assertTrustedBoundaryFileUnchanged,
  assertTrustedMergeWorkflowOrigin,
  assertTrustedPullRequestRevisionReadback,
  classifyTrustedMergeRefState,
  materializeTrustedAppendEvent,
  mergeEventFor,
  parseTrustedPullRequestMergeAutomationGraphql,
  parseTrustedRepositoryAllowsAutoMerge,
  parseTrustedRestAutoMergeRequestPresent,
  parseTrustedControllerRequest,
  trustedAppendAppliedState,
  trustedControllerOperationId,
  trustedMergeRefAction,
  trustedMergeAppliedEvent,
  validateTrustedAppendRequest,
  validateTrustedMergeEventAppend,
  validateTrustedMergeRecovery,
  validateTrustedMergeRequest,
  validateTrustedReleaseInitializationRequest,
  validateSuccessorInitializationIntent,
  validateSuccessorPredecessorLineage,
  type TrustedAppendRequest,
  type TrustedCheckRunSnapshot,
  type TrustedControllerRequest,
  type TrustedControllerSnapshot,
  type TrustedMergeRequest,
  type TrustedInitializeReleaseRequest,
  type TrustedPullRequestSnapshot,
  type TrustedReviewThreadSnapshot,
} from "./trusted-release-controller-core";

const root = resolve(import.meta.dirname, "../..");
const trustedControllerRunnerSource = readFileSync(
  resolve(root, "scripts/src/run-trusted-release-controller.ts"),
  "utf8",
);
const currentContract = parseReleaseContract(
  JSON.parse(
    readFileSync(
      resolve(root, "artifacts/veroxa/docs/release/CURRENT_RELEASE.json"),
      "utf8",
    ),
  ),
);
const legacyFixtureContract = structuredClone(currentContract);
delete legacyFixtureContract.initialization;
legacyFixtureContract.schemaVersion = 1;
legacyFixtureContract.releaseId = "release-controller-v1-20260826";
legacyFixtureContract.createdAt = "2026-08-26T00:00:00Z";
legacyFixtureContract.mutableStateAuthority = {
  ...legacyFixtureContract.mutableStateAuthority,
  issueNumber: 222,
  url: "https://github.com/farazmunirgohar-vxa/Veroxa/issues/222",
  durableCheckpointHighWater: {
    runId: 1,
    runAttempt: 1,
    checkRunId: 1,
    artifactId: 1,
    artifactName:
      `veroxa-release-checkpoint-v1-${legacyFixtureContract.releaseId}-` +
      `${"1".repeat(40)}-1-1`,
    artifactDigest: `sha256:${"a".repeat(64)}`,
    headSha: "1".repeat(40),
    contractSha256: "b".repeat(64),
    eventCount: 1,
    finalCommentId: 7000,
    finalEventSha256: "c".repeat(64),
  },
};
legacyFixtureContract.connectedSystems.github = {
  ...legacyFixtureContract.connectedSystems.github,
  pullRequestNumber: 223,
  sourceBranch: "fix/release-controller-v1-20260826",
};
legacyFixtureContract.controllerAuthority = {
  ...legacyFixtureContract.controllerAuthority,
  bootstrapOwnerEventsAllowedThroughMerge: true,
};
const owner =
  legacyFixtureContract.mutableStateAuthority.repository.split("/")[0]!;
const candidate = "1".repeat(40);
const replacement = "d".repeat(40);
const checkpointMaterializationHead = "e".repeat(40);
const base = "2".repeat(40);
const checkout = "3".repeat(40);
const candidateTree = "8".repeat(40);
const protectedContinuityBytes = new TextEncoder().encode(
  "trusted checkpoint continuity module\n",
);
assertTrustedBoundaryFileUnchanged(
  "scripts/src/release-checkpoint-continuity.ts",
  protectedContinuityBytes,
  protectedContinuityBytes.slice(),
);
const mutatedContinuityBytes = protectedContinuityBytes.slice();
mutatedContinuityBytes[0] = mutatedContinuityBytes[0]! ^ 1;
expectReject("trusted checkpoint continuity module byte mutation", () =>
  assertTrustedBoundaryFileUnchanged(
    "scripts/src/release-checkpoint-continuity.ts",
    mutatedContinuityBytes,
    protectedContinuityBytes,
  ),
);
const controllerUrl =
  "https://github.com/farazmunirgohar-vxa/Veroxa/actions/runs/9000/attempts/1";
const issueBody =
  `<!-- ${releaseLedgerMarker} -->\n` +
  `Release ID: \`${legacyFixtureContract.releaseId}\``;
const evidence = (kind: string, description: string): ReleaseEvidence => ({
  kind,
  url: legacyFixtureContract.mutableStateAuthority.url,
  description,
  digest: null,
});
const genesis: ReleaseTransitionEvent = {
  schemaVersion: 1,
  recordKind: "veroxa_release_transition",
  releaseId: legacyFixtureContract.releaseId,
  sequence: 0,
  from: null,
  to: "planned",
  status: "WORKING",
  candidateHead: null,
  occurredAt: "2026-08-26T00:00:00Z",
  previousEventSha256: null,
  evidence: [
    evidence("release_contract", "Trusted controller contract fixture."),
    evidence("connected_baseline", "Trusted connected baseline fixture."),
  ],
  blocker: null,
};
const built: ReleaseTransitionEvent = {
  ...genesis,
  sequence: 1,
  from: "planned",
  to: "built",
  candidateHead: candidate,
  occurredAt: "2026-08-26T00:01:00Z",
  previousEventSha256: releaseEventSha256(genesis),
  evidence: [
    evidence("candidate_head", "Exact candidate fixture."),
    evidence("build_validation", "Build fixture passed."),
  ],
};
const reviewed: ReleaseTransitionEvent = {
  ...built,
  sequence: 2,
  from: "built",
  to: "reviewed",
  occurredAt: "2026-08-26T00:02:00Z",
  previousEventSha256: releaseEventSha256(built),
  evidence: [
    evidence("independent_review", "Independent review fixture passed."),
    evidence("hosted_workflows", "Hosted workflows fixture passed."),
  ],
};
const ownerComment = (
  event: ReleaseTransitionEvent,
  id: number,
): GithubIssueCommentSnapshot => ({
  id,
  body: formatReleaseEventComment(event),
  createdAt: event.occurredAt,
  updatedAt: event.occurredAt,
  authorLogin: owner,
  authorId: legacyFixtureContract.controllerAuthority.dispatcherId,
  authorType: "User",
});
const botComment = (
  event: ReleaseTransitionEvent,
  id: number,
): GithubIssueCommentSnapshot => ({
  id,
  body: formatReleaseEventComment(event),
  createdAt: event.occurredAt,
  updatedAt: event.occurredAt,
  authorLogin: legacyFixtureContract.controllerAuthority.commentAuthorLogin,
  authorId: legacyFixtureContract.controllerAuthority.commentAuthorId,
  authorType: legacyFixtureContract.controllerAuthority.commentAuthorType,
});
const comments = [
  ownerComment(genesis, 7000),
  ownerComment(built, 7001),
  ownerComment(reviewed, 7002),
];
const contract = {
  ...legacyFixtureContract,
  mutableStateAuthority: {
    ...legacyFixtureContract.mutableStateAuthority,
    genesisCommentId: 7000,
    genesisEventSha256: releaseEventSha256(genesis),
    issueBodySha256: createHash("sha256")
      .update(issueBody, "utf8")
      .digest("hex"),
    durablePrefixAnchor: {
      eventCount: 1,
      finalCommentId: 7000,
      finalEventSha256: releaseEventSha256(genesis),
      checkpointContinuityStartedAt: legacyFixtureContract.createdAt,
    },
    durableCheckpointHighWater: {
      ...legacyFixtureContract.mutableStateAuthority
        .durableCheckpointHighWater!,
      finalEventSha256: releaseEventSha256(genesis),
    },
  },
};
const issue: GithubIssueSnapshot = {
  number: contract.mutableStateAuthority.issueNumber,
  url: contract.mutableStateAuthority.url,
  state: "open",
  locked: true,
  body: issueBody,
  authorLogin: owner,
  authorId: contract.controllerAuthority.dispatcherId,
  authorType: "User",
};
const premergePull = {
  number: contract.connectedSystems.github.pullRequestNumber,
  state: "open" as const,
  draft: false,
  mergeable: true,
  restAutoMergeRequestPresent: false,
  graphAutoMergeRequestPresent: false,
  repositoryAllowsAutoMerge: false,
  isInMergeQueue: false,
  isMergeQueueEnabled: false,
  mergeQueuePresent: false,
  mergeQueueEntryPresent: false,
  mergeStateStatus: "CLEAN",
  activeMergeQueueRuleCount: 0,
  merged: false,
  mergedAt: null,
  mergeCommitSha: null,
  mergeCommitParents: null,
  mergeCommitTree: null,
  mainHead: null,
  mergeCommitOnBase: false,
  headSha: candidate,
  headRef: contract.connectedSystems.github.sourceBranch,
  headRepository: contract.mutableStateAuthority.repository,
  baseSha: base,
  baseRef: contract.connectedSystems.github.branch,
  baseRepository: contract.mutableStateAuthority.repository,
};
const snapshot: TrustedControllerSnapshot = {
  contract,
  issue,
  comments,
  pullRequest: premergePull,
};
const state = validateReleaseLedger(contract, issue, comments, candidate);
expectAccept("exact unlocked ledger is eligible only for relock", () =>
  assertExactReleaseLedgerIssueIdentity(contract, {
    ...issue,
    locked: false,
  }),
);
expectReject("relock proof rejects a body mutation", () =>
  assertExactReleaseLedgerIssueIdentity(contract, {
    ...issue,
    locked: false,
    body: `${issue.body}\nmutation`,
  }),
);
expectReject("relock proof rejects a foreign author", () =>
  assertExactReleaseLedgerIssueIdentity(contract, {
    ...issue,
    locked: false,
    authorLogin: "foreign-user",
  }),
);
expectReject("relock proof rejects an owner ID collision", () =>
  assertExactReleaseLedgerIssueIdentity(contract, {
    ...issue,
    locked: false,
    authorId: 1,
  }),
);
const tail = createReleaseLedgerTailCommitment(contract, state);

const finalizeRequest = (
  raw:
    | Omit<TrustedAppendRequest, "operationId">
    | Omit<TrustedMergeRequest, "operationId">
    | Omit<TrustedInitializeReleaseRequest, "operationId">,
): TrustedControllerRequest => {
  const operationId = trustedControllerOperationId(raw);
  if (raw.operation === "append_event" && raw.event === null) {
    throw new Error("append fixture requires an event.");
  }
  const withEvidence =
    raw.operation === "append_event"
      ? {
          ...raw,
          operationId,
          event: {
            ...raw.event,
            evidence: [
              ...raw.event!.evidence,
              {
                kind: "controller_operation",
                url: controllerUrl,
                description: `Pinned controller operation ${operationId}.`,
                digest: operationId,
              },
            ],
          },
        }
      : { ...raw, operationId };
  return parseTrustedControllerRequest(withEvidence);
};

const rawMerge = {
  schemaVersion: 1 as const,
  recordKind: "veroxa_trusted_release_request" as const,
  operation: "merge" as const,
  releaseId: contract.releaseId,
  pullRequestNumber: contract.connectedSystems.github.pullRequestNumber,
  expectedCandidateHead: candidate,
  expectedBaseHead: base,
  expectedLedgerTail: tail,
  checkpoint: {
    runId: 8000,
    runAttempt: 1,
    checkRunId: 8001,
    artifactId: 8002,
    artifactName:
      `veroxa-release-checkpoint-v1-${contract.releaseId}-` +
      `${candidate}-8000-1`,
    artifactDigest: `sha256:${"4".repeat(64)}`,
    contractSha256: "5".repeat(64),
  },
  event: null,
};
const request = finalizeRequest(rawMerge) as TrustedMergeRequest;
const canonicalOwnerComment = {
  action: "created",
  issue: { number: contract.mutableStateAuthority.issueNumber },
  comment: {
    body:
      "<!-- veroxa-controller-request:v1\n" + `${JSON.stringify(request)}\n-->`,
    user: {
      login: owner,
      id: contract.controllerAuthority.dispatcherId,
    },
  },
  sender: {
    login: owner,
    id: contract.controllerAuthority.dispatcherId,
  },
};
expectAccept("exact owner controller comment envelope", () => {
  const envelope = parseOwnerControllerCommentEnvelope(
    canonicalOwnerComment,
    owner,
  );
  if (envelope.issueNumber !== contract.mutableStateAuthority.issueNumber) {
    throw new Error("owner comment lost its dynamic issue route.");
  }
  assertOwnerCommentRoute({
    request,
    issueNumber: envelope.issueNumber,
    predecessorContract: contract,
    candidateContract: contract,
  });
});
expectReject("non-owner controller comment sender", () =>
  parseOwnerControllerCommentEnvelope(
    {
      ...canonicalOwnerComment,
      sender: { login: "outside-reviewer", id: 1 },
    },
    owner,
  ),
);
expectReject("controller comment on a pull request", () =>
  parseOwnerControllerCommentEnvelope(
    {
      ...canonicalOwnerComment,
      issue: {
        number: contract.mutableStateAuthority.issueNumber,
        pull_request: {},
      },
    },
    owner,
  ),
);
expectReject("controller comment with non-canonical trailing content", () =>
  parseOwnerControllerCommentEnvelope(
    {
      ...canonicalOwnerComment,
      comment: {
        ...canonicalOwnerComment.comment,
        body: `${canonicalOwnerComment.comment.body}\nnot canonical`,
      },
    },
    owner,
  ),
);
expectReject("owner controller comment routes to an arbitrary issue", () =>
  assertOwnerCommentRoute({
    request,
    issueNumber: 999,
    predecessorContract: contract,
    candidateContract: contract,
  }),
);
const migration = {
  fileCount: 1,
  gitTree: "6".repeat(40),
  sha256: "7".repeat(64),
};
const checkpoint = {
  schemaVersion: 3,
  recordKind: "veroxa_release_checkpoint",
  generatedAt: "2026-08-26T00:03:00Z",
  release: {
    releaseId: contract.releaseId,
    ledger: contract.mutableStateAuthority.url,
    contractPath: "artifacts/veroxa/docs/release/CURRENT_RELEASE.json",
    contractSha256: request.checkpoint.contractSha256,
    ledgerTail: tail,
  },
  git: {
    releaseCandidateHead: candidate,
    candidateHead: candidate,
    candidateTree,
    baseCommit: base,
    baseTree: "9".repeat(40),
    checkoutCommit: checkout,
    checkoutTree: candidateTree,
    integrationParentsVerified: true,
    ref: `refs/pull/${request.pullRequestNumber}/merge`,
    headRef: contract.connectedSystems.github.sourceBranch,
    baseRef: contract.connectedSystems.github.branch,
    eventName: "pull_request",
    cleanCheckout: true,
  },
  admission: {
    schemaVersion: 3,
    recordKind: "veroxa_release_checkpoint_admission",
    repository: contract.mutableStateAuthority.repository,
    workflowPath: ".github/workflows/ci.yml",
    workflowRef:
      `${contract.mutableStateAuthority.repository}/.github/workflows/ci.yml@` +
      `refs/pull/${request.pullRequestNumber}/merge`,
    runId: request.checkpoint.runId,
    runAttempt: request.checkpoint.runAttempt,
    eventName: "pull_request",
    ref: `refs/pull/${request.pullRequestNumber}/merge`,
    workflowHead: candidate,
    releaseCandidateHead: candidate,
    baseCommit: base,
    integrationCommit: null,
    pullRequestNumber: request.pullRequestNumber,
    requiredGate: "reviewed",
    admissionClass: "reviewed_candidate",
    postmergeBinding: null,
  },
  sources: {
    sites: {
      fileCount: 1,
      gitTree: "a".repeat(40),
      sha256: "b".repeat(64),
    },
    rootMigrations: migration,
    sitesMigrations: migration,
    supabaseMirrorsExact: true,
  },
  review: contract.review,
  authorityContract: contract.authorityContract,
  externalActionLocks: contract.externalActionLocks,
};
const checks: TrustedCheckRunSnapshot[] = [
  [request.checkpoint.checkRunId, "CI Checks"],
  [8100, "Sites Verify"],
  [8101, "Supabase Verify"],
  [8102, "Veroxa Verify"],
].map(([idValue, nameValue]) => {
  const id = idValue as number;
  const name = nameValue as string;
  const runId =
    id === request.checkpoint.checkRunId ? request.checkpoint.runId : id;
  return {
    id,
    name,
    headSha: candidate,
    status: "completed",
    conclusion: "success",
    appSlug: "github-actions",
    detailsUrl:
      `https://github.com/${contract.mutableStateAuthority.repository}/actions/runs/` +
      `${runId}/job/${id}`,
    workflowPath:
      name === "CI Checks"
        ? ".github/workflows/ci.yml"
        : name === "Sites Verify"
          ? ".github/workflows/sites-verify.yml"
          : name === "Supabase Verify"
            ? ".github/workflows/supabase-verify.yml"
            : ".github/workflows/veroxa-verify.yml",
    runId,
    runAttempt: 1,
    pullRequestNumber: request.pullRequestNumber,
    baseCommit: base,
    integrationCommit: checkout,
    integrationTree: candidateTree,
    attestationArtifactId:
      name === "CI Checks" ? request.checkpoint.artifactId : id + 100,
  };
});
const noThreads: TrustedReviewThreadSnapshot[] = [];
validateTrustedMergeRequest(request, snapshot, checkpoint, checks, noThreads);

function expectReject(name: string, action: () => unknown): void {
  let rejected = false;
  try {
    action();
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error(`trusted controller fixture ${name} passed.`);
}
function expectRejectMessage(
  name: string,
  expectedMessage: string,
  action: () => unknown,
): void {
  try {
    action();
  } catch (error) {
    if (error instanceof Error && error.message.includes(expectedMessage)) {
      return;
    }
    throw new Error(
      `trusted controller fixture ${name} failed for the wrong reason.`,
      { cause: error },
    );
  }
  throw new Error(`trusted controller fixture ${name} passed.`);
}
function expectAccept(name: string, action: () => unknown): void {
  try {
    action();
  } catch (error) {
    throw new Error(`trusted controller fixture ${name} failed.`, {
      cause: error,
    });
  }
}

const fullNonQueueRulePage = Array.from({ length: 100 }, () => ({
  type: "required_status_checks",
}));
if (
  activeMergeQueueRuleCountFromGithubPages([
    fullNonQueueRulePage,
    [{ type: "merge_queue" }],
  ]) !== 1
) {
  throw new Error("a later-page active merge-queue rule was not detected.");
}
expectReject("malformed active branch rule", () =>
  activeMergeQueueRuleCountFromGithubPages([[{ id: 1 }]]),
);
expectReject("missing active branch-rule page", () =>
  activeMergeQueueRuleCountFromGithubPages([]),
);
expectReject("oversized active branch-rule page", () =>
  activeMergeQueueRuleCountFromGithubPages([
    Array.from({ length: 101 }, () => ({ type: "required_status_checks" })),
  ]),
);

if (
  parseTrustedRepositoryAllowsAutoMerge(
    {
      full_name: contract.mutableStateAuthority.repository,
      default_branch: "main",
      allow_auto_merge: false,
    },
    contract.mutableStateAuthority.repository,
  ) !== false ||
  parseTrustedRestAutoMergeRequestPresent({ auto_merge: null }) !== false
) {
  throw new Error("safe repository/REST auto-merge readback drifted.");
}
expectReject("missing REST auto_merge readback", () =>
  parseTrustedRestAutoMergeRequestPresent({}),
);
expectReject("malformed REST auto_merge readback", () =>
  parseTrustedRestAutoMergeRequestPresent({ auto_merge: true }),
);
expectReject("missing repository allow_auto_merge readback", () =>
  parseTrustedRepositoryAllowsAutoMerge(
    {
      full_name: contract.mutableStateAuthority.repository,
      default_branch: "main",
    },
    contract.mutableStateAuthority.repository,
  ),
);

const safeGraphAutomationReadback = {
  data: {
    repository: {
      nameWithOwner: contract.mutableStateAuthority.repository,
      pullRequest: {
        number: premergePull.number,
        headRefOid: candidate,
        baseRefOid: base,
        autoMergeRequest: null,
        isInMergeQueue: false,
        isMergeQueueEnabled: false,
        mergeQueue: null,
        mergeQueueEntry: null,
        mergeStateStatus: "CLEAN",
      },
    },
  },
};
parseTrustedPullRequestMergeAutomationGraphql(
  safeGraphAutomationReadback,
  contract.mutableStateAuthority.repository,
  premergePull.number,
);
expectReject("GraphQL merge-automation errors", () =>
  parseTrustedPullRequestMergeAutomationGraphql(
    { ...safeGraphAutomationReadback, errors: [{ message: "denied" }] },
    contract.mutableStateAuthority.repository,
    premergePull.number,
  ),
);
expectReject("GraphQL null pull request", () =>
  parseTrustedPullRequestMergeAutomationGraphql(
    {
      data: {
        repository: {
          nameWithOwner: contract.mutableStateAuthority.repository,
          pullRequest: null,
        },
      },
    },
    contract.mutableStateAuthority.repository,
    premergePull.number,
  ),
);
for (const missingField of [
  "headRefOid",
  "baseRefOid",
  "autoMergeRequest",
  "isInMergeQueue",
  "isMergeQueueEnabled",
  "mergeQueue",
  "mergeQueueEntry",
  "mergeStateStatus",
] as const) {
  expectReject(`GraphQL missing ${missingField}`, () => {
    const fixture = structuredClone(safeGraphAutomationReadback);
    delete fixture.data.repository.pullRequest[missingField];
    return parseTrustedPullRequestMergeAutomationGraphql(
      fixture,
      contract.mutableStateAuthority.repository,
      premergePull.number,
    );
  });
}
assertTrustedPullRequestRevisionReadback(candidate, base, candidate, base);
expectReject("REST/GraphQL head OID mismatch", () =>
  assertTrustedPullRequestRevisionReadback(candidate, base, replacement, base),
);
expectReject("malformed GraphQL base OID", () =>
  assertTrustedPullRequestRevisionReadback(candidate, base, candidate, "bad"),
);

const unsafeAutomationPulls: ReadonlyArray<
  readonly [string, TrustedPullRequestSnapshot]
> = [
  [
    "REST auto-merge request",
    { ...premergePull, restAutoMergeRequestPresent: true },
  ],
  [
    "GraphQL auto-merge request",
    { ...premergePull, graphAutoMergeRequestPresent: true },
  ],
  [
    "repository auto-merge policy",
    { ...premergePull, repositoryAllowsAutoMerge: true },
  ],
  ["merge-queue membership", { ...premergePull, isInMergeQueue: true }],
  ["merge-queue enablement", { ...premergePull, isMergeQueueEnabled: true }],
  ["merge queue object", { ...premergePull, mergeQueuePresent: true }],
  [
    "merge queue entry",
    { ...premergePull, mergeQueueEntryPresent: true },
  ],
  [
    "unknown merge state",
    { ...premergePull, mergeStateStatus: "FUTURE_QUEUE_STATE" },
  ],
  [
    "active merge-queue branch rule",
    { ...premergePull, activeMergeQueueRuleCount: 1 },
  ],
];
for (const [name, pullRequest] of unsafeAutomationPulls) {
  expectReject(name, () =>
    assertTrustedIndependentMergeAutomationDisabled(pullRequest),
  );
  expectReject(`${name} before merge CAS`, () =>
    validateTrustedMergeRequest(
      request,
      { ...snapshot, pullRequest },
      checkpoint,
      checks,
      noThreads,
    ),
  );
}
expectAccept("clean first read then unsafe final pre-CAS read", () => {
  validateTrustedMergeRequest(
    request,
    snapshot,
    checkpoint,
    checks,
    noThreads,
  );
  let pushReached = false;
  try {
    validateTrustedMergeRequest(
      request,
      {
        ...snapshot,
        pullRequest: { ...premergePull, isInMergeQueue: true },
      },
      checkpoint,
      checks,
      noThreads,
    );
    pushReached = true;
  } catch {
    // Expected: the controller validates the final read before invoking git.
  }
  if (pushReached) {
    throw new Error("unsafe final merge-queue read reached the ref CAS.");
  }
});
for (const field of [
  "restAutoMergeRequestPresent",
  "graphAutoMergeRequestPresent",
  "repositoryAllowsAutoMerge",
  "isInMergeQueue",
  "isMergeQueueEnabled",
  "mergeQueuePresent",
  "mergeQueueEntryPresent",
] as const) {
  expectReject(`missing ${field}`, () =>
    assertTrustedIndependentMergeAutomationDisabled({
      ...premergePull,
      [field]: undefined,
    } as unknown as TrustedPullRequestSnapshot),
  );
}
expectReject("malformed active merge-queue count", () =>
  assertTrustedIndependentMergeAutomationDisabled({
    ...premergePull,
    activeMergeQueueRuleCount: -1,
  }),
);
expectReject("noninteger active merge-queue count", () =>
  assertTrustedIndependentMergeAutomationDisabled({
    ...premergePull,
    activeMergeQueueRuleCount: 0.5,
  }),
);

expectAccept(
  "unsafe automation cannot bypass exact repair_locks relock",
  () => {
    assertExactReleaseLedgerIssueIdentity(contract, {
      ...issue,
      locked: false,
    });
    const repairCall = trustedControllerRunnerSource.lastIndexOf(
      "await repairExactControllerLedgerLocks();",
    );
    const repairModeExit = trustedControllerRunnerSource.indexOf(
      'if (process.env.VEROXA_CONTROLLER_MODE === "repair_locks")',
      repairCall,
    );
    const firstAdmission = trustedControllerRunnerSource.indexOf(
      'if (request.operation === "initialize_release")',
      repairModeExit,
    );
    const releaseCas = trustedControllerRunnerSource.indexOf(
      "--force-with-lease=refs/heads/main:",
      repairModeExit,
    );
    const releaseEvent = trustedControllerRunnerSource.indexOf(
      "await postAuthoritativeLedgerComment(",
      releaseCas,
    );
    if (
      repairCall < 0 ||
      repairModeExit <= repairCall ||
      firstAdmission <= repairModeExit ||
      releaseCas <= firstAdmission ||
      releaseEvent <= releaseCas
    ) {
      throw new Error(
        "repair_locks no longer exits after relock and before release admission, CAS, and event append.",
      );
    }
  },
);

if (
  !isCompletedNonSkippedWorkflowRun({
    status: "completed",
    conclusion: "failure",
  }) ||
  isCompletedNonSkippedWorkflowRun({
    status: "in_progress",
    conclusion: null,
  }) ||
  isCompletedNonSkippedWorkflowRun({
    status: "completed",
    conclusion: "skipped",
  })
) {
  throw new Error(
    "genesis-origin workflow terminal/non-skipped classification drifted.",
  );
}

const expectAsyncAccept = async (
  name: string,
  action: () => Promise<unknown>,
): Promise<void> => {
  try {
    await action();
  } catch (error) {
    throw new Error(`trusted controller fixture ${name} failed.`, {
      cause: error,
    });
  }
};
const expectAsyncReject = async (
  name: string,
  action: () => Promise<unknown>,
): Promise<void> => {
  let rejected = false;
  try {
    await action();
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error(`trusted controller fixture ${name} passed.`);
};

const normalizeStableCommentFixture = (
  value: unknown,
): { id: number; body: string } => {
  if (
    typeof value !== "object" ||
    value === null ||
    !("id" in value) ||
    !("body" in value) ||
    typeof value.id !== "number" ||
    typeof value.body !== "string"
  ) {
    throw new Error("stable comment fixture is malformed.");
  }
  return { id: value.id, body: value.body };
};
const stableCommentFixture = Array.from({ length: 101 }, (_, index) => ({
  id: index + 1,
  body: `comment-${index + 1}`,
}));
let stableCommentPageCalls = 0;
await expectAsyncAccept("stable two-pass comment pagination", async () => {
  const loaded = await loadStableGithubIssueComments({
    label: "fixture ledger",
    loadPage: async (page) => {
      stableCommentPageCalls += 1;
      return stableCommentFixture.slice((page - 1) * 100, page * 100);
    },
    normalize: normalizeStableCommentFixture,
  });
  if (loaded.length !== 101 || stableCommentPageCalls !== 4) {
    throw new Error("stable comment fence did not perform two complete reads.");
  }
});
await expectAsyncReject("duplicate comment pagination", () =>
  loadStableGithubIssueComments({
    label: "fixture ledger",
    loadPage: async () => [
      { id: 1, body: "first" },
      { id: 1, body: "duplicate" },
    ],
    normalize: normalizeStableCommentFixture,
  }),
);
let driftingCommentRead = 0;
await expectAsyncReject("comment collection drift between reads", () =>
  loadStableGithubIssueComments({
    label: "fixture ledger",
    loadPage: async () => {
      driftingCommentRead += 1;
      return [{ id: 1, body: `version-${driftingCommentRead}` }];
    },
    normalize: normalizeStableCommentFixture,
  }),
);
await expectAsyncReject("comment pagination exceeds its bound", () =>
  loadStableGithubIssueComments({
    label: "fixture ledger",
    loadPage: async (page) => [
      { id: page * 2 - 1, body: "first" },
      { id: page * 2, body: "second" },
    ],
    normalize: normalizeStableCommentFixture,
    pageSize: 2,
    maxPages: 2,
  }),
);

const cappedCompareCommits = [
  ...Array.from({ length: 249 }, (_, index) => ({
    sha: (index + 1).toString(16).padStart(40, "0"),
  })),
  { sha: checkout },
];
const exactAheadCompare = {
  status: "ahead",
  ahead_by: 2,
  behind_by: 0,
  total_commits: 2,
  base_commit: { sha: base },
  merge_base_commit: { sha: base },
  commits: [{ sha: replacement }, { sha: checkout }],
};
const exactCappedAheadCompare = {
  ...exactAheadCompare,
  ahead_by: 251,
  total_commits: 251,
  commits: cappedCompareCommits,
};
const exactIdenticalCompare = {
  status: "identical",
  ahead_by: 0,
  behind_by: 0,
  total_commits: 0,
  base_commit: { sha: base },
  merge_base_commit: { sha: base },
  commits: [],
};
const rejectedAheadCompareFixtures = [
  { ...exactAheadCompare, base_commit: { sha: replacement } },
  { ...exactAheadCompare, merge_base_commit: { sha: replacement } },
  {
    ...exactAheadCompare,
    commits: [{ sha: checkout }, { sha: replacement }],
  },
  { ...exactAheadCompare, commits: [{ sha: checkout }] },
  {
    ...exactAheadCompare,
    commits: [{ sha: replacement }, { sha: replacement }],
  },
  {
    ...exactAheadCompare,
    commits: [{ sha: replacement }, { sha: "4".repeat(40) }, { sha: checkout }],
  },
  {
    ...exactAheadCompare,
    commits: [{ sha: "not-a-git-sha" }, { sha: checkout }],
  },
  { ...exactAheadCompare, behind_by: 1 },
  { ...exactAheadCompare, total_commits: 3 },
  { ...exactAheadCompare, ahead_by: 0, total_commits: 0, commits: [] },
  { ...exactAheadCompare, ahead_by: -1, total_commits: -1, commits: [] },
  { ...exactAheadCompare, ahead_by: 2.5 },
  {
    ...exactAheadCompare,
    ahead_by: Number.MAX_SAFE_INTEGER + 1,
    total_commits: Number.MAX_SAFE_INTEGER + 1,
  },
  { ...exactAheadCompare, status: "behind" },
  { ...exactAheadCompare, status: "diverged" },
  { ...exactCappedAheadCompare, commits: cappedCompareCommits.slice(1) },
  {
    status: "ahead",
    base_commit: { sha: base },
    merge_base_commit: { sha: base },
    head_commit: { sha: checkout },
  },
];
const rejectedIdenticalCompareFixtures = [
  {
    status: "identical",
    ahead_by: 0,
    behind_by: 0,
    total_commits: 0,
    base_commit: { sha: base },
    merge_base_commit: { sha: base },
  },
  { ...exactIdenticalCompare, commits: {} },
  { ...exactIdenticalCompare, ahead_by: 1 },
  { ...exactIdenticalCompare, commits: [{ sha: base }] },
];

if (
  !isOneTimeControllerInstallRelease(contract) ||
  isOneTimeControllerInstallRelease({
    ...contract,
    schemaVersion: 2,
  }) ||
  isOneTimeControllerInstallRelease({
    ...contract,
    connectedSystems: {
      ...contract.connectedSystems,
      github: {
        ...contract.connectedSystems.github,
        pullRequestNumber: 224,
      },
    },
  }) ||
  !isExactCommitAncestorCompare(exactAheadCompare, base, checkout) ||
  !isExactCommitAncestorCompare(exactCappedAheadCompare, base, checkout) ||
  rejectedAheadCompareFixtures.some((fixture) =>
    isExactCommitAncestorCompare(fixture, base, checkout),
  ) ||
  !isExactCommitAncestorCompare(exactIdenticalCompare, base, base) ||
  isExactCommitAncestorCompare(exactIdenticalCompare, base, checkout) ||
  rejectedIdenticalCompareFixtures.some((fixture) =>
    isExactCommitAncestorCompare(fixture, base, base),
  ) ||
  isExactCommitAncestorCompare(exactAheadCompare, "not-a-git-sha", checkout) ||
  isExactCommitAncestorCompare(exactAheadCompare, base, "not-a-git-sha")
) {
  throw new Error(
    "one-time v1 moved-main allowance is not exact or ancestor-bound.",
  );
}

const gitObjectCommit = "9".repeat(40);
const gitObjectTree = "8".repeat(40);
const gitObjectPath = "artifacts/veroxa/docs/release/CURRENT_RELEASE.json";
const gitObjectBytes = Buffer.from('{"fixture":true}\n', "utf8");
const gitObjectBlob = createHash("sha1")
  .update(`blob ${gitObjectBytes.length}\0`)
  .update(gitObjectBytes)
  .digest("hex");
const gitTreeReadback = {
  sha: gitObjectTree,
  truncated: false,
  tree: [
    {
      path: gitObjectPath,
      mode: "100644",
      type: "blob",
      sha: gitObjectBlob,
      size: gitObjectBytes.length,
    },
  ],
};
const gitBlobReadback = {
  sha: gitObjectBlob,
  encoding: "base64",
  content: gitObjectBytes.toString("base64"),
  size: gitObjectBytes.length,
};
const verifiedTree = gitCommitTreeShaFromReadback(
  gitObjectCommit,
  { sha: gitObjectCommit, tree: { sha: gitObjectTree } },
  "fixture contract",
);
const verifiedBlob = regularGitBlobDescriptorFromReadback(
  verifiedTree,
  gitObjectPath,
  gitTreeReadback,
  "fixture contract",
);
if (
  !regularGitBlobBytesFromReadback(
    verifiedBlob,
    gitBlobReadback,
    "fixture contract",
  ).equals(gitObjectBytes)
) {
  throw new Error("cryptographic Git blob readback lost exact bytes.");
}
expectReject("Git commit readback cannot substitute a tree", () =>
  gitCommitTreeShaFromReadback(
    gitObjectCommit,
    { sha: "7".repeat(40), tree: { sha: gitObjectTree } },
    "fixture contract",
  ),
);
expectReject("Git tree readback cannot substitute a commit tree", () =>
  regularGitBlobDescriptorFromReadback(
    gitObjectTree,
    gitObjectPath,
    { ...gitTreeReadback, sha: "7".repeat(40) },
    "fixture contract",
  ),
);
expectReject("Git tree readback rejects a symlink", () =>
  regularGitBlobDescriptorFromReadback(
    gitObjectTree,
    gitObjectPath,
    {
      ...gitTreeReadback,
      tree: [{ ...gitTreeReadback.tree[0], mode: "120000" }],
    },
    "fixture contract",
  ),
);
expectReject("Git blob readback rejects noncanonical base64", () =>
  regularGitBlobBytesFromReadback(
    verifiedBlob,
    { ...gitBlobReadback, content: `${gitBlobReadback.content} ` },
    "fixture contract",
  ),
);
expectReject("Git blob readback rejects size drift", () =>
  regularGitBlobBytesFromReadback(
    verifiedBlob,
    { ...gitBlobReadback, size: gitObjectBytes.length + 1 },
    "fixture contract",
  ),
);
expectReject("Git blob readback recomputes its object ID", () =>
  regularGitBlobBytesFromReadback(
    { ...verifiedBlob, sha: "7".repeat(40) },
    { ...gitBlobReadback, sha: "7".repeat(40) },
    "fixture contract",
  ),
);

await expectAsyncAccept("locked-ledger comment exact sequence", async () => {
  const operations: string[] = [];
  const result = await postLockedLedgerComment({
    unlock: async () => {
      operations.push("unlock");
    },
    post: async () => {
      operations.push("post");
      return "comment";
    },
    relock: async () => {
      operations.push("relock");
    },
    assertLocked: async () => {
      operations.push("assert-locked");
    },
  });
  if (
    result !== "comment" ||
    operations.join(",") !== "unlock,post,relock,assert-locked"
  ) {
    throw new Error("locked-ledger comment sequence drifted.");
  }
});

const failedPostOperations: string[] = [];
await expectAsyncReject(
  "locked-ledger post failure still relocks",
  async () => {
    await postLockedLedgerComment({
      unlock: async () => {
        failedPostOperations.push("unlock");
      },
      post: async () => {
        failedPostOperations.push("post");
        throw new Error("simulated post failure");
      },
      relock: async () => {
        failedPostOperations.push("relock");
      },
      assertLocked: async () => {
        failedPostOperations.push("assert-locked");
      },
    });
  },
);
if (failedPostOperations.join(",") !== "unlock,post,relock,assert-locked") {
  throw new Error("failed post did not relock the ledger exactly.");
}

const ambiguousUnlockOperations: string[] = [];
await expectAsyncReject(
  "locked-ledger recovers an ambiguous unlock",
  async () => {
    await postLockedLedgerComment({
      unlock: async () => {
        ambiguousUnlockOperations.push("unlock");
        throw new Error("simulated unlock transport failure");
      },
      post: async () => {
        ambiguousUnlockOperations.push("post");
        return "comment";
      },
      relock: async () => {
        ambiguousUnlockOperations.push("relock");
      },
      assertLocked: async () => {
        ambiguousUnlockOperations.push("assert-locked");
      },
    });
  },
);
if (ambiguousUnlockOperations.join(",") !== "unlock,relock,assert-locked") {
  throw new Error("ambiguous unlock did not restore the locked ledger safely.");
}

await expectAsyncAccept(
  "locked-ledger reconciles an ambiguous relock only after proof",
  async () => {
    const operations: string[] = [];
    const result = await postLockedLedgerComment({
      unlock: async () => {
        operations.push("unlock");
      },
      post: async () => {
        operations.push("post");
        return "comment";
      },
      relock: async () => {
        operations.push("relock");
        throw new Error("simulated ambiguous transport failure");
      },
      assertLocked: async () => {
        operations.push("assert-locked");
      },
    });
    if (
      result !== "comment" ||
      operations.join(",") !== "unlock,post,relock,assert-locked"
    ) {
      throw new Error("ambiguous relock was not reconciled by proof.");
    }
  },
);

const unprovenRelockOperations: string[] = [];
await expectAsyncReject("locked-ledger rejects unproven relock", async () => {
  await postLockedLedgerComment({
    unlock: async () => {
      unprovenRelockOperations.push("unlock");
    },
    post: async () => {
      unprovenRelockOperations.push("post");
      return "comment";
    },
    relock: async () => {
      unprovenRelockOperations.push("relock");
      throw new Error("simulated relock failure");
    },
    assertLocked: async () => {
      unprovenRelockOperations.push("assert-locked");
      throw new Error("ledger remains unlocked");
    },
  });
});
if (unprovenRelockOperations.join(",") !== "unlock,post,relock,assert-locked") {
  throw new Error("unproven relock did not execute the required sequence.");
}

expectAccept("exact pre-CAS ref state", () => {
  assertTrustedMergeWorkflowOrigin(base, request);
  if (
    classifyTrustedMergeRefState({
      mainHead: base,
      expectedBaseHead: base,
      integrationCommit: checkout,
      integrationOnMain: false,
      pullRequest: premergePull,
    }) !== "pre_cas"
  ) {
    throw new Error("pre-CAS ref state was not classified exactly.");
  }
});
expectReject("merge recovery from integration workflow", () =>
  assertTrustedMergeWorkflowOrigin(checkout, request),
);
expectAccept("applied CAS with an open PR", () => {
  if (
    classifyTrustedMergeRefState({
      mainHead: checkout,
      expectedBaseHead: base,
      integrationCommit: checkout,
      integrationOnMain: true,
      pullRequest: premergePull,
    }) !== "cas_applied"
  ) {
    throw new Error("open post-CAS ref state was not recoverable.");
  }
  if (
    trustedMergeRefAction("cas_applied", "open") !== "wait_for_reconciliation"
  ) {
    throw new Error("open post-CAS retry attempted a second ref write.");
  }
});
expectAccept("pre-CAS state requires the one ref write", () => {
  if (trustedMergeRefAction("pre_cas", "open") !== "write_cas") {
    throw new Error("pre-CAS state did not select its exact ref write.");
  }
});
expectReject("closed pre-CAS action", () =>
  trustedMergeRefAction("pre_cas", "closed"),
);
expectReject("foreign main ref state", () =>
  classifyTrustedMergeRefState({
    mainHead: replacement,
    expectedBaseHead: base,
    integrationCommit: checkout,
    integrationOnMain: false,
    pullRequest: premergePull,
  }),
);
expectReject("closed-unmerged ref state", () =>
  classifyTrustedMergeRefState({
    mainHead: checkout,
    expectedBaseHead: base,
    integrationCommit: checkout,
    integrationOnMain: true,
    pullRequest: { ...premergePull, state: "closed", merged: false },
  }),
);

const verificationRun = (
  id: number,
  runNumber: number,
  runAttempt: number,
  runBase: string,
  status = "completed",
) => ({
  id,
  run_number: runNumber,
  run_attempt: runAttempt,
  created_at: `2026-08-26T00:${String(runNumber).padStart(2, "0")}:00Z`,
  event: "pull_request",
  path: ".github/workflows/ci.yml",
  status,
  head_sha: candidate,
  repository: { full_name: contract.mutableStateAuthority.repository },
  head_repository: { full_name: contract.mutableStateAuthority.repository },
  pull_requests: [
    {
      number: request.pullRequestNumber,
      head: {
        sha: candidate,
        repo: { full_name: contract.mutableStateAuthority.repository },
      },
      base: {
        sha: runBase,
        repo: { full_name: contract.mutableStateAuthority.repository },
      },
    },
  ],
});
const verificationSelectionInput = {
  repository: contract.mutableStateAuthority.repository,
  workflowPath: ".github/workflows/ci.yml",
  pullRequestNumber: request.pullRequestNumber,
  candidateHead: candidate,
  baseHead: base,
};
expectAccept("newest current-base verification run", () => {
  const selected = selectExactVerificationRun(
    {
      workflow_runs: [
        verificationRun(9001, 20, 3, base),
        verificationRun(9002, 21, 1, base),
        verificationRun(9003, 22, 5, replacement),
      ],
    },
    verificationSelectionInput,
  );
  if (selected.id !== 9002 || selected.runAttempt !== 1) {
    throw new Error("stale high-attempt verification run won selection.");
  }
});
expectReject("no current-base verification run", () =>
  selectExactVerificationRun(
    { workflow_runs: [verificationRun(9003, 22, 5, replacement)] },
    verificationSelectionInput,
  ),
);
expectReject("newest current-base run still executing", () =>
  selectExactVerificationRun(
    {
      workflow_runs: [
        verificationRun(9001, 20, 3, base),
        verificationRun(9002, 21, 1, base, "in_progress"),
      ],
    },
    verificationSelectionInput,
  ),
);
expectReject("foreign verification head repository", () => {
  const foreign = verificationRun(9002, 21, 1, base);
  foreign.head_repository.full_name = "foreign/repository";
  return selectExactVerificationRun(
    { workflow_runs: [foreign] },
    verificationSelectionInput,
  );
});

expectAccept("non-223 verification dispatch result", () => {
  const result = parseTrustedVerificationDispatchResult({
    schemaVersion: 1,
    recordKind: "veroxa_controller_operation_result",
    operationId: "a".repeat(64),
    operation: "append_event",
    releaseId: contract.releaseId,
    pullRequestNumber: 224,
    candidateHead: candidate,
    baseHead: base,
    gate: "reviewed",
    status: "WORKING",
    mergeCommit: null,
    eventSequence: 2,
    eventCommentId: 7002,
  });
  if (result.operation === "initialize_release") {
    throw new Error("append result parsed as initialization.");
  }
  const dispatchInputs = verificationDispatchInputs(result, candidate);
  if (dispatchInputs.pull_request_number !== "224") {
    throw new Error("verification dispatch retained a stale pull request.");
  }
  const selection = verificationRunSelectionInput(
    result,
    contract.mutableStateAuthority.repository,
    ".github/workflows/ci.yml",
  );
  if (selection.pullRequestNumber !== 224) {
    throw new Error("verification rerun retained a stale pull request.");
  }
  const non223Run = verificationRun(9024, 24, 1, base);
  non223Run.pull_requests[0]!.number = 224;
  if (
    selectExactVerificationRun({ workflow_runs: [non223Run] }, selection).id !==
    9024
  ) {
    throw new Error("non-223 verification run was not selected exactly.");
  }
});
expectReject("verification dispatch result without pull request", () => {
  const result = {
    schemaVersion: 1,
    recordKind: "veroxa_controller_operation_result",
    operationId: "a".repeat(64),
    operation: "append_event",
    releaseId: contract.releaseId,
    candidateHead: candidate,
    baseHead: base,
    gate: "reviewed",
    status: "WORKING",
    mergeCommit: null,
    eventSequence: 2,
    eventCommentId: 7002,
  };
  return parseTrustedVerificationDispatchResult(result);
});
expectReject("verification dispatch result with invalid pull request", () =>
  parseTrustedVerificationDispatchResult({
    schemaVersion: 1,
    recordKind: "veroxa_controller_operation_result",
    operationId: "a".repeat(64),
    operation: "append_event",
    releaseId: contract.releaseId,
    pullRequestNumber: 0,
    candidateHead: candidate,
    baseHead: base,
    gate: "reviewed",
    status: "WORKING",
    mergeCommit: null,
    eventSequence: 2,
    eventCommentId: 7002,
  }),
);
expectAccept("initialization result binds the original seed heads", () => {
  const result = parseTrustedVerificationDispatchResult({
    schemaVersion: 1,
    recordKind: "veroxa_controller_operation_result",
    operationId: "a".repeat(64),
    operation: "initialize_release",
    releaseId: "successor-release-controller-v2-20260826",
    pullRequestNumber: 224,
    candidateHead: candidate,
    baseHead: base,
    initialization: {
      receipt: {
        schemaVersion: 1,
        recordKind: "veroxa_release_initialization",
        state: "seed_pending",
        initializationKey: "b".repeat(64),
        operationId: "a".repeat(64),
        requestSha256: "c".repeat(64),
        draftSha256: "d".repeat(64),
        controllerRunId: 9000,
        controllerRunAttempt: 1,
        controllerWorkflowSha: "e".repeat(40),
        genesisControllerRunId: 8999,
        genesisControllerRunAttempt: 1,
        genesisControllerWorkflowSha: "e".repeat(40),
        predecessorReleaseId: contract.releaseId,
        predecessorIssueNumber: contract.mutableStateAuthority.issueNumber,
        predecessorTailSha256: "f".repeat(64),
        predecessorReservationCommentId: 8122,
        predecessorReservationSha256: "0".repeat(64),
        seedCandidateHead: candidate,
        seedBaseHead: base,
      },
      issueNumber: 8123,
      issueUrl: "https://github.com/farazmunirgohar-vxa/Veroxa/issues/8123",
      issueBodySha256: "1".repeat(64),
      genesisCommentId: 8124,
      genesisEventSha256: "2".repeat(64),
    },
  });
  if (
    result.operation !== "initialize_release" ||
    result.initialization.receipt.seedCandidateHead !== candidate ||
    result.initialization.receipt.seedBaseHead !== base ||
    result.initialization.receipt.controllerRunId ===
      result.initialization.receipt.genesisControllerRunId
  ) {
    throw new Error("initialization result lost its original seed identity.");
  }
  const initializedReceipt = {
    ...result.initialization.receipt,
    state: "initialized" as const,
  };
  const expectation = {
    operationId: result.operationId,
    releaseId: result.releaseId,
    pullRequestNumber: result.pullRequestNumber,
    candidateHead: result.candidateHead,
    baseHead: result.baseHead,
    receipt: initializedReceipt,
    issueNumber: result.initialization.issueNumber,
    issueUrl: result.initialization.issueUrl,
    issueBodySha256: result.initialization.issueBodySha256,
    genesisCommentId: result.initialization.genesisCommentId,
    genesisEventSha256: result.initialization.genesisEventSha256,
  };
  assertExactTrustedInitializationResult(result, expectation);
  expectReject("finalizer result issue digest drift", () =>
    assertExactTrustedInitializationResult(result, {
      ...expectation,
      issueBodySha256: "9".repeat(64),
    }),
  );
  expectReject("finalizer result immutable receipt drift", () =>
    assertExactTrustedInitializationResult(result, {
      ...expectation,
      receipt: {
        ...initializedReceipt,
        genesisControllerRunAttempt:
          initializedReceipt.genesisControllerRunAttempt + 1,
      },
    }),
  );
});
expectReject("initialization result omits its original seed base", () =>
  parseTrustedVerificationDispatchResult({
    schemaVersion: 1,
    recordKind: "veroxa_controller_operation_result",
    operationId: "a".repeat(64),
    operation: "initialize_release",
    releaseId: "successor-release-controller-v2-20260826",
    pullRequestNumber: 224,
    candidateHead: candidate,
    baseHead: base,
    initialization: {
      receipt: {
        schemaVersion: 1,
        recordKind: "veroxa_release_initialization",
        state: "seed_pending",
        initializationKey: "b".repeat(64),
        operationId: "a".repeat(64),
        requestSha256: "c".repeat(64),
        draftSha256: "d".repeat(64),
        controllerRunId: 9000,
        controllerRunAttempt: 1,
        controllerWorkflowSha: "e".repeat(40),
        genesisControllerRunId: 8999,
        genesisControllerRunAttempt: 1,
        genesisControllerWorkflowSha: "e".repeat(40),
        predecessorReleaseId: contract.releaseId,
        predecessorIssueNumber: contract.mutableStateAuthority.issueNumber,
        predecessorTailSha256: "f".repeat(64),
        predecessorReservationCommentId: 8122,
        predecessorReservationSha256: "0".repeat(64),
        seedCandidateHead: candidate,
      },
      issueNumber: 8123,
      issueUrl: "https://github.com/farazmunirgohar-vxa/Veroxa/issues/8123",
      issueBodySha256: "1".repeat(64),
      genesisCommentId: 8124,
      genesisEventSha256: "2".repeat(64),
    },
  }),
);
expectReject("initialization result permits a receipt head mismatch", () =>
  parseTrustedVerificationDispatchResult({
    schemaVersion: 1,
    recordKind: "veroxa_controller_operation_result",
    operationId: "a".repeat(64),
    operation: "initialize_release",
    releaseId: "successor-release-controller-v2-20260826",
    pullRequestNumber: 224,
    candidateHead: candidate,
    baseHead: base,
    initialization: {
      receipt: {
        schemaVersion: 1,
        recordKind: "veroxa_release_initialization",
        state: "seed_pending",
        initializationKey: "b".repeat(64),
        operationId: "a".repeat(64),
        requestSha256: "c".repeat(64),
        draftSha256: "d".repeat(64),
        controllerRunId: 9000,
        controllerRunAttempt: 1,
        controllerWorkflowSha: "e".repeat(40),
        genesisControllerRunId: 8999,
        genesisControllerRunAttempt: 1,
        genesisControllerWorkflowSha: "e".repeat(40),
        predecessorReleaseId: contract.releaseId,
        predecessorIssueNumber: contract.mutableStateAuthority.issueNumber,
        predecessorTailSha256: "f".repeat(64),
        predecessorReservationCommentId: 8122,
        predecessorReservationSha256: "0".repeat(64),
        seedCandidateHead: replacement,
        seedBaseHead: base,
      },
      issueNumber: 8123,
      issueUrl: "https://github.com/farazmunirgohar-vxa/Veroxa/issues/8123",
      issueBodySha256: "1".repeat(64),
      genesisCommentId: 8124,
      genesisEventSha256: "2".repeat(64),
    },
  }),
);

const blockerBase: ReleaseTransitionEvent = {
  ...reviewed,
  sequence: 3,
  from: "reviewed",
  to: "reviewed",
  status: "BLOCKED",
  occurredAt: "2026-08-26T00:03:00Z",
  previousEventSha256: releaseEventSha256(reviewed),
  evidence: [evidence("failure_record", "Post-green blocker fixture.")],
  blocker: {
    summary: "Post-green blocker.",
    nextSafeAction: "Repair and obtain fresh review.",
  },
};
const appendRequest = finalizeRequest({
  ...rawMerge,
  operation: "append_event",
  checkpoint: null,
  event: blockerBase,
}) as TrustedAppendRequest;
const materializedBlocker = materializeTrustedAppendEvent(
  appendRequest,
  controllerUrl,
  blockerBase.occurredAt,
);
validateTrustedAppendRequest(
  appendRequest,
  snapshot,
  materializedBlocker,
  blockerBase.occurredAt,
);
expectReject("append while PR auto-merge is armed", () =>
  validateTrustedAppendRequest(
    appendRequest,
    {
      ...snapshot,
      pullRequest: {
        ...premergePull,
        graphAutoMergeRequestPresent: true,
      },
    },
    materializedBlocker,
    blockerBase.occurredAt,
  ),
);
expectReject("append while merge queue is enabled", () =>
  validateTrustedAppendRequest(
    appendRequest,
    {
      ...snapshot,
      pullRequest: { ...premergePull, isMergeQueueEnabled: true },
    },
    materializedBlocker,
    blockerBase.occurredAt,
  ),
);
expectReject("append with stale predecessor", () =>
  validateTrustedAppendRequest(
    appendRequest,
    snapshot,
    { ...materializedBlocker, previousEventSha256: "f".repeat(64) },
    blockerBase.occurredAt,
  ),
);
expectReject("append timestamp drift", () =>
  validateTrustedAppendRequest(
    appendRequest,
    snapshot,
    materializedBlocker,
    "2026-08-26T00:10:00Z",
  ),
);
const appliedBlockerSnapshot = {
  ...snapshot,
  comments: [...comments, botComment(materializedBlocker, 7003)],
};
if (!trustedAppendAppliedState(appendRequest, appliedBlockerSnapshot).applied) {
  throw new Error("trusted append idempotency did not recover posted comment.");
}

const genesisState = validateReleaseLedger(
  contract,
  issue,
  comments.slice(0, 1),
);
const plannedAppend = finalizeRequest({
  ...rawMerge,
  operation: "append_event",
  checkpoint: null,
  expectedLedgerTail: createReleaseLedgerTailCommitment(contract, genesisState),
  event: built,
}) as TrustedAppendRequest;
expectAccept("planned-to-built append", () =>
  validateTrustedAppendRequest(plannedAppend, {
    ...snapshot,
    comments: comments.slice(0, 1),
  }),
);

const blockerTailState = validateReleaseLedger(
  contract,
  issue,
  appliedBlockerSnapshot.comments,
  candidate,
);
const resetBase: ReleaseTransitionEvent = {
  ...materializedBlocker,
  sequence: 4,
  from: "reviewed",
  to: "built",
  status: "WORKING",
  candidateHead: replacement,
  occurredAt: "2026-08-26T00:04:00Z",
  previousEventSha256: releaseEventSha256(materializedBlocker),
  evidence: [
    evidence("candidate_head", "Replacement candidate fixture."),
    evidence("fix_validation", "All blocker fixes passed."),
    evidence("review_reset", "Fresh review is required."),
  ],
  blocker: null,
};
const resetRequest = finalizeRequest({
  ...rawMerge,
  operation: "append_event",
  expectedCandidateHead: replacement,
  expectedLedgerTail: createReleaseLedgerTailCommitment(
    contract,
    blockerTailState,
  ),
  checkpoint: null,
  event: resetBase,
}) as TrustedAppendRequest;
expectAccept("blocked replacement recovery", () =>
  validateTrustedAppendRequest(resetRequest, {
    ...appliedBlockerSnapshot,
    pullRequest: { ...premergePull, headSha: replacement },
  }),
);

for (const [name, brokenSnapshot] of [
  [
    "edited tail",
    {
      ...snapshot,
      comments: [
        comments[0]!,
        comments[1]!,
        { ...comments[2]!, updatedAt: "2026-08-26T00:04:00Z" },
      ],
    },
  ],
  ["deleted tail", { ...snapshot, comments: comments.slice(0, 2) }],
  ["unlocked issue", { ...snapshot, issue: { ...issue, locked: false } }],
  [
    "closed issue",
    { ...snapshot, issue: { ...issue, state: "closed" as const } },
  ],
  [
    "mutated issue body",
    { ...snapshot, issue: { ...issue, body: `${issue.body}\nmutation` } },
  ],
  [
    "stale live base",
    {
      ...snapshot,
      pullRequest: { ...premergePull, baseSha: "f".repeat(40) },
    },
  ],
] as const) {
  expectReject(name, () =>
    validateTrustedMergeRequest(
      request,
      brokenSnapshot,
      checkpoint,
      checks,
      noThreads,
    ),
  );
}
expectReject("stale checkpoint base", () =>
  validateTrustedMergeRequest(
    request,
    snapshot,
    {
      ...checkpoint,
      admission: { ...checkpoint.admission, baseCommit: "f".repeat(40) },
    },
    checks,
    noThreads,
  ),
);
expectReject("forged candidate tree", () =>
  validateTrustedMergeRequest(
    request,
    snapshot,
    {
      ...checkpoint,
      git: { ...checkpoint.git, checkoutTree: "f".repeat(40) },
    },
    checks,
    noThreads,
  ),
);
expectReject("stale hosted attestation tree", () =>
  validateTrustedMergeRequest(
    request,
    snapshot,
    checkpoint,
    checks.map((check, index) =>
      index === 1 ? { ...check, integrationTree: "f".repeat(40) } : check,
    ),
    noThreads,
  ),
);
expectReject("missing exact hosted check", () =>
  validateTrustedMergeRequest(
    request,
    snapshot,
    checkpoint,
    checks.slice(0, 3),
    noThreads,
  ),
);
expectReject("authoritative unresolved thread", () =>
  validateTrustedMergeRequest(request, snapshot, checkpoint, checks, [
    {
      isResolved: false,
      isOutdated: false,
      authors: [{ login: owner, association: "OWNER" }],
    },
  ]),
);
expectAccept("outsider unresolved thread ignored", () =>
  validateTrustedMergeRequest(request, snapshot, checkpoint, checks, [
    {
      isResolved: false,
      isOutdated: false,
      authors: [{ login: "outside-reviewer", association: "NONE" }],
    },
  ]),
);
expectReject("post-green blocker", () =>
  validateTrustedMergeRequest(
    request,
    appliedBlockerSnapshot,
    checkpoint,
    checks,
    noThreads,
  ),
);

const mergedPull = {
  ...premergePull,
  state: "closed" as const,
  merged: true,
  mergedAt: "2026-08-26T00:04:00Z",
  mergeCommitSha: checkout,
  mergeCommitParents: [base, candidate],
  mergeCommitTree: candidateTree,
  mainHead: checkout,
  mergeCommitOnBase: true,
};
const recoverySnapshot = { ...snapshot, pullRequest: mergedPull };
expectAccept("closed exact post-CAS ref state", () => {
  if (
    classifyTrustedMergeRefState({
      mainHead: checkout,
      expectedBaseHead: base,
      integrationCommit: checkout,
      integrationOnMain: true,
      pullRequest: mergedPull,
    }) !== "cas_applied"
  ) {
    throw new Error("closed post-CAS ref state was not recoverable.");
  }
  if (trustedMergeRefAction("cas_applied", "closed") !== "reconcile_closed") {
    throw new Error("closed post-CAS state did not select reconciliation.");
  }
});
expectReject("closed post-CAS recovery rejects an advanced main", () =>
  classifyTrustedMergeRefState({
    mainHead: replacement,
    expectedBaseHead: base,
    integrationCommit: checkout,
    integrationOnMain: true,
    pullRequest: mergedPull,
  }),
);
validateTrustedMergeRecovery(
  request,
  recoverySnapshot,
  checkpoint,
  checks,
  noThreads,
);
expectAccept("post-CAS recovery persists despite later auto-merge drift", () =>
  validateTrustedMergeRecovery(
    request,
    {
      ...recoverySnapshot,
      pullRequest: { ...mergedPull, repositoryAllowsAutoMerge: true },
    },
    checkpoint,
    checks,
    noThreads,
  ),
);
expectAccept("post-CAS recovery persists despite later queue drift", () =>
  validateTrustedMergeRecovery(
    request,
    {
      ...recoverySnapshot,
      pullRequest: { ...mergedPull, mergeQueueEntryPresent: true },
    },
    checkpoint,
    checks,
    noThreads,
  ),
);
expectReject("closed unmerged recovery", () =>
  validateTrustedMergeRecovery(
    request,
    { ...snapshot, pullRequest: { ...mergedPull, merged: false } },
    checkpoint,
    checks,
    noThreads,
  ),
);
expectReject("wrong merge parents", () =>
  validateTrustedMergeRecovery(
    request,
    {
      ...snapshot,
      pullRequest: { ...mergedPull, mergeCommitParents: [base, replacement] },
    },
    checkpoint,
    checks,
    noThreads,
  ),
);
const mergeEvent = mergeEventFor(
  request,
  checkout,
  "2026-08-26T00:04:00Z",
  controllerUrl,
);
validateTrustedMergeEventAppend(
  request,
  recoverySnapshot,
  mergeEvent,
  mergeEvent.occurredAt,
);
expectAccept("exact merge event persists despite later queue drift", () =>
  validateTrustedMergeEventAppend(
    request,
    {
      ...recoverySnapshot,
      pullRequest: { ...mergedPull, mergeQueueEntryPresent: true },
    },
    mergeEvent,
    mergeEvent.occurredAt,
  ),
);
expectReject("merge event on stale tail", () =>
  validateTrustedMergeEventAppend(
    request,
    { ...recoverySnapshot, comments: appliedBlockerSnapshot.comments },
    mergeEvent,
    mergeEvent.occurredAt,
  ),
);
const mergedSnapshot = {
  ...recoverySnapshot,
  comments: [...comments, botComment(mergeEvent, 7003)],
};
if (!trustedMergeAppliedEvent(request, mergedSnapshot)) {
  throw new Error("trusted merge idempotency did not recover applied merge.");
}

const mergedState = validateReleaseLedger(
  contract,
  issue,
  mergedSnapshot.comments,
  candidate,
);
const databaseBase: ReleaseTransitionEvent = {
  ...mergeEvent,
  sequence: 4,
  from: "merged",
  to: "database_applied",
  occurredAt: "2026-08-26T00:05:00Z",
  previousEventSha256: releaseEventSha256(mergeEvent),
  evidence: [evidence("supabase_readback", "Exact Supabase readback passed.")],
};
const databaseRequest = finalizeRequest({
  ...rawMerge,
  operation: "append_event",
  expectedLedgerTail: createReleaseLedgerTailCommitment(contract, mergedState),
  checkpoint: null,
  event: databaseBase,
}) as TrustedAppendRequest;
expectAccept("postmerge controller append", () =>
  validateTrustedAppendRequest(databaseRequest, mergedSnapshot),
);
expectReject("postmerge progression waits for auto-merge remediation", () =>
  validateTrustedAppendRequest(databaseRequest, {
    ...mergedSnapshot,
    pullRequest: { ...mergedPull, repositoryAllowsAutoMerge: true },
  }),
);
expectReject("postmerge progression waits for merge-queue remediation", () =>
  validateTrustedAppendRequest(databaseRequest, {
    ...mergedSnapshot,
    pullRequest: { ...mergedPull, mergeQueueEntryPresent: true },
  }),
);
expectAccept("named v1 controller-install repair may close its bootstrap ledger", () =>
  validateTrustedAppendRequest(databaseRequest, {
    ...mergedSnapshot,
    pullRequest: {
      ...mergedPull,
      mainHead: replacement,
      mergeCommitOnBase: true,
    },
  }),
);
const databaseEvent = materializeTrustedAppendEvent(
  databaseRequest,
  controllerUrl,
  databaseBase.occurredAt,
);
expectAccept("pinned bot postmerge provenance", () =>
  validateReleaseLedger(
    contract,
    issue,
    [...mergedSnapshot.comments, botComment(databaseEvent, 7004)],
    candidate,
  ),
);
expectReject("owner postmerge mutation", () =>
  validateReleaseLedger(
    contract,
    issue,
    [...mergedSnapshot.comments, ownerComment(databaseEvent, 7004)],
    candidate,
  ),
);
const databaseSnapshot = {
  ...mergedSnapshot,
  comments: [...mergedSnapshot.comments, botComment(databaseEvent, 7004)],
};
const databaseState = validateReleaseLedger(
  contract,
  issue,
  databaseSnapshot.comments,
  candidate,
);
const siteBase: ReleaseTransitionEvent = {
  ...databaseEvent,
  sequence: 5,
  from: "database_applied",
  to: "site_deployed",
  occurredAt: "2026-08-26T00:06:00Z",
  previousEventSha256: releaseEventSha256(databaseEvent),
  evidence: [evidence("sites_deployment", "Exact Sites deployment passed.")],
};
const siteRequest = finalizeRequest({
  ...rawMerge,
  operation: "append_event",
  expectedLedgerTail: createReleaseLedgerTailCommitment(
    contract,
    databaseState,
  ),
  checkpoint: null,
  event: siteBase,
}) as TrustedAppendRequest;
const siteEvent = materializeTrustedAppendEvent(
  siteRequest,
  controllerUrl,
  siteBase.occurredAt,
);
const siteSnapshot = {
  ...databaseSnapshot,
  comments: [...databaseSnapshot.comments, botComment(siteEvent, 7005)],
};
const siteState = validateReleaseLedger(
  contract,
  issue,
  siteSnapshot.comments,
  candidate,
);
const liveBase: ReleaseTransitionEvent = {
  ...siteEvent,
  sequence: 6,
  from: "site_deployed",
  to: "live_verified",
  status: "LIVE_VERIFIED",
  occurredAt: "2026-08-26T00:07:00Z",
  previousEventSha256: releaseEventSha256(siteEvent),
  evidence: [
    evidence("live_readback", "Exact live readback passed."),
    evidence("role_lock_verification", "Exact role and lock readback passed."),
  ],
};
const liveRequest = finalizeRequest({
  ...rawMerge,
  operation: "append_event",
  expectedLedgerTail: createReleaseLedgerTailCommitment(contract, siteState),
  checkpoint: null,
  event: liveBase,
}) as TrustedAppendRequest;
const liveEvent = materializeTrustedAppendEvent(
  liveRequest,
  controllerUrl,
  liveBase.occurredAt,
);
const liveSnapshot = {
  ...siteSnapshot,
  comments: [...siteSnapshot.comments, botComment(liveEvent, 7006)],
};
const liveState = validateReleaseLedger(
  contract,
  issue,
  liveSnapshot.comments,
  candidate,
);
const closeBase: ReleaseTransitionEvent = {
  ...liveEvent,
  sequence: 7,
  from: "live_verified",
  to: "closed",
  status: "CLOSED",
  occurredAt: "2026-08-26T00:08:00Z",
  previousEventSha256: releaseEventSha256(liveEvent),
  evidence: [evidence("closeout_summary", "Exact closeout readback passed.")],
};
const closeRequest = finalizeRequest({
  ...rawMerge,
  operation: "append_event",
  expectedLedgerTail: createReleaseLedgerTailCommitment(contract, liveState),
  checkpoint: null,
  event: closeBase,
}) as TrustedAppendRequest;
const closeEvent = materializeTrustedAppendEvent(
  closeRequest,
  controllerUrl,
  closeBase.occurredAt,
);
validateTrustedAppendRequest(
  closeRequest,
  liveSnapshot,
  closeEvent,
  closeEvent.occurredAt,
);
const closeCommentAppliedIssueOpen = {
  ...liveSnapshot,
  comments: [...liveSnapshot.comments, botComment(closeEvent, 7007)],
};
const closeApplied = trustedAppendAppliedState(
  closeRequest,
  closeCommentAppliedIssueOpen,
);
if (!closeApplied.applied || !closeApplied.needsIssueClose) {
  throw new Error(
    "trusted close recovery did not reconcile comment-before-issue-close.",
  );
}

// The actual active predecessor is not terminal yet: issue #222 is at
// site_deployed/BLOCKED sequence 28. Model that exact shape so a successor
// cannot be initialized until controller-owned recovery and closeout complete.
const current222Comments = [...siteSnapshot.comments];
let current222Previous = siteEvent;
for (let sequence = 6; sequence <= 28; sequence += 1) {
  const blocked = sequence % 2 === 0;
  const event: ReleaseTransitionEvent = {
    ...siteEvent,
    sequence,
    from: "site_deployed",
    to: "site_deployed",
    status: blocked ? "BLOCKED" : "WORKING",
    candidateHead: candidate,
    occurredAt: `2026-08-26T01:${String(sequence).padStart(2, "0")}:00Z`,
    previousEventSha256: releaseEventSha256(current222Previous),
    evidence: [
      blocked
        ? evidence("failure_record", `Issue #222 blocker sequence ${sequence}.`)
        : evidence(
            "sites_deployment",
            `Issue #222 recovery sequence ${sequence}.`,
          ),
      {
        kind: "controller_operation",
        url: `https://github.com/farazmunirgohar-vxa/Veroxa/actions/runs/${String(9200 + sequence)}/attempts/1`,
        description: `Pinned current #222 controller fixture sequence ${sequence}.`,
        digest: createHash("sha256")
          .update(`current-222-sequence-${sequence}`)
          .digest("hex"),
      },
    ],
    blocker: blocked
      ? {
          summary: `Issue #222 remains blocked at site deployment sequence ${sequence}.`,
          nextSafeAction:
            "Land the controller repair and run the same-gate recovery through main.",
        }
      : null,
  };
  current222Comments.push(botComment(event, 7000 + sequence));
  current222Previous = event;
}
const current222BlockedState = validateReleaseLedger(
  contract,
  issue,
  current222Comments,
  candidate,
);
if (
  current222BlockedState.lastEvent.sequence !== 28 ||
  current222BlockedState.currentGate !== "site_deployed" ||
  current222BlockedState.status !== "BLOCKED"
) {
  throw new Error("current #222 blocked predecessor fixture drifted.");
}
const current222BlockedTail = createReleaseLedgerTailCommitment(
  contract,
  current222BlockedState,
);
const current222BlockedSnapshot: TrustedControllerSnapshot = {
  contract,
  issue,
  comments: current222Comments,
  pullRequest: mergedPull,
};
const current222RecoveryDraft: ReleaseTransitionEvent = {
  ...current222Previous,
  sequence: 29,
  from: "site_deployed",
  to: "site_deployed",
  status: "WORKING",
  candidateHead: candidate,
  occurredAt: "2026-08-26T01:29:00Z",
  previousEventSha256: current222BlockedState.lastEventSha256,
  evidence: [
    evidence(
      "sites_deployment",
      "Issue #222 repaired Sites deployment readback passed.",
    ),
  ],
  blocker: null,
};
const current222RecoveryRequest = finalizeRequest({
  ...rawMerge,
  operation: "append_event",
  expectedLedgerTail: current222BlockedTail,
  checkpoint: null,
  event: current222RecoveryDraft,
}) as TrustedAppendRequest;
const current222RecoveryEvent = materializeTrustedAppendEvent(
  current222RecoveryRequest,
  controllerUrl,
  current222RecoveryDraft.occurredAt,
);
expectAccept(
  "current #222 site_deployed blocker admits same-gate recovery",
  () =>
    validateTrustedAppendRequest(
      current222RecoveryRequest,
      current222BlockedSnapshot,
      current222RecoveryEvent,
      current222RecoveryDraft.occurredAt,
    ),
);
const current222RecoveredComments = [
  ...current222Comments,
  botComment(current222RecoveryEvent, 7029),
];
const current222RecoveredState = validateReleaseLedger(
  contract,
  issue,
  current222RecoveredComments,
  candidate,
);
const current222LiveDraft: ReleaseTransitionEvent = {
  ...current222RecoveryEvent,
  sequence: 30,
  from: "site_deployed",
  to: "live_verified",
  status: "LIVE_VERIFIED",
  candidateHead: candidate,
  occurredAt: "2026-08-26T01:30:00Z",
  previousEventSha256: current222RecoveredState.lastEventSha256,
  evidence: [
    evidence("live_readback", "Issue #222 exact live readback passed."),
    evidence(
      "role_lock_verification",
      "Issue #222 exact role-lock readback passed.",
    ),
  ],
  blocker: null,
};
const current222LiveRequest = finalizeRequest({
  ...rawMerge,
  operation: "append_event",
  expectedLedgerTail: createReleaseLedgerTailCommitment(
    contract,
    current222RecoveredState,
  ),
  checkpoint: null,
  event: current222LiveDraft,
}) as TrustedAppendRequest;
const current222LiveEvent = materializeTrustedAppendEvent(
  current222LiveRequest,
  controllerUrl,
  current222LiveDraft.occurredAt,
);
expectAccept("current #222 recovered deployment admits live verification", () =>
  validateTrustedAppendRequest(
    current222LiveRequest,
    {
      ...current222BlockedSnapshot,
      comments: current222RecoveredComments,
    },
    current222LiveEvent,
    current222LiveDraft.occurredAt,
  ),
);
const current222LiveComments = [
  ...current222RecoveredComments,
  botComment(current222LiveEvent, 7030),
];
const current222LiveState = validateReleaseLedger(
  contract,
  issue,
  current222LiveComments,
  candidate,
);
const current222CloseDraft: ReleaseTransitionEvent = {
  ...current222LiveEvent,
  sequence: 31,
  from: "live_verified",
  to: "closed",
  status: "CLOSED",
  candidateHead: candidate,
  occurredAt: "2026-08-26T01:31:00Z",
  previousEventSha256: current222LiveState.lastEventSha256,
  evidence: [
    evidence(
      "closeout_summary",
      "Issue #222 exact controller closeout passed.",
    ),
  ],
  blocker: null,
};
const current222CloseRequest = finalizeRequest({
  ...rawMerge,
  operation: "append_event",
  expectedLedgerTail: createReleaseLedgerTailCommitment(
    contract,
    current222LiveState,
  ),
  checkpoint: null,
  event: current222CloseDraft,
}) as TrustedAppendRequest;
const current222CloseEvent = materializeTrustedAppendEvent(
  current222CloseRequest,
  controllerUrl,
  current222CloseDraft.occurredAt,
);
expectAccept(
  "current #222 live_verified transition admits controlled close",
  () =>
    validateTrustedAppendRequest(
      current222CloseRequest,
      {
        ...current222BlockedSnapshot,
        comments: current222LiveComments,
      },
      current222CloseEvent,
      current222CloseDraft.occurredAt,
    ),
);
const current222ClosedComments = [
  ...current222LiveComments,
  botComment(current222CloseEvent, 7031),
];
const current222ClosedIssue: GithubIssueSnapshot = {
  ...issue,
  state: "closed",
};
const current222ClosedState = validateReleaseLedger(
  contract,
  current222ClosedIssue,
  current222ClosedComments,
  candidate,
);
const current222ClosedTail = createReleaseLedgerTailCommitment(
  contract,
  current222ClosedState,
);

const closedComments = [...liveSnapshot.comments, botComment(closeEvent, 7007)];
const closedIssue: GithubIssueSnapshot = { ...issue, state: "closed" };
const closedPredecessorState = validateReleaseLedger(
  contract,
  closedIssue,
  closedComments,
  candidate,
);
const closedPredecessorTail = createReleaseLedgerTailCommitment(
  contract,
  closedPredecessorState,
);
const successorSeed = parseReleaseContract({
  ...contract,
  schemaVersion: 2,
  releaseId: "successor-release-controller-v2-20260826",
  mutableStateAuthority: {
    ...contract.mutableStateAuthority,
    issueNumber: 0,
    url: "https://github.com/farazmunirgohar-vxa/Veroxa/issues/0",
    issueBodySha256: "0".repeat(64),
    genesisCommentId: 0,
    genesisEventSha256: "0".repeat(64),
    durablePrefixAnchor: {
      eventCount: 0,
      finalCommentId: 0,
      finalEventSha256: "0".repeat(64),
      checkpointContinuityStartedAt: contract.createdAt,
    },
    durableCheckpointHighWater: null,
  },
  connectedSystems: {
    ...contract.connectedSystems,
    github: {
      ...contract.connectedSystems.github,
      pullRequestNumber: 224,
      sourceBranch: "fix/successor-release-controller-v2-20260826",
    },
  },
  controllerAuthority: {
    ...contract.controllerAuthority,
    bootstrapOwnerEventsAllowedThroughMerge: false,
  },
  initialization: {
    schemaVersion: 1,
    recordKind: "veroxa_release_initialization",
    state: "seed_pending",
  },
});
const rawInitialize: Omit<TrustedInitializeReleaseRequest, "operationId"> = {
  schemaVersion: 1,
  recordKind: "veroxa_trusted_release_request",
  operation: "initialize_release",
  releaseId: successorSeed.releaseId,
  pullRequestNumber: 224,
  expectedCandidateHead: candidate,
  expectedBaseHead: base,
  expectedLedgerTail: null,
  predecessorLedgerTail: closedPredecessorTail,
  checkpoint: null,
  event: null,
};
const initializeRequest = parseTrustedControllerRequest({
  ...rawInitialize,
  operationId: trustedControllerOperationId(rawInitialize),
}) as TrustedInitializeReleaseRequest;
expectAccept(
  "initialize comment routes to its dynamic predecessor ledger",
  () =>
    assertOwnerCommentRoute({
      request: initializeRequest,
      issueNumber: contract.mutableStateAuthority.issueNumber,
      predecessorContract: contract,
      candidateContract: null,
    }),
);
expectReject("initialize comment bypasses its dynamic predecessor ledger", () =>
  assertOwnerCommentRoute({
    request: initializeRequest,
    issueNumber: 999,
    predecessorContract: contract,
    candidateContract: null,
  }),
);
const current222BlockedInitializeRaw: Omit<
  TrustedInitializeReleaseRequest,
  "operationId"
> = {
  ...rawInitialize,
  predecessorLedgerTail: current222BlockedTail,
};
const current222BlockedInitializeRequest = parseTrustedControllerRequest({
  ...current222BlockedInitializeRaw,
  operationId: trustedControllerOperationId(current222BlockedInitializeRaw),
}) as TrustedInitializeReleaseRequest;
expectReject("current #222 blocker cannot initialize a successor", () =>
  validateTrustedReleaseInitializationRequest(
    current222BlockedInitializeRequest,
    {
      predecessorContract: contract,
      predecessorIssue: issue,
      predecessorComments: current222Comments,
      candidateContract: successorSeed,
      candidatePullRequest: {
        ...premergePull,
        number: 224,
        draft: true,
        headRef: successorSeed.connectedSystems.github.sourceBranch,
      },
    },
  ),
);
const current222ClosedInitializeRaw: Omit<
  TrustedInitializeReleaseRequest,
  "operationId"
> = {
  ...rawInitialize,
  predecessorLedgerTail: current222ClosedTail,
};
const current222ClosedInitializeRequest = parseTrustedControllerRequest({
  ...current222ClosedInitializeRaw,
  operationId: trustedControllerOperationId(current222ClosedInitializeRaw),
}) as TrustedInitializeReleaseRequest;
expectAccept(
  "current #222 terminal close admits successor initialization",
  () =>
    validateTrustedReleaseInitializationRequest(
      current222ClosedInitializeRequest,
      {
        predecessorContract: contract,
        predecessorIssue: current222ClosedIssue,
        predecessorComments: current222ClosedComments,
        candidateContract: successorSeed,
        candidatePullRequest: {
          ...premergePull,
          number: 224,
          draft: true,
          headRef: successorSeed.connectedSystems.github.sourceBranch,
        },
      },
    ),
);
expectAccept("v2 successor initialization against a closed predecessor", () => {
  const plan = validateTrustedReleaseInitializationRequest(initializeRequest, {
    predecessorContract: contract,
    predecessorIssue: closedIssue,
    predecessorComments: closedComments,
    candidateContract: successorSeed,
    candidatePullRequest: {
      ...premergePull,
      number: 224,
      draft: true,
      headRef: successorSeed.connectedSystems.github.sourceBranch,
    },
  });
  if (
    plan.draft.pullRequestNumber !== 224 ||
    plan.initializationKey.length !== 64 ||
    plan.predecessorTailSha256.length !== 64
  ) {
    throw new Error("successor initialization did not bind its exact draft.");
  }
});
expectReject("successor initialization while PR auto-merge is armed", () =>
  validateTrustedReleaseInitializationRequest(initializeRequest, {
    predecessorContract: contract,
    predecessorIssue: closedIssue,
    predecessorComments: closedComments,
    candidateContract: successorSeed,
    candidatePullRequest: {
      ...premergePull,
      number: 224,
      draft: true,
      headRef: successorSeed.connectedSystems.github.sourceBranch,
      restAutoMergeRequestPresent: true,
    },
  }),
);
expectReject("successor initialization while merge queue is enabled", () =>
  validateTrustedReleaseInitializationRequest(initializeRequest, {
    predecessorContract: contract,
    predecessorIssue: closedIssue,
    predecessorComments: closedComments,
    candidateContract: successorSeed,
    candidatePullRequest: {
      ...premergePull,
      number: 224,
      draft: true,
      headRef: successorSeed.connectedSystems.github.sourceBranch,
      isMergeQueueEnabled: true,
    },
  }),
);
const initializationPlan = validateTrustedReleaseInitializationRequest(
  initializeRequest,
  {
    predecessorContract: contract,
    predecessorIssue: closedIssue,
    predecessorComments: closedComments,
    candidateContract: successorSeed,
    candidatePullRequest: {
      ...premergePull,
      number: 224,
      draft: true,
      headRef: successorSeed.connectedSystems.github.sourceBranch,
    },
  },
);
const trustedSuccessorIssueAuthor = {
  login: successorSeed.controllerAuthority.commentAuthorLogin,
  id: successorSeed.controllerAuthority.commentAuthorId,
  type: successorSeed.controllerAuthority.commentAuthorType,
};
const successorInitializationMarker = `<!-- veroxa-successor-release-initialization:v1 ${initializationPlan.initializationKey} -->`;
const successorPredecessorMarker = `<!-- veroxa-successor-predecessor-tail-claim:v1 ${initializationPlan.predecessorTailSha256} -->`;
const trustedMarkerIssue = {
  title: `Release ledger: ${initializeRequest.releaseId}`,
  body: [
    `<!-- ${releaseLedgerMarker} -->`,
    successorInitializationMarker,
    successorPredecessorMarker,
    "",
    "trusted body drift retained for fail-closed readback",
  ].join("\n"),
  user: {
    login: trustedSuccessorIssueAuthor.login,
    id: trustedSuccessorIssueAuthor.id,
    type: trustedSuccessorIssueAuthor.type,
  },
};
if (
  !isTrustedSuccessorLedgerMarkerMatch(
    trustedMarkerIssue,
    initializationPlan.initializationKey,
    trustedSuccessorIssueAuthor,
  )
) {
  throw new Error(
    "trusted successor marker was not retained for reconciliation.",
  );
}
const exactTrustedIssueClassification = classifyTrustedSuccessorLedgerIssue(
  trustedMarkerIssue,
  initializeRequest.releaseId,
  initializationPlan.initializationKey,
  initializationPlan.predecessorTailSha256,
  trustedSuccessorIssueAuthor,
);
if (
  !exactTrustedIssueClassification.initializationMatch ||
  !exactTrustedIssueClassification.predecessorMatch ||
  !exactTrustedIssueClassification.suspicious
) {
  throw new Error("exact successor issue classification drifted.");
}
if (
  !isTrustedSuccessorLedgerPredecessorClaimMatch(
    trustedMarkerIssue,
    initializationPlan.predecessorTailSha256,
    trustedSuccessorIssueAuthor,
  )
) {
  throw new Error(
    "trusted predecessor claim was not retained for reconciliation.",
  );
}
for (const untrustedMarkerIssue of [
  {
    ...trustedMarkerIssue,
    user: { ...trustedMarkerIssue.user, login: "attacker" },
  },
  {
    ...trustedMarkerIssue,
    user: { ...trustedMarkerIssue.user, id: 1 },
  },
  {
    ...trustedMarkerIssue,
    user: { ...trustedMarkerIssue.user, type: "User" },
  },
  {
    ...trustedMarkerIssue,
    pull_request: {
      url: "https://api.github.com/repos/example/example/pulls/1",
    },
  },
]) {
  if (
    isTrustedSuccessorLedgerMarkerMatch(
      untrustedMarkerIssue,
      initializationPlan.initializationKey,
      trustedSuccessorIssueAuthor,
    )
  ) {
    throw new Error(
      "untrusted successor marker reserved the initialization key.",
    );
  }
}
const injectedKey = "f".repeat(64);
const markerInjectedIssue = {
  ...trustedMarkerIssue,
  body:
    trustedMarkerIssue.body +
    `\n- <!-- veroxa-successor-release-initialization:v1 ${injectedKey} -->`,
};
if (
  trustedSuccessorLedgerHeader(
    markerInjectedIssue,
    trustedSuccessorIssueAuthor,
  ) !== null ||
  isTrustedSuccessorLedgerMarkerMatch(
    markerInjectedIssue,
    injectedKey,
    trustedSuccessorIssueAuthor,
  )
) {
  throw new Error(
    "candidate prose injected a second successor reservation key.",
  );
}
for (const malformedHeader of [
  trustedMarkerIssue.body.replace(
    successorInitializationMarker,
    `${successorInitializationMarker}\n${successorInitializationMarker}`,
  ),
  trustedMarkerIssue.body.replace(
    successorPredecessorMarker,
    `misplaced\n${successorPredecessorMarker}`,
  ),
]) {
  if (
    trustedSuccessorLedgerHeader(
      { ...trustedMarkerIssue, body: malformedHeader },
      trustedSuccessorIssueAuthor,
    ) !== null
  ) {
    throw new Error(
      "duplicate or misplaced successor header marker was accepted.",
    );
  }
  const classification = classifyTrustedSuccessorLedgerIssue(
    { ...trustedMarkerIssue, body: malformedHeader },
    initializeRequest.releaseId,
    initializationPlan.initializationKey,
    initializationPlan.predecessorTailSha256,
    trustedSuccessorIssueAuthor,
  );
  if (
    classification.initializationMatch ||
    classification.predecessorMatch ||
    !classification.suspicious
  ) {
    throw new Error(
      "malformed trusted successor claim became invisible to duplicate blocking.",
    );
  }
}
const outsiderClassification = classifyTrustedSuccessorLedgerIssue(
  {
    title: `Release ledger: ${initializeRequest.releaseId}`,
    body: "outsider prose",
    user: { login: "attacker", id: 1, type: "User" },
  },
  initializeRequest.releaseId,
  initializationPlan.initializationKey,
  initializationPlan.predecessorTailSha256,
  trustedSuccessorIssueAuthor,
);
if (outsiderClassification.suspicious) {
  throw new Error("outsider issue was promoted to a trusted successor claim.");
}
for (const poisonedDraft of [
  {
    ...initializationPlan.draft,
    outcome:
      initializationPlan.draft.outcome +
      `\n<!-- veroxa-successor-release-initialization:v1 ${injectedKey} -->`,
  },
  {
    ...initializationPlan.draft,
    acceptanceCriteria: [
      "Status: controller-created mutable state must not live in issue prose.",
      ...initializationPlan.draft.acceptanceCriteria.slice(1),
    ],
  },
]) {
  expectReject("successor draft protocol-text injection", () =>
    parseSuccessorReleaseDraft(poisonedDraft),
  );
}
const predecessorReservation = {
  schemaVersion: 1 as const,
  recordKind: "veroxa_successor_predecessor_reservation" as const,
  predecessorTailSha256: initializationPlan.predecessorTailSha256,
  initializationKey: initializationPlan.initializationKey,
  operationId: initializeRequest.operationId,
  releaseId: initializeRequest.releaseId,
  pullRequestNumber: initializeRequest.pullRequestNumber,
  seedCandidateHead: initializeRequest.expectedCandidateHead,
  seedBaseHead: initializeRequest.expectedBaseHead,
};
const predecessorReservationComment =
  renderSuccessorPredecessorReservationComment(predecessorReservation);
const predecessorReservationSnapshot: GithubIssueCommentSnapshot = {
  id: 8122,
  body: predecessorReservationComment,
  createdAt: "2026-08-26T03:05:00Z",
  updatedAt: "2026-08-26T03:05:00Z",
  authorLogin: contract.controllerAuthority.commentAuthorLogin,
  authorId: contract.controllerAuthority.commentAuthorId,
  authorType: contract.controllerAuthority.commentAuthorType,
};
const closedCommentsWithReservation = [
  ...closedComments,
  predecessorReservationSnapshot,
];
if (
  JSON.stringify(
    parseSuccessorPredecessorReservationComment(predecessorReservationComment),
  ) !== JSON.stringify(predecessorReservation)
) {
  throw new Error("predecessor reservation did not round-trip canonically.");
}
expectReject("edited predecessor reservation", () =>
  parseSuccessorPredecessorReservationComment(
    predecessorReservationComment + "\n",
  ),
);
if (
  !hasExactSuccessorPredecessorReservationPrefix(
    predecessorReservationComment,
  ) ||
  hasExactSuccessorPredecessorReservationPrefix(
    `transition prose mentions veroxa-successor-predecessor-reservation:v1`,
  ) ||
  hasExactSuccessorPredecessorReservationPrefix(
    ` ${predecessorReservationComment}`,
  )
) {
  throw new Error("predecessor reservation prefix matching is not exact.");
}
expectReject("malformed exact predecessor reservation prefix", () =>
  parseSuccessorPredecessorReservationComment(
    `<!-- veroxa-successor-predecessor-reservation:v1 -->\nnot-json`,
  ),
);
if (
  reconcileSuccessorPredecessorReservations([], predecessorReservation) !==
    "vacant" ||
  reconcileSuccessorPredecessorReservations(
    [predecessorReservation],
    predecessorReservation,
  ) !== "reserved"
) {
  throw new Error("same successor reservation did not reconcile idempotently.");
}
for (const competingReservation of [
  {
    ...predecessorReservation,
    seedCandidateHead: replacement,
    initializationKey: "e".repeat(64),
    operationId: "d".repeat(64),
  },
  {
    ...predecessorReservation,
    releaseId: "parallel-successor-v2",
    pullRequestNumber: predecessorReservation.pullRequestNumber + 1,
    initializationKey: "c".repeat(64),
    operationId: "b".repeat(64),
  },
]) {
  expectReject("closed predecessor admits a competing successor", () =>
    reconcileSuccessorPredecessorReservations(
      [predecessorReservation],
      competingReservation,
    ),
  );
}
expectReject("duplicate predecessor reservations", () =>
  reconcileSuccessorPredecessorReservations(
    [predecessorReservation, predecessorReservation],
    predecessorReservation,
  ),
);
const successorIssueBody = renderSuccessorReleaseLedgerBody(
  initializationPlan.draft,
  initializationPlan.initializationKey,
  initializationPlan.predecessorTailSha256,
);
const successorGenesis: ReleaseTransitionEvent = {
  schemaVersion: 1,
  recordKind: "veroxa_release_transition",
  releaseId: successorSeed.releaseId,
  sequence: 0,
  from: null,
  to: "planned",
  status: "WORKING",
  candidateHead: null,
  occurredAt: "2026-08-26T03:10:00Z",
  previousEventSha256: null,
  evidence: [
    {
      kind: "release_contract",
      url: `https://github.com/${successorSeed.mutableStateAuthority.repository}/blob/${candidate}/artifacts/veroxa/docs/release/CURRENT_RELEASE.json`,
      description: "Exact v2 successor draft fixture.",
      digest: null,
    },
    {
      kind: "connected_baseline",
      url: closedIssue.url,
      description: "Exact terminal predecessor fixture.",
      digest: closedPredecessorTail.finalEventSha256,
    },
    {
      kind: "controller_operation",
      url: controllerUrl,
      description: "Pinned successor initialization fixture.",
      digest: initializeRequest.operationId,
    },
  ],
  blocker: null,
};
const successorInitializationRequestSha256 = createHash("sha256")
  .update(stableJson(initializeRequest))
  .digest("hex");
const materializedSuccessorSeed = parseReleaseContract({
  ...successorSeed,
  mutableStateAuthority: {
    ...successorSeed.mutableStateAuthority,
    issueNumber: 8123,
    url: "https://github.com/farazmunirgohar-vxa/Veroxa/issues/8123",
    issueBodySha256: createHash("sha256")
      .update(successorIssueBody, "utf8")
      .digest("hex"),
    genesisCommentId: 8124,
    genesisEventSha256: releaseEventSha256(successorGenesis),
    durablePrefixAnchor: {
      eventCount: 1,
      finalCommentId: 8124,
      finalEventSha256: releaseEventSha256(successorGenesis),
      checkpointContinuityStartedAt: successorGenesis.occurredAt,
    },
  },
  initialization: {
    schemaVersion: 1,
    recordKind: "veroxa_release_initialization",
    state: "seed_pending",
    initializationKey: initializationPlan.initializationKey,
    operationId: initializeRequest.operationId,
    requestSha256: successorInitializationRequestSha256,
    draftSha256: initializationPlan.draftSha256,
    controllerRunId: 9001,
    controllerRunAttempt: 2,
    controllerWorkflowSha: base,
    genesisControllerRunId: 9000,
    genesisControllerRunAttempt: 1,
    genesisControllerWorkflowSha: base,
    predecessorReleaseId: closedPredecessorTail.releaseId,
    predecessorIssueNumber: closedPredecessorTail.issueNumber,
    predecessorTailSha256: initializationPlan.predecessorTailSha256,
    predecessorReservationCommentId: predecessorReservationSnapshot.id,
    predecessorReservationSha256: createHash("sha256")
      .update(predecessorReservationSnapshot.body)
      .digest("hex"),
    seedCandidateHead: candidate,
    seedBaseHead: base,
  },
});
expectReject("initialized successor retains a null high-water", () =>
  parseReleaseContract({
    ...materializedSuccessorSeed,
    initialization: {
      ...materializedSuccessorSeed.initialization!,
      state: "initialized",
    },
  }),
);
expectReject("successor receipt workflow differs from its seed base", () =>
  parseReleaseContract({
    ...materializedSuccessorSeed,
    initialization: {
      ...materializedSuccessorSeed.initialization!,
      controllerWorkflowSha: replacement,
    },
  }),
);
const materializedSuccessorIssue: GithubIssueSnapshot = {
  number: 8123,
  url: "https://github.com/farazmunirgohar-vxa/Veroxa/issues/8123",
  state: "open",
  locked: true,
  body: successorIssueBody,
  authorLogin: materializedSuccessorSeed.controllerAuthority.commentAuthorLogin,
  authorId: materializedSuccessorSeed.controllerAuthority.commentAuthorId,
  authorType: materializedSuccessorSeed.controllerAuthority.commentAuthorType,
};
const materializedSuccessorComments = [botComment(successorGenesis, 8124)];
const materializedSuccessorState = validateReleaseLedger(
  materializedSuccessorSeed,
  materializedSuccessorIssue,
  materializedSuccessorComments,
);
expectRejectMessage(
  "materialized successor rejects an owner-created ledger",
  "a v2 release ledger issue must be created by the pinned controller bot.",
  () =>
    validateReleaseLedger(
      materializedSuccessorSeed,
      {
        ...materializedSuccessorIssue,
        authorLogin: owner,
        authorId: materializedSuccessorSeed.controllerAuthority.dispatcherId,
        authorType: "User",
      },
      materializedSuccessorComments,
    ),
);
expectRejectMessage(
  "materialized successor rejects an owner-authored genesis",
  "release event 0 requires the pinned post-merge controller identity.",
  () =>
    validateReleaseLedger(
      materializedSuccessorSeed,
      materializedSuccessorIssue,
      [ownerComment(successorGenesis, 8124)],
    ),
);
const mutatedSuccessorIssueBody = `${successorIssueBody}\nmutation`;
const reboundSuccessorBodyContract = parseReleaseContract({
  ...materializedSuccessorSeed,
  mutableStateAuthority: {
    ...materializedSuccessorSeed.mutableStateAuthority,
    issueBodySha256: createHash("sha256")
      .update(mutatedSuccessorIssueBody, "utf8")
      .digest("hex"),
  },
});
expectRejectMessage(
  "materialized successor rejects a rebound noncanonical issue body",
  "materialized successor contract does not bind its exact controller-rendered ledger issue.",
  () =>
    validateReleaseLedger(
      reboundSuccessorBodyContract,
      { ...materializedSuccessorIssue, body: mutatedSuccessorIssueBody },
      materializedSuccessorComments,
    ),
);
expectAccept("materialized successor binds its exact closed predecessor", () =>
  validateSuccessorPredecessorLineage(
    materializedSuccessorSeed,
    contract,
    closedIssue,
    closedCommentsWithReservation,
  ),
);
expectAccept("successor operation retains its exact seed base", () =>
  assertExactSuccessorOperationBase(materializedSuccessorSeed, base),
);
expectReject("successor operation rejects a descendant predecessor base", () =>
  assertExactSuccessorOperationBase(materializedSuccessorSeed, replacement),
);
const successorInitializationIntent = parseControllerOperationIntent({
  schemaVersion: 1,
  recordKind: "veroxa_controller_operation_intent",
  operationId: initializeRequest.operationId,
  requestSha256: successorInitializationRequestSha256,
  releaseId: materializedSuccessorSeed.releaseId,
  operation: "initialize_release",
  runId: 9000,
  runAttempt: 1,
  workflowSha: base,
  actorLogin: "farazmunirgohar-vxa",
  actorId: 287048686,
  triggeringActorLogin: "farazmunirgohar-vxa",
  expectedCandidateHead: candidate,
  expectedBaseHead: base,
  expectedLedgerTailSha256: initializationPlan.predecessorTailSha256,
});
const successorFinalizerIntent = parseControllerOperationIntent({
  ...successorInitializationIntent,
  runId: 9001,
  runAttempt: 2,
});
expectAccept("successor receipt binds its canonical initialization intent", () =>
  validateSuccessorInitializationIntent(
    materializedSuccessorSeed,
    closedPredecessorTail,
    successorInitializationIntent,
    successorFinalizerIntent,
  ),
);
expectReject("successor receipt request digest mutation", () =>
  validateSuccessorInitializationIntent(
    parseReleaseContract({
      ...materializedSuccessorSeed,
      initialization: {
        ...materializedSuccessorSeed.initialization!,
        requestSha256: "0".repeat(64),
      },
    }),
    closedPredecessorTail,
    successorInitializationIntent,
    successorFinalizerIntent,
  ),
);
expectReject("successor intent request digest mutation", () =>
  validateSuccessorInitializationIntent(
    materializedSuccessorSeed,
    closedPredecessorTail,
    parseControllerOperationIntent({
      ...successorInitializationIntent,
      requestSha256: "0".repeat(64),
    }),
    successorFinalizerIntent,
  ),
);
expectReject("successor receipt and intent cannot collude on a digest", () =>
  validateSuccessorInitializationIntent(
    parseReleaseContract({
      ...materializedSuccessorSeed,
      initialization: {
        ...materializedSuccessorSeed.initialization!,
        requestSha256: "0".repeat(64),
      },
    }),
    closedPredecessorTail,
    parseControllerOperationIntent({
      ...successorInitializationIntent,
      requestSha256: "0".repeat(64),
    }),
    parseControllerOperationIntent({
      ...successorFinalizerIntent,
      requestSha256: "0".repeat(64),
    }),
  ),
);
expectReject("failed genesis attempt cannot masquerade as finalizer", () =>
  validateSuccessorInitializationIntent(
    materializedSuccessorSeed,
    closedPredecessorTail,
    successorInitializationIntent,
    successorInitializationIntent,
  ),
);
expectReject("finalizer retry identity drift", () =>
  validateSuccessorInitializationIntent(
    materializedSuccessorSeed,
    closedPredecessorTail,
    successorInitializationIntent,
    parseControllerOperationIntent({
      ...successorFinalizerIntent,
      runAttempt: 3,
    }),
  ),
);
expectReject("materialized successor loses predecessor reservation", () =>
  validateSuccessorPredecessorLineage(
    materializedSuccessorSeed,
    contract,
    closedIssue,
    closedComments,
  ),
);
expectReject("materialized successor admits duplicate reservations", () =>
  validateSuccessorPredecessorLineage(
    materializedSuccessorSeed,
    contract,
    closedIssue,
    [
      ...closedCommentsWithReservation,
      { ...predecessorReservationSnapshot, id: 8121 },
    ],
  ),
);
expectReject(
  "materialized successor forges predecessor release identity",
  () => {
    const forged = parseReleaseContract({
      ...materializedSuccessorSeed,
      initialization: {
        ...materializedSuccessorSeed.initialization!,
        predecessorReleaseId: "forged-predecessor-v1",
      },
    });
    return validateSuccessorPredecessorLineage(
      forged,
      contract,
      closedIssue,
      closedCommentsWithReservation,
    );
  },
);
expectReject("materialized successor forges predecessor issue identity", () => {
  const forged = parseReleaseContract({
    ...materializedSuccessorSeed,
    initialization: {
      ...materializedSuccessorSeed.initialization!,
      predecessorIssueNumber: closedPredecessorTail.issueNumber + 1,
    },
  });
  return validateSuccessorPredecessorLineage(
    forged,
    contract,
    closedIssue,
    closedCommentsWithReservation,
  );
});
expectReject("materialized successor names a nonterminal predecessor", () =>
  validateSuccessorPredecessorLineage(
    materializedSuccessorSeed,
    contract,
    issue,
    comments,
  ),
);
if (
  materializedSuccessorState.currentGate !== "planned" ||
  materializedSuccessorState.status !== "WORKING"
) {
  throw new Error("materialized v2 seed did not expose its pinned genesis.");
}
expectReject(
  "materialized seed rebinds its genesis controller operation",
  () => {
    const forgedGenesis: ReleaseTransitionEvent = {
      ...successorGenesis,
      evidence: successorGenesis.evidence.map((item) =>
        item.kind === "controller_operation"
          ? { ...item, digest: "0".repeat(64) }
          : item,
      ),
    };
    const forgedContract = parseReleaseContract({
      ...materializedSuccessorSeed,
      mutableStateAuthority: {
        ...materializedSuccessorSeed.mutableStateAuthority,
        genesisEventSha256: releaseEventSha256(forgedGenesis),
        durablePrefixAnchor: {
          ...materializedSuccessorSeed.mutableStateAuthority
            .durablePrefixAnchor,
          finalEventSha256: releaseEventSha256(forgedGenesis),
        },
      },
    });
    return validateReleaseLedger(forgedContract, materializedSuccessorIssue, [
      botComment(forgedGenesis, 8124),
    ]);
  },
);
const materializedSuccessorTail = createReleaseLedgerTailCommitment(
  materializedSuccessorSeed,
  materializedSuccessorState,
);
const initialBuildDraft: ReleaseTransitionEvent = {
  ...successorGenesis,
  sequence: 1,
  from: "planned",
  to: "built",
  candidateHead: replacement,
  occurredAt: "2026-08-26T03:11:00Z",
  previousEventSha256: releaseEventSha256(successorGenesis),
  evidence: [
    {
      kind: "candidate_head",
      url: `https://github.com/${successorSeed.mutableStateAuthority.repository}/commit/${replacement}`,
      description: "Exact receipt-materialized candidate fixture.",
      digest: null,
    },
    {
      kind: "build_validation",
      url: "https://github.com/farazmunirgohar-vxa/Veroxa/actions/runs/9001",
      description: "First successor build fixture passed.",
      digest: null,
    },
  ],
};
const initialBuildRequest = finalizeRequest({
  schemaVersion: 1,
  recordKind: "veroxa_trusted_release_request",
  operation: "append_event",
  releaseId: materializedSuccessorSeed.releaseId,
  pullRequestNumber: 224,
  expectedCandidateHead: replacement,
  expectedBaseHead: base,
  expectedLedgerTail: materializedSuccessorTail,
  checkpoint: null,
  event: initialBuildDraft,
}) as TrustedAppendRequest;
const materializedSuccessorSnapshot: TrustedControllerSnapshot = {
  contract: materializedSuccessorSeed,
  issue: materializedSuccessorIssue,
  comments: materializedSuccessorComments,
  pullRequest: {
    ...premergePull,
    number: 224,
    draft: true,
    headSha: replacement,
    headRef: materializedSuccessorSeed.connectedSystems.github.sourceBranch,
  },
};
const initialBuiltEvent = materializeTrustedAppendEvent(
  initialBuildRequest,
  controllerUrl,
  initialBuildDraft.occurredAt,
);
expectAccept("materialized seed admits only its first built event", () => {
  validateTrustedAppendRequest(
    initialBuildRequest,
    materializedSuccessorSnapshot,
    initialBuiltEvent,
    initialBuildDraft.occurredAt,
  );
  const state = validateReleaseLedger(
    materializedSuccessorSeed,
    materializedSuccessorIssue,
    [...materializedSuccessorComments, botComment(initialBuiltEvent, 8125)],
    replacement,
  );
  if (state.currentGate !== "built" || state.candidateHead !== replacement) {
    throw new Error(
      "first successor built event did not produce a CI candidate.",
    );
  }
});
const initialBuiltComments = [
  ...materializedSuccessorComments,
  botComment(initialBuiltEvent, 8125),
];
const initialBuiltState = validateReleaseLedger(
  materializedSuccessorSeed,
  materializedSuccessorIssue,
  initialBuiltComments,
  replacement,
);
const initialBuiltTail = createReleaseLedgerTailCommitment(
  materializedSuccessorSeed,
  initialBuiltState,
);
const initializedSuccessor = parseReleaseContract({
  ...materializedSuccessorSeed,
  mutableStateAuthority: {
    ...materializedSuccessorSeed.mutableStateAuthority,
    durablePrefixAnchor: {
      eventCount: initialBuiltState.eventCount,
      finalCommentId: initialBuiltState.lastEventCommentId,
      finalEventSha256: initialBuiltState.lastEventSha256,
      checkpointContinuityStartedAt: successorGenesis.occurredAt,
    },
    durableCheckpointHighWater: {
      runId: 9100,
      runAttempt: 1,
      checkRunId: 9101,
      artifactId: 9102,
      artifactName:
        `veroxa-release-checkpoint-v1-${materializedSuccessorSeed.releaseId}-` +
        `${replacement}-9100-1`,
      artifactDigest: `sha256:${"c".repeat(64)}`,
      workflowHeadSha: replacement,
      releaseCandidateHeadSha: replacement,
      contractSha256: "f".repeat(64),
      eventCount: initialBuiltState.eventCount,
      finalCommentId: initialBuiltState.lastEventCommentId,
      finalEventSha256: initialBuiltState.lastEventSha256,
    },
  },
  initialization: {
    ...materializedSuccessorSeed.initialization!,
    state: "initialized",
  },
});
const initializedSuccessorSnapshot: TrustedControllerSnapshot = {
  contract: initializedSuccessor,
  issue: materializedSuccessorIssue,
  comments: initialBuiltComments,
  pullRequest: {
    ...materializedSuccessorSnapshot.pullRequest,
    headSha: checkpointMaterializationHead,
  },
};
const replacementBlockerDraft: ReleaseTransitionEvent = {
  ...initialBuiltEvent,
  sequence: initialBuiltState.eventCount,
  from: "built",
  to: "built",
  status: "BLOCKED",
  candidateHead: replacement,
  occurredAt: "2026-08-26T03:12:00Z",
  previousEventSha256: initialBuiltState.lastEventSha256,
  evidence: [
    {
      kind: "failure_record",
      url:
        `https://github.com/${successorSeed.mutableStateAuthority.repository}/commit/` +
        checkpointMaterializationHead,
      description:
        "Checkpoint materialization replaced the accepted candidate head.",
      digest: null,
    },
  ],
  blocker: {
    summary:
      "The checkpoint materialization commit replaced the accepted candidate.",
    nextSafeAction:
      "Recover the built gate against the exact replacement PR head.",
  },
};
const replacementBlockerRequest = finalizeRequest({
  schemaVersion: 1,
  recordKind: "veroxa_trusted_release_request",
  operation: "append_event",
  releaseId: initializedSuccessor.releaseId,
  pullRequestNumber: 224,
  expectedCandidateHead: checkpointMaterializationHead,
  expectedBaseHead: base,
  expectedLedgerTail: initialBuiltTail,
  checkpoint: null,
  event: replacementBlockerDraft,
}) as TrustedAppendRequest;
const replacementBlockerEvent = materializeTrustedAppendEvent(
  replacementBlockerRequest,
  controllerUrl,
  replacementBlockerDraft.occurredAt,
);
expectAccept(
  "checkpoint materialization records a pinned-candidate blocker",
  () => {
    validateTrustedAppendRequest(
      replacementBlockerRequest,
      initializedSuccessorSnapshot,
      replacementBlockerEvent,
      replacementBlockerDraft.occurredAt,
    );
  },
);
const unboundReplacementBlockerDraft: ReleaseTransitionEvent = {
  ...replacementBlockerDraft,
  evidence: [
    {
      ...replacementBlockerDraft.evidence[0]!,
      url: materializedSuccessorIssue.url,
    },
  ],
};
const unboundReplacementBlockerRequest = finalizeRequest({
  schemaVersion: 1,
  recordKind: "veroxa_trusted_release_request",
  operation: "append_event",
  releaseId: initializedSuccessor.releaseId,
  pullRequestNumber: 224,
  expectedCandidateHead: checkpointMaterializationHead,
  expectedBaseHead: base,
  expectedLedgerTail: initialBuiltTail,
  checkpoint: null,
  event: unboundReplacementBlockerDraft,
}) as TrustedAppendRequest;
expectReject(
  "replacement blocker must bind the exact intended head",
  () =>
    validateTrustedAppendRequest(
      unboundReplacementBlockerRequest,
      initializedSuccessorSnapshot,
      materializeTrustedAppendEvent(
        unboundReplacementBlockerRequest,
        controllerUrl,
        unboundReplacementBlockerDraft.occurredAt,
      ),
      unboundReplacementBlockerDraft.occurredAt,
    ),
);
expectReject(
  "replacement blocker cannot bind an arbitrary stale candidate",
  () =>
    validateTrustedAppendRequest(
      {
        ...replacementBlockerRequest,
        event: {
          ...replacementBlockerEvent,
          candidateHead: "9".repeat(40),
        },
      },
      initializedSuccessorSnapshot,
      {
        ...replacementBlockerEvent,
        candidateHead: "9".repeat(40),
      },
      replacementBlockerDraft.occurredAt,
    ),
);
const blockedSuccessorComments = [
  ...initialBuiltComments,
  botComment(replacementBlockerEvent, 8126),
];
const blockedSuccessorState = validateReleaseLedger(
  initializedSuccessor,
  materializedSuccessorIssue,
  blockedSuccessorComments,
  replacement,
);
const blockedSuccessorTail = createReleaseLedgerTailCommitment(
  initializedSuccessor,
  blockedSuccessorState,
);
const replacementRecoveryDraft: ReleaseTransitionEvent = {
  ...replacementBlockerEvent,
  sequence: blockedSuccessorState.eventCount,
  from: "built",
  to: "built",
  status: "WORKING",
  candidateHead: checkpointMaterializationHead,
  occurredAt: "2026-08-26T03:13:00Z",
  previousEventSha256: blockedSuccessorState.lastEventSha256,
  evidence: [
    {
      kind: "candidate_head",
      url: `https://github.com/${successorSeed.mutableStateAuthority.repository}/commit/${checkpointMaterializationHead}`,
      description:
        "Exact checkpoint-materialized replacement candidate fixture.",
      digest: null,
    },
    {
      kind: "fix_validation",
      url: "https://github.com/farazmunirgohar-vxa/Veroxa/actions/runs/9103",
      description: "Replacement candidate validation is ready for rerun.",
      digest: null,
    },
  ],
  blocker: null,
};
const replacementRecoveryRequest = finalizeRequest({
  schemaVersion: 1,
  recordKind: "veroxa_trusted_release_request",
  operation: "append_event",
  releaseId: initializedSuccessor.releaseId,
  pullRequestNumber: 224,
  expectedCandidateHead: checkpointMaterializationHead,
  expectedBaseHead: base,
  expectedLedgerTail: blockedSuccessorTail,
  checkpoint: null,
  event: replacementRecoveryDraft,
}) as TrustedAppendRequest;
const replacementRecoveryEvent = materializeTrustedAppendEvent(
  replacementRecoveryRequest,
  controllerUrl,
  replacementRecoveryDraft.occurredAt,
);
expectAccept(
  "checkpoint-materialized successor recovers on its replacement head",
  () => {
    validateTrustedAppendRequest(
      replacementRecoveryRequest,
      {
        ...initializedSuccessorSnapshot,
        comments: blockedSuccessorComments,
      },
      replacementRecoveryEvent,
      replacementRecoveryDraft.occurredAt,
    );
    const recovered = validateReleaseLedger(
      initializedSuccessor,
      materializedSuccessorIssue,
      [...blockedSuccessorComments, botComment(replacementRecoveryEvent, 8127)],
      checkpointMaterializationHead,
    );
    if (
      recovered.currentGate !== "built" ||
      recovered.candidateHead !== checkpointMaterializationHead
    ) {
      throw new Error(
        "checkpoint-materialized successor did not recover onto its replacement head.",
      );
    }
  },
);
expectReject(
  "materialized seed admits a second transition before checkpoint",
  () =>
    validateTrustedAppendRequest(
      {
        ...initialBuildRequest,
        event: {
          ...initialBuiltEvent,
          sequence: 2,
          from: "built",
          to: "reviewed",
        },
      },
      materializedSuccessorSnapshot,
      {
        ...initialBuiltEvent,
        sequence: 2,
        from: "built",
        to: "reviewed",
      },
      initialBuildDraft.occurredAt,
    ),
);
expectReject("successor initialization reuses a materialized seed", () =>
  validateTrustedReleaseInitializationRequest(initializeRequest, {
    predecessorContract: contract,
    predecessorIssue: closedIssue,
    predecessorComments: closedComments,
    candidateContract: materializedSuccessorSeed,
    candidatePullRequest: {
      ...premergePull,
      number: 224,
      draft: true,
      headRef: materializedSuccessorSeed.connectedSystems.github.sourceBranch,
    },
  }),
);
expectReject("successor initialization from a nonterminal predecessor", () =>
  validateTrustedReleaseInitializationRequest(initializeRequest, {
    predecessorContract: contract,
    predecessorIssue: { ...closedIssue, state: "open" },
    predecessorComments: closedComments,
    candidateContract: successorSeed,
    candidatePullRequest: {
      ...premergePull,
      number: 224,
      draft: true,
      headRef: successorSeed.connectedSystems.github.sourceBranch,
    },
  }),
);
expectReject("successor initialization accepts a ready PR", () =>
  validateTrustedReleaseInitializationRequest(initializeRequest, {
    predecessorContract: contract,
    predecessorIssue: closedIssue,
    predecessorComments: closedComments,
    candidateContract: successorSeed,
    candidatePullRequest: {
      ...premergePull,
      number: 224,
      draft: false,
      headRef: successorSeed.connectedSystems.github.sourceBranch,
    },
  }),
);
expectReject("successor initialization accepts a stale PR base", () =>
  validateTrustedReleaseInitializationRequest(initializeRequest, {
    predecessorContract: contract,
    predecessorIssue: closedIssue,
    predecessorComments: closedComments,
    candidateContract: successorSeed,
    candidatePullRequest: {
      ...premergePull,
      number: 224,
      draft: true,
      baseSha: replacement,
      headRef: successorSeed.connectedSystems.github.sourceBranch,
    },
  }),
);
expectReject("merge accepts a seed with null high-water", () =>
  validateTrustedMergeRequest(
    request,
    { ...snapshot, contract: successorSeed },
    checkpoint,
    checks,
    noThreads,
  ),
);

const intentFixture = parseControllerOperationIntent({
  schemaVersion: 1,
  recordKind: "veroxa_controller_operation_intent",
  operationId: databaseRequest.operationId,
  requestSha256: "a".repeat(64),
  releaseId: contract.releaseId,
  operation: "append_event",
  runId: 9000,
  runAttempt: 1,
  workflowSha: "b".repeat(40),
  actorLogin: "farazmunirgohar-vxa",
  actorId: 287048686,
  triggeringActorLogin: "farazmunirgohar-vxa",
  expectedCandidateHead: candidate,
  expectedBaseHead: base,
  expectedLedgerTailSha256: "c".repeat(64),
});
if (intentFixture.operationId !== databaseRequest.operationId) {
  throw new Error("controller intent parser changed its operation identity.");
}
expectReject("forged controller intent actor", () =>
  parseControllerOperationIntent({
    ...intentFixture,
    actorId: 1,
  }),
);
const hostedFixture = {
  schemaVersion: 1,
  recordKind: "veroxa_hosted_check_attestation",
  generatedAt: "2026-08-26T00:03:00Z",
  repository: "farazmunirgohar-vxa/Veroxa",
  workflowName: "Sites Verify",
  workflowPath: ".github/workflows/sites-verify.yml",
  workflowRef:
    "farazmunirgohar-vxa/Veroxa/.github/workflows/sites-verify.yml@refs/pull/223/merge",
  runId: 8100,
  runAttempt: 1,
  eventName: "pull_request",
  pullRequestNumber: 223,
  candidateHead: candidate,
  candidateTree,
  baseCommit: base,
  baseTree: "9".repeat(40),
  integrationCommit: checkout,
  integrationTree: candidateTree,
  integrationParentsVerified: true,
  cleanCheckout: true,
};
parseHostedCheckAttestation(hostedFixture);
expectReject("forged hosted integration tree", () =>
  parseHostedCheckAttestation({
    ...hostedFixture,
    integrationTree: "f".repeat(40),
  }),
);

console.log(
  "PASS: trusted controller accepts planned build, blocked replacement, idempotent append/merge recovery, exact post-merge advancement, and outsider review noise while rejecting stale tails, timestamps, bases, trees, authoritative review blockers, malformed recovery, and incomplete hosted evidence.",
);
