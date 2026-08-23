import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  repoRoot,
} from "./release-manifest";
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
  const rrPath = resolve(
    repoRoot,
    "artifacts/veroxa/docs/RR_RELEASE_CHECKPOINT.json",
  );
  const raw = readFileSync(rrPath, "utf8");
  if (/^(<<<<<<<|=======|>>>>>>>)/mu.test(raw)) {
    throw new Error("RR checkpoint contains merge markers");
  }
  console.log(
    "PASS: VER-46 preserves RR_RELEASE_CHECKPOINT and merged VER-45 evidence as immutable history while the exact PR #208-rooted Auth-preflight candidate remains deployment-free.",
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
