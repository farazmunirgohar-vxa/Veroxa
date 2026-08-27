import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  mergeMomoClientUploadPipelineV4,
  mergeMomoClientUploadReadyStatusV1,
  parseMomoClientSnapshot,
} from "../app/momo-client-data.ts";
import { parseMomoTeamPlatformWorkflowGate } from "../app/momo-data.ts";
import {
  MOMO_CLIENT_ACTIVE_REFRESH_MS,
  MOMO_CLIENT_READY_REFRESH_MS,
  momoClientReconnectDelay,
  momoClientSnapshotRefreshDelay,
} from "../app/momo-client-refresh-policy.ts";
import {
  MOMO_CLIENT_UPLOAD_READY_STATUS_MAX_ROWS,
  parseMomoClientUploadReadyStatuses,
  parseMomoTeamUploadReadyMonitor,
} from "../app/momo-upload-ready-monitor.ts";

const RESTAURANT_ID = "76000000-0000-4000-8000-000000000001";
const ASSET_ID = "76100000-0000-4000-8000-000000000001";
const WORKFLOW_ID = "76200000-0000-4000-8000-000000000001";
const EXCEPTION_ID = "76500000-0000-4000-8000-000000000001";
const RETRY_AT = "2026-08-26T22:00:00.000Z";
const DEAD_AT = "2026-08-26T22:05:00.000Z";

const foodAssessment = {
  schemaVersion: "veroxa-private-media-assessment-v1",
  subject: "food",
  visualSummary: "Visible food portions are arranged on a plate.",
  qualityScore: 4,
  qualityIssues: ["none"],
  tags: [{
    slug: "food-visible",
    label: "Food visible",
    evidenceClass: "objective",
    category: "scene",
    confidence: 0.99,
    uncertainty: null,
  }],
  uncertainties: [
    "Pixels alone cannot confirm dish, ingredient, menu, or restaurant identity.",
  ],
};

const v4Row = (assetId, suffix, pipelineStatus = "processing") => ({
  asset_id: assetId,
  verification_status: "verified",
  pipeline_status: pipelineStatus,
  is_exact_duplicate: false,
  attention_reasons: [],
  source_content_sha256: suffix.repeat(64),
  platform_ready: true,
  private_assessment_status: "completed",
  private_assessment: foodAssessment,
  assessment_reused_from_id: null,
  restaurant_association: "represents_current_restaurant_offering",
  association_evidence_class: "real_owner",
  association_id: `76600000-0000-4000-8000-00000000000${suffix}`,
  association_recorded_at: "2026-08-26T21:30:00.000Z",
  source_media_discarded: false,
  source_media_discarded_at: null,
  external_write_allowed: false,
});

const coordinatorReady = () => ({
  asset_id: ASSET_ID,
  preparation_stage: "ready",
  preparation_status: "ready",
  retry_at: null,
  exception_recorded_at: null,
});

test("Team platform gate parser requires one exact internally coherent row", () => {
  const closed = {
    profile_lock_recorded: true,
    canonical_ready_proof_recorded: false,
    connected_platform_workflow_available: false,
  };
  const open = {
    profile_lock_recorded: true,
    canonical_ready_proof_recorded: true,
    connected_platform_workflow_available: true,
  };
  assert.deepEqual(parseMomoTeamPlatformWorkflowGate([closed]), closed);
  assert.deepEqual(parseMomoTeamPlatformWorkflowGate(open), open);
  for (const invalid of [
    null,
    [],
    [closed, open],
    { ...closed, extra: false },
    { ...closed, profile_lock_recorded: "true" },
    { ...closed, connected_platform_workflow_available: true },
  ]) assert.equal(parseMomoTeamPlatformWorkflowGate(invalid), null);
});

