-- Catalog/evidence contract for the durable, server-owned Client upload to
-- Veroxa Ready coordinator. No provider or connected-platform call is made.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

select lives_ok($private_tables$
do $$
declare
  relation_name text;
begin
  foreach relation_name in array array[
    'momo_upload_ready_workflows_v1',
    'momo_upload_ready_workflow_events_v1',
    'momo_upload_ready_wake_nonces_v1',
    'momo_upload_ready_provider_reviews_v1'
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
      raise exception 'upload Ready private table posture mismatch: %',
        relation_name;
    end if;
  end loop;
end $$;
$private_tables$, 'workflow, event, and nonce evidence is private with forced RLS');

select lives_ok($service_rpc_acl$
do $$
declare
  function_name text;
  function_record record;
  output_names text[];
  expected_output_names text[];
begin
  foreach function_name in array array[
    'public.veroxa_finalize_supported_media_and_enqueue_v2(uuid,uuid,uuid,text,text,bigint,integer,integer,text,jsonb,text,text,text,uuid)',
    'public.veroxa_claim_momo_upload_ready_workflow_v1(uuid,bigint,uuid)',
    'public.veroxa_associate_and_advance_momo_upload_ready_v1(uuid,uuid)',
    'public.veroxa_reserve_initial_momo_ready_image_v1(uuid,uuid)',
    'public.veroxa_complete_momo_upload_ready_workflow_stage_v1(uuid,uuid,text,uuid)',
    'public.veroxa_fail_momo_upload_ready_workflow_v1(uuid,uuid,text,text,boolean)'
  ] loop
    select procedure.prosecdef, procedure.proconfig
    into function_record
    from pg_catalog.pg_proc procedure
    where procedure.oid = to_regprocedure(function_name);
    if not found or not function_record.prosecdef
       or not ('search_path=""' = any(
         coalesce(function_record.proconfig, '{}'::text[])
       ))
       or pg_catalog.has_function_privilege(
         'anon', function_name, 'execute'
       )
       or pg_catalog.has_function_privilege(
         'authenticated', function_name, 'execute'
       )
       or not pg_catalog.has_function_privilege(
         'service_role', function_name, 'execute'
       ) then
      raise exception 'service-only upload Ready RPC posture mismatch: %',
        function_name;
    end if;
  end loop;

  foreach function_name in array array[
    'public.veroxa_finalize_supported_media_and_enqueue_v2(uuid,uuid,uuid,text,text,bigint,integer,integer,text,jsonb,text,text,text,uuid)',
    'public.veroxa_claim_momo_upload_ready_workflow_v1(uuid,bigint,uuid)',
    'public.veroxa_associate_and_advance_momo_upload_ready_v1(uuid,uuid)',
    'public.veroxa_reserve_initial_momo_ready_image_v1(uuid,uuid)',
    'public.veroxa_complete_momo_upload_ready_workflow_stage_v1(uuid,uuid,text,uuid)',
    'public.veroxa_fail_momo_upload_ready_workflow_v1(uuid,uuid,text,text,boolean)'
  ] loop
    expected_output_names := case function_name
      when 'public.veroxa_finalize_supported_media_and_enqueue_v2(uuid,uuid,uuid,text,text,bigint,integer,integer,text,jsonb,text,text,text,uuid)'
        then array[
          'intake_id','asset_id','platform_ready','workflow_id',
          'workflow_state','workflow_stage','external_write_allowed'
        ]::text[]
      when 'public.veroxa_claim_momo_upload_ready_workflow_v1(uuid,bigint,uuid)'
        then array[
          'workflow_id','workflow_state','workflow_stage','restaurant_id',
          'asset_id','processing_asset_id','rights_id','instruction_id',
          'intake_id','actor_id','source_storage_path',
          'source_storage_object_id','source_storage_object_version',
          'source_mime_type','source_file_size','source_width','source_height',
          'source_content_sha256','assessment_request_hash',
          'assessment_idempotency_hash','assessment_id','association_id',
          'content_ai_run_id','content_ai_request_hash','image_candidate_id',
          'image_request_hash','image_idempotency_hash','ready_package_id',
          'lease_token','stage_attempt_count','external_write_allowed'
        ]::text[]
      when 'public.veroxa_reserve_initial_momo_ready_image_v1(uuid,uuid)'
        then array[
          'candidate_id','candidate_status','source_storage_path',
          'source_mime_type','source_file_size','source_content_sha256',
          'output_width','output_height','intended_use','evidence_class',
          'reserved_microusd','content_ai_run_id','workflow_reference_id',
          'revision_feedback','request_hash','idempotency_hash','actor_id',
          'external_write_allowed'
        ]::text[]
      else array[
        'workflow_id','workflow_state','workflow_stage','assessment_id',
        'association_id','content_ai_run_id','processing_asset_id',
        'content_ai_request_hash','image_candidate_id','ready_package_id',
        'next_attempt_at','external_write_allowed'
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
      raise exception 'upload Ready RPC output contract mismatch: % (% != %)',
        function_name, output_names, expected_output_names;
    end if;
  end loop;
end $$;
$service_rpc_acl$, 'service-only coordinator RPCs expose exact worker-safe result contracts');

select lives_ok($human_acl$
do $$
declare
  held_function text;
  legacy_begin_source text;
  supported_begin_source text;
  begin_predecessor_source text;
  revision_source text;
  revision_finalize_source text;
begin
  if not pg_catalog.has_function_privilege(
       'authenticated',
       'public.veroxa_begin_media_upload_v1(uuid,uuid,text,text,bigint,text,jsonb,jsonb,date,text,text)',
       'execute'
     )
     or not pg_catalog.has_function_privilege(
       'authenticated',
       'public.veroxa_begin_supported_media_upload_v2(uuid,uuid,text,text,bigint,text,jsonb,jsonb,date,text,text)',
       'execute'
     ) then
    raise exception 'supported Client begin boundary mismatch';
  end if;
  foreach held_function in array array[
    'public.veroxa_register_team_private_media_v1(uuid,text,text,bigint,text,text,jsonb,date)',
    'public.veroxa_apply_momo_media_upload_instruction_v1(uuid,uuid)',
    'public.veroxa_record_media_restaurant_association_v1(uuid,uuid,uuid,text,text,text)',
    'veroxa_private.veroxa_begin_media_upload_pre_durable_ready_v1(uuid,uuid,text,text,bigint,text,jsonb,jsonb,date,text,text)',
    'veroxa_private.veroxa_finalize_private_media_assessment_intake_pre_durable_ready_v1(uuid,uuid,uuid,text,text,bigint,integer,integer,text,jsonb,text,text,text,uuid)',
    'veroxa_private.veroxa_reserve_momo_ready_image_pre_upload_coordinator_v4(uuid,uuid,uuid,text,text,text,text,text,text,text)',
    'veroxa_private.veroxa_finalize_momo_ready_image_pre_upload_coordinator_v4(uuid)'
  ] loop
    if to_regprocedure(held_function) is null
       or pg_catalog.has_function_privilege(
         'anon', held_function, 'execute'
       )
       or pg_catalog.has_function_privilege(
         'authenticated', held_function, 'execute'
       )
       or pg_catalog.has_function_privilege(
         'service_role', held_function, 'execute'
       ) then
      raise exception 'pre-Ready human mutation path is not held: %',
        held_function;
    end if;
  end loop;
  if pg_catalog.has_function_privilege(
       'authenticated',
       'public.veroxa_finalize_private_media_assessment_intake_v1(uuid,uuid,uuid,text,text,bigint,integer,integer,text,jsonb,text,text,text,uuid)',
       'execute'
     ) or not pg_catalog.has_function_privilege(
       'service_role',
       'public.veroxa_finalize_private_media_assessment_intake_v1(uuid,uuid,uuid,text,text,bigint,integer,integer,text,jsonb,text,text,text,uuid)',
       'execute'
     ) then
    raise exception 'deprecated finalizer compatibility ACL mismatch';
  end if;
  legacy_begin_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'public.veroxa_begin_media_upload_v1(uuid,uuid,text,text,bigint,text,jsonb,jsonb,date,text,text)'
    )
  ));
  supported_begin_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'public.veroxa_begin_supported_media_upload_v2(uuid,uuid,text,text,bigint,text,jsonb,jsonb,date,text,text)'
    )
  ));
  begin_predecessor_source := pg_catalog.lower(
    pg_catalog.pg_get_functiondef(to_regprocedure(
      'veroxa_private.veroxa_begin_media_upload_pre_durable_ready_v1(uuid,uuid,text,text,bigint,text,jsonb,jsonb,date,text,text)'
    ))
  );
  if pg_catalog.strpos(
       legacy_begin_source, 'veroxa_begin_supported_media_upload_v2'
     ) = 0
     or pg_catalog.strpos(
       legacy_begin_source, 'veroxa_begin_media_upload_pre_durable_ready_v1'
     ) <> 0
     or pg_catalog.strpos(
       supported_begin_source,
       'veroxa_begin_media_upload_pre_durable_ready_v1'
     ) = 0
     or pg_catalog.strpos(
       begin_predecessor_source, 'active_upload_client_required'
     ) = 0 then
    raise exception 'deprecated/supported begin convergence drifted';
  end if;
  if not pg_catalog.has_function_privilege(
       'authenticated',
       'public.veroxa_reserve_momo_ready_image_v4(uuid,uuid,uuid,text,text,text,text,text,text,text)',
       'execute'
     )
     or pg_catalog.has_function_privilege(
       'service_role',
       'public.veroxa_reserve_momo_ready_image_v4(uuid,uuid,uuid,text,text,text,text,text,text,text)',
       'execute'
     )
     or not pg_catalog.has_function_privilege(
       'authenticated',
       'public.veroxa_finalize_momo_ready_image_v4(uuid)',
       'execute'
     )
     or pg_catalog.has_function_privilege(
       'service_role',
       'public.veroxa_finalize_momo_ready_image_v4(uuid)',
       'execute'
     ) then
    raise exception 'Team Ready revision reservation ACL mismatch';
  end if;
  revision_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'public.veroxa_reserve_momo_ready_image_v4(uuid,uuid,uuid,text,text,text,text,text,text,text)'
    )
  ));
  revision_finalize_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'public.veroxa_finalize_momo_ready_image_v4(uuid)'
    )
  ));
  if pg_catalog.strpos(
       revision_source, 'veroxa_current_user_is_team_for_restaurant'
     ) = 0
     or pg_catalog.strpos(revision_source, 'revision_generation > 0') = 0
     or pg_catalog.strpos(revision_source, 'decision = ''rejected''') = 0
     or pg_catalog.strpos(
       revision_finalize_source, 'revision_generation > 0'
     ) = 0
     or pg_catalog.strpos(
       revision_finalize_source, 'decision = ''rejected'''
     ) = 0 then
    raise exception 'Team Ready revision proof is not exact-rejection bound';
  end if;
