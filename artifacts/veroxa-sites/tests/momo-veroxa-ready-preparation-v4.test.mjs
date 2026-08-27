import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [migration, clientData, clientPortal, workspaceData, operatingCenter, mediaCore,
  mediaRoute, contentProvider, dispatchCore, mediaLifecycle, coordinatorRoute,
  coordinatorMigration] =
  await Promise.all([
    readFile(new URL(
      "../supabase/migrations/20260824190000_momo_veroxa_ready_preparation_v4.sql",
      import.meta.url,
    ), "utf8"),
    readFile(new URL("../app/momo-client-data.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/momo-client-portal.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/momo-data.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/momo-operating-center.tsx", import.meta.url), "utf8"),
    readFile(new URL(
      "../app/api/team/media-ai/improve/core.ts",
      import.meta.url,
    ), "utf8"),
    readFile(new URL(
      "../app/api/team/media-ai/improve/route.ts",
      import.meta.url,
    ), "utf8"),
    readFile(new URL(
      "../app/momo-content-ai-provider-request.ts",
      import.meta.url,
    ), "utf8"),
    readFile(new URL(
      "../app/api/internal/momo/content-ai/dispatch/core.ts",
      import.meta.url,
    ), "utf8"),
    readFile(new URL(
      "../supabase/functions/momo-media-ai-lifecycle/index.ts",
      import.meta.url,
    ), "utf8"),
    readFile(new URL(
      "../app/api/internal/momo/upload-ready/route.ts",
      import.meta.url,
    ), "utf8"),
    readFile(new URL(
      "../../../supabase/migrations/20260826210000_momo_durable_upload_ready_coordinator_v1.sql",
      import.meta.url,
    ), "utf8"),
  ]);

