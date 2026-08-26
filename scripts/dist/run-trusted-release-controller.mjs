// scripts/src/run-trusted-release-controller.ts
import { execFileSync } from "node:child_process";
import { createHash as createHash5 } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// scripts/src/successor-release-initialization.ts
import { createHash as createHash3 } from "node:crypto";

// scripts/src/release-ledger.ts
import { createHash as createHash2 } from "node:crypto";

// scripts/src/release-controller.ts
import { createHash } from "node:crypto";
var releaseStages = [
  "planned",
  "built",
  "reviewed",
  "merged",
  "database_applied",
  "site_deployed",
  "live_verified",
  "closed"
];
var releaseStatuses = [
  "WORKING",
  "BLOCKED",
  "LIVE_VERIFIED",
  "CLOSED"
];
var isSeedPendingRelease = (contract) => contract.schemaVersion === 2 && contract.mutableStateAuthority.durableCheckpointHighWater === null && contract.initialization?.state === "seed_pending";
var isVirginReleaseSeed = (contract) => isSeedPendingRelease(contract) && !("operationId" in contract.initialization);
var isMaterializedReleaseSeed = (contract) => isSeedPendingRelease(contract) && "operationId" in contract.initialization;
var hasReleaseInitializationReceipt = (contract) => contract.schemaVersion === 2 && contract.initialization !== void 0 && "operationId" in contract.initialization;
var isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var stableJsonValue = (value) => {
  if (Array.isArray(value)) return value.map(stableJsonValue);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value).sort().map((key) => [key, stableJsonValue(value[key])])
  );
};
var stableJson = (value) => JSON.stringify(stableJsonValue(value));
var sha256 = (value) => createHash("sha256").update(stableJson(value)).digest("hex");
var objectAt = (value, path, failures) => {
  if (!isObject(value)) {
    failures.push(`${path} must be an object.`);
    return {};
  }
  return value;
};
var stringAt = (value, path, failures, minLength = 1) => {
  if (typeof value !== "string" || value.trim().length < minLength) {
    failures.push(
      `${path} must be a string of at least ${minLength} characters.`
    );
    return "";
  }
  return value;
};
var commitAt = (value, path, failures) => {
  const commit = stringAt(value, path, failures);
  if (!/^[a-f0-9]{40}$/.test(commit)) {
    failures.push(`${path} must be a lowercase 40-character commit.`);
  }
  return commit;
};
var booleanAt = (value, path, failures) => {
  if (typeof value !== "boolean") {
    failures.push(`${path} must be a boolean.`);
    return false;
  }
  return value;
};
var expectExactKeys = (object, expected, path, failures) => {
  const expectedSet = new Set(expected);
  for (const key of Object.keys(object)) {
    if (!expectedSet.has(key))
      failures.push(`${path}.${key} is not supported.`);
  }
  for (const key of expected) {
    if (!(key in object)) failures.push(`${path}.${key} is required.`);
  }
};
var isReleaseStage = (value) => typeof value === "string" && releaseStages.includes(value);
var isReleaseStatus = (value) => typeof value === "string" && releaseStatuses.includes(value);
var releaseInitializationKeys = [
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
  "predecessorReleaseId",
  "predecessorIssueNumber",
  "predecessorTailSha256",
  "seedCandidateHead",
  "seedBaseHead"
];
var parseReleaseInitialization = (value, failures) => {
  const initialization = objectAt(value, "release.initialization", failures);
  if (initialization.schemaVersion !== 1 || initialization.recordKind !== "veroxa_release_initialization") {
    failures.push("release.initialization identity is invalid.");
  }
  const isVirginSeed = initialization.state === "seed_pending" && Object.keys(initialization).length === 3;
  if (isVirginSeed) {
    expectExactKeys(
      initialization,
      ["schemaVersion", "recordKind", "state"],
      "release.initialization",
      failures
    );
    return {
      schemaVersion: 1,
      recordKind: "veroxa_release_initialization",
      state: "seed_pending"
    };
  }
  if (initialization.state !== "seed_pending" && initialization.state !== "initialized") {
    failures.push(
      "release.initialization.state must be seed_pending or initialized."
    );
    return void 0;
  }
  expectExactKeys(
    initialization,
    releaseInitializationKeys,
    "release.initialization",
    failures
  );
  const digest = (key) => {
    const candidate = initialization[key];
    if (typeof candidate !== "string" || !/^[a-f0-9]{64}$/.test(candidate)) {
      failures.push(`release.initialization.${String(key)} must be a lowercase SHA-256 digest.`);
      return "";
    }
    return candidate;
  };
  const commit = initialization.controllerWorkflowSha;
  if (typeof commit !== "string" || !/^[a-f0-9]{40}$/.test(commit)) {
    failures.push(
      "release.initialization.controllerWorkflowSha must be a lowercase commit."
    );
  }
  const positive = (key) => {
    const candidate = initialization[key];
    if (typeof candidate !== "number" || !Number.isInteger(candidate) || candidate < 1) {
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
    predecessorReleaseId: stringAt(
      initialization.predecessorReleaseId,
      "release.initialization.predecessorReleaseId",
      failures,
      3
    ),
    predecessorIssueNumber: positive("predecessorIssueNumber"),
    predecessorTailSha256: digest("predecessorTailSha256"),
    seedCandidateHead: commitAt(
      initialization.seedCandidateHead,
      "release.initialization.seedCandidateHead",
      failures
    ),
    seedBaseHead: commitAt(
      initialization.seedBaseHead,
      "release.initialization.seedBaseHead",
      failures
    )
  };
};
function parseReleaseContract(value) {
  const failures = [];
  const root2 = objectAt(value, "release", failures);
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
    "evidencePolicy"
  ];
  const topLevelKeys = root2.schemaVersion === 2 ? [...v1TopLevelKeys, "initialization"] : v1TopLevelKeys;
  expectExactKeys(root2, topLevelKeys, "release", failures);
  if (root2.schemaVersion !== 1 && root2.schemaVersion !== 2)
    failures.push("release.schemaVersion must be 1 or 2.");
  if (root2.recordKind !== "veroxa_release_contract") {
    failures.push("release.recordKind must be veroxa_release_contract.");
  }
  const releaseId = stringAt(root2.releaseId, "release.releaseId", failures, 3);
  if (!/^[a-z0-9][a-z0-9-]{2,80}$/.test(releaseId)) {
    failures.push(
      "release.releaseId must be a lowercase kebab-case identifier."
    );
  }
  const createdAt = stringAt(root2.createdAt, "release.createdAt", failures);
  if (Number.isNaN(Date.parse(createdAt))) {
    failures.push("release.createdAt must be an ISO-8601 timestamp.");
  }
  stringAt(root2.outcome, "release.outcome", failures, 20);
  const initialization = root2.schemaVersion === 2 ? parseReleaseInitialization(root2.initialization, failures) : void 0;
  const seedPending = root2.schemaVersion === 2 && initialization?.state === "seed_pending";
  const virginSeed = seedPending && initialization !== void 0 && !("operationId" in initialization);
  const authority = objectAt(
    root2.mutableStateAuthority,
    "release.mutableStateAuthority",
    failures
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
      "durableCheckpointHighWater"
    ],
    "release.mutableStateAuthority",
    failures
  );
  if (authority.kind !== "github_issue") {
    failures.push("release.mutableStateAuthority.kind must be github_issue.");
  }
  const repository2 = stringAt(
    authority.repository,
    "release.mutableStateAuthority.repository",
    failures,
    3
  );
  if (repository2 !== "farazmunirgohar-vxa/Veroxa") {
    failures.push(
      "release ledger must remain in the canonical Veroxa repository."
    );
  }
  if (typeof authority.issueNumber !== "number" || !Number.isInteger(authority.issueNumber) || (virginSeed ? authority.issueNumber !== 0 : authority.issueNumber < 1)) {
    failures.push(
      virginSeed ? "a v2 seed must reserve issueNumber 0 until initialize_release creates its ledger." : "release.mutableStateAuthority.issueNumber must be positive."
    );
  }
  const issueUrl = stringAt(
    authority.url,
    "release.mutableStateAuthority.url",
    failures
  );
  const expectedIssueUrl = `https://github.com/${repository2}/issues/${String(authority.issueNumber)}`;
  if (issueUrl !== expectedIssueUrl) {
    failures.push(
      "release.mutableStateAuthority.url must match its repository and issue number."
    );
  }
  if (authority.eventMarker !== "veroxa-release-transition:v1") {
    failures.push(
      "release.mutableStateAuthority.eventMarker must be veroxa-release-transition:v1."
    );
  }
  if (typeof authority.issueBodySha256 !== "string" || !/^[a-f0-9]{64}$/.test(authority.issueBodySha256) || virginSeed && authority.issueBodySha256 !== "0".repeat(64)) {
    failures.push(
      virginSeed ? "a v2 seed must reserve its issue body digest as all zeroes." : "release.mutableStateAuthority.issueBodySha256 must be a lowercase SHA-256 digest."
    );
  }
  if (typeof authority.genesisCommentId !== "number" || !Number.isInteger(authority.genesisCommentId) || (virginSeed ? authority.genesisCommentId !== 0 : authority.genesisCommentId < 1)) {
    failures.push(
      virginSeed ? "a v2 seed must reserve genesisCommentId 0 until initialize_release posts genesis." : "release.mutableStateAuthority.genesisCommentId must be positive."
    );
  }
  const checkpointHighWater = seedPending ? null : objectAt(
    authority.durableCheckpointHighWater,
    "release.mutableStateAuthority.durableCheckpointHighWater",
    failures
  );
  if (seedPending && authority.durableCheckpointHighWater !== null) {
    failures.push(
      "only a v2 seed may omit durableCheckpointHighWater, and it must use null."
    );
  }
  if (!seedPending && checkpointHighWater) {
    expectExactKeys(
      checkpointHighWater,
      [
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
        "finalEventSha256"
      ],
      "release.mutableStateAuthority.durableCheckpointHighWater",
      failures
    );
    for (const key of [
      "runId",
      "runAttempt",
      "checkRunId",
      "artifactId",
      "eventCount",
      "finalCommentId"
    ]) {
      if (typeof checkpointHighWater[key] !== "number" || !Number.isInteger(checkpointHighWater[key]) || checkpointHighWater[key] < 1) {
        failures.push(
          `release.mutableStateAuthority.durableCheckpointHighWater.${key} must be positive.`
        );
      }
    }
    if (typeof checkpointHighWater.headSha !== "string" || !/^[a-f0-9]{40}$/.test(checkpointHighWater.headSha)) {
      failures.push(
        "release.mutableStateAuthority.durableCheckpointHighWater.headSha must be a lowercase commit."
      );
    }
    for (const key of ["contractSha256", "finalEventSha256"]) {
      if (typeof checkpointHighWater[key] !== "string" || !/^[a-f0-9]{64}$/.test(checkpointHighWater[key])) {
        failures.push(
          `release.mutableStateAuthority.durableCheckpointHighWater.${key} must be a lowercase SHA-256 digest.`
        );
      }
    }
    if (typeof checkpointHighWater.artifactDigest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(checkpointHighWater.artifactDigest)) {
      failures.push(
        "release.mutableStateAuthority.durableCheckpointHighWater.artifactDigest must be a GitHub SHA-256 digest."
      );
    }
    const expectedCheckpointArtifactName = `veroxa-release-checkpoint-v1-${releaseId}-${String(checkpointHighWater.headSha)}-${String(checkpointHighWater.runId)}-${String(checkpointHighWater.runAttempt)}`;
    if (checkpointHighWater.artifactName !== expectedCheckpointArtifactName) {
      failures.push(
        "release durable checkpoint artifact name does not match its release, head, run, and attempt."
      );
    }
  }
  if (typeof authority.genesisEventSha256 !== "string" || !/^[a-f0-9]{64}$/.test(authority.genesisEventSha256) || virginSeed && authority.genesisEventSha256 !== "0".repeat(64)) {
    failures.push(
      virginSeed ? "a v2 seed must reserve its genesis digest as all zeroes." : "release.mutableStateAuthority.genesisEventSha256 must be a lowercase SHA-256 digest."
    );
  }
  const prefixAnchor = objectAt(
    authority.durablePrefixAnchor,
    "release.mutableStateAuthority.durablePrefixAnchor",
    failures
  );
  expectExactKeys(
    prefixAnchor,
    [
      "eventCount",
      "finalCommentId",
      "finalEventSha256",
      "checkpointContinuityStartedAt"
    ],
    "release.mutableStateAuthority.durablePrefixAnchor",
    failures
  );
  if (typeof prefixAnchor.eventCount !== "number" || !Number.isInteger(prefixAnchor.eventCount) || (virginSeed ? prefixAnchor.eventCount !== 0 : prefixAnchor.eventCount < 1)) {
    failures.push(
      virginSeed ? "a v2 seed must reserve a zero-event durable prefix." : "release.mutableStateAuthority.durablePrefixAnchor.eventCount must be positive."
    );
  }
  if (typeof prefixAnchor.finalCommentId !== "number" || !Number.isInteger(prefixAnchor.finalCommentId) || (virginSeed ? prefixAnchor.finalCommentId !== 0 : prefixAnchor.finalCommentId < 1)) {
    failures.push(
      virginSeed ? "a v2 seed must reserve a zero comment prefix anchor." : "release.mutableStateAuthority.durablePrefixAnchor.finalCommentId must be positive."
    );
  }
  if (typeof prefixAnchor.finalEventSha256 !== "string" || !/^[a-f0-9]{64}$/.test(prefixAnchor.finalEventSha256) || virginSeed && prefixAnchor.finalEventSha256 !== "0".repeat(64)) {
    failures.push(
      virginSeed ? "a v2 seed must reserve its prefix digest as all zeroes." : "release.mutableStateAuthority.durablePrefixAnchor.finalEventSha256 must be a lowercase SHA-256 digest."
    );
  }
  const continuityStartedAt = stringAt(
    prefixAnchor.checkpointContinuityStartedAt,
    "release.mutableStateAuthority.durablePrefixAnchor.checkpointContinuityStartedAt",
    failures
  );
  if (Number.isNaN(Date.parse(continuityStartedAt)) || !Number.isNaN(Date.parse(createdAt)) && Date.parse(continuityStartedAt) < Date.parse(createdAt)) {
    failures.push(
      "release durable checkpoint continuity start must be an ISO-8601 timestamp at or after release creation."
    );
  }
  if (!virginSeed && typeof prefixAnchor.eventCount === "number" && prefixAnchor.eventCount === 1 && (prefixAnchor.finalCommentId !== authority.genesisCommentId || prefixAnchor.finalEventSha256 !== authority.genesisEventSha256)) {
    failures.push(
      "a one-event durable prefix anchor must equal the pinned genesis event."
    );
  }
  if (!seedPending && typeof prefixAnchor.eventCount === "number" && typeof checkpointHighWater?.eventCount === "number" && checkpointHighWater.eventCount > prefixAnchor.eventCount) {
    failures.push(
      "release durable checkpoint high-water cannot exceed the pinned ledger prefix."
    );
  }
  if (!Array.isArray(root2.requiredGates)) {
    failures.push("release.requiredGates must be an array.");
  } else if (root2.requiredGates.length !== releaseStages.length || root2.requiredGates.some((gate, index) => gate !== releaseStages[index])) {
    failures.push(
      "release.requiredGates must contain the complete ordered v1 gate sequence."
    );
  }
  if (!Array.isArray(root2.acceptanceCriteria) || root2.acceptanceCriteria.length < 3 || root2.acceptanceCriteria.some(
    (criterion) => typeof criterion !== "string" || criterion.trim().length < 10
  )) {
    failures.push(
      "release.acceptanceCriteria must contain at least three measurable strings."
    );
  } else if (new Set(root2.acceptanceCriteria).size !== root2.acceptanceCriteria.length) {
    failures.push("release.acceptanceCriteria must not contain duplicates.");
  }
  const systems = objectAt(
    root2.connectedSystems,
    "release.connectedSystems",
    failures
  );
  expectExactKeys(
    systems,
    ["github", "supabase", "sites"],
    "release.connectedSystems",
    failures
  );
  const github = objectAt(
    systems.github,
    "release.connectedSystems.github",
    failures
  );
  const supabase = objectAt(
    systems.supabase,
    "release.connectedSystems.supabase",
    failures
  );
  const sites = objectAt(
    systems.sites,
    "release.connectedSystems.sites",
    failures
  );
  expectExactKeys(
    github,
    ["repository", "branch", "pullRequestNumber", "sourceBranch"],
    "release.connectedSystems.github",
    failures
  );
  expectExactKeys(
    supabase,
    ["projectId", "plan"],
    "release.connectedSystems.supabase",
    failures
  );
  expectExactKeys(
    sites,
    ["projectId", "liveUrl"],
    "release.connectedSystems.sites",
    failures
  );
  if (github.repository !== repository2 || github.branch !== "main") {
    failures.push(
      "release GitHub system must match the ledger repository and main branch."
    );
  }
  if (typeof github.pullRequestNumber !== "number" || !Number.isInteger(github.pullRequestNumber) || github.pullRequestNumber < 1) {
    failures.push(
      "release.connectedSystems.github.pullRequestNumber must be positive."
    );
  }
  const sourceBranch = stringAt(
    github.sourceBranch,
    "release.connectedSystems.github.sourceBranch",
    failures,
    3
  );
  if (!/^[A-Za-z0-9._/-]+$/.test(sourceBranch) || sourceBranch === "main") {
    failures.push(
      "release.connectedSystems.github.sourceBranch must be a non-main branch name."
    );
  }
  if (initialization && "operationId" in initialization) {
    const draft = {
      schemaVersion: 1,
      recordKind: "veroxa_successor_release_draft",
      releaseId,
      outcome: root2.outcome,
      acceptanceCriteria: root2.acceptanceCriteria,
      pullRequestNumber: github.pullRequestNumber,
      sourceBranch
    };
    const expectedDraftSha256 = sha256(draft);
    if (initialization.draftSha256 !== expectedDraftSha256) {
      failures.push(
        "release initialization receipt does not bind the current release draft fields."
      );
    }
    const expectedInitializationKey = sha256({
      draft,
      expectedCandidateHead: initialization.seedCandidateHead,
      expectedBaseHead: initialization.seedBaseHead
    });
    if (initialization.initializationKey !== expectedInitializationKey) {
      failures.push(
        "release initialization receipt does not bind its exact draft candidate and base heads."
      );
    }
    if (initialization.predecessorReleaseId === releaseId) {
      failures.push(
        "release initialization receipt cannot name the successor as its predecessor."
      );
    }
  }
  stringAt(
    supabase.projectId,
    "release.connectedSystems.supabase.projectId",
    failures,
    10
  );
  if (supabase.projectId !== "mwqkhsvdezeykdpqhqec") {
    failures.push(
      "release Supabase projectId drifted from connected production."
    );
  }
  if (supabase.plan !== "pro")
    failures.push("release Supabase plan must remain pro.");
  const liveUrl = stringAt(
    sites.liveUrl,
    "release.connectedSystems.sites.liveUrl",
    failures
  );
  if (!liveUrl.startsWith("https://")) {
    failures.push("release Sites liveUrl must use HTTPS.");
  }
  stringAt(
    sites.projectId,
    "release.connectedSystems.sites.projectId",
    failures,
    10
  );
  if (sites.projectId !== "appgprj_6a53d07c7c28819182801cf35dfd30de" || liveUrl !== "https://veroxasystems.com") {
    failures.push(
      "release Sites project or live URL drifted from connected production."
    );
  }
  const review = objectAt(root2.review, "release.review", failures);
  expectExactKeys(
    review,
    [
      "required",
      "route",
      "copilotQuotaAvailable",
      "exactHeadRequired",
      "materialFixRequiresFreshReview"
    ],
    "release.review",
    failures
  );
  const copilotQuotaAvailable = booleanAt(
    review.copilotQuotaAvailable,
    "release.review.copilotQuotaAvailable",
    failures
  );
  if (booleanAt(review.required, "release.review.required", failures) !== true || review.route !== "independent_agent" && review.route !== "copilot" || booleanAt(
    review.exactHeadRequired,
    "release.review.exactHeadRequired",
    failures
  ) !== true || booleanAt(
    review.materialFixRequiresFreshReview,
    "release.review.materialFixRequiresFreshReview",
    failures
  ) !== true) {
    failures.push(
      "release.review must preserve an approved exact-head review route."
    );
  }
  if (copilotQuotaAvailable === false && review.route !== "independent_agent" || copilotQuotaAvailable === true && review.route !== "copilot") {
    failures.push(
      "release.review route must match the recorded Copilot quota state."
    );
  }
  const controller = objectAt(
    root2.controllerAuthority,
    "release.controllerAuthority",
    failures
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
      "controllerRequiredAfterMerge"
    ],
    "release.controllerAuthority",
    failures
  );
  if (controller.workflowPath !== ".github/workflows/release-controller.yml" || controller.workflowName !== "Release Controller" || controller.dispatcherLogin !== "farazmunirgohar-vxa" || controller.dispatcherId !== 287048686 || controller.commentAuthorLogin !== "github-actions[bot]" || controller.commentAuthorId !== 41898282 || controller.commentAuthorType !== "Bot" || controller.requestMarker !== "veroxa-controller-request:v1" || controller.provenanceEvidenceKind !== "controller_operation" || controller.provenanceArtifactPrefix !== "veroxa-controller-operation-v1" || controller.bootstrapOwnerEventsAllowedThroughMerge !== (root2.schemaVersion === 1) || controller.controllerRequiredAfterMerge !== true) {
    failures.push(
      "release.controllerAuthority must pin the reviewed owner-dispatched GitHub Actions controller and post-merge cutover."
    );
  }
  if (root2.schemaVersion === 2 && initialization?.state === "initialized" && authority.durableCheckpointHighWater === null) {
    failures.push(
      "an initialized v2 release must record its first durable checkpoint; only seed_pending may use null."
    );
  }
  if (root2.schemaVersion === 2 && !initialization) {
    failures.push("a v2 release requires a typed initialization record.");
  }
  const roles = objectAt(
    root2.authorityContract,
    "release.authorityContract",
    failures
  );
  expectExactKeys(
    roles,
    [
      "momoOwnerAccount",
      "momoOwnerEvidenceClass",
      "clientCanConfirmRestaurantTruth",
      "teamCanConfirmRestaurantTruth",
      "adminUiAuthorized",
      "mediaUploadDependsOnConnectedPlatforms"
    ],
    "release.authorityContract",
    failures
  );
  if (roles.momoOwnerAccount !== "faraz.munir.gohar@icloud.com" || roles.momoOwnerEvidenceClass !== "real_owner" || roles.clientCanConfirmRestaurantTruth !== true || roles.teamCanConfirmRestaurantTruth !== false || roles.adminUiAuthorized !== false || roles.mediaUploadDependsOnConnectedPlatforms !== false) {
    failures.push(
      "release.authorityContract weakens or misstates the active role boundary."
    );
  }
  const locks = objectAt(
    root2.externalActionLocks,
    "release.externalActionLocks",
    failures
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
      "advertising"
    ],
    "release.externalActionLocks",
    failures
  );
  for (const [name, allowed] of Object.entries(locks)) {
    if (allowed !== false)
      failures.push(`release.externalActionLocks.${name} must remain false.`);
  }
  const evidence = objectAt(
    root2.evidencePolicy,
    "release.evidencePolicy",
    failures
  );
  expectExactKeys(
    evidence,
    [
      "connectedReadbackOutranksRepositorySnapshots",
      "sourceIntentIsNotProductionEvidence",
      "failedAttemptsRemainInLedger",
      "unchangedPlatformsRequireReadback",
      "secretsAndPrivatePayloadsForbidden",
      "ledgerTailBoundIntoAttestation"
    ],
    "release.evidencePolicy",
    failures
  );
  for (const [name, enabled] of Object.entries(evidence)) {
    if (enabled !== true)
      failures.push(`release.evidencePolicy.${name} must remain true.`);
  }
  if (failures.length > 0) {
    throw new Error(`Invalid release contract:
- ${failures.join("\n- ")}`);
  }
  return value;
}
function validateReleaseTransition(from, to, status) {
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
  const isReviewedReset = from === "reviewed" && to === "built" && status === "WORKING";
  if (!isReviewedReset && (toIndex < fromIndex || toIndex > fromIndex + 1)) {
    throw new Error(`Invalid release transition: ${from} -> ${to}.`);
  }
  if (status === "BLOCKED" && to !== from) {
    throw new Error(
      "BLOCKED status must record a failure at the current gate."
    );
  }
  if (to === "live_verified" && !(from === "live_verified" && (status === "BLOCKED" || status === "LIVE_VERIFIED") || from !== "live_verified" && status === "LIVE_VERIFIED")) {
    throw new Error(
      "The live_verified gate requires LIVE_VERIFIED status except for a same-gate blocker."
    );
  }
  if (to === "closed" && status !== "CLOSED") {
    throw new Error("The closed gate requires CLOSED status.");
  }
  if (toIndex < releaseStages.indexOf("live_verified") && (status === "LIVE_VERIFIED" || status === "CLOSED")) {
    throw new Error(`${status} cannot be used before the live_verified gate.`);
  }
}

