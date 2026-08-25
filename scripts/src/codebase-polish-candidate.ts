import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const ORIGINAL_BASE_COMMIT = "2e19d640d81192f11fbf2bf0e82b4b06ea0dcd41";
const BASE_COMMIT = "9ec9bd5851883f7bdf4035276bffe74e38764947";
const BASE_TREE = "e411bcf4f5baba5e0eeab0c6dfb9e4c7af76cb3b";
const HEAD_REF = "fix/veroxa-codebase-polish-20260825";

const REQUIRED_CHANGED_PATHS = [
  ".gitignore",
  "artifacts/veroxa/docs/ACTIVE_DOCS_INDEX.md",
  "artifacts/veroxa/docs/CURRENT_BUILD_STATUS.md",
  "artifacts/veroxa/docs/CURRENT_MILESTONE.md",
  "artifacts/veroxa/docs/PROJECT_CLEANUP_AND_POLISH_STATUS.md",
  "artifacts/veroxa/docs/RR_CHECKPOINT.md",
  "artifacts/veroxa/docs/VEROXA_CURRENT_MILESTONE.md",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-deployment-manifest.ts",
  "scripts/src/check-retired-source-removed.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/codebase-polish-candidate.ts",
  "scripts/src/generate-codebase-polish-attestation.ts",
  "scripts/src/generate-deployment-attestation-dispatch.ts",
] as const;

const RETIRED_PATHS = [
  ".replit",
  ".replitignore",
  "artifacts/api-server/.replit-artifact",
  "artifacts/mockup-sandbox",
  "artifacts/veroxa/docs/CURRENT_REPLIT_BUILD_STATUS.md",
  "artifacts/veroxa/docs/REPLIT_PROMPT_FILE_HYGIENE.md",
  "attached_assets",
  "replit.md",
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

function expectedDeletedPaths(): string[] {
  return gitPathList([
    "ls-tree",
    "-r",
    "--name-only",
    BASE_COMMIT,
    "--",
    ...RETIRED_PATHS,
  ]);
}

function samePaths(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length &&
    left.every((path, index) => path === right[index]);
}

function read(relativePath: string): string {
  return readFileSync(resolve(REPO_ROOT, relativePath), "utf8");
}

export function isCodebasePolishCandidate(): boolean {
  try {
    const head = gitOutput(["rev-parse", "HEAD"]);
    return reviewHeadForCheckout(head) !== null &&
      hasExactExecutionContext(head) &&
      changedPaths("D").includes(".replit") &&
      changedPaths("ACM").includes("scripts/src/codebase-polish-candidate.ts");
  } catch {
    return false;
  }
}

export function assertCodebasePolishCandidate(): void {
  const head = gitOutput(["rev-parse", "HEAD"]);
  if (!reviewHeadForCheckout(head) || !hasExactExecutionContext(head)) {
    throw new Error(
      "Codebase polish is not reconciled to exact PR #215 main or is outside its authorized checkout context",
    );
  }
  if (gitOutput(["rev-parse", `${BASE_COMMIT}^{tree}`]) !== BASE_TREE) {
    throw new Error("Codebase polish canonical PR #215 main base tree drifted");
  }

  const changed = changedPaths("ACM");
  const deleted = changedPaths("D");
  const forbidden = changedPaths("RTUXB");
  const expectedChanged = [...REQUIRED_CHANGED_PATHS].sort();
  const expectedDeleted = expectedDeletedPaths();
  if (!samePaths(changed, expectedChanged)) {
    throw new Error(
      `Codebase polish changed-path scope drifted: expected ${expectedChanged.length}, observed ${changed.length}`,
    );
  }
  if (!samePaths(deleted, expectedDeleted)) {
    throw new Error(
      `Codebase polish deletion scope drifted: expected ${expectedDeleted.length}, observed ${deleted.length}`,
    );
  }
  if (forbidden.length > 0) {
    throw new Error(
      `Codebase polish contains forbidden rename/type changes: ${forbidden.join(",")}`,
    );
  }

  for (const path of RETIRED_PATHS) {
    if (existsSync(resolve(REPO_ROOT, path))) {
      throw new Error(`Retired codebase-polish path returned: ${path}`);
    }
  }
  for (const path of [
    "artifacts/veroxa-sites/app",
    "artifacts/api-server/src",
    "supabase/migrations",
    "supabase/functions",
    "vercel.json",
  ]) {
    if (!existsSync(resolve(REPO_ROOT, path))) {
      throw new Error(`Required active path is missing: ${path}`);
    }
  }

  const workspace = read("pnpm-workspace.yaml");
  const lock = read("pnpm-lock.yaml");
  for (const marker of ["@replit/", "stripe-replit-sync", "mockup-sandbox"]) {
    if (workspace.includes(marker) || lock.includes(marker)) {
      throw new Error(`Retired dependency marker returned: ${marker}`);
    }
  }
  const sentinel = JSON.parse(read("vercel.json")) as Record<string, unknown>;
  if (
    sentinel.$schema !== "https://openapi.vercel.sh/vercel.json" ||
    JSON.stringify(sentinel.git) !== JSON.stringify({ deploymentEnabled: false }) ||
    JSON.stringify(Object.keys(sentinel).sort()) !== JSON.stringify(["$schema", "git"])
  ) {
    throw new Error("Vercel shutdown sentinel drifted during codebase polish");
  }
  const status = read(
    "artifacts/veroxa/docs/PROJECT_CLEANUP_AND_POLISH_STATUS.md",
  );
  for (const marker of [
    "fix/veroxa-codebase-polish-20260825",
    "not merged or deployed",
    "No Sites, Supabase, provider, scheduling, publishing, messaging",
  ]) {
    if (!status.includes(marker)) {
      throw new Error(`Codebase polish status marker missing: ${marker}`);
    }
  }
}

export function assertCodebasePolishAttestableCheckout(
  githubSha: string,
): void {
  const head = gitOutput(["rev-parse", "HEAD"]);
  if (githubSha !== head) {
    throw new Error("Codebase polish attestation must bind exact GITHUB_SHA");
  }
  assertCodebasePolishCandidate();
}

export function codebasePolishChangedPaths(): string[] {
  return [...changedPaths("ACM"), ...changedPaths("D")].sort();
}

export const codebasePolishBaseCommit = BASE_COMMIT;
export const codebasePolishBranch = HEAD_REF;
