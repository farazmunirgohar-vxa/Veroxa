import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  normalizeSuccessfulWorkflowRun,
  validateCheckpointArtifactMetadata,
  type DurableCheckpointPin,
} from "./release-checkpoint-continuity";
import {
  formatReleaseEventComment,
  releaseEventSha256,
  validateReleaseLedger,
  type GithubIssueCommentSnapshot,
  type GithubIssueSnapshot,
} from "./release-ledger";
import {
  mergeEventFor,
  parseReleaseContract,
  parseTrustedControllerRequest,
  validateTrustedAppendRequest,
  validateTrustedMergeRequest,
  type TrustedCheckRunSnapshot,
  type TrustedControllerSnapshot,
  type TrustedMergeRequest,
  type TrustedPullRequestSnapshot,
} from "./trusted-release-controller-core";

const repository = process.env.GITHUB_REPOSITORY;
const actor = process.env.GITHUB_ACTOR;
const repositoryOwner = process.env.GITHUB_REPOSITORY_OWNER;
const workflowRef = process.env.GITHUB_WORKFLOW_REF;
if (
  repository !== "farazmunirgohar-vxa/Veroxa" ||
  actor !== repositoryOwner ||
  process.env.GITHUB_REF !== "refs/heads/main" ||
  !workflowRef?.endsWith(
    "/.github/workflows/release-controller.yml@refs/heads/main",
  )
) {
  throw new Error(
    "trusted release controller must execute owner-dispatched code from exact main.",
  );
}
const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
if (!token) throw new Error("trusted release controller requires GH_TOKEN.");
const requestBase64 = process.env.VEROXA_CONTROLLER_REQUEST_BASE64;
if (!requestBase64) {
  throw new Error("VEROXA_CONTROLLER_REQUEST_BASE64 is required.");
}
let requestJson: unknown;
try {
  requestJson = JSON.parse(
    Buffer.from(requestBase64, "base64").toString("utf8"),
  );
} catch {
  throw new Error("trusted controller request is not canonical base64 JSON.");
}
const request = parseTrustedControllerRequest(requestJson);
const apiRoot = process.env.GITHUB_API_URL || "https://api.github.com";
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
  };
};

const normalizePullRequest = (value: unknown): TrustedPullRequestSnapshot => {
  if (!isObject(value)) throw new Error("GitHub pull request is malformed.");
  const head = isObject(value.head) ? value.head : {};
  const base = isObject(value.base) ? value.base : {};
  const headRepo = isObject(head.repo) ? head.repo : {};
  const baseRepo = isObject(base.repo) ? base.repo : {};
  if (
    (value.state !== "open" && value.state !== "closed") ||
    typeof value.draft !== "boolean" ||
    typeof value.mergeable !== "boolean"
  ) {
    throw new Error(
      "GitHub pull request state or mergeability is not terminally known.",
    );
  }
  return {
    number: numberAt(value.number, "pull.number"),
    state: value.state,
    draft: value.draft,
    mergeable: value.mergeable,
    headSha: stringAt(head.sha, "pull.head.sha"),
    headRef: stringAt(head.ref, "pull.head.ref"),
    headRepository: stringAt(headRepo.full_name, "pull.head.repo.full_name"),
    baseSha: stringAt(base.sha, "pull.base.sha"),
    baseRef: stringAt(base.ref, "pull.base.ref"),
    baseRepository: stringAt(baseRepo.full_name, "pull.base.repo.full_name"),
  };
};

const repositoryApi = `${apiRoot}/repos/${repository}`;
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

let loadedCandidateContractSha256: string | null = null;
const loadSnapshot = async (
  issueNumber: number,
): Promise<TrustedControllerSnapshot> => {
  const pullValue = await jsonFor(
    `${repositoryApi}/pulls/${request.pullRequestNumber}`,
  );
  const pullRequest = normalizePullRequest(pullValue);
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
  loadedCandidateContractSha256 = createHash("sha256")
    .update(contractBytes)
    .digest("hex");
  const contract = parseReleaseContract(
    JSON.parse(contractBytes.toString("utf8")),
  );
  const issue = normalizeIssue(
    await jsonFor(`${repositoryApi}/issues/${issueNumber}`),
  );
  const comments = await loadComments(issueNumber);
  return { contract, issue, comments, pullRequest };
};

