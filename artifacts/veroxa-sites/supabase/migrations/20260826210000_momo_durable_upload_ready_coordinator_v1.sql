-- Forward-only durable upload-to-Ready coordinator.
--
-- A real-owner Client supplies one supported, rights-current image and an
-- immutable current-offering instruction. Once exact source verification is
-- committed, this migration creates one private workflow that Sites can
-- process without the browser remaining open. Every mutable stage is leased,
-- retry-bounded, tenant-serialized, and exact-replay safe. No function below
-- connects a provider account, schedules, posts, publishes, replies, writes a
-- website, or authorizes any other external action.

-- -------------------------------------------------------------------------
-- Client upload surface: accept only formats the automatic verifier can
-- decode. Keep the broader v1 implementation private for the reviewed
-- security-definer delegation chain and for immutable historical evidence.
-- -------------------------------------------------------------------------

alter function public.veroxa_begin_media_upload_v1(
  uuid,uuid,text,text,bigint,text,jsonb,jsonb,date,text,text
) rename to veroxa_begin_media_upload_pre_durable_ready_v1;
alter function public.veroxa_begin_media_upload_pre_durable_ready_v1(
  uuid,uuid,text,text,bigint,text,jsonb,jsonb,date,text,text
) set schema veroxa_private;
revoke all on function
  veroxa_private.veroxa_begin_media_upload_pre_durable_ready_v1(
    uuid,uuid,text,text,bigint,text,jsonb,jsonb,date,text,text
  ) from public, anon, authenticated, service_role;

create or replace function public.veroxa_begin_supported_media_upload_v2(
  p_restaurant_id uuid,
  p_client_idempotency_key uuid,
  p_original_sha256 text,
  p_mime_type text,
  p_file_size bigint,
  p_original_file_name text,
  p_owner_attestation jsonb,
  p_usage_scope jsonb default
    '["facebook","instagram","google_business"]'::jsonb,
  p_expires_on date default null,
  p_requested_association text default 'not_for_restaurant',
  p_association_note text default null
)
returns table (
  upload_session_id uuid,
  storage_path text,
  session_status text,
  asset_id uuid,
  rights_id uuid,
  instruction_id uuid,
  ingestion_receipt_id uuid,
  ingestion_correlation_id uuid,
  original_sha256 text,
  external_write_allowed boolean
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_mime_type not in ('image/jpeg','image/png','image/webp')
     or p_requested_association is distinct from
       'represents_current_restaurant_offering'
     or p_expires_on is not null
     or pg_catalog.jsonb_typeof(p_usage_scope) is distinct from 'array'
     or pg_catalog.jsonb_array_length(p_usage_scope) <> 3
     or not p_usage_scope @>
       '["facebook","instagram","google_business"]'::jsonb then
    raise exception using errcode = '22023',
      message = 'automatic_ready_upload_contract_required_v2';
  end if;
  return query
  select delegated.upload_session_id, delegated.storage_path,
    delegated.session_status, delegated.asset_id, delegated.rights_id,
    delegated.instruction_id, delegated.ingestion_receipt_id,
    delegated.ingestion_correlation_id, delegated.original_sha256,
    delegated.external_write_allowed
  from veroxa_private.veroxa_begin_media_upload_pre_durable_ready_v1(
    p_restaurant_id, p_client_idempotency_key, p_original_sha256,
    p_mime_type, p_file_size, p_original_file_name, p_owner_attestation,
    p_usage_scope, p_expires_on, p_requested_association,
    p_association_note
  ) delegated;
end;
$$;

revoke all on function public.veroxa_begin_supported_media_upload_v2(
  uuid,uuid,text,text,bigint,text,jsonb,jsonb,date,text,text
) from public, anon, authenticated, service_role;
grant execute on function public.veroxa_begin_supported_media_upload_v2(
  uuid,uuid,text,text,bigint,text,jsonb,jsonb,date,text,text
) to authenticated;

-- Deprecated, bounded rollout compatibility. Old Clients keep their exact
-- signature but enter the same strict v2 admission and immutable upload
-- session/idempotency chain. This is not the former broad implementation.
create or replace function public.veroxa_begin_media_upload_v1(
  p_restaurant_id uuid,
  p_client_idempotency_key uuid,
  p_original_sha256 text,
  p_mime_type text,
  p_file_size bigint,
  p_original_file_name text,
  p_owner_attestation jsonb,
  p_usage_scope jsonb default
    '["facebook","instagram","google_business"]'::jsonb,
  p_expires_on date default null,
  p_requested_association text default 'not_for_restaurant',
  p_association_note text default null
)
returns table (
  upload_session_id uuid,
  storage_path text,
  session_status text,
  asset_id uuid,
  rights_id uuid,
  instruction_id uuid,
  ingestion_receipt_id uuid,
  ingestion_correlation_id uuid,
  original_sha256 text,
  external_write_allowed boolean
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  select admitted.upload_session_id, admitted.storage_path,
    admitted.session_status, admitted.asset_id, admitted.rights_id,
    admitted.instruction_id, admitted.ingestion_receipt_id,
    admitted.ingestion_correlation_id, admitted.original_sha256,
    admitted.external_write_allowed
  from public.veroxa_begin_supported_media_upload_v2(
    p_restaurant_id, p_client_idempotency_key, p_original_sha256,
    p_mime_type, p_file_size, p_original_file_name, p_owner_attestation,
    p_usage_scope, p_expires_on, p_requested_association,
    p_association_note
  ) admitted;
end;
$$;
revoke all on function public.veroxa_begin_media_upload_v1(
  uuid,uuid,text,text,bigint,text,jsonb,jsonb,date,text,text
) from public, anon, authenticated, service_role;
grant execute on function public.veroxa_begin_media_upload_v1(
  uuid,uuid,text,text,bigint,text,jsonb,jsonb,date,text,text
) to authenticated;

-- Team has no pre-Ready upload or instruction-application work. These grants
-- are reasserted after the historical guarded activation routine.
revoke all on function public.veroxa_register_team_private_media_v1(
  uuid,text,text,bigint,text,text,jsonb,date
) from public, anon, authenticated, service_role;
revoke all on function public.veroxa_apply_momo_media_upload_instruction_v1(
  uuid,uuid
) from public, anon, authenticated, service_role;
revoke all on function public.veroxa_record_media_restaurant_association_v1(
  uuid,uuid,uuid,text,text,text
) from public, anon, authenticated, service_role;

-- Provider calls are synchronous and do not expose a safe result lookup from
-- the durable identifier available before completion. Preserve that ambiguity
-- as its own Team-readable, non-auto-resolvable incident class.
alter table public.veroxa_momo_exception_incidents_v2
  drop constraint veroxa_momo_exception_incidents_v2_stage_check;
alter table public.veroxa_momo_exception_incidents_v2
  add constraint veroxa_momo_exception_incidents_v2_stage_check check (
    stage in (
      'media_intake','rights_reconciliation','automation_reservation',
      'content_processing','content_validation','provider_review'
    )
  );

-- -------------------------------------------------------------------------
-- Private workflow and append-only transition evidence.
-- -------------------------------------------------------------------------

create table veroxa_private.momo_upload_ready_workflows_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  restaurant_id uuid not null
    references public.veroxa_restaurants(id) on delete restrict,
  asset_id uuid not null unique
    references public.veroxa_media_assets(id) on delete restrict,
  processing_asset_id uuid
    references public.veroxa_media_assets(id) on delete restrict,
  rights_id uuid not null unique
    references public.veroxa_media_rights(id) on delete restrict,
  instruction_id uuid not null unique
    references public.veroxa_media_upload_instructions_v1(id)
      on delete restrict,
  intake_id uuid not null unique
    references public.veroxa_private_media_assessment_intakes_v1(id)
      on delete restrict,
  upload_session_id uuid not null unique
    references veroxa_private.media_upload_sessions_v1(id)
      on delete restrict,
  actor_id uuid not null
    references public.veroxa_user_profiles(user_id) on delete restrict,
  source_content_sha256 text not null
    check (source_content_sha256 ~ '^[0-9a-f]{64}$'),
  workflow_idempotency_sha256 text not null unique
    check (workflow_idempotency_sha256 ~ '^[0-9a-f]{64}$'),
  assessment_request_hash text not null
    check (assessment_request_hash ~ '^[0-9a-f]{64}$'),
  assessment_idempotency_hash text not null
    check (assessment_idempotency_hash ~ '^[0-9a-f]{64}$'),
  assessment_id uuid
    references public.veroxa_private_media_assessments_v1(id)
      on delete restrict,
  association_id uuid
    references public.veroxa_media_restaurant_associations_v1(id)
      on delete restrict,
  content_ai_run_id uuid
    references public.veroxa_momo_content_ai_runs(id) on delete restrict,
  content_ai_request_hash text
    check (content_ai_request_hash is null
      or content_ai_request_hash ~ '^[0-9a-f]{64}$'),
  image_candidate_id uuid
    references public.veroxa_momo_media_ai_candidates(id)
      on delete restrict,
  image_request_hash text
    check (image_request_hash is null
      or image_request_hash ~ '^[0-9a-f]{64}$'),
  image_idempotency_hash text
    check (image_idempotency_hash is null
      or image_idempotency_hash ~ '^[0-9a-f]{64}$'),
  ready_package_id uuid
    references public.veroxa_momo_ready_packages_v2(id)
      on delete restrict,
  stage text not null default 'assessment'
    check (stage in ('assessment','association','image','ready')),
  state text not null default 'pending'
    check (state in (
      'pending','leased','retry_wait','completed','dead_letter'
    )),
  stage_attempt_count smallint not null default 0
    check (stage_attempt_count between 0 and 10),
  max_stage_attempts smallint not null default 10
    check (max_stage_attempts = 10),
  total_claim_count integer not null default 0
    check (total_claim_count between 0 and 40),
  next_attempt_at timestamptz,
  lease_token uuid unique,
  lease_expires_at timestamptz,
  last_failure_stage text,
  last_failure_code text check (
    last_failure_code is null
    or last_failure_code ~ '^[a-z0-9_]{3,100}$'
  ),
  last_transition_at timestamptz not null
    default pg_catalog.clock_timestamp(),
  completed_at timestamptz,
  dead_lettered_at timestamptz,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  external_write_allowed boolean not null default false
    check (not external_write_allowed),
  check (
    (state = 'leased' and lease_token is not null
      and lease_expires_at is not null and next_attempt_at is null)
    or (state <> 'leased' and lease_token is null
      and lease_expires_at is null)
  ),
  check (
    (state = 'retry_wait' and next_attempt_at is not null
      and completed_at is null and dead_lettered_at is null)
    or (state in ('pending','leased') and next_attempt_at is null
      and completed_at is null and dead_lettered_at is null)
    or (state = 'completed' and stage = 'ready'
      and ready_package_id is not null and completed_at is not null
      and next_attempt_at is null and dead_lettered_at is null)
    or (state = 'dead_letter' and dead_lettered_at is not null
      and completed_at is null and next_attempt_at is null)
  ),
  constraint momo_upload_ready_terminal_stage_v1
    check ((stage = 'ready') = (state = 'completed')),
  check (
    (stage = 'assessment' and assessment_id is null
      and association_id is null and content_ai_run_id is null
      and processing_asset_id is null and image_candidate_id is null
      and ready_package_id is null)
    or (stage = 'association' and assessment_id is not null
      and association_id is null and content_ai_run_id is null
      and processing_asset_id is null and image_candidate_id is null
      and ready_package_id is null)
    or (stage = 'image' and assessment_id is not null
      and association_id is not null and content_ai_run_id is not null
      and processing_asset_id is not null and ready_package_id is null)
    or (stage = 'ready' and assessment_id is not null
      and association_id is not null and content_ai_run_id is not null
      and processing_asset_id is not null and image_candidate_id is not null
      and ready_package_id is not null)
  )
);

create index momo_upload_ready_workflows_due_v1
  on veroxa_private.momo_upload_ready_workflows_v1 (
    coalesce(next_attempt_at, created_at), created_at, id
  ) where state in ('pending','retry_wait','leased');
create index momo_upload_ready_workflows_restaurant_v1
  on veroxa_private.momo_upload_ready_workflows_v1 (
    restaurant_id, created_at desc, id
  );

alter table veroxa_private.momo_upload_ready_workflows_v1
  enable row level security;
alter table veroxa_private.momo_upload_ready_workflows_v1
  force row level security;
revoke all on table veroxa_private.momo_upload_ready_workflows_v1
  from public, anon, authenticated, service_role;

create table veroxa_private.momo_upload_ready_workflow_events_v1 (
  id uuid primary key default extensions.gen_random_uuid(),
  workflow_id uuid not null references
    veroxa_private.momo_upload_ready_workflows_v1(id) on delete restrict,
  restaurant_id uuid not null
    references public.veroxa_restaurants(id) on delete restrict,
  stage text not null
    check (stage in ('assessment','association','image','ready')),
  event_kind text not null check (event_kind in (
    'enqueued','claimed','stage_completed','retry_scheduled',
    'dead_lettered','completed'
  )),
  attempt_number integer not null check (attempt_number between 0 and 40),
  result_id uuid,
  error_code text check (
    error_code is null or error_code ~ '^[a-z0-9_]{3,100}$'
  ),
  event_payload jsonb not null
    check (pg_catalog.jsonb_typeof(event_payload) = 'object'),
  event_idempotency_sha256 text not null unique
    check (event_idempotency_sha256 ~ '^[0-9a-f]{64}$'),
  occurred_at timestamptz not null default pg_catalog.clock_timestamp(),
  external_write_allowed boolean not null default false
    check (not external_write_allowed)
);

alter table veroxa_private.momo_upload_ready_workflow_events_v1
  enable row level security;
alter table veroxa_private.momo_upload_ready_workflow_events_v1
  force row level security;
revoke all on table veroxa_private.momo_upload_ready_workflow_events_v1
  from public, anon, authenticated, service_role;
create trigger momo_upload_ready_workflow_events_append_only_v1
before update or delete
on veroxa_private.momo_upload_ready_workflow_events_v1
for each row execute function veroxa_private.momo_v2_append_only_guard();

create table veroxa_private.momo_upload_ready_provider_reviews_v1 (
  workflow_id uuid primary key references
    veroxa_private.momo_upload_ready_workflows_v1(id) on delete restrict,
  incident_id uuid not null unique references
    public.veroxa_momo_exception_incidents_v2(id) on delete restrict,
  provider_operation_kind text not null
    check (provider_operation_kind in ('assessment','image')),
  provider_operation_id uuid not null,
  provider_started_at timestamptz not null,
  accounted_microusd bigint not null
    check (accounted_microusd between 1 and 20000000),
  resolution_state text not null default 'provider_review_required'
    check (resolution_state = 'provider_review_required'),
  second_provider_call_allowed boolean not null default false
    check (not second_provider_call_allowed),
  external_write_allowed boolean not null default false
    check (not external_write_allowed),
  recorded_at timestamptz not null default pg_catalog.clock_timestamp(),
  unique (provider_operation_kind, provider_operation_id)
);
alter table veroxa_private.momo_upload_ready_provider_reviews_v1
  enable row level security;
alter table veroxa_private.momo_upload_ready_provider_reviews_v1
  force row level security;
revoke all on table veroxa_private.momo_upload_ready_provider_reviews_v1
  from public, anon, authenticated, service_role;

create or replace function
  veroxa_private.record_momo_upload_ready_event_v1(
    p_workflow_id uuid,
    p_stage text,
    p_event_kind text,
    p_attempt_number integer,
    p_result_id uuid,
    p_error_code text,
    p_payload jsonb,
    p_transition_key text
  )
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  workflow veroxa_private.momo_upload_ready_workflows_v1%rowtype;
  event_hash text;
  event_id uuid;
begin
  select candidate.* into workflow
  from veroxa_private.momo_upload_ready_workflows_v1 candidate
  where candidate.id = p_workflow_id;
  if workflow.id is null
     or p_stage not in ('assessment','association','image','ready')
     or p_event_kind not in (
       'enqueued','claimed','stage_completed','retry_scheduled',
       'dead_lettered','completed'
     )
     or p_attempt_number not between 0 and 40
     or pg_catalog.jsonb_typeof(p_payload) is distinct from 'object'
     or p_transition_key is null
     or pg_catalog.char_length(p_transition_key) not between 1 and 500
     or (p_error_code is not null
       and p_error_code !~ '^[a-z0-9_]{3,100}$') then
    raise exception using errcode = '22023',
      message = 'invalid_momo_upload_ready_event_v1';
  end if;
  event_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      'momo-upload-ready-event-v1:' || workflow.id::text || ':' ||
      p_transition_key, 'UTF8'
    ), 'sha256'
  ), 'hex');
  insert into veroxa_private.momo_upload_ready_workflow_events_v1 (
    workflow_id, restaurant_id, stage, event_kind, attempt_number,
    result_id, error_code, event_payload, event_idempotency_sha256
  ) values (
    workflow.id, workflow.restaurant_id, p_stage, p_event_kind,
    p_attempt_number, p_result_id, p_error_code,
    p_payload || pg_catalog.jsonb_build_object(
      'externalWriteAllowed', false
    ), event_hash
  ) on conflict (event_idempotency_sha256) do nothing
  returning id into event_id;
  if event_id is null then
    select existing.id into strict event_id
    from veroxa_private.momo_upload_ready_workflow_events_v1 existing
    where existing.event_idempotency_sha256 = event_hash
      and existing.workflow_id = workflow.id
      and existing.stage = p_stage
      and existing.event_kind = p_event_kind
      and existing.attempt_number = p_attempt_number
      and existing.result_id is not distinct from p_result_id
      and existing.error_code is not distinct from p_error_code;
  end if;
  return event_id;
