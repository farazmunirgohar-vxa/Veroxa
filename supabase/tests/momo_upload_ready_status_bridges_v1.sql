-- Sanitized read-only Team monitor and Client preparation-status bridge.
-- Fixtures are rollback-only and make no provider or external-platform write.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

select lives_ok($catalog$
do $$
declare
  function_name text;
  function_record record;
  output_names text[];
  expected_output_names text[];
  function_source text;
  relation_name text;
begin
  foreach relation_name in array array[
    'momo_upload_ready_workflows_v1',
    'momo_upload_ready_workflow_events_v1',
    'momo_upload_ready_provider_reviews_v1'
  ] loop
    if to_regclass('veroxa_private.' || relation_name) is null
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
      raise exception 'Raw coordinator table is not private: %',
        relation_name;
    end if;
  end loop;
  if exists (
    select 1
    from pg_catalog.pg_constraint constraint_record
    where constraint_record.conrelid = to_regclass(
      'veroxa_private.momo_upload_ready_provider_reviews_v1'
    )
      and constraint_record.conname =
        'momo_upload_ready_provider_reviews_v1_incident_id_key'
  ) or not exists (
    select 1
    from pg_catalog.pg_constraint constraint_record
    where constraint_record.conrelid = to_regclass(
      'veroxa_private.momo_upload_ready_provider_reviews_v1'
    )
      and constraint_record.conname =
        'momo_upload_ready_provider_reviews_v1_pkey'
      and constraint_record.contype = 'p'
  ) or not exists (
    select 1
    from pg_catalog.pg_constraint constraint_record
    where constraint_record.conrelid = to_regclass(
      'veroxa_private.momo_upload_ready_provider_reviews_v1'
    )
      and constraint_record.conname =
        'momo_upload_ready_provider_reviews_v1_incident_id_fkey'
      and constraint_record.contype = 'f'
      and constraint_record.confrelid = to_regclass(
        'public.veroxa_momo_exception_incidents_v2'
      )
  ) then
    raise exception
      'Provider-review many-to-one constraint posture drifted';
  end if;

  foreach function_name in array array[
    'public.veroxa_momo_team_upload_ready_monitor_v1(uuid)',
    'public.veroxa_momo_client_upload_ready_status_v1(uuid)'
  ] loop
    select procedure.prosecdef, procedure.proconfig,
           procedure.provolatile,
           exists (
             select 1
             from pg_catalog.aclexplode(coalesce(
               procedure.proacl,
               pg_catalog.acldefault('f', procedure.proowner)
             )) privilege
             where privilege.grantee = 0
               and privilege.privilege_type = 'EXECUTE'
           ) as public_execute
      into function_record
    from pg_catalog.pg_proc procedure
    where procedure.oid = to_regprocedure(function_name);
    if not found
       or not function_record.prosecdef
       or function_record.provolatile <> 's'
       or not ('search_path=""' = any(
         coalesce(function_record.proconfig, '{}'::text[])
       ))
       or function_record.public_execute
       or pg_catalog.has_function_privilege(
         'anon', function_name, 'execute'
       )
       or pg_catalog.has_function_privilege(
         'service_role', function_name, 'execute'
       )
       or not pg_catalog.has_function_privilege(
         'authenticated', function_name, 'execute'
       ) then
      raise exception 'Status bridge RPC posture mismatch: %', function_name;
    end if;

    expected_output_names := case function_name
      when 'public.veroxa_momo_team_upload_ready_monitor_v1(uuid)'
        then array[
          'workflow_id','asset_id','workflow_stage','workflow_state',
          'stage_attempt_count','max_stage_attempts','total_claim_count',
          'due_at','dead_lettered_at','failure_code',
          'exception_incident_id'
        ]::text[]
      else array[
        'asset_id','preparation_stage','preparation_status','retry_at',
        'exception_recorded_at'
      ]::text[]
    end;
    select pg_catalog.array_agg(
      argument.argument_name order by argument.argument_position
    ) into output_names
    from pg_catalog.pg_proc procedure
    cross join lateral pg_catalog.unnest(procedure.proargnames)
      with ordinality as argument(argument_name, argument_position)
    where procedure.oid = to_regprocedure(function_name)
      and argument.argument_position > procedure.pronargs;
    if output_names is distinct from expected_output_names then
      raise exception 'Status bridge output drifted: % (% != %)',
        function_name, output_names, expected_output_names;
    end if;

    function_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
      to_regprocedure(function_name)
    ));
    if pg_catalog.strpos(function_source, '(select auth.uid()) is null') = 0
       or pg_catalog.strpos(function_source, 'restaurant_id = p_restaurant_id') = 0
       or pg_catalog.strpos(function_source, 'limit 101') = 0
       or (
         function_name =
           'public.veroxa_momo_team_upload_ready_monitor_v1(uuid)'
         and pg_catalog.strpos(function_source, 'capacity_exceeded') = 0
       )
       or pg_catalog.strpos(function_source, 'workflow_events') <> 0
       or function_source ~ E'\\m(insert|update|delete|truncate)\\M' then
      raise exception 'Status bridge is not bounded read-only: %',
        function_name;
    end if;
  end loop;

  function_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'public.veroxa_momo_team_upload_ready_monitor_v1(uuid)'
    )
  ));
  if pg_catalog.strpos(
       function_source, 'veroxa_current_user_is_team_for_restaurant'
     ) = 0
     or pg_catalog.strpos(
       function_source, 'momo_upload_ready_provider_reviews_v1'
     ) = 0
     or pg_catalog.strpos(function_source, 'provider_review.incident_id') = 0
     or pg_catalog.strpos(
       function_source, 'not provider_review.second_provider_call_allowed'
     ) = 0
     or pg_catalog.strpos(
       function_source, 'not provider_review.external_write_allowed'
     ) = 0 then
    raise exception 'Team status bridge lost membership or exact incident boundary';
  end if;
  function_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'public.veroxa_momo_client_upload_ready_status_v1(uuid)'
    )
  ));
  if pg_catalog.strpos(
       function_source, 'veroxa_current_user_has_active_restaurant'
     ) = 0 then
    raise exception 'Client status bridge lost Client membership boundary';
  end if;
  if pg_catalog.strpos(function_source, 'ranked_workflow as materialized') = 0
     or pg_catalog.strpos(function_source, 'count(*) filter') = 0
     or pg_catalog.strpos(function_source, 'row_number() over') = 0
     or pg_catalog.strpos(function_source, 'state <> ''completed''') = 0
     or function_source !~
       E'completed_workflow_rank\\s*<=\\s*\\(?100\\s*-\\s*workflow.active_workflow_count'
     or pg_catalog.strpos(function_source, 'limit 101') = 0
     or pg_catalog.strpos(function_source, 'select pg_catalog.count(*) into') <> 0
     or pg_catalog.strpos(function_source, 'else null::text') = 0 then
    raise exception 'Client single-snapshot current-state projection is not bounded';
  end if;
end $$;
$catalog$, 'RPC ACL, exact output, tenant checks, and raw-table privacy are fail-closed');

select lives_ok($platform_gate_catalog$
do $$
declare
  function_name text;
  predecessor_name text;
  function_record record;
  function_source text;
  output_names text[];
begin
  select procedure.prosecdef, procedure.proconfig, procedure.provolatile,
         exists (
           select 1
           from pg_catalog.aclexplode(coalesce(
             procedure.proacl,
             pg_catalog.acldefault('f', procedure.proowner)
           )) privilege
           where privilege.grantee = 0
             and privilege.privilege_type = 'EXECUTE'
         ) as public_execute
    into function_record
  from pg_catalog.pg_proc procedure
  where procedure.oid = to_regprocedure(
    'public.veroxa_momo_team_platform_workflow_gate_v1(uuid)'
  );
  if not found
     or not function_record.prosecdef
     or function_record.provolatile <> 's'
     or not ('search_path=""' = any(
       coalesce(function_record.proconfig, '{}'::text[])
     ))
     or function_record.public_execute
     or pg_catalog.has_function_privilege(
       'anon',
       'public.veroxa_momo_team_platform_workflow_gate_v1(uuid)',
       'execute'
     )
     or pg_catalog.has_function_privilege(
       'service_role',
       'public.veroxa_momo_team_platform_workflow_gate_v1(uuid)',
       'execute'
     )
     or not pg_catalog.has_function_privilege(
       'authenticated',
       'public.veroxa_momo_team_platform_workflow_gate_v1(uuid)',
       'execute'
     ) then
    raise exception 'Authoritative platform gate RPC posture mismatch';
  end if;
  select pg_catalog.array_agg(
    argument.argument_name order by argument.argument_position
  ) into output_names
  from pg_catalog.pg_proc procedure
  cross join lateral pg_catalog.unnest(procedure.proargnames)
    with ordinality as argument(argument_name, argument_position)
  where procedure.oid = to_regprocedure(
    'public.veroxa_momo_team_platform_workflow_gate_v1(uuid)'
  )
    and argument.argument_position > procedure.pronargs;
  if output_names is distinct from array[
       'profile_lock_recorded',
       'canonical_ready_proof_recorded',
       'connected_platform_workflow_available'
     ]::text[] then
    raise exception 'Authoritative platform gate output drifted: %',
      output_names;
  end if;

  function_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'veroxa_private.momo_team_platform_workflow_gate_v1(uuid)'
    )
  ));
  foreach function_name in array array[
    'momo_client_owned_profile_locks_v1',
    'momo_upload_ready_workflows_v1',
    'source_asset.uploaded_by = workflow.actor_id',
    'assessment_link.evidence_class = ''real_owner''',
    'assessment_link.linked_by = workflow.actor_id',
    'assessment_link.reused_from_assessment_id = assessment.id',
    'assessment.requested_by = workflow.actor_id',
    'upload_session.content_request_sha256',
    'private_media_assessment_output_valid_v1',
    'processing_identity_link.asset_id = workflow.processing_asset_id',
    'processing_identity_link.canonical_asset_id = identity.canonical_asset_id',
    'run.automation_initiated_by = workflow.actor_id',
    'run.client_request_hash',
    'momo_content_ai_safe_retry_parent_v2',
    'advance.idempotency_sha256',
    'momo_ready_images_v4',
    'ready_image.revision_generation = 0',
    'momo_upload_ready_workflow_events_v1',
    'event.event_idempotency_sha256',
    'ready.output_payload = run.output_payload',
    'count(distinct variant.platform)',
    'workflow.workflow_idempotency_sha256',
    'workflow.assessment_request_hash',
    'workflow.assessment_idempotency_hash',
    'workflow.image_request_hash',
    'workflow.image_idempotency_hash'
  ] loop
    if pg_catalog.strpos(function_source, function_name) = 0 then
      raise exception 'Authoritative platform gate evidence drifted: %',
        function_name;
    end if;
  end loop;
  if pg_catalog.strpos(
       function_source, 'momo_source_media_discarded_v1'
     ) > 0
     or function_source ~ E'\\m(insert|update|delete|truncate)\\M' then
    raise exception
      'Authoritative platform gate lost historical/read-only semantics';
  end if;

  foreach function_name in array array[
    'public.veroxa_provider_preflight_v1(uuid,text,text)',
    'public.veroxa_run_momo_preconnection_gate_v1(uuid)',
    'public.veroxa_update_momo_presence_v1(uuid,uuid,text,public.veroxa_connection_status_v1,public.veroxa_truth_status_v1,text,uuid)',
    'public.veroxa_request_momo_action_consent_v1(uuid,text,text,text,jsonb,timestamptz)',
    'public.veroxa_decide_momo_action_consent_v1(uuid,text,text)',
    'public.veroxa_validate_momo_action_consent_v1(uuid,uuid,text,text,jsonb)',
    'public.veroxa_submit_momo_confirmation_v1(uuid,text,uuid,text,text,jsonb,text)',
    'public.veroxa_apply_confirmation_v1(uuid,public.veroxa_review_status_v1,jsonb,text)'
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
      raise exception 'Platform wrapper ACL drifted: %', function_name;
    end if;
    function_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
      to_regprocedure(function_name)
    ));
    if pg_catalog.strpos(
         function_source,
         'momo_connected_platform_workflow_deferred_until_ready_v1'
       ) = 0
       or pg_catalog.strpos(
         function_source, 'momo_team_platform_workflow_gate_v1'
       ) = 0 then
      raise exception 'Platform wrapper lost the Ready gate: %',
        function_name;
    end if;
  end loop;

  foreach predecessor_name in array array[
    'veroxa_private.veroxa_provider_preflight_pre_upload_ready_gate_v1(uuid,text,text)',
    'veroxa_private.veroxa_run_momo_preconnection_pre_upload_ready_gate_v1(uuid)',
    'veroxa_private.veroxa_update_momo_presence_pre_upload_ready_gate_v1(uuid,uuid,text,public.veroxa_connection_status_v1,public.veroxa_truth_status_v1,text,uuid)',
    'veroxa_private.request_momo_action_consent_pre_platform_gate_v1(uuid,text,text,text,jsonb,timestamptz)',
    'veroxa_private.decide_momo_action_consent_pre_platform_gate_v1(uuid,text,text)',
    'veroxa_private.validate_momo_action_consent_pre_platform_gate_v1(uuid,uuid,text,text,jsonb)',
    'veroxa_private.submit_momo_confirmation_pre_platform_gate_v1(uuid,text,uuid,text,text,jsonb,text)',
    'veroxa_private.apply_confirmation_pre_platform_gate_v1(uuid,public.veroxa_review_status_v1,jsonb,text)'
  ] loop
    if to_regprocedure(predecessor_name) is null
       or pg_catalog.has_function_privilege(
         'anon', predecessor_name, 'execute'
       )
       or pg_catalog.has_function_privilege(
         'authenticated', predecessor_name, 'execute'
       )
       or pg_catalog.has_function_privilege(
         'service_role', predecessor_name, 'execute'
       ) then
      raise exception 'Private platform predecessor is callable: %',
        predecessor_name;
    end if;
  end loop;

  if not pg_catalog.has_table_privilege(
       'service_role', 'public.veroxa_presence_profiles', 'select'
     )
     or pg_catalog.has_table_privilege(
       'service_role', 'public.veroxa_presence_profiles', 'insert'
     )
     or pg_catalog.has_table_privilege(
       'service_role', 'public.veroxa_presence_profiles', 'update'
     )
     or pg_catalog.has_table_privilege(
       'service_role', 'public.veroxa_presence_profiles', 'delete'
     )
     or pg_catalog.has_table_privilege(
       'service_role', 'public.veroxa_presence_profiles', 'truncate'
     )
     or not pg_catalog.has_table_privilege(
       'service_role', 'public.veroxa_provider_connections', 'select'
     )
     or pg_catalog.has_table_privilege(
       'service_role', 'public.veroxa_provider_connections', 'insert'
     )
     or pg_catalog.has_table_privilege(
       'service_role', 'public.veroxa_provider_connections', 'update'
     )
     or pg_catalog.has_table_privilege(
       'service_role', 'public.veroxa_provider_connections', 'delete'
     )
     or pg_catalog.has_table_privilege(
       'service_role', 'public.veroxa_provider_connections', 'truncate'
     ) then
    raise exception 'Connected-platform service tables are not exact read-only';
  end if;
