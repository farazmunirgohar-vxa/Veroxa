import {
  parseReleaseLedgerTailCommitment,
  type ReleaseLedgerTailCommitment,
} from "./release-ledger";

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

export interface WorkflowRunListIdentity extends CompletedWorkflowRunIdentity {
  status: string;
}

interface DurableCheckpointPinBase {
  runId: number;
  runAttempt: number;
  checkRunId: number;
  artifactId: number;
  artifactName: string;
  artifactDigest: string;
  contractSha256: string;
  eventCount: number;
  finalCommentId: number;
  finalEventSha256: string;
}

export type DurableCheckpointPin = DurableCheckpointPinBase &
  (
    | { headSha: string }
    | { workflowHeadSha: string; releaseCandidateHeadSha: string }
  );

export interface PriorReleaseCheckpointContinuity {
  schemaVersion: 1;
  recordKind: "veroxa_prior_release_checkpoint_continuity";
  durableFloor: ReleaseLedgerTailCommitment;
  latest: ReleaseLedgerTailCommitment;
}

export interface ResolvedCheckpointWithTail {
  ledgerTail: ReleaseLedgerTailCommitment;
}

export const durableCheckpointWorkflowHead = (
  pin: DurableCheckpointPin,
): string => ("workflowHeadSha" in pin ? pin.workflowHeadSha : pin.headSha);

export const durableCheckpointReleaseCandidateHead = (
  pin: DurableCheckpointPin,
): string =>
  "releaseCandidateHeadSha" in pin
    ? pin.releaseCandidateHeadSha
    : pin.headSha;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const exactKeys = (
  value: Record<string, unknown>,
  expected: readonly string[],
  path: string,
): void => {
  const allowed = new Set(expected);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new Error(`${path}.${key} is not supported.`);
  }
  for (const key of expected) {
    if (!(key in value)) throw new Error(`${path}.${key} is required.`);
  }
};

export function createPriorReleaseCheckpointContinuity(
  durableFloorValue: unknown,
  latestValue: unknown,
): PriorReleaseCheckpointContinuity {
  const durableFloor = parseReleaseLedgerTailCommitment(durableFloorValue);
  const latest = parseReleaseLedgerTailCommitment(latestValue);
  if (
    latest.releaseId !== durableFloor.releaseId ||
    latest.issueNumber !== durableFloor.issueNumber ||
    latest.eventCount < durableFloor.eventCount ||
    (latest.eventCount === durableFloor.eventCount &&
      JSON.stringify(latest) !== JSON.stringify(durableFloor))
  ) {
    throw new Error(
      "latest durable checkpoint does not extend its immutable high-water floor.",
    );
  }
  return {
    schemaVersion: 1,
    recordKind: "veroxa_prior_release_checkpoint_continuity",
    durableFloor,
    latest,
  };
}

export function parsePriorReleaseCheckpointContinuity(
  value: unknown,
): PriorReleaseCheckpointContinuity {
  if (!isObject(value)) {
    throw new Error("prior release checkpoint continuity must be an object.");
  }
  exactKeys(
    value,
    ["schemaVersion", "recordKind", "durableFloor", "latest"],
    "priorCheckpointContinuity",
  );
  if (
    value.schemaVersion !== 1 ||
    value.recordKind !== "veroxa_prior_release_checkpoint_continuity"
  ) {
    throw new Error("prior release checkpoint continuity identity is invalid.");
  }
  return createPriorReleaseCheckpointContinuity(
    value.durableFloor,
    value.latest,
  );
}

export async function resolvePriorReleaseCheckpointPair<
  T extends ResolvedCheckpointWithTail,
>(
  loadDurableFloor: () => Promise<T>,
  loadLatest: () => Promise<T>,
  latestIsDurableFloor: boolean,
): Promise<{
  durableFloor: T;
  latest: T;
  continuity: PriorReleaseCheckpointContinuity;
}> {
  const durableFloor = await loadDurableFloor();
  const latest = latestIsDurableFloor ? durableFloor : await loadLatest();
  return {
    durableFloor,
    latest,
    continuity: createPriorReleaseCheckpointContinuity(
      durableFloor.ledgerTail,
      latest.ledgerTail,
    ),
  };
}

