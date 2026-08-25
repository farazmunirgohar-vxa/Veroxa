import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const ORIGINAL_BASE_COMMIT = "2e19d640d81192f11fbf2bf0e82b4b06ea0dcd41";
const BASE_COMMIT = "30352470c4b6a2343d47c981138dc7f155122313";
const BASE_TREE = "3b3002fb55d1adc97ff6382e68b9a41d37a62d3a";
const HEAD_REF = "feature/momo-ready-outcome-review-20260824";

const REQUIRED_CHANGED_PATHS = [
  "AGENTS.md",
  "artifacts/veroxa-sites/app/globals.css",
  "artifacts/veroxa-sites/app/momo-media-ai-contract.ts",
  "artifacts/veroxa-sites/app/momo-operating-center.tsx",
  "artifacts/veroxa-sites/tests/momo-media-ai-ui-contract.test.mjs",
  "artifacts/veroxa-sites/tests/momo-owner-ready-workflow-v3.test.mjs",
  "artifacts/veroxa-sites/tests/momo-ready-team-review.test.mjs",
  "artifacts/veroxa-sites/tests/momo-v2-team-surface.test.mjs",
  "artifacts/veroxa-sites/tests/momo-veroxa-ready-preparation-v4.test.mjs",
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
  "scripts/src/generate-deployment-attestation-dispatch.ts",
  "scripts/src/generate-ready-outcome-review-attestation.ts",
  "scripts/src/ready-outcome-review-candidate.ts",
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
    if (
      head === base ||
      gitOutput(["merge-base", base, head]) !== base
    ) {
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

function isReconciledReviewHead(head: string): boolean {
  const parents = commitParents(head);
  return parents.length === 2 &&
    parents[1] === BASE_COMMIT &&
    hasExactLinearAncestry(parents[0] ?? "", ORIGINAL_BASE_COMMIT) &&
    gitOutput(["merge-base", BASE_COMMIT, head]) === BASE_COMMIT;
}

function reviewHeadForCheckout(head: string): string | null {
  if (hasExactLinearAncestry(head, BASE_COMMIT) || isReconciledReviewHead(head)) {
    return head;
  }
  const parents = commitParents(head);
  const reviewHead = parents[1] ?? "";
  if (
    parents.length === 2 &&
    parents[0] === BASE_COMMIT &&
    (hasExactLinearAncestry(reviewHead, BASE_COMMIT) ||
      isReconciledReviewHead(reviewHead)) &&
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

export function isReadyOutcomeReviewCandidate(): boolean {
  try {
    const head = gitOutput(["rev-parse", "HEAD"]);
    return reviewHeadForCheckout(head) !== null &&
      hasExactExecutionContext(head) &&
      changedPaths("ACM").includes(
        "scripts/src/ready-outcome-review-candidate.ts",
      );
  } catch {
    return false;
  }
}

export function assertReadyOutcomeReviewCandidate(): void {
  const head = gitOutput(["rev-parse", "HEAD"]);
  if (!reviewHeadForCheckout(head) || !hasExactExecutionContext(head)) {
    throw new Error(
      "Ready outcome review is not reconciled to exact PR #216 main or is outside its authorized checkout context",
    );
  }
  if (gitOutput(["rev-parse", `${BASE_COMMIT}^{tree}`]) !== BASE_TREE) {
    throw new Error("Ready outcome review canonical PR #216 main base tree drifted");
  }
  const changed = changedPaths("ACM");
  const forbidden = changedPaths("DRTUXB");
  const expected = [...REQUIRED_CHANGED_PATHS].sort();
  if (!samePaths(changed, expected)) {
    throw new Error(
      `Ready outcome review path scope drifted: expected ${expected.length}, observed ${changed.length}`,
    );
  }
  if (forbidden.length > 0) {
    throw new Error(
      `Ready outcome review contains forbidden delete/rename/type changes: ${forbidden.join(",")}`,
    );
  }
  for (const path of [
    "artifacts/veroxa-sites/app",
    "artifacts/veroxa-sites/tests",
    "supabase/migrations",
    "supabase/functions",
    "vercel.json",
  ]) {
    if (!existsSync(resolve(REPO_ROOT, path))) {
      throw new Error(`Required active path is missing: ${path}`);
    }
  }

  const contract = read("artifacts/veroxa-sites/app/momo-media-ai-contract.ts");
  for (const marker of [
    "momoReadySourceFormatLabel",
    "momoReadySeoFilename",
    "Verified private output",
    "Original preserved",
  ]) {
    if (!contract.includes(marker)) {
      throw new Error(`Ready media outcome contract marker missing: ${marker}`);
    }
  }
  const ui = read("artifacts/veroxa-sites/app/momo-operating-center.tsx");
  const card = ui.slice(
    ui.indexOf("function VeroxaReadyPackageCard"),
    ui.indexOf("function ContentPanel"),
  );
  for (const marker of [
    "Original and Veroxa edited images",
    "readyImageVersions.map",
    "SEO-ready image filename",
    "link.download = seoReadyFilename",
    "momoReadySourceFormatLabel",
  ]) {
    if (!card.includes(marker)) {
      throw new Error(`Ready outcome UI marker missing: ${marker}`);
    }
  }
  for (const marker of [
    "Untouched JPEG",
    "Media visual assessment",
    "Immutable audit evidence",
    "output_payload.internalMediaTags",
  ]) {
    if (card.includes(marker)) {
      throw new Error(`Backend or inaccurate Ready detail returned: ${marker}`);
    }
  }

  const status = read("artifacts/veroxa/docs/CURRENT_BUILD_STATUS.md");
  for (const marker of [
    "feature/momo-ready-outcome-review-20260824",
    "PR #217",
    "external-action locks remain closed",
  ]) {
    if (!status.includes(marker)) {
      throw new Error(`Ready outcome status marker missing: ${marker}`);
    }
  }
}

export function assertReadyOutcomeReviewAttestableCheckout(
  githubSha: string,
): void {
  const head = gitOutput(["rev-parse", "HEAD"]);
  if (githubSha !== head) {
    throw new Error("Ready outcome attestation must bind exact GITHUB_SHA");
  }
  assertReadyOutcomeReviewCandidate();
}

export function readyOutcomeReviewChangedPaths(): string[] {
  return changedPaths("ACM");
}

export const readyOutcomeReviewBaseCommit = BASE_COMMIT;
export const readyOutcomeReviewBranch = HEAD_REF;
