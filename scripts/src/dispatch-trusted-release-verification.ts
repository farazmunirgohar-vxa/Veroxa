import { readFileSync } from "node:fs";

const repository = process.env.GITHUB_REPOSITORY;
const actor = process.env.GITHUB_ACTOR;
const triggeringActor = process.env.GITHUB_TRIGGERING_ACTOR;
if (
  repository !== "farazmunirgohar-vxa/Veroxa" ||
  actor !== "farazmunirgohar-vxa" ||
  triggeringActor !== "farazmunirgohar-vxa"
) {
  throw new Error(
    "verification dispatch requires the pinned owner controller.",
  );
}
const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
const resultPath = process.env.VEROXA_CONTROLLER_RESULT_INPUT;
if (!token || !resultPath) {
  throw new Error(
    "verification dispatch requires token and controller result.",
  );
}
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const commitPattern = /^[a-f0-9]{40}$/;
const digestPattern = /^[a-f0-9]{64}$/;
const raw: unknown = JSON.parse(readFileSync(resultPath, "utf8"));
if (!isObject(raw)) throw new Error("controller result is malformed.");
const expectedKeys = new Set([
  "schemaVersion",
  "recordKind",
  "operationId",
  "operation",
  "releaseId",
  "candidateHead",
  "baseHead",
  "gate",
  "status",
  "mergeCommit",
  "eventSequence",
  "eventCommentId",
]);
if (
  Object.keys(raw).some((key) => !expectedKeys.has(key)) ||
  Object.keys(raw).length !== expectedKeys.size ||
  raw.schemaVersion !== 1 ||
  raw.recordKind !== "veroxa_controller_operation_result" ||
  (raw.operation !== "append_event" && raw.operation !== "merge") ||
  typeof raw.operationId !== "string" ||
  !digestPattern.test(raw.operationId) ||
  typeof raw.releaseId !== "string" ||
  typeof raw.candidateHead !== "string" ||
  !commitPattern.test(raw.candidateHead) ||
  typeof raw.baseHead !== "string" ||
  !commitPattern.test(raw.baseHead) ||
  typeof raw.gate !== "string" ||
  (raw.status !== "WORKING" &&
    raw.status !== "BLOCKED" &&
    raw.status !== "LIVE_VERIFIED" &&
    raw.status !== "CLOSED") ||
  (raw.mergeCommit !== null &&
    (typeof raw.mergeCommit !== "string" ||
      !commitPattern.test(raw.mergeCommit))) ||
  typeof raw.eventSequence !== "number" ||
  !Number.isInteger(raw.eventSequence) ||
  raw.eventSequence < 0 ||
  typeof raw.eventCommentId !== "number" ||
  !Number.isInteger(raw.eventCommentId) ||
  raw.eventCommentId < 1
) {
  throw new Error("controller result identity is invalid.");
}

const apiRoot = process.env.GITHUB_API_URL || "https://api.github.com";
const repositoryApi = `${apiRoot}/repos/${repository}`;
const headers = {
  Accept: "application/vnd.github+json",
  Authorization: `Bearer ${token}`,
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "veroxa-controller-verification-dispatch-v1",
};
const request = async (
  url: string,
  init: RequestInit = {},
): Promise<Response> => {
  const response = await fetch(url, {
    ...init,
    headers: { ...headers, ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(
      `verification dispatch failed with HTTP ${response.status}.`,
    );
  }
  return response;
};
const dispatchWorkflow = async (
  workflow: string,
  expectedHead: string,
): Promise<void> => {
  await request(`${repositoryApi}/actions/workflows/${workflow}/dispatches`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ref: "main",
      inputs: {
        pull_request_number: "223",
        expected_head: expectedHead,
      },
    }),
  });
};
const rerunPullRequestWorkflow = async (workflow: string): Promise<void> => {
  const response = await request(
    `${repositoryApi}/actions/workflows/${workflow}/runs?event=pull_request&status=completed&per_page=100`,
  );
  const value: unknown = await response.json();
  if (!isObject(value) || !Array.isArray(value.workflow_runs)) {
    throw new Error(`workflow ${workflow} run collection is malformed.`);
  }
  const matching = value.workflow_runs.filter(
    (run) =>
      isObject(run) &&
      run.head_sha === raw.candidateHead &&
      run.event === "pull_request" &&
      run.path === `.github/workflows/${workflow}` &&
      run.status === "completed" &&
      typeof run.id === "number" &&
      Number.isInteger(run.id),
  );
  matching.sort((left, right) => {
    const leftAttempt =
      isObject(left) && typeof left.run_attempt === "number"
        ? left.run_attempt
        : 0;
    const rightAttempt =
      isObject(right) && typeof right.run_attempt === "number"
        ? right.run_attempt
        : 0;
    return rightAttempt - leftAttempt;
  });
  if (matching.length < 1 || !isObject(matching[0])) {
    throw new Error(
      `workflow ${workflow} has no exact completed pull-request run to rerun.`,
    );
  }
  await request(`${repositoryApi}/actions/runs/${matching[0].id}/rerun`, {
    method: "POST",
  });
};

const workflows = [
  "ci.yml",
  "sites-verify.yml",
  "supabase-verify.yml",
  "veroxa-verify.yml",
] as const;
if (raw.status === "BLOCKED" || raw.gate === "closed") {
  console.log(
    "PASS: blocked or terminal event requires no verification dispatch.",
  );
} else if (raw.operation === "merge") {
  if (typeof raw.mergeCommit !== "string") {
    throw new Error("merge result requires its exact merge commit.");
  }
  for (const workflow of workflows) {
    await dispatchWorkflow(workflow, raw.mergeCommit);
  }
  console.log(
    "PASS: dispatched all exact-main post-merge verification workflows.",
  );
} else if (raw.gate === "built" || raw.gate === "reviewed") {
  for (const workflow of workflows) {
    await rerunPullRequestWorkflow(workflow);
  }
  console.log("PASS: reran all exact-candidate pull-request workflows.");
} else {
  if (typeof raw.mergeCommit !== "string") {
    throw new Error("post-merge event requires its exact merge commit.");
  }
  await dispatchWorkflow("ci.yml", raw.mergeCommit);
  console.log("PASS: dispatched exact-main ledger readback verification.");
}
