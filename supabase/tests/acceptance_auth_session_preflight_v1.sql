-- VER-46: exercise the fixed synthetic acceptance Auth preflight against
-- real local auth.sessions / auth.refresh_tokens rows. All fixture state is
-- transaction-local and rolled back; no real credential material is used.
begin;
create extension if not exists pgtap with schema extensions;
select plan(1);

select lives_ok($test$
do $$
declare
  acceptance_client_id constant uuid :=
    '94ebed31-b137-4835-a53e-df4478dc815a';
  fixture_session_id constant uuid :=
    '46000000-0000-4000-8000-000000000001';
  preflight record;
begin
  if exists (
    select 1 from auth.users where id = acceptance_client_id
  ) then
    raise exception 'ci_ver46_requires_clean_acceptance_identity_fixture';
  end if;

  insert into auth.users (
    id, instance_id, aud, role, email, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) values (
    acceptance_client_id,
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated',
    'veroxa-acceptance-client1-4f70e4cce0ffb98e@example.invalid', now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb, now(), now()
  );

  select * into strict preflight
  from public.veroxa_acceptance_auth_session_preflight_v1();
  if preflight.user_id is distinct from acceptance_client_id
     or preflight.user_exists is distinct from true
     or preflight.session_count <> 0
     or preflight.renewable_session_count <> 0
     or preflight.unrevoked_refresh_token_count <> 0
     or preflight.safe_to_mint is distinct from true then
    raise exception 'ci_ver46_zero_session_preflight_invalid';
  end if;

  insert into auth.sessions (
    id, user_id, created_at, updated_at
  ) values (
    fixture_session_id, acceptance_client_id, now(), now()
  );
  insert into auth.refresh_tokens (
    instance_id, token, user_id, revoked, created_at, updated_at, session_id
  ) values (
    '00000000-0000-0000-0000-000000000000',
    'ci-ver46-renewable-session-token',
    acceptance_client_id::text,
    false, now(), now(), fixture_session_id
  );

  select * into strict preflight
  from public.veroxa_acceptance_auth_session_preflight_v1();
  if preflight.session_count <> 1
     or preflight.renewable_session_count <> 1
     or preflight.unrevoked_refresh_token_count <> 1
     or preflight.safe_to_mint is distinct from false then
    raise exception 'ci_ver46_renewable_session_must_fail_closed';
  end if;

  update auth.refresh_tokens
  set revoked = true, updated_at = now()
  where session_id = fixture_session_id;

  select * into strict preflight
  from public.veroxa_acceptance_auth_session_preflight_v1();
  if preflight.session_count <> 1
     or preflight.renewable_session_count <> 0
     or preflight.unrevoked_refresh_token_count <> 0
     or preflight.safe_to_mint is distinct from false then
    raise exception 'ci_ver46_nonrenewable_session_must_still_fail_closed';
  end if;

  delete from auth.refresh_tokens where session_id = fixture_session_id;
  delete from auth.sessions where id = fixture_session_id;

  insert into auth.refresh_tokens (
    instance_id, token, user_id, revoked, created_at, updated_at, session_id
  ) values (
    '00000000-0000-0000-0000-000000000000',
    'ci-ver46-orphan-refresh-token',
    acceptance_client_id::text,
    false, now(), now(), null
  );

  select * into strict preflight
  from public.veroxa_acceptance_auth_session_preflight_v1();
  if preflight.session_count <> 0
     or preflight.renewable_session_count <> 0
     or preflight.unrevoked_refresh_token_count <> 1
     or preflight.safe_to_mint is distinct from false then
    raise exception 'ci_ver46_orphan_unrevoked_refresh_token_must_fail_closed';
  end if;

  update auth.refresh_tokens
  set revoked = null, updated_at = now()
  where token = 'ci-ver46-orphan-refresh-token';

  select * into strict preflight
  from public.veroxa_acceptance_auth_session_preflight_v1();
  if preflight.session_count <> 0
     or preflight.renewable_session_count <> 0
     or preflight.unrevoked_refresh_token_count <> 1
     or preflight.safe_to_mint is distinct from false then
    raise exception 'ci_ver46_nullable_revocation_state_must_fail_closed';
  end if;

  delete from auth.refresh_tokens
  where token = 'ci-ver46-orphan-refresh-token';

  select * into strict preflight
  from public.veroxa_acceptance_auth_session_preflight_v1();
  if preflight.session_count <> 0
     or preflight.renewable_session_count <> 0
     or preflight.unrevoked_refresh_token_count <> 0
     or preflight.safe_to_mint is distinct from true then
    raise exception 'ci_ver46_cleanup_must_restore_safe_to_mint';
  end if;

  delete from auth.users where id = acceptance_client_id;
end $$;
$test$, 'VER-46 Auth preflight blocks any pre-existing synthetic session and renewable authority');

select * from finish();
rollback;
