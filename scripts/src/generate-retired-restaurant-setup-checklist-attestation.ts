import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertRetiredRestaurantSetupChecklistAttestableCheckout,
  retiredRestaurantSetupChecklistBaseCommit,
  retiredRestaurantSetupChecklistBranch,
  retiredRestaurantSetupChecklistChangedPaths,
  retiredRestaurantSetupChecklistMigration,
  retiredRestaurantSetupChecklistPgTap,
} from "./retired-restaurant-setup-checklist-candidate";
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
    "GITHUB_SHA must identify the exact restaurant setup-checklist retirement checkout",
  );
}
assertRetiredRestaurantSetupChecklistAttestableCheckout(githubSha);

const manifest = readDeploymentManifest();
const rootMigrations = hashTree(resolve(repoRoot, "supabase/migrations"), {
  suffix: ".sql",
});
const sitesMigrations = hashTree(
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
  schemaVersion: 1,
  recordKind: "restaurant_setup_checklist_retirement_ci_source_attestation",
  generatedAt: new Date().toISOString(),
  repository: manifest.canonicalRepository,
  ref: process.env.GITHUB_REF || null,
  githubSha,
  historicalManifestPath: repositoryRelative(deploymentManifestPath),
  historicalManifestSha256: sha256File(deploymentManifestPath),
  candidateBinding: {
    branch: retiredRestaurantSetupChecklistBranch,
    exactMainBaseCommit: retiredRestaurantSetupChecklistBaseCommit,
    exactCheckoutSha: githubSha,
    exactChangedPaths: retiredRestaurantSetupChecklistChangedPaths(),
  },
  migrations: {
    canonicalFileCount: rootMigrations.fileCount,
    canonicalTreeSha256: rootMigrations.sha256,
    sitesMirrorTreeSha256: sitesMigrations.sha256,
    exactMirrors:
      rootMigrations.fileCount === sitesMigrations.fileCount &&
      rootMigrations.sha256 === sitesMigrations.sha256,
    retirement: retiredRestaurantSetupChecklistMigration,
    pgTap: retiredRestaurantSetupChecklistPgTap,
    productionApplyProven: false,
  },
  productContract: {
    restaurantChecklistVisible: false,
    teamChecklistVisible: false,
    veroxaOsChecklistActive: false,
    activeFlow: [
      "confirm_complete_restaurant_profile",
      "review_connected_platforms",
    ],
    connectedPlatformsGate: "publishing_only",
    mediaUploadRequiresConnectedPlatform: false,
    privateMediaPreparationRequiresConnectedPlatform: false,
    teamMediaWorkRequiresConnectedPlatform: false,
  },
  safety: {
    historicalRowsPrivatelyHashArchived: true,
    compatibilityTombstoneExposedOrWritable: false,
    tenantScopeChanged: false,
    edgeSourceChanged: false,
    providerConnectionEnabled: false,
    externalWritesEnabled: false,
    publishingEnabled: false,
    schedulingEnabled: false,
  },
});

console.log(
  `Generated exact-SHA restaurant setup-checklist retirement attestation at ${output}`,
);
