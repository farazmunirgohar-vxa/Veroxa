-- VER-46: consume every signed acceptance-proof nonce exactly once and hold a
-- database-backed singleton lease across the synthetic Supabase Auth mint.
-- The reservation may expire only before mint authorization and only while
-- Auth is still empty. Once mint is authorized, the lease is deliberately
-- non-expiring until the exact session is confirmed and cleanup proves Auth
-- empty again.

create table veroxa_private.acceptance_auth_proof_nonce_ledger_v1 (
  nonce uuid primary key,
  target_user_id uuid not null default
    '94ebed31-b137-4835-a53e-df4478dc815a'::uuid,
  lease_token uuid unique,
  state text not null,
  failure_code text,
  session_id uuid,
  consumed_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  completed_at timestamptz,
  constraint acceptance_auth_proof_nonce_target_fixed_v1 check (
    target_user_id = '94ebed31-b137-4835-a53e-df4478dc815a'::uuid
  ),
  constraint acceptance_auth_proof_nonce_state_v1 check (
    state in (
      'rejected', 'reserved', 'mint_authorized', 'confirmed',
      'expired_pre_mint', 'completed'
    )
  )
);

create table veroxa_private.acceptance_auth_proof_active_lease_v1 (
  singleton_slot boolean primary key default true,
  nonce uuid not null unique references
    veroxa_private.acceptance_auth_proof_nonce_ledger_v1(nonce),
  lease_token uuid not null unique,
  target_user_id uuid not null default
    '94ebed31-b137-4835-a53e-df4478dc815a'::uuid,
  state text not null,
  reservation_expires_at timestamptz not null,
  session_id uuid,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  constraint acceptance_auth_proof_singleton_slot_v1 check (singleton_slot),
  constraint acceptance_auth_proof_lease_target_fixed_v1 check (
    target_user_id = '94ebed31-b137-4835-a53e-df4478dc815a'::uuid
  ),
  constraint acceptance_auth_proof_lease_state_v1 check (
    state in ('reserved', 'mint_authorized', 'confirmed')
  ),
  constraint acceptance_auth_proof_lease_session_state_v1 check (
    (state in ('reserved', 'mint_authorized') and session_id is null)
    or (state = 'confirmed' and session_id is not null)
  )
);

alter table veroxa_private.acceptance_auth_proof_nonce_ledger_v1
  enable row level security;
alter table veroxa_private.acceptance_auth_proof_nonce_ledger_v1
  force row level security;
alter table veroxa_private.acceptance_auth_proof_active_lease_v1
  enable row level security;
alter table veroxa_private.acceptance_auth_proof_active_lease_v1
  force row level security;

revoke all on table
  veroxa_private.acceptance_auth_proof_nonce_ledger_v1,
  veroxa_private.acceptance_auth_proof_active_lease_v1
from public, anon, authenticated, service_role;

create or replace function veroxa_private.acceptance_auth_proof_identity_exact_v1()
returns boolean
language sql
security definer
set search_path = ''
as $$
  select pg_catalog.count(*) = 1
  from auth.users auth_user
  where auth_user.id = '94ebed31-b137-4835-a53e-df4478dc815a'::uuid
    and pg_catalog.lower(auth_user.email) =
      'veroxa-acceptance-client1-4f70e4cce0ffb98e@example.invalid'
    and auth_user.aud = 'authenticated'
    and auth_user.role = 'authenticated'
    and coalesce(auth_user.is_anonymous, false) is false
    and coalesce(auth_user.encrypted_password, '') = ''
    and nullif(pg_catalog.btrim(auth_user.phone), '') is null
    and auth_user.phone_confirmed_at is null
    and auth_user.email_confirmed_at is not null
    and auth_user.email_confirmed_at <= pg_catalog.clock_timestamp()
    and auth_user.deleted_at is null
    and auth_user.raw_app_meta_data ->> 'provider' = 'email'
    and auth_user.raw_app_meta_data -> 'providers' = '["email"]'::jsonb
    and (
      auth_user.banned_until is null
      or auth_user.banned_until <= pg_catalog.clock_timestamp()
    )
    and (
      select pg_catalog.count(*)
      from auth.identities identity_record
      where identity_record.user_id = auth_user.id
    ) = 1
    and exists (
      select 1
      from auth.identities identity_record
      where identity_record.user_id = auth_user.id
        and identity_record.provider = 'email'
        and pg_catalog.lower(identity_record.identity_data ->> 'email') =
          'veroxa-acceptance-client1-4f70e4cce0ffb98e@example.invalid'
        and identity_record.identity_data ->> 'sub' = auth_user.id::text
    );
