import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  MOMO_OWNER_TRUTH_FIELD_INPUTS,
  momoOwnerTruthEditableValue,
  momoOwnerTruthStoredValue,
} from "../app/momo-owner-truth-contract.ts";
import {
  MOMO_READY_V3_SCHEDULING_ATTESTATION,
} from "../app/momo-content-ai-contract.ts";
import {
  hydrateMomoClientSnapshot,
  momoReadyReviewAllowsSchedulingHandoff,
  momoReadyReviewCanApproveForScheduling,
  momoReadyReviewCanReject,
  parseMomoReadyReviewStatusV3,
} from "../app/momo-data.ts";
import { parseMomoClientSnapshot } from "../app/momo-client-data.ts";

const migrationUrl = new URL(
  "../supabase/migrations/20260824120000_momo_owner_truth_and_ready_workflow_v3.sql",
  import.meta.url,
);
const rootMigrationUrl = new URL(
  "../../../supabase/migrations/20260824120000_momo_owner_truth_and_ready_workflow_v3.sql",
  import.meta.url,
);
const profileLockMigrationUrl = new URL(
  "../supabase/migrations/20260826180643_momo_team_profile_post_onboarding_lock_v1.sql",
  import.meta.url,
);
const rootProfileLockMigrationUrl = new URL(
  "../../../supabase/migrations/20260826180643_momo_team_profile_post_onboarding_lock_v1.sql",
  import.meta.url,
);
const [migrationBytes, rootMigrationBytes, clientPortal, operatingCenter,
  clientData, workspaceData, profileLockMigrationBytes,
  rootProfileLockMigrationBytes] = await Promise.all([
  readFile(migrationUrl),
  readFile(rootMigrationUrl).catch((error) => {
    if (error?.code === "ENOENT") return readFile(migrationUrl);
    throw error;
  }),
  readFile(new URL("../app/momo-client-portal.tsx", import.meta.url), "utf8"),
  readFile(new URL("../app/momo-operating-center.tsx", import.meta.url), "utf8"),
  readFile(new URL("../app/momo-client-data.ts", import.meta.url), "utf8"),
  readFile(new URL("../app/momo-data.ts", import.meta.url), "utf8"),
  readFile(profileLockMigrationUrl),
  readFile(rootProfileLockMigrationUrl).catch((error) => {
    if (error?.code === "ENOENT") return readFile(profileLockMigrationUrl);
    throw error;
  }),
]);
const migration = migrationBytes.toString("utf8");
const profileLockMigration = profileLockMigrationBytes.toString("utf8");

