import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  MomoClientMediaCurrentOfferingAuthorityError,
  MomoClientMediaUploadRetryError,
  uploadMomoClientMediaWithDependencies,
} from "../app/momo-client-data.ts";
import { MomoMediaFinalizeRequestError } from "../app/momo-media-finalize-client.ts";

const RESTAURANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ASSET_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OBJECT_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const VERIFICATION_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const RIGHTS_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const WORKFLOW_ID = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const SESSION_PATH_PREFIX =
  `restaurants/${RESTAURANT_ID}/uploads/2026/08/${OBJECT_ID}`;
const portalSource = await readFile(new URL(
  "../app/momo-client-portal.tsx",
  import.meta.url,
), "utf8");

function image(
  type = "image/jpeg",
  size = 10 * 1024,
  name = null,
) {
  const value = new Blob([new Uint8Array(size)], { type });
  const extension = type === "image/jpeg"
    ? "jpg"
    : type === "image/png"
      ? "png"
      : type === "image/webp"
        ? "webp"
        : "image";
  Object.defineProperty(value, "name", { value: name ?? `food.${extension}` });
  return value;
}

function harness(overrides = {}) {
  const calls = { upload: [], remove: [], rpc: [], finalize: [], assess: [], association: [] };
  const client = {
    storage: { from(bucket) { return {
      async upload(path, file, options) {
        calls.upload.push({ bucket, path, file, options });
        if (overrides.upload) return overrides.upload(path, file, options);
        return { error: null };
      },
      async remove(paths) { calls.remove.push({ bucket, paths }); return { error: null }; },
    }; } },
    async rpc(name, parameters) {
      calls.rpc.push({ name, parameters });
      if (overrides.rpc) return overrides.rpc(name, parameters);
      if (name === "veroxa_begin_supported_media_upload_v2") {
        const extension = parameters.p_mime_type === "image/jpeg"
          ? "jpg"
          : parameters.p_mime_type === "image/png"
            ? "png"
            : parameters.p_mime_type === "image/webp"
              ? "webp"
              : "image";
        return { data: [{
          upload_session_id: OBJECT_ID,
          storage_path: `${SESSION_PATH_PREFIX}.${extension}`,
          session_status: "initiated",
          asset_id: null,
          rights_id: null,
          original_sha256: "1".repeat(64),
          external_write_allowed: false,
        }], error: null };
      }
      return { data: [{ asset_id: ASSET_ID, rights_id: RIGHTS_ID }], error: null };
    },
    ...overrides.client,
  };
  const finalize = overrides.finalize ?? (async (input) => {
    calls.finalize.push(input);
    return {
      verificationId: VERIFICATION_ID,
      status: "verified",
      canonicalAssetId: ASSET_ID,
      duplicateAssetId: null,
      workflowId: WORKFLOW_ID,
      workflowState: "pending",
      workflowStage: "assessment",
      externalWriteAllowed: false,
    };
  });
  const finalizeSession = overrides.finalizeSession ?? overrides.finalize ??
    (async (input) => {
      calls.finalize.push(input);
      return {
        verificationId: VERIFICATION_ID,
        status: "verified",
        canonicalAssetId: ASSET_ID,
        duplicateAssetId: null,
        workflowId: WORKFLOW_ID,
        workflowState: "pending",
        workflowStage: "assessment",
        uploadSessionId: input.uploadSessionId,
        assetId: ASSET_ID,
        rightsId: RIGHTS_ID,
        externalWriteAllowed: false,
      };
    });
  const assess = overrides.assess ?? (async (input) => {
    calls.assess.push(input);
    return {
      assessmentId: "99999999-9999-4999-8999-999999999999",
      status: "completed",
      assessment: {
        schemaVersion: "veroxa-private-media-assessment-v1",
        subject: "food",
        visualSummary: "Visible: food arranged on a plate in a close view.",
        qualityScore: 4,
        qualityIssues: ["none"],
        tags: [{ slug: "food-visible", label: "Food visible", evidenceClass: "objective", category: "scene", confidence: 0.99, uncertainty: null }],
        uncertainties: ["Dish identity and restaurant association are not confirmed by pixels."],
      },
      reused: false,
      reusedFromAssessmentId: null,
      sourceContentSha256: "1".repeat(64),
      externalWriteAllowed: false,
    };
  });
  const recordAssociation = overrides.recordAssociation ?? (async (input) => {
    calls.association.push(input);
    return {
      associationId: "88888888-8888-4888-8888-888888888888",
      assetId: input.assetId,
      association: input.association,
      associationEvidenceClass: "development_proxy",
      recordedAt: "2026-08-02T12:00:00.000Z",
      externalWriteAllowed: false,
    };
  });
  return {
    calls,
    dependencies: {
      client,
      finalize,
      finalizeSession,
      assess,
      recordAssociation,
      sha256: async () => "1".repeat(64),
      now: () => new Date("2026-08-02T12:00:00.000Z"),
      randomUuid: () => OBJECT_ID,
    },
  };
}