end $$;
$platform_gate_catalog$, 'platform authority RPCs, private predecessors, and service readbacks are exact and fail-closed');

select lives_ok($behavior$
do $$
#variable_conflict use_variable
declare
  restaurant_id constant uuid :=
    '75000000-0000-4000-8000-000000000001';
  other_restaurant_id constant uuid :=
    '75000000-0000-4000-8000-000000000002';
  team_id constant uuid :=
    '75100000-0000-4000-8000-000000000001';
  client_id constant uuid :=
    '75100000-0000-4000-8000-000000000002';
  pending_asset_id constant uuid :=
    '75200000-0000-4000-8000-000000000001';
  retry_asset_id constant uuid :=
    '75200000-0000-4000-8000-000000000002';
  dead_asset_id constant uuid :=
    '75200000-0000-4000-8000-000000000003';
  second_dead_asset_id constant uuid :=
    '75200000-0000-4000-8000-000000000005';
  ready_asset_id constant uuid :=
    '75200000-0000-4000-8000-000000000004';
  row_count integer;
begin
  insert into public.veroxa_restaurants (id, name, city, state, status)
  values
    (
      restaurant_id, 'Status Bridge Fixture', 'San Antonio', 'TX', 'active'
    ),
    (
      other_restaurant_id, 'Other Status Fixture', 'Austin', 'TX', 'active'
    );
  insert into veroxa_private.operational_restaurant_scope (
    scope_key, restaurant_id, enabled
  ) values ('momo_house_san_antonio', restaurant_id, true);
  insert into auth.users (
    id, instance_id, aud, role, email, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) values
    (
      team_id, '00000000-0000-0000-0000-000000000000',
      'authenticated', 'authenticated',
      'status-bridge-team@veroxa.invalid', pg_catalog.clock_timestamp(),
      '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
      pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp()
    ),
    (
      client_id, '00000000-0000-0000-0000-000000000000',
      'authenticated', 'authenticated',
      'status-bridge-client@veroxa.invalid', pg_catalog.clock_timestamp(),
      '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
      pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp()
    );
  insert into public.veroxa_user_profiles (
    user_id, email, role, display_name, status
  ) values
    (
      team_id, 'status-bridge-team@veroxa.invalid', 'team',
      'Status Bridge Team', 'active'
    ),
    (
      client_id, 'status-bridge-client@veroxa.invalid', 'client',
      'Status Bridge Client', 'active'
    );
  insert into public.veroxa_restaurant_members (
    restaurant_id, user_id, role, status
  ) values
    (restaurant_id, team_id, 'team', 'active'),
    (restaurant_id, client_id, 'client', 'active'),
    (other_restaurant_id, client_id, 'client', 'active');

  perform pg_catalog.set_config('session_replication_role', 'replica', true);
  insert into veroxa_private.momo_upload_ready_workflows_v1 (
    id, restaurant_id, asset_id, processing_asset_id, rights_id,
    instruction_id, intake_id, upload_session_id, actor_id,
    source_content_sha256, workflow_idempotency_sha256,
    assessment_request_hash, assessment_idempotency_hash,
    assessment_id, association_id, content_ai_run_id, image_candidate_id,
    ready_package_id, stage, state, stage_attempt_count, total_claim_count,
    next_attempt_at, last_failure_stage, last_failure_code,
    last_transition_at, completed_at, dead_lettered_at
  ) values
    (
      '75300000-0000-4000-8000-000000000001', restaurant_id,
      pending_asset_id, null,
      '75400000-0000-4000-8000-000000000001',
      '75500000-0000-4000-8000-000000000001',
      '75600000-0000-4000-8000-000000000001',
      '75700000-0000-4000-8000-000000000001', client_id,
      repeat('a', 64), repeat('1', 64), repeat('a', 64), repeat('b', 64),
      null, null, null, null, null,
      'assessment', 'pending', 0, 0, null, null, null,
      pg_catalog.clock_timestamp() - interval '1 minute', null, null
    ),
    (
      '75300000-0000-4000-8000-000000000002', restaurant_id,
      retry_asset_id, null,
      '75400000-0000-4000-8000-000000000002',
      '75500000-0000-4000-8000-000000000002',
      '75600000-0000-4000-8000-000000000002',
      '75700000-0000-4000-8000-000000000002', client_id,
      repeat('b', 64), repeat('2', 64), repeat('c', 64), repeat('d', 64),
      null, null, null, null, null,
      'assessment', 'retry_wait', 2, 2,
      pg_catalog.clock_timestamp() + interval '5 minutes',
      'assessment', 'provider_secret_detail',
      pg_catalog.clock_timestamp(), null, null
    ),
    (
      '75300000-0000-4000-8000-000000000003', restaurant_id,
      dead_asset_id, null,
      '75400000-0000-4000-8000-000000000003',
      '75500000-0000-4000-8000-000000000003',
      '75600000-0000-4000-8000-000000000003',
      '75700000-0000-4000-8000-000000000003', client_id,
      repeat('c', 64), repeat('3', 64), repeat('e', 64), repeat('f', 64),
      null, null, null, null, null,
      'assessment', 'dead_letter', 10, 10, null,
      'assessment', 'provider_secret_detail',
      pg_catalog.clock_timestamp(), null, pg_catalog.clock_timestamp()
    ),
    (
      '75300000-0000-4000-8000-000000000005', restaurant_id,
      second_dead_asset_id, null,
      '75400000-0000-4000-8000-000000000005',
      '75500000-0000-4000-8000-000000000005',
      '75600000-0000-4000-8000-000000000005',
      '75700000-0000-4000-8000-000000000005', client_id,
      repeat('e', 64), repeat('5', 64), repeat('3', 64), repeat('4', 64),
      null, null, null, null, null,
      'assessment', 'dead_letter', 10, 10, null,
      'assessment', 'provider_secret_detail',
      pg_catalog.clock_timestamp(), null, pg_catalog.clock_timestamp()
    ),
    (
      '75300000-0000-4000-8000-000000000004', restaurant_id,
      ready_asset_id,
      '75800000-0000-4000-8000-000000000004',
      '75400000-0000-4000-8000-000000000004',
      '75500000-0000-4000-8000-000000000004',
      '75600000-0000-4000-8000-000000000004',
      '75700000-0000-4000-8000-000000000004', client_id,
      repeat('d', 64), repeat('4', 64), repeat('1', 64), repeat('2', 64),
      '75900000-0000-4000-8000-000000000004',
      '75a00000-0000-4000-8000-000000000004',
      '75b00000-0000-4000-8000-000000000004',
      '75c00000-0000-4000-8000-000000000004',
      '75d00000-0000-4000-8000-000000000004',
      'ready', 'completed', 1, 4, null, null, null,
      pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp(), null
    );
  insert into public.veroxa_momo_exception_incidents_v2 (
    id, restaurant_id, canonical_asset_id, stage, policy_version,
    blocker_set_sha256, status, blockers, warnings, evidence_sha256,
    occurrence_count
  ) values (
    '75e00000-0000-4000-8000-000000000003', restaurant_id,
    dead_asset_id, 'provider_review',
    'momo-upload-ready-provider-review-2026-08-26-v1', repeat('6', 64),
    'open', '["upload_ready_provider_result_unreconciled"]'::jsonb,
    '[]'::jsonb, repeat('7', 64), 2
  );
  insert into veroxa_private.momo_upload_ready_provider_reviews_v1 (
    workflow_id, incident_id, provider_operation_kind,
    provider_operation_id, provider_started_at, accounted_microusd
  ) values
    (
      '75300000-0000-4000-8000-000000000003',
      '75e00000-0000-4000-8000-000000000003',
      'assessment', '75f00000-0000-4000-8000-000000000003',
      pg_catalog.clock_timestamp(), 1
    ),
    (
      '75300000-0000-4000-8000-000000000005',
      '75e00000-0000-4000-8000-000000000003',
      'assessment', '75f00000-0000-4000-8000-000000000005',
      pg_catalog.clock_timestamp(), 1
    );
  perform pg_catalog.set_config('session_replication_role', 'origin', true);

  perform pg_catalog.set_config(
    'request.jwt.claims', pg_catalog.jsonb_build_object(
      'sub', team_id::text, 'role', 'authenticated'
    )::text, true
  );
  perform pg_catalog.set_config('request.jwt.claim.sub', team_id::text, true);
  execute 'set local role authenticated';
  select count(*) into row_count
  from public.veroxa_momo_team_upload_ready_monitor_v1(restaurant_id);
  if row_count <> 4
     or exists (
       select 1
       from public.veroxa_momo_team_upload_ready_monitor_v1(restaurant_id)
       where asset_id = ready_asset_id
     )
     or not exists (
       select 1
       from public.veroxa_momo_team_upload_ready_monitor_v1(restaurant_id)
       where asset_id = retry_asset_id
         and workflow_state = 'retry_wait'
         and failure_code = 'automatic_preparation_retryable_failure'
         and due_at is not null
     )
     or not exists (
       select 1
       from public.veroxa_momo_team_upload_ready_monitor_v1(restaurant_id)
       where asset_id = dead_asset_id
         and workflow_state = 'dead_letter'
         and failure_code = 'automatic_preparation_terminal_failure'
         and exception_incident_id =
           '75e00000-0000-4000-8000-000000000003'::uuid
         and dead_lettered_at is not null
     )
     or exists (
       select 1
       from public.veroxa_momo_team_upload_ready_monitor_v1(restaurant_id)
       where failure_code = 'provider_secret_detail'
     )
     or (
       select pg_catalog.count(*)
       from public.veroxa_momo_team_upload_ready_monitor_v1(restaurant_id)
       where exception_incident_id =
         '75e00000-0000-4000-8000-000000000003'::uuid
     ) <> 2
     or (
       select pg_catalog.count(distinct exception_incident_id)
       from public.veroxa_momo_team_upload_ready_monitor_v1(restaurant_id)
       where asset_id in (dead_asset_id, second_dead_asset_id)
     ) <> 1
     or (
       select pg_catalog.count(*)
       from public.veroxa_momo_exception_incidents_v2 incident
       where incident.id =
         '75e00000-0000-4000-8000-000000000003'::uuid
         and incident.status = 'open'
         and incident.canonical_asset_id = dead_asset_id
     ) <> 1 then
    raise exception 'Team monitor mapping or sanitization mismatch';
  end if;
  begin
    perform *
    from public.veroxa_momo_client_upload_ready_status_v1(restaurant_id);
    raise exception 'Team crossed into Client status bridge';
  exception when insufficient_privilege then
    if sqlerrm <> 'active_momo_client_required' then raise; end if;
  end;
  execute 'reset role';

  -- Keep subsequent projection-count fixtures stable after proving two source
  -- workflows can share one canonical open Team incident.
  perform pg_catalog.set_config('session_replication_role', 'replica', true);
  delete from veroxa_private.momo_upload_ready_provider_reviews_v1
  where workflow_id = '75300000-0000-4000-8000-000000000005'::uuid;
  delete from veroxa_private.momo_upload_ready_workflows_v1
  where id = '75300000-0000-4000-8000-000000000005'::uuid;
  perform pg_catalog.set_config('session_replication_role', 'origin', true);

  perform pg_catalog.set_config(
    'request.jwt.claims', pg_catalog.jsonb_build_object(
      'sub', client_id::text, 'role', 'authenticated'
    )::text, true
  );
  perform pg_catalog.set_config('request.jwt.claim.sub', client_id::text, true);
  execute 'set local role authenticated';
  select count(*) into row_count
  from public.veroxa_momo_client_upload_ready_status_v1(restaurant_id);
  if row_count <> 4
     or not exists (
       select 1
       from public.veroxa_momo_client_upload_ready_status_v1(restaurant_id)
       where asset_id = retry_asset_id
         and preparation_stage = 'checking_media'
         and preparation_status = 'retrying'
         and retry_at is not null
         and exception_recorded_at is null
     )
     or not exists (
       select 1
       from public.veroxa_momo_client_upload_ready_status_v1(restaurant_id)
       where asset_id = dead_asset_id
         and preparation_status = 'needs_veroxa_attention'
         and retry_at is null
         and exception_recorded_at is not null
     )
     or not exists (
       select 1
       from public.veroxa_momo_client_upload_ready_status_v1(restaurant_id)
       where asset_id = ready_asset_id
         and preparation_stage = 'ready'
         and preparation_status = 'ready'
     ) then
    raise exception 'Client retry/dead-letter/Ready mapping mismatch';
  end if;
  begin
    perform *
    from public.veroxa_momo_team_upload_ready_monitor_v1(restaurant_id);
    raise exception 'Client crossed into Team monitor';
  exception when insufficient_privilege then
    if sqlerrm <> 'active_momo_team_required' then raise; end if;
  end;
  begin
    perform *
    from public.veroxa_momo_client_upload_ready_status_v1(
      other_restaurant_id
    );
    raise exception 'Client crossed restaurant tenant boundary';
  exception when insufficient_privilege then
    if sqlerrm <> 'active_momo_client_required' then raise; end if;
  end;
  execute 'reset role';
end $$;
$behavior$, 'Team and Client receive tenant-bound retry, dead-letter, and Ready truth without raw failure detail');

