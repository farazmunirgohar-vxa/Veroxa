import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  hasReleaseInitializationReceipt,
  isSeedPendingRelease,
  isVirginReleaseSeed,
  parseReleaseContract,
  releaseStages,
} from "./release-controller";
import {
  isExactCommitAncestorCompare,
  isOneTimeControllerInstallRelease,
} from "./one-time-controller-install";
import type { ReleaseCheckpointAdmission } from "./release-checkpoint";
import { parsePriorReleaseCheckpointContinuity } from "./release-checkpoint-continuity";
import {
  gitCommitTreeShaFromReadback,
  regularGitBlobBytesFromReadback,
  regularGitBlobDescriptorFromReadback,
} from "./git-object-readback";
import {
  controllerOperationArtifactPrefix,
  controllerOperationIntentFilename,
  isCompletedNonSkippedWorkflowRun,
  parseControllerOperationIntent,
} from "./controller-operation-provenance";
import {
  controllerOperationEvidence,
  createReleaseLedgerTailCommitment,
  parseReleaseEventComment,
  parseReleaseLedgerTailCommitment,
  releaseEventCandidateMatchesExpectedHead,
  stableJson,
  validateHistoricalReleaseLedgerPrefix,
  validateReleaseLedger,
  type GithubIssueCommentSnapshot,
  type GithubIssueSnapshot,
} from "./release-ledger";
import {
  assertExactSuccessorOperationBase,
  validateSuccessorInitializationIntent,
  validateSuccessorPredecessorLineage,
} from "./trusted-release-controller-core";
import {
  assertExactTrustedInitializationResult,
  controllerOperationResultFilename,
  parseTrustedVerificationDispatchResult,
} from "./trusted-verification-dispatch-core";
import { loadStableGithubIssueComments } from "./stable-github-comments";

const root = resolve(import.meta.dirname, "../..");
const releaseContractPath =
  "artifacts/veroxa/docs/release/CURRENT_RELEASE.json";
const contractMode = execFileSync(
  "git",
  ["ls-tree", "HEAD", "--", releaseContractPath],
  { cwd: root, encoding: "utf8" },
)
  .trim()
  .split(/\s+/u)[0];
