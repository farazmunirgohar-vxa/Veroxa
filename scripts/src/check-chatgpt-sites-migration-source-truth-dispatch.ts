import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { repoRoot } from "./release-manifest";
import {
  assertVer45ForwardCandidate,
  isVer45ForwardCandidate,
} from "./ver45-forward-candidate";
import {
  assertVer46ForwardCandidate,
  isVer46ForwardCandidate,
} from "./ver46-forward-candidate";

if (isVer46ForwardCandidate()) {
  assertVer46ForwardCandidate();
  const current = JSON.parse(
    readFileSync(resolve(repoRoot, "artifacts/veroxa/docs/CURRENT_STATE.json"), "utf8"),
  ) as Record<string, any>;
  const closeout = JSON.parse(
    readFileSync(
      resolve(repoRoot, "artifacts/veroxa/docs/VEROXA_LIVE_STATUS_CLOSEOUT_20260823.json"),
      "utf8",
    ),
  ) as Record<string, any>;
  const failures: string[] = [];
  const must = (condition: boolean, message: string): void => {
    if (!condition) failures.push(message);
  };
  must(
    current.phase === "r3_hosted_bridge_repair_merged_deployment_pending",
    "VER-46 must preserve the merged/undeployed VER-45 source-of-truth phase.",
  );
  must(
    current.acceptanceBlocker?.proofState === "consumed_safe_failure" &&
      current.acceptanceBlocker?.lastProofTemporarySessionRevoked === true &&
      current.acceptanceBlocker?.lastProofIntendedExpiredSessionRpcRejectionProven === false &&
      current.activeCandidate?.freshProofAuthorizationAvailable === false,
    "VER-46 must preserve the consumed proof boundary and deny fresh proof authority.",
  );
  must(
    current.production?.sites?.version === 68 &&
      current.production?.edge?.contentLifecycleVersion === 15 &&
      current.production?.edge?.repairCandidateDeployed === false &&
      current.productBoundary?.runtimeOrPlatformMutationPerformedAfterConsumedProof === false &&
      current.productBoundary?.secondAuthenticationProofPerformed === false,
    "VER-46 source truth must preserve the undeployed production runtime and no-second-proof boundary.",
  );
  must(
    closeout.ver45Repair?.productionDeploymentExecuted === false &&
      closeout.ver45Repair?.freshLiveProofExecuted === false &&
      closeout.verdict?.startsWith("NOT READY") === true,
    "VER-46 must preserve VER-45 closeout as deployment-free, proof-free, and NOT READY.",
  );
  const externalLock = current.externalActionLock as Record<string, unknown> | undefined;
  must(
    externalLock !== undefined && Object.values(externalLock).every((value) => value === false) &&
      current.img4257?.authorizedRetriesRemaining === 0,
    "VER-46 must preserve every external-action lock and terminal IMG_4257 state.",
  );
  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: VER-46 preserves current production/source truth while adding only a pending service-only Auth-session preflight; no cleanup, deployment, proof, or Momo GO is claimed.",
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
  must(inReview || mergedDeploymentPending,
    "CURRENT_STATE must identify an allowed VER-45 hosted bridge repair phase");

  if (inReview) {
    must(current.production?.github?.observedMainCommit ===
      "afcbbeacb9fd95acad30fad2a374e5860978710c",
      "CURRENT_STATE must preserve merged PR #206 as production main while VER-45 is in review");
    must(current.production?.github?.repairPullRequest === 207 &&
      current.production?.github?.repairPullRequestDraft === true,
      "CURRENT_STATE must identify draft PR #207 without claiming merge");
  }

  if (mergedDeploymentPending) {
    must(current.production?.github?.observedMainCommit ===
        "07ceebd328e3452f9a3a299bf15c7a686e99256a" &&
      current.production?.github?.latestMergedPullRequest === 207 &&
      current.production?.github?.repairPullRequest === 207 &&
      current.production?.github?.repairPullRequestDraft === false &&
      current.production?.github?.repairPullRequestMerged === true &&
      current.production?.github?.repairReviewedHead ===
        "5ce50323bbedf191af3722bb24dc94a1ccc8edf6" &&
      current.production?.github?.repairMergeCommit ===
        "07ceebd328e3452f9a3a299bf15c7a686e99256a" &&
      current.production?.github?.repairMergeTreeMatchesReviewedHead === true &&
      current.production?.github?.requiredWorkflowsGreenForRepair === true &&
      current.production?.github?.independentFinalDeltaReviewPassed === true &&
      current.production?.github?.unresolvedReviewThreads === 0,
      "CURRENT_STATE must bind the exact reviewed PR #207 merge and completed pre-deploy gates");
    must(current.activeCandidate?.state === "repair_merged_deployment_pending" &&
      current.activeCandidate?.requiredGates?.repairSourceMerged === true &&
      current.activeCandidate?.requiredGates?.repairExactRuntimeDeployed === false &&
      current.activeCandidate?.requiredGates?.repairRuntimeParityProven === false,
      "CURRENT_STATE must distinguish merged repair source from undeployed production runtime");
    must(current.production?.sites?.matchesObservedGitHubMainRuntimeSubtree === false &&
      current.production?.edge?.allActiveFunctionBundleSourcesMatchObservedGitHubMain === false &&
      current.production?.edge?.contentLifecycleVersion === 15 &&
      current.production?.edge?.repairCandidateDeployed === false,
      "CURRENT_STATE must fail closed on Sites/Edge parity until the reviewed repair is deployed");
  }

  must(current.acceptanceBlocker?.proofState === "consumed_safe_failure" &&
    current.acceptanceBlocker?.lastProofHttpStatus === 403 &&
    current.acceptanceBlocker?.lastProofIntendedExpiredSessionRpcRejectionProven === false,
    "CURRENT_STATE must preserve the consumed safe-failure proof truth");
  must(current.acceptanceBlocker?.lastProofCorrelationId ===
    "6e39e5f0-5ce7-4780-a4ea-ec7f79f2f9c1",
    "CURRENT_STATE must bind the consumed proof correlation ID");
  must(current.activeCandidate?.freshProofAuthorizationAvailable === false &&
    current.acceptanceBlocker?.reusableClientAuthorityAvailable === false,
    "CURRENT_STATE must deny reuse of the consumed proof authority");
  must(current.productBoundary?.secondAuthenticationProofPerformed === false &&
    current.productBoundary?.realMomoMediaTouched === false &&
    current.img4257?.authorizedRetriesRemaining === 0,
    "CURRENT_STATE must preserve the no-second-proof, no-Momo-media, and IMG_4257 locks");
  must(closeout.verdict?.startsWith("NOT READY") === true,
    "VER-45 closeout must remain NOT READY");
  must(closeout.consumedProof?.edgeVersion === 15 &&
    closeout.consumedProof?.edgeStatus === 403 &&
    closeout.consumedProof?.intendedExpiredSessionRpcRejectionProven === false &&
    closeout.consumedProof?.freshProofAuthorizationAvailable === false,
    "VER-45 closeout must preserve the exact failed proof boundary");
  must(closeout.preservedAcceptanceState?.uploadSessionRows === 4 &&
    closeout.preservedAcceptanceState?.registeredSessionRows === 0 &&
    closeout.preservedAcceptanceState?.assetRows === 0 &&
    closeout.preservedAcceptanceState?.readyPackageRows === 0 &&
    closeout.preservedAcceptanceState?.connectedProviderRows === 0 &&
    closeout.preservedAcceptanceState?.publishQueueRows === 0 &&
    closeout.preservedAcceptanceState?.publishAttemptRows === 0,
    "VER-45 closeout must preserve zero advancement at every external boundary");
  must(closeout.ver45Repair?.pullRequest === 207 &&
    closeout.ver45Repair?.freshLiveProofExecuted === false &&
    closeout.ver45Repair?.productionDeploymentExecuted === false &&
    closeout.ver45Repair?.proofAuthorizationRequiredNow === false,
    "VER-45 closeout must not claim deployment, a second proof, or current proof authorization");
  if (mergedDeploymentPending) {
    must(closeout.ver45Repair?.status === "merged_deployment_pending" &&
      closeout.ver45Repair?.reviewedHead ===
        "5ce50323bbedf191af3722bb24dc94a1ccc8edf6" &&
      closeout.ver45Repair?.mergeCommit ===
        "07ceebd328e3452f9a3a299bf15c7a686e99256a" &&
      closeout.ver45Repair?.mergeTreeMatchesReviewedHead === true,
      "VER-45 closeout must bind the exact reviewed merge before deployment");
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
    must(!/^(<<<<<<<|=======|>>>>>>>)/mu.test(read(path)),
      `${path} contains merge markers`);
  }

  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: VER-45 source truth preserves the consumed safe-failure proof, exact reviewed merge state, deployment boundary, external locks, and no Momo GO claim.",
  );
}
