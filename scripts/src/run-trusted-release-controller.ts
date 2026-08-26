import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  isTrustedSuccessorLedgerMarkerMatch,
  parseSuccessorReleaseInitializationReceipt,
  renderSuccessorReleaseLedgerBody,
  type SuccessorReleaseInitializationReceipt,
  type SuccessorLedgerTrustedAuthor,
} from "./successor-release-initialization";
import {
  assertOwnerCommentRoute,
  parseOwnerControllerCommentEnvelope,
} from "./trusted-controller-comment-ingress";
import {
  normalizeSuccessfulWorkflowRun,
  validateCheckpointArtifactMetadata,
  type DurableCheckpointPin,
} from "./release-checkpoint-continuity";
import {
  controllerOperationArtifactPrefix,
  controllerOperationIntentFilename,
  parseControllerOperationIntent,
} from "./controller-operation-provenance";
import { postLockedLedgerComment } from "./locked-ledger-comment";
import {
  hostedCheckArtifactPrefix,
  parseHostedCheckAttestation,
} from "./hosted-check-attestation";
import {
  parseReleaseCheckpointEnvelope,
  type ReleaseCheckpointEnvelope,
} from "./release-checkpoint-artifact";
import {
  formatReleaseEventComment,
  parseReleaseEventComment,
  releaseEventSha256,
  stableJson,
  validateReleaseLedger,
  type GithubIssueCommentSnapshot,
  type GithubIssueSnapshot,
} from "./release-ledger";
import {
  classifyTrustedMergeRefState,
  materializeTrustedAppendEvent,
  mergeEventFor,
  parseReleaseContract,
  parseTrustedControllerRequest,
  trustedMergeRefAction,
  trustedAppendAppliedState,
  trustedMergeAppliedEvent,
  validateTrustedMergeEventAppend,
  validateTrustedAppendRequest,
  validateTrustedMergeRecovery,
  validateTrustedMergeRequest,
  validateTrustedReleaseInitializationRequest,
  type TrustedCheckRunSnapshot,
  type TrustedControllerSnapshot,
  type TrustedMergeRequest,
  type TrustedInitializeReleaseRequest,
  type TrustedMergeRefAction,
  type TrustedMergeRefState,
  type TrustedPullRequestSnapshot,
  type TrustedReviewThreadSnapshot,
} from "./trusted-release-controller-core";

const root = resolve(import.meta.dirname, "../..");
const releaseContractPath =
  "artifacts/veroxa/docs/release/CURRENT_RELEASE.json";
const repository = process.env.GITHUB_REPOSITORY;
const repositoryOwner = process.env.GITHUB_REPOSITORY_OWNER;
const actor = process.env.GITHUB_ACTOR;
const triggeringActor = process.env.GITHUB_TRIGGERING_ACTOR;
const workflowRef = process.env.GITHUB_WORKFLOW_REF;
const workflowSha = process.env.GITHUB_WORKFLOW_SHA;
const runId = Number(process.env.GITHUB_RUN_ID);
const runAttempt = Number(process.env.GITHUB_RUN_ATTEMPT);
const workflowPath = ".github/workflows/release-controller.yml";
if (
  repository !== "farazmunirgohar-vxa/Veroxa" ||
  repositoryOwner !== "farazmunirgohar-vxa" ||
  actor !== repositoryOwner ||
  triggeringActor !== repositoryOwner ||
  process.env.GITHUB_REF !== "refs/heads/main" ||
  !workflowRef?.endsWith(`/${workflowPath}@refs/heads/main`) ||
  !workflowSha ||
  !/^[a-f0-9]{40}$/.test(workflowSha) ||
  !Number.isInteger(runId) ||
  runId < 1 ||
  !Number.isInteger(runAttempt) ||
  runAttempt < 1
) {
  throw new Error(
    "trusted release controller must execute owner-triggered exact-main workflow code.",
  );
}

const runGit = (args: string[]): string =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const runGitBuffer = (args: string[]): Buffer =>
  execFileSync("git", args, { cwd: root });
if (runGit(["rev-parse", "HEAD"]) !== workflowSha) {
  throw new Error(
    "trusted controller checkout does not equal GITHUB_WORKFLOW_SHA.",
  );
}

