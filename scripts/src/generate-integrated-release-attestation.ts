import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  integratedReleaseAuthorization,
  integratedReleaseDeploymentOrder,
  integratedReleaseHostedSupabasePreview,
  integratedReleaseLineage,
  integratedReleasePublicationProvenance,
  integratedReleaseProductionClaims,
  integratedReleaseProofAdmissionBlocker,
  integratedReleaseReviewAndMergeGate,
  integratedReleaseRollbackPolicy,
} from "./authority-coherence";
import {
  assertIntegratedReleaseAttestableCheckout,
  integratedReleaseActorRightsMigration,
  integratedReleaseAuthPreflightMigration,
  integratedReleaseBaseCommit,
  integratedReleaseCandidateBinding,
  integratedReleaseEdgeFunctionTreeSha256,
  integratedReleaseImmutableTrackerSha256,
  integratedReleaseMirrorCommit,
  integratedReleaseMigrationTreeSha256,
  integratedReleaseNonceLeaseMigration,
  integratedReleaseSitesTreeSha256,
} from "./integrated-release-candidate";
import {
  deploymentManifestPath,
  ensureParentPath,
  hashTree,
  readDeploymentManifest,
  repoRoot,
  repositoryRelative,
  sha256File,
  writeJson,
} from "./release-manifest";

const githubSha = (process.env.GITHUB_SHA || "").trim().toLowerCase();
if (!/^[a-f0-9]{40}$/u.test(githubSha)) {
  throw new Error(
    "GITHUB_SHA must identify the exact committed integrated release checkout",
  );
}
assertIntegratedReleaseAttestableCheckout(githubSha);
const candidate = integratedReleaseCandidateBinding();
const syntheticMergeExecution =
  candidate.route === "github_pull_request_synthetic_merge";
const connectorProjectionReview =
  candidate.route !== "local_two_parent_integration_merge";

const manifest = readDeploymentManifest();
const sitesTree = hashTree(resolve(repoRoot, manifest.source.root), {
  exclusions: manifest.source.generatedPathExclusions,
});
const rootFunctionsTree = hashTree(resolve(repoRoot, "supabase/functions"));
const sitesFunctionsTree = hashTree(
  resolve(repoRoot, "artifacts/veroxa-sites/supabase/functions"),
);
const rootMigrationTree = hashTree(
  resolve(repoRoot, manifest.migrations.root),
  { suffix: ".sql" },
);
const sitesMigrationTree = hashTree(
  resolve(repoRoot, "artifacts/veroxa-sites/supabase/migrations"),
  { suffix: ".sql" },
);
if (
  sitesTree.fileCount !== 257 ||
  sitesTree.sha256 !== integratedReleaseSitesTreeSha256 ||
  rootFunctionsTree.sha256 !== integratedReleaseEdgeFunctionTreeSha256 ||
  sitesFunctionsTree.sha256 !== integratedReleaseEdgeFunctionTreeSha256 ||
  rootMigrationTree.fileCount !== 63 ||
  rootMigrationTree.sha256 !== integratedReleaseMigrationTreeSha256 ||
  sitesMigrationTree.sha256 !== integratedReleaseMigrationTreeSha256
) {
  throw new Error("Integrated release attestation source hashes drifted");
}

