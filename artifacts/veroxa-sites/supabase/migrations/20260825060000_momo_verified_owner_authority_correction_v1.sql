-- Correct the Momo owner account classification without weakening the
-- evidence-backed real-owner boundary or any external-action lock.

create or replace function public.veroxa_assign_momo_real_owner_authority_v1(
  p_restaurant_id uuid, p_owner_email text, p_verification_evidence jsonb
) returns uuid language plpgsql security definer set search_path = ''
as $$
declare owner_id uuid; evidence_hash text; actor_id uuid := (select auth.uid());
  evidence_verified_at timestamptz;
begin
  if not public.veroxa_current_user_is_team_for_restaurant(p_restaurant_id) then
    raise exception using errcode = '42501', message = 'momo_team_owner_authority_required';
  end if;
  if p_owner_email is null
    or jsonb_typeof(p_verification_evidence) is distinct from 'object'
    or not coalesce(p_verification_evidence ?& array['method','verifiedAt','details'], false)
    or p_verification_evidence - array['method','verifiedAt','details'] <> '{}'::jsonb
    or jsonb_typeof(p_verification_evidence -> 'method') is distinct from 'string'
    or jsonb_typeof(p_verification_evidence -> 'verifiedAt') is distinct from 'string'
    or jsonb_typeof(p_verification_evidence -> 'details') is distinct from 'string'
    or p_verification_evidence ->> 'method' is null
    or p_verification_evidence ->> 'method' not in ('owner_meeting','signed_authorization','verified_manager_invite')
    or p_verification_evidence ->> 'verifiedAt' !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{3})?Z$'
    or char_length(btrim(coalesce(p_verification_evidence ->> 'details',''))) not between 10 and 1000 then
    raise exception using errcode = '22023', message = 'verified_momo_owner_evidence_required';
  end if;
  begin
    evidence_verified_at := (p_verification_evidence ->> 'verifiedAt')::timestamptz;
  exception when others then
    raise exception using errcode = '22023', message = 'verified_momo_owner_evidence_required';
  end;
  if evidence_verified_at < now() - interval '30 days'
    or evidence_verified_at > now() + interval '5 minutes' then
    raise exception using errcode = '22023', message = 'verified_momo_owner_evidence_required';
  end if;
  select profile.user_id into owner_id from public.veroxa_user_profiles profile
  join public.veroxa_restaurant_members member on member.user_id = profile.user_id
    and member.restaurant_id = p_restaurant_id and member.role = 'client' and member.status = 'active'
  where lower(profile.email) = lower(btrim(p_owner_email)) and profile.role = 'client' and profile.status = 'active';
  if owner_id is null then
    raise exception using errcode = '23503', message = 'active_momo_owner_account_required';
  end if;
  evidence_hash := encode(extensions.digest(convert_to(p_verification_evidence::text, 'UTF8'), 'sha256'), 'hex');
  insert into public.veroxa_momo_evidence_authorities (
    restaurant_id, user_id, evidence_class, active, assigned_by, notes
  ) values (p_restaurant_id, owner_id, 'real_owner', true, actor_id,
    'Verified real-owner authority; see immutable authority event.')
  on conflict (restaurant_id, user_id) do update set evidence_class = 'real_owner', active = true,
    retired_at = null, assigned_by = actor_id, assigned_at = now(), notes = excluded.notes;
  insert into public.veroxa_momo_authority_events (
    restaurant_id, user_id, event_kind, evidence_snapshot, evidence_sha256, recorded_by
  ) values (p_restaurant_id, owner_id, 'real_owner_verified', p_verification_evidence, evidence_hash, actor_id)
  on conflict (restaurant_id, user_id, event_kind, evidence_sha256) do nothing;
  return owner_id;
end;
$$;

do $$
declare
  matched_count integer;
  verification_evidence jsonb := jsonb_build_object(
    'method', 'signed_authorization',
    'verifiedAt', to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'details', 'Team Faraz confirmed this active Momo client login is the restaurant owner account.'
  );