const uuid = (value) => `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const hash = (value) => createHash("sha256").update(value).digest("hex");

function status(overrides = {}) {
  return {
    ready_package_id: uuid(1),
    review_state: "awaiting_team_review",
    terminal_decision: null,
    decision_review_snapshot_sha256: null,
    decision_id: null,
    decided_by: null,
    decided_at: null,
    rejection_reason: null,
    feedback_capture_status: "not_applicable",
    scheduling_queue_state: "not_approved",
    current_review_snapshot_sha256: hash("current"),
    snapshot_current: true,
    can_enter_scheduling_queue: false,
    source_excluded: false,
    external_write_allowed: false,
    blocker_codes: [],
    ...overrides,
  };
}

test("root and Sites migration bytes are exact mirrors", () => {
  assert.deepEqual(rootMigrationBytes, migrationBytes);
  assert.deepEqual(rootProfileLockMigrationBytes, profileLockMigrationBytes);
});

test("Momo's complete owner-confirmed profile is locked against Team prefills", () => {
  assert.match(profileLockMigration, /scope\.scope_key = 'momo_house_san_antonio'/u);
  assert.match(profileLockMigration, /scope\.enabled/u);
  assert.match(
    profileLockMigration,
    /restaurant\.status = 'active'::public\.veroxa_account_status_v1/u,
  );
  assert.equal(MOMO_OWNER_TRUTH_FIELD_INPUTS.length, 18);
  for (const [fieldKey] of MOMO_OWNER_TRUTH_FIELD_INPUTS) {
    assert.ok(
      profileLockMigration.includes(`'${fieldKey}'`),
      `${fieldKey} must remain in the permanent profile-completion contract`,
    );
  }
  assert.match(profileLockMigration,
    /momo_complete_canonical_profile_owner_v1[\s\S]*?pg_catalog\.count\(\*\) = 18[\s\S]*?pg_catalog\.array_agg\(field\.field_key order by field\.field_key\)/u);
  assert.match(profileLockMigration,
    /pg_catalog\.bool_and\([\s\S]*?field\.status = 'owner_confirmed'[\s\S]*?field\.evidence_class = 'real_owner'[\s\S]*?field\.owner_confirmed_by is not null[\s\S]*?field\.owner_confirmed_at is not null/u);
  assert.match(profileLockMigration,
    /pg_catalog\.count\(distinct field\.owner_confirmed_by\) = 1/u);
  assert.match(profileLockMigration, /momo_complete_profile_canonical_fields_required/u);
  assert.match(profileLockMigration, /momo_complete_profile_owner_confirmation_incomplete/u);
  assert.match(
    profileLockMigration,
    /create table veroxa_private\.momo_client_owned_profile_locks_v1/u,
  );
  assert.match(profileLockMigration, /completion_kind = 'migration_backfill'/u);
  assert.match(profileLockMigration, /'owner_complete_truth_batch'/u);
  assert.match(
    profileLockMigration,
    /join veroxa_private\.momo_client_owned_profile_locks_v1 profile_lock/u,
  );
  assert.match(profileLockMigration, /language plpgsql\s+volatile/u);
  assert.match(profileLockMigration, /pg_advisory_xact_lock[\s\S]*?'veroxa-truth-v4:'/u);
  assert.match(profileLockMigration, /errcode = '42501'/u);
  assert.match(profileLockMigration, /message = 'momo_restaurant_profile_is_client_owned'/u);
  assert.match(
    profileLockMigration,
    /alter function public\.veroxa_create_truth_revisions_v1[\s\S]*?set schema veroxa_private/u,
  );
  assert.match(
    profileLockMigration,
    /alter function public\.veroxa_save_momo_contact_prefill_v1[\s\S]*?set schema veroxa_private/u,
  );
  assert.match(
    profileLockMigration,
    /alter function public\.veroxa_owner_confirm_all_truth_v2[\s\S]*?set schema veroxa_private/u,
  );
  assert.match(
    profileLockMigration,
    /create or replace function public\.veroxa_owner_confirm_all_truth_v2[\s\S]*?insert into veroxa_private\.momo_client_owned_profile_locks_v1/u,
  );
  assert.equal(
    profileLockMigration.match(
      /perform veroxa_private\.assert_momo_team_profile_prefill_open_v1\(/gu,
    )?.length,
    2,
  );
  assert.match(
    profileLockMigration,
    /revoke all on function\s+veroxa_private\.momo_create_truth_revisions_prefill_unchecked_v1[\s\S]*?from public, anon, authenticated, service_role/u,
  );
  assert.match(
    profileLockMigration,
    /revoke all on function\s+veroxa_private\.momo_save_contact_prefill_unchecked_v1[\s\S]*?from public, anon, authenticated, service_role/u,
  );
  assert.match(
    profileLockMigration,
    /revoke all on function\s+veroxa_private\.momo_owner_confirm_all_truth_unchecked_v2[\s\S]*?from public, anon, authenticated, service_role/u,
  );
  assert.match(
    profileLockMigration,
    /revoke all on function\s+veroxa_private\.momo_complete_canonical_profile_owner_v1\(uuid\)[\s\S]*?from public, anon, authenticated, service_role/u,
  );
  assert.match(
    profileLockMigration,
    /revoke all on table\s+veroxa_private\.momo_client_owned_profile_locks_v1\s+from public, anon, authenticated, service_role/u,
  );
  const ownerWrapper = profileLockMigration.slice(
    profileLockMigration.indexOf(
      "create or replace function public.veroxa_owner_confirm_all_truth_v2",
    ),
    profileLockMigration.indexOf(
      "create or replace function public.veroxa_create_truth_revisions_v1",
    ),
  );
  assert.ok(
    ownerWrapper.indexOf("pg_advisory_xact_lock") <
      ownerWrapper.indexOf("momo_owner_confirm_all_truth_unchecked_v2"),
    "the exact 18-field profile snapshot must be serialized before delegation",
  );
});

test("the complete truth action is real-owner-only and transactional", () => {
  assert.match(migration, /veroxa_owner_confirm_all_truth_v2/u);
  assert.match(migration, /momo_evidence_class_for_user_v1\([\s\S]*?is distinct from 'real_owner'/u);
  assert.match(migration, /complete_truth_profile_changed_refresh_required/u);
  assert.match(
    migration,
    /lock table public\.veroxa_restaurant_truth_fields[\s\S]*?in share row exclusive mode/u,
  );
  assert.match(migration, /order by field\.id[\s\S]*?for update/u);
  assert.match(migration, /veroxa_owner_apply_truth_confirmation_v1/u);
  assert.match(migration, /applied_count <> current_count/u);
  assert.match(migration, /grant execute on function public\.veroxa_owner_confirm_all_truth_v2\(uuid, jsonb\)[\s\S]*?to authenticated/u);
  assert.doesNotMatch(migration, /current_user_is_team_for_restaurant\([\s\S]{0,400}veroxa_owner_confirm_all_truth_v2/u);
});

test("only the Client Portal exposes owner confirmation; Team profile is disabled", () => {
  const teamProfileForm = operatingCenter.slice(
    operatingCenter.indexOf("function RestaurantTruthForm"),
    operatingCenter.indexOf("function ContactForm"),
  );
  assert.match(clientPortal, /confirmAllMomoOwnerTruth/u);
  assert.match(clientPortal, /Confirm all restaurant details/u);
  assert.match(clientPortal, /not (?:sent to|a) Team/u);
  assert.match(operatingCenter, /role === "client" \? \(/u);
  assert.match(operatingCenter, /momo-profile-tab-disabled/u);
  assert.match(operatingCenter, /Restaurant profile is restaurant-owned/u);
  assert.match(
    operatingCenter,
    /useState<MomoProfileSection>\(\s*role === "team" \? "owner" : "profile",?\s*\)/u,
  );
  assert.doesNotMatch(teamProfileForm, /TEAM PREFILL/u);
  assert.doesNotMatch(teamProfileForm, /Save Team prefill/u);
  assert.doesNotMatch(teamProfileForm, /saveMomoTruthRevisions/u);
  assert.match(clientData, /veroxa_owner_truth_subject_snapshots_v1/u);
  assert.match(clientData, /veroxa_owner_confirm_all_truth_v2/u);
  assert.doesNotMatch(
    operatingCenter,
    /confirmation queued for Team review\.`\)\}>Confirm as shown/u,
  );
});

