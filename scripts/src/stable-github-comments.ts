import { stableJson } from "./release-ledger";

export interface StableGithubCommentIdentity {
  id: number;
}

export interface StableGithubCommentLoadOptions<T extends StableGithubCommentIdentity> {
  label: string;
  loadPage: (page: number) => Promise<unknown>;
  normalize: (value: unknown) => T;
  pageSize?: number;
  maxPages?: number;
}

export async function loadStableGithubIssueComments<
  T extends StableGithubCommentIdentity,
>(
  options: StableGithubCommentLoadOptions<T>,
): Promise<T[]> {
  const pageSize = options.pageSize ?? 100;
  const maxPages = options.maxPages ?? 1_000;
  if (
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    !Number.isInteger(maxPages) ||
    maxPages < 1
  ) {
    throw new Error(`${options.label} pagination bounds are malformed.`);
  }

  const readOnce = async (): Promise<T[]> => {
    const comments: T[] = [];
    const seen = new Set<number>();
    for (let page = 1; page <= maxPages; page += 1) {
      const rawPage = await options.loadPage(page);
      if (!Array.isArray(rawPage)) {
        throw new Error(`${options.label} comments response is malformed.`);
      }
      if (rawPage.length > pageSize) {
        throw new Error(`${options.label} comments page exceeds its bound.`);
      }
      for (const rawComment of rawPage) {
        const comment = options.normalize(rawComment);
        if (seen.has(comment.id)) {
          throw new Error(
            `${options.label} comments pagination returned a duplicate comment.`,
          );
        }
        seen.add(comment.id);
        comments.push(comment);
      }
      if (rawPage.length < pageSize) return comments;
    }
    throw new Error(`${options.label} comments pagination exceeded its bound.`);
  };

  const first = await readOnce();
  const second = await readOnce();
  if (stableJson(first) !== stableJson(second)) {
    throw new Error(`${options.label} comments changed during readback.`);
  }
  return second;
}