end $$;
$human_acl$, 'deprecated and v2 Client admission converge; Team has no pre-Ready mutation');

select lives_ok($team_media_ready_gate$
do $$
declare
  wrapper_name text;
  predecessor_name text;
  wrapper_source text;
  gate_source text;
  lock_gate_source text;
begin
  foreach wrapper_name in array array[
    'public.veroxa_review_momo_media_v1(uuid,public.veroxa_review_status_v1,smallint,text,boolean)',
    'public.veroxa_add_momo_media_tag_v1(uuid,uuid,text)',
    'public.veroxa_record_momo_media_reuse_v1(uuid,uuid,uuid,text,text)'
  ] loop
    if to_regprocedure(wrapper_name) is null
       or not pg_catalog.has_function_privilege(
         'authenticated', wrapper_name, 'execute'
       )
       or pg_catalog.has_function_privilege('anon', wrapper_name, 'execute')
       or pg_catalog.has_function_privilege(
         'service_role', wrapper_name, 'execute'
       ) then
      raise exception 'Team Ready media wrapper ACL drifted: %', wrapper_name;
    end if;
    wrapper_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
      to_regprocedure(wrapper_name)
    ));
    if pg_catalog.strpos(
         wrapper_source, 'lock_completed_upload_ready_asset_v1'
       ) = 0
       or pg_catalog.strpos(
         wrapper_source, 'momo_team_ready_media_mutation_required_v1'
       ) = 0 then
      raise exception 'Team Ready media wrapper gate drifted: %', wrapper_name;
    end if;
  end loop;
  foreach predecessor_name in array array[
    'veroxa_private.veroxa_review_momo_media_pre_upload_ready_v1(uuid,public.veroxa_review_status_v1,smallint,text,boolean)',
    'veroxa_private.veroxa_add_momo_media_tag_pre_upload_ready_v1(uuid,uuid,text)',
    'veroxa_private.veroxa_record_momo_media_reuse_pre_upload_ready_v1(uuid,uuid,uuid,text,text)'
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
      raise exception 'broad Team media predecessor exposed: %',
        predecessor_name;
    end if;
  end loop;
  if pg_catalog.has_function_privilege(
       'anon',
       'veroxa_private.momo_asset_has_completed_upload_ready_v1(uuid,uuid)',
       'execute'
     )
     or pg_catalog.has_function_privilege(
       'authenticated',
       'veroxa_private.momo_asset_has_completed_upload_ready_v1(uuid,uuid)',
       'execute'
     )
     or pg_catalog.has_function_privilege(
       'service_role',
       'veroxa_private.momo_asset_has_completed_upload_ready_v1(uuid,uuid)',
       'execute'
     ) then
    raise exception 'private completed-Ready asset gate is executable';
  end if;
  if pg_catalog.has_function_privilege(
       'anon',
       'veroxa_private.lock_completed_upload_ready_asset_v1(uuid,uuid)',
       'execute'
     )
     or pg_catalog.has_function_privilege(
       'authenticated',
       'veroxa_private.lock_completed_upload_ready_asset_v1(uuid,uuid)',
       'execute'
     )
     or pg_catalog.has_function_privilege(
       'service_role',
       'veroxa_private.lock_completed_upload_ready_asset_v1(uuid,uuid)',
       'execute'
     ) then
    raise exception 'private completed-Ready lock gate is executable';
  end if;
  gate_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'veroxa_private.momo_asset_has_completed_upload_ready_v1(uuid,uuid)'
    )
  ));
  if pg_catalog.strpos(gate_source, 'workflow.state = ''completed''') = 0
     or pg_catalog.strpos(gate_source, 'workflow.stage = ''ready''') = 0
     or pg_catalog.strpos(gate_source, 'momo_ready_images_v4') = 0
     or pg_catalog.strpos(gate_source, 'storage.objects') = 0
     or pg_catalog.strpos(gate_source, 'candidate.content_sha256') = 0
     or pg_catalog.strpos(
       gate_source, 'momo_source_media_discarded_v1'
     ) = 0 then
    raise exception 'completed Ready materialization gate drifted';
  end if;
  lock_gate_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'veroxa_private.lock_completed_upload_ready_asset_v1(uuid,uuid)'
    )
  ));
  if pg_catalog.strpos(lock_gate_source, 'lock_momo_source_media_v1') = 0
     or pg_catalog.strpos(
       lock_gate_source, 'momo_asset_has_completed_upload_ready_v1'
     ) <= pg_catalog.strpos(
       lock_gate_source, 'lock_momo_source_media_v1'
     ) then
    raise exception 'completed Ready source lock/recheck order drifted';
  end if;