test("Client contact confirmation is atomic, snapshot-bound, and never queued for Team", () => {
  const contactForm = operatingCenter.slice(
    operatingCenter.indexOf("function ContactForm"),
    operatingCenter.indexOf("function MediaPanel"),
  );
  assert.match(clientData, /veroxa_register_primary_contact_v2/u);
  assert.match(clientData, /veroxa_owner_apply_contact_confirmation_v1/u);
  assert.match(
    clientData,
    /p_expected_subject_snapshot_sha256:\s*input\.expectedSubjectSnapshotSha256/u,
  );
  assert.match(
    clientData,
    /p_client_idempotency_key:\s*input\.clientIdempotencyKey\.toLowerCase\(\)/u,
  );
  assert.match(
    clientData,
    /"applied_at,applied_subject_snapshot_sha256,confirmation_id,contact_id,status"/u,
  );
  assert.match(workspaceData, /veroxa_register_primary_contact_v2/u);
  assert.match(workspaceData, /veroxa_owner_apply_contact_confirmation_v1/u);
  assert.match(workspaceData, /item\.subject_type !== "contact"/u);
  assert.match(
    workspaceData,
    /key:\s*"confirmations"[\s\S]*?notEquals:\s*\{ subject_type: "contact" \}/u,
  );
  assert.match(clientData, /row\.subjectType !== "contact"/u);
  assert.doesNotMatch(
    clientData + workspaceData,
    /veroxa_save_momo_contact_prefill_v1/u,
  );
  assert.match(clientPortal, /applyMomoClientContactConfirmation/u);
  assert.match(clientPortal, /registerMomoClientPrimaryContact/u);
  assert.match(clientPortal, /contact\.subjectSnapshotSha256/u);
  assert.match(clientPortal, /setIdempotencyKey\(crypto\.randomUUID\(\)\)/u);
  assert.match(clientPortal, /clientIdempotencyKey:\s*idempotencyKey/u);
  assert.match(
    clientPortal,
    /await refresh\(\{ showLoading: false, requireFresh: true \}\)/u,
  );
  assert.match(clientData, /owner_contact_confirmation_stale/u);
  assert.match(clientData, /owner_contact_confirmation_uncertain/u);
  assert.match(clientData, /momoContactRpcWasRejected/u);
  assert.match(
    clientPortal,
    /Team Faraz cannot apply them\./u,
  );
  assert.match(contactForm, /applyMomoOwnerContactConfirmation/u);
  assert.match(contactForm, /contact\.status !== "owner_confirmed"/u);
  assert.match(contactForm, /!contact\.is_primary/u);
  assert.doesNotMatch(contactForm, /submitMomoConfirmation/u);
  assert.doesNotMatch(
    contactForm,
    /role === "team"|TEAM PREFILL|Save contact prefill/u,
  );
  assert.doesNotMatch(
    clientPortal + contactForm,
    /Contact (?:confirmation|correction)[^\n.]*Team review/iu,
  );
  assert.doesNotMatch(
    clientData,
    /subjectType:\s*"truth_field"\s*\|\s*"contact"/u,
  );

  const snapshotSha256 = hash("contact-snapshot");
  const contact = {
    id: uuid(90),
    kind: "owner",
    name: "Restaurant owner",
    email: "owner@example.com",
    phone: null,
    isPrimary: true,
    status: "team_prefilled",
    subjectSnapshotSha256: snapshotSha256,
  };
  assert.equal(
    parseMomoClientSnapshot({ profile: { contacts: [contact] } }).profile
      .contacts[0].subjectSnapshotSha256,
    snapshotSha256,
  );
  assert.equal(
    hydrateMomoClientSnapshot(
      { profile: { contacts: [contact] } },
      uuid(91),
    ).contacts[0].subject_snapshot_sha256,
    snapshotSha256,
  );
  assert.equal(
    parseMomoClientSnapshot({
      profile: {
        contacts: [{ ...contact, subjectSnapshotSha256: "not-a-hash" }],
      },
    }).profile.contacts[0].subjectSnapshotSha256,
    null,
  );
  const legacyContactDecision = {
    id: uuid(92),
    subjectType: "contact",
    subjectId: contact.id,
    kind: "contact",
    decision: "confirm",
    status: "pending",
    submittedAt: "2026-08-26T12:00:00.000Z",
  };
  assert.deepEqual(
    parseMomoClientSnapshot({ confirmations: [legacyContactDecision] })
      .decisions,
    [],
  );
  assert.deepEqual(
    hydrateMomoClientSnapshot(
      { confirmations: [legacyContactDecision] },
      uuid(91),
    ).confirmations,
    [],
  );
});

