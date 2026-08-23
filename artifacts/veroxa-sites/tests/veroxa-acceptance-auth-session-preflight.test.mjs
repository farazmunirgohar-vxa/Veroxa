import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationName = "20260823065000_acceptance_auth_session_preflight_v1.sql";

test("legacy Auth counts stay service-only while the route uses the atomic lease", async () => {
  const [route, rootMigration, sitesMigration] = await Promise.all([
    readFile(
      new URL(
        "../app/api/internal/veroxa/acceptance-auth-proof/route.ts",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(`../../../supabase/migrations/${migrationName}`, import.meta.url),
      "utf8",
    ),
    readFile(
      new URL(`../supabase/migrations/${migrationName}`, import.meta.url),
      "utf8",
    ),
  ]);

  assert.equal(
    rootMigration,
    sitesMigration,
    "root and Sites migration mirrors must remain byte-identical",
  );

  for (const marker of [
    "create or replace function public.veroxa_acceptance_auth_session_preflight_v1()",
    "security definer",
    "set search_path = ''",
    "auth.sessions",
    "auth.refresh_tokens",
    "94ebed31-b137-4835-a53e-df4478dc815a",
    "veroxa-acceptance-client1-4f70e4cce0ffb98e@example.invalid",
    "renewable_session_count",
    "unrevoked_refresh_token_count",
    "and counts.session_count = 0",
    "token.revoked is not true",
    "safe_to_mint",
    "grant execute on function public.veroxa_acceptance_auth_session_preflight_v1()",
    "to service_role",
  ])
    assert.ok(
      rootMigration.includes(marker),
      `missing migration marker: ${marker}`,
    );

  assert.match(
    rootMigration,
    /revoke all on function public\.veroxa_acceptance_auth_session_preflight_v1\(\)[\s\S]*from public, anon, authenticated, service_role;/u,
  );
  assert.doesNotMatch(
    rootMigration,
    /grant execute[\s\S]*to (?:anon|authenticated|public)/u,
  );

  assert.ok(
    !route.includes('.rpc("veroxa_acceptance_auth_session_preflight_v1")'),
    "the non-atomic count RPC must not remain a mint gate",
  );
  const rpc = route.indexOf('"veroxa_acceptance_auth_proof_claim_v1"');
  const generate = route.indexOf(".auth.admin.generateLink({");
  assert.ok(
    rpc >= 0 && generate > rpc,
    "the atomic nonce claim must complete before recovery-token generation",
  );

  for (const marker of [
    "claimedLease",
    "record.claim_accepted !== true",
    "record.lease_token",
    "veroxa_acceptance_auth_proof_authorize_mint_v1",
    "veroxa_acceptance_auth_proof_confirm_v1",
    "veroxa_acceptance_auth_proof_complete_v1",
  ])
    assert.ok(route.includes(marker), `missing route marker: ${marker}`);

  for (const forbidden of [
    '.from("auth.sessions")',
    '.from("auth.refresh_tokens")',
    '.select("refresh_token")',
    "data?.session?.refresh_token",
  ])
    assert.ok(
      !route.includes(forbidden),
      `route must not read or expose raw Auth session material: ${forbidden}`,
    );
});
