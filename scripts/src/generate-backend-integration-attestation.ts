import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertBackendIntegrationAttestableCheckout,
  backendIntegrationActorRightsMigration,
  backendIntegrationAllowedPaths,
  backendIntegrationAuthPreflightMigration,
  backendIntegrationBaseCommit,
} from "./backend-integration-candidate";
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
    "GITHUB_SHA must identify the exact committed backend integration checkout",
  );
}
assertBackendIntegrationAttestableCheckout(githubSha);

const manifest = readDeploymentManifest();
const sourceTree = hashTree(resolve(repoRoot, manifest.source.root), {
  exclusions: manifest.source.generatedPathExclusions,
});
const migrationTree = hashTree(resolve(repoRoot, manifest.migrations.root), {
  suffix: ".sql",
});
if (
  migrationTree.files.at(-2) !== backendIntegrationAuthPreflightMigration ||
  migrationTree.files.at(-1) !== backendIntegrationActorRightsMigration
) {
  throw new Error(
    "Backend integration migrations are not the exact ordered candidate tail",
  );
}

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
    "exact_ci_backend_integration_checkpoint_not_the_final_release_candidate",
  generatedAt: new Date().toISOString(),
  repository: manifest.canonicalRepository,
  ref: process.env.GITHUB_REF || null,
  githubSha,
  historicalManifestPath: repositoryRelative(deploymentManifestPath),
  historicalManifestSha256: sha256File(deploymentManifestPath),
  historicalManifestSchemaVersion: manifest.schemaVersion,
  forwardCandidate: {
    packet: "backend_integration_checkpoint",
    baseCommit: backendIntegrationBaseCommit,
    exactAllowlist: [...backendIntegrationAllowedPaths],
    orderedPendingMigrations: [
      backendIntegrationAuthPreflightMigration,
      backendIntegrationActorRightsMigration,
    ],
    productionMigrationCountObserved: 60,
    candidateMigrationCount: migrationTree.fileCount,
    standaloneDeploymentAuthorized: false,
    authCleanupAuthorized: false,
    freshSyntheticProofAuthorized: false,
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
  source: {
    evidenceScope:
      "exact_ci_backend_integration_source_hash_no_production_parity_claim",
    root: manifest.source.root,
    fileCount: sourceTree.fileCount,
    treeSha256: sourceTree.sha256,
    generatedPathExclusions: [...manifest.source.generatedPathExclusions],
  },
  migrations: {
    evidenceScope:
      "exact_ci_two_pending_migrations_no_database_apply_claim",
    root: manifest.migrations.root,
    fileCount: migrationTree.fileCount,
    treeSha256: migrationTree.sha256,
    applied: false,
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

console.log(`Generated exact-SHA backend integration attestation at ${output}`);