end;
$$;
revoke all on function
  veroxa_private.record_momo_upload_ready_event_v1(
    uuid,text,text,integer,uuid,text,jsonb,text
  ) from public, anon, authenticated, service_role;

-- A provider-running row means the paid boundary may already have been
-- crossed. OpenAI's synchronous assessment/image APIs do not provide a safe
-- lookup key before completion, so this function never calls the provider.
-- It conservatively settles the exact bound child and returns the only
-- permitted review code. The caller and the incident projection share the
-- same transaction, so any incomplete evidence rolls everything back.
create or replace function
  veroxa_private.settle_momo_upload_ready_provider_ambiguity_v1(
    p_workflow_id uuid,
    p_lease_token uuid,
    p_require_expired_lease boolean
  )
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  workflow veroxa_private.momo_upload_ready_workflows_v1%rowtype;
  assessment public.veroxa_private_media_assessments_v1%rowtype;
  assessment_link
    public.veroxa_private_media_assessment_asset_links_v1%rowtype;
  candidate public.veroxa_momo_media_ai_candidates%rowtype;
  failure_code text;
begin
  if p_workflow_id is null or p_lease_token is null
     or p_require_expired_lease is null then
    raise exception using errcode = '22023',
      message = 'momo_provider_ambiguity_input_invalid_v1';
  end if;
  select target.* into workflow
  from veroxa_private.momo_upload_ready_workflows_v1 target
  where target.id = p_workflow_id
  for update;
  if workflow.id is null or workflow.state <> 'leased'
     or workflow.lease_token is distinct from p_lease_token
     or (
       p_require_expired_lease
       and workflow.lease_expires_at > pg_catalog.clock_timestamp()
     )
     or (
       not p_require_expired_lease
       and workflow.lease_expires_at <= pg_catalog.clock_timestamp()
     ) then
    raise exception using errcode = '40001',
      message = 'momo_provider_ambiguity_lease_invalid_v1';
  end if;

  if workflow.stage = 'assessment' then
    select child.* into assessment
    from public.veroxa_private_media_assessments_v1 child
    join public.veroxa_private_media_assessment_asset_links_v1 link
      on link.assessment_id = child.id
     and link.restaurant_id = child.restaurant_id
     and link.asset_id = workflow.asset_id
     and link.intake_id = workflow.intake_id
     and link.source_content_sha256 = workflow.source_content_sha256
    where child.restaurant_id = workflow.restaurant_id
      and child.request_hash = workflow.assessment_request_hash
      and child.idempotency_hash = workflow.assessment_idempotency_hash
    for update of child;
    if assessment.id is null or assessment.status <> 'provider_running' then
      return null;
    end if;
    if not assessment.provider_called
       or assessment.provider_started_at is null
       or (
         not p_require_expired_lease
         and assessment.provider_started_at >= workflow.last_transition_at
       ) then
      raise exception using errcode = '23514',
        message = 'momo_assessment_provider_ambiguity_not_reclaimable_v1';
    end if;
    failure_code :=
      'upload_ready_assessment_provider_result_unreconciled';
    update public.veroxa_private_media_assessments_v1 target
    set status = 'failed',
        provider_response_id = null,
        provider_usage = null,
        accounted_microusd = target.reserved_microusd,
        accounting_basis = 'conservative_reservation',
        provider_error_code = failure_code,
        completed_at = pg_catalog.clock_timestamp(),
        updated_at = pg_catalog.clock_timestamp()
    where target.id = assessment.id
      and target.status = 'provider_running';
    select link.* into strict assessment_link
    from public.veroxa_private_media_assessment_asset_links_v1 link
    where link.assessment_id = assessment.id
      and link.restaurant_id = workflow.restaurant_id
      and link.asset_id = workflow.asset_id
      and link.intake_id = workflow.intake_id
      and link.source_content_sha256 = workflow.source_content_sha256;
    insert into public.veroxa_private_media_assessment_events_v1 (
      restaurant_id, assessment_id, asset_id, event_kind,
      event_payload, actor_id
    ) values (
      workflow.restaurant_id, assessment.id, workflow.asset_id, 'failed',
      pg_catalog.jsonb_build_object(
        'errorCode', failure_code,
        'providerCalled', true,
        'accountingBasis', 'conservative_reservation',
        'accountedMicrousd', assessment.reserved_microusd,
        'secondProviderCallAllowed', false,
        'externalWriteAllowed', false
      ),
      workflow.actor_id
    );
    return failure_code;
  end if;

  if workflow.stage = 'image' then
    select child.* into candidate
    from public.veroxa_momo_media_ai_candidates child
    where child.id = workflow.image_candidate_id
      and child.restaurant_id = workflow.restaurant_id
      and child.content_ai_run_id = workflow.content_ai_run_id
      and child.workflow_reference_id = workflow.association_id
      and child.source_asset_id = workflow.processing_asset_id
      and child.source_content_sha256 = workflow.source_content_sha256
      and child.request_hash = workflow.image_request_hash
      and child.idempotency_hash = workflow.image_idempotency_hash
      and child.requested_by = workflow.actor_id
      and child.workflow_mode = 'veroxa_ready_v4'
    for update;
    if candidate.id is null or candidate.status <> 'provider_running' then
      return null;
    end if;
    if not candidate.provider_called
       or candidate.provider_started_at is null
       or (
         not p_require_expired_lease
         and candidate.provider_started_at >= workflow.last_transition_at
       ) then
      raise exception using errcode = '23514',
        message = 'momo_image_provider_ambiguity_not_reclaimable_v1';
    end if;
    failure_code := 'upload_ready_image_provider_result_unreconciled';
    update public.veroxa_momo_media_ai_candidates target
    set status = 'failed',
        accounted_microusd = target.reserved_microusd,
        accounting_basis = 'conservative_reservation',
        provider_usage = null,
        provider_error_code = failure_code,
        updated_at = pg_catalog.clock_timestamp()
    where target.id = candidate.id
      and target.status = 'provider_running';
    return failure_code;
  end if;
  return null;
end;
$$;
revoke all on function
  veroxa_private.settle_momo_upload_ready_provider_ambiguity_v1(
    uuid,uuid,boolean
  ) from public, anon, authenticated, service_role;

create or replace function
  veroxa_private.record_momo_upload_ready_provider_review_v1(
    p_workflow_id uuid
  )
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  workflow veroxa_private.momo_upload_ready_workflows_v1%rowtype;
  assessment public.veroxa_private_media_assessments_v1%rowtype;
  candidate public.veroxa_momo_media_ai_candidates%rowtype;
  run public.veroxa_momo_content_ai_runs%rowtype;
  canonical_asset_id uuid;
  source_asset_id uuid;
  run_id uuid;
  operation_id uuid;
  provider_started_at timestamptz;
  accounted_microusd bigint;
  review_blockers jsonb;
  review_warnings jsonb := '[]'::jsonb;
  snapshot jsonb;
  canonical text;
  evidence_hash text;
  blocker_hash text;
  event_hash text;
  incident public.veroxa_momo_exception_incidents_v2%rowtype;
  existing_event public.veroxa_momo_exception_events_v2%rowtype;
  event_kind text;
begin
  select target.* into workflow
  from veroxa_private.momo_upload_ready_workflows_v1 target
  where target.id = p_workflow_id
  for update;
  if workflow.id is null or workflow.state <> 'dead_letter'
     or workflow.last_failure_code not in (
       'upload_ready_assessment_provider_result_unreconciled',
       'upload_ready_image_provider_result_unreconciled'
     ) then
    raise exception using errcode = '23514',
      message = 'momo_provider_review_workflow_invalid_v1';
  end if;

  if workflow.last_failure_code =
      'upload_ready_assessment_provider_result_unreconciled' then
    select child.* into assessment
    from public.veroxa_private_media_assessments_v1 child
    join public.veroxa_private_media_assessment_asset_links_v1 link
      on link.assessment_id = child.id
     and link.restaurant_id = child.restaurant_id
     and link.asset_id = workflow.asset_id
     and link.intake_id = workflow.intake_id
     and link.source_content_sha256 = workflow.source_content_sha256
    where child.restaurant_id = workflow.restaurant_id
      and child.request_hash = workflow.assessment_request_hash
      and child.idempotency_hash = workflow.assessment_idempotency_hash;
    if assessment.id is null or assessment.status <> 'failed'
       or not assessment.provider_called
       or assessment.provider_error_code is distinct from
         workflow.last_failure_code
       or assessment.accounting_basis <> 'conservative_reservation'
       or assessment.accounted_microusd <> assessment.reserved_microusd
       or assessment.provider_started_at is null then
      raise exception using errcode = '23514',
        message = 'momo_assessment_provider_review_evidence_invalid_v1';
    end if;
    canonical_asset_id := workflow.asset_id;
    source_asset_id := workflow.asset_id;
    operation_id := assessment.id;
    provider_started_at := assessment.provider_started_at;
    accounted_microusd := assessment.accounted_microusd;
  else
    select child.* into candidate
    from public.veroxa_momo_media_ai_candidates child
    where child.id = workflow.image_candidate_id
      and child.restaurant_id = workflow.restaurant_id
      and child.content_ai_run_id = workflow.content_ai_run_id
      and child.status = 'failed';
    select child_run.* into run
    from public.veroxa_momo_content_ai_runs child_run
    where child_run.id = workflow.content_ai_run_id
      and child_run.restaurant_id = workflow.restaurant_id
      and child_run.source_asset_id = workflow.processing_asset_id;
    select identity.canonical_asset_id into canonical_asset_id
    from public.veroxa_momo_media_canonical_identities_v2 identity
    join public.veroxa_momo_media_asset_identity_links_v2 link
      on link.identity_id = identity.id
     and link.restaurant_id = identity.restaurant_id
     and link.asset_id = run.source_asset_id
    where identity.id = run.automation_identity_id
      and identity.restaurant_id = workflow.restaurant_id;
    if candidate.id is null or run.id is null or canonical_asset_id is null
       or not candidate.provider_called
       or candidate.provider_error_code is distinct from
         workflow.last_failure_code
       or candidate.accounting_basis <> 'conservative_reservation'
       or candidate.accounted_microusd <> candidate.reserved_microusd
       or candidate.provider_started_at is null then
      raise exception using errcode = '23514',
        message = 'momo_image_provider_review_evidence_invalid_v1';
    end if;
    source_asset_id := run.source_asset_id;
    run_id := run.id;
    operation_id := candidate.id;
    provider_started_at := candidate.provider_started_at;
    accounted_microusd := candidate.accounted_microusd;
  end if;

  review_blockers :=
    pg_catalog.jsonb_build_array(workflow.last_failure_code);
  snapshot := pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'workflowId', workflow.id,
    'workflowStage', workflow.stage,
    'workflowState', workflow.state,
    'sourceAssetId', source_asset_id,
    'canonicalAssetId', canonical_asset_id,
    'contentAiRunId', run_id,
    'providerOperationId', operation_id,
    'providerStartedAt', provider_started_at,
    'providerCalled', true,
    'providerResponseRecorded', false,
    'accountingBasis', 'conservative_reservation',
    'accountedMicrousd', accounted_microusd,
    'secondProviderCallAllowed', false,
    'externalWriteAllowed', false
  );
  canonical := veroxa_private.momo_canonical_json_v1(
    pg_catalog.jsonb_build_object(
      'stage', 'provider_review',
      'policyVersion',
        'momo-upload-ready-provider-review-2026-08-26-v1',
      'blockers', review_blockers,
      'warnings', review_warnings,
      'evidenceSnapshot', snapshot
    )
  );
  evidence_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(canonical, 'UTF8'), 'sha256'
  ), 'hex');
  blocker_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      veroxa_private.momo_canonical_json_v1(review_blockers), 'UTF8'
    ), 'sha256'
  ), 'hex');
  event_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      'momo-upload-ready-provider-review-v1:' || workflow.id::text || ':' ||
        operation_id::text || ':' || evidence_hash,
      'UTF8'
    ), 'sha256'
  ), 'hex');

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'momo-provider-review-v1:' || workflow.restaurant_id::text || ':' ||
      canonical_asset_id::text,
    0
  ));
  select event.* into existing_event
  from public.veroxa_momo_exception_events_v2 event
  where event.restaurant_id = workflow.restaurant_id
    and event.event_idempotency_sha256 = event_hash;
  if existing_event.id is not null then
    return existing_event.incident_id;
  end if;
  select target.* into incident
  from public.veroxa_momo_exception_incidents_v2 target
  where target.restaurant_id = workflow.restaurant_id
    and target.canonical_asset_id = canonical_asset_id
    and target.stage = 'provider_review'
    and target.policy_version =
      'momo-upload-ready-provider-review-2026-08-26-v1'
    and target.status = 'open'
  for update;
  if incident.id is null then
    event_kind := 'opened';
    insert into public.veroxa_momo_exception_incidents_v2 (
      restaurant_id, canonical_asset_id, stage, policy_version,
      blocker_set_sha256, blockers, warnings, evidence_sha256
    ) values (
      workflow.restaurant_id, canonical_asset_id, 'provider_review',
      'momo-upload-ready-provider-review-2026-08-26-v1',
      blocker_hash, review_blockers, review_warnings, evidence_hash
    ) returning * into incident;
  else
    event_kind := 'repeated';
    update public.veroxa_momo_exception_incidents_v2 target
    set blocker_set_sha256 = blocker_hash,
        blockers = review_blockers,
        warnings = review_warnings,
        evidence_sha256 = evidence_hash,
        occurrence_count = target.occurrence_count + 1,
        last_seen_at = pg_catalog.clock_timestamp()
    where target.id = incident.id
    returning target.* into incident;
  end if;
  insert into public.veroxa_momo_exception_events_v2 (
    incident_id, restaurant_id, canonical_asset_id, source_asset_id,
    content_ai_run_id, stage, event_kind, policy_version, blockers,
    warnings, evidence_snapshot, evidence_canonical, evidence_sha256,
    event_idempotency_sha256
  ) values (
    incident.id, workflow.restaurant_id, canonical_asset_id,
    source_asset_id, run_id, 'provider_review', event_kind,
    'momo-upload-ready-provider-review-2026-08-26-v1', review_blockers,
    review_warnings, snapshot, canonical, evidence_hash, event_hash
  );
  insert into veroxa_private.momo_upload_ready_provider_reviews_v1 (
    workflow_id, incident_id, provider_operation_kind,
    provider_operation_id, provider_started_at, accounted_microusd
  ) values (
    workflow.id, incident.id, workflow.stage, operation_id,
    provider_started_at, accounted_microusd
  ) on conflict (workflow_id) do nothing;
  if not exists (
    select 1
    from veroxa_private.momo_upload_ready_provider_reviews_v1 review
    where review.workflow_id = workflow.id
      and review.incident_id = incident.id
      and review.provider_operation_kind = workflow.stage
      and review.provider_operation_id = operation_id
      and review.provider_started_at = provider_started_at
      and review.accounted_microusd = accounted_microusd
      and review.resolution_state = 'provider_review_required'
      and not review.second_provider_call_allowed
      and not review.external_write_allowed
  ) then
    raise exception using errcode = '23505',
      message = 'momo_provider_review_replay_conflict_v1';
  end if;
  return incident.id;
end;
$$;
revoke all on function
  veroxa_private.record_momo_upload_ready_provider_review_v1(uuid)
  from public, anon, authenticated, service_role;

create or replace function
  veroxa_private.project_momo_upload_ready_provider_review_v1()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if new.event_kind = 'dead_lettered'
     and new.error_code in (
       'upload_ready_assessment_provider_result_unreconciled',
       'upload_ready_image_provider_result_unreconciled'
     ) then
    perform veroxa_private.record_momo_upload_ready_provider_review_v1(
      new.workflow_id
    );
  end if;
  return new;
end;
$$;
revoke all on function
  veroxa_private.project_momo_upload_ready_provider_review_v1()
  from public, anon, authenticated, service_role;
