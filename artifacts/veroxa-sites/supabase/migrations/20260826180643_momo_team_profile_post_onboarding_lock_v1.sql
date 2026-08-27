-- Forward-only migration: momo_team_profile_post_onboarding_lock_v1.
--
-- After Momo's complete current truth profile is confirmed by the real owner,
-- restaurant-profile and contact prefills are Client-owned. Team can still use
-- the same APIs while onboarding remains incomplete.

do $profile_lock_dependency$
begin
  if not exists (
    select 1
    from pg_catalog.pg_trigger trigger_record
    where trigger_record.tgrelid =
      'public.veroxa_restaurant_truth_fields'::regclass
      and trigger_record.tgname = 'aa_veroxa_truth_restaurant_lock_v4'
      and not trigger_record.tgisinternal
      and trigger_record.tgenabled = 'O'
  ) then
    raise exception using
      errcode = '55000',
      message = 'momo_truth_serialization_trigger_required';
  end if;
end;
$profile_lock_dependency$;

create table veroxa_private.momo_client_owned_profile_locks_v1 (
  restaurant_id uuid primary key references public.veroxa_restaurants(id)
    on delete restrict,
  locked_at timestamptz not null default pg_catalog.clock_timestamp(),
  completion_kind text not null check (
    completion_kind in ('migration_backfill', 'owner_complete_truth_batch')
  ),
  completion_batch_id uuid,
  check (
    (completion_kind = 'migration_backfill' and completion_batch_id is null)
    or (
      completion_kind = 'owner_complete_truth_batch'
      and completion_batch_id is not null
    )
  )
);

alter table veroxa_private.momo_client_owned_profile_locks_v1
  enable row level security;
alter table veroxa_private.momo_client_owned_profile_locks_v1
  force row level security;

revoke all on table
  veroxa_private.momo_client_owned_profile_locks_v1
from public, anon, authenticated, service_role;

comment on table
  veroxa_private.momo_client_owned_profile_locks_v1 is
  'Durable one-way authority boundary: after complete real-owner confirmation, Momo restaurant-profile prefills are no longer Team-owned.';

-- This contract is intentionally pinned to the exact 18-key restaurant truth
-- domain. A future schema expansion cannot silently turn a different set of
-- 18 rows into permanent Client ownership.
create or replace function
  veroxa_private.momo_complete_canonical_profile_owner_v1(
    p_restaurant_id uuid
  )
returns uuid
language sql
volatile
security definer
set search_path = ''
as $$
  select case
    when pg_catalog.count(*) = 18
     and pg_catalog.array_agg(field.field_key order by field.field_key) =
       array[
         'address.primary',
         'brand.positioning',
         'brand.voice',
         'claims.dietary',
         'claims.halal',
         'goals.audience',
         'goals.customer_action',
         'goals.primary',
         'hours.regular',
         'hours.special',
         'identity.cuisine',
         'identity.display_name',
         'identity.legal_name',
         'menu.primary',
         'phone.primary',
         'services.active',
         'services.catering',
         'services.delivery'
       ]::text[]
     and pg_catalog.bool_and(
       field.status = 'owner_confirmed'
       and field.evidence_class = 'real_owner'
       and field.owner_confirmed_by is not null
       and field.owner_confirmed_at is not null
     )
     and pg_catalog.count(distinct field.owner_confirmed_by) = 1
    then pg_catalog.min(field.owner_confirmed_by::text)::uuid
    else null::uuid
  end
  from public.veroxa_restaurant_truth_fields field
  where field.restaurant_id = p_restaurant_id
    and field.is_current;
$$;

revoke all on function
  veroxa_private.momo_complete_canonical_profile_owner_v1(uuid)
from public, anon, authenticated, service_role;

-- Preserve an already-complete production profile when this migration lands.
-- The same tenant advisory lock used by every truth writer prevents a
-- concurrent profile change from racing this one-time backfill decision.
select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
  'veroxa-truth-v4:' || scope.restaurant_id::text,
  0
))
from veroxa_private.operational_restaurant_scope scope
where scope.scope_key = 'momo_house_san_antonio'
  and scope.enabled;

insert into veroxa_private.momo_client_owned_profile_locks_v1 (
  restaurant_id,
  completion_kind,
  completion_batch_id
)
select scope.restaurant_id, 'migration_backfill', null
from veroxa_private.operational_restaurant_scope scope
join public.veroxa_restaurants restaurant
  on restaurant.id = scope.restaurant_id
