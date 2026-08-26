import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseReleaseContract, releaseStages } from "./release-controller";
import type { ReleaseCheckpointAdmission } from "./release-checkpoint";
import {
  createReleaseLedgerTailCommitment,
  parseReleaseLedgerTailCommitment,
  validateReleaseLedger,
  type GithubIssueCommentSnapshot,
  type GithubIssueSnapshot,
} from "./release-ledger";

const root = resolve(import.meta.dirname, "../..");
const contract = parseReleaseContract(
  JSON.parse(
    readFileSync(
      resolve(root, "artifacts/veroxa/docs/release/CURRENT_RELEASE.json"),
      "utf8",
    ),
  ),
);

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
  if (response.data.name !== configured.branch || liveHead !== expectedHead) {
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
  if (eventName === "issues" || eventName === "issue_comment") {
    if (!isObject(eventPayload) || !isObject(eventPayload.issue)) {
      throw new Error("GitHub issue event payload is malformed.");
    }
    if (
      eventPayload.issue.number !== issueNumber ||
      !isObject(eventPayload.issue.user) ||
      eventPayload.issue.user.login !== repository.split("/")[0]
    ) {
      throw new Error(
        "GitHub issue event is not the contracted release ledger.",
      );
    }
    return liveMainContext(
      eventName,
      commitAt(process.env.GITHUB_SHA, "GITHUB_SHA"),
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

const comments: GithubIssueCommentSnapshot[] = [];
for (let page = 1; ; page += 1) {
  const response = await fetchJson(
    `${issueUrl}/comments?per_page=100&page=${page}`,
  );
  if (!Array.isArray(response.data))
    throw new Error("GitHub comments response must be an array.");
  comments.push(...response.data.map(normalizeComment));
  if (response.data.length < 100) break;
}

const expectedTailInput = process.env.VEROXA_EXPECTED_LEDGER_TAIL_INPUT;
const expectedTail = expectedTailInput
  ? parseReleaseLedgerTailCommitment(
      JSON.parse(readFileSync(expectedTailInput, "utf8")),
    )
  : null;
const priorTailInput = process.env.VEROXA_PRIOR_LEDGER_CHECKPOINT_INPUT;
const priorTail = priorTailInput
  ? parseReleaseLedgerTailCommitment(
      JSON.parse(readFileSync(priorTailInput, "utf8")),
    )
  : null;
const enforceExecutionContext =
  process.env.VEROXA_ENFORCE_RELEASE_EXECUTION_CONTEXT === "true";
const executionContext = enforceExecutionContext
  ? await resolveExecutionContext()
  : null;
const state = validateReleaseLedger(
  contract,
  issue,
  comments,
  executionContext?.expectedCandidateHead ?? eventPullRequestHead(),
  expectedTail,
  priorTail,
);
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
      state.mergeCommit !== executionContext.integrationCommit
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
    schemaVersion: 2,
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
