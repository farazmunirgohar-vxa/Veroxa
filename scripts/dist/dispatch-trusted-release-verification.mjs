// scripts/src/dispatch-trusted-release-verification.ts
import { readFileSync } from "node:fs";

// scripts/src/verification-run-selection.ts
var isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var commitPattern = /^[a-f0-9]{40}$/u;
function selectExactVerificationRun(value, expected) {
  if (!isObject(value) || !Array.isArray(value.workflow_runs) || !commitPattern.test(expected.candidateHead) || !commitPattern.test(expected.baseHead) || !Number.isInteger(expected.pullRequestNumber) || expected.pullRequestNumber < 1) {
    throw new Error("verification run selection input is malformed.");
  }
  const matching = [];
  for (const raw2 of value.workflow_runs) {
    if (!isObject(raw2) || raw2.head_sha !== expected.candidateHead || raw2.event !== "pull_request" || raw2.path !== expected.workflowPath) {
      continue;
    }
    const repository2 = isObject(raw2.repository) ? raw2.repository : {};
    const headRepository = isObject(raw2.head_repository) ? raw2.head_repository : {};
    if (typeof raw2.id !== "number" || !Number.isInteger(raw2.id) || raw2.id < 1 || typeof raw2.run_number !== "number" || !Number.isInteger(raw2.run_number) || raw2.run_number < 1 || typeof raw2.run_attempt !== "number" || !Number.isInteger(raw2.run_attempt) || raw2.run_attempt < 1 || typeof raw2.created_at !== "string" || Number.isNaN(Date.parse(raw2.created_at)) || typeof raw2.status !== "string" || repository2.full_name !== expected.repository || headRepository.full_name !== expected.repository || !Array.isArray(raw2.pull_requests)) {
      throw new Error(
        `verification run ${String(raw2.id)} identity is malformed.`
      );
    }
    const associations = raw2.pull_requests.filter((association2) => {
      if (!isObject(association2)) return false;
      return association2.number === expected.pullRequestNumber;
    });
    if (associations.length !== 1 || !isObject(associations[0])) {
      continue;
    }
    const association = associations[0];
    const head = isObject(association.head) ? association.head : {};
    const base = isObject(association.base) ? association.base : {};
    if (head.sha !== expected.candidateHead || base.sha !== expected.baseHead) {
      continue;
    }
    matching.push({
      id: raw2.id,
      runNumber: raw2.run_number,
      runAttempt: raw2.run_attempt,
      createdAt: raw2.created_at,
      status: raw2.status
    });
  }
  matching.sort(
    (left, right) => right.runNumber - left.runNumber || Date.parse(right.createdAt) - Date.parse(left.createdAt) || right.id - left.id || (right.id === left.id ? right.runAttempt - left.runAttempt : 0)
  );
  const selected = matching[0];
  if (!selected) {
    throw new Error(
      "no exact current-base pull-request verification run exists."
    );
  }
  if (selected.status !== "completed") {
    throw new Error(
      `newest exact current-base verification run ${selected.id} is not completed.`
    );
  }
  return selected;
}

// scripts/src/dispatch-trusted-release-verification.ts
var repository = process.env.GITHUB_REPOSITORY;
var actor = process.env.GITHUB_ACTOR;
var triggeringActor = process.env.GITHUB_TRIGGERING_ACTOR;
if (repository !== "farazmunirgohar-vxa/Veroxa" || actor !== "farazmunirgohar-vxa" || triggeringActor !== "farazmunirgohar-vxa") {
  throw new Error(
    "verification dispatch requires the pinned owner controller."
  );
}
var token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
var resultPath = process.env.VEROXA_CONTROLLER_RESULT_INPUT;
if (!token || !resultPath) {
  throw new Error(
    "verification dispatch requires token and controller result."
  );
}
var isObject2 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var commitPattern2 = /^[a-f0-9]{40}$/;
var digestPattern = /^[a-f0-9]{64}$/;
var raw = JSON.parse(readFileSync(resultPath, "utf8"));
if (!isObject2(raw)) throw new Error("controller result is malformed.");
var expectedKeys = /* @__PURE__ */ new Set([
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
  "eventCommentId"
]);
if (Object.keys(raw).some((key) => !expectedKeys.has(key)) || Object.keys(raw).length !== expectedKeys.size || raw.schemaVersion !== 1 || raw.recordKind !== "veroxa_controller_operation_result" || raw.operation !== "append_event" && raw.operation !== "merge" || typeof raw.operationId !== "string" || !digestPattern.test(raw.operationId) || typeof raw.releaseId !== "string" || typeof raw.candidateHead !== "string" || !commitPattern2.test(raw.candidateHead) || typeof raw.baseHead !== "string" || !commitPattern2.test(raw.baseHead) || typeof raw.gate !== "string" || raw.status !== "WORKING" && raw.status !== "BLOCKED" && raw.status !== "LIVE_VERIFIED" && raw.status !== "CLOSED" || raw.mergeCommit !== null && (typeof raw.mergeCommit !== "string" || !commitPattern2.test(raw.mergeCommit)) || typeof raw.eventSequence !== "number" || !Number.isInteger(raw.eventSequence) || raw.eventSequence < 0 || typeof raw.eventCommentId !== "number" || !Number.isInteger(raw.eventCommentId) || raw.eventCommentId < 1) {
  throw new Error("controller result identity is invalid.");
}
var candidateHead = String(raw.candidateHead);
var baseHead = String(raw.baseHead);
var apiRoot = process.env.GITHUB_API_URL || "https://api.github.com";
var repositoryApi = `${apiRoot}/repos/${repository}`;
var headers = {
  Accept: "application/vnd.github+json",
  Authorization: `Bearer ${token}`,
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "veroxa-controller-verification-dispatch-v1"
};
var request = async (url, init = {}) => {
  const response = await fetch(url, {
    ...init,
    headers: { ...headers, ...init.headers ?? {} },
    signal: AbortSignal.timeout(3e4)
  });
  if (!response.ok) {
    throw new Error(
      `verification dispatch failed with HTTP ${response.status}.`
    );
  }
  return response;
};
var dispatchWorkflow = async (workflow, expectedHead) => {
  await request(`${repositoryApi}/actions/workflows/${workflow}/dispatches`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ref: "main",
      inputs: {
        pull_request_number: "223",
        expected_head: expectedHead
      }
    })
  });
};
var rerunPullRequestWorkflow = async (workflow) => {
  const response = await request(
    `${repositoryApi}/actions/workflows/${workflow}/runs?event=pull_request&per_page=100`
  );
  const value = await response.json();
  const selected = selectExactVerificationRun(value, {
    repository,
    workflowPath: `.github/workflows/${workflow}`,
    pullRequestNumber: 223,
    candidateHead,
    baseHead
  });
  await request(`${repositoryApi}/actions/runs/${selected.id}/rerun`, {
    method: "POST"
  });
};
var workflows = [
  "ci.yml",
  "sites-verify.yml",
  "supabase-verify.yml",
  "veroxa-verify.yml"
];
if (raw.status === "BLOCKED" || raw.gate === "closed") {
  console.log(
    "PASS: blocked or terminal event requires no verification dispatch."
  );
} else if (raw.operation === "merge") {
  if (typeof raw.mergeCommit !== "string") {
    throw new Error("merge result requires its exact merge commit.");
  }
  for (const workflow of workflows) {
    await dispatchWorkflow(workflow, raw.mergeCommit);
  }
  console.log(
    "PASS: dispatched all exact-main post-merge verification workflows."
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
