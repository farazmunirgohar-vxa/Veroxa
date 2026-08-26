export const hostedCheckArtifactPrefix =
  "veroxa-hosted-check-attestation-v1" as const;

export interface HostedCheckAttestation {
  schemaVersion: 1;
  recordKind: "veroxa_hosted_check_attestation";
  generatedAt: string;
  repository: "farazmunirgohar-vxa/Veroxa";
  workflowName: "Sites Verify" | "Supabase Verify" | "Veroxa Verify";
  workflowPath:
    | ".github/workflows/sites-verify.yml"
    | ".github/workflows/supabase-verify.yml"
    | ".github/workflows/veroxa-verify.yml";
  workflowRef: string;
  runId: number;
  runAttempt: number;
  eventName: "pull_request";
  pullRequestNumber: number;
  candidateHead: string;
  candidateTree: string;
  baseCommit: string;
  baseTree: string;
  integrationCommit: string;
  integrationTree: string;
  integrationParentsVerified: true;
  cleanCheckout: true;
}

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
    if (!allowed.has(key)) throw new Error(`${path}.${key} is unsupported.`);
  }
  for (const key of expected) {
    if (!(key in value)) throw new Error(`${path}.${key} is required.`);
  }
};
const positiveInteger = (value: unknown, path: string): number => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(`${path} must be a positive integer.`);
  }
  return value;
};
const stringAt = (value: unknown, path: string): string => {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${path} must be a non-empty string.`);
  }
  return value;
};
const commitAt = (value: unknown, path: string): string => {
  const valueString = stringAt(value, path);
  if (!commitPattern.test(valueString)) {
    throw new Error(`${path} must be a lowercase Git commit.`);
  }
  return valueString;
};

const workflowPaths = {
  "Sites Verify": ".github/workflows/sites-verify.yml",
  "Supabase Verify": ".github/workflows/supabase-verify.yml",
  "Veroxa Verify": ".github/workflows/veroxa-verify.yml",
} as const;

export function parseHostedCheckAttestation(
  value: unknown,
): HostedCheckAttestation {
  if (!isObject(value)) {
    throw new Error("hosted check attestation must be an object.");
  }
  exactKeys(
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
      "cleanCheckout",
    ],
    "hostedCheck",
  );
  if (
    value.schemaVersion !== 1 ||
    value.recordKind !== "veroxa_hosted_check_attestation" ||
    value.repository !== "farazmunirgohar-vxa/Veroxa" ||
    value.eventName !== "pull_request" ||
    value.integrationParentsVerified !== true ||
    value.cleanCheckout !== true ||
    typeof value.workflowName !== "string" ||
    !(value.workflowName in workflowPaths)
  ) {
    throw new Error("hosted check attestation identity is invalid.");
  }
  const workflowName = value.workflowName as keyof typeof workflowPaths;
  const workflowPath = workflowPaths[workflowName];
  if (
    value.workflowPath !== workflowPath ||
    typeof value.workflowRef !== "string" ||
    !value.workflowRef.startsWith(`farazmunirgohar-vxa/Veroxa/${workflowPath}@`)
  ) {
    throw new Error("hosted check workflow identity is invalid.");
  }
  const generatedAt = stringAt(value.generatedAt, "hostedCheck.generatedAt");
  if (Number.isNaN(Date.parse(generatedAt))) {
    throw new Error("hosted check generatedAt is invalid.");
  }
  const parsed: HostedCheckAttestation = {
    schemaVersion: 1,
    recordKind: "veroxa_hosted_check_attestation",
    generatedAt,
    repository: "farazmunirgohar-vxa/Veroxa",
    workflowName,
    workflowPath,
    workflowRef: value.workflowRef,
    runId: positiveInteger(value.runId, "hostedCheck.runId"),
    runAttempt: positiveInteger(value.runAttempt, "hostedCheck.runAttempt"),
    eventName: "pull_request",
    pullRequestNumber: positiveInteger(
      value.pullRequestNumber,
      "hostedCheck.pullRequestNumber",
    ),
    candidateHead: commitAt(value.candidateHead, "hostedCheck.candidateHead"),
    candidateTree: commitAt(value.candidateTree, "hostedCheck.candidateTree"),
    baseCommit: commitAt(value.baseCommit, "hostedCheck.baseCommit"),
    baseTree: commitAt(value.baseTree, "hostedCheck.baseTree"),
    integrationCommit: commitAt(
      value.integrationCommit,
      "hostedCheck.integrationCommit",
    ),
    integrationTree: commitAt(
      value.integrationTree,
      "hostedCheck.integrationTree",
    ),
    integrationParentsVerified: true,
    cleanCheckout: true,
  };
  if (parsed.integrationTree !== parsed.candidateTree) {
    throw new Error(
      "hosted check synthetic integration tree differs from the candidate tree.",
    );
  }
  return parsed;
}
