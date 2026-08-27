-- Forward-only migration: momo_client_atomic_contact_authority_v1.
--
-- Restaurant contacts are Client-owned profile truth. The verified real-owner
-- Client confirms or corrects an exact contact snapshot atomically; Team never
-- reviews or applies that contact action. No external action is authorized.

do $contact_authority_dependencies$
begin
  if to_regprocedure(
    'veroxa_private.actor_has_supported_operational_membership_v1(uuid,uuid,public.veroxa_role_v1)'
  ) is null
     or to_regprocedure(
       'veroxa_private.confirmation_subject_snapshot_v1(uuid,text,uuid)'
     ) is null
     or to_regprocedure(
       'veroxa_private.confirmation_snapshot_sha256_v1(jsonb)'
     ) is null
     or to_regprocedure(
       'veroxa_private.momo_canonical_json_v1(jsonb)'
     ) is null
     or to_regclass(
       'veroxa_private.momo_client_owned_profile_locks_v1'
     ) is null then
    raise exception using
      errcode = '55000',
      message = 'momo_contact_authority_dependencies_required';
  end if;
end;
$contact_authority_dependencies$;

-- Immutable, non-PII idempotency and application evidence. The exact old
-- values and proposed correction already live in the tenant-bound immutable
-- confirmation; this ledger duplicates only hashes and identifiers.
create table veroxa_private.momo_contact_confirmation_applications_v1 (
  confirmation_id uuid primary key
    references public.veroxa_confirmations(id) on delete restrict,
  restaurant_id uuid not null
    references public.veroxa_restaurants(id) on delete restrict,
  actor_id uuid not null
    references public.veroxa_user_profiles(user_id) on delete restrict,
  client_idempotency_key uuid not null,
  contact_id uuid not null
    references public.veroxa_restaurant_contacts(id) on delete restrict,
  request_sha256 text not null check (request_sha256 ~ '^[0-9a-f]{64}$'),
  result_snapshot_sha256 text not null
    check (result_snapshot_sha256 ~ '^[0-9a-f]{64}$'),
  applied_at timestamptz not null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  external_write_allowed boolean not null default false
    check (not external_write_allowed),
  unique (restaurant_id, actor_id, client_idempotency_key)
);

alter table veroxa_private.momo_contact_confirmation_applications_v1
  enable row level security;
alter table veroxa_private.momo_contact_confirmation_applications_v1
  force row level security;
revoke all on table
  veroxa_private.momo_contact_confirmation_applications_v1
from public, anon, authenticated, service_role;

create index momo_contact_confirmation_applications_contact_v1
  on veroxa_private.momo_contact_confirmation_applications_v1 (
    restaurant_id, contact_id, applied_at desc
  );

