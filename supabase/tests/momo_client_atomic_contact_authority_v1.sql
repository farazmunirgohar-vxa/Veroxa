-- Client-owned atomic contact authority. All fixtures roll back; no provider,
-- publication, schedule, website, message, or other external write is made.
begin;
create extension if not exists pgtap with schema extensions;
select plan(3);

select lives_ok($catalog$
do $$
declare
  relation_name text;
  function_name text;
  function_record record;
  function_source text;
begin
  foreach relation_name in array array[
    'momo_contact_confirmation_applications_v1',
    'momo_contact_registration_aliases_v1'
  ] loop
    if to_regclass('veroxa_private.' || relation_name) is null
       or not exists (
         select 1
         from pg_catalog.pg_class relation
         join pg_catalog.pg_namespace namespace_record
           on namespace_record.oid = relation.relnamespace
         where namespace_record.nspname = 'veroxa_private'
           and relation.relname = relation_name
           and relation.relrowsecurity
           and relation.relforcerowsecurity
       )
       or pg_catalog.has_table_privilege(
         'anon', 'veroxa_private.' || relation_name,
         'select,insert,update,delete'
       )
       or pg_catalog.has_table_privilege(
         'authenticated', 'veroxa_private.' || relation_name,
         'select,insert,update,delete'
       )
       or pg_catalog.has_table_privilege(
         'service_role', 'veroxa_private.' || relation_name,
         'select,insert,update,delete'
       ) then
      raise exception 'Private contact authority table posture mismatch: %',
        relation_name;
    end if;
  end loop;

  if pg_catalog.has_table_privilege(
       'authenticated',
       'public.veroxa_restaurant_contacts',
       'insert,update,delete'
     ) then
    raise exception 'Authenticated direct contact writes remain executable';
  end if;

  foreach function_name in array array[
    'public.veroxa_owner_apply_contact_confirmation_v1(uuid,uuid,text,text,jsonb,text,uuid)',
    'public.veroxa_register_primary_contact_v2(uuid,text,text,text,uuid)'
  ] loop
    select procedure.prosecdef, procedure.proconfig
      into function_record
    from pg_catalog.pg_proc procedure
    where procedure.oid = to_regprocedure(function_name);
    if not found
       or not function_record.prosecdef
       or not ('search_path=""' = any(
         coalesce(function_record.proconfig, '{}'::text[])
       ))
       or pg_catalog.has_function_privilege(
         'anon', function_name, 'execute'
       )
       or pg_catalog.has_function_privilege(
         'service_role', function_name, 'execute'
       )
       or not pg_catalog.has_function_privilege(
         'authenticated', function_name, 'execute'
       ) then
      raise exception 'Contact authority RPC posture mismatch: %',
        function_name;
    end if;
  end loop;

  if pg_catalog.has_function_privilege(
       'authenticated',
       'public.veroxa_register_primary_contact_v1(uuid,text,text,text)',
       'execute'
     )
     or pg_catalog.has_function_privilege(
       'authenticated',
       'public.veroxa_apply_confirmation_team_scoped_v1(uuid,public.veroxa_review_status_v1,jsonb,text)',
       'execute'
     )
     or pg_catalog.has_function_privilege(
       'service_role',
       'public.veroxa_apply_confirmation_team_scoped_v1(uuid,public.veroxa_review_status_v1,jsonb,text)',
       'execute'
     ) then
    raise exception 'Legacy contact authority path remains executable';
  end if;

  function_source := pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_apply_confirmation_v1(uuid,public.veroxa_review_status_v1,jsonb,text)'
  ));
  if position('apply_confirmation_pre_platform_gate_v1'
       in function_source
     ) = 0
     or position('momo_team_platform_workflow_gate_v1'
       in function_source) = 0 then
    raise exception 'Team apply wrapper lost the platform-gate delegate';
  end if;
  function_source := pg_catalog.pg_get_functiondef(to_regprocedure(
    'veroxa_private.apply_confirmation_pre_platform_gate_v1(uuid,public.veroxa_review_status_v1,jsonb,text)'
  ));
  if position('contact_decision_requires_atomic_real_owner_client'
       in function_source) = 0 then
    raise exception 'Team platform predecessor does not reject contacts';
  end if;
  function_source := pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_submit_momo_confirmation_v1(uuid,text,uuid,text,text,jsonb,text)'
  ));
  if position('submit_momo_confirmation_pre_platform_gate_v1'
       in function_source
     ) = 0
     or position('momo_team_platform_workflow_gate_v1'
       in function_source) = 0 then
    raise exception 'Client submit wrapper lost the platform-gate delegate';
  end if;
  function_source := pg_catalog.pg_get_functiondef(to_regprocedure(
    'veroxa_private.submit_momo_confirmation_pre_platform_gate_v1(uuid,text,uuid,text,text,jsonb,text)'
  ));
  if position('contact_decision_requires_atomic_real_owner_client'
       in function_source) = 0 then
    raise exception 'Client platform predecessor still queues contacts';
  end if;
  function_source := pg_catalog.pg_get_functiondef(to_regprocedure(
    'veroxa_private.protect_owner_confirmed_contact_v1()'
  ));
  if position('evidence_class = ''real_owner''' in function_source) = 0
     or position('contact_correction_does_not_match_real_owner_payload'
       in function_source) = 0 then
    raise exception 'Contact table guard lost real-owner payload binding';
  end if;
