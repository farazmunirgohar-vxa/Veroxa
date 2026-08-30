-- Veroxa durable intake schema v1.
--
-- Forward-only source for Tasks 21-33. This migration creates the private,
-- tenant-bound records that later migrations use for upload state, atomic
-- registration, recovery RPCs, RLS policies, and Storage policy enforcement.
-- It deliberately performs no data backfill, Storage mutation, migration
-- application, provider action, external write, deletion, or deployment.

set lock_timeout = '5s';
set statement_timeout = '60s';

create schema if not exists veroxa_private;
revoke all on schema veroxa_private from public, anon, authenticated;

-- The current canonical tenant boundary is one restaurant. Keeping an
-- explicit tenant_id beside restaurant_id makes every relationship prove that
-- boundary instead of relying on a path, actor claim, or opaque identifier.
create table veroxa_private.durable_intake_upload_intents_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  tenant_id uuid not null
    references public.veroxa_restaurants(id) on delete restrict,
  restaurant_id uuid not null
    references public.veroxa_restaurants(id) on delete restrict,
  actor_id uuid not null
    references public.veroxa_user_profiles(user_id) on delete restrict,
  client_intent_key text not null
    check (pg_catalog.char_length(client_intent_key) between 16 and 256),
  request_sha256 text not null
    check (request_sha256 ~ '^[0-9a-f]{64}$'),
  contract_version integer not null check (contract_version > 0),
  schema_version integer not null check (schema_version > 0),
  policy_version text not null
    check (pg_catalog.char_length(policy_version) between 1 and 128),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  transfer_expires_at timestamptz not null,
  client_retry_expires_at timestamptz not null,
  external_write_allowed boolean not null default false
    check (not external_write_allowed),
  unique (id, tenant_id, restaurant_id),
  unique (tenant_id, restaurant_id, actor_id, client_intent_key),
  check (tenant_id = restaurant_id),
  check (transfer_expires_at > created_at),
  check (client_retry_expires_at >= transfer_expires_at)
);

