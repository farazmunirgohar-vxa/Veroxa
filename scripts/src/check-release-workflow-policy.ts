import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";

const root = resolve(import.meta.dirname, "../..");
const read = (path: string): string =>
  readFileSync(resolve(root, path), "utf8");
const failures: string[] = [];
const must = (condition: boolean, message: string): void => {
  if (!condition) failures.push(message);
};

const workflows = {
  CI: ".github/workflows/ci.yml",
  "Sites Verify": ".github/workflows/sites-verify.yml",
  "Supabase Verify": ".github/workflows/supabase-verify.yml",
  "Veroxa Verify": ".github/workflows/veroxa-verify.yml",
} as const;

for (const [name, path] of Object.entries(workflows)) {
  const source = read(path);
  must(
    source.includes(`name: ${name}`),
    `${path} must retain hosted check name ${name}.`,
  );
  must(
    /^\s*pull_request:\s*$/m.test(source),
    `${path} must run for pull requests.`,
  );
  must(
    /^\s*workflow_dispatch:\s*$/m.test(source),
    `${path} must remain manually verifiable.`,
  );
  const pullRequestBlock =
    source.match(
      /^\s*pull_request:\s*$([\s\S]*?)(?=^\S|^\s{0,2}push:|^\s{0,2}permissions:)/m,
    )?.[1] ?? "";
  const pushBlock =
    source.match(/^\s*push:\s*$([\s\S]*?)(?=^\S|^\s{0,2}permissions:)/m)?.[1] ??
    "";
  must(
    /branches:\s*(?:\[\s*main\s*\]|\n\s*-\s*main)/m.test(pullRequestBlock),
    `${path} must target pull requests into main.`,
  );
  must(
    /branches:\s*(?:\[\s*main\s*\]|\n\s*-\s*main)/m.test(pushBlock),
    `${path} must run after pushes to main.`,
  );
  must(
    !/\n\s+paths(?:-ignore)?:/m.test(pullRequestBlock),
    `${path} must not path-filter required PR checks.`,
  );
  must(
    !/\n\s+paths(?:-ignore)?:/m.test(pushBlock),
    `${path} must not path-filter required main checks.`,
  );
  must(
    !/VEROXA_AI_AUDIT_ENABLED:\s*["']?true/i.test(source),
    `${path} must not enable paid AI calls.`,
  );
  must(
    !/(?:wrangler|vercel)\s+deploy|supabase\s+functions\s+deploy|sites_(?:save|deploy)|deploy_site_version/i.test(
      source,
    ),
    `${path} must verify only and must not deploy production.`,
  );
}

const ci = read(workflows.CI);
const veroxa = read(workflows["Veroxa Verify"]);
for (const [name, source] of [
  ["CI", ci],
  ["Veroxa Verify", veroxa],
] as const) {
  must(
    source.includes("check-current-release"),
    `${name} must run the current release-controller guard.`,
  );
  must(
    source.includes("check-release-ledger"),
    `${name} must validate the live structured GitHub issue ledger.`,
  );
  must(
    /permissions:\s*\n(?:\s+\w[\w-]*:\s*\w+\s*\n)*\s+issues:\s*read/m.test(
      source,
    ),
    `${name} must grant read-only issue access for live ledger validation.`,
  );
  must(
    !source.includes("check-deployment-manifest"),
    `${name} must not run the retired fingerprint manifest gate.`,
  );
}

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
  expected: readonly string[],
): boolean => same(Object.keys(value).sort(), [...expected].sort());

const parsed = Object.fromEntries(
  Object.entries(workflows).map(([name, path]) => [
    name,
    objectAt(parse(read(path)) as unknown),
  ]),
) as Record<keyof typeof workflows, Record<string, unknown>>;

