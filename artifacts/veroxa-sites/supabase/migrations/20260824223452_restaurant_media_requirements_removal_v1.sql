-- Forward-only restaurant media-requirements removal.
--
-- Restaurants supply one owned or licensed image that depicts a current
-- offering. Veroxa owns every technical requirement after that point:
-- original preservation, byte verification, safe conversion, faithful
-- enhancement, platform preparation, and durable Team exception handling.
-- This migration does not authorize scheduling, posting, provider writes, or
-- any other external action.

-- The private intake ceiling is a service-protection boundary, not a
-- restaurant-facing media specification. Storage accepts image MIME types;
-- known JPEG/PNG/WebP bytes continue automatically and every other image is
-- retained at a neutral .image path for a Veroxa-owned conversion exception.
update storage.buckets
set public = false,
    file_size_limit = 20971520,
    allowed_mime_types = null
where id = 'restaurant-media';

drop policy if exists
  veroxa_restaurant_media_client_upload_insert on storage.objects;
create policy veroxa_restaurant_media_client_upload_insert
on storage.objects
for insert to authenticated
with check (
  bucket_id = 'restaurant-media'
  and owner_id = (select auth.uid())::text
  and name ~ (
    '^restaurants/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-' ||
    '[89ab][0-9a-f]{3}-[0-9a-f]{12}/uploads/[0-9]{4}/' ||
    '(0[1-9]|1[0-2])/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-' ||
    '[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|jpeg|png|webp|image)$'
  )
  and coalesce(metadata ->> 'mimetype', '') ~
    '^image/[a-z0-9.+-]{1,64}$'
  and public.veroxa_current_user_has_active_restaurant(
    public.veroxa_restaurant_id_from_storage_path(name)
  )
);

-- Replace only the superseded upload-session media envelope. Identity,
-- state-transition, owner-attestation, quota, and external-write checks stay
-- unchanged.
do $$
declare constraint_record record;
begin
  for constraint_record in
    select constraint_row.conname
    from pg_catalog.pg_constraint constraint_row
    where constraint_row.conrelid =
      'veroxa_private.media_upload_sessions_v1'::pg_catalog.regclass
      and constraint_row.contype = 'c'
      and (
        pg_catalog.pg_get_constraintdef(constraint_row.oid) ilike
          '%declared_mime_type%'
        or pg_catalog.pg_get_constraintdef(constraint_row.oid) ilike
          '%declared_file_size%'
        or pg_catalog.pg_get_constraintdef(constraint_row.oid) ilike
          '%storage_path%'
      )
  loop
    execute pg_catalog.format(
      'alter table veroxa_private.media_upload_sessions_v1 drop constraint %I',
      constraint_record.conname
    );
  end loop;
end;
$$;

alter table veroxa_private.media_upload_sessions_v1
  add constraint media_upload_sessions_declared_image_v2_check check (
    declared_mime_type ~ '^image/[a-z0-9.+-]{1,64}$'
  ),
  add constraint media_upload_sessions_file_size_v2_check check (
    declared_file_size between 1 and 20971520
  ),
  add constraint media_upload_sessions_storage_path_v2_check check (
    storage_path ~ (
      '^restaurants/' || restaurant_id::text ||
      '/uploads/[0-9]{4}/(0[1-9]|1[0-2])/' ||
      '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-' ||
      '[89ab][0-9a-f]{3}-[0-9a-f]{12}' ||
      '[.](jpg|jpeg|png|webp|image)$'
    )
  );

-- Preserve the reviewed upload-session function byte-for-byte except for the
-- two technical predicates and deterministic extension mapping. The exact
-- predecessor snippets are asserted before execution so source drift fails
-- the migration rather than weakening its security-definer contract.
do $migration$
declare
  definition text;
  changed text;