test("v4 duplicate rows fail closed regardless of malformed row order", () => {
  const valid = v4Row(ASSET_ID, "1", "processing");
  const malformed = {
    ...valid,
    source_content_sha256: "not-a-sha256",
  };
  for (const rows of [[malformed, valid], [valid, malformed]]) {
    const merged = mergeMomoClientUploadPipelineV4(clientSnapshot(), rows);
    assert.equal(merged.mediaAssessmentReadbackAvailable, false);
    assert.equal(merged.mediaPipelineReadbackAvailable, false);
    assert.equal(merged.media[0].pipelineStatus, null);
  }
});

test("Client refresh policy separates active, Ready, terminal, and reconnect cadence", () => {
  const processing = clientSnapshot();
  assert.equal(
    momoClientSnapshotRefreshDelay(processing),
    MOMO_CLIENT_ACTIVE_REFRESH_MS,
  );
  const ready = mergeMomoClientUploadReadyStatusV1(
    clientSnapshot("veroxa_ready"),
    [coordinatorReady()],
  );
  assert.equal(
    momoClientSnapshotRefreshDelay(ready),
    MOMO_CLIENT_READY_REFRESH_MS,
  );
  const tombstone = {
    ...ready,
    media: ready.media.map((item) => ({
      ...item,
      sourceMediaDiscarded: true,
      pipelineStatus: "verified",
      uploadReadyPreparationStatus: null,
    })),
  };
  assert.equal(momoClientSnapshotRefreshDelay(tombstone), null);
  const temporarilyUnavailable = {
    ...processing,
    media: processing.media.map((item) => ({
      ...item,
      pipelineStatus: "needs_attention",
      pipelineAttentionReasons: ["checking_temporarily_unavailable"],
      uploadReadyPreparationStatus: "needs_attention",
    })),
  };
  assert.equal(
    momoClientSnapshotRefreshDelay(temporarilyUnavailable),
    MOMO_CLIENT_READY_REFRESH_MS,
    "a transient authoritative read failure stays on automatic slow recovery",
  );
  assert.deepEqual(
    [1, 2, 3, 4, 5, 8].map(momoClientReconnectDelay),
    [5_000, 10_000, 20_000, 40_000, 60_000, 60_000],
  );
});

const clientSnapshot = (pipelineStatus = "processing") => {
  const snapshot = parseMomoClientSnapshot({
    media: [{
      id: ASSET_ID,
      storagePath: `restaurants/${RESTAURANT_ID}/uploads/2026/08/76300000-0000-4000-8000-000000000001.jpg`,
      displayFileName: "momo-food.jpg",
      mimeType: "image/jpeg",
      fileSize: 245_000,
      status: "uploaded",
      createdAt: "2026-08-26T21:00:00.000Z",
      rightsId: "76400000-0000-4000-8000-000000000001",
      rightsStatus: "confirmed",
      usageScope: ["instagram", "facebook", "google_business"],
      validFrom: "2026-08-01T00:00:00.000Z",
      expiresAt: "2030-08-01T00:00:00.000Z",
    }],
  });
  return mergeMomoClientUploadPipelineV4(
    snapshot,
    [v4Row(ASSET_ID, "1", pipelineStatus)],
  );
};

test("Team monitor parser accepts only its exact sanitized lifecycle contract", () => {
  const valid = {
    workflow_id: WORKFLOW_ID,
    asset_id: ASSET_ID,
    workflow_stage: "assessment",
    workflow_state: "retry_wait",
    stage_attempt_count: 2,
    max_stage_attempts: 10,
    total_claim_count: 2,
    due_at: RETRY_AT,
    dead_lettered_at: null,
    failure_code: "automatic_preparation_retryable_failure",
    exception_incident_id: null,
  };
  assert.deepEqual(parseMomoTeamUploadReadyMonitor([valid]), [valid]);
  assert.equal(parseMomoTeamUploadReadyMonitor([{
    ...valid,
    workflow_state: "dead_letter",
    due_at: null,
    dead_lettered_at: DEAD_AT,
    failure_code: "automatic_preparation_terminal_failure",
    exception_incident_id: EXCEPTION_ID,
  }])?.[0].exception_incident_id, EXCEPTION_ID);

  for (const invalid of [
    { ...valid, storage_path: "private/path.jpg" },
    { ...valid, prompt: "private prompt" },
    { ...valid, client_email: "owner@veroxa.invalid" },
    { ...valid, failure_code: "provider_secret_detail" },
    { ...valid, due_at: null },
    { ...valid, stage_attempt_count: 11 },
    { ...valid, exception_incident_id: EXCEPTION_ID },
    { ...valid, exception_incident_id: "not-a-uuid" },
  ]) assert.equal(parseMomoTeamUploadReadyMonitor([invalid]), null);
  assert.equal(
    parseMomoTeamUploadReadyMonitor(Array.from({ length: 101 }, () => valid)),
    null,
  );
});