end $$;
$catalog$, 'contact authority RPCs, private ledgers, and legacy denials are fail-closed');

select lives_ok($owner_behavior$
do $$
#variable_conflict use_variable
declare
  restaurant_id constant uuid :=
    '74000000-0000-4000-8000-000000000001';
  team_id constant uuid :=
    '74100000-0000-4000-8000-000000000001';
  owner_id constant uuid :=
    '74100000-0000-4000-8000-000000000002';
  unverified_client_id constant uuid :=
    '74100000-0000-4000-8000-000000000003';
  other_restaurant_id constant uuid :=
    '74000000-0000-4000-8000-000000000002';
  registration_key constant uuid :=
    'ca000000-0000-4000-8000-000000000001';
  confirm_key constant uuid :=
    'ca000000-0000-4000-8000-000000000002';
  correct_key constant uuid :=
    'ca000000-0000-4000-8000-000000000003';
  stale_key constant uuid :=
    'ca000000-0000-4000-8000-000000000004';
  noop_key constant uuid :=
    'ca000000-0000-4000-8000-000000000006';
  primary_contact_id uuid;
  replay_primary_contact_id uuid;
  secondary_contact_id uuid;
  confirmation_id uuid;
  replay_confirmation_id uuid;
  correction_confirmation_id uuid;
  old_snapshot_sha256 text;
  current_snapshot_sha256 text;
  result_snapshot_sha256 text;
  client_snapshot jsonb;
begin
  -- `supabase test db` runs after the production-shaped workflow fixture is
  -- truncated, so this pgTAP owns a complete rollback-only authority fixture.
  insert into public.veroxa_restaurants (id, name, city, state, status)
  values (
    restaurant_id,
    'Atomic Contact Authority Fixture',
    'San Antonio',
    'TX',
    'active'
  );
  insert into public.veroxa_restaurants (id, name, city, state, status)
  values (
    other_restaurant_id,
    'Out-of-Tenant Contact Fixture',
    'Austin',
    'TX',
    'active'
  );
  insert into veroxa_private.operational_restaurant_scope (
    scope_key, restaurant_id, enabled
  ) values ('momo_house_san_antonio', restaurant_id, true);
  insert into veroxa_private.auth_identity_allowlist (
    email, role, display_name, restaurant_id, enabled
  ) values
    (
      'atomic-contact-team@veroxa.invalid',
      'team',
      'Atomic Contact Team',
      restaurant_id,
      true
    ),
    (
      'atomic-contact-owner@veroxa.invalid',
      'client',
      'Atomic Contact Owner',
      restaurant_id,
      true
    ),
    (
      'atomic-contact-unverified@veroxa.invalid',
      'client',
      'Unverified Contact Client',
      restaurant_id,
      true
    );
  insert into auth.users (
    id, instance_id, aud, role, email, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) values
    (
      team_id,
      '00000000-0000-0000-0000-000000000000',
      'authenticated',
      'authenticated',
      'atomic-contact-team@veroxa.invalid',
      pg_catalog.clock_timestamp(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{}'::jsonb,
      pg_catalog.clock_timestamp(),
      pg_catalog.clock_timestamp()
    ),
    (
      owner_id,
      '00000000-0000-0000-0000-000000000000',
      'authenticated',
      'authenticated',
      'atomic-contact-owner@veroxa.invalid',
      pg_catalog.clock_timestamp(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{}'::jsonb,
      pg_catalog.clock_timestamp(),
      pg_catalog.clock_timestamp()
    ),
    (
      unverified_client_id,
      '00000000-0000-0000-0000-000000000000',
      'authenticated',
      'authenticated',
      'atomic-contact-unverified@veroxa.invalid',
      pg_catalog.clock_timestamp(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{}'::jsonb,
      pg_catalog.clock_timestamp(),
      pg_catalog.clock_timestamp()
    );

  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', team_id::text, 'role', 'authenticated'
  )::text, true);
  perform set_config('request.jwt.claim.sub', team_id::text, true);
  execute 'set local role authenticated';
  perform public.veroxa_assign_momo_real_owner_authority_v1(
    restaurant_id,
    'atomic-contact-owner@veroxa.invalid',
    jsonb_build_object(
      'method', 'owner_meeting',
      'verifiedAt', to_char(
        pg_catalog.clock_timestamp() at time zone 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS"Z"'
      ),
      'details',
        'Rollback-only atomic contact real-owner authority fixture.'
    )
  );
  execute 'reset role';

  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', unverified_client_id::text, 'role', 'authenticated'
  )::text, true);
  perform set_config(
    'request.jwt.claim.sub', unverified_client_id::text, true
  );
  execute 'set local role authenticated';
  begin
    perform public.veroxa_register_primary_contact_v2(
      restaurant_id,
      'Unverified Client',
      'atomic-contact-unverified@veroxa.invalid',
      null,
      'ca000000-0000-4000-8000-000000000010'
    );
    raise exception 'Client without real-owner evidence registered contact';
  exception when insufficient_privilege then
    if sqlerrm <> 'active_real_owner_client_required' then raise; end if;
  end;
  execute 'reset role';

  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', owner_id::text, 'role', 'authenticated'
  )::text, true);
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  execute 'set local role authenticated';

  begin
    perform public.veroxa_register_primary_contact_v2(
      other_restaurant_id,
      'Cross Tenant Owner',
      'cross-tenant-owner@veroxa.invalid',
      null,
      'ca000000-0000-4000-8000-000000000011'
    );
    raise exception 'Real owner crossed restaurant tenant boundary';
  exception when insufficient_privilege then
    if sqlerrm <> 'active_real_owner_client_required' then raise; end if;
  end;

  primary_contact_id := public.veroxa_register_primary_contact_v2(
    restaurant_id,
    'Atomic Owner Fixture',
    'atomic-owner@veroxa.invalid',
    null,
    registration_key
  );
  replay_primary_contact_id := public.veroxa_register_primary_contact_v2(
    restaurant_id,
    'Atomic Owner Fixture',
    'atomic-owner@veroxa.invalid',
    null,
    registration_key
  );
  if primary_contact_id is null
     or replay_primary_contact_id is distinct from primary_contact_id then
    raise exception 'Primary-contact exact replay changed identity';
  end if;
  begin
    perform public.veroxa_register_primary_contact_v2(
      restaurant_id,
      'Atomic Owner Fixture',
      'different-owner@veroxa.invalid',
      null,
      registration_key
    );
    raise exception 'Primary-contact idempotency mismatch was accepted';
  exception when unique_violation then
    if sqlerrm <> 'momo_contact_registration_idempotency_conflict' then
      raise;
    end if;
  end;

  execute 'reset role';
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', team_id::text, 'role', 'authenticated'
  )::text, true);
  perform set_config('request.jwt.claim.sub', team_id::text, true);
  execute 'set local role authenticated';
  secondary_contact_id := public.veroxa_save_momo_contact_prefill_v1(
    restaurant_id,
    null,
    'secondary',
    'Unconfirmed Secondary Fixture',
    'secondary-fixture@veroxa.invalid',
    null,
    false
  );

  execute 'reset role';
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', owner_id::text, 'role', 'authenticated'
  )::text, true);
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  execute 'set local role authenticated';
  client_snapshot := public.veroxa_momo_client_snapshot_v1(restaurant_id);
  select contact ->> 'subjectSnapshotSha256'
    into old_snapshot_sha256
  from jsonb_array_elements(
    client_snapshot #> '{profile,contacts}'
  ) contact
  where contact ->> 'id' = secondary_contact_id::text;
  if old_snapshot_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Sanitized contact snapshot omitted exact hash';
  end if;

  select result.confirmation_id,
         result.applied_subject_snapshot_sha256
    into confirmation_id, result_snapshot_sha256
  from public.veroxa_owner_apply_contact_confirmation_v1(
    restaurant_id,
    secondary_contact_id,
    old_snapshot_sha256,
    'confirm',
    null,
    'Owner confirms the exact secondary fixture.',
    confirm_key
  ) result;
  select result.confirmation_id
    into replay_confirmation_id
  from public.veroxa_owner_apply_contact_confirmation_v1(
    restaurant_id,
    secondary_contact_id,
    old_snapshot_sha256,
    'confirm',
    null,
    'Owner confirms the exact secondary fixture.',
    confirm_key
  ) result;
  if confirmation_id is null
     or replay_confirmation_id is distinct from confirmation_id
     or result_snapshot_sha256 !~ '^[0-9a-f]{64}$'
     or not exists (
       select 1
       from public.veroxa_restaurant_contacts contact
       where contact.id = secondary_contact_id
         and contact.restaurant_id = restaurant_id
         and contact.status = 'owner_confirmed'
         and contact.owner_confirmed_by = owner_id
     ) then
    raise exception 'Owner contact confirmation was not atomic/idempotent';
  end if;
  if coalesce(current_setting(
       'veroxa.approved_contact_confirmation_id', true
     ), '') <> '' then
    raise exception 'Atomic contact confirmation leaked its trigger capability';
  end if;

  client_snapshot := public.veroxa_momo_client_snapshot_v1(restaurant_id);
  select contact ->> 'subjectSnapshotSha256'
    into current_snapshot_sha256
  from jsonb_array_elements(
    client_snapshot #> '{profile,contacts}'
  ) contact
  where contact ->> 'id' = secondary_contact_id::text;

  select result.confirmation_id,
         result.applied_subject_snapshot_sha256
    into correction_confirmation_id, result_snapshot_sha256
  from public.veroxa_owner_apply_contact_confirmation_v1(
    restaurant_id,
    secondary_contact_id,
    current_snapshot_sha256,
    'correct',
    jsonb_build_object(
      'name', 'Owner Corrected Secondary Fixture',
      'email', 'corrected-secondary@veroxa.invalid',
      'phone', null,
      'isPrimary', false
    ),
    'Owner corrects the exact secondary fixture.',
    correct_key
  ) result;
  if correction_confirmation_id is null
     or result_snapshot_sha256 = current_snapshot_sha256
     or not exists (
       select 1
       from public.veroxa_restaurant_contacts contact
       where contact.id = secondary_contact_id
         and contact.name = 'Owner Corrected Secondary Fixture'
         and contact.email = 'corrected-secondary@veroxa.invalid'
         and contact.status = 'owner_confirmed'
         and contact.owner_confirmed_by = owner_id
     )
     or not exists (
       select 1
       from veroxa_private.momo_contact_confirmation_applications_v1 application
       where application.confirmation_id = correction_confirmation_id
         and application.restaurant_id = restaurant_id
         and application.actor_id = owner_id
         and application.contact_id = secondary_contact_id
         and not application.external_write_allowed
     ) then
    raise exception 'Owner contact correction lost exact authority/lineage';
  end if;
  if coalesce(current_setting(
       'veroxa.approved_contact_confirmation_id', true
     ), '') <> '' then
    raise exception 'Atomic contact correction leaked its trigger capability';
  end if;

  begin
    perform * from public.veroxa_owner_apply_contact_confirmation_v1(
      restaurant_id,
      secondary_contact_id,
      result_snapshot_sha256,
      'correct',
      jsonb_build_object(
        'name', 'Owner Corrected Secondary Fixture',
        'email', 'corrected-secondary@veroxa.invalid',
        'phone', null,
        'isPrimary', false
      ),
      'A correction must change at least one canonical contact value.',
      noop_key
    );
    raise exception 'No-op contact correction was accepted';
  exception when check_violation then
    if sqlerrm <> 'contact_correction_must_change_values' then raise; end if;
  end;
  if exists (
    select 1
    from veroxa_private.momo_contact_confirmation_applications_v1 application
    where application.restaurant_id = restaurant_id
      and application.actor_id = owner_id
      and application.client_idempotency_key = noop_key
  ) then
    raise exception 'Rejected no-op contact correction left application state';
  end if;

  begin
    perform * from public.veroxa_owner_apply_contact_confirmation_v1(
      restaurant_id,
      secondary_contact_id,
      current_snapshot_sha256,
      'correct',
      jsonb_build_object(
        'name', 'Owner Corrected Secondary Fixture',
        'email', 'corrected-secondary@veroxa.invalid',
        'phone', null,
        'isPrimary', false
      ),
      'Different payload under the same key.',
      correct_key
    );
    raise exception 'Contact idempotency mismatch was accepted';
  exception when unique_violation then
    if sqlerrm <> 'momo_contact_confirmation_idempotency_conflict' then
      raise;
    end if;
  end;

  begin
    perform * from public.veroxa_owner_apply_contact_confirmation_v1(
      restaurant_id,
      secondary_contact_id,
      current_snapshot_sha256,
      'correct',
      jsonb_build_object(
        'name', 'Stale Secondary Fixture',
        'email', 'stale-secondary@veroxa.invalid',
        'phone', null,
        'isPrimary', false
      ),
      null,
      stale_key
    );
    raise exception 'Stale contact snapshot was accepted';
  exception when serialization_failure then
    if sqlerrm <> 'contact_subject_changed_refresh_required' then
      raise;
    end if;
  end;

  begin
    perform public.veroxa_submit_momo_confirmation_v1(
      restaurant_id,
      'contact',
      secondary_contact_id,
      'contact',
      'confirm',
      null,
      null
    );
    raise exception 'Legacy contact review submission remained available';
  exception when insufficient_privilege then
    if sqlerrm <> 'contact_decision_requires_atomic_real_owner_client' then
      raise;
    end if;
  end;

  execute 'reset role';
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', team_id::text, 'role', 'authenticated'
  )::text, true);
  perform set_config('request.jwt.claim.sub', team_id::text, true);
  execute 'set local role authenticated';
  begin
    perform * from public.veroxa_apply_confirmation_v1(
      correction_confirmation_id,
      'approved',
      null,
      'Team must never apply restaurant contacts.'
    );
    raise exception 'Team applied an owner contact decision';
  exception when insufficient_privilege then
    if sqlerrm <> 'contact_decision_requires_atomic_real_owner_client' then
      raise;
    end if;
  end;
  begin
    perform * from public.veroxa_owner_apply_contact_confirmation_v1(
      restaurant_id,
      secondary_contact_id,
      result_snapshot_sha256,
      'confirm',
      null,
      null,
      'ca000000-0000-4000-8000-000000000005'
    );
    raise exception 'Team used real-owner contact authority';
  exception when insufficient_privilege then
    if sqlerrm <> 'active_real_owner_client_required' then raise; end if;
  end;
  execute 'reset role';
