-- Retire the obsolete 11-step restaurant setup checklist.
-- Historical rows remain hash-verifiable in a private immutable archive.
-- The active product contract is restaurant profile confirmation followed by
-- connected-platform access and status.
-- Connected platforms gate publishing only; they do not gate media intake,
-- private repair, or content preparation.

create table veroxa_private.veroxa_retired_onboarding_step_records_v1 (
  source_step_id uuid primary key,
  restaurant_id uuid not null references public.veroxa_restaurants(id) on delete restrict,
  retired_at timestamp with time zone not null default clock_timestamp(),
  retirement_reason text not null
    check (retirement_reason = 'restaurant_setup_checklist_retired'),
  row_snapshot jsonb not null,
  row_snapshot_sha256 text not null
    check (row_snapshot_sha256 ~ '^[0-9a-f]{64}$')
);

create table veroxa_private.veroxa_retired_onboarding_confirmation_records_v1 (
  source_confirmation_id uuid primary key,
  restaurant_id uuid not null references public.veroxa_restaurants(id) on delete restrict,
  retired_at timestamp with time zone not null default clock_timestamp(),
  retirement_reason text not null
    check (retirement_reason = 'restaurant_setup_checklist_retired'),
  row_snapshot jsonb not null,
  row_snapshot_sha256 text not null
    check (row_snapshot_sha256 ~ '^[0-9a-f]{64}$')
);

insert into veroxa_private.veroxa_retired_onboarding_step_records_v1 (
  source_step_id,
  restaurant_id,
  retirement_reason,
  row_snapshot,
  row_snapshot_sha256
)
select
  step.id,
  step.restaurant_id,
  'restaurant_setup_checklist_retired',
  to_jsonb(step),
  encode(
    extensions.digest(
      convert_to(to_jsonb(step)::text, 'UTF8'),
      'sha256'
    ),
    'hex'
  )
from public.veroxa_onboarding_steps step
on conflict (source_step_id) do nothing;

insert into veroxa_private.veroxa_retired_onboarding_confirmation_records_v1 (
  source_confirmation_id,
  restaurant_id,
  retirement_reason,
  row_snapshot,
  row_snapshot_sha256
)
select
  confirmation.id,
  confirmation.restaurant_id,
  'restaurant_setup_checklist_retired',
  to_jsonb(confirmation),
  encode(
    extensions.digest(
      convert_to(to_jsonb(confirmation)::text, 'UTF8'),
      'sha256'
    ),
    'hex'
  )
from public.veroxa_confirmations confirmation
where confirmation.subject_type = 'onboarding_step'
   or confirmation.confirmation_kind = 'onboarding'
on conflict (source_confirmation_id) do nothing;

do $$
begin
  if exists (
    select 1
    from public.veroxa_onboarding_steps step
    left join veroxa_private.veroxa_retired_onboarding_step_records_v1 archive
      on archive.source_step_id = step.id
     and archive.restaurant_id = step.restaurant_id
     and archive.row_snapshot = to_jsonb(step)
     and archive.row_snapshot_sha256 = encode(
       extensions.digest(
         convert_to(to_jsonb(step)::text, 'UTF8'),
         'sha256'
       ),
       'hex'
     )
    where archive.source_step_id is null
  ) then
    raise exception using errcode = '23514',
      message = 'retired_onboarding_archive_verification_failed';
  end if;
  if exists (
    select 1
    from public.veroxa_confirmations confirmation
    left join veroxa_private.veroxa_retired_onboarding_confirmation_records_v1 archive
      on archive.source_confirmation_id = confirmation.id
     and archive.restaurant_id = confirmation.restaurant_id
     and archive.row_snapshot = to_jsonb(confirmation)
     and archive.row_snapshot_sha256 = encode(
       extensions.digest(
         convert_to(to_jsonb(confirmation)::text, 'UTF8'),
         'sha256'
       ),
       'hex'
     )
    where (
      confirmation.subject_type = 'onboarding_step'
      or confirmation.confirmation_kind = 'onboarding'
    )
      and archive.source_confirmation_id is null
  ) then
    raise exception using errcode = '23514',
      message = 'retired_onboarding_confirmation_archive_verification_failed';
  end if;
