import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const VER46_BASE_COMMIT = "4e724606eb96cbf7b5ad338d8c23383a493dbca4";
const VER46_MIGRATION =
  "20260823065000_acceptance_auth_session_preflight_v1.sql";

const VER46_REQUIRED_PATHS = [
  ".github/workflows/supabase-verify.yml",
  "artifacts/veroxa-sites/app/api/internal/veroxa/acceptance-auth-proof/route.ts",
  `artifacts/veroxa-sites/supabase/migrations/${VER46_MIGRATION}`,
  "artifacts/veroxa-sites/tests/veroxa-acceptance-auth-session-preflight.test.mjs",
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-deployment-manifest.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/generate-deployment-attestation-dispatch.ts",
  "scripts/src/generate-ver46-deployment-attestation.ts",
  "scripts/src/ver46-forward-candidate.ts",
  `supabase/migrations/${VER46_MIGRATION}`,
  "supabase/tests/acceptance_auth_session_preflight_v1.sql",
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
  const commandArgs = separator < 0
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

function candidateHead(): string | null {
  const head = gitOutput(["rev-parse", "HEAD"]);
  const parents = gitOutput(["rev-list", "--parents", "-n", "1", head])
    .split(/\s+/u);
  if (parents.length === 3 && parents[1] === VER46_BASE_COMMIT &&
      isAncestor(VER46_BASE_COMMIT, parents[2])) {
    const mergeTree = gitOutput(["rev-parse", `${head}^{tree}`]);
    const candidateTree = gitOutput(["rev-parse", `${parents[2]}^{tree}`]);
    return mergeTree === candidateTree ? parents[2] : null;
  }
  return isAncestor(VER46_BASE_COMMIT, head) && head !== VER46_BASE_COMMIT
    ? head
    : null;
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export function isVer46ForwardCandidate(): boolean {
  try {
    const candidate = candidateHead();
    if (!candidate) return false;
    const changed = gitPathList([
      "diff", "--find-renames", "--name-only", "--diff-filter=ACM",
      `${VER46_BASE_COMMIT}...${candidate}`, "--",
    ]);
    return changed.length === VER46_REQUIRED_PATHS.length &&
      VER46_REQUIRED_PATHS.every((path) => changed.includes(path));
  } catch {
    return false;
  }
}

export function assertVer46ForwardCandidate(): void {
  const candidate = candidateHead();
  if (!candidate) {
    throw new Error(
      "VER-46 forward candidate is not rooted exactly at merged PR #208",
    );
  }
  const changed = gitPathList([
    "diff", "--find-renames", "--name-only", "--diff-filter=ACM",
    `${VER46_BASE_COMMIT}...${candidate}`, "--",
  ]);
  const forbidden = gitPathList([
    "diff", "--find-renames", "--name-only", "--diff-filter=DRTUXB",
    `${VER46_BASE_COMMIT}...${candidate}`, "--",
  ]);
  const allowed = new Set<string>(VER46_REQUIRED_PATHS);
  const outOfScope = changed.filter((path) => !allowed.has(path));
  const missing = VER46_REQUIRED_PATHS.filter((path) => !changed.includes(path));
  if (forbidden.length > 0) {
    throw new Error(
      `VER-46 forward candidate contains forbidden delete/rename/type changes: ${forbidden.join(",")}`,
    );
  }
  if (outOfScope.length > 0) {
    throw new Error(
      `VER-46 forward candidate escaped its exact allowlist: ${outOfScope.join(",")}`,
    );
  }
  if (missing.length > 0) {
    throw new Error(
      `VER-46 forward candidate is missing required auth-preflight/release-guard paths: ${missing.join(",")}`,
    );
  }
  if (changed.includes("scripts/src/release-manifest.ts") ||
      changed.includes("scripts/src/ver45-forward-candidate.ts")) {
    throw new Error(
      "VER-46 must preserve the historical PR #208 release manifest and VER-45 guard unchanged",
    );
  }
  const rootMigration = resolve(REPO_ROOT, "supabase/migrations", VER46_MIGRATION);
  const sitesMigration = resolve(
    REPO_ROOT,
    "artifacts/veroxa-sites/supabase/migrations",
    VER46_MIGRATION,
  );
  if (sha256(rootMigration) !== sha256(sitesMigration)) {
    throw new Error("VER-46 root/Sites auth-preflight migration bytes differ");
  }
}

export const ver46ForwardCandidateBaseCommit = VER46_BASE_COMMIT;
export const ver46ForwardCandidateAllowedPaths = VER46_REQUIRED_PATHS;
export const ver46ForwardCandidateMigration = VER46_MIGRATION;
