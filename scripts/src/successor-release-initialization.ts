import { createHash } from "node:crypto";
import { stableJson, type ReleaseLedgerTailCommitment } from "./release-ledger";

const digestPattern = /^[a-f0-9]{64}$/;
const commitPattern = /^[a-f0-9]{40}$/;
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const exactKeys = (
  value: Record<string, unknown>,
  expected: readonly string[],
  path: string,
): void => {
  const allowed = new Set(expected);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new Error(`${path}.${key} is not supported.`);
  }
  for (const key of expected) {
    if (!(key in value)) throw new Error(`${path}.${key} is required.`);
  }
};

const stringAt = (value: unknown, path: string, minLength = 1): string => {
  if (typeof value !== "string" || value.trim().length < minLength) {
    throw new Error(`${path} must be a non-empty string.`);
  }
  return value;
};

const positiveIntegerAt = (value: unknown, path: string): number => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(`${path} must be a positive integer.`);
  }
  return value;
};

const digestAt = (value: unknown, path: string): string => {
  const digest = stringAt(value, path);
  if (!digestPattern.test(digest)) {
    throw new Error(`${path} must be a lowercase SHA-256 digest.`);
  }
  return digest;
};

const commitAt = (value: unknown, path: string): string => {
  const commit = stringAt(value, path);
  if (!commitPattern.test(commit)) {
    throw new Error(`${path} must be a lowercase Git commit.`);
  }
  return commit;
};

export interface SuccessorReleaseDraft {
  schemaVersion: 1;
  recordKind: "veroxa_successor_release_draft";
  releaseId: string;
  outcome: string;
  acceptanceCriteria: string[];
  pullRequestNumber: number;
  sourceBranch: string;
}

export interface SuccessorReleaseInitializationReceipt {
  schemaVersion: 1;
  recordKind: "veroxa_release_initialization";
  state: "seed_pending";
  initializationKey: string;
  operationId: string;
  requestSha256: string;
  draftSha256: string;
  controllerRunId: number;
  controllerRunAttempt: number;
  controllerWorkflowSha: string;
  predecessorReleaseId: string;
  predecessorIssueNumber: number;
  predecessorTailSha256: string;
  /** Immutable draft head consumed by initialize_release. */
  seedCandidateHead: string;
  /** Exact main head against which the draft was admitted. */
  seedBaseHead: string;
}

export const successorReleaseDraftSha256 = (
  draft: SuccessorReleaseDraft,
): string => createHash("sha256").update(stableJson(draft)).digest("hex");

export const successorInitializationKey = (
  draft: SuccessorReleaseDraft,
  expectedCandidateHead: string,
  expectedBaseHead: string,
): string =>
  createHash("sha256")
    .update(
      stableJson({
        draft,
        expectedCandidateHead,
        expectedBaseHead,
      }),
    )
    .digest("hex");

export function parseSuccessorReleaseDraft(value: unknown): SuccessorReleaseDraft {
  if (!isObject(value)) throw new Error("successor release draft must be an object.");
  exactKeys(
    value,
    [
      "schemaVersion",
      "recordKind",
      "releaseId",
      "outcome",
      "acceptanceCriteria",
      "pullRequestNumber",
      "sourceBranch",
    ],
    "successorReleaseDraft",
  );
  const releaseId = stringAt(value.releaseId, "successorReleaseDraft.releaseId", 3);
  if (!/^[a-z0-9][a-z0-9-]{2,80}$/.test(releaseId)) {
    throw new Error("successorReleaseDraft.releaseId is invalid.");
  }
  if (
    value.schemaVersion !== 1 ||
    value.recordKind !== "veroxa_successor_release_draft"
  ) {
    throw new Error("successor release draft identity is invalid.");
  }
  const outcome = stringAt(value.outcome, "successorReleaseDraft.outcome", 20);
  if (
    !Array.isArray(value.acceptanceCriteria) ||
    value.acceptanceCriteria.length < 3 ||
    value.acceptanceCriteria.some(
      (criterion) => typeof criterion !== "string" || criterion.trim().length < 10,
    ) ||
    new Set(value.acceptanceCriteria).size !== value.acceptanceCriteria.length
  ) {
    throw new Error(
      "successorReleaseDraft.acceptanceCriteria must contain unique measurable criteria.",
    );
  }
  const pullRequestNumber = positiveIntegerAt(
    value.pullRequestNumber,
    "successorReleaseDraft.pullRequestNumber",
  );
  const sourceBranch = stringAt(
    value.sourceBranch,
    "successorReleaseDraft.sourceBranch",
    3,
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
    sourceBranch,
  };
}