end;
$$;

alter table veroxa_private.veroxa_retired_onboarding_step_records_v1
  enable row level security;
alter table veroxa_private.veroxa_retired_onboarding_step_records_v1
  force row level security;
revoke all on table veroxa_private.veroxa_retired_onboarding_step_records_v1
  from public, anon, authenticated, service_role;
alter table veroxa_private.veroxa_retired_onboarding_confirmation_records_v1
  enable row level security;
alter table veroxa_private.veroxa_retired_onboarding_confirmation_records_v1
  force row level security;
revoke all on table
  veroxa_private.veroxa_retired_onboarding_confirmation_records_v1
  from public, anon, authenticated, service_role;

delete from public.veroxa_onboarding_steps;
delete from public.veroxa_confirmations
where subject_type = 'onboarding_step'
   or confirmation_kind = 'onboarding';

drop policy if exists veroxa_onboarding_steps_team_select
  on public.veroxa_onboarding_steps;
drop trigger if exists veroxa_onboarding_owner_evidence_guard
  on public.veroxa_onboarding_steps;
drop trigger if exists veroxa_onboarding_steps_authorship_guard
  on public.veroxa_onboarding_steps;
drop trigger if exists veroxa_onboarding_steps_momo_scope
  on public.veroxa_onboarding_steps;
drop trigger if exists veroxa_onboarding_steps_set_updated_at
  on public.veroxa_onboarding_steps;

revoke all on table public.veroxa_onboarding_steps
  from public, anon, authenticated, service_role;
alter table public.veroxa_onboarding_steps
  enable row level security;
alter table public.veroxa_onboarding_steps
  force row level security;

create or replace function veroxa_private.reject_retired_onboarding_write_v1()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = '55000',
    message = 'restaurant_setup_checklist_retired';
end;
$$;
revoke all on function veroxa_private.reject_retired_onboarding_write_v1()
  from public, anon, authenticated, service_role;

create trigger veroxa_onboarding_steps_retired_immutable
before insert or update or delete
on public.veroxa_onboarding_steps
for each row execute function veroxa_private.reject_retired_onboarding_write_v1();

create trigger veroxa_retired_onboarding_step_records_immutable
before insert or update or delete
on veroxa_private.veroxa_retired_onboarding_step_records_v1
for each row execute function veroxa_private.reject_retired_onboarding_write_v1();

create trigger veroxa_retired_onboarding_confirmation_records_immutable
before insert or update or delete
on veroxa_private.veroxa_retired_onboarding_confirmation_records_v1
for each row execute function veroxa_private.reject_retired_onboarding_write_v1();

comment on table public.veroxa_onboarding_steps is
  'Empty permissionless compatibility tombstone for retired legacy function dependencies. It is not an active API surface and rejects all writes.';
comment on table veroxa_private.veroxa_retired_onboarding_step_records_v1 is
  'Private hash-verified audit archive for the retired restaurant setup checklist.';
comment on table
  veroxa_private.veroxa_retired_onboarding_confirmation_records_v1 is
  'Private hash-verified audit archive for decisions attached to the retired restaurant setup checklist.';

drop function if exists public.veroxa_update_momo_onboarding_step_v1(
  uuid,
  uuid,
  public.veroxa_readiness_status_v1,
  jsonb,
  text,
  uuid
);
drop function if exists veroxa_private.validate_onboarding_owner_evidence_v1();

create or replace function veroxa_private.reject_retired_onboarding_subject_v1()
returns trigger
language plpgsql
set search_path = ''
as $$
declare payload jsonb := to_jsonb(new);
begin
  if payload ->> 'subject_type' = 'onboarding_step'
     or payload ->> 'confirmation_kind' = 'onboarding' then
    raise exception using errcode = '23514',
      message = 'restaurant_setup_checklist_retired';
  end if;
  return new;
