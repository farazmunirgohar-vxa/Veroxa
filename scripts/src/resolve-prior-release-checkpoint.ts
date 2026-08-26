import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  durableCheckpointArtifactPrefix,
  parseReleaseCheckpointEnvelope,
} from "./release-checkpoint-artifact";
import { parseReleaseContract } from "./release-controller";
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

interface WorkflowRun {
  id: number;
  runAttempt: number;
  createdAt: string;
  event: string;
  headSha: string;
  path: string;
  repository: string;
  headRepository: string;
  pullRequestNumbers: number[];
}

type CanonicalJobConclusion = "success" | "skipped";

const canonicalJobConclusion = async (
  run: WorkflowRun,
): Promise<CanonicalJobConclusion> => {
  const value = await fetchJson(
    `${apiRoot}/repos/${repository}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`,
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

const normalizeRun = (value: unknown): WorkflowRun => {
  if (!isObject(value)) throw new Error("workflow run must be an object.");
  const runRepository = isObject(value.repository) ? value.repository : {};
  const headRepository = isObject(value.head_repository)
    ? value.head_repository
    : {};
  if (
    typeof value.id !== "number" ||
    typeof value.run_attempt !== "number" ||
    typeof value.created_at !== "string" ||
    typeof value.event !== "string" ||
    typeof value.head_sha !== "string" ||
    typeof value.path !== "string" ||
    value.status !== "completed" ||
    value.conclusion !== "success" ||
    typeof runRepository.full_name !== "string" ||
    typeof headRepository.full_name !== "string" ||
    !Array.isArray(value.pull_requests)
  ) {
    throw new Error("successful workflow run metadata is malformed.");
  }
  const pullRequestNumbers = value.pull_requests.map((entry) => {
    if (!isObject(entry) || typeof entry.number !== "number") {
      throw new Error("workflow run pull-request metadata is malformed.");
    }
    return entry.number;
  });
  return {
    id: value.id,
    runAttempt: value.run_attempt,
    createdAt: value.created_at,
    event: value.event,
    headSha: value.head_sha,
    path: value.path,
    repository: runRepository.full_name,
    headRepository: headRepository.full_name,
    pullRequestNumbers,
  };
};

const cutoff = Date.parse(
  contract.mutableStateAuthority.durablePrefixAnchor
    .checkpointContinuityStartedAt,
);
const successfulRuns: WorkflowRun[] = [];
for (let page = 1; ; page += 1) {
  const value = await fetchJson(
    `${apiRoot}/repos/${repository}/actions/workflows/ci.yml/runs?status=success&per_page=100&page=${page}`,
  );
  if (!isObject(value) || !Array.isArray(value.workflow_runs)) {
    throw new Error("GitHub workflow-run collection is malformed.");
  }
  const pageRuns = value.workflow_runs.map(normalizeRun);
  successfulRuns.push(
    ...pageRuns.filter(
      (run) => run.id !== currentRunId && Date.parse(run.createdAt) >= cutoff,
    ),
  );
  if (
    pageRuns.length < 100 ||
    pageRuns.every((run) => Date.parse(run.createdAt) < cutoff)
  ) {
    break;
  }
}
successfulRuns.sort((left, right) => right.id - left.id);

const githubOutput = process.env.GITHUB_OUTPUT;
const writeStepOutput = (name: string, value: string): void => {
  if (!githubOutput) return;
  writeFileSync(githubOutput, `${name}=${value}\n`, {
    encoding: "utf8",
    flag: "a",
  });
};
writeStepOutput("release-id", contract.releaseId);

let priorRun: WorkflowRun | undefined;
for (const run of successfulRuns) {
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
  writeStepOutput("checkpoint-found", "false");
  console.log(
    `PASS: no prior successful canonical CI run exists after checkpoint continuity start; ` +
      `contract prefix event ${contract.mutableStateAuthority.durablePrefixAnchor.eventCount - 1} is the high-water mark.`,
  );
  process.exit(0);
}
const expectedArtifactName =
  `${durableCheckpointArtifactPrefix}-${contract.releaseId}-` +
  `${priorRun.headSha}-${priorRun.id}-${priorRun.runAttempt}`;
let artifactsValue: unknown;
for (let attempt = 1; attempt <= 4; attempt += 1) {
  artifactsValue = await fetchJson(
    `${apiRoot}/repos/${repository}/actions/runs/${priorRun.id}/artifacts?per_page=100&name=${encodeURIComponent(expectedArtifactName)}`,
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
const artifact = artifactsValue.artifacts[0];
if (!isObject(artifact) || !isObject(artifact.workflow_run)) {
  throw new Error("durable release checkpoint artifact metadata is malformed.");
}
if (
  artifact.name !== expectedArtifactName ||
  artifact.expired !== false ||
  artifact.workflow_run.id !== priorRun.id ||
  artifact.workflow_run.head_sha !== priorRun.headSha ||
  typeof artifact.archive_download_url !== "string" ||
  typeof artifact.digest !== "string" ||
  !/^sha256:[a-f0-9]{64}$/.test(artifact.digest) ||
  typeof artifact.size_in_bytes !== "number" ||
  artifact.size_in_bytes < 1 ||
  artifact.size_in_bytes > 1_000_000
) {
  throw new Error(
    "durable release checkpoint artifact identity, digest, expiry, or size is invalid.",
  );
}

const archive = Buffer.from(
  await (await fetchResponse(artifact.archive_download_url)).arrayBuffer(),
);
const archiveDigest = createHash("sha256").update(archive).digest("hex");
if (`sha256:${archiveDigest}` !== artifact.digest) {
  throw new Error("durable release checkpoint artifact digest mismatch.");
}
const archivePath = `${checkpointOutput}.zip`;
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
  if (entries.length !== 1 || entries[0] !== "veroxa-release-checkpoint.json") {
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
  checkpoint.contractSha256 !== contractSha256 ||
  checkpoint.admission.repository !== repository ||
  checkpoint.admission.workflowPath !== priorRun.path ||
  checkpoint.admission.runId !== priorRun.id ||
  checkpoint.admission.runAttempt !== priorRun.runAttempt ||
  checkpoint.admission.eventName !== priorRun.event ||
  (priorRun.event !== "workflow_dispatch" &&
    checkpoint.admission.workflowHead !== priorRun.headSha) ||
  (priorRun.event === "workflow_dispatch" &&
    checkpoint.git.checkoutCommit !== checkpoint.admission.workflowHead) ||
  checkpoint.admission.pullRequestNumber !==
    contract.connectedSystems.github.pullRequestNumber ||
  (priorRun.event === "pull_request" &&
    !priorRun.pullRequestNumbers.includes(
      contract.connectedSystems.github.pullRequestNumber,
    )) ||
  stableJson(checkpoint.review) !== stableJson(contract.review) ||
  stableJson(checkpoint.authorityContract) !==
    stableJson(contract.authorityContract) ||
  stableJson(checkpoint.externalActionLocks) !==
    stableJson(contract.externalActionLocks)
) {
  throw new Error(
    "durable release checkpoint does not match its successful canonical CI run and release identity.",
  );
}

writeFileSync(
  checkpointOutput,
  `${JSON.stringify(checkpoint.ledgerTail, null, 2)}\n`,
  { encoding: "utf8", mode: 0o600 },
);
writeStepOutput("checkpoint-found", "true");
console.log(
  `PASS: loaded durable ledger prefix from successful CI run ${priorRun.id} ` +
    `at event count ${checkpoint.ledgerTail.eventCount}, comment ${checkpoint.ledgerTail.finalCommentId}.`,
);
