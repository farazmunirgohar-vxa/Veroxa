import assert from "node:assert/strict";
import test from "node:test";
import { momoCanonicalOwnerTruthCompletion } from "../app/momo-operating-gates.ts";
import { MOMO_OWNER_TRUTH_FIELD_INPUTS } from "../app/momo-owner-truth-contract.ts";
import { buildMomoTeamSummary } from "../app/momo-team-summary.ts";

const emptyMomoWorkspaceData = () => ({
  truth: [], contacts: [], presence: [], confirmations: [],
  readiness: [], readinessGate: null, media: [], mediaRights: [], mediaReviews: [],
  mediaTags: [], mediaAssetTags: [], mediaUsage: [], mediaIntake: [], mediaIdentityLinksV2: [], aiJobs: [],
  contentAiRuns: [], readyPackages: [], readyPackageVariants: [], readyPackageStatuses: [],
  exceptionIncidentsV2: [], exceptionEventsV2: [], veroxaReadyPackagesV2: [], veroxaReadyVariantsV2: [], strategies: [],
  contentItems: [], pendingContentConfirmations: [], variants: [], approvals: [], calendar: [], connections: [],
  publishQueue: [], localChecks: [], reviews: [], visibility: [], work: [],
  activity: [], reports: [], monitors: [], alerts: [], recovery: [],
  contentInputs: [], activationDecisions: [], uploadReadyTeamMonitor: [],
  teamPlatformWorkflowGate: null,
});

const canonicalOwnerTruth = () => MOMO_OWNER_TRUTH_FIELD_INPUTS.map(
  ([fieldKey, section], index) => ({
    id: `truth-${index + 1}`,
    field_key: fieldKey,
    section,
    value_json: { text: `Confirmed value ${index + 1}` },
    status: "owner_confirmed",
    source: "client",
    is_current: true,
    owner_confirmed_by: "owner-1",
    owner_confirmed_at: "2026-08-26T12:00:00.000Z",
    created_at: "2026-08-26T12:00:00.000Z",
    updated_at: "2026-08-26T12:00:00.000Z",
  }),
);

test("the Team home stays truthful when Momo has no recorded work", () => {
  const summary = buildMomoTeamSummary(emptyMomoWorkspaceData());

  assert.deepEqual(summary.attention, []);
  assert.equal(summary.stages.find((stage) => stage.key === "restaurant")?.status, "Not started");
  assert.equal(summary.stages.find((stage) => stage.key === "media")?.status, "Waiting on Momo");
  assert.equal(
    summary.stages.find((stage) => stage.key === "readiness")?.status,
    "Deferred",
  );
  assert.equal(summary.nextAction?.destination, "team-intelligence");
});

