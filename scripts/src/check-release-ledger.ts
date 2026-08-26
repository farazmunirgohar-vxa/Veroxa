import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseReleaseContract } from "./release-controller";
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

const pullRequestCandidate = (): string | null => {
  if (process.env.GITHUB_EVENT_NAME !== "pull_request") return null;
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath)
    throw new Error(
      "GITHUB_EVENT_PATH is required for pull-request ledger binding.",
    );
  const event = JSON.parse(readFileSync(eventPath, "utf8")) as unknown;
  if (!isObject(event) || !isObject(event.pull_request)) {
    throw new Error("GitHub pull-request event payload is malformed.");
  }
  const head = isObject(event.pull_request.head) ? event.pull_request.head : {};
  const sha = requiredString(head.sha, "event.pull_request.head.sha");
  if (!/^[a-f0-9]{40}$/.test(sha)) {
    throw new Error("event.pull_request.head.sha is malformed.");
  }
  return sha;
};

const apiRoot = process.env.GITHUB_API_URL || "https://api.github.com";
const { repository, issueNumber } = contract.mutableStateAuthority;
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
const state = validateReleaseLedger(
  contract,
  issue,
  comments,
  pullRequestCandidate(),
  expectedTail,
);
const tail = createReleaseLedgerTailCommitment(contract, state);
const checkpointOutput = process.env.VEROXA_LEDGER_CHECKPOINT_OUTPUT;
if (checkpointOutput) {
  writeFileSync(checkpointOutput, `${JSON.stringify(tail, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
}
console.log(
  `PASS: live GitHub ledger ${contract.mutableStateAuthority.url} has ${state.eventCount} ` +
    `immutable chained events; current gate=${state.currentGate}, status=${state.status}, ` +
    `candidate=${state.candidateHead ?? "not-yet-built"}, tailComment=${state.lastEventCommentId}, ` +
    `tailSha256=${state.lastEventSha256}, ignoredUntrustedMarkers=${state.ignoredUntrustedMarkerComments}.`,
);