for (const name of Object.keys(workflows) as (keyof typeof workflows)[]) {
  const workflow = parsed[name];
  const expectedPermissions =
    name === "CI"
      ? { actions: "read", contents: "read", issues: "read" }
      : name === "Veroxa Verify"
        ? { contents: "read", issues: "read" }
        : { contents: "read" };
  must(
    same(objectAt(workflow.permissions), expectedPermissions),
    name + " permissions must equal the reviewed read-only allowlist.",
  );
  const triggers = objectAt(workflow.on);
  must(
    "workflow_dispatch" in triggers &&
      "pull_request" in triggers &&
      "push" in triggers,
    name +
      " must structurally define manual, pull-request, and main-push triggers.",
  );
  must(
    same(arrayAt(objectAt(triggers.pull_request).branches), ["main"]) &&
      !("paths" in objectAt(triggers.pull_request)) &&
      !("paths-ignore" in objectAt(triggers.pull_request)),
    name + " pull-request trigger must target every change into main.",
  );
  must(
    same(arrayAt(objectAt(triggers.push).branches), ["main"]) &&
      exactKeys(objectAt(triggers.push), ["branches"]),
    name + " push trigger must target every main update.",
  );
}

const ciStepNames = [
  "Checkout",
  "Setup Node.js",
  "Enable pnpm with Corepack",
  "Install dependencies",
  "Verify repository boundary and release policy",
  "Typecheck",
  "Build",
  "Current Veroxa guardrails",
  "Resolve prior durable release checkpoint",
  "Validate final live structured release ledger",
  "Generate gate-bound release checkpoint",
  "Upload durable release checkpoint",
] as const;

