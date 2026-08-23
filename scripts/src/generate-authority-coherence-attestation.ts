import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertAuthorityCoherenceAttestableCheckout,
  authorityCoherenceAllowedPaths,
  authorityCoherenceBaseCommit,
} from "./authority-coherence-candidate";
import { assertCurrentAuthorityCoherence } from "./authority-coherence";
import {
  deploymentManifestPath,
  ensureParentPath,
  readDeploymentManifest,
  repoRoot,
  repositoryRelative,
  sha256File,
  writeJson,
} from "./release-manifest";

assertCurrentAuthorityCoherence();
const githubSha = (process.env.GITHUB_SHA || "").trim().toLowerCase();
if (!/^[a-f0-9]{40}$/u.test(githubSha)) {
  throw new Error(
    "GITHUB_SHA must identify the exact authority-coherence candidate checkout",
  );
}
assertAuthorityCoherenceAttestableCheckout(githubSha);

const manifest = readDeploymentManifest();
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
    "exact_ci_authority_coherence_source_only_no_merge_deploy_database_proof_or_external_action_claim",
  generatedAt: new Date().toISOString(),
  repository: manifest.canonicalRepository,
  ref: process.env.GITHUB_REF || null,
  githubSha,
  historicalManifestPath: repositoryRelative(deploymentManifestPath),
  historicalManifestSha256: sha256File(deploymentManifestPath),
  historicalManifestSchemaVersion: manifest.schemaVersion,
  authorityCoherence: {
    packetBaseCommit: authorityCoherenceBaseCommit,
    exactCandidateSha: githubSha,
    futureMergeCommit: null,
    exactAllowlist: [...authorityCoherenceAllowedPaths],
    runtimeSourceChanged: false,
    migrationSourceChanged: false,
    edgeSourceChanged: false,
    productionMutationAuthorized: false,
    proofAuthorized: false,
    pr209MergeAuthorized: false,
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

console.log(`Generated exact-SHA authority-coherence attestation at ${output}`);
