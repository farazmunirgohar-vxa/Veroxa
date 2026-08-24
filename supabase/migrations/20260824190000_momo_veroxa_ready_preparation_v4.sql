-- Forward-only migration: momo_veroxa_ready_preparation_v4.
--
-- Restaurant authority remains restaurant-owned. After a verified upload,
-- Veroxa prepares one byte-attested enhanced image plus factual platform copy.
-- Team enters only at the immutable Ready package: approve for an internal
-- scheduling handoff or reject with typed feedback that creates a new revision.
-- No function in this migration schedules, publishes, connects a provider, or
-- permits an external write.

-- ---------------------------------------------------------------------------
-- Tenant-scoped truth serialization (security follow-up to v3).
-- ---------------------------------------------------------------------------

create or replace function veroxa_private.lock_truth_restaurant_v4()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  first_id uuid;
  second_id uuid;
begin
  first_id := case when tg_op = 'DELETE' then old.restaurant_id
    else new.restaurant_id end;
  second_id := case when tg_op = 'UPDATE' then old.restaurant_id
    else first_id end;
  if first_id is null or second_id is null then
    raise exception using errcode = '23514',
      message = 'truth_restaurant_scope_required_v4';
  end if;
  if first_id::text > second_id::text then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'veroxa-truth-v4:' || second_id::text, 0
    ));
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'veroxa-truth-v4:' || first_id::text, 0
    ));
  else
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'veroxa-truth-v4:' || first_id::text, 0
    ));
    if second_id is distinct from first_id then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
        'veroxa-truth-v4:' || second_id::text, 0
      ));
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function veroxa_private.lock_truth_restaurant_v4()
  from public, anon, authenticated, service_role;

drop trigger if exists aa_veroxa_truth_restaurant_lock_v4
  on public.veroxa_restaurant_truth_fields;
create trigger aa_veroxa_truth_restaurant_lock_v4
before insert or update or delete
on public.veroxa_restaurant_truth_fields
for each row execute function veroxa_private.lock_truth_restaurant_v4();

create or replace function public.veroxa_owner_confirm_all_truth_v2(
  p_restaurant_id uuid,
  p_items jsonb
)
returns table (
  batch_id uuid,
  confirmations_applied integer,
  completed_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  current_count integer;
  item jsonb;
  applied_count integer := 0;
  result_batch_id uuid := gen_random_uuid();
  result_completed_at timestamptz;
begin
  if actor_id is null
     or not public.veroxa_current_user_has_active_restaurant(p_restaurant_id)
     or veroxa_private.momo_evidence_class_for_user_v1(
       p_restaurant_id, actor_id
     ) is distinct from 'real_owner' then
    raise exception using errcode = '42501',
      message = 'active_real_owner_client_required';
  end if;
  if pg_catalog.jsonb_typeof(p_items) is distinct from 'array'
     or pg_catalog.jsonb_array_length(p_items) not between 1 and 128 then
    raise exception using errcode = '22023',
      message = 'complete_owner_truth_items_required';
  end if;
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_items) entry(value)
    where pg_catalog.jsonb_typeof(entry.value) is distinct from 'object'
      or not coalesce(entry.value ?& array[
        'truthFieldId', 'expectedSubjectSnapshotSha256', 'decision',
        'proposedValue', 'notes'
      ], false)
      or entry.value - array[
        'truthFieldId', 'expectedSubjectSnapshotSha256', 'decision',
        'proposedValue', 'notes'
      ] <> '{}'::jsonb
      or pg_catalog.jsonb_typeof(entry.value -> 'truthFieldId')
        is distinct from 'string'
      or entry.value ->> 'truthFieldId' !~
        '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      or pg_catalog.jsonb_typeof(
        entry.value -> 'expectedSubjectSnapshotSha256'
      ) is distinct from 'string'
      or entry.value ->> 'expectedSubjectSnapshotSha256'
        !~ '^[0-9a-f]{64}$'
      or entry.value ->> 'decision' not in ('confirm', 'correct')
      or (
        entry.value -> 'notes' <> 'null'::jsonb
        and (
          pg_catalog.jsonb_typeof(entry.value -> 'notes')
            is distinct from 'string'
          or pg_catalog.char_length(entry.value ->> 'notes') > 2000
        )
      )
      or (
        entry.value ->> 'decision' = 'confirm'
        and entry.value -> 'proposedValue' <> 'null'::jsonb
      )
      or (
        entry.value ->> 'decision' = 'correct'
        and entry.value -> 'proposedValue' = 'null'::jsonb
      )
  ) then
    raise exception using errcode = '22023',
      message = 'valid_complete_owner_truth_items_required';
  end if;
  if (
    select pg_catalog.count(*)
    from (
      select entry.value ->> 'truthFieldId'
      from pg_catalog.jsonb_array_elements(p_items) entry(value)
      group by entry.value ->> 'truthFieldId'
    ) unique_items
  ) <> pg_catalog.jsonb_array_length(p_items) then
    raise exception using errcode = '22023',
      message = 'duplicate_owner_truth_item';
  end if;

  -- Every truth-table writer enters through the trigger above. The same
  -- restaurant-scoped transaction lock excludes phantom current fields
  -- without blocking unrelated restaurants.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'veroxa-truth-v4:' || p_restaurant_id::text, 0
  ));
  select pg_catalog.count(*)::integer into current_count
  from public.veroxa_restaurant_truth_fields field
  where field.restaurant_id = p_restaurant_id
    and field.is_current and field.status <> 'superseded';
  if current_count <> pg_catalog.jsonb_array_length(p_items)
     or exists (
       select 1
       from public.veroxa_restaurant_truth_fields field
       where field.restaurant_id = p_restaurant_id
         and field.is_current and field.status <> 'superseded'
         and not exists (
           select 1
           from pg_catalog.jsonb_array_elements(p_items) entry(value)
           where (entry.value ->> 'truthFieldId')::uuid = field.id
         )
     ) then
    raise exception using errcode = '40001',
      message = 'complete_truth_profile_changed_refresh_required';
  end if;
  perform field.id
  from public.veroxa_restaurant_truth_fields field
  where field.restaurant_id = p_restaurant_id
    and field.is_current and field.status <> 'superseded'
  order by field.id for update;
  for item in
    select entry.value
    from pg_catalog.jsonb_array_elements(p_items) entry(value)
    order by entry.value ->> 'truthFieldId'
  loop
    perform result.confirmation_id
    from public.veroxa_owner_apply_truth_confirmation_v1(
      p_restaurant_id,
      (item ->> 'truthFieldId')::uuid,
      item ->> 'expectedSubjectSnapshotSha256',
      item ->> 'decision',
      case when item ->> 'decision' = 'correct'
        then item -> 'proposedValue' else null::jsonb end,
      nullif(pg_catalog.btrim(item ->> 'notes'), '')
    ) result;
    applied_count := applied_count + 1;
  end loop;
  if applied_count <> current_count then
    raise exception using errcode = '40001',
      message = 'complete_truth_profile_application_incomplete';
  end if;
  result_completed_at := pg_catalog.clock_timestamp();
  return query select result_batch_id, applied_count, result_completed_at;
end;
$$;

