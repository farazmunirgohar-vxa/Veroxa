const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const GITHUB_COMPARE_UNPAGINATED_COMMIT_CAP = 250;
const GIT_SHA1_PATTERN = /^[0-9a-f]{40}$/;

/** The sole v1 bootstrap release allowed to verify from a descendant main. */
export const isOneTimeControllerInstallRelease = (
  value: unknown,
): boolean => {
  if (!isObject(value)) return false;
  const systems = isObject(value.connectedSystems)
    ? value.connectedSystems
    : {};
  const github = isObject(systems.github) ? systems.github : {};
  const authority = isObject(value.mutableStateAuthority)
    ? value.mutableStateAuthority
    : {};
  const controller = isObject(value.controllerAuthority)
    ? value.controllerAuthority
    : {};
  return (
    value.schemaVersion === 1 &&
    value.recordKind === "veroxa_release_contract" &&
    value.releaseId === "release-controller-v1-20260826" &&
    github.repository === "farazmunirgohar-vxa/Veroxa" &&
    github.branch === "main" &&
    github.pullRequestNumber === 223 &&
    github.sourceBranch === "fix/release-controller-v1-20260826" &&
    authority.repository === "farazmunirgohar-vxa/Veroxa" &&
    authority.issueNumber === 222 &&
    authority.url ===
      "https://github.com/farazmunirgohar-vxa/Veroxa/issues/222" &&
    authority.eventMarker === "veroxa-release-transition:v1" &&
    controller.workflowPath === ".github/workflows/release-controller.yml" &&
    controller.workflowName === "Release Controller" &&
    controller.dispatcherLogin === "farazmunirgohar-vxa" &&
    controller.dispatcherId === 287048686 &&
    controller.commentAuthorLogin === "github-actions[bot]" &&
    controller.commentAuthorId === 41898282 &&
    controller.commentAuthorType === "Bot" &&
    controller.bootstrapOwnerEventsAllowedThroughMerge === true &&
    controller.controllerRequiredAfterMerge === true
  );
};

/** Validate the canonical GitHub compare response for ancestor...descendant. */
export const isExactCommitAncestorCompare = (
  value: unknown,
  ancestor: string,
  descendant: string,
): boolean => {
  if (
    !isObject(value) ||
    !GIT_SHA1_PATTERN.test(ancestor) ||
    !GIT_SHA1_PATTERN.test(descendant) ||
    !Array.isArray(value.commits)
  ) {
    return false;
  }
  const mergeBase = isObject(value.merge_base_commit)
    ? value.merge_base_commit
    : {};
  const baseCommit = isObject(value.base_commit) ? value.base_commit : {};
  const commits = value.commits;
  if (baseCommit.sha !== ancestor || mergeBase.sha !== ancestor) return false;

  if (ancestor === descendant) {
    return (
      value.status === "identical" &&
      value.ahead_by === 0 &&
      value.behind_by === 0 &&
      value.total_commits === 0 &&
      commits.length === 0
    );
  }

  const aheadBy = value.ahead_by;
  const totalCommits = value.total_commits;
  const commitShas = commits.map((commit) =>
    isObject(commit) &&
    typeof commit.sha === "string" &&
    GIT_SHA1_PATTERN.test(commit.sha)
      ? commit.sha
      : null,
  );
  return (
    value.status === "ahead" &&
    Number.isSafeInteger(aheadBy) &&
    (aheadBy as number) > 0 &&
    value.behind_by === 0 &&
    totalCommits === aheadBy &&
    commits.length ===
      Math.min(aheadBy as number, GITHUB_COMPARE_UNPAGINATED_COMMIT_CAP) &&
    commitShas.every((commit) => commit !== null) &&
    new Set(commitShas).size === commitShas.length &&
    commitShas.at(-1) === descendant
  );
};
