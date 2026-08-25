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
const BASE_COMMIT = "2e19d640d81192f11fbf2bf0e82b4b06ea0dcd41";
const BASE_TREE = "4906e839cc1015ca886a71b2a2c9bd83940cfcfe";
const HEAD_REF = "fix/restaurant-media-requirements-removal-20260824";
const MEDIA_MIGRATION =
  "20260824223452_restaurant_media_requirements_removal_v1.sql";
const AUTHORITY_RECORD =
  "artifacts/veroxa/docs/MOMO_RESTAURANT_MEDIA_REQUIREMENTS_REMOVAL_V1_RELEASE_CANDIDATE_20260825.json";
const REQUIRED_PATHS = [
  ".github/workflows/supabase-verify.yml",
  "AGENTS.md",
  "artifacts/veroxa-sites/app/api/internal/momo/content-ai/dispatch/core.ts",
  "artifacts/veroxa-sites/app/api/internal/momo/media/recover/core.ts",
  "artifacts/veroxa-sites/app/api/media/finalize/core.ts",
  "artifacts/veroxa-sites/app/momo-client-data.ts",
  "artifacts/veroxa-sites/app/momo-client-portal.tsx",
  "artifacts/veroxa-sites/app/momo-content-ai-contract.ts",
  "artifacts/veroxa-sites/app/momo-content-ai-provider-request.ts",
  "artifacts/veroxa-sites/app/momo-image-bytes.ts",
  "artifacts/veroxa-sites/app/momo-operating-center.tsx",
  "artifacts/veroxa-sites/app/veroxa-private-media-assessment.ts",
  "artifacts/veroxa-sites/app/veroxa-private-media-image-decode.ts",
  "artifacts/veroxa-sites/app/veroxa-private-media-supabase-image-decode.ts",
  "artifacts/veroxa-sites/supabase/functions/_shared/momo-content-ai-lifecycle-contract.ts",
  `artifacts/veroxa-sites/supabase/migrations/${MEDIA_MIGRATION}`,
  "artifacts/veroxa-sites/tests/momo-client-media-upload.test.mjs",
  "artifacts/veroxa-sites/tests/momo-content-lifecycle-contract.test.mjs",
  "artifacts/veroxa-sites/tests/momo-high-resolution-media-contract.test.mjs",
  "artifacts/veroxa-sites/tests/momo-media-finalize-route.test.mjs",
  "artifacts/veroxa-sites/tests/momo-media-ingestion-recovery.test.mjs",
  "artifacts/veroxa-sites/tests/momo-operating-ux.test.mjs",
  "artifacts/veroxa-sites/tests/momo-upload-veroxa-ready-v2-contract.test.mjs",
  "artifacts/veroxa-sites/tests/momo-veroxa-ready-preparation-v4.test.mjs",
  "artifacts/veroxa-sites/tests/restaurant-media-requirements-removal.test.mjs",
  "artifacts/veroxa-sites/tests/veroxa-private-media-assessment-route.test.mjs",
  "artifacts/veroxa-sites/tests/veroxa-private-media-assessment.test.mjs",
  "artifacts/veroxa/docs/CURRENT_BUILD_STATUS.md",
  "artifacts/veroxa/docs/CURRENT_MILESTONE.md",
  "artifacts/veroxa/docs/CURRENT_STATE.json",
  AUTHORITY_RECORD,
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-deployment-manifest.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/generate-deployment-attestation-dispatch.ts",
  "scripts/src/generate-restaurant-media-requirements-removal-attestation.ts",
  "scripts/src/restaurant-media-requirements-removal-reconciliation.ts",
  "supabase/functions/_shared/momo-content-ai-lifecycle-contract.ts",
  `supabase/migrations/${MEDIA_MIGRATION}`,
  "supabase/tests/momo_media_ingestion_path_regex_repair_v1.sql",
  "supabase/tests/momo_owner_ready_private_media_controls_v1.sql",
  "supabase/tests/momo_preconnection_integration.sql",
  "supabase/tests/restaurant_media_requirements_removal.sql",
] as const;
const PATH_LIST_SHA256 =
  "ed81d0bbab405eba9e9acf45bfe2e5c00c30334ca8812f535142d0c26f436581";
