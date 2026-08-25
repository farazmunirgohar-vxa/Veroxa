import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { filterMomoRoutineAiJobs } from "../app/momo-data.ts";

test("Team v2 reads are scoped to open incidents, unscheduled Ready, and active legacy jobs", async () => {
  const [data, migration] = await Promise.all([
    readFile(new URL("../app/momo-data.ts", import.meta.url), "utf8"),
    readFile(new URL("../supabase/migrations/20260802063124_momo_upload_veroxa_ready_v2.sql", import.meta.url), "utf8"),
  ]);

  assert.match(migration, /create table public\.veroxa_momo_exception_incidents_v2/);
  assert.match(migration, /status text not null default 'open' check \(status in \('open','resolved'\)\)/);
  assert.match(migration, /create table public\.veroxa_momo_ready_packages_v2[\s\S]*?status text not null check \(status = 'veroxa_ready'\)[\s\S]*?external_write_allowed boolean not null default false check \(not external_write_allowed\)/);
  assert.match(migration, /create table public\.veroxa_momo_ready_variants_v2[\s\S]*?unique \(ready_package_id, platform\)/);
  assert.doesNotMatch(migration.match(/create table public\.veroxa_momo_ready_packages_v2[\s\S]*?create table public\.veroxa_momo_ready_variants_v2/)?.[0] || "", /scheduled_for|timezone|publish/i);

  assert.match(data, /table: "veroxa_momo_exception_incidents_v2"[\s\S]{0,900}equals: \{ status: "open", external_write_allowed: false \}/);
  assert.match(data, /table: "veroxa_momo_media_asset_identity_links_v2"[\s\S]{0,900}limit: 200/);
  assert.match(data, /table: "veroxa_momo_exception_events_v2"[\s\S]{0,900}limit: 200/);
  assert.match(data, /table: "veroxa_momo_ready_packages_v2"[\s\S]{0,1300}equals: \{ status: "veroxa_ready", external_write_allowed: false \}/);
  assert.match(data, /table: "veroxa_momo_ready_variants_v2"[\s\S]{0,700}equals: \{ status: "veroxa_ready", external_write_allowed: false \}/);
  assert.match(data, /table: "veroxa_ai_jobs"[\s\S]{0,800}isNull: \["superseded_by_job_id", "superseded_at"\]/, "superseded legacy jobs must be history, not routine readback");
  assert.match(data, /for \(const column of nullColumns\) query = query\.is\(column, null\)/);
});

test("routine AI job filtering retires only orphan media subjects", () => {
  const active = {
    id: "active", status: "queued", subject_type: "media_asset",
    subject_id: "asset-live", superseded_by_job_id: null,
    superseded_at: null,
  };
  const jobs = [
    active,
    { ...active, id: "orphan", subject_id: "asset-missing" },
    { ...active, id: "cancelled", status: "cancelled" },
    { ...active, id: "superseded", superseded_at: "2026-08-13T00:00:00Z" },
    {
      ...active,
      id: "non-media",
      subject_type: "content_item",
      subject_id: "content-not-loaded-in-media-query",
    },
  ];
  assert.deepEqual(
    filterMomoRoutineAiJobs(jobs, [{ id: "asset-live" }]).map((job) => job.id),
    ["active", "non-media"],
  );
});

