#!/usr/bin/env bash
set -Eeuo pipefail

umask 077

readonly source_database_url="${VEROXA_TEST_DATABASE_URL:-}"
readonly rpc_signature='public.veroxa_register_durable_intake_v1(uuid,text)'
readonly actor_id='16000000-0000-4000-8000-000000000371'
readonly truth_confirmer_id='17000000-0000-4000-8000-000000000371'
readonly auth_session_id='18000000-0000-4000-8000-000000000371'
readonly auth_session_aal='aal1'
readonly auth_session_amr='[{"method":"password"}]'
readonly tenant_id='26000000-0000-4000-8000-000000000371'
readonly upload_intent_id='36000000-0000-4000-8000-000000000371'
readonly upload_session_id='46000000-0000-4000-8000-000000000371'
readonly object_binding_id='56000000-0000-4000-8000-000000000371'
readonly storage_observation_id='66000000-0000-4000-8000-000000000371'
readonly association_truth_id='76000000-0000-4000-8000-000000000371'
readonly association_truth_successor_id='77000000-0000-4000-8000-000000000371'
readonly association_truth_probe_id='78000000-0000-4000-8000-000000000371'
readonly registration_admission_id='a6000000-0000-4000-8000-000000000371'
readonly registration_operation_id='b6000000-0000-4000-8000-000000000371'
readonly eligibility_decision_id='a7000000-0000-4000-8000-000000000371'
readonly eligibility_decision_key='b7000000-0000-4000-8000-000000000371'
readonly eligibility_quota_reservation_id='c7000000-0000-4000-8000-000000000371'
readonly reserved_transition_id='c6000000-0000-4000-8000-000000000371'
readonly stored_transition_id='d6000000-0000-4000-8000-000000000371'
readonly upload_intent_request_sha256='3703703703703703703703703703703703703703703703703703703703703703'
readonly registration_request_sha256='3713713713713713713713713713713713713713713713713713713713713713'
readonly changed_request_sha256='3723723723723723723723723723723723723723723723723723723723723723'

fail() {
  echo "durable-intake concurrency test: $*" >&2
  exit 1
}

for required_command in \
  chmod createdb date docker dropdb grep mktemp psql python3 rm rmdir sed sleep
do
  command -v "${required_command}" >/dev/null ||
    fail "required command is unavailable: ${required_command}"
done

[[ -n "${source_database_url}" ]] ||
  fail 'VEROXA_TEST_DATABASE_URL is required'

# Refuse every connection except the default loopback Supabase CLI database.
# This script never mutates that source database; it dumps it into a disposable
# clone and performs every fixture write in the clone.
python3 - "${source_database_url}" <<'PY'
import ipaddress
import sys
from urllib.parse import unquote, urlsplit

value = urlsplit(sys.argv[1])
if value.scheme not in {"postgres", "postgresql"}:
    raise SystemExit("VEROXA_TEST_DATABASE_URL must use postgres or postgresql")
if value.query or value.fragment:
    raise SystemExit("VEROXA_TEST_DATABASE_URL must not contain query or fragment data")
if value.username is None or unquote(value.username) != "postgres":
    raise SystemExit("VEROXA_TEST_DATABASE_URL must use the local postgres test role")
if value.hostname is None:
    raise SystemExit("VEROXA_TEST_DATABASE_URL must name a loopback host")
try:
    address = ipaddress.ip_address(value.hostname)
except ValueError:
    if value.hostname != "localhost":
        raise SystemExit("VEROXA_TEST_DATABASE_URL must name a loopback host")
else:
    if not address.is_loopback:
        raise SystemExit("VEROXA_TEST_DATABASE_URL must name a loopback host")
if value.port != 54322:
    raise SystemExit("VEROXA_TEST_DATABASE_URL must use Supabase CLI port 54322")
if unquote(value.path.lstrip("/")) != "postgres":
    raise SystemExit("VEROXA_TEST_DATABASE_URL must name the local postgres database")
PY

# The Supabase CLI database is PostgreSQL 17, while a hosted runner may expose
# an older host pg_dump/pg_restore. Resolve exactly the one running CLI database
# container and use its version-matched archive binaries. This also keeps the
# clone path independent of mutable runner packages or outbound package fetches.
mapfile -t database_containers < <(
  docker ps --filter 'name=supabase_db_' --format '{{.ID}}'
)
[[ "${#database_containers[@]}" -eq 1 ]] ||
  fail 'exactly one local Supabase database container is required'
readonly database_container_id="${database_containers[0]}"
[[ "${database_container_id}" =~ ^[0-9a-f]{12,64}$ ]] ||
  fail 'the local Supabase database container identity is malformed'

database_container_readback="$(
  docker inspect \
    --format '{{.Name}}|{{.State.Running}}' \
    "${database_container_id}"
)" || fail 'the local Supabase database container is unavailable'
[[ "${database_container_readback}" =~ ^/supabase_db_[A-Za-z0-9_.-]+\|true$ ]] ||
  fail 'the local Supabase database container readback is not exact'

database_container_ports="$(
  docker port "${database_container_id}" 5432/tcp
)" || fail 'the local Supabase database port mapping is unavailable'
grep -Eq '(^|:)54322$' <<<"${database_container_ports}" ||
  fail 'the local Supabase database container is not bound to CLI port 54322'

export PGCONNECT_TIMEOUT=5
export PGAPPNAME='veroxa-t036-concurrency-source-readonly'

source_server_version_num="$({
  psql \
    --dbname="${source_database_url}" \
    --no-psqlrc \
    --set=ON_ERROR_STOP=1 \
    --tuples-only \
    --no-align \
    --command='show server_version_num'
} 2>/dev/null)" || fail 'the local Supabase server version is unavailable'
source_server_version_num="$(
  sed 's/[[:space:]]//g' <<<"${source_server_version_num}"
)"
[[ "${source_server_version_num}" =~ ^[0-9]{6}$ ]] ||
  fail 'the local Supabase server version is malformed'
readonly source_server_major="$((10#${source_server_version_num} / 10000))"

container_pg_dump_version="$(
  docker exec -i "${database_container_id}" pg_dump --version
)" || fail 'the container-local pg_dump is unavailable'
[[ "${container_pg_dump_version}" =~ ^pg_dump\ \(PostgreSQL\)\ ([0-9]+)(\.[0-9]+)*$ ]] ||
  fail 'the container-local pg_dump version is malformed'
readonly container_pg_dump_major="${BASH_REMATCH[1]}"

container_pg_restore_version="$(
  docker exec -i "${database_container_id}" pg_restore --version
)" || fail 'the container-local pg_restore is unavailable'
[[ "${container_pg_restore_version}" =~ ^pg_restore\ \(PostgreSQL\)\ ([0-9]+)(\.[0-9]+)*$ ]] ||
  fail 'the container-local pg_restore version is malformed'
readonly container_pg_restore_major="${BASH_REMATCH[1]}"

[[ "${source_server_major}" == '17' ]] ||
  fail 'the local Supabase server is not PostgreSQL 17'
[[ "${container_pg_dump_major}" == "${source_server_major}" ]] ||
  fail 'container-local pg_dump does not match the source server major version'
[[ "${container_pg_restore_major}" == "${source_server_major}" ]] ||
  fail 'container-local pg_restore does not match the source server major version'

source_identity_sql="
  select current_database(), current_user,
    exists (
      select 1
      from pg_catalog.pg_proc procedure
      join pg_catalog.pg_roles owner_role
        on owner_role.oid = procedure.proowner
      where procedure.oid = pg_catalog.to_regprocedure('${rpc_signature}')
        and procedure.prosecdef
        and coalesce(
          pg_catalog.array_to_string(procedure.proconfig, ','), ''
        ) like '%search_path=pg_catalog%'
        and owner_role.rolname = 'veroxa_durable_intake_rpc_owner_v1'
        and not owner_role.rolcanlogin
        and not owner_role.rolinherit
        and not owner_role.rolbypassrls
        and not owner_role.rolreplication
        and not owner_role.rolsuper
        and not owner_role.rolcreaterole
        and not owner_role.rolcreatedb
        and not pg_catalog.has_schema_privilege(
          owner_role.oid, 'veroxa_private', 'USAGE'
        )
        and not pg_catalog.has_schema_privilege(
          owner_role.oid, 'auth', 'USAGE'
        )
        and not exists (
          select 1
          from pg_catalog.unnest(array[
            'SELECT', 'INSERT', 'UPDATE', 'DELETE',
            'TRUNCATE', 'REFERENCES', 'TRIGGER'
          ]) auth_privilege(privilege_name)
          where pg_catalog.has_table_privilege(
            owner_role.oid, 'auth.sessions', privilege_name
          )
        )
        and not exists (
          select 1
          from pg_catalog.pg_attribute auth_session_column
          cross join pg_catalog.unnest(array[
            'SELECT', 'INSERT', 'UPDATE', 'REFERENCES'
          ]) auth_column_privilege(privilege_name)
          where auth_session_column.attrelid = 'auth.sessions'::regclass
            and auth_session_column.attnum > 0
            and not auth_session_column.attisdropped
            and pg_catalog.has_column_privilege(
              owner_role.oid, 'auth.sessions',
              auth_session_column.attname,
              privilege_name
            )
        )
        and exists (
          select 1
          from pg_catalog.pg_proc helper
          join pg_catalog.pg_roles helper_owner
            on helper_owner.oid = helper.proowner
          cross join lateral (
            select pg_catalog.regexp_replace(
              pg_catalog.lower(pg_catalog.pg_get_functiondef(helper.oid)),
              '[[:space:]]+', ' ', 'g'
            ) as definition
          ) helper_source
          where helper.oid = pg_catalog.to_regprocedure(
            'veroxa_private.lock_durable_intake_auth_session_v1(uuid,uuid)'
          )
            and helper_owner.rolname = 'postgres'
            and helper.prosecdef
            and helper.provolatile = 'v'
            and helper.proretset
            and pg_catalog.pg_get_function_result(helper.oid) =
              'TABLE(session_found boolean, session_not_after timestamp with time zone)'
            and pg_catalog.cardinality(
              coalesce(helper.proconfig, '{}'::text[])
            ) = 2
            and helper.proconfig @> array[
              'search_path=pg_catalog',
              'row_security=on'
            ]::text[]
            and helper_source.definition like
              '%from auth.sessions session_record%'
            and helper_source.definition like
              '%session_record.id = p_auth_session_id%'
            and helper_source.definition like
              '%session_record.user_id = p_actor_id%'
            and helper_source.definition like '%for share%'
            and helper_source.definition not like '%execute %'
            and pg_catalog.has_function_privilege(
              owner_role.oid, helper.oid, 'EXECUTE'
            )
            and (
              select pg_catalog.count(*)
              from pg_catalog.aclexplode(
                coalesce(
                  helper.proacl,
                  pg_catalog.acldefault('f', helper.proowner)
                )
              ) helper_acl
              where helper_acl.privilege_type = 'EXECUTE'
            ) = 2
            and exists (
              select 1
              from pg_catalog.aclexplode(
                coalesce(
                  helper.proacl,
                  pg_catalog.acldefault('f', helper.proowner)
                )
              ) helper_acl
              where helper_acl.privilege_type = 'EXECUTE'
                and helper_acl.grantor = helper.proowner
                and helper_acl.grantee = owner_role.oid
                and not helper_acl.is_grantable
            )
            and not exists (
              select 1
              from pg_catalog.aclexplode(
                coalesce(
                  helper.proacl,
                  pg_catalog.acldefault('f', helper.proowner)
                )
              ) helper_acl
              where helper_acl.privilege_type = 'EXECUTE'
                and (
                  helper_acl.grantor <> helper.proowner
                  or helper_acl.grantee not in (
                    helper.proowner, owner_role.oid
                  )
                )
            )
        )
        and case
          when pg_catalog.current_setting('server_version_num')::integer >= 160000
          then (
            select pg_catalog.count(*) = 1
              and coalesce(
                pg_catalog.bool_and(
                  role_membership.roleid = owner_role.oid
                  and role_membership.member = (
                    select migrator_role.oid
                    from pg_catalog.pg_roles migrator_role
                    where migrator_role.rolname = 'postgres'
                  )
                  and role_membership.grantor = 10::oid
                  and role_membership.admin_option
                  and (pg_catalog.to_jsonb(role_membership)->>'inherit_option')::boolean
                    is false
                  and (pg_catalog.to_jsonb(role_membership)->>'set_option')::boolean
                    is false
                ),
                false
              )
            from pg_catalog.pg_auth_members role_membership
            where role_membership.roleid = owner_role.oid
               or role_membership.member = owner_role.oid
          )
          else not exists (
            select 1
            from pg_catalog.pg_auth_members role_membership
            where role_membership.roleid = owner_role.oid
               or role_membership.member = owner_role.oid
          )
        end
        and (
          select pg_catalog.count(*)
          from pg_catalog.pg_proc owned_procedure
          where owned_procedure.proowner = owner_role.oid
        ) = 12
        and exists (
          select 1
          from pg_catalog.pg_trigger truth_lock_trigger
          join pg_catalog.pg_class truth_relation
            on truth_relation.oid = truth_lock_trigger.tgrelid
          join pg_catalog.pg_namespace truth_namespace
            on truth_namespace.oid = truth_relation.relnamespace
          join pg_catalog.pg_proc truth_lock_function
            on truth_lock_function.oid = truth_lock_trigger.tgfoid
          where truth_namespace.nspname = 'public'
            and truth_relation.relname = 'veroxa_restaurant_truth_fields'
            and truth_lock_trigger.tgname =
              'aa_veroxa_truth_restaurant_lock_v4'
            and truth_lock_trigger.tgenabled = 'O'
            and not truth_lock_trigger.tgisinternal
            and pg_catalog.lower(
              pg_catalog.pg_get_functiondef(truth_lock_function.oid)
            ) like '%veroxa-truth-v4:%'
            and pg_catalog.lower(
              pg_catalog.pg_get_functiondef(truth_lock_function.oid)
            ) like '%new.restaurant_id%'
        )
        and not exists (
          select 1
          from (
            values
              ('veroxa_private.durable_intake_sha256_jsonb_v1(jsonb)'),
              ('veroxa_private.durable_intake_authority_sha256_v1(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,public.veroxa_role_v1)'),
              ('veroxa_private.canonicalize_registration_eligibility_v1()'),
              ('veroxa_private.canonicalize_registration_admission_v1()'),
              ('veroxa_private.canonicalize_digest_evidence_v1()'),
              ('veroxa_private.reject_durable_intake_history_mutation_v1()'),
              ('veroxa_private.reject_durable_intake_state_history_mutation_v1()'),
              ('veroxa_private.guard_durable_storage_observation_v1()'),
              ('veroxa_private.guard_durable_upload_session_cas_v1()'),
              ('veroxa_private.current_user_has_durable_intake_membership_v1(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text,public.veroxa_role_v1)'),
              ('veroxa_private.current_user_has_active_durable_intake_membership_v1(uuid,uuid,public.veroxa_role_v1)'),
              ('public.veroxa_register_durable_intake_v1(uuid,text)')
          ) as expected_owner_function(signature)
          left join pg_catalog.pg_proc owned_function
            on owned_function.oid = pg_catalog.to_regprocedure(
              expected_owner_function.signature
            )
          where owned_function.oid is null
             or owned_function.proowner <> owner_role.oid
             or exists (
               select 1
               from pg_catalog.aclexplode(
                 coalesce(
                   owned_function.proacl,
                   pg_catalog.acldefault('f', owned_function.proowner)
                 )
               ) owned_function_acl
               where owned_function_acl.privilege_type = 'EXECUTE'
                 and owned_function_acl.grantee <>
                   owned_function.proowner
             )
        )
        and not exists (
          select 1
          from pg_catalog.pg_class private_relation
          join pg_catalog.pg_namespace private_namespace
            on private_namespace.oid = private_relation.relnamespace
          where private_namespace.nspname = 'veroxa_private'
            and private_relation.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
            and (
              pg_catalog.has_table_privilege(
                owner_role.oid, private_relation.oid, 'SELECT'
              )
              or pg_catalog.has_table_privilege(
                owner_role.oid, private_relation.oid, 'INSERT'
              )
              or pg_catalog.has_table_privilege(
                owner_role.oid, private_relation.oid, 'UPDATE'
              )
              or pg_catalog.has_table_privilege(
                owner_role.oid, private_relation.oid, 'DELETE'
              )
              or pg_catalog.has_table_privilege(
                owner_role.oid, private_relation.oid, 'TRUNCATE'
              )
              or pg_catalog.has_table_privilege(
                owner_role.oid, private_relation.oid, 'REFERENCES'
              )
              or pg_catalog.has_table_privilege(
                owner_role.oid, private_relation.oid, 'TRIGGER'
              )
            )
        )
        and not exists (
          select 1
          from pg_catalog.aclexplode(
            coalesce(
              procedure.proacl,
              pg_catalog.acldefault('f', procedure.proowner)
            )
          ) function_acl
          where function_acl.privilege_type = 'EXECUTE'
            and function_acl.grantee <> procedure.proowner
        )
    )
    and not pg_catalog.has_function_privilege(
      'anon', '${rpc_signature}', 'EXECUTE'
    )
    and not pg_catalog.has_function_privilege(
      'authenticated', '${rpc_signature}', 'EXECUTE'
    )
    and not pg_catalog.has_function_privilege(
      'service_role', '${rpc_signature}', 'EXECUTE'
    )
"
source_identity="$({
  psql \
    --dbname="${source_database_url}" \
    --no-psqlrc \
    --set=ON_ERROR_STOP=1 \
    --tuples-only \
    --no-align \
    --command="${source_identity_sql}" \
    --field-separator='|'
} 2>/dev/null)" || fail 'the local Supabase test database is unavailable'
[[ "${source_identity}" == 'postgres|postgres|t' ]] ||
  fail 'the local source identity or T036 RPC signature is not exact'

# pg_cron is intentionally installed only in the Supabase CLI database named
# "postgres". A disposable clone has a different database name, so restoring
# the extension there would fail before the T036 proof can run. Bind its exact
# source identity before the dump; the clone pipeline excludes only this
# platform extension and its dedicated cron schema boundary. The exact TOC
# exact use-list below removes only its three scoped default ACLs, while the
# final readback proves the source extension, schema, and ACL inventory did not
# change during the disposable proof.
source_pg_cron_identity_sql="
  select extension.extname, extension.extversion,
    extension_namespace.nspname, owner_role.rolname,
    (
      select pg_catalog.count(*)
      from pg_catalog.pg_namespace cron_namespace
      where cron_namespace.nspname = 'cron'
    ),
    (
      select pg_catalog.count(*)
      from pg_catalog.pg_depend dependency
      join pg_catalog.pg_namespace cron_namespace
        on cron_namespace.oid = dependency.objid
      where dependency.classid =
          'pg_catalog.pg_namespace'::pg_catalog.regclass
        and dependency.objsubid = 0
        and dependency.refclassid =
          'pg_catalog.pg_extension'::pg_catalog.regclass
        and dependency.refobjid = extension.oid
        and dependency.deptype = 'e'
        and cron_namespace.nspname = 'cron'
    ),
    (
      select pg_catalog.count(*)
      from pg_catalog.pg_default_acl default_acl
      join pg_catalog.pg_namespace cron_namespace
        on cron_namespace.oid = default_acl.defaclnamespace
      where cron_namespace.nspname = 'cron'
    ),
    (
      select pg_catalog.count(*) = 3
        and pg_catalog.count(distinct default_acl.defaclobjtype) = 3
        and pg_catalog.bool_and(
          default_acl_owner.rolname = 'supabase_admin'
          and default_acl.defaclobjtype in ('r', 'S', 'f')
        )
      from pg_catalog.pg_default_acl default_acl
      join pg_catalog.pg_namespace cron_namespace
        on cron_namespace.oid = default_acl.defaclnamespace
      join pg_catalog.pg_roles default_acl_owner
        on default_acl_owner.oid = default_acl.defaclrole
      where cron_namespace.nspname = 'cron'
    ),
    (
      select cron_namespace_owner.rolname || ':' ||
        coalesce(cron_namespace.nspacl::text, '<null>')
      from pg_catalog.pg_namespace cron_namespace
      join pg_catalog.pg_roles cron_namespace_owner
        on cron_namespace_owner.oid = cron_namespace.nspowner
      where cron_namespace.nspname = 'cron'
    ),
    (
      select pg_catalog.string_agg(
        default_acl_owner.rolname || ':' ||
          default_acl.defaclobjtype::text || ':' ||
          coalesce(default_acl.defaclacl::text, '<null>'),
        ';' order by default_acl_owner.rolname,
          default_acl.defaclobjtype::text, default_acl.defaclacl::text
      )
      from pg_catalog.pg_default_acl default_acl
      join pg_catalog.pg_namespace cron_namespace
        on cron_namespace.oid = default_acl.defaclnamespace
      join pg_catalog.pg_roles default_acl_owner
        on default_acl_owner.oid = default_acl.defaclrole
      where cron_namespace.nspname = 'cron'
    )
  from pg_catalog.pg_extension extension
  join pg_catalog.pg_namespace extension_namespace
    on extension_namespace.oid = extension.extnamespace
  join pg_catalog.pg_roles owner_role
    on owner_role.oid = extension.extowner
  where extension.extname = 'pg_cron'
"
source_pg_cron_identity="$({
  psql \
    --dbname="${source_database_url}" \
    --no-psqlrc \
    --set=ON_ERROR_STOP=1 \
    --tuples-only \
    --no-align \
    --field-separator='|' \
    --command="${source_pg_cron_identity_sql}"
})" || fail 'the local source pg_cron identity is unavailable'
[[ "${source_pg_cron_identity}" =~ ^pg_cron\|[^\|[:space:]]+\|pg_catalog\|[A-Za-z_][A-Za-z0-9_-]*\|1\|1\|3\|t\|[^\|[:space:]]+\|[^\|[:space:]]+$ ]] ||
  fail 'the local source pg_cron identity is not exact'

sandbox_database="veroxa_t036_${BASHPID}_$(date +%s%N)"
[[ "${sandbox_database}" =~ ^veroxa_t036_[0-9]+_[0-9]{10,19}$ ]] ||
  fail 'generated sandbox database name failed validation'
[[ "${#sandbox_database}" -le 63 ]] ||
  fail 'generated sandbox database name is too long'

mapfile -t sandbox_url_parts < <(
  python3 - "${source_database_url}" "${sandbox_database}" <<'PY'
import sys
from urllib.parse import urlsplit, urlunsplit

source = urlsplit(sys.argv[1])
sandbox = sys.argv[2]
raw_userinfo, separator, raw_hostinfo = source.netloc.rpartition("@")
raw_username, password_separator, raw_password = raw_userinfo.partition(":")
if not separator or not password_separator or not raw_password:
    raise SystemExit("the local Supabase URL must contain a password")
print(urlunsplit((source.scheme, source.netloc, f"/{sandbox}", "", "")))
print(urlunsplit((
    source.scheme,
    f"supabase_admin:{raw_password}@{raw_hostinfo}",
    f"/{sandbox}",
    "",
    "",
)))
PY
)
[[ "${#sandbox_url_parts[@]}" -eq 2 ]] ||
  fail 'could not construct the sandbox database URLs'
readonly sandbox_database_url="${sandbox_url_parts[0]}"
readonly sandbox_restore_database_url="${sandbox_url_parts[1]}"

authority_database="veroxa_t036_authority_${BASHPID}_$(date +%s%N)"
[[ "${authority_database}" =~ ^veroxa_t036_authority_[0-9]+_[0-9]{10,19}$ ]] ||
  fail 'generated authority sandbox database name failed validation'
[[ "${#authority_database}" -le 63 ]] ||
  fail 'generated authority sandbox database name is too long'
mapfile -t authority_url_parts < <(
  python3 - "${source_database_url}" "${authority_database}" <<'PY'
import sys
from urllib.parse import urlsplit, urlunsplit

source = urlsplit(sys.argv[1])
sandbox = sys.argv[2]
print(urlunsplit((source.scheme, source.netloc, f"/{sandbox}", "", "")))
PY
)
[[ "${#authority_url_parts[@]}" -eq 1 ]] ||
  fail 'could not construct the authority sandbox database URL'
readonly authority_database_url="${authority_url_parts[0]}"

truth_database="veroxa_t036_truth_${BASHPID}_$(date +%s%N)"
[[ "${truth_database}" =~ ^veroxa_t036_truth_[0-9]+_[0-9]{10,19}$ ]] ||
  fail 'generated truth sandbox database name failed validation'
[[ "${#truth_database}" -le 63 ]] ||
  fail 'generated truth sandbox database name is too long'
mapfile -t truth_url_parts < <(
  python3 - "${source_database_url}" "${truth_database}" <<'PY'
import sys
from urllib.parse import urlsplit, urlunsplit

source = urlsplit(sys.argv[1])
sandbox = sys.argv[2]
print(urlunsplit((source.scheme, source.netloc, f"/{sandbox}", "", "")))
PY
)
[[ "${#truth_url_parts[@]}" -eq 1 ]] ||
  fail 'could not construct the truth sandbox database URL'
readonly truth_database_url="${truth_url_parts[0]}"

session_database="veroxa_t036_session_${BASHPID}_$(date +%s%N)"
[[ "${session_database}" =~ ^veroxa_t036_session_[0-9]+_[0-9]{10,19}$ ]] ||
  fail 'generated Auth-session sandbox database name failed validation'
[[ "${#session_database}" -le 63 ]] ||
  fail 'generated Auth-session sandbox database name is too long'