const SITES_FILE_COUNT = 267;
const SITES_TREE_SHA256 =
  "4c7d7d1b2eb8bdfce0cee2866880445da5bc2a330827a8ef4259dec04550db0f";
const MIGRATION_FILE_COUNT = 68;
const MIGRATION_TREE_SHA256 =
  "3a524e39af0e3bcd5d5b6969c56c868824c64daf01ff9d0676a464a3b2bfc0c5";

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
    if (
      head === BASE_COMMIT ||
      gitOutput(["merge-base", BASE_COMMIT, head]) !== BASE_COMMIT
    ) return false;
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
  ) return parents[1] || null;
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

export function isRestaurantMediaRequirementsRemovalReconciliation(): boolean {
  try {
    const head = gitOutput(["rev-parse", "HEAD"]);
    return reviewHeadForCheckout(head) !== null && hasExactExecutionContext(head);
  } catch {
    return false;
  }
}

export function assertRestaurantMediaRequirementsRemovalReconciliation(): void {
  const head = gitOutput(["rev-parse", "HEAD"]);
  const reviewHead = reviewHeadForCheckout(head);
  if (!reviewHead || !hasExactExecutionContext(head)) {
    throw new Error(
      "restaurant media follow-up is not rooted at the exact merged PR #214 main state or is outside its exact checkout context",
    );
  }
  if (gitOutput(["rev-parse", `${BASE_COMMIT}^{tree}`]) !== BASE_TREE) {
    throw new Error("restaurant media follow-up canonical PR #214 base drifted");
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
      `restaurant media follow-up path scope drifted: expected ${expected.length} exact additive/modified paths, observed ${changed.length}; forbidden=${forbidden.join(",")}`,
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
  ) throw new Error("restaurant media follow-up Sites source tree drifted");
  if (
    rootFunctionsTree.fileCount !== 10 ||
    sitesFunctionsTree.fileCount !== 10 ||
    rootFunctionsTree.sha256 !== sitesFunctionsTree.sha256 ||
    JSON.stringify(rootFunctionsTree.files) !==
      JSON.stringify(sitesFunctionsTree.files)
  ) throw new Error("restaurant media follow-up Edge source is not an exact mirror");
  if (
    rootMigrationTree.fileCount !== MIGRATION_FILE_COUNT ||
    sitesMigrationTree.fileCount !== MIGRATION_FILE_COUNT ||
    rootMigrationTree.sha256 !== MIGRATION_TREE_SHA256 ||
    sitesMigrationTree.sha256 !== MIGRATION_TREE_SHA256 ||
    JSON.stringify(rootMigrationTree.files) !==
      JSON.stringify(sitesMigrationTree.files) ||
    rootMigrationTree.files.at(-1) !== MEDIA_MIGRATION
  ) throw new Error("restaurant media follow-up migration source tree drifted");
  if (
    sha256File(resolve(repoRoot, "supabase/migrations", MEDIA_MIGRATION)) !==
    sha256File(resolve(
      repoRoot,
      "artifacts/veroxa-sites/supabase/migrations",
      MEDIA_MIGRATION,
    ))
  ) throw new Error("restaurant media follow-up migration mirrors differ");

  const portal = read("artifacts/veroxa-sites/app/momo-client-portal.tsx");
  for (const marker of [
    'accept="image/*"',
    "Choose the image you have",
    "repair it to the maximum safe capability",
    "confirm permission and restaurant association",
    "asking you to upload another copy",
  ]) {
    if (!portal.includes(marker)) {
      throw new Error(`restaurant media portal marker missing: ${marker}`);
    }
  }
  if (/10 KB to 5 MB|320 × 250|12,000 px|ratio 4:5|eligible JPEG/u.test(portal)) {
    throw new Error("restaurant media portal still exposes a technical profile");
  }

  const clientData = read("artifacts/veroxa-sites/app/momo-client-data.ts");
  for (const marker of [
    "VEROXA_PRIVATE_MEDIA_MIME_PATTERN.test(input.file.type)",
    ': "image";',
    'contentType: input.file.type',
  ]) {
    if (!clientData.includes(marker)) {
      throw new Error(`restaurant media upload marker missing: ${marker}`);
    }
  }

  const finalize = read("artifacts/veroxa-sites/app/api/media/finalize/core.ts");
  const commitIndex = finalize.indexOf("await dependencies.commit");
  const inspectIndex = finalize.indexOf("inspectMomoImageBytesFully(bytes)");
  if (
    commitIndex < 0 || inspectIndex <= commitIndex ||
    !finalize.includes("media_format_conversion_required") ||
    !finalize.includes("externalWriteAllowed: false")
  ) throw new Error("restaurant media durable-before-conversion contract drifted");

  const migration = read(`supabase/migrations/${MEDIA_MIGRATION}`);
  for (const marker of [
    "file_size_limit = 20971520",
    "allowed_mime_types = null",
    "when 'image/webp' then 'webp'",
    "else 'image'",
    "is_platform_ready := true",
    "No external action was opened",
  ]) {
    if (!migration.includes(marker)) {
      throw new Error(`restaurant media migration marker missing: ${marker}`);
    }
  }
  if (/net\.http_post|http_request_queue|publishQueue/u.test(migration)) {
    throw new Error("restaurant media migration may not perform an external action");
  }

  const workflow = read(".github/workflows/supabase-verify.yml");
  for (const marker of [
    `media_followup_migration="${MEDIA_MIGRATION}"`,
    'mv "$forward_hold_dir/$legacy_lock_migration" supabase/migrations/',
    'mv "$forward_hold_dir/$media_followup_migration" supabase/migrations/',
    'candidate_migration_count + 2',
  ]) {
    if (!workflow.includes(marker)) {
      throw new Error(`restaurant media Supabase verification marker missing: ${marker}`);
    }
  }

  const current = JSON.parse(read("artifacts/veroxa/docs/CURRENT_STATE.json")) as
    Record<string, any>;
  const authority = JSON.parse(read(AUTHORITY_RECORD)) as Record<string, any>;
  if (
    current.phase !== "restaurant_media_requirements_removal_followup_in_review" ||
    current.restaurantMediaRequirementsRemovalV1Candidate
      ?.observedCanonicalMain !== BASE_COMMIT ||
    current.restaurantMediaRequirementsRemovalV1Candidate
      ?.migration?.applied !== false ||
    current.restaurantMediaRequirementsRemovalV1Candidate
      ?.releaseBoundary?.followupMergeAuthorized !== false ||
    authority.state !== "source_followup_in_review" ||
    authority.candidate?.migrationAppliedToProduction !== false ||
    authority.candidate?.sitesPublished !== false ||
    authority.safety?.externalWriteAllowed !== false
  ) throw new Error("restaurant media follow-up source-only authority drifted");
}

export function assertRestaurantMediaRequirementsRemovalAttestableCheckout(
  githubSha: string,
): void {
  const head = gitOutput(["rev-parse", "HEAD"]);
  if (
    githubSha !== head ||
    worktreePaths("ACM").length > 0 ||
    worktreePaths("DRTUXB").length > 0
  ) {
    throw new Error(
      "restaurant media follow-up attestation requires the exact committed checkout with no worktree drift",
    );
  }
  assertRestaurantMediaRequirementsRemovalReconciliation();
}

export const restaurantMediaRequirementsRemovalMigration = MEDIA_MIGRATION;
export const restaurantMediaRequirementsRemovalAuthorityRecord = AUTHORITY_RECORD;
export const restaurantMediaRequirementsRemovalBaseCommit = BASE_COMMIT;
export const restaurantMediaRequirementsRemovalAllowedPaths = REQUIRED_PATHS;
export const restaurantMediaRequirementsRemovalSitesTreeSha256 =
  SITES_TREE_SHA256;
export const restaurantMediaRequirementsRemovalMigrationTreeSha256 =
  MIGRATION_TREE_SHA256;
