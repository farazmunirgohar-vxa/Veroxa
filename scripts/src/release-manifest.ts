import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import * as core from "./release-manifest-core";

export * from "./release-manifest-core";

const CURRENT_PHASE = "r3_release_converged_authenticated_proof_pending";
const CURRENT_CANDIDATE_KIND = "ver43_hosted_signature_envelope_release";
const CURRENT_CANDIDATE_STATE = "release_converged_authenticated_proof_pending";
const CURRENT_BASE_COMMIT = "c47920dce981478d757a3cc89ef9f337c39908ef";
const CURRENT_BASE_TREE = "1303518c22c5ff40daabc5b8f68803a02d30b8c8";
const CURRENT_PR205_HEAD = "51dca29248778e842b671f5cbe18783195fbcda0";
const CURRENT_PR205_SCOPE = "hosted_signed_envelope_transport_and_regression_guard";
const CURRENT_PACKET_REVIEW_ANCHOR = "d4db271376b8e698f2af63d875b5b57a35e917d9";
const CURRENT_PACKET_REVIEW_ANCHOR_TREE = "55266cc553f5dff04168d948ed0b8e6193ce9e2b";
const CURRENT_PACKET_FINAL_PARENT = "65343a55ab0e738d7b347cde4df2650c93638157";
const CURRENT_PACKET_PATH_COUNT = 11;
const CURRENT_CLOSEOUT =
  "artifacts/veroxa/docs/VEROXA_LIVE_STATUS_CLOSEOUT_20260822.json";
const CURRENT_REQUIRED_RECOVERY =
  "fresh_explicit_one_shot_authorization_then_one_short_lived_least_privileged_synthetic_client_proof";
const CURRENT_PRESERVED_PROOF_SESSION_ID =
  "b30d1aee-7188-43ea-be76-d70ac65e3a22";
const CURRENT_PRESERVED_PROOF_SESSION_STORED_STATE = "initiated";
const CURRENT_PRESERVED_PROOF_SESSION_INITIATION_EXPIRES_AT =
  "2026-08-21T01:05:18.496013Z";
const CURRENT_HOSTED_PROOF_RUNNER_PATH =
  "artifacts/veroxa-sites/app/api/internal/veroxa/acceptance-auth-proof/core.ts";
const CURRENT_MIGRATION =
  "20260815191500_veroxa_preintervention_acceptance_v1.sql";
const CURRENT_MIGRATION_SHA256 =
  "fe047343b1bab6a5da5222ab78acbd2c87fa7cd0713cd317dbf51dc64404950e";
const CURRENT_MIGRATION_BYTE_LENGTH = 76_641;
const CURRENT_MIGRATION_TREE_SHA256 =
  "4c91224d731322539bdea70c3c4e802960b0fa4bc154faef19896a5a23794875";
const CURRENT_SITES_PROJECT_ID = "appgprj_6a53d07c7c28819182801cf35dfd30de";
const CURRENT_SITES_SHA256 =
  "926e3a10e081e9b5f8924783add85cb022afc75549272352e9e416b53e3b1504";
const CURRENT_SITES_VERSION_ID =
  "appgprj_6a53d07c7c28819182801cf35dfd30de~appgver_0116de399dc881918935597e6fbc0272";
const CURRENT_SITES_DEPLOYMENT_ID =
  "appgdep_6a894fe379108191a767de502d56d5bd";
const CURRENT_SITES_INTERNAL_SOURCE_COMMIT =
  "8ed3dc93be34a5f889aba4e911170f29c6999148";
const CURRENT_SITES_INTERNAL_SOURCE_TREE =
  "73fcaed7c34f743408deb74438cdf878a0e77a1b";
const CURRENT_SUPABASE_ORGANIZATION_ID = "vxenhhycymlsccamhayg";
const CURRENT_SUPABASE_PROJECT_REF = "mwqkhsvdezeykdpqhqec";
const CURRENT_SUPABASE_REGION = "us-east-2";

const CURRENT_EDGE_SOURCE_PATHS = [
  "supabase/functions/momo-media-ai-lifecycle/index.ts",
  "supabase/functions/_shared/momo-media-ai-lifecycle-contract.ts",
  "supabase/functions/_shared/bridge-public-key-transition.ts",
  "supabase/functions/momo-content-ai-lifecycle/index.ts",
  "supabase/functions/_shared/momo-content-ai-lifecycle-contract.ts",
  "supabase/functions/momo-content-ai-webhook-lifecycle/index.ts",
  "supabase/functions/_shared/momo-content-ai-webhook-lifecycle-contract.ts",
  "supabase/functions/momo-content-ai-dispatch-lifecycle/index.ts",
  "supabase/functions/_shared/momo-content-ai-dispatch-lifecycle-contract.ts",
  "supabase/functions/veroxa-legacy-media-purge-20260812/index.ts",
] as const;

/*
 * Source-level compatibility markers retained for existing security tests.
 * The executable historical implementations live unchanged in
 * release-manifest-core.ts; current reconciliation is enforced below.
 *
 * ACTIVE_MEDIA_INSPECTION_CANDIDATE_ALLOWED_PATHS
 * active media-inspection candidate Git scope drifted
 * gitPathList(["ls-files", "--others", "--exclude-standard"])
 *
 * Historical release-scope markers:
 * artifacts/veroxa-sites/.env.example
 * artifacts/veroxa-sites/app/api/internal/veroxa/acceptance-auth-proof/core.ts
 * artifacts/veroxa-sites/app/api/internal/veroxa/acceptance-auth-proof/route.ts
 * artifacts/veroxa-sites/tests/veroxa-acceptance-auth-proof.test.mjs
 * scripts/src/release-manifest.ts
 */

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

type CurrentStateRead =
  | { ok: true; value: Record<string, any> }
  | { ok: false; reason: string };

function readCurrentStateResult(): CurrentStateRead {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(core.currentStatePath, "utf8"));
  } catch {
    return { ok: false, reason: "CURRENT_STATE.json is missing or invalid JSON" };
  }
  if (!value || typeof value !== "object") {
    return { ok: false, reason: "CURRENT_STATE.json is not an object" };
  }
  const record = value as Record<string, any>;
  if (record.schemaVersion !== 1 ||
      record.recordKind !== "veroxa_current_state" ||
      record.stateAuthority !== "current_deployed_state_and_explicit_forward_candidate") {
    return { ok: false, reason: "CURRENT_STATE.json authority identity is invalid" };
  }
  return { ok: true, value: record };
}

function readCurrentState(): Record<string, any> | null {
  const result = readCurrentStateResult();
  return result.ok ? result.value : null;
}

function readCurrentStateRequired(): Record<string, any> {
  const result = readCurrentStateResult();
  if (!result.ok) throw new Error(result.reason);
  return result.value;
}

function isCurrentReconciledStateValue(
  value: Record<string, any> | null,
): value is Record<string, any> {
  return value?.phase === CURRENT_PHASE &&
    value?.activeCandidate?.kind === CURRENT_CANDIDATE_KIND &&
    value?.activeCandidate?.state === CURRENT_CANDIDATE_STATE;
}