select lives_ok($platform_gate_preproof$
do $$
#variable_conflict use_variable
declare
  restaurant_id constant uuid :=
    '75000000-0000-4000-8000-000000000001';
  team_id constant uuid :=
    '75100000-0000-4000-8000-000000000001';
  client_id constant uuid :=
    '75100000-0000-4000-8000-000000000002';
  presence_id constant uuid :=
    '77800000-0000-4000-8000-000000000001';
  changes_presence_id constant uuid :=
    '77800000-0000-4000-8000-000000000006';
  consent_id constant uuid :=
    '77800000-0000-4000-8000-000000000002';
  approved_consent_id constant uuid :=
    '77800000-0000-4000-8000-000000000005';
  rejected_confirmation_id constant uuid :=
    '77800000-0000-4000-8000-000000000003';
  changes_confirmation_id constant uuid :=
    '77800000-0000-4000-8000-000000000004';
  before_gate_runs integer;
begin
  insert into public.veroxa_momo_evidence_authorities (
    restaurant_id, user_id, evidence_class, active, assigned_by, notes
  ) values (
    restaurant_id, client_id, 'real_owner', true, team_id,
    'Rollback-only platform gate real-owner fixture.'
  );
  insert into public.veroxa_presence_profiles (
    id, restaurant_id, provider, public_url, access_status,
    truth_status, notes
  ) values
    (
      presence_id, restaurant_id, 'facebook',
      'https://example.com/', 'not_connected', 'unverified',
      'Rollback-only pre-Ready presence hold.'
    ),
    (
      changes_presence_id, restaurant_id, 'instagram',
      'https://instagram.example.com/', 'not_connected', 'unverified',
      'Rollback-only changes-request presence hold.'
    );
  insert into public.veroxa_momo_action_consents (
    id, restaurant_id, action_kind, subject_key,
    client_description, scope_snapshot, consent_sha256, status,
    requested_by, requested_at, expires_at
  ) values (
    consent_id, restaurant_id, 'access_connection',
    'upload_ready_gate_access_reject_v1',
    'Rollback-only exact access request that the owner may reject.',
    '{"target":"Facebook","operation":"Add separate manager","batchSize":1}'::jsonb,
    repeat('8', 64), 'pending', team_id,
    pg_catalog.clock_timestamp(),
    pg_catalog.clock_timestamp() + interval '1 day'
  );
  insert into public.veroxa_momo_action_consents (
    id, restaurant_id, action_kind, subject_key,
    client_description, scope_snapshot, consent_sha256, status,
    requested_by, requested_at, expires_at, decided_by, decided_at,
    decision_notes, evidence_class
  ) values (
    approved_consent_id, restaurant_id, 'access_connection',
    'upload_ready_gate_access_revoke_v1',
    'Rollback-only approved access that the owner may always revoke.',
    '{"target":"Facebook","operation":"Remove separate manager","batchSize":1}'::jsonb,
    repeat('9', 64), 'approved', team_id,
    pg_catalog.clock_timestamp(),
    pg_catalog.clock_timestamp() + interval '1 day',
    client_id, pg_catalog.clock_timestamp(),
    'Owner previously approved this exact rollback-only access.',
    'real_owner'
  );
  insert into public.veroxa_confirmations (
    id, restaurant_id, subject_type, subject_id, confirmation_kind,
    decision, proposed_value, notes, status, submitted_by,
    evidence_class
  ) values
    (
      rejected_confirmation_id, restaurant_id, 'presence_profile',
      presence_id, 'presence', 'confirm',
      '{"publicUrl":"https://example.com/","accessAuthorized":true}'::jsonb,
      'Rollback-only pre-Ready rejection fixture.', 'pending',
      client_id, 'real_owner'
    ),
    (
      changes_confirmation_id, restaurant_id, 'presence_profile',
      changes_presence_id, 'presence', 'correct',
      '{"publicUrl":"https://instagram.example.com/","accessAuthorized":true}'::jsonb,
      'Rollback-only pre-Ready changes-request fixture.', 'pending',
      client_id, 'real_owner'
    );

  select pg_catalog.count(*) into before_gate_runs
  from public.veroxa_preconnection_gate_runs gate_run
  where gate_run.restaurant_id = restaurant_id;

  perform pg_catalog.set_config(
    'request.jwt.claims', pg_catalog.jsonb_build_object(
      'sub', team_id::text, 'role', 'authenticated'
    )::text, true
  );
  perform pg_catalog.set_config('request.jwt.claim.sub', team_id::text, true);
  execute 'set local role authenticated';

  begin
    perform * from public.veroxa_provider_preflight_v1(
      restaurant_id, 'meta', 'facebook_publish'
    );
    raise exception 'Provider preflight crossed the pre-Ready gate';
  exception when object_not_in_prerequisite_state then
    if sqlerrm <>
      'momo_connected_platform_workflow_deferred_until_ready_v1' then
      raise;
    end if;
  end;
  begin
    perform * from public.veroxa_run_momo_preconnection_gate_v1(
      restaurant_id
    );
    raise exception 'Preconnection run crossed the pre-Ready gate';
  exception when object_not_in_prerequisite_state then
    if sqlerrm <>
      'momo_connected_platform_workflow_deferred_until_ready_v1' then
      raise;
    end if;
  end;
  if (
    select pg_catalog.count(*)
    from public.veroxa_preconnection_gate_runs gate_run
    where gate_run.restaurant_id = restaurant_id
  ) <> before_gate_runs then
    raise exception 'Deferred preconnection call wrote a gate run';
  end if;
  begin
    perform public.veroxa_update_momo_presence_v1(
      restaurant_id, presence_id, 'https://example.com/',
      'connected', 'unverified',
      'Rollback-only pre-Ready presence hold.', null
    );
    raise exception 'Connected presence crossed the pre-Ready gate';
  exception when object_not_in_prerequisite_state then
    if sqlerrm <>
      'momo_connected_platform_workflow_deferred_until_ready_v1' then
      raise;
    end if;
  end;
  if public.veroxa_update_momo_presence_v1(
       restaurant_id, presence_id, 'https://example.com/',
       'revoked', 'unverified',
       'Rollback-only pre-Ready presence hold.', null
     ) is distinct from presence_id
     or not exists (
       select 1
       from public.veroxa_presence_profiles presence
       where presence.id = presence_id
         and presence.access_status = 'revoked'
         and presence.public_url = 'https://example.com/'
         and presence.truth_status = 'unverified'
         and presence.notes = 'Rollback-only pre-Ready presence hold.'
         and presence.owner_confirmation_id is null
     ) then
    raise exception 'Exact pure revoke was not preserved pre-Ready';
  end if;
  begin
    perform public.veroxa_update_momo_presence_v1(
      restaurant_id, presence_id, 'https://changed.example.com/',
      'revoked', 'unverified',
      'Rollback-only pre-Ready presence hold.', null
    );
    raise exception 'Changed revoke crossed the pre-Ready gate';
  exception when object_not_in_prerequisite_state then
    if sqlerrm <>
      'momo_connected_platform_workflow_deferred_until_ready_v1' then
      raise;
    end if;
  end;
  begin
    perform public.veroxa_request_momo_action_consent_v1(
      restaurant_id, 'access_connection',
      'upload_ready_gate_access_request_v1',
      'Rollback-only access request that must stay deferred.',
      '{"target":"Facebook","operation":"Add separate manager","batchSize":1}'::jsonb,
      pg_catalog.clock_timestamp() + interval '1 day'
    );
    raise exception 'Access consent request crossed the pre-Ready gate';
  exception when object_not_in_prerequisite_state then
    if sqlerrm <>
      'momo_connected_platform_workflow_deferred_until_ready_v1' then
      raise;
    end if;
  end;
  begin
    perform public.veroxa_validate_momo_action_consent_v1(
      restaurant_id, consent_id, 'access_connection',
      'upload_ready_gate_access_reject_v1',
      '{"target":"Facebook","operation":"Add separate manager","batchSize":1}'::jsonb
    );
    raise exception 'Access consent validation crossed the pre-Ready gate';
  exception when object_not_in_prerequisite_state then
    if sqlerrm <>
      'momo_connected_platform_workflow_deferred_until_ready_v1' then
      raise;
    end if;
  end;
  begin
    perform * from public.veroxa_apply_confirmation_v1(
      rejected_confirmation_id, 'approved', null,
      'Approval must stay deferred until Ready.'
    );
    raise exception 'Presence approval crossed the pre-Ready gate';
  exception when object_not_in_prerequisite_state then
    if sqlerrm <>
      'momo_connected_platform_workflow_deferred_until_ready_v1' then
      raise;
    end if;
  end;
  perform * from public.veroxa_apply_confirmation_v1(
    rejected_confirmation_id, 'rejected', null,
    'Rejected safely before any platform work.'
  );
  perform * from public.veroxa_apply_confirmation_v1(
    changes_confirmation_id, 'changes_requested', null,
    'Changes requested safely before any platform work.'
  );
  if not exists (
       select 1 from public.veroxa_confirmations confirmation
       where confirmation.id = rejected_confirmation_id
         and confirmation.status = 'rejected'
     )
     or not exists (
       select 1 from public.veroxa_confirmations confirmation
       where confirmation.id = changes_confirmation_id
         and confirmation.status = 'changes_requested'
     ) then
    raise exception 'Non-authority-increasing Team decisions were blocked';
  end if;
  execute 'reset role';

  perform pg_catalog.set_config(
    'request.jwt.claims', pg_catalog.jsonb_build_object(
      'sub', client_id::text, 'role', 'authenticated'
    )::text, true
  );
  perform pg_catalog.set_config('request.jwt.claim.sub', client_id::text, true);
  execute 'set local role authenticated';
  begin
    perform public.veroxa_decide_momo_action_consent_v1(
      consent_id, 'approved', 'Approval must stay deferred until Ready.'
    );
    raise exception 'Owner access approval crossed the pre-Ready gate';
  exception when object_not_in_prerequisite_state then
    if sqlerrm <>
      'momo_connected_platform_workflow_deferred_until_ready_v1' then
      raise;
    end if;
  end;
  if public.veroxa_decide_momo_action_consent_v1(
       consent_id, 'rejected',
       'Owner rejects access before any platform work.'
     ) is distinct from consent_id
     or not exists (
       select 1 from public.veroxa_momo_action_consents consent
       where consent.id = consent_id
         and consent.status = 'rejected'
         and consent.evidence_class = 'real_owner'
     ) then
    raise exception 'Owner access rejection was blocked pre-Ready';
  end if;
  if public.veroxa_revoke_momo_action_consent_v1(
       approved_consent_id,
       'Owner withdrew this exact access before any platform work.'
     ) is distinct from approved_consent_id
     or not exists (
       select 1 from public.veroxa_momo_action_consents consent
       where consent.id = approved_consent_id
         and consent.status = 'revoked'
         and consent.revoked_by = client_id
         and consent.revoked_at is not null
     ) then
    raise exception 'Owner access revocation was blocked pre-Ready';
  end if;
  begin
    perform public.veroxa_submit_momo_confirmation_v1(
      restaurant_id, 'presence_profile', presence_id, 'presence',
      'confirm', null, 'Presence confirmation must stay deferred.'
    );
    raise exception 'Presence confirmation crossed the pre-Ready gate';
  exception when object_not_in_prerequisite_state then
    if sqlerrm <>
      'momo_connected_platform_workflow_deferred_until_ready_v1' then
      raise;
    end if;
  end;
  perform public.veroxa_submit_momo_confirmation_v1(
    restaurant_id, 'presence_profile', presence_id, 'presence',
    'reject', null, 'Owner rejection remains available before Ready.'
  );
  execute 'reset role';
end $$;
$platform_gate_preproof$, 'all connected-platform entry points defer before Ready while exact revokes and negative decisions remain available');

