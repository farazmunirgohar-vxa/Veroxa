import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  createMomoUploadReadyHandler,
  momoUploadReadyBoundImageAction,
  MomoUploadReadyStageError,
  momoUploadReadyWakeCanonicalBody,
  momoUploadReadyWakeContext,
} from "../app/api/internal/momo/upload-ready/core.ts";

const WORKFLOW_ID = "11111111-1111-4111-8111-111111111111";
const RESTAURANT_ID = "22222222-2222-4222-8222-222222222222";
const ASSET_ID = "33333333-3333-4333-8333-333333333333";
const PROCESSING_ASSET_ID = "44444444-4444-4444-8444-444444444444";
const RIGHTS_ID = "55555555-5555-4555-8555-555555555555";
const INSTRUCTION_ID = "66666666-6666-4666-8666-666666666666";
const INTAKE_ID = "77777777-7777-4777-8777-777777777777";
const ACTOR_ID = "88888888-8888-4888-8888-888888888888";
const OBJECT_ID = "99999999-9999-4999-8999-999999999999";
const ASSESSMENT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ASSOCIATION_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const RUN_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CANDIDATE_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const READY_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const WAKE_SECRET = "ab".repeat(32);
const SOURCE_SHA = "1".repeat(64);
const ASSESSMENT_HASH = "2".repeat(64);
const ASSESSMENT_IDEMPOTENCY = "3".repeat(64);
const CONTENT_HASH = "4".repeat(64);
const IMAGE_HASH = "5".repeat(64);
const IMAGE_IDEMPOTENCY = "6".repeat(64);
const STORAGE_PATH =
  `restaurants/${RESTAURANT_ID}/uploads/2026/08/ffffffff-ffff-4fff-8fff-ffffffffffff.jpg`;

const STATUS_BRIDGE_MIGRATION =
  "20260826214500_momo_upload_ready_status_bridges_v1.sql";
const STATUS_BRIDGE_VERSION = "20260826214500";

const [routeSource, coreSource, migrationSource, rootMigrationSource, edgeSource,
  rootEdgeSource, operatingGuardSource, releaseManifestCoreSource,
  supabaseWorkflowSource, pgTapSource, rootPgTapSource,
  productionRunbookSource] = await Promise.all([
  readFile(new URL(
    "../app/api/internal/momo/upload-ready/route.ts",
    import.meta.url,
  ), "utf8"),
  readFile(new URL(
    "../app/api/internal/momo/upload-ready/core.ts",
    import.meta.url,
  ), "utf8"),
  readFile(new URL(
    "../supabase/migrations/20260826210000_momo_durable_upload_ready_coordinator_v1.sql",
    import.meta.url,
  ), "utf8"),
  readFile(new URL(
    "../../../supabase/migrations/20260826210000_momo_durable_upload_ready_coordinator_v1.sql",
    import.meta.url,
  ), "utf8"),
  readFile(new URL(
    "../supabase/functions/momo-content-ai-lifecycle/index.ts",
    import.meta.url,
  ), "utf8"),
  readFile(new URL(
    "../../../supabase/functions/momo-content-ai-lifecycle/index.ts",
    import.meta.url,
  ), "utf8"),
  readFile(new URL(
    "../../../scripts/src/check-sites-momo-operating-contract.ts",
    import.meta.url,
  ), "utf8"),
  readFile(new URL(
    "../../../scripts/src/release-manifest-core.ts",
    import.meta.url,
  ), "utf8"),
  readFile(new URL(
    "../../../.github/workflows/supabase-verify.yml",
    import.meta.url,
  ), "utf8"),
  readFile(new URL(
    "../supabase/tests/momo_durable_upload_ready_coordinator_v1.sql",
    import.meta.url,
  ), "utf8"),
  readFile(new URL(
    "../../../supabase/tests/momo_durable_upload_ready_coordinator_v1.sql",
    import.meta.url,
  ), "utf8"),
  readFile(new URL(
    "../../veroxa/docs/MOMO_UPLOAD_TO_READY_PRODUCTION_RUNBOOK.md",
    import.meta.url,
  ), "utf8"),
]);

