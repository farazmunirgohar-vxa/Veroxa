import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import type { AnySchema } from "ajv";
import {
  assertCleanAttestationCheckout,
  resolveAttestationGitIdentity,
} from "./release-attestation-core";
import { parseReleaseCheckpointEnvelope } from "./release-checkpoint-artifact";
import { parseReleaseCheckpointAdmission } from "./release-checkpoint";
import {
  parseReleaseContract,
  releaseStages,
  validateReleaseTransition,
} from "./release-controller";
import {
  createReleaseLedgerTailCommitment,
  formatReleaseEventComment,
  releaseEventCandidateMatchesExpectedHead,
  releaseEventSha256,
  releaseLedgerMarker,
  validateHistoricalReleaseLedgerPrefix,
  validateReleaseLedger,
  type GithubIssueCommentSnapshot,
  type GithubIssueSnapshot,
  type ReleaseEvidence,
  type ReleaseTransitionEvent,
} from "./release-ledger";
import {
  parseSuccessorReleaseDraft,
  successorInitializationKey,
  successorReleaseDraftSha256,
} from "./successor-release-initialization";

const root = resolve(import.meta.dirname, "../..");
const read = (path: string): string =>
  readFileSync(resolve(root, path), "utf8");
const readJson = (path: string): unknown => JSON.parse(read(path));
const failures: string[] = [];
const must = (condition: boolean, message: string): void => {
  if (!condition) failures.push(message);
};
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const releaseContractKeys = [
  "schemaVersion",
  "recordKind",
  "releaseId",
  "createdAt",
  "mutableStateAuthority",
  "outcome",
  "requiredGates",
  "acceptanceCriteria",
  "connectedSystems",
  "review",
  "controllerAuthority",
  "authorityContract",
  "externalActionLocks",
  "evidencePolicy",
] as const;
const releaseContractPropertyKeys = [
  ...releaseContractKeys,
  "initialization",
] as const;
const mutableAuthorityKeys = [
  "kind",
  "repository",
  "issueNumber",
  "url",
  "eventMarker",
  "issueBodySha256",
  "genesisCommentId",
  "genesisEventSha256",
  "durablePrefixAnchor",
  "durableCheckpointHighWater",
] as const;
const durableHighWaterRequiredKeys = [
  "runId",
  "runAttempt",
  "checkRunId",
  "artifactId",
  "artifactName",
  "artifactDigest",
  "contractSha256",
  "eventCount",
  "finalCommentId",
  "finalEventSha256",
] as const;
const durableHighWaterPropertyKeys = [
  ...durableHighWaterRequiredKeys,
  "headSha",
  "workflowHeadSha",
  "releaseCandidateHeadSha",
] as const;
const controllerAuthorityKeys = [
  "workflowPath",
  "workflowName",
  "dispatcherLogin",
  "dispatcherId",
  "commentAuthorLogin",
  "commentAuthorId",
  "commentAuthorType",
  "requestMarker",
  "provenanceEvidenceKind",
  "provenanceArtifactPrefix",
  "bootstrapOwnerEventsAllowedThroughMerge",
  "controllerRequiredAfterMerge",
] as const;
const sameStringSet = (value: unknown, expected: readonly string[]): boolean =>
  Array.isArray(value) &&
  value.every((item) => typeof item === "string") &&
  JSON.stringify([...value].sort()) === JSON.stringify([...expected].sort());
const releaseContractSchemaParityFailures = (value: unknown): string[] => {
  const schemaFailures: string[] = [];
  const checkObjectShape = (
    definition: unknown,
    path: string,
    expected: readonly string[],
    propertyKeys: readonly string[] = expected,
  ): Record<string, unknown> => {
    if (!isObject(definition)) {
      schemaFailures.push(`${path} schema definition is missing.`);
      return {};
    }
    const properties = isObject(definition.properties)
      ? definition.properties
      : {};
    if (
      definition.type !== "object" ||
      definition.additionalProperties !== false ||
      !sameStringSet(definition.required, expected) ||
      !sameStringSet(Object.keys(properties), propertyKeys)
    ) {
      schemaFailures.push(
        `${path} schema keys drifted from the runtime parser.`,
      );
    }
    return properties;
  };
  const rootProperties = checkObjectShape(
    value,
    "release",
    releaseContractKeys,
    releaseContractPropertyKeys,
  );
  const mutableProperties = checkObjectShape(
    rootProperties.mutableStateAuthority,
    "release.mutableStateAuthority",
    mutableAuthorityKeys,
  );
  const highWaterSchema = mutableProperties.durableCheckpointHighWater;
  const highWaterDefinition =
    isObject(highWaterSchema) && Array.isArray(highWaterSchema.oneOf)
      ? highWaterSchema.oneOf.find(
          (candidate) => isObject(candidate) && candidate.type === "object",
        )
      : highWaterSchema;
  checkObjectShape(
    highWaterDefinition,
    "release.mutableStateAuthority.durableCheckpointHighWater",
    durableHighWaterRequiredKeys,
    durableHighWaterPropertyKeys,
  );
  if (
    !isObject(highWaterDefinition) ||
    !Array.isArray(highWaterDefinition.oneOf) ||
    highWaterDefinition.oneOf.length !== 2
  ) {
    schemaFailures.push(
      "release.mutableStateAuthority.durableCheckpointHighWater must distinguish legacy and split head identities.",
    );
  }
  checkObjectShape(
    rootProperties.controllerAuthority,
    "release.controllerAuthority",
    controllerAuthorityKeys,
  );
  return schemaFailures;
};

