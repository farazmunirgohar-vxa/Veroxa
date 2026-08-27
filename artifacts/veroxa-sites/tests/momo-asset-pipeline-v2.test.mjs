import assert from "node:assert/strict";
import test from "node:test";
import {
  momoConnectedPlatformWorkflowAvailable,
  resolveMomoAssetPipeline,
} from "../app/momo-operating-gates.ts";
import { MOMO_OWNER_TRUTH_FIELD_INPUTS } from "../app/momo-owner-truth-contract.ts";

const HASH = "a".repeat(64);
const CANONICAL = "00000000-0000-4000-8000-000000000001";
const PROCESSING = "00000000-0000-4000-8000-000000000002";
const IDENTITY = "00000000-0000-4000-8000-000000000003";
const CANONICAL_VERIFICATION = "00000000-0000-4000-8000-000000000004";
const PROCESSING_VERIFICATION = "00000000-0000-4000-8000-000000000005";
const CANONICAL_RIGHTS = "00000000-0000-4000-8000-000000000006";
const PROCESSING_RIGHTS = "00000000-0000-4000-8000-000000000007";
const RUN = "00000000-0000-4000-8000-000000000008";

const fixture = (status = "pending_review") => ({
  media: [CANONICAL, PROCESSING].map((id) => ({
    id,
    content_sha256: HASH,
  })),
  mediaIntake: [{
    id: CANONICAL_VERIFICATION,
    asset_id: CANONICAL,
    status: "verified",
    content_sha256: HASH,
  }, {
    id: PROCESSING_VERIFICATION,
    asset_id: PROCESSING,
    status: "verified",
    content_sha256: HASH,
  }],
  mediaIdentityLinksV2: [{
    identity_id: IDENTITY,
    asset_id: CANONICAL,
    verification_id: CANONICAL_VERIFICATION,
    canonical_asset_id: CANONICAL,
    link_kind: "canonical",
    content_sha256: HASH,
    rights_id: CANONICAL_RIGHTS,
    rights_attestation_sha256: "b".repeat(64),
  }, {
    identity_id: IDENTITY,
    asset_id: PROCESSING,
    verification_id: PROCESSING_VERIFICATION,
    canonical_asset_id: CANONICAL,
    link_kind: "exact_duplicate",
    content_sha256: HASH,
    rights_id: PROCESSING_RIGHTS,
    rights_attestation_sha256: "c".repeat(64),
  }],
  contentAiRuns: [{
    id: RUN,
    decision_mode: "automation_policy_v2",
    automation_identity_id: IDENTITY,
    source_asset_id: PROCESSING,
    intake_verification_id: PROCESSING_VERIFICATION,
    rights_id: PROCESSING_RIGHTS,
    rights_attestation_sha256: "c".repeat(64),
    source_content_sha256: HASH,
    provider_error_code: null,
    status,
  }],
  exceptionIncidentsV2: [],
  veroxaReadyPackagesV2: [],
});

test("v2 pending_review means automatic finalization, never Team review", () => {
  const data = fixture();
  assert.equal(resolveMomoAssetPipeline(data, CANONICAL).state, "preparing_content");
  assert.equal(resolveMomoAssetPipeline(data, PROCESSING).state, "preparing_content");
});

test("canonical and duplicate cards share Ready while naming the concrete rights-bearing source", () => {
  const data = fixture();
  data.veroxaReadyPackagesV2.push({
    id: "00000000-0000-4000-8000-000000000009",
    identity_id: IDENTITY,
    content_ai_run_id: RUN,
    canonical_asset_id: CANONICAL,
    source_asset_id: PROCESSING,
    intake_verification_id: PROCESSING_VERIFICATION,
    rights_id: PROCESSING_RIGHTS,
    rights_attestation_sha256: "c".repeat(64),
    source_content_sha256: HASH,
    status: "veroxa_ready",
    external_write_allowed: false,
  });
  assert.equal(resolveMomoAssetPipeline(data, CANONICAL).state, "veroxa_ready");
  assert.equal(resolveMomoAssetPipeline(data, PROCESSING).state, "veroxa_ready");
});

