import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const BASE_COMMIT = "e338a74e764a5cfce5214342c36779ab016bcb3c";
const HEAD_REF = "fix/retired-checklist-readiness-actor-20260826";
const MIGRATION =
  "20260825225456_retire_restaurant_setup_checklist_v1.sql";
const PGTAP = "retired_restaurant_setup_checklist_v1.sql";

const REQUIRED_CHANGED_PATHS = [
  ".github/workflows/supabase-verify.yml",
  `artifacts/veroxa-sites/supabase/migrations/${MIGRATION}`,
  `artifacts/veroxa-sites/supabase/tests/${PGTAP}`,
  "artifacts/veroxa/docs/CURRENT_BUILD_STATUS.md",
  "artifacts/veroxa/docs/CURRENT_MILESTONE.md",
  "artifacts/veroxa/docs/CURRENT_STATE.json",
  "artifacts/veroxa/docs/VEROXA_LOCKED_OPERATING_MEMORY.md",
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-deployment-manifest.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/generate-deployment-attestation-dispatch.ts",
  "scripts/src/generate-retired-checklist-readiness-actor-attestation.ts",
  "scripts/src/retired-checklist-readiness-actor-reconciliation.ts",
  `supabase/migrations/${MIGRATION}`,
  `supabase/tests/${PGTAP}`,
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
    if (
      head === BASE_COMMIT ||
      gitOutput(["merge-base", BASE_COMMIT, head]) !== BASE_COMMIT
    ) return false;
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
  const reviewHead = parents[1] || "";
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
  if (!eventName && !ref && !baseRef && !headRef && (!sha || sha === head)) {
    return true;
  }
  if (eventName === "pull_request") {
    return /^refs\/pull\/[0-9]+\/merge$/u.test(ref) && sha === head &&
      baseRef === "main" && headRef === HEAD_REF;
  }
  return (eventName === "push" || eventName === "workflow_dispatch") &&
    ref === "refs/heads/main" && sha === head && !baseRef && !headRef;
}

function changedPaths(reviewHead: string, diffFilter: string): string[] {
  return gitPathList([
    "diff",
    "--find-renames",
    "--name-only",
    `--diff-filter=${diffFilter}`,
    `${BASE_COMMIT}...${reviewHead}`,
    "--",
  ]);
}

function read(relativePath: string): string {
  return readFileSync(resolve(REPO_ROOT, relativePath), "utf8");
}

function mustInclude(source: string, markers: string[], subject: string): void {
  for (const marker of markers) {
    if (!source.includes(marker)) {
      throw new Error(`${subject} marker missing: ${marker}`);
    }
  }
}

export function isRetiredChecklistReadinessActorReconciliation(): boolean {
  try {
    const head = gitOutput(["rev-parse", "HEAD"]);
    const reviewHead = reviewHeadForCheckout(head);
    return reviewHead !== null && hasExactExecutionContext(head) &&
      changedPaths(reviewHead, "ACM").includes(
        "scripts/src/retired-checklist-readiness-actor-reconciliation.ts",
      );
  } catch {
    return false;
  }
}