test("restaurant setup requires the exact current canonical 18-field set", () => {
  const one = emptyMomoWorkspaceData();
  one.truth = canonicalOwnerTruth().slice(0, 1);
  assert.equal(momoCanonicalOwnerTruthCompletion(one).complete, false);
  assert.equal(
    buildMomoTeamSummary(one).stages.find((stage) => stage.key === "restaurant")?.detail,
    "1 of 18 displayed details; durable real-owner completion not recorded",
  );

  const seventeen = emptyMomoWorkspaceData();
  seventeen.truth = canonicalOwnerTruth().slice(0, 17);
  assert.equal(momoCanonicalOwnerTruthCompletion(seventeen).complete, false);

  const exact = emptyMomoWorkspaceData();
  exact.truth = canonicalOwnerTruth();
  assert.equal(momoCanonicalOwnerTruthCompletion(exact).complete, true);
  assert.notEqual(
    buildMomoTeamSummary(exact).stages.find((stage) => stage.key === "restaurant")?.status,
    "Complete",
    "18 transient display rows are not the permanent authority marker",
  );
  exact.teamPlatformWorkflowGate = {
    profile_lock_recorded: true,
    canonical_ready_proof_recorded: false,
    connected_platform_workflow_available: false,
  };
  assert.equal(
    buildMomoTeamSummary(exact).stages.find((stage) => stage.key === "restaurant")?.status,
    "Complete",
  );

  exact.truth.push({
    ...exact.truth[0],
    id: "truth-history",
    is_current: false,
    value_json: { text: "Superseded value" },
  });
  assert.equal(momoCanonicalOwnerTruthCompletion(exact).complete, true);
  assert.equal(
    buildMomoTeamSummary(exact).stages.find((stage) => stage.key === "restaurant")?.detail,
    "Durable real-owner profile completion recorded",
  );

  exact.truth[0] = {
    ...exact.truth[0],
    status: "unverified",
    owner_confirmed_by: null,
    owner_confirmed_at: null,
  };
  assert.equal(
    buildMomoTeamSummary(exact).stages.find((stage) => stage.key === "restaurant")?.status,
    "Complete",
    "a later display revision cannot erase the durable authority marker",
  );

  const duplicateMissing = emptyMomoWorkspaceData();
  duplicateMissing.truth = [
    ...canonicalOwnerTruth().slice(0, 17),
    { ...canonicalOwnerTruth()[0], id: "truth-duplicate" },
  ];
  assert.equal(momoCanonicalOwnerTruthCompletion(duplicateMissing).complete, false);

  const unknownExtra = emptyMomoWorkspaceData();
  unknownExtra.truth = [
    ...canonicalOwnerTruth(),
    {
      ...canonicalOwnerTruth()[0],
      id: "truth-unknown",
      field_key: "unknown.extra",
    },
  ];
  assert.equal(momoCanonicalOwnerTruthCompletion(unknownExtra).complete, false);
});

test("urgent failures outrank decisions and blocked work while routine media stays out of attention", () => {
  const data = emptyMomoWorkspaceData();
  data.alerts.push({ id: "alert-1", status: "open", opened_at: "2026-08-26T12:03:00.000Z" });
  data.confirmations.push({ id: "confirmation-1", status: "pending", created_at: "2026-08-26T12:01:00.000Z" });
  data.work.push({ id: "work-1", status: "blocked", blocked_reason: "Owner access required", updated_at: "2026-08-26T12:02:00.000Z" });
  data.media.push({ id: "media-1", status: "uploaded" });

  const summary = buildMomoTeamSummary(data);

  assert.deepEqual(summary.attention.map((item) => item.key), [
    "recovery",
    "blocked-work",
    "restaurant-decisions",
  ]);
  assert.equal(summary.nextAction?.destination, "team-work");
  assert.equal(summary.attention[0].tone, "urgent");
});

test("raw provider and routine media rows cannot overstate readiness or create an exception", () => {
  const data = emptyMomoWorkspaceData();
  data.media.push({ id: "media-1", status: "ready_to_use" });
  data.connections.push({
    id: "connection-1",
    provider: "instagram",
    status: "connected",
    capabilities: ["instagram_publish"],
    owner_authorized_by: null,
    owner_authorized_at: null,
    last_verified_at: null,
  });
  data.readinessGate = {
    overall_status: "passed",
    required_count: 1,
    verified_count: 1,
    blocker_count: 0,
    can_activate: true,
  };

  const summary = buildMomoTeamSummary(data);

  assert.equal(summary.stages.find((stage) => stage.key === "media")?.status, "In progress");
  assert.equal(summary.attention.some((item) => item.destination === "team-media"), false);
  assert.equal(summary.stages.find((stage) => stage.key === "presence")?.status, "Deferred");
  assert.match(summary.stages.find((stage) => stage.key === "presence")?.detail || "", /durable profile marker.*Ready proof/);
  assert.equal(
    summary.stages.find((stage) => stage.key === "readiness")?.status,
    "Deferred",
    "a stale legacy pass cannot bypass the authoritative profile-plus-Ready gate",
  );
});

