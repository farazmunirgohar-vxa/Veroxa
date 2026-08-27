import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const data = read("artifacts/veroxa-sites/app/momo-data.ts");
const ui = read("artifacts/veroxa-sites/app/momo-operating-center.tsx");
const teamMediaUi = read(
  "artifacts/veroxa-sites/app/momo-team-preconnection-center.tsx",
);
const clientData = read("artifacts/veroxa-sites/app/momo-client-data.ts");
const mediaFinalizeCore = read(
  "artifacts/veroxa-sites/app/api/media/finalize/core.ts",
);
const mediaFinalizeRoute = read(
  "artifacts/veroxa-sites/app/api/media/finalize/route.ts",
);
const lifecycleContract = read(
  "artifacts/veroxa-sites/supabase/functions/_shared/momo-content-ai-lifecycle-contract.ts",
);
const lifecycleEdge = read(
  "artifacts/veroxa-sites/supabase/functions/momo-content-ai-lifecycle/index.ts",
);
const clientUi = read("artifacts/veroxa-sites/app/momo-client-portal.tsx");
const ownerTruthContract = read(
  "artifacts/veroxa-sites/app/momo-owner-truth-contract.ts",
);
const ownerReadyV3Migration = read(
  "supabase/migrations/20260824120000_momo_owner_truth_and_ready_workflow_v3.sql",
);
const ownerReadyV3Tests = read(
  "artifacts/veroxa-sites/tests/momo-owner-ready-workflow-v3.test.mjs",
);
const veroxaReadyV4Migration = read(
  "supabase/migrations/20260824190000_momo_veroxa_ready_preparation_v4.sql",
);
const veroxaReadyV4Tests = read(
  "artifacts/veroxa-sites/tests/momo-veroxa-ready-preparation-v4.test.mjs",
);
const durableUploadReadyMigration = read(
  "supabase/migrations/20260826210000_momo_durable_upload_ready_coordinator_v1.sql",
);
const durableUploadReadyPgTap = read(
  "supabase/tests/momo_durable_upload_ready_coordinator_v1.sql",
);
const uploadReadyStatusBridgeMigration = read(
  "supabase/migrations/20260826214500_momo_upload_ready_status_bridges_v1.sql",
);
const uploadReadyStatusBridgeMirror = read(
  "artifacts/veroxa-sites/supabase/migrations/20260826214500_momo_upload_ready_status_bridges_v1.sql",
);
const uploadReadyStatusBridgePgTap = read(
  "supabase/tests/momo_upload_ready_status_bridges_v1.sql",
);
const uploadReadyMonitorContract = read(
  "artifacts/veroxa-sites/app/momo-upload-ready-monitor.ts",
);
const uploadReadyMonitorTests = read(
  "artifacts/veroxa-sites/tests/momo-upload-ready-monitor.test.mjs",
);
const mediaLifecycleEdge = read(
  "supabase/functions/momo-media-ai-lifecycle/index.ts",
);
const teamSummary = read("artifacts/veroxa-sites/app/momo-team-summary.ts");
const page = read("artifacts/veroxa-sites/app/page.tsx");
const mediaGuidance = read("artifacts/veroxa-sites/app/momo-media-guidance.ts");
const manualCycle = read(
  "artifacts/veroxa-sites/app/momo-manual-content-cycle.ts",
);
const operatingGates = read(
  "artifacts/veroxa-sites/app/momo-operating-gates.ts",
);
const gateTests = read(
  "artifacts/veroxa-sites/tests/momo-operating-gates.test.mjs",
);
const hydrationTests = read(
  "artifacts/veroxa-sites/tests/momo-client-snapshot-hydration.test.mjs",
);
const mediaGuidanceTests = read(
  "artifacts/veroxa-sites/tests/momo-media-guidance.test.mjs",
);
const v2TeamSurfaceTests = read(
  "artifacts/veroxa-sites/tests/momo-v2-team-surface.test.mjs",
);
const v2AssetPipelineTests = read(
  "artifacts/veroxa-sites/tests/momo-asset-pipeline-v2.test.mjs",
);
const teamSummaryTests = read(
  "artifacts/veroxa-sites/tests/momo-team-summary.test.mjs",
);
const v2UploadContractTests = read(
  "artifacts/veroxa-sites/tests/momo-upload-veroxa-ready-v2-contract.test.mjs",
);
const clientMediaProjection = read(
  "artifacts/veroxa-sites/supabase/migrations/20260722210026_momo_client_media_status_v1.sql",
);
const v2UploadContract = read(
  "artifacts/veroxa-sites/supabase/migrations/20260802063124_momo_upload_veroxa_ready_v2.sql",
);
const combined = `${data}\n${ui}\n${manualCycle}\n${operatingGates}`;
const oneStepClientUpload =
  clientUi.includes("Confirm and upload") &&
  clientUi.includes(
    'restaurantAssociation: "represents_current_restaurant_offering"',
  ) &&
  clientUi.includes("newestRestaurantContentEligible");
const ownerAuthorityRequestOnly =
  ui.includes("Owner authority stays with {restaurantName}") &&
  ui.includes("Request owner change") &&
  !ui.includes("reviewMomoConfirmation(confirmation");
const failures: string[] = [];
const must = (condition: boolean, message: string) => {
  if (!condition) failures.push(message);
};
const mustMatch = (source: string, pattern: RegExp, message: string) => {
  must(pattern.test(source), message);
};
const compact = (source: string) => source.replace(/\s+/gu, "");
const contains = (source: string, marker: string) =>
  source.includes(marker) || compact(source).includes(compact(marker));

const forbidden = [
  '"team_verified"',
  '"restaurant_name"',
  '"street_address"',
  '"dietary_halal_claims"',
  'value="google_business_profile"',
  '"content_variants"',
  '"owner_content_approval"',
  '"team_content_approval"',
  '"manual_follow_up"',
  '"media_review"',
  'value="owner_confirmation"',
  '"content_review"',
  '"connection_check"',
  '"needs_better_version"',
  "RLS protected",
  'source: "owner", is_current: true',
  'approvalKind: item.requires_owner_confirmation ? "owner_confirmation" : "team_review"',
  "attestation_text_sha256",
];
for (const literal of forbidden) {
  must(
    !combined.includes(literal),
    `Sites Momo source contains stale/unsafe literal: ${literal}`,
  );
}

