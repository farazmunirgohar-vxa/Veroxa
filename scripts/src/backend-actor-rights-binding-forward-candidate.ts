import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const BASE_COMMIT = "50d985322461949d13637f7796a2d8b372274f61";
const AUTH_PREFLIGHT_MIGRATION =
  "20260823065000_acceptance_auth_session_preflight_v1.sql";
const RIGHTS_BINDING_MIGRATION =
  "20260823090000_acceptance_actor_rights_binding_v1.sql";

const REQUIRED_PATHS = [
  ".github/workflows/supabase-verify.yml",
  `artifacts/veroxa-sites/supabase/migrations/${RIGHTS_BINDING_MIGRATION}`,
  "artifacts/veroxa-sites/supabase/tests/veroxa_preintervention_acceptance_v1.sql",
  "artifacts/veroxa-sites/tests/veroxa-acceptance-actor-rights-binding.test.mjs",
  "scripts/src/backend-actor-rights-binding-forward-candidate.ts",
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-deployment-manifest.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/generate-backend-actor-rights-binding-attestation.ts",
  "scripts/src/generate-deployment-attestation-dispatch.ts",
  `supabase/migrations/${RIGHTS_BINDING_MIGRATION}`,
  "supabase/tests/veroxa_preintervention_acceptance_v1.sql",
] as const;

function gitOutput(args: string[]): string {
  return execFileSync("git", args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  }).trim();
}

function gitNullList(args: string[]): string[] {
  const output = execFileSync("git", args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  return output.split("\0").filter(Boolean);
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

function candidatePaths(filter: string): string[] {
  const head = gitOutput(["rev-parse", "HEAD"]);
  const paths = new Set<string>();
  for (const path of gitNullList([
    "diff",
    "--find-renames",
    "--name-only",
    `--diff-filter=${filter}`,
    "-z",
    `${BASE_COMMIT}...${head}`,
    "--",
  ]))
    paths.add(path);
  for (const path of gitNullList([
    "diff",
    "--find-renames",
    "--name-only",
    `--diff-filter=${filter}`,
    "-z",
    "HEAD",
    "--",
  ]))
    paths.add(path);
  if (filter.includes("A")) {
    for (const path of gitNullList([
      "ls-files",
      "--others",
      "--exclude-standard",
      "-z",
      "--",
    ]))
      paths.add(path);
  }
  return [...paths].sort();
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export function isBackendActorRightsBindingForwardCandidate(): boolean {
  try {
    const head = gitOutput(["rev-parse", "HEAD"]);
    if (!isAncestor(BASE_COMMIT, head)) return false;
    const changed = candidatePaths("ACM");
    return REQUIRED_PATHS.every((path) => changed.includes(path));
  } catch {
    return false;
  }
}

export function assertBackendActorRightsBindingForwardCandidate(): void {
  const head = gitOutput(["rev-parse", "HEAD"]);
  if (!isAncestor(BASE_COMMIT, head)) {
    throw new Error(
      "Backend actor/rights packet is not rooted at the exact PR #209 head",
    );
  }
  const changed = candidatePaths("ACM");
  const forbidden = candidatePaths("DRTUXB");
  const allowed = new Set<string>(REQUIRED_PATHS);
  const outOfScope = changed.filter((path) => !allowed.has(path));
  const missing = REQUIRED_PATHS.filter((path) => !changed.includes(path));
  if (forbidden.length > 0) {
    throw new Error(
      `Backend actor/rights packet contains forbidden delete/rename/type changes: ${forbidden.join(",")}`,
    );
  }
  if (outOfScope.length > 0) {
    throw new Error(
      `Backend actor/rights packet escaped its exact allowlist: ${outOfScope.join(",")}`,
    );
  }
  if (missing.length > 0) {
    throw new Error(
      `Backend actor/rights packet is missing required paths: ${missing.join(",")}`,
    );
  }
  const rootMigration = resolve(
    REPO_ROOT,
    "supabase/migrations",
    RIGHTS_BINDING_MIGRATION,
  );
  const sitesMigration = resolve(
    REPO_ROOT,
    "artifacts/veroxa-sites/supabase/migrations",
    RIGHTS_BINDING_MIGRATION,
  );
  if (sha256(rootMigration) !== sha256(sitesMigration)) {
    throw new Error(
      "Backend actor/rights root and Sites migration bytes differ",
    );
  }
  const rootAcceptancePgTap = resolve(
    REPO_ROOT,
    "supabase/tests/veroxa_preintervention_acceptance_v1.sql",
  );
  const sitesAcceptancePgTap = resolve(
    REPO_ROOT,
    "artifacts/veroxa-sites/supabase/tests/veroxa_preintervention_acceptance_v1.sql",
  );
  if (sha256(rootAcceptancePgTap) !== sha256(sitesAcceptancePgTap)) {
    throw new Error(
      "Backend actor/rights root and Sites acceptance pgTAP bytes differ",
    );
  }
}

export function assertBackendActorRightsBindingAttestableCheckout(
  githubSha: string,
): void {
  assertBackendActorRightsBindingForwardCandidate();
  const checkoutSha = gitOutput(["rev-parse", "HEAD"]).toLowerCase();
  if (checkoutSha === BASE_COMMIT || githubSha !== checkoutSha) {
    throw new Error(
      "Backend actor/rights attestation requires GITHUB_SHA to equal the exact committed candidate checkout",
    );
  }
  const worktreeStatus = gitOutput([
    "status",
    "--porcelain=v1",
    "--untracked-files=all",
  ]);
  if (worktreeStatus.length > 0) {
    throw new Error(
      "Backend actor/rights attestation refuses an uncommitted or untracked checkout",
    );
  }
}

export const backendActorRightsBindingBaseCommit = BASE_COMMIT;
export const backendActorRightsBindingAllowedPaths = REQUIRED_PATHS;
export const backendActorRightsBindingAuthPreflightMigration =
  AUTH_PREFLIGHT_MIGRATION;
export const backendActorRightsBindingMigration = RIGHTS_BINDING_MIGRATION;