// scripts/src/release-ledger.ts
var releaseEventMarker = "veroxa-release-transition:v1";
var releaseLedgerMarker = "veroxa-release-ledger:v1";
var successorLedgerInitializationMarker = "veroxa-successor-release-initialization:v1";
var isObject2 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var exactKeys = (object, expected, path) => {
  const expectedSet = new Set(expected);
  for (const key of Object.keys(object)) {
    if (!expectedSet.has(key))
      throw new Error(`${path}.${key} is not supported.`);
  }
  for (const key of expected) {
    if (!(key in object)) throw new Error(`${path}.${key} is required.`);
  }
};
var requiredString = (value, path, minLength = 1) => {
  if (typeof value !== "string" || value.trim().length < minLength) {
    throw new Error(
      `${path} must be a string of at least ${minLength} characters.`
    );
  }
  return value;
};
var sha256Pattern = /^[a-f0-9]{64}$/;
var commitPattern = /^[a-f0-9]{40}$/;
var stableJsonValue2 = (value) => {
  if (Array.isArray(value)) return value.map(stableJsonValue2);
  if (!isObject2(value)) return value;
  return Object.fromEntries(
    Object.keys(value).sort().map((key) => [key, stableJsonValue2(value[key])])
  );
};
var stableJson2 = (value) => JSON.stringify(stableJsonValue2(value));
var releaseEventSha256 = (event) => createHash2("sha256").update(stableJson2(event)).digest("hex");
function controllerOperationEvidence(contract, event) {
  const matching = event.evidence.filter(
    (item) => item.kind === contract.controllerAuthority.provenanceEvidenceKind
  );
  if (matching.length !== 1) {
    throw new Error(
      `release event ${event.sequence} must contain exactly one controller provenance record.`
    );
  }
  const evidence = matching[0];
  const escapedRepository = contract.mutableStateAuthority.repository.replace(
    /[.*+?^${}()|[\]\\]/gu,
    "\\$&"
  );
  if (!evidence.digest || !sha256Pattern.test(evidence.digest) || !new RegExp(
    `^https://github\\.com/${escapedRepository}/actions/runs/[1-9][0-9]*/attempts/[1-9][0-9]*$`,
    "u"
  ).test(evidence.url)) {
    throw new Error(
      `release event ${event.sequence} controller provenance is malformed.`
    );
  }
  return evidence;
}
function parseReleaseLedgerTailCommitment(value) {
  if (!isObject2(value))
    throw new Error("release ledger tail must be an object.");
  exactKeys(
    value,
    [
      "schemaVersion",
      "recordKind",
      "releaseId",
      "issueNumber",
      "eventCount",
      "finalCommentId",
      "finalEventSha256",
      "candidateHead",
      "mergeCommit",
      "currentGate",
      "status"
    ],
    "releaseLedgerTail"
  );
  if (value.schemaVersion !== 1) {
    throw new Error("releaseLedgerTail.schemaVersion must be 1.");
  }
  if (value.recordKind !== "veroxa_release_ledger_tail") {
    throw new Error(
      "releaseLedgerTail.recordKind must be veroxa_release_ledger_tail."
    );
  }
  const releaseId = requiredString(
    value.releaseId,
    "releaseLedgerTail.releaseId",
    3
  );
  for (const [field, fieldValue] of [
    ["issueNumber", value.issueNumber],
    ["eventCount", value.eventCount],
    ["finalCommentId", value.finalCommentId]
  ]) {
    if (typeof fieldValue !== "number" || !Number.isInteger(fieldValue) || fieldValue < 1) {
      throw new Error(`releaseLedgerTail.${field} must be a positive integer.`);
    }
  }
  if (typeof value.finalEventSha256 !== "string" || !sha256Pattern.test(value.finalEventSha256)) {
    throw new Error(
      "releaseLedgerTail.finalEventSha256 must be a lowercase SHA-256 digest."
    );
  }
  if (value.candidateHead !== null && (typeof value.candidateHead !== "string" || !commitPattern.test(value.candidateHead))) {
    throw new Error(
      "releaseLedgerTail.candidateHead must be null or a lowercase 40-character commit."
    );
  }
  if (value.mergeCommit !== null && (typeof value.mergeCommit !== "string" || !commitPattern.test(value.mergeCommit))) {
    throw new Error(
      "releaseLedgerTail.mergeCommit must be null or a lowercase 40-character commit."
    );
  }
  if (!isReleaseStage(value.currentGate)) {
    throw new Error("releaseLedgerTail.currentGate is invalid.");
  }
  if (!isReleaseStatus(value.status)) {
    throw new Error("releaseLedgerTail.status is invalid.");
  }
  return {
    schemaVersion: 1,
    recordKind: "veroxa_release_ledger_tail",
    releaseId,
    issueNumber: value.issueNumber,
    eventCount: value.eventCount,
    finalCommentId: value.finalCommentId,
    finalEventSha256: value.finalEventSha256,
    candidateHead: value.candidateHead,
    mergeCommit: value.mergeCommit,
    currentGate: value.currentGate,
    status: value.status
  };
}
var createReleaseLedgerTailCommitment = (contract, state) => ({
  schemaVersion: 1,
  recordKind: "veroxa_release_ledger_tail",
  releaseId: contract.releaseId,
  issueNumber: contract.mutableStateAuthority.issueNumber,
  eventCount: state.eventCount,
  finalCommentId: state.lastEventCommentId,
  finalEventSha256: state.lastEventSha256,
  candidateHead: state.candidateHead,
  mergeCommit: state.mergeCommit,
  currentGate: state.currentGate,
  status: state.status
});
var requiredEvidence = {
  planned: ["release_contract", "connected_baseline"],
  built: ["candidate_head", "build_validation"],
  reviewed: ["independent_review", "hosted_workflows"],
  merged: ["merge_commit"],
  database_applied: ["supabase_readback"],
  site_deployed: ["sites_deployment"],
  live_verified: ["live_readback", "role_lock_verification"],
  closed: ["closeout_summary"]
};
var renderedSuccessorLedgerBody = (contract) => {
  if (!hasReleaseInitializationReceipt(contract)) {
    throw new Error("only a receipt-bound successor has a rendered successor ledger.");
  }
  return [
    `<!-- ${releaseLedgerMarker} -->`,
    `<!-- ${successorLedgerInitializationMarker} ${contract.initialization.initializationKey} -->`,
    "",
    "# Release ledger",
    "",
    `- Release ID: \`${contract.releaseId}\``,
    `- Outcome: ${contract.outcome}`,
    "- Contract: `artifacts/veroxa/docs/release/CURRENT_RELEASE.json`",
    "- Transition protocol: append-only structured issue comments",
    "",
    "This body is immutable release context. Mutable release state exists only in controller-authored transition comments.",
    "",
    "## Acceptance criteria",
    "",
    ...contract.acceptanceCriteria.map((criterion) => `- ${criterion}`)
  ].join("\n");
};
var recoveryEvidence = {
  planned: ["recovery_validation"],
  built: ["candidate_head", "fix_validation"],
  reviewed: ["independent_review", "hosted_workflows"],
  merged: ["merge_commit"],
  database_applied: ["supabase_readback"],
  site_deployed: ["sites_deployment"],
  live_verified: ["live_readback", "role_lock_verification"],
  closed: ["closeout_summary"]
};
function parseReleaseEvent(value) {
  if (!isObject2(value)) throw new Error("release event must be an object.");
  exactKeys(
    value,
    [
      "schemaVersion",
      "recordKind",
      "releaseId",
      "sequence",
      "from",
      "to",
      "status",
      "candidateHead",
      "occurredAt",
      "previousEventSha256",
      "evidence",
      "blocker"
    ],
    "releaseEvent"
  );
  if (value.schemaVersion !== 1)
    throw new Error("releaseEvent.schemaVersion must be 1.");
  if (value.recordKind !== "veroxa_release_transition") {
    throw new Error(
      "releaseEvent.recordKind must be veroxa_release_transition."
    );
  }
  const releaseId = requiredString(
    value.releaseId,
    "releaseEvent.releaseId",
    3
  );
  if (!/^[a-z0-9][a-z0-9-]{2,80}$/.test(releaseId)) {
    throw new Error("releaseEvent.releaseId must be lowercase kebab-case.");
  }
  if (typeof value.sequence !== "number" || !Number.isInteger(value.sequence) || value.sequence < 0) {
    throw new Error("releaseEvent.sequence must be a non-negative integer.");
  }
  if (value.from !== null && !isReleaseStage(value.from)) {
    throw new Error("releaseEvent.from must be null or a valid release stage.");
  }
  if (!isReleaseStage(value.to))
    throw new Error("releaseEvent.to is not a valid release stage.");
  if (!isReleaseStatus(value.status)) {
    throw new Error("releaseEvent.status is not a valid release status.");
  }
  if (value.candidateHead !== null) {
    if (typeof value.candidateHead !== "string" || !commitPattern.test(value.candidateHead)) {
      throw new Error(
        "releaseEvent.candidateHead must be null or a lowercase 40-character commit."
      );
    }
  }
  const occurredAt = requiredString(
    value.occurredAt,
    "releaseEvent.occurredAt"
  );
  if (Number.isNaN(Date.parse(occurredAt))) {
    throw new Error("releaseEvent.occurredAt must be an ISO-8601 timestamp.");
  }
  if (value.previousEventSha256 !== null) {
    if (typeof value.previousEventSha256 !== "string" || !sha256Pattern.test(value.previousEventSha256)) {
      throw new Error(
        "releaseEvent.previousEventSha256 must be null or a lowercase SHA-256 digest."
      );
    }
  }
  if (!Array.isArray(value.evidence) || value.evidence.length === 0) {
    throw new Error(
      "releaseEvent.evidence must contain at least one evidence item."
    );
  }
  const evidence = value.evidence.map((item, index) => {
    if (!isObject2(item))
      throw new Error(`releaseEvent.evidence[${index}] must be an object.`);
    exactKeys(
      item,
      ["kind", "url", "description", "digest"],
      `releaseEvent.evidence[${index}]`
    );
    const kind = requiredString(
      item.kind,
      `releaseEvent.evidence[${index}].kind`,
      3
    );
    const url = requiredString(
      item.url,
      `releaseEvent.evidence[${index}].url`,
      10
    );
    if (!url.startsWith("https://")) {
      throw new Error(`releaseEvent.evidence[${index}].url must use HTTPS.`);
    }
    const description = requiredString(
      item.description,
      `releaseEvent.evidence[${index}].description`,
      10
    );
    if (item.digest !== null) {
      if (typeof item.digest !== "string" || !sha256Pattern.test(item.digest)) {
        throw new Error(
          `releaseEvent.evidence[${index}].digest must be null or a lowercase SHA-256 digest.`
        );
      }
    }
    return { kind, url, description, digest: item.digest };
  });
  if (new Set(evidence.map((item) => item.kind)).size !== evidence.length) {
    throw new Error(
      "releaseEvent.evidence kinds must be unique within an event."
    );
  }
  let blocker = null;
  if (value.blocker !== null) {
    if (!isObject2(value.blocker))
      throw new Error("releaseEvent.blocker must be null or an object.");
    exactKeys(
      value.blocker,
      ["summary", "nextSafeAction"],
      "releaseEvent.blocker"
    );
    blocker = {
      summary: requiredString(
        value.blocker.summary,
        "releaseEvent.blocker.summary",
        10
      ),
      nextSafeAction: requiredString(
        value.blocker.nextSafeAction,
        "releaseEvent.blocker.nextSafeAction",
        10
      )
    };
  }
  if (value.status === "BLOCKED" !== (blocker !== null)) {
    throw new Error(
      "BLOCKED events require a blocker, and other statuses forbid one."
    );
  }
  return {
    schemaVersion: 1,
    recordKind: "veroxa_release_transition",
    releaseId,
    sequence: value.sequence,
    from: value.from,
    to: value.to,
    status: value.status,
    candidateHead: value.candidateHead,
    occurredAt,
    previousEventSha256: value.previousEventSha256,
    evidence,
    blocker
  };
}
function formatReleaseEventComment(event) {
  const parsed = parseReleaseEvent(event);
  return `<!-- ${releaseEventMarker}
${JSON.stringify(parsed, null, 2)}
-->`;
}
function parseReleaseEventComment(body) {
  const match = body.match(
    /^<!-- veroxa-release-transition:v1\s*\n([\s\S]*?)\n-->\s*$/
  );
  if (!match?.[1]) {
    throw new Error(
      "transition comment must contain only one v1 structured event block."
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(match[1]);
  } catch {
    throw new Error("transition comment contains malformed JSON.");
  }
  return parseReleaseEvent(parsed);
}
var evidenceKinds = (event) => new Set(event.evidence.map((item) => item.kind));
var requireEvidenceKinds = (event, kinds) => {
  const present = evidenceKinds(event);
  for (const kind of kinds) {
    if (!present.has(kind)) {
      throw new Error(
        `release event ${event.sequence} is missing ${kind} evidence.`
      );
    }
  }
};
var mergeCommitFromEvent = (event, repository2) => {
  const evidence = event.evidence.find((item) => item.kind === "merge_commit");
  if (!evidence) {
    throw new Error(
      `release event ${event.sequence} is missing typed merge_commit evidence.`
    );
  }
  const prefix = `https://github.com/${repository2}/commit/`;
  if (!evidence.url.startsWith(prefix)) {
    throw new Error(
      `release event ${event.sequence} merge_commit evidence must use the canonical commit URL.`
    );
  }
  const commit = evidence.url.slice(prefix.length);
  if (!commitPattern.test(commit)) {
    throw new Error(
      `release event ${event.sequence} merge_commit evidence must bind an exact commit.`
    );
  }
  return commit;
};
var assertPrefixAnchor = (points, anchor, label) => {
  if (!Number.isInteger(anchor.eventCount) || anchor.eventCount < 1 || !Number.isInteger(anchor.finalCommentId) || anchor.finalCommentId < 1 || !sha256Pattern.test(anchor.finalEventSha256)) {
    throw new Error(`${label} is malformed.`);
  }
  const point = points[anchor.eventCount - 1];
  if (!point || point.finalCommentId !== anchor.finalCommentId || point.finalEventSha256 !== anchor.finalEventSha256) {
    throw new Error(
      `${label} is not an immutable prefix of the live release ledger.`
    );
  }
  return point;
};
var assertTailPrefix = (contract, points, value) => {
  const tail = parseReleaseLedgerTailCommitment(value);
  if (tail.releaseId !== contract.releaseId || tail.issueNumber !== contract.mutableStateAuthority.issueNumber) {
    throw new Error(
      "prior release ledger checkpoint belongs to a different release authority."
    );
  }
  const point = assertPrefixAnchor(
    points,
    tail,
    "prior release ledger checkpoint"
  );
  const expected = {
    schemaVersion: 1,
    recordKind: "veroxa_release_ledger_tail",
    releaseId: contract.releaseId,
    issueNumber: contract.mutableStateAuthority.issueNumber,
    eventCount: point.eventCount,
    finalCommentId: point.finalCommentId,
    finalEventSha256: point.finalEventSha256,
    candidateHead: point.candidateHead,
    mergeCommit: point.mergeCommit,
    currentGate: point.currentGate,
    status: point.status
  };
  if (stableJson2(tail) !== stableJson2(expected)) {
    throw new Error(
      "prior release ledger checkpoint metadata does not match its live prefix."
    );
  }
};
function validateReleaseLedger(contract, issue, comments, expectedCandidateHead = null, expectedTail = null, requiredPrefixTail = null) {
  const authority = contract.mutableStateAuthority;
  if (isVirginReleaseSeed(contract)) {
    throw new Error(
      "a virgin v2 seed has no live ledger; only initialize_release may consume it."
    );
  }
  if (authority.eventMarker !== releaseEventMarker) {
    throw new Error(
      "release contract event marker does not match the v1 ledger parser."
    );
  }
  if (issue.number !== authority.issueNumber || issue.url !== authority.url) {
    throw new Error(
      "GitHub issue identity does not match the release contract."
    );
  }
  const expectedOwner = authority.repository.split("/")[0];
  const issueOwnedByPinnedController = issue.authorLogin === contract.controllerAuthority.commentAuthorLogin && issue.authorId === contract.controllerAuthority.commentAuthorId && issue.authorType === contract.controllerAuthority.commentAuthorType;
  if (contract.schemaVersion === 1 && issue.authorLogin !== expectedOwner || contract.schemaVersion === 2 && !issueOwnedByPinnedController) {
    throw new Error(
      contract.schemaVersion === 2 ? "a v2 release ledger issue must be created by the pinned controller bot." : "release ledger issue must be owned by the canonical repository owner."
    );
  }
  if (!issue.locked) {
    throw new Error(
      "release ledger issue must remain locked against public comments."
    );
  }
  const liveIssueBodySha256 = createHash2("sha256").update(issue.body, "utf8").digest("hex");
  if (liveIssueBodySha256 !== authority.issueBodySha256) {
    throw new Error(
      "release ledger issue body does not match its immutable contract digest."
    );
  }
  if (!issue.body.includes(`<!-- ${releaseLedgerMarker} -->`)) {
    throw new Error(
      "release ledger issue body is missing its immutable protocol marker."
    );
  }
  if (!issue.body.includes(`Release ID: \`${contract.releaseId}\``)) {
    throw new Error(
      "release ledger issue body does not match the contract release ID."
    );
  }
  if (hasReleaseInitializationReceipt(contract) && issue.body !== renderedSuccessorLedgerBody(contract)) {
    throw new Error(
      "materialized successor contract does not bind its exact controller-rendered ledger issue."
    );
  }
  if (/^\s*(?:[-*]\s*)?(?:Status|Release status|Current gate|Next gate|Blocker)\s*:/im.test(
    issue.body
  )) {
    throw new Error(
      "release ledger issue body must not duplicate mutable event state."
    );
  }
  const markerComments = comments.filter(
    (comment) => comment.body.includes(releaseEventMarker)
  );
  const eventComments = [];
  for (const comment of markerComments) {
    const isOwner = comment.authorLogin === expectedOwner;
    const isController = comment.authorLogin === authority.repository.split("/")[0] ? false : comment.authorLogin === contract.controllerAuthority.commentAuthorLogin && comment.authorId === contract.controllerAuthority.commentAuthorId && comment.authorType === contract.controllerAuthority.commentAuthorType;
    if (!isOwner && !isController) continue;
    const event = parseReleaseEventComment(comment.body);
    if (isOwner) {
      const ownerBootstrapAllowed = !contract.controllerAuthority.controllerRequiredAfterMerge || contract.controllerAuthority.bootstrapOwnerEventsAllowedThroughMerge && releaseStages.indexOf(event.to) <= releaseStages.indexOf("merged") && (event.from === null || releaseStages.indexOf(event.from) < releaseStages.indexOf("merged"));
      if (!ownerBootstrapAllowed) {
        throw new Error(
          `release event ${event.sequence} requires the pinned post-merge controller identity.`
        );
      }
    } else {
      controllerOperationEvidence(contract, event);
    }
    eventComments.push(comment);
  }
  eventComments.sort((left, right) => left.id - right.id);
  if (eventComments.length === 0)
    throw new Error("release ledger has no transition events.");
  let previousEvent = null;
  let previousHash = null;
  let previousCreatedAt = 0;
  let currentCandidate = null;
  let mergeCommit = null;
  const points = [];
  for (let index = 0; index < eventComments.length; index += 1) {
    const comment = eventComments[index];
    if (!comment) throw new Error("release ledger event indexing failed.");
    if (comment.createdAt !== comment.updatedAt) {
      throw new Error(
        `release event comment ${comment.id} was rewritten after creation.`
      );
    }
    const createdAt = Date.parse(comment.createdAt);
    if (Number.isNaN(createdAt) || createdAt < previousCreatedAt) {
      throw new Error(
        `release event comment ${comment.id} has an invalid timestamp order.`
      );
    }
    const event = parseReleaseEventComment(comment.body);
    if (event.releaseId !== contract.releaseId) {
      throw new Error(
        `release event ${event.sequence} belongs to the wrong release.`
      );
    }
    if (event.sequence !== index) {
      throw new Error(
        `release event sequence fork or gap at comment ${comment.id}.`
      );
    }
    const occurredAt = Date.parse(event.occurredAt);
    if (Math.abs(occurredAt - createdAt) > 5 * 60 * 1e3) {
      throw new Error(
        `release event ${event.sequence} timestamp is not bound to its comment.`
      );
    }
    if (index === 0) {
      if (comment.id !== authority.genesisCommentId || event.from !== null || event.to !== "planned" || event.previousEventSha256 !== null) {
        throw new Error(
          "release ledger genesis does not match its immutable contract anchor."
        );
      }
      const genesisHash = releaseEventSha256(event);
      if (genesisHash !== authority.genesisEventSha256) {
        throw new Error(
          "release ledger genesis hash does not match its immutable contract anchor."
        );
      }
      if (hasReleaseInitializationReceipt(contract)) {
        const initialization = contract.initialization;
        const operation = controllerOperationEvidence(contract, event);
        const contractEvidence = event.evidence.find(
          (item) => item.kind === "release_contract"
        );
        const baselineEvidence = event.evidence.find(
          (item) => item.kind === "connected_baseline"
        );
        if (event.evidence.length !== 3 || operation.digest !== initialization.operationId || operation.url !== `https://github.com/${authority.repository}/actions/runs/${initialization.controllerRunId}/attempts/${initialization.controllerRunAttempt}` || contractEvidence?.url !== `https://github.com/${authority.repository}/blob/${initialization.seedCandidateHead}/artifacts/veroxa/docs/release/CURRENT_RELEASE.json` || baselineEvidence?.url !== `https://github.com/${authority.repository}/issues/${initialization.predecessorIssueNumber}`) {
          throw new Error(
            "receipt-bound successor genesis does not match its immutable controller receipt."
          );
        }
      }
    } else {
      if (!previousEvent || !previousHash)
        throw new Error("release ledger chain state is missing.");
      if (previousEvent.to === "closed") {
        throw new Error(
          "the closed gate is terminal; later events require a new release."
        );
      }
      if (event.from !== previousEvent.to) {
        throw new Error(
          `release event ${event.sequence} does not continue the prior gate.`
        );
      }
      if (event.previousEventSha256 !== previousHash) {
        throw new Error(
          `release event ${event.sequence} forks or breaks the hash chain.`
        );
      }
      validateReleaseTransition(event.from, event.to, event.status);
      const isSameGate = event.from === event.to;
      const isBlockedRecord = isSameGate && event.status === "BLOCKED";
      const isRecovery = isSameGate && previousEvent.status === "BLOCKED" && (event.to === "live_verified" && event.status === "LIVE_VERIFIED" || event.to !== "live_verified" && event.status === "WORKING");
      const isReviewedReset = previousEvent.status === "BLOCKED" && event.from === "reviewed" && event.to === "built" && event.status === "WORKING";
      if (previousEvent.status === "BLOCKED" && !isBlockedRecord && !isRecovery && !isReviewedReset) {
        throw new Error(
          `release event ${event.sequence} cannot advance a BLOCKED gate before its required recovery.`
        );
      }
      if (isSameGate) {
        if (!isBlockedRecord && !isRecovery) {
          throw new Error(
            `release event ${event.sequence} is an unsupported same-gate rewrite.`
          );
        }
      }
    }
    if (event.sequence === 0) {
      if (event.status !== "WORKING")
        throw new Error("release genesis must start WORKING.");
      requireEvidenceKinds(event, requiredEvidence.planned);
    } else if (event.status === "BLOCKED") {
      requireEvidenceKinds(event, ["failure_record"]);
    } else if (event.from === "reviewed" && event.to === "built") {
      requireEvidenceKinds(event, [
        "candidate_head",
        "fix_validation",
        "review_reset"
      ]);
      if (previousEvent?.status !== "BLOCKED") {
        throw new Error(
          "reviewed-to-built reset requires a preceding reviewed blocker."
        );
      }
      if (event.candidateHead === currentCandidate) {
        throw new Error(
          "reviewed-to-built reset must bind a replacement candidate head."
        );
      }
    } else if (event.from === event.to) {
      requireEvidenceKinds(event, recoveryEvidence[event.to]);
    } else {
      requireEvidenceKinds(event, requiredEvidence[event.to]);
    }
    if (event.from === "reviewed" && event.to === "merged") {
      mergeCommit = mergeCommitFromEvent(event, authority.repository);
    } else if (event.from === "merged" && event.to === "merged" && event.status === "WORKING") {
      const recoveredMergeCommit = mergeCommitFromEvent(
        event,
        authority.repository
      );
      if (!mergeCommit || recoveredMergeCommit !== mergeCommit) {
        throw new Error(
          `release event ${event.sequence} changed typed merge evidence during recovery.`
        );
      }
    }
    if (event.to === "planned") {
      if (event.candidateHead !== null) {
        throw new Error("planned events must not claim a candidate head.");
      }
    } else if (event.candidateHead === null) {
      throw new Error(
        `release event ${event.sequence} must bind an exact candidate head.`
      );
    }
    if (currentCandidate && event.candidateHead && event.candidateHead !== currentCandidate) {
      const allowedReplacement = (event.from === "built" && event.to === "built" || event.from === "reviewed" && event.to === "built") && event.status === "WORKING" && previousEvent?.status === "BLOCKED";
      if (!allowedReplacement) {
        throw new Error(
          `release event ${event.sequence} changed the candidate outside blocked recovery.`
        );
      }
    }
    if (event.candidateHead) currentCandidate = event.candidateHead;
    const eventHash = releaseEventSha256(event);
    points.push({
      eventCount: index + 1,
      finalCommentId: comment.id,
      finalEventSha256: eventHash,
      candidateHead: currentCandidate,
      mergeCommit,
      currentGate: event.to,
      status: event.status
    });
    previousEvent = event;
    previousHash = eventHash;
    previousCreatedAt = createdAt;
  }
  if (!previousEvent || !previousHash)
    throw new Error("release ledger did not derive a current state.");
  assertPrefixAnchor(
    points,
    authority.durablePrefixAnchor,
    "contract durable prefix anchor"
  );
  if (requiredPrefixTail) {
    assertTailPrefix(contract, points, requiredPrefixTail);
  }
  if (expectedCandidateHead !== null) {
    if (!commitPattern.test(expectedCandidateHead)) {
      throw new Error("expected candidate head is malformed.");
    }
    if (currentCandidate !== expectedCandidateHead) {
      throw new Error(
        "live ledger candidate head does not match the pull-request head."
      );
    }
  }
  const shouldBeClosed = previousEvent.to === "closed" && previousEvent.status === "CLOSED";
  if (issue.state === "closed" !== shouldBeClosed) {
    throw new Error(
      "GitHub issue state does not match the terminal ledger event."
    );
  }
  const state = {
    currentGate: previousEvent.to,
    status: previousEvent.status,
    candidateHead: currentCandidate,
    mergeCommit,
    eventCount: eventComments.length,
    lastEventCommentId: eventComments[eventComments.length - 1].id,
    lastEventSha256: previousHash,
    lastEvent: previousEvent,
    lastEventAuthorLogin: eventComments[eventComments.length - 1].authorLogin,
    ignoredUntrustedMarkerComments: markerComments.length - eventComments.length
  };
  if (expectedTail) {
    const parsedExpected = parseReleaseLedgerTailCommitment(expectedTail);
    const actualTail = createReleaseLedgerTailCommitment(contract, state);
    if (stableJson2(parsedExpected) !== stableJson2(actualTail)) {
      throw new Error(
        "live ledger tail does not match the immutable expected tail commitment."
      );
    }
  }
  return state;
}

// scripts/src/successor-release-initialization.ts
var digestPattern = /^[a-f0-9]{64}$/;
var commitPattern2 = /^[a-f0-9]{40}$/;
var isObject3 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var exactKeys2 = (value, expected, path) => {
  const allowed = new Set(expected);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new Error(`${path}.${key} is not supported.`);
  }
  for (const key of expected) {
    if (!(key in value)) throw new Error(`${path}.${key} is required.`);
  }
};
var stringAt2 = (value, path, minLength = 1) => {
  if (typeof value !== "string" || value.trim().length < minLength) {
    throw new Error(`${path} must be a non-empty string.`);
  }
  return value;
};
var positiveIntegerAt = (value, path) => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(`${path} must be a positive integer.`);
  }
  return value;
};
var digestAt = (value, path) => {
  const digest = stringAt2(value, path);
  if (!digestPattern.test(digest)) {
    throw new Error(`${path} must be a lowercase SHA-256 digest.`);
  }
  return digest;
};
var commitAt2 = (value, path) => {
  const commit = stringAt2(value, path);
  if (!commitPattern2.test(commit)) {
    throw new Error(`${path} must be a lowercase Git commit.`);
  }
  return commit;
};
var successorReleaseDraftSha256 = (draft) => createHash3("sha256").update(stableJson2(draft)).digest("hex");
var successorInitializationKey = (draft, expectedCandidateHead, expectedBaseHead) => createHash3("sha256").update(
  stableJson2({
    draft,
    expectedCandidateHead,
    expectedBaseHead
  })
).digest("hex");
function parseSuccessorReleaseDraft(value) {
  if (!isObject3(value)) throw new Error("successor release draft must be an object.");
  exactKeys2(
    value,
    [
      "schemaVersion",
      "recordKind",
      "releaseId",
      "outcome",
      "acceptanceCriteria",
      "pullRequestNumber",
      "sourceBranch"
    ],
    "successorReleaseDraft"
  );
  const releaseId = stringAt2(value.releaseId, "successorReleaseDraft.releaseId", 3);
  if (!/^[a-z0-9][a-z0-9-]{2,80}$/.test(releaseId)) {
    throw new Error("successorReleaseDraft.releaseId is invalid.");
  }
  if (value.schemaVersion !== 1 || value.recordKind !== "veroxa_successor_release_draft") {
    throw new Error("successor release draft identity is invalid.");
  }
  const outcome = stringAt2(value.outcome, "successorReleaseDraft.outcome", 20);
  if (!Array.isArray(value.acceptanceCriteria) || value.acceptanceCriteria.length < 3 || value.acceptanceCriteria.some(
    (criterion) => typeof criterion !== "string" || criterion.trim().length < 10
  ) || new Set(value.acceptanceCriteria).size !== value.acceptanceCriteria.length) {
    throw new Error(
      "successorReleaseDraft.acceptanceCriteria must contain unique measurable criteria."
    );
  }
  const pullRequestNumber = positiveIntegerAt(
    value.pullRequestNumber,
    "successorReleaseDraft.pullRequestNumber"
  );
  const sourceBranch = stringAt2(
    value.sourceBranch,
    "successorReleaseDraft.sourceBranch",
    3
  );
  if (!/^[A-Za-z0-9._/-]+$/.test(sourceBranch) || sourceBranch === "main") {
    throw new Error("successorReleaseDraft.sourceBranch is invalid.");
  }
  return {
    schemaVersion: 1,
    recordKind: "veroxa_successor_release_draft",
    releaseId,
    outcome,
    acceptanceCriteria: [...value.acceptanceCriteria],
    pullRequestNumber,
    sourceBranch
  };
}
function parseSuccessorReleaseInitializationReceipt(value) {
  if (!isObject3(value)) {
    throw new Error("successor release initialization receipt must be an object.");
  }
  exactKeys2(
    value,
    [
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
      "predecessorReleaseId",
      "predecessorIssueNumber",
      "predecessorTailSha256",
      "seedCandidateHead",
      "seedBaseHead"
    ],
    "successorReleaseInitialization"
  );
  if (value.schemaVersion !== 1 || value.recordKind !== "veroxa_release_initialization" || value.state !== "seed_pending") {
    throw new Error("successor release initialization receipt identity is invalid.");
  }
  return {
    schemaVersion: 1,
    recordKind: "veroxa_release_initialization",
    state: "seed_pending",
    initializationKey: digestAt(
      value.initializationKey,
      "successorReleaseInitialization.initializationKey"
    ),
    operationId: digestAt(value.operationId, "successorReleaseInitialization.operationId"),
    requestSha256: digestAt(
      value.requestSha256,
      "successorReleaseInitialization.requestSha256"
    ),
    draftSha256: digestAt(
      value.draftSha256,
      "successorReleaseInitialization.draftSha256"
    ),
    controllerRunId: positiveIntegerAt(
      value.controllerRunId,
      "successorReleaseInitialization.controllerRunId"
    ),
    controllerRunAttempt: positiveIntegerAt(
      value.controllerRunAttempt,
      "successorReleaseInitialization.controllerRunAttempt"
    ),
    controllerWorkflowSha: commitAt2(
      value.controllerWorkflowSha,
      "successorReleaseInitialization.controllerWorkflowSha"
    ),
    predecessorReleaseId: stringAt2(
      value.predecessorReleaseId,
      "successorReleaseInitialization.predecessorReleaseId",
      3
    ),
    predecessorIssueNumber: positiveIntegerAt(
      value.predecessorIssueNumber,
      "successorReleaseInitialization.predecessorIssueNumber"
    ),
    predecessorTailSha256: digestAt(
      value.predecessorTailSha256,
      "successorReleaseInitialization.predecessorTailSha256"
    ),
    seedCandidateHead: commitAt2(
      value.seedCandidateHead,
      "successorReleaseInitialization.seedCandidateHead"
    ),
    seedBaseHead: commitAt2(
      value.seedBaseHead,
      "successorReleaseInitialization.seedBaseHead"
    )
  };
}
var successorPredecessorTailSha256 = (tail) => createHash3("sha256").update(stableJson2(tail)).digest("hex");
var successorLedgerInitializationMarker2 = "veroxa-successor-release-initialization:v1";
var isTrustedSuccessorLedgerMarkerMatch = (value, initializationKey, trustedAuthor) => {
  if (!isObject3(value) || "pull_request" in value || typeof value.body !== "string") {
    return false;
  }
  const author = isObject3(value.user) ? value.user : null;
  const marker = `<!-- ${successorLedgerInitializationMarker2} ${initializationKey} -->`;
  return value.body.includes(marker) && author?.login === trustedAuthor.login && author.id === trustedAuthor.id && author.type === trustedAuthor.type;
};
var renderSuccessorReleaseLedgerBody = (draft, initializationKey) => [
  "<!-- veroxa-release-ledger:v1 -->",
  `<!-- ${successorLedgerInitializationMarker2} ${initializationKey} -->`,
  "",
  "# Release ledger",
  "",
  `- Release ID: \`${draft.releaseId}\``,
  `- Outcome: ${draft.outcome}`,
  "- Contract: `artifacts/veroxa/docs/release/CURRENT_RELEASE.json`",
  "- Transition protocol: append-only structured issue comments",
  "",
  "This body is immutable release context. Mutable release state exists only in controller-authored transition comments.",
  "",
  "## Acceptance criteria",
  "",
  ...draft.acceptanceCriteria.map((criterion) => `- ${criterion}`)
].join("\n");