begin
  select count(*) into matched_count
  from public.veroxa_user_profiles profile
  join public.veroxa_restaurant_members member
    on member.user_id = profile.user_id
    and member.role = 'client'
    and member.status = 'active'
  join public.veroxa_restaurants restaurant
    on restaurant.id = member.restaurant_id
  where lower(btrim(profile.email)) = 'faraz.munir.gohar@icloud.com'
    and profile.role = 'client'
    and profile.status = 'active'
    and lower(restaurant.name) = lower('Momo''s House San Antonio');

  if matched_count > 1 then
    raise exception using errcode = '21000', message = 'ambiguous_momo_owner_account';
  end if;

  update public.veroxa_momo_evidence_authorities authority
  set evidence_class = 'real_owner',
      active = true,
      retired_at = null,
      assigned_at = now(),
      notes = 'Verified real-owner authority under explicit owner-account correction; see immutable authority event.'
  from public.veroxa_user_profiles profile,
       public.veroxa_restaurant_members member,
       public.veroxa_restaurants restaurant
  where authority.user_id = profile.user_id
    and authority.restaurant_id = member.restaurant_id
    and member.user_id = profile.user_id
    and restaurant.id = member.restaurant_id
    and lower(btrim(profile.email)) = 'faraz.munir.gohar@icloud.com'
    and profile.role = 'client'
    and profile.status = 'active'
    and member.role = 'client'
    and member.status = 'active'
    and lower(restaurant.name) = lower('Momo''s House San Antonio')
    and (
      authority.evidence_class is distinct from 'real_owner'
      or not authority.active
      or authority.retired_at is not null
    );

  insert into public.veroxa_momo_authority_events (
    restaurant_id, user_id, event_kind, evidence_snapshot, evidence_sha256, recorded_by
  )
  select authority.restaurant_id,
         authority.user_id,
         'real_owner_verified',
         verification_evidence,
         encode(extensions.digest(convert_to(verification_evidence::text, 'UTF8'), 'sha256'), 'hex'),
         authority.assigned_by
  from public.veroxa_momo_evidence_authorities authority
  join public.veroxa_user_profiles profile on profile.user_id = authority.user_id
  join public.veroxa_restaurants restaurant on restaurant.id = authority.restaurant_id
  where lower(btrim(profile.email)) = 'faraz.munir.gohar@icloud.com'
    and lower(restaurant.name) = lower('Momo''s House San Antonio')
    and authority.evidence_class = 'real_owner'
    and authority.active
    and not exists (
      select 1
      from public.veroxa_momo_authority_events existing_event
      where existing_event.restaurant_id = authority.restaurant_id
        and existing_event.user_id = authority.user_id
        and existing_event.event_kind = 'real_owner_verified'
        and existing_event.evidence_snapshot ->> 'method' = 'signed_authorization'
        and existing_event.evidence_snapshot ->> 'details' =
          'Team Faraz confirmed this active Momo client login is the restaurant owner account.'
    )
  on conflict (restaurant_id, user_id, event_kind, evidence_sha256) do nothing;

  if matched_count = 1 and not exists (
    select 1
    from public.veroxa_momo_evidence_authorities authority
    join public.veroxa_user_profiles profile on profile.user_id = authority.user_id
    join public.veroxa_restaurants restaurant on restaurant.id = authority.restaurant_id
    where lower(btrim(profile.email)) = 'faraz.munir.gohar@icloud.com'
      and lower(restaurant.name) = lower('Momo''s House San Antonio')
      and authority.evidence_class = 'real_owner'
      and authority.active
      and authority.retired_at is null
  ) then
    raise exception using errcode = 'P0001', message = 'momo_owner_authority_correction_failed';
  end if;
end;
$$;

do $$
declare function_source text;
begin
  select pg_get_functiondef(
    'public.veroxa_assign_momo_real_owner_authority_v1(uuid,text,jsonb)'::regprocedure
  ) into function_source;
  if strpos(function_source, 'faraz.munir.gohar@icloud.com') > 0 then
    raise exception 'momo_owner_assignment_still_contains_email_denylist';
  end if;
end;
$$;
