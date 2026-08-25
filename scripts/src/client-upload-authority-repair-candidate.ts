import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const BASE_COMMIT = "fdff6e4a83a84b177af7747692003de13ddfd1cf";
const BASE_TREE = "42f19ef8b00635450bcb11e7a207e29486800b8e";
const HEAD_REF = "fix/client-upload-authority-message-20260825";

const REQUIRED_CHANGED_PATHS = [
  "AGENTS.md",
  "artifacts/veroxa-sites/app/momo-client-data.ts",
  "artifacts/veroxa-sites/app/momo-client-portal.tsx",
  "artifacts/veroxa-sites/tests/momo-client-media-portal.test.mjs",
  "artifacts/veroxa-sites/tests/momo-client-media-upload.test.mjs",
  "artifacts/veroxa/docs/ACTIVE_DOCS_INDEX.md",
  "artifacts/veroxa/docs/CURRENT_BUILD_STATUS.md",
  "artifacts/veroxa/docs/CURRENT_MILESTONE.md",
  "artifacts/veroxa/docs/RR_CHECKPOINT.md",
  "artifacts/veroxa/docs/VEROXA_CURRENT_MILESTONE.md",
  "artifacts/veroxa/docs/VEROXA_LOCKED_OPERATING_MEMORY.md",
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-deployment-manifest.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-momo-operating-contract.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/client-upload-authority-repair-candidate.ts",
  "scripts/src/generate-client-upload-authority-repair-attestation.ts",
  "scripts/src/generate-deployment-attestation-dispatch.ts",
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

function hasExactLinearAncestry(head: string, base: string): boolean {
  try {
    if (head === base || gitOutput(["merge-base", base, head]) !== base) {
      return false;
    }
    return gitOutput(["rev-list", "--parents", `${base}..${head}`])
      .split("\n")
      .filter(Boolean)
      .every((line) => line.trim().split(/\s+/u).length === 2);
  } catch {
    return false;
  }
}

function reviewHeadForCheckout(head: string): string | null {
  if (hasExactLinearAncestry(head, BASE_COMMIT)) return head;
  const parents = commitParents(head);
  const reviewHead = parents[1] ?? "";
  if (
    parents.length === 2 &&
    parents[0] === BASE_COMMIT &&
    hasExactLinearAncestry(reviewHead, BASE_COMMIT) &&
    gitOutput(["rev-parse", `${head}^{tree}`]) ===
      gitOutput(["rev-parse", `${reviewHead}^{tree}`])
  ) {
    return reviewHead;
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
    return /^refs\/pull\/\d+\/merge$/u.test(ref) && sha === head &&
      baseRef === "main" && headRef === HEAD_REF;
  }
  return (eventName === "push" || eventName === "workflow_dispatch") &&
    ref === "refs/heads/main" && sha === head && !baseRef && !headRef;
}

function changedPaths(diffFilter: string): string[] {
  const tracked = gitPathList([
    "diff",
    "--find-renames",
    "--name-only",
    `--diff-filter=${diffFilter}`,
    BASE_COMMIT,
    "--",
  ]);
  if (diffFilter !== "ACM") return tracked;
  const untracked = gitPathList(["ls-files", "--others", "--exclude-standard"]);
  return [...new Set([...tracked, ...untracked])].sort();
}

function samePaths(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length &&
    left.every((path, index) => path === right[index]);
}

function read(relativePath: string): string {
  return readFileSync(resolve(REPO_ROOT, relativePath), "utf8");
}

export function isClientUploadAuthorityRepairCandidate(): boolean {
  try {
    const head = gitOutput(["rev-parse", "HEAD"]);
    return reviewHeadForCheckout(head) !== null &&
      hasExactExecutionContext(head) &&
      changedPaths("ACM").includes(
        "scripts/src/client-upload-authority-repair-candidate.ts",
      );
  } catch {
    return false;
  }
}

export function assertClientUploadAuthorityRepairCandidate(): void {
  const head = gitOutput(["rev-parse", "HEAD"]);
  if (!reviewHeadForCheckout(head) || !hasExactExecutionContext(head)) {
    throw new Error(
      "Client upload authority repair is outside its exact main-rooted checkout context",
    );
  }
  if (gitOutput(["rev-parse", `${BASE_COMMIT}^{tree}`]) !== BASE_TREE) {
    throw new Error("Client upload authority repair canonical main base tree drifted");
  }
  const changed = changedPaths("ACM");
  const forbidden = changedPaths("DRTUXB");
  const expected = [...REQUIRED_CHANGED_PATHS].sort();
  if (!samePaths(changed, expected)) {
    throw new Error(
      `Client upload authority repair path scope drifted: expected ${expected.length}, observed ${changed.length}`,
    );
  }
  if (forbidden.length > 0) {
    throw new Error(
      `Client upload authority repair contains forbidden delete/rename/type changes: ${forbidden.join(",")}`,
    );
  }

  const data = read("artifacts/veroxa-sites/app/momo-client-data.ts");
  for (const marker of [
    "MomoClientMediaCurrentOfferingAuthorityError",
    'readonly code = "media_current_offering_owner_authority_required"',
    'begun.error?.code === "22023"',
    'begun.error.message === "invalid_media_upload_session_request"',
    '"represents_current_restaurant_offering"',
    "requestCanOnlyFailSharedValidationForOwnerAuthority",
    "!input.expiresAt",
  ]) {
    if (!data.includes(marker)) {
      throw new Error(`Client upload authority adapter marker missing: ${marker}`);
    }
  }

  const portal = read("artifacts/veroxa-sites/app/momo-client-portal.tsx");
  for (const marker of [
    "MEDIA_UPLOAD_OWNER_AUTHORITY_MESSAGE",
    "No image was saved.",
    "verified restaurant-owner account",
    "MomoClientMediaCurrentOfferingAuthorityError",
    'restaurantAssociation: "represents_current_restaurant_offering"',
    '"instagram",\n  "facebook",\n  "google_business"',
  ]) {
    if (!portal.includes(marker)) {
      throw new Error(`Client upload authority portal marker missing: ${marker}`);
    }
  }
  const ownerMessage = portal.match(
    /const MEDIA_UPLOAD_OWNER_AUTHORITY_MESSAGE =\s*"([^"]+)"/u,
  )?.[1] ?? "";
  if (/try again|Confirm and upload again/iu.test(ownerMessage)) {
    throw new Error("Client upload authority message must remain non-retryable");
  }

  const uploadTests = read(
    "artifacts/veroxa-sites/tests/momo-client-media-upload.test.mjs",
  );
  const portalTests = read(
    "artifacts/veroxa-sites/tests/momo-client-media-portal.test.mjs",
  );
  for (const marker of [
    "current-offering intake reports missing owner authority before storage",
    "ambiguous current-offering validation failures stay generic",
    "non-offering session failures do not disclose owner authority",
    "calls.upload.length, 0",
    "calls.finalize.length, 0",
  ]) {
    if (!uploadTests.includes(marker)) {
      throw new Error(`Client upload authority test marker missing: ${marker}`);
    }
  }
  for (const marker of [
    "current-offering authority rejection is explicit and non-retryable",
    "No image was saved",
  ]) {
    if (!portalTests.includes(marker)) {
      throw new Error(`Client upload authority portal-test marker missing: ${marker}`);
    }
  }

  const status = read("artifacts/veroxa/docs/CURRENT_BUILD_STATUS.md");
  for (const marker of [
    HEAD_REF,
    BASE_COMMIT,
    "No image bytes reached Storage",
    "real-owner gate remains unchanged",
    "independent exact-head review route",
  ]) {
    if (!status.includes(marker)) {
      throw new Error(`Client upload authority status marker missing: ${marker}`);
    }
  }
}

export function assertClientUploadAuthorityRepairAttestableCheckout(
  githubSha: string,
): void {
  const head = gitOutput(["rev-parse", "HEAD"]);
  if (githubSha !== head) {
    throw new Error("Client upload authority attestation must bind exact GITHUB_SHA");
  }
  assertClientUploadAuthorityRepairCandidate();
}

export function clientUploadAuthorityRepairChangedPaths(): string[] {
  return changedPaths("ACM");
}

export const clientUploadAuthorityRepairBaseCommit = BASE_COMMIT;
export const clientUploadAuthorityRepairBranch = HEAD_REF;
