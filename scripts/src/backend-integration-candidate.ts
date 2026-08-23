import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const BACKEND_INTEGRATION_BASE_COMMIT =
  "7406dff8791a99e601538caf8444e8ef78a1c9e2";

const AUTH_PREFLIGHT_MIGRATION =
  "20260823065000_acceptance_auth_session_preflight_v1.sql";
const ACTOR_RIGHTS_MIGRATION =
  "20260823090000_acceptance_actor_rights_binding_v1.sql";

const BACKEND_INTEGRATION_REQUIRED_PATHS = [
  ".github/workflows/supabase-verify.yml",
  "artifacts/veroxa-sites/app/api/internal/veroxa/acceptance-auth-proof/route.ts",
  `artifacts/veroxa-sites/supabase/migrations/${AUTH_PREFLIGHT_MIGRATION}`,
  `artifacts/veroxa-sites/supabase/migrations/${ACTOR_RIGHTS_MIGRATION}`,
  "artifacts/veroxa-sites/supabase/tests/veroxa_preintervention_acceptance_v1.sql",
  "artifacts/veroxa-sites/tests/veroxa-acceptance-actor-rights-binding.test.mjs",
  "artifacts/veroxa-sites/tests/veroxa-acceptance-auth-session-preflight.test.mjs",
  "scripts/src/backend-actor-rights-binding-forward-candidate.ts",
  "scripts/src/backend-integration-candidate.ts",
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-deployment-manifest.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/generate-backend-actor-rights-binding-attestation.ts",
  "scripts/src/generate-backend-integration-attestation.ts",
  "scripts/src/generate-deployment-attestation-dispatch.ts",
  "scripts/src/generate-ver46-deployment-attestation.ts",
  "scripts/src/ver46-forward-candidate.ts",
  `supabase/migrations/${AUTH_PREFLIGHT_MIGRATION}`,
  `supabase/migrations/${ACTOR_RIGHTS_MIGRATION}`,
  "supabase/tests/acceptance_auth_session_preflight_v1.sql",
  "supabase/tests/veroxa_preintervention_acceptance_v1.sql",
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
  if (!isAncestor(BACKEND_INTEGRATION_BASE_COMMIT, head)) return null;

  const committedChanged =
    head === BACKEND_INTEGRATION_BASE_COMMIT
      ? []
      : gitPathList([
          "diff",
          "--find-renames",
          "--name-only",
          "--diff-filter=ACM",
          `${BACKEND_INTEGRATION_BASE_COMMIT}...${head}`,
          "--",
        ]);
  const committedForbidden =
    head === BACKEND_INTEGRATION_BASE_COMMIT
      ? []
      : gitPathList([
          "diff",
          "--find-renames",
          "--name-only",
          "--diff-filter=DRTUXB",
          `${BACKEND_INTEGRATION_BASE_COMMIT}...${head}`,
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

export function isBackendIntegrationCandidate(): boolean {
  try {
    const context = candidateContext();
    return (
      context !== null &&
      BACKEND_INTEGRATION_REQUIRED_PATHS.every((path) =>
        context.changed.includes(path),
      )
    );
  } catch {
    return false;
  }
}

export function assertBackendIntegrationCandidate(): void {
  const context = candidateContext();
  if (!context) {
    throw new Error(
      "Backend integration is not rooted at the exact authority-plus-portal commit",
    );
  }
  const allowed = new Set<string>(BACKEND_INTEGRATION_REQUIRED_PATHS);
  const outOfScope = context.changed.filter((path) => !allowed.has(path));
  const missing = BACKEND_INTEGRATION_REQUIRED_PATHS.filter(
    (path) => !context.changed.includes(path),
  );
  if (context.forbidden.length > 0) {
    throw new Error(
      `Backend integration contains forbidden delete/rename/type changes: ${context.forbidden.join(",")}`,
    );
  }
  if (outOfScope.length > 0) {
    throw new Error(
      `Backend integration escaped its exact allowlist: ${outOfScope.join(",")}`,
    );
  }
  if (missing.length > 0) {
    throw new Error(
      `Backend integration is missing required paths: ${missing.join(",")}`,
    );
  }

  for (const [rootPath, sitesPath, label] of [
    [
      `supabase/migrations/${AUTH_PREFLIGHT_MIGRATION}`,
      `artifacts/veroxa-sites/supabase/migrations/${AUTH_PREFLIGHT_MIGRATION}`,
      "Auth preflight migration",
    ],
    [
      `supabase/migrations/${ACTOR_RIGHTS_MIGRATION}`,
      `artifacts/veroxa-sites/supabase/migrations/${ACTOR_RIGHTS_MIGRATION}`,
      "actor/rights migration",
    ],
    [
      "supabase/tests/veroxa_preintervention_acceptance_v1.sql",
      "artifacts/veroxa-sites/supabase/tests/veroxa_preintervention_acceptance_v1.sql",
      "acceptance pgTAP",
    ],
  ] as const) {
    if (sha256(rootPath) !== sha256(sitesPath)) {
      throw new Error(`Backend integration root/Sites ${label} bytes differ`);
    }
  }
}

export function assertBackendIntegrationAttestableCheckout(
  githubSha: string,
): void {
  assertBackendIntegrationCandidate();
  const checkoutSha = gitOutput(["rev-parse", "HEAD"]).toLowerCase();
  if (
    checkoutSha === BACKEND_INTEGRATION_BASE_COMMIT ||
    githubSha !== checkoutSha
  ) {
    throw new Error(
      "Backend integration attestation requires GITHUB_SHA to equal the exact committed candidate checkout",
    );
  }
  if (
    gitOutput(["status", "--porcelain=v1", "--untracked-files=all"]).length > 0
  ) {
    throw new Error(
      "Backend integration attestation refuses an uncommitted or untracked checkout",
    );
  }
}

export const backendIntegrationBaseCommit = BACKEND_INTEGRATION_BASE_COMMIT;
export const backendIntegrationAllowedPaths =
  BACKEND_INTEGRATION_REQUIRED_PATHS;
export const backendIntegrationAuthPreflightMigration =
  AUTH_PREFLIGHT_MIGRATION;
export const backendIntegrationActorRightsMigration = ACTOR_RIGHTS_MIGRATION;