test("a deferred connected-platform stage never becomes Team's next action", () => {
  const data = emptyMomoWorkspaceData();
  data.truth = canonicalOwnerTruth();
  data.teamPlatformWorkflowGate = {
    profile_lock_recorded: true,
    canonical_ready_proof_recorded: false,
    connected_platform_workflow_available: false,
  };
  data.media.push({
    id: "media-ready",
    status: "ready_to_use",
    content_sha256: "a".repeat(64),
  });
  data.veroxaReadyPackagesV2.push({
    id: "ready-local-only",
    canonical_asset_id: "media-ready",
    status: "veroxa_ready",
    external_write_allowed: false,
  });

  const summary = buildMomoTeamSummary(data);
  assert.equal(
    summary.stages.find((stage) => stage.key === "presence")?.status,
    "Deferred",
  );
  assert.notEqual(summary.nextAction?.destination, "team-presence");
  assert.equal(summary.nextAction?.destination, "team-reports");
});

test("automatic retry stays read-only while only a terminal coordinator failure reaches Team attention", () => {
  const data = emptyMomoWorkspaceData();
  data.media.push(
    { id: "76100000-0000-4000-8000-000000000001", status: "uploaded" },
    { id: "76100000-0000-4000-8000-000000000002", status: "uploaded" },
  );
  data.uploadReadyTeamMonitor.push(
    {
      workflow_id: "76200000-0000-4000-8000-000000000001",
      asset_id: "76100000-0000-4000-8000-000000000001",
      workflow_stage: "assessment",
      workflow_state: "dead_letter",
      stage_attempt_count: 10,
      max_stage_attempts: 10,
      total_claim_count: 10,
      due_at: null,
      dead_lettered_at: "2026-08-26T22:05:00.000Z",
      failure_code: "automatic_preparation_terminal_failure",
      exception_incident_id: null,
    },
    {
      workflow_id: "76200000-0000-4000-8000-000000000002",
      asset_id: "76100000-0000-4000-8000-000000000002",
      workflow_stage: "association",
      workflow_state: "retry_wait",
      stage_attempt_count: 2,
      max_stage_attempts: 10,
      total_claim_count: 3,
      due_at: "2026-08-26T22:10:00.000Z",
      dead_lettered_at: null,
      failure_code: "automatic_preparation_retryable_failure",
      exception_incident_id: null,
    },
  );

  const summary = buildMomoTeamSummary(data);
  assert.deepEqual(summary.attention.map((item) => item.key), [
    "momo-upload-ready-76200000-0000-4000-8000-000000000001",
  ]);
  assert.equal(summary.attention[0].tone, "urgent");
  assert.equal(summary.attention.every((item) => item.destination === "team-media"), true);
  assert.equal(summary.stages.find((stage) => stage.key === "media")?.status, "Needs attention");
  assert.match(summary.stages.find((stage) => stage.key === "media")?.detail || "", /Client status stays truthful/u);
});

test("an automatic retry never becomes a Team task or outranks an urgent alert", () => {
  const data = emptyMomoWorkspaceData();
  data.media.push({ id: "76100000-0000-4000-8000-000000000002", status: "uploaded" });
  data.alerts.push({ id: "alert-1", status: "open" });
  data.uploadReadyTeamMonitor.push({
    workflow_id: "76200000-0000-4000-8000-000000000002",
    asset_id: "76100000-0000-4000-8000-000000000002",
    workflow_stage: "association",
    workflow_state: "retry_wait",
    stage_attempt_count: 2,
    max_stage_attempts: 10,
    total_claim_count: 3,
    due_at: "2026-08-26T22:10:00.000Z",
    dead_lettered_at: null,
    failure_code: "automatic_preparation_retryable_failure",
    exception_incident_id: null,
  });

  const summary = buildMomoTeamSummary(data);
  assert.deepEqual(summary.attention.map((item) => item.key), ["recovery"]);
  assert.equal(summary.nextAction?.key, "recovery");
  assert.equal(summary.stages.find((stage) => stage.key === "media")?.status, "In progress");
  assert.match(
    summary.stages.find((stage) => stage.key === "media")?.detail || "",
    /Veroxa will retry without Team action/u,
  );
});