$$;

create or replace function veroxa_private.acceptance_auth_proof_auth_zero_v1()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    not exists (
      select 1
      from auth.sessions session_record
      where session_record.user_id =
        '94ebed31-b137-4835-a53e-df4478dc815a'::uuid
    )
    and not exists (
      select 1
      from auth.refresh_tokens token
      where token.revoked is not true
        and (
          token.user_id =
            '94ebed31-b137-4835-a53e-df4478dc815a'
          or exists (
            select 1
            from auth.sessions session_record
            where session_record.id = token.session_id
              and session_record.user_id =
                '94ebed31-b137-4835-a53e-df4478dc815a'::uuid
          )
        )
    );
$$;

create or replace function public.veroxa_acceptance_auth_proof_claim_v1(
  p_nonce uuid
)
returns table (
  claim_accepted boolean,
  lease_token uuid,
  lease_expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inserted_nonce uuid;
  v_active veroxa_private.acceptance_auth_proof_active_lease_v1%rowtype;
  v_lease_token uuid;
  v_expires_at timestamptz;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'veroxa:acceptance-auth-proof:singleton:v1', 0
  ));

  insert into veroxa_private.acceptance_auth_proof_nonce_ledger_v1 (
    nonce, state, failure_code
  ) values (
    p_nonce, 'rejected', 'claim_not_admitted'
  )
  on conflict (nonce) do nothing
  returning nonce into v_inserted_nonce;

  if v_inserted_nonce is null then
    return query select false, null::uuid, null::timestamptz;
    return;
  end if;

  select * into v_active
  from veroxa_private.acceptance_auth_proof_active_lease_v1
  where singleton_slot is true
  for update;

  if found
     and v_active.state = 'reserved'
     and v_active.reservation_expires_at <= pg_catalog.clock_timestamp()
     and veroxa_private.acceptance_auth_proof_identity_exact_v1()
     and veroxa_private.acceptance_auth_proof_auth_zero_v1() then
    update veroxa_private.acceptance_auth_proof_nonce_ledger_v1
    set state = 'expired_pre_mint',
        failure_code = 'reservation_expired_before_mint',
        updated_at = pg_catalog.clock_timestamp(),
        completed_at = pg_catalog.clock_timestamp()
    where nonce = v_active.nonce;
    delete from veroxa_private.acceptance_auth_proof_active_lease_v1 active_lease
    where active_lease.singleton_slot is true
      and active_lease.lease_token = v_active.lease_token;
    v_active := null;
  end if;

  if v_active.singleton_slot is true then
    update veroxa_private.acceptance_auth_proof_nonce_ledger_v1
    set failure_code = 'active_lease_exists',
        updated_at = pg_catalog.clock_timestamp()
    where nonce = p_nonce;
    return query select false, null::uuid, null::timestamptz;
    return;
  end if;

  if not veroxa_private.acceptance_auth_proof_identity_exact_v1()
     or not veroxa_private.acceptance_auth_proof_auth_zero_v1() then
    update veroxa_private.acceptance_auth_proof_nonce_ledger_v1
    set failure_code = 'identity_or_auth_not_safe',
        updated_at = pg_catalog.clock_timestamp()
    where nonce = p_nonce;
    return query select false, null::uuid, null::timestamptz;
    return;
  end if;

  v_lease_token := pg_catalog.gen_random_uuid();
  v_expires_at := pg_catalog.clock_timestamp() + interval '2 minutes';
  insert into veroxa_private.acceptance_auth_proof_active_lease_v1 (
    singleton_slot, nonce, lease_token, state, reservation_expires_at
  ) values (
    true, p_nonce, v_lease_token, 'reserved', v_expires_at
  );
  update veroxa_private.acceptance_auth_proof_nonce_ledger_v1
  set lease_token = v_lease_token,
      state = 'reserved',
      failure_code = null,
      updated_at = pg_catalog.clock_timestamp()
  where nonce = p_nonce;

  return query select true, v_lease_token, v_expires_at;