const structuralCiFailures = (workflow: Record<string, unknown>): string[] => {
  const problems: string[] = [];
  const requireValue = (condition: boolean, message: string): void => {
    if (!condition) problems.push(message);
  };
  const triggers = objectAt(workflow.on);
  requireValue(
    exactKeys(workflow, ["name", "on", "permissions", "concurrency", "jobs"]),
    "CI top-level controls drifted",
  );
  requireValue(workflow.name === "CI", "CI workflow name drifted");
  requireValue(
    exactKeys(triggers, [
      "workflow_dispatch",
      "pull_request",
      "push",
      "issue_comment",
      "issues",
    ]),
    "CI trigger allowlist drifted",
  );
  const pullRequest = objectAt(triggers.pull_request);
  requireValue(
    same(arrayAt(pullRequest.types), [
      "opened",
      "synchronize",
      "reopened",
      "converted_to_draft",
      "ready_for_review",
    ]),
    "pull_request draft and ready event types drifted",
  );
  requireValue(
    same(arrayAt(pullRequest.branches), ["main"]) &&
      exactKeys(pullRequest, ["types", "branches"]),
    "pull_request branch or controls drifted",
  );
  requireValue(
    same(objectAt(triggers.push), { branches: ["main"] }),
    "main push trigger drifted",
  );
  requireValue(
    exactKeys(objectAt(triggers.issue_comment), ["types"]),
    "issue_comment controls drifted",
  );
  requireValue(
    same(arrayAt(objectAt(triggers.issue_comment).types), [
      "created",
      "edited",
      "deleted",
    ]),
    "issue_comment checkpoint event types drifted",
  );
  requireValue(
    exactKeys(objectAt(triggers.issues), ["types"]),
    "issue controls drifted",
  );
  requireValue(
    same(arrayAt(objectAt(triggers.issues).types), [
      "closed",
      "reopened",
      "locked",
      "unlocked",
    ]),
    "issue state checkpoint event types drifted",
  );
  requireValue(
    exactKeys(objectAt(triggers.workflow_dispatch), ["inputs"]) &&
      exactKeys(objectAt(objectAt(triggers.workflow_dispatch).inputs), [
        "release_scope",
        "pull_request_number",
        "expected_head",
      ]),
    "manual dispatch identity inputs drifted",
  );
  const dispatchInputs = objectAt(objectAt(triggers.workflow_dispatch).inputs);
  requireValue(
    same(dispatchInputs, {
      release_scope: {
        description: "Exact release identity scope",
        required: true,
        type: "choice",
        options: ["pull_request", "main"],
      },
      pull_request_number: {
        description: "Contracted pull request number",
        required: true,
        type: "string",
      },
      expected_head: {
        description: "Exact live pull-request or main head SHA",
        required: true,
        type: "string",
      },
    }),
    "manual dispatch input definitions drifted",
  );
  requireValue(
    same(objectAt(workflow.permissions), {
      actions: "read",
      contents: "read",
      issues: "read",
    }),
    "CI permissions are not the exact read-only allowlist",
  );
  requireValue(
    same(objectAt(workflow.concurrency), {
      group: "veroxa-release-controller-${{ github.repository }}",
      "cancel-in-progress": false,
    }),
    "CI checkpoint concurrency is not globally serialized",
  );
  const jobs = objectAt(workflow.jobs);
  requireValue(exactKeys(jobs, ["checks"]), "CI must contain only checks");
  const job = objectAt(jobs.checks);
  requireValue(
    exactKeys(job, ["if", "name", "runs-on", "timeout-minutes", "steps"]),
    "CI checks job contains an unreviewed control",
  );
  requireValue(
    job.if ===
      "github.event_name != 'issue_comment' && github.event_name != 'issues' || github.event.issue.user.login == github.repository_owner && contains(github.event.issue.body, '<!-- veroxa-release-ledger:v1 -->')",
    "issue-event authority filter drifted",
  );
  const steps = arrayAt(job.steps).map(objectAt);
  requireValue(
    same(
      steps.map((step) => step.name),
      ciStepNames,
    ),
    "critical step order or last-step upload drifted",
  );
  for (const [index, step] of steps.entries()) {
    requireValue(
      typeof step.name === "string",
      "step " + index + " is unnamed",
    );
    requireValue(!("if" in step), "step " + index + " is skippable");
    requireValue(
      !("continue-on-error" in step),
      "step " + index + " suppresses errors",
    );
  }
  const checkout = steps[0] ?? {};
  requireValue(
    same(checkout, {
      name: "Checkout",
      uses: "actions/checkout@v4",
      with: {
        "fetch-depth": 0,
        ref: "${{ github.event_name == 'workflow_dispatch' && inputs.expected_head || '' }}",
      },
    }),
    "checkout identity controls drifted",
  );
  requireValue(
    same(steps[1], {
      name: "Setup Node.js",
      uses: "actions/setup-node@v4",
      with: { "node-version": 22 },
    }),
    "Node setup controls drifted",
  );
  requireValue(
    same(steps[2], {
      name: "Enable pnpm with Corepack",
      run: "corepack enable\ncorepack prepare pnpm@10.12.1 --activate\npnpm --version\n",
    }),
    "package-manager setup controls drifted",
  );
  requireValue(
    same(steps[3], {
      name: "Install dependencies",
      run: "pnpm install --frozen-lockfile",
    }),
    "dependency installation controls drifted",
  );
  requireValue(
    same(steps[4], {
      name: "Verify repository boundary and release policy",
      run:
        "pnpm --filter @workspace/scripts run check-retired-source-removed\n" +
        "pnpm --filter @workspace/scripts run check-current-release\n" +
        "pnpm --filter @workspace/scripts run check-release-workflow-policy\n",
    }),
    "release-policy test controls drifted",
  );
  requireValue(
    same(steps[5], { name: "Typecheck", run: "pnpm run typecheck" }),
    "typecheck control drifted",
  );
  requireValue(
    same(steps[6], { name: "Build", run: "pnpm run build" }),
    "build control drifted",
  );
  requireValue(
    same(steps[7], {
      name: "Current Veroxa guardrails",
      run: "pnpm run verify:veroxa",
    }),
    "Veroxa guardrail control drifted",
  );
  const resolvePrior = steps[8] ?? {};
  requireValue(
    exactKeys(resolvePrior, ["name", "id", "env", "run"]),
    "prior resolver controls drifted",
  );
  requireValue(
    resolvePrior.id === "prior-checkpoint",
    "prior resolver id drifted",
  );
  requireValue(
    resolvePrior.run ===
      "pnpm --filter @workspace/scripts run resolve-prior-release-checkpoint",
    "prior resolver command drifted",
  );
  requireValue(
    same(objectAt(resolvePrior.env), {
      GH_TOKEN: "${{ github.token }}",
      VEROXA_PRIOR_LEDGER_CHECKPOINT_OUTPUT:
        "${{ runner.temp }}/veroxa-prior-ledger-tail.json",
    }),
    "prior resolver environment drifted",
  );
  const ledger = steps[9] ?? {};
  requireValue(
    exactKeys(ledger, ["name", "env", "run"]),
    "final ledger controls drifted",
  );
  requireValue(
    ledger.run === "pnpm --filter @workspace/scripts run check-release-ledger",
    "final ledger command drifted",
  );
  requireValue(
    same(objectAt(ledger.env), {
      GH_TOKEN: "${{ github.token }}",
      VEROXA_ENFORCE_RELEASE_EXECUTION_CONTEXT: "true",
      VEROXA_PRIOR_LEDGER_CHECKPOINT_INPUT:
        "${{ steps.prior-checkpoint.outputs.checkpoint-found == 'true' && format('{0}/veroxa-prior-ledger-tail.json', runner.temp) || '' }}",
      VEROXA_LEDGER_CHECKPOINT_OUTPUT:
        "${{ runner.temp }}/veroxa-release-ledger-tail.json",
      VEROXA_CHECKPOINT_ADMISSION_OUTPUT:
        "${{ runner.temp }}/veroxa-checkpoint-admission.json",
    }),
    "final ledger environment drifted",
  );
  const generate = steps[10] ?? {};
  requireValue(
    exactKeys(generate, ["name", "env", "run"]),
    "checkpoint generator controls drifted",
  );
  requireValue(
    generate.run ===
      "pnpm --filter @workspace/scripts run generate-deployment-attestation",
    "checkpoint generator command drifted",
  );
  requireValue(
    same(objectAt(generate.env), {
      VEROXA_ATTESTATION_OUTPUT:
        "${{ runner.temp }}/veroxa-release-checkpoint.json",
      VEROXA_LEDGER_CHECKPOINT_INPUT:
        "${{ runner.temp }}/veroxa-release-ledger-tail.json",
      VEROXA_CHECKPOINT_ADMISSION_INPUT:
        "${{ runner.temp }}/veroxa-checkpoint-admission.json",
    }),
    "checkpoint generator environment drifted",
  );
  const upload = steps[11] ?? {};
  requireValue(
    exactKeys(upload, ["name", "uses", "with"]),
    "checkpoint upload controls drifted",
  );
  requireValue(
    upload.uses === "actions/upload-artifact@v4",
    "checkpoint upload action drifted",
  );
  requireValue(
    same(objectAt(upload.with), {
      name: "veroxa-release-checkpoint-v1-${{ steps.prior-checkpoint.outputs.release-id }}-${{ github.event.pull_request.head.sha || github.sha }}-${{ github.run_id }}-${{ github.run_attempt }}",
      path: "${{ runner.temp }}/veroxa-release-checkpoint.json",
      "if-no-files-found": "error",
      "retention-days": 90,
    }),
    "checkpoint artifact identity, path, or retention drifted",
  );
  return problems;
};

