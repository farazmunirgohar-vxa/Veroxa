import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  durableCheckpointArtifactPrefix,
  parseReleaseCheckpointEnvelope,
} from "./release-checkpoint-artifact";
import {
  assertLatestCheckpointRunExtendsFloor,
  assertPinnedCheckRun,
  assertPinnedWorkflowRun,
  durableCheckpointReleaseCandidateHead,
  loadEarlierSuccessfulAttempts,
  loadStableWorkflowRunIdentities,
  loadSuccessfulAttemptsForRun,
  orderUniqueCheckpointRuns,
  resolvePriorReleaseCheckpointPair,
  validateCheckpointArtifactMetadata,
  type CanonicalWorkflowRun,
  type DurableCheckpointPin,
} from "./release-checkpoint-continuity";
import { isSeedPendingRelease, parseReleaseContract } from "./release-controller";
import { stableJson } from "./release-ledger";

const root = resolve(import.meta.dirname, "../..");
const contractBytes = readFileSync(
  resolve(root, "artifacts/veroxa/docs/release/CURRENT_RELEASE.json"),
);
const contract = parseReleaseContract(
  JSON.parse(contractBytes.toString("utf8")),
);
const contractSha256 = createHash("sha256").update(contractBytes).digest("hex");
const repository = contract.mutableStateAuthority.repository;
const apiRoot = process.env.GITHUB_API_URL || "https://api.github.com";
const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
if (!token) throw new Error("GH_TOKEN is required for checkpoint continuity.");
const currentRunId = Number(process.env.GITHUB_RUN_ID);
if (!Number.isInteger(currentRunId) || currentRunId < 1) {
  throw new Error("GITHUB_RUN_ID must be a positive integer.");
}
const currentRunAttempt = Number(process.env.GITHUB_RUN_ATTEMPT);
if (!Number.isInteger(currentRunAttempt) || currentRunAttempt < 1) {
  throw new Error("GITHUB_RUN_ATTEMPT must be a positive integer.");
}
const checkpointOutput = process.env.VEROXA_PRIOR_LEDGER_CHECKPOINT_OUTPUT;
if (!checkpointOutput) {
  throw new Error("VEROXA_PRIOR_LEDGER_CHECKPOINT_OUTPUT is required.");
}

const headers = {
  Accept: "application/vnd.github+json",
  Authorization: `Bearer ${token}`,
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "veroxa-release-checkpoint-v1",
};