function signedWake(nonce, overrides = {}) {
  const timestamp = overrides.timestamp ?? Date.now().toString();
  const signature = overrides.signature ?? createHmac(
    "sha256",
    Buffer.from(WAKE_SECRET, "hex"),
  ).update(
    `${momoUploadReadyWakeContext}\n${timestamp}\n${nonce}\n${momoUploadReadyWakeCanonicalBody}`,
  ).digest("hex");
  return new Request(
    overrides.url ?? "https://veroxasystems.com/api/internal/momo/upload-ready",
    {
      method: overrides.method ?? "POST",
      headers: {
        "content-type": "application/json",
        "x-veroxa-upload-ready-timestamp-ms": timestamp,
        "x-veroxa-upload-ready-nonce": nonce,
        "x-veroxa-upload-ready-signature": signature,
      },
      body: overrides.method === "GET"
        ? undefined
        : overrides.body ?? momoUploadReadyWakeCanonicalBody,
    },
  );
}

function transition(stage, state = "pending", overrides = {}) {
  return [{
    workflow_id: WORKFLOW_ID,
    workflow_state: state,
    workflow_stage: stage,
    assessment_id: stage === "assessment" ? null : ASSESSMENT_ID,
    association_id: ["assessment", "association"].includes(stage)
      ? null
      : ASSOCIATION_ID,
    content_ai_run_id: ["assessment", "association"].includes(stage)
      ? null
      : RUN_ID,
    processing_asset_id: ["assessment", "association"].includes(stage)
      ? null
      : PROCESSING_ASSET_ID,
    content_ai_request_hash: ["assessment", "association"].includes(stage)
      ? null
      : CONTENT_HASH,
    image_candidate_id: stage === "ready" ? CANDIDATE_ID : null,
    ready_package_id: state === "completed" ? READY_ID : null,
    next_attempt_at: state === "retry_wait"
      ? "2026-08-26T22:00:00.000Z"
      : null,
    external_write_allowed: false,
    ...overrides,
  }];
}

function claim(stage, leaseToken, overrides = {}) {
  return [{
    workflow_id: WORKFLOW_ID,
    workflow_state: "leased",
    workflow_stage: stage,
    restaurant_id: RESTAURANT_ID,
    asset_id: ASSET_ID,
    processing_asset_id: stage === "assessment" || stage === "association"
      ? null
      : PROCESSING_ASSET_ID,
    rights_id: RIGHTS_ID,
    instruction_id: INSTRUCTION_ID,
    intake_id: INTAKE_ID,
    actor_id: ACTOR_ID,
    source_storage_path: STORAGE_PATH,
    source_storage_object_id: OBJECT_ID,
    source_storage_object_version: "version-1",
    source_mime_type: "image/jpeg",
    source_file_size: 10_240,
    source_width: 1200,
    source_height: 900,
    source_content_sha256: SOURCE_SHA,
    assessment_request_hash: ASSESSMENT_HASH,
    assessment_idempotency_hash: ASSESSMENT_IDEMPOTENCY,
    assessment_id: stage === "assessment" ? null : ASSESSMENT_ID,
    association_id: stage === "assessment" || stage === "association"
      ? null
      : ASSOCIATION_ID,
    content_ai_run_id: stage === "assessment" || stage === "association"
      ? null
      : RUN_ID,
    content_ai_request_hash: stage === "assessment" || stage === "association"
      ? null
      : CONTENT_HASH,
    image_candidate_id: null,
    image_request_hash: stage === "image" && overrides.image_candidate_id
      ? IMAGE_HASH
      : null,
    image_idempotency_hash: stage === "image" && overrides.image_candidate_id
      ? IMAGE_IDEMPOTENCY
      : null,
    ready_package_id: null,
    lease_token: leaseToken,
    stage_attempt_count: 1,
    external_write_allowed: false,
    ...overrides,
  }];
}

