import { isVer45ForwardCandidate } from "./ver45-forward-candidate";
import { isVer46ForwardCandidate } from "./ver46-forward-candidate";

if (isVer46ForwardCandidate()) {
  await import("./generate-ver46-deployment-attestation");
} else if (isVer45ForwardCandidate()) {
  await import("./generate-ver45-deployment-attestation");
} else {
  await import("./generate-deployment-attestation");
}