create table veroxa_private.momo_contact_registration_aliases_v1 (
  restaurant_id uuid not null
    references public.veroxa_restaurants(id) on delete restrict,
  actor_id uuid not null
    references public.veroxa_user_profiles(user_id) on delete restrict,
  client_idempotency_key uuid not null,
  contact_id uuid not null unique
    references public.veroxa_restaurant_contacts(id) on delete restrict,
  request_sha256 text not null check (request_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  external_write_allowed boolean not null default false
    check (not external_write_allowed),
  primary key (restaurant_id, actor_id, client_idempotency_key)
);

alter table veroxa_private.momo_contact_registration_aliases_v1
  enable row level security;
alter table veroxa_private.momo_contact_registration_aliases_v1
  force row level security;
revoke all on table
  veroxa_private.momo_contact_registration_aliases_v1
from public, anon, authenticated, service_role;

create or replace function
  veroxa_private.guard_momo_contact_confirmation_application_v1()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  expected_result_sha256 text;
  confirmation_record public.veroxa_confirmations%rowtype;
begin
  if tg_op <> 'INSERT' or new.external_write_allowed then
    raise exception using errcode = '23514',
      message = 'momo_contact_confirmation_application_is_immutable';
  end if;

  select confirmation.* into confirmation_record
  from public.veroxa_confirmations confirmation
  join public.veroxa_restaurant_contacts contact
    on contact.id = new.contact_id
   and contact.restaurant_id = new.restaurant_id
   and contact.status = 'owner_confirmed'
   and contact.owner_confirmed_by = new.actor_id
   and contact.owner_confirmed_at = confirmation.submitted_at
  where confirmation.id = new.confirmation_id
    and confirmation.restaurant_id = new.restaurant_id
    and confirmation.subject_type = 'contact'
    and confirmation.subject_id = new.contact_id
    and coalesce(
      confirmation.submitted_subject_id,
      confirmation.subject_id
    ) = new.contact_id
    and confirmation.confirmation_kind = 'contact'
    and confirmation.decision in ('confirm', 'correct')
    and confirmation.status = 'approved'
    and confirmation.submitted_by = new.actor_id
    and confirmation.reviewed_by = new.actor_id
    and confirmation.evidence_class = 'real_owner'
    and confirmation.reviewed_at is not null
  for share of confirmation, contact;

  if not found then
    raise exception using errcode = '23514',
      message = 'invalid_momo_contact_confirmation_application';
  end if;

  expected_result_sha256 :=
    veroxa_private.confirmation_snapshot_sha256_v1(
      veroxa_private.confirmation_subject_snapshot_v1(
        new.restaurant_id, 'contact', new.contact_id
      )
    );
  if expected_result_sha256 is null
     or new.result_snapshot_sha256 is distinct from expected_result_sha256 then
    raise exception using errcode = '23514',
      message = 'invalid_momo_contact_confirmation_result_snapshot';
  end if;

  new.applied_at := confirmation_record.reviewed_at;
  new.created_at := pg_catalog.clock_timestamp();
  return new;
end;
$$;

revoke all on function
  veroxa_private.guard_momo_contact_confirmation_application_v1()
from public, anon, authenticated, service_role;

create trigger momo_contact_confirmation_application_guard_v1
before insert or update or delete on
  veroxa_private.momo_contact_confirmation_applications_v1
for each row execute function
  veroxa_private.guard_momo_contact_confirmation_application_v1();

create or replace function
  veroxa_private.guard_momo_contact_registration_alias_v1()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op <> 'INSERT'
     or new.external_write_allowed
     or not exists (
       select 1
       from public.veroxa_restaurant_contacts contact
       join public.veroxa_momo_evidence_authorities authority
         on authority.restaurant_id = contact.restaurant_id
        and authority.user_id = contact.owner_confirmed_by
        and authority.evidence_class = 'real_owner'
        and authority.active
        and authority.retired_at is null
       where contact.id = new.contact_id
         and contact.restaurant_id = new.restaurant_id
         and contact.created_by = new.actor_id
         and contact.owner_confirmed_by = new.actor_id
         and contact.status = 'owner_confirmed'
         and contact.is_primary
     ) then
    raise exception using errcode = '23514',
      message = 'invalid_momo_contact_registration_alias';
  end if;
  new.created_at := pg_catalog.clock_timestamp();
  return new;
end;
$$;

revoke all on function
  veroxa_private.guard_momo_contact_registration_alias_v1()
from public, anon, authenticated, service_role;

create trigger momo_contact_registration_alias_guard_v1
before insert or update or delete on
  veroxa_private.momo_contact_registration_aliases_v1
for each row execute function
  veroxa_private.guard_momo_contact_registration_alias_v1();

-- Strengthen the table boundary independently of every public wrapper. A
-- custom GUC alone is insufficient: the exact approved real-owner contact
-- confirmation must bind actor, snapshot, decision, and applied values.
create or replace function
  veroxa_private.protect_owner_confirmed_contact_v1()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  confirmation_id uuid;
  confirmation_record public.veroxa_confirmations%rowtype;
  expected_name text;
  expected_email text;
  expected_phone text;
  expected_primary boolean;
begin
  confirmation_id := nullif(
    current_setting('veroxa.approved_contact_confirmation_id', true), ''
  )::uuid;

  if new.id is distinct from old.id
     or new.restaurant_id is distinct from old.restaurant_id
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception using errcode = '23514',
      message = 'contact_identity_is_immutable';
  end if;

  if public.veroxa_current_user_is_team_for_restaurant(new.restaurant_id)
     and exists (
       select 1
       from veroxa_private.momo_client_owned_profile_locks_v1 profile_lock
       where profile_lock.restaurant_id = new.restaurant_id
     ) then
    raise exception using errcode = '42501',
      message = 'momo_restaurant_profile_is_client_owned';
  end if;

  if confirmation_id is null
     and public.veroxa_current_user_is_team_for_restaurant(new.restaurant_id)
     and (
       new.status <> 'team_prefilled'
       or new.owner_confirmed_by is not null
       or new.owner_confirmed_at is not null
     ) then
    raise exception using errcode = '23514',
      message = 'team_contact_update_must_remain_unconfirmed_prefill';
  end if;

  if old.status <> 'owner_confirmed' and new.status = 'owner_confirmed'
     or old.status = 'owner_confirmed' and (
       new.contact_kind is distinct from old.contact_kind
       or new.name is distinct from old.name
       or new.email is distinct from old.email
       or new.phone is distinct from old.phone
       or new.is_primary is distinct from old.is_primary
       or new.status is distinct from old.status
       or new.owner_confirmed_by is distinct from old.owner_confirmed_by
       or new.owner_confirmed_at is distinct from old.owner_confirmed_at
       or new.notes is distinct from old.notes
     ) then
    if confirmation_id is null then
      raise exception using errcode = '23514',
        message = 'owner_confirmed_contact_requires_atomic_real_owner_evidence';
    end if;

    select confirmation.* into confirmation_record
    from public.veroxa_confirmations confirmation
    where confirmation.id = confirmation_id
      and confirmation.restaurant_id = old.restaurant_id
      and confirmation.subject_type = 'contact'
      and confirmation.subject_id = old.id
      and coalesce(
        confirmation.submitted_subject_id,
        confirmation.subject_id
      ) = old.id
      and confirmation.confirmation_kind = 'contact'
      and confirmation.decision in ('confirm', 'correct')
      and confirmation.status = 'approved'
      and confirmation.submitted_by = new.owner_confirmed_by
      and confirmation.reviewed_by = confirmation.submitted_by
      and confirmation.evidence_class = 'real_owner'
      and confirmation.submitted_at = new.owner_confirmed_at
      and confirmation.reviewed_at = confirmation.submitted_at;
    if not found then
      raise exception using errcode = '23514',
        message = 'owner_confirmed_contact_requires_atomic_real_owner_evidence';
    end if;
    if new.status is distinct from 'owner_confirmed' then
      raise exception using errcode = '23514',
        message = 'atomic_contact_application_must_remain_owner_confirmed';
    end if;

    if confirmation_record.decision = 'confirm' then
      if new.contact_kind is distinct from old.contact_kind
         or new.name is distinct from old.name
         or new.email is distinct from old.email
         or new.phone is distinct from old.phone
         or new.is_primary is distinct from old.is_primary
         or new.notes is distinct from old.notes then
        raise exception using errcode = '23514',
          message = 'contact_confirmation_cannot_change_values';
      end if;
    else
      expected_name := pg_catalog.btrim(
        confirmation_record.proposed_value ->> 'name'
      );
      expected_email := nullif(pg_catalog.lower(pg_catalog.btrim(
        confirmation_record.proposed_value ->> 'email'
      )), '');
      expected_phone := nullif(pg_catalog.btrim(
        confirmation_record.proposed_value ->> 'phone'
      ), '');
      expected_primary :=
        (confirmation_record.proposed_value ->> 'isPrimary')::boolean;
      if new.contact_kind is distinct from old.contact_kind
         or new.name is distinct from expected_name
         or new.email is distinct from expected_email
         or new.phone is distinct from expected_phone
         or new.is_primary is distinct from expected_primary
         or new.notes is distinct from old.notes then
        raise exception using errcode = '23514',
          message = 'contact_correction_does_not_match_real_owner_payload';
      end if;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function
  veroxa_private.protect_owner_confirmed_contact_v1()
from public, anon, authenticated, service_role;

create or replace function
  veroxa_private.validate_owner_confirmed_contact_insert_v1()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
begin
  if public.veroxa_current_user_is_team_for_restaurant(new.restaurant_id) then
    if exists (
         select 1
         from veroxa_private.momo_client_owned_profile_locks_v1 profile_lock
         where profile_lock.restaurant_id = new.restaurant_id
       ) then
      raise exception using errcode = '42501',
        message = 'momo_restaurant_profile_is_client_owned';
    end if;
    if new.status <> 'team_prefilled'
       or new.created_by is distinct from actor_id
       or new.owner_confirmed_by is not null
       or new.owner_confirmed_at is not null then
      raise exception using errcode = '42501',
        message = 'team_contact_insert_must_be_unconfirmed_prefill';
    end if;
  elsif new.status = 'owner_confirmed' then
    if actor_id is null
       or new.owner_confirmed_by is distinct from actor_id
       or new.created_by is distinct from actor_id
       or not veroxa_private.actor_has_supported_operational_membership_v1(
         new.restaurant_id,
         actor_id,
         'client'::public.veroxa_role_v1
       )
       or veroxa_private.momo_evidence_class_for_user_v1(
         new.restaurant_id, actor_id
       ) is distinct from 'real_owner' then
      raise exception using errcode = '42501',
        message = 'owner_confirmed_contact_requires_active_real_owner_client';
    end if;
  else
    raise exception using errcode = '42501',
      message = 'contact_insert_requires_current_team_or_real_owner_client';
  end if;
  new.created_at := pg_catalog.clock_timestamp();
  return new;
end;
$$;

revoke all on function
  veroxa_private.validate_owner_confirmed_contact_insert_v1()
from public, anon, authenticated, service_role;

create or replace function public.veroxa_owner_apply_contact_confirmation_v1(
  p_restaurant_id uuid,
  p_contact_id uuid,
  p_expected_subject_snapshot_sha256 text,
  p_decision text,
  p_proposed_value jsonb default null,
  p_notes text default null,
  p_client_idempotency_key uuid default null
)
returns table (
  confirmation_id uuid,
  contact_id uuid,
  status public.veroxa_review_status_v1,
  applied_subject_snapshot_sha256 text,
  applied_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  contact_record public.veroxa_restaurant_contacts%rowtype;
  confirmation_record public.veroxa_confirmations%rowtype;
  application_record
    veroxa_private.momo_contact_confirmation_applications_v1%rowtype;
  current_snapshot jsonb;
  current_snapshot_sha256 text;
  result_snapshot_sha256 text;
  normalized_notes text := nullif(pg_catalog.btrim(p_notes), '');
  normalized_value jsonb;
  normalized_name text;
  normalized_email text;
  normalized_phone text;
  normalized_primary boolean;
  request_snapshot jsonb;
  request_sha256 text;
  application_time timestamptz;
  previous_confirmation_setting text;
begin
  if actor_id is null
     or p_contact_id is null
     or p_client_idempotency_key is null
     or not veroxa_private.actor_has_supported_operational_membership_v1(
       p_restaurant_id,
       actor_id,
       'client'::public.veroxa_role_v1
     )
     or veroxa_private.momo_evidence_class_for_user_v1(
       p_restaurant_id, actor_id
     ) is distinct from 'real_owner' then
    raise exception using errcode = '42501',
      message = 'active_real_owner_client_required';
  end if;
  if p_expected_subject_snapshot_sha256 is null
     or p_expected_subject_snapshot_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023',
      message = 'valid_expected_contact_snapshot_sha256_required';
  end if;
  if p_decision is null or p_decision not in ('confirm', 'correct') then
    raise exception using errcode = '22023',
      message = 'owner_direct_contact_decision_must_be_confirm_or_correct';
  end if;
  if pg_catalog.char_length(coalesce(p_notes, '')) > 2000 then
    raise exception using errcode = '22001',
      message = 'confirmation_notes_too_long';
  end if;
  if p_decision = 'confirm' and p_proposed_value is not null then
    raise exception using errcode = '23514',
      message = 'contact_confirmation_cannot_apply_unsubmitted_value';
  end if;
  if p_decision = 'correct' and (
    pg_catalog.jsonb_typeof(p_proposed_value) is distinct from 'object'
    or not coalesce(
      p_proposed_value ?& array['name', 'email', 'phone', 'isPrimary'],
      false
    )
    or p_proposed_value - array['name', 'email', 'phone', 'isPrimary']
      <> '{}'::jsonb
    or pg_catalog.jsonb_typeof(p_proposed_value -> 'name')
      is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_proposed_value -> 'email')
      not in ('string', 'null')
    or pg_catalog.jsonb_typeof(p_proposed_value -> 'phone')
      not in ('string', 'null')
    or pg_catalog.jsonb_typeof(p_proposed_value -> 'isPrimary')
      is distinct from 'boolean'
  ) then
    raise exception using errcode = '22023',
      message = 'canonical_contact_correction_payload_required';
  end if;

  if p_decision = 'correct' then
    normalized_name := pg_catalog.btrim(p_proposed_value ->> 'name');
    normalized_email := nullif(pg_catalog.lower(pg_catalog.btrim(
      p_proposed_value ->> 'email'
    )), '');
    normalized_phone := nullif(pg_catalog.btrim(
      p_proposed_value ->> 'phone'
    ), '');
    normalized_primary := (p_proposed_value ->> 'isPrimary')::boolean;
    if coalesce(
         pg_catalog.char_length(normalized_name) between 1 and 160,
         false
       ) is not true
       or (
         normalized_email is null
         and normalized_phone is null
       )
       or (
         normalized_email is not null
         and (
           pg_catalog.char_length(normalized_email) > 320
           or normalized_email !~
             '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
         )
       )
       or (
         normalized_phone is not null
         and pg_catalog.char_length(pg_catalog.regexp_replace(
           normalized_phone, '[^0-9]', '', 'g'
         )) not between 7 and 15
       ) then
      raise exception using errcode = '22023',
        message = 'valid_contact_correction_values_required';
    end if;
    normalized_value := pg_catalog.jsonb_build_object(
      'name', normalized_name,
      'email', normalized_email,
      'phone', normalized_phone,
      'isPrimary', normalized_primary
    );
  end if;

  request_snapshot := pg_catalog.jsonb_build_object(
    'schemaVersion', 'momo-owner-contact-application-v1',
    'restaurantId', p_restaurant_id,
    'actorId', actor_id,
    'clientIdempotencyKey', p_client_idempotency_key,
    'contactId', p_contact_id,
    'expectedSubjectSnapshotSha256',
      p_expected_subject_snapshot_sha256,
    'decision', p_decision,
    'proposedValue', normalized_value,
    'notes', normalized_notes,
    'externalWriteAllowed', false
  );
  request_sha256 := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      veroxa_private.momo_canonical_json_v1(request_snapshot), 'UTF8'
    ), 'sha256'
  ), 'hex');

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'veroxa-truth-v4:' || p_restaurant_id::text, 0
  ));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'veroxa-contact-application-key:' || p_restaurant_id::text || ':' ||
      actor_id::text || ':' || p_client_idempotency_key::text,
    0
  ));

  select application.* into application_record
  from veroxa_private.momo_contact_confirmation_applications_v1 application
  where application.restaurant_id = p_restaurant_id
    and application.actor_id = actor_id
    and application.client_idempotency_key = p_client_idempotency_key
  for update;
  if found then
    if application_record.request_sha256 is distinct from request_sha256
       or application_record.contact_id is distinct from p_contact_id then
      raise exception using errcode = '23505',
        message = 'momo_contact_confirmation_idempotency_conflict';
    end if;
    return query
    select application_record.confirmation_id,
      application_record.contact_id,
      'approved'::public.veroxa_review_status_v1,
      application_record.result_snapshot_sha256,
      application_record.applied_at;
    return;
  end if;

  select contact.* into contact_record
  from public.veroxa_restaurant_contacts contact
  where contact.id = p_contact_id
    and contact.restaurant_id = p_restaurant_id
    and contact.status not in ('rejected', 'superseded')
  for update;
  if not found then
    raise exception using errcode = '23503',
      message = 'current_contact_subject_required';
  end if;

  current_snapshot := veroxa_private.confirmation_subject_snapshot_v1(
    p_restaurant_id, 'contact', contact_record.id
  );
  current_snapshot_sha256 :=
    veroxa_private.confirmation_snapshot_sha256_v1(current_snapshot);
  if current_snapshot is null
     or current_snapshot_sha256 is distinct from
       p_expected_subject_snapshot_sha256 then
    raise exception using errcode = '40001',
      message = 'contact_subject_changed_refresh_required';
  end if;

  if p_decision = 'confirm'
     and contact_record.status = 'owner_confirmed' then
    raise exception using errcode = '23514',
      message = 'contact_is_already_owner_confirmed';
  end if;
  if p_decision = 'correct'
     and normalized_primary is distinct from contact_record.is_primary then
    raise exception using errcode = '23514',
      message = 'contact_primary_role_change_requires_new_owner_contact';
  end if;
  if p_decision = 'correct'
     and normalized_name is not distinct from contact_record.name
     and normalized_email is not distinct from contact_record.email
     and normalized_phone is not distinct from contact_record.phone
     and normalized_primary is not distinct from contact_record.is_primary then
    raise exception using errcode = '23514',
      message = 'contact_correction_must_change_values';
  end if;
  if p_decision = 'correct'
     and normalized_primary
     and exists (
       select 1
       from public.veroxa_restaurant_contacts other_contact
       where other_contact.restaurant_id = p_restaurant_id
         and other_contact.id <> contact_record.id
         and other_contact.is_primary
         and other_contact.status not in ('rejected', 'superseded')
     ) then
    raise exception using errcode = '23505',
      message = 'primary_contact_already_exists';
  end if;

  update public.veroxa_confirmations pending
  set status = 'rejected',
      reviewed_by = actor_id,
      reviewed_at = pg_catalog.clock_timestamp(),
      review_notes =
        'Superseded by the active real owner atomic contact application.'
  where pending.restaurant_id = p_restaurant_id
    and pending.subject_type = 'contact'
    and coalesce(pending.submitted_subject_id, pending.subject_id) =
      contact_record.id
    and pending.status in ('pending', 'in_review');

  insert into public.veroxa_confirmations (
    restaurant_id,
    subject_type,
    subject_id,
    submitted_subject_id,
    confirmation_kind,
    decision,
    proposed_value,
    notes,
    submitted_by
  ) values (
    p_restaurant_id,
    'contact',
    contact_record.id,
    contact_record.id,
    'contact',
    p_decision,
    case when p_decision = 'correct' then normalized_value else null end,
    normalized_notes,
    actor_id
  ) returning * into confirmation_record;

  if confirmation_record.evidence_class is distinct from 'real_owner'
     or confirmation_record.subject_snapshot_sha256 is distinct from
       p_expected_subject_snapshot_sha256 then
    raise exception using errcode = '40001',
      message = 'contact_owner_authority_or_snapshot_changed';
  end if;

  application_time := confirmation_record.submitted_at;
  update public.veroxa_confirmations confirmation
  set status = 'approved',
      reviewed_by = actor_id,
      reviewed_at = application_time,
      review_notes =
        'Applied atomically by the active real-owner Client.'
  where confirmation.id = confirmation_record.id;

  previous_confirmation_setting := current_setting(
    'veroxa.approved_contact_confirmation_id', true
  );
  begin
    perform pg_catalog.set_config(
      'veroxa.approved_contact_confirmation_id',
      confirmation_record.id::text,
      true
    );
    update public.veroxa_restaurant_contacts contact
    set name = case
          when p_decision = 'correct' then normalized_name
          else contact.name
        end,
        email = case
          when p_decision = 'correct' then normalized_email
          else contact.email
        end,
        phone = case
          when p_decision = 'correct' then normalized_phone
          else contact.phone
        end,
        is_primary = case
          when p_decision = 'correct' then normalized_primary
          else contact.is_primary
        end,
        status = 'owner_confirmed',
        owner_confirmed_by = actor_id,
        owner_confirmed_at = application_time
    where contact.id = contact_record.id
      and contact.restaurant_id = p_restaurant_id;
    if not found then
      raise exception using errcode = '23503',
        message = 'current_contact_subject_required';
    end if;
    perform pg_catalog.set_config(
      'veroxa.approved_contact_confirmation_id',
      coalesce(previous_confirmation_setting, ''),
      true
    );
  exception when others then
    perform pg_catalog.set_config(
      'veroxa.approved_contact_confirmation_id',
      coalesce(previous_confirmation_setting, ''),
      true
    );
    raise;
  end;

  result_snapshot_sha256 :=
    veroxa_private.confirmation_snapshot_sha256_v1(
      veroxa_private.confirmation_subject_snapshot_v1(
        p_restaurant_id, 'contact', contact_record.id
      )
    );
  if result_snapshot_sha256 is null then
    raise exception using errcode = '40001',
      message = 'contact_result_snapshot_missing';
  end if;

  insert into veroxa_private.momo_contact_confirmation_applications_v1 (
    confirmation_id,
    restaurant_id,
    actor_id,
    client_idempotency_key,
    contact_id,
    request_sha256,
    result_snapshot_sha256,
    applied_at
  ) values (
    confirmation_record.id,
    p_restaurant_id,
    actor_id,
    p_client_idempotency_key,
    contact_record.id,
    request_sha256,
    result_snapshot_sha256,
    application_time
  );

  return query select confirmation_record.id,
    contact_record.id,
    'approved'::public.veroxa_review_status_v1,
    result_snapshot_sha256,
    application_time;
