// scripts/src/dispatch-trusted-release-verification.ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// scripts/src/one-time-controller-install.ts
var isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var GITHUB_COMPARE_UNPAGINATED_COMMIT_CAP = 250;
var GIT_SHA1_PATTERN = /^[0-9a-f]{40}$/;
var isOneTimeControllerInstallRelease = (value) => {
  if (!isObject(value)) return false;
  const systems = isObject(value.connectedSystems) ? value.connectedSystems : {};
  const github = isObject(systems.github) ? systems.github : {};
  const authority = isObject(value.mutableStateAuthority) ? value.mutableStateAuthority : {};
  const controller = isObject(value.controllerAuthority) ? value.controllerAuthority : {};
  return value.schemaVersion === 1 && value.recordKind === "veroxa_release_contract" && value.releaseId === "release-controller-v1-20260826" && github.repository === "farazmunirgohar-vxa/Veroxa" && github.branch === "main" && github.pullRequestNumber === 223 && github.sourceBranch === "fix/release-controller-v1-20260826" && authority.repository === "farazmunirgohar-vxa/Veroxa" && authority.issueNumber === 222 && authority.url === "https://github.com/farazmunirgohar-vxa/Veroxa/issues/222" && authority.eventMarker === "veroxa-release-transition:v1" && controller.workflowPath === ".github/workflows/release-controller.yml" && controller.workflowName === "Release Controller" && controller.dispatcherLogin === "farazmunirgohar-vxa" && controller.dispatcherId === 287048686 && controller.commentAuthorLogin === "github-actions[bot]" && controller.commentAuthorId === 41898282 && controller.commentAuthorType === "Bot" && controller.bootstrapOwnerEventsAllowedThroughMerge === true && controller.controllerRequiredAfterMerge === true;
};
var isExactCommitAncestorCompare = (value, ancestor, descendant) => {
  if (!isObject(value) || !GIT_SHA1_PATTERN.test(ancestor) || !GIT_SHA1_PATTERN.test(descendant) || !Array.isArray(value.commits)) {
    return false;
  }
  const mergeBase = isObject(value.merge_base_commit) ? value.merge_base_commit : {};
  const baseCommit = isObject(value.base_commit) ? value.base_commit : {};
  const commits = value.commits;
  if (baseCommit.sha !== ancestor || mergeBase.sha !== ancestor) return false;
  if (ancestor === descendant) {
    return value.status === "identical" && value.ahead_by === 0 && value.behind_by === 0 && value.total_commits === 0 && commits.length === 0;
  }
  const aheadBy = value.ahead_by;
  const totalCommits = value.total_commits;
  const commitShas = commits.map(
    (commit) => isObject(commit) && typeof commit.sha === "string" && GIT_SHA1_PATTERN.test(commit.sha) ? commit.sha : null
  );
  return value.status === "ahead" && Number.isSafeInteger(aheadBy) && aheadBy > 0 && value.behind_by === 0 && totalCommits === aheadBy && commits.length === Math.min(aheadBy, GITHUB_COMPARE_UNPAGINATED_COMMIT_CAP) && commitShas.every((commit) => commit !== null) && new Set(commitShas).size === commitShas.length && commitShas.at(-1) === descendant;
};

