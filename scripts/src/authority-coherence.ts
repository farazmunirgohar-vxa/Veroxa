import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertAuthorityCoherenceCandidate,
  authorityCoherenceBaseCommit,
} from "./authority-coherence-candidate";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const CURRENT_SECTION_BEGIN =
  "<!-- CURRENT_AUTHORITY_COHERENCE_20260823_BEGIN -->";
const CURRENT_SECTION_END = "<!-- CURRENT_AUTHORITY_COHERENCE_20260823_END -->";

const CURRENT_AUTHORITY_DOCS = [
  "AGENTS.md",
  "artifacts/veroxa/docs/ACTIVE_DOCS_INDEX.md",
  "artifacts/veroxa/docs/CHATGPT_SITES_MIGRATION_AND_SOURCE_OF_TRUTH.md",
  "artifacts/veroxa/docs/CURRENT_BUILD_STATUS.md",
  "artifacts/veroxa/docs/CURRENT_MILESTONE.md",
  "artifacts/veroxa/docs/README_CURRENT_STATE.md",
  "artifacts/veroxa/docs/RR_CHECKPOINT.md",
  "artifacts/veroxa/docs/VEROXA_CURRENT_MILESTONE.md",
  "artifacts/veroxa/docs/VEROXA_LOCKED_OPERATING_MEMORY.md",
] as const;

const CURRENT_MAIN_BASE = "4e724606eb96cbf7b5ad338d8c23383a493dbca4";
const PR207_MERGE = "07ceebd328e3452f9a3a299bf15c7a686e99256a";
const PR208_HEAD = "7bb9d95a1fe0db6bbe69d333298af53c1c659335";
const PR209_HEAD = "50d985322461949d13637f7796a2d8b372274f61";
const LIVE_SITES_SHA =
  "926e3a10e081e9b5f8924783add85cb022afc75549272352e9e416b53e3b1504";
const MAIN_SITES_SHA =
  "3b76d88549f86f6c4b75d31153e2d6ed413ff200c1fe4fff2bcd6888486eb5dd";
const CONSUMED_PROOF_CORRELATION_ID = "6e39e5f0-5ce7-4780-a4ea-ec7f79f2f9c1";
const INTEGRATED_BASE = "fb6fa75d3f91074cbbcc93818ac3f36caf5e6086";
const INTEGRATED_BASE_TREE =
  "d6b5ba3d68b20703f751a1a95338c7853f56461d";
const INTEGRATED_SITES_SHA =
  "40c25b9bb50abb3525c462743c41d10ee627bfe326f9f11ab03f3fc12f256660";
const INTEGRATED_MIGRATION_SHA =
  "16600fa4c2185299456ace94536640d25108d703f54d07f667ab23da0baaa96d";
const INTEGRATED_EDGE_SHA =
  "a85b28f3d3c2df022b18ebfdffd46241430355b45a6667645a5df6e1a3bcddb4";
const IMMUTABLE_TRACKER_SHA =
  "b71216fa15043d85b4bf51ce99a89f539c653213f47e26d7399d4913f7165bd1";
