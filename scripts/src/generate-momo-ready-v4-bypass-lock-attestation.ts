import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertMomoReadyV4BypassLockAttestableCheckout,
  momoReadyV4BypassLockAllowedPaths,
  momoReadyV4BypassLockBaseCommit,
  momoReadyV4BypassLockMigration,
  momoReadyV4BypassLockMigrationTreeSha256,
  momoReadyV4BypassLockSitesTreeSha256,
  momoReadyV4PreviewFixtureMigration,
} from "./momo-ready-v4-bypass-lock-reconciliation";
import {
  deploymentManifestPath,
  ensureParentPath,
  hashTree,
  readDeploymentManifest,
  repoRoot,
  repositoryRelative,
  sha256File,
  writeJson,
} from "./release-manifest";

const githubSha = (process.env.GITHUB_SHA || "").trim().toLowerCase();
if (!/^[a-f0-9]{40}$/u.test(githubSha)) {
  throw new Error(
    "GITHUB_SHA must identify the exact PR #214 reconciliation checkout",
  );
}
assertMomoReadyV4BypassLockAttestableCheckout(githubSha);

const manifest = readDeploymentManifest();
const sitesTree = hashTree(resolve(repoRoot, manifest.source.root), {
  exclusions: manifest.source.generatedPathExclusions,
});
const rootFunctionsTree = hashTree(resolve(repoRoot, "supabase/functions"));
const sitesFunctionsTree = hashTree(
  resolve(repoRoot, "artifacts/veroxa-sites/supabase/functions"),
);
const rootMigrationTree = hashTree(resolve(repoRoot, "supabase/migrations"), {
  suffix: ".sql",
});
const sitesMigrationTree = hashTree(
  resolve(repoRoot, "artifacts/veroxa-sites/supabase/migrations"),
  { suffix: ".sql" },
);

const output = resolve(
  repoRoot,
  process.env.VEROXA_ATTESTATION_OUTPUT ||
    "tmp/veroxa-deployment-attestation.json",
);
mkdirSync(ensureParentPath(output), { recursive: true });
writeJson(output, {
  schemaVersion: 12,
  recordKind: "momo_ready_v4_bypass_lock_ci_source_attestation",
  attestationScope:
    "exact_pr214_source_reconciliation_without_live_deployment_or_database_apply_claim",
  generatedAt: new Date().toISOString(),
  repository: manifest.canonicalRepository,
  ref: process.env.GITHUB_REF || null,
  githubSha,
  historicalManifestPath: repositoryRelative(deploymentManifestPath),
  historicalManifestSha256: sha256File(deploymentManifestPath),
  historicalManifestSchemaVersion: manifest.schemaVersion,
  candidateBinding: {
    pullRequest: 214,
    branch: "fix/momo-ready-v4-legacy-decision-bypass-20260824",
    exactMainBaseCommit: momoReadyV4BypassLockBaseCommit,
    exactCheckoutSha: githubSha,
    exactChangedPaths: [...momoReadyV4BypassLockAllowedPaths],
    productionMutationCompleted: false,
  },
  source: {
    sitesRuntime: {
      root: manifest.source.root,
      fileCount: sitesTree.fileCount,
      treeSha256: sitesTree.sha256,
      expectedTreeSha256: momoReadyV4BypassLockSitesTreeSha256,
      liveDeploymentStateReverifiedByThisAttestation: false,
    },
    edgeFunctions: {
      canonicalRoot: "supabase/functions",
      sitesMirrorRoot: "artifacts/veroxa-sites/supabase/functions",
      fileCount: rootFunctionsTree.fileCount,
      canonicalTreeSha256: rootFunctionsTree.sha256,
      sitesMirrorTreeSha256: sitesFunctionsTree.sha256,
      exactMirrors:
        rootFunctionsTree.fileCount === sitesFunctionsTree.fileCount &&
        rootFunctionsTree.sha256 === sitesFunctionsTree.sha256 &&
        JSON.stringify(rootFunctionsTree.files) ===
          JSON.stringify(sitesFunctionsTree.files),
      changedByCandidate: false,
      liveDeploymentStateReverifiedByThisAttestation: false,
    },
    migrations: {
      canonicalRoot: "supabase/migrations",
      sitesMirrorRoot: "artifacts/veroxa-sites/supabase/migrations",
      fileCount: rootMigrationTree.fileCount,
      canonicalTreeSha256: rootMigrationTree.sha256,
      sitesMirrorTreeSha256: sitesMigrationTree.sha256,
      expectedTreeSha256: momoReadyV4BypassLockMigrationTreeSha256,
      exactMirrors:
        rootMigrationTree.fileCount === sitesMigrationTree.fileCount &&
        rootMigrationTree.sha256 === sitesMigrationTree.sha256,
      previewPrerequisite: momoReadyV4PreviewFixtureMigration,
      forwardSecurityLock: momoReadyV4BypassLockMigration,
      productionApplyProven: false,
    },
  },
  safety: {
    fixtureCredentialsPresent: false,
    realCustomerMediaAllowed: false,
    img4257Allowed: false,
    publishingAllowed: false,
    schedulingAllowed: false,
    messagingAllowed: false,
    externalRestaurantActionAllowed: false,
  },
});

console.log(`Generated exact-SHA PR #214 source attestation at ${output}`);