const fetchResponse = async (url: string): Promise<Response> => {
  const response = await fetch(url, {
    headers,
    redirect: "follow",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(
      `GitHub checkpoint continuity read failed with HTTP ${response.status}.`,
    );
  }
  return response;
};

const fetchJson = async (url: string): Promise<unknown> =>
  (await fetchResponse(url)).json();

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

type CanonicalJobConclusion = "success" | "skipped";

const canonicalJobConclusion = async (
  run: CanonicalWorkflowRun,
): Promise<CanonicalJobConclusion> => {
  const value = await fetchJson(
    `${apiRoot}/repos/${repository}/actions/runs/${run.id}/attempts/${run.runAttempt}/jobs?per_page=100`,
  );
  if (!isObject(value) || !Array.isArray(value.jobs)) {
    throw new Error("GitHub workflow-job collection is malformed.");
  }
  if (value.jobs.length !== 1) {
    throw new Error(
      `canonical CI run ${run.id} must contain exactly one checks job.`,
    );
  }
  const job = value.jobs[0];
  if (
    !isObject(job) ||
    job.name !== "CI Checks" ||
    job.run_id !== run.id ||
    job.head_sha !== run.headSha ||
    job.status !== "completed" ||
    (job.conclusion !== "success" && job.conclusion !== "skipped")
  ) {
    throw new Error(`canonical CI run ${run.id} has malformed job identity.`);
  }
  return job.conclusion;
};

const highWater = contract.mutableStateAuthority.durableCheckpointHighWater;
if (isSeedPendingRelease(contract)) {
  const githubOutput = process.env.GITHUB_OUTPUT;
  if (githubOutput) {
    writeFileSync(
      githubOutput,
      `release-id=${contract.releaseId}\ncheckpoint-found=false\n`,
      { encoding: "utf8", flag: "a" },
    );
  }
  console.log(
    "PASS: v2 seed deliberately has no prior durable checkpoint before its first accepted CI checkpoint.",
  );
  process.exit(0);
}
if (!highWater) {
  throw new Error(
    "only a v2 seed may omit durableCheckpointHighWater.",
  );
}
const pinnedRunValue = await fetchJson(
  `${apiRoot}/repos/${repository}/actions/runs/${highWater.runId}/attempts/${highWater.runAttempt}`,
);
const pinnedRun = assertPinnedWorkflowRun(
  pinnedRunValue,
  highWater,
  repository,
);
const pinnedCheckValue = await fetchJson(
  `${apiRoot}/repos/${repository}/check-runs/${highWater.checkRunId}`,
);
assertPinnedCheckRun(pinnedCheckValue, highWater);

const cutoff = Date.parse(
  contract.mutableStateAuthority.durablePrefixAnchor
    .checkpointContinuityStartedAt,
);
const successfulRuns: CanonicalWorkflowRun[] = [pinnedRun];
successfulRuns.push(
  ...(await loadEarlierSuccessfulAttempts(
    currentRunId,
    currentRunAttempt,
    (attempt) =>
      `${apiRoot}/repos/${repository}/actions/runs/${currentRunId}/attempts/${attempt}`,
    fetchJson,
  )),
);
const workflowRuns = await loadStableWorkflowRunIdentities((page) =>
  fetchJson(
    `${apiRoot}/repos/${repository}/actions/workflows/ci.yml/runs?per_page=100&page=${page}`,
  ),
);
for (const run of workflowRuns) {
  if (
    run.status !== "completed" ||
    run.id === currentRunId ||
    Date.parse(run.createdAt) < cutoff
  ) {
    continue;
  }
  successfulRuns.push(
    ...(await loadSuccessfulAttemptsForRun(
      run.id,
      run.latestAttempt,
      (attempt) =>
        `${apiRoot}/repos/${repository}/actions/runs/${run.id}/attempts/${attempt}`,
      fetchJson,
    )),
  );
}
const orderedRuns = orderUniqueCheckpointRuns(successfulRuns);

const githubOutput = process.env.GITHUB_OUTPUT;
const writeStepOutput = (name: string, value: string): void => {
  if (!githubOutput) return;
  writeFileSync(githubOutput, `${name}=${value}\n`, {
    encoding: "utf8",
    flag: "a",
  });
};
writeStepOutput("release-id", contract.releaseId);

let priorRun: CanonicalWorkflowRun | undefined;
for (const run of orderedRuns) {
  if (
    run.path !== ".github/workflows/ci.yml" ||
    run.repository !== repository ||
    run.headRepository !== repository
  ) {
    throw new Error(`successful CI run ${run.id} is not canonical.`);
  }
  if ((await canonicalJobConclusion(run)) === "success") {
    priorRun = run;
    break;
  }
}
if (!priorRun) {
  throw new Error(
    "recorded durable checkpoint high-water did not resolve to a successful canonical CI attempt.",
  );
}
assertLatestCheckpointRunExtendsFloor(priorRun, highWater);
if ((await canonicalJobConclusion(pinnedRun)) !== "success") {
  throw new Error(
    "recorded durable checkpoint high-water no longer has a successful canonical CI job.",
  );
}

const resolveCheckpointForRun = async (
  run: CanonicalWorkflowRun,
  pin: DurableCheckpointPin | null,
) => {
  const expectedArtifactName =
    `${durableCheckpointArtifactPrefix}-${contract.releaseId}-` +
    `${run.headSha}-${run.id}-${run.runAttempt}`;
  let artifact: unknown;
  if (pin) {
    artifact = await fetchJson(
      `${apiRoot}/repos/${repository}/actions/artifacts/${pin.artifactId}`,
    );
  } else {
    let artifactsValue: unknown;
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      artifactsValue = await fetchJson(
        `${apiRoot}/repos/${repository}/actions/runs/${run.id}/artifacts?per_page=100&name=${encodeURIComponent(expectedArtifactName)}`,
      );
      if (
        isObject(artifactsValue) &&
        Array.isArray(artifactsValue.artifacts) &&
        artifactsValue.artifacts.length > 0
      ) {
        break;
      }
      if (attempt < 4) {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 2_000));
      }
    }
    if (!isObject(artifactsValue) || !Array.isArray(artifactsValue.artifacts)) {
      throw new Error("GitHub artifact collection is malformed.");
    }
    if (artifactsValue.artifacts.length !== 1) {
      throw new Error(
        "latest successful canonical CI run is missing its unique durable release checkpoint artifact.",
      );
    }
    artifact = artifactsValue.artifacts[0];
  }
  const artifactMetadata = validateCheckpointArtifactMetadata(
    artifact,
    run,
    expectedArtifactName,
    pin,
  );
  const archive = Buffer.from(
    await (
      await fetchResponse(artifactMetadata.archiveDownloadUrl)
    ).arrayBuffer(),
  );
  const archiveDigest = createHash("sha256").update(archive).digest("hex");
  if (`sha256:${archiveDigest}` !== artifactMetadata.digest) {
    throw new Error("durable release checkpoint artifact digest mismatch.");
  }
  const archivePath = `${checkpointOutput}.${run.id}-${run.runAttempt}.zip`;
  writeFileSync(archivePath, archive, { mode: 0o600 });
  let artifactText: string;
  try {
    const entries = execFileSync("unzip", ["-Z1", archivePath], {
      encoding: "utf8",
      maxBuffer: 1_000_000,
    })
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);
    if (
      entries.length !== 1 ||
      entries[0] !== "veroxa-release-checkpoint.json"
    ) {
      throw new Error("durable checkpoint archive contents are not canonical.");
    }
    artifactText = execFileSync(
      "unzip",
      ["-p", archivePath, "veroxa-release-checkpoint.json"],
      { encoding: "utf8", maxBuffer: 1_000_000 },
    );
  } finally {
    unlinkSync(archivePath);
  }

  const checkpoint = parseReleaseCheckpointEnvelope(JSON.parse(artifactText));
  if (
    checkpoint.releaseId !== contract.releaseId ||
    checkpoint.ledgerUrl !== contract.mutableStateAuthority.url ||
    checkpoint.contractPath !==
      "artifacts/veroxa/docs/release/CURRENT_RELEASE.json" ||
    checkpoint.contractSha256 !== (pin ? pin.contractSha256 : contractSha256) ||
    checkpoint.admission.repository !== repository ||
    checkpoint.admission.workflowPath !== run.path ||
    checkpoint.admission.runId !== run.id ||
    checkpoint.admission.runAttempt !== run.runAttempt ||
    checkpoint.admission.eventName !== run.event ||
    checkpoint.admission.workflowHead !== run.headSha ||
    checkpoint.admission.pullRequestNumber !==
      contract.connectedSystems.github.pullRequestNumber ||
    stableJson(checkpoint.review) !== stableJson(contract.review) ||
    stableJson(checkpoint.authorityContract) !==
      stableJson(contract.authorityContract) ||
    stableJson(checkpoint.externalActionLocks) !==
      stableJson(contract.externalActionLocks) ||
    (pin !== null &&
      (checkpoint.ledgerTail.eventCount !== pin.eventCount ||
        checkpoint.ledgerTail.finalCommentId !== pin.finalCommentId ||
        checkpoint.ledgerTail.finalEventSha256 !== pin.finalEventSha256 ||
        checkpoint.ledgerTail.candidateHead !==
          durableCheckpointReleaseCandidateHead(pin)))
  ) {
    throw new Error(
      "durable release checkpoint does not match its successful canonical CI run and release identity.",
    );
  }
  return checkpoint;
};

const latestIsPinned =
  priorRun.id === pinnedRun.id && priorRun.runAttempt === pinnedRun.runAttempt;
const checkpointPair = await resolvePriorReleaseCheckpointPair(
  () => resolveCheckpointForRun(pinnedRun, highWater),
  () => resolveCheckpointForRun(priorRun, null),
  latestIsPinned,
);

writeFileSync(
  checkpointOutput,
  `${JSON.stringify(checkpointPair.continuity, null, 2)}\n`,
  { encoding: "utf8", mode: 0o600 },
);
writeStepOutput("checkpoint-found", "true");
console.log(
  `PASS: loaded durable ledger prefix from successful CI run ${priorRun.id} ` +
    `at event count ${checkpointPair.latest.ledgerTail.eventCount}, comment ` +
    `${checkpointPair.latest.ledgerTail.finalCommentId}; immutable floor ` +
    `${checkpointPair.durableFloor.ledgerTail.eventCount} was also verified.`,
);
