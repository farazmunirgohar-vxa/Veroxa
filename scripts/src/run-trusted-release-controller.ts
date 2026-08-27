import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  hasExactSuccessorPredecessorReservationPrefix,
  classifyTrustedSuccessorLedgerIssue,
  parseSuccessorPredecessorReservationComment,
  parseSuccessorReleaseInitializationReceipt,
  reconcileSuccessorPredecessorReservations,
  renderSuccessorReleaseLedgerBody,
  renderSuccessorPredecessorReservationComment,
  type SuccessorPredecessorReservation,
  type SuccessorReleaseInitializationReceipt,
  type SuccessorLedgerTrustedAuthor,
} from "./successor-release-initialization";
import {
  assertExactTrustedInitializationResult,
  controllerOperationResultFilename,
  parseTrustedVerificationDispatchResult,
} from "./trusted-verification-dispatch-core";
import {
  assertOwnerCommentRoute,
  parseOwnerControllerCommentEnvelope,
} from "./trusted-controller-comment-ingress";
import {
  assertPinnedCheckRun,
  assertPinnedWorkflowRun,
  assertLatestCheckpointRunExtendsFloor,
  durableCheckpointReleaseCandidateHead,
  durableCheckpointWorkflowHead,
  loadStableWorkflowRunIdentities,
  loadSuccessfulAttemptsForRun,
  normalizeSuccessfulWorkflowRun,
  orderUniqueCheckpointRuns,
  validateCheckpointArtifactMetadata,
  type DurableCheckpointPin,
} from "./release-checkpoint-continuity";
import {
  controllerOperationArtifactPrefix,
  controllerOperationIntentFilename,
  isCompletedNonSkippedWorkflowRun,
  parseControllerOperationIntent,
} from "./controller-operation-provenance";
import { postLockedLedgerComment } from "./locked-ledger-comment";
import { isExactCommitAncestorCompare } from "./one-time-controller-install";
import {
  gitCommitTreeShaFromReadback,
  regularGitBlobBytesFromReadback,
  regularGitBlobDescriptorFromReadback,
} from "./git-object-readback";
import { hasReleaseInitializationReceipt } from "./release-controller";
import {
  hostedCheckArtifactPrefix,
  parseHostedCheckAttestation,
} from "./hosted-check-attestation";
import {
  durableCheckpointArtifactPrefix,
  parseReleaseCheckpointEnvelope,
  type ReleaseCheckpointEnvelope,
} from "./release-checkpoint-artifact";
import {
  assertExactReleaseLedgerIssueIdentity,
  formatReleaseEventComment,
  parseReleaseEventComment,
  releaseEventSha256,
  stableJson,
  validateReleaseLedger,
  type GithubIssueCommentSnapshot,
  type GithubIssueSnapshot,
} from "./release-ledger";
import {
  activeMergeQueueRuleCountFromGithubPages,
  assertExactSuccessorOperationBase,
  assertTrustedBoundaryFileUnchanged,
  assertTrustedMergeWorkflowOrigin,
  assertTrustedPullRequestRevisionReadback,
  classifyTrustedMergeRefState,
  deriveTrustedReleaseInitializationIdentity,
  materializeTrustedAppendEvent,
  mergeEventFor,
  parseReleaseContract,
  parseTrustedPullRequestMergeAutomationGraphql,
  parseTrustedRepositoryAllowsAutoMerge,
  parseTrustedRestAutoMergeRequestPresent,
  parseTrustedControllerRequest,
  trustedMergeRefAction,
  trustedAppendAppliedState,
  trustedMergeAppliedEvent,
  validateTrustedMergeEventAppend,
  validateTrustedAppendRequest,
  validateTrustedMergeRecovery,
  validateTrustedMergeRequest,
  validateTrustedReleaseInitializationRequest,
  validateSuccessorInitializationIntent,
  validateSuccessorPredecessorLineage,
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
const repositoryWeb = `https://github.com/${repository}`;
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

const regularGitBlobAtCommit = async (
  commit: string,
  path: string,
  subject: string,
): Promise<Buffer> => {
  if (!/^[a-f0-9]{40}$/.test(commit)) {
    throw new Error(`${subject} commit is malformed.`);
  }
  const commitValue = await jsonFor(`${repositoryApi}/git/commits/${commit}`);
  const treeSha = gitCommitTreeShaFromReadback(commit, commitValue, subject);
  const treeValue = await jsonFor(
    `${repositoryApi}/git/trees/${treeSha}?recursive=1`,
  );
  const descriptor = regularGitBlobDescriptorFromReadback(
    treeSha,
    path,
    treeValue,
    subject,
  );
  return regularGitBlobBytesFromReadback(
    descriptor,
    await jsonFor(`${repositoryApi}/git/blobs/${descriptor.sha}`),
    subject,
  );
};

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
if (
  process.env.VEROXA_CONTROLLER_MODE !== "execute" &&
  process.env.VEROXA_CONTROLLER_MODE !== "repair_locks"
) {
  throw new Error(
    "VEROXA_CONTROLLER_MODE must be prepare, execute, or repair_locks.",
  );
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

const ensureExactContractLedgerLocked = async (
  contract: ReturnType<typeof parseReleaseContract>,
): Promise<GithubIssueSnapshot> => {
  const issueNumber = contract.mutableStateAuthority.issueNumber;
  let issue = normalizeIssue(
    await jsonFor(`${repositoryApi}/issues/${issueNumber}`),
  );
  assertExactReleaseLedgerIssueIdentity(contract, issue);
  if (!issue.locked) {
    await responseFor(`${repositoryApi}/issues/${issueNumber}/lock`, {
      method: "PUT",
      body: JSON.stringify({ lock_reason: "resolved" }),
      headers: { "Content-Type": "application/json" },
    });
    issue = normalizeIssue(
      await jsonFor(`${repositoryApi}/issues/${issueNumber}`),
    );
    assertExactReleaseLedgerIssueIdentity(contract, issue);
  }
  if (!issue.locked) {
    throw new Error(
      "trusted controller could not restore the exact release ledger lock.",
    );
  }
  return issue;
};

const loadCommentsOnce = async (issueNumber: number) => {
  const comments: GithubIssueCommentSnapshot[] = [];
  const seen = new Set<number>();
  for (let page = 1; ; page += 1) {
    if (page > 1_000) {
      throw new Error("GitHub issue comment pagination exceeded its bound.");
    }
    const value = await jsonFor(
      `${repositoryApi}/issues/${issueNumber}/comments?per_page=100&page=${page}`,
    );
    if (!Array.isArray(value)) {
      throw new Error("GitHub issue comment collection is malformed.");
    }
    for (const item of value) {
      const comment = normalizeComment(item);
      if (seen.has(comment.id)) {
        throw new Error(
          "GitHub issue comment pagination returned a duplicate comment.",
        );
      }
      seen.add(comment.id);
      comments.push(comment);
    }
    if (value.length < 100) return comments;
  }
};

const loadComments = async (issueNumber: number) => {
  const first = await loadCommentsOnce(issueNumber);
  const second = await loadCommentsOnce(issueNumber);
  if (stableJson(first) !== stableJson(second)) {
    throw new Error("GitHub issue comment collection changed during readback.");
  }
  return second;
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

interface PullRequestMergeAutomationReadback {
  graphHeadSha: string;
  graphBaseSha: string;
  graphAutoMergeRequestPresent: boolean;
  repositoryAllowsAutoMerge: boolean;
  isInMergeQueue: boolean;
  isMergeQueueEnabled: boolean;
  mergeQueuePresent: boolean;
  mergeQueueEntryPresent: boolean;
  mergeStateStatus: string;
  activeMergeQueueRuleCount: number;
}

const loadActiveMainBranchRulePagesOnce = async (): Promise<unknown[][]> => {
  const pages: unknown[][] = [];
  for (let page = 1; page <= 100; page += 1) {
    const value = await jsonFor(
      `${repositoryApi}/rules/branches/main?per_page=100&page=${page}`,
    );
    if (!Array.isArray(value) || value.length > 100) {
      throw new Error(`active main branch-rule page ${page} is malformed.`);
    }
    pages.push(value);
    if (value.length < 100) return pages;
  }
  throw new Error("active main branch-rule pagination exceeded its bound.");
};

const loadPullRequestMergeAutomation = async (
  pullRequestNumber: number,
): Promise<PullRequestMergeAutomationReadback> => {
  const repositoryValue = await jsonFor(repositoryApi);
  const repositoryAllowsAutoMerge = parseTrustedRepositoryAllowsAutoMerge(
    repositoryValue,
    repository,
  );

  const [owner, name] = repository.split("/");
  const graphValue = await jsonFor(`${apiRoot}/graphql`, {
    method: "POST",
    body: JSON.stringify({
      query:
        "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){nameWithOwner pullRequest(number:$number){number headRefOid baseRefOid autoMergeRequest{enabledAt mergeMethod} isInMergeQueue isMergeQueueEnabled mergeQueue{id} mergeQueueEntry{id state} mergeStateStatus}}}",
      variables: { owner, name, number: pullRequestNumber },
    }),
    headers: { "Content-Type": "application/json" },
  });
  const graphPull = parseTrustedPullRequestMergeAutomationGraphql(
    graphValue,
    repository,
    pullRequestNumber,
  );

  const firstRulePages = await loadActiveMainBranchRulePagesOnce();
  const secondRulePages = await loadActiveMainBranchRulePagesOnce();
  if (stableJson(firstRulePages) !== stableJson(secondRulePages)) {
    throw new Error("active main branch rules changed during readback.");
  }
  return {
    ...graphPull,
    repositoryAllowsAutoMerge,
    activeMergeQueueRuleCount:
      activeMergeQueueRuleCountFromGithubPages(secondRulePages),
  };
};

const normalizePullRequest = async (
  value: unknown,
  mergeAutomation: PullRequestMergeAutomationReadback,
): Promise<TrustedPullRequestSnapshot> => {
  if (!isObject(value)) throw new Error("GitHub pull request is malformed.");
  const head = isObject(value.head) ? value.head : {};
  const base = isObject(value.base) ? value.base : {};
  const headRepo = isObject(head.repo) ? head.repo : {};
  const baseRepo = isObject(base.repo) ? base.repo : {};
  const restAutoMergeRequestPresent =
    parseTrustedRestAutoMergeRequestPresent(value);
  if (
    (value.state !== "open" && value.state !== "closed") ||
    typeof value.draft !== "boolean" ||
    (value.mergeable !== null && typeof value.mergeable !== "boolean") ||
    typeof value.merged !== "boolean"
  ) {
    throw new Error("GitHub pull request state is malformed.");
  }
  const headSha = stringAt(head.sha, "pull.head.sha");
  const baseSha = stringAt(base.sha, "pull.base.sha");
  assertTrustedPullRequestRevisionReadback(
    headSha,
    baseSha,
    mergeAutomation.graphHeadSha,
    mergeAutomation.graphBaseSha,
  );
  let mergeCommitSha: string | null = null;
  let mergeCommitParents: string[] | null = null;
  let mergeCommitTree: string | null = null;
  let mainHead: string | null = null;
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
    mainHead = stringAt(branchCommit.sha, "branch.main.sha");
    if (mainHead === mergeCommitSha) {
      mergeCommitOnBase = true;
    } else {
      const compare = await jsonFor(
        `${repositoryApi}/compare/${mergeCommitSha}...${mainHead}`,
      );
      mergeCommitOnBase = isExactCommitAncestorCompare(
        compare,
        mergeCommitSha,
        mainHead,
      );
    }
  }
  return {
    number: numberAt(value.number, "pull.number"),
    state: value.state,
    draft: value.draft,
    mergeable: value.mergeable,
    restAutoMergeRequestPresent,
    ...mergeAutomation,
    merged: value.merged,
    mergedAt,
    mergeCommitSha,
    mergeCommitParents,
    mergeCommitTree,
    mainHead,
    mergeCommitOnBase,
    headSha,
    headRef: stringAt(head.ref, "pull.head.ref"),
    headRepository: stringAt(headRepo.full_name, "pull.head.repo.full_name"),
    baseSha,
    baseRef: stringAt(base.ref, "pull.base.ref"),
    baseRepository: stringAt(baseRepo.full_name, "pull.base.repo.full_name"),
  };
};

const loadTrustedPullRequestSnapshot = async (
  pullRequestNumber: number,
): Promise<TrustedPullRequestSnapshot> =>
  normalizePullRequest(
    await jsonFor(`${repositoryApi}/pulls/${pullRequestNumber}`),
    await loadPullRequestMergeAutomation(pullRequestNumber),
  );

let loadedCandidateContractSha256: string | null = null;
const releaseContractAtCommit = async (commit: string, subject: string) =>
  parseReleaseContract(
    JSON.parse(
      (
        await regularGitBlobAtCommit(commit, releaseContractPath, subject)
      ).toString("utf8"),
    ),
  );

const validateRuntimeInitializationIntent = async (
  contract: ReturnType<typeof parseReleaseContract>,
  predecessorTail: ReturnType<typeof validateSuccessorPredecessorLineage>,
): Promise<void> => {
  if (!hasReleaseInitializationReceipt(contract)) return;
  const receipt = contract.initialization;
  const loadRunAndIntent = async (input: {
    runId: number;
    runAttempt: number;
    workflowSha: string;
    requireSuccess: boolean;
    subject: string;
  }) => {
    const runValue = await jsonFor(
      `${repositoryApi}/actions/runs/${input.runId}/attempts/${input.runAttempt}`,
    );
    const runActor =
      isObject(runValue) && isObject(runValue.actor) ? runValue.actor : {};
    const runTriggeringActor =
      isObject(runValue) && isObject(runValue.triggering_actor)
        ? runValue.triggering_actor
        : {};
    if (
      !isObject(runValue) ||
      runValue.id !== input.runId ||
      runValue.run_attempt !== input.runAttempt ||
      runValue.path !== contract.controllerAuthority.workflowPath ||
      (runValue.event !== "workflow_dispatch" &&
        runValue.event !== "issue_comment") ||
      runValue.head_sha !== input.workflowSha ||
      !isCompletedNonSkippedWorkflowRun(runValue) ||
      (input.requireSuccess
        ? runValue.conclusion !== "success"
        : false) ||
      runActor.login !== contract.controllerAuthority.dispatcherLogin ||
      runActor.id !== contract.controllerAuthority.dispatcherId ||
      runTriggeringActor.login !== contract.controllerAuthority.dispatcherLogin
    ) {
      throw new Error(`${input.subject} controller-run provenance drifted.`);
    }
    const artifactName =
      `${controllerOperationArtifactPrefix}-${receipt.operationId}-` +
      `${input.runId}-${input.runAttempt}`;
    const artifact = await artifactJson(
      await fetchOneRunArtifact(input.runId, artifactName),
      artifactName,
      input.runId,
      input.workflowSha,
      controllerOperationIntentFilename,
    );
    return parseControllerOperationIntent(artifact.value);
  };
  const genesisIntent = await loadRunAndIntent({
    runId: receipt.genesisControllerRunId,
    runAttempt: receipt.genesisControllerRunAttempt,
    workflowSha: receipt.genesisControllerWorkflowSha,
    requireSuccess: false,
    subject: "successor initialization genesis-origin",
  });
  const finalizerIntent = await loadRunAndIntent({
    runId: receipt.controllerRunId,
    runAttempt: receipt.controllerRunAttempt,
    workflowSha: receipt.controllerWorkflowSha,
    requireSuccess: true,
    subject: "successor initialization finalizer",
  });
  validateSuccessorInitializationIntent(
    contract,
    predecessorTail,
    genesisIntent,
    finalizerIntent,
  );

  const resultArtifactName =
    `veroxa-controller-result-v1-${receipt.operationId}-` +
    `${receipt.controllerRunId}-${receipt.controllerRunAttempt}`;
  const resultArtifact = await artifactJson(
    await fetchOneRunArtifact(receipt.controllerRunId, resultArtifactName),
    resultArtifactName,
    receipt.controllerRunId,
    receipt.controllerWorkflowSha,
    controllerOperationResultFilename,
  );
  assertExactTrustedInitializationResult(
    parseTrustedVerificationDispatchResult(resultArtifact.value),
    {
      operationId: receipt.operationId,
      releaseId: contract.releaseId,
      pullRequestNumber:
        contract.connectedSystems.github.pullRequestNumber,
      candidateHead: receipt.seedCandidateHead,
      baseHead: receipt.seedBaseHead,
      receipt,
      issueNumber: contract.mutableStateAuthority.issueNumber,
      issueUrl: contract.mutableStateAuthority.url,
      issueBodySha256: contract.mutableStateAuthority.issueBodySha256,
      genesisCommentId: contract.mutableStateAuthority.genesisCommentId,
      genesisEventSha256: contract.mutableStateAuthority.genesisEventSha256,
    },
  );
};

const validateRuntimeSuccessorLineage = async (
  contract: ReturnType<typeof parseReleaseContract>,
  operationBaseHead: string,
): Promise<void> => {
  if (!hasReleaseInitializationReceipt(contract)) return;
  assertExactSuccessorOperationBase(contract, operationBaseHead);
  const baseContract = await releaseContractAtCommit(
    operationBaseHead,
    "controller operation base release contract",
  );
  if (baseContract.releaseId !== contract.initialization.predecessorReleaseId) {
    throw new Error(
      "successor controller operation base no longer carries its direct predecessor release.",
    );
  }
  const predecessor = baseContract;
  const predecessorIssue = await ensureExactContractLedgerLocked(predecessor);
  const predecessorTail = validateSuccessorPredecessorLineage(
    contract,
    predecessor,
    predecessorIssue,
    await loadComments(predecessor.mutableStateAuthority.issueNumber),
  );
  await validateRuntimeInitializationIntent(contract, predecessorTail);
};

const loadSnapshot = async (): Promise<TrustedControllerSnapshot> => {
  const pullRequest = await loadTrustedPullRequestSnapshot(
    request.pullRequestNumber,
  );
  const contractBytes = await regularGitBlobAtCommit(
    request.expectedCandidateHead,
    releaseContractPath,
    "candidate release contract",
  );
  loadedCandidateContractSha256 = sha256(contractBytes);
  const contract = parseReleaseContract(
    JSON.parse(contractBytes.toString("utf8")),
  );
  if (request.operation === "merge") {
    assertTrustedMergeWorkflowOrigin(workflowSha, request);
  } else if (pullRequest.merged && pullRequest.mainHead !== workflowSha) {
    throw new Error(
      "postmerge controller workflow no longer equals the exact live main head.",
    );
  }
  await validateRuntimeSuccessorLineage(contract, request.expectedBaseHead);
  const issueNumber = contract.mutableStateAuthority.issueNumber;
  const issue = await ensureExactContractLedgerLocked(contract);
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
  const pullRequest = await loadTrustedPullRequestSnapshot(
    initializeRequest.pullRequestNumber,
  );
  const candidateContract = parseReleaseContract(
    JSON.parse(
      (
        await regularGitBlobAtCommit(
          initializeRequest.expectedCandidateHead,
          releaseContractPath,
          "successor seed contract",
        )
      ).toString("utf8"),
    ),
  );
  const localContractMode = runGit([
    "ls-tree",
    workflowSha,
    "--",
    releaseContractPath,
  ]).split(/\s+/u)[0];
  if (localContractMode !== "100644") {
    throw new Error(
      "predecessor release contract must be one regular tracked blob.",
    );
  }
  const predecessorContract = parseReleaseContract(
    JSON.parse(
      runGitBuffer(["show", `${workflowSha}:${releaseContractPath}`]).toString(
        "utf8",
      ),
    ),
  );
  const predecessorIssue =
    await ensureExactContractLedgerLocked(predecessorContract);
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

const canonicalCiJobConclusion = async (
  run: ReturnType<typeof normalizeSuccessfulWorkflowRun>,
): Promise<"success" | "skipped"> => {
  const value = await jsonFor(
    `${repositoryApi}/actions/runs/${run.id}/attempts/${run.runAttempt}/jobs?per_page=100`,
  );
  if (
    !isObject(value) ||
    !Array.isArray(value.jobs) ||
    value.jobs.length !== 1
  ) {
    throw new Error(`canonical CI run ${run.id} job collection is malformed.`);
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
    throw new Error(`canonical CI run ${run.id} job identity drifted.`);
  }
  return job.conclusion;
};

interface InitializationCheckpointContinuityIdentity {
  runId: number;
  runAttempt: number;
  artifactId: number;
  artifactDigest: string;
  workflowHead: string;
  contractSha256: string;
  ledgerTailSha256: string;
}

let boundInitializationCheckpointContinuity:
  | InitializationCheckpointContinuityIdentity
  | null = null;

const validateInitializationCheckpointContinuity = async (
  initializeRequest: TrustedInitializeReleaseRequest,
  snapshot: Awaited<ReturnType<typeof loadInitializationSnapshot>>,
): Promise<InitializationCheckpointContinuityIdentity> => {
  const predecessor = snapshot.predecessorContract;
  const highWater =
    predecessor.mutableStateAuthority.durableCheckpointHighWater;
  if (!highWater) {
    throw new Error(
      "initialize_release predecessor lacks a durable checkpoint high-water.",
    );
  }
  const pinnedRun = assertPinnedWorkflowRun(
    await jsonFor(
      `${repositoryApi}/actions/runs/${highWater.runId}/attempts/${highWater.runAttempt}`,
    ),
    highWater,
    repository,
  );
  assertPinnedCheckRun(
    await jsonFor(`${repositoryApi}/check-runs/${highWater.checkRunId}`),
    highWater,
  );

  const cutoff = Date.parse(
    predecessor.mutableStateAuthority.durablePrefixAnchor
      .checkpointContinuityStartedAt,
  );
  const successfulRuns: ReturnType<typeof normalizeSuccessfulWorkflowRun>[] = [];
  const workflowRuns = await loadStableWorkflowRunIdentities((page) =>
    jsonFor(
      `${repositoryApi}/actions/workflows/ci.yml/runs?per_page=100&page=${page}`,
    ),
  );
  for (const run of workflowRuns) {
    if (run.status !== "completed") continue;
    if (Date.parse(run.createdAt) < cutoff) continue;
    successfulRuns.push(
      ...(await loadSuccessfulAttemptsForRun(
        run.id,
        run.latestAttempt,
        (attempt) =>
          `${repositoryApi}/actions/runs/${run.id}/attempts/${attempt}`,
        jsonFor,
      )),
    );
  }
  let latestSuccessful:
    | ReturnType<typeof normalizeSuccessfulWorkflowRun>
    | undefined;
  const attemptKeys = new Set<string>();
  for (const run of successfulRuns) {
    const key = `${run.id}:${run.runAttempt}`;
    if (attemptKeys.has(key)) {
      throw new Error(
        "predecessor CI readback returned a duplicate workflow attempt.",
      );
    }
    attemptKeys.add(key);
  }
  for (const run of orderUniqueCheckpointRuns(successfulRuns)) {
    if (
      run.path !== ".github/workflows/ci.yml" ||
      run.repository !== repository ||
      run.headRepository !== repository
    ) {
      throw new Error(`successful CI run ${run.id} is not canonical.`);
    }
    if ((await canonicalCiJobConclusion(run)) === "success") {
      latestSuccessful = run;
      break;
    }
  }
  if (!latestSuccessful) {
    throw new Error(
      "predecessor has no successful canonical CI checkpoint attempt.",
    );
  }
  assertLatestCheckpointRunExtendsFloor(latestSuccessful, highWater);
  const pinnedAttemptKey = `${highWater.runId}:${highWater.runAttempt}`;
  if (
    !attemptKeys.has(pinnedAttemptKey) ||
    (await canonicalCiJobConclusion(pinnedRun)) !== "success"
  ) {
    throw new Error(
      "predecessor durable checkpoint floor is absent from the stable successful CI history.",
    );
  }
  const pinnedArtifactName =
    `${durableCheckpointArtifactPrefix}-${predecessor.releaseId}-` +
    `${pinnedRun.headSha}-${pinnedRun.id}-${pinnedRun.runAttempt}`;
  if (
    pinnedArtifactName !== highWater.artifactName ||
    pinnedRun.headSha !== durableCheckpointWorkflowHead(highWater)
  ) {
    throw new Error("predecessor durable checkpoint artifact name drifted.");
  }
  const validateCheckpointForRun = async (
    run: ReturnType<typeof normalizeSuccessfulWorkflowRun>,
    pin: typeof highWater | null,
  ) => {
    const artifactName =
      `${durableCheckpointArtifactPrefix}-${predecessor.releaseId}-` +
      `${run.headSha}-${run.id}-${run.runAttempt}`;
    const artifactValue = pin
      ? await jsonFor(`${repositoryApi}/actions/artifacts/${pin.artifactId}`)
      : await fetchOneRunArtifact(run.id, artifactName);
    validateCheckpointArtifactMetadata(
      artifactValue,
      run,
      artifactName,
      pin,
    );
    const artifact = await artifactJson(
      artifactValue,
      artifactName,
      run.id,
      run.headSha,
      "veroxa-release-checkpoint.json",
    );
    const checkpoint = parseReleaseCheckpointEnvelope(artifact.value);
    const exactRunContractSha256 = sha256(
      await regularGitBlobAtCommit(
        run.headSha,
        releaseContractPath,
        `predecessor checkpoint run ${run.id}`,
      ),
    );
    const runContractSha256 = pin
      ? pin.contractSha256
      : exactRunContractSha256;
    if (
      checkpoint.releaseId !== predecessor.releaseId ||
      checkpoint.ledgerUrl !== predecessor.mutableStateAuthority.url ||
      checkpoint.contractPath !== releaseContractPath ||
      checkpoint.contractSha256 !== runContractSha256 ||
      (pin !== null && pin.contractSha256 !== exactRunContractSha256) ||
      checkpoint.admission.repository !== repository ||
      checkpoint.admission.workflowPath !== run.path ||
      checkpoint.admission.runId !== run.id ||
      checkpoint.admission.runAttempt !== run.runAttempt ||
      checkpoint.admission.eventName !== run.event ||
      checkpoint.admission.workflowHead !== run.headSha ||
      checkpoint.admission.pullRequestNumber !==
        predecessor.connectedSystems.github.pullRequestNumber ||
      stableJson(checkpoint.review) !== stableJson(predecessor.review) ||
      stableJson(checkpoint.authorityContract) !==
        stableJson(predecessor.authorityContract) ||
      stableJson(checkpoint.externalActionLocks) !==
        stableJson(predecessor.externalActionLocks) ||
      (pin !== null &&
        (artifact.id !== pin.artifactId ||
          artifact.digest !== pin.artifactDigest ||
          checkpoint.ledgerTail.eventCount !== pin.eventCount ||
          checkpoint.ledgerTail.finalCommentId !== pin.finalCommentId ||
          checkpoint.ledgerTail.finalEventSha256 !==
            pin.finalEventSha256 ||
          checkpoint.ledgerTail.candidateHead !==
            durableCheckpointReleaseCandidateHead(pin)))
    ) {
      throw new Error(
        "predecessor durable checkpoint does not match its immutable release identity.",
      );
    }
    validateReleaseLedger(
      predecessor,
      snapshot.predecessorIssue,
      snapshot.predecessorComments,
      null,
      initializeRequest.predecessorLedgerTail,
      checkpoint.ledgerTail,
    );
    return {
      checkpoint,
      artifactId: artifact.id,
      artifactDigest: artifact.digest,
      contractSha256: runContractSha256,
    };
  };
  const pinnedCheckpointResult = await validateCheckpointForRun(
    pinnedRun,
    highWater,
  );
  const latestIsPinned =
    latestSuccessful.id === pinnedRun.id &&
    latestSuccessful.runAttempt === pinnedRun.runAttempt;
  const latestCheckpointResult = latestIsPinned
    ? pinnedCheckpointResult
    : await validateCheckpointForRun(latestSuccessful, null);
  if (
    latestCheckpointResult.checkpoint.ledgerTail.eventCount <
    pinnedCheckpointResult.checkpoint.ledgerTail.eventCount
  ) {
    throw new Error(
      "latest predecessor checkpoint regressed behind the durable checkpoint floor.",
    );
  }
  const continuity: InitializationCheckpointContinuityIdentity = {
    runId: latestSuccessful.id,
    runAttempt: latestSuccessful.runAttempt,
    artifactId: latestCheckpointResult.artifactId,
    artifactDigest: latestCheckpointResult.artifactDigest,
    workflowHead: latestSuccessful.headSha,
    contractSha256: latestCheckpointResult.contractSha256,
    ledgerTailSha256: sha256(
      stableJson(latestCheckpointResult.checkpoint.ledgerTail),
    ),
  };
  if (
    boundInitializationCheckpointContinuity !== null &&
    stableJson(boundInitializationCheckpointContinuity) !==
      stableJson(continuity)
  ) {
    throw new Error(
      "latest predecessor checkpoint changed after initialize_release admission.",
    );
  }
  boundInitializationCheckpointContinuity = continuity;
  return continuity;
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
  "scripts/src/one-time-controller-install.ts",
  "scripts/src/release-checkpoint-continuity.ts",
  "scripts/src/resolve-prior-release-checkpoint.ts",
  "scripts/src/stable-github-comments.ts",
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
  const main = runGit([
    "rev-parse",
    "refs/remotes/origin/veroxa-controller-main",
  ]);
  const integrationOnMain = main === checkpoint.git.checkoutCommit;
  const refState = classifyTrustedMergeRefState({
    mainHead: main,
    expectedBaseHead: mergeRequest.expectedBaseHead,
    integrationCommit: checkpoint.git.checkoutCommit,
    integrationOnMain,
    pullRequest,
  });
  if (refState === "pre_cas") {
    // Before the irreversible ref write, both mutable GitHub refs must still
    // attest to the exact candidate and synthetic integration commit.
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
    const candidate = runGit([
      "rev-parse",
      "refs/remotes/origin/veroxa-controller-candidate",
    ]);
    if (candidate !== mergeRequest.expectedCandidateHead) {
      throw new Error("trusted merge candidate ref drifted.");
    }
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
    const exactPullRequestMerge = runGit([
      "rev-parse",
      "refs/remotes/origin/veroxa-controller-pr-merge",
    ]);
    if (exactPullRequestMerge !== checkpoint.git.checkoutCommit) {
      throw new Error("trusted pull-request integration ref drifted.");
    }
  } else {
    // After CAS, main's integration object is immutable authority. Its second
    // parent retains the exact candidate even if GitHub auto-deleted the named
    // source branch while reconciling the PR.
    const integrationParents = runGit([
      "rev-list",
      "--parents",
      "-n",
      "1",
      checkpoint.git.checkoutCommit,
    ])
      .split(/\s+/u)
      .slice(1);
    if (
      integrationParents.length !== 2 ||
      integrationParents[0] !== mergeRequest.expectedBaseHead ||
      integrationParents[1] !== mergeRequest.expectedCandidateHead
    ) {
      throw new Error(
        "post-CAS main does not retain the exact base and candidate parents.",
      );
    }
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
    assertTrustedBoundaryFileUnchanged(
      path,
      readAt(candidate, path),
      readAt(workflowSha, path),
    );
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
    issue.url !== `${repositoryWeb}/issues/${issueNumber}` ||
    issue.state !== "open" ||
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

const ensureExactOpenLockedIssue = async (
  issueNumber: number,
  expectedBody: string,
): Promise<GithubIssueSnapshot> => {
  let issue = normalizeIssue(
    await jsonFor(`${repositoryApi}/issues/${issueNumber}`),
  );
  if (
    issue.number !== issueNumber ||
    issue.url !== `${repositoryWeb}/issues/${issueNumber}` ||
    issue.state !== "open" ||
    issue.body !== expectedBody ||
    issue.authorLogin !== "github-actions[bot]" ||
    issue.authorId !== 41898282 ||
    issue.authorType !== "Bot"
  ) {
    throw new Error("successor ledger issue drifted before lock admission.");
  }
  if (!issue.locked) {
    let firstLockFailed = false;
    try {
      await responseFor(`${repositoryApi}/issues/${issueNumber}/lock`, {
        method: "PUT",
        body: JSON.stringify({ lock_reason: "resolved" }),
        headers: { "Content-Type": "application/json" },
      });
    } catch {
      firstLockFailed = true;
    }
    issue = normalizeIssue(
      await jsonFor(`${repositoryApi}/issues/${issueNumber}`),
    );
    if (!issue.locked) {
      await responseFor(`${repositoryApi}/issues/${issueNumber}/lock`, {
        method: "PUT",
        body: JSON.stringify({ lock_reason: "resolved" }),
        headers: { "Content-Type": "application/json" },
      });
    } else if (firstLockFailed) {
      console.warn(
        "trusted controller reconciled an ambiguous successor-ledger lock response.",
      );
    }
  }
  return assertLockedLedgerIssue(issueNumber, expectedBody);
};

const matchingSuccessorLedgerIssues = async (
  releaseId: string,
  initializationKey: string,
  predecessorTailSha256: string,
  trustedAuthor: SuccessorLedgerTrustedAuthor,
): Promise<{
  initializationMatches: GithubIssueSnapshot[];
  predecessorMatches: GithubIssueSnapshot[];
  suspiciousMatches: GithubIssueSnapshot[];
}> => {
  const loadOnce = async () => {
    const initializationMatches = new Map<number, GithubIssueSnapshot>();
    const predecessorMatches = new Map<number, GithubIssueSnapshot>();
    const suspiciousMatches = new Map<number, GithubIssueSnapshot>();
    const collection: unknown[] = [];
    const seenIds = new Set<number>();
    const seenNumbers = new Set<number>();
    let priorNumber = 0;
    for (let page = 1; ; page += 1) {
      if (page > 1_000) {
        throw new Error("successor ledger issue pagination exceeded its bound.");
      }
      const value = await jsonFor(
        `${repositoryApi}/issues?state=all&sort=created&direction=asc&per_page=100&page=${page}`,
      );
      if (!Array.isArray(value)) {
        throw new Error("successor ledger issue listing is malformed.");
      }
      for (const item of value) {
        if (!isObject(item)) {
          throw new Error("successor ledger issue list item is malformed.");
        }
        const id = numberAt(item.id, "successor issue list item.id");
        const number = numberAt(
          item.number,
          "successor issue list item.number",
        );
        if (
          seenIds.has(id) ||
          seenNumbers.has(number) ||
          number <= priorNumber
        ) {
          throw new Error(
            "successor ledger issue pagination returned a duplicate or reordered item.",
          );
        }
        seenIds.add(id);
        seenNumbers.add(number);
        priorNumber = number;
        const itemUser = isObject(item.user) ? item.user : {};
        const title = stringAt(item.title, "successor issue list item.title");
        const body = stringAt(item.body, "successor issue list item.body");
        collection.push({
          id,
          number,
          createdAt: item.created_at,
          updatedAt: item.updated_at,
          state: item.state,
          locked: item.locked,
          title,
          body,
          authorLogin: itemUser.login,
          authorId: itemUser.id,
          authorType: itemUser.type,
          pullRequest: isObject(item.pull_request),
        });
        const classification = classifyTrustedSuccessorLedgerIssue(
          item,
          releaseId,
          initializationKey,
          predecessorTailSha256,
          trustedAuthor,
        );
        if (
          classification.initializationMatch ||
          classification.predecessorMatch
        ) {
          const issue = normalizeIssue(item);
          if (classification.initializationMatch)
            initializationMatches.set(issue.number, issue);
          if (classification.predecessorMatch)
            predecessorMatches.set(issue.number, issue);
        }
        if (classification.suspicious) {
          const issue = normalizeIssue(item);
          suspiciousMatches.set(issue.number, issue);
        }
      }
      if (value.length < 100) {
        return {
          collectionSha256: sha256(stableJson(collection)),
          initializationMatches: [...initializationMatches.values()],
          predecessorMatches: [...predecessorMatches.values()],
          suspiciousMatches: [...suspiciousMatches.values()],
        };
      }
    }
  };
  const first = await loadOnce();
  const second = await loadOnce();
  if (
    first.collectionSha256 !== second.collectionSha256 ||
    stableJson(first.initializationMatches) !==
      stableJson(second.initializationMatches) ||
    stableJson(first.predecessorMatches) !==
      stableJson(second.predecessorMatches) ||
    stableJson(first.suspiciousMatches) !==
      stableJson(second.suspiciousMatches)
  ) {
    throw new Error("successor ledger issue collection changed during readback.");
  }
  return {
    initializationMatches: second.initializationMatches,
    predecessorMatches: second.predecessorMatches,
    suspiciousMatches: second.suspiciousMatches,
  };
};

const initializationPlanIdentity = (
  plan: ReturnType<typeof validateTrustedReleaseInitializationRequest>,
): string =>
  stableJson({
    draftSha256: plan.draftSha256,
    initializationKey: plan.initializationKey,
    predecessorTailSha256: plan.predecessorTailSha256,
  });

const revalidateInitializationRoute = async (
  initializeRequest: TrustedInitializeReleaseRequest,
  expectedPlan: ReturnType<typeof validateTrustedReleaseInitializationRequest>,
  verifyCheckpointContinuity = false,
  expectedReservation?: GithubIssueCommentSnapshot,
) => {
  const snapshot = await loadInitializationSnapshot(initializeRequest);
  const plan = validateTrustedReleaseInitializationRequest(
    initializeRequest,
    snapshot,
  );
  if (
    initializationPlanIdentity(plan) !==
    initializationPlanIdentity(expectedPlan)
  ) {
    throw new Error(
      "initialize_release route changed during controller execution.",
    );
  }
  if (verifyCheckpointContinuity) {
    await validateInitializationCheckpointContinuity(
      initializeRequest,
      snapshot,
    );
  }
  if (expectedReservation) {
    assertPinnedPredecessorReservation(
      snapshot,
      predecessorReservationFor(initializeRequest, expectedPlan),
      expectedReservation,
    );
  }
  return snapshot;
};

const predecessorReservationFor = (
  initializeRequest: TrustedInitializeReleaseRequest,
  plan: ReturnType<typeof validateTrustedReleaseInitializationRequest>,
): SuccessorPredecessorReservation => ({
  schemaVersion: 1,
  recordKind: "veroxa_successor_predecessor_reservation",
  predecessorTailSha256: plan.predecessorTailSha256,
  initializationKey: plan.initializationKey,
  operationId: initializeRequest.operationId,
  releaseId: initializeRequest.releaseId,
  pullRequestNumber: initializeRequest.pullRequestNumber,
  seedCandidateHead: initializeRequest.expectedCandidateHead,
  seedBaseHead: initializeRequest.expectedBaseHead,
});

const trustedPredecessorReservationComments = (
  snapshot: Awaited<ReturnType<typeof loadInitializationSnapshot>>,
): {
  comment: GithubIssueCommentSnapshot;
  reservation: SuccessorPredecessorReservation;
}[] => {
  const authority = snapshot.predecessorContract.controllerAuthority;
  return snapshot.predecessorComments.flatMap((comment) => {
    if (
      comment.authorLogin !== authority.commentAuthorLogin ||
      comment.authorId !== authority.commentAuthorId ||
      comment.authorType !== authority.commentAuthorType ||
      !hasExactSuccessorPredecessorReservationPrefix(comment.body)
    ) {
      return [];
    }
    if (comment.createdAt !== comment.updatedAt) {
      throw new Error("successor predecessor reservation comment was edited.");
    }
    return [
      {
        comment,
        reservation: parseSuccessorPredecessorReservationComment(comment.body),
      },
    ];
  });
};

const exactPredecessorReservationComment = (
  snapshot: Awaited<ReturnType<typeof loadInitializationSnapshot>>,
  expected: SuccessorPredecessorReservation,
): GithubIssueCommentSnapshot | null => {
  const candidates = trustedPredecessorReservationComments(snapshot);
  const state = reconcileSuccessorPredecessorReservations(
    candidates.map(({ reservation }) => reservation),
    expected,
  );
  if (state === "vacant") return null;
  if (candidates.length !== 1 || !candidates[0]) {
    throw new Error("predecessor reservation did not reconcile exactly once.");
  }
  return candidates[0].comment;
};

const assertPinnedPredecessorReservation = (
  snapshot: Awaited<ReturnType<typeof loadInitializationSnapshot>>,
  expected: SuccessorPredecessorReservation,
  pinned: GithubIssueCommentSnapshot,
): GithubIssueCommentSnapshot => {
  const exact = exactPredecessorReservationComment(snapshot, expected);
  const idMatches = snapshot.predecessorComments.filter(
    (comment) => comment.id === pinned.id,
  );
  if (
    !exact ||
    exact.id !== pinned.id ||
    idMatches.length !== 1 ||
    stableJson(exact) !== stableJson(pinned) ||
    exact.createdAt !== exact.updatedAt ||
    sha256(exact.body) !== sha256(pinned.body)
  ) {
    throw new Error(
      "successor predecessor reservation disappeared or changed after admission.",
    );
  }
  return exact;
};

const ensurePredecessorReservation = async (
  initializeRequest: TrustedInitializeReleaseRequest,
  plan: ReturnType<typeof validateTrustedReleaseInitializationRequest>,
  initialSnapshot: Awaited<ReturnType<typeof loadInitializationSnapshot>>,
): Promise<GithubIssueCommentSnapshot> => {
  const expected = predecessorReservationFor(initializeRequest, plan);
  const existing = exactPredecessorReservationComment(initialSnapshot, expected);
  if (existing) return existing;
  await revalidateInitializationRoute(initializeRequest, plan, true);
  const body = renderSuccessorPredecessorReservationComment(expected);
  let posted: GithubIssueCommentSnapshot | null = null;
  try {
    posted = await postAuthoritativeLedgerComment(
      initializeRequest.predecessorLedgerTail.issueNumber,
      body,
    );
  } catch (error) {
    const reconciled = await revalidateInitializationRoute(
      initializeRequest,
      plan,
      true,
    );
    if (!exactPredecessorReservationComment(reconciled, expected)) throw error;
  }
  const readback = await revalidateInitializationRoute(
    initializeRequest,
    plan,
    true,
  );
  const exact = exactPredecessorReservationComment(readback, expected);
  if (!exact || (posted !== null && exact.id !== posted.id)) {
    throw new Error("successor predecessor reservation readback is missing.");
  }
  return exact;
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
          description: `Pinned controller initialize_release operation ${initializeRequest.operationId} created this ledger genesis.`,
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
  reservation: GithubIssueCommentSnapshot,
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
    throw new Error(
      "successor genesis controller provenance URL is malformed.",
    );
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
    genesisIntent.expectedCandidateHead !==
      initializeRequest.expectedCandidateHead ||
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
  const finalizerIntentArtifactName =
    `${controllerOperationArtifactPrefix}-${initializeRequest.operationId}-` +
    `${runId}-${runAttempt}`;
  const finalizerIntentArtifact = await artifactJson(
    await fetchOneRunArtifact(runId, finalizerIntentArtifactName),
    finalizerIntentArtifactName,
    runId,
    workflowSha,
    controllerOperationIntentFilename,
  );
  const finalizerIntent = parseControllerOperationIntent(
    finalizerIntentArtifact.value,
  );
  if (
    stableJson(finalizerIntent) !== stableJson(intent) ||
    finalizerIntent.operationId !== genesisIntent.operationId ||
    finalizerIntent.requestSha256 !== genesisIntent.requestSha256
  ) {
    throw new Error(
      "successor finalizer intent does not match the immutable genesis request.",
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
    controllerRunId: runId,
    controllerRunAttempt: runAttempt,
    controllerWorkflowSha: workflowSha,
    genesisControllerRunId: genesisRunId,
    genesisControllerRunAttempt: genesisRunAttempt,
    genesisControllerWorkflowSha: provenanceWorkflowSha,
    predecessorReleaseId: initializeRequest.predecessorLedgerTail.releaseId,
    predecessorIssueNumber: initializeRequest.predecessorLedgerTail.issueNumber,
    predecessorTailSha256: plan.predecessorTailSha256,
    predecessorReservationCommentId: reservation.id,
    predecessorReservationSha256: sha256(reservation.body),
    seedCandidateHead: initializeRequest.expectedCandidateHead,
    seedBaseHead: initializeRequest.expectedBaseHead,
  });
};

const writeInitializationResult = async (
  initializeRequest: TrustedInitializeReleaseRequest,
  issue: GithubIssueSnapshot,
  genesis: GithubIssueCommentSnapshot,
  receipt: SuccessorReleaseInitializationReceipt,
): Promise<void> => {
  const output = process.env.VEROXA_CONTROLLER_RESULT_OUTPUT;
  if (!output) throw new Error("VEROXA_CONTROLLER_RESULT_OUTPUT is required.");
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

const repairExactControllerLedgerLocks = async (): Promise<void> => {
  if (request.operation === "initialize_release") {
    const predecessorContract = await releaseContractAtCommit(
      request.expectedBaseHead,
      "lock-repair predecessor release contract",
    );
    await ensureExactContractLedgerLocked(predecessorContract);
    const candidateContract = await releaseContractAtCommit(
      request.expectedCandidateHead,
      "lock-repair successor seed contract",
    );
    const plan = deriveTrustedReleaseInitializationIdentity(
      request,
      predecessorContract,
      candidateContract,
    );
    const matches = await matchingSuccessorLedgerIssues(
      request.releaseId,
      plan.initializationKey,
      plan.predecessorTailSha256,
      {
        login: candidateContract.controllerAuthority.commentAuthorLogin,
        id: candidateContract.controllerAuthority.commentAuthorId,
        type: candidateContract.controllerAuthority.commentAuthorType,
      },
    );
    const expectedBody = renderSuccessorReleaseLedgerBody(
      plan.draft,
      plan.initializationKey,
      plan.predecessorTailSha256,
    );
    const exactIssues = [
      ...matches.initializationMatches,
      ...matches.predecessorMatches,
    ].filter(
      (issue, index, all) =>
        issue.body === expectedBody &&
        all.findIndex((candidate) => candidate.number === issue.number) ===
          index,
    );
    if (exactIssues.length === 1) {
      await ensureExactOpenLockedIssue(exactIssues[0]!.number, expectedBody);
    }
    const suspiciousDrift = matches.suspiciousMatches.filter(
      (issue) =>
        exactIssues.length !== 1 || issue.number !== exactIssues[0]!.number,
    );
    if (
      matches.initializationMatches.length > 1 ||
      matches.predecessorMatches.length > 1 ||
      exactIssues.length > 1 ||
      suspiciousDrift.length > 0
    ) {
      throw new Error(
        "lock repair found competing trusted successor issue claims.",
      );
    }
    const initializationIssue = matches.initializationMatches[0];
    const predecessorIssue = matches.predecessorMatches[0];
    if (
      (initializationIssue && !predecessorIssue) ||
      (!initializationIssue && predecessorIssue) ||
      (initializationIssue &&
        predecessorIssue &&
        initializationIssue.number !== predecessorIssue.number)
    ) {
      throw new Error("lock repair found a split successor issue claim.");
    }
    const issue = initializationIssue ?? predecessorIssue;
    if (issue && exactIssues.length === 0) {
      await ensureExactOpenLockedIssue(
        issue.number,
        expectedBody,
      );
    }
    console.log("PASS: restored every exact initialize_release ledger lock.");
    return;
  }
  const contract = await releaseContractAtCommit(
    request.expectedCandidateHead,
    "lock-repair candidate release contract",
  );
  if (hasReleaseInitializationReceipt(contract)) {
    const predecessorContract = await releaseContractAtCommit(
      request.expectedBaseHead,
      "lock-repair successor predecessor contract",
    );
    await ensureExactContractLedgerLocked(predecessorContract);
  }
  await ensureExactContractLedgerLocked(contract);
  console.log("PASS: restored the exact active release ledger lock.");
};

await repairExactControllerLedgerLocks();
if (process.env.VEROXA_CONTROLLER_MODE === "repair_locks") {
  process.exit(0);
}

if (request.operation === "initialize_release") {
  const initializationSnapshot = await loadInitializationSnapshot(request);
  const plan = validateTrustedReleaseInitializationRequest(
    request,
    initializationSnapshot,
  );
  await validateInitializationCheckpointContinuity(
    request,
    initializationSnapshot,
  );
  const issueBody = renderSuccessorReleaseLedgerBody(
    plan.draft,
    plan.initializationKey,
    plan.predecessorTailSha256,
  );
  const trustedAuthor = {
    login:
      initializationSnapshot.candidateContract.controllerAuthority
        .commentAuthorLogin,
    id: initializationSnapshot.candidateContract.controllerAuthority
      .commentAuthorId,
    type: initializationSnapshot.candidateContract.controllerAuthority
      .commentAuthorType,
  };
  const loadMatchingIssues = () =>
    matchingSuccessorLedgerIssues(
      request.releaseId,
      plan.initializationKey,
      plan.predecessorTailSha256,
      trustedAuthor,
    );
  const reconcileMatchingIssue = (
    matches: Awaited<ReturnType<typeof loadMatchingIssues>>,
  ): GithubIssueSnapshot | undefined => {
    const {
      initializationMatches,
      predecessorMatches,
      suspiciousMatches,
    } = matches;
    if (initializationMatches.length > 1 || predecessorMatches.length > 1) {
      throw new Error(
        "initialize_release found competing trusted successor claims.",
      );
    }
    const initializationIssue = initializationMatches[0];
    const predecessorIssue = predecessorMatches[0];
    const exactIssue =
      initializationIssue &&
      predecessorIssue &&
      initializationIssue.number === predecessorIssue.number &&
      initializationIssue.body === issueBody
        ? initializationIssue
        : undefined;
    if (
      suspiciousMatches.some(
        (candidate) => candidate.number !== exactIssue?.number,
      )
    ) {
      throw new Error(
        "initialize_release found a trusted bot-owned successor claim with a malformed or competing immutable header.",
      );
    }
    if (
      (initializationIssue && !predecessorIssue) ||
      (!initializationIssue && predecessorIssue) ||
      (initializationIssue &&
        predecessorIssue &&
        initializationIssue.number !== predecessorIssue.number)
    ) {
      throw new Error(
        "initialize_release predecessor tail is already claimed by a different successor.",
      );
    }
    return exactIssue ?? initializationIssue ?? predecessorIssue;
  };
  let issue = reconcileMatchingIssue(await loadMatchingIssues());
  let issueCreatedThisRun = false;
  if (!issue) {
    // The canonical bot-owned issue is the non-deletable predecessor claim.
    // Establish and lock it before touching the predecessor reservation.
    await revalidateInitializationRoute(request, plan, true);
    issue = reconcileMatchingIssue(await loadMatchingIssues());
  }
  if (!issue) {
    await revalidateInitializationRoute(request, plan, true);
    try {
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
      issueCreatedThisRun = true;
    } catch (error) {
      const reconciled = reconcileMatchingIssue(await loadMatchingIssues());
      if (!reconciled) {
        throw new Error(
          "successor issue creation outcome is unknown and did not reconcile exactly once.",
          { cause: error },
        );
      }
      await ensureExactOpenLockedIssue(reconciled.number, issueBody);
      throw new Error(
        "successor issue creation response was ambiguous; the exact claim was relocked, but a later retry must treat it as preexisting and require its reservation.",
        { cause: error },
      );
    }
  }
  if (issue.state !== "open" || issue.body !== issueBody) {
    throw new Error(
      "initialize_release ledger issue is not the exact open immutable successor body.",
    );
  }
  issue = await ensureExactOpenLockedIssue(issue.number, issueBody);
  const reservationSnapshot = await revalidateInitializationRoute(
    request,
    plan,
    true,
  );
  const expectedReservation = predecessorReservationFor(request, plan);
  const existingReservation = exactPredecessorReservationComment(
    reservationSnapshot,
    expectedReservation,
  );
  if (!existingReservation && !issueCreatedThisRun) {
    throw new Error(
      "an existing successor issue has no predecessor reservation; disappearance or an interrupted earlier attempt is a formal blocker.",
    );
  }
  const reservation =
    existingReservation ??
    (await ensurePredecessorReservation(
      request,
      plan,
      reservationSnapshot,
    ));
  await revalidateInitializationRoute(request, plan, true, reservation);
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
    await revalidateInitializationRoute(request, plan, true, reservation);
    issue = await assertLockedLedgerIssue(issue.number, issueBody);
    const event = genesisForInitialization(request, new Date().toISOString());
    await postAuthoritativeLedgerComment(
      issue.number,
      formatReleaseEventComment(event),
    );
    await revalidateInitializationRoute(request, plan, true, reservation);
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
  await revalidateInitializationRoute(request, plan, true, reservation);
  const receipt = await initializationReceiptFromGenesis(
    request,
    plan,
    genesis,
    reservation,
  );
  const materializationSnapshot = await revalidateInitializationRoute(
    request,
    plan,
    true,
    reservation,
  );
  issue = await assertLockedLedgerIssue(issue.number, issueBody);
  comments = await loadComments(issue.number);
  const materializationGenesis = findInitializationGenesis(comments, request);
  if (
    !materializationGenesis ||
    stableJson(materializationGenesis) !== stableJson(genesis)
  ) {
    throw new Error("successor genesis disappeared before receipt emission.");
  }
  const genesisSha256 = releaseEventSha256(
    parseReleaseEventComment(materializationGenesis.body),
  );
  const materializedContract = parseReleaseContract({
    ...materializationSnapshot.candidateContract,
    mutableStateAuthority: {
      ...materializationSnapshot.candidateContract.mutableStateAuthority,
      issueNumber: issue.number,
      url: issue.url,
      issueBodySha256: sha256(issue.body),
      genesisCommentId: materializationGenesis.id,
      genesisEventSha256: genesisSha256,
      durablePrefixAnchor: {
        eventCount: 1,
        finalCommentId: materializationGenesis.id,
        finalEventSha256: genesisSha256,
        checkpointContinuityStartedAt: materializationGenesis.createdAt,
      },
      durableCheckpointHighWater: null,
    },
    initialization: receipt,
  });
  validateSuccessorPredecessorLineage(
    materializedContract,
    materializationSnapshot.predecessorContract,
    materializationSnapshot.predecessorIssue,
    materializationSnapshot.predecessorComments,
  );
  const materializedState = validateReleaseLedger(
    materializedContract,
    issue,
    comments,
  );
  if (
    materializedState.eventCount !== 1 ||
    materializedState.currentGate !== "planned" ||
    materializedState.status !== "WORKING"
  ) {
    throw new Error(
      "ephemeral successor materialization is not one exact genesis.",
    );
  }
  // Provenance resolution above performs several remote reads. Re-read every
  // mutable route, checkpoint, reservation, successor issue and comment one
  // final time, then compare the exact genesis before emitting the receipt.
  const finalInitializationSnapshot = await revalidateInitializationRoute(
    request,
    plan,
    true,
    reservation,
  );
  const finalIssue = await assertLockedLedgerIssue(issue.number, issueBody);
  const finalComments = await loadComments(issue.number);
  const finalGenesis = findInitializationGenesis(finalComments, request);
  if (
    !finalGenesis ||
    stableJson(finalIssue) !== stableJson(issue) ||
    stableJson(finalComments) !== stableJson(comments) ||
    stableJson(finalGenesis) !== stableJson(materializationGenesis) ||
    releaseEventSha256(parseReleaseEventComment(finalGenesis.body)) !==
      genesisSha256
  ) {
    throw new Error(
      "successor issue, lock, comments, or genesis changed before receipt emission.",
    );
  }
  validateSuccessorPredecessorLineage(
    materializedContract,
    finalInitializationSnapshot.predecessorContract,
    finalInitializationSnapshot.predecessorIssue,
    finalInitializationSnapshot.predecessorComments,
  );
  validateReleaseLedger(materializedContract, finalIssue, finalComments);
  await writeInitializationResult(request, finalIssue, finalGenesis, receipt);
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
assertTrustedMergeWorkflowOrigin(workflowSha, mergeRequest);
let snapshot = await loadSnapshot();
let evidence = await loadMergeEvidence(mergeRequest, snapshot.pullRequest);
let appliedMergeEvent = trustedMergeAppliedEvent(mergeRequest, snapshot);
if (appliedMergeEvent) {
  if (evidence.refState !== "cas_applied") {
    throw new Error(
      "trusted merge event exists without its exact applied ref-CAS state.",
    );
  }
  validateTrustedMergeRecovery(
    mergeRequest,
    snapshot,
    evidence.checkpointValue,
    evidence.checks,
    evidence.reviewThreads,
  );
}
if (!appliedMergeEvent) {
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
      // Evidence loading can take multiple API reads. Fence independent merge
      // automation and the exact PR revision one final time immediately before
      // the ref CAS, without making repair_locks depend on this admission.
      snapshot = {
        ...snapshot,
        pullRequest: await loadTrustedPullRequestSnapshot(
          mergeRequest.pullRequestNumber,
        ),
      };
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
      // The force-with-lease is the irreversible boundary. Read back the exact
      // main ref, two-parent integration commit, tree and checkpoint before
      // any broader mutable snapshot or GitHub PR reconciliation.
      const immediateRefState = verifyCheckpointFromTrustedCode(
        mergeRequest,
        evidence.checkpoint,
        snapshot.pullRequest,
      );
      if (immediateRefState !== "cas_applied") {
        throw new Error(
          "trusted merge ref-CAS immediate readback did not equal the exact checkpoint integration.",
        );
      }
      snapshot = await loadSnapshot();
      evidence = await loadMergeEvidence(mergeRequest, snapshot.pullRequest);
      if (evidence.refState !== "cas_applied") {
        throw new Error(
          "trusted merge ref-CAS did not become the exact checkpoint integration.",
        );
      }
      refAction = trustedMergeRefAction(
        evidence.refState,
        snapshot.pullRequest.state,
      );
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
        const candidateEvidence = await loadMergeEvidence(
          mergeRequest,
          candidateSnapshot.pullRequest,
        );
        if (candidateEvidence.refState !== "cas_applied") {
          throw new Error(
            "GitHub reconciled the PR after the exact ref-CAS state was lost.",
          );
        }
        validateTrustedMergeRecovery(
          mergeRequest,
          candidateSnapshot,
          candidateEvidence.checkpointValue,
          candidateEvidence.checks,
          candidateEvidence.reviewThreads,
        );
        evidence = candidateEvidence;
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