create trigger momo_upload_ready_provider_review_projection_v1
after insert on veroxa_private.momo_upload_ready_workflow_events_v1
for each row execute function
  veroxa_private.project_momo_upload_ready_provider_review_v1();

create or replace function
  veroxa_private.enqueue_momo_upload_ready_workflow_v1(
    p_intake_id uuid
  )
returns veroxa_private.momo_upload_ready_workflows_v1
language plpgsql
security definer
set search_path = ''
as $$
declare
  intake public.veroxa_private_media_assessment_intakes_v1%rowtype;
  asset public.veroxa_media_assets%rowtype;
  rights public.veroxa_media_rights%rowtype;
  instruction public.veroxa_media_upload_instructions_v1%rowtype;
  upload_session veroxa_private.media_upload_sessions_v1%rowtype;
  strict_verification
    public.veroxa_momo_media_intake_verifications%rowtype;
  workflow veroxa_private.momo_upload_ready_workflows_v1%rowtype;
  workflow_snapshot jsonb;
  workflow_hash text;
  assessment_request_hash text;
  assessment_idempotency_hash text;
begin
  select candidate.* into intake
  from public.veroxa_private_media_assessment_intakes_v1 candidate
  where candidate.id = p_intake_id
    and candidate.status = 'verified'
    and candidate.platform_ready;
  if not found then
    return workflow;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'momo-upload-ready-tenant-v1:' || intake.restaurant_id::text, 0
  ));

  select candidate.* into asset
  from public.veroxa_media_assets candidate
  where candidate.id = intake.asset_id
    and candidate.restaurant_id = intake.restaurant_id
  for share;
  select candidate.* into instruction
  from public.veroxa_media_upload_instructions_v1 candidate
  where candidate.asset_id = intake.asset_id
    and candidate.restaurant_id = intake.restaurant_id
  for share;
  if asset.id is null or instruction.id is null then
    return workflow;
  end if;
  select candidate.* into rights
  from public.veroxa_media_rights candidate
  where candidate.id = instruction.rights_id
    and candidate.asset_id = intake.asset_id
    and candidate.restaurant_id = intake.restaurant_id
  for share;
  select candidate.* into upload_session
  from veroxa_private.media_upload_sessions_v1 candidate
  where candidate.asset_id = intake.asset_id
    and candidate.restaurant_id = intake.restaurant_id
    and candidate.rights_id = instruction.rights_id
    and candidate.instruction_id = instruction.id
    and candidate.state = 'registered'
  for share;
  select candidate.* into strict_verification
  from public.veroxa_momo_media_intake_verifications candidate
  where candidate.id = intake.id
    and candidate.restaurant_id = intake.restaurant_id
    and candidate.asset_id = intake.asset_id
    and candidate.status = 'verified'
  for share;

  -- Non-current-offering, proxy, Team-private, unsupported, expired, or
  -- historical non-session media remains valid private evidence but does not
  -- enter automatic Ready preparation.
  if rights.id is null or upload_session.id is null
     or strict_verification.id is null
     or strict_verification.storage_path is distinct from intake.storage_path
     or strict_verification.storage_object_id is distinct from
       intake.storage_object_id
     or strict_verification.storage_object_version is distinct from
       intake.storage_object_version
     or strict_verification.detected_mime_type is distinct from
       intake.detected_mime_type
     or strict_verification.file_size is distinct from intake.file_size
     or strict_verification.width is distinct from intake.width
     or strict_verification.height is distinct from intake.height
     or strict_verification.content_sha256 is distinct from
       intake.content_sha256
     or instruction.requested_association is distinct from
       'represents_current_restaurant_offering'
     or instruction.evidence_class is distinct from 'real_owner'
     or instruction.submitted_by is distinct from intake.initiated_by
     or instruction.submitted_by is distinct from asset.uploaded_by
     or instruction.submitted_by is distinct from
       upload_session.created_by_actor_id
     or upload_session.registered_by_actor_id is distinct from
       instruction.submitted_by
     or upload_session.original_sha256 is distinct from
       intake.content_sha256
     or upload_session.observed_sha256 is distinct from
       intake.content_sha256
     or upload_session.storage_path is distinct from intake.storage_path
     or upload_session.storage_object_id is distinct from
       intake.storage_object_id
     or upload_session.storage_object_version is distinct from
       intake.storage_object_version
     or upload_session.requested_association is distinct from
       instruction.requested_association
     or upload_session.usage_scope is distinct from rights.usage_scope
     or pg_catalog.jsonb_array_length(upload_session.usage_scope) <> 3
     or not upload_session.usage_scope @>
       '["facebook","instagram","google_business"]'::jsonb
     or upload_session.expires_on is not null
     or asset.storage_path is distinct from intake.storage_path
     or asset.mime_type is distinct from intake.detected_mime_type
     or asset.file_size is distinct from intake.file_size
     or (asset.content_sha256 is not null and
       asset.content_sha256 is distinct from intake.content_sha256)
     or intake.detected_mime_type not in (
       'image/jpeg','image/png','image/webp'
     )
     or intake.file_size not between 1 and 20971520
     or rights.rights_status is distinct from 'confirmed'
     or rights.evidence_class is distinct from 'real_owner'
     or rights.confirmed_by is distinct from instruction.submitted_by
     or rights.attestation_version is distinct from 'momo-media-rights-v1'
     or rights.attestation_sha256 !~ '^[0-9a-f]{64}$'
     or rights.team_private_assessment_only
     or not rights.usage_scope @>
       '["facebook","instagram","google_business"]'::jsonb
     or pg_catalog.jsonb_array_length(rights.usage_scope) <> 3
     or rights.expires_at is not null
     or (rights.valid_from is not null
       and rights.valid_from > pg_catalog.now())
     or not veroxa_private.actor_has_supported_operational_membership_v1(
       intake.restaurant_id, instruction.submitted_by,
       'client'::public.veroxa_role_v1
     )
     or veroxa_private.momo_evidence_class_for_user_v1(
       intake.restaurant_id, instruction.submitted_by
     ) is distinct from 'real_owner' then
    return workflow;
  end if;

  workflow_snapshot := pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'restaurantId', intake.restaurant_id,
    'assetId', intake.asset_id,
    'rightsId', rights.id,
    'instructionId', instruction.id,
    'intakeId', intake.id,
    'uploadSessionId', upload_session.id,
    'actorId', instruction.submitted_by,
    'sourceContentSha256', intake.content_sha256,
    'requestedAssociation', instruction.requested_association,
    'rightsAttestationSha256', rights.attestation_sha256,
    'externalWriteAllowed', false
  );
  workflow_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      veroxa_private.momo_canonical_json_v1(workflow_snapshot), 'UTF8'
    ), 'sha256'
  ), 'hex');
  assessment_request_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(veroxa_private.momo_canonical_json_v1(
      pg_catalog.jsonb_build_object(
        'assetId', intake.asset_id,
        'model', 'gpt-5.6-sol',
        'promptVersion',
          'veroxa-private-media-assessment-2026-08-08-v2',
        'schemaVersion', 'veroxa-private-media-assessment-v1'
      )
    ), 'UTF8'), 'sha256'
  ), 'hex');
  assessment_idempotency_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      intake.restaurant_id::text || ':' ||
        'momo-upload-ready-assessment-v1:' || intake.id::text,
      'UTF8'
    ), 'sha256'
  ), 'hex');

  insert into veroxa_private.momo_upload_ready_workflows_v1 (
    restaurant_id, asset_id, rights_id, instruction_id, intake_id,
    upload_session_id,
    actor_id, source_content_sha256, workflow_idempotency_sha256,
    assessment_request_hash, assessment_idempotency_hash
  ) values (
    intake.restaurant_id, intake.asset_id, rights.id, instruction.id,
    intake.id, upload_session.id, instruction.submitted_by,
    intake.content_sha256,
    workflow_hash, assessment_request_hash, assessment_idempotency_hash
  ) on conflict (asset_id) do nothing;

  select candidate.* into strict workflow
  from veroxa_private.momo_upload_ready_workflows_v1 candidate
  where candidate.asset_id = intake.asset_id;
  if workflow.restaurant_id is distinct from intake.restaurant_id
     or workflow.rights_id is distinct from rights.id
     or workflow.instruction_id is distinct from instruction.id
     or workflow.intake_id is distinct from intake.id
     or workflow.upload_session_id is distinct from upload_session.id
     or workflow.actor_id is distinct from instruction.submitted_by
     or workflow.source_content_sha256 is distinct from intake.content_sha256
     or workflow.workflow_idempotency_sha256 is distinct from workflow_hash
     or workflow.assessment_request_hash is distinct from
       assessment_request_hash
     or workflow.assessment_idempotency_hash is distinct from
       assessment_idempotency_hash then
    raise exception using errcode = '23505',
      message = 'momo_upload_ready_workflow_replay_conflict_v1';
  end if;

  perform veroxa_private.record_momo_upload_ready_event_v1(
    workflow.id, 'assessment', 'enqueued', 0, intake.id, null,
    pg_catalog.jsonb_build_object(
      'assetId', workflow.asset_id,
      'rightsId', workflow.rights_id,
      'instructionId', workflow.instruction_id,
      'intakeId', workflow.intake_id,
      'uploadSessionId', workflow.upload_session_id,
      'sourceContentSha256', workflow.source_content_sha256
    ),
    'enqueued:' || workflow.workflow_idempotency_sha256
  );
  return workflow;
end;
$$;
revoke all on function
  veroxa_private.enqueue_momo_upload_ready_workflow_v1(uuid)
  from public, anon, authenticated, service_role;

create or replace function
  veroxa_private.enqueue_verified_momo_upload_ready_workflow_v1()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'verified' and new.platform_ready
     and (
       tg_op = 'INSERT'
       or old.status is distinct from new.status
       or old.platform_ready is distinct from new.platform_ready
     ) then
    perform veroxa_private.enqueue_momo_upload_ready_workflow_v1(new.id);
  end if;
  return new;
end;
$$;
revoke all on function
  veroxa_private.enqueue_verified_momo_upload_ready_workflow_v1()
  from public, anon, authenticated, service_role;

drop trigger if exists veroxa_enqueue_verified_momo_upload_ready_v1
  on public.veroxa_private_media_assessment_intakes_v1;
create trigger veroxa_enqueue_verified_momo_upload_ready_v1
after insert or update of status, platform_ready
on public.veroxa_private_media_assessment_intakes_v1
for each row execute function
  veroxa_private.enqueue_verified_momo_upload_ready_workflow_v1();

create or replace function
  veroxa_private.enqueue_strict_momo_upload_ready_workflow_v1()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'verified' and (
       tg_op = 'INSERT' or old.status is distinct from new.status
     ) then
    perform veroxa_private.enqueue_momo_upload_ready_workflow_v1(new.id);
  end if;
  return new;
end;
$$;
revoke all on function
  veroxa_private.enqueue_strict_momo_upload_ready_workflow_v1()
  from public, anon, authenticated, service_role;

drop trigger if exists veroxa_enqueue_strict_momo_upload_ready_v1
  on public.veroxa_momo_media_intake_verifications;
create trigger veroxa_enqueue_strict_momo_upload_ready_v1
after insert or update of status
on public.veroxa_momo_media_intake_verifications
for each row execute function
  veroxa_private.enqueue_strict_momo_upload_ready_workflow_v1();

-- The ingestion lifecycle uses this bridge so verification and durable queue
-- admission are one transaction. The trigger above remains as recovery for
-- direct historical finalizer callers and an exact replay is harmless.
alter function public.veroxa_finalize_private_media_assessment_intake_v1(
  uuid,uuid,uuid,text,text,bigint,integer,integer,text,
  jsonb,text,text,text,uuid
) rename to veroxa_finalize_private_media_assessment_intake_pre_durable_ready_v1;
alter function
  public.veroxa_finalize_private_media_assessment_intake_pre_durable_ready_v1(
    uuid,uuid,uuid,text,text,bigint,integer,integer,text,
    jsonb,text,text,text,uuid
  ) set schema veroxa_private;
revoke all on function
  veroxa_private.veroxa_finalize_private_media_assessment_intake_pre_durable_ready_v1(
    uuid,uuid,uuid,text,text,bigint,integer,integer,text,
    jsonb,text,text,text,uuid
  ) from public, anon, authenticated, service_role;

create or replace function
  public.veroxa_finalize_supported_media_and_enqueue_v2(
    p_restaurant_id uuid,
    p_asset_id uuid,
    p_storage_object_id uuid,
    p_storage_object_version text,
    p_detected_mime text,
    p_file_size bigint,
    p_width integer,
    p_height integer,
    p_content_sha256 text,
    p_verification_snapshot jsonb,
    p_verification_canonical text,
    p_verification_sha256 text,
    p_idempotency_hash text,
    p_actor_id uuid
  )