end;
$$;

revoke all on function
  public.veroxa_owner_apply_contact_confirmation_v1(
    uuid, uuid, text, text, jsonb, text, uuid
  )
from public, anon, authenticated, service_role;
grant execute on function
  public.veroxa_owner_apply_contact_confirmation_v1(
    uuid, uuid, text, text, jsonb, text, uuid
  )
to authenticated;

create or replace function public.veroxa_register_primary_contact_v2(
  p_restaurant_id uuid,
  p_name text,
  p_email text default null,
  p_phone text default null,
  p_client_idempotency_key uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  normalized_name text := pg_catalog.btrim(p_name);
  normalized_email text := nullif(pg_catalog.lower(pg_catalog.btrim(
    p_email
  )), '');
  normalized_phone text := nullif(pg_catalog.btrim(p_phone), '');
  request_snapshot jsonb;
  request_sha256 text;
  alias_record veroxa_private.momo_contact_registration_aliases_v1%rowtype;
  new_contact_id uuid;
begin
  if actor_id is null
     or p_client_idempotency_key is null
     or not veroxa_private.actor_has_supported_operational_membership_v1(
       p_restaurant_id,
       actor_id,
       'client'::public.veroxa_role_v1
     )
     or veroxa_private.momo_evidence_class_for_user_v1(
       p_restaurant_id, actor_id
     ) is distinct from 'real_owner' then
    raise exception using errcode = '42501',
      message = 'active_real_owner_client_required';
  end if;
  if coalesce(
       pg_catalog.char_length(normalized_name) between 1 and 160,
       false
     ) is not true
     or (normalized_email is null and normalized_phone is null)
     or (
       normalized_email is not null
       and (
         pg_catalog.char_length(normalized_email) > 320
         or normalized_email !~
           '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
       )
     )
     or (
       normalized_phone is not null
       and pg_catalog.char_length(pg_catalog.regexp_replace(
         normalized_phone, '[^0-9]', '', 'g'
       )) not between 7 and 15
     ) then
    raise exception using errcode = '22023',
      message = 'valid_primary_contact_values_required';
  end if;

  request_snapshot := pg_catalog.jsonb_build_object(
    'schemaVersion', 'momo-owner-primary-contact-registration-v1',
    'restaurantId', p_restaurant_id,
    'actorId', actor_id,
    'clientIdempotencyKey', p_client_idempotency_key,
    'name', normalized_name,
    'email', normalized_email,
    'phone', normalized_phone,
    'externalWriteAllowed', false
  );
  request_sha256 := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      veroxa_private.momo_canonical_json_v1(request_snapshot), 'UTF8'
    ), 'sha256'
  ), 'hex');

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'veroxa-truth-v4:' || p_restaurant_id::text, 0
  ));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'veroxa-contact-registration-key:' || p_restaurant_id::text || ':' ||
      actor_id::text || ':' || p_client_idempotency_key::text,
    0
  ));

  select alias.* into alias_record
  from veroxa_private.momo_contact_registration_aliases_v1 alias
  where alias.restaurant_id = p_restaurant_id
    and alias.actor_id = actor_id
    and alias.client_idempotency_key = p_client_idempotency_key
  for update;
  if found then
    if alias_record.request_sha256 is distinct from request_sha256 then
      raise exception using errcode = '23505',
        message = 'momo_contact_registration_idempotency_conflict';
    end if;
    return alias_record.contact_id;
  end if;

  if exists (
    select 1
    from public.veroxa_restaurant_contacts contact
    where contact.restaurant_id = p_restaurant_id
      and contact.is_primary
      and contact.status not in ('rejected', 'superseded')
  ) then
    raise exception using errcode = '23505',
      message = 'primary_contact_already_exists';
  end if;

  insert into public.veroxa_restaurant_contacts (
    restaurant_id,
    contact_kind,
    name,
    email,
    phone,
    is_primary,
    status,
    owner_confirmed_by,
    owner_confirmed_at,
    created_by
  ) values (
    p_restaurant_id,
    'owner',
    normalized_name,
    normalized_email,
    normalized_phone,
    true,
    'owner_confirmed',
    actor_id,
    pg_catalog.clock_timestamp(),
    actor_id
  ) returning id into new_contact_id;

  insert into veroxa_private.momo_contact_registration_aliases_v1 (
    restaurant_id,
    actor_id,
    client_idempotency_key,
    contact_id,
    request_sha256
  ) values (
    p_restaurant_id,
    actor_id,
    p_client_idempotency_key,
    new_contact_id,
    request_sha256
  );

  return new_contact_id;