function harness() {
  let stage = "assessment";
  let finished = false;
  let imageReserved = false;
  let contentReady = false;
  let leaseIndex = 0;
  const calls = {
    claim: 0,
    assessmentProvider: 0,
    association: 0,
    contentRun: 0,
    imageProvider: 0,
    readyPackage: 0,
    fail: [],
  };
  const leaseTokens = [
    "10000000-0000-4000-8000-000000000001",
    "10000000-0000-4000-8000-000000000002",
    "10000000-0000-4000-8000-000000000003",
    "10000000-0000-4000-8000-000000000004",
    "10000000-0000-4000-8000-000000000005",
  ];
  const handler = createMomoUploadReadyHandler({
    configured: true,
    wakeHmacSecret: WAKE_SECRET,
    randomUUID() {
      return leaseTokens[leaseIndex++];
    },
    async claim(input) {
      calls.claim += 1;
      return finished ? [] : claim(stage, input.leaseToken, {
        stage_attempt_count: stage === "image" && imageReserved ? 2 : 1,
        image_candidate_id: imageReserved ? CANDIDATE_ID : null,
      });
    },
    async runAssessment() {
      calls.assessmentProvider += 1;
      stage = "association";
      return transition("association");
    },
    async runAssociation() {
      calls.association += 1;
      calls.contentRun += 1;
      stage = "image";
      return transition("image", "pending", {
        assessment_id: ASSESSMENT_ID,
        association_id: ASSOCIATION_ID,
        content_ai_run_id: RUN_ID,
      });
    },
    async runImage() {
      if (!imageReserved) {
        imageReserved = true;
        calls.imageProvider += 1;
      }
      if (!contentReady) {
        contentReady = true;
        return transition("image", "retry_wait", {
          assessment_id: ASSESSMENT_ID,
          association_id: ASSOCIATION_ID,
          content_ai_run_id: RUN_ID,
          image_candidate_id: CANDIDATE_ID,
        });
      }
      calls.readyPackage += 1;
      finished = true;
      stage = "ready";
      return transition("ready", "completed");
    },
    async runReady() {
      throw new Error("terminal stage must never be claimed");
    },
    async fail(input) {
      calls.fail.push(input);
      return transition(input.stage, input.retryable ? "retry_wait" : "dead_letter");
    },
  });
  return { calls, handler };
}

test("continues from upload to Ready across independent signed wakes without a browser", async () => {
  const { calls, handler } = harness();
  const nonces = [
    "20000000-0000-4000-8000-000000000001",
    "20000000-0000-4000-8000-000000000002",
    "20000000-0000-4000-8000-000000000003",
    "20000000-0000-4000-8000-000000000004",
    "20000000-0000-4000-8000-000000000005",
  ];
  const responses = [];
  for (const nonce of nonces) responses.push(await handler(signedWake(nonce)));
  assert.deepEqual(responses.map((response) => response.status), [202, 202, 202, 200, 200]);
  assert.deepEqual(await responses[0].json(), {
    workflowId: WORKFLOW_ID,
    status: "pending",
    stage: "association",
    readyPackageId: null,
    nextAttemptAt: null,
    externalWriteAllowed: false,
  });
  assert.equal((await responses[2].json()).status, "retry_wait");
  assert.deepEqual(await responses[3].json(), {
    workflowId: WORKFLOW_ID,
    status: "completed",
    stage: "ready",
    readyPackageId: READY_ID,
    nextAttemptAt: null,
    externalWriteAllowed: false,
  });
  assert.deepEqual(await responses[4].json(), {
    status: "idle",
    externalWriteAllowed: false,
  });
  assert.equal(calls.assessmentProvider, 1);
  assert.equal(calls.association, 1);
  assert.equal(calls.contentRun, 1, "one content package reservation");
  assert.equal(calls.imageProvider, 1, "polling must not duplicate image spend");
  assert.equal(calls.readyPackage, 1, "one immutable Ready package");
  assert.equal(calls.fail.length, 0);
});