returns table (
  intake_id uuid,
  asset_id uuid,
  platform_ready boolean,
  workflow_id uuid,
  workflow_state text,
  workflow_stage text,
  external_write_allowed boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  finalized record;
  workflow veroxa_private.momo_upload_ready_workflows_v1%rowtype;
begin
  if p_detected_mime not in ('image/jpeg','image/png','image/webp') then
    raise exception using errcode = '22023',
      message = 'supported_media_finalize_format_required_v2';
  end if;
  select * into strict finalized
  from veroxa_private.veroxa_finalize_private_media_assessment_intake_pre_durable_ready_v1(
    p_restaurant_id, p_asset_id, p_storage_object_id,
    p_storage_object_version, p_detected_mime, p_file_size,
    p_width, p_height, p_content_sha256, p_verification_snapshot,
    p_verification_canonical, p_verification_sha256,
    p_idempotency_hash, p_actor_id
  );
  if finalized.asset_id is distinct from p_asset_id
     or finalized.intake_id is null
     or finalized.platform_ready is distinct from true
     or finalized.external_write_allowed is distinct from false then
    raise exception using errcode = '23514',
      message = 'supported_media_finalize_result_invalid_v2';
  end if;
  workflow := veroxa_private.enqueue_momo_upload_ready_workflow_v1(
    finalized.intake_id
  );
  if workflow.id is null
     or workflow.restaurant_id is distinct from p_restaurant_id
     or workflow.asset_id is distinct from p_asset_id
     or workflow.intake_id is distinct from finalized.intake_id
     or workflow.state not in (
       'pending','leased','retry_wait','completed','dead_letter'
     )
     or workflow.external_write_allowed then
    raise exception using errcode = '23514',
      message = 'supported_media_upload_workflow_not_enqueued_v2';
  end if;
  -- The workflow identity is stable while state/stage are authoritative at
  -- this exact replay. Callers must surface dead_letter as needs-attention;
  -- they must never misreport it as newly queued or create replacement spend.
  return query select finalized.intake_id::uuid,
    finalized.asset_id::uuid, finalized.platform_ready::boolean,
    workflow.id, workflow.state, workflow.stage, false;
end;
$$;
revoke all on function
  public.veroxa_finalize_supported_media_and_enqueue_v2(
    uuid,uuid,uuid,text,text,bigint,integer,integer,text,
    jsonb,text,text,text,uuid
  ) from public, anon, authenticated, service_role;
grant execute on function
  public.veroxa_finalize_supported_media_and_enqueue_v2(
    uuid,uuid,uuid,text,text,bigint,integer,integer,text,
    jsonb,text,text,text,uuid
  ) to service_role;

-- Deprecated, bounded rollout compatibility. The legacy four-column result
-- is preserved, but success is possible only after the same atomic v2
-- finalization and durable workflow enqueue has succeeded.
create or replace function
  public.veroxa_finalize_private_media_assessment_intake_v1(
    p_restaurant_id uuid,
    p_asset_id uuid,
    p_storage_object_id uuid,
    p_storage_object_version text,
    p_detected_mime text,
    p_file_size bigint,
    p_width integer,
    p_height integer,
    p_content_sha256 text,
    p_verification_snapshot jsonb,
    p_verification_canonical text,
    p_verification_sha256 text,
    p_idempotency_hash text,
    p_actor_id uuid
  )
returns table (
  intake_id uuid,
  asset_id uuid,
  platform_ready boolean,
  external_write_allowed boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  finalized record;
begin
  select * into strict finalized
  from public.veroxa_finalize_supported_media_and_enqueue_v2(
    p_restaurant_id, p_asset_id, p_storage_object_id,
    p_storage_object_version, p_detected_mime, p_file_size,
    p_width, p_height, p_content_sha256, p_verification_snapshot,
    p_verification_canonical, p_verification_sha256,
    p_idempotency_hash, p_actor_id
  );
  -- The deprecated four-column shape cannot truthfully expose a terminal
  -- coordinator state. Fail closed instead of letting an old lifecycle
  -- caller report a dead-lettered replay as successfully queued.
  if finalized.workflow_state = 'dead_letter' then
    raise exception using errcode = '55000',
      message = 'supported_media_upload_workflow_needs_attention_v2';
  end if;
  return query
  select finalized.intake_id, finalized.asset_id,
    finalized.platform_ready, finalized.external_write_allowed;
end;
$$;
revoke all on function
  public.veroxa_finalize_private_media_assessment_intake_v1(
    uuid,uuid,uuid,text,text,bigint,integer,integer,text,
    jsonb,text,text,text,uuid
  ) from public, anon, authenticated, service_role;
grant execute on function
  public.veroxa_finalize_private_media_assessment_intake_v1(
    uuid,uuid,uuid,text,text,bigint,integer,integer,text,
    jsonb,text,text,text,uuid
  ) to service_role;

-- -------------------------------------------------------------------------
-- Signed wake replay defense and one-workflow lease claim.
-- -------------------------------------------------------------------------

create table veroxa_private.momo_upload_ready_wake_nonces_v1 (
  nonce uuid primary key,
  signed_at_ms bigint not null,
  accepted_at timestamptz not null default pg_catalog.clock_timestamp(),
  check (signed_at_ms between 1000000000000 and 9999999999999)
);
alter table veroxa_private.momo_upload_ready_wake_nonces_v1
  enable row level security;
alter table veroxa_private.momo_upload_ready_wake_nonces_v1
  force row level security;
revoke all on table veroxa_private.momo_upload_ready_wake_nonces_v1
  from public, anon, authenticated, service_role;

create or replace function public.veroxa_claim_momo_upload_ready_workflow_v1(
  p_wake_nonce uuid,
  p_signed_at_ms bigint,
  p_lease_token uuid
)
returns table (
  workflow_id uuid,
  workflow_state text,
  workflow_stage text,
  restaurant_id uuid,
  asset_id uuid,
  processing_asset_id uuid,
  rights_id uuid,
  instruction_id uuid,
  intake_id uuid,
  actor_id uuid,
  source_storage_path text,
  source_storage_object_id uuid,
  source_storage_object_version text,
  source_mime_type text,
  source_file_size bigint,
  source_width integer,
  source_height integer,
  source_content_sha256 text,
  assessment_request_hash text,
  assessment_idempotency_hash text,
  assessment_id uuid,
  association_id uuid,
  content_ai_run_id uuid,
  content_ai_request_hash text,
  image_candidate_id uuid,
  image_request_hash text,
  image_idempotency_hash text,
  ready_package_id uuid,
  lease_token uuid,
  stage_attempt_count integer,
  external_write_allowed boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  stale_candidate veroxa_private.momo_upload_ready_workflows_v1%rowtype;
  stale veroxa_private.momo_upload_ready_workflows_v1%rowtype;
  candidate veroxa_private.momo_upload_ready_workflows_v1%rowtype;
  claimed veroxa_private.momo_upload_ready_workflows_v1%rowtype;
  accepted_nonce boolean;
  retry_seconds integer;
  terminal boolean;
  provider_review_code text;
begin
  if p_wake_nonce is null or p_lease_token is null
     or p_wake_nonce = '00000000-0000-0000-0000-000000000000'::uuid
     or p_lease_token = '00000000-0000-0000-0000-000000000000'::uuid
     or p_signed_at_ms is null
     or pg_catalog.abs(
       pg_catalog.floor(extract(epoch from
         pg_catalog.clock_timestamp()) * 1000)::bigint - p_signed_at_ms
     ) > 60000 then
    raise exception using errcode = '42501',
      message = 'momo_upload_ready_wake_invalid_v1';
  end if;

  delete from veroxa_private.momo_upload_ready_wake_nonces_v1 consumed
  where consumed.nonce in (
    select expired.nonce
    from veroxa_private.momo_upload_ready_wake_nonces_v1 expired
    where expired.accepted_at <
      pg_catalog.clock_timestamp() - interval '10 minutes'
    order by expired.accepted_at, expired.nonce
    limit 1000
  );
  insert into veroxa_private.momo_upload_ready_wake_nonces_v1 (
    nonce, signed_at_ms
  ) values (p_wake_nonce, p_signed_at_ms)
  on conflict (nonce) do nothing;
  accepted_nonce := found;
  if not accepted_nonce then
    raise exception using errcode = '42501',
      message = 'momo_upload_ready_wake_replayed_v1';
  end if;

  -- Lease expiry is a bounded retry, never permission for a second paid
  -- provider call. The worker must settle provider-running uncertainty in the
  -- existing lifecycle before reporting a coordinator failure.
  for stale_candidate in
    select row_value.*
    from veroxa_private.momo_upload_ready_workflows_v1 row_value
    where row_value.state = 'leased'
      and row_value.lease_expires_at <= pg_catalog.clock_timestamp()
    order by row_value.lease_expires_at, row_value.id
    limit 100
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(
      'momo-upload-ready-tenant-v1:' ||
        stale_candidate.restaurant_id::text, 0
    )) then
      continue;
    end if;
    select row_value.* into stale
    from veroxa_private.momo_upload_ready_workflows_v1 row_value
    where row_value.id = stale_candidate.id
    for update;
    if stale.id is null or stale.state <> 'leased'
       or stale.lease_expires_at > pg_catalog.clock_timestamp() then
      continue;
    end if;
    provider_review_code :=
      veroxa_private.settle_momo_upload_ready_provider_ambiguity_v1(
        stale.id, stale.lease_token, true
      );
    if provider_review_code is not null then
      update veroxa_private.momo_upload_ready_workflows_v1 target
      set state = 'dead_letter',
          next_attempt_at = null,
          lease_token = null,
          lease_expires_at = null,
          last_failure_stage = stale.stage,
          last_failure_code = provider_review_code,
          dead_lettered_at = pg_catalog.clock_timestamp(),
          last_transition_at = pg_catalog.clock_timestamp(),
          updated_at = pg_catalog.clock_timestamp()
      where target.id = stale.id
        and target.state = 'leased'
        and target.lease_token = stale.lease_token;
      perform veroxa_private.record_momo_upload_ready_event_v1(
        stale.id, stale.stage, 'dead_lettered',
        stale.total_claim_count, null, provider_review_code,
        pg_catalog.jsonb_build_object(
          'providerCalled', true,
          'providerResultReconciled', false,
          'accountingBasis', 'conservative_reservation',
          'secondProviderCallAllowed', false
        ),
        'provider-review-lease-expired:' || stale.stage || ':' ||
          stale.total_claim_count::text
      );
      continue;
    end if;
    terminal := stale.stage_attempt_count >= stale.max_stage_attempts
      or stale.total_claim_count >= 40;
    retry_seconds := least(
      900,
      15 * (1 << least(greatest(
        stale.stage_attempt_count::integer - 1, 0
      ), 6))
    );
    update veroxa_private.momo_upload_ready_workflows_v1 target
    set state = case when terminal then 'dead_letter'
          else 'retry_wait' end,
        next_attempt_at = case when terminal then null
          else pg_catalog.clock_timestamp() +
            pg_catalog.make_interval(secs => retry_seconds) end,
        lease_token = null,
        lease_expires_at = null,
        last_failure_stage = stale.stage,
        last_failure_code = 'workflow_lease_expired',
        dead_lettered_at = case when terminal
          then pg_catalog.clock_timestamp() else null end,
        last_transition_at = pg_catalog.clock_timestamp(),
        updated_at = pg_catalog.clock_timestamp()
    where target.id = stale.id;
    perform veroxa_private.record_momo_upload_ready_event_v1(
      stale.id, stale.stage,
      case when terminal then 'dead_lettered'
        else 'retry_scheduled' end,
      stale.total_claim_count, null, 'workflow_lease_expired',
      pg_catalog.jsonb_build_object(
        'stageAttemptCount', stale.stage_attempt_count,
        'retryAfterSeconds', case when terminal then null
          else retry_seconds end
      ),
      'lease-expired:' || stale.stage || ':' ||
        stale.total_claim_count::text
    );
  end loop;

  -- The advisory try-lock closes the concurrent-claim visibility window;
  -- the committed leased-row predicate then keeps one active workflow per
  -- tenant while Sites performs the stage outside this transaction.
  for candidate in
    select row_value.*
    from veroxa_private.momo_upload_ready_workflows_v1 row_value
    where row_value.state in ('pending','retry_wait')
      and (row_value.next_attempt_at is null
        or row_value.next_attempt_at <= pg_catalog.clock_timestamp())
      and row_value.stage_attempt_count < row_value.max_stage_attempts
      and row_value.total_claim_count < 40
      and not exists (
        select 1
        from veroxa_private.momo_upload_ready_workflows_v1 active
        where active.restaurant_id = row_value.restaurant_id
          and active.state = 'leased'
      )
    order by coalesce(row_value.next_attempt_at, row_value.created_at),
      row_value.created_at, row_value.id
    limit 100
  loop
    if pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(
      'momo-upload-ready-tenant-v1:' || candidate.restaurant_id::text, 0
    )) then
      select row_value.* into claimed
      from veroxa_private.momo_upload_ready_workflows_v1 row_value
      where row_value.id = candidate.id
        and row_value.state in ('pending','retry_wait')
        and (row_value.next_attempt_at is null
          or row_value.next_attempt_at <= pg_catalog.clock_timestamp())
        and row_value.stage_attempt_count < row_value.max_stage_attempts
        and row_value.total_claim_count < 40
        and not exists (
          select 1
          from veroxa_private.momo_upload_ready_workflows_v1 active
          where active.restaurant_id = row_value.restaurant_id
            and active.state = 'leased'
        )
      for update skip locked;
      if claimed.id is not null then
        exit;
      end if;
    end if;
  end loop;

  if claimed.id is null then
    return;
  end if;

  -- Every claim revalidates the exact committed source and current owner
  -- authority. Authority drift is handled by the bounded worker failure path,
  -- never by silently processing stale rights.
  if not exists (
    select 1
    from public.veroxa_private_media_assessment_intakes_v1 intake
    join public.veroxa_media_assets asset
      on asset.id = intake.asset_id
     and asset.restaurant_id = intake.restaurant_id
    join public.veroxa_media_rights rights
      on rights.id = claimed.rights_id
     and rights.asset_id = asset.id
     and rights.restaurant_id = asset.restaurant_id
    join public.veroxa_media_upload_instructions_v1 instruction
      on instruction.id = claimed.instruction_id
     and instruction.asset_id = asset.id
     and instruction.rights_id = rights.id
     and instruction.restaurant_id = asset.restaurant_id
    join veroxa_private.media_upload_sessions_v1 upload_session
      on upload_session.id = claimed.upload_session_id
     and upload_session.asset_id = asset.id
     and upload_session.rights_id = rights.id
     and upload_session.instruction_id = instruction.id
     and upload_session.restaurant_id = asset.restaurant_id
     and upload_session.state = 'registered'
    where intake.id = claimed.intake_id
      and intake.restaurant_id = claimed.restaurant_id
      and intake.asset_id = claimed.asset_id
      and intake.status = 'verified'
      and intake.platform_ready
      and intake.content_sha256 = claimed.source_content_sha256
      and asset.content_sha256 = claimed.source_content_sha256
      and asset.storage_path = intake.storage_path
      and asset.mime_type = intake.detected_mime_type
      and asset.file_size = intake.file_size
      and instruction.requested_association =
        'represents_current_restaurant_offering'
      and instruction.evidence_class = 'real_owner'
      and instruction.submitted_by = claimed.actor_id
      and upload_session.created_by_actor_id = claimed.actor_id
      and upload_session.registered_by_actor_id = claimed.actor_id
      and upload_session.original_sha256 = claimed.source_content_sha256
      and upload_session.observed_sha256 = claimed.source_content_sha256
      and upload_session.storage_path = intake.storage_path
      and upload_session.storage_object_id = intake.storage_object_id
      and upload_session.storage_object_version =
        intake.storage_object_version
      and upload_session.requested_association =
        instruction.requested_association
      and upload_session.usage_scope = rights.usage_scope
      and pg_catalog.jsonb_array_length(upload_session.usage_scope) = 3
      and upload_session.usage_scope @>
        '["facebook","instagram","google_business"]'::jsonb
      and upload_session.expires_on is null
      and rights.rights_status = 'confirmed'
      and rights.evidence_class = 'real_owner'
      and rights.confirmed_by = claimed.actor_id
      and rights.attestation_version = 'momo-media-rights-v1'
      and rights.attestation_sha256 ~ '^[0-9a-f]{64}$'
      and not rights.team_private_assessment_only
      and rights.usage_scope @>
        '["facebook","instagram","google_business"]'::jsonb
      and pg_catalog.jsonb_array_length(rights.usage_scope) = 3
      and rights.expires_at is null
      and exists (
        select 1
        from public.veroxa_momo_media_intake_verifications verification
        where verification.id = intake.id
          and verification.restaurant_id = intake.restaurant_id
          and verification.asset_id = intake.asset_id
          and verification.status = 'verified'
          and verification.storage_path = intake.storage_path
          and verification.storage_object_id = intake.storage_object_id
          and verification.storage_object_version =
            intake.storage_object_version
          and verification.detected_mime_type = intake.detected_mime_type
          and verification.file_size = intake.file_size
          and verification.width = intake.width
          and verification.height = intake.height
          and verification.content_sha256 = intake.content_sha256
      )
      and (rights.valid_from is null or rights.valid_from <= now())
      and veroxa_private.actor_has_supported_operational_membership_v1(
        claimed.restaurant_id, claimed.actor_id,
        'client'::public.veroxa_role_v1
      )
      and veroxa_private.momo_evidence_class_for_user_v1(
        claimed.restaurant_id, claimed.actor_id
      ) = 'real_owner'
  ) then
    update veroxa_private.momo_upload_ready_workflows_v1 target
    set state = 'dead_letter', lease_token = null,
        lease_expires_at = null, next_attempt_at = null,
        last_failure_stage = target.stage,
        last_failure_code = 'workflow_source_authority_stale',
        dead_lettered_at = pg_catalog.clock_timestamp(),
        last_transition_at = pg_catalog.clock_timestamp(),
        updated_at = pg_catalog.clock_timestamp()
    where target.id = claimed.id;
    perform veroxa_private.record_momo_upload_ready_event_v1(
      claimed.id, claimed.stage, 'dead_lettered',
      claimed.total_claim_count, null, 'workflow_source_authority_stale',
      pg_catalog.jsonb_build_object(
        'sourceContentSha256', claimed.source_content_sha256
      ),
      'authority-stale:' || claimed.stage
    );
    return;
  end if;

  update veroxa_private.momo_upload_ready_workflows_v1 target
  set state = 'leased',
      stage_attempt_count = target.stage_attempt_count + 1,
      total_claim_count = target.total_claim_count + 1,
      next_attempt_at = null,
      lease_token = p_lease_token,
      lease_expires_at = pg_catalog.clock_timestamp() + interval '10 minutes',
      last_transition_at = pg_catalog.clock_timestamp(),
      updated_at = pg_catalog.clock_timestamp()
  where target.id = claimed.id
    and target.state in ('pending','retry_wait')
  returning target.* into strict claimed;

  perform veroxa_private.record_momo_upload_ready_event_v1(
    claimed.id, claimed.stage, 'claimed', claimed.total_claim_count,
    null, null,
    pg_catalog.jsonb_build_object(
      'stageAttemptCount', claimed.stage_attempt_count,
      'leaseExpiresAt', claimed.lease_expires_at
    ),
    'claimed:' || claimed.stage || ':' || claimed.total_claim_count::text
  );

  return query
  select claimed.id, claimed.state, claimed.stage,
    claimed.restaurant_id, claimed.asset_id,
    claimed.processing_asset_id, claimed.rights_id,
    claimed.instruction_id, claimed.intake_id, claimed.actor_id,
    intake.storage_path, intake.storage_object_id,
    intake.storage_object_version, intake.detected_mime_type,
    intake.file_size, intake.width, intake.height,
    claimed.source_content_sha256, claimed.assessment_request_hash,
    claimed.assessment_idempotency_hash, claimed.assessment_id,
    claimed.association_id, claimed.content_ai_run_id,
    claimed.content_ai_request_hash, claimed.image_candidate_id,
    claimed.image_request_hash, claimed.image_idempotency_hash,
    claimed.ready_package_id, claimed.lease_token,
    claimed.stage_attempt_count::integer, false
  from public.veroxa_private_media_assessment_intakes_v1 intake
  join veroxa_private.media_upload_sessions_v1 upload_session
    on upload_session.id = claimed.upload_session_id
   and upload_session.asset_id = claimed.asset_id
   and upload_session.rights_id = claimed.rights_id
   and upload_session.instruction_id = claimed.instruction_id
   and upload_session.restaurant_id = claimed.restaurant_id
   and upload_session.state = 'registered'
  where intake.id = claimed.intake_id;
end;
$$;

revoke all on function public.veroxa_claim_momo_upload_ready_workflow_v1(
  uuid,bigint,uuid
) from public, anon, authenticated, service_role;
grant execute on function public.veroxa_claim_momo_upload_ready_workflow_v1(
  uuid,bigint,uuid
) to service_role;

-- -------------------------------------------------------------------------
-- Claimed system association and content-run advance. The immutable Client
-- instruction remains the sole association authority; the worker supplies no
-- restaurant fact, note, scope, or decision.
-- -------------------------------------------------------------------------

create or replace function
  public.veroxa_associate_and_advance_momo_upload_ready_v1(
    p_workflow_id uuid,
    p_lease_token uuid
  )
returns table (
  workflow_id uuid,
  workflow_state text,
  workflow_stage text,
  assessment_id uuid,
  association_id uuid,
  content_ai_run_id uuid,
  processing_asset_id uuid,
  content_ai_request_hash text,
  image_candidate_id uuid,
  ready_package_id uuid,
  next_attempt_at timestamptz,
  external_write_allowed boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  workflow veroxa_private.momo_upload_ready_workflows_v1%rowtype;
  asset public.veroxa_media_assets%rowtype;
  rights public.veroxa_media_rights%rowtype;
  instruction public.veroxa_media_upload_instructions_v1%rowtype;
  intake public.veroxa_private_media_assessment_intakes_v1%rowtype;
  upload_session veroxa_private.media_upload_sessions_v1%rowtype;
  association public.veroxa_media_restaurant_associations_v1%rowtype;
  advance public.veroxa_momo_automation_advances_v2%rowtype;
  run public.veroxa_momo_content_ai_runs%rowtype;
  ready public.veroxa_momo_ready_packages_v2%rowtype;
  ready_image veroxa_private.momo_ready_images_v4%rowtype;
  association_note text;
  advance_started_at timestamptz;
begin
  select candidate.* into workflow
  from veroxa_private.momo_upload_ready_workflows_v1 candidate
  where candidate.id = p_workflow_id;
  if workflow.id is null then
    raise exception using errcode = '42501',
      message = 'momo_upload_ready_workflow_required_v1';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'momo-upload-ready-tenant-v1:' || workflow.restaurant_id::text, 0
  ));
  select candidate.* into strict workflow
  from veroxa_private.momo_upload_ready_workflows_v1 candidate
  where candidate.id = p_workflow_id
  for update;
  if workflow.state <> 'leased'
     or workflow.stage <> 'association'
     or workflow.lease_token is distinct from p_lease_token
     or workflow.lease_expires_at <= pg_catalog.clock_timestamp() then
    raise exception using errcode = '40001',
      message = 'momo_upload_ready_association_lease_invalid_v1';
  end if;

  select candidate.* into asset
  from public.veroxa_media_assets candidate
  where candidate.id = workflow.asset_id
    and candidate.restaurant_id = workflow.restaurant_id
  for share;
  select candidate.* into rights
  from public.veroxa_media_rights candidate
  where candidate.id = workflow.rights_id
    and candidate.asset_id = workflow.asset_id
    and candidate.restaurant_id = workflow.restaurant_id
  for share;
  select candidate.* into instruction
  from public.veroxa_media_upload_instructions_v1 candidate
  where candidate.id = workflow.instruction_id
    and candidate.asset_id = workflow.asset_id
    and candidate.rights_id = workflow.rights_id
    and candidate.restaurant_id = workflow.restaurant_id
  for share;
  select candidate.* into intake
  from public.veroxa_private_media_assessment_intakes_v1 candidate
  where candidate.id = workflow.intake_id
    and candidate.asset_id = workflow.asset_id
    and candidate.restaurant_id = workflow.restaurant_id
    and candidate.status = 'verified'
    and candidate.platform_ready
  for share;
  select candidate.* into upload_session
  from veroxa_private.media_upload_sessions_v1 candidate
  where candidate.id = workflow.upload_session_id
    and candidate.restaurant_id = workflow.restaurant_id
    and candidate.asset_id = workflow.asset_id
    and candidate.rights_id = workflow.rights_id
    and candidate.instruction_id = workflow.instruction_id
    and candidate.state = 'registered'
  for share;
  if asset.id is null or rights.id is null or instruction.id is null
     or intake.id is null or upload_session.id is null
     or workflow.assessment_id is null
     or asset.content_sha256 is distinct from
       workflow.source_content_sha256
     or intake.content_sha256 is distinct from
       workflow.source_content_sha256
     or instruction.requested_association is distinct from
       'represents_current_restaurant_offering'
     or instruction.evidence_class is distinct from 'real_owner'
     or instruction.submitted_by is distinct from workflow.actor_id
     or rights.rights_status is distinct from 'confirmed'
     or rights.evidence_class is distinct from 'real_owner'
     or rights.confirmed_by is distinct from workflow.actor_id
     or rights.attestation_version is distinct from 'momo-media-rights-v1'
     or rights.attestation_sha256 !~ '^[0-9a-f]{64}$'
     or not rights.usage_scope @>
       '["facebook","instagram","google_business"]'::jsonb
     or pg_catalog.jsonb_array_length(rights.usage_scope) <> 3
     or rights.expires_at is not null
     or upload_session.requested_association is distinct from
       instruction.requested_association
     or upload_session.usage_scope is distinct from rights.usage_scope
     or pg_catalog.jsonb_array_length(upload_session.usage_scope) <> 3
     or not upload_session.usage_scope @>
       '["facebook","instagram","google_business"]'::jsonb
     or upload_session.expires_on is not null
     or upload_session.created_by_actor_id is distinct from workflow.actor_id
     or upload_session.registered_by_actor_id is distinct from
       workflow.actor_id
     or upload_session.original_sha256 is distinct from
       workflow.source_content_sha256
     or upload_session.observed_sha256 is distinct from
       workflow.source_content_sha256
     or upload_session.storage_path is distinct from intake.storage_path
     or upload_session.storage_object_id is distinct from
       intake.storage_object_id
     or upload_session.storage_object_version is distinct from
       intake.storage_object_version
     or (rights.valid_from is not null and rights.valid_from > now())
     or not exists (
       select 1
       from public.veroxa_private_media_assessment_asset_links_v1 link
       join public.veroxa_private_media_assessments_v1 assessment
         on assessment.id = link.assessment_id
        and assessment.restaurant_id = link.restaurant_id
        and assessment.status = 'completed'
       where link.restaurant_id = workflow.restaurant_id
         and link.asset_id = workflow.asset_id
         and link.intake_id = workflow.intake_id
         and link.assessment_id = workflow.assessment_id
         and link.source_content_sha256 = workflow.source_content_sha256
         and assessment.source_content_sha256 =
           workflow.source_content_sha256
     )
     or not exists (
       select 1
       from public.veroxa_momo_media_intake_verifications verification
       where verification.id = workflow.intake_id
         and verification.restaurant_id = workflow.restaurant_id
         and verification.asset_id = workflow.asset_id
         and verification.status = 'verified'
         and verification.content_sha256 = workflow.source_content_sha256
     )
     or not veroxa_private.actor_has_supported_operational_membership_v1(
       workflow.restaurant_id, workflow.actor_id,
       'client'::public.veroxa_role_v1
     )
     or veroxa_private.momo_evidence_class_for_user_v1(
       workflow.restaurant_id, workflow.actor_id
     ) is distinct from 'real_owner' then
    raise exception using errcode = '40001',
      message = 'momo_upload_ready_association_evidence_stale_v1';
  end if;

  perform veroxa_private.lock_momo_source_media_v1(
    workflow.restaurant_id, workflow.source_content_sha256
  );
  if veroxa_private.momo_source_media_discarded_v1(
    workflow.restaurant_id, workflow.source_content_sha256
  ) then
    raise exception using errcode = '23514',
      message = 'source_media_discarded_terminal';
  end if;

  select candidate.* into association
  from public.veroxa_media_restaurant_associations_v1 candidate
  where candidate.restaurant_id = workflow.restaurant_id
    and candidate.asset_id = workflow.asset_id
    and candidate.rights_id = workflow.rights_id
    and candidate.source_content_sha256 = workflow.source_content_sha256;
  if found then
    if association.association is distinct from
         'represents_current_restaurant_offering'
       or association.evidence_class is distinct from 'real_owner'
       or association.recorded_by is distinct from workflow.actor_id
       or association.external_write_allowed then
      raise exception using errcode = '23505',
        message = 'momo_upload_ready_association_replay_conflict_v1';
    end if;
  else
    association_note := nullif(
      pg_catalog.btrim(instruction.association_note), ''
    );
    if association_note is null
       or pg_catalog.char_length(association_note) < 3 then
      association_note := pg_catalog.format(
        'Applied automatically from immutable upload instruction %s.',
        instruction.id
      );
    end if;
    insert into public.veroxa_media_restaurant_associations_v1 (
      restaurant_id, asset_id, rights_id, source_content_sha256,
      association, note, evidence_class, recorded_by
    ) values (
      workflow.restaurant_id, workflow.asset_id, workflow.rights_id,
      workflow.source_content_sha256,
      'represents_current_restaurant_offering', association_note,
      'real_owner', workflow.actor_id
    ) returning * into association;
  end if;

  advance_started_at := pg_catalog.clock_timestamp();
  perform veroxa_private.momo_advance_verified_asset_v2(
    pg_catalog.jsonb_build_object(
      'restaurantId', workflow.restaurant_id,
      'assetId', workflow.asset_id,
      'verificationId', workflow.intake_id,
      'actorId', workflow.actor_id
    )
  );

  -- Prefer the transition emitted by this call. An exact replay may have
  -- emitted no new row, so only then fall back to the latest compatible
  -- transition for the same immutable verification and owner actor.
  select candidate.* into advance
  from public.veroxa_momo_automation_advances_v2 candidate
  where candidate.restaurant_id = workflow.restaurant_id
    and candidate.source_asset_id = workflow.asset_id
    and candidate.intake_verification_id = workflow.intake_id
    and candidate.actor_id = workflow.actor_id
    and candidate.advanced_at >= advance_started_at
  order by candidate.advanced_at desc, candidate.id desc
  limit 1;
  if advance.id is not null and advance.content_ai_run_id is null then
    raise exception using errcode = '55000',
      message = 'momo_upload_ready_content_advance_blocked_v1';
  end if;
  if advance.id is null then
    select candidate.* into advance
    from public.veroxa_momo_automation_advances_v2 candidate
    where candidate.restaurant_id = workflow.restaurant_id
      and candidate.source_asset_id = workflow.asset_id
      and candidate.intake_verification_id = workflow.intake_id
      and candidate.actor_id = workflow.actor_id
      and candidate.content_ai_run_id is not null
    order by candidate.advanced_at desc, candidate.id desc
    limit 1;
  end if;
  if advance.id is null or advance.content_ai_run_id is null
     or advance.processing_asset_id is null then
    raise exception using errcode = '55000',
      message = 'momo_upload_ready_content_run_required_v1';
  end if;
  select candidate.* into run
  from public.veroxa_momo_content_ai_runs candidate
  where candidate.id = advance.content_ai_run_id
    and candidate.restaurant_id = workflow.restaurant_id
    and candidate.source_asset_id = advance.processing_asset_id;
  if run.id is null
     or run.preparation_contract_version is distinct from
       'momo-veroxa-ready-2026-08-24-v4'
     or run.decision_mode is distinct from 'automation_policy_v2'
     or run.source_content_sha256 is distinct from
       workflow.source_content_sha256
     or run.target_platforms is distinct from
       '["facebook","google_business","instagram"]'::jsonb
     or run.status not in (
       'reserved','provider_running','result_staged','pending_review',
       'materialized'
     )
     or not veroxa_private.momo_content_ai_current_evidence_v1(
       run.id, run.requested_by
     ) then
    raise exception using errcode = '40001',
      message = 'momo_upload_ready_content_run_not_current_v1';
  end if;

  select candidate.* into ready
  from public.veroxa_momo_ready_packages_v2 candidate
  where candidate.content_ai_run_id = run.id
    and candidate.restaurant_id = run.restaurant_id
    and candidate.status = 'veroxa_ready';
  if ready.id is not null then
    select candidate.* into ready_image
    from veroxa_private.momo_ready_images_v4 candidate
    where candidate.ready_package_id = ready.id
      and candidate.content_ai_run_id = run.id;
  end if;

  if ready.id is not null and ready_image.id is not null then
    update veroxa_private.momo_upload_ready_workflows_v1 target
    set assessment_id = workflow.assessment_id,
        association_id = association.id,
        content_ai_run_id = run.id,
        processing_asset_id = run.source_asset_id,
        content_ai_request_hash = run.request_hash,
        image_candidate_id = ready_image.candidate_id,
        ready_package_id = ready.id,
        stage = 'ready', state = 'completed',
        stage_attempt_count = 0, next_attempt_at = null,
        lease_token = null, lease_expires_at = null,
        last_failure_stage = null, last_failure_code = null,
        completed_at = pg_catalog.clock_timestamp(),
        dead_lettered_at = null,
        last_transition_at = pg_catalog.clock_timestamp(),
        updated_at = pg_catalog.clock_timestamp()
    where target.id = workflow.id
      and target.state = 'leased'
      and target.stage = 'association'
      and target.lease_token = p_lease_token
    returning target.* into strict workflow;
  else
    update veroxa_private.momo_upload_ready_workflows_v1 target
    set association_id = association.id,
        content_ai_run_id = run.id,
        processing_asset_id = run.source_asset_id,
        content_ai_request_hash = run.request_hash,
        stage = 'image', state = 'pending',
        stage_attempt_count = 0, next_attempt_at = null,
        lease_token = null, lease_expires_at = null,
        last_failure_stage = null, last_failure_code = null,
        last_transition_at = pg_catalog.clock_timestamp(),
        updated_at = pg_catalog.clock_timestamp()
    where target.id = workflow.id
      and target.state = 'leased'
      and target.stage = 'association'
      and target.lease_token = p_lease_token
    returning target.* into strict workflow;
  end if;

  perform veroxa_private.record_momo_upload_ready_event_v1(
    workflow.id, 'association', 'stage_completed',
    workflow.total_claim_count, association.id, null,
    pg_catalog.jsonb_build_object(
      'contentAiRunId', run.id,
      'processingAssetId', run.source_asset_id,
      'contentAiRequestHash', run.request_hash,
      'nextStage', workflow.stage
    ),
    'association-completed:' || association.id::text || ':' || run.id::text
  );
  if workflow.state = 'completed' then
    perform veroxa_private.record_momo_upload_ready_event_v1(
      workflow.id, 'ready', 'completed', workflow.total_claim_count,
      workflow.ready_package_id, null,
      pg_catalog.jsonb_build_object(
        'contentAiRunId', workflow.content_ai_run_id,
        'imageCandidateId', workflow.image_candidate_id,
        'reusedExactReadyPackage', true
      ),
      'ready-completed:' || workflow.ready_package_id::text
    );
  end if;

  return query select workflow.id, workflow.state, workflow.stage,
    workflow.assessment_id, workflow.association_id,
    workflow.content_ai_run_id,
    workflow.processing_asset_id, workflow.content_ai_request_hash,
    workflow.image_candidate_id, workflow.ready_package_id,
    workflow.next_attempt_at, false;