test("real client upload hands the stored JPG session to server-authoritative registration and finalization", async () => {
  const { calls, dependencies } = harness();
  await assert.rejects(uploadMomoClientMediaWithDependencies({
    restaurantId: RESTAURANT_ID,
    file: image(),
    usageScope: ["instagram", "facebook", "google_business"],
    restaurantAssociation: "represents_current_restaurant_offering",
    rightsAttested: false,
  }, dependencies), /media_rights_attestation_required/u);
  assert.equal(calls.upload.length, 0, "missing owner attestation must fail before storage");
  const result = await uploadMomoClientMediaWithDependencies({
    restaurantId: RESTAURANT_ID,
    file: image(),
    usageScope: ["instagram", "instagram", "facebook", "google_business"],
    restaurantAssociation: "represents_current_restaurant_offering",
    rightsAttested: true,
  }, dependencies);
  assert.equal(result.status, "verified");
  assert.equal(result.assetId, ASSET_ID);
  assert.match(result.storagePath, /\/uploads\/2026\/08\/cccccccc-cccc-4ccc-8ccc-cccccccccccc\.jpg$/u);
  assert.equal(calls.upload.length, 1);
  assert.equal(calls.rpc[0].name, "veroxa_begin_supported_media_upload_v2");
  assert.equal(calls.rpc.length, 1, "the browser must not call a registration commit RPC");
  assert.deepEqual(calls.rpc[0].parameters.p_usage_scope, [
    "instagram", "facebook", "google_business",
  ]);
  assert.equal(calls.rpc[0].parameters.p_original_sha256, "1".repeat(64));
  assert.deepEqual(calls.rpc[0].parameters.p_owner_attestation, {
    schemaVersion: "veroxa-media-owner-attestation-v1",
    ownerRightsAccepted: true,
    currentOfferingAccepted: true,
  });
  assert.equal(calls.rpc[0].parameters.p_requested_association,
    "represents_current_restaurant_offering");
  assert.equal(calls.rpc[0].parameters.p_association_note, null);
  assert.equal(Object.hasOwn(calls.rpc[0].parameters, "p_intake_notes"), false,
    "the database must create the versioned durable instruction itself");
  assert.deepEqual(calls.finalize[0], {
    restaurantId: RESTAURANT_ID,
    uploadSessionId: OBJECT_ID,
    clientIdempotencyKey: calls.rpc[0].parameters.p_client_idempotency_key,
    storagePath: result.storagePath,
  });
  assert.equal(result.workflowId, WORKFLOW_ID);
  assert.equal(result.workflowState, "pending");
  assert.equal(result.workflowStage, "assessment");
  assert.equal(Object.hasOwn(result, "automaticPreparationQueued"), false,
    "the browser exposes authoritative workflow state, not a synthesized queue flag");
  assert.equal(calls.assess.length, 0, "the browser never runs assessment");
  assert.equal(calls.association.length, 0, "the browser never creates the run");
  assert.equal(calls.remove.length, 0);
});