mapfile -t session_url_parts < <(
  python3 - "${source_database_url}" "${session_database}" <<'PY'
import sys
from urllib.parse import urlsplit, urlunsplit

source = urlsplit(sys.argv[1])
sandbox = sys.argv[2]
print(urlunsplit((source.scheme, source.netloc, f"/{sandbox}", "", "")))
PY
)
[[ "${#session_url_parts[@]}" -eq 1 ]] ||
  fail 'could not construct the Auth-session sandbox database URL'
readonly session_database_url="${session_url_parts[0]}"

run_directory="$(mktemp -d "${TMPDIR:-/tmp}/veroxa-t036-concurrency.XXXXXXXX")"
readonly database_dump="${run_directory}/database.dump"
readonly database_toc="${run_directory}/database.toc"
readonly database_restore_toc="${run_directory}/database-restore.toc"
readonly container_restore_toc="/tmp/${sandbox_database}.restore.list"
[[ "${container_restore_toc}" =~ ^/tmp/veroxa_t036_[0-9]+_[0-9]{10,19}\.restore\.list$ ]] ||
  fail 'the container restore-list path is malformed'
readonly first_result="${run_directory}/first.json"
readonly first_error="${run_directory}/first.err"
readonly second_result="${run_directory}/second.json"
readonly second_error="${run_directory}/second.err"
readonly conflict_result="${run_directory}/conflict.out"
readonly conflict_error="${run_directory}/conflict.err"
readonly refreshed_result="${run_directory}/refreshed.out"
readonly refreshed_error="${run_directory}/refreshed.err"
readonly authority_drift_result="${run_directory}/authority-drift.out"
readonly authority_drift_error="${run_directory}/authority-drift.err"
readonly authority_result="${run_directory}/authority.out"
readonly authority_error="${run_directory}/authority.err"
readonly revoker_result="${run_directory}/revoker.out"
readonly revoker_error="${run_directory}/revoker.err"
readonly truth_result="${run_directory}/truth.out"
readonly truth_error="${run_directory}/truth.err"
readonly truth_revoker_result="${run_directory}/truth-revoker.out"
readonly truth_revoker_error="${run_directory}/truth-revoker.err"
readonly session_result="${run_directory}/session.out"
readonly session_error="${run_directory}/session.err"
readonly session_revoker_result="${run_directory}/session-revoker.out"
readonly session_revoker_error="${run_directory}/session-revoker.err"

sandbox_created=0
authority_sandbox_created=0
truth_sandbox_created=0
session_sandbox_created=0
container_restore_toc_created=0
cleanup() {
  local original_status=$?
  local cleanup_status=0
  trap - EXIT INT TERM

  if [[ "${container_restore_toc_created}" == '1' ]]; then
    if [[ "${container_restore_toc}" =~ ^/tmp/veroxa_t036_[0-9]+_[0-9]{10,19}\.restore\.list$ ]]; then
      docker exec -i "${database_container_id}" \
        rm -f -- "${container_restore_toc}" >/dev/null 2>&1 || cleanup_status=1
    else
      cleanup_status=1
    fi
  fi

  if [[ "${session_sandbox_created}" == '1' ]]; then
    if [[ "${session_database}" =~ ^veroxa_t036_session_[0-9]+_[0-9]{10,19}$ ]]; then
      PGAPPNAME='veroxa-t036-session-cleanup' \
        dropdb \
          --maintenance-db="${source_database_url}" \
          --if-exists \
          --force \
          "${session_database}" >/dev/null 2>&1 || cleanup_status=1
    else
      cleanup_status=1
    fi
  fi

  if [[ "${truth_sandbox_created}" == '1' ]]; then
    if [[ "${truth_database}" =~ ^veroxa_t036_truth_[0-9]+_[0-9]{10,19}$ ]]; then
      PGAPPNAME='veroxa-t036-truth-cleanup' \
        dropdb \
          --maintenance-db="${source_database_url}" \
          --if-exists \
          --force \
          "${truth_database}" >/dev/null 2>&1 || cleanup_status=1
    else
      cleanup_status=1
    fi
  fi

  if [[ "${authority_sandbox_created}" == '1' ]]; then
    if [[ "${authority_database}" =~ ^veroxa_t036_authority_[0-9]+_[0-9]{10,19}$ ]]; then
      PGAPPNAME='veroxa-t036-authority-cleanup' \
        dropdb \
          --maintenance-db="${source_database_url}" \
          --if-exists \
          --force \
          "${authority_database}" >/dev/null 2>&1 || cleanup_status=1
    else
      cleanup_status=1
    fi
  fi

  if [[ "${sandbox_created}" == '1' ]]; then
    if [[ "${sandbox_database}" =~ ^veroxa_t036_[0-9]+_[0-9]{10,19}$ ]]; then
      PGAPPNAME='veroxa-t036-concurrency-cleanup' \
        dropdb \
          --maintenance-db="${source_database_url}" \
          --if-exists \
          --force \
          "${sandbox_database}" >/dev/null 2>&1 || cleanup_status=1
    else
      cleanup_status=1
    fi
  fi

  rm -f \
    "${database_dump}" "${database_toc}" "${database_restore_toc}" \
    "${first_result}" "${first_error}" \
    "${second_result}" "${second_error}" \
    "${conflict_result}" "${conflict_error}" \
    "${refreshed_result}" "${refreshed_error}" \
    "${authority_drift_result}" "${authority_drift_error}" \
    "${authority_result}" "${authority_error}" \
    "${revoker_result}" "${revoker_error}" \
    "${truth_result}" "${truth_error}" \
    "${truth_revoker_result}" "${truth_revoker_error}" \
    "${session_result}" "${session_error}" \
    "${session_revoker_result}" "${session_revoker_error}" || cleanup_status=1
  rmdir "${run_directory}" 2>/dev/null || cleanup_status=1

  if [[ "${original_status}" -eq 0 && "${cleanup_status}" -ne 0 ]]; then
    echo 'durable-intake concurrency test: sandbox cleanup failed' >&2
    exit 1
  fi
  exit "${original_status}"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

PGAPPNAME='veroxa-t036-concurrency-create' \
  createdb \
    --maintenance-db="${source_database_url}" \
    --template=template0 \
    "${sandbox_database}"
sandbox_created=1

# Keep ownership, ACLs, RLS, and SECURITY DEFINER boundaries intact so the
# sandbox starts as an exact security copy. The validated source connection is
# the demoted local postgres role, which can read the local CLI database but
# cannot restore objects owned by Supabase's reserved platform roles. Use the
# local CLI image's fixed supabase_admin superuser only for this bounded restore
# into the disposable database. Its URL is derived from the already validated
# loopback-only URL, and no reserved-role membership is created or changed.
# Subscriptions are intentionally excluded so restoring a test sandbox can
# never initiate a provider or other outbound database connection.
docker exec -i \
  --env PGAPPNAME='veroxa-t036-concurrency-dump' \
  --env PGOPTIONS='-c default_transaction_read_only=on' \
  "${database_container_id}" \
  pg_dump \
    --username=postgres \
    --dbname=postgres \
    --no-password \
    --format=custom \
    --no-subscriptions \
    --exclude-extension=pg_cron \
    >"${database_dump}"
chmod 600 "${database_dump}"
[[ -s "${database_dump}" ]] || fail 'the version-matched database dump is empty'

# Derive an exact use-list from the complete version-matched TOC. PostgreSQL's
# schema-exclusion selector deliberately suppresses otherwise unrelated ACL
# entries whose dependency cannot be selected safely, so it is too broad for
# this proof. Comment out only the three source-fingerprinted cron DEFAULT ACL
# entries, then prove that the active use-list differs by exactly those three
# entries and nothing else.
docker exec -i \
  "${database_container_id}" \
  pg_restore --list \
  <"${database_dump}" \
  >"${database_toc}"
chmod 600 "${database_toc}"
[[ -s "${database_toc}" ]] ||
  fail 'the version-matched archive TOC readback is empty'

python3 - "${database_toc}" "${database_restore_toc}" <<'PY'
from collections import Counter
from pathlib import Path
import re
import sys


default_acl_pattern = re.compile(
    r"[0-9]+ [0-9]+ DEFAULT ACL cron "
    r"DEFAULT PRIVILEGES FOR (TABLES|FUNCTIONS|SEQUENCES) supabase_admin"
)
expected_classes = {"TABLES", "FUNCTIONS", "SEQUENCES"}


def parse_entry(raw_line: str) -> str | None:
    line = raw_line.strip()
    if not line or line.startswith(";"):
        return None
    dump_id, separator, entry = line.partition(";")
    if separator != ";" or not dump_id.isdigit() or not entry.startswith(" "):
        raise SystemExit("the version-matched archive TOC is malformed")
    return entry.strip()


def read_entries(path: str) -> Counter[str]:
    entries: Counter[str] = Counter()
    for raw_line in Path(path).read_text(encoding="utf-8").splitlines():
        entry = parse_entry(raw_line)
        if entry is None:
            continue
        entries[entry] += 1
    if not entries:
        raise SystemExit("the version-matched archive TOC has no entries")
    return entries


source_path = Path(sys.argv[1])
restore_path = Path(sys.argv[2])
source_lines = source_path.read_text(encoding="utf-8").splitlines(keepends=True)
restore_lines: list[str] = []
commented_classes: set[str] = set()
for raw_line in source_lines:
    entry = parse_entry(raw_line)
    match = default_acl_pattern.fullmatch(entry) if entry is not None else None
    if match is None:
        restore_lines.append(raw_line)
        continue
    acl_class = match.group(1)
    if acl_class in commented_classes:
        raise SystemExit("the cron DEFAULT ACL use-list entry is duplicated")
    commented_classes.add(acl_class)
    restore_lines.append(";" + raw_line)

if commented_classes != expected_classes:
    raise SystemExit("the exact cron DEFAULT ACL use-list entries are unavailable")
restore_path.write_text("".join(restore_lines), encoding="utf-8")

complete = read_entries(str(source_path))
selected = read_entries(str(restore_path))
added = selected - complete
removed = complete - selected


def fail_delta(message: str) -> None:
    diagnostics = sorted(
        (label, entry, count)
        for label, entries in (("added", added), ("removed", removed))
        for entry, count in entries.items()
    )
    diagnostic_limit = 32
    for label, entry, count in diagnostics[:diagnostic_limit]:
        print(
            f"cron TOC diagnostic: {label} count={count} entry={entry}",
            file=sys.stderr,
        )
    if len(diagnostics) > diagnostic_limit:
        print(
            "cron TOC diagnostic: "
            f"omitted_entries={len(diagnostics) - diagnostic_limit}",
            file=sys.stderr,
        )
    raise SystemExit(message)


if added or sum(removed.values()) != 3:
    fail_delta("the exact restore use-list changed an unexpected TOC entry")

observed_classes: set[str] = set()
for entry, count in removed.items():
    if count != 1:
        fail_delta("the exact restore use-list delta is not exact")
    match = default_acl_pattern.fullmatch(entry)
    if match is None:
        fail_delta("the exact restore use-list delta is not exact")
    observed_classes.add(match.group(1))
if observed_classes != expected_classes:
    fail_delta("the restore use-list did not remove the exact ACL classes")
PY
chmod 600 "${database_restore_toc}"
[[ -s "${database_restore_toc}" ]] ||
  fail 'the exact restore use-list is empty'

database_restore_toc_sha256="$({
  python3 - "${database_restore_toc}" <<'PY'
from hashlib import sha256
from pathlib import Path
import sys


print(sha256(Path(sys.argv[1]).read_bytes()).hexdigest())
PY
})" || fail 'could not hash the exact restore use-list'
[[ "${database_restore_toc_sha256}" =~ ^[0-9a-f]{64}$ ]] ||
  fail 'the exact restore use-list hash is malformed'

docker exec -i "${database_container_id}" \
  test ! -e "${container_restore_toc}" ||
  fail 'the container-local restore use-list path is not fresh'
container_restore_toc_created=1
docker cp \
  "${database_restore_toc}" \
  "${database_container_id}:${container_restore_toc}" >/dev/null ||
  fail 'could not copy the exact restore use-list into the database container'
docker exec -i "${database_container_id}" \
  chmod 600 "${container_restore_toc}" ||
  fail 'could not protect the container-local restore use-list'
container_restore_toc_readback="$({
  docker exec -i "${database_container_id}" \
    sha256sum -- "${container_restore_toc}"
})" || fail 'could not hash the container-local restore use-list'
[[ "${container_restore_toc_readback}" =~ ^([0-9a-f]{64})[[:space:]]+(/tmp/veroxa_t036_[0-9]+_[0-9]{10,19}\.restore\.list)$ ]] ||
  fail 'the container-local restore use-list readback is malformed'
[[ "${BASH_REMATCH[1]}" == "${database_restore_toc_sha256}" &&
  "${BASH_REMATCH[2]}" == "${container_restore_toc}" ]] ||
  fail 'the container-local restore use-list readback is not exact'
restore_identity="$({
  PGAPPNAME='veroxa-t036-concurrency-restore-identity' \
    psql \
      --dbname="${sandbox_restore_database_url}" \
      --no-psqlrc \
      --set=ON_ERROR_STOP=1 \
      --tuples-only \
      --no-align \
      --field-separator='|' \
      --command="
        select current_database(), current_user,
          role_record.rolsuper, role_record.rolcanlogin
        from pg_catalog.pg_roles role_record
        where role_record.rolname = current_user
      "
} 2>/dev/null)" || fail 'the local disposable restore identity is unavailable'
[[ "${restore_identity}" == "${sandbox_database}|supabase_admin|t|t" ]] ||
  fail 'the local disposable restore identity is not the exact CLI superuser'

# One transaction makes every restored owner, ACL, RLS policy, event trigger,
# and data row all-or-nothing. The privileged URL is never used against the
# source database and is discarded with this process.
docker exec -i \
  --env PGAPPNAME='veroxa-t036-concurrency-restore' \
  "${database_container_id}" \
  pg_restore \
    --username=supabase_admin \
    --dbname="${sandbox_database}" \
    --no-password \
    --use-list="${container_restore_toc}" \
    --exit-on-error \
    --single-transaction \
    <"${database_dump}"

sandbox_pg_cron_inventory="$({
  psql \
    --dbname="${sandbox_database_url}" \
    --no-psqlrc \
    --set=ON_ERROR_STOP=1 \
    --tuples-only \
    --no-align \
    --field-separator='|' \
    --command="
      select
        (
          select pg_catalog.count(*)
          from pg_catalog.pg_extension extension
          where extension.extname = 'pg_cron'
        ),
        (
          select pg_catalog.count(*)
          from pg_catalog.pg_namespace namespace
          where namespace.nspname = 'cron'
        )
    "
} 2>/dev/null)" || fail 'the disposable sandbox extension inventory is unavailable'
[[ "${sandbox_pg_cron_inventory}" == '0|0' ]] ||
  fail 'platform-only pg_cron objects entered the disposable sandbox'

export PGAPPNAME='veroxa-t036-concurrency-sandbox'

sandbox_identity="$({
  psql \
    --dbname="${sandbox_database_url}" \
    --no-psqlrc \
    --set=ON_ERROR_STOP=1 \
    --tuples-only \
    --no-align \
    --command="${source_identity_sql}" \
    --field-separator='|'
} 2>/dev/null)" || fail 'the disposable sandbox database is unavailable'
[[ "${sandbox_identity}" == "${sandbox_database}|postgres|t" ]] ||
  fail 'the disposable sandbox identity or RPC signature is not exact'

# Refuse a dirty durable-intake source. Even though the source is read-only,
# cloning unknown local rows would make counts ambiguous and risks exercising a
# developer fixture that was not created for this proof.
source_fingerprint_sql="
  select pg_catalog.jsonb_build_object(
    'upload_intents', (
      select pg_catalog.count(*)
      from veroxa_private.durable_intake_upload_intents_v1
    ),
    'object_bindings', (
      select pg_catalog.count(*)
      from veroxa_private.durable_intake_object_bindings_v1
    ),
    'storage_observations', (
      select pg_catalog.count(*)
      from veroxa_private.durable_intake_storage_observations_v1
    ),
    'admissions', (
      select pg_catalog.count(*)
      from veroxa_private.durable_intake_registration_admissions_v1
    ),
    'eligibility_decisions', (
      select pg_catalog.count(*)
      from veroxa_private.durable_intake_registration_eligibility_decisions_v1
    ),
    'roots', (
      select pg_catalog.count(*)
      from veroxa_private.durable_intake_correlation_roots_v1
    ),
    'rights', (
      select pg_catalog.count(*)
      from veroxa_private.durable_intake_rights_instructions_v1
    ),
    'associations', (
      select pg_catalog.count(*)
      from veroxa_private.durable_intake_association_instructions_v1
    ),
    'intakes', (
      select pg_catalog.count(*)
      from veroxa_private.durable_intakes_v1
    ),
    'jobs', (
      select pg_catalog.count(*)
      from veroxa_private.durable_intake_processing_jobs_v1
    ),
    'receipts', (
      select pg_catalog.count(*)
      from veroxa_private.durable_intake_receipts_v1
    ),
    'events', (
      select pg_catalog.count(*)
      from veroxa_private.durable_intake_audit_events_v1
    ),
    'sessions', (
      select pg_catalog.count(*)
      from veroxa_private.durable_intake_upload_sessions_v1
    ),
    'transitions', (
      select pg_catalog.count(*)
      from veroxa_private.durable_intake_upload_state_transitions_v1
    ),
    'recovery_claims', (
      select pg_catalog.count(*)
      from veroxa_private.durable_intake_recovery_claims_v1
    ),
    'recovery_bindings', (
      select pg_catalog.count(*)
      from veroxa_private.durable_intake_upload_recovery_bindings_v1
    ),
    'digest_evidence', (
      select pg_catalog.count(*)
      from veroxa_private.durable_intake_digest_evidence_v1
    ),
    'synthetic_restaurants', (
      select pg_catalog.count(*)
      from public.veroxa_restaurants
      where id = '${tenant_id}'::uuid
    ),
    'synthetic_auth_users', (
      select pg_catalog.count(*)
      from auth.users
      where id in (
        '${actor_id}'::uuid,
        '${truth_confirmer_id}'::uuid
      )
    ),
    'synthetic_auth_sessions', (
      select pg_catalog.count(*)
      from auth.sessions
      where id = '${auth_session_id}'::uuid
         or user_id in (
           '${actor_id}'::uuid,
           '${truth_confirmer_id}'::uuid
         )
    ),
    'synthetic_profiles', (
      select pg_catalog.count(*)
      from public.veroxa_user_profiles
      where user_id in (
        '${actor_id}'::uuid,
        '${truth_confirmer_id}'::uuid
      )
    ),
    'synthetic_memberships', (
      select pg_catalog.count(*)
      from public.veroxa_restaurant_members
      where user_id = '${actor_id}'::uuid
         or restaurant_id = '${tenant_id}'::uuid
    ),
    'synthetic_operational_scopes', (
      select pg_catalog.count(*)
      from veroxa_private.operational_restaurant_scope
      where scope_key = 't036_atomic_registration_concurrency'
         or restaurant_id = '${tenant_id}'::uuid
    ),
    'synthetic_identity_allowlist', (
      select pg_catalog.count(*)
      from veroxa_private.auth_identity_allowlist
      where email in (
        't036-concurrency-client@veroxa.test',
        't036-concurrency-truth-confirmer@veroxa.test'
      )
         or restaurant_id = '${tenant_id}'::uuid
    ),
    'synthetic_restaurant_truth', (
      select pg_catalog.count(*)
      from public.veroxa_restaurant_truth_fields
      where id in (
        '${association_truth_id}'::uuid,
        '${association_truth_successor_id}'::uuid,
        '${association_truth_probe_id}'::uuid
      )
         or restaurant_id = '${tenant_id}'::uuid
    )
  )::text
"
source_fingerprint="$({
  psql \
    --dbname="${source_database_url}" \
    --no-psqlrc \
    --set=ON_ERROR_STOP=1 \
    --tuples-only \
    --no-align \
    --command="${source_fingerprint_sql}"
} 2>/dev/null)" || fail 'could not read the local source fingerprint'
python3 - "${source_fingerprint}" <<'PY'
import json
import sys

expected = {
    "upload_intents",
    "object_bindings",
    "storage_observations",
    "admissions",
    "eligibility_decisions",
    "roots",
    "rights",
    "associations",
    "intakes",
    "jobs",
    "receipts",
    "events",
    "sessions",
    "transitions",
    "recovery_claims",
    "recovery_bindings",
    "digest_evidence",
    "synthetic_restaurants",
    "synthetic_auth_users",
    "synthetic_auth_sessions",
    "synthetic_profiles",
    "synthetic_memberships",
    "synthetic_operational_scopes",
    "synthetic_identity_allowlist",
    "synthetic_restaurant_truth",
}
try:
    fingerprint = json.loads(sys.argv[1])
except json.JSONDecodeError as error:
    raise SystemExit("the local source fingerprint was not valid JSON") from error
if set(fingerprint) != expected or any(value != 0 for value in fingerprint.values()):
    raise SystemExit("the local durable-intake source database is not an empty test fixture")
PY

# The initial upload aggregate and its two transitions have deferred circular
# foreign keys. One committed setup transaction creates the complete synthetic
# stored-pending graph. It contains no Momo/customer identity, Storage request,
# byte download, digest evidence, provider call, Ready state, or external action.
psql \
  --dbname="${sandbox_database_url}" \
  --no-psqlrc \
  --set=ON_ERROR_STOP=1 \
  --set=actor_id="${actor_id}" \
  --set=truth_confirmer_id="${truth_confirmer_id}" \
  --set=auth_session_id="${auth_session_id}" \
  --set=auth_session_aal="${auth_session_aal}" \
  --set=auth_session_amr="${auth_session_amr}" \
  --set=tenant_id="${tenant_id}" \
  --set=upload_intent_id="${upload_intent_id}" \
  --set=upload_session_id="${upload_session_id}" \
  --set=object_binding_id="${object_binding_id}" \
  --set=storage_observation_id="${storage_observation_id}" \
  --set=association_truth_id="${association_truth_id}" \
  --set=association_truth_probe_id="${association_truth_probe_id}" \
  --set=registration_admission_id="${registration_admission_id}" \
  --set=registration_operation_id="${registration_operation_id}" \
  --set=eligibility_decision_id="${eligibility_decision_id}" \
  --set=eligibility_decision_key="${eligibility_decision_key}" \
  --set=eligibility_quota_reservation_id="${eligibility_quota_reservation_id}" \
  --set=reserved_transition_id="${reserved_transition_id}" \
  --set=stored_transition_id="${stored_transition_id}" \
  --set=upload_intent_request_sha256="${upload_intent_request_sha256}" \
  --set=registration_request_sha256="${registration_request_sha256}" <<'SQL'
begin;

-- Test-only prerequisite for SECURITY DEFINER fixture triggers. The migration
-- intentionally revokes this owner role's schema USAGE; the disposable
-- concurrency database restores it before any fixture trigger executes.
grant usage on schema public, extensions, veroxa_private
to veroxa_durable_intake_rpc_owner_v1;

-- Suspend only the inherited Momo/internal-singleton scope trigger inside this
-- disposable database. T036's concurrency proof needs restaurant-general
-- synthetic truth, while every actor, audit, revision, and advisory-lock
-- trigger must remain enabled. Fail closed if the exact catalog binding drifts.
do $t036_suspend_legacy_truth_scope$
declare
  matching_trigger_count integer;
begin
  select pg_catalog.count(*)::integer
  into matching_trigger_count
  from pg_catalog.pg_trigger trigger_record
  join pg_catalog.pg_proc trigger_function
    on trigger_function.oid = trigger_record.tgfoid
  join pg_catalog.pg_namespace function_namespace
    on function_namespace.oid = trigger_function.pronamespace
  join pg_catalog.pg_attribute restaurant_id_attribute
    on restaurant_id_attribute.attrelid = trigger_record.tgrelid
   and restaurant_id_attribute.attname = 'restaurant_id'
   and not restaurant_id_attribute.attisdropped
  where trigger_record.tgrelid =
      'public.veroxa_restaurant_truth_fields'::pg_catalog.regclass
    and trigger_record.tgname =
      'veroxa_restaurant_truth_fields_momo_scope'
    and not trigger_record.tgisinternal
    and trigger_record.tgenabled = 'O'
    and trigger_record.tgtype = 23
    and trigger_record.tgattr::text =
      restaurant_id_attribute.attnum::text
    and function_namespace.nspname = 'veroxa_private'
    and trigger_function.proname = 'enforce_momo_operational_row'
    and trigger_function.prorettype = 'pg_catalog.trigger'::pg_catalog.regtype
    and trigger_function.prosecdef
    and 'search_path=""' = any (
      coalesce(trigger_function.proconfig, '{}'::text[])
    )
    and pg_catalog.lower(
      pg_catalog.pg_get_functiondef(trigger_function.oid)
    ) like '%momo_house_san_antonio%'
    and pg_catalog.lower(
      pg_catalog.pg_get_functiondef(trigger_function.oid)
    ) like '%internal_acceptance_scope_active_v1%'
    and pg_catalog.lower(
      pg_catalog.pg_get_functiondef(trigger_function.oid)
    ) like '%momo_operational_scope_required%';

  if matching_trigger_count <> 1 or exists (
    select 1
    from pg_catalog.pg_trigger other_trigger
    where other_trigger.tgrelid =
      'public.veroxa_restaurant_truth_fields'::pg_catalog.regclass
      and not other_trigger.tgisinternal
      and other_trigger.tgenabled <> 'O'
  ) then
    raise exception 't036_concurrency_legacy_scope_precondition_failed';
  end if;

  execute 'alter table public.veroxa_restaurant_truth_fields disable trigger veroxa_restaurant_truth_fields_momo_scope';

  if not exists (
       select 1
       from pg_catalog.pg_trigger target_trigger
       where target_trigger.tgrelid =
         'public.veroxa_restaurant_truth_fields'::pg_catalog.regclass
         and target_trigger.tgname =
           'veroxa_restaurant_truth_fields_momo_scope'
         and not target_trigger.tgisinternal
         and target_trigger.tgenabled = 'D'
     ) or exists (
       select 1
       from pg_catalog.pg_trigger other_trigger
       where other_trigger.tgrelid =
         'public.veroxa_restaurant_truth_fields'::pg_catalog.regclass
         and not other_trigger.tgisinternal
         and other_trigger.tgname <>
           'veroxa_restaurant_truth_fields_momo_scope'
         and other_trigger.tgenabled <> 'O'
     ) then
    raise exception 't036_concurrency_legacy_scope_suspension_failed';
  end if;