end;
$$;

revoke all on function
  public.veroxa_associate_and_advance_momo_upload_ready_v1(uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function
  public.veroxa_associate_and_advance_momo_upload_ready_v1(uuid,uuid)
  to service_role;

-- -------------------------------------------------------------------------
-- Initial Ready image generation belongs to the durable system workflow.
-- Humans retain only Team revision reservation after an exact rejected Ready
-- decision. The reviewed v4 implementation remains private and unchanged.
-- -------------------------------------------------------------------------

alter function public.veroxa_reserve_momo_ready_image_v4(
  uuid,uuid,uuid,text,text,text,text,text,text,text
) rename to veroxa_reserve_momo_ready_image_pre_upload_coordinator_v4;
alter function
  public.veroxa_reserve_momo_ready_image_pre_upload_coordinator_v4(
    uuid,uuid,uuid,text,text,text,text,text,text,text
  ) set schema veroxa_private;
revoke all on function
  veroxa_private.veroxa_reserve_momo_ready_image_pre_upload_coordinator_v4(
    uuid,uuid,uuid,text,text,text,text,text,text,text
  ) from public, anon, authenticated, service_role;

create or replace function public.veroxa_reserve_momo_ready_image_v4(
  p_restaurant_id uuid,
  p_source_asset_id uuid,
  p_workflow_reference_id uuid,
  p_goal text,
  p_preset_key text,
  p_quality text,
  p_alt_text text,
  p_idempotency_hash text,
  p_request_hash text,
  p_processing_attestation_text text
)
returns table (
  candidate_id uuid,
  candidate_status text,
  source_storage_path text,
  source_mime_type text,
  source_file_size bigint,
  source_content_sha256 text,
  output_width integer,
  output_height integer,
  intended_use text,
  evidence_class text,
  reserved_microusd bigint,
  content_ai_run_id uuid,
  workflow_reference_id uuid,
  revision_feedback text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  revision_run public.veroxa_momo_content_ai_runs%rowtype;
begin
  if actor_id is null
     or not public.veroxa_current_user_is_team_for_restaurant(
       p_restaurant_id
     ) then
    raise exception using errcode = '42501',
      message = 'team_ready_revision_preparer_required_v4';
  end if;
  select candidate.* into revision_run
  from public.veroxa_momo_content_ai_runs candidate
  where candidate.restaurant_id = p_restaurant_id
    and candidate.source_asset_id = p_source_asset_id
    and candidate.preparation_contract_version =
      'momo-veroxa-ready-2026-08-24-v4'
    and candidate.decision_mode = 'automation_policy_v2'
    and candidate.revision_generation > 0
    and candidate.revision_feedback_decision_id =
      p_workflow_reference_id
    and candidate.status in (
      'reserved','provider_running','result_staged','pending_review'
    )
    and exists (
      select 1
      from veroxa_private.momo_ready_workflow_decisions_v3 decision
      join public.veroxa_momo_ready_packages_v2 prior_ready
        on prior_ready.id = decision.ready_package_id
       and prior_ready.content_ai_run_id = candidate.revision_of_run_id
      where decision.id = candidate.revision_feedback_decision_id
        and decision.restaurant_id = candidate.restaurant_id
        and decision.decision = 'rejected'
        and decision.decision_reason = candidate.revision_feedback
    )
  order by candidate.revision_generation desc,
    candidate.requested_at desc, candidate.id desc
  limit 1;
  if revision_run.id is null then
    raise exception using errcode = '42501',
      message = 'rejected_ready_revision_required_v4';
  end if;
  return query
  select delegated.candidate_id, delegated.candidate_status,
    delegated.source_storage_path, delegated.source_mime_type,
    delegated.source_file_size, delegated.source_content_sha256,
    delegated.output_width, delegated.output_height,
    delegated.intended_use, delegated.evidence_class,
    delegated.reserved_microusd, delegated.content_ai_run_id,
    delegated.workflow_reference_id, delegated.revision_feedback
  from veroxa_private.veroxa_reserve_momo_ready_image_pre_upload_coordinator_v4(
    p_restaurant_id, p_source_asset_id, p_workflow_reference_id,
    p_goal, p_preset_key, p_quality, p_alt_text,
    p_idempotency_hash, p_request_hash, p_processing_attestation_text
  ) delegated;
end;
$$;
revoke all on function public.veroxa_reserve_momo_ready_image_v4(
  uuid,uuid,uuid,text,text,text,text,text,text,text
) from public, anon, authenticated, service_role;
grant execute on function public.veroxa_reserve_momo_ready_image_v4(
  uuid,uuid,uuid,text,text,text,text,text,text,text
) to authenticated;

alter function public.veroxa_finalize_momo_ready_image_v4(uuid)
  rename to veroxa_finalize_momo_ready_image_pre_upload_coordinator_v4;
alter function
  public.veroxa_finalize_momo_ready_image_pre_upload_coordinator_v4(uuid)
  set schema veroxa_private;
revoke all on function
  veroxa_private.veroxa_finalize_momo_ready_image_pre_upload_coordinator_v4(uuid)
  from public, anon, authenticated, service_role;

create or replace function public.veroxa_finalize_momo_ready_image_v4(
  p_candidate_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  candidate public.veroxa_momo_media_ai_candidates%rowtype;
  revision_run public.veroxa_momo_content_ai_runs%rowtype;
begin
  select candidate_row.* into candidate
  from public.veroxa_momo_media_ai_candidates candidate_row
  where candidate_row.id = p_candidate_id
    and candidate_row.workflow_mode = 'veroxa_ready_v4';
  if actor_id is null or candidate.id is null
     or not public.veroxa_current_user_is_team_for_restaurant(
       candidate.restaurant_id
     ) then
    raise exception using errcode = '42501',
      message = 'team_ready_revision_finalizer_required_v4';
  end if;
  select candidate_run.* into revision_run
  from public.veroxa_momo_content_ai_runs candidate_run
  where candidate_run.id = candidate.content_ai_run_id
    and candidate_run.restaurant_id = candidate.restaurant_id
    and candidate_run.revision_generation > 0
    and candidate_run.revision_feedback_decision_id =
      candidate.workflow_reference_id
    and exists (
      select 1
      from veroxa_private.momo_ready_workflow_decisions_v3 decision
      join public.veroxa_momo_ready_packages_v2 prior_ready
        on prior_ready.id = decision.ready_package_id
       and prior_ready.content_ai_run_id = candidate_run.revision_of_run_id
      where decision.id = candidate_run.revision_feedback_decision_id
        and decision.restaurant_id = candidate_run.restaurant_id
        and decision.decision = 'rejected'
        and decision.decision_reason = candidate_run.revision_feedback
    );
  if revision_run.id is null then
    raise exception using errcode = '42501',
      message = 'rejected_ready_revision_required_v4';
  end if;
  return veroxa_private.veroxa_finalize_momo_ready_image_pre_upload_coordinator_v4(
    p_candidate_id
  );
end;
$$;
revoke all on function public.veroxa_finalize_momo_ready_image_v4(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.veroxa_finalize_momo_ready_image_v4(uuid)
  to authenticated;

create or replace function
  public.veroxa_reserve_initial_momo_ready_image_v1(
    p_workflow_id uuid,
    p_lease_token uuid
  )
returns table (
  candidate_id uuid,
  candidate_status text,
  source_storage_path text,
  source_mime_type text,
  source_file_size bigint,
  source_content_sha256 text,
  output_width integer,
  output_height integer,
  intended_use text,
  evidence_class text,
  reserved_microusd bigint,
  content_ai_run_id uuid,
  workflow_reference_id uuid,
  revision_feedback text,
  request_hash text,
  idempotency_hash text,
  actor_id uuid,
  external_write_allowed boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  workflow veroxa_private.momo_upload_ready_workflows_v1%rowtype;
  run public.veroxa_momo_content_ai_runs%rowtype;
  reserved record;
  candidate public.veroxa_momo_media_ai_candidates%rowtype;
  request_json text;
  derived_request_hash text;
  derived_idempotency_hash text;
  idempotency_key text;
  prior_claim_sub text := pg_catalog.current_setting(
    'request.jwt.claim.sub', true
  );
  prior_claims text := pg_catalog.current_setting(
    'request.jwt.claims', true
  );
  alt_text constant text :=
    'Faithful enhanced food image for private Ready review.';
  processing_attestation constant text :=
    'Veroxa may use the restaurant-authorized, rights-current private image to create one faithful enhancement for an immutable Ready package. The original is preserved, Team must inspect the exact enhanced bytes at Ready, and no provider account write, schedule, post, or other external action is authorized.';
begin
  select candidate_workflow.* into workflow
  from veroxa_private.momo_upload_ready_workflows_v1 candidate_workflow
  where candidate_workflow.id = p_workflow_id;
  if workflow.id is null then
    raise exception using errcode = '42501',
      message = 'momo_upload_ready_workflow_required_v1';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'momo-upload-ready-tenant-v1:' || workflow.restaurant_id::text, 0
  ));
  select candidate_workflow.* into strict workflow
  from veroxa_private.momo_upload_ready_workflows_v1 candidate_workflow
  where candidate_workflow.id = p_workflow_id
  for update;
  if workflow.state <> 'leased' or workflow.stage <> 'image'
     or workflow.lease_token is distinct from p_lease_token
     or workflow.lease_expires_at <= pg_catalog.clock_timestamp()
     or workflow.association_id is null
     or workflow.content_ai_run_id is null
     or workflow.processing_asset_id is null then
    raise exception using errcode = '40001',
      message = 'momo_upload_ready_image_lease_invalid_v1';
  end if;

  select candidate_run.* into run
  from public.veroxa_momo_content_ai_runs candidate_run
  where candidate_run.id = workflow.content_ai_run_id
    and candidate_run.restaurant_id = workflow.restaurant_id
    and candidate_run.source_asset_id = workflow.processing_asset_id
    and candidate_run.request_hash = workflow.content_ai_request_hash
    and candidate_run.source_content_sha256 =
      workflow.source_content_sha256
    and candidate_run.preparation_contract_version =
      'momo-veroxa-ready-2026-08-24-v4'
    and candidate_run.decision_mode = 'automation_policy_v2'
    and candidate_run.revision_generation = 0
    and candidate_run.revision_of_run_id is null
    and candidate_run.revision_feedback_decision_id is null
    and candidate_run.status in (
      'reserved','provider_running','result_staged','pending_review'
    );
  if run.id is null
     or not veroxa_private.momo_content_ai_current_evidence_v1(
       run.id, run.requested_by
     ) then
    raise exception using errcode = '23514',
      message = 'momo_upload_ready_initial_image_run_invalid_v1';
  end if;

  idempotency_key := 'momo-ready-v4:' || run.source_asset_id::text || ':' ||
    workflow.association_id::text || ':' ||
    pg_catalog.substr(workflow.source_content_sha256, 1, 16);
  derived_idempotency_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      workflow.restaurant_id::text || ':' || idempotency_key, 'UTF8'
    ), 'sha256'
  ), 'hex');
  -- This is deliberately the byte-exact JSON.stringify insertion order used
  -- by Sites. jsonb canonicalization would produce a different request hash.
  request_json := '{"schemaVersion":1,"restaurantId":"' ||
    workflow.restaurant_id::text || '","assetId":"' ||
    run.source_asset_id::text ||
    '","goal":"professional_food_finish","preset":"instagram_square"' ||
    ',"quality":"high","altText":"' || alt_text ||
    '","model":"gpt-image-2","promptVersion":"momo-media-ai-v2"' ||
    ',"readyWorkflow":true,"workflowReferenceId":"' ||
    workflow.association_id::text || '"}';
  derived_request_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(request_json, 'UTF8'), 'sha256'
  ), 'hex');

  perform pg_catalog.set_config(
    'request.jwt.claim.sub', workflow.actor_id::text, true
  );
  perform pg_catalog.set_config(
    'request.jwt.claims',
    pg_catalog.jsonb_build_object(
      'sub', workflow.actor_id, 'role', 'authenticated'
    )::text,
    true
  );
  select * into strict reserved
  from veroxa_private.veroxa_reserve_momo_ready_image_pre_upload_coordinator_v4(
    workflow.restaurant_id, run.source_asset_id, workflow.association_id,
    'professional_food_finish', 'instagram_square', 'high', alt_text,
    derived_idempotency_hash, derived_request_hash,
    processing_attestation
  );
  perform pg_catalog.set_config(
    'request.jwt.claim.sub', coalesce(prior_claim_sub, ''), true
  );
  perform pg_catalog.set_config(
    'request.jwt.claims', coalesce(prior_claims, ''), true
  );

  select candidate_row.* into candidate
  from public.veroxa_momo_media_ai_candidates candidate_row
  where candidate_row.id = reserved.candidate_id
    and candidate_row.restaurant_id = workflow.restaurant_id
    and candidate_row.source_asset_id = run.source_asset_id
    and candidate_row.source_content_sha256 =
      workflow.source_content_sha256
    and candidate_row.workflow_mode = 'veroxa_ready_v4'
    and candidate_row.content_ai_run_id = run.id
    and candidate_row.workflow_reference_id = workflow.association_id
    and candidate_row.requested_by = workflow.actor_id
    and candidate_row.request_hash = derived_request_hash
    and candidate_row.idempotency_hash = derived_idempotency_hash;
  if candidate.id is null then
    raise exception using errcode = '23514',
      message = 'momo_upload_ready_initial_image_reservation_invalid_v1';
  end if;
  update veroxa_private.momo_upload_ready_workflows_v1 target
  set image_candidate_id = candidate.id,
      image_request_hash = derived_request_hash,
      image_idempotency_hash = derived_idempotency_hash,
      updated_at = pg_catalog.clock_timestamp()
  where target.id = workflow.id
    and target.state = 'leased'
    and target.stage = 'image'
    and target.lease_token = p_lease_token;

  return query select candidate.id, candidate.status,
    candidate.source_storage_path, candidate.source_mime_type,
    candidate.source_file_size, candidate.source_content_sha256,
    candidate.output_width, candidate.output_height,
    candidate.intended_use, candidate.evidence_class,
    candidate.reserved_microusd, candidate.content_ai_run_id,
    candidate.workflow_reference_id, run.revision_feedback,
    derived_request_hash, derived_idempotency_hash,
    workflow.actor_id, false;