test("severity and recency sorting preserves urgent items before top-five truncation", () => {
  const data = emptyMomoWorkspaceData();
  for (let index = 0; index < 6; index += 1) {
    data.exceptionIncidentsV2.push({
      id: `standard-${index}`,
      canonical_asset_id: `media-${index}`,
      stage: "media_intake",
      status: "open",
      blockers: ["media_intake_needs_review"],
      occurrence_count: 1,
      last_seen_at: `2026-08-26T12:0${index}:00.000Z`,
    });
  }
  data.exceptionIncidentsV2.push({
    id: "provider-urgent",
    canonical_asset_id: "media-provider",
    stage: "provider_review",
    status: "open",
    blockers: ["upload_ready_image_provider_result_unreconciled"],
    occurrence_count: 1,
    last_seen_at: "2026-08-26T12:20:00.000Z",
  });
  data.alerts.push({
    id: "alert-urgent",
    status: "open",
    opened_at: "2026-08-26T12:21:00.000Z",
  });

  const summary = buildMomoTeamSummary(data);
  assert.equal(summary.attention.length, 5);
  assert.deepEqual(summary.attention.slice(0, 2).map((item) => item.key), [
    "recovery",
    "momo-exception-provider-urgent",
  ]);
  assert.equal(summary.nextAction?.key, "recovery");
  assert.equal(
    summary.attention.filter((item) => item.tone === "standard").length,
    3,
  );
});

test("an exact provider-review incident link deduplicates beyond 200 identity rows", () => {
  const data = emptyMomoWorkspaceData();
  data.media.push({ id: "76100000-0000-4000-8000-000000000001", status: "uploaded" });
  data.mediaIdentityLinksV2.push(...Array.from({ length: 205 }, (_, index) => ({
    asset_id: `irrelevant-asset-${index}`,
    canonical_asset_id: `irrelevant-canonical-${index}`,
    identity_id: `irrelevant-identity-${index}`,
  })));
  data.uploadReadyTeamMonitor.push({
    workflow_id: "76200000-0000-4000-8000-000000000001",
    asset_id: "76100000-0000-4000-8000-000000000001",
    workflow_stage: "image",
    workflow_state: "dead_letter",
    stage_attempt_count: 1,
    max_stage_attempts: 10,
    total_claim_count: 4,
    due_at: null,
    dead_lettered_at: "2026-08-26T22:05:00.000Z",
    failure_code: "automatic_preparation_terminal_failure",
    exception_incident_id: "provider-review-1",
  }, {
    workflow_id: "76200000-0000-4000-8000-000000000002",
    asset_id: "76100000-0000-4000-8000-000000000002",
    workflow_stage: "image",
    workflow_state: "dead_letter",
    stage_attempt_count: 1,
    max_stage_attempts: 10,
    total_claim_count: 4,
    due_at: null,
    dead_lettered_at: "2026-08-26T22:06:00.000Z",
    failure_code: "automatic_preparation_terminal_failure",
    exception_incident_id: "provider-review-1",
  });
  data.exceptionIncidentsV2.push({
    id: "provider-review-1",
    canonical_asset_id: "76100000-0000-4000-8000-000000000099",
    stage: "provider_review",
    status: "open",
    blockers: ["upload_ready_image_provider_result_unreconciled"],
    occurrence_count: 1,
    last_seen_at: "2026-08-26T22:05:00.000Z",
  });

  const summary = buildMomoTeamSummary(data);
  assert.deepEqual(summary.attention.map((item) => item.key), [
    "momo-exception-provider-review-1",
  ]);
  assert.equal(summary.attention[0].title, "Provider result needs review");
  assert.equal(summary.attention[0].tone, "urgent");
  assert.equal(summary.stages.find((stage) => stage.key === "media")?.status, "Needs attention");
  assert.match(
    summary.stages.find((stage) => stage.key === "media")?.detail || "",
    /^1 consolidated media exception/u,
  );
});

