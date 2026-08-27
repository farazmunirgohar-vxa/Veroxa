import { createHash } from "node:crypto";
import {
  hasReleaseInitializationReceipt,
  isReleaseStage,
  isReleaseStatus,
  isVirginReleaseSeed,
  releaseStages,
  type ReleaseContract,
  type ReleaseStage,
  type ReleaseStatus,
  validateReleaseTransition,
} from "./release-controller";

export const releaseEventMarker = "veroxa-release-transition:v1" as const;
export const releaseLedgerMarker = "veroxa-release-ledger:v1" as const;
const successorLedgerInitializationMarker =
  "veroxa-successor-release-initialization:v1" as const;
const successorLedgerPredecessorClaimMarker =
  "veroxa-successor-predecessor-tail-claim:v1" as const;

export interface ReleaseEvidence {
  kind: string;
  url: string;
  description: string;
  digest: string | null;
}

export interface ReleaseBlocker {
  summary: string;
  nextSafeAction: string;
}

export interface ReleaseTransitionEvent {
  schemaVersion: 1;
  recordKind: "veroxa_release_transition";
  releaseId: string;
  sequence: number;
  from: ReleaseStage | null;
  to: ReleaseStage;
  status: ReleaseStatus;
  candidateHead: string | null;
  occurredAt: string;
  previousEventSha256: string | null;
  evidence: ReleaseEvidence[];
  blocker: ReleaseBlocker | null;
}

export interface GithubIssueSnapshot {
  number: number;
  url: string;
  state: "open" | "closed";
  locked: boolean;
  body: string;
  authorLogin: string;
  authorId?: number;
  authorType?: string;
}

export interface GithubIssueCommentSnapshot {
  id: number;
  body: string;
  createdAt: string;
  updatedAt: string;
  authorLogin: string;
  authorId?: number;
  authorType?: string;
}

export interface ValidatedReleaseLedger {
  currentGate: ReleaseStage;
  status: ReleaseStatus;
  candidateHead: string | null;
  mergeCommit: string | null;
  eventCount: number;
  lastEventCommentId: number;
  lastEventSha256: string;
  lastEvent: ReleaseTransitionEvent;
  lastEventAuthorLogin: string;
  ignoredUntrustedMarkerComments: number;
}

export interface ReleaseLedgerTailCommitment {
  schemaVersion: 1;
  recordKind: "veroxa_release_ledger_tail";
  releaseId: string;
  issueNumber: number;
  eventCount: number;
  finalCommentId: number;
  finalEventSha256: string;
  candidateHead: string | null;
  mergeCommit: string | null;
  currentGate: ReleaseStage;
  status: ReleaseStatus;
}

export interface ReleaseLedgerPrefixAnchor {
  eventCount: number;
  finalCommentId: number;
  finalEventSha256: string;
}

interface ValidatedLedgerPoint extends ReleaseLedgerPrefixAnchor {
  candidateHead: string | null;
  mergeCommit: string | null;
  currentGate: ReleaseStage;
  status: ReleaseStatus;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const exactKeys = (
  object: Record<string, unknown>,
  expected: readonly string[],
  path: string,
): void => {
  const expectedSet = new Set(expected);
  for (const key of Object.keys(object)) {
    if (!expectedSet.has(key))
      throw new Error(`${path}.${key} is not supported.`);
  }
  for (const key of expected) {
    if (!(key in object)) throw new Error(`${path}.${key} is required.`);
  }
};

const requiredString = (
  value: unknown,
  path: string,
  minLength = 1,
): string => {
  if (typeof value !== "string" || value.trim().length < minLength) {
    throw new Error(
      `${path} must be a string of at least ${minLength} characters.`,
    );
  }
  return value;
};

const sha256Pattern = /^[a-f0-9]{64}$/;
const commitPattern = /^[a-f0-9]{40}$/;

const stableJsonValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stableJsonValue);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, stableJsonValue(value[key])]),
  );
};

export const stableJson = (value: unknown): string =>
  JSON.stringify(stableJsonValue(value));

export const releaseEventSha256 = (event: ReleaseTransitionEvent): string =>
  createHash("sha256").update(stableJson(event)).digest("hex");

