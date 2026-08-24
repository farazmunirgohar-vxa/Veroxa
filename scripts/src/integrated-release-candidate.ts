import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { assertIntegratedReleaseAuthorityCoherence } from "./authority-coherence";
import {
  hashTree,
  readDeploymentManifest,
  repoRoot,
  sha256File,
} from "./release-manifest";
import { supabaseSourceMirrorFailures } from "./supabase-source-mirror";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const INTEGRATED_RELEASE_BASE_COMMIT =
  "fb6fa75d3f91074cbbcc93818ac3f36caf5e6086";
const INTEGRATED_RELEASE_MIRROR_COMMIT =
  "f406925549bec58c69e12507fc4bb61dec0d2123";
const CONNECTOR_PROJECTION_BASE_COMMIT =
  "4e724606eb96cbf7b5ad338d8c23383a493dbca4";
const CONNECTOR_PROJECTION_PATH_LIST_SHA256 =
  "379b9dc462c476c2c0852bffaca70de9d20c0109b9470b8f676de40d5d76832e";
const CONNECTOR_PROJECTION_REVIEW_HEAD_COMMIT =
  "dc370dd78477390eca9c6dc03852617667e3ae1c";
const CONNECTOR_PROJECTION_MERGE_COMMIT =
  "43eff38129a9fe97e7020f3ff819fd8b088831b0";
const POST_MERGE_GUARD_FIX_HEAD_REF = "fix/main-push-release-guard-20260823";
const POST_MERGE_GUARD_FIX_PATH_LIST_SHA256 =
  "b7e70be9cddef7400e9bdff6ad733525fa0365e65821ed44fff99477e69d13fc";
const MOMO_OWNER_READY_V3_LOCAL_BASE_COMMIT =
  "ddeccf87ebc4a134a3ffa3eb79746fe1c57c5019";
const MOMO_OWNER_READY_V3_CANONICAL_MAIN_COMMIT =
  "06e41af2fa5ff19dbd0f8d677853bf7fabead844";
const MOMO_OWNER_READY_V3_BASE_TREE_OBJECT_ID =
  "6b59106a90e47793253bacb552c6a84069ca5ae1";
const MOMO_OWNER_READY_V3_HEAD_REF =
  "fix/restaurant-authority-ready-decision-20260824";
const MOMO_OWNER_READY_V3_PATH_LIST_SHA256 =
  "8aa961567c60281d8bc9dac3964e93aefadbe12a7c8cf1c5f7956d014373723f";
const MOMO_VEROXA_READY_V4_BASE_COMMIT =
  "b787cdaf50901b5f9fea4b8802f7b7da7d47ea08";
const MOMO_VEROXA_READY_V4_BASE_TREE_OBJECT_ID =
  "7973fce86ab679c17f85a96e34877030073488a0";
const MOMO_VEROXA_READY_V4_HEAD_REF =
  "fix/momo-veroxa-ready-revision-v4-20260824";
const MOMO_VEROXA_READY_V4_PATH_LIST_SHA256 =
  "25fd48dc9de2bc6511fc8581ceb1dd681e1cea9579ca863dcc14c09fd55a5daa";
const AUTH_PREFLIGHT_MIGRATION =
  "20260823065000_acceptance_auth_session_preflight_v1.sql";
const ACTOR_RIGHTS_MIGRATION =
  "20260823090000_acceptance_actor_rights_binding_v1.sql";
const NONCE_LEASE_MIGRATION =
  "20260823110000_acceptance_auth_proof_nonce_lease_v1.sql";
const MOMO_OWNER_READY_V3_MIGRATION =
  "20260824120000_momo_owner_truth_and_ready_workflow_v3.sql";
const MOMO_VEROXA_READY_V4_MIGRATION =
  "20260824190000_momo_veroxa_ready_preparation_v4.sql";
const SITES_TREE_SHA256 =
  "40c25b9bb50abb3525c462743c41d10ee627bfe326f9f11ab03f3fc12f256660";
const MIGRATION_TREE_SHA256 =
  "16600fa4c2185299456ace94536640d25108d703f54d07f667ab23da0baaa96d";
const MOMO_OWNER_READY_V3_SITES_TREE_SHA256 =
  "812bf4045c1a285ebd2855127d84970ca92afe513520fca624fd509b18a406f8";
const MOMO_OWNER_READY_V3_MIGRATION_TREE_SHA256 =
  "8846cb6444c92c93bb4a52b76e0632b4447ea251e22346be9729a5b874982570";
const MOMO_VEROXA_READY_V4_SITES_TREE_SHA256 =
  "f9371b50bb9dc5b861f0ba8f6039777cc489c7fd1065473099d7283f1ab36e61";
const MOMO_VEROXA_READY_V4_MIGRATION_TREE_SHA256 =
  "f930b28c5377fa532de1f6c0324c33b65f1b3da9da62a018b58d64cbf1dd0d5f";
const EDGE_FUNCTION_TREE_SHA256 =
  "a85b28f3d3c2df022b18ebfdffd46241430355b45a6667645a5df6e1a3bcddb4";
const MOMO_VEROXA_READY_V4_EDGE_FUNCTION_TREE_SHA256 =
  "c4a4c9fe4902f6534d39b9666d44e979c9c71ad0540b5b66b0f79f38c214944a";
const IMMUTABLE_TRACKER_SHA256 =
  "b71216fa15043d85b4bf51ce99a89f539c653213f47e26d7399d4913f7165bd1";

const LOCAL_INTEGRATION_REQUIRED_PATHS = [
  ".github/workflows/supabase-verify.yml",
  "artifacts/veroxa-sites/app/api/internal/veroxa/acceptance-auth-proof/core.ts",
  "artifacts/veroxa-sites/app/api/internal/veroxa/acceptance-auth-proof/route.ts",
  "artifacts/veroxa-sites/supabase/functions/_shared/momo-content-ai-webhook-lifecycle-contract.ts",
  "artifacts/veroxa-sites/supabase/tests/veroxa_preintervention_acceptance_v1.sql",
  "artifacts/veroxa-sites/tests/veroxa-acceptance-auth-nonce-lease.test.mjs",
  "artifacts/veroxa-sites/tests/veroxa-acceptance-auth-proof.test.mjs",
  "artifacts/veroxa-sites/tests/veroxa-acceptance-auth-session-preflight.test.mjs",
  "artifacts/veroxa/docs/CURRENT_BUILD_STATUS.md",
  "artifacts/veroxa/docs/CURRENT_MILESTONE.md",
  "artifacts/veroxa/docs/CURRENT_STATE.json",
  "package.json",
  "scripts/package.json",
  "scripts/src/authority-coherence.ts",
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-deployment-manifest.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-momo-operating-contract.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-sites-only-deployment.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/check-supabase-source-mirrors.ts",
  "scripts/src/edge-mirror-parity-candidate.ts",
  "scripts/src/edge-mirror-parity.ts",
  "scripts/src/generate-deployment-attestation-dispatch.ts",
  "scripts/src/generate-edge-mirror-parity-attestation.ts",
  "scripts/src/generate-integrated-release-attestation.ts",
  "scripts/src/integrated-release-candidate.ts",
  "scripts/src/supabase-source-mirror.ts",
  "supabase/tests/veroxa_preintervention_acceptance_v1.sql",
] as const;

