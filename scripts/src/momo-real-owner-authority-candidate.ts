import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const BASE_COMMIT = "7fa49970a54af22aebd66bebff32ae6a518f783f";
const HEAD_REF = "fix/momo-real-owner-authority-20260825";
const MIGRATION = "20260825060000_momo_verified_owner_authority_correction_v1.sql";

const REQUIRED_CHANGED_PATHS = [
  ".github/workflows/supabase-verify.yml",
  "AGENTS.md",
  `artifacts/veroxa-sites/supabase/migrations/${MIGRATION}`,
  "artifacts/veroxa-sites/supabase/tests/momo_preconnection_integration.sql",
  "artifacts/veroxa/docs/ACTIVE_DOCS_INDEX.md",
  "artifacts/veroxa/docs/VEROXA_LOCKED_OPERATING_MEMORY.md",
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-deployment-manifest.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/generate-deployment-attestation-dispatch.ts",
  "scripts/src/generate-momo-real-owner-authority-attestation.ts",
  "scripts/src/momo-real-owner-authority-candidate.ts",
  `supabase/migrations/${MIGRATION}`,
  "supabase/tests/momo_preconnection_integration.sql",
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
  return execFileSync("git", commandArgs, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  }).split("\0").filter(Boolean).sort();
}

function commitParents(head: string): string[] {
  const values = gitOutput(["rev-list", "--parents", "-n", "1", head])
    .split(/\s+/u);
  return values[0] === head ? values.slice(1) : [];
}

function hasExactLinearAncestry(head: string): boolean {
  try {
    if (head === BASE_COMMIT || gitOutput(["merge-base", BASE_COMMIT, head]) !== BASE_COMMIT) {
      return false;
    }
    return gitOutput(["rev-list", "--parents", `${BASE_COMMIT}..${head}`])
      .split("\n")
      .filter(Boolean)
      .every((line) => line.trim().split(/\s+/u).length === 2);
  } catch {
    return false;
  }
}

function reviewHeadForCheckout(head: string): string | null {
  if (hasExactLinearAncestry(head)) return head;
  const parents = commitParents(head);
  const reviewHead = parents[1] ?? "";
  if (
    parents.length === 2 &&
    parents[0] === BASE_COMMIT &&
    hasExactLinearAncestry(reviewHead) &&
    gitOutput(["rev-parse", `${head}^{tree}`]) ===
      gitOutput(["rev-parse", `${reviewHead}^{tree}`])
  ) return reviewHead;
  return null;
}

function hasExactExecutionContext(head: string): boolean {
  const eventName = process.env.GITHUB_EVENT_NAME || "";
  const ref = process.env.GITHUB_REF || "";
  const sha = (process.env.GITHUB_SHA || "").toLowerCase();
  const baseRef = process.env.GITHUB_BASE_REF || "";
  const headRef = process.env.GITHUB_HEAD_REF || "";
  if (!eventName && !ref && !baseRef && !headRef && (!sha || sha === head)) return true;
  if (eventName === "pull_request") {
    return /^refs\/pull\/\d+\/merge$/u.test(ref) && sha === head &&
      baseRef === "main" && headRef === HEAD_REF;
  }
  return (eventName === "push" || eventName === "workflow_dispatch") &&
    ref === "refs/heads/main" && sha === head && !baseRef && !headRef;
}

function changedPaths(diffFilter: string): string[] {
  return gitPathList([
    "diff",
    "--find-renames",
    "--name-only",
    `--diff-filter=${diffFilter}`,
    BASE_COMMIT,
    "--",
  ]);
}

function read(relativePath: string): string {
  return readFileSync(resolve(REPO_ROOT, relativePath), "utf8");
}

export function isMomoRealOwnerAuthorityCandidate(): boolean {
  try {
    const head = gitOutput(["rev-parse", "HEAD"]);
    return reviewHeadForCheckout(head) !== null &&
      hasExactExecutionContext(head) &&
      changedPaths("ACM").includes("scripts/src/momo-real-owner-authority-candidate.ts");
  } catch {
    return false;
  }
}