const releaseContractValue = readJson(
  "artifacts/veroxa/docs/release/CURRENT_RELEASE.json",
);
const releaseContractSchema = readJson(
  "artifacts/veroxa/docs/release/release-contract.schema.json",
);
for (const failure of releaseContractSchemaParityFailures(
  releaseContractSchema,
)) {
  failures.push(failure);
}
try {
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  const validate = ajv.compile(releaseContractSchema as AnySchema);
  if (!validate(releaseContractValue)) {
    failures.push(
      `CURRENT_RELEASE.json fails its canonical JSON Schema: ${ajv.errorsText(validate.errors, { separator: "; " })}`,
    );
  }
  if (isObject(releaseContractValue)) {
    const materializedSeed = structuredClone(releaseContractValue);
    materializedSeed.schemaVersion = 2;
    const controller = isObject(materializedSeed.controllerAuthority)
      ? materializedSeed.controllerAuthority
      : {};
    controller.bootstrapOwnerEventsAllowedThroughMerge = false;
    materializedSeed.controllerAuthority = controller;
    const authority = isObject(materializedSeed.mutableStateAuthority)
      ? materializedSeed.mutableStateAuthority
      : {};
    authority.durableCheckpointHighWater = null;
    materializedSeed.mutableStateAuthority = authority;
    materializedSeed.initialization = {
      schemaVersion: 1,
      recordKind: "veroxa_release_initialization",
      state: "seed_pending",
      initializationKey: "a".repeat(64),
      operationId: "b".repeat(64),
      requestSha256: "c".repeat(64),
      draftSha256: "d".repeat(64),
      controllerRunId: 1,
      controllerRunAttempt: 1,
      controllerWorkflowSha: "2".repeat(40),
      genesisControllerRunId: 1,
      genesisControllerRunAttempt: 1,
      genesisControllerWorkflowSha: "2".repeat(40),
      predecessorReleaseId: "predecessor-release-v1",
      predecessorIssueNumber: 1,
      predecessorTailSha256: "f".repeat(64),
      predecessorReservationCommentId: 2,
      predecessorReservationSha256: "0".repeat(64),
      seedCandidateHead: "1".repeat(40),
      seedBaseHead: "2".repeat(40),
    };
    const materializedDraft = parseSuccessorReleaseDraft({
      schemaVersion: 1,
      recordKind: "veroxa_successor_release_draft",
      releaseId: materializedSeed.releaseId,
      outcome: materializedSeed.outcome,
      acceptanceCriteria: materializedSeed.acceptanceCriteria,
      pullRequestNumber: isObject(materializedSeed.connectedSystems)
        ? isObject(materializedSeed.connectedSystems.github)
          ? materializedSeed.connectedSystems.github.pullRequestNumber
          : null
        : null,
      sourceBranch: isObject(materializedSeed.connectedSystems)
        ? isObject(materializedSeed.connectedSystems.github)
          ? materializedSeed.connectedSystems.github.sourceBranch
          : null
        : null,
    });
    const materializedReceipt = isObject(materializedSeed.initialization)
      ? materializedSeed.initialization
      : {};
    materializedReceipt.draftSha256 =
      successorReleaseDraftSha256(materializedDraft);
    materializedReceipt.initializationKey = successorInitializationKey(
      materializedDraft,
      "1".repeat(40),
      "2".repeat(40),
    );
    materializedSeed.initialization = materializedReceipt;
    if (!validate(materializedSeed)) {
      failures.push(
        `materialized v2 seed fails its canonical JSON Schema: ${ajv.errorsText(validate.errors, { separator: "; " })}`,
      );
    }
    const initializedWithoutHighWater = structuredClone(materializedSeed);
    const initialization = isObject(initializedWithoutHighWater.initialization)
      ? initializedWithoutHighWater.initialization
      : {};
    initialization.state = "initialized";
    initializedWithoutHighWater.initialization = initialization;
    if (validate(initializedWithoutHighWater)) {
      failures.push(
        "canonical JSON Schema accepts an initialized v2 contract without a durable high-water.",
      );
    }
    const fixtureHead = "1".repeat(40);
    const legacyHighWater = {
      runId: 1,
      runAttempt: 1,
      checkRunId: 1,
      artifactId: 1,
      artifactName:
        `veroxa-release-checkpoint-v1-${String(materializedSeed.releaseId)}-` +
        `${fixtureHead}-1-1`,
      artifactDigest: `sha256:${"a".repeat(64)}`,
      headSha: fixtureHead,
      contractSha256: "b".repeat(64),
      eventCount: 1,
      finalCommentId: 1,
      finalEventSha256: "c".repeat(64),
    };
    const validV1Contract = structuredClone(materializedSeed);
    validV1Contract.schemaVersion = 1;
    delete validV1Contract.initialization;
    const v1Controller = isObject(validV1Contract.controllerAuthority)
      ? validV1Contract.controllerAuthority
      : {};
    v1Controller.bootstrapOwnerEventsAllowedThroughMerge = true;
    validV1Contract.controllerAuthority = v1Controller;
    const validV1Authority = isObject(validV1Contract.mutableStateAuthority)
      ? validV1Contract.mutableStateAuthority
      : {};
    validV1Authority.durableCheckpointHighWater = legacyHighWater;
    validV1Contract.mutableStateAuthority = validV1Authority;
    if (!validate(validV1Contract)) {
      failures.push(
        `canonical JSON Schema rejects a complete v1 fixture: ${ajv.errorsText(validate.errors, { separator: "; " })}`,
      );
    }
    try {
      parseReleaseContract(validV1Contract);
    } catch (error) {
      failures.push(
        `runtime parser rejects a complete v1 fixture: ${String(error)}`,
      );
    }
    const v1WithInitialization = structuredClone(validV1Contract);
    v1WithInitialization.initialization = {
      schemaVersion: 1,
      recordKind: "veroxa_release_initialization",
      state: "seed_pending",
    };
    if (validate(v1WithInitialization)) {
      failures.push(
        "canonical JSON Schema accepts a v1 contract with a v2 initialization record.",
      );
    }
    try {
      parseReleaseContract(v1WithInitialization);
      failures.push(
        "runtime parser accepts a v1 contract with a v2 initialization record.",
      );
    } catch {
      // Expected.
    }
    const v1SplitHighWater = structuredClone(validV1Contract);
    const v1SplitAuthority = isObject(v1SplitHighWater.mutableStateAuthority)
      ? v1SplitHighWater.mutableStateAuthority
      : {};
    const v1SplitPin: Record<string, unknown> =
      structuredClone(legacyHighWater);
    const legacyHead = legacyHighWater.headSha;
    delete v1SplitPin.headSha;
    v1SplitPin.workflowHeadSha = legacyHead;
    v1SplitPin.releaseCandidateHeadSha = legacyHead;
    v1SplitAuthority.durableCheckpointHighWater = v1SplitPin;
    v1SplitHighWater.mutableStateAuthority = v1SplitAuthority;
    if (validate(v1SplitHighWater)) {
      failures.push(
        "canonical JSON Schema accepts split checkpoint heads on a v1 contract.",
      );
    }
    try {
      parseReleaseContract(v1SplitHighWater);
      failures.push("runtime parser accepts split checkpoint heads on v1.");
    } catch {
      // Expected.
    }
    const initializedV2Split = structuredClone(materializedSeed);
    const initializedV2Initialization = isObject(
      initializedV2Split.initialization,
    )
      ? initializedV2Split.initialization
      : {};
    initializedV2Initialization.state = "initialized";
    initializedV2Split.initialization = initializedV2Initialization;
    const initializedV2Authority = isObject(
      initializedV2Split.mutableStateAuthority,
    )
      ? initializedV2Split.mutableStateAuthority
      : {};
    initializedV2Authority.durableCheckpointHighWater = v1SplitPin;
    initializedV2Split.mutableStateAuthority = initializedV2Authority;
    if (!validate(initializedV2Split)) {
      failures.push(
        `canonical JSON Schema rejects split checkpoint heads on initialized v2: ${ajv.errorsText(validate.errors, { separator: "; " })}`,
      );
    }
    try {
      parseReleaseContract(initializedV2Split);
    } catch (error) {
      failures.push(
        `runtime parser rejects split checkpoint heads on initialized v2: ${String(error)}`,
      );
    }
    const initializedV2Legacy = structuredClone(initializedV2Split);
    const initializedV2LegacyAuthority = isObject(
      initializedV2Legacy.mutableStateAuthority,
    )
      ? initializedV2Legacy.mutableStateAuthority
      : {};
    initializedV2LegacyAuthority.durableCheckpointHighWater = legacyHighWater;
    initializedV2Legacy.mutableStateAuthority = initializedV2LegacyAuthority;
    if (validate(initializedV2Legacy)) {
      failures.push(
        "canonical JSON Schema accepts a legacy single-head pin on initialized v2.",
      );
    }
    try {
      parseReleaseContract(initializedV2Legacy);
      failures.push("runtime parser accepts a legacy single-head pin on v2.");
    } catch {
      // Expected.
    }
  }
} catch (error) {
  failures.push(
    `Release contract JSON Schema could not be compiled: ${error instanceof Error ? error.message : String(error)}`,
  );
}
for (const [name, mutate] of [
  [
    "missing mutable authority digest",
    (schema: Record<string, unknown>) => {
      const properties = isObject(schema.properties) ? schema.properties : {};
      const mutable = isObject(properties.mutableStateAuthority)
        ? properties.mutableStateAuthority
        : {};
      const mutableProperties = isObject(mutable.properties)
        ? mutable.properties
        : {};
      delete mutableProperties.issueBodySha256;
    },
  ],
  [
    "missing durable high-water control",
    (schema: Record<string, unknown>) => {
      const properties = isObject(schema.properties) ? schema.properties : {};
      const mutable = isObject(properties.mutableStateAuthority)
        ? properties.mutableStateAuthority
        : {};
      const mutableProperties = isObject(mutable.properties)
        ? mutable.properties
        : {};
      delete mutableProperties.durableCheckpointHighWater;
    },
  ],
  [
    "missing controller authority",
    (schema: Record<string, unknown>) => {
      const properties = isObject(schema.properties) ? schema.properties : {};
      delete properties.controllerAuthority;
    },
  ],
] as const) {
  const fixture = structuredClone(releaseContractSchema);
  if (isObject(fixture)) mutate(fixture);
  must(
    releaseContractSchemaParityFailures(fixture).length > 0,
    `Schema parity accepted ${name}.`,
  );
}

let contract: ReturnType<typeof parseReleaseContract> | null = null;
try {
  contract = parseReleaseContract(releaseContractValue);
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error));
}