end;
$$;

create or replace function public.veroxa_acceptance_auth_proof_authorize_mint_v1(
  p_lease_token uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_active veroxa_private.acceptance_auth_proof_active_lease_v1%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'veroxa:acceptance-auth-proof:singleton:v1', 0
  ));
  select * into v_active
  from veroxa_private.acceptance_auth_proof_active_lease_v1
  where singleton_slot is true and lease_token = p_lease_token
  for update;
  if not found or v_active.state <> 'reserved' then return false; end if;

  if v_active.reservation_expires_at <= pg_catalog.clock_timestamp() then
    if veroxa_private.acceptance_auth_proof_identity_exact_v1()
       and veroxa_private.acceptance_auth_proof_auth_zero_v1() then
      update veroxa_private.acceptance_auth_proof_nonce_ledger_v1
      set state = 'expired_pre_mint',
          failure_code = 'reservation_expired_before_mint',
          updated_at = pg_catalog.clock_timestamp(),
          completed_at = pg_catalog.clock_timestamp()
      where nonce = v_active.nonce;
      delete from veroxa_private.acceptance_auth_proof_active_lease_v1
      where singleton_slot is true and lease_token = p_lease_token;
    end if;
    return false;
  end if;

  if not veroxa_private.acceptance_auth_proof_identity_exact_v1()
     or not veroxa_private.acceptance_auth_proof_auth_zero_v1() then
    return false;
  end if;

  update veroxa_private.acceptance_auth_proof_active_lease_v1
  set state = 'mint_authorized', updated_at = pg_catalog.clock_timestamp()
  where singleton_slot is true and lease_token = p_lease_token;
  update veroxa_private.acceptance_auth_proof_nonce_ledger_v1
  set state = 'mint_authorized', updated_at = pg_catalog.clock_timestamp()
  where nonce = v_active.nonce;
  return true;
end;
$$;

create or replace function public.veroxa_acceptance_auth_proof_confirm_v1(
  p_lease_token uuid,
  p_session_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_active veroxa_private.acceptance_auth_proof_active_lease_v1%rowtype;
  v_session_count integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'veroxa:acceptance-auth-proof:singleton:v1', 0
  ));
  select * into v_active
  from veroxa_private.acceptance_auth_proof_active_lease_v1
  where singleton_slot is true and lease_token = p_lease_token
  for update;
  if not found or v_active.state not in ('mint_authorized', 'confirmed') then
    return false;
  end if;
  if v_active.state = 'confirmed' and v_active.session_id <> p_session_id then
    return false;
  end if;
  if not veroxa_private.acceptance_auth_proof_identity_exact_v1() then
    return false;
  end if;

  select pg_catalog.count(*)::integer into v_session_count
  from auth.sessions session_record
  where session_record.user_id =
    '94ebed31-b137-4835-a53e-df4478dc815a'::uuid;
  if v_session_count <> 1 or not exists (
    select 1 from auth.sessions session_record
    where session_record.id = p_session_id
      and session_record.user_id =
        '94ebed31-b137-4835-a53e-df4478dc815a'::uuid
  ) then return false; end if;

  if exists (
    select 1
    from auth.refresh_tokens token
    where token.revoked is not true
      and (
        (
          (
            token.user_id = '94ebed31-b137-4835-a53e-df4478dc815a'
            or exists (
              select 1 from auth.sessions session_record
              where session_record.id = token.session_id
                and session_record.user_id =
                  '94ebed31-b137-4835-a53e-df4478dc815a'::uuid
            )
          )
          and token.session_id is distinct from p_session_id
        )
        or (
          token.session_id = p_session_id
          and token.user_id is distinct from
            '94ebed31-b137-4835-a53e-df4478dc815a'
        )
      )
  ) then return false; end if;

  update veroxa_private.acceptance_auth_proof_active_lease_v1
  set state = 'confirmed', session_id = p_session_id,
      updated_at = pg_catalog.clock_timestamp()
  where singleton_slot is true and lease_token = p_lease_token;
  update veroxa_private.acceptance_auth_proof_nonce_ledger_v1
  set state = 'confirmed', session_id = p_session_id,
      updated_at = pg_catalog.clock_timestamp()
  where nonce = v_active.nonce;
  return true;
