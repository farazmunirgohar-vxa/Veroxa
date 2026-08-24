import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const EDGE_MIRROR_PARITY_BASE_COMMIT =
  "fb39d55a51ab43ec489d5fc8a20781690a740e32";

const EDGE_MIRROR_PARITY_REQUIRED_PATHS = [
  "artifacts/veroxa-sites/supabase/functions/_shared/momo-content-ai-webhook-lifecycle-contract.ts",
  "artifacts/veroxa/docs/CURRENT_STATE.json",
  "package.json",
  "scripts/package.json",
  "scripts/src/authority-coherence.ts",
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-deployment-manifest.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-sites-only-deployment.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/check-supabase-source-mirrors.ts",
  "scripts/src/edge-mirror-parity-candidate.ts",
  "scripts/src/edge-mirror-parity.ts",
  "scripts/src/generate-deployment-attestation-dispatch.ts",
  "scripts/src/generate-edge-mirror-parity-attestation.ts",
  "scripts/src/supabase-source-mirror.ts",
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
  changed: string[];
  forbidden: string[];
};

function worktreePaths(diffFilter: string): string[] {
  const tracked = gitPathList([
    "diff",
    "--name-only",
    `--diff-filter=${diffFilter}`,
    "HEAD",
    "--",
  ]);
  if (diffFilter !== "ACM") return tracked;
  const untracked = gitPathList(["ls-files", "--others", "--exclude-standard"]);
  return [...new Set([...tracked, ...untracked])].sort();
}

function candidateContext(): CandidateContext | null {
  const head = gitOutput(["rev-parse", "HEAD"]);
  const parents = gitOutput(["rev-list", "--parents", "-n", "1", head]).split(
    /\s+/u,
  );
  let candidate = head;
  if (
    parents.length === 3 &&
    parents[1] === EDGE_MIRROR_PARITY_BASE_COMMIT &&
    isAncestor(EDGE_MIRROR_PARITY_BASE_COMMIT, parents[2] ?? "")
  ) {
    const mergeTree = gitOutput(["rev-parse", `${head}^{tree}`]);
    const candidateTree = gitOutput(["rev-parse", `${parents[2]}^{tree}`]);
    if (mergeTree !== candidateTree) return null;
    candidate = parents[2] ?? head;
  } else if (!isAncestor(EDGE_MIRROR_PARITY_BASE_COMMIT, head)) {
    return null;
  }

  const committedChanged =
    candidate === EDGE_MIRROR_PARITY_BASE_COMMIT
      ? []
      : gitPathList([
          "diff",
          "--find-renames",
          "--name-only",
          "--diff-filter=ACM",
          `${EDGE_MIRROR_PARITY_BASE_COMMIT}...${candidate}`,
          "--",
        ]);
  const committedForbidden =
    candidate === EDGE_MIRROR_PARITY_BASE_COMMIT
      ? []
      : gitPathList([
          "diff",
          "--find-renames",
          "--name-only",
          "--diff-filter=DRTUXB",
          `${EDGE_MIRROR_PARITY_BASE_COMMIT}...${candidate}`,
          "--",
        ]);
  const changed = [
    ...new Set([...committedChanged, ...worktreePaths("ACM")]),
  ].sort();
  if (changed.length === 0) return null;
  return {
    changed,
    forbidden: [
      ...new Set([...committedForbidden, ...worktreePaths("DRTUXB")]),
    ].sort(),
  };
}

export function isEdgeMirrorParityCandidate(): boolean {
  try {
    const context = candidateContext();
    return (
      context !== null &&
      context.changed.length === EDGE_MIRROR_PARITY_REQUIRED_PATHS.length &&
      EDGE_MIRROR_PARITY_REQUIRED_PATHS.every((path) =>
        context.changed.includes(path),
      )
    );
  } catch {
    return false;
  }
}

export function assertEdgeMirrorParityCandidate(): void {
  const context = candidateContext();
  if (!context) {
    throw new Error(
      "Edge-mirror-parity candidate is not rooted at the exact authority-coherence commit",
    );
  }
  const allowed = new Set<string>(EDGE_MIRROR_PARITY_REQUIRED_PATHS);
  const outOfScope = context.changed.filter((path) => !allowed.has(path));
  const missing = EDGE_MIRROR_PARITY_REQUIRED_PATHS.filter(
    (path) => !context.changed.includes(path),
  );
  if (context.forbidden.length > 0) {
    throw new Error(
      `Edge-mirror-parity candidate contains forbidden delete/rename/type changes: ${context.forbidden.join(",")}`,
    );
  }
  if (outOfScope.length > 0) {
    throw new Error(
      `Edge-mirror-parity candidate escaped its exact allowlist: ${outOfScope.join(",")}`,
    );
  }
  if (missing.length > 0) {
    throw new Error(
      `Edge-mirror-parity candidate is missing required mirror/guard paths: ${missing.join(",")}`,
    );
  }
}

export function assertEdgeMirrorParityAttestableCheckout(
  githubSha: string,
): void {
  assertEdgeMirrorParityCandidate();
  const checkoutSha = gitOutput(["rev-parse", "HEAD"]).toLowerCase();
  if (
    checkoutSha === EDGE_MIRROR_PARITY_BASE_COMMIT ||
    githubSha !== checkoutSha
  ) {
    throw new Error(
      "Edge-mirror-parity attestation requires GITHUB_SHA to equal the exact committed candidate checkout",
    );
  }
  const worktreeStatus = gitOutput([
    "status",
    "--porcelain=v1",
    "--untracked-files=all",
  ]);
  if (worktreeStatus.length > 0) {
    throw new Error(
      "Edge-mirror-parity attestation refuses an uncommitted or untracked checkout",
    );
  }
}

export const edgeMirrorParityBaseCommit = EDGE_MIRROR_PARITY_BASE_COMMIT;
export const edgeMirrorParityAllowedPaths = EDGE_MIRROR_PARITY_REQUIRED_PATHS;