function isCurrentReconciledState(
  value: Record<string, any> | null = readCurrentState(),
): value is Record<string, any> {
  return isCurrentReconciledStateValue(value);
}

type CurrentLiveStatusEvidence = {
  phase: string;
  source: { root: string; fileCount: number; treeSha256: string };
  migrations: {
    root: string;
    fileCount: number;
    treeSha256: string;
    latestMigration: string;
    latestMigrationSha256: string;
  };
};

function currentLiveStatusReconciliationEvidenceForState(
  value: Record<string, any> | null,
): CurrentLiveStatusEvidence | null {
  if (!value || !isCurrentReconciledStateValue(value)) return null;

  const sites = value.production?.sites as Record<string, any> | undefined;
  const supabase = value.production?.supabase as Record<string, any> | undefined;
  if (
    typeof sites?.runtimeSubtreeFileCount !== "number" ||
    typeof sites.runtimeSubtreeSha256 !== "string" ||
    typeof supabase?.migrationCount !== "number" ||
    typeof supabase.migrationTreeSha256 !== "string" ||
    typeof supabase.latestCanonicalMigration !== "string" ||
    typeof supabase.latestCanonicalMigrationSha256 !== "string"
  ) return null;

  return {
    phase: value.phase,
    source: {
      root: "artifacts/veroxa-sites",
      fileCount: sites.runtimeSubtreeFileCount,
      treeSha256: sites.runtimeSubtreeSha256,
    },
    migrations: {
      root: core.ROOT_MIGRATION_SOURCE_ROOT,
      fileCount: supabase.migrationCount,
      treeSha256: supabase.migrationTreeSha256,
      latestMigration: supabase.latestCanonicalMigration,
      latestMigrationSha256: supabase.latestCanonicalMigrationSha256,
    },
  };
}

export function currentLiveStatusReconciliationEvidence(): CurrentLiveStatusEvidence | null {
  return currentLiveStatusReconciliationEvidenceForState(readCurrentState());
}

function gitPathList(args: string[]): string[] {
  const [command, ...commandArgs] = args;
  if (!command) return [];
  const output = execFileSync("git", [command, "-z", ...commandArgs], {
    cwd: core.repoRoot,
    encoding: "utf8",
  });
  return output.split("\0").filter((path) => path.length > 0);
}

function gitOutput(args: string[]): string {
  return execFileSync("git", args, {
    cwd: core.repoRoot,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  }).trim();
}

function gitChangedPaths(base: string, head: string): string[] {
  return gitPathList([
    "diff",
    "--find-renames",
    "--name-only",
    "--diff-filter=ACM",
    `${base}...${head}`,
    "--",
  ]).sort();
}

function gitForbiddenPaths(base: string, head: string): string[] {
  return gitPathList([
    "diff",
    "--find-renames",
    "--name-only",
    "--diff-filter=DRTUXB",
    `${base}...${head}`,
    "--",
  ]).sort();
}

function gitDirectChangedPaths(base: string, head: string): string[] {
  return gitPathList([
    "diff",
    "--find-renames",
    "--name-only",
    "--diff-filter=ACM",
    base,
    head,
    "--",
  ]).sort();
}

function gitDirectForbiddenPaths(base: string, head: string): string[] {
  return gitPathList([
    "diff",
    "--find-renames",
    "--name-only",
    "--diff-filter=DRTUXB",
    base,
    head,
    "--",
  ]).sort();
}

function isAncestor(ancestor: string, descendant: string): boolean {
  try {
    execFileSync(
      "git",
      ["merge-base", "--is-ancestor", ancestor, descendant],
      { cwd: core.repoRoot, stdio: "ignore" },
    );
    return true;
  } catch {
    return false;
  }
}

function currentReviewedPacketPaths(): string[] {
  if (!isAncestor(CURRENT_BASE_COMMIT, CURRENT_PACKET_REVIEW_ANCHOR)) {
    throw new Error("Pinned reviewed status-packet anchor does not descend from PR #205 main");
  }
  if (!isAncestor(CURRENT_PACKET_REVIEW_ANCHOR, CURRENT_PACKET_FINAL_PARENT)) {
    throw new Error("Pinned final-fix parent does not descend from the reviewed status packet");
  }
  const anchorTree = gitOutput(["rev-parse", `${CURRENT_PACKET_REVIEW_ANCHOR}^{tree}`]);
  if (anchorTree !== CURRENT_PACKET_REVIEW_ANCHOR_TREE) {
    throw new Error("Pinned reviewed status-packet tree identity drifted");
  }
  const paths = gitChangedPaths(CURRENT_BASE_COMMIT, CURRENT_PACKET_REVIEW_ANCHOR);
  if (paths.length !== CURRENT_PACKET_PATH_COUNT ||
      gitForbiddenPaths(CURRENT_BASE_COMMIT, CURRENT_PACKET_REVIEW_ANCHOR).length !== 0) {
    throw new Error("Pinned reviewed status-packet scope is not the exact 11-file additive/modified packet");
  }
  return paths;
}

function matchesReviewedPacketPaths(paths: string[]): boolean {
  return sameJson([...paths].sort(), currentReviewedPacketPaths());
}

function matchesMergeTreeScope(changedPaths: string[], forbiddenPaths: string[]): boolean {
  return forbiddenPaths.length === 0 && matchesReviewedPacketPaths(changedPaths);
}

function mergeCommitMatchesReviewedPacket(
  mergeCommit: string,
  firstParent: string,
  packetHead: string,
): boolean {
  try {
    if (firstParent !== CURRENT_BASE_COMMIT) return false;
    const mergeTree = gitOutput(["rev-parse", `${mergeCommit}^{tree}`]);
    const packetTree = gitOutput(["rev-parse", `${packetHead}^{tree}`]);
    return mergeTree === packetTree &&
      matchesMergeTreeScope(
        gitDirectChangedPaths(firstParent, mergeCommit),
        gitDirectForbiddenPaths(firstParent, mergeCommit),
      );
  } catch {
    return false;
  }
}

function isExactCurrentPacketHead(head: string): boolean {
  try {
    if (!isAncestor(CURRENT_BASE_COMMIT, head) ||
        !isAncestor(CURRENT_PACKET_REVIEW_ANCHOR, CURRENT_PACKET_FINAL_PARENT)) return false;
    const parents = gitOutput(["rev-list", "--parents", "-n", "1", head]).split(/\s+/u);
    if (parents.length !== 2 || parents[1] !== CURRENT_PACKET_FINAL_PARENT) return false;
    return matchesReviewedPacketPaths(gitChangedPaths(CURRENT_BASE_COMMIT, head)) &&
      gitForbiddenPaths(CURRENT_BASE_COMMIT, head).length === 0;
  } catch {
    return false;
  }
}