end
$t036_suspend_legacy_truth_scope$;

insert into public.veroxa_restaurants (
  id, name, city, state, timezone, status
) values (
  :'tenant_id'::uuid,
  'Veroxa T036 Concurrency Fixture',
  'Austin',
  'TX',
  'America/Chicago',
  'active'
);

insert into veroxa_private.auth_identity_allowlist (
  email, role, display_name, restaurant_id, enabled
) values
  (
    't036-concurrency-client@veroxa.test',
    'client',
    'T036 Concurrency Client',
    :'tenant_id'::uuid,
    true
  ),
  (
    't036-concurrency-truth-confirmer@veroxa.test',
    'client',
    'T036 Concurrency Truth Confirmer',
    :'tenant_id'::uuid,
    true
  );

insert into auth.users (
  id, instance_id, aud, role, email, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  (
    :'actor_id'::uuid,
    '00000000-0000-0000-0000-000000000000'::uuid,
    'authenticated',
    'authenticated',
    't036-concurrency-client@veroxa.test',
    pg_catalog.clock_timestamp(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    pg_catalog.clock_timestamp(),
    pg_catalog.clock_timestamp()
  ),
  (
    :'truth_confirmer_id'::uuid,
    '00000000-0000-0000-0000-000000000000'::uuid,
    'authenticated',
    'authenticated',
    't036-concurrency-truth-confirmer@veroxa.test',
    pg_catalog.clock_timestamp(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    pg_catalog.clock_timestamp(),
    pg_catalog.clock_timestamp()
  );

select
  pg_catalog.floor(
    extract(
      epoch from (pg_catalog.clock_timestamp() - interval '1 minute')
    )
  )::bigint as auth_session_iat_epoch,
  pg_catalog.floor(
    extract(
      epoch from (pg_catalog.clock_timestamp() + interval '30 minutes')
    )
  )::bigint as auth_session_exp_epoch
\gset

select pg_catalog.encode(
  extensions.digest(
    pg_catalog.convert_to(
      pg_catalog.jsonb_build_object(
        'schema', 'veroxa-durable-intake-auth-method-v1',
        'role', 'authenticated',
        'aal', :'auth_session_aal',
        'amr', :'auth_session_amr'::jsonb
      )::text,
      'UTF8'
    ),
    'sha256'
  ),
  'hex'
) as auth_session_method_sha256
\gset

insert into auth.sessions (
  id, user_id, created_at, updated_at, not_after
) values (
  :'auth_session_id'::uuid,
  :'actor_id'::uuid,
  pg_catalog.to_timestamp(:'auth_session_iat_epoch'::bigint),
  pg_catalog.to_timestamp(:'auth_session_iat_epoch'::bigint),
  pg_catalog.to_timestamp(:'auth_session_exp_epoch'::bigint)
);

-- Bind the decision and admission to the exact current restaurant,
-- membership, and profile row versions created by the reviewed auth trigger.
select
  membership.id as authority_membership_id,
  membership.updated_at as authority_membership_updated_at,
  restaurant.updated_at as authority_restaurant_updated_at,
  profile.updated_at as authority_profile_updated_at
from public.veroxa_restaurants restaurant
join public.veroxa_restaurant_members membership
  on membership.restaurant_id = restaurant.id
 and membership.user_id = :'actor_id'::uuid
join public.veroxa_user_profiles profile
  on profile.user_id = membership.user_id
where restaurant.id = :'tenant_id'::uuid
  and restaurant.status = 'active'::public.veroxa_account_status_v1
  and membership.status = 'active'::public.veroxa_account_status_v1
  and profile.status = 'active'::public.veroxa_account_status_v1
  and membership.role = 'client'::public.veroxa_role_v1
  and profile.role = 'client'::public.veroxa_role_v1
\gset

-- A different, genuinely non-Momo Client historically confirmed this exact
-- restaurant-general truth. The registration actor's current Client authority
-- is independently locked and revalidated; the canonical current truth row is
-- the association boundary, and its legacy evidence label is audit-only.
select pg_catalog.set_config(
  'request.jwt.claim.sub', :'truth_confirmer_id', true
);
select pg_catalog.set_config(
  'request.jwt.claim.role', 'authenticated', true
);
select pg_catalog.set_config(
  'request.jwt.claims',
  pg_catalog.jsonb_build_object(
    'sub', :'truth_confirmer_id',
    'role', 'authenticated'
  )::text,
  true
);

-- Bind all fixture chronology fields to one database-clock instant. PostgreSQL
-- column defaults use transaction-start time, so mixing them with a later
-- clock_timestamp() would deliberately construct an ineligible truth row.
select pg_catalog.clock_timestamp() as truth_fixture_at
\gset
insert into public.veroxa_restaurant_truth_fields (
  id, restaurant_id, field_key, section, value_json, status, source,
  is_current, owner_confirmed_by, owner_confirmed_at, supersedes_id, created_by,
  created_at, updated_at
) values (
  :'association_truth_id'::uuid,
  :'tenant_id'::uuid,
  'menu.primary',
  'menu',
  '{"kind":"menu_reference","label":"T036 Restaurant-General Menu"}'::jsonb,
  'owner_confirmed',
  'owner',
  true,
  :'truth_confirmer_id'::uuid,
  :'truth_fixture_at'::timestamptz,
  null,
  :'truth_confirmer_id'::uuid,
  :'truth_fixture_at'::timestamptz,
  :'truth_fixture_at'::timestamptz
);

-- This unrelated same-restaurant row is the inherited-trigger lock probe. The
-- registration RPC never reads it. A conforming truth writer updates it first,
-- so the observed wait can only be the restaurant advisory lock acquired by
-- aa_veroxa_truth_restaurant_lock_v4, not the RPC's menu-row SHARE lock.
insert into public.veroxa_restaurant_truth_fields (
  id, restaurant_id, field_key, section, value_json, status, source,
  is_current, owner_confirmed_by, owner_confirmed_at, supersedes_id, created_by,
  created_at, updated_at
) values (
  :'association_truth_probe_id'::uuid,
  :'tenant_id'::uuid,
  'hours.regular',
  'hours',
  '{"kind":"hours_reference","label":"T036 Advisory Trigger Probe"}'::jsonb,
  'owner_confirmed',
  'owner',
  true,
  :'truth_confirmer_id'::uuid,
  :'truth_fixture_at'::timestamptz,
  null,
  :'truth_confirmer_id'::uuid,
  :'truth_fixture_at'::timestamptz,
  :'truth_fixture_at'::timestamptz
);

-- Prove both independent truth fixtures have exact, eligible chronology before
-- any registration or concurrent writer can observe them.
select
  pg_catalog.count(*) = 2
  and pg_catalog.bool_and(
    truth.owner_confirmed_at = :'truth_fixture_at'::timestamptz
    and truth.created_at = :'truth_fixture_at'::timestamptz
    and truth.updated_at = :'truth_fixture_at'::timestamptz
    and truth.owner_confirmed_at <= pg_catalog.clock_timestamp()
  ) as truth_fixture_timestamps_exact
from public.veroxa_restaurant_truth_fields truth
where truth.restaurant_id = :'tenant_id'::uuid
  and truth.id in (
    :'association_truth_id'::uuid,
    :'association_truth_probe_id'::uuid
  )
\gset
\if :truth_fixture_timestamps_exact
\else
  \quit 3
\endif

-- Restore the setup session before creating the remaining synthetic graph.
select pg_catalog.set_config('request.jwt.claim.sub', '', true);
select pg_catalog.set_config('request.jwt.claim.role', '', true);
select pg_catalog.set_config('request.jwt.claims', '', true);

with truth_snapshot as (
  select
    truth.*,
    pg_catalog.encode(
      extensions.digest(
        pg_catalog.convert_to(
          pg_catalog.jsonb_build_object(
            'schema',
              'veroxa-durable-intake-restaurant-truth-snapshot-v1',
            'restaurantId', truth.restaurant_id,
            'targetType', 'restaurant_truth_field',
            'targetId', truth.id,
            'fieldKey', truth.field_key,
            'section', truth.section,
            'value', truth.value_json,
            'status', truth.status::text,
            'source', truth.source,
            'isCurrent', truth.is_current,
            'evidenceClass', truth.evidence_class,
            'ownerConfirmedBy', truth.owner_confirmed_by,
            'ownerConfirmedAt', truth.owner_confirmed_at,
            'supersedesId', truth.supersedes_id,
            'createdAt', truth.created_at,
            'updatedAt', truth.updated_at
          )::text,
          'UTF8'
        ),
        'sha256'
      ),
      'hex'
    ) as snapshot_sha256
  from public.veroxa_restaurant_truth_fields truth
  where truth.id = :'association_truth_id'::uuid
    and truth.restaurant_id = :'tenant_id'::uuid
)
select
  snapshot_sha256 as association_truth_snapshot_sha256,
  pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'schema',
            'veroxa-durable-intake-restaurant-truth-target-version-v1',
          'restaurantId', restaurant_id,
          'targetType', 'restaurant_truth_field',
          'targetId', id,
          'targetUpdatedAt', updated_at,
          'truthSnapshotSha256', snapshot_sha256
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  ) as association_target_version
from truth_snapshot
\gset

-- The parent intent and child upload session share these values in an exact
-- composite foreign key. Capture one clock instant once, then reuse the exact
-- timestamptz literals in both rows; evaluating volatile clocks in separate
-- statements can otherwise introduce a microsecond identity drift.
with upload_deadline_clock as materialized (
  select pg_catalog.clock_timestamp() as base_at
)
select
  base_at + interval '20 minutes' as upload_transfer_expires_at,
  base_at + interval '30 minutes' as upload_client_retry_expires_at
from upload_deadline_clock
\gset

insert into veroxa_private.durable_intake_upload_intents_v1 (
  id, tenant_id, restaurant_id, actor_id, client_intent_key,
  request_sha256, contract_version, schema_version, policy_version,
  transfer_expires_at, client_retry_expires_at, external_write_allowed
) values (
  :'upload_intent_id'::uuid,
  :'tenant_id'::uuid,
  :'tenant_id'::uuid,
  :'actor_id'::uuid,
  't036-concurrency-intent-000000000371',
  :'upload_intent_request_sha256',
  7,
  8,
  't036-upload-intent-policy-v7',
  :'upload_transfer_expires_at'::timestamptz,
  :'upload_client_retry_expires_at'::timestamptz,
  false
);

insert into veroxa_private.durable_intake_upload_sessions_v1 (
  id, tenant_id, restaurant_id, actor_id, upload_intent_id,
  object_binding_id, state, state_version, last_transition_id,
  storage_observation_id, transfer_expires_at, client_retry_expires_at,
  state_entered_at, contract_version, schema_version, policy_version,
  canonical_state_sha256, created_at, updated_at,
  external_action_allowed, provider_execution_allowed, deletion_allowed
) values (
  :'upload_session_id'::uuid,
  :'tenant_id'::uuid,
  :'tenant_id'::uuid,
  :'actor_id'::uuid,
  :'upload_intent_id'::uuid,
  :'object_binding_id'::uuid,
  'stored_pending_intake',
  2,
  :'stored_transition_id'::uuid,
  :'storage_observation_id'::uuid,
  :'upload_transfer_expires_at'::timestamptz,
  :'upload_client_retry_expires_at'::timestamptz,
  pg_catalog.statement_timestamp(),
  1,
  1,
  'durable-intake-upload-state-v1',
  repeat('1', 64),
  pg_catalog.statement_timestamp(),
  pg_catalog.statement_timestamp(),
  false,
  false,
  false
);

select pg_catalog.count(*) = 1 as upload_deadline_pair_exact
from veroxa_private.durable_intake_upload_intents_v1 intent
join veroxa_private.durable_intake_upload_sessions_v1 session
  on session.upload_intent_id = intent.id
 and session.tenant_id = intent.tenant_id
 and session.restaurant_id = intent.restaurant_id
 and session.transfer_expires_at = intent.transfer_expires_at
 and session.client_retry_expires_at = intent.client_retry_expires_at
where intent.id = :'upload_intent_id'::uuid
  and session.id = :'upload_session_id'::uuid
  and intent.transfer_expires_at = :'upload_transfer_expires_at'::timestamptz
  and intent.client_retry_expires_at =
    :'upload_client_retry_expires_at'::timestamptz
\gset
\if :upload_deadline_pair_exact
\else
\echo 'T036 fixture deadline identity readback failed'
\quit 3
\endif

insert into veroxa_private.durable_intake_object_bindings_v1 (
  id, tenant_id, restaurant_id, upload_intent_id, upload_session_id,
  stored_original_id, logical_generation_id, private_bucket_id, object_key,
  declared_byte_length, declared_mime_type, allowed_mime_envelope,
  upload_method, write_once, overwrite_allowed, binding_schema_version,
  binding_policy_version, canonical_binding_sha256, external_write_allowed
) values (
  :'object_binding_id'::uuid,
  :'tenant_id'::uuid,
  :'tenant_id'::uuid,
  :'upload_intent_id'::uuid,
  :'upload_session_id'::uuid,
  '57000000-0000-4000-8000-000000000371'::uuid,
  '58000000-0000-4000-8000-000000000371'::uuid,
  'private-media',
  'restaurants/' || :'tenant_id' ||
    '/uploads/2026/08/t036-concurrency-original.jpg',
  4096,
  'image/jpeg',
  '["image/jpeg"]'::jsonb,
  'signed_non_upsert',
  true,
  false,
  1,
  'durable-intake-object-binding-v1',
  repeat('2', 64),
  false
);

insert into veroxa_private.durable_intake_storage_observations_v1 (
  id, tenant_id, restaurant_id, object_binding_id, observation_state,
  method, provider_object_id, observed_byte_length, observed_content_type,
  provider_generation, provider_created_token, provider_updated_token,
  observation_tokens_sha256, canonical_observation_sha256,
  observation_schema_version, observation_policy_version,
  observation_deadline_at, observed_at, created_at, updated_at,
  external_write_allowed
) values (
  :'storage_observation_id'::uuid,
  :'tenant_id'::uuid,
  :'tenant_id'::uuid,
  :'object_binding_id'::uuid,
  'observed',
  'exact_key_point_observation',
  't036-provider-object-opaque-371',
  4096,
  'image/jpeg',
  't036-provider-generation-opaque-371',
  't036-provider-created-opaque-371',
  't036-provider-updated-opaque-371',
  repeat('3', 64),
  repeat('4', 64),
  1,
  'durable-intake-observation-v1',
  pg_catalog.statement_timestamp() + interval '20 minutes',
  pg_catalog.statement_timestamp(),
  pg_catalog.statement_timestamp(),
  pg_catalog.statement_timestamp(),
  false
);

insert into veroxa_private.durable_intake_upload_state_transitions_v1 (
  id, tenant_id, restaurant_id, upload_session_id, prior_transition_id,
  from_state, to_state, expected_state_version, result_state_version,
  transition_operation_id, actor_id, actor_authority_class, reason_code,
  safe_correlation_id, storage_observation_id, evidence_snapshot_sha256,
  contract_version, schema_version, policy_version, server_recorded_at,
  external_action_allowed, provider_execution_allowed, deletion_allowed
) values
  (
    :'reserved_transition_id'::uuid,
    :'tenant_id'::uuid,
    :'tenant_id'::uuid,
    :'upload_session_id'::uuid,
    null,
    null,
    'reserved',
    0,
    1,
    'e6000000-0000-4000-8000-000000000371'::uuid,
    :'actor_id'::uuid,
    'authenticated_restaurant_user',
    'reservation_created',
    'e7000000-0000-4000-8000-000000000371'::uuid,
    null,
    repeat('5', 64),
    1,
    1,
    'durable-intake-upload-state-v1',
    pg_catalog.clock_timestamp(),
    false,
    false,
    false
  ),
  (
    :'stored_transition_id'::uuid,
    :'tenant_id'::uuid,
    :'tenant_id'::uuid,
    :'upload_session_id'::uuid,
    :'reserved_transition_id'::uuid,
    'reserved',
    'stored_pending_intake',
    1,
    2,
    'f6000000-0000-4000-8000-000000000371'::uuid,
    :'actor_id'::uuid,
    'authenticated_restaurant_user',
    'storage_observed',
    'f7000000-0000-4000-8000-000000000371'::uuid,
    :'storage_observation_id'::uuid,
    repeat('6', 64),
    1,
    1,
    'durable-intake-upload-state-v1',
    pg_catalog.clock_timestamp(),
    false,
    false,
    false
  );

-- Seed the restaurant-general, short-lived rollout/authorization/quota
-- decision before its admission. Both sides of this exact graph use initially
-- deferred foreign keys, so the transaction commits only when the complete
-- circular decision/admission snapshot exists. The trigger server-owns both
-- returned hashes; caller-supplied placeholders must not survive.
insert into veroxa_private.durable_intake_registration_eligibility_decisions_v1 (
  id, tenant_id, restaurant_id, actor_id,
  auth_session_id, auth_session_aal, auth_session_method_sha256,
  auth_session_issued_at, auth_session_expires_at,
  registration_admission_id,
  registration_operation_id, upload_intent_id, upload_session_id,
  object_binding_id, storage_observation_id, decision_key,
  decision_version, supersedes_decision_id, authority_membership_id,
  authority_membership_updated_at, authority_restaurant_updated_at,
  authority_profile_updated_at, authority_snapshot_sha256,
  capability_binding_sha256,
  release_id, environment, cohort_key, workflow_graph_id, workflow_version,
  rollout_control_version, authorization_rule_version, quota_policy_version,
  evaluated_scopes, quota_reservation_id, quota_reservation_units,
  rollout_enabled, emergency_stop_active, authorization_result, quota_result,
  eligibility_result, decision_schema_version, decision_policy_version,
  evaluated_at, expires_at, canonical_decision_sha256,
  external_action_allowed, provider_execution_allowed, deletion_allowed
) values (
  :'eligibility_decision_id'::uuid,
  :'tenant_id'::uuid,
  :'tenant_id'::uuid,
  :'actor_id'::uuid,
  :'auth_session_id'::uuid,
  :'auth_session_aal',
  :'auth_session_method_sha256',
  pg_catalog.to_timestamp(:'auth_session_iat_epoch'::bigint),
  pg_catalog.to_timestamp(:'auth_session_exp_epoch'::bigint),
  :'registration_admission_id'::uuid,
  :'registration_operation_id'::uuid,
  :'upload_intent_id'::uuid,
  :'upload_session_id'::uuid,
  :'object_binding_id'::uuid,
  :'storage_observation_id'::uuid,
  :'eligibility_decision_key'::uuid,
  1,
  null,
  :'authority_membership_id'::uuid,
  :'authority_membership_updated_at'::timestamptz,
  :'authority_restaurant_updated_at'::timestamptz,
  :'authority_profile_updated_at'::timestamptz,
  repeat('9', 64),
  repeat('7', 64),
  'veroxa-durable-intake-general-v1',
  'test',
  'restaurant-general-concurrency',
  'durable-intake-processing-v1',
  '1',
  't036-general-rollout-v1',
  't036-general-authorization-v1',
  't036-general-quota-v1',
  '["durable_intake_registration","restaurant_media_intake"]'::jsonb,
  :'eligibility_quota_reservation_id'::uuid,
  1,
  true,
  false,
  'allowed',
  'allowed',
  'allowed',
  1,
  't036-general-eligibility-policy-v1',
  pg_catalog.clock_timestamp(),
  pg_catalog.clock_timestamp() + interval '4 minutes',
  repeat('8', 64),
  false,
  false,
  false
)
returning
  authority_snapshot_sha256,
  capability_binding_sha256 as eligibility_capability_binding_sha256,
  canonical_decision_sha256 as eligibility_decision_sha256
\gset

insert into veroxa_private.durable_intake_registration_admissions_v1 (
  id, tenant_id, restaurant_id, actor_id,
  auth_session_id, auth_session_aal, auth_session_method_sha256,
  auth_session_issued_at, auth_session_expires_at,
  actor_authority_class,
  upload_intent_id, upload_session_id, object_binding_id,
  storage_observation_id, expected_upload_intent_request_sha256,
  expected_upload_intent_contract_version,
  expected_upload_intent_schema_version,
  expected_upload_intent_policy_version, expected_session_state,
  expected_session_state_version, expected_last_transition_id,
  recovery_binding_id, registration_operation_id,
  registration_request_sha256, registration_contract_version,
  registration_schema_version, registration_policy_version,
  rights_provenance_class, rights_attestation_version,
  rights_private_use_scopes, rights_restrictions, rights_evidence_class,
  rights_evidence_reference, rights_state, rights_schema_version,
  rights_policy_version, rights_expires_at, association_mode,
  association_target_type, association_target_id, association_target_version,
  association_truth_snapshot_id, association_truth_snapshot_sha256,
  association_protected_context, association_schema_version,
  association_policy_version, workflow_graph_id, workflow_version,
  job_stage_contract_version, job_priority_class, job_max_attempts,
  receipt_schema_version, receipt_policy_version,
  event_schema_version, admission_schema_version, admission_policy_version,
  admission_expires_at, canonical_admission_sha256,
  eligibility_decision_id, eligibility_decision_version,
  eligibility_decision_sha256, eligibility_capability_binding_sha256,
  eligibility_rollout_control_version,
  eligibility_authorization_rule_version,
  eligibility_quota_policy_version,
  authority_membership_id, authority_membership_updated_at,
  authority_restaurant_updated_at, authority_profile_updated_at,
  authority_snapshot_sha256,
  external_action_allowed, provider_execution_allowed, deletion_allowed
) values (
  :'registration_admission_id'::uuid,
  :'tenant_id'::uuid,
  :'tenant_id'::uuid,
  :'actor_id'::uuid,
  :'auth_session_id'::uuid,
  :'auth_session_aal',
  :'auth_session_method_sha256',
  pg_catalog.to_timestamp(:'auth_session_iat_epoch'::bigint),
  pg_catalog.to_timestamp(:'auth_session_exp_epoch'::bigint),
  'authenticated_restaurant_user',
  :'upload_intent_id'::uuid,
  :'upload_session_id'::uuid,
  :'object_binding_id'::uuid,
  :'storage_observation_id'::uuid,
  :'upload_intent_request_sha256',
  7,
  8,
  't036-upload-intent-policy-v7',
  'stored_pending_intake',
  2,
  :'stored_transition_id'::uuid,
  null,
  :'registration_operation_id'::uuid,
  :'registration_request_sha256',
  11,
  12,
  't036-registration-policy-v11',
  'restaurant_owned',
  'restaurant-upload-attestation-v1',
  '["storage","technical_verification","safe_transformation","internal_assessment","package_preparation","internal_team_review"]'::jsonb,
  '{}'::jsonb,
  'restaurant_attestation',
  't036-concurrency-synthetic-evidence',
  'active',
  1,
  'durable-intake-rights-v1',
  pg_catalog.clock_timestamp() + interval '1 day',
  'restaurant_supplied_candidate',
  'restaurant_truth_field',
  :'association_truth_id'::uuid,
  :'association_target_version',
  :'association_truth_id'::uuid,
  :'association_truth_snapshot_sha256',
  '{}'::jsonb,
  1,
  'durable-intake-association-v1',
  'durable-intake-processing-v1',
  '1',
  1,
  'standard',
  5,
  1,
  'durable-intake-receipt-v1',
  1,
  1,
  'durable-intake-admission-v1',
  pg_catalog.clock_timestamp() + interval '15 minutes',
  repeat('0', 64),
  :'eligibility_decision_id'::uuid,
  1,
  :'eligibility_decision_sha256',
  :'eligibility_capability_binding_sha256',
  't036-general-rollout-v1',
  't036-general-authorization-v1',
  't036-general-quota-v1',
  :'authority_membership_id'::uuid,
  :'authority_membership_updated_at'::timestamptz,
  :'authority_restaurant_updated_at'::timestamptz,
  :'authority_profile_updated_at'::timestamptz,
  :'authority_snapshot_sha256',
  false,
  false,
  false
);

-- The canonical truth row is historical evidence, not a live delegation.
-- It was confirmed above while this distinct same-restaurant Client was
-- authorized. Make that confirmer inactive before first use so only the
-- registering actor's independently snapshotted current authority gates RPC.
select enum_value.enumlabel as inactive_confirmer_status
from pg_catalog.pg_enum enum_value
where enum_value.enumtypid =
    'public.veroxa_account_status_v1'::pg_catalog.regtype
  and enum_value.enumlabel <> 'active'
order by enum_value.enumsortorder
limit 1
\gset

with changed as (
  update public.veroxa_restaurant_members membership
  set status = :'inactive_confirmer_status'::public.veroxa_account_status_v1
  where membership.restaurant_id = :'tenant_id'::uuid
    and membership.user_id = :'truth_confirmer_id'::uuid
  returning 1
)
select pg_catalog.count(*) = 1 as confirmer_membership_inactivated
from changed
\gset
\if :confirmer_membership_inactivated
\else
  \quit 3
\endif

with changed as (
  update public.veroxa_user_profiles profile
  set status = :'inactive_confirmer_status'::public.veroxa_account_status_v1
  where profile.user_id = :'truth_confirmer_id'::uuid
  returning 1
)
select pg_catalog.count(*) = 1 as confirmer_profile_inactivated
from changed
\gset
\if :confirmer_profile_inactivated
\else
  \quit 3
\endif

select pg_catalog.set_config('veroxa.t036_actor_id', :'actor_id', false);
select pg_catalog.set_config(
  'veroxa.t036_auth_session_id',
  :'auth_session_id',
  false
);
select pg_catalog.set_config(
  'veroxa.t036_auth_session_aal',
  :'auth_session_aal',
  false
);
select pg_catalog.set_config(
  'veroxa.t036_auth_session_method_sha256',
  :'auth_session_method_sha256',
  false
);
select pg_catalog.set_config(
  'veroxa.t036_truth_confirmer_id',
  :'truth_confirmer_id',
  false
);
select pg_catalog.set_config('veroxa.t036_tenant_id', :'tenant_id', false);
select pg_catalog.set_config(
  'veroxa.t036_registration_admission_id',
  :'registration_admission_id',
  false
);
select pg_catalog.set_config(
  'veroxa.t036_eligibility_decision_id',
  :'eligibility_decision_id',
  false
);
select pg_catalog.set_config(
  'veroxa.t036_association_truth_id',
  :'association_truth_id',
  false
);
select pg_catalog.set_config(
  'veroxa.t036_upload_intent_request_sha256',
  :'upload_intent_request_sha256',
  false
);
select pg_catalog.set_config(
  'veroxa.t036_registration_request_sha256',
  :'registration_request_sha256',
  false
);

do $fixture_readback$
begin
  if not exists (
    select 1
    from public.veroxa_user_profiles profile
    join public.veroxa_restaurant_members membership
      on membership.user_id = profile.user_id
     and membership.restaurant_id =
       pg_catalog.current_setting('veroxa.t036_tenant_id')::uuid
    where profile.user_id =
        pg_catalog.current_setting('veroxa.t036_actor_id')::uuid
      and profile.role = 'client'
      and profile.status = 'active'
      and membership.role = 'client'
      and membership.status = 'active'
  ) then
    raise exception 't036_concurrency_registration_authority_missing';
  end if;

  if not exists (
    select 1
    from public.veroxa_user_profiles profile
    join public.veroxa_restaurant_members membership
      on membership.user_id = profile.user_id
     and membership.restaurant_id =
       pg_catalog.current_setting('veroxa.t036_tenant_id')::uuid
    where profile.user_id =
        pg_catalog.current_setting('veroxa.t036_truth_confirmer_id')::uuid
      and profile.role = 'client'
      and profile.status <> 'active'
      and membership.role = 'client'
      and membership.status <> 'active'
  ) then
    raise exception 't036_concurrency_historical_confirmer_not_inactive';
  end if;

  if (
    select pg_catalog.count(*)
    from veroxa_private.durable_intake_registration_admissions_v1 admission
    join veroxa_private.durable_intake_registration_eligibility_decisions_v1
      decision_record
      on decision_record.id = admission.eligibility_decision_id
     and decision_record.registration_admission_id = admission.id
     and decision_record.registration_operation_id =
       admission.registration_operation_id
     and decision_record.actor_id = admission.actor_id
     and decision_record.auth_session_id = admission.auth_session_id
     and decision_record.auth_session_aal = admission.auth_session_aal
     and decision_record.auth_session_method_sha256 =
       admission.auth_session_method_sha256
     and decision_record.auth_session_issued_at =
       admission.auth_session_issued_at
     and decision_record.auth_session_expires_at =
       admission.auth_session_expires_at
     and decision_record.upload_intent_id = admission.upload_intent_id
     and decision_record.upload_session_id = admission.upload_session_id
     and decision_record.object_binding_id = admission.object_binding_id
     and decision_record.storage_observation_id =
       admission.storage_observation_id
     and decision_record.authority_membership_id =
       admission.authority_membership_id
     and decision_record.authority_membership_updated_at =
       admission.authority_membership_updated_at
     and decision_record.authority_restaurant_updated_at =
       admission.authority_restaurant_updated_at
     and decision_record.authority_profile_updated_at =
       admission.authority_profile_updated_at
     and decision_record.authority_snapshot_sha256 =
       admission.authority_snapshot_sha256
     and decision_record.tenant_id = admission.tenant_id
     and decision_record.restaurant_id = admission.restaurant_id
    join public.veroxa_restaurant_truth_fields truth
      on truth.id = admission.association_target_id
     and truth.id = admission.association_truth_snapshot_id
     and truth.restaurant_id = admission.restaurant_id
    where admission.id = pg_catalog.current_setting(
      'veroxa.t036_registration_admission_id'
    )::uuid
      and admission.auth_session_id = pg_catalog.current_setting(
        'veroxa.t036_auth_session_id'
      )::uuid
      and admission.auth_session_aal = pg_catalog.current_setting(
        'veroxa.t036_auth_session_aal'
      )
      and admission.auth_session_method_sha256 = pg_catalog.current_setting(
        'veroxa.t036_auth_session_method_sha256'
      )
      and exists (
        select 1
        from auth.sessions auth_session
        where auth_session.id = admission.auth_session_id
          and auth_session.user_id = admission.actor_id
          and (
            (pg_catalog.to_jsonb(auth_session) ->> 'not_after') is null
            or (pg_catalog.to_jsonb(auth_session) ->> 'not_after')::timestamptz =
              admission.auth_session_expires_at
          )
      )
      and canonical_admission_sha256 <> repeat('0', 64)
      and expected_upload_intent_request_sha256 =
        pg_catalog.current_setting(
          'veroxa.t036_upload_intent_request_sha256'
        )
      and expected_upload_intent_contract_version = 7
      and expected_upload_intent_schema_version = 8
      and expected_upload_intent_policy_version =
        't036-upload-intent-policy-v7'
      and registration_request_sha256 = pg_catalog.current_setting(
        'veroxa.t036_registration_request_sha256'
      )
      and registration_contract_version = 11
      and registration_schema_version = 12
      and registration_policy_version = 't036-registration-policy-v11'
      and expected_upload_intent_request_sha256 <>
        registration_request_sha256
      and expected_upload_intent_contract_version <>
        registration_contract_version
      and expected_upload_intent_schema_version <>
        registration_schema_version
      and expected_upload_intent_policy_version <>
        registration_policy_version
      and admission.rights_restrictions = '{}'::jsonb
      and admission.association_mode = 'restaurant_supplied_candidate'
      and admission.association_target_type = 'restaurant_truth_field'
      and admission.association_target_id = pg_catalog.current_setting(
        'veroxa.t036_association_truth_id'
      )::uuid
      and admission.association_target_version ~ '^[0-9a-f]{64}$'
      and admission.association_truth_snapshot_sha256 ~ '^[0-9a-f]{64}$'
      and admission.association_protected_context = '{}'::jsonb
      and admission.job_stage_contract_version = 1
      and admission.job_priority_class = 'standard'
      and truth.field_key = 'menu.primary'
      and truth.section = 'menu'
      and truth.status = 'owner_confirmed'
      and truth.source = 'owner'
      and truth.is_current
      and truth.owner_confirmed_by = pg_catalog.current_setting(
        'veroxa.t036_truth_confirmer_id'
      )::uuid
      and truth.owner_confirmed_by <> admission.actor_id
      and truth.owner_confirmed_at is not null
      and truth.evidence_class = 'unknown'
      and not exists (
        select 1
        from public.veroxa_momo_evidence_authorities momo_authority
        where momo_authority.restaurant_id = admission.restaurant_id
           or momo_authority.user_id in (
             admission.actor_id,
             truth.owner_confirmed_by
           )
      )
      and admission.eligibility_decision_id = pg_catalog.current_setting(
        'veroxa.t036_eligibility_decision_id'
      )::uuid
      and admission.eligibility_decision_version = 1
      and admission.eligibility_decision_sha256 =
        decision_record.canonical_decision_sha256
      and admission.eligibility_capability_binding_sha256 =
        decision_record.capability_binding_sha256
      and admission.eligibility_rollout_control_version =
        decision_record.rollout_control_version
      and admission.eligibility_authorization_rule_version =
        decision_record.authorization_rule_version
      and admission.eligibility_quota_policy_version =
        decision_record.quota_policy_version
      and decision_record.canonical_decision_sha256 <> repeat('8', 64)
      and decision_record.capability_binding_sha256 <> repeat('7', 64)
      and decision_record.authority_snapshot_sha256 <> repeat('9', 64)
      and decision_record.rollout_enabled
      and not decision_record.emergency_stop_active
      and decision_record.authorization_result = 'allowed'
      and decision_record.quota_result = 'allowed'
      and decision_record.eligibility_result = 'allowed'
      and decision_record.expires_at > pg_catalog.clock_timestamp()
      and pg_catalog.lower(pg_catalog.row_to_json(decision_record)::text)
        not like '%momo%'
  ) <> 1 then
    raise exception 't036_concurrency_admission_readback_failed';
  end if;
end;
$fixture_readback$;

commit;
SQL

IFS='|' read -r auth_session_iat_epoch auth_session_exp_epoch \
  auth_session_method_sha256 < <(
  PGAPPNAME='veroxa-t036-auth-claim-readback' \
    psql \
      --dbname="${sandbox_database_url}" \
      --no-psqlrc \
      --set=ON_ERROR_STOP=1 \
      --tuples-only \
      --no-align \
      --field-separator='|' \
      --command="
        select
          extract(epoch from auth_session_issued_at)::bigint,
          extract(epoch from auth_session_expires_at)::bigint,
          auth_session_method_sha256
        from veroxa_private.durable_intake_registration_admissions_v1
        where id = '${registration_admission_id}'::uuid
          and auth_session_id = '${auth_session_id}'::uuid
      "
)
readonly auth_session_iat_epoch auth_session_exp_epoch \
  auth_session_method_sha256
[[ "${auth_session_iat_epoch}" =~ ^[0-9]{1,12}$ &&
  "${auth_session_exp_epoch}" =~ ^[0-9]{1,12}$ &&
  "${auth_session_method_sha256}" =~ ^[0-9a-f]{64}$ ]] ||
  fail 'could not read back the exact admitted Auth session claims'

# Replay is bound to the same still-live Supabase Auth session, not to one
# historical JWT serialization. Rotate every mutable signed projection while
# retaining the exact actor/session identity; first use below still proves the
# admitted projection, while this refreshed token may only find that graph.
readonly refreshed_auth_session_aal='aal2'
readonly refreshed_auth_session_amr='[{"method":"totp"}]'
readonly refreshed_auth_session_iat_epoch=$((auth_session_iat_epoch + 1))
readonly refreshed_auth_session_exp_epoch=$((auth_session_exp_epoch + 60))
[[ "${refreshed_auth_session_iat_epoch}" -gt "${auth_session_iat_epoch}" &&
  "${refreshed_auth_session_iat_epoch}" -lt "${refreshed_auth_session_exp_epoch}" &&
  "${refreshed_auth_session_exp_epoch}" -gt "${auth_session_exp_epoch}" ]] ||
  fail 'could not derive a bounded refreshed JWT projection'

# Test-only bridge. T038 owns production policies and grants; this bridge exists
# only inside the disposable database and disappears when that database drops.
psql \
  --dbname="${sandbox_database_url}" \
  --no-psqlrc \
  --set=ON_ERROR_STOP=1 \
  --set=actor_id="${actor_id}" \
  --set=auth_session_id="${auth_session_id}" \
  --set=association_truth_id="${association_truth_id}" \
  --set=tenant_id="${tenant_id}" <<'SQL'
grant execute on function extensions.gen_random_uuid()
to veroxa_durable_intake_rpc_owner_v1;
grant execute on function extensions.digest(bytea, text)
to veroxa_durable_intake_rpc_owner_v1;

grant select on table
  public.veroxa_restaurants,
  public.veroxa_user_profiles,
  public.veroxa_restaurant_members,
  public.veroxa_restaurant_truth_fields
to veroxa_durable_intake_rpc_owner_v1;

-- PostgreSQL row-locking SELECT requires UPDATE privilege on at least one
-- selected relation column. Grant only the inert concurrency-token column;
-- the lock-only RLS policy below retains WITH CHECK false, so the owner still
-- cannot mutate authority rows.
grant update (updated_at) on table public.veroxa_restaurants
to veroxa_durable_intake_rpc_owner_v1;
grant update (updated_at) on table public.veroxa_user_profiles
to veroxa_durable_intake_rpc_owner_v1;
grant update (updated_at) on table public.veroxa_restaurant_members
to veroxa_durable_intake_rpc_owner_v1;
grant update (updated_at) on table public.veroxa_restaurant_truth_fields
to veroxa_durable_intake_rpc_owner_v1;

do $authority_select_bridge$
declare
  authority_relation record;
  authority_relation_count integer := 0;
  authority_scope text;
begin
  for authority_relation in
    select namespace.nspname, relation.relname, relation.relrowsecurity
    from pg_catalog.pg_class relation
    join pg_catalog.pg_namespace namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'public'
      and relation.relkind = 'r'
      and relation.relname = any (array[
        'veroxa_restaurants',
        'veroxa_user_profiles',
        'veroxa_restaurant_members',
        'veroxa_restaurant_truth_fields'
      ])
  loop
    authority_relation_count := authority_relation_count + 1;
    if not authority_relation.relrowsecurity then
      raise exception 't036_concurrency_authority_rls_missing';
    end if;
    authority_scope := case authority_relation.relname
      when 'veroxa_restaurants' then
        $scope$id = '26000000-0000-4000-8000-000000000371'::uuid$scope$
      when 'veroxa_user_profiles' then
        $scope$user_id = '16000000-0000-4000-8000-000000000371'::uuid$scope$
      when 'veroxa_restaurant_members' then
        $scope$restaurant_id = '26000000-0000-4000-8000-000000000371'::uuid
          and user_id = '16000000-0000-4000-8000-000000000371'::uuid$scope$
      when 'veroxa_restaurant_truth_fields' then
        $scope$restaurant_id = '26000000-0000-4000-8000-000000000371'::uuid$scope$
      else null
    end;
    if authority_scope is null then
      raise exception 't036_concurrency_authority_scope_missing';
    end if;
    if authority_relation.relrowsecurity then
      execute pg_catalog.format(
        'create policy t036_concurrency_authority_select_v1 on %I.%I for select to veroxa_durable_intake_rpc_owner_v1 using (%s)',
        authority_relation.nspname,
        authority_relation.relname,
        authority_scope
      );
      -- Row-locking SELECTs are filtered by the UPDATE policy as well as the
      -- SELECT policy. Expose rows only for lock acquisition; WITH CHECK false
      -- keeps every attempted authority mutation fail-closed.
      execute pg_catalog.format(
        'create policy t036_concurrency_authority_lock_v1 on %I.%I for update to veroxa_durable_intake_rpc_owner_v1 using (%s) with check (false)',
        authority_relation.nspname,
        authority_relation.relname,
        authority_scope
      );
    end if;
  end loop;
  if authority_relation_count <> 4 then
    raise exception 't036_concurrency_authority_relation_count_mismatch';
  end if;
  if (
    select pg_catalog.count(*)
    from pg_catalog.pg_policy policy
    join pg_catalog.pg_class relation
      on relation.oid = policy.polrelid
    join pg_catalog.pg_namespace namespace
      on namespace.oid = relation.relnamespace
    join pg_catalog.pg_roles owner_role
      on owner_role.rolname = 'veroxa_durable_intake_rpc_owner_v1'
    where namespace.nspname = 'public'
      and relation.relname = any (array[
        'veroxa_restaurants',
        'veroxa_user_profiles',
        'veroxa_restaurant_members',
        'veroxa_restaurant_truth_fields'
      ])
      and policy.polname = 't036_concurrency_authority_lock_v1'
      and policy.polcmd = 'w'
      and policy.polpermissive
      and policy.polroles = array[owner_role.oid]::oid[]
      and policy.polqual is not null
      and pg_catalog.pg_get_expr(
        policy.polwithcheck,
        policy.polrelid
      ) = 'false'
  ) <> 4 then
    raise exception 't036_concurrency_authority_lock_policy_mismatch';
  end if;
end;
$authority_select_bridge$;

-- The column privilege and lock-only UPDATE policy exist solely to satisfy
-- FOR SHARE's privilege and RLS visibility checks. Prove the exact rows can be
-- locked while WITH CHECK false rejects every attempted authority mutation.
begin;
do $test_owner_role_bridge$
begin
  if pg_catalog.current_setting('server_version_num')::integer >= 160000 then
    execute
      'grant veroxa_durable_intake_rpc_owner_v1 to postgres with inherit false granted by postgres';
    execute
      'grant veroxa_durable_intake_rpc_owner_v1 to postgres with set true granted by postgres';
  else
    execute 'grant veroxa_durable_intake_rpc_owner_v1 to postgres';
  end if;
end;
$test_owner_role_bridge$;
select pg_catalog.set_config('veroxa.t036_actor_id', :'actor_id', false);
select pg_catalog.set_config(
  'veroxa.t036_auth_session_id',
  :'auth_session_id',
  false
);
select pg_catalog.set_config('veroxa.t036_tenant_id', :'tenant_id', false);
select pg_catalog.set_config(
  'veroxa.t036_association_truth_id',
  :'association_truth_id',
  false
);
set role veroxa_durable_intake_rpc_owner_v1;
do $owner_cannot_mutate_authority$
begin
  begin
    update auth.sessions
    set id = id
    where id = pg_catalog.current_setting(
      'veroxa.t036_auth_session_id'
    )::uuid;
    raise exception
      't036_concurrency_owner_auth_session_direct_acl_present';
  exception
    when insufficient_privilege then
      null;
  end;

  perform 1
  from public.veroxa_restaurants restaurant
  where restaurant.id = pg_catalog.current_setting(
    'veroxa.t036_tenant_id'
  )::uuid
  for share;
  if not found then
    raise exception 't036_concurrency_owner_restaurant_lock_route_missing';
  end if;

  perform 1
  from public.veroxa_restaurant_members membership
  where membership.restaurant_id = pg_catalog.current_setting(
      'veroxa.t036_tenant_id'
    )::uuid
    and membership.user_id = pg_catalog.current_setting(
      'veroxa.t036_actor_id'
    )::uuid
  for share;
  if not found then
    raise exception 't036_concurrency_owner_membership_lock_route_missing';
  end if;

  perform 1
  from public.veroxa_user_profiles profile
  where profile.user_id = pg_catalog.current_setting(
    'veroxa.t036_actor_id'
  )::uuid
  for share;
  if not found then
    raise exception 't036_concurrency_owner_profile_lock_route_missing';
  end if;

  perform 1
  from public.veroxa_restaurant_truth_fields truth
  where truth.id = pg_catalog.current_setting(
      'veroxa.t036_association_truth_id'
    )::uuid
    and truth.restaurant_id = pg_catalog.current_setting(
      'veroxa.t036_tenant_id'
    )::uuid
  for share;
  if not found then
    raise exception 't036_concurrency_owner_truth_lock_route_missing';
  end if;

  begin
    update public.veroxa_restaurants
    set updated_at = updated_at
    where id = pg_catalog.current_setting('veroxa.t036_tenant_id')::uuid;
    raise exception 't036_concurrency_owner_restaurant_mutation_route';
  exception
    when insufficient_privilege then
      null;
  end;

  begin
    update public.veroxa_restaurant_members
    set updated_at = updated_at
    where restaurant_id =
        pg_catalog.current_setting('veroxa.t036_tenant_id')::uuid
      and user_id = pg_catalog.current_setting('veroxa.t036_actor_id')::uuid;
    raise exception 't036_concurrency_owner_membership_mutation_route';
  exception
    when insufficient_privilege then
      null;
  end;

  begin
    update public.veroxa_user_profiles
    set updated_at = updated_at
    where user_id = pg_catalog.current_setting('veroxa.t036_actor_id')::uuid;
    raise exception 't036_concurrency_owner_profile_mutation_route';
  exception
    when insufficient_privilege then
      null;
  end;

  -- The inherited owner-confirmed truth revision guard runs before RLS and can
  -- reject a no-op UPDATE with 23514. The exact FOR SHARE probe above proves
  -- lock visibility; the four-policy catalog audit proves this row's UPDATE
  -- path still has a structurally constant-false WITH CHECK boundary.
end;
$owner_cannot_mutate_authority$;
reset role;
rollback;

do $test_owner_bridge$
declare
  target_relation record;
  target_count integer := 0;
begin
  for target_relation in
    select namespace.nspname, relation.relname, relation.relrowsecurity
    from pg_catalog.pg_class relation
    join pg_catalog.pg_namespace namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'veroxa_private'
      and relation.relkind = 'r'
      and relation.relname = any (array[
        'durable_intake_upload_intents_v1',
        'durable_intake_object_bindings_v1',
        'durable_intake_storage_observations_v1',
        'durable_intake_correlation_roots_v1',
        'durable_intake_rights_instructions_v1',
        'durable_intake_association_instructions_v1',
        'durable_intakes_v1',
        'durable_intake_processing_jobs_v1',
        'durable_intake_receipts_v1',
        'durable_intake_audit_events_v1',
        'durable_intake_upload_sessions_v1',
        'durable_intake_upload_state_transitions_v1',
        'durable_intake_upload_recovery_bindings_v1',
        'durable_intake_recovery_claims_v1',
        'durable_intake_registration_admissions_v1',
        'durable_intake_registration_eligibility_decisions_v1',
        'durable_intake_digest_evidence_v1'
      ])
  loop
    target_count := target_count + 1;
    execute pg_catalog.format(
      'grant select, insert, update on table %I.%I to veroxa_durable_intake_rpc_owner_v1',
      target_relation.nspname,
      target_relation.relname
    );
    if target_relation.relrowsecurity then
      execute pg_catalog.format(
        'create policy t036_concurrency_rpc_owner_v1 on %I.%I for all to veroxa_durable_intake_rpc_owner_v1 using (true) with check (true)',
        target_relation.nspname,
        target_relation.relname
      );
    end if;
  end loop;

  if target_count <> 17 then
    raise exception 't036_concurrency_bridge_relation_count_mismatch';
  end if;
end;
$test_owner_bridge$;

begin;

do $rpc_grant_membership$
begin
  if pg_catalog.current_setting('server_version_num')::integer >= 160000 then
    execute
      'grant veroxa_durable_intake_rpc_owner_v1 to postgres with inherit false granted by postgres';
    execute
      'grant veroxa_durable_intake_rpc_owner_v1 to postgres with set true granted by postgres';
  else
    execute
      'grant veroxa_durable_intake_rpc_owner_v1 to postgres';
  end if;
end;
$rpc_grant_membership$;

do $rpc_grant_membership_audit$
declare
  owner_oid oid := (
    select role_record.oid
    from pg_catalog.pg_roles role_record
    where role_record.rolname = 'veroxa_durable_intake_rpc_owner_v1'
  );
  postgres_oid oid := (
    select role_record.oid
    from pg_catalog.pg_roles role_record
    where role_record.rolname = 'postgres'
  );
  version_number integer :=
    pg_catalog.current_setting('server_version_num')::integer;
begin
  if version_number >= 160000 then
    if (
      select pg_catalog.count(*)
      from pg_catalog.pg_auth_members membership
      where membership.roleid = owner_oid
         or membership.member = owner_oid
    ) <> 2
    or not exists (
      select 1
      from pg_catalog.pg_auth_members membership
      where membership.roleid = owner_oid
        and membership.member = postgres_oid
        and membership.grantor = 10::oid
        and membership.admin_option
        and (pg_catalog.to_jsonb(membership)->>'inherit_option')::boolean
          is false
        and (pg_catalog.to_jsonb(membership)->>'set_option')::boolean
          is false
    )
    or not exists (
      select 1
      from pg_catalog.pg_auth_members membership
      where membership.roleid = owner_oid
        and membership.member = postgres_oid
        and membership.grantor = postgres_oid
        and not membership.admin_option
        and (pg_catalog.to_jsonb(membership)->>'inherit_option')::boolean
          is false
        and (pg_catalog.to_jsonb(membership)->>'set_option')::boolean
          is true
    ) then
      raise exception 't036_concurrency_rpc_owner_bridge_not_exact';
    end if;
  elsif (
    select pg_catalog.count(*)
    from pg_catalog.pg_auth_members membership
    where membership.roleid = owner_oid
       or membership.member = owner_oid
  ) <> 1
  or not exists (
    select 1
    from pg_catalog.pg_auth_members membership
    where membership.roleid = owner_oid
      and membership.member = postgres_oid
      and membership.grantor = postgres_oid
      and not membership.admin_option
  ) then
    raise exception 't036_concurrency_rpc_owner_bridge_not_exact';
  end if;
end;
$rpc_grant_membership_audit$;

set local role veroxa_durable_intake_rpc_owner_v1;
grant execute on function
  public.veroxa_register_durable_intake_v1(uuid, text)
to authenticated;
reset role;

do $rpc_grant_membership_cleanup$
begin
  if pg_catalog.current_setting('server_version_num')::integer >= 160000 then
    execute
      'revoke veroxa_durable_intake_rpc_owner_v1 from postgres granted by postgres';
  else
    execute
      'revoke veroxa_durable_intake_rpc_owner_v1 from postgres';
  end if;
end;
$rpc_grant_membership_cleanup$;

do $rpc_grant_membership_final_audit$
declare
  owner_oid oid := (
    select role_record.oid
    from pg_catalog.pg_roles role_record
    where role_record.rolname = 'veroxa_durable_intake_rpc_owner_v1'
  );
  postgres_oid oid := (
    select role_record.oid
    from pg_catalog.pg_roles role_record
    where role_record.rolname = 'postgres'
  );
begin
  if pg_catalog.current_setting('server_version_num')::integer >= 160000 then
    if (
      select pg_catalog.count(*)
      from pg_catalog.pg_auth_members membership
      where membership.roleid = owner_oid
         or membership.member = owner_oid
    ) <> 1
    or not exists (
      select 1
      from pg_catalog.pg_auth_members membership
      where membership.roleid = owner_oid
        and membership.member = postgres_oid
        and membership.grantor = 10::oid
        and membership.admin_option
        and (pg_catalog.to_jsonb(membership)->>'inherit_option')::boolean
          is false
        and (pg_catalog.to_jsonb(membership)->>'set_option')::boolean
          is false
    ) then
      raise exception 't036_concurrency_rpc_owner_bridge_leaked';
    end if;
  elsif exists (
    select 1
    from pg_catalog.pg_auth_members membership
    where membership.roleid = owner_oid
       or membership.member = owner_oid
  ) then
    raise exception 't036_concurrency_rpc_owner_bridge_leaked';
  end if;
end;
$rpc_grant_membership_final_audit$;

commit;

-- Hold the winning first graph insert long enough for the peer to reach the
-- admission row lock. The shell observes that exact lock wait below. This
-- sandbox-only trigger is removed immediately after both calls complete.
create function veroxa_private.t036_concurrency_hold_root_insert_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  perform pg_catalog.pg_sleep(12.2);
  return new;
end;
$function$;

revoke all on function
  veroxa_private.t036_concurrency_hold_root_insert_v1()
from public, anon, authenticated, service_role;

create trigger t036_concurrency_hold_root_insert_v1
before insert on veroxa_private.durable_intake_correlation_roots_v1
for each row execute function
  veroxa_private.t036_concurrency_hold_root_insert_v1();
SQL

# A signed JWT is not a live session after sign-out. Clone the pristine graph,
# commit deletion of the exact `(session_id,user_id)` row before first use, and
# require one sanitized unavailable result with no accepted graph or CAS.
PGAPPNAME='veroxa-t036-session-create' \
  createdb \
    --maintenance-db="${source_database_url}" \
    --template="${sandbox_database}" \
    "${session_database}"
session_sandbox_created=1

session_mutation_id="$({
  PGAPPNAME='veroxa-t036-session-revoke-first' \
    psql \
      --dbname="${session_database_url}" \
      --no-psqlrc \
      --quiet \
      --set=ON_ERROR_STOP=1 \
      --tuples-only \
      --no-align \
      --set=actor_id="${actor_id}" \
      --set=auth_session_id="${auth_session_id}" <<'SQL'
delete from auth.sessions session_record
where session_record.id = :'auth_session_id'::uuid
  and session_record.user_id = :'actor_id'::uuid
returning id;
SQL
} 2>/dev/null)" || fail 'could not commit the Auth-session-first revocation'
[[ "${session_mutation_id}" == "${auth_session_id}" ]] ||
  fail 'Auth-session-first revocation did not delete exactly one session'

