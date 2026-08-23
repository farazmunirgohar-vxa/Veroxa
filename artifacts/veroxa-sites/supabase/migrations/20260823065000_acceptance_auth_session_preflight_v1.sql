-- VER-46: fail closed before minting a new synthetic acceptance Client session
-- whenever the fixed fictional acceptance identity still has any pre-existing
-- Supabase Auth session or renewable refresh authority. This function is
-- service-only, returns counts only, and exposes no refresh-token, access-token,
-- IP, user-agent, or session IDs.

create or replace function public.veroxa_acceptance_auth_session_preflight_v1()
returns table (
  user_id uuid,
  user_exists boolean,
  session_count integer,
  renewable_session_count integer,
  unrevoked_refresh_token_count integer,
  safe_to_mint boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with target as (
    select auth_user.id
    from auth.users auth_user
    where auth_user.id = '94ebed31-b137-4835-a53e-df4478dc815a'::uuid
      and lower(auth_user.email) =
        'veroxa-acceptance-client1-4f70e4cce0ffb98e@example.invalid'
      and auth_user.deleted_at is null
  ), session_state as (
    select
      session_record.id,
      exists (
        select 1
        from auth.refresh_tokens token
        where token.session_id = session_record.id
          and token.revoked is not true
      ) as renewable
    from auth.sessions session_record
    join target on target.id = session_record.user_id
  ), counts as (
    select
      (select pg_catalog.count(*)::integer from session_state) as session_count,
      (
        select pg_catalog.count(*)::integer
        from session_state
        where renewable
      ) as renewable_session_count,
      (
        select pg_catalog.count(*)::integer
        from auth.refresh_tokens token
        where token.revoked is not true
          and (
            token.user_id = (select target.id::text from target)
            or exists (
              select 1
              from session_state session_record
              where session_record.id = token.session_id
            )
          )
      ) as unrevoked_refresh_token_count
  )
  select
    '94ebed31-b137-4835-a53e-df4478dc815a'::uuid as user_id,
    exists (select 1 from target) as user_exists,
    counts.session_count,
    counts.renewable_session_count,
    counts.unrevoked_refresh_token_count,
    exists (select 1 from target)
      and counts.session_count = 0
      and counts.renewable_session_count = 0
      and counts.unrevoked_refresh_token_count = 0 as safe_to_mint
  from counts;
$$;

revoke all on function public.veroxa_acceptance_auth_session_preflight_v1()
  from public, anon, authenticated, service_role;
grant execute on function public.veroxa_acceptance_auth_session_preflight_v1()
  to service_role;

comment on function public.veroxa_acceptance_auth_session_preflight_v1() is
  'VER-46 service-only fixed synthetic acceptance Auth preflight. Returns bounded counts only and permits minting only when no pre-existing session or renewable refresh authority remains.';