end;
$$;
revoke all on function
  public.veroxa_reserve_initial_momo_ready_image_v1(uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function
  public.veroxa_reserve_initial_momo_ready_image_v1(uuid,uuid)
  to service_role;

-- -------------------------------------------------------------------------
-- Exact leased-stage completion. Assessment completion advances to system
-- association. Image completion materializes Ready only after both provider
-- lifecycles are terminal-success; content still in progress becomes a
-- bounded polling retry on the same image candidate.
-- -------------------------------------------------------------------------

create or replace function
  public.veroxa_complete_momo_upload_ready_workflow_stage_v1(
    p_workflow_id uuid,
    p_lease_token uuid,
    p_stage text,
    p_result_id uuid
  )
returns table (
  workflow_id uuid,
  workflow_state text,
  workflow_stage text,
  assessment_id uuid,
  association_id uuid,
  content_ai_run_id uuid,
  processing_asset_id uuid,
  content_ai_request_hash text,
  image_candidate_id uuid,
  ready_package_id uuid,
  next_attempt_at timestamptz,
  external_write_allowed boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  workflow veroxa_private.momo_upload_ready_workflows_v1%rowtype;
  assessment public.veroxa_private_media_assessments_v1%rowtype;
  assessment_link
    public.veroxa_private_media_assessment_asset_links_v1%rowtype;
  candidate public.veroxa_momo_media_ai_candidates%rowtype;
  run public.veroxa_momo_content_ai_runs%rowtype;
  ready public.veroxa_momo_ready_packages_v2%rowtype;
  ready_image veroxa_private.momo_ready_images_v4%rowtype;
  materialized jsonb;
  materialized_status text;
  retry_seconds integer;
  terminal_code text;
begin
  if p_stage not in ('assessment','image') or p_result_id is null then
    raise exception using errcode = '22023',
      message = 'momo_upload_ready_completion_input_invalid_v1';
  end if;
  select candidate_workflow.* into workflow
  from veroxa_private.momo_upload_ready_workflows_v1 candidate_workflow
  where candidate_workflow.id = p_workflow_id;
  if workflow.id is null then
    raise exception using errcode = '42501',
      message = 'momo_upload_ready_workflow_required_v1';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'momo-upload-ready-tenant-v1:' || workflow.restaurant_id::text, 0
  ));
  select candidate_workflow.* into strict workflow
  from veroxa_private.momo_upload_ready_workflows_v1 candidate_workflow
  where candidate_workflow.id = p_workflow_id
  for update;
  if workflow.state <> 'leased'
     or workflow.stage is distinct from p_stage
     or workflow.lease_token is distinct from p_lease_token
     or workflow.lease_expires_at <= pg_catalog.clock_timestamp() then
    raise exception using errcode = '40001',
      message = 'momo_upload_ready_completion_lease_invalid_v1';
  end if;

  if p_stage = 'assessment' then
    select candidate_assessment.* into assessment
    from public.veroxa_private_media_assessments_v1 candidate_assessment
    where candidate_assessment.id = p_result_id
      and candidate_assessment.restaurant_id = workflow.restaurant_id
      and candidate_assessment.source_content_sha256 =
        workflow.source_content_sha256
      and candidate_assessment.model = 'gpt-5.6-sol'
      and candidate_assessment.prompt_version =
        'veroxa-private-media-assessment-2026-08-08-v2'
      and candidate_assessment.schema_version =
        'veroxa-private-media-assessment-v1'
      and candidate_assessment.status = 'completed'
      and candidate_assessment.provider_called
      and candidate_assessment.output_sha256 ~ '^[0-9a-f]{64}$';
    select candidate_link.* into assessment_link
    from public.veroxa_private_media_assessment_asset_links_v1 candidate_link
    where candidate_link.restaurant_id = workflow.restaurant_id
      and candidate_link.asset_id = workflow.asset_id
      and candidate_link.intake_id = workflow.intake_id
      and candidate_link.assessment_id = p_result_id
      and candidate_link.source_content_sha256 =
        workflow.source_content_sha256
      and candidate_link.evidence_class = 'real_owner'
      and candidate_link.linked_by = workflow.actor_id;
    if assessment.id is null or assessment_link.id is null
       or not veroxa_private.private_media_assessment_output_valid_v1(
         assessment.output_payload
       )
       or (
         assessment_link.reused_from_assessment_id is null
         and (
           assessment.request_hash is distinct from
             workflow.assessment_request_hash
           or assessment.idempotency_hash is distinct from
             workflow.assessment_idempotency_hash
           or assessment.requested_by is distinct from workflow.actor_id
         )
       ) then
      raise exception using errcode = '23514',
        message = 'momo_upload_ready_assessment_result_invalid_v1';
    end if;
    update veroxa_private.momo_upload_ready_workflows_v1 target
    set assessment_id = assessment.id,
        stage = 'association', state = 'pending',
        stage_attempt_count = 0, next_attempt_at = null,
        lease_token = null, lease_expires_at = null,
        last_failure_stage = null, last_failure_code = null,
        last_transition_at = pg_catalog.clock_timestamp(),
        updated_at = pg_catalog.clock_timestamp()
    where target.id = workflow.id
      and target.state = 'leased'
      and target.stage = 'assessment'
      and target.lease_token = p_lease_token
    returning target.* into strict workflow;
    perform veroxa_private.record_momo_upload_ready_event_v1(
      workflow.id, 'assessment', 'stage_completed',
      workflow.total_claim_count, assessment.id, null,
      pg_catalog.jsonb_build_object(
        'assessmentRequestHash', workflow.assessment_request_hash,
        'reusedExactSourceAssessment',
          assessment_link.reused_from_assessment_id is not null,
        'nextStage', 'association'
      ),
      'assessment-completed:' || assessment.id::text
    );
  else
    select candidate_row.* into candidate
    from public.veroxa_momo_media_ai_candidates candidate_row
    where candidate_row.id = p_result_id
      and candidate_row.restaurant_id = workflow.restaurant_id
      and candidate_row.source_asset_id = workflow.processing_asset_id
      and candidate_row.source_content_sha256 =
        workflow.source_content_sha256
      and candidate_row.workflow_mode = 'veroxa_ready_v4'
      and candidate_row.content_ai_run_id = workflow.content_ai_run_id
      and candidate_row.workflow_reference_id = workflow.association_id
      and candidate_row.requested_by = workflow.actor_id
      and candidate_row.request_hash = workflow.image_request_hash
      and candidate_row.idempotency_hash = workflow.image_idempotency_hash;
    select candidate_run.* into run
    from public.veroxa_momo_content_ai_runs candidate_run
    where candidate_run.id = workflow.content_ai_run_id
      and candidate_run.restaurant_id = workflow.restaurant_id
      and candidate_run.source_asset_id = workflow.processing_asset_id
      and candidate_run.request_hash = workflow.content_ai_request_hash
      and candidate_run.source_content_sha256 =
        workflow.source_content_sha256
      and candidate_run.preparation_contract_version =
        'momo-veroxa-ready-2026-08-24-v4'
      and candidate_run.revision_generation = 0;
    if candidate.id is null or run.id is null
       or workflow.image_candidate_id is distinct from candidate.id then
      raise exception using errcode = '23514',
        message = 'momo_upload_ready_image_result_invalid_v1';
    end if;
    materialized := veroxa_private.momo_materialize_veroxa_ready_v2(
      pg_catalog.jsonb_build_object(
        'runId', run.id, 'requestHash', run.request_hash
      )
    );
    materialized_status := materialized ->> 'status';

    if materialized_status = 'veroxa_ready' then
      select candidate_ready.* into ready
      from public.veroxa_momo_ready_packages_v2 candidate_ready
      where candidate_ready.id = (materialized ->> 'readyPackageId')::uuid
        and candidate_ready.restaurant_id = workflow.restaurant_id
        and candidate_ready.content_ai_run_id = run.id
        and candidate_ready.status = 'veroxa_ready';
      select candidate_image.* into ready_image
      from veroxa_private.momo_ready_images_v4 candidate_image
      where candidate_image.ready_package_id = ready.id
        and candidate_image.content_ai_run_id = run.id
        and candidate_image.candidate_id = candidate.id
        and candidate_image.restaurant_id = workflow.restaurant_id
        and candidate_image.source_asset_id = workflow.processing_asset_id
        and candidate_image.content_sha256 = candidate.content_sha256;
      if ready.id is null or ready_image.id is null then
        raise exception using errcode = '23514',
          message = 'momo_upload_ready_materialization_invalid_v1';
      end if;
      update veroxa_private.momo_upload_ready_workflows_v1 target
      set ready_package_id = ready.id,
          stage = 'ready', state = 'completed',
          stage_attempt_count = 0, next_attempt_at = null,
          lease_token = null, lease_expires_at = null,
          last_failure_stage = null, last_failure_code = null,
          completed_at = pg_catalog.clock_timestamp(),
          dead_lettered_at = null,
          last_transition_at = pg_catalog.clock_timestamp(),
          updated_at = pg_catalog.clock_timestamp()
      where target.id = workflow.id
        and target.state = 'leased'
        and target.stage = 'image'
        and target.lease_token = p_lease_token
      returning target.* into strict workflow;
      perform veroxa_private.record_momo_upload_ready_event_v1(
        workflow.id, 'image', 'stage_completed',
        workflow.total_claim_count, candidate.id, null,
        pg_catalog.jsonb_build_object(
          'contentAiRunId', run.id,
          'readyPackageId', ready.id,
          'nextStage', 'ready'
        ),
        'image-completed:' || candidate.id::text
      );
      perform veroxa_private.record_momo_upload_ready_event_v1(
        workflow.id, 'ready', 'completed',
        workflow.total_claim_count, ready.id, null,
        pg_catalog.jsonb_build_object(
          'contentAiRunId', run.id,
          'imageCandidateId', candidate.id,
          'sourceContentSha256', workflow.source_content_sha256
        ),
        'ready-completed:' || ready.id::text
      );
    elsif materialized_status in (
      'awaiting_content_preparation','awaiting_image_preparation'
    ) and run.status in (
      'reserved','provider_running','result_staged','pending_review'
    ) and candidate.status in (
      'reserved','provider_running','pending_review'
    ) then
      retry_seconds := least(
        900,
        15 * (1 << least(greatest(
          workflow.stage_attempt_count::integer - 1, 0
        ), 6))
      );
      if workflow.stage_attempt_count >= workflow.max_stage_attempts
         or workflow.total_claim_count >= 40 then
        terminal_code := case
          when materialized_status = 'awaiting_content_preparation'
            then 'content_preparation_timeout'
          else 'image_preparation_timeout' end;
        update veroxa_private.momo_upload_ready_workflows_v1 target
        set state = 'dead_letter', next_attempt_at = null,
            lease_token = null, lease_expires_at = null,
            last_failure_stage = 'image',
            last_failure_code = terminal_code,
            dead_lettered_at = pg_catalog.clock_timestamp(),
            last_transition_at = pg_catalog.clock_timestamp(),
            updated_at = pg_catalog.clock_timestamp()
        where target.id = workflow.id
          and target.state = 'leased'
          and target.stage = 'image'
          and target.lease_token = p_lease_token
        returning target.* into strict workflow;
        perform veroxa_private.record_momo_upload_ready_event_v1(
          workflow.id, 'image', 'dead_lettered',
          workflow.total_claim_count, candidate.id, terminal_code,
          pg_catalog.jsonb_build_object(
            'materializationStatus', materialized_status,
            'contentRunStatus', run.status,
            'imageCandidateStatus', candidate.status
          ),
          'image-await-terminal:' || workflow.total_claim_count::text
        );
      else
        update veroxa_private.momo_upload_ready_workflows_v1 target
        set state = 'retry_wait',
            next_attempt_at = pg_catalog.clock_timestamp() +
              pg_catalog.make_interval(secs => retry_seconds),
            lease_token = null, lease_expires_at = null,
            last_failure_stage = 'image',
            last_failure_code = materialized_status,
            last_transition_at = pg_catalog.clock_timestamp(),
            updated_at = pg_catalog.clock_timestamp()
        where target.id = workflow.id
          and target.state = 'leased'
          and target.stage = 'image'
          and target.lease_token = p_lease_token
        returning target.* into strict workflow;
        perform veroxa_private.record_momo_upload_ready_event_v1(
          workflow.id, 'image', 'retry_scheduled',
          workflow.total_claim_count, candidate.id,
          materialized_status,
          pg_catalog.jsonb_build_object(
            'retryAfterSeconds', retry_seconds,
            'contentRunStatus', run.status,
            'imageCandidateStatus', candidate.status
          ),
          'image-await-retry:' || workflow.total_claim_count::text
        );
      end if;
    else
      terminal_code := case
        when candidate.status = 'failed'
          then 'image_preparation_failed'
        when run.status = 'failed'
          then 'content_preparation_failed'
        else 'ready_materialization_not_ready' end;
      update veroxa_private.momo_upload_ready_workflows_v1 target
      set state = 'dead_letter', next_attempt_at = null,
          lease_token = null, lease_expires_at = null,
          last_failure_stage = 'image',
          last_failure_code = terminal_code,
          dead_lettered_at = pg_catalog.clock_timestamp(),
          last_transition_at = pg_catalog.clock_timestamp(),
          updated_at = pg_catalog.clock_timestamp()
      where target.id = workflow.id
        and target.state = 'leased'
        and target.stage = 'image'
        and target.lease_token = p_lease_token
      returning target.* into strict workflow;
      perform veroxa_private.record_momo_upload_ready_event_v1(
        workflow.id, 'image', 'dead_lettered',
        workflow.total_claim_count, candidate.id, terminal_code,
        pg_catalog.jsonb_build_object(
          'materializationStatus', materialized_status,
          'contentRunStatus', run.status,
          'imageCandidateStatus', candidate.status
        ),
        'image-terminal:' || workflow.total_claim_count::text
      );
    end if;
  end if;

  return query select workflow.id, workflow.state, workflow.stage,
    workflow.assessment_id, workflow.association_id,
    workflow.content_ai_run_id, workflow.processing_asset_id,
    workflow.content_ai_request_hash, workflow.image_candidate_id,
    workflow.ready_package_id, workflow.next_attempt_at, false;
