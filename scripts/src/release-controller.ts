import { createHash } from "node:crypto";

export const releaseStages = [
  "planned",
  "built",
  "reviewed",
  "merged",
  "database_applied",
  "site_deployed",
  "live_verified",
  "closed",
] as const;

export const releaseStatuses = [
  "WORKING",
  "BLOCKED",
  "LIVE_VERIFIED",
  "CLOSED",
] as const;

export type ReleaseStage = (typeof releaseStages)[number];
export type ReleaseStatus = (typeof releaseStatuses)[number];

interface DurableCheckpointHighWaterBase {
  runId: number;
  runAttempt: number;
  checkRunId: number;
  artifactId: number;
  artifactName: string;
  artifactDigest: string;
  contractSha256: string;
  eventCount: number;
  finalCommentId: number;
  finalEventSha256: string;
}

export type DurableCheckpointHighWater = DurableCheckpointHighWaterBase &
  (
    | {
        /** Legacy v1 pin: workflow head and release candidate were identical. */
        headSha: string;
      }
    | {
        /** Exact canonical workflow commit that produced the checkpoint. */
        workflowHeadSha: string;
        /** Ledger candidate carried by that checkpoint. */
        releaseCandidateHeadSha: string;
      }
  );

export interface ReleaseInitializationSeed {
  schemaVersion: 1;
  recordKind: "veroxa_release_initialization";
  state: "seed_pending";
}

export interface ReleaseInitializationReceipt {
  schemaVersion: 1;
  recordKind: "veroxa_release_initialization";
  /**
   * `seed_pending` is the one materialized bootstrap state: its issue/genesis
   * receipt is durable, but the first CI checkpoint has not yet been pinned.
   */
  state: "seed_pending" | "initialized";
  initializationKey: string;
  operationId: string;
  requestSha256: string;
  draftSha256: string;
  controllerRunId: number;
  controllerRunAttempt: number;
  controllerWorkflowSha: string;
  /** Immutable run/attempt that authored the one genesis event. */
  genesisControllerRunId: number;
  genesisControllerRunAttempt: number;
  genesisControllerWorkflowSha: string;
  predecessorReleaseId: string;
  predecessorIssueNumber: number;
  predecessorTailSha256: string;
  predecessorReservationCommentId: number;
  predecessorReservationSha256: string;
  seedCandidateHead: string;
  seedBaseHead: string;
}

export type ReleaseInitialization =
  | ReleaseInitializationSeed
  | ReleaseInitializationReceipt;

export interface ReleaseContract {
  schemaVersion: 1 | 2;
  recordKind: "veroxa_release_contract";
  releaseId: string;
  createdAt: string;
  mutableStateAuthority: {
    kind: "github_issue";
    repository: string;
    issueNumber: number;
    url: string;
    eventMarker: "veroxa-release-transition:v1";
    issueBodySha256: string;
    genesisCommentId: number;
    genesisEventSha256: string;
    durablePrefixAnchor: {
      eventCount: number;
      finalCommentId: number;
      finalEventSha256: string;
      checkpointContinuityStartedAt: string;
    };
    durableCheckpointHighWater: DurableCheckpointHighWater | null;
  };
  outcome: string;
  requiredGates: ReleaseStage[];
  acceptanceCriteria: string[];
  connectedSystems: {
    github: {
      repository: string;
      branch: string;
      pullRequestNumber: number;
      sourceBranch: string;
    };
    supabase: { projectId: string; plan: string };
    sites: { projectId: string; liveUrl: string };
  };
  review: {
    required: boolean;
    route: string;
    copilotQuotaAvailable: boolean;
    exactHeadRequired: boolean;
    materialFixRequiresFreshReview: boolean;
  };
  controllerAuthority: {
    workflowPath: ".github/workflows/release-controller.yml";
    workflowName: "Release Controller";
    dispatcherLogin: "farazmunirgohar-vxa";
    dispatcherId: number;
    commentAuthorLogin: "github-actions[bot]";
    commentAuthorId: number;
    commentAuthorType: "Bot";
    requestMarker: "veroxa-controller-request:v1";
    provenanceEvidenceKind: "controller_operation";
    provenanceArtifactPrefix: "veroxa-controller-operation-v1";
    bootstrapOwnerEventsAllowedThroughMerge: boolean;
    controllerRequiredAfterMerge: boolean;
  };
  authorityContract: {
    momoOwnerAccount: string;
    momoOwnerEvidenceClass: string;
    clientCanConfirmRestaurantTruth: boolean;
    teamCanConfirmRestaurantTruth: boolean;
    adminUiAuthorized: boolean;
    mediaUploadDependsOnConnectedPlatforms: boolean;
  };
  externalActionLocks: Record<string, boolean>;
  evidencePolicy: Record<string, boolean>;
  initialization?: ReleaseInitialization;
}

