-- Veroxa durable-intake atomic registration RPC v1.
--
-- Forward-only source for Task 36. This migration hardens the empty Task 34
-- and Task 35 durable-intake graph, adds one immutable trusted admission
-- envelope, records the ERR-T026 digest boundary, and creates one atomic,
-- exactly replayable registration RPC. It performs no Storage read, byte
-- download, authoritative full-object media digest computation, AI/provider
-- action, external write, deletion,
-- Ready transition, production migration apply, deployment, or customer action.

set lock_timeout = '5s';
set statement_timeout = '60s';

create schema if not exists veroxa_private;
revoke all on schema veroxa_private from public, anon, authenticated;

-- A dedicated non-login, non-bypass owner owns every application function
-- created by this migration and the inherited Task 35 immutable-transition
-- guard used by this boundary. One deliberately narrow Auth-session lock
-- helper remains owned by the canonical postgres migrator so the application
-- owner never receives direct Auth schema or table privilege.
-- The role receives only EXECUTE on that fixed helper; it receives no
-- durable-graph table privilege or caller EXECUTE grant here.
-- Task 38 installs the reviewed operation-specific RLS policies, graph grants,
-- schema usage, and caller EXECUTE grant; until then this RPC is dormant.
do $role$
declare
  owner_role_oid oid;
  migrator_role_oid oid;
  owner_membership_is_safe boolean;
begin
  -- Supabase migrations are required to execute after the CLI has stepped
  -- down to its canonical `postgres` migrator. Bind the temporary ownership
  -- bridge to that fixed role rather than CURRENT_USER: Supabase CLI 2.109.1
  -- and its PostgreSQL image can terminate the database connection when a
  -- role-membership GRANT targets CURRENT_USER. Failing closed here also
  -- prevents an unexpected session role from acquiring the NOLOGIN owner.
  select role_record.oid into migrator_role_oid
  from pg_catalog.pg_roles role_record
  where role_record.rolname = 'postgres'
    and not role_record.rolsuper
    and role_record.rolcreaterole;

  if current_user <> 'postgres'
    or migrator_role_oid is null then
    raise exception
      'Task 36 requires the canonical non-superuser postgres migration role';
  end if;

  select role_record.oid into owner_role_oid
  from pg_catalog.pg_roles role_record
  where role_record.rolname = 'veroxa_durable_intake_rpc_owner_v1';

  if owner_role_oid is null then
    create role veroxa_durable_intake_rpc_owner_v1
      nologin noinherit nosuperuser nocreatedb nocreaterole
      noreplication nobypassrls;
  else
    -- PostgreSQL 16+ records one automatic creator-admin edge when a
    -- non-superuser CREATEROLE principal creates a role. Its bootstrap grantor
    -- (OID 10), NOINHERIT, and SET FALSE options make it non-assumable and
    -- confer no runtime privilege. A hosted reset can preserve that cluster
    -- record with the owner role, so accept exactly that unavoidable edge and
    -- reject every other membership. PostgreSQL 15 must remain membership-free.
    select case
      when pg_catalog.current_setting('server_version_num')::integer >= 160000
      then (
        select pg_catalog.count(*) = 1
          and coalesce(
            pg_catalog.bool_and(
              membership.roleid = owner_role_oid
              and membership.member = migrator_role_oid
              and membership.grantor = 10::oid
              and membership.admin_option
              and (pg_catalog.to_jsonb(membership)->>'inherit_option')::boolean
                is false
              and (pg_catalog.to_jsonb(membership)->>'set_option')::boolean
                is false
            ),
            false
          )
        from pg_catalog.pg_auth_members membership
        where membership.roleid = owner_role_oid
           or membership.member = owner_role_oid
      )
      else not exists (
        select 1
        from pg_catalog.pg_auth_members membership
        where membership.roleid = owner_role_oid
           or membership.member = owner_role_oid
      )
    end into strict owner_membership_is_safe;

    -- A clean role can survive a hosted reset independently of transactional
    -- database DDL. Reuse only that exact inert shape; fail on attributes,
    -- settings, memberships, ownership, or direct privileges that could widen
    -- this SECURITY DEFINER boundary.
    if exists (
      select 1
      from pg_catalog.pg_roles role_record
      where role_record.oid = owner_role_oid
        and (
          role_record.rolcanlogin
          or role_record.rolinherit
          or role_record.rolsuper
          or role_record.rolcreatedb
          or role_record.rolcreaterole
          or role_record.rolreplication
          or role_record.rolbypassrls
          or role_record.rolconnlimit <> -1
          or role_record.rolconfig is not null
        )
    ) or not owner_membership_is_safe or exists (
      select 1
      from pg_catalog.pg_db_role_setting role_setting
      where role_setting.setrole = owner_role_oid
    ) then
      raise exception
        'Task 36 refuses unsafe pre-existing RPC owner role';
    end if;

    -- A hosted database reset may preserve the cluster role while dropping
    -- database-owned routines. Never attempt to administer platform-owned
    -- Auth ACLs here; reject every residual dependency instead.
    if exists (
      select 1
      from pg_catalog.pg_shdepend dependency
      where dependency.refclassid = 'pg_catalog.pg_authid'::regclass
        and dependency.refobjid = owner_role_oid
        and dependency.dbid in (
          0,
          (
            select database_record.oid
            from pg_catalog.pg_database database_record
            where database_record.datname = pg_catalog.current_database()
          )
        )
    ) then
      raise exception
        'Task 36 refuses unsafe pre-existing RPC owner role';
    end if;
  end if;
end;
$role$;

-- The canonical Supabase postgres role can inspect and row-lock Auth sessions
-- but cannot delegate the Auth owners' schema/table ACLs. Bind the one narrow
-- SECURITY DEFINER bridge below to that existing baseline and fail at
-- migration time if the platform changes it.
do $auth_session_bridge_prerequisite$
begin
  if not exists (
    select 1
    from pg_catalog.pg_roles role_record
    where role_record.rolname = 'postgres'
      and not role_record.rolsuper
      and role_record.rolbypassrls
  )
  or pg_catalog.to_regclass('auth.sessions') is null
  or not pg_catalog.has_schema_privilege(
    'postgres', 'auth', 'USAGE'
  )
  or not pg_catalog.has_table_privilege(
    'postgres', 'auth.sessions', 'SELECT'
  )
  or not pg_catalog.has_table_privilege(
    'postgres', 'auth.sessions', 'UPDATE'
  ) then
    raise exception
      'Task 36 requires the canonical postgres Auth-session lock baseline';
  end if;
end;
$auth_session_bridge_prerequisite$;

-- Task 34 and Task 35 intentionally exposed no writer. Refuse forward
-- hardening if privileged out-of-band writes nevertheless populated a table
-- whose shape is strengthened below; such rows require explicit reconciliation.
do $prerequisite$
declare
  relation_name text;
  relation_row_count bigint;
  relation_names constant text[] := array[
    'durable_intake_upload_intents_v1',
    'durable_intake_upload_sessions_v1',
    'durable_intake_object_bindings_v1',
    'durable_intake_storage_observations_v1',
    'durable_intake_correlation_roots_v1',
    'durable_intake_upload_state_transitions_v1',
    'durable_intake_upload_recovery_bindings_v1',
    'durable_intake_rights_instructions_v1',
    'durable_intake_association_instructions_v1',
    'durable_intakes_v1',
    'durable_intake_processing_jobs_v1',
    'durable_intake_receipts_v1',
    'durable_intake_audit_events_v1'
  ];
begin
  foreach relation_name in array relation_names loop
    if pg_catalog.to_regclass(
      pg_catalog.format('veroxa_private.%I', relation_name)
    ) is null then
      raise exception 'Task 36 prerequisite relation missing: %', relation_name;
    end if;

    execute pg_catalog.format(
      'select count(*) from veroxa_private.%I', relation_name
    ) into strict relation_row_count;

    if relation_row_count <> 0 then
      raise exception
        'Task 36 refuses to harden non-empty prerequisite table: %',
        relation_name;
    end if;
  end loop;
end;
$prerequisite$;

-- ERR-T026-DIGEST-BOUNDARY-001: the immutable accepted receipt records only
-- that authoritative full-byte evidence is pending. A later browser-independent
-- worker appends separate evidence and never updates this receipt.
alter table veroxa_private.durable_intake_receipts_v1
  add column digest_evidence_state text not null
    default 'pending_async_verification'
    check (digest_evidence_state = 'pending_async_verification');

-- Bind rights and association versions to the exact session and actor graph.
-- These tables are empty by construction, so no historical value is inferred.
alter table veroxa_private.durable_intake_rights_instructions_v1
  add column upload_session_id uuid not null,
  add column predecessor_instruction_version integer
    generated always as (instruction_version - 1) stored;

alter table veroxa_private.durable_intake_association_instructions_v1
  add column upload_session_id uuid not null,
  add column predecessor_instruction_version integer
    generated always as (instruction_version - 1) stored;

alter table veroxa_private.durable_intake_audit_events_v1
  add column actor_id uuid
    references public.veroxa_user_profiles(user_id) on delete restrict,
  add constraint durable_audit_actor_authority_v1 check (
    (actor_authority_class = 'authenticated_restaurant_user'
      and actor_id is not null)
    or
    (actor_authority_class <> 'authenticated_restaurant_user')
  );

-- Exact graph keys support composite foreign keys instead of relying on a UUID
-- alone as tenant, actor, generation, or causal authority.
alter table veroxa_private.durable_intake_upload_intents_v1
  add constraint durable_intent_actor_graph_key unique (
    id, actor_id, tenant_id, restaurant_id
  ),
  add constraint durable_intent_deadline_graph_key unique (
    id, transfer_expires_at, client_retry_expires_at,
    tenant_id, restaurant_id
  );

