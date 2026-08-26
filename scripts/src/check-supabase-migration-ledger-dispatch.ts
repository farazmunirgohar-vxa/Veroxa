import { readdirSync, statSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { hashTree, repoRoot, sha256File } from "./release-manifest";
import { isAuthorityCoherenceCandidate } from "./authority-coherence-candidate";
import { assertCurrentAuthorityCoherence } from "./authority-coherence";
import {
  assertPortalSafetyCandidate,
  isPortalSafetyCandidate,
} from "./portal-safety-candidate";
import {
  assertBackendIntegrationCandidate,
  backendIntegrationActorRightsMigration,
  backendIntegrationAuthPreflightMigration,
  isBackendIntegrationCandidate,
} from "./backend-integration-candidate";
import {
  assertNonceIntegrationCandidate,
  isNonceIntegrationCandidate,
  nonceIntegrationActorRightsMigration,
  nonceIntegrationAuthPreflightMigration,
  nonceIntegrationMigration,
} from "./nonce-integration-candidate";
import {
  assertIntegratedReleaseCandidate,
  integratedReleaseActorRightsMigration,
  integratedReleaseAuthPreflightMigration,
  integratedReleaseCandidateBinding,
  integratedReleaseMomoOwnerReadyV3Migration,
  integratedReleaseMomoVeroxaReadyV4Migration,
  integratedReleaseNonceLeaseMigration,
  isIntegratedReleaseSourceOnlyPostMergeRoute,
  isIntegratedReleaseCandidate,
  isMomoOwnerReadyV3Route,
  isMomoVeroxaReadyV4Route,
} from "./integrated-release-candidate";
import {
  assertVer45ForwardCandidate,
  isVer45ForwardCandidate,
} from "./ver45-forward-candidate";
import {
  assertMomoReadyV4BypassLockReconciliation,
  isMomoReadyV4BypassLockReconciliation,
} from "./momo-ready-v4-bypass-lock-reconciliation";
import {
  assertReadyOutcomeReviewCandidate,
  isReadyOutcomeReviewCandidate,
} from "./ready-outcome-review-candidate";
import {
  assertCodebasePolishCandidate,
  isCodebasePolishCandidate,
} from "./codebase-polish-candidate";
import {
  assertRestaurantMediaRequirementsRemovalReconciliation,
  isRestaurantMediaRequirementsRemovalReconciliation,
} from "./restaurant-media-requirements-removal-reconciliation";
import {
  assertClientUploadAuthorityRepairCandidate,
  isClientUploadAuthorityRepairCandidate,
} from "./client-upload-authority-repair-candidate";
import {
  assertMomoRealOwnerAuthorityCandidate,
  isMomoRealOwnerAuthorityCandidate,
} from "./momo-real-owner-authority-candidate";
import {
  assertRetiredRestaurantSetupChecklistCandidate,
  isRetiredRestaurantSetupChecklistCandidate,
} from "./retired-restaurant-setup-checklist-candidate";
import {
  assertRetiredChecklistReadinessActorReconciliation,
  isRetiredChecklistReadinessActorReconciliation,
} from "./retired-checklist-readiness-actor-reconciliation";
if (isRetiredChecklistReadinessActorReconciliation()) {
  assertRetiredChecklistReadinessActorReconciliation();
  console.log(
    "PASS: Readiness-actor reconciliation preserves exact mirrored migration 70, exercises a production-shaped row, and makes no premature database-apply claim.",
  );
} else if (isRetiredRestaurantSetupChecklistCandidate()) {
  assertRetiredRestaurantSetupChecklistCandidate();
  console.log(
    "PASS: Restaurant setup-checklist retirement carries exact mirrored migration 70 and pgTAP coverage without claiming production apply.",
  );
} else if (isMomoRealOwnerAuthorityCandidate()) {
  assertMomoRealOwnerAuthorityCandidate();
  console.log(
    "PASS: Momo owner-authority correction carries an exact mirrored forward migration and makes no premature database-apply claim.",
  );
} else if (isClientUploadAuthorityRepairCandidate()) {
  assertClientUploadAuthorityRepairCandidate();
  console.log(
    "PASS: Client upload authority repair changes no migration or Edge source and makes no database-apply claim.",
  );
} else if (isReadyOutcomeReviewCandidate()) {
  assertReadyOutcomeReviewCandidate();
  console.log(
    "PASS: Ready outcome review changes no migration or Edge source and makes no database-apply claim.",
  );
} else if (isCodebasePolishCandidate()) {
  assertCodebasePolishCandidate();
  console.log(
    "PASS: codebase polish changes no Supabase migration or Edge source and makes no database-apply claim.",
  );
} else if (isRestaurantMediaRequirementsRemovalReconciliation()) {
  assertRestaurantMediaRequirementsRemovalReconciliation();
  console.log(
    "PASS: the restaurant media follow-up carries the exact mirrored 68-file source chain with its forward-only final migration unapplied to production.",
  );
} else if (isMomoReadyV4BypassLockReconciliation()) {
  assertMomoReadyV4BypassLockReconciliation();
  console.log(
    "PASS: PR #214 carries the exact mirrored 67-file source chain, including the guarded pre-target preview fixture and forward-only migration 66, without claiming either is applied to production.",
  );
} else if (isIntegratedReleaseCandidate()) {
  assertIntegratedReleaseCandidate();
  const route = integratedReleaseCandidateBinding().route;
  const sourceOnlyPostMergeRoute = isIntegratedReleaseSourceOnlyPostMergeRoute(
    route,
  );
  const momoOwnerReadyV3 = isMomoOwnerReadyV3Route(route);
  const momoVeroxaReadyV4 = isMomoVeroxaReadyV4Route(route);
  const rootDir = resolve(repoRoot, "supabase/migrations");
  const mirrorDir = resolve(
    repoRoot,
    "artifacts/veroxa-sites/supabase/migrations",
  );
  const rootTree = hashTree(rootDir, { suffix: ".sql" });
  const mirrorTree = hashTree(mirrorDir, { suffix: ".sql" });
  if (
    rootTree.fileCount !== (momoVeroxaReadyV4 ? 65 : momoOwnerReadyV3 ? 64 : 63) ||
    rootTree.sha256 !== mirrorTree.sha256 ||
    (momoVeroxaReadyV4
      ? rootTree.files.at(-5) !== integratedReleaseAuthPreflightMigration ||
        rootTree.files.at(-4) !== integratedReleaseActorRightsMigration ||
        rootTree.files.at(-3) !== integratedReleaseNonceLeaseMigration ||
        rootTree.files.at(-2) !== integratedReleaseMomoOwnerReadyV3Migration ||
        rootTree.files.at(-1) !== integratedReleaseMomoVeroxaReadyV4Migration
      : momoOwnerReadyV3
        ? rootTree.files.at(-4) !== integratedReleaseAuthPreflightMigration ||
        rootTree.files.at(-3) !== integratedReleaseActorRightsMigration ||
        rootTree.files.at(-2) !== integratedReleaseNonceLeaseMigration ||
        rootTree.files.at(-1) !==
          integratedReleaseMomoOwnerReadyV3Migration
      : rootTree.files.at(-3) !== integratedReleaseAuthPreflightMigration ||
        rootTree.files.at(-2) !== integratedReleaseActorRightsMigration ||
        rootTree.files.at(-1) !== integratedReleaseNonceLeaseMigration)
  ) {
    throw new Error(
      momoVeroxaReadyV4
        ? "Momo/Veroxa Ready v4 must contain the exact mirrored 65-migration candidate tail"
        : momoOwnerReadyV3
          ? "Momo owner/Ready v3 must contain the exact mirrored 64-migration candidate tail"
        : "Integrated release must contain the exact mirrored 63-migration candidate tail",
    );
  }
  console.log(
    momoVeroxaReadyV4
      ? "PASS: exact route-bound Momo/Veroxa Ready v4 source carries one mirrored forward migration over the observed live 64-migration ledger without claiming it is applied."
      : momoOwnerReadyV3
        ? "PASS: exact route-bound Momo owner/Ready v3 source carries one mirrored forward migration over the observed live 63-migration ledger without claiming it is applied."
      : sourceOnlyPostMergeRoute
        ? "PASS: exact route-bound source topology preserves the mirrored 63-file migration source tree without asserting the live ledger."
      : "PASS: exact mirrored migrations 61 to 63 are pending over production 60; post-green apply is authorized but this checkout claims no database mutation.",
  );
} else if (isNonceIntegrationCandidate()) {
  assertNonceIntegrationCandidate();
  const rootDir = resolve(repoRoot, "supabase/migrations");
  const mirrorDir = resolve(
    repoRoot,
    "artifacts/veroxa-sites/supabase/migrations",
  );
  const rootTree = hashTree(rootDir, { suffix: ".sql" });
  const mirrorTree = hashTree(mirrorDir, { suffix: ".sql" });
  if (
    rootTree.fileCount !== 63 ||
    rootTree.sha256 !== mirrorTree.sha256 ||
    rootTree.files.at(-3) !== nonceIntegrationAuthPreflightMigration ||
    rootTree.files.at(-2) !== nonceIntegrationActorRightsMigration ||
    rootTree.files.at(-1) !== nonceIntegrationMigration
  ) {
    throw new Error(
      "Nonce integration must contain the exact mirrored 63-migration candidate tail",
    );
  }
  console.log(
    "PASS: nonce integration carries three ordered, byte-mirrored pending migrations over the observed 60-migration production ledger.",
  );
} else if (isBackendIntegrationCandidate()) {
  assertBackendIntegrationCandidate();
  const rootDir = resolve(repoRoot, "supabase/migrations");
  const mirrorDir = resolve(
    repoRoot,
    "artifacts/veroxa-sites/supabase/migrations",
  );
  const rootTree = hashTree(rootDir, { suffix: ".sql" });
  const mirrorTree = hashTree(mirrorDir, { suffix: ".sql" });
  if (
    rootTree.fileCount !== 62 ||
    rootTree.sha256 !== mirrorTree.sha256 ||
    rootTree.files.at(-2) !== backendIntegrationAuthPreflightMigration ||
    rootTree.files.at(-1) !== backendIntegrationActorRightsMigration
  ) {
    throw new Error(
      "Backend integration must contain the exact mirrored 62-migration candidate tail",
    );
  }
  console.log(
    "PASS: backend integration carries two ordered, byte-mirrored pending migrations over the observed 60-migration production ledger.",
  );
} else if (isPortalSafetyCandidate()) {
  assertPortalSafetyCandidate();
  console.log(
    "PASS: portal-safety changes no migration source and preserves the coherent 60-migration production observation without authorizing apply or Auth cleanup.",
  );
} else if (isAuthorityCoherenceCandidate()) {
  assertCurrentAuthorityCoherence();
  console.log(
    "PASS: authority-coherence packet changes no migration source and preserves the exact 60-migration production observation without authorizing PR #209 apply or Auth cleanup.",
  );
} else if (!isVer45ForwardCandidate()) {
  await import("./check-supabase-migration-ledger");
} else {
  assertVer45ForwardCandidate();
  const failures: string[] = [];
  const must = (condition: boolean, message: string): void => {
    if (!condition) failures.push(message);
  };
  const rootDir = resolve(repoRoot, "supabase/migrations");
  const mirrorDir = resolve(
    repoRoot,
    "artifacts/veroxa-sites/supabase/migrations",
  );
  const names = (directory: string): string[] =>
    readdirSync(directory)
      .filter((name) => name.endsWith(".sql") && !name.startsWith("TEMP_"))
      .sort();
  const rootNames = names(rootDir);
  const mirrorNames = names(mirrorDir);
  const rootTree = hashTree(rootDir, { suffix: ".sql" });
  const mirrorTree = hashTree(mirrorDir, { suffix: ".sql" });
  const current = JSON.parse(
    readFileSync(
      resolve(repoRoot, "artifacts/veroxa/docs/CURRENT_STATE.json"),
      "utf8",
    ),
  ) as Record<string, any>;
  const closeout = JSON.parse(
    readFileSync(
      resolve(
        repoRoot,
        "artifacts/veroxa/docs/VEROXA_LIVE_STATUS_CLOSEOUT_20260823.json",
      ),
      "utf8",
    ),
  ) as Record<string, any>;
  const production = current.production?.supabase as
    | Record<string, any>
    | undefined;
  const candidateMigration = current.activeCandidate?.migration as
    | Record<string, any>
    | undefined;
  const pendingMigrations = current.activeCandidate?.pendingMigrations;

  must(
    rootTree.fileCount === mirrorTree.fileCount &&
      rootTree.sha256 === mirrorTree.sha256 &&
      JSON.stringify(rootNames) === JSON.stringify(mirrorNames) &&
      JSON.stringify(rootTree.files) === JSON.stringify(mirrorTree.files),
    "VER-45 requires root/Sites migration trees to remain exact mirrors.",
  );
  for (const filename of rootNames) {
    must(
      sha256File(resolve(rootDir, filename)) ===
        sha256File(resolve(mirrorDir, filename)),
      `VER-45 migration bytes differ across root/Sites: ${filename}`,
    );
  }

  must(
    production?.migrationCount === 60 &&
      production?.migrationTreeSha256 ===
        "4c91224d731322539bdea70c3c4e802960b0fa4bc154faef19896a5a23794875" &&
      production?.latestCanonicalMigration ===
        "20260815191500_veroxa_preintervention_acceptance_v1.sql" &&
      production?.latestCanonicalMigrationSha256 ===
        "fe047343b1bab6a5da5222ab78acbd2c87fa7cd0713cd317dbf51dc64404950e",
    "CURRENT_STATE must preserve the exact observed 60-migration production ledger.",
  );
  must(
    rootTree.fileCount === production?.migrationCount &&
      rootTree.sha256 === production?.migrationTreeSha256,
    "Repository migration source does not match the exact observed production migration ledger.",
  );
  must(
    Array.isArray(pendingMigrations) && pendingMigrations.length === 0,
    "VER-45 must not invent or carry a pending database migration.",
  );
  must(
    candidateMigration?.filename === production?.latestCanonicalMigration &&
      candidateMigration?.sha256 ===
        production?.latestCanonicalMigrationSha256 &&
      candidateMigration?.candidateMigrationCount ===
        production?.migrationCount &&
      candidateMigration?.candidateMigrationTreeSha256 ===
        production?.migrationTreeSha256 &&
      candidateMigration?.applied === true,
    "VER-45 candidate migration evidence must identify the already-applied canonical production migration without claiming a database change.",
  );
  const canonicalFilename = String(candidateMigration?.filename ?? "");
  must(
    /^[0-9]{14}_[a-z0-9_]+\.sql$/u.test(canonicalFilename) &&
      rootNames.includes(canonicalFilename),
    "VER-45 canonical migration filename is not an enumerated repository migration.",
  );
  if (rootNames.includes(canonicalFilename)) {
    const canonicalPath = resolve(rootDir, canonicalFilename);
    must(
      statSync(canonicalPath).size === candidateMigration?.byteLength &&
        sha256File(canonicalPath) === candidateMigration?.sha256,
      "VER-45 canonical migration identity or bytes drifted.",
    );
  }
  const versions = rootNames.map((filename) => filename.split("_", 1)[0]);
  must(
    new Set(versions).size === versions.length,
    "Migration versions contain duplicates.",
  );

  const inReview = current.phase === "r3_hosted_bridge_repair_in_review";
  const mergedDeploymentPending =
    current.phase === "r3_hosted_bridge_repair_merged_deployment_pending";
  must(
    inReview || mergedDeploymentPending,
    "Migration ledger check requires an allowed VER-45 repair phase.",
  );
  if (inReview) {
    must(
      current.production?.github?.observedMainCommit ===
        "afcbbeacb9fd95acad30fad2a374e5860978710c" &&
        current.production?.github?.repairPullRequest === 207,
      "Migration ledger check must preserve PR #206 as production while VER-45 is in review.",
    );
  }
  if (mergedDeploymentPending) {
    must(
      current.production?.github?.observedMainCommit ===
        "07ceebd328e3452f9a3a299bf15c7a686e99256a" &&
        current.production?.github?.latestMergedPullRequest === 207 &&
        current.production?.github?.repairPullRequestMerged === true &&
        current.production?.github?.repairMergeTreeMatchesReviewedHead ===
          true &&
        current.activeCandidate?.requiredGates?.repairSourceMerged === true,
      "Migration ledger check must bind the exact reviewed PR #207 merge after source merge.",
    );
  }
  must(
    current.production?.edge?.repairCandidateDeployed === false &&
      current.activeCandidate?.requiredGates?.repairExactRuntimeDeployed ===
        false &&
      current.productBoundary
        ?.runtimeOrPlatformMutationPerformedAfterConsumedProof === false,
    "Migration ledger check must deny any VER-45 production deployment or database mutation claim.",
  );
  must(
    current.acceptanceBlocker?.proofState === "consumed_safe_failure" &&
      current.productBoundary?.secondAuthenticationProofPerformed === false &&
      current.activeCandidate?.freshProofAuthorizationAvailable === false,
    "Migration ledger check must preserve the consumed one-shot proof and deny a second proof authorization claim.",
  );
  must(
    closeout.ver45Repair?.productionDeploymentExecuted === false &&
      closeout.ver45Repair?.freshLiveProofExecuted === false,
    "VER-45 closeout must remain deployment- and proof-free after the consumed safe failure.",
  );

  if (failures.length > 0) {
    for (const failure of failures) console.error("FAIL:", failure);
    process.exit(1);
  }
  console.log(
    "PASS: exact mirrored 60-migration source matches production; VER-45 may advance from reviewed source merge to deployment-pending without inventing a migration, deployment, or proof authority.",
  );
}