/** A v2 seed may be materialized, but cannot be merged until checkpointed. */
export const isSeedPendingRelease = (
  contract: ReleaseContract,
): contract is ReleaseContract & {
  schemaVersion: 2;
  mutableStateAuthority: ReleaseContract["mutableStateAuthority"] & {
    durableCheckpointHighWater: null;
  };
  initialization: ReleaseInitialization;
} =>
  contract.schemaVersion === 2 &&
  contract.mutableStateAuthority.durableCheckpointHighWater === null &&
  contract.initialization?.state === "seed_pending";

/** A virgin seed has no issue/genesis and can only be consumed by initialization. */
export const isVirginReleaseSeed = (
  contract: ReleaseContract,
): contract is ReleaseContract & {
  schemaVersion: 2;
  mutableStateAuthority: ReleaseContract["mutableStateAuthority"] & {
    durableCheckpointHighWater: null;
  };
  initialization: ReleaseInitializationSeed;
} =>
  isSeedPendingRelease(contract) && !("operationId" in contract.initialization);

/** A materialized seed has a pinned receipt and exactly no durable checkpoint. */
export const isMaterializedReleaseSeed = (
  contract: ReleaseContract,
): contract is ReleaseContract & {
  schemaVersion: 2;
  mutableStateAuthority: ReleaseContract["mutableStateAuthority"] & {
    durableCheckpointHighWater: null;
  };
  initialization: ReleaseInitializationReceipt;
} => isSeedPendingRelease(contract) && "operationId" in contract.initialization;

/**
 * Both the seed-pending and initialized v2 forms retain the immutable
 * initialization receipt. Callers validating the bot-created genesis must not
 * drop that binding merely because the first checkpoint was later pinned.
 */
export const hasReleaseInitializationReceipt = (
  contract: ReleaseContract,
): contract is ReleaseContract & {
  schemaVersion: 2;
  initialization: ReleaseInitializationReceipt;
} =>
  contract.schemaVersion === 2 &&
  contract.initialization !== undefined &&
  "operationId" in contract.initialization;

export const isInitializedRelease = (
  contract: ReleaseContract,
): contract is ReleaseContract & {
  schemaVersion: 2;
  initialization: ReleaseInitializationReceipt & { state: "initialized" };
  mutableStateAuthority: ReleaseContract["mutableStateAuthority"] & {
    durableCheckpointHighWater: DurableCheckpointHighWater;
  };
} =>
  contract.schemaVersion === 2 &&
  contract.initialization?.state === "initialized" &&
  contract.mutableStateAuthority.durableCheckpointHighWater !== null;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const stableJsonValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stableJsonValue);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, stableJsonValue(value[key])]),
  );
};

const stableJson = (value: unknown): string =>
  JSON.stringify(stableJsonValue(value));

const sha256 = (value: unknown): string =>
  createHash("sha256").update(stableJson(value)).digest("hex");

const objectAt = (
  value: unknown,
  path: string,
  failures: string[],
): Record<string, unknown> => {
  if (!isObject(value)) {
    failures.push(`${path} must be an object.`);
    return {};
  }
  return value;
};

const stringAt = (
  value: unknown,
  path: string,
  failures: string[],
  minLength = 1,
): string => {
  if (typeof value !== "string" || value.trim().length < minLength) {
    failures.push(
      `${path} must be a string of at least ${minLength} characters.`,
    );
    return "";
  }
  return value;
};

const commitAt = (value: unknown, path: string, failures: string[]): string => {
  const commit = stringAt(value, path, failures);
  if (!/^[a-f0-9]{40}$/.test(commit)) {
    failures.push(`${path} must be a lowercase 40-character commit.`);
  }
  return commit;
};

const booleanAt = (
  value: unknown,
  path: string,
  failures: string[],
): boolean => {
  if (typeof value !== "boolean") {
    failures.push(`${path} must be a boolean.`);
    return false;
  }
  return value;
};

const expectExactKeys = (
  object: Record<string, unknown>,
  expected: readonly string[],
  path: string,
  failures: string[],
): void => {
  const expectedSet = new Set(expected);
  for (const key of Object.keys(object)) {
    if (!expectedSet.has(key))
      failures.push(`${path}.${key} is not supported.`);
  }
  for (const key of expected) {
    if (!(key in object)) failures.push(`${path}.${key} is required.`);
  }
};

export const isReleaseStage = (value: unknown): value is ReleaseStage =>
  typeof value === "string" &&
  (releaseStages as readonly string[]).includes(value);

