import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertRestaurantMediaRequirementsRemovalAttestableCheckout,
  restaurantMediaRequirementsRemovalAllowedPaths,
  restaurantMediaRequirementsRemovalAuthorityRecord,
  restaurantMediaRequirementsRemovalBaseCommit,
  restaurantMediaRequirementsRemovalMigration,
  restaurantMediaRequirementsRemovalMigrationTreeSha256,
  restaurantMediaRequirementsRemovalSitesTreeSha256,
} from "./restaurant-media-requirements-removal-reconciliation";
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
    "GITHUB_SHA must identify the exact restaurant media follow-up checkout",
  );
}
assertRestaurantMediaRequirementsRemovalAttestableCheckout(githubSha);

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
const pullRequestMatch = (process.env.GITHUB_REF || "").match(
  /^refs\/pull\/([0-9]+)\/merge$/u,
);

const output = resolve(
  repoRoot,
  process.env.VEROXA_ATTESTATION_OUTPUT ||
    "tmp/veroxa-deployment-attestation.json",
);
mkdirSync(ensureParentPath(output), { recursive: true });
writeJson(output, {
  schemaVersion: 13,
  recordKind: "restaurant_media_requirements_removal_ci_source_attestation",
  attestationScope:
    "exact_pr214_rooted_source_followup_without_merge_deployment_or_database_apply_claim",
  generatedAt: new Date().toISOString(),
  repository: manifest.canonicalRepository,
  ref: process.env.GITHUB_REF || null,
  githubSha,
  historicalManifestPath: repositoryRelative(deploymentManifestPath),
  historicalManifestSha256: sha256File(deploymentManifestPath),
  historicalManifestSchemaVersion: manifest.schemaVersion,
  candidateBinding: {
    pullRequest: pullRequestMatch ? Number(pullRequestMatch[1]) : null,
    branch: "fix/restaurant-media-requirements-removal-20260824",
    exactMainBaseCommit: restaurantMediaRequirementsRemovalBaseCommit,
    exactCheckoutSha: githubSha,
    exactChangedPaths: [...restaurantMediaRequirementsRemovalAllowedPaths],
    authorityRecord: restaurantMediaRequirementsRemovalAuthorityRecord,
    followupMerged: false,
    productionMutationCompleted: false,
  },
  source: {
    sitesRuntime: {
      root: manifest.source.root,
      fileCount: sitesTree.fileCount,
      treeSha256: sitesTree.sha256,
      expectedTreeSha256: restaurantMediaRequirementsRemovalSitesTreeSha256,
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
      liveDeploymentStateReverifiedByThisAttestation: false,
    },
    migrations: {
      canonicalRoot: "supabase/migrations",
      sitesMirrorRoot: "artifacts/veroxa-sites/supabase/migrations",
      fileCount: rootMigrationTree.fileCount,
      canonicalTreeSha256: rootMigrationTree.sha256,
      sitesMirrorTreeSha256: sitesMigrationTree.sha256,
      expectedTreeSha256:
        restaurantMediaRequirementsRemovalMigrationTreeSha256,
      exactMirrors:
        rootMigrationTree.fileCount === sitesMigrationTree.fileCount &&
        rootMigrationTree.sha256 === sitesMigrationTree.sha256,
      forwardMigration: restaurantMediaRequirementsRemovalMigration,
      productionApplyProven: false,
    },
  },
  restaurantContract: {
    technicalRequirementsShown: false,
    originalPreservedBeforeInspection: true,
    automaticVerifiedFormats: ["image/jpeg", "image/png", "image/webp"],
    otherImagesReceiveDurableConversionException: true,
    restaurantReuploadRequiredForConversion: false,
  },
  safety: {
    rightsAttestationRequired: true,
    currentOfferingAttestationRequired: true,
    realCustomerMediaAllowed: false,
    publishingAllowed: false,
    schedulingAllowed: false,
    messagingAllowed: false,
    externalRestaurantActionAllowed: false,
  },
});

console.log(
  `Generated exact-SHA restaurant media follow-up source attestation at ${output}`,
);
