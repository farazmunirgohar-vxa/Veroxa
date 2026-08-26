const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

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
  if (!isObject(value)) return false;
  const mergeBase = isObject(value.merge_base_commit)
    ? value.merge_base_commit
    : {};
  const baseCommit = isObject(value.base_commit) ? value.base_commit : {};
  const headCommit = isObject(value.head_commit) ? value.head_commit : {};
  const exactStatus =
    (value.status === "ahead" && ancestor !== descendant) ||
    (value.status === "identical" && ancestor === descendant);
  return (
    exactStatus &&
    baseCommit.sha === ancestor &&
    mergeBase.sha === ancestor &&
    headCommit.sha === descendant
  );
};