export function parseSuccessorReleaseInitializationReceipt(
  value: unknown,
): SuccessorReleaseInitializationReceipt {
  if (!isObject(value)) {
    throw new Error("successor release initialization receipt must be an object.");
  }
  exactKeys(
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
      "seedBaseHead",
    ],
    "successorReleaseInitialization",
  );
  if (
    value.schemaVersion !== 1 ||
    value.recordKind !== "veroxa_release_initialization" ||
    value.state !== "seed_pending"
  ) {
    throw new Error("successor release initialization receipt identity is invalid.");
  }
  return {
    schemaVersion: 1,
    recordKind: "veroxa_release_initialization",
    state: "seed_pending",
    initializationKey: digestAt(
      value.initializationKey,
      "successorReleaseInitialization.initializationKey",
    ),
    operationId: digestAt(value.operationId, "successorReleaseInitialization.operationId"),
    requestSha256: digestAt(
      value.requestSha256,
      "successorReleaseInitialization.requestSha256",
    ),
    draftSha256: digestAt(
      value.draftSha256,
      "successorReleaseInitialization.draftSha256",
    ),
    controllerRunId: positiveIntegerAt(
      value.controllerRunId,
      "successorReleaseInitialization.controllerRunId",
    ),
    controllerRunAttempt: positiveIntegerAt(
      value.controllerRunAttempt,
      "successorReleaseInitialization.controllerRunAttempt",
    ),
    controllerWorkflowSha: commitAt(
      value.controllerWorkflowSha,
      "successorReleaseInitialization.controllerWorkflowSha",
    ),
    predecessorReleaseId: stringAt(
      value.predecessorReleaseId,
      "successorReleaseInitialization.predecessorReleaseId",
      3,
    ),
    predecessorIssueNumber: positiveIntegerAt(
      value.predecessorIssueNumber,
      "successorReleaseInitialization.predecessorIssueNumber",
    ),
    predecessorTailSha256: digestAt(
      value.predecessorTailSha256,
      "successorReleaseInitialization.predecessorTailSha256",
    ),
    seedCandidateHead: commitAt(
      value.seedCandidateHead,
      "successorReleaseInitialization.seedCandidateHead",
    ),
    seedBaseHead: commitAt(
      value.seedBaseHead,
      "successorReleaseInitialization.seedBaseHead",
    ),
  };
}

export const successorPredecessorTailSha256 = (
  tail: ReleaseLedgerTailCommitment,
): string => createHash("sha256").update(stableJson(tail)).digest("hex");

export const successorLedgerInitializationMarker =
  "veroxa-successor-release-initialization:v1" as const;

export interface SuccessorLedgerTrustedAuthor {
  login: string;
  id: number;
  type: string;
}

/**
 * Treat an existing issue as an initialization reconciliation candidate only
 * after its author is authenticated. The exact immutable body and lock are
 * deliberately checked later so a trusted-but-drifted ledger still fails
 * closed instead of causing the controller to create a duplicate ledger.
 */
export const isTrustedSuccessorLedgerMarkerMatch = (
  value: unknown,
  initializationKey: string,
  trustedAuthor: SuccessorLedgerTrustedAuthor,
): boolean => {
  if (!isObject(value) || "pull_request" in value || typeof value.body !== "string") {
    return false;
  }
  const author = isObject(value.user) ? value.user : null;
  const marker =
    `<!-- ${successorLedgerInitializationMarker} ${initializationKey} -->`;
  return (
    value.body.includes(marker) &&
    author?.login === trustedAuthor.login &&
    author.id === trustedAuthor.id &&
    author.type === trustedAuthor.type
  );
};

export const renderSuccessorReleaseLedgerBody = (
  draft: SuccessorReleaseDraft,
  initializationKey: string,
): string =>
  [
    "<!-- veroxa-release-ledger:v1 -->",
    `<!-- ${successorLedgerInitializationMarker} ${initializationKey} -->`,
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
    ...draft.acceptanceCriteria.map((criterion) => `- ${criterion}`),
  ].join("\n");

export const receiptControllerRunUrl = (
  receipt: SuccessorReleaseInitializationReceipt,
): string =>
  `https://github.com/farazmunirgohar-vxa/Veroxa/actions/runs/${receipt.controllerRunId}/attempts/${receipt.controllerRunAttempt}`;