const output = resolve(
  repoRoot,
  process.env.VEROXA_ATTESTATION_OUTPUT ||
    "tmp/veroxa-deployment-attestation.json",
);
mkdirSync(ensureParentPath(output), { recursive: true });
writeJson(output, {
  schemaVersion: 8,
  recordKind: "veroxa_ci_deployment_attestation",
  attestationScope:
    "exact_ci_integrated_release_tree_route_bound_production_only_after_green_review_and_merge",
  generatedAt: new Date().toISOString(),
  repository: manifest.canonicalRepository,
  ref: process.env.GITHUB_REF || null,
  githubSha,
  historicalManifestPath: repositoryRelative(deploymentManifestPath),
  historicalManifestSha256: sha256File(deploymentManifestPath),
  historicalManifestSchemaVersion: manifest.schemaVersion,
  candidateBinding: {
    packet: "integrated_authority_portal_backend_nonce_edge_mirror",
    packetBaseCommit: integratedReleaseBaseCommit,
    mirrorPacketSource: integratedReleaseMirrorCommit,
    semanticSourceLineage: integratedReleaseLineage,
    publicationProvenance: integratedReleasePublicationProvenance,
    executionRoute: candidate.route,
    publicationRoute: syntheticMergeExecution
      ? "main_pinned_connector_projection"
      : candidate.route,
    commitDiffBase: candidate.diffBaseCommit,
    exactParentCommits: candidate.parentCommits,
    testedCheckoutSha: candidate.testedCheckoutCommit,
    testedCheckoutGitTreeObjectId: candidate.testedCheckoutGitTreeObjectId,
    exactReviewHeadSha: candidate.reviewHeadCommit,
    exactReviewHeadParentCommits: candidate.reviewHeadParentCommits,
    exactReviewHeadGitTreeObjectId: candidate.reviewHeadGitTreeObjectId,
    testedCheckoutTreeMatchesExactReviewHead:
      candidate.testedCheckoutGitTreeObjectId ===
      candidate.reviewHeadGitTreeObjectId,
    hostedPullRequestSyntheticMergeExecution: syntheticMergeExecution,
    hostedPullRequestSyntheticMergeSha: syntheticMergeExecution
      ? candidate.testedCheckoutCommit
      : null,
    connectorProjectionReviewHeadSha: connectorProjectionReview
      ? candidate.reviewHeadCommit
      : null,
    gitTreeObjectId: candidate.testedCheckoutGitTreeObjectId,
    exactChangedPathCount: candidate.changedPathCount,
    exactChangedPathListSha256: candidate.changedPathListSha256,
    localTwoParentIntegrationRoute:
      candidate.route === "local_two_parent_integration_merge",
    mainPinnedConnectorProjectionRoute:
      connectorProjectionReview,
    exactCandidateSha: candidate.reviewHeadCommit,
    futureMergeCommit: null,
    exactAllowlist: candidate.exactAllowlist,
    provesRemoteCommitPublication: false,
    provesRemoteRefPublication: false,
    provesPullRequestCreation: false,
    provesIndependentReview: false,
    provesGitHubMerge: false,
    provesDatabaseMigrationApply: false,
    provesEdgeDeployment: false,
    provesSitesPublication: false,
    provesProductionParity: false,
    provesAuthCleanup: false,
    provesFreshProof: false,
  },
  source: {
    sitesRuntime: {
      root: manifest.source.root,
      fileCount: sitesTree.fileCount,
      treeSha256: sitesTree.sha256,
      generatedPathExclusions: [...manifest.source.generatedPathExclusions],
      deployed: false,
    },
    edgeFunctions: {
      canonicalRoot: "supabase/functions",
      sitesMirrorRoot: "artifacts/veroxa-sites/supabase/functions",
      fileCount: rootFunctionsTree.fileCount,
      canonicalTreeSha256: rootFunctionsTree.sha256,
      sitesMirrorTreeSha256: sitesFunctionsTree.sha256,
      exactMirrors: true,
      configuredDeploymentTargets: [
        "momo-media-ai-lifecycle",
        "momo-content-ai-lifecycle",
        "momo-content-ai-webhook-lifecycle",
        "momo-content-ai-dispatch-lifecycle",
      ],
      activeFunctionHealthRecordsRequiredAfterDeploy: 7,
      deployed: false,
    },
    migrations: {
      canonicalRoot: manifest.migrations.root,
      sitesMirrorRoot: "artifacts/veroxa-sites/supabase/migrations",
      fileCount: rootMigrationTree.fileCount,
      canonicalTreeSha256: rootMigrationTree.sha256,
      sitesMirrorTreeSha256: sitesMigrationTree.sha256,
      exactMirrors: true,
      productionMigrationCountObserved: 60,
      orderedPendingMigrations: [
        integratedReleaseAuthPreflightMigration,
        integratedReleaseActorRightsMigration,
        integratedReleaseNonceLeaseMigration,
      ],
      applied: false,
    },
    historicalReadinessTracker: {
      path: "artifacts/veroxa-sites/app/momo-readiness-tracker.json",
      sha256: integratedReleaseImmutableTrackerSha256,
      scope: "immutable_subordinate_v22_history_not_current_r3_authority",
      changedByCandidate: false,
    },
  },
  currentProductionObservation: {
    githubMainAtPacketStart:
      "4e724606eb96cbf7b5ad338d8c23383a493dbca4",
    sitesVersion: 68,
    sitesFileCount: 248,
    edgeContentLifecycleVersion: 15,
    edgeProofInvocationCount: 1,
    lastProofStatus: 403,
    migrationCount: 60,
    productionMutationProvenByThisAttestation: false,
  },
  reviewAndMergeGate: integratedReleaseReviewAndMergeGate,
  authorization: integratedReleaseAuthorization,
  productionClaims: integratedReleaseProductionClaims,
  proofAdmissionBlocker: integratedReleaseProofAdmissionBlocker,
  hostedSupabasePreview: integratedReleaseHostedSupabasePreview,
  productionBoundSequence: integratedReleaseDeploymentOrder,
  rollbackPolicy: integratedReleaseRollbackPolicy,
  safety: {
    authCleanupAuthorized: false,
    freshProofAuthorized: false,
    realCustomerMediaAllowed: false,
    img4257Allowed: false,
    providerConnectionAllowed: false,
    publishingAllowed: false,
    schedulingAllowed: false,
    messagingAllowed: false,
    otherExternalRestaurantActionAllowed: false,
  },
});

console.log(
  "Generated exact-SHA integrated release source attestation at " + output,
);