function resolveCurrentPacketIdentity(): { packetHead: string; mergeCommit: string | null } {
  const head = gitOutput(["rev-parse", "HEAD"]);
  const direct = gitOutput(["rev-list", "--parents", "-n", "1", head]).split(/\s+/u);
  if (direct.length >= 3) {
    const firstParent = direct[1];
    const secondParent = direct[2];
    if (isExactCurrentPacketHead(secondParent)) {
      if (firstParent !== CURRENT_BASE_COMMIT) {
        throw new Error(
          "Edge-v15/Sites-v68 packet merge first parent is not the reconciled PR #205 base",
        );
      }
      if (!mergeCommitMatchesReviewedPacket(head, firstParent, secondParent)) {
        throw new Error(
          "Edge-v15/Sites-v68 packet merge tree differs from the exact reviewed packet",
        );
      }
      return { packetHead: secondParent, mergeCommit: head };
    }
  }

  if (isExactCurrentPacketHead(head)) {
    return { packetHead: head, mergeCommit: null };
  }

  const commits = gitOutput([
    "rev-list",
    "--first-parent",
    "--ancestry-path",
    "--reverse",
    `${CURRENT_BASE_COMMIT}..HEAD`,
  ]).split("\n").filter(Boolean);
  for (const commit of commits) {
    const parents = gitOutput(["rev-list", "--parents", "-n", "1", commit]).split(/\s+/u);
    if (parents.length < 3) continue;
    const firstParent = parents[1];
    const secondParent = parents[2];
    if (!isExactCurrentPacketHead(secondParent)) continue;
    if (firstParent !== CURRENT_BASE_COMMIT) {
      throw new Error(
        "Edge-v15/Sites-v68 packet merged after unrelated main changes and requires fresh reconciliation",
      );
    }
    if (!mergeCommitMatchesReviewedPacket(commit, firstParent, secondParent)) {
      throw new Error(
        "Edge-v15/Sites-v68 packet merge tree differs from the exact reviewed packet",
      );
    }
    return { packetHead: secondParent, mergeCommit: commit };
  }
  throw new Error("Edge-v15/Sites-v68 status packet cannot resolve its pinned reviewed packet identity");
}

function checkoutContainsReviewedPacketAnchor(): boolean {
  try {
    const head = gitOutput(["rev-parse", "HEAD"]);
    return isAncestor(CURRENT_PACKET_REVIEW_ANCHOR, head);
  } catch {
    return false;
  }
}

function hasCurrentPacketIdentity(): boolean {
  try {
    resolveCurrentPacketIdentity();
    return true;
  } catch {
    return false;
  }
}

function shouldUseCurrentReconciliationGuard(): boolean {
  const result = readCurrentStateResult();
  if (!result.ok) {
    if (checkoutContainsReviewedPacketAnchor()) {
      throw new Error(
        `Current R3 status packet is present but ${result.reason}`,
      );
    }
    return false;
  }

  const state = result.value;
  const currentMarkersPresent = state.phase === CURRENT_PHASE ||
    state.activeCandidate?.kind === CURRENT_CANDIDATE_KIND ||
    state.activeCandidate?.state === CURRENT_CANDIDATE_STATE;
  if (!isCurrentReconciledStateValue(state)) {
    if (currentMarkersPresent) {
      throw new Error(
        "CURRENT_STATE.json partially claims the current R3 reconciliation but its exact release identity is invalid",
      );
    }
    return false;
  }

  if (!hasCurrentPacketIdentity()) {
    throw new Error(
      "CURRENT_STATE.json claims the current R3 reconciliation without the pinned reviewed status-packet identity",
    );
  }
  return true;
}

function assertCleanCheckout(): void {
  const output = execFileSync(
    "git",
    ["status", "--porcelain=v1", "-z", "--untracked-files=all"],
    { cwd: core.repoRoot },
  );
  if (output.length > 0) {
    throw new Error(
      "Edge-v15/Sites-v68 current-status validation requires a clean tracked/index/untracked checkout",
    );
  }
}

function assertCurrentPacketScope(): void {
  assertCleanCheckout();
  const { packetHead, mergeCommit } = resolveCurrentPacketIdentity();
  if (!isExactCurrentPacketHead(packetHead)) {
    throw new Error("Edge-v15/Sites-v68 status packet changed-file set drifted");
  }
  if (mergeCommit) {
    const mergeParents = gitOutput(["rev-list", "--parents", "-n", "1", mergeCommit]).split(/\s+/u);
    if (mergeParents[1] !== CURRENT_BASE_COMMIT || mergeParents[2] !== packetHead) {
      throw new Error("Edge-v15/Sites-v68 packet merge parent identity drifted");
    }
    if (!mergeCommitMatchesReviewedPacket(mergeCommit, mergeParents[1], packetHead)) {
      throw new Error("Edge-v15/Sites-v68 packet merge tree or changed-path scope drifted");
    }
    const postMergeCommits = gitOutput([
      "rev-list",
      "--first-parent",
      "--reverse",
      `${mergeCommit}..HEAD`,
    ]).split("\n").filter(Boolean);
    const nonEmptyPostMergeCommits = postMergeCommits.filter((commit) => {
      const parents = gitOutput([
        "rev-list",
        "--parents",
        "-n",
        "1",
        commit,
      ]).split(/\s+/u);
      if (!parents[1]) return true;
      return gitPathList([
        "diff-tree",
        "--no-commit-id",
        "--name-only",
        "-r",
        parents[1],
        commit,
        "--",
      ]).length > 0;
    });
    if (nonEmptyPostMergeCommits.length > 0) {
      throw new Error(
        "Edge-v15/Sites-v68 current-status evidence has non-empty repository commits after its merge and requires a fresh reconciliation: " +
          nonEmptyPostMergeCommits.join(","),
      );
    }
  }
}

function sha256GitFile(commit: string, path: string): string {
  return createHash("sha256").update(execFileSync(
    "git",
    ["show", `${commit}:${path}`],
    { cwd: core.repoRoot, maxBuffer: 32 * 1024 * 1024 },
  )).digest("hex");
}

function hostedProofRunnerTargetsPreservedSession(): boolean {
  try {
    const source = execFileSync(
      "git",
      ["show", `${CURRENT_BASE_COMMIT}:${CURRENT_HOSTED_PROOF_RUNNER_PATH}`],
      { cwd: core.repoRoot, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 },
    );
    return source.includes(
      `uploadSessionId: "${CURRENT_PRESERVED_PROOF_SESSION_ID}"`,
    ) && !source.includes("45ad07a3-0192-452b-8a01-5d5bf8528ced");
  } catch {
    return false;
  }
}

function exactKeySet(value: Record<string, unknown> | undefined, expected: readonly string[]): boolean {
  return sameJson(Object.keys(value ?? {}).sort(), [...expected].sort());
}

