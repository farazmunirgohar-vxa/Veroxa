import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const required = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required.`);
  return value;
};
const positiveInteger = (name) => {
  const value = Number(required(name));
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return value;
};
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const event = JSON.parse(readFileSync(required("GITHUB_EVENT_PATH"), "utf8"));
if (
  required("GITHUB_EVENT_NAME") !== "pull_request" ||
  !event.pull_request ||
  typeof event.number !== "number"
) {
  throw new Error("hosted check attestation requires a pull_request event.");
}
const candidateHead = event.pull_request.head?.sha;
const baseCommit = event.pull_request.base?.sha;
const integrationCommit = required("GITHUB_SHA");
const commitPattern = /^[a-f0-9]{40}$/;
if (
  !commitPattern.test(candidateHead) ||
  !commitPattern.test(baseCommit) ||
  !commitPattern.test(integrationCommit)
) {
  throw new Error("hosted check Git identity is malformed.");
}
const parents = git("rev-list", "--parents", "-n", "1", integrationCommit)
  .split(/\s+/u)
  .slice(1);
if (
  parents.length !== 2 ||
  parents[0] !== baseCommit ||
  parents[1] !== candidateHead
) {
  throw new Error("hosted check synthetic merge parents are not exact.");
}
const workflowName = required("GITHUB_WORKFLOW");
const workflowPaths = {
  "Sites Verify": ".github/workflows/sites-verify.yml",
  "Supabase Verify": ".github/workflows/supabase-verify.yml",
  "Veroxa Verify": ".github/workflows/veroxa-verify.yml",
};
const workflowPath = workflowPaths[workflowName];
if (!workflowPath) throw new Error("hosted check workflow is not canonical.");
const candidateTree = git("rev-parse", `${candidateHead}^{tree}`);
const integrationTree = git("rev-parse", `${integrationCommit}^{tree}`);
if (candidateTree !== integrationTree) {
  throw new Error("hosted check integration tree differs from candidate.");
}
const trackedStatus = git(
  "status",
  "--porcelain",
  "--untracked-files=no",
);
if (trackedStatus !== "") {
  throw new Error(
    `hosted check tracked source or index is dirty: ${trackedStatus}`,
  );
}
const attestation = {
  schemaVersion: 1,
  recordKind: "veroxa_hosted_check_attestation",
  generatedAt: new Date().toISOString(),
  repository: required("GITHUB_REPOSITORY"),
  workflowName,
  workflowPath,
  workflowRef: required("GITHUB_WORKFLOW_REF"),
  runId: positiveInteger("GITHUB_RUN_ID"),
  runAttempt: positiveInteger("GITHUB_RUN_ATTEMPT"),
  eventName: "pull_request",
  pullRequestNumber: event.number,
  candidateHead,
  candidateTree,
  baseCommit,
  baseTree: git("rev-parse", `${baseCommit}^{tree}`),
  integrationCommit,
  integrationTree,
  integrationParentsVerified: true,
  cleanCheckout: true,
};
writeFileSync(
  required("VEROXA_HOSTED_CHECK_ATTESTATION_OUTPUT"),
  `${JSON.stringify(attestation, null, 2)}\n`,
  { encoding: "utf8", mode: 0o600 },
);
console.log(
  `PASS: ${workflowName} attested PR ${event.number}, head ${candidateHead}, base ${baseCommit}, integration ${integrationCommit}.`,
);
