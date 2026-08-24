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
  integratedReleaseMomoOwnerReadyV3LocalBaseCommit,
  integratedReleaseMomoOwnerReadyV3Migration,
  integratedReleaseMomoOwnerReadyV3MigrationTreeSha256,
  integratedReleaseMomoOwnerReadyV3SitesTreeSha256,
  integratedReleaseMomoVeroxaReadyV4BaseCommit,
  integratedReleaseMomoVeroxaReadyV4EdgeFunctionTreeSha256,
  integratedReleaseMomoVeroxaReadyV4Migration,
  integratedReleaseMomoVeroxaReadyV4MigrationTreeSha256,
  integratedReleaseMomoVeroxaReadyV4SitesTreeSha256,
  integratedReleaseNonceLeaseMigration,
  integratedReleaseSitesTreeSha256,
  isIntegratedReleaseSourceOnlyPostMergeRoute,
  isMomoOwnerReadyV3Route,
  isMomoVeroxaReadyV4Route,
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
const momoOwnerReadyV3 = isMomoOwnerReadyV3Route(candidate.route);
const momoVeroxaReadyV4 = isMomoVeroxaReadyV4Route(candidate.route);
const syntheticMergeExecution =
  candidate.route === "github_pull_request_synthetic_merge" ||
  candidate.route === "post_merge_guard_fix_pull_request_merge" ||
  candidate.route === "momo_owner_ready_v3_pull_request_merge" ||
  candidate.route === "momo_veroxa_ready_v4_pull_request_merge";
const mainRouteCheckout =
  candidate.route === "github_main_exact_reviewed_merge" ||
  candidate.route === "post_merge_guard_fix_main_merge" ||
  candidate.route === "momo_owner_ready_v3_main_merge" ||
  candidate.route === "momo_veroxa_ready_v4_main_merge";
const guardFixExecution = candidate.route.startsWith("post_merge_guard_fix_");
const sourceOnlyPostMergeExecution =
  isIntegratedReleaseSourceOnlyPostMergeRoute(candidate.route);
const connectorProjectionReview =
  candidate.route === "main_pinned_connector_projection" ||
  candidate.route === "github_pull_request_synthetic_merge";
const momoOwnerReadyV3ProjectionReview =
  candidate.route === "momo_owner_ready_v3_projection" ||
  candidate.route === "momo_owner_ready_v3_pull_request_merge";
const momoVeroxaReadyV4ProjectionReview =
  candidate.route === "momo_veroxa_ready_v4_projection" ||
  candidate.route === "momo_veroxa_ready_v4_pull_request_merge";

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
  sitesTree.fileCount !==
    (momoVeroxaReadyV4 ? 263 : momoOwnerReadyV3 ? 260 : 257) ||
  sitesTree.sha256 !==
    (momoVeroxaReadyV4
      ? integratedReleaseMomoVeroxaReadyV4SitesTreeSha256
      : momoOwnerReadyV3
        ? integratedReleaseMomoOwnerReadyV3SitesTreeSha256
      : integratedReleaseSitesTreeSha256) ||
  rootFunctionsTree.sha256 !==
    (momoVeroxaReadyV4
      ? integratedReleaseMomoVeroxaReadyV4EdgeFunctionTreeSha256
      : integratedReleaseEdgeFunctionTreeSha256) ||
  sitesFunctionsTree.sha256 !==
    (momoVeroxaReadyV4
      ? integratedReleaseMomoVeroxaReadyV4EdgeFunctionTreeSha256
      : integratedReleaseEdgeFunctionTreeSha256) ||
  rootMigrationTree.fileCount !==
    (momoVeroxaReadyV4 ? 65 : momoOwnerReadyV3 ? 64 : 63) ||
  rootMigrationTree.sha256 !==
    (momoVeroxaReadyV4
      ? integratedReleaseMomoVeroxaReadyV4MigrationTreeSha256
      : momoOwnerReadyV3
        ? integratedReleaseMomoOwnerReadyV3MigrationTreeSha256
      : integratedReleaseMigrationTreeSha256) ||
  sitesMigrationTree.sha256 !==
    (momoVeroxaReadyV4
      ? integratedReleaseMomoVeroxaReadyV4MigrationTreeSha256
      : momoOwnerReadyV3
        ? integratedReleaseMomoOwnerReadyV3MigrationTreeSha256
      : integratedReleaseMigrationTreeSha256)
) {
  throw new Error("Integrated release attestation source hashes drifted");
}