test("current-offering intake reports missing owner authority before storage", async () => {
  const { calls, dependencies } = harness({
    rpc: async (name) => {
      assert.equal(name, "veroxa_begin_supported_media_upload_v2");
      return {
        data: null,
        error: {
          code: "22023",
          message: "invalid_media_upload_session_request",
        },
      };
    },
  });
  await assert.rejects(
    () =>
      uploadMomoClientMediaWithDependencies(
        {
          restaurantId: RESTAURANT_ID,
          file: image(),
          usageScope: ["instagram", "facebook", "google_business"],
          restaurantAssociation: "represents_current_restaurant_offering",
          associationNote:
            "Authenticated restaurant uploader attested that this image depicts a current restaurant offering.",
          rightsAttested: true,
        },
        dependencies,
      ),
    (error) =>
      error instanceof MomoClientMediaCurrentOfferingAuthorityError &&
      error.code === "media_current_offering_owner_authority_required",
  );
  assert.equal(calls.rpc.length, 1);
  assert.deepEqual(calls.rpc[0].parameters.p_usage_scope, [
    "instagram",
    "facebook",
    "google_business",
  ]);
  assert.equal(
    calls.rpc[0].parameters.p_requested_association,
    "represents_current_restaurant_offering",
  );
  assert.deepEqual(calls.rpc[0].parameters.p_owner_attestation, {
    schemaVersion: "veroxa-media-owner-attestation-v1",
    ownerRightsAccepted: true,
    currentOfferingAccepted: true,
  });
  assert.equal(calls.upload.length, 0);
  assert.equal(calls.finalize.length, 0);
  assert.equal(calls.assess.length, 0);
  assert.equal(calls.association.length, 0);
});

test("ambiguous current-offering validation failures stay generic", async (t) => {
  const cases = [
    {
      label: "overlong original filename",
      file: image("image/jpeg", 10 * 1024, `${"x".repeat(256)}.jpg`),
    },
    {
      label: "overlong association note",
      file: image(),
      associationNote: "x".repeat(2001),
    },
  ];
  for (const candidate of cases) {
    await t.test(candidate.label, async () => {
      const { calls, dependencies } = harness({
        rpc: async () => ({
          data: null,
          error: {
            code: "22023",
            message: "invalid_media_upload_session_request",
          },
        }),
      });
      await assert.rejects(
        () =>
          uploadMomoClientMediaWithDependencies(
            {
              restaurantId: RESTAURANT_ID,
              file: candidate.file,
              usageScope: ["instagram", "facebook", "google_business"],
              restaurantAssociation: "represents_current_restaurant_offering",
              associationNote: candidate.associationNote,
              expiresAt: candidate.expiresAt,
              rightsAttested: true,
            },
            dependencies,
          ),
        (error) =>
          error instanceof Error &&
          !(error instanceof MomoClientMediaCurrentOfferingAuthorityError) &&
          error.message === "media_upload_session_failed",
      );
      assert.equal(calls.rpc.length, 1);
      assert.equal(calls.upload.length, 0);
      assert.equal(calls.finalize.length, 0);
    });
  }
});

test("non-current-offering media is explicitly outside automatic Ready intake", async () => {
  const { calls, dependencies } = harness();
  await assert.rejects(
    () =>
      uploadMomoClientMediaWithDependencies(
        {
          restaurantId: RESTAURANT_ID,
          file: image(),
          usageScope: ["instagram", "facebook", "google_business"],
          restaurantAssociation: "not_for_restaurant",
          rightsAttested: true,
        },
        dependencies,
      ),
    (error) =>
      error instanceof Error &&
      !(error instanceof MomoClientMediaCurrentOfferingAuthorityError) &&
      error.message === "media_current_offering_required",
  );
  assert.equal(calls.rpc.length, 0);
  assert.equal(calls.upload.length, 0);
  assert.equal(calls.finalize.length, 0);
});

