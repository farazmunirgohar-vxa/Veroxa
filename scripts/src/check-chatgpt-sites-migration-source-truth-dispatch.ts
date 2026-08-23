import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { repoRoot } from "./release-manifest";
import {
  assertVer45ForwardCandidate,
  isVer45ForwardCandidate,
} from "./ver45-forward-candidate";

if (!isVer45ForwardCandidate()) {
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

  must(current.phase === "r3_hosted_bridge_repair_in_review",
    "CURRENT_STATE must identify the VER-45 hosted bridge repair phase");
  must(current.production?.github?.observedMainCommit ===
    "afcbbeacb9fd95acad30fad2a374e5860978710c",
    "CURRENT_STATE must preserve merged PR #206 as production main");
  must(current.production?.github?.repairPullRequest === 207 &&
    current.production?.github?.repairPullRequestDraft === true,
    "CURRENT_STATE must identify draft PR #207 without claiming merge");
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
    "PASS: exact PR #206-rooted VER-45 candidate reconciles the consumed safe-failure proof without demoting historical source-truth documents or claiming deployment, a second proof, or Momo GO.",
  );
}