export function releaseEventCandidateMatchesExpectedHead(
  repository: string,
  expectedCandidateHead: string,
  event: ReleaseTransitionEvent,
  priorState: Pick<
    ValidatedReleaseLedger,
    "currentGate" | "candidateHead"
  >,
): boolean {
  if (!commitPattern.test(expectedCandidateHead)) return false;
  if (event.candidateHead === expectedCandidateHead) return true;
  const failureRecords = event.evidence.filter(
    (item) => item.kind === "failure_record",
  );
  return (
    event.status === "BLOCKED" &&
    event.blocker !== null &&
    event.from === priorState.currentGate &&
    event.to === priorState.currentGate &&
    priorState.candidateHead !== null &&
    event.candidateHead === priorState.candidateHead &&
    failureRecords.length === 1 &&
    failureRecords[0]?.url ===
      `https://github.com/${repository}/commit/${expectedCandidateHead}`
  );
}

export function controllerOperationEvidence(
  contract: ReleaseContract,
  event: ReleaseTransitionEvent,
): ReleaseEvidence {
  const matching = event.evidence.filter(
    (item) => item.kind === contract.controllerAuthority.provenanceEvidenceKind,
  );
  if (matching.length !== 1) {
    throw new Error(
      `release event ${event.sequence} must contain exactly one controller provenance record.`,
    );
  }
  const evidence = matching[0]!;
  const escapedRepository = contract.mutableStateAuthority.repository.replace(
    /[.*+?^${}()|[\]\\]/gu,
    "\\$&",
  );
  if (
    !evidence.digest ||
    !sha256Pattern.test(evidence.digest) ||
    !new RegExp(
      `^https://github\\.com/${escapedRepository}/actions/runs/[1-9][0-9]*/attempts/[1-9][0-9]*$`,
      "u",
    ).test(evidence.url)
  ) {
    throw new Error(
      `release event ${event.sequence} controller provenance is malformed.`,
    );
  }
  return evidence;
}

export function parseReleaseLedgerTailCommitment(
  value: unknown,
): ReleaseLedgerTailCommitment {
  if (!isObject(value))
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
      "status",
    ],
    "releaseLedgerTail",
  );
  if (value.schemaVersion !== 1) {
    throw new Error("releaseLedgerTail.schemaVersion must be 1.");
  }
  if (value.recordKind !== "veroxa_release_ledger_tail") {
    throw new Error(
      "releaseLedgerTail.recordKind must be veroxa_release_ledger_tail.",
    );
  }
  const releaseId = requiredString(
    value.releaseId,
    "releaseLedgerTail.releaseId",
    3,
  );
  for (const [field, fieldValue] of [
    ["issueNumber", value.issueNumber],
    ["eventCount", value.eventCount],
    ["finalCommentId", value.finalCommentId],
  ] as const) {
    if (
      typeof fieldValue !== "number" ||
      !Number.isInteger(fieldValue) ||
      fieldValue < 1
    ) {
      throw new Error(`releaseLedgerTail.${field} must be a positive integer.`);
    }
  }
  if (
    typeof value.finalEventSha256 !== "string" ||
    !sha256Pattern.test(value.finalEventSha256)
  ) {
    throw new Error(
      "releaseLedgerTail.finalEventSha256 must be a lowercase SHA-256 digest.",
    );
  }
  if (
    value.candidateHead !== null &&
    (typeof value.candidateHead !== "string" ||
      !commitPattern.test(value.candidateHead))
  ) {
    throw new Error(
      "releaseLedgerTail.candidateHead must be null or a lowercase 40-character commit.",
    );
  }
  if (
    value.mergeCommit !== null &&
    (typeof value.mergeCommit !== "string" ||
      !commitPattern.test(value.mergeCommit))
  ) {
    throw new Error(
      "releaseLedgerTail.mergeCommit must be null or a lowercase 40-character commit.",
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
    issueNumber: value.issueNumber as number,
    eventCount: value.eventCount as number,
    finalCommentId: value.finalCommentId as number,
    finalEventSha256: value.finalEventSha256,
    candidateHead: value.candidateHead as string | null,
    mergeCommit: value.mergeCommit as string | null,
    currentGate: value.currentGate,
    status: value.status,
  };
}

export const createReleaseLedgerTailCommitment = (
  contract: ReleaseContract,
  state: ValidatedReleaseLedger,
): ReleaseLedgerTailCommitment => ({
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
  status: state.status,
});