const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
if (!token) throw new Error("trusted release controller requires GH_TOKEN.");
const apiRoot = process.env.GITHUB_API_URL || "https://api.github.com";
const repositoryApi = `${apiRoot}/repos/${repository}`;
const headers = {
  Accept: "application/vnd.github+json",
  Authorization: `Bearer ${token}`,
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "veroxa-trusted-release-controller-v1",
};
const responseFor = async (
  url: string,
  init: RequestInit = {},
): Promise<Response> => {
  const response = await fetch(url, {
    ...init,
    headers: { ...headers, ...(init.headers ?? {}) },
    redirect: "follow",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(
      `trusted GitHub controller request failed with HTTP ${response.status}.`,
    );
  }
  return response;
};
const jsonFor = async (url: string, init: RequestInit = {}): Promise<unknown> =>
  (await responseFor(url, init)).json();
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const stringAt = (value: unknown, path: string): string => {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${path} is missing from GitHub.`);
  }
  return value;
};
const numberAt = (value: unknown, path: string): number => {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new Error(`${path} is missing from GitHub.`);
  }
  return value;
};
const sha256 = (value: Buffer | string): string =>
  createHash("sha256").update(value).digest("hex");

const controllerRunUrl = `https://github.com/${repository}/actions/runs/${runId}/attempts/${runAttempt}`;
let requestJson: unknown;
let ownerCommentIssueNumber: number | null = null;
if (process.env.GITHUB_EVENT_NAME === "issue_comment") {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) {
    throw new Error("trusted controller issue-comment event path is required.");
  }
  const envelope = parseOwnerControllerCommentEnvelope(
    JSON.parse(readFileSync(eventPath, "utf8")),
    repositoryOwner,
  );
  requestJson = envelope.requestJson;
  ownerCommentIssueNumber = envelope.issueNumber;
} else if (process.env.GITHUB_EVENT_NAME === "workflow_dispatch") {
  const requestBase64 = process.env.VEROXA_CONTROLLER_REQUEST_BASE64;
  if (!requestBase64) {
    throw new Error("VEROXA_CONTROLLER_REQUEST_BASE64 is required.");
  }
  try {
    requestJson = JSON.parse(
      Buffer.from(requestBase64, "base64").toString("utf8"),
    );
  } catch {
    throw new Error("trusted controller request is not canonical base64 JSON.");
  }
} else {
  throw new Error("trusted controller event is not admitted.");
}
const request = parseTrustedControllerRequest(requestJson);
const requestSha256 = sha256(stableJson(requestJson));

const workflowRunValue = await jsonFor(
  `${repositoryApi}/actions/runs/${runId}/attempts/${runAttempt}`,
);
if (!isObject(workflowRunValue)) {
  throw new Error("trusted controller workflow-run identity is malformed.");
}
const workflowActor = isObject(workflowRunValue.actor)
  ? workflowRunValue.actor
  : {};
const workflowTriggeringActor = isObject(workflowRunValue.triggering_actor)
  ? workflowRunValue.triggering_actor
  : {};
if (
  workflowRunValue.id !== runId ||
  workflowRunValue.run_attempt !== runAttempt ||
  workflowRunValue.path !== workflowPath ||
  workflowRunValue.head_sha !== workflowSha ||
  workflowRunValue.event !== process.env.GITHUB_EVENT_NAME ||
  workflowActor.login !== repositoryOwner ||
  workflowActor.id !== 287048686 ||
  workflowTriggeringActor.login !== repositoryOwner
) {
  throw new Error("trusted controller workflow-run provenance drifted.");
}

if (ownerCommentIssueNumber !== null) {
  const predecessorContract = parseReleaseContract(
    JSON.parse(
      runGitBuffer(["show", `${workflowSha}:${releaseContractPath}`]).toString(
        "utf8",
      ),
    ),
  );
  let candidateContract: ReturnType<typeof parseReleaseContract> | null = null;
  if (request.operation !== "initialize_release") {
    const candidateContent = await jsonFor(
      `${repositoryApi}/contents/${releaseContractPath}?ref=${request.expectedCandidateHead}`,
    );
    if (
      !isObject(candidateContent) ||
      candidateContent.encoding !== "base64" ||
      typeof candidateContent.content !== "string"
    ) {
      throw new Error("owner-comment candidate contract content is malformed.");
    }
    candidateContract = parseReleaseContract(
      JSON.parse(
        Buffer.from(
          candidateContent.content.replace(/\s+/gu, ""),
          "base64",
        ).toString("utf8"),
      ),
    );
  }
  assertOwnerCommentRoute({
    request,
    issueNumber: ownerCommentIssueNumber,
    predecessorContract,
    candidateContract,
  });
}

const intent = parseControllerOperationIntent({
  schemaVersion: 1,
  recordKind: "veroxa_controller_operation_intent",
  operationId: request.operationId,
  requestSha256,
  releaseId: request.releaseId,
  operation: request.operation,
  runId,
  runAttempt,
  workflowSha,
  actorLogin: repositoryOwner,
  actorId: 287048686,
  triggeringActorLogin: triggeringActor,
  expectedCandidateHead: request.expectedCandidateHead,
  expectedBaseHead: request.expectedBaseHead,
  expectedLedgerTailSha256: sha256(
    stableJson(
      request.operation === "initialize_release"
        ? request.predecessorLedgerTail
        : request.expectedLedgerTail,
    ),
  ),
});
if (process.env.VEROXA_CONTROLLER_MODE === "prepare") {
  const output = process.env.VEROXA_CONTROLLER_INTENT_OUTPUT;
  if (!output) throw new Error("VEROXA_CONTROLLER_INTENT_OUTPUT is required.");
  writeFileSync(output, `${JSON.stringify(intent, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  const githubOutput = process.env.GITHUB_OUTPUT;
  if (githubOutput) {
    writeFileSync(githubOutput, `operation-id=${request.operationId}\n`, {
      encoding: "utf8",
      flag: "a",
    });
  }
  console.log(
    `PASS: prepared immutable controller intent ${request.operationId}.`,
  );
  process.exit(0);
}
if (process.env.VEROXA_CONTROLLER_MODE !== "execute") {
  throw new Error("VEROXA_CONTROLLER_MODE must be prepare or execute.");
}

const normalizeIssue = (value: unknown): GithubIssueSnapshot => {
  if (!isObject(value)) throw new Error("GitHub issue is malformed.");
  const user = isObject(value.user) ? value.user : {};
  if (
    (value.state !== "open" && value.state !== "closed") ||
    typeof value.locked !== "boolean"
  ) {
    throw new Error("GitHub issue state is malformed.");
  }
  return {
    number: numberAt(value.number, "issue.number"),
    url: stringAt(value.html_url, "issue.html_url"),
    state: value.state,
    locked: value.locked,
    body: stringAt(value.body, "issue.body"),
    authorLogin: stringAt(user.login, "issue.user.login"),
    authorId: numberAt(user.id, "issue.user.id"),
    authorType: stringAt(user.type, "issue.user.type"),
  };
};
const normalizeComment = (value: unknown): GithubIssueCommentSnapshot => {
  if (!isObject(value)) throw new Error("GitHub issue comment is malformed.");
  const user = isObject(value.user) ? value.user : {};
  return {
    id: numberAt(value.id, "comment.id"),
    body: stringAt(value.body, "comment.body"),
    createdAt: stringAt(value.created_at, "comment.created_at"),
    updatedAt: stringAt(value.updated_at, "comment.updated_at"),
    authorLogin: stringAt(user.login, "comment.user.login"),
    authorId: numberAt(user.id, "comment.user.id"),
    authorType: stringAt(user.type, "comment.user.type"),
  };
};
const loadComments = async (issueNumber: number) => {
  const comments: GithubIssueCommentSnapshot[] = [];
  for (let page = 1; ; page += 1) {
    const value = await jsonFor(
      `${repositoryApi}/issues/${issueNumber}/comments?per_page=100&page=${page}`,
    );
    if (!Array.isArray(value)) {
      throw new Error("GitHub issue comment collection is malformed.");
    }
    comments.push(...value.map(normalizeComment));
    if (value.length < 100) return comments;
  }
};

interface GitCommitIdentity {
  sha: string;
  tree: string;
  parents: string[];
}
const loadGitCommit = async (commit: string): Promise<GitCommitIdentity> => {
  const value = await jsonFor(`${repositoryApi}/git/commits/${commit}`);
  if (
    !isObject(value) ||
    !isObject(value.tree) ||
    !Array.isArray(value.parents)
  ) {
    throw new Error(`Git commit ${commit} is malformed.`);
  }
  const parents = value.parents.map((parent, index) => {
    if (!isObject(parent)) throw new Error(`Git parent ${index} is malformed.`);
    return stringAt(parent.sha, `git.parents[${index}].sha`);
  });
  const normalized = {
    sha: stringAt(value.sha, "git.sha"),
    tree: stringAt(value.tree.sha, "git.tree.sha"),
    parents,
  };
  if (
    normalized.sha !== commit ||
    !/^[a-f0-9]{40}$/.test(normalized.tree) ||
    parents.some((parent) => !/^[a-f0-9]{40}$/.test(parent))
  ) {
    throw new Error(`Git commit ${commit} identity drifted.`);
  }
  return normalized;
};

const normalizePullRequest = async (
  value: unknown,
): Promise<TrustedPullRequestSnapshot> => {
  if (!isObject(value)) throw new Error("GitHub pull request is malformed.");
  const head = isObject(value.head) ? value.head : {};
  const base = isObject(value.base) ? value.base : {};
  const headRepo = isObject(head.repo) ? head.repo : {};
  const baseRepo = isObject(base.repo) ? base.repo : {};
  if (
    (value.state !== "open" && value.state !== "closed") ||
    typeof value.draft !== "boolean" ||
    (value.mergeable !== null && typeof value.mergeable !== "boolean") ||
    typeof value.merged !== "boolean"
  ) {
    throw new Error("GitHub pull request state is malformed.");
  }
  let mergeCommitSha: string | null = null;
  let mergeCommitParents: string[] | null = null;
  let mergeCommitTree: string | null = null;
  let mergeCommitOnBase = false;
  let mergedAt: string | null = null;
  if (value.merged) {
    mergeCommitSha = stringAt(value.merge_commit_sha, "pull.merge_commit_sha");
    mergedAt = stringAt(value.merged_at, "pull.merged_at");
    if (Number.isNaN(Date.parse(mergedAt))) {
      throw new Error("pull.merged_at is invalid.");
    }
    const mergeIdentity = await loadGitCommit(mergeCommitSha);
    mergeCommitParents = mergeIdentity.parents;
    mergeCommitTree = mergeIdentity.tree;
    const branchValue = await jsonFor(`${repositoryApi}/branches/main`);
    const branchCommit =
      isObject(branchValue) && isObject(branchValue.commit)
        ? branchValue.commit
        : {};
    const mainHead = stringAt(branchCommit.sha, "branch.main.sha");
    if (mainHead === mergeCommitSha) {
      mergeCommitOnBase = true;
    } else {
      const compare = await jsonFor(
        `${repositoryApi}/compare/${mergeCommitSha}...${mainHead}`,
      );
      mergeCommitOnBase =
        isObject(compare) &&
        (compare.status === "ahead" || compare.status === "identical") &&
        isObject(compare.merge_base_commit) &&
        compare.merge_base_commit.sha === mergeCommitSha;
    }
  }
  return {
    number: numberAt(value.number, "pull.number"),
    state: value.state,
    draft: value.draft,
    mergeable: value.mergeable,
    merged: value.merged,
    mergedAt,
    mergeCommitSha,
    mergeCommitParents,
    mergeCommitTree,
    mergeCommitOnBase,
    headSha: stringAt(head.sha, "pull.head.sha"),
    headRef: stringAt(head.ref, "pull.head.ref"),
    headRepository: stringAt(headRepo.full_name, "pull.head.repo.full_name"),
    baseSha: stringAt(base.sha, "pull.base.sha"),
    baseRef: stringAt(base.ref, "pull.base.ref"),
    baseRepository: stringAt(baseRepo.full_name, "pull.base.repo.full_name"),
  };
};

let loadedCandidateContractSha256: string | null = null;
const loadSnapshot = async (): Promise<TrustedControllerSnapshot> => {
  const pullRequest = await normalizePullRequest(
    await jsonFor(`${repositoryApi}/pulls/${request.pullRequestNumber}`),
  );
  const contentValue = await jsonFor(
    `${repositoryApi}/contents/artifacts/veroxa/docs/release/CURRENT_RELEASE.json?ref=${request.expectedCandidateHead}`,
  );
  if (
    !isObject(contentValue) ||
    contentValue.encoding !== "base64" ||
    typeof contentValue.content !== "string"
  ) {
    throw new Error("candidate release contract content is malformed.");
  }
  const contractBytes = Buffer.from(
    contentValue.content.replace(/\s+/gu, ""),
    "base64",
  );
  loadedCandidateContractSha256 = sha256(contractBytes);
  const contract = parseReleaseContract(
    JSON.parse(contractBytes.toString("utf8")),
  );
  const issueNumber = contract.mutableStateAuthority.issueNumber;
  const issue = normalizeIssue(
    await jsonFor(`${repositoryApi}/issues/${issueNumber}`),
  );
  return {
    contract,
    issue,
    comments: await loadComments(issueNumber),
    pullRequest,
  };
};

const loadInitializationSnapshot = async (
  initializeRequest: TrustedInitializeReleaseRequest,
) => {
  const mainBranch = await jsonFor(`${repositoryApi}/branches/main`);
  const mainCommit =
    isObject(mainBranch) && isObject(mainBranch.commit)
      ? mainBranch.commit
      : {};
  const liveMainHead = stringAt(mainCommit.sha, "branch.main.commit.sha");
  if (
    liveMainHead !== initializeRequest.expectedBaseHead ||
    workflowSha !== initializeRequest.expectedBaseHead
  ) {
    throw new Error(
      "initialize_release requires the exact current main base and matching trusted workflow commit.",
    );
  }
  const pullRequest = await normalizePullRequest(
    await jsonFor(`${repositoryApi}/pulls/${initializeRequest.pullRequestNumber}`),
  );
  const candidateContent = await jsonFor(
    `${repositoryApi}/contents/${releaseContractPath}?ref=${initializeRequest.expectedCandidateHead}`,
  );
  if (
    !isObject(candidateContent) ||
    candidateContent.encoding !== "base64" ||
    typeof candidateContent.content !== "string"
  ) {
    throw new Error("successor seed contract content is malformed.");
  }
  const candidateContract = parseReleaseContract(
    JSON.parse(
      Buffer.from(
        candidateContent.content.replace(/\s+/gu, ""),
        "base64",
      ).toString("utf8"),
    ),
  );
  const predecessorContract = parseReleaseContract(
    JSON.parse(
      runGitBuffer(["show", `${workflowSha}:${releaseContractPath}`]).toString(
        "utf8",
      ),
    ),
  );
  const predecessorIssue = normalizeIssue(
    await jsonFor(
      `${repositoryApi}/issues/${predecessorContract.mutableStateAuthority.issueNumber}`,
    ),
  );
  return {
    predecessorContract,
    predecessorIssue,
    predecessorComments: await loadComments(
      predecessorContract.mutableStateAuthority.issueNumber,
    ),
    candidateContract,
    candidatePullRequest: pullRequest,
  };
};

const artifactJson = async (
  artifactValue: unknown,
  expectedName: string,
  expectedRunId: number,
  expectedHead: string,
  expectedEntry: string,
): Promise<{ id: number; digest: string; value: unknown }> => {
  if (!isObject(artifactValue) || !isObject(artifactValue.workflow_run)) {
    throw new Error("workflow artifact metadata is malformed.");
  }
  if (
    artifactValue.name !== expectedName ||
    artifactValue.expired !== false ||
    artifactValue.workflow_run.id !== expectedRunId ||
    artifactValue.workflow_run.head_sha !== expectedHead ||
    typeof artifactValue.digest !== "string" ||
    !/^sha256:[a-f0-9]{64}$/.test(artifactValue.digest) ||
    typeof artifactValue.size_in_bytes !== "number" ||
    artifactValue.size_in_bytes < 1 ||
    artifactValue.size_in_bytes > 1_000_000 ||
    typeof artifactValue.archive_download_url !== "string"
  ) {
    throw new Error("workflow artifact identity, digest, or expiry drifted.");
  }
  const archive = Buffer.from(
    await (await responseFor(artifactValue.archive_download_url)).arrayBuffer(),
  );
  if (`sha256:${sha256(archive)}` !== artifactValue.digest) {
    throw new Error("workflow artifact archive digest mismatch.");
  }
  const temporaryDirectory = mkdtempSync(join(tmpdir(), "veroxa-artifact-"));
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
      throw new Error("workflow artifact archive contents are not canonical.");
    }
    const text = execFileSync("unzip", ["-p", archivePath, expectedEntry], {
      encoding: "utf8",
      maxBuffer: 1_000_000,
    });
    return {
      id: numberAt(artifactValue.id, "artifact.id"),
      digest: artifactValue.digest,
      value: JSON.parse(text),
    };
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
};

const fetchOneRunArtifact = async (
  workflowRunId: number,
  name: string,
): Promise<unknown> => {
  const value = await jsonFor(
    `${repositoryApi}/actions/runs/${workflowRunId}/artifacts?per_page=100&name=${encodeURIComponent(name)}`,
  );
  if (
    !isObject(value) ||
    !Array.isArray(value.artifacts) ||
    value.artifacts.length !== 1
  ) {
    throw new Error(`workflow run ${workflowRunId} lacks one exact ${name}.`);
  }
  return value.artifacts[0];
};

const readAt = (commit: string, path: string): Buffer =>
  runGitBuffer(["show", `${commit}:${path}`]);
const trackedFilesAt = (commit: string, prefix: string): string[] =>
  runGitBuffer(["ls-tree", "-r", "-z", "--name-only", commit, "--", prefix])
    .toString("utf8")
    .split("\0")
    .filter(Boolean)
    .sort();
const treeDigestAt = (
  commit: string,
  files: string[],
  prefix: string,
): string => {
  const hash = createHash("sha256");
  for (const path of files) {
    const relativePath = path.startsWith(`${prefix}/`)
      ? path.slice(prefix.length + 1)
      : path;
    hash.update(relativePath);
    hash.update("\0");
    hash.update(readAt(commit, path));
    hash.update("\0");
  }
  return hash.digest("hex");
};

const trustedBoundaryFiles = [
  ".github/workflows/ci.yml",
  ".github/workflows/sites-verify.yml",
  ".github/workflows/supabase-verify.yml",
  ".github/workflows/veroxa-verify.yml",
  ".github/workflows/release-controller.yml",
  "scripts/src/check-release-ledger.ts",
  "scripts/dist/run-trusted-release-controller.mjs",
  "scripts/dist/dispatch-trusted-release-verification.mjs",
  "scripts/trusted/generate-hosted-check-attestation.mjs",
] as const;

const fetchExactMergeRefs = (
  mergeRequest: TrustedMergeRequest,
  checkpoint: ReleaseCheckpointEnvelope,
  pullRequest: TrustedPullRequestSnapshot,
): TrustedMergeRefState => {
  execFileSync(
    "git",
    [
      "fetch",
      "--no-tags",
      "--force",
      "origin",
      "+refs/heads/main:refs/remotes/origin/veroxa-controller-main",
    ],
    { cwd: root, stdio: "pipe" },
  );
  // Fetch the contracted source branch by name; raw SHA fetches are not a
  // portable Git server guarantee.
  execFileSync(
    "git",
    [
      "fetch",
      "--no-tags",
      "--force",
      "origin",
      `+refs/heads/${checkpoint.git.headRef}:refs/remotes/origin/veroxa-controller-candidate`,
    ],
    { cwd: root, stdio: "pipe" },
  );
  const main = runGit([
    "rev-parse",
    "refs/remotes/origin/veroxa-controller-main",
  ]);
  const candidate = runGit([
    "rev-parse",
    "refs/remotes/origin/veroxa-controller-candidate",
  ]);
  if (candidate !== mergeRequest.expectedCandidateHead) {
    throw new Error("trusted merge candidate ref drifted.");
  }
  let exactPullRequestMerge: string | null = null;
  if (pullRequest.state === "open" && main === mergeRequest.expectedBaseHead) {
    execFileSync(
      "git",
      [
        "fetch",
        "--no-tags",
        "--force",
        "origin",
        `+refs/pull/${mergeRequest.pullRequestNumber}/merge:refs/remotes/origin/veroxa-controller-pr-merge`,
      ],
      { cwd: root, stdio: "pipe" },
    );
    exactPullRequestMerge = runGit([
      "rev-parse",
      "refs/remotes/origin/veroxa-controller-pr-merge",
    ]);
  }
  let integrationOnMain = false;
  try {
    execFileSync(
      "git",
      ["merge-base", "--is-ancestor", checkpoint.git.checkoutCommit, main],
      { cwd: root, stdio: "pipe" },
    );
    integrationOnMain = true;
  } catch {
    integrationOnMain = false;
  }
  const refState = classifyTrustedMergeRefState({
    mainHead: main,
    expectedBaseHead: mergeRequest.expectedBaseHead,
    integrationCommit: checkpoint.git.checkoutCommit,
    integrationOnMain,
    pullRequest,
  });
  if (
    refState === "pre_cas" &&
    exactPullRequestMerge !== checkpoint.git.checkoutCommit
  ) {
    throw new Error("trusted pull-request integration ref drifted.");
  }
  return refState;
};

const verifyCheckpointFromTrustedCode = (
  mergeRequest: TrustedMergeRequest,
  checkpoint: ReleaseCheckpointEnvelope,
  pullRequest: TrustedPullRequestSnapshot,
): TrustedMergeRefState => {
  const refState = fetchExactMergeRefs(mergeRequest, checkpoint, pullRequest);
  if (runGit(["status", "--porcelain"]) !== "") {
    throw new Error("trusted controller checkout is dirty.");
  }
  const candidate = mergeRequest.expectedCandidateHead;
  const candidateTree = runGit(["rev-parse", `${candidate}^{tree}`]);
  const baseTree = runGit([
    "rev-parse",
    `${mergeRequest.expectedBaseHead}^{tree}`,
  ]);
  const integrationTree = runGit([
    "rev-parse",
    `${checkpoint.git.checkoutCommit}^{tree}`,
  ]);
  const parents = runGit([
    "rev-list",
    "--parents",
    "-n",
    "1",
    checkpoint.git.checkoutCommit,
  ])
    .split(/\s+/u)
    .slice(1);
  if (
    checkpoint.git.candidateTree !== candidateTree ||
    checkpoint.git.baseTree !== baseTree ||
    checkpoint.git.checkoutTree !== integrationTree ||
    integrationTree !== candidateTree ||
    parents.length !== 2 ||
    parents[0] !== mergeRequest.expectedBaseHead ||
    parents[1] !== candidate
  ) {
    throw new Error(
      "trusted code rejected checkpoint Git identity or parents.",
    );
  }
  const sourceSpecs = [
    ["sites", "artifacts/veroxa-sites"],
    ["rootMigrations", "supabase/migrations"],
    ["sitesMigrations", "artifacts/veroxa-sites/supabase/migrations"],
  ] as const;
  for (const [key, prefix] of sourceSpecs) {
    const files = trackedFilesAt(candidate, prefix);
    const source = checkpoint.sources[key];
    if (
      source.fileCount !== files.length ||
      source.gitTree !== runGit(["rev-parse", `${candidate}:${prefix}`]) ||
      source.sha256 !== treeDigestAt(candidate, files, prefix)
    ) {
      throw new Error(`trusted code rejected checkpoint source ${key}.`);
    }
  }
  for (const path of trustedBoundaryFiles) {
    if (!readAt(candidate, path).equals(readAt(workflowSha, path))) {
      throw new Error(
        `candidate changed trusted boundary ${path}; bootstrap review is required.`,
      );
    }
  }
  return refState;
};

const verifyIntegrationCommit = async (
  integrationCommit: string,
  expectedBase: string,
  expectedHead: string,
  expectedTree: string,
): Promise<void> => {
  const identity = await loadGitCommit(integrationCommit);
  if (
    identity.tree !== expectedTree ||
    identity.parents.length !== 2 ||
    identity.parents[0] !== expectedBase ||
    identity.parents[1] !== expectedHead
  ) {
    throw new Error("hosted integration commit parents or tree drifted.");
  }
};

const loadReviewThreads = async (): Promise<TrustedReviewThreadSnapshot[]> => {
  const [owner, name] = repository.split("/");
  const graphValue = await jsonFor(`${apiRoot}/graphql`, {
    method: "POST",
    body: JSON.stringify({
      query:
        "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100){nodes{isResolved isOutdated comments(first:100){nodes{author{login} authorAssociation} pageInfo{hasNextPage}}} pageInfo{hasNextPage}}}}}",
      variables: { owner, name, number: request.pullRequestNumber },
    }),
    headers: { "Content-Type": "application/json" },
  });
  if (!isObject(graphValue) || Array.isArray(graphValue.errors)) {
    throw new Error("trusted merge review-thread query failed.");
  }
  const data = isObject(graphValue.data) ? graphValue.data : {};
  const repo = isObject(data.repository) ? data.repository : {};
  const pull = isObject(repo.pullRequest) ? repo.pullRequest : {};
  const threads = isObject(pull.reviewThreads) ? pull.reviewThreads : {};
  if (
    !Array.isArray(threads.nodes) ||
    !isObject(threads.pageInfo) ||
    threads.pageInfo.hasNextPage !== false
  ) {
    throw new Error("trusted merge review-thread collection is incomplete.");
  }
  return threads.nodes.map((thread, threadIndex) => {
    if (!isObject(thread) || !isObject(thread.comments)) {
      throw new Error(`review thread ${threadIndex} is malformed.`);
    }
    if (
      !Array.isArray(thread.comments.nodes) ||
      !isObject(thread.comments.pageInfo) ||
      thread.comments.pageInfo.hasNextPage !== false ||
      typeof thread.isResolved !== "boolean" ||
      typeof thread.isOutdated !== "boolean"
    ) {
      throw new Error(`review thread ${threadIndex} is incomplete.`);
    }
    return {
      isResolved: thread.isResolved,
      isOutdated: thread.isOutdated,
      authors: thread.comments.nodes.flatMap((comment) => {
        if (!isObject(comment) || !isObject(comment.author)) return [];
        return [
          {
            login: stringAt(comment.author.login, "review.author.login"),
            association: stringAt(
              comment.authorAssociation,
              "review.authorAssociation",
            ),
          },
        ];
      }),
    };
  });
};

interface MergeEvidence {
  checkpoint: ReleaseCheckpointEnvelope;
  checkpointValue: unknown;
  checks: TrustedCheckRunSnapshot[];
  reviewThreads: TrustedReviewThreadSnapshot[];
  refState: TrustedMergeRefState;
}
const loadMergeEvidence = async (
  mergeRequest: TrustedMergeRequest,
  pullRequest: TrustedPullRequestSnapshot,
): Promise<MergeEvidence> => {
  if (
    loadedCandidateContractSha256 !== mergeRequest.checkpoint.contractSha256
  ) {
    throw new Error("merge checkpoint does not bind candidate contract bytes.");
  }
  const checkpointRunValue = await jsonFor(
    `${repositoryApi}/actions/runs/${mergeRequest.checkpoint.runId}/attempts/${mergeRequest.checkpoint.runAttempt}`,
  );
  const checkpointRun = normalizeSuccessfulWorkflowRun(checkpointRunValue);
  if (
    checkpointRun.id !== mergeRequest.checkpoint.runId ||
    checkpointRun.runAttempt !== mergeRequest.checkpoint.runAttempt ||
    checkpointRun.headSha !== mergeRequest.expectedCandidateHead ||
    checkpointRun.path !== ".github/workflows/ci.yml" ||
    checkpointRun.event !== "pull_request" ||
    checkpointRun.repository !== repository ||
    checkpointRun.headRepository !== repository
  ) {
    throw new Error("trusted merge checkpoint run identity drifted.");
  }
  const checkpointJobsValue = await jsonFor(
    `${repositoryApi}/actions/runs/${checkpointRun.id}/attempts/${checkpointRun.runAttempt}/jobs?per_page=100`,
  );
  if (
    !isObject(checkpointJobsValue) ||
    !Array.isArray(checkpointJobsValue.jobs)
  ) {
    throw new Error("trusted merge checkpoint jobs are malformed.");
  }
  if (
    checkpointJobsValue.jobs.length !== 1 ||
    !isObject(checkpointJobsValue.jobs[0]) ||
    checkpointJobsValue.jobs[0].id !== mergeRequest.checkpoint.checkRunId ||
    checkpointJobsValue.jobs[0].name !== "CI Checks" ||
    checkpointJobsValue.jobs[0].head_sha !==
      mergeRequest.expectedCandidateHead ||
    checkpointJobsValue.jobs[0].status !== "completed" ||
    checkpointJobsValue.jobs[0].conclusion !== "success"
  ) {
    throw new Error("trusted merge CI job identity drifted.");
  }
  const checkpointArtifactValue = await jsonFor(
    `${repositoryApi}/actions/artifacts/${mergeRequest.checkpoint.artifactId}`,
  );
  const checkpointPin: DurableCheckpointPin = {
    ...mergeRequest.checkpoint,
    headSha: mergeRequest.expectedCandidateHead,
    eventCount: mergeRequest.expectedLedgerTail.eventCount,
    finalCommentId: mergeRequest.expectedLedgerTail.finalCommentId,
    finalEventSha256: mergeRequest.expectedLedgerTail.finalEventSha256,
  };
  const checkpointMetadata = validateCheckpointArtifactMetadata(
    checkpointArtifactValue,
    checkpointRun,
    mergeRequest.checkpoint.artifactName,
    checkpointPin,
  );
  const checkpointArchive = Buffer.from(
    await (
      await responseFor(checkpointMetadata.archiveDownloadUrl)
    ).arrayBuffer(),
  );
  if (`sha256:${sha256(checkpointArchive)}` !== checkpointMetadata.digest) {
    throw new Error("trusted merge checkpoint archive digest mismatch.");
  }
  const temp = mkdtempSync(join(tmpdir(), "veroxa-checkpoint-"));
  const archivePath = join(temp, "checkpoint.zip");
  writeFileSync(archivePath, checkpointArchive, { mode: 0o600 });
  let checkpointValue: unknown;
  try {
    const entries = execFileSync("unzip", ["-Z1", archivePath], {
      encoding: "utf8",
      maxBuffer: 1_000_000,
    })
      .trim()
      .split(/\r?\n/u)
      .filter(Boolean);
    if (
      entries.length !== 1 ||
      entries[0] !== "veroxa-release-checkpoint.json"
    ) {
      throw new Error("trusted merge checkpoint archive is not canonical.");
    }
    checkpointValue = JSON.parse(
      execFileSync(
        "unzip",
        ["-p", archivePath, "veroxa-release-checkpoint.json"],
        { encoding: "utf8", maxBuffer: 1_000_000 },
      ),
    );
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  const checkpoint = parseReleaseCheckpointEnvelope(checkpointValue);
  const refState = verifyCheckpointFromTrustedCode(
    mergeRequest,
    checkpoint,
    pullRequest,
  );

  const checkRunsValue = await jsonFor(
    `${repositoryApi}/commits/${mergeRequest.expectedCandidateHead}/check-runs?filter=latest&per_page=100`,
  );
  if (!isObject(checkRunsValue) || !Array.isArray(checkRunsValue.check_runs)) {
    throw new Error("trusted merge check-run collection is malformed.");
  }
  const requiredNames = new Set([
    "CI Checks",
    "Sites Verify",
    "Supabase Verify",
    "Veroxa Verify",
  ]);
  const requiredRawChecks = checkRunsValue.check_runs.filter((value) => {
    if (!isObject(value)) return false;
    const app = isObject(value.app) ? value.app : {};
    return (
      requiredNames.has(String(value.name)) && app.slug === "github-actions"
    );
  });
  if (requiredRawChecks.length !== 4) {
    throw new Error("trusted merge requires exactly four canonical checks.");
  }
  const checks: TrustedCheckRunSnapshot[] = [];
  for (const value of requiredRawChecks) {
    if (!isObject(value)) throw new Error("trusted check run is malformed.");
    const app = isObject(value.app) ? value.app : {};
    const detailsUrl = stringAt(value.details_url, "check.details_url");
    const match = detailsUrl.match(/\/actions\/runs\/(\d+)\/job\/(\d+)/u);
    if (!match) throw new Error("trusted check run is not an Actions job.");
    const associatedRunId = Number(match[1]);
    const associatedJobId = Number(match[2]);
    if (associatedJobId !== value.id) {
      throw new Error("trusted check details URL job identity drifted.");
    }
    const runValue = await jsonFor(
      `${repositoryApi}/actions/runs/${associatedRunId}`,
    );
    const run = normalizeSuccessfulWorkflowRun(runValue);
    const expectedPath =
      value.name === "CI Checks"
        ? ".github/workflows/ci.yml"
        : value.name === "Sites Verify"
          ? ".github/workflows/sites-verify.yml"
          : value.name === "Supabase Verify"
            ? ".github/workflows/supabase-verify.yml"
            : ".github/workflows/veroxa-verify.yml";
    if (
      run.headSha !== mergeRequest.expectedCandidateHead ||
      run.event !== "pull_request" ||
      run.path !== expectedPath ||
      run.repository !== repository ||
      run.headRepository !== repository
    ) {
      throw new Error(`trusted ${String(value.name)} run identity drifted.`);
    }
    const jobsValue = await jsonFor(
      `${repositoryApi}/actions/runs/${run.id}/attempts/${run.runAttempt}/jobs?per_page=100`,
    );
    if (!isObject(jobsValue) || !Array.isArray(jobsValue.jobs)) {
      throw new Error("trusted hosted job collection is malformed.");
    }
    const jobs = jobsValue.jobs.filter(
      (job) => isObject(job) && job.id === value.id,
    );
    if (
      jobs.length !== 1 ||
      !isObject(jobs[0]) ||
      jobs[0].name !== value.name ||
      jobs[0].head_sha !== mergeRequest.expectedCandidateHead ||
      jobs[0].status !== "completed" ||
      jobs[0].conclusion !== "success"
    ) {
      throw new Error(`trusted ${String(value.name)} job identity drifted.`);
    }
    let baseCommit: string;
    let integrationCommit: string;
    let integrationTree: string;
    let attestationArtifactId: number;
    if (value.name === "CI Checks") {
      if (
        run.id !== mergeRequest.checkpoint.runId ||
        run.runAttempt !== mergeRequest.checkpoint.runAttempt ||
        value.id !== mergeRequest.checkpoint.checkRunId
      ) {
        throw new Error("latest CI check is not the pinned checkpoint run.");
      }
      baseCommit = checkpoint.git.baseCommit!;
      integrationCommit = checkpoint.git.checkoutCommit;
      integrationTree = checkpoint.git.checkoutTree;
      attestationArtifactId = mergeRequest.checkpoint.artifactId;
    } else {
      const slug =
        value.name === "Sites Verify"
          ? "sites-verify"
          : value.name === "Supabase Verify"
            ? "supabase-verify"
            : "veroxa-verify";
      const artifactName =
        `${hostedCheckArtifactPrefix}-${slug}-` +
        `${mergeRequest.expectedCandidateHead}-${run.id}-${run.runAttempt}`;
      const artifact = await artifactJson(
        await fetchOneRunArtifact(run.id, artifactName),
        artifactName,
        run.id,
        mergeRequest.expectedCandidateHead,
        "veroxa-hosted-check-attestation.json",
      );
      const attestation = parseHostedCheckAttestation(artifact.value);
      if (
        attestation.workflowName !== value.name ||
        attestation.workflowPath !== expectedPath ||
        attestation.runId !== run.id ||
        attestation.runAttempt !== run.runAttempt ||
        attestation.pullRequestNumber !== mergeRequest.pullRequestNumber ||
        attestation.candidateHead !== mergeRequest.expectedCandidateHead ||
        attestation.baseCommit !== mergeRequest.expectedBaseHead ||
        attestation.candidateTree !== checkpoint.git.candidateTree ||
        attestation.integrationTree !== checkpoint.git.checkoutTree
      ) {
        throw new Error(`trusted ${String(value.name)} attestation drifted.`);
      }
      await verifyIntegrationCommit(
        attestation.integrationCommit,
        attestation.baseCommit,
        attestation.candidateHead,
        attestation.integrationTree,
      );
      baseCommit = attestation.baseCommit;
      integrationCommit = attestation.integrationCommit;
      integrationTree = attestation.integrationTree;
      attestationArtifactId = artifact.id;
    }
    checks.push({
      id: numberAt(value.id, "check.id"),
      name: stringAt(value.name, "check.name"),
      headSha: stringAt(value.head_sha, "check.head_sha"),
      status: stringAt(value.status, "check.status"),
      conclusion:
        value.conclusion === null
          ? null
          : stringAt(value.conclusion, "check.conclusion"),
      appSlug: stringAt(app.slug, "check.app.slug"),
      detailsUrl,
      workflowPath: run.path,
      runId: run.id,
      runAttempt: run.runAttempt,
      pullRequestNumber: mergeRequest.pullRequestNumber,
      baseCommit,
      integrationCommit,
      integrationTree,
      attestationArtifactId,
    });
  }
  return {
    checkpoint,
    checkpointValue,
    checks,
    reviewThreads: await loadReviewThreads(),
    refState,
  };
};

const findControllerEventComment = (
  snapshot: TrustedControllerSnapshot,
  operationId: string,
): GithubIssueCommentSnapshot => {
  const matches = snapshot.comments.filter((comment) => {
    if (
      comment.authorLogin !==
        snapshot.contract.controllerAuthority.commentAuthorLogin ||
      comment.authorId !==
        snapshot.contract.controllerAuthority.commentAuthorId ||
      !comment.body.includes("veroxa-release-transition:v1")
    ) {
      return false;
    }
    try {
      return parseReleaseEventComment(comment.body).evidence.some(
        (item) =>
          item.kind === "controller_operation" && item.digest === operationId,
      );
    } catch {
      return false;
    }
  });
  if (matches.length !== 1) {
    throw new Error(
      "controller operation does not resolve to one event comment.",
    );
  }
  return matches[0]!;
};

const validatePostedComment = (
  value: unknown,
  expectedBody: string,
): GithubIssueCommentSnapshot => {
  const comment = normalizeComment(value);
  if (
    comment.body !== expectedBody ||
    comment.createdAt !== comment.updatedAt ||
    comment.authorLogin !== "github-actions[bot]" ||
    comment.authorId !== 41898282 ||
    comment.authorType !== "Bot" ||
    Math.abs(Date.parse(comment.createdAt) - Date.now()) > 60_000
  ) {
    throw new Error("posted controller comment identity or time drifted.");
  }
  return comment;
};

const postAuthoritativeLedgerComment = async (
  issueNumber: number,
  body: string,
): Promise<GithubIssueCommentSnapshot> =>
  validatePostedComment(
    await postLockedLedgerComment({
      unlock: async () => {
        await responseFor(`${repositoryApi}/issues/${issueNumber}/lock`, {
          method: "DELETE",
        });
      },
      post: () =>
        jsonFor(`${repositoryApi}/issues/${issueNumber}/comments`, {
          method: "POST",
          body: JSON.stringify({ body }),
          headers: { "Content-Type": "application/json" },
        }),
      relock: async () => {
        await responseFor(`${repositoryApi}/issues/${issueNumber}/lock`, {
          method: "PUT",
          body: JSON.stringify({ lock_reason: "resolved" }),
          headers: { "Content-Type": "application/json" },
        });
      },
      assertLocked: async () => {
        const issue = normalizeIssue(
          await jsonFor(`${repositoryApi}/issues/${issueNumber}`),
        );
        if (issue.number !== issueNumber || !issue.locked) {
          throw new Error("trusted controller ledger lock readback drifted.");
        }
      },
    }),
    body,
  );

const assertLockedLedgerIssue = async (
  issueNumber: number,
  expectedBody: string,
): Promise<GithubIssueSnapshot> => {
  const issue = normalizeIssue(
    await jsonFor(`${repositoryApi}/issues/${issueNumber}`),
  );
  if (
    issue.number !== issueNumber ||
    issue.body !== expectedBody ||
    !issue.locked ||
    issue.authorLogin !== "github-actions[bot]" ||
    issue.authorId !== 41898282 ||
    issue.authorType !== "Bot"
  ) {
    throw new Error(
      "successor ledger issue identity, controller ownership, or lock readback drifted.",
    );
  }
  return issue;
};

const matchingSuccessorLedgerIssues = async (
  initializationKey: string,
  trustedAuthor: SuccessorLedgerTrustedAuthor,
): Promise<GithubIssueSnapshot[]> => {
  const matches: GithubIssueSnapshot[] = [];
  for (let page = 1; ; page += 1) {
    const value = await jsonFor(
      `${repositoryApi}/issues?state=all&per_page=100&page=${page}`,
    );
    if (!Array.isArray(value)) {
      throw new Error("successor ledger issue listing is malformed.");
    }
    for (const item of value) {
      if (
        isTrustedSuccessorLedgerMarkerMatch(
          item,
          initializationKey,
          trustedAuthor,
        )
      ) {
        matches.push(normalizeIssue(item));
      }
    }
    if (value.length < 100) return matches;
  }
};

const genesisForInitialization = (
  initializeRequest: TrustedInitializeReleaseRequest,
  occurredAt: string,
): ReturnType<typeof parseReleaseEventComment> =>
  parseReleaseEventComment(
    formatReleaseEventComment({
      schemaVersion: 1,
      recordKind: "veroxa_release_transition",
      releaseId: initializeRequest.releaseId,
      sequence: 0,
      from: null,
      to: "planned",
      status: "WORKING",
      candidateHead: null,
      occurredAt,
      previousEventSha256: null,
      evidence: [
        {
          kind: "release_contract",
          url: `https://github.com/${repository}/blob/${initializeRequest.expectedCandidateHead}/${releaseContractPath}`,
          description:
            "Exact draft v2 seed admitted by the main-sourced successor controller.",
          digest: null,
        },
        {
          kind: "connected_baseline",
          url: `https://github.com/${repository}/issues/${initializeRequest.predecessorLedgerTail.issueNumber}`,
          description:
            "Exact closed predecessor ledger tail was validated before successor genesis.",
          digest: initializeRequest.predecessorLedgerTail.finalEventSha256,
        },
        {
          kind: "controller_operation",
          url: controllerRunUrl,
          description:
            `Pinned controller initialize_release operation ${initializeRequest.operationId} created this ledger genesis.`,
          digest: initializeRequest.operationId,
        },
      ],
      blocker: null,
    }),
  );

