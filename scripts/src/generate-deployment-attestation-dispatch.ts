import { isVer45ForwardCandidate } from "./ver45-forward-candidate";

if (isVer45ForwardCandidate()) {
  await import("./generate-ver45-deployment-attestation");
} else {
  await import("./generate-deployment-attestation");
}
