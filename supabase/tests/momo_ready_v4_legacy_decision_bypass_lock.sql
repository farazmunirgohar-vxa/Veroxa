-- Regression contract: a real-owner Momo upload may be reviewed only as the
-- exact, fully materialized Ready v4 package. Historical Team candidate RPCs
-- remain compatible for development-proxy work but cannot reserve or decide a
-- v4 preparation, and v4 rows never appear in the legacy preconnection queue.
begin;
create extension if not exists pgtap with schema extensions;
select plan(3);

select lives_ok($catalog$
do $$
declare
  function_name text;
  function_record record;
begin
  foreach function_name in array array[
    'public.veroxa_reserve_momo_media_ai_candidate_legacy_v1(uuid,uuid,text,text,text,text,text,text,text)',
    'public.veroxa_close_momo_media_ai_attempt_legacy_v1(uuid)',
    'public.veroxa_approve_momo_media_ai_candidate_legacy_v1(uuid,text,text,text)',
    'public.veroxa_reject_momo_media_ai_candidate_legacy_v1(uuid,text,text,text)',
    'public.veroxa_reject_momo_content_ai_run_legacy_v1(uuid,text)'
  ] loop
    if to_regprocedure(function_name) is null
       or pg_catalog.has_function_privilege(
         'anon', function_name, 'execute'
       )
       or pg_catalog.has_function_privilege(
         'authenticated', function_name, 'execute'
       )
       or pg_catalog.has_function_privilege(
         'service_role', function_name, 'execute'
       ) then
      raise exception 'Legacy bypass implementation is callable: %',
        function_name;
    end if;
  end loop;

  foreach function_name in array array[
    'public.veroxa_reserve_momo_media_ai_candidate_v1(uuid,uuid,text,text,text,text,text,text,text)',
    'public.veroxa_close_momo_media_ai_attempt_v1(uuid)',
    'public.veroxa_approve_momo_media_ai_candidate_v1(uuid,text,text,text)',
    'public.veroxa_reject_momo_media_ai_candidate_v1(uuid,text,text,text)',
    'public.veroxa_reject_momo_content_ai_run_v1(uuid,text)'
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
       or not pg_catalog.has_function_privilege(
         'authenticated', function_name, 'execute'
       )
       or pg_catalog.has_function_privilege(
         'service_role', function_name, 'execute'
       ) then
      raise exception 'Guarded compatibility RPC posture mismatch: %',
        function_name;
    end if;
  end loop;
end $$;
$catalog$, 'Legacy implementations are hidden and compatibility RPCs remain guarded');

select lives_ok($source$
do $$
declare
  function_name text;
  function_source text;
begin
  function_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'public.veroxa_reserve_momo_media_ai_candidate_v1(uuid,uuid,text,text,text,text,text,text,text)'
    )
  ));
  if pg_catalog.strpos(
       function_source,
       'momo_real_owner_upload_requires_veroxa_ready_v4'
     ) = 0
     or pg_catalog.strpos(function_source, 'real_owner') = 0 then
    raise exception 'Real-owner upload is not locked to Ready v4';
  end if;

  foreach function_name in array array[
    'public.veroxa_close_momo_media_ai_attempt_v1(uuid)',
    'public.veroxa_approve_momo_media_ai_candidate_v1(uuid,text,text,text)',
    'public.veroxa_reject_momo_media_ai_candidate_v1(uuid,text,text,text)',
    'public.veroxa_reject_momo_content_ai_run_v1(uuid,text)'
  ] loop
    function_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
      to_regprocedure(function_name)
    ));
    if pg_catalog.strpos(
         function_source,
         'momo_ready_v4_package_decision_required'
       ) = 0 then
      raise exception 'Ready v4 decision lock missing: %', function_name;
    end if;
  end loop;

  function_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'veroxa_private.guard_momo_media_ai_aggregate_budget_v1()'
    )
  ));
  if pg_catalog.strpos(
       function_source,
       'workflow_mode = ''team_candidate_v1'''
     ) = 0
     or pg_catalog.strpos(function_source, 'development_proxy') = 0
     or pg_catalog.strpos(
       function_source,
       'workflow_mode = ''veroxa_ready_v4'''
     ) = 0
     or pg_catalog.strpos(function_source, 'real_owner') = 0 then
    raise exception 'Media AI workflow evidence binding is missing';
  end if;
end $$;
$source$, 'Media AI evidence and v4 decisions are locked to their workflow paths');

select lives_ok($queue$
do $$
declare
  queue_source text;
  decision_source text;
begin
  queue_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure('public.veroxa_momo_media_ai_operational_window_v1(uuid)')
  ));
  if pg_catalog.strpos(
       queue_source,
       'workflow_mode = ''team_candidate_v1'''
     ) = 0
     or pg_catalog.strpos(queue_source, 'veroxa_ready_v4') > 0 then
    raise exception 'Legacy preconnection queue is not isolated by workflow';
  end if;

  if not pg_catalog.has_function_privilege(
       'authenticated',
       'public.veroxa_decide_momo_ready_package_v4(uuid,text,text,text,text,text)',
       'execute'
     )
     or pg_catalog.has_function_privilege(
       'anon',
       'public.veroxa_decide_momo_ready_package_v4(uuid,text,text,text,text,text)',
       'execute'
     )
     or pg_catalog.has_function_privilege(
       'service_role',
       'public.veroxa_decide_momo_ready_package_v4(uuid,text,text,text,text,text)',
       'execute'
     ) then
    raise exception 'Ready v4 package decision RPC posture changed';
  end if;

  decision_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'public.veroxa_decide_momo_ready_package_v4(uuid,text,text,text,text,text)'
    )
  ));
  if pg_catalog.strpos(
       decision_source,
       'expected_enhanced_image_sha256_required_v4'
     ) = 0
     or pg_catalog.strpos(
       decision_source,
       'momo_ready_revision_requests_v4'
     ) = 0 then
    raise exception 'Exact-image or immutable-revision Ready decision contract changed';
  end if;
end $$;
$queue$, 'V4 work stays out of the legacy queue and retains exact package decisions');

select * from finish();
rollback;
