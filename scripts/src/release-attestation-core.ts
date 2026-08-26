export interface AttestationGitReader {
  revParse(ref: string): string;
  commitParents(ref: string): string[];
}

export interface AttestationEventContext {
  eventName: string | null;
  event: unknown;
  ref: string | null;
  headRef: string | null;
  baseRef: string | null;
}

export interface AttestationGitIdentity {
  candidateHead: string;
  candidateTree: string;
  baseCommit: string | null;
  baseTree: string | null;
  checkoutCommit: string;
  checkoutTree: string;
  integrationParentsVerified: boolean;
  eventName: string | null;
  ref: string | null;
  headRef: string | null;
  baseRef: string | null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const commitPattern = /^[a-f0-9]{40}$/;

export function assertCleanAttestationCheckout(status: string): void {
  if (status.length !== 0) {
    throw new Error(
      "Cannot generate a durable release checkpoint from a dirty checkout.",
    );
  }
}

const commitAt = (value: unknown, path: string): string => {
  if (typeof value !== "string" || !commitPattern.test(value)) {
    throw new Error(`${path} must be a lowercase 40-character Git commit.`);
  }
  return value;
};

export function resolveAttestationGitIdentity(
  reader: AttestationGitReader,
  context: AttestationEventContext,
): AttestationGitIdentity {
  const checkoutCommit = commitAt(reader.revParse("HEAD"), "checkout HEAD");
  const checkoutTree = commitAt(
    reader.revParse("HEAD^{tree}"),
    "checkout tree",
  );
  let candidateHead = checkoutCommit;
  let baseCommit: string | null = null;
  let integrationParentsVerified = false;

  if (context.eventName === "pull_request") {
    if (!isObject(context.event) || !isObject(context.event.pull_request)) {
      throw new Error(
        "pull-request attestation requires trusted GITHUB_EVENT_PATH metadata.",
      );
    }
    const head = isObject(context.event.pull_request.head)
      ? context.event.pull_request.head
      : {};
    const base = isObject(context.event.pull_request.base)
      ? context.event.pull_request.base
      : {};
    candidateHead = commitAt(head.sha, "event.pull_request.head.sha");
    baseCommit = commitAt(base.sha, "event.pull_request.base.sha");
    if (candidateHead === checkoutCommit) {
      throw new Error(
        "pull-request checkout must retain a distinct synthetic integration commit.",
      );
    }
    const parents = reader.commitParents(checkoutCommit);
    if (
      parents.length !== 2 ||
      parents[0] !== baseCommit ||
      parents[1] !== candidateHead
    ) {
      throw new Error(
        "synthetic pull-request checkout parents do not match the trusted base and candidate heads.",
      );
    }
    integrationParentsVerified = true;
  } else if (context.eventName === "push" && isObject(context.event)) {
    const after = context.event.after;
    if (
      after !== undefined &&
      commitAt(after, "event.after") !== checkoutCommit
    ) {
      throw new Error(
        "push checkout HEAD does not match the trusted event.after commit.",
      );
    }
  }

  const candidateTree = commitAt(
    reader.revParse(`${candidateHead}^{tree}`),
    "candidate tree",
  );
  const baseTree = baseCommit
    ? commitAt(reader.revParse(`${baseCommit}^{tree}`), "base tree")
    : null;
  return {
    candidateHead,
    candidateTree,
    baseCommit,
    baseTree,
    checkoutCommit,
    checkoutTree,
    integrationParentsVerified,
    eventName: context.eventName,
    ref: context.ref,
    headRef: context.headRef,
    baseRef: context.baseRef,
  };
}