let snapshot = await loadSnapshot(request.expectedLedgerTail.issueNumber);
if (request.operation === "append_event") {
  const body = validateTrustedAppendRequest(request, snapshot);
  await jsonFor(
    `${repositoryApi}/issues/${snapshot.contract.mutableStateAuthority.issueNumber}/comments`,
    {
      method: "POST",
      body: JSON.stringify({ body }),
      headers: { "Content-Type": "application/json" },
    },
  );
  if (request.event.to === "closed") {
    await jsonFor(
      `${repositoryApi}/issues/${snapshot.contract.mutableStateAuthority.issueNumber}`,
      {
        method: "PATCH",
        body: JSON.stringify({ state: "closed" }),
        headers: { "Content-Type": "application/json" },
      },
    );
  }
  snapshot = await loadSnapshot(request.expectedLedgerTail.issueNumber);
  const state = validateReleaseLedger(
    snapshot.contract,
    snapshot.issue,
    snapshot.comments,
    request.event.candidateHead,
  );
  if (
    state.eventCount !== request.event.sequence + 1 ||
    state.lastEventSha256 !== releaseEventSha256(request.event)
  ) {
    throw new Error(
      "trusted ledger append did not become the exact live tail.",
    );
  }
  console.log(
    `PASS: trusted controller appended release event ${request.event.sequence}.`,
  );
  process.exit(0);
}

const mergeRequest = request as TrustedMergeRequest;
const checkpointIdentity = mergeRequest.checkpoint;
if (loadedCandidateContractSha256 !== checkpointIdentity.contractSha256) {
  throw new Error(
    "trusted merge checkpoint does not bind the exact candidate contract bytes.",
  );
}

const runValue = await jsonFor(
  `${repositoryApi}/actions/runs/${checkpointIdentity.runId}/attempts/${checkpointIdentity.runAttempt}`,
);
const run = normalizeSuccessfulWorkflowRun(runValue);
if (
  run.id !== checkpointIdentity.runId ||
  run.runAttempt !== checkpointIdentity.runAttempt ||
  run.headSha !== mergeRequest.expectedCandidateHead ||
  run.path !== ".github/workflows/ci.yml" ||
  run.repository !== repository ||
  run.headRepository !== repository
) {
  throw new Error("trusted merge workflow run identity drifted.");
}
const jobsValue = await jsonFor(
  `${repositoryApi}/actions/runs/${run.id}/attempts/${run.runAttempt}/jobs?per_page=100`,
);
if (!isObject(jobsValue) || !Array.isArray(jobsValue.jobs)) {
  throw new Error("trusted merge job collection is malformed.");
}
if (
  jobsValue.jobs.length !== 1 ||
  !isObject(jobsValue.jobs[0]) ||
  jobsValue.jobs[0].id !== checkpointIdentity.checkRunId ||
  jobsValue.jobs[0].name !== "CI Checks" ||
  jobsValue.jobs[0].head_sha !== mergeRequest.expectedCandidateHead ||
  jobsValue.jobs[0].status !== "completed" ||
  jobsValue.jobs[0].conclusion !== "success"
) {
  throw new Error("trusted merge CI job identity is not exact and successful.");
}

