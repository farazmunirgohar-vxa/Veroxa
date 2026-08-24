import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  classifyIntegratedReleaseMergeContext,
  hasExactLocalCheckoutContext,
  integratedReleaseConnectorProjectionBaseCommit,
  integratedReleaseConnectorProjectionMergeCommit,
  integratedReleaseConnectorProjectionReviewHeadCommit,
  integratedReleaseMomoOwnerReadyV3AllowedPaths,
  integratedReleaseMomoOwnerReadyV3CanonicalMainCommit,
  integratedReleaseMomoOwnerReadyV3HeadRef,
  integratedReleaseMomoOwnerReadyV3LocalBaseCommit,
  integratedReleaseMomoOwnerReadyV3PathListSha256,
  integratedReleasePostMergeGuardFixAllowedPaths,
  integratedReleasePostMergeGuardFixPathListSha256,
  isIntegratedReleaseSourceOnlyPostMergeRoute,
  looksLikeIntegratedReleaseLineage,
  matchesExactChangedPathContract,
  type IntegratedReleaseCandidateRoute,
  type IntegratedReleaseGithubContext,
  type IntegratedReleaseMergeFacts,
} from "./integrated-release-candidate";

const root = resolve(import.meta.dirname, "../..");
const workflows = {
  CI: ".github/workflows/ci.yml",
  "Sites Verify": ".github/workflows/sites-verify.yml",
  "Supabase Verify": ".github/workflows/supabase-verify.yml",
  "Veroxa Verify": ".github/workflows/veroxa-verify.yml",
} as const;
const failures: string[] = [];
const expectedGuardFixPaths = [
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-deployment-manifest.ts",
  "scripts/src/check-release-workflow-policy.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/generate-integrated-release-attestation.ts",
  "scripts/src/integrated-release-candidate.ts",
] as const;
const expectedGuardFixPathListSha256 =
  "b7e70be9cddef7400e9bdff6ad733525fa0365e65821ed44fff99477e69d13fc";
const expectedMomoOwnerReadyV3Paths = [
  ".github/workflows/supabase-verify.yml",
  "AGENTS.md",
  "artifacts/veroxa-sites/app/momo-client-data.ts",
  "artifacts/veroxa-sites/app/momo-client-portal.tsx",
  "artifacts/veroxa-sites/app/momo-content-ai-contract.ts",
  "artifacts/veroxa-sites/app/momo-data.ts",
  "artifacts/veroxa-sites/app/momo-operating-center.tsx",
  "artifacts/veroxa-sites/app/momo-owner-truth-contract.ts",
  "artifacts/veroxa-sites/supabase/migrations/20260824120000_momo_owner_truth_and_ready_workflow_v3.sql",
  "artifacts/veroxa-sites/tests/momo-owner-ready-workflow-v3.test.mjs",
  "artifacts/veroxa-sites/tests/momo-ready-team-review.test.mjs",
  "artifacts/veroxa-sites/tests/momo-v2-team-surface.test.mjs",
  "artifacts/veroxa-sites/tests/rendered-html.test.mjs",
  "artifacts/veroxa-sites/tests/veroxa-acceptance-actor-rights-binding.test.mjs",
  "artifacts/veroxa/docs/ACTIVE_DOCS_INDEX.md",
  "artifacts/veroxa/docs/CURRENT_BUILD_STATUS.md",
  "artifacts/veroxa/docs/CURRENT_MILESTONE.md",
  "artifacts/veroxa/docs/CURRENT_STATE.json",
  "artifacts/veroxa/docs/MOMO_OWNER_READY_WORKFLOW_V3_RELEASE_CANDIDATE_20260824.json",
  "artifacts/veroxa/docs/VEROXA_CURRENT_MILESTONE.md",
  "artifacts/veroxa/docs/VEROXA_LOCKED_OPERATING_MEMORY.md",
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-release-workflow-policy.ts",
  "scripts/src/check-sites-momo-operating-contract.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/generate-integrated-release-attestation.ts",
  "scripts/src/integrated-release-candidate.ts",
  "supabase/migrations/20260824120000_momo_owner_truth_and_ready_workflow_v3.sql",
] as const;
const expectedMomoOwnerReadyV3PathListSha256 =
  "8aa961567c60281d8bc9dac3964e93aefadbe12a7c8cf1c5f7956d014373723f";