const findInitializationGenesis = (
  comments: readonly GithubIssueCommentSnapshot[],
  initializeRequest: TrustedInitializeReleaseRequest,
): GithubIssueCommentSnapshot | null => {
  const matching = comments.filter((comment) => {
    if (
      comment.authorLogin !== "github-actions[bot]" ||
      comment.authorId !== 41898282 ||
      comment.authorType !== "Bot"
    ) {
      return false;
    }
    try {
      const event = parseReleaseEventComment(comment.body);
      return (
        event.releaseId === initializeRequest.releaseId &&
        event.sequence === 0 &&
        event.from === null &&
        event.to === "planned" &&
        event.status === "WORKING" &&
        event.candidateHead === null &&
        event.previousEventSha256 === null &&
        event.evidence.some(
          (evidence) =>
            evidence.kind === "controller_operation" &&
            evidence.digest === initializeRequest.operationId,
        )
      );
    } catch {
      return false;
    }
  });
  if (matching.length > 1) {
    throw new Error(
      "initialize_release found multiple controller genesis comments for one operation.",
    );
  }
  return matching[0] ?? null;
};

const initializationReceiptFromGenesis = async (
  initializeRequest: TrustedInitializeReleaseRequest,
  plan: ReturnType<typeof validateTrustedReleaseInitializationRequest>,
  genesis: GithubIssueCommentSnapshot,
): Promise<SuccessorReleaseInitializationReceipt> => {
  const event = parseReleaseEventComment(genesis.body);
  const operations = event.evidence.filter(
    (evidence) => evidence.kind === "controller_operation",
  );
  if (
    operations.length !== 1 ||
    operations[0]?.digest !== initializeRequest.operationId
  ) {
    throw new Error(
      "successor genesis does not bind one exact initialize_release operation.",
    );
  }
  const match = operations[0].url.match(
    /^https:\/\/github\.com\/farazmunirgohar-vxa\/Veroxa\/actions\/runs\/([1-9][0-9]*)\/attempts\/([1-9][0-9]*)$/u,
  );
  if (!match) {
    throw new Error("successor genesis controller provenance URL is malformed.");
  }
  const genesisRunId = Number(match[1]);
  const genesisRunAttempt = Number(match[2]);
  const provenanceRun = await jsonFor(
    `${repositoryApi}/actions/runs/${genesisRunId}/attempts/${genesisRunAttempt}`,
  );
  const provenanceActor =
    isObject(provenanceRun) && isObject(provenanceRun.actor)
      ? provenanceRun.actor
      : {};
  const provenanceTriggeringActor =
    isObject(provenanceRun) && isObject(provenanceRun.triggering_actor)
      ? provenanceRun.triggering_actor
      : {};
  const provenanceWorkflowSha = isObject(provenanceRun)
    ? stringAt(provenanceRun.head_sha, "genesis controller run head_sha")
    : "";
  if (
    !isObject(provenanceRun) ||
    provenanceRun.id !== genesisRunId ||
    provenanceRun.run_attempt !== genesisRunAttempt ||
    provenanceRun.path !== workflowPath ||
    (provenanceRun.event !== "workflow_dispatch" &&
      provenanceRun.event !== "issue_comment") ||
    !/^[a-f0-9]{40}$/.test(provenanceWorkflowSha) ||
    provenanceActor.login !== repositoryOwner ||
    provenanceActor.id !== 287048686 ||
    provenanceTriggeringActor.login !== repositoryOwner
  ) {
    throw new Error("successor genesis controller-run provenance drifted.");
  }
  const intentArtifactName =
    `${controllerOperationArtifactPrefix}-${initializeRequest.operationId}-` +
    `${genesisRunId}-${genesisRunAttempt}`;
  const intentArtifact = await artifactJson(
    await fetchOneRunArtifact(genesisRunId, intentArtifactName),
    intentArtifactName,
    genesisRunId,
    provenanceWorkflowSha,
    controllerOperationIntentFilename,
  );
  const genesisIntent = parseControllerOperationIntent(intentArtifact.value);
  if (
    genesisIntent.operationId !== initializeRequest.operationId ||
    genesisIntent.requestSha256 !== requestSha256 ||
    genesisIntent.operation !== "initialize_release" ||
    genesisIntent.releaseId !== initializeRequest.releaseId ||
    genesisIntent.expectedCandidateHead !== initializeRequest.expectedCandidateHead ||
    genesisIntent.expectedBaseHead !== initializeRequest.expectedBaseHead ||
    genesisIntent.expectedLedgerTailSha256 !== plan.predecessorTailSha256 ||
    genesisIntent.runId !== genesisRunId ||
    genesisIntent.runAttempt !== genesisRunAttempt ||
    genesisIntent.workflowSha !== provenanceWorkflowSha
  ) {
    throw new Error(
      "successor genesis immutable operation intent does not bind the exact request.",
    );
  }
  return parseSuccessorReleaseInitializationReceipt({
    schemaVersion: 1,
    recordKind: "veroxa_release_initialization",
    state: "seed_pending",
    initializationKey: plan.initializationKey,
    operationId: initializeRequest.operationId,
    requestSha256: genesisIntent.requestSha256,
    draftSha256: plan.draftSha256,
    controllerRunId: genesisRunId,
    controllerRunAttempt: genesisRunAttempt,
    controllerWorkflowSha: provenanceWorkflowSha,
    predecessorReleaseId: initializeRequest.predecessorLedgerTail.releaseId,
    predecessorIssueNumber: initializeRequest.predecessorLedgerTail.issueNumber,
    predecessorTailSha256: plan.predecessorTailSha256,
    seedCandidateHead: initializeRequest.expectedCandidateHead,
    seedBaseHead: initializeRequest.expectedBaseHead,
  });
};