export function assertMomoRealOwnerAuthorityCandidate(): void {
  const head = gitOutput(["rev-parse", "HEAD"]);
  if (!reviewHeadForCheckout(head) || !hasExactExecutionContext(head)) {
    throw new Error("Momo owner-authority correction is outside its exact main-rooted checkout context");
  }
  const changed = changedPaths("ACM");
  const expected = [...REQUIRED_CHANGED_PATHS].sort();
  if (JSON.stringify(changed) !== JSON.stringify(expected)) {
    throw new Error(`Momo owner-authority path scope drifted: expected ${expected.length}, observed ${changed.length}`);
  }
  const forbidden = changedPaths("DRTUXB");
  if (forbidden.length > 0) {
    throw new Error(`Momo owner-authority correction contains forbidden path changes: ${forbidden.join(",")}`);
  }

  const rootMigration = read(`supabase/migrations/${MIGRATION}`);
  const sitesMigration = read(`artifacts/veroxa-sites/supabase/migrations/${MIGRATION}`);
  if (rootMigration !== sitesMigration) {
    throw new Error("Momo owner-authority migration mirrors differ");
  }
  const functionStart = rootMigration.indexOf(
    "create or replace function public.veroxa_assign_momo_real_owner_authority_v1(",
  );
  const functionEnd = rootMigration.indexOf("\n$$;", functionStart);
  if (functionStart < 0 || functionEnd < 0) {
    throw new Error("Momo owner-assignment replacement function is missing");
  }
  const functionSource = rootMigration.slice(functionStart, functionEnd);
  if (functionSource.includes("faraz.munir.gohar@icloud.com")) {
    throw new Error("Momo owner-assignment function still contains the email denylist");
  }
  for (const marker of [
    "momo_team_owner_authority_required",
    "verified_momo_owner_evidence_required",
    "active_momo_owner_account_required",
    "real_owner_verified",
    "signed_authorization",
    "ambiguous_momo_owner_account",
    "not exists (",
    "momo_owner_authority_correction_failed",
  ]) {
    if (!rootMigration.includes(marker)) {
      throw new Error(`Momo owner-authority migration marker missing: ${marker}`);
    }
  }

  const rootTest = read("supabase/tests/momo_preconnection_integration.sql");
  const sitesTest = read("artifacts/veroxa-sites/supabase/tests/momo_preconnection_integration.sql");
  for (const marker of [
    "momo_evidence_backed_owner_promotion_failed",
    "Rollback-only development proxy restored after owner-promotion proof.",
    "momo_owner_authority_missing_method_was_accepted",
    "momo_owner_authority_missing_verified_at_was_accepted",
  ]) {
    if (!rootTest.includes(marker) || !sitesTest.includes(marker)) {
      throw new Error(`Momo owner-authority test marker missing from a source copy: ${marker}`);
    }
  }
  if (
    rootTest.includes("momo_development_proxy_owner_promotion_was_accepted") ||
    sitesTest.includes("momo_development_proxy_owner_promotion_was_accepted")
  ) {
    throw new Error("Superseded development-proxy promotion assertion remains");
  }

  const workflow = read(".github/workflows/supabase-verify.yml");
  for (const marker of [MIGRATION, "owner_correction_version", "candidate_migration_count + 3"]) {
    if (!workflow.includes(marker)) throw new Error(`Supabase workflow owner-correction marker missing: ${marker}`);
  }
  const policy = `${read("AGENTS.md")}\n${read("artifacts/veroxa/docs/VEROXA_LOCKED_OPERATING_MEMORY.md")}`;
  for (const marker of [
    "Momo iCloud login is the verified owner account",
    "MOMO_REAL_OWNER_AUTHORITY_CORRECTION_20260825_BEGIN",
    "all external-action locks remain closed",
  ]) {
    if (!policy.includes(marker)) throw new Error(`Momo owner-authority policy marker missing: ${marker}`);
  }
}

export function assertMomoRealOwnerAuthorityAttestableCheckout(githubSha: string): void {
  const head = gitOutput(["rev-parse", "HEAD"]);
  if (githubSha !== head) throw new Error("Momo owner-authority attestation must bind exact GITHUB_SHA");
  assertMomoRealOwnerAuthorityCandidate();
}

export function momoRealOwnerAuthorityChangedPaths(): string[] {
  return changedPaths("ACM");
}

export const momoRealOwnerAuthorityBaseCommit = BASE_COMMIT;
export const momoRealOwnerAuthorityBranch = HEAD_REF;
export const momoRealOwnerAuthorityMigration = MIGRATION;