for (const problem of structuralCiFailures(parsed.CI)) {
  failures.push("CI structural policy: " + problem + ".");
}

const fixtureSteps = (
  workflow: Record<string, unknown>,
): Record<string, unknown>[] =>
  arrayAt(objectAt(objectAt(workflow.jobs).checks).steps).map(objectAt);
const expectStructuralReject = (
  name: string,
  mutate: (workflow: Record<string, unknown>) => void,
): void => {
  const fixture = structuredClone(parsed.CI);
  mutate(fixture);
  must(
    structuralCiFailures(fixture).length > 0,
    "CI structural policy accepted " + name + ".",
  );
};
expectStructuralReject("continue-on-error", (workflow) => {
  fixtureSteps(workflow)[9]!["continue-on-error"] = true;
});
expectStructuralReject("if false", (workflow) => {
  fixtureSteps(workflow)[10]!.if = false;
});
expectStructuralReject("pre-test upload", (workflow) => {
  const steps = fixtureSteps(workflow);
  const upload = steps.splice(11, 1)[0];
  steps.splice(5, 0, upload!);
  objectAt(objectAt(workflow.jobs).checks).steps = steps;
});
expectStructuralReject("intervening checkpoint writer", (workflow) => {
  const steps = fixtureSteps(workflow);
  steps.splice(10, 0, { name: "Rewrite tail", run: "echo forged" });
  objectAt(objectAt(workflow.jobs).checks).steps = steps;
});
expectStructuralReject("extra write permission", (workflow) => {
  objectAt(workflow.permissions).checks = "write";
});
expectStructuralReject("missing prior checkpoint input", (workflow) => {
  delete objectAt(fixtureSteps(workflow)[9]!.env)
    .VEROXA_PRIOR_LEDGER_CHECKPOINT_INPUT;
});

if (failures.length > 0) {
  console.error("Release workflow policy failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(
  "PASS: four read-only hosted workflows cover every pull request and main push; CI and Veroxa Verify validate the live release ledger; CI uploads candidate-bound evidence; no workflow can deploy production.",
);
