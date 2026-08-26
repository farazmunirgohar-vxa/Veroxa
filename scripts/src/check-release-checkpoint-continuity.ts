import {
  assertPinnedCheckRun,
  assertPinnedWorkflowRun,
  loadEarlierSuccessfulAttempts,
  loadSuccessfulAttemptsForRun,
  normalizeCompletedWorkflowRunIdentity,
  normalizeSuccessfulWorkflowRun,
  orderUniqueCheckpointRuns,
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
  "PASS: every completed run is expanded across attempts without mutable PR association, including success followed by failed rerun; recorded run/check/artifact deletion, expiry, identity drift, and digest mismatch fail closed; suffix replacement ordering is deterministic.",
);