export function normalizeCompletedWorkflowRunIdentity(
  value: unknown,
): CompletedWorkflowRunIdentity {
  const run = normalizeWorkflowRunListIdentity(value);
  if (run.status !== "completed") {
    throw new Error("completed workflow run identity is malformed.");
  }
  return {
    id: run.id,
    latestAttempt: run.latestAttempt,
    createdAt: run.createdAt,
  };
}

export function normalizeWorkflowRunListIdentity(
  value: unknown,
): WorkflowRunListIdentity {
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
    typeof value.status !== "string" ||
    value.status.length < 1
  ) {
    throw new Error("workflow run list identity is malformed.");
  }
  return {
    id: value.id,
    latestAttempt: value.run_attempt,
    createdAt: value.created_at,
    status: value.status,
  };
}

export async function loadStableWorkflowRunIdentities(
  loadPage: (page: number) => Promise<unknown>,
  pageSize = 100,
  maxPages = 1_000,
): Promise<WorkflowRunListIdentity[]> {
  if (
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    !Number.isInteger(maxPages) ||
    maxPages < 1
  ) {
    throw new Error("predecessor CI pagination bounds are malformed.");
  }
  const readOnce = async (): Promise<{
    totalCount: number;
    runs: WorkflowRunListIdentity[];
  }> => {
    const runs: WorkflowRunListIdentity[] = [];
    const seen = new Set<number>();
    let totalCount: number | null = null;
    for (let page = 1; page <= maxPages; page += 1) {
      const value = await loadPage(page);
      if (
        !isObject(value) ||
        !Array.isArray(value.workflow_runs) ||
        typeof value.total_count !== "number" ||
        !Number.isInteger(value.total_count) ||
        value.total_count < 0 ||
        value.workflow_runs.length > pageSize
      ) {
        throw new Error("predecessor CI workflow-run collection is malformed.");
      }
      if (totalCount === null) totalCount = value.total_count;
      if (value.total_count !== totalCount) {
        throw new Error(
          "predecessor CI workflow-run count changed during pagination.",
        );
      }
      const pageRuns = value.workflow_runs.map(normalizeWorkflowRunListIdentity);
      for (const run of pageRuns) {
        if (seen.has(run.id)) {
          throw new Error(
            "predecessor CI pagination returned a duplicate workflow run.",
          );
        }
        seen.add(run.id);
        runs.push(run);
      }
      if (pageRuns.length < pageSize) {
        if (seen.size !== totalCount) {
          throw new Error(
            "predecessor CI pagination did not cover its advertised count.",
          );
        }
        return { totalCount, runs };
      }
    }
    throw new Error("predecessor CI pagination exceeded its bound.");
  };

  const first = await readOnce();
  const second = await readOnce();
  if (JSON.stringify(first) !== JSON.stringify(second)) {
    throw new Error(
      "predecessor CI workflow-run collection changed during readback.",
    );
  }
  return second.runs;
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

export function assertLatestCheckpointRunExtendsFloor(
  latest: CanonicalWorkflowRun,
  pin: DurableCheckpointPin,
): void {
  const newerRun = latest.id > pin.runId;
  const newerAttempt =
    latest.id === pin.runId && latest.runAttempt >= pin.runAttempt;
  if (!newerRun && !newerAttempt) {
    throw new Error(
      "latest successful checkpoint attempt regressed behind the durable floor.",
    );
  }
  if (
    latest.id === pin.runId &&
    latest.runAttempt === pin.runAttempt &&
    latest.headSha !== durableCheckpointWorkflowHead(pin)
  ) {
    throw new Error("durable checkpoint floor workflow head drifted.");
  }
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
    run.headSha !== durableCheckpointWorkflowHead(pin) ||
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
    value.head_sha !== durableCheckpointWorkflowHead(pin) ||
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