select lives_ok($platform_gate_exact_proof$
do $$
#variable_conflict use_variable
declare
  restaurant_id constant uuid :=
    '75000000-0000-4000-8000-000000000001';
  team_id constant uuid :=
    '75100000-0000-4000-8000-000000000001';
  client_id constant uuid :=
    '75100000-0000-4000-8000-000000000002';
  source_asset_id constant uuid :=
    '75200000-0000-4000-8000-000000000004';
  workflow_id constant uuid :=
    '75300000-0000-4000-8000-000000000004';
  rights_id constant uuid :=
    '75400000-0000-4000-8000-000000000004';
  instruction_id constant uuid :=
    '75500000-0000-4000-8000-000000000004';
  intake_id constant uuid :=
    '75600000-0000-4000-8000-000000000004';
  upload_session_id constant uuid :=
    '75700000-0000-4000-8000-000000000004';
  processing_asset_id constant uuid :=
    '75800000-0000-4000-8000-000000000004';
  assessment_id constant uuid :=
    '75900000-0000-4000-8000-000000000004';
  association_id constant uuid :=
    '75a00000-0000-4000-8000-000000000004';
  content_run_id constant uuid :=
    '75b00000-0000-4000-8000-000000000004';
  candidate_id constant uuid :=
    '75c00000-0000-4000-8000-000000000004';
  ready_package_id constant uuid :=
    '75d00000-0000-4000-8000-000000000004';
  identity_id constant uuid :=
    '77900000-0000-4000-8000-000000000001';
  source_object_id constant uuid :=
    '77900000-0000-4000-8000-000000000002';
  output_object_id constant uuid :=
    '77900000-0000-4000-8000-000000000003';
  identity_link_id constant uuid :=
    '77900000-0000-4000-8000-000000000004';
  processing_identity_link_id constant uuid :=
    '77900000-0000-4000-8000-000000000019';
  advance_id constant uuid :=
    '77900000-0000-4000-8000-000000000005';
  assessment_link_id constant uuid :=
    '77900000-0000-4000-8000-000000000006';
  workflow_event_id constant uuid :=
    '77900000-0000-4000-8000-000000000007';
  discard_event_id constant uuid :=
    '77900000-0000-4000-8000-000000000008';
  processing_verification_id constant uuid :=
    '77900000-0000-4000-8000-000000000016';
  processing_object_id constant uuid :=
    '77900000-0000-4000-8000-000000000017';
  processing_rights_id constant uuid :=
    '77900000-0000-4000-8000-000000000018';
  source_path constant text :=
    'restaurants/75000000-0000-4000-8000-000000000001/uploads/2026/08/75200000-0000-4000-8000-000000000004.jpg';
  processing_path constant text :=
    'restaurants/75000000-0000-4000-8000-000000000001/uploads/2026/08/75800000-0000-4000-8000-000000000004.jpg';
  output_path constant text :=
    'restaurants/75000000-0000-4000-8000-000000000001/renditions/75c00000-0000-4000-8000-000000000004/eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee.png';
  source_version constant text := 'platform-gate-source-v1';
  processing_version constant text := 'platform-gate-processing-v1';
  output_version constant text := 'platform-gate-output-v1';
  source_hash constant text := repeat('d', 64);
  image_hash constant text := repeat('e', 64);
  rights_hash constant text :=
    '8d6b83d28e393313e52ac32e54eda8286e4c305617ea8722aedc9729a887628f';
  truth_snapshot jsonb :=
    '[{"fieldKey":"identity.display_name","value":"Momo"}]'::jsonb;
  truth_hash text;
  empty_hash text;
  assessment_request_hash text;
  assessment_idempotency_hash text;
  workflow_idempotency_hash text;
  upload_content_hash text;
  client_request_hash text;
  run_request_hash text;
  run_idempotency_hash text;
  image_request_hash text;
  image_idempotency_hash text;
  advance_idempotency_hash text;
  event_idempotency_hash text;
  verification_snapshot jsonb;
  verification_canonical text;
  verification_hash text;
  processing_verification_snapshot jsonb;
  processing_verification_canonical text;
  processing_verification_hash text;
  assessment_output jsonb;
  assessment_output_canonical text;
  assessment_output_hash text;
  registered_at timestamptz := pg_catalog.clock_timestamp();
  profile_recorded boolean;
  ready_recorded boolean;
  workflow_available boolean;
  field_key text;
begin
  empty_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to('{}', 'UTF8'), 'sha256'
  ), 'hex');
  truth_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(truth_snapshot::text, 'UTF8'), 'sha256'
  ), 'hex');
  assessment_request_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(veroxa_private.momo_canonical_json_v1(
      pg_catalog.jsonb_build_object(
        'assetId', source_asset_id,
        'model', 'gpt-5.6-sol',
        'promptVersion',
          'veroxa-private-media-assessment-2026-08-08-v2',
        'schemaVersion', 'veroxa-private-media-assessment-v1'
      )
    ), 'UTF8'), 'sha256'
  ), 'hex');
  assessment_idempotency_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      restaurant_id::text || ':momo-upload-ready-assessment-v1:' ||
        intake_id::text,
      'UTF8'
    ), 'sha256'
  ), 'hex');
  workflow_idempotency_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(veroxa_private.momo_canonical_json_v1(
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'restaurantId', restaurant_id,
        'assetId', source_asset_id,
        'rightsId', rights_id,
        'instructionId', instruction_id,
        'intakeId', intake_id,
        'uploadSessionId', upload_session_id,
        'actorId', client_id,
        'sourceContentSha256', source_hash,
        'requestedAssociation',
          'represents_current_restaurant_offering',
        'rightsAttestationSha256', rights_hash,
        'externalWriteAllowed', false
      )
    ), 'UTF8'), 'sha256'
  ), 'hex');
  verification_snapshot := pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'verifierVersion', 'momo-image-byte-verifier-2026-07-31-v1',
    'restaurantId', restaurant_id,
    'assetId', source_asset_id,
    'storagePath', source_path,
    'storageObjectId', source_object_id,
    'storageObjectVersion', source_version,
    'detectedMime', 'image/jpeg',
    'fileSize', 12000,
    'width', 1000,
    'height', 1000,
    'contentSha256', source_hash
  );
  verification_canonical :=
    veroxa_private.momo_canonical_json_v1(verification_snapshot);
  verification_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(verification_canonical, 'UTF8'), 'sha256'
  ), 'hex');
  processing_verification_snapshot := pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'verifierVersion', 'momo-image-byte-verifier-2026-07-31-v1',
    'restaurantId', restaurant_id,
    'assetId', processing_asset_id,
    'storagePath', processing_path,
    'storageObjectId', processing_object_id,
    'storageObjectVersion', processing_version,
    'detectedMime', 'image/jpeg',
    'fileSize', 12000,
    'width', 1000,
    'height', 1000,
    'contentSha256', source_hash
  );
  processing_verification_canonical :=
    veroxa_private.momo_canonical_json_v1(
      processing_verification_snapshot
    );
  processing_verification_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      processing_verification_canonical, 'UTF8'
    ), 'sha256'
  ), 'hex');
  assessment_output := pg_catalog.jsonb_build_object(
    'schemaVersion', 'veroxa-private-media-assessment-v1',
    'subject', 'food',
    'visualSummary',
      'Visible subject: food. Objective visual tags: Food visible.',
    'qualityScore', 5,
    'qualityIssues', pg_catalog.jsonb_build_array('none'),
    'tags', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'slug', 'food-visible',
      'label', 'Food visible',
      'evidenceClass', 'objective',
      'category', 'object',
      'confidence', 0.9,
      'uncertainty', null
    )),
    'uncertainties', pg_catalog.jsonb_build_array(
      'Pixels alone cannot confirm exact dish, ingredient, menu, business, ownership, or restaurant identity.'
    )
  );
  assessment_output_canonical :=
    veroxa_private.momo_canonical_json_v1(assessment_output);
  assessment_output_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(assessment_output_canonical, 'UTF8'), 'sha256'
  ), 'hex');
  upload_content_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(veroxa_private.momo_canonical_json_v1(
      pg_catalog.jsonb_build_object(
        'schemaVersion', 'veroxa-media-upload-content-v1',
        'restaurantId', restaurant_id,
        'originalSha256', source_hash,
        'mimeType', 'image/jpeg',
        'fileSize', 12000,
        'originalFileName', 'momo-platform-gate.jpg',
        'usageScope',
          '["facebook","instagram","google_business"]'::jsonb,
        'expiresOn', null::date,
        'requestedAssociation',
          'represents_current_restaurant_offering',
        'associationNote', 'Rollback-only current Momo offering.',
        'externalWriteAllowed', false
      )
    ), 'UTF8'), 'sha256'
  ), 'hex');
  client_request_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(veroxa_private.momo_canonical_json_v1(
      pg_catalog.jsonb_build_object(
        'canonicalAssetId', source_asset_id,
        'processingAssetId', processing_asset_id,
        'model', 'gpt-5.6-sol',
        'promptVersion', 'momo-content-package-2026-08-01-v4',
        'validatorVersion', 'momo-content-validator-2026-08-01-v4',
        'budgetAuthorizerId', team_id,
        'automationPolicyVersion',
          'momo-upload-veroxa-ready-2026-08-02-v2'
      )
    ), 'UTF8'), 'sha256'
  ), 'hex');
  run_request_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(pg_catalog.concat_ws('|',
      client_request_hash, source_asset_id::text, identity_id::text,
      processing_asset_id::text, processing_verification_id::text,
      processing_object_id::text, processing_version, source_hash,
      processing_rights_id::text, rights_hash, team_id::text,
      truth_hash,
      '["facebook","google_business","instagram"]'::jsonb::text,
      'automation_policy_v2'
    ), 'UTF8'), 'sha256'
  ), 'hex');
  run_idempotency_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      'momo-content-auto-v2:' || run_request_hash, 'UTF8'
    ), 'sha256'
  ), 'hex');
  image_request_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      '{"schemaVersion":1,"restaurantId":"' || restaurant_id::text ||
      '","assetId":"' || processing_asset_id::text ||
      '","goal":"professional_food_finish","preset":"instagram_square"' ||
      ',"quality":"high","altText":"' ||
      'Faithful enhanced food image for private Ready review.' ||
      '","model":"gpt-image-2","promptVersion":"momo-media-ai-v2"' ||
      ',"readyWorkflow":true,"workflowReferenceId":"' ||
      association_id::text || '"}', 'UTF8'
    ), 'sha256'
  ), 'hex');
  image_idempotency_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      restaurant_id::text || ':momo-ready-v4:' ||
      processing_asset_id::text || ':' || association_id::text || ':' ||
      pg_catalog.substr(source_hash, 1, 16), 'UTF8'
    ), 'sha256'
  ), 'hex');
  advance_idempotency_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to('momo-advance-transition-v2:' ||
      veroxa_private.momo_canonical_json_v1(
        pg_catalog.jsonb_build_object(
          'verificationId', intake_id,
          'identityId', identity_id,
          'actorId', client_id,
          'requestHash', run_request_hash,
          'outcome', 'queued',
          'runId', content_run_id,
          'reasonCodes', '[]'::jsonb
        )
      ), 'UTF8'
    ), 'sha256'), 'hex');
  event_idempotency_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      'momo-upload-ready-event-v1:' || workflow_id::text || ':' ||
      'ready-completed:' || ready_package_id::text, 'UTF8'
    ), 'sha256'
  ), 'hex');

  select gate.profile_lock_recorded,
    gate.canonical_ready_proof_recorded,
    gate.connected_platform_workflow_available
  into profile_recorded, ready_recorded, workflow_available
  from veroxa_private.momo_team_platform_workflow_gate_v1(
    restaurant_id
  ) gate;
  if profile_recorded or ready_recorded or workflow_available then
    raise exception 'Empty platform gate did not begin closed';
  end if;

  perform pg_catalog.set_config('session_replication_role', 'replica', true);
  foreach field_key in array array[
    'address.primary','brand.positioning','brand.voice',
    'claims.dietary','claims.halal','goals.audience',
    'goals.customer_action','goals.primary','hours.regular',
    'hours.special','identity.cuisine','identity.display_name',
    'identity.legal_name','menu.primary','phone.primary',
    'services.active','services.catering','services.delivery'
  ] loop
    insert into public.veroxa_restaurant_truth_fields (
      restaurant_id, field_key, section, value_json, status, source,
      is_current, owner_confirmed_by, owner_confirmed_at, created_by,
      evidence_class
    ) values (
      restaurant_id, field_key, pg_catalog.split_part(field_key, '.', 1),
      pg_catalog.jsonb_build_object('text', 'rollback-only fixture'),
      'owner_confirmed', 'owner', true, client_id,
      pg_catalog.clock_timestamp(), client_id, 'development_proxy'
    );
  end loop;
  perform pg_catalog.set_config('session_replication_role', 'origin', true);
  select gate.profile_lock_recorded,
    gate.canonical_ready_proof_recorded,
    gate.connected_platform_workflow_available
  into profile_recorded, ready_recorded, workflow_available
  from veroxa_private.momo_team_platform_workflow_gate_v1(
    restaurant_id
  ) gate;
  if profile_recorded or ready_recorded or workflow_available
     or (select pg_catalog.count(*)
         from public.veroxa_restaurant_truth_fields field
         where field.restaurant_id = restaurant_id
           and field.is_current
           and field.status = 'owner_confirmed'
           and field.evidence_class = 'development_proxy') <> 18 then
    raise exception 'Development-proxy truth unlocked platform authority';
  end if;

  insert into veroxa_private.momo_client_owned_profile_locks_v1 (
    restaurant_id, completion_kind
  ) values (restaurant_id, 'migration_backfill');
  select gate.profile_lock_recorded,
    gate.canonical_ready_proof_recorded,
    gate.connected_platform_workflow_available
  into profile_recorded, ready_recorded, workflow_available
  from veroxa_private.momo_team_platform_workflow_gate_v1(
    restaurant_id
  ) gate;
  if not profile_recorded or ready_recorded or workflow_available then
    raise exception 'Profile-only platform gate state was not exact';
  end if;
  delete from veroxa_private.momo_client_owned_profile_locks_v1
  where momo_client_owned_profile_locks_v1.restaurant_id = restaurant_id;

  -- Forge every downstream row first. Without the original, rights, strict
  -- intake, assessment authority, association, and coordinator hashes this
  -- must not count as Ready proof.
  perform pg_catalog.set_config('session_replication_role', 'replica', true);
  insert into public.veroxa_momo_media_canonical_identities_v2 (
    id, restaurant_id, content_sha256, canonical_asset_id,
    canonical_verification_id
  ) values (
    identity_id, restaurant_id, source_hash, source_asset_id,
    intake_id
  );
  insert into public.veroxa_momo_media_asset_identity_links_v2 (
    id, restaurant_id, identity_id, asset_id, verification_id,
    canonical_asset_id, link_kind, content_sha256, rights_id,
    rights_attestation_sha256
  ) values (
    identity_link_id, restaurant_id, identity_id, source_asset_id,
    intake_id, source_asset_id, 'canonical', source_hash, rights_id,
    rights_hash
  );
  insert into public.veroxa_momo_media_asset_identity_links_v2 (
    id, restaurant_id, identity_id, asset_id, verification_id,
    canonical_asset_id, link_kind, content_sha256, rights_id,
    rights_attestation_sha256
  ) values (
    processing_identity_link_id, restaurant_id, identity_id,
    processing_asset_id, processing_verification_id, source_asset_id,
    'exact_duplicate', source_hash, processing_rights_id, rights_hash
  );
  insert into public.veroxa_momo_content_ai_runs (
    id, restaurant_id, source_asset_id, intake_verification_id,
    source_storage_path, source_storage_object_id,
    source_storage_object_version, source_mime_type, source_file_size,
    source_width, source_height, source_content_sha256, rights_id,
    rights_attestation_sha256, review_id, truth_snapshot,
    truth_snapshot_sha256, target_platforms, model, reasoning_effort,
    prompt_version, schema_version, validator_version, pricing_version,
    idempotency_hash, client_request_hash, request_hash, status,
    requested_by, requested_at, provider_called, provider_started_at,
    provider_response_id, reserved_microusd, accounted_microusd,
    accounting_basis, output_payload, output_canonical, output_sha256,
    validation_report, validation_canonical, validation_sha256,
    completed_at, reservation_lease_expires_at, decision_mode,
    automation_policy_version, automation_identity_id,
    automation_initiated_by, automation_retry_generation,
    preparation_contract_version, revision_generation
  ) values (
    content_run_id, restaurant_id, processing_asset_id,
    processing_verification_id, processing_path, processing_object_id,
    processing_version, 'image/jpeg', 12000,
    1000, 1000, source_hash, processing_rights_id, rights_hash, null,
    truth_snapshot, truth_hash,
    '["facebook","google_business","instagram"]'::jsonb,
    'gpt-5.6-sol', 'high', 'momo-content-package-2026-08-01-v4',
    'momo-content-package-v1',
    'momo-content-validator-2026-08-01-v4',
    'openai-gpt-5.6-sol-2026-08-01-v2', run_idempotency_hash,
    client_request_hash, run_request_hash, 'pending_review', team_id,
    registered_at - interval '2 minutes', true,
    registered_at - interval '1 minute',
    'resp_platform_gate_exact_0001', 6000000, 1,
    'conservative_reservation', '{}'::jsonb, '{}', empty_hash,
    '{}'::jsonb, '{}', empty_hash, registered_at,
    registered_at + interval '13 minutes', 'automation_policy_v2',
    'momo-upload-veroxa-ready-2026-08-02-v2', identity_id,
    client_id, 0, 'momo-veroxa-ready-2026-08-24-v4', 0
  );
  insert into public.veroxa_momo_media_ai_candidates (
    id, restaurant_id, source_asset_id, source_storage_path,
    source_storage_object_id, source_storage_object_version,
    source_mime_type, source_file_size, source_content_sha256,
    evidence_class, rights_id, rights_attestation_version,
    rights_attestation_sha256, review_id, goal, preset_key,
    intended_use, quality, output_width, output_height,
    output_mime_type, alt_text, model, prompt_version, pricing_version,
    idempotency_hash, request_hash, request_snapshot,
    processing_attestation_version, processing_attestation_text,
    processing_attestation_sha256, requested_by, reserved_microusd,
    accounted_microusd, accounting_basis, status, provider_called,
    provider_started_at, provider_request_id, storage_path,
    storage_object_id, storage_object_version, file_size,
    content_sha256, generated_at, workflow_mode, content_ai_run_id,
    workflow_reference_id
  ) values (
    candidate_id, restaurant_id, processing_asset_id, processing_path,
    processing_object_id, processing_version, 'image/jpeg', 12000,
    source_hash, 'real_owner', processing_rights_id,
    'momo-media-rights-v1', rights_hash, null,
    'professional_food_finish', 'instagram_square', 'instagram', 'high',
    2048, 2048, 'image/png',
    'Faithful enhanced food image for private Ready review.',
    'gpt-image-2', 'momo-media-ai-v2',
    'openai-gpt-image-2-2026-07-30-v2', image_idempotency_hash,
    image_request_hash, pg_catalog.jsonb_build_object(
      'schemaVersion', 4,
      'restaurantId', restaurant_id,
      'contentAiRunId', content_run_id,
      'workflowReferenceId', association_id,
      'sourceAssetId', processing_asset_id,
      'sourceContentSha256', source_hash,
      'sourceStorageObjectVersion', processing_version,
      'rightsId', processing_rights_id,
      'rightsAttestationSha256', rights_hash,
      'targetPlatforms',
        '["facebook","google_business","instagram"]'::jsonb,
      'revisionGeneration', 0,
      'revisionFeedbackSha256', null::text,
      'goal', 'professional_food_finish',
      'presetKey', 'instagram_square',
      'quality', 'high',
      'outputWidth', 2048,
      'outputHeight', 2048,
      'model', 'gpt-image-2',
      'promptVersion', 'momo-media-ai-v2',
      'externalWriteAllowed', false
    ),
    'momo-media-ai-processing-v3',
    'Veroxa may use the restaurant-authorized, rights-current private image to create one faithful enhancement for an immutable Ready package. The original is preserved, Team must inspect the exact enhanced bytes at Ready, and no provider account write, schedule, post, or other external action is authorized.',
    pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
      'Veroxa may use the restaurant-authorized, rights-current private image to create one faithful enhancement for an immutable Ready package. The original is preserved, Team must inspect the exact enhanced bytes at Ready, and no provider account write, schedule, post, or other external action is authorized.',
      'UTF8'
    ), 'sha256'), 'hex'), client_id, 20000000, 20000000,
    'conservative_reservation', 'pending_review', true,
    registered_at - interval '1 minute', 'image_platform_gate_0001',
    output_path, output_object_id, output_version, 4096, image_hash,
    registered_at, 'veroxa_ready_v4', content_run_id, association_id
  );
  insert into public.veroxa_momo_ready_packages_v2 (
    id, restaurant_id, content_ai_run_id, identity_id,
    canonical_asset_id, source_asset_id, intake_verification_id,
    rights_id, rights_attestation_sha256, truth_snapshot_sha256,
    source_storage_path, source_storage_object_id,
    source_storage_object_version, source_mime_type, source_file_size,
    source_width, source_height, source_content_sha256,
    output_payload, output_canonical, output_sha256,
    validation_report, validation_canonical, validation_sha256,
    decision_mode, policy_version, status
  ) values (
    ready_package_id, restaurant_id, content_run_id, identity_id,
    source_asset_id, processing_asset_id, processing_verification_id,
    processing_rights_id, rights_hash, truth_hash, processing_path,
    processing_object_id, processing_version,
    'image/jpeg', 12000, 1000, 1000, source_hash,
    '{}'::jsonb, '{}', empty_hash, '{}'::jsonb, '{}', empty_hash,
    'automation_policy_v2',
    'momo-upload-veroxa-ready-2026-08-02-v2', 'veroxa_ready'
  );
  insert into veroxa_private.momo_ready_images_v4 (
    id, restaurant_id, ready_package_id, content_ai_run_id,
    candidate_id, source_asset_id, storage_path, storage_object_id,
    storage_object_version, mime_type, file_size, width, height,
    content_sha256, revision_generation
  ) values (
    '77900000-0000-4000-8000-000000000009', restaurant_id,
    ready_package_id, content_run_id, candidate_id, processing_asset_id,
    output_path, output_object_id, output_version, 'image/png', 4096,
    2048, 2048, image_hash, 0
  );
  insert into storage.objects (
    id, bucket_id, name, owner, metadata, version, owner_id
  ) values (
    output_object_id, 'restaurant-media', output_path, client_id,
    '{"mimetype":"image/png","size":4096}'::jsonb,
    output_version, client_id::text
  );
  insert into public.veroxa_momo_ready_variants_v2 (
    id, restaurant_id, ready_package_id, platform, caption, hashtags,
    seo_phrases, alt_text, call_to_action, claim_ids, status
  ) values
    ('77900000-0000-4000-8000-000000000011', restaurant_id,
      ready_package_id, 'facebook', 'Momo food.', '[]', '[]',
      'Momo food.', '{}', '[]', 'veroxa_ready'),
    ('77900000-0000-4000-8000-000000000012', restaurant_id,
      ready_package_id, 'instagram', 'Momo food.', '[]', '[]',
      'Momo food.', '{}', '[]', 'veroxa_ready'),
    ('77900000-0000-4000-8000-000000000013', restaurant_id,
      ready_package_id, 'google_business', 'Momo food.', '[]', '[]',
      'Momo food.', '{}', '[]', 'veroxa_ready');
  perform pg_catalog.set_config('session_replication_role', 'origin', true);

  select gate.profile_lock_recorded,
    gate.canonical_ready_proof_recorded,
    gate.connected_platform_workflow_available
  into profile_recorded, ready_recorded, workflow_available
  from veroxa_private.momo_team_platform_workflow_gate_v1(
    restaurant_id
  ) gate;
  if profile_recorded or ready_recorded or workflow_available then
    raise exception 'Forged downstream-only rows satisfied the platform gate';
  end if;

  perform pg_catalog.set_config('session_replication_role', 'replica', true);
  insert into public.veroxa_media_assets (
    id, restaurant_id, storage_path, mime_type, file_size, uploaded_by,
    status, original_file_name, intake_notes, content_sha256, width, height
  ) values
    (
      source_asset_id, restaurant_id, source_path, 'image/jpeg', 12000,
      client_id, 'uploaded', 'momo-platform-gate.jpg',
      'Rollback-only exact platform-gate source.', source_hash, 1000, 1000
    ),
    (
      processing_asset_id, restaurant_id, processing_path, 'image/jpeg',
      12000, client_id, 'under_veroxa_review',
      'momo-platform-gate-processing.jpg',
      'Rollback-only exact processing identity.', source_hash, 1000, 1000
    );
  insert into public.veroxa_media_rights (
    id, restaurant_id, asset_id, rights_status, usage_scope, valid_from,
    expires_at, confirmed_by, confirmed_at, notes, evidence_class,
    attestation_version, attestation_text, attestation_sha256,
    team_private_assessment_only
  ) values (
    rights_id, restaurant_id, source_asset_id, 'confirmed',
    '["facebook","instagram","google_business"]'::jsonb,
    registered_at - interval '1 day', null, client_id, registered_at,
    'Rollback-only exact real-owner rights.', 'real_owner',
    'momo-media-rights-v1',
    'I confirm I own or have permission to provide this media for the selected Veroxa usage scopes.',
    rights_hash, false
  );
  insert into public.veroxa_media_rights (
    id, restaurant_id, asset_id, rights_status, usage_scope, valid_from,
    expires_at, confirmed_by, confirmed_at, notes, evidence_class,
    attestation_version, attestation_text, attestation_sha256,
    team_private_assessment_only
  ) values (
    processing_rights_id, restaurant_id, processing_asset_id, 'confirmed',
    '["facebook","instagram","google_business"]'::jsonb,
    registered_at - interval '1 day', null, client_id, registered_at,
    'Rollback-only canonical processing rights.', 'real_owner',
    'momo-media-rights-v1',
    'I confirm I own or have permission to provide this media for the selected Veroxa usage scopes.',
    rights_hash, false
  );
  insert into public.veroxa_media_upload_instructions_v1 (
    id, restaurant_id, asset_id, rights_id, requested_association,
    association_note, evidence_class, submitted_by
  ) values (
    instruction_id, restaurant_id, source_asset_id, rights_id,
    'represents_current_restaurant_offering',
    'Rollback-only current Momo offering.', 'real_owner', client_id
  );
  insert into storage.objects (
    id, bucket_id, name, owner, metadata, version, owner_id
  ) values
    (
      source_object_id, 'restaurant-media', source_path, client_id,
      '{"mimetype":"image/jpeg","size":12000}'::jsonb,
      source_version, client_id::text
    ),
    (
      processing_object_id, 'restaurant-media', processing_path, client_id,
      '{"mimetype":"image/jpeg","size":12000}'::jsonb,
      processing_version, client_id::text
    );
  insert into public.veroxa_private_media_assessment_intakes_v1 (
    id, restaurant_id, asset_id, storage_path, storage_object_id,
    storage_object_version, declared_mime_type, detected_mime_type,
    file_size, width, height, content_sha256, verifier_version,
    verification_snapshot, verification_canonical, verification_sha256,
    idempotency_hash, platform_ready, status, initiated_by
  ) values (
    intake_id, restaurant_id, source_asset_id, source_path,
    source_object_id, source_version, 'image/jpeg', 'image/jpeg', 12000,
    1000, 1000, source_hash,
    'veroxa-private-image-byte-verifier-2026-08-08-v1', '{}'::jsonb,
    '{}', empty_hash, repeat('5', 64), true, 'verified', client_id
  );
  insert into public.veroxa_momo_media_intake_verifications (
    id, restaurant_id, asset_id, storage_path, storage_object_id,
    storage_object_version, declared_mime_type, detected_mime_type,
    file_size, width, height, content_sha256, verifier_version,
    verification_snapshot, verification_canonical, verification_sha256,
    idempotency_hash, status, failure_codes, initiated_by
  ) values (
    intake_id, restaurant_id, source_asset_id, source_path,
    source_object_id, source_version, 'image/jpeg', 'image/jpeg', 12000,
    1000, 1000, source_hash,
    'momo-image-byte-verifier-2026-07-31-v1', verification_snapshot,
    verification_canonical, verification_hash, repeat('6', 64),
    'verified', '[]'::jsonb, client_id
  );
  insert into public.veroxa_momo_media_intake_verifications (
    id, restaurant_id, asset_id, storage_path, storage_object_id,
    storage_object_version, declared_mime_type, detected_mime_type,
    file_size, width, height, content_sha256, verifier_version,
    verification_snapshot, verification_canonical, verification_sha256,
    idempotency_hash, status, failure_codes, initiated_by
  ) values (
    processing_verification_id, restaurant_id, processing_asset_id,
    processing_path, processing_object_id, processing_version,
    'image/jpeg', 'image/jpeg', 12000, 1000, 1000, source_hash,
    'momo-image-byte-verifier-2026-07-31-v1',
    processing_verification_snapshot, processing_verification_canonical,
    processing_verification_hash, repeat('0', 64),
    'verified', '[]'::jsonb, client_id
  );
  insert into veroxa_private.media_upload_sessions_v1 (
    id, restaurant_id, created_by_actor_id, content_request_sha256,
    original_sha256, storage_path, declared_mime_type,
    declared_file_size, original_file_name, usage_scope, expires_on,
    requested_association, association_note, state,
    initiation_expires_at, observed_sha256, storage_object_id,
    storage_object_version, committed_at, asset_id, rights_id,
    instruction_id, ingestion_receipt_id, ingestion_correlation_id,
    registered_by_actor_id, registered_at, created_at
  ) values (
    upload_session_id, restaurant_id, client_id, upload_content_hash,
    source_hash, source_path, 'image/jpeg', 12000,
    'momo-platform-gate.jpg',
    '["facebook","instagram","google_business"]'::jsonb, null,
    'represents_current_restaurant_offering',
    'Rollback-only current Momo offering.', 'registered',
    registered_at + interval '10 minutes', source_hash,
    source_object_id, source_version, registered_at, source_asset_id,
    rights_id, instruction_id,
    '77900000-0000-4000-8000-000000000014',
    '77900000-0000-4000-8000-000000000015', client_id,
    registered_at, registered_at
  );
  insert into public.veroxa_private_media_assessments_v1 (
    id, restaurant_id, source_content_sha256, model, prompt_version,
    schema_version, request_hash, idempotency_hash, evidence_class,
    status, reserved_microusd, requested_by, requested_at,
    provider_called, provider_started_at, provider_response_id,
    output_payload, output_canonical, output_sha256,
    accounted_microusd, accounting_basis, completed_at
  ) values (
    assessment_id, restaurant_id, source_hash, 'gpt-5.6-sol',
    'veroxa-private-media-assessment-2026-08-08-v2',
    'veroxa-private-media-assessment-v1', assessment_request_hash,
    assessment_idempotency_hash, 'real_owner', 'completed', 1000000,
    client_id, registered_at - interval '2 minutes', true,
    registered_at - interval '1 minute',
    'resp_platform_assessment_0001', assessment_output,
    assessment_output_canonical, assessment_output_hash,
    1, 'conservative_reservation', registered_at
  );
  insert into public.veroxa_private_media_assessment_asset_links_v1 (
    id, restaurant_id, asset_id, intake_id, assessment_id,
    source_content_sha256, reused_from_assessment_id, evidence_class,
    linked_by
  ) values (
    assessment_link_id, restaurant_id, source_asset_id, intake_id,
    assessment_id, source_hash, null, 'real_owner', client_id
  );
  insert into public.veroxa_media_restaurant_associations_v1 (
    id, restaurant_id, asset_id, rights_id, source_content_sha256,
    association, note, evidence_class, recorded_by
  ) values (
    association_id, restaurant_id, source_asset_id, rights_id,
    source_hash, 'represents_current_restaurant_offering',
    'Rollback-only exact current-offering association.',
    'real_owner', client_id
  );
  insert into public.veroxa_momo_automation_advances_v2 (
    id, restaurant_id, identity_id, source_asset_id, actor_id,
    processing_asset_id, canonical_asset_id, intake_verification_id,
    content_ai_run_id, outcome, reason_codes, policy_version,
    idempotency_sha256
  ) values (
    advance_id, restaurant_id, identity_id, source_asset_id, client_id,
    processing_asset_id, source_asset_id, intake_id, content_run_id,
    'queued', '[]'::jsonb,
    'momo-upload-veroxa-ready-2026-08-02-v2',
    advance_idempotency_hash
  );
  update veroxa_private.momo_upload_ready_workflows_v1 workflow
  set processing_asset_id = processing_asset_id,
      source_content_sha256 = source_hash,
      workflow_idempotency_sha256 = workflow_idempotency_hash,
      assessment_request_hash = assessment_request_hash,
      assessment_idempotency_hash = assessment_idempotency_hash,
      assessment_id = assessment_id,
      association_id = association_id,
      content_ai_run_id = content_run_id,
      content_ai_request_hash = run_request_hash,
      image_candidate_id = candidate_id,
      image_request_hash = image_request_hash,
      image_idempotency_hash = image_idempotency_hash,
      ready_package_id = ready_package_id,
      stage = 'ready', state = 'completed',
      stage_attempt_count = 1, total_claim_count = 4,
      last_transition_at = registered_at,
      completed_at = registered_at,
      dead_lettered_at = null, next_attempt_at = null,
      lease_token = null, lease_expires_at = null
  where workflow.id = workflow_id;
  insert into veroxa_private.momo_upload_ready_workflow_events_v1 (
    id, workflow_id, restaurant_id, stage, event_kind,
    attempt_number, result_id, event_payload, event_idempotency_sha256
  ) values (
    workflow_event_id, workflow_id, restaurant_id, 'ready', 'completed',
    4, ready_package_id, pg_catalog.jsonb_build_object(
      'contentAiRunId', content_run_id,
      'imageCandidateId', candidate_id,
      'sourceContentSha256', source_hash,
      'externalWriteAllowed', false
    ), event_idempotency_hash
  );
  perform pg_catalog.set_config('session_replication_role', 'origin', true);

  select gate.profile_lock_recorded,
    gate.canonical_ready_proof_recorded,
    gate.connected_platform_workflow_available
  into profile_recorded, ready_recorded, workflow_available
  from veroxa_private.momo_team_platform_workflow_gate_v1(
    restaurant_id
  ) gate;
  if profile_recorded or not ready_recorded or workflow_available then
    raise exception 'Ready-only platform gate state was not exact';
  end if;

  insert into veroxa_private.momo_client_owned_profile_locks_v1 (
    restaurant_id, completion_kind
  ) values (restaurant_id, 'migration_backfill');
  select gate.profile_lock_recorded,
    gate.canonical_ready_proof_recorded,
    gate.connected_platform_workflow_available
  into profile_recorded, ready_recorded, workflow_available
  from veroxa_private.momo_team_platform_workflow_gate_v1(
    restaurant_id
  ) gate;
  if not profile_recorded or not ready_recorded or not workflow_available
     or not exists (
       select 1
       from public.veroxa_momo_media_asset_identity_links_v2 link
       where link.id = processing_identity_link_id
         and link.asset_id = processing_asset_id
         and link.canonical_asset_id = source_asset_id
         and link.link_kind = 'exact_duplicate'
     ) then
    raise exception
      'Exact noncanonical processing duplicate plus Ready did not open gate';
  end if;

  -- Every lineage authority below is independently binding. A forged actor,
  -- weak link, mismatched byte record, or incomplete package must close Ready.
  perform pg_catalog.set_config('session_replication_role', 'replica', true);
  update public.veroxa_momo_media_asset_identity_links_v2 link
  set rights_attestation_sha256 = repeat('2', 64)
  where link.id = processing_identity_link_id;
  perform pg_catalog.set_config('session_replication_role', 'origin', true);
  if (select gate.canonical_ready_proof_recorded
      from veroxa_private.momo_team_platform_workflow_gate_v1(
        restaurant_id
      ) gate) then
    raise exception 'Wrong processing identity link satisfied Ready proof';
  end if;
  perform pg_catalog.set_config('session_replication_role', 'replica', true);
  update public.veroxa_momo_media_asset_identity_links_v2 link
  set rights_attestation_sha256 = rights_hash
  where link.id = processing_identity_link_id;
  perform pg_catalog.set_config('session_replication_role', 'origin', true);
  perform pg_catalog.set_config('session_replication_role', 'replica', true);
  update public.veroxa_media_assets asset
  set uploaded_by = team_id where asset.id = source_asset_id;
  perform pg_catalog.set_config('session_replication_role', 'origin', true);
  if (select gate.canonical_ready_proof_recorded
      from veroxa_private.momo_team_platform_workflow_gate_v1(
        restaurant_id
      ) gate) then
    raise exception 'Wrong source uploader satisfied Ready proof';
  end if;
  perform pg_catalog.set_config('session_replication_role', 'replica', true);
  update public.veroxa_media_assets asset
  set uploaded_by = client_id where asset.id = source_asset_id;
  update public.veroxa_private_media_assessment_asset_links_v1 link
  set evidence_class = 'development_proxy'
  where link.id = assessment_link_id;
  perform pg_catalog.set_config('session_replication_role', 'origin', true);
  if (select gate.canonical_ready_proof_recorded
      from veroxa_private.momo_team_platform_workflow_gate_v1(
        restaurant_id
      ) gate) then
    raise exception 'Weak assessment-link evidence satisfied Ready proof';
  end if;
  perform pg_catalog.set_config('session_replication_role', 'replica', true);
  update public.veroxa_private_media_assessment_asset_links_v1 link
  set evidence_class = 'real_owner', linked_by = team_id
  where link.id = assessment_link_id;
  perform pg_catalog.set_config('session_replication_role', 'origin', true);
  if (select gate.canonical_ready_proof_recorded
      from veroxa_private.momo_team_platform_workflow_gate_v1(
        restaurant_id
      ) gate) then
    raise exception 'Wrong assessment linker satisfied Ready proof';
  end if;
  perform pg_catalog.set_config('session_replication_role', 'replica', true);
  update public.veroxa_private_media_assessment_asset_links_v1 link
  set linked_by = client_id where link.id = assessment_link_id;
  update public.veroxa_private_media_assessments_v1 assessment
  set requested_by = team_id where assessment.id = assessment_id;
  perform pg_catalog.set_config('session_replication_role', 'origin', true);
  if (select gate.canonical_ready_proof_recorded
      from veroxa_private.momo_team_platform_workflow_gate_v1(
        restaurant_id
      ) gate) then
    raise exception 'Wrong non-reuse assessment requester satisfied Ready';
  end if;
  perform pg_catalog.set_config('session_replication_role', 'replica', true);
  update public.veroxa_private_media_assessment_asset_links_v1 link
  set reused_from_assessment_id = assessment_id
  where link.id = assessment_link_id;
  update public.veroxa_private_media_assessments_v1 assessment
  set request_hash = repeat('0', 64),
      idempotency_hash = repeat('f', 64)
  where assessment.id = assessment_id;
  perform pg_catalog.set_config('session_replication_role', 'origin', true);
  if not (select gate.canonical_ready_proof_recorded
      from veroxa_private.momo_team_platform_workflow_gate_v1(
        restaurant_id
      ) gate) then
    raise exception 'Legitimate assessment reuse lost Ready proof';
  end if;
  perform pg_catalog.set_config('session_replication_role', 'replica', true);
  update public.veroxa_private_media_assessment_asset_links_v1 link
  set reused_from_assessment_id = null
  where link.id = assessment_link_id;
  update public.veroxa_private_media_assessments_v1 assessment
  set requested_by = client_id,
      request_hash = assessment_request_hash,
      idempotency_hash = assessment_idempotency_hash
  where assessment.id = assessment_id;
  update storage.objects object_record
  set metadata = '{"mimetype":"image/jpeg","size":11999}'::jsonb
  where object_record.id = source_object_id;
  perform pg_catalog.set_config('session_replication_role', 'origin', true);
  if (select gate.canonical_ready_proof_recorded
      from veroxa_private.momo_team_platform_workflow_gate_v1(
        restaurant_id
      ) gate) then
    raise exception 'Wrong original byte size satisfied Ready proof';
  end if;
  perform pg_catalog.set_config('session_replication_role', 'replica', true);
  update storage.objects object_record
  set metadata = '{"mimetype":"image/jpeg","size":12000}'::jsonb
  where object_record.id = source_object_id;
  update storage.objects object_record
  set metadata = '{"mimetype":"image/png","size":4095}'::jsonb
  where object_record.id = output_object_id;
  perform pg_catalog.set_config('session_replication_role', 'origin', true);
  if (select gate.canonical_ready_proof_recorded
      from veroxa_private.momo_team_platform_workflow_gate_v1(
        restaurant_id
      ) gate) then
    raise exception 'Wrong enhanced byte size satisfied Ready proof';
  end if;
  perform pg_catalog.set_config('session_replication_role', 'replica', true);
  update storage.objects object_record
  set metadata = '{"mimetype":"image/png","size":4096}'::jsonb
  where object_record.id = output_object_id;
  update public.veroxa_momo_media_ai_candidates candidate
  set content_sha256 = repeat('1', 64)
  where candidate.id = candidate_id;
  perform pg_catalog.set_config('session_replication_role', 'origin', true);
  if (select gate.canonical_ready_proof_recorded
      from veroxa_private.momo_team_platform_workflow_gate_v1(
        restaurant_id
      ) gate) then
    raise exception 'Mismatched enhanced hash satisfied Ready proof';
  end if;
  perform pg_catalog.set_config('session_replication_role', 'replica', true);
  update public.veroxa_momo_media_ai_candidates candidate
  set content_sha256 = image_hash where candidate.id = candidate_id;
  delete from public.veroxa_momo_ready_variants_v2 variant
  where variant.id = '77900000-0000-4000-8000-000000000013'::uuid;
  perform pg_catalog.set_config('session_replication_role', 'origin', true);
  if (select gate.canonical_ready_proof_recorded
      from veroxa_private.momo_team_platform_workflow_gate_v1(
        restaurant_id
      ) gate) then
    raise exception 'Incomplete three-platform package satisfied Ready proof';
  end if;
  perform pg_catalog.set_config('session_replication_role', 'replica', true);
  insert into public.veroxa_momo_ready_variants_v2 (
    id, restaurant_id, ready_package_id, platform, caption, hashtags,
    seo_phrases, alt_text, call_to_action, claim_ids, status
  ) values (
    '77900000-0000-4000-8000-000000000013', restaurant_id,
    ready_package_id, 'google_business', 'Momo food.', '[]', '[]',
    'Momo food.', '{}', '[]', 'veroxa_ready'
  );

  -- The durable profile marker and completed automatic proof are historical.
  -- Later truth revision, Team rejection, and source discard cannot rewrite
  -- the fact that the exact upload reached Ready automatically.
  update public.veroxa_restaurant_truth_fields field
  set value_json = '{"text":"later owner revision"}'::jsonb,
      evidence_class = 'real_owner',
      updated_at = registered_at + interval '1 hour'
  where field.restaurant_id = restaurant_id
    and field.field_key = 'identity.display_name';
  update public.veroxa_momo_content_ai_runs run
  set status = 'rejected', team_decided_by = team_id,
      team_decided_at = registered_at + interval '2 hours',
      decision_notes = 'Team rejected later use of this exact Ready output.'
  where run.id = content_run_id;
  insert into public.veroxa_momo_ready_disposition_events_v1 (
    id, restaurant_id, ready_package_id, output_sha256,
    source_content_sha256, disposition, note, attestation, recorded_by
  ) values (
    discard_event_id, restaurant_id, ready_package_id, empty_hash,
    source_hash, 'discarded',
    'Team later discarded these exact source bytes.',
    '{"teamReviewed":true,"noExternalWriteAuthorized":true,"decisionIsFinalForThisMedia":true}'::jsonb,
    team_id
  );
  perform pg_catalog.set_config('session_replication_role', 'origin', true);

  select gate.profile_lock_recorded,
    gate.canonical_ready_proof_recorded,
    gate.connected_platform_workflow_available
  into profile_recorded, ready_recorded, workflow_available
  from veroxa_private.momo_team_platform_workflow_gate_v1(
    restaurant_id
  ) gate;
  if not profile_recorded or not ready_recorded or not workflow_available
     or not veroxa_private.momo_source_media_discarded_v1(
       restaurant_id, source_hash
     ) then
    raise exception 'Later revision/reject/discard erased historical proof';
  end if;
