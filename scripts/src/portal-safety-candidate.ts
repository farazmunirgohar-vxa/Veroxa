import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const PORTAL_SAFETY_BASE_COMMIT = "fb39d55a51ab43ec489d5fc8a20781690a740e32";

const PORTAL_SAFETY_REQUIRED_PATHS = [
  "artifacts/veroxa-sites/app/[...slug]/page.tsx",
  "artifacts/veroxa-sites/app/momo-client-data.ts",
  "artifacts/veroxa-sites/app/momo-client-portal.tsx",
  "artifacts/veroxa-sites/app/momo-operating-center.tsx",
  "artifacts/veroxa-sites/tests/momo-client-portal-safety.test.mjs",
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-deployment-manifest.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/generate-deployment-attestation-dispatch.ts",
  "scripts/src/generate-portal-safety-deployment-attestation.ts",
  "scripts/src/portal-safety-candidate.ts",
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

function candidateHead(): string | null {
  const head = gitOutput(["rev-parse", "HEAD"]);
  const parents = gitOutput(["rev-list", "--parents", "-n", "1", head])
    .split(/\s+/u);
  if (parents.length === 3 && parents[1] === PORTAL_SAFETY_BASE_COMMIT &&
      isAncestor(PORTAL_SAFETY_BASE_COMMIT, parents[2])) {
    const mergeTree = gitOutput(["rev-parse", `${head}^{tree}`]);
    const candidateTree = gitOutput(["rev-parse", `${parents[2]}^{tree}`]);
    return mergeTree === candidateTree ? parents[2] : null;
  }
  return isAncestor(PORTAL_SAFETY_BASE_COMMIT, head) && head !== PORTAL_SAFETY_BASE_COMMIT
    ? head
    : null;
}

export function isPortalSafetyCandidate(): boolean {
  try {
    const candidate = candidateHead();
    if (!candidate) return false;
    const changed = gitPathList([
      "diff",
      "--find-renames",
      "--name-only",
      "--diff-filter=ACM",
      `${PORTAL_SAFETY_BASE_COMMIT}...${candidate}`,
      "--",
    ]);
    return changed.length === PORTAL_SAFETY_REQUIRED_PATHS.length &&
      PORTAL_SAFETY_REQUIRED_PATHS.every((path) => changed.includes(path));
  } catch {
    return false;
  }
}

export function assertPortalSafetyCandidate(): void {
  const candidate = candidateHead();
  if (!candidate) {
    throw new Error("Portal-safety candidate is not rooted exactly at authority packet fb39d55a");
  }
  const changed = gitPathList([
    "diff",
    "--find-renames",
    "--name-only",
    "--diff-filter=ACM",
    `${PORTAL_SAFETY_BASE_COMMIT}...${candidate}`,
    "--",
  ]);
  const forbidden = gitPathList([
    "diff",
    "--find-renames",
    "--name-only",
    "--diff-filter=DRTUXB",
    `${PORTAL_SAFETY_BASE_COMMIT}...${candidate}`,
    "--",
  ]);
  const allowed = new Set<string>(PORTAL_SAFETY_REQUIRED_PATHS);
  const outOfScope = changed.filter((path) => !allowed.has(path));
  const missingRequired = PORTAL_SAFETY_REQUIRED_PATHS.filter(
    (path) => !changed.includes(path),
  );
  if (forbidden.length > 0) {
    throw new Error(
      `Portal-safety candidate contains forbidden delete/rename/type changes: ${forbidden.join(",")}`,
    );
  }
  if (outOfScope.length > 0) {
    throw new Error(
      `Portal-safety candidate escaped its exact allowlist: ${outOfScope.join(",")}`,
    );
  }
  if (missingRequired.length > 0) {
    throw new Error(
      `Portal-safety candidate is missing required portal or release-guard paths: ${missingRequired.join(",")}`,
    );
  }
}

export function assertPortalSafetyAttestableCheckout(githubSha: string): void {
  assertPortalSafetyCandidate();
  const checkoutSha = gitOutput(["rev-parse", "HEAD"]).toLowerCase();
  if (checkoutSha === PORTAL_SAFETY_BASE_COMMIT || githubSha !== checkoutSha) {
    throw new Error(
      "Portal-safety attestation requires GITHUB_SHA to equal the exact committed candidate checkout",
    );
  }
  const worktreeStatus = gitOutput([
    "status",
    "--porcelain=v1",
    "--untracked-files=all",
  ]);
  if (worktreeStatus.length > 0) {
    throw new Error(
      "Portal-safety attestation refuses an uncommitted or untracked checkout",
    );
  }
}

export const portalSafetyCandidateBaseCommit = PORTAL_SAFETY_BASE_COMMIT;
export const portalSafetyCandidateAllowedPaths = PORTAL_SAFETY_REQUIRED_PATHS;