test("Client retry and dead-letter bridge overrides stale processing truth safely", () => {
  const retry = mergeMomoClientUploadReadyStatusV1(clientSnapshot(), [{
    asset_id: ASSET_ID,
    preparation_stage: "checking_media",
    preparation_status: "retrying",
    retry_at: RETRY_AT,
    exception_recorded_at: null,
  }]);
  assert.equal(retry.mediaPipelineReadbackAvailable, true);
  assert.equal(retry.media[0].pipelineStatus, "processing");
  assert.equal(retry.media[0].uploadReadyPreparationStatus, "retrying");
  assert.equal(retry.media[0].uploadReadyRetryAt, RETRY_AT);
  assert.deepEqual(retry.media[0].pipelineAttentionReasons, []);

  const dead = mergeMomoClientUploadReadyStatusV1(clientSnapshot(), [{
    asset_id: ASSET_ID,
    preparation_stage: "checking_media",
    preparation_status: "needs_veroxa_attention",
    retry_at: null,
    exception_recorded_at: DEAD_AT,
  }]);
  assert.equal(dead.media[0].pipelineStatus, "needs_attention");
  assert.equal(
    dead.media[0].uploadReadyPreparationStatus,
    "needs_veroxa_attention",
  );
  assert.equal(dead.media[0].uploadReadyExceptionRecordedAt, DEAD_AT);
  assert.deepEqual(dead.media[0].pipelineAttentionReasons, [
    "preparation_exception_recorded",
  ]);
});

