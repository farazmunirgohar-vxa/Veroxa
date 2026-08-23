import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertEdgeMirrorParityAttestableCheckout,
  edgeMirrorParityAllowedPaths,
  edgeMirrorParityBaseCommit,
} from "./edge-mirror-parity-candidate";
import { assertEdgeMirrorParity } from "./edge-mirror-parity";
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

assertEdgeMirrorParity();
const githubSha = (process.env.GITHUB_SHA || "").trim().toLowerCase();
if (!/^[a-f0-9]{40}$/u.test(githubSha)) {
  throw new Error(
    "GITHUB_SHA must identify the exact edge-mirror-parity candidate checkout",
  );
}
assertEdgeMirrorParityAttestableCheckout(githubSha);

const manifest = readDeploymentManifest();
const sitesTree = hashTree(resolve(repoRoot, "artifacts/veroxa-sites"), {
  exclusions: manifest.source.generatedPathExclusions,
});
const rootFunctionsTree = hashTree(resolve(repoRoot, "supabase/functions"));
const sitesFunctionsTree = hashTree(
  resolve(repoRoot, "artifacts/veroxa-sites/supabase/functions"),
);
const rootMigrationTree = hashTree(resolve(repoRoot, "supabase/migrations"), {
  suffix: ".sql",
});
const output = resolve(
  repoRoot,
  process.env.VEROXA_ATTESTATION_OUTPUT ||
    "tmp/veroxa-deployment-attestation.json",
);
mkdirSync(ensureParentPath(output), { recursive: true });
writeJson(output, {
  schemaVersion: 5,
  recordKind: "veroxa_ci_deployment_attestation",
  attestationScope:
    "exact_ci_edge_mirror_parity_source_candidate_no_merge_deploy_database_proof_or_external_action_claim",
  generatedAt: new Date().toISOString(),
  repository: manifest.canonicalRepository,
  ref: process.env.GITHUB_REF || null,
  githubSha,
  historicalManifestPath: repositoryRelative(deploymentManifestPath),
  historicalManifestSha256: sha256File(deploymentManifestPath),
  historicalManifestSchemaVersion: manifest.schemaVersion,
  edgeMirrorParity: {
    packetBaseCommit: edgeMirrorParityBaseCommit,
    exactCandidateSha: githubSha,
    futureMergeCommit: null,
    exactAllowlist: [...edgeMirrorParityAllowedPaths],
    runtimeSourceChanged: true,
    sitesRuntimeSourceChanged: true,
    edgeMirrorSourceChanged: true,
    canonicalRootEdgeSourceChanged: false,
    migrationSourceChanged: false,
    sourceMirrorParityRestored: true,
    runtimeDeployed: false,
    productionMutationAuthorized: false,
    edgeDeploymentAuthorized: false,
    proofAuthorized: false,
    pr209MergeAuthorized: false,
  },
  source: {
    evidenceScope:
      "exact_ci_candidate_source_hashes_only_no_live_runtime_or_production_parity_claim",
    sitesRuntime: {
      root: manifest.source.root,
      fileCount: sitesTree.fileCount,
      treeSha256: sitesTree.sha256,
      generatedPathExclusions: [...manifest.source.generatedPathExclusions],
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
      changedMirrorPath:
        "artifacts/veroxa-sites/supabase/functions/_shared/momo-content-ai-webhook-lifecycle-contract.ts",
      changedMirrorSha256: sha256File(
        resolve(
          repoRoot,
          "artifacts/veroxa-sites/supabase/functions/_shared/momo-content-ai-webhook-lifecycle-contract.ts",
        ),
      ),
    },
    migrations: {
      evidenceScope: "unchanged_source_tree_no_database_apply_claim",
      root: manifest.migrations.root,
      fileCount: rootMigrationTree.fileCount,
      treeSha256: rootMigrationTree.sha256,
      databaseApplyProven: false,
    },
  },
  commitBinding: {
    scope: "exact_ci_checkout_only",
    githubSha,
    provesGitHubMerge: false,
    provesSitesPublication: false,
    provesEdgeDeployment: false,
    provesDatabaseMigrationApply: false,
    provesAuthSessionCleanup: false,
    provesSyntheticProof: false,
    provesProductionParity: false,
  },
  safety: {
    realCustomerMediaAllowed: false,
    img4257Allowed: false,
    providerConnectionAllowed: false,
    publishingAllowed: false,
    schedulingAllowed: false,
    messagingAllowed: false,
    otherExternalRestaurantActionAllowed: false,
  },
});

console.log(`Generated exact-SHA Edge mirror parity attestation at ${output}`);
