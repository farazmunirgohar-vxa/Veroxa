import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const migrationName =
  "20260824223452_restaurant_media_requirements_removal_v1.sql";

const [
  portal,
  operating,
  clientData,
  finalize,
  recovery,
  assessment,
  sitesMigration,
  rootMigration,
  sitesLifecycle,
  rootLifecycle,
  coordinatorMigration,
] = await Promise.all([
  readFile(new URL("../app/momo-client-portal.tsx", import.meta.url), "utf8"),
  readFile(new URL("../app/momo-operating-center.tsx", import.meta.url), "utf8"),
  readFile(new URL("../app/momo-client-data.ts", import.meta.url), "utf8"),
  readFile(new URL("../app/api/media/finalize/core.ts", import.meta.url), "utf8"),
  readFile(new URL(
    "../app/api/internal/momo/media/recover/core.ts",
    import.meta.url,
  ), "utf8"),
  readFile(new URL(
    "../app/veroxa-private-media-assessment.ts",
    import.meta.url,
  ), "utf8"),
  readFile(new URL(`../supabase/migrations/${migrationName}`, import.meta.url), "utf8"),
  readFile(new URL(`../../../supabase/migrations/${migrationName}`, import.meta.url), "utf8"),
  readFile(new URL(
    "../supabase/functions/_shared/momo-content-ai-lifecycle-contract.ts",
    import.meta.url,
  ), "utf8"),
  readFile(new URL(
    "../../../supabase/functions/_shared/momo-content-ai-lifecycle-contract.ts",
    import.meta.url,
  ), "utf8"),
  readFile(new URL(
    "../../../supabase/migrations/20260826210000_momo_durable_upload_ready_coordinator_v1.sql",
    import.meta.url,
  ), "utf8"),
]);

test("restaurant media intake accepts only formats the automatic path can finish", () => {
  assert.match(portal, /accept="image\/jpeg,image\/png,image\/webp,\.jpg,\.jpeg,\.png,\.webp"/u);
  assert.match(portal, /Choose a JPEG, PNG, or WebP image/u);
  assert.match(portal, /confirm permission and restaurant association/u);
  assert.match(portal, /depicts a current offering/u);
  assert.match(portal, /Nothing (?:is|was) (?:posted, scheduled|scheduled, posted), or connected/u);
  assert.doesNotMatch(
    portal,
    /JPEG ·|10 KB to 5 MB|320 × 250|12,000 px|ratio 4:5|eligible JPEG/u,
  );

  const teamIntake = operating.slice(
    operating.indexOf("function TeamAutomaticPreparationReadOnly"),
    operating.indexOf("type MomoContentPreparationState"),
  );
  assert.doesNotMatch(teamIntake, /type="file"|accept=/u);
  assert.match(operating, /Team waits for Ready/u);
});

test("JPEG PNG and WebP continue while unsupported declared formats stop before storage", () => {
  assert.match(clientData, /VEROXA_PRIVATE_MEDIA_MIME_TYPES\.includes\(/u);
  assert.doesNotMatch(clientData, /: "image";/u);
  assert.match(assessment, /"image\/jpeg",\s*"image\/png",\s*"image\/webp"/u);
  assert.match(assessment, /20 \* 1024 \* 1024/u);

  const commit = finalize.indexOf("await dependencies.commit");
  const inspection = finalize.indexOf("inspectMomoImageBytesFully(bytes)");
  assert.ok(commit >= 0 && inspection > commit, "durable registration must precede format inspection");
  assert.match(finalize, /media_format_conversion_required/u);
  assert.match(recovery, /media_format_conversion_required/u);
  assert.match(finalize, /externalWriteAllowed: false/u);
});

test("the forward migration and signed Edge contract are exact mirrors with external actions closed", () => {
  assert.equal(sitesMigration, rootMigration);
  assert.equal(sitesLifecycle, rootLifecycle);
  assert.match(rootMigration, /file_size_limit = 20971520/u);
  assert.match(rootMigration, /allowed_mime_types = null/u);
  assert.match(rootMigration, /\^image\/\[a-z0-9\.\+-\]\{1,64\}\$/u);
  assert.match(rootMigration, /else 'image'/u);
  assert.match(rootMigration, /is_platform_ready := true/u);
  assert.match(rootMigration, /No external action was opened/u);
  assert.doesNotMatch(rootMigration, /net\.http_post|http_request_queue|publishQueue/u);
  assert.match(rootLifecycle, /"image\/jpeg", "image\/png", "image\/webp"/u);
  assert.match(rootLifecycle, /Number\(body\.fileSize\) >= 1/u);
  assert.match(rootLifecycle, /Number\(body\.width\) >= 1/u);
  assert.match(rootLifecycle, /Number\(body\.height\) >= 1/u);
  assert.match(coordinatorMigration,
    /p_mime_type not in \('image\/jpeg','image\/png','image\/webp'\)/u);
  assert.match(coordinatorMigration,
    /p_requested_association is distinct from[\s\S]*?'represents_current_restaurant_offering'/u);
});