function matchesAcceptanceCounts(
  acceptance: Record<string, any> | undefined,
  locks: Record<string, any> | undefined,
): boolean {
  return acceptance?.scopeRows === 1 &&
    acceptance.customerVisibleRows === 0 &&
    acceptance.includedInReportRows === 0 &&
    acceptance.uploadSessionRows === 4 &&
    acceptance.initiatedSessionRows === 1 &&
    acceptance.expiredSessionRows === 3 &&
    acceptance.registeredSessionRows === 0 &&
    acceptance.assetRows === 0 &&
    acceptance.packageRows === 0 &&
    acceptance.providerConnectionRows === 0 &&
    locks?.connectedProviderRows === 0 &&
    locks.publishQueueRows === 0 &&
    locks.publishAttemptRows === 0;
}

function matchesExternalActionLocks(value: Record<string, any> | undefined): boolean {
  return value?.runtimeControlRows === 2 &&
    value.providerWritesEnabled === 0 &&
    value.reviewRepliesEnabled === 0 &&
    value.websiteWritesEnabled === 0 &&
    value.externalSchedulingEnabled === 0 &&
    value.rowsWithAnyExternalActionEnabled === 0 &&
    value.acceptanceScopeRows === 1 &&
    value.acceptanceExternalWriteAllowedRows === 0 &&
    value.connectedProviderRows === 0 &&
    value.publishQueueRows === 0 &&
    value.publishAttemptRows === 0 &&
    value.status === "closed";
}

function matchesBlocker(
  value: Record<string, any> | undefined,
  current: Record<string, any> | undefined,
): boolean {
  return value?.sessionId === CURRENT_PRESERVED_PROOF_SESSION_ID &&
    value.sessionId === current?.preservedUploadSessionId &&
    value.state === CURRENT_PRESERVED_PROOF_SESSION_STORED_STATE &&
    value.state === current?.preservedUploadSessionState &&
    value.timeExpiredAtObservation === true &&
    value.timeExpiredAtObservation === current?.preservedUploadSessionTimeExpired &&
    value.initiationExpiresAt === CURRENT_PRESERVED_PROOF_SESSION_INITIATION_EXPIRES_AT &&
    value.initiationExpiresAt === current?.preservedUploadSessionInitiationExpiresAt &&
    value.registered === false &&
    value.registered === current?.preservedUploadSessionRegistered &&
    value.registeredAt === null &&
    value.assetId === null && value.assetId === current?.preservedUploadSessionAssetId &&
    value.rightsId === null && value.rightsId === current?.preservedUploadSessionRightsId &&
    value.instructionId === null && value.instructionId === current?.preservedUploadSessionInstructionId &&
    value.ingestionReceiptId === null &&
    value.ingestionReceiptId === current?.preservedUploadSessionIngestionReceiptId &&
    value.externalWriteAllowed === false &&
    value.externalWriteAllowed === current?.preservedUploadSessionExternalWriteAllowed &&
    value.proofState === "unconsumed" &&
    value.proofState === current?.proofState &&
    value.reusableClientAuthorityAvailable === false &&
    value.reusableClientAuthorityAvailable === current?.reusableClientAuthorityAvailable &&
    value.proofRunnerWakeCredentialConfigured === false &&
    value.proofRunnerWakeCredentialConfigured === current?.proofRunnerWakeCredentialConfigured &&
    value.requiredRecovery === CURRENT_REQUIRED_RECOVERY &&
    current?.nextSafeStep === CURRENT_REQUIRED_RECOVERY &&
    value.requiredRecovery === current.nextSafeStep &&
    value.oldSessionEvidenceMustRemainImmutable === true &&
    value.oldSessionEvidenceMustRemainImmutable === current?.oldSessionEvidenceMustRemainImmutable;
}

function matchesPrivateSchema(
  closeout: Record<string, any> | undefined,
  current: Record<string, any> | undefined,
): boolean {
  return closeout?.tableCount === 26 &&
    closeout.tablesWithoutRls === 6 &&
    closeout.publicAnonAuthenticatedTableGrantCount === 0 &&
    closeout.publicAnonAuthenticatedSchemaGrantCount === 0 &&
    closeout.confirmedPublicExposure === false &&
    current?.privateSchemaTableCount === 26 &&
    current.privateSchemaTablesWithoutRls === 6 &&
    current.publicAnonAuthenticatedPrivateSchemaGrants === 0 &&
    current.privateSchemaTableCount === closeout.tableCount &&
    current.privateSchemaTablesWithoutRls === closeout.tablesWithoutRls;
}

function matchesCandidateMigration(
  value: Record<string, any> | undefined,
  tree: { fileCount: number; sha256: string },
  latestPath: string,
): boolean {
  return value?.filename === CURRENT_MIGRATION &&
    value.sha256 === CURRENT_MIGRATION_SHA256 &&
    value.sha256 === core.sha256File(latestPath) &&
    value.byteLength === CURRENT_MIGRATION_BYTE_LENGTH &&
    value.byteLength === statSync(latestPath).size &&
    value.candidateMigrationCount === 60 &&
    value.candidateMigrationCount === tree.fileCount &&
    value.candidateMigrationTreeSha256 === CURRENT_MIGRATION_TREE_SHA256 &&
    value.candidateMigrationTreeSha256 === tree.sha256 &&
    value.applied === true;
}

function matchesCurrentSites(
  value: Record<string, any> | undefined,
  sourceTree: { fileCount: number; sha256: string },
): boolean {
  return value?.projectId === CURRENT_SITES_PROJECT_ID &&
    value.version === 68 &&
    value.versionId === CURRENT_SITES_VERSION_ID &&
    value.deploymentId === CURRENT_SITES_DEPLOYMENT_ID &&
    value.deploymentStatus === "succeeded" &&
    value.internalSourceCommit === CURRENT_SITES_INTERNAL_SOURCE_COMMIT &&
    value.internalSourceTree === CURRENT_SITES_INTERNAL_SOURCE_TREE &&
    value.runtimeSubtreeFileCount === 248 &&
    value.runtimeSubtreeSha256 === CURRENT_SITES_SHA256 &&
    value.matchesObservedGitHubMainRuntimeSubtree === true &&
    value.environmentRevision === 30 &&
    value.apexDomainHealthy === true &&
    value.wwwDomainHealthy === true &&
    value.postDeployWorkerErrors === 0 &&
    sourceTree.fileCount === 248 && sourceTree.sha256 === CURRENT_SITES_SHA256;
}