// scripts/src/trusted-controller-comment-ingress.ts
var isObject4 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var stringAt3 = (value, path) => {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${path} is missing from the trusted controller event.`);
  }
  return value;
};
var positiveIntegerAt2 = (value, path) => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(`${path} must be a positive integer.`);
  }
  return value;
};
var parseOwnerControllerCommentEnvelope = (eventPayload, repositoryOwner2) => {
  if (!isObject4(eventPayload) || eventPayload.action !== "created") {
    throw new Error("trusted controller issue-comment action is invalid.");
  }
  const comment = isObject4(eventPayload.comment) ? eventPayload.comment : null;
  const issue = isObject4(eventPayload.issue) ? eventPayload.issue : null;
  const sender = isObject4(eventPayload.sender) ? eventPayload.sender : null;
  const commentUser = comment && isObject4(comment.user) ? comment.user : null;
  if (!comment || !issue || !sender || !commentUser || "pull_request" in issue || sender.login !== repositoryOwner2 || sender.id !== 287048686 || commentUser.login !== repositoryOwner2 || commentUser.id !== 287048686) {
    throw new Error("trusted controller request comment authority is invalid.");
  }
  const body = stringAt3(comment.body, "event.comment.body");
  const match = body.match(
    /^<!-- veroxa-controller-request:v1\s*\n([\s\S]*?)\n-->\s*$/u
  );
  if (!match?.[1]) {
    throw new Error("trusted controller request comment is not canonical.");
  }
  try {
    return {
      requestJson: JSON.parse(match[1]),
      issueNumber: positiveIntegerAt2(issue.number, "event.issue.number")
    };
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error("trusted controller request comment contains invalid JSON.");
    }
    throw error;
  }
};
var assertOwnerCommentRoute = (input) => {
  const { request: request2, issueNumber, predecessorContract, candidateContract } = input;
  if (request2.operation === "initialize_release") {
    if (issueNumber !== predecessorContract.mutableStateAuthority.issueNumber || request2.predecessorLedgerTail.releaseId !== predecessorContract.releaseId || request2.predecessorLedgerTail.issueNumber !== predecessorContract.mutableStateAuthority.issueNumber) {
      throw new Error(
        "initialize_release owner comment is not bound to the current predecessor ledger."
      );
    }
    return;
  }
  if (!candidateContract || candidateContract.releaseId !== request2.releaseId || candidateContract.connectedSystems.github.pullRequestNumber !== request2.pullRequestNumber || issueNumber !== candidateContract.mutableStateAuthority.issueNumber) {
    throw new Error(
      "owner controller comment is not bound to the exact candidate release ledger."
    );
  }
};

// scripts/src/release-checkpoint-continuity.ts
var isObject5 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
function normalizeSuccessfulWorkflowRun(value) {
  if (!isObject5(value)) throw new Error("workflow run must be an object.");
  const runRepository = isObject5(value.repository) ? value.repository : {};
  const headRepository = isObject5(value.head_repository) ? value.head_repository : {};
  if (typeof value.id !== "number" || typeof value.run_attempt !== "number" || typeof value.created_at !== "string" || typeof value.event !== "string" || typeof value.head_sha !== "string" || typeof value.path !== "string" || value.status !== "completed" || value.conclusion !== "success" || typeof runRepository.full_name !== "string" || typeof headRepository.full_name !== "string") {
    throw new Error("successful workflow run metadata is malformed.");
  }
  return {
    id: value.id,
    runAttempt: value.run_attempt,
    createdAt: value.created_at,
    event: value.event,
    headSha: value.head_sha,
    path: value.path,
    repository: runRepository.full_name,
    headRepository: headRepository.full_name
  };
}
function validateCheckpointArtifactMetadata(value, run, expectedName, pin) {
  if (!isObject5(value) || !isObject5(value.workflow_run)) {
    throw new Error(
      "durable release checkpoint artifact metadata is malformed."
    );
  }
  if (value.name !== expectedName || value.expired !== false || value.workflow_run.id !== run.id || value.workflow_run.head_sha !== run.headSha || typeof value.archive_download_url !== "string" || typeof value.digest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(value.digest) || typeof value.size_in_bytes !== "number" || value.size_in_bytes < 1 || value.size_in_bytes > 1e6 || pin !== null && (value.id !== pin.artifactId || value.digest !== pin.artifactDigest)) {
    throw new Error(
      "durable release checkpoint artifact identity, digest, expiry, or size is invalid."
    );
  }
  return {
    archiveDownloadUrl: value.archive_download_url,
    digest: value.digest
  };
}

// scripts/src/controller-operation-provenance.ts
var controllerOperationArtifactPrefix = "veroxa-controller-operation-v1";
var controllerOperationIntentFilename = "veroxa-controller-operation-intent.json";
var commitPattern3 = /^[a-f0-9]{40}$/;
var digestPattern2 = /^[a-f0-9]{64}$/;
var isObject6 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var exactKeys3 = (value, keys) => {
  const allowed = new Set(keys);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key))
      throw new Error(`controllerIntent.${key} is unsupported.`);
  }
  for (const key of keys) {
    if (!(key in value))
      throw new Error(`controllerIntent.${key} is required.`);
  }
};
var positiveInteger = (value, path) => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(`${path} must be a positive integer.`);
  }
  return value;
};
var digestAt2 = (value, path) => {
  if (typeof value !== "string" || !digestPattern2.test(value)) {
    throw new Error(`${path} must be a lowercase SHA-256 digest.`);
  }
  return value;
};
var commitAt3 = (value, path) => {
  if (typeof value !== "string" || !commitPattern3.test(value)) {
    throw new Error(`${path} must be a lowercase Git commit.`);
  }
  return value;
};
function parseControllerOperationIntent(value) {
  if (!isObject6(value)) {
    throw new Error("controller operation intent must be an object.");
  }
  exactKeys3(value, [
    "schemaVersion",
    "recordKind",
    "operationId",
    "requestSha256",
    "releaseId",
    "operation",
    "runId",
    "runAttempt",
    "workflowSha",
    "actorLogin",
    "actorId",
    "triggeringActorLogin",
    "expectedCandidateHead",
    "expectedBaseHead",
    "expectedLedgerTailSha256"
  ]);
  if (value.schemaVersion !== 1 || value.recordKind !== "veroxa_controller_operation_intent" || value.operation !== "append_event" && value.operation !== "merge" && value.operation !== "initialize_release" || value.actorLogin !== "farazmunirgohar-vxa" || value.actorId !== 287048686 || value.triggeringActorLogin !== "farazmunirgohar-vxa" || typeof value.releaseId !== "string" || value.releaseId.length < 3) {
    throw new Error("controller operation intent identity is invalid.");
  }
  return {
    schemaVersion: 1,
    recordKind: "veroxa_controller_operation_intent",
    operationId: digestAt2(value.operationId, "controllerIntent.operationId"),
    requestSha256: digestAt2(
      value.requestSha256,
      "controllerIntent.requestSha256"
    ),
    releaseId: value.releaseId,
    operation: value.operation,
    runId: positiveInteger(value.runId, "controllerIntent.runId"),
    runAttempt: positiveInteger(
      value.runAttempt,
      "controllerIntent.runAttempt"
    ),
    workflowSha: commitAt3(value.workflowSha, "controllerIntent.workflowSha"),
    actorLogin: "farazmunirgohar-vxa",
    actorId: 287048686,
    triggeringActorLogin: "farazmunirgohar-vxa",
    expectedCandidateHead: commitAt3(
      value.expectedCandidateHead,
      "controllerIntent.expectedCandidateHead"
    ),
    expectedBaseHead: commitAt3(
      value.expectedBaseHead,
      "controllerIntent.expectedBaseHead"
    ),
    expectedLedgerTailSha256: digestAt2(
      value.expectedLedgerTailSha256,
      "controllerIntent.expectedLedgerTailSha256"
    )
  };
}

// scripts/src/locked-ledger-comment.ts
var failure = (message, cause) => new Error(message, { cause });
var postLockedLedgerComment = async (operations) => {
  const relockAndAssert = async () => {
    let relockFailure = null;
    try {
      await operations.relock();
    } catch (error) {
      relockFailure = error;
    }
    try {
      await operations.assertLocked();
    } catch (error) {
      throw failure(
        "trusted controller could not prove the release ledger was relocked.",
        error
      );
    }
    if (relockFailure !== null) {
      console.warn(
        "trusted controller reconciled an ambiguous ledger relock with locked-state readback."
      );
    }
  };
  let unlockFailure = null;
  try {
    await operations.unlock();
  } catch (error) {
    unlockFailure = error;
  }
  if (unlockFailure !== null) {
    await relockAndAssert();
    throw failure(
      "trusted controller could not confirm the release ledger unlock; no comment was written.",
      unlockFailure
    );
  }
  let posted;
  let postCompleted = false;
  let postFailure = null;
  try {
    posted = await operations.post();
    postCompleted = true;
  } catch (error) {
    postFailure = error;
  }
  await relockAndAssert();
  if (postFailure !== null) {
    throw failure(
      "trusted controller ledger comment write did not complete.",
      postFailure
    );
  }
  if (!postCompleted) {
    throw new Error("trusted controller ledger comment result is missing.");
  }
  return posted;
};

// scripts/src/hosted-check-attestation.ts
var hostedCheckArtifactPrefix = "veroxa-hosted-check-attestation-v1";
var commitPattern4 = /^[a-f0-9]{40}$/;
var isObject7 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var exactKeys4 = (value, expected, path) => {
  const allowed = new Set(expected);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new Error(`${path}.${key} is unsupported.`);
  }
  for (const key of expected) {
    if (!(key in value)) throw new Error(`${path}.${key} is required.`);
  }
};
var positiveInteger2 = (value, path) => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(`${path} must be a positive integer.`);
  }
  return value;
};
var stringAt4 = (value, path) => {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${path} must be a non-empty string.`);
  }
  return value;
};
var commitAt4 = (value, path) => {
  const valueString = stringAt4(value, path);
  if (!commitPattern4.test(valueString)) {
    throw new Error(`${path} must be a lowercase Git commit.`);
  }
  return valueString;
};
var workflowPaths = {
  "Sites Verify": ".github/workflows/sites-verify.yml",
  "Supabase Verify": ".github/workflows/supabase-verify.yml",
  "Veroxa Verify": ".github/workflows/veroxa-verify.yml"
};
function parseHostedCheckAttestation(value) {
  if (!isObject7(value)) {
    throw new Error("hosted check attestation must be an object.");
  }
  exactKeys4(
    value,
    [
      "schemaVersion",
      "recordKind",
      "generatedAt",
      "repository",
      "workflowName",
      "workflowPath",
      "workflowRef",
      "runId",
      "runAttempt",
      "eventName",
      "pullRequestNumber",
      "candidateHead",
      "candidateTree",
      "baseCommit",
      "baseTree",
      "integrationCommit",
      "integrationTree",
      "integrationParentsVerified",
      "cleanCheckout"
    ],
    "hostedCheck"
  );
  if (value.schemaVersion !== 1 || value.recordKind !== "veroxa_hosted_check_attestation" || value.repository !== "farazmunirgohar-vxa/Veroxa" || value.eventName !== "pull_request" || value.integrationParentsVerified !== true || value.cleanCheckout !== true || typeof value.workflowName !== "string" || !(value.workflowName in workflowPaths)) {
    throw new Error("hosted check attestation identity is invalid.");
  }
  const workflowName = value.workflowName;
  const workflowPath2 = workflowPaths[workflowName];
  if (value.workflowPath !== workflowPath2 || typeof value.workflowRef !== "string" || !value.workflowRef.startsWith(`farazmunirgohar-vxa/Veroxa/${workflowPath2}@`)) {
    throw new Error("hosted check workflow identity is invalid.");
  }
  const generatedAt = stringAt4(value.generatedAt, "hostedCheck.generatedAt");
  if (Number.isNaN(Date.parse(generatedAt))) {
    throw new Error("hosted check generatedAt is invalid.");
  }
  const parsed = {
    schemaVersion: 1,
    recordKind: "veroxa_hosted_check_attestation",
    generatedAt,
    repository: "farazmunirgohar-vxa/Veroxa",
    workflowName,
    workflowPath: workflowPath2,
    workflowRef: value.workflowRef,
    runId: positiveInteger2(value.runId, "hostedCheck.runId"),
    runAttempt: positiveInteger2(value.runAttempt, "hostedCheck.runAttempt"),
    eventName: "pull_request",
    pullRequestNumber: positiveInteger2(
      value.pullRequestNumber,
      "hostedCheck.pullRequestNumber"
    ),
    candidateHead: commitAt4(value.candidateHead, "hostedCheck.candidateHead"),
    candidateTree: commitAt4(value.candidateTree, "hostedCheck.candidateTree"),
    baseCommit: commitAt4(value.baseCommit, "hostedCheck.baseCommit"),
    baseTree: commitAt4(value.baseTree, "hostedCheck.baseTree"),
    integrationCommit: commitAt4(
      value.integrationCommit,
      "hostedCheck.integrationCommit"
    ),
    integrationTree: commitAt4(
      value.integrationTree,
      "hostedCheck.integrationTree"
    ),
    integrationParentsVerified: true,
    cleanCheckout: true
  };
  if (parsed.integrationTree !== parsed.candidateTree) {
    throw new Error(
      "hosted check synthetic integration tree differs from the candidate tree."
    );
  }
  return parsed;
}