export const integratedReleaseLineage = {
  canonicalMainAtStart: CURRENT_MAIN_BASE,
  authorityPacket: "fb39d55a51ab43ec489d5fc8a20781690a740e32",
  portalPacket: "7406dff8791a99e601538caf8444e8ef78a1c9e2",
  backendPacketSource: "a4e99222afe8ddc78d7536922fa445f2539c1be4",
  backendIntegrationCheckpoint:
    "91258889eab88e141119b01ac2d71f9660ba015c",
  noncePacketSource: "64af25c5e804eb80afd274429981ccb24535a713",
  nonceIntegrationCheckpoint: INTEGRATED_BASE,
  mirrorPacketSource: "f406925549bec58c69e12507fc4bb61dec0d2123",
} as const;
export const integratedReleasePublicationProvenance = {
  localIntegrationRoute: {
    kind: "exact_two_parent_local_integration_merge",
    firstParent: INTEGRATED_BASE,
    secondParent: "f406925549bec58c69e12507fc4bb61dec0d2123",
    requiredChangedPathCount: 30,
    preserved: true,
  },
  connectorProjectionRoute: {
    kind: "exact_single_parent_main_pinned_connector_projection",
    soleParent: CURRENT_MAIN_BASE,
    requiredChangedPathCount: 66,
    requiredChangedPathListSha256:
      "379b9dc462c476c2c0852bffaca70de9d20c0109b9470b8f676de40d5d76832e",
    deleteRenameTypeChangeAllowed: false,
  },
  hostedPullRequestSyntheticMergeRoute: {
    kind: "exact_execution_only_github_pull_request_synthetic_merge",
    firstParent: CURRENT_MAIN_BASE,
    secondParentMustBeConnectorProjection: true,
    connectorHeadSoleParent: CURRENT_MAIN_BASE,
    testedTreeMustEqualConnectorReviewTree: true,
    githubEventName: "pull_request",
    githubBaseRef: "main",
    githubHeadRef: "release/integrated-candidate-20260823",
    requiredChangedPathCount: 66,
    requiredChangedPathListSha256:
      "379b9dc462c476c2c0852bffaca70de9d20c0109b9470b8f676de40d5d76832e",
    deleteRenameTypeChangeAllowed: false,
    executionOnly: true,
    provesRepositoryMerge: false,
  },
  gitTreeIdentityEmbeddedInSource: false,
  gitTreeIdentityMustBeReadFromExactAttestedCommit: true,
  localAndConnectorGitTreesMustMatch: true,
  connectorRemoteCommitPublished: false,
  connectorRemoteRefPublished: false,
  connectorPullRequestOpened: false,
  connectorIndependentReviewPassed: false,
  connectorExactTreeMerged: false,
  connectorTreeDeployed: false,
  githubMutationExecutedByThisLocalPacket: false,
} as const;
export const integratedReleaseOrderedPendingMigrations = [
  "20260823065000_acceptance_auth_session_preflight_v1.sql",
  "20260823090000_acceptance_actor_rights_binding_v1.sql",
  "20260823110000_acceptance_auth_proof_nonce_lease_v1.sql",
] as const;
export const integratedReleaseReviewAndMergeGate = {
  exactHeadRequiredWorkflows: [
    "CI",
    "Sites Verify",
    "Supabase Verify",
    "Veroxa Verify",
  ],
  requiredWorkflowsGreen: false,
  reviewRoute: "founder_authorized_independent_review_precedent_from_pr207",
  implementationOwnerMayReview: false,
  reviewerMustBeIsolatedFromImplementation: true,
  independentReviewerIdentityRecorded: false,
  independentFinalDeltaReviewPassed: false,
  unresolvedActionableThreadsMustEqual: 0,
  unresolvedActionableThreadsProven: false,
  exactReviewedTreeMergedToMain: false,
} as const;
export const integratedReleaseHostedSupabasePreview = {
  requiredRepositoryGate: false,
  knownStatus: "red_on_historical_data_less_migration17_scope_prerequisite",
  sqlstate: "55000",
  message: "momo_upload_to_ready_requires_exactly_one_enabled_scope",
  mayBeTreatedAsAuxiliaryOnlyWhenByteIdenticalToKnownFailure: true,
  canonicalSupabaseVerifyMustStillPass: true,
  historicalMigrationWeakeningAllowed: false,
} as const;
export const integratedReleaseAuthorization = {
  postExactHeadGreenReviewAndMergeDatabaseApplyAuthorized: true,
  postExactHeadGreenReviewAndMergeEdgeDeployAuthorized: true,
  postExactHeadGreenReviewAndMergeSitesDeployAuthorized: true,
  deploymentExecutionAuthorizedByThisUnreviewedLocalCheckout: false,
  authCleanupAuthorized: false,
  freshProofAuthorized: false,
  externalRestaurantActionAuthorized: false,
} as const;
export const integratedReleaseProductionClaims = {
  githubMergeProven: false,
  databaseMigrationsApplied: false,
  edgeDeployed: false,
  sitesPublished: false,
  productionParityProven: false,
  authCleanupPerformed: false,
  freshProofPerformed: false,
} as const;
export const integratedReleaseProofAdmissionBlocker = {
  observedIdentityHasPasswordCredential: true,
  observedSessionCount: 3,
  observedUnrevokedRefreshTokenCount: 3,
  blocksMigrationApply: false,
  blocksFreshProofAdmission: true,
  requiredBeforeFreshProof:
    "exact_passwordless_email_identity_and_zero_sessions_and_zero_unrevoked_refresh_authority",
  cleanupAuthorized: false,
} as const;
export const integratedReleaseDeploymentOrder = [
  "obtain exact-head green CI, Sites Verify, Supabase Verify, and Veroxa Verify plus founder-authorized independent final-delta review by a reviewer isolated from implementation and zero actionable unresolved threads",
  "merge the exact reviewed tree and refresh canonical main identity without predicting a merge SHA",
  "in a quiet window read the migration62 cross-actor alias mismatch count and require exactly zero",
  "apply migrations 61, 62, and 63 in order; read back ledger 63, RLS and FORCE RLS, service-only RPC grants, empty nonce tables, and dirty-Auth fail-closed predicates",
  "deploy the exact reviewed configured Edge lifecycle bundles from the root/Sites-equal source and read back versions, verify_jwt settings, bundle hashes, and all seven active-function health records",
  "publish the exact 257-file Sites source and verify apex, www, worker errors, and root/Sites source hashes",
  "record exact production parity; do not clean Auth or execute a proof without separate authority",
] as const;
export const integratedReleaseRollbackPolicy = {
  database:
    "forward_only_no_destructive_down_migration; stop and repair forward from preserved evidence",
  edge: "capture predeploy versions and hashes; restore only a schema-compatible exact prior bundle, otherwise retain fail-closed candidate runtime and repair forward",
  sites:
    "retain Sites v68 as the exact prior checkpoint and redeploy it only after confirming compatibility with the applied additive schema and active Edge bundles",
  proofDuringRollbackAuthorized: false,
  authCleanupDuringRollbackAuthorized: false,
} as const;
const PRODUCTION_BOUND_CURRENT_DOCS = new Set<string>([
  "artifacts/veroxa/docs/CURRENT_BUILD_STATUS.md",
  "artifacts/veroxa/docs/CURRENT_MILESTONE.md",
]);