test("current-offering uploads bind both owner claims to the begin RPC", async () => {
  const { calls, dependencies } = harness();
  await uploadMomoClientMediaWithDependencies({
    restaurantId: RESTAURANT_ID,
    file: image(),
    usageScope: ["instagram", "facebook", "google_business"],
    restaurantAssociation: "represents_current_restaurant_offering",
    associationNote: "The authenticated owner confirms this current offering.",
    rightsAttested: true,
  }, dependencies);
  assert.deepEqual(calls.rpc[0].parameters.p_owner_attestation, {
    schemaVersion: "veroxa-media-owner-attestation-v1",
    ownerRightsAccepted: true,
    currentOfferingAccepted: true,
  });
  assert.equal(calls.rpc[0].parameters.p_requested_association,
    "represents_current_restaurant_offering");
});

test("verified bytes without authoritative workflow proof never claim queued preparation", async () => {
  const { calls, dependencies } = harness({
    finalizeSession: async (input) => ({
      verificationId: VERIFICATION_ID,
      status: "verified",
      canonicalAssetId: ASSET_ID,
      duplicateAssetId: null,
      uploadSessionId: input.uploadSessionId,
      assetId: ASSET_ID,
      rightsId: RIGHTS_ID,
      externalWriteAllowed: false,
    }),
  });
  await assert.rejects(() => uploadMomoClientMediaWithDependencies({
    restaurantId: RESTAURANT_ID,
    file: image(),
    usageScope: ["instagram", "facebook", "google_business"],
    restaurantAssociation: "represents_current_restaurant_offering",
    rightsAttested: true,
  }, dependencies), (error) =>
    error instanceof MomoClientMediaUploadRetryError &&
    error.failureCode === "media_verification_unavailable");
  assert.equal(calls.upload.length, 1);
  assert.equal(calls.assess.length, 0);
  assert.equal(calls.association.length, 0);
});

test("pre-registration finalization without a durable receipt requires a truthful retry", async () => {
  const { calls, dependencies } = harness({ finalize: async () => { throw new MomoMediaFinalizeRequestError("media_not_platform_ready", 422); } });
  await assert.rejects(() => uploadMomoClientMediaWithDependencies({
      restaurantId: RESTAURANT_ID,
      file: image(),
      usageScope: ["instagram", "facebook", "google_business"],
      restaurantAssociation: "represents_current_restaurant_offering",
      rightsAttested: true,
    }, dependencies),
    (error) => error instanceof MomoClientMediaUploadRetryError &&
      error.code === "media_upload_retry_required" &&
      error.failureCode === "media_not_platform_ready" &&
      error.storagePath === calls.upload[0].path,
  );
  assert.equal(calls.remove.length, 0, "a reserved original must never be deleted after session-finalize failure");
  assert.equal(calls.rpc[0].name, "veroxa_begin_supported_media_upload_v2");
  assert.equal(calls.rpc[0].parameters.p_requested_association,
    "represents_current_restaurant_offering",
    "the requested association must remain bound to the replay-safe reservation");
});

test("an unconfirmed exception receipt remains retryable instead of claiming recovery", async () => {
  const receipt = {
    status: "exception_recording_unconfirmed",
    attemptId: null,
    recoveryOwner: null,
    clientActionRequired: false,
    correlationId: "66666666-6666-4666-8666-666666666666",
    durableCorrelationId: null,
  };
  const { calls, dependencies } = harness({
    finalize: async () => {
      throw new MomoMediaFinalizeRequestError(
        "media_verification_unavailable",
        503,
        receipt,
        receipt.correlationId,
      );
    },
  });
  await assert.rejects(() => uploadMomoClientMediaWithDependencies({
      restaurantId: RESTAURANT_ID,
      file: image(),
      usageScope: ["instagram", "facebook", "google_business"],
      restaurantAssociation: "represents_current_restaurant_offering",
      rightsAttested: true,
    }, dependencies),
    (error) => error instanceof MomoClientMediaUploadRetryError &&
      error.code === "media_upload_retry_required" &&
      error.failureCode === "media_verification_unavailable",
  );
  assert.equal(calls.remove.length, 0);
});