test("rejects wrong path, method, or HMAC before claiming work", async () => {
  const { calls, handler } = harness();
  const badPath = await handler(signedWake(
    "30000000-0000-4000-8000-000000000001",
    { url: "https://veroxasystems.com/api/internal/momo/content-ai/dispatch" },
  ));
  const badMethod = await handler(signedWake(
    "30000000-0000-4000-8000-000000000002",
    { method: "GET" },
  ));
  const badSignature = await handler(signedWake(
    "30000000-0000-4000-8000-000000000003",
    { signature: "cd".repeat(32) },
  ));
  assert.equal(badPath.status, 400);
  assert.equal(badMethod.status, 405);
  assert.equal(badSignature.status, 403);
  assert.equal(calls.claim, 0);
});

test("a replayed signed wake fails closed before any stage can run", async () => {
  const leaseTokens = [
    "31000000-0000-4000-8000-000000000001",
    "31000000-0000-4000-8000-000000000002",
  ];
  const nonce = "32000000-0000-4000-8000-000000000001";
  const accepted = new Set();
  let stages = 0;
  const handler = createMomoUploadReadyHandler({
    configured: true,
    wakeHmacSecret: WAKE_SECRET,
    randomUUID: () => leaseTokens.shift(),
    async claim(input) {
      if (accepted.has(input.wakeNonce)) throw new Error("wake_replayed");
      accepted.add(input.wakeNonce);
      return [];
    },
    async runAssessment() { stages += 1; return null; },
    async runAssociation() { stages += 1; return null; },
    async runImage() { stages += 1; return null; },
    async runReady() { stages += 1; return null; },
    async fail() { return null; },
  });
  assert.equal((await handler(signedWake(nonce))).status, 200);
  assert.equal((await handler(signedWake(nonce))).status, 503);
  assert.equal(stages, 0);
});

test("rejects malformed or out-of-bounds claim evidence before a stage runs", async () => {
  const leaseToken = "33000000-0000-4000-8000-000000000001";
  let stages = 0;
  const handler = createMomoUploadReadyHandler({
    configured: true,
    wakeHmacSecret: WAKE_SECRET,
    randomUUID: () => leaseToken,
    claim: async () => claim("assessment", leaseToken, {
      source_width: 2_147_483_648,
    }),
    async runAssessment() { stages += 1; return null; },
    async runAssociation() { stages += 1; return null; },
    async runImage() { stages += 1; return null; },
    async runReady() { stages += 1; return null; },
    async fail() { return null; },
  });
  const response = await handler(signedWake(
    "33000000-0000-4000-8000-000000000002",
  ));
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: "upload_ready_claim_invalid",
  });
  assert.equal(stages, 0);
});

test("records bounded retryable stage failures and keeps external writes false", async () => {
  const leaseToken = "40000000-0000-4000-8000-000000000001";
  const calls = { fail: [] };
  const handler = createMomoUploadReadyHandler({
    configured: true,
    wakeHmacSecret: WAKE_SECRET,
    randomUUID: () => leaseToken,
    claim: async () => claim("assessment", leaseToken),
    async runAssessment() {
      throw new MomoUploadReadyStageError(
        "private_media_assessment_unavailable",
        true,
      );
    },
    runAssociation: async () => assert.fail("wrong stage"),
    runImage: async () => assert.fail("wrong stage"),
    runReady: async () => assert.fail("wrong stage"),
    async fail(input) {
      calls.fail.push(input);
      return transition("assessment", "retry_wait");
    },
  });
  const response = await handler(signedWake(
    "40000000-0000-4000-8000-000000000002",
  ));
  assert.equal(response.status, 202);
  assert.equal((await response.json()).externalWriteAllowed, false);
  assert.deepEqual(calls.fail, [{
    workflowId: WORKFLOW_ID,
    leaseToken,
    stage: "assessment",
    errorCode: "private_media_assessment_unavailable",
    retryable: true,
  }]);
});

