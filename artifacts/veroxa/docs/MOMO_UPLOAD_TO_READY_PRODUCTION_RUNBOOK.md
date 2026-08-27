# Momo upload-to-Ready production runbook

This runbook provisions and proves the private, browser-independent Momo
upload-to-Ready coordinator. It does **not** authorize provider connections,
publishing, scheduling, website writes, review replies, or any other external
platform action.

## Exact production contract

- Public coordinator endpoint:
  `https://veroxasystems.com/api/internal/momo/upload-ready`
- Supabase Vault endpoint name: `momo_upload_ready_endpoint_v1`
- Supabase Vault HMAC name: `momo_content_ai_internal_hmac_v1`
- Sites HMAC setting: `VEROXA_MOMO_CONTENT_AI_DISPATCH_HMAC_SECRET`
- The HMAC value is one randomly generated 32-byte secret encoded as exactly
  64 lowercase hexadecimal characters. The Vault and Sites values must be
  byte-identical.
- Sites feature flags: `VEROXA_MOMO_CONTENT_AI_ENABLED=true` and
  `VEROXA_MEDIA_AI_ENABLED=true` (lowercase `true`, with no surrounding
  whitespace).
- Sites server settings: the exact production `NEXT_PUBLIC_SUPABASE_URL`, an
  `sb_secret_` `SUPABASE_SECRET_KEY`, and `OPENAI_API_KEY`.
- Required provider models: `gpt-5.6-sol` for private assessment/content and
  `gpt-image-2` for the faithful private Ready rendition.
- The database cron job is exactly `veroxa-momo-upload-ready` on `* * * * *`.

Never paste or return a secret in a ticket, release ledger, SQL result, log,
terminal transcript, or browser response. Provision through the Supabase Vault
and Sites secret controls, then compare only one-way fingerprints as described
below.

## Provision in one release window

1. Confirm the exact reviewed Sites source and the migration containing
   `momo_durable_upload_ready_coordinator_v1` are the candidate being released.
2. Generate one new 32-byte random HMAC secret in the approved secret manager.
3. Create or replace exactly one Supabase Vault entry for each required name.
   Set `momo_upload_ready_endpoint_v1` to the exact endpoint above. Set
   `momo_content_ai_internal_hmac_v1` to the new 64-character HMAC value.
4. In the same release, set the Sites HMAC setting to that same value, set both
   feature flags exactly, and confirm the Supabase/OpenAI server settings.
5. Deploy Sites. Do not upload Momo media while one side has the old HMAC.
6. Revoke the previous HMAC only after the readbacks below agree. This contract
   intentionally accepts one key, so partial rotation fails closed.

The two HMAC stores must be updated as one controlled change. A mismatch does
not permit work: Supabase may enqueue a signed wake, but Sites rejects it before
claiming a workflow.

## Secret-safe readback

Run these checks through the protected production SQL console. They return
booleans, counts, or a one-way fingerprint; they do not return endpoint or HMAC
secret values.

```sql
select
  veroxa_private.momo_upload_ready_runtime_secret_v1(
    'momo_upload_ready_endpoint_v1'
  ) = 'https://veroxasystems.com/api/internal/momo/upload-ready'
    as endpoint_exact,
  veroxa_private.momo_upload_ready_runtime_secret_v1(
    'momo_content_ai_internal_hmac_v1'
  ) ~ '^[0-9a-f]{64}$' as vault_hmac_shape_exact;

select pg_catalog.encode(extensions.digest(
  pg_catalog.decode(
    veroxa_private.momo_upload_ready_runtime_secret_v1(
      'momo_content_ai_internal_hmac_v1'
    ),
    'hex'
  ),
  'sha256'
), 'hex') as vault_hmac_fingerprint;
```

In the protected Sites release environment, compute the same fingerprint from
the configured value without printing the value itself:

```js
const { createHash } = require("node:crypto");
const value = process.env.VEROXA_MOMO_CONTENT_AI_DISPATCH_HMAC_SECRET || "";
if (!/^[0-9a-f]{64}$/.test(value)) throw new Error("invalid HMAC shape");
console.log(createHash("sha256").update(Buffer.from(value, "hex")).digest("hex"));
```

The two fingerprints must match. Treat a missing, duplicate, malformed, or
different value as a release blocker; do not work around it by weakening the
signature check.

## Database and external-write readback

```sql
select veroxa_private.momo_content_ai_database_boundary_v1()
  as internal_ai_database_boundary_ready;

select count(*) = 1 as exact_cron_job
from cron.job
where jobname = 'veroxa-momo-upload-ready'
  and schedule = '* * * * *'
  and command =
    'select veroxa_private.deliver_momo_upload_ready_wake_v1();';

select count(*) = 1 as exact_momo_external_actions_locked
from veroxa_private.operational_restaurant_scope scope
join public.veroxa_momo_runtime_controls runtime
  on runtime.restaurant_id = scope.restaurant_id
where scope.scope_key = 'momo_house_san_antonio'
  and scope.enabled
  and not runtime.provider_writes
  and not runtime.review_replies
  and not runtime.website_writes
  and not runtime.external_scheduling;
```

All three results must be true. Also confirm the coordinator migration is in
`supabase_migrations.schema_migrations` and the expected RPCs are present. Do
not grant authenticated or service roles direct table access to
`veroxa_private.momo_upload_ready_workflows_v1` or its event table.

## Post-deploy advisor and status-bridge readback