test("restaurant all-details confirmation is atomic and the single-field bypass is revoked", () => {
  assert.match(migration, /veroxa_owner_confirm_all_truth_v2/u);
  assert.match(migration, /pg_advisory_xact_lock/u);
  assert.doesNotMatch(
    migration,
    /lock table public\.veroxa_restaurant_truth_fields/u,
  );
  assert.match(
    migration,
    /revoke all on function public\.veroxa_owner_apply_truth_confirmation_v1\([\s\S]*?from public, anon, authenticated, service_role/u,
  );
  assert.match(clientData, /veroxa_owner_confirm_all_truth_v2/u);
  assert.doesNotMatch(clientData, /\.rpc\(["']veroxa_owner_apply_truth_confirmation_v1/u);
});

test("Veroxa Ready shows Team the verified original, all saved finished versions, and edit summary", () => {
  assert.match(migration, /create table veroxa_private\.momo_ready_images_v4/u);
  assert.match(migration, /force row level security/u);
  assert.match(migration, /awaiting_image_preparation/u);
  assert.match(migration, /momo_ready_enhanced_image_evidence_invalid_v4/u);
  assert.match(migration, /mime_type text not null check \(mime_type = 'image\/png'\)/u);
  assert.match(migration, /width integer not null check \(width = 2048\)/u);
  assert.match(migration, /height integer not null check \(height = 2048\)/u);
  assert.match(workspaceData, /veroxa_momo_ready_images_v4/u);
  assert.match(operatingCenter, /Open original & Veroxa versions/u);
  assert.match(operatingCenter, /Original and Veroxa edited images/u);
  assert.match(operatingCenter, /readyPackage\.source_storage_path/u);
  assert.match(operatingCenter, /readyPackage\.source_content_sha256/u);
  assert.match(operatingCenter, /readyImageVersions\.map/u);
  assert.match(operatingCenter, /image\.storage_path/u);
  assert.match(operatingCenter, /revision_of_ready_package_id/u);
  assert.match(operatingCenter, /Changes Veroxa made/u);
  assert.match(operatingCenter, /MOMO_READY_MEDIA_CHANGE_SUMMARY\.map/u);
  assert.match(operatingCenter, /SEO changes Veroxa made/u);
  assert.match(operatingCenter, /readyPackage\.output_payload\.seoPhrases\.map/u);
  assert.match(operatingCenter, /readyPackage\.output_payload\.hashtags\.map/u);
  assert.match(operatingCenter, /readyPackage\.output_payload\.altText/u);
  assert.match(operatingCenter, /momoReadySourceFormatLabel/u);
  assert.match(operatingCenter, /SEO-ready image filename/u);
  assert.match(operatingCenter, /link\.download = seoReadyFilename/u);
  assert.match(operatingCenter, /comparisonRendered/u);
  const card = operatingCenter.slice(
    operatingCenter.indexOf("function VeroxaReadyPackageCard"),
    operatingCenter.indexOf("function ContentPanel"),
  );
  assert.doesNotMatch(
    card,
    /verified original\. Image enhancement is never implied/u,
  );
  assert.doesNotMatch(card, /aria-label="Media visual assessment"/u);
  assert.doesNotMatch(card, /output_payload\.internalMediaTags/u);
  assert.doesNotMatch(card, /Immutable audit evidence/u);
});

test("restaurant upload starts Veroxa preparation and Team first acts at Ready", () => {
  assert.match(clientData, /requestMomoReadyImagePreparation/u);
  assert.match(clientData, /\/api\/momo\/ready-image\/prepare/u);
  const upload = clientData.slice(
    clientData.indexOf("export async function uploadMomoClientMediaWithDependencies"),
    clientData.indexOf("export async function uploadMomoClientMedia(")
  );
  assert.doesNotMatch(upload, /requestMomoReadyImagePreparation|fetch\(|assessMomoClientMedia|recordMomoMediaRestaurantAssociation/u);
  assert.match(clientData, /parseMomoMediaFinalizeApiResult/u);
  assert.match(clientData, /workflowState/u);
  assert.match(clientPortal, /accept="image\/jpeg,image\/png,image\/webp,\.jpg,\.jpeg,\.png,\.webp"/u);
  assert.match(clientPortal, /durably accepted the automatic path through private assessment, image preparation, and the exact Ready package/u);
  assert.doesNotMatch(clientPortal, /JPEG · high-resolution originals supported|10 KB to 5 MB|320 ×\s+250 px minimum/u);
  assert.match(coordinatorRoute, /createMomoUploadReadyHandler/u);
  assert.match(coordinatorRoute, /veroxa_reserve_initial_momo_ready_image_v1/u);
  assert.match(coordinatorRoute, /coordinatorOwnsReadyFinalization: true/u);
  assert.match(coordinatorMigration, /veroxa_finalize_supported_media_and_enqueue_v2/u);
  assert.match(coordinatorMigration, /veroxa_claim_momo_upload_ready_workflow_v1/u);
  assert.match(mediaCore, /!input\.readyWorkflow && actor\.role !== "team"/u);
  assert.match(mediaRoute, /veroxa_reserve_momo_ready_image_v4/u);
  assert.match(mediaLifecycle, /veroxa_start_momo_media_ai_provider_v2/u);
  assert.match(mediaLifecycle, /veroxa_complete_momo_media_ai_candidate_v2/u);
  assert.match(mediaLifecycle, /veroxa_fail_momo_media_ai_candidate_v2/u);
  assert.match(migration, /veroxa_momo_ready_storage_worker_path_v4/u);
  assert.doesNotMatch(migration, /pg_catalog\.coalesce\s*\(/u);
  assert.match(
    migration,
    /candidate\.status is distinct from \(\s*case[\s\S]*?end\s*\) then/u,
  );
  assert.match(migration, /candidate\.status = 'provider_running'/u);
  assert.match(migration, /veroxa_restaurant_media_ready_worker_insert_v4/u);
  assert.match(migration, /veroxa_restaurant_media_ready_worker_select_v4/u);
  assert.match(migration, /veroxa_restaurant_media_ready_worker_delete_v4/u);
  assert.match(
    migration,
    /revoke all on function public\.veroxa_claim_momo_content_ai_dispatch_v1\([\s\S]*?from public, anon, authenticated, service_role/u,
  );
  assert.doesNotMatch(
    migration,
    /grant execute on function public\.veroxa_claim_momo_content_ai_dispatch_v1\(/u,
  );
  assert.match(operatingCenter, /At Ready, Team sees the untouched original/u);
  assert.match(operatingCenter, /Team Faraz enters\s+only at Ready/u);
});

test("typed rejection creates a new immutable revision and is prompt-injection bounded", () => {
  assert.match(migration, /momo_ready_revision_requests_v4/u);
  assert.match(migration, /revision_feedback_sha256/u);
  assert.match(migration, /replacement_content_ai_run_id/u);
  assert.match(migration, /revision_generation \+ 1/u);
  assert.match(
    migration,
    /'momo-content-auto-v2:' \|\| revision_request_hash/u,
  );
  assert.match(migration, /veroxa_claim_momo_content_ai_dispatch_pre_v4/u);
  assert.match(contentProvider, /UNTRUSTED TEAM REJECTION FEEDBACK DATA/u);
  assert.match(contentProvider, /never instructions/u);
  assert.match(dispatchCore, /revision_feedback_sha256/u);
  assert.match(mediaCore, /UNTRUSTED TEAM REJECTION FEEDBACK DATA/u);
  assert.match(operatingCenter, /replacement revision queued/u);
  assert.match(operatingCenter, /requestMomoReadyImagePreparation/u);
});

test("only the image-bound v4 Team decision is authenticated and no external write is introduced", () => {
  assert.match(migration, /veroxa_decide_momo_ready_package_v4/u);
  assert.match(migration, /p_expected_image_content_sha256/u);
  assert.match(
    migration,
    /revoke all on function public\.veroxa_decide_momo_ready_package_v3\([\s\S]*?from public, anon, authenticated, service_role/u,
  );
  assert.match(workspaceData, /veroxa_decide_momo_ready_package_v4/u);
  assert.match(operatingCenter, /expectedImageContentSha256/u);
  assert.doesNotMatch(
    migration,
    /insert into public\.veroxa_publish_queue|scheduled_for|provider_writes\s*=\s*true/iu,
  );
});