test("Client status bridge fails closed on extra, unknown, or incoherent rows", () => {
  const valid = {
    asset_id: ASSET_ID,
    preparation_stage: "checking_media",
    preparation_status: "retrying",
    retry_at: RETRY_AT,
    exception_recorded_at: null,
  };
  assert.equal(
    parseMomoClientUploadReadyStatuses([{ ...valid, failure_code: "raw" }]),
    null,
  );
  assert.equal(
    parseMomoClientUploadReadyStatuses([{ ...valid, retry_at: null }]),
    null,
  );
  const boundedReadyStatuses = Array.from(
    { length: MOMO_CLIENT_UPLOAD_READY_STATUS_MAX_ROWS },
    (_, index) => ({
      asset_id: `76100000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      preparation_stage: "ready",
      preparation_status: "ready",
      retry_at: null,
      exception_recorded_at: null,
    }),
  );
  assert.equal(
    parseMomoClientUploadReadyStatuses(boundedReadyStatuses)?.length,
    MOMO_CLIENT_UPLOAD_READY_STATUS_MAX_ROWS,
  );
  assert.equal(
    parseMomoClientUploadReadyStatuses([
      ...boundedReadyStatuses,
      {
        ...boundedReadyStatuses[0],
        asset_id: "76100000-0000-4000-8000-000000000101",
      },
    ]),
    null,
  );
  assert.equal(
    parseMomoClientUploadReadyStatuses([
      boundedReadyStatuses[0],
      boundedReadyStatuses[0],
    ]),
    null,
  );
  const failedClosed = mergeMomoClientUploadReadyStatusV1(
    clientSnapshot(),
    [{ ...valid, asset_id: "76100000-0000-4000-8000-000000000099" }],
  );
  assert.equal(failedClosed.mediaPipelineReadbackAvailable, false);
  assert.equal(failedClosed.media[0].pipelineStatus, null);
  assert.equal(failedClosed.media[0].uploadReadyPreparationStatus, null);

  const legacyWithoutV4 = parseMomoClientSnapshot({
    media: [{
      id: ASSET_ID,
      storagePath: `restaurants/${RESTAURANT_ID}/uploads/2026/08/76300000-0000-4000-8000-000000000001.jpg`,
      displayFileName: "legacy-food.jpg",
      mimeType: "image/jpeg",
      fileSize: 245_000,
      status: "ready_to_use",
      createdAt: "2026-08-26T21:00:00.000Z",
    }],
  });
  const emptyCoordinator = mergeMomoClientUploadReadyStatusV1(
    legacyWithoutV4,
    [],
  );
  assert.equal(
    emptyCoordinator.mediaPipelineReadbackAvailable,
    false,
    "an empty bridge cannot reopen legacy Ready fallback when v4 is unavailable",
  );
});

test("a partial completed-status window preserves successful v4 truth for older media", () => {
  const olderAssetId = "76100000-0000-4000-8000-000000000002";
  const snapshot = parseMomoClientSnapshot({
    media: [
      {
        id: ASSET_ID,
        storagePath: `restaurants/${RESTAURANT_ID}/uploads/2026/08/76300000-0000-4000-8000-000000000001.jpg`,
        displayFileName: "newer-food.jpg",
        mimeType: "image/jpeg",
        fileSize: 245_000,
        status: "uploaded",
        createdAt: "2026-08-26T21:00:00.000Z",
        rightsId: "76400000-0000-4000-8000-000000000001",
        rightsStatus: "confirmed",
        usageScope: ["instagram", "facebook", "google_business"],
        validFrom: "2026-08-01T00:00:00.000Z",
        expiresAt: "2030-08-01T00:00:00.000Z",
      },
      {
        id: olderAssetId,
        storagePath: `restaurants/${RESTAURANT_ID}/uploads/2026/08/76300000-0000-4000-8000-000000000002.jpg`,
        displayFileName: "older-food.jpg",
        mimeType: "image/jpeg",
        fileSize: 245_000,
        status: "uploaded",
        createdAt: "2026-08-25T21:00:00.000Z",
        rightsId: "76400000-0000-4000-8000-000000000002",
        rightsStatus: "confirmed",
        usageScope: ["instagram", "facebook", "google_business"],
        validFrom: "2026-08-01T00:00:00.000Z",
        expiresAt: "2030-08-01T00:00:00.000Z",
      },
    ],
  });
  const withV4 = mergeMomoClientUploadPipelineV4(snapshot, [
    v4Row(ASSET_ID, "1", "veroxa_ready"),
    v4Row(olderAssetId, "2", "veroxa_ready"),
  ]);

  const merged = mergeMomoClientUploadReadyStatusV1(
    withV4,
    [coordinatorReady()],
  );
  assert.equal(merged.mediaPipelineReadbackAvailable, true);
  assert.equal(merged.media[0].pipelineStatus, "veroxa_ready");
  assert.equal(merged.media[1].pipelineStatus, "veroxa_ready");
  assert.equal(merged.media[1].uploadReadyPreparationStatus, null);
});

test("coordinator Ready stays unavailable until canonical v4 evidence exists", () => {
  const withoutV4 = parseMomoClientSnapshot({
    media: clientSnapshot().media.map((item) => ({
      id: item.id,
      storagePath: item.storagePath,
      displayFileName: item.displayFileName,
      mimeType: item.mimeType,
      fileSize: item.fileSize,
      status: item.status,
      createdAt: item.createdAt,
      rightsId: item.rightsId,
      rightsStatus: item.rightsStatus,
      usageScope: item.usageScope,
      validFrom: item.validFrom,
      expiresAt: item.expiresAt,
    })),
  });
  const missing = mergeMomoClientUploadReadyStatusV1(
    withoutV4,
    [coordinatorReady()],
  );
  assert.equal(missing.mediaPipelineReadbackAvailable, false);
  assert.equal(missing.media[0].pipelineStatus, null);
  assert.equal(missing.media[0].uploadReadyPreparationStatus, null);

  const emptyV4 = mergeMomoClientUploadPipelineV4(withoutV4, []);
  const empty = mergeMomoClientUploadReadyStatusV1(
    emptyV4,
    [coordinatorReady()],
  );
  assert.equal(empty.mediaAssessmentReadbackAvailable, false);
  assert.equal(empty.mediaPipelineReadbackAvailable, false);
  assert.equal(empty.media[0].pipelineStatus, null);
  assert.equal(empty.media[0].uploadReadyPreparationStatus, null);

  const incompleteV4 = mergeMomoClientUploadPipelineV4(withoutV4, [{
    ...v4Row(ASSET_ID, "1"),
    private_assessment_status: null,
    private_assessment: null,
    restaurant_association: null,
    association_evidence_class: null,
    association_id: null,
    association_recorded_at: null,
  }]);
  const incomplete = mergeMomoClientUploadReadyStatusV1(
    incompleteV4,
    [coordinatorReady()],
  );
  assert.equal(incomplete.mediaAssessmentReadbackAvailable, true);
  assert.equal(incomplete.mediaPipelineReadbackAvailable, false);
  assert.equal(incomplete.media[0].pipelineStatus, "processing");
  assert.equal(incomplete.media[0].uploadReadyPreparationStatus, null);

  const malformedV4 = mergeMomoClientUploadPipelineV4(withoutV4, [{
    ...v4Row(ASSET_ID, "1"),
    private_assessment: {
      ...foodAssessment,
      tags: [{ ...foodAssessment.tags[0], slug: "dumplings" }],
    },
  }]);
  const malformed = mergeMomoClientUploadReadyStatusV1(
    malformedV4,
    [coordinatorReady()],
  );
  assert.equal(malformed.mediaAssessmentReadbackAvailable, false);
  assert.equal(malformed.mediaPipelineReadbackAvailable, false);
  assert.equal(malformed.media[0].pipelineStatus, null);
  assert.equal(malformed.media[0].uploadReadyPreparationStatus, null);

  const drinkV4 = mergeMomoClientUploadPipelineV4(withoutV4, [{
    ...v4Row(ASSET_ID, "1"),
    private_assessment: {
      ...foodAssessment,
      subject: "drink",
      tags: [{
        ...foodAssessment.tags[0],
        slug: "drink-visible",
        label: "Drink visible",
      }],
    },
  }]);
  const drink = mergeMomoClientUploadReadyStatusV1(
    drinkV4,
    [coordinatorReady()],
  );
  assert.equal(drink.mediaAssessmentReadbackAvailable, true);
  assert.equal(drink.mediaPipelineReadbackAvailable, false);
  assert.equal(drink.media[0].pipelineStatus, "processing");
  assert.equal(drink.media[0].uploadReadyPreparationStatus, null);

  const secondAssetId = "76100000-0000-4000-8000-000000000002";
  const firstRaw = {
    id: ASSET_ID,
    storagePath: `restaurants/${RESTAURANT_ID}/uploads/2026/08/76300000-0000-4000-8000-000000000001.jpg`,
    displayFileName: "first-food.jpg",
    mimeType: "image/jpeg",
    fileSize: 245_000,
    status: "uploaded",
    createdAt: "2026-08-26T21:00:00.000Z",
    rightsId: "76400000-0000-4000-8000-000000000001",
    rightsStatus: "confirmed",
    usageScope: ["instagram", "facebook", "google_business"],
    validFrom: "2026-08-01T00:00:00.000Z",
    expiresAt: "2030-08-01T00:00:00.000Z",
  };
  const partialSnapshot = parseMomoClientSnapshot({
    media: [firstRaw, {
      ...firstRaw,
      id: secondAssetId,
      storagePath: `restaurants/${RESTAURANT_ID}/uploads/2026/08/76300000-0000-4000-8000-000000000002.jpg`,
      displayFileName: "second-food.jpg",
      rightsId: "76400000-0000-4000-8000-000000000002",
    }],
  });
  const partialV4 = mergeMomoClientUploadPipelineV4(
    partialSnapshot,
    [v4Row(ASSET_ID, "1", "veroxa_ready")],
  );
  const partial = mergeMomoClientUploadReadyStatusV1(
    partialV4,
    [coordinatorReady()],
  );
  assert.equal(partial.mediaAssessmentReadbackAvailable, false);
  assert.equal(partial.mediaPipelineReadbackAvailable, false);
  assert.equal(partial.media.every((item) => item.pipelineStatus === null), true);
});

test("coordinator Ready cannot survive expired canonical rights", () => {
  const snapshot = parseMomoClientSnapshot({
    media: [{
      id: ASSET_ID,
      storagePath: `restaurants/${RESTAURANT_ID}/uploads/2026/08/76300000-0000-4000-8000-000000000001.jpg`,
      displayFileName: "expired-rights-food.jpg",
      mimeType: "image/jpeg",
      fileSize: 245_000,
      status: "uploaded",
      createdAt: "2026-08-26T21:00:00.000Z",
      rightsId: "76400000-0000-4000-8000-000000000001",
      rightsStatus: "confirmed",
      usageScope: ["instagram", "facebook", "google_business"],
      validFrom: "2020-08-01T00:00:00.000Z",
      expiresAt: "2021-08-01T00:00:00.000Z",
    }],
  });
  const withV4 = mergeMomoClientUploadPipelineV4(
    snapshot,
    [v4Row(ASSET_ID, "1")],
  );
  const merged = mergeMomoClientUploadReadyStatusV1(
    withV4,
    [coordinatorReady()],
  );
  assert.equal(merged.mediaPipelineReadbackAvailable, false);
  assert.equal(merged.media[0].pipelineStatus, "needs_attention");
  assert.deepEqual(merged.media[0].pipelineAttentionReasons, [
    "permission_needs_update",
  ]);
  assert.equal(merged.media[0].uploadReadyPreparationStatus, null);
  assert.equal(
    momoClientSnapshotRefreshDelay(merged),
    null,
    "expired rights must not remain on the rapid active loop",
  );
});

test("coordinator Ready preserves authoritative v4 attention", () => {
  const snapshot = parseMomoClientSnapshot({
    media: clientSnapshot().media.map((item) => ({
      id: item.id,
      storagePath: item.storagePath,
      displayFileName: item.displayFileName,
      mimeType: item.mimeType,
      fileSize: item.fileSize,
      status: item.status,
      createdAt: item.createdAt,
      rightsId: item.rightsId,
      rightsStatus: item.rightsStatus,
      usageScope: item.usageScope,
      validFrom: item.validFrom,
      expiresAt: item.expiresAt,
    })),
  });
  const attentionV4 = mergeMomoClientUploadPipelineV4(snapshot, [{
    ...v4Row(ASSET_ID, "1", "needs_attention"),
    attention_reasons: ["image_needs_replacement"],
  }]);
  const merged = mergeMomoClientUploadReadyStatusV1(
    attentionV4,
    [coordinatorReady()],
  );
  assert.equal(merged.mediaPipelineReadbackAvailable, false);
  assert.equal(merged.media[0].pipelineStatus, "needs_attention");
  assert.deepEqual(merged.media[0].pipelineAttentionReasons, [
    "image_needs_replacement",
  ]);
  assert.equal(merged.media[0].uploadReadyPreparationStatus, null);
});

test("Veroxa-owned terminal attention refreshes slowly without rapid polling", () => {
  const terminal = mergeMomoClientUploadReadyStatusV1(
    clientSnapshot(),
    [{
      asset_id: ASSET_ID,
      preparation_stage: "checking_media",
      preparation_status: "needs_veroxa_attention",
      retry_at: null,
      exception_recorded_at: DEAD_AT,
    }],
  );
  assert.equal(
    momoClientSnapshotRefreshDelay(terminal),
    MOMO_CLIENT_READY_REFRESH_MS,
  );
});

test("coordinator Ready cannot resurrect an authoritative v4 tombstone", () => {
  const snapshot = parseMomoClientSnapshot({
    media: [{
      id: ASSET_ID,
      storagePath: `restaurants/${RESTAURANT_ID}/uploads/2026/08/76300000-0000-4000-8000-000000000001.jpg`,
      displayFileName: "discarded-food.jpg",
      mimeType: "image/jpeg",
      fileSize: 245_000,
      status: "uploaded",
      createdAt: "2026-08-26T21:00:00.000Z",
      rightsId: "76400000-0000-4000-8000-000000000001",
      rightsStatus: "confirmed",
      usageScope: ["instagram", "facebook", "google_business"],
      validFrom: "2026-08-01T00:00:00.000Z",
      expiresAt: "2030-08-01T00:00:00.000Z",
    }],
  });
  const tombstonedV4 = mergeMomoClientUploadPipelineV4(snapshot, [{
    ...v4Row(ASSET_ID, "1", "verified"),
    source_media_discarded: true,
    source_media_discarded_at: "2026-08-26T21:45:00.000Z",
  }]);
  const merged = mergeMomoClientUploadReadyStatusV1(
    tombstonedV4,
    [coordinatorReady()],
  );
  assert.equal(merged.mediaPipelineReadbackAvailable, true);
  assert.equal(merged.media[0].sourceMediaDiscarded, true);
  assert.equal(merged.media[0].pipelineStatus, "verified");
  assert.equal(merged.media[0].uploadReadyPreparationStatus, null);
  assert.equal(
    momoClientSnapshotRefreshDelay(merged),
    null,
    "a Ready tombstone must not poll forever as active preparation",
  );
});

test("Team and Client surfaces state retry and terminal exception without action or sensitive detail", async () => {
  const [teamUi, clientUi, clientData] = await Promise.all([
    readFile(new URL("../app/momo-operating-center.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/momo-client-portal.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/momo-client-data.ts", import.meta.url), "utf8"),
  ]);
  assert.match(teamUi, /AUTOMATIC PREPARATION MONITOR/u);
  assert.match(teamUi, /Team can observe and triage an exception here, but cannot mutate an\s+upload before Ready/u);
  assert.match(teamUi, /Client sees that Veroxa needs attention and is not asked to\s+re-upload/u);
  assert.doesNotMatch(
    teamUi.match(/function TeamUploadReadyCoordinatorMonitor[\s\S]*?type MomoContentPreparationState/u)?.[0] || "",
    /onClick=|item\.(?:storage_path|storagePath|prompt|caption|lease_token|client_email)/u,
  );
  assert.match(clientUi, /Veroxa is retrying your newest image automatically/u);
  assert.match(clientUi, /Team owns the recorded exception; you do not need to retry or upload another copy/u);
  assert.match(clientUi, /momoClientSnapshotRefreshDelay\(snapshot\)/u);
  assert.match(clientUi, /momoClientReconnectDelay\(snapshotRefreshFailures\)/u);
  assert.match(clientUi, /window\.addEventListener\("focus", refreshVisibleSnapshot\)/u);
  assert.match(clientUi, /document\.addEventListener\("visibilitychange", refreshVisibleSnapshot\)/u);
  assert.match(clientUi, /snapshotLoadSequence\.current/u);
  assert.match(clientUi, /snapshotInFlight\.current/u);
  assert.match(clientUi, /requireFresh: true/u);
  assert.match(clientUi, /Veroxa is reconnecting\./u);
  assert.equal(
    (clientUi.match(/loadMomoClientSnapshot\(restaurantId\)/gu) ?? []).length,
    1,
    "all initial, active, terminal, focus, and post-write reads must serialize through one loader",
  );
  assert.match(clientData, /veroxa_momo_client_upload_ready_status_v1/u);
  assert.doesNotMatch(clientData, /uploadReadyFailureCode|uploadReadyWorkflowId/u);
});
