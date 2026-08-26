import { isAuthorityCoherenceCandidate } from "./authority-coherence-candidate";
import { isVer45ForwardCandidate } from "./ver45-forward-candidate";
import { isPortalSafetyCandidate } from "./portal-safety-candidate";
import { isBackendIntegrationCandidate } from "./backend-integration-candidate";
import { isNonceIntegrationCandidate } from "./nonce-integration-candidate";
import { isIntegratedReleaseCandidate } from "./integrated-release-candidate";
import { isMomoReadyV4BypassLockReconciliation } from "./momo-ready-v4-bypass-lock-reconciliation";
import { isReadyOutcomeReviewCandidate } from "./ready-outcome-review-candidate";
import { isCodebasePolishCandidate } from "./codebase-polish-candidate";
import { isRestaurantMediaRequirementsRemovalReconciliation } from "./restaurant-media-requirements-removal-reconciliation";
import { isClientUploadAuthorityRepairCandidate } from "./client-upload-authority-repair-candidate";
import { isMomoRealOwnerAuthorityCandidate } from "./momo-real-owner-authority-candidate";
import { isRetiredRestaurantSetupChecklistCandidate } from "./retired-restaurant-setup-checklist-candidate";
import { isRetiredChecklistReadinessActorReconciliation } from "./retired-checklist-readiness-actor-reconciliation";

if (isRetiredChecklistReadinessActorReconciliation()) {
  await import("./generate-retired-checklist-readiness-actor-attestation");
} else if (isRetiredRestaurantSetupChecklistCandidate()) {
  await import("./generate-retired-restaurant-setup-checklist-attestation");
} else if (isMomoRealOwnerAuthorityCandidate()) {
  await import("./generate-momo-real-owner-authority-attestation");
} else if (isClientUploadAuthorityRepairCandidate()) {
  await import("./generate-client-upload-authority-repair-attestation");
} else if (isReadyOutcomeReviewCandidate()) {
  await import("./generate-ready-outcome-review-attestation");
} else if (isCodebasePolishCandidate()) {
  await import("./generate-codebase-polish-attestation");
} else if (isRestaurantMediaRequirementsRemovalReconciliation()) {
  await import("./generate-restaurant-media-requirements-removal-attestation");
} else if (isMomoReadyV4BypassLockReconciliation()) {
  await import("./generate-momo-ready-v4-bypass-lock-attestation");
} else if (isIntegratedReleaseCandidate()) {
  await import("./generate-integrated-release-attestation");
} else if (isNonceIntegrationCandidate()) {
  await import("./generate-nonce-integration-attestation");
} else if (isBackendIntegrationCandidate()) {
  await import("./generate-backend-integration-attestation");
} else if (isPortalSafetyCandidate()) {
  await import("./generate-portal-safety-deployment-attestation");
} else if (isAuthorityCoherenceCandidate()) {
  await import("./generate-authority-coherence-attestation");
} else if (isVer45ForwardCandidate()) {
  await import("./generate-ver45-deployment-attestation");
} else {
  await import("./generate-deployment-attestation");
}