const state = readJson("artifacts/veroxa/docs/CURRENT_STATE.json");
if (!isObject(state)) {
  failures.push("CURRENT_STATE.json must be an object.");
} else {
  must(
    state.schemaVersion === 3,
    "CURRENT_STATE.json must use compact schemaVersion 3.",
  );
  must(
    state.recordKind === "veroxa_current_state",
    "CURRENT_STATE.json recordKind drifted.",
  );
  must(
    state.snapshotOnly === true,
    "CURRENT_STATE.json must declare that it is snapshot-only.",
  );
  const authority = isObject(state.authority) ? state.authority : {};
  const releaseReference = isObject(state.releaseReference)
    ? state.releaseReference
    : {};
  must(
    authority.connectedReadbackOutranksSnapshot === true,
    "CURRENT_STATE.json must keep connected readback above repository snapshots.",
  );
  if (contract) {
    must(
      releaseReference.releaseId === contract.releaseId,
      "CURRENT_STATE releaseId must match CURRENT_RELEASE.",
    );
    must(
      authority.mutableReleaseLedger === contract.mutableStateAuthority.url,
      "CURRENT_STATE ledger URL must match CURRENT_RELEASE.",
    );
    must(
      releaseReference.ledger === contract.mutableStateAuthority.url,
      "CURRENT_STATE release pointer must match CURRENT_RELEASE.",
    );
  }
  must(
    releaseReference.mutableStateStoredHere === false,
    "CURRENT_STATE must explicitly reject mutable release state.",
  );
  must(
    !("activeRelease" in state),
    "CURRENT_STATE must not contain an activeRelease state copy.",
  );
  for (const forbidden of [
    "status",
    "currentGate",
    "nextGate",
    "blocker",
    "remainingWork",
  ]) {
    must(
      !(forbidden in state),
      `CURRENT_STATE must not duplicate mutable ${forbidden} state.`,
    );
    must(
      !(forbidden in releaseReference),
      `CURRENT_STATE releaseReference must not duplicate mutable ${forbidden} state.`,
    );
  }

  const production = isObject(state.production) ? state.production : {};
  const supabase = isObject(production.supabase) ? production.supabase : {};
  const sites = isObject(production.sites) ? production.sites : {};
  const momo = isObject(state.momo) ? state.momo : {};
  const locks = isObject(state.runtimeLocks) ? state.runtimeLocks : {};
  must(
    supabase.checklistRetirementApplied === true,
    "Production snapshot must record applied checklist retirement.",
  );
  must(
    supabase.readinessActorGuardPresent === true,
    "Readiness actor guard must remain present.",
  );
  must(
    supabase.legacyReadinessDimensionPresent === false,
    "Retired readiness dimension must stay absent.",
  );
  must(
    supabase.activeChecklistRows === 0,
    "Active checklist rows must remain zero.",
  );
  must(
    supabase.activeChecklistConfirmations === 0,
    "Active checklist confirmations must remain zero.",
  );
  must(
    sites.liveUrl === "https://veroxasystems.com",
    "Sites live URL drifted.",
  );
  must(
    momo.ownerEvidenceClass === "real_owner",
    "Momo owner evidence class drifted.",
  );
  must(
    momo.ownerConfirmedTruthFieldCount === momo.currentTruthFieldCount,
    "Momo truth is not fully owner-confirmed.",
  );
  must(
    momo.teamCanConfirmOwnerTruth === false,
    "Team must not confirm owner truth.",
  );
  must(
    momo.mediaUploadDependsOnConnectedPlatforms === false,
    "Connected platforms must not gate media upload.",
  );
  for (const lock of [
    "providerWrites",
    "reviewReplies",
    "websiteWrites",
    "externalScheduling",
    "externalPublishing",
  ]) {
    must(
      locks[lock] === false,
      `CURRENT_STATE runtime lock ${lock} must remain false.`,
    );
  }
}

if (contract) {
  const siteControl = readJson("artifacts/veroxa-sites/release-control.json");
  if (!isObject(siteControl)) {
    failures.push("Sites release-control.json must be an object.");
  } else {
    must(
      siteControl.schemaVersion === 1,
      "Sites release-control schemaVersion drifted.",
    );
    must(
      siteControl.releaseId === contract.releaseId,
      "Sites releaseId must match CURRENT_RELEASE.",
    );
    must(
      siteControl.mutableStateAuthority === contract.mutableStateAuthority.url,
      "Sites ledger URL must match CURRENT_RELEASE.",
    );
    must(
      siteControl.runtimeAuthority === false,
      "Sites provenance must not claim runtime authority.",
    );
    must(
      siteControl.externalActionsAuthorized === false,
      "Sites provenance must not authorize external actions.",
    );
  }

  const requiredReferences = [
    "AGENTS.md",
    "artifacts/veroxa/docs/ACTIVE_DOCS_INDEX.md",
    "artifacts/veroxa/docs/CURRENT_MILESTONE.md",
  ];
  for (const path of requiredReferences) {
    const source = read(path);
    must(
      source.includes(`#${contract.mutableStateAuthority.issueNumber}`) ||
        source.includes(contract.mutableStateAuthority.url),
      `${path} must point to the active mutable release ledger.`,
    );
  }
}

const sizeBudgets: Record<string, number> = {
  "AGENTS.md": 220,
  "artifacts/veroxa/docs/ACTIVE_DOCS_INDEX.md": 100,
  "artifacts/veroxa/docs/CURRENT_STATE.json": 180,
  "artifacts/veroxa/docs/CURRENT_MILESTONE.md": 120,
  "artifacts/veroxa/docs/CURRENT_BUILD_STATUS.md": 40,
  "artifacts/veroxa/docs/VEROXA_CURRENT_MILESTONE.md": 30,
  "artifacts/veroxa/docs/README_CURRENT_STATE.md": 40,
};
for (const [path, maxLines] of Object.entries(sizeBudgets)) {
  const lineCount = read(path).split(/\r?\n/).length;
  must(
    lineCount <= maxLines,
    `${path} exceeds its ${maxLines}-line current-authority budget.`,
  );
}

const template = read(".github/ISSUE_TEMPLATE/veroxa-release.md");
for (const gate of releaseStages) {
  must(
    template.includes(gate),
    `Release issue template is missing gate ${gate}.`,
  );
}
for (const status of ["WORKING", "BLOCKED", "LIVE_VERIFIED", "CLOSED"]) {
  must(
    template.includes(status),
    `Release issue template is missing status ${status}.`,
  );
}
for (const marker of [
  releaseLedgerMarker,
  "veroxa-release-transition:v1",
  "previousEventSha256",
  "genesisCommentId",
]) {
  must(
    template.includes(marker),
    `Release issue template is missing ledger protocol marker ${marker}.`,
  );
}
for (const [needle, message] of [
  [
    "`reviewed -> built` material-fix reset: `candidate_head`,",
    "Release template must document reviewed reset evidence.",
  ],
  [
    "`fix_validation`, `review_reset`, and a replacement candidate head",
    "Release template must require review_reset and a replacement head.",
  ],
  [
    "`live_verified` same-gate recovery: `live_readback`,",
    "Release template must document live recovery evidence.",
  ],
  [
    "`role_lock_verification`",
    "Release template must require role/lock evidence for live recovery.",
  ],
  [
    "`reviewed` same-gate recovery: `independent_review`, `hosted_workflows`",
    "Release template must require typed reviewed-gate recovery evidence.",
  ],
  [
    "`database_applied` same-gate recovery: `supabase_readback`",
    "Release template must require typed database recovery evidence.",
  ],
  [
    "`site_deployed` same-gate recovery: `sites_deployment`",
    "Release template must require typed Sites recovery evidence.",
  ],
  [
    "No `BLOCKED` gate may advance directly",
    "Release template must document sticky BLOCKED semantics.",
  ],
] as const) {
  must(template.includes(needle), message);
}

const rootPackage = JSON.parse(read("package.json")) as {
  scripts?: Record<string, string>;
};
const preverify = rootPackage.scripts?.["preverify:veroxa"] ?? "";
const verify = rootPackage.scripts?.["verify:veroxa"] ?? "";
must(
  preverify.includes("check-current-release"),
  "preverify:veroxa must run check-current-release.",
);
must(
  preverify.includes("check-release-workflow-policy"),
  "preverify:veroxa must run workflow policy.",
);
must(
  preverify.includes("check-web-target-lock") &&
    verify.includes("check-web-target-lock"),
  "active verification must retain the date-independent web-target lock.",
);
for (const retiredGate of [
  "check-deployment-manifest",
  "check-rr-release-checkpoint",
  "check-chatgpt-sites-migration-source-truth",
  "check-sites-only-deployment",
  "check-supabase-migration-ledger",
  "check-post-pr120-source-truth-operating-lock",
]) {
  must(
    !preverify.includes(retiredGate) && !verify.includes(retiredGate),
    `${retiredGate} must not remain an active gate.`,
  );
}

try {
  validateReleaseTransition("planned", "built", "WORKING");
  validateReleaseTransition("built", "built", "BLOCKED");
  validateReleaseTransition("site_deployed", "live_verified", "LIVE_VERIFIED");
  validateReleaseTransition("live_verified", "live_verified", "BLOCKED");
  validateReleaseTransition("live_verified", "live_verified", "LIVE_VERIFIED");
  validateReleaseTransition("reviewed", "built", "WORKING");
  validateReleaseTransition("live_verified", "closed", "CLOSED");
} catch (error) {
  failures.push(`Valid release transition rejected: ${String(error)}`);
}
for (const invalid of [
  ["planned", "reviewed", "WORKING"],
  ["reviewed", "built", "BLOCKED"],
  ["merged", "database_applied", "CLOSED"],
  ["site_deployed", "live_verified", "WORKING"],
  ["built", "reviewed", "BLOCKED"],
  ["closed", "closed", "BLOCKED"],
  ["unknown", "planned", "WORKING"],
  ["planned", "unknown", "WORKING"],
  ["planned", "planned", "UNKNOWN"],
  ["", "planned", "WORKING"],
  ["planned", "", "WORKING"],
  ["planned", "planned", ""],
] as const) {
  let rejected = false;
  try {
    validateReleaseTransition(invalid[0], invalid[1], invalid[2]);
  } catch {
    rejected = true;
  }
  must(
    rejected,
    `Invalid release transition was accepted: ${invalid.join(" -> ")}.`,
  );
}