end;
$$;

revoke all on function
  public.veroxa_register_primary_contact_v2(
    uuid, text, text, text, uuid
  )
from public, anon, authenticated, service_role;
grant execute on function
  public.veroxa_register_primary_contact_v2(
    uuid, text, text, text, uuid
  )
to authenticated;

-- The legacy bootstrap did not require verified real-owner evidence. Keep it
-- closed to every API role, including service-role callers that might
-- accidentally bypass the Client-owned replacement.
revoke all on function
  public.veroxa_register_primary_contact_v1(uuid, text, text, text)
from public, anon, authenticated, service_role;

-- A newly completed profile cannot strand a Team-prefilled contact behind the
-- one-way Client ownership lock. Retire unconfirmed prefills inside the same
-- serialized owner-completion transaction and require a real-owner primary.
alter function public.veroxa_owner_confirm_all_truth_v2(uuid, jsonb)
  rename to veroxa_owner_confirm_all_truth_pre_contact_authority_v2;
alter function
  public.veroxa_owner_confirm_all_truth_pre_contact_authority_v2(uuid, jsonb)
  set schema veroxa_private;
revoke all on function
  veroxa_private.veroxa_owner_confirm_all_truth_pre_contact_authority_v2(
    uuid, jsonb
  )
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
begin
  select result.batch_id,
         result.confirmations_applied,
         result.completed_at
    into strict result_batch_id,
                result_confirmations_applied,
                result_completed_at
  from
    veroxa_private.veroxa_owner_confirm_all_truth_pre_contact_authority_v2(
      p_restaurant_id,
      p_items
    ) result;

  if exists (
    select 1
    from veroxa_private.momo_client_owned_profile_locks_v1 profile_lock
    where profile_lock.restaurant_id = p_restaurant_id
  ) then
    update public.veroxa_restaurant_contacts contact
    set status = 'superseded',
        is_primary = false,
        owner_confirmed_by = null,
        owner_confirmed_at = null,
        notes = pg_catalog.concat_ws(
          E'\n',
          nullif(contact.notes, ''),
          'Retired at the durable Client-owned profile boundary because no real-owner confirmation evidence was recorded.'
        ),
        updated_at = pg_catalog.clock_timestamp()
    where contact.restaurant_id = p_restaurant_id
      and contact.status = 'team_prefilled'
      and contact.owner_confirmed_by is null
      and contact.owner_confirmed_at is null;

    if not exists (
      select 1
      from public.veroxa_restaurant_contacts contact
      join public.veroxa_momo_evidence_authorities authority
        on authority.restaurant_id = contact.restaurant_id
       and authority.user_id = contact.owner_confirmed_by
       and authority.evidence_class = 'real_owner'
       and authority.active
       and authority.retired_at is null
      where contact.restaurant_id = p_restaurant_id
        and contact.is_primary
        and contact.status = 'owner_confirmed'
    ) then
      raise exception using errcode = '23514',
        message = 'complete_profile_requires_real_owner_primary_contact';
    end if;
  end if;

  return query select result_batch_id,
                      result_confirmations_applied,
                      result_completed_at;