export const isReleaseStatus = (value: unknown): value is ReleaseStatus =>
  typeof value === "string" &&
  (releaseStatuses as readonly string[]).includes(value);

const releaseInitializationKeys = [
  "schemaVersion",
  "recordKind",
  "state",
  "initializationKey",
  "operationId",
  "requestSha256",
  "draftSha256",
  "controllerRunId",
  "controllerRunAttempt",
  "controllerWorkflowSha",
  "genesisControllerRunId",
  "genesisControllerRunAttempt",
  "genesisControllerWorkflowSha",
  "predecessorReleaseId",
  "predecessorIssueNumber",
  "predecessorTailSha256",
  "predecessorReservationCommentId",
  "predecessorReservationSha256",
  "seedCandidateHead",
  "seedBaseHead",
] as const;

const parseReleaseInitialization = (
  value: unknown,
  failures: string[],
): ReleaseInitialization | undefined => {
  const initialization = objectAt(value, "release.initialization", failures);
  if (
    initialization.schemaVersion !== 1 ||
    initialization.recordKind !== "veroxa_release_initialization"
  ) {
    failures.push("release.initialization identity is invalid.");
  }
  const isVirginSeed =
    initialization.state === "seed_pending" &&
    Object.keys(initialization).length === 3;
  if (isVirginSeed) {
    expectExactKeys(
      initialization,
      ["schemaVersion", "recordKind", "state"],
      "release.initialization",
      failures,
    );
    return {
      schemaVersion: 1,
      recordKind: "veroxa_release_initialization",
      state: "seed_pending",
    };
  }
  if (
    initialization.state !== "seed_pending" &&
    initialization.state !== "initialized"
  ) {
    failures.push(
      "release.initialization.state must be seed_pending or initialized.",
    );
    return undefined;
  }
  expectExactKeys(
    initialization,
    releaseInitializationKeys,
    "release.initialization",
    failures,
  );
  const digest = (key: keyof typeof initialization): string => {
    const candidate = initialization[key];
    if (typeof candidate !== "string" || !/^[a-f0-9]{64}$/.test(candidate)) {
      failures.push(
        `release.initialization.${String(key)} must be a lowercase SHA-256 digest.`,
      );
      return "";
    }
    return candidate;
  };
  const commit = initialization.controllerWorkflowSha;
  const genesisCommit = initialization.genesisControllerWorkflowSha;
  if (typeof commit !== "string" || !/^[a-f0-9]{40}$/.test(commit)) {
    failures.push(
      "release.initialization.controllerWorkflowSha must be a lowercase commit.",
    );
  }
  if (
    typeof genesisCommit !== "string" ||
    !/^[a-f0-9]{40}$/.test(genesisCommit)
  ) {
    failures.push(
      "release.initialization.genesisControllerWorkflowSha must be a lowercase commit.",
    );
  }
  const positive = (key: keyof typeof initialization): number => {
    const candidate = initialization[key];
    if (
      typeof candidate !== "number" ||
      !Number.isInteger(candidate) ||
      candidate < 1
    ) {
      failures.push(`release.initialization.${String(key)} must be positive.`);
      return 0;
    }
    return candidate;
  };
  return {
    schemaVersion: 1,
    recordKind: "veroxa_release_initialization",
    state: initialization.state,
    initializationKey: digest("initializationKey"),
    operationId: digest("operationId"),
    requestSha256: digest("requestSha256"),
    draftSha256: digest("draftSha256"),
    controllerRunId: positive("controllerRunId"),
    controllerRunAttempt: positive("controllerRunAttempt"),
    controllerWorkflowSha: typeof commit === "string" ? commit : "",
    genesisControllerRunId: positive("genesisControllerRunId"),
    genesisControllerRunAttempt: positive("genesisControllerRunAttempt"),
    genesisControllerWorkflowSha:
      typeof genesisCommit === "string" ? genesisCommit : "",
    predecessorReleaseId: stringAt(
      initialization.predecessorReleaseId,
      "release.initialization.predecessorReleaseId",
      failures,
      3,
    ),
    predecessorIssueNumber: positive("predecessorIssueNumber"),
    predecessorTailSha256: digest("predecessorTailSha256"),
    predecessorReservationCommentId: positive(
      "predecessorReservationCommentId",
    ),
    predecessorReservationSha256: digest("predecessorReservationSha256"),
    seedCandidateHead: commitAt(
      initialization.seedCandidateHead,
      "release.initialization.seedCandidateHead",
      failures,
    ),
    seedBaseHead: commitAt(
      initialization.seedBaseHead,
      "release.initialization.seedBaseHead",
      failures,
    ),
  };
};

