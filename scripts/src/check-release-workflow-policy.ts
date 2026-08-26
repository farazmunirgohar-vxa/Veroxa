import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";

const root = resolve(import.meta.dirname, "../..");
const workflowDirectory = resolve(root, ".github/workflows");
const workflowPaths = readdirSync(workflowDirectory)
  .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
  .sort()
  .map((name) => `.github/workflows/${name}`);
const sources = new Map(
  workflowPaths.map((path) => [
    path,
    readFileSync(resolve(root, path), "utf8"),
  ]),
);
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const objectAt = (value: unknown): Record<string, unknown> =>
  isObject(value) ? value : {};
const arrayAt = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];
const sortedValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sortedValue);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortedValue(value[key])]),
  );
};
const same = (left: unknown, right: unknown): boolean =>
  JSON.stringify(sortedValue(left)) === JSON.stringify(sortedValue(right));
const exactKeys = (
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean => same(Object.keys(value).sort(), [...keys].sort());
const parsed = Object.fromEntries(
  [...sources].map(([path, source]) => [
    path,
    objectAt(parse(source) as unknown),
  ]),
) as Record<string, Record<string, unknown>>;
const failures: string[] = [];
const must = (condition: boolean, message: string): void => {
  if (!condition) failures.push(message);
};

const checkoutPin = "actions/checkout@11d5960a326750d5838078e36cf38b85af677262";
const nodePin = "actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020";
const uploadPin =
  "actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02";
const pristineCheckoutCommand =
  'test -z "$(git status --porcelain --untracked-files=all)"';
const hostedAttestationGeneratorSource = readFileSync(
  resolve(root, "scripts/trusted/generate-hosted-check-attestation.mjs"),
  "utf8",
);
const dispatchInputs = {
  pull_request_number: {
    description: "Contracted pull request number",
    required: true,
    type: "string",
  },
  expected_head: {
    description: "Exact live main head SHA",
    required: true,
    type: "string",
  },
};
const checkoutRef =
  "${{ github.event_name == 'workflow_dispatch' && inputs.expected_head || '' }}";
const requiredWorkflows = {
  ".github/workflows/ci.yml": {
    workflowName: "CI",
    jobKey: "checks",
    jobName: "CI Checks",
    permissions: {
      actions: "read",
      checks: "read",
      contents: "read",
      issues: "read",
    },
  },
  ".github/workflows/sites-verify.yml": {
    workflowName: "Sites Verify",
    jobKey: "verify",
    jobName: "Sites Verify",
    permissions: { contents: "read" },
  },
  ".github/workflows/supabase-verify.yml": {
    workflowName: "Supabase Verify",
    jobKey: "database",
    jobName: "Supabase Verify",
    permissions: { contents: "read" },
  },
  ".github/workflows/veroxa-verify.yml": {
    workflowName: "Veroxa Verify",
    jobKey: "verify",
    jobName: "Veroxa Verify",
    permissions: { contents: "read", issues: "read" },
  },
} as const;
const controllerPath = ".github/workflows/release-controller.yml";

const stepsFor = (
  workflow: Record<string, unknown>,
  jobKey: string,
): Record<string, unknown>[] =>
  arrayAt(objectAt(objectAt(workflow.jobs)[jobKey]).steps).map(objectAt);
const usesArePinned = (steps: readonly Record<string, unknown>[]): boolean =>
  steps.every((step) => {
    if (!("uses" in step)) return true;
    return (
      typeof step.uses === "string" &&
      (step.uses.startsWith("./") || /@[a-f0-9]{40}$/u.test(step.uses))
    );
  });

const requiredWorkflowFailures = (
  path: keyof typeof requiredWorkflows,
  workflow: Record<string, unknown>,
  source: string,
): string[] => {
  const problems: string[] = [];
  const requireValue = (condition: boolean, message: string): void => {
    if (!condition) problems.push(message);
  };
  const policy = requiredWorkflows[path];
  requireValue(workflow.name === policy.workflowName, "workflow name drifted");
  requireValue(
    same(objectAt(workflow.permissions), policy.permissions),
    "permissions are not the exact read-only allowlist",
  );
  const triggers = objectAt(workflow.on);
  requireValue(
    "workflow_dispatch" in triggers &&
      "pull_request" in triggers &&
      "push" in triggers,
    "required trigger is missing",
  );
  const pullRequest = objectAt(triggers.pull_request);
  requireValue(
    same(arrayAt(pullRequest.branches), ["main"]) &&
      !("paths" in pullRequest) &&
      !("paths-ignore" in pullRequest),
    "pull-request trigger does not cover every change into main",
  );
  requireValue(
    same(objectAt(triggers.push), { branches: ["main"] }),
    "main push trigger drifted",
  );
  const workflowDispatch = objectAt(triggers.workflow_dispatch);
  const expectedDispatchInputs =
    path === ".github/workflows/ci.yml"
      ? {
          ...dispatchInputs,
          expected_head: {
            ...dispatchInputs.expected_head,
            description: "Exact live pull-request or main head SHA",
          },
        }
      : dispatchInputs;
  requireValue(
    same(workflowDispatch, { inputs: expectedDispatchInputs }),
    "manual exact-head inputs drifted",
  );
  const jobs = objectAt(workflow.jobs);
  requireValue(
    policy.jobKey in jobs,
    `canonical ${policy.jobKey} job is missing`,
  );
  const job = objectAt(jobs[policy.jobKey]);
  requireValue(job.name === policy.jobName, "hosted check job name drifted");
  const steps = stepsFor(workflow, policy.jobKey);
  requireValue(steps.length > 0, "workflow has no steps");
  requireValue(usesArePinned(steps), "remote action is not pinned by commit");
  const checkout = steps.find((step) =>
    String(step.uses ?? "").startsWith("actions/checkout@"),
  );
  requireValue(checkout?.uses === checkoutPin, "checkout action pin drifted");
  requireValue(
    objectAt(checkout?.with)["fetch-depth"] === 0 &&
      objectAt(checkout?.with).ref === checkoutRef,
    "checkout does not bind full history and manual exact head",
  );
  const checkoutIndex = checkout ? steps.indexOf(checkout) : -1;
  const pristineCheckout = steps[checkoutIndex + 1];
  requireValue(
    checkoutIndex >= 0 &&
      pristineCheckout?.name === "Verify pristine exact checkout" &&
      pristineCheckout.run === pristineCheckoutCommand,
    "pristine checkout is not proven immediately after checkout",
  );
  requireValue(
    !/(?:wrangler|vercel)\s+deploy|supabase\s+functions\s+deploy|sites_(?:save|deploy)|deploy_site_version/iu.test(
      source,
    ),
    "verification workflow contains a production deployment command",
  );
  requireValue(
    !/VEROXA_AI_AUDIT_ENABLED:\s*["']?true/iu.test(source),
    "verification workflow enables paid AI calls",
  );
  if (path === ".github/workflows/ci.yml") {
    const names = steps.map((step) => step.name);
    requireValue(
      names.at(-1) === "Upload durable release checkpoint" &&
        steps.at(-1)?.uses === uploadPin,
      "durable checkpoint is not the final pinned upload",
    );
    const policyStep = steps.find(
      (step) => step.name === "Verify repository boundary and release policy",
    );
    const policyRun = String(policyStep?.run ?? "");
    for (const command of [
      "check-retired-source-removed",
      "check-web-target-lock",
      "check-current-release",
      "check-release-checkpoint-continuity",
      "check-trusted-controller-bundles",
      "check-release-workflow-policy",
      "check-trusted-release-controller",
    ]) {
      requireValue(policyRun.includes(command), `CI omits ${command}`);
    }
    requireValue(
      steps.some(
        (step) => step.name === "Validate final live structured release ledger",
      ) &&
        steps.some(
          (step) => step.name === "Generate gate-bound release checkpoint",
        ),
      "CI omits final live ledger or checkpoint generation",
    );
    for (const step of steps) {
      requireValue(!("if" in step), "CI critical step is skippable");
      requireValue(
        !("continue-on-error" in step),
        "CI critical step suppresses failure",
      );
    }
  } else {
    const finalSteps = steps.slice(-2);
    requireValue(
      finalSteps[0]?.name === "Generate exact hosted-check attestation" &&
        finalSteps[1]?.name === "Upload exact hosted-check attestation" &&
        finalSteps[1]?.uses === uploadPin,
      "hosted attestation is not the final pinned generate/upload pair",
    );
    requireValue(
      finalSteps.every(
        (step) => step.if === "github.event_name == 'pull_request'",
      ),
      "hosted attestation is not restricted to immutable PR integration",
    );
    requireValue(
      String(finalSteps[0]?.run ?? "").includes(
        "scripts/trusted/generate-hosted-check-attestation.mjs",
      ),
      "hosted attestation generator drifted",
    );
    for (const step of steps.slice(0, -2)) {
      requireValue(!("if" in step), "hosted verification step is skippable");
      requireValue(
        !("continue-on-error" in step),
        "hosted verification step suppresses failure",
      );
    }
  }
  return problems;
};

const controllerFailures = (
  workflow: Record<string, unknown>,
  source: string,
): string[] => {
  const problems: string[] = [];
  const requireValue = (condition: boolean, message: string): void => {
    if (!condition) problems.push(message);
  };
  requireValue(
    exactKeys(workflow, ["name", "on", "permissions", "concurrency", "jobs"]),
    "top-level controller controls drifted",
  );
  requireValue(workflow.name === "Release Controller", "name drifted");
  const triggers = objectAt(workflow.on);
  requireValue(
    exactKeys(triggers, ["workflow_dispatch", "issue_comment"]),
    "controller trigger allowlist drifted",
  );
  requireValue(
    same(objectAt(triggers.workflow_dispatch), {
      inputs: {
        request_base64: {
          description: "Canonical base64-encoded trusted release request",
          required: true,
          type: "string",
        },
      },
    }) && same(objectAt(triggers.issue_comment), { types: ["created"] }),
    "controller request triggers drifted",
  );
  requireValue(
    same(objectAt(workflow.permissions), {
      actions: "write",
      checks: "read",
      contents: "write",
      issues: "write",
      "pull-requests": "read",
    }),
    "controller permissions drifted",
  );
  requireValue(
    same(objectAt(workflow.concurrency), {
      group: "veroxa-release-controller-${{ github.repository }}",
      "cancel-in-progress": false,
    }),
    "controller is not globally serialized",
  );
  const jobs = objectAt(workflow.jobs);
  requireValue(exactKeys(jobs, ["control"]), "controller contains extra jobs");
  const job = objectAt(jobs.control);
  requireValue(
    typeof job.if === "string" &&
      job.if.includes("github.actor == github.repository_owner") &&
      job.if.includes("github.triggering_actor == github.repository_owner") &&
      job.if.includes("github.event.issue.number == 222") &&
      job.if.includes("github.event.sender.id == 287048686") &&
      job.if.includes("veroxa-controller-request:v1"),
    "owner, ledger, or canonical request guard drifted",
  );
  const steps = stepsFor(workflow, "control");
  const expectedNames = [
    "Checkout trusted workflow commit",
    "Setup pinned Node.js",
    "Prepare immutable operation intent",
    "Upload immutable operation intent",
    "Execute serialized operation",
    "Dispatch exact verification",
  ];
  requireValue(
    same(
      steps.map((step) => step.name),
      expectedNames,
    ),
    "controller step order drifted",
  );
  requireValue(usesArePinned(steps), "controller action is not commit-pinned");
  requireValue(
    steps[0]?.uses === checkoutPin &&
      same(objectAt(steps[0]?.with), {
        "fetch-depth": 0,
        ref: "${{ github.workflow_sha }}",
      }),
    "controller does not checkout its exact trusted workflow commit",
  );
  requireValue(
    steps[1]?.uses === nodePin &&
      same(objectAt(steps[1]?.with), { "node-version": "22.19.0" }),
    "controller Node runtime or action pin drifted",
  );
  requireValue(
    steps[2]?.id === "prepare" &&
      steps[2]?.run ===
        "node scripts/dist/run-trusted-release-controller.mjs" &&
      objectAt(steps[2]?.env).VEROXA_CONTROLLER_MODE === "prepare",
    "controller immutable intent preparation drifted",
  );
  requireValue(
    steps[3]?.uses === uploadPin &&
      String(objectAt(steps[3]?.with).name).startsWith(
        "veroxa-controller-operation-v1-${{ steps.prepare.outputs.operation-id }}-",
      ) &&
      objectAt(steps[3]?.with)["if-no-files-found"] === "error",
    "controller intent is not durably uploaded before mutation",
  );
  requireValue(
    steps[4]?.run === "node scripts/dist/run-trusted-release-controller.mjs" &&
      objectAt(steps[4]?.env).VEROXA_CONTROLLER_MODE === "execute",
    "controller execution bundle drifted",
  );
  requireValue(
    steps[5]?.run ===
      "node scripts/dist/dispatch-trusted-release-verification.mjs",
    "controller explicit verification dispatch drifted",
  );
  for (const step of steps) {
    requireValue(!("if" in step), "controller step is skippable");
    requireValue(
      !("continue-on-error" in step),
      "controller step suppresses failure",
    );
  }
  requireValue(
    !/(?:pnpm|npm|yarn|corepack)\s+(?:install|ci|prepare)|tsx|ts-node/iu.test(
      source,
    ),
    "controller executes mutable runtime dependencies",
  );
  return problems;
};

const repositoryAuthorityFailures = (
  workflows: Record<string, Record<string, unknown>>,
): string[] => {
  const problems: string[] = [];
  for (const [path, workflow] of Object.entries(workflows)) {
    const permissions = objectAt(workflow.permissions);
    if (Object.keys(permissions).length === 0) {
      problems.push(`${path} lacks explicit top-level permissions`);
    }
    for (const [scope, level] of Object.entries(permissions)) {
      if (level === "write" && path !== controllerPath) {
        problems.push(`${path} unexpectedly grants ${scope}:write`);
      }
    }
    const jobs = objectAt(workflow.jobs);
    for (const [jobName, jobValue] of Object.entries(jobs)) {
      if ("permissions" in objectAt(jobValue)) {
        problems.push(`${path} job ${jobName} overrides permissions`);
      }
    }
  }
  return problems;
};

must(
  same(workflowPaths, [
    ".github/workflows/ci.yml",
    ".github/workflows/release-controller.yml",
    ".github/workflows/sites-verify.yml",
    ".github/workflows/supabase-verify.yml",
    ".github/workflows/veroxa-verify.yml",
  ]),
  "workflow file allowlist drifted.",
);
for (const [path] of Object.entries(requiredWorkflows) as [
  keyof typeof requiredWorkflows,
  unknown,
][]) {
  for (const problem of requiredWorkflowFailures(
    path,
    parsed[path] ?? {},
    sources.get(path) ?? "",
  )) {
    failures.push(`${path}: ${problem}.`);
  }
}
for (const problem of controllerFailures(
  parsed[controllerPath] ?? {},
  sources.get(controllerPath) ?? "",
)) {
  failures.push(`${controllerPath}: ${problem}.`);
}
for (const problem of repositoryAuthorityFailures(parsed)) {
  failures.push(`${problem}.`);
}
must(
  hostedAttestationGeneratorSource.includes(
    'git(\n  "status",\n  "--porcelain",\n  "--untracked-files=no",\n)',
  ) &&
    hostedAttestationGeneratorSource.includes(
      "hosted check tracked source or index is dirty",
    ),
  "hosted attestation does not prove tracked source and index remain unchanged after verification.",
);

const expectReject = (
  name: string,
  action: (fixture: Record<string, Record<string, unknown>>) => boolean,
): void => {
  const fixture = structuredClone(parsed);
  must(action(fixture), `workflow policy accepted ${name}.`);
};
expectReject("a second workflow writer", (fixture) => {
  objectAt(fixture[".github/workflows/sites-verify.yml"]!.permissions).issues =
    "write";
  return repositoryAuthorityFailures(fixture).length > 0;
});
expectReject("mutable controller action tag", (fixture) => {
  stepsFor(fixture[controllerPath]!, "control")[0]!.uses =
    "actions/checkout@v4";
  return controllerFailures(fixture[controllerPath]!, "").length > 0;
});
expectReject("candidate controller checkout", (fixture) => {
  objectAt(stepsFor(fixture[controllerPath]!, "control")[0]!.with).ref =
    "${{ inputs.expected_head }}";
  return controllerFailures(fixture[controllerPath]!, "").length > 0;
});
expectReject("intent upload after mutation", (fixture) => {
  const steps = stepsFor(fixture[controllerPath]!, "control");
  [steps[3], steps[4]] = [steps[4]!, steps[3]!];
  objectAt(objectAt(fixture[controllerPath]!.jobs).control).steps = steps;
  return controllerFailures(fixture[controllerPath]!, "").length > 0;
});
expectReject("suppressed controller failure", (fixture) => {
  stepsFor(fixture[controllerPath]!, "control")[4]!["continue-on-error"] = true;
  return controllerFailures(fixture[controllerPath]!, "").length > 0;
});
expectReject("mutable hosted action tag", (fixture) => {
  const path = ".github/workflows/sites-verify.yml";
  stepsFor(fixture[path]!, "verify")[0]!.uses = "actions/checkout@v4";
  return requiredWorkflowFailures(path, fixture[path]!, "").length > 0;
});
expectReject("missing hosted attestation", (fixture) => {
  const path = ".github/workflows/veroxa-verify.yml";
  const steps = stepsFor(fixture[path]!, "verify").slice(0, -2);
  objectAt(objectAt(fixture[path]!.jobs).verify).steps = steps;
  return requiredWorkflowFailures(path, fixture[path]!, "").length > 0;
});
expectReject("missing pristine checkout guard", (fixture) => {
  const path = ".github/workflows/supabase-verify.yml";
  const steps = stepsFor(fixture[path]!, "database");
  steps.splice(1, 1);
  objectAt(objectAt(fixture[path]!.jobs).database).steps = steps;
  return requiredWorkflowFailures(path, fixture[path]!, "").length > 0;
});
expectReject("skippable CI checkpoint generation", (fixture) => {
  const path = ".github/workflows/ci.yml";
  const step = stepsFor(fixture[path]!, "checks").find(
    (value) => value.name === "Generate gate-bound release checkpoint",
  );
  if (step) step.if = false;
  return requiredWorkflowFailures(path, fixture[path]!, "").length > 0;
});
expectReject("verification deployment command", (fixture) => {
  const path = ".github/workflows/sites-verify.yml";
  return (
    requiredWorkflowFailures(path, fixture[path]!, "vercel deploy --prod")
      .length > 0
  );
});

if (failures.length > 0) {
  console.error("Release workflow policy failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
console.log(
  "PASS: exactly one pinned owner controller holds write authority; its immutable intent precedes mutation; all four exact-head hosted checks start pristine, preserve tracked source, stay read-only, commit-pinned, unskippable, deployment-free, and produce immutable PR evidence.",
);
