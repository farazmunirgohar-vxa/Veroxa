import { createHash } from "node:crypto";

const commitPattern = /^[a-f0-9]{40}$/;
const maxRegularBlobBytes = 1_000_000;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const shaAt = (value: unknown, path: string): string => {
  if (typeof value !== "string" || !commitPattern.test(value)) {
    throw new Error(`${path} must be a lowercase Git object ID.`);
  }
  return value;
};

export interface RegularGitBlobDescriptor {
  sha: string;
  size: number;
}

export const gitCommitTreeShaFromReadback = (
  requestedCommit: string,
  value: unknown,
  subject: string,
): string => {
  if (!commitPattern.test(requestedCommit) || !isObject(value)) {
    throw new Error(`${subject} Git commit identity is malformed.`);
  }
  const tree = isObject(value.tree) ? value.tree : {};
  const treeSha = shaAt(tree.sha, `${subject}.commit.tree.sha`);
  if (value.sha !== requestedCommit) {
    throw new Error(`${subject} Git commit identity drifted.`);
  }
  return treeSha;
};

export const regularGitBlobDescriptorFromReadback = (
  requestedTree: string,
  path: string,
  value: unknown,
  subject: string,
): RegularGitBlobDescriptor => {
  if (
    !commitPattern.test(requestedTree) ||
    !isObject(value) ||
    value.sha !== requestedTree ||
    value.truncated !== false ||
    !Array.isArray(value.tree)
  ) {
    throw new Error(`${subject} Git tree is missing, truncated, or unbound.`);
  }
  const matches = value.tree.filter(
    (entry) => isObject(entry) && entry.path === path,
  );
  const entry = matches[0];
  if (
    matches.length !== 1 ||
    !isObject(entry) ||
    entry.mode !== "100644" ||
    entry.type !== "blob"
  ) {
    throw new Error(`${subject} must be one exact regular tracked blob.`);
  }
  const sha = shaAt(entry.sha, `${subject}.tree.entry.sha`);
  if (
    typeof entry.size !== "number" ||
    !Number.isInteger(entry.size) ||
    entry.size < 0 ||
    entry.size > maxRegularBlobBytes
  ) {
    throw new Error(`${subject} Git blob size is invalid.`);
  }
  return { sha, size: entry.size };
};

const strictBase64Bytes = (value: string, subject: string): Buffer => {
  const canonical = value.replace(/\r?\n/gu, "");
  if (
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(
      canonical,
    )
  ) {
    throw new Error(`${subject} Git blob base64 is not canonical.`);
  }
  const bytes = Buffer.from(canonical, "base64");
  if (bytes.toString("base64") !== canonical) {
    throw new Error(`${subject} Git blob base64 did not round-trip.`);
  }
  return bytes;
};

export const regularGitBlobBytesFromReadback = (
  descriptor: RegularGitBlobDescriptor,
  value: unknown,
  subject: string,
): Buffer => {
  if (
    !isObject(value) ||
    value.sha !== descriptor.sha ||
    value.encoding !== "base64" ||
    typeof value.content !== "string" ||
    value.size !== descriptor.size
  ) {
    throw new Error(`${subject} Git blob content is malformed.`);
  }
  const bytes = strictBase64Bytes(value.content, subject);
  const gitSha = createHash("sha1")
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest("hex");
  if (
    bytes.length !== descriptor.size ||
    gitSha !== descriptor.sha ||
    value.sha !== gitSha
  ) {
    throw new Error(`${subject} Git blob bytes do not match their Git object ID.`);
  }
  return bytes;
};