const requiredEvidence: Record<ReleaseStage, readonly string[]> = {
  planned: ["release_contract", "connected_baseline"],
  built: ["candidate_head", "build_validation"],
  reviewed: ["independent_review", "hosted_workflows"],
  merged: ["merge_commit"],
  database_applied: ["supabase_readback"],
  site_deployed: ["sites_deployment"],
  live_verified: ["live_readback", "role_lock_verification"],
  closed: ["closeout_summary"],
};

const renderedSuccessorLedgerBody = (contract: ReleaseContract): string => {
  if (!hasReleaseInitializationReceipt(contract)) {
    throw new Error(
      "only a receipt-bound successor has a rendered successor ledger.",
    );
  }
  return [
    `<!-- ${releaseLedgerMarker} -->`,
    `<!-- ${successorLedgerInitializationMarker} ${contract.initialization.initializationKey} -->`,
    `<!-- ${successorLedgerPredecessorClaimMarker} ${contract.initialization.predecessorTailSha256} -->`,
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
    ...contract.acceptanceCriteria.map((criterion) => `- ${criterion}`),
  ].join("\n");
};

const recoveryEvidence: Record<ReleaseStage, readonly string[]> = {
  planned: ["recovery_validation"],
  built: ["candidate_head", "fix_validation"],
  reviewed: ["independent_review", "hosted_workflows"],
  merged: ["merge_commit"],
  database_applied: ["supabase_readback"],
  site_deployed: ["sites_deployment"],
  live_verified: ["live_readback", "role_lock_verification"],
  closed: ["closeout_summary"],
};

export function parseReleaseEvent(value: unknown): ReleaseTransitionEvent {
  if (!isObject(value)) throw new Error("release event must be an object.");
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
      "blocker",
    ],
    "releaseEvent",
  );
  if (value.schemaVersion !== 1)
    throw new Error("releaseEvent.schemaVersion must be 1.");
  if (value.recordKind !== "veroxa_release_transition") {
    throw new Error(
      "releaseEvent.recordKind must be veroxa_release_transition.",
    );
  }
  const releaseId = requiredString(
    value.releaseId,
    "releaseEvent.releaseId",
    3,
  );
  if (!/^[a-z0-9][a-z0-9-]{2,80}$/.test(releaseId)) {
    throw new Error("releaseEvent.releaseId must be lowercase kebab-case.");
  }
  if (
    typeof value.sequence !== "number" ||
    !Number.isInteger(value.sequence) ||
    value.sequence < 0
  ) {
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
    if (
      typeof value.candidateHead !== "string" ||
      !commitPattern.test(value.candidateHead)
    ) {
      throw new Error(
        "releaseEvent.candidateHead must be null or a lowercase 40-character commit.",
      );
    }
  }
  const occurredAt = requiredString(
    value.occurredAt,
    "releaseEvent.occurredAt",
  );
  if (Number.isNaN(Date.parse(occurredAt))) {
    throw new Error("releaseEvent.occurredAt must be an ISO-8601 timestamp.");
  }
  if (value.previousEventSha256 !== null) {
    if (
      typeof value.previousEventSha256 !== "string" ||
      !sha256Pattern.test(value.previousEventSha256)
    ) {
      throw new Error(
        "releaseEvent.previousEventSha256 must be null or a lowercase SHA-256 digest.",
      );
    }
  }
  if (!Array.isArray(value.evidence) || value.evidence.length === 0) {
    throw new Error(
      "releaseEvent.evidence must contain at least one evidence item.",
    );
  }
  const evidence: ReleaseEvidence[] = value.evidence.map((item, index) => {
    if (!isObject(item))
      throw new Error(`releaseEvent.evidence[${index}] must be an object.`);
    exactKeys(
      item,
      ["kind", "url", "description", "digest"],
      `releaseEvent.evidence[${index}]`,
    );
    const kind = requiredString(
      item.kind,
      `releaseEvent.evidence[${index}].kind`,
      3,
    );
    const url = requiredString(
      item.url,
      `releaseEvent.evidence[${index}].url`,
      10,
    );
    if (!url.startsWith("https://")) {
      throw new Error(`releaseEvent.evidence[${index}].url must use HTTPS.`);
    }
    const description = requiredString(
      item.description,
      `releaseEvent.evidence[${index}].description`,
      10,
    );
    if (item.digest !== null) {
      if (typeof item.digest !== "string" || !sha256Pattern.test(item.digest)) {
        throw new Error(
          `releaseEvent.evidence[${index}].digest must be null or a lowercase SHA-256 digest.`,
        );
      }
    }
    return { kind, url, description, digest: item.digest as string | null };
  });
  if (new Set(evidence.map((item) => item.kind)).size !== evidence.length) {
    throw new Error(
      "releaseEvent.evidence kinds must be unique within an event.",
    );
  }

  let blocker: ReleaseBlocker | null = null;
  if (value.blocker !== null) {
    if (!isObject(value.blocker))
      throw new Error("releaseEvent.blocker must be null or an object.");
    exactKeys(
      value.blocker,
      ["summary", "nextSafeAction"],
      "releaseEvent.blocker",
    );
    blocker = {
      summary: requiredString(
        value.blocker.summary,
        "releaseEvent.blocker.summary",
        10,
      ),
      nextSafeAction: requiredString(
        value.blocker.nextSafeAction,
        "releaseEvent.blocker.nextSafeAction",
        10,
      ),
    };
  }
  if ((value.status === "BLOCKED") !== (blocker !== null)) {
    throw new Error(
      "BLOCKED events require a blocker, and other statuses forbid one.",
    );
  }

  return {
    schemaVersion: 1,
    recordKind: "veroxa_release_transition",
    releaseId,
    sequence: value.sequence,
    from: value.from as ReleaseStage | null,
    to: value.to,
    status: value.status,
    candidateHead: value.candidateHead as string | null,
    occurredAt,
    previousEventSha256: value.previousEventSha256 as string | null,
    evidence,
    blocker,
  };
}

