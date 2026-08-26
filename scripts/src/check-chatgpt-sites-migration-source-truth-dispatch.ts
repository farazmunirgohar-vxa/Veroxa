import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { repoRoot } from "./release-manifest";
import { isAuthorityCoherenceCandidate } from "./authority-coherence-candidate";
import { assertCurrentAuthorityCoherence } from "./authority-coherence";
import {
  assertPortalSafetyCandidate,
  isPortalSafetyCandidate,
} from "./portal-safety-candidate";
import {
  assertBackendIntegrationCandidate,
  isBackendIntegrationCandidate,
} from "./backend-integration-candidate";
import {
  assertNonceIntegrationCandidate,
  isNonceIntegrationCandidate,
} from "./nonce-integration-candidate";
import {
  assertIntegratedReleaseCandidate,
  integratedReleaseCandidateBinding,
  isIntegratedReleaseSourceOnlyPostMergeRoute,
  isIntegratedReleaseCandidate,
  isMomoOwnerReadyV3Route,
  isMomoVeroxaReadyV4Route,
} from "./integrated-release-candidate";
import {
  assertVer45ForwardCandidate,
  isVer45ForwardCandidate,
} from "./ver45-forward-candidate";
import {
  assertMomoReadyV4BypassLockReconciliation,
  isMomoReadyV4BypassLockReconciliation,
} from "./momo-ready-v4-bypass-lock-reconciliation";
import {
  assertReadyOutcomeReviewCandidate,
  isReadyOutcomeReviewCandidate,
} from "./ready-outcome-review-candidate";
import {
  assertCodebasePolishCandidate,
  isCodebasePolishCandidate,
} from "./codebase-polish-candidate";
import {
  assertRestaurantMediaRequirementsRemovalReconciliation,
  isRestaurantMediaRequirementsRemovalReconciliation,
} from "./restaurant-media-requirements-removal-reconciliation";
import {
  assertClientUploadAuthorityRepairCandidate,
  isClientUploadAuthorityRepairCandidate,
} from "./client-upload-authority-repair-candidate";
import {
  assertMomoRealOwnerAuthorityCandidate,
  isMomoRealOwnerAuthorityCandidate,
} from "./momo-real-owner-authority-candidate";
import {
  assertRetiredRestaurantSetupChecklistCandidate,
  isRetiredRestaurantSetupChecklistCandidate,
} from "./retired-restaurant-setup-checklist-candidate";
import {
  assertRetiredChecklistReadinessActorReconciliation,
  isRetiredChecklistReadinessActorReconciliation,
} from "./retired-checklist-readiness-actor-reconciliation";
if (isRetiredChecklistReadinessActorReconciliation()) {
  assertRetiredChecklistReadinessActorReconciliation();
  console.log(
    "PASS: The PR #220-rooted readiness-actor repair preserves exact migration/test mirrors and canonical GitHub source without claiming production apply.",
  );
} else if (isRetiredRestaurantSetupChecklistCandidate()) {
  assertRetiredRestaurantSetupChecklistCandidate();
  console.log(
    "PASS: Restaurant setup-checklist retirement preserves GitHub as canonical source and binds exact Restaurant, Team, Veroxa OS, migration, and test mirrors.",
  );
} else if (isMomoRealOwnerAuthorityCandidate()) {
  assertMomoRealOwnerAuthorityCandidate();
  console.log(
    "PASS: Momo owner-authority correction preserves GitHub as canonical source and mirrors the exact migration and integration test into Sites source.",
  );
} else if (isClientUploadAuthorityRepairCandidate()) {
  assertClientUploadAuthorityRepairCandidate();
  console.log(
    "PASS: Client upload authority repair changes only truthful Sites error handling and preserves GitHub as canonical source.",
  );
} else if (isReadyOutcomeReviewCandidate()) {
  assertReadyOutcomeReviewCandidate();
  console.log(
    "PASS: Ready outcome review preserves GitHub as canonical source and changes only the reviewed Sites outcome surface.",
  );
} else if (isCodebasePolishCandidate()) {
  assertCodebasePolishCandidate();
  console.log(
    "PASS: codebase polish preserves canonical GitHub/Sites source truth and changes no deployable application source.",
  );
} else if (isRestaurantMediaRequirementsRemovalReconciliation()) {
  assertRestaurantMediaRequirementsRemovalReconciliation();
  console.log(
    "PASS: the PR #214-rooted media follow-up binds the exact Sites, Edge, and mirrored 68-migration source while removing restaurant-facing technical requirements without claiming merge, publication, or database apply.",
  );
} else if (isMomoReadyV4BypassLockReconciliation()) {
  assertMomoReadyV4BypassLockReconciliation();
  console.log(
    "PASS: PR #214 binds the exact 265-file Sites candidate, mirrored 67-migration source, preview-only prerequisite, and forward-only Ready v4 bypass lock without claiming publication or database apply.",
  );
} else if (isIntegratedReleaseCandidate()) {
  assertIntegratedReleaseCandidate();
  const route = integratedReleaseCandidateBinding().route;
  const sourceOnlyPostMergeRoute = isIntegratedReleaseSourceOnlyPostMergeRoute(
    route,
  );
  console.log(
    isMomoVeroxaReadyV4Route(route)
      ? "PASS: exact Momo/Veroxa Ready v4 source binds the 263-file Sites candidate, byte-mirrored migration 65, and updated media lifecycle while preserving the observed v70/64-migration live baseline and making no premature deployment claim."
      : isMomoOwnerReadyV3Route(route)
      ? "PASS: exact Momo owner/Ready v3 source binds the 260-file Sites candidate and mirrored migration 64 while preserving the observed v69/63-migration live baseline and making no premature deployment claim."
      : sourceOnlyPostMergeRoute
        ? "PASS: exact route-bound source topology preserves the 257-file Sites source tree without making a Sites publication, Auth-state, or proof claim."
      : "PASS: integrated authority, portal, backend, nonce, and Edge-mirror source is exact; deployment is conditional on green independent review and merge, while Auth cleanup and proof remain unauthorized.",
  );
} else if (isNonceIntegrationCandidate()) {
  assertNonceIntegrationCandidate();
  console.log(
    "PASS: nonce semantics are rebuilt on the exact integrated backend base; three migrations remain pending and no production action, Auth cleanup, or proof is claimed.",
  );
} else if (isBackendIntegrationCandidate()) {
  assertBackendIntegrationCandidate();
  console.log(
    "PASS: backend semantics are rebuilt on the exact authority-plus-portal base; migrations remain pending and no production action or proof is claimed.",
  );
} else if (isPortalSafetyCandidate()) {
  assertPortalSafetyCandidate();
  console.log(
    "PASS: portal-safety preserves coherent source authority, exact v68 deployed provenance, closed external locks, no real Momo media, and no Momo GO claim.",
  );
} else if (isAuthorityCoherenceCandidate()) {
  assertCurrentAuthorityCoherence();
  console.log(
    "PASS: ChatGPT Sites source truth preserves exact v68 provenance, current-main non-parity, undeployed VER-45 repair, consumed proof authority, and the non-authorizing PR #209 draft.",
  );
} else if (!isVer45ForwardCandidate()) {
  await import("./check-chatgpt-sites-migration-source-truth");
} else {
  assertVer45ForwardCandidate();
  const read = (relativePath: string): string =>
    readFileSync(resolve(repoRoot, relativePath), "utf8");
  const current = JSON.parse(
    read("artifacts/veroxa/docs/CURRENT_STATE.json"),
  ) as Record<string, any>;
  const closeout = JSON.parse(
    read("artifacts/veroxa/docs/VEROXA_LIVE_STATUS_CLOSEOUT_20260823.json"),
  ) as Record<string, any>;
  const failures: string[] = [];
  const must = (condition: boolean, message: string): void => {
    if (!condition) failures.push(message);
  };

  const inReview = current.phase === "r3_hosted_bridge_repair_in_review";
  const mergedDeploymentPending =
    current.phase === "r3_hosted_bridge_repair_merged_deployment_pending";
  must(
    inReview || mergedDeploymentPending,
    "CURRENT_STATE must identify an allowed VER-45 hosted bridge repair phase",
  );

  if (inReview) {
    must(
      current.production?.github?.observedMainCommit ===
        "afcbbeacb9fd95acad30fad2a374e5860978710c",
      "CURRENT_STATE must preserve merged PR #206 as production main while VER-45 is in review",
    );
    must(
      current.production?.github?.repairPullRequest === 207 &&
        current.production?.github?.repairPullRequestDraft === true,
      "CURRENT_STATE must identify draft PR #207 without claiming merge",
    );
  }

  if (mergedDeploymentPending) {
    must(
      current.production?.github?.observedMainCommit ===
        "07ceebd328e3452f9a3a299bf15c7a686e99256a" &&
        current.production?.github?.latestMergedPullRequest === 207 &&
        current.production?.github?.repairPullRequest === 207 &&
        current.production?.github?.repairPullRequestDraft === false &&
        current.production?.github?.repairPullRequestMerged === true &&
        current.production?.github?.repairReviewedHead ===
          "5ce50323bbedf191af3722bb24dc94a1ccc8edf6" &&
        current.production?.github?.repairMergeCommit ===
          "07ceebd328e3452f9a3a299bf15c7a686e99256a" &&
        current.production?.github?.repairMergeTreeMatchesReviewedHead ===
          true &&
        current.production?.github?.requiredWorkflowsGreenForRepair === true &&
        current.production?.github?.independentFinalDeltaReviewPassed ===
          true &&
        current.production?.github?.unresolvedReviewThreads === 0,
      "CURRENT_STATE must bind the exact reviewed PR #207 merge and completed pre-deploy gates",
    );
    must(
      current.activeCandidate?.state === "repair_merged_deployment_pending" &&
        current.activeCandidate?.requiredGates?.repairSourceMerged === true &&
        current.activeCandidate?.requiredGates?.repairExactRuntimeDeployed ===
          false &&
        current.activeCandidate?.requiredGates?.repairRuntimeParityProven ===
          false,
      "CURRENT_STATE must distinguish merged repair source from undeployed production runtime",
    );
    must(
      current.production?.sites?.matchesObservedGitHubMainRuntimeSubtree ===
        false &&
        current.production?.edge
          ?.allActiveFunctionBundleSourcesMatchObservedGitHubMain === false &&
        current.production?.edge?.contentLifecycleVersion === 15 &&
        current.production?.edge?.repairCandidateDeployed === false,
      "CURRENT_STATE must fail closed on Sites/Edge parity until the reviewed repair is deployed",
    );
  }

  must(
    current.acceptanceBlocker?.proofState === "consumed_safe_failure" &&
      current.acceptanceBlocker?.lastProofHttpStatus === 403 &&
      current.acceptanceBlocker
        ?.lastProofIntendedExpiredSessionRpcRejectionProven === false,
    "CURRENT_STATE must preserve the consumed safe-failure proof truth",
  );
  must(
    current.acceptanceBlocker?.lastProofCorrelationId ===
      "6e39e5f0-5ce7-4780-a4ea-ec7f79f2f9c1",
    "CURRENT_STATE must bind the consumed proof correlation ID",
  );
  must(
    current.activeCandidate?.freshProofAuthorizationAvailable === false &&
      current.acceptanceBlocker?.reusableClientAuthorityAvailable === false,
    "CURRENT_STATE must deny reuse of the consumed proof authority",
  );
  must(
    current.productBoundary?.secondAuthenticationProofPerformed === false &&
      current.productBoundary?.realMomoMediaTouched === false &&
      current.img4257?.authorizedRetriesRemaining === 0,
    "CURRENT_STATE must preserve the no-second-proof, no-Momo-media, and IMG_4257 locks",
  );
  must(
    closeout.verdict?.startsWith("NOT READY") === true,
    "VER-45 closeout must remain NOT READY",
  );
  must(
    closeout.consumedProof?.edgeVersion === 15 &&
      closeout.consumedProof?.edgeStatus === 403 &&
      closeout.consumedProof?.intendedExpiredSessionRpcRejectionProven ===
        false &&
      closeout.consumedProof?.freshProofAuthorizationAvailable === false,
    "VER-45 closeout must preserve the exact failed proof boundary",
  );
  must(
    closeout.preservedAcceptanceState?.uploadSessionRows === 4 &&
      closeout.preservedAcceptanceState?.registeredSessionRows === 0 &&
      closeout.preservedAcceptanceState?.assetRows === 0 &&
      closeout.preservedAcceptanceState?.readyPackageRows === 0 &&
      closeout.preservedAcceptanceState?.connectedProviderRows === 0 &&
      closeout.preservedAcceptanceState?.publishQueueRows === 0 &&
      closeout.preservedAcceptanceState?.publishAttemptRows === 0,
    "VER-45 closeout must preserve zero advancement at every external boundary",
  );
  must(
    closeout.ver45Repair?.pullRequest === 207 &&
      closeout.ver45Repair?.freshLiveProofExecuted === false &&
      closeout.ver45Repair?.productionDeploymentExecuted === false &&
      closeout.ver45Repair?.proofAuthorizationRequiredNow === false,
    "VER-45 closeout must not claim deployment, a second proof, or current proof authorization",
  );
  if (mergedDeploymentPending) {
    must(
      closeout.ver45Repair?.status === "merged_deployment_pending" &&
        closeout.ver45Repair?.reviewedHead ===
          "5ce50323bbedf191af3722bb24dc94a1ccc8edf6" &&
        closeout.ver45Repair?.mergeCommit ===
          "07ceebd328e3452f9a3a299bf15c7a686e99256a" &&
        closeout.ver45Repair?.mergeTreeMatchesReviewedHead === true,
      "VER-45 closeout must bind the exact reviewed merge before deployment",
    );
  }

  for (const path of [
    "AGENTS.md",
    "artifacts/veroxa/docs/ACTIVE_DOCS_INDEX.md",
    "artifacts/veroxa/docs/CHATGPT_SITES_MIGRATION_AND_SOURCE_OF_TRUTH.md",
    "artifacts/veroxa/docs/CURRENT_BUILD_STATUS.md",
    "artifacts/veroxa/docs/README_CURRENT_STATE.md",
    "artifacts/veroxa/docs/RR_CHECKPOINT.md",
    "artifacts/veroxa/docs/VEROXA_CURRENT_MILESTONE.md",
    "artifacts/veroxa/docs/VEROXA_LOCKED_OPERATING_MEMORY.md",
  ]) {
    must(
      !/^(<<<<<<<|=======|>>>>>>>)/mu.test(read(path)),
      `${path} contains merge markers`,
    );
  }

  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: VER-45 source truth preserves the consumed safe-failure proof, exact reviewed merge state, deployment boundary, external locks, and no Momo GO claim.",
  );
}