// scripts/src/trusted-verification-dispatch-core.ts
var isObject2 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var commitPattern = /^[a-f0-9]{40}$/;
var digestPattern = /^[a-f0-9]{64}$/;
var parseTrustedVerificationDispatchResult = (raw) => {
  if (!isObject2(raw)) {
    throw new Error("controller result is malformed.");
  }
  const expectedKeys = /* @__PURE__ */ new Set([
    "schemaVersion",
    "recordKind",
    "operationId",
    "operation",
    "releaseId",
    "pullRequestNumber",
    "candidateHead",
    "baseHead",
    "gate",
    "status",
    "mergeCommit",
    "eventSequence",
    "eventCommentId"
  ]);
  const initializationKeys = /* @__PURE__ */ new Set([
    "schemaVersion",
    "recordKind",
    "operationId",
    "operation",
    "releaseId",
    "pullRequestNumber",
    "candidateHead",
    "baseHead",
    "initialization"
  ]);
  const baseValid = raw.schemaVersion === 1 && raw.recordKind === "veroxa_controller_operation_result" && typeof raw.operationId === "string" && digestPattern.test(raw.operationId) && typeof raw.releaseId === "string" && typeof raw.pullRequestNumber === "number" && Number.isInteger(raw.pullRequestNumber) && raw.pullRequestNumber >= 1 && typeof raw.candidateHead === "string" && commitPattern.test(raw.candidateHead) && typeof raw.baseHead === "string" && commitPattern.test(raw.baseHead);
  if (raw.operation === "initialize_release") {
    const initialization = raw.initialization;
    const receipt = isObject2(initialization) && isObject2(initialization.receipt) ? initialization.receipt : null;
    const receiptDigestKeys = receipt ? [
      "initializationKey",
      "operationId",
      "requestSha256",
      "draftSha256",
      "predecessorTailSha256",
      "predecessorReservationSha256"
    ] : [];
    const receiptKeys = [
      "schemaVersion",
      "recordKind",
      "state",
      "initializationKey",
      "operationId",
      "requestSha256",
      "draftSha256",
      "controllerRunId",
      "controllerRunAttempt",
      "controllerWorkflowSha",
      "genesisControllerRunId",
      "genesisControllerRunAttempt",
      "genesisControllerWorkflowSha",
      "predecessorReleaseId",
      "predecessorIssueNumber",
      "predecessorTailSha256",
      "predecessorReservationCommentId",
      "predecessorReservationSha256",
      "seedCandidateHead",
      "seedBaseHead"
    ];
    if (!baseValid || Object.keys(raw).some((key) => !initializationKeys.has(key)) || Object.keys(raw).length !== initializationKeys.size || !isObject2(initialization) || Object.keys(initialization).sort().join(",") !== [
      "genesisCommentId",
      "genesisEventSha256",
      "issueBodySha256",
      "issueNumber",
      "issueUrl",
      "receipt"
    ].sort().join(",") || !receipt || Object.keys(receipt).length !== receiptKeys.length || Object.keys(receipt).some((key) => !receiptKeys.includes(key)) || receipt.schemaVersion !== 1 || receipt.recordKind !== "veroxa_release_initialization" || receipt.state !== "seed_pending" || receipt.operationId !== raw.operationId || receipt.seedCandidateHead !== raw.candidateHead || receipt.seedBaseHead !== raw.baseHead || receiptDigestKeys.some(
      (key) => typeof receipt[key] !== "string" || !digestPattern.test(receipt[key])
    ) || typeof receipt.controllerRunId !== "number" || !Number.isInteger(receipt.controllerRunId) || receipt.controllerRunId < 1 || typeof receipt.controllerRunAttempt !== "number" || !Number.isInteger(receipt.controllerRunAttempt) || receipt.controllerRunAttempt < 1 || typeof receipt.controllerWorkflowSha !== "string" || !commitPattern.test(receipt.controllerWorkflowSha) || typeof receipt.genesisControllerRunId !== "number" || !Number.isInteger(receipt.genesisControllerRunId) || receipt.genesisControllerRunId < 1 || typeof receipt.genesisControllerRunAttempt !== "number" || !Number.isInteger(receipt.genesisControllerRunAttempt) || receipt.genesisControllerRunAttempt < 1 || typeof receipt.genesisControllerWorkflowSha !== "string" || !commitPattern.test(receipt.genesisControllerWorkflowSha) || typeof receipt.predecessorReleaseId !== "string" || receipt.predecessorReleaseId.length < 3 || typeof receipt.predecessorIssueNumber !== "number" || !Number.isInteger(receipt.predecessorIssueNumber) || receipt.predecessorIssueNumber < 1 || typeof receipt.predecessorReservationCommentId !== "number" || !Number.isInteger(receipt.predecessorReservationCommentId) || receipt.predecessorReservationCommentId < 1 || typeof receipt.seedCandidateHead !== "string" || !commitPattern.test(receipt.seedCandidateHead) || typeof receipt.seedBaseHead !== "string" || !commitPattern.test(receipt.seedBaseHead) || typeof initialization.issueNumber !== "number" || !Number.isInteger(initialization.issueNumber) || initialization.issueNumber < 1 || typeof initialization.issueUrl !== "string" || initialization.issueUrl !== `https://github.com/farazmunirgohar-vxa/Veroxa/issues/${initialization.issueNumber}` || typeof initialization.issueBodySha256 !== "string" || !digestPattern.test(initialization.issueBodySha256) || typeof initialization.genesisCommentId !== "number" || !Number.isInteger(initialization.genesisCommentId) || initialization.genesisCommentId < 1 || typeof initialization.genesisEventSha256 !== "string" || !digestPattern.test(initialization.genesisEventSha256)) {
      throw new Error("initialize_release result identity is invalid.");
    }
    return raw;
  }
  if (Object.keys(raw).some((key) => !expectedKeys.has(key)) || Object.keys(raw).length !== expectedKeys.size || !baseValid || raw.operation !== "append_event" && raw.operation !== "merge" || typeof raw.gate !== "string" || raw.status !== "WORKING" && raw.status !== "BLOCKED" && raw.status !== "LIVE_VERIFIED" && raw.status !== "CLOSED" || raw.mergeCommit !== null && (typeof raw.mergeCommit !== "string" || !commitPattern.test(raw.mergeCommit)) || typeof raw.eventSequence !== "number" || !Number.isInteger(raw.eventSequence) || raw.eventSequence < 0 || typeof raw.eventCommentId !== "number" || !Number.isInteger(raw.eventCommentId) || raw.eventCommentId < 1) {
    throw new Error("controller result identity is invalid.");
  }
  return raw;
};
var verificationDispatchInputs = (result2, expectedHead) => {
  if (!commitPattern.test(expectedHead)) {
    throw new Error("verification dispatch expected head is invalid.");
  }
  return {
    pull_request_number: String(result2.pullRequestNumber),
    expected_head: expectedHead
  };
};
var verificationRunSelectionInput = (result2, repository2, workflowPath) => ({
  repository: repository2,
  workflowPath,
  pullRequestNumber: result2.pullRequestNumber,
  candidateHead: result2.candidateHead,
  baseHead: result2.baseHead
});