// The unified candidate keeps upload-to-Ready as the active daily workflow,
// makes Team read-only before Ready, and retains v1 only as recovery history.
for (const marker of [
  "Team waits for Ready",
  "Team controls begin only when an exact package reaches Veroxa Ready",
  "EXCEPTION-ONLY QUEUE",
  "Veroxa Ready for Team decision",
  "Legacy v1 history & manual recovery",
  "VEROXA READY · TEAM DECISION",
  "READY REVIEW QUEUE",
  "Nothing is scheduled, posted, or externally connected",
  "Packages waiting for a Team decision",
  "veroxaReadyPackagesV2",
  "exceptionIncidentsV2",
]) {
  must(
    ui.includes(marker),
    `Sites v36 Team surface is missing its active workflow boundary: ${marker}`,
  );
}
for (const marker of [
  "No schedule or posting",
  "Identical bytes reused only the private visual assessment",
  "confirm permission and restaurant association",
  "Veroxa Ready · awaiting Team decision.",
  "Nothing was posted, scheduled, or connected",
]) {
  must(
    contains(clientUi, marker),
    `Sites v36 Client surface is missing its lineage/safety boundary: ${marker}`,
  );
}
for (const marker of [
  'table: "veroxa_momo_media_asset_identity_links_v2"',
  'table: "veroxa_momo_exception_incidents_v2"',
  'table: "veroxa_momo_ready_packages_v2"',
  'equals: { status: "open", external_write_allowed: false }',
  'equals: { status: "veroxa_ready", external_write_allowed: false }',
]) {
  must(
    data.includes(marker),
    `Sites v36 data adapter is missing its fail-closed read model: ${marker}`,
  );
}
for (const marker of [
  "create table public.veroxa_momo_media_asset_identity_links_v2",
  "create table public.veroxa_momo_exception_incidents_v2",
  "create table public.veroxa_momo_ready_packages_v2",
  "link_kind text not null check (link_kind in ('canonical','exact_duplicate'))",
  "rights_id uuid not null references public.veroxa_media_rights(id) on delete restrict",
  "rights_attestation_sha256 text not null check (rights_attestation_sha256 ~ '^[0-9a-f]{64}$')",
  "unique (identity_id, asset_id)",
  "check ((link_kind = 'canonical') = (asset_id = canonical_asset_id))",
  "duplicateRightsCombined', false",
  "externalWriteAllowed', false",
]) {
  must(
    v2UploadContract.includes(marker),
    `Sites v36 database contract is missing its lineage/write lock: ${marker}`,
  );
}
mustMatch(
  v2UploadContract,
  /join public\.veroxa_momo_media_asset_identity_links_v2 link[\s\S]{0,500}link\.asset_id = run\.source_asset_id[\s\S]{0,300}link\.verification_id = run\.intake_verification_id[\s\S]{0,300}link\.rights_id = run\.rights_id[\s\S]{0,300}link\.rights_attestation_sha256 =[\s\S]{0,120}run\.rights_attestation_sha256[\s\S]{0,400}identity\.content_sha256 = run\.source_content_sha256/,
  "Sites v36 processing runs must cohere to one exact identity link, verification, rights record, attestation, and byte hash",
);
mustMatch(
  v2UploadContract,
  /asset\.content_sha256 = run\.source_content_sha256/,
  "Sites v36 processing runs must cohere to the selected upload byte hash",
);

const readyPackagesStart = v2UploadContract.indexOf(
  "create table public.veroxa_momo_ready_packages_v2",
);
const readyVariantsStart = v2UploadContract.indexOf(
  "create table public.veroxa_momo_ready_variants_v2",
  readyPackagesStart + 1,
);
const readyVariantsEnd = v2UploadContract.indexOf(
  "create index veroxa_momo_ready_packages_v2_latest",
  readyVariantsStart + 1,
);
must(
  readyPackagesStart >= 0 &&
    readyVariantsStart > readyPackagesStart &&
    readyVariantsEnd > readyVariantsStart,
  "Sites v36 Veroxa Ready package and variant table boundaries are missing or reordered",
);
const v2ReadyPackageTable =
  readyPackagesStart >= 0 && readyVariantsStart > readyPackagesStart
    ? v2UploadContract.slice(readyPackagesStart, readyVariantsStart)
    : "";
const v2ReadyVariantTable =
  readyVariantsStart >= 0 && readyVariantsEnd > readyVariantsStart
    ? v2UploadContract.slice(readyVariantsStart, readyVariantsEnd)
    : "";
for (const [name, table] of [
  ["package", v2ReadyPackageTable],
  ["variant", v2ReadyVariantTable],
] as const) {
  must(
    table.includes("status text not null check (status = 'veroxa_ready')"),
    `Sites v36 Veroxa Ready ${name} rows must have an immutable readiness status`,
  );
  must(
    table.includes(
      "external_write_allowed boolean not null default false check (not external_write_allowed)",
    ),
    `Sites v36 Veroxa Ready ${name} rows must keep external writes disabled`,
  );
  must(
    !/scheduled_for|timezone|publish/i.test(table),
    `Sites v36 Veroxa Ready ${name} rows must not acquire scheduling or publishing fields`,
  );
}

for (const marker of [
  '["identity.display_name", "identity"',
  '["identity.legal_name", "identity"',
  '["identity.cuisine", "identity"',
  '["address.primary", "address"',
  '["phone.primary", "phone"',
  '["hours.regular", "hours"',
  '["hours.special", "hours"',
  '["menu.primary", "menu"',
  '["services.active", "services"',
  '["services.delivery", "services"',
  '["services.catering", "services"',
  '["claims.dietary", "claims"',
  '["claims.halal", "claims"',
  '["brand.voice", "brand"',
  '["brand.positioning", "brand"',
  '["goals.primary", "goals"',
  '["goals.audience", "goals"',
  '["goals.customer_action", "goals"',
  'item.status === "owner_confirmed"',
  'role === "team" && allowedPair && approval.status === "pending"',
  'decision: "confirm"',
  'decision: "correct"',
  'decision: "needs_help"',
  'decision: "reject"',
  "Run no-credential preflight",
  "Connected platforms",
  "Save presence review",
  "accessAuthorized",
  "This does not connect or publish anything now",
  "resolveLatestMomoPresenceConfirmation",
  '["connected", "degraded"].includes(accessStatus)',
  'contraryOwnerIntent ? "owner_blocked"',
  "rightsReason.trim().length < 10",
  "Immutable go / no-go evidence",
]) {
  must(
    contains(ui, marker) || contains(ownerTruthContract, marker),
    `Sites UI is not aligned to the operating schema: ${marker}`,
  );
}