end $$;
$team_media_ready_gate$, 'Team review, tagging, and reuse require one exact completed Ready materialization');

select lives_ok($atomic_enqueue$
do $$
declare
  finalize_source text;
  legacy_finalize_source text;
  enqueue_source text;
  trigger_count integer;
  uniqueness_source text;
  recovery_gap_count integer;
begin
  finalize_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'public.veroxa_finalize_supported_media_and_enqueue_v2(uuid,uuid,uuid,text,text,bigint,integer,integer,text,jsonb,text,text,text,uuid)'
    )
  ));
  legacy_finalize_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'public.veroxa_finalize_private_media_assessment_intake_v1(uuid,uuid,uuid,text,text,bigint,integer,integer,text,jsonb,text,text,text,uuid)'
    )
  ));
  enqueue_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'veroxa_private.enqueue_momo_upload_ready_workflow_v1(uuid)'
    )
  ));
  if finalize_source is null
     or pg_catalog.strpos(
       finalize_source,
       'veroxa_finalize_private_media_assessment_intake_pre_durable_ready_v1'
     ) = 0
     or pg_catalog.strpos(
       finalize_source,
       'enqueue_momo_upload_ready_workflow_v1'
     ) <= pg_catalog.strpos(
       finalize_source,
       'veroxa_finalize_private_media_assessment_intake_pre_durable_ready_v1'
     )
     or pg_catalog.strpos(
       finalize_source,
       'supported_media_upload_workflow_not_enqueued_v2'
     ) = 0
     or pg_catalog.strpos(
       finalize_source, 'workflow.id, workflow.state, workflow.stage'
     ) = 0
     or pg_catalog.strpos(finalize_source, '''pending''') = 0
     or pg_catalog.strpos(finalize_source, '''leased''') = 0
     or pg_catalog.strpos(finalize_source, '''retry_wait''') = 0
     or pg_catalog.strpos(finalize_source, '''completed''') = 0
     or pg_catalog.strpos(finalize_source, '''dead_letter''') = 0
     or pg_catalog.strpos(finalize_source, '''pending''::text') <> 0
     or pg_catalog.strpos(
       legacy_finalize_source,
       'veroxa_finalize_supported_media_and_enqueue_v2'
     ) = 0
     or pg_catalog.strpos(
       legacy_finalize_source, 'finalized.workflow_state = ''dead_letter'''
     ) = 0
     or pg_catalog.strpos(
       legacy_finalize_source,
       'supported_media_upload_workflow_needs_attention_v2'
     ) = 0
     or pg_catalog.strpos(
       legacy_finalize_source,
       'veroxa_finalize_private_media_assessment_intake_pre_durable_ready_v1'
     ) <> 0 then
    raise exception 'atomic authoritative finalize/enqueue replay contract drifted';
  end if;
  select pg_catalog.count(*)::integer into trigger_count
  from pg_catalog.pg_trigger trigger_record
  where not trigger_record.tgisinternal
    and trigger_record.tgenabled <> 'D'
    and (trigger_record.tgtype & 1) = 1
    and (trigger_record.tgtype & 2) = 0
    and (trigger_record.tgtype & 4) = 4
    and (trigger_record.tgtype & 16) = 16
    and (
      (
        trigger_record.tgname =
          'veroxa_enqueue_verified_momo_upload_ready_v1'
        and trigger_record.tgrelid =
          'public.veroxa_private_media_assessment_intakes_v1'::regclass
      ) or (
        trigger_record.tgname =
          'veroxa_enqueue_strict_momo_upload_ready_v1'
        and trigger_record.tgrelid =
          'public.veroxa_momo_media_intake_verifications'::regclass
      )
    );
  if trigger_count <> 2
     or pg_catalog.strpos(enqueue_source, 'pg_advisory_xact_lock') = 0
     or pg_catalog.strpos(enqueue_source, 'on conflict (asset_id) do nothing') = 0
     or pg_catalog.strpos(
       enqueue_source, 'momo_upload_ready_workflow_replay_conflict_v1'
     ) = 0 then
    raise exception 'trigger/replay enqueue contract drifted';
  end if;
  select pg_catalog.lower(pg_catalog.string_agg(
    pg_catalog.pg_get_constraintdef(constraint_record.oid), E'\n'
    order by constraint_record.conname
  )) into uniqueness_source
  from pg_catalog.pg_constraint constraint_record
  where constraint_record.conrelid =
    'veroxa_private.momo_upload_ready_workflows_v1'::regclass;
  if pg_catalog.strpos(uniqueness_source, 'unique (asset_id)') = 0
     or pg_catalog.strpos(uniqueness_source, 'unique (intake_id)') = 0
     or pg_catalog.strpos(
       uniqueness_source, 'unique (workflow_idempotency_sha256)'
     ) = 0 then
    raise exception 'one-workflow/replay uniqueness drifted';
  end if;

  -- This is the post-migration recovery invariant: every exact intake that
  -- satisfies the same immutable upload/current-authority evidence gates has
  -- one workflow, including evidence finalized before this migration landed.
  select pg_catalog.count(*)::integer into recovery_gap_count
  from public.veroxa_private_media_assessment_intakes_v1 intake
  join public.veroxa_media_assets asset
    on asset.id = intake.asset_id
   and asset.restaurant_id = intake.restaurant_id
  join public.veroxa_media_upload_instructions_v1 instruction
    on instruction.asset_id = intake.asset_id
   and instruction.restaurant_id = intake.restaurant_id
  join public.veroxa_media_rights rights
    on rights.id = instruction.rights_id
   and rights.asset_id = intake.asset_id
   and rights.restaurant_id = intake.restaurant_id
  join veroxa_private.media_upload_sessions_v1 upload_session
    on upload_session.asset_id = intake.asset_id
   and upload_session.restaurant_id = intake.restaurant_id
   and upload_session.rights_id = instruction.rights_id
   and upload_session.instruction_id = instruction.id
   and upload_session.state = 'registered'
  join public.veroxa_momo_media_intake_verifications strict_verification
    on strict_verification.id = intake.id
   and strict_verification.restaurant_id = intake.restaurant_id
   and strict_verification.asset_id = intake.asset_id
   and strict_verification.status = 'verified'
  left join veroxa_private.momo_upload_ready_workflows_v1 workflow
    on workflow.asset_id = intake.asset_id
  where intake.status = 'verified' and intake.platform_ready
    and strict_verification.storage_path = intake.storage_path
    and strict_verification.storage_object_id = intake.storage_object_id
    and strict_verification.storage_object_version =
      intake.storage_object_version
    and strict_verification.detected_mime_type = intake.detected_mime_type
    and strict_verification.file_size = intake.file_size
    and strict_verification.width = intake.width
    and strict_verification.height = intake.height
    and strict_verification.content_sha256 = intake.content_sha256
    and instruction.requested_association =
      'represents_current_restaurant_offering'
    and instruction.evidence_class = 'real_owner'
    and instruction.submitted_by = intake.initiated_by
    and instruction.submitted_by = asset.uploaded_by
    and instruction.submitted_by = upload_session.created_by_actor_id
    and upload_session.registered_by_actor_id = instruction.submitted_by
    and upload_session.original_sha256 = intake.content_sha256
    and upload_session.observed_sha256 = intake.content_sha256
    and upload_session.storage_path = intake.storage_path
    and upload_session.storage_object_id = intake.storage_object_id
    and upload_session.storage_object_version = intake.storage_object_version
    and upload_session.requested_association =
      instruction.requested_association
    and upload_session.usage_scope = rights.usage_scope
    and pg_catalog.jsonb_array_length(upload_session.usage_scope) = 3
    and upload_session.usage_scope @>
      '["facebook","instagram","google_business"]'::jsonb
    and upload_session.expires_on is null
    and asset.storage_path = intake.storage_path
    and asset.mime_type = intake.detected_mime_type
    and asset.file_size = intake.file_size
    and (asset.content_sha256 is null
      or asset.content_sha256 = intake.content_sha256)
    and intake.detected_mime_type in (
      'image/jpeg','image/png','image/webp'
    )
    and intake.file_size between 1 and 20971520
    and rights.rights_status = 'confirmed'
    and rights.evidence_class = 'real_owner'
    and rights.confirmed_by = instruction.submitted_by
    and rights.attestation_version = 'momo-media-rights-v1'
    and rights.attestation_sha256 ~ '^[0-9a-f]{64}$'
    and not rights.team_private_assessment_only
    and rights.usage_scope @>
      '["facebook","instagram","google_business"]'::jsonb
    and pg_catalog.jsonb_array_length(rights.usage_scope) = 3
    and rights.expires_at is null
    and (rights.valid_from is null or rights.valid_from <= now())
    and veroxa_private.actor_has_supported_operational_membership_v1(
      intake.restaurant_id, instruction.submitted_by,
      'client'::public.veroxa_role_v1
    )
    and veroxa_private.momo_evidence_class_for_user_v1(
      intake.restaurant_id, instruction.submitted_by
    ) = 'real_owner'
    and workflow.id is null;
  if recovery_gap_count <> 0 then
    raise exception 'eligible upload Ready recovery gap count: %',
      recovery_gap_count;
  end if;