revoke all on function public.veroxa_owner_confirm_all_truth_v2(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.veroxa_owner_confirm_all_truth_v2(uuid, jsonb)
  to authenticated;

-- The all-details function above is now the only authenticated write path.
-- Keep the single-field implementation private because the batch function
-- still calls it inside one atomic transaction.
revoke all on function public.veroxa_owner_apply_truth_confirmation_v1(
  uuid, uuid, text, text, jsonb, text
) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Immutable preparation and revision lineage.
-- ---------------------------------------------------------------------------

alter table public.veroxa_momo_content_ai_runs
  add column preparation_contract_version text not null
    default 'momo-ready-original-2026-08-24-v3',
  add column revision_generation smallint not null default 0,
  add column revision_of_run_id uuid references
    public.veroxa_momo_content_ai_runs(id) on delete restrict,
  add column revision_feedback_decision_id uuid references
    veroxa_private.momo_ready_workflow_decisions_v3(id) on delete restrict,
  add column revision_feedback text,
  add column revision_feedback_sha256 text;

alter table public.veroxa_momo_content_ai_runs
  alter column preparation_contract_version
    set default 'momo-veroxa-ready-2026-08-24-v4',
  add constraint momo_content_ai_preparation_contract_v4 check (
    preparation_contract_version in (
      'momo-ready-original-2026-08-24-v3',
      'momo-veroxa-ready-2026-08-24-v4'
    )
  ),
  add constraint momo_content_ai_revision_contract_v4 check (
    (
      revision_generation = 0
      and revision_of_run_id is null
      and revision_feedback_decision_id is null
      and revision_feedback is null
      and revision_feedback_sha256 is null
    ) or (
      preparation_contract_version = 'momo-veroxa-ready-2026-08-24-v4'
      and revision_generation between 1 and 10
      and revision_of_run_id is not null
      and revision_feedback_decision_id is not null
      and revision_feedback is not null
      and revision_feedback = pg_catalog.btrim(revision_feedback)
      and pg_catalog.char_length(revision_feedback) between 4 and 1000
      and revision_feedback !~ '[[:cntrl:]]'
      and revision_feedback_sha256 = pg_catalog.encode(
        extensions.digest(
          pg_catalog.convert_to(revision_feedback, 'UTF8'), 'sha256'
        ), 'hex'
      )
    )
  );

alter table public.veroxa_momo_media_ai_candidates
  add column workflow_mode text not null default 'team_candidate_v1',
  add column content_ai_run_id uuid references
    public.veroxa_momo_content_ai_runs(id) on delete restrict,
  add column workflow_reference_id uuid,
  alter column review_id drop not null,
  drop constraint if exists
    veroxa_momo_media_ai_candida_processing_attestation_versi_check,
  drop constraint if exists veroxa_momo_media_ai_processing_attestation,
  add constraint momo_media_ai_workflow_mode_v4 check (
    (
      workflow_mode = 'team_candidate_v1'
      and review_id is not null
      and content_ai_run_id is null
      and workflow_reference_id is null
      and processing_attestation_version = 'momo-media-ai-processing-v2'
    ) or (
      workflow_mode = 'veroxa_ready_v4'
      and review_id is null
      and content_ai_run_id is not null
      and workflow_reference_id is not null
      and processing_attestation_version = 'momo-media-ai-processing-v3'
    )
  ),
  add constraint momo_media_ai_processing_attestation_v4 check (
    processing_attestation_sha256 = pg_catalog.encode(
      extensions.digest(
        pg_catalog.convert_to(processing_attestation_text, 'UTF8'), 'sha256'
      ), 'hex'
    ) and (
      (
        workflow_mode = 'team_candidate_v1'
        and processing_attestation_text =
          'Momo Media AI standing automation may send each eligible, rights-current, Team-approved private image to OpenAI solely to create one high-fidelity private improvement candidate. It will not alter the original, retry automatically, mark Ready without inspection, or publish anything.'
      ) or (
        workflow_mode = 'veroxa_ready_v4'
        and processing_attestation_text =
          'Veroxa may use the restaurant-authorized, rights-current private image to create one faithful enhancement for an immutable Ready package. The original is preserved, Team must inspect the exact enhanced bytes at Ready, and no provider account write, schedule, post, or other external action is authorized.'
      )
    )
  );

create unique index momo_media_ai_one_ready_candidate_per_run_v4
  on public.veroxa_momo_media_ai_candidates(content_ai_run_id)
  where workflow_mode = 'veroxa_ready_v4';

-- The hosted route keeps the restaurant's JWT and never receives a service
-- role key. Permit only the exact, unregistered PNG path for that actor's one
-- provider-running Ready candidate. This is not general rendition authority:
-- the candidate UUID and output hash must be in the path, the database row
-- must already be at the paid provider boundary, and the policy closes as soon
-- as settlement changes the candidate state.
create or replace function public.veroxa_momo_ready_storage_worker_path_v4(
  p_object_name text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select auth.uid()) is not null
    and exists (
      select 1
      from public.veroxa_momo_media_ai_candidates candidate
      where candidate.workflow_mode = 'veroxa_ready_v4'
        and candidate.requested_by = (select auth.uid())
        and candidate.status = 'provider_running'
        and candidate.provider_called
        and candidate.provider_started_at is not null
        and candidate.storage_path is null
        and candidate.storage_object_id is null
        and candidate.storage_object_version is null
        and candidate.content_sha256 is null
        and candidate.output_mime_type = 'image/png'
        and not candidate.external_write_allowed
        and p_object_name ~ (
          '^restaurants/' || candidate.restaurant_id::text ||
          '/renditions/' || candidate.id::text ||
          '/[0-9a-f]{64}[.]png$'
        )
    ),
    false
  );
$$;

revoke all on function
  public.veroxa_momo_ready_storage_worker_path_v4(text)
  from public, anon, authenticated, service_role;
grant execute on function
  public.veroxa_momo_ready_storage_worker_path_v4(text)
  to authenticated;

drop policy if exists veroxa_restaurant_media_ready_worker_insert_v4
  on storage.objects;
create policy veroxa_restaurant_media_ready_worker_insert_v4
on storage.objects for insert to authenticated
with check (
  bucket_id = 'restaurant-media'
  and public.veroxa_momo_ready_storage_worker_path_v4(name)
);

drop policy if exists veroxa_restaurant_media_ready_worker_select_v4
  on storage.objects;
create policy veroxa_restaurant_media_ready_worker_select_v4
on storage.objects for select to authenticated
using (
  bucket_id = 'restaurant-media'
  and public.veroxa_momo_ready_storage_worker_path_v4(name)
);

drop policy if exists veroxa_restaurant_media_ready_worker_delete_v4
  on storage.objects;
create policy veroxa_restaurant_media_ready_worker_delete_v4
on storage.objects for delete to authenticated
using (
  bucket_id = 'restaurant-media'
  and owner_id = (select auth.uid())::text
  and public.veroxa_momo_ready_storage_worker_path_v4(name)
);

create table veroxa_private.momo_ready_images_v4 (
  id uuid primary key default gen_random_uuid(),
  schema_version text not null default
    'momo-ready-image-2026-08-24-v4'
    check (schema_version = 'momo-ready-image-2026-08-24-v4'),
  restaurant_id uuid not null references
    public.veroxa_restaurants(id) on delete restrict,
  ready_package_id uuid not null unique references
    public.veroxa_momo_ready_packages_v2(id) on delete restrict,
  content_ai_run_id uuid not null unique references
    public.veroxa_momo_content_ai_runs(id) on delete restrict,
  candidate_id uuid not null unique references
    public.veroxa_momo_media_ai_candidates(id) on delete restrict,
  source_asset_id uuid not null references
    public.veroxa_media_assets(id) on delete restrict,
  storage_path text not null unique,
  storage_object_id uuid not null,
  storage_object_version text not null,
  mime_type text not null check (mime_type = 'image/png'),
  file_size bigint not null check (file_size between 1 and 52428800),
  width integer not null check (width = 2048),
  height integer not null check (height = 2048),
  content_sha256 text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  revision_generation smallint not null check (
    revision_generation between 0 and 10
  ),
  revision_of_ready_package_id uuid references
    public.veroxa_momo_ready_packages_v2(id) on delete restrict,
  feedback_decision_id uuid references
    veroxa_private.momo_ready_workflow_decisions_v3(id) on delete restrict,
  bound_at timestamptz not null default pg_catalog.clock_timestamp(),
  external_write_allowed boolean not null default false
    check (not external_write_allowed),
  check (
    (revision_generation = 0 and revision_of_ready_package_id is null
      and feedback_decision_id is null)
    or (revision_generation > 0 and revision_of_ready_package_id is not null
      and feedback_decision_id is not null)
  )
);

create trigger momo_ready_images_v4_append_only
before update or delete on veroxa_private.momo_ready_images_v4
for each row execute function veroxa_private.momo_v2_append_only_guard();
alter table veroxa_private.momo_ready_images_v4 enable row level security;
alter table veroxa_private.momo_ready_images_v4 force row level security;
revoke all on table veroxa_private.momo_ready_images_v4
  from public, anon, authenticated, service_role;

create table veroxa_private.momo_ready_revision_requests_v4 (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references
    public.veroxa_restaurants(id) on delete restrict,
  rejected_ready_package_id uuid not null unique references
    public.veroxa_momo_ready_packages_v2(id) on delete restrict,
  feedback_decision_id uuid not null unique references
    veroxa_private.momo_ready_workflow_decisions_v3(id) on delete restrict,
  replacement_content_ai_run_id uuid not null unique references
    public.veroxa_momo_content_ai_runs(id) on delete restrict,
  feedback text not null check (
    feedback = pg_catalog.btrim(feedback)
    and pg_catalog.char_length(feedback) between 4 and 1000
    and feedback !~ '[[:cntrl:]]'
  ),
  feedback_sha256 text not null check (feedback_sha256 ~ '^[0-9a-f]{64}$'),
  state text not null default 'queued' check (state = 'queued'),
  queued_at timestamptz not null default pg_catalog.clock_timestamp(),
  external_write_allowed boolean not null default false
    check (not external_write_allowed)
);