const CONNECTOR_PROJECTION_REQUIRED_PATHS = [
  ".github/workflows/supabase-verify.yml",
  "AGENTS.md",
  "artifacts/veroxa-sites/app/[...slug]/page.tsx",
  "artifacts/veroxa-sites/app/api/internal/veroxa/acceptance-auth-proof/core.ts",
  "artifacts/veroxa-sites/app/api/internal/veroxa/acceptance-auth-proof/route.ts",
  "artifacts/veroxa-sites/app/momo-client-data.ts",
  "artifacts/veroxa-sites/app/momo-client-portal.tsx",
  "artifacts/veroxa-sites/app/momo-operating-center.tsx",
  "artifacts/veroxa-sites/supabase/functions/_shared/momo-content-ai-webhook-lifecycle-contract.ts",
  "artifacts/veroxa-sites/supabase/migrations/20260823065000_acceptance_auth_session_preflight_v1.sql",
  "artifacts/veroxa-sites/supabase/migrations/20260823090000_acceptance_actor_rights_binding_v1.sql",
  "artifacts/veroxa-sites/supabase/migrations/20260823110000_acceptance_auth_proof_nonce_lease_v1.sql",
  "artifacts/veroxa-sites/supabase/tests/acceptance_auth_proof_nonce_lease_v1.sql",
  "artifacts/veroxa-sites/supabase/tests/veroxa_preintervention_acceptance_v1.sql",
  "artifacts/veroxa-sites/tests/momo-client-portal-safety.test.mjs",
  "artifacts/veroxa-sites/tests/veroxa-acceptance-actor-rights-binding.test.mjs",
  "artifacts/veroxa-sites/tests/veroxa-acceptance-auth-nonce-lease.test.mjs",
  "artifacts/veroxa-sites/tests/veroxa-acceptance-auth-proof.test.mjs",
  "artifacts/veroxa-sites/tests/veroxa-acceptance-auth-session-preflight.test.mjs",
  "artifacts/veroxa/docs/ACTIVE_DOCS_INDEX.md",
  "artifacts/veroxa/docs/CHATGPT_SITES_MIGRATION_AND_SOURCE_OF_TRUTH.md",
  "artifacts/veroxa/docs/CURRENT_BUILD_STATUS.md",
  "artifacts/veroxa/docs/CURRENT_MILESTONE.md",
  "artifacts/veroxa/docs/CURRENT_STATE.json",
  "artifacts/veroxa/docs/README_CURRENT_STATE.md",
  "artifacts/veroxa/docs/RR_CHECKPOINT.md",
  "artifacts/veroxa/docs/VEROXA_CURRENT_MILESTONE.md",
  "artifacts/veroxa/docs/VEROXA_LOCKED_OPERATING_MEMORY.md",
  "package.json",
  "scripts/package.json",
  "scripts/src/authority-coherence-candidate.ts",
  "scripts/src/authority-coherence.ts",
  "scripts/src/backend-actor-rights-binding-forward-candidate.ts",
  "scripts/src/backend-integration-candidate.ts",
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-deployment-manifest.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-momo-operating-contract.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-sites-only-deployment.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/check-supabase-source-mirrors.ts",
  "scripts/src/edge-mirror-parity-candidate.ts",
  "scripts/src/edge-mirror-parity.ts",
  "scripts/src/generate-authority-coherence-attestation.ts",
  "scripts/src/generate-backend-actor-rights-binding-attestation.ts",
  "scripts/src/generate-backend-integration-attestation.ts",
  "scripts/src/generate-deployment-attestation-dispatch.ts",
  "scripts/src/generate-edge-mirror-parity-attestation.ts",
  "scripts/src/generate-integrated-release-attestation.ts",
  "scripts/src/generate-nonce-integration-attestation.ts",
  "scripts/src/generate-portal-safety-deployment-attestation.ts",
  "scripts/src/generate-ver46-deployment-attestation.ts",
  "scripts/src/generate-ver46-nonce-lease-attestation.ts",
  "scripts/src/integrated-release-candidate.ts",
  "scripts/src/nonce-integration-candidate.ts",
  "scripts/src/portal-safety-candidate.ts",
  "scripts/src/supabase-source-mirror.ts",
  "scripts/src/ver46-forward-candidate.ts",
  "scripts/src/ver46-nonce-lease-forward-candidate.ts",
  "supabase/migrations/20260823065000_acceptance_auth_session_preflight_v1.sql",
  "supabase/migrations/20260823090000_acceptance_actor_rights_binding_v1.sql",
  "supabase/migrations/20260823110000_acceptance_auth_proof_nonce_lease_v1.sql",
  "supabase/tests/acceptance_auth_proof_nonce_lease_v1.sql",
  "supabase/tests/acceptance_auth_session_preflight_v1.sql",
  "supabase/tests/veroxa_preintervention_acceptance_v1.sql",
] as const;

const POST_MERGE_GUARD_FIX_REQUIRED_PATHS = [
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-deployment-manifest.ts",
  "scripts/src/check-release-workflow-policy.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/generate-integrated-release-attestation.ts",
  "scripts/src/integrated-release-candidate.ts",
] as const;

const MOMO_OWNER_READY_V3_REQUIRED_PATHS = [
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

const MOMO_VEROXA_READY_V4_REQUIRED_PATHS = [
  ".github/workflows/supabase-verify.yml",
  "AGENTS.md",
  "artifacts/veroxa-sites/app/api/internal/momo/content-ai/dispatch/core.ts",
  "artifacts/veroxa-sites/app/api/momo/ready-image/prepare/route.ts",
  "artifacts/veroxa-sites/app/api/team/media-ai/improve/core.ts",
  "artifacts/veroxa-sites/app/api/team/media-ai/improve/route.ts",
  "artifacts/veroxa-sites/app/momo-ai-task-preflight.ts",
  "artifacts/veroxa-sites/app/momo-client-data.ts",
  "artifacts/veroxa-sites/app/momo-client-portal.tsx",
  "artifacts/veroxa-sites/app/momo-content-ai-provider-request.ts",
  "artifacts/veroxa-sites/app/momo-data.ts",
  "artifacts/veroxa-sites/app/momo-media-ai-contract.ts",
  "artifacts/veroxa-sites/app/momo-operating-center.tsx",
  "artifacts/veroxa-sites/supabase/functions/momo-media-ai-lifecycle/index.ts",
  "artifacts/veroxa-sites/supabase/migrations/20260824190000_momo_veroxa_ready_preparation_v4.sql",
  "artifacts/veroxa-sites/tests/momo-ai-task-preflight.test.mjs",
  "artifacts/veroxa-sites/tests/momo-bridge-key-isolation.test.mjs",
  "artifacts/veroxa-sites/tests/momo-client-media-portal.test.mjs",
  "artifacts/veroxa-sites/tests/momo-client-portal-safety.test.mjs",
  "artifacts/veroxa-sites/tests/momo-client-requests-contract.test.mjs",
  "artifacts/veroxa-sites/tests/momo-content-ai-dispatch.test.mjs",
  "artifacts/veroxa-sites/tests/momo-media-ai-route.test.mjs",
  "artifacts/veroxa-sites/tests/momo-media-ai-ui-contract.test.mjs",
  "artifacts/veroxa-sites/tests/momo-media-guidance.test.mjs",
  "artifacts/veroxa-sites/tests/momo-operating-ux.test.mjs",
  "artifacts/veroxa-sites/tests/momo-owner-ready-workflow-v3.test.mjs",
  "artifacts/veroxa-sites/tests/momo-ready-team-review.test.mjs",
  "artifacts/veroxa-sites/tests/momo-v2-team-surface.test.mjs",
  "artifacts/veroxa-sites/tests/momo-veroxa-ready-preparation-v4.test.mjs",
  "artifacts/veroxa-sites/tests/rendered-html.test.mjs",
  "artifacts/veroxa-sites/tests/veroxa-acceptance-actor-rights-binding.test.mjs",
  "artifacts/veroxa/docs/ACTIVE_DOCS_INDEX.md",
  "artifacts/veroxa/docs/CURRENT_BUILD_STATUS.md",
  "artifacts/veroxa/docs/CURRENT_MILESTONE.md",
  "artifacts/veroxa/docs/CURRENT_STATE.json",
  "artifacts/veroxa/docs/MOMO_VEROXA_READY_PREPARATION_V4_RELEASE_CANDIDATE_20260824.json",
  "artifacts/veroxa/docs/VEROXA_CURRENT_MILESTONE.md",
  "artifacts/veroxa/docs/VEROXA_LOCKED_OPERATING_MEMORY.md",
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-momo-operating-contract.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/generate-integrated-release-attestation.ts",
  "scripts/src/integrated-release-candidate.ts",
  "supabase/functions/momo-media-ai-lifecycle/index.ts",
  "supabase/migrations/20260824190000_momo_veroxa_ready_preparation_v4.sql",
  "supabase/tests/momo_owner_ready_private_media_controls_v1.sql",
  "supabase/tests/momo_preconnection_integration.sql",
  "supabase/tests/momo_veroxa_ready_preparation_v4.sql",
  "supabase/tests/momo_zero_cost_operating_rehearsal_v1.sql",
] as const;

function gitOutput(args: string[]): string {
  return execFileSync("git", args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  }).trim();
}