end $$;
$atomic_enqueue$, 'finalization and enqueue are atomic; trigger/backfill replay cannot duplicate work');

select lives_ok($authority_and_bytes$
do $$
declare
  begin_source text;
  enqueue_source text;
  finalizer_source text;
begin
  begin_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'public.veroxa_begin_supported_media_upload_v2(uuid,uuid,text,text,bigint,text,jsonb,jsonb,date,text,text)'
    )
  ));
  enqueue_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'veroxa_private.enqueue_momo_upload_ready_workflow_v1(uuid)'
    )
  ));
  finalizer_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'veroxa_private.veroxa_finalize_private_media_assessment_intake_pre_durable_ready_v1(uuid,uuid,uuid,text,text,bigint,integer,integer,text,jsonb,text,text,text,uuid)'
    )
  ));
  if pg_catalog.strpos(
       begin_source, 'represents_current_restaurant_offering'
     ) = 0
     or pg_catalog.strpos(begin_source, 'p_expires_on is not null') = 0
     or pg_catalog.strpos(begin_source, 'jsonb_array_length(p_usage_scope) <> 3') = 0
     or pg_catalog.strpos(
       begin_source, '''image/jpeg'',''image/png'',''image/webp'''
     ) = 0
     or pg_catalog.strpos(
       enqueue_source,
       'instruction.requested_association is distinct from'
     ) = 0
     or pg_catalog.strpos(
       enqueue_source, 'instruction.evidence_class is distinct from ''real_owner'''
     ) = 0
     or pg_catalog.strpos(
       enqueue_source, 'strict_verification.content_sha256 is distinct from'
     ) = 0
     or pg_catalog.strpos(
       enqueue_source,
       'jsonb_array_length(upload_session.usage_scope) <> 3'
     ) = 0
     or pg_catalog.strpos(
       enqueue_source, 'upload_session.expires_on is not null'
     ) = 0
     or pg_catalog.strpos(
       enqueue_source, 'rights.expires_at is not null'
     ) = 0 then
    raise exception 'current-offering/strict-verification enqueue gate drifted';
  end if;
  if pg_catalog.strpos(finalizer_source, 'from storage.objects') = 0
     or pg_catalog.strpos(finalizer_source, 'object_record.version') = 0
     or pg_catalog.strpos(
       finalizer_source, 'object_record.metadata ->> ''mimetype'''
     ) = 0
     or pg_catalog.strpos(finalizer_source, 'expected_canonical') = 0
     or pg_catalog.strpos(finalizer_source, 'p_verification_sha256') = 0
     or pg_catalog.strpos(finalizer_source, 'is_platform_ready := true') = 0 then
    raise exception 'server-authoritative byte/MIME finalization drifted';
  end if;