end $$;
$platform_gate_exact_proof$, 'platform work opens only for a durable owner profile plus the exact automatic upload-to-Ready lineage and stays historically proven after later rejection or discard');

select lives_ok($platform_gate_authorization_and_delegation$
do $$
#variable_conflict use_variable
declare
  restaurant_id constant uuid :=
    '75000000-0000-4000-8000-000000000001';
  other_restaurant_id constant uuid :=
    '75000000-0000-4000-8000-000000000002';
  team_id constant uuid :=
    '75100000-0000-4000-8000-000000000001';
  client_id constant uuid :=
    '75100000-0000-4000-8000-000000000002';
  presence_id constant uuid :=
    '77800000-0000-4000-8000-000000000001';
  changes_presence_id constant uuid :=
    '77800000-0000-4000-8000-000000000006';
  rejected_consent_id constant uuid :=
    '77800000-0000-4000-8000-000000000002';
  rejected_confirmation_id constant uuid :=
    '77800000-0000-4000-8000-000000000003';
  deferred_message constant text :=
    'momo_connected_platform_workflow_deferred_until_ready_v1';
  relation_name text;
  relation_hash text;
  before_hashes jsonb := '{}'::jsonb;
  after_hashes jsonb := '{}'::jsonb;
  gate_record record;
  access_consent_id uuid;
  submitted_confirmation_id uuid;
begin
  -- Hash every authoritative input to the gate, invoke its public Team RPC,
  -- and prove that the decision itself is a pure read.
  foreach relation_name in array array[
    'public.veroxa_media_assets',
    'public.veroxa_media_rights',
    'public.veroxa_media_upload_instructions_v1',
    'public.veroxa_private_media_assessment_intakes_v1',
    'public.veroxa_momo_media_intake_verifications',
    'veroxa_private.media_upload_sessions_v1',
    'public.veroxa_private_media_assessments_v1',
    'public.veroxa_private_media_assessment_asset_links_v1',
    'public.veroxa_media_restaurant_associations_v1',
    'public.veroxa_momo_content_ai_runs',
    'public.veroxa_momo_automation_advances_v2',
    'public.veroxa_momo_media_asset_identity_links_v2',
    'public.veroxa_momo_media_canonical_identities_v2',
    'public.veroxa_momo_ready_packages_v2',
    'veroxa_private.momo_ready_images_v4',
    'public.veroxa_momo_media_ai_candidates',
    'veroxa_private.momo_upload_ready_workflows_v1',
    'veroxa_private.momo_upload_ready_workflow_events_v1',
    'public.veroxa_momo_ready_variants_v2',
    'veroxa_private.momo_client_owned_profile_locks_v1'
  ] loop
    execute pg_catalog.format(
      'select pg_catalog.md5(coalesce(' ||
      'pg_catalog.string_agg(pg_catalog.row_to_json(row_record)::text, ' ||
      ''''' order by pg_catalog.row_to_json(row_record)::text), '''')) ' ||
      'from %s row_record', relation_name
    ) into relation_hash;
    before_hashes := before_hashes ||
      pg_catalog.jsonb_build_object(relation_name, relation_hash);
  end loop;

  perform pg_catalog.set_config(
    'request.jwt.claims', pg_catalog.jsonb_build_object(
      'sub', team_id::text, 'role', 'authenticated'
    )::text, true
  );
  perform pg_catalog.set_config('request.jwt.claim.sub', team_id::text, true);
  execute 'set local role authenticated';
  select gate.* into gate_record
  from public.veroxa_momo_team_platform_workflow_gate_v1(
    restaurant_id
  ) gate;
  if not gate_record.profile_lock_recorded
     or not gate_record.canonical_ready_proof_recorded
     or not gate_record.connected_platform_workflow_available then
    raise exception 'Authorized Team did not receive the exact open gate';
  end if;
  begin
    perform *
    from public.veroxa_momo_team_platform_workflow_gate_v1(
      other_restaurant_id
    );
    raise exception 'Team crossed the platform-gate tenant boundary';
  exception when insufficient_privilege then
    if sqlerrm <> 'active_momo_team_required' then raise; end if;
  end;
  execute 'reset role';

  foreach relation_name in array array[
    'public.veroxa_media_assets',
    'public.veroxa_media_rights',
    'public.veroxa_media_upload_instructions_v1',
    'public.veroxa_private_media_assessment_intakes_v1',
    'public.veroxa_momo_media_intake_verifications',
    'veroxa_private.media_upload_sessions_v1',
    'public.veroxa_private_media_assessments_v1',
    'public.veroxa_private_media_assessment_asset_links_v1',
    'public.veroxa_media_restaurant_associations_v1',
    'public.veroxa_momo_content_ai_runs',
    'public.veroxa_momo_automation_advances_v2',
    'public.veroxa_momo_media_asset_identity_links_v2',
    'public.veroxa_momo_media_canonical_identities_v2',
    'public.veroxa_momo_ready_packages_v2',
    'veroxa_private.momo_ready_images_v4',
    'public.veroxa_momo_media_ai_candidates',
    'veroxa_private.momo_upload_ready_workflows_v1',
    'veroxa_private.momo_upload_ready_workflow_events_v1',
    'public.veroxa_momo_ready_variants_v2',
    'veroxa_private.momo_client_owned_profile_locks_v1'
  ] loop
    execute pg_catalog.format(
      'select pg_catalog.md5(coalesce(' ||
      'pg_catalog.string_agg(pg_catalog.row_to_json(row_record)::text, ' ||
      ''''' order by pg_catalog.row_to_json(row_record)::text), '''')) ' ||
      'from %s row_record', relation_name
    ) into relation_hash;
    after_hashes := after_hashes ||
      pg_catalog.jsonb_build_object(relation_name, relation_hash);
  end loop;
  if after_hashes is distinct from before_hashes then
    raise exception 'Public platform gate mutated authoritative evidence';
  end if;

  perform pg_catalog.set_config(
    'request.jwt.claims', pg_catalog.jsonb_build_object(
      'sub', client_id::text, 'role', 'authenticated'
    )::text, true
  );
  perform pg_catalog.set_config('request.jwt.claim.sub', client_id::text, true);
  execute 'set local role authenticated';
  begin
    perform *
    from public.veroxa_momo_team_platform_workflow_gate_v1(
      restaurant_id
    );
    raise exception 'Client crossed into the Team platform gate';
  exception when insufficient_privilege then
    if sqlerrm <> 'active_momo_team_required' then raise; end if;
  end;
  execute 'reset role';

  perform pg_catalog.set_config('request.jwt.claims', '{}'::text, true);
  perform pg_catalog.set_config('request.jwt.claim.sub', '', true);
  execute 'set local role anon';
  begin
    perform *
    from public.veroxa_momo_team_platform_workflow_gate_v1(
      restaurant_id
    );
    raise exception 'Anonymous role called the Team platform gate';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';

  execute 'set local role service_role';
  begin
    perform *
    from public.veroxa_momo_team_platform_workflow_gate_v1(
      restaurant_id
    );
    raise exception 'Service role called the Team platform gate';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';

  -- Once both historical proofs exist, each of the eight public entry points
  -- must get beyond the new boundary and delegate to its private predecessor.
  -- Downstream validation failures are acceptable here; the new deferral is
  -- not, and every successful operation remains internal and non-publishing.
  perform pg_catalog.set_config(
    'request.jwt.claims', pg_catalog.jsonb_build_object(
      'sub', team_id::text, 'role', 'authenticated'
    )::text, true
  );
  perform pg_catalog.set_config('request.jwt.claim.sub', team_id::text, true);
  execute 'set local role authenticated';
  begin
    perform * from public.veroxa_provider_preflight_v1(
      restaurant_id, 'meta', 'facebook_publish'
    );
  exception when others then
    if sqlstate = '55000' and sqlerrm = deferred_message then
      raise exception 'Provider preflight did not delegate post-Ready';
    end if;
  end;
  begin
    perform * from public.veroxa_run_momo_preconnection_gate_v1(
      restaurant_id
    );
  exception when others then
    if sqlstate = '55000' and sqlerrm = deferred_message then
      raise exception 'Preconnection gate did not delegate post-Ready';
    end if;
  end;
  begin
    perform public.veroxa_update_momo_presence_v1(
      restaurant_id, '77900000-0000-4000-8000-000000000099',
      'https://example.com/', 'connected', 'unverified',
      'Post-Ready delegation probe.', null
    );
  exception when others then
    if sqlstate = '55000' and sqlerrm = deferred_message then
      raise exception 'Presence update did not delegate post-Ready';
    end if;
  end;
  begin
    access_consent_id := public.veroxa_request_momo_action_consent_v1(
      restaurant_id, 'access_connection',
      'platform_gate_postproof_access_v1',
      'Rollback-only internal access request after exact Ready proof.',
      '{"target":"Facebook","operation":"Add separate manager","batchSize":1}'::jsonb,
      pg_catalog.clock_timestamp() + interval '1 day'
    );
  exception when others then
    if sqlstate = '55000' and sqlerrm = deferred_message then
      raise exception 'Access consent request did not delegate post-Ready';
    end if;
  end;
  begin
    perform public.veroxa_validate_momo_action_consent_v1(
      restaurant_id, coalesce(
        access_consent_id,
        '77900000-0000-4000-8000-000000000098'::uuid
      ), 'access_connection', 'platform_gate_postproof_access_v1',
      '{"target":"Facebook","operation":"Add separate manager","batchSize":1}'::jsonb
    );
  exception when others then
    if sqlstate = '55000' and sqlerrm = deferred_message then
      raise exception 'Access consent validation did not delegate post-Ready';
    end if;
  end;
  begin
    perform * from public.veroxa_apply_confirmation_v1(
      rejected_confirmation_id, 'approved', null,
      'Post-Ready predecessor state validation probe.'
    );
  exception when others then
    if sqlstate = '55000' and sqlerrm = deferred_message then
      raise exception 'Presence apply did not delegate post-Ready';
    end if;
  end;
  execute 'reset role';

  perform pg_catalog.set_config(
    'request.jwt.claims', pg_catalog.jsonb_build_object(
      'sub', client_id::text, 'role', 'authenticated'
    )::text, true
  );
  perform pg_catalog.set_config('request.jwt.claim.sub', client_id::text, true);
  execute 'set local role authenticated';
  begin
    perform public.veroxa_decide_momo_action_consent_v1(
      rejected_consent_id, 'approved',
      'Post-Ready predecessor state validation probe.'
    );
  exception when others then
    if sqlstate = '55000' and sqlerrm = deferred_message then
      raise exception 'Access consent decision did not delegate post-Ready';
    end if;
  end;
  begin
    submitted_confirmation_id :=
      public.veroxa_submit_momo_confirmation_v1(
        restaurant_id, 'presence_profile', changes_presence_id, 'presence',
        'needs_help', null,
        'Rollback-only post-Ready confirmation delegation probe.'
      );
  exception when others then
    if sqlstate = '55000' and sqlerrm = deferred_message then
      raise exception 'Presence confirmation did not delegate post-Ready';
    end if;
  end;
  execute 'reset role';

  if access_consent_id is null or submitted_confirmation_id is null then
    raise exception 'Post-Ready public wrappers did not reach predecessors';
  end if;
end $$;
$platform_gate_authorization_and_delegation$, 'the platform gate is read-only and exact-Team-only, and all eight wrapped paths delegate after proof without opening any external write');