test("a durable finalize exception receipt survives the upload handoff", async () => {
  const receipt = {
    status: "team_exception_recorded",
    attemptId: "77777777-7777-4777-8777-777777777777",
    recoveryOwner: "veroxa_team",
    clientActionRequired: false,
    correlationId: "66666666-6666-4666-8666-666666666666",
    durableCorrelationId: "55555555-5555-4555-8555-555555555555",
  };
  const { calls, dependencies } = harness({
    finalize: async () => {
      throw new MomoMediaFinalizeRequestError(
        "media_verification_unavailable",
        503,
        receipt,
        receipt.correlationId,
      );
    },
  });
  const result = await uploadMomoClientMediaWithDependencies({
    restaurantId: RESTAURANT_ID,
    file: image(),
    usageScope: ["instagram", "facebook", "google_business"],
    restaurantAssociation: "represents_current_restaurant_offering",
    rightsAttested: true,
  }, dependencies);
  assert.equal(result.status, "uploaded_but_needs_attention");
  assert.equal(result.assetId, null);
  assert.deepEqual(result.failureReceipt, receipt);
  assert.equal(calls.remove.length, 0);
});

test("immediate upload copy keeps every pre-Ready exception with Veroxa recovery", () => {
  const messageFunction = portalSource.slice(
    portalSource.indexOf("function mediaUploadAttentionMessage"),
    portalSource.indexOf("\n}\n\nfunction Media", portalSource.indexOf(
      "function mediaUploadAttentionMessage",
    )),
  );
  assert.match(
    messageFunction,
    /failureReceipt\?\.status === "team_exception_recorded"[\s\S]*?exception receipt is recorded for Veroxa recovery/u,
  );
  assert.doesNotMatch(messageFunction, /Team Faraz owns|Team owns/u);
  assert.match(
    messageFunction,
    /: " Your upload is saved and queued for private recovery\./u,
  );
});

test("a failed server-authoritative session commit retains the private object and requires replay", async () => {
  const calls = { upload: [], remove: [] };
  const client = {
    storage: { from(bucket) { return {
      async upload(path) { calls.upload.push({ bucket, path }); return { error: null }; },
      async remove(paths) { calls.remove.push({ bucket, paths }); return { error: null }; },
    }; } },
    async rpc(name) {
      if (name === "veroxa_begin_supported_media_upload_v2") return { data: [{
        upload_session_id: OBJECT_ID,
        storage_path: `${SESSION_PATH_PREFIX}.jpg`,
        session_status: "initiated",
        asset_id: null,
        rights_id: null,
        original_sha256: "1".repeat(64),
        external_write_allowed: false,
      }], error: null };
      return { data: null, error: new Error("rejected") };
    },
  };
  await assert.rejects(() => uploadMomoClientMediaWithDependencies({
      restaurantId: RESTAURANT_ID,
      file: image(),
      usageScope: ["instagram", "facebook", "google_business"],
      restaurantAssociation: "represents_current_restaurant_offering",
      rightsAttested: true,
    }, {
      client,
      finalizeSession: async () => {
        throw new MomoMediaFinalizeRequestError(
          "media_registration_unavailable",
          503,
        );
      },
      sha256: async () => "1".repeat(64),
      randomUuid: () => OBJECT_ID,
    }),
    (error) => error instanceof MomoClientMediaUploadRetryError &&
      error.code === "media_upload_retry_required" &&
      error.failureCode === "media_registration_unavailable",
  );
  assert.equal(calls.upload.length, 1);
  assert.deepEqual(calls.remove, []);
});

