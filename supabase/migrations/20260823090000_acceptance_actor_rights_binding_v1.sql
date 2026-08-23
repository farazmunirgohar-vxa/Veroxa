-- Bind the internal acceptance tenant to its exact synthetic Client and keep
-- exact-byte upload-session replay inside the actor who supplied the rights
-- attestation. Canonical bytes may still deduplicate for the same actor; a
-- different actor needs a future independently queryable rights occurrence.

create or replace function
  veroxa_private.actor_has_supported_operational_membership_v1(
    p_restaurant_id uuid,
    p_actor_id uuid,
    p_required_role public.veroxa_role_v1 default null
  )
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_actor_id is not null and exists (
    select 1
    from public.veroxa_restaurants restaurant
    join public.veroxa_restaurant_members member
      on member.restaurant_id = restaurant.id
     and member.user_id = p_actor_id
    join public.veroxa_user_profiles profile
      on profile.user_id = member.user_id
    where restaurant.id = p_restaurant_id
      and restaurant.status = 'active'::public.veroxa_account_status_v1
      and member.status = 'active'::public.veroxa_account_status_v1
      and profile.status = 'active'::public.veroxa_account_status_v1
      and member.role = profile.role
      and (p_required_role is null or profile.role = p_required_role)
      and (
        exists (
          select 1
          from veroxa_private.operational_restaurant_scope scope
          where scope.scope_key = 'momo_house_san_antonio'
            and scope.enabled
            and scope.restaurant_id = p_restaurant_id
        )
        or (
          veroxa_private.internal_acceptance_scope_active_v1(
            p_restaurant_id
          )
          and exists (
            select 1
            from veroxa_private.internal_acceptance_scope_v1 scope
            where scope.restaurant_id = p_restaurant_id
              and (
                (
                  profile.role = 'client'::public.veroxa_role_v1
                  and scope.client_actor_id = p_actor_id
                  and veroxa_private.momo_evidence_class_for_user_v1(
                    p_restaurant_id, p_actor_id
                  ) = 'real_owner'
                  and (
                    select pg_catalog.count(*)
                    from public.veroxa_restaurant_members actor_membership
                    where actor_membership.user_id = p_actor_id
                      and actor_membership.status =
                        'active'::public.veroxa_account_status_v1
                  ) = 1
                )
                or (
                  profile.role = 'team'::public.veroxa_role_v1
                  and scope.team_actor_id = p_actor_id
                )
              )
          )
        )
      )
  );
$$;
revoke all on function
  veroxa_private.actor_has_supported_operational_membership_v1(
    uuid, uuid, public.veroxa_role_v1
  ) from public, anon, authenticated, service_role;

-- A successful forward apply establishes the invariant for both existing and
-- future aliases. Hold concurrent alias writers while checking legacy rows;
-- if any cross-actor lineage exists, stop for explicit reconciliation instead
-- of silently preserving authority that this migration is meant to reject.
lock table veroxa_private.media_upload_session_aliases_v1
  in share row exclusive mode;

do $$
begin
  if exists (
    select 1
    from veroxa_private.media_upload_session_aliases_v1 alias_record
    join veroxa_private.media_upload_sessions_v1 session_record
      on session_record.id = alias_record.upload_session_id
     and session_record.restaurant_id = alias_record.restaurant_id
    where alias_record.actor_id is distinct from
      session_record.created_by_actor_id
  ) then
    raise exception using errcode = '23514',
      message = 'media_upload_cross_actor_alias_reconciliation_required';
  end if;
end;
$$;

create or replace function
  veroxa_private.guard_media_upload_session_alias_v1()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  expected_sha256 text;
  session veroxa_private.media_upload_sessions_v1%rowtype;
begin
  if tg_op <> 'INSERT' then
    raise exception using errcode = '23514',
      message = 'media_upload_session_alias_is_immutable';
  end if;
  select * into session
  from veroxa_private.media_upload_sessions_v1 candidate
  where candidate.id = new.upload_session_id
    and candidate.restaurant_id = new.restaurant_id;
  if not found then
    raise exception using errcode = '23514',
      message = 'media_upload_owner_attestation_invalid';
  end if;
  if session.created_by_actor_id is distinct from new.actor_id then
    raise exception using errcode = '42501',
      message = 'media_upload_session_actor_rights_required';
  end if;
  expected_sha256 := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      veroxa_private.momo_canonical_json_v1(new.request_snapshot), 'UTF8'
    ), 'sha256'
  ), 'hex');
  if new.external_write_allowed
     or new.request_sha256 is distinct from expected_sha256
     or new.request_snapshot is distinct from pg_catalog.jsonb_build_object(
       'schemaVersion', 'veroxa-media-upload-request-v1',
       'restaurantId', new.restaurant_id,
       'actorId', new.actor_id,
       'clientIdempotencyKey', new.client_idempotency_key,
       'originalSha256', session.original_sha256,
       'mimeType', session.declared_mime_type,
       'fileSize', session.declared_file_size,
       'originalFileName', session.original_file_name,
       'usageScope', session.usage_scope,
       'expiresOn', session.expires_on,
       'requestedAssociation', session.requested_association,
       'associationNote', session.association_note,
       'ownerAttestation', pg_catalog.jsonb_build_object(
         'schemaVersion', 'veroxa-media-owner-attestation-v1',
         'ownerRightsAccepted', true,
         'currentOfferingAccepted', session.requested_association =
           'represents_current_restaurant_offering'
       ),
       'externalWriteAllowed', false
     ) then
    raise exception using errcode = '23514',
      message = 'media_upload_owner_attestation_invalid';
  end if;
  return new;
end;
$$;
revoke all on function
  veroxa_private.guard_media_upload_session_alias_v1()
  from public, anon, authenticated, service_role;
