import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertMomoRealOwnerAuthorityAttestableCheckout,
  momoRealOwnerAuthorityBaseCommit,
  momoRealOwnerAuthorityBranch,
  momoRealOwnerAuthorityChangedPaths,
  momoRealOwnerAuthorityMigration,
} from "./momo-real-owner-authority-candidate";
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
  throw new Error("GITHUB_SHA must identify the exact Momo owner-authority checkout");
}
assertMomoRealOwnerAuthorityAttestableCheckout(githubSha);

const manifest = readDeploymentManifest();
const rootMigrations = hashTree(resolve(repoRoot, "supabase/migrations"), { suffix: ".sql" });
const sitesMigrations = hashTree(resolve(repoRoot, "artifacts/veroxa-sites/supabase/migrations"), { suffix: ".sql" });
const output = resolve(
  repoRoot,
  process.env.VEROXA_ATTESTATION_OUTPUT || "tmp/veroxa-deployment-attestation.json",
);
mkdirSync(ensureParentPath(output), { recursive: true });
writeJson(output, {
  schemaVersion: 1,
  recordKind: "momo_verified_real_owner_authority_ci_source_attestation",
  generatedAt: new Date().toISOString(),
  repository: manifest.canonicalRepository,
  ref: process.env.GITHUB_REF || null,
  githubSha,
  historicalManifestPath: repositoryRelative(deploymentManifestPath),
  historicalManifestSha256: sha256File(deploymentManifestPath),
  candidateBinding: {
    branch: momoRealOwnerAuthorityBranch,
    exactMainBaseCommit: momoRealOwnerAuthorityBaseCommit,
    exactCheckoutSha: githubSha,
    exactChangedPaths: momoRealOwnerAuthorityChangedPaths(),
  },
  migrations: {
    canonicalFileCount: rootMigrations.fileCount,
    canonicalTreeSha256: rootMigrations.sha256,
    sitesMirrorTreeSha256: sitesMigrations.sha256,
    exactMirrors:
      rootMigrations.fileCount === sitesMigrations.fileCount &&
      rootMigrations.sha256 === sitesMigrations.sha256,
    correction: momoRealOwnerAuthorityMigration,
    productionApplyProven: false,
  },
  safety: {
    restaurantTruthAuthority: "verified_real_owner_only",
    teamAssignmentRequiresRecentStructuredEvidence: true,
    tenantScopeChanged: false,
    externalWritesEnabled: false,
    providerConnectionEnabled: false,
    publishingEnabled: false,
    schedulingEnabled: false,
  },
});

console.log(`Generated exact-SHA Momo owner-authority attestation at ${output}`);