const artifactValue = await jsonFor(
  `${repositoryApi}/actions/artifacts/${checkpointIdentity.artifactId}`,
);
const pin: DurableCheckpointPin = {
  ...checkpointIdentity,
  headSha: mergeRequest.expectedCandidateHead,
  eventCount: mergeRequest.expectedLedgerTail.eventCount,
  finalCommentId: mergeRequest.expectedLedgerTail.finalCommentId,
  finalEventSha256: mergeRequest.expectedLedgerTail.finalEventSha256,
};
const artifactMetadata = validateCheckpointArtifactMetadata(
  artifactValue,
  run,
  checkpointIdentity.artifactName,
  pin,
);
const archive = Buffer.from(
  await (await responseFor(artifactMetadata.archiveDownloadUrl)).arrayBuffer(),
);
if (
  `sha256:${createHash("sha256").update(archive).digest("hex")}` !==
  artifactMetadata.digest
) {
  throw new Error("trusted merge checkpoint archive digest mismatch.");
}
const temporaryDirectory = mkdtempSync(join(tmpdir(), "veroxa-controller-"));
const archivePath = join(temporaryDirectory, "checkpoint.zip");
writeFileSync(archivePath, archive, { mode: 0o600 });
let checkpointValue: unknown;
try {
  const entries = execFileSync("unzip", ["-Z1", archivePath], {
    encoding: "utf8",
    maxBuffer: 1_000_000,
  })
    .trim()
    .split(/\r?\n/u)
    .filter(Boolean);
  if (entries.length !== 1 || entries[0] !== "veroxa-release-checkpoint.json") {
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
  rmSync(temporaryDirectory, { recursive: true, force: true });
}

const checkRunsValue = await jsonFor(
  `${repositoryApi}/commits/${mergeRequest.expectedCandidateHead}/check-runs?filter=latest&per_page=100`,
);
if (!isObject(checkRunsValue) || !Array.isArray(checkRunsValue.check_runs)) {
  throw new Error("trusted merge check-run collection is malformed.");
}
const checkRuns: TrustedCheckRunSnapshot[] = await Promise.all(
  checkRunsValue.check_runs.map(async (value) => {
    if (!isObject(value)) throw new Error("trusted check run is malformed.");
    const app = isObject(value.app) ? value.app : {};
    const detailsUrl = stringAt(value.details_url, "check.details_url");
    const runMatch = detailsUrl.match(/\/actions\/runs\/(\d+)\/job\//u);
    if (!runMatch) {
      throw new Error("trusted check run does not bind a workflow run.");
    }
    const runId = Number(runMatch[1]);
    const runValue = await jsonFor(`${repositoryApi}/actions/runs/${runId}`);
    const workflowRun = normalizeSuccessfulWorkflowRun(runValue);
    if (
      !isObject(runValue) ||
      workflowRun.headSha !== mergeRequest.expectedCandidateHead ||
      workflowRun.event !== "pull_request" ||
      !Array.isArray(runValue.pull_requests)
    ) {
      throw new Error("trusted hosted check workflow identity drifted.");
    }
    const pull = runValue.pull_requests.find(
      (entry) =>
        isObject(entry) && entry.number === mergeRequest.pullRequestNumber,
    );
    const pullBase = isObject(pull) && isObject(pull.base) ? pull.base : {};
    return {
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
      workflowPath: workflowRun.path,
      runId: workflowRun.id,
      runAttempt: workflowRun.runAttempt,
      pullRequestNumber: numberAt(
        isObject(pull) ? pull.number : undefined,
        "check.pull.number",
      ),
      pullRequestBaseSha: stringAt(pullBase.sha, "check.pull.base.sha"),
    };
  }),
);
const [owner, name] = repository.split("/");
const graphValue = await jsonFor(`${apiRoot}/graphql`, {
  method: "POST",
  body: JSON.stringify({
    query:
      "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100){nodes{isResolved isOutdated} pageInfo{hasNextPage}}}}}",
    variables: { owner, name, number: mergeRequest.pullRequestNumber },
  }),
  headers: { "Content-Type": "application/json" },
});
if (!isObject(graphValue) || Array.isArray(graphValue.errors)) {
  throw new Error("trusted merge review-thread query failed.");
}
const graphData = isObject(graphValue.data) ? graphValue.data : {};
const graphRepository = isObject(graphData.repository)
  ? graphData.repository
  : {};
const graphPull = isObject(graphRepository.pullRequest)
  ? graphRepository.pullRequest
  : {};
const graphThreads = isObject(graphPull.reviewThreads)
  ? graphPull.reviewThreads
  : {};
if (
  !Array.isArray(graphThreads.nodes) ||
  !isObject(graphThreads.pageInfo) ||
  graphThreads.pageInfo.hasNextPage !== false
) {
  throw new Error("trusted merge review-thread collection is incomplete.");
}
const unresolvedReviewThreads = graphThreads.nodes.filter(
  (thread) =>
    isObject(thread) &&
    thread.isResolved === false &&
    thread.isOutdated === false,
).length;

validateTrustedMergeRequest(
  mergeRequest,
  snapshot,
  checkpointValue,
  checkRuns,
  unresolvedReviewThreads,
);

// One final serialized read immediately precedes the exact-head merge call.
snapshot = await loadSnapshot(mergeRequest.expectedLedgerTail.issueNumber);
validateTrustedMergeRequest(
  mergeRequest,
  snapshot,
  checkpointValue,
  checkRuns,
  unresolvedReviewThreads,
);
const mergeValue = await jsonFor(
  `${repositoryApi}/pulls/${mergeRequest.pullRequestNumber}/merge`,
  {
    method: "PUT",
    body: JSON.stringify({
      sha: mergeRequest.expectedCandidateHead,
      merge_method: "merge",
      commit_title: `Release ${mergeRequest.releaseId}`,
      commit_message:
        "Merged by the trusted serialized Veroxa release controller after exact live revalidation.",
    }),
    headers: { "Content-Type": "application/json" },
  },
);
if (
  !isObject(mergeValue) ||
  mergeValue.merged !== true ||
  typeof mergeValue.sha !== "string" ||
  !/^[a-f0-9]{40}$/.test(mergeValue.sha)
) {
  throw new Error("GitHub did not confirm the exact trusted merge.");
}
const mergeEvent = mergeEventFor(
  mergeRequest,
  mergeValue.sha,
  new Date().toISOString(),
);
await jsonFor(
  `${repositoryApi}/issues/${snapshot.contract.mutableStateAuthority.issueNumber}/comments`,
  {
    method: "POST",
    body: JSON.stringify({ body: formatReleaseEventComment(mergeEvent) }),
    headers: { "Content-Type": "application/json" },
  },
);
snapshot = await loadSnapshot(mergeRequest.expectedLedgerTail.issueNumber);
const mergedState = validateReleaseLedger(
  snapshot.contract,
  snapshot.issue,
  snapshot.comments,
  mergeRequest.expectedCandidateHead,
);
if (
  mergedState.currentGate !== "merged" ||
  mergedState.mergeCommit !== mergeValue.sha ||
  mergedState.lastEventSha256 !== releaseEventSha256(mergeEvent)
) {
  throw new Error("trusted merge event did not become the exact live tail.");
}
console.log(
  `PASS: trusted controller merged ${mergeRequest.expectedCandidateHead} as ${mergeValue.sha} and recorded the exact merge event.`,
);
