import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertCodebasePolishAttestableCheckout,
  codebasePolishBaseCommit,
  codebasePolishBranch,
  codebasePolishChangedPaths,
} from "./codebase-polish-candidate";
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
    "GITHUB_SHA must identify the exact codebase-polish checkout",
  );
}
assertCodebasePolishAttestableCheckout(githubSha);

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
const output = resolve(
  repoRoot,
  process.env.VEROXA_ATTESTATION_OUTPUT ||
    "tmp/veroxa-deployment-attestation.json",
);
mkdirSync(ensureParentPath(output), { recursive: true });
writeJson(output, {
  schemaVersion: 1,
  recordKind: "veroxa_codebase_polish_ci_source_attestation",
  attestationScope:
    "repository_cleanup_only_without_runtime_or_production_mutation_claim",
  generatedAt: new Date().toISOString(),
  repository: manifest.canonicalRepository,
  ref: process.env.GITHUB_REF || null,
  githubSha,
  historicalManifestPath: repositoryRelative(deploymentManifestPath),
  historicalManifestSha256: sha256File(deploymentManifestPath),
  candidateBinding: {
    branch: codebasePolishBranch,
    exactMainBaseCommit: codebasePolishBaseCommit,
    exactCheckoutSha: githubSha,
    exactChangedPaths: codebasePolishChangedPaths(),
    productionMutationCompleted: false,
  },
  source: {
    rootWorkspace: {
      lockfileSha256: sha256File(resolve(repoRoot, "pnpm-lock.yaml")),
      workspaceSha256: sha256File(resolve(repoRoot, "pnpm-workspace.yaml")),
    },
    sitesRuntime: {
      root: manifest.source.root,
      fileCount: sitesTree.fileCount,
      treeSha256: sitesTree.sha256,
      changedByCandidate: false,
      liveDeploymentStateReverifiedByThisAttestation: false,
    },
    edgeFunctions: {
      fileCount: rootFunctionsTree.fileCount,
      canonicalTreeSha256: rootFunctionsTree.sha256,
      sitesMirrorTreeSha256: sitesFunctionsTree.sha256,
      exactMirrors:
        rootFunctionsTree.fileCount === sitesFunctionsTree.fileCount &&
        rootFunctionsTree.sha256 === sitesFunctionsTree.sha256,
      changedByCandidate: false,
    },
    migrations: {
      fileCount: rootMigrationTree.fileCount,
      canonicalTreeSha256: rootMigrationTree.sha256,
      sitesMirrorTreeSha256: sitesMigrationTree.sha256,
      exactMirrors:
        rootMigrationTree.fileCount === sitesMigrationTree.fileCount &&
        rootMigrationTree.sha256 === sitesMigrationTree.sha256,
      changedByCandidate: false,
      productionApplyProven: false,
    },
  },
  safety: {
    deploymentAllowed: false,
    databaseApplyAllowed: false,
    providerWriteAllowed: false,
    publishingAllowed: false,
    schedulingAllowed: false,
    messagingAllowed: false,
  },
});

console.log(`Generated exact-SHA codebase polish attestation at ${output}`);