begin
  select pg_catalog.pg_get_functiondef(
    'public.veroxa_begin_media_upload_v1(uuid,uuid,text,text,bigint,text,jsonb,jsonb,date,text,text)'::pg_catalog.regprocedure
  ) into definition;
  changed := pg_catalog.replace(
    definition,
$old$     or p_mime_type not in ('image/jpeg','image/png')
     or not coalesce(
       p_file_size between 10240 and 10485760, false
     )$old$,
$new$     or p_mime_type !~ '^image/[a-z0-9.+-]{1,64}$'
     or not coalesce(
       p_file_size between 1 and 20971520, false
     )$new$
  );
  if changed is not distinct from definition then
    raise exception using errcode = '23514',
      message = 'media_upload_begin_envelope_predecessor_drifted_v2';
  end if;
  definition := changed;
  changed := pg_catalog.replace(
    definition,
$old$  extension := case p_mime_type
    when 'image/jpeg' then 'jpg'
    else 'png'
  end;$old$,
$new$  extension := case p_mime_type
    when 'image/jpeg' then 'jpg'
    when 'image/png' then 'png'
    when 'image/webp' then 'webp'
    else 'image'
  end;$new$
  );
  if changed is not distinct from definition then
    raise exception using errcode = '23514',
      message = 'media_upload_begin_extension_predecessor_drifted_v2';
  end if;
  execute changed;
end;
$migration$;