const writeInitializationResult = async (
  initializeRequest: TrustedInitializeReleaseRequest,
  plan: ReturnType<typeof validateTrustedReleaseInitializationRequest>,
  issue: GithubIssueSnapshot,
  genesis: GithubIssueCommentSnapshot,
): Promise<void> => {
  const output = process.env.VEROXA_CONTROLLER_RESULT_OUTPUT;
  if (!output) throw new Error("VEROXA_CONTROLLER_RESULT_OUTPUT is required.");
  const receipt = await initializationReceiptFromGenesis(
    initializeRequest,
    plan,
    genesis,
  );
  writeFileSync(
    output,
    `${JSON.stringify(
      {
        schemaVersion: 1,
        recordKind: "veroxa_controller_operation_result",
        operationId: initializeRequest.operationId,
        operation: "initialize_release",
        releaseId: initializeRequest.releaseId,
        pullRequestNumber: initializeRequest.pullRequestNumber,
        candidateHead: initializeRequest.expectedCandidateHead,
        baseHead: initializeRequest.expectedBaseHead,
        initialization: {
          receipt,
          issueNumber: issue.number,
          issueUrl: issue.url,
          issueBodySha256: sha256(issue.body),
          genesisCommentId: genesis.id,
          genesisEventSha256: releaseEventSha256(
            parseReleaseEventComment(genesis.body),
          ),
        },
      },
      null,
      2,
    )}\n`,
    { encoding: "utf8", mode: 0o600 },
  );
};

