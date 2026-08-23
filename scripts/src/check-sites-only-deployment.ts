import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertReviewedLocalCandidateManifest,
  currentLiveStatusReconciliationEvidence,
  hasActiveMediaInspectionForwardCandidate,
  readDeploymentManifest,
  repoRoot,
  sha256File,
} from "./release-manifest";
import { supabaseSourceMirrorFailures } from "./supabase-source-mirror";

const failures: string[] = [];
const must = (condition: boolean, message: string): void => {
  if (!condition) failures.push(message);
};
const manifest = readDeploymentManifest();
const activeForwardCandidate = hasActiveMediaInspectionForwardCandidate();
failures.push(...supabaseSourceMirrorFailures());
try {
  assertReviewedLocalCandidateManifest(manifest);
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error));
}

for (const retiredPath of ["api/audit-requests.ts", "api/pilot-access.ts"]) {
  must(
    !existsSync(resolve(repoRoot, retiredPath)),
    `Retired Vercel artifact exists: ${retiredPath}`,
  );
}
const sentinelPath = resolve(repoRoot, "vercel.json");
must(existsSync(sentinelPath), "Vercel shutdown sentinel is missing.");
if (existsSync(sentinelPath)) {
  const sentinel = JSON.parse(readFileSync(sentinelPath, "utf8")) as {
    $schema?: string;
    git?: { deploymentEnabled?: boolean };
  };
  must(
    sentinel.$schema === "https://openapi.vercel.sh/vercel.json" &&
      sentinel.git?.deploymentEnabled === false &&
      JSON.stringify(Object.keys(sentinel).sort()) ===
        JSON.stringify(["$schema", "git"]),
    "vercel.json is not the exact inert shutdown sentinel.",
  );
}

const currentLiveStatus = currentLiveStatusReconciliationEvidence();
if (currentLiveStatus) {
  must(
    currentLiveStatus.phase === "r3_release_converged_authenticated_proof_pending" &&
      currentLiveStatus.source.root === "artifacts/veroxa-sites" &&
      currentLiveStatus.source.fileCount === 248 &&
      currentLiveStatus.source.treeSha256 ===
        "926e3a10e081e9b5f8924783add85cb022afc75549272352e9e416b53e3b1504",
    "Current Sites-only checkpoint does not match the exact reconciled Sites v68 source.",
  );
  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: Sites remains the sole web target; the reconciled current source is live as v68, no additional deployment is authorized, and IMG_4257 remains terminal and locked.",
  );
  process.exit(0);
}

if (manifest.schemaVersion === 13) {
  const recovery = (
    manifest as unknown as Record<string, any>
  ).durableMediaIngestionRecovery as Record<string, any> | undefined;
  must(
    manifest.currentProductionObservation.sitesVersion === 56 &&
      manifest.releaseCandidate.sitesPublished === true &&
      manifest.releaseCandidate.edgeDeployRequired === false &&
      manifest.releaseCandidate.edgeDeployed === false &&
      manifest.releaseCandidate.sitesPublishAuthorized === false &&
      manifest.releaseCandidate.edgeDeployAuthorized === false &&
      manifest.releaseCandidate.deploymentAuthorized === false &&
      manifest.deploymentFreeze.automaticDeploymentsAllowed === false &&
      manifest.fullReleaseGatePassed === false,
    "Schema-13 recovery diagnostics diverge from the completed v56 production release or the post-retry hold.",
  );
  must(
    manifest.operationalHold?.providerWrites === false &&
      manifest.operationalHold.reviewReplies === false &&
      manifest.operationalHold.websiteWrites === false &&
      manifest.operationalHold.externalScheduling === false &&
      manifest.operationalHold.externalPublishing === false &&
      recovery?.providerCallAllowed === false &&
      recovery?.externalWriteAllowed === false,
    "Schema-13 Sites closeout overclaims an external action or provider call.",
  );
  const mirroredClosure = [
    "supabase/functions/_shared/bridge-public-key-transition.ts",
    "supabase/functions/_shared/momo-content-ai-lifecycle-contract.ts",
    "supabase/functions/momo-content-ai-dispatch-lifecycle/index.ts",
    "supabase/functions/momo-content-ai-lifecycle/index.ts",
    "supabase/functions/momo-content-ai-webhook-lifecycle/index.ts",
    "supabase/functions/momo-media-ai-lifecycle/index.ts",
    "supabase/config.toml",
  ];
  for (const rootPath of mirroredClosure) {
    const sitesPath = `artifacts/veroxa-sites/${rootPath}`;
    must(
      existsSync(resolve(repoRoot, rootPath)) &&
        existsSync(resolve(repoRoot, sitesPath)) &&
        sha256File(resolve(repoRoot, rootPath)) ===
          sha256File(resolve(repoRoot, sitesPath)),
      `Schema-13 Edge root/Sites closure drifted: ${rootPath}`,
    );
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    activeForwardCandidate
      ? "PASS: Sites remains the sole web target; the active private-media forward candidate has no deployment or additional IMG_4257 retry claim."
      : "PASS: schema-13 historical Sites v56 evidence remains internally consistent and all further deployment and retry activity is held.",
  );
  process.exit(0);
}

failures.push(
  "Current Sites-only deployment guard accepts only the reconciled current status or schema-13 historical closeout evidence.",
);
for (const failure of failures) console.error("FAIL:", failure);
process.exitCode = 1;