select lives_ok($bounded_history$
do $$
declare
  restaurant_id constant uuid :=
    '75000000-0000-4000-8000-000000000001';
  client_id constant uuid :=
    '75100000-0000-4000-8000-000000000002';
  history_anchor timestamptz :=
    pg_catalog.clock_timestamp() + interval '1 day';
  row_count integer;
  active_count integer;
  ready_count integer;
begin
  perform pg_catalog.set_config('session_replication_role', 'replica', true);
  insert into veroxa_private.momo_upload_ready_workflows_v1 (
    id, restaurant_id, asset_id, processing_asset_id, rights_id,
    instruction_id, intake_id, upload_session_id, actor_id,
    source_content_sha256, workflow_idempotency_sha256,
    assessment_request_hash, assessment_idempotency_hash,
    assessment_id, association_id, content_ai_run_id, image_candidate_id,
    ready_package_id, stage, state, stage_attempt_count, total_claim_count,
    next_attempt_at, last_failure_stage, last_failure_code,
    last_transition_at, completed_at, dead_lettered_at
  )
  select
    ('76000000-0000-4000-8001-' ||
      pg_catalog.lpad(series_value::text, 12, '0'))::uuid,
    restaurant_id,
    ('76000000-0000-4000-8002-' ||
      pg_catalog.lpad(series_value::text, 12, '0'))::uuid,
    ('76000000-0000-4000-8003-' ||
      pg_catalog.lpad(series_value::text, 12, '0'))::uuid,
    ('76000000-0000-4000-8004-' ||
      pg_catalog.lpad(series_value::text, 12, '0'))::uuid,
    ('76000000-0000-4000-8005-' ||
      pg_catalog.lpad(series_value::text, 12, '0'))::uuid,
    ('76000000-0000-4000-8006-' ||
      pg_catalog.lpad(series_value::text, 12, '0'))::uuid,
    ('76000000-0000-4000-8007-' ||
      pg_catalog.lpad(series_value::text, 12, '0'))::uuid,
    client_id,
    pg_catalog.lpad(pg_catalog.to_hex(100000 + series_value), 64, '0'),
    pg_catalog.lpad(pg_catalog.to_hex(200000 + series_value), 64, '0'),
    pg_catalog.lpad(pg_catalog.to_hex(300000 + series_value), 64, '0'),
    pg_catalog.lpad(pg_catalog.to_hex(400000 + series_value), 64, '0'),
    ('76000000-0000-4000-8008-' ||
      pg_catalog.lpad(series_value::text, 12, '0'))::uuid,
    ('76000000-0000-4000-8009-' ||
      pg_catalog.lpad(series_value::text, 12, '0'))::uuid,
    ('76000000-0000-4000-8010-' ||
      pg_catalog.lpad(series_value::text, 12, '0'))::uuid,
    ('76000000-0000-4000-8011-' ||
      pg_catalog.lpad(series_value::text, 12, '0'))::uuid,
    ('76000000-0000-4000-8012-' ||
      pg_catalog.lpad(series_value::text, 12, '0'))::uuid,
    'ready', 'completed', 1, 4, null, null, null,
    history_anchor + series_value * interval '1 second',
    history_anchor + series_value * interval '1 second',
    null
  from pg_catalog.generate_series(1, 101) series_value;
  perform pg_catalog.set_config('session_replication_role', 'origin', true);

  perform pg_catalog.set_config(
    'request.jwt.claims', pg_catalog.jsonb_build_object(
      'sub', client_id::text, 'role', 'authenticated'
    )::text, true
  );
  perform pg_catalog.set_config('request.jwt.claim.sub', client_id::text, true);
  execute 'set local role authenticated';
  select pg_catalog.count(*),
    pg_catalog.count(*) filter (
      where preparation_status <> 'ready'
    ),
    pg_catalog.count(*) filter (
      where preparation_status = 'ready'
    )
  into row_count, active_count, ready_count
  from public.veroxa_momo_client_upload_ready_status_v1(restaurant_id);
  if row_count <> 100 or active_count <> 3 or ready_count <> 97
     or not exists (
       select 1
       from public.veroxa_momo_client_upload_ready_status_v1(restaurant_id)
       where asset_id =
         '76000000-0000-4000-8002-000000000101'::uuid
         and preparation_status = 'ready'
     )
     or exists (
       select 1
       from public.veroxa_momo_client_upload_ready_status_v1(restaurant_id)
       where asset_id in (
         '76000000-0000-4000-8002-000000000001'::uuid,
         '75200000-0000-4000-8000-000000000004'::uuid
       )
     ) then
    raise exception 'Client projection omitted active truth or kept stale history';
  end if;
  execute 'reset role';
end $$;
$bounded_history$, 'Client projection keeps every active workflow and only the newest completed rows after lifetime history exceeds 100');

