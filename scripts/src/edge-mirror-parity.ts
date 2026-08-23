import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { assertInheritedAuthorityCoherence } from "./authority-coherence";
import { assertEdgeMirrorParityCandidate } from "./edge-mirror-parity-candidate";
import {
  hashTree,
  readDeploymentManifest,
  repoRoot,
  sha256File,
} from "./release-manifest";
import { supabaseSourceMirrorFailures } from "./supabase-source-mirror";

const EDGE_MIRROR_BASE = "fb39d55a51ab43ec489d5fc8a20781690a740e32";
const EDGE_MIRROR_BASE_TREE = "a502ca0234cb6ff8c51b4a1ccf013a7f470a0351";
const IMPORTED_MIRROR_FIX = "d0c45ea54916d7f0cb7daf4fba6ffb2b42e31237";
const CHANGED_MIRROR_PATH =
  "artifacts/veroxa-sites/supabase/functions/_shared/momo-content-ai-webhook-lifecycle-contract.ts";
const ROOT_CONTRACT_PATH =
  "supabase/functions/_shared/momo-content-ai-webhook-lifecycle-contract.ts";
const CONTRACT_SHA256 =
  "5390616096e5cc62ecdbe10f1de30bd919de54d9caada86a25ced038f0c850a4";
const EDGE_FUNCTION_TREE_SHA256 =
  "a85b28f3d3c2df022b18ebfdffd46241430355b45a6667645a5df6e1a3bcddb4";
const CANDIDATE_SITES_TREE_SHA256 =
  "9e6a46dd2fe1aa00132bc4adbda934edd276b283f680187425878ba8e6e20106";
const MIGRATION_TREE_SHA256 =
  "4c91224d731322539bdea70c3c4e802960b0fa4bc154faef19896a5a23794875";

function read(relativePath: string): string {
  return readFileSync(resolve(repoRoot, relativePath), "utf8");
}

