-- Active contract for the retired restaurant setup checklist.
begin;
create extension if not exists pgtap with schema extensions;
select plan(2);

select lives_ok($catalog$
do $$
declare
  media_upload_definition text;
begin
  if to_regclass(
       'veroxa_private.veroxa_retired_onboarding_step_records_v1'
     ) is null then
    raise exception 'Private checklist audit archive is missing';
  end if;
  if exists (
    select 1
    from veroxa_private.veroxa_retired_onboarding_step_records_v1 archive
    where archive.row_snapshot_sha256 is distinct from encode(
      extensions.digest(
        convert_to(archive.row_snapshot::text, 'UTF8'),
        'sha256'
      ),
      'hex'
    )
  ) then
    raise exception 'Private checklist archive hash verification failed';
  end if;
  if to_regclass(
       'veroxa_private.veroxa_retired_onboarding_confirmation_records_v1'
     ) is null then
    raise exception 'Private checklist confirmation archive is missing';
  end if;
  if exists (
    select 1
    from veroxa_private.veroxa_retired_onboarding_confirmation_records_v1 archive
    where archive.row_snapshot_sha256 is distinct from encode(
      extensions.digest(
        convert_to(archive.row_snapshot::text, 'UTF8'),
        'sha256'
      ),
      'hex'
    )
  ) then
    raise exception 'Private checklist confirmation archive hash verification failed';
  end if;
  if not exists (
    select 1
    from pg_catalog.pg_trigger trigger_record
    where trigger_record.tgrelid =
      'public.veroxa_readiness_dimensions'::regclass
      and trigger_record.tgname = 'veroxa_readiness_dimensions_actor_guard'
      and not trigger_record.tgisinternal
  ) then
    raise exception 'Readiness actor guard was not restored after migration reconciliation';
  end if;
  if to_regclass('public.veroxa_onboarding_steps') is null
     or exists (select 1 from public.veroxa_onboarding_steps)
     or has_table_privilege('anon', 'public.veroxa_onboarding_steps', 'select')
     or has_table_privilege('authenticated', 'public.veroxa_onboarding_steps', 'select')
     or has_table_privilege('service_role', 'public.veroxa_onboarding_steps', 'select')
     or has_table_privilege('authenticated', 'public.veroxa_onboarding_steps', 'insert')
     or has_table_privilege('authenticated', 'public.veroxa_onboarding_steps', 'update')
     or has_table_privilege('authenticated', 'public.veroxa_onboarding_steps', 'delete') then
    raise exception 'Checklist compatibility tombstone is missing, populated, or exposed';
  end if;
  if to_regprocedure(
       'public.veroxa_update_momo_onboarding_step_v1(uuid,uuid,public.veroxa_readiness_status_v1,jsonb,text,uuid)'
     ) is not null then
    raise exception 'Retired checklist writer remains callable';
  end if;
  if exists (
    select 1
    from public.veroxa_confirmations confirmation
    where confirmation.subject_type = 'onboarding_step'
       or confirmation.confirmation_kind = 'onboarding'
  ) then
    raise exception 'Retired checklist decisions remain in the active confirmation table';
  end if;
  if exists (
    select 1
    from public.veroxa_readiness_dimensions
    where dimension_key = 'business_truth_and_onboarding'
  ) then
    raise exception 'Readiness still requires the retired checklist';
  end if;
  select pg_get_functiondef(
    'public.veroxa_begin_media_upload_v1(uuid,uuid,text,text,bigint,text,jsonb,jsonb,date,text,text)'::regprocedure
  ) into media_upload_definition;
  if strpos(media_upload_definition, 'veroxa_provider_connections') > 0
     or strpos(media_upload_definition, 'veroxa_presence_profiles') > 0
     or strpos(media_upload_definition, 'veroxa_momo_manual_pilot_gate_v1') > 0 then
    raise exception 'Media intake incorrectly depends on connected platforms or the retired setup gate';
  end if;
end;
$$;
$catalog$, 'Checklist rows are privately archived while readiness and active authority guards remain enforced');

select lives_ok($snapshot$
do $$
declare
  v_restaurant_id uuid := '79000000-0000-4000-8000-000000000001';
  v_owner_user_id uuid := '79000000-0000-4000-8000-000000000002';
  v_snapshot jsonb;
begin
  insert into public.veroxa_restaurants (id, name, city, state, status)
  values (
    v_restaurant_id,
    'Checklist Retirement Snapshot Fixture',
    'San Antonio',
    'TX',
    'active'
  );
  insert into veroxa_private.operational_restaurant_scope (
    scope_key, restaurant_id, enabled
  ) values ('momo_house_san_antonio', v_restaurant_id, true);
  insert into veroxa_private.auth_identity_allowlist (
    email, role, display_name, restaurant_id, enabled
  ) values (
    'checklist-retirement-owner@veroxa.invalid',
    'client',
    'Checklist Retirement Owner',
    v_restaurant_id,
    true
  );
  insert into auth.users (
    id, instance_id, aud, role, email, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) values (
    v_owner_user_id,
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'checklist-retirement-owner@veroxa.invalid',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    now(),
    now()
  );

  perform set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', v_owner_user_id::text,
      'role', 'authenticated'
    )::text,
    true
  );
  execute 'set local role authenticated';
  v_snapshot := public.veroxa_momo_client_snapshot_v1(v_restaurant_id);

  if not (v_snapshot ? 'profile')
     or v_snapshot ? 'onboarding'
     or v_snapshot -> 'profile' ? 'steps'
     or not (v_snapshot -> 'profile' ? 'truthFields')
     or not (v_snapshot -> 'profile' ? 'presence') then
    raise exception 'Client snapshot did not move from details directly to connected platforms';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(
      coalesce(v_snapshot -> 'confirmations', '[]'::jsonb)
    ) confirmation(value)
    where confirmation.value ->> 'subjectType' = 'onboarding_step'
       or confirmation.value ->> 'kind' = 'onboarding'
  ) then
    raise exception 'Client snapshot exposed retired checklist history';
  end if;
  execute 'reset role';
exception when others then
  execute 'reset role';
  raise;
end;
$$;
$snapshot$, 'Owner snapshot contains restaurant details and connected platforms with no checklist payload or history');

select * from finish();
rollback;