select lives_ok($read_only$
do $$
declare
  restaurant_id constant uuid :=
    '75000000-0000-4000-8000-000000000001';
  team_id constant uuid :=
    '75100000-0000-4000-8000-000000000001';
  client_id constant uuid :=
    '75100000-0000-4000-8000-000000000002';
  before_workflows text;
  after_workflows text;
  before_events integer;
  after_events integer;
  before_provider_reviews text;
  after_provider_reviews text;
begin
  select pg_catalog.md5(pg_catalog.string_agg(
    pg_catalog.row_to_json(workflow)::text, '' order by workflow.id
  )) into before_workflows
  from veroxa_private.momo_upload_ready_workflows_v1 workflow;
  select count(*) into before_events
  from veroxa_private.momo_upload_ready_workflow_events_v1;
  select pg_catalog.md5(pg_catalog.string_agg(
    pg_catalog.row_to_json(provider_review)::text, ''
    order by provider_review.workflow_id
  )) into before_provider_reviews
  from veroxa_private.momo_upload_ready_provider_reviews_v1 provider_review;

  perform pg_catalog.set_config(
    'request.jwt.claims', pg_catalog.jsonb_build_object(
      'sub', team_id::text, 'role', 'authenticated'
    )::text, true
  );
  perform pg_catalog.set_config('request.jwt.claim.sub', team_id::text, true);
  execute 'set local role authenticated';
  perform *
  from public.veroxa_momo_team_upload_ready_monitor_v1(restaurant_id);
  execute 'reset role';

  perform pg_catalog.set_config(
    'request.jwt.claims', pg_catalog.jsonb_build_object(
      'sub', client_id::text, 'role', 'authenticated'
    )::text, true
  );
  perform pg_catalog.set_config('request.jwt.claim.sub', client_id::text, true);
  execute 'set local role authenticated';
  perform *
  from public.veroxa_momo_client_upload_ready_status_v1(restaurant_id);
  execute 'reset role';

  select pg_catalog.md5(pg_catalog.string_agg(
    pg_catalog.row_to_json(workflow)::text, '' order by workflow.id
  )) into after_workflows
  from veroxa_private.momo_upload_ready_workflows_v1 workflow;
  select count(*) into after_events
  from veroxa_private.momo_upload_ready_workflow_events_v1;
  select pg_catalog.md5(pg_catalog.string_agg(
    pg_catalog.row_to_json(provider_review)::text, ''
    order by provider_review.workflow_id
  )) into after_provider_reviews
  from veroxa_private.momo_upload_ready_provider_reviews_v1 provider_review;
  if after_workflows is distinct from before_workflows
     or after_events is distinct from before_events
     or after_provider_reviews is distinct from before_provider_reviews then
    raise exception 'Read-only status RPC mutated coordinator evidence';
  end if;
end $$;
$read_only$, 'status RPC reads do not mutate workflow or event evidence');