test("v2 UI fails closed when Ready points at a different source or an incident is open", () => {
  const incoherent = fixture();
  incoherent.veroxaReadyPackagesV2.push({
    id: "00000000-0000-4000-8000-000000000009",
    identity_id: IDENTITY,
    content_ai_run_id: RUN,
    canonical_asset_id: CANONICAL,
    source_asset_id: CANONICAL,
    intake_verification_id: PROCESSING_VERIFICATION,
    rights_id: PROCESSING_RIGHTS,
    rights_attestation_sha256: "c".repeat(64),
    source_content_sha256: HASH,
    status: "veroxa_ready",
    external_write_allowed: false,
  });
  assert.equal(resolveMomoAssetPipeline(incoherent, CANONICAL).state, "blocked");

  const incident = fixture();
  incident.exceptionIncidentsV2.push({
    canonical_asset_id: CANONICAL,
    status: "open",
    blockers: ["claim_validation_failed"],
  });
  const resolution = resolveMomoAssetPipeline(incident, PROCESSING);
  assert.equal(resolution.state, "blocked");
  assert.deepEqual(resolution.blockers, ["claim_validation_failed"]);
});

test("connected-platform workflow requires exact profile plus canonical Ready proof", () => {
  const data = fixture();
  data.confirmations = [];
  data.truth = MOMO_OWNER_TRUTH_FIELD_INPUTS.slice(0, 17).map(
    ([fieldKey, section], index) => ({
      id: `truth-${index}`,
      field_key: fieldKey,
      section,
      is_current: true,
      status: "owner_confirmed",
    }),
  );
  data.veroxaReadyPackagesV2.push({
    id: "00000000-0000-4000-8000-000000000009",
    identity_id: IDENTITY,
    content_ai_run_id: RUN,
    canonical_asset_id: CANONICAL,
    source_asset_id: PROCESSING,
    intake_verification_id: PROCESSING_VERIFICATION,
    rights_id: PROCESSING_RIGHTS,
    rights_attestation_sha256: "c".repeat(64),
    source_content_sha256: HASH,
    status: "veroxa_ready",
    external_write_allowed: false,
  });
  data.teamPlatformWorkflowGate = {
    profile_lock_recorded: false,
    canonical_ready_proof_recorded: true,
    connected_platform_workflow_available: false,
  };
  assert.equal(
    momoConnectedPlatformWorkflowAvailable(data),
    false,
    "Ready with only 17 of 18 owner fields must keep platform actions deferred",
  );

  const [lastFieldKey, lastSection] = MOMO_OWNER_TRUTH_FIELD_INPUTS[17];
  data.truth.push({
    id: "truth-17",
    field_key: lastFieldKey,
    section: lastSection,
    is_current: true,
    status: "owner_confirmed",
  });
  assert.equal(
    momoConnectedPlatformWorkflowAvailable(data),
    false,
    "18 display rows cannot substitute for the durable profile marker",
  );

  data.teamPlatformWorkflowGate = {
    profile_lock_recorded: true,
    canonical_ready_proof_recorded: true,
    connected_platform_workflow_available: true,
  };
  assert.equal(momoConnectedPlatformWorkflowAvailable(data), true);

  data.veroxaReadyPackagesV2 = [];
  assert.equal(
    momoConnectedPlatformWorkflowAvailable(data),
    true,
    "scoped views consume authoritative proof without loading media rows",
  );
  data.teamPlatformWorkflowGate = {
    profile_lock_recorded: true,
    canonical_ready_proof_recorded: false,
    connected_platform_workflow_available: false,
  };
  assert.equal(
    momoConnectedPlatformWorkflowAvailable(data),
    false,
    "profile completion alone must not expose connected-platform actions",
  );
});