const writeResult = (
  operation: "append_event" | "merge",
  state: ReturnType<typeof validateReleaseLedger>,
  comment: GithubIssueCommentSnapshot,
): void => {
  const output = process.env.VEROXA_CONTROLLER_RESULT_OUTPUT;
  if (!output) throw new Error("VEROXA_CONTROLLER_RESULT_OUTPUT is required.");
  writeFileSync(
    output,
    `${JSON.stringify(
      {
        schemaVersion: 1,
        recordKind: "veroxa_controller_operation_result",
        operationId: request.operationId,
        operation,
        releaseId: request.releaseId,
        pullRequestNumber: request.pullRequestNumber,
        candidateHead: request.expectedCandidateHead,
        baseHead: request.expectedBaseHead,
        gate: state.currentGate,
        status: state.status,
        mergeCommit: state.mergeCommit,
        eventSequence: state.lastEvent.sequence,
        eventCommentId: comment.id,
      },
      null,
      2,
    )}\n`,
    { encoding: "utf8", mode: 0o600 },
  );
};

if (request.operation === "initialize_release") {
  const initializationSnapshot = await loadInitializationSnapshot(request);
  const plan = validateTrustedReleaseInitializationRequest(
    request,
    initializationSnapshot,
  );
  const issueBody = renderSuccessorReleaseLedgerBody(
    plan.draft,
    plan.initializationKey,
  );
  const matchingIssues = await matchingSuccessorLedgerIssues(
    plan.initializationKey,
    {
      login:
        initializationSnapshot.candidateContract.controllerAuthority
          .commentAuthorLogin,
      id:
        initializationSnapshot.candidateContract.controllerAuthority
          .commentAuthorId,
      type:
        initializationSnapshot.candidateContract.controllerAuthority
          .commentAuthorType,
    },
  );
  if (matchingIssues.length > 1) {
    throw new Error(
      "initialize_release found competing ledger issues for one immutable initialization key.",
    );
  }
  let issue = matchingIssues[0];
  if (!issue) {
    issue = normalizeIssue(
      await jsonFor(`${repositoryApi}/issues`, {
        method: "POST",
        body: JSON.stringify({
          title: `Release ledger: ${request.releaseId}`,
          body: issueBody,
        }),
        headers: { "Content-Type": "application/json" },
      }),
    );
  }
  if (issue.state !== "open" || issue.body !== issueBody) {
    throw new Error(
      "initialize_release ledger issue is not the exact open immutable successor body.",
    );
  }
  if (!issue.locked) {
    await responseFor(`${repositoryApi}/issues/${issue.number}/lock`, {
      method: "PUT",
      body: JSON.stringify({ lock_reason: "resolved" }),
      headers: { "Content-Type": "application/json" },
    });
  }
  issue = await assertLockedLedgerIssue(issue.number, issueBody);
  let comments = await loadComments(issue.number);
  const trustedTransitionCount = comments.filter((comment) => {
    if (
      comment.authorLogin !== "github-actions[bot]" ||
      comment.authorId !== 41898282 ||
      comment.authorType !== "Bot" ||
      !comment.body.includes("veroxa-release-transition:v1")
    ) {
      return false;
    }
    try {
      parseReleaseEventComment(comment.body);
      return true;
    } catch {
      return false;
    }
  }).length;
  let genesis = findInitializationGenesis(comments, request);
  if (trustedTransitionCount !== (genesis ? 1 : 0)) {
    throw new Error(
      "initialize_release ledger already has a non-genesis trusted transition.",
    );
  }
  if (!genesis) {
    const event = genesisForInitialization(request, new Date().toISOString());
    await postAuthoritativeLedgerComment(
      issue.number,
      formatReleaseEventComment(event),
    );
    issue = await assertLockedLedgerIssue(issue.number, issueBody);
    comments = await loadComments(issue.number);
    genesis = findInitializationGenesis(comments, request);
  }
  if (!genesis) {
    throw new Error(
      "initialize_release did not reconcile its bot-authored genesis comment.",
    );
  }
  if (
    comments.filter((comment) => {
      try {
        return (
          comment.authorLogin === "github-actions[bot]" &&
          comment.authorId === 41898282 &&
          comment.authorType === "Bot" &&
          parseReleaseEventComment(comment.body).releaseId === request.releaseId
        );
      } catch {
        return false;
      }
    }).length !== 1
  ) {
    throw new Error(
      "initialize_release readback does not contain exactly one bot genesis event.",
    );
  }
  await writeInitializationResult(request, plan, issue, genesis);
  console.log(
    `PASS: trusted controller initialized locked successor ledger ${issue.number}.`,
  );
  process.exit(0);
}

