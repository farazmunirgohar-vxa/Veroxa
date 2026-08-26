import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertRetiredChecklistReadinessActorAttestableCheckout,
  retiredChecklistReadinessActorBaseCommit,
  retiredChecklistReadinessActorBranch,
  retiredChecklistReadinessActorChangedPaths,
  retiredChecklistReadinessActorMigration,
  retiredChecklistReadinessActorPgTap,
} from "./retired-checklist-readiness-actor-reconciliation";
import {
  ensureParentPath,
  hashTree,
  readDeploymentManifest,
  repoRoot,
  writeJson,
} from "./release-manifest";

const githubSha = (process.env.GITHUB_SHA || "").trim().toLowerCase();
if (!/^[a-f0-9]{40}$/u.test(githubSha)) {
  throw new Error("GITHUB_SHA must identify the exact readiness-actor checkout");
}
assertRetiredChecklistReadinessActorAttestableCheckout(githubSha);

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
  recordKind: "retired_checklist_readiness_actor_ci_source_attestation",
  generatedAt: new Date().toISOString(),
  repository: manifest.canonicalRepository,
  ref: process.env.GITHUB_REF || null,
  githubSha,
  candidateBinding: {
    branch: retiredChecklistReadinessActorBranch,
    exactMainBaseCommit: retiredChecklistReadinessActorBaseCommit,
    exactCheckoutSha: githubSha,
    exactChangedPaths: retiredChecklistReadinessActorChangedPaths(),
  },
  migrations: {
    canonicalFileCount: rootMigrations.fileCount,
    canonicalTreeSha256: rootMigrations.sha256,
    sitesMirrorTreeSha256: sitesMigrations.sha256,
    exactMirrors:
      rootMigrations.fileCount === sitesMigrations.fileCount &&
      rootMigrations.sha256 === sitesMigrations.sha256,
    retirement: retiredChecklistReadinessActorMigration,
    pgTap: retiredChecklistReadinessActorPgTap,
    productionApplyProven: false,
  },
  reconciliation: {
    productionFailure: "momo_team_readiness_actor_required",
    priorAttemptRolledBackAtomically: true,
    productionShapedReadinessFixtureAdded: true,
    firstHostedRunFailedBeforeMigrationBecauseTenantWasAlreadyClean: true,
    fixtureRecreatesAndValidatesExactTeamOwnerBoundary: true,
    fixtureCleanupAfterMigration: true,
    readinessActorGuardDroppedOnlyInsideMigrationTransaction: true,
    readinessActorGuardRestoredBeforeCommit: true,
  },
  productContract: {
    checklistActive: false,
    connectedPlatformsGate: "publishing_only",
    mediaUploadRequiresConnectedPlatform: false,
    privateMediaPreparationRequiresConnectedPlatform: false,
  },
  safety: {
    sitesApplicationSourceChanged: false,
    edgeSourceChanged: false,
    providerConnectionEnabled: false,
    publishingEnabled: false,
    productionApplyProven: false,
  },
});

console.log(`Generated exact-SHA readiness-actor attestation at ${output}`);