test("an ambiguous paid provider operation becomes one fail-closed review exception", async () => {
  const leaseToken = "41000000-0000-4000-8000-000000000001";
  const failures = [];
  const handler = createMomoUploadReadyHandler({
    configured: true,
    wakeHmacSecret: WAKE_SECRET,
    randomUUID: () => leaseToken,
    claim: async () => claim("image", leaseToken, {
      assessment_id: ASSESSMENT_ID,
      association_id: ASSOCIATION_ID,
      content_ai_run_id: RUN_ID,
      processing_asset_id: PROCESSING_ASSET_ID,
      content_ai_request_hash: "45".repeat(32),
      image_candidate_id: CANDIDATE_ID,
      image_request_hash: "46".repeat(32),
      image_idempotency_hash: "47".repeat(32),
    }),
    runAssessment: async () => assert.fail("wrong stage"),
    runAssociation: async () => assert.fail("wrong stage"),
    async runImage() {
      throw new MomoUploadReadyStageError(
        "upload_ready_image_provider_result_unreconciled",
        false,
      );
    },
    runReady: async () => assert.fail("wrong stage"),
    async fail(input) {
      failures.push(input);
      return transition("image", "dead_letter", {
        assessment_id: ASSESSMENT_ID,
        association_id: ASSOCIATION_ID,
        content_ai_run_id: RUN_ID,
        image_candidate_id: CANDIDATE_ID,
      });
    },
  });
  const response = await handler(signedWake(
    "41000000-0000-4000-8000-000000000002",
  ));
  assert.equal(response.status, 409);
  assert.equal((await response.json()).externalWriteAllowed, false);
  assert.deepEqual(failures, [{
    workflowId: WORKFLOW_ID,
    leaseToken,
    stage: "image",
    errorCode: "upload_ready_image_provider_result_unreconciled",
    retryable: false,
  }]);
});

test("a bound image resumes provider work only when it never crossed the provider boundary", () => {
  assert.equal(
    momoUploadReadyBoundImageAction("reserved"),
    "resume_provider",
  );
  assert.equal(
    momoUploadReadyBoundImageAction("provider_running"),
    "provider_review",
  );
  for (const status of [
    "pending_review",
    "approved",
    "rejected",
    "failed",
  ]) {
    assert.equal(
      momoUploadReadyBoundImageAction(status),
      "reconcile_database",
      status,
    );
  }
});