end $$;
$authority_and_bytes$, 'only verified current-offering bytes queue; client Content-Type alone is insufficient');

select lives_ok($leases_and_hashes$
do $$
declare
  enqueue_source text;
  claim_source text;
  complete_source text;
  fail_source text;
  association_source text;
  state_constraints text;
begin
  enqueue_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'veroxa_private.enqueue_momo_upload_ready_workflow_v1(uuid)'
    )
  ));
  claim_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'public.veroxa_claim_momo_upload_ready_workflow_v1(uuid,bigint,uuid)'
    )
  ));
  complete_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'public.veroxa_complete_momo_upload_ready_workflow_stage_v1(uuid,uuid,text,uuid)'
    )
  ));
  fail_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'public.veroxa_fail_momo_upload_ready_workflow_v1(uuid,uuid,text,text,boolean)'
    )
  ));
  association_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'public.veroxa_associate_and_advance_momo_upload_ready_v1(uuid,uuid)'
    )
  ));
  if pg_catalog.strpos(
       enqueue_source,
       'veroxa-private-media-assessment-2026-08-08-v2'
     ) = 0
     or pg_catalog.strpos(
       enqueue_source,
       'momo-upload-ready-assessment-v1:'
     ) = 0
     or pg_catalog.strpos(claim_source, 'pg_try_advisory_xact_lock') = 0
     or pg_catalog.strpos(claim_source, 'for update skip locked') = 0
     or pg_catalog.strpos(claim_source, 'workflow_lease_expired') = 0
     or pg_catalog.strpos(
       association_source,
       'jsonb_array_length(upload_session.usage_scope) <> 3'
     ) = 0
     or pg_catalog.strpos(
       association_source, 'upload_session.expires_on is not null'
     ) = 0
     or pg_catalog.strpos(
       association_source, 'rights.expires_at is not null'
     ) = 0
     or pg_catalog.strpos(complete_source, 'awaiting_content_preparation') = 0
     or pg_catalog.strpos(complete_source, 'retry_wait') = 0
     or pg_catalog.strpos(fail_source, 'max_stage_attempts') = 0
     or pg_catalog.strpos(fail_source, 'dead_letter') = 0 then
    raise exception 'lease/hash/retry state machine drifted';
  end if;
  select pg_catalog.lower(pg_catalog.string_agg(
    pg_catalog.pg_get_constraintdef(constraint_record.oid), E'\n'
    order by constraint_record.conname
  )) into state_constraints
  from pg_catalog.pg_constraint constraint_record
  where constraint_record.conrelid =
    'veroxa_private.momo_upload_ready_workflows_v1'::regclass;
  if pg_catalog.strpos(state_constraints, 'state = ''completed''') = 0
     or pg_catalog.strpos(state_constraints, 'stage = ''ready''') = 0
     or not exists (
       select 1
       from pg_catalog.pg_constraint constraint_record
       where constraint_record.conrelid =
         'veroxa_private.momo_upload_ready_workflows_v1'::regclass
         and constraint_record.conname =
           'momo_upload_ready_terminal_stage_v1'
     )
     or pg_catalog.strpos(state_constraints, 'state = ''retry_wait''') = 0
     or pg_catalog.strpos(state_constraints, 'next_attempt_at is not null') = 0 then
    raise exception 'terminal/waiting workflow constraints drifted';
  end if;
