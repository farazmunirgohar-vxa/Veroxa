import { isReleaseStage, type ReleaseStage } from "./release-controller";

export const checkpointAdmissionClasses = [
  "draft_checkpoint",
  "reviewed_candidate",
  "postmerge_evidence",
] as const;

export type CheckpointAdmissionClass =
  (typeof checkpointAdmissionClasses)[number];

export type ReleaseCheckpointPostmergeBinding =
  | null
  | {
      kind: "exact_integration";
    }
  | {
      kind: "one_time_controller_install_descendant";
      releaseId: "release-controller-v1-20260826";
      issueNumber: 222;
      pullRequestNumber: 223;
      historicalMergeCommit: string;
      descendantCommit: string;
      ancestorVerified: true;
    };

export interface ReleaseCheckpointAdmission {
  schemaVersion: 1 | 2 | 3;
  recordKind: "veroxa_release_checkpoint_admission";
  repository: string;
  workflowPath: ".github/workflows/ci.yml";
  workflowRef: string;
  runId: number;
  runAttempt: number;
  eventName:
    | "pull_request"
    | "push"
    | "issue_comment"
    | "issues"
    | "workflow_dispatch";
  ref: string;
  workflowHead: string;
  releaseCandidateHead: string;
  baseCommit: string | null;
  integrationCommit: string | null;
  pullRequestNumber: number;
  requiredGate: ReleaseStage;
  admissionClass: CheckpointAdmissionClass;
  postmergeBinding: ReleaseCheckpointPostmergeBinding;
}

const commitPattern = /^[a-f0-9]{40}$/;
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const exactKeys = (
  value: Record<string, unknown>,
  expected: readonly string[],
  path: string,
): void => {
  const keys = new Set(expected);
  for (const key of Object.keys(value)) {
    if (!keys.has(key)) throw new Error(`${path}.${key} is not supported.`);
  }
  for (const key of expected) {
    if (!(key in value)) throw new Error(`${path}.${key} is required.`);
  }
};