// scripts/src/release-checkpoint.ts
var checkpointAdmissionClasses = [
  "draft_checkpoint",
  "reviewed_candidate",
  "postmerge_evidence"
];
var commitPattern5 = /^[a-f0-9]{40}$/;
var isObject8 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var exactKeys5 = (value, expected, path) => {
  const keys = new Set(expected);
  for (const key of Object.keys(value)) {
    if (!keys.has(key)) throw new Error(`${path}.${key} is not supported.`);
  }
  for (const key of expected) {
    if (!(key in value)) throw new Error(`${path}.${key} is required.`);
  }
};
var stringAt5 = (value, path) => {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${path} must be a non-empty string.`);
  }
  return value;
};
var positiveIntegerAt3 = (value, path) => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(`${path} must be a positive integer.`);
  }
  return value;
};
var commitAt5 = (value, path) => {
  const commit = stringAt5(value, path);
  if (!commitPattern5.test(commit)) {
    throw new Error(`${path} must be a lowercase 40-character commit.`);
  }
  return commit;
};
function parseReleaseCheckpointAdmission(value) {
  if (!isObject8(value)) {
    throw new Error("release checkpoint admission must be an object.");
  }
  const commonKeys = [
    "schemaVersion",
    "recordKind",
    "repository",
    "workflowPath",
    "workflowRef",
    "runId",
    "runAttempt",
    "eventName",
    "ref",
    "workflowHead",
    "releaseCandidateHead",
    "pullRequestNumber",
    "requiredGate",
    "admissionClass"
  ];
  if (value.schemaVersion !== 1 && value.schemaVersion !== 2) {
    throw new Error("releaseCheckpointAdmission.schemaVersion must be 1 or 2.");
  }
  exactKeys5(
    value,
    value.schemaVersion === 2 ? [...commonKeys, "baseCommit", "integrationCommit"] : [...commonKeys, "integrationCommit"],
    "releaseCheckpointAdmission"
  );
  if (value.recordKind !== "veroxa_release_checkpoint_admission") {
    throw new Error(
      "releaseCheckpointAdmission.recordKind must be veroxa_release_checkpoint_admission."
    );
  }
  const eventNames = [
    "pull_request",
    "push",
    "issue_comment",
    "issues",
    "workflow_dispatch"
  ];
  if (!eventNames.includes(value.eventName)) {
    throw new Error("releaseCheckpointAdmission.eventName is invalid.");
  }
  if (!checkpointAdmissionClasses.includes(
    value.admissionClass
  )) {
    throw new Error("releaseCheckpointAdmission.admissionClass is invalid.");
  }
  if (!isReleaseStage(value.requiredGate)) {
    throw new Error("releaseCheckpointAdmission.requiredGate is invalid.");
  }
  const integrationCommit = value.integrationCommit === null ? null : commitAt5(
    value.integrationCommit,
    "releaseCheckpointAdmission.integrationCommit"
  );
  const baseCommit = value.schemaVersion === 1 ? null : value.baseCommit === null ? null : commitAt5(value.baseCommit, "releaseCheckpointAdmission.baseCommit");
  const parsed = {
    schemaVersion: value.schemaVersion,
    recordKind: "veroxa_release_checkpoint_admission",
    repository: stringAt5(
      value.repository,
      "releaseCheckpointAdmission.repository"
    ),
    workflowPath: stringAt5(
      value.workflowPath,
      "releaseCheckpointAdmission.workflowPath"
    ),
    workflowRef: stringAt5(
      value.workflowRef,
      "releaseCheckpointAdmission.workflowRef"
    ),
    runId: positiveIntegerAt3(value.runId, "releaseCheckpointAdmission.runId"),
    runAttempt: positiveIntegerAt3(
      value.runAttempt,
      "releaseCheckpointAdmission.runAttempt"
    ),
    eventName: value.eventName,
    ref: stringAt5(value.ref, "releaseCheckpointAdmission.ref"),
    workflowHead: commitAt5(
      value.workflowHead,
      "releaseCheckpointAdmission.workflowHead"
    ),
    releaseCandidateHead: commitAt5(
      value.releaseCandidateHead,
      "releaseCheckpointAdmission.releaseCandidateHead"
    ),
    baseCommit,
    integrationCommit,
    pullRequestNumber: positiveIntegerAt3(
      value.pullRequestNumber,
      "releaseCheckpointAdmission.pullRequestNumber"
    ),
    requiredGate: value.requiredGate,
    admissionClass: value.admissionClass
  };
  if (parsed.repository !== "farazmunirgohar-vxa/Veroxa") {
    throw new Error("release checkpoint repository is not canonical.");
  }
  if (parsed.workflowPath !== ".github/workflows/ci.yml") {
    throw new Error("release checkpoint workflow path is not canonical CI.");
  }
  if (!parsed.workflowRef.startsWith(
    `${parsed.repository}/${parsed.workflowPath}@`
  )) {
    throw new Error("release checkpoint workflow ref is not canonical CI.");
  }
  if (parsed.eventName === "pull_request" && parsed.ref !== `refs/pull/${parsed.pullRequestNumber}/merge` || parsed.eventName !== "pull_request" && parsed.ref !== "refs/heads/main") {
    throw new Error("release checkpoint Git ref does not match its event.");
  }
  if (parsed.schemaVersion === 2 && (parsed.eventName === "pull_request" && parsed.baseCommit === null || parsed.eventName !== "pull_request" && parsed.baseCommit !== null)) {
    throw new Error(
      "release checkpoint base commit does not match its event scope."
    );
  }
  if (parsed.admissionClass === "draft_checkpoint" && parsed.requiredGate !== "built") {
    throw new Error("draft checkpoints must require the built gate.");
  }
  if (parsed.admissionClass === "reviewed_candidate" && parsed.requiredGate !== "reviewed") {
    throw new Error("reviewed candidates must require the reviewed gate.");
  }
  if (parsed.admissionClass === "postmerge_evidence" && parsed.requiredGate !== "merged") {
    throw new Error("postmerge evidence must require the merged gate.");
  }
  if (parsed.admissionClass === "postmerge_evidence" && parsed.integrationCommit === null) {
    throw new Error("postmerge evidence must bind the integration commit.");
  }
  if (parsed.admissionClass !== "postmerge_evidence" && parsed.integrationCommit !== null) {
    throw new Error(
      "premerge checkpoints must not claim an integration commit."
    );
  }
  if (parsed.admissionClass === "postmerge_evidence" && parsed.eventName === "pull_request" || parsed.admissionClass !== "postmerge_evidence" && parsed.eventName !== "pull_request") {
    throw new Error(
      "release checkpoint admission class does not match its trusted event scope."
    );
  }
  return parsed;
}

// scripts/src/release-checkpoint-artifact.ts
var sha256Pattern2 = /^[a-f0-9]{64}$/;
var commitPattern6 = /^[a-f0-9]{40}$/;
var isObject9 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var exactKeys6 = (value, expected, path) => {
  const keys = new Set(expected);
  for (const key of Object.keys(value)) {
    if (!keys.has(key)) throw new Error(`${path}.${key} is not supported.`);
  }
  for (const key of expected) {
    if (!(key in value)) throw new Error(`${path}.${key} is required.`);
  }
};
var stringAt6 = (value, path) => {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${path} must be a non-empty string.`);
  }
  return value;
};
function parseReleaseCheckpointEnvelope(value) {
  if (!isObject9(value)) {
    throw new Error("release checkpoint artifact must be an object.");
  }
  exactKeys6(
    value,
    [
      "schemaVersion",
      "recordKind",
      "generatedAt",
      "release",
      "git",
      "admission",
      "sources",
      "review",
      "authorityContract",
      "externalActionLocks"
    ],
    "checkpoint"
  );
  if (value.schemaVersion !== 3) {
    throw new Error("release checkpoint artifact schemaVersion must be 3.");
  }
  if (value.recordKind !== "veroxa_release_checkpoint") {
    throw new Error(
      "release checkpoint artifact recordKind must be veroxa_release_checkpoint."
    );
  }
  const generatedAt = stringAt6(value.generatedAt, "checkpoint.generatedAt");
  if (Number.isNaN(Date.parse(generatedAt))) {
    throw new Error("release checkpoint generatedAt is invalid.");
  }
  if (!isObject9(value.release)) {
    throw new Error("release checkpoint release block is missing.");
  }
  exactKeys6(
    value.release,
    ["releaseId", "ledger", "contractPath", "contractSha256", "ledgerTail"],
    "checkpoint.release"
  );
  const releaseId = stringAt6(
    value.release.releaseId,
    "checkpoint.release.releaseId"
  );
  const contractSha256 = stringAt6(
    value.release.contractSha256,
    "checkpoint.release.contractSha256"
  );
  if (!sha256Pattern2.test(contractSha256)) {
    throw new Error("release checkpoint contract digest is malformed.");
  }
  const ledgerUrl = stringAt6(value.release.ledger, "checkpoint.release.ledger");
  if (!ledgerUrl.startsWith("https://github.com/")) {
    throw new Error("release checkpoint ledger URL is not canonical HTTPS.");
  }
  const contractPath = stringAt6(
    value.release.contractPath,
    "checkpoint.release.contractPath"
  );
  if (contractPath !== "artifacts/veroxa/docs/release/CURRENT_RELEASE.json") {
    throw new Error("release checkpoint contract path is not canonical.");
  }
  const ledgerTail = parseReleaseLedgerTailCommitment(value.release.ledgerTail);
  const admission = parseReleaseCheckpointAdmission(value.admission);
  if (!isObject9(value.git)) {
    throw new Error("release checkpoint Git block is missing.");
  }
  exactKeys6(
    value.git,
    [
      "releaseCandidateHead",
      "candidateHead",
      "candidateTree",
      "baseCommit",
      "baseTree",
      "checkoutCommit",
      "checkoutTree",
      "integrationParentsVerified",
      "ref",
      "headRef",
      "baseRef",
      "eventName",
      "cleanCheckout"
    ],
    "checkpoint.git"
  );
  if (typeof value.git.integrationParentsVerified !== "boolean" || value.git.cleanCheckout !== true) {
    throw new Error("release checkpoint Git verification flags are invalid.");
  }
  const git = {
    releaseCandidateHead: stringAt6(
      value.git.releaseCandidateHead,
      "checkpoint.git.releaseCandidateHead"
    ),
    candidateHead: stringAt6(
      value.git.candidateHead,
      "checkpoint.git.candidateHead"
    ),
    candidateTree: stringAt6(
      value.git.candidateTree,
      "checkpoint.git.candidateTree"
    ),
    baseCommit: value.git.baseCommit === null ? null : stringAt6(value.git.baseCommit, "checkpoint.git.baseCommit"),
    baseTree: value.git.baseTree === null ? null : stringAt6(value.git.baseTree, "checkpoint.git.baseTree"),
    checkoutCommit: stringAt6(
      value.git.checkoutCommit,
      "checkpoint.git.checkoutCommit"
    ),
    checkoutTree: stringAt6(
      value.git.checkoutTree,
      "checkpoint.git.checkoutTree"
    ),
    ref: stringAt6(value.git.ref, "checkpoint.git.ref"),
    headRef: stringAt6(value.git.headRef, "checkpoint.git.headRef"),
    baseRef: stringAt6(value.git.baseRef, "checkpoint.git.baseRef"),
    eventName: stringAt6(value.git.eventName, "checkpoint.git.eventName"),
    integrationParentsVerified: value.git.integrationParentsVerified,
    cleanCheckout: true
  };
  for (const [path, commit] of [
    ["releaseCandidateHead", git.releaseCandidateHead],
    ["candidateHead", git.candidateHead],
    ["checkoutCommit", git.checkoutCommit]
  ]) {
    if (!commitPattern6.test(commit)) {
      throw new Error(`release checkpoint git.${path} is malformed.`);
    }
  }
  for (const [path, commit] of [
    ["candidateTree", git.candidateTree],
    ["checkoutTree", git.checkoutTree]
  ]) {
    if (typeof commit !== "string" || !commitPattern6.test(commit)) {
      throw new Error(`release checkpoint git.${path} is malformed.`);
    }
  }
  for (const [path, commit] of [
    ["baseCommit", value.git.baseCommit],
    ["baseTree", git.baseTree]
  ]) {
    if (commit !== null && (typeof commit !== "string" || !commitPattern6.test(commit))) {
      throw new Error(`release checkpoint git.${path} is malformed.`);
    }
  }
  if (admission.admissionClass === "draft_checkpoint") {
    const gateIndex = releaseStages.indexOf(ledgerTail.currentGate);
    if (ledgerTail.status !== "WORKING" || gateIndex < releaseStages.indexOf("built") || gateIndex > releaseStages.indexOf("reviewed") || ledgerTail.mergeCommit !== null || git.releaseCandidateHead !== git.candidateHead) {
      throw new Error("draft checkpoint gate identity is invalid.");
    }
  } else if (admission.admissionClass === "reviewed_candidate") {
    if (ledgerTail.currentGate !== "reviewed" || ledgerTail.status !== "WORKING" || ledgerTail.mergeCommit !== null || git.releaseCandidateHead !== git.candidateHead) {
      throw new Error(
        "reviewed candidate checkpoint gate identity is invalid."
      );
    }
  } else if (releaseStages.indexOf(ledgerTail.currentGate) < releaseStages.indexOf("merged") || ledgerTail.status === "BLOCKED" || ledgerTail.mergeCommit !== admission.integrationCommit || admission.integrationCommit !== git.checkoutCommit) {
    throw new Error("postmerge checkpoint gate identity is invalid.");
  }
  if (releaseId !== ledgerTail.releaseId || ledgerTail.candidateHead !== git.releaseCandidateHead || admission.releaseCandidateHead !== git.releaseCandidateHead || admission.workflowHead !== git.candidateHead || admission.eventName !== git.eventName) {
    throw new Error(
      "release checkpoint release, admission, ledger, and Git identities disagree."
    );
  }
  if (admission.eventName === "pull_request" && (!git.integrationParentsVerified || git.checkoutCommit === git.candidateHead || git.baseCommit === null || admission.schemaVersion === 2 && admission.baseCommit !== git.baseCommit)) {
    throw new Error(
      "pull-request checkpoint must bind a verified synthetic integration checkout."
    );
  }
  if (!isObject9(value.sources)) {
    throw new Error("release checkpoint sources block is missing.");
  }
  exactKeys6(
    value.sources,
    ["sites", "rootMigrations", "sitesMigrations", "supabaseMirrorsExact"],
    "checkpoint.sources"
  );
  const sourceDigest = (source, path) => {
    if (!isObject9(source)) throw new Error(`${path} must be an object.`);
    exactKeys6(source, ["fileCount", "gitTree", "sha256"], path);
    if (typeof source.fileCount !== "number" || !Number.isInteger(source.fileCount) || source.fileCount < 1 || typeof source.gitTree !== "string" || !commitPattern6.test(source.gitTree) || typeof source.sha256 !== "string" || !sha256Pattern2.test(source.sha256)) {
      throw new Error(`${path} digest identity is malformed.`);
    }
    return {
      fileCount: source.fileCount,
      gitTree: source.gitTree,
      sha256: source.sha256
    };
  };
  const sources = {
    sites: sourceDigest(value.sources.sites, "checkpoint.sources.sites"),
    rootMigrations: sourceDigest(
      value.sources.rootMigrations,
      "checkpoint.sources.rootMigrations"
    ),
    sitesMigrations: sourceDigest(
      value.sources.sitesMigrations,
      "checkpoint.sources.sitesMigrations"
    ),
    supabaseMirrorsExact: value.sources.supabaseMirrorsExact
  };
  if (sources.supabaseMirrorsExact !== true || sources.rootMigrations.fileCount !== sources.sitesMigrations.fileCount || sources.rootMigrations.gitTree !== sources.sitesMigrations.gitTree || sources.rootMigrations.sha256 !== sources.sitesMigrations.sha256) {
    throw new Error("release checkpoint Supabase source mirrors disagree.");
  }
  if (!isObject9(value.review) || !isObject9(value.authorityContract) || !isObject9(value.externalActionLocks)) {
    throw new Error("release checkpoint policy blocks are malformed.");
  }
  return {
    schemaVersion: 3,
    recordKind: "veroxa_release_checkpoint",
    generatedAt,
    releaseId,
    ledgerUrl,
    contractPath,
    contractSha256,
    ledgerTail,
    admission,
    git,
    sources,
    review: value.review,
    authorityContract: value.authorityContract,
    externalActionLocks: value.externalActionLocks
  };
}

