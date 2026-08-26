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
    "PASS: The PR #220 readiness-actor repair preserves immutable RR history and keeps production apply behind a fresh exact-head release gate.",
  );
} else if (isRetiredRestaurantSetupChecklistCandidate()) {
  assertRetiredRestaurantSetupChecklistCandidate();
  console.log(
    "PASS: Restaurant setup-checklist retirement preserves immutable RR history and keeps database/Sites production actions behind the release gate.",
  );
} else if (isMomoRealOwnerAuthorityCandidate()) {
  assertMomoRealOwnerAuthorityCandidate();
  console.log(
    "PASS: Momo owner-authority correction preserves immutable RR history and keeps production apply behind the release gate.",
  );
} else if (isClientUploadAuthorityRepairCandidate()) {
  assertClientUploadAuthorityRepairCandidate();
  const raw = readFileSync(
    resolve(repoRoot, "artifacts/veroxa/docs/RR_RELEASE_CHECKPOINT.json"),
    "utf8",
  );
  if (/^(<<<<<<<|=======|>>>>>>>)/mu.test(raw)) {
    throw new Error("RR checkpoint contains merge markers");
  }
  console.log(
    "PASS: Client upload authority repair records focused non-retry evidence, preserves immutable RR history, and makes no production mutation claim.",
  );
} else if (isReadyOutcomeReviewCandidate()) {
  assertReadyOutcomeReviewCandidate();
  const raw = readFileSync(
    resolve(repoRoot, "artifacts/veroxa/docs/RR_RELEASE_CHECKPOINT.json"),
    "utf8",
  );
  if (/^(<<<<<<<|=======|>>>>>>>)/mu.test(raw)) {
    throw new Error("RR checkpoint contains merge markers");
  }
  console.log(
    "PASS: Ready outcome review records its focused UI evidence, preserves immutable RR history, and makes no production mutation claim.",
  );
} else if (isCodebasePolishCandidate()) {
  assertCodebasePolishCandidate();
  const raw = readFileSync(
    resolve(repoRoot, "artifacts/veroxa/docs/RR_RELEASE_CHECKPOINT.json"),
    "utf8",
  );
  if (/^(<<<<<<<|=======|>>>>>>>)/mu.test(raw)) {
    throw new Error("RR checkpoint contains merge markers");
  }
  console.log(
    "PASS: codebase polish preserves immutable RR history, records its focused maintenance review, and makes no production mutation claim.",
  );
} else if (isRestaurantMediaRequirementsRemovalReconciliation()) {
  assertRestaurantMediaRequirementsRemovalReconciliation();
  const raw = readFileSync(
    resolve(repoRoot, "artifacts/veroxa/docs/RR_RELEASE_CHECKPOINT.json"),
    "utf8",
  );
  if (/^(<<<<<<<|=======|>>>>>>>)/mu.test(raw)) {
    throw new Error("RR checkpoint contains merge markers");
  }
  console.log(
    "PASS: the PR #214-rooted restaurant media follow-up preserves immutable RR history and makes no merge, production mutation, or external-action claim.",
  );
} else if (isMomoReadyV4BypassLockReconciliation()) {
  assertMomoReadyV4BypassLockReconciliation();
  const raw = readFileSync(
    resolve(repoRoot, "artifacts/veroxa/docs/RR_RELEASE_CHECKPOINT.json"),
    "utf8",
  );
  if (/^(<<<<<<<|=======|>>>>>>>)/mu.test(raw)) {
    throw new Error("RR checkpoint contains merge markers");
  }
  console.log(
    "PASS: PR #214 reconciles its exact source lineage while preserving immutable RR history and making no production mutation claim.",
  );
} else if (isIntegratedReleaseCandidate()) {
  assertIntegratedReleaseCandidate();
  const sourceOnlyPostMergeRoute = isIntegratedReleaseSourceOnlyPostMergeRoute(
    integratedReleaseCandidateBinding().route,
  );
  const raw = readFileSync(
    resolve(repoRoot, "artifacts/veroxa/docs/RR_RELEASE_CHECKPOINT.json"),
    "utf8",
  );
  if (/^(<<<<<<<|=======|>>>>>>>)/mu.test(raw)) {
    throw new Error("RR checkpoint contains merge markers");
  }
  console.log(
    isMomoVeroxaReadyV4Route(integratedReleaseCandidateBinding().route)
      ? "PASS: exact Momo/Veroxa Ready v4 source preserves immutable RR history and awaits public branch publication plus exact-head review."
      : sourceOnlyPostMergeRoute
      ? "PASS: exact route-bound source topology preserves immutable RR history without rewriting earlier release or live-state evidence."
      : "PASS: integrated candidate preserves immutable RR history while current state binds the conditional post-green deployment sequence and unauthorized Auth/proof boundary.",
  );
} else if (isNonceIntegrationCandidate()) {
  assertNonceIntegrationCandidate();
  const raw = readFileSync(
    resolve(repoRoot, "artifacts/veroxa/docs/RR_RELEASE_CHECKPOINT.json"),
    "utf8",
  );
  if (/^(<<<<<<<|=======|>>>>>>>)/mu.test(raw)) {
    throw new Error("RR checkpoint contains merge markers");
  }
  console.log(
    "PASS: nonce integration preserves immutable RR history and remains a non-final checkpoint with no production, Auth cleanup, or proof claim.",
  );
} else if (isBackendIntegrationCandidate()) {
  assertBackendIntegrationCandidate();
  const rrPath = resolve(
    repoRoot,
    "artifacts/veroxa/docs/RR_RELEASE_CHECKPOINT.json",
  );
  const raw = readFileSync(rrPath, "utf8");
  if (/^(<<<<<<<|=======|>>>>>>>)/mu.test(raw)) {
    throw new Error("RR checkpoint contains merge markers");
  }
  console.log(
    "PASS: backend integration preserves immutable RR history and remains a non-final checkpoint with no production or proof claim.",
  );
} else if (isPortalSafetyCandidate()) {
  assertPortalSafetyCandidate();
  console.log(
    "PASS: portal-safety preserves coherent RR authority as immutable source evidence and makes no merge, deployment, migration, proof, or external-action claim.",
  );
} else if (isAuthorityCoherenceCandidate()) {
  assertCurrentAuthorityCoherence();
  console.log(
    "PASS: RR authority is coherent and source-only; future merge identity, deployment, migration, Auth cleanup, and proof authority remain unclaimed.",
  );
} else if (isVer45ForwardCandidate()) {
  assertVer45ForwardCandidate();
  const rrPath = resolve(
    repoRoot,
    "artifacts/veroxa/docs/RR_RELEASE_CHECKPOINT.json",
  );
  const raw = readFileSync(rrPath, "utf8");
  if (/^(<<<<<<<|=======|>>>>>>>)/mu.test(raw)) {
    throw new Error("RR checkpoint contains merge markers");
  }
  console.log(
    "PASS: VER-45 preserves RR_RELEASE_CHECKPOINT as immutable historical evidence while the exact PR #206-rooted forward candidate and reconciled CURRENT_STATE govern the repair.",
  );
} else {
  await import("./check-rr-release-checkpoint");
}
