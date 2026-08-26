import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseReleaseContract } from "./release-controller";
import { parseControllerOperationIntent } from "./controller-operation-provenance";
import { postLockedLedgerComment } from "./locked-ledger-comment";
import { parseHostedCheckAttestation } from "./hosted-check-attestation";
import {
  parseTrustedVerificationDispatchResult,
  verificationDispatchInputs,
  verificationRunSelectionInput,
} from "./trusted-verification-dispatch-core";
import { selectExactVerificationRun } from "./verification-run-selection";
import {
  createReleaseLedgerTailCommitment,
  formatReleaseEventComment,
  releaseEventSha256,
  releaseLedgerMarker,
  validateReleaseLedger,
  type GithubIssueCommentSnapshot,
  type GithubIssueSnapshot,
  type ReleaseEvidence,
  type ReleaseTransitionEvent,
} from "./release-ledger";
import {
  classifyTrustedMergeRefState,
  materializeTrustedAppendEvent,
  mergeEventFor,
  parseTrustedControllerRequest,
  trustedAppendAppliedState,
  trustedControllerOperationId,
  trustedMergeRefAction,
  trustedMergeAppliedEvent,
  validateTrustedAppendRequest,
  validateTrustedMergeEventAppend,
  validateTrustedMergeRecovery,
  validateTrustedMergeRequest,
  type TrustedAppendRequest,
  type TrustedCheckRunSnapshot,
  type TrustedControllerRequest,
  type TrustedControllerSnapshot,
  type TrustedMergeRequest,
  type TrustedReviewThreadSnapshot,
} from "./trusted-release-controller-core";

const root = resolve(import.meta.dirname, "../..");
const currentContract = parseReleaseContract(
  JSON.parse(
    readFileSync(
      resolve(root, "artifacts/veroxa/docs/release/CURRENT_RELEASE.json"),
      "utf8",
    ),
  ),
);
const owner = currentContract.mutableStateAuthority.repository.split("/")[0]!;
const candidate = "1".repeat(40);
const replacement = "d".repeat(40);
const base = "2".repeat(40);
const checkout = "3".repeat(40);
const candidateTree = "8".repeat(40);
const controllerUrl =
  "https://github.com/farazmunirgohar-vxa/Veroxa/actions/runs/9000/attempts/1";
const issueBody =
  `<!-- ${releaseLedgerMarker} -->\n` +
  `Release ID: \`${currentContract.releaseId}\``;
const evidence = (kind: string, description: string): ReleaseEvidence => ({
  kind,
  url: currentContract.mutableStateAuthority.url,
  description,
  digest: null,
});
const genesis: ReleaseTransitionEvent = {
  schemaVersion: 1,
  recordKind: "veroxa_release_transition",
  releaseId: currentContract.releaseId,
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
  authorId: currentContract.controllerAuthority.dispatcherId,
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
  authorLogin: currentContract.controllerAuthority.commentAuthorLogin,
  authorId: currentContract.controllerAuthority.commentAuthorId,
  authorType: currentContract.controllerAuthority.commentAuthorType,
});
const comments = [
  ownerComment(genesis, 7000),
  ownerComment(built, 7001),
  ownerComment(reviewed, 7002),
];
const contract = {
  ...currentContract,
  mutableStateAuthority: {
    ...currentContract.mutableStateAuthority,
    genesisCommentId: 7000,
    genesisEventSha256: releaseEventSha256(genesis),
    issueBodySha256: createHash("sha256")
      .update(issueBody, "utf8")
      .digest("hex"),
    durablePrefixAnchor: {
      eventCount: 1,
      finalCommentId: 7000,
      finalEventSha256: releaseEventSha256(genesis),
      checkpointContinuityStartedAt: currentContract.createdAt,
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
};
const premergePull = {
  number: contract.connectedSystems.github.pullRequestNumber,
  state: "open" as const,
  draft: false,
  mergeable: true,
  merged: false,
  mergedAt: null,
  mergeCommitSha: null,
  mergeCommitParents: null,
  mergeCommitTree: null,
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
const tail = createReleaseLedgerTailCommitment(contract, state);

const finalizeRequest = (
  raw: Omit<TrustedControllerRequest, "operationId">,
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
    schemaVersion: 2,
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

const expectReject = (name: string, action: () => unknown): void => {
  let rejected = false;
  try {
    action();
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error(`trusted controller fixture ${name} passed.`);
};
const expectAccept = (name: string, action: () => unknown): void => {
  try {
    action();
  } catch (error) {
    throw new Error(`trusted controller fixture ${name} failed.`, {
      cause: error,
    });
  }
};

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
await expectAsyncReject("locked-ledger post failure still relocks", async () => {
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
});
if (failedPostOperations.join(",") !== "unlock,post,relock,assert-locked") {
  throw new Error("failed post did not relock the ledger exactly.");
}

const ambiguousUnlockOperations: string[] = [];
await expectAsyncReject("locked-ledger recovers an ambiguous unlock", async () => {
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
});
if (
  ambiguousUnlockOperations.join(",") !== "unlock,relock,assert-locked"
) {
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
if (
  unprovenRelockOperations.join(",") !== "unlock,post,relock,assert-locked"
) {
  throw new Error("unproven relock did not execute the required sequence.");
}

expectAccept("exact pre-CAS ref state", () => {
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
    selectExactVerificationRun(
      { workflow_runs: [non223Run] },
      selection,
    ).id !== 9024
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
validateTrustedMergeRecovery(
  request,
  recoverySnapshot,
  checkpoint,
  checks,
  noThreads,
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
