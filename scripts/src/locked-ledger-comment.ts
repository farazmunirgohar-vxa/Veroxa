/**
 * Write a release-ledger comment without weakening the ledger's locked-state
 * invariant. GitHub refuses a workflow-token comment while a conversation is
 * locked, so the only admitted mutation window is: unlock, write one exact
 * comment, relock, then prove the issue is locked again.
 *
 * A failed or ambiguous comment write intentionally remains an error after
 * relocking. The controller's idempotent retry path will either observe the
 * exact bot event or safely attempt it again from the still-locked ledger.
 */
export interface LockedLedgerCommentOperations<T> {
  unlock: () => Promise<void>;
  post: () => Promise<T>;
  relock: () => Promise<void>;
  assertLocked: () => Promise<void>;
}

const failure = (message: string, cause: unknown): Error =>
  new Error(message, { cause });

export const postLockedLedgerComment = async <T>(
  operations: LockedLedgerCommentOperations<T>,
): Promise<T> => {
  const relockAndAssert = async (): Promise<void> => {
    let relockFailure: unknown = null;
    try {
      await operations.relock();
    } catch (error) {
      relockFailure = error;
    }

    try {
      await operations.assertLocked();
    } catch (error) {
      throw failure(
        "trusted controller could not prove the release ledger was relocked.",
        error,
      );
    }

    // A fresh locked-state readback is authoritative when a relock response is
    // ambiguous (for example, a transport failure after GitHub applied it).
    if (relockFailure !== null) {
      console.warn(
        "trusted controller reconciled an ambiguous ledger relock with locked-state readback.",
      );
    }
  };

  let unlockFailure: unknown = null;
  try {
    await operations.unlock();
  } catch (error) {
    unlockFailure = error;
  }
  if (unlockFailure !== null) {
    // DELETE /lock can fail after GitHub has already applied the unlock. Never
    // trust that ambiguity: re-lock and prove the locked state before stopping,
    // without attempting a comment write.
    await relockAndAssert();
    throw failure(
      "trusted controller could not confirm the release ledger unlock; no comment was written.",
      unlockFailure,
    );
  }

  let posted: T | undefined;
  let postCompleted = false;
  let postFailure: unknown = null;
  try {
    posted = await operations.post();
    postCompleted = true;
  } catch (error) {
    postFailure = error;
  }

  await relockAndAssert();

  if (postFailure !== null) {
    throw failure(
      "trusted controller ledger comment write did not complete.",
      postFailure,
    );
  }

  if (!postCompleted) {
    throw new Error("trusted controller ledger comment result is missing.");
  }
  return posted as T;
};