if (request.operation === "append_event") {
  let snapshot = await loadSnapshot();
  let applied = trustedAppendAppliedState(request, snapshot);
  if (!applied.applied) {
    const occurredAt = new Date().toISOString();
    const event = materializeTrustedAppendEvent(
      request,
      controllerRunUrl,
      occurredAt,
    );
    const body = validateTrustedAppendRequest(
      request,
      snapshot,
      event,
      occurredAt,
    );
    await postAuthoritativeLedgerComment(
      snapshot.contract.mutableStateAuthority.issueNumber,
      body,
    );
    snapshot = await loadSnapshot();
    applied = trustedAppendAppliedState(request, snapshot);
  }
  if (!applied.applied) {
    throw new Error("trusted append did not become the exact idempotent tail.");
  }
  if (applied.needsIssueClose) {
    await jsonFor(
      `${repositoryApi}/issues/${snapshot.contract.mutableStateAuthority.issueNumber}`,
      {
        method: "PATCH",
        body: JSON.stringify({ state: "closed" }),
        headers: { "Content-Type": "application/json" },
      },
    );
    snapshot = await loadSnapshot();
  }
  const state = validateReleaseLedger(
    snapshot.contract,
    snapshot.issue,
    snapshot.comments,
    request.event.candidateHead,
  );
  const comment = findControllerEventComment(snapshot, request.operationId);
  writeResult("append_event", state, comment);
  console.log(
    `PASS: trusted controller reconciled release event ${state.lastEvent.sequence}.`,
  );
  process.exit(0);
}

