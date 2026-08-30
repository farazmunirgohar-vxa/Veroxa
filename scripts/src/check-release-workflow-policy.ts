import { execFileSync } from "node:child_process";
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
  'test "$(git rev-parse HEAD)" = "$GITHUB_SHA" && test -z "$(git status --porcelain --untracked-files=all)"';
const independentMergeAutomationCommand =
  'test "$VEROXA_PULL_REQUEST_ACTION" != "auto_merge_enabled" && test "$VEROXA_PULL_REQUEST_ACTION" != "enqueued" && test "$VEROXA_PULL_REQUEST_AUTO_MERGE_DISABLED" = "true"';
const hostedAttestationGeneratorSource = readFileSync(
  resolve(root, "scripts/trusted/generate-hosted-check-attestation.mjs"),
  "utf8",
);
const trustedControllerRunnerSource = readFileSync(
  resolve(root, "scripts/src/run-trusted-release-controller.ts"),
  "utf8",
);
const trustedControllerCoreSource = readFileSync(
  resolve(root, "scripts/src/trusted-release-controller-core.ts"),
  "utf8",
);
const hostedLedgerCheckerSource = readFileSync(
  resolve(root, "scripts/src/check-release-ledger.ts"),
  "utf8",
);
const priorCheckpointResolverSource = readFileSync(
  resolve(root, "scripts/src/resolve-prior-release-checkpoint.ts"),
  "utf8",
);
const verificationDispatcherSource = readFileSync(
  resolve(root, "scripts/src/dispatch-trusted-release-verification.ts"),
  "utf8",
);
const releaseAttestationGeneratorSource = readFileSync(
  resolve(root, "scripts/src/generate-release-attestation.ts"),
  "utf8",
);
const durableIntakeErratumSource = readFileSync(
  resolve(
    root,
    "artifacts/veroxa/docs/release/ERR_T026_DIGEST_BOUNDARY_001.md",
  ),
  "utf8",
);
const durableIntakeHistoricalContractSource = readFileSync(
  resolve(
    root,
    "artifacts/veroxa/docs/release/MOMO_UPLOAD_READY_RELIABILITY_REPAIR.md",
  ),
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
      "pull-requests": "read",
    },
    topLevelKeys: ["name", "on", "permissions", "concurrency", "jobs"],
    triggerKeys: ["workflow_dispatch", "pull_request", "push"],
    jobKeys: ["name", "runs-on", "timeout-minutes", "steps"],
    stepNames: [
      "Checkout",
      "Verify pristine exact checkout",
      "Reject independent GitHub merge automation",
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
    ],
  },
  ".github/workflows/sites-verify.yml": {
    workflowName: "Sites Verify",
    jobKey: "verify",
    jobName: "Sites Verify",
    permissions: { contents: "read" },
    topLevelKeys: ["name", "on", "permissions", "concurrency", "jobs"],
    triggerKeys: ["workflow_dispatch", "pull_request", "push"],
    jobKeys: ["name", "runs-on", "timeout-minutes", "defaults", "steps"],
    stepNames: [
      "Checkout",
      "Verify pristine exact checkout",
      "Setup Node.js",
      "Install Sites dependencies",
      "Build, validate artifact, and test rendered routes",
      "Lint Sites delivery layer",
      "Generate exact hosted-check attestation",
      "Upload exact hosted-check attestation",
    ],
  },
  ".github/workflows/supabase-verify.yml": {
    workflowName: "Supabase Verify",
    jobKey: "database",
    jobName: "Supabase Verify",
    permissions: { contents: "read" },
    topLevelKeys: ["name", "on", "permissions", "jobs"],
    triggerKeys: ["workflow_dispatch", "pull_request", "push"],
    jobKeys: ["name", "runs-on", "timeout-minutes", "steps"],
    stepNames: [
      checkoutPin,
      "Verify pristine exact checkout",
      "supabase/setup-cli@ab058987d8d6c725971f6cf9d0b5c98467e30bd1",
      "denoland/setup-deno@22d081ff2d3a40755e97629de92e3bcbfa7cf2ed",
      "Verify pinned CLI and reviewed config",
      "Verify Edge functions",
      "Apply the frozen v4 chain and 7 reviewed follow-ups",
      "Run database tests",
      "Verify tests queued no outbound database request",
      "Lint database functions",
      "Generate exact hosted-check attestation",
      "Upload exact hosted-check attestation",
    ],
  },
  ".github/workflows/veroxa-verify.yml": {
    workflowName: "Veroxa Verify",
    jobKey: "verify",
    jobName: "Veroxa Verify",
    permissions: {
      actions: "read",
      contents: "read",
      issues: "read",
      "pull-requests": "read",
    },
    topLevelKeys: ["name", "on", "permissions", "concurrency", "jobs"],
    triggerKeys: ["workflow_dispatch", "pull_request", "push"],
    jobKeys: ["name", "runs-on", "timeout-minutes", "steps"],
    stepNames: [
      "Checkout",
      "Verify pristine exact checkout",
      "Setup Node.js",
      "Enable pnpm with Corepack",
      "Install dependencies",
      "Typecheck",
      "Veroxa verify",
      "Generate exact hosted-check attestation",
      "Upload exact hosted-check attestation",
    ],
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
  requireValue(
    exactKeys(workflow, policy.topLevelKeys),
    "top-level workflow controls drifted",
  );
  requireValue(workflow.name === policy.workflowName, "workflow name drifted");
  requireValue(
    same(objectAt(workflow.permissions), policy.permissions),
    "permissions are not the exact read-only allowlist",
  );
  const expectedConcurrency =
    path === ".github/workflows/ci.yml"
      ? {
          group: "veroxa-release-controller-${{ github.repository }}",
          "cancel-in-progress": false,
        }
      : path === ".github/workflows/sites-verify.yml"
        ? {
            group: "sites-verify-${{ github.workflow }}-${{ github.ref }}",
            "cancel-in-progress": true,
          }
        : path === ".github/workflows/veroxa-verify.yml"
          ? {
              group: "veroxa-verify-${{ github.workflow }}-${{ github.ref }}",
              "cancel-in-progress": true,
            }
          : undefined;
  requireValue(
    expectedConcurrency === undefined
      ? !("concurrency" in workflow)
      : same(objectAt(workflow.concurrency), expectedConcurrency),
    "workflow concurrency controls drifted",
  );
  const triggers = objectAt(workflow.on);
  requireValue(
    exactKeys(triggers, policy.triggerKeys),
    "trigger allowlist drifted",
  );
  const pullRequest = objectAt(triggers.pull_request);
  const expectedPullRequest =
    path === ".github/workflows/ci.yml"
      ? {
          types: [
            "opened",
            "synchronize",
            "reopened",
            "converted_to_draft",
            "ready_for_review",
            "auto_merge_enabled",
            "auto_merge_disabled",
            "enqueued",
            "dequeued",
          ],
          branches: ["main"],
        }
      : { branches: ["main"] };
  requireValue(
    same(pullRequest, expectedPullRequest),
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
    exactKeys(jobs, [policy.jobKey]),
    `canonical ${policy.jobKey} job allowlist drifted`,
  );
  const job = objectAt(jobs[policy.jobKey]);
  requireValue(exactKeys(job, policy.jobKeys), "job controls drifted");
  requireValue(job.name === policy.jobName, "hosted check job name drifted");
  requireValue(
    job["runs-on"] === "ubuntu-latest" && job["timeout-minutes"] === 20,
    "job runtime or timeout drifted",
  );
  if (path === ".github/workflows/sites-verify.yml") {
    requireValue(
      same(objectAt(job.defaults), {
        run: { "working-directory": "artifacts/veroxa-sites" },
      }),
      "Sites working-directory boundary drifted",
    );
  }
  const steps = stepsFor(workflow, policy.jobKey);
  requireValue(steps.length > 0, "workflow has no steps");
  requireValue(
    same(
      steps.map((step) => step.name ?? step.uses),
      policy.stepNames,
    ),
    "critical step allowlist or order drifted",
  );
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
    const independentMergeAutomation = steps[checkoutIndex + 2];
    requireValue(
      independentMergeAutomation?.name ===
        "Reject independent GitHub merge automation" &&
        same(objectAt(independentMergeAutomation.env), {
          VEROXA_PULL_REQUEST_ACTION: "${{ github.event.action }}",
          VEROXA_PULL_REQUEST_AUTO_MERGE_DISABLED:
            "${{ github.event_name != 'pull_request' || github.event.pull_request.auto_merge == null }}",
        }) &&
        independentMergeAutomation.run === independentMergeAutomationCommand,
      "independent GitHub merge automation guard drifted",
    );
    const finalSteps = steps.slice(-3);
    requireValue(
      same(
        finalSteps.map((step) => step.name),
        [
          "Validate final live structured release ledger",
          "Generate gate-bound release checkpoint",
          "Upload durable release checkpoint",
        ],
      ) && finalSteps[2]?.uses === uploadPin,
      "final live read, checkpoint generation, and pinned upload are not adjacent and terminal",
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
    for (const step of finalSteps) {
      requireValue(
        !("continue-on-error" in step),
        "hosted attestation step suppresses failure",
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
      job.if.includes("github.event_name == 'workflow_dispatch'") &&
      job.if.includes("github.event_name == 'issue_comment'") &&
      job.if.includes("github.event.sender.login == github.repository_owner") &&
      job.if.includes("github.event.sender.id == 287048686") &&
      job.if.includes("veroxa-controller-request:v1") &&
      !job.if.includes("github.event.issue.number =="),
    "owner-comment or workflow-dispatch request guard drifted",
  );
  const steps = stepsFor(workflow, "control");
  const expectedNames = [
    "Checkout trusted workflow commit",
    "Setup pinned Node.js",
    "Prepare immutable operation intent",
    "Upload immutable operation intent",
    "Execute serialized operation",
    "Restore exact ledger locks",
    "Upload immutable operation result",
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
    steps[5]?.run === "node scripts/dist/run-trusted-release-controller.mjs" &&
      steps[5]?.if ===
        "${{ always() && steps.prepare.outcome == 'success' }}" &&
      objectAt(steps[5]?.env).VEROXA_CONTROLLER_MODE === "repair_locks" &&
      objectAt(steps[5]?.env).VEROXA_CONTROLLER_REQUEST_BASE64 ===
        "${{ inputs.request_base64 }}",
    "controller exact-ledger relock recovery drifted",
  );
  requireValue(
    steps[6]?.uses === uploadPin &&
      String(objectAt(steps[6]?.with).name).startsWith(
        "veroxa-controller-result-v1-${{ steps.prepare.outputs.operation-id }}-",
      ) &&
      objectAt(steps[6]?.with).path ===
        "${{ runner.temp }}/veroxa-controller-operation-result.json" &&
      objectAt(steps[6]?.with)["if-no-files-found"] === "error",
    "controller result is not durably uploaded after mutation",
  );
  requireValue(
    steps[7]?.run ===
      "node scripts/dist/dispatch-trusted-release-verification.mjs",
    "controller explicit verification dispatch drifted",
  );
  for (const [index, step] of steps.entries()) {
    requireValue(
      index === 5 || !("if" in step),
      "controller step is skippable",
    );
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

const sourceOccurrenceCount = (source: string, token: string): number =>
  source.split(token).length - 1;

const mergeAutomationPolicyFailures = (
  runnerSource: string,
  coreSource: string,
): string[] => {
  const problems: string[] = [];
  const requireValue = (condition: boolean, message: string): void => {
    if (!condition) problems.push(message);
  };
  for (const token of [
    "autoMergeRequest{enabledAt mergeMethod}",
    "isInMergeQueue",
    "isMergeQueueEnabled",
    "mergeQueue{id}",
    "mergeQueueEntry{id state}",
    "mergeStateStatus",
  ]) {
    requireValue(
      runnerSource.includes(token),
      `exact-PR GraphQL readback omits ${token}`,
    );
  }
  requireValue(
    runnerSource.includes("parseTrustedPullRequestMergeAutomationGraphql(") &&
      coreSource.includes("repository.nameWithOwner !== expectedRepository") &&
      coreSource.includes("pull.number !== expectedPullRequestNumber") &&
      coreSource.includes('!("autoMergeRequest" in pull)') &&
      coreSource.includes('!("mergeQueue" in pull)') &&
      coreSource.includes('!("mergeQueueEntry" in pull)'),
    "exact-PR GraphQL identity or nullable-field presence checks drifted",
  );
  requireValue(
    runnerSource.includes("parseTrustedRepositoryAllowsAutoMerge(") &&
      coreSource.includes("value.full_name !== expectedRepository") &&
      coreSource.includes('value.default_branch !== "main"') &&
      coreSource.includes('typeof value.allow_auto_merge !== "boolean"') &&
      coreSource.includes("return value.allow_auto_merge"),
    "live repository allow_auto_merge readback drifted",
  );
  requireValue(
    runnerSource.includes("parseTrustedRestAutoMergeRequestPresent(value)") &&
      coreSource.includes('!("auto_merge" in value)') &&
      coreSource.includes("return value.auto_merge !== null"),
    "REST pull-request auto_merge presence/readback drifted",
  );
  requireValue(
    runnerSource.includes("/rules/branches/main?per_page=100&page=${page}") &&
      runnerSource.includes("firstRulePages") &&
      runnerSource.includes("secondRulePages") &&
      runnerSource.includes(
        "stableJson(firstRulePages) !== stableJson(secondRulePages)",
      ) &&
      runnerSource.includes(
        "activeMergeQueueRuleCountFromGithubPages(secondRulePages)",
      ),
    "stable paginated active branch-rule readback drifted",
  );
  for (const token of [
    "restAutoMergeRequestPresent",
    "graphAutoMergeRequestPresent",
    "repositoryAllowsAutoMerge",
    "isInMergeQueue",
    "isMergeQueueEnabled",
    "mergeQueuePresent",
    "mergeQueueEntryPresent",
    "mergeStateStatus",
    "activeMergeQueueRuleCount",
  ]) {
    requireValue(
      coreSource.includes(token),
      `trusted PR snapshot/guard omits ${token}`,
    );
  }
  requireValue(
    coreSource.includes(
      "export function activeMergeQueueRuleCountFromGithubPages",
    ) &&
      coreSource.includes('rule.type === "merge_queue"') &&
      coreSource.includes(
        "export function assertTrustedIndependentMergeAutomationDisabled",
      ) &&
      sourceOccurrenceCount(
        coreSource,
        "assertTrustedIndependentMergeAutomationDisabled(",
      ) >= 4 &&
      coreSource.includes(
        "assertTrustedIndependentMergeAutomationDisabled(snapshot.pullRequest)",
      ),
    "merge-automation guard is not applied to initialization, premerge, and append admission",
  );
  const postmergeStart = coreSource.indexOf(
    "const assertPostmergePullRequest = (",
  );
  const postmergeEnd = coreSource.indexOf(
    "const semanticEvent =",
    postmergeStart,
  );
  requireValue(
    postmergeStart > 0 &&
      postmergeEnd > postmergeStart &&
      !coreSource
        .slice(postmergeStart, postmergeEnd)
        .includes("assertTrustedIndependentMergeAutomationDisabled"),
    "post-CAS recovery can be wedged by later merge-automation drift",
  );
  requireValue(
    !runnerSource.includes("assertTrustedIndependentMergeAutomationDisabled") &&
      runnerSource.indexOf("await repairExactControllerLedgerLocks();") <
        runnerSource.indexOf(
          'if (process.env.VEROXA_CONTROLLER_MODE === "repair_locks")',
        ),
    "generic snapshot loading can block exact repair_locks recovery",
  );
  requireValue(
    !runnerSource.includes('mergeStateStatus === "QUEUED"') &&
      !coreSource.includes('mergeStateStatus === "QUEUED"'),
    "merge-queue rejection depends on a nonexistent QUEUED enum value",
  );
  const forceWithLease = runnerSource.indexOf(
    "--force-with-lease=refs/heads/main:",
  );
  const finalPreCasEvidence = runnerSource.lastIndexOf(
    "evidence = await loadMergeEvidence(",
    forceWithLease,
  );
  const finalPreCasPullRequestRead = runnerSource.lastIndexOf(
    "await loadTrustedPullRequestSnapshot(",
    forceWithLease,
  );
  const finalPreCasValidation = runnerSource.lastIndexOf(
    "validateTrustedMergeRequest(",
    forceWithLease,
  );
  const postCasSnapshot = runnerSource.indexOf(
    "snapshot = await loadSnapshot();",
    forceWithLease,
  );
  const postCasValidation = runnerSource.indexOf(
    "validateTrustedMergeRecovery(",
    postCasSnapshot,
  );
  const mergeEventAppend = runnerSource.indexOf(
    "validateTrustedMergeEventAppend(",
    postCasSnapshot,
  );
  requireValue(
    forceWithLease > 0 &&
      finalPreCasEvidence > 0 &&
      finalPreCasPullRequestRead > finalPreCasEvidence &&
      finalPreCasPullRequestRead < forceWithLease &&
      finalPreCasValidation > finalPreCasPullRequestRead &&
      finalPreCasValidation < forceWithLease &&
      postCasSnapshot > forceWithLease &&
      postCasValidation > postCasSnapshot &&
      mergeEventAppend > postCasValidation,
    "merge automation is not reread/revalidated immediately pre-CAS or exact recovery is not reread post-CAS before its ledger event",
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


const supabaseForwardChainPolicyFailures = (
  source: string,
  migrationNames: readonly string[] = readdirSync(
    resolve(root, "supabase/migrations"),
  )
    .filter(
      (name) =>
        /^\d{14}_[a-z0-9_]+\.sql$/u.test(name) &&
        name >= "20260824220000_",
    )
    .sort(),
): string[] => {
  const problems: string[] = [];
  const requireIntegrationMarker = (marker: string, problem: string): void => {
    if (!source.includes(marker)) problems.push(problem);
  };
  const assignments = [
    ...source.matchAll(
      /^\s{10}([a-z0-9_]+_migration)="(\d{14}_[a-z0-9_]+\.sql)"$/gmu,
    ),
  ]
    .map((match) => ({ variable: match[1]!, name: match[2]! }))
    .filter(({ name }) => name >= "20260824220000_");
  const assignedNames = assignments.map(({ name }) => name).sort();
  const expectedNames = [...migrationNames].sort();
  if (!same(assignedNames, expectedNames)) {
    problems.push("reviewed Supabase follow-up migration allowlist drifted");
  }
  const stepMatch =
    /      - name: Apply the frozen v4 chain and (\d+) reviewed follow-ups/u.exec(
      source,
    );
  if (
    stepMatch === null ||
    Number(stepMatch[1]) !== expectedNames.length
  ) {
    problems.push("reviewed Supabase follow-up count drifted");
  }
  if (
    !source.includes(
      `-eq "$((candidate_migration_count + ${expectedNames.length}))"`,
    )
  ) {
    problems.push("reviewed Supabase applied-migration count drifted");
  }
  for (const { variable, name } of assignments) {
    const versionVariable = variable.replace(/_migration$/u, "_version");
    const version = name.slice(0, 14);
    const requiredMarkers = [
      `${variable}="${name}"`,
      `${versionVariable}="${version}"`,
      `test -f "supabase/migrations/$${variable}"`,
      `mv "supabase/migrations/$${variable}" '`,
      `":(exclude)supabase/migrations/$${variable}"`,
      `test -f "$forward_hold_dir/$${variable}"`,
      `mv "$forward_hold_dir/$${variable}" supabase/migrations/`,
      `${variable}="$${variable}"`,
      `${versionVariable}="$${versionVariable}"`,
    ];
    for (const marker of requiredMarkers) {
      if (!source.includes(marker)) {
        problems.push(`reviewed Supabase follow-up integration missing: ${name}`);
        break;
      }
    }
  }
  const newest = assignments.at(-1);
  if (
    newest === undefined ||
    !source.includes(
      `tail -n 1)" \\\n            = "$${newest.variable.replace(
        /_migration$/u,
        "_version",
      )}"`,
    )
  ) {
    problems.push("reviewed Supabase follow-up tail drifted");
  }
  requireIntegrationMarker(
    `cmp --silent \\
            "supabase/migrations/$durable_intake_atomic_registration_migration" \\
            "artifacts/veroxa-sites/supabase/migrations/$durable_intake_atomic_registration_migration"`,
    "durable-intake atomic registration migration mirror comparison is missing",
  );
  requireIntegrationMarker(
    `cmp --silent \\
            "supabase/tests/durable_intake_atomic_registration_v1.sql" \\
            "artifacts/veroxa-sites/supabase/tests/durable_intake_atomic_registration_v1.sql"`,
    "durable-intake atomic registration Sites test mirror comparison is missing",
  );
  requireIntegrationMarker(
    `cmp --silent \\
            supabase/tests/durable_intake_atomic_registration_v1.sql \\
            artifacts/veroxa-sites/supabase/tests/durable_intake_atomic_registration_v1.sql`,
    "durable-intake atomic registration Sites test mirror recheck is missing",
  );
  requireIntegrationMarker(
    "VEROXA_TEST_DATABASE_URL: postgresql://postgres:postgres@127.0.0.1:54322/postgres",
    "durable-intake concurrency test database binding is missing",
  );
  requireIntegrationMarker(
    "          supabase test db supabase/tests/durable_intake_atomic_registration_v1.sql",
    "durable-intake exact atomic registration pgTAP execution is missing",
  );
  requireIntegrationMarker(
    "          supabase test db\n",
    "Supabase full database-test suite execution is missing",
  );
  requireIntegrationMarker(
    "          bash supabase/tests/durable_intake_registration_concurrency_v1.sh",
    "durable-intake two-session concurrency execution is missing",
  );
  return problems;
};

const durableIntakeErratumPolicyFailures = (
  erratumSource: string,
  historicalContractSource: string,
): string[] => {
  const problems: string[] = [];
  const requireText = (needle: string, message: string): void => {
    if (!erratumSource.includes(needle)) problems.push(message);
  };
  requireText(
    "<!-- veroxa-source-erratum:ERR-T026-DIGEST-BOUNDARY-001 -->",
    "durable-intake digest-boundary erratum marker is missing",
  );
  requireText(
    "94a1e308ec70808b9c52e6586fc8b67ab1561bfa77a7e0aa32f5099b4f1900bc",
    "durable-intake erratum is not bound to the exact v5 tracker",
  );
  requireText(
    "214c129b8f11f4c2409e199a37b80f0dc7595b736efe24a9184776c94ff44ca3",
    "durable-intake erratum authority digest drifted",
  );
  requireText(
    "pending_async_verification",
    "accepted receipt no longer records asynchronous digest verification pending",
  );
  requireText(
    "a client-computed or browser-computed hash",
    "client and browser digests are no longer explicitly non-authoritative",
  );
  requireText(
    "first browser-independent verification stage",
    "post-ack server digest boundary is missing",
  );
  requireText(
    "The source repair does not require the still-incomplete T036 RPC",
    "source repair circularly depends on the incomplete T036 implementation",
  );
  requireText(
    "historical lines 3515 and 3540 are superseded",
    "T032 pre-acceptance trusted-digest contradiction is not corrected",
  );
  requireText(
    "Forward implementation obligations carried into T036 and later",
    "ordered forward implementation obligations are not separated from source repair",
  );
  if (erratumSource.includes("pending_async_sha256")) {
    problems.push(
      "a second receipt-time digest-pending vocabulary was introduced",
    );
  }
  if (
    historicalContractSource.includes(
      "veroxa-source-erratum:ERR-T026-DIGEST-BOUNDARY-001",
    ) ||
    historicalContractSource.includes(
      "## ERR-T026-DIGEST-BOUNDARY-001 — receipt-time digest boundary",
    ) ||
    historicalContractSource.includes(
      "## T036 v4 controlled erratum: receipt-time integrity binding",
    )
  ) {
    problems.push("historical durable-intake contract was edited in place");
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
must(
  !trustedControllerRunnerSource.includes(
    "actions/workflows/ci.yml/runs?status=completed",
  ) &&
    trustedControllerRunnerSource.includes(
      "actions/workflows/ci.yml/runs?per_page=100&page=${page}",
    ) &&
    trustedControllerRunnerSource.includes('run.status !== "completed"'),
  "predecessor CI continuity does not enumerate unfiltered history and classify terminal runs locally.",
);
must(
  !priorCheckpointResolverSource.includes(
    "actions/workflows/ci.yml/runs?status=completed",
  ) &&
    priorCheckpointResolverSource.includes(
      "actions/workflows/ci.yml/runs?per_page=100&page=${page}",
    ) &&
    priorCheckpointResolverSource.includes('run.status !== "completed"'),
  "prior-checkpoint CI continuity does not enumerate unfiltered history and classify terminal runs locally.",
);
must(
  priorCheckpointResolverSource.includes(
    "resolvePriorReleaseCheckpointPair(",
  ) &&
    priorCheckpointResolverSource.includes(
      "resolveCheckpointForRun(pinnedRun, highWater)",
    ) &&
    priorCheckpointResolverSource.includes(
      "resolveCheckpointForRun(priorRun, null)",
    ) &&
    hostedLedgerCheckerSource.includes(
      "priorCheckpointContinuity.durableFloor",
    ) &&
    hostedLedgerCheckerSource.includes(
      "priorCheckpointContinuity?.latest ?? null",
    ),
  "CI checkpoint continuity does not validate the immutable floor artifact and latest extension as separate live-ledger prefixes.",
);
must(
  trustedControllerRunnerSource.includes(
    '"scripts/src/release-checkpoint-continuity.ts",',
  ),
  "the checkpoint floor/latest resolver module is outside the immutable merge boundary.",
);
must(
  trustedControllerRunnerSource.indexOf(
    "title: `Release ledger: ${request.releaseId}`",
  ) > 0 &&
    trustedControllerRunnerSource.indexOf(
      "title: `Release ledger: ${request.releaseId}`",
    ) <
      trustedControllerRunnerSource.indexOf(
        "await ensurePredecessorReservation(",
      ),
  "successor reservation can precede the canonical bot issue claim.",
);
must(
  trustedControllerRunnerSource.includes(
    "The force-with-lease is the irreversible boundary",
  ) &&
    trustedControllerRunnerSource.includes(
      "immediateRefState = verifyCheckpointFromTrustedCode",
    ) &&
    trustedControllerRunnerSource.includes(
      "trusted merge ref-CAS immediate readback did not equal the exact checkpoint integration",
    ) &&
    trustedControllerRunnerSource.includes("assertTrustedMergeWorkflowOrigin"),
  "merge recovery does not immediately prove exact-base workflow and post-CAS integration identity.",
);
must(
  (hostedLedgerCheckerSource.match(/loadStableGithubIssueComments\(\{/gu)
    ?.length ?? 0) === 2,
  "hosted current and predecessor ledgers do not both use stable duplicate-rejecting comment fences.",
);
must(
  verificationDispatcherSource.includes("oneTimeControllerInstallLiveHead") &&
    verificationDispatcherSource.includes("GITHUB_WORKFLOW_SHA") &&
    verificationDispatcherSource.includes("isExactCommitAncestorCompare") &&
    hostedLedgerCheckerSource.includes("isOneTimeControllerInstallRelease") &&
    hostedLedgerCheckerSource.includes("isExactCommitAncestorCompare"),
  "the named v1 moved-main exception is not live-workflow/main and ancestor bound across dispatch and CI.",
);
must(
  releaseAttestationGeneratorSource.includes(
    "assertReleaseCheckpointPostmergeIdentity",
  ) &&
    releaseAttestationGeneratorSource.includes(
      "isOneTimeControllerInstallRelease(contract)",
    ) &&
    verificationDispatcherSource.includes(
      "exactOneTimeControllerInstallResult",
    ) &&
    verificationDispatcherSource.includes(
      'result.releaseId === "release-controller-v1-20260826"',
    ) &&
    verificationDispatcherSource.includes("result.pullRequestNumber === 223"),
  "moved-main checkpoint generation or dispatch is not restricted to the exact named contract and result.",
);
must(
  trustedControllerRunnerSource.includes(
    "await repairExactControllerLedgerLocks();",
  ) &&
    trustedControllerRunnerSource.indexOf(
      "await repairExactControllerLedgerLocks();",
    ) <
      trustedControllerRunnerSource.indexOf(
        'if (process.env.VEROXA_CONTROLLER_MODE === "repair_locks")',
      ) &&
    trustedControllerRunnerSource.includes(
      "deriveTrustedReleaseInitializationIdentity",
    ) &&
    trustedControllerRunnerSource.includes(
      "successor issue creation response was ambiguous",
    ) &&
    trustedControllerRunnerSource.includes(
      "classifyTrustedSuccessorLedgerIssue",
    ),
  "start-of-run lock self-heal or successor claim ambiguity handling drifted.",
);
must(
  trustedControllerRunnerSource.includes("latestIsPinned") &&
    trustedControllerRunnerSource.includes(
      "latest predecessor checkpoint changed after initialize_release admission",
    ) &&
    !trustedControllerRunnerSource.includes(
      "predecessor durable checkpoint is not the latest successful canonical CI attempt",
    ) &&
    trustedControllerRunnerSource.includes(
      "latest predecessor checkpoint regressed behind the durable checkpoint floor",
    ),
  "successor initialization does not treat the contract checkpoint pin as a floor and bind the latest exact extension.",
);
const preCasRefFence = trustedControllerRunnerSource.indexOf(
  'if (refState === "pre_cas")',
);
const mutableCandidateFetch = trustedControllerRunnerSource.indexOf(
  "+refs/heads/${checkpoint.git.headRef}",
);
must(
  preCasRefFence >= 0 &&
    mutableCandidateFetch > preCasRefFence &&
    trustedControllerRunnerSource.includes(
      "post-CAS main does not retain the exact base and candidate parents",
    ),
  "post-CAS recovery still depends on the deletable source branch or omits immutable parent proof.",
);
must(
  hostedLedgerCheckerSource.includes(
    "isCompletedNonSkippedWorkflowRun(runResponse.data)",
  ) &&
    hostedLedgerCheckerSource.includes('executeStep?.status !== "completed"'),
  "hosted successor verification does not require a terminal non-skipped genesis-origin run.",
);
for (const problem of mergeAutomationPolicyFailures(
  trustedControllerRunnerSource,
  trustedControllerCoreSource,
)) {
  failures.push(`trusted merge-automation policy: ${problem}.`);
}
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

const supabaseWorkflowSource =
  sources.get(".github/workflows/supabase-verify.yml") ?? "";
for (const problem of supabaseForwardChainPolicyFailures(
  supabaseWorkflowSource,
)) {
  failures.push(`${problem}.`);
}
must(
  supabaseForwardChainPolicyFailures(
    supabaseWorkflowSource,
    [
      ...readdirSync(resolve(root, "supabase/migrations"))
        .filter(
          (name) =>
            /^\d{14}_[a-z0-9_]+\.sql$/u.test(name) &&
            name >= "20260824220000_",
        )
        .sort(),
      "20990101000000_unintegrated_forward_migration.sql",
    ],
  ).length > 0,
  "Supabase forward-chain policy accepted an unintegrated migration.",
);
must(
  supabaseForwardChainPolicyFailures(
    supabaseWorkflowSource.replaceAll(
      "artifacts/veroxa-sites/supabase/migrations/$durable_intake_atomic_registration_migration",
      "artifacts/veroxa-sites/supabase/migrations/missing_atomic_registration_mirror.sql",
    ),
  ).length > 0,
  "Supabase forward-chain policy accepted a missing atomic registration migration mirror.",
);
must(
  supabaseForwardChainPolicyFailures(
    supabaseWorkflowSource.replaceAll(
      "artifacts/veroxa-sites/supabase/tests/durable_intake_atomic_registration_v1.sql",
      "artifacts/veroxa-sites/supabase/tests/missing_durable_intake_atomic_registration_v1.sql",
    ),
  ).length > 0,
  "Supabase forward-chain policy accepted a missing atomic registration test mirror.",
);
must(
  supabaseForwardChainPolicyFailures(
    supabaseWorkflowSource.replace(
      "          supabase test db supabase/tests/durable_intake_atomic_registration_v1.sql",
      "          printf 'pgTAP execution removed\\n'",
    ),
  ).length > 0,
  "Supabase forward-chain policy accepted missing pgTAP execution.",
);
must(
  supabaseForwardChainPolicyFailures(
    supabaseWorkflowSource.replace(
      "          supabase test db\n",
      "          printf 'full database suite execution removed\\n'\n",
    ),
  ).length > 0,
  "Supabase forward-chain policy accepted missing full database-test suite execution.",
);
must(
  supabaseForwardChainPolicyFailures(
    supabaseWorkflowSource.replace(
      "          bash supabase/tests/durable_intake_registration_concurrency_v1.sh",
      "          printf 'concurrency execution removed\\n'",
    ),
  ).length > 0,
  "Supabase forward-chain policy accepted missing concurrency execution.",
);

for (const problem of durableIntakeErratumPolicyFailures(
  durableIntakeErratumSource,
  durableIntakeHistoricalContractSource,
)) {
  failures.push(`${problem}.`);
}
must(
  durableIntakeErratumPolicyFailures(
    durableIntakeErratumSource.replaceAll(
      "pending_async_verification",
      "verified_before_acceptance",
    ),
    durableIntakeHistoricalContractSource,
  ).length > 0,
  "durable-intake erratum policy accepted a pre-ack digest state.",
);
must(
  durableIntakeErratumPolicyFailures(
    durableIntakeErratumSource,
    `${durableIntakeHistoricalContractSource}\n## T036 v4 controlled erratum: receipt-time integrity binding`,
  ).length > 0,
  "durable-intake erratum policy accepted an in-place historical edit.",
);
must(
  durableIntakeErratumPolicyFailures(
    durableIntakeErratumSource.replace(
      "The source repair does not require the still-incomplete T036 RPC",
      "The source repair requires the still-incomplete T036 RPC",
    ),
    durableIntakeHistoricalContractSource,
  ).length > 0,
  "durable-intake erratum policy accepted a circular T036 prerequisite.",
);
must(
  hostedAttestationGeneratorSource.includes(
    'const liveCheckoutCommit = git("rev-parse", "HEAD")',
  ) &&
    hostedAttestationGeneratorSource.includes(
      'const liveCheckoutTree = git("rev-parse", "HEAD^{tree}")',
    ) &&
    hostedAttestationGeneratorSource.includes(
      'git("rev-list", "--parents", "-n", "1", "HEAD")',
    ) &&
    hostedAttestationGeneratorSource.includes(
      "liveCheckoutCommit !== integrationCommit",
    ) &&
    hostedAttestationGeneratorSource.includes(
      'const trackedStatus = git("status", "--porcelain", "--untracked-files=no")',
    ) &&
    hostedAttestationGeneratorSource.includes(
      "hosted check tracked source or index is dirty",
    ),
  "hosted attestation does not prove tracked source and index remain unchanged after verification.",
);
let hostedGeneratorSelfTestPassed = false;
try {
  execFileSync(
    process.execPath,
    [
      resolve(root, "scripts/trusted/generate-hosted-check-attestation.mjs"),
      "--self-test",
    ],
    { stdio: "pipe" },
  );
  hostedGeneratorSelfTestPassed = true;
} catch {
  hostedGeneratorSelfTestPassed = false;
}
must(
  hostedGeneratorSelfTestPassed,
  "hosted attestation adversarial checkout self-test failed.",
);

const expectReject = (
  name: string,
  action: (fixture: Record<string, Record<string, unknown>>) => boolean,
): void => {
  const fixture = structuredClone(parsed);
  must(action(fixture), `workflow policy accepted ${name}.`);
};
const expectMergeAutomationSourceReject = (
  name: string,
  runnerSource: string,
  coreSource: string,
): void => {
  must(
    mergeAutomationPolicyFailures(runnerSource, coreSource).length > 0,
    `workflow policy accepted ${name}.`,
  );
};
expectMergeAutomationSourceReject(
  "a missing repository allow_auto_merge proof",
  trustedControllerRunnerSource,
  trustedControllerCoreSource.replaceAll(
    "allow_auto_merge",
    "allow_independent_merge",
  ),
);
expectMergeAutomationSourceReject(
  "a missing exact-PR merge-queue field",
  trustedControllerRunnerSource.replaceAll(
    "isMergeQueueEnabled",
    "mergeQueueFeatureUnknown",
  ),
  trustedControllerCoreSource,
);
expectMergeAutomationSourceReject(
  "a missing REST pull-request auto_merge proof",
  trustedControllerRunnerSource,
  trustedControllerCoreSource.replaceAll("auto_merge", "automatic_merge"),
);
expectMergeAutomationSourceReject(
  "a weakened active merge-queue rule classifier",
  trustedControllerRunnerSource,
  trustedControllerCoreSource.replaceAll('"merge_queue"', '"merge_train"'),
);
expectMergeAutomationSourceReject(
  "a missing initialization automation admission",
  trustedControllerRunnerSource,
  trustedControllerCoreSource.replace(
    "assertTrustedIndependentMergeAutomationDisabled(pull);",
    "void pull;",
  ),
);
expectMergeAutomationSourceReject(
  "an automation guard in generic snapshot loading that wedges repair",
  `${trustedControllerRunnerSource}\nassertTrustedIndependentMergeAutomationDisabled(snapshot.pullRequest);`,
  trustedControllerCoreSource,
);
const finalPreCasFenceStart = trustedControllerRunnerSource.indexOf(
  "      // Evidence loading can take multiple API reads.",
);
const finalPreCasFenceEnd = trustedControllerRunnerSource.indexOf(
  "      execFileSync(",
  finalPreCasFenceStart,
);
must(
  finalPreCasFenceStart > 0 && finalPreCasFenceEnd > finalPreCasFenceStart,
  "final pre-CAS automation fence fixture is missing.",
);
expectMergeAutomationSourceReject(
  "a deleted final post-evidence automation fence",
  trustedControllerRunnerSource.slice(0, finalPreCasFenceStart) +
    trustedControllerRunnerSource.slice(finalPreCasFenceEnd),
  trustedControllerCoreSource,
);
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
expectReject("an extra verification trigger", (fixture) => {
  const path = ".github/workflows/sites-verify.yml";
  objectAt(fixture[path]!.on).schedule = [{ cron: "0 0 * * *" }];
  return requiredWorkflowFailures(path, fixture[path]!, "").length > 0;
});
expectReject("a merge_group workflow trigger", (fixture) => {
  const path = ".github/workflows/ci.yml";
  objectAt(fixture[path]!.on).merge_group = {
    types: ["checks_requested"],
  };
  return requiredWorkflowFailures(path, fixture[path]!, "").length > 0;
});
expectReject("CI missing private pull-request read authority", (fixture) => {
  const path = ".github/workflows/ci.yml";
  delete objectAt(fixture[path]!.permissions)["pull-requests"];
  return requiredWorkflowFailures(path, fixture[path]!, "").length > 0;
});
expectReject(
  "Veroxa Verify missing private Actions read authority",
  (fixture) => {
    const path = ".github/workflows/veroxa-verify.yml";
    delete objectAt(fixture[path]!.permissions).actions;
    return requiredWorkflowFailures(path, fixture[path]!, "").length > 0;
  },
);
expectReject(
  "Veroxa Verify missing private pull-request read authority",
  (fixture) => {
    const path = ".github/workflows/veroxa-verify.yml";
    delete objectAt(fixture[path]!.permissions)["pull-requests"];
    return requiredWorkflowFailures(path, fixture[path]!, "").length > 0;
  },
);
expectReject("an extra verification job", (fixture) => {
  const path = ".github/workflows/veroxa-verify.yml";
  objectAt(fixture[path]!.jobs).bypass = structuredClone(
    objectAt(objectAt(fixture[path]!.jobs).verify),
  );
  return requiredWorkflowFailures(path, fixture[path]!, "").length > 0;
});
expectReject("job-level failure suppression", (fixture) => {
  const path = ".github/workflows/supabase-verify.yml";
  objectAt(objectAt(fixture[path]!.jobs).database)["continue-on-error"] = true;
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
expectReject("a clean but wrong hosted HEAD guard", (fixture) => {
  const path = ".github/workflows/sites-verify.yml";
  stepsFor(fixture[path]!, "verify")[1]!.run =
    'test -z "$(git status --porcelain --untracked-files=all)"';
  return requiredWorkflowFailures(path, fixture[path]!, "").length > 0;
});
expectReject("reordered CI final checkpoint steps", (fixture) => {
  const path = ".github/workflows/ci.yml";
  const steps = stepsFor(fixture[path]!, "checks");
  const validateIndex = steps.findIndex(
    (step) => step.name === "Validate final live structured release ledger",
  );
  const generateIndex = steps.findIndex(
    (step) => step.name === "Generate gate-bound release checkpoint",
  );
  [steps[validateIndex], steps[generateIndex]] = [
    steps[generateIndex]!,
    steps[validateIndex]!,
  ];
  objectAt(objectAt(fixture[path]!.jobs).checks).steps = steps;
  return requiredWorkflowFailures(path, fixture[path]!, "").length > 0;
});
expectReject("an intervening writer before CI upload", (fixture) => {
  const path = ".github/workflows/ci.yml";
  const steps = stepsFor(fixture[path]!, "checks");
  steps.splice(-1, 0, {
    name: "Intervening writer",
    run: "printf drift >> artifacts/veroxa/docs/release/CURRENT_RELEASE.json",
  });
  objectAt(objectAt(fixture[path]!.jobs).checks).steps = steps;
  return requiredWorkflowFailures(path, fixture[path]!, "").length > 0;
});
expectReject("missing auto-merge activity trigger", (fixture) => {
  const path = ".github/workflows/ci.yml";
  const pullRequest = objectAt(objectAt(fixture[path]!.on).pull_request);
  pullRequest.types = arrayAt(pullRequest.types).filter(
    (type) => type !== "auto_merge_enabled",
  );
  return requiredWorkflowFailures(path, fixture[path]!, "").length > 0;
});
expectReject("missing merge-queue enqueued trigger", (fixture) => {
  const path = ".github/workflows/ci.yml";
  const pullRequest = objectAt(objectAt(fixture[path]!.on).pull_request);
  pullRequest.types = arrayAt(pullRequest.types).filter(
    (type) => type !== "enqueued",
  );
  return requiredWorkflowFailures(path, fixture[path]!, "").length > 0;
});
expectReject("neutered independent merge-automation guard", (fixture) => {
  const path = ".github/workflows/ci.yml";
  const step = stepsFor(fixture[path]!, "checks").find(
    (value) => value.name === "Reject independent GitHub merge automation",
  );
  if (step) step.run = "true";
  return requiredWorkflowFailures(path, fixture[path]!, "").length > 0;
});
expectReject("neutered merge-queue enqueued guard", (fixture) => {
  const path = ".github/workflows/ci.yml";
  const step = stepsFor(fixture[path]!, "checks").find(
    (value) => value.name === "Reject independent GitHub merge automation",
  );
  if (step) {
    step.run = independentMergeAutomationCommand.replace(
      ' && test "$VEROXA_PULL_REQUEST_ACTION" != "enqueued"',
      "",
    );
  }
  return requiredWorkflowFailures(path, fixture[path]!, "").length > 0;
});
expectReject("an intervening hosted writer", (fixture) => {
  const path = ".github/workflows/veroxa-verify.yml";
  const steps = stepsFor(fixture[path]!, "verify");
  steps.splice(-1, 0, {
    name: "Intervening writer",
    run: "printf drift >> package.json",
  });
  objectAt(objectAt(fixture[path]!.jobs).verify).steps = steps;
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
