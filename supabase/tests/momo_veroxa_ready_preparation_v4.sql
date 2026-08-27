-- Focused pgTAP contract for restaurant-owned truth confirmation and the
-- image-bound Veroxa Ready v4 preparation/revision lifecycle. All checks are
-- catalog or function-source checks; no provider, schedule, post, or other
-- external write is attempted.
begin;
create extension if not exists pgtap with schema extensions;
select plan(2);

select lives_ok($catalog$
do $$
declare
  table_name text;
  function_name text;
  function_record record;
begin
  foreach table_name in array array[
    'momo_ready_images_v4',
    'momo_ready_revision_requests_v4',
    'momo_client_owned_profile_locks_v1'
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
       or pg_catalog.has_table_privilege(
         'anon', 'veroxa_private.' || table_name,
         'select,insert,update,delete'
       )
       or pg_catalog.has_table_privilege(
         'authenticated', 'veroxa_private.' || table_name,
         'select,insert,update,delete'
       )
       or pg_catalog.has_table_privilege(
         'service_role', 'veroxa_private.' || table_name,
         'select,insert,update,delete'
       ) then
      raise exception 'Momo Ready v4 private table posture mismatch: %',
        table_name;
    end if;
  end loop;

  foreach function_name in array array[
    'public.veroxa_owner_confirm_all_truth_v2(uuid,jsonb)',
    'public.veroxa_reserve_momo_ready_image_v4(uuid,uuid,uuid,text,text,text,text,text,text,text)',
    'public.veroxa_finalize_momo_ready_image_v4(uuid)',
    'public.veroxa_momo_ready_review_status_v3(uuid,uuid)',
    'public.veroxa_decide_momo_ready_package_v4(uuid,text,text,text,text,text)',
    'public.veroxa_momo_ready_images_v4(uuid,uuid)',
    'public.veroxa_momo_ready_storage_worker_path_v4(text)'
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
      raise exception 'Authenticated Momo Ready v4 RPC posture mismatch: %',
        function_name;
    end if;
  end loop;

  foreach function_name in array array[
    'public.veroxa_start_momo_media_ai_provider_v2(uuid,text,uuid)',
    'public.veroxa_complete_momo_media_ai_candidate_v2(uuid,text,text,text,bigint,integer,integer,text,bigint,text,jsonb,uuid)',
    'public.veroxa_fail_momo_media_ai_candidate_v2(uuid,text,text,uuid)'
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
         'authenticated', function_name, 'execute'
       )
       or not pg_catalog.has_function_privilege(
         'service_role', function_name, 'execute'
       ) then
      raise exception 'Service-only Momo Ready v4 RPC posture mismatch: %',
        function_name;
    end if;
  end loop;

  foreach function_name in array array[
    'public.veroxa_owner_apply_truth_confirmation_v1(uuid,uuid,text,text,jsonb,text)',
    'public.veroxa_decide_momo_ready_package_v3(uuid,text,text,text,text)',
    'public.veroxa_decide_momo_ready_package_v2(uuid,text,text,text,text)',
    'public.veroxa_record_momo_ready_disposition_v1(uuid,uuid,text,text,text,text,jsonb)',
    'veroxa_private.momo_materialize_veroxa_ready_v2(jsonb)',
    'veroxa_private.momo_owner_confirm_all_truth_unchecked_v2(uuid,jsonb)',
    'veroxa_private.momo_complete_canonical_profile_owner_v1(uuid)'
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
      raise exception 'Held Momo Ready writer posture mismatch: %',
        function_name;
    end if;
  end loop;
end $$;
$catalog$, 'Momo Ready v4 tables and RPC grants are fail-closed by role');

select lives_ok($contract$
do $$
declare
  owner_source text;
  owner_implementation_source text;
  complete_profile_source text;
  lock_source text;
  materializer_source text;
  decision_source text;
  combined_source text;
begin
  owner_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure('public.veroxa_owner_confirm_all_truth_v2(uuid,jsonb)')
  ));
  owner_implementation_source := pg_catalog.lower(
    pg_catalog.pg_get_functiondef(to_regprocedure(
      'veroxa_private.momo_owner_confirm_all_truth_unchecked_v2(uuid,jsonb)'
    ))
  );
  complete_profile_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'veroxa_private.momo_complete_canonical_profile_owner_v1(uuid)'
    )
  ));
  lock_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure('veroxa_private.lock_truth_restaurant_v4()')
  ));
  materializer_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'veroxa_private.momo_materialize_veroxa_ready_v2(jsonb)'
    )
  ));
  decision_source := pg_catalog.lower(pg_catalog.pg_get_functiondef(
    to_regprocedure(
      'public.veroxa_decide_momo_ready_package_v4(uuid,text,text,text,text,text)'
    )
  ));

  if pg_catalog.strpos(owner_implementation_source, 'real_owner') = 0
     or pg_catalog.strpos(
       owner_implementation_source,
       'complete_truth_profile_application_incomplete'
     ) = 0
     or pg_catalog.strpos(
       owner_source, 'momo_client_owned_profile_locks_v1'
     ) = 0
     or pg_catalog.strpos(
       owner_source, 'owner_complete_truth_batch'
     ) = 0
     or pg_catalog.strpos(
       owner_source, 'momo_complete_profile_canonical_fields_required'
     ) = 0
     or pg_catalog.strpos(
       owner_source, 'momo_complete_profile_owner_confirmation_incomplete'
     ) = 0
     or pg_catalog.strpos(complete_profile_source, 'count(*) = 18') = 0
     or pg_catalog.strpos(
       complete_profile_source,
       'array_agg(field.field_key order by field.field_key)'
     ) = 0
     or pg_catalog.strpos(
       complete_profile_source, 'count(distinct field.owner_confirmed_by) = 1'
     ) = 0
     or pg_catalog.strpos(
       complete_profile_source, 'field.owner_confirmed_at is not null'
     ) = 0
     or pg_catalog.strpos(lock_source, 'pg_advisory_xact_lock') = 0
     or pg_catalog.strpos(lock_source, 'lock table') > 0 then
    raise exception 'Restaurant-only atomic truth contract is incomplete';
  end if;
  if pg_catalog.strpos(materializer_source, 'image/png') = 0
     or pg_catalog.strpos(materializer_source, '2048') = 0
     or pg_catalog.strpos(
       materializer_source, 'enhancedimagecontentsha256'
     ) = 0
     or pg_catalog.strpos(materializer_source, 'externalwriteallowed') = 0 then
    raise exception 'Enhanced-image Ready materialization is incomplete';
  end if;
  if pg_catalog.strpos(
       decision_source, 'expected_enhanced_image_sha256_required_v4'
     ) = 0
     or pg_catalog.strpos(
       decision_source, 'momo_ready_revision_requests_v4'
     ) = 0
     or pg_catalog.strpos(
       decision_source, 'replacement_content_ai_run_id'
     ) = 0
     or pg_catalog.strpos(decision_source, 'false') = 0 then
    raise exception 'Image-bound Team decision/revision contract is incomplete';
  end if;

  combined_source := owner_source || owner_implementation_source ||
    complete_profile_source ||
    lock_source || materializer_source || decision_source;
  if pg_catalog.strpos(
       combined_source, 'insert into public.veroxa_content_calendar'
     ) > 0
     or pg_catalog.strpos(
       combined_source, 'insert into public.veroxa_publish_queue'
     ) > 0
     or pg_catalog.strpos(combined_source, 'net.http') > 0 then
    raise exception 'Momo Ready v4 unexpectedly authorizes an external write';
  end if;
end $$;
$contract$, 'Momo Ready v4 is restaurant-owned, enhanced-image bound, revision-capable, and posting-off');

select * from finish();
rollback;