end $$;
$owner_behavior$, 'real owner registers, confirms, corrects, and replays contacts atomically while Team is denied');

select lives_ok($tenant_and_shape_denials$
do $$
declare
  function_source text;
begin
  function_source := pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_owner_apply_contact_confirmation_v1(uuid,uuid,text,text,jsonb,text,uuid)'
  ));
  if position('actor_has_supported_operational_membership_v1'
       in function_source) = 0
     or position('momo_evidence_class_for_user_v1'
       in function_source) = 0
     or position('veroxa-truth-v4:' in function_source) = 0
     or position('for update' in lower(function_source)) = 0
     or position('canonical_contact_correction_payload_required'
       in function_source) = 0
     or position('contact_primary_role_change_requires_new_owner_contact'
       in function_source) = 0
     or position('contact_correction_must_change_values'
       in function_source) = 0
     or position('previous_confirmation_setting'
       in function_source) = 0
     or position('externalWriteAllowed' in function_source) = 0 then
    raise exception 'Atomic contact RPC lost tenant, shape, or lock guard';
  end if;
  function_source := pg_catalog.pg_get_functiondef(to_regprocedure(
    'veroxa_private.protect_owner_confirmed_contact_v1()'
  ));
  if position('contact_identity_is_immutable' in function_source) = 0
     or position('atomic_contact_application_must_remain_owner_confirmed'
       in function_source) = 0
     or position('momo_client_owned_profile_locks_v1'
       in function_source) = 0 then
    raise exception 'Contact table guard lost identity, status, or lock boundary';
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
    raise exception 'Locked Momo profile retained an active Team prefill';
  end if;
end $$;
$tenant_and_shape_denials$, 'tenant, payload, concurrency, and locked-profile invariants remain explicit');

select * from finish();
rollback;
