-- Regression contract: restaurants provide one authorized current-offering
-- image; Veroxa owns technical preparation and keeps every external action
-- closed. All assertions roll back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(3);

select lives_ok($storage$
do $$
declare
  upload_policy text;
begin
  if not exists (
    select 1
    from storage.buckets bucket
    where bucket.id = 'restaurant-media'
      and not bucket.public
      and bucket.file_size_limit = 20971520
      and bucket.allowed_mime_types is null
  ) then
    raise exception 'restaurant_media_bucket_envelope_drifted_v2';
  end if;

  select policy.with_check into upload_policy
  from pg_catalog.pg_policies policy
  where policy.schemaname = 'storage'
    and policy.tablename = 'objects'
    and policy.policyname = 'veroxa_restaurant_media_client_upload_insert';
  if upload_policy is null
     or pg_catalog.strpos(upload_policy, 'owner_id') = 0
     or pg_catalog.strpos(upload_policy, 'image/') = 0
     or pg_catalog.strpos(upload_policy, 'webp') = 0
     or pg_catalog.strpos(upload_policy, 'image') = 0
     or pg_catalog.strpos(
       upload_policy,
       'veroxa_current_user_has_active_restaurant'
     ) = 0 then
    raise exception 'restaurant_media_upload_policy_drifted_v2';
  end if;
end $$;
$storage$, 'Private Storage accepts image MIME types under the tenant and owner lock');

select lives_ok($functions$
do $$
declare
  source text;
begin
  source := pg_catalog.pg_get_functiondef(to_regprocedure(
    'veroxa_private.veroxa_begin_media_upload_pre_durable_ready_v1(uuid,uuid,text,text,bigint,text,jsonb,jsonb,date,text,text)'
  ));
  if pg_catalog.strpos(source, 'p_file_size between 1 and 20971520') = 0
     or pg_catalog.strpos(source, 'when ''image/webp'' then ''webp''') = 0
     or pg_catalog.strpos(source, 'else ''image''') = 0
     or pg_catalog.strpos(source, 'external_write_allowed') = 0 then
    raise exception 'media_upload_begin_contract_drifted_v2';
  end if;

  source := pg_catalog.pg_get_functiondef(to_regprocedure(
    'veroxa_private.veroxa_finalize_private_media_assessment_intake_pre_durable_ready_v1(uuid,uuid,uuid,text,text,bigint,integer,integer,text,jsonb,text,text,text,uuid)'
  ));
  if pg_catalog.strpos(source, 'image/webp') = 0
     or pg_catalog.strpos(source, 'is_platform_ready := true') = 0
     or pg_catalog.strpos(source, 'p_file_size between 1 and 20971520') = 0
     or pg_catalog.strpos(source, 'between 0.4 and 2.5') > 0
     or pg_catalog.strpos(
       source,
       'select selected_intake_id, p_asset_id, is_platform_ready, false'
     ) = 0 then
    raise exception 'media_intake_finalizer_contract_drifted_v2';
  end if;

  source := pg_catalog.pg_get_functiondef(to_regprocedure(
    'veroxa_private.momo_content_ai_current_evidence_v1(uuid,uuid)'
  ));
  if pg_catalog.strpos(
       source,
       'source_mime_type in (''image/jpeg'',''image/png'',''image/webp'')'
     ) = 0
     or pg_catalog.strpos(source, 'source_file_size between 1 and 20971520') = 0
     or pg_catalog.strpos(source, 'not budget.external_publishing_authorized') = 0
     or pg_catalog.strpos(source, 'rights.evidence_class = ''real_owner''') = 0 then
    raise exception 'content_current_evidence_contract_drifted_v2';
  end if;

  source := pg_catalog.pg_get_functiondef(to_regprocedure(
    'veroxa_private.guard_momo_media_ai_aggregate_budget_v1()'
  ));
  if pg_catalog.strpos(
       source,
       'source_mime_type not in (''image/jpeg'',''image/png'',''image/webp'')'
     ) = 0
     or pg_catalog.strpos(source, 'workflow_mode = ''team_candidate_v1''') = 0
     or pg_catalog.strpos(source, 'workflow_mode = ''veroxa_ready_v4''') = 0
     or pg_catalog.strpos(source, 'evidence_class is distinct from ''development_proxy''') = 0
     or pg_catalog.strpos(source, 'evidence_class is distinct from ''real_owner''') = 0 then
    raise exception 'media_ai_budget_guard_contract_drifted_v2';
  end if;
end $$;
$functions$, 'Verified formats broaden while evidence, budget, and external-write locks remain');

select lives_ok($constraints$
do $$
declare
  target_table pg_catalog.regclass;
  constraint_source text;
begin
  foreach target_table in array array[
    'public.veroxa_private_media_assessment_intakes_v1'::pg_catalog.regclass,
    'public.veroxa_momo_media_intake_verifications'::pg_catalog.regclass,
    'public.veroxa_momo_content_ai_runs'::pg_catalog.regclass,
    'public.veroxa_momo_ready_packages'::pg_catalog.regclass,
    'public.veroxa_momo_ready_package_variants'::pg_catalog.regclass,
    'public.veroxa_momo_ready_packages_v2'::pg_catalog.regclass
  ]
  loop
    select pg_catalog.string_agg(
      pg_catalog.pg_get_constraintdef(constraint_row.oid),
      E'\n' order by constraint_row.conname
    ) into constraint_source
    from pg_catalog.pg_constraint constraint_row
    where constraint_row.conrelid = target_table
      and constraint_row.contype = 'c';
    if constraint_source is null
       or pg_catalog.strpos(constraint_source, 'image/webp') = 0
       or pg_catalog.strpos(constraint_source, '20971520') = 0
       or pg_catalog.strpos(constraint_source, '>= 1') = 0
       or pg_catalog.strpos(constraint_source, 'NOT external_write_allowed') = 0
       or pg_catalog.strpos(constraint_source, '10485760') > 0
       or pg_catalog.strpos(constraint_source, '5242880') > 0
       or pg_catalog.strpos(constraint_source, 'between 0.8 and 1.91') > 0 then
      raise exception 'verified_media_constraints_drifted_v2: %', target_table;
    end if;
  end loop;
end $$;
$constraints$, 'Verified lifecycle tables remove the old technical profile without opening writes');

select * from finish();
rollback;