// scripts/src/trusted-release-controller-core.ts
import { createHash as createHash4 } from "node:crypto";
var commitPattern7 = /^[a-f0-9]{40}$/;
var sha256Pattern3 = /^[a-f0-9]{64}$/;
var controllerRunUrlPattern = /^https:\/\/github\.com\/farazmunirgohar-vxa\/Veroxa\/actions\/runs\/[1-9][0-9]*\/attempts\/[1-9][0-9]*$/u;
var isObject10 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var exactKeys7 = (value, expected, path) => {
  const expectedSet = new Set(expected);
  for (const key of Object.keys(value)) {
    if (!expectedSet.has(key))
      throw new Error(`${path}.${key} is unsupported.`);
  }
  for (const key of expected) {
    if (!(key in value)) throw new Error(`${path}.${key} is required.`);
  }
};
var positiveInteger3 = (value, path) => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(`${path} must be a positive integer.`);
  }
  return value;
};
var stringAt7 = (value, path) => {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${path} must be a non-empty string.`);
  }
  return value;
};
var commitAt6 = (value, path) => {
  const commit = stringAt7(value, path);
  if (!commitPattern7.test(commit)) {
    throw new Error(`${path} must be a lowercase Git commit.`);
  }
  return commit;
};
function trustedControllerOperationId(request2) {
  const event = request2.event ? {
    ...request2.event,
    occurredAt: "controller-stamped",
    evidence: request2.event.evidence.filter(
      (item) => item.kind !== "controller_operation"
    )
  } : null;
  const canonical = {
    schemaVersion: request2.schemaVersion,
    recordKind: request2.recordKind,
    operation: request2.operation,
    releaseId: request2.releaseId,
    pullRequestNumber: request2.pullRequestNumber,
    expectedCandidateHead: request2.expectedCandidateHead,
    expectedBaseHead: request2.expectedBaseHead,
    expectedLedgerTail: request2.expectedLedgerTail,
    checkpoint: request2.checkpoint,
    event,
    ...request2.operation === "initialize_release" ? { predecessorLedgerTail: request2.predecessorLedgerTail } : {}
  };
  return createHash4("sha256").update(stableJson2(canonical)).digest("hex");
}
var parseCheckpointIdentity = (value) => {
  if (!isObject10(value)) throw new Error("controller checkpoint is required.");
  exactKeys7(
    value,
    [
      "runId",
      "runAttempt",
      "checkRunId",
      "artifactId",
      "artifactName",
      "artifactDigest",
      "contractSha256"
    ],
    "controller.checkpoint"
  );
  const artifactDigest = stringAt7(
    value.artifactDigest,
    "controller.checkpoint.artifactDigest"
  );
  const contractSha256 = stringAt7(
    value.contractSha256,
    "controller.checkpoint.contractSha256"
  );
  if (!/^sha256:[a-f0-9]{64}$/.test(artifactDigest) || !sha256Pattern3.test(contractSha256)) {
    throw new Error("controller checkpoint digests are malformed.");
  }
  return {
    runId: positiveInteger3(value.runId, "controller.checkpoint.runId"),
    runAttempt: positiveInteger3(
      value.runAttempt,
      "controller.checkpoint.runAttempt"
    ),
    checkRunId: positiveInteger3(
      value.checkRunId,
      "controller.checkpoint.checkRunId"
    ),
    artifactId: positiveInteger3(
      value.artifactId,
      "controller.checkpoint.artifactId"
    ),
    artifactName: stringAt7(
      value.artifactName,
      "controller.checkpoint.artifactName"
    ),
    artifactDigest,
    contractSha256
  };
};
function parseTrustedControllerRequest(value) {
  if (!isObject10(value))
    throw new Error("controller request must be an object.");
  const operation = value.operation;
  exactKeys7(
    value,
    operation === "initialize_release" ? [
      "schemaVersion",
      "recordKind",
      "operation",
      "releaseId",
      "pullRequestNumber",
      "expectedCandidateHead",
      "expectedBaseHead",
      "expectedLedgerTail",
      "predecessorLedgerTail",
      "operationId",
      "checkpoint",
      "event"
    ] : [
      "schemaVersion",
      "recordKind",
      "operation",
      "releaseId",
      "pullRequestNumber",
      "expectedCandidateHead",
      "expectedBaseHead",
      "expectedLedgerTail",
      "operationId",
      "checkpoint",
      "event"
    ],
    "controller"
  );
  if (value.schemaVersion !== 1 || value.recordKind !== "veroxa_trusted_release_request" || value.operation !== "append_event" && value.operation !== "merge" && value.operation !== "initialize_release") {
    throw new Error("controller request identity is invalid.");
  }
  const operationId = stringAt7(value.operationId, "controller.operationId");
  if (!sha256Pattern3.test(operationId)) {
    throw new Error(
      "controller.operationId must be a lowercase SHA-256 digest."
    );
  }
  const common = {
    schemaVersion: 1,
    recordKind: "veroxa_trusted_release_request",
    releaseId: stringAt7(value.releaseId, "controller.releaseId"),
    pullRequestNumber: positiveInteger3(
      value.pullRequestNumber,
      "controller.pullRequestNumber"
    ),
    expectedCandidateHead: commitAt6(
      value.expectedCandidateHead,
      "controller.expectedCandidateHead"
    ),
    expectedBaseHead: commitAt6(
      value.expectedBaseHead,
      "controller.expectedBaseHead"
    ),
    operationId
  };
  if (value.operation === "initialize_release") {
    if (value.expectedLedgerTail !== null || value.checkpoint !== null || value.event !== null) {
      throw new Error(
        "initialize_release requires no successor tail, checkpoint, or event."
      );
    }
    const parsed2 = {
      ...common,
      operation: "initialize_release",
      expectedLedgerTail: null,
      predecessorLedgerTail: parseReleaseLedgerTailCommitment(
        value.predecessorLedgerTail
      ),
      checkpoint: null,
      event: null
    };
    if (trustedControllerOperationId(parsed2) !== operationId) {
      throw new Error("trusted initialize_release operationId is not canonical.");
    }
    return parsed2;
  }
  const base = {
    ...common,
    expectedLedgerTail: parseReleaseLedgerTailCommitment(
      value.expectedLedgerTail
    )
  };
  if (value.operation === "append_event") {
    if (value.checkpoint !== null || !isObject10(value.event)) {
      throw new Error(
        "append_event requires one event and forbids merge checkpoint input."
      );
    }
    const event = parseReleaseEventComment(
      formatReleaseEventComment(
        value.event
      )
    );
    const provenance = event.evidence.filter(
      (item) => item.kind === "controller_operation"
    );
    if (provenance.length !== 1 || provenance[0]?.digest !== operationId) {
      throw new Error(
        "trusted append event must bind its exact controller operation digest."
      );
    }
    const parsed2 = {
      ...base,
      operation: "append_event",
      checkpoint: null,
      event
    };
    if (trustedControllerOperationId(parsed2) !== operationId) {
      throw new Error("trusted append operationId is not canonical.");
    }
    return parsed2;
  }
  if (value.event !== null) {
    throw new Error("merge requests must not provide a ledger event.");
  }
  const checkpoint = parseCheckpointIdentity(value.checkpoint);
  const expectedArtifactName = `veroxa-release-checkpoint-v1-${base.releaseId}-${base.expectedCandidateHead}-${checkpoint.runId}-${checkpoint.runAttempt}`;
  if (checkpoint.artifactName !== expectedArtifactName) {
    throw new Error(
      "trusted merge checkpoint artifact name does not match its exact release, candidate, run, and attempt."
    );
  }
  const parsed = {
    ...base,
    operation: "merge",
    checkpoint,
    event: null
  };
  if (trustedControllerOperationId(parsed) !== operationId) {
    throw new Error("trusted merge operationId is not canonical.");
  }
  return parsed;
}
var successorDraftFromContract = (contract) => parseSuccessorReleaseDraft({
  schemaVersion: 1,
  recordKind: "veroxa_successor_release_draft",
  releaseId: contract.releaseId,
  outcome: contract.outcome,
  acceptanceCriteria: contract.acceptanceCriteria,
  pullRequestNumber: contract.connectedSystems.github.pullRequestNumber,
  sourceBranch: contract.connectedSystems.github.sourceBranch
});
function validateTrustedReleaseInitializationRequest(request2, snapshot2) {
  const predecessorState = validateReleaseLedger(
    snapshot2.predecessorContract,
    snapshot2.predecessorIssue,
    snapshot2.predecessorComments,
    null,
    request2.predecessorLedgerTail
  );
  if (predecessorState.currentGate !== "closed" || predecessorState.status !== "CLOSED" || snapshot2.predecessorIssue.state !== "closed") {
    throw new Error(
      "initialize_release requires the exact predecessor ledger to be terminal and closed."
    );
  }
  const candidate = snapshot2.candidateContract;
  const pull = snapshot2.candidatePullRequest;
  if (!isVirginReleaseSeed(candidate) || candidate.releaseId !== request2.releaseId || candidate.releaseId === snapshot2.predecessorContract.releaseId || candidate.mutableStateAuthority.repository !== snapshot2.predecessorContract.mutableStateAuthority.repository || candidate.connectedSystems.github.pullRequestNumber !== request2.pullRequestNumber || candidate.connectedSystems.github.repository !== candidate.mutableStateAuthority.repository || pull.number !== request2.pullRequestNumber || pull.state !== "open" || pull.draft !== true || pull.merged || pull.mergedAt !== null || pull.mergeCommitSha !== null || pull.headSha !== request2.expectedCandidateHead || pull.baseSha !== request2.expectedBaseHead || pull.headRef !== candidate.connectedSystems.github.sourceBranch || pull.baseRef !== candidate.connectedSystems.github.branch || pull.headRepository !== candidate.mutableStateAuthority.repository || pull.baseRepository !== candidate.mutableStateAuthority.repository) {
    throw new Error(
      "initialize_release requires the exact open draft PR, canonical source/base, and virgin v2 seed."
    );
  }
  const draft = successorDraftFromContract(candidate);
  if (draft.pullRequestNumber !== request2.pullRequestNumber || draft.sourceBranch !== pull.headRef) {
    throw new Error("successor seed draft does not bind the requested PR.");
  }
  return {
    draft,
    draftSha256: successorReleaseDraftSha256(draft),
    initializationKey: successorInitializationKey(
      draft,
      request2.expectedCandidateHead,
      request2.expectedBaseHead
    ),
    predecessorTailSha256: successorPredecessorTailSha256(
      request2.predecessorLedgerTail
    )
  };
}
function trustedMergeRefAction(refState, pullRequestState) {
  if (refState === "pre_cas") {
    if (pullRequestState !== "open") {
      throw new Error("a closed pull request cannot enter pre-CAS state.");
    }
    return "write_cas";
  }
  return pullRequestState === "open" ? "wait_for_reconciliation" : "reconcile_closed";
}
function classifyTrustedMergeRefState(input) {
  for (const [name, value] of [
    ["mainHead", input.mainHead],
    ["expectedBaseHead", input.expectedBaseHead],
    ["integrationCommit", input.integrationCommit]
  ]) {
    if (!commitPattern7.test(value)) {
      throw new Error(`trusted merge ref ${name} is malformed.`);
    }
  }
  const pullRequest = input.pullRequest;
  if (pullRequest.state === "open" && pullRequest.merged === false && input.mainHead === input.expectedBaseHead) {
    return "pre_cas";
  }
  if (pullRequest.state === "open" && pullRequest.merged === false && input.mainHead === input.integrationCommit && input.integrationOnMain) {
    return "cas_applied";
  }
  if (pullRequest.state === "closed" && pullRequest.merged === true && pullRequest.mergeCommitSha === input.integrationCommit && input.integrationOnMain) {
    return "cas_applied";
  }
  throw new Error(
    "trusted merge ref state is neither exact pre-CAS nor recoverable post-CAS."
  );
}
var validateSnapshotIdentity = (request2, snapshot2) => {
  const { contract, pullRequest } = snapshot2;
  if (contract.releaseId !== request2.releaseId || contract.connectedSystems.github.pullRequestNumber !== request2.pullRequestNumber || pullRequest.number !== request2.pullRequestNumber || pullRequest.headSha !== request2.expectedCandidateHead || pullRequest.headRef !== contract.connectedSystems.github.sourceBranch || pullRequest.headRepository !== contract.mutableStateAuthority.repository || pullRequest.baseRef !== contract.connectedSystems.github.branch || pullRequest.baseRepository !== contract.mutableStateAuthority.repository) {
    throw new Error(
      "trusted controller PR, branch, head, or contract identity drifted."
    );
  }
  return validateReleaseLedger(
    contract,
    snapshot2.issue,
    snapshot2.comments,
    null,
    request2.expectedLedgerTail
  );
};
var assertPremergePullRequest = (request2, snapshot2) => {
  const pull = snapshot2.pullRequest;
  if (pull.state !== "open" || pull.merged || pull.baseSha !== request2.expectedBaseHead || pull.mergeCommitSha !== null || pull.mergedAt !== null) {
    throw new Error(
      "trusted premerge operation requires the exact open, unmerged PR and base."
    );
  }
};
var assertPostmergePullRequest = (request2, snapshot2, expectedMergeCommit, expectedTree = null) => {
  const pull = snapshot2.pullRequest;
  if (pull.state !== "closed" || !pull.merged || !pull.mergedAt || !pull.mergeCommitSha || pull.mergeCommitSha !== expectedMergeCommit || !pull.mergeCommitParents || pull.mergeCommitParents.length !== 2 || pull.mergeCommitParents[0] !== request2.expectedBaseHead || pull.mergeCommitParents[1] !== request2.expectedCandidateHead || !pull.mergeCommitOnBase || expectedTree !== null && pull.mergeCommitTree !== expectedTree) {
    throw new Error(
      "trusted postmerge operation requires the exact merged PR, two parents, tree, and live-main ancestry."
    );
  }
};
var semanticEvent = (event) => ({
  ...event,
  occurredAt: "controller-stamped",
  evidence: event.evidence.map(
    (item) => item.kind === "controller_operation" ? { ...item, url: "controller-run" } : item
  )
});
function materializeTrustedAppendEvent(request2, controllerRunUrl2, occurredAt) {
  if (Number.isNaN(Date.parse(occurredAt)) || !controllerRunUrlPattern.test(controllerRunUrl2)) {
    throw new Error("trusted append materialization identity is malformed.");
  }
  return {
    ...request2.event,
    occurredAt,
    evidence: request2.event.evidence.map(
      (item) => item.kind === "controller_operation" ? { ...item, url: controllerRunUrl2, digest: request2.operationId } : item
    )
  };
}
function trustedAppendAppliedState(request2, snapshot2) {
  let state;
  try {
    state = validateReleaseLedger(
      snapshot2.contract,
      request2.event.to === "closed" ? { ...snapshot2.issue, state: "closed" } : snapshot2.issue,
      snapshot2.comments
    );
  } catch {
    return { applied: false, needsIssueClose: false, event: null };
  }
  const last = state.lastEvent;
  const operation = last.evidence.find(
    (item) => item.kind === "controller_operation"
  );
  const applied = operation?.digest === request2.operationId && stableJson2(semanticEvent(last)) === stableJson2(semanticEvent(request2.event));
  return {
    applied,
    needsIssueClose: applied && request2.event.to === "closed" && snapshot2.issue.state === "open",
    event: applied ? last : null
  };
}
function validateTrustedAppendRequest(request2, snapshot2, event = request2.event, commentCreatedAt = event.occurredAt) {
  const state = validateSnapshotIdentity(request2, snapshot2);
  if (isSeedPendingRelease(snapshot2.contract)) {
    if (!isMaterializedReleaseSeed(snapshot2.contract) || state.currentGate !== "planned" || state.status !== "WORKING" || event.sequence !== 1 || event.from !== "planned" || event.to !== "built" || event.status !== "WORKING" || event.candidateHead !== request2.expectedCandidateHead) {
      throw new Error(
        "a materialized v2 seed admits only its exact planned-to-built first controller event before checkpoint materialization."
      );
    }
  }
  if (releaseStages.indexOf(state.currentGate) < releaseStages.indexOf("merged")) {
    assertPremergePullRequest(request2, snapshot2);
  } else {
    assertPostmergePullRequest(request2, snapshot2, state.mergeCommit);
  }
  const retainsPinnedCandidateInBlocker = event.status === "BLOCKED" && event.from === state.currentGate && event.to === state.currentGate && state.candidateHead !== null && event.candidateHead === state.candidateHead;
  if (event.releaseId !== request2.releaseId || event.sequence !== state.eventCount || event.from !== state.currentGate || event.previousEventSha256 !== state.lastEventSha256 || event.candidateHead !== null && event.candidateHead !== request2.expectedCandidateHead && !retainsPinnedCandidateInBlocker || Number.isNaN(Date.parse(commentCreatedAt)) || Math.abs(Date.parse(event.occurredAt) - Date.parse(commentCreatedAt)) > 6e4) {
    throw new Error(
      "trusted append event does not extend the exact live ledger tail and phase identity."
    );
  }
  const syntheticComment = {
    id: state.lastEventCommentId + 1,
    body: formatReleaseEventComment(event),
    createdAt: commentCreatedAt,
    updatedAt: commentCreatedAt,
    authorLogin: snapshot2.contract.controllerAuthority.commentAuthorLogin,
    authorId: snapshot2.contract.controllerAuthority.commentAuthorId,
    authorType: snapshot2.contract.controllerAuthority.commentAuthorType
  };
  validateReleaseLedger(
    snapshot2.contract,
    event.to === "closed" ? { ...snapshot2.issue, state: "closed" } : snapshot2.issue,
    [...snapshot2.comments, syntheticComment],
    event.candidateHead
  );
  return formatReleaseEventComment(event);
}
var requiredChecks = {
  "CI Checks": ".github/workflows/ci.yml",
  "Sites Verify": ".github/workflows/sites-verify.yml",
  "Supabase Verify": ".github/workflows/supabase-verify.yml",
  "Veroxa Verify": ".github/workflows/veroxa-verify.yml"
};
var authoritativeUnresolvedThreadCount = (contract, reviewThreads) => {
  const trustedAssociations = /* @__PURE__ */ new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
  return reviewThreads.filter(
    (thread) => !thread.isResolved && !thread.isOutdated && thread.authors.some(
      (author) => author.login === contract.controllerAuthority.dispatcherLogin || trustedAssociations.has(author.association)
    )
  ).length;
};
var validateMergeEvidence = (request2, snapshot2, checkpointValue, checkRuns, reviewThreads) => {
  if (snapshot2.contract.mutableStateAuthority.durableCheckpointHighWater === null) {
    throw new Error(
      "trusted merge rejects a v2 seed until its first durable checkpoint is materialized."
    );
  }
  const state = validateSnapshotIdentity(request2, snapshot2);
  if (state.currentGate !== "reviewed" || state.status !== "WORKING" || state.candidateHead !== request2.expectedCandidateHead || state.mergeCommit !== null || authoritativeUnresolvedThreadCount(snapshot2.contract, reviewThreads) !== 0) {
    throw new Error(
      "trusted merge requires reviewed/WORKING state and zero authoritative unresolved review threads."
    );
  }
  const checkpoint = parseReleaseCheckpointEnvelope(checkpointValue);
  if (checkpoint.contractSha256 !== request2.checkpoint.contractSha256 || checkpoint.admission.schemaVersion !== 2 || checkpoint.admission.admissionClass !== "reviewed_candidate" || checkpoint.admission.runId !== request2.checkpoint.runId || checkpoint.admission.runAttempt !== request2.checkpoint.runAttempt || checkpoint.admission.workflowHead !== request2.expectedCandidateHead || checkpoint.admission.releaseCandidateHead !== request2.expectedCandidateHead || checkpoint.admission.baseCommit !== request2.expectedBaseHead || checkpoint.git.candidateHead !== request2.expectedCandidateHead || checkpoint.git.releaseCandidateHead !== request2.expectedCandidateHead || checkpoint.git.baseCommit !== request2.expectedBaseHead || stableJson2(checkpoint.ledgerTail) !== stableJson2(request2.expectedLedgerTail)) {
    throw new Error(
      "trusted merge checkpoint does not bind the exact contract, run, candidate, base, and ledger tail."
    );
  }
  for (const [name, workflowPath2] of Object.entries(requiredChecks)) {
    const matching = checkRuns.filter(
      (check) => check.name === name && check.headSha === request2.expectedCandidateHead && check.status === "completed" && check.conclusion === "success" && check.appSlug === "github-actions" && check.detailsUrl.includes(`/actions/runs/${check.runId}/`) && check.workflowPath === workflowPath2 && check.pullRequestNumber === request2.pullRequestNumber && check.baseCommit === request2.expectedBaseHead && check.integrationTree === checkpoint.git.checkoutTree && check.attestationArtifactId > 0
    );
    if (matching.length !== 1) {
      throw new Error(`trusted merge requires one exact successful ${name}.`);
    }
  }
  const ciCheck = checkRuns.find(
    (check) => check.id === request2.checkpoint.checkRunId
  );
  if (!ciCheck || ciCheck.name !== "CI Checks" || ciCheck.runId !== request2.checkpoint.runId || ciCheck.runAttempt !== request2.checkpoint.runAttempt || !ciCheck.detailsUrl.includes(`/actions/runs/${request2.checkpoint.runId}/`)) {
    throw new Error(
      "trusted merge CI check identity does not match the checkpoint."
    );
  }
  return checkpoint;
};
function validateTrustedMergeRequest(request2, snapshot2, checkpointValue, checkRuns, reviewThreads) {
  assertPremergePullRequest(request2, snapshot2);
  if (snapshot2.pullRequest.draft || snapshot2.pullRequest.mergeable !== true) {
    throw new Error("trusted merge requires an exact mergeable ready PR.");
  }
  return validateMergeEvidence(
    request2,
    snapshot2,
    checkpointValue,
    checkRuns,
    reviewThreads
  );
}
function validateTrustedMergeRecovery(request2, snapshot2, checkpointValue, checkRuns, reviewThreads) {
  const checkpoint = validateMergeEvidence(
    request2,
    snapshot2,
    checkpointValue,
    checkRuns,
    reviewThreads
  );
  assertPostmergePullRequest(
    request2,
    snapshot2,
    checkpoint.git.checkoutCommit,
    checkpoint.git.checkoutTree
  );
  return checkpoint;
}
function mergeEventFor(request2, mergeCommit, occurredAt, controllerRunUrl2) {
  if (!commitPattern7.test(mergeCommit) || Number.isNaN(Date.parse(occurredAt)) || !controllerRunUrlPattern.test(controllerRunUrl2)) {
    throw new Error("trusted merge result identity is malformed.");
  }
  return {
    schemaVersion: 1,
    recordKind: "veroxa_release_transition",
    releaseId: request2.releaseId,
    sequence: request2.expectedLedgerTail.eventCount,
    from: "reviewed",
    to: "merged",
    status: "WORKING",
    candidateHead: request2.expectedCandidateHead,
    occurredAt,
    previousEventSha256: request2.expectedLedgerTail.finalEventSha256,
    evidence: [
      {
        kind: "merge_commit",
        url: `https://github.com/farazmunirgohar-vxa/Veroxa/commit/${mergeCommit}`,
        description: `Trusted serialized controller atomically advanced exact base ${request2.expectedBaseHead} to reviewed candidate ${request2.expectedCandidateHead}.`,
        digest: null
      },
      {
        kind: "controller_operation",
        url: controllerRunUrl2,
        description: `Pinned controller operation ${request2.operationId} performed the exact-base merge.`,
        digest: request2.operationId
      }
    ],
    blocker: null
  };
}
function validateTrustedMergeEventAppend(request2, snapshot2, event, commentCreatedAt = event.occurredAt) {
  const state = validateSnapshotIdentity(request2, snapshot2);
  assertPostmergePullRequest(
    request2,
    snapshot2,
    snapshot2.pullRequest.mergeCommitSha
  );
  if (state.currentGate !== "reviewed" || state.status !== "WORKING" || event.releaseId !== request2.releaseId || event.sequence !== state.eventCount || event.from !== "reviewed" || event.to !== "merged" || event.status !== "WORKING" || event.candidateHead !== request2.expectedCandidateHead || event.previousEventSha256 !== state.lastEventSha256 || Number.isNaN(Date.parse(commentCreatedAt)) || Math.abs(Date.parse(event.occurredAt) - Date.parse(commentCreatedAt)) > 6e4) {
    throw new Error(
      "trusted merge event does not extend the exact reviewed live tail."
    );
  }
  const syntheticComment = {
    id: state.lastEventCommentId + 1,
    body: formatReleaseEventComment(event),
    createdAt: commentCreatedAt,
    updatedAt: commentCreatedAt,
    authorLogin: snapshot2.contract.controllerAuthority.commentAuthorLogin,
    authorId: snapshot2.contract.controllerAuthority.commentAuthorId,
    authorType: snapshot2.contract.controllerAuthority.commentAuthorType
  };
  validateReleaseLedger(
    snapshot2.contract,
    snapshot2.issue,
    [...snapshot2.comments, syntheticComment],
    request2.expectedCandidateHead
  );
  return syntheticComment.body;
}
function trustedMergeAppliedEvent(request2, snapshot2) {
  let state;
  try {
    state = validateReleaseLedger(
      snapshot2.contract,
      snapshot2.issue,
      snapshot2.comments
    );
  } catch {
    return null;
  }
  const last = state.lastEvent;
  const operation = last.evidence.find(
    (item) => item.kind === "controller_operation"
  );
  if (last.from !== "reviewed" || last.to !== "merged" || last.status !== "WORKING" || last.sequence !== request2.expectedLedgerTail.eventCount || last.previousEventSha256 !== request2.expectedLedgerTail.finalEventSha256 || last.candidateHead !== request2.expectedCandidateHead || operation?.digest !== request2.operationId || !state.mergeCommit) {
    return null;
  }
  try {
    assertPostmergePullRequest(
      request2,
      snapshot2,
      state.mergeCommit,
      snapshot2.pullRequest.mergeCommitTree
    );
  } catch {
    return null;
  }
  return last;
}

