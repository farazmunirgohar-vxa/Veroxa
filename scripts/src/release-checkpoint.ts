import { isReleaseStage, type ReleaseStage } from "./release-controller";

export const checkpointAdmissionClasses = [
  "draft_checkpoint",
  "reviewed_candidate",
  "postmerge_evidence",
] as const;

export type CheckpointAdmissionClass =
  (typeof checkpointAdmissionClasses)[number];

export interface ReleaseCheckpointAdmission {
  schemaVersion: 1;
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
  integrationCommit: string | null;
  pullRequestNumber: number;
  requiredGate: ReleaseStage;
  admissionClass: CheckpointAdmissionClass;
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

export function parseReleaseCheckpointAdmission(
  value: unknown,
): ReleaseCheckpointAdmission {
  if (!isObject(value)) {
    throw new Error("release checkpoint admission must be an object.");
  }
  exactKeys(
    value,
    [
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
      "integrationCommit",
      "pullRequestNumber",
      "requiredGate",
      "admissionClass",
    ],
    "releaseCheckpointAdmission",
  );
  if (value.schemaVersion !== 1) {
    throw new Error("releaseCheckpointAdmission.schemaVersion must be 1.");
  }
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
  const parsed: ReleaseCheckpointAdmission = {
    schemaVersion: 1,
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
    integrationCommit,
    pullRequestNumber: positiveIntegerAt(
      value.pullRequestNumber,
      "releaseCheckpointAdmission.pullRequestNumber",
    ),
    requiredGate: value.requiredGate,
    admissionClass: value.admissionClass as CheckpointAdmissionClass,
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
  return parsed;
}