create trigger momo_ready_revision_requests_v4_append_only
before update or delete on veroxa_private.momo_ready_revision_requests_v4
for each row execute function veroxa_private.momo_v2_append_only_guard();
alter table veroxa_private.momo_ready_revision_requests_v4
  enable row level security;
alter table veroxa_private.momo_ready_revision_requests_v4
  force row level security;
revoke all on table veroxa_private.momo_ready_revision_requests_v4
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Restaurant- or Team-initiated Veroxa image preparation for one exact run.
-- ---------------------------------------------------------------------------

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
  run public.veroxa_momo_content_ai_runs%rowtype;
  rights public.veroxa_media_rights%rowtype;
  source_object record;
  wallet veroxa_private.momo_media_ai_wallets%rowtype;
  existing public.veroxa_momo_media_ai_candidates%rowtype;
  snapshot jsonb;
  attestation_sha256 text;
begin
  if actor_id is null or not (
    public.veroxa_current_user_has_active_restaurant(p_restaurant_id)
    or public.veroxa_current_user_is_team_for_restaurant(p_restaurant_id)
  ) then
    raise exception using errcode = '42501',
      message = 'active_momo_ready_preparer_required_v4';
  end if;
  if p_source_asset_id is null or p_workflow_reference_id is null
     or p_goal is distinct from 'professional_food_finish'
     or p_preset_key is distinct from 'instagram_square'
     or p_quality is distinct from 'high'
     or p_alt_text is null or p_alt_text is distinct from btrim(p_alt_text)
     or char_length(p_alt_text) not between 1 and 280
     or p_idempotency_hash !~ '^[0-9a-f]{64}$'
     or p_request_hash !~ '^[0-9a-f]{64}$'
     or p_processing_attestation_text is distinct from
       'Veroxa may use the restaurant-authorized, rights-current private image to create one faithful enhancement for an immutable Ready package. The original is preserved, Team must inspect the exact enhanced bytes at Ready, and no provider account write, schedule, post, or other external action is authorized.' then
    raise exception using errcode = '22023',
      message = 'invalid_momo_ready_image_request_v4';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'momo-ready-image-v4:' || p_restaurant_id::text || ':' ||
      p_source_asset_id::text, 0
  ));

  select candidate.* into run
  from public.veroxa_momo_content_ai_runs candidate
  where candidate.restaurant_id = p_restaurant_id
    and candidate.source_asset_id = p_source_asset_id
    and candidate.decision_mode = 'automation_policy_v2'
    and candidate.preparation_contract_version =
      'momo-veroxa-ready-2026-08-24-v4'
    and candidate.status in (
      'reserved', 'provider_running', 'result_staged', 'pending_review'
    )
    and (
      (
        candidate.revision_generation = 0
        and exists (
          select 1
          from public.veroxa_media_restaurant_associations_v1 association
          where association.id = p_workflow_reference_id
            and association.restaurant_id = candidate.restaurant_id
            and association.asset_id = candidate.source_asset_id
            and association.rights_id = candidate.rights_id
            and association.source_content_sha256 =
              candidate.source_content_sha256
            and association.association =
              'represents_current_restaurant_offering'
            and association.evidence_class = 'real_owner'
        )
      ) or (
        candidate.revision_generation > 0
        and candidate.revision_feedback_decision_id =
          p_workflow_reference_id
      )
    )
  order by candidate.revision_generation desc,
    candidate.requested_at desc, candidate.id desc
  limit 1
  for update;
  if run.id is null
     or run.target_platforms <> '["facebook","google_business","instagram"]'::jsonb
     or not veroxa_private.momo_content_ai_current_evidence_v1(
       run.id, run.requested_by
     ) then
    raise exception using errcode = '23514',
      message = 'momo_ready_image_run_not_current_v4';
  end if;

  select candidate.* into existing
  from public.veroxa_momo_media_ai_candidates candidate
  where candidate.content_ai_run_id = run.id
    and candidate.workflow_mode = 'veroxa_ready_v4';
  if found then
    if existing.workflow_reference_id is distinct from
         p_workflow_reference_id
       or existing.request_hash is distinct from p_request_hash
       or existing.idempotency_hash is distinct from p_idempotency_hash
       or existing.source_content_sha256 is distinct from
         run.source_content_sha256 then
      raise exception using errcode = '23505',
        message = 'momo_ready_image_idempotency_conflict_v4';
    end if;
    return query select existing.id, existing.status,
      existing.source_storage_path, existing.source_mime_type,
      existing.source_file_size, existing.source_content_sha256,
      existing.output_width, existing.output_height,
      existing.intended_use, existing.evidence_class,
      existing.reserved_microusd, run.id,
      existing.workflow_reference_id, run.revision_feedback;
    return;
  end if;

  select candidate.* into rights
  from public.veroxa_media_rights candidate
  where candidate.id = run.rights_id
    and candidate.restaurant_id = run.restaurant_id
    and candidate.asset_id = run.source_asset_id
    and candidate.rights_status = 'confirmed'
    and candidate.evidence_class = 'real_owner'
    and candidate.attestation_version = 'momo-media-rights-v1'
    and candidate.attestation_sha256 = run.rights_attestation_sha256
    and (candidate.valid_from is null or candidate.valid_from <= now())
    and (candidate.expires_at is null or candidate.expires_at > now())
    and candidate.usage_scope @>
      '["facebook","google_business","instagram"]'::jsonb;
  select object.id, object.version, object.metadata into source_object
  from storage.objects object
  where object.bucket_id = 'restaurant-media'
    and object.name = run.source_storage_path;
  select candidate.* into wallet
  from veroxa_private.momo_media_ai_wallets candidate
  where candidate.restaurant_id = run.restaurant_id
  for update;
  if rights.id is null or source_object.id is distinct from
       run.source_storage_object_id
     or source_object.version is distinct from
       run.source_storage_object_version
     or coalesce(source_object.metadata ->> 'mimetype', '') <>
       run.source_mime_type
     or coalesce((source_object.metadata ->> 'size')::bigint, -1) <>
       run.source_file_size
     or wallet.restaurant_id is null or not wallet.enabled
     or not wallet.standing_automation_authorized
     or wallet.standing_automation_version <> 'momo-media-ai-standing-v1'
     or wallet.model <> 'gpt-image-2'
     or wallet.high_reservation_microusd <> 20000000
     or wallet.automatic_authorization_threshold_microusd < 20000000
     or not exists (
       select 1 from public.veroxa_momo_runtime_controls control
       where control.restaurant_id = run.restaurant_id
         and control.ai_live_calls
         and not control.provider_writes and not control.review_replies
         and not control.website_writes and not control.external_scheduling
     ) then
    raise exception using errcode = '23514',
      message = 'momo_ready_image_evidence_not_current_v4';
  end if;

  attestation_sha256 := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(p_processing_attestation_text, 'UTF8'), 'sha256'
  ), 'hex');
  snapshot := pg_catalog.jsonb_build_object(
    'schemaVersion', 4,
    'restaurantId', run.restaurant_id,
    'contentAiRunId', run.id,
    'workflowReferenceId', p_workflow_reference_id,
    'sourceAssetId', run.source_asset_id,
    'sourceContentSha256', run.source_content_sha256,
    'sourceStorageObjectVersion', run.source_storage_object_version,
    'rightsId', run.rights_id,
    'rightsAttestationSha256', run.rights_attestation_sha256,
    'targetPlatforms', run.target_platforms,
    'revisionGeneration', run.revision_generation,
    'revisionFeedbackSha256', run.revision_feedback_sha256,
    'goal', p_goal,
    'presetKey', p_preset_key,
    'quality', p_quality,
    'outputWidth', 2048,
    'outputHeight', 2048,
    'model', wallet.model,
    'promptVersion', 'momo-media-ai-v2',
    'externalWriteAllowed', false
  );
  insert into public.veroxa_momo_media_ai_candidates (
    restaurant_id, source_asset_id, source_storage_path,
    source_storage_object_id, source_storage_object_version,
    source_mime_type, source_file_size, source_content_sha256,
    evidence_class, rights_id, rights_attestation_version,
    rights_attestation_sha256, review_id, goal, preset_key, intended_use,
    quality, output_width, output_height, alt_text, model, prompt_version,
    pricing_version, idempotency_hash, request_hash, request_snapshot,
    processing_attestation_version, processing_attestation_text,
    processing_attestation_sha256, requested_by, reserved_microusd,
    workflow_mode, content_ai_run_id, workflow_reference_id
  ) values (
    run.restaurant_id, run.source_asset_id, run.source_storage_path,
    run.source_storage_object_id, run.source_storage_object_version,
    run.source_mime_type, run.source_file_size, run.source_content_sha256,
    'real_owner', run.rights_id, rights.attestation_version,
    run.rights_attestation_sha256, null, p_goal, p_preset_key, 'instagram',
    p_quality, 2048, 2048, p_alt_text, wallet.model, 'momo-media-ai-v2',
    wallet.pricing_version, p_idempotency_hash, p_request_hash, snapshot,
    'momo-media-ai-processing-v3', p_processing_attestation_text,
    attestation_sha256, actor_id, wallet.high_reservation_microusd,
    'veroxa_ready_v4', run.id, p_workflow_reference_id
  ) returning id into candidate_id;
  candidate_status := 'reserved';
  source_storage_path := run.source_storage_path;
  source_mime_type := run.source_mime_type;
  source_file_size := run.source_file_size;
  source_content_sha256 := run.source_content_sha256;
  output_width := 2048;
  output_height := 2048;
  intended_use := 'instagram';
  evidence_class := 'real_owner';
  reserved_microusd := wallet.high_reservation_microusd;
  content_ai_run_id := run.id;
  workflow_reference_id := p_workflow_reference_id;
  revision_feedback := run.revision_feedback;
  return next;