test("a missing or resolved provider-review incident keeps generic terminal truth", () => {
  const data = emptyMomoWorkspaceData();
  data.media.push({ id: "76100000-0000-4000-8000-000000000001", status: "uploaded" });
  data.uploadReadyTeamMonitor.push({
    workflow_id: "76200000-0000-4000-8000-000000000001",
    asset_id: "76100000-0000-4000-8000-000000000001",
    workflow_stage: "image",
    workflow_state: "dead_letter",
    stage_attempt_count: 1,
    max_stage_attempts: 10,
    total_claim_count: 4,
    due_at: null,
    dead_lettered_at: "2026-08-26T22:05:00.000Z",
    failure_code: "automatic_preparation_terminal_failure",
    exception_incident_id: "provider-review-resolved",
  });
  data.exceptionIncidentsV2.push({
    id: "provider-review-resolved",
    canonical_asset_id: "76100000-0000-4000-8000-000000000001",
    stage: "provider_review",
    status: "resolved",
    blockers: [],
    occurrence_count: 1,
    last_seen_at: "2026-08-26T22:05:00.000Z",
  });

  const summary = buildMomoTeamSummary(data);
  assert.deepEqual(summary.attention.map((item) => item.key), [
    "momo-upload-ready-76200000-0000-4000-8000-000000000001",
  ]);
  assert.equal(
    summary.stages.find((stage) => stage.key === "media")?.status,
    "Needs attention",
  );

  const missing = emptyMomoWorkspaceData();
  missing.media.push(...data.media);
  missing.uploadReadyTeamMonitor.push({
    ...data.uploadReadyTeamMonitor[0],
    workflow_id: "76200000-0000-4000-8000-000000000002",
    exception_incident_id: "76500000-0000-4000-8000-000000000099",
  });
  const missingSummary = buildMomoTeamSummary(missing);
  assert.deepEqual(missingSummary.attention.map((item) => item.key), [
    "momo-upload-ready-76200000-0000-4000-8000-000000000002",
  ]);
  assert.equal(
    missingSummary.stages.find((stage) => stage.key === "media")?.status,
    "Needs attention",
    "a non-null incident UUID absent from the open incident readback must fail closed to generic terminal truth",
  );
});

test("only unresolved consolidated v2 incidents create media or content attention", () => {
  const data = emptyMomoWorkspaceData();
  data.media.push({ id: "media-1", status: "uploaded", content_sha256: null });
  data.approvals.push({ id: "legacy-approval", subject_type: "content_item", status: "pending" });
  data.contentAiRuns.push({ id: "legacy-run", decision_mode: "team_review_v1", status: "pending_review" });
  data.exceptionIncidentsV2.push({
    id: "incident-1",
    canonical_asset_id: "media-1",
    stage: "content_validation",
    status: "open",
    blockers: ["claim_validation_failed"],
    occurrence_count: 4,
  });

  const summary = buildMomoTeamSummary(data);

  assert.deepEqual(summary.attention.map((item) => item.key), ["momo-exception-incident-1"]);
  assert.equal(summary.attention[0].title, "Content package failed verification");
  assert.match(summary.attention[0].detail, /4 matching occurrences consolidated/u);
  assert.equal(summary.attention.some((item) => item.key === "content-decisions"), false);
  assert.equal(summary.stages.find((stage) => stage.key === "content")?.status, "Needs attention");
});

