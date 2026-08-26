import { readFileSync } from "node:fs";
import {
  parseTrustedVerificationDispatchResult,
  verificationDispatchInputs,
  verificationRunSelectionInput,
} from "./trusted-verification-dispatch-core";
import { selectExactVerificationRun } from "./verification-run-selection";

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
const result = parseTrustedVerificationDispatchResult(
  JSON.parse(readFileSync(resultPath, "utf8")),
);
if (result.operation === "initialize_release") {
  console.log(
    "PASS: successor genesis is intentionally verification-free until its receipt and first durable checkpoint are materialized in the draft PR.",
  );
  process.exit(0);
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
      inputs: verificationDispatchInputs(result, expectedHead),
    }),
  });
};
const rerunPullRequestWorkflow = async (workflow: string): Promise<void> => {
  const response = await request(
    `${repositoryApi}/actions/workflows/${workflow}/runs?event=pull_request&per_page=100`,
  );
  const value: unknown = await response.json();
  const selected = selectExactVerificationRun(
    value,
    verificationRunSelectionInput(
      result,
      repository,
      `.github/workflows/${workflow}`,
    ),
  );
  await request(`${repositoryApi}/actions/runs/${selected.id}/rerun`, {
    method: "POST",
  });
};

const workflows = [
  "ci.yml",
  "sites-verify.yml",
  "supabase-verify.yml",
  "veroxa-verify.yml",
] as const;
if (result.status === "BLOCKED" || result.gate === "closed") {
  console.log(
    "PASS: blocked or terminal event requires no verification dispatch.",
  );
} else if (result.operation === "merge") {
  if (typeof result.mergeCommit !== "string") {
    throw new Error("merge result requires its exact merge commit.");
  }
  for (const workflow of workflows) {
    await dispatchWorkflow(workflow, result.mergeCommit);
  }
  console.log(
    "PASS: dispatched all exact-main post-merge verification workflows.",
  );
} else if (result.gate === "built" || result.gate === "reviewed") {
  for (const workflow of workflows) {
    await rerunPullRequestWorkflow(workflow);
  }
  console.log("PASS: reran all exact-candidate pull-request workflows.");
} else {
  if (typeof result.mergeCommit !== "string") {
    throw new Error("post-merge event requires its exact merge commit.");
  }
  await dispatchWorkflow("ci.yml", result.mergeCommit);
  console.log("PASS: dispatched exact-main ledger readback verification.");
}