const source = {
  sitesRuntime: {
    root: manifest.source.root,
    fileCount: sitesTree.fileCount,
    treeSha256: sitesTree.sha256,
    generatedPathExclusions: [...manifest.source.generatedPathExclusions],
    ...(sourceOnlyPostMergeExecution
      ? {
          changedByCandidate:
            momoVeroxaReadyV4 || momoOwnerReadyV3 || !guardFixExecution,
          liveDeploymentStateReverifiedByThisAttestation: false,
        }
      : { deployed: false }),
  },
  edgeFunctions: {
    canonicalRoot: "supabase/functions",
    sitesMirrorRoot: "artifacts/veroxa-sites/supabase/functions",
    fileCount: rootFunctionsTree.fileCount,
    canonicalTreeSha256: rootFunctionsTree.sha256,
    sitesMirrorTreeSha256: sitesFunctionsTree.sha256,
    exactMirrors: true,
    ...(sourceOnlyPostMergeExecution
      ? {
          changedByCandidate:
            momoVeroxaReadyV4 || (!guardFixExecution && !momoOwnerReadyV3),
          liveDeploymentStateReverifiedByThisAttestation: false,
        }
      : {
          configuredDeploymentTargets: [
            "momo-media-ai-lifecycle",
            "momo-content-ai-lifecycle",
            "momo-content-ai-webhook-lifecycle",
            "momo-content-ai-dispatch-lifecycle",
          ],
          activeFunctionHealthRecordsRequiredAfterDeploy: 7,
          deployed: false,
        }),
  },
  migrations: {
    canonicalRoot: manifest.migrations.root,
    sitesMirrorRoot: "artifacts/veroxa-sites/supabase/migrations",
    fileCount: rootMigrationTree.fileCount,
    canonicalTreeSha256: rootMigrationTree.sha256,
    sitesMirrorTreeSha256: sitesMigrationTree.sha256,
    exactMirrors: true,
    ...(sourceOnlyPostMergeExecution
      ? {
          preservedSourceTail: [
            integratedReleaseAuthPreflightMigration,
            integratedReleaseActorRightsMigration,
            integratedReleaseNonceLeaseMigration,
            ...(momoOwnerReadyV3
              ? [integratedReleaseMomoOwnerReadyV3Migration]
              : []),
            ...(momoVeroxaReadyV4
              ? [
                  integratedReleaseMomoOwnerReadyV3Migration,
                  integratedReleaseMomoVeroxaReadyV4Migration,
                ]
              : []),
          ],
          changedByCandidate:
            momoVeroxaReadyV4 || momoOwnerReadyV3 || !guardFixExecution,
          liveLedgerReverifiedByThisAttestation: false,
        }
      : {
          productionMigrationCountObserved: 60,
          orderedPendingMigrations: [
            integratedReleaseAuthPreflightMigration,
            integratedReleaseActorRightsMigration,
            integratedReleaseNonceLeaseMigration,
          ],
          applied: false,
        }),
  },
  historicalReadinessTracker: {
    path: "artifacts/veroxa-sites/app/momo-readiness-tracker.json",
    sha256: integratedReleaseImmutableTrackerSha256,
    scope: "immutable_subordinate_v22_history_not_current_r3_authority",
    changedByCandidate: false,
  },
};