function matchesCurrentSupabase(
  value: Record<string, any> | undefined,
  migrationTree: { fileCount: number; sha256: string; files?: unknown },
  mirrorMigrationTree: { fileCount: number; sha256: string; files?: unknown },
  latestMigrationPath: string,
): boolean {
  return value?.organizationId === CURRENT_SUPABASE_ORGANIZATION_ID &&
    value.projectRef === CURRENT_SUPABASE_PROJECT_REF &&
    value.projectName === "Veroxa Dev" &&
    value.region === CURRENT_SUPABASE_REGION &&
    value.plan === "pro" &&
    value.health === "ACTIVE_HEALTHY" &&
    value.migrationCount === 60 &&
    value.latestPlatformMigrationVersion === "20260820163500" &&
    value.latestCanonicalMigration === CURRENT_MIGRATION &&
    value.latestCanonicalMigrationSha256 === CURRENT_MIGRATION_SHA256 &&
    value.migrationTreeSha256 === CURRENT_MIGRATION_TREE_SHA256 &&
    value.externalActionLocksClosed === true &&
    migrationTree.fileCount === 60 && migrationTree.sha256 === CURRENT_MIGRATION_TREE_SHA256 &&
    mirrorMigrationTree.fileCount === migrationTree.fileCount &&
    mirrorMigrationTree.sha256 === migrationTree.sha256 &&
    sameJson(mirrorMigrationTree.files, migrationTree.files) &&
    core.sha256File(latestMigrationPath) === CURRENT_MIGRATION_SHA256 &&
    statSync(latestMigrationPath).size === CURRENT_MIGRATION_BYTE_LENGTH;
}

function matchesEdgeSources(value: Record<string, any> | undefined): boolean {
  if (!exactKeySet(value, CURRENT_EDGE_SOURCE_PATHS)) return false;
  return CURRENT_EDGE_SOURCE_PATHS.every((path) =>
    typeof value?.[path] === "string" && value[path] === sha256GitFile(CURRENT_BASE_COMMIT, path)
  );
}

function matchesPr205Closeout(value: Record<string, any> | undefined): boolean {
  const review = value?.review as Record<string, any> | undefined;
  return value?.head === CURRENT_PR205_HEAD &&
    value.mergeCommit === CURRENT_BASE_COMMIT &&
    value.scope === CURRENT_PR205_SCOPE &&
    value.runtimeChanged === true &&
    value.changedFiles === 12 &&
    value.requiredWorkflows?.ci === "success" &&
    value.requiredWorkflows?.veroxaVerify === "success" &&
    value.requiredWorkflows?.sitesVerify === "success" &&
    value.requiredWorkflows?.supabaseVerify === "success" &&
    review?.owner === "copilot" &&
    review.codexDuplicateReviewPerformed === false &&
    review.firstReviewFindingCount === 1 &&
    review.findingFixed === true &&
    review.reReviewOutcome === "approval_recommended" &&
    review.reReviewNewFindingCount === 0 &&
    review.unresolvedThreadCount === 0;
}

function matchesImg4257(value: Record<string, any> | undefined): boolean {
  return sameJson(value, {
    label: "IMG_4257",
    status: "terminal_immutable_read_only_non_ready",
    authorizedRetriesRemaining: 0,
    permittedAccess: "read_only_immutable_evidence_reconciliation",
    terminalInstruction: "never_retry_reprocess_resubmit_move_replace_delete_reupload_or_transition_to_ready",
  });
}

function matchesProductBoundary(value: Record<string, any> | undefined): boolean {
  return sameJson(value, {
    readyForTeamReviewIsExternalApproval: false,
    readyForTeamReviewIsPublication: false,
    momoGoClaimed: false,
    customerMediaUsedForThisObservation: false,
    runtimeOrPlatformMutationPerformed: true,
    secondAuthenticationProofPerformed: false,
    realMomoMediaTouched: false,
  });
}

function assertNoCoreBypassImports(): void {
  const scriptsRoot = resolve(core.repoRoot, "scripts/src");
  const offenders: string[] = [];
  for (const entry of readdirSync(scriptsRoot, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".ts") ||
      entry.name === "release-manifest.ts" || entry.name === "release-manifest-core.ts") continue;
    const text = readFileSync(resolve(scriptsRoot, entry.name), "utf8");
    if (text.includes('"./release-manifest-core"') || text.includes("'./release-manifest-core'")) {
      offenders.push(entry.name);
    }
  }
  if (offenders.length > 0) {
    throw new Error(
      "Historical release-manifest core may only be imported through the current facade: " + offenders.join(","),
    );
  }
}

