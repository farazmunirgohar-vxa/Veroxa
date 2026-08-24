-- Forward-only security hardening: Momo Ready v4 is the sole Team decision
-- surface for real-owner restaurant uploads.
--
-- The pre-v4 Team candidate tools remain available only for development-proxy
-- work. They cannot reserve, close, approve, reject, or directly revise a v4
-- preparation. V4 candidates also stay out of the legacy preconnection queue.
-- Team must decide the exact, fully materialized Ready package through
-- veroxa_decide_momo_ready_package_v4, where rejection requires typed feedback
-- and creates the next immutable Veroxa revision. No external write is added.

-- Preserve the pre-v4 implementations behind postgres-only names so their
-- development-proxy behavior remains available through the guarded wrappers.
alter function public.veroxa_reserve_momo_media_ai_candidate_v1(
  uuid, uuid, text, text, text, text, text, text, text
) rename to veroxa_reserve_momo_media_ai_candidate_legacy_v1;
alter function public.veroxa_close_momo_media_ai_attempt_v1(uuid)
  rename to veroxa_close_momo_media_ai_attempt_legacy_v1;
alter function public.veroxa_approve_momo_media_ai_candidate_v1(
  uuid, text, text, text
) rename to veroxa_approve_momo_media_ai_candidate_legacy_v1;
alter function public.veroxa_reject_momo_media_ai_candidate_v1(
  uuid, text, text, text
) rename to veroxa_reject_momo_media_ai_candidate_legacy_v1;
alter function public.veroxa_reject_momo_content_ai_run_v1(uuid, text)
  rename to veroxa_reject_momo_content_ai_run_legacy_v1;