function gitPathList(args: string[]): string[] {
  const separator = args.indexOf("--");
  const commandArgs =
    separator < 0
      ? [...args, "-z"]
      : [...args.slice(0, separator), "-z", ...args.slice(separator)];
  const output = execFileSync("git", commandArgs, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  return output.split("\0").filter(Boolean).sort();
}

export type IntegratedReleaseCandidateRoute =
  | "local_two_parent_integration_merge"
  | "main_pinned_connector_projection"
  | "github_pull_request_synthetic_merge"
  | "github_main_exact_reviewed_merge"
  | "post_merge_guard_fix_projection"
  | "post_merge_guard_fix_pull_request_merge"
  | "post_merge_guard_fix_main_merge"
  | "momo_owner_ready_v3_projection"
  | "momo_owner_ready_v3_pull_request_merge"
  | "momo_owner_ready_v3_main_merge"
  | "momo_veroxa_ready_v4_projection"
  | "momo_veroxa_ready_v4_pull_request_merge"
  | "momo_veroxa_ready_v4_main_merge";

export type IntegratedReleaseGithubContext = {
  eventName: string;
  ref: string;
  sha: string;
  baseRef: string;
  headRef: string;
};

export type IntegratedReleaseMergeFacts = {
  head: string;
  parentCommits: string[];
  reviewHeadParentCommits: string[];
  headTree: string;
  reviewHeadTree: string;
};

type CandidateShape = {
  route: IntegratedReleaseCandidateRoute;
  diffBaseCommit: string;
  parentCommits: string[];
  reviewHeadCommit: string;
  reviewHeadParentCommits: string[];
  requiredPaths: readonly string[];
  pathListContract?: {
    count: number;
    sha256: string;
  };
};

function commitParents(head: string): string[] {
  const commitAndParents = gitOutput([
    "rev-list",
    "--parents",
    "-n",
    "1",
    head,
  ]).split(/\s+/u);
  if (commitAndParents[0] !== head) return [];
  return commitAndParents.slice(1);
}

function hasExactLinearAncestry(head: string, base: string): boolean {
  try {
    if (head === base || gitOutput(["merge-base", base, head]) !== base) {
      return false;
    }
    const commits = gitOutput(["rev-list", "--parents", `${base}..${head}`]);
    return (
      commits.length > 0 &&
      commits
        .split("\n")
        .every((line) => line.trim().split(/\s+/u).length === 2)
    );
  } catch {
    return false;
  }
}

function githubContext(): IntegratedReleaseGithubContext {
  return {
    eventName: process.env.GITHUB_EVENT_NAME || "",
    ref: process.env.GITHUB_REF || "",
    sha: (process.env.GITHUB_SHA || "").toLowerCase(),
    baseRef: process.env.GITHUB_BASE_REF || "",
    headRef: process.env.GITHUB_HEAD_REF || "",
  };
}

function hasExactHostedPullRequestContext(
  head: string,
  context: IntegratedReleaseGithubContext,
): boolean {
  return (
    context.eventName === "pull_request" &&
    context.baseRef === "main" &&
    context.headRef === "release/integrated-candidate-20260823" &&
    context.sha === head
  );
}

function hasExactPostMergeGuardFixPullRequestContext(
  head: string,
  context: IntegratedReleaseGithubContext,
): boolean {
  return (
    context.eventName === "pull_request" &&
    context.baseRef === "main" &&
    context.headRef === POST_MERGE_GUARD_FIX_HEAD_REF &&
    context.sha === head
  );
}

function hasExactMomoOwnerReadyV3PullRequestContext(
  head: string,
  context: IntegratedReleaseGithubContext,
): boolean {
  return (
    context.eventName === "pull_request" &&
    context.baseRef === "main" &&
    context.headRef === MOMO_OWNER_READY_V3_HEAD_REF &&
    context.sha === head
  );
}

function hasExactMomoVeroxaReadyV4PullRequestContext(
  head: string,
  context: IntegratedReleaseGithubContext,
): boolean {
  return (
    context.eventName === "pull_request" &&
    context.baseRef === "main" &&
    context.headRef === MOMO_VEROXA_READY_V4_HEAD_REF &&
    context.sha === head
  );
}

function hasExactMainBranchContext(
  head: string,
  context: IntegratedReleaseGithubContext,
): boolean {
  return (
    (context.eventName === "push" ||
      context.eventName === "workflow_dispatch") &&
    context.ref === "refs/heads/main" &&
    context.sha === head
  );
}

export function hasExactLocalCheckoutContext(
  context: IntegratedReleaseGithubContext,
  head: string,
): boolean {
  return (
    context.eventName === "" &&
    context.ref === "" &&
    (context.sha === "" || context.sha === head) &&
    context.baseRef === "" &&
    context.headRef === ""
  );
}

export function classifyIntegratedReleaseMergeContext(
  facts: IntegratedReleaseMergeFacts,
  context: IntegratedReleaseGithubContext,
): IntegratedReleaseCandidateRoute | null {
  const reviewHeadCommit = facts.parentCommits[1] || "";
  const treeIdentical = facts.headTree === facts.reviewHeadTree;

  if (
    facts.parentCommits.length === 2 &&
    facts.parentCommits[0] === MOMO_VEROXA_READY_V4_BASE_COMMIT &&
    facts.reviewHeadParentCommits.length === 1 &&
    facts.reviewHeadParentCommits[0] === MOMO_VEROXA_READY_V4_BASE_COMMIT &&
    treeIdentical
  ) {
    if (hasExactMomoVeroxaReadyV4PullRequestContext(facts.head, context)) {
      return "momo_veroxa_ready_v4_pull_request_merge";
    }
    if (hasExactMainBranchContext(facts.head, context)) {
      return "momo_veroxa_ready_v4_main_merge";
    }
  }

  if (
    facts.parentCommits.length === 2 &&
    facts.parentCommits[0] === CONNECTOR_PROJECTION_BASE_COMMIT &&
    reviewHeadCommit === CONNECTOR_PROJECTION_REVIEW_HEAD_COMMIT &&
    facts.reviewHeadParentCommits.length === 1 &&
    facts.reviewHeadParentCommits[0] === CONNECTOR_PROJECTION_BASE_COMMIT &&
    treeIdentical
  ) {
    if (hasExactHostedPullRequestContext(facts.head, context)) {
      return "github_pull_request_synthetic_merge";
    }
    if (
      facts.head === CONNECTOR_PROJECTION_MERGE_COMMIT &&
      hasExactMainBranchContext(facts.head, context)
    ) {
      return "github_main_exact_reviewed_merge";
    }
    return null;
  }

  if (
    facts.parentCommits.length === 2 &&
    facts.parentCommits[0] === CONNECTOR_PROJECTION_MERGE_COMMIT &&
    facts.reviewHeadParentCommits.length === 1 &&
    facts.reviewHeadParentCommits[0] === CONNECTOR_PROJECTION_MERGE_COMMIT &&
    treeIdentical
  ) {
    if (hasExactPostMergeGuardFixPullRequestContext(facts.head, context)) {
      return "post_merge_guard_fix_pull_request_merge";
    }
    if (hasExactMainBranchContext(facts.head, context)) {
      return "post_merge_guard_fix_main_merge";
    }
  }

  if (
    facts.parentCommits.length === 2 &&
    facts.parentCommits[0] === MOMO_OWNER_READY_V3_CANONICAL_MAIN_COMMIT &&
    facts.reviewHeadParentCommits.length === 1 &&
    facts.reviewHeadParentCommits[0] ===
      MOMO_OWNER_READY_V3_LOCAL_BASE_COMMIT &&
    treeIdentical
  ) {
    if (hasExactMomoOwnerReadyV3PullRequestContext(facts.head, context)) {
      return "momo_owner_ready_v3_pull_request_merge";
    }
    if (hasExactMainBranchContext(facts.head, context)) {
      return "momo_owner_ready_v3_main_merge";
    }
  }

  return null;
}

function candidateShape(head: string): CandidateShape | null {
  if (head === INTEGRATED_RELEASE_BASE_COMMIT) {
    try {
      if (
        gitOutput(["rev-parse", "-q", "--verify", "MERGE_HEAD"]) ===
        INTEGRATED_RELEASE_MIRROR_COMMIT
      ) {
        return {
          route: "local_two_parent_integration_merge",
          diffBaseCommit: INTEGRATED_RELEASE_BASE_COMMIT,
          parentCommits: [
            INTEGRATED_RELEASE_BASE_COMMIT,
            INTEGRATED_RELEASE_MIRROR_COMMIT,
          ],
          reviewHeadCommit: head,
          reviewHeadParentCommits: [
            INTEGRATED_RELEASE_BASE_COMMIT,
            INTEGRATED_RELEASE_MIRROR_COMMIT,
          ],
          requiredPaths: LOCAL_INTEGRATION_REQUIRED_PATHS,
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  const parents = commitParents(head);
  const context = githubContext();
  if (
    hasExactLocalCheckoutContext(context, head) &&
    (head === MOMO_VEROXA_READY_V4_BASE_COMMIT ||
      hasExactLinearAncestry(head, MOMO_VEROXA_READY_V4_BASE_COMMIT))
  ) {
    return {
      route: "momo_veroxa_ready_v4_projection",
      diffBaseCommit: MOMO_VEROXA_READY_V4_BASE_COMMIT,
      parentCommits: [MOMO_VEROXA_READY_V4_BASE_COMMIT],
      reviewHeadCommit: head,
      reviewHeadParentCommits: [MOMO_VEROXA_READY_V4_BASE_COMMIT],
      requiredPaths: MOMO_VEROXA_READY_V4_REQUIRED_PATHS,
      pathListContract: {
        count: MOMO_VEROXA_READY_V4_REQUIRED_PATHS.length,
        sha256: MOMO_VEROXA_READY_V4_PATH_LIST_SHA256,
      },
    };
  }
  if (
    hasExactLocalCheckoutContext(context, head) &&
    (head === MOMO_OWNER_READY_V3_LOCAL_BASE_COMMIT ||
      (parents.length === 1 &&
        parents[0] === MOMO_OWNER_READY_V3_LOCAL_BASE_COMMIT))
  ) {
    return {
      route: "momo_owner_ready_v3_projection",
      diffBaseCommit: MOMO_OWNER_READY_V3_LOCAL_BASE_COMMIT,
      parentCommits:
        head === MOMO_OWNER_READY_V3_LOCAL_BASE_COMMIT
          ? [MOMO_OWNER_READY_V3_LOCAL_BASE_COMMIT]
          : parents,
      reviewHeadCommit: head,
      reviewHeadParentCommits:
        head === MOMO_OWNER_READY_V3_LOCAL_BASE_COMMIT
          ? [MOMO_OWNER_READY_V3_LOCAL_BASE_COMMIT]
          : parents,
      requiredPaths: MOMO_OWNER_READY_V3_REQUIRED_PATHS,
      pathListContract: {
        count: MOMO_OWNER_READY_V3_REQUIRED_PATHS.length,
        sha256: MOMO_OWNER_READY_V3_PATH_LIST_SHA256,
      },
    };
  }
  if (
    head === CONNECTOR_PROJECTION_MERGE_COMMIT &&
    hasExactLocalCheckoutContext(context, head)
  ) {
    return {
      route: "post_merge_guard_fix_projection",
      diffBaseCommit: CONNECTOR_PROJECTION_MERGE_COMMIT,
      parentCommits: [CONNECTOR_PROJECTION_MERGE_COMMIT],
      reviewHeadCommit: head,
      reviewHeadParentCommits: [CONNECTOR_PROJECTION_MERGE_COMMIT],
      requiredPaths: POST_MERGE_GUARD_FIX_REQUIRED_PATHS,
      pathListContract: {
        count: POST_MERGE_GUARD_FIX_REQUIRED_PATHS.length,
        sha256: POST_MERGE_GUARD_FIX_PATH_LIST_SHA256,
      },
    };
  }
  if (
    parents.length === 2 &&
    parents[0] === INTEGRATED_RELEASE_BASE_COMMIT &&
    parents[1] === INTEGRATED_RELEASE_MIRROR_COMMIT
  ) {
    return {
      route: "local_two_parent_integration_merge",
      diffBaseCommit: INTEGRATED_RELEASE_BASE_COMMIT,
      parentCommits: parents,
      reviewHeadCommit: head,
      reviewHeadParentCommits: parents,
      requiredPaths: LOCAL_INTEGRATION_REQUIRED_PATHS,
    };
  }
  if (
    parents.length === 1 &&
    parents[0] === CONNECTOR_PROJECTION_BASE_COMMIT &&
    hasExactLocalCheckoutContext(context, head)
  ) {
    return {
      route: "main_pinned_connector_projection",
      diffBaseCommit: CONNECTOR_PROJECTION_BASE_COMMIT,
      parentCommits: parents,
      reviewHeadCommit: head,
      reviewHeadParentCommits: parents,
      requiredPaths: CONNECTOR_PROJECTION_REQUIRED_PATHS,
      pathListContract: {
        count: CONNECTOR_PROJECTION_REQUIRED_PATHS.length,
        sha256: CONNECTOR_PROJECTION_PATH_LIST_SHA256,
      },
    };
  }
  if (
    parents.length === 1 &&
    parents[0] === CONNECTOR_PROJECTION_MERGE_COMMIT &&
    hasExactLocalCheckoutContext(context, head)
  ) {
    return {
      route: "post_merge_guard_fix_projection",
      diffBaseCommit: CONNECTOR_PROJECTION_MERGE_COMMIT,
      parentCommits: parents,
      reviewHeadCommit: head,
      reviewHeadParentCommits: parents,
      requiredPaths: POST_MERGE_GUARD_FIX_REQUIRED_PATHS,
      pathListContract: {
        count: POST_MERGE_GUARD_FIX_REQUIRED_PATHS.length,
        sha256: POST_MERGE_GUARD_FIX_PATH_LIST_SHA256,
      },
    };
  }
  if (parents.length === 2) {
    const reviewHeadCommit = parents[1] || "";
    const reviewHeadParentCommits = hasExactLinearAncestry(
      reviewHeadCommit,
      MOMO_VEROXA_READY_V4_BASE_COMMIT,
    )
      ? [MOMO_VEROXA_READY_V4_BASE_COMMIT]
      : commitParents(reviewHeadCommit);
    const route = classifyIntegratedReleaseMergeContext(
      {
        head,
        parentCommits: parents,
        reviewHeadParentCommits,
        headTree: gitOutput(["rev-parse", `${head}^{tree}`]),
        reviewHeadTree: gitOutput(["rev-parse", `${reviewHeadCommit}^{tree}`]),
      },
      context,
    );
    if (!route) return null;
    const postMergeGuardFix = route.startsWith("post_merge_guard_fix_");
    const momoOwnerReadyV3 = route.startsWith("momo_owner_ready_v3_");
    const momoVeroxaReadyV4 = route.startsWith("momo_veroxa_ready_v4_");
    return {
      route,
      diffBaseCommit: momoVeroxaReadyV4
        ? MOMO_VEROXA_READY_V4_BASE_COMMIT
        : momoOwnerReadyV3
        ? MOMO_OWNER_READY_V3_CANONICAL_MAIN_COMMIT
        : postMergeGuardFix
          ? CONNECTOR_PROJECTION_MERGE_COMMIT
          : CONNECTOR_PROJECTION_BASE_COMMIT,
      parentCommits: parents,
      reviewHeadCommit,
      reviewHeadParentCommits,
      requiredPaths: momoVeroxaReadyV4
        ? MOMO_VEROXA_READY_V4_REQUIRED_PATHS
        : momoOwnerReadyV3
        ? MOMO_OWNER_READY_V3_REQUIRED_PATHS
        : postMergeGuardFix
          ? POST_MERGE_GUARD_FIX_REQUIRED_PATHS
          : CONNECTOR_PROJECTION_REQUIRED_PATHS,
      pathListContract: {
        count: momoVeroxaReadyV4
          ? MOMO_VEROXA_READY_V4_REQUIRED_PATHS.length
          : momoOwnerReadyV3
          ? MOMO_OWNER_READY_V3_REQUIRED_PATHS.length
          : postMergeGuardFix
            ? POST_MERGE_GUARD_FIX_REQUIRED_PATHS.length
            : CONNECTOR_PROJECTION_REQUIRED_PATHS.length,
        sha256: momoVeroxaReadyV4
          ? MOMO_VEROXA_READY_V4_PATH_LIST_SHA256
          : momoOwnerReadyV3
          ? MOMO_OWNER_READY_V3_PATH_LIST_SHA256
          : postMergeGuardFix
            ? POST_MERGE_GUARD_FIX_PATH_LIST_SHA256
            : CONNECTOR_PROJECTION_PATH_LIST_SHA256,
      },
    };
  }
  return null;
}

type CandidateContext = {
  head: string;
  route: IntegratedReleaseCandidateRoute;
  diffBaseCommit: string;
  parentCommits: string[];
  reviewHeadCommit: string;
  reviewHeadParentCommits: string[];
  requiredPaths: readonly string[];
  changed: string[];
  forbidden: string[];
};

function worktreePaths(diffFilter: string): string[] {
  const tracked = gitPathList([
    "diff",
    "--name-only",
    "--diff-filter=" + diffFilter,
    "HEAD",
    "--",
  ]);
  if (diffFilter !== "ACM") return tracked;
  const untracked = gitPathList(["ls-files", "--others", "--exclude-standard"]);
  return [...new Set([...tracked, ...untracked])].sort();
}

function candidateContext(): CandidateContext | null {
  const head = gitOutput(["rev-parse", "HEAD"]);
  const shape = candidateShape(head);
  if (!shape) return null;

  const committedChanged =
    head === shape.diffBaseCommit
      ? []
      : gitPathList([
          "diff",
          "--find-renames",
          "--name-only",
          "--diff-filter=ACM",
          shape.diffBaseCommit + "..." + head,
          "--",
        ]);
  const committedForbidden =
    head === shape.diffBaseCommit
      ? []
      : gitPathList([
          "diff",
          "--find-renames",
          "--name-only",
          "--diff-filter=DRTUXB",
          shape.diffBaseCommit + "..." + head,
          "--",
        ]);
  const changed = [
    ...new Set([...committedChanged, ...worktreePaths("ACM")]),
  ].sort();
  if (changed.length === 0) return null;
  return {
    head,
    ...shape,
    changed,
    forbidden: [
      ...new Set([...committedForbidden, ...worktreePaths("DRTUXB")]),
    ].sort(),
  };
}

function read(relativePath: string): string {
  return readFileSync(resolve(REPO_ROOT, relativePath), "utf8");
}

function sha256(relativePath: string): string {
  return createHash("sha256")
    .update(readFileSync(resolve(REPO_ROOT, relativePath)))
    .digest("hex");
}

function sha256PathList(paths: readonly string[]): string {
  const hash = createHash("sha256");
  for (const path of paths) hash.update(path).update("\0");
  return hash.digest("hex");
}

export function matchesExactChangedPathContract(
  changed: readonly string[],
  forbidden: readonly string[],
  requiredPaths: readonly string[],
  expectedSha256: string,
): boolean {
  return (
    forbidden.length === 0 &&
    changed.length === requiredPaths.length &&
    requiredPaths.every((path) => changed.includes(path)) &&
    changed.every((path) => requiredPaths.includes(path)) &&
    sha256PathList([...changed].sort()) === expectedSha256
  );
}

export function looksLikeIntegratedReleaseLineage(
  head: string,
  parentCommits: readonly string[],
): boolean {
  return (
    head === INTEGRATED_RELEASE_BASE_COMMIT ||
    head === CONNECTOR_PROJECTION_MERGE_COMMIT ||
    head === MOMO_OWNER_READY_V3_LOCAL_BASE_COMMIT ||
    head === MOMO_OWNER_READY_V3_CANONICAL_MAIN_COMMIT ||
    head === MOMO_VEROXA_READY_V4_BASE_COMMIT ||
    parentCommits[0] === INTEGRATED_RELEASE_BASE_COMMIT ||
    parentCommits[0] === CONNECTOR_PROJECTION_BASE_COMMIT ||
    parentCommits[0] === CONNECTOR_PROJECTION_MERGE_COMMIT ||
    parentCommits[0] === MOMO_OWNER_READY_V3_LOCAL_BASE_COMMIT ||
    parentCommits[0] === MOMO_OWNER_READY_V3_CANONICAL_MAIN_COMMIT ||
    parentCommits[0] === MOMO_VEROXA_READY_V4_BASE_COMMIT
  );
}

export function isMomoOwnerReadyV3Route(
  route: IntegratedReleaseCandidateRoute,
): boolean {
  return route.startsWith("momo_owner_ready_v3_");
}

export function isMomoVeroxaReadyV4Route(
  route: IntegratedReleaseCandidateRoute,
): boolean {
  return route.startsWith("momo_veroxa_ready_v4_");
}

export function isIntegratedReleaseSourceOnlyPostMergeRoute(
  route: IntegratedReleaseCandidateRoute,
): boolean {
  return (
    route === "github_main_exact_reviewed_merge" ||
    route.startsWith("post_merge_guard_fix_") ||
    isMomoOwnerReadyV3Route(route) ||
    isMomoVeroxaReadyV4Route(route)
  );
}

export function isIntegratedReleaseCandidate(): boolean {
  try {
    const head = gitOutput(["rev-parse", "HEAD"]);
    if (candidateShape(head) !== null) return true;
    const parents = commitParents(head);
    return looksLikeIntegratedReleaseLineage(head, parents);
  } catch {
    return false;
  }
}

export function assertIntegratedReleaseCandidate(): void {
  const context = candidateContext();
  if (!context) {
    throw new Error(
      "Integrated release lineage does not match an exact local projection, hosted pull-request merge, reviewed main merge, or workflow-dispatch main context",
    );
  }
  const momoOwnerReadyV3 = isMomoOwnerReadyV3Route(context.route);
  const momoVeroxaReadyV4 = isMomoVeroxaReadyV4Route(context.route);
  if (
    momoVeroxaReadyV4 &&
    gitOutput([
      "rev-parse",
      `${MOMO_VEROXA_READY_V4_BASE_COMMIT}^{tree}`,
    ]) !== MOMO_VEROXA_READY_V4_BASE_TREE_OBJECT_ID
  ) {
    throw new Error(
      "Momo/Veroxa Ready v4 canonical main no longer has the exact attested base tree",
    );
  }
  if (
    momoOwnerReadyV3 &&
    (gitOutput([
      "rev-parse",
      `${MOMO_OWNER_READY_V3_LOCAL_BASE_COMMIT}^{tree}`,
    ]) !== MOMO_OWNER_READY_V3_BASE_TREE_OBJECT_ID ||
      gitOutput([
        "rev-parse",
        `${MOMO_OWNER_READY_V3_CANONICAL_MAIN_COMMIT}^{tree}`,
      ]) !== MOMO_OWNER_READY_V3_BASE_TREE_OBJECT_ID)
  ) {
    throw new Error(
      "Momo owner/Ready v3 local base and canonical main no longer share the exact attested base tree",
    );
  }
  const allowed = new Set<string>(context.requiredPaths);
  const outOfScope = context.changed.filter((path) => !allowed.has(path));
  const missing = context.requiredPaths.filter(
    (path) => !context.changed.includes(path),
  );
  if (context.forbidden.length > 0) {
    throw new Error(
      "Integrated release candidate contains forbidden delete/rename/type changes: " +
        context.forbidden.join(","),
    );
  }
  if (outOfScope.length > 0) {
    throw new Error(
      "Integrated release candidate escaped its exact allowlist: " +
        outOfScope.join(","),
    );
  }
  if (missing.length > 0) {
    throw new Error(
      "Integrated release candidate is missing required paths: " +
        missing.join(","),
    );
  }
  const pathListContract = candidateShape(context.head)?.pathListContract;
  if (
    pathListContract &&
    (context.changed.length !== pathListContract.count ||
      !matchesExactChangedPathContract(
        context.changed,
        context.forbidden,
        context.requiredPaths,
        pathListContract.sha256,
      ))
  ) {
    throw new Error(
      "Integrated release route does not match its exact changed-path contract",
    );
  }

  if (!isIntegratedReleaseSourceOnlyPostMergeRoute(context.route)) {
    assertIntegratedReleaseAuthorityCoherence();
  }
  const mirrorFailures = supabaseSourceMirrorFailures();
  if (mirrorFailures.length > 0) {
    throw new Error(
      "Integrated root/Sites Edge mirror failure: " + mirrorFailures.join("; "),
    );
  }

  const manifest = readDeploymentManifest();
  const sitesTree = hashTree(resolve(repoRoot, manifest.source.root), {
    exclusions: manifest.source.generatedPathExclusions,
  });
  const rootFunctionsTree = hashTree(resolve(repoRoot, "supabase/functions"));
  const sitesFunctionsTree = hashTree(
    resolve(repoRoot, "artifacts/veroxa-sites/supabase/functions"),
  );
  const rootMigrationTree = hashTree(resolve(repoRoot, "supabase/migrations"), {
    suffix: ".sql",
  });
  const sitesMigrationTree = hashTree(
    resolve(repoRoot, "artifacts/veroxa-sites/supabase/migrations"),
    { suffix: ".sql" },
  );

  const expectedSitesFileCount = momoVeroxaReadyV4
    ? 263
    : momoOwnerReadyV3
      ? 260
      : 257;
  const expectedSitesTreeSha256 = momoVeroxaReadyV4
    ? MOMO_VEROXA_READY_V4_SITES_TREE_SHA256
    : momoOwnerReadyV3
      ? MOMO_OWNER_READY_V3_SITES_TREE_SHA256
      : SITES_TREE_SHA256;
  if (
    sitesTree.fileCount !== expectedSitesFileCount ||
    sitesTree.sha256 !== expectedSitesTreeSha256
  ) {
    throw new Error(
      `Integrated Sites source no longer matches the exact ${expectedSitesFileCount}-file candidate`,
    );
  }
  if (
    rootFunctionsTree.fileCount !== 10 ||
    sitesFunctionsTree.fileCount !== 10 ||
    rootFunctionsTree.sha256 !==
      (momoVeroxaReadyV4
        ? MOMO_VEROXA_READY_V4_EDGE_FUNCTION_TREE_SHA256
        : EDGE_FUNCTION_TREE_SHA256) ||
    sitesFunctionsTree.sha256 !==
      (momoVeroxaReadyV4
        ? MOMO_VEROXA_READY_V4_EDGE_FUNCTION_TREE_SHA256
        : EDGE_FUNCTION_TREE_SHA256) ||
    JSON.stringify(rootFunctionsTree.files) !==
      JSON.stringify(sitesFunctionsTree.files)
  ) {
    throw new Error(
      "Integrated Edge function source is not the exact ten-file root/Sites mirror",
    );
  }
  const expectedMigrationFileCount = momoVeroxaReadyV4
    ? 65
    : momoOwnerReadyV3
      ? 64
      : 63;
  const expectedMigrationTreeSha256 = momoVeroxaReadyV4
    ? MOMO_VEROXA_READY_V4_MIGRATION_TREE_SHA256
    : momoOwnerReadyV3
      ? MOMO_OWNER_READY_V3_MIGRATION_TREE_SHA256
      : MIGRATION_TREE_SHA256;
  if (
    rootMigrationTree.fileCount !== expectedMigrationFileCount ||
    sitesMigrationTree.fileCount !== expectedMigrationFileCount ||
    rootMigrationTree.sha256 !== expectedMigrationTreeSha256 ||
    sitesMigrationTree.sha256 !== expectedMigrationTreeSha256 ||
    JSON.stringify(rootMigrationTree.files) !==
      JSON.stringify(sitesMigrationTree.files) ||
    (momoVeroxaReadyV4
      ? rootMigrationTree.files.at(-5) !== AUTH_PREFLIGHT_MIGRATION ||
        rootMigrationTree.files.at(-4) !== ACTOR_RIGHTS_MIGRATION ||
        rootMigrationTree.files.at(-3) !== NONCE_LEASE_MIGRATION ||
        rootMigrationTree.files.at(-2) !== MOMO_OWNER_READY_V3_MIGRATION ||
        rootMigrationTree.files.at(-1) !== MOMO_VEROXA_READY_V4_MIGRATION
      : momoOwnerReadyV3
        ? rootMigrationTree.files.at(-4) !== AUTH_PREFLIGHT_MIGRATION ||
        rootMigrationTree.files.at(-3) !== ACTOR_RIGHTS_MIGRATION ||
        rootMigrationTree.files.at(-2) !== NONCE_LEASE_MIGRATION ||
        rootMigrationTree.files.at(-1) !== MOMO_OWNER_READY_V3_MIGRATION
      : rootMigrationTree.files.at(-3) !== AUTH_PREFLIGHT_MIGRATION ||
        rootMigrationTree.files.at(-2) !== ACTOR_RIGHTS_MIGRATION ||
        rootMigrationTree.files.at(-1) !== NONCE_LEASE_MIGRATION)
  ) {
    throw new Error(
      momoVeroxaReadyV4
        ? "Integrated migration source is not the exact mirrored 61 to 65 tail"
        : momoOwnerReadyV3
          ? "Integrated migration source is not the exact mirrored 61 to 64 tail"
        : "Integrated migration source is not the exact mirrored 61 to 63 tail",
    );
  }
  for (const migration of rootMigrationTree.files) {
    if (
      sha256File(resolve(repoRoot, "supabase/migrations", migration)) !==
      sha256File(
        resolve(
          repoRoot,
          "artifacts/veroxa-sites/supabase/migrations",
          migration,
        ),
      )
    ) {
      throw new Error(
        "Integrated root/Sites migration bytes differ: " + migration,
      );
    }
  }
  if (
    sha256("artifacts/veroxa-sites/app/momo-readiness-tracker.json") !==
    IMMUTABLE_TRACKER_SHA256
  ) {
    throw new Error(
      "Immutable subordinate v22 readiness tracker changed in the integrated candidate",
    );
  }

  const workflow = read(".github/workflows/supabase-verify.yml");
  const workflowMarkers = [
    momoVeroxaReadyV4
      ? 'canonical_migration_count="$((candidate_migration_count - 5))"'
      : momoOwnerReadyV3
        ? 'canonical_migration_count="$((candidate_migration_count - 4))"'
      : 'canonical_migration_count="$((candidate_migration_count - 3))"',
    "ci-integrated-production-shaped-acceptance-identity",
    "ci_integrated_dirty_auth_fixture_not_3_3",
    "ci_integrated_dirty_auth_preflight_not_fail_closed",
    "ci_integrated_dirty_auth_predicates_not_false",
    "ci_integrated_dirty_auth_claim_not_rejected",
    "cross_actor_alias_mismatch_count",
    ...(momoVeroxaReadyV4
      ? [
          'veroxa_ready_migration="20260824190000_momo_veroxa_ready_preparation_v4.sql"',
          "ci_momo_veroxa_ready_v4_rpc_grants_invalid",
        ]
      : momoOwnerReadyV3
      ? [
          'owner_ready_migration="20260824120000_momo_owner_truth_and_ready_workflow_v3.sql"',
          "ci_momo_owner_ready_v3_rpc_grants_invalid",
        ]
      : []),
  ];
  for (const marker of workflowMarkers) {
    if (!workflow.includes(marker)) {
      throw new Error(
        "Integrated Supabase workflow proof is missing marker: " + marker,
      );
    }
  }
  for (const doc of [
    "artifacts/veroxa/docs/CURRENT_STATE.json",
    "artifacts/veroxa/docs/CURRENT_MILESTONE.md",
    "artifacts/veroxa/docs/CURRENT_BUILD_STATUS.md",
  ]) {
    const source = read(doc);
    if (/^(?:<{7}|={7}|>{7})(?: .*)?$/mu.test(source)) {
      throw new Error(doc + " contains an unresolved conflict marker");
    }
    if (
      !momoOwnerReadyV3 &&
      !momoVeroxaReadyV4 &&
      doc !== "artifacts/veroxa/docs/CURRENT_STATE.json" &&
      source.toLowerCase().includes("copilot")
    ) {
      throw new Error(
        doc +
          " must not route final review through unavailable Copilot credits",
      );
    }
  }
  if (momoVeroxaReadyV4) {
    const candidate = JSON.parse(
      read(
        "artifacts/veroxa/docs/MOMO_VEROXA_READY_PREPARATION_V4_RELEASE_CANDIDATE_20260824.json",
      ),
    ) as Record<string, any>;
    const current = JSON.parse(
      read("artifacts/veroxa/docs/CURRENT_STATE.json"),
    ) as Record<string, any>;
    const migration = read(
      "supabase/migrations/20260824190000_momo_veroxa_ready_preparation_v4.sql",
    );
    const operatingCenter = read(
      "artifacts/veroxa-sites/app/momo-operating-center.tsx",
    );
    if (
      candidate.branch !== MOMO_VEROXA_READY_V4_HEAD_REF ||
      candidate.observedCanonicalMain !== MOMO_VEROXA_READY_V4_BASE_COMMIT ||
      candidate.scope?.restaurantConfirmsCompleteCurrentTruth !== true ||
      candidate.scope?.teamCanApproveRestaurantTruth !== false ||
      candidate.scope?.enhancedPngRequiredBeforeReady !== true ||
      candidate.scope?.typedRejectionCreatesImmutableRevision !== true ||
      candidate.scope?.externalWriteAllowed !== false ||
      candidate.exactSourceBinding?.changedPathCount !==
        MOMO_VEROXA_READY_V4_REQUIRED_PATHS.length ||
      candidate.exactSourceBinding?.changedPathListSha256 !==
        MOMO_VEROXA_READY_V4_PATH_LIST_SHA256 ||
      candidate.exactSourceBinding?.sitesFileCount !== 263 ||
      candidate.exactSourceBinding?.sitesTreeSha256 !==
        MOMO_VEROXA_READY_V4_SITES_TREE_SHA256 ||
      candidate.exactSourceBinding?.migrationFileCount !== 65 ||
      candidate.exactSourceBinding?.migrationTreeSha256 !==
        MOMO_VEROXA_READY_V4_MIGRATION_TREE_SHA256 ||
      candidate.exactSourceBinding?.edgeFunctionTreeSha256 !==
        MOMO_VEROXA_READY_V4_EDGE_FUNCTION_TREE_SHA256 ||
      candidate.candidateDeployment?.expectedMigrationCountAfterApply !== 65 ||
      candidate.candidateDeployment?.productionMutationCompleted !== false ||
      current.momoVeroxaReadyPreparationV4Candidate?.externalActionAuthorized !==
        false ||
      current.momoVeroxaReadyPreparationV4Candidate?.exactSourceBinding
        ?.changedPathListSha256 !== MOMO_VEROXA_READY_V4_PATH_LIST_SHA256 ||
      !migration.includes("pg_advisory_xact_lock") ||
      migration.includes(
        "lock table public.veroxa_restaurant_truth_fields\n    in share row exclusive mode",
      ) ||
      !migration.includes("veroxa_decide_momo_ready_package_v4") ||
      !migration.includes("momo_ready_revision_requests_v4") ||
      !operatingCenter.includes("byte-verified enhanced PNG") ||
      !operatingCenter.includes("Required rejection reason for Veroxa")
    ) {
      throw new Error(
        "Momo/Veroxa Ready v4 source, authority record, or safety boundary drifted",
      );
    }
  } else if (momoOwnerReadyV3) {
    const candidate = JSON.parse(
      read(
        "artifacts/veroxa/docs/MOMO_OWNER_READY_WORKFLOW_V3_RELEASE_CANDIDATE_20260824.json",
      ),
    ) as Record<string, any>;
    const current = JSON.parse(
      read("artifacts/veroxa/docs/CURRENT_STATE.json"),
    ) as Record<string, any>;
    const migration = read(
      "supabase/migrations/20260824120000_momo_owner_truth_and_ready_workflow_v3.sql",
    );
    const operatingCenter = read(
      "artifacts/veroxa-sites/app/momo-operating-center.tsx",
    );
    if (
      candidate.branch !== MOMO_OWNER_READY_V3_HEAD_REF ||
      candidate.observedCanonicalMain !==
        MOMO_OWNER_READY_V3_CANONICAL_MAIN_COMMIT ||
      candidate.localEquivalentBase !== MOMO_OWNER_READY_V3_LOCAL_BASE_COMMIT ||
      candidate.review?.copilotUsed !== false ||
      candidate.review?.copilotRequired !== false ||
      candidate.scope?.restaurantConfirmsCompleteCurrentTruth !== true ||
      candidate.scope?.teamCanApproveRestaurantTruth !== false ||
      candidate.scope?.unboundImageEnhancementClaimAllowed !== false ||
      candidate.scope?.externalWriteAllowed !== false ||
      candidate.exactSourceBinding?.changedPathCount !==
        MOMO_OWNER_READY_V3_REQUIRED_PATHS.length ||
      candidate.exactSourceBinding?.changedPathListSha256 !==
        MOMO_OWNER_READY_V3_PATH_LIST_SHA256 ||
      candidate.exactSourceBinding?.sitesFileCount !== 260 ||
      candidate.exactSourceBinding?.sitesTreeSha256 !==
        MOMO_OWNER_READY_V3_SITES_TREE_SHA256 ||
      candidate.exactSourceBinding?.migrationFileCount !== 64 ||
      candidate.exactSourceBinding?.migrationTreeSha256 !==
        MOMO_OWNER_READY_V3_MIGRATION_TREE_SHA256 ||
      candidate.candidateDeployment?.expectedMigrationCountAfterApply !== 64 ||
      candidate.candidateDeployment?.productionMutationCompleted !== false ||
      current.momoOwnerReadyWorkflowV3Candidate?.copilotUsed !== false ||
      current.momoOwnerReadyWorkflowV3Candidate?.externalActionAuthorized !==
        false ||
      current.momoOwnerReadyWorkflowV3Candidate?.exactSourceBinding
        ?.changedPathListSha256 !== MOMO_OWNER_READY_V3_PATH_LIST_SHA256 ||
      current.momoOwnerReadyWorkflowV3Candidate?.exactSourceBinding
        ?.sitesTreeSha256 !== MOMO_OWNER_READY_V3_SITES_TREE_SHA256 ||
      current.momoOwnerReadyWorkflowV3Candidate?.exactSourceBinding
        ?.migrationTreeSha256 !== MOMO_OWNER_READY_V3_MIGRATION_TREE_SHA256 ||
      !migration.includes(
        "lock table public.veroxa_restaurant_truth_fields\n    in share row exclusive mode",
      ) ||
      !migration.includes("active_real_owner_client_required") ||
      !migration.includes("approved_for_scheduling") ||
      !migration.includes("momo_ready_rejection_reason_required_v3") ||
      !operatingCenter.includes("Confirm all restaurant details") ||
      !operatingCenter.includes("Approve for scheduled posting") ||
      !operatingCenter.includes("Required rejection reason for Veroxa")
    ) {
      throw new Error(
        "Momo owner/Ready v3 source, authority record, or safety boundary drifted",
      );
    }
  }
}

export function assertIntegratedReleaseAttestableCheckout(
  githubSha: string,
): void {
  assertIntegratedReleaseCandidate();
  const checkoutSha = gitOutput(["rev-parse", "HEAD"]).toLowerCase();
  if (
    checkoutSha === INTEGRATED_RELEASE_BASE_COMMIT ||
    checkoutSha === MOMO_OWNER_READY_V3_LOCAL_BASE_COMMIT ||
    githubSha !== checkoutSha
  ) {
    throw new Error(
      "Integrated release attestation requires GITHUB_SHA to equal the exact committed candidate checkout",
    );
  }
  if (
    gitOutput(["status", "--porcelain=v1", "--untracked-files=all"]).length > 0
  ) {
    throw new Error(
      "Integrated release attestation refuses an uncommitted or untracked checkout",
    );
  }
}

export function integratedReleaseCandidateBinding(): {
  route: IntegratedReleaseCandidateRoute;
  diffBaseCommit: string;
  parentCommits: string[];
  testedCheckoutCommit: string;
  testedCheckoutGitTreeObjectId: string;
  reviewHeadCommit: string;
  reviewHeadParentCommits: string[];
  reviewHeadGitTreeObjectId: string;
  changedPathCount: number;
  changedPathListSha256: string;
  exactAllowlist: string[];
} {
  const context = candidateContext();
  if (!context) {
    throw new Error("Integrated release candidate binding is unavailable");
  }
  return {
    route: context.route,
    diffBaseCommit: context.diffBaseCommit,
    parentCommits: [...context.parentCommits],
    testedCheckoutCommit: context.head,
    testedCheckoutGitTreeObjectId: gitOutput([
      "rev-parse",
      `${context.head}^{tree}`,
    ]),
    reviewHeadCommit: context.reviewHeadCommit,
    reviewHeadParentCommits: [...context.reviewHeadParentCommits],
    reviewHeadGitTreeObjectId: gitOutput([
      "rev-parse",
      `${context.reviewHeadCommit}^{tree}`,
    ]),
    changedPathCount: context.changed.length,
    changedPathListSha256: sha256PathList(context.changed),
    exactAllowlist: [...context.requiredPaths],
  };
}

export const integratedReleaseBaseCommit = INTEGRATED_RELEASE_BASE_COMMIT;
export const integratedReleaseMirrorCommit = INTEGRATED_RELEASE_MIRROR_COMMIT;
export const integratedReleaseAllowedPaths = LOCAL_INTEGRATION_REQUIRED_PATHS;
export const integratedReleaseConnectorProjectionBaseCommit =
  CONNECTOR_PROJECTION_BASE_COMMIT;
export const integratedReleaseConnectorProjectionAllowedPaths =
  CONNECTOR_PROJECTION_REQUIRED_PATHS;
export const integratedReleaseConnectorProjectionPathListSha256 =
  CONNECTOR_PROJECTION_PATH_LIST_SHA256;
export const integratedReleaseConnectorProjectionReviewHeadCommit =
  CONNECTOR_PROJECTION_REVIEW_HEAD_COMMIT;
export const integratedReleaseConnectorProjectionMergeCommit =
  CONNECTOR_PROJECTION_MERGE_COMMIT;
export const integratedReleasePostMergeGuardFixAllowedPaths =
  POST_MERGE_GUARD_FIX_REQUIRED_PATHS;
export const integratedReleasePostMergeGuardFixPathListSha256 =
  POST_MERGE_GUARD_FIX_PATH_LIST_SHA256;
export const integratedReleaseMomoOwnerReadyV3AllowedPaths =
  MOMO_OWNER_READY_V3_REQUIRED_PATHS;
export const integratedReleaseMomoOwnerReadyV3PathListSha256 =
  MOMO_OWNER_READY_V3_PATH_LIST_SHA256;
export const integratedReleaseMomoOwnerReadyV3LocalBaseCommit =
  MOMO_OWNER_READY_V3_LOCAL_BASE_COMMIT;
export const integratedReleaseMomoOwnerReadyV3CanonicalMainCommit =
  MOMO_OWNER_READY_V3_CANONICAL_MAIN_COMMIT;
export const integratedReleaseMomoOwnerReadyV3HeadRef =
  MOMO_OWNER_READY_V3_HEAD_REF;
export const integratedReleaseMomoVeroxaReadyV4AllowedPaths =
  MOMO_VEROXA_READY_V4_REQUIRED_PATHS;
export const integratedReleaseMomoVeroxaReadyV4PathListSha256 =
  MOMO_VEROXA_READY_V4_PATH_LIST_SHA256;
export const integratedReleaseMomoVeroxaReadyV4BaseCommit =
  MOMO_VEROXA_READY_V4_BASE_COMMIT;
export const integratedReleaseMomoVeroxaReadyV4HeadRef =
  MOMO_VEROXA_READY_V4_HEAD_REF;
export const integratedReleaseAuthPreflightMigration = AUTH_PREFLIGHT_MIGRATION;
export const integratedReleaseActorRightsMigration = ACTOR_RIGHTS_MIGRATION;
export const integratedReleaseNonceLeaseMigration = NONCE_LEASE_MIGRATION;
export const integratedReleaseMomoOwnerReadyV3Migration =
  MOMO_OWNER_READY_V3_MIGRATION;
export const integratedReleaseMomoVeroxaReadyV4Migration =
  MOMO_VEROXA_READY_V4_MIGRATION;
export const integratedReleaseSitesTreeSha256 = SITES_TREE_SHA256;
export const integratedReleaseMomoOwnerReadyV3SitesTreeSha256 =
  MOMO_OWNER_READY_V3_SITES_TREE_SHA256;
export const integratedReleaseMomoVeroxaReadyV4SitesTreeSha256 =
  MOMO_VEROXA_READY_V4_SITES_TREE_SHA256;
export const integratedReleaseMigrationTreeSha256 = MIGRATION_TREE_SHA256;
export const integratedReleaseMomoOwnerReadyV3MigrationTreeSha256 =
  MOMO_OWNER_READY_V3_MIGRATION_TREE_SHA256;
export const integratedReleaseMomoVeroxaReadyV4MigrationTreeSha256 =
  MOMO_VEROXA_READY_V4_MIGRATION_TREE_SHA256;
export const integratedReleaseEdgeFunctionTreeSha256 =
  EDGE_FUNCTION_TREE_SHA256;
export const integratedReleaseMomoVeroxaReadyV4EdgeFunctionTreeSha256 =
  MOMO_VEROXA_READY_V4_EDGE_FUNCTION_TREE_SHA256;
export const integratedReleaseImmutableTrackerSha256 = IMMUTABLE_TRACKER_SHA256;
