-- VER-46: exercise the permanent wake-nonce ledger and singleton mint lease
-- against real local auth.users / auth.sessions / auth.refresh_tokens rows.
-- All state is transaction-local; no real credential or token is used.
begin;
create extension if not exists pgtap with schema extensions;
select plan(1);

select lives_ok($test$
do $$
declare
  target_user constant uuid :=
    '94ebed31-b137-4835-a53e-df4478dc815a';
  nonce_one constant uuid := '63000000-0000-4000-8000-000000000001';
  nonce_two constant uuid := '63000000-0000-4000-8000-000000000002';
  nonce_three constant uuid := '63000000-0000-4000-8000-000000000003';
  nonce_four constant uuid := '63000000-0000-4000-8000-000000000004';
  nonce_five constant uuid := '63000000-0000-4000-8000-000000000005';
  nonce_six constant uuid := '63000000-0000-4000-8000-000000000006';
  nonce_seven constant uuid := '63000000-0000-4000-8000-000000000007';
  exact_session constant uuid := '63000000-0000-4000-8000-000000000011';
  extra_session constant uuid := '63000000-0000-4000-8000-000000000012';
  late_session constant uuid := '63000000-0000-4000-8000-000000000013';
  claim record;
  lease_three uuid;
  lease_five uuid;
  lease_seven uuid;
  ok boolean;
  rpc_signature text;
  exposed_role text;
  private_table text;
begin
  if exists (select 1 from auth.users where id = target_user) then
    raise exception 'ci_nonce_lease_requires_clean_acceptance_identity';
  end if;
  if exists (
    select 1 from veroxa_private.acceptance_auth_proof_nonce_ledger_v1
  ) or exists (
    select 1 from veroxa_private.acceptance_auth_proof_active_lease_v1
  ) then raise exception 'ci_nonce_lease_requires_clean_private_state'; end if;

  foreach rpc_signature in array array[
    'public.veroxa_acceptance_auth_proof_claim_v1(uuid)',
    'public.veroxa_acceptance_auth_proof_authorize_mint_v1(uuid)',
    'public.veroxa_acceptance_auth_proof_confirm_v1(uuid,uuid)',
    'public.veroxa_acceptance_auth_proof_complete_v1(uuid)'
  ] loop
    if pg_catalog.has_function_privilege('anon', rpc_signature, 'EXECUTE')
       or pg_catalog.has_function_privilege(
         'authenticated', rpc_signature, 'EXECUTE'
       )
       or not pg_catalog.has_function_privilege(
         'service_role', rpc_signature, 'EXECUTE'
       ) then raise exception 'ci_nonce_lease_rpc_privileges_invalid:%',
         rpc_signature; end if;
  end loop;
  foreach private_table in array array[
    'veroxa_private.acceptance_auth_proof_nonce_ledger_v1',
    'veroxa_private.acceptance_auth_proof_active_lease_v1'
  ] loop
    foreach exposed_role in array array['anon', 'authenticated', 'service_role']
    loop
      if pg_catalog.has_table_privilege(exposed_role, private_table, 'SELECT')
         or pg_catalog.has_table_privilege(exposed_role, private_table, 'INSERT')
         or pg_catalog.has_table_privilege(exposed_role, private_table, 'UPDATE')
         or pg_catalog.has_table_privilege(exposed_role, private_table, 'DELETE')
      then raise exception 'ci_nonce_lease_private_table_privilege_invalid:%:%',
        private_table, exposed_role; end if;
    end loop;
    if not exists (
      select 1
      from pg_catalog.pg_class relation
      join pg_catalog.pg_namespace namespace_record
        on namespace_record.oid = relation.relnamespace
      where namespace_record.nspname = pg_catalog.split_part(
          private_table, '.', 1
        )
        and relation.relname = pg_catalog.split_part(private_table, '.', 2)
        and relation.relrowsecurity
        and relation.relforcerowsecurity
    ) then raise exception 'ci_nonce_lease_private_table_rls_invalid:%',
      private_table; end if;
  end loop;

  insert into auth.users (
    id, instance_id, aud, role, email, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) values (
    target_user, '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated',
    'veroxa-acceptance-client1-4f70e4cce0ffb98e@example.invalid', now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb, now(), now()
  );
  insert into auth.identities (
    provider_id, user_id, identity_data, provider,
    last_sign_in_at, created_at, updated_at
  ) values (
    'ci-ver46-acceptance-email-identity', target_user,
    pg_catalog.jsonb_build_object(
      'sub', target_user::text,
      'email', 'veroxa-acceptance-client1-4f70e4cce0ffb98e@example.invalid'
    ),
    'email', now(), now(), now()
  );

  if veroxa_private.acceptance_auth_proof_identity_exact_v1()
     is distinct from true then
    raise exception 'ci_nonce_exact_passwordless_email_identity_required';
  end if;
  update auth.users set encrypted_password = 'ci-password-credential-drift'
  where id = target_user;
  if veroxa_private.acceptance_auth_proof_identity_exact_v1()
     is distinct from false then
    raise exception 'ci_nonce_password_credential_must_fail_closed';
  end if;
  update auth.users set encrypted_password = null where id = target_user;

  update auth.users
  set phone = '+12105550123', phone_confirmed_at = now()
  where id = target_user;
  if veroxa_private.acceptance_auth_proof_identity_exact_v1()
     is distinct from false then
    raise exception 'ci_nonce_phone_credential_must_fail_closed';
  end if;
  update auth.users set phone = null, phone_confirmed_at = null
  where id = target_user;

  update auth.users
  set raw_app_meta_data =
    '{"provider":"phone","providers":["email"]}'::jsonb
  where id = target_user;
  if veroxa_private.acceptance_auth_proof_identity_exact_v1()
     is distinct from false then
    raise exception 'ci_nonce_primary_provider_drift_must_fail_closed';
  end if;
  update auth.users
  set raw_app_meta_data =
    '{"provider":"email","providers":["email","phone"]}'::jsonb
  where id = target_user;
  if veroxa_private.acceptance_auth_proof_identity_exact_v1()
     is distinct from false then
    raise exception 'ci_nonce_provider_set_drift_must_fail_closed';
  end if;
  update auth.users
  set raw_app_meta_data =
    '{"provider":"email","providers":["email"]}'::jsonb
  where id = target_user;

  insert into auth.identities (
    provider_id, user_id, identity_data, provider,
    last_sign_in_at, created_at, updated_at
  ) values (
    'ci-ver46-extra-phone-identity', target_user,
    pg_catalog.jsonb_build_object(
      'sub', target_user::text, 'phone', '+12105550123'
    ),
    'phone', now(), now(), now()
  );
  if veroxa_private.acceptance_auth_proof_identity_exact_v1()
     is distinct from false then
    raise exception 'ci_nonce_extra_identity_must_fail_closed';
  end if;
  delete from auth.identities
  where provider_id = 'ci-ver46-extra-phone-identity';

  update auth.identities
  set identity_data = pg_catalog.jsonb_build_object(
    'sub', target_user::text, 'email', 'drift@example.invalid'
  )
  where user_id = target_user;
  if veroxa_private.acceptance_auth_proof_identity_exact_v1()
     is distinct from false then
    raise exception 'ci_nonce_identity_email_drift_must_fail_closed';
  end if;
  update auth.identities
  set identity_data = pg_catalog.jsonb_build_object(
    'sub', '63000000-0000-4000-8000-000000000099',
    'email', 'veroxa-acceptance-client1-4f70e4cce0ffb98e@example.invalid'
  )
  where user_id = target_user;
  if veroxa_private.acceptance_auth_proof_identity_exact_v1()
     is distinct from false then
    raise exception 'ci_nonce_identity_subject_drift_must_fail_closed';
  end if;
  update auth.identities
  set identity_data = pg_catalog.jsonb_build_object(
    'sub', target_user::text,
    'email', 'veroxa-acceptance-client1-4f70e4cce0ffb98e@example.invalid'
  )
  where user_id = target_user;

  select * into strict claim
  from public.veroxa_acceptance_auth_proof_claim_v1(nonce_one);
  if claim.claim_accepted is distinct from true or claim.lease_token is null then
    raise exception 'ci_nonce_first_claim_must_succeed';
  end if;

  select * into strict claim
  from public.veroxa_acceptance_auth_proof_claim_v1(nonce_one);
  if claim.claim_accepted is distinct from false then
    raise exception 'ci_nonce_same_envelope_replay_must_fail';
  end if;
  select * into strict claim
  from public.veroxa_acceptance_auth_proof_claim_v1(nonce_two);
  if claim.claim_accepted is distinct from false then
    raise exception 'ci_nonce_different_nonce_must_serialize';
  end if;
  if (select state from
      veroxa_private.acceptance_auth_proof_nonce_ledger_v1
      where nonce = nonce_two) <> 'rejected' then
    raise exception 'ci_nonce_rejected_nonce_must_remain_consumed';
  end if;

  update veroxa_private.acceptance_auth_proof_active_lease_v1
  set reservation_expires_at = pg_catalog.clock_timestamp() - interval '1 second'
  where nonce = nonce_one;
  select * into strict claim
  from public.veroxa_acceptance_auth_proof_claim_v1(nonce_three);
  if claim.claim_accepted is distinct from true or claim.lease_token is null then
    raise exception 'ci_nonce_zero_auth_expired_reservation_must_recover';
  end if;
  lease_three := claim.lease_token;
  if (select state from
      veroxa_private.acceptance_auth_proof_nonce_ledger_v1
      where nonce = nonce_one) <> 'expired_pre_mint' then
    raise exception 'ci_nonce_expired_reservation_must_be_terminal';
  end if;

  select public.veroxa_acceptance_auth_proof_authorize_mint_v1(lease_three)
  into strict ok;
  if ok is distinct from true then
    raise exception 'ci_nonce_exact_zero_auth_mint_authorization_required';
  end if;
  select public.veroxa_acceptance_auth_proof_complete_v1(lease_three)
  into strict ok;
  if ok is distinct from false then
    raise exception 'ci_nonce_mint_authorized_zero_auth_must_not_complete';
  end if;
  select * into strict claim
  from public.veroxa_acceptance_auth_proof_claim_v1(nonce_four);
  if claim.claim_accepted is distinct from false then
    raise exception 'ci_nonce_mint_authorized_lease_must_block_all_claims';
  end if;

  insert into auth.sessions (id, user_id, created_at, updated_at)
  values (extra_session, target_user, now(), now());
  select public.veroxa_acceptance_auth_proof_confirm_v1(
    lease_three, exact_session
  ) into strict ok;
  if ok is distinct from false then
    raise exception 'ci_nonce_wrong_session_must_not_confirm';
  end if;
  delete from auth.sessions where id = extra_session;

  insert into auth.sessions (id, user_id, created_at, updated_at)
  values (exact_session, target_user, now(), now());
  insert into auth.refresh_tokens (
    instance_id, token, user_id, revoked, created_at, updated_at, session_id
  ) values (
    '00000000-0000-0000-0000-000000000000',
    'ci-nonce-exact-session-token', target_user::text,
    false, now(), now(), exact_session
  );
  select public.veroxa_acceptance_auth_proof_confirm_v1(
    lease_three, exact_session
  ) into strict ok;
  if ok is distinct from true then
    raise exception 'ci_nonce_exact_single_session_must_confirm';
  end if;

  insert into auth.refresh_tokens (
    instance_id, token, user_id, revoked, created_at, updated_at, session_id
  ) values (
    '00000000-0000-0000-0000-000000000000',
    'ci-nonce-wrong-owner-exact-session-token',
    '63000000-0000-4000-8000-000000000099',
    false, now(), now(), exact_session
  );
  select public.veroxa_acceptance_auth_proof_confirm_v1(
    lease_three, exact_session
  ) into strict ok;
  if ok is distinct from false then
    raise exception 'ci_nonce_same_session_wrong_token_owner_must_fail_closed';
  end if;
  delete from auth.refresh_tokens
  where token = 'ci-nonce-wrong-owner-exact-session-token';

  insert into auth.sessions (id, user_id, created_at, updated_at)
  values (extra_session, target_user, now(), now());
  select public.veroxa_acceptance_auth_proof_confirm_v1(
    lease_three, exact_session
  ) into strict ok;
  if ok is distinct from false then
    raise exception 'ci_nonce_extra_target_session_must_fail_closed';
  end if;
  delete from auth.sessions where id = extra_session;

  insert into auth.refresh_tokens (
    instance_id, token, user_id, revoked, created_at, updated_at, session_id
  ) values (
    '00000000-0000-0000-0000-000000000000',
    'ci-nonce-competing-orphan-token', target_user::text,
    false, now(), now(), null
  );
  select public.veroxa_acceptance_auth_proof_confirm_v1(
    lease_three, exact_session
  ) into strict ok;
  if ok is distinct from false then
    raise exception 'ci_nonce_competing_refresh_authority_must_fail_closed';
  end if;
  delete from auth.refresh_tokens
  where token = 'ci-nonce-competing-orphan-token';

  select public.veroxa_acceptance_auth_proof_complete_v1(lease_three)
  into strict ok;
  if ok is distinct from false then
    raise exception 'ci_nonce_cleanup_cannot_complete_while_auth_exists';
  end if;
  delete from auth.refresh_tokens where session_id = exact_session;
  delete from auth.sessions where id = exact_session;
  select public.veroxa_acceptance_auth_proof_complete_v1(lease_three)
  into strict ok;
  if ok is distinct from true then
    raise exception 'ci_nonce_exact_cleanup_must_complete';
  end if;

  select * into strict claim
  from public.veroxa_acceptance_auth_proof_claim_v1(nonce_three);
  if claim.claim_accepted is distinct from false then
    raise exception 'ci_nonce_completed_nonce_replay_must_fail';
  end if;
  select public.veroxa_acceptance_auth_proof_complete_v1(lease_three)
  into strict ok;
  if ok is distinct from true then
    raise exception 'ci_nonce_zero_auth_completion_retry_must_be_idempotent';
  end if;
  insert into auth.sessions (id, user_id, created_at, updated_at)
  values (late_session, target_user, now(), now());
  select public.veroxa_acceptance_auth_proof_complete_v1(lease_three)
  into strict ok;
  if ok is distinct from false then
    raise exception 'ci_nonce_completion_retry_must_reprove_current_auth_zero';
  end if;
  delete from auth.sessions where id = late_session;

  select * into strict claim
  from public.veroxa_acceptance_auth_proof_claim_v1(nonce_five);
  if claim.claim_accepted is distinct from true then
    raise exception 'ci_nonce_crash_reservation_setup_failed';
  end if;
  lease_five := claim.lease_token;
  update veroxa_private.acceptance_auth_proof_active_lease_v1
  set reservation_expires_at = pg_catalog.clock_timestamp() - interval '1 second'
  where lease_token = lease_five;
  insert into auth.sessions (id, user_id, created_at, updated_at)
  values (late_session, target_user, now(), now());
  select * into strict claim
  from public.veroxa_acceptance_auth_proof_claim_v1(nonce_six);
  if claim.claim_accepted is distinct from false or not exists (
    select 1 from veroxa_private.acceptance_auth_proof_active_lease_v1
    where lease_token = lease_five and state = 'reserved'
  ) then raise exception 'ci_nonce_expired_claim_with_auth_must_stay_blocking'; end if;
  delete from auth.sessions where id = late_session;
  select * into strict claim
  from public.veroxa_acceptance_auth_proof_claim_v1(nonce_seven);
  if claim.claim_accepted is distinct from true then
    raise exception 'ci_nonce_crash_recovery_requires_auth_zero';
  end if;
  lease_seven := claim.lease_token;
  select public.veroxa_acceptance_auth_proof_complete_v1(lease_seven)
  into strict ok;
  if ok is distinct from true then
    raise exception 'ci_nonce_reserved_zero_auth_cleanup_must_complete';
  end if;

  delete from auth.users where id = target_user;
end $$;
$test$, 'VER-46 nonce ledger and singleton lease fail closed across mint and cleanup');

select * from finish();
rollback;
