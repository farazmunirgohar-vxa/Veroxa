-- Focused pgTAP contract for the Momo zero-cost operating rehearsal.
-- No provider, AI, email, or external publishing call is made by this test.
begin;
create extension if not exists pgtap with schema extensions;
select plan(2);

select lives_ok($catalog$
do $$
declare
  table_name text;
  function_name text;
begin
  foreach table_name in array array[
    'veroxa_content_input_ledger','veroxa_activation_decisions'
  ] loop
    if to_regclass('public.' || table_name) is null then
      raise exception 'Zero-cost rehearsal table is missing: %', table_name;
    end if;
    if not exists (
      select 1 from pg_class relation
      join pg_namespace namespace on namespace.oid = relation.relnamespace
      where namespace.nspname = 'public' and relation.relname = table_name
        and relation.relrowsecurity and relation.relforcerowsecurity
    ) then
      raise exception 'Zero-cost rehearsal table does not force RLS: %', table_name;
    end if;
  end loop;

  foreach function_name in array array[
    'public.veroxa_submit_momo_confirmation_v1(uuid,text,uuid,text,text,jsonb,text)',
    'public.veroxa_create_truth_revisions_v1(uuid,jsonb)',
    'public.veroxa_save_momo_contact_prefill_v1(uuid,uuid,text,text,text,text,boolean)',
    'public.veroxa_update_momo_presence_v1(uuid,uuid,text,public.veroxa_connection_status_v1,public.veroxa_truth_status_v1,text,uuid)',
    'public.veroxa_add_momo_media_tag_v1(uuid,uuid,text)',
    'public.veroxa_revoke_momo_media_rights_v1(uuid,uuid,text)',
    'public.veroxa_create_manual_content_draft_v1(uuid,uuid,uuid,text,text,text,boolean,uuid[],text)',
    'public.veroxa_create_manual_variant_v1(uuid,uuid,text,text)',
    'public.veroxa_schedule_momo_variant_v1(uuid,uuid,timestamp without time zone,text)',
    'public.veroxa_create_momo_report_draft_v1(uuid,text,date,date,jsonb,uuid[])',
    'public.veroxa_revise_momo_report_draft_v1(uuid,jsonb,uuid[])',
    'public.veroxa_transition_work_item_v1(uuid,public.veroxa_job_status_v1,text,text,boolean,jsonb)',
    'public.veroxa_transition_momo_alert_v1(uuid,text,text)',
    'public.veroxa_provider_preflight_v1(uuid,text,text)',
    'public.veroxa_run_momo_no_go_rehearsal_v1(uuid,text)'
  ] loop
    if to_regprocedure(function_name) is null then
      raise exception 'Required zero-cost rehearsal RPC is missing: %', function_name;
    end if;
    if not exists (
      select 1 from pg_proc
      where oid = to_regprocedure(function_name) and prosecdef
        and 'search_path=""' = any(coalesce(proconfig, '{}'::text[]))
    ) then
      raise exception 'RPC is not SECURITY DEFINER with empty search path: %', function_name;
    end if;
    if has_function_privilege('anon', function_name, 'execute')
       or not has_function_privilege('authenticated', function_name, 'execute') then
      raise exception 'RPC execute privilege is unsafe: %', function_name;
    end if;
  end loop;

  if to_regprocedure(
       'public.veroxa_update_momo_onboarding_step_v1(uuid,uuid,public.veroxa_readiness_status_v1,jsonb,text,uuid)'
     ) is not null then
    raise exception 'Retired onboarding writer remains active';
  end if;
  if to_regclass('public.veroxa_onboarding_steps') is null
     or exists (select 1 from public.veroxa_onboarding_steps)
     or has_table_privilege('authenticated', 'public.veroxa_onboarding_steps', 'select')
     or has_table_privilege('service_role', 'public.veroxa_onboarding_steps', 'select') then
    raise exception 'Retired onboarding compatibility tombstone is missing, populated, or exposed';
  end if;
  if to_regclass(
       'veroxa_private.veroxa_retired_onboarding_step_records_v1'
     ) is null then
    raise exception 'Private onboarding audit archive is missing';
  end if;

  function_name :=
    'public.veroxa_register_momo_media_v2(uuid,text,text,bigint,text,text,jsonb,date)';
  if to_regprocedure(function_name) is null then
    raise exception 'Held media registration RPC is missing';
  end if;
  if not exists (
    select 1 from pg_proc
    where oid = to_regprocedure(function_name) and prosecdef
      and 'search_path=""' = any(coalesce(proconfig, '{}'::text[]))
  ) then
    raise exception 'Held media registration RPC lost hardened posture';
  end if;
  if has_function_privilege('anon', function_name, 'execute')
     or has_function_privilege('authenticated', function_name, 'execute')
     or has_function_privilege('service_role', function_name, 'execute') then
    raise exception 'Media registration operational hold was lifted';
  end if;

  function_name :=
    'public.veroxa_queue_momo_publication_v1(uuid,uuid,uuid,uuid)';
  if to_regprocedure(function_name) is null then
    raise exception 'Posting-off publication guard RPC is missing';
  end if;
  if not exists (
    select 1 from pg_proc
    where oid = to_regprocedure(function_name) and prosecdef
      and 'search_path=""' = any(coalesce(proconfig, '{}'::text[]))
  ) then
    raise exception 'Posting-off publication guard lost hardened posture';
  end if;
  if has_function_privilege('anon', function_name, 'execute')
     or has_function_privilege('authenticated', function_name, 'execute')
     or has_function_privilege('service_role', function_name, 'execute') then
    raise exception 'Posting-off publication guard became externally executable';
  end if;

  foreach table_name in array array[
    'veroxa_restaurant_truth_fields','veroxa_restaurant_contacts',
    'veroxa_confirmations','veroxa_media_assets','veroxa_media_rights',
    'veroxa_media_reviews','veroxa_media_tags','veroxa_media_asset_tags',
    'veroxa_content_variants','veroxa_content_calendar','veroxa_media_usage',
    'veroxa_provider_connections','veroxa_publish_queue','veroxa_publish_attempts',
    'veroxa_job_attempts','veroxa_activity_events','veroxa_reports',
    'veroxa_monitor_checks','veroxa_alerts','veroxa_recovery_runs',
    'veroxa_content_input_ledger','veroxa_activation_decisions'
  ] loop
    if has_table_privilege('authenticated', 'public.' || table_name, 'delete') then
      raise exception 'Authenticated delete survived on protected table: %', table_name;
    end if;
  end loop;

  if veroxa_private.truth_value_shape_valid_v1(
       'claims.halal', '["no","halal"]'::jsonb
     ) or veroxa_private.truth_value_shape_valid_v1(
       'identity.display_name', '{"text":"Momo","extra":true}'::jsonb
     ) then
    raise exception 'Canonical truth shape accepted mixed halal or extra object keys';
  end if;
  if not veroxa_private.truth_value_shape_valid_v1(
       'claims.halal', '["halal"]'::jsonb
     ) or not veroxa_private.truth_value_shape_valid_v1(
       'identity.display_name', '{"text":"Momo"}'::jsonb
     ) then
    raise exception 'Canonical truth shape rejected supported values';
  end if;
  if veroxa_private.report_summary_safe_v1(
       '{"narrative":"Momo is halal, open 24/7, with free delivery."}'::jsonb
     ) or veroxa_private.report_summary_safe_v1(
       '{"narrative":"Rehearsal update: Team recorded internal testing activity for this period. No external outcome is claimed.","extra":true}'::jsonb
     ) then
    raise exception 'Report allowlist accepted unsupported claims or extra keys';
  end if;
  if not veroxa_private.report_summary_safe_v1(
       '{"narrative":"Rehearsal update: Team recorded internal testing activity for this period. No external outcome is claimed."}'::jsonb
     ) then
    raise exception 'Report allowlist rejected its exact safe narrative';
  end if;

  if has_function_privilege(
       'authenticated',
       'public.veroxa_create_truth_revision_v1(uuid,text,text,jsonb,text)',
       'execute'
     ) or has_function_privilege(
       'authenticated',
       'public.veroxa_register_momo_media_v1(uuid,text,text,bigint,text,text,jsonb,timestamp with time zone)',
       'execute'
  ) then
    raise exception 'A superseded legacy writer remains executable';
  end if;

  foreach table_name in array array[
    'momo_ready_images_v4', 'momo_ready_revision_requests_v4'
  ] loop
    if to_regclass('veroxa_private.' || table_name) is null
       or not exists (
         select 1
         from pg_catalog.pg_class relation
         join pg_catalog.pg_namespace namespace_record
           on namespace_record.oid = relation.relnamespace
         where namespace_record.nspname = 'veroxa_private'
           and relation.relname = table_name
           and relation.relrowsecurity
           and relation.relforcerowsecurity
       )
       or has_table_privilege(
         'authenticated', 'veroxa_private.' || table_name,
         'select,insert,update,delete'
       )
       or has_table_privilege(
         'service_role', 'veroxa_private.' || table_name,
         'select,insert,update,delete'
       ) then
      raise exception 'Momo Ready v4 private ledger is exposed: %', table_name;
    end if;
  end loop;

  foreach function_name in array array[
    'public.veroxa_owner_confirm_all_truth_v2(uuid,jsonb)',
    'public.veroxa_reserve_momo_ready_image_v4(uuid,uuid,uuid,text,text,text,text,text,text,text)',
    'public.veroxa_finalize_momo_ready_image_v4(uuid)',
    'public.veroxa_momo_ready_review_status_v3(uuid,uuid)',
    'public.veroxa_decide_momo_ready_package_v4(uuid,text,text,text,text,text)',
    'public.veroxa_momo_ready_images_v4(uuid,uuid)'
  ] loop
    if to_regprocedure(function_name) is null
       or has_function_privilege('anon', function_name, 'execute')
       or not has_function_privilege('authenticated', function_name, 'execute')
       or has_function_privilege('service_role', function_name, 'execute') then
      raise exception 'Momo Ready v4 authenticated RPC is unsafe: %',
        function_name;
    end if;
  end loop;

  foreach function_name in array array[
    'public.veroxa_owner_apply_truth_confirmation_v1(uuid,uuid,text,text,jsonb,text)',
    'public.veroxa_decide_momo_ready_package_v3(uuid,text,text,text,text)'
  ] loop
    if to_regprocedure(function_name) is null
       or has_function_privilege('anon', function_name, 'execute')
       or has_function_privilege('authenticated', function_name, 'execute')
       or has_function_privilege('service_role', function_name, 'execute') then
      raise exception 'Retired Momo Ready writer remains executable: %',
        function_name;
    end if;
  end loop;

  foreach function_name in array array[
    'public.veroxa_start_momo_media_ai_provider_v2(uuid,text,uuid)',
    'public.veroxa_complete_momo_media_ai_candidate_v2(uuid,text,text,text,bigint,integer,integer,text,bigint,text,jsonb,uuid)',
    'public.veroxa_fail_momo_media_ai_candidate_v2(uuid,text,text,uuid)'
  ] loop
    if to_regprocedure(function_name) is null
       or has_function_privilege('anon', function_name, 'execute')
       or has_function_privilege('authenticated', function_name, 'execute')
       or not has_function_privilege('service_role', function_name, 'execute')
    then
      raise exception 'Momo Ready v4 service worker RPC is unsafe: %',
        function_name;
    end if;
  end loop;
end $$;
$catalog$, 'Zero-cost rehearsal catalog, exact shapes, grants, and RPC posture are fail-closed');