exception
  when unique_violation then
    raise exception using errcode = '23505',
      message = 'momo_ready_image_concurrent_reservation_v4';
end;
$$;

revoke all on function public.veroxa_reserve_momo_ready_image_v4(
  uuid, uuid, uuid, text, text, text, text, text, text, text
) from public, anon, authenticated, service_role;
grant execute on function public.veroxa_reserve_momo_ready_image_v4(
  uuid, uuid, uuid, text, text, text, text, text, text, text
) to authenticated;

create or replace function public.veroxa_start_momo_media_ai_provider_v2(
  p_candidate_id uuid,
  p_request_hash text,
  p_actor_id uuid
)
returns table (
  candidate_id uuid,
  should_call boolean,
  candidate_status text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  candidate public.veroxa_momo_media_ai_candidates%rowtype;
  run public.veroxa_momo_content_ai_runs%rowtype;
begin
  select row_value.* into candidate
  from public.veroxa_momo_media_ai_candidates row_value
  where row_value.id = p_candidate_id
  for update;
  if candidate.id is null then
    raise exception using errcode = '42501',
      message = 'momo_media_ai_candidate_required_v2';
  end if;
  if candidate.workflow_mode = 'team_candidate_v1' then
    return query select legacy.candidate_id, legacy.should_call,
      legacy.candidate_status
    from public.veroxa_start_momo_media_ai_provider_v1(
      p_candidate_id, p_request_hash, p_actor_id
    ) legacy;
    return;
  end if;
  select row_value.* into run
  from public.veroxa_momo_content_ai_runs row_value
  where row_value.id = candidate.content_ai_run_id
  for key share;
  if candidate.workflow_mode <> 'veroxa_ready_v4'
     or p_actor_id is null
     or candidate.requested_by is distinct from p_actor_id
     or candidate.request_hash is distinct from p_request_hash
     or run.id is null
     or not veroxa_private.momo_actor_has_operational_membership_v1(
       candidate.restaurant_id, p_actor_id
     )
     or not veroxa_private.momo_content_ai_current_evidence_v1(
       run.id, run.requested_by
     ) then
    raise exception using errcode = '42501',
      message = 'momo_ready_image_actor_or_evidence_rejected_v4';
  end if;
  if candidate.status <> 'reserved' then
    return query select candidate.id, false, candidate.status;
    return;
  end if;
  if not exists (
       select 1 from veroxa_private.momo_media_ai_wallets wallet
       where wallet.restaurant_id = candidate.restaurant_id
         and wallet.enabled and wallet.standing_automation_authorized
         and wallet.standing_automation_version = 'momo-media-ai-standing-v1'
         and wallet.model = candidate.model
         and wallet.pricing_version = candidate.pricing_version
         and candidate.reserved_microusd = wallet.high_reservation_microusd
         and candidate.reserved_microusd <=
           wallet.automatic_authorization_threshold_microusd
     )
     or not exists (
       select 1 from public.veroxa_momo_runtime_controls control
       where control.restaurant_id = candidate.restaurant_id
         and control.ai_live_calls
         and not control.provider_writes and not control.review_replies
         and not control.website_writes and not control.external_scheduling
     ) then
    update public.veroxa_momo_media_ai_candidates target
    set status = 'failed', accounted_microusd = 0,
      accounting_basis = 'zero_pre_provider', provider_usage = null,
      provider_error_code = 'ready_image_preflight_invalidated',
      updated_at = pg_catalog.clock_timestamp()
    where target.id = candidate.id;
    return query select candidate.id, false, 'failed'::text;
    return;
  end if;
  update public.veroxa_momo_media_ai_candidates target
  set status = 'provider_running', provider_called = true,
    provider_started_at = pg_catalog.clock_timestamp(),
    updated_at = pg_catalog.clock_timestamp()
  where target.id = candidate.id and target.status = 'reserved';
  return query select candidate.id, true, 'provider_running'::text;
end;
$$;

revoke all on function public.veroxa_start_momo_media_ai_provider_v2(
  uuid, text, uuid
) from public, anon, authenticated, service_role;
grant execute on function public.veroxa_start_momo_media_ai_provider_v2(
  uuid, text, uuid
) to service_role;

-- Terminal settlement is exact-replay safe for restaurant-requested Ready
-- candidates. The legacy Team workflow still delegates unchanged to v1.
create or replace function public.veroxa_complete_momo_media_ai_candidate_v2(
  p_candidate_id uuid,
  p_request_hash text,
  p_provider_request_id text,
  p_storage_path text,
  p_file_size bigint,
  p_width integer,
  p_height integer,
  p_content_sha256 text,
  p_accounted_microusd bigint,
  p_accounting_basis text,
  p_provider_usage jsonb,
  p_actor_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  candidate public.veroxa_momo_media_ai_candidates%rowtype;
begin
  select target.* into candidate
  from public.veroxa_momo_media_ai_candidates target
  where target.id = p_candidate_id
  for update;
  if candidate.id is null then
    raise exception using errcode = '42501',
      message = 'momo_media_ai_candidate_required_v2';
  end if;
  if candidate.workflow_mode = 'team_candidate_v1' then
    return public.veroxa_complete_momo_media_ai_candidate_v1(
      p_candidate_id, p_request_hash, p_provider_request_id,
      p_storage_path, p_file_size, p_width, p_height, p_content_sha256,
      p_accounted_microusd, p_accounting_basis, p_provider_usage, p_actor_id
    );
  end if;
  if candidate.workflow_mode <> 'veroxa_ready_v4'
     or p_actor_id is null
     or candidate.requested_by is distinct from p_actor_id
     or candidate.request_hash is distinct from p_request_hash then
    raise exception using errcode = '42501',
      message = 'momo_ready_image_settler_required_v4';
  end if;
  if candidate.status in ('pending_review', 'approved', 'rejected') then
    if candidate.provider_request_id is distinct from
         pg_catalog.btrim(p_provider_request_id)
       or candidate.storage_path is distinct from p_storage_path
       or candidate.file_size is distinct from p_file_size
       or candidate.output_width is distinct from p_width
       or candidate.output_height is distinct from p_height
       or candidate.content_sha256 is distinct from p_content_sha256
       or candidate.accounted_microusd is distinct from p_accounted_microusd
       or candidate.accounting_basis is distinct from p_accounting_basis
       or candidate.provider_usage is distinct from p_provider_usage then
      raise exception using errcode = '23505',
        message = 'momo_ready_image_completion_replay_conflict_v4';
    end if;
    return candidate.id;
  end if;
  return public.veroxa_complete_momo_media_ai_candidate_v1(
    p_candidate_id, p_request_hash, p_provider_request_id,
    p_storage_path, p_file_size, p_width, p_height, p_content_sha256,
    p_accounted_microusd, p_accounting_basis, p_provider_usage, p_actor_id
  );
end;
$$;

revoke all on function public.veroxa_complete_momo_media_ai_candidate_v2(
  uuid, text, text, text, bigint, integer, integer, text, bigint, text,
  jsonb, uuid
) from public, anon, authenticated, service_role;
grant execute on function public.veroxa_complete_momo_media_ai_candidate_v2(
  uuid, text, text, text, bigint, integer, integer, text, bigint, text,
  jsonb, uuid
) to service_role;

create or replace function public.veroxa_fail_momo_media_ai_candidate_v2(
  p_candidate_id uuid,
  p_request_hash text,
  p_error_code text,
  p_actor_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  candidate public.veroxa_momo_media_ai_candidates%rowtype;
begin
  select target.* into candidate
  from public.veroxa_momo_media_ai_candidates target
  where target.id = p_candidate_id
  for update;
  if candidate.id is null then
    raise exception using errcode = '42501',
      message = 'momo_media_ai_candidate_required_v2';
  end if;
  if candidate.workflow_mode = 'team_candidate_v1' then
    return public.veroxa_fail_momo_media_ai_candidate_v1(
      p_candidate_id, p_request_hash, p_error_code, p_actor_id
    );
  end if;
  if candidate.workflow_mode <> 'veroxa_ready_v4'
     or p_actor_id is null
     or candidate.requested_by is distinct from p_actor_id
     or candidate.request_hash is distinct from p_request_hash then
    raise exception using errcode = '42501',
      message = 'momo_ready_image_settler_required_v4';
  end if;
  if candidate.status = 'failed' then
    if candidate.provider_error_code is distinct from p_error_code then
      raise exception using errcode = '23505',
        message = 'momo_ready_image_failure_replay_conflict_v4';
    end if;
    return candidate.id;
  end if;
  return public.veroxa_fail_momo_media_ai_candidate_v1(
    p_candidate_id, p_request_hash, p_error_code, p_actor_id
  );
end;
$$;

revoke all on function public.veroxa_fail_momo_media_ai_candidate_v2(
  uuid, text, text, uuid
) from public, anon, authenticated, service_role;
grant execute on function public.veroxa_fail_momo_media_ai_candidate_v2(
  uuid, text, text, uuid
) to service_role;

-- ---------------------------------------------------------------------------
-- Ready is materialized only after both factual copy and verified PNG bytes
-- are complete. Either provider may finish first; the last completion wins.
-- ---------------------------------------------------------------------------

alter function veroxa_private.momo_materialize_veroxa_ready_v2(jsonb)
  rename to momo_materialize_veroxa_ready_pre_v4;
revoke all on function
  veroxa_private.momo_materialize_veroxa_ready_pre_v4(jsonb)
  from public, anon, authenticated, service_role;

create or replace function veroxa_private.momo_materialize_veroxa_ready_v2(
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  run public.veroxa_momo_content_ai_runs%rowtype;
  candidate public.veroxa_momo_media_ai_candidates%rowtype;
  existing_image veroxa_private.momo_ready_images_v4%rowtype;
  result jsonb;
  ready_id uuid;
  prior_ready_id uuid;
  object_record record;
begin
  if not veroxa_private.momo_jsonb_exact_keys_v2(
    p_payload, array['runId', 'requestHash']
  ) then
    raise exception using errcode = '22023',
      message = 'invalid_momo_ready_v4';
  end if;

  select target.* into run
  from public.veroxa_momo_content_ai_runs target
  where target.id = (p_payload ->> 'runId')::uuid
    and target.request_hash = p_payload ->> 'requestHash';
  if run.id is null then
    raise exception using errcode = '23514',
      message = 'momo_ready_run_mismatch_v4';
  end if;

  if run.preparation_contract_version <>
       'momo-veroxa-ready-2026-08-24-v4' then
    return veroxa_private.momo_materialize_veroxa_ready_pre_v4(p_payload);
  end if;

  select image.* into existing_image
  from veroxa_private.momo_ready_images_v4 image
  where image.content_ai_run_id = run.id;
  if existing_image.id is not null then
    return pg_catalog.jsonb_build_object(
      'readyPackageId', existing_image.ready_package_id,
      'runId', run.id,
      'status', 'veroxa_ready',
      'enhancedImageContentSha256', existing_image.content_sha256,
      'externalWriteAllowed', false
    );
  end if;

  if run.status in ('reserved', 'provider_running', 'result_staged') then
    return pg_catalog.jsonb_build_object(
      'runId', run.id,
      'status', 'awaiting_content_preparation',
      'externalWriteAllowed', false
    );
  end if;
  if run.status <> 'pending_review' then
    return pg_catalog.jsonb_build_object(
      'runId', run.id,
      'status', 'content_preparation_not_ready',
      'externalWriteAllowed', false
    );
  end if;

  select target.* into candidate
  from public.veroxa_momo_media_ai_candidates target
  where target.content_ai_run_id = run.id
    and target.workflow_mode = 'veroxa_ready_v4';
  if candidate.id is null or candidate.status in (
    'reserved', 'provider_running'
  ) then
    return pg_catalog.jsonb_build_object(
      'runId', run.id,
      'status', 'awaiting_image_preparation',
      'externalWriteAllowed', false
    );
  end if;
  if candidate.status = 'failed' then
    return pg_catalog.jsonb_build_object(
      'runId', run.id,
      'candidateId', candidate.id,
      'status', 'image_preparation_failed',
      'externalWriteAllowed', false
    );
  end if;

  select object.id, object.version, object.metadata into object_record
  from storage.objects object
  where object.bucket_id = 'restaurant-media'
    and object.name = candidate.storage_path;
  if candidate.status <> 'pending_review'
     or candidate.restaurant_id is distinct from run.restaurant_id
     or candidate.source_asset_id is distinct from run.source_asset_id
     or candidate.source_storage_path is distinct from run.source_storage_path
     or candidate.source_storage_object_id is distinct from
       run.source_storage_object_id
     or candidate.source_storage_object_version is distinct from
       run.source_storage_object_version
     or candidate.source_content_sha256 is distinct from
       run.source_content_sha256
     or candidate.content_sha256 is null
     or candidate.content_sha256 !~ '^[0-9a-f]{64}$'
     or candidate.output_mime_type <> 'image/png'
     or candidate.output_width <> 2048
     or candidate.output_height <> 2048
     or object_record.id is distinct from candidate.storage_object_id
     or object_record.version is distinct from candidate.storage_object_version
     or coalesce(object_record.metadata ->> 'mimetype', '') <> 'image/png'
     or coalesce((object_record.metadata ->> 'size')::bigint, -1) <>
       candidate.file_size
     or not veroxa_private.momo_content_ai_current_evidence_v1(
       run.id, run.requested_by
     ) then
    raise exception using errcode = '23514',
      message = 'momo_ready_enhanced_image_evidence_invalid_v4';
  end if;

  result := veroxa_private.momo_materialize_veroxa_ready_pre_v4(p_payload);
  ready_id := (result ->> 'readyPackageId')::uuid;
  if ready_id is null or result ->> 'status' <> 'veroxa_ready' then
    raise exception using errcode = '23514',
      message = 'momo_ready_copy_materialization_failed_v4';
  end if;

  if run.revision_generation > 0 then
    select ready.id into prior_ready_id
    from public.veroxa_momo_ready_packages_v2 ready
    where ready.content_ai_run_id = run.revision_of_run_id;
    if prior_ready_id is null or not exists (
      select 1
      from veroxa_private.momo_ready_workflow_decisions_v3 decision
      where decision.id = run.revision_feedback_decision_id
        and decision.restaurant_id = run.restaurant_id
        and decision.ready_package_id = prior_ready_id
        and decision.decision = 'rejected'
        and decision.decision_reason = run.revision_feedback
    ) then
      raise exception using errcode = '23514',
        message = 'momo_ready_revision_lineage_invalid_v4';
    end if;
  end if;

  insert into veroxa_private.momo_ready_images_v4 (
    restaurant_id, ready_package_id, content_ai_run_id, candidate_id,
    source_asset_id, storage_path, storage_object_id,
    storage_object_version, mime_type, file_size, width, height,
    content_sha256, revision_generation, revision_of_ready_package_id,
    feedback_decision_id
  ) values (
    run.restaurant_id, ready_id, run.id, candidate.id,
    run.source_asset_id, candidate.storage_path, candidate.storage_object_id,
    candidate.storage_object_version, 'image/png', candidate.file_size,
    candidate.output_width, candidate.output_height,
    candidate.content_sha256, run.revision_generation, prior_ready_id,
    run.revision_feedback_decision_id
  ) returning * into existing_image;

  return result || pg_catalog.jsonb_build_object(
    'enhancedImageContentSha256', existing_image.content_sha256,
    'revisionGeneration', existing_image.revision_generation,
    'externalWriteAllowed', false
  );
exception
  when invalid_text_representation or numeric_value_out_of_range then
    raise exception using errcode = '22023',
      message = 'invalid_momo_ready_v4';
end;
$$;

revoke all on function
  veroxa_private.momo_materialize_veroxa_ready_v2(jsonb)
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
  run public.veroxa_momo_content_ai_runs%rowtype;
begin
  select target.* into candidate
  from public.veroxa_momo_media_ai_candidates target
  where target.id = p_candidate_id;
  if actor_id is null or candidate.id is null
     or candidate.workflow_mode <> 'veroxa_ready_v4'
     or not (
       (
         candidate.requested_by = actor_id
         and veroxa_private.momo_actor_has_operational_membership_v1(
           candidate.restaurant_id, actor_id
         )
       )
       or public.veroxa_current_user_is_team_for_restaurant(
         candidate.restaurant_id
       )
     ) then
    raise exception using errcode = '42501',
      message = 'momo_ready_image_finalizer_required_v4';
  end if;
  select target.* into run
  from public.veroxa_momo_content_ai_runs target
  where target.id = candidate.content_ai_run_id;
  if run.id is null or run.restaurant_id <> candidate.restaurant_id then
    raise exception using errcode = '23514',
      message = 'momo_ready_image_run_mismatch_v4';
  end if;
  return veroxa_private.momo_materialize_veroxa_ready_v2(
    pg_catalog.jsonb_build_object(
      'runId', run.id,
      'requestHash', run.request_hash
    )
  );
end;
$$;

revoke all on function public.veroxa_finalize_momo_ready_image_v4(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.veroxa_finalize_momo_ready_image_v4(uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Team review is image-bound. The v3 status shape remains compatible, while
-- a v4 blocker prevents approval if the immutable enhanced bytes drift.
-- ---------------------------------------------------------------------------

alter function public.veroxa_momo_ready_review_status_v3(uuid, uuid)
  rename to veroxa_momo_ready_review_status_pre_v4;
revoke all on function
  public.veroxa_momo_ready_review_status_pre_v4(uuid, uuid)
  from public, anon, authenticated, service_role;

create or replace function public.veroxa_momo_ready_review_status_v3(
  p_restaurant_id uuid,
  p_ready_package_id uuid default null
)
returns table (
  ready_package_id uuid,
  review_state text,
  terminal_decision text,
  decision_review_snapshot_sha256 text,
  decision_id uuid,
  decided_by uuid,
  decided_at timestamptz,
  rejection_reason text,
  feedback_capture_status text,
  scheduling_queue_state text,
  current_review_snapshot_sha256 text,
  snapshot_current boolean,
  can_enter_scheduling_queue boolean,
  source_excluded boolean,
  external_write_allowed boolean,
  blocker_codes jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
     or not public.veroxa_current_user_is_team_for_restaurant(
       p_restaurant_id
     ) then
    raise exception using errcode = '42501',
      message = 'momo_ready_team_review_required_v4';
  end if;

  return query
  with base as materialized (
    select status.*
    from public.veroxa_momo_ready_review_status_pre_v4(
      p_restaurant_id, p_ready_package_id
    ) status
  ), evidence as materialized (
    select base.ready_package_id,
      run.preparation_contract_version,
      exists (
        select 1
        from veroxa_private.momo_ready_images_v4 image
        join public.veroxa_momo_media_ai_candidates candidate
          on candidate.id = image.candidate_id
         and candidate.content_ai_run_id = image.content_ai_run_id
         and candidate.restaurant_id = image.restaurant_id
         and candidate.content_sha256 = image.content_sha256
         and candidate.storage_path = image.storage_path
         and candidate.storage_object_id = image.storage_object_id
         and candidate.storage_object_version = image.storage_object_version
         and candidate.status in ('pending_review', 'approved', 'rejected')
        join storage.objects object
          on object.bucket_id = 'restaurant-media'
         and object.name = image.storage_path
         and object.id = image.storage_object_id
         and object.version = image.storage_object_version
         and coalesce(object.metadata ->> 'mimetype', '') = image.mime_type
         and coalesce((object.metadata ->> 'size')::bigint, -1) =
           image.file_size
        where image.ready_package_id = base.ready_package_id
          and image.restaurant_id = p_restaurant_id
          and not image.external_write_allowed
      ) as image_current
    from base
    join public.veroxa_momo_ready_packages_v2 ready
      on ready.id = base.ready_package_id
    join public.veroxa_momo_content_ai_runs run
      on run.id = ready.content_ai_run_id
  )
  select base.ready_package_id,
    case
      when evidence.preparation_contract_version =
           'momo-veroxa-ready-2026-08-24-v4'
       and not evidence.image_current
       and base.terminal_decision is null then 'blocked'
      else base.review_state
    end,
    base.terminal_decision,
    base.decision_review_snapshot_sha256,
    base.decision_id,
    base.decided_by,
    base.decided_at,
    base.rejection_reason,
    base.feedback_capture_status,
    base.scheduling_queue_state,
    base.current_review_snapshot_sha256,
    base.snapshot_current and (
      evidence.preparation_contract_version <>
        'momo-veroxa-ready-2026-08-24-v4'
      or evidence.image_current
    ),
    base.can_enter_scheduling_queue and (
      evidence.preparation_contract_version <>
        'momo-veroxa-ready-2026-08-24-v4'
      or evidence.image_current
    ),
    base.source_excluded,
    false,
    case
      when evidence.preparation_contract_version =
           'momo-veroxa-ready-2026-08-24-v4'
       and not evidence.image_current
       and base.terminal_decision is null
        then veroxa_private.momo_ready_v2_blockers_v1(
          base.blocker_codes, 'enhanced_ready_image_required_v4'
        )
      else base.blocker_codes
    end
  from base
  join evidence using (ready_package_id)
  order by base.ready_package_id;
end;
$$;

revoke all on function public.veroxa_momo_ready_review_status_v3(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.veroxa_momo_ready_review_status_v3(uuid, uuid)
  to authenticated;

create or replace function
  veroxa_private.validate_momo_ready_image_decision_v4()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  run public.veroxa_momo_content_ai_runs%rowtype;
  image veroxa_private.momo_ready_images_v4%rowtype;
  candidate public.veroxa_momo_media_ai_candidates%rowtype;
begin
  select content.* into run
  from public.veroxa_momo_ready_packages_v2 ready
  join public.veroxa_momo_content_ai_runs content
    on content.id = ready.content_ai_run_id
  where ready.id = new.ready_package_id
    and ready.restaurant_id = new.restaurant_id;
  if run.preparation_contract_version <>
       'momo-veroxa-ready-2026-08-24-v4' then
    return new;
  end if;
  select bound.* into image
  from veroxa_private.momo_ready_images_v4 bound
  where bound.ready_package_id = new.ready_package_id
    and bound.restaurant_id = new.restaurant_id;
  select prepared.* into candidate
  from public.veroxa_momo_media_ai_candidates prepared
  where prepared.id = image.candidate_id
  for update;
  if image.id is null or candidate.id is null
     or candidate.status <> 'pending_review'
     or candidate.workflow_mode <> 'veroxa_ready_v4'
     or candidate.content_ai_run_id is distinct from run.id
     or candidate.content_sha256 is distinct from image.content_sha256
     or candidate.storage_path is distinct from image.storage_path
     or not exists (
       select 1 from storage.objects object
       where object.bucket_id = 'restaurant-media'
         and object.name = image.storage_path
         and object.id = image.storage_object_id
         and object.version = image.storage_object_version
         and coalesce(object.metadata ->> 'mimetype', '') = 'image/png'
         and coalesce((object.metadata ->> 'size')::bigint, -1) =
           image.file_size
     ) then
    raise exception using errcode = '23514',
      message = 'exact_enhanced_ready_image_required_v4';
  end if;
  if new.decision = 'rejected' and run.revision_generation >= 10 then
    raise exception using errcode = '23514',
      message = 'momo_ready_revision_limit_reached_v4';
  end if;
  return new;
end;
$$;

revoke all on function
  veroxa_private.validate_momo_ready_image_decision_v4()
  from public, anon, authenticated, service_role;

create trigger aa_momo_ready_image_decision_v4
before insert on veroxa_private.momo_ready_workflow_decisions_v3
for each row execute function
  veroxa_private.validate_momo_ready_image_decision_v4();

create or replace function
  veroxa_private.apply_momo_ready_image_decision_v4()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  run public.veroxa_momo_content_ai_runs%rowtype;
  image veroxa_private.momo_ready_images_v4%rowtype;
  candidate public.veroxa_momo_media_ai_candidates%rowtype;
  new_rendition_id uuid;
  recipe jsonb;
  fingerprint text;
  revision_idempotency_hash text;
  revision_client_hash text;
  revision_request_hash text;
  feedback_hash text;
  replacement_run_id uuid;
  inspection_notes text;
begin
  select content.* into run
  from public.veroxa_momo_ready_packages_v2 ready
  join public.veroxa_momo_content_ai_runs content
    on content.id = ready.content_ai_run_id
  where ready.id = new.ready_package_id
    and ready.restaurant_id = new.restaurant_id;
  if run.preparation_contract_version <>
       'momo-veroxa-ready-2026-08-24-v4' then
    return new;
  end if;
  select bound.* into image
  from veroxa_private.momo_ready_images_v4 bound
  where bound.ready_package_id = new.ready_package_id;
  select prepared.* into candidate
  from public.veroxa_momo_media_ai_candidates prepared
  where prepared.id = image.candidate_id
  for update;

  if new.decision = 'approved_for_scheduling' then
    recipe := pg_catalog.jsonb_build_object(
      'version', 'momo-media-ai-v2',
      'candidateId', candidate.id,
      'readyPackageId', new.ready_package_id,
      'preset', candidate.preset_key,
      'goal', candidate.goal,
      'quality', candidate.quality,
      'model', candidate.model,
      'promptVersion', candidate.prompt_version,
      'outputFormat', 'image/png',
      'outputWidth', candidate.output_width,
      'outputHeight', candidate.output_height,
      'altText', candidate.alt_text,
      'humanInspectionRequired', true,
      'externalWriteAllowed', false
    );
    fingerprint := pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(veroxa_private.momo_canonical_json_v1(
        pg_catalog.jsonb_build_object(
          'version', 'momo-ready-image-2026-08-24-v4',
          'restaurantId', candidate.restaurant_id,
          'sourceAssetId', candidate.source_asset_id,
          'sourceContentSha256', candidate.source_content_sha256,
          'outputContentSha256', candidate.content_sha256,
          'recipe', recipe
        )
      ), 'UTF8'), 'sha256'
    ), 'hex');
    insert into public.veroxa_media_renditions (
      restaurant_id, source_kind, source_asset_id, source_key,
      source_content_sha256, storage_path, mime_type, file_size,
      width, height, content_sha256, recipe_fingerprint, edit_recipe,
      recipe_version, preset_key, intended_use, alt_text, evidence_class,
      status, external_write_allowed, created_by, storage_object_id,
      storage_object_version, output_hash_attested_at
    ) values (
      candidate.restaurant_id, 'owner_asset', candidate.source_asset_id,
      candidate.source_asset_id::text, candidate.source_content_sha256,
      candidate.storage_path, 'image/png', candidate.file_size,
      candidate.output_width, candidate.output_height,
      candidate.content_sha256, fingerprint, recipe, 'momo-media-ai-v2',
      candidate.preset_key, candidate.intended_use, candidate.alt_text,
      candidate.evidence_class, 'ready', false, new.decided_by,
      candidate.storage_object_id, candidate.storage_object_version,
      pg_catalog.clock_timestamp()
    ) returning id into new_rendition_id;
    update public.veroxa_momo_media_ai_candidates target
    set status = 'approved',
      inspection_attestation_version = 'momo-media-ai-inspection-v1',
      inspection_attestation_text =
        'I opened and inspected this private AI candidate, verified that it preserves the real dish without invented food or claims, and approve it only for the selected Ready use.',
      inspection_notes =
        'Approved with the exact immutable Veroxa Ready package.',
      inspected_by = new.decided_by,
      inspected_at = new.decided_at,
      rendition_id = new_rendition_id,
      updated_at = pg_catalog.clock_timestamp()
    where target.id = candidate.id;
    return new;
  end if;

  inspection_notes := pg_catalog.left(
    'Ready rejection: ' || new.decision_reason,
    1000
  );
  update public.veroxa_momo_media_ai_candidates target
  set status = 'rejected',
    inspection_attestation_version = 'momo-media-ai-inspection-v1',
    inspection_attestation_text =
      'I reject this private AI candidate. It must not become Ready or be used outside this Team-only review.',
    inspection_notes = inspection_notes,
    inspected_by = new.decided_by,
    inspected_at = new.decided_at,
    updated_at = pg_catalog.clock_timestamp()
  where target.id = candidate.id;

  update public.veroxa_momo_content_ai_runs target
  set status = 'rejected',
    team_decided_by = new.decided_by,
    team_decided_at = new.decided_at,
    decision_notes = inspection_notes,
    updated_at = pg_catalog.clock_timestamp()
  where target.id = run.id and target.status = 'pending_review';

  feedback_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(new.decision_reason, 'UTF8'), 'sha256'
  ), 'hex');
  revision_client_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      'momo-ready-revision-client-v4:' || new.id::text || ':' ||
        run.client_request_hash,
      'UTF8'
    ), 'sha256'
  ), 'hex');
  revision_request_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(veroxa_private.momo_canonical_json_v1(
      pg_catalog.jsonb_build_object(
        'schemaVersion', 'momo-ready-revision-request-2026-08-24-v4',
        'restaurantId', run.restaurant_id,
        'sourceAssetId', run.source_asset_id,
        'sourceContentSha256', run.source_content_sha256,
        'truthSnapshotSha256', run.truth_snapshot_sha256,
        'targetPlatforms', run.target_platforms,
        'rejectedReadyPackageId', new.ready_package_id,
        'feedbackDecisionId', new.id,
        'feedbackSha256', feedback_hash,
        'revisionGeneration', run.revision_generation + 1,
        'externalWriteAllowed', false
      )
    ), 'UTF8'), 'sha256'
  ), 'hex');
  -- The inherited automation identity guard requires every generation-zero
  -- automation reservation to derive idempotency from its exact request hash.
  revision_idempotency_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      'momo-content-auto-v2:' || revision_request_hash,
      'UTF8'
    ), 'sha256'
  ), 'hex');

  insert into public.veroxa_momo_content_ai_runs (
    restaurant_id, source_asset_id, intake_verification_id,
    source_storage_path, source_storage_object_id,
    source_storage_object_version, source_mime_type, source_file_size,
    source_width, source_height, source_content_sha256, rights_id,
    rights_attestation_sha256, review_id, truth_snapshot,
    truth_snapshot_sha256, target_platforms, model, reasoning_effort,
    prompt_version, schema_version, validator_version, pricing_version,
    idempotency_hash, client_request_hash, request_hash, requested_by,
    reserved_microusd, reservation_lease_expires_at, decision_mode,
    automation_policy_version, automation_identity_id,
    automation_initiated_by, automation_retry_of_run_id,
    automation_retry_generation, preparation_contract_version,
    revision_generation, revision_of_run_id,
    revision_feedback_decision_id, revision_feedback,
    revision_feedback_sha256
  ) values (
    run.restaurant_id, run.source_asset_id, run.intake_verification_id,
    run.source_storage_path, run.source_storage_object_id,
    run.source_storage_object_version, run.source_mime_type,
    run.source_file_size, run.source_width, run.source_height,
    run.source_content_sha256, run.rights_id,
    run.rights_attestation_sha256, null, run.truth_snapshot,
    run.truth_snapshot_sha256, run.target_platforms, run.model,
    run.reasoning_effort, run.prompt_version, run.schema_version,
    run.validator_version, run.pricing_version,
    revision_idempotency_hash, revision_client_hash,
    revision_request_hash, run.requested_by, run.reserved_microusd,
    pg_catalog.clock_timestamp() + interval '15 minutes',
    'automation_policy_v2', run.automation_policy_version,
    run.automation_identity_id, new.decided_by, null, 0,
    'momo-veroxa-ready-2026-08-24-v4', run.revision_generation + 1,
    run.id, new.id, new.decision_reason, feedback_hash
  ) returning id into replacement_run_id;

  insert into veroxa_private.momo_ai_cost_ledger (
    restaurant_id, operation_kind, source_id, idempotency_hash,
    state, provider_called, reserved_microusd
  ) values (
    run.restaurant_id, 'content_package', replacement_run_id,
    revision_idempotency_hash, 'reserved', false, run.reserved_microusd
  );
  insert into veroxa_private.momo_ready_revision_requests_v4 (
    restaurant_id, rejected_ready_package_id, feedback_decision_id,
    replacement_content_ai_run_id, feedback, feedback_sha256
  ) values (
    run.restaurant_id, new.ready_package_id, new.id, replacement_run_id,
    new.decision_reason, feedback_hash
  );
  return new;
