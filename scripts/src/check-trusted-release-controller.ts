import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseReleaseContract } from "./release-controller";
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
  mergeEventFor,
  parseTrustedControllerRequest,
  validateTrustedAppendRequest,
  validateTrustedMergeRequest,
  type TrustedCheckRunSnapshot,
  type TrustedControllerSnapshot,
  type TrustedMergeRequest,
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
const base = "2".repeat(40);
const checkout = "3".repeat(40);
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
const rawComment = (
  event: ReleaseTransitionEvent,
  id: number,
): GithubIssueCommentSnapshot => ({
  id,
  body: formatReleaseEventComment(event),
  createdAt: event.occurredAt,
  updatedAt: event.occurredAt,
  authorLogin: owner,
});
const comments = [
  rawComment(genesis, 7000),
  rawComment(built, 7001),
  rawComment(reviewed, 7002),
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
const state = validateReleaseLedger(contract, issue, comments, candidate);
const tail = createReleaseLedgerTailCommitment(contract, state);
const rawRequest = {
  schemaVersion: 1,
  recordKind: "veroxa_trusted_release_request",
  operation: "merge",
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
const request = parseTrustedControllerRequest(
  rawRequest,
) as TrustedMergeRequest;
const snapshot: TrustedControllerSnapshot = {
  contract,
  issue,
  comments,
  pullRequest: {
    number: request.pullRequestNumber,
    state: "open",
    draft: false,
    mergeable: true,
    headSha: candidate,
    headRef: contract.connectedSystems.github.sourceBranch,
    headRepository: contract.mutableStateAuthority.repository,
    baseSha: base,
    baseRef: contract.connectedSystems.github.branch,
    baseRepository: contract.mutableStateAuthority.repository,
  },
};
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
    candidateTree: "8".repeat(40),
    baseCommit: base,
    baseTree: "9".repeat(40),
    checkoutCommit: checkout,
    checkoutTree: "8".repeat(40),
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
].map(([id, name]) => ({
  id: id as number,
  name: name as string,
  headSha: candidate,
  status: "completed",
  conclusion: "success",
  appSlug: "github-actions",
  detailsUrl:
    `https://github.com/${contract.mutableStateAuthority.repository}/actions/runs/` +
    `${id === request.checkpoint.checkRunId ? request.checkpoint.runId : id}/job/${id}`,
  workflowPath:
    name === "CI Checks"
      ? ".github/workflows/ci.yml"
      : name === "Sites Verify"
        ? ".github/workflows/sites-verify.yml"
        : name === "Supabase Verify"
          ? ".github/workflows/supabase-verify.yml"
          : ".github/workflows/veroxa-verify.yml",
  runId:
    id === request.checkpoint.checkRunId
      ? request.checkpoint.runId
      : (id as number),
  runAttempt: 1,
  pullRequestNumber: request.pullRequestNumber,
  pullRequestBaseSha: base,
}));

validateTrustedMergeRequest(request, snapshot, checkpoint, checks, 0);

const expectReject = (name: string, action: () => unknown): void => {
  let rejected = false;
  try {
    action();
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error(`trusted controller fixture ${name} passed.`);
};

const blocker: ReleaseTransitionEvent = {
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
expectReject("post-green blocker", () =>
  validateTrustedMergeRequest(
    request,
    { ...snapshot, comments: [...comments, rawComment(blocker, 7003)] },
    checkpoint,
    checks,
    0,
  ),
);
expectReject("edited tail", () =>
  validateTrustedMergeRequest(
    request,
    {
      ...snapshot,
      comments: [
        comments[0]!,
        comments[1]!,
        { ...comments[2]!, updatedAt: "2026-08-26T00:04:00Z" },
      ],
    },
    checkpoint,
    checks,
    0,
  ),
);
expectReject("deleted tail", () =>
  validateTrustedMergeRequest(
    request,
    { ...snapshot, comments: comments.slice(0, 2) },
    checkpoint,
    checks,
    0,
  ),
);
expectReject("unlocked issue", () =>
  validateTrustedMergeRequest(
    request,
    { ...snapshot, issue: { ...issue, locked: false } },
    checkpoint,
    checks,
    0,
  ),
);
expectReject("closed issue", () =>
  validateTrustedMergeRequest(
    request,
    { ...snapshot, issue: { ...issue, state: "closed" } },
    checkpoint,
    checks,
    0,
  ),
);
expectReject("mutated issue body", () =>
  validateTrustedMergeRequest(
    request,
    { ...snapshot, issue: { ...issue, body: `${issue.body}\nmutation` } },
    checkpoint,
    checks,
    0,
  ),
);
expectReject("stale live base", () =>
  validateTrustedMergeRequest(
    request,
    {
      ...snapshot,
      pullRequest: { ...snapshot.pullRequest, baseSha: "f".repeat(40) },
    },
    checkpoint,
    checks,
    0,
  ),
);
expectReject("stale checkpoint base", () =>
  validateTrustedMergeRequest(
    request,
    snapshot,
    {
      ...checkpoint,
      admission: { ...checkpoint.admission, baseCommit: "f".repeat(40) },
    },
    checks,
    0,
  ),
);
expectReject("stale hosted-check base", () =>
  validateTrustedMergeRequest(
    request,
    snapshot,
    checkpoint,
    checks.map((check, index) =>
      index === 1 ? { ...check, pullRequestBaseSha: "f".repeat(40) } : check,
    ),
    0,
  ),
);
expectReject("unresolved review thread", () =>
  validateTrustedMergeRequest(request, snapshot, checkpoint, checks, 1),
);
expectReject("missing exact hosted check", () =>
  validateTrustedMergeRequest(
    request,
    snapshot,
    checkpoint,
    checks.slice(0, 3),
    0,
  ),
);

const appendEvent: ReleaseTransitionEvent = blocker;
const appendRequest = parseTrustedControllerRequest({
  ...rawRequest,
  operation: "append_event",
  checkpoint: null,
  event: appendEvent,
});
if (appendRequest.operation !== "append_event") {
  throw new Error("trusted append request parsed as the wrong operation.");
}
validateTrustedAppendRequest(appendRequest, snapshot);
expectReject("append with stale predecessor", () =>
  validateTrustedAppendRequest(
    {
      ...appendRequest,
      event: { ...appendRequest.event, previousEventSha256: "f".repeat(64) },
    },
    snapshot,
  ),
);

const mergeEvent = mergeEventFor(
  request,
  "e".repeat(40),
  "2026-08-26T00:04:00Z",
);
if (
  mergeEvent.sequence !== tail.eventCount ||
  mergeEvent.previousEventSha256 !== tail.finalEventSha256
) {
  throw new Error(
    "trusted merge event did not extend the exact reviewed tail.",
  );
}

console.log(
  "PASS: trusted main-only controller rejects post-green blockers, edited/deleted tails, unlock/close/body mutation, stale base, unresolved review, and missing checks before exact-head merge.",
);