export function parseReleaseContract(value: unknown): ReleaseContract {
  const failures: string[] = [];
  const root = objectAt(value, "release", failures);
  const v1TopLevelKeys = [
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
  const topLevelKeys =
    root.schemaVersion === 2
      ? [...v1TopLevelKeys, "initialization"]
      : v1TopLevelKeys;
  expectExactKeys(root, topLevelKeys, "release", failures);

  if (root.schemaVersion !== 1 && root.schemaVersion !== 2)
    failures.push("release.schemaVersion must be 1 or 2.");
  if (root.recordKind !== "veroxa_release_contract") {
    failures.push("release.recordKind must be veroxa_release_contract.");
  }

  const releaseId = stringAt(root.releaseId, "release.releaseId", failures, 3);
  if (!/^[a-z0-9][a-z0-9-]{2,80}$/.test(releaseId)) {
    failures.push(
      "release.releaseId must be a lowercase kebab-case identifier.",
    );
  }
  const createdAt = stringAt(root.createdAt, "release.createdAt", failures);
  if (Number.isNaN(Date.parse(createdAt))) {
    failures.push("release.createdAt must be an ISO-8601 timestamp.");
  }
  stringAt(root.outcome, "release.outcome", failures, 20);
  const initialization =
    root.schemaVersion === 2
      ? parseReleaseInitialization(root.initialization, failures)
      : undefined;
  const seedPending =
    root.schemaVersion === 2 && initialization?.state === "seed_pending";
  const virginSeed =
    seedPending &&
    initialization !== undefined &&
    !("operationId" in initialization);

  const authority = objectAt(
    root.mutableStateAuthority,
    "release.mutableStateAuthority",
    failures,
  );
  expectExactKeys(
    authority,
    [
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
    ],
    "release.mutableStateAuthority",
    failures,
  );
  if (authority.kind !== "github_issue") {
    failures.push("release.mutableStateAuthority.kind must be github_issue.");
  }
  const repository = stringAt(
    authority.repository,
    "release.mutableStateAuthority.repository",
    failures,
    3,
  );
  if (repository !== "farazmunirgohar-vxa/Veroxa") {
    failures.push(
      "release ledger must remain in the canonical Veroxa repository.",
    );
  }
  if (
    typeof authority.issueNumber !== "number" ||
    !Number.isInteger(authority.issueNumber) ||
    (virginSeed ? authority.issueNumber !== 0 : authority.issueNumber < 1)
  ) {
    failures.push(
      virginSeed
        ? "a v2 seed must reserve issueNumber 0 until initialize_release creates its ledger."
        : "release.mutableStateAuthority.issueNumber must be positive.",
    );
  }
  const issueUrl = stringAt(
    authority.url,
    "release.mutableStateAuthority.url",
    failures,
  );
  const expectedIssueUrl = `https://github.com/${repository}/issues/${String(authority.issueNumber)}`;
  if (issueUrl !== expectedIssueUrl) {
    failures.push(
      "release.mutableStateAuthority.url must match its repository and issue number.",
    );
  }
  if (authority.eventMarker !== "veroxa-release-transition:v1") {
    failures.push(
      "release.mutableStateAuthority.eventMarker must be veroxa-release-transition:v1.",
    );
  }
  if (
    typeof authority.issueBodySha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(authority.issueBodySha256) ||
    (virginSeed && authority.issueBodySha256 !== "0".repeat(64))
  ) {
    failures.push(
      virginSeed
        ? "a v2 seed must reserve its issue body digest as all zeroes."
        : "release.mutableStateAuthority.issueBodySha256 must be a lowercase SHA-256 digest.",
    );
  }
  if (
    typeof authority.genesisCommentId !== "number" ||
    !Number.isInteger(authority.genesisCommentId) ||
    (virginSeed
      ? authority.genesisCommentId !== 0
      : authority.genesisCommentId < 1)
  ) {
    failures.push(
      virginSeed
        ? "a v2 seed must reserve genesisCommentId 0 until initialize_release posts genesis."
        : "release.mutableStateAuthority.genesisCommentId must be positive.",
    );
  }

  const checkpointHighWater = seedPending
    ? null
    : objectAt(
        authority.durableCheckpointHighWater,
        "release.mutableStateAuthority.durableCheckpointHighWater",
        failures,
      );
  if (seedPending && authority.durableCheckpointHighWater !== null) {
    failures.push(
      "only a v2 seed may omit durableCheckpointHighWater, and it must use null.",
    );
  }
  if (!seedPending && checkpointHighWater) {
    const legacyCheckpointHighWater = root.schemaVersion === 1;
    expectExactKeys(
      checkpointHighWater,
      legacyCheckpointHighWater
        ? [
            "runId",
            "runAttempt",
            "checkRunId",
            "artifactId",
            "artifactName",
            "artifactDigest",
            "headSha",
            "contractSha256",
            "eventCount",
            "finalCommentId",
            "finalEventSha256",
          ]
        : [
            "runId",
            "runAttempt",
            "checkRunId",
            "artifactId",
            "artifactName",
            "artifactDigest",
            "workflowHeadSha",
            "releaseCandidateHeadSha",
            "contractSha256",
            "eventCount",
            "finalCommentId",
            "finalEventSha256",
          ],
      "release.mutableStateAuthority.durableCheckpointHighWater",
      failures,
    );
    for (const key of [
      "runId",
      "runAttempt",
      "checkRunId",
      "artifactId",
      "eventCount",
      "finalCommentId",
    ] as const) {
      if (
        typeof checkpointHighWater[key] !== "number" ||
        !Number.isInteger(checkpointHighWater[key]) ||
        checkpointHighWater[key] < 1
      ) {
        failures.push(
          `release.mutableStateAuthority.durableCheckpointHighWater.${key} must be positive.`,
        );
      }
    }
    const workflowHead = legacyCheckpointHighWater
      ? checkpointHighWater.headSha
      : checkpointHighWater.workflowHeadSha;
    const releaseCandidateHead = legacyCheckpointHighWater
      ? checkpointHighWater.headSha
      : checkpointHighWater.releaseCandidateHeadSha;
    for (const [name, commit] of [
      ["workflowHeadSha", workflowHead],
      ["releaseCandidateHeadSha", releaseCandidateHead],
    ] as const) {
      if (typeof commit !== "string" || !/^[a-f0-9]{40}$/.test(commit)) {
        failures.push(
          `release.mutableStateAuthority.durableCheckpointHighWater.${name} must be a lowercase commit.`,
        );
      }
    }
    for (const key of ["contractSha256", "finalEventSha256"] as const) {
      if (
        typeof checkpointHighWater[key] !== "string" ||
        !/^[a-f0-9]{64}$/.test(checkpointHighWater[key])
      ) {
        failures.push(
          `release.mutableStateAuthority.durableCheckpointHighWater.${key} must be a lowercase SHA-256 digest.`,
        );
      }
    }
    if (
      typeof checkpointHighWater.artifactDigest !== "string" ||
      !/^sha256:[a-f0-9]{64}$/.test(checkpointHighWater.artifactDigest)
    ) {
      failures.push(
        "release.mutableStateAuthority.durableCheckpointHighWater.artifactDigest must be a GitHub SHA-256 digest.",
      );
    }
    const expectedCheckpointArtifactName =
      `veroxa-release-checkpoint-v1-${releaseId}-` +
      `${String(workflowHead)}-${String(checkpointHighWater.runId)}-` +
      `${String(checkpointHighWater.runAttempt)}`;
    if (checkpointHighWater.artifactName !== expectedCheckpointArtifactName) {
      failures.push(
        "release durable checkpoint artifact name does not match its release, head, run, and attempt.",
      );
    }
  }
  if (
    typeof authority.genesisEventSha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(authority.genesisEventSha256) ||
    (virginSeed && authority.genesisEventSha256 !== "0".repeat(64))
  ) {
    failures.push(
      virginSeed
        ? "a v2 seed must reserve its genesis digest as all zeroes."
        : "release.mutableStateAuthority.genesisEventSha256 must be a lowercase SHA-256 digest.",
    );
  }
  const prefixAnchor = objectAt(
    authority.durablePrefixAnchor,
    "release.mutableStateAuthority.durablePrefixAnchor",
    failures,
  );
  expectExactKeys(
    prefixAnchor,
    [
      "eventCount",
      "finalCommentId",
      "finalEventSha256",
      "checkpointContinuityStartedAt",
    ],
    "release.mutableStateAuthority.durablePrefixAnchor",
    failures,
  );
  if (
    typeof prefixAnchor.eventCount !== "number" ||
    !Number.isInteger(prefixAnchor.eventCount) ||
    (virginSeed ? prefixAnchor.eventCount !== 0 : prefixAnchor.eventCount < 1)
  ) {
    failures.push(
      virginSeed
        ? "a v2 seed must reserve a zero-event durable prefix."
        : "release.mutableStateAuthority.durablePrefixAnchor.eventCount must be positive.",
    );
  }
  if (
    typeof prefixAnchor.finalCommentId !== "number" ||
    !Number.isInteger(prefixAnchor.finalCommentId) ||
    (virginSeed
      ? prefixAnchor.finalCommentId !== 0
      : prefixAnchor.finalCommentId < 1)
  ) {
    failures.push(
      virginSeed
        ? "a v2 seed must reserve a zero comment prefix anchor."
        : "release.mutableStateAuthority.durablePrefixAnchor.finalCommentId must be positive.",
    );
  }
  if (
    typeof prefixAnchor.finalEventSha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(prefixAnchor.finalEventSha256) ||
    (virginSeed && prefixAnchor.finalEventSha256 !== "0".repeat(64))
  ) {
    failures.push(
      virginSeed
        ? "a v2 seed must reserve its prefix digest as all zeroes."
        : "release.mutableStateAuthority.durablePrefixAnchor.finalEventSha256 must be a lowercase SHA-256 digest.",
    );
  }
  const continuityStartedAt = stringAt(
    prefixAnchor.checkpointContinuityStartedAt,
    "release.mutableStateAuthority.durablePrefixAnchor.checkpointContinuityStartedAt",
    failures,
  );
  if (
    Number.isNaN(Date.parse(continuityStartedAt)) ||
    (!Number.isNaN(Date.parse(createdAt)) &&
      Date.parse(continuityStartedAt) < Date.parse(createdAt))
  ) {
    failures.push(
      "release durable checkpoint continuity start must be an ISO-8601 timestamp at or after release creation.",
    );
  }
  if (
    !virginSeed &&
    typeof prefixAnchor.eventCount === "number" &&
    prefixAnchor.eventCount === 1 &&
    (prefixAnchor.finalCommentId !== authority.genesisCommentId ||
      prefixAnchor.finalEventSha256 !== authority.genesisEventSha256)
  ) {
    failures.push(
      "a one-event durable prefix anchor must equal the pinned genesis event.",
    );
  }
  if (
    !seedPending &&
    typeof prefixAnchor.eventCount === "number" &&
    typeof checkpointHighWater?.eventCount === "number" &&
    checkpointHighWater.eventCount > prefixAnchor.eventCount
  ) {
    failures.push(
      "release durable checkpoint high-water cannot exceed the pinned ledger prefix.",
    );
  }

  if (!Array.isArray(root.requiredGates)) {
    failures.push("release.requiredGates must be an array.");
  } else if (
    root.requiredGates.length !== releaseStages.length ||
    root.requiredGates.some((gate, index) => gate !== releaseStages[index])
  ) {
    failures.push(
      "release.requiredGates must contain the complete ordered v1 gate sequence.",
    );
  }

  if (
    !Array.isArray(root.acceptanceCriteria) ||
    root.acceptanceCriteria.length < 3 ||
    root.acceptanceCriteria.some(
      (criterion) =>
        typeof criterion !== "string" || criterion.trim().length < 10,
    )
  ) {
    failures.push(
      "release.acceptanceCriteria must contain at least three measurable strings.",
    );
  } else if (
    new Set(root.acceptanceCriteria).size !== root.acceptanceCriteria.length
  ) {
    failures.push("release.acceptanceCriteria must not contain duplicates.");
  }

  const systems = objectAt(
    root.connectedSystems,
    "release.connectedSystems",
    failures,
  );
  expectExactKeys(
    systems,
    ["github", "supabase", "sites"],
    "release.connectedSystems",
    failures,
  );
  const github = objectAt(
    systems.github,
    "release.connectedSystems.github",
    failures,
  );
  const supabase = objectAt(
    systems.supabase,
    "release.connectedSystems.supabase",
    failures,
  );
  const sites = objectAt(
    systems.sites,
    "release.connectedSystems.sites",
    failures,
  );
  expectExactKeys(
    github,
    ["repository", "branch", "pullRequestNumber", "sourceBranch"],
    "release.connectedSystems.github",
    failures,
  );
  expectExactKeys(
    supabase,
    ["projectId", "plan"],
    "release.connectedSystems.supabase",
    failures,
  );
  expectExactKeys(
    sites,
    ["projectId", "liveUrl"],
    "release.connectedSystems.sites",
    failures,
  );
  if (github.repository !== repository || github.branch !== "main") {
    failures.push(
      "release GitHub system must match the ledger repository and main branch.",
    );
  }
  if (
    typeof github.pullRequestNumber !== "number" ||
    !Number.isInteger(github.pullRequestNumber) ||
    github.pullRequestNumber < 1
  ) {
    failures.push(
      "release.connectedSystems.github.pullRequestNumber must be positive.",
    );
  }
  const sourceBranch = stringAt(
    github.sourceBranch,
    "release.connectedSystems.github.sourceBranch",
    failures,
    3,
  );
  if (!/^[A-Za-z0-9._/-]+$/.test(sourceBranch) || sourceBranch === "main") {
    failures.push(
      "release.connectedSystems.github.sourceBranch must be a non-main branch name.",
    );
  }
  if (initialization && "operationId" in initialization) {
    const draft = {
      schemaVersion: 1,
      recordKind: "veroxa_successor_release_draft",
      releaseId,
      outcome: root.outcome,
      acceptanceCriteria: root.acceptanceCriteria,
      pullRequestNumber: github.pullRequestNumber,
      sourceBranch,
    };
    const expectedDraftSha256 = sha256(draft);
    if (initialization.draftSha256 !== expectedDraftSha256) {
      failures.push(
        "release initialization receipt does not bind the current release draft fields.",
      );
    }
    const expectedInitializationKey = sha256({
      draft,
      expectedCandidateHead: initialization.seedCandidateHead,
      expectedBaseHead: initialization.seedBaseHead,
    });
    if (initialization.initializationKey !== expectedInitializationKey) {
      failures.push(
        "release initialization receipt does not bind its exact draft candidate and base heads.",
      );
    }
    if (initialization.controllerWorkflowSha !== initialization.seedBaseHead) {
      failures.push(
        "release initialization controller workflow must equal the exact seed base head.",
      );
    }
    if (
      initialization.genesisControllerWorkflowSha !==
      initialization.seedBaseHead
    ) {
      failures.push(
        "release initialization genesis workflow must equal the exact seed base head.",
      );
    }
    if (initialization.predecessorReleaseId === releaseId) {
      failures.push(
        "release initialization receipt cannot name the successor as its predecessor.",
      );
    }
  }
  stringAt(
    supabase.projectId,
    "release.connectedSystems.supabase.projectId",
    failures,
    10,
  );
  if (supabase.projectId !== "mwqkhsvdezeykdpqhqec") {
    failures.push(
      "release Supabase projectId drifted from connected production.",
    );
  }
  if (supabase.plan !== "pro")
    failures.push("release Supabase plan must remain pro.");
  const liveUrl = stringAt(
    sites.liveUrl,
    "release.connectedSystems.sites.liveUrl",
    failures,
  );
  if (!liveUrl.startsWith("https://")) {
    failures.push("release Sites liveUrl must use HTTPS.");
  }
  stringAt(
    sites.projectId,
    "release.connectedSystems.sites.projectId",
    failures,
    10,
  );
  if (
    sites.projectId !== "appgprj_6a53d07c7c28819182801cf35dfd30de" ||
    liveUrl !== "https://veroxasystems.com"
  ) {
    failures.push(
      "release Sites project or live URL drifted from connected production.",
    );
  }

  const review = objectAt(root.review, "release.review", failures);
  expectExactKeys(
    review,
    [
      "required",
      "route",
      "copilotQuotaAvailable",
      "exactHeadRequired",
      "materialFixRequiresFreshReview",
    ],
    "release.review",
    failures,
  );
  const copilotQuotaAvailable = booleanAt(
    review.copilotQuotaAvailable,
    "release.review.copilotQuotaAvailable",
    failures,
  );
  if (
    booleanAt(review.required, "release.review.required", failures) !== true ||
    (review.route !== "independent_agent" && review.route !== "copilot") ||
    booleanAt(
      review.exactHeadRequired,
      "release.review.exactHeadRequired",
      failures,
    ) !== true ||
    booleanAt(
      review.materialFixRequiresFreshReview,
      "release.review.materialFixRequiresFreshReview",
      failures,
    ) !== true
  ) {
    failures.push(
      "release.review must preserve an approved exact-head review route.",
    );
  }
  if (
    (copilotQuotaAvailable === false && review.route !== "independent_agent") ||
    (copilotQuotaAvailable === true && review.route !== "copilot")
  ) {
    failures.push(
      "release.review route must match the recorded Copilot quota state.",
    );
  }

  const controller = objectAt(
    root.controllerAuthority,
    "release.controllerAuthority",
    failures,
  );
  expectExactKeys(
    controller,
    [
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
    ],
    "release.controllerAuthority",
    failures,
  );
  if (
    controller.workflowPath !== ".github/workflows/release-controller.yml" ||
    controller.workflowName !== "Release Controller" ||
    controller.dispatcherLogin !== "farazmunirgohar-vxa" ||
    controller.dispatcherId !== 287048686 ||
    controller.commentAuthorLogin !== "github-actions[bot]" ||
    controller.commentAuthorId !== 41898282 ||
    controller.commentAuthorType !== "Bot" ||
    controller.requestMarker !== "veroxa-controller-request:v1" ||
    controller.provenanceEvidenceKind !== "controller_operation" ||
    controller.provenanceArtifactPrefix !== "veroxa-controller-operation-v1" ||
    controller.bootstrapOwnerEventsAllowedThroughMerge !==
      (root.schemaVersion === 1) ||
    controller.controllerRequiredAfterMerge !== true
  ) {
    failures.push(
      "release.controllerAuthority must pin the reviewed owner-dispatched GitHub Actions controller and post-merge cutover.",
    );
  }
  if (
    root.schemaVersion === 2 &&
    initialization?.state === "initialized" &&
    authority.durableCheckpointHighWater === null
  ) {
    failures.push(
      "an initialized v2 release must record its first durable checkpoint; only seed_pending may use null.",
    );
  }
  if (root.schemaVersion === 2 && !initialization) {
    failures.push("a v2 release requires a typed initialization record.");
  }

  const roles = objectAt(
    root.authorityContract,
    "release.authorityContract",
    failures,
  );
  expectExactKeys(
    roles,
    [
      "momoOwnerAccount",
      "momoOwnerEvidenceClass",
      "clientCanConfirmRestaurantTruth",
      "teamCanConfirmRestaurantTruth",
      "adminUiAuthorized",
      "mediaUploadDependsOnConnectedPlatforms",
    ],
    "release.authorityContract",
    failures,
  );
  if (
    roles.momoOwnerAccount !== "faraz.munir.gohar@icloud.com" ||
    roles.momoOwnerEvidenceClass !== "real_owner" ||
    roles.clientCanConfirmRestaurantTruth !== true ||
    roles.teamCanConfirmRestaurantTruth !== false ||
    roles.adminUiAuthorized !== false ||
    roles.mediaUploadDependsOnConnectedPlatforms !== false
  ) {
    failures.push(
      "release.authorityContract weakens or misstates the active role boundary.",
    );
  }

  const locks = objectAt(
    root.externalActionLocks,
    "release.externalActionLocks",
    failures,
  );
  expectExactKeys(
    locks,
    [
      "providerConnections",
      "providerWrites",
      "externalScheduling",
      "posting",
      "publishing",
      "messaging",
      "reviewReplies",
      "websiteWrites",
      "advertising",
    ],
    "release.externalActionLocks",
    failures,
  );
  for (const [name, allowed] of Object.entries(locks)) {
    if (allowed !== false)
      failures.push(`release.externalActionLocks.${name} must remain false.`);
  }

  const evidence = objectAt(
    root.evidencePolicy,
    "release.evidencePolicy",
    failures,
  );
  expectExactKeys(
    evidence,
    [
      "connectedReadbackOutranksRepositorySnapshots",
      "sourceIntentIsNotProductionEvidence",
      "failedAttemptsRemainInLedger",
      "unchangedPlatformsRequireReadback",
      "secretsAndPrivatePayloadsForbidden",
      "ledgerTailBoundIntoAttestation",
    ],
    "release.evidencePolicy",
    failures,
  );
  for (const [name, enabled] of Object.entries(evidence)) {
    if (enabled !== true)
      failures.push(`release.evidencePolicy.${name} must remain true.`);
  }

  if (failures.length > 0) {
    throw new Error(`Invalid release contract:\n- ${failures.join("\n- ")}`);
  }
  return value as ReleaseContract;
}

export function validateReleaseTransition(
  from: unknown,
  to: unknown,
  status: unknown,
): void {
  if (!isReleaseStage(from)) {
    throw new Error(`Invalid release stage: ${String(from)}.`);
  }
  if (!isReleaseStage(to)) {
    throw new Error(`Invalid release stage: ${String(to)}.`);
  }
  if (!isReleaseStatus(status)) {
    throw new Error(`Invalid release status: ${String(status)}.`);
  }
  const fromIndex = releaseStages.indexOf(from);
  const toIndex = releaseStages.indexOf(to);
  const isReviewedReset =
    from === "reviewed" && to === "built" && status === "WORKING";
  if (!isReviewedReset && (toIndex < fromIndex || toIndex > fromIndex + 1)) {
    throw new Error(`Invalid release transition: ${from} -> ${to}.`);
  }
  if (status === "BLOCKED" && to !== from) {
    throw new Error(
      "BLOCKED status must record a failure at the current gate.",
    );
  }
  if (
    to === "live_verified" &&
    !(
      (from === "live_verified" &&
        (status === "BLOCKED" || status === "LIVE_VERIFIED")) ||
      (from !== "live_verified" && status === "LIVE_VERIFIED")
    )
  ) {
    throw new Error(
      "The live_verified gate requires LIVE_VERIFIED status except for a same-gate blocker.",
    );
  }
  if (to === "closed" && status !== "CLOSED") {
    throw new Error("The closed gate requires CLOSED status.");
  }
  if (
    toIndex < releaseStages.indexOf("live_verified") &&
    (status === "LIVE_VERIFIED" || status === "CLOSED")
  ) {
    throw new Error(`${status} cannot be used before the live_verified gate.`);
  }
}