end;
$$;
revoke all on function
  public.veroxa_complete_momo_upload_ready_workflow_stage_v1(
    uuid,uuid,text,uuid
  ) from public, anon, authenticated, service_role;
grant execute on function
  public.veroxa_complete_momo_upload_ready_workflow_stage_v1(
    uuid,uuid,text,uuid
  ) to service_role;

create or replace function
  public.veroxa_fail_momo_upload_ready_workflow_v1(
    p_workflow_id uuid,
    p_lease_token uuid,
    p_stage text,
    p_error_code text,
    p_retryable boolean
  )
returns table (
  workflow_id uuid,
  workflow_state text,
  workflow_stage text,
  assessment_id uuid,
  association_id uuid,
  content_ai_run_id uuid,
  processing_asset_id uuid,
  content_ai_request_hash text,
  image_candidate_id uuid,
  ready_package_id uuid,
  next_attempt_at timestamptz,
  external_write_allowed boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  workflow veroxa_private.momo_upload_ready_workflows_v1%rowtype;
  retry_seconds integer;
  terminal boolean;
  terminal_lifecycle boolean;
  provider_called boolean := false;
  provider_review_code text;
begin
  if p_stage not in ('assessment','association','image')
     or p_error_code is null
     or p_error_code !~ '^[a-z0-9_]{3,100}$'
     or p_retryable is null then
    raise exception using errcode = '22023',
      message = 'momo_upload_ready_failure_input_invalid_v1';
  end if;
  select candidate_workflow.* into workflow
  from veroxa_private.momo_upload_ready_workflows_v1 candidate_workflow
  where candidate_workflow.id = p_workflow_id;
  if workflow.id is null then
    raise exception using errcode = '42501',
      message = 'momo_upload_ready_workflow_required_v1';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'momo-upload-ready-tenant-v1:' || workflow.restaurant_id::text, 0
  ));
  select candidate_workflow.* into strict workflow
  from veroxa_private.momo_upload_ready_workflows_v1 candidate_workflow
  where candidate_workflow.id = p_workflow_id
  for update;
  if workflow.state <> 'leased'
     or workflow.stage is distinct from p_stage
     or workflow.lease_token is distinct from p_lease_token
     or workflow.lease_expires_at <= pg_catalog.clock_timestamp() then
    raise exception using errcode = '40001',
      message = 'momo_upload_ready_failure_lease_invalid_v1';
  end if;

  if p_error_code in (
       'upload_ready_assessment_provider_result_unreconciled',
       'upload_ready_image_provider_result_unreconciled'
     ) then
    if p_retryable or not (
         (p_stage = 'assessment' and p_error_code =
           'upload_ready_assessment_provider_result_unreconciled')
         or (p_stage = 'image' and p_error_code =
           'upload_ready_image_provider_result_unreconciled')
       ) then
      raise exception using errcode = '23514',
        message = 'momo_provider_review_failure_contract_invalid_v1';
    end if;
    provider_review_code :=
      veroxa_private.settle_momo_upload_ready_provider_ambiguity_v1(
        workflow.id, workflow.lease_token, false
      );
    if provider_review_code is distinct from p_error_code then
      raise exception using errcode = '40001',
        message = 'momo_provider_review_state_refresh_required_v1';
    end if;
  end if;

  if p_stage = 'assessment' then
    select coalesce(pg_catalog.bool_or(assessment.provider_called), false),
      coalesce(pg_catalog.bool_or(assessment.status = 'failed'), false)
    into provider_called, terminal_lifecycle
    from public.veroxa_private_media_assessment_asset_links_v1 link
    join public.veroxa_private_media_assessments_v1 assessment
      on assessment.id = link.assessment_id
     and assessment.restaurant_id = link.restaurant_id
    where link.restaurant_id = workflow.restaurant_id
      and link.asset_id = workflow.asset_id
      and link.intake_id = workflow.intake_id
      and link.source_content_sha256 = workflow.source_content_sha256;
  elsif p_stage = 'image' then
    select coalesce(candidate.provider_called, false),
      coalesce(candidate.status = 'failed', false)
        or coalesce(run.status = 'failed', false)
    into provider_called, terminal_lifecycle
    from public.veroxa_momo_media_ai_candidates candidate
    left join public.veroxa_momo_content_ai_runs run
      on run.id = workflow.content_ai_run_id
    where candidate.id = workflow.image_candidate_id
      and candidate.restaurant_id = workflow.restaurant_id;
    provider_called := coalesce(provider_called, false);
    terminal_lifecycle := coalesce(terminal_lifecycle, false);
  else
    terminal_lifecycle := false;
  end if;

  terminal := not p_retryable or terminal_lifecycle
    or workflow.stage_attempt_count >= workflow.max_stage_attempts
    or workflow.total_claim_count >= 40;
  retry_seconds := least(
    900,
    15 * (1 << least(greatest(
      workflow.stage_attempt_count::integer - 1, 0
    ), 6))
  );
  update veroxa_private.momo_upload_ready_workflows_v1 target
  set state = case when terminal then 'dead_letter'
        else 'retry_wait' end,
      next_attempt_at = case when terminal then null
        else pg_catalog.clock_timestamp() +
          pg_catalog.make_interval(secs => retry_seconds) end,
      lease_token = null, lease_expires_at = null,
      last_failure_stage = p_stage,
      last_failure_code = p_error_code,
      dead_lettered_at = case when terminal
        then pg_catalog.clock_timestamp() else null end,
      last_transition_at = pg_catalog.clock_timestamp(),
      updated_at = pg_catalog.clock_timestamp()
  where target.id = workflow.id
    and target.state = 'leased'
    and target.stage = p_stage
    and target.lease_token = p_lease_token
  returning target.* into strict workflow;
  perform veroxa_private.record_momo_upload_ready_event_v1(
    workflow.id, p_stage,
    case when terminal then 'dead_lettered'
      else 'retry_scheduled' end,
    workflow.total_claim_count, null, p_error_code,
    pg_catalog.jsonb_build_object(
      'retryableRequested', p_retryable,
      'terminalLifecycle', terminal_lifecycle,
      'providerCalled', provider_called,
      'retryAfterSeconds', case when terminal then null
        else retry_seconds end
    ),
    case when terminal then 'failure-terminal:'
      else 'failure-retry:' end || p_stage || ':' ||
      workflow.total_claim_count::text
  );

  return query select workflow.id, workflow.state, workflow.stage,
    workflow.assessment_id, workflow.association_id,
    workflow.content_ai_run_id, workflow.processing_asset_id,
    workflow.content_ai_request_hash, workflow.image_candidate_id,
    workflow.ready_package_id, workflow.next_attempt_at, false;
end;
$$;
revoke all on function
  public.veroxa_fail_momo_upload_ready_workflow_v1(
    uuid,uuid,text,text,boolean
  ) from public, anon, authenticated, service_role;
grant execute on function
  public.veroxa_fail_momo_upload_ready_workflow_v1(
    uuid,uuid,text,text,boolean
  ) to service_role;

-- -------------------------------------------------------------------------
-- Team media mutation begins at Ready, never while Client upload evidence is
-- being assessed or prepared. Preserve the historical public signatures as
-- narrow wrappers, while holding their broad implementations privately.
-- -------------------------------------------------------------------------