function read(relativePath: string): string {
  return readFileSync(resolve(REPO_ROOT, relativePath), "utf8");
}

function currentSection(relativePath: string): string {
  const raw = read(relativePath);
  const begin = raw.indexOf(CURRENT_SECTION_BEGIN);
  const end = raw.indexOf(CURRENT_SECTION_END);
  if (begin < 0 || end <= begin) {
    throw new Error(
      `${relativePath} is missing the bounded current-authority coherence section`,
    );
  }
  return raw.slice(begin, end + CURRENT_SECTION_END.length);
}

export function assertInheritedAuthorityCoherence(): void {
  const failures: string[] = [];
  const must = (condition: boolean, message: string): void => {
    if (!condition) failures.push(message);
  };

  for (const path of CURRENT_AUTHORITY_DOCS) {
    let section = "";
    try {
      section = currentSection(path);
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
      continue;
    }
    const normalizedSection = section
      .replace(/[*_`]/gu, "")
      .replace(/\s+/gu, " ")
      .trim()
      .toLowerCase();
    for (const marker of [
      CURRENT_MAIN_BASE,
      "PR #208",
      "PR #207",
      "Sites v68",
      "content lifecycle Edge v15",
      "consumed safe failure",
      "one v15 proof invocation",
      "undeployed",
      "PR #209",
      "draft",
      "unapplied",
      "non-authorizing",
    ]) {
      must(
        normalizedSection.includes(marker.toLowerCase()),
        `${path} current authority is missing marker: ${marker}`,
      );
    }
    must(
      !/(proof remains unconsumed|authentication proof remains unconsumed|no v15 proof invocation|has no proof invocation|no request has reached v15|proof remains unperformed)/iu.test(
        normalizedSection,
      ),
      `${path} current authority revives the stale unconsumed-proof claim`,
    );
    must(
      !/Sites v68.{0,160}(matches|parity).{0,80}(current )?(GitHub )?main/iu.test(
        normalizedSection,
      ),
      `${path} current authority falsely claims Sites v68/current-main parity`,
    );
    must(
      /(?:live\/current-main source parity is false|production (?:therefore )?(?:is|remains) older than current main|current-main runtime (?:is|are) not (?:live|production) claims?)/u.test(
        normalizedSection,
      ),
      `${path} current authority does not explicitly deny Sites v68/current-main runtime parity`,
    );
    must(
      !/(?:pr #207(?:'s)?|ver-45|runtime repair).{0,160}\b(?:is|was|remains|has been)\s+deployed\b/u.test(
        normalizedSection,
      ) &&
        !/content lifecycle edge v16.{0,80}\b(?:is|was|remains|has been)\s+(?:live|active|deployed)\b/u.test(
          normalizedSection,
        ),
      `${path} current authority falsely promotes the undeployed PR #207 / Edge v16 repair to production`,
    );
    must(
      !/pr #209.{0,240}(?:\b(?:is|was|has been)\s+(?:merged|applied|deployed|authorized)\b|\bmigration\s+is\s+applied\b|\bruntime\s+is\s+deployed\b)/u.test(
        normalizedSection,
      ) && !/pr #209.{0,40}\b(?:authorizes|grants)\b/u.test(normalizedSection),
      `${path} current authority falsely grants PR #209 merge, apply, deployment, or production authority`,
    );
    if (PRODUCTION_BOUND_CURRENT_DOCS.has(path)) {
      for (const marker of [
        "257 files",
        "63-file mirrors",
        "independent",
        "isolated from implementation",
        "CI",
        "Sites Verify",
        "Supabase Verify",
        "Veroxa Verify",
        "zero actionable unresolved threads",
        "authorized only after",
        "forward-only",
        "Auth cleanup and fresh proof",
        "unauthorized",
        "immutable subordinate v22",
        "two-parent local integration",
        "single-parent connector projection",
        "synthetic PR merge",
        "66 changed paths",
        "not yet remote",
      ]) {
        must(
          normalizedSection.includes(marker.toLowerCase()),
          `${path} integrated release authority is missing marker: ${marker}`,
        );
      }
      must(
        !normalizedSection.includes("copilot"),
        `${path} must not route final review through unavailable Copilot credits`,
      );
    }
  }

  const state = JSON.parse(
    read("artifacts/veroxa/docs/CURRENT_STATE.json"),
  ) as Record<string, any>;
  const closeout = JSON.parse(
    read("artifacts/veroxa/docs/VEROXA_LIVE_STATUS_CLOSEOUT_20260823.json"),
  ) as Record<string, any>;
  const github = state.production?.github as Record<string, any> | undefined;
  const sites = state.production?.sites as Record<string, any> | undefined;
  const edge = state.production?.edge as Record<string, any> | undefined;
  const blocker = state.acceptanceBlocker as Record<string, any> | undefined;
  const coherence = state.authorityCoherence as Record<string, any> | undefined;
  const pr209 = state.openPullRequests?.pr209 as
    | Record<string, any>
    | undefined;
  const integrated = state.integratedReleaseCandidate as
    | Record<string, any>
    | undefined;

  must(
    state.phase === "r3_integrated_connector_projection_review_pending" &&
      state.currentVerdict ===
        "NOT READY — INTEGRATED SOURCE TREE; CONNECTOR PUBLICATION, EXACT-HEAD REVIEW, MERGE, DEPLOYMENT, AUTH CLEANUP, AND ACCEPTANCE REMAIN OPEN",
    "CURRENT_STATE must retain the fail-closed R3 phase and reconciled NOT READY verdict",
  );
  must(
    github?.observedMainCommitAtPacketStart === CURRENT_MAIN_BASE &&
      github.observedMainCommit === CURRENT_MAIN_BASE &&
      github.latestMergedPullRequestAtPacketStart === 208 &&
      github.latestMergedPullRequest === 208 &&
      github.pullRequest208Head === PR208_HEAD &&
      github.pullRequest208MergeTreeMatchesReviewedHead === true &&
      github.runtimeChangedByPullRequest208 === false &&
      github.latestRuntimeBearingPullRequest === 207 &&
      github.latestRuntimeBearingMergeCommit === PR207_MERGE,
    "CURRENT_STATE must distinguish PR #208 repository authority from PR #207 runtime-bearing source",
  );
  must(
    coherence?.packetBaseCommit === authorityCoherenceBaseCommit &&
      coherence.futureMergeCommit === null &&
      coherence.canonicalHeadMustBeReadLive === true &&
      coherence.runtimeSourceChanged === false &&
      coherence.edgeSourceChanged === false &&
      coherence.migrationSourceChanged === false &&
      coherence.productionMutationAuthorized === false,
    "CURRENT_STATE authority packet must bind the base without predicting or authorizing a future merge",
  );
  must(
    sites?.version === 68 &&
      sites.runtimeSubtreeFileCount === 248 &&
      sites.runtimeSubtreeSha256 === LIVE_SITES_SHA &&
      sites.observedGitHubMainRuntimeSubtreeFileCount === 249 &&
      sites.observedGitHubMainRuntimeSubtreeSha256 === MAIN_SITES_SHA &&
      sites.matchesObservedGitHubMainRuntimeSubtree === false,
    "CURRENT_STATE must preserve exact Sites v68 provenance and fail closed on current-main parity",
  );
  must(
    edge?.contentLifecycleVersion === 15 &&
      edge.contentLifecycleV15ProofInvocationCount === 1 &&
      edge.lastObservedProofStatus === 403 &&
      edge.repairCandidateDeployed === false &&
      edge.allActiveFunctionBundleSourcesMatchObservedGitHubMain === false,
    "CURRENT_STATE must preserve one failed v15 proof invocation and undeployed Edge repair",
  );
  must(
    blocker?.proofState === "consumed_safe_failure" &&
      blocker.lastProofCorrelationId === CONSUMED_PROOF_CORRELATION_ID &&
      blocker.lastProofIntendedExpiredSessionRpcRejectionProven === false &&
      blocker.lastProofTemporarySessionRevoked === true &&
      state.activeCandidate?.freshProofAuthorizationAvailable === false &&
      state.productBoundary?.secondAuthenticationProofPerformed === false,
    "CURRENT_STATE must preserve the consumed safe-failure proof and deny reproof authority",
  );
  must(
    pr209?.number === 209 &&
      pr209.state === "draft" &&
      pr209.baseCommit === CURRENT_MAIN_BASE &&
      pr209.observedHead === PR209_HEAD &&
      pr209.merged === false &&
      pr209.migrationApplied === false &&
      pr209.runtimeDeployed === false &&
      pr209.productionMutationAuthorized === false &&
      pr209.authCleanupAuthorized === false &&
      pr209.freshProofAuthorized === false,
    "CURRENT_STATE must keep PR #209 draft, unapplied, undeployed, and non-authorizing",
  );
  must(
    integrated?.state ===
      "local_integration_tree_connector_projection_supported_remote_review_and_merge_pending" &&
      integrated.packetBaseCommit === INTEGRATED_BASE &&
      integrated.packetBaseTree === INTEGRATED_BASE_TREE &&
      integrated.futureMergeCommit === null &&
      integrated.canonicalHeadMustBeReadLive === true &&
      JSON.stringify(integrated.lineage) ===
        JSON.stringify(integratedReleaseLineage) &&
      JSON.stringify(integrated.publicationProvenance) ===
        JSON.stringify(integratedReleasePublicationProvenance) &&
      integrated.runtimeSourceChanged === true &&
      integrated.sitesRuntimeSourceChanged === true &&
      integrated.canonicalRootEdgeSourceChangedFromMain === false &&
      integrated.sitesEdgeMirrorSourceChanged === true &&
      integrated.migrationSourceChanged === true &&
      integrated.sourceMirrorParityRestored === true,
    "CURRENT_STATE must bind the integrated packet to the exact nonce checkpoint without predicting a merge",
  );
  must(
    integrated?.candidateSitesRuntimeSubtreeFileCount === 257 &&
      integrated.candidateSitesRuntimeSubtreeSha256 === INTEGRATED_SITES_SHA &&
      integrated.edgeFunctionMirrorFileCount === 10 &&
      integrated.edgeFunctionMirrorTreeSha256 === INTEGRATED_EDGE_SHA &&
      integrated.candidateMigrationCount === 63 &&
      integrated.candidateMigrationTreeSha256 === INTEGRATED_MIGRATION_SHA &&
      JSON.stringify(integrated.orderedPendingMigrations) ===
        JSON.stringify(integratedReleaseOrderedPendingMigrations) &&
      integrated.historicalReadinessTracker?.path ===
        "artifacts/veroxa-sites/app/momo-readiness-tracker.json" &&
      integrated.historicalReadinessTracker?.sha256 ===
        IMMUTABLE_TRACKER_SHA &&
      integrated.historicalReadinessTracker?.changedByCandidate === false &&
      integrated.historicalReadinessTracker?.scope ===
        "immutable_subordinate_v22_history_not_current_r3_authority",
    "CURRENT_STATE integrated source hashes, mirror counts, or immutable tracker scope drifted",
  );
  must(
    JSON.stringify(integrated?.reviewAndMergeGate) ===
      JSON.stringify(integratedReleaseReviewAndMergeGate),
    "CURRENT_STATE review gate must exactly remain independent, isolated, four-workflow, identity-unrecorded, and unresolved-thread fail-closed",
  );
  must(
    JSON.stringify(integrated?.authorization) ===
        JSON.stringify(integratedReleaseAuthorization) &&
      JSON.stringify(integrated?.productionClaims) ===
        JSON.stringify(integratedReleaseProductionClaims),
    "CURRENT_STATE must separate conditional post-green deployment authority from this checkout's unproven production state",
  );
  must(
    JSON.stringify(integrated?.proofAdmissionBlocker) ===
        JSON.stringify(integratedReleaseProofAdmissionBlocker) &&
      JSON.stringify(integrated?.deploymentOrder) ===
        JSON.stringify(integratedReleaseDeploymentOrder) &&
      JSON.stringify(integrated?.rollbackPolicy) ===
        JSON.stringify(integratedReleaseRollbackPolicy),
    "CURRENT_STATE must preserve dirty-Auth proof blocking, ordered deployment, and fail-closed rollback authority",
  );
  must(
    JSON.stringify(integrated?.supabaseHostedPreview) ===
      JSON.stringify(integratedReleaseHostedSupabasePreview),
    "CURRENT_STATE must classify hosted Preview as the known auxiliary historical failure without weakening canonical Supabase Verify",
  );
  must(
    !String(JSON.stringify(integrated?.reviewAndMergeGate))
      .toLowerCase()
      .includes("copilot"),
    "CURRENT_STATE final review gate must not claim unavailable Copilot review",
  );
  must(
    closeout.verdict ===
      "NOT READY — VER-45 REPAIR MERGED; DEPLOYMENT AND REPROOF PENDING" &&
      closeout.github?.mainCommit === PR207_MERGE &&
      closeout.consumedProof?.edgeVersion === 15 &&
      closeout.consumedProof?.edgeStatus === 403 &&
      closeout.consumedProof?.freshProofAuthorizationAvailable === false &&
      closeout.ver45Repair?.productionDeploymentExecuted === false &&
      closeout.ver45Repair?.freshLiveProofExecuted === false,
    "Immutable 2026-08-23 closeout no longer preserves its exact PR #207 consumed-proof observation",
  );
  const locks = state.externalActionLock as Record<string, unknown> | undefined;
  must(
    locks !== undefined &&
      Object.values(locks).every((value) => value === false),
    "Every external-action lock must remain closed",
  );

  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    throw new Error("Current authority coherence guard failed");
  }
}

export function assertCurrentAuthorityCoherence(): void {
  assertAuthorityCoherenceCandidate();
  assertInheritedAuthorityCoherence();
}

export function assertIntegratedReleaseAuthorityCoherence(): void {
  assertInheritedAuthorityCoherence();
}

export const currentAuthorityDocs = CURRENT_AUTHORITY_DOCS;
