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
import {
  assertVer46ForwardCandidate,
  isVer46ForwardCandidate,
} from "./ver46-forward-candidate";

const failures: string[] = [];
const must = (condition: boolean, message: string): void => {
  if (!condition) failures.push(message);
};

const raw = readFileSync(deploymentManifestPath, "utf8");
must(
  !/^(<<<<<<<|=======|>>>>>>>)/mu.test(raw),
  "Manifest contains merge markers.",
);

if (isVer46ForwardCandidate()) {
  try {
    assertVer46ForwardCandidate();
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: VER-46 is an exact forward candidate rooted at merged PR #208; historical VER-45/PR #208 release evidence remains unchanged and only the fixed synthetic Auth preflight packet may differ.",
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
    currentLiveStatus.phase === "r3_release_converged_authenticated_proof_pending" &&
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