test("an ambiguous provider result is an urgent read-only media exception", () => {
  const data = emptyMomoWorkspaceData();
  data.media.push({ id: "media-1", status: "uploaded" });
  data.exceptionIncidentsV2.push({
    id: "provider-review-1",
    canonical_asset_id: "media-1",
    stage: "provider_review",
    status: "open",
    blockers: ["upload_ready_image_provider_result_unreconciled"],
    occurrence_count: 1,
  });

  const summary = buildMomoTeamSummary(data);
  assert.equal(summary.attention[0].title, "Provider result needs review");
  assert.equal(summary.attention[0].destination, "team-media");
  assert.equal(summary.attention[0].tone, "urgent");
  assert.equal(summary.stages.find((stage) => stage.key === "media")?.status, "Needs attention");
});

test("v2 completion is Veroxa Ready without treating legacy scheduled rows as current", () => {
  const data = emptyMomoWorkspaceData();
  data.media.push({ id: "media-1", status: "uploaded", content_sha256: "a".repeat(64) });
  data.contentItems.push({ id: "legacy-content", status: "scheduled" });
  data.veroxaReadyPackagesV2.push({ id: "ready-v2", canonical_asset_id: "media-1", status: "veroxa_ready", external_write_allowed: false });

  const summary = buildMomoTeamSummary(data);

  assert.equal(summary.stages.find((stage) => stage.key === "media")?.status, "Complete");
  assert.equal(summary.stages.find((stage) => stage.key === "content")?.status, "Complete");
  assert.match(summary.stages.find((stage) => stage.key === "content")?.detail || "", /unscheduled package.*posting is off/u);
  assert.deepEqual(summary.attention, []);
});

test("exact duplicate uploads count as one identity and only its latest run can be Ready", () => {
  const data = emptyMomoWorkspaceData();
  data.media.push(
    { id: "media-1", status: "uploaded", content_sha256: "a".repeat(64) },
    { id: "media-2", status: "uploaded", content_sha256: "a".repeat(64) },
  );
  data.mediaIdentityLinksV2.push(
    { asset_id: "media-1", identity_id: "identity-1" },
    { asset_id: "media-2", identity_id: "identity-1" },
  );
  data.contentAiRuns.push({
    id: "run-current",
    decision_mode: "automation_policy_v2",
    automation_identity_id: "identity-1",
    status: "pending_review",
  });
  data.veroxaReadyPackagesV2.push({
    id: "ready-current",
    identity_id: "identity-1",
    content_ai_run_id: "run-current",
    canonical_asset_id: "media-1",
    status: "veroxa_ready",
    external_write_allowed: false,
  });

  const ready = buildMomoTeamSummary(data);
  assert.equal(ready.stages.find((stage) => stage.key === "media")?.status, "Complete");
  assert.match(ready.stages.find((stage) => stage.key === "media")?.detail || "", /^1 canonical media package/u);
  assert.match(ready.stages.find((stage) => stage.key === "content")?.detail || "", /^1 unscheduled package/u);

  data.contentAiRuns.unshift({
    id: "run-newer",
    decision_mode: "automation_policy_v2",
    automation_identity_id: "identity-1",
    status: "provider_running",
  });
  const superseded = buildMomoTeamSummary(data);
  assert.equal(superseded.stages.find((stage) => stage.key === "content")?.status, "In progress");
  assert.match(superseded.stages.find((stage) => stage.key === "content")?.detail || "", /1 automatic preparation is in progress/u);
});

test("the action-first summary exposes no backend event names", () => {
  const data = emptyMomoWorkspaceData();
  data.activity.push({
    id: "event-1",
    event_type: "veroxa_media_ai_candidate_readback_completed_v2",
    occurred_at: "2026-07-31T12:00:00.000Z",
  });

  const summary = buildMomoTeamSummary(data);

  assert.deepEqual(summary.recentUpdates, [{
    id: "event-1",
    title: "Media updated",
    occurredAt: "2026-07-31T12:00:00.000Z",
  }]);
});
