export interface CanonicalWorkflowRun {
  id: number;
  runAttempt: number;
  createdAt: string;
  event: string;
  headSha: string;
  path: string;
  repository: string;
  headRepository: string;
}

export interface CompletedWorkflowRunIdentity {
  id: number;
  latestAttempt: number;
  createdAt: string;
}

export interface DurableCheckpointPin {
  runId: number;
  runAttempt: number;
  checkRunId: number;
  artifactId: number;
  artifactName: string;
  artifactDigest: string;
  headSha: string;
  contractSha256: string;
  eventCount: number;
  finalCommentId: number;
  finalEventSha256: string;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function normalizeCompletedWorkflowRunIdentity(
  value: unknown,
): CompletedWorkflowRunIdentity {
  if (
    !isObject(value) ||
    typeof value.id !== "number" ||
    !Number.isInteger(value.id) ||
    value.id < 1 ||
    typeof value.run_attempt !== "number" ||
    !Number.isInteger(value.run_attempt) ||
    value.run_attempt < 1 ||
    typeof value.created_at !== "string" ||
    Number.isNaN(Date.parse(value.created_at)) ||
    value.status !== "completed"
  ) {
    throw new Error("completed workflow run identity is malformed.");
  }
  return {
    id: value.id,
    latestAttempt: value.run_attempt,
    createdAt: value.created_at,
  };
}

export function normalizeSuccessfulWorkflowRun(
  value: unknown,
): CanonicalWorkflowRun {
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
    typeof headRepository.full_name !== "string"
  ) {
    throw new Error("successful workflow run metadata is malformed.");
  }
  return {
    id: value.id,
    runAttempt: value.run_attempt,
    createdAt: value.created_at,
    event: value.event,
    headSha: value.head_sha,
    path: value.path,
    repository: runRepository.full_name,
    headRepository: headRepository.full_name,
  };
}

export async function loadEarlierSuccessfulAttempts(
  currentRunId: number,
  currentRunAttempt: number,
  runAttemptUrl: (attempt: number) => string,
  fetchJson: (url: string) => Promise<unknown>,
): Promise<CanonicalWorkflowRun[]> {
  return loadSuccessfulAttemptsForRun(
    currentRunId,
    currentRunAttempt - 1,
    runAttemptUrl,
    fetchJson,
  );
}

export async function loadSuccessfulAttemptsForRun(
  runId: number,
  latestAttempt: number,
  runAttemptUrl: (attempt: number) => string,
  fetchJson: (url: string) => Promise<unknown>,
): Promise<CanonicalWorkflowRun[]> {
  if (
    !Number.isInteger(runId) ||
    runId < 1 ||
    !Number.isInteger(latestAttempt) ||
    latestAttempt < 0
  ) {
    throw new Error("workflow run attempt range is malformed.");
  }
  const successful: CanonicalWorkflowRun[] = [];
  for (let attempt = latestAttempt; attempt >= 1; attempt -= 1) {
    const value = await fetchJson(runAttemptUrl(attempt));
    if (!isObject(value)) {
      throw new Error(
        `workflow run ${runId} attempt ${attempt} metadata is malformed.`,
      );
    }
    if (value.id !== runId || value.run_attempt !== attempt) {
      throw new Error(
        `workflow run ${runId} attempt ${attempt} identity drifted.`,
      );
    }
    if (value.status !== "completed") {
      throw new Error(
        `workflow run ${runId} attempt ${attempt} is not terminal.`,
      );
    }
    if (value.conclusion === "success") {
      successful.push(normalizeSuccessfulWorkflowRun(value));
    }
  }
  return successful;
}

export function orderUniqueCheckpointRuns(
  runs: readonly CanonicalWorkflowRun[],
): CanonicalWorkflowRun[] {
  const unique = new Map<string, CanonicalWorkflowRun>();
  for (const run of runs) unique.set(`${run.id}:${run.runAttempt}`, run);
  return [...unique.values()].sort(
    (left, right) => right.id - left.id || right.runAttempt - left.runAttempt,
  );
}

export function assertPinnedWorkflowRun(
  value: unknown,
  pin: DurableCheckpointPin,
  repository: string,
): CanonicalWorkflowRun {
  const run = normalizeSuccessfulWorkflowRun(value);
  if (
    run.id !== pin.runId ||
    run.runAttempt !== pin.runAttempt ||
    run.headSha !== pin.headSha ||
    run.path !== ".github/workflows/ci.yml" ||
    run.repository !== repository ||
    run.headRepository !== repository
  ) {
    throw new Error(
      "recorded durable checkpoint high-water workflow run is missing or has drifted.",
    );
  }
  return run;
}

export function assertPinnedCheckRun(
  value: unknown,
  pin: DurableCheckpointPin,
): void {
  if (!isObject(value)) {
    throw new Error("recorded durable checkpoint check run is malformed.");
  }
  const app = isObject(value.app) ? value.app : {};
  if (
    value.id !== pin.checkRunId ||
    value.name !== "CI Checks" ||
    value.head_sha !== pin.headSha ||
    value.status !== "completed" ||
    value.conclusion !== "success" ||
    app.slug !== "github-actions" ||
    typeof value.details_url !== "string" ||
    !value.details_url.includes(`/actions/runs/${pin.runId}/job/`)
  ) {
    throw new Error(
      "recorded durable checkpoint check-run identity is missing or invalid.",
    );
  }
}

export interface ValidatedArtifactMetadata {
  archiveDownloadUrl: string;
  digest: string;
}

export function validateCheckpointArtifactMetadata(
  value: unknown,
  run: CanonicalWorkflowRun,
  expectedName: string,
  pin: DurableCheckpointPin | null,
): ValidatedArtifactMetadata {
  if (!isObject(value) || !isObject(value.workflow_run)) {
    throw new Error(
      "durable release checkpoint artifact metadata is malformed.",
    );
  }
  if (
    value.name !== expectedName ||
    value.expired !== false ||
    value.workflow_run.id !== run.id ||
    value.workflow_run.head_sha !== run.headSha ||
    typeof value.archive_download_url !== "string" ||
    typeof value.digest !== "string" ||
    !/^sha256:[a-f0-9]{64}$/.test(value.digest) ||
    typeof value.size_in_bytes !== "number" ||
    value.size_in_bytes < 1 ||
    value.size_in_bytes > 1_000_000 ||
    (pin !== null &&
      (value.id !== pin.artifactId || value.digest !== pin.artifactDigest))
  ) {
    throw new Error(
      "durable release checkpoint artifact identity, digest, expiry, or size is invalid.",
    );
  }
  return {
    archiveDownloadUrl: value.archive_download_url,
    digest: value.digest,
  };
}