for (const marker of [
  'status: "pending"',
  "created_by: user.id",
  'rpc("veroxa_momo_client_snapshot_v1"',
  'rpc("veroxa_review_momo_media_v1"',
  'rpc("veroxa_apply_approval_v1"',
  'if (role === "client")',
  "source: String(item.source)",
  "if (item.reviewStatus)",
  "pendingContentConfirmations",
  "submitMomoContentConfirmation",
  'rpc("veroxa_submit_momo_confirmation_v1"',
  'rpc("veroxa_create_manual_content_draft_v1"',
  'rpc("veroxa_schedule_momo_variant_v1"',
  'rpc("veroxa_transition_work_item_v1"',
  'rpc("veroxa_record_monitor_check_v1"',
  'rpc("veroxa_start_recovery_run_v1"',
  "p_max_attempts: 1",
  'rpc("veroxa_complete_recovery_run_v1"',
  'rpc("veroxa_provider_preflight_v1"',
  'rpc("veroxa_run_momo_readiness_gate_v1"',
  'rpc("veroxa_record_momo_no_go_v1"',
  'rpc("veroxa_run_momo_no_go_rehearsal_v1"',
  'rpc("veroxa_create_momo_report_draft_v1"',
  'rpc("veroxa_record_momo_media_reuse_v1"',
  'rpc("veroxa_queue_momo_publication_v1"',
  'rpc("veroxa_create_truth_revisions_v1"',
  'rpc("veroxa_revoke_momo_media_rights_v1"',
  '"veroxa_owner_apply_contact_confirmation_v1"',
  '"veroxa_register_primary_contact_v2"',
  'rpc("veroxa_add_momo_media_tag_v1"',
  'rpc("veroxa_create_manual_variant_v1"',
  'rpc("veroxa_revise_momo_report_draft_v1"',
  'rpc("veroxa_transition_momo_alert_v1"',
  'rpc("veroxa_update_momo_presence_v1"',
  'rpc("veroxa_prepare_momo_ai_job_v1"',
  'table: "veroxa_content_input_ledger"',
  'table: "veroxa_activation_decisions"',
  "p_pillar: input.pillar",
  "manual_pillar",
  "attestation_sha256",
  'timezone: String(item.timezone || "America/Chicago")',
  'query.key === "truth" || query.key === "confirmations"',
  "export function hydrateMomoClientSnapshot",
]) {
  must(
    contains(data, marker),
    `Sites data adapter missing a required write contract: ${marker}`,
  );
}

for (const [source, marker, message] of [
  [data, 'table: "veroxa_onboarding_steps"', "Team data still loads the retired checklist table"],
  [data, 'rpc("veroxa_update_momo_onboarding_step_v1"', "Team data still exposes the retired checklist writer"],
  [ui, "Required setup", "Team UI still renders the retired checklist section"],
  [ui, "Save step review", "Team UI still renders the retired checklist mutation"],
  [clientUi, "Items for your review", "Restaurant UI still renders the retired checklist section"],
  [clientData, "steps: records(", "Client snapshot parser still accepts checklist rows"],
] as const) {
  must(!contains(source, marker), message);
}
must(
  clientData.includes("const profile = root.profile"),
  "Client snapshot must use the post-confirmation profile contract",
);
must(
  !clientUi.includes('services: "/client/services"') &&
    !clientUi.includes('view === "services"') &&
    !clientUi.includes("Open connected platforms") &&
    !clientUi.includes("Review platforms"),
  "Client connected-platform navigation, cards, profile panels, and Services CTAs must stay deferred",
);
must(
  ui.includes("must confirm restaurant details first.") &&
    ui.includes("Connected platforms"),
  "Team connected-platform views must remain gated by complete owner-confirmed restaurant details",
);
must(
  /not for\s+uploading or preparing this media/u.test(clientUi) &&
    ui.includes("Missing connections never block media intake or private preparation"),
  "Connected platforms must be represented as a publishing-only gate, never a media-work prerequisite",
);

