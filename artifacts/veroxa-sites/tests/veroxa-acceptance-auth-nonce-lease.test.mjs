import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationName = "20260823110000_acceptance_auth_proof_nonce_lease_v1.sql";

test("nonce lease migration is mirrored and preserves the fail-closed state machine", async () => {
  const [route, core, rootMigration, sitesMigration, rootPgtap, sitesPgtap] =
    await Promise.all([
      readFile(
        new URL(
          "../app/api/internal/veroxa/acceptance-auth-proof/route.ts",
          import.meta.url,
        ),
        "utf8",
      ),
      readFile(
        new URL(
          "../app/api/internal/veroxa/acceptance-auth-proof/core.ts",
          import.meta.url,
        ),
        "utf8",
      ),
      readFile(
        new URL(
          `../../../supabase/migrations/${migrationName}`,
          import.meta.url,
        ),
        "utf8",
      ),
      readFile(
        new URL(`../supabase/migrations/${migrationName}`, import.meta.url),
        "utf8",
      ),
      readFile(
        new URL(
          "../../../supabase/tests/acceptance_auth_proof_nonce_lease_v1.sql",
          import.meta.url,
        ),
        "utf8",
      ),
      readFile(
        new URL(
          "../supabase/tests/acceptance_auth_proof_nonce_lease_v1.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    ]);

  assert.equal(rootMigration, sitesMigration);
  assert.equal(rootPgtap, sitesPgtap);
  for (const marker of [
    "acceptance_auth_proof_nonce_ledger_v1",
    "acceptance_auth_proof_active_lease_v1",
    "primary key default true",
    "pg_advisory_xact_lock",
    "on conflict (nonce) do nothing",
    "expired_pre_mint",
    "mint_authorized",
    "if v_active.state = 'mint_authorized' then",
    "auth.sessions",
    "auth.refresh_tokens",
    "auth.identities",
    "encrypted_password",
    "phone_confirmed_at",
    "raw_app_meta_data ->> 'provider' = 'email'",
    "raw_app_meta_data -> 'providers' = '[\"email\"]'::jsonb",
    "identity_record.identity_data ->> 'sub' = auth_user.id::text",
    "token.revoked is not true",
    "token.session_id is distinct from p_session_id",
    "force row level security",
    "to service_role",
  ])
    assert.ok(
      rootMigration.includes(marker),
      `missing migration marker: ${marker}`,
    );
  assert.match(
    rootMigration,
    /revoke all on function[\s\S]*from public, anon, authenticated, service_role;/u,
  );
  assert.doesNotMatch(
    rootMigration,
    /grant execute on function[\s\S]*to (?:public|anon|authenticated)/u,
  );
  assert.doesNotMatch(
    rootMigration,
    /pg_catalog\.(?:coalesce|nullif)\s*\(/iu,
    "SQL conditional expressions must not be schema-qualified as functions",
  );

  const claim = core.indexOf("dependencies.claimAuthProofLease(nonce)");
  const generate = core.indexOf("dependencies.generateRecoveryTokenHash()");
  const authorize = core.indexOf(
    "dependencies.authorizeAuthProofMint(leaseToken)",
  );
  const verify = core.indexOf("dependencies.verifyRecoveryToken(tokenHash)");
  const confirm = core.indexOf("dependencies.confirmAuthProofLease(");
  const finalize = core.indexOf("dependencies.finalize({");
  const revoke = core.indexOf("dependencies.revoke(accessToken)");
  const complete = core.indexOf(
    "dependencies.completeAuthProofLease(leaseToken)",
  );
  assert.ok(
    claim >= 0 &&
      claim < generate &&
      generate < authorize &&
      authorize < verify &&
      verify < confirm &&
      confirm < finalize &&
      finalize < revoke &&
      revoke < complete,
  );

  for (const marker of [
    ".auth.getClaims(accessToken)",
    "claims.session_id",
    "claims.sub === data?.user?.id",
    "claims.exp === expiresAt",
    "p_session_id: sessionId",
    "user?.app_metadata?.providers",
    "user?.identities?.length === 1",
    "identity.identity_data?.sub === user.id",
    "user.phone_confirmed_at",
  ])
    assert.ok(route.includes(marker), `missing route marker: ${marker}`);
  for (const forbidden of [
    "nonce,\n        externalWriteAllowed",
    "leaseToken,\n        externalWriteAllowed",
    "sessionId,\n        externalWriteAllowed",
    "data?.session?.refresh_token",
  ])
    assert.ok(!core.includes(forbidden) && !route.includes(forbidden));

  for (const marker of [
    "ci_nonce_same_envelope_replay_must_fail",
    "ci_nonce_password_credential_must_fail_closed",
    "ci_nonce_phone_credential_must_fail_closed",
    "ci_nonce_primary_provider_drift_must_fail_closed",
    "ci_nonce_provider_set_drift_must_fail_closed",
    "ci_nonce_extra_identity_must_fail_closed",
    "ci_nonce_identity_email_drift_must_fail_closed",
    "ci_nonce_identity_subject_drift_must_fail_closed",
    "ci_nonce_different_nonce_must_serialize",
    "ci_nonce_mint_authorized_zero_auth_must_not_complete",
    "ci_nonce_wrong_session_must_not_confirm",
    "ci_nonce_extra_target_session_must_fail_closed",
    "ci_nonce_competing_refresh_authority_must_fail_closed",
    "ci_nonce_same_session_wrong_token_owner_must_fail_closed",
    "ci_nonce_completion_retry_must_reprove_current_auth_zero",
    "ci_nonce_expired_claim_with_auth_must_stay_blocking",
    "ci_nonce_crash_recovery_requires_auth_zero",
  ])
    assert.ok(rootPgtap.includes(marker), `missing pgTAP case: ${marker}`);
});
