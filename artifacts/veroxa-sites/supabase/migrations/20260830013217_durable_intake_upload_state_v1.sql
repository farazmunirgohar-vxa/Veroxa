-- Veroxa durable-intake upload-state schema v1.
--
-- Forward-only source for Task 35. This migration creates a new canonical
-- eight-state upload aggregate and immutable transition evidence. It does not
-- rewrite or reinterpret legacy media_upload_sessions_v1 rows: in particular,
-- legacy clock-only `expired` is never treated as authoritative object absence.
-- It performs no data backfill, Storage mutation, production migration apply,
-- provider action, external write, deletion, deployment, or customer action.

set lock_timeout = '5s';
set statement_timeout = '60s';

create schema if not exists veroxa_private;
revoke all on schema veroxa_private from public, anon, authenticated;

-- The current aggregate is mutable only through the reviewed CAS RPC authored
-- by Task 36. Every current version points to one immutable transition row.
create table veroxa_private.durable_intake_upload_sessions_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  tenant_id uuid not null
    references public.veroxa_restaurants(id) on delete restrict,
  restaurant_id uuid not null
    references public.veroxa_restaurants(id) on delete restrict,
  actor_id uuid not null
    references public.veroxa_user_profiles(user_id) on delete restrict,
  upload_intent_id uuid not null,
  object_binding_id uuid not null,
  state text not null default 'reserved' check (
    state in (
      'reserved', 'transferring', 'stored_pending_intake', 'reconciling',
      'accepted', 'expired_empty', 'cancelled_empty', 'needs_attention'
    )
  ),
  state_version bigint not null default 1 check (state_version >= 1),
  last_transition_id uuid not null,
  storage_observation_id uuid,
  active_transfer_claim_id uuid,
  active_recovery_binding_id uuid,
  accepted_intake_id uuid,
  accepted_receipt_id uuid,
  accepted_correlation_root_id uuid,
  empty_terminal_receipt_id uuid,
  transfer_expires_at timestamptz not null,
  client_retry_expires_at timestamptz not null,
  state_entered_at timestamptz not null default pg_catalog.clock_timestamp(),
  accepted_at timestamptz,
  terminal_at timestamptz,
  contract_version integer not null check (contract_version > 0),
  schema_version integer not null check (schema_version > 0),
  policy_version text not null
    check (pg_catalog.char_length(policy_version) between 1 and 128),
  canonical_state_sha256 text not null
    check (canonical_state_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  external_action_allowed boolean not null default false
    check (not external_action_allowed),
  provider_execution_allowed boolean not null default false
    check (not provider_execution_allowed),
  deletion_allowed boolean not null default false check (not deletion_allowed),
  unique (id, tenant_id, restaurant_id),
  unique (upload_intent_id, tenant_id, restaurant_id),
  unique (object_binding_id, tenant_id, restaurant_id),
  unique (id, tenant_id, restaurant_id, state, state_version),
  foreign key (upload_intent_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_upload_intents_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (object_binding_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_object_bindings_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (storage_observation_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_storage_observations_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (accepted_intake_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intakes_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (accepted_receipt_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_receipts_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (accepted_correlation_root_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_correlation_roots_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  check (tenant_id = restaurant_id),
  check (transfer_expires_at > created_at),
  check (client_retry_expires_at >= transfer_expires_at),
  check (updated_at >= created_at),
  check (state_entered_at >= created_at),
  check (
    (state = 'reserved'
      and active_transfer_claim_id is null
      and active_recovery_binding_id is null
      and storage_observation_id is null
      and accepted_intake_id is null
      and accepted_receipt_id is null
      and accepted_correlation_root_id is null
      and empty_terminal_receipt_id is null
      and accepted_at is null and terminal_at is null)
    or
    (state = 'transferring'
      and active_transfer_claim_id is not null
      and active_recovery_binding_id is null
      and storage_observation_id is null
      and accepted_intake_id is null
      and accepted_receipt_id is null
      and accepted_correlation_root_id is null
      and empty_terminal_receipt_id is null
      and accepted_at is null and terminal_at is null)
    or
    (state = 'stored_pending_intake'
      and storage_observation_id is not null
      and active_transfer_claim_id is null
      and active_recovery_binding_id is null
      and accepted_intake_id is null
      and accepted_receipt_id is null
      and accepted_correlation_root_id is null
      and empty_terminal_receipt_id is null
      and accepted_at is null and terminal_at is null)
    or
    (state in ('reconciling', 'needs_attention')
      and active_recovery_binding_id is not null
      and active_transfer_claim_id is null
      and accepted_intake_id is null
      and accepted_receipt_id is null
      and accepted_correlation_root_id is null
      and empty_terminal_receipt_id is null
      and accepted_at is null and terminal_at is null)
    or
    (state = 'accepted'
      and storage_observation_id is not null
      and accepted_intake_id is not null
      and accepted_receipt_id is not null
      and accepted_correlation_root_id is not null
      and active_transfer_claim_id is null
      and active_recovery_binding_id is null
      and empty_terminal_receipt_id is null
      and accepted_at is not null and terminal_at is not null)
    or
    (state in ('expired_empty', 'cancelled_empty')
      and empty_terminal_receipt_id is not null
      and storage_observation_id is null
      and active_transfer_claim_id is null
      and active_recovery_binding_id is null
      and accepted_intake_id is null
      and accepted_receipt_id is null
      and accepted_correlation_root_id is null
      and accepted_at is null and terminal_at is not null)
  )
);

-- A transfer claim is fenced and tenant-bound. Capability expiry alone never
-- proves that the object is absent and never authorizes an empty terminal.
create table veroxa_private.durable_intake_transfer_claims_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  tenant_id uuid not null,
  restaurant_id uuid not null,
  upload_session_id uuid not null,
  claim_token uuid not null unique default extensions.gen_random_uuid(),
  fence_version bigint not null check (fence_version >= 1),
  expected_state_version bigint not null check (expected_state_version >= 1),
  state text not null default 'active'
    check (state in ('active', 'released', 'expired', 'superseded')),
  lease_expires_at timestamptz not null,
  last_heartbeat_at timestamptz not null default pg_catalog.clock_timestamp(),
  released_at timestamptz,
  release_reason text,
  claim_schema_version integer not null check (claim_schema_version > 0),
  claim_policy_version text not null
    check (pg_catalog.char_length(claim_policy_version) between 1 and 128),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  external_action_allowed boolean not null default false
    check (not external_action_allowed),
  deletion_allowed boolean not null default false check (not deletion_allowed),
  unique (id, tenant_id, restaurant_id),
  unique (id, upload_session_id, tenant_id, restaurant_id),
  unique (upload_session_id, tenant_id, restaurant_id, fence_version),
  foreign key (upload_session_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_upload_sessions_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  check (tenant_id = restaurant_id),
  check (lease_expires_at > created_at),
  check (last_heartbeat_at >= created_at),
  check (
    (state = 'active' and released_at is null and release_reason is null)
    or
    (state <> 'active' and released_at is not null and release_reason is not null)
  )
);

create unique index durable_intake_transfer_active_v1
  on veroxa_private.durable_intake_transfer_claims_v1 (
    tenant_id, restaurant_id, upload_session_id
  ) where state = 'active';

-- This binding turns the generic Task 34 recovery claim into a typed,
-- version-fenced upload-state owner. The claim itself remains private.
create table veroxa_private.durable_intake_upload_recovery_bindings_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  tenant_id uuid not null,
  restaurant_id uuid not null,
  upload_session_id uuid not null,
  recovery_claim_id uuid not null,
  correlation_root_id uuid,
  claim_kind text not null check (
    claim_kind in (
      'registration_reconciliation', 'reservation_expiry_cleanup',
      'stored_without_registration'
    )
  ),
  expected_state_version bigint not null check (expected_state_version >= 1),
  claim_fence_version bigint not null check (claim_fence_version >= 1),
  binding_operation_id uuid not null,
  binding_schema_version integer not null check (binding_schema_version > 0),
  binding_policy_version text not null
    check (pg_catalog.char_length(binding_policy_version) between 1 and 128),
  canonical_binding_sha256 text not null
    check (canonical_binding_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  external_action_allowed boolean not null default false
    check (not external_action_allowed),
  deletion_allowed boolean not null default false check (not deletion_allowed),
  unique (id, tenant_id, restaurant_id),
  unique (id, upload_session_id, tenant_id, restaurant_id),
  unique (recovery_claim_id, tenant_id, restaurant_id),
  unique (tenant_id, restaurant_id, binding_operation_id),
  unique (upload_session_id, tenant_id, restaurant_id, expected_state_version),
  foreign key (upload_session_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_upload_sessions_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (recovery_claim_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_recovery_claims_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (correlation_root_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_correlation_roots_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  check (tenant_id = restaurant_id)
);

-- Empty terminal receipts are immutable absence proofs. Every proof observes
-- the exact private key after the latest write could have completed, under a
-- provider read fence. A deadline, browser close, or expired signed capability
-- cannot satisfy these columns by itself.
create table veroxa_private.durable_intake_upload_empty_receipts_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  tenant_id uuid not null,
  restaurant_id uuid not null,
  upload_session_id uuid not null,
  upload_intent_id uuid not null,
  object_binding_id uuid not null,
  absence_observation_id uuid not null,
  recovery_binding_id uuid,
  terminal_state text not null
    check (terminal_state in ('expired_empty', 'cancelled_empty')),
  decision_operation_id uuid not null,
  provider_read_fence_sha256 text not null
    check (provider_read_fence_sha256 ~ '^[0-9a-f]{64}$'),
  provider_catalog_snapshot_sha256 text not null
    check (provider_catalog_snapshot_sha256 ~ '^[0-9a-f]{64}$'),
  absence_evidence_sha256 text not null
    check (absence_evidence_sha256 ~ '^[0-9a-f]{64}$'),
  accepted_graph_absence_sha256 text not null
    check (accepted_graph_absence_sha256 ~ '^[0-9a-f]{64}$'),
  active_transfer_claim_absence_sha256 text not null
    check (active_transfer_claim_absence_sha256 ~ '^[0-9a-f]{64}$'),
  latest_write_attempt_finished_at timestamptz not null,
  absence_observed_at timestamptz not null,
  terminal_at timestamptz not null,
  in_flight_write_ruled_out boolean not null check (in_flight_write_ruled_out),
  object_absence_authoritative boolean not null
    check (object_absence_authoritative),
  accepted_graph_absence_authoritative boolean not null
    check (accepted_graph_absence_authoritative),
  active_transfer_claim_absence_authoritative boolean not null
    check (active_transfer_claim_absence_authoritative),
  clock_only_decision boolean not null default false
    check (not clock_only_decision),
  browser_only_decision boolean not null default false
    check (not browser_only_decision),
  capability_expiry_only boolean not null default false
    check (not capability_expiry_only),
  receipt_schema_version integer not null check (receipt_schema_version > 0),
  receipt_policy_version text not null
    check (pg_catalog.char_length(receipt_policy_version) between 1 and 128),
  canonical_receipt_sha256 text not null
    check (canonical_receipt_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  external_action_allowed boolean not null default false
    check (not external_action_allowed),
  deletion_allowed boolean not null default false check (not deletion_allowed),
  unique (id, tenant_id, restaurant_id),
  unique (
    id, upload_session_id, upload_intent_id, object_binding_id,
    tenant_id, restaurant_id, terminal_state
  ),
  unique (upload_session_id, tenant_id, restaurant_id),
  unique (tenant_id, restaurant_id, decision_operation_id),
  foreign key (upload_session_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_upload_sessions_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (upload_intent_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_upload_intents_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (object_binding_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_object_bindings_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (absence_observation_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_storage_observations_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (
    recovery_binding_id, upload_session_id, tenant_id, restaurant_id
  )
    references veroxa_private.durable_intake_upload_recovery_bindings_v1 (
      id, upload_session_id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  check (tenant_id = restaurant_id),
  check (absence_observed_at >= latest_write_attempt_finished_at),
  check (terminal_at >= absence_observed_at),
  check (created_at >= terminal_at),
  check (
    (terminal_state = 'expired_empty' and recovery_binding_id is not null)
    or terminal_state = 'cancelled_empty'
  )
);

-- Each row is an immutable CAS event. The self-reference proves a contiguous
-- version chain and the allowed-pair check makes accepted and both empty states
-- terminal. Task 36 will write the aggregate and event in one transaction.
create table veroxa_private.durable_intake_upload_state_transitions_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  tenant_id uuid not null,
  restaurant_id uuid not null,
  upload_session_id uuid not null,
  prior_transition_id uuid,
  from_state text,
  to_state text not null check (
    to_state in (
      'reserved', 'transferring', 'stored_pending_intake', 'reconciling',
      'accepted', 'expired_empty', 'cancelled_empty', 'needs_attention'
    )
  ),
  expected_state_version bigint not null check (expected_state_version >= 0),
  result_state_version bigint not null check (
    result_state_version = expected_state_version + 1
  ),
  transition_operation_id uuid not null,
  actor_id uuid,
  actor_authority_class text not null check (
    actor_authority_class in (
      'authenticated_restaurant_user', 'internal_registration_service',
      'internal_recovery_worker', 'internal_system'
    )
  ),
  reason_code text not null
    check (pg_catalog.char_length(reason_code) between 3 and 128),
  safe_correlation_id uuid not null,
  correlation_root_id uuid,
  storage_observation_id uuid,
  transfer_claim_id uuid,
  recovery_binding_id uuid,
  accepted_receipt_id uuid,
  empty_terminal_receipt_id uuid,
  evidence_snapshot_sha256 text not null
    check (evidence_snapshot_sha256 ~ '^[0-9a-f]{64}$'),
  contract_version integer not null check (contract_version > 0),
  schema_version integer not null check (schema_version > 0),
  policy_version text not null
    check (pg_catalog.char_length(policy_version) between 1 and 128),
  server_recorded_at timestamptz not null default pg_catalog.clock_timestamp(),
  external_action_allowed boolean not null default false
    check (not external_action_allowed),
  provider_execution_allowed boolean not null default false
    check (not provider_execution_allowed),
  deletion_allowed boolean not null default false check (not deletion_allowed),
  unique (id, tenant_id, restaurant_id),
  unique (
    id, upload_session_id, tenant_id, restaurant_id,
    to_state, result_state_version
  ),
  unique (upload_session_id, tenant_id, restaurant_id, result_state_version),
  unique (tenant_id, restaurant_id, transition_operation_id),
  foreign key (upload_session_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_upload_sessions_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (
    prior_transition_id, upload_session_id, tenant_id, restaurant_id,
    from_state, expected_state_version
  ) references veroxa_private.durable_intake_upload_state_transitions_v1 (
    id, upload_session_id, tenant_id, restaurant_id,
    to_state, result_state_version
  ) on delete restrict deferrable initially deferred,
  foreign key (actor_id)
    references public.veroxa_user_profiles(user_id) on delete restrict,
  foreign key (correlation_root_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_correlation_roots_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (storage_observation_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_storage_observations_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (transfer_claim_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_transfer_claims_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (recovery_binding_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_upload_recovery_bindings_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (accepted_receipt_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_receipts_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (empty_terminal_receipt_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_upload_empty_receipts_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  check (tenant_id = restaurant_id),
  check (
    (prior_transition_id is null and from_state is null
      and expected_state_version = 0 and to_state = 'reserved')
    or
    (prior_transition_id is not null and from_state is not null
      and expected_state_version >= 1)
  ),
  check (
    (from_state is null and to_state = 'reserved')
    or (from_state = 'reserved' and to_state in (
      'transferring', 'stored_pending_intake', 'reconciling',
      'expired_empty', 'cancelled_empty'
    ))
    or (from_state = 'transferring' and to_state in (
      'stored_pending_intake', 'reconciling',
      'expired_empty', 'cancelled_empty'
    ))
    or (from_state = 'stored_pending_intake'
      and to_state in ('accepted', 'reconciling'))
    or (from_state = 'reconciling' and to_state in (
      'stored_pending_intake', 'accepted', 'expired_empty', 'needs_attention'
    ))
    or (from_state = 'needs_attention' and to_state = 'reconciling')
  ),
  check (
    (to_state = 'transferring' and transfer_claim_id is not null)
    or (to_state <> 'transferring' and transfer_claim_id is null)
  ),
  check (
    (to_state in ('reconciling', 'needs_attention')
      and recovery_binding_id is not null)
    or (to_state not in ('reconciling', 'needs_attention')
      and recovery_binding_id is null)
  ),
  check (
    (to_state = 'stored_pending_intake' and storage_observation_id is not null)
    or (to_state <> 'stored_pending_intake')
  ),
  check (
    (to_state = 'accepted'
      and storage_observation_id is not null
      and correlation_root_id is not null
      and accepted_receipt_id is not null)
    or (to_state <> 'accepted' and accepted_receipt_id is null)
  ),
  check (
    (to_state in ('expired_empty', 'cancelled_empty')
      and empty_terminal_receipt_id is not null)
    or (to_state not in ('expired_empty', 'cancelled_empty')
      and empty_terminal_receipt_id is null)
  )
);

-- Close the aggregate/event and aggregate/proof circles with deferred FKs so
-- one transaction can insert or transition all mutually dependent evidence.
alter table veroxa_private.durable_intake_upload_sessions_v1
  add constraint durable_upload_state_last_transition_fk
  foreign key (
    last_transition_id, id, tenant_id, restaurant_id, state, state_version
  ) references veroxa_private.durable_intake_upload_state_transitions_v1 (
    id, upload_session_id, tenant_id, restaurant_id,
    to_state, result_state_version
  ) on delete restrict deferrable initially deferred;

alter table veroxa_private.durable_intake_upload_sessions_v1
  add constraint durable_upload_state_transfer_claim_fk
  foreign key (
    active_transfer_claim_id, id, tenant_id, restaurant_id
  )
  references veroxa_private.durable_intake_transfer_claims_v1 (
    id, upload_session_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred;

alter table veroxa_private.durable_intake_upload_sessions_v1
  add constraint durable_upload_state_recovery_binding_fk
  foreign key (
    active_recovery_binding_id, id, tenant_id, restaurant_id
  )
  references veroxa_private.durable_intake_upload_recovery_bindings_v1 (
    id, upload_session_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred;

alter table veroxa_private.durable_intake_upload_sessions_v1
  add constraint durable_upload_state_empty_receipt_fk
  foreign key (
    empty_terminal_receipt_id, id, upload_intent_id, object_binding_id,
    tenant_id, restaurant_id, state
  )
  references veroxa_private.durable_intake_upload_empty_receipts_v1 (
    id, upload_session_id, upload_intent_id, object_binding_id,
    tenant_id, restaurant_id, terminal_state
  ) on delete restrict deferrable initially deferred;

-- Task 34 deliberately created no durable upload-state table, so its new
-- private records are empty before this migration. Fail closed if that safety
-- invariant is ever false, then rebind only those four new-table FKs away from
-- the legacy session model. Legacy rows and constraints remain untouched.
do $migration$
declare
  relation_name text;
  relation_row_count bigint;
  legacy_constraint_count integer := 0;
  relation_names constant text[] := array[
    'durable_intake_object_bindings_v1',
    'durable_intake_correlation_roots_v1',
    'durable_intakes_v1',
    'durable_intake_receipts_v1'
  ];
  legacy_constraint record;
begin
  foreach relation_name in array relation_names loop
    if pg_catalog.to_regclass(
      pg_catalog.format('veroxa_private.%I', relation_name)
    ) is null then
      raise exception 'Task 35 prerequisite relation missing: %', relation_name;
    end if;

    execute pg_catalog.format(
      'select count(*) from veroxa_private.%I',
      relation_name
    ) into strict relation_row_count;
    if relation_row_count <> 0 then
      raise exception
        'Task 35 refuses to rebind non-empty prerequisite table: %',
        relation_name;
    end if;
  end loop;

  for legacy_constraint in
    select c.conrelid::pg_catalog.regclass as relation_id, c.conname
    from pg_catalog.pg_constraint as c
    join pg_catalog.pg_class as source_table on source_table.oid = c.conrelid
    join pg_catalog.pg_namespace as source_schema
      on source_schema.oid = source_table.relnamespace
    where c.contype = 'f'
      and source_schema.nspname = 'veroxa_private'
      and source_table.relname = any (relation_names)
      and c.confrelid =
        'veroxa_private.media_upload_sessions_v1'::pg_catalog.regclass
  loop
    legacy_constraint_count := legacy_constraint_count + 1;
    execute pg_catalog.format(
      'alter table %s drop constraint %I',
      legacy_constraint.relation_id,
      legacy_constraint.conname
    );
  end loop;

  if legacy_constraint_count <> 4 then
    raise exception
      'Task 35 expected four legacy durable-intake session FKs, found %',
      legacy_constraint_count;
  end if;
end;
$migration$;

alter table veroxa_private.durable_intake_object_bindings_v1
  add constraint durable_object_binding_upload_state_fk
  foreign key (upload_session_id, tenant_id, restaurant_id)
  references veroxa_private.durable_intake_upload_sessions_v1 (
    id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred;

alter table veroxa_private.durable_intake_correlation_roots_v1
  add constraint durable_correlation_upload_state_fk
  foreign key (upload_session_id, tenant_id, restaurant_id)
  references veroxa_private.durable_intake_upload_sessions_v1 (
    id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred;

alter table veroxa_private.durable_intakes_v1
  add constraint durable_intake_upload_state_fk
  foreign key (upload_session_id, tenant_id, restaurant_id)
  references veroxa_private.durable_intake_upload_sessions_v1 (
    id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred;

alter table veroxa_private.durable_intake_receipts_v1
  add constraint durable_receipt_upload_state_fk
  foreign key (upload_session_id, tenant_id, restaurant_id)
  references veroxa_private.durable_intake_upload_sessions_v1 (
    id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred;

-- Strengthen the accepted graph with exact composite edges. These Task 34
-- tables are empty here, so the forward constraints add no backfill or legacy
-- reinterpretation. A receipt cannot mix an intake, job, session, object,
-- observation, rights instruction, association instruction, or correlation
-- root from a different graph.
alter table veroxa_private.durable_intake_object_bindings_v1
  add constraint durable_object_binding_intent_graph_key unique (
    id, upload_intent_id, tenant_id, restaurant_id
  );

alter table veroxa_private.durable_intake_upload_sessions_v1
  add constraint durable_upload_state_intent_object_graph_fk
  foreign key (
    object_binding_id, upload_intent_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_object_bindings_v1 (
    id, upload_intent_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred;

alter table veroxa_private.durable_intakes_v1
  add constraint durable_intake_exact_graph_key unique (
    id, upload_intent_id, upload_session_id, object_binding_id,
    storage_observation_id, rights_instruction_id, association_instruction_id,
    correlation_root_id, tenant_id, restaurant_id
  );

alter table veroxa_private.durable_intake_receipts_v1
  add constraint durable_receipt_exact_intake_graph_fk
  foreign key (
    intake_id, upload_intent_id, upload_session_id, object_binding_id,
    storage_observation_id, rights_instruction_id, association_instruction_id,
    correlation_root_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intakes_v1 (
    id, upload_intent_id, upload_session_id, object_binding_id,
    storage_observation_id, rights_instruction_id, association_instruction_id,
    correlation_root_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred;

alter table veroxa_private.durable_intake_processing_jobs_v1
  add constraint durable_job_exact_graph_key unique (
    id, intake_id, object_binding_id, rights_instruction_id,
    association_instruction_id, correlation_root_id, tenant_id, restaurant_id
  );

alter table veroxa_private.durable_intake_receipts_v1
  add constraint durable_receipt_exact_job_graph_fk
  foreign key (
    processing_job_id, intake_id, object_binding_id, rights_instruction_id,
    association_instruction_id, correlation_root_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_processing_jobs_v1 (
    id, intake_id, object_binding_id, rights_instruction_id,
    association_instruction_id, correlation_root_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred;

alter table veroxa_private.durable_intake_receipts_v1
  add constraint durable_receipt_upload_state_graph_key unique (
    id, intake_id, upload_intent_id, upload_session_id, object_binding_id,
    storage_observation_id, correlation_root_id, tenant_id, restaurant_id
  );

alter table veroxa_private.durable_intake_upload_sessions_v1
  add constraint durable_upload_state_accepted_graph_fk
  foreign key (
    accepted_receipt_id, accepted_intake_id, upload_intent_id,
    id, object_binding_id,
    storage_observation_id, accepted_correlation_root_id,
    tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_receipts_v1 (
    id, intake_id, upload_intent_id, upload_session_id, object_binding_id,
    storage_observation_id, correlation_root_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred;

-- Append-only evidence cannot be edited or deleted, even by a future RPC.
create function veroxa_private.reject_durable_intake_state_history_mutation_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  raise exception 'durable intake upload-state history is immutable'
    using errcode = '55000';
end;
$function$;

revoke all on function
  veroxa_private.reject_durable_intake_state_history_mutation_v1()
from public, anon, authenticated, service_role;

create trigger durable_upload_state_transitions_immutable_v1
before update or delete
on veroxa_private.durable_intake_upload_state_transitions_v1
for each row execute function
  veroxa_private.reject_durable_intake_state_history_mutation_v1();

create trigger durable_upload_empty_receipts_immutable_v1
before update or delete
on veroxa_private.durable_intake_upload_empty_receipts_v1
for each row execute function
  veroxa_private.reject_durable_intake_state_history_mutation_v1();

create trigger durable_upload_recovery_bindings_immutable_v1
before update or delete
on veroxa_private.durable_intake_upload_recovery_bindings_v1
for each row execute function
  veroxa_private.reject_durable_intake_state_history_mutation_v1();

-- Tenant-first operational indexes. No digest is an identity or a cross-tenant
-- lookup key; deliberately identical bytes remain separate upload sessions.
create index durable_upload_sessions_state_due_v1
  on veroxa_private.durable_intake_upload_sessions_v1 (
    tenant_id, restaurant_id, state, transfer_expires_at, id
  ) where state in (
    'reserved', 'transferring', 'stored_pending_intake',
    'reconciling', 'needs_attention'
  );

create index durable_upload_state_transitions_history_v1
  on veroxa_private.durable_intake_upload_state_transitions_v1 (
    tenant_id, restaurant_id, upload_session_id, result_state_version, id
  );

create index durable_upload_recovery_bindings_session_v1
  on veroxa_private.durable_intake_upload_recovery_bindings_v1 (
    tenant_id, restaurant_id, upload_session_id, created_at, id
  );

-- Fail closed until Task 38 installs reviewed operation-specific policies and
-- grants. A browser, service-role token, object path, or client digest is never
-- authority to mutate this state machine.
alter table veroxa_private.durable_intake_upload_sessions_v1
  enable row level security;
alter table veroxa_private.durable_intake_upload_sessions_v1
  force row level security;
alter table veroxa_private.durable_intake_transfer_claims_v1
  enable row level security;
alter table veroxa_private.durable_intake_transfer_claims_v1
  force row level security;
alter table veroxa_private.durable_intake_upload_recovery_bindings_v1
  enable row level security;
alter table veroxa_private.durable_intake_upload_recovery_bindings_v1
  force row level security;
alter table veroxa_private.durable_intake_upload_empty_receipts_v1
  enable row level security;
alter table veroxa_private.durable_intake_upload_empty_receipts_v1
  force row level security;
alter table veroxa_private.durable_intake_upload_state_transitions_v1
  enable row level security;
alter table veroxa_private.durable_intake_upload_state_transitions_v1
  force row level security;

revoke all on table
  veroxa_private.durable_intake_upload_sessions_v1,
  veroxa_private.durable_intake_transfer_claims_v1,
  veroxa_private.durable_intake_upload_recovery_bindings_v1,
  veroxa_private.durable_intake_upload_empty_receipts_v1,
  veroxa_private.durable_intake_upload_state_transitions_v1
from public, anon, authenticated, service_role;

comment on table veroxa_private.durable_intake_upload_sessions_v1 is
  'Private eight-state CAS aggregate; accepted and empty terminal states are final.';
comment on table veroxa_private.durable_intake_upload_state_transitions_v1 is
  'Immutable server-recorded transition chain; stale, backward, and cross-tenant writes fail.';
comment on table veroxa_private.durable_intake_upload_empty_receipts_v1 is
  'Immutable race-safe exact-key absence proof; clocks and browser state are not proof.';
comment on table veroxa_private.durable_intake_upload_recovery_bindings_v1 is
  'Immutable typed binding between one upload-state version and one fenced recovery claim.';
comment on table veroxa_private.durable_intake_transfer_claims_v1 is
  'Private fenced transfer ownership; capability expiry never proves object absence.';

reset statement_timeout;
reset lock_timeout;