create or replace function
  veroxa_private.momo_asset_has_completed_upload_ready_v1(
    p_restaurant_id uuid,
    p_asset_id uuid
  )
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_restaurant_id is not null and p_asset_id is not null and exists (
    select 1
    from veroxa_private.momo_upload_ready_workflows_v1 workflow
    join public.veroxa_momo_content_ai_runs run
      on run.id = workflow.content_ai_run_id
     and run.restaurant_id = workflow.restaurant_id
     and run.source_asset_id = workflow.processing_asset_id
     and run.request_hash = workflow.content_ai_request_hash
     and run.source_content_sha256 = workflow.source_content_sha256
     and run.preparation_contract_version =
       'momo-veroxa-ready-2026-08-24-v4'
     and run.decision_mode = 'automation_policy_v2'
     and run.revision_generation = 0
     and run.status = 'pending_review'
    join public.veroxa_momo_ready_packages_v2 ready
      on ready.id = workflow.ready_package_id
     and ready.restaurant_id = workflow.restaurant_id
     and ready.content_ai_run_id = run.id
     and ready.source_asset_id = workflow.processing_asset_id
     and ready.source_content_sha256 = workflow.source_content_sha256
     and ready.status = 'veroxa_ready'
     and not ready.external_write_allowed
    join veroxa_private.momo_ready_images_v4 ready_image
      on ready_image.ready_package_id = ready.id
     and ready_image.restaurant_id = workflow.restaurant_id
     and ready_image.content_ai_run_id = run.id
     and ready_image.candidate_id = workflow.image_candidate_id
     and ready_image.source_asset_id = workflow.processing_asset_id
     and not ready_image.external_write_allowed
    join public.veroxa_momo_media_ai_candidates candidate
      on candidate.id = ready_image.candidate_id
     and candidate.restaurant_id = workflow.restaurant_id
     and candidate.content_ai_run_id = run.id
     and candidate.source_asset_id = workflow.processing_asset_id
     and candidate.workflow_reference_id = workflow.association_id
     and candidate.source_content_sha256 = workflow.source_content_sha256
     and candidate.storage_path = ready_image.storage_path
     and candidate.storage_object_id = ready_image.storage_object_id
     and candidate.storage_object_version =
       ready_image.storage_object_version
     and candidate.content_sha256 = ready_image.content_sha256
     and candidate.output_mime_type = 'image/png'
     and candidate.output_width = ready_image.width
     and candidate.output_height = ready_image.height
     and not candidate.external_write_allowed
    join storage.objects object_record
      on object_record.bucket_id = 'restaurant-media'
     and object_record.name = ready_image.storage_path
     and object_record.id = ready_image.storage_object_id
     and object_record.version = ready_image.storage_object_version
     and coalesce(object_record.metadata ->> 'mimetype', '') = 'image/png'
     and case
       when coalesce(object_record.metadata ->> 'size', '')
         ~ '^[0-9]{1,30}$'
       then (object_record.metadata ->> 'size')::numeric =
         ready_image.file_size::numeric
       else false
     end
    left join veroxa_private.momo_ready_workflow_decisions_v3 decision
      on decision.ready_package_id = ready.id
     and decision.restaurant_id = workflow.restaurant_id
    where workflow.restaurant_id = p_restaurant_id
      and p_asset_id in (workflow.asset_id, workflow.processing_asset_id)
      and workflow.state = 'completed'
      and workflow.stage = 'ready'
      and workflow.completed_at is not null
      and not workflow.external_write_allowed
      and (
        (candidate.status = 'pending_review' and decision.id is null)
        or (
          candidate.status = 'approved'
          and decision.decision = 'approved_for_scheduling'
        )
      )
      and not veroxa_private.momo_source_media_discarded_v1(
        workflow.restaurant_id, workflow.source_content_sha256
      )
  );
$$;
revoke all on function
  veroxa_private.momo_asset_has_completed_upload_ready_v1(uuid,uuid)
  from public, anon, authenticated, service_role;

create or replace function
  veroxa_private.lock_completed_upload_ready_asset_v1(
    p_restaurant_id uuid,
    p_asset_id uuid
  )
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  source_sha256 text;
  source_count integer;
begin
  select pg_catalog.min(workflow.source_content_sha256),
    pg_catalog.count(distinct workflow.source_content_sha256)::integer
  into source_sha256, source_count
  from veroxa_private.momo_upload_ready_workflows_v1 workflow
  where workflow.restaurant_id = p_restaurant_id
    and p_asset_id in (workflow.asset_id, workflow.processing_asset_id)
    and workflow.state = 'completed'
    and workflow.stage = 'ready';
  if source_count <> 1 or source_sha256 is null then
    return false;
  end if;
  perform veroxa_private.lock_momo_source_media_v1(
    p_restaurant_id, source_sha256
  );
  -- The canonical source-media advisory lock is transaction-scoped. Recheck
  -- the full materialization/disposition invariant under that same lock and
  -- keep it held through the caller's delegated mutation statement.
  return veroxa_private.momo_asset_has_completed_upload_ready_v1(
    p_restaurant_id, p_asset_id
  );
end;
$$;
revoke all on function
  veroxa_private.lock_completed_upload_ready_asset_v1(uuid,uuid)
  from public, anon, authenticated, service_role;

alter function public.veroxa_review_momo_media_v1(
  uuid,public.veroxa_review_status_v1,smallint,text,boolean
) rename to veroxa_review_momo_media_pre_upload_ready_v1;
alter function public.veroxa_review_momo_media_pre_upload_ready_v1(
  uuid,public.veroxa_review_status_v1,smallint,text,boolean
) set schema veroxa_private;
revoke all on function
  veroxa_private.veroxa_review_momo_media_pre_upload_ready_v1(
    uuid,public.veroxa_review_status_v1,smallint,text,boolean
  ) from public, anon, authenticated, service_role;

create or replace function public.veroxa_review_momo_media_v1(
  p_asset_id uuid,
  p_status public.veroxa_review_status_v1,
  p_quality_score smallint default null,
  p_quality_notes text default null,
  p_public_use_approved boolean default false
)
returns table (
  review_id uuid,
  asset_id uuid,
  status public.veroxa_review_status_v1,
  public_use_approved boolean,
  reviewed_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  asset public.veroxa_media_assets%rowtype;
begin
  select candidate.* into asset
  from public.veroxa_media_assets candidate
  where candidate.id = p_asset_id;
  if asset.id is null
     or not public.veroxa_current_user_is_team_for_restaurant(
       asset.restaurant_id
     )
     or not veroxa_private.lock_completed_upload_ready_asset_v1(
       asset.restaurant_id, asset.id
     ) then
    raise exception using errcode = '42501',
      message = 'momo_team_ready_media_mutation_required_v1';
  end if;
  return query
  select reviewed.review_id, reviewed.asset_id, reviewed.status,
    reviewed.public_use_approved, reviewed.reviewed_at
  from veroxa_private.veroxa_review_momo_media_pre_upload_ready_v1(
    p_asset_id, p_status, p_quality_score, p_quality_notes,
    p_public_use_approved
  ) reviewed;
end;
$$;
revoke all on function public.veroxa_review_momo_media_v1(
  uuid,public.veroxa_review_status_v1,smallint,text,boolean
) from public, anon, authenticated, service_role;
grant execute on function public.veroxa_review_momo_media_v1(
  uuid,public.veroxa_review_status_v1,smallint,text,boolean
) to authenticated;

alter function public.veroxa_add_momo_media_tag_v1(uuid,uuid,text)
  rename to veroxa_add_momo_media_tag_pre_upload_ready_v1;
alter function public.veroxa_add_momo_media_tag_pre_upload_ready_v1(
  uuid,uuid,text
) set schema veroxa_private;
revoke all on function
  veroxa_private.veroxa_add_momo_media_tag_pre_upload_ready_v1(
    uuid,uuid,text
  ) from public, anon, authenticated, service_role;

create or replace function public.veroxa_add_momo_media_tag_v1(
  p_restaurant_id uuid,
  p_asset_id uuid,
  p_label text
)
returns table (tag_id uuid, asset_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.veroxa_current_user_is_team_for_restaurant(p_restaurant_id)
     or not veroxa_private.lock_completed_upload_ready_asset_v1(
       p_restaurant_id, p_asset_id
     ) then
    raise exception using errcode = '42501',
      message = 'momo_team_ready_media_mutation_required_v1';
  end if;
  return query
  select tagged.tag_id, tagged.asset_id
  from veroxa_private.veroxa_add_momo_media_tag_pre_upload_ready_v1(
    p_restaurant_id, p_asset_id, p_label
  ) tagged;
end;
$$;
revoke all on function
  public.veroxa_add_momo_media_tag_v1(uuid,uuid,text)
  from public, anon, authenticated, service_role;
grant execute on function
  public.veroxa_add_momo_media_tag_v1(uuid,uuid,text)
  to authenticated;

alter function public.veroxa_record_momo_media_reuse_v1(
  uuid,uuid,uuid,text,text
) rename to veroxa_record_momo_media_reuse_pre_upload_ready_v1;
alter function public.veroxa_record_momo_media_reuse_pre_upload_ready_v1(
  uuid,uuid,uuid,text,text
) set schema veroxa_private;
revoke all on function
  veroxa_private.veroxa_record_momo_media_reuse_pre_upload_ready_v1(
    uuid,uuid,uuid,text,text
  ) from public, anon, authenticated, service_role;

create or replace function public.veroxa_record_momo_media_reuse_v1(
  p_restaurant_id uuid,
  p_asset_id uuid,
  p_content_item_id uuid,
  p_platform text,
  p_usage_kind text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.veroxa_current_user_is_team_for_restaurant(p_restaurant_id)
     or not veroxa_private.lock_completed_upload_ready_asset_v1(
       p_restaurant_id, p_asset_id
     ) then
    raise exception using errcode = '42501',
      message = 'momo_team_ready_media_mutation_required_v1';
  end if;
  return veroxa_private.veroxa_record_momo_media_reuse_pre_upload_ready_v1(
    p_restaurant_id, p_asset_id, p_content_item_id,
    p_platform, p_usage_kind
  );
end;
$$;
revoke all on function public.veroxa_record_momo_media_reuse_v1(
  uuid,uuid,uuid,text,text
) from public, anon, authenticated, service_role;
grant execute on function public.veroxa_record_momo_media_reuse_v1(
  uuid,uuid,uuid,text,text
) to authenticated;

-- Recover any already-finalized exact upload-session evidence. Ineligible
-- historical, proxy, Team-private, expired-rights, or non-current media is a
-- deliberate no-op in the private enqueue function.
do $$
declare
  intake record;
begin
  for intake in
    select candidate.id
    from public.veroxa_private_media_assessment_intakes_v1 candidate
    where candidate.status = 'verified'
      and candidate.platform_ready
    order by candidate.verified_at, candidate.id
  loop
    perform veroxa_private.enqueue_momo_upload_ready_workflow_v1(intake.id);
  end loop;
end;
$$;

-- -------------------------------------------------------------------------
-- One signed wake per minute. The wake only asks Sites to claim one internal
-- workflow; it carries no media or restaurant data and authorizes no external
-- platform write. Long image calls remain below the 240-second pg_net bound.
-- -------------------------------------------------------------------------

create extension if not exists supabase_vault with schema vault;
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

create or replace function
  veroxa_private.momo_upload_ready_runtime_secret_v1(p_name text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  secret_count integer;
  secret_value text;
begin
  if not veroxa_private.momo_content_ai_database_boundary_v1() then
    return null;
  end if;
  if p_name not in (
    'momo_upload_ready_endpoint_v1',
    'momo_content_ai_internal_hmac_v1'
  ) then
    return null;
  end if;
  select pg_catalog.count(*)::integer,
    pg_catalog.min(secret.decrypted_secret)
  into secret_count, secret_value
  from vault.decrypted_secrets secret
  where secret.name = p_name;
  if secret_count <> 1 or secret_value is null
     or secret_value is distinct from pg_catalog.btrim(secret_value) then
    return null;
  end if;
  return secret_value;
end;
$$;
revoke all on function
  veroxa_private.momo_upload_ready_runtime_secret_v1(text)
  from public, anon, authenticated, service_role;

create or replace function
  veroxa_private.deliver_momo_upload_ready_wake_v1()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  endpoint text;
  hmac_secret text;
  wake_nonce uuid := extensions.gen_random_uuid();
  signed_at_ms bigint := pg_catalog.floor(extract(epoch from
    pg_catalog.clock_timestamp()) * 1000)::bigint;
  signature text;
  request_id bigint;
  canonical_body constant text := '{"schemaVersion":1}';
  signature_context constant text :=
    'veroxa:momo-upload-ready:v1' || pg_catalog.chr(10) ||
    'POST' || pg_catalog.chr(10) ||
    '/api/internal/momo/upload-ready';
begin
  if not exists (
    select 1
    from veroxa_private.momo_upload_ready_workflows_v1 workflow
    where (
      workflow.state in ('pending','retry_wait')
      and (workflow.next_attempt_at is null
        or workflow.next_attempt_at <= pg_catalog.clock_timestamp())
      and workflow.stage_attempt_count < workflow.max_stage_attempts
      and workflow.total_claim_count < 40
    ) or (
      workflow.state = 'leased'
      and workflow.lease_expires_at <= pg_catalog.clock_timestamp()
    )
  ) then
    return null;
  end if;
  endpoint := veroxa_private.momo_upload_ready_runtime_secret_v1(
    'momo_upload_ready_endpoint_v1'
  );
  hmac_secret := veroxa_private.momo_upload_ready_runtime_secret_v1(
    'momo_content_ai_internal_hmac_v1'
  );
  if endpoint is distinct from
       'https://veroxasystems.com/api/internal/momo/upload-ready'
     or hmac_secret is null or hmac_secret !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  signature := pg_catalog.encode(extensions.hmac(
    pg_catalog.convert_to(
      signature_context || pg_catalog.chr(10) ||
      signed_at_ms::text || pg_catalog.chr(10) || wake_nonce::text ||
      pg_catalog.chr(10) || canonical_body,
      'UTF8'
    ),
    pg_catalog.decode(hmac_secret, 'hex'),
    'sha256'
  ), 'hex');
  select net.http_post(
    url := endpoint,
    headers := pg_catalog.jsonb_build_object(
      'content-type', 'application/json',
      'x-veroxa-upload-ready-timestamp-ms', signed_at_ms::text,
      'x-veroxa-upload-ready-nonce', wake_nonce::text,
      'x-veroxa-upload-ready-signature', signature
    ),
    body := pg_catalog.jsonb_build_object('schemaVersion', 1),
    timeout_milliseconds := 240000
  ) into request_id;
  if request_id is null then
    raise exception using errcode = '58000',
      message = 'momo_upload_ready_delivery_not_queued_v1';
  end if;
  return request_id;
end;
$$;
revoke all on function
  veroxa_private.deliver_momo_upload_ready_wake_v1()
  from public, anon, authenticated, service_role;

do $$
declare
  existing_job record;
begin
  for existing_job in
    select jobid from cron.job
    where jobname = 'veroxa-momo-upload-ready'
  loop
    perform cron.unschedule(existing_job.jobid);
  end loop;
  perform cron.schedule(
    'veroxa-momo-upload-ready',
    '* * * * *',
    'select veroxa_private.deliver_momo_upload_ready_wake_v1();'
  );
end;
$$;

-- Reassert the private-preparation-only production boundary. Connected
-- platform credentials and account writes remain outside this coordinator.
update public.veroxa_momo_runtime_controls
set provider_writes = false,
    review_replies = false,
    website_writes = false,
    external_scheduling = false,
    updated_at = pg_catalog.clock_timestamp();

comment on function
  public.veroxa_finalize_supported_media_and_enqueue_v2(
    uuid,uuid,uuid,text,text,bigint,integer,integer,text,
    jsonb,text,text,text,uuid
  ) is
  'Service-only atomic verified upload finalization and durable Ready-workflow enqueue. It authorizes no external platform action.';
comment on function public.veroxa_begin_media_upload_v1(
  uuid,uuid,text,text,bigint,text,jsonb,jsonb,date,text,text
) is
  'DEPRECATED bounded rollout wrapper. Delegates only to strict supported-media v2 admission; remove after all Clients use v2.';
comment on function
  public.veroxa_finalize_private_media_assessment_intake_v1(
    uuid,uuid,uuid,text,text,bigint,integer,integer,text,
    jsonb,text,text,text,uuid
  ) is
  'DEPRECATED bounded rollout wrapper. Delegates only to atomic v2 finalization plus durable enqueue; remove after all lifecycle callers use v2.';
comment on function
  veroxa_private.deliver_momo_upload_ready_wake_v1() is
  'Queues one signed internal upload-to-Ready wake through pg_net. The leased workflow remains retry-bounded and external-write-disabled.';