test("an already registered replay skips object creation and reuses the same IDs", async () => {
  const { calls, dependencies } = harness({
    rpc: async () => ({ data: [{
      upload_session_id: OBJECT_ID,
      storage_path: `${SESSION_PATH_PREFIX}.jpg`,
      session_status: "registered",
      asset_id: ASSET_ID,
      rights_id: RIGHTS_ID,
      original_sha256: "1".repeat(64),
      external_write_allowed: false,
    }], error: null }),
  });
  const result = await uploadMomoClientMediaWithDependencies({
    restaurantId: RESTAURANT_ID,
    file: image(),
    usageScope: ["instagram", "facebook", "google_business"],
    restaurantAssociation: "represents_current_restaurant_offering",
    rightsAttested: true,
    clientIdempotencyKey: OBJECT_ID,
  }, dependencies);
  assert.equal(result.assetId, ASSET_ID);
  assert.equal(calls.upload.length, 0);
  assert.deepEqual(calls.rpc.map((call) => call.name), [
    "veroxa_begin_supported_media_upload_v2",
  ]);
  assert.deepEqual(calls.finalize[0], {
    restaurantId: RESTAURANT_ID,
    assetId: ASSET_ID,
    storagePath: `${SESSION_PATH_PREFIX}.jpg`,
  });
});

test("authoritative active and completed replays preserve the same workflow without duplicate upload", async () => {
  for (const workflow of [
    { workflowState: "leased", workflowStage: "association" },
    { workflowState: "retry_wait", workflowStage: "image" },
    { workflowState: "completed", workflowStage: "ready" },
  ]) {
    let finalizeCalls = 0;
    const { calls, dependencies } = harness({
      rpc: async () => ({ data: [{
        upload_session_id: OBJECT_ID,
        storage_path: `${SESSION_PATH_PREFIX}.jpg`,
        session_status: "registered",
        asset_id: ASSET_ID,
        rights_id: RIGHTS_ID,
        original_sha256: "1".repeat(64),
        external_write_allowed: false,
      }], error: null }),
      finalize: async () => {
        finalizeCalls += 1;
        return {
          verificationId: VERIFICATION_ID,
          status: "verified",
          canonicalAssetId: ASSET_ID,
          duplicateAssetId: null,
          workflowId: WORKFLOW_ID,
          ...workflow,
          externalWriteAllowed: false,
        };
      },
    });
    const result = await uploadMomoClientMediaWithDependencies({
      restaurantId: RESTAURANT_ID,
      file: image(),
      usageScope: ["instagram", "facebook", "google_business"],
      restaurantAssociation: "represents_current_restaurant_offering",
      rightsAttested: true,
      clientIdempotencyKey: OBJECT_ID,
    }, dependencies);
    assert.equal(result.status, "verified");
    assert.equal(result.workflowId, WORKFLOW_ID);
    assert.equal(result.workflowState, workflow.workflowState);
    assert.equal(result.workflowStage, workflow.workflowStage);
    assert.equal(Object.hasOwn(result, "automaticPreparationQueued"), false);
    assert.equal(calls.upload.length, 0);
    assert.equal(finalizeCalls, 1,
      "the browser performs one authoritative replay and no preparation work");
  }
});

test("dead-letter replay is explicit needs-attention and never claims queued", async () => {
  const { calls, dependencies } = harness({
    finalizeSession: async () => {
      throw new MomoMediaFinalizeRequestError(
        "automatic_preparation_needs_attention",
        409,
      );
    },
  });
  const result = await uploadMomoClientMediaWithDependencies({
    restaurantId: RESTAURANT_ID,
    file: image(),
    usageScope: ["instagram", "facebook", "google_business"],
    restaurantAssociation: "represents_current_restaurant_offering",
    rightsAttested: true,
  }, dependencies);
  assert.equal(result.status, "uploaded_but_needs_attention");
  assert.equal(result.errorCode, "automatic_preparation_needs_attention");
  assert.equal(result.assetId, null);
  assert.equal(Object.hasOwn(result, "automaticPreparationQueued"), false);
  assert.equal(calls.upload.length, 1);
  assert.match(portalSource,
    /outcome\.errorCode !== "automatic_preparation_needs_attention"/u);
  assert.match(portalSource,
    /Team remains read-only until Ready/u);
});