end;
$$;
revoke all on function veroxa_private.reject_retired_onboarding_subject_v1()
  from public, anon, authenticated, service_role;

drop trigger if exists veroxa_confirmations_reject_retired_onboarding_subject
  on public.veroxa_confirmations;
create trigger veroxa_confirmations_reject_retired_onboarding_subject
before insert or update of subject_type, confirmation_kind
on public.veroxa_confirmations
for each row execute function veroxa_private.reject_retired_onboarding_subject_v1();

drop trigger if exists veroxa_client_requests_reject_retired_onboarding_subject
  on public.veroxa_client_requests;
create trigger veroxa_client_requests_reject_retired_onboarding_subject
before insert or update of subject_type
on public.veroxa_client_requests
for each row execute function veroxa_private.reject_retired_onboarding_subject_v1();

alter function public.veroxa_momo_client_snapshot_v1(uuid)
  rename to veroxa_momo_client_snapshot_pre_checklist_retirement_v1;
alter function public.veroxa_momo_client_snapshot_pre_checklist_retirement_v1(uuid)
  set schema veroxa_private;
revoke all on function
  veroxa_private.veroxa_momo_client_snapshot_pre_checklist_retirement_v1(uuid)
  from public, anon, authenticated, service_role;

create or replace function public.veroxa_momo_client_snapshot_v1(
  target_restaurant_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  legacy_snapshot jsonb;
  active_confirmations jsonb;
  active_profile jsonb;
begin
  legacy_snapshot :=
    veroxa_private.veroxa_momo_client_snapshot_pre_checklist_retirement_v1(
      target_restaurant_id
    );

  select coalesce(jsonb_agg(entry.value order by entry.ordinal), '[]'::jsonb)
  into active_confirmations
  from jsonb_array_elements(
    coalesce(legacy_snapshot -> 'confirmations', '[]'::jsonb)
  ) with ordinality entry(value, ordinal)
  where coalesce(entry.value ->> 'subjectType', '') <> 'onboarding_step'
    and coalesce(entry.value ->> 'kind', '') <> 'onboarding';

  select jsonb_build_object(
    'truthFields', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', field.id,
        'fieldKey', field.field_key,
        'section', field.section,
        'value', field.value_json,
        'status', field.status,
        'source', field.source,
        'ownerConfirmedAt', field.owner_confirmed_at,
        'updatedAt', field.updated_at
      ) order by field.field_key)
      from public.veroxa_restaurant_truth_fields field
      where field.restaurant_id = target_restaurant_id
        and field.is_current
        and field.status <> 'superseded'
    ), '[]'::jsonb),
    'contacts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', contact.id,
        'kind', contact.contact_kind,
        'name', contact.name,
        'email', contact.email,
        'phone', contact.phone,
        'isPrimary', contact.is_primary,
        'status', contact.status,
        'ownerConfirmedAt', contact.owner_confirmed_at
      ) order by contact.is_primary desc, contact.created_at)
      from public.veroxa_restaurant_contacts contact
      where contact.restaurant_id = target_restaurant_id
        and contact.status not in ('rejected', 'superseded')
    ), '[]'::jsonb),
    'presence', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', presence.id,
        'provider', presence.provider,
        'publicUrl', presence.public_url,
        'accessStatus', presence.access_status,
        'truthStatus', presence.truth_status,
        'lastCheckedAt', presence.last_checked_at
      ) order by presence.provider)
      from public.veroxa_presence_profiles presence
      where presence.restaurant_id = target_restaurant_id
    ), '[]'::jsonb)
  ) into active_profile;

  return jsonb_set(
    (legacy_snapshot - 'onboarding')
      || jsonb_build_object('profile', active_profile),
    '{confirmations}',
    active_confirmations,
    true
  );
