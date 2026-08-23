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
  assertPortalSafetyAttestableCheckout,
  portalSafetyCandidateAllowedPaths,
  portalSafetyCandidateBaseCommit,
} from "./portal-safety-candidate";

const githubSha = (process.env.GITHUB_SHA || "").trim().toLowerCase();
if (!/^[a-f0-9]{40}$/u.test(githubSha)) {
  throw new Error(
    "GITHUB_SHA must be the exact 40-character commit under portal-safety attestation",
  );
}
assertPortalSafetyAttestableCheckout(githubSha);

const manifest = readDeploymentManifest();
const sourceTree = hashTree(resolve(repoRoot, manifest.source.root), {
  exclusions: manifest.source.generatedPathExclusions,
});
const migrationTree = hashTree(resolve(repoRoot, manifest.migrations.root), {
  suffix: ".sql",
});
const latestMigration = migrationTree.files.at(-1);
if (!latestMigration) throw new Error("Portal-safety migration tree is empty");
const latestMigrationSha256 = sha256File(
  resolve(repoRoot, manifest.migrations.root, latestMigration),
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
    "exact_ci_portal_safety_candidate_checkout_only_no_merge_deploy_proof_or_external_action_claim",
  generatedAt: new Date().toISOString(),
  repository: manifest.canonicalRepository,
  ref: process.env.GITHUB_REF || null,
  githubSha,
  historicalManifestPath: repositoryRelative(deploymentManifestPath),
  historicalManifestSha256: sha256File(deploymentManifestPath),
  historicalManifestSchemaVersion: manifest.schemaVersion,
  forwardCandidate: {
    issue: "portal-safety-20260823",
    baseCommit: portalSafetyCandidateBaseCommit,
    exactAllowlist: [...portalSafetyCandidateAllowedPaths],
    historicalReleaseManifestModified: false,
    databaseChangesIncluded: false,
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
      "exact_ci_portal_safety_candidate_checkout_hash_no_production_parity_claim",
    root: manifest.source.root,
    fileCount: sourceTree.fileCount,
    treeSha256: sourceTree.sha256,
    generatedPathExclusions: [...manifest.source.generatedPathExclusions],
  },
  migrations: {
    evidenceScope:
      "exact_ci_unchanged_migration_tree_observation_no_database_apply_claim",
    root: manifest.migrations.root,
    fileCount: migrationTree.fileCount,
    treeSha256: migrationTree.sha256,
    latestCandidateMigration: latestMigration,
    latestCandidateMigrationSha256: latestMigrationSha256,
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

console.log(`Generated exact-SHA portal-safety candidate attestation at ${output}`);