test("a registered session replay keeps its durable IDs when finalization needs attention", async () => {
  let registeredFinalizeCalls = 0;
  let sessionFinalizeCalls = 0;
  const { calls, dependencies } = harness({
    rpc: async () => ({ data: [{
      upload_session_id: OBJECT_ID,
      storage_path: `${SESSION_PATH_PREFIX}.jpg`,
      session_status: "registered",
      asset_id: ASSET_ID,
      rights_id: RIGHTS_ID,
      original_sha256: "1".repeat(64),
      external_write_allowed: false,
    }], error: null }),
    finalize: async (input) => {
      registeredFinalizeCalls += 1;
      assert.equal(input.assetId, ASSET_ID);
      throw new MomoMediaFinalizeRequestError(
        "media_verification_unavailable",
        503,
      );
    },
    finalizeSession: async () => {
      sessionFinalizeCalls += 1;
      throw new Error("registered_session_must_not_reenter_commit");
    },
  });
  const result = await uploadMomoClientMediaWithDependencies({
    restaurantId: RESTAURANT_ID,
    file: image(),
    usageScope: ["instagram", "facebook", "google_business"],
    restaurantAssociation: "represents_current_restaurant_offering",
    rightsAttested: true,
    clientIdempotencyKey: OBJECT_ID,
  }, dependencies);
  assert.equal(result.status, "uploaded_but_needs_attention");
  assert.equal(result.assetId, ASSET_ID);
  assert.equal(result.rightsId, RIGHTS_ID);
  assert.equal(result.errorCode, "media_verification_unavailable");
  assert.equal(result.failureReceipt, null);
  assert.equal(registeredFinalizeCalls, 1);
  assert.equal(sessionFinalizeCalls, 0);
  assert.equal(calls.upload.length, 0);
});

test("an initiated replay can commit an already-present reserved object", async () => {
  const { calls, dependencies } = harness({
    upload: async () => ({
      error: {
        name: "StorageApiError",
        status: 409,
        statusCode: "ResourceAlreadyExists",
        message: "The specified resource already exists",
      },
    }),
  });
  const result = await uploadMomoClientMediaWithDependencies({
    restaurantId: RESTAURANT_ID,
    file: image(),
    usageScope: ["instagram", "facebook", "google_business"],
    restaurantAssociation: "represents_current_restaurant_offering",
    rightsAttested: true,
  }, dependencies);
  assert.equal(result.status, "verified");
  assert.equal(result.assetId, ASSET_ID);
  assert.equal(calls.upload.length, 1);
  assert.equal(calls.rpc.length, 1);
  assert.equal(calls.finalize.length, 1,
    "the server must reconcile an explicit conflict by verifying exact bytes");
});

test("a legacy 400 response with Storage statusCode 409 is an explicit object conflict", async () => {
  const { calls, dependencies } = harness({
    upload: async () => ({
      error: {
        name: "StorageApiError",
        status: 400,
        statusCode: "409",
        message: "The resource already exists",
      },
    }),
  });
  const result = await uploadMomoClientMediaWithDependencies({
    restaurantId: RESTAURANT_ID,
    file: image(),
    usageScope: ["instagram", "facebook", "google_business"],
    restaurantAssociation: "represents_current_restaurant_offering",
    rightsAttested: true,
  }, dependencies);
  assert.equal(result.status, "verified");
  assert.equal(calls.finalize.length, 1);
});

