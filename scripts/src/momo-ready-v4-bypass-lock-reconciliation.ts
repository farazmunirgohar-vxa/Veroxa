import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  hashTree,
  readDeploymentManifest,
  repoRoot,
  sha256File,
} from "./release-manifest";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const BASE_COMMIT = "057ad2a2036b0a178a0da499b3823eabb51d044f";
const BASE_TREE = "84a39198ecc9af27db89993d7bd8fa58a0450404";
const HEAD_REF = "fix/momo-ready-v4-legacy-decision-bypass-20260824";
const PREVIEW_FIXTURE_MIGRATION =
  "20260712213931_preview_momo_scope_fixture_v1.sql";
const UPLOAD_READY_MIGRATION =
  "20260801011047_momo_upload_to_ready_pipeline_v1.sql";
const LEGACY_LOCK_MIGRATION =
  "20260824220000_momo_ready_v4_legacy_decision_bypass_lock.sql";
const REQUIRED_PATHS = [
  ".github/workflows/supabase-verify.yml",
  `artifacts/veroxa-sites/supabase/migrations/${PREVIEW_FIXTURE_MIGRATION}`,
  `artifacts/veroxa-sites/supabase/migrations/${LEGACY_LOCK_MIGRATION}`,
  "scripts/src/authority-coherence-candidate.ts",
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-deployment-manifest.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/edge-mirror-parity-candidate.ts",
  "scripts/src/generate-deployment-attestation-dispatch.ts",
  "scripts/src/generate-momo-ready-v4-bypass-lock-attestation.ts",
  "scripts/src/momo-ready-v4-bypass-lock-reconciliation.ts",
  "scripts/src/portal-safety-candidate.ts",
  "scripts/src/ver45-forward-candidate.ts",
  "scripts/src/ver46-forward-candidate.ts",
  `supabase/migrations/${PREVIEW_FIXTURE_MIGRATION}`,
  `supabase/migrations/${LEGACY_LOCK_MIGRATION}`,
  "supabase/tests/momo_preconnection_integration.sql",
  "supabase/tests/momo_ready_v4_legacy_decision_bypass_lock.sql",
] as const;
const PATH_LIST_SHA256 =
  "0eae42c757d6f4cbee878853a0509c06664213762f799aaee72209debcde068b";
const SITES_FILE_COUNT = 265;
const SITES_TREE_SHA256 =
  "5f944aafd5ac2033cbcea318005fe282599395e48430bf640e4d701641902bb3";
const MIGRATION_FILE_COUNT = 67;
const MIGRATION_TREE_SHA256 =
  "88df591e8cb1961239da74754e973f85a9d635ce4cdef2763135b3a7d6dc9e7f";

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
      .every((line) => line.trim().split(/\s+/u).length === 2);
  } catch {
    return false;
  }
}

function reviewHeadForCheckout(head: string): string | null {
  if (hasExactLinearAncestry(head)) return head;
  const parents = commitParents(head);
  if (
    parents.length === 2 &&
    parents[0] === BASE_COMMIT &&
    hasExactLinearAncestry(parents[1] || "") &&
    gitOutput(["rev-parse", `${head}^{tree}`]) ===
      gitOutput(["rev-parse", `${parents[1]}^{tree}`])
  ) {
    return parents[1] || null;
  }
  return null;
}

function hasExactExecutionContext(head: string): boolean {
  const eventName = process.env.GITHUB_EVENT_NAME || "";
  const ref = process.env.GITHUB_REF || "";
  const sha = (process.env.GITHUB_SHA || "").toLowerCase();
  const baseRef = process.env.GITHUB_BASE_REF || "";
  const headRef = process.env.GITHUB_HEAD_REF || "";
  if (!eventName && !ref && !baseRef && !headRef && (!sha || sha === head)) {
    return true;
  }
  if (eventName === "pull_request") {
    return ref === "refs/pull/214/merge" && sha === head &&
      baseRef === "main" && headRef === HEAD_REF;
  }
  return (eventName === "push" || eventName === "workflow_dispatch") &&
    ref === "refs/heads/main" && sha === head && !baseRef && !headRef;
}