if (contract) {
  const owner = contract.mutableStateAuthority.repository.split("/")[0] ?? "";
  const candidate = "a".repeat(40);
  const evidence = (
    kind: string,
    description: string,
    url = contract.mutableStateAuthority.url,
  ): ReleaseEvidence => ({
    kind,
    url,
    description,
    digest: null,
  });
  const genesis: ReleaseTransitionEvent = {
    schemaVersion: 1,
    recordKind: "veroxa_release_transition",
    releaseId: contract.releaseId,
    sequence: 0,
    from: null,
    to: "planned",
    status: "WORKING",
    candidateHead: null,
    occurredAt: "2026-08-26T00:00:00Z",
    previousEventSha256: null,
    evidence: [
      evidence("release_contract", "Immutable release contract fixture."),
      evidence("connected_baseline", "Connected production baseline fixture."),
    ],
    blocker: null,
  };
  const built: ReleaseTransitionEvent = {
    schemaVersion: 1,
    recordKind: "veroxa_release_transition",
    releaseId: contract.releaseId,
    sequence: 1,
    from: "planned",
    to: "built",
    status: "WORKING",
    candidateHead: candidate,
    occurredAt: "2026-08-26T00:01:00Z",
    previousEventSha256: releaseEventSha256(genesis),
    evidence: [
      evidence("candidate_head", "Exact candidate head fixture."),
      evidence("build_validation", "Build validation fixture passed."),
    ],
    blocker: null,
  };
  const reviewed: ReleaseTransitionEvent = {
    schemaVersion: 1,
    recordKind: "veroxa_release_transition",
    releaseId: contract.releaseId,
    sequence: 2,
    from: "built",
    to: "reviewed",
    status: "WORKING",
    candidateHead: candidate,
    occurredAt: "2026-08-26T00:02:00Z",
    previousEventSha256: releaseEventSha256(built),
    evidence: [
      evidence("independent_review", "Independent exact-head review fixture."),
      evidence("hosted_workflows", "All hosted workflow fixtures passed."),
    ],
    blocker: null,
  };
  const issueBody = `<!-- ${releaseLedgerMarker} -->\nRelease ID: \`${contract.releaseId}\``;
  const legacyContract = structuredClone(contract);
  delete legacyContract.initialization;
  const testContract = {
    ...legacyContract,
    schemaVersion: 1 as const,
    controllerAuthority: {
      ...contract.controllerAuthority,
      bootstrapOwnerEventsAllowedThroughMerge: true,
      controllerRequiredAfterMerge: false,
    },
    mutableStateAuthority: {
      ...contract.mutableStateAuthority,
      genesisCommentId: 9000,
      genesisEventSha256: releaseEventSha256(genesis),
      issueBodySha256: createHash("sha256")
        .update(issueBody, "utf8")
        .digest("hex"),
      durablePrefixAnchor: {
        eventCount: 1,
        finalCommentId: 9000,
        finalEventSha256: releaseEventSha256(genesis),
        checkpointContinuityStartedAt: contract.createdAt,
      },
      durableCheckpointHighWater: {
        runId: 1,
        runAttempt: 1,
        checkRunId: 1,
        artifactId: 1,
        artifactName:
          `veroxa-release-checkpoint-v1-${contract.releaseId}-` +
          `${candidate}-1-1`,
        artifactDigest: `sha256:${"a".repeat(64)}`,
        headSha: candidate,
        contractSha256: "b".repeat(64),
        eventCount: 1,
        finalCommentId: 9000,
        finalEventSha256: releaseEventSha256(genesis),
      },
    },
  };
  const issue: GithubIssueSnapshot = {
    number: testContract.mutableStateAuthority.issueNumber,
    url: testContract.mutableStateAuthority.url,
    state: "open",
    locked: true,
    body: issueBody,
    authorLogin: owner,
    authorId: testContract.controllerAuthority.dispatcherId,
    authorType: "User",
  };
  const rawComment = (
    event: ReleaseTransitionEvent,
    id: number,
    timestamp: string,
  ): GithubIssueCommentSnapshot => ({
    id,
    body: `<!-- veroxa-release-transition:v1\n${JSON.stringify(event, null, 2)}\n-->`,
    createdAt: timestamp,
    updatedAt: timestamp,
    authorLogin: owner,
  });
  const validComments = [
    rawComment(genesis, 9000, genesis.occurredAt),
    rawComment(built, 9001, built.occurredAt),
    rawComment(reviewed, 9002, reviewed.occurredAt),
  ];
  const anchoredTestContract = structuredClone(testContract);
  anchoredTestContract.mutableStateAuthority.durablePrefixAnchor = {
    eventCount: 2,
    finalCommentId: 9001,
    finalEventSha256: releaseEventSha256(built),
    checkpointContinuityStartedAt: contract.createdAt,
  };
  anchoredTestContract.mutableStateAuthority.durableCheckpointHighWater = {
    ...anchoredTestContract.mutableStateAuthority.durableCheckpointHighWater!,
    eventCount: 2,
    finalCommentId: 9001,
    finalEventSha256: releaseEventSha256(built),
  };
  let strictHistoricalPrefixRejected = false;
  try {
    validateReleaseLedger(
      anchoredTestContract,
      issue,
      validComments.slice(0, 1),
    );
  } catch {
    strictHistoricalPrefixRejected = true;
  }
  must(
    strictHistoricalPrefixRejected,
    "Strict ledger validation accepted a prefix before its durable anchor.",
  );
  try {
    const historicalPrefix = validateHistoricalReleaseLedgerPrefix(
      anchoredTestContract,
      issue,
      validComments.slice(0, 1),
    );
    must(
      historicalPrefix.eventCount === 1 &&
        historicalPrefix.lastEventSha256 === releaseEventSha256(genesis),
      "Historical ledger-prefix validation derived the wrong predecessor tail.",
    );
  } catch (error) {
    failures.push(
      `Historical prefix before a durable anchor was rejected: ${String(error)}`,
    );
  }
  const wrongAnchoredTestContract = structuredClone(anchoredTestContract);
  wrongAnchoredTestContract.mutableStateAuthority.durablePrefixAnchor = {
    ...wrongAnchoredTestContract.mutableStateAuthority.durablePrefixAnchor,
    finalCommentId: 9999,
  };
  let reachedWrongAnchorRejected = false;
  try {
    validateHistoricalReleaseLedgerPrefix(
      wrongAnchoredTestContract,
      issue,
      validComments.slice(0, 2),
    );
  } catch {
    reachedWrongAnchorRejected = true;
  }
  must(
    reachedWrongAnchorRejected,
    "Historical ledger-prefix validation bypassed an anchor it had reached.",
  );
  try {
    const reachedAnchor = validateHistoricalReleaseLedgerPrefix(
      anchoredTestContract,
      issue,
      validComments.slice(0, 2),
    );
    must(
      reachedAnchor.eventCount === 2 &&
        reachedAnchor.lastEventSha256 === releaseEventSha256(built),
      "Historical ledger-prefix validation derived the wrong reached anchor.",
    );
  } catch (error) {
    failures.push(
      `Historical prefix rejected its exact reached anchor: ${String(error)}`,
    );
  }
  const wrongHashAnchoredTestContract = structuredClone(anchoredTestContract);
  wrongHashAnchoredTestContract.mutableStateAuthority.durablePrefixAnchor = {
    ...wrongHashAnchoredTestContract.mutableStateAuthority.durablePrefixAnchor,
    finalEventSha256: "f".repeat(64),
  };
  let reachedWrongAnchorHashRejected = false;
  try {
    validateHistoricalReleaseLedgerPrefix(
      wrongHashAnchoredTestContract,
      issue,
      validComments.slice(0, 2),
    );
  } catch {
    reachedWrongAnchorHashRejected = true;
  }
  must(
    reachedWrongAnchorHashRejected,
    "Historical ledger-prefix validation bypassed a reached anchor hash mismatch.",
  );
  const tamperedHistoricalComments = [
    {
      ...validComments[0]!,
      body: validComments[0]!.body.replace(
        '"status": "WORKING"',
        '"status": "BLOCKED"',
      ),
    },
  ];
  let tamperedHistoricalPrefixRejected = false;
  try {
    validateHistoricalReleaseLedgerPrefix(
      anchoredTestContract,
      issue,
      tamperedHistoricalComments,
    );
  } catch {
    tamperedHistoricalPrefixRejected = true;
  }
  must(
    tamperedHistoricalPrefixRejected,
    "Historical ledger-prefix validation accepted a tampered event.",
  );
  let validTail: ReturnType<typeof createReleaseLedgerTailCommitment> | null =
    null;
  try {
    const state = validateReleaseLedger(
      testContract,
      issue,
      validComments,
      candidate,
    );
    must(
      state.currentGate === "reviewed" && state.candidateHead === candidate,
      "Valid structured release ledger derived the wrong state.",
    );
    validTail = createReleaseLedgerTailCommitment(testContract, state);
  } catch (error) {
    failures.push(`Valid structured release ledger rejected: ${String(error)}`);
  }
  const expectLedgerReject = (
    name: string,
    comments: GithubIssueCommentSnapshot[],
    expectedHead = candidate,
    expectedTail: ReturnType<
      typeof createReleaseLedgerTailCommitment
    > | null = null,
    issueSnapshot = issue,
  ): void => {
    let rejected = false;
    try {
      validateReleaseLedger(
        testContract,
        issueSnapshot,
        comments,
        expectedHead,
        expectedTail,
      );
    } catch {
      rejected = true;
    }
    must(rejected, `Ledger fixture ${name} was accepted.`);
  };

  const skipped: ReleaseTransitionEvent = {
    ...reviewed,
    sequence: 1,
    from: "planned",
    previousEventSha256: releaseEventSha256(genesis),
    occurredAt: "2026-08-26T00:01:00Z",
  };
  expectLedgerReject("skipped gate", [
    validComments[0]!,
    rawComment(skipped, 9001, skipped.occurredAt),
  ]);

  const backward: ReleaseTransitionEvent = {
    ...built,
    sequence: 3,
    from: "reviewed",
    previousEventSha256: releaseEventSha256(reviewed),
    occurredAt: "2026-08-26T00:03:00Z",
  };
  expectLedgerReject("backward gate", [
    ...validComments,
    rawComment(backward, 9003, backward.occurredAt),
  ]);

  const malformed = { ...validComments[1]! };
  malformed.body = malformed.body.replace(
    '"status": "WORKING"',
    '"status": "UNKNOWN"',
  );
  expectLedgerReject("malformed runtime value", [validComments[0]!, malformed]);

  const evidenceFree: ReleaseTransitionEvent = { ...built, evidence: [] };
  expectLedgerReject("evidence-free gate", [
    validComments[0]!,
    rawComment(evidenceFree, 9001, evidenceFree.occurredAt),
  ]);
  expectLedgerReject("wrong candidate head", validComments, "b".repeat(40));

  if (validTail) {
    expectLedgerReject(
      "deleted final event against tail commitment",
      validComments.slice(0, -1),
      candidate,
      validTail,
    );
    try {
      validateReleaseLedger(
        testContract,
        issue,
        validComments,
        candidate,
        null,
        validTail,
      );
    } catch (error) {
      failures.push(
        `Valid durable ledger prefix was rejected: ${String(error)}`,
      );
    }
    let deletedPrefixRejected = false;
    try {
      validateReleaseLedger(
        testContract,
        issue,
        validComments.slice(0, -1),
        candidate,
        null,
        validTail,
      );
    } catch {
      deletedPrefixRejected = true;
    }
    must(
      deletedPrefixRejected,
      "Ledger accepted deletion of a required prior checkpoint prefix.",
    );
  }

  expectLedgerReject("unlocked issue", validComments, candidate, null, {
    ...issue,
    locked: false,
  });
  const outsiderProse: GithubIssueCommentSnapshot = {
    id: 8998,
    body: "outsider mention: veroxa-release-transition:v1",
    createdAt: "2026-08-25T23:58:00Z",
    updatedAt: "2026-08-25T23:58:00Z",
    authorLogin: "untrusted-user",
  };
  const outsiderEvent = {
    ...rawComment(reviewed, 9003, "2026-08-26T00:03:00Z"),
    authorLogin: "untrusted-user",
  };
  try {
    const state = validateReleaseLedger(
      testContract,
      issue,
      [...validComments, outsiderProse, outsiderEvent],
      candidate,
      validTail,
    );
    must(
      state.ignoredUntrustedMarkerComments === 2,
      "Ledger did not report both ignored outsider marker comments.",
    );
  } catch (error) {
    failures.push(
      `Outsider marker comments caused denial of service: ${String(error)}`,
    );
  }

  const rewritten = { ...validComments[1]!, updatedAt: "2026-08-26T00:01:01Z" };
  expectLedgerReject("rewritten event", [validComments[0]!, rewritten]);

  const forked = rawComment(built, 9002, "2026-08-26T00:02:00Z");
  expectLedgerReject("forked sequence", [
    validComments[0]!,
    validComments[1]!,
    forked,
  ]);

  const blockedWithoutDetails: ReleaseTransitionEvent = {
    ...built,
    sequence: 2,
    from: "built",
    to: "built",
    status: "BLOCKED",
    occurredAt: "2026-08-26T00:02:00Z",
    previousEventSha256: releaseEventSha256(built),
    evidence: [
      evidence("failure_record", "Failure evidence without blocker fixture."),
    ],
    blocker: null,
  };
  expectLedgerReject("blocked event without blocker", [
    validComments[0]!,
    validComments[1]!,
    rawComment(blockedWithoutDetails, 9002, blockedWithoutDetails.occurredAt),
  ]);

  const builtBlocked: ReleaseTransitionEvent = {
    ...blockedWithoutDetails,
    evidence: [evidence("failure_record", "Recorded build failure fixture.")],
    blocker: {
      summary: "Build fixture has a review defect.",
      nextSafeAction: "Repair the fixture and bind the replacement evidence.",
    },
  };
  const replacementHead = "d".repeat(40);
  const pinnedCandidateReplacementBlocker: ReleaseTransitionEvent = {
    ...builtBlocked,
    evidence: [
      {
        kind: "failure_record",
        url:
          `https://github.com/${testContract.mutableStateAuthority.repository}/commit/` +
          replacementHead,
        description: "Exact replacement candidate fixture.",
        digest: null,
      },
    ],
  };
  const builtPrefixState = {
    currentGate: "built" as const,
    candidateHead: candidate,
  };
  must(
    releaseEventCandidateMatchesExpectedHead(
      testContract.mutableStateAuthority.repository,
      replacementHead,
      pinnedCandidateReplacementBlocker,
      builtPrefixState,
    ),
    "Pinned-candidate replacement blocker did not bind its exact intended head.",
  );
  must(
    !releaseEventCandidateMatchesExpectedHead(
      testContract.mutableStateAuthority.repository,
      replacementHead,
      {
        ...pinnedCandidateReplacementBlocker,
        evidence: [
          evidence(
            "failure_record",
            "Unbound replacement candidate fixture.",
          ),
        ],
      },
      builtPrefixState,
    ),
    "Pinned-candidate replacement blocker accepted unbound failure evidence.",
  );
  must(
    !releaseEventCandidateMatchesExpectedHead(
      testContract.mutableStateAuthority.repository,
      replacementHead,
      {
        ...pinnedCandidateReplacementBlocker,
        status: "WORKING",
        blocker: null,
      },
      builtPrefixState,
    ),
    "Working recovery retained the old candidate instead of the intended head.",
  );
  must(
    !releaseEventCandidateMatchesExpectedHead(
      testContract.mutableStateAuthority.repository,
      replacementHead,
      {
        ...pinnedCandidateReplacementBlocker,
        evidence: [
          ...pinnedCandidateReplacementBlocker.evidence,
          ...pinnedCandidateReplacementBlocker.evidence,
        ],
      },
      builtPrefixState,
    ),
    "Pinned-candidate replacement blocker accepted duplicate failure records.",
  );
  must(
    releaseEventCandidateMatchesExpectedHead(
      testContract.mutableStateAuthority.repository,
      candidate,
      built,
      { currentGate: "planned", candidateHead: null },
    ),
    "Normal release event did not bind its exact intended candidate.",
  );
  const directReviewAfterBlocked: ReleaseTransitionEvent = {
    ...reviewed,
    sequence: 3,
    from: "built",
    to: "reviewed",
    occurredAt: "2026-08-26T00:03:00Z",
    previousEventSha256: releaseEventSha256(builtBlocked),
  };
  expectLedgerReject("direct blocked build advance", [
    validComments[0]!,
    validComments[1]!,
    rawComment(builtBlocked, 9002, builtBlocked.occurredAt),
    rawComment(
      directReviewAfterBlocked,
      9003,
      directReviewAfterBlocked.occurredAt,
    ),
  ]);
  const builtRecovered: ReleaseTransitionEvent = {
    ...built,
    sequence: 3,
    from: "built",
    to: "built",
    status: "WORKING",
    occurredAt: "2026-08-26T00:03:00Z",
    previousEventSha256: releaseEventSha256(builtBlocked),
    evidence: [
      evidence("candidate_head", "Recovered candidate head fixture."),
      evidence("fix_validation", "Recovered build validation fixture."),
    ],
    blocker: null,
  };
  const failureRecoveryComments = [
    validComments[0]!,
    validComments[1]!,
    rawComment(builtBlocked, 9002, builtBlocked.occurredAt),
    rawComment(builtRecovered, 9003, builtRecovered.occurredAt),
  ];
  const blockerCorrection: ReleaseTransitionEvent = {
    ...builtBlocked,
    sequence: 3,
    occurredAt: "2026-08-26T00:03:00Z",
    previousEventSha256: releaseEventSha256(builtBlocked),
    blocker: {
      summary: "Corrected build blocker fixture remains unresolved.",
      nextSafeAction: "Apply the tested repair before advancing the gate.",
    },
  };
  const correctionRecovery: ReleaseTransitionEvent = {
    ...builtRecovered,
    sequence: 4,
    occurredAt: "2026-08-26T00:04:00Z",
    previousEventSha256: releaseEventSha256(blockerCorrection),
  };
  try {
    validateReleaseLedger(
      testContract,
      issue,
      [
        validComments[0]!,
        validComments[1]!,
        rawComment(builtBlocked, 9002, builtBlocked.occurredAt),
        rawComment(blockerCorrection, 9003, blockerCorrection.occurredAt),
        rawComment(correctionRecovery, 9004, correctionRecovery.occurredAt),
      ],
      candidate,
    );
  } catch (error) {
    failures.push(
      `Blocker correction/recovery fixture failed: ${String(error)}`,
    );
  }
  try {
    const recovered = validateReleaseLedger(
      testContract,
      issue,
      failureRecoveryComments,
      candidate,
    );
    const recoveryTail = createReleaseLedgerTailCommitment(
      testContract,
      recovered,
    );
    expectLedgerReject(
      "deleted failure and recovery suffix against tail commitment",
      failureRecoveryComments.slice(0, 2),
      candidate,
      recoveryTail,
    );
  } catch (error) {
    failures.push(`Failure/recovery tail fixture failed: ${String(error)}`);
  }

  const reviewBlocked: ReleaseTransitionEvent = {
    ...reviewed,
    sequence: 3,
    from: "reviewed",
    to: "reviewed",
    status: "BLOCKED",
    occurredAt: "2026-08-26T00:03:00Z",
    previousEventSha256: releaseEventSha256(reviewed),
    evidence: [
      evidence("failure_record", "Post-review material defect fixture."),
    ],
    blocker: {
      summary: "Reviewed candidate requires a material fix.",
      nextSafeAction:
        "Reset to built with a replacement candidate and review it again.",
    },
  };
  const directMergeAfterReviewBlock: ReleaseTransitionEvent = {
    ...reviewed,
    sequence: 4,
    from: "reviewed",
    to: "merged",
    occurredAt: "2026-08-26T00:04:00Z",
    previousEventSha256: releaseEventSha256(reviewBlocked),
    evidence: [
      evidence(
        "merge_commit",
        "Improper direct merge after blocker fixture.",
        `https://github.com/${contract.mutableStateAuthority.repository}/commit/${"d".repeat(40)}`,
      ),
    ],
  };
  expectLedgerReject("direct reviewed blocker advance", [
    ...validComments,
    rawComment(reviewBlocked, 9003, reviewBlocked.occurredAt),
    rawComment(
      directMergeAfterReviewBlock,
      9004,
      directMergeAfterReviewBlock.occurredAt,
    ),
  ]);
  const replacementCandidate = "c".repeat(40);
  const untypedReviewRecovery: ReleaseTransitionEvent = {
    ...reviewed,
    sequence: 4,
    from: "reviewed",
    to: "reviewed",
    occurredAt: "2026-08-26T00:04:00Z",
    previousEventSha256: releaseEventSha256(reviewBlocked),
    evidence: [
      evidence("candidate_head", "Untyped reviewed recovery fixture."),
      evidence("fix_validation", "Untyped reviewed validation fixture."),
    ],
  };
  expectLedgerReject("untyped reviewed recovery", [
    ...validComments,
    rawComment(reviewBlocked, 9003, reviewBlocked.occurredAt),
    rawComment(untypedReviewRecovery, 9004, untypedReviewRecovery.occurredAt),
  ]);
  const reviewedRecovered: ReleaseTransitionEvent = {
    ...untypedReviewRecovery,
    evidence: [
      evidence("independent_review", "Fresh same-head review fixture passed."),
      evidence("hosted_workflows", "Fresh hosted workflow fixture passed."),
    ],
  };
  try {
    validateReleaseLedger(
      testContract,
      issue,
      [
        ...validComments,
        rawComment(reviewBlocked, 9003, reviewBlocked.occurredAt),
        rawComment(reviewedRecovered, 9004, reviewedRecovered.occurredAt),
      ],
      candidate,
    );
  } catch (error) {
    failures.push(`Typed reviewed recovery fixture failed: ${String(error)}`);
  }
  const reviewReset: ReleaseTransitionEvent = {
    ...built,
    sequence: 4,
    from: "reviewed",
    to: "built",
    status: "WORKING",
    candidateHead: replacementCandidate,
    occurredAt: "2026-08-26T00:04:00Z",
    previousEventSha256: releaseEventSha256(reviewBlocked),
    evidence: [
      evidence("candidate_head", "Replacement post-review candidate fixture."),
      evidence("fix_validation", "Material fix validation fixture passed."),
      evidence(
        "review_reset",
        "Prior review invalidated; fresh review required.",
      ),
    ],
    blocker: null,
  };
  const reviewResetComments = [
    ...validComments,
    rawComment(reviewBlocked, 9003, reviewBlocked.occurredAt),
    rawComment(reviewReset, 9004, reviewReset.occurredAt),
  ];
  try {
    const resetState = validateReleaseLedger(
      testContract,
      issue,
      reviewResetComments,
      replacementCandidate,
    );
    must(
      resetState.currentGate === "built" &&
        resetState.candidateHead === replacementCandidate,
      "Post-review material fix did not reset the release to built.",
    );
  } catch (error) {
    failures.push(`Post-review reset fixture failed: ${String(error)}`);
  }
  expectLedgerReject(
    "review reset without preceding blocker",
    [
      ...validComments,
      rawComment(
        {
          ...reviewReset,
          sequence: 3,
          occurredAt: "2026-08-26T00:03:00Z",
          previousEventSha256: releaseEventSha256(reviewed),
        },
        9003,
        "2026-08-26T00:03:00Z",
      ),
    ],
    replacementCandidate,
  );
  expectLedgerReject("review reset without replacement head", [
    ...validComments,
    rawComment(reviewBlocked, 9003, reviewBlocked.occurredAt),
    rawComment(
      { ...reviewReset, candidateHead: candidate },
      9004,
      reviewReset.occurredAt,
    ),
  ]);

  const merged: ReleaseTransitionEvent = {
    ...reviewed,
    sequence: 3,
    from: "reviewed",
    to: "merged",
    occurredAt: "2026-08-26T00:03:00Z",
    previousEventSha256: releaseEventSha256(reviewed),
    evidence: [
      evidence(
        "merge_commit",
        "Exact merge commit fixture.",
        `https://github.com/${contract.mutableStateAuthority.repository}/commit/${"d".repeat(40)}`,
      ),
    ],
  };
  const databaseApplied: ReleaseTransitionEvent = {
    ...merged,
    sequence: 4,
    from: "merged",
    to: "database_applied",
    occurredAt: "2026-08-26T00:04:00Z",
    previousEventSha256: releaseEventSha256(merged),
    evidence: [
      evidence("supabase_readback", "Production database readback fixture."),
    ],
  };
  const mergedBlocked: ReleaseTransitionEvent = {
    ...merged,
    sequence: 4,
    from: "merged",
    to: "merged",
    status: "BLOCKED",
    occurredAt: "2026-08-26T00:04:00Z",
    previousEventSha256: releaseEventSha256(merged),
    evidence: [evidence("failure_record", "Merge readback blocker fixture.")],
    blocker: {
      summary: "Merge readback evidence is temporarily unavailable.",
      nextSafeAction: "Re-read and bind the original exact merge commit.",
    },
  };
  const mergedRecovered: ReleaseTransitionEvent = {
    ...merged,
    sequence: 5,
    from: "merged",
    to: "merged",
    occurredAt: "2026-08-26T00:05:00Z",
    previousEventSha256: releaseEventSha256(mergedBlocked),
    evidence: merged.evidence,
  };
  try {
    validateReleaseLedger(
      testContract,
      issue,
      [
        ...validComments,
        rawComment(merged, 9003, merged.occurredAt),
        rawComment(mergedBlocked, 9004, mergedBlocked.occurredAt),
        rawComment(mergedRecovered, 9005, mergedRecovered.occurredAt),
      ],
      candidate,
    );
  } catch (error) {
    failures.push(`Typed merge recovery fixture failed: ${String(error)}`);
  }
  expectLedgerReject("changed merge evidence during recovery", [
    ...validComments,
    rawComment(merged, 9003, merged.occurredAt),
    rawComment(mergedBlocked, 9004, mergedBlocked.occurredAt),
    rawComment(
      {
        ...mergedRecovered,
        evidence: [
          evidence(
            "merge_commit",
            "Changed merge recovery fixture must be rejected.",
            `https://github.com/${contract.mutableStateAuthority.repository}/commit/${"e".repeat(40)}`,
          ),
        ],
      },
      9005,
      mergedRecovered.occurredAt,
    ),
  ]);
  const siteDeployed: ReleaseTransitionEvent = {
    ...databaseApplied,
    sequence: 5,
    from: "database_applied",
    to: "site_deployed",
    occurredAt: "2026-08-26T00:05:00Z",
    previousEventSha256: releaseEventSha256(databaseApplied),
    evidence: [evidence("sites_deployment", "Exact Sites deployment fixture.")],
  };
  const liveVerified: ReleaseTransitionEvent = {
    ...siteDeployed,
    sequence: 6,
    from: "site_deployed",
    to: "live_verified",
    status: "LIVE_VERIFIED",
    occurredAt: "2026-08-26T00:06:00Z",
    previousEventSha256: releaseEventSha256(siteDeployed),
    evidence: [
      evidence("live_readback", "Exact live readback fixture."),
      evidence(
        "role_lock_verification",
        "Role and runtime lock verification fixture.",
      ),
    ],
  };
  const closeoutBlocked: ReleaseTransitionEvent = {
    ...liveVerified,
    sequence: 7,
    from: "live_verified",
    to: "live_verified",
    status: "BLOCKED",
    occurredAt: "2026-08-26T00:07:00Z",
    previousEventSha256: releaseEventSha256(liveVerified),
    evidence: [
      evidence("failure_record", "Closeout readback failure fixture."),
    ],
    blocker: {
      summary: "Final closeout readback temporarily disagrees.",
      nextSafeAction: "Reconcile production and repeat the full live readback.",
    },
  };
  const directCloseAfterBlock: ReleaseTransitionEvent = {
    ...closeoutBlocked,
    sequence: 8,
    from: "live_verified",
    to: "closed",
    status: "CLOSED",
    occurredAt: "2026-08-26T00:08:00Z",
    previousEventSha256: releaseEventSha256(closeoutBlocked),
    evidence: [evidence("closeout_summary", "Improper direct close fixture.")],
    blocker: null,
  };
  expectLedgerReject(
    "direct live blocker close",
    [
      ...validComments,
      rawComment(merged, 9003, merged.occurredAt),
      rawComment(databaseApplied, 9004, databaseApplied.occurredAt),
      rawComment(siteDeployed, 9005, siteDeployed.occurredAt),
      rawComment(liveVerified, 9006, liveVerified.occurredAt),
      rawComment(closeoutBlocked, 9007, closeoutBlocked.occurredAt),
      rawComment(directCloseAfterBlock, 9008, directCloseAfterBlock.occurredAt),
    ],
    candidate,
    null,
    { ...issue, state: "closed" },
  );
  const closeoutRecovered: ReleaseTransitionEvent = {
    ...liveVerified,
    sequence: 8,
    from: "live_verified",
    to: "live_verified",
    occurredAt: "2026-08-26T00:08:00Z",
    previousEventSha256: releaseEventSha256(closeoutBlocked),
  };
  try {
    const closeoutState = validateReleaseLedger(
      testContract,
      issue,
      [
        ...validComments,
        rawComment(merged, 9003, merged.occurredAt),
        rawComment(databaseApplied, 9004, databaseApplied.occurredAt),
        rawComment(siteDeployed, 9005, siteDeployed.occurredAt),
        rawComment(liveVerified, 9006, liveVerified.occurredAt),
        rawComment(closeoutBlocked, 9007, closeoutBlocked.occurredAt),
        rawComment(closeoutRecovered, 9008, closeoutRecovered.occurredAt),
      ],
      candidate,
    );
    must(
      closeoutState.currentGate === "live_verified" &&
        closeoutState.status === "LIVE_VERIFIED",
      "Live closeout blocker/recovery did not restore LIVE_VERIFIED.",
    );
  } catch (error) {
    failures.push(`Live closeout recovery fixture failed: ${String(error)}`);
  }

  let duplicateIssueStateRejected = false;
  try {
    validateReleaseLedger(
      testContract,
      { ...issue, body: `${issue.body}\n- Status: WORKING` },
      validComments,
      candidate,
    );
  } catch {
    duplicateIssueStateRejected = true;
  }
  must(
    duplicateIssueStateRejected,
    "Ledger accepted a second mutable status copy in the issue body.",
  );
  expectLedgerReject(
    "issue body mutation preserving protocol markers",
    validComments,
    candidate,
    null,
    { ...issue, body: `${issue.body}\nHarmless-looking mutable context.` },
  );

  must(
    formatReleaseEventComment(genesis) === validComments[0]!.body,
    "Release event formatter drifted from the parser fixture.",
  );
}