cross join lateral (
  select veroxa_private.momo_complete_canonical_profile_owner_v1(
    scope.restaurant_id
  ) as owner_id
) completed_profile
where scope.scope_key = 'momo_house_san_antonio'
  and scope.enabled
  and restaurant.status = 'active'::public.veroxa_account_status_v1
  and completed_profile.owner_id is not null
  and veroxa_private.actor_has_supported_operational_membership_v1(
    scope.restaurant_id,
    completed_profile.owner_id,
    'client'::public.veroxa_role_v1
  )
  and veroxa_private.momo_evidence_class_for_user_v1(
    scope.restaurant_id,
    completed_profile.owner_id
  ) = 'real_owner'
on conflict (restaurant_id) do nothing;

-- Keep the reviewed owner batch implementation private and place the durable
-- authority transition in its public wrapper below. The inner implementation
-- already takes the same restaurant advisory lock for the whole transaction.
alter function public.veroxa_owner_confirm_all_truth_v2(uuid, jsonb)
  rename to momo_owner_confirm_all_truth_unchecked_v2;
alter function public.momo_owner_confirm_all_truth_unchecked_v2(uuid, jsonb)
  set schema veroxa_private;
revoke all on function
  veroxa_private.momo_owner_confirm_all_truth_unchecked_v2(uuid, jsonb)
from public, anon, authenticated, service_role;

-- Preserve the reviewed onboarding implementations behind private, ungranted
-- names. Public wrappers below add the completed-profile authority boundary
-- before either implementation can mutate a row.
alter function public.veroxa_create_truth_revisions_v1(uuid, jsonb)
  rename to momo_create_truth_revisions_prefill_unchecked_v1;
alter function public.momo_create_truth_revisions_prefill_unchecked_v1(
  uuid, jsonb
) set schema veroxa_private;
revoke all on function
  veroxa_private.momo_create_truth_revisions_prefill_unchecked_v1(uuid, jsonb)
from public, anon, authenticated, service_role;

alter function public.veroxa_save_momo_contact_prefill_v1(
  uuid, uuid, text, text, text, text, boolean
) rename to momo_save_contact_prefill_unchecked_v1;
alter function public.momo_save_contact_prefill_unchecked_v1(
  uuid, uuid, text, text, text, text, boolean
) set schema veroxa_private;
revoke all on function
  veroxa_private.momo_save_contact_prefill_unchecked_v1(
    uuid, uuid, text, text, text, text, boolean
  )
from public, anon, authenticated, service_role;

create or replace function
  veroxa_private.assert_momo_team_profile_prefill_open_v1(
    p_restaurant_id uuid
  )
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  -- Every truth-table writer takes this lock through
  -- aa_veroxa_truth_restaurant_lock_v4. Taking it at RPC entry also
  -- serializes contact prefills with the final owner-confirmation write.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'veroxa-truth-v4:' || p_restaurant_id::text,
    0
  ));

  -- VOLATILE is deliberate: a call that waited behind the owner's commit
  -- must evaluate the durable lock with a fresh post-lock snapshot.
  if exists (
    select 1
    from veroxa_private.operational_restaurant_scope scope
    join public.veroxa_restaurants restaurant
      on restaurant.id = scope.restaurant_id
    join veroxa_private.momo_client_owned_profile_locks_v1 profile_lock
      on profile_lock.restaurant_id = scope.restaurant_id
    where scope.scope_key = 'momo_house_san_antonio'
      and scope.restaurant_id = p_restaurant_id
      and scope.enabled
      and restaurant.status = 'active'::public.veroxa_account_status_v1
  ) then
    raise exception using
      errcode = '42501',
      message = 'momo_restaurant_profile_is_client_owned';
  end if;
end;
$$;

revoke all on function
  veroxa_private.assert_momo_team_profile_prefill_open_v1(uuid)