test("production adapter uses only service lifecycle RPCs and defers Ready materialization to the coordinator", () => {
  const runImageSource = routeSource.slice(
    routeSource.indexOf("async function runImage"),
    routeSource.indexOf("const handler = createMomoUploadReadyHandler"),
  );
  const replayReconciliation = runImageSource.indexOf(
    "if (claim.imageCandidateId !== null)",
  );
  const mediaHandlerConstruction = runImageSource.indexOf(
    "createMomoMediaAiPostHandler",
  );
  assert.equal(migrationSource, rootMigrationSource);
  assert.equal(edgeSource, rootEdgeSource);
  assert.equal(pgTapSource, rootPgTapSource);
  assert.match(routeSource, /SUPABASE_SECRET_KEY/u);
  assert.match(routeSource, /veroxa_reserve_private_media_assessment_v1/u);
  assert.match(routeSource, /veroxa_associate_and_advance_momo_upload_ready_v1/u);
  assert.match(routeSource, /veroxa_reserve_initial_momo_ready_image_v1/u);
  assert.ok(replayReconciliation >= 0);
  assert.ok(mediaHandlerConstruction > replayReconciliation);
  assert.match(
    runImageSource.slice(replayReconciliation, mediaHandlerConstruction),
    /const reservation = await reserveImage\(null\)[\s\S]*?momoUploadReadyBoundImageAction\(reservation\.status\)[\s\S]*?"provider_review"[\s\S]*?upload_ready_image_provider_result_unreconciled[\s\S]*?"reconcile_database"[\s\S]*?return completeStage\(claim, claim\.imageCandidateId\)/u,
  );
  assert.match(
    routeSource,
    /private_media_assessment_in_progress[\s\S]*?upload_ready_assessment_provider_result_unreconciled[\s\S]*?media_ai_in_progress[\s\S]*?upload_ready_image_provider_result_unreconciled/u,
  );
  assert.match(runImageSource,
    /row\.candidate_id !== claim\.imageCandidateId/iu);
  assert.match(runImageSource,
    /row\.request_hash !== claim\.imageRequestHash/iu);
  assert.match(runImageSource,
    /row\.idempotency_hash !== claim\.imageIdempotencyHash/iu);
  assert.match(routeSource, /coordinatorOwnsReadyFinalization:\s*true/u);
  assert.match(coreSource, /row\.external_write_allowed !== false/u);
  assert.match(coreSource,
    /width > VEROXA_PRIVATE_MEDIA_ASSESSMENT_MAX_DIMENSION/u);
  assert.doesNotMatch(routeSource, /\.includes\(\s*String\(/u);
  assert.match(coreSource, /externalWriteAllowed: false/u);
  assert.doesNotMatch(routeSource, /provider_writes\s*:\s*true/u);
  assert.doesNotMatch(routeSource, /connected.?platform/iu);
  assert.match(migrationSource, /pg_advisory_xact_lock/iu);
  assert.match(migrationSource, /retry_wait/iu);
  assert.match(migrationSource, /dead_letter/iu);
  assert.match(
    migrationSource,
    /settle_momo_upload_ready_provider_ambiguity_v1[\s\S]*?provider_running[\s\S]*?conservative_reservation/iu,
  );
  assert.match(
    migrationSource,
    /momo_upload_ready_provider_reviews_v1[\s\S]*?provider_review_required[\s\S]*?second_provider_call_allowed/iu,
  );
  assert.match(
    migrationSource,
    /momo_upload_ready_provider_review_projection_v1/iu,
  );
  const providerReviewSource = migrationSource.slice(
    migrationSource.indexOf("record_momo_upload_ready_provider_review_v1"),
    migrationSource.indexOf("project_momo_upload_ready_provider_review_v1"),
  );
  assert.doesNotMatch(
    providerReviewSource,
    /storage_path|lease_token|provider_request_id|output_payload/iu,
  );
  assert.match(migrationSource,
    /momo_upload_ready_wake_nonces_v1[\s\S]*?nonce uuid primary key/iu);
  assert.match(migrationSource, /momo_upload_ready_wake_replayed_v1/iu);
  assert.match(edgeSource, /veroxa_finalize_supported_media_and_enqueue_v2/u);
  assert.match(edgeSource,
    /finalized\.workflow_state === "dead_letter"[\s\S]*?automatic_preparation_needs_attention/iu);
  assert.match(edgeSource, /workflowState: finalized\.workflow_state/u);
  assert.match(edgeSource, /workflowStage: finalized\.workflow_stage/u);
  assert.doesNotMatch(edgeSource, /workflowState: "pending"/u);
  assert.doesNotMatch(
    edgeSource.slice(
      edgeSource.indexOf('if (body.operation === "finalize_upload")'),
      edgeSource.indexOf('if (body.operation === "record_intake_attempt")'),
    ),
    /advance_verified_asset/u,
  );
  assert.match(migrationSource, /external_write_allowed boolean not null default false/iu);
  assert.match(operatingGuardSource,
    /"veroxa_begin_supported_media_upload_v2"/u);
  assert.doesNotMatch(operatingGuardSource,
    /'"veroxa_begin_media_upload_v1"'/u);
  assert.match(releaseManifestCoreSource,
    /authenticated Clients use strict v2 or its bounded v1 wrapper/u);
  assert.match(releaseManifestCoreSource,
    /uploadAdapter\.includes\('"veroxa_begin_supported_media_upload_v2"'\)/u);
  assert.match(migrationSource,
    /create or replace function public\.veroxa_begin_media_upload_v1\([\s\S]{0,1800}from public\.veroxa_begin_supported_media_upload_v2\(/u);
  assert.match(migrationSource,
    /create or replace function\s+public\.veroxa_finalize_private_media_assessment_intake_v1\([\s\S]{0,1600}from public\.veroxa_finalize_supported_media_and_enqueue_v2\(/u);
  assert.match(migrationSource,
    /set schema veroxa_private;[\s\S]{0,300}veroxa_begin_media_upload_pre_durable_ready_v1/iu);
  assert.match(pgTapSource,
    /deprecated and v2 Client admission converge; Team has no pre-Ready mutation/u);
  assert.match(pgTapSource,
    /finalization and enqueue are atomic; trigger\/backfill replay cannot duplicate work/u);
  assert.match(pgTapSource,
    /only verified current-offering bytes queue; client Content-Type alone is insufficient/u);
  assert.match(supabaseWorkflowSource,
    /upload_ready_migration="20260826210000_momo_durable_upload_ready_coordinator_v1\.sql"/u);
  assert.match(supabaseWorkflowSource,
    /contact_authority_migration="20260826212017_momo_client_atomic_contact_authority_v1\.sql"/u);
  assert.match(supabaseWorkflowSource,
    /status_bridge_migration="20260826214500_momo_upload_ready_status_bridges_v1\.sql"/u);
  assert.match(supabaseWorkflowSource,
    /candidate_migration_count \+ 8/u);
});

test("Supabase frozen status-bridge child receives both set-u variables", () => {
  const probeMatch = supabaseWorkflowSource.match(
    /cat > "\$status_bridge_env_probe" <<'STATUS_BRIDGE_ENV_PROBE'\n([\s\S]*?)\n\s+STATUS_BRIDGE_ENV_PROBE/u,
  );
  assert.ok(probeMatch, "the hosted workflow must execute its child-env probe");
  const probe = probeMatch[1].replace(/^\s{10}/gmu, "");
  const environment = {
    ...process.env,
    status_bridge_migration: STATUS_BRIDGE_MIGRATION,
    status_bridge_version: STATUS_BRIDGE_VERSION,
  };
  const success = spawnSync("bash", ["-c", probe], {
    encoding: "utf8",
    env: environment,
  });
  assert.equal(success.status, 0, success.stderr);
  const missingEnvironment = { ...environment };
  delete missingEnvironment.status_bridge_migration;
  delete missingEnvironment.status_bridge_version;
  const missing = spawnSync("bash", ["-c", probe], {
    encoding: "utf8",
    env: missingEnvironment,
  });
  assert.notEqual(missing.status, 0, "set -u must reject a missing child variable");
  assert.match(
    supabaseWorkflowSource,
    /status_bridge_migration="\$status_bridge_migration" \\\n+\s*status_bridge_version="\$status_bridge_version" \\\n+\s*forward_hold_dir="\$forward_hold_dir" \\\n+\s*bash "\$frozen_script"/u,
  );
});

test("production runbook binds endpoint, HMAC, flags, idle wake, models, and external locks", () => {
  for (const marker of [
    "momo_upload_ready_endpoint_v1",
    "momo_content_ai_internal_hmac_v1",
    "VEROXA_MOMO_CONTENT_AI_DISPATCH_HMAC_SECRET",
    "VEROXA_MOMO_CONTENT_AI_ENABLED=true",
    "VEROXA_MEDIA_AI_ENABLED=true",
    "https://veroxasystems.com/api/internal/momo/upload-ready",
    "gpt-5.6-sol",
    "gpt-image-2",
    "begin isolation level repeatable read read only",
    "external_actions_locked",
    "Post-deploy advisor and status-bridge readback",
    "veroxa_momo_team_upload_ready_monitor_v1",
    "veroxa_momo_client_upload_ready_status_v1",
  ]) assert.match(productionRunbookSource, new RegExp(marker.replaceAll(".", "\\."), "u"));
  assert.match(productionRunbookSource,
    /The two fingerprints must match/u);
  assert.match(productionRunbookSource,
    /does \*\*not\*\* authorize provider connections,[\s\S]{0,180}external\s+platform action/u);
  assert.match(productionRunbookSource,
    /Stop and keep Momo at no-go[\s\S]{0,480}external-action flag is open/u);
  assert.doesNotMatch(productionRunbookSource,
    /sk-[A-Za-z0-9_-]{8,}|sb_secret_[A-Za-z0-9_-]{8,}|Bearer [A-Za-z0-9_-]{8,}/u);
});
