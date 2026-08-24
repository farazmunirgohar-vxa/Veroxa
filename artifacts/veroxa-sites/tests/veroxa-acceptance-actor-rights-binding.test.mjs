import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationName = "20260823090000_acceptance_actor_rights_binding_v1.sql";

test("acceptance actor and upload rights lineage remain exactly bound", async () => {
  const [
    rootMigration,
    sitesMigration,
    rootAcceptancePgTap,
    sitesAcceptancePgTap,
    workflow,
  ] = await Promise.all([
    readFile(
      new URL(`../../../supabase/migrations/${migrationName}`, import.meta.url),
      "utf8",
    ),
    readFile(
      new URL(`../supabase/migrations/${migrationName}`, import.meta.url),
      "utf8",
    ),
    readFile(
      new URL(
        "../../../supabase/tests/veroxa_preintervention_acceptance_v1.sql",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../supabase/tests/veroxa_preintervention_acceptance_v1.sql",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../../../.github/workflows/supabase-verify.yml",
        import.meta.url,
      ),
      "utf8",
    ),
  ]);

  assert.equal(
    rootMigration,
    sitesMigration,
    "root and Sites migration mirrors must remain byte-identical",
  );
  assert.equal(
    rootAcceptancePgTap,
    sitesAcceptancePgTap,
    "root and Sites acceptance pgTAP mirrors must remain byte-identical",
  );

  for (const marker of [
    "create or replace function\n  veroxa_private.actor_has_supported_operational_membership_v1(",
    "and scope.client_actor_id = p_actor_id",
    "and scope.team_actor_id = p_actor_id",
    "from veroxa_private.operational_restaurant_scope scope",
    "lock table veroxa_private.media_upload_session_aliases_v1",
    "in share row exclusive mode",
    "alias_record.actor_id is distinct from\n      session_record.created_by_actor_id",
    "message = 'media_upload_cross_actor_alias_reconciliation_required'",
    "create or replace function\n  veroxa_private.guard_media_upload_session_alias_v1()",
    "session.created_by_actor_id is distinct from new.actor_id",
    "errcode = '42501'",
    "message = 'media_upload_session_actor_rights_required'",
    "media_upload_session_alias_is_immutable",
    "media_upload_owner_attestation_invalid",
  ])
    assert.ok(
      rootMigration.includes(marker),
      `missing migration marker: ${marker}`,
    );

  assert.match(
    rootMigration,
    /revoke all on function\s+veroxa_private\.actor_has_supported_operational_membership_v1\([\s\S]*?from public, anon, authenticated, service_role;/u,
  );
  assert.match(
    rootMigration,
    /revoke all on function\s+veroxa_private\.guard_media_upload_session_alias_v1\(\)[\s\S]*?from public, anon, authenticated, service_role;/u,
  );
  assert.doesNotMatch(
    rootMigration,
    /(?:insert|update|delete)\s+(?:into|from)?\s*(?:public|veroxa_private)\./iu,
    "the forward migration must redefine guards without assuming or rewriting rows",
  );

  for (const marker of [
    "only the acceptance scope client_actor_id receives Client authority",
    "active_upload_client_required",
    "a different acceptance Client fails before upload-session reuse",
    "media_upload_session_actor_rights_required",
    "a second actor cannot alias a session or inherit its rights lineage",
    "rejection preserves one canonical object and only the creator rights lineage",
    "verified commit replay returns the same registered asset",
    "one actor can retain no more than eight exact-replay aliases per session",
  ])
    assert.ok(
      rootAcceptancePgTap.includes(marker),
      `missing pgTAP marker: ${marker}`,
    );

  for (const marker of [
    `rights_binding_migration="${migrationName}"`,
    'owner_ready_migration="20260824120000_momo_owner_truth_and_ready_workflow_v3.sql"',
    'test "$(printf \'%s\\n\' "$expected_versions" | tail -n 3 | head -n 1)" \\\n            = "$rights_binding_version"',
    'test "$(printf \'%s\\n\' "$expected_versions" | tail -n 2 | head -n 1)" \\\n            = "$nonce_lease_version"',
    'test "$(printf \'%s\\n\' "$expected_versions" | tail -n 1)" = "$owner_ready_version"',
    'mv "supabase/migrations/$rights_binding_migration" "$pending_dir/"',
    'mv "supabase/migrations/$owner_ready_migration" "$pending_dir/"',
  ].filter((marker) => !marker.startsWith('test "$(printf ')))
    assert.ok(workflow.includes(marker), `missing workflow marker: ${marker}`);

  assert.match(
    workflow,
    /veroxa_ready_migration="20260824190000_momo_veroxa_ready_preparation_v4\.sql"/u,
  );
  assert.match(
    workflow,
    /mv "supabase\/migrations\/\$veroxa_ready_migration" "\$pending_dir\/"/u,
  );
  const normalizedWorkflow = workflow.replace(/\\\s+/gu, " ").replace(/\s+/gu, " ");
  for (const marker of [
    /tail -n 4 \| head -n 1\)" = "\$rights_binding_version"/u,
    /tail -n 3 \| head -n 1\)" = "\$nonce_lease_version"/u,
    /tail -n 2 \| head -n 1\)" = "\$owner_ready_version"/u,
    /tail -n 1\)" = "\$veroxa_ready_version"/u,
  ])
    assert.match(normalizedWorkflow, marker);
});