const mergeRequest = request as TrustedMergeRequest;
let snapshot = await loadSnapshot();
let appliedMergeEvent = trustedMergeAppliedEvent(mergeRequest, snapshot);
if (!appliedMergeEvent) {
  let evidence = await loadMergeEvidence(mergeRequest, snapshot.pullRequest);
  let refAction: TrustedMergeRefAction = trustedMergeRefAction(
    evidence.refState,
    snapshot.pullRequest.state,
  );
  if (refAction === "reconcile_closed") {
    validateTrustedMergeRecovery(
      mergeRequest,
      snapshot,
      evidence.checkpointValue,
      evidence.checks,
      evidence.reviewThreads,
    );
  } else if (refAction === "write_cas") {
    validateTrustedMergeRequest(
      mergeRequest,
      snapshot,
      evidence.checkpointValue,
      evidence.checks,
      evidence.reviewThreads,
    );
  }

  if (refAction === "write_cas") {
    // Re-fetch every mutable prerequisite immediately before the only ref write.
    snapshot = await loadSnapshot();
    evidence = await loadMergeEvidence(mergeRequest, snapshot.pullRequest);
    refAction = trustedMergeRefAction(
      evidence.refState,
      snapshot.pullRequest.state,
    );
    if (refAction === "write_cas") {
      validateTrustedMergeRequest(
        mergeRequest,
        snapshot,
        evidence.checkpointValue,
        evidence.checks,
        evidence.reviewThreads,
      );
      execFileSync(
        "git",
        [
          "push",
          `--force-with-lease=refs/heads/main:${mergeRequest.expectedBaseHead}`,
          "origin",
          `${evidence.checkpoint.git.checkoutCommit}:refs/heads/main`,
        ],
        {
          cwd: root,
          env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
          stdio: "pipe",
        },
      );
      refAction = "wait_for_reconciliation";
    }
  }
  if (refAction === "wait_for_reconciliation") {
    let mergedSnapshot: TrustedControllerSnapshot | null = null;
    for (let attempt = 1; attempt <= 12; attempt += 1) {
      const candidateSnapshot = await loadSnapshot();
      if (candidateSnapshot.pullRequest.state === "closed") {
        if (
          !candidateSnapshot.pullRequest.merged ||
          candidateSnapshot.pullRequest.mergeCommitSha !==
            evidence.checkpoint.git.checkoutCommit
        ) {
          throw new Error(
            "GitHub closed the pull request with the wrong merge identity.",
          );
        }
        mergedSnapshot = candidateSnapshot;
        break;
      }
      if (attempt < 12) {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 2_000));
      }
    }
    if (!mergedSnapshot) {
      throw new Error(
        "exact ref-CAS is applied but GitHub has not reconciled the PR yet; retry the same operation.",
      );
    }
    snapshot = mergedSnapshot;
  }
  evidence = await loadMergeEvidence(mergeRequest, snapshot.pullRequest);
  if (evidence.refState !== "cas_applied") {
    throw new Error("trusted merge recovery lost the applied ref-CAS state.");
  }
  validateTrustedMergeRecovery(
    mergeRequest,
    snapshot,
    evidence.checkpointValue,
    evidence.checks,
    evidence.reviewThreads,
  );
  const mergeCommit = snapshot.pullRequest.mergeCommitSha;
  if (!mergeCommit) throw new Error("trusted merge commit is missing.");
  const event = mergeEventFor(
    mergeRequest,
    mergeCommit,
    new Date().toISOString(),
    controllerRunUrl,
  );
  const body = validateTrustedMergeEventAppend(
    mergeRequest,
    snapshot,
    event,
    event.occurredAt,
  );
  await postAuthoritativeLedgerComment(
    snapshot.contract.mutableStateAuthority.issueNumber,
    body,
  );
  snapshot = await loadSnapshot();
  appliedMergeEvent = trustedMergeAppliedEvent(mergeRequest, snapshot);
}
if (!appliedMergeEvent) {
  throw new Error(
    "trusted merge event did not become the idempotent live tail.",
  );
}
const mergedState = validateReleaseLedger(
  snapshot.contract,
  snapshot.issue,
  snapshot.comments,
  mergeRequest.expectedCandidateHead,
);
const mergeComment = findControllerEventComment(snapshot, request.operationId);
writeResult("merge", mergedState, mergeComment);
console.log(
  `PASS: trusted controller reconciled exact merge ${mergedState.mergeCommit}.`,
);
