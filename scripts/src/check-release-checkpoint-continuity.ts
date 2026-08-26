import {
  assertPinnedCheckRun,
  assertPinnedWorkflowRun,
  assertLatestCheckpointRunExtendsFloor,
  createPriorReleaseCheckpointContinuity,
  durableCheckpointReleaseCandidateHead,
  durableCheckpointWorkflowHead,
  loadEarlierSuccessfulAttempts,
  loadStableWorkflowRunIdentities,
  loadSuccessfulAttemptsForRun,
  normalizeCompletedWorkflowRunIdentity,
  normalizeSuccessfulWorkflowRun,
  normalizeWorkflowRunListIdentity,
  orderUniqueCheckpointRuns,
  parsePriorReleaseCheckpointContinuity,
  resolvePriorReleaseCheckpointPair,
  validateCheckpointArtifactMetadata,
  type DurableCheckpointPin,
} from "./release-checkpoint-continuity";

const repository = "farazmunirgohar-vxa/Veroxa";
const head = "a".repeat(40);
const pin: DurableCheckpointPin = {
  runId: 90,
  runAttempt: 1,
  checkRunId: 190,
  artifactId: 290,
  artifactName: `veroxa-release-checkpoint-v1-release-controller-v1-20260826-${head}-90-1`,
  artifactDigest: `sha256:${"b".repeat(64)}`,
  headSha: head,
  contractSha256: "c".repeat(64),
  eventCount: 10,
  finalCommentId: 390,
  finalEventSha256: "d".repeat(64),
};

const rawRun = (
  id: number,
  attempt: number,
  conclusion = "success",
): Record<string, unknown> => ({
  id,
  run_attempt: attempt,
  created_at: `2026-08-26T00:${String(id % 60).padStart(2, "0")}:00Z`,
  event: "pull_request",
  head_sha: head,
  path: ".github/workflows/ci.yml",
  status: "completed",
  conclusion,
  repository: { full_name: repository },
  head_repository: { full_name: repository },
  pull_requests: [{ number: 223 }],
});

