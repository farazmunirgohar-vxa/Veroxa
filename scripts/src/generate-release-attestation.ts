import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  resolveAttestationGitIdentity,
  type AttestationGitReader,
} from "./release-attestation-core";
import { parseReleaseContract } from "./release-controller";
import { parseReleaseLedgerTailCommitment } from "./release-ledger";

const root = resolve(import.meta.dirname, "../..");
const runGit = (args: string[]): string =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const runGitBuffer = (args: string[]): Buffer =>
  execFileSync("git", args, { cwd: root });
const gitReader: AttestationGitReader = {
  revParse: (ref) => runGit(["rev-parse", ref]),
  commitParents: (ref) =>
    runGit(["rev-list", "--parents", "-n", "1", ref]).split(/\s+/).slice(1),
};
const sha256 = (value: Buffer | string): string =>
  createHash("sha256").update(value).digest("hex");
const readAt = (commit: string, path: string): Buffer =>
  runGitBuffer(["show", `${commit}:${path}`]);
const trackedFilesAt = (commit: string, prefix: string): string[] => {
  const output = runGitBuffer([
    "ls-tree",
    "-r",
    "-z",
    "--name-only",
    commit,
    "--",
    prefix,
  ]);
  return output.toString("utf8").split("\0").filter(Boolean).sort();
};
const treeDigestAt = (commit: string, files: string[]): string => {
  const hash = createHash("sha256");
  for (const path of files) {
    hash.update(path);
    hash.update("\0");
    hash.update(readAt(commit, path));
    hash.update("\0");
  }
  return hash.digest("hex");
};

const eventPath = process.env.GITHUB_EVENT_PATH;
const event: unknown = eventPath
  ? JSON.parse(readFileSync(eventPath, "utf8"))
  : null;
const git = resolveAttestationGitIdentity(gitReader, {
  eventName: process.env.GITHUB_EVENT_NAME || null,
  event,
  ref: process.env.GITHUB_REF || null,
  headRef: process.env.GITHUB_HEAD_REF || null,
  baseRef: process.env.GITHUB_BASE_REF || null,
});

const contractPath = "artifacts/veroxa/docs/release/CURRENT_RELEASE.json";
const contractBytes = readAt(git.candidateHead, contractPath);
const contract = parseReleaseContract(
  JSON.parse(contractBytes.toString("utf8")),
);
const ledgerCheckpointInput = process.env.VEROXA_LEDGER_CHECKPOINT_INPUT;
if (!ledgerCheckpointInput) {
  throw new Error(
    "VEROXA_LEDGER_CHECKPOINT_INPUT is required; validate the live ledger before attesting.",
  );
}
const ledgerTail = parseReleaseLedgerTailCommitment(
  JSON.parse(readFileSync(ledgerCheckpointInput, "utf8")),
);
if (
  ledgerTail.releaseId !== contract.releaseId ||
  ledgerTail.issueNumber !== contract.mutableStateAuthority.issueNumber
) {
  throw new Error(
    "Validated ledger tail does not belong to the candidate release contract.",
  );
}
if (!ledgerTail.candidateHead || ledgerTail.status === "BLOCKED") {
  throw new Error(
    "Deployment attestation requires a non-blocked ledger with an exact candidate head.",
  );
}
if (
  git.eventName === "pull_request" &&
  ledgerTail.candidateHead !== git.candidateHead
) {
  throw new Error(
    "Validated ledger tail candidate does not match the pull-request head.",
  );
}
const sitesFiles = trackedFilesAt(git.candidateHead, "artifacts/veroxa-sites");
const rootMigrationFiles = trackedFilesAt(
  git.candidateHead,
  "supabase/migrations",
);
const sitesMigrationFiles = trackedFilesAt(
  git.candidateHead,
  "artifacts/veroxa-sites/supabase/migrations",
);
const rootMigrationTree = runGit([
  "rev-parse",
  `${git.candidateHead}:supabase/migrations`,
]);
const sitesMigrationTree = runGit([
  "rev-parse",
  `${git.candidateHead}:artifacts/veroxa-sites/supabase/migrations`,
]);
if (rootMigrationTree !== sitesMigrationTree) {
  throw new Error(
    "Cannot attest a candidate with mismatched Supabase migration trees.",
  );
}

const status = runGit(["status", "--porcelain"]);
const attestation = {
  schemaVersion: 2,
  recordKind: "veroxa_release_attestation",
  generatedAt: new Date().toISOString(),
  release: {
    releaseId: contract.releaseId,
    ledger: contract.mutableStateAuthority.url,
    contractPath,
    contractSha256: sha256(contractBytes),
    ledgerTail,
  },
  git: {
    candidateHead: git.candidateHead,
    candidateTree: git.candidateTree,
    baseCommit: git.baseCommit,
    baseTree: git.baseTree,
    checkoutCommit: git.checkoutCommit,
    checkoutTree: git.checkoutTree,
    integrationParentsVerified: git.integrationParentsVerified,
    ref: git.ref,
    headRef: git.headRef,
    baseRef: git.baseRef,
    eventName: git.eventName,
    cleanCheckout: status.length === 0,
  },
  sources: {
    sites: {
      fileCount: sitesFiles.length,
      gitTree: runGit([
        "rev-parse",
        `${git.candidateHead}:artifacts/veroxa-sites`,
      ]),
      sha256: treeDigestAt(git.candidateHead, sitesFiles),
    },
    rootMigrations: {
      fileCount: rootMigrationFiles.length,
      gitTree: rootMigrationTree,
      sha256: treeDigestAt(git.candidateHead, rootMigrationFiles),
    },
    sitesMigrations: {
      fileCount: sitesMigrationFiles.length,
      gitTree: sitesMigrationTree,
      sha256: treeDigestAt(git.candidateHead, sitesMigrationFiles),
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
  console.log(
    `PASS: wrote candidate ${git.candidateHead} attestation with checkout ${git.checkoutCommit} to ${output}.`,
  );
} else {
  process.stdout.write(serialized);
}
