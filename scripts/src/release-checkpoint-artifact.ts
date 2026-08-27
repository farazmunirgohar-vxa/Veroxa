import {
  parseReleaseCheckpointAdmission,
  type ReleaseCheckpointAdmission,
} from "./release-checkpoint";
import { releaseStages } from "./release-controller";
import {
  parseReleaseLedgerTailCommitment,
  type ReleaseLedgerTailCommitment,
} from "./release-ledger";

export const durableCheckpointArtifactPrefix =
  "veroxa-release-checkpoint-v1" as const;

export interface ReleaseCheckpointEnvelope {
  schemaVersion: 3;
  recordKind: "veroxa_release_checkpoint";
  generatedAt: string;
  releaseId: string;
  ledgerUrl: string;
  contractPath: string;
  contractSha256: string;
  ledgerTail: ReleaseLedgerTailCommitment;
  admission: ReleaseCheckpointAdmission;
  git: {
    releaseCandidateHead: string;
    candidateHead: string;
    candidateTree: string;
    baseCommit: string | null;
    baseTree: string | null;
    checkoutCommit: string;
    checkoutTree: string;
    ref: string;
    headRef: string;
    baseRef: string;
    eventName: string;
    integrationParentsVerified: boolean;
    cleanCheckout: boolean;
  };
  sources: {
    sites: CheckpointSourceDigest;
    rootMigrations: CheckpointSourceDigest;
    sitesMigrations: CheckpointSourceDigest;
    supabaseMirrorsExact: true;
  };
  review: Record<string, unknown>;
  authorityContract: Record<string, unknown>;
  externalActionLocks: Record<string, unknown>;
}

interface CheckpointSourceDigest {
  fileCount: number;
  gitTree: string;
  sha256: string;
}

export const assertReleaseCheckpointPostmergeIdentity = (input: {
  releaseId: string;
  ledgerUrl: string;
  ledgerTail: ReleaseLedgerTailCommitment;
  admission: ReleaseCheckpointAdmission;
  checkoutCommit: string;
}): void => {
  const { releaseId, ledgerUrl, ledgerTail, admission, checkoutCommit } =
    input;
  const binding = admission.postmergeBinding;
  if (
    admission.admissionClass !== "postmerge_evidence" ||
    binding === null
  ) {
    throw new Error("postmerge checkpoint lacks its typed merge binding.");
  }
  if (binding.kind === "exact_integration") {
    if (
      ledgerTail.mergeCommit !== admission.integrationCommit ||
      admission.integrationCommit !== checkoutCommit
    ) {
      throw new Error("postmerge checkpoint gate identity is invalid.");
    }
    return;
  }
  if (
    admission.schemaVersion !== 3 ||
    releaseId !== "release-controller-v1-20260826" ||
    ledgerUrl !==
      "https://github.com/farazmunirgohar-vxa/Veroxa/issues/222" ||
    ledgerTail.issueNumber !== 222 ||
    admission.repository !== "farazmunirgohar-vxa/Veroxa" ||
    admission.pullRequestNumber !== 223 ||
    binding.releaseId !== releaseId ||
    binding.issueNumber !== ledgerTail.issueNumber ||
    binding.pullRequestNumber !== admission.pullRequestNumber ||
    binding.historicalMergeCommit !== ledgerTail.mergeCommit ||
    binding.descendantCommit !== admission.integrationCommit ||
    binding.descendantCommit !== admission.workflowHead ||
    binding.descendantCommit !== checkoutCommit ||
    binding.historicalMergeCommit === binding.descendantCommit ||
    binding.ancestorVerified !== true
  ) {
    throw new Error(
      "one-time controller-install checkpoint binding is not exact.",
    );
  }
};

const sha256Pattern = /^[a-f0-9]{64}$/;
const commitPattern = /^[a-f0-9]{40}$/;
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const exactKeys = (
  value: Record<string, unknown>,
  expected: readonly string[],
  path: string,
): void => {
  const keys = new Set(expected);
  for (const key of Object.keys(value)) {
    if (!keys.has(key)) throw new Error(`${path}.${key} is not supported.`);
  }
  for (const key of expected) {
    if (!(key in value)) throw new Error(`${path}.${key} is required.`);
  }
};