export function assertRetiredChecklistReadinessActorReconciliation(): void {
  const head = gitOutput(["rev-parse", "HEAD"]);
  const reviewHead = reviewHeadForCheckout(head);
  if (!reviewHead || !hasExactExecutionContext(head)) {
    throw new Error(
      "Readiness-actor reconciliation is outside its exact PR #220-rooted checkout context",
    );
  }
  const changed = changedPaths(reviewHead, "ACM");
  const expected = [...REQUIRED_CHANGED_PATHS].sort();
  if (JSON.stringify(changed) !== JSON.stringify(expected)) {
    throw new Error(
      `Readiness-actor path scope drifted: expected ${expected.length}, observed ${changed.length}`,
    );
  }
  const forbidden = changedPaths(reviewHead, "DRTUXB");
  if (forbidden.length > 0) {
    throw new Error(
      `Readiness-actor reconciliation contains forbidden changes: ${forbidden.join(",")}`,
    );
  }

  const rootMigration = read(`supabase/migrations/${MIGRATION}`);
  if (
    rootMigration !==
      read(`artifacts/veroxa-sites/supabase/migrations/${MIGRATION}`)
  ) throw new Error("Readiness-actor migration mirrors differ");
  mustInclude(rootMigration, [
    "drop trigger veroxa_readiness_dimensions_actor_guard",
    "create trigger veroxa_readiness_dimensions_actor_guard",
    "for each row execute function veroxa_private.bind_readiness_actor_v1()",
    "message = 'readiness_actor_guard_not_restored'",
    "delete from public.veroxa_onboarding_steps",
    "Connected platforms gate publishing only",
  ], "Readiness-actor migration");
  if (
    rootMigration.indexOf("drop trigger veroxa_readiness_dimensions_actor_guard") >
      rootMigration.indexOf("dimension_key = 'business_truth'") ||
    rootMigration.lastIndexOf("create trigger veroxa_readiness_dimensions_actor_guard") <
      rootMigration.indexOf("dimension_key = 'business_truth'")
  ) throw new Error("Readiness actor guard is not transactionally scoped around reconciliation");

  const rootPgTap = read(`supabase/tests/${PGTAP}`);
  if (rootPgTap !== read(`artifacts/veroxa-sites/supabase/tests/${PGTAP}`)) {
    throw new Error("Readiness-actor pgTAP mirrors differ");
  }
  mustInclude(rootPgTap, [
    "Readiness actor guard was not restored after migration reconciliation",
    "Media intake incorrectly depends on connected platforms",
  ], "Readiness-actor pgTAP");

  const workflow = read(".github/workflows/supabase-verify.yml");
  mustInclude(workflow, [
    "production-shaped legacy readiness row",
    "10000000-0000-4000-8000-000000000160",
    "business_truth_and_onboarding",
    "ci_production_shaped_readiness_team_actor_missing",
    "ci_production_shaped_readiness_reconciliation_failed",
    "ci_production_shaped_readiness_fixture_cleanup_failed",
    "supabase migration up --local --debug",
  ], "Supabase production-shaped rehearsal");

  const rootMigrations = readdirSync(resolve(REPO_ROOT, "supabase/migrations"))
    .filter((name) => name.endsWith(".sql")).sort();
  const sitesMigrations = readdirSync(
    resolve(REPO_ROOT, "artifacts/veroxa-sites/supabase/migrations"),
  ).filter((name) => name.endsWith(".sql")).sort();
  if (
    rootMigrations.length !== 70 ||
    JSON.stringify(rootMigrations) !== JSON.stringify(sitesMigrations) ||
    rootMigrations.at(-1) !== MIGRATION
  ) throw new Error("Readiness-actor repair must preserve exact mirrored migration 70");

  mustInclude(read("artifacts/veroxa/docs/CURRENT_STATE.json"), [
    '"phase": "retired_checklist_readiness_actor_reconciliation_source_candidate"',
    '"productionApplyProven": false',
  ], "Current state");
  mustInclude(read("artifacts/veroxa/docs/VEROXA_LOCKED_OPERATING_MEMORY.md"), [
    "readiness actor guard",
    "rolled back atomically",
    "Copilot remains excluded",
  ], "Locked memory");
}

export function assertRetiredChecklistReadinessActorAttestableCheckout(
  githubSha: string,
): void {
  if (gitOutput(["rev-parse", "HEAD"]) !== githubSha) {
    throw new Error("Readiness-actor attestation SHA does not match checkout");
  }
  assertRetiredChecklistReadinessActorReconciliation();
}

export const retiredChecklistReadinessActorBaseCommit = BASE_COMMIT;
export const retiredChecklistReadinessActorBranch = HEAD_REF;
export const retiredChecklistReadinessActorMigration = MIGRATION;
export const retiredChecklistReadinessActorPgTap = PGTAP;

export function retiredChecklistReadinessActorChangedPaths(): string[] {
  const head = gitOutput(["rev-parse", "HEAD"]);
  const reviewHead = reviewHeadForCheckout(head);
  if (!reviewHead) throw new Error("Readiness-actor review head unavailable");
  return changedPaths(reviewHead, "ACM");
}