revoke all on function public.veroxa_reserve_momo_media_ai_candidate_legacy_v1(
  uuid, uuid, text, text, text, text, text, text, text
) from public, anon, authenticated, service_role;
revoke all on function public.veroxa_close_momo_media_ai_attempt_legacy_v1(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.veroxa_approve_momo_media_ai_candidate_legacy_v1(
  uuid, text, text, text
) from public, anon, authenticated, service_role;
revoke all on function public.veroxa_reject_momo_media_ai_candidate_legacy_v1(
  uuid, text, text, text
) from public, anon, authenticated, service_role;
revoke all on function public.veroxa_reject_momo_content_ai_run_legacy_v1(
  uuid, text
) from public, anon, authenticated, service_role;

-- The aggregate budget guard predates workflow_mode and previously required
-- real-owner evidence for every candidate. Preserve its verified-intake and
-- aggregate-budget checks while binding each workflow to its intended evidence
-- class: development proxies for the legacy Team candidate path and real-owner
-- uploads for the Ready v4 path.
create or replace function
  veroxa_private.guard_momo_media_ai_aggregate_budget_v1()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  control veroxa_private.momo_ai_budget_controls%rowtype;
begin
  select * into control
  from veroxa_private.momo_ai_budget_controls
  where restaurant_id = new.restaurant_id
  for update;
  if not found
     or not control.enabled
     or veroxa_private.momo_ai_committed_microusd_v1(new.restaurant_id)
        + new.reserved_microusd > control.authorization_cap_microusd then
    raise exception using errcode = '23514',
      message = 'momo_ai_aggregate_budget_exhausted';
  end if;

  if new.workflow_mode = 'team_candidate_v1' then
    if new.evidence_class is distinct from 'development_proxy' then
      raise exception using errcode = '23514',
        message = 'momo_legacy_media_ai_development_proxy_required';
    end if;
  elsif new.workflow_mode = 'veroxa_ready_v4' then
    if new.evidence_class is distinct from 'real_owner' then
      raise exception using errcode = '23514',
        message = 'momo_media_ai_verified_real_owner_source_required';
    end if;
  else
    raise exception using errcode = '23514',
      message = 'momo_media_ai_workflow_mode_required';
  end if;

  if new.source_mime_type <> 'image/jpeg'
     or new.source_file_size not between 10240 and 5242880
     or not exists (
       select 1
       from public.veroxa_momo_media_intake_verifications intake
       where intake.restaurant_id = new.restaurant_id
         and intake.asset_id = new.source_asset_id
         and intake.status = 'verified'
         and intake.storage_path = new.source_storage_path
         and intake.storage_object_id = new.source_storage_object_id
         and intake.storage_object_version = new.source_storage_object_version
         and intake.detected_mime_type = new.source_mime_type
         and intake.file_size = new.source_file_size
         and intake.content_sha256 = new.source_content_sha256
     ) then
    raise exception using errcode = '23514',
      message = 'momo_media_ai_verified_real_owner_source_required';
  end if;
  return new;
end;
$$;
revoke all on function
  veroxa_private.guard_momo_media_ai_aggregate_budget_v1()
  from public, anon, authenticated, service_role;

-- Real-owner media must follow the automatic upload-to-Ready v4 route. The
-- historical Team candidate route is retained only for development-proxy work.
create or replace function public.veroxa_reserve_momo_media_ai_candidate_v1(
  p_restaurant_id uuid,
  p_source_asset_id uuid,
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
  reserved_microusd bigint
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.veroxa_current_user_is_team_for_restaurant(p_restaurant_id) then
    raise exception using errcode = '42501',
      message = 'momo_media_ai_team_required';
  end if;
  if exists (
    select 1
    from public.veroxa_media_rights rights
    where rights.restaurant_id = p_restaurant_id
      and rights.asset_id = p_source_asset_id
      and rights.rights_status = 'confirmed'
      and rights.evidence_class = 'real_owner'
  ) or exists (
    select 1
    from public.veroxa_media_restaurant_associations_v1 association_record
    where association_record.restaurant_id = p_restaurant_id
      and association_record.asset_id = p_source_asset_id
      and association_record.evidence_class = 'real_owner'
  ) then
    raise exception using errcode = '23514',
      message = 'momo_real_owner_upload_requires_veroxa_ready_v4';
  end if;
  return query
  select *
  from public.veroxa_reserve_momo_media_ai_candidate_legacy_v1(
    p_restaurant_id,
    p_source_asset_id,
    p_goal,
    p_preset_key,
    p_quality,
    p_alt_text,
    p_idempotency_hash,
    p_request_hash,
    p_processing_attestation_text
  );
end;
$$;

-- The historical candidate-level close/approve/reject functions may act only
-- on team_candidate_v1 rows. A v4 candidate is inseparable from its full Ready
-- image + copy package and therefore has no candidate-level Team decision.
create or replace function public.veroxa_close_momo_media_ai_attempt_v1(
  p_candidate_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_restaurant_id uuid;
  v_workflow_mode text;
begin
  select candidate.restaurant_id
  into v_restaurant_id
  from public.veroxa_momo_media_ai_candidates candidate
  where candidate.id = p_candidate_id;
  if not found
     or not public.veroxa_current_user_is_team_for_restaurant(v_restaurant_id) then
    raise exception using errcode = '42501',
      message = 'momo_media_ai_team_required';
  end if;
  select candidate.workflow_mode
  into v_workflow_mode
  from public.veroxa_momo_media_ai_candidates candidate
  where candidate.id = p_candidate_id
  for update;
  if not found then
    raise exception using errcode = '42501',
      message = 'momo_media_ai_team_required';
  end if;
  if v_workflow_mode = 'veroxa_ready_v4' then
    raise exception using errcode = '23514',
      message = 'momo_ready_v4_package_decision_required';
  end if;
  return public.veroxa_close_momo_media_ai_attempt_legacy_v1(p_candidate_id);
end;
$$;

create or replace function public.veroxa_approve_momo_media_ai_candidate_v1(
  p_candidate_id uuid,
  p_expected_content_sha256 text,
  p_inspection_attestation_text text,
  p_inspection_notes text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_restaurant_id uuid;
  v_workflow_mode text;
begin
  select candidate.restaurant_id
  into v_restaurant_id
  from public.veroxa_momo_media_ai_candidates candidate
  where candidate.id = p_candidate_id;
  if not found
     or not public.veroxa_current_user_is_team_for_restaurant(v_restaurant_id) then
    raise exception using errcode = '42501',
      message = 'momo_media_ai_team_required';
  end if;
  select candidate.workflow_mode
  into v_workflow_mode
  from public.veroxa_momo_media_ai_candidates candidate
  where candidate.id = p_candidate_id
  for update;
  if not found then
    raise exception using errcode = '42501',
      message = 'momo_media_ai_team_required';
  end if;
  if v_workflow_mode = 'veroxa_ready_v4' then
    raise exception using errcode = '23514',
      message = 'momo_ready_v4_package_decision_required';
  end if;
  return public.veroxa_approve_momo_media_ai_candidate_legacy_v1(
    p_candidate_id,
    p_expected_content_sha256,
    p_inspection_attestation_text,
    p_inspection_notes
  );
end;
$$;

create or replace function public.veroxa_reject_momo_media_ai_candidate_v1(
  p_candidate_id uuid,
  p_expected_content_sha256 text,
  p_inspection_attestation_text text,
  p_inspection_notes text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_restaurant_id uuid;
  v_workflow_mode text;
begin
  select candidate.restaurant_id
  into v_restaurant_id
  from public.veroxa_momo_media_ai_candidates candidate
  where candidate.id = p_candidate_id;
  if not found
     or not public.veroxa_current_user_is_team_for_restaurant(v_restaurant_id) then
    raise exception using errcode = '42501',
      message = 'momo_media_ai_team_required';
  end if;
  select candidate.workflow_mode
  into v_workflow_mode
  from public.veroxa_momo_media_ai_candidates candidate
  where candidate.id = p_candidate_id
  for update;
  if not found then
    raise exception using errcode = '42501',
      message = 'momo_media_ai_team_required';
  end if;
  if v_workflow_mode = 'veroxa_ready_v4' then
    raise exception using errcode = '23514',
      message = 'momo_ready_v4_package_decision_required';
  end if;
  return public.veroxa_reject_momo_media_ai_candidate_legacy_v1(
    p_candidate_id,
    p_expected_content_sha256,
    p_inspection_attestation_text,
    p_inspection_notes
  );
end;
$$;

-- A v4 content run may be rejected only as part of the exact Ready-package
-- decision. That path validates the enhanced-image hash, requires the typed
-- reason, and creates the immutable replacement revision.
create or replace function public.veroxa_reject_momo_content_ai_run_v1(
  p_run_id uuid,
  p_notes text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_restaurant_id uuid;
  v_preparation_contract_version text;
begin
  select run.restaurant_id
  into v_restaurant_id
  from public.veroxa_momo_content_ai_runs run
  where run.id = p_run_id;
  if not found
     or not public.veroxa_current_user_is_team_for_restaurant(v_restaurant_id) then
    raise exception using errcode = '42501',
      message = 'momo_content_ai_team_required';
  end if;
  select run.preparation_contract_version
  into v_preparation_contract_version
  from public.veroxa_momo_content_ai_runs run
  where run.id = p_run_id
  for update;
  if not found then
    raise exception using errcode = '42501',
      message = 'momo_content_ai_team_required';
  end if;
  if v_preparation_contract_version = 'momo-veroxa-ready-2026-08-24-v4' then
    raise exception using errcode = '23514',
      message = 'momo_ready_v4_package_decision_required';
  end if;
  return public.veroxa_reject_momo_content_ai_run_legacy_v1(
    p_run_id,
    p_notes
  );
end;
$$;

-- Keep v4 work exclusively in the Ready review queue. The historical
-- preconnection center receives only its team_candidate_v1 records.
create or replace function public.veroxa_momo_media_ai_operational_window_v1(
  p_restaurant_id uuid
)
returns setof public.veroxa_momo_media_ai_candidates
language sql
stable
set search_path = ''
as $$
  with active_candidates as (
    select candidate.*
    from public.veroxa_momo_media_ai_candidates candidate
    where candidate.restaurant_id = p_restaurant_id
      and candidate.workflow_mode = 'team_candidate_v1'
      and candidate.status in (
        'reserved', 'provider_running', 'pending_review'
      )
  ),
  terminal_candidates as (
    select candidate.*
    from public.veroxa_momo_media_ai_candidates candidate
    where candidate.restaurant_id = p_restaurant_id
      and candidate.workflow_mode = 'team_candidate_v1'
      and candidate.status in ('approved','rejected','failed')
    order by candidate.requested_at desc
    limit 25
  )
  select candidate_window.*
  from (
    select active_candidate.* from active_candidates active_candidate
    union all
    select terminal_candidate.* from terminal_candidates terminal_candidate
  ) candidate_window
  order by candidate_window.requested_at desc;
$$;

revoke all on function public.veroxa_reserve_momo_media_ai_candidate_v1(
  uuid, uuid, text, text, text, text, text, text, text
) from public, anon, authenticated, service_role;
grant execute on function public.veroxa_reserve_momo_media_ai_candidate_v1(
  uuid, uuid, text, text, text, text, text, text, text
) to authenticated;
revoke all on function public.veroxa_close_momo_media_ai_attempt_v1(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.veroxa_close_momo_media_ai_attempt_v1(uuid)
  to authenticated;
revoke all on function public.veroxa_approve_momo_media_ai_candidate_v1(
  uuid, text, text, text
) from public, anon, authenticated, service_role;
grant execute on function public.veroxa_approve_momo_media_ai_candidate_v1(
  uuid, text, text, text
) to authenticated;
revoke all on function public.veroxa_reject_momo_media_ai_candidate_v1(
  uuid, text, text, text
) from public, anon, authenticated, service_role;
grant execute on function public.veroxa_reject_momo_media_ai_candidate_v1(
  uuid, text, text, text
) to authenticated;
revoke all on function public.veroxa_reject_momo_content_ai_run_v1(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.veroxa_reject_momo_content_ai_run_v1(uuid, text)
  to authenticated;
revoke all on function public.veroxa_momo_media_ai_operational_window_v1(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.veroxa_momo_media_ai_operational_window_v1(uuid)
  to authenticated;

-- Migration-time assertions keep an accidental grant or source regression from
-- installing a partially open compatibility path.
do $$
declare
  function_name text;
  function_source text;
begin
  foreach function_name in array array[
    'public.veroxa_reserve_momo_media_ai_candidate_legacy_v1(uuid,uuid,text,text,text,text,text,text,text)',
    'public.veroxa_close_momo_media_ai_attempt_legacy_v1(uuid)',
    'public.veroxa_approve_momo_media_ai_candidate_legacy_v1(uuid,text,text,text)',
    'public.veroxa_reject_momo_media_ai_candidate_legacy_v1(uuid,text,text,text)',
    'public.veroxa_reject_momo_content_ai_run_legacy_v1(uuid,text)'
  ] loop
    if to_regprocedure(function_name) is null
       or has_function_privilege('anon', function_name, 'execute')
       or has_function_privilege('authenticated', function_name, 'execute')
       or has_function_privilege('service_role', function_name, 'execute') then
      raise exception 'legacy v4 bypass posture mismatch: %', function_name;
    end if;
  end loop;

  function_source := lower(pg_get_functiondef(to_regprocedure(
    'public.veroxa_momo_media_ai_operational_window_v1(uuid)'
  )));
  if strpos(function_source, 'workflow_mode = ''team_candidate_v1''') = 0
     or strpos(function_source, 'veroxa_ready_v4') > 0 then
    raise exception 'legacy queue workflow isolation missing';
  end if;

  foreach function_name in array array[
    'public.veroxa_close_momo_media_ai_attempt_v1(uuid)',
    'public.veroxa_approve_momo_media_ai_candidate_v1(uuid,text,text,text)',
    'public.veroxa_reject_momo_media_ai_candidate_v1(uuid,text,text,text)',
    'public.veroxa_reject_momo_content_ai_run_v1(uuid,text)'
  ] loop
    function_source := lower(pg_get_functiondef(to_regprocedure(function_name)));
    if strpos(function_source, 'momo_ready_v4_package_decision_required') = 0 then
      raise exception 'v4 ready-only wrapper missing: %', function_name;
    end if;
  end loop;

  function_source := lower(pg_get_functiondef(to_regprocedure(
    'public.veroxa_reserve_momo_media_ai_candidate_v1(uuid,uuid,text,text,text,text,text,text,text)'
  )));
  if strpos(
       function_source,
       'momo_real_owner_upload_requires_veroxa_ready_v4'
     ) = 0
     or strpos(function_source, 'real_owner') = 0 then
    raise exception 'real-owner upload legacy reserve lock missing';
  end if;

  function_source := lower(pg_get_functiondef(to_regprocedure(
    'veroxa_private.guard_momo_media_ai_aggregate_budget_v1()'
  )));
  if strpos(function_source, 'workflow_mode = ''team_candidate_v1''') = 0
     or strpos(function_source, 'development_proxy') = 0
     or strpos(function_source, 'workflow_mode = ''veroxa_ready_v4''') = 0
     or strpos(function_source, 'real_owner') = 0 then
    raise exception 'workflow evidence binding missing from Media AI budget guard';
  end if;
end $$;