const stringAt = (value: unknown, path: string): string => {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${path} must be a non-empty string.`);
  }
  return value;
};

export function parseReleaseCheckpointEnvelope(
  value: unknown,
): ReleaseCheckpointEnvelope {
  if (!isObject(value)) {
    throw new Error("release checkpoint artifact must be an object.");
  }
  exactKeys(
    value,
    [
      "schemaVersion",
      "recordKind",
      "generatedAt",
      "release",
      "git",
      "admission",
      "sources",
      "review",
      "authorityContract",
      "externalActionLocks",
    ],
    "checkpoint",
  );
  if (value.schemaVersion !== 3) {
    throw new Error("release checkpoint artifact schemaVersion must be 3.");
  }
  if (value.recordKind !== "veroxa_release_checkpoint") {
    throw new Error(
      "release checkpoint artifact recordKind must be veroxa_release_checkpoint.",
    );
  }
  const generatedAt = stringAt(value.generatedAt, "checkpoint.generatedAt");
  if (Number.isNaN(Date.parse(generatedAt))) {
    throw new Error("release checkpoint generatedAt is invalid.");
  }
  if (!isObject(value.release)) {
    throw new Error("release checkpoint release block is missing.");
  }
  exactKeys(
    value.release,
    ["releaseId", "ledger", "contractPath", "contractSha256", "ledgerTail"],
    "checkpoint.release",
  );
  const releaseId = stringAt(
    value.release.releaseId,
    "checkpoint.release.releaseId",
  );
  const contractSha256 = stringAt(
    value.release.contractSha256,
    "checkpoint.release.contractSha256",
  );
  if (!sha256Pattern.test(contractSha256)) {
    throw new Error("release checkpoint contract digest is malformed.");
  }
  const ledgerUrl = stringAt(value.release.ledger, "checkpoint.release.ledger");
  if (!ledgerUrl.startsWith("https://github.com/")) {
    throw new Error("release checkpoint ledger URL is not canonical HTTPS.");
  }
  const contractPath = stringAt(
    value.release.contractPath,
    "checkpoint.release.contractPath",
  );
  if (contractPath !== "artifacts/veroxa/docs/release/CURRENT_RELEASE.json") {
    throw new Error("release checkpoint contract path is not canonical.");
  }
  const ledgerTail = parseReleaseLedgerTailCommitment(value.release.ledgerTail);
  const admission = parseReleaseCheckpointAdmission(value.admission);
  if (!isObject(value.git)) {
    throw new Error("release checkpoint Git block is missing.");
  }
  exactKeys(
    value.git,
    [
      "releaseCandidateHead",
      "candidateHead",
      "candidateTree",
      "baseCommit",
      "baseTree",
      "checkoutCommit",
      "checkoutTree",
      "integrationParentsVerified",
      "ref",
      "headRef",
      "baseRef",
      "eventName",
      "cleanCheckout",
    ],
    "checkpoint.git",
  );
  if (
    typeof value.git.integrationParentsVerified !== "boolean" ||
    value.git.cleanCheckout !== true
  ) {
    throw new Error("release checkpoint Git verification flags are invalid.");
  }
  const git = {
    releaseCandidateHead: stringAt(
      value.git.releaseCandidateHead,
      "checkpoint.git.releaseCandidateHead",
    ),
    candidateHead: stringAt(
      value.git.candidateHead,
      "checkpoint.git.candidateHead",
    ),
    candidateTree: stringAt(
      value.git.candidateTree,
      "checkpoint.git.candidateTree",
    ),
    baseCommit:
      value.git.baseCommit === null
        ? null
        : stringAt(value.git.baseCommit, "checkpoint.git.baseCommit"),
    baseTree:
      value.git.baseTree === null
        ? null
        : stringAt(value.git.baseTree, "checkpoint.git.baseTree"),
    checkoutCommit: stringAt(
      value.git.checkoutCommit,
      "checkpoint.git.checkoutCommit",
    ),
    checkoutTree: stringAt(
      value.git.checkoutTree,
      "checkpoint.git.checkoutTree",
    ),
    ref: stringAt(value.git.ref, "checkpoint.git.ref"),
    headRef: stringAt(value.git.headRef, "checkpoint.git.headRef"),
    baseRef: stringAt(value.git.baseRef, "checkpoint.git.baseRef"),
    eventName: stringAt(value.git.eventName, "checkpoint.git.eventName"),
    integrationParentsVerified: value.git.integrationParentsVerified,
    cleanCheckout: true as const,
  };
  for (const [path, commit] of [
    ["releaseCandidateHead", git.releaseCandidateHead],
    ["candidateHead", git.candidateHead],
    ["checkoutCommit", git.checkoutCommit],
  ] as const) {
    if (!commitPattern.test(commit)) {
      throw new Error(`release checkpoint git.${path} is malformed.`);
    }
  }
  for (const [path, commit] of [
    ["candidateTree", git.candidateTree],
    ["checkoutTree", git.checkoutTree],
  ] as const) {
    if (typeof commit !== "string" || !commitPattern.test(commit)) {
      throw new Error(`release checkpoint git.${path} is malformed.`);
    }
  }
  for (const [path, commit] of [
    ["baseCommit", value.git.baseCommit],
    ["baseTree", git.baseTree],
  ] as const) {
    if (
      commit !== null &&
      (typeof commit !== "string" || !commitPattern.test(commit))
    ) {
      throw new Error(`release checkpoint git.${path} is malformed.`);
    }
  }
  if (admission.admissionClass === "draft_checkpoint") {
    const gateIndex = releaseStages.indexOf(ledgerTail.currentGate);
    if (
      ledgerTail.status !== "WORKING" ||
      gateIndex < releaseStages.indexOf("built") ||
      gateIndex > releaseStages.indexOf("reviewed") ||
      ledgerTail.mergeCommit !== null ||
      git.releaseCandidateHead !== git.candidateHead
    ) {
      throw new Error("draft checkpoint gate identity is invalid.");
    }
  } else if (admission.admissionClass === "reviewed_candidate") {
    if (
      ledgerTail.currentGate !== "reviewed" ||
      ledgerTail.status !== "WORKING" ||
      ledgerTail.mergeCommit !== null ||
      git.releaseCandidateHead !== git.candidateHead
    ) {
      throw new Error(
        "reviewed candidate checkpoint gate identity is invalid.",
      );
    }
  } else {
    if (
      releaseStages.indexOf(ledgerTail.currentGate) <
        releaseStages.indexOf("merged") ||
      ledgerTail.status === "BLOCKED"
    ) {
      throw new Error("postmerge checkpoint gate identity is invalid.");
    }
    assertReleaseCheckpointPostmergeIdentity({
      releaseId,
      ledgerUrl,
      ledgerTail,
      admission,
      checkoutCommit: git.checkoutCommit,
    });
  }
  if (
    releaseId !== ledgerTail.releaseId ||
    ledgerTail.candidateHead !== git.releaseCandidateHead ||
    admission.releaseCandidateHead !== git.releaseCandidateHead ||
    admission.workflowHead !== git.candidateHead ||
    admission.eventName !== git.eventName
  ) {
    throw new Error(
      "release checkpoint release, admission, ledger, and Git identities disagree.",
    );
  }
  if (
    admission.eventName === "pull_request" &&
    (!git.integrationParentsVerified ||
      git.checkoutCommit === git.candidateHead ||
      git.baseCommit === null ||
      (admission.schemaVersion !== 1 &&
        admission.baseCommit !== git.baseCommit))
  ) {
    throw new Error(
      "pull-request checkpoint must bind a verified synthetic integration checkout.",
    );
  }
  if (!isObject(value.sources)) {
    throw new Error("release checkpoint sources block is missing.");
  }
  exactKeys(
    value.sources,
    ["sites", "rootMigrations", "sitesMigrations", "supabaseMirrorsExact"],
    "checkpoint.sources",
  );
  const sourceDigest = (
    source: unknown,
    path: string,
  ): CheckpointSourceDigest => {
    if (!isObject(source)) throw new Error(`${path} must be an object.`);
    exactKeys(source, ["fileCount", "gitTree", "sha256"], path);
    if (
      typeof source.fileCount !== "number" ||
      !Number.isInteger(source.fileCount) ||
      source.fileCount < 1 ||
      typeof source.gitTree !== "string" ||
      !commitPattern.test(source.gitTree) ||
      typeof source.sha256 !== "string" ||
      !sha256Pattern.test(source.sha256)
    ) {
      throw new Error(`${path} digest identity is malformed.`);
    }
    return {
      fileCount: source.fileCount,
      gitTree: source.gitTree,
      sha256: source.sha256,
    };
  };
  const sources = {
    sites: sourceDigest(value.sources.sites, "checkpoint.sources.sites"),
    rootMigrations: sourceDigest(
      value.sources.rootMigrations,
      "checkpoint.sources.rootMigrations",
    ),
    sitesMigrations: sourceDigest(
      value.sources.sitesMigrations,
      "checkpoint.sources.sitesMigrations",
    ),
    supabaseMirrorsExact: value.sources.supabaseMirrorsExact,
  };
  if (
    sources.supabaseMirrorsExact !== true ||
    sources.rootMigrations.fileCount !== sources.sitesMigrations.fileCount ||
    sources.rootMigrations.gitTree !== sources.sitesMigrations.gitTree ||
    sources.rootMigrations.sha256 !== sources.sitesMigrations.sha256
  ) {
    throw new Error("release checkpoint Supabase source mirrors disagree.");
  }
  if (
    !isObject(value.review) ||
    !isObject(value.authorityContract) ||
    !isObject(value.externalActionLocks)
  ) {
    throw new Error("release checkpoint policy blocks are malformed.");
  }
  return {
    schemaVersion: 3,
    recordKind: "veroxa_release_checkpoint",
    generatedAt,
    releaseId,
    ledgerUrl,
    contractPath,
    contractSha256,
    ledgerTail,
    admission,
    git,
    sources: sources as ReleaseCheckpointEnvelope["sources"],
    review: value.review,
    authorityContract: value.authorityContract,
    externalActionLocks: value.externalActionLocks,
  };
}
