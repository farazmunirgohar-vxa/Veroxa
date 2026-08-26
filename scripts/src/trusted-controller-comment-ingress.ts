import type { ReleaseContract } from "./release-controller";
import type { TrustedControllerRequest } from "./trusted-release-controller-core";

const requestMarker = "veroxa-controller-request:v1" as const;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const stringAt = (value: unknown, path: string): string => {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${path} is missing from the trusted controller event.`);
  }
  return value;
};

const positiveIntegerAt = (value: unknown, path: string): number => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(`${path} must be a positive integer.`);
  }
  return value;
};

export interface OwnerControllerCommentEnvelope {
  requestJson: unknown;
  issueNumber: number;
}

/**
 * Parse only an exact owner-authored request envelope. Workflow YAML narrows
 * the event before this runs; this parser repeats the authority checks because
 * the envelope is otherwise attacker-controlled GitHub event data.
 */
export const parseOwnerControllerCommentEnvelope = (
  eventPayload: unknown,
  repositoryOwner: string,
): OwnerControllerCommentEnvelope => {
  if (!isObject(eventPayload) || eventPayload.action !== "created") {
    throw new Error("trusted controller issue-comment action is invalid.");
  }
  const comment = isObject(eventPayload.comment) ? eventPayload.comment : null;
  const issue = isObject(eventPayload.issue) ? eventPayload.issue : null;
  const sender = isObject(eventPayload.sender) ? eventPayload.sender : null;
  const commentUser = comment && isObject(comment.user) ? comment.user : null;
  if (
    !comment ||
    !issue ||
    !sender ||
    !commentUser ||
    "pull_request" in issue ||
    sender.login !== repositoryOwner ||
    sender.id !== 287048686 ||
    commentUser.login !== repositoryOwner ||
    commentUser.id !== 287048686
  ) {
    throw new Error("trusted controller request comment authority is invalid.");
  }
  const body = stringAt(comment.body, "event.comment.body");
  const match = body.match(
    /^<!-- veroxa-controller-request:v1\s*\n([\s\S]*?)\n-->\s*$/u,
  );
  if (!match?.[1]) {
    throw new Error("trusted controller request comment is not canonical.");
  }
  try {
    return {
      requestJson: JSON.parse(match[1]),
      issueNumber: positiveIntegerAt(issue.number, "event.issue.number"),
    };
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error("trusted controller request comment contains invalid JSON.");
    }
    throw error;
  }
};

/**
 * Route comments dynamically: initialization is requested on the currently
 * trusted predecessor ledger; subsequent operations are requested on the
 * exact candidate contract's ledger. No issue number is a controller constant.
 */
export const assertOwnerCommentRoute = (input: {
  request: TrustedControllerRequest;
  issueNumber: number;
  predecessorContract: ReleaseContract;
  candidateContract: ReleaseContract | null;
}): void => {
  const { request, issueNumber, predecessorContract, candidateContract } = input;
  if (request.operation === "initialize_release") {
    if (
      issueNumber !== predecessorContract.mutableStateAuthority.issueNumber ||
      request.predecessorLedgerTail.releaseId !== predecessorContract.releaseId ||
      request.predecessorLedgerTail.issueNumber !==
        predecessorContract.mutableStateAuthority.issueNumber
    ) {
      throw new Error(
        "initialize_release owner comment is not bound to the current predecessor ledger.",
      );
    }
    return;
  }
  if (
    !candidateContract ||
    candidateContract.releaseId !== request.releaseId ||
    candidateContract.connectedSystems.github.pullRequestNumber !==
      request.pullRequestNumber ||
    issueNumber !== candidateContract.mutableStateAuthority.issueNumber
  ) {
    throw new Error(
      "owner controller comment is not bound to the exact candidate release ledger.",
    );
  }
};

export { requestMarker };