const expectReject = async (
  name: string,
  action: () => unknown | Promise<unknown>,
): Promise<void> => {
  let rejected = false;
  try {
    await action();
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error(`continuity fixture ${name} was accepted.`);
};

const earlierRequests: string[] = [];
const earlier = await loadEarlierSuccessfulAttempts(
  100,
  2,
  (attempt) => `attempt/${attempt}`,
  async (url) => {
    earlierRequests.push(url);
    return rawRun(100, 1);
  },
);
if (
  earlierRequests.join(",") !== "attempt/1" ||
  earlier.length !== 1 ||
  earlier[0]?.id !== 100 ||
  earlier[0]?.runAttempt !== 1
) {
  throw new Error("attempt-2 continuity did not require successful attempt 1.");
}

const crossRunRequests: string[] = [];
const crossRun = await loadSuccessfulAttemptsForRun(
  110,
  2,
  (attempt) => `run-110/attempt/${attempt}`,
  async (url) => {
    crossRunRequests.push(url);
    return url.endsWith("/2")
      ? rawRun(110, 2, "failure")
      : rawRun(110, 1, "success");
  },
);
if (
  crossRunRequests.join(",") !== "run-110/attempt/2,run-110/attempt/1" ||
  crossRun.length !== 1 ||
  crossRun[0]?.id !== 110 ||
  crossRun[0]?.runAttempt !== 1
) {
  throw new Error(
    "a successful earlier attempt was lost after a later failed rerun.",
  );
}
const completedIdentity = normalizeCompletedWorkflowRunIdentity(
  rawRun(110, 2, "failure"),
);
if (completedIdentity.id !== 110 || completedIdentity.latestAttempt !== 2) {
  throw new Error("completed-run attempt high-water was not preserved.");
}
const runningIdentity = normalizeWorkflowRunListIdentity({
  ...rawRun(112, 1),
  status: "in_progress",
  conclusion: null,
});
if (runningIdentity.status !== "in_progress") {
  throw new Error("unfiltered workflow-run identity lost local status.");
}
await expectReject("nonterminal completed-run coercion", () =>
  normalizeCompletedWorkflowRunIdentity({
    ...rawRun(112, 1),
    status: "in_progress",
    conclusion: null,
  }),
);

const thousandAndOneRuns = Array.from({ length: 1_001 }, (_, index) => ({
  ...rawRun(10_000 + index, 1),
  status: index === 1_000 ? "in_progress" : "completed",
  conclusion: index === 1_000 ? null : "success",
}));
let largeFenceCalls = 0;
const largeFence = await loadStableWorkflowRunIdentities(async (page) => {
  largeFenceCalls += 1;
  return {
    total_count: thousandAndOneRuns.length,
    workflow_runs: thousandAndOneRuns.slice((page - 1) * 100, page * 100),
  };
});
if (
  largeFence.length !== 1_001 ||
  largeFenceCalls !== 22 ||
  largeFence.at(-1)?.status !== "in_progress"
) {
  throw new Error(
    "unfiltered workflow-run pagination did not preserve more than 1,000 identities across a stable two-pass fence.",
  );
}
await expectReject("advertised workflow-run collection truncated at 1,000", () =>
  loadStableWorkflowRunIdentities(
    async (page) => ({
      total_count: 1_001,
      workflow_runs: thousandAndOneRuns.slice((page - 1) * 100, page * 100),
    }),
    100,
    10,
  ),
);
await expectReject("duplicate workflow run across pages", () =>
  loadStableWorkflowRunIdentities(async () => ({
    total_count: 2,
    workflow_runs: [rawRun(120, 1), rawRun(120, 1)],
  })),
);
let driftFencePass = 0;
await expectReject("workflow-run collection drifts between stable reads", () =>
  loadStableWorkflowRunIdentities(
    async () => {
      driftFencePass += 1;
      return {
        total_count: 1,
        workflow_runs: [rawRun(130 + driftFencePass, 1)],
      };
    },
    100,
    2,
  ),
);
const associationFreeRun = rawRun(111, 1);
delete associationFreeRun.pull_requests;
if (normalizeSuccessfulWorkflowRun(associationFreeRun).id !== 111) {
  throw new Error(
    "immutable run identity incorrectly depended on mutable PR association metadata.",
  );
}

const ordered = orderUniqueCheckpointRuns([
  normalizeSuccessfulWorkflowRun(rawRun(90, 1)),
  normalizeSuccessfulWorkflowRun(rawRun(100, 1)),
  normalizeSuccessfulWorkflowRun(rawRun(100, 2)),
  normalizeSuccessfulWorkflowRun(rawRun(100, 1)),
]);
if (
  ordered.map((run) => `${run.id}:${run.runAttempt}`).join(",") !==
  "100:2,100:1,90:1"
) {
  throw new Error(
    "checkpoint attempts are not ordered by exact run and attempt high-water.",
  );
}

const pinnedRun = assertPinnedWorkflowRun(rawRun(90, 1), pin, repository);
const laterCheckpointRun = normalizeSuccessfulWorkflowRun(rawRun(100, 1));
assertLatestCheckpointRunExtendsFloor(laterCheckpointRun, pin);
await expectReject("latest checkpoint regresses behind floor", () =>
  assertLatestCheckpointRunExtendsFloor(
    normalizeSuccessfulWorkflowRun(rawRun(80, 1)),
    pin,
  ),
);
const splitPin: DurableCheckpointPin = {
  ...pin,
  workflowHeadSha: head,
  releaseCandidateHeadSha: "e".repeat(40),
};
delete (splitPin as { headSha?: string }).headSha;
if (
  assertPinnedWorkflowRun(rawRun(90, 1), splitPin, repository).headSha !==
    head ||
  durableCheckpointWorkflowHead(splitPin) !== head ||
  durableCheckpointReleaseCandidateHead(splitPin) !== "e".repeat(40)
) {
  throw new Error(
    "split checkpoint pin conflated workflow and release-candidate heads.",
  );
}
assertPinnedCheckRun(
  {
    id: pin.checkRunId,
    name: "CI Checks",
    head_sha: pin.headSha,
    status: "completed",
    conclusion: "success",
    details_url: `https://github.com/${repository}/actions/runs/${pin.runId}/job/999`,
    app: { slug: "github-actions" },
  },
  pin,
);
const validArtifact = {
  id: pin.artifactId,
  name: pin.artifactName,
  expired: false,
  digest: pin.artifactDigest,
  size_in_bytes: 1558,
  archive_download_url: "https://api.github.com/checkpoint.zip",
  workflow_run: { id: pin.runId, head_sha: pin.headSha },
};
validateCheckpointArtifactMetadata(
  validArtifact,
  pinnedRun,
  pin.artifactName,
  pin,
);

const durableFloorTail = {
  schemaVersion: 1 as const,
  recordKind: "veroxa_release_ledger_tail" as const,
  releaseId: "release-controller-v1-20260826",
  issueNumber: 222,
  eventCount: pin.eventCount,
  finalCommentId: pin.finalCommentId,
  finalEventSha256: pin.finalEventSha256,
  candidateHead: head,
  mergeCommit: null,
  currentGate: "reviewed" as const,
  status: "WORKING" as const,
};
const laterTail = {
  ...durableFloorTail,
  eventCount: durableFloorTail.eventCount + 2,
  finalCommentId: durableFloorTail.finalCommentId + 2,
  finalEventSha256: "f".repeat(64),
};
const floorLoader = (artifactValue: unknown, downloadedDigest: string) =>
  async () => {
    const metadata = validateCheckpointArtifactMetadata(
      artifactValue,
      pinnedRun,
      pin.artifactName,
      pin,
    );
    if (downloadedDigest !== metadata.digest) {
      throw new Error("durable release checkpoint artifact digest mismatch.");
    }
    return { ledgerTail: durableFloorTail };
  };
const latestLoader = async () => ({ ledgerTail: laterTail });

await expectReject("pinned A artifact deleted before later B", () =>
  resolvePriorReleaseCheckpointPair(
    floorLoader(undefined, pin.artifactDigest),
    latestLoader,
    false,
  ),
);
await expectReject("pinned A artifact expired before later B", () =>
  resolvePriorReleaseCheckpointPair(
    floorLoader({ ...validArtifact, expired: true }, pin.artifactDigest),
    latestLoader,
    false,
  ),
);
await expectReject("pinned A metadata digest drift before later B", () =>
  resolvePriorReleaseCheckpointPair(
    floorLoader(
      { ...validArtifact, digest: `sha256:${"e".repeat(64)}` },
      pin.artifactDigest,
    ),
    latestLoader,
    false,
  ),
);
await expectReject("pinned A archive digest drift before later B", () =>
  resolvePriorReleaseCheckpointPair(
    floorLoader(validArtifact, `sha256:${"e".repeat(64)}`),
    latestLoader,
    false,
  ),
);
await expectReject("later B checkpoint regresses behind pinned A", () =>
  resolvePriorReleaseCheckpointPair(
    floorLoader(validArtifact, pin.artifactDigest),
    async () => ({
      ledgerTail: {
        ...durableFloorTail,
        eventCount: durableFloorTail.eventCount - 1,
        finalCommentId: durableFloorTail.finalCommentId - 1,
        finalEventSha256: "e".repeat(64),
      },
    }),
    false,
  ),
);
await expectReject("later B conflicts at pinned A event count", () =>
  resolvePriorReleaseCheckpointPair(
    floorLoader(validArtifact, pin.artifactDigest),
    async () => ({
      ledgerTail: {
        ...durableFloorTail,
        finalEventSha256: "e".repeat(64),
      },
    }),
    false,
  ),
);
const resolvedExtension = await resolvePriorReleaseCheckpointPair(
  floorLoader(validArtifact, pin.artifactDigest),
  latestLoader,
  false,
);
if (
  resolvedExtension.continuity.durableFloor.eventCount !== pin.eventCount ||
  resolvedExtension.continuity.latest.eventCount !== laterTail.eventCount ||
  parsePriorReleaseCheckpointContinuity(resolvedExtension.continuity).latest
    .finalEventSha256 !== laterTail.finalEventSha256 ||
  createPriorReleaseCheckpointContinuity(durableFloorTail, durableFloorTail)
    .latest.finalEventSha256 !== durableFloorTail.finalEventSha256
) {
  throw new Error(
    "valid later checkpoint extension did not retain its immutable durable floor.",
  );
}

await expectReject("deleted entire recorded run", () =>
  assertPinnedWorkflowRun(undefined, pin, repository),
);
await expectReject("deleted recorded check run", () =>
  assertPinnedCheckRun(undefined, pin),
);
await expectReject("deleted artifact", () =>
  validateCheckpointArtifactMetadata(
    undefined,
    pinnedRun,
    pin.artifactName,
    pin,
  ),
);
await expectReject("expired artifact", () =>
  validateCheckpointArtifactMetadata(
    { ...validArtifact, expired: true },
    pinnedRun,
    pin.artifactName,
    pin,
  ),
);
await expectReject("artifact metadata digest mismatch", () =>
  validateCheckpointArtifactMetadata(
    { ...validArtifact, digest: `sha256:${"e".repeat(64)}` },
    pinnedRun,
    pin.artifactName,
    pin,
  ),
);
await expectReject("attempt identity drift", () =>
  loadEarlierSuccessfulAttempts(
    100,
    2,
    (attempt) => `attempt/${attempt}`,
    async () => rawRun(100, 2),
  ),
);

console.log(
  "PASS: unfiltered stable workflow-run pagination covers more than 1,000 identities and rejects caps, duplicates, or drift; every completed run is expanded across attempts without mutable PR association; pinned artifact deletion, expiry, digest drift, latest-tail regression, and equal-count replacement fail closed before a valid extension is admitted.",
);