for (const marker of [
  "usageScope: string[]",
  "p_usage_scope: usageScope",
  '"veroxa_begin_supported_media_upload_v2"',
  "finalizeMomoMediaUploadSession",
  "p_original_sha256: originalSha256",
  "p_requested_association: input.restaurantAssociation",
]) {
  must(
    clientData.includes(marker),
    `Sites Client media adapter missing the one-step upload contract: ${marker}`,
  );
}
for (const legacyRpc of [
  '"veroxa_register_momo_media_v1"',
  '"veroxa_register_momo_media_v2"',
  '"veroxa_register_momo_media_v3"',
  '"veroxa_commit_media_upload_v1"',
  '"veroxa_commit_media_upload_v2"',
]) {
  must(
    !clientData.includes(legacyRpc),
    `Sites browser code still exposes the legacy upload bypass: ${legacyRpc}`,
  );
}
mustMatch(
  durableUploadReadyMigration,
  /create or replace function public\.veroxa_begin_media_upload_v1\([\s\S]{0,1800}from public\.veroxa_begin_supported_media_upload_v2\(/u,
  "Deprecated v1 Client admission must be only a strict v2 compatibility wrapper",
);
mustMatch(
  durableUploadReadyMigration,
  /alter function public\.veroxa_begin_media_upload_pre_durable_ready_v1\([\s\S]{0,300}set schema veroxa_private;[\s\S]{0,300}revoke all on function\s+veroxa_private\.veroxa_begin_media_upload_pre_durable_ready_v1\(/u,
  "The broad v1 admission predecessor must be private and fully held",
);
mustMatch(
  durableUploadReadyMigration,
  /create or replace function\s+public\.veroxa_finalize_private_media_assessment_intake_v1\([\s\S]{0,1600}from public\.veroxa_finalize_supported_media_and_enqueue_v2\(/u,
  "Deprecated v1 finalization must converge on atomic v2 enqueue",
);
must(
  durableUploadReadyPgTap.includes(
    "deprecated and v2 Client admission converge; Team has no pre-Ready mutation",
  ) && durableUploadReadyPgTap.includes(
    "finalization and enqueue are atomic; trigger/backfill replay cannot duplicate work",
  ),
  "Executable DB compatibility and atomic-enqueue regression coverage is missing",
);
must(
  uploadReadyStatusBridgeMigration === uploadReadyStatusBridgeMirror,
  "The upload-to-Ready status bridge migration and Sites mirror must be byte-identical",
);
for (const marker of [
  "veroxa_momo_team_upload_ready_monitor_v1",
  "veroxa_current_user_is_team_for_restaurant",
  "veroxa_momo_client_upload_ready_status_v1",
  "veroxa_current_user_has_active_restaurant",
  "automatic_preparation_terminal_failure",
  "exception_incident_id",
  "momo_upload_ready_provider_reviews_v1",
  "not provider_review.second_provider_call_allowed",
  "not provider_review.external_write_allowed",
  "capacity_exceeded",
  "ranked_workflow as materialized",
  "active_workflow_count",
  "completed_workflow_rank",
  "state <> 'completed'",
  "limit 101",
  "from public, anon, authenticated, service_role",
  "to authenticated",
]) {
  must(
    uploadReadyStatusBridgeMigration.includes(marker),
    `Sanitized upload-to-Ready status bridge is missing: ${marker}`,
  );
}
for (const forbiddenOutput of [
  "storage_path",
  "prompt",
  "caption",
  "lease_token",
  "event_payload",
  "client_email",
]) {
  const returnContracts = [...uploadReadyStatusBridgeMigration.matchAll(
    /returns table \(([\s\S]*?)\)\s*language/gu,
  )].map((match) => match[1]).join("\n");
  must(
    !returnContracts.includes(forbiddenOutput),
    `Status bridge exposes forbidden output: ${forbiddenOutput}`,
  );
}
for (const marker of [
  "select plan(9);",
  "RPC ACL, exact output, tenant checks, and raw-table privacy are fail-closed",
  "Team and Client receive tenant-bound retry, dead-letter, and Ready truth without raw failure detail",
  "platform authority RPCs, private predecessors, and service readbacks are exact and fail-closed",
  "all connected-platform entry points defer before Ready while exact revokes and negative decisions remain available",
  "platform work opens only for a durable owner profile plus the exact automatic upload-to-Ready lineage and stays historically proven after later rejection or discard",
  "the platform gate is read-only and exact-Team-only, and all eight wrapped paths delegate after proof without opening any external write",
  "Client projection keeps every active workflow and only the newest completed rows after lifetime history exceeds 100",
  "Client projection returns the 101st active sentinel for strict parser rejection instead of truncating current truth",
  "status RPC reads do not mutate workflow or event evidence",
]) {
  must(
    uploadReadyStatusBridgePgTap.includes(marker),
    `Executable status-bridge pgTAP coverage is missing: ${marker}`,
  );
}
must(
  uploadReadyMonitorContract.includes("exactKeys") &&
    uploadReadyMonitorContract.includes("TEAM_FAILURE_CODES") &&
    uploadReadyMonitorContract.includes("exception_incident_id") &&
    uploadReadyMonitorTests.includes(
      "Client retry and dead-letter bridge overrides stale processing truth safely",
    ) &&
    uploadReadyMonitorTests.includes(
      "coordinator Ready stays unavailable until canonical v4 evidence exists",
    ) &&
    uploadReadyMonitorTests.includes(
      "coordinator Ready cannot resurrect an authoritative v4 tombstone",
    ),
  "Strict UI parsing and Client dead-letter regression coverage are missing",
);
for (const [source, marker] of [
  [mediaFinalizeCore, "observedSha256: contentSha256"],
  [mediaFinalizeRoute, '{ operation: "commit_upload", ...input }'],
  [lifecycleContract, 'operation: "commit_upload"'],
  [lifecycleEdge, 'admin.rpc("veroxa_commit_media_upload_v2"'],
] as const) {
  must(
    source.includes(marker),
    `Server-authoritative media commit contract missing: ${marker}`,
  );
}

for (const marker of [
  "submitMomoContentConfirmation",
  "data.pendingContentConfirmations",
]) {
  must(
    ui.includes(marker),
    `Sites UI is missing an executable confirmation/approval path: ${marker}`,
  );
}
for (const scope of [
  "instagram",
  "facebook",
  "google_business",
  "website",
  "internal",
]) {
  must(
    ui.includes(`[\"${scope}\"`) || ui.includes(`\"${scope}\",`),
    `Media usage scope option missing: ${scope}`,
  );
}

function functionBody(name: string, nextName: string): string {
  const start = data.indexOf(`export async function ${name}`);
  if (start < 0) return "";
  const namedEnd = data.indexOf(`export async function ${nextName}`, start + 1);
  const nextFunction = data.indexOf("export async function ", start + 1);
  const end = namedEnd >= 0 ? namedEnd : nextFunction;
  return data.slice(start, end >= 0 ? end : data.length);
}

for (const [name, nextName] of [
  ["createMomoContentStrategy", "createMomoContentDraft"],
  ["createMomoWorkItem", "retryMomoWorkItem"],
] as const) {
  const body = functionBody(name, nextName);
  must(Boolean(body), `Sites data adapter function is missing: ${name}`);
  must(
    body.includes("created_by: user.id"),
    `${name} must persist the authenticated creator`,
  );
}

for (const [name, nextName, rpc] of [
  [
    "applyMomoOwnerContactConfirmation",
    "registerMomoPrimaryContactV2",
    "veroxa_owner_apply_contact_confirmation_v1",
  ],
  [
    "registerMomoPrimaryContactV2",
    "saveMomoContact",
    "veroxa_register_primary_contact_v2",
  ],
  ["addMomoMediaTag", "getMomoMediaPreviewUrl", "veroxa_add_momo_media_tag_v1"],
  [
    "createMomoContentDraft",
    "createMomoPlatformVariant",
    "veroxa_create_manual_content_draft_v1",
  ],
  [
    "createMomoPlatformVariant",
    "requestMomoApproval",
    "veroxa_create_manual_variant_v1",
  ],
  [
    "reviseMomoReportDraft",
    "createMomoWorkItem",
    "veroxa_revise_momo_report_draft_v1",
  ],
  [
    "transitionMomoAlert",
    "startMomoRecoveryRun",
    "veroxa_transition_momo_alert_v1",
  ],
  [
    "scheduleMomoVariant",
    "queueMomoPublication",
    "veroxa_schedule_momo_variant_v1",
  ],
] as const) {
  const body = functionBody(name, nextName);
  must(Boolean(body), `Sites data adapter function is missing: ${name}`);
  must(
    body.includes(rpc),
    `${name} must use the transactional ${rpc} contract`,
  );
  must(
    !body.includes('.from("'),
    `${name} must not bypass its transactional RPC`,
  );
}

must(
  !data.includes('.from("veroxa_confirmations").insert'),
  "Client confirmations must use the subject-validating RPC",
);
must(
  !data.includes('.from("veroxa_readiness_dimensions").update'),
  "Readiness cannot be directly marked verified from Sites",
);
must(
  !data.includes('.from("veroxa_provider_connections").update'),
  "Sites cannot directly mark a provider connected",
);
must(
  !data.includes('.from("veroxa_reports").insert'),
  "Sites reports must use server-side Momo-local evidence validation",
);
must(
  !data.includes('.from("veroxa_media_usage").insert'),
  "Sites media reuse must use current rights/review validation",
);
must(
  !data.includes('.from("veroxa_publish_queue").insert'),
  "Sites publication queueing must use approval/provider/calendar validation",
);
must(
  !data.includes('.from("veroxa_restaurant_contacts").insert'),
  "Sites contact creation must use the real-owner server contract",
);
must(
  !data.includes('.from("veroxa_restaurant_contacts").update'),
  "Sites contact corrections must use the atomic real-owner server contract",
);
must(
  !data.includes('rpc("veroxa_save_momo_contact_prefill_v1"'),
  "Sites must not expose the Team contact-prefill RPC",
);
must(
  !data.includes('.from("veroxa_media_tags").upsert'),
  "Sites media tagging must preserve provenance through the protected server contract",
);
must(
  !data.includes('.from("veroxa_media_asset_tags").upsert'),
  "Sites media links must preserve provenance through the protected server contract",
);
must(
  !data.includes('.from("veroxa_content_variants").insert'),
  "Sites manual variants must use the actor-bound provenance contract",
);
must(
  !data.includes('.from("veroxa_ai_jobs").insert'),
  "Sites AI preparation must use the server-side fail-closed contract",
);
must(
  !data.includes('rpc("veroxa_create_truth_revision_v1"'),
  "Sites must not retain the revoked legacy single-field truth RPC",
);
must(
  ui.includes("momoLocalDate(event.occurred_at)"),
  "Report preview dates must be interpreted in America/Chicago",
);
must(
  ui.includes('["facebook_publish", "instagram_publish"]'),
  "Meta preflight must cover Facebook and Instagram independently",
);
must(
  ui.includes("Revoke future media use"),
  "Owner media rights must have an immediate revocation path",
);
must(
  ui.includes("Reject direction"),
  "Owner content decisions must include a non-confirmation path",
);
must(
  ui.includes("Withdraw profile approval"),
  "Owner presence confirmation must have an audited withdrawal path",
);
must(
  ui.includes("Approve withdrawal") || ownerAuthorityRequestOnly,
  "Team review must preserve an audited owner-presence withdrawal boundary",
);
must(
  ui.includes("externalEvidenceWorkTypes"),
  "Provider-facing work and recovery must remain Team-only without source-backed evidence",
);
must(
  ui.includes("team_only_pending_provider_evidence"),
  "Provider-facing completion must preserve its report-evidence boundary",
);
must(
  ui.includes("Start due retry"),
  "Retrying work must re-enter an auditable in-progress attempt only when due",
);
must(
  ui.includes("Save report revision"),
  "Changes-requested reports must have a validated revision lifecycle",
);
must(
  ui.includes("Alert acknowledged with Team evidence"),
  "Manual monitoring alerts must have an audited acknowledgement lifecycle",
);

for (const marker of [
  "fieldKey: string",
  "momoTruthFieldSupportsSensitiveClaim",
  "momoTruthValueSupportsSensitiveClaim",
  "validateMomoPlatformVariantCaption",
  "unsupported_sensitive_claim",
]) {
  must(
    manualCycle.includes(marker),
    `Manual content claim gate missing: ${marker}`,
  );
}
for (const marker of [
  "normalizedMomoHttpsUrl",
  "momoMediaIsCurrentlyUsable",
  "momoConnectionIsCurrentlyEligible",
  "momoCalendarEntryIsCurrentApproved",
  "MOMO_MANUAL_REPORT_NARRATIVES",
  "resolveLatestMomoPresenceConfirmation",
  "momoContentSelectionsAreCurrent",
]) {
  must(
    operatingGates.includes(marker),
    `Behavioral operating gate missing: ${marker}`,
  );
  must(
    gateTests.includes(marker),
    `Behavioral operating gate fixture missing: ${marker}`,
  );
}
for (const marker of [
  "never invents content or variant approval",
  "rejects malformed calendar rows",
  "drops rows whose status is absent",
  "ignores provider and technical-readiness blocks entirely",
]) {
  must(
    hydrationTests.includes(marker),
    `Client snapshot fail-closed fixture missing: ${marker}`,
  );
}

const clientHydrationStart = data.indexOf(
  "export function hydrateMomoClientSnapshot",
);
const clientHydrationEnd = data.indexOf(
  "export async function loadMomoWorkspaceData",
  clientHydrationStart,
);
const clientHydration =
  clientHydrationStart >= 0
    ? data.slice(
        clientHydrationStart,
        clientHydrationEnd >= 0 ? clientHydrationEnd : data.length,
      )
    : "";
must(Boolean(clientHydration), "Client snapshot hydration boundary is missing");
must(
  !clientHydration.includes("raw.connections"),
  "The legacy workspace hydrator must not expose provider connection internals to Client routes",
);
must(
  !clientHydration.includes("raw.readiness"),
  "The legacy workspace hydrator must not expose technical readiness internals to Client routes",
);

// A Team review is evidence only after the private media has actually decoded
// in the browser and the reviewer explicitly confirms the visual inspection.
for (const marker of [
  "export function momoMediaReviewCanSave",
  "input.previewRendered",
  "input.inspectionConfirmed",
  "input.notes.trim().length < 10",
]) {
  must(
    mediaGuidance.includes(marker),
    `Rendered-preview review gate missing: ${marker}`,
  );
}
must(
  ui.includes("momoMediaReviewCanSave"),
  "Team media review must consume the rendered-preview evidence gate",
);
mustMatch(
  ui,
  /onLoadedData=\{\(\) => setPreviewRendered\(true\)\}/,
  "Team video review must wait for successful rendering",
);
mustMatch(
  ui,
  /onLoad=\{\(\) => setPreviewRendered\(true\)\}/,
  "Team image review must wait for successful decoding",
);
must(
  ui.includes("inspectionConfirmed"),
  "Team media review must require an explicit inspection attestation",
);

// The Client handoff records both current-offering association and owner authority
// before the upload-session RPC may create confirmed platform-scoped rights.
must(oneStepClientUpload, "Sites must keep the one-step Client upload handoff.");
for (const marker of [
  "MOMO_CLIENT_UPLOAD_SCOPE",
  'restaurantAssociation: "represents_current_restaurant_offering"',
  'associationNote: "Authenticated restaurant uploader attested that this image depicts a current restaurant offering."',
  "newestRestaurantContentEligible",
  "newestWorkflow.rightsConfirmed",
  "rightsAttested: uploadAttested",
  "media_rights_attestation_required",
  "I confirm I own this image or have permission to provide it, and that it depicts a current offering from {restaurantName}, for Instagram, Facebook, and Google Business content preparation",
  "This attestation applies only to this upload and does not authorize posting or connect any account",
  "Nothing is scheduled, posted, or connected from this screen.",
]) {
  must(
    contains(clientUi, marker),
    `One-step Client rights handoff is missing its fail-closed marker: ${marker}`,
  );
}
for (const marker of [
  "MomoClientMediaCurrentOfferingAuthorityError",
  'media_current_offering_owner_authority_required',
  'begun.error?.code === "22023"',
  'begun.error.message === "invalid_media_upload_session_request"',
  "requestCanOnlyFailSharedValidationForOwnerAuthority",
  "!input.expiresAt",
]) {
  must(
    clientData.includes(marker),
    `Client upload authority translation is missing its exact fail-closed marker: ${marker}`,
  );
}
for (const marker of [
  "MEDIA_UPLOAD_OWNER_AUTHORITY_MESSAGE",
  "No image was saved.",
  "verified restaurant-owner account",
  "ask Team Faraz to complete owner verification",
]) {
  must(
    clientUi.includes(marker),
    `Client upload authority copy is missing its truthful marker: ${marker}`,
  );
}
mustMatch(
  clientData,
  /begun\.error\?\.code === "22023"[\s\S]*?begun\.error\.message === "invalid_media_upload_session_request"[\s\S]*?"represents_current_restaurant_offering"[\s\S]*?requestCanOnlyFailSharedValidationForOwnerAuthority[\s\S]*?MomoClientMediaCurrentOfferingAuthorityError/,
  "Client authority translation must require the exact shared rejection, current-offering association, and unambiguous local predicates",
);
mustMatch(
  clientUi,
  /error instanceof MomoClientMediaCurrentOfferingAuthorityError[\s\S]*?MEDIA_UPLOAD_OWNER_AUTHORITY_MESSAGE[\s\S]*?error instanceof MomoClientMediaUploadRetryError[\s\S]*?MEDIA_UPLOAD_RETRY_MESSAGE/,
  "Client authority refusal must remain distinct from the durable-upload retry path",
);
for (const [source, marker] of [
  [clientUi, "Confirm all restaurant details"],
  [clientData, '"veroxa_owner_confirm_all_truth_v2"'],
  [data, 'rpc("veroxa_momo_ready_review_status_v3"'],
  [data, '"veroxa_decide_momo_ready_package_v4"'],
  [ui, "Approve for scheduled posting"],
  [ui, "Required rejection reason for Veroxa"],
  [ui, "Open original & Veroxa versions"],
  [ui, "replacement revision queued"],
  [ownerReadyV3Migration, "active_real_owner_client_required"],
  [ownerReadyV3Migration, "complete_truth_profile_changed_refresh_required"],
  [ownerReadyV3Migration, "lock table public.veroxa_restaurant_truth_fields"],
  [ownerReadyV3Migration, "momo_ready_rejection_reason_required_v3"],
  [ownerReadyV3Migration, "approved_pending_schedule_configuration"],
  [veroxaReadyV4Migration, "pg_advisory_xact_lock"],
  [veroxaReadyV4Migration, "momo_ready_images_v4"],
  [veroxaReadyV4Migration, "momo_ready_revision_requests_v4"],
  [veroxaReadyV4Migration, "veroxa_decide_momo_ready_package_v4"],
  [mediaLifecycleEdge, "veroxa_start_momo_media_ai_provider_v2"],
  [ownerReadyV3Tests, "the complete truth action is real-owner-only and transactional"],
  [ownerReadyV3Tests, "rejection is reasoned feedback and does not call the destructive v2 path"],
  [veroxaReadyV4Tests, "restaurant all-details confirmation is atomic and the single-field bypass is revoked"],
  [veroxaReadyV4Tests, "typed rejection creates a new immutable revision and is prompt-injection bounded"],
] as const) {
  must(
    contains(source, marker),
    `Momo owner/Ready v3 operating contract is missing: ${marker}`,
  );
}
mustMatch(
  clientUi,
  /This is not a Team Veroxa\s+confirmation step/u,
  "Restaurant truth confirmation must remain outside Team Veroxa authority",
);
must(
  !veroxaReadyV4Migration.includes(
    "lock table public.veroxa_restaurant_truth_fields",
  ),
  "Ready v4 must use restaurant-scoped advisory locking instead of a relation-wide truth lock",
);
must(
  clientData.includes("input.rightsAttested !== true") &&
    clientData.includes('throw new Error("media_rights_attestation_required")'),
  "Client media registration must reject missing owner attestation before storage",
);
mustMatch(
  clientData,
  /if \(input\.rightsAttested !== true\) \{[\s\S]*?throw new Error\("media_rights_attestation_required"\)[\s\S]*?input\.restaurantAssociation !==[\s\S]*?"represents_current_restaurant_offering"[\s\S]*?if \(input\.expiresAt\)[\s\S]*?const scopeValid[\s\S]*?"veroxa_begin_supported_media_upload_v2"[\s\S]*?\.from\("restaurant-media"\)[\s\S]*?\.upload/,
  "Automatic Ready authority must be enforced before Client storage upload",
);
mustMatch(
  clientUi,
  /type="checkbox"[\s\S]{0,300}?checked=\{[\s\S]{0,300}?uploadAttested[\s\S]{0,300}?attestedFileToken === selectedFileToken[\s\S]{0,400}?required[\s\S]*?current offering from \{restaurantName\}[\s\S]*?Instagram, Facebook, and Google Business content preparation/,
  "The one-step Client UI must expose one file-bound required rights and current-offering attestation",
);

// Ready is a current-state computation: exact source lineage, owner scope,
// evidence class, write lock, review state, and a rendered derivative all gate it.
for (const marker of [
  'input.sourceKind === "owner_asset"',
  "input.sourceAssetId === input.assetId",
  "input.sourceKey === input.assetId",
  "input.sourceContentSha256 === input.assetContentSha256",
  "input.usageScope.includes(input.intendedUse)",
  "input.renditionEvidenceClass === input.rightsEvidenceClass",
  'input.renditionStatus === "ready"',
  "input.externalWriteAllowed === false",
]) {
  must(
    mediaGuidance.includes(marker),
    `Current rendition eligibility gate missing: ${marker}`,
  );
}
must(
  teamMediaUi.includes("momoRenditionMatchesCurrentEvidence"),
  "Team Ready must re-check current rendition evidence",
);
must(
  teamMediaUi.includes("renderedRenditionId === currentRendition.id"),
  "Team Ready must require the current derivative to render successfully",
);
mustMatch(
  teamMediaUi,
  /await persistMomoImageRendition\([\s\S]*?if \(asset\) await onWorkspaceRefresh\?\.\(\);/,
  "A real rendition save must refresh the authoritative parent workspace before Ready is evaluated",
);
const mediaPanelStart = ui.indexOf("function MediaPanel");
const teamReadOnlyStart = ui.indexOf(
  "function TeamAutomaticPreparationReadOnly",
  mediaPanelStart,
);
const teamReadOnlyEnd = ui.indexOf(
  "type MomoContentPreparationState",
  teamReadOnlyStart,
);
must(
  mediaPanelStart >= 0 && teamReadOnlyStart > mediaPanelStart &&
    teamReadOnlyEnd > teamReadOnlyStart,
  "The Team pre-Ready read-only boundary is missing",
);
const teamReadOnlySurface =
  teamReadOnlyStart >= 0 && teamReadOnlyEnd > teamReadOnlyStart
    ? ui.slice(teamReadOnlyStart, teamReadOnlyEnd)
    : "";
must(
  teamReadOnlySurface.includes("read-only before Ready") &&
    !/<(?:button|form)|onClick=/u.test(teamReadOnlySurface),
  "Team must have no pre-Ready media upload or recovery control",
);
must(
  !data.includes("veroxa_apply_momo_media_upload_instruction_v1") &&
    !data.includes("retryMomoMediaVerification"),
  "Team pre-Ready saved-instruction and verification adapters must stay removed",
);
must(
  ui.includes("readyPackage.source_storage_path") &&
    ui.includes("readyImageVersions.map") &&
    ui.includes("image.storage_path") &&
    contains(clientUi, "confirm permission and restaurant association"),
  "Team Ready comparison must retain exact source lineage while the Client surface stays implementation-safe",
);
const readyCardStart = ui.indexOf("function VeroxaReadyPackageCard");
const readyCardEnd = ui.indexOf("function ContentPanel", readyCardStart + 1);
must(
  readyCardStart >= 0 && readyCardEnd > readyCardStart,
  "The v36 Veroxa Ready card boundary is missing",
);
const readyCard =
  readyCardStart >= 0 && readyCardEnd > readyCardStart
    ? ui.slice(readyCardStart, readyCardEnd)
    : "";
must(
  !/scheduled_for|scheduledFor|ready_to_post|getMomoReadyPackageStatus/.test(
    readyCard,
  ),
  "The active v36 Ready card must not inherit legacy scheduling or approval semantics",
);
for (const marker of [
  "Open original & Veroxa versions",
  "Original and Veroxa edited images",
  "Changes Veroxa made",
  "MOMO_READY_MEDIA_CHANGE_SUMMARY",
  "SEO changes Veroxa made",
  "readyPackage.output_payload.seoPhrases.map",
  "readyPackage.output_payload.hashtags.map",
  "readyPackage.output_payload.altText",
]) {
  must(
    readyCard.includes(marker),
    `The active Ready card is missing its outcome-only review marker: ${marker}`,
  );
}
for (const marker of [
  "Media visual assessment",
  "Immutable audit evidence",
  "packageRun.model",
  "packageRun.prompt_version",
]) {
  must(
    !readyCard.includes(marker),
    `The active Ready card must keep backend process detail hidden: ${marker}`,
  );
}

for (const marker of [
  "data.exceptionIncidentsV2 ?? []",
  'item.status === "open"',
  'run.decision_mode === "automation_policy_v2"',
  "data.veroxaReadyPackagesV2 ?? []",
  "new Set(identityLinks.map((item) => item.identity_id)).size",
  "latestAutomationRunByIdentity.get(item.identity_id)?.id === item.content_ai_run_id",
  "openProviderReviewIncidentIds",
  "attentionToneRank",
  ".slice(0, 5)",
]) {
  must(
    teamSummary.includes(marker),
    `The Team home summary is missing its v36 exception/readiness boundary: ${marker}`,
  );
}

// Both roles need a plainly labelled escape hatch; account avatars alone are
// navigation, not a discoverable sign-out control.
mustMatch(
  clientUi,
  /className="client-sign-out"[\s\S]*?onClick=\{signOut\}[\s\S]*?>\s*Sign out\s*<\/button>/,
  "Client desktop must expose an explicit sign-out action",
);
mustMatch(
  clientUi,
  /className="client-more-sign-out"[\s\S]*?onClick=\{signOut\}[\s\S]*?>\s*Sign out of Veroxa\s*<\/button>/,
  "Client mobile navigation must expose an explicit sign-out action",
);
mustMatch(
  page,
  /className="top-sign-out"[\s\S]*?handleSignOut\(\)[\s\S]*?Sign out/,
  "Team desktop must expose an explicit sign-out action",
);
mustMatch(
  page,
  /className="team-mobile-sign-out"[\s\S]*?handleSignOut\(\)[\s\S]*?Sign out/,
  "Team mobile navigation must expose an explicit sign-out action",
);

// Client Ready data comes from a minimal tenant-scoped projection. The broad
// snapshot cannot mint rendition readiness, and malformed projection rows clear it.
for (const marker of [
  "mediaReadbackAvailable: false",
  "renditionStatus: null",
  "export function mergeMomoClientMediaReadback",
  "knownAssetIds.has(assetId)",
  "pathParts[1] === restaurantId",
  'rpc("veroxa_momo_client_media_status_v1"',
]) {
  must(
    clientData.includes(marker),
    `Client media projection boundary missing: ${marker}`,
  );
}
for (const marker of [
  "security definer",
  "set search_path = ''",
  "veroxa_current_user_has_active_restaurant(target_restaurant_id)",
  "rights.evidence_class = caller_evidence_class",
  "review.is_current",
  "review.status = 'approved'",
  "review.public_use_approved",
  "rendition.source_kind = 'owner_asset'",
  "rendition.source_key = asset.id::text",
  "rendition.source_content_sha256 = asset.content_sha256",
  "rights.usage_scope ? rendition.intended_use",
  "rendition.output_hash_attested_at is not null",
  "not rendition.external_write_allowed",
  "object.version = rendition.storage_object_version",
  "public.veroxa_momo_client_can_read_rendition_v1(name)",
  "from public, anon, authenticated, service_role",
  "to authenticated",
]) {
  must(
    clientMediaProjection.includes(marker),
    `Tenant-safe Client rendition projection missing: ${marker}`,
  );
}
for (const privateKey of ["contentSha256", "recipe", "renditionId"]) {
  must(
    !clientMediaProjection.includes(`'${privateKey}'`),
    `Client rendition projection exposes Team-only field: ${privateKey}`,
  );
}
for (const marker of [
  "alter table public.%I force row level security",
  "revoke all privileges on table public.%I from public, anon, authenticated, service_role",
  "public.veroxa_run_momo_readiness_gate_v1(uuid)",
  "public.veroxa_record_momo_no_go_v1(uuid,uuid,text,boolean)",
  "public.veroxa_run_momo_preconnection_gate_v1(uuid)",
  "from public, anon, service_role",
]) {
  must(
    clientMediaProjection.includes(marker),
    `Forward-only migration hardening missing: ${marker}`,
  );
}
must(
  !/grant[\s\S]{0,400}\bto service_role\b/i.test(clientMediaProjection),
  "Forward-only migration must not restore a direct service-role table or function grant",
);
for (const fixture of [
  "Team review cannot be saved from a signed URL alone",
  "Team rendition eligibility follows current lineage, scope, evidence, and write lock",
  "Client rendition projection exposes only a fail-closed per-asset Ready status",
  "Forward migration removes legacy broad table and readiness privileges",
  "Client readback merge is the only path to Ready and rejects malformed or conflicting rows",
  "Client v3 readback accepts only sanitized coherent pipeline states",
  "File, scope, expiry, and completed upload must invalidate the prior rights attestation",
]) {
  const fixtureSatisfied =
    mediaGuidanceTests.toLowerCase().includes(fixture.toLowerCase()) ||
    (fixture ===
      "File, scope, expiry, and completed upload must invalidate the prior rights attestation" &&
      oneStepClientUpload &&
      /const chooseFile = async[\s\S]*?setUploadAttested\(false\)/.test(clientUi) &&
      /const finishUploadOutcome =[\s\S]*?setUploadAttested\(false\)[\s\S]*?setUploadAttested\(false\)/.test(clientUi) &&
      clientUi.includes("rightsAttested: uploadAttested") &&
      mediaGuidanceTests.includes("MOMO_CLIENT_UPLOAD_SCOPE") &&
      mediaGuidanceTests.includes("fails closed for future, expired, malformed, or revoked rights") &&
      mediaGuidanceTests.includes("explicitly attest rights and current-offering association before upload"));
  must(
    fixtureSatisfied,
    `Executable media safety fixture missing: ${fixture}`,
  );
}

for (const fixture of [
  "Team v2 reads are scoped to open incidents, unscheduled Ready, and active legacy jobs",
  "Team media is read-only before Ready and has no upload or recovery controls",
  "Client copy presents safe outcomes without internal processing details",
]) {
  must(
    v2TeamSurfaceTests.includes(fixture),
    `Executable v36 Team/Client fixture missing: ${fixture}`,
  );
}
for (const fixture of [
  "v2 pending_review means automatic finalization, never Team review",
  "canonical and duplicate cards share Ready while naming the concrete rights-bearing source",
  "v2 UI fails closed when Ready points at a different source or an incident is open",
  "connected-platform workflow requires exact profile plus canonical Ready proof",
]) {
  must(
    v2AssetPipelineTests.includes(fixture),
    `Executable v36 pipeline fixture missing: ${fixture}`,
  );
}
for (const fixture of [
  "only unresolved consolidated v2 incidents create media or content attention",
  "raw provider and routine media rows cannot overstate readiness or create an exception",
  "v2 completion is Veroxa Ready without treating legacy scheduled rows as current",
  "exact duplicate uploads count as one identity and only its latest run can be Ready",
  "automatic retry stays read-only while only a terminal coordinator failure reaches Team attention",
  "an automatic retry never becomes a Team task or outranks an urgent alert",
  "an exact provider-review incident link deduplicates beyond 200 identity rows",
  "a missing or resolved provider-review incident keeps generic terminal truth",
  "severity and recency sorting preserves urgent items before top-five truncation",
  "restaurant setup requires the exact current canonical 18-field set",
]) {
  must(
    teamSummaryTests.includes(fixture),
    `Executable v36 Team summary fixture missing: ${fixture}`,
  );
}
for (const marker of [
  "momoCanonicalOwnerTruthCompletion",
  "currentFields.length === MOMO_OWNER_TRUTH_FIELD_INPUTS.length",
  "momoConnectedPlatformWorkflowAvailable",
]) {
  must(
    operatingGates.includes(marker),
    `Exact owner-truth/platform deferral gate missing: ${marker}`,
  );
}
for (const marker of [
  "veroxa_momo_team_platform_workflow_gate_v1",
  "parseMomoTeamPlatformWorkflowGate",
  "teamPlatformWorkflowGate",
]) {
  must(
    data.includes(marker),
    `Server-owned Team platform gate readback missing: ${marker}`,
  );
}
must(
  !operatingGates.includes("momoHasCanonicalUploadReadyProof") &&
    operatingGates.includes("teamPlatformWorkflowGate") &&
    uploadReadyStatusBridgeMigration.includes(
      "momo_team_platform_workflow_gate_v1",
    ) &&
    uploadReadyStatusBridgeMigration.includes(
      "momo_client_owned_profile_locks_v1",
    ),
  "Connected-platform authority must come only from the tenant-bound durable server gate",
);
must(
  (ui.match(/momoConnectedPlatformWorkflowAvailable\(data\)/gu) ?? [])
    .length >= 3 &&
    ui.includes("Connected platforms stay deferred") &&
    ui.includes("platformConnectionGateComplete"),
  "Profile, connections, and readiness surfaces must share the exact profile plus Ready proof gate",
);
for (const marker of [
  "processing selects one deterministic current exact link and never unions or copies rights",
  "duplicateRightsCombined', false",
  "materialize_veroxa_ready",
  "externalWriteAllowed', false",
]) {
  must(
    v2UploadContractTests.includes(marker),
    `Executable v36 lineage fixture missing: ${marker}`,
  );
}

for (const marker of [
  "status: input.status",
  'status: "pending"',
  'status: "queued"',
]) {
  must(data.includes(marker), `Sites write status contract missing: ${marker}`);
}

if (failures.length) {
  console.error(
    "Sites Momo operating contract failed:\n" +
      failures.map((failure) => `- ${failure}`).join("\n"),
  );
  process.exit(1);
}

console.log("Sites Momo operating contract passed.");