function worktreePaths(diffFilter: string): string[] {
  const tracked = gitPathList([
    "diff",
    "--name-only",
    `--diff-filter=${diffFilter}`,
    "HEAD",
    "--",
  ]);
  if (diffFilter !== "ACM") return tracked;
  return [...new Set([
    ...tracked,
    ...gitPathList(["ls-files", "--others", "--exclude-standard"]),
  ])].sort();
}

function changedPaths(reviewHead: string, diffFilter: string): string[] {
  const committed = gitPathList([
    "diff",
    "--find-renames",
    "--name-only",
    `--diff-filter=${diffFilter}`,
    `${BASE_COMMIT}...${reviewHead}`,
    "--",
  ]);
  const checkoutHead = gitOutput(["rev-parse", "HEAD"]);
  const worktree = checkoutHead === reviewHead ? worktreePaths(diffFilter) : [];
  return [...new Set([...committed, ...worktree])].sort();
}

function sha256PathList(paths: readonly string[]): string {
  const hash = createHash("sha256");
  for (const path of paths) hash.update(path).update("\0");
  return hash.digest("hex");
}

function read(relativePath: string): string {
  return readFileSync(resolve(REPO_ROOT, relativePath), "utf8");
}

export function isMomoReadyV4BypassLockReconciliation(): boolean {
  try {
    const head = gitOutput(["rev-parse", "HEAD"]);
    return reviewHeadForCheckout(head) !== null && hasExactExecutionContext(head);
  } catch {
    return false;
  }
}