try {
  const candidate = "1".repeat(40);
  const base = "2".repeat(40);
  const integration = "3".repeat(40);
  const trees = new Map<string, string>([
    ["HEAD", integration],
    ["HEAD^{tree}", "4".repeat(40)],
    [`${candidate}^{tree}`, "5".repeat(40)],
    [`${base}^{tree}`, "6".repeat(40)],
  ]);
  const identity = resolveAttestationGitIdentity(
    {
      revParse: (ref) => trees.get(ref) ?? "",
      commitParents: () => [base, candidate],
    },
    {
      eventName: "pull_request",
      event: {
        pull_request: { head: { sha: candidate }, base: { sha: base } },
      },
      ref: "refs/pull/223/merge",
      headRef: "fix/release-controller-v1-20260826",
      baseRef: "main",
    },
  );
  must(
    identity.candidateHead !== identity.checkoutCommit,
    "PR fixture collapsed candidate and checkout identities.",
  );
  must(
    identity.integrationParentsVerified,
    "PR fixture did not verify both synthetic merge parents.",
  );

  let badParentsRejected = false;
  try {
    resolveAttestationGitIdentity(
      {
        revParse: (ref) => trees.get(ref) ?? "",
        commitParents: () => [candidate, base],
      },
      {
        eventName: "pull_request",
        event: {
          pull_request: { head: { sha: candidate }, base: { sha: base } },
        },
        ref: "refs/pull/223/merge",
        headRef: "fix/release-controller-v1-20260826",
        baseRef: "main",
      },
    );
  } catch {
    badParentsRejected = true;
  }
  must(
    badParentsRejected,
    "Attestation accepted a synthetic merge with swapped parents.",
  );
  assertCleanAttestationCheckout("");
  let dirtyCheckoutRejected = false;
  try {
    assertCleanAttestationCheckout(
      " M artifacts/veroxa/docs/CURRENT_STATE.json",
    );
  } catch {
    dirtyCheckoutRejected = true;
  }
  must(
    dirtyCheckoutRejected,
    "Attestation generator accepted a dirty checkout fixture.",
  );
} catch (error) {
  failures.push(`Attestation identity fixture failed: ${String(error)}`);
}

