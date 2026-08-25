import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const BASE_COMMIT = "2d355066c31797a84fa5861d2a71c28324978810";
const HEAD_REF = "fix/retire-restaurant-setup-checklist-20260825";
const MIGRATION = "20260825225456_retire_restaurant_setup_checklist_v1.sql";
const PGTAP = "retired_restaurant_setup_checklist_v1.sql";

const REQUIRED_CHANGED_PATHS = [
  ".github/workflows/supabase-verify.yml",
  "artifacts/veroxa-sites/app/client/[[...slug]]/page.tsx",
  "artifacts/veroxa-sites/app/momo-client-data.ts",
  "artifacts/veroxa-sites/app/momo-client-portal.tsx",
  "artifacts/veroxa-sites/app/momo-data.ts",
  "artifacts/veroxa-sites/app/momo-operating-center.tsx",
  "artifacts/veroxa-sites/app/page.tsx",
  `artifacts/veroxa-sites/supabase/migrations/${MIGRATION}`,
  `artifacts/veroxa-sites/supabase/tests/${PGTAP}`,
  "artifacts/veroxa-sites/tests/momo-team-summary.test.mjs",
  "artifacts/veroxa-sites/tests/rendered-html.test.mjs",
  "artifacts/veroxa/docs/CURRENT_BUILD_STATUS.md",
  "artifacts/veroxa/docs/CURRENT_MILESTONE.md",
  "artifacts/veroxa/docs/CURRENT_STATE.json",
  "artifacts/veroxa/docs/VEROXA_LOCKED_OPERATING_MEMORY.md",
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-deployment-manifest.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-momo-operating-contract.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/generate-deployment-attestation-dispatch.ts",
  "scripts/src/generate-retired-restaurant-setup-checklist-attestation.ts",
  "scripts/src/retired-restaurant-setup-checklist-candidate.ts",
  `supabase/migrations/${MIGRATION}`,
  "supabase/tests/momo_full_operating_system_v1.sql",
  "supabase/tests/momo_zero_cost_operating_rehearsal_v1.sql",
  "supabase/tests/production_reconciliation_hardening.sql",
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
  if (!eventName && !ref && !baseRef && !headRef && (!sha || sha === head)) {
    return true;
  }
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

function mustInclude(source: string, markers: string[], subject: string): void {
  for (const marker of markers) {
    if (!source.includes(marker)) {
      throw new Error(`${subject} marker missing: ${marker}`);
    }
  }
}

function sqlFiles(relativeDirectory: string): string[] {
  return readdirSync(resolve(REPO_ROOT, relativeDirectory))
    .filter((name) => name.endsWith(".sql"))
    .sort();
}

export function isRetiredRestaurantSetupChecklistCandidate(): boolean {
  try {
    const head = gitOutput(["rev-parse", "HEAD"]);
    return reviewHeadForCheckout(head) !== null &&
      hasExactExecutionContext(head) &&
      changedPaths("ACM").includes(
        "scripts/src/retired-restaurant-setup-checklist-candidate.ts",
      );
  } catch {
    return false;
  }
}

export function assertRetiredRestaurantSetupChecklistCandidate(): void {
  const head = gitOutput(["rev-parse", "HEAD"]);
  if (!reviewHeadForCheckout(head) || !hasExactExecutionContext(head)) {
    throw new Error(
      "Restaurant setup-checklist retirement is outside its exact main-rooted checkout context",
    );
  }

  const changed = changedPaths("ACM");
  const expected = [...REQUIRED_CHANGED_PATHS].sort();
  if (JSON.stringify(changed) !== JSON.stringify(expected)) {
    throw new Error(
      `Restaurant setup-checklist path scope drifted: expected ${expected.length}, observed ${changed.length}`,
    );
  }
  const forbidden = changedPaths("DRTUXB");
  if (forbidden.length > 0) {
    throw new Error(
      `Restaurant setup-checklist retirement contains forbidden path changes: ${forbidden.join(",")}`,
    );
  }

  const rootMigrationPath = `supabase/migrations/${MIGRATION}`;
  const sitesMigrationPath =
    `artifacts/veroxa-sites/supabase/migrations/${MIGRATION}`;
  const rootMigration = read(rootMigrationPath);
  if (rootMigration !== read(sitesMigrationPath)) {
    throw new Error("Restaurant setup-checklist migration mirrors differ");
  }
  mustInclude(rootMigration, [
    "veroxa_retired_onboarding_step_records_v1",
    "veroxa_retired_onboarding_confirmation_records_v1",
    "row_snapshot_sha256",
    "delete from public.veroxa_onboarding_steps",
    "revoke all on table public.veroxa_onboarding_steps",
    "veroxa_onboarding_steps_retired_immutable",
    "veroxa_retired_onboarding_step_records_immutable",
    "veroxa_retired_onboarding_confirmation_records_immutable",
    "drop function if exists public.veroxa_update_momo_onboarding_step_v1",
    "veroxa_confirmations_reject_retired_onboarding_subject",
    "veroxa_client_requests_reject_retired_onboarding_subject",
    "(legacy_snapshot - 'onboarding')",
    "jsonb_build_object('profile', active_profile)",
    "dimension_key = 'business_truth'",
    "all_current_real_owner_confirmed_truth",
    "Connected platforms gate publishing only",
    "retired_onboarding_tombstone_is_exposed",
  ], "Restaurant setup-checklist migration");
  if (
    rootMigration.includes(
      "alter table public.veroxa_onboarding_steps set schema veroxa_private",
    )
  ) {
    throw new Error("Checklist retirement still moves a legacy dependency table");
  }

  const rootMigrations = sqlFiles("supabase/migrations");
  const sitesMigrations = sqlFiles("artifacts/veroxa-sites/supabase/migrations");
  if (
    rootMigrations.length !== 70 ||
    JSON.stringify(rootMigrations) !== JSON.stringify(sitesMigrations) ||
    rootMigrations.at(-1) !== MIGRATION
  ) {
    throw new Error("Checklist retirement must be exact mirrored migration 70");
  }
  for (const name of rootMigrations) {
    if (
      read(`supabase/migrations/${name}`) !==
        read(`artifacts/veroxa-sites/supabase/migrations/${name}`)
    ) {
      throw new Error(`Supabase migration mirror differs: ${name}`);
    }
  }

  const rootPgTap = read(`supabase/tests/${PGTAP}`);
  if (rootPgTap !== read(`artifacts/veroxa-sites/supabase/tests/${PGTAP}`)) {
    throw new Error("Restaurant setup-checklist pgTAP mirrors differ");
  }
  mustInclude(rootPgTap, [
    "Checklist compatibility tombstone is missing, populated, or exposed",
    "Retired checklist writer remains callable",
    "Media intake incorrectly depends on connected platforms",
    "Client snapshot did not move from details directly to connected platforms",
  ], "Restaurant setup-checklist pgTAP");

  const teamData = read("artifacts/veroxa-sites/app/momo-data.ts");
  const clientData = read("artifacts/veroxa-sites/app/momo-client-data.ts");
  for (const source of [teamData, clientData]) {
    if (
      source.includes('table: "veroxa_onboarding_steps"') ||
      source.includes('rpc("veroxa_update_momo_onboarding_step_v1"')
    ) throw new Error("Active Sites data still reads or writes the retired checklist");
  }
  mustInclude(clientData, [
    "const profile = root.profile",
    "profile: {",
    "truthFields: records(profile.truthFields)",
    "presence: records(profile.presence)",
  ], "Restaurant profile snapshot adapter");

  const clientUi = read("artifacts/veroxa-sites/app/momo-client-portal.tsx");
  const teamUi = read("artifacts/veroxa-sites/app/momo-operating-center.tsx");
  for (const marker of ["Items for your review", "Confirm complete"] as const) {
    if (clientUi.includes(marker)) {
      throw new Error(`Restaurant UI still exposes the retired checklist: ${marker}`);
    }
  }
  for (const marker of ["Required setup", "Save step review"] as const) {
    if (teamUi.includes(marker)) {
      throw new Error(`Team UI still exposes the retired checklist: ${marker}`);
    }
  }
  mustInclude(clientUi, [
    "Confirm business details, then review connected platforms.",
    "Required only before publishing. Media work can start without a",
    "not for uploading or preparing this media",
    "Connected platforms are a publishing requirement only",
  ], "Restaurant profile-to-platform flow");
  mustInclude(teamUi, [
    "must confirm restaurant details first.",
    "Connected platforms",
    "Missing connections never block media intake or private preparation",
  ], "Team profile-to-platform flow");
  const route = read("artifacts/veroxa-sites/app/client/[[...slug]]/page.tsx");
  mustInclude(route, [
    '"/client/restaurant"',
    'requestedPath === "/client/onboarding"',
    'redirect("/client/restaurant")',
  ], "Restaurant route");

  const workflow = read(".github/workflows/supabase-verify.yml");
  mustInclude(workflow, [
    MIGRATION,
    "checklist_retirement_version",
    "candidate_migration_count + 4",
    "four ordered forward migrations",
  ], "Supabase workflow");
  const operatingCheck = read("scripts/src/check-sites-momo-operating-contract.ts");
  mustInclude(operatingCheck, [
    "Team data still loads the retired checklist table",
    "Restaurant details must lead directly to connected platforms",
    "Connected platforms must be represented as a publishing-only gate",
  ], "Sites operating-contract check");

  const current = JSON.parse(
    read("artifacts/veroxa/docs/CURRENT_STATE.json"),
  ) as Record<string, any>;
  const candidate = current.restaurantSetupChecklistRetirementV1Candidate;
  if (
    current.phase !== "restaurant_setup_checklist_retirement_source_candidate" ||
    candidate?.observedCanonicalMain !== BASE_COMMIT ||
    candidate?.liveBaseline?.sitesVersion !== 75 ||
    candidate?.liveBaseline?.supabaseMigrationCount !== 69 ||
    candidate?.ownerTruth?.ownerConfirmedDetailCount !== 18 ||
    candidate?.retirementContract?.restaurantChecklistVisible !== false ||
    candidate?.retirementContract?.teamChecklistVisible !== false ||
    candidate?.retirementContract?.compatibilityTombstoneExposedOrWritable !== false ||
    candidate?.mediaContract?.connectedPlatformsGate !== "publishing_only" ||
    candidate?.mediaContract?.mediaUploadRequiresConnectedPlatform !== false ||
    candidate?.forwardMigration?.filename !== MIGRATION ||
    candidate?.forwardMigration?.applied !== false ||
    candidate?.releaseBoundary?.copilotUsed !== false ||
    candidate?.releaseBoundary?.productionMutationCompleted !== false
  ) {
    throw new Error("CURRENT_STATE checklist-retirement source boundary drifted");
  }
  const memory = read("artifacts/veroxa/docs/VEROXA_LOCKED_OPERATING_MEMORY.md");
  mustInclude(memory, [
    "MOMO_SETUP_CHECKLIST_RETIREMENT_20260825_BEGIN",
    "Connected platforms are required only before publishing",
    "must never block media upload",
    "Copilot remains quota-limited",
  ], "Locked checklist-retirement authority");
}

export function assertRetiredRestaurantSetupChecklistAttestableCheckout(
  githubSha: string,
): void {
  const head = gitOutput(["rev-parse", "HEAD"]);
  if (githubSha !== head) {
    throw new Error("Checklist-retirement attestation must bind exact GITHUB_SHA");
  }
  assertRetiredRestaurantSetupChecklistCandidate();
}

export function retiredRestaurantSetupChecklistChangedPaths(): string[] {
  return changedPaths("ACM");
}

export const retiredRestaurantSetupChecklistBaseCommit = BASE_COMMIT;
export const retiredRestaurantSetupChecklistBranch = HEAD_REF;
export const retiredRestaurantSetupChecklistMigration = MIGRATION;
export const retiredRestaurantSetupChecklistPgTap = PGTAP;