const output = resolve(
  repoRoot,
  process.env.VEROXA_ATTESTATION_OUTPUT ||
    "tmp/veroxa-deployment-attestation.json",
);
mkdirSync(ensureParentPath(output), { recursive: true });
writeJson(output, {
  schemaVersion: momoVeroxaReadyV4
    ? 11
    : momoOwnerReadyV3
      ? 10
      : sourceOnlyPostMergeExecution
        ? 9
        : 8,
  recordKind: momoVeroxaReadyV4
    ? "momo_veroxa_ready_v4_ci_source_attestation"
    : momoOwnerReadyV3
      ? "momo_owner_ready_v3_ci_source_attestation"
    : sourceOnlyPostMergeExecution
      ? "veroxa_ci_source_topology_attestation"
    : "veroxa_ci_deployment_attestation",
  attestationScope: momoVeroxaReadyV4
    ? "exact_momo_veroxa_ready_v4_source_and_merge_topology_without_live_deployment_state_claim"
    : momoOwnerReadyV3
      ? "exact_momo_owner_truth_and_ready_v3_source_and_merge_topology_without_live_deployment_state_claim"
    : sourceOnlyPostMergeExecution
      ? "exact_ci_source_and_merge_topology_without_live_deployment_state_claim"
    : "exact_ci_integrated_release_tree_route_bound_production_only_after_green_review_and_merge",
  generatedAt: new Date().toISOString(),
  repository: manifest.canonicalRepository,
  ref: process.env.GITHUB_REF || null,
  githubSha,
  historicalManifestPath: repositoryRelative(deploymentManifestPath),
  historicalManifestSha256: sha256File(deploymentManifestPath),
  historicalManifestSchemaVersion: manifest.schemaVersion,
  candidateBinding: {
    packet: momoVeroxaReadyV4
      ? "momo_veroxa_ready_preparation_v4"
      : momoOwnerReadyV3
        ? "momo_owner_truth_and_ready_workflow_v3"
      : guardFixExecution
        ? "post_merge_release_guard_maintenance"
      : "integrated_authority_portal_backend_nonce_edge_mirror",
    packetBaseCommit: momoVeroxaReadyV4
      ? integratedReleaseMomoVeroxaReadyV4BaseCommit
      : momoOwnerReadyV3
        ? integratedReleaseMomoOwnerReadyV3LocalBaseCommit
      : guardFixExecution
        ? candidate.diffBaseCommit
      : integratedReleaseBaseCommit,
    mirrorPacketSource:
      guardFixExecution || momoOwnerReadyV3 || momoVeroxaReadyV4
        ? null
        : integratedReleaseMirrorCommit,
    semanticSourceLineage: sourceOnlyPostMergeExecution
      ? {
          exactDiffBase: candidate.diffBaseCommit,
          exactReviewHead: candidate.reviewHeadCommit,
          testedCheckout: candidate.testedCheckoutCommit,
          liveStateReverifiedByThisAttestation: false,
        }
      : integratedReleaseLineage,
    publicationProvenance: sourceOnlyPostMergeExecution
      ? {
          sourceAndTopologyOnly: true,
          liveDeploymentStateOutsideAttestation: true,
        }
      : candidate.route === "github_pull_request_synthetic_merge"
        ? {
            historicalPrePublicationSourceSnapshot: true,
            hostedPullRequestContextObserved: true,
            currentRemotePublicationStateAttested: false,
          }
        : integratedReleasePublicationProvenance,
    executionRoute: candidate.route,
    publicationRoute:
      candidate.route === "github_pull_request_synthetic_merge"
        ? "main_pinned_connector_projection"
        : candidate.route === "post_merge_guard_fix_pull_request_merge"
          ? "post_merge_guard_fix_projection"
          : candidate.route === "momo_owner_ready_v3_pull_request_merge"
            ? "momo_owner_ready_v3_projection"
            : candidate.route === "momo_veroxa_ready_v4_pull_request_merge"
              ? "momo_veroxa_ready_v4_projection"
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
    mainPinnedConnectorProjectionRoute: connectorProjectionReview,
    momoOwnerReadyV3ProjectionRoute: momoOwnerReadyV3ProjectionReview,
    momoVeroxaReadyV4ProjectionRoute: momoVeroxaReadyV4ProjectionReview,
    postMergeGuardMaintenanceRoute: guardFixExecution,
    exactMainRouteCheckout: mainRouteCheckout,
    exactCandidateSha: candidate.reviewHeadCommit,
    exactMainRouteCheckoutSha: mainRouteCheckout
      ? candidate.testedCheckoutCommit
      : null,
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
  source,
  currentProductionObservation: sourceOnlyPostMergeExecution
    ? momoVeroxaReadyV4
      ? {
          githubMainAtPacketStart:
            "b787cdaf50901b5f9fea4b8802f7b7da7d47ea08",
          sitesVersion: 70,
          sitesFileCount: 260,
          edgeMediaLifecycleVersion: 4,
          edgeContentLifecycleVersion: 16,
          migrationCount: 64,
          liveStateReverifiedByThisAttestation: false,
          productionMutationProvenByThisAttestation: false,
        }
      : momoOwnerReadyV3
      ? {
          githubMainAtPacketStart:
            "06e41af2fa5ff19dbd0f8d677853bf7fabead844",
          sitesVersion: 69,
          sitesFileCount: 257,
          edgeContentLifecycleVersion: 16,
          migrationCount: 63,
          liveStateReverifiedByThisAttestation: false,
          productionMutationProvenByThisAttestation: false,
        }
      : {
          liveStateReverifiedByThisAttestation: false,
          productionMutationProvenByThisAttestation: false,
        }
    : {
        githubMainAtPacketStart: "4e724606eb96cbf7b5ad338d8c23383a493dbca4",
        sitesVersion: 68,
        sitesFileCount: 248,
        edgeContentLifecycleVersion: 15,
        edgeProofInvocationCount: 1,
        lastProofStatus: 403,
        migrationCount: 60,
        productionMutationProvenByThisAttestation: false,
      },
  reviewAndMergeGate: sourceOnlyPostMergeExecution
    ? momoVeroxaReadyV4 || momoOwnerReadyV3
      ? {
          exactHeadChecksRequired: true,
          copilotUsed: false,
          copilotRequired: false,
          userReviewRequired: false,
          unresolvedReviewThreadsRequired: 0,
          exactReviewedTreeRequiredOnMain: true,
        }
      : {
          exactHeadChecksRequired: true,
          independentReviewRequired: true,
          independentReviewProvenByThisAttestation: false,
          unresolvedReviewThreadsRequired: 0,
          exactTwoParentReviewedTreeRequiredOnMain: true,
        }
    : integratedReleaseReviewAndMergeGate,
  authorization: sourceOnlyPostMergeExecution
    ? {
        sourceGuardMaintenanceOnly: guardFixExecution,
        userAuthorizedBuildAndDeploySequence: false,
        publicGithubPushRequiresExplicitApproval: momoVeroxaReadyV4,
        sitesDeploymentAuthorizedByThisAttestation: false,
        databaseMutationAuthorizedByThisAttestation: false,
        authCleanupAuthorizedByThisAttestation: false,
        freshProofAuthorizedByThisAttestation: false,
      }
    : integratedReleaseAuthorization,
  productionClaims: sourceOnlyPostMergeExecution
    ? {
        sitesRuntimeSourceChanged:
          momoVeroxaReadyV4 || momoOwnerReadyV3 || !guardFixExecution,
        edgeRuntimeSourceChanged:
          momoVeroxaReadyV4 || (!guardFixExecution && !momoOwnerReadyV3),
        migrationSourceChanged:
          momoVeroxaReadyV4 || momoOwnerReadyV3 || !guardFixExecution,
        liveStateReverified: false,
        productionMutationProven: false,
      }
    : integratedReleaseProductionClaims,
  proofAdmissionBlocker: sourceOnlyPostMergeExecution
    ? {
        liveProofStateReverified: false,
        freshProofClaimed: false,
      }
    : integratedReleaseProofAdmissionBlocker,
  hostedSupabasePreview: sourceOnlyPostMergeExecution
    ? {
        liveProjectStateReverified: false,
        databaseMutationClaimed: false,
      }
    : integratedReleaseHostedSupabasePreview,
  productionBoundSequence: sourceOnlyPostMergeExecution
    ? {
        requiredByThisAttestation: false,
        executedByThisAttestation: false,
      }
    : integratedReleaseDeploymentOrder,
  rollbackPolicy: sourceOnlyPostMergeExecution
    ? {
        scope: momoVeroxaReadyV4
          ? "momo_veroxa_ready_v4_source_candidate"
          : momoOwnerReadyV3
            ? "momo_owner_ready_v3_source_candidate"
          : guardFixExecution
            ? "source_guard_only"
          : "integrated_source_checkout",
        strategy: momoVeroxaReadyV4 || momoOwnerReadyV3
          ? "forward_only_database_repair_and_republish_a_compatible_exact_sites_source"
          : guardFixExecution
            ? "revert_the_exact_route_bound_guard_commit"
          : "use_the_separately_authorized_release_rollback_plan",
      }
    : integratedReleaseRollbackPolicy,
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