if (contract) {
  const candidate = "1".repeat(40);
  const checkout = "3".repeat(40);
  const admission = {
    schemaVersion: 2,
    recordKind: "veroxa_release_checkpoint_admission",
    repository: contract.mutableStateAuthority.repository,
    workflowPath: ".github/workflows/ci.yml",
    workflowRef:
      `${contract.mutableStateAuthority.repository}/.github/workflows/ci.yml@` +
      `refs/pull/${contract.connectedSystems.github.pullRequestNumber}/merge`,
    runId: 123,
    runAttempt: 1,
    eventName: "pull_request",
    ref: `refs/pull/${contract.connectedSystems.github.pullRequestNumber}/merge`,
    workflowHead: candidate,
    releaseCandidateHead: candidate,
    baseCommit: "2".repeat(40),
    integrationCommit: null,
    pullRequestNumber: contract.connectedSystems.github.pullRequestNumber,
    requiredGate: "reviewed",
    admissionClass: "reviewed_candidate",
  };
  const ledgerTail = {
    schemaVersion: 1,
    recordKind: "veroxa_release_ledger_tail",
    releaseId: contract.releaseId,
    issueNumber: contract.mutableStateAuthority.issueNumber,
    eventCount: 9,
    finalCommentId: 5420089561,
    finalEventSha256: "a".repeat(64),
    candidateHead: candidate,
    mergeCommit: null,
    currentGate: "reviewed",
    status: "WORKING",
  };
  const migrationSource = {
    fileCount: 1,
    gitTree: "7".repeat(40),
    sha256: "c".repeat(64),
  };
  const checkpointFixture = {
    schemaVersion: 3,
    recordKind: "veroxa_release_checkpoint",
    generatedAt: "2026-08-26T00:10:00Z",
    release: {
      releaseId: contract.releaseId,
      ledger: contract.mutableStateAuthority.url,
      contractPath: "artifacts/veroxa/docs/release/CURRENT_RELEASE.json",
      contractSha256: "b".repeat(64),
      ledgerTail,
    },
    git: {
      releaseCandidateHead: candidate,
      candidateHead: candidate,
      candidateTree: "5".repeat(40),
      baseCommit: "2".repeat(40),
      baseTree: "6".repeat(40),
      checkoutCommit: checkout,
      checkoutTree: "4".repeat(40),
      integrationParentsVerified: true,
      ref: admission.ref,
      headRef: contract.connectedSystems.github.sourceBranch,
      baseRef: contract.connectedSystems.github.branch,
      eventName: admission.eventName,
      cleanCheckout: true,
    },
    admission,
    sources: {
      sites: {
        fileCount: 1,
        gitTree: "8".repeat(40),
        sha256: "d".repeat(64),
      },
      rootMigrations: migrationSource,
      sitesMigrations: migrationSource,
      supabaseMirrorsExact: true,
    },
    review: contract.review,
    authorityContract: contract.authorityContract,
    externalActionLocks: contract.externalActionLocks,
  };
  try {
    parseReleaseCheckpointAdmission(admission);
    const parsed = parseReleaseCheckpointEnvelope(checkpointFixture);
    must(
      parsed.admission.admissionClass === "reviewed_candidate" &&
        parsed.ledgerTail.currentGate === "reviewed",
      "Reviewed checkpoint fixture derived the wrong admission state.",
    );
  } catch (error) {
    failures.push(`Reviewed checkpoint fixture failed: ${String(error)}`);
  }
  const expectCheckpointReject = (name: string, fixture: unknown): void => {
    let rejected = false;
    try {
      parseReleaseCheckpointEnvelope(fixture);
    } catch {
      rejected = true;
    }
    must(rejected, `Checkpoint fixture ${name} was accepted.`);
  };
  expectCheckpointReject("extra top-level control", {
    ...checkpointFixture,
    permissions: "write",
  });
  expectCheckpointReject("blocked reviewed tail", {
    ...checkpointFixture,
    release: {
      ...checkpointFixture.release,
      ledgerTail: { ...ledgerTail, status: "BLOCKED" },
    },
  });
  expectCheckpointReject("collapsed PR checkout", {
    ...checkpointFixture,
    git: { ...checkpointFixture.git, checkoutCommit: candidate },
  });
  expectCheckpointReject("stale admitted PR base", {
    ...checkpointFixture,
    admission: { ...admission, baseCommit: "9".repeat(40) },
  });
  expectCheckpointReject("manual raw-head reviewed checkpoint", {
    ...checkpointFixture,
    admission: {
      ...admission,
      eventName: "workflow_dispatch",
      ref: "refs/heads/main",
      workflowRef:
        `${contract.mutableStateAuthority.repository}/.github/workflows/ci.yml@` +
        "refs/heads/main",
      baseCommit: null,
    },
    git: {
      ...checkpointFixture.git,
      baseCommit: null,
      baseTree: null,
      checkoutCommit: candidate,
      integrationParentsVerified: false,
      ref: "refs/heads/main",
      eventName: "workflow_dispatch",
    },
  });
  expectCheckpointReject("mismatched migration mirrors", {
    ...checkpointFixture,
    sources: {
      ...checkpointFixture.sources,
      sitesMigrations: { ...migrationSource, sha256: "e".repeat(64) },
    },
  });
  const historicalMerge = "9".repeat(40);
  const liveMainDescendant = "e".repeat(40);
  const postmergeTail = {
    ...ledgerTail,
    releaseId: "release-controller-v1-20260826",
    issueNumber: 222,
    eventCount: 12,
    finalCommentId: 5420576281,
    finalEventSha256: "f".repeat(64),
    mergeCommit: historicalMerge,
    currentGate: "closed",
    status: "CLOSED",
  };
  const oneTimeAdmission = {
    schemaVersion: 3,
    recordKind: "veroxa_release_checkpoint_admission",
    repository: contract.mutableStateAuthority.repository,
    workflowPath: ".github/workflows/ci.yml",
    workflowRef:
      `${contract.mutableStateAuthority.repository}/.github/workflows/ci.yml@` +
      "refs/heads/main",
    runId: 456,
    runAttempt: 1,
    eventName: "workflow_dispatch",
    ref: "refs/heads/main",
    workflowHead: liveMainDescendant,
    releaseCandidateHead: candidate,
    baseCommit: null,
    integrationCommit: liveMainDescendant,
    pullRequestNumber: 223,
    requiredGate: "merged",
    admissionClass: "postmerge_evidence",
    postmergeBinding: {
      kind: "one_time_controller_install_descendant",
      releaseId: "release-controller-v1-20260826",
      issueNumber: 222,
      pullRequestNumber: 223,
      historicalMergeCommit: historicalMerge,
      descendantCommit: liveMainDescendant,
      ancestorVerified: true,
    },
  };
  const oneTimeCheckpoint = {
    ...checkpointFixture,
    release: {
      ...checkpointFixture.release,
      releaseId: "release-controller-v1-20260826",
      ledger: "https://github.com/farazmunirgohar-vxa/Veroxa/issues/222",
      ledgerTail: postmergeTail,
    },
    git: {
      ...checkpointFixture.git,
      releaseCandidateHead: candidate,
      candidateHead: liveMainDescendant,
      baseCommit: null,
      baseTree: null,
      checkoutCommit: liveMainDescendant,
      integrationParentsVerified: false,
      ref: "refs/heads/main",
      eventName: "workflow_dispatch",
    },
    admission: oneTimeAdmission,
  };
  try {
    const parsed = parseReleaseCheckpointEnvelope(oneTimeCheckpoint);
    must(
      parsed.admission.postmergeBinding?.kind ===
        "one_time_controller_install_descendant" &&
        parsed.ledgerTail.mergeCommit === historicalMerge &&
        parsed.git.checkoutCommit === liveMainDescendant,
      "Exact #222/#223 descendant checkpoint lost its typed binding.",
    );
  } catch (error) {
    failures.push(
      `Exact #222/#223 descendant checkpoint failed: ${String(error)}`,
    );
  }
  const { postmergeBinding: _ignoredBinding, ...legacyV2Admission } =
    oneTimeAdmission;
  expectCheckpointReject("schema-v2 moved-main checkpoint", {
    ...oneTimeCheckpoint,
    admission: { ...legacyV2Admission, schemaVersion: 2 },
  });
  expectCheckpointReject("PR-224 moved-main checkpoint", {
    ...oneTimeCheckpoint,
    admission: {
      ...oneTimeAdmission,
      pullRequestNumber: 224,
      postmergeBinding: {
        ...oneTimeAdmission.postmergeBinding,
        pullRequestNumber: 224,
      },
    },
  });
  expectCheckpointReject("non-controller release moved-main checkpoint", {
    ...oneTimeCheckpoint,
    release: {
      ...oneTimeCheckpoint.release,
      releaseId: "different-release-v1",
      ledger: "https://github.com/farazmunirgohar-vxa/Veroxa/issues/223",
      ledgerTail: {
        ...postmergeTail,
        releaseId: "different-release-v1",
        issueNumber: 223,
      },
    },
    admission: {
      ...oneTimeAdmission,
      postmergeBinding: {
        ...oneTimeAdmission.postmergeBinding,
        releaseId: "different-release-v1",
        issueNumber: 223,
      },
    },
  });
  expectCheckpointReject("moved-main descendant drift", {
    ...oneTimeCheckpoint,
    admission: {
      ...oneTimeAdmission,
      postmergeBinding: {
        ...oneTimeAdmission.postmergeBinding,
        descendantCommit: "d".repeat(40),
      },
    },
  });
}

if (failures.length > 0) {
  console.error("Current release-controller guard failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(
  "PASS: one durable release contract, one mutable issue ledger, ordered gates, compact current authority, aligned Sites provenance, role separation, and external-action locks are enforced.",
);