PGAPPNAME='veroxa-t036-session-denied-registration' \
  psql \
    --dbname="${session_database_url}" \
    --no-psqlrc \
    --quiet \
    --tuples-only \
    --no-align \
    --set=actor_id="${actor_id}" \
    --set=auth_session_id="${auth_session_id}" \
    --set=auth_session_aal="${auth_session_aal}" \
    --set=auth_session_amr="${auth_session_amr}" \
    --set=auth_session_iat_epoch="${auth_session_iat_epoch}" \
    --set=auth_session_exp_epoch="${auth_session_exp_epoch}" \
    --set=registration_admission_id="${registration_admission_id}" \
    --set=registration_request_sha256="${registration_request_sha256}" \
    >"${session_result}" 2>"${session_error}" <<'SQL'
\set VERBOSITY terse
\o /dev/null
set statement_timeout = '10s';
set lock_timeout = '5s';
set role authenticated;
select pg_catalog.set_config(
  'request.jwt.claims',
  pg_catalog.jsonb_build_object(
    'sub', :'actor_id',
    'role', 'authenticated',
    'session_id', :'auth_session_id',
    'aal', :'auth_session_aal',
    'amr', :'auth_session_amr'::jsonb,
    'iat', :'auth_session_iat_epoch'::bigint,
    'exp', :'auth_session_exp_epoch'::bigint
  )::text,
  false
);
select pg_catalog.set_config('request.jwt.claim.sub', :'actor_id', false);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', false);
\o
select public.veroxa_register_durable_intake_v1(
  :'registration_admission_id'::uuid,
  :'registration_request_sha256'
);
\if :ERROR
\echo session_sqlstate=:SQLSTATE
\else
\echo session_denial_missing
\endif
SQL