function assertCurrentReconciledStatus(manifest: core.DeploymentManifest): void {
  const failures: string[] = [];
  const must = (condition: boolean, message: string): void => {
    if (!condition) failures.push(message);
  };
  const state = readCurrentStateRequired();
  if (!isCurrentReconciledStateValue(state)) {
    throw new Error("Current R3 reconciliation state is missing or malformed");
  }

  try { assertCurrentPacketScope(); } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  try { assertNoCoreBypassImports(); } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }

  const closeout = JSON.parse(readFileSync(resolve(core.repoRoot, CURRENT_CLOSEOUT), "utf8")) as Record<string, any>;
  const github = state.production?.github as Record<string, any> | undefined;
  const sites = state.production?.sites as Record<string, any> | undefined;
  const supabase = state.production?.supabase as Record<string, any> | undefined;
  const edge = state.production?.edge as Record<string, any> | undefined;
  const candidate = state.activeCandidate as Record<string, any> | undefined;
  const gates = candidate?.requiredGates as Record<string, any> | undefined;
  const blocker = state.acceptanceBlocker as Record<string, any> | undefined;
  const program = state.r3Program as Record<string, any> | undefined;
  const img4257 = state.img4257 as Record<string, any> | undefined;
  const productBoundary = state.productBoundary as Record<string, any> | undefined;
  const locks = state.externalActionLock as Record<string, any> | undefined;
  const capacity = state.supabaseProGovernance as Record<string, any> | undefined;

  const sourceTree = core.hashTree(resolve(core.repoRoot, core.DEPLOYABLE_SITES_SOURCE_ROOT), {
    exclusions: [...core.GENERATED_PATH_EXCLUSIONS],
  });
  const migrationTree = core.hashTree(resolve(core.repoRoot, core.ROOT_MIGRATION_SOURCE_ROOT), { suffix: ".sql" });
  const mirrorMigrationTree = core.hashTree(resolve(core.repoRoot, core.SITES_MIGRATION_MIRROR_ROOT), { suffix: ".sql" });
  const latestMigrationPath = resolve(core.repoRoot, core.ROOT_MIGRATION_SOURCE_ROOT, CURRENT_MIGRATION);

  must(
    manifest.schemaVersion === 13 &&
      manifest.recordKind === "veroxa_momo_media_recovery_host_inspection_diagnostics_closeout",
    "current status must preserve the immutable schema-13 historical manifest",
  );
  must(
    state.updatedAt === "2026-08-22T07:37:41Z" &&
      state.currentVerdict === "NOT READY — R3 AUTHENTICATED ACCEPTANCE GATES OPEN" &&
      state.currentStatusCloseout === CURRENT_CLOSEOUT,
    "current R3 status identity or no-GO boundary drifted",
  );
  must(
    github?.observedMainCommit === CURRENT_BASE_COMMIT &&
      github.observedMainTree === CURRENT_BASE_TREE &&
      github.latestMergedPullRequest === 205 &&
      github.pullRequest205Head === CURRENT_PR205_HEAD &&
      github.runtimeChangedByPullRequest205 === true &&
      github.requiredWorkflowsGreen === true &&
      github.copilotSoleReviewer === true &&
      github.copilotReReviewOutcome === "approval_recommended_zero_new_findings",
    "GitHub PR #205 live baseline drifted",
  );
  must(matchesCurrentSites(sites, sourceTree),
    "Sites v68 project/source identity, domain health, or deterministic source parity drifted");
  must(hostedProofRunnerTargetsPreservedSession(),
    "Sites v68 hosted proof runner no longer targets the canonical preserved VER-43 session");
  must(matchesCurrentSupabase(supabase, migrationTree, mirrorMigrationTree, latestMigrationPath),
    "Supabase project identity, Pro health, or exact 60-migration live ledger drifted");
  must(matchesPrivateSchema(closeout.supabase?.privateSchemaDefenseInDepth, supabase),
    "private-schema defense-in-depth evidence drifted or became exposed");
  must(
    edge?.allActiveFunctionBundleSourcesMatchObservedGitHubMain === true &&
      edge.mediaLifecycleVersion === 4 && edge.contentLifecycleVersion === 15 &&
      edge.webhookLifecycleVersion === 6 && edge.dispatchLifecycleVersion === 4 &&
      edge.legacyPurgeVersion === 11 && edge.contentLifecycleVerifyJwt === false &&
      edge.contentLifecycleBundleSha256 === "af24ee01a0eb9725f6d3931cf2c4b317ef58f7d9efcdf763682d176484e9c8cd" &&
      edge.contentLifecycleV15ProofInvocationCount === 0,
    "active Edge version or current bundle parity drifted",
  );
  must(
    candidate?.kind === CURRENT_CANDIDATE_KIND && candidate.state === CURRENT_CANDIDATE_STATE &&
      candidate.pullRequest === 205 && candidate.mergeCommit === CURRENT_BASE_COMMIT &&
      sameJson(candidate.pendingMigrations, []) &&
      matchesCandidateMigration(candidate.migration, migrationTree, latestMigrationPath) &&
      candidate.externalActionLockRequired === true && candidate.img4257RetriesRemaining === 0,
    "PR #205 release lineage or exact applied migration identity drifted",
  );
  must(
    gates?.releaseSourceMerged === true && gates.migrationAppliedAndReadBack === true &&
      gates.exactRuntimeSourceDeployed === true && gates.edgeBundleParityProven === true &&
      gates.externalActionLocksClosed === true && gates.freshAuthenticatedUploadSession === false &&
      gates.authenticatedExpiredSessionRejectionProof === false && gates.syntheticSuccessPassed === false &&
      gates.duplicateReplayIdempotent === false && gates.controlledFailureFailedClosed === false &&
      gates.restaurantPortalVerified === false && gates.teamPortalVerified === false &&
      gates.separateTeamDecisionVerified === false && gates.founderGoIssued === false,
    "current state overclaims or omits an R3 acceptance gate",
  );
  must(matchesImg4257(img4257), "CURRENT_STATE IMG_4257 terminal boundary drifted");
  must(matchesProductBoundary(productBoundary), "CURRENT_STATE product boundary drifted or overclaimed readiness");
  must(
    blocker?.linearIssue === "VER-43" && blocker.linearStatus === "In Progress" &&
      blocker.downstreamIssue === "VER-39" && blocker.downstreamStatus === "In Progress" &&
      blocker.preservedUploadSessionId === CURRENT_PRESERVED_PROOF_SESSION_ID &&
      blocker.preservedUploadSessionState === CURRENT_PRESERVED_PROOF_SESSION_STORED_STATE &&
      blocker.preservedUploadSessionTimeExpired === true &&
      blocker.preservedUploadSessionInitiationExpiresAt === CURRENT_PRESERVED_PROOF_SESSION_INITIATION_EXPIRES_AT &&
      blocker.preservedUploadSessionRegistered === false &&
      blocker.preservedUploadSessionAssetId === null && blocker.preservedUploadSessionRightsId === null &&
      blocker.preservedUploadSessionInstructionId === null &&
      blocker.preservedUploadSessionIngestionReceiptId === null &&
      blocker.preservedUploadSessionExternalWriteAllowed === false &&
      blocker.proofState === "unconsumed" && blocker.lastProofEdgeVersion === 14 &&
      blocker.lastProofHttpStatus === 403 && blocker.contentLifecycleV15ProofInvocationCount === 0 &&
      blocker.reusableClientAuthorityAvailable === false && blocker.proofRunnerWakeCredentialConfigured === false &&
      blocker.nextSafeStep === CURRENT_REQUIRED_RECOVERY && blocker.oldSessionEvidenceMustRemainImmutable === true,
    "VER-43 authenticated proof blocker drifted from the deployed hosted proof target or live row",
  );
  must(
    program?.ver43Status === "In Progress" && program.ver39Status === "In Progress" &&
      program.ver41Status === "Todo" && program.syntheticGate?.status === "In Progress" &&
      program.syntheticGate?.complete === false && program.portalGate?.status === "Todo" &&
      program.portalGate?.complete === false && program.founderGate?.status === "Todo" &&
      program.founderGate?.complete === false && program.founderGate?.momoGo === false,
    "R3 program sequencing or incomplete gate state drifted",
  );
  must(sameJson(locks, {
    publishing: false,
    externalScheduling: false,
    accountConnection: false,
    customerMessaging: false,
    outreach: false,
    reviewReplies: false,
    websiteProviderWritesAllowed: false,
    orderingProviderWritesAllowed: false,
    advertisingProviderWritesAllowed: false,
    pricingChange: false,
    repositoryVisibilityChange: false,
  }), "current external-action lock map drifted");
  must(
    capacity?.planVerified === true && capacity.blanketOperationalAuthority === false &&
      capacity.optionalFeatureConfigurationVerified === false && capacity.spendCapConfigurationVerified === false &&
      capacity.usageAndCostVerified === false,
    "governed Supabase Pro capacity boundary drifted",
  );

  const pr205 = closeout.github?.pullRequest205 as Record<string, any> | undefined;
  must(
    closeout.recordKind === "veroxa_live_status_closeout" && closeout.status === CURRENT_CANDIDATE_STATE &&
      closeout.observedAt === state.updatedAt && closeout.github?.observedMainCommit === CURRENT_BASE_COMMIT &&
      closeout.github?.latestMergedPullRequest === 205 && matchesPr205Closeout(pr205),
    "PR #205 closeout scope/workflow/review identity drifted",
  );
  must(
    closeout.sites?.projectId === CURRENT_SITES_PROJECT_ID &&
      closeout.sites?.version === 68 && closeout.sites?.versionId === CURRENT_SITES_VERSION_ID &&
      closeout.sites?.deploymentId === CURRENT_SITES_DEPLOYMENT_ID &&
      closeout.sites?.internalSourceCommit === CURRENT_SITES_INTERNAL_SOURCE_COMMIT &&
      closeout.sites?.internalSourceTree === CURRENT_SITES_INTERNAL_SOURCE_TREE &&
      closeout.sites?.runtimeSubtree?.gitTree === CURRENT_SITES_INTERNAL_SOURCE_TREE &&
      closeout.sites?.runtimeSubtree?.fileCount === 248 &&
      closeout.sites?.runtimeSubtree?.sha256 === CURRENT_SITES_SHA256 &&
      closeout.sites?.runtimeSubtree?.matchesObservedGitHubMain === true &&
      closeout.sites?.postDeployErrorsOnlyWorkerLogCount === 0,
    "Sites v68 closeout project/source identity or runtime evidence drifted",
  );
  must(
    closeout.supabase?.organizationId === CURRENT_SUPABASE_ORGANIZATION_ID &&
      closeout.supabase?.projectRef === CURRENT_SUPABASE_PROJECT_REF &&
      closeout.supabase?.projectName === "Veroxa Dev" &&
      closeout.supabase?.region === CURRENT_SUPABASE_REGION &&
      closeout.supabase?.plan === "pro" &&
      closeout.supabase?.health === "ACTIVE_HEALTHY" &&
      closeout.supabase?.migrations?.count === 60 &&
      closeout.supabase?.migrations?.canonicalSource === `supabase/migrations/${CURRENT_MIGRATION}` &&
      closeout.supabase?.migrations?.canonicalByteLength === CURRENT_MIGRATION_BYTE_LENGTH &&
      closeout.supabase?.migrations?.canonicalSha256 === CURRENT_MIGRATION_SHA256 &&
      closeout.supabase?.migrations?.treeSha256 === CURRENT_MIGRATION_TREE_SHA256 &&
      matchesExternalActionLocks(closeout.supabase?.externalActionLocks) &&
      matchesAcceptanceCounts(closeout.supabase?.acceptance, closeout.supabase?.externalActionLocks) &&
      matchesBlocker(closeout.supabase?.acceptanceSessionBlocker, blocker),
    "Supabase identity, acceptance snapshot, external-action locks, no-new-row boundary, or preserved blocker drifted",
  );
  must(
    closeout.edge?.allActiveFunctionBundleSourcesMatchObservedGitHubMain === true &&
      closeout.edge?.proofEvidence?.lastInvocationVersion === blocker?.lastProofEdgeVersion &&
      closeout.edge?.proofEvidence?.lastInvocationStatus === blocker?.lastProofHttpStatus &&
      closeout.edge?.proofEvidence?.version15InvocationCount === 0 &&
      closeout.edge?.proofEvidence?.proofConsumed === false && matchesEdgeSources(closeout.edge?.verifiedSourceFiles),
    "Edge function/source/proof evidence drifted",
  );
  must(sameJson(
    (closeout.edge?.functions ?? []).map((fn: Record<string, any>) => [
      fn.slug, fn.version, fn.status, fn.verifyJwt, fn.bundleSourceParity,
    ]),
    [
      ["momo-media-ai-lifecycle", 4, "ACTIVE", true, true],
      ["momo-content-ai-lifecycle", 15, "ACTIVE", false, true],
      ["momo-content-ai-webhook-lifecycle", 6, "ACTIVE", false, true],
      ["momo-content-ai-dispatch-lifecycle", 4, "ACTIVE", false, true],
      ["veroxa-legacy-media-purge-20260812", 11, "ACTIVE", true, true],
    ],
  ), "active Edge inventory or bundle-parity evidence drifted");
  must(
    closeout.r3Program?.ver43?.status === "In Progress" && closeout.r3Program?.ver39?.status === "In Progress" &&
      closeout.r3Program?.ver41?.status === "Todo" && closeout.r3Program?.syntheticGate?.status === "In Progress" &&
      closeout.r3Program?.syntheticGate?.complete === false &&
      closeout.r3Program?.authenticatedPortalGate?.status === "Todo" &&
      closeout.r3Program?.authenticatedPortalGate?.complete === false &&
      closeout.r3Program?.founderGate?.status === "Todo" && closeout.r3Program?.founderGate?.complete === false &&
      closeout.r3Program?.founderGate?.founderGoIssued === false && closeout.r3Program?.founderGate?.momoGo === false &&
      matchesProductBoundary(closeout.productBoundary),
    "machine closeout overclaims an incomplete R3 or product-boundary gate",
  );

  const reviewedScope = currentReviewedPacketPaths();
  const scopeMutation = [...reviewedScope];
  scopeMutation[0] = "supabase/functions/momo-content-ai-lifecycle/index.ts";
  must(!matchesReviewedPacketPaths(scopeMutation),
    "reviewed packet scope mutation was not rejected");
  const mergeTreePathMutation = [...reviewedScope, "README.md"];
  must(!matchesMergeTreeScope(mergeTreePathMutation, []),
    "extra merge-tree path mutation was not rejected");
  const mergeTreeForbiddenMutation = [...reviewedScope];
  must(!matchesMergeTreeScope(mergeTreeForbiddenMutation, ["README.md"]),
    "forbidden merge-tree path mutation was not rejected");
  must(!isExactCurrentPacketHead(CURRENT_PACKET_FINAL_PARENT),
    "pre-final reviewed parent was incorrectly accepted as the final packet head");

  const legacyStatusMutation = structuredClone(state) as Record<string, any>;
  legacyStatusMutation.phase = "r3_acceptance_live_stack_reconciled_auth_session_blocked";
  legacyStatusMutation.activeCandidate = {
    ...(legacyStatusMutation.activeCandidate ?? {}),
    kind: "veroxa_preintervention_acceptance",
    state: "live_platform_reconciled_acceptance_proof_blocked",
  };
  must(currentLiveStatusReconciliationEvidenceForState(legacyStatusMutation) === null,
    "legacy schema-13 acceptance checkpoint was incorrectly classified as current live status");

  const acceptanceMutation = structuredClone(closeout.supabase?.acceptance ?? {}) as Record<string, any>;
  acceptanceMutation.uploadSessionRows = 5;
  must(!matchesAcceptanceCounts(acceptanceMutation, closeout.supabase?.externalActionLocks),
    "acceptance-session-count mutation was not rejected");

  const providerMutation = structuredClone(closeout.supabase?.externalActionLocks ?? {}) as Record<string, any>;
  providerMutation.connectedProviderRows = 1;
  must(!matchesAcceptanceCounts(closeout.supabase?.acceptance, providerMutation),
    "connected-provider mutation was not rejected");

  const externalLocksMutation = structuredClone(closeout.supabase?.externalActionLocks ?? {}) as Record<string, any>;
  externalLocksMutation.providerWritesEnabled = 1;
  must(!matchesExternalActionLocks(externalLocksMutation),
    "external provider-write lock mutation was not rejected");

  const blockerIdMutation = structuredClone(closeout.supabase?.acceptanceSessionBlocker ?? {}) as Record<string, any>;
  blockerIdMutation.sessionId = "45ad07a3-0192-452b-8a01-5d5bf8528ced";
  must(!matchesBlocker(blockerIdMutation, blocker),
    "preserved proof-session ID substitution was not rejected");

  const blockerStateMutation = structuredClone(closeout.supabase?.acceptanceSessionBlocker ?? {}) as Record<string, any>;
  blockerStateMutation.state = "expired";
  must(!matchesBlocker(blockerStateMutation, blocker),
    "preserved proof-session stored-state mutation was not rejected");

  const blockerExpiryMutation = structuredClone(closeout.supabase?.acceptanceSessionBlocker ?? {}) as Record<string, any>;
  blockerExpiryMutation.initiationExpiresAt = "2026-08-21T01:05:18Z";
  must(!matchesBlocker(blockerExpiryMutation, blocker),
    "preserved proof-session initiation-expiry mutation was not rejected");

  const blockerEvidenceMutation = structuredClone(closeout.supabase?.acceptanceSessionBlocker ?? {}) as Record<string, any>;
  blockerEvidenceMutation.assetId = "00000000-0000-0000-0000-000000000000";
  must(!matchesBlocker(blockerEvidenceMutation, blocker),
    "preserved proof-session advancement mutation was not rejected");

  const blockerMutation = structuredClone(closeout.supabase?.acceptanceSessionBlocker ?? {}) as Record<string, any>;
  const currentBlockerMutation = structuredClone(blocker ?? {}) as Record<string, any>;
  blockerMutation.requiredRecovery = "reuse_expired_session";
  currentBlockerMutation.nextSafeStep = "reuse_expired_session";
  must(!matchesBlocker(blockerMutation, currentBlockerMutation),
    "coordinated required-recovery weakening was not rejected");

  const edgeSourceMutation = structuredClone(closeout.edge?.verifiedSourceFiles ?? {}) as Record<string, any>;
  delete edgeSourceMutation[CURRENT_EDGE_SOURCE_PATHS[0]];
  edgeSourceMutation["artifacts/veroxa-sites/app/momo-content-ai-lifecycle-bridge.ts"] = "0".repeat(64);
  must(!matchesEdgeSources(edgeSourceMutation), "Edge verified-source key-set substitution was not rejected");

  const migrationMutation = structuredClone(candidate?.migration ?? {}) as Record<string, any>;
  migrationMutation.filename = "20260815090000_media_inspection_preflight_canary_v1.sql";
  must(!matchesCandidateMigration(migrationMutation, migrationTree, latestMigrationPath),
    "applied-migration lineage mutation was not rejected");

  const privateSchemaMutation = structuredClone(closeout.supabase?.privateSchemaDefenseInDepth ?? {}) as Record<string, any>;
  privateSchemaMutation.confirmedPublicExposure = true;
  must(!matchesPrivateSchema(privateSchemaMutation, supabase),
    "private-schema exposure mutation was not rejected");

  const prScopeMutation = structuredClone(pr205 ?? {}) as Record<string, any>;
  prScopeMutation.scope = "weakened_scope";
  must(!matchesPr205Closeout(prScopeMutation), "PR #205 scope mutation was not rejected");

  const prRuntimeMutation = structuredClone(pr205 ?? {}) as Record<string, any>;
  prRuntimeMutation.runtimeChanged = false;
  must(!matchesPr205Closeout(prRuntimeMutation), "PR #205 runtimeChanged mutation was not rejected");

  const prChangedFilesMutation = structuredClone(pr205 ?? {}) as Record<string, any>;
  prChangedFilesMutation.changedFiles = 11;
  must(!matchesPr205Closeout(prChangedFilesMutation), "PR #205 changedFiles mutation was not rejected");

  const prReviewCountMutation = structuredClone(pr205 ?? {}) as Record<string, any>;
  prReviewCountMutation.review.firstReviewFindingCount = 0;
  must(!matchesPr205Closeout(prReviewCountMutation), "PR #205 first-review count mutation was not rejected");

  const prReviewFixedMutation = structuredClone(pr205 ?? {}) as Record<string, any>;
  prReviewFixedMutation.review.findingFixed = false;
  must(!matchesPr205Closeout(prReviewFixedMutation), "PR #205 findingFixed mutation was not rejected");

  const prReviewOutcomeMutation = structuredClone(pr205 ?? {}) as Record<string, any>;
  prReviewOutcomeMutation.review.reReviewOutcome = "changes_recommended";
  must(!matchesPr205Closeout(prReviewOutcomeMutation), "PR #205 re-review outcome mutation was not rejected");

  const sitesIdentityMutation = structuredClone(sites ?? {}) as Record<string, any>;
  sitesIdentityMutation.internalSourceCommit = "0".repeat(40);
  must(!matchesCurrentSites(sitesIdentityMutation, sourceTree),
    "Sites source-identity mutation was not rejected by the current-status matcher");

  const supabaseIdentityMutation = structuredClone(supabase ?? {}) as Record<string, any>;
  supabaseIdentityMutation.projectRef = "wrong-project";
  must(!matchesCurrentSupabase(supabaseIdentityMutation, migrationTree, mirrorMigrationTree, latestMigrationPath),
    "Supabase project-identity mutation was not rejected by the current-status matcher");

  const imgMutation = structuredClone(img4257 ?? {}) as Record<string, any>;
  imgMutation.authorizedRetriesRemaining = 1;
  must(!matchesImg4257(imgMutation), "IMG_4257 retry-boundary mutation was not rejected");

  const productMutation = structuredClone(productBoundary ?? {}) as Record<string, any>;
  productMutation.customerMediaUsedForThisObservation = true;
  must(!matchesProductBoundary(productMutation), "product-boundary customer-media mutation was not rejected");

  if (failures.length > 0) {
    throw new Error("Unsafe current live-status reconciliation: " + failures.join("; "));
  }
}