end $$;
$leases_and_hashes$, 'claim/replay is tenant-locked and every wait is bounded to retry or dead letter');

select lives_ok($image_idempotency$
do $$
declare
  reserve_source text;
begin
  reserve_source := pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_reserve_initial_momo_ready_image_v1(uuid,uuid)'
  ));
  if reserve_source is null
     or pg_catalog.strpos(
       reserve_source,
       'momo-ready-v4:'
     ) = 0
     or pg_catalog.strpos(
       reserve_source,
       '{"schemaVersion":1,"restaurantId":"'
     ) = 0
     or pg_catalog.strpos(
       reserve_source,
       '"readyWorkflow":true,"workflowReferenceId":"'
     ) = 0
     or pg_catalog.strpos(
       reserve_source,
       'Faithful enhanced food image for private Ready review.'
     ) = 0
     or pg_catalog.strpos(
       reserve_source, 'revision_generation = 0'
     ) = 0 then
    raise exception 'initial image stable-idempotency contract drifted';
  end if;
end $$;
$image_idempotency$, 'generation-zero image reservation matches the exact Sites hash contract');

select lives_ok($provider_review$
do $$
declare
  function_name text;
  function_record record;
  settle_source text;
  project_source text;
  incident_source text;
  stage_constraint text;
begin
  foreach function_name in array array[
    'veroxa_private.settle_momo_upload_ready_provider_ambiguity_v1(uuid,uuid,boolean)',
    'veroxa_private.record_momo_upload_ready_provider_review_v1(uuid)',
    'veroxa_private.project_momo_upload_ready_provider_review_v1()'
  ] loop
    select procedure.prosecdef, procedure.proconfig
      into function_record
    from pg_catalog.pg_proc procedure
    where procedure.oid = to_regprocedure(function_name);
    if not found or not function_record.prosecdef
       or not ('search_path=""' = any(
         coalesce(function_record.proconfig, '{}'::text[])
       ))
       or pg_catalog.has_function_privilege(
         'anon', function_name, 'execute'
       )
       or pg_catalog.has_function_privilege(
         'authenticated', function_name, 'execute'
       )
       or pg_catalog.has_function_privilege(
         'service_role', function_name, 'execute'
       ) then
      raise exception 'provider-review private function posture mismatch: %',
        function_name;
    end if;
  end loop;
  settle_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'veroxa_private.settle_momo_upload_ready_provider_ambiguity_v1(uuid,uuid,boolean)'
    )
  ));
  incident_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'veroxa_private.record_momo_upload_ready_provider_review_v1(uuid)'
    )
  ));
  project_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'veroxa_private.project_momo_upload_ready_provider_review_v1()'
    )
  ));
  select pg_catalog.lower(pg_catalog.pg_get_constraintdef(constraint_record.oid))
    into stage_constraint
  from pg_catalog.pg_constraint constraint_record
  where constraint_record.conrelid =
      'public.veroxa_momo_exception_incidents_v2'::regclass
    and constraint_record.conname =
      'veroxa_momo_exception_incidents_v2_stage_check';
  if pg_catalog.strpos(stage_constraint, 'provider_review') = 0
     or pg_catalog.strpos(settle_source, 'status <> ''provider_running''') = 0
     or pg_catalog.strpos(settle_source, '''conservative_reservation''') = 0
     or pg_catalog.strpos(
       settle_source, '''secondprovidercallallowed'', false'
     ) = 0
     or pg_catalog.strpos(
       incident_source, '''providerresponserecorded'', false'
     ) = 0
     or pg_catalog.strpos(
       incident_source, '''secondprovidercallallowed'', false'
     ) = 0
     or pg_catalog.strpos(incident_source, 'provider_review_required') = 0
     or pg_catalog.strpos(project_source, 'dead_lettered') = 0
     or not exists (
       select 1
       from pg_catalog.pg_trigger trigger_record
       where trigger_record.tgrelid =
         'veroxa_private.momo_upload_ready_workflow_events_v1'::regclass
         and trigger_record.tgname =
           'momo_upload_ready_provider_review_projection_v1'
         and trigger_record.tgenabled = 'O'
         and not trigger_record.tgisinternal
     )
     or pg_catalog.strpos(incident_source, 'storage_path') > 0
     or pg_catalog.strpos(incident_source, 'lease_token') > 0
     or pg_catalog.strpos(incident_source, 'provider_request_id') > 0
     or pg_catalog.strpos(incident_source, 'output_payload') > 0 then
    raise exception 'crash-safe provider-review contract drifted';
  end if;
end $$;
$provider_review$, 'ambiguous provider work settles once and surfaces a sanitized fail-closed review');

select lives_ok($wake_and_external_hold$
do $$
declare
  wake_source text;
begin
  wake_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'veroxa_private.deliver_momo_upload_ready_wake_v1()'
    )
  ));
  if pg_catalog.strpos(
       wake_source, 'veroxa:momo-upload-ready:v1'
     ) = 0
     or pg_catalog.strpos(
       wake_source, '/api/internal/momo/upload-ready'
     ) = 0
     or pg_catalog.strpos(
       wake_source, 'x-veroxa-upload-ready-timestamp-ms'
     ) = 0
     or pg_catalog.strpos(wake_source, 'timeout_milliseconds := 240000') = 0
     or not exists (
       select 1 from cron.job job
       where job.jobname = 'veroxa-momo-upload-ready'
         and job.schedule = '* * * * *'
         and job.command =
           'select veroxa_private.deliver_momo_upload_ready_wake_v1();'
     )
     or exists (
       select 1
       from public.veroxa_momo_runtime_controls control
       where control.provider_writes or control.review_replies
         or control.website_writes or control.external_scheduling
     ) then
    raise exception 'signed wake or external-write hold drifted';
  end if;
end $$;
$wake_and_external_hold$, 'signed minute wake is exact and every connected-platform write remains off');

select * from finish();
rollback;
