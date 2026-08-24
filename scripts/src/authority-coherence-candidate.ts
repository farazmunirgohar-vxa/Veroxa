import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const AUTHORITY_COHERENCE_BASE_COMMIT =
  "4e724606eb96cbf7b5ad338d8c23383a493dbca4";

const AUTHORITY_COHERENCE_REQUIRED_PATHS = [
  "AGENTS.md",
  "artifacts/veroxa/docs/ACTIVE_DOCS_INDEX.md",
  "artifacts/veroxa/docs/CHATGPT_SITES_MIGRATION_AND_SOURCE_OF_TRUTH.md",
  "artifacts/veroxa/docs/CURRENT_BUILD_STATUS.md",
  "artifacts/veroxa/docs/CURRENT_MILESTONE.md",
  "artifacts/veroxa/docs/CURRENT_STATE.json",
  "artifacts/veroxa/docs/README_CURRENT_STATE.md",
  "artifacts/veroxa/docs/RR_CHECKPOINT.md",
  "artifacts/veroxa/docs/VEROXA_CURRENT_MILESTONE.md",
  "artifacts/veroxa/docs/VEROXA_LOCKED_OPERATING_MEMORY.md",
  "scripts/src/authority-coherence-candidate.ts",
  "scripts/src/authority-coherence.ts",
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-deployment-manifest.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/generate-authority-coherence-attestation.ts",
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
  const commandArgs =
    separator < 0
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

type CandidateContext = {
  candidate: string;
  changed: string[];
  forbidden: string[];
};

function localChangedPaths(diffFilter: string): string[] {
  const tracked = gitPathList([
    "diff",
    "--name-only",
    `--diff-filter=${diffFilter}`,
    AUTHORITY_COHERENCE_BASE_COMMIT,
    "--",
  ]);
  if (diffFilter !== "ACM") return tracked;
  const untracked = gitPathList(["ls-files", "--others", "--exclude-standard"]);
  return [...new Set([...tracked, ...untracked])].sort();
}

function candidateContext(): CandidateContext | null {
  const head = gitOutput(["rev-parse", "HEAD"]);
  if (head === AUTHORITY_COHERENCE_BASE_COMMIT) {
    const changed = localChangedPaths("ACM");
    if (changed.length === 0) return null;
    return {
      candidate: head,
      changed,
      forbidden: localChangedPaths("DRTUXB"),
    };
  }

  const parents = gitOutput(["rev-list", "--parents", "-n", "1", head]).split(
    /\s+/u,
  );
  let candidate = head;
  if (
    parents.length === 3 &&
    parents[1] === AUTHORITY_COHERENCE_BASE_COMMIT &&
    isAncestor(AUTHORITY_COHERENCE_BASE_COMMIT, parents[2] ?? "")
  ) {
    const mergeTree = gitOutput(["rev-parse", `${head}^{tree}`]);
    const candidateTree = gitOutput(["rev-parse", `${parents[2]}^{tree}`]);
    if (mergeTree !== candidateTree) return null;
    candidate = parents[2] ?? head;
  } else if (!isAncestor(AUTHORITY_COHERENCE_BASE_COMMIT, head)) {
    return null;
  }

  return {
    candidate,
    changed: gitPathList([
      "diff",
      "--find-renames",
      "--name-only",
      "--diff-filter=ACM",
      `${AUTHORITY_COHERENCE_BASE_COMMIT}...${candidate}`,
      "--",
    ]),
    forbidden: gitPathList([
      "diff",
      "--find-renames",
      "--name-only",
      "--diff-filter=DRTUXB",
      `${AUTHORITY_COHERENCE_BASE_COMMIT}...${candidate}`,
      "--",
    ]),
  };
}

export function isAuthorityCoherenceCandidate(): boolean {
  try {
    const context = candidateContext();
    return (
      context !== null &&
      context.forbidden.length === 0 &&
      context.changed.length === AUTHORITY_COHERENCE_REQUIRED_PATHS.length &&
      AUTHORITY_COHERENCE_REQUIRED_PATHS.every((path) =>
        context.changed.includes(path),
      )
    );
  } catch {
    return false;
  }
}

export function assertAuthorityCoherenceCandidate(): void {
  const context = candidateContext();
  if (!context) {
    throw new Error(
      "Authority-coherence candidate is not rooted at exact merged PR #208 main",
    );
  }
  const allowed = new Set<string>(AUTHORITY_COHERENCE_REQUIRED_PATHS);
  const outOfScope = context.changed.filter((path) => !allowed.has(path));
  const missing = AUTHORITY_COHERENCE_REQUIRED_PATHS.filter(
    (path) => !context.changed.includes(path),
  );
  if (context.forbidden.length > 0) {
    throw new Error(
      `Authority-coherence candidate contains forbidden delete/rename/type changes: ${context.forbidden.join(",")}`,
    );
  }
  if (outOfScope.length > 0) {
    throw new Error(
      `Authority-coherence candidate escaped its source-only allowlist: ${outOfScope.join(",")}`,
    );
  }
  if (missing.length > 0) {
    throw new Error(
      `Authority-coherence candidate is missing required docs/guard paths: ${missing.join(",")}`,
    );
  }
}

export function assertAuthorityCoherenceAttestableCheckout(
  githubSha: string,
): void {
  assertAuthorityCoherenceCandidate();
  const checkoutSha = gitOutput(["rev-parse", "HEAD"]).toLowerCase();
  if (
    checkoutSha === AUTHORITY_COHERENCE_BASE_COMMIT ||
    githubSha !== checkoutSha
  ) {
    throw new Error(
      "Authority-coherence attestation requires GITHUB_SHA to equal the exact committed candidate checkout",
    );
  }
  const worktreeStatus = gitOutput([
    "status",
    "--porcelain=v1",
    "--untracked-files=all",
  ]);
  if (worktreeStatus.length > 0) {
    throw new Error(
      "Authority-coherence attestation refuses an uncommitted or untracked checkout",
    );
  }
}

export const authorityCoherenceBaseCommit = AUTHORITY_COHERENCE_BASE_COMMIT;
export const authorityCoherenceAllowedPaths =
  AUTHORITY_COHERENCE_REQUIRED_PATHS;
