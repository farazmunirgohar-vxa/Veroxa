import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const VER45_BASE_COMMIT = "afcbbeacb9fd95acad30fad2a374e5860978710c";

const VER45_REQUIRED_PATHS = [
  "artifacts/veroxa-sites/app/api/media/finalize/route.ts",
  "artifacts/veroxa-sites/app/momo-content-ai-lifecycle-bridge.ts",
  "artifacts/veroxa-sites/supabase/functions/_shared/bridge-public-key-transition.ts",
  "artifacts/veroxa-sites/supabase/functions/momo-content-ai-lifecycle/index.ts",
  "artifacts/veroxa-sites/tests/momo-bridge-key-isolation.test.mjs",
  "artifacts/veroxa-sites/tests/ver45-acceptance-proof-oracle.test.mjs",
  "artifacts/veroxa/docs/CURRENT_STATE.json",
  "artifacts/veroxa/docs/VEROXA_LIVE_STATUS_CLOSEOUT_20260823.json",
  "scripts/package.json",
  "scripts/src/check-chatgpt-sites-migration-source-truth-dispatch.ts",
  "scripts/src/check-deployment-manifest.ts",
  "scripts/src/check-rr-release-checkpoint-dispatch.ts",
  "scripts/src/check-sites-only-deployment-dispatch.ts",
  "scripts/src/check-supabase-migration-ledger-dispatch.ts",
  "scripts/src/generate-deployment-attestation-dispatch.ts",
  "scripts/src/generate-ver45-deployment-attestation.ts",
  "scripts/src/ver45-forward-candidate.ts",
  "supabase/functions/_shared/bridge-public-key-transition.ts",
  "supabase/functions/momo-content-ai-lifecycle/index.ts",
] as const;

const VER45_ALLOWED_PATHS = [
  ...VER45_REQUIRED_PATHS,
  "artifacts/veroxa-sites/app/api/internal/veroxa/acceptance-auth-proof/core.ts",
  "artifacts/veroxa-sites/app/api/media/finalize/core.ts",
  "artifacts/veroxa-sites/tests/momo-media-finalize-route.test.mjs",
  "artifacts/veroxa-sites/tests/veroxa-acceptance-auth-proof.test.mjs",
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
  if (parents.length === 3 && parents[1] === VER45_BASE_COMMIT &&
      isAncestor(VER45_BASE_COMMIT, parents[2])) {
    const mergeTree = gitOutput(["rev-parse", `${head}^{tree}`]);
    const candidateTree = gitOutput(["rev-parse", `${parents[2]}^{tree}`]);
    return mergeTree === candidateTree ? parents[2] : null;
  }
  return isAncestor(VER45_BASE_COMMIT, head) && head !== VER45_BASE_COMMIT
    ? head
    : null;
}

export function isVer45ForwardCandidate(): boolean {
  try {
    const candidate = candidateHead();
    if (!candidate) return false;
    const changed = gitPathList([
      "diff",
      "--find-renames",
      "--name-only",
      "--diff-filter=ACM",
      `${VER45_BASE_COMMIT}...${candidate}`,
      "--",
    ]);
    const allowed = new Set<string>(VER45_ALLOWED_PATHS);
    return VER45_REQUIRED_PATHS.every((path) => changed.includes(path)) &&
      changed.every((path) => allowed.has(path));
  } catch {
    return false;
  }
}

export function assertVer45ForwardCandidate(): void {
  const candidate = candidateHead();
  if (!candidate) {
    throw new Error("VER-45 forward candidate is not rooted exactly at merged PR #206");
  }
  const changed = gitPathList([
    "diff",
    "--find-renames",
    "--name-only",
    "--diff-filter=ACM",
    `${VER45_BASE_COMMIT}...${candidate}`,
    "--",
  ]);
  const forbidden = gitPathList([
    "diff",
    "--find-renames",
    "--name-only",
    "--diff-filter=DRTUXB",
    `${VER45_BASE_COMMIT}...${candidate}`,
    "--",
  ]);
  const allowed = new Set<string>(VER45_ALLOWED_PATHS);
  const outOfScope = changed.filter((path) => !allowed.has(path));
  const missingRequired = VER45_REQUIRED_PATHS.filter(
    (path) => !changed.includes(path),
  );
  if (forbidden.length > 0) {
    throw new Error(
      `VER-45 forward candidate contains forbidden delete/rename/type changes: ${forbidden.join(",")}`,
    );
  }
  if (outOfScope.length > 0) {
    throw new Error(
      `VER-45 forward candidate escaped its exact allowlist: ${outOfScope.join(",")}`,
    );
  }
  if (missingRequired.length > 0) {
    throw new Error(
      `VER-45 forward candidate is missing required bridge-repair, proof-oracle, status, or release-guard paths: ${missingRequired.join(",")}`,
    );
  }
  const releaseManifestChanged = changed.includes("scripts/src/release-manifest.ts");
  if (releaseManifestChanged) {
    throw new Error(
      "VER-45 must preserve the merged PR #206 release-manifest implementation unchanged",
    );
  }
}

export const ver45ForwardCandidateBaseCommit = VER45_BASE_COMMIT;
export const ver45ForwardCandidateAllowedPaths = VER45_ALLOWED_PATHS;