from public, anon, authenticated, service_role;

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
  result_batch_id uuid;
  result_confirmations_applied integer;
  result_completed_at timestamptz;
  completing_owner_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'veroxa-truth-v4:' || p_restaurant_id::text,
    0
  ));
  if not exists (
    select 1
    from (
      select pg_catalog.count(*) as field_count,
        pg_catalog.array_agg(field.field_key order by field.field_key) as keys
      from public.veroxa_restaurant_truth_fields field
      where field.restaurant_id = p_restaurant_id
        and field.is_current
    ) current_profile
    where current_profile.field_count = 18
      and current_profile.keys = array[
        'address.primary', 'brand.positioning', 'brand.voice',
        'claims.dietary', 'claims.halal', 'goals.audience',
        'goals.customer_action', 'goals.primary', 'hours.regular',
        'hours.special', 'identity.cuisine', 'identity.display_name',
        'identity.legal_name', 'menu.primary', 'phone.primary',
        'services.active', 'services.catering', 'services.delivery'
      ]::text[]
  ) then
    raise exception using errcode = '23514',
      message = 'momo_complete_profile_canonical_fields_required';
  end if;

  select result.batch_id,
         result.confirmations_applied,
         result.completed_at
    into strict result_batch_id,
                result_confirmations_applied,
                result_completed_at
  from veroxa_private.momo_owner_confirm_all_truth_unchecked_v2(
    p_restaurant_id,
    p_items
  ) result;

  completing_owner_id :=
    veroxa_private.momo_complete_canonical_profile_owner_v1(
      p_restaurant_id
    );
  if completing_owner_id is null
     or completing_owner_id is distinct from (select auth.uid())
     or not veroxa_private.actor_has_supported_operational_membership_v1(
       p_restaurant_id,
       completing_owner_id,
       'client'::public.veroxa_role_v1
     )
     or veroxa_private.momo_evidence_class_for_user_v1(
       p_restaurant_id,
       completing_owner_id
     ) is distinct from 'real_owner' then
    raise exception using errcode = '23514',
      message = 'momo_complete_profile_owner_confirmation_incomplete';
  end if;

  if exists (
    select 1
    from veroxa_private.operational_restaurant_scope scope
    join public.veroxa_restaurants restaurant
      on restaurant.id = scope.restaurant_id
    where scope.scope_key = 'momo_house_san_antonio'
      and scope.restaurant_id = p_restaurant_id
      and scope.enabled
      and restaurant.status = 'active'::public.veroxa_account_status_v1
  )
  then
    insert into veroxa_private.momo_client_owned_profile_locks_v1 (
      restaurant_id,
      completion_kind,
      completion_batch_id
    ) values (
      p_restaurant_id,
      'owner_complete_truth_batch',
      result_batch_id
    )
    on conflict (restaurant_id) do nothing;
  end if;

  return query select result_batch_id,
                      result_confirmations_applied,
                      result_completed_at;
end;
$$;

revoke all on function public.veroxa_owner_confirm_all_truth_v2(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.veroxa_owner_confirm_all_truth_v2(uuid, jsonb)
  to authenticated;

create or replace function public.veroxa_create_truth_revisions_v1(
  p_restaurant_id uuid,
  p_revisions jsonb
)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.veroxa_current_user_is_team_for_restaurant(
    p_restaurant_id
  ) then
    raise exception using
      errcode = '42501',
      message = 'momo_team_truth_revision_required';
  end if;
  perform veroxa_private.assert_momo_team_profile_prefill_open_v1(
    p_restaurant_id
  );
  return veroxa_private.momo_create_truth_revisions_prefill_unchecked_v1(
    p_restaurant_id,
    p_revisions
  );
end;
$$;

revoke all on function public.veroxa_create_truth_revisions_v1(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.veroxa_create_truth_revisions_v1(uuid, jsonb)
  to authenticated;

create or replace function public.veroxa_save_momo_contact_prefill_v1(
  p_restaurant_id uuid,
  p_contact_id uuid,
  p_contact_kind text,
  p_name text,
  p_email text default null,
  p_phone text default null,
  p_is_primary boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.veroxa_current_user_is_team_for_restaurant(
    p_restaurant_id
  ) then
    raise exception using
      errcode = '42501',
      message = 'momo_team_contact_prefill_required';
  end if;
  perform veroxa_private.assert_momo_team_profile_prefill_open_v1(
    p_restaurant_id
  );
  return veroxa_private.momo_save_contact_prefill_unchecked_v1(
    p_restaurant_id,
    p_contact_id,
    p_contact_kind,
    p_name,
    p_email,
    p_phone,
    p_is_primary
  );
end;
$$;

revoke all on function public.veroxa_save_momo_contact_prefill_v1(
  uuid, uuid, text, text, text, text, boolean
) from public, anon, authenticated, service_role;
grant execute on function public.veroxa_save_momo_contact_prefill_v1(
  uuid, uuid, text, text, text, text, boolean
) to authenticated;

comment on function
  veroxa_private.assert_momo_team_profile_prefill_open_v1(uuid) is
  'Serializes Momo Team prefills and rejects them after the durable real-owner profile-completion transition.';