test("owner truth shapes stay canonical across all 18 business details", () => {
  assert.equal(MOMO_OWNER_TRUTH_FIELD_INPUTS.length, 18);
  assert.deepEqual(momoOwnerTruthStoredValue("claims.halal", "YES"), ["yes"]);
  assert.deepEqual(
    momoOwnerTruthStoredValue("services.active", "Dine in, Takeout"),
    ["Dine in", "Takeout"],
  );
  assert.deepEqual(
    momoOwnerTruthStoredValue("identity.display_name", " Momo's House "),
    { text: "Momo's House" },
  );
  assert.equal(momoOwnerTruthEditableValue({ text: "San Antonio" }), "San Antonio");
});

test("Ready-v3 is Team-only, exact-snapshot-bound, and externally locked", () => {
  assert.equal(
    MOMO_READY_V3_SCHEDULING_ATTESTATION,
    "Team Faraz inspected the exact Veroxa Ready image and its Instagram, Facebook, and Google Business package. This approves the exact package for Veroxa's internal scheduling handoff only; it does not choose a time, connect a provider, schedule, publish, or authorize any external write.",
  );
  assert.match(migration, /momo_ready_workflow_decisions_v3/u);
  assert.match(migration, /decision in \('approved_for_scheduling', 'rejected'\)/u);
  assert.match(migration, /current_user_is_team_for_restaurant/u);
  assert.match(migration, /review_snapshot_sha256/u);
  assert.match(
    migration,
    /legacy_authority_id uuid references[\s\S]*?momo_ready_decisions_v2\(id\) on delete restrict/u,
  );
  assert.match(migration, /external_write_allowed boolean not null default false[\s\S]*?check \(not external_write_allowed\)/u);
  assert.match(migration, /revoke execute on function public\.veroxa_decide_momo_ready_package_v2/u);
  assert.match(migration, /revoke execute on function public\.veroxa_record_momo_ready_disposition_v1/u);
});

