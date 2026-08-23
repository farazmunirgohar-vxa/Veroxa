import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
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
import {
  assertVer46NonceLeaseAttestableCheckout,
  ver46NonceLeaseActorRightsMigration,
  ver46NonceLeaseAllowedPaths,
  ver46NonceLeaseAuthPreflightMigration,
  ver46NonceLeaseBaseCommit,
  ver46NonceLeaseMigration,
} from "./ver46-nonce-lease-forward-candidate";

const githubSha = (process.env.GITHUB_SHA || "").trim().toLowerCase();
if (!/^[a-f0-9]{40}$/u.test(githubSha)) {
  throw new Error(
    "GITHUB_SHA must be the exact 40-character commit under VER-46 nonce lease attestation",
  );
}
assertVer46NonceLeaseAttestableCheckout(githubSha);

const manifest = readDeploymentManifest();
const sourceTree = hashTree(resolve(repoRoot, manifest.source.root), {
  exclusions: manifest.source.generatedPathExclusions,
});
const migrationTree = hashTree(resolve(repoRoot, manifest.migrations.root), {
  suffix: ".sql",
});
if (
  migrationTree.files.at(-1) !== ver46NonceLeaseMigration ||
  migrationTree.fileCount !== 63
) {
  throw new Error("Nonce lease migration is not the exact latest migration 63");
}
const latestMigrationSha256 = sha256File(
  resolve(repoRoot, manifest.migrations.root, ver46NonceLeaseMigration),
);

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
    "exact_ci_ver46_nonce_lease_candidate_checkout_only_no_migration_apply_deploy_proof_or_external_action_claim",
  generatedAt: new Date().toISOString(),
  repository: manifest.canonicalRepository,
  ref: process.env.GITHUB_REF || null,
  githubSha,
  historicalManifestPath: repositoryRelative(deploymentManifestPath),
  historicalManifestSha256: sha256File(deploymentManifestPath),
  historicalManifestSchemaVersion: manifest.schemaVersion,
  forwardCandidate: {
    packet: "ver46_nonce_lease",
    baseCommit: ver46NonceLeaseBaseCommit,
    exactAllowlist: [...ver46NonceLeaseAllowedPaths],
    inheritedPendingMigrations: [
      ver46NonceLeaseAuthPreflightMigration,
      ver46NonceLeaseActorRightsMigration,
    ],
    pendingMigration: ver46NonceLeaseMigration,
    productionMigrationCountObserved: 60,
    candidateMigrationCount: migrationTree.fileCount,
    productionMigrationApplyProvenByThisAttestation: false,
    freshSyntheticProofAuthorized: false,
    proofConsumedByThisAttestation: false,
    productionDeploymentProvenByThisAttestation: false,
    externalActionAllowed: false,
  },
  commitBinding: {
    scope: "exact_ci_checkout_only",
    githubSha,
    provesGitHubMerge: false,
    provesSitesPublication: false,
    provesEdgeDeployment: false,
    provesDatabaseMigrationApply: false,
    provesSyntheticProof: false,
    provesProductionParity: false,
  },
  source: {
    evidenceScope:
      "exact_ci_ver46_nonce_lease_candidate_checkout_hash_no_production_parity_claim",
    root: manifest.source.root,
    fileCount: sourceTree.fileCount,
    treeSha256: sourceTree.sha256,
    generatedPathExclusions: [...manifest.source.generatedPathExclusions],
  },
  migrations: {
    evidenceScope:
      "exact_ci_three_pending_forward_migration_tree_observation_no_database_apply_claim",
    root: manifest.migrations.root,
    fileCount: migrationTree.fileCount,
    treeSha256: migrationTree.sha256,
    latestCandidateMigration: ver46NonceLeaseMigration,
    latestCandidateMigrationSha256: latestMigrationSha256,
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

console.log(`Generated exact-SHA VER-46 nonce lease attestation at ${output}`);
