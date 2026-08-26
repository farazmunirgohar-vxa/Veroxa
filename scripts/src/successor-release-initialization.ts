import { createHash } from "node:crypto";
import {
  releaseLedgerMarker,
  stableJson,
  type ReleaseLedgerTailCommitment,
} from "./release-ledger";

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

const ledgerTextAt = (
  value: unknown,
  path: string,
  minLength: number,
): string => {
  const text = stringAt(value, path, minLength);
  if (
    text !== text.trim() ||
    text.length > 1_000 ||
    /[\r\n]/u.test(text) ||
    text.includes("<!--") ||
    text.includes("-->") ||
    /^(?:[-*]\s*)*(?:status|release status|current gate|next gate|blocker)\s*:/iu.test(
      text,
    )
  ) {
    throw new Error(`${path} must be one canonical marker-free line.`);
  }
  return text;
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
  genesisControllerRunId: number;
  genesisControllerRunAttempt: number;
  genesisControllerWorkflowSha: string;
  predecessorReleaseId: string;
  predecessorIssueNumber: number;
  predecessorTailSha256: string;
  /** Exact bot reservation comment that serializes this predecessor lineage. */
  predecessorReservationCommentId: number;
  /** SHA-256 of the immutable canonical reservation comment body. */
  predecessorReservationSha256: string;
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

export function parseSuccessorReleaseDraft(
  value: unknown,
): SuccessorReleaseDraft {
  if (!isObject(value))
    throw new Error("successor release draft must be an object.");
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
  const releaseId = stringAt(
    value.releaseId,
    "successorReleaseDraft.releaseId",
    3,
  );
  if (!/^[a-z0-9][a-z0-9-]{2,80}$/.test(releaseId)) {
    throw new Error("successorReleaseDraft.releaseId is invalid.");
  }
  if (
    value.schemaVersion !== 1 ||
    value.recordKind !== "veroxa_successor_release_draft"
  ) {
    throw new Error("successor release draft identity is invalid.");
  }
  const outcome = ledgerTextAt(
    value.outcome,
    "successorReleaseDraft.outcome",
    20,
  );
  if (
    !Array.isArray(value.acceptanceCriteria) ||
    value.acceptanceCriteria.length < 3 ||
    value.acceptanceCriteria.length > 50
  ) {
    throw new Error(
      "successorReleaseDraft.acceptanceCriteria must contain unique measurable criteria.",
    );
  }
  const acceptanceCriteria = value.acceptanceCriteria.map((criterion, index) =>
    ledgerTextAt(
      criterion,
      `successorReleaseDraft.acceptanceCriteria[${index}]`,
      10,
    ),
  );
  if (new Set(acceptanceCriteria).size !== acceptanceCriteria.length) {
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
    acceptanceCriteria,
    pullRequestNumber,
    sourceBranch,
  };
}

export function parseSuccessorReleaseInitializationReceipt(
  value: unknown,
): SuccessorReleaseInitializationReceipt {
  if (!isObject(value)) {
    throw new Error(
      "successor release initialization receipt must be an object.",
    );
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
    ],
    "successorReleaseInitialization",
  );
  if (
    value.schemaVersion !== 1 ||
    value.recordKind !== "veroxa_release_initialization" ||
    value.state !== "seed_pending"
  ) {
    throw new Error(
      "successor release initialization receipt identity is invalid.",
    );
  }
  return {
    schemaVersion: 1,
    recordKind: "veroxa_release_initialization",
    state: "seed_pending",
    initializationKey: digestAt(
      value.initializationKey,
      "successorReleaseInitialization.initializationKey",
    ),
    operationId: digestAt(
      value.operationId,
      "successorReleaseInitialization.operationId",
    ),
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
    genesisControllerRunId: positiveIntegerAt(
      value.genesisControllerRunId,
      "successorReleaseInitialization.genesisControllerRunId",
    ),
    genesisControllerRunAttempt: positiveIntegerAt(
      value.genesisControllerRunAttempt,
      "successorReleaseInitialization.genesisControllerRunAttempt",
    ),
    genesisControllerWorkflowSha: commitAt(
      value.genesisControllerWorkflowSha,
      "successorReleaseInitialization.genesisControllerWorkflowSha",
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
    predecessorReservationCommentId: positiveIntegerAt(
      value.predecessorReservationCommentId,
      "successorReleaseInitialization.predecessorReservationCommentId",
    ),
    predecessorReservationSha256: digestAt(
      value.predecessorReservationSha256,
      "successorReleaseInitialization.predecessorReservationSha256",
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
export const successorLedgerPredecessorClaimMarker =
  "veroxa-successor-predecessor-tail-claim:v1" as const;
export const successorPredecessorReservationMarker =
  "veroxa-successor-predecessor-reservation:v1" as const;
export const successorPredecessorReservationCommentPrefix =
  `<!-- ${successorPredecessorReservationMarker} -->\n` as const;

export const hasExactSuccessorPredecessorReservationPrefix = (
  body: string,
): boolean => body.startsWith(successorPredecessorReservationCommentPrefix);

export interface SuccessorPredecessorReservation {
  schemaVersion: 1;
  recordKind: "veroxa_successor_predecessor_reservation";
  predecessorTailSha256: string;
  initializationKey: string;
  operationId: string;
  releaseId: string;
  pullRequestNumber: number;
  seedCandidateHead: string;
  seedBaseHead: string;
}

const successorPredecessorReservationKeys = [
  "schemaVersion",
  "recordKind",
  "predecessorTailSha256",
  "initializationKey",
  "operationId",
  "releaseId",
  "pullRequestNumber",
  "seedCandidateHead",
  "seedBaseHead",
] as const;

export const parseSuccessorPredecessorReservation = (
  value: unknown,
): SuccessorPredecessorReservation => {
  if (!isObject(value)) {
    throw new Error("successor predecessor reservation must be an object.");
  }
  exactKeys(
    value,
    successorPredecessorReservationKeys,
    "successorPredecessorReservation",
  );
  if (
    value.schemaVersion !== 1 ||
    value.recordKind !== "veroxa_successor_predecessor_reservation"
  ) {
    throw new Error("successor predecessor reservation identity is invalid.");
  }
  const releaseId = stringAt(
    value.releaseId,
    "successorPredecessorReservation.releaseId",
    3,
  );
  if (!/^[a-z0-9][a-z0-9-]{2,80}$/.test(releaseId)) {
    throw new Error("successor predecessor reservation releaseId is invalid.");
  }
  return {
    schemaVersion: 1,
    recordKind: "veroxa_successor_predecessor_reservation",
    predecessorTailSha256: digestAt(
      value.predecessorTailSha256,
      "successorPredecessorReservation.predecessorTailSha256",
    ),
    initializationKey: digestAt(
      value.initializationKey,
      "successorPredecessorReservation.initializationKey",
    ),
    operationId: digestAt(
      value.operationId,
      "successorPredecessorReservation.operationId",
    ),
    releaseId,
    pullRequestNumber: positiveIntegerAt(
      value.pullRequestNumber,
      "successorPredecessorReservation.pullRequestNumber",
    ),
    seedCandidateHead: commitAt(
      value.seedCandidateHead,
      "successorPredecessorReservation.seedCandidateHead",
    ),
    seedBaseHead: commitAt(
      value.seedBaseHead,
      "successorPredecessorReservation.seedBaseHead",
    ),
  };
};

export const renderSuccessorPredecessorReservationComment = (
  reservation: SuccessorPredecessorReservation,
): string => {
  const parsed = parseSuccessorPredecessorReservation(reservation);
  return `${successorPredecessorReservationCommentPrefix}${stableJson(parsed)}`;
};

export const parseSuccessorPredecessorReservationComment = (
  body: string,
): SuccessorPredecessorReservation => {
  const prefix = successorPredecessorReservationCommentPrefix;
  if (!body.startsWith(prefix) || body.indexOf(prefix, prefix.length) !== -1) {
    throw new Error(
      "successor predecessor reservation marker is not canonical.",
    );
  }
  let value: unknown;
  try {
    value = JSON.parse(body.slice(prefix.length));
  } catch {
    throw new Error("successor predecessor reservation JSON is malformed.");
  }
  const parsed = parseSuccessorPredecessorReservation(value);
  if (body !== renderSuccessorPredecessorReservationComment(parsed)) {
    throw new Error(
      "successor predecessor reservation comment is not canonical.",
    );
  }
  return parsed;
};

export const reconcileSuccessorPredecessorReservations = (
  reservations: readonly SuccessorPredecessorReservation[],
  expected: SuccessorPredecessorReservation,
): "vacant" | "reserved" => {
  const canonicalExpected = parseSuccessorPredecessorReservation(expected);
  if (reservations.length > 1) {
    throw new Error(
      "predecessor has competing trusted successor reservations.",
    );
  }
  if (reservations.length === 0) return "vacant";
  const existing = parseSuccessorPredecessorReservation(reservations[0]);
  if (stableJson(existing) !== stableJson(canonicalExpected)) {
    throw new Error(
      "predecessor is reserved by a different successor request.",
    );
  }
  return "reserved";
};

export interface SuccessorLedgerTrustedAuthor {
  login: string;
  id: number;
  type: string;
}

export interface TrustedSuccessorLedgerHeader {
  initializationKey: string;
  predecessorTailSha256: string;
}

const exactMarkerCount = (body: string, marker: string): number =>
  body.split(marker).length - 1;

/**
 * A trusted successor claim exists only in the exact immutable header. Marker
 * text in release prose is never authority, and duplicate/misplaced markers
 * invalidate the issue instead of reserving either key.
 */
export const trustedSuccessorLedgerHeader = (
  value: unknown,
  trustedAuthor: SuccessorLedgerTrustedAuthor,
): TrustedSuccessorLedgerHeader | null => {
  if (
    !isObject(value) ||
    "pull_request" in value ||
    typeof value.body !== "string"
  ) {
    return null;
  }
  const author = isObject(value.user) ? value.user : null;
  if (
    author?.login !== trustedAuthor.login ||
    author.id !== trustedAuthor.id ||
    author.type !== trustedAuthor.type
  ) {
    return null;
  }
  const lines = value.body.split("\n");
  const initialization = lines[1]?.match(
    new RegExp(
      `^<!-- ${successorLedgerInitializationMarker} ([a-f0-9]{64}) -->$`,
      "u",
    ),
  );
  const predecessor = lines[2]?.match(
    new RegExp(
      `^<!-- ${successorLedgerPredecessorClaimMarker} ([a-f0-9]{64}) -->$`,
      "u",
    ),
  );
  if (
    lines[0] !== `<!-- ${releaseLedgerMarker} -->` ||
    lines[3] !== "" ||
    !initialization ||
    !predecessor ||
    exactMarkerCount(value.body, `<!-- ${releaseLedgerMarker} -->`) !== 1 ||
    exactMarkerCount(value.body, successorLedgerInitializationMarker) !== 1 ||
    exactMarkerCount(value.body, successorLedgerPredecessorClaimMarker) !== 1
  ) {
    return null;
  }
  return {
    initializationKey: initialization[1]!,
    predecessorTailSha256: predecessor[1]!,
  };
};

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
  const header = trustedSuccessorLedgerHeader(value, trustedAuthor);
  return header?.initializationKey === initializationKey;
};

export const isTrustedSuccessorLedgerPredecessorClaimMatch = (
  value: unknown,
  predecessorTailSha256: string,
  trustedAuthor: SuccessorLedgerTrustedAuthor,
): boolean => {
  const header = trustedSuccessorLedgerHeader(value, trustedAuthor);
  return header?.predecessorTailSha256 === predecessorTailSha256;
};

export interface TrustedSuccessorLedgerIssueClassification {
  initializationMatch: boolean;
  predecessorMatch: boolean;
  suspicious: boolean;
}

/**
 * A pinned-bot issue that names this release or either exact claim key can
 * never disappear merely because its immutable header was malformed. Exact
 * headers reconcile; malformed or competing trusted claims block creation.
 */
export const classifyTrustedSuccessorLedgerIssue = (
  value: unknown,
  releaseId: string,
  initializationKey: string,
  predecessorTailSha256: string,
  trustedAuthor: SuccessorLedgerTrustedAuthor,
): TrustedSuccessorLedgerIssueClassification => {
  const header = trustedSuccessorLedgerHeader(value, trustedAuthor);
  const initializationMatch = header?.initializationKey === initializationKey;
  const predecessorMatch =
    header?.predecessorTailSha256 === predecessorTailSha256;
  if (!isObject(value)) {
    return {
      initializationMatch: false,
      predecessorMatch: false,
      suspicious: false,
    };
  }
  const author = isObject(value.user) ? value.user : {};
  const trustedBotIssue =
    !isObject(value.pull_request) &&
    author.login === trustedAuthor.login &&
    author.id === trustedAuthor.id &&
    author.type === trustedAuthor.type;
  const body = typeof value.body === "string" ? value.body : "";
  const suspicious =
    trustedBotIssue &&
    (value.title === `Release ledger: ${releaseId}` ||
      body.includes(initializationKey) ||
      body.includes(predecessorTailSha256));
  return {
    initializationMatch,
    predecessorMatch,
    suspicious,
  };
};

export const renderSuccessorReleaseLedgerBody = (
  draft: SuccessorReleaseDraft,
  initializationKey: string,
  predecessorTailSha256: string,
): string =>
  [
    "<!-- veroxa-release-ledger:v1 -->",
    `<!-- ${successorLedgerInitializationMarker} ${initializationKey} -->`,
    `<!-- ${successorLedgerPredecessorClaimMarker} ${predecessorTailSha256} -->`,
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