select lives_ok($active_capacity$
do $$
declare
  restaurant_id constant uuid :=
    '75000000-0000-4000-8000-000000000001';
  client_id constant uuid :=
    '75100000-0000-4000-8000-000000000002';
  row_count integer;
begin
  perform pg_catalog.set_config('session_replication_role', 'replica', true);
  insert into veroxa_private.momo_upload_ready_workflows_v1 (
    id, restaurant_id, asset_id, rights_id, instruction_id, intake_id,
    upload_session_id, actor_id, source_content_sha256,
    workflow_idempotency_sha256, assessment_request_hash,
    assessment_idempotency_hash, stage, state, last_transition_at
  )
  select
    ('77000000-0000-4000-8101-' ||
      pg_catalog.lpad(series_value::text, 12, '0'))::uuid,
    restaurant_id,
    ('77000000-0000-4000-8102-' ||
      pg_catalog.lpad(series_value::text, 12, '0'))::uuid,
    ('77000000-0000-4000-8103-' ||
      pg_catalog.lpad(series_value::text, 12, '0'))::uuid,
    ('77000000-0000-4000-8104-' ||
      pg_catalog.lpad(series_value::text, 12, '0'))::uuid,
    ('77000000-0000-4000-8105-' ||
      pg_catalog.lpad(series_value::text, 12, '0'))::uuid,
    ('77000000-0000-4000-8106-' ||
      pg_catalog.lpad(series_value::text, 12, '0'))::uuid,
    client_id,
    pg_catalog.lpad(pg_catalog.to_hex(500000 + series_value), 64, '0'),
    pg_catalog.lpad(pg_catalog.to_hex(600000 + series_value), 64, '0'),
    pg_catalog.lpad(pg_catalog.to_hex(700000 + series_value), 64, '0'),
    pg_catalog.lpad(pg_catalog.to_hex(800000 + series_value), 64, '0'),
    'assessment', 'pending', pg_catalog.clock_timestamp()
  from pg_catalog.generate_series(1, 98) series_value;
  perform pg_catalog.set_config('session_replication_role', 'origin', true);

  perform pg_catalog.set_config(
    'request.jwt.claims', pg_catalog.jsonb_build_object(
      'sub', client_id::text, 'role', 'authenticated'
    )::text, true
  );
  perform pg_catalog.set_config('request.jwt.claim.sub', client_id::text, true);
  execute 'set local role authenticated';
  select pg_catalog.count(*) into row_count
  from public.veroxa_momo_client_upload_ready_status_v1(restaurant_id);
  if row_count <> 101
     or exists (
       select 1
       from public.veroxa_momo_client_upload_ready_status_v1(restaurant_id)
       where preparation_status = 'ready'
     ) then
    raise exception 'Client bridge did not retain the 101st active sentinel';
  end if;
  execute 'reset role';
end $$;
$active_capacity$, 'Client projection returns the 101st active sentinel for strict parser rejection instead of truncating current truth');

select * from finish();
rollback;