grep -Fxq 'session_sqlstate=42501' "${session_result}" || {
  sed -n '1,80p' "${session_result}" >&2
  fail 'revoked Auth session did not return sanitized SQLSTATE 42501'
}
grep -Eq '^ERROR: +durable_intake_registration_unavailable$' \
  "${session_error}" || {
  sed -n '1,80p' "${session_error}" >&2
  fail 'revoked Auth session exposed a non-sanitized failure'
}

session_zero_graph="$({
  PGAPPNAME='veroxa-t036-session-zero-graph' \
    psql \
      --dbname="${session_database_url}" \
      --no-psqlrc \
      --set=ON_ERROR_STOP=1 \
      --tuples-only \
      --no-align \
      --set=upload_session_id="${upload_session_id}" \
      --set=auth_session_id="${auth_session_id}" <<'SQL'
select
  not exists (
    select 1 from auth.sessions where id = :'auth_session_id'::uuid
  )
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_correlation_roots_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_rights_instructions_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_association_instructions_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intakes_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_processing_jobs_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_receipts_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_audit_events_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_upload_state_transitions_v1 where to_state = 'accepted') = 0
  and (select state from veroxa_private.durable_intake_upload_sessions_v1 where id = :'upload_session_id'::uuid) = 'stored_pending_intake'
  and (select state_version from veroxa_private.durable_intake_upload_sessions_v1 where id = :'upload_session_id'::uuid) = 2;
SQL
})" || fail 'could not verify the Auth-session-first zero graph'
[[ "${session_zero_graph}" == 't' ]] ||
  fail 'revoked Auth session created or mutated an accepted graph'

PGAPPNAME='veroxa-t036-session-drop' \
  dropdb \
    --maintenance-db="${source_database_url}" \
    --force \
    "${session_database}"
session_sandbox_created=0

# Clone the fully bridged, still-unregistered synthetic graph. In this second
# disposable database an authority-version change commits before first use;
# registration must fail closed with no accepted graph. The primary sandbox is
# untouched and remains available for the opposite lock ordering below.
PGAPPNAME='veroxa-t036-authority-create' \
  createdb \
    --maintenance-db="${source_database_url}" \
    --template="${sandbox_database}" \
    "${authority_database}"
authority_sandbox_created=1

authority_mutation_id="$({
  PGAPPNAME='veroxa-t036-authority-mutate-first' \
    psql \
      --dbname="${authority_database_url}" \
      --no-psqlrc \
      --quiet \
      --set=ON_ERROR_STOP=1 \
      --tuples-only \
      --no-align \
      --set=actor_id="${actor_id}" \
      --set=tenant_id="${tenant_id}" <<'SQL'
update public.veroxa_restaurant_members
set updated_at = pg_catalog.clock_timestamp()
where user_id = :'actor_id'::uuid
  and restaurant_id = :'tenant_id'::uuid
returning id;
SQL
} 2>/dev/null)" || fail 'could not commit the authority-first mutation'
[[ "${authority_mutation_id}" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$ ]] ||
  fail 'authority-first mutation did not update exactly one synthetic membership'

PGAPPNAME='veroxa-t036-authority-denied-registration' \
  psql \
    --dbname="${authority_database_url}" \
    --no-psqlrc \
    --quiet \
    --tuples-only \
    --no-align \
    --set=actor_id="${actor_id}" \
    --set=auth_session_id="${auth_session_id}" \
    --set=auth_session_aal="${auth_session_aal}" \
    --set=auth_session_amr="${auth_session_amr}" \
    --set=auth_session_iat_epoch="${auth_session_iat_epoch}" \
    --set=auth_session_exp_epoch="${auth_session_exp_epoch}" \
    --set=registration_admission_id="${registration_admission_id}" \
    --set=registration_request_sha256="${registration_request_sha256}" \
    >"${authority_result}" 2>"${authority_error}" <<'SQL'
\set VERBOSITY terse
\o /dev/null
set statement_timeout = '10s';
set lock_timeout = '5s';
set role authenticated;
select pg_catalog.set_config(
  'request.jwt.claims',
  pg_catalog.jsonb_build_object(
    'sub', :'actor_id',
    'role', 'authenticated',
    'session_id', :'auth_session_id',
    'aal', :'auth_session_aal',
    'amr', :'auth_session_amr'::jsonb,
    'iat', :'auth_session_iat_epoch'::bigint,
    'exp', :'auth_session_exp_epoch'::bigint
  )::text,
  false
);
select pg_catalog.set_config('request.jwt.claim.sub', :'actor_id', false);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', false);
\o
select public.veroxa_register_durable_intake_v1(
  :'registration_admission_id'::uuid,
  :'registration_request_sha256'
);
\if :ERROR
\echo authority_sqlstate=:SQLSTATE
\else
\echo authority_denial_missing
\endif
SQL

grep -Eq '^ERROR: +durable_intake_registration_unavailable$' \
  "${authority_error}" || {
  sed -n '1,80p' "${authority_error}" >&2
  fail 'authority-first registration exposed a non-sanitized failure'
}
grep -Fxq 'authority_sqlstate=42501' "${authority_result}" || {
  sed -n '1,80p' "${authority_result}" >&2
  fail 'authority-first registration did not return sanitized SQLSTATE 42501'
}

authority_zero_graph="$({
  PGAPPNAME='veroxa-t036-authority-zero-graph' \
    psql \
      --dbname="${authority_database_url}" \
      --no-psqlrc \
      --set=ON_ERROR_STOP=1 \
      --tuples-only \
      --no-align \
      --set=upload_session_id="${upload_session_id}" <<'SQL'
select
  (select pg_catalog.count(*) from veroxa_private.durable_intake_correlation_roots_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_rights_instructions_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_association_instructions_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intakes_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_processing_jobs_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_receipts_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_audit_events_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_digest_evidence_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_upload_state_transitions_v1 where to_state = 'accepted') = 0
  and (select state from veroxa_private.durable_intake_upload_sessions_v1 where id = :'upload_session_id'::uuid) = 'stored_pending_intake'
  and (select state_version from veroxa_private.durable_intake_upload_sessions_v1 where id = :'upload_session_id'::uuid) = 2;
SQL
})" || fail 'could not verify the authority-first zero graph'
[[ "${authority_zero_graph}" == 't' ]] ||
  fail 'authority-first denial created or mutated an accepted graph'

PGAPPNAME='veroxa-t036-authority-drop' \
  dropdb \
    --maintenance-db="${source_database_url}" \
    --force \
    "${authority_database}"
authority_sandbox_created=0

# Clone the same pristine candidate graph again. This time a generic truth
# writer acquires the exact restaurant-scoped truth lock, append-supersedes the
# bound menu.primary row, and commits before first use. Registration must reject
# the now-stale candidate with one sanitized ineligible result and no graph/CAS.
PGAPPNAME='veroxa-t036-truth-create' \
  createdb \
    --maintenance-db="${source_database_url}" \
    --template="${sandbox_database}" \
    "${truth_database}"
truth_sandbox_created=1

truth_mutation_id="$({
  PGAPPNAME='veroxa-t036-truth-mutate-first' \
    psql \
      --dbname="${truth_database_url}" \
      --no-psqlrc \
      --quiet \
      --set=ON_ERROR_STOP=1 \
      --tuples-only \
      --no-align \
      --set=truth_confirmer_id="${truth_confirmer_id}" \
      --set=tenant_id="${tenant_id}" \
      --set=association_truth_id="${association_truth_id}" \
      --set=association_truth_successor_id="${association_truth_successor_id}" <<'SQL'
\o /dev/null
begin;
set local statement_timeout = '10s';
set local lock_timeout = '5s';
select pg_catalog.set_config(
  'request.jwt.claim.sub', :'truth_confirmer_id', true
);
select pg_catalog.set_config(
  'request.jwt.claim.role', 'authenticated', true
);
select pg_catalog.set_config(
  'request.jwt.claims',
  pg_catalog.jsonb_build_object(
    'sub', :'truth_confirmer_id',
    'role', 'authenticated'
  )::text,
  true
);
select pg_catalog.pg_advisory_xact_lock(
  pg_catalog.hashtextextended(
    'veroxa-truth-v4:' || (
      select truth.restaurant_id::text
      from public.veroxa_restaurant_truth_fields truth
      where truth.id = :'association_truth_id'::uuid
        and truth.restaurant_id = :'tenant_id'::uuid
    ),
    0
  )
);
update public.veroxa_restaurant_truth_fields
set is_current = false,
    status = 'superseded'
where id = :'association_truth_id'::uuid
  and restaurant_id = :'tenant_id'::uuid
  and field_key = 'menu.primary'
  and section = 'menu'
  and status = 'owner_confirmed'
  and source = 'owner'
  and is_current
  and owner_confirmed_by = :'truth_confirmer_id'::uuid;
\o
with truth_revision_clock as materialized (
  select pg_catalog.clock_timestamp() as recorded_at
)
insert into public.veroxa_restaurant_truth_fields (
  id, restaurant_id, field_key, section, value_json, status, source,
  is_current, owner_confirmed_by, owner_confirmed_at, supersedes_id, created_by,
  created_at, updated_at
)
select
  :'association_truth_successor_id'::uuid,
  old_truth.restaurant_id,
  old_truth.field_key,
  old_truth.section,
  old_truth.value_json || '{"revision":"writer-first"}'::jsonb,
  'owner_confirmed',
  'owner',
  true,
  old_truth.owner_confirmed_by,
  truth_revision_clock.recorded_at,
  old_truth.id,
  :'truth_confirmer_id'::uuid,
  truth_revision_clock.recorded_at,
  truth_revision_clock.recorded_at
from public.veroxa_restaurant_truth_fields old_truth
cross join truth_revision_clock
where old_truth.id = :'association_truth_id'::uuid
  and old_truth.restaurant_id = :'tenant_id'::uuid
  and not old_truth.is_current
  and old_truth.status = 'superseded'
returning id;
\o /dev/null
commit;
SQL
} 2>/dev/null)" || fail 'could not commit the truth-first superseding writer'
[[ "${truth_mutation_id}" == "${association_truth_successor_id}" ]] ||
  fail 'truth-first writer did not append exactly the expected successor'

PGAPPNAME='veroxa-t036-truth-denied-registration' \
  psql \
    --dbname="${truth_database_url}" \
    --no-psqlrc \
    --quiet \
    --tuples-only \
    --no-align \
    --set=actor_id="${actor_id}" \
    --set=auth_session_id="${auth_session_id}" \
    --set=auth_session_aal="${auth_session_aal}" \
    --set=auth_session_amr="${auth_session_amr}" \
    --set=auth_session_iat_epoch="${auth_session_iat_epoch}" \
    --set=auth_session_exp_epoch="${auth_session_exp_epoch}" \
    --set=registration_admission_id="${registration_admission_id}" \
    --set=registration_request_sha256="${registration_request_sha256}" \
    >"${truth_result}" 2>"${truth_error}" <<'SQL'
\set VERBOSITY terse
\o /dev/null
set statement_timeout = '10s';
set lock_timeout = '5s';
set role authenticated;
select pg_catalog.set_config(
  'request.jwt.claims',
  pg_catalog.jsonb_build_object(
    'sub', :'actor_id',
    'role', 'authenticated',
    'session_id', :'auth_session_id',
    'aal', :'auth_session_aal',
    'amr', :'auth_session_amr'::jsonb,
    'iat', :'auth_session_iat_epoch'::bigint,
    'exp', :'auth_session_exp_epoch'::bigint
  )::text,
  false
);
select pg_catalog.set_config('request.jwt.claim.sub', :'actor_id', false);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', false);
\o
select public.veroxa_register_durable_intake_v1(
  :'registration_admission_id'::uuid,
  :'registration_request_sha256'
);
\if :ERROR
\echo truth_sqlstate=:SQLSTATE
\else
\echo truth_denial_missing
\endif
SQL

grep -Eq '^ERROR: +durable_intake_registration_ineligible$' \
  "${truth_error}" || {
  sed -n '1,80p' "${truth_error}" >&2
  fail 'truth-first registration exposed a non-sanitized failure'
}
grep -Fxq 'truth_sqlstate=22023' "${truth_result}" || {
  sed -n '1,80p' "${truth_result}" >&2
  fail 'truth-first registration did not return sanitized SQLSTATE 22023'
}

truth_zero_graph="$({
  PGAPPNAME='veroxa-t036-truth-zero-graph' \
    psql \
      --dbname="${truth_database_url}" \
      --no-psqlrc \
      --set=ON_ERROR_STOP=1 \
      --tuples-only \
      --no-align \
      --set=upload_session_id="${upload_session_id}" \
      --set=association_truth_id="${association_truth_id}" \
      --set=association_truth_successor_id="${association_truth_successor_id}" \
      --set=tenant_id="${tenant_id}" <<'SQL'
select
  (select pg_catalog.count(*) from veroxa_private.durable_intake_correlation_roots_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_rights_instructions_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_association_instructions_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intakes_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_processing_jobs_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_receipts_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_audit_events_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_digest_evidence_v1) = 0
  and (select pg_catalog.count(*) from veroxa_private.durable_intake_upload_state_transitions_v1 where to_state = 'accepted') = 0
  and (select state from veroxa_private.durable_intake_upload_sessions_v1 where id = :'upload_session_id'::uuid) = 'stored_pending_intake'
  and (select state_version from veroxa_private.durable_intake_upload_sessions_v1 where id = :'upload_session_id'::uuid) = 2
  and (
    select
      not is_current
      and status = 'superseded'
      and owner_confirmed_at <= updated_at
      and updated_at <= pg_catalog.clock_timestamp()
    from public.veroxa_restaurant_truth_fields
    where id = :'association_truth_id'::uuid
  )
  and (
    select
      is_current
      and status = 'owner_confirmed'
      and source = 'owner'
      and evidence_class = 'unknown'
      and owner_confirmed_at = created_at
      and owner_confirmed_at = updated_at
      and owner_confirmed_at <= pg_catalog.clock_timestamp()
    from public.veroxa_restaurant_truth_fields
    where id = :'association_truth_successor_id'::uuid
  )
  and not exists (
    select 1
    from public.veroxa_momo_evidence_authorities
    where restaurant_id = :'tenant_id'::uuid
  );
SQL
})" || fail 'could not verify the truth-first zero graph'
[[ "${truth_zero_graph}" == 't' ]] ||
  fail 'truth-first denial created an accepted graph or lost truth lineage'

PGAPPNAME='veroxa-t036-truth-drop' \
  dropdb \
    --maintenance-db="${source_database_url}" \
    --force \
    "${truth_database}"
truth_sandbox_created=0

# The production RPC intentionally fails lock waits after five seconds. This
# disposable concurrency sandbox holds the winning transaction for 12.2 seconds
# solely to expose all lock edges, so widen only this cloned function's lock
# budget. Exact proconfig and role-membership readbacks prevent configuration
# drift; the production migration and source database remain untouched.
PGAPPNAME='veroxa-t036-rpc-lock-budget-override' \
  psql \
    --dbname="${sandbox_database_url}" \
    --no-psqlrc \
    --set=ON_ERROR_STOP=1 <<'SQL'
begin;

do $rpc_grant_membership$
begin
  if pg_catalog.current_setting('server_version_num')::integer >= 160000 then
    execute
      'grant veroxa_durable_intake_rpc_owner_v1 to postgres with inherit false granted by postgres';
    execute
      'grant veroxa_durable_intake_rpc_owner_v1 to postgres with set true granted by postgres';
  else
    execute
      'grant veroxa_durable_intake_rpc_owner_v1 to postgres';
  end if;
end;
$rpc_grant_membership$;

do $rpc_grant_membership_audit$
declare
  owner_oid oid := (
    select role_record.oid
    from pg_catalog.pg_roles role_record
    where role_record.rolname = 'veroxa_durable_intake_rpc_owner_v1'
  );
  postgres_oid oid := (
    select role_record.oid
    from pg_catalog.pg_roles role_record
    where role_record.rolname = 'postgres'
  );
  version_number integer :=
    pg_catalog.current_setting('server_version_num')::integer;
begin
  if version_number >= 160000 then
    if (
      select pg_catalog.count(*)
      from pg_catalog.pg_auth_members membership
      where membership.roleid = owner_oid
         or membership.member = owner_oid
    ) <> 2
    or not exists (
      select 1
      from pg_catalog.pg_auth_members membership
      where membership.roleid = owner_oid
        and membership.member = postgres_oid
        and membership.grantor = 10::oid
        and membership.admin_option
        and (pg_catalog.to_jsonb(membership)->>'inherit_option')::boolean
          is false
        and (pg_catalog.to_jsonb(membership)->>'set_option')::boolean
          is false
    )
    or not exists (
      select 1
      from pg_catalog.pg_auth_members membership
      where membership.roleid = owner_oid
        and membership.member = postgres_oid
        and membership.grantor = postgres_oid
        and not membership.admin_option
        and (pg_catalog.to_jsonb(membership)->>'inherit_option')::boolean
          is false
        and (pg_catalog.to_jsonb(membership)->>'set_option')::boolean
          is true
    ) then
      raise exception 't036_concurrency_rpc_owner_bridge_not_exact';
    end if;
  elsif (
    select pg_catalog.count(*)
    from pg_catalog.pg_auth_members membership
    where membership.roleid = owner_oid
       or membership.member = owner_oid
  ) <> 1
  or not exists (
    select 1
    from pg_catalog.pg_auth_members membership
    where membership.roleid = owner_oid
      and membership.member = postgres_oid
      and membership.grantor = postgres_oid
      and not membership.admin_option
  ) then
    raise exception 't036_concurrency_rpc_owner_bridge_not_exact';
  end if;
end;
$rpc_grant_membership_audit$;

do $t036_rpc_lock_config_override_before$
declare
  normalized_config text[];
begin
  select pg_catalog.array_agg(
    pg_catalog.lower(config_setting.setting)
    order by pg_catalog.lower(config_setting.setting)
  )
  into normalized_config
  from pg_catalog.pg_proc rpc
  cross join lateral pg_catalog.unnest(
    coalesce(rpc.proconfig, '{}'::text[])
  ) config_setting(setting)
  where rpc.oid = pg_catalog.to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,text)'
  );

  if normalized_config is distinct from array[
    'lock_timeout=5s',
    'search_path=pg_catalog',
    'statement_timeout=30s',
    'timezone=utc'
  ]::text[] then
    raise exception 't036_concurrency_rpc_override_original_config_mismatch';
  end if;
end;
$t036_rpc_lock_config_override_before$;

set local role veroxa_durable_intake_rpc_owner_v1;
alter function public.veroxa_register_durable_intake_v1(uuid, text)
  set lock_timeout = '25s';
reset role;

do $t036_rpc_lock_config_override_after$
declare
  normalized_config text[];
begin
  select pg_catalog.array_agg(
    pg_catalog.lower(config_setting.setting)
    order by pg_catalog.lower(config_setting.setting)
  )
  into normalized_config
  from pg_catalog.pg_proc rpc
  cross join lateral pg_catalog.unnest(
    coalesce(rpc.proconfig, '{}'::text[])
  ) config_setting(setting)
  where rpc.oid = pg_catalog.to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,text)'
  );

  if normalized_config is distinct from array[
    'lock_timeout=25s',
    'search_path=pg_catalog',
    'statement_timeout=30s',
    'timezone=utc'
  ]::text[] then
    raise exception 't036_concurrency_rpc_override_readback_mismatch';
  end if;
end;
$t036_rpc_lock_config_override_after$;

do $rpc_grant_membership_cleanup$
begin
  if pg_catalog.current_setting('server_version_num')::integer >= 160000 then
    execute
      'revoke veroxa_durable_intake_rpc_owner_v1 from postgres granted by postgres';
  else
    execute
      'revoke veroxa_durable_intake_rpc_owner_v1 from postgres';
  end if;
end;
$rpc_grant_membership_cleanup$;

do $rpc_grant_membership_final_audit$
declare
  owner_oid oid := (
    select role_record.oid
    from pg_catalog.pg_roles role_record
    where role_record.rolname = 'veroxa_durable_intake_rpc_owner_v1'
  );
  postgres_oid oid := (
    select role_record.oid
    from pg_catalog.pg_roles role_record
    where role_record.rolname = 'postgres'
  );
begin
  if pg_catalog.current_setting('server_version_num')::integer >= 160000 then
    if (
      select pg_catalog.count(*)
      from pg_catalog.pg_auth_members membership
      where membership.roleid = owner_oid
         or membership.member = owner_oid
    ) <> 1
    or not exists (
      select 1
      from pg_catalog.pg_auth_members membership
      where membership.roleid = owner_oid
        and membership.member = postgres_oid
        and membership.grantor = 10::oid
        and membership.admin_option
        and (pg_catalog.to_jsonb(membership)->>'inherit_option')::boolean
          is false
        and (pg_catalog.to_jsonb(membership)->>'set_option')::boolean
          is false
    ) then
      raise exception 't036_concurrency_rpc_owner_bridge_leaked';
    end if;
  elsif exists (
    select 1
    from pg_catalog.pg_auth_members membership
    where membership.roleid = owner_oid
       or membership.member = owner_oid
  ) then
    raise exception 't036_concurrency_rpc_owner_bridge_leaked';
  end if;