end;
$$;

revoke all on function public.veroxa_owner_confirm_all_truth_v2(uuid, jsonb)
from public, anon, authenticated, service_role;
grant execute on function
  public.veroxa_owner_confirm_all_truth_v2(uuid, jsonb)
to authenticated;

-- Contact confirmation is no longer a pending Team-review record. Preserve
-- the reviewed legacy implementation privately for every non-contact subject.
alter function public.veroxa_submit_momo_confirmation_v1(
  uuid, text, uuid, text, text, jsonb, text
) rename to veroxa_submit_momo_confirmation_pre_contact_atomic_v1;
alter function public.veroxa_submit_momo_confirmation_pre_contact_atomic_v1(
  uuid, text, uuid, text, text, jsonb, text
) set schema veroxa_private;
revoke all on function
  veroxa_private.veroxa_submit_momo_confirmation_pre_contact_atomic_v1(
    uuid, text, uuid, text, text, jsonb, text
  )
from public, anon, authenticated, service_role;

create or replace function public.veroxa_submit_momo_confirmation_v1(
  p_restaurant_id uuid,
  p_subject_type text,
  p_subject_id uuid,
  p_confirmation_kind text,
  p_decision text,
  p_proposed_value jsonb default null,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_subject_type = 'contact' then
    raise exception using errcode = '42501',
      message = 'contact_decision_requires_atomic_real_owner_client';
  end if;
  return veroxa_private.veroxa_submit_momo_confirmation_pre_contact_atomic_v1(
    p_restaurant_id,
    p_subject_type,
    p_subject_id,
    p_confirmation_kind,
    p_decision,
    p_proposed_value,
    p_notes
  );
end;
$$;

revoke all on function public.veroxa_submit_momo_confirmation_v1(
  uuid, text, uuid, text, text, jsonb, text
) from public, anon, authenticated, service_role;
grant execute on function public.veroxa_submit_momo_confirmation_v1(
  uuid, text, uuid, text, text, jsonb, text
) to authenticated;

create or replace function public.veroxa_apply_confirmation_v1(
  p_confirmation_id uuid,
  p_decision public.veroxa_review_status_v1,
  p_applied_value jsonb default null,
  p_review_notes text default null
)
returns table (
  confirmation_id uuid,
  status public.veroxa_review_status_v1,
  subject_type text,
  subject_id uuid,
  reviewed_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  confirmation_record public.veroxa_confirmations%rowtype;
  actor_id uuid := (select auth.uid());
begin
  select * into confirmation_record
  from public.veroxa_confirmations confirmation
  where confirmation.id = p_confirmation_id;

  if actor_id is null
     or confirmation_record.id is null
     or not public.veroxa_current_user_is_team_for_restaurant(
       confirmation_record.restaurant_id
     ) then
    raise exception using errcode = '42501',
      message = 'momo_team_confirmation_required';
  end if;

  if confirmation_record.subject_type = 'contact' then
    raise exception using errcode = '42501',
      message = 'contact_decision_requires_atomic_real_owner_client';
  end if;
  if confirmation_record.subject_type = 'truth_field'
     and confirmation_record.decision in ('confirm', 'correct')
     and p_decision = 'approved' then
    raise exception using errcode = '42501',
      message =
        'truth_confirm_or_correct_must_be_applied_by_real_owner_client';
  end if;

  return query
  select result.confirmation_id,
    result.status,
    result.subject_type,
    result.subject_id,
    result.reviewed_at
  from public.veroxa_apply_confirmation_team_scoped_v1(
    p_confirmation_id,
    p_decision,
    p_applied_value,
    p_review_notes
  ) result;
end;
$$;

revoke all on function public.veroxa_apply_confirmation_v1(
  uuid, public.veroxa_review_status_v1, jsonb, text
) from public, anon, authenticated, service_role;
grant execute on function public.veroxa_apply_confirmation_v1(
  uuid, public.veroxa_review_status_v1, jsonb, text
) to authenticated;

-- Add the exact contact snapshot hash to the sanitized Client snapshot and
-- suppress legacy contact-review records that no longer have a Team consumer.
alter function public.veroxa_momo_client_snapshot_v1(uuid)
  rename to veroxa_momo_client_snapshot_pre_contact_atomic_v1;
alter function public.veroxa_momo_client_snapshot_pre_contact_atomic_v1(uuid)
  set schema veroxa_private;
revoke all on function
  veroxa_private.veroxa_momo_client_snapshot_pre_contact_atomic_v1(uuid)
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
  active_contacts jsonb;
  active_confirmations jsonb;
begin
  legacy_snapshot :=
    veroxa_private.veroxa_momo_client_snapshot_pre_contact_atomic_v1(
      target_restaurant_id
    );

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', contact.id,
    'kind', contact.contact_kind,
    'name', contact.name,
    'email', contact.email,
    'phone', contact.phone,
    'isPrimary', contact.is_primary,
    'status', contact.status,
    'ownerConfirmedAt', contact.owner_confirmed_at,
    'subjectSnapshotSha256',
      veroxa_private.confirmation_snapshot_sha256_v1(
        veroxa_private.confirmation_subject_snapshot_v1(
          contact.restaurant_id, 'contact', contact.id
        )
      )
  ) order by contact.is_primary desc, contact.created_at), '[]'::jsonb)
  into active_contacts
  from public.veroxa_restaurant_contacts contact
  where contact.restaurant_id = target_restaurant_id
    and contact.status not in ('rejected', 'superseded');

  select coalesce(pg_catalog.jsonb_agg(
    entry.value order by entry.ordinal
  ), '[]'::jsonb)
  into active_confirmations
  from pg_catalog.jsonb_array_elements(
    coalesce(legacy_snapshot -> 'confirmations', '[]'::jsonb)
  ) with ordinality entry(value, ordinal)
  where coalesce(entry.value ->> 'subjectType', '') <> 'contact';

  return pg_catalog.jsonb_set(
    pg_catalog.jsonb_set(
      legacy_snapshot,
      '{profile,contacts}',
      active_contacts,
      true
    ),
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

-- Momo's durable Client-owned profile already has a verified real-owner
-- primary contact. Any remaining unconfirmed Team prefill is preserved as a
-- superseded audit row. Selection and evidence contain no contact PII.
select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
  'veroxa-truth-v4:' || scope.restaurant_id::text,
  0
))
from veroxa_private.operational_restaurant_scope scope
join veroxa_private.momo_client_owned_profile_locks_v1 profile_lock
  on profile_lock.restaurant_id = scope.restaurant_id