end;
$$;

revoke all on function
  veroxa_private.apply_momo_ready_image_decision_v4()
  from public, anon, authenticated, service_role;

create trigger zz_momo_ready_image_decision_v4
after insert on veroxa_private.momo_ready_workflow_decisions_v3
for each row execute function
  veroxa_private.apply_momo_ready_image_decision_v4();

create or replace function public.veroxa_decide_momo_ready_package_v4(
  p_ready_package_id uuid,
  p_decision text,
  p_expected_review_snapshot_sha256 text,
  p_expected_image_content_sha256 text,
  p_reason text default null,
  p_approval_attestation text default null
)
returns table (
  decision_id uuid,
  ready_package_id uuid,
  review_state text,
  terminal_decision text,
  decision_review_snapshot_sha256 text,
  replayed boolean,
  decided_by uuid,
  decided_at timestamptz,
  rejection_reason text,
  feedback_capture_status text,
  scheduling_queue_state text,
  current_review_snapshot_sha256 text,
  snapshot_current boolean,
  can_enter_scheduling_queue boolean,
  source_excluded boolean,
  external_write_allowed boolean,
  blocker_codes jsonb,
  replacement_content_ai_run_id uuid,
  replacement_state text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  ready public.veroxa_momo_ready_packages_v2%rowtype;
  run public.veroxa_momo_content_ai_runs%rowtype;
  image veroxa_private.momo_ready_images_v4%rowtype;
  candidate public.veroxa_momo_media_ai_candidates%rowtype;
  existing veroxa_private.momo_ready_workflow_decisions_v3%rowtype;
  result record;
  revision veroxa_private.momo_ready_revision_requests_v4%rowtype;
begin
  select target.* into ready
  from public.veroxa_momo_ready_packages_v2 target
  where target.id = p_ready_package_id
  for update;
  select target.* into run
  from public.veroxa_momo_content_ai_runs target
  where target.id = ready.content_ai_run_id;
  if actor_id is null or ready.id is null
     or not public.veroxa_current_user_is_team_for_restaurant(
       ready.restaurant_id
     )
     or run.preparation_contract_version <>
       'momo-veroxa-ready-2026-08-24-v4' then
    raise exception using errcode = '42501',
      message = 'active_team_veroxa_ready_decision_required_v4';
  end if;
  if p_expected_image_content_sha256 is null
     or p_expected_image_content_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023',
      message = 'expected_enhanced_image_sha256_required_v4';
  end if;
  select bound.* into image
  from veroxa_private.momo_ready_images_v4 bound
  where bound.ready_package_id = ready.id
    and bound.restaurant_id = ready.restaurant_id;
  select prepared.* into candidate
  from public.veroxa_momo_media_ai_candidates prepared
  where prepared.id = image.candidate_id;
  select decision.* into existing
  from veroxa_private.momo_ready_workflow_decisions_v3 decision
  where decision.ready_package_id = ready.id;
  if image.id is null or candidate.id is null
     or image.content_sha256 is distinct from
       p_expected_image_content_sha256
     or candidate.content_sha256 is distinct from image.content_sha256 then
    raise exception using errcode = '40001',
      message = 'enhanced_ready_image_changed_refresh_required_v4';
  end if;
  if existing.id is null and (
    candidate.status <> 'pending_review'
    or not exists (
      select 1 from storage.objects object
      where object.bucket_id = 'restaurant-media'
        and object.name = image.storage_path
        and object.id = image.storage_object_id
        and object.version = image.storage_object_version
        and coalesce(object.metadata ->> 'mimetype', '') = 'image/png'
        and coalesce((object.metadata ->> 'size')::bigint, -1) = image.file_size
    )
  ) then
    raise exception using errcode = '40001',
      message = 'enhanced_ready_image_changed_refresh_required_v4';
  end if;
  if existing.id is not null and candidate.status is distinct from (
    case
      when existing.decision = 'approved_for_scheduling' then 'approved'
      else 'rejected'
    end
  ) then
    raise exception using errcode = '23514',
      message = 'enhanced_ready_image_terminal_state_invalid_v4';
  end if;

  select decision.* into result
  from public.veroxa_decide_momo_ready_package_v3(
    p_ready_package_id,
    p_decision,
    p_expected_review_snapshot_sha256,
    p_reason,
    p_approval_attestation
  ) decision;
  select request.* into revision
  from veroxa_private.momo_ready_revision_requests_v4 request
  where request.feedback_decision_id = result.decision_id;
  return query select result.decision_id, result.ready_package_id,
    result.review_state, result.terminal_decision,
    result.decision_review_snapshot_sha256, result.replayed,
    result.decided_by, result.decided_at, result.rejection_reason,
    result.feedback_capture_status, result.scheduling_queue_state,
    result.current_review_snapshot_sha256, result.snapshot_current,
    result.can_enter_scheduling_queue, result.source_excluded,
    false, result.blocker_codes, revision.replacement_content_ai_run_id,
    case when revision.id is null then 'not_applicable' else revision.state end;
end;
$$;

revoke all on function public.veroxa_decide_momo_ready_package_v4(
  uuid, text, text, text, text, text
) from public, anon, authenticated, service_role;
grant execute on function public.veroxa_decide_momo_ready_package_v4(
  uuid, text, text, text, text, text
) to authenticated;

-- Prevent direct image-unbound decisions. The v4 wrapper is now the only
-- authenticated entry point and still delegates to the immutable v3 ledger.
revoke all on function public.veroxa_decide_momo_ready_package_v3(
  uuid, text, text, text, text
) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Dispatch includes bounded rejection feedback as data, never instructions.
-- ---------------------------------------------------------------------------

alter function public.veroxa_claim_momo_content_ai_dispatch_v1(
  uuid, bigint, uuid
) rename to veroxa_claim_momo_content_ai_dispatch_pre_v4;
revoke all on function public.veroxa_claim_momo_content_ai_dispatch_pre_v4(
  uuid, bigint, uuid
) from public, anon, authenticated, service_role;

create or replace function public.veroxa_claim_momo_content_ai_dispatch_v1(
  p_wake_nonce uuid,
  p_signed_at_ms bigint,
  p_lease_token uuid
)
returns table (
  run_id uuid,
  request_hash text,
  restaurant_id uuid,
  requested_by uuid,
  source_storage_path text,
  source_mime_type text,
  source_file_size bigint,
  source_content_sha256 text,
  source_width integer,
  source_height integer,
  target_platforms jsonb,
  truth_snapshot jsonb,
  truth_snapshot_sha256 text,
  reserved_microusd bigint,
  attempt_count integer,
  revision_generation smallint,
  revision_feedback text,
  revision_feedback_sha256 text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  select claimed.run_id, claimed.request_hash, claimed.restaurant_id,
    claimed.requested_by, claimed.source_storage_path,
    claimed.source_mime_type, claimed.source_file_size,
    claimed.source_content_sha256, claimed.source_width,
    claimed.source_height, claimed.target_platforms,
    claimed.truth_snapshot, claimed.truth_snapshot_sha256,
    claimed.reserved_microusd, claimed.attempt_count,
    run.revision_generation, run.revision_feedback,
    run.revision_feedback_sha256
  from public.veroxa_claim_momo_content_ai_dispatch_pre_v4(
    p_wake_nonce, p_signed_at_ms, p_lease_token
  ) claimed
  join public.veroxa_momo_content_ai_runs run
    on run.id = claimed.run_id
   and run.request_hash = claimed.request_hash;
end;
$$;

revoke all on function public.veroxa_claim_momo_content_ai_dispatch_v1(
  uuid, bigint, uuid
) from public, anon, authenticated, service_role;
grant execute on function public.veroxa_claim_momo_content_ai_dispatch_v1(
  uuid, bigint, uuid
) to service_role;

create or replace function public.veroxa_momo_ready_images_v4(
  p_restaurant_id uuid,
  p_ready_package_id uuid default null
)
returns table (
  ready_package_id uuid,
  content_ai_run_id uuid,
  candidate_id uuid,
  source_asset_id uuid,
  storage_path text,
  mime_type text,
  file_size bigint,
  width integer,
  height integer,
  content_sha256 text,
  revision_generation smallint,
  revision_of_ready_package_id uuid,
  feedback_decision_id uuid,
  candidate_status text,
  external_write_allowed boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (
    public.veroxa_current_user_has_active_restaurant(p_restaurant_id)
    or public.veroxa_current_user_is_team_for_restaurant(p_restaurant_id)
  ) then
    raise exception using errcode = '42501',
      message = 'active_momo_ready_image_reader_required_v4';
  end if;
  return query
  select image.ready_package_id, image.content_ai_run_id,
    image.candidate_id, image.source_asset_id, image.storage_path,
    image.mime_type, image.file_size, image.width, image.height,
    image.content_sha256, image.revision_generation,
    image.revision_of_ready_package_id, image.feedback_decision_id,
    candidate.status, false
  from veroxa_private.momo_ready_images_v4 image
  join public.veroxa_momo_media_ai_candidates candidate
    on candidate.id = image.candidate_id
   and candidate.restaurant_id = image.restaurant_id
  where image.restaurant_id = p_restaurant_id
    and (p_ready_package_id is null
      or image.ready_package_id = p_ready_package_id)
    and not image.external_write_allowed
  order by image.bound_at desc, image.id desc;
end;
$$;

revoke all on function public.veroxa_momo_ready_images_v4(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.veroxa_momo_ready_images_v4(uuid, uuid)
  to authenticated;
