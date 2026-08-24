-- Deterministic, credential-free Momo fixture for clean Supabase previews.
--
-- Supabase preview branches apply migrations before seed data and do not copy
-- production rows. The following historical migration requires the single
-- Momo operational scope, an active Team authorizer, and the internal-AI
-- runtime row to exist. Seed those prerequisites only while that migration is
-- still unapplied and only when the application database is otherwise empty.
-- Existing or already-migrated databases are never rewritten.

do $preview_fixture$
declare
  fixture_restaurant_id constant uuid :=
    '6386d7e3-7966-4498-a13e-8736590bd505';
  fixture_team_id constant uuid :=
    '10000000-0000-4000-8000-000000000160';
  fixture_client_id constant uuid :=
    '10000000-0000-4000-8000-000000000161';
  target_migration_version constant text := '20260801011047';
begin
  -- This file can arrive out of chronological order on an established remote
  -- ledger. In that case it must record only its own no-op application.
  if exists (
    select 1
    from supabase_migrations.schema_migrations migration
    where migration.version >= target_migration_version
  ) then
    return;
  end if;

  -- The local complete-chain rehearsal installs the same scope after migration
  -- 1. Accept it only when the exact identity prerequisites are coherent; the
  -- later runtime and wallet migrations must still derive their own rows.
  if exists (
    select 1
    from veroxa_private.operational_restaurant_scope scope
    where scope.scope_key = 'momo_house_san_antonio'
  ) then
    if (
      select count(*)
      from veroxa_private.operational_restaurant_scope scope
      join public.veroxa_restaurants restaurant
        on restaurant.id = scope.restaurant_id
      where scope.scope_key = 'momo_house_san_antonio'
        and scope.enabled
        and restaurant.name = 'Momo''s House San Antonio'
        and restaurant.city = 'San Antonio'
        and restaurant.state = 'TX'
        and restaurant.status = 'active'
    ) <> 1 or (
      select count(*)
      from veroxa_private.operational_restaurant_scope scope
      join public.veroxa_restaurant_members member
        on member.restaurant_id = scope.restaurant_id
      join public.veroxa_user_profiles profile
        on profile.user_id = member.user_id
      where scope.scope_key = 'momo_house_san_antonio'
        and scope.enabled
        and member.role = 'team'
        and member.status = 'active'
        and profile.role = 'team'
        and profile.status = 'active'
    ) < 1 then
      raise exception using errcode = '55000',
        message = 'preview_momo_scope_fixture_existing_scope_incoherent';
    end if;
    return;
  end if;

  if exists (select 1 from public.veroxa_restaurants)
     or exists (select 1 from public.veroxa_user_profiles)
     or exists (select 1 from public.veroxa_restaurant_members) then
    raise exception using errcode = '55000',
      message = 'preview_momo_scope_fixture_requires_empty_application_data';
  end if;

  insert into public.veroxa_restaurants (
    id, name, city, state, timezone, status
  ) values (
    fixture_restaurant_id,
    'Momo''s House San Antonio',
    'San Antonio',
    'TX',
    'America/Chicago',
    'active'
  );

  insert into veroxa_private.operational_restaurant_scope (
    scope_key, restaurant_id, enabled
  ) values (
    'momo_house_san_antonio', fixture_restaurant_id, true
  );

  insert into veroxa_private.auth_identity_allowlist (
    email, role, display_name, restaurant_id, enabled
  ) values
    (
      'faraz.munir.gohar@gmail.com',
      'team',
      'Preview Momo Team Authorizer',
      fixture_restaurant_id,
      true
    ),
    (
      'faraz.munir.gohar@icloud.com',
      'client',
      'Preview Momo Client',
      fixture_restaurant_id,
      true
    );

  -- UUID-only Auth rows contain no password, session, API key, provider token,
  -- or authority outside the disposable preview database.
  insert into auth.users (
    id, instance_id, aud, role, email, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) values
    (
      fixture_team_id,
      '00000000-0000-0000-0000-000000000000',
      'authenticated',
      'authenticated',
      'faraz.munir.gohar@gmail.com',
      now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{}'::jsonb,
      now(),
      now()
    ),
    (
      fixture_client_id,
      '00000000-0000-0000-0000-000000000000',
      'authenticated',
      'authenticated',
      'faraz.munir.gohar@icloud.com',
      now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{}'::jsonb,
      now(),
      now()
    );

  if (
    select count(*)
    from public.veroxa_restaurant_members member
    join public.veroxa_user_profiles profile
      on profile.user_id = member.user_id
    where member.restaurant_id = fixture_restaurant_id
      and member.status = 'active'
      and profile.status = 'active'
      and member.role = profile.role
  ) <> 2 then
    raise exception using errcode = '55000',
      message = 'preview_momo_scope_fixture_verification_failed';
  end if;
end
$preview_fixture$;
