import type { MomoClientSnapshot } from "./momo-client-data.ts";

export const MOMO_CLIENT_ACTIVE_REFRESH_MS = 15_000;
export const MOMO_CLIENT_READY_REFRESH_MS = 60_000;
export const MOMO_CLIENT_RECONNECT_MIN_MS = 5_000;
export const MOMO_CLIENT_RECONNECT_MAX_MS = 60_000;

export function momoClientReconnectDelay(failureCount: number): number {
  const boundedCount = Number.isInteger(failureCount)
    ? Math.min(Math.max(failureCount, 1), 8)
    : 1;
  return Math.min(
    MOMO_CLIENT_RECONNECT_MAX_MS,
    MOMO_CLIENT_RECONNECT_MIN_MS * (2 ** (boundedCount - 1)),
  );
}

export function momoClientSnapshotRefreshDelay(
  snapshot: MomoClientSnapshot,
): number | null {
  const current = snapshot.media.filter((item) => !item.sourceMediaDiscarded);
  const hasActivePreparation = current.some((item) =>
    ["preparing", "retrying"].includes(
      item.uploadReadyPreparationStatus ?? "",
    ) ||
    item.pipelineStatus === null ||
    ["uploaded", "verified", "processing"].includes(
      item.pipelineStatus,
    )
  );
  if (hasActivePreparation) return MOMO_CLIENT_ACTIVE_REFRESH_MS;
  if (current.some((item) =>
    item.pipelineStatus === "veroxa_ready" ||
    item.pipelineAttentionReasons.some((reason) =>
      [
        "preparation_needs_veroxa_review",
        "preparation_exception_recorded",
        "checking_temporarily_unavailable",
      ].includes(reason)
    )
  )) {
    return MOMO_CLIENT_READY_REFRESH_MS;
  }
  return null;
}
