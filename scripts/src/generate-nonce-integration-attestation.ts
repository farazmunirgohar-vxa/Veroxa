import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertNonceIntegrationAttestableCheckout,
  nonceIntegrationActorRightsMigration,
  nonceIntegrationAllowedPaths,
  nonceIntegrationAuthPreflightMigration,
  nonceIntegrationBaseCommit,
  nonceIntegrationMigration,
} from "./nonce-integration-candidate";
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
    "GITHUB_SHA must identify the exact committed nonce integration checkout",
  );
}
assertNonceIntegrationAttestableCheckout(githubSha);

const manifest = readDeploymentManifest();
const sourceTree = hashTree(resolve(repoRoot, manifest.source.root), {
  exclusions: manifest.source.generatedPathExclusions,
});
const migrationTree = hashTree(resolve(repoRoot, manifest.migrations.root), {
  suffix: ".sql",
});
if (
  migrationTree.fileCount !== 63 ||
  migrationTree.files.at(-3) !== nonceIntegrationAuthPreflightMigration ||
  migrationTree.files.at(-2) !== nonceIntegrationActorRightsMigration ||
  migrationTree.files.at(-1) !== nonceIntegrationMigration
) {
  throw new Error(
    "Nonce integration migrations are not the exact ordered candidate tail",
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
    "exact_ci_nonce_integration_checkpoint_not_the_final_release_candidate",
  generatedAt: new Date().toISOString(),
  repository: manifest.canonicalRepository,
  ref: process.env.GITHUB_REF || null,
  githubSha,
  historicalManifestPath: repositoryRelative(deploymentManifestPath),
  historicalManifestSha256: sha256File(deploymentManifestPath),
  historicalManifestSchemaVersion: manifest.schemaVersion,
  forwardCandidate: {
    packet: "nonce_integration_checkpoint",
    baseCommit: nonceIntegrationBaseCommit,
    exactAllowlist: [...nonceIntegrationAllowedPaths],
    orderedPendingMigrations: [
      nonceIntegrationAuthPreflightMigration,
      nonceIntegrationActorRightsMigration,
      nonceIntegrationMigration,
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
      "exact_ci_nonce_integration_source_hash_no_production_parity_claim",
    root: manifest.source.root,
    fileCount: sourceTree.fileCount,
    treeSha256: sourceTree.sha256,
    generatedPathExclusions: [...manifest.source.generatedPathExclusions],
  },
  migrations: {
    evidenceScope:
      "exact_ci_three_pending_migrations_no_database_apply_claim",
    root: manifest.migrations.root,
    fileCount: migrationTree.fileCount,
    treeSha256: migrationTree.sha256,
    latestCandidateMigration: nonceIntegrationMigration,
    latestCandidateMigrationSha256: sha256File(
      resolve(repoRoot, manifest.migrations.root, nonceIntegrationMigration),
    ),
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

console.log(`Generated exact-SHA nonce integration attestation at ${output}`);