end;
$$;
revoke all on function public.veroxa_momo_client_snapshot_v1(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.veroxa_momo_client_snapshot_v1(uuid)
  to authenticated;

alter function public.veroxa_momo_manual_pilot_gate_v1(uuid)
  rename to veroxa_momo_manual_pilot_gate_pre_checklist_retirement_v1;
alter function public.veroxa_momo_manual_pilot_gate_pre_checklist_retirement_v1(uuid)
  set schema veroxa_private;
revoke all on function
  veroxa_private.veroxa_momo_manual_pilot_gate_pre_checklist_retirement_v1(uuid)
  from public, anon, authenticated, service_role;

create or replace function public.veroxa_momo_manual_pilot_gate_v1(
  p_restaurant_id uuid
)
returns table (
  status text,
  can_review boolean,
  owner_user_id uuid,
  required_check_count integer,
  passed_check_count integer,
  blocker_count integer,
  evidence jsonb,
  blockers jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  legacy_result record;
  active_blockers jsonb;
  active_required_count integer;
  active_passed_count integer;
  active_can_review boolean;
begin
  select * into legacy_result
  from veroxa_private.veroxa_momo_manual_pilot_gate_pre_checklist_retirement_v1(
    p_restaurant_id
  );

  select coalesce(jsonb_agg(entry.value), '[]'::jsonb)
  into active_blockers
  from jsonb_array_elements(coalesce(legacy_result.blockers, '[]'::jsonb))
    entry(value)
  where entry.value ->> 'code' <> 'all_owner_onboarding_confirmations_required';

  active_required_count := greatest(legacy_result.required_check_count - 1, 0);
  active_passed_count := least(
    legacy_result.passed_check_count,
    active_required_count
  );
  active_can_review :=
    active_required_count > 0
    and active_passed_count = active_required_count
    and jsonb_array_length(active_blockers) = 0;

  status := case
    when active_can_review then 'ready_for_visual_review'
    else 'blocked'
  end;
  can_review := active_can_review;
  owner_user_id := legacy_result.owner_user_id;
  required_check_count := active_required_count;
  passed_check_count := active_passed_count;
  blocker_count := jsonb_array_length(active_blockers);
  evidence := coalesce(legacy_result.evidence, '{}'::jsonb)
    - 'ownerConfirmedOnboardingCount';
  blockers := active_blockers;
  return next;
end;
$$;
revoke all on function public.veroxa_momo_manual_pilot_gate_v1(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.veroxa_momo_manual_pilot_gate_v1(uuid)
  to authenticated;

-- The readiness identity guard correctly rejects ordinary identity changes and
-- requires a Team actor for status writes. This migration must rename the
-- retired dimension and reconcile its evidence as one trusted transaction.
-- Dropping the trigger takes an access-exclusive table lock until commit; it is
-- recreated before this migration can complete.
drop trigger veroxa_readiness_dimensions_actor_guard
  on public.veroxa_readiness_dimensions;

alter table public.veroxa_readiness_dimensions
  drop constraint if exists veroxa_readiness_dimensions_dimension_key_check;

update public.veroxa_readiness_dimensions
set dimension_key = 'business_truth',
    label = 'Business truth'
where dimension_key = 'business_truth_and_onboarding';

alter table public.veroxa_readiness_dimensions
  add constraint veroxa_readiness_dimensions_dimension_key_check check (
    dimension_key in (
      'production_foundation',
      'team_identity_and_access',
      'business_truth',
      'media_and_rights',
      'ai_and_automation',
      'meta_social',
      'google_seo_and_reviews',
      'website_menu_and_ordering',
      'operations_reporting_and_monitoring',
      'activation_and_recovery'
    )
  );

with truth_summary as (
  select
    dimension.restaurant_id,
    count(field.id)::integer as current_truth_count,
    count(field.id) filter (
      where field.status = 'owner_confirmed'
        and field.evidence_class = 'real_owner'
    )::integer as owner_confirmed_truth_count,
    (array_agg(
      field.owner_confirmed_by order by field.owner_confirmed_at desc
    ) filter (
      where field.status = 'owner_confirmed'
        and field.evidence_class = 'real_owner'
    ))[1] as verified_by,
    max(field.owner_confirmed_at) filter (
      where field.status = 'owner_confirmed'
        and field.evidence_class = 'real_owner'
    ) as verified_at
  from public.veroxa_readiness_dimensions dimension
  left join public.veroxa_restaurant_truth_fields field
    on field.restaurant_id = dimension.restaurant_id
   and field.is_current
  where dimension.dimension_key = 'business_truth'
  group by dimension.restaurant_id
)
update public.veroxa_readiness_dimensions dimension
set status = case
      when summary.current_truth_count > 0
        and summary.owner_confirmed_truth_count = summary.current_truth_count
        then 'verified'::public.veroxa_readiness_status_v1
      else 'blocked'::public.veroxa_readiness_status_v1
    end,
    evidence = case
      when summary.current_truth_count > 0
        and summary.owner_confirmed_truth_count = summary.current_truth_count
        then jsonb_build_array(jsonb_build_object(
          'objectiveSource', 'all_current_real_owner_confirmed_truth',
          'ownerConfirmedCount', summary.owner_confirmed_truth_count,
          'currentTruthCount', summary.current_truth_count
        ))
      else '[]'::jsonb
    end,
    blockers = case
      when summary.current_truth_count > 0
        and summary.owner_confirmed_truth_count = summary.current_truth_count
        then '[]'::jsonb
      else jsonb_build_array(jsonb_build_object(
        'code', 'owner_truth_incomplete',
        'message', 'All current restaurant details require real-owner confirmation.',
        'observedCount', summary.owner_confirmed_truth_count,
        'requiredCount', summary.current_truth_count
      ))
    end,
    verified_by = case
      when summary.current_truth_count > 0
        and summary.owner_confirmed_truth_count = summary.current_truth_count
        then summary.verified_by
      else null
    end,
    verified_at = case
      when summary.current_truth_count > 0
        and summary.owner_confirmed_truth_count = summary.current_truth_count
        then summary.verified_at
      else null
    end,
    updated_at = clock_timestamp()
from truth_summary summary
where dimension.restaurant_id = summary.restaurant_id
  and dimension.dimension_key = 'business_truth';

create trigger veroxa_readiness_dimensions_actor_guard
before insert or update on public.veroxa_readiness_dimensions
for each row execute function veroxa_private.bind_readiness_actor_v1();

create or replace function public.veroxa_reconcile_momo_readiness_v1(
  p_restaurant_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  foundation_ok boolean;
  active_team_count integer;
  current_truth_count integer;
  owner_confirmed_truth_count integer;
  business_truth_ok boolean;
  business_truth_verified_by uuid;
  business_truth_verified_at timestamp with time zone;
begin
  if not public.veroxa_current_user_is_team_for_restaurant(p_restaurant_id) then
    raise exception using errcode = '42501',
      message = 'momo_team_readiness_reconciliation_required';
  end if;

  select exists (
    select 1
    from veroxa_private.operational_restaurant_scope scope
    join public.veroxa_restaurants restaurant
      on restaurant.id = scope.restaurant_id
    where scope.scope_key = 'momo_house_san_antonio'
      and scope.enabled
      and scope.restaurant_id = p_restaurant_id
      and restaurant.status = 'active'::public.veroxa_account_status_v1
  ) into foundation_ok;

  select count(*)::integer into active_team_count
  from public.veroxa_restaurant_members member
  join public.veroxa_user_profiles profile on profile.user_id = member.user_id
  where member.restaurant_id = p_restaurant_id
    and member.role = 'team'
    and member.status = 'active'
    and profile.role = 'team'
    and profile.status = 'active';

  select
    count(*)::integer,
    count(*) filter (
      where field.status = 'owner_confirmed'
        and field.evidence_class = 'real_owner'
    )::integer
  into current_truth_count, owner_confirmed_truth_count
  from public.veroxa_restaurant_truth_fields field
  where field.restaurant_id = p_restaurant_id
    and field.is_current;

  business_truth_ok :=
    current_truth_count > 0
    and owner_confirmed_truth_count = current_truth_count;

  select field.owner_confirmed_by, field.owner_confirmed_at
  into business_truth_verified_by, business_truth_verified_at
  from public.veroxa_restaurant_truth_fields field
  where field.restaurant_id = p_restaurant_id
    and field.is_current
    and field.status = 'owner_confirmed'
    and field.evidence_class = 'real_owner'
  order by field.owner_confirmed_at desc, field.id
  limit 1;

  update public.veroxa_readiness_dimensions dimension
  set status = case
        when dimension.dimension_key = 'production_foundation' and foundation_ok
          then 'verified'::public.veroxa_readiness_status_v1
        when dimension.dimension_key = 'team_identity_and_access'
          and active_team_count > 0
          then 'verified'::public.veroxa_readiness_status_v1
        when dimension.dimension_key = 'business_truth' and business_truth_ok
          then 'verified'::public.veroxa_readiness_status_v1
        else 'blocked'::public.veroxa_readiness_status_v1
      end,
      evidence = case
        when dimension.dimension_key = 'production_foundation' and foundation_ok
          then jsonb_build_array(jsonb_build_object(
            'objectiveSource', 'enabled_singleton_scope_and_active_restaurant',
            'scopeKey', 'momo_house_san_antonio'
          ))
        when dimension.dimension_key = 'team_identity_and_access'
          and active_team_count > 0
          then jsonb_build_array(jsonb_build_object(
            'objectiveSource', 'active_team_profile_and_membership',
            'activeTeamCount', active_team_count
          ))
        when dimension.dimension_key = 'business_truth' and business_truth_ok
          then jsonb_build_array(jsonb_build_object(
            'objectiveSource', 'all_current_real_owner_confirmed_truth',
            'ownerConfirmedCount', owner_confirmed_truth_count,
            'currentTruthCount', current_truth_count
          ))
        else '[]'::jsonb
      end,
      blockers = case dimension.dimension_key
        when 'production_foundation' then case when foundation_ok then '[]'::jsonb else
          jsonb_build_array(jsonb_build_object(
            'code', 'foundation_scope_not_active',
            'message', 'The enabled singleton production scope is not active.'
          )) end
        when 'team_identity_and_access' then case when active_team_count > 0 then '[]'::jsonb else
          jsonb_build_array(jsonb_build_object(
            'code', 'active_team_identity_missing',
            'message', 'An active Team profile and restaurant membership are required.'
          )) end
        when 'business_truth' then case when business_truth_ok then '[]'::jsonb else
          jsonb_build_array(jsonb_build_object(
            'code', 'owner_truth_incomplete',
            'message', 'All current restaurant details require real-owner confirmation.',
            'observedCount', owner_confirmed_truth_count,
            'requiredCount', current_truth_count
          )) end
        when 'media_and_rights' then jsonb_build_array(jsonb_build_object(
          'code', 'media_rights_review_incomplete',
          'message', 'Current owner rights and public-use media review are not complete for every planned asset.'
        ))
        when 'ai_and_automation' then jsonb_build_array(jsonb_build_object(
          'code', 'paid_ai_runtime_intentionally_inactive',
          'message', 'AI/provider automation is deferred to preserve zero incremental spend.'
        ))
        when 'meta_social' then jsonb_build_array(jsonb_build_object(
          'code', 'meta_runtime_not_connected',
          'message', 'Meta credentials, verified capabilities, and execution runtime are inactive.'
        ))
        when 'google_seo_and_reviews' then jsonb_build_array(jsonb_build_object(
          'code', 'google_runtime_not_connected',
          'message', 'Google Business credentials and verified execution runtime are inactive.'
        ))
        when 'website_menu_and_ordering' then jsonb_build_array(jsonb_build_object(
          'code', 'public_presence_not_fully_verified',
          'message', 'Website, menu, ordering, and public contact paths are not fully verified.'
        ))
        when 'operations_reporting_and_monitoring' then jsonb_build_array(jsonb_build_object(
          'code', 'operating_cycle_rehearsal_only',
          'message', 'Operations, reporting, monitoring, and recovery remain rehearsal-only.'
        ))
        when 'activation_and_recovery' then jsonb_build_array(jsonb_build_object(
          'code', 'activation_no_go_required',
          'message', 'Activation remains No-Go while provider/runtime blockers exist.'
        ))
        else jsonb_build_array(jsonb_build_object(
          'code', 'unknown_readiness_dimension',
          'message', 'This dimension is not objectively verified.'
        ))
      end,
      verified_by = case
        when dimension.dimension_key = 'production_foundation' and foundation_ok
          then coalesce(dimension.verified_by, (select auth.uid()))
        when dimension.dimension_key = 'team_identity_and_access'
          and active_team_count > 0
          then coalesce(dimension.verified_by, (select auth.uid()))
        when dimension.dimension_key = 'business_truth' and business_truth_ok
          then business_truth_verified_by
        else null
      end,
      verified_at = case
        when dimension.dimension_key = 'production_foundation' and foundation_ok
          then coalesce(dimension.verified_at, clock_timestamp())
        when dimension.dimension_key = 'team_identity_and_access'
          and active_team_count > 0
          then coalesce(dimension.verified_at, clock_timestamp())
        when dimension.dimension_key = 'business_truth' and business_truth_ok
          then business_truth_verified_at
        else null
      end
  where dimension.restaurant_id = p_restaurant_id;
end;
$$;
revoke all on function public.veroxa_reconcile_momo_readiness_v1(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.veroxa_reconcile_momo_readiness_v1(uuid)
  to authenticated;

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_trigger trigger_record
    where trigger_record.tgrelid =
      'public.veroxa_readiness_dimensions'::regclass
      and trigger_record.tgname = 'veroxa_readiness_dimensions_actor_guard'
      and not trigger_record.tgisinternal
  ) then
    raise exception using errcode = '23514',
      message = 'readiness_actor_guard_not_restored';
  end if;
  if to_regclass('public.veroxa_onboarding_steps') is null
     or exists (select 1 from public.veroxa_onboarding_steps) then
    raise exception using errcode = '23514',
      message = 'retired_onboarding_tombstone_invalid';
  end if;
  if has_table_privilege('anon', 'public.veroxa_onboarding_steps', 'select')
     or has_table_privilege('authenticated', 'public.veroxa_onboarding_steps', 'select')
     or has_table_privilege('service_role', 'public.veroxa_onboarding_steps', 'select')
     or has_table_privilege('anon', 'public.veroxa_onboarding_steps', 'insert')
     or has_table_privilege('authenticated', 'public.veroxa_onboarding_steps', 'insert')
     or has_table_privilege('service_role', 'public.veroxa_onboarding_steps', 'insert')
     or has_table_privilege('anon', 'public.veroxa_onboarding_steps', 'update')
     or has_table_privilege('authenticated', 'public.veroxa_onboarding_steps', 'update')
     or has_table_privilege('service_role', 'public.veroxa_onboarding_steps', 'update')
     or has_table_privilege('anon', 'public.veroxa_onboarding_steps', 'delete')
     or has_table_privilege('authenticated', 'public.veroxa_onboarding_steps', 'delete')
     or has_table_privilege('service_role', 'public.veroxa_onboarding_steps', 'delete') then
    raise exception using errcode = '23514',
      message = 'retired_onboarding_tombstone_is_exposed';
  end if;
  if to_regprocedure(
    'public.veroxa_update_momo_onboarding_step_v1(uuid,uuid,public.veroxa_readiness_status_v1,jsonb,text,uuid)'
  ) is not null then
    raise exception using errcode = '23514',
      message = 'retired_onboarding_writer_remains_active';
  end if;
  if exists (
    select 1
    from public.veroxa_confirmations confirmation
    where confirmation.subject_type = 'onboarding_step'
       or confirmation.confirmation_kind = 'onboarding'
  ) then
    raise exception using errcode = '23514',
      message = 'retired_onboarding_confirmations_remain_active';
  end if;
end;
$$;
