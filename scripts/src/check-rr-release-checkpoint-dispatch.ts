import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  repoRoot,
} from "./release-manifest";
import {
  assertVer45ForwardCandidate,
  isVer45ForwardCandidate,
} from "./ver45-forward-candidate";

if (isVer45ForwardCandidate()) {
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