const stringAt = (value: unknown, path: string): string => {
  if (typeof value !== "string" || value.length === 0) {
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

const commitAt = (value: unknown, path: string): string => {
  const commit = stringAt(value, path);
  if (!commitPattern.test(commit)) {
    throw new Error(`${path} must be a lowercase 40-character commit.`);
  }
  return commit;
};

const parsePostmergeBinding = (
  value: unknown,
): ReleaseCheckpointPostmergeBinding => {
  if (value === null) return null;
  if (!isObject(value)) {
    throw new Error(
      "releaseCheckpointAdmission.postmergeBinding must be an object or null.",
    );
  }
  if (value.kind === "exact_integration") {
    exactKeys(
      value,
      ["kind"],
      "releaseCheckpointAdmission.postmergeBinding",
    );
    return { kind: "exact_integration" };
  }
  if (value.kind !== "one_time_controller_install_descendant") {
    throw new Error(
      "releaseCheckpointAdmission.postmergeBinding kind is invalid.",
    );
  }
  exactKeys(
    value,
    [
      "kind",
      "releaseId",
      "issueNumber",
      "pullRequestNumber",
      "historicalMergeCommit",
      "descendantCommit",
      "ancestorVerified",
    ],
    "releaseCheckpointAdmission.postmergeBinding",
  );
  if (
    value.releaseId !== "release-controller-v1-20260826" ||
    value.issueNumber !== 222 ||
    value.pullRequestNumber !== 223 ||
    value.ancestorVerified !== true
  ) {
    throw new Error(
      "releaseCheckpointAdmission one-time controller-install identity is invalid.",
    );
  }
  return {
    kind: "one_time_controller_install_descendant",
    releaseId: "release-controller-v1-20260826",
    issueNumber: 222,
    pullRequestNumber: 223,
    historicalMergeCommit: commitAt(
      value.historicalMergeCommit,
      "releaseCheckpointAdmission.postmergeBinding.historicalMergeCommit",
    ),
    descendantCommit: commitAt(
      value.descendantCommit,
      "releaseCheckpointAdmission.postmergeBinding.descendantCommit",
    ),
    ancestorVerified: true,
  };
};

export function parseReleaseCheckpointAdmission(
  value: unknown,
): ReleaseCheckpointAdmission {
  if (!isObject(value)) {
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
    "admissionClass",
  ] as const;
  if (
    value.schemaVersion !== 1 &&
    value.schemaVersion !== 2 &&
    value.schemaVersion !== 3
  ) {
    throw new Error(
      "releaseCheckpointAdmission.schemaVersion must be 1, 2, or 3.",
    );
  }
  exactKeys(
    value,
    value.schemaVersion === 3
      ? [
          ...commonKeys,
          "baseCommit",
          "integrationCommit",
          "postmergeBinding",
        ]
      : value.schemaVersion === 2
      ? [...commonKeys, "baseCommit", "integrationCommit"]
      : [...commonKeys, "integrationCommit"],
    "releaseCheckpointAdmission",
  );
  if (value.recordKind !== "veroxa_release_checkpoint_admission") {
    throw new Error(
      "releaseCheckpointAdmission.recordKind must be veroxa_release_checkpoint_admission.",
    );
  }
  const eventNames = [
    "pull_request",
    "push",
    "issue_comment",
    "issues",
    "workflow_dispatch",
  ] as const;
  if (!eventNames.includes(value.eventName as (typeof eventNames)[number])) {
    throw new Error("releaseCheckpointAdmission.eventName is invalid.");
  }
  if (
    !checkpointAdmissionClasses.includes(
      value.admissionClass as CheckpointAdmissionClass,
    )
  ) {
    throw new Error("releaseCheckpointAdmission.admissionClass is invalid.");
  }
  if (!isReleaseStage(value.requiredGate)) {
    throw new Error("releaseCheckpointAdmission.requiredGate is invalid.");
  }
  const integrationCommit =
    value.integrationCommit === null
      ? null
      : commitAt(
          value.integrationCommit,
          "releaseCheckpointAdmission.integrationCommit",
        );
  const baseCommit =
    value.schemaVersion === 1
      ? null
      : value.baseCommit === null
        ? null
        : commitAt(value.baseCommit, "releaseCheckpointAdmission.baseCommit");
  const postmergeBinding =
    value.schemaVersion === 3
      ? parsePostmergeBinding(value.postmergeBinding)
      : value.admissionClass === "postmerge_evidence"
        ? ({ kind: "exact_integration" } as const)
        : null;
  const parsed: ReleaseCheckpointAdmission = {
    schemaVersion: value.schemaVersion,
    recordKind: "veroxa_release_checkpoint_admission",
    repository: stringAt(
      value.repository,
      "releaseCheckpointAdmission.repository",
    ),
    workflowPath: stringAt(
      value.workflowPath,
      "releaseCheckpointAdmission.workflowPath",
    ) as ".github/workflows/ci.yml",
    workflowRef: stringAt(
      value.workflowRef,
      "releaseCheckpointAdmission.workflowRef",
    ),
    runId: positiveIntegerAt(value.runId, "releaseCheckpointAdmission.runId"),
    runAttempt: positiveIntegerAt(
      value.runAttempt,
      "releaseCheckpointAdmission.runAttempt",
    ),
    eventName: value.eventName as ReleaseCheckpointAdmission["eventName"],
    ref: stringAt(value.ref, "releaseCheckpointAdmission.ref"),
    workflowHead: commitAt(
      value.workflowHead,
      "releaseCheckpointAdmission.workflowHead",
    ),
    releaseCandidateHead: commitAt(
      value.releaseCandidateHead,
      "releaseCheckpointAdmission.releaseCandidateHead",
    ),
    baseCommit,
    integrationCommit,
    pullRequestNumber: positiveIntegerAt(
      value.pullRequestNumber,
      "releaseCheckpointAdmission.pullRequestNumber",
    ),
    requiredGate: value.requiredGate,
    admissionClass: value.admissionClass as CheckpointAdmissionClass,
    postmergeBinding,
  };
  if (parsed.repository !== "farazmunirgohar-vxa/Veroxa") {
    throw new Error("release checkpoint repository is not canonical.");
  }
  if (parsed.workflowPath !== ".github/workflows/ci.yml") {
    throw new Error("release checkpoint workflow path is not canonical CI.");
  }
  if (
    !parsed.workflowRef.startsWith(
      `${parsed.repository}/${parsed.workflowPath}@`,
    )
  ) {
    throw new Error("release checkpoint workflow ref is not canonical CI.");
  }
  if (
    (parsed.eventName === "pull_request" &&
      parsed.ref !== `refs/pull/${parsed.pullRequestNumber}/merge`) ||
    (parsed.eventName !== "pull_request" && parsed.ref !== "refs/heads/main")
  ) {
    throw new Error("release checkpoint Git ref does not match its event.");
  }
  if (
    parsed.schemaVersion !== 1 &&
    ((parsed.eventName === "pull_request" && parsed.baseCommit === null) ||
      (parsed.eventName !== "pull_request" && parsed.baseCommit !== null))
  ) {
    throw new Error(
      "release checkpoint base commit does not match its event scope.",
    );
  }
  if (
    parsed.admissionClass === "draft_checkpoint" &&
    parsed.requiredGate !== "built"
  ) {
    throw new Error("draft checkpoints must require the built gate.");
  }
  if (
    parsed.admissionClass === "reviewed_candidate" &&
    parsed.requiredGate !== "reviewed"
  ) {
    throw new Error("reviewed candidates must require the reviewed gate.");
  }
  if (
    parsed.admissionClass === "postmerge_evidence" &&
    parsed.requiredGate !== "merged"
  ) {
    throw new Error("postmerge evidence must require the merged gate.");
  }
  if (
    parsed.admissionClass === "postmerge_evidence" &&
    parsed.integrationCommit === null
  ) {
    throw new Error("postmerge evidence must bind the integration commit.");
  }
  if (
    parsed.admissionClass !== "postmerge_evidence" &&
    parsed.integrationCommit !== null
  ) {
    throw new Error(
      "premerge checkpoints must not claim an integration commit.",
    );
  }
  if (
    (parsed.admissionClass === "postmerge_evidence" &&
      parsed.postmergeBinding === null) ||
    (parsed.admissionClass !== "postmerge_evidence" &&
      parsed.postmergeBinding !== null)
  ) {
    throw new Error(
      "release checkpoint postmerge binding does not match its admission class.",
    );
  }
  if (
    (parsed.admissionClass === "postmerge_evidence" &&
      parsed.eventName === "pull_request") ||
    (parsed.admissionClass !== "postmerge_evidence" &&
      parsed.eventName !== "pull_request")
  ) {
    throw new Error(
      "release checkpoint admission class does not match its trusted event scope.",
    );
  }
  return parsed;
}
