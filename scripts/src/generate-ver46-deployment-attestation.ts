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
  assertVer46ForwardCandidate,
  ver46ForwardCandidateAllowedPaths,
  ver46ForwardCandidateBaseCommit,
  ver46ForwardCandidateMigration,
} from "./ver46-forward-candidate";

assertVer46ForwardCandidate();
const githubSha = (process.env.GITHUB_SHA || "").trim().toLowerCase();
if (!/^[a-f0-9]{40}$/u.test(githubSha)) {
  throw new Error(
    "GITHUB_SHA must be the exact 40-character commit under VER-46 attestation",
  );
}

const manifest = readDeploymentManifest();
const sourceTree = hashTree(resolve(repoRoot, manifest.source.root), {
  exclusions: manifest.source.generatedPathExclusions,
});
const migrationTree = hashTree(resolve(repoRoot, manifest.migrations.root), {
  suffix: ".sql",
});
if (migrationTree.files.at(-1) !== ver46ForwardCandidateMigration) {
  throw new Error("VER-46 pending migration is not the exact latest candidate");
}
const latestMigrationSha256 = sha256File(
  resolve(repoRoot, manifest.migrations.root, ver46ForwardCandidateMigration),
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
    "exact_ci_ver46_auth_preflight_candidate_checkout_only_no_auth_cleanup_migration_apply_deploy_proof_or_external_action_claim",
  generatedAt: new Date().toISOString(),
  repository: manifest.canonicalRepository,
  ref: process.env.GITHUB_REF || null,
  githubSha,
  historicalManifestPath: repositoryRelative(deploymentManifestPath),
  historicalManifestSha256: sha256File(deploymentManifestPath),
  historicalManifestSchemaVersion: manifest.schemaVersion,
  forwardCandidate: {
    issue: "VER-46",
    baseCommit: ver46ForwardCandidateBaseCommit,
    exactAllowlist: [...ver46ForwardCandidateAllowedPaths],
    pendingMigration: ver46ForwardCandidateMigration,
    productionMigrationCountObserved: 60,
    candidateMigrationCount: migrationTree.fileCount,
    staleSyntheticSessionsCleanupAuthorizedByThisAttestation: false,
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
    provesAuthSessionCleanup: false,
    provesSyntheticProof: false,
    provesProductionParity: false,
  },
  source: {
    evidenceScope:
      "exact_ci_ver46_candidate_checkout_hash_no_production_parity_claim",
    root: manifest.source.root,
    fileCount: sourceTree.fileCount,
    treeSha256: sourceTree.sha256,
    generatedPathExclusions: [...manifest.source.generatedPathExclusions],
  },
  migrations: {
    evidenceScope:
      "exact_ci_pending_auth_preflight_migration_tree_observation_no_database_apply_claim",
    root: manifest.migrations.root,
    fileCount: migrationTree.fileCount,
    treeSha256: migrationTree.sha256,
    latestCandidateMigration: ver46ForwardCandidateMigration,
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

console.log(`Generated exact-SHA VER-46 forward-candidate attestation at ${output}`);
