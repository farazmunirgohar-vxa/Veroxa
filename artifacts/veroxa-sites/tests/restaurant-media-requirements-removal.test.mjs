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
]);

test("restaurant media intake asks for authority and current-offering truth, not technical specifications", () => {
  assert.match(portal, /accept="image\/\*"/u);
  assert.match(portal, /Choose the image you have/u);
  assert.match(portal, /repair it to the maximum safe capability/u);
  assert.match(portal, /confirm permission and restaurant association/u);
  assert.match(portal, /depicts a current offering/u);
  assert.match(portal, /Nothing (?:is|was) (?:posted, scheduled|scheduled, posted), or connected/u);
  assert.doesNotMatch(
    portal,
    /JPEG ·|10 KB to 5 MB|320 × 250|12,000 px|ratio 4:5|eligible JPEG/u,
  );

  const operatingUpload = operating.slice(
    operating.indexOf("PRIVATE MEDIA INTAKE"),
    operating.indexOf("function TeamPrivateAssessmentIntake"),
  );
  assert.match(operatingUpload, /accept="image\/\*"/u);
  assert.match(operatingUpload, /Choose the\s+image you have; Veroxa handles technical preparation/u);
  assert.match(operatingUpload, /depicts? a current \{restaurantName\} offering/u);
  assert.doesNotMatch(
    operatingUpload,
    /JPG only|10 KB–5 MB|320 × 250|12,000 px|4:5–1\.91:1/u,
  );
});

test("every declared image is preserved before supported formats continue or conversion is recorded", () => {
  assert.match(clientData, /VEROXA_PRIVATE_MEDIA_MIME_PATTERN\.test\(input\.file\.type\)/u);
  assert.match(clientData, /: "image";/u);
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
});