end;
$rpc_grant_membership_final_audit$;

commit;
SQL

gate_at="$({
  psql \
    --dbname="${sandbox_database_url}" \
    --no-psqlrc \
    --set=ON_ERROR_STOP=1 \
    --tuples-only \
    --no-align \
    --command="select pg_catalog.to_char(pg_catalog.clock_timestamp() + interval '5 seconds', 'YYYY-MM-DD\"T\"HH24:MI:SS.USOF')"
} 2>/dev/null)" || fail 'could not create the database-clock concurrency barrier'
[[ "${gate_at}" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.+-]+$ ]] ||
  fail 'database-clock concurrency barrier had an unexpected format'

run_registration() {
  local output_path="$1"
  local error_path="$2"
  local application_name="$3"

  PGAPPNAME="${application_name}" \
    psql \
      --dbname="${sandbox_database_url}" \
      --no-psqlrc \
      --quiet \
      --tuples-only \
      --no-align \
      --set=ON_ERROR_STOP=1 \
    --set=actor_id="${actor_id}" \
    --set=auth_session_id="${auth_session_id}" \
    --set=auth_session_aal="${auth_session_aal}" \
    --set=auth_session_amr="${auth_session_amr}" \
    --set=auth_session_iat_epoch="${auth_session_iat_epoch}" \
    --set=auth_session_exp_epoch="${auth_session_exp_epoch}" \
    --set=registration_admission_id="${registration_admission_id}" \
      --set=registration_request_sha256="${registration_request_sha256}" \
      --set=gate_at="${gate_at}" >"${output_path}" 2>"${error_path}" <<'SQL'
\o /dev/null
set statement_timeout = '30s';
set lock_timeout = '25s';
set idle_in_transaction_session_timeout = '30s';
set role authenticated;
select pg_catalog.set_config(
  'request.jwt.claims',
  pg_catalog.jsonb_build_object(
    'sub', :'actor_id',
    'role', 'authenticated',
    'session_id', :'auth_session_id',
    'aal', :'auth_session_aal',
    'amr', :'auth_session_amr'::jsonb,
    'iat', :'auth_session_iat_epoch'::bigint,
    'exp', :'auth_session_exp_epoch'::bigint
  )::text,
  false
);
select pg_catalog.set_config('request.jwt.claim.sub', :'actor_id', false);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', false);
select pg_catalog.pg_sleep(
  greatest(
    extract(
      epoch from (:'gate_at'::timestamptz - pg_catalog.clock_timestamp())
    ),
    0
  )
);
\o
with started as materialized (
  select pg_catalog.clock_timestamp() as started_at
), registration as materialized (
  select public.veroxa_register_durable_intake_v1(
    :'registration_admission_id'::uuid,
    :'registration_request_sha256'
  ) as result
  from started
)
select pg_catalog.jsonb_build_object(
  'started_at', (select started_at from started),
  'result', (select result from registration),
  'result_text', (select result::text from registration)
)::text;
SQL
}

run_registration \
  "${first_result}" "${first_error}" \
  'veroxa-t036-concurrency-first' &
first_pid=$!
run_registration \
  "${second_result}" "${second_error}" \
  'veroxa-t036-concurrency-second' &
second_pid=$!

lock_witness='f'
for _ in {1..100}; do
  lock_witness="$({
    PGAPPNAME='veroxa-t036-concurrency-observer' \
      psql \
        --dbname="${sandbox_database_url}" \
        --no-psqlrc \
        --set=ON_ERROR_STOP=1 \
        --tuples-only \
        --no-align \
        --command="
          with registration_session as materialized (
            select
              registration_actor.pid,
              registration_actor.wait_event_type,
              registration_actor.wait_event
            from pg_catalog.pg_stat_activity registration_actor
            where registration_actor.datname = '${sandbox_database}'
              and registration_actor.application_name in (
                'veroxa-t036-concurrency-first',
                'veroxa-t036-concurrency-second'
              )
              and registration_actor.state = 'active'
          ), sleeping_holder as materialized (
            select registration_actor.pid
            from registration_session registration_actor
            where registration_actor.wait_event_type = 'Timeout'
              and registration_actor.wait_event = 'PgSleep'
              and exists (
                select 1
                from pg_catalog.pg_locks held_lock
                join pg_catalog.pg_database held_database
                  on held_database.oid = held_lock.database
                where held_lock.pid = registration_actor.pid
                  and held_lock.locktype = 'advisory'
                  and held_lock.mode = 'ExclusiveLock'
                  and held_lock.granted
                  and held_database.datname = '${sandbox_database}'
              )
          ), waiting_peer as materialized (
            select registration_actor.pid
            from registration_session registration_actor
            where registration_actor.wait_event_type = 'Lock'
              and exists (
                select 1
                from pg_catalog.unnest(
                  pg_catalog.pg_blocking_pids(registration_actor.pid)
                ) blocker_pid(pid)
                join sleeping_holder holder
                  on holder.pid = blocker_pid.pid
              )
          )
          select
            (select pg_catalog.count(*) from registration_session) = 2
            and (select pg_catalog.count(*) from sleeping_holder) = 1
            and (select pg_catalog.count(*) from waiting_peer) = 1
        "
  } 2>/dev/null)" ||
    fail 'could not observe the exact root-hold concurrency barrier'
  [[ "${lock_witness}" == 't' ]] && break
  sleep 0.1
done
[[ "${lock_witness}" == 't' ]] ||
  fail 'the registrations never reached the root-hold truth-lock barrier'

# The winning and replaying RPC transactions hold the exact live Auth-session
# row FOR SHARE. A conforming sign-out DELETE must wait until both registrations
# linearize; it then deletes exactly one synthetic row and rolls back. The
# committed delete-first clone above proves the opposite ordering.
PGAPPNAME='veroxa-t036-concurrency-session-revoker' \
  psql \
    --dbname="${sandbox_database_url}" \
    --no-psqlrc \
    --quiet \
    --tuples-only \
    --no-align \
    --set=ON_ERROR_STOP=1 \
    --set=actor_id="${actor_id}" \
    --set=auth_session_id="${auth_session_id}" \
    >"${session_revoker_result}" 2>"${session_revoker_error}" <<'SQL' &
\o /dev/null
begin;
set local statement_timeout = '18s';
set local lock_timeout = '15s';
with deleted as (
  delete from auth.sessions session_record
  where session_record.id = :'auth_session_id'::uuid
    and session_record.user_id = :'actor_id'::uuid
  returning id
)
select pg_catalog.count(*) = 1 as session_deleted_exactly_once
from deleted
\gset
\if :session_deleted_exactly_once
\else
  \quit 3
\endif
select pg_catalog.pg_sleep(0.2);
rollback;
\o
\echo session_revoker_rolled_back
SQL
session_revoker_pid=$!

# The winning RPC has already passed its authority snapshot check and holds
# FOR SHARE locks on the exact restaurant, membership, and profile rows while
# the sandbox-only root trigger keeps its transaction open. Prove an authority
# version mutation cannot cross that decision/commit boundary: this UPDATE must
# wait on one of the two registration sessions, then roll back after the RPC
# linearizes. The authority-first clone above proves the opposite ordering.
PGAPPNAME='veroxa-t036-concurrency-authority-revoker' \
  psql \
    --dbname="${sandbox_database_url}" \
    --no-psqlrc \
    --quiet \
    --tuples-only \
    --no-align \
    --set=ON_ERROR_STOP=1 \
    --set=actor_id="${actor_id}" \
    --set=tenant_id="${tenant_id}" \
    >"${revoker_result}" 2>"${revoker_error}" <<'SQL' &
\o /dev/null
begin;
set local statement_timeout = '18s';
set local lock_timeout = '15s';
with changed as (
  update public.veroxa_restaurant_members
  set updated_at = updated_at + interval '1 microsecond'
  where user_id = :'actor_id'::uuid
    and restaurant_id = :'tenant_id'::uuid
  returning id
)
select pg_catalog.count(*) = 1 as changed_exactly_once
from changed
\gset
\if :changed_exactly_once
\else
  \quit 3
\endif
select pg_catalog.pg_sleep(0.2);
rollback;
\o
\echo authority_revoker_rolled_back
SQL
revoker_pid=$!

# The same winning RPC also holds the restaurant-scoped truth advisory lock and
# the exact menu.primary row SHARE lock. A conforming append-only truth writer
# must block before it can supersede that row; after registration commits it
# completes one successor in its transaction and rolls the entire writer back.
PGAPPNAME='veroxa-t036-concurrency-truth-revoker' \
  psql \
    --dbname="${sandbox_database_url}" \
    --no-psqlrc \
    --quiet \
    --tuples-only \
    --no-align \
    --set=ON_ERROR_STOP=1 \
    --set=truth_confirmer_id="${truth_confirmer_id}" \
    --set=tenant_id="${tenant_id}" \
    --set=association_truth_id="${association_truth_id}" \
    --set=association_truth_successor_id="${association_truth_successor_id}" \
    --set=association_truth_probe_id="${association_truth_probe_id}" \
    >"${truth_revoker_result}" 2>"${truth_revoker_error}" <<'SQL' &
\o /dev/null
begin;
set local statement_timeout = '18s';
set local lock_timeout = '15s';
select pg_catalog.set_config(
  'request.jwt.claim.sub', :'truth_confirmer_id', true
);
select pg_catalog.set_config(
  'request.jwt.claim.role', 'authenticated', true
);
select pg_catalog.set_config(
  'request.jwt.claims',
  pg_catalog.jsonb_build_object(
    'sub', :'truth_confirmer_id',
    'role', 'authenticated'
  )::text,
  true
);
-- Do not take an advisory lock manually here. This first write retires a
-- different row than the RPC's menu target in the exact append-only form
-- accepted by the inherited revision guard. The transaction rolls it back;
-- only the inherited restaurant lock trigger can serialize it behind the RPC.
with probe_changed as (
  update public.veroxa_restaurant_truth_fields probe
  set is_current = false,
      status = 'superseded'
  where probe.id = :'association_truth_probe_id'::uuid
    and probe.restaurant_id = :'tenant_id'::uuid
    and probe.field_key = 'hours.regular'
    and probe.section = 'hours'
    and probe.status = 'owner_confirmed'
    and probe.source = 'owner'
    and probe.is_current
    and probe.owner_confirmed_by = :'truth_confirmer_id'::uuid
  returning 1
)
select pg_catalog.count(*) = 1 as truth_probe_changed_exactly_once
from probe_changed
\gset
\if :truth_probe_changed_exactly_once
\else
  \quit 3
\endif
with retired as (
  update public.veroxa_restaurant_truth_fields
  set is_current = false,
      status = 'superseded'
  where id = :'association_truth_id'::uuid
    and restaurant_id = :'tenant_id'::uuid
    and field_key = 'menu.primary'
    and section = 'menu'
    and status = 'owner_confirmed'
    and source = 'owner'
    and is_current
    and owner_confirmed_by = :'truth_confirmer_id'::uuid
  returning *, pg_catalog.clock_timestamp() as truth_revision_at
), inserted as (
  insert into public.veroxa_restaurant_truth_fields (
    id, restaurant_id, field_key, section, value_json, status, source,
    is_current, owner_confirmed_by, owner_confirmed_at, supersedes_id,
    created_by, created_at, updated_at
  )
  select
    :'association_truth_successor_id'::uuid,
    retired.restaurant_id,
    retired.field_key,
    retired.section,
    retired.value_json || '{"revision":"registration-first-rollback"}'::jsonb,
    'owner_confirmed',
    'owner',
    true,
    retired.owner_confirmed_by,
    retired.truth_revision_at,
    retired.id,
    :'truth_confirmer_id'::uuid,
    retired.truth_revision_at,
    retired.truth_revision_at
  from retired
  returning id
)
select pg_catalog.count(*) = 1 as truth_changed_exactly_once
from inserted
\gset
\if :truth_changed_exactly_once
\else
  \quit 3
\endif
select pg_catalog.pg_sleep(0.2);
rollback;
\o
\echo truth_revoker_rolled_back
SQL
truth_revoker_pid=$!

session_lock_witness='f'
for _ in {1..120}; do
  session_lock_witness="$({
    PGAPPNAME='veroxa-t036-session-lock-observer' \
      psql \
        --dbname="${sandbox_database_url}" \
        --no-psqlrc \
        --set=ON_ERROR_STOP=1 \
        --tuples-only \
        --no-align \
        --command="
          select pg_catalog.count(*) = 1
          from pg_catalog.pg_stat_activity revoker
          where revoker.datname = '${sandbox_database}'
            and revoker.application_name =
              'veroxa-t036-concurrency-session-revoker'
            and revoker.state = 'active'
            and revoker.wait_event_type = 'Lock'
            and exists (
              select 1
              from pg_catalog.unnest(
                pg_catalog.pg_blocking_pids(revoker.pid)
              ) blocker_pid
              join pg_catalog.pg_stat_activity blocker
                on blocker.pid = blocker_pid
              where blocker.datname = '${sandbox_database}'
                and blocker.application_name in (
                  'veroxa-t036-concurrency-first',
                  'veroxa-t036-concurrency-second'
                )
            )
        "
  } 2>/dev/null)" ||
    fail 'could not observe the Auth-session revocation lock wait'
  [[ "${session_lock_witness}" == 't' ]] && break
  sleep 0.05
done
[[ "${session_lock_witness}" == 't' ]] ||
  fail 'Auth-session revocation did not wait on an exact registration session'

authority_lock_witness='f'
for _ in {1..100}; do
  authority_lock_witness="$({
    PGAPPNAME='veroxa-t036-authority-lock-observer' \
      psql \
        --dbname="${sandbox_database_url}" \
        --no-psqlrc \
        --set=ON_ERROR_STOP=1 \
        --tuples-only \
        --no-align \
        --command="
          select pg_catalog.count(*) = 1
          from pg_catalog.pg_stat_activity revoker
          where revoker.datname = '${sandbox_database}'
            and revoker.application_name =
              'veroxa-t036-concurrency-authority-revoker'
            and revoker.state = 'active'
            and revoker.wait_event_type = 'Lock'
            and exists (
              select 1
              from pg_catalog.unnest(
                pg_catalog.pg_blocking_pids(revoker.pid)
              ) blocker_pid
              join pg_catalog.pg_stat_activity blocker
                on blocker.pid = blocker_pid
              where blocker.datname = '${sandbox_database}'
                and blocker.application_name in (
                  'veroxa-t036-concurrency-first',
                  'veroxa-t036-concurrency-second'
                )
            )
        "
  } 2>/dev/null)" ||
    fail 'could not observe the authority mutation lock wait'
  [[ "${authority_lock_witness}" == 't' ]] && break
  sleep 0.05
done
[[ "${authority_lock_witness}" == 't' ]] ||
  fail 'authority mutation did not wait on an exact registration session'

truth_lock_witness='f'
for _ in {1..100}; do
  truth_lock_witness="$({
    PGAPPNAME='veroxa-t036-truth-lock-observer' \
      psql \
        --dbname="${sandbox_database_url}" \
        --no-psqlrc \
        --set=ON_ERROR_STOP=1 \
        --tuples-only \
        --no-align \
        --command="
          select pg_catalog.count(*) = 1
          from pg_catalog.pg_stat_activity truth_writer
          where truth_writer.datname = '${sandbox_database}'
            and truth_writer.application_name =
              'veroxa-t036-concurrency-truth-revoker'
            and truth_writer.state = 'active'
            and truth_writer.wait_event_type = 'Lock'
            and exists (
              select 1
              from pg_catalog.unnest(
                pg_catalog.pg_blocking_pids(truth_writer.pid)
              ) blocker_pid
              join pg_catalog.pg_stat_activity blocker
                on blocker.pid = blocker_pid
              where blocker.datname = '${sandbox_database}'
                and blocker.application_name in (
                  'veroxa-t036-concurrency-first',
                  'veroxa-t036-concurrency-second'
                )
            )
            and exists (
              select 1
              from pg_catalog.pg_locks waiting_lock
              join pg_catalog.pg_locks held_lock
                on held_lock.locktype = waiting_lock.locktype
               and held_lock.database is not distinct from
                 waiting_lock.database
               and held_lock.classid is not distinct from waiting_lock.classid
               and held_lock.objid is not distinct from waiting_lock.objid
               and held_lock.objsubid is not distinct from waiting_lock.objsubid
               and held_lock.granted
               and held_lock.pid = any (
                 pg_catalog.pg_blocking_pids(truth_writer.pid)
               )
              join pg_catalog.pg_stat_activity advisory_holder
                on advisory_holder.pid = held_lock.pid
              where waiting_lock.pid = truth_writer.pid
                and waiting_lock.locktype = 'advisory'
                and not waiting_lock.granted
                and advisory_holder.datname = '${sandbox_database}'
                and advisory_holder.application_name in (
                  'veroxa-t036-concurrency-first',
                  'veroxa-t036-concurrency-second'
                )
            )
        "
  } 2>/dev/null)" ||
    fail 'could not observe the truth writer lock wait'
  [[ "${truth_lock_witness}" == 't' ]] && break
  sleep 0.05
done
[[ "${truth_lock_witness}" == 't' ]] ||
  fail 'inherited truth trigger did not wait on the RPC advisory lock'

set +e
wait "${first_pid}"
first_status=$?
wait "${second_pid}"
second_status=$?
wait "${session_revoker_pid}"
session_revoker_status=$?
wait "${revoker_pid}"
revoker_status=$?
wait "${truth_revoker_pid}"
truth_revoker_status=$?
set -e

if [[ "${first_status}" -ne 0 || "${second_status}" -ne 0 ||
  "${session_revoker_status}" -ne 0 ||
  "${revoker_status}" -ne 0 || "${truth_revoker_status}" -ne 0 ]]; then
  {
    printf 'registration_first_status=%s\n' "${first_status}"
    printf 'registration_second_status=%s\n' "${second_status}"
    printf 'session_revoker_status=%s\n' "${session_revoker_status}"
    printf 'authority_revoker_status=%s\n' "${revoker_status}"
    printf 'truth_revoker_status=%s\n' "${truth_revoker_status}"
    printf '%s\n' 'registration_first_error:'
    sed -n '1,80p' "${first_error}"
    printf '%s\n' 'registration_second_error:'
    sed -n '1,80p' "${second_error}"
    printf '%s\n' 'session_revoker_error:'
    sed -n '1,80p' "${session_revoker_error}"
    printf '%s\n' 'authority_revoker_error:'
    sed -n '1,80p' "${revoker_error}"
    printf '%s\n' 'truth_revoker_error:'
    sed -n '1,80p' "${truth_revoker_error}"
  } >&2
  fail 'a registration, authority, or truth-lock concurrency session failed'
fi
[[ ! -s "${first_error}" && ! -s "${second_error}" &&
  ! -s "${session_revoker_error}" &&
  ! -s "${revoker_error}" && ! -s "${truth_revoker_error}" ]] || {
  sed -n '1,80p' "${first_error}" >&2
  sed -n '1,80p' "${second_error}" >&2
  sed -n '1,80p' "${session_revoker_error}" >&2
  sed -n '1,80p' "${revoker_error}" >&2
  sed -n '1,80p' "${truth_revoker_error}" >&2
  fail 'a concurrency session emitted unexpected stderr'
}
grep -Fxq 'session_revoker_rolled_back' "${session_revoker_result}" ||
  fail 'the Auth-session revocation did not complete and roll back exactly once'
grep -Fxq 'authority_revoker_rolled_back' "${revoker_result}" ||
  fail 'the authority mutation did not complete and roll back exactly once'
grep -Fxq 'truth_revoker_rolled_back' "${truth_revoker_result}" ||
  fail 'the truth writer did not complete and roll back exactly once'

# Restore the cloned RPC's exact production lock budget before any later
# replay or conflict proof, then verify no temporary SET-role bridge remains.
PGAPPNAME='veroxa-t036-rpc-lock-budget-restore' \
  psql \
    --dbname="${sandbox_database_url}" \
    --no-psqlrc \
    --set=ON_ERROR_STOP=1 <<'SQL'
begin;

do $rpc_grant_membership$
begin
  if pg_catalog.current_setting('server_version_num')::integer >= 160000 then
    execute
      'grant veroxa_durable_intake_rpc_owner_v1 to postgres with inherit false granted by postgres';
    execute
      'grant veroxa_durable_intake_rpc_owner_v1 to postgres with set true granted by postgres';
  else
    execute
      'grant veroxa_durable_intake_rpc_owner_v1 to postgres';
  end if;
end;
$rpc_grant_membership$;

do $rpc_grant_membership_audit$
declare
  owner_oid oid := (
    select role_record.oid
    from pg_catalog.pg_roles role_record
    where role_record.rolname = 'veroxa_durable_intake_rpc_owner_v1'
  );
  postgres_oid oid := (
    select role_record.oid
    from pg_catalog.pg_roles role_record
    where role_record.rolname = 'postgres'
  );
  version_number integer :=
    pg_catalog.current_setting('server_version_num')::integer;
begin
  if version_number >= 160000 then
    if (
      select pg_catalog.count(*)
      from pg_catalog.pg_auth_members membership
      where membership.roleid = owner_oid
         or membership.member = owner_oid
    ) <> 2
    or not exists (
      select 1
      from pg_catalog.pg_auth_members membership
      where membership.roleid = owner_oid
        and membership.member = postgres_oid
        and membership.grantor = 10::oid
        and membership.admin_option
        and (pg_catalog.to_jsonb(membership)->>'inherit_option')::boolean
          is false
        and (pg_catalog.to_jsonb(membership)->>'set_option')::boolean
          is false
    )
    or not exists (
      select 1
      from pg_catalog.pg_auth_members membership
      where membership.roleid = owner_oid
        and membership.member = postgres_oid
        and membership.grantor = postgres_oid
        and not membership.admin_option
        and (pg_catalog.to_jsonb(membership)->>'inherit_option')::boolean
          is false
        and (pg_catalog.to_jsonb(membership)->>'set_option')::boolean
          is true
    ) then
      raise exception 't036_concurrency_rpc_owner_bridge_not_exact';
    end if;
  elsif (
    select pg_catalog.count(*)
    from pg_catalog.pg_auth_members membership
    where membership.roleid = owner_oid
       or membership.member = owner_oid
  ) <> 1
  or not exists (
    select 1
    from pg_catalog.pg_auth_members membership
    where membership.roleid = owner_oid
      and membership.member = postgres_oid
      and membership.grantor = postgres_oid
      and not membership.admin_option
  ) then
    raise exception 't036_concurrency_rpc_owner_bridge_not_exact';
  end if;
end;
$rpc_grant_membership_audit$;

do $t036_rpc_lock_config_restore_before$
declare
  normalized_config text[];
begin
  select pg_catalog.array_agg(
    pg_catalog.lower(config_setting.setting)
    order by pg_catalog.lower(config_setting.setting)
  )
  into normalized_config
  from pg_catalog.pg_proc rpc
  cross join lateral pg_catalog.unnest(
    coalesce(rpc.proconfig, '{}'::text[])
  ) config_setting(setting)
  where rpc.oid = pg_catalog.to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,text)'
  );

  if normalized_config is distinct from array[
    'lock_timeout=25s',
    'search_path=pg_catalog',
    'statement_timeout=30s',
    'timezone=utc'
  ]::text[] then
    raise exception 't036_concurrency_rpc_restore_original_config_mismatch';
  end if;
end;
$t036_rpc_lock_config_restore_before$;

set local role veroxa_durable_intake_rpc_owner_v1;
alter function public.veroxa_register_durable_intake_v1(uuid, text)
  set lock_timeout = '5s';
reset role;

do $t036_rpc_lock_config_restore_after$
declare
  normalized_config text[];
begin
  select pg_catalog.array_agg(
    pg_catalog.lower(config_setting.setting)
    order by pg_catalog.lower(config_setting.setting)
  )
  into normalized_config
  from pg_catalog.pg_proc rpc
  cross join lateral pg_catalog.unnest(
    coalesce(rpc.proconfig, '{}'::text[])
  ) config_setting(setting)
  where rpc.oid = pg_catalog.to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,text)'
  );

  if normalized_config is distinct from array[
    'lock_timeout=5s',
    'search_path=pg_catalog',
    'statement_timeout=30s',
    'timezone=utc'
  ]::text[] then
    raise exception 't036_concurrency_rpc_restore_readback_mismatch';
  end if;
end;
$t036_rpc_lock_config_restore_after$;

do $rpc_grant_membership_cleanup$
begin
  if pg_catalog.current_setting('server_version_num')::integer >= 160000 then
    execute
      'revoke veroxa_durable_intake_rpc_owner_v1 from postgres granted by postgres';
  else
    execute
      'revoke veroxa_durable_intake_rpc_owner_v1 from postgres';
  end if;
end;
$rpc_grant_membership_cleanup$;

do $rpc_grant_membership_final_audit$
declare
  owner_oid oid := (
    select role_record.oid
    from pg_catalog.pg_roles role_record
    where role_record.rolname = 'veroxa_durable_intake_rpc_owner_v1'
  );
  postgres_oid oid := (
    select role_record.oid
    from pg_catalog.pg_roles role_record
    where role_record.rolname = 'postgres'
  );
