import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const BASE_COMMIT = "a4e99222afe8ddc78d7536922fa445f2539c1be4";
const AUTH_PREFLIGHT_MIGRATION =
  "20260823065000_acceptance_auth_session_preflight_v1.sql";
const ACTOR_RIGHTS_MIGRATION =
  "20260823090000_acceptance_actor_rights_binding_v1.sql";
const NONCE_LEASE_MIGRATION =
  "20260823110000_acceptance_auth_proof_nonce_lease_v1.sql";
const NONCE_LEASE_PGTAP = "acceptance_auth_proof_nonce_lease_v1.sql";

const REQUIRED_PATHS = [
  ".github/workflows/supabase-verify.yml",
  "artifacts/veroxa-sites/app/api/internal/veroxa/acceptance-auth-proof/core.ts",
  "artifacts/veroxa-sites/app/api/internal/veroxa/acceptance-auth-proof/route.ts",
  `artifacts/veroxa-sites/supabase/migrations/${NONCE_LEASE_MIGRATION}`,
  `artifacts/veroxa-sites/supabase/tests/${NONCE_LEASE_PGTAP}`,
  "artifacts/veroxa-sites/tests/veroxa-acceptance-auth-nonce-lease.test.mjs",
  "artifacts/veroxa-sites/tests/veroxa-acceptance-auth-proof.test.mjs",
  "artifacts/veroxa-sites/tests/veroxa-acceptance-auth-session-preflight.test.mjs",
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-deployment-manifest.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/generate-deployment-attestation-dispatch.ts",
  "scripts/src/generate-ver46-nonce-lease-attestation.ts",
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

export function isVer46NonceLeaseForwardCandidate(): boolean {
  try {
    const head = gitOutput(["rev-parse", "HEAD"]);
    if (!isAncestor(BASE_COMMIT, head)) return false;
    const changed = candidatePaths("ACM");
    return REQUIRED_PATHS.every((path) => changed.includes(path));
  } catch {
    return false;
  }
}

export function assertVer46NonceLeaseForwardCandidate(): void {
  const head = gitOutput(["rev-parse", "HEAD"]);
  if (!isAncestor(BASE_COMMIT, head)) {
    throw new Error(
      "VER-46 nonce lease packet is not rooted at exact corrected actor/rights commit a4e9922",
    );
  }
  const changed = candidatePaths("ACM");
  const forbidden = candidatePaths("DRTUXB");
  const allowed = new Set<string>(REQUIRED_PATHS);
  const outOfScope = changed.filter((path) => !allowed.has(path));
  const missing = REQUIRED_PATHS.filter((path) => !changed.includes(path));
  if (forbidden.length > 0) {
    throw new Error(
      `VER-46 nonce lease packet contains forbidden changes: ${forbidden.join(",")}`,
    );
  }
  if (outOfScope.length > 0) {
    throw new Error(
      `VER-46 nonce lease packet escaped its exact allowlist: ${outOfScope.join(",")}`,
    );
  }
  if (missing.length > 0) {
    throw new Error(
      `VER-46 nonce lease packet is missing required paths: ${missing.join(",")}`,
    );
  }
  for (const [rootPath, sitesPath, label] of [
    [
      `supabase/migrations/${NONCE_LEASE_MIGRATION}`,
      `artifacts/veroxa-sites/supabase/migrations/${NONCE_LEASE_MIGRATION}`,
      "migration",
    ],
    [
      `supabase/tests/${NONCE_LEASE_PGTAP}`,
      `artifacts/veroxa-sites/supabase/tests/${NONCE_LEASE_PGTAP}`,
      "pgTAP",
    ],
  ] as const) {
    if (
      sha256(resolve(REPO_ROOT, rootPath)) !==
      sha256(resolve(REPO_ROOT, sitesPath))
    ) {
      throw new Error(
        `VER-46 nonce lease root and Sites ${label} bytes differ`,
      );
    }
  }
}

export function assertVer46NonceLeaseAttestableCheckout(
  githubSha: string,
): void {
  assertVer46NonceLeaseForwardCandidate();
  const checkoutSha = gitOutput(["rev-parse", "HEAD"]).toLowerCase();
  if (checkoutSha === BASE_COMMIT || githubSha !== checkoutSha) {
    throw new Error(
      "VER-46 nonce lease attestation requires GITHUB_SHA to equal the exact committed candidate checkout",
    );
  }
  if (
    gitOutput(["status", "--porcelain=v1", "--untracked-files=all"]).length > 0
  ) {
    throw new Error(
      "VER-46 nonce lease attestation refuses an uncommitted or untracked checkout",
    );
  }
}

export const ver46NonceLeaseBaseCommit = BASE_COMMIT;
export const ver46NonceLeaseAllowedPaths = REQUIRED_PATHS;
export const ver46NonceLeaseAuthPreflightMigration = AUTH_PREFLIGHT_MIGRATION;
export const ver46NonceLeaseActorRightsMigration = ACTOR_RIGHTS_MIGRATION;
export const ver46NonceLeaseMigration = NONCE_LEASE_MIGRATION;
