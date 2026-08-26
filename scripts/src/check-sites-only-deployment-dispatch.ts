import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { repoRoot, sha256File } from "./release-manifest";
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
    "PASS: Readiness-actor reconciliation changes no Sites application or Edge source and makes no Sites deployment claim.",
  );
} else if (isRetiredRestaurantSetupChecklistCandidate()) {
  assertRetiredRestaurantSetupChecklistCandidate();
  console.log(
    "PASS: Restaurant setup-checklist retirement binds the changed Sites source, changes no Edge source, and makes no premature Sites publication claim.",
  );
} else if (isMomoRealOwnerAuthorityCandidate()) {
  assertMomoRealOwnerAuthorityCandidate();
  console.log(
    "PASS: Momo owner-authority correction changes no Sites application or Edge source and makes no Sites deployment claim.",
  );
} else if (isClientUploadAuthorityRepairCandidate()) {
  assertClientUploadAuthorityRepairCandidate();
  console.log(
    "PASS: Client upload authority repair binds changed Sites source without claiming premature publication and changes no Edge source.",
  );
} else if (isReadyOutcomeReviewCandidate()) {
  assertReadyOutcomeReviewCandidate();
  console.log(
    "PASS: Ready outcome review binds changed Sites source without claiming premature publication and changes no Edge source.",
  );
} else if (isCodebasePolishCandidate()) {
  assertCodebasePolishCandidate();
  console.log(
    "PASS: codebase polish changes no Sites, Edge, or production source and makes no deployment claim.",
  );
} else if (isRestaurantMediaRequirementsRemovalReconciliation()) {
  assertRestaurantMediaRequirementsRemovalReconciliation();
  console.log(
    "PASS: the restaurant media follow-up preserves exact Sites and Edge candidate source while making no deployment or publication claim.",
  );
} else if (isMomoReadyV4BypassLockReconciliation()) {
  assertMomoReadyV4BypassLockReconciliation();
  console.log(
    "PASS: PR #214 preserves the exact 265-file Sites and ten-file Edge source while making no Sites or Edge deployment claim.",
  );
} else if (isIntegratedReleaseCandidate()) {
  assertIntegratedReleaseCandidate();
  const route = integratedReleaseCandidateBinding().route;
  const sourceOnlyPostMergeRoute = isIntegratedReleaseSourceOnlyPostMergeRoute(
    route,
  );
  console.log(
    isMomoVeroxaReadyV4Route(route)
      ? "PASS: exact Momo/Veroxa Ready v4 source binds the 263-file Sites candidate and updated ten-file Edge mirror while making no premature Sites or Edge deployment claim."
      : isMomoOwnerReadyV3Route(route)
      ? "PASS: exact Momo owner/Ready v3 source binds the 260-file Sites candidate, preserves the unchanged ten-file Edge source, and makes no premature Sites publication claim."
      : sourceOnlyPostMergeRoute
        ? "PASS: exact route-bound source topology preserves the 257-file Sites and ten-file Edge mirror hashes without asserting current deployment versions."
      : "PASS: exact 257-file Sites and ten-file Edge mirror source is production-bound only after green independent review and merge; Sites v68 and Edge v15 remain observed production now.",
  );
} else if (isNonceIntegrationCandidate()) {
  assertNonceIntegrationCandidate();
  console.log(
    "PASS: nonce integration is a non-final source checkpoint; Sites v68, Edge v15, and production migration count 60 remain the observed runtime.",
  );
} else if (isBackendIntegrationCandidate()) {
  assertBackendIntegrationCandidate();
  console.log(
    "PASS: backend integration is a non-final source checkpoint; Sites v68 and Edge v15 remain the observed production runtime.",
  );
} else if (isPortalSafetyCandidate()) {
  assertPortalSafetyCandidate();
  console.log(
    "PASS: portal-safety remains Sites-only source; v68 is still the deployed checkpoint and this candidate claims no publication, Edge change, reproof, or production parity.",
  );
} else if (isAuthorityCoherenceCandidate()) {
  assertCurrentAuthorityCoherence();
  console.log(
    "PASS: Sites-only authority guard proves v68 remains the exact deployed checkpoint and rejects any current-main parity, repair deployment, or reproof claim.",
  );
} else if (!isVer45ForwardCandidate()) {
  await import("./check-sites-only-deployment");
} else {
  assertVer45ForwardCandidate();
  const failures: string[] = [];
  const must = (condition: boolean, message: string): void => {
    if (!condition) failures.push(message);
  };
  const read = (relativePath: string): string =>
    readFileSync(resolve(repoRoot, relativePath), "utf8");

  for (const retiredPath of ["api/audit-requests.ts", "api/pilot-access.ts"]) {
    must(
      !existsSync(resolve(repoRoot, retiredPath)),
      `Retired Vercel artifact exists: ${retiredPath}`,
    );
  }
  const sentinelPath = resolve(repoRoot, "vercel.json");
  must(existsSync(sentinelPath), "Vercel shutdown sentinel is missing.");
  if (existsSync(sentinelPath)) {
    const sentinel = JSON.parse(readFileSync(sentinelPath, "utf8")) as {
      $schema?: string;
      git?: { deploymentEnabled?: boolean };
    };
    must(
      sentinel.$schema === "https://openapi.vercel.sh/vercel.json" &&
        sentinel.git?.deploymentEnabled === false &&
        JSON.stringify(Object.keys(sentinel).sort()) ===
          JSON.stringify(["$schema", "git"]),
      "vercel.json is not the exact inert shutdown sentinel.",
    );
  }

  const current = JSON.parse(
    read("artifacts/veroxa/docs/CURRENT_STATE.json"),
  ) as Record<string, any>;
  const closeout = JSON.parse(
    read("artifacts/veroxa/docs/VEROXA_LIVE_STATUS_CLOSEOUT_20260823.json"),
  ) as Record<string, any>;

  const inReview = current.phase === "r3_hosted_bridge_repair_in_review";
  const mergedDeploymentPending =
    current.phase === "r3_hosted_bridge_repair_merged_deployment_pending";
  must(
    inReview || mergedDeploymentPending,
    "CURRENT_STATE must identify an allowed VER-45 hosted bridge repair phase.",
  );

  if (inReview) {
    must(
      current.production?.github?.observedMainCommit ===
        "afcbbeacb9fd95acad30fad2a374e5860978710c" &&
        current.production?.github?.repairPullRequest === 207 &&
        current.production?.github?.repairPullRequestDraft === true &&
        current.production?.github?.runtimeChangedByPullRequest207 === false &&
        current.production?.github?.requiredWorkflowsGreenForRepair === false,
      "VER-45 Sites-only guard must preserve PR #206 as production main and PR #207 as an undeployed draft repair.",
    );
    must(
      current.production?.sites?.matchesObservedGitHubMainRuntimeSubtree ===
        true,
      "VER-45 in-review Sites checkpoint must still match merged PR #206 runtime.",
    );
  }

  if (mergedDeploymentPending) {
    must(
      current.production?.github?.observedMainCommit ===
        "07ceebd328e3452f9a3a299bf15c7a686e99256a" &&
        current.production?.github?.latestMergedPullRequest === 207 &&
        current.production?.github?.repairPullRequest === 207 &&
        current.production?.github?.repairPullRequestMerged === true &&
        current.production?.github?.repairPullRequestDraft === false &&
        current.production?.github?.repairMergeTreeMatchesReviewedHead ===
          true &&
        current.production?.github?.requiredWorkflowsGreenForRepair === true,
      "VER-45 Sites-only guard must bind the exact reviewed PR #207 merge.",
    );
    must(
      current.production?.sites?.matchesObservedGitHubMainRuntimeSubtree ===
        false &&
        current.production?.edge
          ?.allActiveFunctionBundleSourcesMatchObservedGitHubMain === false &&
        current.activeCandidate?.requiredGates?.repairSourceMerged === true &&
        current.activeCandidate?.requiredGates?.repairExactRuntimeDeployed ===
          false &&
        current.activeCandidate?.requiredGates?.repairRuntimeParityProven ===
          false,
      "VER-45 Sites-only guard must fail closed on runtime parity until the merged repair is deployed.",
    );
  }

  must(
    current.production?.sites?.version === 68 &&
      current.production?.sites?.deploymentStatus === "succeeded" &&
      current.production?.sites?.runtimeSubtreeFileCount === 248 &&
      current.production?.sites?.runtimeSubtreeSha256 ===
        "926e3a10e081e9b5f8924783add85cb022afc75549272352e9e416b53e3b1504",
    "VER-45 Sites-only guard must preserve the exact deployed Sites v68 production checkpoint until deployment.",
  );
  must(
    current.production?.edge?.contentLifecycleVersion === 15 &&
      current.production?.edge?.contentLifecycleV15ProofInvocationCount === 1 &&
      current.production?.edge?.lastObservedProofStatus === 403 &&
      current.production?.edge?.repairCandidateDeployed === false,
    "VER-45 Sites-only guard must preserve the consumed v15 safe-failure and deny a repair deployment claim.",
  );
  must(
    current.acceptanceBlocker?.proofState === "consumed_safe_failure" &&
      current.acceptanceBlocker
        ?.lastProofIntendedExpiredSessionRpcRejectionProven === false &&
      current.acceptanceBlocker?.lastProofTemporarySessionRevoked === true &&
      current.acceptanceBlocker?.reusableClientAuthorityAvailable === false &&
      current.activeCandidate?.freshProofAuthorizationAvailable === false,
    "VER-45 Sites-only guard must preserve the consumed proof boundary and forbid authority reuse.",
  );
  must(
    current.productBoundary
      ?.runtimeOrPlatformMutationPerformedAfterConsumedProof === false &&
      current.productBoundary?.secondAuthenticationProofPerformed === false &&
      current.productBoundary?.realMomoMediaTouched === false &&
      current.img4257?.authorizedRetriesRemaining === 0,
    "VER-45 Sites-only guard must preserve no production deployment, no second proof, no Momo media, and zero IMG_4257 retries.",
  );

  const externalLock = current.externalActionLock as
    | Record<string, unknown>
    | undefined;
  must(
    externalLock !== undefined &&
      Object.values(externalLock).every((value) => value === false),
    "VER-45 Sites-only guard requires every external-action lock to remain closed.",
  );
  must(
    closeout.ver45Repair?.pullRequest === 207 &&
      closeout.ver45Repair?.productionDeploymentExecuted === false &&
      closeout.ver45Repair?.freshLiveProofExecuted === false &&
      closeout.ver45Repair?.proofAuthorizationRequiredNow === false,
    "VER-45 closeout must not claim deployment, another live proof, or current proof authorization.",
  );
  if (mergedDeploymentPending) {
    must(
      closeout.ver45Repair?.status === "merged_deployment_pending" &&
        closeout.ver45Repair?.mergeTreeMatchesReviewedHead === true,
      "VER-45 closeout must preserve exact reviewed merge status before deployment.",
    );
  }
  must(
    closeout.preservedAcceptanceState?.uploadSessionRows === 4 &&
      closeout.preservedAcceptanceState?.registeredSessionRows === 0 &&
      closeout.preservedAcceptanceState?.assetRows === 0 &&
      closeout.preservedAcceptanceState?.readyPackageRows === 0 &&
      closeout.preservedAcceptanceState?.connectedProviderRows === 0 &&
      closeout.preservedAcceptanceState?.publishQueueRows === 0 &&
      closeout.preservedAcceptanceState?.publishAttemptRows === 0,
    "VER-45 Sites-only guard requires exact zero-advancement acceptance evidence.",
  );

  for (const rootPath of [
    "supabase/functions/_shared/bridge-public-key-transition.ts",
    "supabase/functions/_shared/momo-content-ai-lifecycle-contract.ts",
    "supabase/functions/momo-content-ai-dispatch-lifecycle/index.ts",
    "supabase/functions/momo-content-ai-lifecycle/index.ts",
    "supabase/functions/momo-content-ai-webhook-lifecycle/index.ts",
    "supabase/functions/momo-media-ai-lifecycle/index.ts",
    "supabase/config.toml",
  ]) {
    const sitesPath = `artifacts/veroxa-sites/${rootPath}`;
    must(
      existsSync(resolve(repoRoot, rootPath)) &&
        existsSync(resolve(repoRoot, sitesPath)) &&
        sha256File(resolve(repoRoot, rootPath)) ===
          sha256File(resolve(repoRoot, sitesPath)),
      `VER-45 Edge root/Sites closure drifted: ${rootPath}`,
    );
  }

  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: Sites remains the sole web target; VER-45 preserves the exact v68 production checkpoint, exact reviewed merge state, undeployed repair boundary, external locks, and terminal IMG_4257 policy.",
  );
}