export function assertMomoReadyV4BypassLockReconciliation(): void {
  const head = gitOutput(["rev-parse", "HEAD"]);
  const reviewHead = reviewHeadForCheckout(head);
  if (!reviewHead || !hasExactExecutionContext(head)) {
    throw new Error(
      "PR #214 reconciliation is not rooted at the exact merged PR #213 main state or is running outside its exact checkout context",
    );
  }
  if (gitOutput(["rev-parse", `${BASE_COMMIT}^{tree}`]) !== BASE_TREE) {
    throw new Error("PR #214 canonical main base tree drifted");
  }

  const changed = changedPaths(reviewHead, "ACM");
  const forbidden = changedPaths(reviewHead, "DRTUXB");
  const expected = [...REQUIRED_PATHS].sort();
  if (
    forbidden.length > 0 ||
    changed.length !== expected.length ||
    !expected.every((path) => changed.includes(path)) ||
    sha256PathList(changed) !== PATH_LIST_SHA256
  ) {
    throw new Error(
      `PR #214 reconciliation path scope drifted: expected ${expected.length} exact additive/modified paths, observed ${changed.length}; forbidden=${forbidden.join(",")}`,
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
  if (
    sitesTree.fileCount !== SITES_FILE_COUNT ||
    sitesTree.sha256 !== SITES_TREE_SHA256
  ) {
    throw new Error("PR #214 Sites source is not the exact 265-file candidate");
  }
  if (
    rootFunctionsTree.fileCount !== 10 ||
    sitesFunctionsTree.fileCount !== 10 ||
    rootFunctionsTree.sha256 !== sitesFunctionsTree.sha256 ||
    JSON.stringify(rootFunctionsTree.files) !==
      JSON.stringify(sitesFunctionsTree.files)
  ) {
    throw new Error("PR #214 Edge source is not the exact ten-file mirror");
  }
  if (
    rootMigrationTree.fileCount !== MIGRATION_FILE_COUNT ||
    sitesMigrationTree.fileCount !== MIGRATION_FILE_COUNT ||
    rootMigrationTree.sha256 !== MIGRATION_TREE_SHA256 ||
    sitesMigrationTree.sha256 !== MIGRATION_TREE_SHA256 ||
    JSON.stringify(rootMigrationTree.files) !==
      JSON.stringify(sitesMigrationTree.files) ||
    rootMigrationTree.files.at(1) !== PREVIEW_FIXTURE_MIGRATION ||
    rootMigrationTree.files.at(17) !== UPLOAD_READY_MIGRATION ||
    rootMigrationTree.files.at(-1) !== LEGACY_LOCK_MIGRATION
  ) {
    throw new Error(
      "PR #214 migration source is not the exact mirrored 67-file chain with its ordered preview prerequisite and forward-only lock",
    );
  }
  for (const migration of [PREVIEW_FIXTURE_MIGRATION, LEGACY_LOCK_MIGRATION]) {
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
      throw new Error(`PR #214 root/Sites migration bytes differ: ${migration}`);
    }
  }

  const workflow = read(".github/workflows/supabase-verify.yml");
  for (const marker of [
    `preview_fixture_migration="${PREVIEW_FIXTURE_MIGRATION}"`,
    'rights_binding_migration="20260823090000_acceptance_actor_rights_binding_v1.sql"',
    'mv "supabase/migrations/$rights_binding_migration" "$pending_dir/"',
    `legacy_lock_migration="${LEGACY_LOCK_MIGRATION}"`,
    'test "$canonical_migration_count" -eq 61',
  ]) {
    if (!workflow.includes(marker)) {
      throw new Error(`PR #214 Supabase verification marker missing: ${marker}`);
    }
  }

  const fixture = read(`supabase/migrations/${PREVIEW_FIXTURE_MIGRATION}`);
  for (const marker of [
    "where migration.version >= target_migration_version",
    "preview_momo_scope_fixture_requires_empty_application_data",
    "faraz.munir.gohar@gmail.com",
    "faraz.munir.gohar@icloud.com",
    "later runtime and wallet migrations must still derive their own rows",
  ]) {
    if (!fixture.includes(marker)) {
      throw new Error(`PR #214 preview fixture safety marker missing: ${marker}`);
    }
  }
  if (fixture.includes("encrypted_password")) {
    throw new Error("PR #214 preview fixture must not create a password credential");
  }

  const lock = read(`supabase/migrations/${LEGACY_LOCK_MIGRATION}`);
  for (const marker of [
    "momo_ready_v4_package_decision_required",
    "real-owner upload legacy reserve lock missing",
    "No external write is added.",
  ]) {
    if (!lock.includes(marker)) {
      throw new Error(`PR #214 bypass-lock safety marker missing: ${marker}`);
    }
  }

  const preconnectionTest = read(
    "supabase/tests/momo_preconnection_integration.sql",
  );
  for (const marker of [
    "momo_media_ai_hardened_human_rpc_acl_invalid",
    "momo_media_ai_legacy_rpc_exposed",
    "momo_real_owner_media_ai_reserve_was_accepted",
    "momo_legacy_media_ai_proxy_fixture_invalid",
  ]) {
    if (!preconnectionTest.includes(marker)) {
      throw new Error(
        `PR #214 preconnection compatibility assertion missing: ${marker}`,
      );
    }
  }
}

export function assertMomoReadyV4BypassLockAttestableCheckout(
  githubSha: string,
): void {
  const head = gitOutput(["rev-parse", "HEAD"]);
  if (
    githubSha !== head ||
    worktreePaths("ACM").length > 0 ||
    worktreePaths("DRTUXB").length > 0
  ) {
    throw new Error(
      "PR #214 attestation requires the exact committed checkout with no worktree drift",
    );
  }
  assertMomoReadyV4BypassLockReconciliation();
}

export const momoReadyV4BypassLockMigration = LEGACY_LOCK_MIGRATION;
export const momoReadyV4PreviewFixtureMigration = PREVIEW_FIXTURE_MIGRATION;
export const momoReadyV4BypassLockBaseCommit = BASE_COMMIT;
export const momoReadyV4BypassLockAllowedPaths = REQUIRED_PATHS;
export const momoReadyV4BypassLockSitesTreeSha256 = SITES_TREE_SHA256;
export const momoReadyV4BypassLockMigrationTreeSha256 = MIGRATION_TREE_SHA256;