if (contractMode !== "100644") {
  throw new Error("current release contract must be one regular tracked blob.");
}
const contract = parseReleaseContract(
  JSON.parse(readFileSync(resolve(root, releaseContractPath), "utf8")),
);
if (isVirginReleaseSeed(contract)) {
  throw new Error(
    "a virgin v2 seed cannot mint a release checkpoint; initialize_release must first materialize its receipt and ledger authority.",
  );
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const requiredString = (value: unknown, path: string): string => {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${path} is missing from the GitHub response.`);
  }
  return value;
};

const requiredNumber = (value: unknown, path: string): number => {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new Error(`${path} is missing from the GitHub response.`);
  }
  return value;
};

const githubHeaders = (): Record<string, string> => {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "veroxa-release-controller-v1",
  };
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
};

const fetchJson = async (
  url: string,
): Promise<{ data: unknown; headers: Headers }> => {
  const response = await fetch(url, {
    headers: githubHeaders(),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new Error(
      `GitHub ledger readback failed with HTTP ${response.status}.`,
    );
  }
  return { data: await response.json(), headers: response.headers };
};

const fetchBytes = async (url: string): Promise<Buffer> => {
  const response = await fetch(url, {
    headers: githubHeaders(),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new Error(
      `GitHub controller provenance readback failed with HTTP ${response.status}.`,
    );
  }
  return Buffer.from(await response.arrayBuffer());
};

const regularGitBlobAtCommit = async (
  commit: string,
  path: string,
  subject: string,
): Promise<Buffer> => {
  const commitResponse = await fetchJson(
    `${process.env.GITHUB_API_URL || "https://api.github.com"}/repos/` +
      `${contract.mutableStateAuthority.repository}/git/commits/${commit}`,
  );
  const treeSha = gitCommitTreeShaFromReadback(
    commit,
    commitResponse.data,
    subject,
  );
  const treeResponse = await fetchJson(
    `${process.env.GITHUB_API_URL || "https://api.github.com"}/repos/` +
      `${contract.mutableStateAuthority.repository}/git/trees/${treeSha}?recursive=1`,
  );
  const descriptor = regularGitBlobDescriptorFromReadback(
    treeSha,
    path,
    treeResponse.data,
    subject,
  );
  const blobResponse = await fetchJson(
    `${process.env.GITHUB_API_URL || "https://api.github.com"}/repos/` +
      `${contract.mutableStateAuthority.repository}/git/blobs/${descriptor.sha}`,
  );
  return regularGitBlobBytesFromReadback(
    descriptor,
    blobResponse.data,
    subject,
  );
};

const normalizeIssue = (value: unknown): GithubIssueSnapshot => {
  if (!isObject(value))
    throw new Error("GitHub issue response must be an object.");
  const user = isObject(value.user) ? value.user : {};
  const state = value.state;
  if (state !== "open" && state !== "closed") {
    throw new Error("GitHub issue state is invalid.");
  }
  if (typeof value.locked !== "boolean") {
    throw new Error("GitHub issue locked state is invalid.");
  }
  return {
    number: requiredNumber(value.number, "issue.number"),
    url: requiredString(value.html_url, "issue.html_url"),
    state,
    locked: value.locked,
    body: requiredString(value.body, "issue.body"),
    authorLogin: requiredString(user.login, "issue.user.login"),
    authorId: requiredNumber(user.id, "issue.user.id"),
    authorType: requiredString(user.type, "issue.user.type"),
  };
};

const normalizeComment = (value: unknown): GithubIssueCommentSnapshot => {
  if (!isObject(value))
    throw new Error("GitHub issue comment must be an object.");
  const user = isObject(value.user) ? value.user : {};
  return {
    id: requiredNumber(value.id, "comment.id"),
    body: requiredString(value.body, "comment.body"),
    createdAt: requiredString(value.created_at, "comment.created_at"),
    updatedAt: requiredString(value.updated_at, "comment.updated_at"),
    authorLogin: requiredString(user.login, "comment.user.login"),
    authorId: requiredNumber(user.id, "comment.user.id"),
    authorType: requiredString(user.type, "comment.user.type"),
  };
};

const commitPattern = /^[a-f0-9]{40}$/;
const commitAt = (value: unknown, path: string): string => {
  const commit = requiredString(value, path);
  if (!commitPattern.test(commit)) {
    throw new Error(`${path} must be a lowercase 40-character commit.`);
  }
  return commit;
};

const positiveEnvInteger = (name: string): number => {
  const value = Number(process.env[name]);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return value;
};

const eventPath = process.env.GITHUB_EVENT_PATH;
const eventPayload: unknown = eventPath
  ? JSON.parse(readFileSync(eventPath, "utf8"))
  : null;

interface ExecutionContext {
  eventName: ReleaseCheckpointAdmission["eventName"];
  ref: string;
  workflowHead: string;
  expectedCandidateHead: string | null;
  baseCommit: string | null;
  integrationCommit: string | null;
  pullRequestNumber: number;
  liveDraft: boolean | null;
}

const apiRoot = process.env.GITHUB_API_URL || "https://api.github.com";
const { repository, issueNumber } = contract.mutableStateAuthority;

const eventPullRequestHead = (): string | null => {
  if (process.env.GITHUB_EVENT_NAME !== "pull_request") return null;
  if (!isObject(eventPayload) || !isObject(eventPayload.pull_request)) {
    throw new Error("GitHub pull-request event payload is malformed.");
  }
  const head = isObject(eventPayload.pull_request.head)
    ? eventPayload.pull_request.head
    : {};
  return commitAt(head.sha, "event.pull_request.head.sha");
};

const livePullRequestContext = async (
  pullRequestNumber: number,
  expectedHead: string,
  expectedBase: string,
  eventName: ReleaseCheckpointAdmission["eventName"],
): Promise<ExecutionContext> => {
  const configured = contract.connectedSystems.github;
  if (pullRequestNumber !== configured.pullRequestNumber) {
    throw new Error(
      "workflow pull request does not match the release contract.",
    );
  }
  const response = await fetchJson(
    `${apiRoot}/repos/${repository}/pulls/${pullRequestNumber}`,
  );
  if (!isObject(response.data)) {
    throw new Error("GitHub pull-request response must be an object.");
  }
  const head = isObject(response.data.head) ? response.data.head : {};
  const base = isObject(response.data.base) ? response.data.base : {};
  const headRepository = isObject(head.repo) ? head.repo : {};
  const baseRepository = isObject(base.repo) ? base.repo : {};
  const liveHead = commitAt(head.sha, "pullRequest.head.sha");
  const liveBase = commitAt(base.sha, "pullRequest.base.sha");
  if (
    response.data.number !== pullRequestNumber ||
    response.data.state !== "open" ||
    typeof response.data.draft !== "boolean" ||
    liveHead !== expectedHead ||
    liveBase !== expectedBase ||
    head.ref !== configured.sourceBranch ||
    headRepository.full_name !== repository ||
    base.ref !== configured.branch ||
    baseRepository.full_name !== repository
  ) {
    throw new Error(
      "live pull-request identity, state, branch, or exact head does not match the release contract.",
    );
  }
  return {
    eventName,
    ref: requiredString(process.env.GITHUB_REF, "GITHUB_REF"),
    workflowHead: liveHead,
    expectedCandidateHead: liveHead,
    baseCommit: liveBase,
    integrationCommit: null,
    pullRequestNumber,
    liveDraft: response.data.draft,
  };
};

const liveMainContext = async (
  eventName: ReleaseCheckpointAdmission["eventName"],
  expectedHead: string,
): Promise<ExecutionContext> => {
  const configured = contract.connectedSystems.github;
  const response = await fetchJson(
    `${apiRoot}/repos/${repository}/branches/${configured.branch}`,
  );
  if (!isObject(response.data)) {
    throw new Error("GitHub main-branch response must be an object.");
  }
  const commit = isObject(response.data.commit) ? response.data.commit : {};
  const liveHead = commitAt(commit.sha, "branch.commit.sha");
  const workflowSha = commitAt(
    process.env.GITHUB_WORKFLOW_SHA,
    "GITHUB_WORKFLOW_SHA",
  );
  const checkoutSha = commitAt(process.env.GITHUB_SHA, "GITHUB_SHA");
  if (
    response.data.name !== configured.branch ||
    liveHead !== expectedHead ||
    workflowSha !== liveHead ||
    checkoutSha !== liveHead ||
    process.env.GITHUB_REF !== `refs/heads/${configured.branch}`
  ) {
    throw new Error("workflow head does not match live GitHub main.");
  }
  return {
    eventName,
    ref: requiredString(process.env.GITHUB_REF, "GITHUB_REF"),
    workflowHead: liveHead,
    expectedCandidateHead: null,
    baseCommit: null,
    integrationCommit: liveHead,
    pullRequestNumber: configured.pullRequestNumber,
    liveDraft: null,
  };
};

const resolveExecutionContext = async (): Promise<ExecutionContext> => {
  const eventName = process.env.GITHUB_EVENT_NAME;
  if (eventName === "pull_request") {
    if (!isObject(eventPayload) || !isObject(eventPayload.pull_request)) {
      throw new Error("GitHub pull-request event payload is malformed.");
    }
    const number = requiredNumber(eventPayload.number, "event.number");
    const head = isObject(eventPayload.pull_request.head)
      ? eventPayload.pull_request.head
      : {};
    const base = isObject(eventPayload.pull_request.base)
      ? eventPayload.pull_request.base
      : {};
    return livePullRequestContext(
      number,
      commitAt(head.sha, "event.pull_request.head.sha"),
      commitAt(base.sha, "event.pull_request.base.sha"),
      eventName,
    );
  }
  if (eventName === "push") {
    if (!isObject(eventPayload)) {
      throw new Error("GitHub push event payload is malformed.");
    }
    if (eventPayload.ref !== "refs/heads/main") {
      throw new Error("release checkpoint pushes are restricted to main.");
    }
    return liveMainContext(
      eventName,
      commitAt(eventPayload.after, "event.after"),
    );
  }
  if (eventName === "workflow_dispatch") {
    if (!isObject(eventPayload) || !isObject(eventPayload.inputs)) {
      throw new Error(
        "manual release checkpoint requires explicit trusted identity inputs.",
      );
    }
    const expectedHead = commitAt(
      eventPayload.inputs.expected_head,
      "event.inputs.expected_head",
    );
    const suppliedPullRequest = Number(eventPayload.inputs.pull_request_number);
    if (
      !Number.isInteger(suppliedPullRequest) ||
      suppliedPullRequest !== contract.connectedSystems.github.pullRequestNumber
    ) {
      throw new Error("manual checkpoint pull request identity is invalid.");
    }
    return liveMainContext(eventName, expectedHead);
  }
  throw new Error(
    `event ${String(eventName)} is not admitted to mint release checkpoints.`,
  );
};

const issueUrl = `${apiRoot}/repos/${repository}/issues/${issueNumber}`;
const issueResponse = await fetchJson(issueUrl);
const issue = normalizeIssue(issueResponse.data);

const comments = await loadStableGithubIssueComments({
  label: "current release ledger",
  loadPage: async (page) =>
    (await fetchJson(`${issueUrl}/comments?per_page=100&page=${page}`)).data,
  normalize: normalizeComment,
});

const sha256 = (value: Buffer | string): string =>
  createHash("sha256").update(value).digest("hex");

const controllerArtifactJson = async (
  runId: number,
  runAttempt: number,
  operationId: string,
  artifactPrefix: string,
  expectedEntry: string,
  expectedHead: string,
): Promise<unknown> => {
  const artifactName =
    `${artifactPrefix}-${operationId}-${runId}-${runAttempt}`;
  const artifactsResponse = await fetchJson(
    `${apiRoot}/repos/${repository}/actions/runs/${runId}/artifacts?per_page=100&name=${encodeURIComponent(artifactName)}`,
  );
  if (
    !isObject(artifactsResponse.data) ||
    !Array.isArray(artifactsResponse.data.artifacts) ||
    artifactsResponse.data.artifacts.length !== 1 ||
    !isObject(artifactsResponse.data.artifacts[0])
  ) {
    throw new Error(
      `controller run ${runId} lacks one exact ${artifactPrefix} artifact.`,
    );
  }
  const artifact = artifactsResponse.data.artifacts[0];
  const artifactRun = isObject(artifact.workflow_run)
    ? artifact.workflow_run
    : {};
  if (
    typeof artifact.id !== "number" ||
    !Number.isInteger(artifact.id) ||
    artifact.id < 1 ||
    artifact.name !== artifactName ||
    artifact.expired !== false ||
    artifactRun.id !== runId ||
    artifactRun.head_sha !== expectedHead ||
    typeof artifact.digest !== "string" ||
    !/^sha256:[a-f0-9]{64}$/.test(artifact.digest) ||
    typeof artifact.archive_download_url !== "string" ||
    typeof artifact.size_in_bytes !== "number" ||
    artifact.size_in_bytes < 1 ||
    artifact.size_in_bytes > 1_000_000
  ) {
    throw new Error(`controller run ${runId} artifact metadata drifted.`);
  }
  const archive = await fetchBytes(artifact.archive_download_url);
  if (`sha256:${sha256(archive)}` !== artifact.digest) {
    throw new Error(`controller run ${runId} artifact digest drifted.`);
  }
  const temporaryDirectory = mkdtempSync(
    join(tmpdir(), "veroxa-controller-artifact-"),
  );
  const archivePath = join(temporaryDirectory, "artifact.zip");
  writeFileSync(archivePath, archive, { mode: 0o600 });
  try {
    const entries = execFileSync("unzip", ["-Z1", archivePath], {
      encoding: "utf8",
      maxBuffer: 1_000_000,
    })
      .trim()
      .split(/\r?\n/u)
      .filter(Boolean);
    if (entries.length !== 1 || entries[0] !== expectedEntry) {
      throw new Error(
        `controller run ${runId} artifact archive is not canonical.`,
      );
    }
    return JSON.parse(
      execFileSync("unzip", ["-p", archivePath, expectedEntry], {
        encoding: "utf8",
        maxBuffer: 1_000_000,
      }),
    );
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
};

const validateHostedSuccessorPredecessor = async () => {
  if (!hasReleaseInitializationReceipt(contract)) return null;
  const predecessor = parseReleaseContract(
    JSON.parse(
      (
        await regularGitBlobAtCommit(
          contract.initialization.seedBaseHead,
          releaseContractPath,
          "successor seed-base predecessor contract",
        )
      ).toString("utf8"),
    ),
  );
  const predecessorIssueUrl =
    `${apiRoot}/repos/${repository}/issues/` +
    `${predecessor.mutableStateAuthority.issueNumber}`;
  const predecessorIssue = normalizeIssue(
    (await fetchJson(predecessorIssueUrl)).data,
  );
  const predecessorComments = await loadStableGithubIssueComments({
    label: "predecessor release ledger",
    loadPage: async (page) =>
      (
        await fetchJson(
          `${predecessorIssueUrl}/comments?per_page=100&page=${page}`,
        )
      ).data,
    normalize: normalizeComment,
  });
  return validateSuccessorPredecessorLineage(
    contract,
    predecessor,
    predecessorIssue,
    predecessorComments,
  );
};

const hostedSuccessorPredecessorTail =
  await validateHostedSuccessorPredecessor();

const validateControllerOperationIntent = async (
  comment: GithubIssueCommentSnapshot,
): Promise<void> => {
  const event = parseReleaseEventComment(comment.body);
  const operation = controllerOperationEvidence(contract, event);
  const match = operation.url.match(
    /^https:\/\/github\.com\/farazmunirgohar-vxa\/Veroxa\/actions\/runs\/([1-9][0-9]*)\/attempts\/([1-9][0-9]*)$/u,
  );
  if (!match) {
    throw new Error(
      `controller event ${event.sequence} has a malformed workflow-run URL.`,
    );
  }
  const runId = Number(match[1]);
  const runAttempt = Number(match[2]);
  const runResponse = await fetchJson(
    `${apiRoot}/repos/${repository}/actions/runs/${runId}/attempts/${runAttempt}`,
  );
  if (!isObject(runResponse.data)) {
    throw new Error(`controller run ${runId} is malformed.`);
  }
  const actor = isObject(runResponse.data.actor) ? runResponse.data.actor : {};
  const triggeringActor = isObject(runResponse.data.triggering_actor)
    ? runResponse.data.triggering_actor
    : {};
  if (
    runResponse.data.id !== runId ||
    runResponse.data.run_attempt !== runAttempt ||
    runResponse.data.path !== contract.controllerAuthority.workflowPath ||
    (runResponse.data.event !== "workflow_dispatch" &&
      runResponse.data.event !== "issue_comment") ||
    actor.login !== contract.controllerAuthority.dispatcherLogin ||
    actor.id !== contract.controllerAuthority.dispatcherId ||
    triggeringActor.login !== contract.controllerAuthority.dispatcherLogin
  ) {
    throw new Error(
      `controller event ${event.sequence} is not backed by one owner-triggered controller run.`,
    );
  }
  const jobsResponse = await fetchJson(
    `${apiRoot}/repos/${repository}/actions/runs/${runId}/attempts/${runAttempt}/jobs?per_page=100`,
  );
  if (!isObject(jobsResponse.data) || !Array.isArray(jobsResponse.data.jobs)) {
    throw new Error(`controller run ${runId} jobs are malformed.`);
  }
  const jobs = jobsResponse.data.jobs.filter(isObject);
  if (jobs.length !== 1 || !Array.isArray(jobs[0]?.steps)) {
    throw new Error(`controller run ${runId} must contain one canonical job.`);
  }
  const stepNames = jobs[0].steps.filter(isObject).map((step) => step.name);
  const uploadIndex = stepNames.indexOf("Upload immutable operation intent");
  const executeIndex = stepNames.indexOf("Execute serialized operation");
  const uploadStep = jobs[0].steps
    .filter(isObject)
    .find((step) => step.name === "Upload immutable operation intent");
  const executeStep = jobs[0].steps
    .filter(isObject)
    .find((step) => step.name === "Execute serialized operation");
  if (
    uploadIndex < 0 ||
    executeIndex < 0 ||
    uploadIndex >= executeIndex ||
    uploadStep?.status !== "completed" ||
    uploadStep.conclusion !== "success" ||
    (executeStep?.status !== "in_progress" &&
      executeStep?.status !== "completed") ||
    executeStep.conclusion === "skipped"
  ) {
    throw new Error(
      `controller run ${runId} did not durably upload intent before reaching its mutation step.`,
    );
  }
  const intent = parseControllerOperationIntent(
    await controllerArtifactJson(
      runId,
      runAttempt,
      operation.digest!,
      controllerOperationArtifactPrefix,
      controllerOperationIntentFilename,
      commitAt(runResponse.data.head_sha, "controller run head_sha"),
    ),
  );
  const initialization = hasReleaseInitializationReceipt(contract)
    ? contract.initialization
    : null;
  if (initialization) {
    assertExactSuccessorOperationBase(contract, intent.expectedBaseHead);
  }
  if (initialization && event.sequence === 0) {
    if (!hostedSuccessorPredecessorTail) {
      throw new Error(
        "materialized successor genesis lacks its predecessor tail readback.",
      );
    }
    if (
      !isCompletedNonSkippedWorkflowRun(runResponse.data) ||
      executeStep?.status !== "completed" ||
      executeStep.conclusion === "skipped"
    ) {
      throw new Error(
        "materialized successor genesis origin is not one terminal non-skipped controller attempt.",
      );
    }
    const finalizerRunResponse = await fetchJson(
      `${apiRoot}/repos/${repository}/actions/runs/${initialization.controllerRunId}/attempts/${initialization.controllerRunAttempt}`,
    );
    const finalizerRun = finalizerRunResponse.data;
    const finalizerActor =
      isObject(finalizerRun) && isObject(finalizerRun.actor)
        ? finalizerRun.actor
        : {};
    const finalizerTriggeringActor =
      isObject(finalizerRun) && isObject(finalizerRun.triggering_actor)
        ? finalizerRun.triggering_actor
        : {};
    if (
      !isObject(finalizerRun) ||
      finalizerRun.id !== initialization.controllerRunId ||
      finalizerRun.run_attempt !== initialization.controllerRunAttempt ||
      finalizerRun.path !== contract.controllerAuthority.workflowPath ||
      (finalizerRun.event !== "workflow_dispatch" &&
        finalizerRun.event !== "issue_comment") ||
      finalizerRun.head_sha !== initialization.controllerWorkflowSha ||
      finalizerRun.status !== "completed" ||
      finalizerRun.conclusion !== "success" ||
      finalizerActor.login !== contract.controllerAuthority.dispatcherLogin ||
      finalizerActor.id !== contract.controllerAuthority.dispatcherId ||
      finalizerTriggeringActor.login !==
        contract.controllerAuthority.dispatcherLogin
    ) {
      throw new Error(
        "materialized successor finalizer run is not one successful canonical controller run.",
      );
    }
    const finalizerIntent = parseControllerOperationIntent(
      await controllerArtifactJson(
        initialization.controllerRunId,
        initialization.controllerRunAttempt,
        initialization.operationId,
        controllerOperationArtifactPrefix,
        controllerOperationIntentFilename,
        initialization.controllerWorkflowSha,
      ),
    );
    validateSuccessorInitializationIntent(
      contract,
      hostedSuccessorPredecessorTail,
      intent,
      finalizerIntent,
    );
    assertExactTrustedInitializationResult(
      parseTrustedVerificationDispatchResult(
        await controllerArtifactJson(
          initialization.controllerRunId,
          initialization.controllerRunAttempt,
          initialization.operationId,
          "veroxa-controller-result-v1",
          controllerOperationResultFilename,
          initialization.controllerWorkflowSha,
        ),
      ),
      {
        operationId: initialization.operationId,
        releaseId: contract.releaseId,
        pullRequestNumber:
          contract.connectedSystems.github.pullRequestNumber,
        candidateHead: initialization.seedCandidateHead,
        baseHead: initialization.seedBaseHead,
        receipt: initialization,
        issueNumber: issue.number,
        issueUrl: issue.url,
        issueBodySha256:
          contract.mutableStateAuthority.issueBodySha256,
        genesisCommentId: comment.id,
        genesisEventSha256:
          contract.mutableStateAuthority.genesisEventSha256,
      },
    );
    if (
      event.from !== null ||
      event.to !== "planned" ||
      event.status !== "WORKING" ||
      event.candidateHead !== null ||
      intent.operationId !== operation.digest ||
      intent.operationId !== initialization.operationId ||
      intent.requestSha256 !== initialization.requestSha256 ||
      intent.releaseId !== contract.releaseId ||
      intent.operation !== "initialize_release" ||
      intent.runId !== runId ||
      intent.runId !== initialization.genesisControllerRunId ||
      intent.runAttempt !== runAttempt ||
      intent.runAttempt !== initialization.genesisControllerRunAttempt ||
      intent.workflowSha !== runResponse.data.head_sha ||
      intent.workflowSha !== initialization.genesisControllerWorkflowSha ||
      intent.expectedCandidateHead !== initialization.seedCandidateHead ||
      intent.expectedBaseHead !== initialization.seedBaseHead ||
      intent.expectedLedgerTailSha256 !== initialization.predecessorTailSha256
    ) {
      throw new Error(
        "materialized successor genesis does not match its immutable origin and finalizer receipt.",
      );
    }
    return;
  }
  if (isSeedPendingRelease(contract) && event.sequence !== 1) {
    throw new Error(
      "a seed-pending successor may contain only its genesis and first built transition.",
    );
  }
  const eventIndex = comments.findIndex((value) => value.id === comment.id);
  const prefixState = validateHistoricalReleaseLedgerPrefix(
    contract,
    { ...issue, state: "open" },
    comments.slice(0, eventIndex),
  );
  const prefixTail = createReleaseLedgerTailCommitment(contract, prefixState);
  const candidateMatchesIntent = releaseEventCandidateMatchesExpectedHead(
    contract.mutableStateAuthority.repository,
    intent.expectedCandidateHead,
    event,
    prefixState,
  );
  if (
    intent.operationId !== operation.digest ||
    intent.releaseId !== contract.releaseId ||
    intent.runId !== runId ||
    intent.runAttempt !== runAttempt ||
    intent.workflowSha !== runResponse.data.head_sha ||
    !candidateMatchesIntent ||
    intent.expectedLedgerTailSha256 !== sha256(stableJson(prefixTail)) ||
    (isSeedPendingRelease(contract) && intent.operation !== "append_event") ||
    intent.operation !==
      (event.from === "reviewed" && event.to === "merged"
        ? "merge"
        : "append_event")
  ) {
    throw new Error(
      `controller event ${event.sequence} does not match its immutable operation intent.`,
    );
  }
};

for (const comment of comments) {
  if (
    comment.authorLogin === contract.controllerAuthority.commentAuthorLogin &&
    comment.authorId === contract.controllerAuthority.commentAuthorId &&
    comment.authorType === contract.controllerAuthority.commentAuthorType &&
    comment.body.includes(contract.mutableStateAuthority.eventMarker)
  ) {
    await validateControllerOperationIntent(comment);
  }
}

const expectedTailInput = process.env.VEROXA_EXPECTED_LEDGER_TAIL_INPUT;
const expectedTail = expectedTailInput
  ? parseReleaseLedgerTailCommitment(
      JSON.parse(readFileSync(expectedTailInput, "utf8")),
    )
  : null;
const priorTailInput = process.env.VEROXA_PRIOR_LEDGER_CHECKPOINT_INPUT;
const priorCheckpointContinuity = priorTailInput
  ? parsePriorReleaseCheckpointContinuity(
      JSON.parse(readFileSync(priorTailInput, "utf8")),
    )
  : null;
const enforceExecutionContext =
  process.env.VEROXA_ENFORCE_RELEASE_EXECUTION_CONTEXT === "true";
const executionContext = enforceExecutionContext
  ? await resolveExecutionContext()
  : null;
if (executionContext?.baseCommit && hasReleaseInitializationReceipt(contract)) {
  assertExactSuccessorOperationBase(contract, executionContext.baseCommit);
  const operationBaseContract = parseReleaseContract(
    JSON.parse(
      (
        await regularGitBlobAtCommit(
          executionContext.baseCommit,
          releaseContractPath,
          "release-checkpoint base contract",
        )
      ).toString("utf8"),
    ),
  );
  if (
    operationBaseContract.releaseId !==
    contract.initialization.predecessorReleaseId
  ) {
    throw new Error(
      "successor checkpoint base no longer carries its direct predecessor release.",
    );
  }
}
if (priorCheckpointContinuity) {
  validateReleaseLedger(
    contract,
    issue,
    comments,
    executionContext?.expectedCandidateHead ?? eventPullRequestHead(),
    null,
    priorCheckpointContinuity.durableFloor,
  );
}
const state = validateReleaseLedger(
  contract,
  issue,
  comments,
  executionContext?.expectedCandidateHead ?? eventPullRequestHead(),
  expectedTail,
  priorCheckpointContinuity?.latest ?? null,
);
let exactPostmergeBinding =
  executionContext?.integrationCommit === null ||
  state.mergeCommit === executionContext?.integrationCommit;
let oneTimeControllerInstallDescendantBinding = false;
if (
  !exactPostmergeBinding &&
  executionContext?.integrationCommit &&
  state.mergeCommit &&
  isOneTimeControllerInstallRelease(contract)
) {
  const compareResponse = await fetchJson(
    `${apiRoot}/repos/${repository}/compare/${state.mergeCommit}...${executionContext.integrationCommit}`,
  );
  oneTimeControllerInstallDescendantBinding = isExactCommitAncestorCompare(
    compareResponse.data,
    state.mergeCommit,
    executionContext.integrationCommit,
  );
  exactPostmergeBinding = oneTimeControllerInstallDescendantBinding;
}
const tail = createReleaseLedgerTailCommitment(contract, state);
const checkpointOutput = process.env.VEROXA_LEDGER_CHECKPOINT_OUTPUT;
if (checkpointOutput) {
  writeFileSync(checkpointOutput, `${JSON.stringify(tail, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
}
if (executionContext) {
  if (!state.candidateHead) {
    throw new Error("release checkpoint admission requires a candidate head.");
  }
  let admissionClass: ReleaseCheckpointAdmission["admissionClass"];
  let requiredGate: ReleaseCheckpointAdmission["requiredGate"];
  if (executionContext.liveDraft !== null) {
    if (state.status !== "WORKING") {
      throw new Error(
        "pull-request checkpoints require WORKING release state.",
      );
    }
    if (executionContext.liveDraft) {
      const gateIndex = releaseStages.indexOf(state.currentGate);
      if (
        gateIndex < releaseStages.indexOf("built") ||
        gateIndex > releaseStages.indexOf("reviewed")
      ) {
        throw new Error(
          "draft pull-request checkpoints are limited to built or reviewed state.",
        );
      }
      admissionClass = "draft_checkpoint";
      requiredGate = "built";
    } else {
      if (state.currentGate !== "reviewed") {
        throw new Error(
          "a ready pull request requires exact reviewed/WORKING ledger state.",
        );
      }
      admissionClass = "reviewed_candidate";
      requiredGate = "reviewed";
    }
  } else {
    if (
      releaseStages.indexOf(state.currentGate) <
        releaseStages.indexOf("merged") ||
      state.status === "BLOCKED" ||
      !exactPostmergeBinding
    ) {
      throw new Error(
        "postmerge checkpoint requires non-blocked merged-or-later state bound to live main.",
      );
    }
    admissionClass = "postmerge_evidence";
    requiredGate = "merged";
  }
  const workflowRef = requiredString(
    process.env.GITHUB_WORKFLOW_REF,
    "GITHUB_WORKFLOW_REF",
  );
  if (!workflowRef.startsWith(`${repository}/.github/workflows/ci.yml@`)) {
    throw new Error("release checkpoint must run from canonical ci.yml.");
  }
  const admission: ReleaseCheckpointAdmission = {
    schemaVersion: 3,
    recordKind: "veroxa_release_checkpoint_admission",
    repository,
    workflowPath: ".github/workflows/ci.yml",
    workflowRef,
    runId: positiveEnvInteger("GITHUB_RUN_ID"),
    runAttempt: positiveEnvInteger("GITHUB_RUN_ATTEMPT"),
    eventName: executionContext.eventName,
    ref: executionContext.ref,
    workflowHead: executionContext.workflowHead,
    releaseCandidateHead: state.candidateHead,
    baseCommit: executionContext.baseCommit,
    integrationCommit: executionContext.integrationCommit,
    pullRequestNumber: executionContext.pullRequestNumber,
    requiredGate,
    admissionClass,
    postmergeBinding:
      admissionClass !== "postmerge_evidence"
        ? null
        : oneTimeControllerInstallDescendantBinding
          ? {
              kind: "one_time_controller_install_descendant",
              releaseId: "release-controller-v1-20260826",
              issueNumber: 222,
              pullRequestNumber: 223,
              historicalMergeCommit: state.mergeCommit!,
              descendantCommit: executionContext.integrationCommit!,
              ancestorVerified: true,
            }
          : { kind: "exact_integration" },
  };
  const admissionOutput = process.env.VEROXA_CHECKPOINT_ADMISSION_OUTPUT;
  if (!admissionOutput) {
    throw new Error(
      "VEROXA_CHECKPOINT_ADMISSION_OUTPUT is required for enforced CI admission.",
    );
  }
  writeFileSync(admissionOutput, `${JSON.stringify(admission, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
}
console.log(
  `PASS: live GitHub ledger ${contract.mutableStateAuthority.url} has ${state.eventCount} ` +
    `immutable chained events; current gate=${state.currentGate}, status=${state.status}, ` +
    `candidate=${state.candidateHead ?? "not-yet-built"}, merge=${state.mergeCommit ?? "not-yet-merged"}, ` +
    `tailComment=${state.lastEventCommentId}, ` +
    `tailSha256=${state.lastEventSha256}, ignoredUntrustedMarkers=${state.ignoredUntrustedMarkerComments}.`,
);