where scope.scope_key = 'momo_house_san_antonio'
  and scope.enabled;

update public.veroxa_restaurant_contacts contact
set status = 'superseded',
    is_primary = false,
    owner_confirmed_by = null,
    owner_confirmed_at = null,
    notes = pg_catalog.concat_ws(
      E'\n',
      nullif(contact.notes, ''),
      'Retired at the durable Client-owned profile boundary because no real-owner confirmation evidence was recorded.'
    ),
    updated_at = pg_catalog.clock_timestamp()
from veroxa_private.operational_restaurant_scope scope
join veroxa_private.momo_client_owned_profile_locks_v1 profile_lock
  on profile_lock.restaurant_id = scope.restaurant_id
where scope.scope_key = 'momo_house_san_antonio'
  and scope.enabled
  and contact.restaurant_id = scope.restaurant_id
  and contact.status = 'team_prefilled'
  and contact.owner_confirmed_by is null
  and contact.owner_confirmed_at is null;

do $contact_authority_postcondition$
begin
  if exists (
    select 1
    from veroxa_private.operational_restaurant_scope scope
    join veroxa_private.momo_client_owned_profile_locks_v1 profile_lock
      on profile_lock.restaurant_id = scope.restaurant_id
    where scope.scope_key = 'momo_house_san_antonio'
      and scope.enabled
      and not exists (
        select 1
        from public.veroxa_restaurant_contacts contact
        join public.veroxa_momo_evidence_authorities authority
          on authority.restaurant_id = contact.restaurant_id
         and authority.user_id = contact.owner_confirmed_by
         and authority.evidence_class = 'real_owner'
         and authority.active
         and authority.retired_at is null
        where contact.restaurant_id = scope.restaurant_id
          and contact.is_primary
          and contact.status = 'owner_confirmed'
      )
  ) then
    raise exception using errcode = '55000',
      message = 'locked_momo_profile_requires_real_owner_primary_contact';
  end if;

  if exists (
    select 1
    from veroxa_private.operational_restaurant_scope scope
    join veroxa_private.momo_client_owned_profile_locks_v1 profile_lock
      on profile_lock.restaurant_id = scope.restaurant_id
    join public.veroxa_restaurant_contacts contact
      on contact.restaurant_id = scope.restaurant_id
    where scope.scope_key = 'momo_house_san_antonio'
      and scope.enabled
      and contact.status = 'team_prefilled'
      and contact.owner_confirmed_by is null
      and contact.owner_confirmed_at is null
  ) then
    raise exception using errcode = '55000',
      message = 'locked_momo_profile_has_active_team_contact_prefill';
  end if;
end;
$contact_authority_postcondition$;

comment on function public.veroxa_owner_apply_contact_confirmation_v1(
  uuid, uuid, text, text, jsonb, text, uuid
) is
  'The active verified real-owner Client atomically confirms or corrects one exact current contact snapshot. Team does not review or apply the decision.';

comment on table
  veroxa_private.momo_contact_confirmation_applications_v1 is
  'Immutable non-PII idempotency and hash lineage for real-owner atomic contact confirmation/correction.';
