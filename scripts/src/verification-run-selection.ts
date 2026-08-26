const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const commitPattern = /^[a-f0-9]{40}$/u;

export interface ExactVerificationRun {
  id: number;
  runNumber: number;
  runAttempt: number;
  createdAt: string;
  status: string;
}

export function selectExactVerificationRun(
  value: unknown,
  expected: {
    repository: string;
    workflowPath: string;
    pullRequestNumber: number;
    candidateHead: string;
    baseHead: string;
  },
): ExactVerificationRun {
  if (
    !isObject(value) ||
    !Array.isArray(value.workflow_runs) ||
    !commitPattern.test(expected.candidateHead) ||
    !commitPattern.test(expected.baseHead) ||
    !Number.isInteger(expected.pullRequestNumber) ||
    expected.pullRequestNumber < 1
  ) {
    throw new Error("verification run selection input is malformed.");
  }
  const matching: ExactVerificationRun[] = [];
  for (const raw of value.workflow_runs) {
    if (
      !isObject(raw) ||
      raw.head_sha !== expected.candidateHead ||
      raw.event !== "pull_request" ||
      raw.path !== expected.workflowPath
    ) {
      continue;
    }
    const repository = isObject(raw.repository) ? raw.repository : {};
    const headRepository = isObject(raw.head_repository)
      ? raw.head_repository
      : {};
    if (
      typeof raw.id !== "number" ||
      !Number.isInteger(raw.id) ||
      raw.id < 1 ||
      typeof raw.run_number !== "number" ||
      !Number.isInteger(raw.run_number) ||
      raw.run_number < 1 ||
      typeof raw.run_attempt !== "number" ||
      !Number.isInteger(raw.run_attempt) ||
      raw.run_attempt < 1 ||
      typeof raw.created_at !== "string" ||
      Number.isNaN(Date.parse(raw.created_at)) ||
      typeof raw.status !== "string" ||
      repository.full_name !== expected.repository ||
      headRepository.full_name !== expected.repository ||
      !Array.isArray(raw.pull_requests)
    ) {
      throw new Error(
        `verification run ${String(raw.id)} identity is malformed.`,
      );
    }
    const associations = raw.pull_requests.filter((association) => {
      if (!isObject(association)) return false;
      return association.number === expected.pullRequestNumber;
    });
    if (associations.length !== 1 || !isObject(associations[0])) {
      continue;
    }
    const association = associations[0];
    const head = isObject(association.head) ? association.head : {};
    const base = isObject(association.base) ? association.base : {};
    if (head.sha !== expected.candidateHead || base.sha !== expected.baseHead) {
      continue;
    }
    matching.push({
      id: raw.id,
      runNumber: raw.run_number,
      runAttempt: raw.run_attempt,
      createdAt: raw.created_at,
      status: raw.status,
    });
  }
  matching.sort(
    (left, right) =>
      right.runNumber - left.runNumber ||
      Date.parse(right.createdAt) - Date.parse(left.createdAt) ||
      right.id - left.id ||
      (right.id === left.id ? right.runAttempt - left.runAttempt : 0),
  );
  const selected = matching[0];
  if (!selected) {
    throw new Error(
      "no exact current-base pull-request verification run exists.",
    );
  }
  if (selected.status !== "completed") {
    throw new Error(
      `newest exact current-base verification run ${selected.id} is not completed.`,
    );
  }
  return selected;
}