test("rejection is reasoned feedback and does not call the destructive v2 path", () => {
  const rejectionBranch = migration.slice(
    migration.indexOf("if p_decision = 'rejected' then", migration.indexOf("create or replace function public.veroxa_decide_momo_ready_package_v3")),
    migration.indexOf("else", migration.indexOf("if p_decision = 'rejected' then", migration.indexOf("create or replace function public.veroxa_decide_momo_ready_package_v3"))),
  );
  assert.match(migration, /captured_for_veroxa_preparation/u);
  assert.match(migration, /momo_ready_rejection_reason_required_v3/u);
  assert.doesNotMatch(rejectionBranch, /veroxa_decide_momo_ready_package_v2/u);
  assert.doesNotMatch(rejectionBranch, /veroxa_record_momo_ready_disposition_v1/u);
  assert.match(operatingCenter, /Required rejection reason for Veroxa/u);
  assert.match(operatingCenter, /original image and evidence remain private/u);
});

test("Ready-v3 parser and action gates fail closed", () => {
  const awaiting = parseMomoReadyReviewStatusV3(status());
  assert.ok(awaiting);
  assert.equal(momoReadyReviewCanApproveForScheduling(awaiting), true);
  assert.equal(momoReadyReviewCanReject(awaiting), true);
  assert.equal(momoReadyReviewAllowsSchedulingHandoff(awaiting), false);

  const approved = parseMomoReadyReviewStatusV3(status({
    review_state: "approved_for_scheduling",
    terminal_decision: "approved_for_scheduling",
    decision_review_snapshot_sha256: hash("current"),
    decision_id: uuid(2),
    decided_by: uuid(3),
    decided_at: "2026-08-24T12:00:00.000Z",
    scheduling_queue_state: "approved_pending_schedule_configuration",
    can_enter_scheduling_queue: true,
  }));
  assert.ok(approved);
  assert.equal(momoReadyReviewAllowsSchedulingHandoff(approved), true);

  assert.equal(parseMomoReadyReviewStatusV3(status({
    review_state: "approved_for_scheduling",
    terminal_decision: "approved_for_scheduling",
    decision_review_snapshot_sha256: hash("different"),
    decision_id: uuid(2),
    decided_by: uuid(3),
    decided_at: "2026-08-24T12:00:00.000Z",
    scheduling_queue_state: "approved_pending_schedule_configuration",
    can_enter_scheduling_queue: true,
  })), null);
});

test("workspace and UI retain v3 status while decisions use image-bound v4 semantics", () => {
  assert.match(workspaceData, /veroxa_momo_ready_review_status_v3/u);
  assert.match(workspaceData, /veroxa_decide_momo_ready_package_v4/u);
  assert.match(operatingCenter, /Approve for scheduled posting/u);
  assert.match(operatingCenter, /Reject this Ready package/u);
  assert.match(operatingCenter, /Instagram, Facebook, and Google Business/u);
  assert.match(operatingCenter, /Open original & Veroxa versions/u);
  assert.match(operatingCenter, /Changes Veroxa made/u);
  assert.match(operatingCenter, /SEO changes Veroxa made/u);
  assert.match(clientPortal, /original is preserved and every generated image is byte-verified/u);
  assert.doesNotMatch(clientPortal, /safe enhancement when eligible/u);
});