// scripts/src/verification-run-selection.ts
var isObject3 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var commitPattern2 = /^[a-f0-9]{40}$/u;
function selectExactVerificationRun(value, expected) {
  if (!isObject3(value) || !Array.isArray(value.workflow_runs) || !commitPattern2.test(expected.candidateHead) || !commitPattern2.test(expected.baseHead) || !Number.isInteger(expected.pullRequestNumber) || expected.pullRequestNumber < 1) {
    throw new Error("verification run selection input is malformed.");
  }
  const matching = [];
  for (const raw of value.workflow_runs) {
    if (!isObject3(raw) || raw.head_sha !== expected.candidateHead || raw.event !== "pull_request" || raw.path !== expected.workflowPath) {
      continue;
    }
    const repository2 = isObject3(raw.repository) ? raw.repository : {};
    const headRepository = isObject3(raw.head_repository) ? raw.head_repository : {};
    if (typeof raw.id !== "number" || !Number.isInteger(raw.id) || raw.id < 1 || typeof raw.run_number !== "number" || !Number.isInteger(raw.run_number) || raw.run_number < 1 || typeof raw.run_attempt !== "number" || !Number.isInteger(raw.run_attempt) || raw.run_attempt < 1 || typeof raw.created_at !== "string" || Number.isNaN(Date.parse(raw.created_at)) || typeof raw.status !== "string" || repository2.full_name !== expected.repository || headRepository.full_name !== expected.repository || !Array.isArray(raw.pull_requests)) {
      throw new Error(
        `verification run ${String(raw.id)} identity is malformed.`
      );
    }
    const associations = raw.pull_requests.filter((association2) => {
      if (!isObject3(association2)) return false;
      return association2.number === expected.pullRequestNumber;
    });
    if (associations.length !== 1 || !isObject3(associations[0])) {
      continue;
    }
    const association = associations[0];
    const head = isObject3(association.head) ? association.head : {};
    const base = isObject3(association.base) ? association.base : {};
    if (head.sha !== expected.candidateHead || base.sha !== expected.baseHead) {
      continue;
    }
    matching.push({
      id: raw.id,
      runNumber: raw.run_number,
      runAttempt: raw.run_attempt,
      createdAt: raw.created_at,
      status: raw.status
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
var result = parseTrustedVerificationDispatchResult(
  JSON.parse(readFileSync(resultPath, "utf8"))
);
var releaseContract = JSON.parse(
  readFileSync(
    resolve(
      import.meta.dirname,
      "../../artifacts/veroxa/docs/release/CURRENT_RELEASE.json"
    ),
    "utf8"
  )
);
if (result.operation === "initialize_release") {
  console.log(
    "PASS: successor genesis is intentionally verification-free until its receipt and first durable checkpoint are materialized in the draft PR."
  );
  process.exit(0);
}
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
      inputs: verificationDispatchInputs(result, expectedHead)
    })
  });
};
var rerunPullRequestWorkflow = async (workflow) => {
  const response = await request(
    `${repositoryApi}/actions/workflows/${workflow}/runs?event=pull_request&per_page=100`
  );
  const value = await response.json();
  const selected = selectExactVerificationRun(
    value,
    verificationRunSelectionInput(
      result,
      repository,
      `.github/workflows/${workflow}`
    )
  );
  await request(`${repositoryApi}/actions/runs/${selected.id}/rerun`, {
    method: "POST"
  });
};
var oneTimeControllerInstallLiveHead = async () => {
  if (!isOneTimeControllerInstallRelease(releaseContract) || result.releaseId !== "release-controller-v1-20260826" || result.pullRequestNumber !== 223 || typeof result.mergeCommit !== "string") {
    throw new Error(
      "moved-main verification is restricted to the named v1 controller-install release."
    );
  }
  const workflowSha = process.env.GITHUB_WORKFLOW_SHA;
  const checkoutSha = process.env.GITHUB_SHA;
  if (!workflowSha || !checkoutSha || !/^[a-f0-9]{40}$/u.test(workflowSha) || workflowSha !== checkoutSha || process.env.GITHUB_REF !== "refs/heads/main") {
    throw new Error(
      "controller-install moved-main verification requires the exact live-main workflow checkout."
    );
  }
  const branchResponse = await request(
    `${repositoryApi}/branches/main`
  );
  const branchValue = await branchResponse.json();
  const branch = typeof branchValue === "object" && branchValue !== null ? branchValue : {};
  const commit = typeof branch.commit === "object" && branch.commit !== null ? branch.commit : {};
  if (branch.name !== "main" || commit.sha !== workflowSha) {
    throw new Error(
      "controller-install moved-main workflow no longer equals exact live main."
    );
  }
  if (result.mergeCommit !== workflowSha) {
    const compareResponse = await request(
      `${repositoryApi}/compare/${result.mergeCommit}...${workflowSha}`
    );
    const compareValue = await compareResponse.json();
    if (!isExactCommitAncestorCompare(
      compareValue,
      result.mergeCommit,
      workflowSha
    )) {
      throw new Error(
        "controller-install historical merge is not an ancestor of exact live main."
      );
    }
  }
  return workflowSha;
};
var workflows = [
  "ci.yml",
  "sites-verify.yml",
  "supabase-verify.yml",
  "veroxa-verify.yml"
];
if (result.status === "BLOCKED" || result.gate === "closed") {
  console.log(
    "PASS: blocked or terminal event requires no verification dispatch."
  );
} else if (result.operation === "merge") {
  if (typeof result.mergeCommit !== "string") {
    throw new Error("merge result requires its exact merge commit.");
  }
  for (const workflow of workflows) {
    await dispatchWorkflow(workflow, result.mergeCommit);
  }
  console.log(
    "PASS: dispatched all exact-main post-merge verification workflows."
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
  const exactOneTimeControllerInstallResult = result.releaseId === "release-controller-v1-20260826" && result.pullRequestNumber === 223;
  const expectedHead = isOneTimeControllerInstallRelease(releaseContract) && exactOneTimeControllerInstallResult ? await oneTimeControllerInstallLiveHead() : result.mergeCommit;
  await dispatchWorkflow("ci.yml", expectedHead);
  console.log(
    "PASS: dispatched exact-live-main ledger readback verification."
  );
}