export function assertEdgeMirrorParity(): void {
  assertEdgeMirrorParityCandidate();
  const failures: string[] = [];
  const must = (condition: boolean, message: string): void => {
    if (!condition) failures.push(message);
  };

  try {
    assertInheritedAuthorityCoherence();
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  failures.push(...supabaseSourceMirrorFailures());

  const current = JSON.parse(
    read("artifacts/veroxa/docs/CURRENT_STATE.json"),
  ) as Record<string, any>;
  const coherence = current.authorityCoherence as
    | Record<string, any>
    | undefined;
  const packet = current.edgeMirrorParityCandidate as
    | Record<string, any>
    | undefined;
  const sites = current.production?.sites as Record<string, any> | undefined;
  const edge = current.production?.edge as Record<string, any> | undefined;

  must(
    coherence?.scope ===
      "base_authority_packet_only_not_the_downstream_edge_mirror_parity_candidate" &&
      coherence.currentPacket === false &&
      coherence.runtimeSourceChanged === false,
    "CURRENT_STATE must scope runtimeSourceChanged=false to the inherited authority-only base packet",
  );
  must(
    packet?.state ===
      "source_candidate_rooted_at_exact_authority_coherence_commit" &&
      packet.packetBaseCommit === EDGE_MIRROR_BASE &&
      packet.packetBaseTree === EDGE_MIRROR_BASE_TREE &&
      packet.importedMirrorFixCommitAtPacketStart === IMPORTED_MIRROR_FIX &&
      packet.futureMergeCommit === null &&
      packet.canonicalHeadMustBeReadLive === true,
    "CURRENT_STATE must bind the mirror packet to exact authority commit fb39 without predicting a future merge",
  );
  must(
    packet?.runtimeSourceChanged === true &&
      packet.sitesRuntimeSourceChanged === true &&
      packet.edgeMirrorSourceChanged === true &&
      packet.canonicalRootEdgeSourceChanged === false &&
      packet.migrationSourceChanged === false &&
      packet.sourceMirrorParityRestored === true,
    "CURRENT_STATE must truthfully classify the downstream Sites/Edge mirror source change",
  );
  must(
    packet?.changedMirrorPath === CHANGED_MIRROR_PATH &&
      packet.changedMirrorSha256 === CONTRACT_SHA256 &&
      packet.candidateSitesRuntimeSubtreeFileCount === 249 &&
      packet.candidateSitesRuntimeSubtreeSha256 ===
        CANDIDATE_SITES_TREE_SHA256 &&
      packet.edgeFunctionMirrorFileCount === 10 &&
      packet.edgeFunctionMirrorTreeSha256 === EDGE_FUNCTION_TREE_SHA256,
    "CURRENT_STATE mirror candidate hashes or file counts drifted",
  );
  must(
    packet?.productionRuntimeChanged === false &&
      packet.runtimeDeployed === false &&
      packet.productionParityProven === false &&
      packet.productionMutationAuthorized === false &&
      packet.edgeDeploymentAuthorized === false &&
      packet.authCleanupAuthorized === false &&
      packet.freshProofAuthorized === false,
    "Mirror source parity must not imply merge, deployment, production parity, Auth cleanup, or proof authority",
  );
  must(
    sites?.version === 68 &&
      sites.runtimeSubtreeFileCount === 248 &&
      sites.runtimeSubtreeSha256 ===
        "926e3a10e081e9b5f8924783add85cb022afc75549272352e9e416b53e3b1504" &&
      sites.matchesObservedGitHubMainRuntimeSubtree === false &&
      edge?.contentLifecycleVersion === 15 &&
      edge.repairCandidateDeployed === false &&
      edge.allActiveFunctionBundleSourcesMatchObservedGitHubMain === false &&
      current.activeCandidate?.requiredGates?.repairExactRuntimeDeployed ===
        false &&
      current.activeCandidate?.requiredGates?.repairRuntimeParityProven ===
        false &&
      current.productBoundary
        ?.runtimeOrPlatformMutationPerformedAfterConsumedProof === false,
    "Production must remain Sites v68 / Edge v15 with the repair and mirror candidate undeployed",
  );

  const manifest = readDeploymentManifest();
  const candidateSitesTree = hashTree(
    resolve(repoRoot, "artifacts/veroxa-sites"),
    { exclusions: manifest.source.generatedPathExclusions },
  );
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

  must(
    candidateSitesTree.fileCount === 249 &&
      candidateSitesTree.sha256 === CANDIDATE_SITES_TREE_SHA256,
    "Candidate Sites runtime subtree no longer matches the exact mirror-fix source hash",
  );
  must(
    rootFunctionsTree.fileCount === 10 &&
      sitesFunctionsTree.fileCount === 10 &&
      rootFunctionsTree.sha256 === EDGE_FUNCTION_TREE_SHA256 &&
      sitesFunctionsTree.sha256 === EDGE_FUNCTION_TREE_SHA256 &&
      JSON.stringify(rootFunctionsTree.files) ===
        JSON.stringify(sitesFunctionsTree.files),
    "Root/Sites Edge function trees are not exact ten-file mirrors",
  );
  must(
    sha256File(resolve(repoRoot, ROOT_CONTRACT_PATH)) === CONTRACT_SHA256 &&
      sha256File(resolve(repoRoot, CHANGED_MIRROR_PATH)) === CONTRACT_SHA256,
    "The repaired webhook lifecycle contract is not byte-identical across root/Sites",
  );
  must(
    rootMigrationTree.fileCount === 60 &&
      sitesMigrationTree.fileCount === 60 &&
      rootMigrationTree.sha256 === MIGRATION_TREE_SHA256 &&
      sitesMigrationTree.sha256 === MIGRATION_TREE_SHA256,
    "Mirror packet must preserve the exact unchanged 60-migration source trees",
  );
  const locks = current.externalActionLock as
    | Record<string, unknown>
    | undefined;
  must(
    locks !== undefined &&
      Object.values(locks).every((value) => value === false),
    "Every external-action lock must remain closed",
  );

  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    throw new Error("Edge-mirror-parity guard failed");
  }
}