test("non-conflict Storage failures stop before server registration and finalization", async (t) => {
  const failures = [
    {
      label: "access denied",
      error: {
        name: "StorageApiError",
        status: 403,
        statusCode: "AccessDenied",
        message: "Access denied",
      },
    },
    {
      label: "entity too large",
      error: {
        name: "StorageApiError",
        status: 413,
        statusCode: "EntityTooLarge",
        message: "The entity is too large",
      },
    },
    {
      label: "service failure",
      error: {
        name: "StorageApiError",
        status: 500,
        statusCode: "InternalError",
        message: "Internal error",
      },
    },
    {
      label: "unknown network outcome",
      error: {
        name: "StorageUnknownError",
        message: "fetch failed",
        originalError: new TypeError("fetch failed"),
      },
    },
  ];
  for (const failure of failures) {
    await t.test(failure.label, async () => {
      const { calls, dependencies } = harness({
        upload: async () => ({ error: failure.error }),
      });
      await assert.rejects(() => uploadMomoClientMediaWithDependencies({
        restaurantId: RESTAURANT_ID,
        file: image(),
        usageScope: ["instagram", "facebook", "google_business"],
        restaurantAssociation: "represents_current_restaurant_offering",
        rightsAttested: true,
      }, dependencies), /media_upload_failed/u);
      assert.equal(calls.rpc.length, 1,
        "the replay-safe session may be reserved before Storage responds");
      assert.equal(calls.upload.length, 1);
      assert.equal(calls.finalize.length, 0,
        "unproven object durability must block server finalization");
      assert.equal(calls.assess.length, 0);
      assert.equal(calls.association.length, 0);
      assert.equal(calls.remove.length, 0,
        "the browser must not delete a path whose write outcome is unknown");
    });
  }
});

test("upload-session responses fail closed when the expected SHA is confused", async () => {
  const { calls, dependencies } = harness({
    rpc: async (name) => {
      if (name !== "veroxa_begin_supported_media_upload_v2") {
        throw new Error("unexpected commit");
      }
      return { data: [{
        upload_session_id: OBJECT_ID,
        storage_path: `${SESSION_PATH_PREFIX}.jpg`,
        session_status: "initiated",
        asset_id: null,
        rights_id: null,
        original_sha256: "2".repeat(64),
        external_write_allowed: false,
      }], error: null };
    },
  });
  await assert.rejects(() => uploadMomoClientMediaWithDependencies({
    restaurantId: RESTAURANT_ID,
    file: image(),
    usageScope: ["instagram", "facebook", "google_business"],
    restaurantAssociation: "represents_current_restaurant_offering",
    rightsAttested: true,
  }, dependencies), /media_upload_session_response_invalid/u);
  assert.equal(calls.upload.length, 0);
  assert.equal(calls.rpc.length, 1);
});

test("client intake accepts image formats without restaurant media-profile requirements", async () => {
  const { calls, dependencies } = harness();
  for (const [type, suffix] of [
    ["image/png", ".png"],
    ["image/webp", ".webp"],
  ]) {
    const result = await uploadMomoClientMediaWithDependencies({ restaurantId: RESTAURANT_ID, file: image(type), usageScope: ["instagram", "facebook", "google_business"], restaurantAssociation: "represents_current_restaurant_offering", rightsAttested: true }, dependencies);
    assert.ok(result.storagePath.endsWith(suffix), type);
  }
  const beforeRejects = calls.upload.length;
  await assert.rejects(() => uploadMomoClientMediaWithDependencies({ restaurantId: RESTAURANT_ID, file: image("image/heic"), usageScope: ["instagram", "facebook", "google_business"], restaurantAssociation: "represents_current_restaurant_offering", rightsAttested: true }, dependencies), /invalid_media_type/u);
  await assert.rejects(() => uploadMomoClientMediaWithDependencies({ restaurantId: RESTAURANT_ID, file: image("application/pdf"), usageScope: ["instagram", "facebook", "google_business"], restaurantAssociation: "represents_current_restaurant_offering", rightsAttested: true }, dependencies), /invalid_media_type/u);
  await assert.rejects(() => uploadMomoClientMediaWithDependencies({ restaurantId: RESTAURANT_ID, file: image("image/jpeg", 0), usageScope: ["instagram", "facebook", "google_business"], restaurantAssociation: "represents_current_restaurant_offering", rightsAttested: true }, dependencies), /invalid_media_size/u);
  await assert.rejects(() => uploadMomoClientMediaWithDependencies({ restaurantId: RESTAURANT_ID, file: image("image/jpeg", 20 * 1024 * 1024 + 1), usageScope: ["instagram", "facebook", "google_business"], restaurantAssociation: "represents_current_restaurant_offering", rightsAttested: true }, dependencies), /invalid_media_size/u);
  assert.equal(calls.upload.length, beforeRejects);
});