begin
  if pg_catalog.current_setting('server_version_num')::integer >= 160000 then
    if (
      select pg_catalog.count(*)
      from pg_catalog.pg_auth_members membership
      where membership.roleid = owner_oid
         or membership.member = owner_oid
    ) <> 1
    or not exists (
      select 1
      from pg_catalog.pg_auth_members membership
      where membership.roleid = owner_oid
        and membership.member = postgres_oid
        and membership.grantor = 10::oid
        and membership.admin_option
        and (pg_catalog.to_jsonb(membership)->>'inherit_option')::boolean
          is false
        and (pg_catalog.to_jsonb(membership)->>'set_option')::boolean
          is false
    ) then
      raise exception 't036_concurrency_rpc_owner_bridge_leaked';
    end if;
  elsif exists (
    select 1
    from pg_catalog.pg_auth_members membership
    where membership.roleid = owner_oid
       or membership.member = owner_oid
  ) then
    raise exception 't036_concurrency_rpc_owner_bridge_leaked';
  end if;
end;
$rpc_grant_membership_final_audit$;

commit;
SQL

psql \
  --dbname="${sandbox_database_url}" \
  --no-psqlrc \
  --set=ON_ERROR_STOP=1 <<'SQL'
drop trigger t036_concurrency_hold_root_insert_v1
on veroxa_private.durable_intake_correlation_roots_v1;
drop function veroxa_private.t036_concurrency_hold_root_insert_v1();
SQL

python3 - "${first_result}" "${second_result}" <<'PY'
import json
import sys
from datetime import datetime
from pathlib import Path
from uuid import UUID

def read_one(path: str) -> dict:
    lines = [line for line in Path(path).read_text().splitlines() if line.strip()]
    if len(lines) != 1:
        raise SystemExit(f"expected one registration result in {path}, got {len(lines)}")
    value = json.loads(lines[0])
    if set(value) != {"started_at", "result", "result_text"}:
        raise SystemExit("registration envelope fields were not exact")
    result = value["result"]
    expected_fields = {
        "semantic_result",
        "receipt_handle",
        "intake_handle",
        "correlation_handle",
        "digest_verification_state",
    }
    if not isinstance(result, dict) or set(result) != expected_fields:
        raise SystemExit("sanitized registration result fields were not exact")
    if result["semantic_result"] != "accepted":
        raise SystemExit("registration did not return accepted")
    if result["digest_verification_state"] != "pending_async_verification":
        raise SystemExit("registration crossed the post-ack digest boundary")
    if not isinstance(value["result_text"], str):
        raise SystemExit("registration result text was not captured")
    if json.loads(value["result_text"]) != result:
        raise SystemExit("registration result text did not encode the returned JSONB")
    for field in ("receipt_handle", "intake_handle", "correlation_handle"):
        UUID(result[field])
    return value

first = read_one(sys.argv[1])
second = read_one(sys.argv[2])
if first["result_text"].encode("utf-8") != second["result_text"].encode("utf-8"):
    raise SystemExit("exact replay was not byte-identical JSONB text")
started = [datetime.fromisoformat(value["started_at"]) for value in (first, second)]
if abs((started[0] - started[1]).total_seconds()) > 1:
    raise SystemExit("the two sessions did not cross the database barrier concurrently")
PY

# Prove one complete graph and no duplicate root, receipt, job, event, or
# transition. Five immutable audit facts share one root: intake accepted,
# rights instruction created, restaurant association created, receipt
# committed, and processing job enqueued. Instruction facts are nested under
# the accepted event but are not falsely attributed to it as their cause. This
# also proves the receipt carries no full-byte digest evidence and every
# consequential/external-action flag remains false.
psql \
  --dbname="${sandbox_database_url}" \
  --no-psqlrc \
  --set=ON_ERROR_STOP=1 \
  --set=tenant_id="${tenant_id}" \
  --set=actor_id="${actor_id}" \
  --set=auth_session_id="${auth_session_id}" \
  --set=truth_confirmer_id="${truth_confirmer_id}" \
  --set=upload_session_id="${upload_session_id}" \
  --set=association_truth_id="${association_truth_id}" \
  --set=association_truth_successor_id="${association_truth_successor_id}" \
  --set=association_truth_probe_id="${association_truth_probe_id}" \
  --set=registration_admission_id="${registration_admission_id}" <<'SQL'
select pg_catalog.set_config('veroxa.t036_actor_id', :'actor_id', false);
select pg_catalog.set_config(
  'veroxa.t036_auth_session_id',
  :'auth_session_id',
  false
);
select pg_catalog.set_config(
  'veroxa.t036_truth_confirmer_id',
  :'truth_confirmer_id',
  false
);
select pg_catalog.set_config('veroxa.t036_tenant_id', :'tenant_id', false);
select pg_catalog.set_config(
  'veroxa.t036_upload_session_id',
  :'upload_session_id',
  false
);
select pg_catalog.set_config(
  'veroxa.t036_registration_admission_id',
  :'registration_admission_id',
  false
);
select pg_catalog.set_config(
  'veroxa.t036_association_truth_id',
  :'association_truth_id',
  false
);
select pg_catalog.set_config(
  'veroxa.t036_association_truth_successor_id',
  :'association_truth_successor_id',
  false
);
select pg_catalog.set_config(
  'veroxa.t036_association_truth_probe_id',
  :'association_truth_probe_id',
  false
);

do $verify_atomic_graph$
declare
  graph_count integer;
begin
  if (select pg_catalog.count(*) from veroxa_private.durable_intake_registration_admissions_v1) <> 1
    or (
      select pg_catalog.count(*)
      from veroxa_private.durable_intake_registration_eligibility_decisions_v1
    ) <> 1
    or (select pg_catalog.count(*) from veroxa_private.durable_intake_correlation_roots_v1) <> 1
    or (select pg_catalog.count(*) from veroxa_private.durable_intake_rights_instructions_v1) <> 1
    or (select pg_catalog.count(*) from veroxa_private.durable_intake_association_instructions_v1) <> 1
    or (select pg_catalog.count(*) from veroxa_private.durable_intakes_v1) <> 1
    or (select pg_catalog.count(*) from veroxa_private.durable_intake_processing_jobs_v1) <> 1
    or (select pg_catalog.count(*) from veroxa_private.durable_intake_receipts_v1) <> 1
    or (select pg_catalog.count(*) from veroxa_private.durable_intake_audit_events_v1) <> 5
    or (select pg_catalog.count(*) from veroxa_private.durable_intake_digest_evidence_v1) <> 0
    or (
      select pg_catalog.count(*)
      from veroxa_private.durable_intake_upload_state_transitions_v1
    ) <> 3
    or (
      select pg_catalog.count(*)
      from veroxa_private.durable_intake_upload_state_transitions_v1
      where to_state = 'accepted'
    ) <> 1 then
    raise exception 't036_concurrency_duplicate_or_partial_graph';
  end if;

  select pg_catalog.count(*) into strict graph_count
  from veroxa_private.durable_intake_registration_admissions_v1 admission
  join veroxa_private.durable_intake_upload_intents_v1 intent
    on intent.id = admission.upload_intent_id
   and intent.actor_id = admission.actor_id
   and intent.tenant_id = admission.tenant_id
   and intent.restaurant_id = admission.restaurant_id
  join auth.sessions auth_session
    on auth_session.id = admission.auth_session_id
   and auth_session.user_id = admission.actor_id
  join veroxa_private.durable_intake_registration_eligibility_decisions_v1
    decision_record
    on decision_record.id = admission.eligibility_decision_id
   and decision_record.decision_version =
     admission.eligibility_decision_version
   and decision_record.canonical_decision_sha256 =
     admission.eligibility_decision_sha256
   and decision_record.capability_binding_sha256 =
     admission.eligibility_capability_binding_sha256
   and decision_record.rollout_control_version =
     admission.eligibility_rollout_control_version
   and decision_record.authorization_rule_version =
     admission.eligibility_authorization_rule_version
   and decision_record.quota_policy_version =
     admission.eligibility_quota_policy_version
   and decision_record.registration_admission_id = admission.id
   and decision_record.registration_operation_id =
     admission.registration_operation_id
   and decision_record.actor_id = admission.actor_id
   and decision_record.auth_session_id = admission.auth_session_id
   and decision_record.auth_session_aal = admission.auth_session_aal
   and decision_record.auth_session_method_sha256 =
     admission.auth_session_method_sha256
   and decision_record.auth_session_issued_at =
     admission.auth_session_issued_at
   and decision_record.auth_session_expires_at =
     admission.auth_session_expires_at
   and decision_record.upload_intent_id = admission.upload_intent_id
   and decision_record.upload_session_id = admission.upload_session_id
   and decision_record.object_binding_id = admission.object_binding_id
   and decision_record.storage_observation_id =
     admission.storage_observation_id
   and decision_record.authority_membership_id =
     admission.authority_membership_id
   and decision_record.authority_membership_updated_at =
     admission.authority_membership_updated_at
   and decision_record.authority_restaurant_updated_at =
     admission.authority_restaurant_updated_at
   and decision_record.authority_profile_updated_at =
     admission.authority_profile_updated_at
   and decision_record.authority_snapshot_sha256 =
     admission.authority_snapshot_sha256
   and decision_record.tenant_id = admission.tenant_id
   and decision_record.restaurant_id = admission.restaurant_id
  join public.veroxa_restaurant_truth_fields truth
    on truth.id = admission.association_target_id
   and truth.id = admission.association_truth_snapshot_id
   and truth.restaurant_id = admission.restaurant_id
  join veroxa_private.durable_intakes_v1 intake
    on intake.registration_admission_id = admission.id
   and intake.registration_request_sha256 =
     admission.registration_request_sha256
   and intake.tenant_id = admission.tenant_id
   and intake.restaurant_id = admission.restaurant_id
   and intake.registration_auth_session_id = admission.auth_session_id
   and intake.registration_auth_session_aal = admission.auth_session_aal
   and intake.registration_auth_session_method_sha256 =
     admission.auth_session_method_sha256
   and intake.registration_auth_session_issued_at =
     admission.auth_session_issued_at
   and intake.registration_auth_session_expires_at =
     admission.auth_session_expires_at
   and intake.registration_authority_membership_id =
     admission.authority_membership_id
   and intake.registration_authority_membership_updated_at =
     admission.authority_membership_updated_at
   and intake.registration_authority_restaurant_updated_at =
     admission.authority_restaurant_updated_at
   and intake.registration_authority_profile_updated_at =
     admission.authority_profile_updated_at
   and intake.registration_authority_snapshot_sha256 =
     admission.authority_snapshot_sha256
  join veroxa_private.durable_intake_receipts_v1 receipt
    on receipt.intake_id = intake.id
   and receipt.tenant_id = intake.tenant_id
   and receipt.restaurant_id = intake.restaurant_id
  join veroxa_private.durable_intake_processing_jobs_v1 job
    on job.id = receipt.processing_job_id
   and job.initial_receipt_id = receipt.id
   and job.intake_id = intake.id
   and job.tenant_id = intake.tenant_id
   and job.restaurant_id = intake.restaurant_id
  join veroxa_private.durable_intake_correlation_roots_v1 root
    on root.id = receipt.correlation_root_id
   and root.tenant_id = receipt.tenant_id
   and root.restaurant_id = receipt.restaurant_id
  join veroxa_private.durable_intake_rights_instructions_v1 rights_record
    on rights_record.id = receipt.rights_instruction_id
   and rights_record.correlation_root_id = root.id
   and rights_record.tenant_id = receipt.tenant_id
   and rights_record.restaurant_id = receipt.restaurant_id
  join veroxa_private.durable_intake_association_instructions_v1 association
    on association.id = receipt.association_instruction_id
   and association.rights_instruction_id = rights_record.id
   and association.correlation_root_id = root.id
   and association.tenant_id = receipt.tenant_id
   and association.restaurant_id = receipt.restaurant_id
   and association.authorizing_actor_id = admission.actor_id
   and association.association_mode = admission.association_mode
   and association.target_type = admission.association_target_type
   and association.target_id = admission.association_target_id
   and association.target_version = admission.association_target_version
   and association.truth_snapshot_id =
     admission.association_truth_snapshot_id
   and association.truth_snapshot_sha256 =
     admission.association_truth_snapshot_sha256
  join veroxa_private.durable_intake_upload_sessions_v1 session_record
    on session_record.id = receipt.upload_session_id
   and session_record.accepted_intake_id = intake.id
   and session_record.accepted_receipt_id = receipt.id
   and session_record.accepted_correlation_root_id = root.id
   and session_record.tenant_id = receipt.tenant_id
   and session_record.restaurant_id = receipt.restaurant_id
  join veroxa_private.durable_intake_audit_events_v1 event_record
    on event_record.aggregate_id = session_record.id
   and event_record.subject_id = intake.id
   and event_record.correlation_root_id = root.id
   and event_record.tenant_id = receipt.tenant_id
   and event_record.restaurant_id = receipt.restaurant_id
  join veroxa_private.durable_intake_audit_events_v1 rights_event
    on rights_event.aggregate_id = rights_record.id
   and rights_event.subject_id = rights_record.id
   and rights_event.correlation_root_id = root.id
   and rights_event.tenant_id = receipt.tenant_id
   and rights_event.restaurant_id = receipt.restaurant_id
  join veroxa_private.durable_intake_audit_events_v1 association_event
    on association_event.aggregate_id = association.id
   and association_event.subject_id = association.id
   and association_event.correlation_root_id = root.id
   and association_event.tenant_id = receipt.tenant_id
   and association_event.restaurant_id = receipt.restaurant_id
  join veroxa_private.durable_intake_audit_events_v1 receipt_event
    on receipt_event.aggregate_id = receipt.id
   and receipt_event.subject_id = receipt.id
   and receipt_event.correlation_root_id = root.id
   and receipt_event.tenant_id = receipt.tenant_id
   and receipt_event.restaurant_id = receipt.restaurant_id
  join veroxa_private.durable_intake_audit_events_v1 job_event
    on job_event.aggregate_id = job.id
   and job_event.subject_id = job.id
   and job_event.correlation_root_id = root.id
   and job_event.tenant_id = receipt.tenant_id
   and job_event.restaurant_id = receipt.restaurant_id
  join veroxa_private.durable_intake_upload_state_transitions_v1 transition_record
    on transition_record.upload_session_id = session_record.id
   and transition_record.accepted_receipt_id = receipt.id
   and transition_record.correlation_root_id = root.id
   and transition_record.tenant_id = receipt.tenant_id
   and transition_record.restaurant_id = receipt.restaurant_id
  where admission.id = pg_catalog.current_setting(
      'veroxa.t036_registration_admission_id'
    )::uuid
    and admission.tenant_id =
      pg_catalog.current_setting('veroxa.t036_tenant_id')::uuid
    and admission.actor_id =
      pg_catalog.current_setting('veroxa.t036_actor_id')::uuid
    and admission.auth_session_id = pg_catalog.current_setting(
      'veroxa.t036_auth_session_id'
    )::uuid
    and admission.auth_session_expires_at > pg_catalog.clock_timestamp()
    and (
      (pg_catalog.to_jsonb(auth_session) ->> 'not_after') is null
      or (pg_catalog.to_jsonb(auth_session) ->> 'not_after')::timestamptz >
        pg_catalog.clock_timestamp()
    )
    and intent.request_sha256 =
      admission.expected_upload_intent_request_sha256
    and intent.contract_version =
      admission.expected_upload_intent_contract_version
    and intent.schema_version =
      admission.expected_upload_intent_schema_version
    and intent.policy_version =
      admission.expected_upload_intent_policy_version
    and intent.request_sha256 <> admission.registration_request_sha256
    and admission.association_mode = 'restaurant_supplied_candidate'
    and admission.association_target_type = 'restaurant_truth_field'
    and admission.association_target_id = pg_catalog.current_setting(
      'veroxa.t036_association_truth_id'
    )::uuid
    and truth.field_key = 'menu.primary'
    and truth.section = 'menu'
    and truth.status = 'owner_confirmed'
    and truth.source = 'owner'
    and truth.is_current
    and truth.owner_confirmed_at = truth.created_at
    and truth.owner_confirmed_at = truth.updated_at
    and truth.owner_confirmed_at <= pg_catalog.clock_timestamp()
    and truth.owner_confirmed_by = pg_catalog.current_setting(
      'veroxa.t036_truth_confirmer_id'
    )::uuid
    and truth.owner_confirmed_by <> admission.actor_id
    and not exists (
      select 1
      from public.veroxa_restaurant_truth_fields successor_truth
      where successor_truth.id = pg_catalog.current_setting(
        'veroxa.t036_association_truth_successor_id'
      )::uuid
         or successor_truth.supersedes_id = truth.id
    )
    and exists (
      select 1
      from public.veroxa_restaurant_truth_fields trigger_probe
      where trigger_probe.id = pg_catalog.current_setting(
        'veroxa.t036_association_truth_probe_id'
      )::uuid
        and trigger_probe.restaurant_id = admission.restaurant_id
        and trigger_probe.field_key = 'hours.regular'
        and trigger_probe.section = 'hours'
        and trigger_probe.value_json =
          '{"kind":"hours_reference","label":"T036 Advisory Trigger Probe"}'::jsonb
        and trigger_probe.status = 'owner_confirmed'
        and trigger_probe.source = 'owner'
        and trigger_probe.is_current
        and trigger_probe.owner_confirmed_at = trigger_probe.created_at
        and trigger_probe.owner_confirmed_at = trigger_probe.updated_at
        and trigger_probe.owner_confirmed_at <= pg_catalog.clock_timestamp()
    )
    and association.state = 'active_candidate'
    and association.transition_reason = 'atomic_registration'
    and rights_record.restrictions = admission.rights_restrictions
    and rights_record.restrictions = '{}'::jsonb
    and association.protected_context =
      admission.association_protected_context
    and association.protected_context = '{}'::jsonb
    and intake.registration_schema_version =
      admission.registration_schema_version
    and intake.registration_contract_version =
      admission.registration_contract_version
    and intake.registration_policy_version =
      admission.registration_policy_version
    and intake.registration_eligibility_decision_id = decision_record.id
    and intake.registration_eligibility_decision_version =
      decision_record.decision_version
    and intake.registration_eligibility_decision_sha256 =
      decision_record.canonical_decision_sha256
    and intake.registration_eligibility_capability_binding_sha256 =
      decision_record.capability_binding_sha256
    and intake.registration_rollout_control_version =
      decision_record.rollout_control_version
    and intake.registration_authorization_rule_version =
      decision_record.authorization_rule_version
    and intake.registration_quota_policy_version =
      decision_record.quota_policy_version
    and decision_record.rollout_enabled
    and not decision_record.emergency_stop_active
    and decision_record.authorization_result = 'allowed'
    and decision_record.quota_result = 'allowed'
    and decision_record.eligibility_result = 'allowed'
    and not decision_record.external_action_allowed
    and not decision_record.provider_execution_allowed
    and not decision_record.deletion_allowed
    and not exists (
      select 1
      from veroxa_private.durable_intake_registration_eligibility_decisions_v1
        successor
      where successor.supersedes_decision_id = decision_record.id
    )
    and session_record.id =
      pg_catalog.current_setting('veroxa.t036_upload_session_id')::uuid
    and session_record.state = 'accepted'
    and session_record.state_version = 3
    and receipt.semantic_result = 'accepted'
    and receipt.digest_evidence_state = 'pending_async_verification'
    and job.state = 'queued'
    and job.workflow_graph_id = admission.workflow_graph_id
    and job.workflow_version = admission.workflow_version
    and job.stage_contract_version = admission.job_stage_contract_version
    and job.stage_contract_version = 1
    and job.priority_class = admission.job_priority_class
    and job.priority_class = 'standard'
    and job.root_work_class = 'durable_intake_processing'
    and job.max_attempts = admission.job_max_attempts
    and event_record.subject_kind = 'durable_intake'
    and event_record.aggregate_kind = 'durable_intake_upload_session'
    and event_record.aggregate_sequence = session_record.state_version
    and event_record.event_type = 'durable_intake.accepted.v1'
    and event_record.event_schema_version = admission.event_schema_version
    and event_record.causation_event_id is null
    and event_record.parent_event_id is null
    and event_record.reason_class = 'atomic_registration'
    and event_record.semantic_event_key =
      'durable-intake-accepted:' || admission.registration_operation_id::text
    and event_record.actor_id =
      pg_catalog.current_setting('veroxa.t036_actor_id')::uuid
    and event_record.actor_authority_class =
      admission.actor_authority_class
    and event_record.before_state = 'stored_pending_intake'
    and event_record.after_state = 'accepted'
    and event_record.outcome_class = 'accepted'
    and rights_event.subject_kind =
      'durable_intake_rights_instruction'
    and rights_event.aggregate_kind =
      'durable_intake_rights_instruction'
    and rights_event.aggregate_sequence = 1
    and rights_event.event_type =
      'durable_intake.rights_instruction_created.v1'
    and rights_event.event_schema_version = event_record.event_schema_version
    and rights_event.causation_event_id is null
    and rights_event.parent_event_id = event_record.id
    and rights_event.actor_id = event_record.actor_id
    and rights_event.actor_authority_class =
      event_record.actor_authority_class
    and rights_event.before_state is null
    and rights_event.after_state = rights_record.state
    and rights_event.outcome_class = 'created'
    and rights_event.reason_class = 'atomic_registration'
    and rights_event.semantic_event_key =
      'durable-intake-rights-instruction-created:' ||
        admission.registration_operation_id::text
    and association_event.subject_kind =
      'durable_intake_association_instruction'
    and association_event.aggregate_kind =
      'durable_intake_association_instruction'
    and association_event.aggregate_sequence = 1
    and association_event.event_type =
      'durable_intake.restaurant_association_created.v1'
    and association_event.event_schema_version =
      event_record.event_schema_version
    and association_event.causation_event_id is null
    and association_event.parent_event_id = event_record.id
    and association_event.actor_id = event_record.actor_id
    and association_event.actor_authority_class =
      event_record.actor_authority_class
    and association_event.before_state is null
    and association_event.after_state = association.state
    and association_event.after_state = 'active_candidate'
    and association_event.outcome_class = 'created'
    and association_event.reason_class = 'atomic_registration'
    and association_event.semantic_event_key =
      'durable-intake-restaurant-association-created:' ||
        admission.registration_operation_id::text
    and receipt_event.subject_kind = 'durable_intake_receipt'
    and receipt_event.aggregate_kind = 'durable_intake_receipt'
    and receipt_event.aggregate_sequence = 1
    and receipt_event.event_type =
      'durable_intake.ingestion_receipt_committed.v1'
    and receipt_event.event_schema_version = event_record.event_schema_version
    and receipt_event.causation_event_id = event_record.id
    and receipt_event.parent_event_id = event_record.id
    and receipt_event.actor_id = event_record.actor_id
    and receipt_event.actor_authority_class =
      event_record.actor_authority_class
    and receipt_event.before_state is null
    and receipt_event.after_state = 'committed'
    and receipt_event.outcome_class = 'committed'
    and receipt_event.reason_class = 'atomic_registration'
    and receipt_event.semantic_event_key =
      'durable-intake-receipt-committed:' ||
        admission.registration_operation_id::text
    and job_event.subject_kind = 'durable_intake_processing_job'
    and job_event.aggregate_kind = 'durable_intake_processing_job'
    and job_event.aggregate_sequence = 1
    and job_event.event_type = 'durable_intake.processing_job_enqueued.v1'
    and job_event.event_schema_version = event_record.event_schema_version
    and job_event.causation_event_id = event_record.id
    and job_event.parent_event_id = event_record.id
    and job_event.actor_id = event_record.actor_id
    and job_event.actor_authority_class = event_record.actor_authority_class
    and job_event.before_state is null
    and job_event.after_state = 'queued'
    and job_event.outcome_class = 'enqueued'
    and job_event.reason_class = 'atomic_registration'
    and job_event.semantic_event_key =
      'durable-intake-job-enqueued:' ||
        admission.registration_operation_id::text
    and rights_event.applicable_versions = event_record.applicable_versions
    and association_event.applicable_versions =
      event_record.applicable_versions
    and receipt_event.applicable_versions = event_record.applicable_versions
    and job_event.applicable_versions = event_record.applicable_versions
    and rights_event.safe_evidence = event_record.safe_evidence
    and association_event.safe_evidence = event_record.safe_evidence
    and receipt_event.safe_evidence = event_record.safe_evidence
    and job_event.safe_evidence = event_record.safe_evidence
    and event_record.applicable_versions ->> 'receiptId' = receipt.id::text
    and event_record.applicable_versions ->> 'processingJobId' = job.id::text
    and event_record.applicable_versions ->> 'authSessionId' =
      admission.auth_session_id::text
    and event_record.applicable_versions ->> 'authSessionAal' =
      admission.auth_session_aal
    and event_record.applicable_versions ->> 'authSessionMethodSha256' =
      admission.auth_session_method_sha256
    and event_record.applicable_versions ->>
      'registrationEligibilityDecisionId' = decision_record.id::text
    and event_record.applicable_versions ->>
      'registrationEligibilityDecisionVersion' =
        decision_record.decision_version::text
    and event_record.applicable_versions ->>
      'registrationEligibilityDecisionSha256' =
        decision_record.canonical_decision_sha256
    and event_record.applicable_versions ->>
      'registrationEligibilityCapabilityBindingSha256' =
        decision_record.capability_binding_sha256
    and event_record.applicable_versions ->>
      'registrationRolloutControlVersion' =
        decision_record.rollout_control_version
    and event_record.applicable_versions ->>
      'registrationAuthorizationRuleVersion' =
        decision_record.authorization_rule_version
    and event_record.applicable_versions ->>
      'registrationQuotaPolicyVersion' =
        decision_record.quota_policy_version
    and event_record.applicable_versions ->> 'associationMode' =
      admission.association_mode
    and event_record.applicable_versions ->> 'associationTargetType' =
      admission.association_target_type
    and event_record.applicable_versions ->> 'associationTargetVersion' =
      admission.association_target_version
    and event_record.applicable_versions ->>
      'associationTruthSnapshotSha256' =
        admission.association_truth_snapshot_sha256
    and event_record.applicable_versions ->>
      'associationInstructionSha256' =
        association.canonical_instruction_sha256
    and event_record.applicable_versions ->> 'receiptSha256' =
      receipt.canonical_receipt_sha256
    and event_record.applicable_versions ->> 'processingInputSha256' =
      job.input_sha256
    and event_record.applicable_versions ->>
      'processingStageContractVersion' = job.stage_contract_version::text
    and event_record.applicable_versions ->> 'processingPriorityClass' =
      job.priority_class
    and event_record.safe_evidence @> pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'kind', 'accepted_auth_session_context',
        'sessionId', admission.auth_session_id,
        'aal', admission.auth_session_aal,
        'methodSha256', admission.auth_session_method_sha256,
        'issuedAt', admission.auth_session_issued_at,
        'expiresAt', admission.auth_session_expires_at
      )
    )
    and event_record.safe_evidence @> pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'kind', 'registration_eligibility_decision',
        'id', decision_record.id,
        'version', decision_record.decision_version,
        'sha256', decision_record.canonical_decision_sha256,
        'capabilityBindingSha256',
          decision_record.capability_binding_sha256
      )
    )
    and event_record.safe_evidence @> pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'kind', 'current_restaurant_membership_authority',
        'membershipId', admission.authority_membership_id,
        'membershipUpdatedAt', admission.authority_membership_updated_at,
        'restaurantUpdatedAt', admission.authority_restaurant_updated_at,
        'profileUpdatedAt', admission.authority_profile_updated_at,
        'sha256', admission.authority_snapshot_sha256
      ),
      pg_catalog.jsonb_build_object(
        'kind', 'restaurant_association_authority',
        'mode', admission.association_mode,
        'targetType', admission.association_target_type,
        'targetVersion', admission.association_target_version,
        'truthSnapshotSha256', admission.association_truth_snapshot_sha256,
        'authorizationSha256', association.association_authorization_sha256
      )
    )
    and intake.canonical_intake_sha256 ~ '^[0-9a-f]{64}$'
    and receipt.canonical_receipt_sha256 ~ '^[0-9a-f]{64}$'
    and job.input_sha256 ~ '^[0-9a-f]{64}$'
    and event_record.canonical_event_sha256 ~ '^[0-9a-f]{64}$'
    and rights_event.canonical_event_sha256 ~ '^[0-9a-f]{64}$'
    and association_event.canonical_event_sha256 ~ '^[0-9a-f]{64}$'
    and receipt_event.canonical_event_sha256 ~ '^[0-9a-f]{64}$'
    and job_event.canonical_event_sha256 ~ '^[0-9a-f]{64}$'
    and decision_record.canonical_decision_sha256 ~ '^[0-9a-f]{64}$'
    and decision_record.capability_binding_sha256 ~ '^[0-9a-f]{64}$'
    and transition_record.to_state = 'accepted'
    and not admission.external_action_allowed
    and not admission.provider_execution_allowed
    and not admission.deletion_allowed
    and not root.external_write_allowed
    and not rights_record.external_action_allowed
    and not association.external_action_allowed
    and not intake.external_action_allowed
    and not receipt.external_action_allowed
    and not job.external_action_allowed
    and not job.provider_execution_allowed
    and not event_record.external_action_allowed
    and not rights_event.external_action_allowed
    and not association_event.external_action_allowed
    and not receipt_event.external_action_allowed
    and not job_event.external_action_allowed
    and not session_record.external_action_allowed
    and not session_record.provider_execution_allowed
    and not session_record.deletion_allowed
    and not transition_record.external_action_allowed
    and not transition_record.provider_execution_allowed
    and not transition_record.deletion_allowed;

  if graph_count <> 1 then
    raise exception 't036_concurrency_atomic_graph_readback_failed';
  end if;