-- Registration accepts the image envelope while binding the storage suffix
-- to the declared type. Unknown image types can only use the neutral suffix.
create or replace function public.veroxa_register_momo_media_v2(
  p_restaurant_id uuid,
  p_storage_path text,
  p_mime_type text,
  p_file_size bigint,
  p_original_file_name text default null,
  p_intake_notes text default null,
  p_usage_scope jsonb default
    '["facebook","instagram","google_business","website"]'::jsonb,
  p_expires_on date default null
)
returns table (asset_id uuid, rights_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  expiry timestamptz;
begin
  if p_mime_type !~ '^image/[a-z0-9.+-]{1,64}$'
     or not coalesce(p_file_size between 1 and 20971520, false)
     or not (
       (p_mime_type = 'image/jpeg'
         and lower(p_storage_path) ~ '[.](jpg|jpeg)$')
       or (p_mime_type = 'image/png'
         and lower(p_storage_path) ~ '[.]png$')
       or (p_mime_type = 'image/webp'
         and lower(p_storage_path) ~ '[.]webp$')
       or (p_mime_type not in ('image/jpeg','image/png','image/webp')
         and lower(p_storage_path) ~ '[.]image$')
     ) then
    raise exception using errcode = '22023',
      message = 'invalid_private_image_upload';
  end if;
  if p_expires_on is not null then
    if p_expires_on <
       (pg_catalog.now() at time zone 'America/Chicago')::date then
      raise exception using errcode = '22023',
        message = 'media_rights_expiry_must_not_be_past';
    end if;
    expiry := (p_expires_on + time '23:59:59.999999')
      at time zone 'America/Chicago';
  end if;
  return query
  select registered.asset_id, registered.rights_id
  from public.veroxa_register_momo_media_v1(
    p_restaurant_id,
    p_storage_path,
    p_mime_type,
    p_file_size,
    p_original_file_name,
    p_intake_notes,
    p_usage_scope,
    expiry
  ) registered;
end;
$$;
revoke all on function public.veroxa_register_momo_media_v2(
  uuid, text, text, bigint, text, text, jsonb, date
) from public, anon, authenticated, service_role;

-- Every accepted original receives one durable ingestion receipt, including
-- images that require Veroxa-managed conversion.
do $$
declare constraint_record record;
begin
  for constraint_record in
    select constraint_row.conname
    from pg_catalog.pg_constraint constraint_row
    where constraint_row.conrelid =
      'veroxa_private.momo_media_ingestion_outbox_v1'::pg_catalog.regclass
      and constraint_row.contype = 'c'
      and (
        pg_catalog.pg_get_constraintdef(constraint_row.oid) ilike
          '%declared_mime_type%'
        or pg_catalog.pg_get_constraintdef(constraint_row.oid) ilike
          '%declared_file_size%'
        or pg_catalog.pg_get_constraintdef(constraint_row.oid) ilike
          '%storage_path%'
      )
  loop
    execute pg_catalog.format(
      'alter table veroxa_private.momo_media_ingestion_outbox_v1 drop constraint %I',
      constraint_record.conname
    );
  end loop;
end;
$$;

alter table veroxa_private.momo_media_ingestion_outbox_v1
  add constraint momo_media_ingestion_declared_image_v3_check check (
    declared_mime_type ~ '^image/[a-z0-9.+-]{1,64}$'
  ),
  add constraint momo_media_ingestion_file_size_v3_check check (
    declared_file_size between 1 and 20971520
  ),
  add constraint momo_media_ingestion_storage_path_v3_check check (
    storage_path ~ (
      '^restaurants/' || restaurant_id::text ||
      '/uploads/[0-9]{4}/(0[1-9]|1[0-2])/' ||
      '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-' ||
      '[89ab][0-9a-f]{3}-[0-9a-f]{12}' ||
      '[.](jpg|jpeg|png|webp|image)$'
    )
  );

create or replace function veroxa_private.enqueue_momo_media_ingestion_v1(
  p_restaurant_id uuid,
  p_asset_id uuid,
  p_actor_id uuid
)
returns veroxa_private.momo_media_ingestion_outbox_v1
language plpgsql
security definer
set search_path = ''
as $$
declare
  asset public.veroxa_media_assets%rowtype;
  receipt veroxa_private.momo_media_ingestion_outbox_v1%rowtype;
begin
  select * into asset
  from public.veroxa_media_assets candidate
  where candidate.id = p_asset_id
    and candidate.restaurant_id = p_restaurant_id
    and candidate.uploaded_by = p_actor_id
  for share;
  if not found
     or asset.status <> 'uploaded'
     or asset.mime_type !~ '^image/[a-z0-9.+-]{1,64}$'
     or asset.file_size not between 1 and 20971520
     or asset.storage_path !~ (
       '^restaurants/' || asset.restaurant_id::text ||
       '/uploads/[0-9]{4}/(0[1-9]|1[0-2])/' ||
       '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-' ||
       '[89ab][0-9a-f]{3}-[0-9a-f]{12}' ||
       '[.](jpg|jpeg|png|webp|image)$'
     )
     or not veroxa_private.momo_actor_has_operational_membership_v1(
       p_restaurant_id, p_actor_id
     ) then
    raise exception using errcode = '23514',
      message = 'invalid_momo_media_ingestion_source_v1';
  end if;

  insert into veroxa_private.momo_media_ingestion_outbox_v1 (
    restaurant_id, asset_id, actor_id, storage_path,
    declared_mime_type, declared_file_size
  ) values (
    asset.restaurant_id, asset.id, asset.uploaded_by, asset.storage_path,
    asset.mime_type, asset.file_size
  ) on conflict (asset_id) do nothing;

  select * into strict receipt
  from veroxa_private.momo_media_ingestion_outbox_v1 target
  where target.asset_id = asset.id;
  if receipt.restaurant_id is distinct from asset.restaurant_id
     or receipt.actor_id is distinct from asset.uploaded_by
     or receipt.storage_path is distinct from asset.storage_path
     or receipt.declared_mime_type is distinct from asset.mime_type
     or receipt.declared_file_size is distinct from asset.file_size then
    raise exception using errcode = '23505',
      message = 'momo_media_ingestion_receipt_conflict_v1';
  end if;
  return receipt;
end;
$$;
revoke all on function
  veroxa_private.enqueue_momo_media_ingestion_v1(uuid,uuid,uuid)
  from public, anon, authenticated, service_role;

create or replace function
  veroxa_private.enqueue_registered_momo_media_ingestion_v1()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status <> 'uploaded'
     or new.mime_type !~ '^image/[a-z0-9.+-]{1,64}$'
     or new.file_size not between 1 and 20971520
     or new.storage_path !~ (
       '^restaurants/' || new.restaurant_id::text ||
       '/uploads/[0-9]{4}/(0[1-9]|1[0-2])/' ||
       '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-' ||
       '[89ab][0-9a-f]{3}-[0-9a-f]{12}' ||
       '[.](jpg|jpeg|png|webp|image)$'
     )
     or not veroxa_private.momo_actor_has_operational_membership_v1(
       new.restaurant_id, new.uploaded_by
     ) then
    return new;
  end if;
  perform veroxa_private.enqueue_momo_media_ingestion_v1(
    new.restaurant_id, new.id, new.uploaded_by
  );
  return new;
end;
$$;
revoke all on function
  veroxa_private.enqueue_registered_momo_media_ingestion_v1()
  from public, anon, authenticated, service_role;

-- Broaden only immutable verified-source envelopes. Unknown image formats do
-- not enter these tables; they end in the durable conversion exception above.
do $$
declare
  target_table pg_catalog.regclass;
  constraint_record record;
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
    for constraint_record in
      select constraint_row.conname
      from pg_catalog.pg_constraint constraint_row
      where constraint_row.conrelid = target_table
        and constraint_row.contype = 'c'
        and (
          pg_catalog.pg_get_constraintdef(constraint_row.oid) ilike '%mime_type%'
          or pg_catalog.pg_get_constraintdef(constraint_row.oid) ilike '%file_size%'
          or pg_catalog.pg_get_constraintdef(constraint_row.oid) ilike '%width%'
          or pg_catalog.pg_get_constraintdef(constraint_row.oid) ilike '%height%'
          or pg_catalog.pg_get_constraintdef(constraint_row.oid) ilike '%platform_ready%'
        )
    loop
      execute pg_catalog.format(
        'alter table %s drop constraint %I',
        target_table,
        constraint_record.conname
      );
    end loop;
  end loop;
end;
$$;

alter table public.veroxa_private_media_assessment_intakes_v1
  add constraint private_media_intake_supported_mime_v2 check (
    detected_mime_type in ('image/jpeg','image/png','image/webp')
  ),
  add constraint private_media_intake_file_size_v2 check (
    file_size between 1 and 20971520
  ),
  add constraint private_media_intake_dimensions_v2 check (
    width >= 1 and height >= 1
  );

alter table public.veroxa_momo_media_intake_verifications
  add constraint momo_media_intake_supported_mime_v2 check (
    detected_mime_type in ('image/jpeg','image/png','image/webp')
  ),
  add constraint momo_media_intake_file_size_v2 check (
    file_size between 1 and 20971520
  ),
  add constraint momo_media_intake_dimensions_v2 check (
    width >= 1 and height >= 1
  );

alter table public.veroxa_momo_content_ai_runs
  add constraint momo_content_source_supported_mime_v2 check (
    source_mime_type in ('image/jpeg','image/png','image/webp')
  ),
  add constraint momo_content_source_file_size_v2 check (
    source_file_size between 1 and 20971520
  ),
  add constraint momo_content_source_dimensions_v2 check (
    source_width >= 1 and source_height >= 1
  );

alter table public.veroxa_momo_ready_packages
  add constraint momo_ready_source_supported_mime_v2 check (
    source_mime_type in ('image/jpeg','image/png','image/webp')
  ),
  add constraint momo_ready_source_file_size_v2 check (
    source_file_size between 1 and 20971520
  ),
  add constraint momo_ready_source_dimensions_v2 check (
    source_width >= 1 and source_height >= 1
  );

alter table public.veroxa_momo_ready_package_variants
  add constraint momo_ready_variant_supported_mime_v2 check (
    media_mime_type in ('image/jpeg','image/png','image/webp')
  ),
  add constraint momo_ready_variant_file_size_v2 check (
    media_file_size between 1 and 20971520
  ),
  add constraint momo_ready_variant_dimensions_v2 check (
    media_width >= 1 and media_height >= 1
  );

alter table public.veroxa_momo_ready_packages_v2
  add constraint momo_ready_v2_source_supported_mime_v3 check (
    source_mime_type in ('image/jpeg','image/png','image/webp')
  ),
  add constraint momo_ready_v2_source_file_size_v3 check (
    source_file_size between 1 and 20971520
  ),
  add constraint momo_ready_v2_source_dimensions_v3 check (
    source_width >= 1 and source_height >= 1
  );

-- Reconcile the existing finalizer without changing its immutable evidence,
-- actor, storage-object, idempotency, duplicate, or external-write checks.
do $migration$
declare
  definition text;
  changed text;
begin
  select pg_catalog.pg_get_functiondef(
    'public.veroxa_finalize_private_media_assessment_intake_v1(uuid,uuid,uuid,text,text,bigint,integer,integer,text,jsonb,text,text,text,uuid)'::pg_catalog.regprocedure
  ) into definition;
  changed := pg_catalog.replace(
    definition,
    'p_detected_mime not in (''image/jpeg'', ''image/png'')',
    'p_detected_mime not in (''image/jpeg'', ''image/png'', ''image/webp'')'
  );
  if changed is not distinct from definition then
    raise exception using errcode = '23514',
      message = 'private_media_finalizer_mime_predecessor_drifted_v2';
  end if;
  definition := changed;
  changed := pg_catalog.replace(
    definition,
$old$  is_platform_ready := p_detected_mime = 'image/jpeg'
    and p_file_size between 10240 and 5242880
    and p_width between 320 and 12000
    and p_height between 250 and 12000
    and p_width::numeric / p_height::numeric between 0.8 and 1.91;$old$,
$new$  is_platform_ready := true;$new$
  );
  if changed is not distinct from definition then
    raise exception using errcode = '23514',
      message = 'private_media_finalizer_platform_predecessor_drifted_v2';
  end if;
  definition := changed;
  definition := pg_catalog.replace(
    definition,
    'p_file_size between 10240 and 10485760',
    'p_file_size between 1 and 20971520'
  );
  definition := pg_catalog.replace(
    definition,
    'p_width between 128 and 12000',
    'p_width >= 1'
  );
  definition := pg_catalog.replace(
    definition,
    'p_height between 128 and 12000',
    'p_height >= 1'
  );
  changed := pg_catalog.replace(
    definition,
$old$     or not coalesce(
       case when p_height <> 0 then
         p_width::numeric / p_height::numeric between 0.4 and 2.5
       else false end,
       false
     )$old$,
$new$$new$
  );
  if changed is not distinct from definition then
    raise exception using errcode = '23514',
      message = 'private_media_finalizer_ratio_predecessor_drifted_v2';
  end if;
  execute changed;
end;
$migration$;

-- Current-evidence and aggregate-budget guards keep all authority and budget
-- predicates while removing only the old JPEG/size/dimension/ratio profile.
do $migration$
declare
  definition text;
  changed text;
begin
  select pg_catalog.pg_get_functiondef(
    'veroxa_private.momo_content_ai_current_evidence_v1(uuid,uuid)'::pg_catalog.regprocedure
  ) into definition;
  changed := pg_catalog.replace(
    definition,
$old$      and run.source_mime_type = 'image/jpeg'
      and run.source_file_size between 10240 and 5242880
      and run.source_width between 320 and 12000
      and run.source_height between 250 and 12000
      and run.source_width::numeric / run.source_height::numeric
        between 0.8 and 1.91$old$,
$new$      and run.source_mime_type in ('image/jpeg','image/png','image/webp')
      and run.source_file_size between 1 and 20971520
      and run.source_width >= 1
      and run.source_height >= 1$new$
  );
  if changed is not distinct from definition then
    raise exception using errcode = '23514',
      message = 'momo_content_current_evidence_predecessor_drifted_v2';
  end if;
  execute changed;

  select pg_catalog.pg_get_functiondef(
    'veroxa_private.guard_momo_media_ai_aggregate_budget_v1()'::pg_catalog.regprocedure
  ) into definition;
  changed := pg_catalog.replace(
    definition,
$old$  if new.source_mime_type <> 'image/jpeg'
     or new.source_file_size not between 10240 and 5242880$old$,
$new$  if new.source_mime_type not in ('image/jpeg','image/png','image/webp')
     or new.source_file_size not between 1 and 20971520$new$
  );
  if changed is not distinct from definition then
    raise exception using errcode = '23514',
      message = 'momo_media_ai_budget_source_predecessor_drifted_v2';
  end if;
  execute changed;
end;
$migration$;

-- No external action was opened by this migration. The established runtime,
-- rights, association, Team decision, provider-write, scheduling, and
-- publishing locks remain authoritative.