create table veroxa_private.durable_intake_object_bindings_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  tenant_id uuid not null,
  restaurant_id uuid not null,
  upload_intent_id uuid not null,
  upload_session_id uuid not null,
  stored_original_id uuid not null unique default extensions.gen_random_uuid(),
  logical_generation_id uuid not null unique default extensions.gen_random_uuid(),
  private_bucket_id text not null
    check (pg_catalog.char_length(private_bucket_id) between 1 and 128),
  object_key text not null unique
    check (pg_catalog.char_length(object_key) between 32 and 1024),
  declared_byte_length bigint not null
    check (declared_byte_length between 1 and 20971520),
  declared_mime_type text not null check (
    declared_mime_type in (
      'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'
    )
  ),
  allowed_mime_envelope jsonb not null check (
    pg_catalog.jsonb_typeof(allowed_mime_envelope) = 'array'
    and pg_catalog.jsonb_array_length(allowed_mime_envelope) between 1 and 8
  ),
  upload_method text not null default 'signed_non_upsert'
    check (upload_method = 'signed_non_upsert'),
  write_once boolean not null default true check (write_once),
  overwrite_allowed boolean not null default false check (not overwrite_allowed),
  binding_schema_version integer not null check (binding_schema_version > 0),
  binding_policy_version text not null
    check (pg_catalog.char_length(binding_policy_version) between 1 and 128),
  canonical_binding_sha256 text not null unique
    check (canonical_binding_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  external_write_allowed boolean not null default false
    check (not external_write_allowed),
  unique (id, tenant_id, restaurant_id),
  unique (upload_intent_id, tenant_id, restaurant_id),
  unique (upload_session_id, tenant_id, restaurant_id),
  foreign key (upload_intent_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_upload_intents_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (upload_session_id, restaurant_id)
    references veroxa_private.media_upload_sessions_v1 (id, restaurant_id)
    on delete restrict deferrable initially deferred,
  check (tenant_id = restaurant_id),
  check (
    object_key ~ (
      '^restaurants/' || restaurant_id::text ||
      '/uploads/[0-9]{4}/(0[1-9]|1[0-2])/'
    )
  ),
  check (allowed_mime_envelope @> pg_catalog.jsonb_build_array(declared_mime_type))
);

create table veroxa_private.durable_intake_storage_observations_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  tenant_id uuid not null,
  restaurant_id uuid not null,
  object_binding_id uuid not null,
  observation_state text not null default 'unobserved' check (
    observation_state in (
      'unobserved', 'observing', 'observed', 'reconciling',
      'conflict', 'missing_after_deadline'
    )
  ),
  method text not null default 'exact_key_point_observation'
    check (method = 'exact_key_point_observation'),
  provider_object_id text,
  provider_catalog_row_id uuid,
  observed_byte_length bigint,
  observed_content_type text,
  provider_generation text,
  provider_version text,
  provider_checksum_token text,
  provider_entity_tag text,
  provider_created_token text,
  provider_updated_token text,
  observation_tokens_sha256 text check (
    observation_tokens_sha256 is null
    or observation_tokens_sha256 ~ '^[0-9a-f]{64}$'
  ),
  canonical_observation_sha256 text check (
    canonical_observation_sha256 is null
    or canonical_observation_sha256 ~ '^[0-9a-f]{64}$'
  ),
  observation_schema_version integer not null
    check (observation_schema_version > 0),
  observation_policy_version text not null
    check (pg_catalog.char_length(observation_policy_version) between 1 and 128),
  observation_deadline_at timestamptz not null,
  observed_at timestamptz,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  external_write_allowed boolean not null default false
    check (not external_write_allowed),
  unique (id, tenant_id, restaurant_id),
  unique (object_binding_id, tenant_id, restaurant_id),
  foreign key (object_binding_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_object_bindings_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  check (tenant_id = restaurant_id),
  check (observation_deadline_at >= created_at),
  check (
    (observation_state = 'observed'
      and observed_byte_length between 1 and 20971520
      and observed_content_type is not null
      and observation_tokens_sha256 is not null
      and canonical_observation_sha256 is not null
      and observed_at is not null)
    or
    (observation_state <> 'observed'
      and canonical_observation_sha256 is null
      and observed_at is null)
  )
);

create table veroxa_private.durable_intake_correlation_roots_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  tenant_id uuid not null,
  restaurant_id uuid not null,
  upload_intent_id uuid not null,
  upload_session_id uuid not null,
  object_binding_id uuid not null,
  storage_observation_id uuid not null,
  root_schema_version integer not null check (root_schema_version > 0),
  canonical_root_sha256 text not null unique
    check (canonical_root_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  external_write_allowed boolean not null default false
    check (not external_write_allowed),
  unique (id, tenant_id, restaurant_id),
  unique (upload_intent_id, tenant_id, restaurant_id),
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
  foreign key (upload_session_id, restaurant_id)
    references veroxa_private.media_upload_sessions_v1 (id, restaurant_id)
    on delete restrict deferrable initially deferred,
  check (tenant_id = restaurant_id)
);

create table veroxa_private.durable_intake_rights_instructions_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  tenant_id uuid not null,
  restaurant_id uuid not null,
  instruction_key uuid not null default extensions.gen_random_uuid(),
  instruction_version integer not null check (instruction_version > 0),
  supersedes_instruction_id uuid,
  object_binding_id uuid not null,
  storage_observation_id uuid not null,
  correlation_root_id uuid not null,
  authorizing_actor_id uuid not null
    references public.veroxa_user_profiles(user_id) on delete restrict,
  actor_authority_class text not null
    check (pg_catalog.char_length(actor_authority_class) between 1 and 64),
  provenance_class text not null check (
    provenance_class in (
      'restaurant_created', 'restaurant_owned', 'licensed',
      'commissioned', 'other_supported'
    )
  ),
  attestation_version text not null
    check (pg_catalog.char_length(attestation_version) between 1 and 128),
  private_use_scopes jsonb not null check (
    pg_catalog.jsonb_typeof(private_use_scopes) = 'array'
    and pg_catalog.jsonb_array_length(private_use_scopes) between 1 and 8
    and private_use_scopes <@ '["storage","technical_verification","safe_transformation","internal_assessment","package_preparation","internal_team_review"]'::jsonb
  ),
  restrictions jsonb not null default '{}'::jsonb
    check (pg_catalog.jsonb_typeof(restrictions) = 'object'),
  evidence_class text,
  evidence_reference text,
  state text not null check (
    state in ('active', 'restricted', 'revoked', 'expired', 'conflicted')
  ),
  instruction_schema_version integer not null
    check (instruction_schema_version > 0),
  instruction_policy_version text not null
    check (pg_catalog.char_length(instruction_policy_version) between 1 and 128),
  canonical_instruction_sha256 text not null
    check (canonical_instruction_sha256 ~ '^[0-9a-f]{64}$'),
  effective_at timestamptz not null,
  expires_at timestamptz,
  received_at timestamptz not null default pg_catalog.clock_timestamp(),
  transition_reason text not null,
  external_action_allowed boolean not null default false
    check (not external_action_allowed),
  deletion_allowed boolean not null default false check (not deletion_allowed),
  unique (id, tenant_id, restaurant_id),
  unique (instruction_key, instruction_version),
  unique (object_binding_id, instruction_version),
  foreign key (supersedes_instruction_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_rights_instructions_v1 (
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
  foreign key (correlation_root_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_correlation_roots_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  check (tenant_id = restaurant_id),
  check (
    (instruction_version = 1 and supersedes_instruction_id is null)
    or (instruction_version > 1 and supersedes_instruction_id is not null)
  ),
  check (expires_at is null or expires_at > effective_at),
  check (
    evidence_reference is null
    or pg_catalog.char_length(evidence_reference) between 1 and 256
  )
);

create table veroxa_private.durable_intake_association_instructions_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  tenant_id uuid not null,
  restaurant_id uuid not null,
  instruction_key uuid not null default extensions.gen_random_uuid(),
  instruction_version integer not null check (instruction_version > 0),
  supersedes_instruction_id uuid,
  object_binding_id uuid not null,
  storage_observation_id uuid not null,
  rights_instruction_id uuid not null,
  correlation_root_id uuid not null,
  authorizing_actor_id uuid not null
    references public.veroxa_user_profiles(user_id) on delete restrict,
  actor_authority_class text not null
    check (pg_catalog.char_length(actor_authority_class) between 1 and 64),
  association_mode text not null check (
    association_mode in ('unassociated', 'restaurant_supplied_candidate')
  ),
  state text not null check (
    state in (
      'active_unassociated', 'active_candidate', 'needs_clarification',
      'withdrawn', 'invalidated', 'conflicted'
    )
  ),
  target_type text,
  target_id uuid,
  target_version text,
  truth_snapshot_id uuid,
  truth_snapshot_sha256 text check (
    truth_snapshot_sha256 is null
    or truth_snapshot_sha256 ~ '^[0-9a-f]{64}$'
  ),
  protected_context jsonb not null default '{}'::jsonb
    check (pg_catalog.jsonb_typeof(protected_context) = 'object'),
  instruction_schema_version integer not null
    check (instruction_schema_version > 0),
  instruction_policy_version text not null
    check (pg_catalog.char_length(instruction_policy_version) between 1 and 128),
  canonical_instruction_sha256 text not null
    check (canonical_instruction_sha256 ~ '^[0-9a-f]{64}$'),
  effective_at timestamptz not null,
  received_at timestamptz not null default pg_catalog.clock_timestamp(),
  transition_reason text not null,
  external_action_allowed boolean not null default false
    check (not external_action_allowed),
  unique (id, tenant_id, restaurant_id),
  unique (instruction_key, instruction_version),
  unique (object_binding_id, instruction_version),
  foreign key (supersedes_instruction_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_association_instructions_v1 (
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
  foreign key (rights_instruction_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_rights_instructions_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (correlation_root_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_correlation_roots_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  check (tenant_id = restaurant_id),
  check (
    (instruction_version = 1 and supersedes_instruction_id is null)
    or (instruction_version > 1 and supersedes_instruction_id is not null)
  ),
  check (
    (association_mode = 'unassociated'
      and state <> 'active_candidate'
      and target_type is null
      and target_id is null
      and target_version is null
      and truth_snapshot_id is null
      and truth_snapshot_sha256 is null)
    or
    (association_mode = 'restaurant_supplied_candidate'
      and target_type is not null
      and target_id is not null
      and target_version is not null
      and truth_snapshot_id is not null
      and truth_snapshot_sha256 is not null)
  )
);

create table veroxa_private.durable_intakes_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  tenant_id uuid not null,
  restaurant_id uuid not null,
  actor_id uuid not null
    references public.veroxa_user_profiles(user_id) on delete restrict,
  upload_intent_id uuid not null,
  upload_session_id uuid not null,
  object_binding_id uuid not null,
  storage_observation_id uuid not null,
  rights_instruction_id uuid not null,
  association_instruction_id uuid not null,
  correlation_root_id uuid not null,
  registration_operation_id uuid not null,
  registration_request_sha256 text not null
    check (registration_request_sha256 ~ '^[0-9a-f]{64}$'),
  registration_schema_version integer not null
    check (registration_schema_version > 0),
  registration_policy_version text not null
    check (pg_catalog.char_length(registration_policy_version) between 1 and 128),
  accepted_at timestamptz not null,
  canonical_intake_sha256 text not null unique
    check (canonical_intake_sha256 ~ '^[0-9a-f]{64}$'),
  invalidated_at timestamptz,
  invalidation_reason text,
  external_action_allowed boolean not null default false
    check (not external_action_allowed),
  unique (id, tenant_id, restaurant_id),
  unique (tenant_id, restaurant_id, registration_operation_id),
  unique (upload_session_id, tenant_id, restaurant_id),
  unique (object_binding_id, tenant_id, restaurant_id),
  unique (storage_observation_id, tenant_id, restaurant_id),
  foreign key (upload_intent_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_upload_intents_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (upload_session_id, restaurant_id)
    references veroxa_private.media_upload_sessions_v1 (id, restaurant_id)
    on delete restrict deferrable initially deferred,
  foreign key (object_binding_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_object_bindings_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (storage_observation_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_storage_observations_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (rights_instruction_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_rights_instructions_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (association_instruction_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_association_instructions_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (correlation_root_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_correlation_roots_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  check (tenant_id = restaurant_id),
  check (
    (invalidated_at is null and invalidation_reason is null)
    or (invalidated_at is not null and invalidation_reason is not null)
  )
);

create table veroxa_private.durable_intake_processing_jobs_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  tenant_id uuid not null,
  restaurant_id uuid not null,
  intake_id uuid not null,
  object_binding_id uuid not null,
  rights_instruction_id uuid not null,
  association_instruction_id uuid not null,
  correlation_root_id uuid not null,
  workflow_graph_id text not null
    check (pg_catalog.char_length(workflow_graph_id) between 1 and 128),
  workflow_version text not null
    check (pg_catalog.char_length(workflow_version) between 1 and 128),
  root_work_class text not null default 'durable_intake_processing'
    check (root_work_class = 'durable_intake_processing'),
  input_sha256 text not null check (input_sha256 ~ '^[0-9a-f]{64}$'),
  job_idempotency_sha256 text not null
    check (job_idempotency_sha256 ~ '^[0-9a-f]{64}$'),
  state text not null default 'queued' check (
    state in (
      'queued', 'claimed', 'retry_wait', 'succeeded',
      'needs_attention', 'superseded'
    )
  ),
  available_at timestamptz not null,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  max_attempts integer not null check (max_attempts between 1 and 20),
  claim_token uuid,
  fence_version bigint not null default 0 check (fence_version >= 0),
  lease_expires_at timestamptz,
  terminal_at timestamptz,
  terminal_reason text,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  external_action_allowed boolean not null default false
    check (not external_action_allowed),
  provider_execution_allowed boolean not null default false
    check (not provider_execution_allowed),
  unique (id, tenant_id, restaurant_id),
  unique (intake_id, tenant_id, restaurant_id),
  unique (tenant_id, restaurant_id, job_idempotency_sha256),
  foreign key (intake_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intakes_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (object_binding_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_object_bindings_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (rights_instruction_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_rights_instructions_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (association_instruction_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_association_instructions_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (correlation_root_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_correlation_roots_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  check (tenant_id = restaurant_id),
  check (
    (state = 'claimed' and claim_token is not null and lease_expires_at is not null)
    or (state <> 'claimed' and claim_token is null and lease_expires_at is null)
  ),
  check (
    (state in ('succeeded', 'needs_attention', 'superseded')
      and terminal_at is not null and terminal_reason is not null)
    or (state not in ('succeeded', 'needs_attention', 'superseded')
      and terminal_at is null and terminal_reason is null)
  )
);

create table veroxa_private.durable_intake_receipts_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  tenant_id uuid not null,
  restaurant_id uuid not null,
  actor_id uuid not null
    references public.veroxa_user_profiles(user_id) on delete restrict,
  actor_authority_class text not null
    check (pg_catalog.char_length(actor_authority_class) between 1 and 64),
  intake_id uuid not null,
  upload_intent_id uuid not null,
  upload_session_id uuid not null,
  object_binding_id uuid not null,
  storage_observation_id uuid not null,
  rights_instruction_id uuid not null,
  association_instruction_id uuid not null,
  processing_job_id uuid not null,
  correlation_root_id uuid not null,
  semantic_result text not null default 'accepted'
    check (semantic_result = 'accepted'),
  receipt_schema_version integer not null check (receipt_schema_version > 0),
  receipt_policy_version text not null
    check (pg_catalog.char_length(receipt_policy_version) between 1 and 128),
  accepted_at timestamptz not null,
  canonical_receipt_sha256 text not null unique
    check (canonical_receipt_sha256 ~ '^[0-9a-f]{64}$'),
  client_receipt_handle uuid not null unique default extensions.gen_random_uuid(),
  client_intake_handle uuid not null unique default extensions.gen_random_uuid(),
  client_correlation_handle uuid not null unique default extensions.gen_random_uuid(),
  external_action_allowed boolean not null default false
    check (not external_action_allowed),
  unique (id, tenant_id, restaurant_id),
  unique (intake_id, tenant_id, restaurant_id),
  foreign key (intake_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intakes_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (upload_intent_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_upload_intents_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (upload_session_id, restaurant_id)
    references veroxa_private.media_upload_sessions_v1 (id, restaurant_id)
    on delete restrict deferrable initially deferred,
  foreign key (object_binding_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_object_bindings_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (storage_observation_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_storage_observations_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (rights_instruction_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_rights_instructions_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (association_instruction_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_association_instructions_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (processing_job_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_processing_jobs_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (correlation_root_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_correlation_roots_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  check (tenant_id = restaurant_id)
);

create table veroxa_private.durable_intake_audit_events_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  tenant_id uuid not null,
  restaurant_id uuid not null,
  correlation_root_id uuid not null,
  subject_kind text not null
    check (pg_catalog.char_length(subject_kind) between 1 and 64),
  subject_id uuid not null,
  aggregate_kind text not null
    check (pg_catalog.char_length(aggregate_kind) between 1 and 64),
  aggregate_id uuid not null,
  aggregate_sequence bigint not null check (aggregate_sequence > 0),
  event_type text not null
    check (pg_catalog.char_length(event_type) between 1 and 128),
  event_schema_version integer not null check (event_schema_version > 0),
  causation_event_id uuid,
  parent_event_id uuid,
  actor_authority_class text not null
    check (pg_catalog.char_length(actor_authority_class) between 1 and 64),
  before_state text,
  after_state text,
  outcome_class text not null
    check (pg_catalog.char_length(outcome_class) between 1 and 64),
  reason_class text,
  applicable_versions jsonb not null
    check (pg_catalog.jsonb_typeof(applicable_versions) = 'object'),
  safe_evidence jsonb not null default '[]'::jsonb
    check (pg_catalog.jsonb_typeof(safe_evidence) = 'array'),
  semantic_event_key text not null
    check (pg_catalog.char_length(semantic_event_key) between 16 and 256),
  canonical_event_sha256 text not null unique
    check (canonical_event_sha256 ~ '^[0-9a-f]{64}$'),
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default pg_catalog.clock_timestamp(),
  external_action_allowed boolean not null default false
    check (not external_action_allowed),
  unique (id, tenant_id, restaurant_id),
  unique (tenant_id, restaurant_id, aggregate_kind, aggregate_id, aggregate_sequence),
  unique (tenant_id, restaurant_id, semantic_event_key),
  foreign key (correlation_root_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_correlation_roots_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (causation_event_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_audit_events_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  foreign key (parent_event_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_audit_events_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  check (tenant_id = restaurant_id),
  check (causation_event_id is distinct from id),
  check (parent_event_id is distinct from id)
);

create table veroxa_private.durable_intake_processing_attempts_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  tenant_id uuid not null,
  restaurant_id uuid not null,
  processing_job_id uuid not null,
  attempt_number integer not null check (attempt_number > 0),
  fence_version bigint not null check (fence_version > 0),
  claim_token uuid not null,
  worker_authority_class text not null
    check (pg_catalog.char_length(worker_authority_class) between 1 and 64),
  state text not null check (
    state in ('claimed', 'heartbeat', 'retryable_failure', 'ambiguous', 'succeeded', 'closed')
  ),
  reason_class text,
  evidence_sha256 text check (
    evidence_sha256 is null or evidence_sha256 ~ '^[0-9a-f]{64}$'
  ),
  started_at timestamptz not null,
  heartbeat_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  external_action_allowed boolean not null default false
    check (not external_action_allowed),
  provider_execution_allowed boolean not null default false
    check (not provider_execution_allowed),
  unique (id, tenant_id, restaurant_id),
  unique (processing_job_id, attempt_number),
  unique (processing_job_id, fence_version),
  unique (claim_token),
  foreign key (processing_job_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_processing_jobs_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  check (tenant_id = restaurant_id),
  check (closed_at is null or closed_at >= started_at)
);

create table veroxa_private.durable_intake_recovery_claims_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  tenant_id uuid not null,
  restaurant_id uuid not null,
  correlation_root_id uuid,
  claim_kind text not null check (
    claim_kind in (
      'registration_reconciliation', 'reservation_expiry_cleanup',
      'stored_without_registration'
    )
  ),
  subject_id uuid not null,
  semantic_claim_key text not null
    check (pg_catalog.char_length(semantic_claim_key) between 16 and 256),
  evidence_snapshot_sha256 text not null
    check (evidence_snapshot_sha256 ~ '^[0-9a-f]{64}$'),
  state text not null default 'eligible' check (
    state in (
      'eligible', 'claimed', 'retry_wait', 'resolved',
      'needs_attention', 'ineligible'
    )
  ),
  claim_token uuid,
  fence_version bigint not null default 0 check (fence_version >= 0),
  lease_expires_at timestamptz,
  attempt_count integer not null default 0 check (attempt_count between 0 and 5),
  next_attempt_at timestamptz,
  outcome_class text,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  resolved_at timestamptz,
  deletion_allowed boolean not null default false check (not deletion_allowed),
  external_action_allowed boolean not null default false
    check (not external_action_allowed),
  unique (id, tenant_id, restaurant_id),
  unique (tenant_id, restaurant_id, claim_kind, semantic_claim_key),
  foreign key (correlation_root_id, tenant_id, restaurant_id)
    references veroxa_private.durable_intake_correlation_roots_v1 (
      id, tenant_id, restaurant_id
    ) on delete restrict deferrable initially deferred,
  check (tenant_id = restaurant_id),
  check (
    (state = 'claimed' and claim_token is not null and lease_expires_at is not null)
    or (state <> 'claimed' and claim_token is null and lease_expires_at is null)
  ),
  check (
    (state = 'retry_wait' and next_attempt_at is not null)
    or (state <> 'retry_wait' and next_attempt_at is null)
  ),
  check (
    (state in ('resolved', 'needs_attention', 'ineligible')
      and resolved_at is not null and outcome_class is not null)
    or (state not in ('resolved', 'needs_attention', 'ineligible')
      and resolved_at is null)
  )
);

-- Bounded, tenant-first indexes. No index exposes a cross-tenant digest lookup.
create index durable_intake_upload_intents_created_v1
  on veroxa_private.durable_intake_upload_intents_v1 (
    tenant_id, restaurant_id, created_at desc, id
  );
create index durable_intake_object_bindings_created_v1
  on veroxa_private.durable_intake_object_bindings_v1 (
    tenant_id, restaurant_id, created_at desc, id
  );
create index durable_intake_observations_state_v1
  on veroxa_private.durable_intake_storage_observations_v1 (
    tenant_id, restaurant_id, observation_state, observation_deadline_at, id
  );
create unique index durable_intake_rights_current_v1
  on veroxa_private.durable_intake_rights_instructions_v1 (
    tenant_id, restaurant_id, object_binding_id
  ) where state in ('active', 'restricted', 'conflicted');
create unique index durable_intake_association_current_v1
  on veroxa_private.durable_intake_association_instructions_v1 (
    tenant_id, restaurant_id, object_binding_id
  ) where state in (
    'active_unassociated', 'active_candidate', 'needs_clarification', 'conflicted'
  );
create index durable_intake_jobs_due_v1
  on veroxa_private.durable_intake_processing_jobs_v1 (
    tenant_id, restaurant_id, available_at, created_at, id
  ) where state in ('queued', 'retry_wait', 'claimed');
create index durable_intake_events_root_v1
  on veroxa_private.durable_intake_audit_events_v1 (
    tenant_id, restaurant_id, correlation_root_id, recorded_at, id
  );
create index durable_intake_recovery_due_v1
  on veroxa_private.durable_intake_recovery_claims_v1 (
    tenant_id, restaurant_id, claim_kind,
    coalesce(next_attempt_at, created_at), id
  ) where state in ('eligible', 'retry_wait', 'claimed');

-- Fail closed until Task 38 installs reviewed operation-specific policies and
-- grants. Table ownership or service credentials are never browser authority.
alter table veroxa_private.durable_intake_upload_intents_v1
  enable row level security;
alter table veroxa_private.durable_intake_upload_intents_v1
  force row level security;
alter table veroxa_private.durable_intake_object_bindings_v1
  enable row level security;
alter table veroxa_private.durable_intake_object_bindings_v1
  force row level security;
alter table veroxa_private.durable_intake_storage_observations_v1
  enable row level security;
alter table veroxa_private.durable_intake_storage_observations_v1
  force row level security;
alter table veroxa_private.durable_intake_correlation_roots_v1
  enable row level security;
alter table veroxa_private.durable_intake_correlation_roots_v1
  force row level security;
alter table veroxa_private.durable_intake_rights_instructions_v1
  enable row level security;
alter table veroxa_private.durable_intake_rights_instructions_v1
  force row level security;
alter table veroxa_private.durable_intake_association_instructions_v1
  enable row level security;
alter table veroxa_private.durable_intake_association_instructions_v1
  force row level security;
alter table veroxa_private.durable_intakes_v1
  enable row level security;
alter table veroxa_private.durable_intakes_v1
  force row level security;
alter table veroxa_private.durable_intake_processing_jobs_v1
  enable row level security;
alter table veroxa_private.durable_intake_processing_jobs_v1
  force row level security;
alter table veroxa_private.durable_intake_receipts_v1
  enable row level security;
alter table veroxa_private.durable_intake_receipts_v1
  force row level security;
alter table veroxa_private.durable_intake_audit_events_v1
  enable row level security;
alter table veroxa_private.durable_intake_audit_events_v1
  force row level security;
alter table veroxa_private.durable_intake_processing_attempts_v1
  enable row level security;
alter table veroxa_private.durable_intake_processing_attempts_v1
  force row level security;
alter table veroxa_private.durable_intake_recovery_claims_v1
  enable row level security;
alter table veroxa_private.durable_intake_recovery_claims_v1
  force row level security;

revoke all on table
  veroxa_private.durable_intake_upload_intents_v1,
  veroxa_private.durable_intake_object_bindings_v1,
  veroxa_private.durable_intake_storage_observations_v1,
  veroxa_private.durable_intake_correlation_roots_v1,
  veroxa_private.durable_intake_rights_instructions_v1,
  veroxa_private.durable_intake_association_instructions_v1,
  veroxa_private.durable_intakes_v1,
  veroxa_private.durable_intake_processing_jobs_v1,
  veroxa_private.durable_intake_receipts_v1,
  veroxa_private.durable_intake_audit_events_v1,
  veroxa_private.durable_intake_processing_attempts_v1,
  veroxa_private.durable_intake_recovery_claims_v1
from public, anon, authenticated, service_role;

comment on table veroxa_private.durable_intake_upload_intents_v1 is
  'Private tenant-bound upload-intent identity. It grants no external action.';
comment on table veroxa_private.durable_intake_object_bindings_v1 is
  'Private write-once object binding. Coordinates are not byte or tenant authority.';
comment on table veroxa_private.durable_intake_storage_observations_v1 is
  'Private exact-key Storage observation; observed does not imply media verification.';
comment on table veroxa_private.durable_intake_rights_instructions_v1 is
  'Append-only private-use rights lineage; it never authorizes publication or deletion.';
comment on table veroxa_private.durable_intake_association_instructions_v1 is
  'Append-only restaurant instruction; pixels and filenames never establish association.';
comment on table veroxa_private.durable_intake_receipts_v1 is
  'Immutable accepted-intake receipt; Upload Complete is not Ready or external authority.';
comment on table veroxa_private.durable_intake_processing_jobs_v1 is
  'Private durable processing handoff; provider and external execution remain disabled.';
comment on table veroxa_private.durable_intake_audit_events_v1 is
  'Append-only causal evidence. Audit events record authority and never create it.';

reset statement_timeout;
reset lock_timeout;