export function formatReleaseEventComment(
  event: ReleaseTransitionEvent,
): string {
  const parsed = parseReleaseEvent(event);
  return `<!-- ${releaseEventMarker}\n${JSON.stringify(parsed, null, 2)}\n-->`;
}

export function parseReleaseEventComment(body: string): ReleaseTransitionEvent {
  const match = body.match(
    /^<!-- veroxa-release-transition:v1\s*\n([\s\S]*?)\n-->\s*$/,
  );
  if (!match?.[1]) {
    throw new Error(
      "transition comment must contain only one v1 structured event block.",
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(match[1]);
  } catch {
    throw new Error("transition comment contains malformed JSON.");
  }
  return parseReleaseEvent(parsed);
}

const evidenceKinds = (event: ReleaseTransitionEvent): Set<string> =>
  new Set(event.evidence.map((item) => item.kind));

const requireEvidenceKinds = (
  event: ReleaseTransitionEvent,
  kinds: readonly string[],
): void => {
  const present = evidenceKinds(event);
  for (const kind of kinds) {
    if (!present.has(kind)) {
      throw new Error(
        `release event ${event.sequence} is missing ${kind} evidence.`,
      );
    }
  }
};

const mergeCommitFromEvent = (
  event: ReleaseTransitionEvent,
  repository: string,
): string => {
  const evidence = event.evidence.find((item) => item.kind === "merge_commit");
  if (!evidence) {
    throw new Error(
      `release event ${event.sequence} is missing typed merge_commit evidence.`,
    );
  }
  const prefix = `https://github.com/${repository}/commit/`;
  if (!evidence.url.startsWith(prefix)) {
    throw new Error(
      `release event ${event.sequence} merge_commit evidence must use the canonical commit URL.`,
    );
  }
  const commit = evidence.url.slice(prefix.length);
  if (!commitPattern.test(commit)) {
    throw new Error(
      `release event ${event.sequence} merge_commit evidence must bind an exact commit.`,
    );
  }
  return commit;
};

const assertPrefixAnchor = (
  points: readonly ValidatedLedgerPoint[],
  anchor: ReleaseLedgerPrefixAnchor,
  label: string,
): ValidatedLedgerPoint => {
  if (
    !Number.isInteger(anchor.eventCount) ||
    anchor.eventCount < 1 ||
    !Number.isInteger(anchor.finalCommentId) ||
    anchor.finalCommentId < 1 ||
    !sha256Pattern.test(anchor.finalEventSha256)
  ) {
    throw new Error(`${label} is malformed.`);
  }
  const point = points[anchor.eventCount - 1];
  if (
    !point ||
    point.finalCommentId !== anchor.finalCommentId ||
    point.finalEventSha256 !== anchor.finalEventSha256
  ) {
    throw new Error(
      `${label} is not an immutable prefix of the live release ledger.`,
    );
  }
  return point;
};

const assertTailPrefix = (
  contract: ReleaseContract,
  points: readonly ValidatedLedgerPoint[],
  value: ReleaseLedgerTailCommitment,
): void => {
  const tail = parseReleaseLedgerTailCommitment(value);
  if (
    tail.releaseId !== contract.releaseId ||
    tail.issueNumber !== contract.mutableStateAuthority.issueNumber
  ) {
    throw new Error(
      "prior release ledger checkpoint belongs to a different release authority.",
    );
  }
  const point = assertPrefixAnchor(
    points,
    tail,
    "prior release ledger checkpoint",
  );
  const expected = {
    schemaVersion: 1,
    recordKind: "veroxa_release_ledger_tail" as const,
    releaseId: contract.releaseId,
    issueNumber: contract.mutableStateAuthority.issueNumber,
    eventCount: point.eventCount,
    finalCommentId: point.finalCommentId,
    finalEventSha256: point.finalEventSha256,
    candidateHead: point.candidateHead,
    mergeCommit: point.mergeCommit,
    currentGate: point.currentGate,
    status: point.status,
  };
  if (stableJson(tail) !== stableJson(expected)) {
    throw new Error(
      "prior release ledger checkpoint metadata does not match its live prefix.",
    );
  }
};

/**
 * Prove every immutable issue field before a lock-only recovery mutation.
 * This deliberately excludes the lock bit so a trusted retry may restore it.
 */
export function assertExactReleaseLedgerIssueIdentity(
  contract: ReleaseContract,
  issue: GithubIssueSnapshot,
): void {
  const authority = contract.mutableStateAuthority;
  if (isVirginReleaseSeed(contract)) {
    throw new Error(
      "a virgin v2 seed has no live ledger; only initialize_release may consume it.",
    );
  }
  if (authority.eventMarker !== releaseEventMarker) {
    throw new Error(
      "release contract event marker does not match the v1 ledger parser.",
    );
  }
  if (issue.number !== authority.issueNumber || issue.url !== authority.url) {
    throw new Error(
      "GitHub issue identity does not match the release contract.",
    );
  }
  const expectedOwner = authority.repository.split("/")[0];
  const issueOwnedByPinnedOwner =
    issue.authorLogin === expectedOwner &&
    issue.authorLogin === contract.controllerAuthority.dispatcherLogin &&
    issue.authorId === contract.controllerAuthority.dispatcherId &&
    issue.authorType === "User";
  const issueOwnedByPinnedController =
    issue.authorLogin === contract.controllerAuthority.commentAuthorLogin &&
    issue.authorId === contract.controllerAuthority.commentAuthorId &&
    issue.authorType === contract.controllerAuthority.commentAuthorType;
  if (
    (contract.schemaVersion === 1 && !issueOwnedByPinnedOwner) ||
    (contract.schemaVersion === 2 && !issueOwnedByPinnedController)
  ) {
    throw new Error(
      contract.schemaVersion === 2
        ? "a v2 release ledger issue must be created by the pinned controller bot."
        : "release ledger issue must be owned by the exact canonical repository owner identity.",
    );
  }
  const liveIssueBodySha256 = createHash("sha256")
    .update(issue.body, "utf8")
    .digest("hex");
  if (liveIssueBodySha256 !== authority.issueBodySha256) {
    throw new Error(
      "release ledger issue body does not match its immutable contract digest.",
    );
  }
  if (!issue.body.includes(`<!-- ${releaseLedgerMarker} -->`)) {
    throw new Error(
      "release ledger issue body is missing its immutable protocol marker.",
    );
  }
  if (!issue.body.includes(`Release ID: \`${contract.releaseId}\``)) {
    throw new Error(
      "release ledger issue body does not match the contract release ID.",
    );
  }
  if (
    hasReleaseInitializationReceipt(contract) &&
    issue.body !== renderedSuccessorLedgerBody(contract)
  ) {
    throw new Error(
      "materialized successor contract does not bind its exact controller-rendered ledger issue.",
    );
  }
}

const validateReleaseLedgerInternal = (
  contract: ReleaseContract,
  issue: GithubIssueSnapshot,
  comments: readonly GithubIssueCommentSnapshot[],
  expectedCandidateHead: string | null = null,
  expectedTail: ReleaseLedgerTailCommitment | null = null,
  requiredPrefixTail: ReleaseLedgerTailCommitment | null = null,
  allowHistoricalPrefixBeforeDurableAnchor = false,
): ValidatedReleaseLedger => {
  const authority = contract.mutableStateAuthority;
  const expectedOwner = authority.repository.split("/")[0];
  assertExactReleaseLedgerIssueIdentity(contract, issue);
  if (!issue.locked) {
    throw new Error(
      "release ledger issue must remain locked against public comments.",
    );
  }
  if (
    /^\s*(?:[-*]\s*)?(?:Status|Release status|Current gate|Next gate|Blocker)\s*:/im.test(
      issue.body,
    )
  ) {
    throw new Error(
      "release ledger issue body must not duplicate mutable event state.",
    );
  }

  const markerComments = comments.filter((comment) =>
    comment.body.includes(releaseEventMarker),
  );
  const eventComments: GithubIssueCommentSnapshot[] = [];
  for (const comment of markerComments) {
    const isOwner = comment.authorLogin === expectedOwner;
    const isController =
      comment.authorLogin === authority.repository.split("/")[0]
        ? false
        : comment.authorLogin ===
            contract.controllerAuthority.commentAuthorLogin &&
          comment.authorId === contract.controllerAuthority.commentAuthorId &&
          comment.authorType === contract.controllerAuthority.commentAuthorType;
    if (!isOwner && !isController) continue;
    const event = parseReleaseEventComment(comment.body);
    if (isOwner) {
      const ownerBootstrapAllowed =
        !contract.controllerAuthority.controllerRequiredAfterMerge ||
        (contract.controllerAuthority.bootstrapOwnerEventsAllowedThroughMerge &&
          releaseStages.indexOf(event.to) <= releaseStages.indexOf("merged") &&
          (event.from === null ||
            releaseStages.indexOf(event.from) <
              releaseStages.indexOf("merged")));
      if (!ownerBootstrapAllowed) {
        throw new Error(
          `release event ${event.sequence} requires the pinned post-merge controller identity.`,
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

  let previousEvent: ReleaseTransitionEvent | null = null;
  let previousHash: string | null = null;
  let previousCreatedAt = 0;
  let currentCandidate: string | null = null;
  let mergeCommit: string | null = null;
  const points: ValidatedLedgerPoint[] = [];
  for (let index = 0; index < eventComments.length; index += 1) {
    const comment = eventComments[index];
    if (!comment) throw new Error("release ledger event indexing failed.");
    if (comment.createdAt !== comment.updatedAt) {
      throw new Error(
        `release event comment ${comment.id} was rewritten after creation.`,
      );
    }
    const createdAt = Date.parse(comment.createdAt);
    if (Number.isNaN(createdAt) || createdAt < previousCreatedAt) {
      throw new Error(
        `release event comment ${comment.id} has an invalid timestamp order.`,
      );
    }
    const event = parseReleaseEventComment(comment.body);
    if (event.releaseId !== contract.releaseId) {
      throw new Error(
        `release event ${event.sequence} belongs to the wrong release.`,
      );
    }
    if (event.sequence !== index) {
      throw new Error(
        `release event sequence fork or gap at comment ${comment.id}.`,
      );
    }
    const occurredAt = Date.parse(event.occurredAt);
    if (Math.abs(occurredAt - createdAt) > 5 * 60 * 1000) {
      throw new Error(
        `release event ${event.sequence} timestamp is not bound to its comment.`,
      );
    }
    if (index === 0) {
      if (
        comment.id !== authority.genesisCommentId ||
        event.from !== null ||
        event.to !== "planned" ||
        event.previousEventSha256 !== null
      ) {
        throw new Error(
          "release ledger genesis does not match its immutable contract anchor.",
        );
      }
      const genesisHash = releaseEventSha256(event);
      if (genesisHash !== authority.genesisEventSha256) {
        throw new Error(
          "release ledger genesis hash does not match its immutable contract anchor.",
        );
      }
      if (hasReleaseInitializationReceipt(contract)) {
        const initialization = contract.initialization;
        const operation = controllerOperationEvidence(contract, event);
        const contractEvidence = event.evidence.find(
          (item) => item.kind === "release_contract",
        );
        const baselineEvidence = event.evidence.find(
          (item) => item.kind === "connected_baseline",
        );
        if (
          event.evidence.length !== 3 ||
          operation.digest !== initialization.operationId ||
          operation.url !==
            `https://github.com/${authority.repository}/actions/runs/` +
              `${initialization.genesisControllerRunId}/attempts/${initialization.genesisControllerRunAttempt}` ||
          contractEvidence?.url !==
            `https://github.com/${authority.repository}/blob/` +
              `${initialization.seedCandidateHead}/artifacts/veroxa/docs/release/CURRENT_RELEASE.json` ||
          baselineEvidence?.url !==
            `https://github.com/${authority.repository}/issues/` +
              `${initialization.predecessorIssueNumber}`
        ) {
          throw new Error(
            "receipt-bound successor genesis does not match its immutable controller receipt.",
          );
        }
      }
    } else {
      if (!previousEvent || !previousHash)
        throw new Error("release ledger chain state is missing.");
      if (previousEvent.to === "closed") {
        throw new Error(
          "the closed gate is terminal; later events require a new release.",
        );
      }
      if (event.from !== previousEvent.to) {
        throw new Error(
          `release event ${event.sequence} does not continue the prior gate.`,
        );
      }
      if (event.previousEventSha256 !== previousHash) {
        throw new Error(
          `release event ${event.sequence} forks or breaks the hash chain.`,
        );
      }
      validateReleaseTransition(event.from, event.to, event.status);
      const isSameGate = event.from === event.to;
      const isBlockedRecord = isSameGate && event.status === "BLOCKED";
      const isRecovery =
        isSameGate &&
        previousEvent.status === "BLOCKED" &&
        ((event.to === "live_verified" && event.status === "LIVE_VERIFIED") ||
          (event.to !== "live_verified" && event.status === "WORKING"));
      const isReviewedReset =
        previousEvent.status === "BLOCKED" &&
        event.from === "reviewed" &&
        event.to === "built" &&
        event.status === "WORKING";
      if (
        previousEvent.status === "BLOCKED" &&
        !isBlockedRecord &&
        !isRecovery &&
        !isReviewedReset
      ) {
        throw new Error(
          `release event ${event.sequence} cannot advance a BLOCKED gate before its required recovery.`,
        );
      }
      if (isSameGate) {
        if (!isBlockedRecord && !isRecovery) {
          throw new Error(
            `release event ${event.sequence} is an unsupported same-gate rewrite.`,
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
        "review_reset",
      ]);
      if (previousEvent?.status !== "BLOCKED") {
        throw new Error(
          "reviewed-to-built reset requires a preceding reviewed blocker.",
        );
      }
      if (event.candidateHead === currentCandidate) {
        throw new Error(
          "reviewed-to-built reset must bind a replacement candidate head.",
        );
      }
    } else if (event.from === event.to) {
      requireEvidenceKinds(event, recoveryEvidence[event.to]);
    } else {
      requireEvidenceKinds(event, requiredEvidence[event.to]);
    }

    if (event.from === "reviewed" && event.to === "merged") {
      mergeCommit = mergeCommitFromEvent(event, authority.repository);
    } else if (
      event.from === "merged" &&
      event.to === "merged" &&
      event.status === "WORKING"
    ) {
      const recoveredMergeCommit = mergeCommitFromEvent(
        event,
        authority.repository,
      );
      if (!mergeCommit || recoveredMergeCommit !== mergeCommit) {
        throw new Error(
          `release event ${event.sequence} changed typed merge evidence during recovery.`,
        );
      }
    }

    if (event.to === "planned") {
      if (event.candidateHead !== null) {
        throw new Error("planned events must not claim a candidate head.");
      }
    } else if (event.candidateHead === null) {
      throw new Error(
        `release event ${event.sequence} must bind an exact candidate head.`,
      );
    }
    if (
      currentCandidate &&
      event.candidateHead &&
      event.candidateHead !== currentCandidate
    ) {
      const allowedReplacement =
        ((event.from === "built" && event.to === "built") ||
          (event.from === "reviewed" && event.to === "built")) &&
        event.status === "WORKING" &&
        previousEvent?.status === "BLOCKED";
      if (!allowedReplacement) {
        throw new Error(
          `release event ${event.sequence} changed the candidate outside blocked recovery.`,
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
      status: event.status,
    });
    previousEvent = event;
    previousHash = eventHash;
    previousCreatedAt = createdAt;
  }

  if (!previousEvent || !previousHash)
    throw new Error("release ledger did not derive a current state.");
  const isHistoricalPrefixBeforeDurableAnchor =
    allowHistoricalPrefixBeforeDurableAnchor &&
    points.length < authority.durablePrefixAnchor.eventCount;
  if (!isHistoricalPrefixBeforeDurableAnchor) {
    assertPrefixAnchor(
      points,
      authority.durablePrefixAnchor,
      "contract durable prefix anchor",
    );
  }
  if (requiredPrefixTail) {
    assertTailPrefix(contract, points, requiredPrefixTail);
  }
  if (expectedCandidateHead !== null) {
    if (!commitPattern.test(expectedCandidateHead)) {
      throw new Error("expected candidate head is malformed.");
    }
    if (currentCandidate !== expectedCandidateHead) {
      throw new Error(
        "live ledger candidate head does not match the pull-request head.",
      );
    }
  }
  const shouldBeClosed =
    previousEvent.to === "closed" && previousEvent.status === "CLOSED";
  if ((issue.state === "closed") !== shouldBeClosed) {
    throw new Error(
      "GitHub issue state does not match the terminal ledger event.",
    );
  }

  const state: ValidatedReleaseLedger = {
    currentGate: previousEvent.to,
    status: previousEvent.status,
    candidateHead: currentCandidate,
    mergeCommit,
    eventCount: eventComments.length,
    lastEventCommentId: eventComments[eventComments.length - 1]!.id,
    lastEventSha256: previousHash,
    lastEvent: previousEvent,
    lastEventAuthorLogin: eventComments[eventComments.length - 1]!.authorLogin,
    ignoredUntrustedMarkerComments:
      markerComments.length - eventComments.length,
  };
  if (expectedTail) {
    const parsedExpected = parseReleaseLedgerTailCommitment(expectedTail);
    const actualTail = createReleaseLedgerTailCommitment(contract, state);
    if (stableJson(parsedExpected) !== stableJson(actualTail)) {
      throw new Error(
        "live ledger tail does not match the immutable expected tail commitment.",
      );
    }
  }
  return state;
};

export function validateReleaseLedger(
  contract: ReleaseContract,
  issue: GithubIssueSnapshot,
  comments: readonly GithubIssueCommentSnapshot[],
  expectedCandidateHead: string | null = null,
  expectedTail: ReleaseLedgerTailCommitment | null = null,
  requiredPrefixTail: ReleaseLedgerTailCommitment | null = null,
): ValidatedReleaseLedger {
  return validateReleaseLedgerInternal(
    contract,
    issue,
    comments,
    expectedCandidateHead,
    expectedTail,
    requiredPrefixTail,
    false,
  );
}

/**
 * Reconstruct a controller intent's historical predecessor tail. This export
 * is solely for immutable controller-intent provenance replay, never current
 * or full-ledger validation. The current durable anchor may sit beyond this
 * deliberately truncated prefix; once the supplied prefix reaches the anchor,
 * the normal exact anchor check remains mandatory.
 */
export function validateHistoricalReleaseLedgerPrefix(
  contract: ReleaseContract,
  issue: GithubIssueSnapshot,
  comments: readonly GithubIssueCommentSnapshot[],
): ValidatedReleaseLedger {
  return validateReleaseLedgerInternal(
    contract,
    issue,
    comments,
    null,
    null,
    null,
    true,
  );
}

export const nextReleaseStage = (stage: ReleaseStage): ReleaseStage | null => {
  const index = releaseStages.indexOf(stage);
  return releaseStages[index + 1] ?? null;
};