const localHead = "a".repeat(40);
const emptyLocalContext: IntegratedReleaseGithubContext = {
  eventName: "",
  ref: "",
  sha: "",
  baseRef: "",
  headRef: "",
};
if (
  !hasExactLocalCheckoutContext(emptyLocalContext, localHead) ||
  !hasExactLocalCheckoutContext(
    { ...emptyLocalContext, sha: localHead },
    localHead,
  ) ||
  hasExactLocalCheckoutContext(
    { ...emptyLocalContext, sha: "b".repeat(40) },
    localHead,
  ) ||
  hasExactLocalCheckoutContext(
    { ...emptyLocalContext, eventName: "push", sha: localHead },
    localHead,
  )
) {
  failures.push(
    "Local release classification must accept only an absent or exact checkout SHA without hosted-event metadata.",
  );
}

for (const [expectedName, path] of Object.entries(workflows)) {
  const source = readFileSync(resolve(root, path), "utf8");
  if (!source.includes(`name: ${expectedName}`)) {
    failures.push(`${path} must retain required check name ${expectedName}.`);
  }
  if (!/^\s*pull_request:\s*$/m.test(source)) {
    failures.push(`${path} must run for pull requests.`);
  }
  if (!/^\s*workflow_dispatch:\s*$/m.test(source)) {
    failures.push(`${path} must remain manually verifiable.`);
  }
  const pullRequestBlock =
    source.match(
      /^\s*pull_request:\s*$([\s\S]*?)(?=^\S|^\s{0,2}push:|^\s{0,2}permissions:)/m,
    )?.[1] ?? "";
  if (!/branches:\s*(?:\[\s*main\s*\]|\n\s*-\s*main)/m.test(pullRequestBlock)) {
    failures.push(`${path} must target pull requests into main.`);
  }
  if (/\n\s+paths(?:-ignore)?:/m.test(pullRequestBlock)) {
    failures.push(
      `${path} must not skip the required check through a pull-request path filter.`,
    );
  }
  const pushBlock =
    source.match(/^\s*push:\s*$([\s\S]*?)(?=^\S|^\s{0,2}permissions:)/m)?.[1] ??
    "";
  if (!/branches:\s*(?:\[\s*main\s*\]|\n\s*-\s*main)/m.test(pushBlock)) {
    failures.push(`${path} must run after pushes to main.`);
  }
  if (/\n\s+paths(?:-ignore)?:/m.test(pushBlock)) {
    failures.push(
      `${path} must not skip the required check through a push path filter.`,
    );
  }
  if (!/permissions:\s*\n\s+contents:\s*read/m.test(source)) {
    failures.push(`${path} must use read-only repository permissions.`);
  }
  if (/VEROXA_AI_AUDIT_ENABLED:\s*["']?true/i.test(source)) {
    failures.push(`${path} must not activate paid AI from CI.`);
  }
  if (
    /sites_(?:save|deploy)|deploy_site|vercel\s+(?:deploy|--prod)/i.test(source)
  ) {
    failures.push(`${path} must not bypass the temporary deployment freeze.`);
  }
}

const expectRoute = (
  label: string,
  facts: IntegratedReleaseMergeFacts,
  context: IntegratedReleaseGithubContext,
  expected: IntegratedReleaseCandidateRoute | null,
): void => {
  const actual = classifyIntegratedReleaseMergeContext(facts, context);
  if (actual !== expected) {
    failures.push(
      `${label}: expected integrated release route ${String(expected)}, received ${String(actual)}.`,
    );
  }
};

const originalPullRequestContext: IntegratedReleaseGithubContext = {
  eventName: "pull_request",
  ref: "refs/pull/210/merge",
  sha: "a".repeat(40),
  baseRef: "main",
  headRef: "release/integrated-candidate-20260823",
};
const originalMainContext: IntegratedReleaseGithubContext = {
  eventName: "push",
  ref: "refs/heads/main",
  sha: integratedReleaseConnectorProjectionMergeCommit,
  baseRef: "",
  headRef: "",
};
const originalMergeFacts: IntegratedReleaseMergeFacts = {
  head: integratedReleaseConnectorProjectionMergeCommit,
  parentCommits: [
    integratedReleaseConnectorProjectionBaseCommit,
    integratedReleaseConnectorProjectionReviewHeadCommit,
  ],
  reviewHeadParentCommits: [integratedReleaseConnectorProjectionBaseCommit],
  headTree: "b".repeat(40),
  reviewHeadTree: "b".repeat(40),
};
expectRoute(
  "original hosted pull request",
  { ...originalMergeFacts, head: originalPullRequestContext.sha },
  originalPullRequestContext,
  "github_pull_request_synthetic_merge",
);
expectRoute(
  "original reviewed main push",
  originalMergeFacts,
  originalMainContext,
  "github_main_exact_reviewed_merge",
);
expectRoute(
  "original reviewed main manual verification",
  originalMergeFacts,
  { ...originalMainContext, eventName: "workflow_dispatch" },
  "github_main_exact_reviewed_merge",
);
for (const [label, context] of [
  ["wrong main event", { ...originalMainContext, eventName: "schedule" }],
  ["wrong main ref", { ...originalMainContext, ref: "refs/heads/other" }],
  ["wrong main SHA", { ...originalMainContext, sha: "c".repeat(40) }],
] as const) {
  expectRoute(label, originalMergeFacts, context, null);
}
for (const [label, context] of [
  [
    "wrong original pull-request SHA",
    { ...originalPullRequestContext, sha: "c".repeat(40) },
  ],
  [
    "wrong original pull-request base",
    { ...originalPullRequestContext, baseRef: "other" },
  ],
  [
    "wrong original pull-request head",
    { ...originalPullRequestContext, headRef: "other" },
  ],
] as const) {
  expectRoute(
    label,
    { ...originalMergeFacts, head: originalPullRequestContext.sha },
    context,
    null,
  );
}
expectRoute(
  "wrong original review ancestry",
  { ...originalMergeFacts, reviewHeadParentCommits: ["d".repeat(40)] },
  originalMainContext,
  null,
);
expectRoute(
  "divergent original review tree",
  { ...originalMergeFacts, reviewHeadTree: "d".repeat(40) },
  originalMainContext,
  null,
);

const guardReviewHead = "e".repeat(40);
const guardMergeHead = "f".repeat(40);
const guardMergeFacts: IntegratedReleaseMergeFacts = {
  head: guardMergeHead,
  parentCommits: [
    integratedReleaseConnectorProjectionMergeCommit,
    guardReviewHead,
  ],
  reviewHeadParentCommits: [integratedReleaseConnectorProjectionMergeCommit],
  headTree: "1".repeat(40),
  reviewHeadTree: "1".repeat(40),
};
const guardPullRequestContext: IntegratedReleaseGithubContext = {
  eventName: "pull_request",
  ref: "refs/pull/211/merge",
  sha: guardMergeHead,
  baseRef: "main",
  headRef: "fix/main-push-release-guard-20260823",
};
const guardMainContext: IntegratedReleaseGithubContext = {
  eventName: "push",
  ref: "refs/heads/main",
  sha: guardMergeHead,
  baseRef: "",
  headRef: "",
};
expectRoute(
  "guard-fix hosted pull request",
  guardMergeFacts,
  guardPullRequestContext,
  "post_merge_guard_fix_pull_request_merge",
);
expectRoute(
  "guard-fix reviewed main push",
  guardMergeFacts,
  guardMainContext,
  "post_merge_guard_fix_main_merge",
);
expectRoute(
  "guard-fix reviewed main manual verification",
  guardMergeFacts,
  { ...guardMainContext, eventName: "workflow_dispatch" },
  "post_merge_guard_fix_main_merge",
);
for (const [label, context] of [
  [
    "wrong guard-fix main event",
    { ...guardMainContext, eventName: "schedule" },
  ],
  [
    "wrong guard-fix main ref",
    { ...guardMainContext, ref: "refs/heads/other" },
  ],
  ["wrong guard-fix main SHA", { ...guardMainContext, sha: "2".repeat(40) }],
] as const) {
  expectRoute(label, guardMergeFacts, context, null);
}
for (const [label, context] of [
  [
    "wrong guard-fix pull-request SHA",
    { ...guardPullRequestContext, sha: "2".repeat(40) },
  ],
  [
    "wrong guard-fix pull-request base",
    { ...guardPullRequestContext, baseRef: "other" },
  ],
  [
    "wrong guard-fix pull-request head",
    { ...guardPullRequestContext, headRef: "other" },
  ],
] as const) {
  expectRoute(label, guardMergeFacts, context, null);
}
expectRoute(
  "guard-fix one-parent main push",
  {
    ...guardMergeFacts,
    parentCommits: [integratedReleaseConnectorProjectionMergeCommit],
  },
  guardMainContext,
  null,
);
if (
  !looksLikeIntegratedReleaseLineage(guardMergeHead, [
    integratedReleaseConnectorProjectionMergeCommit,
  ])
) {
  failures.push(
    "Malformed guard-fix lineage could fall through to a legacy dispatcher.",
  );
}
if (
  !isIntegratedReleaseSourceOnlyPostMergeRoute(
    "github_main_exact_reviewed_merge",
  ) ||
  !isIntegratedReleaseSourceOnlyPostMergeRoute(
    "post_merge_guard_fix_main_merge",
  ) ||
  isIntegratedReleaseSourceOnlyPostMergeRoute(
    "github_pull_request_synthetic_merge",
  )
) {
  failures.push(
    "Post-merge routes do not share source-only attestation semantics.",
  );
}
expectRoute(
  "wrong guard-fix review ancestry",
  { ...guardMergeFacts, reviewHeadParentCommits: ["2".repeat(40)] },
  guardMainContext,
  null,
);
expectRoute(
  "divergent guard-fix review tree",
  { ...guardMergeFacts, reviewHeadTree: "2".repeat(40) },
  guardMainContext,
  null,
);

const momoReviewHead = "3".repeat(40);
const momoMergeHead = "4".repeat(40);
const momoMergeFacts: IntegratedReleaseMergeFacts = {
  head: momoMergeHead,
  parentCommits: [
    integratedReleaseMomoOwnerReadyV3CanonicalMainCommit,
    momoReviewHead,
  ],
  reviewHeadParentCommits: [integratedReleaseMomoOwnerReadyV3LocalBaseCommit],
  headTree: "5".repeat(40),
  reviewHeadTree: "5".repeat(40),
};
const momoPullRequestContext: IntegratedReleaseGithubContext = {
  eventName: "pull_request",
  ref: "refs/pull/212/merge",
  sha: momoMergeHead,
  baseRef: "main",
  headRef: integratedReleaseMomoOwnerReadyV3HeadRef,
};
const momoMainContext: IntegratedReleaseGithubContext = {
  eventName: "push",
  ref: "refs/heads/main",
  sha: momoMergeHead,
  baseRef: "",
  headRef: "",
};
expectRoute(
  "Momo owner/Ready v3 hosted pull request",
  momoMergeFacts,
  momoPullRequestContext,
  "momo_owner_ready_v3_pull_request_merge",
);
expectRoute(
  "Momo owner/Ready v3 reviewed main push",
  momoMergeFacts,
  momoMainContext,
  "momo_owner_ready_v3_main_merge",
);
expectRoute(
  "Momo owner/Ready v3 reviewed main manual verification",
  momoMergeFacts,
  { ...momoMainContext, eventName: "workflow_dispatch" },
  "momo_owner_ready_v3_main_merge",
);
for (const [label, context] of [
  ["wrong Momo v3 PR SHA", { ...momoPullRequestContext, sha: "6".repeat(40) }],
  ["wrong Momo v3 PR base", { ...momoPullRequestContext, baseRef: "other" }],
  ["wrong Momo v3 PR head", { ...momoPullRequestContext, headRef: "other" }],
] as const) {
  expectRoute(label, momoMergeFacts, context, null);
}
expectRoute(
  "wrong Momo v3 review ancestry",
  { ...momoMergeFacts, reviewHeadParentCommits: ["6".repeat(40)] },
  momoMainContext,
  null,
);
expectRoute(
  "divergent Momo v3 review tree",
  { ...momoMergeFacts, reviewHeadTree: "6".repeat(40) },
  momoMainContext,
  null,
);
if (
  !looksLikeIntegratedReleaseLineage(momoReviewHead, [
    integratedReleaseMomoOwnerReadyV3LocalBaseCommit,
  ]) ||
  !isIntegratedReleaseSourceOnlyPostMergeRoute(
    "momo_owner_ready_v3_projection",
  ) ||
  !isIntegratedReleaseSourceOnlyPostMergeRoute(
    "momo_owner_ready_v3_pull_request_merge",
  ) ||
  !isIntegratedReleaseSourceOnlyPostMergeRoute(
    "momo_owner_ready_v3_main_merge",
  )
) {
  failures.push("Momo owner/Ready v3 lineage or source-only routing drifted.");
}

if (
  JSON.stringify(integratedReleasePostMergeGuardFixAllowedPaths) !==
    JSON.stringify(expectedGuardFixPaths) ||
  integratedReleasePostMergeGuardFixPathListSha256 !==
    expectedGuardFixPathListSha256
) {
  failures.push(
    "Post-merge guard repair allowlist or anchored path hash drifted.",
  );
}
if (
  expectedGuardFixPaths.some(
    (path) =>
      path.startsWith("artifacts/veroxa-sites/") ||
      path.startsWith("supabase/"),
  )
) {
  failures.push("Post-merge guard repair allowlist includes runtime source.");
}
if (
  !matchesExactChangedPathContract(
    expectedGuardFixPaths,
    [],
    expectedGuardFixPaths,
    expectedGuardFixPathListSha256,
  ) ||
  matchesExactChangedPathContract(
    [...expectedGuardFixPaths, "unexpected-path"],
    [],
    expectedGuardFixPaths,
    expectedGuardFixPathListSha256,
  ) ||
  matchesExactChangedPathContract(
    expectedGuardFixPaths.slice(1),
    [],
    expectedGuardFixPaths,
    expectedGuardFixPathListSha256,
  ) ||
  matchesExactChangedPathContract(
    expectedGuardFixPaths,
    [expectedGuardFixPaths[0]],
    expectedGuardFixPaths,
    expectedGuardFixPathListSha256,
  )
) {
  failures.push(
    "Post-merge guard repair changed-path contract is not fail-closed.",
  );
}
if (
  JSON.stringify(integratedReleaseMomoOwnerReadyV3AllowedPaths) !==
    JSON.stringify(expectedMomoOwnerReadyV3Paths) ||
  integratedReleaseMomoOwnerReadyV3PathListSha256 !==
    expectedMomoOwnerReadyV3PathListSha256 ||
  !matchesExactChangedPathContract(
    expectedMomoOwnerReadyV3Paths,
    [],
    expectedMomoOwnerReadyV3Paths,
    expectedMomoOwnerReadyV3PathListSha256,
  ) ||
  matchesExactChangedPathContract(
    [...expectedMomoOwnerReadyV3Paths, "unexpected-path"],
    [],
    expectedMomoOwnerReadyV3Paths,
    expectedMomoOwnerReadyV3PathListSha256,
  ) ||
  matchesExactChangedPathContract(
    expectedMomoOwnerReadyV3Paths.slice(1),
    [],
    expectedMomoOwnerReadyV3Paths,
    expectedMomoOwnerReadyV3PathListSha256,
  )
) {
  failures.push(
    "Momo owner/Ready v3 exact changed-path contract is not fail-closed.",
  );
}

const ci = readFileSync(resolve(root, workflows.CI), "utf8");
for (const marker of [
  "check-deployment-manifest",
  "check-release-workflow-policy",
  "generate-deployment-attestation",
  "actions/upload-artifact@v4",
]) {
  if (!ci.includes(marker))
    failures.push(`CI must enforce release marker: ${marker}`);
}

// These two workflows execute the exact-candidate release-manifest guard.
// It compares the checked-out PR merge commit with the recorded main baseline,
// so their checkout must include that ancestor rather than a depth-1 clone.
for (const [name, path] of [
  ["CI", workflows.CI],
  ["Veroxa Verify", workflows["Veroxa Verify"]],
] as const) {
  const source = readFileSync(resolve(root, path), "utf8");
  if (
    !/uses:\s*actions\/checkout@v4\s*\n\s*with:\s*\n\s*(?:#[^\n]*\n\s*)*fetch-depth:\s*0\b/m.test(
      source,
    )
  ) {
    failures.push(
      `${path} must use fetch-depth: 0 because ${name} runs the exact-candidate release-manifest guard.`,
    );
  }
}

if (failures.length) {
  console.error("Four-workflow release policy guardrail failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(
  "Four-workflow release policy passed: CI, Sites, Supabase, and Veroxa checks cover pull requests, main pushes, and manual verification without deploying or activating AI.",
);