test("Team media supports assessment-only recognition and owns saved-instruction recovery", async () => {
  const [center, data, clientData, processorMigration, processorFix] = await Promise.all([
    readFile(new URL("../app/momo-operating-center.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/momo-data.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/momo-client-data.ts", import.meta.url), "utf8"),
    readFile(new URL("../supabase/migrations/20260809231409_momo_media_instruction_team_processing_v1.sql", import.meta.url), "utf8"),
    readFile(new URL("../supabase/migrations/20260809232154_momo_media_instruction_team_processor_fix_v1.sql", import.meta.url), "utf8"),
  ]);
  const media = center.slice(center.indexOf("function MediaPanel"), center.indexOf("type MomoContentPreparationState"));
  const teamIntake = center.slice(center.indexOf("function TeamPrivateAssessmentIntake"), center.indexOf("type MomoContentPreparationState"));
  const content = center.slice(center.indexOf("function ContentPanel"), center.indexOf("function PendingContentConfirmationCard"));
  const ready = center.slice(center.indexOf("function VeroxaReadyPackageCard"), center.indexOf("function ContentPanel"));
  const teamUpload = clientData.slice(clientData.indexOf("export async function uploadMomoTeamPrivateMedia"), clientData.indexOf("export async function retryMomoClientMediaVerification"));

  assert.match(media, /EXCEPTION-ONLY QUEUE/);
  assert.match(media, /<TeamPrivateAssessmentIntake/);
  assert.match(teamIntake, /Recognize and tag a food image/);
  assert.match(teamIntake, /uploadMomoTeamPrivateMedia/);
  assert.doesNotMatch(teamIntake, /Instagram|Facebook|Google Business Profile|Private preparation scope/);
  assert.match(teamIntake, /outcome\.assessment\.assessment/);
  assert.match(teamIntake, /assessment\.tags\.map/);
  assert.match(teamIntake, /assessment-only[\s\S]{0,260}cannot claim a current \{restaurantName\} offering[\s\S]{0,160}become Ready/);
  assert.doesNotMatch(teamIntake, /represents_current_restaurant_offering|recordMomoMediaRestaurantAssociation/);
  assert.match(clientData, /export async function uploadMomoTeamPrivateMedia[\s\S]{0,700}usageScope: \[MOMO_TEAM_PRIVATE_MEDIA_SCOPE\][\s\S]{0,400}registrationRpc: "veroxa_register_team_private_media_v1"[\s\S]{0,120}skipAssociation: true/);
  assert.match(teamUpload, /const teamClient = getVeroxaSupabase\(\);[\s\S]*?if \(!teamClient\) throw new Error\("configuration_unavailable"\)/);
  assert.doesNotMatch(teamUpload, /requiredClient|configureMomoClient/);
  assert.match(media, /openIncidents\.map\(\(incident\)/);
  assert.match(media, /Media history & manual recovery/);
  assert.match(media, /<MediaAssetCard asset=\{recoveryAsset\}/, "manual media recovery must remain reachable for the selected exception source");
  assert.match(media, /latestEvent[\s\S]{0,500}event\.source_asset_id/);
  assert.match(media, /setRecoveryAssetId\(sourceAssetId\)/, "recovery must open the immutable exception source, not assume canonical bytes own the selected rights");
  assert.match(center, /role === "team" && intakeInstruction[\s\S]{0,500}Apply saved upload instruction/, "Only Team may apply the immutable upload instruction");
  assert.match(data, /"veroxa_apply_momo_media_upload_instruction_v1"/);
  assert.match(data, /"awaiting_private_assessment"[\s\S]{0,220}media_instruction_awaiting_private_assessment/);
  assert.match(data, /"needs_restaurant_fact_or_permission"[\s\S]{0,220}media_instruction_needs_restaurant_fact_or_permission/);
  assert.match(processorMigration, /revoke all on function public\.veroxa_register_momo_media_v2\([\s\S]{0,180}from public, anon, authenticated, service_role;/);
  assert.doesNotMatch(clientData, /"veroxa_register_momo_media_v2"/, "Browser code must not retain the legacy registration bypass");
  assert.match(processorFix, /association_id,[\s\S]{0,80}instruction_submitted_by,[\s\S]{0,80}instruction_evidence_class,[\s\S]{0,80}applied_by/);
  assert.doesNotMatch(processorFix, /association_id,\s*association_id,/);

  assert.match(content, /const attentionCount =\s*role === "team"[\s\S]{0,260}\?\s*openIncidents\.length \+ pendingReadyReviews\.length/);
  assert.doesNotMatch(content, /\? legacyReviewRuns\.length|\? legacyFailedRuns\.length/);
  assert.match(content, /EXCEPTION-ONLY QUEUE/);
  assert.match(content, /READY REVIEW QUEUE/);
  assert.match(content, /Approve the exact package for scheduling or reject it with\s+a typed reason for Veroxa\. No external action happens\s+here\./);
  assert.match(content, /Legacy v1 history & manual recovery/);
  assert.match(content, /legacyReviewRuns\.map\(\(item\) =>\s*\(?\s*<ContentPackageReviewCard/);

  assert.match(ready, /Veroxa Ready · Team decision required/);
  assert.match(ready, /Copy and download remain unavailable until the exact current package\s+is approved for scheduling/);
  assert.match(ready, /No schedule · no posting/);
  assert.doesNotMatch(ready, /scheduled_for|scheduledFor|ready_to_post|getMomoReadyPackageStatus/);
  assert.match(ready, /external writes\s+disabled/);
  assert.match(ready, /aria-label="Original and Veroxa edited images"/);
  assert.match(ready, /aria-label="Changes Veroxa made"/);
  assert.doesNotMatch(ready, /selected processing upload|rights record|Immutable audit evidence|Model \{|prompt \{/);
});

test("acceptance portal headings resolve the active restaurant instead of exposing Momo-only labels", async () => {
  const [page, clientPortal, operating, browserAccess, serverAccess] = await Promise.all([
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/momo-client-portal.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/momo-operating-center.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/veroxa-supabase.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/veroxa-supabase-server.ts", import.meta.url), "utf8"),
  ]);

  for (const accessSource of [browserAccess, serverAccess]) {
    assert.match(accessSource, /veroxa_restaurants!inner\(name,status\)/);
    assert.match(accessSource, /restaurantName: restaurant\.name\.trim\(\)/);
  }
  assert.match(page, /const restaurantName = access\.status === "authenticated" \? access\.value\.restaurantName/);
  assert.match(page, /<strong>\{restaurantName\}<\/strong><small>Upload → Veroxa Ready → Team decision/);
  assert.match(clientPortal, /aria-label=\{`Secure \$\{restaurantName\} client portal`\}/);
  assert.match(clientPortal, /title=\{`\$\{restaurantName\} workspace`\}/);
  assert.match(operating, /<MomoIntro\s+eyebrow=\{restaurantName\.toLocaleUpperCase\("en-US"\)\}[\s\S]{0,100}title="Media"/);
  assert.match(operating, /<MomoIntro\s+eyebrow=\{restaurantName\.toLocaleUpperCase\("en-US"\)\}[\s\S]{0,100}title="Content"/);
  assert.match(operating, /<h2>Validated \{restaurantName\} packages<\/h2>/);
  assert.match(operating, /const tenantCopy = \(value: string\)[\s\S]*?replaceAll\("Momo", restaurantName\)/, "Static Team summary copy must resolve to the active restaurant before rendering");
  const operatingAcceptance = [
    operating.slice(operating.indexOf("function DashboardPanel"), operating.indexOf("const requestErrorMessage")),
    operating.slice(operating.indexOf("function MediaPanel"), operating.indexOf("type MomoContentPreparationState")),
    operating.slice(operating.indexOf("function ContentPanel"), operating.indexOf("function PendingContentConfirmationCard")),
  ].join("\n");
  for (const source of [page, clientPortal, operatingAcceptance]) {
    assert.doesNotMatch(source, /eyebrow="MOMO’S HOUSE(?: SAN ANTONIO)?"/, "Acceptance headings must not be hardcoded to Momo");
  }
});

test("Client copy presents safe outcomes without internal processing details", async () => {
  const [portal, data] = await Promise.all([
    readFile(new URL("../app/momo-client-portal.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/momo-client-data.ts", import.meta.url), "utf8"),
  ]);
  assert.match(portal, /Identical bytes reused only the private visual assessment/);
  assert.match(portal, /Permission and restaurant\s+association remain separate for this upload/);
  assert.match(portal, /v2AttentionReasons\s*\.map\(\(reason\) => clientAttentionMessage\[reason\]\)/);
  assert.match(portal, /pipelineStatus === "veroxa_ready"\s*&&[\s\S]*?workflow\.rightsConfirmed\s*&&\s*restaurantContentEligible/);
  assert.match(portal, /exact image bytes[\s\S]*?duplicate upload and asset record\s+for this restaurant[\s\S]*?SHA-256 hash[\s\S]*?audit evidence remain stored/);
  assert.match(portal, /item\.privateAssessmentStatus === null[\s\S]*?You do not need to\s+start or retry anything/);
  assert.match(portal, /verificationPending[\s\S]*?saved and queued for secure recovery[\s\S]*?confirming its recovery status[\s\S]*?You do not need to retry or upload another copy/, "A saved upload whose verification was interrupted must remain queued without inventing a Team exception receipt");
  assert.doesNotMatch(portal, /Finish verification|Retry verification|Start private assessment|Record final association/);
  assert.doesNotMatch(portal, /retryMomoClientMediaVerification|assessMomoClientMedia|recordMomoMediaRestaurantAssociation/);
  assert.match(portal, /item\.privateAssessmentStatus === "failed"[\s\S]*?Team Faraz\s+exception/);
  assert.match(portal, /newest\?\.privateAssessmentStatus === "failed"\s*\?\s*"Team Faraz owns the assessment exception"/);
  assert.match(portal, /privateAssessmentStatus === "failed"\s*\?\s*"Assessment stopped safely"/);
  assert.doesNotMatch(portal, /Retry private assessment/);
  assert.match(portal, /: !item\.sourceMediaDiscarded \?\s*\(?\s*<div className="momo-warning">[\s\S]*?upload instruction is awaiting Veroxa resolution/);
  assert.match(portal, /!item\.sourceMediaDiscarded\s*&&\s*item\.rightsId[\s\S]*?Withdraw future permission/);
  assert.match(portal, /!newestSourceMediaDiscarded && newestPrepared/);
  assert.doesNotMatch(portal, /Source SHA-256:\s*\{/u);
  assert.match(data, /client\.rpc\("veroxa_momo_client_upload_status_v4"/);
  assert.doesNotMatch(data, /client\.rpc\("veroxa_momo_client_upload_status_v3"/);
  assert.match(data, /pipelineAttentionReasons: effectiveAttentionReasons/);
  assert.match(data, /"veroxa_begin_media_upload_v1"/);
  assert.doesNotMatch(data, /"veroxa_commit_media_upload_v1"/);
  assert.match(data, /finalizeMomoMediaUploadSession/);
  assert.doesNotMatch(data, /"veroxa_register_momo_media_v1"/);
  assert.doesNotMatch(data, /"veroxa_register_momo_media_v3"/);
  assert.match(data, /p_requested_association: input\.restaurantAssociation/);
  assert.doesNotMatch(portal, /\bAI\b|\bautomatic(?:ally)?\b|provider_|content_ai_|canonical identity|processing identity|processing source|exact (?:saved )?bytes|storage record|registration identifier|processing upload/iu);
  assert.doesNotMatch(portal, /processingAssetId\.slice|canonicalAssetId\?\.slice/);
  assert.doesNotMatch(data, /row\.(?:canonical_asset_id|processing_asset_id|ready_package_id|reason_codes|provider_error_code)/u);
});