-- The final schema intentionally keeps intake held. This grant is scoped to
-- the rollback-only rehearsal transaction after the catalog proves the hold.
grant execute on function public.veroxa_register_momo_media_v2(
  uuid,text,text,bigint,text,text,jsonb,date
) to authenticated;
-- This historical rehearsal predates durable upload-to-Ready. Exercise its
-- old media fixture only through the now-private implementations; the public
-- wrappers remain covered by the current coordinator acceptance test.
grant usage on schema veroxa_private to authenticated;
grant execute on function
  veroxa_private.veroxa_review_momo_media_pre_upload_ready_v1(
    uuid,public.veroxa_review_status_v1,smallint,text,boolean
  ),
  veroxa_private.veroxa_add_momo_media_tag_pre_upload_ready_v1(
    uuid,uuid,text
  ) to authenticated;

select lives_ok($workflow$
do $$
declare
  v_restaurant_id uuid := '70000000-0000-0000-0000-000000000001';
  v_team_user_id uuid := '71000000-0000-0000-0000-000000000001';
  v_client_user_id uuid := '71000000-0000-0000-0000-000000000002';
  v_authorizer_user_id uuid := '71000000-0000-0000-0000-000000000003';
  v_truth_ids uuid[];
  v_applied_truth_ids uuid[];
  v_owner_truth_items jsonb;
  v_identity_id uuid;
  v_identity_snapshot_sha256 text;
  v_mixed_pending_id uuid;
  v_mixed_revised_id uuid;
  v_confirmation_id uuid;
  v_contact_confirmation_id uuid;
  v_contact_snapshot_sha256 text;
  v_contact_id uuid;
  v_unconfirmed_contact_id uuid;
  v_presence_id uuid;
  v_connection_id uuid;
  v_asset_id uuid;
  v_rights_id uuid;
  v_item_id uuid;
  v_second_item_id uuid;
  v_variant_id uuid;
  v_second_variant_id uuid;
  v_approval_id uuid;
  v_publish_approval_id uuid;
  v_work_id uuid;
  v_retry_work_id uuid;
  v_recovery_work_id uuid;
  v_recovery_id uuid;
  v_event_id uuid;
  v_report_id uuid;
  v_alert_id uuid;
  v_snapshot jsonb;
  v_no_go record;
  v_claim text;
  v_local_positive timestamp without time zone :=
    ((now() at time zone 'America/Chicago')::date + 2) + time '12:00';
  v_local_expired timestamp without time zone :=
    ((now() at time zone 'America/Chicago')::date + 4) + time '12:00';
  v_storage_path text :=
    'restaurants/70000000-0000-0000-0000-000000000001/uploads/2026/07/72000000-0000-0000-0000-000000000001.jpg';
begin
  insert into public.veroxa_restaurants (id, name, city, state, status)
  values (v_restaurant_id, 'Momo Rehearsal Scope', 'San Antonio', 'TX', 'active');
  insert into veroxa_private.operational_restaurant_scope
    (scope_key, restaurant_id, enabled)
  values ('momo_house_san_antonio', v_restaurant_id, true);
  insert into veroxa_private.auth_identity_allowlist
    (email, role, display_name, restaurant_id, enabled)
  values
    ('momo-rehearsal-team@veroxa.invalid', 'team', 'Rehearsal Team', v_restaurant_id, true),
    ('momo-rehearsal-client@veroxa.invalid', 'client', 'Rehearsal Owner', v_restaurant_id, true),
    ('momo-rehearsal-authorizer@veroxa.invalid', 'client', 'Provider Authorizer', v_restaurant_id, true);
  insert into auth.users (
    id, instance_id, aud, role, email, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) values
    (v_team_user_id, '00000000-0000-0000-0000-000000000000',
      'authenticated', 'authenticated', 'momo-rehearsal-team@veroxa.invalid', now(),
      '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now()),
    (v_client_user_id, '00000000-0000-0000-0000-000000000000',
      'authenticated', 'authenticated', 'momo-rehearsal-client@veroxa.invalid', now(),
      '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now()),
    (v_authorizer_user_id, '00000000-0000-0000-0000-000000000000',
      'authenticated', 'authenticated', 'momo-rehearsal-authorizer@veroxa.invalid', now(),
      '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now());

  -- This rollback-only rehearsal exercises owner-authorized workflows through
  -- the same audited authority path used in production. The .invalid accounts
  -- and explicit fixture evidence keep synthetic verification isolated.
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_team_user_id::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  perform public.veroxa_assign_momo_real_owner_authority_v1(
    v_restaurant_id,
    'momo-rehearsal-client@veroxa.invalid',
    jsonb_build_object(
      'method', 'owner_meeting',
      'verifiedAt', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'details', 'Rollback-only transactional real-owner workflow fixture.'
    )
  );
  perform public.veroxa_assign_momo_real_owner_authority_v1(
    v_restaurant_id,
    'momo-rehearsal-authorizer@veroxa.invalid',
    jsonb_build_object(
      'method', 'verified_manager_invite',
      'verifiedAt', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'details', 'Rollback-only transactional provider-authority fixture.'
    )
  );
  execute 'reset role';

  insert into public.veroxa_presence_profiles (restaurant_id, provider)
  values (v_restaurant_id, 'facebook') returning id into v_presence_id;
  insert into public.veroxa_provider_connections (
    restaurant_id, provider, external_account_id, display_label, status,
    capabilities, owner_authorized_by, owner_authorized_at, last_verified_at
  ) values (
    v_restaurant_id, 'meta', 'prepared-test-account', 'Prepared Meta fixture',
    'connected', '["facebook_publish","untrusted_capability"]'::jsonb,
    v_authorizer_user_id, now(), now()
  ) returning id into v_connection_id;
  insert into storage.objects (bucket_id, name, owner_id, metadata)
  values ('restaurant-media', v_storage_path, v_client_user_id::text,
    '{"mimetype":"image/jpeg","size":10240}'::jsonb);

  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_team_user_id::text, 'role', 'authenticated')::text, true);
  insert into public.veroxa_readiness_dimensions
    (restaurant_id, dimension_key, label)
  values
    (v_restaurant_id, 'production_foundation', 'Production foundation'),
    (v_restaurant_id, 'ai_and_automation', 'AI and safe automation');
  execute 'set local role authenticated';

  begin
    perform public.veroxa_create_truth_revisions_v1(v_restaurant_id,
      jsonb_build_array(jsonb_build_object(
        'field_key','claims.halal','section','claims',
        'value_json','["no","halal"]'::jsonb)));
    raise exception 'Mixed halal enum bypassed canonical truth writer';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.veroxa_create_truth_revisions_v1(v_restaurant_id,
      jsonb_build_array(jsonb_build_object(
        'field_key','identity.display_name','section','identity',
        'value_json','{"text":"Momo","extra":true}'::jsonb)));
    raise exception 'Extra truth object keys bypassed canonical writer';
  exception when invalid_parameter_value then null;
  end;

  v_truth_ids := public.veroxa_create_truth_revisions_v1(v_restaurant_id,
    jsonb_build_array(
      jsonb_build_object('field_key','identity.display_name','section','identity',
        'value_json','{"text":"Momo Rehearsal Scope"}'::jsonb),
      jsonb_build_object('field_key','claims.halal','section','claims',
        'value_json','["false"]'::jsonb),
      jsonb_build_object('field_key','claims.dietary','section','claims',
        'value_json','["gluten-free noodles"]'::jsonb),
      jsonb_build_object('field_key','services.delivery','section','services',
        'value_json','["delivery"]'::jsonb),
      jsonb_build_object('field_key','menu.primary','section','menu',
        'value_json','{"text":"Gluten-free noodles, steamed chicken momo, chicken $12"}'::jsonb),
      jsonb_build_object('field_key','hours.regular','section','hours',
        'value_json','{"text":"Open until 11 PM; Friday 9 AM to 5 PM"}'::jsonb),
      jsonb_build_object('field_key','phone.primary','section','phone',
        'value_json','{"text":"210-555-0100"}'::jsonb),
      jsonb_build_object('field_key','address.primary','section','address',
        'value_json','{"text":"123 Main Street San Antonio TX"}'::jsonb),
      jsonb_build_object('field_key','identity.legal_name','section','identity',
        'value_json','{"text":"Momo Rehearsal Scope LLC"}'::jsonb),
      jsonb_build_object('field_key','identity.cuisine','section','identity',
        'value_json','{"text":"Nepalese"}'::jsonb),
      jsonb_build_object('field_key','hours.special','section','hours',
        'value_json','{"text":"No special hours"}'::jsonb),
      jsonb_build_object('field_key','services.active','section','services',
        'value_json','["dine-in"]'::jsonb),
      jsonb_build_object('field_key','services.catering','section','services',
        'value_json','["not offered"]'::jsonb),
      jsonb_build_object('field_key','brand.voice','section','brand',
        'value_json','{"text":"Warm and specific"}'::jsonb),
      jsonb_build_object('field_key','brand.positioning','section','brand',
        'value_json','{"text":"Neighborhood restaurant"}'::jsonb),
      jsonb_build_object('field_key','goals.primary','section','goals',
        'value_json','["share current food"]'::jsonb),
      jsonb_build_object('field_key','goals.audience','section','goals',
        'value_json','["local diners"]'::jsonb),
      jsonb_build_object('field_key','goals.customer_action','section','goals',
        'value_json','["visit the restaurant"]'::jsonb)
    ));
  select id into v_identity_id from public.veroxa_restaurant_truth_fields
  where restaurant_id = v_restaurant_id and field_key = 'identity.display_name' and is_current;

  -- Team may prefill during onboarding, before the complete current truth
  -- profile has passed to the real owner.
  v_contact_id := public.veroxa_save_momo_contact_prefill_v1(
    v_restaurant_id, null, 'owner', 'Owner Rehearsal',
    'owner-rehearsal@veroxa.invalid', null, true);

  begin
    insert into public.veroxa_restaurant_truth_fields
      (restaurant_id, field_key, section, value_json, status, source)
    values (v_restaurant_id, 'brand.voice', 'brand', '{"text":"Bypass"}',
      'team_prefilled', 'team');
    raise exception 'Direct truth insert bypassed atomic RPC';
  exception when insufficient_privilege then null;
  end;

  execute 'reset role';
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_client_user_id::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  select contact ->> 'subjectSnapshotSha256'
    into v_contact_snapshot_sha256
  from jsonb_array_elements(
    public.veroxa_momo_client_snapshot_v1(v_restaurant_id)
      #> '{profile,contacts}'
  ) contact
  where contact ->> 'id' = v_contact_id::text;
  select result.confirmation_id
    into v_contact_confirmation_id
  from public.veroxa_owner_apply_contact_confirmation_v1(
    v_restaurant_id,
    v_contact_id,
    v_contact_snapshot_sha256,
    'confirm',
    null,
    'Owner atomically confirms the exact contact prefill.',
    '70000000-0000-4000-8000-000000000070'::uuid
  ) result;
  if v_contact_confirmation_id is null
     or not exists (
       select 1
       from public.veroxa_restaurant_contacts contact
       where contact.id = v_contact_id
         and contact.status = 'owner_confirmed'
         and contact.owner_confirmed_by = v_client_user_id
     ) then
    raise exception 'Real owner did not atomically confirm the primary contact';
  end if;

  begin
    insert into public.veroxa_confirmations (
      restaurant_id, subject_type, subject_id, confirmation_kind,
      decision, submitted_by
    ) values (
      v_restaurant_id, 'truth_field', v_identity_id, 'business_truth',
      'confirm', v_client_user_id
    );
    raise exception 'Direct confirmation insert bypassed snapshot RPC';
  exception when insufficient_privilege then null;
  end;

  -- A partially confirmed profile remains onboarding work. Confirm one field,
  -- then prove Team can revise another still-pending field without the entry
  -- guard mistaking an intermediate writer state for profile completion.
  -- The single-field function is intentionally revoked from authenticated;
  -- postgres constructs only this rollback-only legacy mixed-state fixture
  -- while the real-owner claim remains bound to the call.
  execute 'reset role';
  select snapshot.subject_snapshot_sha256
    into v_identity_snapshot_sha256
  from public.veroxa_owner_truth_subject_snapshots_v1(
    v_restaurant_id
  ) snapshot
  where snapshot.truth_field_id = v_identity_id;
  select application.applied_truth_id into v_identity_id
  from public.veroxa_owner_apply_truth_confirmation_v1(
    v_restaurant_id,
    v_identity_id,
    v_identity_snapshot_sha256,
    'confirm',
    null,
    'Mixed-state Team revision guard fixture.'
  ) application;
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_team_user_id::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select field.id into v_mixed_pending_id
  from public.veroxa_restaurant_truth_fields field
  where field.restaurant_id = v_restaurant_id
    and field.field_key = 'claims.halal'
    and field.is_current
    and field.status = 'team_prefilled';
  v_mixed_revised_id := (public.veroxa_create_truth_revisions_v1(
    v_restaurant_id,
    jsonb_build_array(jsonb_build_object(
      'field_key', 'claims.halal',
      'section', 'claims',
      'value_json', '["false"]'::jsonb,
      'source', 'team',
      'existing_id', v_mixed_pending_id
    ))
  ))[1];
  if v_mixed_revised_id is null
     or not exists (
       select 1
       from public.veroxa_restaurant_truth_fields field
       where field.id = v_mixed_revised_id
         and field.is_current
         and field.status = 'team_prefilled'
     ) then
    raise exception 'Team could not revise a pending mixed-state field';
  end if;
  v_unconfirmed_contact_id := public.veroxa_save_momo_contact_prefill_v1(
    v_restaurant_id,
    null,
    'secondary',
    'Unconfirmed transition fixture',
    'unconfirmed-transition@veroxa.invalid',
    null,
    false
  );
  execute 'reset role';
  select array_agg(field.id order by field.id) into v_truth_ids
  from public.veroxa_restaurant_truth_fields field
  where field.restaurant_id = v_restaurant_id
    and field.is_current;
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_client_user_id::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select jsonb_agg(
    jsonb_build_object(
      'truthFieldId', snapshot.truth_field_id,
      'expectedSubjectSnapshotSha256',
        snapshot.subject_snapshot_sha256,
      'decision', 'confirm',
      'proposedValue', null,
      'notes',
        'Owner confirms the complete canonical rehearsal truth profile.'
    ) order by snapshot.truth_field_id
  ) into v_owner_truth_items
  from public.veroxa_owner_truth_subject_snapshots_v1(
    v_restaurant_id
  ) snapshot;
  perform * from public.veroxa_owner_confirm_all_truth_v2(
    v_restaurant_id, v_owner_truth_items
  );
  execute 'reset role';
  if not exists (
    select 1
    from veroxa_private.momo_client_owned_profile_locks_v1 profile_lock
    where profile_lock.restaurant_id = v_restaurant_id
      and profile_lock.completion_kind = 'owner_complete_truth_batch'
      and profile_lock.completion_batch_id is not null
  ) then
    raise exception 'Complete owner truth batch did not persist the Team profile lock';
  end if;
  if not exists (
    select 1
    from public.veroxa_restaurant_contacts contact
    where contact.id = v_unconfirmed_contact_id
      and contact.restaurant_id = v_restaurant_id
      and contact.status = 'superseded'
      and not contact.is_primary
      and contact.owner_confirmed_by is null
      and contact.owner_confirmed_at is null
  ) then
    raise exception 'Client ownership transition retained an unconfirmed Team contact';
  end if;
  select array_agg(
    application.applied_truth_id
    order by array_position(v_truth_ids, application.submitted_truth_id)
  ) into v_applied_truth_ids
  from veroxa_private.momo_truth_confirmation_applications application
  where application.restaurant_id = v_restaurant_id
    and application.submitted_truth_id = any(v_truth_ids)
    and application.applied_by = v_client_user_id;
  if coalesce(cardinality(v_applied_truth_ids), 0)
     <> cardinality(v_truth_ids) then
    raise exception 'Complete owner truth batch lost application lineage';
  end if;
  v_truth_ids := v_applied_truth_ids;
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_team_user_id::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  begin
    perform public.veroxa_create_truth_revisions_v1(
      v_restaurant_id,
      jsonb_build_array(jsonb_build_object(
        'field_key', 'brand.voice',
        'section', 'brand',
        'value_json', '{"text":"Team bypass"}'::jsonb,
        'source', 'team'
      ))
    );
    raise exception 'Team added restaurant truth after Client ownership';
  exception when insufficient_privilege then
    if sqlerrm <> 'momo_restaurant_profile_is_client_owned' then
      raise;
    end if;
  end;
  begin
    perform public.veroxa_save_momo_contact_prefill_v1(
      v_restaurant_id, null, 'manager', 'Team bypass',
      'team-bypass@veroxa.invalid', null, false
    );
    raise exception 'Team added a restaurant contact after Client ownership';
  exception when insufficient_privilege then
    if sqlerrm <> 'momo_restaurant_profile_is_client_owned' then
      raise;
    end if;
  end;
  begin
    update public.veroxa_restaurant_contacts contact
    set name = 'Direct Team update bypass'
    where contact.id = v_contact_id
      and contact.restaurant_id = v_restaurant_id;
    raise exception 'Team directly updated a Client-owned contact';
  exception when insufficient_privilege then
    if sqlerrm not in (
      'momo_restaurant_profile_is_client_owned',
      'permission denied for table veroxa_restaurant_contacts'
    ) then
      raise;
    end if;
  end;
  begin
    insert into public.veroxa_restaurant_contacts (
      restaurant_id,
      contact_kind,
      name,
      email,
      is_primary,
      status,
      created_by
    ) values (
      v_restaurant_id,
      'secondary',
      'Direct Team insert bypass',
      'direct-team-insert@veroxa.invalid',
      false,
      'team_prefilled',
      v_team_user_id
    );
    raise exception 'Team directly inserted a Client-owned contact';
  exception when insufficient_privilege then
    if sqlerrm not in (
      'momo_restaurant_profile_is_client_owned',
      'permission denied for table veroxa_restaurant_contacts'
    ) then
      raise;
    end if;
  end;

  if exists (
    select 1
    from public.veroxa_restaurant_truth_fields field
    where field.restaurant_id = v_restaurant_id
      and field.field_key = 'brand.voice'
      and field.is_current
  ) or exists (
    select 1
    from public.veroxa_restaurant_contacts contact
    where contact.restaurant_id = v_restaurant_id
      and contact.email = 'team-bypass@veroxa.invalid'
  ) or exists (
    select 1
    from public.veroxa_restaurant_contacts contact
    where contact.restaurant_id = v_restaurant_id
      and contact.email = 'direct-team-insert@veroxa.invalid'
  ) or exists (
    select 1
    from public.veroxa_restaurant_contacts contact
    where contact.id = v_contact_id
      and contact.name = 'Direct Team update bypass'
  ) then
    raise exception 'Post-onboarding Team profile write changed state';
  end if;

  -- Semantic positive cases allow framing while retaining value containment.
  perform public.veroxa_create_manual_content_draft_v1(
    v_restaurant_id, null, null, 'Service story', 'We offer delivery.', null,
    false, v_truth_ids, 'Local Discovery');
  perform public.veroxa_create_manual_content_draft_v1(
    v_restaurant_id, null, null, 'Dish story', 'We serve steamed chicken momo.', null,
    false, v_truth_ids, 'First-Time Education');
  perform public.veroxa_create_manual_content_draft_v1(
    v_restaurant_id, null, null, 'Hours story', 'We are open until 11 PM.', null,
    false, v_truth_ids, 'Local Discovery');
  perform public.veroxa_create_manual_content_draft_v1(
    v_restaurant_id, null, null, 'Schedule story',
    'Business hours Friday 9 AM to 5 PM.', null,
    false, v_truth_ids, 'Local Discovery');
  perform public.veroxa_create_manual_content_draft_v1(
    v_restaurant_id, null, null, 'Dietary story', 'Gluten-free noodles.', null,
    false, v_truth_ids, 'First-Time Education');
  perform public.veroxa_create_manual_content_draft_v1(
    v_restaurant_id, null, null, 'Visit details',
    'Visit us at 123 Main Street San Antonio TX.', null,
    false, v_truth_ids, 'Local Discovery');
  perform public.veroxa_create_manual_content_draft_v1(
    v_restaurant_id, null, null, 'Identity story',
    'Official name is Momo Rehearsal Scope.', null,
    false, v_truth_ids, 'Local Discovery');

  foreach v_claim in array array[
    'We offer delivery and catering.','We serve beef momo.',
    'We are open until 10 PM.','Call 210-555-9999.',
    'Find us at 999 Fake St.','Open 24/7.','Takeout is available.',
    'BOGO today.','Complimentary delivery today.','Free delivery today.',
    'Free noodles.',
    'Lobster $12.','Noodles $12.','Open Friday 5 AM to 9 PM.',
    'Call 911 or 210-555-0100.','50 vegan options.','50 halal dishes.',
    'Delivery in 30 minutes.','Nationwide delivery.',
    'Our address is Suite 999 123 Main Street San Antonio TX.',
    'Official name is Fake Momo Rehearsal Scope.',
    'Ranked first.','We are halal.','100% certified halal.','100% vegan.'
  ] loop
    begin
      perform public.veroxa_create_manual_content_draft_v1(
        v_restaurant_id, null, null, 'Blocked claim', v_claim, null,
        false, v_truth_ids, 'Local Discovery');
      raise exception 'Unsupported sensitive claim was accepted: %', v_claim;
    exception when check_violation then null;
    end;
  end loop;

  execute 'reset role';
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_client_user_id::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.veroxa_submit_momo_confirmation_v1(
      v_restaurant_id, 'contact', v_contact_id, 'contact', 'confirm', null,
      'Legacy Team-reviewed contact submission must be unavailable.');
    raise exception 'Legacy contact review submission remained available';
  exception when insufficient_privilege then
    if sqlerrm <> 'contact_decision_requires_atomic_real_owner_client' then
      raise;
    end if;
  end;
  begin
    perform public.veroxa_submit_momo_confirmation_v1(
      v_restaurant_id,
      'onboarding_step',
      '70000000-0000-0000-0000-000000000099'::uuid,
      'onboarding',
      'needs_help',
      null,
      'This retired checklist subject must be rejected.'
    );
    raise exception 'Retired onboarding confirmation was accepted';
  exception
    when check_violation or foreign_key_violation then null;
  end;

  execute 'reset role';
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_team_user_id::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    perform * from public.veroxa_apply_confirmation_v1(
      v_contact_confirmation_id,
      'approved',
      null,
      'Team must not apply a restaurant contact.'
    );
    raise exception 'Team applied an owner contact decision';
  exception when insufficient_privilege then
    if sqlerrm <> 'contact_decision_requires_atomic_real_owner_client' then
      raise;
    end if;
  end;
  begin
    perform public.veroxa_save_momo_contact_prefill_v1(
      v_restaurant_id, v_contact_id, 'owner', 'Changed by Team',
      'changed@veroxa.invalid', null, true);
    raise exception 'Team overwrote owner-confirmed contact';
  exception when insufficient_privilege then
    if sqlerrm <> 'momo_restaurant_profile_is_client_owned' then
      raise;
    end if;
  end;

  execute 'reset role';
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_client_user_id::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.veroxa_submit_momo_confirmation_v1(
      v_restaurant_id, 'presence_profile', v_presence_id, 'presence',
      'correct',
      '{"publicUrl":"https://Example.COM:443/#fragment","accessAuthorized":true}'::jsonb,
      'Owner confirms canonical Facebook presence and access.'
    );
    raise exception 'Pre-Ready presence confirmation was accepted';
  exception when object_not_in_prerequisite_state then
    if sqlerrm <>
      'momo_connected_platform_workflow_deferred_until_ready_v1' then
      raise;
    end if;
  end;

  select registered.asset_id, registered.rights_id
    into v_asset_id, v_rights_id
  from public.veroxa_register_momo_media_v2(
    v_restaurant_id, v_storage_path, 'image/jpeg', 10240,
    'momo-rehearsal.jpg', 'Owner-provided rehearsal media.',
    '["facebook"]'::jsonb,
    (now() at time zone 'America/Chicago')::date + 3
  ) registered;

  execute 'reset role';
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_team_user_id::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.veroxa_update_momo_presence_v1(
      v_restaurant_id, v_presence_id, 'https://example.com/', 'degraded',
      'owner_confirmed', 'Pre-Ready access must stay deferred.', null
    );
    raise exception 'Pre-Ready degraded presence update was accepted';
  exception when object_not_in_prerequisite_state then
    if sqlerrm <>
      'momo_connected_platform_workflow_deferred_until_ready_v1' then
      raise;
    end if;
  end;
  begin
    perform public.veroxa_update_momo_presence_v1(
      v_restaurant_id, v_presence_id, 'https://example.com/', 'connected',
      'owner_confirmed', 'Pre-Ready access must stay deferred.', null
    );
    raise exception 'Pre-Ready connected presence update was accepted';
  exception when object_not_in_prerequisite_state then
    if sqlerrm <>
      'momo_connected_platform_workflow_deferred_until_ready_v1' then
      raise;
    end if;
  end;

  perform * from veroxa_private.veroxa_review_momo_media_pre_upload_ready_v1(
    v_asset_id, 'approved', 90::smallint, 'Clear permissioned rehearsal media.', true);
  perform * from veroxa_private.veroxa_add_momo_media_tag_pre_upload_ready_v1(
    v_restaurant_id, v_asset_id, 'Momo rehearsal');
  begin
    insert into public.veroxa_media_tags (restaurant_id, slug, label, source)
    values (v_restaurant_id, 'direct-bypass', 'Direct bypass', 'team');
    raise exception 'Direct media tag insert bypassed provenance RPC';
  exception when insufficient_privilege then null;
  end;

  -- First prepared item: owner rejection cancels its prepared calendar while
  -- the v36 posting-off boundary keeps the publication queue empty.
  v_item_id := public.veroxa_create_manual_content_draft_v1(
    v_restaurant_id, null, v_asset_id, 'Manual Momo story',
    'A warm behind-the-scenes story.', 'A warm Momo story.', false,
    v_truth_ids, 'Behind the Scenes');
  insert into public.veroxa_approvals
    (restaurant_id, subject_type, subject_id, approval_kind, requested_by)
  values (v_restaurant_id, 'content_item', v_item_id, 'team_review', v_team_user_id)
  returning id into v_approval_id;
  perform * from public.veroxa_apply_approval_v1(
    v_approval_id, 'approved', 'Manual item reviewed.');
  v_variant_id := public.veroxa_create_manual_variant_v1(
    v_restaurant_id, v_item_id, 'facebook', 'A warm Momo story.');
  insert into public.veroxa_approvals
    (restaurant_id, subject_type, subject_id, approval_kind, requested_by)
  values (v_restaurant_id, 'content_variant', v_variant_id, 'team_review', v_team_user_id)
  returning id into v_approval_id;
  perform * from public.veroxa_apply_approval_v1(
    v_approval_id, 'approved', 'Manual variant reviewed.');
  begin
    perform * from public.veroxa_schedule_momo_variant_v1(
      v_restaurant_id, v_variant_id, v_local_expired, 'America/Chicago');
    raise exception 'Schedule survived media expiry at execution time';
  exception when check_violation then null;
  end;
  perform * from public.veroxa_schedule_momo_variant_v1(
    v_restaurant_id, v_variant_id, v_local_positive, 'America/Chicago');
  insert into public.veroxa_approvals
    (restaurant_id, subject_type, subject_id, approval_kind, requested_by)
  values (v_restaurant_id, 'publish', v_variant_id, 'publishing', v_team_user_id)
  returning id into v_publish_approval_id;
  perform * from public.veroxa_apply_approval_v1(
    v_publish_approval_id, 'approved', 'Prepared publication reviewed.');
  begin
    perform public.veroxa_queue_momo_publication_v1(
      v_restaurant_id, v_connection_id, v_variant_id, v_publish_approval_id);
    raise exception 'Posting-off publication RPC became executable';
  exception when insufficient_privilege then null;
  end;
  if exists (select 1 from public.veroxa_publish_queue) then
    raise exception 'Posting-off rehearsal created a publication queue row';
  end if;

  execute 'reset role';
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_client_user_id::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  v_confirmation_id := public.veroxa_submit_momo_confirmation_v1(
    v_restaurant_id, 'content_item', v_item_id, 'content_direction', 'reject', null,
    'Owner rejects this prepared content direction.');

  execute 'reset role';
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_team_user_id::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.veroxa_queue_momo_publication_v1(
      v_restaurant_id, v_connection_id, v_variant_id, v_publish_approval_id);
    raise exception 'Posting-off publication RPC became executable after rejection';
  exception when insufficient_privilege then null;
  end;
  perform * from public.veroxa_apply_confirmation_v1(
    v_confirmation_id, 'approved', null, 'Owner content rejection applied.');
  if exists (select 1 from public.veroxa_publish_queue)
     or not exists (select 1 from public.veroxa_content_calendar
      where variant_id = v_variant_id and status = 'cancelled') then
    raise exception 'Owner content rejection did not preserve an empty queue and cancel the prepared calendar';
  end if;

  -- Second prepared item: pending presence withdrawal freezes, approval revokes.
  v_second_item_id := public.veroxa_create_manual_content_draft_v1(
    v_restaurant_id, null, v_asset_id, 'Second manual story',
    'A second internal story.', 'A second Momo story.', false,
    v_truth_ids, 'Momo Cravings');
  insert into public.veroxa_approvals
    (restaurant_id, subject_type, subject_id, approval_kind, requested_by)
  values (v_restaurant_id, 'content_item', v_second_item_id, 'team_review', v_team_user_id)
  returning id into v_approval_id;
  perform * from public.veroxa_apply_approval_v1(v_approval_id, 'approved', 'Second item reviewed.');
  v_second_variant_id := public.veroxa_create_manual_variant_v1(
    v_restaurant_id, v_second_item_id, 'facebook', 'A second Momo story.');
  insert into public.veroxa_approvals
    (restaurant_id, subject_type, subject_id, approval_kind, requested_by)
  values (v_restaurant_id, 'content_variant', v_second_variant_id, 'team_review', v_team_user_id)
  returning id into v_approval_id;
  perform * from public.veroxa_apply_approval_v1(v_approval_id, 'approved', 'Second variant reviewed.');
  perform * from public.veroxa_schedule_momo_variant_v1(
    v_restaurant_id, v_second_variant_id, v_local_positive + interval '1 hour', 'America/Chicago');
  insert into public.veroxa_approvals
    (restaurant_id, subject_type, subject_id, approval_kind, requested_by)
  values (v_restaurant_id, 'publish', v_second_variant_id, 'publishing', v_team_user_id)
  returning id into v_publish_approval_id;
  perform * from public.veroxa_apply_approval_v1(v_publish_approval_id, 'approved', 'Second publish reviewed.');
  begin
    perform public.veroxa_queue_momo_publication_v1(
      v_restaurant_id, v_connection_id, v_second_variant_id, v_publish_approval_id);
    raise exception 'Posting-off publication RPC became executable for second item';
  exception when insufficient_privilege then null;
  end;

  execute 'reset role';
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_client_user_id::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  v_snapshot := public.veroxa_momo_client_snapshot_v1(v_restaurant_id);
  if not (v_snapshot -> 'connections' -> 0 -> 'eligibleCapabilities'
      @> '["facebook_publish"]'::jsonb)
     or v_snapshot -> 'connections' -> 0 -> 'eligibleCapabilities'
      @> '["untrusted_capability"]'::jsonb then
    raise exception 'Client snapshot eligible capability allowlist is incorrect';
  end if;
  execute 'reset role';
  update public.veroxa_provider_connections
  set status = 'degraded' where id = v_connection_id;
  execute 'set local role authenticated';
  v_snapshot := public.veroxa_momo_client_snapshot_v1(v_restaurant_id);
  if v_snapshot -> 'connections' -> 0 -> 'eligibleCapabilities' <> '[]'::jsonb then
    raise exception 'Degraded connection exposed eligible capabilities';
  end if;
  execute 'reset role';
  update public.veroxa_provider_connections
  set status = 'connected', last_verified_at = owner_authorized_at - interval '1 second'
  where id = v_connection_id;
  execute 'set local role authenticated';
  v_snapshot := public.veroxa_momo_client_snapshot_v1(v_restaurant_id);
  if v_snapshot -> 'connections' -> 0 -> 'eligibleCapabilities' <> '[]'::jsonb then
    raise exception 'Stale provider verification exposed eligible capabilities';
  end if;
  execute 'reset role';
  update public.veroxa_provider_connections
  set last_verified_at = clock_timestamp() where id = v_connection_id;
  update public.veroxa_user_profiles
  set status = 'disabled' where user_id = v_authorizer_user_id;
  execute 'set local role authenticated';
  v_snapshot := public.veroxa_momo_client_snapshot_v1(v_restaurant_id);
  if v_snapshot -> 'connections' -> 0 -> 'eligibleCapabilities' <> '[]'::jsonb then
    raise exception 'Inactive authorizer profile exposed eligible capabilities';
  end if;
  execute 'reset role';
  update public.veroxa_user_profiles
  set status = 'active' where user_id = v_authorizer_user_id;
  update public.veroxa_restaurant_members
  set status = 'disabled'
  where restaurant_id = v_restaurant_id and user_id = v_authorizer_user_id;
  execute 'set local role authenticated';
  v_snapshot := public.veroxa_momo_client_snapshot_v1(v_restaurant_id);
  if v_snapshot -> 'connections' -> 0 -> 'eligibleCapabilities' <> '[]'::jsonb then
    raise exception 'Inactive authorizer membership exposed eligible capabilities';
  end if;
  execute 'reset role';
  update public.veroxa_restaurant_members
  set status = 'active'
  where restaurant_id = v_restaurant_id and user_id = v_authorizer_user_id;
  execute 'set local role authenticated';
  v_confirmation_id := public.veroxa_submit_momo_confirmation_v1(
    v_restaurant_id, 'presence_profile', v_presence_id, 'presence', 'reject', null,
    'Owner withdraws Facebook presence authority.');

  execute 'reset role';
  if veroxa_private.provider_presence_authority_current_v1(
      v_restaurant_id, 'meta', 'facebook_publish') then
    raise exception 'Pending owner presence withdrawal did not freeze provider authority';
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_team_user_id::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    perform * from public.veroxa_provider_preflight_v1(
      v_restaurant_id, 'meta', 'facebook_publish'
    );
    raise exception 'Pre-Ready provider preflight was accepted';
  exception when object_not_in_prerequisite_state then
    if sqlerrm <>
      'momo_connected_platform_workflow_deferred_until_ready_v1' then
      raise;
    end if;
  end;
  begin
    perform public.veroxa_queue_momo_publication_v1(
      v_restaurant_id, v_connection_id, v_second_variant_id, v_publish_approval_id);
    raise exception 'Posting-off publication RPC became executable during withdrawal';
  exception when insufficient_privilege then null;
  end;
  perform * from public.veroxa_apply_confirmation_v1(
    v_confirmation_id, 'approved', null, 'Presence withdrawal applied.');
  if not exists (select 1 from public.veroxa_provider_connections
      where id = v_connection_id and status = 'revoked')
     or exists (select 1 from public.veroxa_publish_queue)
     or not exists (select 1 from public.veroxa_activity_events
      where subject_id = v_presence_id and event_type = 'presence_authorization_withdrawn') then
    raise exception 'Approved presence withdrawal did not revoke with posting still empty';
  end if;

  execute 'reset role';
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_client_user_id::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  v_snapshot := public.veroxa_momo_client_snapshot_v1(v_restaurant_id);
  if v_snapshot -> 'connections' -> 0 -> 'eligibleCapabilities' <> '[]'::jsonb then
    raise exception 'Revoked connection exposed eligible capabilities';
  end if;
  perform public.veroxa_revoke_momo_media_rights_v1(
    v_restaurant_id, v_rights_id, 'Owner withdraws all public media usage rights.');
  begin
    perform public.veroxa_submit_momo_confirmation_v1(
      v_restaurant_id, 'media_rights', v_rights_id, 'usage_rights', 'confirm', null,
      'Attempt to revive terminal rights.');
    raise exception 'Revoked media rights were revived';
  exception when check_violation then null;
  end;

  execute 'reset role';
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_team_user_id::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  -- Attempt ledger: initial execution is attempt 1; bounded retry is attempt 2.
  insert into public.veroxa_work_items
    (restaurant_id, work_type, title, status, max_attempts, created_by)
  values (v_restaurant_id, 'content', 'Bounded retry rehearsal', 'queued', 2, v_team_user_id)
  returning id into v_retry_work_id;
  perform * from public.veroxa_transition_work_item_v1(
    v_retry_work_id, 'in_progress', null, 'team', false, '{}'::jsonb);
  perform * from public.veroxa_transition_work_item_v1(
    v_retry_work_id, 'failed', 'First attempt failed safely.', 'team', false, '{}'::jsonb);
  perform * from public.veroxa_retry_work_item_v1(v_retry_work_id);
  begin
    perform * from public.veroxa_transition_work_item_v1(
      v_retry_work_id, 'in_progress', null, 'team', false, '{}'::jsonb);
    raise exception 'Retry backoff was bypassed';
  exception when object_not_in_prerequisite_state then null;
  end;
  execute 'reset role';
  update public.veroxa_work_items
  set next_attempt_at = now() - interval '1 second' where id = v_retry_work_id;
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_team_user_id::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  perform * from public.veroxa_transition_work_item_v1(
    v_retry_work_id, 'in_progress', null, 'team', false, '{}'::jsonb);
  perform * from public.veroxa_transition_work_item_v1(
    v_retry_work_id, 'failed', 'Second attempt failed safely.', 'team', false, '{}'::jsonb);
  begin
    perform * from public.veroxa_retry_work_item_v1(v_retry_work_id);
    raise exception 'Retry exceeded max-attempt boundary';
  exception when check_violation then null;
  end;
  if (select count(*) from public.veroxa_job_attempts
      where work_item_id = v_retry_work_id) <> 2 then
    raise exception 'Attempt ledger did not preserve initial plus retry history';
  end if;

  insert into public.veroxa_work_items
    (restaurant_id, work_type, title, status, max_attempts, created_by)
  values (v_restaurant_id, 'content', 'Recovery lock rehearsal', 'queued', 3, v_team_user_id)
  returning id into v_recovery_work_id;
  perform * from public.veroxa_transition_work_item_v1(
    v_recovery_work_id, 'blocked', 'Manual blocker recorded.', 'team', false, '{}'::jsonb);
  v_recovery_id := public.veroxa_start_recovery_run_v1(
    v_recovery_work_id, 'manual-recovery', 1);
  begin
    perform * from public.veroxa_retry_work_item_v1(v_recovery_work_id);
    raise exception 'Active recovery did not lock retry';
  exception when object_not_in_prerequisite_state then null;
  end;
  perform * from public.veroxa_complete_recovery_run_v1(
    v_recovery_id, true, 'Manual evidence confirms recovery completion.', 'both');

  -- External work cannot create client-visible or report-eligible success.
  insert into public.veroxa_work_items
    (restaurant_id, work_type, title, status, created_by)
  values (v_restaurant_id, 'publishing', 'External work stays internal', 'queued', v_team_user_id)
  returning id into v_work_id;
  perform * from public.veroxa_transition_work_item_v1(
    v_work_id, 'in_progress', null, 'team', false, '{}'::jsonb);
  begin
    perform * from public.veroxa_transition_work_item_v1(
      v_work_id, 'completed', 'Unsupported external success.', 'both', true, '{}'::jsonb);
    raise exception 'External work fabricated client-visible evidence';
  exception when check_violation then null;
  end;
  perform * from public.veroxa_transition_work_item_v1(
    v_work_id, 'completed', null, 'team', false, '{}'::jsonb);

  insert into public.veroxa_work_items
    (restaurant_id, work_type, title, status, created_by)
  values (v_restaurant_id, 'content', 'Reportable internal workflow', 'queued', v_team_user_id)
  returning id into v_work_id;
  perform * from public.veroxa_transition_work_item_v1(
    v_work_id, 'in_progress', null, 'team', false, '{}'::jsonb);
  select activity_event_id into v_event_id
  from public.veroxa_transition_work_item_v1(
    v_work_id, 'completed', 'Reviewed manual workflow evidence.', 'both', true,
    '{"reviewed":true}'::jsonb);

  begin
    perform public.veroxa_create_momo_report_draft_v1(
      v_restaurant_id, 'weekly',
      (now() at time zone 'America/Chicago')::date,
      (now() at time zone 'America/Chicago')::date,
      '{"narrative":"Momo is halal, open 24/7, with free delivery."}'::jsonb,
      array[v_event_id]);
    raise exception 'Unsafe report narrative was accepted';
  exception when check_violation then null;
  end;
  v_report_id := public.veroxa_create_momo_report_draft_v1(
    v_restaurant_id, 'weekly',
    (now() at time zone 'America/Chicago')::date,
    (now() at time zone 'America/Chicago')::date,
    '{"narrative":"Manual operating update: Team completed reviewed internal workflow steps for this period. No external outcome is claimed."}'::jsonb,
    array[v_event_id]);
  insert into public.veroxa_approvals
    (restaurant_id, subject_type, subject_id, approval_kind, requested_by)
  values (v_restaurant_id, 'report', v_report_id, 'report_release', v_team_user_id)
  returning id into v_approval_id;
  perform * from public.veroxa_apply_approval_v1(
    v_approval_id, 'changes_requested', 'Use the rehearsal narrative.');
  perform public.veroxa_revise_momo_report_draft_v1(
    v_report_id,
    '{"narrative":"Rehearsal update: Team recorded internal testing activity for this period. No external outcome is claimed."}'::jsonb,
    array[v_event_id]);
  insert into public.veroxa_approvals
    (restaurant_id, subject_type, subject_id, approval_kind, requested_by)
  values (v_restaurant_id, 'report', v_report_id, 'report_release', v_team_user_id)
  returning id into v_approval_id;
  perform * from public.veroxa_apply_approval_v1(
    v_approval_id, 'approved', 'Safe report release reviewed.');
  begin
    perform public.veroxa_revise_momo_report_draft_v1(
      v_report_id,
      '{"narrative":"Blocker update: Team documented unresolved operating blockers for this period. No external outcome is claimed."}'::jsonb,
      array[v_event_id]);
    raise exception 'Approved report was revised in place';
  exception when check_violation then null;
  end;

  select alert_id into v_alert_id from public.veroxa_record_monitor_check_v1(
    v_restaurant_id, 'manual-fixture-health', 'critical',
    '{"note":"Manual fixture requires review."}'::jsonb, now() + interval '1 day');
  begin
    perform * from public.veroxa_transition_momo_alert_v1(
      v_alert_id, 'resolved', 'Cannot skip acknowledgement.');
    raise exception 'Alert skipped acknowledgement';
  exception when check_violation then null;
  end;
  perform * from public.veroxa_transition_momo_alert_v1(
    v_alert_id, 'acknowledged', 'Team acknowledged the manual alert.');
  perform * from public.veroxa_transition_momo_alert_v1(
    v_alert_id, 'resolved', 'Team resolved the manual alert safely.');

  select * into v_no_go from public.veroxa_run_momo_no_go_rehearsal_v1(
    v_restaurant_id, 'Required dimensions remain blocked in the zero-cost rehearsal.');
  if v_no_go.status <> 'blocked' or v_no_go.can_activate
     or not exists (select 1 from public.veroxa_activation_decisions
       where id = v_no_go.decision_id and decision = 'no_go' and mode = 'rehearsal') then
    raise exception 'No-Go rehearsal did not remain fail-closed';
  end if;
  execute 'reset role';
end $$;
$workflow$, 'Owner evidence, semantic claims, media, provider withdrawal, recovery, reporting, and No-Go work end to end');

select * from finish();
rollback;