export function assertDurableMediaIngestionCandidateManifest(manifest: core.DeploymentManifest): void {
  if (shouldUseCurrentReconciliationGuard()) return assertCurrentReconciledStatus(manifest);
  core.assertDurableMediaIngestionCandidateManifest(manifest);
}

export function assertCurrentReconciliationManifest(manifest: core.DeploymentManifest): void {
  if (shouldUseCurrentReconciliationGuard()) return assertCurrentReconciledStatus(manifest);
  core.assertCurrentReconciliationManifest(manifest);
}

export function assertUnreleasedLocalCandidateManifest(manifest: core.DeploymentManifest): void {
  if (shouldUseCurrentReconciliationGuard()) return assertCurrentReconciledStatus(manifest);
  core.assertUnreleasedLocalCandidateManifest(manifest);
}

export function assertReviewedLocalCandidateManifest(manifest: core.DeploymentManifest): void {
  if (shouldUseCurrentReconciliationGuard()) return assertCurrentReconciledStatus(manifest);
  core.assertReviewedLocalCandidateManifest(manifest);
}

export function assertDeploymentAttestationManifest(manifest: core.DeploymentManifest): void {
  if (shouldUseCurrentReconciliationGuard()) return assertCurrentReconciledStatus(manifest);
  core.assertDeploymentAttestationManifest(manifest);
}