// scripts/src/run-trusted-release-controller.ts
var root = resolve(import.meta.dirname, "../..");
var releaseContractPath = "artifacts/veroxa/docs/release/CURRENT_RELEASE.json";
var repository = process.env.GITHUB_REPOSITORY;
var repositoryOwner = process.env.GITHUB_REPOSITORY_OWNER;
var actor = process.env.GITHUB_ACTOR;
var triggeringActor = process.env.GITHUB_TRIGGERING_ACTOR;
var workflowRef = process.env.GITHUB_WORKFLOW_REF;
var workflowSha = process.env.GITHUB_WORKFLOW_SHA;
var runId = Number(process.env.GITHUB_RUN_ID);
var runAttempt = Number(process.env.GITHUB_RUN_ATTEMPT);
var workflowPath = ".github/workflows/release-controller.yml";
if (repository !== "farazmunirgohar-vxa/Veroxa" || repositoryOwner !== "farazmunirgohar-vxa" || actor !== repositoryOwner || triggeringActor !== repositoryOwner || process.env.GITHUB_REF !== "refs/heads/main" || !workflowRef?.endsWith(`/${workflowPath}@refs/heads/main`) || !workflowSha || !/^[a-f0-9]{40}$/.test(workflowSha) || !Number.isInteger(runId) || runId < 1 || !Number.isInteger(runAttempt) || runAttempt < 1) {
  throw new Error(
    "trusted release controller must execute owner-triggered exact-main workflow code."
  );
}
var runGit = (args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
var runGitBuffer = (args) => execFileSync("git", args, { cwd: root });
if (runGit(["rev-parse", "HEAD"]) !== workflowSha) {
  throw new Error(
    "trusted controller checkout does not equal GITHUB_WORKFLOW_SHA."
  );
}
var token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
if (!token) throw new Error("trusted release controller requires GH_TOKEN.");
var apiRoot = process.env.GITHUB_API_URL || "https://api.github.com";
var repositoryApi = `${apiRoot}/repos/${repository}`;
var headers = {
  Accept: "application/vnd.github+json",
  Authorization: `Bearer ${token}`,
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "veroxa-trusted-release-controller-v1"
};
var responseFor = async (url, init = {}) => {
  const response = await fetch(url, {
    ...init,
    headers: { ...headers, ...init.headers ?? {} },
    redirect: "follow",
    signal: AbortSignal.timeout(3e4)
  });
  if (!response.ok) {
    throw new Error(
      `trusted GitHub controller request failed with HTTP ${response.status}.`
    );
  }
  return response;
};
var jsonFor = async (url, init = {}) => (await responseFor(url, init)).json();
var isObject11 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var stringAt8 = (value, path) => {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${path} is missing from GitHub.`);
  }
  return value;
};
var numberAt = (value, path) => {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new Error(`${path} is missing from GitHub.`);
  }
  return value;
};
var sha2562 = (value) => createHash5("sha256").update(value).digest("hex");
var controllerRunUrl = `https://github.com/${repository}/actions/runs/${runId}/attempts/${runAttempt}`;
var requestJson;
var ownerCommentIssueNumber = null;
if (process.env.GITHUB_EVENT_NAME === "issue_comment") {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) {
    throw new Error("trusted controller issue-comment event path is required.");
  }
  const envelope = parseOwnerControllerCommentEnvelope(
    JSON.parse(readFileSync(eventPath, "utf8")),
    repositoryOwner
  );
  requestJson = envelope.requestJson;
  ownerCommentIssueNumber = envelope.issueNumber;
} else if (process.env.GITHUB_EVENT_NAME === "workflow_dispatch") {
  const requestBase64 = process.env.VEROXA_CONTROLLER_REQUEST_BASE64;
  if (!requestBase64) {
    throw new Error("VEROXA_CONTROLLER_REQUEST_BASE64 is required.");
  }
  try {
    requestJson = JSON.parse(
      Buffer.from(requestBase64, "base64").toString("utf8")
    );
  } catch {
    throw new Error("trusted controller request is not canonical base64 JSON.");
  }
} else {
  throw new Error("trusted controller event is not admitted.");
}
var request = parseTrustedControllerRequest(requestJson);
var requestSha256 = sha2562(stableJson2(requestJson));
var workflowRunValue = await jsonFor(
  `${repositoryApi}/actions/runs/${runId}/attempts/${runAttempt}`
);
if (!isObject11(workflowRunValue)) {
  throw new Error("trusted controller workflow-run identity is malformed.");
}
var workflowActor = isObject11(workflowRunValue.actor) ? workflowRunValue.actor : {};
var workflowTriggeringActor = isObject11(workflowRunValue.triggering_actor) ? workflowRunValue.triggering_actor : {};
if (workflowRunValue.id !== runId || workflowRunValue.run_attempt !== runAttempt || workflowRunValue.path !== workflowPath || workflowRunValue.head_sha !== workflowSha || workflowRunValue.event !== process.env.GITHUB_EVENT_NAME || workflowActor.login !== repositoryOwner || workflowActor.id !== 287048686 || workflowTriggeringActor.login !== repositoryOwner) {
  throw new Error("trusted controller workflow-run provenance drifted.");
}
if (ownerCommentIssueNumber !== null) {
  const predecessorContract = parseReleaseContract(
    JSON.parse(
      runGitBuffer(["show", `${workflowSha}:${releaseContractPath}`]).toString(
        "utf8"
      )
    )
  );
  let candidateContract = null;
  if (request.operation !== "initialize_release") {
    const candidateContent = await jsonFor(
      `${repositoryApi}/contents/${releaseContractPath}?ref=${request.expectedCandidateHead}`
    );
    if (!isObject11(candidateContent) || candidateContent.encoding !== "base64" || typeof candidateContent.content !== "string") {
      throw new Error("owner-comment candidate contract content is malformed.");
    }
    candidateContract = parseReleaseContract(
      JSON.parse(
        Buffer.from(
          candidateContent.content.replace(/\s+/gu, ""),
          "base64"
        ).toString("utf8")
      )
    );
  }
  assertOwnerCommentRoute({
    request,
    issueNumber: ownerCommentIssueNumber,
    predecessorContract,
    candidateContract
  });
}
var intent = parseControllerOperationIntent({
  schemaVersion: 1,
  recordKind: "veroxa_controller_operation_intent",
  operationId: request.operationId,
  requestSha256,
  releaseId: request.releaseId,
  operation: request.operation,
  runId,
  runAttempt,
  workflowSha,
  actorLogin: repositoryOwner,
  actorId: 287048686,
  triggeringActorLogin: triggeringActor,
  expectedCandidateHead: request.expectedCandidateHead,
  expectedBaseHead: request.expectedBaseHead,
  expectedLedgerTailSha256: sha2562(
    stableJson2(
      request.operation === "initialize_release" ? request.predecessorLedgerTail : request.expectedLedgerTail
    )
  )
});
if (process.env.VEROXA_CONTROLLER_MODE === "prepare") {
  const output = process.env.VEROXA_CONTROLLER_INTENT_OUTPUT;
  if (!output) throw new Error("VEROXA_CONTROLLER_INTENT_OUTPUT is required.");
  writeFileSync(output, `${JSON.stringify(intent, null, 2)}
`, {
    encoding: "utf8",
    mode: 384
  });
  const githubOutput = process.env.GITHUB_OUTPUT;
  if (githubOutput) {
    writeFileSync(githubOutput, `operation-id=${request.operationId}
`, {
      encoding: "utf8",
      flag: "a"
    });
  }
  console.log(
    `PASS: prepared immutable controller intent ${request.operationId}.`
  );
  process.exit(0);
}
if (process.env.VEROXA_CONTROLLER_MODE !== "execute") {
  throw new Error("VEROXA_CONTROLLER_MODE must be prepare or execute.");
}
var normalizeIssue = (value) => {
  if (!isObject11(value)) throw new Error("GitHub issue is malformed.");
  const user = isObject11(value.user) ? value.user : {};
  if (value.state !== "open" && value.state !== "closed" || typeof value.locked !== "boolean") {
    throw new Error("GitHub issue state is malformed.");
  }
  return {
    number: numberAt(value.number, "issue.number"),
    url: stringAt8(value.html_url, "issue.html_url"),
    state: value.state,
    locked: value.locked,
    body: stringAt8(value.body, "issue.body"),
    authorLogin: stringAt8(user.login, "issue.user.login"),
    authorId: numberAt(user.id, "issue.user.id"),
    authorType: stringAt8(user.type, "issue.user.type")
  };
};
var normalizeComment = (value) => {
  if (!isObject11(value)) throw new Error("GitHub issue comment is malformed.");
  const user = isObject11(value.user) ? value.user : {};
  return {
    id: numberAt(value.id, "comment.id"),
    body: stringAt8(value.body, "comment.body"),
    createdAt: stringAt8(value.created_at, "comment.created_at"),
    updatedAt: stringAt8(value.updated_at, "comment.updated_at"),
    authorLogin: stringAt8(user.login, "comment.user.login"),
    authorId: numberAt(user.id, "comment.user.id"),
    authorType: stringAt8(user.type, "comment.user.type")
  };
};
var loadComments = async (issueNumber) => {
  const comments = [];
  for (let page = 1; ; page += 1) {
    const value = await jsonFor(
      `${repositoryApi}/issues/${issueNumber}/comments?per_page=100&page=${page}`
    );
    if (!Array.isArray(value)) {
      throw new Error("GitHub issue comment collection is malformed.");
    }
    comments.push(...value.map(normalizeComment));
    if (value.length < 100) return comments;
  }
};
var loadGitCommit = async (commit) => {
  const value = await jsonFor(`${repositoryApi}/git/commits/${commit}`);
  if (!isObject11(value) || !isObject11(value.tree) || !Array.isArray(value.parents)) {
    throw new Error(`Git commit ${commit} is malformed.`);
  }
  const parents = value.parents.map((parent, index) => {
    if (!isObject11(parent)) throw new Error(`Git parent ${index} is malformed.`);
    return stringAt8(parent.sha, `git.parents[${index}].sha`);
  });
  const normalized = {
    sha: stringAt8(value.sha, "git.sha"),
    tree: stringAt8(value.tree.sha, "git.tree.sha"),
    parents
  };
  if (normalized.sha !== commit || !/^[a-f0-9]{40}$/.test(normalized.tree) || parents.some((parent) => !/^[a-f0-9]{40}$/.test(parent))) {
    throw new Error(`Git commit ${commit} identity drifted.`);
  }
  return normalized;
};
var normalizePullRequest = async (value) => {
  if (!isObject11(value)) throw new Error("GitHub pull request is malformed.");
  const head = isObject11(value.head) ? value.head : {};
  const base = isObject11(value.base) ? value.base : {};
  const headRepo = isObject11(head.repo) ? head.repo : {};
  const baseRepo = isObject11(base.repo) ? base.repo : {};
  if (value.state !== "open" && value.state !== "closed" || typeof value.draft !== "boolean" || value.mergeable !== null && typeof value.mergeable !== "boolean" || typeof value.merged !== "boolean") {
    throw new Error("GitHub pull request state is malformed.");
  }
  let mergeCommitSha = null;
  let mergeCommitParents = null;
  let mergeCommitTree = null;
  let mergeCommitOnBase = false;
  let mergedAt = null;
  if (value.merged) {
    mergeCommitSha = stringAt8(value.merge_commit_sha, "pull.merge_commit_sha");
    mergedAt = stringAt8(value.merged_at, "pull.merged_at");
    if (Number.isNaN(Date.parse(mergedAt))) {
      throw new Error("pull.merged_at is invalid.");
    }
    const mergeIdentity = await loadGitCommit(mergeCommitSha);
    mergeCommitParents = mergeIdentity.parents;
    mergeCommitTree = mergeIdentity.tree;
    const branchValue = await jsonFor(`${repositoryApi}/branches/main`);
    const branchCommit = isObject11(branchValue) && isObject11(branchValue.commit) ? branchValue.commit : {};
    const mainHead = stringAt8(branchCommit.sha, "branch.main.sha");
    if (mainHead === mergeCommitSha) {
      mergeCommitOnBase = true;
    } else {
      const compare = await jsonFor(
        `${repositoryApi}/compare/${mergeCommitSha}...${mainHead}`
      );
      mergeCommitOnBase = isObject11(compare) && (compare.status === "ahead" || compare.status === "identical") && isObject11(compare.merge_base_commit) && compare.merge_base_commit.sha === mergeCommitSha;
    }
  }
  return {
    number: numberAt(value.number, "pull.number"),
    state: value.state,
    draft: value.draft,
    mergeable: value.mergeable,
    merged: value.merged,
    mergedAt,
    mergeCommitSha,
    mergeCommitParents,
    mergeCommitTree,
    mergeCommitOnBase,
    headSha: stringAt8(head.sha, "pull.head.sha"),
    headRef: stringAt8(head.ref, "pull.head.ref"),
    headRepository: stringAt8(headRepo.full_name, "pull.head.repo.full_name"),
    baseSha: stringAt8(base.sha, "pull.base.sha"),
    baseRef: stringAt8(base.ref, "pull.base.ref"),
    baseRepository: stringAt8(baseRepo.full_name, "pull.base.repo.full_name")
  };
};
var loadedCandidateContractSha256 = null;
var loadSnapshot = async () => {
  const pullRequest = await normalizePullRequest(
    await jsonFor(`${repositoryApi}/pulls/${request.pullRequestNumber}`)
  );
  const contentValue = await jsonFor(
    `${repositoryApi}/contents/artifacts/veroxa/docs/release/CURRENT_RELEASE.json?ref=${request.expectedCandidateHead}`
  );
  if (!isObject11(contentValue) || contentValue.encoding !== "base64" || typeof contentValue.content !== "string") {
    throw new Error("candidate release contract content is malformed.");
  }
  const contractBytes = Buffer.from(
    contentValue.content.replace(/\s+/gu, ""),
    "base64"
  );
  loadedCandidateContractSha256 = sha2562(contractBytes);
  const contract = parseReleaseContract(
    JSON.parse(contractBytes.toString("utf8"))
  );
  const issueNumber = contract.mutableStateAuthority.issueNumber;
  const issue = normalizeIssue(
    await jsonFor(`${repositoryApi}/issues/${issueNumber}`)
  );
  return {
    contract,
    issue,
    comments: await loadComments(issueNumber),
    pullRequest
  };
};
var loadInitializationSnapshot = async (initializeRequest) => {
  const mainBranch = await jsonFor(`${repositoryApi}/branches/main`);
  const mainCommit = isObject11(mainBranch) && isObject11(mainBranch.commit) ? mainBranch.commit : {};
  const liveMainHead = stringAt8(mainCommit.sha, "branch.main.commit.sha");
  if (liveMainHead !== initializeRequest.expectedBaseHead || workflowSha !== initializeRequest.expectedBaseHead) {
    throw new Error(
      "initialize_release requires the exact current main base and matching trusted workflow commit."
    );
  }
  const pullRequest = await normalizePullRequest(
    await jsonFor(`${repositoryApi}/pulls/${initializeRequest.pullRequestNumber}`)
  );
  const candidateContent = await jsonFor(
    `${repositoryApi}/contents/${releaseContractPath}?ref=${initializeRequest.expectedCandidateHead}`
  );
  if (!isObject11(candidateContent) || candidateContent.encoding !== "base64" || typeof candidateContent.content !== "string") {
    throw new Error("successor seed contract content is malformed.");
  }
  const candidateContract = parseReleaseContract(
    JSON.parse(
      Buffer.from(
        candidateContent.content.replace(/\s+/gu, ""),
        "base64"
      ).toString("utf8")
    )
  );
  const predecessorContract = parseReleaseContract(
    JSON.parse(
      runGitBuffer(["show", `${workflowSha}:${releaseContractPath}`]).toString(
        "utf8"
      )
    )
  );
  const predecessorIssue = normalizeIssue(
    await jsonFor(
      `${repositoryApi}/issues/${predecessorContract.mutableStateAuthority.issueNumber}`
    )
  );
  return {
    predecessorContract,
    predecessorIssue,
    predecessorComments: await loadComments(
      predecessorContract.mutableStateAuthority.issueNumber
    ),
    candidateContract,
    candidatePullRequest: pullRequest
  };
};
var artifactJson = async (artifactValue, expectedName, expectedRunId, expectedHead, expectedEntry) => {
  if (!isObject11(artifactValue) || !isObject11(artifactValue.workflow_run)) {
    throw new Error("workflow artifact metadata is malformed.");
  }
  if (artifactValue.name !== expectedName || artifactValue.expired !== false || artifactValue.workflow_run.id !== expectedRunId || artifactValue.workflow_run.head_sha !== expectedHead || typeof artifactValue.digest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(artifactValue.digest) || typeof artifactValue.size_in_bytes !== "number" || artifactValue.size_in_bytes < 1 || artifactValue.size_in_bytes > 1e6 || typeof artifactValue.archive_download_url !== "string") {
    throw new Error("workflow artifact identity, digest, or expiry drifted.");
  }
  const archive = Buffer.from(
    await (await responseFor(artifactValue.archive_download_url)).arrayBuffer()
  );
  if (`sha256:${sha2562(archive)}` !== artifactValue.digest) {
    throw new Error("workflow artifact archive digest mismatch.");
  }
  const temporaryDirectory = mkdtempSync(join(tmpdir(), "veroxa-artifact-"));
  const archivePath = join(temporaryDirectory, "artifact.zip");
  writeFileSync(archivePath, archive, { mode: 384 });
  try {
    const entries = execFileSync("unzip", ["-Z1", archivePath], {
      encoding: "utf8",
      maxBuffer: 1e6
    }).trim().split(/\r?\n/u).filter(Boolean);
    if (entries.length !== 1 || entries[0] !== expectedEntry) {
      throw new Error("workflow artifact archive contents are not canonical.");
    }
    const text = execFileSync("unzip", ["-p", archivePath, expectedEntry], {
      encoding: "utf8",
      maxBuffer: 1e6
    });
    return {
      id: numberAt(artifactValue.id, "artifact.id"),
      digest: artifactValue.digest,
      value: JSON.parse(text)
    };
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
};
var fetchOneRunArtifact = async (workflowRunId, name) => {
  const value = await jsonFor(
    `${repositoryApi}/actions/runs/${workflowRunId}/artifacts?per_page=100&name=${encodeURIComponent(name)}`
  );
  if (!isObject11(value) || !Array.isArray(value.artifacts) || value.artifacts.length !== 1) {
    throw new Error(`workflow run ${workflowRunId} lacks one exact ${name}.`);
  }
  return value.artifacts[0];
};
var readAt = (commit, path) => runGitBuffer(["show", `${commit}:${path}`]);
var trackedFilesAt = (commit, prefix) => runGitBuffer(["ls-tree", "-r", "-z", "--name-only", commit, "--", prefix]).toString("utf8").split("\0").filter(Boolean).sort();
var treeDigestAt = (commit, files, prefix) => {
  const hash = createHash5("sha256");
  for (const path of files) {
    const relativePath = path.startsWith(`${prefix}/`) ? path.slice(prefix.length + 1) : path;
    hash.update(relativePath);
    hash.update("\0");
    hash.update(readAt(commit, path));
    hash.update("\0");
  }
  return hash.digest("hex");
};
var trustedBoundaryFiles = [
  ".github/workflows/ci.yml",
  ".github/workflows/sites-verify.yml",
  ".github/workflows/supabase-verify.yml",
  ".github/workflows/veroxa-verify.yml",
  ".github/workflows/release-controller.yml",
  "scripts/src/check-release-ledger.ts",
  "scripts/dist/run-trusted-release-controller.mjs",
  "scripts/dist/dispatch-trusted-release-verification.mjs",
  "scripts/trusted/generate-hosted-check-attestation.mjs"
];
var fetchExactMergeRefs = (mergeRequest2, checkpoint, pullRequest) => {
  execFileSync(
    "git",
    [
      "fetch",
      "--no-tags",
      "--force",
      "origin",
      "+refs/heads/main:refs/remotes/origin/veroxa-controller-main"
    ],
    { cwd: root, stdio: "pipe" }
  );
  execFileSync(
    "git",
    [
      "fetch",
      "--no-tags",
      "--force",
      "origin",
      `+refs/heads/${checkpoint.git.headRef}:refs/remotes/origin/veroxa-controller-candidate`
    ],
    { cwd: root, stdio: "pipe" }
  );
  const main = runGit([
    "rev-parse",
    "refs/remotes/origin/veroxa-controller-main"
  ]);
  const candidate = runGit([
    "rev-parse",
    "refs/remotes/origin/veroxa-controller-candidate"
  ]);
  if (candidate !== mergeRequest2.expectedCandidateHead) {
    throw new Error("trusted merge candidate ref drifted.");
  }
  let exactPullRequestMerge = null;
  if (pullRequest.state === "open" && main === mergeRequest2.expectedBaseHead) {
    execFileSync(
      "git",
      [
        "fetch",
        "--no-tags",
        "--force",
        "origin",
        `+refs/pull/${mergeRequest2.pullRequestNumber}/merge:refs/remotes/origin/veroxa-controller-pr-merge`
      ],
      { cwd: root, stdio: "pipe" }
    );
    exactPullRequestMerge = runGit([
      "rev-parse",
      "refs/remotes/origin/veroxa-controller-pr-merge"
    ]);
  }
  let integrationOnMain = false;
  try {
    execFileSync(
      "git",
      ["merge-base", "--is-ancestor", checkpoint.git.checkoutCommit, main],
      { cwd: root, stdio: "pipe" }
    );
    integrationOnMain = true;
  } catch {
    integrationOnMain = false;
  }
  const refState = classifyTrustedMergeRefState({
    mainHead: main,
    expectedBaseHead: mergeRequest2.expectedBaseHead,
    integrationCommit: checkpoint.git.checkoutCommit,
    integrationOnMain,
    pullRequest
  });
  if (refState === "pre_cas" && exactPullRequestMerge !== checkpoint.git.checkoutCommit) {
    throw new Error("trusted pull-request integration ref drifted.");
  }
  return refState;
};
var verifyCheckpointFromTrustedCode = (mergeRequest2, checkpoint, pullRequest) => {
  const refState = fetchExactMergeRefs(mergeRequest2, checkpoint, pullRequest);
  if (runGit(["status", "--porcelain"]) !== "") {
    throw new Error("trusted controller checkout is dirty.");
  }
  const candidate = mergeRequest2.expectedCandidateHead;
  const candidateTree = runGit(["rev-parse", `${candidate}^{tree}`]);
  const baseTree = runGit([
    "rev-parse",
    `${mergeRequest2.expectedBaseHead}^{tree}`
  ]);
  const integrationTree = runGit([
    "rev-parse",
    `${checkpoint.git.checkoutCommit}^{tree}`
  ]);
  const parents = runGit([
    "rev-list",
    "--parents",
    "-n",
    "1",
    checkpoint.git.checkoutCommit
  ]).split(/\s+/u).slice(1);
  if (checkpoint.git.candidateTree !== candidateTree || checkpoint.git.baseTree !== baseTree || checkpoint.git.checkoutTree !== integrationTree || integrationTree !== candidateTree || parents.length !== 2 || parents[0] !== mergeRequest2.expectedBaseHead || parents[1] !== candidate) {
    throw new Error(
      "trusted code rejected checkpoint Git identity or parents."
    );
  }
  const sourceSpecs = [
    ["sites", "artifacts/veroxa-sites"],
    ["rootMigrations", "supabase/migrations"],
    ["sitesMigrations", "artifacts/veroxa-sites/supabase/migrations"]
  ];
  for (const [key, prefix] of sourceSpecs) {
    const files = trackedFilesAt(candidate, prefix);
    const source = checkpoint.sources[key];
    if (source.fileCount !== files.length || source.gitTree !== runGit(["rev-parse", `${candidate}:${prefix}`]) || source.sha256 !== treeDigestAt(candidate, files, prefix)) {
      throw new Error(`trusted code rejected checkpoint source ${key}.`);
    }
  }
  for (const path of trustedBoundaryFiles) {
    if (!readAt(candidate, path).equals(readAt(workflowSha, path))) {
      throw new Error(
        `candidate changed trusted boundary ${path}; bootstrap review is required.`
      );
    }
  }
  return refState;
};
var verifyIntegrationCommit = async (integrationCommit, expectedBase, expectedHead, expectedTree) => {
  const identity = await loadGitCommit(integrationCommit);
  if (identity.tree !== expectedTree || identity.parents.length !== 2 || identity.parents[0] !== expectedBase || identity.parents[1] !== expectedHead) {
    throw new Error("hosted integration commit parents or tree drifted.");
  }
};
var loadReviewThreads = async () => {
  const [owner, name] = repository.split("/");
  const graphValue = await jsonFor(`${apiRoot}/graphql`, {
    method: "POST",
    body: JSON.stringify({
      query: "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100){nodes{isResolved isOutdated comments(first:100){nodes{author{login} authorAssociation} pageInfo{hasNextPage}}} pageInfo{hasNextPage}}}}}",
      variables: { owner, name, number: request.pullRequestNumber }
    }),
    headers: { "Content-Type": "application/json" }
  });
  if (!isObject11(graphValue) || Array.isArray(graphValue.errors)) {
    throw new Error("trusted merge review-thread query failed.");
  }
  const data = isObject11(graphValue.data) ? graphValue.data : {};
  const repo = isObject11(data.repository) ? data.repository : {};
  const pull = isObject11(repo.pullRequest) ? repo.pullRequest : {};
  const threads = isObject11(pull.reviewThreads) ? pull.reviewThreads : {};
  if (!Array.isArray(threads.nodes) || !isObject11(threads.pageInfo) || threads.pageInfo.hasNextPage !== false) {
    throw new Error("trusted merge review-thread collection is incomplete.");
  }
  return threads.nodes.map((thread, threadIndex) => {
    if (!isObject11(thread) || !isObject11(thread.comments)) {
      throw new Error(`review thread ${threadIndex} is malformed.`);
    }
    if (!Array.isArray(thread.comments.nodes) || !isObject11(thread.comments.pageInfo) || thread.comments.pageInfo.hasNextPage !== false || typeof thread.isResolved !== "boolean" || typeof thread.isOutdated !== "boolean") {
      throw new Error(`review thread ${threadIndex} is incomplete.`);
    }
    return {
      isResolved: thread.isResolved,
      isOutdated: thread.isOutdated,
      authors: thread.comments.nodes.flatMap((comment) => {
        if (!isObject11(comment) || !isObject11(comment.author)) return [];
        return [
          {
            login: stringAt8(comment.author.login, "review.author.login"),
            association: stringAt8(
              comment.authorAssociation,
              "review.authorAssociation"
            )
          }
        ];
      })
    };
  });
};
var loadMergeEvidence = async (mergeRequest2, pullRequest) => {
  if (loadedCandidateContractSha256 !== mergeRequest2.checkpoint.contractSha256) {
    throw new Error("merge checkpoint does not bind candidate contract bytes.");
  }
  const checkpointRunValue = await jsonFor(
    `${repositoryApi}/actions/runs/${mergeRequest2.checkpoint.runId}/attempts/${mergeRequest2.checkpoint.runAttempt}`
  );
  const checkpointRun = normalizeSuccessfulWorkflowRun(checkpointRunValue);
  if (checkpointRun.id !== mergeRequest2.checkpoint.runId || checkpointRun.runAttempt !== mergeRequest2.checkpoint.runAttempt || checkpointRun.headSha !== mergeRequest2.expectedCandidateHead || checkpointRun.path !== ".github/workflows/ci.yml" || checkpointRun.event !== "pull_request" || checkpointRun.repository !== repository || checkpointRun.headRepository !== repository) {
    throw new Error("trusted merge checkpoint run identity drifted.");
  }
  const checkpointJobsValue = await jsonFor(
    `${repositoryApi}/actions/runs/${checkpointRun.id}/attempts/${checkpointRun.runAttempt}/jobs?per_page=100`
  );
  if (!isObject11(checkpointJobsValue) || !Array.isArray(checkpointJobsValue.jobs)) {
    throw new Error("trusted merge checkpoint jobs are malformed.");
  }
  if (checkpointJobsValue.jobs.length !== 1 || !isObject11(checkpointJobsValue.jobs[0]) || checkpointJobsValue.jobs[0].id !== mergeRequest2.checkpoint.checkRunId || checkpointJobsValue.jobs[0].name !== "CI Checks" || checkpointJobsValue.jobs[0].head_sha !== mergeRequest2.expectedCandidateHead || checkpointJobsValue.jobs[0].status !== "completed" || checkpointJobsValue.jobs[0].conclusion !== "success") {
    throw new Error("trusted merge CI job identity drifted.");
  }
  const checkpointArtifactValue = await jsonFor(
    `${repositoryApi}/actions/artifacts/${mergeRequest2.checkpoint.artifactId}`
  );
  const checkpointPin = {
    ...mergeRequest2.checkpoint,
    headSha: mergeRequest2.expectedCandidateHead,
    eventCount: mergeRequest2.expectedLedgerTail.eventCount,
    finalCommentId: mergeRequest2.expectedLedgerTail.finalCommentId,
    finalEventSha256: mergeRequest2.expectedLedgerTail.finalEventSha256
  };
  const checkpointMetadata = validateCheckpointArtifactMetadata(
    checkpointArtifactValue,
    checkpointRun,
    mergeRequest2.checkpoint.artifactName,
    checkpointPin
  );
  const checkpointArchive = Buffer.from(
    await (await responseFor(checkpointMetadata.archiveDownloadUrl)).arrayBuffer()
  );
  if (`sha256:${sha2562(checkpointArchive)}` !== checkpointMetadata.digest) {
    throw new Error("trusted merge checkpoint archive digest mismatch.");
  }
  const temp = mkdtempSync(join(tmpdir(), "veroxa-checkpoint-"));
  const archivePath = join(temp, "checkpoint.zip");
  writeFileSync(archivePath, checkpointArchive, { mode: 384 });
  let checkpointValue;
  try {
    const entries = execFileSync("unzip", ["-Z1", archivePath], {
      encoding: "utf8",
      maxBuffer: 1e6
    }).trim().split(/\r?\n/u).filter(Boolean);
    if (entries.length !== 1 || entries[0] !== "veroxa-release-checkpoint.json") {
      throw new Error("trusted merge checkpoint archive is not canonical.");
    }
    checkpointValue = JSON.parse(
      execFileSync(
        "unzip",
        ["-p", archivePath, "veroxa-release-checkpoint.json"],
        { encoding: "utf8", maxBuffer: 1e6 }
      )
    );
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  const checkpoint = parseReleaseCheckpointEnvelope(checkpointValue);
  const refState = verifyCheckpointFromTrustedCode(
    mergeRequest2,
    checkpoint,
    pullRequest
  );
  const checkRunsValue = await jsonFor(
    `${repositoryApi}/commits/${mergeRequest2.expectedCandidateHead}/check-runs?filter=latest&per_page=100`
  );
  if (!isObject11(checkRunsValue) || !Array.isArray(checkRunsValue.check_runs)) {
    throw new Error("trusted merge check-run collection is malformed.");
  }
  const requiredNames = /* @__PURE__ */ new Set([
    "CI Checks",
    "Sites Verify",
    "Supabase Verify",
    "Veroxa Verify"
  ]);
  const requiredRawChecks = checkRunsValue.check_runs.filter((value) => {
    if (!isObject11(value)) return false;
    const app = isObject11(value.app) ? value.app : {};
    return requiredNames.has(String(value.name)) && app.slug === "github-actions";
  });
  if (requiredRawChecks.length !== 4) {
    throw new Error("trusted merge requires exactly four canonical checks.");
  }
  const checks = [];
  for (const value of requiredRawChecks) {
    if (!isObject11(value)) throw new Error("trusted check run is malformed.");
    const app = isObject11(value.app) ? value.app : {};
    const detailsUrl = stringAt8(value.details_url, "check.details_url");
    const match = detailsUrl.match(/\/actions\/runs\/(\d+)\/job\/(\d+)/u);
    if (!match) throw new Error("trusted check run is not an Actions job.");
    const associatedRunId = Number(match[1]);
    const associatedJobId = Number(match[2]);
    if (associatedJobId !== value.id) {
      throw new Error("trusted check details URL job identity drifted.");
    }
    const runValue = await jsonFor(
      `${repositoryApi}/actions/runs/${associatedRunId}`
    );
    const run = normalizeSuccessfulWorkflowRun(runValue);
    const expectedPath = value.name === "CI Checks" ? ".github/workflows/ci.yml" : value.name === "Sites Verify" ? ".github/workflows/sites-verify.yml" : value.name === "Supabase Verify" ? ".github/workflows/supabase-verify.yml" : ".github/workflows/veroxa-verify.yml";
    if (run.headSha !== mergeRequest2.expectedCandidateHead || run.event !== "pull_request" || run.path !== expectedPath || run.repository !== repository || run.headRepository !== repository) {
      throw new Error(`trusted ${String(value.name)} run identity drifted.`);
    }
    const jobsValue = await jsonFor(
      `${repositoryApi}/actions/runs/${run.id}/attempts/${run.runAttempt}/jobs?per_page=100`
    );
    if (!isObject11(jobsValue) || !Array.isArray(jobsValue.jobs)) {
      throw new Error("trusted hosted job collection is malformed.");
    }
    const jobs = jobsValue.jobs.filter(
      (job) => isObject11(job) && job.id === value.id
    );
    if (jobs.length !== 1 || !isObject11(jobs[0]) || jobs[0].name !== value.name || jobs[0].head_sha !== mergeRequest2.expectedCandidateHead || jobs[0].status !== "completed" || jobs[0].conclusion !== "success") {
      throw new Error(`trusted ${String(value.name)} job identity drifted.`);
    }
    let baseCommit;
    let integrationCommit;
    let integrationTree;
    let attestationArtifactId;
    if (value.name === "CI Checks") {
      if (run.id !== mergeRequest2.checkpoint.runId || run.runAttempt !== mergeRequest2.checkpoint.runAttempt || value.id !== mergeRequest2.checkpoint.checkRunId) {
        throw new Error("latest CI check is not the pinned checkpoint run.");
      }
      baseCommit = checkpoint.git.baseCommit;
      integrationCommit = checkpoint.git.checkoutCommit;
      integrationTree = checkpoint.git.checkoutTree;
      attestationArtifactId = mergeRequest2.checkpoint.artifactId;
    } else {
      const slug = value.name === "Sites Verify" ? "sites-verify" : value.name === "Supabase Verify" ? "supabase-verify" : "veroxa-verify";
      const artifactName = `${hostedCheckArtifactPrefix}-${slug}-${mergeRequest2.expectedCandidateHead}-${run.id}-${run.runAttempt}`;
      const artifact = await artifactJson(
        await fetchOneRunArtifact(run.id, artifactName),
        artifactName,
        run.id,
        mergeRequest2.expectedCandidateHead,
        "veroxa-hosted-check-attestation.json"
      );
      const attestation = parseHostedCheckAttestation(artifact.value);
      if (attestation.workflowName !== value.name || attestation.workflowPath !== expectedPath || attestation.runId !== run.id || attestation.runAttempt !== run.runAttempt || attestation.pullRequestNumber !== mergeRequest2.pullRequestNumber || attestation.candidateHead !== mergeRequest2.expectedCandidateHead || attestation.baseCommit !== mergeRequest2.expectedBaseHead || attestation.candidateTree !== checkpoint.git.candidateTree || attestation.integrationTree !== checkpoint.git.checkoutTree) {
        throw new Error(`trusted ${String(value.name)} attestation drifted.`);
      }
      await verifyIntegrationCommit(
        attestation.integrationCommit,
        attestation.baseCommit,
        attestation.candidateHead,
        attestation.integrationTree
      );
      baseCommit = attestation.baseCommit;
      integrationCommit = attestation.integrationCommit;
      integrationTree = attestation.integrationTree;
      attestationArtifactId = artifact.id;
    }
    checks.push({
      id: numberAt(value.id, "check.id"),
      name: stringAt8(value.name, "check.name"),
      headSha: stringAt8(value.head_sha, "check.head_sha"),
      status: stringAt8(value.status, "check.status"),
      conclusion: value.conclusion === null ? null : stringAt8(value.conclusion, "check.conclusion"),
      appSlug: stringAt8(app.slug, "check.app.slug"),
      detailsUrl,
      workflowPath: run.path,
      runId: run.id,
      runAttempt: run.runAttempt,
      pullRequestNumber: mergeRequest2.pullRequestNumber,
      baseCommit,
      integrationCommit,
      integrationTree,
      attestationArtifactId
    });
  }
  return {
    checkpoint,
    checkpointValue,
    checks,
    reviewThreads: await loadReviewThreads(),
    refState
  };
};
var findControllerEventComment = (snapshot2, operationId) => {
  const matches = snapshot2.comments.filter((comment) => {
    if (comment.authorLogin !== snapshot2.contract.controllerAuthority.commentAuthorLogin || comment.authorId !== snapshot2.contract.controllerAuthority.commentAuthorId || !comment.body.includes("veroxa-release-transition:v1")) {
      return false;
    }
    try {
      return parseReleaseEventComment(comment.body).evidence.some(
        (item) => item.kind === "controller_operation" && item.digest === operationId
      );
    } catch {
      return false;
    }
  });
  if (matches.length !== 1) {
    throw new Error(
      "controller operation does not resolve to one event comment."
    );
  }
  return matches[0];
};
var validatePostedComment = (value, expectedBody) => {
  const comment = normalizeComment(value);
  if (comment.body !== expectedBody || comment.createdAt !== comment.updatedAt || comment.authorLogin !== "github-actions[bot]" || comment.authorId !== 41898282 || comment.authorType !== "Bot" || Math.abs(Date.parse(comment.createdAt) - Date.now()) > 6e4) {
    throw new Error("posted controller comment identity or time drifted.");
  }
  return comment;
};
var postAuthoritativeLedgerComment = async (issueNumber, body) => validatePostedComment(
  await postLockedLedgerComment({
    unlock: async () => {
      await responseFor(`${repositoryApi}/issues/${issueNumber}/lock`, {
        method: "DELETE"
      });
    },
    post: () => jsonFor(`${repositoryApi}/issues/${issueNumber}/comments`, {
      method: "POST",
      body: JSON.stringify({ body }),
      headers: { "Content-Type": "application/json" }
    }),
    relock: async () => {
      await responseFor(`${repositoryApi}/issues/${issueNumber}/lock`, {
        method: "PUT",
        body: JSON.stringify({ lock_reason: "resolved" }),
        headers: { "Content-Type": "application/json" }
      });
    },
    assertLocked: async () => {
      const issue = normalizeIssue(
        await jsonFor(`${repositoryApi}/issues/${issueNumber}`)
      );
      if (issue.number !== issueNumber || !issue.locked) {
        throw new Error("trusted controller ledger lock readback drifted.");
      }
    }
  }),
  body
);
var assertLockedLedgerIssue = async (issueNumber, expectedBody) => {
  const issue = normalizeIssue(
    await jsonFor(`${repositoryApi}/issues/${issueNumber}`)
  );
  if (issue.number !== issueNumber || issue.body !== expectedBody || !issue.locked || issue.authorLogin !== "github-actions[bot]" || issue.authorId !== 41898282 || issue.authorType !== "Bot") {
    throw new Error(
      "successor ledger issue identity, controller ownership, or lock readback drifted."
    );
  }
  return issue;
};
var matchingSuccessorLedgerIssues = async (initializationKey, trustedAuthor) => {
  const matches = [];
  for (let page = 1; ; page += 1) {
    const value = await jsonFor(
      `${repositoryApi}/issues?state=all&per_page=100&page=${page}`
    );
    if (!Array.isArray(value)) {
      throw new Error("successor ledger issue listing is malformed.");
    }
    for (const item of value) {
      if (isTrustedSuccessorLedgerMarkerMatch(
        item,
        initializationKey,
        trustedAuthor
      )) {
        matches.push(normalizeIssue(item));
      }
    }
    if (value.length < 100) return matches;
  }
};
var genesisForInitialization = (initializeRequest, occurredAt) => parseReleaseEventComment(
  formatReleaseEventComment({
    schemaVersion: 1,
    recordKind: "veroxa_release_transition",
    releaseId: initializeRequest.releaseId,
    sequence: 0,
    from: null,
    to: "planned",
    status: "WORKING",
    candidateHead: null,
    occurredAt,
    previousEventSha256: null,
    evidence: [
      {
        kind: "release_contract",
        url: `https://github.com/${repository}/blob/${initializeRequest.expectedCandidateHead}/${releaseContractPath}`,
        description: "Exact draft v2 seed admitted by the main-sourced successor controller.",
        digest: null
      },
      {
        kind: "connected_baseline",
        url: `https://github.com/${repository}/issues/${initializeRequest.predecessorLedgerTail.issueNumber}`,
        description: "Exact closed predecessor ledger tail was validated before successor genesis.",
        digest: initializeRequest.predecessorLedgerTail.finalEventSha256
      },
      {
        kind: "controller_operation",
        url: controllerRunUrl,
        description: `Pinned controller initialize_release operation ${initializeRequest.operationId} created this ledger genesis.`,
        digest: initializeRequest.operationId
      }
    ],
    blocker: null
  })
);
var findInitializationGenesis = (comments, initializeRequest) => {
  const matching = comments.filter((comment) => {
    if (comment.authorLogin !== "github-actions[bot]" || comment.authorId !== 41898282 || comment.authorType !== "Bot") {
      return false;
    }
    try {
      const event = parseReleaseEventComment(comment.body);
      return event.releaseId === initializeRequest.releaseId && event.sequence === 0 && event.from === null && event.to === "planned" && event.status === "WORKING" && event.candidateHead === null && event.previousEventSha256 === null && event.evidence.some(
        (evidence) => evidence.kind === "controller_operation" && evidence.digest === initializeRequest.operationId
      );
    } catch {
      return false;
    }
  });
  if (matching.length > 1) {
    throw new Error(
      "initialize_release found multiple controller genesis comments for one operation."
    );
  }
  return matching[0] ?? null;
};
var initializationReceiptFromGenesis = async (initializeRequest, plan, genesis) => {
  const event = parseReleaseEventComment(genesis.body);
  const operations = event.evidence.filter(
    (evidence) => evidence.kind === "controller_operation"
  );
  if (operations.length !== 1 || operations[0]?.digest !== initializeRequest.operationId) {
    throw new Error(
      "successor genesis does not bind one exact initialize_release operation."
    );
  }
  const match = operations[0].url.match(
    /^https:\/\/github\.com\/farazmunirgohar-vxa\/Veroxa\/actions\/runs\/([1-9][0-9]*)\/attempts\/([1-9][0-9]*)$/u
  );
  if (!match) {
    throw new Error("successor genesis controller provenance URL is malformed.");
  }
  const genesisRunId = Number(match[1]);
  const genesisRunAttempt = Number(match[2]);
  const provenanceRun = await jsonFor(
    `${repositoryApi}/actions/runs/${genesisRunId}/attempts/${genesisRunAttempt}`
  );
  const provenanceActor = isObject11(provenanceRun) && isObject11(provenanceRun.actor) ? provenanceRun.actor : {};
  const provenanceTriggeringActor = isObject11(provenanceRun) && isObject11(provenanceRun.triggering_actor) ? provenanceRun.triggering_actor : {};
  const provenanceWorkflowSha = isObject11(provenanceRun) ? stringAt8(provenanceRun.head_sha, "genesis controller run head_sha") : "";
  if (!isObject11(provenanceRun) || provenanceRun.id !== genesisRunId || provenanceRun.run_attempt !== genesisRunAttempt || provenanceRun.path !== workflowPath || provenanceRun.event !== "workflow_dispatch" && provenanceRun.event !== "issue_comment" || !/^[a-f0-9]{40}$/.test(provenanceWorkflowSha) || provenanceActor.login !== repositoryOwner || provenanceActor.id !== 287048686 || provenanceTriggeringActor.login !== repositoryOwner) {
    throw new Error("successor genesis controller-run provenance drifted.");
  }
  const intentArtifactName = `${controllerOperationArtifactPrefix}-${initializeRequest.operationId}-${genesisRunId}-${genesisRunAttempt}`;
  const intentArtifact = await artifactJson(
    await fetchOneRunArtifact(genesisRunId, intentArtifactName),
    intentArtifactName,
    genesisRunId,
    provenanceWorkflowSha,
    controllerOperationIntentFilename
  );
  const genesisIntent = parseControllerOperationIntent(intentArtifact.value);
  if (genesisIntent.operationId !== initializeRequest.operationId || genesisIntent.requestSha256 !== requestSha256 || genesisIntent.operation !== "initialize_release" || genesisIntent.releaseId !== initializeRequest.releaseId || genesisIntent.expectedCandidateHead !== initializeRequest.expectedCandidateHead || genesisIntent.expectedBaseHead !== initializeRequest.expectedBaseHead || genesisIntent.expectedLedgerTailSha256 !== plan.predecessorTailSha256 || genesisIntent.runId !== genesisRunId || genesisIntent.runAttempt !== genesisRunAttempt || genesisIntent.workflowSha !== provenanceWorkflowSha) {
    throw new Error(
      "successor genesis immutable operation intent does not bind the exact request."
    );
  }
  return parseSuccessorReleaseInitializationReceipt({
    schemaVersion: 1,
    recordKind: "veroxa_release_initialization",
    state: "seed_pending",
    initializationKey: plan.initializationKey,
    operationId: initializeRequest.operationId,
    requestSha256: genesisIntent.requestSha256,
    draftSha256: plan.draftSha256,
    controllerRunId: genesisRunId,
    controllerRunAttempt: genesisRunAttempt,
    controllerWorkflowSha: provenanceWorkflowSha,
    predecessorReleaseId: initializeRequest.predecessorLedgerTail.releaseId,
    predecessorIssueNumber: initializeRequest.predecessorLedgerTail.issueNumber,
    predecessorTailSha256: plan.predecessorTailSha256,
    seedCandidateHead: initializeRequest.expectedCandidateHead,
    seedBaseHead: initializeRequest.expectedBaseHead
  });
};
var writeInitializationResult = async (initializeRequest, plan, issue, genesis) => {
  const output = process.env.VEROXA_CONTROLLER_RESULT_OUTPUT;
  if (!output) throw new Error("VEROXA_CONTROLLER_RESULT_OUTPUT is required.");
  const receipt = await initializationReceiptFromGenesis(
    initializeRequest,
    plan,
    genesis
  );
  writeFileSync(
    output,
    `${JSON.stringify(
      {
        schemaVersion: 1,
        recordKind: "veroxa_controller_operation_result",
        operationId: initializeRequest.operationId,
        operation: "initialize_release",
        releaseId: initializeRequest.releaseId,
        pullRequestNumber: initializeRequest.pullRequestNumber,
        candidateHead: initializeRequest.expectedCandidateHead,
        baseHead: initializeRequest.expectedBaseHead,
        initialization: {
          receipt,
          issueNumber: issue.number,
          issueUrl: issue.url,
          issueBodySha256: sha2562(issue.body),
          genesisCommentId: genesis.id,
          genesisEventSha256: releaseEventSha256(
            parseReleaseEventComment(genesis.body)
          )
        }
      },
      null,
      2
    )}
`,
    { encoding: "utf8", mode: 384 }
  );
};
var writeResult = (operation, state, comment) => {
  const output = process.env.VEROXA_CONTROLLER_RESULT_OUTPUT;
  if (!output) throw new Error("VEROXA_CONTROLLER_RESULT_OUTPUT is required.");
  writeFileSync(
    output,
    `${JSON.stringify(
      {
        schemaVersion: 1,
        recordKind: "veroxa_controller_operation_result",
        operationId: request.operationId,
        operation,
        releaseId: request.releaseId,
        pullRequestNumber: request.pullRequestNumber,
        candidateHead: request.expectedCandidateHead,
        baseHead: request.expectedBaseHead,
        gate: state.currentGate,
        status: state.status,
        mergeCommit: state.mergeCommit,
        eventSequence: state.lastEvent.sequence,
        eventCommentId: comment.id
      },
      null,
      2
    )}
`,
    { encoding: "utf8", mode: 384 }
  );
};
if (request.operation === "initialize_release") {
  const initializationSnapshot = await loadInitializationSnapshot(request);
  const plan = validateTrustedReleaseInitializationRequest(
    request,
    initializationSnapshot
  );
  const issueBody = renderSuccessorReleaseLedgerBody(
    plan.draft,
    plan.initializationKey
  );
  const matchingIssues = await matchingSuccessorLedgerIssues(
    plan.initializationKey,
    {
      login: initializationSnapshot.candidateContract.controllerAuthority.commentAuthorLogin,
      id: initializationSnapshot.candidateContract.controllerAuthority.commentAuthorId,
      type: initializationSnapshot.candidateContract.controllerAuthority.commentAuthorType
    }
  );
  if (matchingIssues.length > 1) {
    throw new Error(
      "initialize_release found competing ledger issues for one immutable initialization key."
    );
  }
  let issue = matchingIssues[0];
  if (!issue) {
    issue = normalizeIssue(
      await jsonFor(`${repositoryApi}/issues`, {
        method: "POST",
        body: JSON.stringify({
          title: `Release ledger: ${request.releaseId}`,
          body: issueBody
        }),
        headers: { "Content-Type": "application/json" }
      })
    );
  }
  if (issue.state !== "open" || issue.body !== issueBody) {
    throw new Error(
      "initialize_release ledger issue is not the exact open immutable successor body."
    );
  }
  if (!issue.locked) {
    await responseFor(`${repositoryApi}/issues/${issue.number}/lock`, {
      method: "PUT",
      body: JSON.stringify({ lock_reason: "resolved" }),
      headers: { "Content-Type": "application/json" }
    });
  }
  issue = await assertLockedLedgerIssue(issue.number, issueBody);
  let comments = await loadComments(issue.number);
  const trustedTransitionCount = comments.filter((comment) => {
    if (comment.authorLogin !== "github-actions[bot]" || comment.authorId !== 41898282 || comment.authorType !== "Bot" || !comment.body.includes("veroxa-release-transition:v1")) {
      return false;
    }
    try {
      parseReleaseEventComment(comment.body);
      return true;
    } catch {
      return false;
    }
  }).length;
  let genesis = findInitializationGenesis(comments, request);
  if (trustedTransitionCount !== (genesis ? 1 : 0)) {
    throw new Error(
      "initialize_release ledger already has a non-genesis trusted transition."
    );
  }
  if (!genesis) {
    const event = genesisForInitialization(request, (/* @__PURE__ */ new Date()).toISOString());
    await postAuthoritativeLedgerComment(
      issue.number,
      formatReleaseEventComment(event)
    );
    issue = await assertLockedLedgerIssue(issue.number, issueBody);
    comments = await loadComments(issue.number);
    genesis = findInitializationGenesis(comments, request);
  }
  if (!genesis) {
    throw new Error(
      "initialize_release did not reconcile its bot-authored genesis comment."
    );
  }
  if (comments.filter((comment) => {
    try {
      return comment.authorLogin === "github-actions[bot]" && comment.authorId === 41898282 && comment.authorType === "Bot" && parseReleaseEventComment(comment.body).releaseId === request.releaseId;
    } catch {
      return false;
    }
  }).length !== 1) {
    throw new Error(
      "initialize_release readback does not contain exactly one bot genesis event."
    );
  }
  await writeInitializationResult(request, plan, issue, genesis);
  console.log(
    `PASS: trusted controller initialized locked successor ledger ${issue.number}.`
  );
  process.exit(0);
}
if (request.operation === "append_event") {
  let snapshot2 = await loadSnapshot();
  let applied = trustedAppendAppliedState(request, snapshot2);
  if (!applied.applied) {
    const occurredAt = (/* @__PURE__ */ new Date()).toISOString();
    const event = materializeTrustedAppendEvent(
      request,
      controllerRunUrl,
      occurredAt
    );
    const body = validateTrustedAppendRequest(
      request,
      snapshot2,
      event,
      occurredAt
    );
    await postAuthoritativeLedgerComment(
      snapshot2.contract.mutableStateAuthority.issueNumber,
      body
    );
    snapshot2 = await loadSnapshot();
    applied = trustedAppendAppliedState(request, snapshot2);
  }
  if (!applied.applied) {
    throw new Error("trusted append did not become the exact idempotent tail.");
  }
  if (applied.needsIssueClose) {
    await jsonFor(
      `${repositoryApi}/issues/${snapshot2.contract.mutableStateAuthority.issueNumber}`,
      {
        method: "PATCH",
        body: JSON.stringify({ state: "closed" }),
        headers: { "Content-Type": "application/json" }
      }
    );
    snapshot2 = await loadSnapshot();
  }
  const state = validateReleaseLedger(
    snapshot2.contract,
    snapshot2.issue,
    snapshot2.comments,
    request.event.candidateHead
  );
  const comment = findControllerEventComment(snapshot2, request.operationId);
  writeResult("append_event", state, comment);
  console.log(
    `PASS: trusted controller reconciled release event ${state.lastEvent.sequence}.`
  );
  process.exit(0);
}
var mergeRequest = request;
var snapshot = await loadSnapshot();
var appliedMergeEvent = trustedMergeAppliedEvent(mergeRequest, snapshot);
if (!appliedMergeEvent) {
  let evidence = await loadMergeEvidence(mergeRequest, snapshot.pullRequest);
  let refAction = trustedMergeRefAction(
    evidence.refState,
    snapshot.pullRequest.state
  );
  if (refAction === "reconcile_closed") {
    validateTrustedMergeRecovery(
      mergeRequest,
      snapshot,
      evidence.checkpointValue,
      evidence.checks,
      evidence.reviewThreads
    );
  } else if (refAction === "write_cas") {
    validateTrustedMergeRequest(
      mergeRequest,
      snapshot,
      evidence.checkpointValue,
      evidence.checks,
      evidence.reviewThreads
    );
  }
  if (refAction === "write_cas") {
    snapshot = await loadSnapshot();
    evidence = await loadMergeEvidence(mergeRequest, snapshot.pullRequest);
    refAction = trustedMergeRefAction(
      evidence.refState,
      snapshot.pullRequest.state
    );
    if (refAction === "write_cas") {
      validateTrustedMergeRequest(
        mergeRequest,
        snapshot,
        evidence.checkpointValue,
        evidence.checks,
        evidence.reviewThreads
      );
      execFileSync(
        "git",
        [
          "push",
          `--force-with-lease=refs/heads/main:${mergeRequest.expectedBaseHead}`,
          "origin",
          `${evidence.checkpoint.git.checkoutCommit}:refs/heads/main`
        ],
        {
          cwd: root,
          env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
          stdio: "pipe"
        }
      );
      refAction = "wait_for_reconciliation";
    }
  }
  if (refAction === "wait_for_reconciliation") {
    let mergedSnapshot = null;
    for (let attempt = 1; attempt <= 12; attempt += 1) {
      const candidateSnapshot = await loadSnapshot();
      if (candidateSnapshot.pullRequest.state === "closed") {
        if (!candidateSnapshot.pullRequest.merged || candidateSnapshot.pullRequest.mergeCommitSha !== evidence.checkpoint.git.checkoutCommit) {
          throw new Error(
            "GitHub closed the pull request with the wrong merge identity."
          );
        }
        mergedSnapshot = candidateSnapshot;
        break;
      }
      if (attempt < 12) {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 2e3));
      }
    }
    if (!mergedSnapshot) {
      throw new Error(
        "exact ref-CAS is applied but GitHub has not reconciled the PR yet; retry the same operation."
      );
    }
    snapshot = mergedSnapshot;
  }
  evidence = await loadMergeEvidence(mergeRequest, snapshot.pullRequest);
  if (evidence.refState !== "cas_applied") {
    throw new Error("trusted merge recovery lost the applied ref-CAS state.");
  }
  validateTrustedMergeRecovery(
    mergeRequest,
    snapshot,
    evidence.checkpointValue,
    evidence.checks,
    evidence.reviewThreads
  );
  const mergeCommit = snapshot.pullRequest.mergeCommitSha;
  if (!mergeCommit) throw new Error("trusted merge commit is missing.");
  const event = mergeEventFor(
    mergeRequest,
    mergeCommit,
    (/* @__PURE__ */ new Date()).toISOString(),
    controllerRunUrl
  );
  const body = validateTrustedMergeEventAppend(
    mergeRequest,
    snapshot,
    event,
    event.occurredAt
  );
  await postAuthoritativeLedgerComment(
    snapshot.contract.mutableStateAuthority.issueNumber,
    body
  );
  snapshot = await loadSnapshot();
  appliedMergeEvent = trustedMergeAppliedEvent(mergeRequest, snapshot);
}
if (!appliedMergeEvent) {
  throw new Error(
    "trusted merge event did not become the idempotent live tail."
  );
}
var mergedState = validateReleaseLedger(
  snapshot.contract,
  snapshot.issue,
  snapshot.comments,
  mergeRequest.expectedCandidateHead
);
var mergeComment = findControllerEventComment(snapshot, request.operationId);
writeResult("merge", mergedState, mergeComment);
console.log(
  `PASS: trusted controller reconciled exact merge ${mergedState.mergeCommit}.`
);