After applying the status-bridge migration, refresh both Supabase Security
Advisor and Performance Advisor against the production project. Record only the
readback time and counts by severity/category. The pre-release comparison point
is 135 security notices with no `ERROR` (40 intentional no-policy `INFO`
notices and 95 mostly `SECURITY DEFINER` executability `WARN` notices). An
increase of at most two reviewed `WARN` notices is expected only if the advisor
reports the two new authenticated-only bridge RPCs. Accept those only after the
exact ACL and self-authorization readback below passes. Any new `ERROR`, any
other advisor delta, or an advisor result that cannot be read is a release
blocker. Do not suppress, reclassify, or broaden unrelated legacy policies
during this release.

Also run this secret-safe catalog readback. Both rows must report all booleans
as true, and both private-table privilege checks must report false.

```sql
select procedure.proname,
  procedure.prosecdef as security_definer,
  procedure.provolatile = 's' as stable_read_only_contract,
  'search_path=""' = any(coalesce(procedure.proconfig, '{}'::text[]))
    as empty_search_path,
  pg_catalog.has_function_privilege(
    'authenticated', procedure.oid, 'execute'
  ) as authenticated_execute,
  not pg_catalog.has_function_privilege(
    'anon', procedure.oid, 'execute'
  ) as anon_denied,
  not pg_catalog.has_function_privilege(
    'service_role', procedure.oid, 'execute'
  ) as service_role_denied
from pg_catalog.pg_proc procedure
join pg_catalog.pg_namespace namespace_record
  on namespace_record.oid = procedure.pronamespace
where namespace_record.nspname = 'public'
  and procedure.proname in (
    'veroxa_momo_team_upload_ready_monitor_v1',
    'veroxa_momo_client_upload_ready_status_v1'
  )
order by procedure.proname;

select
  pg_catalog.has_table_privilege(
    'authenticated',
    'veroxa_private.momo_upload_ready_workflows_v1',
    'select,insert,update,delete'
  ) as authenticated_raw_workflow_access,
  pg_catalog.has_table_privilege(
    'authenticated',
    'veroxa_private.momo_upload_ready_workflow_events_v1',
    'select,insert,update,delete'
  ) as authenticated_raw_event_access;
```

The Team and Client RPCs are authenticated-only because each independently
checks the signed actor, active role, operational Momo scope, and exact tenant.
That narrow grant must not be replaced by direct access to either raw table.

## Idle-wake proof (no upload, no mutation)

Use a repeatable-read, read-only transaction. The first result must be `0` and
the second must be `true`. If work is due, stop; this is no longer an idle test.

```sql
begin isolation level repeatable read read only;

select count(*) as due_workflows
from veroxa_private.momo_upload_ready_workflows_v1 workflow
where (
  workflow.state in ('pending', 'retry_wait')
  and (workflow.next_attempt_at is null
    or workflow.next_attempt_at <= pg_catalog.clock_timestamp())
  and workflow.stage_attempt_count < workflow.max_stage_attempts
  and workflow.total_claim_count < 40
) or (
  workflow.state = 'leased'
  and workflow.lease_expires_at <= pg_catalog.clock_timestamp()
);

select veroxa_private.deliver_momo_upload_ready_wake_v1() is null
  as idle_wake_is_noop;

rollback;
```

The transaction is read-only on purpose: it proves that an idle minute does
not enqueue `pg_net` work or consume a coordinator nonce.

## Flag and model checks (no paid generation)

1. Verify the immutable Sites deployment record contains both exact feature
   flags and the required server settings. Do not expose their values in the
   release record.
2. As an authenticated Team user for Momo, read
   `/api/team/media-ai/status`. Require `enabled`, `providerConfigured`,
   `modelMetadataVisible`, `lifecycleAdminHealthy`, and `preflightReady` all to
   be `true`. This performs metadata/lifecycle checks for `gpt-image-2`; it does
   not submit an image-generation request.
3. From the protected server environment, make one bounded authenticated
   `GET /v1/models/gpt-5.6-sol`. Require HTTP 200 and an exact response
   identity of `{ id: "gpt-5.6-sol", object: "model" }`. Do not call the
   Responses endpoint during this preflight.
4. Confirm the deployed coordinator route reports configured only when the
   Supabase admin client, 64-character HMAC, OpenAI key, and both feature flags
   are all present. A false result is a blocker, not an invitation to bypass
   configuration checks.

## Controlled Momo proof and stop conditions

Only after every check above passes may the verified real-owner Client upload
one authorized current-offering image. The upload is the only restaurant
action. Connected-platform navigation and decisions remain absent from Client
for this proof. Read back the same tenant-bound asset, rights, instruction, intake,
workflow, content-run, image-candidate, and Ready-package lineage. Success is
one workflow with `state='completed'`, `stage='ready'`, a non-null exact Ready
package, and `external_write_allowed=false` throughout.

Keep the authenticated Client media view open during the proof. Its read-only
status refresh must advance automatically, without another Client action, and
must show either the next retry time, a Veroxa-owned terminal exception, or
Veroxa Ready. The visible status must agree with the same workflow row; a stale
`verified` or `processing` label after dead-letter is a failed proof.

Stop and keep Momo at no-go if any workflow is `dead_letter`, a due item remains
unclaimed across two cron intervals, a lease expires, a model check fails, the
HMAC fingerprints differ, or any external-action flag is open. Preserve the
private upload and route the exception to Team; never ask the restaurant to
repeat technical setup, connect a platform, or re-upload merely to recover a
Veroxa-owned preparation failure.

If an assessment or image operation crossed the provider boundary but its
result cannot be reconciled, require all of the following before recording the
stop condition: the exact child is `failed` with
`accounting_basis='conservative_reservation'`; the workflow is `dead_letter`;
one open `provider_review` incident is visible in Team Media; and its private
provider-review record has `second_provider_call_allowed=false`. Do not replay
the provider request. Team's exception is read-only and must expose no provider
retry, publishing, scheduling, connection, or other external-write control.
