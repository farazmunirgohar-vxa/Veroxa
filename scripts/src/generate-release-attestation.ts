import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseReleaseContract } from "./release-controller";
import { supabaseSourceMirrorFailures } from "./supabase-source-mirror";

const root = resolve(import.meta.dirname, "../..");
const runGit = (args: string[]): string =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const read = (path: string): Buffer => readFileSync(resolve(root, path));
const sha256 = (value: Buffer | string): string =>
  createHash("sha256").update(value).digest("hex");
const trackedFiles = (prefix: string): string[] => {
  const output = execFileSync("git", ["ls-files", "-z", "--", prefix], {
    cwd: root,
  });
  return output
    .toString("utf8")
    .split("\0")
    .filter(Boolean)
    .sort();
};
const treeDigest = (files: string[]): string => {
  const hash = createHash("sha256");
  for (const path of files) {
    hash.update(path);
    hash.update("\0");
    hash.update(read(path));
    hash.update("\0");
  }
  return hash.digest("hex");
};

const contractPath = "artifacts/veroxa/docs/release/CURRENT_RELEASE.json";
const contractBytes = read(contractPath);
const contract = parseReleaseContract(JSON.parse(contractBytes.toString("utf8")));
const mirrorFailures = supabaseSourceMirrorFailures();
if (mirrorFailures.length > 0) {
  throw new Error(`Cannot attest mismatched Supabase mirrors:\n- ${mirrorFailures.join("\n- ")}`);
}

const sitesFiles = trackedFiles("artifacts/veroxa-sites");
const rootMigrationFiles = trackedFiles("supabase/migrations");
const sitesMigrationFiles = trackedFiles("artifacts/veroxa-sites/supabase/migrations");
const status = runGit(["status", "--porcelain"]);
const attestation = {
  schemaVersion: 1,
  recordKind: "veroxa_release_attestation",
  generatedAt: new Date().toISOString(),
  release: {
    releaseId: contract.releaseId,
    ledger: contract.mutableStateAuthority.url,
    contractPath,
    contractSha256: sha256(contractBytes),
  },
  git: {
    commit: runGit(["rev-parse", "HEAD"]),
    tree: runGit(["rev-parse", "HEAD^{tree}"]),
    ref: process.env.GITHUB_REF || null,
    eventName: process.env.GITHUB_EVENT_NAME || null,
    cleanCheckout: status.length === 0,
  },
  sources: {
    sites: {
      fileCount: sitesFiles.length,
      sha256: treeDigest(sitesFiles),
    },
    rootMigrations: {
      fileCount: rootMigrationFiles.length,
      sha256: treeDigest(rootMigrationFiles),
    },
    sitesMigrations: {
      fileCount: sitesMigrationFiles.length,
      sha256: treeDigest(sitesMigrationFiles),
    },
    supabaseMirrorsExact: true,
  },
  review: contract.review,
  authorityContract: contract.authorityContract,
  externalActionLocks: contract.externalActionLocks,
};

const serialized = `${JSON.stringify(attestation, null, 2)}\n`;
const output = process.env.VEROXA_ATTESTATION_OUTPUT;
if (output) {
  writeFileSync(output, serialized, { encoding: "utf8", mode: 0o600 });
  console.log(`PASS: wrote exact-commit release attestation to ${output}.`);
} else {
  process.stdout.write(serialized);
}
