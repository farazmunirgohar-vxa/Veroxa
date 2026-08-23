import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const NONCE_INTEGRATION_BASE_COMMIT =
  "91258889eab88e141119b01ac2d71f9660ba015c";

const AUTH_PREFLIGHT_MIGRATION =
  "20260823065000_acceptance_auth_session_preflight_v1.sql";
const ACTOR_RIGHTS_MIGRATION =
  "20260823090000_acceptance_actor_rights_binding_v1.sql";
const NONCE_LEASE_MIGRATION =
  "20260823110000_acceptance_auth_proof_nonce_lease_v1.sql";
const NONCE_LEASE_PGTAP = "acceptance_auth_proof_nonce_lease_v1.sql";

const NONCE_INTEGRATION_REQUIRED_PATHS = [
  ".github/workflows/supabase-verify.yml",
  "artifacts/veroxa-sites/app/api/internal/veroxa/acceptance-auth-proof/core.ts",
  "artifacts/veroxa-sites/app/api/internal/veroxa/acceptance-auth-proof/route.ts",
  `artifacts/veroxa-sites/supabase/migrations/${NONCE_LEASE_MIGRATION}`,
  `artifacts/veroxa-sites/supabase/tests/${NONCE_LEASE_PGTAP}`,
  "artifacts/veroxa-sites/tests/veroxa-acceptance-actor-rights-binding.test.mjs",
  "artifacts/veroxa-sites/tests/veroxa-acceptance-auth-nonce-lease.test.mjs",
  "artifacts/veroxa-sites/tests/veroxa-acceptance-auth-proof.test.mjs",
  "artifacts/veroxa-sites/tests/veroxa-acceptance-auth-session-preflight.test.mjs",
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-deployment-manifest.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/generate-deployment-attestation-dispatch.ts",
  "scripts/src/generate-nonce-integration-attestation.ts",
  "scripts/src/generate-ver46-nonce-lease-attestation.ts",
  "scripts/src/nonce-integration-candidate.ts",
  "scripts/src/ver46-nonce-lease-forward-candidate.ts",
  `supabase/migrations/${NONCE_LEASE_MIGRATION}`,
  `supabase/tests/${NONCE_LEASE_PGTAP}`,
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

function isAncestor(ancestor: string, descendant: string): boolean {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", ancestor, descendant], {
      cwd: REPO_ROOT,
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
}

type CandidateContext = {
  changed: string[];
  forbidden: string[];
};

function worktreePaths(diffFilter: string): string[] {
  const tracked = gitPathList([
    "diff",
    "--name-only",
    `--diff-filter=${diffFilter}`,
    "HEAD",
    "--",
  ]);
  if (diffFilter !== "ACM") return tracked;
  const untracked = gitPathList(["ls-files", "--others", "--exclude-standard"]);
  return [...new Set([...tracked, ...untracked])].sort();
}

function candidateContext(): CandidateContext | null {
  const head = gitOutput(["rev-parse", "HEAD"]);
  if (!isAncestor(NONCE_INTEGRATION_BASE_COMMIT, head)) return null;

  const committedChanged =
    head === NONCE_INTEGRATION_BASE_COMMIT
      ? []
      : gitPathList([
          "diff",
          "--find-renames",
          "--name-only",
          "--diff-filter=ACM",
          `${NONCE_INTEGRATION_BASE_COMMIT}...${head}`,
          "--",
        ]);
  const committedForbidden =
    head === NONCE_INTEGRATION_BASE_COMMIT
      ? []
      : gitPathList([
          "diff",
          "--find-renames",
          "--name-only",
          "--diff-filter=DRTUXB",
          `${NONCE_INTEGRATION_BASE_COMMIT}...${head}`,
          "--",
        ]);
  const changed = [
    ...new Set([...committedChanged, ...worktreePaths("ACM")]),
  ].sort();
  if (changed.length === 0) return null;
  return {
    changed,
    forbidden: [
      ...new Set([...committedForbidden, ...worktreePaths("DRTUXB")]),
    ].sort(),
  };
}

function sha256(relativePath: string): string {
  return createHash("sha256")
    .update(readFileSync(resolve(REPO_ROOT, relativePath)))
    .digest("hex");
}

function read(relativePath: string): string {
  return readFileSync(resolve(REPO_ROOT, relativePath), "utf8");
}

export function isNonceIntegrationCandidate(): boolean {
  try {
    const context = candidateContext();
    return (
      context !== null &&
      NONCE_INTEGRATION_REQUIRED_PATHS.every((path) =>
        context.changed.includes(path),
      )
    );
  } catch {
    return false;
  }
}

export function assertNonceIntegrationCandidate(): void {
  const context = candidateContext();
  if (!context) {
    throw new Error(
      "Nonce integration is not rooted at the exact backend integration commit",
    );
  }
  const allowed = new Set<string>(NONCE_INTEGRATION_REQUIRED_PATHS);
  const outOfScope = context.changed.filter((path) => !allowed.has(path));
  const missing = NONCE_INTEGRATION_REQUIRED_PATHS.filter(
    (path) => !context.changed.includes(path),
  );
  if (context.forbidden.length > 0) {
    throw new Error(
      `Nonce integration contains forbidden delete/rename/type changes: ${context.forbidden.join(",")}`,
    );
  }
  if (outOfScope.length > 0) {
    throw new Error(
      `Nonce integration escaped its exact allowlist: ${outOfScope.join(",")}`,
    );
  }
  if (missing.length > 0) {
    throw new Error(
      `Nonce integration is missing required paths: ${missing.join(",")}`,
    );
  }

  for (const [rootPath, sitesPath, label] of [
    [
      `supabase/migrations/${NONCE_LEASE_MIGRATION}`,
      `artifacts/veroxa-sites/supabase/migrations/${NONCE_LEASE_MIGRATION}`,
      "nonce lease migration",
    ],
    [
      `supabase/tests/${NONCE_LEASE_PGTAP}`,
      `artifacts/veroxa-sites/supabase/tests/${NONCE_LEASE_PGTAP}`,
      "nonce lease pgTAP",
    ],
  ] as const) {
    if (sha256(rootPath) !== sha256(sitesPath)) {
      throw new Error(`Nonce integration root/Sites ${label} bytes differ`);
    }
  }

  const workflow = read(".github/workflows/supabase-verify.yml");
  const actorRightsTest = read(
    "artifacts/veroxa-sites/tests/veroxa-acceptance-actor-rights-binding.test.mjs",
  );
  for (const marker of [
    'test "$(printf \'%s\\n\' "$expected_versions" | tail -n 1)" = "$nonce_lease_version"',
    'test "$(printf \'%s\\n\' "$expected_versions" | tail -n 2 | head -n 1)" \\\n            = "$rights_binding_version"',
  ]) {
    if (!workflow.includes(marker)) {
      throw new Error(
        "Nonce integration must prove nonce tail-1 and actor/rights tail-2",
      );
    }
  }
  for (const marker of [
    'canonical_migration_count="$((candidate_migration_count - 3))"',
    "ci-integrated-production-shaped-acceptance-identity",
    "ci_integrated_dirty_auth_fixture_not_3_3",
    "ci_integrated_dirty_auth_preflight_not_fail_closed",
    "ci_integrated_dirty_auth_predicates_not_false",
    "ci_integrated_dirty_auth_claim_not_rejected",
    "cross_actor_alias_mismatch_count",
  ]) {
    if (!workflow.includes(marker)) {
      throw new Error(
        "Nonce integration Supabase proof is missing marker: " + marker,
      );
    }
  }
  for (const marker of [
    "tail -n 2 | head -n 1",
    'tail -n 1)" = "$nonce_lease_version"',
  ]) {
    if (!actorRightsTest.includes(marker)) {
      throw new Error(
        "Actor/rights source test must track its tail-2 position and nonce tail-1",
      );
    }
  }

  const current = JSON.parse(
    read("artifacts/veroxa/docs/CURRENT_STATE.json"),
  ) as Record<string, any>;
  if (
    current.production?.sites?.version !== 68 ||
    current.production?.edge?.contentLifecycleVersion !== 15 ||
    current.production?.edge?.contentLifecycleV15ProofInvocationCount !== 1 ||
    current.production?.supabase?.migrationCount !== 60 ||
    current.production?.edge?.repairCandidateDeployed !== false ||
    current.acceptanceBlocker?.proofState !== "consumed_safe_failure" ||
    current.activeCandidate?.freshProofAuthorizationAvailable !== false ||
    current.productBoundary
      ?.runtimeOrPlatformMutationPerformedAfterConsumedProof !== false ||
    current.productBoundary?.secondAuthenticationProofPerformed !== false
  ) {
    throw new Error(
      "Nonce integration changed frozen v68/v15/production-60 or consumed-proof truth",
    );
  }
}

export function assertNonceIntegrationAttestableCheckout(
  githubSha: string,
): void {
  assertNonceIntegrationCandidate();
  const checkoutSha = gitOutput(["rev-parse", "HEAD"]).toLowerCase();
  if (
    checkoutSha === NONCE_INTEGRATION_BASE_COMMIT ||
    githubSha !== checkoutSha
  ) {
    throw new Error(
      "Nonce integration attestation requires GITHUB_SHA to equal the exact committed candidate checkout",
    );
  }
  if (
    gitOutput(["status", "--porcelain=v1", "--untracked-files=all"]).length > 0
  ) {
    throw new Error(
      "Nonce integration attestation refuses an uncommitted or untracked checkout",
    );
  }
}

export const nonceIntegrationBaseCommit = NONCE_INTEGRATION_BASE_COMMIT;
export const nonceIntegrationAllowedPaths = NONCE_INTEGRATION_REQUIRED_PATHS;
export const nonceIntegrationAuthPreflightMigration = AUTH_PREFLIGHT_MIGRATION;
export const nonceIntegrationActorRightsMigration = ACTOR_RIGHTS_MIGRATION;
export const nonceIntegrationMigration = NONCE_LEASE_MIGRATION;
