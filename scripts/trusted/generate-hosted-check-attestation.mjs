import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const assertExactHostedCheckout = ({
  liveCheckoutCommit,
  liveCheckoutTree,
  liveParents,
  integrationCommit,
  integrationTree,
  candidateHead,
  candidateTree,
  baseCommit,
  trackedStatus,
}) => {
  if (liveCheckoutCommit !== integrationCommit) {
    throw new Error("hosted check live HEAD does not equal GITHUB_SHA.");
  }
  if (
    liveCheckoutTree !== integrationTree ||
    liveCheckoutTree !== candidateTree
  ) {
    throw new Error("hosted check live HEAD tree differs from candidate.");
  }
  if (
    liveParents.length !== 2 ||
    liveParents[0] !== baseCommit ||
    liveParents[1] !== candidateHead
  ) {
    throw new Error("hosted check live HEAD parents are not exact.");
  }
  if (trackedStatus !== "") {
    throw new Error(
      `hosted check tracked source or index is dirty: ${trackedStatus}`,
    );
  }
};

if (process.argv[2] === "--self-test") {
  const base = "1".repeat(40);
  const candidate = "2".repeat(40);
  const integration = "3".repeat(40);
  const tree = "4".repeat(40);
  const valid = {
    liveCheckoutCommit: integration,
    liveCheckoutTree: tree,
    liveParents: [base, candidate],
    integrationCommit: integration,
    integrationTree: tree,
    candidateHead: candidate,
    candidateTree: tree,
    baseCommit: base,
    trackedStatus: "",
  };
  assertExactHostedCheckout(valid);
  const mustReject = (name, fixture) => {
    let rejected = false;
    try {
      assertExactHostedCheckout(fixture);
    } catch {
      rejected = true;
    }
    if (!rejected)
      throw new Error(`hosted checkout self-test accepted ${name}.`);
  };
  mustReject("a clean wrong HEAD", {
    ...valid,
    liveCheckoutCommit: "5".repeat(40),
  });
  mustReject("a wrong live tree", {
    ...valid,
    liveCheckoutTree: "6".repeat(40),
  });
  mustReject("wrong live parents", {
    ...valid,
    liveParents: [base, "7".repeat(40)],
  });
  mustReject("a tracked worktree edit", {
    ...valid,
    trackedStatus: " M tracked-file",
  });
  mustReject("a staged index edit", {
    ...valid,
    trackedStatus: "M  tracked-file",
  });
  // The production status command deliberately excludes untracked build output.
  assertExactHostedCheckout({ ...valid, trackedStatus: "" });
  console.log(
    "PASS: hosted checkout identity rejects wrong clean HEADs, trees, parents, tracked edits, and staged edits while allowing untracked output.",
  );
  process.exit(0);
}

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
const liveCheckoutCommit = git("rev-parse", "HEAD");
const liveCheckoutTree = git("rev-parse", "HEAD^{tree}");
const liveParents = git("rev-list", "--parents", "-n", "1", "HEAD")
  .split(/\s+/u)
  .slice(1);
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
const trackedStatus = git("status", "--porcelain", "--untracked-files=no");
assertExactHostedCheckout({
  liveCheckoutCommit,
  liveCheckoutTree,
  liveParents,
  integrationCommit,
  integrationTree,
  candidateHead,
  candidateTree,
  baseCommit,
  trackedStatus,
});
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