end;
$$;

create or replace function public.veroxa_acceptance_auth_proof_complete_v1(
  p_lease_token uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_active veroxa_private.acceptance_auth_proof_active_lease_v1%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'veroxa:acceptance-auth-proof:singleton:v1', 0
  ));
  select * into v_active
  from veroxa_private.acceptance_auth_proof_active_lease_v1
  where singleton_slot is true and lease_token = p_lease_token
  for update;

  if not found then
    if not veroxa_private.acceptance_auth_proof_identity_exact_v1()
       or not veroxa_private.acceptance_auth_proof_auth_zero_v1() then
      return false;
    end if;
    return exists (
      select 1
      from veroxa_private.acceptance_auth_proof_nonce_ledger_v1 ledger
      where ledger.lease_token = p_lease_token
        and ledger.state in ('expired_pre_mint', 'completed')
    );
  end if;
  -- A mint-authorized but unconfirmed operation may still have verifyOtp in
  -- flight (or may have lost its response). Auth being momentarily empty does
  -- not prove that operation cannot create a session later, so this state is
  -- intentionally non-releasable without manual reconciliation.
  if v_active.state = 'mint_authorized' then
    return false;
  end if;
  if not veroxa_private.acceptance_auth_proof_identity_exact_v1()
     or not veroxa_private.acceptance_auth_proof_auth_zero_v1() then
    return false;
  end if;

  update veroxa_private.acceptance_auth_proof_nonce_ledger_v1
  set state = 'completed', failure_code = null,
      updated_at = pg_catalog.clock_timestamp(),
      completed_at = pg_catalog.clock_timestamp()
  where nonce = v_active.nonce;
  delete from veroxa_private.acceptance_auth_proof_active_lease_v1
  where singleton_slot is true and lease_token = p_lease_token;
  return true;
end;
$$;

revoke all on function
  veroxa_private.acceptance_auth_proof_identity_exact_v1(),
  veroxa_private.acceptance_auth_proof_auth_zero_v1(),
  public.veroxa_acceptance_auth_proof_claim_v1(uuid),
  public.veroxa_acceptance_auth_proof_authorize_mint_v1(uuid),
  public.veroxa_acceptance_auth_proof_confirm_v1(uuid, uuid),
  public.veroxa_acceptance_auth_proof_complete_v1(uuid)
from public, anon, authenticated, service_role;

grant execute on function
  public.veroxa_acceptance_auth_proof_claim_v1(uuid),
  public.veroxa_acceptance_auth_proof_authorize_mint_v1(uuid),
  public.veroxa_acceptance_auth_proof_confirm_v1(uuid, uuid),
  public.veroxa_acceptance_auth_proof_complete_v1(uuid)
to service_role;

comment on table veroxa_private.acceptance_auth_proof_nonce_ledger_v1 is
  'Permanent private ledger of consumed VER-46 acceptance-proof wake nonces.';
comment on table veroxa_private.acceptance_auth_proof_active_lease_v1 is
  'Private singleton VER-46 lease; mint-authorized leases never auto-expire.';
comment on function public.veroxa_acceptance_auth_proof_claim_v1(uuid) is
  'Service-only atomic nonce consumption and pre-mint singleton reservation.';
comment on function public.veroxa_acceptance_auth_proof_authorize_mint_v1(uuid) is
  'Service-only final Auth-zero gate immediately before verifyOtp.';
comment on function public.veroxa_acceptance_auth_proof_confirm_v1(uuid, uuid) is
  'Service-only exact Supabase Auth session confirmation for the active lease.';
comment on function public.veroxa_acceptance_auth_proof_complete_v1(uuid) is
  'Service-only lease completion after cleanup and an exact Auth-zero proof.';
