import { readFileSync } from "node:fs";
import {
  assertReviewedLocalCandidateManifest,
  currentLiveStatusReconciliationEvidence,
  deploymentManifestPath,
  hasActiveMediaInspectionForwardCandidate,
  readDeploymentManifest,
} from "./release-manifest";
import {
  assertVer45ForwardCandidate,
  isVer45ForwardCandidate,
} from "./ver45-forward-candidate";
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
} from "./integrated-release-candidate";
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

const failures: string[] = [];
const must = (condition: boolean, message: string): void => {
  if (!condition) failures.push(message);
};

const raw = readFileSync(deploymentManifestPath, "utf8");
must(
  !/^(<<<<<<<|=======|>>>>>>>)/mu.test(raw),
  "Manifest contains merge markers.",
);

if (isRetiredChecklistReadinessActorReconciliation()) {
  try {
    assertRetiredChecklistReadinessActorReconciliation();
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: Readiness-actor reconciliation is exactly rooted at merged PR #220 and makes no premature production claim.",
  );
  process.exit(0);
}

if (isRetiredRestaurantSetupChecklistCandidate()) {
  try {
    assertRetiredRestaurantSetupChecklistCandidate();
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: Restaurant setup-checklist retirement is exactly rooted at current main; historical deployment evidence is unchanged and no premature production claim is made.",
  );
  process.exit(0);
}

if (isMomoRealOwnerAuthorityCandidate()) {
  try {
    assertMomoRealOwnerAuthorityCandidate();
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: Momo owner-authority correction is exactly rooted at current main; historical deployment evidence is unchanged and no premature production claim is made.",
  );
  process.exit(0);
}

if (isClientUploadAuthorityRepairCandidate()) {
  try {
    assertClientUploadAuthorityRepairCandidate();
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: Client upload authority repair is exactly rooted at current main; the historical manifest is unchanged and no production action is claimed.",
  );
  process.exit(0);
}

if (isReadyOutcomeReviewCandidate()) {
  try {
    assertReadyOutcomeReviewCandidate();
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: Ready outcome review is exactly reconciled to PR #216 main; the historical manifest is unchanged and no production action is claimed.",
  );
  process.exit(0);
}

if (isCodebasePolishCandidate()) {
  try {
    assertCodebasePolishCandidate();
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: codebase polish is exactly reconciled to PR #215 main; the historical deployment manifest is unchanged and no production action is claimed.",
  );
  process.exit(0);
}

if (isRestaurantMediaRequirementsRemovalReconciliation()) {
  try {
    assertRestaurantMediaRequirementsRemovalReconciliation();
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: the restaurant media follow-up is exactly rooted at merged PR #214; the historical deployment manifest remains immutable and no production action is claimed.",
  );
  process.exit(0);
}

if (isMomoReadyV4BypassLockReconciliation()) {
  try {
    assertMomoReadyV4BypassLockReconciliation();
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: PR #214 is exactly reconciled to merged PR #213 main; the historical deployment manifest remains immutable and this source candidate makes no production action claim.",
  );
  process.exit(0);
}

if (isIntegratedReleaseCandidate()) {
  let sourceOnlyPostMergeRoute = false;
  try {
    assertIntegratedReleaseCandidate();
    sourceOnlyPostMergeRoute = isIntegratedReleaseSourceOnlyPostMergeRoute(
      integratedReleaseCandidateBinding().route,
    );
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    sourceOnlyPostMergeRoute
      ? "PASS: exact route-bound source topology is verified and the historical deployment manifest is preserved without making a live-state claim."
      : "PASS: integrated release source is exactly rooted at the nonce checkpoint; the historical manifest remains immutable and this checkout proves no production action.",
  );
  process.exit(0);
}

if (isNonceIntegrationCandidate()) {
  try {
    assertNonceIntegrationCandidate();
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: nonce integration is exactly rooted at the backend integration checkpoint; historical deployment evidence remains unchanged.",
  );
  process.exit(0);
}

if (isBackendIntegrationCandidate()) {
  try {
    assertBackendIntegrationCandidate();
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: backend integration is exactly rooted at the authority-plus-portal checkpoint; historical deployment evidence remains unchanged.",
  );
  process.exit(0);
}

if (isPortalSafetyCandidate()) {
  try {
    assertPortalSafetyCandidate();
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: portal-safety is an exact downstream candidate rooted at authority packet fb39d55a; current authority remains coherent and the historical manifest is unchanged.",
  );
  process.exit(0);
}

if (isAuthorityCoherenceCandidate()) {
  try {
    assertCurrentAuthorityCoherence();
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: current authority documents and semantic release guards agree on PR #208 source, undeployed PR #207 runtime, the consumed v15 proof, Sites v68 non-parity, and draft non-authorizing PR #209.",
  );
  process.exit(0);
}

if (isVer45ForwardCandidate()) {
  try {
    assertVer45ForwardCandidate();
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: VER-45 is an exact forward candidate rooted at merged PR #206; the historical PR #206 release-manifest remains unchanged and only the explicitly allowlisted repair/status paths may differ.",
  );
  process.exit(0);
}

const manifest = readDeploymentManifest();
const activeForwardCandidate = hasActiveMediaInspectionForwardCandidate();
try {
  assertReviewedLocalCandidateManifest(manifest);
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error));
}

const currentLiveStatus = currentLiveStatusReconciliationEvidence();
if (currentLiveStatus) {
  must(
    currentLiveStatus.phase ===
      "r3_release_converged_authenticated_proof_pending" &&
      currentLiveStatus.source.root === "artifacts/veroxa-sites" &&
      currentLiveStatus.source.fileCount === 248 &&
      currentLiveStatus.source.treeSha256 ===
        "926e3a10e081e9b5f8924783add85cb022afc75549272352e9e416b53e3b1504" &&
      currentLiveStatus.migrations.root === "supabase/migrations" &&
      currentLiveStatus.migrations.fileCount === 60 &&
      currentLiveStatus.migrations.treeSha256 ===
        "4c91224d731322539bdea70c3c4e802960b0fa4bc154faef19896a5a23794875" &&
      currentLiveStatus.migrations.latestMigration ===
        "20260815191500_veroxa_preintervention_acceptance_v1.sql" &&
      currentLiveStatus.migrations.latestMigrationSha256 ===
        "fe047343b1bab6a5da5222ab78acbd2c87fa7cd0713cd317dbf51dc64404950e",
    "Current deployment reconciliation does not match the exact PR #205 / Sites v68 / 60-migration checkpoint.",
  );
  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: current R3 reconciliation validates PR #205, Sites v68, content lifecycle v15, and the exact 60-migration live ledger; schema-13 is preserved only as historical evidence.",
  );
  process.exit(0);
}

if (failures.length > 0) {
  for (const failure of failures) console.error("FAIL:", failure);
  process.exit(1);
}

if (manifest.schemaVersion === 13) {
  console.log(
    activeForwardCandidate
      ? "PASS: immutable schema-13 baseline plus designated CURRENT_STATE validate the active private-media forward candidate without attesting its future deployment."
      : "PASS: immutable schema-13 historical deployment manifest passes its canonical release guard.",
  );
  process.exit(0);
}

console.log(
  `PASS: historical deployment manifest schema ${manifest.schemaVersion} passes its canonical release guard.`,
);