end;
$verify_atomic_graph$;
SQL

graph_fingerprint_sql="
  select pg_catalog.jsonb_build_object(
    'admissions', (select pg_catalog.count(*) from veroxa_private.durable_intake_registration_admissions_v1),
    'eligibility_decisions', (select pg_catalog.count(*) from veroxa_private.durable_intake_registration_eligibility_decisions_v1),
    'roots', (select pg_catalog.count(*) from veroxa_private.durable_intake_correlation_roots_v1),
    'rights', (select pg_catalog.count(*) from veroxa_private.durable_intake_rights_instructions_v1),
    'associations', (select pg_catalog.count(*) from veroxa_private.durable_intake_association_instructions_v1),
    'intakes', (select pg_catalog.count(*) from veroxa_private.durable_intakes_v1),
    'jobs', (select pg_catalog.count(*) from veroxa_private.durable_intake_processing_jobs_v1),
    'receipts', (select pg_catalog.count(*) from veroxa_private.durable_intake_receipts_v1),
    'events', (select pg_catalog.count(*) from veroxa_private.durable_intake_audit_events_v1),
    'digest_evidence', (select pg_catalog.count(*) from veroxa_private.durable_intake_digest_evidence_v1),
    'transitions', (select pg_catalog.count(*) from veroxa_private.durable_intake_upload_state_transitions_v1),
    'auth_session', (select pg_catalog.jsonb_build_object('id', session_record.id, 'user_id', session_record.user_id, 'not_after', pg_catalog.to_jsonb(session_record) -> 'not_after') from auth.sessions session_record where session_record.id = '${auth_session_id}'::uuid),
    'admission_auth', (select pg_catalog.jsonb_build_object('session_id', auth_session_id, 'aal', auth_session_aal, 'method_sha256', auth_session_method_sha256, 'issued_at', auth_session_issued_at, 'expires_at', auth_session_expires_at) from veroxa_private.durable_intake_registration_admissions_v1 where id = '${registration_admission_id}'::uuid),
    'intake_auth', (select pg_catalog.jsonb_build_object('session_id', registration_auth_session_id, 'aal', registration_auth_session_aal, 'method_sha256', registration_auth_session_method_sha256, 'issued_at', registration_auth_session_issued_at, 'expires_at', registration_auth_session_expires_at) from veroxa_private.durable_intakes_v1 where registration_admission_id = '${registration_admission_id}'::uuid),
    'decision_sha256', (select canonical_decision_sha256 from veroxa_private.durable_intake_registration_eligibility_decisions_v1 where id = '${eligibility_decision_id}'::uuid),
    'capability_sha256', (select capability_binding_sha256 from veroxa_private.durable_intake_registration_eligibility_decisions_v1 where id = '${eligibility_decision_id}'::uuid),
    'authority_snapshot_sha256', (select authority_snapshot_sha256 from veroxa_private.durable_intake_registration_admissions_v1 where id = '${registration_admission_id}'::uuid),
    'authority_membership_updated_at', (select authority_membership_updated_at from veroxa_private.durable_intake_registration_admissions_v1 where id = '${registration_admission_id}'::uuid),
    'authority_restaurant_updated_at', (select authority_restaurant_updated_at from veroxa_private.durable_intake_registration_admissions_v1 where id = '${registration_admission_id}'::uuid),
    'authority_profile_updated_at', (select authority_profile_updated_at from veroxa_private.durable_intake_registration_admissions_v1 where id = '${registration_admission_id}'::uuid),
    'admission_execution_contract', (select pg_catalog.jsonb_build_object('stage_contract_version', job_stage_contract_version, 'priority_class', job_priority_class, 'rights_restrictions', rights_restrictions, 'association_protected_context', association_protected_context) from veroxa_private.durable_intake_registration_admissions_v1 where id = '${registration_admission_id}'::uuid),
    'association_target_version', (select association_target_version from veroxa_private.durable_intake_registration_admissions_v1 where id = '${registration_admission_id}'::uuid),
    'association_truth_snapshot_sha256', (select association_truth_snapshot_sha256 from veroxa_private.durable_intake_registration_admissions_v1 where id = '${registration_admission_id}'::uuid),
    'association_instruction_sha256', (select canonical_instruction_sha256 from veroxa_private.durable_intake_association_instructions_v1 where upload_session_id = '${upload_session_id}'::uuid),
    'association_authorization_sha256', (select association_authorization_sha256 from veroxa_private.durable_intake_association_instructions_v1 where upload_session_id = '${upload_session_id}'::uuid),
    'association_truth', (select pg_catalog.jsonb_build_object('id', id, 'restaurant_id', restaurant_id, 'field_key', field_key, 'section', section, 'status', status, 'source', source, 'is_current', is_current, 'evidence_class', evidence_class, 'owner_confirmed_by', owner_confirmed_by, 'owner_confirmed_at', owner_confirmed_at, 'supersedes_id', supersedes_id, 'updated_at', updated_at) from public.veroxa_restaurant_truth_fields where id = '${association_truth_id}'::uuid),
    'association_truth_successors', (select pg_catalog.count(*) from public.veroxa_restaurant_truth_fields where id = '${association_truth_successor_id}'::uuid or supersedes_id = '${association_truth_id}'::uuid),
    'association_truth_trigger_probe', (select pg_catalog.jsonb_build_object('id', id, 'restaurant_id', restaurant_id, 'field_key', field_key, 'section', section, 'value', value_json, 'status', status, 'source', source, 'is_current', is_current, 'owner_confirmed_by', owner_confirmed_by, 'updated_at', updated_at) from public.veroxa_restaurant_truth_fields where id = '${association_truth_probe_id}'::uuid),
    'intake_sha256', (select canonical_intake_sha256 from veroxa_private.durable_intakes_v1 where registration_admission_id = '${registration_admission_id}'::uuid),
    'receipt_sha256', (select canonical_receipt_sha256 from veroxa_private.durable_intake_receipts_v1 where upload_session_id = '${upload_session_id}'::uuid),
    'rights_context', (select restrictions from veroxa_private.durable_intake_rights_instructions_v1 where upload_session_id = '${upload_session_id}'::uuid),
    'association_context', (select protected_context from veroxa_private.durable_intake_association_instructions_v1 where upload_session_id = '${upload_session_id}'::uuid),
    'job_contract', (select pg_catalog.jsonb_build_object('input_sha256', input_sha256, 'stage_contract_version', stage_contract_version, 'priority_class', priority_class, 'root_work_class', root_work_class, 'max_attempts', max_attempts) from veroxa_private.durable_intake_processing_jobs_v1 where intake_id = (select id from veroxa_private.durable_intakes_v1 where registration_admission_id = '${registration_admission_id}'::uuid)),
    'event_facts', (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', id, 'event_type', event_type, 'subject_kind', subject_kind, 'subject_id', subject_id, 'aggregate_kind', aggregate_kind, 'aggregate_id', aggregate_id, 'aggregate_sequence', aggregate_sequence, 'causation_event_id', causation_event_id, 'parent_event_id', parent_event_id, 'correlation_root_id', correlation_root_id, 'canonical_event_sha256', canonical_event_sha256) order by event_type) from veroxa_private.durable_intake_audit_events_v1),
    'session_state', (select state from veroxa_private.durable_intake_upload_sessions_v1 where id = '${upload_session_id}'::uuid),
    'session_version', (select state_version from veroxa_private.durable_intake_upload_sessions_v1 where id = '${upload_session_id}'::uuid)
  )::text
"
graph_fingerprint_before_conflict="$({
  psql \
    --dbname="${sandbox_database_url}" \
    --no-psqlrc \
    --set=ON_ERROR_STOP=1 \
    --tuples-only \
    --no-align \
    --command="${graph_fingerprint_sql}"
} 2>/dev/null)" || fail 'could not fingerprint the accepted graph'

# A lost acknowledgement must remain recoverable after benign mutable
# authority drift. Keep the actor an active Client in the same restaurant but
# advance the membership row version after the accepted commit. Replay must
# use current authority for access while retaining the historical admission
# snapshot as immutable audit evidence.
authority_drift_readback="$({
  PGAPPNAME='veroxa-t036-authority-benign-drift' \
    psql \
      --dbname="${sandbox_database_url}" \
      --no-psqlrc \
      --set=ON_ERROR_STOP=1 \
      --tuples-only \
      --no-align \
      --set=actor_id="${actor_id}" \
      --set=tenant_id="${tenant_id}" \
      --set=registration_admission_id="${registration_admission_id}" <<'SQL'
with changed as (
  update public.veroxa_restaurant_members membership
  set updated_at = membership.updated_at + interval '1 microsecond'
  where membership.user_id = :'actor_id'::uuid
    and membership.restaurant_id = :'tenant_id'::uuid
    and membership.status = 'active'::public.veroxa_account_status_v1
    and membership.role = 'client'::public.veroxa_role_v1
  returning membership.updated_at
)
select pg_catalog.count(*) = 1
  and pg_catalog.bool_and(
    changed.updated_at is distinct from admission.authority_membership_updated_at
  )
from changed
cross join veroxa_private.durable_intake_registration_admissions_v1 admission
where admission.id = :'registration_admission_id'::uuid;
SQL
} 2>/dev/null)" || fail 'could not advance the benign authority row version'
[[ "${authority_drift_readback}" == 't' ]] ||
  fail 'benign authority drift did not preserve one active Client membership'

PGAPPNAME='veroxa-t036-authority-drift-replay' \
  psql \
    --dbname="${sandbox_database_url}" \
    --no-psqlrc \
    --quiet \
    --tuples-only \
    --no-align \
    --set=ON_ERROR_STOP=1 \
    --set=actor_id="${actor_id}" \
    --set=auth_session_id="${auth_session_id}" \
    --set=auth_session_aal="${auth_session_aal}" \
    --set=auth_session_amr="${auth_session_amr}" \
    --set=auth_session_iat_epoch="${auth_session_iat_epoch}" \
    --set=auth_session_exp_epoch="${auth_session_exp_epoch}" \
    --set=registration_admission_id="${registration_admission_id}" \
    --set=registration_request_sha256="${registration_request_sha256}" \
    >"${authority_drift_result}" 2>"${authority_drift_error}" <<'SQL'
\o /dev/null
set statement_timeout = '10s';
set lock_timeout = '5s';
set role authenticated;
select pg_catalog.set_config(
  'request.jwt.claims',
  pg_catalog.jsonb_build_object(
    'sub', :'actor_id',
    'role', 'authenticated',
    'session_id', :'auth_session_id',
    'aal', :'auth_session_aal',
    'amr', :'auth_session_amr'::jsonb,
    'iat', :'auth_session_iat_epoch'::bigint,
    'exp', :'auth_session_exp_epoch'::bigint
  )::text,
  false
);
select pg_catalog.set_config('request.jwt.claim.sub', :'actor_id', false);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', false);
\o
select public.veroxa_register_durable_intake_v1(
  :'registration_admission_id'::uuid,
  :'registration_request_sha256'
)::text;
SQL

[[ ! -s "${authority_drift_error}" ]] || {
  sed -n '1,80p' "${authority_drift_error}" >&2
  fail 'benign authority drift prevented lost-ack replay'
}
python3 - "${first_result}" "${authority_drift_result}" <<'PY'
import json
import sys
from pathlib import Path

first_lines = [
    line for line in Path(sys.argv[1]).read_text().splitlines() if line.strip()
]
replay_lines = [
    line for line in Path(sys.argv[2]).read_text().splitlines() if line.strip()
]
if len(first_lines) != 1 or len(replay_lines) != 1:
    raise SystemExit("authority-drift replay did not return exactly one result")
first = json.loads(first_lines[0])
if not isinstance(first, dict) or not isinstance(first.get("result_text"), str):
    raise SystemExit("first-use envelope did not retain exact JSONB text")
if replay_lines[0].encode("utf-8") != first["result_text"].encode("utf-8"):
    raise SystemExit("authority-drift lost-ack replay was not byte-identical")
PY

graph_fingerprint_after_authority_drift="$({
  psql \
    --dbname="${sandbox_database_url}" \
    --no-psqlrc \
    --set=ON_ERROR_STOP=1 \
    --tuples-only \
    --no-align \
    --command="${graph_fingerprint_sql}"
} 2>/dev/null)" || fail 'could not refingerprint the authority-drift replay graph'
[[ "${graph_fingerprint_after_authority_drift}" == \
  "${graph_fingerprint_before_conflict}" ]] ||
  fail 'authority-drift lost-ack replay mutated or duplicated the graph'

# A newly issued JWT for the same live Auth session may retrieve the immutable
# receipt even when AAL, AMR, issued-at, and expiry differ from the admitted
# first-use projection. It must return byte-identical JSONB and create no row.
PGAPPNAME='veroxa-t036-concurrency-refreshed-replay' \
  psql \
    --dbname="${sandbox_database_url}" \
    --no-psqlrc \
    --quiet \
    --tuples-only \
    --no-align \
    --set=ON_ERROR_STOP=1 \
    --set=actor_id="${actor_id}" \
    --set=auth_session_id="${auth_session_id}" \
    --set=auth_session_aal="${refreshed_auth_session_aal}" \
    --set=auth_session_amr="${refreshed_auth_session_amr}" \
    --set=auth_session_iat_epoch="${refreshed_auth_session_iat_epoch}" \
    --set=auth_session_exp_epoch="${refreshed_auth_session_exp_epoch}" \
    --set=registration_admission_id="${registration_admission_id}" \
    --set=registration_request_sha256="${registration_request_sha256}" \
    >"${refreshed_result}" 2>"${refreshed_error}" <<'SQL'
\o /dev/null
set statement_timeout = '10s';
set lock_timeout = '5s';
set role authenticated;
select pg_catalog.set_config(
  'request.jwt.claims',
  pg_catalog.jsonb_build_object(
    'sub', :'actor_id',
    'role', 'authenticated',
    'session_id', :'auth_session_id',
    'aal', :'auth_session_aal',
    'amr', :'auth_session_amr'::jsonb,
    'iat', :'auth_session_iat_epoch'::bigint,
    'exp', :'auth_session_exp_epoch'::bigint
  )::text,
  false
);
select pg_catalog.set_config('request.jwt.claim.sub', :'actor_id', false);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', false);
\o
select public.veroxa_register_durable_intake_v1(
  :'registration_admission_id'::uuid,
  :'registration_request_sha256'
)::text;
SQL

[[ ! -s "${refreshed_error}" ]] || {
  sed -n '1,80p' "${refreshed_error}" >&2
  fail 'same-session refreshed JWT replay failed'
}
python3 - "${first_result}" "${refreshed_result}" <<'PY'
import json
import sys
from pathlib import Path

first_lines = [
    line for line in Path(sys.argv[1]).read_text().splitlines() if line.strip()
]
refreshed_lines = [
    line for line in Path(sys.argv[2]).read_text().splitlines() if line.strip()
]
if len(first_lines) != 1 or len(refreshed_lines) != 1:
    raise SystemExit("refreshed replay did not return exactly one result")
first = json.loads(first_lines[0])
if not isinstance(first, dict) or not isinstance(first.get("result_text"), str):
    raise SystemExit("first-use envelope did not retain exact JSONB text")
if refreshed_lines[0].encode("utf-8") != first["result_text"].encode("utf-8"):
    raise SystemExit("refreshed same-session replay was not byte-identical")
PY

graph_fingerprint_after_refreshed_replay="$({
  psql \
    --dbname="${sandbox_database_url}" \
    --no-psqlrc \
    --set=ON_ERROR_STOP=1 \
    --tuples-only \
    --no-align \
    --command="${graph_fingerprint_sql}"
} 2>/dev/null)" || fail 'could not refingerprint the refreshed replay graph'
[[ "${graph_fingerprint_after_refreshed_replay}" == \
  "${graph_fingerprint_before_conflict}" ]] ||
  fail 'refreshed same-session replay mutated or duplicated the graph'

# A changed payload under the same immutable admission is a sanitized
# deterministic conflict, never a second graph or a mutable replay.
PGAPPNAME='veroxa-t036-concurrency-conflict' \
  psql \
    --dbname="${sandbox_database_url}" \
    --no-psqlrc \
    --quiet \
    --tuples-only \
    --no-align \
    --set=actor_id="${actor_id}" \
    --set=auth_session_id="${auth_session_id}" \
    --set=auth_session_aal="${auth_session_aal}" \
    --set=auth_session_amr="${auth_session_amr}" \
    --set=auth_session_iat_epoch="${auth_session_iat_epoch}" \
    --set=auth_session_exp_epoch="${auth_session_exp_epoch}" \
    --set=registration_admission_id="${registration_admission_id}" \
    --set=changed_request_sha256="${changed_request_sha256}" \
    >"${conflict_result}" 2>"${conflict_error}" <<'SQL'
\set VERBOSITY terse
\o /dev/null
set statement_timeout = '10s';
set lock_timeout = '5s';
set role authenticated;
select pg_catalog.set_config(
  'request.jwt.claims',
  pg_catalog.jsonb_build_object(
    'sub', :'actor_id',
    'role', 'authenticated',
    'session_id', :'auth_session_id',
    'aal', :'auth_session_aal',
    'amr', :'auth_session_amr'::jsonb,
    'iat', :'auth_session_iat_epoch'::bigint,
    'exp', :'auth_session_exp_epoch'::bigint
  )::text,
  false
);
select pg_catalog.set_config('request.jwt.claim.sub', :'actor_id', false);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', false);
\o
select public.veroxa_register_durable_intake_v1(
  :'registration_admission_id'::uuid,
  :'changed_request_sha256'
);
\if :ERROR
\echo conflict_sqlstate=:SQLSTATE
\else
\echo conflict_missing
\endif
SQL

grep -Fxq 'conflict_sqlstate=22023' "${conflict_result}" || {
  sed -n '1,80p' "${conflict_result}" >&2
  fail 'changed replay did not return SQLSTATE 22023'
}
grep -Eq '^ERROR: +durable_intake_registration_conflict$' \
  "${conflict_error}" || {
  sed -n '1,80p' "${conflict_error}" >&2
  fail 'changed replay did not return the sanitized conflict message'
}

graph_fingerprint_after_conflict="$({
  psql \
    --dbname="${sandbox_database_url}" \
    --no-psqlrc \
    --set=ON_ERROR_STOP=1 \
    --tuples-only \
    --no-align \
    --command="${graph_fingerprint_sql}"
} 2>/dev/null)" || fail 'could not refingerprint the graph after conflict'
[[ "${graph_fingerprint_after_conflict}" == \
  "${graph_fingerprint_before_conflict}" ]] ||
  fail 'changed replay mutated or duplicated the accepted graph'

# Restore and re-audit the exact inherited pilot trigger before the final
# sandbox readback. A failed run still drops this disposable database, while a
# successful run proves no trigger suspension leaked beyond the bounded test.
psql \
  --dbname="${sandbox_database_url}" \
  --no-psqlrc \
  --set=ON_ERROR_STOP=1 <<'SQL'
begin;
alter table public.veroxa_restaurant_truth_fields
  enable trigger veroxa_restaurant_truth_fields_momo_scope;

do $t036_restore_legacy_truth_scope$
begin
  if not exists (
       select 1
       from pg_catalog.pg_trigger trigger_record
       join pg_catalog.pg_proc trigger_function
         on trigger_function.oid = trigger_record.tgfoid
       join pg_catalog.pg_namespace function_namespace
         on function_namespace.oid = trigger_function.pronamespace
       join pg_catalog.pg_attribute restaurant_id_attribute
         on restaurant_id_attribute.attrelid = trigger_record.tgrelid
        and restaurant_id_attribute.attname = 'restaurant_id'
        and not restaurant_id_attribute.attisdropped
       where trigger_record.tgrelid =
         'public.veroxa_restaurant_truth_fields'::pg_catalog.regclass
         and trigger_record.tgname =
           'veroxa_restaurant_truth_fields_momo_scope'
         and not trigger_record.tgisinternal
         and trigger_record.tgenabled = 'O'
         and trigger_record.tgtype = 23
         and trigger_record.tgattr::text =
           restaurant_id_attribute.attnum::text
         and function_namespace.nspname = 'veroxa_private'
         and trigger_function.proname = 'enforce_momo_operational_row'
         and trigger_function.prorettype =
           'pg_catalog.trigger'::pg_catalog.regtype
         and trigger_function.prosecdef
     ) or exists (
       select 1
       from pg_catalog.pg_trigger other_trigger
       where other_trigger.tgrelid =
         'public.veroxa_restaurant_truth_fields'::pg_catalog.regclass
         and not other_trigger.tgisinternal
         and other_trigger.tgenabled <> 'O'
     ) then
    raise exception 't036_concurrency_legacy_scope_restore_failed';
  end if;
end
$t036_restore_legacy_truth_scope$;
commit;
SQL

source_fingerprint_after="$({
  psql \
    --dbname="${source_database_url}" \
    --no-psqlrc \
    --set=ON_ERROR_STOP=1 \
    --tuples-only \
    --no-align \
    --command="${source_fingerprint_sql}"
} 2>/dev/null)" || fail 'could not reread the local source fingerprint'
[[ "${source_fingerprint_after}" == "${source_fingerprint}" ]] ||
  fail 'the source database changed during the sandbox proof'

source_pg_cron_identity_after="$({
  psql \
    --dbname="${source_database_url}" \
    --no-psqlrc \
    --set=ON_ERROR_STOP=1 \
    --tuples-only \
    --no-align \
    --field-separator='|' \
    --command="${source_pg_cron_identity_sql}"
} 2>/dev/null)" || fail 'could not reread the local source pg_cron identity'
[[ "${source_pg_cron_identity_after}" == "${source_pg_cron_identity}" ]] ||
  fail 'the source pg_cron installation changed during the sandbox proof'

echo 'T036 two-session atomic registration concurrency proof passed.'