alter table veroxa_private.durable_intake_upload_sessions_v1
  add constraint durable_upload_session_actor_graph_key unique (
    id, actor_id, tenant_id, restaurant_id
  ),
  add constraint durable_upload_session_identity_graph_key unique (
    id, actor_id, upload_intent_id, object_binding_id,
    tenant_id, restaurant_id
  ),
  add constraint durable_upload_session_intent_deadline_fk foreign key (
    upload_intent_id, transfer_expires_at, client_retry_expires_at,
    tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_upload_intents_v1 (
    id, transfer_expires_at, client_retry_expires_at,
    tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred
  ;

alter table veroxa_private.durable_intake_object_bindings_v1
  add constraint durable_object_binding_generation_graph_key unique (
    id, upload_intent_id, upload_session_id,
    stored_original_id, logical_generation_id,
    tenant_id, restaurant_id
  ),
  add constraint durable_object_binding_session_graph_key unique (
    id, upload_intent_id, upload_session_id, tenant_id, restaurant_id
  ),
  add constraint durable_object_binding_session_identity_key unique (
    id, upload_session_id, tenant_id, restaurant_id
  );

alter table veroxa_private.durable_intake_storage_observations_v1
  add constraint durable_observation_object_graph_key unique (
    id, object_binding_id, tenant_id, restaurant_id
  ),
  add constraint durable_observation_evidence_graph_key unique (
    id, object_binding_id, canonical_observation_sha256,
    observation_tokens_sha256, tenant_id, restaurant_id
  ),
  add constraint durable_observation_complete_identity_v1 check (
    observation_state <> 'observed'
    or (
      (provider_object_id is not null or provider_catalog_row_id is not null)
      and provider_created_token is not null
      and provider_updated_token is not null
      and (
        provider_generation is not null
        or provider_version is not null
        or provider_checksum_token is not null
        or provider_entity_tag is not null
      )
      and pg_catalog.char_length(provider_created_token) between 1 and 512
      and pg_catalog.char_length(provider_updated_token) between 1 and 512
    )
  );

alter table veroxa_private.durable_intake_correlation_roots_v1
  add constraint durable_correlation_exact_graph_key unique (
    id, upload_intent_id, upload_session_id, object_binding_id,
    storage_observation_id, tenant_id, restaurant_id
  ),
  add constraint durable_correlation_consumer_graph_key unique (
    id, upload_session_id, object_binding_id, storage_observation_id,
    tenant_id, restaurant_id
  ),
  add constraint durable_correlation_object_graph_fk foreign key (
    object_binding_id, upload_intent_id, upload_session_id,
    tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_object_bindings_v1 (
    id, upload_intent_id, upload_session_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  add constraint durable_correlation_observation_graph_fk foreign key (
    storage_observation_id, object_binding_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_storage_observations_v1 (
    id, object_binding_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred;

alter table veroxa_private.durable_intake_upload_state_transitions_v1
  add constraint durable_upload_transition_identity_key unique (
    id, upload_session_id, tenant_id, restaurant_id
  );

-- T035 allowed a recovery binding only while the destination remained in a
-- recovery state. A successful reconciling -> accepted transition must retain
-- the exact binding that fenced that decision; the accepted aggregate itself
-- still clears its active pointer. The ordinary stored -> accepted path has no
-- recovery proof and therefore keeps this column null.
alter table veroxa_private.durable_intake_upload_state_transitions_v1
  drop constraint durable_intake_upload_state_transitions_v1_check4,
  add constraint durable_upload_transition_recovery_proof_v1 check (
    (to_state in ('reconciling', 'needs_attention')
      and recovery_binding_id is not null)
    or
    (from_state = 'reconciling' and to_state = 'accepted'
      and recovery_binding_id is not null)
    or
    (not (
      to_state in ('reconciling', 'needs_attention')
      or (from_state = 'reconciling' and to_state = 'accepted')
    ) and recovery_binding_id is null)
  );

-- The Task 34 partial indexes confused historical state with currentness and
-- prevented a later append-only active version. A current version is now the
-- row for which no exact successor exists; one predecessor has at most one
-- successor, and the composite FK proves a contiguous same-graph version.
drop index veroxa_private.durable_intake_rights_current_v1;
drop index veroxa_private.durable_intake_association_current_v1;

alter table veroxa_private.durable_intake_rights_instructions_v1
  add constraint durable_rights_exact_lineage_key unique (
    id, instruction_key, instruction_version, object_binding_id,
    upload_session_id, storage_observation_id, correlation_root_id,
    tenant_id, restaurant_id
  ),
  add constraint durable_rights_exact_graph_key unique (
    id, object_binding_id, upload_session_id, storage_observation_id,
    correlation_root_id, tenant_id, restaurant_id
  ),
  add constraint durable_rights_object_session_fk foreign key (
    object_binding_id, upload_session_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_object_bindings_v1 (
    id, upload_session_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  add constraint durable_rights_actor_session_fk foreign key (
    upload_session_id, authorizing_actor_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_upload_sessions_v1 (
    id, actor_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  add constraint durable_rights_observation_graph_fk foreign key (
    storage_observation_id, object_binding_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_storage_observations_v1 (
    id, object_binding_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  add constraint durable_rights_root_graph_fk foreign key (
    correlation_root_id, upload_session_id, object_binding_id,
    storage_observation_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_correlation_roots_v1 (
    id, upload_session_id, object_binding_id, storage_observation_id,
    tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  add constraint durable_rights_predecessor_graph_fk foreign key (
    supersedes_instruction_id, instruction_key,
    predecessor_instruction_version, object_binding_id,
    upload_session_id, storage_observation_id, correlation_root_id,
    tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_rights_instructions_v1 (
    id, instruction_key, instruction_version, object_binding_id,
    upload_session_id, storage_observation_id, correlation_root_id,
    tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred;

create unique index durable_rights_one_successor_v1
  on veroxa_private.durable_intake_rights_instructions_v1 (
    supersedes_instruction_id
  ) where supersedes_instruction_id is not null;

create index durable_rights_current_lookup_v1
  on veroxa_private.durable_intake_rights_instructions_v1 (
    tenant_id, restaurant_id, object_binding_id, instruction_version desc, id
  );

alter table veroxa_private.durable_intake_association_instructions_v1
  add column association_authorization_sha256 text not null check (
    association_authorization_sha256 ~ '^[0-9a-f]{64}$'
  ),
  add constraint durable_association_exact_lineage_key unique (
    id, instruction_key, instruction_version, object_binding_id,
    upload_session_id, storage_observation_id, rights_instruction_id,
    correlation_root_id, tenant_id, restaurant_id
  ),
  add constraint durable_association_predecessor_lineage_key unique (
    id, instruction_key, instruction_version, object_binding_id,
    upload_session_id, storage_observation_id, correlation_root_id,
    tenant_id, restaurant_id
  ),
  add constraint durable_association_exact_graph_key unique (
    id, object_binding_id, upload_session_id, storage_observation_id,
    rights_instruction_id, correlation_root_id, tenant_id, restaurant_id
  ),
  add constraint durable_association_object_session_fk foreign key (
    object_binding_id, upload_session_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_object_bindings_v1 (
    id, upload_session_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  add constraint durable_association_actor_session_fk foreign key (
    upload_session_id, authorizing_actor_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_upload_sessions_v1 (
    id, actor_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  add constraint durable_association_rights_graph_fk foreign key (
    rights_instruction_id, object_binding_id, upload_session_id,
    storage_observation_id, correlation_root_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_rights_instructions_v1 (
    id, object_binding_id, upload_session_id, storage_observation_id,
    correlation_root_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  add constraint durable_association_predecessor_graph_fk foreign key (
    supersedes_instruction_id, instruction_key,
    predecessor_instruction_version, object_binding_id,
    upload_session_id, storage_observation_id, correlation_root_id,
    tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_association_instructions_v1 (
    id, instruction_key, instruction_version, object_binding_id,
    upload_session_id, storage_observation_id, correlation_root_id,
    tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  add constraint durable_association_mode_state_v1 check (
    (association_mode = 'unassociated' and state <> 'active_candidate')
    or
    (association_mode = 'restaurant_supplied_candidate'
      and state <> 'active_unassociated')
  ),
  add constraint durable_association_truth_target_v1 check (
    (association_mode = 'unassociated'
      and target_type is null
      and target_id is null
      and target_version is null
      and truth_snapshot_id is null
      and truth_snapshot_sha256 is null)
    or
    (association_mode = 'restaurant_supplied_candidate'
      and target_type = 'restaurant_truth_field'
      and target_id is not null
      and target_version is not null
      and target_version ~ '^[0-9a-f]{64}$'
      and truth_snapshot_id is not null
      and truth_snapshot_id = target_id
      and truth_snapshot_sha256 is not null
      and truth_snapshot_sha256 ~ '^[0-9a-f]{64}$')
  );

create unique index durable_association_one_successor_v1
  on veroxa_private.durable_intake_association_instructions_v1 (
    supersedes_instruction_id
  ) where supersedes_instruction_id is not null;

create index durable_association_current_lookup_v1
  on veroxa_private.durable_intake_association_instructions_v1 (
    tenant_id, restaurant_id, object_binding_id, instruction_version desc, id
  );

-- Same-root composite causal edges make a foreign-root parent impossible even
-- when tenant and restaurant match.
alter table veroxa_private.durable_intake_audit_events_v1
  add constraint durable_audit_same_root_key unique (
    id, correlation_root_id, tenant_id, restaurant_id
  ),
  add constraint durable_audit_causation_same_root_fk foreign key (
    causation_event_id, correlation_root_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_audit_events_v1 (
    id, correlation_root_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  add constraint durable_audit_parent_same_root_fk foreign key (
    parent_event_id, correlation_root_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_audit_events_v1 (
    id, correlation_root_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred;

-- One immutable trusted admission contains every versioned semantic input.
-- The public RPC receives only this opaque ID and the canonical request hash.
-- A later trusted route may create admissions under Task 38 policy; browser
-- callers never gain direct table access.
create table veroxa_private.durable_intake_registration_admissions_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  tenant_id uuid not null,
  restaurant_id uuid not null,
  actor_id uuid not null,
  auth_session_id uuid not null,
  auth_session_aal text not null check (auth_session_aal in ('aal1', 'aal2')),
  auth_session_method_sha256 text not null check (
    auth_session_method_sha256 ~ '^[0-9a-f]{64}$'
  ),
  auth_session_issued_at timestamptz not null,
  auth_session_expires_at timestamptz not null,
  actor_authority_class text not null
    default 'authenticated_restaurant_user'
    check (actor_authority_class = 'authenticated_restaurant_user'),
  upload_intent_id uuid not null,
  upload_session_id uuid not null,
  object_binding_id uuid not null,
  storage_observation_id uuid not null,
  expected_upload_intent_request_sha256 text not null check (
    expected_upload_intent_request_sha256 ~ '^[0-9a-f]{64}$'
  ),
  expected_upload_intent_contract_version integer not null
    check (expected_upload_intent_contract_version > 0),
  expected_upload_intent_schema_version integer not null
    check (expected_upload_intent_schema_version > 0),
  expected_upload_intent_policy_version text not null check (
    pg_catalog.char_length(expected_upload_intent_policy_version)
      between 1 and 128
  ),
  expected_session_state text not null check (
    expected_session_state in ('stored_pending_intake', 'reconciling')
  ),
  expected_session_state_version bigint not null
    check (expected_session_state_version >= 1),
  expected_last_transition_id uuid not null,
  recovery_binding_id uuid,
  registration_operation_id uuid not null,
  registration_request_sha256 text not null
    check (registration_request_sha256 ~ '^[0-9a-f]{64}$'),
  registration_contract_version integer not null
    check (registration_contract_version > 0),
  registration_schema_version integer not null
    check (registration_schema_version > 0),
  registration_policy_version text not null
    check (pg_catalog.char_length(registration_policy_version) between 1 and 128),
  rights_provenance_class text not null check (
    rights_provenance_class in (
      'restaurant_created', 'restaurant_owned', 'licensed',
      'commissioned', 'other_supported'
    )
  ),
  rights_attestation_version text not null
    check (pg_catalog.char_length(rights_attestation_version) between 1 and 128),
  rights_private_use_scopes jsonb not null check (
    pg_catalog.jsonb_typeof(rights_private_use_scopes) = 'array'
    and pg_catalog.jsonb_array_length(rights_private_use_scopes) between 1 and 8
    and rights_private_use_scopes <@ '["storage","technical_verification","safe_transformation","internal_assessment","package_preparation","internal_team_review"]'::jsonb
  ),
  rights_restrictions jsonb not null default '{}'::jsonb
    check (rights_restrictions = '{}'::jsonb),
  rights_evidence_class text,
  rights_evidence_reference text,
  rights_state text not null check (rights_state in ('active', 'restricted')),
  rights_schema_version integer not null check (rights_schema_version > 0),
  rights_policy_version text not null
    check (pg_catalog.char_length(rights_policy_version) between 1 and 128),
  rights_expires_at timestamptz,
  association_mode text not null check (
    association_mode in ('unassociated', 'restaurant_supplied_candidate')
  ),
  association_target_type text check (
    association_target_type is null
    or association_target_type = 'restaurant_truth_field'
  ),
  association_target_id uuid,
  association_target_version text check (
    association_target_version is null
    or association_target_version ~ '^[0-9a-f]{64}$'
  ),
  association_truth_snapshot_id uuid,
  association_truth_snapshot_sha256 text check (
    association_truth_snapshot_sha256 is null
    or association_truth_snapshot_sha256 ~ '^[0-9a-f]{64}$'
  ),
  association_protected_context jsonb not null default '{}'::jsonb
    check (association_protected_context = '{}'::jsonb),
  association_schema_version integer not null
    check (association_schema_version > 0),
  association_policy_version text not null
    check (pg_catalog.char_length(association_policy_version) between 1 and 128),
  workflow_graph_id text not null
    check (pg_catalog.char_length(workflow_graph_id) between 1 and 128),
  workflow_version text not null
    check (pg_catalog.char_length(workflow_version) between 1 and 128),
  job_stage_contract_version integer not null
    check (job_stage_contract_version > 0),
  job_priority_class text not null default 'standard'
    check (job_priority_class = 'standard'),
  job_max_attempts integer not null check (job_max_attempts between 1 and 20),
  receipt_schema_version integer not null check (receipt_schema_version > 0),
  receipt_policy_version text not null
    check (pg_catalog.char_length(receipt_policy_version) between 1 and 128),
  event_schema_version integer not null check (event_schema_version > 0),
  admission_schema_version integer not null check (admission_schema_version > 0),
  admission_policy_version text not null
    check (pg_catalog.char_length(admission_policy_version) between 1 and 128),
  admission_expires_at timestamptz not null,
  admitted_at timestamptz not null default pg_catalog.clock_timestamp(),
  canonical_admission_sha256 text not null
    check (canonical_admission_sha256 ~ '^[0-9a-f]{64}$'),
  external_action_allowed boolean not null default false
    check (not external_action_allowed),
  provider_execution_allowed boolean not null default false
    check (not provider_execution_allowed),
  deletion_allowed boolean not null default false check (not deletion_allowed),
  unique (id, tenant_id, restaurant_id),
  unique (id, registration_request_sha256, tenant_id, restaurant_id),
  unique (
    id, registration_operation_id, registration_request_sha256,
    registration_contract_version, registration_schema_version,
    registration_policy_version, actor_id, auth_session_id,
    auth_session_aal, auth_session_method_sha256,
    auth_session_issued_at, auth_session_expires_at,
    upload_intent_id,
    upload_session_id, object_binding_id, storage_observation_id,
    tenant_id, restaurant_id
  ),
  unique (tenant_id, restaurant_id, registration_operation_id),
  foreign key (upload_intent_id, actor_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_upload_intents_v1 (
      id, actor_id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (
    upload_session_id, actor_id, upload_intent_id, object_binding_id,
    tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_upload_sessions_v1 (
    id, actor_id, upload_intent_id, object_binding_id,
    tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  foreign key (
    object_binding_id, upload_intent_id, upload_session_id,
    tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_object_bindings_v1 (
    id, upload_intent_id, upload_session_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  foreign key (
    storage_observation_id, object_binding_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_storage_observations_v1 (
    id, object_binding_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  foreign key (
    expected_last_transition_id, upload_session_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_upload_state_transitions_v1 (
    id, upload_session_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  foreign key (
    recovery_binding_id, upload_session_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_upload_recovery_bindings_v1 (
    id, upload_session_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  check (tenant_id = restaurant_id),
  check (auth_session_expires_at > auth_session_issued_at),
  check (auth_session_issued_at <= admitted_at),
  check (auth_session_expires_at > admitted_at),
  check (admission_expires_at <= auth_session_expires_at),
  check (admission_expires_at > admitted_at),
  check (
    (rights_evidence_class is null and rights_evidence_reference is null)
    or
    (rights_evidence_class is not null
      and rights_evidence_reference is not null
      and pg_catalog.char_length(rights_evidence_class) between 1 and 128
      and pg_catalog.char_length(rights_evidence_reference) between 1 and 256)
  ),
  check (
    (expected_session_state = 'stored_pending_intake'
      and recovery_binding_id is null)
    or
    (expected_session_state = 'reconciling'
      and recovery_binding_id is not null)
  ),
  check (
    (association_mode = 'unassociated'
      and association_target_type is null
      and association_target_id is null
      and association_target_version is null
      and association_truth_snapshot_id is null
      and association_truth_snapshot_sha256 is null)
    or
    (association_mode = 'restaurant_supplied_candidate'
      and association_target_type = 'restaurant_truth_field'
      and association_target_id is not null
      and association_target_version is not null
      and association_target_version ~ '^[0-9a-f]{64}$'
      and association_truth_snapshot_id is not null
      and association_truth_snapshot_id = association_target_id
      and association_truth_snapshot_sha256 is not null
      and association_truth_snapshot_sha256 ~ '^[0-9a-f]{64}$')
  )
);

create index durable_registration_admission_actor_v1
  on veroxa_private.durable_intake_registration_admissions_v1 (
    tenant_id, restaurant_id, actor_id, admitted_at, id
  );

alter table veroxa_private.durable_intake_registration_admissions_v1
  add constraint durable_registration_admission_decision_graph_key unique (
    id, registration_operation_id, actor_id, auth_session_id,
    auth_session_aal, auth_session_method_sha256,
    auth_session_issued_at, auth_session_expires_at,
    upload_intent_id,
    upload_session_id, object_binding_id, storage_observation_id,
    tenant_id, restaurant_id
  );

-- Restaurant-general, pre-folded current authorization decision. Absence is
-- denial. The trusted evaluator records every applicable scope and reserves
-- quota before issuing a decision valid for at most five minutes. A successor
-- is append-only revocation: the RPC accepts only a leaf decision and locks the
-- admission first, serializing a concurrent successor through the deferred FK.
create table veroxa_private.durable_intake_registration_eligibility_decisions_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  tenant_id uuid not null,
  restaurant_id uuid not null,
  actor_id uuid not null,
  auth_session_id uuid not null,
  auth_session_aal text not null check (auth_session_aal in ('aal1', 'aal2')),
  auth_session_method_sha256 text not null check (
    auth_session_method_sha256 ~ '^[0-9a-f]{64}$'
  ),
  auth_session_issued_at timestamptz not null,
  auth_session_expires_at timestamptz not null,
  registration_admission_id uuid not null,
  registration_operation_id uuid not null,
  upload_intent_id uuid not null,
  upload_session_id uuid not null,
  object_binding_id uuid not null,
  storage_observation_id uuid not null,
  decision_key uuid not null,
  decision_version integer not null check (decision_version > 0),
  supersedes_decision_id uuid,
  predecessor_decision_version integer
    generated always as (decision_version - 1) stored,
  authority_membership_id uuid not null,
  authority_membership_updated_at timestamptz not null,
  authority_restaurant_updated_at timestamptz not null,
  authority_profile_updated_at timestamptz not null,
  authority_snapshot_sha256 text not null check (
    authority_snapshot_sha256 ~ '^[0-9a-f]{64}$'
  ),
  capability_binding_sha256 text not null check (
    capability_binding_sha256 ~ '^[0-9a-f]{64}$'
  ),
  operation_class text not null
    default 'durable_intake_registration'
    check (operation_class = 'durable_intake_registration'),
  release_id text not null
    check (pg_catalog.char_length(release_id) between 1 and 128),
  environment text not null
    check (pg_catalog.char_length(environment) between 1 and 64),
  cohort_key text not null
    check (pg_catalog.char_length(cohort_key) between 1 and 128),
  workflow_graph_id text not null
    check (pg_catalog.char_length(workflow_graph_id) between 1 and 128),
  workflow_version text not null
    check (pg_catalog.char_length(workflow_version) between 1 and 128),
  rollout_control_version text not null check (
    pg_catalog.char_length(rollout_control_version) between 1 and 128
  ),
  authorization_rule_version text not null check (
    pg_catalog.char_length(authorization_rule_version) between 1 and 128
  ),
  quota_policy_version text not null check (
    pg_catalog.char_length(quota_policy_version) between 1 and 128
  ),
  evaluated_scopes jsonb not null check (
    pg_catalog.jsonb_typeof(evaluated_scopes) = 'array'
    and pg_catalog.jsonb_array_length(evaluated_scopes) between 1 and 32
  ),
  quota_reservation_id uuid not null,
  quota_reservation_units integer not null
    check (quota_reservation_units between 1 and 1000),
  rollout_enabled boolean not null,
  emergency_stop_active boolean not null,
  authorization_result text not null
    check (authorization_result in ('allowed', 'blocked', 'uncertain')),
  quota_result text not null
    check (quota_result in ('allowed', 'blocked', 'uncertain')),
  eligibility_result text not null
    check (eligibility_result in ('allowed', 'blocked', 'uncertain')),
  decision_schema_version integer not null
    check (decision_schema_version > 0),
  decision_policy_version text not null check (
    pg_catalog.char_length(decision_policy_version) between 1 and 128
  ),
  evaluated_at timestamptz not null default pg_catalog.clock_timestamp(),
  expires_at timestamptz not null,
  canonical_decision_sha256 text not null check (
    canonical_decision_sha256 ~ '^[0-9a-f]{64}$'
  ),
  external_action_allowed boolean not null default false
    check (not external_action_allowed),
  provider_execution_allowed boolean not null default false
    check (not provider_execution_allowed),
  deletion_allowed boolean not null default false check (not deletion_allowed),
  unique (id, tenant_id, restaurant_id),
  unique (id, decision_version, canonical_decision_sha256,
    rollout_control_version, authorization_rule_version,
    quota_policy_version, capability_binding_sha256,
    authority_membership_id, authority_membership_updated_at,
    authority_restaurant_updated_at, authority_profile_updated_at,
    authority_snapshot_sha256,
    auth_session_id, auth_session_aal, auth_session_method_sha256,
    auth_session_issued_at, auth_session_expires_at,
    registration_admission_id, tenant_id, restaurant_id),
  unique (decision_key, decision_version),
  unique (registration_admission_id, decision_version),
  unique (tenant_id, restaurant_id, quota_reservation_id),
  unique (
    id, decision_key, decision_version,
    registration_admission_id, registration_operation_id, actor_id,
    auth_session_id, auth_session_aal, auth_session_method_sha256,
    auth_session_issued_at, auth_session_expires_at,
    upload_intent_id, upload_session_id, object_binding_id,
    storage_observation_id, authority_membership_id,
    authority_membership_updated_at, authority_restaurant_updated_at,
    authority_profile_updated_at, authority_snapshot_sha256,
    capability_binding_sha256,
    tenant_id, restaurant_id
  ),
  foreign key (
    registration_admission_id, registration_operation_id, actor_id,
    auth_session_id, auth_session_aal, auth_session_method_sha256,
    auth_session_issued_at, auth_session_expires_at,
    upload_intent_id, upload_session_id, object_binding_id,
    storage_observation_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_registration_admissions_v1 (
    id, registration_operation_id, actor_id,
    auth_session_id, auth_session_aal, auth_session_method_sha256,
    auth_session_issued_at, auth_session_expires_at,
    upload_intent_id,
    upload_session_id, object_binding_id, storage_observation_id,
    tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  foreign key (
    supersedes_decision_id, decision_key, predecessor_decision_version,
    registration_admission_id, registration_operation_id, actor_id,
    auth_session_id, auth_session_aal, auth_session_method_sha256,
    auth_session_issued_at, auth_session_expires_at,
    upload_intent_id, upload_session_id, object_binding_id,
    storage_observation_id, authority_membership_id,
    authority_membership_updated_at, authority_restaurant_updated_at,
    authority_profile_updated_at, authority_snapshot_sha256,
    capability_binding_sha256,
    tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_registration_eligibility_decisions_v1 (
    id, decision_key, decision_version,
    registration_admission_id, registration_operation_id, actor_id,
    auth_session_id, auth_session_aal, auth_session_method_sha256,
    auth_session_issued_at, auth_session_expires_at,
    upload_intent_id, upload_session_id, object_binding_id,
    storage_observation_id, authority_membership_id,
    authority_membership_updated_at, authority_restaurant_updated_at,
    authority_profile_updated_at, authority_snapshot_sha256,
    capability_binding_sha256,
    tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  check (tenant_id = restaurant_id),
  check (auth_session_expires_at > auth_session_issued_at),
  check (auth_session_issued_at <= evaluated_at),
  check (auth_session_expires_at > evaluated_at),
  check (expires_at <= auth_session_expires_at),
  check (
    (decision_version = 1 and supersedes_decision_id is null)
    or (decision_version > 1 and supersedes_decision_id is not null)
  ),
  check (expires_at > evaluated_at),
  check (expires_at <= evaluated_at + interval '5 minutes'),
  check (
    (eligibility_result = 'allowed'
      and rollout_enabled and not emergency_stop_active
      and authorization_result = 'allowed' and quota_result = 'allowed')
    or
    (eligibility_result = 'blocked' and (
      not rollout_enabled or emergency_stop_active
      or authorization_result = 'blocked' or quota_result = 'blocked'
    ))
    or
    (eligibility_result = 'uncertain'
      and rollout_enabled and not emergency_stop_active
      and authorization_result <> 'blocked' and quota_result <> 'blocked'
      and (authorization_result = 'uncertain' or quota_result = 'uncertain'))
  )
);

create unique index durable_registration_eligibility_one_successor_v1
  on veroxa_private.durable_intake_registration_eligibility_decisions_v1 (
    supersedes_decision_id
  ) where supersedes_decision_id is not null;

create index durable_registration_eligibility_current_v1
  on veroxa_private.durable_intake_registration_eligibility_decisions_v1 (
    tenant_id, restaurant_id, registration_admission_id,
    decision_version desc, id
  );

alter table veroxa_private.durable_intake_registration_admissions_v1
  add column eligibility_decision_id uuid not null,
  add column eligibility_decision_version integer not null
    check (eligibility_decision_version > 0),
  add column eligibility_decision_sha256 text not null check (
    eligibility_decision_sha256 ~ '^[0-9a-f]{64}$'
  ),
  add column eligibility_capability_binding_sha256 text not null check (
    eligibility_capability_binding_sha256 ~ '^[0-9a-f]{64}$'
  ),
  add column eligibility_rollout_control_version text not null check (
    pg_catalog.char_length(eligibility_rollout_control_version)
      between 1 and 128
  ),
  add column eligibility_authorization_rule_version text not null check (
    pg_catalog.char_length(eligibility_authorization_rule_version)
      between 1 and 128
  ),
  add column eligibility_quota_policy_version text not null check (
    pg_catalog.char_length(eligibility_quota_policy_version)
      between 1 and 128
  ),
  add column authority_membership_id uuid not null,
  add column authority_membership_updated_at timestamptz not null,
  add column authority_restaurant_updated_at timestamptz not null,
  add column authority_profile_updated_at timestamptz not null,
  add column authority_snapshot_sha256 text not null check (
    authority_snapshot_sha256 ~ '^[0-9a-f]{64}$'
  ),
  add constraint durable_registration_admission_decision_fk foreign key (
    eligibility_decision_id, eligibility_decision_version,
    eligibility_decision_sha256, eligibility_rollout_control_version,
    eligibility_authorization_rule_version,
    eligibility_quota_policy_version,
    eligibility_capability_binding_sha256,
    authority_membership_id, authority_membership_updated_at,
    authority_restaurant_updated_at, authority_profile_updated_at,
    authority_snapshot_sha256,
    auth_session_id, auth_session_aal, auth_session_method_sha256,
    auth_session_issued_at, auth_session_expires_at,
    id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_registration_eligibility_decisions_v1 (
    id, decision_version, canonical_decision_sha256,
    rollout_control_version, authorization_rule_version,
    quota_policy_version, capability_binding_sha256,
    authority_membership_id, authority_membership_updated_at,
    authority_restaurant_updated_at, authority_profile_updated_at,
    authority_snapshot_sha256,
    auth_session_id, auth_session_aal, auth_session_method_sha256,
    auth_session_issued_at, auth_session_expires_at,
    registration_admission_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred;

alter table veroxa_private.durable_intake_registration_admissions_v1
  add constraint durable_registration_admission_decision_snapshot_key unique (
    id, eligibility_decision_id, eligibility_decision_version,
    eligibility_decision_sha256, eligibility_rollout_control_version,
    eligibility_authorization_rule_version,
    eligibility_quota_policy_version,
    eligibility_capability_binding_sha256,
    authority_membership_id, authority_membership_updated_at,
    authority_restaurant_updated_at, authority_profile_updated_at,
    authority_snapshot_sha256,
    auth_session_id, auth_session_aal, auth_session_method_sha256,
    auth_session_issued_at, auth_session_expires_at,
    tenant_id, restaurant_id
  );

-- Bind every intake to the exact immutable admission that authorized it.
alter table veroxa_private.durable_intakes_v1
  add column registration_admission_id uuid not null,
  add column registration_auth_session_id uuid not null,
  add column registration_auth_session_aal text not null check (
    registration_auth_session_aal in ('aal1', 'aal2')
  ),
  add column registration_auth_session_method_sha256 text not null check (
    registration_auth_session_method_sha256 ~ '^[0-9a-f]{64}$'
  ),
  add column registration_auth_session_issued_at timestamptz not null,
  add column registration_auth_session_expires_at timestamptz not null,
  add column registration_contract_version integer not null
    check (registration_contract_version > 0),
  add column registration_eligibility_decision_id uuid not null,
  add column registration_eligibility_decision_version integer not null
    check (registration_eligibility_decision_version > 0),
  add column registration_eligibility_decision_sha256 text not null check (
    registration_eligibility_decision_sha256 ~ '^[0-9a-f]{64}$'
  ),
  add column registration_eligibility_capability_binding_sha256 text not null
    check (
      registration_eligibility_capability_binding_sha256 ~ '^[0-9a-f]{64}$'
    ),
  add column registration_rollout_control_version text not null check (
    pg_catalog.char_length(registration_rollout_control_version)
      between 1 and 128
  ),
  add column registration_authorization_rule_version text not null check (
    pg_catalog.char_length(registration_authorization_rule_version)
      between 1 and 128
  ),
  add column registration_quota_policy_version text not null check (
    pg_catalog.char_length(registration_quota_policy_version)
      between 1 and 128
  ),
  add column registration_authority_membership_id uuid not null,
  add column registration_authority_membership_updated_at timestamptz not null,
  add column registration_authority_restaurant_updated_at timestamptz not null,
  add column registration_authority_profile_updated_at timestamptz not null,
  add column registration_authority_snapshot_sha256 text not null check (
    registration_authority_snapshot_sha256 ~ '^[0-9a-f]{64}$'
  ),
  add constraint durable_intake_admission_graph_fk foreign key (
    registration_admission_id, registration_request_sha256,
    tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_registration_admissions_v1 (
    id, registration_request_sha256, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  add constraint durable_intake_exact_admission_graph_fk foreign key (
    registration_admission_id, registration_operation_id,
    registration_request_sha256, registration_contract_version,
    registration_schema_version, registration_policy_version, actor_id,
    registration_auth_session_id, registration_auth_session_aal,
    registration_auth_session_method_sha256,
    registration_auth_session_issued_at, registration_auth_session_expires_at,
    upload_intent_id, upload_session_id, object_binding_id,
    storage_observation_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_registration_admissions_v1 (
    id, registration_operation_id, registration_request_sha256,
    registration_contract_version, registration_schema_version,
    registration_policy_version, actor_id,
    auth_session_id, auth_session_aal, auth_session_method_sha256,
    auth_session_issued_at, auth_session_expires_at,
    upload_intent_id,
    upload_session_id, object_binding_id, storage_observation_id,
    tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  add constraint durable_intake_actor_session_fk foreign key (
    upload_session_id, actor_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_upload_sessions_v1 (
    id, actor_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  add constraint durable_intake_eligibility_snapshot_fk foreign key (
    registration_admission_id, registration_eligibility_decision_id,
    registration_eligibility_decision_version,
    registration_eligibility_decision_sha256,
    registration_rollout_control_version,
    registration_authorization_rule_version,
    registration_quota_policy_version,
    registration_eligibility_capability_binding_sha256,
    registration_authority_membership_id,
    registration_authority_membership_updated_at,
    registration_authority_restaurant_updated_at,
    registration_authority_profile_updated_at,
    registration_authority_snapshot_sha256,
    registration_auth_session_id, registration_auth_session_aal,
    registration_auth_session_method_sha256,
    registration_auth_session_issued_at, registration_auth_session_expires_at,
    tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_registration_admissions_v1 (
    id, eligibility_decision_id, eligibility_decision_version,
    eligibility_decision_sha256, eligibility_rollout_control_version,
    eligibility_authorization_rule_version,
    eligibility_quota_policy_version,
    eligibility_capability_binding_sha256,
    authority_membership_id, authority_membership_updated_at,
    authority_restaurant_updated_at, authority_profile_updated_at,
    authority_snapshot_sha256,
    auth_session_id, auth_session_aal, auth_session_method_sha256,
    auth_session_issued_at, auth_session_expires_at,
    tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  add constraint durable_intake_root_graph_fk foreign key (
    correlation_root_id, upload_intent_id, upload_session_id,
    object_binding_id, storage_observation_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_correlation_roots_v1 (
    id, upload_intent_id, upload_session_id, object_binding_id,
    storage_observation_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  add constraint durable_intake_rights_graph_fk foreign key (
    rights_instruction_id, object_binding_id, upload_session_id,
    storage_observation_id, correlation_root_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_rights_instructions_v1 (
    id, object_binding_id, upload_session_id, storage_observation_id,
    correlation_root_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  add constraint durable_intake_association_graph_fk foreign key (
    association_instruction_id, object_binding_id, upload_session_id,
    storage_observation_id, rights_instruction_id, correlation_root_id,
    tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_association_instructions_v1 (
    id, object_binding_id, upload_session_id, storage_observation_id,
    rights_instruction_id, correlation_root_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  add constraint durable_intake_auth_session_time_v1 check (
    registration_auth_session_expires_at >
      registration_auth_session_issued_at
    and registration_auth_session_issued_at <= accepted_at
    and registration_auth_session_expires_at > accepted_at
  ),
  add constraint durable_intake_actor_graph_key unique (
    id, actor_id, tenant_id, restaurant_id
  ),
  add constraint durable_intake_admission_key unique (
    registration_admission_id, tenant_id, restaurant_id
  );

-- T036 v1 admits only empty structured rights/association extensions until a
-- typed evaluator exists. Unsupported free-form or nested terms fail closed.
alter table veroxa_private.durable_intake_rights_instructions_v1
  add constraint durable_rights_restrictions_empty_v1
    check (restrictions = '{}'::jsonb);

alter table veroxa_private.durable_intake_association_instructions_v1
  add constraint durable_association_protected_context_empty_v1
    check (protected_context = '{}'::jsonb);

-- The initial browser-independent work item records an explicit stage
-- contract and bounded priority. `standard` is the sole T036 v1 class, not a
-- claim that later forward migrations cannot add reviewed classes.
alter table veroxa_private.durable_intake_processing_jobs_v1
  add column stage_contract_version integer not null
    check (stage_contract_version > 0),
  add column priority_class text not null default 'standard'
    check (priority_class = 'standard');

alter table veroxa_private.durable_intake_receipts_v1
  add constraint durable_receipt_actor_intake_fk foreign key (
    intake_id, actor_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intakes_v1 (
    id, actor_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred;

alter table veroxa_private.durable_intake_receipts_v1
  add constraint durable_receipt_transition_consumer_key unique (
    id, upload_session_id, storage_observation_id, correlation_root_id,
    tenant_id, restaurant_id
  );

alter table veroxa_private.durable_intake_upload_state_transitions_v1
  add constraint durable_upload_transition_accepted_graph_key unique (
    id, upload_session_id, tenant_id, restaurant_id, to_state,
    result_state_version, accepted_receipt_id, storage_observation_id,
    correlation_root_id
  ),
  add constraint durable_upload_transition_receipt_graph_fk foreign key (
    accepted_receipt_id, upload_session_id, storage_observation_id,
    correlation_root_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_receipts_v1 (
    id, upload_session_id, storage_observation_id, correlation_root_id,
    tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred;

alter table veroxa_private.durable_intake_upload_sessions_v1
  add constraint durable_upload_session_transition_graph_fk foreign key (
    last_transition_id, id, tenant_id, restaurant_id, state, state_version,
    accepted_receipt_id, storage_observation_id,
    accepted_correlation_root_id
  ) references veroxa_private.durable_intake_upload_state_transitions_v1 (
    id, upload_session_id, tenant_id, restaurant_id, to_state,
    result_state_version, accepted_receipt_id, storage_observation_id,
    correlation_root_id
  ) on delete restrict deferrable initially deferred;

-- The queued root job and its sole accepted receipt name one another through
-- deferred composite edges. This closes the initial scheduling cycle without
-- requiring an unsafe post-insert update or trusting either UUID by itself.
alter table veroxa_private.durable_intake_receipts_v1
  add constraint durable_receipt_initial_job_graph_key unique (
    id, processing_job_id, intake_id, object_binding_id,
    rights_instruction_id, association_instruction_id, correlation_root_id,
    tenant_id, restaurant_id
  );

alter table veroxa_private.durable_intake_processing_jobs_v1
  add column initial_receipt_id uuid not null,
  add constraint durable_job_initial_receipt_graph_key unique (
    id, initial_receipt_id, intake_id, object_binding_id,
    rights_instruction_id, association_instruction_id, correlation_root_id,
    tenant_id, restaurant_id
  ),
  add constraint durable_job_initial_receipt_graph_fk foreign key (
    initial_receipt_id, id, intake_id, object_binding_id,
    rights_instruction_id, association_instruction_id, correlation_root_id,
    tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_receipts_v1 (
    id, processing_job_id, intake_id, object_binding_id,
    rights_instruction_id, association_instruction_id, correlation_root_id,
    tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred;

alter table veroxa_private.durable_intake_receipts_v1
  add constraint durable_receipt_initial_job_graph_fk foreign key (
    processing_job_id, id, intake_id, object_binding_id,
    rights_instruction_id, association_instruction_id, correlation_root_id,
    tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_processing_jobs_v1 (
    id, initial_receipt_id, intake_id, object_binding_id,
    rights_instruction_id, association_instruction_id, correlation_root_id,
    tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred;

-- Separate post-ack digest evidence. Registration never inserts this row.
create table veroxa_private.durable_intake_digest_evidence_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  tenant_id uuid not null,
  restaurant_id uuid not null,
  receipt_id uuid not null,
  intake_id uuid not null,
  upload_intent_id uuid not null,
  upload_session_id uuid not null,
  object_binding_id uuid not null,
  stored_original_id uuid not null,
  logical_generation_id uuid not null,
  storage_observation_id uuid not null,
  canonical_observation_sha256 text not null
    check (canonical_observation_sha256 ~ '^[0-9a-f]{64}$'),
  observation_tokens_sha256 text not null
    check (observation_tokens_sha256 ~ '^[0-9a-f]{64}$'),
  correlation_root_id uuid not null,
  verification_operation_id uuid not null,
  semantic_verification_sha256 text not null
    check (semantic_verification_sha256 ~ '^[0-9a-f]{64}$'),
  outcome text not null check (outcome in ('verified', 'mismatch', 'uncertain')),
  authoritative_full_byte_sha256 text check (
    authoritative_full_byte_sha256 is null
    or authoritative_full_byte_sha256 ~ '^[0-9a-f]{64}$'
  ),
  computed_byte_length bigint,
  verification_method text not null
    default 'server_full_object_stream_sha256'
    check (verification_method = 'server_full_object_stream_sha256'),
  verification_implementation_version text not null check (
    pg_catalog.char_length(verification_implementation_version)
      between 1 and 128
  ),
  evidence_schema_version integer not null check (evidence_schema_version > 0),
  verification_policy_version text not null
    check (pg_catalog.char_length(verification_policy_version) between 1 and 128),
  verified_at timestamptz not null default pg_catalog.clock_timestamp(),
  canonical_evidence_sha256 text not null unique
    check (canonical_evidence_sha256 ~ '^[0-9a-f]{64}$'),
  external_action_allowed boolean not null default false
    check (not external_action_allowed),
  provider_execution_allowed boolean not null default false
    check (not provider_execution_allowed),
  deletion_allowed boolean not null default false check (not deletion_allowed),
  unique (id, tenant_id, restaurant_id),
  unique (tenant_id, restaurant_id, verification_operation_id),
  unique (tenant_id, restaurant_id, semantic_verification_sha256),
  foreign key (
    receipt_id, intake_id, upload_intent_id, upload_session_id,
    object_binding_id, storage_observation_id, correlation_root_id,
    tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_receipts_v1 (
    id, intake_id, upload_intent_id, upload_session_id,
    object_binding_id, storage_observation_id, correlation_root_id,
    tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  foreign key (
    object_binding_id, upload_intent_id, upload_session_id,
    stored_original_id, logical_generation_id, tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_object_bindings_v1 (
    id, upload_intent_id, upload_session_id,
    stored_original_id, logical_generation_id, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  foreign key (
    storage_observation_id, object_binding_id,
    canonical_observation_sha256, observation_tokens_sha256,
    tenant_id, restaurant_id
  ) references veroxa_private.durable_intake_storage_observations_v1 (
    id, object_binding_id, canonical_observation_sha256,
    observation_tokens_sha256, tenant_id, restaurant_id
  ) on delete restrict deferrable initially deferred,
  check (tenant_id = restaurant_id),
  check (
    (outcome = 'verified'
      and authoritative_full_byte_sha256 is not null
      and computed_byte_length is not null
      and computed_byte_length between 1 and 20971520)
    or
    (outcome = 'mismatch'
      and (
        (authoritative_full_byte_sha256 is null
          and computed_byte_length is null)
        or
        (authoritative_full_byte_sha256 is not null
          and computed_byte_length is not null
          and computed_byte_length between 1 and 20971520)
      ))
    or
    (outcome = 'uncertain'
      and authoritative_full_byte_sha256 is null
      and computed_byte_length is null)
  )
);

create index durable_digest_evidence_root_v1
  on veroxa_private.durable_intake_digest_evidence_v1 (
    tenant_id, restaurant_id, correlation_root_id, verified_at, id
  );

create index durable_digest_evidence_receipt_v1
  on veroxa_private.durable_intake_digest_evidence_v1 (
    tenant_id, restaurant_id, receipt_id, verified_at, id
  );

-- Canonical JSONB hashing uses server-side PostgreSQL JSONB normalization.
create function veroxa_private.durable_intake_sha256_jsonb_v1(p_value jsonb)
returns text
language sql
immutable
strict
set search_path = pg_catalog
as $function$
  select pg_catalog.encode(
    extensions.digest(pg_catalog.convert_to(p_value::text, 'UTF8'), 'sha256'),
    'hex'
  );
$function$;

revoke all on function
  veroxa_private.durable_intake_sha256_jsonb_v1(jsonb)
from public, anon, authenticated, service_role;

-- One server-defined authority snapshot binds the exact active restaurant,
-- member row, Client role, user profile, and their trigger-maintained versions.
-- It deliberately excludes names, email, IP, and all other private profile data.
create function veroxa_private.durable_intake_authority_sha256_v1(
  p_restaurant_id uuid,
  p_actor_id uuid,
  p_membership_id uuid,
  p_membership_updated_at timestamptz,
  p_restaurant_updated_at timestamptz,
  p_profile_updated_at timestamptz,
  p_required_role public.veroxa_role_v1
)
returns text
language sql
immutable
strict
set search_path = pg_catalog
set timezone = 'UTC'
as $function$
  select veroxa_private.durable_intake_sha256_jsonb_v1(
    pg_catalog.jsonb_build_object(
      'schema', 'veroxa-durable-intake-current-authority-v1',
      'restaurantId', p_restaurant_id,
      'restaurantStatus', 'active',
      'restaurantUpdatedAt', p_restaurant_updated_at,
      'actorId', p_actor_id,
      'membershipId', p_membership_id,
      'membershipRole', p_required_role::text,
      'membershipStatus', 'active',
      'membershipUpdatedAt', p_membership_updated_at,
      'profileRole', p_required_role::text,
      'profileStatus', 'active',
      'profileUpdatedAt', p_profile_updated_at
    )
  );
$function$;

revoke all on function
  veroxa_private.durable_intake_authority_sha256_v1(
    uuid, uuid, uuid, timestamptz, timestamptz, timestamptz,
    public.veroxa_role_v1
  )
from public, anon, authenticated, service_role;

create function veroxa_private.canonicalize_registration_eligibility_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
set timezone = 'UTC'
as $function$
begin
  new.evaluated_at := pg_catalog.clock_timestamp();
  new.authority_snapshot_sha256 :=
    veroxa_private.durable_intake_authority_sha256_v1(
      new.restaurant_id,
      new.actor_id,
      new.authority_membership_id,
      new.authority_membership_updated_at,
      new.authority_restaurant_updated_at,
      new.authority_profile_updated_at,
      'client'::public.veroxa_role_v1
    );
  new.capability_binding_sha256 :=
    veroxa_private.durable_intake_sha256_jsonb_v1(
      pg_catalog.jsonb_build_object(
        'schema', 'veroxa-durable-intake-registration-capability-v1',
        'tenantId', new.tenant_id,
        'restaurantId', new.restaurant_id,
        'actorId', new.actor_id,
        'authSessionId', new.auth_session_id,
        'authSessionAal', new.auth_session_aal,
        'authSessionMethodSha256', new.auth_session_method_sha256,
        'authSessionIssuedAt', new.auth_session_issued_at,
        'authSessionExpiresAt', new.auth_session_expires_at,
        'registrationAdmissionId', new.registration_admission_id,
        'registrationOperationId', new.registration_operation_id,
        'uploadIntentId', new.upload_intent_id,
        'uploadSessionId', new.upload_session_id,
        'objectBindingId', new.object_binding_id,
        'storageObservationId', new.storage_observation_id,
        'authorityMembershipId', new.authority_membership_id,
        'authoritySnapshotSha256', new.authority_snapshot_sha256,
        'operationClass', new.operation_class,
        'workflowGraphId', new.workflow_graph_id,
        'workflowVersion', new.workflow_version
      )
    );

  new.canonical_decision_sha256 :=
    veroxa_private.durable_intake_sha256_jsonb_v1(
      pg_catalog.jsonb_build_object(
        'schema', 'veroxa-durable-intake-registration-eligibility-v1',
        'id', new.id,
        'tenantId', new.tenant_id,
        'restaurantId', new.restaurant_id,
        'actorId', new.actor_id,
        'authSessionId', new.auth_session_id,
        'authSessionAal', new.auth_session_aal,
        'authSessionMethodSha256', new.auth_session_method_sha256,
        'authSessionIssuedAt', new.auth_session_issued_at,
        'authSessionExpiresAt', new.auth_session_expires_at,
        'registrationAdmissionId', new.registration_admission_id,
        'registrationOperationId', new.registration_operation_id,
        'uploadIntentId', new.upload_intent_id,
        'uploadSessionId', new.upload_session_id,
        'objectBindingId', new.object_binding_id,
        'storageObservationId', new.storage_observation_id,
        'decisionKey', new.decision_key,
        'decisionVersion', new.decision_version,
        'supersedesDecisionId', new.supersedes_decision_id,
        'authorityMembershipId', new.authority_membership_id,
        'authorityMembershipUpdatedAt', new.authority_membership_updated_at,
        'authorityRestaurantUpdatedAt', new.authority_restaurant_updated_at,
        'authorityProfileUpdatedAt', new.authority_profile_updated_at,
        'authoritySnapshotSha256', new.authority_snapshot_sha256,
        'capabilityBindingSha256', new.capability_binding_sha256,
        'operationClass', new.operation_class,
        'releaseId', new.release_id,
        'environment', new.environment,
        'cohortKey', new.cohort_key,
        'workflowGraphId', new.workflow_graph_id,
        'workflowVersion', new.workflow_version,
        'rolloutControlVersion', new.rollout_control_version,
        'authorizationRuleVersion', new.authorization_rule_version,
        'quotaPolicyVersion', new.quota_policy_version,
        'evaluatedScopes', new.evaluated_scopes,
        'quotaReservationId', new.quota_reservation_id,
        'quotaReservationUnits', new.quota_reservation_units,
        'rolloutEnabled', new.rollout_enabled,
        'emergencyStopActive', new.emergency_stop_active,
        'authorizationResult', new.authorization_result,
        'quotaResult', new.quota_result,
        'eligibilityResult', new.eligibility_result,
        'decisionSchemaVersion', new.decision_schema_version,
        'decisionPolicyVersion', new.decision_policy_version,
        'evaluatedAt', new.evaluated_at,
        'expiresAt', new.expires_at,
        'externalActionAllowed', false,
        'providerExecutionAllowed', false,
        'deletionAllowed', false
      )
    );
  return new;
end;
$function$;

revoke all on function
  veroxa_private.canonicalize_registration_eligibility_v1()
from public, anon, authenticated, service_role;

-- Replay re-derives current Client authority without equating a benign live
-- membership/profile timestamp change to the historical acceptance snapshot.
-- The exact historical CAS helper below remains mandatory for first commit.
create function
  veroxa_private.current_user_has_active_durable_intake_membership_v1(
    p_restaurant_id uuid,
    p_actor_id uuid,
    p_required_role public.veroxa_role_v1
  )
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog
set statement_timeout = '5s'
set lock_timeout = '5s'
set timezone = 'UTC'
as $function$
declare
  v_request_actor_id uuid := coalesce(
    nullif(
      pg_catalog.current_setting('request.jwt.claim.sub', true), ''
    ),
    nullif(
      pg_catalog.current_setting('request.jwt.claims', true), ''
    )::jsonb ->> 'sub'
  )::uuid;
  v_restaurant public.veroxa_restaurants%rowtype;
  v_membership public.veroxa_restaurant_members%rowtype;
  v_profile public.veroxa_user_profiles%rowtype;
begin
  select * into strict v_restaurant
  from public.veroxa_restaurants restaurant
  where restaurant.id = p_restaurant_id
  for share;

  select * into strict v_membership
  from public.veroxa_restaurant_members membership
  where membership.restaurant_id = p_restaurant_id
    and membership.user_id = p_actor_id
  for share;

  select * into strict v_profile
  from public.veroxa_user_profiles profile
  where profile.user_id = p_actor_id
  for share;

  return v_request_actor_id is not null
    and v_request_actor_id = p_actor_id
    and v_restaurant.status = 'active'::public.veroxa_account_status_v1
    and v_membership.status = 'active'::public.veroxa_account_status_v1
    and v_profile.status = 'active'::public.veroxa_account_status_v1
    and v_membership.role = p_required_role
    and v_profile.role = p_required_role;
exception
  when no_data_found or too_many_rows then
    return false;
end;
$function$;

revoke all on function
  veroxa_private.current_user_has_active_durable_intake_membership_v1(
    uuid, uuid, public.veroxa_role_v1
  )
from public, anon, authenticated, service_role;

create trigger durable_registration_eligibility_canonical_v1
before insert
on veroxa_private.durable_intake_registration_eligibility_decisions_v1
for each row execute function
  veroxa_private.canonicalize_registration_eligibility_v1();

-- Server-own the admission timestamp and canonical envelope hash. The trigger
-- ignores a supplied hash rather than treating it as authority.
create function veroxa_private.canonicalize_registration_admission_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
set timezone = 'UTC'
as $function$
begin
  new.admitted_at := pg_catalog.clock_timestamp();
  new.canonical_admission_sha256 :=
    veroxa_private.durable_intake_sha256_jsonb_v1(
      pg_catalog.jsonb_build_object(
        'schema', 'veroxa-durable-intake-registration-admission-v1',
        'id', new.id,
        'tenantId', new.tenant_id,
        'restaurantId', new.restaurant_id,
        'actorId', new.actor_id,
        'actorAuthorityClass', new.actor_authority_class,
        'authSessionId', new.auth_session_id,
        'authSessionAal', new.auth_session_aal,
        'authSessionMethodSha256', new.auth_session_method_sha256,
        'authSessionIssuedAt', new.auth_session_issued_at,
        'authSessionExpiresAt', new.auth_session_expires_at,
        'uploadIntentId', new.upload_intent_id,
        'uploadSessionId', new.upload_session_id,
        'objectBindingId', new.object_binding_id,
        'storageObservationId', new.storage_observation_id,
        'expectedUploadIntentRequestSha256',
          new.expected_upload_intent_request_sha256,
        'expectedUploadIntentContractVersion',
          new.expected_upload_intent_contract_version,
        'expectedUploadIntentSchemaVersion',
          new.expected_upload_intent_schema_version,
        'expectedUploadIntentPolicyVersion',
          new.expected_upload_intent_policy_version,
        'expectedSessionState', new.expected_session_state,
        'expectedSessionStateVersion', new.expected_session_state_version,
        'expectedLastTransitionId', new.expected_last_transition_id,
        'recoveryBindingId', new.recovery_binding_id,
        'registrationOperationId', new.registration_operation_id,
        'registrationRequestSha256', new.registration_request_sha256,
        'registrationContractVersion', new.registration_contract_version,
        'registrationSchemaVersion', new.registration_schema_version,
        'registrationPolicyVersion', new.registration_policy_version
      ) || pg_catalog.jsonb_build_object(
        'eligibilityDecisionId', new.eligibility_decision_id,
        'eligibilityDecisionVersion', new.eligibility_decision_version,
        'eligibilityDecisionSha256', new.eligibility_decision_sha256,
        'eligibilityCapabilityBindingSha256',
          new.eligibility_capability_binding_sha256,
        'eligibilityRolloutControlVersion',
          new.eligibility_rollout_control_version,
        'eligibilityAuthorizationRuleVersion',
          new.eligibility_authorization_rule_version,
        'eligibilityQuotaPolicyVersion',
          new.eligibility_quota_policy_version,
        'authorityMembershipId', new.authority_membership_id,
        'authorityMembershipUpdatedAt',
          new.authority_membership_updated_at,
        'authorityRestaurantUpdatedAt',
          new.authority_restaurant_updated_at,
        'authorityProfileUpdatedAt', new.authority_profile_updated_at,
        'authoritySnapshotSha256', new.authority_snapshot_sha256,
        'rightsProvenanceClass', new.rights_provenance_class,
        'rightsAttestationVersion', new.rights_attestation_version,
        'rightsPrivateUseScopes', new.rights_private_use_scopes,
        'rightsRestrictions', new.rights_restrictions,
        'rightsEvidenceClass', new.rights_evidence_class,
        'rightsEvidenceReference', new.rights_evidence_reference,
        'rightsState', new.rights_state,
        'rightsSchemaVersion', new.rights_schema_version,
        'rightsPolicyVersion', new.rights_policy_version,
        'rightsExpiresAt', new.rights_expires_at,
        'associationMode', new.association_mode,
        'associationTargetType', new.association_target_type,
        'associationTargetId', new.association_target_id,
        'associationTargetVersion', new.association_target_version,
        'associationTruthSnapshotId', new.association_truth_snapshot_id,
        'associationTruthSnapshotSha256',
          new.association_truth_snapshot_sha256,
        'associationProtectedContext', new.association_protected_context,
        'associationSchemaVersion', new.association_schema_version,
        'associationPolicyVersion', new.association_policy_version,
        'workflowGraphId', new.workflow_graph_id,
        'workflowVersion', new.workflow_version,
        'jobStageContractVersion', new.job_stage_contract_version,
        'jobPriorityClass', new.job_priority_class,
        'jobMaxAttempts', new.job_max_attempts,
        'receiptSchemaVersion', new.receipt_schema_version,
        'receiptPolicyVersion', new.receipt_policy_version,
        'eventSchemaVersion', new.event_schema_version,
        'admissionSchemaVersion', new.admission_schema_version,
        'admissionPolicyVersion', new.admission_policy_version,
        'admissionExpiresAt', new.admission_expires_at,
        'admittedAt', new.admitted_at,
        'externalActionAllowed', false,
        'providerExecutionAllowed', false,
        'deletionAllowed', false
      )
    );
  return new;
end;
$function$;

revoke all on function
  veroxa_private.canonicalize_registration_admission_v1()
from public, anon, authenticated, service_role;

create trigger durable_registration_admission_canonical_v1
before insert
on veroxa_private.durable_intake_registration_admissions_v1
for each row execute function
  veroxa_private.canonicalize_registration_admission_v1();

-- The later asynchronous verifier owns INSERT authorization, but it does not
-- own evidence identity, time, or hashing. Derive the semantic operation key
-- without the result so a different digest under the same verification input
-- collides durably; derive the canonical row hash with the result included.
create function veroxa_private.canonicalize_digest_evidence_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
set timezone = 'UTC'
as $function$
begin
  new.verified_at := pg_catalog.clock_timestamp();
  new.semantic_verification_sha256 :=
    veroxa_private.durable_intake_sha256_jsonb_v1(
      pg_catalog.jsonb_build_object(
        'schema', 'veroxa-durable-intake-digest-verification-key-v1',
        'tenantId', new.tenant_id,
        'restaurantId', new.restaurant_id,
        'receiptId', new.receipt_id,
        'intakeId', new.intake_id,
        'uploadIntentId', new.upload_intent_id,
        'uploadSessionId', new.upload_session_id,
        'objectBindingId', new.object_binding_id,
        'storedOriginalId', new.stored_original_id,
        'logicalGenerationId', new.logical_generation_id,
        'storageObservationId', new.storage_observation_id,
        'canonicalObservationSha256', new.canonical_observation_sha256,
        'observationTokensSha256', new.observation_tokens_sha256,
        'correlationRootId', new.correlation_root_id,
        'verificationOperationId', new.verification_operation_id,
        'verificationMethod', new.verification_method,
        'verificationImplementationVersion',
          new.verification_implementation_version,
        'evidenceSchemaVersion', new.evidence_schema_version,
        'verificationPolicyVersion', new.verification_policy_version
      )
    );

  new.canonical_evidence_sha256 :=
    veroxa_private.durable_intake_sha256_jsonb_v1(
      pg_catalog.jsonb_build_object(
        'schema', 'veroxa-durable-intake-digest-evidence-v1',
        'id', new.id,
        'tenantId', new.tenant_id,
        'restaurantId', new.restaurant_id,
        'receiptId', new.receipt_id,
        'intakeId', new.intake_id,
        'uploadIntentId', new.upload_intent_id,
        'uploadSessionId', new.upload_session_id,
        'objectBindingId', new.object_binding_id,
        'storedOriginalId', new.stored_original_id,
        'logicalGenerationId', new.logical_generation_id,
        'storageObservationId', new.storage_observation_id,
        'canonicalObservationSha256', new.canonical_observation_sha256,
        'observationTokensSha256', new.observation_tokens_sha256,
        'correlationRootId', new.correlation_root_id,
        'verificationOperationId', new.verification_operation_id,
        'semanticVerificationSha256', new.semantic_verification_sha256,
        'outcome', new.outcome,
        'authoritativeFullByteSha256',
          new.authoritative_full_byte_sha256,
        'computedByteLength', new.computed_byte_length,
        'verificationMethod', new.verification_method,
        'verificationImplementationVersion',
          new.verification_implementation_version,
        'evidenceSchemaVersion', new.evidence_schema_version,
        'verificationPolicyVersion', new.verification_policy_version,
        'verifiedAt', new.verified_at,
        'externalActionAllowed', false,
        'providerExecutionAllowed', false,
        'deletionAllowed', false
      )
    );
  return new;
end;
$function$;

revoke all on function
  veroxa_private.canonicalize_digest_evidence_v1()
from public, anon, authenticated, service_role;

create trigger durable_digest_evidence_canonical_v1
before insert
on veroxa_private.durable_intake_digest_evidence_v1
for each row execute function
  veroxa_private.canonicalize_digest_evidence_v1();

-- Shared append-only guard for committed identity, instruction, receipt,
-- audit, admission, and digest evidence. Mutable lifecycle aggregates such as
-- intake invalidation and processing attempts require narrow future CAS guards.
create function veroxa_private.reject_durable_intake_history_mutation_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  raise exception 'durable intake committed evidence is immutable'
    using errcode = '55000';
end;
$function$;

revoke all on function
  veroxa_private.reject_durable_intake_history_mutation_v1()
from public, anon, authenticated, service_role;

create trigger durable_registration_admissions_immutable_v1
before update or delete
on veroxa_private.durable_intake_registration_admissions_v1
for each row execute function
  veroxa_private.reject_durable_intake_history_mutation_v1();

create trigger durable_registration_eligibility_immutable_v1
before update or delete
on veroxa_private.durable_intake_registration_eligibility_decisions_v1
for each row execute function
  veroxa_private.reject_durable_intake_history_mutation_v1();

create trigger durable_upload_intents_immutable_v1
before update or delete
on veroxa_private.durable_intake_upload_intents_v1
for each row execute function
  veroxa_private.reject_durable_intake_history_mutation_v1();

create trigger durable_object_bindings_immutable_v1
before update or delete
on veroxa_private.durable_intake_object_bindings_v1
for each row execute function
  veroxa_private.reject_durable_intake_history_mutation_v1();

create trigger durable_correlation_roots_immutable_v1
before update or delete
on veroxa_private.durable_intake_correlation_roots_v1
for each row execute function
  veroxa_private.reject_durable_intake_history_mutation_v1();

create trigger durable_rights_instructions_immutable_v1
before update or delete
on veroxa_private.durable_intake_rights_instructions_v1
for each row execute function
  veroxa_private.reject_durable_intake_history_mutation_v1();

create trigger durable_association_instructions_immutable_v1
before update or delete
on veroxa_private.durable_intake_association_instructions_v1
for each row execute function
  veroxa_private.reject_durable_intake_history_mutation_v1();

create trigger durable_receipts_immutable_v1
before update or delete
on veroxa_private.durable_intake_receipts_v1
for each row execute function
  veroxa_private.reject_durable_intake_history_mutation_v1();

create trigger durable_audit_events_immutable_v1
before update or delete
on veroxa_private.durable_intake_audit_events_v1
for each row execute function
  veroxa_private.reject_durable_intake_history_mutation_v1();

create trigger durable_digest_evidence_immutable_v1
before update or delete
on veroxa_private.durable_intake_digest_evidence_v1
for each row execute function
  veroxa_private.reject_durable_intake_history_mutation_v1();

-- Observation may reconcile only until it reaches observed. Accepted Task 22
-- evidence cannot be edited or deleted, including by a later privileged RPC.
create function veroxa_private.guard_durable_storage_observation_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  if tg_op = 'DELETE' or old.observation_state = 'observed' then
    raise exception 'durable intake observed evidence is immutable'
      using errcode = '55000';
  end if;

  if new.id is distinct from old.id
    or new.tenant_id is distinct from old.tenant_id
    or new.restaurant_id is distinct from old.restaurant_id
    or new.object_binding_id is distinct from old.object_binding_id
    or new.method is distinct from old.method
    or new.observation_schema_version is distinct from
      old.observation_schema_version
    or new.observation_policy_version is distinct from
      old.observation_policy_version
    or new.created_at is distinct from old.created_at
    or new.external_write_allowed is distinct from false then
    raise exception 'durable intake observation identity is immutable'
      using errcode = '55000';
  end if;

  return new;
end;
$function$;

revoke all on function
  veroxa_private.guard_durable_storage_observation_v1()
from public, anon, authenticated, service_role;

create trigger durable_storage_observation_guard_v1
before update or delete
on veroxa_private.durable_intake_storage_observations_v1
for each row execute function
  veroxa_private.guard_durable_storage_observation_v1();

-- Every upload-session update is a one-version compare-and-set. Deferred graph
-- FKs prove the matching immutable transition exists in the same transaction.
create function veroxa_private.guard_durable_upload_session_cas_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception 'durable intake upload session is not deletable'
      using errcode = '55000';
  end if;

  if old.state in ('accepted', 'expired_empty', 'cancelled_empty') then
    raise exception 'durable intake terminal upload session is immutable'
      using errcode = '55000';
  end if;

  if new.id is distinct from old.id
    or new.tenant_id is distinct from old.tenant_id
    or new.restaurant_id is distinct from old.restaurant_id
    or new.actor_id is distinct from old.actor_id
    or new.upload_intent_id is distinct from old.upload_intent_id
    or new.object_binding_id is distinct from old.object_binding_id
    or new.transfer_expires_at is distinct from old.transfer_expires_at
    or new.client_retry_expires_at is distinct from old.client_retry_expires_at
    or new.contract_version is distinct from old.contract_version
    or new.schema_version is distinct from old.schema_version
    or new.policy_version is distinct from old.policy_version
    or new.created_at is distinct from old.created_at
    or new.external_action_allowed is distinct from false
    or new.provider_execution_allowed is distinct from false
    or new.deletion_allowed is distinct from false
    or new.state_version <> old.state_version + 1
    or new.last_transition_id is not distinct from old.last_transition_id
    or new.state_entered_at <= old.state_entered_at
    or new.updated_at is distinct from new.state_entered_at
    or new.canonical_state_sha256 is not distinct from
      old.canonical_state_sha256 then
    raise exception 'durable intake upload session CAS mismatch'
      using errcode = '40001';
  end if;

  if not (
    (old.state = 'reserved' and new.state in (
      'transferring', 'stored_pending_intake', 'reconciling',
      'expired_empty', 'cancelled_empty'
    ))
    or (old.state = 'transferring' and new.state in (
      'stored_pending_intake', 'reconciling',
      'expired_empty', 'cancelled_empty'
    ))
    or (old.state = 'stored_pending_intake'
      and new.state in ('accepted', 'reconciling'))
    or (old.state = 'reconciling' and new.state in (
      'stored_pending_intake', 'accepted', 'expired_empty', 'needs_attention'
    ))
    or (old.state = 'needs_attention' and new.state = 'reconciling')
  ) then
    raise exception 'durable intake upload session transition is invalid'
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

revoke all on function
  veroxa_private.guard_durable_upload_session_cas_v1()
from public, anon, authenticated, service_role;

create trigger durable_upload_session_cas_guard_v1
before update or delete
on veroxa_private.durable_intake_upload_sessions_v1
for each row execute function
  veroxa_private.guard_durable_upload_session_cas_v1();

-- Restaurant-general current membership check. Rollout and quota are separate
-- current decisions above; this helper has no pilot-specific, evidence, or
-- allowlist identity. Its eventual table/RLS privileges are owned by Task 38.
create function veroxa_private.current_user_has_durable_intake_membership_v1(
  p_restaurant_id uuid,
  p_actor_id uuid,
  p_membership_id uuid,
  p_membership_updated_at timestamptz,
  p_restaurant_updated_at timestamptz,
  p_profile_updated_at timestamptz,
  p_authority_snapshot_sha256 text,
  p_required_role public.veroxa_role_v1
)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog
set statement_timeout = '5s'
set lock_timeout = '5s'
set timezone = 'UTC'
as $function$
declare
  v_request_actor_id uuid := coalesce(
    nullif(
      pg_catalog.current_setting('request.jwt.claim.sub', true), ''
    ),
    nullif(
      pg_catalog.current_setting('request.jwt.claims', true), ''
    )::jsonb ->> 'sub'
  )::uuid;
  v_restaurant public.veroxa_restaurants%rowtype;
  v_membership public.veroxa_restaurant_members%rowtype;
  v_profile public.veroxa_user_profiles%rowtype;
begin
  -- SHARE conflicts with role/status suspension and holds every authority row
  -- until the outer registration transaction commits or rolls back.
  select * into strict v_restaurant
  from public.veroxa_restaurants restaurant
  where restaurant.id = p_restaurant_id
  for share;

  select * into strict v_membership
  from public.veroxa_restaurant_members membership
  where membership.id = p_membership_id
    and membership.restaurant_id = p_restaurant_id
    and membership.user_id = p_actor_id
  for share;

  select * into strict v_profile
  from public.veroxa_user_profiles profile
  where profile.user_id = p_actor_id
  for share;

  return v_request_actor_id is not null
    and v_request_actor_id = p_actor_id
    and v_restaurant.status = 'active'::public.veroxa_account_status_v1
    and v_membership.status = 'active'::public.veroxa_account_status_v1
    and v_profile.status = 'active'::public.veroxa_account_status_v1
    and v_membership.role = p_required_role
    and v_profile.role = p_required_role
    and v_membership.updated_at = p_membership_updated_at
    and v_restaurant.updated_at = p_restaurant_updated_at
    and v_profile.updated_at = p_profile_updated_at
    and p_authority_snapshot_sha256 =
      veroxa_private.durable_intake_authority_sha256_v1(
        p_restaurant_id, p_actor_id, p_membership_id,
        v_membership.updated_at, v_restaurant.updated_at,
        v_profile.updated_at, p_required_role
      );
exception
  when no_data_found then
    return false;
end;
$function$;

revoke all on function
  veroxa_private.current_user_has_durable_intake_membership_v1(
    uuid, uuid, uuid, timestamptz, timestamptz, timestamptz, text,
    public.veroxa_role_v1
  )
from public, anon, authenticated, service_role;

-- The canonical postgres role already has the platform-owned Auth privilege
-- needed to validate and lock one exact session, but lacks grant option for
-- that platform boundary. Keep the application owner entirely outside Auth:
-- this fixed SECURITY DEFINER helper accepts only the signed session/actor
-- identity, returns only liveness plus not_after, and holds the SHARE row lock
-- for the caller's transaction.
create function veroxa_private.lock_durable_intake_auth_session_v1(
  p_auth_session_id uuid,
  p_actor_id uuid
)
returns table (
  session_found boolean,
  session_not_after timestamptz
)
language plpgsql
volatile
security definer
set search_path = pg_catalog
set row_security = 'on'
as $function$
begin
  return query
    select
      true,
      nullif(
        pg_catalog.to_jsonb(session_record) ->> 'not_after', ''
      )::timestamptz
    from auth.sessions session_record
    where session_record.id = p_auth_session_id
      and session_record.user_id = p_actor_id
    for share;

  if not found then
    return query
      select false, null::timestamptz;
  end if;
end;
$function$;

revoke all on function
  veroxa_private.lock_durable_intake_auth_session_v1(uuid, uuid)
from public, anon, authenticated, service_role,
  veroxa_durable_intake_rpc_owner_v1;
grant execute on function
  veroxa_private.lock_durable_intake_auth_session_v1(uuid, uuid)
to veroxa_durable_intake_rpc_owner_v1;

-- One atomic, exactly replayable registration. All authoritative fields are
-- loaded from locked database state; the caller supplies no tenant, actor,
-- Storage coordinate, provider token, instruction, output identity, or time.
create function public.veroxa_register_durable_intake_v1(
  p_registration_admission_id uuid,
  p_registration_request_sha256 text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
set timezone = 'UTC'
set lock_timeout = '5s'
set statement_timeout = '30s'
as $function$
declare
  v_actor_id uuid := coalesce(
    nullif(
      pg_catalog.current_setting('request.jwt.claim.sub', true), ''
    ),
    nullif(
      pg_catalog.current_setting('request.jwt.claims', true), ''
    )::jsonb ->> 'sub'
  )::uuid;
  v_jwt jsonb := coalesce(
    nullif(
      pg_catalog.current_setting('request.jwt.claim', true), ''
    ),
    nullif(
      pg_catalog.current_setting('request.jwt.claims', true), ''
    )
  )::jsonb;
  v_auth_amr jsonb;
  v_auth_method_projection jsonb;
  v_auth_session_id uuid;
  v_auth_session_aal text;
  v_auth_session_method_sha256 text;
  v_auth_session_issued_at timestamptz;
  v_auth_session_expires_at timestamptz;
  v_auth_session_not_after timestamptz;
  v_auth_session_found boolean;
  v_now timestamptz;
  v_admission veroxa_private.durable_intake_registration_admissions_v1%rowtype;
  v_eligibility
    veroxa_private.durable_intake_registration_eligibility_decisions_v1%rowtype;
  v_intent veroxa_private.durable_intake_upload_intents_v1%rowtype;
  v_session veroxa_private.durable_intake_upload_sessions_v1%rowtype;
  v_last_transition
    veroxa_private.durable_intake_upload_state_transitions_v1%rowtype;
  v_binding veroxa_private.durable_intake_object_bindings_v1%rowtype;
  v_observation veroxa_private.durable_intake_storage_observations_v1%rowtype;
  v_truth public.veroxa_restaurant_truth_fields%rowtype;
  v_existing record;
  v_intake_id uuid := extensions.gen_random_uuid();
  v_root_id uuid := extensions.gen_random_uuid();
  v_rights_id uuid := extensions.gen_random_uuid();
  v_rights_key uuid := extensions.gen_random_uuid();
  v_association_id uuid := extensions.gen_random_uuid();
  v_association_key uuid := extensions.gen_random_uuid();
  v_job_id uuid := extensions.gen_random_uuid();
  v_receipt_id uuid := extensions.gen_random_uuid();
  v_receipt_handle uuid := extensions.gen_random_uuid();
  v_intake_handle uuid := extensions.gen_random_uuid();
  v_correlation_handle uuid := extensions.gen_random_uuid();
  v_audit_event_id uuid := extensions.gen_random_uuid();
  v_rights_audit_event_id uuid := extensions.gen_random_uuid();
  v_association_audit_event_id uuid := extensions.gen_random_uuid();
  v_receipt_audit_event_id uuid := extensions.gen_random_uuid();
  v_job_audit_event_id uuid := extensions.gen_random_uuid();
  v_transition_id uuid := extensions.gen_random_uuid();
  v_association_state text;
  v_association_event_type text;
  v_root_sha256 text;
  v_rights_sha256 text;
  v_association_authorization_sha256 text;
  v_association_sha256 text;
  v_truth_snapshot jsonb;
  v_truth_snapshot_sha256 text;
  v_truth_target_version text;
  v_intake_sha256 text;
  v_job_input_sha256 text;
  v_job_idempotency_sha256 text;
  v_receipt_sha256 text;
  v_event_sha256 text;
  v_rights_event_sha256 text;
  v_association_event_sha256 text;
  v_receipt_event_sha256 text;
  v_job_event_sha256 text;
  v_transition_evidence_sha256 text;
  v_session_sha256 text;
  v_applicable_versions jsonb;
  v_safe_evidence jsonb;
  v_commit_check_at timestamptz;
  v_updated_count integer;
begin
  if v_actor_id is null
    or v_jwt is null
    or v_jwt ->> 'sub' is distinct from v_actor_id::text
    or coalesce(v_jwt ->> 'session_id', '') !~
      '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or coalesce(v_jwt ->> 'iat', '') !~ '^[0-9]{1,12}$'
    or coalesce(v_jwt ->> 'exp', '') !~ '^[0-9]{1,12}$'
    or v_jwt ->> 'aal' not in ('aal1', 'aal2')
    or v_jwt ->> 'role' is distinct from 'authenticated'
    or p_registration_admission_id is null
    or p_registration_request_sha256 is null
    or p_registration_request_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'durable_intake_registration_unavailable'
      using errcode = '42501';
  end if;

  v_auth_session_id := (v_jwt ->> 'session_id')::uuid;
  v_auth_session_aal := v_jwt ->> 'aal';
  v_auth_session_issued_at := pg_catalog.to_timestamp(
    (v_jwt ->> 'iat')::bigint
  );
  v_auth_session_expires_at := pg_catalog.to_timestamp(
    (v_jwt ->> 'exp')::bigint
  );
  v_auth_amr := coalesce(v_jwt -> 'amr', '[]'::jsonb);

  if pg_catalog.jsonb_typeof(v_auth_amr) <> 'array'
    or pg_catalog.jsonb_array_length(v_auth_amr) > 16
    or pg_catalog.octet_length(v_auth_amr::text) > 4096
    or exists (
      select 1
      from pg_catalog.jsonb_array_elements(v_auth_amr)
        as method_record(value)
      where pg_catalog.jsonb_typeof(method_record.value) <> 'object'
        or coalesce(method_record.value ->> 'method', '') !~
          '^[a-z0-9][a-z0-9_.:-]{0,63}$'
    ) then
    raise exception 'durable_intake_registration_unavailable'
      using errcode = '42501';
  end if;

  v_auth_method_projection := pg_catalog.jsonb_build_object(
    'schema', 'veroxa-durable-intake-auth-method-v1',
    'role', 'authenticated',
    'aal', v_auth_session_aal,
    'amr', v_auth_amr
  );
  v_auth_session_method_sha256 :=
    veroxa_private.durable_intake_sha256_jsonb_v1(
      v_auth_method_projection
    );
  v_now := pg_catalog.clock_timestamp();

  if v_auth_session_expires_at <= v_auth_session_issued_at
    or v_auth_session_issued_at > v_now
    or v_now >= v_auth_session_expires_at then
    raise exception 'durable_intake_registration_unavailable'
      using errcode = '42501';
  end if;

  -- A current signed JWT is not sufficient after sign-out. Lock the exact
  -- Supabase Auth session row first; sign-out/revocation removes that row and
  -- concurrent removal conflicts with this SHARE lock until commit.
  select session_found, session_not_after
  into strict v_auth_session_found, v_auth_session_not_after
  from veroxa_private.lock_durable_intake_auth_session_v1(
    v_auth_session_id,
    v_actor_id
  );

  if not v_auth_session_found then
    raise exception 'durable_intake_registration_unavailable'
      using errcode = '42501';
  end if;

  if v_auth_session_not_after is not null
    and v_now >= v_auth_session_not_after then
    raise exception 'durable_intake_registration_unavailable'
      using errcode = '42501';
  end if;

  -- Lock order is Auth session, admission/idempotency, current authority,
  -- eligibility, intent, session, immutable transition, binding, observation.
  -- After exact replay is ruled out, a candidate association additionally
  -- takes the exact truth-row lock, the shared restaurant-truth advisory lock,
  -- and then re-reads the exact truth row under both locks.
  -- The actor predicate keeps a foreign and nonexistent admission
  -- indistinguishable.
  select * into v_admission
  from veroxa_private.durable_intake_registration_admissions_v1 admission
  where admission.id = p_registration_admission_id
    and admission.actor_id = v_actor_id
    and admission.auth_session_id = v_auth_session_id
  for update;

  if not found
    or not veroxa_private.current_user_has_active_durable_intake_membership_v1(
      v_admission.restaurant_id,
      v_actor_id,
      'client'::public.veroxa_role_v1
    ) then
    raise exception 'durable_intake_registration_unavailable'
      using errcode = '42501';
  end if;

  if v_admission.registration_request_sha256 is distinct from
      p_registration_request_sha256 then
    raise exception 'durable_intake_registration_conflict'
      using errcode = '22023';
  end if;

  -- This stable authorization identity is replayable without re-evaluating a
  -- later truth revision. First use below independently proves that the bound
  -- snapshot is current while holding the shared truth-writer lock.
  v_association_authorization_sha256 :=
    veroxa_private.durable_intake_sha256_jsonb_v1(
      pg_catalog.jsonb_build_object(
        'schema', 'veroxa-durable-intake-association-authorization-v1',
        'tenantId', v_admission.tenant_id,
        'restaurantId', v_admission.restaurant_id,
        'actorId', v_actor_id,
        'registrationAdmissionId', v_admission.id,
        'registrationOperationId', v_admission.registration_operation_id,
        'authSessionId', v_admission.auth_session_id,
        'authSessionAal', v_admission.auth_session_aal,
        'authSessionMethodSha256',
          v_admission.auth_session_method_sha256,
        'authSessionIssuedAt', v_admission.auth_session_issued_at,
        'authSessionExpiresAt', v_admission.auth_session_expires_at,
        'associationMode', v_admission.association_mode,
        'targetType', v_admission.association_target_type,
        'targetId', v_admission.association_target_id,
        'targetVersion', v_admission.association_target_version,
        'truthSnapshotId', v_admission.association_truth_snapshot_id,
        'truthSnapshotSha256',
          v_admission.association_truth_snapshot_sha256,
        'associationSchemaVersion', v_admission.association_schema_version,
        'associationPolicyVersion', v_admission.association_policy_version
      )
    );

  select * into strict v_eligibility
  from veroxa_private.durable_intake_registration_eligibility_decisions_v1
    eligibility
  where eligibility.id = v_admission.eligibility_decision_id
    and eligibility.decision_version =
      v_admission.eligibility_decision_version
    and eligibility.canonical_decision_sha256 =
      v_admission.eligibility_decision_sha256
    and eligibility.capability_binding_sha256 =
      v_admission.eligibility_capability_binding_sha256
    and eligibility.rollout_control_version =
      v_admission.eligibility_rollout_control_version
    and eligibility.authorization_rule_version =
      v_admission.eligibility_authorization_rule_version
    and eligibility.quota_policy_version =
      v_admission.eligibility_quota_policy_version
    and eligibility.authority_membership_id =
      v_admission.authority_membership_id
    and eligibility.authority_membership_updated_at =
      v_admission.authority_membership_updated_at
    and eligibility.authority_restaurant_updated_at =
      v_admission.authority_restaurant_updated_at
    and eligibility.authority_profile_updated_at =
      v_admission.authority_profile_updated_at
    and eligibility.authority_snapshot_sha256 =
      v_admission.authority_snapshot_sha256
    and eligibility.registration_admission_id = v_admission.id
    and eligibility.registration_operation_id =
      v_admission.registration_operation_id
    and eligibility.actor_id = v_actor_id
    and eligibility.auth_session_id = v_admission.auth_session_id
    and eligibility.auth_session_aal = v_admission.auth_session_aal
    and eligibility.auth_session_method_sha256 =
      v_admission.auth_session_method_sha256
    and eligibility.auth_session_issued_at =
      v_admission.auth_session_issued_at
    and eligibility.auth_session_expires_at =
      v_admission.auth_session_expires_at
    and eligibility.upload_intent_id = v_admission.upload_intent_id
    and eligibility.upload_session_id = v_admission.upload_session_id
    and eligibility.object_binding_id = v_admission.object_binding_id
    and eligibility.storage_observation_id =
      v_admission.storage_observation_id
    and eligibility.tenant_id = v_admission.tenant_id
    and eligibility.restaurant_id = v_admission.restaurant_id
  for update;

  select * into strict v_intent
  from veroxa_private.durable_intake_upload_intents_v1 intent
  where intent.id = v_admission.upload_intent_id
    and intent.actor_id = v_actor_id
    and intent.tenant_id = v_admission.tenant_id
    and intent.restaurant_id = v_admission.restaurant_id
  for update;

  select * into strict v_session
  from veroxa_private.durable_intake_upload_sessions_v1 session_record
  where session_record.id = v_admission.upload_session_id
    and session_record.actor_id = v_actor_id
    and session_record.upload_intent_id = v_admission.upload_intent_id
    and session_record.object_binding_id = v_admission.object_binding_id
    and session_record.tenant_id = v_admission.tenant_id
    and session_record.restaurant_id = v_admission.restaurant_id
  for update;

  -- Transition history is append-only, so a plain exact read is stable while
  -- avoiding an unnecessary writer lock on immutable evidence.
  select * into strict v_last_transition
  from veroxa_private.durable_intake_upload_state_transitions_v1 transition
  where transition.id = v_admission.expected_last_transition_id
    and transition.upload_session_id = v_admission.upload_session_id
    and transition.tenant_id = v_admission.tenant_id
    and transition.restaurant_id = v_admission.restaurant_id;

  select * into strict v_binding
  from veroxa_private.durable_intake_object_bindings_v1 binding
  where binding.id = v_admission.object_binding_id
    and binding.upload_intent_id = v_admission.upload_intent_id
    and binding.upload_session_id = v_admission.upload_session_id
    and binding.tenant_id = v_admission.tenant_id
    and binding.restaurant_id = v_admission.restaurant_id
  for update;

  select * into strict v_observation
  from veroxa_private.durable_intake_storage_observations_v1 observation
  where observation.id = v_admission.storage_observation_id
    and observation.object_binding_id = v_admission.object_binding_id
    and observation.tenant_id = v_admission.tenant_id
    and observation.restaurant_id = v_admission.restaurant_id
  for update;

  -- Exact replay is a read of the one complete graph, never a second insert.
  select
    receipt.client_receipt_handle,
    receipt.client_intake_handle,
    receipt.client_correlation_handle
  into v_existing
  from veroxa_private.durable_intakes_v1 intake
  join veroxa_private.durable_intake_receipts_v1 receipt
    on receipt.intake_id = intake.id
   and receipt.tenant_id = intake.tenant_id
   and receipt.restaurant_id = intake.restaurant_id
  join veroxa_private.durable_intake_processing_jobs_v1 job
    on job.id = receipt.processing_job_id
   and job.intake_id = intake.id
   and job.tenant_id = intake.tenant_id
   and job.restaurant_id = intake.restaurant_id
  join veroxa_private.durable_intake_rights_instructions_v1 rights_record
    on rights_record.id = intake.rights_instruction_id
   and rights_record.tenant_id = intake.tenant_id
   and rights_record.restaurant_id = intake.restaurant_id
  join veroxa_private.durable_intake_association_instructions_v1 association
    on association.id = intake.association_instruction_id
   and association.tenant_id = intake.tenant_id
   and association.restaurant_id = intake.restaurant_id
  join veroxa_private.durable_intake_audit_events_v1 accepted_event
    on accepted_event.correlation_root_id = intake.correlation_root_id
   and accepted_event.tenant_id = intake.tenant_id
   and accepted_event.restaurant_id = intake.restaurant_id
   and accepted_event.subject_kind = 'durable_intake'
   and accepted_event.subject_id = intake.id
   and accepted_event.aggregate_kind = 'durable_intake_upload_session'
   and accepted_event.aggregate_id = intake.upload_session_id
   and accepted_event.event_type = 'durable_intake.accepted.v1'
   and accepted_event.causation_event_id is null
   and accepted_event.parent_event_id is null
  join veroxa_private.durable_intake_audit_events_v1 rights_event
    on rights_event.correlation_root_id = intake.correlation_root_id
   and rights_event.tenant_id = intake.tenant_id
   and rights_event.restaurant_id = intake.restaurant_id
   and rights_event.subject_kind = 'durable_intake_rights_instruction'
   and rights_event.subject_id = rights_record.id
   and rights_event.aggregate_kind =
     'durable_intake_rights_instruction'
   and rights_event.aggregate_id = rights_record.id
   and rights_event.aggregate_sequence = 1
   and rights_event.event_type =
     'durable_intake.rights_instruction_created.v1'
   and rights_event.causation_event_id is null
   and rights_event.parent_event_id = accepted_event.id
   and rights_event.before_state is null
   and rights_event.after_state = rights_record.state
   and rights_event.outcome_class = 'created'
   and rights_event.reason_class = 'atomic_registration'
   and rights_event.semantic_event_key =
     'durable-intake-rights-instruction-created:' ||
       v_admission.registration_operation_id::text
  join veroxa_private.durable_intake_audit_events_v1 association_event
    on association_event.correlation_root_id = intake.correlation_root_id
   and association_event.tenant_id = intake.tenant_id
   and association_event.restaurant_id = intake.restaurant_id
   and association_event.subject_kind =
     'durable_intake_association_instruction'
   and association_event.subject_id = association.id
   and association_event.aggregate_kind =
     'durable_intake_association_instruction'
   and association_event.aggregate_id = association.id
   and association_event.aggregate_sequence = 1
   and association_event.event_type = case
     when v_admission.association_mode = 'unassociated' then
       'durable_intake.restaurant_association_left_neutral.v1'
     else 'durable_intake.restaurant_association_created.v1'
   end
   and association_event.causation_event_id is null
   and association_event.parent_event_id = accepted_event.id
   and association_event.before_state is null
   and association_event.after_state = association.state
   and association_event.outcome_class = case
     when v_admission.association_mode = 'unassociated' then 'left_neutral'
     else 'created'
   end
   and association_event.reason_class = 'atomic_registration'
   and association_event.semantic_event_key = case
     when v_admission.association_mode = 'unassociated' then
       'durable-intake-restaurant-association-left-neutral:' ||
         v_admission.registration_operation_id::text
     else
       'durable-intake-restaurant-association-created:' ||
         v_admission.registration_operation_id::text
   end
  join veroxa_private.durable_intake_audit_events_v1 receipt_event
    on receipt_event.correlation_root_id = intake.correlation_root_id
   and receipt_event.tenant_id = intake.tenant_id
   and receipt_event.restaurant_id = intake.restaurant_id
   and receipt_event.subject_kind = 'durable_intake_receipt'
   and receipt_event.subject_id = receipt.id
   and receipt_event.aggregate_kind = 'durable_intake_receipt'
   and receipt_event.aggregate_id = receipt.id
   and receipt_event.aggregate_sequence = 1
   and receipt_event.event_type =
     'durable_intake.ingestion_receipt_committed.v1'
   and receipt_event.causation_event_id = accepted_event.id
   and receipt_event.parent_event_id = accepted_event.id
  join veroxa_private.durable_intake_audit_events_v1 job_event
    on job_event.correlation_root_id = intake.correlation_root_id
   and job_event.tenant_id = intake.tenant_id
   and job_event.restaurant_id = intake.restaurant_id
   and job_event.subject_kind = 'durable_intake_processing_job'
   and job_event.subject_id = job.id
   and job_event.aggregate_kind = 'durable_intake_processing_job'
   and job_event.aggregate_id = job.id
   and job_event.aggregate_sequence = 1
   and job_event.event_type = 'durable_intake.processing_job_enqueued.v1'
   and job_event.causation_event_id = accepted_event.id
   and job_event.parent_event_id = accepted_event.id
  where intake.registration_admission_id = v_admission.id
    and intake.registration_request_sha256 =
      v_admission.registration_request_sha256
    and intake.registration_eligibility_decision_id =
      v_admission.eligibility_decision_id
    and intake.registration_eligibility_decision_version =
      v_admission.eligibility_decision_version
    and intake.registration_eligibility_decision_sha256 =
      v_admission.eligibility_decision_sha256
    and intake.registration_eligibility_capability_binding_sha256 =
      v_admission.eligibility_capability_binding_sha256
    and intake.registration_rollout_control_version =
      v_admission.eligibility_rollout_control_version
    and intake.registration_authorization_rule_version =
      v_admission.eligibility_authorization_rule_version
    and intake.registration_quota_policy_version =
      v_admission.eligibility_quota_policy_version
    and intake.registration_authority_membership_id =
      v_admission.authority_membership_id
    and intake.registration_authority_membership_updated_at =
      v_admission.authority_membership_updated_at
    and intake.registration_authority_restaurant_updated_at =
      v_admission.authority_restaurant_updated_at
    and intake.registration_authority_profile_updated_at =
      v_admission.authority_profile_updated_at
    and intake.registration_authority_snapshot_sha256 =
      v_admission.authority_snapshot_sha256
    and intake.registration_operation_id =
      v_admission.registration_operation_id
    and intake.actor_id = v_actor_id
    and intake.registration_auth_session_id = v_admission.auth_session_id
    and intake.registration_auth_session_aal = v_admission.auth_session_aal
    and intake.registration_auth_session_method_sha256 =
      v_admission.auth_session_method_sha256
    and intake.registration_auth_session_issued_at =
      v_admission.auth_session_issued_at
    and intake.registration_auth_session_expires_at =
      v_admission.auth_session_expires_at
    and intake.upload_intent_id = v_admission.upload_intent_id
    and intake.upload_session_id = v_admission.upload_session_id
    and intake.object_binding_id = v_admission.object_binding_id
    and intake.storage_observation_id = v_admission.storage_observation_id
    and receipt.digest_evidence_state = 'pending_async_verification'
    and rights_record.upload_session_id = v_admission.upload_session_id
    and rights_record.authorizing_actor_id = v_actor_id
    and rights_record.provenance_class =
      v_admission.rights_provenance_class
    and rights_record.attestation_version =
      v_admission.rights_attestation_version
    and rights_record.private_use_scopes =
      v_admission.rights_private_use_scopes
    and rights_record.restrictions = v_admission.rights_restrictions
    and rights_record.state = v_admission.rights_state
    and association.upload_session_id = v_admission.upload_session_id
    and association.authorizing_actor_id = v_actor_id
    and association.association_mode = v_admission.association_mode
    and association.target_type is not distinct from
      v_admission.association_target_type
    and association.target_id is not distinct from
      v_admission.association_target_id
    and association.target_version is not distinct from
      v_admission.association_target_version
    and association.truth_snapshot_id is not distinct from
      v_admission.association_truth_snapshot_id
    and association.truth_snapshot_sha256 is not distinct from
      v_admission.association_truth_snapshot_sha256
    and association.association_authorization_sha256 =
      v_association_authorization_sha256
    and job.workflow_graph_id = v_admission.workflow_graph_id
    and job.workflow_version = v_admission.workflow_version
    and job.stage_contract_version = v_admission.job_stage_contract_version
    and job.priority_class = v_admission.job_priority_class
    and job.root_work_class = 'durable_intake_processing'
    and job.max_attempts = v_admission.job_max_attempts;

  if found then
    v_commit_check_at := pg_catalog.clock_timestamp();
    select session_found, session_not_after
    into strict v_auth_session_found, v_auth_session_not_after
    from veroxa_private.lock_durable_intake_auth_session_v1(
      v_auth_session_id,
      v_actor_id
    );
    if not v_auth_session_found
      or v_commit_check_at >= v_auth_session_expires_at
      or (v_auth_session_not_after is not null
        and v_commit_check_at >= v_auth_session_not_after) then
      raise exception 'durable_intake_registration_unavailable'
        using errcode = '42501';
    end if;

    if v_session.state <> 'accepted'
      or v_session.accepted_intake_id is distinct from (
        select accepted_intake.id
        from veroxa_private.durable_intakes_v1 accepted_intake
        where accepted_intake.registration_admission_id = v_admission.id
      ) then
      raise exception 'durable_intake_registration_conflict'
        using errcode = '22023';
    end if;

    return pg_catalog.jsonb_build_object(
      'semantic_result', 'accepted',
      'receipt_handle', v_existing.client_receipt_handle,
      'intake_handle', v_existing.client_intake_handle,
      'correlation_handle', v_existing.client_correlation_handle,
      'digest_verification_state', 'pending_async_verification'
    );
  end if;

  -- A refreshed token in the same still-current Auth session may replay the
  -- immutable receipt above. A first commit, however, must use the exact JWT
  -- context admitted and pre-folded into the eligibility decision.
  if v_admission.auth_session_aal is distinct from v_auth_session_aal
    or v_admission.auth_session_method_sha256 is distinct from
      v_auth_session_method_sha256
    or v_admission.auth_session_issued_at is distinct from
      v_auth_session_issued_at
    or v_admission.auth_session_expires_at is distinct from
      v_auth_session_expires_at then
    raise exception 'durable_intake_registration_unavailable'
      using errcode = '42501';
  end if;

  if v_admission.job_stage_contract_version <> 1
    or v_admission.job_priority_class <> 'standard' then
    raise exception 'durable_intake_registration_ineligible'
      using errcode = '22023';
  end if;

  -- T037 owns the distinct fenced recovery/outbox RPC. This exact public T036
  -- Client boundary can create only the ordinary stored-pending graph and can
  -- never observe, consume, close, or resolve a worker recovery claim.
  if v_admission.expected_session_state <> 'stored_pending_intake'
    or v_admission.recovery_binding_id is not null then
    raise exception 'durable_intake_registration_ineligible'
      using errcode = '22023';
  end if;

  -- Exact replay above never depends on mutable current truth. First use of a
  -- restaurant-supplied candidate first takes the same tuple-lock order as an
  -- existing UPDATE writer, then the shared transaction advisory lock, and
  -- finally re-reads the exact generic truth row under both locks. This avoids
  -- a tuple/advisory inversion while preserving successor INSERT serialization.
  -- Momo identity and Momo-only authority are absent.
  if v_admission.association_mode = 'restaurant_supplied_candidate' then
    if v_admission.association_target_type <>
        'restaurant_truth_field' then
      raise exception 'durable_intake_registration_ineligible'
        using errcode = '22023';
    end if;

    select * into v_truth
    from public.veroxa_restaurant_truth_fields truth
    where truth.id = v_admission.association_target_id
      and truth.restaurant_id = v_admission.restaurant_id
    for share;

    if not found then
      raise exception 'durable_intake_registration_ineligible'
        using errcode = '22023';
    end if;

    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'veroxa-truth-v4:' || v_admission.restaurant_id::text,
        0
      )
    );

    select * into v_truth
    from public.veroxa_restaurant_truth_fields truth
    where truth.id = v_admission.association_target_id
      and truth.restaurant_id = v_admission.restaurant_id
    for share;

    if not found then
      raise exception 'durable_intake_registration_ineligible'
        using errcode = '22023';
    end if;

    if v_truth.restaurant_id is distinct from v_admission.restaurant_id
      or not v_truth.is_current
      or v_truth.status is distinct from
        'owner_confirmed'::public.veroxa_truth_status_v1
      or v_truth.source is distinct from 'owner'
      or v_truth.field_key is distinct from 'menu.primary'
      or v_truth.section is distinct from 'menu'
      or v_truth.owner_confirmed_by is null
      or v_truth.owner_confirmed_at is null
      or v_truth.owner_confirmed_at > pg_catalog.clock_timestamp()
      or v_truth.owner_confirmed_at > v_truth.updated_at
      or v_truth.created_at > v_truth.updated_at
      or v_truth.updated_at > pg_catalog.clock_timestamp()
      or exists (
        select 1
        from public.veroxa_restaurant_truth_fields current_truth
        where current_truth.restaurant_id = v_truth.restaurant_id
          and current_truth.field_key = v_truth.field_key
          and current_truth.is_current
          and current_truth.id <> v_truth.id
      )
      or exists (
        select 1
        from public.veroxa_restaurant_truth_fields successor_truth
        where successor_truth.restaurant_id = v_truth.restaurant_id
          and successor_truth.supersedes_id = v_truth.id
          and successor_truth.is_current
      ) then
      raise exception 'durable_intake_registration_ineligible'
        using errcode = '22023';
    end if;

    v_truth_snapshot := pg_catalog.jsonb_build_object(
      'schema', 'veroxa-durable-intake-restaurant-truth-snapshot-v1',
      'restaurantId', v_truth.restaurant_id,
      'targetType', 'restaurant_truth_field',
      'targetId', v_truth.id,
      'fieldKey', v_truth.field_key,
      'section', v_truth.section,
      'value', v_truth.value_json,
      'status', v_truth.status::text,
      'source', v_truth.source,
      'isCurrent', v_truth.is_current,
      'evidenceClass', v_truth.evidence_class,
      'ownerConfirmedBy', v_truth.owner_confirmed_by,
      'ownerConfirmedAt', v_truth.owner_confirmed_at,
      'supersedesId', v_truth.supersedes_id,
      'createdAt', v_truth.created_at,
      'updatedAt', v_truth.updated_at
    );
    v_truth_snapshot_sha256 :=
      veroxa_private.durable_intake_sha256_jsonb_v1(v_truth_snapshot);
    v_truth_target_version :=
      veroxa_private.durable_intake_sha256_jsonb_v1(
        pg_catalog.jsonb_build_object(
          'schema',
            'veroxa-durable-intake-restaurant-truth-target-version-v1',
          'restaurantId', v_truth.restaurant_id,
          'targetType', 'restaurant_truth_field',
          'targetId', v_truth.id,
          'targetUpdatedAt', v_truth.updated_at,
          'truthSnapshotSha256', v_truth_snapshot_sha256
        )
      );

    if v_admission.association_truth_snapshot_id is distinct from v_truth.id
      or v_admission.association_truth_snapshot_sha256 is distinct from
        v_truth_snapshot_sha256
      or v_admission.association_target_version is distinct from
        v_truth_target_version then
      raise exception 'durable_intake_registration_ineligible'
        using errcode = '22023';
    end if;
  elsif v_admission.association_mode <> 'unassociated' then
    raise exception 'durable_intake_registration_ineligible'
      using errcode = '22023';
  end if;

  -- All authority, graph, and applicable truth rows are locked before the
  -- first-use clock is sampled. No pre-lock timestamp can authorize work after
  -- a lock wait.
  v_now := pg_catalog.clock_timestamp();

  -- Expiry applies only to first commit. An already committed exact receipt
  -- remains replayable after every admission, retry, or claim deadline.
  if v_now >= v_admission.admission_expires_at then
    raise exception 'durable_intake_registration_ineligible'
      using errcode = '22023';
  end if;

  if v_now < v_eligibility.evaluated_at
    or v_now >= v_eligibility.expires_at
    or v_eligibility.operation_class <> 'durable_intake_registration'
    or v_eligibility.workflow_graph_id is distinct from
      v_admission.workflow_graph_id
    or v_eligibility.workflow_version is distinct from
      v_admission.workflow_version
    or not v_eligibility.rollout_enabled
    or v_eligibility.emergency_stop_active
    or v_eligibility.authorization_result <> 'allowed'
    or v_eligibility.quota_result <> 'allowed'
    or v_eligibility.eligibility_result <> 'allowed'
    or exists (
      select 1
      from veroxa_private.durable_intake_registration_eligibility_decisions_v1
        successor
      where successor.supersedes_decision_id = v_eligibility.id
        and successor.registration_admission_id = v_admission.id
        and successor.tenant_id = v_admission.tenant_id
        and successor.restaurant_id = v_admission.restaurant_id
    ) then
    raise exception 'durable_intake_registration_ineligible'
      using errcode = '22023';
  end if;

  if v_session.state = 'accepted'
    or exists (
      select 1 from veroxa_private.durable_intakes_v1 conflicting_intake
      where conflicting_intake.upload_session_id = v_session.id
        and conflicting_intake.tenant_id = v_session.tenant_id
        and conflicting_intake.restaurant_id = v_session.restaurant_id
    ) then
    raise exception 'durable_intake_registration_conflict'
      using errcode = '22023';
  end if;

  if v_session.state is distinct from v_admission.expected_session_state
    or v_session.state_version is distinct from
      v_admission.expected_session_state_version
    or v_session.last_transition_id is distinct from
      v_admission.expected_last_transition_id
    or v_last_transition.to_state is distinct from v_session.state
    or v_last_transition.result_state_version is distinct from
      v_session.state_version
    or v_last_transition.storage_observation_id is distinct from
      v_admission.storage_observation_id
    or v_session.storage_observation_id is distinct from
      v_admission.storage_observation_id
    or v_session.transfer_expires_at is distinct from
      v_intent.transfer_expires_at
    or v_session.client_retry_expires_at is distinct from
      v_intent.client_retry_expires_at
    or v_session.active_recovery_binding_id is distinct from
      v_admission.recovery_binding_id
    or v_observation.observation_state <> 'observed'
    or v_observation.observed_byte_length is distinct from
      v_binding.declared_byte_length
    or not (
      v_binding.allowed_mime_envelope
      @> pg_catalog.jsonb_build_array(v_observation.observed_content_type)
    )
    or v_observation.canonical_observation_sha256 is null
    or v_observation.observation_tokens_sha256 is null
    or v_intent.request_sha256 is distinct from
      v_admission.expected_upload_intent_request_sha256
    or v_intent.contract_version is distinct from
      v_admission.expected_upload_intent_contract_version
    or v_intent.schema_version is distinct from
      v_admission.expected_upload_intent_schema_version
    or v_intent.policy_version is distinct from
      v_admission.expected_upload_intent_policy_version
    or (v_admission.rights_expires_at is not null
      and v_now >= v_admission.rights_expires_at) then
    raise exception 'durable_intake_registration_ineligible'
      using errcode = '22023';
  end if;

  if v_now >= v_session.client_retry_expires_at
    or v_now >= v_intent.client_retry_expires_at then
    raise exception 'durable_intake_registration_ineligible'
      using errcode = '22023';
  end if;

  v_association_state := case v_admission.association_mode
    when 'unassociated' then 'active_unassociated'
    else 'active_candidate'
  end;
  v_association_event_type := case v_admission.association_mode
    when 'unassociated' then
      'durable_intake.restaurant_association_left_neutral.v1'
    else 'durable_intake.restaurant_association_created.v1'
  end;

  v_root_sha256 := veroxa_private.durable_intake_sha256_jsonb_v1(
    pg_catalog.jsonb_build_object(
      'schema', 'veroxa-durable-intake-correlation-root-v1',
      'id', v_root_id,
      'tenantId', v_admission.tenant_id,
      'restaurantId', v_admission.restaurant_id,
      'uploadIntentId', v_admission.upload_intent_id,
      'uploadSessionId', v_admission.upload_session_id,
      'objectBindingId', v_admission.object_binding_id,
      'storageObservationId', v_admission.storage_observation_id,
      'rootSchemaVersion', v_admission.event_schema_version,
      'createdAt', v_now,
      'externalWriteAllowed', false
    )
  );

  v_rights_sha256 := veroxa_private.durable_intake_sha256_jsonb_v1(
    pg_catalog.jsonb_build_object(
      'schema', 'veroxa-durable-intake-rights-instruction-v1',
      'id', v_rights_id,
      'instructionKey', v_rights_key,
      'instructionVersion', 1,
      'supersedesInstructionId', null,
      'tenantId', v_admission.tenant_id,
      'restaurantId', v_admission.restaurant_id,
      'uploadSessionId', v_admission.upload_session_id,
      'objectBindingId', v_admission.object_binding_id,
      'storageObservationId', v_admission.storage_observation_id,
      'correlationRootId', v_root_id,
      'authorizingActorId', v_actor_id,
      'actorAuthorityClass', v_admission.actor_authority_class,
      'provenanceClass', v_admission.rights_provenance_class,
      'attestationVersion', v_admission.rights_attestation_version,
      'privateUseScopes', v_admission.rights_private_use_scopes,
      'restrictions', v_admission.rights_restrictions,
      'evidenceClass', v_admission.rights_evidence_class,
      'evidenceReference', v_admission.rights_evidence_reference,
      'state', v_admission.rights_state,
      'instructionSchemaVersion', v_admission.rights_schema_version,
      'instructionPolicyVersion', v_admission.rights_policy_version,
      'effectiveAt', v_now,
      'expiresAt', v_admission.rights_expires_at,
      'receivedAt', v_now,
      'transitionReason', 'atomic_registration',
      'externalActionAllowed', false,
      'deletionAllowed', false
    )
  );

  v_association_sha256 := veroxa_private.durable_intake_sha256_jsonb_v1(
    pg_catalog.jsonb_build_object(
      'schema', 'veroxa-durable-intake-association-instruction-v1',
      'id', v_association_id,
      'instructionKey', v_association_key,
      'instructionVersion', 1,
      'supersedesInstructionId', null,
      'tenantId', v_admission.tenant_id,
      'restaurantId', v_admission.restaurant_id,
      'uploadSessionId', v_admission.upload_session_id,
      'objectBindingId', v_admission.object_binding_id,
      'storageObservationId', v_admission.storage_observation_id,
      'rightsInstructionId', v_rights_id,
      'correlationRootId', v_root_id,
      'authorizingActorId', v_actor_id,
      'actorAuthorityClass', v_admission.actor_authority_class,
      'associationMode', v_admission.association_mode,
      'state', v_association_state,
      'targetType', v_admission.association_target_type,
      'targetId', v_admission.association_target_id,
      'targetVersion', v_admission.association_target_version,
      'truthSnapshotId', v_admission.association_truth_snapshot_id,
      'truthSnapshotSha256', v_admission.association_truth_snapshot_sha256,
      'associationAuthorizationSha256',
        v_association_authorization_sha256,
      'protectedContext', v_admission.association_protected_context,
      'instructionSchemaVersion', v_admission.association_schema_version,
      'instructionPolicyVersion', v_admission.association_policy_version,
      'effectiveAt', v_now,
      'receivedAt', v_now,
      'transitionReason', 'atomic_registration',
      'externalActionAllowed', false
    ) || pg_catalog.jsonb_build_object(
      'authSessionId', v_admission.auth_session_id,
      'authSessionAal', v_admission.auth_session_aal,
      'authSessionMethodSha256', v_admission.auth_session_method_sha256,
      'authSessionIssuedAt', v_admission.auth_session_issued_at,
      'authSessionExpiresAt', v_admission.auth_session_expires_at
    )
  );

  v_intake_sha256 := veroxa_private.durable_intake_sha256_jsonb_v1(
    pg_catalog.jsonb_build_object(
      'schema', 'veroxa-durable-intake-v1',
      'id', v_intake_id,
      'tenantId', v_admission.tenant_id,
      'restaurantId', v_admission.restaurant_id,
      'actorId', v_actor_id,
      'registrationAdmissionId', v_admission.id,
      'registrationOperationId', v_admission.registration_operation_id,
      'registrationRequestSha256', v_admission.registration_request_sha256,
      'registrationContractVersion',
        v_admission.registration_contract_version,
      'registrationEligibilityDecisionId', v_eligibility.id,
      'registrationEligibilityDecisionVersion',
        v_eligibility.decision_version,
      'registrationEligibilityDecisionSha256',
        v_eligibility.canonical_decision_sha256,
      'registrationEligibilityCapabilityBindingSha256',
        v_eligibility.capability_binding_sha256,
      'registrationRolloutControlVersion',
        v_eligibility.rollout_control_version,
      'registrationAuthorizationRuleVersion',
        v_eligibility.authorization_rule_version,
      'registrationQuotaPolicyVersion', v_eligibility.quota_policy_version,
      'registrationAuthorityMembershipId',
        v_admission.authority_membership_id,
      'registrationAuthorityMembershipUpdatedAt',
        v_admission.authority_membership_updated_at,
      'registrationAuthorityRestaurantUpdatedAt',
        v_admission.authority_restaurant_updated_at,
      'registrationAuthorityProfileUpdatedAt',
        v_admission.authority_profile_updated_at,
      'registrationAuthoritySnapshotSha256',
        v_admission.authority_snapshot_sha256,
      'uploadIntentId', v_admission.upload_intent_id,
      'uploadSessionId', v_admission.upload_session_id,
      'objectBindingId', v_admission.object_binding_id,
      'storedOriginalId', v_binding.stored_original_id,
      'logicalGenerationId', v_binding.logical_generation_id,
      'storageObservationId', v_admission.storage_observation_id,
      'rightsInstructionId', v_rights_id,
      'associationInstructionId', v_association_id,
      'associationInstructionSha256', v_association_sha256,
      'associationAuthorizationSha256',
        v_association_authorization_sha256,
      'correlationRootId', v_root_id,
      'registrationSchemaVersion', v_admission.registration_schema_version,
      'registrationPolicyVersion', v_admission.registration_policy_version,
      'acceptedAt', v_now,
      'invalidatedAt', null,
      'invalidationReason', null,
      'externalActionAllowed', false
    ) || pg_catalog.jsonb_build_object(
      'authSessionId', v_admission.auth_session_id,
      'authSessionAal', v_admission.auth_session_aal,
      'authSessionMethodSha256', v_admission.auth_session_method_sha256,
      'authSessionIssuedAt', v_admission.auth_session_issued_at,
      'authSessionExpiresAt', v_admission.auth_session_expires_at
    )
  );

  v_job_input_sha256 := veroxa_private.durable_intake_sha256_jsonb_v1(
    pg_catalog.jsonb_build_object(
      'schema', 'veroxa-durable-intake-processing-input-v1',
      'processingJobId', v_job_id,
      'initialReceiptId', v_receipt_id,
      'intakeId', v_intake_id,
      'tenantId', v_admission.tenant_id,
      'restaurantId', v_admission.restaurant_id,
      'registrationAdmissionId', v_admission.id,
      'registrationOperationId', v_admission.registration_operation_id,
      'registrationRequestSha256',
        v_admission.registration_request_sha256,
      'registrationContractVersion',
        v_admission.registration_contract_version,
      'registrationSchemaVersion', v_admission.registration_schema_version,
      'registrationPolicyVersion', v_admission.registration_policy_version,
      'registrationEligibilityDecisionId', v_eligibility.id,
      'registrationEligibilityDecisionVersion',
        v_eligibility.decision_version,
      'registrationEligibilityDecisionSha256',
        v_eligibility.canonical_decision_sha256,
      'registrationEligibilityCapabilityBindingSha256',
        v_eligibility.capability_binding_sha256,
      'registrationRolloutControlVersion',
        v_eligibility.rollout_control_version,
      'registrationAuthorizationRuleVersion',
        v_eligibility.authorization_rule_version,
      'registrationQuotaPolicyVersion', v_eligibility.quota_policy_version,
      'registrationAuthorityMembershipId',
        v_admission.authority_membership_id,
      'registrationAuthorityMembershipUpdatedAt',
        v_admission.authority_membership_updated_at,
      'registrationAuthorityRestaurantUpdatedAt',
        v_admission.authority_restaurant_updated_at,
      'registrationAuthorityProfileUpdatedAt',
        v_admission.authority_profile_updated_at,
      'registrationAuthoritySnapshotSha256',
        v_admission.authority_snapshot_sha256,
      'uploadIntentId', v_admission.upload_intent_id,
      'uploadSessionId', v_admission.upload_session_id,
      'objectBindingId', v_admission.object_binding_id,
      'storedOriginalId', v_binding.stored_original_id,
      'logicalGenerationId', v_binding.logical_generation_id,
      'storageObservationId', v_admission.storage_observation_id,
      'canonicalObservationSha256',
        v_observation.canonical_observation_sha256,
      'observationTokensSha256', v_observation.observation_tokens_sha256,
      'observedByteLength', v_observation.observed_byte_length,
      'observedContentType', v_observation.observed_content_type
    ) || pg_catalog.jsonb_build_object(
      'rightsInstructionId', v_rights_id,
      'rightsInstructionSha256', v_rights_sha256,
      'associationInstructionId', v_association_id,
      'associationInstructionSha256', v_association_sha256,
      'associationMode', v_admission.association_mode,
      'associationTargetType', v_admission.association_target_type,
      'associationTargetVersion', v_admission.association_target_version,
      'associationTruthSnapshotSha256',
        v_admission.association_truth_snapshot_sha256,
      'associationAuthorizationSha256',
        v_association_authorization_sha256,
      'correlationRootId', v_root_id,
      'workflowGraphId', v_admission.workflow_graph_id,
      'workflowVersion', v_admission.workflow_version,
      'stageContractVersion', v_admission.job_stage_contract_version,
      'priorityClass', v_admission.job_priority_class,
      'rootWorkClass', 'durable_intake_processing',
      'maxAttempts', v_admission.job_max_attempts,
      'initialState', 'queued',
      'availableAt', v_now,
      'attemptCount', 0,
      'fenceVersion', 0,
      'createdAt', v_now,
      'updatedAt', v_now,
      'digestEvidenceState', 'pending_async_verification',
      'externalActionAllowed', false,
      'providerExecutionAllowed', false
    ) || pg_catalog.jsonb_build_object(
      'authSessionId', v_admission.auth_session_id,
      'authSessionAal', v_admission.auth_session_aal,
      'authSessionMethodSha256', v_admission.auth_session_method_sha256,
      'authSessionIssuedAt', v_admission.auth_session_issued_at,
      'authSessionExpiresAt', v_admission.auth_session_expires_at
    )
  );

  v_job_idempotency_sha256 :=
    veroxa_private.durable_intake_sha256_jsonb_v1(
      pg_catalog.jsonb_build_object(
        'schema', 'veroxa-durable-intake-processing-job-key-v1',
        'tenantId', v_admission.tenant_id,
        'restaurantId', v_admission.restaurant_id,
        'registrationOperationId', v_admission.registration_operation_id,
        'initialReceiptId', v_receipt_id,
        'intakeId', v_intake_id,
        'workflowGraphId', v_admission.workflow_graph_id,
        'workflowVersion', v_admission.workflow_version,
        'stageContractVersion', v_admission.job_stage_contract_version,
        'priorityClass', v_admission.job_priority_class,
        'inputSha256', v_job_input_sha256
      )
    );

  v_receipt_sha256 := veroxa_private.durable_intake_sha256_jsonb_v1(
    pg_catalog.jsonb_build_object(
      'schema', 'veroxa-durable-intake-receipt-v1',
      'id', v_receipt_id,
      'tenantId', v_admission.tenant_id,
      'restaurantId', v_admission.restaurant_id,
      'actorId', v_actor_id,
      'actorAuthorityClass', v_admission.actor_authority_class,
      'registrationAdmissionId', v_admission.id,
      'registrationAdmissionSha256',
        v_admission.canonical_admission_sha256,
      'registrationOperationId', v_admission.registration_operation_id,
      'registrationRequestSha256',
        v_admission.registration_request_sha256,
      'registrationContractVersion',
        v_admission.registration_contract_version,
      'registrationSchemaVersion', v_admission.registration_schema_version,
      'registrationPolicyVersion', v_admission.registration_policy_version,
      'registrationEligibilityDecisionId', v_eligibility.id,
      'registrationEligibilityDecisionVersion',
        v_eligibility.decision_version,
      'registrationEligibilityDecisionSha256',
        v_eligibility.canonical_decision_sha256,
      'registrationEligibilityCapabilityBindingSha256',
        v_eligibility.capability_binding_sha256,
      'registrationRolloutControlVersion',
        v_eligibility.rollout_control_version,
      'registrationAuthorizationRuleVersion',
        v_eligibility.authorization_rule_version,
      'registrationQuotaPolicyVersion', v_eligibility.quota_policy_version,
      'registrationAuthorityMembershipId',
        v_admission.authority_membership_id,
      'registrationAuthorityMembershipUpdatedAt',
        v_admission.authority_membership_updated_at,
      'registrationAuthorityRestaurantUpdatedAt',
        v_admission.authority_restaurant_updated_at,
      'registrationAuthorityProfileUpdatedAt',
        v_admission.authority_profile_updated_at,
      'registrationAuthoritySnapshotSha256',
        v_admission.authority_snapshot_sha256
    ) || pg_catalog.jsonb_build_object(
      'intakeId', v_intake_id,
      'uploadIntentId', v_admission.upload_intent_id,
      'uploadIntentRequestSha256',
        v_admission.expected_upload_intent_request_sha256,
      'uploadIntentContractVersion',
        v_admission.expected_upload_intent_contract_version,
      'uploadIntentSchemaVersion',
        v_admission.expected_upload_intent_schema_version,
      'uploadIntentPolicyVersion',
        v_admission.expected_upload_intent_policy_version,
      'uploadSessionId', v_admission.upload_session_id,
      'objectBindingId', v_admission.object_binding_id,
      'storedOriginalId', v_binding.stored_original_id,
      'logicalGenerationId', v_binding.logical_generation_id,
      'objectBindingSha256', v_binding.canonical_binding_sha256,
      'storageObservationId', v_admission.storage_observation_id,
      'canonicalObservationSha256',
        v_observation.canonical_observation_sha256,
      'observationTokensSha256', v_observation.observation_tokens_sha256,
      'observedByteLength', v_observation.observed_byte_length,
      'observedContentType', v_observation.observed_content_type,
      'rightsInstructionId', v_rights_id,
      'rightsInstructionVersion', 1,
      'rightsInstructionState', v_admission.rights_state,
      'rightsInstructionSchemaVersion', v_admission.rights_schema_version,
      'rightsInstructionPolicyVersion', v_admission.rights_policy_version,
      'rightsInstructionSha256', v_rights_sha256,
      'associationInstructionId', v_association_id,
      'associationInstructionVersion', 1,
      'associationMode', v_admission.association_mode,
      'associationInstructionState', v_association_state,
      'associationTargetType', v_admission.association_target_type,
      'associationTargetId', v_admission.association_target_id,
      'associationTargetVersion', v_admission.association_target_version,
      'associationTruthSnapshotId',
        v_admission.association_truth_snapshot_id,
      'associationTruthSnapshotSha256',
        v_admission.association_truth_snapshot_sha256,
      'associationAuthorizationSha256',
        v_association_authorization_sha256
    ) || pg_catalog.jsonb_build_object(
      'associationInstructionSchemaVersion',
        v_admission.association_schema_version,
      'associationInstructionPolicyVersion',
        v_admission.association_policy_version,
      'associationInstructionSha256', v_association_sha256,
      'processingJobId', v_job_id,
      'processingInputSha256', v_job_input_sha256,
      'processingJobIdempotencySha256', v_job_idempotency_sha256,
      'workflowGraphId', v_admission.workflow_graph_id,
      'workflowVersion', v_admission.workflow_version,
      'processingStageContractVersion',
        v_admission.job_stage_contract_version,
      'processingPriorityClass', v_admission.job_priority_class,
      'correlationRootId', v_root_id,
      'correlationRootSha256', v_root_sha256,
      'semanticResult', 'accepted',
      'digestEvidenceState', 'pending_async_verification',
      'receiptSchemaVersion', v_admission.receipt_schema_version,
      'receiptPolicyVersion', v_admission.receipt_policy_version,
      'acceptedAt', v_now,
      'clientReceiptHandle', v_receipt_handle,
      'clientIntakeHandle', v_intake_handle,
      'clientCorrelationHandle', v_correlation_handle,
      'externalActionAllowed', false
    ) || pg_catalog.jsonb_build_object(
      'authSessionId', v_admission.auth_session_id,
      'authSessionAal', v_admission.auth_session_aal,
      'authSessionMethodSha256', v_admission.auth_session_method_sha256,
      'authSessionIssuedAt', v_admission.auth_session_issued_at,
      'authSessionExpiresAt', v_admission.auth_session_expires_at
    )
  );

  v_applicable_versions := pg_catalog.jsonb_build_object(
    'uploadIntentRequestSha256',
      v_admission.expected_upload_intent_request_sha256,
    'uploadIntentContractVersion',
      v_admission.expected_upload_intent_contract_version,
    'uploadIntentSchemaVersion',
      v_admission.expected_upload_intent_schema_version,
    'uploadIntentPolicyVersion',
      v_admission.expected_upload_intent_policy_version,
    'registrationContractVersion', v_admission.registration_contract_version,
    'registrationSchemaVersion', v_admission.registration_schema_version,
    'registrationPolicyVersion', v_admission.registration_policy_version,
    'registrationEligibilityDecisionId', v_eligibility.id,
    'registrationEligibilityDecisionVersion', v_eligibility.decision_version,
    'registrationEligibilityDecisionSha256',
      v_eligibility.canonical_decision_sha256,
    'registrationEligibilityCapabilityBindingSha256',
      v_eligibility.capability_binding_sha256,
    'registrationRolloutControlVersion',
      v_eligibility.rollout_control_version,
    'registrationAuthorizationRuleVersion',
      v_eligibility.authorization_rule_version,
    'registrationQuotaPolicyVersion', v_eligibility.quota_policy_version,
    'registrationAuthorityMembershipId',
      v_admission.authority_membership_id,
    'registrationAuthorityMembershipUpdatedAt',
      v_admission.authority_membership_updated_at,
    'registrationAuthorityRestaurantUpdatedAt',
      v_admission.authority_restaurant_updated_at,
    'registrationAuthorityProfileUpdatedAt',
      v_admission.authority_profile_updated_at,
    'registrationAuthoritySnapshotSha256',
      v_admission.authority_snapshot_sha256,
    'rightsInstructionId', v_rights_id,
    'rightsInstructionSha256', v_rights_sha256,
    'associationInstructionId', v_association_id,
    'associationInstructionSha256', v_association_sha256,
    'associationMode', v_admission.association_mode,
    'associationTargetType', v_admission.association_target_type,
    'associationTargetVersion', v_admission.association_target_version,
    'associationTruthSnapshotSha256',
      v_admission.association_truth_snapshot_sha256,
    'associationAuthorizationSha256',
      v_association_authorization_sha256,
    'receiptId', v_receipt_id,
    'receiptSha256', v_receipt_sha256,
    'processingJobId', v_job_id,
    'processingInputSha256', v_job_input_sha256,
    'processingStageContractVersion',
      v_admission.job_stage_contract_version,
    'processingPriorityClass', v_admission.job_priority_class,
    'digestEvidenceState', 'pending_async_verification'
  ) || pg_catalog.jsonb_build_object(
    'authSessionId', v_admission.auth_session_id,
    'authSessionAal', v_admission.auth_session_aal,
    'authSessionMethodSha256', v_admission.auth_session_method_sha256,
    'authSessionIssuedAt', v_admission.auth_session_issued_at,
    'authSessionExpiresAt', v_admission.auth_session_expires_at
  );

  v_safe_evidence := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'kind', 'registration_admission',
      'id', v_admission.id,
      'sha256', v_admission.canonical_admission_sha256
    ),
    pg_catalog.jsonb_build_object(
      'kind', 'storage_observation',
      'id', v_observation.id,
      'sha256', v_observation.canonical_observation_sha256
    ),
    pg_catalog.jsonb_build_object(
      'kind', 'registration_eligibility_decision',
      'id', v_eligibility.id,
      'version', v_eligibility.decision_version,
      'sha256', v_eligibility.canonical_decision_sha256,
      'capabilityBindingSha256', v_eligibility.capability_binding_sha256
    ),
    pg_catalog.jsonb_build_object(
      'kind', 'current_restaurant_membership_authority',
      'membershipId', v_admission.authority_membership_id,
      'membershipUpdatedAt', v_admission.authority_membership_updated_at,
      'restaurantUpdatedAt', v_admission.authority_restaurant_updated_at,
      'profileUpdatedAt', v_admission.authority_profile_updated_at,
      'sha256', v_admission.authority_snapshot_sha256
    ),
    pg_catalog.jsonb_build_object(
      'kind', 'accepted_auth_session_context',
      'sessionId', v_admission.auth_session_id,
      'aal', v_admission.auth_session_aal,
      'methodSha256', v_admission.auth_session_method_sha256,
      'issuedAt', v_admission.auth_session_issued_at,
      'expiresAt', v_admission.auth_session_expires_at
    ),
    pg_catalog.jsonb_build_object(
      'kind', 'restaurant_association_authority',
      'mode', v_admission.association_mode,
      'targetType', v_admission.association_target_type,
      'targetVersion', v_admission.association_target_version,
      'truthSnapshotSha256',
        v_admission.association_truth_snapshot_sha256,
      'authorizationSha256', v_association_authorization_sha256
    )
  );

  v_event_sha256 := veroxa_private.durable_intake_sha256_jsonb_v1(
    pg_catalog.jsonb_build_object(
      'schema', 'veroxa-durable-intake-audit-event-v1',
      'id', v_audit_event_id,
      'tenantId', v_admission.tenant_id,
      'restaurantId', v_admission.restaurant_id,
      'correlationRootId', v_root_id,
      'subjectKind', 'durable_intake',
      'subjectId', v_intake_id,
      'aggregateKind', 'durable_intake_upload_session',
      'aggregateId', v_session.id,
      'aggregateSequence', v_session.state_version + 1,
      'eventType', 'durable_intake.accepted.v1',
      'eventSchemaVersion', v_admission.event_schema_version,
      'causationEventId', null,
      'parentEventId', null,
      'actorId', v_actor_id,
      'actorAuthorityClass', v_admission.actor_authority_class,
      'beforeState', v_session.state,
      'afterState', 'accepted',
      'outcomeClass', 'accepted',
      'reasonClass', 'atomic_registration',
      'applicableVersions', v_applicable_versions,
      'safeEvidence', v_safe_evidence,
      'semanticEventKey',
        'durable-intake-accepted:' ||
          v_admission.registration_operation_id::text,
      'occurredAt', v_now,
      'recordedAt', v_now,
      'externalActionAllowed', false
    )
  );

  v_rights_event_sha256 :=
    veroxa_private.durable_intake_sha256_jsonb_v1(
      pg_catalog.jsonb_build_object(
        'schema', 'veroxa-durable-intake-audit-event-v1',
        'id', v_rights_audit_event_id,
        'tenantId', v_admission.tenant_id,
        'restaurantId', v_admission.restaurant_id,
        'correlationRootId', v_root_id,
        'subjectKind', 'durable_intake_rights_instruction',
        'subjectId', v_rights_id,
        'aggregateKind', 'durable_intake_rights_instruction',
        'aggregateId', v_rights_id,
        'aggregateSequence', 1,
        'eventType', 'durable_intake.rights_instruction_created.v1',
        'eventSchemaVersion', v_admission.event_schema_version,
        'causationEventId', null,
        'parentEventId', v_audit_event_id,
        'actorId', v_actor_id,
        'actorAuthorityClass', v_admission.actor_authority_class,
        'beforeState', null,
        'afterState', v_admission.rights_state,
        'outcomeClass', 'created',
        'reasonClass', 'atomic_registration',
        'applicableVersions', v_applicable_versions,
        'safeEvidence', v_safe_evidence,
        'semanticEventKey',
          'durable-intake-rights-instruction-created:' ||
            v_admission.registration_operation_id::text,
        'occurredAt', v_now,
        'recordedAt', v_now,
        'externalActionAllowed', false
      )
    );

  v_association_event_sha256 :=
    veroxa_private.durable_intake_sha256_jsonb_v1(
      pg_catalog.jsonb_build_object(
        'schema', 'veroxa-durable-intake-audit-event-v1',
        'id', v_association_audit_event_id,
        'tenantId', v_admission.tenant_id,
        'restaurantId', v_admission.restaurant_id,
        'correlationRootId', v_root_id,
        'subjectKind', 'durable_intake_association_instruction',
        'subjectId', v_association_id,
        'aggregateKind', 'durable_intake_association_instruction',
        'aggregateId', v_association_id,
        'aggregateSequence', 1,
        'eventType', v_association_event_type,
        'eventSchemaVersion', v_admission.event_schema_version,
        'causationEventId', null,
        'parentEventId', v_audit_event_id,
        'actorId', v_actor_id,
        'actorAuthorityClass', v_admission.actor_authority_class,
        'beforeState', null,
        'afterState', v_association_state,
        'outcomeClass', case v_admission.association_mode
          when 'unassociated' then 'left_neutral'
          else 'created'
        end,
        'reasonClass', 'atomic_registration',
        'applicableVersions', v_applicable_versions,
        'safeEvidence', v_safe_evidence,
        'semanticEventKey', case v_admission.association_mode
          when 'unassociated' then
            'durable-intake-restaurant-association-left-neutral:' ||
              v_admission.registration_operation_id::text
          else
            'durable-intake-restaurant-association-created:' ||
              v_admission.registration_operation_id::text
        end,
        'occurredAt', v_now,
        'recordedAt', v_now,
        'externalActionAllowed', false
      )
    );

  v_receipt_event_sha256 :=
    veroxa_private.durable_intake_sha256_jsonb_v1(
      pg_catalog.jsonb_build_object(
        'schema', 'veroxa-durable-intake-audit-event-v1',
        'id', v_receipt_audit_event_id,
        'tenantId', v_admission.tenant_id,
        'restaurantId', v_admission.restaurant_id,
        'correlationRootId', v_root_id,
        'subjectKind', 'durable_intake_receipt',
        'subjectId', v_receipt_id,
        'aggregateKind', 'durable_intake_receipt',
        'aggregateId', v_receipt_id,
        'aggregateSequence', 1,
        'eventType', 'durable_intake.ingestion_receipt_committed.v1',
        'eventSchemaVersion', v_admission.event_schema_version,
        'causationEventId', v_audit_event_id,
        'parentEventId', v_audit_event_id,
        'actorId', v_actor_id,
        'actorAuthorityClass', v_admission.actor_authority_class,
        'beforeState', null,
        'afterState', 'committed',
        'outcomeClass', 'committed',
        'reasonClass', 'atomic_registration',
        'applicableVersions', v_applicable_versions,
        'safeEvidence', v_safe_evidence,
        'semanticEventKey',
          'durable-intake-receipt-committed:' ||
            v_admission.registration_operation_id::text,
        'occurredAt', v_now,
        'recordedAt', v_now,
        'externalActionAllowed', false
      )
    );

  v_job_event_sha256 :=
    veroxa_private.durable_intake_sha256_jsonb_v1(
      pg_catalog.jsonb_build_object(
        'schema', 'veroxa-durable-intake-audit-event-v1',
        'id', v_job_audit_event_id,
        'tenantId', v_admission.tenant_id,
        'restaurantId', v_admission.restaurant_id,
        'correlationRootId', v_root_id,
        'subjectKind', 'durable_intake_processing_job',
        'subjectId', v_job_id,
        'aggregateKind', 'durable_intake_processing_job',
        'aggregateId', v_job_id,
        'aggregateSequence', 1,
        'eventType', 'durable_intake.processing_job_enqueued.v1',
        'eventSchemaVersion', v_admission.event_schema_version,
        'causationEventId', v_audit_event_id,
        'parentEventId', v_audit_event_id,
        'actorId', v_actor_id,
        'actorAuthorityClass', v_admission.actor_authority_class,
        'beforeState', null,
        'afterState', 'queued',
        'outcomeClass', 'enqueued',
        'reasonClass', 'atomic_registration',
        'applicableVersions', v_applicable_versions,
        'safeEvidence', v_safe_evidence,
        'semanticEventKey',
          'durable-intake-job-enqueued:' ||
            v_admission.registration_operation_id::text,
        'occurredAt', v_now,
        'recordedAt', v_now,
        'externalActionAllowed', false
      )
    );

  v_transition_evidence_sha256 :=
    veroxa_private.durable_intake_sha256_jsonb_v1(
      pg_catalog.jsonb_build_object(
        'schema', 'veroxa-durable-intake-upload-transition-evidence-v1',
        'id', v_transition_id,
        'tenantId', v_admission.tenant_id,
        'restaurantId', v_admission.restaurant_id,
        'uploadSessionId', v_session.id,
        'priorTransitionId', v_session.last_transition_id,
        'admissionId', v_admission.id,
        'registrationRequestSha256', v_admission.registration_request_sha256,
        'registrationEligibilityDecisionId', v_eligibility.id,
        'registrationEligibilityDecisionVersion',
          v_eligibility.decision_version,
        'registrationEligibilityDecisionSha256',
          v_eligibility.canonical_decision_sha256,
        'registrationEligibilityCapabilityBindingSha256',
          v_eligibility.capability_binding_sha256,
        'registrationAuthorityMembershipId',
          v_admission.authority_membership_id,
        'registrationAuthoritySnapshotSha256',
          v_admission.authority_snapshot_sha256,
        'associationMode', v_admission.association_mode,
        'associationTargetVersion', v_admission.association_target_version,
        'associationTruthSnapshotSha256',
          v_admission.association_truth_snapshot_sha256,
        'associationAuthorizationSha256',
          v_association_authorization_sha256,
        'fromState', v_session.state,
        'toState', 'accepted',
        'expectedStateVersion', v_session.state_version,
        'resultStateVersion', v_session.state_version + 1,
        'storageObservationId', v_admission.storage_observation_id,
        'transferClaimId', null,
        'canonicalObservationSha256',
          v_observation.canonical_observation_sha256,
        'receiptId', v_receipt_id,
        'intakeId', v_intake_id,
        'correlationRootId', v_root_id,
        'auditEventId', v_audit_event_id,
        'recoveryBindingId', null,
        'recoveryClaimId', null,
        'recoveryClaimKind', null,
        'recoveryFenceVersion', null,
        'transitionOperationId', v_admission.registration_operation_id,
        'actorId', v_actor_id,
        'actorAuthorityClass', v_admission.actor_authority_class,
        'reasonCode', 'atomic_registration',
        'safeCorrelationId', v_correlation_handle,
        'contractVersion', v_session.contract_version,
        'schemaVersion', v_session.schema_version,
        'policyVersion', v_session.policy_version,
        'serverRecordedAt', v_now,
        'emptyTerminalReceiptId', null,
        'externalActionAllowed', false,
        'providerExecutionAllowed', false,
        'deletionAllowed', false
      ) || pg_catalog.jsonb_build_object(
        'authSessionId', v_admission.auth_session_id,
        'authSessionAal', v_admission.auth_session_aal,
        'authSessionMethodSha256',
          v_admission.auth_session_method_sha256,
        'authSessionIssuedAt', v_admission.auth_session_issued_at,
        'authSessionExpiresAt', v_admission.auth_session_expires_at
      )
    );

  v_session_sha256 := veroxa_private.durable_intake_sha256_jsonb_v1(
    pg_catalog.jsonb_build_object(
      'schema', 'veroxa-durable-intake-upload-session-state-v1',
      'id', v_session.id,
      'tenantId', v_session.tenant_id,
      'restaurantId', v_session.restaurant_id,
      'actorId', v_session.actor_id,
      'uploadIntentId', v_session.upload_intent_id,
      'objectBindingId', v_session.object_binding_id,
      'state', 'accepted',
      'stateVersion', v_session.state_version + 1,
      'lastTransitionId', v_transition_id,
      'storageObservationId', v_admission.storage_observation_id,
      'activeTransferClaimId', null,
      'activeRecoveryBindingId', null,
      'acceptedIntakeId', v_intake_id,
      'acceptedReceiptId', v_receipt_id,
      'acceptedCorrelationRootId', v_root_id,
      'emptyTerminalReceiptId', null,
      'transferExpiresAt', v_session.transfer_expires_at,
      'clientRetryExpiresAt', v_session.client_retry_expires_at,
      'stateEnteredAt', v_now,
      'acceptedAt', v_now,
      'terminalAt', v_now,
      'contractVersion', v_session.contract_version,
      'schemaVersion', v_session.schema_version,
      'policyVersion', v_session.policy_version,
      'createdAt', v_session.created_at,
      'updatedAt', v_now,
      'externalActionAllowed', false,
      'providerExecutionAllowed', false,
      'deletionAllowed', false
    )
  );

  -- Re-sample immediately before the first write. This closes expiry races
  -- caused by lock waits or canonical hashing while retaining one v_now for
  -- every accepted timestamp and hash in the atomic graph.
  v_commit_check_at := pg_catalog.clock_timestamp();
  select session_found, session_not_after
  into strict v_auth_session_found, v_auth_session_not_after
  from veroxa_private.lock_durable_intake_auth_session_v1(
    v_auth_session_id,
    v_actor_id
  );
  if not v_auth_session_found
    or v_commit_check_at >= v_auth_session_expires_at
    or (v_auth_session_not_after is not null
      and v_commit_check_at >= v_auth_session_not_after) then
    raise exception 'durable_intake_registration_unavailable'
      using errcode = '42501';
  end if;

  -- Current-authority snapshot drift is an authorization failure, not a
  -- rollout/quota eligibility outcome. Keep it indistinguishable from other
  -- unavailable authority at the public boundary while retaining the exact
  -- SHARE locks acquired by the helper through transaction completion.
  if not veroxa_private.current_user_has_durable_intake_membership_v1(
    v_admission.restaurant_id,
    v_actor_id,
    v_admission.authority_membership_id,
    v_admission.authority_membership_updated_at,
    v_admission.authority_restaurant_updated_at,
    v_admission.authority_profile_updated_at,
    v_admission.authority_snapshot_sha256,
    'client'::public.veroxa_role_v1
  ) then
    raise exception 'durable_intake_registration_unavailable'
      using errcode = '42501';
  end if;

  if v_commit_check_at >= v_admission.admission_expires_at
    or v_commit_check_at < v_eligibility.evaluated_at
    or v_commit_check_at >= v_eligibility.expires_at
    or (v_admission.rights_expires_at is not null
      and v_commit_check_at >= v_admission.rights_expires_at)
    or v_commit_check_at >= v_session.client_retry_expires_at
    or v_commit_check_at >= v_intent.client_retry_expires_at
    or not v_eligibility.rollout_enabled
    or v_eligibility.emergency_stop_active
    or v_eligibility.authorization_result <> 'allowed'
    or v_eligibility.quota_result <> 'allowed'
    or v_eligibility.eligibility_result <> 'allowed'
    or exists (
      select 1
      from veroxa_private.durable_intake_registration_eligibility_decisions_v1
        successor
      where successor.supersedes_decision_id = v_eligibility.id
        and successor.registration_admission_id = v_admission.id
        and successor.tenant_id = v_admission.tenant_id
        and successor.restaurant_id = v_admission.restaurant_id
    ) then
    raise exception 'durable_intake_registration_ineligible'
      using errcode = '22023';
  end if;

  if v_admission.association_mode = 'restaurant_supplied_candidate' then
    perform 1
    from public.veroxa_restaurant_truth_fields truth
    where truth.id = v_truth.id
      and truth.restaurant_id = v_truth.restaurant_id
      and truth.field_key = v_truth.field_key
      and truth.section = v_truth.section
      and truth.value_json = v_truth.value_json
      and truth.status = v_truth.status
      and truth.source = v_truth.source
      and truth.is_current = v_truth.is_current
      and truth.evidence_class = v_truth.evidence_class
      and truth.owner_confirmed_by = v_truth.owner_confirmed_by
      and truth.owner_confirmed_at = v_truth.owner_confirmed_at
      and truth.supersedes_id is not distinct from v_truth.supersedes_id
      and truth.created_at = v_truth.created_at
      and truth.updated_at = v_truth.updated_at
      and truth.is_current
      and truth.status = 'owner_confirmed'::public.veroxa_truth_status_v1
      and truth.source = 'owner'
      and truth.field_key = 'menu.primary'
      and truth.section = 'menu'
      and v_admission.association_target_version = v_truth_target_version
      and v_admission.association_truth_snapshot_id = truth.id
      and v_admission.association_truth_snapshot_sha256 =
        v_truth_snapshot_sha256
      and not exists (
        select 1
        from public.veroxa_restaurant_truth_fields current_truth
        where current_truth.restaurant_id = truth.restaurant_id
          and current_truth.field_key = truth.field_key
          and current_truth.is_current
          and current_truth.id <> truth.id
      )
      and not exists (
        select 1
        from public.veroxa_restaurant_truth_fields successor_truth
        where successor_truth.restaurant_id = truth.restaurant_id
          and successor_truth.supersedes_id = truth.id
          and successor_truth.is_current
      )
    for share;

    if not found then
      raise exception 'durable_intake_registration_ineligible'
        using errcode = '22023';
    end if;

  end if;

  insert into veroxa_private.durable_intake_correlation_roots_v1 (
    id, tenant_id, restaurant_id, upload_intent_id, upload_session_id,
    object_binding_id, storage_observation_id, root_schema_version,
    canonical_root_sha256, created_at, external_write_allowed
  ) values (
    v_root_id, v_admission.tenant_id, v_admission.restaurant_id,
    v_admission.upload_intent_id, v_admission.upload_session_id,
    v_admission.object_binding_id, v_admission.storage_observation_id,
    v_admission.event_schema_version, v_root_sha256, v_now, false
  );

  insert into veroxa_private.durable_intake_rights_instructions_v1 (
    id, tenant_id, restaurant_id, instruction_key, instruction_version,
    supersedes_instruction_id, object_binding_id, upload_session_id,
    storage_observation_id, correlation_root_id, authorizing_actor_id,
    actor_authority_class, provenance_class, attestation_version,
    private_use_scopes, restrictions, evidence_class, evidence_reference,
    state, instruction_schema_version, instruction_policy_version,
    canonical_instruction_sha256, effective_at, expires_at, received_at,
    transition_reason, external_action_allowed, deletion_allowed
  ) values (
    v_rights_id, v_admission.tenant_id, v_admission.restaurant_id,
    v_rights_key, 1, null, v_admission.object_binding_id,
    v_admission.upload_session_id, v_admission.storage_observation_id,
    v_root_id, v_actor_id, v_admission.actor_authority_class,
    v_admission.rights_provenance_class,
    v_admission.rights_attestation_version,
    v_admission.rights_private_use_scopes,
    v_admission.rights_restrictions, v_admission.rights_evidence_class,
    v_admission.rights_evidence_reference, v_admission.rights_state,
    v_admission.rights_schema_version, v_admission.rights_policy_version,
    v_rights_sha256, v_now, v_admission.rights_expires_at, v_now,
    'atomic_registration', false, false
  );

  insert into veroxa_private.durable_intake_association_instructions_v1 (
    id, tenant_id, restaurant_id, instruction_key, instruction_version,
    supersedes_instruction_id, object_binding_id, upload_session_id,
    storage_observation_id, rights_instruction_id, correlation_root_id,
    authorizing_actor_id, actor_authority_class, association_mode, state,
    target_type, target_id, target_version, truth_snapshot_id,
    truth_snapshot_sha256, association_authorization_sha256,
    protected_context, instruction_schema_version,
    instruction_policy_version, canonical_instruction_sha256, effective_at,
    received_at, transition_reason, external_action_allowed
  ) values (
    v_association_id, v_admission.tenant_id, v_admission.restaurant_id,
    v_association_key, 1, null, v_admission.object_binding_id,
    v_admission.upload_session_id, v_admission.storage_observation_id,
    v_rights_id, v_root_id, v_actor_id, v_admission.actor_authority_class,
    v_admission.association_mode, v_association_state,
    v_admission.association_target_type, v_admission.association_target_id,
    v_admission.association_target_version,
    v_admission.association_truth_snapshot_id,
    v_admission.association_truth_snapshot_sha256,
    v_association_authorization_sha256,
    v_admission.association_protected_context,
    v_admission.association_schema_version,
    v_admission.association_policy_version, v_association_sha256,
    v_now, v_now, 'atomic_registration', false
  );

  insert into veroxa_private.durable_intakes_v1 (
    id, tenant_id, restaurant_id, actor_id, registration_admission_id,
    upload_intent_id, upload_session_id, object_binding_id,
    storage_observation_id, rights_instruction_id,
    association_instruction_id, correlation_root_id,
    registration_operation_id, registration_request_sha256,
    registration_contract_version, registration_schema_version,
    registration_policy_version, registration_eligibility_decision_id,
    registration_eligibility_decision_version,
    registration_eligibility_decision_sha256,
    registration_eligibility_capability_binding_sha256,
    registration_rollout_control_version,
    registration_authorization_rule_version,
    registration_quota_policy_version,
    registration_authority_membership_id,
    registration_authority_membership_updated_at,
    registration_authority_restaurant_updated_at,
    registration_authority_profile_updated_at,
    registration_authority_snapshot_sha256,
    registration_auth_session_id, registration_auth_session_aal,
    registration_auth_session_method_sha256,
    registration_auth_session_issued_at,
    registration_auth_session_expires_at,
    accepted_at, canonical_intake_sha256, external_action_allowed
  ) values (
    v_intake_id, v_admission.tenant_id, v_admission.restaurant_id,
    v_actor_id, v_admission.id, v_admission.upload_intent_id,
    v_admission.upload_session_id, v_admission.object_binding_id,
    v_admission.storage_observation_id, v_rights_id, v_association_id,
    v_root_id, v_admission.registration_operation_id,
    v_admission.registration_request_sha256,
    v_admission.registration_contract_version,
    v_admission.registration_schema_version,
    v_admission.registration_policy_version, v_eligibility.id,
    v_eligibility.decision_version, v_eligibility.canonical_decision_sha256,
    v_eligibility.capability_binding_sha256,
    v_eligibility.rollout_control_version,
    v_eligibility.authorization_rule_version,
    v_eligibility.quota_policy_version,
    v_admission.authority_membership_id,
    v_admission.authority_membership_updated_at,
    v_admission.authority_restaurant_updated_at,
    v_admission.authority_profile_updated_at,
    v_admission.authority_snapshot_sha256,
    v_admission.auth_session_id, v_admission.auth_session_aal,
    v_admission.auth_session_method_sha256,
    v_admission.auth_session_issued_at,
    v_admission.auth_session_expires_at,
    v_now, v_intake_sha256, false
  );

  insert into veroxa_private.durable_intake_processing_jobs_v1 (
    id, tenant_id, restaurant_id, intake_id, initial_receipt_id,
    object_binding_id,
    rights_instruction_id, association_instruction_id, correlation_root_id,
    workflow_graph_id, workflow_version, stage_contract_version,
    priority_class, root_work_class, input_sha256,
    job_idempotency_sha256, state, available_at, attempt_count,
    max_attempts, fence_version, created_at, updated_at,
    external_action_allowed, provider_execution_allowed
  ) values (
    v_job_id, v_admission.tenant_id, v_admission.restaurant_id,
    v_intake_id, v_receipt_id, v_admission.object_binding_id, v_rights_id,
    v_association_id, v_root_id, v_admission.workflow_graph_id,
    v_admission.workflow_version, v_admission.job_stage_contract_version,
    v_admission.job_priority_class, 'durable_intake_processing',
    v_job_input_sha256, v_job_idempotency_sha256, 'queued', v_now,
    0, v_admission.job_max_attempts, 0, v_now, v_now, false, false
  );

  insert into veroxa_private.durable_intake_receipts_v1 (
    id, tenant_id, restaurant_id, actor_id, actor_authority_class,
    intake_id, upload_intent_id, upload_session_id, object_binding_id,
    storage_observation_id, rights_instruction_id,
    association_instruction_id, processing_job_id, correlation_root_id,
    semantic_result, digest_evidence_state, receipt_schema_version,
    receipt_policy_version, accepted_at, canonical_receipt_sha256,
    client_receipt_handle, client_intake_handle, client_correlation_handle,
    external_action_allowed
  ) values (
    v_receipt_id, v_admission.tenant_id, v_admission.restaurant_id,
    v_actor_id, v_admission.actor_authority_class, v_intake_id,
    v_admission.upload_intent_id, v_admission.upload_session_id,
    v_admission.object_binding_id, v_admission.storage_observation_id,
    v_rights_id, v_association_id, v_job_id, v_root_id, 'accepted',
    'pending_async_verification', v_admission.receipt_schema_version,
    v_admission.receipt_policy_version, v_now, v_receipt_sha256,
    v_receipt_handle, v_intake_handle, v_correlation_handle, false
  );

  insert into veroxa_private.durable_intake_audit_events_v1 (
    id, tenant_id, restaurant_id, correlation_root_id, subject_kind,
    subject_id, aggregate_kind, aggregate_id, aggregate_sequence,
    event_type, event_schema_version, causation_event_id, parent_event_id,
    actor_id, actor_authority_class, before_state, after_state,
    outcome_class, reason_class, applicable_versions, safe_evidence,
    semantic_event_key, canonical_event_sha256, occurred_at, recorded_at,
    external_action_allowed
  ) values (
    v_audit_event_id, v_admission.tenant_id, v_admission.restaurant_id,
    v_root_id, 'durable_intake', v_intake_id,
    'durable_intake_upload_session', v_session.id,
    v_session.state_version + 1, 'durable_intake.accepted.v1',
    v_admission.event_schema_version, null, null, v_actor_id,
    v_admission.actor_authority_class, v_session.state, 'accepted',
    'accepted', 'atomic_registration', v_applicable_versions,
    v_safe_evidence,
    'durable-intake-accepted:' || v_admission.registration_operation_id::text,
    v_event_sha256, v_now, v_now, false
  ), (
    v_rights_audit_event_id, v_admission.tenant_id,
    v_admission.restaurant_id, v_root_id,
    'durable_intake_rights_instruction', v_rights_id,
    'durable_intake_rights_instruction', v_rights_id, 1,
    'durable_intake.rights_instruction_created.v1',
    v_admission.event_schema_version, null, v_audit_event_id,
    v_actor_id, v_admission.actor_authority_class, null,
    v_admission.rights_state, 'created', 'atomic_registration',
    v_applicable_versions, v_safe_evidence,
    'durable-intake-rights-instruction-created:' ||
      v_admission.registration_operation_id::text,
    v_rights_event_sha256, v_now, v_now, false
  ), (
    v_association_audit_event_id, v_admission.tenant_id,
    v_admission.restaurant_id, v_root_id,
    'durable_intake_association_instruction', v_association_id,
    'durable_intake_association_instruction', v_association_id, 1,
    v_association_event_type, v_admission.event_schema_version,
    null, v_audit_event_id, v_actor_id,
    v_admission.actor_authority_class, null, v_association_state,
    case v_admission.association_mode
      when 'unassociated' then 'left_neutral'
      else 'created'
    end,
    'atomic_registration', v_applicable_versions, v_safe_evidence,
    case v_admission.association_mode
      when 'unassociated' then
        'durable-intake-restaurant-association-left-neutral:' ||
          v_admission.registration_operation_id::text
      else
        'durable-intake-restaurant-association-created:' ||
          v_admission.registration_operation_id::text
    end,
    v_association_event_sha256, v_now, v_now, false
  ), (
    v_receipt_audit_event_id, v_admission.tenant_id,
    v_admission.restaurant_id, v_root_id, 'durable_intake_receipt',
    v_receipt_id, 'durable_intake_receipt', v_receipt_id, 1,
    'durable_intake.ingestion_receipt_committed.v1',
    v_admission.event_schema_version, v_audit_event_id, v_audit_event_id,
    v_actor_id, v_admission.actor_authority_class, null, 'committed',
    'committed', 'atomic_registration', v_applicable_versions,
    v_safe_evidence,
    'durable-intake-receipt-committed:' ||
      v_admission.registration_operation_id::text,
    v_receipt_event_sha256, v_now, v_now, false
  ), (
    v_job_audit_event_id, v_admission.tenant_id,
    v_admission.restaurant_id, v_root_id, 'durable_intake_processing_job',
    v_job_id, 'durable_intake_processing_job', v_job_id, 1,
    'durable_intake.processing_job_enqueued.v1',
    v_admission.event_schema_version, v_audit_event_id, v_audit_event_id,
    v_actor_id, v_admission.actor_authority_class, null, 'queued',
    'enqueued', 'atomic_registration', v_applicable_versions,
    v_safe_evidence,
    'durable-intake-job-enqueued:' ||
      v_admission.registration_operation_id::text,
    v_job_event_sha256, v_now, v_now, false
  );

  insert into veroxa_private.durable_intake_upload_state_transitions_v1 (
    id, tenant_id, restaurant_id, upload_session_id, prior_transition_id,
    from_state, to_state, expected_state_version, result_state_version,
    transition_operation_id, actor_id, actor_authority_class, reason_code,
    safe_correlation_id, correlation_root_id, storage_observation_id,
    recovery_binding_id, accepted_receipt_id, evidence_snapshot_sha256,
    contract_version, schema_version, policy_version, server_recorded_at,
    external_action_allowed, provider_execution_allowed, deletion_allowed
  ) values (
    v_transition_id, v_admission.tenant_id, v_admission.restaurant_id,
    v_session.id, v_session.last_transition_id, v_session.state, 'accepted',
    v_session.state_version, v_session.state_version + 1,
    v_admission.registration_operation_id, v_actor_id,
    v_admission.actor_authority_class, 'atomic_registration',
    v_correlation_handle, v_root_id, v_admission.storage_observation_id,
    null, v_receipt_id,
    v_transition_evidence_sha256,
    v_session.contract_version, v_session.schema_version,
    v_session.policy_version, v_now, false, false, false
  );

  -- Time can advance while the graph is inserted. Recheck every first-use
  -- deadline at the final session CAS so authority remains valid at the
  -- commit-sensitive state transition; any failure rolls back all prior rows.
  v_commit_check_at := pg_catalog.clock_timestamp();
  select session_found, session_not_after
  into strict v_auth_session_found, v_auth_session_not_after
  from veroxa_private.lock_durable_intake_auth_session_v1(
    v_auth_session_id,
    v_actor_id
  );
  if not v_auth_session_found
    or v_commit_check_at >= v_auth_session_expires_at
    or (v_auth_session_not_after is not null
      and v_commit_check_at >= v_auth_session_not_after) then
    raise exception 'durable_intake_registration_unavailable'
      using errcode = '42501';
  end if;

  if v_commit_check_at >= v_admission.admission_expires_at
    or v_commit_check_at < v_eligibility.evaluated_at
    or v_commit_check_at >= v_eligibility.expires_at
    or (v_admission.rights_expires_at is not null
      and v_commit_check_at >= v_admission.rights_expires_at)
    or v_commit_check_at >= v_session.client_retry_expires_at
    or v_commit_check_at >= v_intent.client_retry_expires_at then
    raise exception 'durable_intake_registration_ineligible'
      using errcode = '22023';
  end if;

  if v_admission.association_mode = 'restaurant_supplied_candidate' then
    perform 1
    from public.veroxa_restaurant_truth_fields truth
    where truth.id = v_truth.id
      and truth.restaurant_id = v_truth.restaurant_id
      and truth.field_key = v_truth.field_key
      and truth.section = v_truth.section
      and truth.value_json = v_truth.value_json
      and truth.status = v_truth.status
      and truth.source = v_truth.source
      and truth.is_current = v_truth.is_current
      and truth.evidence_class = v_truth.evidence_class
      and truth.owner_confirmed_by = v_truth.owner_confirmed_by
      and truth.owner_confirmed_at = v_truth.owner_confirmed_at
      and truth.supersedes_id is not distinct from v_truth.supersedes_id
      and truth.created_at = v_truth.created_at
      and truth.updated_at = v_truth.updated_at
      and truth.is_current
      and truth.status = 'owner_confirmed'::public.veroxa_truth_status_v1
      and truth.source = 'owner'
      and truth.field_key = 'menu.primary'
      and truth.section = 'menu'
      and v_admission.association_target_version = v_truth_target_version
      and v_admission.association_truth_snapshot_id = truth.id
      and v_admission.association_truth_snapshot_sha256 =
        v_truth_snapshot_sha256
      and not exists (
        select 1
        from public.veroxa_restaurant_truth_fields current_truth
        where current_truth.restaurant_id = truth.restaurant_id
          and current_truth.field_key = truth.field_key
          and current_truth.is_current
          and current_truth.id <> truth.id
      )
      and not exists (
        select 1
        from public.veroxa_restaurant_truth_fields successor_truth
        where successor_truth.restaurant_id = truth.restaurant_id
          and successor_truth.supersedes_id = truth.id
          and successor_truth.is_current
      )
    for share;

    if not found then
      raise exception 'durable_intake_registration_ineligible'
        using errcode = '22023';
    end if;

  end if;

  update veroxa_private.durable_intake_upload_sessions_v1 session_record
  set state = 'accepted',
      state_version = v_session.state_version + 1,
      last_transition_id = v_transition_id,
      storage_observation_id = v_admission.storage_observation_id,
      active_transfer_claim_id = null,
      active_recovery_binding_id = null,
      accepted_intake_id = v_intake_id,
      accepted_receipt_id = v_receipt_id,
      accepted_correlation_root_id = v_root_id,
      empty_terminal_receipt_id = null,
      state_entered_at = v_now,
      accepted_at = v_now,
      terminal_at = v_now,
      canonical_state_sha256 = v_session_sha256,
      updated_at = v_now,
      external_action_allowed = false,
      provider_execution_allowed = false,
      deletion_allowed = false
  where session_record.id = v_session.id
    and session_record.tenant_id = v_session.tenant_id
    and session_record.restaurant_id = v_session.restaurant_id
    and session_record.state = v_session.state
    and session_record.state_version = v_session.state_version
    and session_record.last_transition_id = v_session.last_transition_id;

  get diagnostics v_updated_count = row_count;
  if v_updated_count <> 1 then
    raise exception 'durable_intake_registration_retry'
      using errcode = '40001';
  end if;

  -- This exact readback proves the graph written by this operation. Every
  -- deferrable constraint whose owning relation participates in this exact
  -- T034--T036 graph is then validated inside the sanitized exception scope.
  -- The frozen 97-name current-catalog set includes inherited auto-named
  -- constraints, but cannot silently expand after a later migration.
  -- The response is byte-for-
  -- byte semantically identical for first commit and every exact replay.
  select
    receipt.client_receipt_handle,
    receipt.client_intake_handle,
    receipt.client_correlation_handle
  into strict v_existing
  from veroxa_private.durable_intake_receipts_v1 receipt
  join veroxa_private.durable_intake_upload_sessions_v1 accepted_session
    on accepted_session.accepted_receipt_id = receipt.id
   and accepted_session.accepted_intake_id = receipt.intake_id
   and accepted_session.accepted_correlation_root_id =
     receipt.correlation_root_id
   and accepted_session.tenant_id = receipt.tenant_id
   and accepted_session.restaurant_id = receipt.restaurant_id
  where receipt.id = v_receipt_id
    and receipt.intake_id = v_intake_id
    and receipt.tenant_id = v_admission.tenant_id
    and receipt.restaurant_id = v_admission.restaurant_id
    and accepted_session.id = v_admission.upload_session_id
    and accepted_session.state = 'accepted'
    and receipt.digest_evidence_state = 'pending_async_verification';

  -- SET CONSTRAINTS is transaction-scoped. Validate the frozen exact boundary
  -- in a nested exception subtransaction and deliberately roll that
  -- subtransaction back with a private sentinel so every caller constraint
  -- mode is restored exactly.
  begin
    set constraints
      veroxa_private.durable_intake_object_binding_upload_intent_id_tenant_id_r_fkey,
      veroxa_private.durable_intake_storage_observ_object_binding_id_tenant_id__fkey,
      veroxa_private.durable_intake_correlation_ro_upload_intent_id_tenant_id_r_fkey,
      veroxa_private.durable_intake_correlation_ro_object_binding_id_tenant_id__fkey,
      veroxa_private.durable_intake_correlation_ro_storage_observation_id_tenan_fkey,
      veroxa_private.durable_intake_rights_instruc_supersedes_instruction_id_te_fkey,
      veroxa_private.durable_intake_rights_instruc_object_binding_id_tenant_id__fkey,
      veroxa_private.durable_intake_rights_instruc_storage_observation_id_tenan_fkey,
      veroxa_private.durable_intake_rights_instruc_correlation_root_id_tenant_i_fkey,
      veroxa_private.durable_intake_association_in_supersedes_instruction_id_te_fkey,
      veroxa_private.durable_intake_association_in_object_binding_id_tenant_id__fkey,
      veroxa_private.durable_intake_association_in_storage_observation_id_tenan_fkey,
      veroxa_private.durable_intake_association_in_rights_instruction_id_tenant_fkey,
      veroxa_private.durable_intake_association_in_correlation_root_id_tenant_i_fkey,
      veroxa_private.durable_intakes_v1_upload_intent_id_tenant_id_restaurant_i_fkey,
      veroxa_private.durable_intakes_v1_object_binding_id_tenant_id_restaurant__fkey,
      veroxa_private.durable_intakes_v1_storage_observation_id_tenant_id_restau_fkey,
      veroxa_private.durable_intakes_v1_rights_instruction_id_tenant_id_restaur_fkey,
      veroxa_private.durable_intakes_v1_association_instruction_id_tenant_id_re_fkey,
      veroxa_private.durable_intakes_v1_correlation_root_id_tenant_id_restauran_fkey,
      veroxa_private.durable_intake_processing_job_intake_id_tenant_id_restaura_fkey,
      veroxa_private.durable_intake_processing_job_object_binding_id_tenant_id__fkey,
      veroxa_private.durable_intake_processing_job_rights_instruction_id_tenant_fkey,
      veroxa_private.durable_intake_processing_job_association_instruction_id_t_fkey,
      veroxa_private.durable_intake_processing_job_correlation_root_id_tenant_i_fkey,
      veroxa_private.durable_intake_receipts_v1_intake_id_tenant_id_restaurant__fkey,
      veroxa_private.durable_intake_receipts_v1_upload_intent_id_tenant_id_rest_fkey,
      veroxa_private.durable_intake_receipts_v1_object_binding_id_tenant_id_res_fkey,
      veroxa_private.durable_intake_receipts_v1_storage_observation_id_tenant_i_fkey,
      veroxa_private.durable_intake_receipts_v1_rights_instruction_id_tenant_id_fkey,
      veroxa_private.durable_intake_receipts_v1_association_instruction_id_tena_fkey,
      veroxa_private.durable_intake_receipts_v1_processing_job_id_tenant_id_res_fkey,
      veroxa_private.durable_intake_receipts_v1_correlation_root_id_tenant_id_r_fkey,
      veroxa_private.durable_intake_audit_events_v_correlation_root_id_tenant_i_fkey,
      veroxa_private.durable_intake_audit_events_v_causation_event_id_tenant_id_fkey,
      veroxa_private.durable_intake_audit_events_v_parent_event_id_tenant_id_re_fkey,
      veroxa_private.durable_intake_upload_session_upload_intent_id_tenant_id_r_fkey,
      veroxa_private.durable_intake_upload_session_object_binding_id_tenant_id__fkey,
      veroxa_private.durable_intake_upload_session_storage_observation_id_tenan_fkey,
      veroxa_private.durable_intake_upload_session_accepted_intake_id_tenant_id_fkey,
      veroxa_private.durable_intake_upload_session_accepted_receipt_id_tenant_i_fkey,
      veroxa_private.durable_intake_upload_session_accepted_correlation_root_id_fkey,
      veroxa_private.durable_intake_upload_state_t_upload_session_id_tenant_id__fkey,
      veroxa_private.durable_intake_upload_state_t_prior_transition_id_upload_s_fkey,
      veroxa_private.durable_intake_upload_state_t_correlation_root_id_tenant_i_fkey,
      veroxa_private.durable_intake_upload_state_t_storage_observation_id_tenan_fkey,
      veroxa_private.durable_intake_upload_state_t_transfer_claim_id_tenant_id__fkey,
      veroxa_private.durable_intake_upload_state_t_recovery_binding_id_tenant_i_fkey,
      veroxa_private.durable_intake_upload_state_t_accepted_receipt_id_tenant_i_fkey,
      veroxa_private.durable_intake_upload_state_t_empty_terminal_receipt_id_te_fkey,
      veroxa_private.durable_upload_state_last_transition_fk,
      veroxa_private.durable_upload_state_transfer_claim_fk,
      veroxa_private.durable_upload_state_recovery_binding_fk,
      veroxa_private.durable_upload_state_empty_receipt_fk,
      veroxa_private.durable_object_binding_upload_state_fk,
      veroxa_private.durable_correlation_upload_state_fk,
      veroxa_private.durable_intake_upload_state_fk,
      veroxa_private.durable_receipt_upload_state_fk,
      veroxa_private.durable_upload_state_intent_object_graph_fk,
      veroxa_private.durable_receipt_exact_intake_graph_fk,
      veroxa_private.durable_receipt_exact_job_graph_fk,
      veroxa_private.durable_upload_state_accepted_graph_fk,
      veroxa_private.durable_upload_session_intent_deadline_fk,
      veroxa_private.durable_correlation_object_graph_fk,
      veroxa_private.durable_correlation_observation_graph_fk,
      veroxa_private.durable_rights_object_session_fk,
      veroxa_private.durable_rights_actor_session_fk,
      veroxa_private.durable_rights_observation_graph_fk,
      veroxa_private.durable_rights_root_graph_fk,
      veroxa_private.durable_rights_predecessor_graph_fk,
      veroxa_private.durable_association_object_session_fk,
      veroxa_private.durable_association_actor_session_fk,
      veroxa_private.durable_association_rights_graph_fk,
      veroxa_private.durable_association_predecessor_graph_fk,
      veroxa_private.durable_audit_causation_same_root_fk,
      veroxa_private.durable_audit_parent_same_root_fk,
      veroxa_private.durable_intake_registration_a_upload_intent_id_actor_id_te_fkey,
      veroxa_private.durable_intake_registration_a_upload_session_id_actor_id_u_fkey,
      veroxa_private.durable_intake_registration_a_object_binding_id_upload_int_fkey,
      veroxa_private.durable_intake_registration_a_storage_observation_id_objec_fkey,
      veroxa_private.durable_intake_registration_a_expected_last_transition_id__fkey,
      veroxa_private.durable_intake_registration_a_recovery_binding_id_upload_s_fkey,
      veroxa_private.durable_intake_registration_e_registration_admission_id_re_fkey,
      veroxa_private.durable_intake_registration_e_supersedes_decision_id_decis_fkey,
      veroxa_private.durable_registration_admission_decision_fk,
      veroxa_private.durable_intake_admission_graph_fk,
      veroxa_private.durable_intake_exact_admission_graph_fk,
      veroxa_private.durable_intake_actor_session_fk,
      veroxa_private.durable_intake_eligibility_snapshot_fk,
      veroxa_private.durable_intake_root_graph_fk,
      veroxa_private.durable_intake_rights_graph_fk,
      veroxa_private.durable_intake_association_graph_fk,
      veroxa_private.durable_receipt_actor_intake_fk,
      veroxa_private.durable_upload_transition_receipt_graph_fk,
      veroxa_private.durable_upload_session_transition_graph_fk,
      veroxa_private.durable_job_initial_receipt_graph_fk,
      veroxa_private.durable_receipt_initial_job_graph_fk
    immediate;

    raise exception 'durable_intake_constraint_mode_restore_v1'
      using errcode = 'V0361';
  exception
    when sqlstate 'V0361' then
      if sqlerrm <> 'durable_intake_constraint_mode_restore_v1' then
        raise;
      end if;
  end;

  return pg_catalog.jsonb_build_object(
    'semantic_result', 'accepted',
    'receipt_handle', v_existing.client_receipt_handle,
    'intake_handle', v_existing.client_intake_handle,
    'correlation_handle', v_existing.client_correlation_handle,
    'digest_verification_state', 'pending_async_verification'
  );
exception
  when lock_not_available or query_canceled or deadlock_detected
    or serialization_failure then
    -- Collapse lock, timeout, deadlock, and CAS serialization details into one
    -- stable retry result; never expose a relation, constraint, or query text.
    raise exception 'durable_intake_registration_retry'
      using errcode = '40001';
  when unique_violation then
    -- An unexpected concurrent uniqueness race is a semantic conflict. The
    -- fixed message intentionally omits the internal constraint identity.
    raise exception 'durable_intake_registration_conflict'
      using errcode = '22023';
  when integrity_constraint_violation or too_many_rows then
    -- Unexpected FK, CHECK, NOT NULL, exclusion, restrict, or cardinality
    -- failures are internal availability failures and expose no catalog detail.
    raise exception 'durable_intake_registration_unavailable'
      using errcode = '42501';
  when no_data_found then
    raise exception 'durable_intake_registration_unavailable'
      using errcode = '42501';
  when others then
    -- Preserve only the exact reviewed business outcomes. Every catalog,
    -- privilege, undefined-object, extension, trigger, or internal failure is
    -- collapsed to one diagnostics-free unavailable result.
    if sqlstate = '22023'
      and sqlerrm = 'durable_intake_registration_conflict' then
      raise exception 'durable_intake_registration_conflict'
        using errcode = '22023';
    elsif sqlstate = '22023'
      and sqlerrm = 'durable_intake_registration_ineligible' then
      raise exception 'durable_intake_registration_ineligible'
        using errcode = '22023';
    elsif sqlstate = '40001'
      and sqlerrm = 'durable_intake_registration_retry' then
      raise exception 'durable_intake_registration_retry'
        using errcode = '40001';
    elsif sqlstate = '42501'
      and sqlerrm = 'durable_intake_registration_unavailable' then
      raise exception 'durable_intake_registration_unavailable'
        using errcode = '42501';
    else
      raise exception 'durable_intake_registration_unavailable'
        using errcode = '42501';
    end if;
end;
$function$;

-- Assign the dedicated owner without leaving it schema-creation authority.
-- Hosted Supabase `postgres` is intentionally not a superuser. PostgreSQL 16+
-- gives its automatic creator-admin edge INHERIT FALSE and SET FALSE, so add a
-- separate, explicitly postgres-granted temporary edge that can both transfer
-- ownership and finish the owner-only ACL/COMMENT statements. Without
-- GRANTED BY, PostgreSQL can select the bootstrap grantor and mutate its
-- automatic edge instead of creating the bounded bridge. Keep the newer
-- option syntax inside dynamic SQL so PostgreSQL 15 can still parse this file.
do $ownership_bridge$
begin
  if pg_catalog.current_setting('server_version_num')::integer >= 160000 then
    execute
      'grant veroxa_durable_intake_rpc_owner_v1 to postgres with inherit true granted by postgres';
    execute
      'grant veroxa_durable_intake_rpc_owner_v1 to postgres with set true granted by postgres';
  else
    execute 'grant veroxa_durable_intake_rpc_owner_v1 to postgres';
  end if;
end;
$ownership_bridge$;

-- On PostgreSQL 16+, GRANTED BY pins both one-option GRANTs to the same
-- temporary postgres-grantor edge, explicitly enabling INHERIT and SET while
-- omitted ADMIN remains false. Verify that exact bridge before any ownership
-- change. The grantor-qualified final REVOKE and audit below prove it cannot
-- survive the migration. PostgreSQL 15 has one bounded bridge row.
do $ownership_bridge_audit$
declare
  owner_role_oid oid;
  migrator_role_oid oid;
  ownership_bridge_is_safe boolean;
begin
  select role_record.oid into strict owner_role_oid
  from pg_catalog.pg_roles role_record
  where role_record.rolname = 'veroxa_durable_intake_rpc_owner_v1';

  select role_record.oid into strict migrator_role_oid
  from pg_catalog.pg_roles role_record
  where role_record.rolname = 'postgres';

  select case
    when pg_catalog.current_setting('server_version_num')::integer >= 160000
    then (
      select pg_catalog.count(*) = 2
        and pg_catalog.count(*) filter (
          where membership.roleid = owner_role_oid
            and membership.member = migrator_role_oid
            and membership.grantor = 10::oid
            and membership.admin_option
            and (pg_catalog.to_jsonb(membership)->>'inherit_option')::boolean
              is false
            and (pg_catalog.to_jsonb(membership)->>'set_option')::boolean
              is false
        ) = 1
        and pg_catalog.count(*) filter (
          where membership.roleid = owner_role_oid
            and membership.member = migrator_role_oid
            and membership.grantor = migrator_role_oid
            and not membership.admin_option
            and (pg_catalog.to_jsonb(membership)->>'inherit_option')::boolean
              is true
            and (pg_catalog.to_jsonb(membership)->>'set_option')::boolean
              is true
        ) = 1
      from pg_catalog.pg_auth_members membership
      where membership.roleid = owner_role_oid
         or membership.member = owner_role_oid
    )
    else (
      select pg_catalog.count(*) = 1
        and coalesce(
          pg_catalog.bool_and(
            membership.roleid = owner_role_oid
            and membership.member = migrator_role_oid
            and not membership.admin_option
          ),
          false
        )
      from pg_catalog.pg_auth_members membership
      where membership.roleid = owner_role_oid
         or membership.member = owner_role_oid
    )
  end into strict ownership_bridge_is_safe;

  if not ownership_bridge_is_safe then
    raise exception 'Task 36 refuses unsafe temporary RPC owner bridge';
  end if;
end;
$ownership_bridge_audit$;

grant usage, create on schema public, veroxa_private
  to veroxa_durable_intake_rpc_owner_v1;
alter function veroxa_private.durable_intake_sha256_jsonb_v1(jsonb)
  owner to veroxa_durable_intake_rpc_owner_v1;
alter function veroxa_private.durable_intake_authority_sha256_v1(
  uuid, uuid, uuid, timestamptz, timestamptz, timestamptz,
  public.veroxa_role_v1
) owner to veroxa_durable_intake_rpc_owner_v1;
alter function veroxa_private.canonicalize_registration_eligibility_v1()
  owner to veroxa_durable_intake_rpc_owner_v1;
alter function veroxa_private.canonicalize_registration_admission_v1()
  owner to veroxa_durable_intake_rpc_owner_v1;
alter function veroxa_private.canonicalize_digest_evidence_v1()
  owner to veroxa_durable_intake_rpc_owner_v1;
alter function veroxa_private.reject_durable_intake_history_mutation_v1()
  owner to veroxa_durable_intake_rpc_owner_v1;
alter function
  veroxa_private.reject_durable_intake_state_history_mutation_v1()
  owner to veroxa_durable_intake_rpc_owner_v1;
alter function veroxa_private.guard_durable_storage_observation_v1()
  owner to veroxa_durable_intake_rpc_owner_v1;
alter function veroxa_private.guard_durable_upload_session_cas_v1()
  owner to veroxa_durable_intake_rpc_owner_v1;
alter function
  veroxa_private.current_user_has_durable_intake_membership_v1(
    uuid, uuid, uuid, timestamptz, timestamptz, timestamptz, text,
    public.veroxa_role_v1
  ) owner to veroxa_durable_intake_rpc_owner_v1;
alter function
  veroxa_private.current_user_has_active_durable_intake_membership_v1(
    uuid, uuid, public.veroxa_role_v1
  ) owner to veroxa_durable_intake_rpc_owner_v1;
alter function public.veroxa_register_durable_intake_v1(uuid, text)
  owner to veroxa_durable_intake_rpc_owner_v1;
revoke create, usage on schema public, veroxa_private
  from veroxa_durable_intake_rpc_owner_v1;

-- The NOLOGIN owner intentionally receives no direct Auth schema/table ACL.
-- Its only Auth route is the fixed postgres-owned session-lock helper above,
-- and the public RPC remains non-executable until Task 38.

-- Ownership changes must not rely on the default PUBLIC EXECUTE privilege.
revoke all on function
  veroxa_private.durable_intake_sha256_jsonb_v1(jsonb),
  veroxa_private.durable_intake_authority_sha256_v1(
    uuid, uuid, uuid, timestamptz, timestamptz, timestamptz,
    public.veroxa_role_v1
  ),
  veroxa_private.canonicalize_registration_eligibility_v1(),
  veroxa_private.canonicalize_registration_admission_v1(),
  veroxa_private.canonicalize_digest_evidence_v1(),
  veroxa_private.reject_durable_intake_history_mutation_v1(),
  veroxa_private.reject_durable_intake_state_history_mutation_v1(),
  veroxa_private.guard_durable_storage_observation_v1(),
  veroxa_private.guard_durable_upload_session_cas_v1(),
  veroxa_private.current_user_has_durable_intake_membership_v1(
    uuid, uuid, uuid, timestamptz, timestamptz, timestamptz, text,
    public.veroxa_role_v1
  ),
  veroxa_private.current_user_has_active_durable_intake_membership_v1(
    uuid, uuid, public.veroxa_role_v1
  )
from public, anon, authenticated, service_role;

revoke all on function public.veroxa_register_durable_intake_v1(uuid, text)
from public, anon, authenticated, service_role;

-- New private relations remain fail-closed until Task 38.
alter table veroxa_private.durable_intake_registration_admissions_v1
  enable row level security;
alter table veroxa_private.durable_intake_registration_admissions_v1
  force row level security;
alter table
  veroxa_private.durable_intake_registration_eligibility_decisions_v1
  enable row level security;
alter table
  veroxa_private.durable_intake_registration_eligibility_decisions_v1
  force row level security;
alter table veroxa_private.durable_intake_digest_evidence_v1
  enable row level security;
alter table veroxa_private.durable_intake_digest_evidence_v1
  force row level security;

revoke all on table
  veroxa_private.durable_intake_registration_admissions_v1,
  veroxa_private.durable_intake_registration_eligibility_decisions_v1,
  veroxa_private.durable_intake_digest_evidence_v1
from public, anon, authenticated, service_role,
  veroxa_durable_intake_rpc_owner_v1;

comment on table
  veroxa_private.durable_intake_registration_admissions_v1 is
  'Immutable trusted semantic admission; the registration RPC accepts only its opaque ID and canonical request hash.';
comment on table
  veroxa_private.durable_intake_registration_eligibility_decisions_v1 is
  'Append-only, restaurant-general, short-lived rollout, authorization, and quota decision; absence or supersession denies first registration commit.';
comment on table veroxa_private.durable_intake_digest_evidence_v1 is
  'Append-only post-ack server full-object SHA evidence; registration never inserts or mutates it.';
comment on function public.veroxa_register_durable_intake_v1(uuid, text) is
  'Dormant Task 36 stored-pending Client registration RPC. It reaches Auth only through one fixed postgres-owned session-lock helper, never through direct Auth ACL and never through recovery claims; Task 37 adds the separately fenced recovery boundary, and Task 38 must add exact durable-graph RLS, row-lock, table, schema, helper, and caller grants before use.';

-- ACL and COMMENT changes above are owner-only on hosted non-superuser
-- PostgreSQL. Remove the temporary SET-role bridge only after they finish.
-- PostgreSQL 16+ retains only its unavoidable, non-inheriting, SET-false
-- creator-admin catalog edge; PostgreSQL 15 must retain no membership. Pin the
-- PostgreSQL 16+ REVOKE to postgres so it cannot remove the bootstrap-grantor
-- edge that PostgreSQL itself created.
do $ownership_bridge_cleanup$
begin
  if pg_catalog.current_setting('server_version_num')::integer >= 160000 then
    execute
      'revoke veroxa_durable_intake_rpc_owner_v1 from postgres granted by postgres';
  else
    execute 'revoke veroxa_durable_intake_rpc_owner_v1 from postgres';
  end if;
end;
$ownership_bridge_cleanup$;

do $membership$
declare
  owner_role_oid oid;
  migrator_role_oid oid;
  owner_membership_is_safe boolean;
begin
  select role_record.oid into strict owner_role_oid
  from pg_catalog.pg_roles role_record
  where role_record.rolname = 'veroxa_durable_intake_rpc_owner_v1';

  select role_record.oid into strict migrator_role_oid
  from pg_catalog.pg_roles role_record
  where role_record.rolname = 'postgres';

  select case
    when pg_catalog.current_setting('server_version_num')::integer >= 160000
    then (
      select pg_catalog.count(*) = 1
        and coalesce(
          pg_catalog.bool_and(
            membership.roleid = owner_role_oid
            and membership.member = migrator_role_oid
            and membership.grantor = 10::oid
            and membership.admin_option
            and (pg_catalog.to_jsonb(membership)->>'inherit_option')::boolean
              is false
            and (pg_catalog.to_jsonb(membership)->>'set_option')::boolean
              is false
          ),
          false
        )
      from pg_catalog.pg_auth_members membership
      where membership.roleid = owner_role_oid
         or membership.member = owner_role_oid
    )
    else not exists (
      select 1
      from pg_catalog.pg_auth_members membership
      where membership.roleid = owner_role_oid
         or membership.member = owner_role_oid
    )
  end into strict owner_membership_is_safe;

  if not owner_membership_is_safe then
    raise exception
      'Task 36 refuses residual RPC owner role membership';
  end if;
end;
$membership$;

-- Read back the exact nested Auth boundary after all ownership and ACL work.
-- Any missing, widened, reordered, or direct path aborts this migration.
do $auth_session_bridge_final_audit$
declare
  helper_oid oid := pg_catalog.to_regprocedure(
    'veroxa_private.lock_durable_intake_auth_session_v1(uuid,uuid)'
  );
  rpc_oid oid := pg_catalog.to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,text)'
  );
  owner_oid oid := (
    select role_record.oid
    from pg_catalog.pg_roles role_record
    where role_record.rolname = 'veroxa_durable_intake_rpc_owner_v1'
  );
  postgres_oid oid := (
    select role_record.oid
    from pg_catalog.pg_roles role_record
    where role_record.rolname = 'postgres'
  );
  helper_definition text;
  rpc_definition text;
begin
  if helper_oid is null
    or rpc_oid is null
    or owner_oid is null
    or postgres_oid is null then
    raise exception 'Task 36 Auth-session bridge object missing';
  end if;

  select pg_catalog.regexp_replace(
    pg_catalog.lower(pg_catalog.pg_get_functiondef(helper_oid)),
    '[[:space:]]+', ' ', 'g'
  ) into strict helper_definition;
  select pg_catalog.lower(
    pg_catalog.pg_get_functiondef(rpc_oid)
  ) into strict rpc_definition;

  if not exists (
    select 1
    from pg_catalog.pg_proc helper
    join pg_catalog.pg_roles helper_owner
      on helper_owner.oid = helper.proowner
    where helper.oid = helper_oid
      and helper_owner.oid = postgres_oid
      and not helper_owner.rolsuper
      and helper_owner.rolbypassrls
      and helper.prosecdef
      and helper.provolatile = 'v'
      and helper.proretset
      and pg_catalog.pg_get_function_result(helper.oid) =
        'TABLE(session_found boolean, session_not_after timestamp with time zone)'
      and pg_catalog.cardinality(
        coalesce(helper.proconfig, '{}'::text[])
      ) = 2
      and helper.proconfig @> array[
        'search_path=pg_catalog',
        'row_security=on'
      ]::text[]
  )
  or helper_definition not like '%from auth.sessions session_record%'
  or helper_definition not like
    '%session_record.id = p_auth_session_id%'
  or helper_definition not like
    '%session_record.user_id = p_actor_id%'
  or helper_definition not like '%for share%'
  or helper_definition not like
    '%return query select false, null::timestamptz%'
  or helper_definition like '%execute %'
  or not pg_catalog.has_function_privilege(
    owner_oid, helper_oid, 'EXECUTE'
  )
  or (
    select pg_catalog.count(*)
    from pg_catalog.pg_proc helper
    cross join lateral pg_catalog.aclexplode(
      coalesce(
        helper.proacl,
        pg_catalog.acldefault('f', helper.proowner)
      )
    ) helper_acl
    where helper.oid = helper_oid
      and helper_acl.privilege_type = 'EXECUTE'
  ) <> 2
  or not exists (
    select 1
    from pg_catalog.pg_proc helper
    cross join lateral pg_catalog.aclexplode(
      coalesce(
        helper.proacl,
        pg_catalog.acldefault('f', helper.proowner)
      )
    ) helper_acl
    where helper.oid = helper_oid
      and helper_acl.privilege_type = 'EXECUTE'
      and helper_acl.grantor = postgres_oid
      and helper_acl.grantee = owner_oid
      and not helper_acl.is_grantable
  )
  or exists (
    select 1
    from pg_catalog.pg_proc helper
    cross join lateral pg_catalog.aclexplode(
      coalesce(
        helper.proacl,
        pg_catalog.acldefault('f', helper.proowner)
      )
    ) helper_acl
    where helper.oid = helper_oid
      and helper_acl.privilege_type = 'EXECUTE'
      and (
        helper_acl.grantor <> postgres_oid
        or helper_acl.grantee not in (postgres_oid, owner_oid)
      )
  )
  or pg_catalog.has_schema_privilege(owner_oid, 'auth', 'USAGE')
  or exists (
    select 1
    from pg_catalog.unnest(array[
      'SELECT', 'INSERT', 'UPDATE', 'DELETE',
      'TRUNCATE', 'REFERENCES', 'TRIGGER'
    ]) auth_privilege(privilege_name)
    where pg_catalog.has_table_privilege(
      owner_oid, 'auth.sessions', privilege_name
    )
  )
  or exists (
    select 1
    from pg_catalog.pg_attribute auth_column
    cross join pg_catalog.unnest(array[
      'SELECT', 'INSERT', 'UPDATE', 'REFERENCES'
    ]) auth_column_privilege(privilege_name)
    where auth_column.attrelid = 'auth.sessions'::pg_catalog.regclass
      and auth_column.attnum > 0
      and not auth_column.attisdropped
      and pg_catalog.has_column_privilege(
        owner_oid,
        'auth.sessions',
        auth_column.attname,
        privilege_name
      )
  )
  or rpc_definition like '%auth.uid(%'
  or rpc_definition like '%auth.jwt(%'
  or rpc_definition like '%from auth.sessions%'
  or pg_catalog.strpos(
    rpc_definition, 'request.jwt.claim.sub'
  ) = 0
  or pg_catalog.strpos(
    rpc_definition, 'request.jwt.claims'
  ) = 0
  or pg_catalog.regexp_count(
    rpc_definition, 'lock_durable_intake_auth_session_v1'
  ) <> 4 then
    raise exception 'Task 36 Auth-session bridge final audit failed';
  end if;
end;
$auth_session_bridge_final_audit$;

reset statement_timeout;
reset lock_timeout;
