-- T036 durable-intake atomic registration RPC: rollback-only pgTAP proof.
--
-- Repository destination assumption:
--   supabase/tests/durable_intake_atomic_registration_v1.sql
--
-- This test runs only after every migration has been applied to a clean local
-- Supabase database. It creates deterministic synthetic restaurant tenants and
-- actors, grants the dormant T036 function owner only the privileges/policies
-- needed by this transaction, and rolls every fixture and temporary grant back.
-- It never reads or changes Momo/customer data and performs no Storage,
-- provider, decode, digest-download, Ready, external-action, or production work.
--
-- Alignment assumptions shared with the T036 migration draft:
--   * public.veroxa_register_durable_intake_v1(uuid,text) returns jsonb;
--   * authorization uses the canonical verified-JWT GUC projection plus
--     current operational Client membership;
--   * the function owner is veroxa_durable_intake_rpc_owner_v1, NOLOGIN and
--     NOBYPASSRLS;
--   * admission expected_upload_intent_* fields snapshot the immutable intent
--     namespace separately from registration_request/contract/schema/policy;
--   * success returns only semantic_result, receipt_handle, intake_handle,
--     correlation_handle, and digest_verification_state; first commit and an
--     exact replay return byte-identical JSONB without a replay discriminator;
--   * receipt digest state is fixed to pending_async_verification;
--   * durable_intake_digest_evidence_v1 is a separate empty append-only table;
--   * admission fixture columns below must remain byte-for-byte aligned with
--     the final forward migration before this draft is promoted.

begin;

-- Canonical JSONB hashes render timestamptz values under the session timezone.
-- Match the RPC's fixed UTC setting so hosted runner timezones cannot change
-- an otherwise identical semantic reconstruction.
set local timezone = 'UTC';

create extension if not exists pgtap with schema extensions;

select plan(78);

-- T036 is restaurant-general, while the inherited pre-intervention pilot
-- trigger admits only Momo or one globally singleton internal-acceptance
-- tenant. Synthetic multi-tenant truth fixtures therefore suspend exactly
-- that legacy scope trigger inside this rollback-only transaction. Bind the
-- exception fail-closed to its complete catalog identity and leave every
-- actor, audit, revision, and advisory-lock trigger enabled.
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
    raise exception 't036_legacy_truth_scope_precondition_failed';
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
    raise exception 't036_legacy_truth_scope_suspension_failed';
  end if;
end
$t036_suspend_legacy_truth_scope$;

-- ---------------------------------------------------------------------------
-- Static security and digest-boundary contract, checked before test-only grants
-- ---------------------------------------------------------------------------

select ok(
  pg_catalog.to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,text)'
  ) is not null,
  'the exact two-argument atomic registration RPC exists'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_proc procedure
    join pg_catalog.pg_namespace namespace
      on namespace.oid = procedure.pronamespace
    join pg_catalog.pg_roles owner_role
      on owner_role.oid = procedure.proowner
    where namespace.nspname = 'public'
      and procedure.proname = 'veroxa_register_durable_intake_v1'
      and pg_catalog.pg_get_function_identity_arguments(procedure.oid) =
        'p_registration_admission_id uuid, p_registration_request_sha256 text'
      and procedure.prosecdef
      and owner_role.rolname = 'veroxa_durable_intake_rpc_owner_v1'
      and pg_catalog.cardinality(procedure.proconfig) = 4
      and pg_catalog.lower(
        pg_catalog.array_to_string(procedure.proconfig, ',')
      ) like '%search_path=pg_catalog%'
      and pg_catalog.lower(
        pg_catalog.array_to_string(procedure.proconfig, ',')
      ) like '%timezone=utc%'
      and pg_catalog.lower(
        pg_catalog.array_to_string(procedure.proconfig, ',')
      ) like '%lock_timeout=5s%'
      and pg_catalog.lower(
        pg_catalog.array_to_string(procedure.proconfig, ',')
      ) like '%statement_timeout=30s%'
  ),
  'the RPC has the exact owner, fixed path, UTC, and bounded timeouts'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_roles role_record
    where role_record.rolname = 'veroxa_durable_intake_rpc_owner_v1'
      and not role_record.rolcanlogin
      and not role_record.rolbypassrls
      and not role_record.rolsuper
      and not role_record.rolcreaterole
      and not role_record.rolcreatedb
      and not role_record.rolinherit
      and not role_record.rolreplication
      and case
        when pg_catalog.current_setting('server_version_num')::integer >= 160000
        then (
          select pg_catalog.count(*) = 1
            and coalesce(
              pg_catalog.bool_and(
                role_membership.roleid = role_record.oid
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
          where role_membership.member = role_record.oid
             or role_membership.roleid = role_record.oid
        )
        else not exists (
          select 1
          from pg_catalog.pg_auth_members role_membership
          where role_membership.member = role_record.oid
             or role_membership.roleid = role_record.oid
        )
      end
  ),
  'the owner is inert and has only the unavoidable PG16+ creator-admin record'
);

select ok(
  (
    with expected(signature, must_be_security_definer) as (
      values
        ('veroxa_private.durable_intake_sha256_jsonb_v1(jsonb)', false),
        ('veroxa_private.durable_intake_authority_sha256_v1(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,public.veroxa_role_v1)', false),
        ('veroxa_private.canonicalize_registration_eligibility_v1()', true),
        ('veroxa_private.canonicalize_registration_admission_v1()', true),
        ('veroxa_private.canonicalize_digest_evidence_v1()', true),
        ('veroxa_private.reject_durable_intake_history_mutation_v1()', true),
        ('veroxa_private.reject_durable_intake_state_history_mutation_v1()', true),
        ('veroxa_private.guard_durable_storage_observation_v1()', true),
        ('veroxa_private.guard_durable_upload_session_cas_v1()', true),
        ('veroxa_private.current_user_has_active_durable_intake_membership_v1(uuid,uuid,public.veroxa_role_v1)', true),
        ('veroxa_private.current_user_has_durable_intake_membership_v1(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text,public.veroxa_role_v1)', true),
        ('public.veroxa_register_durable_intake_v1(uuid,text)', true)
    ), inspected as (
      select
        expected.signature,
        expected.must_be_security_definer,
        procedure.oid,
        procedure.prosecdef,
        procedure.proowner,
        procedure.proacl,
        procedure.provolatile,
        procedure.proconfig,
        owner_role.rolname as owner_name
      from expected
      left join pg_catalog.pg_proc procedure
        on procedure.oid = pg_catalog.to_regprocedure(expected.signature)
      left join pg_catalog.pg_roles owner_role
        on owner_role.oid = procedure.proowner
    )
    select
      (select pg_catalog.count(*) from inspected) = 12
      and (select pg_catalog.count(*) from inspected where oid is not null) = 12
      and not exists (
        select 1
        from inspected
        where owner_name <> 'veroxa_durable_intake_rpc_owner_v1'
           or prosecdef is distinct from must_be_security_definer
      )
      and exists (
        select 1
        from inspected
        where signature =
          'veroxa_private.current_user_has_durable_intake_membership_v1(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text,public.veroxa_role_v1)'
          and provolatile = 'v'
          and pg_catalog.cardinality(proconfig) = 4
          and pg_catalog.lower(pg_catalog.array_to_string(proconfig, ','))
            like '%search_path=pg_catalog%'
          and pg_catalog.lower(pg_catalog.array_to_string(proconfig, ','))
            like '%timezone=utc%'
          and pg_catalog.lower(pg_catalog.array_to_string(proconfig, ','))
            like '%lock_timeout=5s%'
          and pg_catalog.lower(pg_catalog.array_to_string(proconfig, ','))
            like '%statement_timeout=5s%'
      )
      and (
        select pg_catalog.regexp_count(
          pg_catalog.lower(pg_catalog.pg_get_functiondef(oid)),
          'for share'
        ) = 3
        from inspected
        where signature =
          'veroxa_private.current_user_has_durable_intake_membership_v1(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text,public.veroxa_role_v1)'
      )
      and exists (
        select 1
        from inspected
        where signature =
          'veroxa_private.current_user_has_active_durable_intake_membership_v1(uuid,uuid,public.veroxa_role_v1)'
          and provolatile = 'v'
          and pg_catalog.cardinality(proconfig) = 4
          and pg_catalog.lower(pg_catalog.array_to_string(proconfig, ','))
            like '%search_path=pg_catalog%'
          and pg_catalog.lower(pg_catalog.array_to_string(proconfig, ','))
            like '%timezone=utc%'
          and pg_catalog.lower(pg_catalog.array_to_string(proconfig, ','))
            like '%lock_timeout=5s%'
          and pg_catalog.lower(pg_catalog.array_to_string(proconfig, ','))
            like '%statement_timeout=5s%'
      )
      and (
        select pg_catalog.regexp_count(
          pg_catalog.lower(pg_catalog.pg_get_functiondef(oid)),
          'for share'
        ) = 3
        from inspected
        where signature =
          'veroxa_private.current_user_has_active_durable_intake_membership_v1(uuid,uuid,public.veroxa_role_v1)'
      )
      and (
        select pg_catalog.regexp_count(
          pg_catalog.lower(pg_catalog.pg_get_functiondef(oid)),
          'current_user_has_durable_intake_membership_v1'
        ) = 1
          and pg_catalog.regexp_count(
            pg_catalog.lower(pg_catalog.pg_get_functiondef(oid)),
            'current_user_has_active_durable_intake_membership_v1'
          ) = 1
          and pg_catalog.regexp_count(
            pg_catalog.lower(pg_catalog.pg_get_functiondef(oid)),
            'v_commit_check_at := pg_catalog.clock_timestamp'
          ) = 3
        from inspected
        where signature = 'public.veroxa_register_durable_intake_v1(uuid,text)'
      )
      and not exists (
        select 1
        from inspected
        cross join lateral pg_catalog.aclexplode(
          coalesce(
            inspected.proacl,
            pg_catalog.acldefault('f', inspected.proowner)
          )
        ) acl_entry
        where acl_entry.privilege_type = 'EXECUTE'
          and acl_entry.grantee <> inspected.proowner
      )
  ),
  'all twelve owned functions have one dedicated owner and exact EXECUTE revocation'
);

select ok(
  not exists (
    select 1
    from pg_catalog.pg_proc procedure
    cross join lateral pg_catalog.aclexplode(
      coalesce(
        procedure.proacl,
        pg_catalog.acldefault('f', procedure.proowner)
      )
    ) acl_entry
    where procedure.oid =
      'public.veroxa_register_durable_intake_v1(uuid,text)'::pg_catalog.regprocedure
      and acl_entry.grantee = 0
      and acl_entry.privilege_type = 'EXECUTE'
  )
  and not pg_catalog.has_function_privilege(
    'anon',
    'public.veroxa_register_durable_intake_v1(uuid,text)',
    'EXECUTE'
  )
  and not pg_catalog.has_function_privilege(
    'authenticated',
    'public.veroxa_register_durable_intake_v1(uuid,text)',
    'EXECUTE'
  )
  and not pg_catalog.has_function_privilege(
    'service_role',
    'public.veroxa_register_durable_intake_v1(uuid,text)',
    'EXECUTE'
  ),
  'PUBLIC and every standard Supabase request role have no RPC execution grant'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_class relation
    join pg_catalog.pg_namespace namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'veroxa_private'
      and relation.relname = 'durable_intake_registration_admissions_v1'
      and relation.relrowsecurity
      and relation.relforcerowsecurity
  ),
  'registration admissions are private with enabled and forced RLS'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_class relation
    join pg_catalog.pg_namespace namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'veroxa_private'
      and relation.relname = 'durable_intake_digest_evidence_v1'
      and relation.relrowsecurity
      and relation.relforcerowsecurity
  ),
  'post-ack digest evidence is a separate private forced-RLS relation'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_trigger trigger_record
    where trigger_record.tgrelid =
      'veroxa_private.durable_intake_upload_state_transitions_v1'::pg_catalog.regclass
      and trigger_record.tgname =
        'durable_upload_state_transitions_immutable_v1'
      and not trigger_record.tgisinternal
      and trigger_record.tgenabled = 'O'
  ),
  'the inherited immutable transition-history trigger remains enabled'
);

select ok(
  (
    with expected(constraint_name) as (
      values
        ('durable_intake_object_binding_upload_intent_id_tenant_id_r_fkey'),
        ('durable_intake_storage_observ_object_binding_id_tenant_id__fkey'),
        ('durable_intake_correlation_ro_upload_intent_id_tenant_id_r_fkey'),
        ('durable_intake_correlation_ro_object_binding_id_tenant_id__fkey'),
        ('durable_intake_correlation_ro_storage_observation_id_tenan_fkey'),
        ('durable_intake_rights_instruc_supersedes_instruction_id_te_fkey'),
        ('durable_intake_rights_instruc_object_binding_id_tenant_id__fkey'),
        ('durable_intake_rights_instruc_storage_observation_id_tenan_fkey'),
        ('durable_intake_rights_instruc_correlation_root_id_tenant_i_fkey'),
        ('durable_intake_association_in_supersedes_instruction_id_te_fkey'),
        ('durable_intake_association_in_object_binding_id_tenant_id__fkey'),
        ('durable_intake_association_in_storage_observation_id_tenan_fkey'),
        ('durable_intake_association_in_rights_instruction_id_tenant_fkey'),
        ('durable_intake_association_in_correlation_root_id_tenant_i_fkey'),
        ('durable_intakes_v1_upload_intent_id_tenant_id_restaurant_i_fkey'),
        ('durable_intakes_v1_object_binding_id_tenant_id_restaurant__fkey'),
        ('durable_intakes_v1_storage_observation_id_tenant_id_restau_fkey'),
        ('durable_intakes_v1_rights_instruction_id_tenant_id_restaur_fkey'),
        ('durable_intakes_v1_association_instruction_id_tenant_id_re_fkey'),
        ('durable_intakes_v1_correlation_root_id_tenant_id_restauran_fkey'),
        ('durable_intake_processing_job_intake_id_tenant_id_restaura_fkey'),
        ('durable_intake_processing_job_object_binding_id_tenant_id__fkey'),
        ('durable_intake_processing_job_rights_instruction_id_tenant_fkey'),
        ('durable_intake_processing_job_association_instruction_id_t_fkey'),
        ('durable_intake_processing_job_correlation_root_id_tenant_i_fkey'),
        ('durable_intake_receipts_v1_intake_id_tenant_id_restaurant__fkey'),
        ('durable_intake_receipts_v1_upload_intent_id_tenant_id_rest_fkey'),
        ('durable_intake_receipts_v1_object_binding_id_tenant_id_res_fkey'),
        ('durable_intake_receipts_v1_storage_observation_id_tenant_i_fkey'),
        ('durable_intake_receipts_v1_rights_instruction_id_tenant_id_fkey'),
        ('durable_intake_receipts_v1_association_instruction_id_tena_fkey'),
        ('durable_intake_receipts_v1_processing_job_id_tenant_id_res_fkey'),
        ('durable_intake_receipts_v1_correlation_root_id_tenant_id_r_fkey'),
        ('durable_intake_audit_events_v_correlation_root_id_tenant_i_fkey'),
        ('durable_intake_audit_events_v_causation_event_id_tenant_id_fkey'),
        ('durable_intake_audit_events_v_parent_event_id_tenant_id_re_fkey'),
        ('durable_intake_upload_session_upload_intent_id_tenant_id_r_fkey'),
        ('durable_intake_upload_session_object_binding_id_tenant_id__fkey'),
        ('durable_intake_upload_session_storage_observation_id_tenan_fkey'),
        ('durable_intake_upload_session_accepted_intake_id_tenant_id_fkey'),
        ('durable_intake_upload_session_accepted_receipt_id_tenant_i_fkey'),
        ('durable_intake_upload_session_accepted_correlation_root_id_fkey'),
        ('durable_intake_upload_state_t_upload_session_id_tenant_id__fkey'),
        ('durable_intake_upload_state_t_prior_transition_id_upload_s_fkey'),
        ('durable_intake_upload_state_t_correlation_root_id_tenant_i_fkey'),
        ('durable_intake_upload_state_t_storage_observation_id_tenan_fkey'),
        ('durable_intake_upload_state_t_transfer_claim_id_tenant_id__fkey'),
        ('durable_intake_upload_state_t_recovery_binding_id_tenant_i_fkey'),
        ('durable_intake_upload_state_t_accepted_receipt_id_tenant_i_fkey'),
        ('durable_intake_upload_state_t_empty_terminal_receipt_id_te_fkey'),
        ('durable_upload_state_last_transition_fk'),
        ('durable_upload_state_transfer_claim_fk'),
        ('durable_upload_state_recovery_binding_fk'),
        ('durable_upload_state_empty_receipt_fk'),
        ('durable_object_binding_upload_state_fk'),
        ('durable_correlation_upload_state_fk'),
        ('durable_intake_upload_state_fk'),
        ('durable_receipt_upload_state_fk'),
        ('durable_upload_state_intent_object_graph_fk'),
        ('durable_receipt_exact_intake_graph_fk'),
        ('durable_receipt_exact_job_graph_fk'),
        ('durable_upload_state_accepted_graph_fk'),
        ('durable_upload_session_intent_deadline_fk'),
        ('durable_correlation_object_graph_fk'),
        ('durable_correlation_observation_graph_fk'),
        ('durable_rights_object_session_fk'),
        ('durable_rights_actor_session_fk'),
        ('durable_rights_observation_graph_fk'),
        ('durable_rights_root_graph_fk'),
        ('durable_rights_predecessor_graph_fk'),
        ('durable_association_object_session_fk'),
        ('durable_association_actor_session_fk'),
        ('durable_association_rights_graph_fk'),
        ('durable_association_predecessor_graph_fk'),
        ('durable_audit_causation_same_root_fk'),
        ('durable_audit_parent_same_root_fk'),
        ('durable_intake_registration_a_upload_intent_id_actor_id_te_fkey'),
        ('durable_intake_registration_a_upload_session_id_actor_id_u_fkey'),
        ('durable_intake_registration_a_object_binding_id_upload_int_fkey'),
        ('durable_intake_registration_a_storage_observation_id_objec_fkey'),
        ('durable_intake_registration_a_expected_last_transition_id__fkey'),
        ('durable_intake_registration_a_recovery_binding_id_upload_s_fkey'),
        ('durable_intake_registration_e_registration_admission_id_re_fkey'),
        ('durable_intake_registration_e_supersedes_decision_id_decis_fkey'),
        ('durable_registration_admission_decision_fk'),
        ('durable_intake_admission_graph_fk'),
        ('durable_intake_exact_admission_graph_fk'),
        ('durable_intake_actor_session_fk'),
        ('durable_intake_eligibility_snapshot_fk'),
        ('durable_intake_root_graph_fk'),
        ('durable_intake_rights_graph_fk'),
        ('durable_intake_association_graph_fk'),
        ('durable_receipt_actor_intake_fk'),
        ('durable_upload_transition_receipt_graph_fk'),
        ('durable_upload_session_transition_graph_fk'),
        ('durable_job_initial_receipt_graph_fk'),
        ('durable_receipt_initial_job_graph_fk')
    ), rpc as (
      select pg_catalog.lower(
        pg_catalog.pg_get_functiondef(
          'public.veroxa_register_durable_intake_v1(uuid,text)'::
            pg_catalog.regprocedure
        )
      ) as definition
    )
    select
      (select pg_catalog.count(*) from expected) = 97
      and not exists (
        select 1
        from expected
        left join pg_catalog.pg_constraint constraint_record
          on constraint_record.conname = expected.constraint_name
        left join pg_catalog.pg_class relation
          on relation.oid = constraint_record.conrelid
        left join pg_catalog.pg_namespace namespace
          on namespace.oid = relation.relnamespace
        where constraint_record.oid is null
           or namespace.nspname <> 'veroxa_private'
           or not constraint_record.condeferrable
      )
      and not exists (
        select 1
        from expected
        cross join rpc
        where pg_catalog.regexp_count(
          rpc.definition,
          expected.constraint_name
        ) <> 1
      )
      and not exists (
        select 1 from rpc
        where rpc.definition ~ 'set[[:space:]]+constraints[[:space:]]+all'
      )
  ),
  'the frozen 97-name T034-T036 constraint boundary is deferred and locally validated without SET ALL'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_trigger trigger_record
    join pg_catalog.pg_proc trigger_function
      on trigger_function.oid = trigger_record.tgfoid
    join pg_catalog.pg_namespace function_namespace
      on function_namespace.oid = trigger_function.pronamespace
    cross join lateral (
      select pg_catalog.regexp_replace(
        pg_catalog.lower(
          pg_catalog.pg_get_functiondef(trigger_function.oid)
        ),
        '[[:space:]]+', ' ', 'g'
      ) as definition
    ) function_source
    where trigger_record.tgrelid =
      'public.veroxa_restaurant_truth_fields'::pg_catalog.regclass
      and trigger_record.tgname = 'aa_veroxa_truth_restaurant_lock_v4'
      and not trigger_record.tgisinternal
      and trigger_record.tgenabled = 'O'
      and (trigger_record.tgtype & 1) = 1
      and (trigger_record.tgtype & 2) = 2
      and (trigger_record.tgtype & 4) = 4
      and (trigger_record.tgtype & 8) = 8
      and (trigger_record.tgtype & 16) = 16
      and function_namespace.nspname = 'veroxa_private'
      and trigger_function.proname = 'lock_truth_restaurant_v4'
      and trigger_function.prosecdef
      and 'search_path=""' = any (
        coalesce(trigger_function.proconfig, '{}'::text[])
      )
      and function_source.definition like
        '%pg_catalog.pg_advisory_xact_lock%'
      and function_source.definition like
        '%pg_catalog.hashtextextended%'
      and function_source.definition like '%veroxa-truth-v4:%'
      and function_source.definition like '%old.restaurant_id%'
      and function_source.definition like '%new.restaurant_id%'
      and function_source.definition like
        '%first_id := case when tg_op = ''delete'' then old.restaurant_id else new.restaurant_id end;%'
      and function_source.definition like
        '%second_id := case when tg_op = ''update'' then old.restaurant_id else first_id end;%'
      and function_source.definition like
        '%if first_id is null or second_id is null then%'
      and function_source.definition like
        '%if first_id::text > second_id::text then%second_id::text%first_id::text%else%first_id::text%if second_id is distinct from first_id then%second_id::text%end if%end if%'
  ),
  'the inherited enabled truth writer trigger holds the exact sorted restaurant advisory lock'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_attribute attribute
    join pg_catalog.pg_class relation on relation.oid = attribute.attrelid
    join pg_catalog.pg_namespace namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'veroxa_private'
      and relation.relname = 'durable_intake_receipts_v1'
      and attribute.attname = 'digest_evidence_state'
      and attribute.attnotnull
      and not attribute.attisdropped
  )
  and exists (
    select 1
    from pg_catalog.pg_constraint constraint_record
    where constraint_record.conrelid =
      'veroxa_private.durable_intake_receipts_v1'::pg_catalog.regclass
      and constraint_record.contype = 'c'
      and pg_catalog.pg_get_constraintdef(constraint_record.oid)
        like '%digest_evidence_state%pending_async_verification%'
  ),
  'accepted receipts can record only pending_async_verification'
);

select ok(
  (
    with expected(relation_name, column_name, normalized_check) as (
      values
        ('durable_intake_registration_admissions_v1',
          'rights_restrictions', 'rights_restrictions=''{}''::jsonb'),
        ('durable_intake_registration_admissions_v1',
          'association_protected_context',
          'association_protected_context=''{}''::jsonb'),
        ('durable_intake_rights_instructions_v1',
          'restrictions', 'restrictions=''{}''::jsonb'),
        ('durable_intake_association_instructions_v1',
          'protected_context', 'protected_context=''{}''::jsonb'),
        ('durable_intake_registration_admissions_v1',
          'job_stage_contract_version', 'job_stage_contract_version>0'),
        ('durable_intake_registration_admissions_v1',
          'job_priority_class', 'job_priority_class=''standard''::text'),
        ('durable_intake_processing_jobs_v1',
          'stage_contract_version', 'stage_contract_version>0'),
        ('durable_intake_processing_jobs_v1',
          'priority_class', 'priority_class=''standard''::text')
    ), rpc as (
      select pg_catalog.pg_get_functiondef(
        'public.veroxa_register_durable_intake_v1(uuid,text)'::
          pg_catalog.regprocedure
      ) as definition
    )
    select
      (select pg_catalog.count(*) from expected) = 8
      and not exists (
        select 1
        from expected
        left join pg_catalog.pg_class relation
          on relation.relname = expected.relation_name
        left join pg_catalog.pg_namespace namespace
          on namespace.oid = relation.relnamespace
         and namespace.nspname = 'veroxa_private'
        left join pg_catalog.pg_attribute attribute
          on attribute.attrelid = relation.oid
         and attribute.attname = expected.column_name
         and not attribute.attisdropped
        where namespace.oid is null
           or attribute.attnum is null
           or not attribute.attnotnull
           or not exists (
             select 1
             from pg_catalog.pg_constraint constraint_record
             where constraint_record.conrelid = relation.oid
               and constraint_record.contype = 'c'
               and pg_catalog.strpos(
                 pg_catalog.regexp_replace(
                   pg_catalog.lower(
                     pg_catalog.pg_get_constraintdef(
                       constraint_record.oid
                     )
                   ),
                   '[[:space:]]+', '', 'g'
                 ),
                 expected.normalized_check
               ) > 0
           )
      )
      and (
        select pg_catalog.regexp_count(
          rpc.definition, '''stageContractVersion'''
        ) = 2
          and pg_catalog.regexp_count(
            rpc.definition, '''priorityClass'''
          ) = 2
          and pg_catalog.regexp_count(
            rpc.definition, '''processingStageContractVersion'''
          ) = 2
          and pg_catalog.regexp_count(
            rpc.definition, '''processingPriorityClass'''
          ) = 2
        from rpc
      )
  ),
  'T036 bounds stage and priority and admits only empty typed-extension contexts'
);

select is(
  (select pg_catalog.count(*)::bigint
   from veroxa_private.durable_intake_digest_evidence_v1),
  0::bigint,
  'T036 starts with no fabricated full-byte digest evidence'
);

select ok(
  not pg_catalog.has_schema_privilege(
    'veroxa_durable_intake_rpc_owner_v1', 'veroxa_private', 'USAGE'
  )
  and not exists (
    select 1
    from pg_catalog.unnest(array[
      'veroxa_private.durable_intake_registration_admissions_v1',
      'veroxa_private.durable_intake_registration_eligibility_decisions_v1',
      'veroxa_private.durable_intake_digest_evidence_v1',
      'veroxa_private.durable_intake_upload_sessions_v1',
      'veroxa_private.durable_intakes_v1',
      'veroxa_private.durable_intake_receipts_v1'
    ]) as relation_list(relation_name)
    cross join pg_catalog.unnest(array[
      'veroxa_durable_intake_rpc_owner_v1',
      'anon', 'authenticated', 'service_role'
    ]) as role_list(role_name)
    cross join pg_catalog.unnest(array[
      'SELECT', 'INSERT', 'UPDATE', 'DELETE'
    ]) as privilege_list(privilege_name)
    where pg_catalog.has_table_privilege(
      role_name,
      relation_name,
      privilege_name
    )
  )
  and not pg_catalog.has_schema_privilege(
    'veroxa_durable_intake_rpc_owner_v1', 'auth', 'USAGE'
  )
  and not exists (
    select 1
    from pg_catalog.unnest(array[
      'SELECT', 'INSERT', 'UPDATE', 'DELETE',
      'TRUNCATE', 'REFERENCES', 'TRIGGER'
    ]) as owner_privileges(privilege_name)
    where pg_catalog.has_table_privilege(
      'veroxa_durable_intake_rpc_owner_v1',
      'auth.sessions', privilege_name
    )
  )
  and not exists (
    select 1
    from pg_catalog.pg_attribute auth_column
    cross join pg_catalog.unnest(array[
      'SELECT', 'INSERT', 'UPDATE', 'REFERENCES'
    ]) as column_privileges(privilege_name)
    where auth_column.attrelid = 'auth.sessions'::pg_catalog.regclass
      and auth_column.attnum > 0
      and not auth_column.attisdropped
      and pg_catalog.has_column_privilege(
        'veroxa_durable_intake_rpc_owner_v1',
        'auth.sessions',
        auth_column.attname,
        privilege_name
      )
  )
  and not exists (
    select 1
    from pg_catalog.unnest(array[
      'anon', 'authenticated', 'service_role'
    ]) as caller_roles(role_name)
    cross join pg_catalog.unnest(array[
      'SELECT', 'INSERT', 'UPDATE', 'DELETE'
    ]) as caller_privileges(privilege_name)
    where pg_catalog.has_table_privilege(
      role_name, 'auth.sessions', privilege_name
    )
  )
  and exists (
    select 1
    from pg_catalog.pg_proc helper
    join pg_catalog.pg_namespace helper_namespace
      on helper_namespace.oid = helper.pronamespace
    join pg_catalog.pg_roles helper_owner
      on helper_owner.oid = helper.proowner
    cross join pg_catalog.pg_roles rpc_owner
    cross join lateral (
      select pg_catalog.regexp_replace(
        pg_catalog.lower(pg_catalog.pg_get_functiondef(helper.oid)),
        '[[:space:]]+', ' ', 'g'
      ) as definition
    ) helper_source
    where helper.oid = pg_catalog.to_regprocedure(
      'veroxa_private.lock_durable_intake_auth_session_v1(uuid,uuid)'
    )
      and helper_namespace.nspname = 'veroxa_private'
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
      and helper_source.definition like
        '%return query select false, null::timestamptz%'
      and helper_source.definition not like '%execute %'
      and rpc_owner.rolname = 'veroxa_durable_intake_rpc_owner_v1'
      and pg_catalog.has_function_privilege(
        rpc_owner.oid,
        helper.oid,
        'EXECUTE'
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
          and helper_acl.grantee = rpc_owner.oid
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
              helper.proowner,
              rpc_owner.oid
            )
          )
      )
  )
  and exists (
    select 1
    from pg_catalog.pg_proc rpc
    cross join lateral (
      select pg_catalog.lower(
        pg_catalog.pg_get_functiondef(rpc.oid)
      ) as definition
    ) rpc_source
    where rpc.oid = pg_catalog.to_regprocedure(
      'public.veroxa_register_durable_intake_v1(uuid,text)'
    )
      and rpc_source.definition not like '%auth.uid(%'
      and rpc_source.definition not like '%auth.jwt(%'
      and rpc_source.definition like
        '%request.jwt.claim.sub%'
      and rpc_source.definition like
        '%request.jwt.claims%'
      and pg_catalog.regexp_count(
        rpc_source.definition,
        'lock_durable_intake_auth_session_v1'
      ) = 4
  ),
  'pre-Task-38 authority is dormant behind one fixed postgres-owned Auth-session lock helper'
);

-- ---------------------------------------------------------------------------
-- Rollback-only privilege bridge for the otherwise dormant T036 function
-- ---------------------------------------------------------------------------

do $test_owner_bridge$
declare
  target_relation record;
  target_permissions text;
begin
  execute 'grant usage on schema public, extensions, veroxa_private to veroxa_durable_intake_rpc_owner_v1';
  execute 'grant execute on function extensions.gen_random_uuid() to veroxa_durable_intake_rpc_owner_v1';
  execute 'grant execute on function extensions.digest(bytea, text) to veroxa_durable_intake_rpc_owner_v1';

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
        'durable_intake_registration_admissions_v1',
        'durable_intake_registration_eligibility_decisions_v1'
      ])
  loop
    target_permissions := pg_catalog.concat_ws(', ',
      case when target_relation.relname = any (array[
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
        'durable_intake_registration_admissions_v1',
        'durable_intake_registration_eligibility_decisions_v1'
      ]) then 'select' end,
      case when target_relation.relname = any (array[
        'durable_intake_correlation_roots_v1',
        'durable_intake_rights_instructions_v1',
        'durable_intake_association_instructions_v1',
        'durable_intakes_v1',
        'durable_intake_processing_jobs_v1',
        'durable_intake_receipts_v1',
        'durable_intake_audit_events_v1',
        'durable_intake_upload_state_transitions_v1'
      ]) then 'insert' end,
      case when target_relation.relname = any (array[
        'durable_intake_upload_sessions_v1'
      ]) then 'update' end
    );
    execute pg_catalog.format(
      'grant %s on table %I.%I to veroxa_durable_intake_rpc_owner_v1',
      target_permissions,
      target_relation.nspname,
      target_relation.relname
    );
    if target_relation.relname = any (array[
      'durable_intake_upload_intents_v1',
      'durable_intake_object_bindings_v1',
      'durable_intake_storage_observations_v1',
      'durable_intake_registration_admissions_v1',
      'durable_intake_registration_eligibility_decisions_v1'
    ]) then
      -- A row-lock clause requires one UPDATE-capable column. Grant only the
      -- immutable identity column plus a lock-only UPDATE policy: its USING
      -- clause permits the rowmark and WITH CHECK false denies all mutation.
      execute pg_catalog.format(
        'grant update(id) on table %I.%I to veroxa_durable_intake_rpc_owner_v1',
        target_relation.nspname,
        target_relation.relname
      );
      if target_relation.relrowsecurity then
        -- PostgreSQL applies UPDATE USING policies to SELECT ... FOR UPDATE.
        -- Expose the row lock while WITH CHECK false keeps every attempted
        -- mutation of these immutable lock targets denied.
        execute pg_catalog.format(
          'create policy t036_test_rpc_owner_lock_v1 on %I.%I for update to veroxa_durable_intake_rpc_owner_v1 using (true) with check (false)',
          target_relation.nspname,
          target_relation.relname
        );
      end if;
    end if;
    if target_relation.relrowsecurity then
      if pg_catalog.strpos(target_permissions, 'select') > 0 then
        execute pg_catalog.format(
          'create policy t036_test_rpc_owner_select_v1 on %I.%I for select to veroxa_durable_intake_rpc_owner_v1 using (true)',
          target_relation.nspname,
          target_relation.relname
        );
      end if;
      if pg_catalog.strpos(target_permissions, 'insert') > 0 then
        execute pg_catalog.format(
          'create policy t036_test_rpc_owner_insert_v1 on %I.%I for insert to veroxa_durable_intake_rpc_owner_v1 with check (true)',
          target_relation.nspname,
          target_relation.relname
        );
      end if;
      if pg_catalog.strpos(target_permissions, 'update') > 0 then
        execute pg_catalog.format(
          'create policy t036_test_rpc_owner_update_v1 on %I.%I for update to veroxa_durable_intake_rpc_owner_v1 using (true) with check (true)',
          target_relation.nspname,
          target_relation.relname
        );
      end if;
    end if;
  end loop;

  execute 'grant select, update(updated_at) on table public.veroxa_restaurants to veroxa_durable_intake_rpc_owner_v1';
  execute 'grant select, update(updated_at) on table public.veroxa_restaurant_members to veroxa_durable_intake_rpc_owner_v1';
  execute 'grant select, update(updated_at) on table public.veroxa_user_profiles to veroxa_durable_intake_rpc_owner_v1';
  execute 'grant select, update(id) on table public.veroxa_restaurant_truth_fields to veroxa_durable_intake_rpc_owner_v1';

  if (
    select relation.relrowsecurity
    from pg_catalog.pg_class relation
    where relation.oid = 'public.veroxa_restaurants'::pg_catalog.regclass
  ) then
    execute $policy$
      create policy t036_test_rpc_owner_restaurant_select_v1
      on public.veroxa_restaurants for select
      to veroxa_durable_intake_rpc_owner_v1
      using (id in (
        '26000000-0000-4000-8000-000000000361'::uuid,
        '26000000-0000-4000-8000-000000000362'::uuid,
        '26000000-0000-4000-8000-000000000363'::uuid
      ))
    $policy$;
    execute $policy$
      create policy t036_test_rpc_owner_restaurant_lock_v1
      on public.veroxa_restaurants for update
      to veroxa_durable_intake_rpc_owner_v1
      using (id in (
        '26000000-0000-4000-8000-000000000361'::uuid,
        '26000000-0000-4000-8000-000000000362'::uuid,
        '26000000-0000-4000-8000-000000000363'::uuid
      ))
      with check (false)
    $policy$;
  end if;

  if (
    select relation.relrowsecurity
    from pg_catalog.pg_class relation
    where relation.oid = 'public.veroxa_restaurant_members'::pg_catalog.regclass
  ) then
    execute $policy$
      create policy t036_test_rpc_owner_membership_select_v1
      on public.veroxa_restaurant_members for select
      to veroxa_durable_intake_rpc_owner_v1
      using (
        (restaurant_id, user_id) in (
          values
            (
              '26000000-0000-4000-8000-000000000361'::uuid,
              '16000000-0000-4000-8000-000000000361'::uuid
            ),
            (
              '26000000-0000-4000-8000-000000000362'::uuid,
              '16000000-0000-4000-8000-000000000362'::uuid
            ),
            (
              '26000000-0000-4000-8000-000000000363'::uuid,
              '16000000-0000-4000-8000-000000000363'::uuid
            ),
            (
              '26000000-0000-4000-8000-000000000361'::uuid,
              '16000000-0000-4000-8000-000000000364'::uuid
            ),
            (
              '26000000-0000-4000-8000-000000000362'::uuid,
              '16000000-0000-4000-8000-000000000365'::uuid
            )
        )
      )
    $policy$;
    execute $policy$
      create policy t036_test_rpc_owner_membership_lock_v1
      on public.veroxa_restaurant_members for update
      to veroxa_durable_intake_rpc_owner_v1
      using (
        (restaurant_id, user_id) in (
          values
            (
              '26000000-0000-4000-8000-000000000361'::uuid,
              '16000000-0000-4000-8000-000000000361'::uuid
            ),
            (
              '26000000-0000-4000-8000-000000000362'::uuid,
              '16000000-0000-4000-8000-000000000362'::uuid
            ),
            (
              '26000000-0000-4000-8000-000000000363'::uuid,
              '16000000-0000-4000-8000-000000000363'::uuid
            ),
            (
              '26000000-0000-4000-8000-000000000361'::uuid,
              '16000000-0000-4000-8000-000000000364'::uuid
            ),
            (
              '26000000-0000-4000-8000-000000000362'::uuid,
              '16000000-0000-4000-8000-000000000365'::uuid
            )
        )
      )
      with check (false)
    $policy$;
  end if;

  if (
    select relation.relrowsecurity
    from pg_catalog.pg_class relation
    where relation.oid = 'public.veroxa_user_profiles'::pg_catalog.regclass
  ) then
    execute $policy$
      create policy t036_test_rpc_owner_profile_select_v1
      on public.veroxa_user_profiles for select
      to veroxa_durable_intake_rpc_owner_v1
      using (user_id in (
        '16000000-0000-4000-8000-000000000361'::uuid,
        '16000000-0000-4000-8000-000000000362'::uuid,
        '16000000-0000-4000-8000-000000000363'::uuid,
        '16000000-0000-4000-8000-000000000364'::uuid,
        '16000000-0000-4000-8000-000000000365'::uuid
      ))
    $policy$;
    execute $policy$
      create policy t036_test_rpc_owner_profile_lock_v1
      on public.veroxa_user_profiles for update
      to veroxa_durable_intake_rpc_owner_v1
      using (user_id in (
        '16000000-0000-4000-8000-000000000361'::uuid,
        '16000000-0000-4000-8000-000000000362'::uuid,
        '16000000-0000-4000-8000-000000000363'::uuid,
        '16000000-0000-4000-8000-000000000364'::uuid,
        '16000000-0000-4000-8000-000000000365'::uuid
      ))
      with check (false)
    $policy$;
  end if;

  if (
    select relation.relrowsecurity
    from pg_catalog.pg_class relation
    where relation.oid =
      'public.veroxa_restaurant_truth_fields'::pg_catalog.regclass
  ) then
    execute $policy$
      create policy t036_test_rpc_owner_truth_select_v1
      on public.veroxa_restaurant_truth_fields for select
      to veroxa_durable_intake_rpc_owner_v1
      using (restaurant_id in (
        '26000000-0000-4000-8000-000000000361'::uuid,
        '26000000-0000-4000-8000-000000000362'::uuid,
        '26000000-0000-4000-8000-000000000363'::uuid
      ))
    $policy$;
    execute $policy$
      create policy t036_test_rpc_owner_truth_lock_v1
      on public.veroxa_restaurant_truth_fields for update
      to veroxa_durable_intake_rpc_owner_v1
      using (restaurant_id in (
        '26000000-0000-4000-8000-000000000361'::uuid,
        '26000000-0000-4000-8000-000000000362'::uuid,
        '26000000-0000-4000-8000-000000000363'::uuid
      ))
      with check (false)
    $policy$;
  end if;
end
$test_owner_bridge$;

select ok(
  pg_catalog.has_table_privilege(
    'veroxa_durable_intake_rpc_owner_v1',
    'public.veroxa_restaurants', 'SELECT'
  )
  and pg_catalog.has_table_privilege(
    'veroxa_durable_intake_rpc_owner_v1',
    'public.veroxa_restaurant_members', 'SELECT'
  )
  and pg_catalog.has_table_privilege(
    'veroxa_durable_intake_rpc_owner_v1',
    'public.veroxa_user_profiles', 'SELECT'
  )
  and pg_catalog.has_column_privilege(
    'veroxa_durable_intake_rpc_owner_v1',
    'public.veroxa_restaurants', 'updated_at', 'UPDATE'
  )
  and pg_catalog.has_column_privilege(
    'veroxa_durable_intake_rpc_owner_v1',
    'public.veroxa_restaurant_members', 'updated_at', 'UPDATE'
  )
  and pg_catalog.has_column_privilege(
    'veroxa_durable_intake_rpc_owner_v1',
    'public.veroxa_user_profiles', 'updated_at', 'UPDATE'
  )
  and pg_catalog.has_table_privilege(
    'veroxa_durable_intake_rpc_owner_v1',
    'public.veroxa_restaurant_truth_fields', 'SELECT'
  )
  and not pg_catalog.has_schema_privilege(
    'veroxa_durable_intake_rpc_owner_v1',
    'auth', 'USAGE'
  )
  and not pg_catalog.has_table_privilege(
    'veroxa_durable_intake_rpc_owner_v1',
    'auth.sessions', 'SELECT'
  )
  and not pg_catalog.has_table_privilege(
    'veroxa_durable_intake_rpc_owner_v1',
    'auth.sessions', 'UPDATE'
  )
  and not pg_catalog.has_any_column_privilege(
    'veroxa_durable_intake_rpc_owner_v1',
    'auth.sessions', 'SELECT'
  )
  and not pg_catalog.has_any_column_privilege(
    'veroxa_durable_intake_rpc_owner_v1',
    'auth.sessions', 'UPDATE'
  )
  and pg_catalog.has_function_privilege(
    'veroxa_durable_intake_rpc_owner_v1',
    'veroxa_private.lock_durable_intake_auth_session_v1(uuid,uuid)',
    'EXECUTE'
  )
  and pg_catalog.has_column_privilege(
    'veroxa_durable_intake_rpc_owner_v1',
    'public.veroxa_restaurant_truth_fields', 'id', 'UPDATE'
  )
  and not pg_catalog.has_column_privilege(
    'veroxa_durable_intake_rpc_owner_v1',
    'public.veroxa_restaurant_truth_fields', 'value_json', 'UPDATE'
  )
  and not pg_catalog.has_column_privilege(
    'veroxa_durable_intake_rpc_owner_v1',
    'public.veroxa_restaurants', 'status', 'UPDATE'
  )
  and not pg_catalog.has_column_privilege(
    'veroxa_durable_intake_rpc_owner_v1',
    'public.veroxa_restaurant_members', 'role', 'UPDATE'
  )
  and not pg_catalog.has_column_privilege(
    'veroxa_durable_intake_rpc_owner_v1',
    'public.veroxa_user_profiles', 'role', 'UPDATE'
  )
  and pg_catalog.has_function_privilege(
    'veroxa_durable_intake_rpc_owner_v1',
    'veroxa_private.current_user_has_durable_intake_membership_v1(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text,public.veroxa_role_v1)',
    'EXECUTE'
  )
  and not pg_catalog.has_function_privilege(
    'authenticated',
    'veroxa_private.current_user_has_durable_intake_membership_v1(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text,public.veroxa_role_v1)',
    'EXECUTE'
  )
  and not pg_catalog.has_function_privilege(
    'service_role',
    'veroxa_private.current_user_has_durable_intake_membership_v1(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text,public.veroxa_role_v1)',
    'EXECUTE'
  ),
  'authority locking uses exact graph privileges and only the fixed Auth helper'
);

-- T038 will install the reviewed operation grant. T036 remains dormant, so the
-- success/replay proofs temporarily expose only this RPC to authenticated and
-- remove the entire grant when the outer transaction rolls back. The RPC is
-- owner-owned, so use one audited, immediately revoked SET-only membership
-- edge solely to issue this test grant.
do $test_rpc_grant_membership$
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
$test_rpc_grant_membership$;

do $test_rpc_grant_membership_audit$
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
      raise exception 't036_test_rpc_owner_bridge_missing';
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
    raise exception 't036_test_rpc_owner_bridge_missing';
  end if;
end;
$test_rpc_grant_membership_audit$;

set local role veroxa_durable_intake_rpc_owner_v1;
grant execute on function
  veroxa_private.durable_intake_sha256_jsonb_v1(jsonb)
to postgres;
grant execute on function
  veroxa_private.durable_intake_authority_sha256_v1(
    uuid, uuid, uuid, timestamptz, timestamptz, timestamptz,
    public.veroxa_role_v1
  )
to postgres;
grant execute on function
  public.veroxa_register_durable_intake_v1(uuid,text)
to authenticated;
reset role;

do $test_rpc_grant_membership_cleanup$
begin
  if pg_catalog.current_setting('server_version_num')::integer >= 160000 then
    execute
      'revoke veroxa_durable_intake_rpc_owner_v1 from postgres granted by postgres';
  else
    execute
      'revoke veroxa_durable_intake_rpc_owner_v1 from postgres';
  end if;
end;
$test_rpc_grant_membership_cleanup$;

do $test_rpc_grant_membership_final_audit$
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
      raise exception 't036_test_rpc_owner_bridge_leaked';
    end if;
  elsif exists (
    select 1
    from pg_catalog.pg_auth_members membership
    where membership.roleid = owner_oid
       or membership.member = owner_oid
  ) then
    raise exception 't036_test_rpc_owner_bridge_leaked';
  end if;
end;
$test_rpc_grant_membership_final_audit$;

-- ---------------------------------------------------------------------------
-- Deterministic synthetic actors. The reviewed auth trigger creates matching
-- profiles and operational memberships from the allowlist rows.
-- ---------------------------------------------------------------------------

insert into public.veroxa_restaurants (
  id, name, city, state, timezone, status
) values
  (
    '26000000-0000-4000-8000-000000000361',
    'Veroxa T036 Atomic Fixture A',
    'San Antonio', 'TX', 'America/Chicago', 'active'
  ),
  (
    '26000000-0000-4000-8000-000000000362',
    'Veroxa T036 Atomic Fixture B',
    'Austin', 'TX', 'America/Chicago', 'active'
  ),
  (
    '26000000-0000-4000-8000-000000000363',
    'Veroxa T036 Rollback Fixture',
    'Houston', 'TX', 'America/Chicago', 'active'
  );

insert into veroxa_private.auth_identity_allowlist (
  email, role, display_name, restaurant_id, enabled
) values
  (
    't036-client-a@veroxa.test', 'client', 'T036 Client A',
    '26000000-0000-4000-8000-000000000361', true
  ),
  (
    't036-client-b@veroxa.test', 'client', 'T036 Client B',
    '26000000-0000-4000-8000-000000000362', true
  ),
  (
    't036-client-rollback@veroxa.test', 'client', 'T036 Client Rollback',
    '26000000-0000-4000-8000-000000000363', true
  ),
  (
    't036-confirmer-a@veroxa.test', 'client', 'T036 Confirmer A',
    '26000000-0000-4000-8000-000000000361', true
  ),
  (
    't036-confirmer-b@veroxa.test', 'client', 'T036 Confirmer B',
    '26000000-0000-4000-8000-000000000362', true
  );

insert into auth.users (
  id, instance_id, aud, role, email, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  (
    '16000000-0000-4000-8000-000000000361',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 't036-client-a@veroxa.test', now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb, now(), now()
  ),
  (
    '16000000-0000-4000-8000-000000000362',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 't036-client-b@veroxa.test', now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb, now(), now()
  ),
  (
    '16000000-0000-4000-8000-000000000363',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 't036-client-rollback@veroxa.test', now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb, now(), now()
  ),
  (
    '16000000-0000-4000-8000-000000000364',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 't036-confirmer-a@veroxa.test', now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb, now(), now()
  ),
  (
    '16000000-0000-4000-8000-000000000365',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 't036-confirmer-b@veroxa.test', now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb, now(), now()
  );

create temporary table t036_auth_contexts (
  actor_id uuid primary key,
  auth_session_id uuid not null unique,
  auth_session_aal text not null,
  auth_session_amr jsonb not null,
  auth_session_method_sha256 text not null,
  auth_session_issued_at timestamptz not null,
  auth_session_expires_at timestamptz not null
) on commit drop;

insert into t036_auth_contexts (
  actor_id, auth_session_id, auth_session_aal, auth_session_amr,
  auth_session_method_sha256,
  auth_session_issued_at, auth_session_expires_at
)
select
  fixture.actor_id,
  fixture.auth_session_id,
  'aal1',
  '[{"method":"password"}]'::jsonb,
  veroxa_private.durable_intake_sha256_jsonb_v1(
    pg_catalog.jsonb_build_object(
      'schema', 'veroxa-durable-intake-auth-method-v1',
      'role', 'authenticated',
      'aal', 'aal1',
      'amr', '[{"method":"password"}]'::jsonb
    )
  ),
  pg_catalog.date_trunc('second', pg_catalog.clock_timestamp()) -
    interval '1 minute',
  pg_catalog.date_trunc('second', pg_catalog.clock_timestamp()) +
    interval '2 hours'
from (
  values
    (
      '16000000-0000-4000-8000-000000000361'::uuid,
      '18000000-0000-4000-8000-000000000361'::uuid
    ),
    (
      '16000000-0000-4000-8000-000000000362'::uuid,
      '18000000-0000-4000-8000-000000000362'::uuid
    ),
    (
      '16000000-0000-4000-8000-000000000363'::uuid,
      '18000000-0000-4000-8000-000000000363'::uuid
    )
) fixture(actor_id, auth_session_id);

insert into auth.sessions (
  id, user_id, created_at, updated_at, not_after
)
select
  auth_context.auth_session_id,
  auth_context.actor_id,
  auth_context.auth_session_issued_at,
  auth_context.auth_session_issued_at,
  auth_context.auth_session_expires_at
from t036_auth_contexts auth_context;

select is(
  (
    select pg_catalog.count(*)::integer
    from public.veroxa_user_profiles profile
    join public.veroxa_restaurant_members membership
      on membership.user_id = profile.user_id
    where profile.user_id in (
      '16000000-0000-4000-8000-000000000361'::uuid,
      '16000000-0000-4000-8000-000000000362'::uuid,
      '16000000-0000-4000-8000-000000000363'::uuid,
      '16000000-0000-4000-8000-000000000364'::uuid,
      '16000000-0000-4000-8000-000000000365'::uuid
    )
      and profile.role = 'client'
      and profile.status = 'active'
      and membership.role = 'client'
      and membership.status = 'active'
  ),
  5,
  'all five synthetic actors have one active operational Client membership'
);

create temporary table t036_registration_cases (
  case_key text primary key,
  tenant_id uuid not null,
  actor_id uuid not null,
  upload_intent_id uuid not null,
  upload_session_id uuid not null,
  object_binding_id uuid not null,
  storage_observation_id uuid not null,
  registration_admission_id uuid not null,
  registration_operation_id uuid not null,
  registration_request_sha256 text not null,
  initial_state text not null,
  initial_state_version bigint not null
) on commit drop;

create temporary table t036_registration_results (
  result_key text primary key,
  result jsonb not null
) on commit drop;

create temporary table t036_caller_constraint_parent (
  id integer primary key
) on commit drop;

create temporary table t036_caller_constraint_child (
  id integer primary key,
  parent_id integer not null,
  constraint t036_caller_mode_fk
    foreign key (parent_id)
    references t036_caller_constraint_parent(id)
    deferrable initially deferred
) on commit drop;

insert into t036_caller_constraint_parent (id) values (1);

grant select on table t036_registration_cases to authenticated;
grant select, insert on table t036_registration_results
to anon, authenticated, service_role;

create function pg_temp.t036_sha256(value text)
returns text
language sql
immutable
strict
set search_path = pg_catalog, extensions
as $function$
  select pg_catalog.encode(extensions.digest(value, 'sha256'), 'hex')
$function$;

create function pg_temp.t036_set_auth_context(
  p_actor_id uuid,
  p_auth_session_id uuid default null,
  p_auth_session_aal text default null,
  p_auth_session_amr jsonb default null,
  p_auth_session_issued_at timestamptz default null,
  p_auth_session_expires_at timestamptz default null
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $function$
declare
  auth_context pg_temp.t036_auth_contexts%rowtype;
  selected_session_id uuid;
  selected_aal text;
  selected_amr jsonb;
  selected_issued_at timestamptz;
  selected_expires_at timestamptz;
  claims jsonb;
begin
  select * into strict auth_context
  from pg_temp.t036_auth_contexts stored_context
  where stored_context.actor_id = p_actor_id;

  selected_session_id := coalesce(
    p_auth_session_id, auth_context.auth_session_id
  );
  selected_aal := coalesce(
    p_auth_session_aal, auth_context.auth_session_aal
  );
  selected_amr := coalesce(
    p_auth_session_amr, auth_context.auth_session_amr
  );
  selected_issued_at := coalesce(
    p_auth_session_issued_at, auth_context.auth_session_issued_at
  );
  selected_expires_at := coalesce(
    p_auth_session_expires_at, auth_context.auth_session_expires_at
  );

  claims := pg_catalog.jsonb_build_object(
    'sub', p_actor_id,
    'role', 'authenticated',
    'session_id', selected_session_id,
    'aal', selected_aal,
    'iat', pg_catalog.floor(
      extract(epoch from selected_issued_at)
    )::bigint,
    'exp', pg_catalog.floor(
      extract(epoch from selected_expires_at)
    )::bigint,
    'amr', selected_amr
  );

  perform pg_catalog.set_config(
    'request.jwt.claim.sub', p_actor_id::text, true
  );
  perform pg_catalog.set_config(
    'request.jwt.claim.role', 'authenticated', true
  );
  perform pg_catalog.set_config(
    'request.jwt.claims', claims::text, true
  );
  return claims::text;
end
$function$;

-- The hosted base chain revokes implicit PUBLIC execution for future postgres
-- functions. The invoker-rights wrapper below needs this one synthetic auth
-- projection helper while running as authenticated. Keep the test-only grant
-- exact and deny every other request role.
revoke all on function pg_temp.t036_set_auth_context(
  uuid, uuid, text, jsonb, timestamptz, timestamptz
) from PUBLIC, anon, service_role;
grant execute on function pg_temp.t036_set_auth_context(
  uuid, uuid, text, jsonb, timestamptz, timestamptz
) to authenticated;

create function pg_temp.t036_call_registration(
  admission_id uuid,
  request_sha256 text
)
returns jsonb
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  registration_result jsonb;
  error_detail text;
  error_hint text;
  error_context text;
  error_schema text;
  error_table text;
  error_constraint text;
  actor_setting text;
begin
  if pg_catalog.current_setting(
      't036.preserve_explicit_auth_claims', true
    ) is distinct from 'on' then
    actor_setting := pg_catalog.current_setting(
      'request.jwt.claim.sub', true
    );
    if actor_setting is not null and actor_setting <> '' then
      perform pg_temp.t036_set_auth_context(actor_setting::uuid);
    end if;
  end if;
  registration_result := public.veroxa_register_durable_intake_v1(
    admission_id,
    request_sha256
  );
  return pg_catalog.jsonb_build_object(
    'ok', true,
    'result', registration_result
  );
exception when others then
  get stacked diagnostics
    error_detail = pg_exception_detail,
    error_hint = pg_exception_hint,
    error_context = pg_exception_context,
    error_schema = schema_name,
    error_table = table_name,
    error_constraint = constraint_name;
  return pg_catalog.jsonb_build_object(
    'ok', false,
    'sqlstate', sqlstate,
    'message', sqlerrm,
    'detail', coalesce(error_detail, ''),
    'hint', coalesce(error_hint, ''),
    'context', coalesce(error_context, ''),
    'schema', coalesce(error_schema, ''),
    'table', coalesce(error_table, ''),
    'constraint', coalesce(error_constraint, '')
  );
end
$function$;

revoke all on function pg_temp.t036_call_registration(uuid,text)
from PUBLIC;
grant execute on function pg_temp.t036_call_registration(uuid,text)
to anon, authenticated, service_role;

create function pg_temp.t036_seed_registration_case(
  p_case_key text,
  p_tenant_id uuid,
  p_actor_id uuid,
  p_admission_expected_state_version bigint default 2,
  p_recovery_fence_mismatch boolean default false,
  p_valid_recovery boolean default false,
  p_admission_ttl interval default interval '30 minutes',
  p_eligibility_mode text default 'valid',
  p_intent_deadline_mismatch boolean default false,
  p_recovery_wrong_root boolean default false,
  p_association_mode text default 'unassociated',
  p_truth_mode text default 'valid',
  p_job_stage_contract_version integer default 1,
  p_job_priority_class text default 'standard',
  p_rights_restrictions jsonb default '{}'::jsonb,
  p_association_protected_context jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
set search_path = pg_catalog, extensions, veroxa_private, pg_temp
as $function$
declare
  fixture_now timestamptz := pg_catalog.clock_timestamp();
  upload_intent_id uuid := extensions.gen_random_uuid();
  upload_session_id uuid := extensions.gen_random_uuid();
  object_binding_id uuid := extensions.gen_random_uuid();
  storage_observation_id uuid := extensions.gen_random_uuid();
  reservation_transition_id uuid := extensions.gen_random_uuid();
  stored_transition_id uuid := extensions.gen_random_uuid();
  reconciling_transition_id uuid := extensions.gen_random_uuid();
  recovery_claim_id uuid := extensions.gen_random_uuid();
  recovery_binding_id uuid := extensions.gen_random_uuid();
  recovery_correlation_root_id uuid := extensions.gen_random_uuid();
  registration_admission_id uuid := extensions.gen_random_uuid();
  registration_operation_id uuid := extensions.gen_random_uuid();
  association_target_id uuid := extensions.gen_random_uuid();
  association_truth_snapshot_id uuid := extensions.gen_random_uuid();
  association_target_version text;
  association_truth_snapshot_sha256 text;
  truth_record public.veroxa_restaurant_truth_fields%rowtype;
  truth_successor_id uuid := extensions.gen_random_uuid();
  truth_restaurant_id uuid := p_tenant_id;
  truth_actor_id uuid := p_actor_id;
  truth_field_key text := 'menu.primary';
  truth_section text := 'menu';
  truth_status public.veroxa_truth_status_v1 :=
    'owner_confirmed'::public.veroxa_truth_status_v1;
  truth_source text := 'owner';
  truth_is_current boolean := true;
  truth_confirmed_by uuid := p_actor_id;
  truth_confirmed_at timestamptz := fixture_now;
  prior_request_jwt_claim_sub text;
  prior_request_jwt_claim_role text;
  prior_request_jwt_claims text;
  eligibility_decision_id uuid := extensions.gen_random_uuid();
  eligibility_successor_id uuid := extensions.gen_random_uuid();
  eligibility_decision_key uuid := extensions.gen_random_uuid();
  eligibility_capability_sha256 text := pg_temp.t036_sha256(
    p_case_key || ':eligibility-capability:v1'
  );
  eligibility_decision_sha256 text := pg_temp.t036_sha256(
    p_case_key || ':eligibility-decision:v1'
  );
  authority_membership_id uuid;
  authority_membership_updated_at timestamptz;
  authority_restaurant_updated_at timestamptz;
  authority_profile_updated_at timestamptz;
  authority_snapshot_sha256 text;
  registration_auth_session_id uuid;
  registration_auth_session_aal text;
  registration_auth_session_method_sha256 text;
  registration_auth_session_issued_at timestamptz;
  registration_auth_session_expires_at timestamptz;
  safe_correlation_id uuid := extensions.gen_random_uuid();
  upload_intent_request_sha256 text := pg_temp.t036_sha256(
    p_case_key || ':upload-intent-request:v7'
  );
  registration_request_sha256 text := pg_temp.t036_sha256(
    p_case_key || ':registration-request:v11'
  );
  uses_recovery boolean := p_recovery_fence_mismatch
    or p_valid_recovery or p_recovery_wrong_root;
  current_state text := case
    when uses_recovery then 'reconciling'
    else 'stored_pending_intake'
  end;
  current_state_version bigint := case
    when uses_recovery then 3
    else 2
  end;
  current_transition_id uuid := case
    when uses_recovery then reconciling_transition_id
    else stored_transition_id
  end;
begin
  if (p_recovery_fence_mismatch::integer
      + p_valid_recovery::integer
      + p_recovery_wrong_root::integer) > 1 then
    raise exception 'T036 fixture recovery modes are mutually exclusive';
  end if;
  if p_eligibility_mode not in (
    'valid', 'missing', 'stale', 'superseded', 'disabled',
    'emergency_stop', 'quota_exhausted', 'version_mismatch'
  ) then
    raise exception 'unknown T036 eligibility fixture mode';
  end if;
  if p_association_mode not in (
    'unassociated', 'restaurant_supplied_candidate'
  ) then
    raise exception 'unknown T036 association fixture mode';
  end if;
  if p_truth_mode not in (
    'valid', 'wrong_tenant', 'unsupported_key', 'wrong_target_version',
    'snapshot_hash_drift', 'snapshot_id_drift', 'unsupported_type',
    'noncurrent', 'superseded', 'unconfirmed', 'source_mismatch',
    'missing_confirmation'
  ) then
    raise exception 'unknown T036 truth fixture mode';
  end if;
  if p_association_mode <> 'restaurant_supplied_candidate'
    and p_truth_mode <> 'valid' then
    raise exception 'truth fixture modes require a candidate association';
  end if;

  select
    membership.id,
    membership.updated_at,
    restaurant.updated_at,
    profile.updated_at
  into strict
    authority_membership_id,
    authority_membership_updated_at,
    authority_restaurant_updated_at,
    authority_profile_updated_at
  from public.veroxa_restaurants restaurant
  join public.veroxa_restaurant_members membership
    on membership.restaurant_id = restaurant.id
   and membership.user_id = p_actor_id
  join public.veroxa_user_profiles profile
    on profile.user_id = membership.user_id
  where restaurant.id = p_tenant_id
    and restaurant.status = 'active'::public.veroxa_account_status_v1
    and membership.status = 'active'::public.veroxa_account_status_v1
    and profile.status = 'active'::public.veroxa_account_status_v1
    and membership.role = 'client'::public.veroxa_role_v1
    and profile.role = 'client'::public.veroxa_role_v1;

  authority_snapshot_sha256 :=
    veroxa_private.durable_intake_authority_sha256_v1(
      p_tenant_id,
      p_actor_id,
      authority_membership_id,
      authority_membership_updated_at,
      authority_restaurant_updated_at,
      authority_profile_updated_at,
      'client'::public.veroxa_role_v1
    );

  select
    auth_context.auth_session_id,
    auth_context.auth_session_aal,
    auth_context.auth_session_method_sha256,
    auth_context.auth_session_issued_at,
    auth_context.auth_session_expires_at
  into strict
    registration_auth_session_id,
    registration_auth_session_aal,
    registration_auth_session_method_sha256,
    registration_auth_session_issued_at,
    registration_auth_session_expires_at
  from pg_temp.t036_auth_contexts auth_context
  where auth_context.actor_id = p_actor_id;

  if p_association_mode = 'restaurant_supplied_candidate' then
    truth_confirmed_by := case p_tenant_id
      when '26000000-0000-4000-8000-000000000361'::uuid
        then '16000000-0000-4000-8000-000000000364'::uuid
      when '26000000-0000-4000-8000-000000000362'::uuid
        then '16000000-0000-4000-8000-000000000365'::uuid
      else p_actor_id
    end;
    if p_truth_mode = 'wrong_tenant' then
      truth_restaurant_id := case
        when p_tenant_id = '26000000-0000-4000-8000-000000000363'::uuid
          then '26000000-0000-4000-8000-000000000362'::uuid
        else '26000000-0000-4000-8000-000000000363'::uuid
      end;
      truth_actor_id := case
        when truth_restaurant_id =
          '26000000-0000-4000-8000-000000000363'::uuid
          then '16000000-0000-4000-8000-000000000363'::uuid
        else '16000000-0000-4000-8000-000000000362'::uuid
      end;
      truth_confirmed_by := truth_actor_id;
    elsif p_truth_mode = 'unsupported_key' then
      truth_field_key := 'hours.regular';
      truth_section := 'hours';
    elsif p_truth_mode = 'unconfirmed' then
      truth_status := 'unverified'::public.veroxa_truth_status_v1;
      truth_confirmed_by := null;
      truth_confirmed_at := null;
    elsif p_truth_mode = 'source_mismatch' then
      truth_source := 'team';
    elsif p_truth_mode = 'missing_confirmation' then
      truth_confirmed_by := null;
      truth_confirmed_at := null;
    end if;

    association_truth_snapshot_id := association_target_id;
    prior_request_jwt_claim_sub := pg_catalog.current_setting(
      'request.jwt.claim.sub', true
    );
    prior_request_jwt_claim_role := pg_catalog.current_setting(
      'request.jwt.claim.role', true
    );
    prior_request_jwt_claims := pg_catalog.current_setting(
      'request.jwt.claims', true
    );

    begin
      -- The inherited audit trigger requires created_by to be the current
      -- authenticated actor. Exercise that contract rather than bypassing it,
      -- then restore the fixture caller's exact auth context below.
      perform pg_temp.t036_set_auth_context(truth_actor_id);

      insert into public.veroxa_restaurant_truth_fields (
        id, restaurant_id, field_key, section, value_json, status, source,
        is_current, owner_confirmed_by, owner_confirmed_at, supersedes_id,
        created_by, created_at, updated_at, evidence_class
      ) values (
        association_target_id, truth_restaurant_id, truth_field_key,
        truth_section,
        case
          when p_truth_mode = 'unsupported_key' then
            pg_catalog.jsonb_build_object(
              'kind', 'hours_reference',
              'label', 'T036 restaurant-general hours'
            )
          else
            pg_catalog.jsonb_build_object(
              'kind', 'restaurant_menu',
              'label', 'T036 restaurant-general menu'
            )
        end,
        truth_status, truth_source, truth_is_current, truth_confirmed_by,
        truth_confirmed_at, null, truth_actor_id,
        fixture_now, fixture_now, 'unknown'
      )
      returning * into truth_record;

      if p_truth_mode in ('noncurrent', 'superseded') then
        update public.veroxa_restaurant_truth_fields target_truth
        set is_current = false,
            status = 'superseded'::public.veroxa_truth_status_v1
        where target_truth.id = association_target_id
        returning * into truth_record;
      end if;

      if p_truth_mode = 'superseded' then
        insert into public.veroxa_restaurant_truth_fields (
          id, restaurant_id, field_key, section, value_json, status, source,
          is_current, owner_confirmed_by, owner_confirmed_at, supersedes_id,
          created_by
        ) values (
          truth_successor_id, truth_restaurant_id, truth_field_key,
          truth_section,
          pg_catalog.jsonb_build_object(
            'kind', 'restaurant_menu',
            'label', 'T036 restaurant-general successor menu'
          ),
          'owner_confirmed'::public.veroxa_truth_status_v1,
          'owner', true, truth_confirmed_by, pg_catalog.clock_timestamp(),
          association_target_id, truth_actor_id
        );
      end if;
    exception when others then
      perform pg_catalog.set_config(
        'request.jwt.claim.sub',
        coalesce(prior_request_jwt_claim_sub, ''),
        true
      );
      perform pg_catalog.set_config(
        'request.jwt.claim.role',
        coalesce(prior_request_jwt_claim_role, ''),
        true
      );
      perform pg_catalog.set_config(
        'request.jwt.claims',
        coalesce(prior_request_jwt_claims, ''),
        true
      );
      raise;
    end;

    perform pg_catalog.set_config(
      'request.jwt.claim.sub',
      coalesce(prior_request_jwt_claim_sub, ''),
      true
    );
    perform pg_catalog.set_config(
      'request.jwt.claim.role',
      coalesce(prior_request_jwt_claim_role, ''),
      true
    );
    perform pg_catalog.set_config(
      'request.jwt.claims',
      coalesce(prior_request_jwt_claims, ''),
      true
    );

    association_truth_snapshot_sha256 :=
      veroxa_private.durable_intake_sha256_jsonb_v1(
        pg_catalog.jsonb_build_object(
          'schema', 'veroxa-durable-intake-restaurant-truth-snapshot-v1',
          'restaurantId', truth_record.restaurant_id,
          'targetType', 'restaurant_truth_field',
          'targetId', truth_record.id,
          'fieldKey', truth_record.field_key,
          'section', truth_record.section,
          'value', truth_record.value_json,
          'status', truth_record.status::text,
          'source', truth_record.source,
          'isCurrent', truth_record.is_current,
          'evidenceClass', truth_record.evidence_class,
          'ownerConfirmedBy', truth_record.owner_confirmed_by,
          'ownerConfirmedAt', truth_record.owner_confirmed_at,
          'supersedesId', truth_record.supersedes_id,
          'createdAt', truth_record.created_at,
          'updatedAt', truth_record.updated_at
        )
      );
    association_target_version :=
      veroxa_private.durable_intake_sha256_jsonb_v1(
        pg_catalog.jsonb_build_object(
          'schema',
            'veroxa-durable-intake-restaurant-truth-target-version-v1',
          'restaurantId', truth_record.restaurant_id,
          'targetType', 'restaurant_truth_field',
          'targetId', truth_record.id,
          'targetUpdatedAt', truth_record.updated_at,
          'truthSnapshotSha256', association_truth_snapshot_sha256
        )
      );
  end if;

  insert into veroxa_private.durable_intake_upload_intents_v1 (
    id, tenant_id, restaurant_id, actor_id, client_intent_key,
    request_sha256, contract_version, schema_version, policy_version,
    created_at, transfer_expires_at, client_retry_expires_at
  ) values (
    upload_intent_id, p_tenant_id, p_tenant_id, p_actor_id,
    't036-' || pg_catalog.substr(upload_intent_request_sha256, 1, 32),
    upload_intent_request_sha256, 7, 8, 't036-upload-intent-policy-v7',
    fixture_now,
    case when p_intent_deadline_mismatch
      then fixture_now + interval '3 seconds'
      else fixture_now + interval '1 hour' end,
    case when p_intent_deadline_mismatch
      then fixture_now + interval '5 seconds'
      else fixture_now + interval '2 hours' end
  );

  insert into veroxa_private.durable_intake_object_bindings_v1 (
    id, tenant_id, restaurant_id, upload_intent_id, upload_session_id,
    stored_original_id, logical_generation_id, private_bucket_id, object_key,
    declared_byte_length, declared_mime_type, allowed_mime_envelope,
    binding_schema_version, binding_policy_version,
    canonical_binding_sha256, created_at
  ) values (
    object_binding_id, p_tenant_id, p_tenant_id,
    upload_intent_id, upload_session_id,
    extensions.gen_random_uuid(), extensions.gen_random_uuid(),
    'restaurant-media',
    'restaurants/' || p_tenant_id::text || '/uploads/2026/08/' ||
      pg_catalog.substr(pg_temp.t036_sha256(p_case_key || ':object'), 1, 40) ||
      '.image',
    1234, 'image/jpeg', '["image/jpeg"]'::jsonb,
    1, 't036-test-v1',
    pg_temp.t036_sha256(p_case_key || ':binding:v1'), fixture_now
  );

  insert into veroxa_private.durable_intake_storage_observations_v1 (
    id, tenant_id, restaurant_id, object_binding_id, observation_state,
    method, provider_object_id, provider_catalog_row_id, observed_byte_length,
    observed_content_type, provider_generation, provider_version,
    provider_checksum_token, provider_entity_tag, provider_created_token,
    provider_updated_token, observation_tokens_sha256,
    canonical_observation_sha256, observation_schema_version,
    observation_policy_version, observation_deadline_at, observed_at,
    created_at, updated_at
  ) values (
    storage_observation_id, p_tenant_id, p_tenant_id, object_binding_id,
    'observed', 'exact_key_point_observation',
    'provider-object-' || p_case_key, extensions.gen_random_uuid(), 1234,
    'image/jpeg', 'generation-' || p_case_key, 'version-' || p_case_key,
    'opaque-checksum-' || p_case_key, 'opaque-etag-' || p_case_key,
    'created-token-' || p_case_key, 'updated-token-' || p_case_key,
    pg_temp.t036_sha256(p_case_key || ':tokens:v1'),
    pg_temp.t036_sha256(p_case_key || ':observation:v1'),
    1, 't036-test-v1', fixture_now + interval '1 hour', fixture_now,
    fixture_now, fixture_now
  );

  insert into veroxa_private.durable_intake_upload_sessions_v1 (
    id, tenant_id, restaurant_id, actor_id, upload_intent_id,
    object_binding_id, state, state_version, last_transition_id,
    storage_observation_id, active_recovery_binding_id,
    transfer_expires_at, client_retry_expires_at, state_entered_at,
    contract_version, schema_version, policy_version,
    canonical_state_sha256, created_at, updated_at
  ) values (
    upload_session_id, p_tenant_id, p_tenant_id, p_actor_id,
    upload_intent_id, object_binding_id, current_state, current_state_version,
    current_transition_id, storage_observation_id,
    case when uses_recovery then recovery_binding_id else null end,
    fixture_now + interval '1 hour', fixture_now + interval '2 hours',
    fixture_now, 1, 1, 't036-test-v1',
    pg_temp.t036_sha256(
      p_case_key || ':' || current_state || ':' || current_state_version::text
    ),
    fixture_now, fixture_now
  );

  insert into veroxa_private.durable_intake_upload_state_transitions_v1 (
    id, tenant_id, restaurant_id, upload_session_id, prior_transition_id,
    from_state, to_state, expected_state_version, result_state_version,
    transition_operation_id, actor_id, actor_authority_class, reason_code,
    safe_correlation_id, storage_observation_id, recovery_binding_id,
    evidence_snapshot_sha256, contract_version, schema_version,
    policy_version, server_recorded_at
  ) values
    (
      reservation_transition_id, p_tenant_id, p_tenant_id, upload_session_id,
      null, null, 'reserved', 0, 1, extensions.gen_random_uuid(), p_actor_id,
      'authenticated_restaurant_user', 'reservation_created',
      safe_correlation_id, null, null,
      pg_temp.t036_sha256(p_case_key || ':transition:1'),
      1, 1, 't036-test-v1', fixture_now
    ),
    (
      stored_transition_id, p_tenant_id, p_tenant_id, upload_session_id,
      reservation_transition_id, 'reserved', 'stored_pending_intake', 1, 2,
      extensions.gen_random_uuid(), p_actor_id,
      'authenticated_restaurant_user', 'exact_generation_observed',
      safe_correlation_id, storage_observation_id, null,
      pg_temp.t036_sha256(p_case_key || ':transition:2'),
      1, 1, 't036-test-v1', fixture_now
    );

  if uses_recovery then
    insert into veroxa_private.durable_intake_correlation_roots_v1 (
      id, tenant_id, restaurant_id, upload_intent_id, upload_session_id,
      object_binding_id, storage_observation_id, root_schema_version,
      canonical_root_sha256, created_at, external_write_allowed
    ) values (
      recovery_correlation_root_id, p_tenant_id, p_tenant_id,
      upload_intent_id, upload_session_id, object_binding_id,
      storage_observation_id, 1,
      pg_temp.t036_sha256(p_case_key || ':recovery-root:v1'),
      fixture_now, false
    );

    insert into veroxa_private.durable_intake_recovery_claims_v1 (
      id, tenant_id, restaurant_id, correlation_root_id, claim_kind, subject_id,
      semantic_claim_key, evidence_snapshot_sha256, state, claim_token,
      fence_version, lease_expires_at, attempt_count, created_at, updated_at
    ) values (
      recovery_claim_id, p_tenant_id, p_tenant_id,
      recovery_correlation_root_id,
      'registration_reconciliation', upload_session_id,
      't036-recovery-' || pg_catalog.substr(
        pg_temp.t036_sha256(p_case_key || ':recovery'), 1, 32
      ),
      pg_temp.t036_sha256(p_case_key || ':recovery:evidence'),
      'claimed', extensions.gen_random_uuid(),
      case when p_recovery_fence_mismatch then 2 else 1 end,
      fixture_now + interval '10 minutes', 1, fixture_now, fixture_now
    );

    insert into veroxa_private.durable_intake_upload_recovery_bindings_v1 (
      id, tenant_id, restaurant_id, upload_session_id, recovery_claim_id,
      correlation_root_id, claim_kind, expected_state_version,
      claim_fence_version,
      binding_operation_id, binding_schema_version, binding_policy_version,
      canonical_binding_sha256, created_at
    ) values (
      recovery_binding_id, p_tenant_id, p_tenant_id, upload_session_id,
      recovery_claim_id,
      case when p_recovery_wrong_root then (
        select root_record.id
        from veroxa_private.durable_intake_correlation_roots_v1 root_record
        join pg_temp.t036_registration_cases prior_case
          on prior_case.upload_session_id = root_record.upload_session_id
        where prior_case.case_key = 'success-a'
      ) else recovery_correlation_root_id end,
      'registration_reconciliation', 2, 1,
      registration_operation_id, 1, 't036-test-v1',
      pg_temp.t036_sha256(p_case_key || ':recovery-binding:v1'), fixture_now
    );

    insert into veroxa_private.durable_intake_upload_state_transitions_v1 (
      id, tenant_id, restaurant_id, upload_session_id, prior_transition_id,
      from_state, to_state, expected_state_version, result_state_version,
      transition_operation_id, actor_authority_class, reason_code,
      safe_correlation_id, storage_observation_id, recovery_binding_id,
      evidence_snapshot_sha256, contract_version, schema_version,
      policy_version, server_recorded_at
    ) values (
      reconciling_transition_id, p_tenant_id, p_tenant_id, upload_session_id,
      stored_transition_id, 'stored_pending_intake', 'reconciling', 2, 3,
      extensions.gen_random_uuid(), 'internal_recovery_worker',
      'registration_reconciliation_claimed', safe_correlation_id,
      storage_observation_id, recovery_binding_id,
      pg_temp.t036_sha256(p_case_key || ':transition:3'),
      1, 1, 't036-test-v1', fixture_now
    );
  end if;

  -- The decision is inserted first; its admission FK is deferred. Its trigger
  -- server-owns the capability and canonical hashes returned into the exact
  -- immutable admission snapshot inserted immediately afterward.
  if p_eligibility_mode <> 'missing' then
    insert into veroxa_private.durable_intake_registration_eligibility_decisions_v1 as inserted_decision (
      id, tenant_id, restaurant_id, actor_id, registration_admission_id,
      auth_session_id, auth_session_aal, auth_session_method_sha256,
      auth_session_issued_at, auth_session_expires_at,
      registration_operation_id, upload_intent_id, upload_session_id,
      object_binding_id, storage_observation_id, decision_key,
      decision_version, supersedes_decision_id, authority_membership_id,
      authority_membership_updated_at, authority_restaurant_updated_at,
      authority_profile_updated_at, authority_snapshot_sha256,
      capability_binding_sha256,
      release_id, environment, cohort_key, workflow_graph_id,
      workflow_version, rollout_control_version, authorization_rule_version,
      quota_policy_version, evaluated_scopes, quota_reservation_id,
      quota_reservation_units, rollout_enabled, emergency_stop_active,
      authorization_result, quota_result, eligibility_result,
      decision_schema_version, decision_policy_version, evaluated_at,
      expires_at, canonical_decision_sha256, external_action_allowed,
      provider_execution_allowed, deletion_allowed
    ) values (
      eligibility_decision_id, p_tenant_id, p_tenant_id, p_actor_id,
      registration_admission_id, registration_auth_session_id,
      registration_auth_session_aal,
      registration_auth_session_method_sha256,
      registration_auth_session_issued_at,
      registration_auth_session_expires_at, registration_operation_id,
      upload_intent_id,
      upload_session_id, object_binding_id, storage_observation_id,
      eligibility_decision_key, 1, null, authority_membership_id,
      authority_membership_updated_at, authority_restaurant_updated_at,
      authority_profile_updated_at, authority_snapshot_sha256,
      eligibility_capability_sha256,
      'veroxa-durable-intake-general-v1', 'test',
      'restaurant-general-fixture', 'durable-intake-processing-v1',
      't036-test-v1', 't036-general-rollout-v1',
      't036-general-authorization-v1', 't036-general-quota-v1',
      '["durable_intake_registration","restaurant_media_intake"]'::jsonb,
      extensions.gen_random_uuid(), 1,
      p_eligibility_mode <> 'disabled',
      p_eligibility_mode = 'emergency_stop',
      'allowed',
      case when p_eligibility_mode = 'quota_exhausted'
        then 'blocked' else 'allowed' end,
      case when p_eligibility_mode in (
        'disabled', 'emergency_stop', 'quota_exhausted'
      ) then 'blocked' else 'allowed' end,
      1, 't036-general-eligibility-policy-v1', fixture_now,
      least(
        case when p_eligibility_mode = 'stale'
          then fixture_now + interval '5 seconds'
          else fixture_now + interval '4 minutes' end,
        registration_auth_session_expires_at - interval '1 second'
      ),
      eligibility_decision_sha256, false, false, false
    )
    returning inserted_decision.capability_binding_sha256,
      inserted_decision.canonical_decision_sha256,
      inserted_decision.authority_snapshot_sha256
    into eligibility_capability_sha256, eligibility_decision_sha256,
      authority_snapshot_sha256;

    if p_eligibility_mode = 'superseded' then
      insert into veroxa_private.durable_intake_registration_eligibility_decisions_v1 (
        id, tenant_id, restaurant_id, actor_id, registration_admission_id,
        auth_session_id, auth_session_aal, auth_session_method_sha256,
        auth_session_issued_at, auth_session_expires_at,
        registration_operation_id, upload_intent_id, upload_session_id,
        object_binding_id, storage_observation_id, decision_key,
        decision_version, supersedes_decision_id, authority_membership_id,
        authority_membership_updated_at, authority_restaurant_updated_at,
        authority_profile_updated_at, authority_snapshot_sha256,
        capability_binding_sha256,
        release_id, environment, cohort_key, workflow_graph_id,
        workflow_version, rollout_control_version, authorization_rule_version,
        quota_policy_version, evaluated_scopes, quota_reservation_id,
        quota_reservation_units, rollout_enabled, emergency_stop_active,
        authorization_result, quota_result, eligibility_result,
        decision_schema_version, decision_policy_version, evaluated_at,
        expires_at, canonical_decision_sha256
      ) values (
        eligibility_successor_id, p_tenant_id, p_tenant_id, p_actor_id,
        registration_admission_id, registration_auth_session_id,
        registration_auth_session_aal,
        registration_auth_session_method_sha256,
        registration_auth_session_issued_at,
        registration_auth_session_expires_at, registration_operation_id,
        upload_intent_id,
        upload_session_id, object_binding_id, storage_observation_id,
        eligibility_decision_key, 2, eligibility_decision_id,
        authority_membership_id, authority_membership_updated_at,
        authority_restaurant_updated_at, authority_profile_updated_at,
        authority_snapshot_sha256, eligibility_capability_sha256,
        'veroxa-durable-intake-general-v1',
        'test', 'restaurant-general-fixture',
        'durable-intake-processing-v1', 't036-test-v1',
        't036-general-rollout-v1', 't036-general-authorization-v1',
        't036-general-quota-v1',
        '["durable_intake_registration","restaurant_media_intake"]'::jsonb,
        extensions.gen_random_uuid(), 1, false, true,
        'allowed', 'allowed', 'blocked', 1,
        't036-general-eligibility-policy-v1', fixture_now,
        least(
          fixture_now + interval '4 minutes',
          registration_auth_session_expires_at - interval '1 second'
        ),
        pg_temp.t036_sha256(p_case_key || ':eligibility-decision:v2')
      );
    end if;
  end if;

  insert into veroxa_private.durable_intake_registration_admissions_v1 (
    id, tenant_id, restaurant_id, actor_id, auth_session_id,
    auth_session_aal, auth_session_method_sha256,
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
    association_target_type, association_target_id,
    association_target_version, association_truth_snapshot_id,
    association_truth_snapshot_sha256, association_protected_context,
    association_schema_version, association_policy_version,
    workflow_graph_id, workflow_version, job_stage_contract_version,
    job_priority_class, job_max_attempts,
    receipt_schema_version, receipt_policy_version, event_schema_version,
    admission_schema_version, admission_policy_version, admission_expires_at,
    canonical_admission_sha256, eligibility_decision_id,
    eligibility_decision_version, eligibility_decision_sha256,
    eligibility_capability_binding_sha256,
    eligibility_rollout_control_version,
    eligibility_authorization_rule_version,
    eligibility_quota_policy_version, authority_membership_id,
    authority_membership_updated_at, authority_restaurant_updated_at,
    authority_profile_updated_at, authority_snapshot_sha256,
    external_action_allowed,
    provider_execution_allowed, deletion_allowed
  ) values (
    registration_admission_id, p_tenant_id, p_tenant_id, p_actor_id,
    registration_auth_session_id, registration_auth_session_aal,
    registration_auth_session_method_sha256,
    registration_auth_session_issued_at,
    registration_auth_session_expires_at,
    'authenticated_restaurant_user', upload_intent_id, upload_session_id,
    object_binding_id, storage_observation_id, upload_intent_request_sha256,
    7, 8, 't036-upload-intent-policy-v7', current_state,
    p_admission_expected_state_version, current_transition_id,
    case when uses_recovery then recovery_binding_id else null end,
    registration_operation_id, registration_request_sha256,
    11, 12, 't036-registration-policy-v11',
    'restaurant_owned', 't036-test-attestation-v1',
    '["storage","technical_verification","safe_transformation","internal_assessment","package_preparation","internal_team_review"]'::jsonb,
    p_rights_restrictions, 'restaurant_attestation',
    't036-rollback-only-fixture',
    'active', 1, 't036-test-v1', null, p_association_mode,
    case when p_association_mode = 'restaurant_supplied_candidate'
      then case when p_truth_mode = 'unsupported_type'
        then 'unsupported_truth_type' else 'restaurant_truth_field' end
      else null end,
    case when p_association_mode = 'restaurant_supplied_candidate'
      then association_target_id else null end,
    case when p_association_mode = 'restaurant_supplied_candidate'
      then case when p_truth_mode = 'wrong_target_version'
        then pg_temp.t036_sha256(p_case_key || ':wrong-target-version')
        else association_target_version end
      else null end,
    case when p_association_mode = 'restaurant_supplied_candidate'
      then case when p_truth_mode = 'snapshot_id_drift'
        then extensions.gen_random_uuid() else association_truth_snapshot_id end
      else null end,
    case when p_association_mode = 'restaurant_supplied_candidate'
      then case when p_truth_mode = 'snapshot_hash_drift'
        then pg_temp.t036_sha256(p_case_key || ':wrong-truth-snapshot')
        else association_truth_snapshot_sha256 end
      else null end,
    p_association_protected_context, 1, 't036-test-v1',
    'durable-intake-processing-v1', 't036-test-v1',
    p_job_stage_contract_version, p_job_priority_class, 5,
    1, 't036-test-v1', 1, 1, 't036-test-v1',
    fixture_now + p_admission_ttl,
    pg_temp.t036_sha256(p_case_key || ':caller-supplied-ignored-hash'),
    eligibility_decision_id,
    case when p_eligibility_mode = 'version_mismatch' then 2 else 1 end,
    eligibility_decision_sha256, eligibility_capability_sha256,
    't036-general-rollout-v1', 't036-general-authorization-v1',
    't036-general-quota-v1', authority_membership_id,
    authority_membership_updated_at, authority_restaurant_updated_at,
    authority_profile_updated_at, authority_snapshot_sha256,
    false, false, false
  );

  insert into pg_temp.t036_registration_cases (
    case_key, tenant_id, actor_id, upload_intent_id, upload_session_id,
    object_binding_id, storage_observation_id, registration_admission_id,
    registration_operation_id, registration_request_sha256,
    initial_state, initial_state_version
  ) values (
    p_case_key, p_tenant_id, p_actor_id, upload_intent_id, upload_session_id,
    object_binding_id, storage_observation_id, registration_admission_id,
    registration_operation_id, registration_request_sha256,
    current_state, current_state_version
  );

  return registration_admission_id;
end
$function$;

create function pg_temp.t036_capture_sql(statement text)
returns jsonb
language plpgsql
set search_path = pg_catalog
as $function$
begin
  execute statement;
  return pg_catalog.jsonb_build_object('ok', true);
exception when others then
  return pg_catalog.jsonb_build_object(
    'ok', false,
    'sqlstate', sqlstate,
    'message', sqlerrm
  );
end
$function$;

revoke all on function pg_temp.t036_capture_sql(text) from PUBLIC;
grant execute on function pg_temp.t036_capture_sql(text)
to anon, authenticated, service_role;

create function pg_temp.t036_probe_cross_session_transition_v1()
returns jsonb
language plpgsql
set search_path = pg_catalog, pg_temp, veroxa_private
as $function$
begin
  -- Drain valid deferred events inside this exception subtransaction before
  -- changing trigger state. The deliberate FK failure below rolls this mode
  -- change, trigger change, and invalid assignment back together.
  set constraints all immediate;

  execute 'alter table veroxa_private.durable_intake_upload_sessions_v1 disable trigger durable_upload_session_cas_guard_v1';

  update veroxa_private.durable_intake_upload_sessions_v1 target_session
  set last_transition_id = (
    select source_session.last_transition_id
    from veroxa_private.durable_intake_upload_sessions_v1 source_session
    join pg_temp.t036_registration_cases source_case
      on source_case.upload_session_id = source_session.id
    where source_case.case_key = 'expiry-replay-a'
  )
  from pg_temp.t036_registration_cases target_case
  where target_case.case_key = 'success-a'
    and target_session.id = target_case.upload_session_id;

  set constraints durable_upload_session_transition_graph_fk immediate;
  execute 'alter table veroxa_private.durable_intake_upload_sessions_v1 enable trigger durable_upload_session_cas_guard_v1';
  return pg_catalog.jsonb_build_object('ok', true);
exception when others then
  return pg_catalog.jsonb_build_object(
    'ok', false,
    'sqlstate', sqlstate,
    'message', sqlerrm
  );
end
$function$;

create function pg_temp.t036_probe_invalid_fixture_v1(
  p_case_key text,
  p_eligibility_mode text,
  p_intent_deadline_mismatch boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $function$
declare
  captured_result jsonb;
  admission_id uuid;
  request_sha256 text;
begin
  begin
    perform pg_temp.t036_set_auth_context(
      '16000000-0000-4000-8000-000000000361'::uuid
    );
    admission_id := pg_temp.t036_seed_registration_case(
      p_case_key,
      '26000000-0000-4000-8000-000000000361',
      '16000000-0000-4000-8000-000000000361',
      2, false, false, interval '30 minutes', p_eligibility_mode,
      p_intent_deadline_mismatch, false
    );

    if p_intent_deadline_mismatch then
      perform pg_catalog.pg_sleep(5.2);
    end if;

    select test_case.registration_request_sha256
    into strict request_sha256
    from pg_temp.t036_registration_cases test_case
    where test_case.case_key = p_case_key;

    captured_result := pg_temp.t036_call_registration(
      admission_id,
      request_sha256
    );

    raise exception 't036_rollback_invalid_fixture_probe'
      using errcode = 'P0001';
  exception when raise_exception then
    null;
  end;

  return captured_result;
end
$function$;

create function pg_temp.t036_probe_bounded_registration_v1(
  p_case_key text,
  p_boundary_mode text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $function$
declare
  captured_result jsonb;
  admission_id uuid;
  request_sha256 text;
begin
  begin
    perform pg_temp.t036_set_auth_context(
      '16000000-0000-4000-8000-000000000361'::uuid
    );
    admission_id := pg_temp.t036_seed_registration_case(
      p_case_key,
      '26000000-0000-4000-8000-000000000361',
      '16000000-0000-4000-8000-000000000361',
      p_job_stage_contract_version =>
        case when p_boundary_mode = 'unsupported_stage' then 2 else 1 end,
      p_job_priority_class =>
        case when p_boundary_mode = 'unsupported_priority'
          then 'urgent' else 'standard' end,
      p_rights_restrictions =>
        case when p_boundary_mode = 'untyped_rights'
          then '{"untyped":true}'::jsonb else '{}'::jsonb end,
      p_association_protected_context =>
        case when p_boundary_mode = 'untyped_association'
          then '{"untyped":true}'::jsonb else '{}'::jsonb end
    );

    select test_case.registration_request_sha256
    into strict request_sha256
    from pg_temp.t036_registration_cases test_case
    where test_case.case_key = p_case_key;

    captured_result := pg_temp.t036_call_registration(
      admission_id,
      request_sha256
    );

    raise exception 't036_rollback_bounded_registration_probe'
      using errcode = 'V0362';
  exception
    when sqlstate 'V0362' then
      null;
    when others then
      captured_result := pg_catalog.jsonb_build_object(
        'ok', false,
        'sqlstate', sqlstate,
        'message', sqlerrm
      );
  end;

  return captured_result;
end
$function$;

create function pg_temp.t036_probe_wrong_recovery_root_v1()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $function$
declare
  captured_result jsonb;
  admission_id uuid;
  request_sha256 text;
begin
  begin
    perform pg_temp.t036_set_auth_context(
      '16000000-0000-4000-8000-000000000361'::uuid
    );
    admission_id := pg_temp.t036_seed_registration_case(
      'recovery-wrong-root-a',
      '26000000-0000-4000-8000-000000000361',
      '16000000-0000-4000-8000-000000000361',
      3, false, false, interval '30 minutes', 'valid', false, true
    );
    select test_case.registration_request_sha256
    into strict request_sha256
    from pg_temp.t036_registration_cases test_case
    where test_case.case_key = 'recovery-wrong-root-a';
    captured_result := pg_temp.t036_call_registration(
      admission_id,
      request_sha256
    );
    raise exception 't036_rollback_wrong_root_probe'
      using errcode = 'P0001';
  exception when raise_exception then
    null;
  end;
  return captured_result;
end
$function$;

create function pg_temp.t036_probe_truth_case_v1(
  p_case_key text,
  p_truth_mode text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp, veroxa_private
as $function$
declare
  captured_result jsonb;
  admission_id uuid;
  request_sha256 text;
  fixture_graph_count bigint := 0;
  fixture_session_state text;
  fixture_session_version bigint;
  captured_sqlstate text;
  captured_message text;
begin
  begin
    admission_id := pg_temp.t036_seed_registration_case(
      p_case_key,
      '26000000-0000-4000-8000-000000000362',
      '16000000-0000-4000-8000-000000000362',
      2, false, false, interval '30 minutes', 'valid', false, false,
      'restaurant_supplied_candidate', p_truth_mode
    );

    select test_case.registration_request_sha256
    into strict request_sha256
    from pg_temp.t036_registration_cases test_case
    where test_case.case_key = p_case_key;

    captured_result := pg_temp.t036_call_registration(
      admission_id,
      request_sha256
    );

    select pg_catalog.count(*)
    into fixture_graph_count
    from veroxa_private.durable_intakes_v1 intake
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = p_case_key;

    select upload_session.state, upload_session.state_version
    into strict fixture_session_state, fixture_session_version
    from veroxa_private.durable_intake_upload_sessions_v1 upload_session
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = upload_session.id
    where test_case.case_key = p_case_key;

    captured_result := captured_result || pg_catalog.jsonb_build_object(
      'graph_count', fixture_graph_count,
      'session_state', fixture_session_state,
      'session_version', fixture_session_version
    );

    raise exception 't036_rollback_truth_fixture_probe'
      using errcode = 'P0001';
  exception when others then
    get stacked diagnostics
      captured_sqlstate = returned_sqlstate,
      captured_message = message_text;
    if captured_sqlstate <> 'P0001'
      or captured_message <> 't036_rollback_truth_fixture_probe' then
      captured_result := pg_catalog.jsonb_build_object(
        'ok', false,
        'sqlstate', captured_sqlstate,
        'message', captured_message,
        'graph_count', 0
      );
    end if;
  end;

  return captured_result;
end
$function$;

create function pg_temp.t036_probe_deleted_auth_session_replay_v1(
  p_case_key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp, auth
as $function$
declare
  captured_result jsonb;
  admission_id uuid;
  request_sha256 text;
  auth_session_id uuid;
begin
  select
    test_case.registration_admission_id,
    test_case.registration_request_sha256,
    admission.auth_session_id
  into strict admission_id, request_sha256, auth_session_id
  from pg_temp.t036_registration_cases test_case
  join veroxa_private.durable_intake_registration_admissions_v1 admission
    on admission.id = test_case.registration_admission_id
  where test_case.case_key = p_case_key;

  begin
    delete from auth.sessions session_record
    where session_record.id = auth_session_id;

    captured_result := pg_temp.t036_call_registration(
      admission_id,
      request_sha256
    );

    raise exception 't036_rollback_deleted_auth_session_probe'
      using errcode = 'P0001';
  exception when raise_exception then
    null;
  end;

  return captured_result;
end
$function$;

-- These SECURITY DEFINER probes are invoked directly only by the synthetic
-- authenticated test actor. Hardened hosted default ACLs intentionally provide
-- no implicit function execution, so bind each temporary grant explicitly.
revoke all on function pg_temp.t036_probe_invalid_fixture_v1(
  text, text, boolean
) from PUBLIC, anon, service_role;
grant execute on function pg_temp.t036_probe_invalid_fixture_v1(
  text, text, boolean
) to authenticated;

revoke all on function pg_temp.t036_probe_truth_case_v1(text,text)
from PUBLIC, anon, service_role;
grant execute on function pg_temp.t036_probe_truth_case_v1(text,text)
to authenticated;

revoke all on function pg_temp.t036_probe_deleted_auth_session_replay_v1(text)
from PUBLIC, anon, service_role;
grant execute on function pg_temp.t036_probe_deleted_auth_session_replay_v1(text)
to authenticated;

select pg_temp.t036_seed_registration_case(
  'success-a',
  '26000000-0000-4000-8000-000000000361',
  '16000000-0000-4000-8000-000000000361'
);
select pg_temp.t036_seed_registration_case(
  'foreign-b',
  '26000000-0000-4000-8000-000000000362',
  '16000000-0000-4000-8000-000000000362'
);
select pg_temp.t036_seed_registration_case(
  'late-rollback',
  '26000000-0000-4000-8000-000000000363',
  '16000000-0000-4000-8000-000000000363'
);
select pg_temp.t036_seed_registration_case(
  'sanitized-errors',
  '26000000-0000-4000-8000-000000000363',
  '16000000-0000-4000-8000-000000000363'
);
select pg_temp.t036_seed_registration_case(
  'named-constraint-failure',
  '26000000-0000-4000-8000-000000000363',
  '16000000-0000-4000-8000-000000000363'
);
select pg_temp.t036_seed_registration_case(
  'caller-mode-deferred',
  '26000000-0000-4000-8000-000000000361',
  '16000000-0000-4000-8000-000000000361'
);
select pg_temp.t036_seed_registration_case(
  'caller-mode-immediate',
  '26000000-0000-4000-8000-000000000361',
  '16000000-0000-4000-8000-000000000361'
);
select pg_temp.t036_seed_registration_case(
  'authority-drift',
  '26000000-0000-4000-8000-000000000363',
  '16000000-0000-4000-8000-000000000363'
);
select pg_temp.t036_seed_registration_case(
  'stale-a',
  '26000000-0000-4000-8000-000000000361',
  '16000000-0000-4000-8000-000000000361',
  1,
  false
);
select pg_temp.t036_seed_registration_case(
  'recovery-mismatch-a',
  '26000000-0000-4000-8000-000000000361',
  '16000000-0000-4000-8000-000000000361',
  3,
  true
);
select pg_temp.t036_seed_registration_case(
  'recovery-valid-a',
  '26000000-0000-4000-8000-000000000361',
  '16000000-0000-4000-8000-000000000361',
  3,
  false,
  true
);
select pg_temp.t036_seed_registration_case(
  'association-candidate-a',
  '26000000-0000-4000-8000-000000000361',
  '16000000-0000-4000-8000-000000000361',
  2, false, false, interval '30 minutes', 'valid', false, false,
  'restaurant_supplied_candidate'
);

-- The canonical truth row is historical evidence, not a live authority
-- delegation. Make its distinct confirmer inactive before first use; only the
-- registering actor's current Client authority is allowed to gate the RPC.
do $historical_confirmer$
declare
  inactive_status text;
begin
  select enum_value.enumlabel
  into strict inactive_status
  from pg_catalog.pg_enum enum_value
  where enum_value.enumtypid =
    'public.veroxa_account_status_v1'::pg_catalog.regtype
    and enum_value.enumlabel <> 'active'
  order by enum_value.enumsortorder
  limit 1;

  update public.veroxa_restaurant_members membership
  set status = inactive_status::public.veroxa_account_status_v1
  where membership.restaurant_id =
      '26000000-0000-4000-8000-000000000361'::uuid
    and membership.user_id =
      '16000000-0000-4000-8000-000000000364'::uuid;

  update public.veroxa_user_profiles profile
  set status = inactive_status::public.veroxa_account_status_v1
  where profile.user_id =
    '16000000-0000-4000-8000-000000000364'::uuid;
end
$historical_confirmer$;

-- ---------------------------------------------------------------------------
-- Successful atomic commit and safe response projection
-- ---------------------------------------------------------------------------

select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000361',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'success-first',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'success-a';

reset role;

select extensions.diag(
  'success-first captured result: ' || stored_result.result::text
)
from pg_temp.t036_registration_results stored_result
where stored_result.result_key = 'success-first'
  and stored_result.result ->> 'ok' is distinct from 'true';

select is(
  (select result ->> 'ok'
   from pg_temp.t036_registration_results
   where result_key = 'success-first'),
  'true',
  'valid same-tenant registration commits successfully'
);

select is(
  (
    select (
      select pg_catalog.count(*)::integer
      from pg_catalog.jsonb_object_keys(
        result_record.result -> 'result'
      ) safe_result_field
    )
    from pg_temp.t036_registration_results result_record
    where result_record.result_key = 'success-first'
  ),
  5,
  'success exposes exactly the five safe response fields'
);

select ok(
  exists (
    select 1
    from pg_temp.t036_registration_results stored_result
    where stored_result.result_key = 'success-first'
      and stored_result.result #>> '{result,semantic_result}' = 'accepted'
      and stored_result.result #>> '{result,digest_verification_state}' =
        'pending_async_verification'
      and (stored_result.result #>> '{result,receipt_handle}')::uuid is not null
      and (stored_result.result #>> '{result,intake_handle}')::uuid is not null
      and (stored_result.result #>> '{result,correlation_handle}')::uuid is not null
  )
  and exists (
    select 1
    from pg_temp.t036_registration_cases test_case
    join veroxa_private.durable_intake_registration_admissions_v1 admission
      on admission.id = test_case.registration_admission_id
    join veroxa_private.durable_intake_upload_intents_v1 upload_intent
      on upload_intent.id = admission.upload_intent_id
     and upload_intent.tenant_id = admission.tenant_id
     and upload_intent.restaurant_id = admission.restaurant_id
    join veroxa_private.durable_intake_registration_eligibility_decisions_v1 eligibility
      on eligibility.id = admission.eligibility_decision_id
     and eligibility.decision_version = admission.eligibility_decision_version
     and eligibility.auth_session_id = admission.auth_session_id
     and eligibility.auth_session_aal = admission.auth_session_aal
     and eligibility.auth_session_method_sha256 =
       admission.auth_session_method_sha256
     and eligibility.auth_session_issued_at = admission.auth_session_issued_at
     and eligibility.auth_session_expires_at =
       admission.auth_session_expires_at
     and eligibility.authority_membership_id =
       admission.authority_membership_id
     and eligibility.authority_snapshot_sha256 =
       admission.authority_snapshot_sha256
    join public.veroxa_restaurant_members membership
      on membership.id = admission.authority_membership_id
     and membership.restaurant_id = admission.restaurant_id
     and membership.user_id = admission.actor_id
    join public.veroxa_restaurants restaurant
      on restaurant.id = admission.restaurant_id
    join public.veroxa_user_profiles profile
      on profile.user_id = admission.actor_id
    join pg_temp.t036_auth_contexts auth_context
      on auth_context.actor_id = admission.actor_id
     and auth_context.auth_session_id = admission.auth_session_id
     and auth_context.auth_session_aal = admission.auth_session_aal
     and auth_context.auth_session_method_sha256 =
       admission.auth_session_method_sha256
     and auth_context.auth_session_issued_at = admission.auth_session_issued_at
     and auth_context.auth_session_expires_at =
       admission.auth_session_expires_at
    join auth.sessions auth_session
      on auth_session.id = admission.auth_session_id
     and auth_session.user_id = admission.actor_id
    where test_case.case_key = 'success-a'
      and admission.expected_upload_intent_request_sha256 =
        upload_intent.request_sha256
      and admission.expected_upload_intent_contract_version =
        upload_intent.contract_version
      and admission.expected_upload_intent_schema_version =
        upload_intent.schema_version
      and admission.expected_upload_intent_policy_version =
        upload_intent.policy_version
      and admission.registration_request_sha256 <>
        admission.expected_upload_intent_request_sha256
      and admission.registration_contract_version <>
        admission.expected_upload_intent_contract_version
      and admission.registration_schema_version <>
        admission.expected_upload_intent_schema_version
      and admission.registration_policy_version <>
        admission.expected_upload_intent_policy_version
      and admission.authority_membership_updated_at = membership.updated_at
      and admission.authority_restaurant_updated_at = restaurant.updated_at
      and admission.authority_profile_updated_at = profile.updated_at
      and admission.authority_snapshot_sha256 =
        veroxa_private.durable_intake_authority_sha256_v1(
          admission.restaurant_id,
          admission.actor_id,
          admission.authority_membership_id,
          membership.updated_at,
          restaurant.updated_at,
          profile.updated_at,
          'client'::public.veroxa_role_v1
        )
      and (
        pg_catalog.to_jsonb(auth_session) ->> 'not_after' is null
        or (pg_catalog.to_jsonb(auth_session) ->> 'not_after')::timestamptz >
          pg_catalog.clock_timestamp()
      )
  ),
  'success keeps intent, auth-session, registration, and authority snapshots exact'
);

select ok(
  (
    select pg_catalog.count(*)
    from veroxa_private.durable_intakes_v1 intake
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'success-a'
  ) = 1
  and (
    select pg_catalog.count(*)
    from veroxa_private.durable_intake_rights_instructions_v1 rights_record
    join pg_temp.t036_registration_cases test_case
      on test_case.object_binding_id = rights_record.object_binding_id
    where test_case.case_key = 'success-a'
  ) = 1
  and (
    select pg_catalog.count(*)
    from veroxa_private.durable_intake_association_instructions_v1 association
    join pg_temp.t036_registration_cases test_case
      on test_case.object_binding_id = association.object_binding_id
    where test_case.case_key = 'success-a'
  ) = 1
  and (
    select pg_catalog.count(*)
    from veroxa_private.durable_intake_correlation_roots_v1 root_record
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = root_record.upload_session_id
    where test_case.case_key = 'success-a'
  ) = 1
  and (
    select pg_catalog.count(*)
    from veroxa_private.durable_intake_processing_jobs_v1 job
    join veroxa_private.durable_intakes_v1 intake
      on intake.id = job.intake_id
     and intake.tenant_id = job.tenant_id
     and intake.restaurant_id = job.restaurant_id
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'success-a'
  ) = 1
  and (
    select pg_catalog.count(*)
    from veroxa_private.durable_intake_receipts_v1 receipt
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = receipt.upload_session_id
    where test_case.case_key = 'success-a'
  ) = 1,
  'one transaction creates exactly one complete rights/association/root/intake/job/receipt graph'
);

select ok(
  exists (
    select 1
    from veroxa_private.durable_intake_receipts_v1 receipt
    join veroxa_private.durable_intakes_v1 intake
      on intake.id = receipt.intake_id
     and intake.upload_intent_id = receipt.upload_intent_id
     and intake.upload_session_id = receipt.upload_session_id
     and intake.object_binding_id = receipt.object_binding_id
     and intake.storage_observation_id = receipt.storage_observation_id
     and intake.rights_instruction_id = receipt.rights_instruction_id
     and intake.association_instruction_id = receipt.association_instruction_id
     and intake.correlation_root_id = receipt.correlation_root_id
     and intake.tenant_id = receipt.tenant_id
     and intake.restaurant_id = receipt.restaurant_id
    join veroxa_private.durable_intake_processing_jobs_v1 job
      on job.id = receipt.processing_job_id
     and job.initial_receipt_id = receipt.id
     and job.intake_id = receipt.intake_id
     and job.object_binding_id = receipt.object_binding_id
     and job.rights_instruction_id = receipt.rights_instruction_id
     and job.association_instruction_id = receipt.association_instruction_id
     and job.correlation_root_id = receipt.correlation_root_id
     and job.tenant_id = receipt.tenant_id
     and job.restaurant_id = receipt.restaurant_id
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = receipt.upload_session_id
    where test_case.case_key = 'success-a'
  ),
  'the accepted receipt, intake, and initial job agree on the exact graph'
);

select ok(
  exists (
    select 1
    from pg_temp.t036_registration_cases test_case
    join veroxa_private.durable_intake_registration_admissions_v1 admission
      on admission.id = test_case.registration_admission_id
    join veroxa_private.durable_intake_registration_eligibility_decisions_v1 eligibility
      on eligibility.id = admission.eligibility_decision_id
     and eligibility.decision_version = admission.eligibility_decision_version
     and eligibility.canonical_decision_sha256 =
       admission.eligibility_decision_sha256
     and eligibility.capability_binding_sha256 =
       admission.eligibility_capability_binding_sha256
    join veroxa_private.durable_intakes_v1 intake
      on intake.registration_admission_id = admission.id
     and intake.registration_auth_session_id = admission.auth_session_id
     and intake.registration_auth_session_aal = admission.auth_session_aal
     and intake.registration_auth_session_method_sha256 =
       admission.auth_session_method_sha256
     and intake.registration_auth_session_issued_at =
       admission.auth_session_issued_at
     and intake.registration_auth_session_expires_at =
       admission.auth_session_expires_at
     and intake.tenant_id = admission.tenant_id
     and intake.restaurant_id = admission.restaurant_id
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
    join veroxa_private.durable_intake_object_bindings_v1 binding
      on binding.id = intake.object_binding_id
     and binding.tenant_id = intake.tenant_id
     and binding.restaurant_id = intake.restaurant_id
    join veroxa_private.durable_intake_storage_observations_v1 observation
      on observation.id = intake.storage_observation_id
     and observation.tenant_id = intake.tenant_id
     and observation.restaurant_id = intake.restaurant_id
    join veroxa_private.durable_intake_rights_instructions_v1 rights_record
      on rights_record.id = intake.rights_instruction_id
     and rights_record.tenant_id = intake.tenant_id
     and rights_record.restaurant_id = intake.restaurant_id
    join veroxa_private.durable_intake_association_instructions_v1 association
      on association.id = intake.association_instruction_id
     and association.tenant_id = intake.tenant_id
     and association.restaurant_id = intake.restaurant_id
    where test_case.case_key = 'success-a'
      and rights_record.restrictions = '{}'::jsonb
      and association.protected_context = '{}'::jsonb
      and job.stage_contract_version =
        admission.job_stage_contract_version
      and job.priority_class = admission.job_priority_class
      and job.input_sha256 =
        veroxa_private.durable_intake_sha256_jsonb_v1(
          pg_catalog.jsonb_build_object(
            'schema', 'veroxa-durable-intake-processing-input-v1',
            'processingJobId', job.id,
            'initialReceiptId', receipt.id,
            'intakeId', intake.id,
            'tenantId', intake.tenant_id,
            'restaurantId', intake.restaurant_id,
            'registrationAdmissionId', admission.id,
            'registrationOperationId', admission.registration_operation_id,
            'registrationRequestSha256', admission.registration_request_sha256,
            'registrationContractVersion', admission.registration_contract_version,
            'registrationSchemaVersion', admission.registration_schema_version,
            'registrationPolicyVersion', admission.registration_policy_version,
            'authSessionId', admission.auth_session_id,
            'authSessionAal', admission.auth_session_aal,
            'authSessionMethodSha256',
              admission.auth_session_method_sha256,
            'authSessionIssuedAt', admission.auth_session_issued_at,
            'authSessionExpiresAt', admission.auth_session_expires_at,
            'registrationEligibilityDecisionId', eligibility.id,
            'registrationEligibilityDecisionVersion', eligibility.decision_version,
            'registrationEligibilityDecisionSha256',
              eligibility.canonical_decision_sha256,
            'registrationEligibilityCapabilityBindingSha256',
              eligibility.capability_binding_sha256,
            'registrationRolloutControlVersion',
              eligibility.rollout_control_version,
            'registrationAuthorizationRuleVersion',
              eligibility.authorization_rule_version,
            'registrationQuotaPolicyVersion', eligibility.quota_policy_version,
            'registrationAuthorityMembershipId',
              admission.authority_membership_id,
            'registrationAuthorityMembershipUpdatedAt',
              admission.authority_membership_updated_at,
            'registrationAuthorityRestaurantUpdatedAt',
              admission.authority_restaurant_updated_at,
            'registrationAuthorityProfileUpdatedAt',
              admission.authority_profile_updated_at,
            'registrationAuthoritySnapshotSha256',
              admission.authority_snapshot_sha256
          ) || pg_catalog.jsonb_build_object(
            'uploadIntentId', intake.upload_intent_id,
            'uploadSessionId', intake.upload_session_id,
            'objectBindingId', binding.id,
            'storedOriginalId', binding.stored_original_id,
            'logicalGenerationId', binding.logical_generation_id,
            'storageObservationId', observation.id,
            'canonicalObservationSha256',
              observation.canonical_observation_sha256,
            'observationTokensSha256', observation.observation_tokens_sha256,
            'observedByteLength', observation.observed_byte_length,
            'observedContentType', observation.observed_content_type,
            'rightsInstructionId', rights_record.id,
            'rightsInstructionSha256', rights_record.canonical_instruction_sha256,
            'associationInstructionId', association.id,
            'associationInstructionSha256',
              association.canonical_instruction_sha256,
            'associationMode', association.association_mode,
            'associationTargetType', association.target_type,
            'associationTargetVersion', association.target_version,
            'associationTruthSnapshotSha256',
              association.truth_snapshot_sha256,
            'associationAuthorizationSha256',
              association.association_authorization_sha256
          ) || pg_catalog.jsonb_build_object(
            'correlationRootId', intake.correlation_root_id,
            'workflowGraphId', job.workflow_graph_id,
            'workflowVersion', job.workflow_version,
            'stageContractVersion', job.stage_contract_version,
            'priorityClass', job.priority_class,
            'rootWorkClass', job.root_work_class,
            'maxAttempts', job.max_attempts,
            'initialState', 'queued',
            'availableAt', job.available_at,
            'attemptCount', job.attempt_count,
            'fenceVersion', job.fence_version,
            'createdAt', job.created_at,
            'updatedAt', job.updated_at,
            'digestEvidenceState', receipt.digest_evidence_state,
            'externalActionAllowed', false,
            'providerExecutionAllowed', false
          )
        )
      and job.job_idempotency_sha256 =
        veroxa_private.durable_intake_sha256_jsonb_v1(
          pg_catalog.jsonb_build_object(
            'schema', 'veroxa-durable-intake-processing-job-key-v1',
            'tenantId', job.tenant_id,
            'restaurantId', job.restaurant_id,
            'registrationOperationId',
              admission.registration_operation_id,
            'initialReceiptId', receipt.id,
            'intakeId', intake.id,
            'workflowGraphId', job.workflow_graph_id,
            'workflowVersion', job.workflow_version,
            'stageContractVersion', job.stage_contract_version,
            'priorityClass', job.priority_class,
            'inputSha256', job.input_sha256
          )
        )
  ),
  'initial job input and idempotency hashes bind full registration and scheduling lineage'
);

select ok(
  exists (
    select 1
    from veroxa_private.durable_intake_receipts_v1 receipt
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = receipt.upload_session_id
    where test_case.case_key = 'success-a'
      and receipt.semantic_result = 'accepted'
      and receipt.digest_evidence_state = 'pending_async_verification'
      and not receipt.external_action_allowed
  )
  and not exists (
    select 1
    from veroxa_private.durable_intake_digest_evidence_v1 digest_evidence
    join veroxa_private.durable_intake_receipts_v1 receipt
      on receipt.id = digest_evidence.receipt_id
     and receipt.tenant_id = digest_evidence.tenant_id
     and receipt.restaurant_id = digest_evidence.restaurant_id
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = receipt.upload_session_id
    where test_case.case_key = 'success-a'
  ),
  'acceptance fixes pending digest state and appends no digest evidence'
);

select ok(
  pg_temp.t036_capture_sql($sql$
    insert into veroxa_private.durable_intake_digest_evidence_v1 (
      id, tenant_id, restaurant_id, receipt_id, intake_id, upload_intent_id,
      upload_session_id, object_binding_id, stored_original_id,
      logical_generation_id, storage_observation_id,
      canonical_observation_sha256, observation_tokens_sha256,
      correlation_root_id, verification_operation_id,
      semantic_verification_sha256, outcome,
      authoritative_full_byte_sha256, computed_byte_length,
      verification_implementation_version, evidence_schema_version,
      verification_policy_version, canonical_evidence_sha256
    )
    select
      extensions.gen_random_uuid(), receipt.tenant_id,
      receipt.restaurant_id, receipt.id, receipt.intake_id,
      receipt.upload_intent_id, receipt.upload_session_id,
      receipt.object_binding_id, binding.stored_original_id,
      binding.logical_generation_id, receipt.storage_observation_id,
      observation.canonical_observation_sha256,
      observation.observation_tokens_sha256, receipt.correlation_root_id,
      extensions.gen_random_uuid(), pg_catalog.repeat('0', 64),
      'mismatch', pg_catalog.repeat('a', 64), null,
      't036-test-verifier-v1', 1, 't036-test-policy-v1',
      pg_catalog.repeat('0', 64)
    from veroxa_private.durable_intake_receipts_v1 receipt
    join veroxa_private.durable_intake_object_bindings_v1 binding
      on binding.id = receipt.object_binding_id
     and binding.tenant_id = receipt.tenant_id
     and binding.restaurant_id = receipt.restaurant_id
    join veroxa_private.durable_intake_storage_observations_v1 observation
      on observation.id = receipt.storage_observation_id
     and observation.object_binding_id = binding.id
     and observation.tenant_id = receipt.tenant_id
     and observation.restaurant_id = receipt.restaurant_id
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = receipt.upload_session_id
    where test_case.case_key = 'success-a'
  $sql$) ->> 'sqlstate' = '23514'
  and pg_temp.t036_capture_sql($sql$
    insert into veroxa_private.durable_intake_digest_evidence_v1 (
      id, tenant_id, restaurant_id, receipt_id, intake_id, upload_intent_id,
      upload_session_id, object_binding_id, stored_original_id,
      logical_generation_id, storage_observation_id,
      canonical_observation_sha256, observation_tokens_sha256,
      correlation_root_id, verification_operation_id,
      semantic_verification_sha256, outcome,
      authoritative_full_byte_sha256, computed_byte_length,
      verification_implementation_version, evidence_schema_version,
      verification_policy_version, canonical_evidence_sha256
    )
    select
      extensions.gen_random_uuid(), receipt.tenant_id,
      receipt.restaurant_id, receipt.id, receipt.intake_id,
      receipt.upload_intent_id, receipt.upload_session_id,
      receipt.object_binding_id, binding.stored_original_id,
      binding.logical_generation_id, receipt.storage_observation_id,
      observation.canonical_observation_sha256,
      observation.observation_tokens_sha256, receipt.correlation_root_id,
      extensions.gen_random_uuid(), pg_catalog.repeat('0', 64),
      'mismatch', null, 1234,
      't036-test-verifier-v1', 1, 't036-test-policy-v1',
      pg_catalog.repeat('0', 64)
    from veroxa_private.durable_intake_receipts_v1 receipt
    join veroxa_private.durable_intake_object_bindings_v1 binding
      on binding.id = receipt.object_binding_id
     and binding.tenant_id = receipt.tenant_id
     and binding.restaurant_id = receipt.restaurant_id
    join veroxa_private.durable_intake_storage_observations_v1 observation
      on observation.id = receipt.storage_observation_id
     and observation.object_binding_id = binding.id
     and observation.tenant_id = receipt.tenant_id
     and observation.restaurant_id = receipt.restaurant_id
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = receipt.upload_session_id
    where test_case.case_key = 'success-a'
  $sql$) ->> 'sqlstate' = '23514',
  'mismatch digest evidence rejects either one-sided hash/length pair'
);

select ok(
  exists (
    select 1
    from veroxa_private.durable_intake_processing_jobs_v1 job
    join veroxa_private.durable_intakes_v1 intake
      on intake.id = job.intake_id
     and intake.tenant_id = job.tenant_id
     and intake.restaurant_id = job.restaurant_id
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'success-a'
      and job.state = 'queued'
      and job.stage_contract_version = 1
      and job.priority_class = 'standard'
      and job.attempt_count = 0
      and job.fence_version = 0
      and job.claim_token is null
      and job.lease_expires_at is null
      and not job.external_action_allowed
      and not job.provider_execution_allowed
  ),
  'the standard version-1 queued job grants no provider or external execution authority'
);

insert into pg_temp.t036_registration_results (result_key, result)
values
  ('bounded-stage', pg_temp.t036_probe_bounded_registration_v1(
    'bounded-stage-a', 'unsupported_stage')),
  ('bounded-priority', pg_temp.t036_probe_bounded_registration_v1(
    'bounded-priority-a', 'unsupported_priority')),
  ('bounded-rights', pg_temp.t036_probe_bounded_registration_v1(
    'bounded-rights-a', 'untyped_rights')),
  ('bounded-association', pg_temp.t036_probe_bounded_registration_v1(
    'bounded-association-a', 'untyped_association'));

select ok(
  (
    select result ->> 'sqlstate' = '22023'
      and result ->> 'message' = 'durable_intake_registration_ineligible'
    from pg_temp.t036_registration_results
    where result_key = 'bounded-stage'
  )
  and (
    select pg_catalog.count(*)
    from pg_temp.t036_registration_results
    where result_key in (
      'bounded-priority', 'bounded-rights', 'bounded-association'
    )
      and result ->> 'sqlstate' = '23514'
  ) = 3
  and not exists (
    select 1
    from pg_temp.t036_registration_cases test_case
    where test_case.case_key like 'bounded-%'
  ),
  'unsupported stage, priority, rights, and association extensions fail closed before graph creation'
);

select ok(
  exists (
    select 1
    from veroxa_private.durable_intake_upload_sessions_v1 upload_session
    join veroxa_private.durable_intake_upload_state_transitions_v1 transition
      on transition.id = upload_session.last_transition_id
     and transition.upload_session_id = upload_session.id
     and transition.tenant_id = upload_session.tenant_id
     and transition.restaurant_id = upload_session.restaurant_id
     and transition.to_state = upload_session.state
     and transition.result_state_version = upload_session.state_version
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = upload_session.id
    where test_case.case_key = 'success-a'
      and upload_session.state = 'accepted'
      and upload_session.state_version = 3
      and transition.from_state = 'stored_pending_intake'
      and transition.expected_state_version = 2
      and upload_session.accepted_receipt_id is not null
      and upload_session.accepted_intake_id is not null
      and upload_session.accepted_correlation_root_id is not null
  ),
  'the same commit performs the exact version-2 to accepted version-3 CAS'
);

select ok(
  exists (
    select 1
    from pg_temp.t036_registration_cases test_case
    join veroxa_private.durable_intake_registration_admissions_v1 admission
      on admission.id = test_case.registration_admission_id
    join veroxa_private.durable_intakes_v1 intake
      on intake.registration_admission_id = admission.id
     and intake.upload_session_id = test_case.upload_session_id
     and intake.tenant_id = admission.tenant_id
     and intake.restaurant_id = admission.restaurant_id
    join veroxa_private.durable_intake_correlation_roots_v1 root_record
      on root_record.id = intake.correlation_root_id
     and root_record.upload_session_id = intake.upload_session_id
     and root_record.tenant_id = intake.tenant_id
     and root_record.restaurant_id = intake.restaurant_id
    join veroxa_private.durable_intake_receipts_v1 receipt
      on receipt.intake_id = intake.id
     and receipt.correlation_root_id = root_record.id
     and receipt.tenant_id = intake.tenant_id
     and receipt.restaurant_id = intake.restaurant_id
    join veroxa_private.durable_intake_processing_jobs_v1 job
      on job.id = receipt.processing_job_id
     and job.initial_receipt_id = receipt.id
     and job.intake_id = intake.id
     and job.correlation_root_id = root_record.id
     and job.tenant_id = intake.tenant_id
     and job.restaurant_id = intake.restaurant_id
    join veroxa_private.durable_intake_rights_instructions_v1 rights_record
      on rights_record.id = intake.rights_instruction_id
     and rights_record.tenant_id = intake.tenant_id
     and rights_record.restaurant_id = intake.restaurant_id
    join veroxa_private.durable_intake_association_instructions_v1 association
      on association.id = intake.association_instruction_id
     and association.tenant_id = intake.tenant_id
     and association.restaurant_id = intake.restaurant_id
    join veroxa_private.durable_intake_audit_events_v1 accepted_event
      on accepted_event.correlation_root_id = root_record.id
     and accepted_event.event_type = 'durable_intake.accepted.v1'
     and accepted_event.tenant_id = intake.tenant_id
     and accepted_event.restaurant_id = intake.restaurant_id
    join veroxa_private.durable_intake_audit_events_v1 rights_event
      on rights_event.correlation_root_id = root_record.id
     and rights_event.event_type =
       'durable_intake.rights_instruction_created.v1'
     and rights_event.tenant_id = intake.tenant_id
     and rights_event.restaurant_id = intake.restaurant_id
    join veroxa_private.durable_intake_audit_events_v1 association_event
      on association_event.correlation_root_id = root_record.id
     and association_event.event_type =
       'durable_intake.restaurant_association_left_neutral.v1'
     and association_event.tenant_id = intake.tenant_id
     and association_event.restaurant_id = intake.restaurant_id
    join veroxa_private.durable_intake_audit_events_v1 receipt_event
      on receipt_event.correlation_root_id = root_record.id
     and receipt_event.event_type =
       'durable_intake.ingestion_receipt_committed.v1'
     and receipt_event.tenant_id = intake.tenant_id
     and receipt_event.restaurant_id = intake.restaurant_id
    join veroxa_private.durable_intake_audit_events_v1 job_event
      on job_event.correlation_root_id = root_record.id
     and job_event.event_type =
       'durable_intake.processing_job_enqueued.v1'
     and job_event.tenant_id = intake.tenant_id
     and job_event.restaurant_id = intake.restaurant_id
    where test_case.case_key = 'success-a'
      and accepted_event.subject_kind = 'durable_intake'
      and accepted_event.subject_id = intake.id
      and accepted_event.aggregate_kind =
        'durable_intake_upload_session'
      and accepted_event.aggregate_id = intake.upload_session_id
      and accepted_event.aggregate_sequence = 3
      and accepted_event.causation_event_id is null
      and accepted_event.parent_event_id is null
      and accepted_event.after_state = 'accepted'
      and accepted_event.outcome_class = 'accepted'
      and accepted_event.reason_class = 'atomic_registration'
      and accepted_event.actor_id = admission.actor_id
      and rights_event.subject_kind =
        'durable_intake_rights_instruction'
      and rights_event.subject_id = rights_record.id
      and rights_event.aggregate_kind =
        'durable_intake_rights_instruction'
      and rights_event.aggregate_id = rights_record.id
      and rights_event.aggregate_sequence = 1
      and rights_event.causation_event_id is null
      and rights_event.parent_event_id = accepted_event.id
      and rights_event.before_state is null
      and rights_event.after_state = rights_record.state
      and rights_event.outcome_class = 'created'
      and rights_event.reason_class = 'atomic_registration'
      and rights_event.actor_id = admission.actor_id
      and association_event.subject_kind =
        'durable_intake_association_instruction'
      and association_event.subject_id = association.id
      and association_event.aggregate_kind =
        'durable_intake_association_instruction'
      and association_event.aggregate_id = association.id
      and association_event.aggregate_sequence = 1
      and association_event.causation_event_id is null
      and association_event.parent_event_id = accepted_event.id
      and association_event.before_state is null
      and association_event.after_state = 'active_unassociated'
      and association_event.outcome_class = 'left_neutral'
      and association_event.reason_class = 'atomic_registration'
      and association_event.actor_id = admission.actor_id
      and receipt_event.subject_kind = 'durable_intake_receipt'
      and receipt_event.subject_id = receipt.id
      and receipt_event.aggregate_kind = 'durable_intake_receipt'
      and receipt_event.aggregate_id = receipt.id
      and receipt_event.aggregate_sequence = 1
      and receipt_event.causation_event_id = accepted_event.id
      and receipt_event.parent_event_id = accepted_event.id
      and receipt_event.before_state is null
      and receipt_event.after_state = 'committed'
      and receipt_event.outcome_class = 'committed'
      and receipt_event.reason_class = 'atomic_registration'
      and receipt_event.actor_id = admission.actor_id
      and job_event.subject_kind = 'durable_intake_processing_job'
      and job_event.subject_id = job.id
      and job_event.aggregate_kind = 'durable_intake_processing_job'
      and job_event.aggregate_id = job.id
      and job_event.aggregate_sequence = 1
      and job_event.causation_event_id = accepted_event.id
      and job_event.parent_event_id = accepted_event.id
      and job_event.before_state is null
      and job_event.after_state = 'queued'
      and job_event.outcome_class = 'enqueued'
      and job_event.reason_class = 'atomic_registration'
      and job_event.actor_id = admission.actor_id
      and accepted_event.semantic_event_key =
        'durable-intake-accepted:' ||
          admission.registration_operation_id::text
      and rights_event.semantic_event_key =
        'durable-intake-rights-instruction-created:' ||
          admission.registration_operation_id::text
      and association_event.semantic_event_key =
        'durable-intake-restaurant-association-left-neutral:' ||
          admission.registration_operation_id::text
      and receipt_event.semantic_event_key =
        'durable-intake-receipt-committed:' ||
          admission.registration_operation_id::text
      and job_event.semantic_event_key =
        'durable-intake-job-enqueued:' ||
          admission.registration_operation_id::text
      and rights_event.canonical_event_sha256 =
        veroxa_private.durable_intake_sha256_jsonb_v1(
          pg_catalog.jsonb_build_object(
            'schema', 'veroxa-durable-intake-audit-event-v1',
            'id', rights_event.id,
            'tenantId', rights_event.tenant_id,
            'restaurantId', rights_event.restaurant_id,
            'correlationRootId', rights_event.correlation_root_id,
            'subjectKind', rights_event.subject_kind,
            'subjectId', rights_event.subject_id,
            'aggregateKind', rights_event.aggregate_kind,
            'aggregateId', rights_event.aggregate_id,
            'aggregateSequence', rights_event.aggregate_sequence,
            'eventType', rights_event.event_type,
            'eventSchemaVersion', rights_event.event_schema_version,
            'causationEventId', rights_event.causation_event_id,
            'parentEventId', rights_event.parent_event_id,
            'actorId', rights_event.actor_id,
            'actorAuthorityClass', rights_event.actor_authority_class,
            'beforeState', rights_event.before_state,
            'afterState', rights_event.after_state,
            'outcomeClass', rights_event.outcome_class,
            'reasonClass', rights_event.reason_class,
            'applicableVersions', rights_event.applicable_versions,
            'safeEvidence', rights_event.safe_evidence,
            'semanticEventKey', rights_event.semantic_event_key,
            'occurredAt', rights_event.occurred_at,
            'recordedAt', rights_event.recorded_at,
            'externalActionAllowed', rights_event.external_action_allowed
          )
        )
      and association_event.canonical_event_sha256 =
        veroxa_private.durable_intake_sha256_jsonb_v1(
          pg_catalog.jsonb_build_object(
            'schema', 'veroxa-durable-intake-audit-event-v1',
            'id', association_event.id,
            'tenantId', association_event.tenant_id,
            'restaurantId', association_event.restaurant_id,
            'correlationRootId', association_event.correlation_root_id,
            'subjectKind', association_event.subject_kind,
            'subjectId', association_event.subject_id,
            'aggregateKind', association_event.aggregate_kind,
            'aggregateId', association_event.aggregate_id,
            'aggregateSequence', association_event.aggregate_sequence,
            'eventType', association_event.event_type,
            'eventSchemaVersion', association_event.event_schema_version,
            'causationEventId', association_event.causation_event_id,
            'parentEventId', association_event.parent_event_id,
            'actorId', association_event.actor_id,
            'actorAuthorityClass', association_event.actor_authority_class,
            'beforeState', association_event.before_state,
            'afterState', association_event.after_state,
            'outcomeClass', association_event.outcome_class,
            'reasonClass', association_event.reason_class,
            'applicableVersions', association_event.applicable_versions,
            'safeEvidence', association_event.safe_evidence,
            'semanticEventKey', association_event.semantic_event_key,
            'occurredAt', association_event.occurred_at,
            'recordedAt', association_event.recorded_at,
            'externalActionAllowed',
              association_event.external_action_allowed
          )
        )
      and (
        select pg_catalog.count(distinct event_hash)
        from (
          values
            (accepted_event.canonical_event_sha256),
            (rights_event.canonical_event_sha256),
            (association_event.canonical_event_sha256),
            (receipt_event.canonical_event_sha256),
            (job_event.canonical_event_sha256)
        ) exact_hashes(event_hash)
      ) = 5
      and (
        select pg_catalog.count(distinct event_key)
        from (
          values
            (accepted_event.semantic_event_key),
            (rights_event.semantic_event_key),
            (association_event.semantic_event_key),
            (receipt_event.semantic_event_key),
            (job_event.semantic_event_key)
        ) exact_keys(event_key)
      ) = 5
      and not accepted_event.external_action_allowed
      and not rights_event.external_action_allowed
      and not association_event.external_action_allowed
      and not receipt_event.external_action_allowed
      and not job_event.external_action_allowed
      and rights_event.applicable_versions =
        accepted_event.applicable_versions
      and association_event.applicable_versions =
        accepted_event.applicable_versions
      and receipt_event.applicable_versions =
        accepted_event.applicable_versions
      and job_event.applicable_versions = accepted_event.applicable_versions
      and rights_event.safe_evidence = accepted_event.safe_evidence
      and association_event.safe_evidence = accepted_event.safe_evidence
      and receipt_event.safe_evidence = accepted_event.safe_evidence
      and job_event.safe_evidence = accepted_event.safe_evidence
      and accepted_event.applicable_versions -> 'authSessionId' =
        pg_catalog.to_jsonb(admission.auth_session_id)
      and accepted_event.applicable_versions -> 'authSessionAal' =
        pg_catalog.to_jsonb(admission.auth_session_aal)
      and accepted_event.applicable_versions ->
        'authSessionMethodSha256' =
        pg_catalog.to_jsonb(admission.auth_session_method_sha256)
      and accepted_event.applicable_versions -> 'authSessionIssuedAt' =
        pg_catalog.to_jsonb(admission.auth_session_issued_at)
      and accepted_event.applicable_versions -> 'authSessionExpiresAt' =
        pg_catalog.to_jsonb(admission.auth_session_expires_at)
      and accepted_event.applicable_versions ->
        'processingStageContractVersion' =
        pg_catalog.to_jsonb(admission.job_stage_contract_version)
      and accepted_event.applicable_versions ->>
        'processingPriorityClass' = admission.job_priority_class
      and accepted_event.safe_evidence @> pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'kind', 'accepted_auth_session_context',
          'sessionId', admission.auth_session_id,
          'aal', admission.auth_session_aal,
          'methodSha256', admission.auth_session_method_sha256,
          'issuedAt', admission.auth_session_issued_at,
          'expiresAt', admission.auth_session_expires_at
        )
      )
      and (
        select pg_catalog.count(*)
        from veroxa_private.durable_intake_audit_events_v1 exact_event
        where exact_event.correlation_root_id = root_record.id
          and exact_event.tenant_id = root_record.tenant_id
          and exact_event.restaurant_id = root_record.restaurant_id
      ) = 5
  ),
  'one atomic commit appends five exact causal intake, rights, association, receipt, and job events'
);

-- ---------------------------------------------------------------------------
-- Exact replay / lost acknowledgment and changed replay conflict
-- ---------------------------------------------------------------------------

select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000361',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'success-replay',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'success-a';

insert into pg_temp.t036_registration_results (result_key, result)
select
  'success-changed-replay',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    -- A syntactically valid, deterministically different digest needs no
    -- authenticated access to the private extensions schema.
    pg_catalog.repeat('f', 64)
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'success-a';

reset role;

select ok(
  exists (
    select 1
    from pg_temp.t036_registration_results stored_result
    where stored_result.result_key = 'success-replay'
      and stored_result.result ->> 'ok' = 'true'
      and stored_result.result #>> '{result,semantic_result}' = 'accepted'
      and stored_result.result #>> '{result,digest_verification_state}' =
        'pending_async_verification'
      and stored_result.result #>> '{result,receipt_handle}' = (
        select first_result.result #>> '{result,receipt_handle}'
        from pg_temp.t036_registration_results first_result
        where first_result.result_key = 'success-first'
      )
      and stored_result.result #>> '{result,intake_handle}' = (
        select first_result.result #>> '{result,intake_handle}'
        from pg_temp.t036_registration_results first_result
        where first_result.result_key = 'success-first'
      )
      and stored_result.result #>> '{result,correlation_handle}' = (
        select first_result.result #>> '{result,correlation_handle}'
        from pg_temp.t036_registration_results first_result
        where first_result.result_key = 'success-first'
      )
  ),
  'lost-ack retry preserves semantics, digest state, and all opaque handles'
);

select is(
  (
    select replay.result #> '{result}'
    from pg_temp.t036_registration_results replay
    where replay.result_key = 'success-replay'
  ),
  (
    select first_result.result #> '{result}'
    from pg_temp.t036_registration_results first_result
    where first_result.result_key = 'success-first'
  ),
  'lost-ack replay is byte-identical, including all three opaque handles'
);

select ok(
  (
    select pg_catalog.count(*)
    from veroxa_private.durable_intake_receipts_v1 receipt
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = receipt.upload_session_id
    where test_case.case_key = 'success-a'
  ) = 1
  and (
    select pg_catalog.count(*)
    from veroxa_private.durable_intake_processing_jobs_v1 job
    join veroxa_private.durable_intakes_v1 intake
      on intake.id = job.intake_id
     and intake.tenant_id = job.tenant_id
     and intake.restaurant_id = job.restaurant_id
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'success-a'
  ) = 1
  and (
    select pg_catalog.count(*)
    from veroxa_private.durable_intake_audit_events_v1 event_record
    join veroxa_private.durable_intakes_v1 intake
      on intake.correlation_root_id = event_record.correlation_root_id
     and intake.tenant_id = event_record.tenant_id
     and intake.restaurant_id = event_record.restaurant_id
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'success-a'
  ) = 5,
  'exact replay creates no second intake, receipt, job, or five-event taxonomy'
);

select ok(
  (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'success-changed-replay') = '22023'
  and
  (select result ->> 'message'
   from pg_temp.t036_registration_results
   where result_key = 'success-changed-replay') =
    'durable_intake_registration_conflict',
  'same admission with changed request bytes is a sanitized binding conflict'
);

select ok(
  (
    select pg_catalog.count(*)
    from veroxa_private.durable_intake_receipts_v1 receipt
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = receipt.upload_session_id
    where test_case.case_key = 'success-a'
  ) = 1
  and (
    select upload_session.state = 'accepted'
       and upload_session.state_version = 3
    from veroxa_private.durable_intake_upload_sessions_v1 upload_session
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = upload_session.id
    where test_case.case_key = 'success-a'
  ),
  'changed replay leaves the previously accepted graph byte-stable'
);

-- Benign current-authority version drift is not a revocation. An accepted
-- receipt remains replayable while its immutable admission retains the exact
-- historical authority snapshot that authorized the original commit.
create temporary table t036_success_authority_snapshot
on commit drop
as
select
  admission.authority_membership_updated_at,
  admission.authority_restaurant_updated_at,
  admission.authority_profile_updated_at,
  admission.authority_snapshot_sha256
from pg_temp.t036_registration_cases test_case
join veroxa_private.durable_intake_registration_admissions_v1 admission
  on admission.id = test_case.registration_admission_id
where test_case.case_key = 'success-a';

-- The inherited authority tables stamp updates with transaction-stable now().
-- This pgTAP file is one rollback-only transaction, so suspend exactly the
-- catalog-bound timestamp triggers while advancing these synthetic versions.
do $t036_suspend_authority_timestamp_triggers$
declare
  matching_trigger_count integer;
begin
  select pg_catalog.count(*)::integer
  into matching_trigger_count
  from pg_catalog.pg_trigger trigger_record
  join pg_catalog.pg_class relation
    on relation.oid = trigger_record.tgrelid
  join pg_catalog.pg_namespace relation_namespace
    on relation_namespace.oid = relation.relnamespace
  join pg_catalog.pg_proc trigger_function
    on trigger_function.oid = trigger_record.tgfoid
  join pg_catalog.pg_namespace function_namespace
    on function_namespace.oid = trigger_function.pronamespace
  join (
    values
      ('veroxa_restaurants', 'veroxa_restaurants_set_updated_at'),
      ('veroxa_restaurant_members', 'veroxa_restaurant_members_set_updated_at'),
      ('veroxa_user_profiles', 'veroxa_user_profiles_set_updated_at')
  ) as expected_trigger(relation_name, trigger_name)
    on expected_trigger.relation_name = relation.relname
   and expected_trigger.trigger_name = trigger_record.tgname
  where relation_namespace.nspname = 'public'
    and not trigger_record.tgisinternal
    and trigger_record.tgenabled = 'O'
    and trigger_record.tgtype = 19
    and function_namespace.nspname = 'veroxa_private'
    and trigger_function.proname = 'set_updated_at'
    and pg_catalog.pg_get_function_identity_arguments(trigger_function.oid) = ''
    and trigger_function.prorettype = 'pg_catalog.trigger'::pg_catalog.regtype
    and not trigger_function.prosecdef
    and 'search_path=pg_catalog' = any (
      coalesce(trigger_function.proconfig, '{}'::text[])
    );

  if matching_trigger_count <> 3 or exists (
    select 1
    from pg_catalog.pg_trigger other_trigger
    where other_trigger.tgrelid in (
        'public.veroxa_restaurants'::pg_catalog.regclass,
        'public.veroxa_restaurant_members'::pg_catalog.regclass,
        'public.veroxa_user_profiles'::pg_catalog.regclass
      )
      and not other_trigger.tgisinternal
      and other_trigger.tgenabled <> 'O'
  ) then
    raise exception 't036_authority_timestamp_trigger_precondition_failed';
  end if;

  execute 'alter table public.veroxa_restaurants disable trigger veroxa_restaurants_set_updated_at';
  execute 'alter table public.veroxa_restaurant_members disable trigger veroxa_restaurant_members_set_updated_at';
  execute 'alter table public.veroxa_user_profiles disable trigger veroxa_user_profiles_set_updated_at';

  if (
    select pg_catalog.count(*)
    from pg_catalog.pg_trigger trigger_record
    where (trigger_record.tgrelid, trigger_record.tgname) in (
        ('public.veroxa_restaurants'::pg_catalog.regclass, 'veroxa_restaurants_set_updated_at'),
        ('public.veroxa_restaurant_members'::pg_catalog.regclass, 'veroxa_restaurant_members_set_updated_at'),
        ('public.veroxa_user_profiles'::pg_catalog.regclass, 'veroxa_user_profiles_set_updated_at')
      )
      and not trigger_record.tgisinternal
      and trigger_record.tgenabled = 'D'
  ) <> 3 or exists (
    select 1
    from pg_catalog.pg_trigger other_trigger
    where other_trigger.tgrelid in (
        'public.veroxa_restaurants'::pg_catalog.regclass,
        'public.veroxa_restaurant_members'::pg_catalog.regclass,
        'public.veroxa_user_profiles'::pg_catalog.regclass
      )
      and not other_trigger.tgisinternal
      and other_trigger.tgname not in (
        'veroxa_restaurants_set_updated_at',
        'veroxa_restaurant_members_set_updated_at',
        'veroxa_user_profiles_set_updated_at'
      )
      and other_trigger.tgenabled <> 'O'
  ) then
    raise exception 't036_authority_timestamp_trigger_suspension_failed';
  end if;
end
$t036_suspend_authority_timestamp_triggers$;

update public.veroxa_restaurants restaurant
set updated_at = restaurant.updated_at + interval '1 second'
where restaurant.id =
  '26000000-0000-4000-8000-000000000361'::uuid;

update public.veroxa_restaurant_members membership
set updated_at = membership.updated_at + interval '1 second'
where membership.restaurant_id =
    '26000000-0000-4000-8000-000000000361'::uuid
  and membership.user_id =
    '16000000-0000-4000-8000-000000000361'::uuid;

update public.veroxa_user_profiles profile
set updated_at = profile.updated_at + interval '1 second'
where profile.user_id =
  '16000000-0000-4000-8000-000000000361'::uuid;

do $t036_restore_authority_timestamp_triggers$
begin
  execute 'alter table public.veroxa_restaurants enable trigger veroxa_restaurants_set_updated_at';
  execute 'alter table public.veroxa_restaurant_members enable trigger veroxa_restaurant_members_set_updated_at';
  execute 'alter table public.veroxa_user_profiles enable trigger veroxa_user_profiles_set_updated_at';

  if (
    select pg_catalog.count(*)
    from pg_catalog.pg_trigger trigger_record
    where (trigger_record.tgrelid, trigger_record.tgname) in (
        ('public.veroxa_restaurants'::pg_catalog.regclass, 'veroxa_restaurants_set_updated_at'),
        ('public.veroxa_restaurant_members'::pg_catalog.regclass, 'veroxa_restaurant_members_set_updated_at'),
        ('public.veroxa_user_profiles'::pg_catalog.regclass, 'veroxa_user_profiles_set_updated_at')
      )
      and not trigger_record.tgisinternal
      and trigger_record.tgenabled = 'O'
  ) <> 3 or exists (
    select 1
    from pg_catalog.pg_trigger other_trigger
    where other_trigger.tgrelid in (
        'public.veroxa_restaurants'::pg_catalog.regclass,
        'public.veroxa_restaurant_members'::pg_catalog.regclass,
        'public.veroxa_user_profiles'::pg_catalog.regclass
      )
      and not other_trigger.tgisinternal
      and other_trigger.tgenabled <> 'O'
  ) then
    raise exception 't036_authority_timestamp_trigger_restore_failed';
  end if;
end
$t036_restore_authority_timestamp_triggers$;

select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000361',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'success-current-authority-replay',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'success-a';

reset role;

select ok(
  (
    select replay_result.result -> 'result'
    from pg_temp.t036_registration_results replay_result
    where replay_result.result_key = 'success-current-authority-replay'
  ) = (
    select first_result.result -> 'result'
    from pg_temp.t036_registration_results first_result
    where first_result.result_key = 'success-first'
  )
  and exists (
    select 1
    from pg_temp.t036_registration_cases test_case
    join veroxa_private.durable_intake_registration_admissions_v1 admission
      on admission.id = test_case.registration_admission_id
    join public.veroxa_restaurants restaurant
      on restaurant.id = admission.restaurant_id
    join public.veroxa_restaurant_members membership
      on membership.id = admission.authority_membership_id
     and membership.restaurant_id = admission.restaurant_id
     and membership.user_id = admission.actor_id
    join public.veroxa_user_profiles profile
      on profile.user_id = admission.actor_id
    cross join pg_temp.t036_success_authority_snapshot historical
    where test_case.case_key = 'success-a'
      and admission.authority_membership_updated_at =
        historical.authority_membership_updated_at
      and admission.authority_restaurant_updated_at =
        historical.authority_restaurant_updated_at
      and admission.authority_profile_updated_at =
        historical.authority_profile_updated_at
      and admission.authority_snapshot_sha256 =
        historical.authority_snapshot_sha256
      and membership.updated_at <>
        historical.authority_membership_updated_at
      and restaurant.updated_at <>
        historical.authority_restaurant_updated_at
      and profile.updated_at <>
        historical.authority_profile_updated_at
      and membership.status::text = 'active'
      and membership.role::text = 'client'
      and restaurant.status::text = 'active'
      and profile.status::text = 'active'
      and profile.role::text = 'client'
  )
  and (
    select pg_catalog.count(*)
    from veroxa_private.durable_intakes_v1 intake
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'success-a'
  ) = 1,
  'benign current authority version drift preserves exact replay and historical evidence'
);

do $accepted_replay_revocation$
declare
  inactive_status text;
begin
  select enum_value.enumlabel
  into strict inactive_status
  from pg_catalog.pg_enum enum_value
  where enum_value.enumtypid =
    'public.veroxa_account_status_v1'::pg_catalog.regtype
    and enum_value.enumlabel <> 'active'
  order by enum_value.enumsortorder
  limit 1;

  update public.veroxa_restaurant_members membership
  set status = inactive_status::public.veroxa_account_status_v1
  where membership.restaurant_id =
      '26000000-0000-4000-8000-000000000361'::uuid
    and membership.user_id =
      '16000000-0000-4000-8000-000000000361'::uuid;
end
$accepted_replay_revocation$;

select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000361',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'success-revoked-authority-replay',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'success-a';

reset role;

update public.veroxa_restaurant_members membership
set status = 'active'::public.veroxa_account_status_v1
where membership.restaurant_id =
    '26000000-0000-4000-8000-000000000361'::uuid
  and membership.user_id =
    '16000000-0000-4000-8000-000000000361'::uuid;

select ok(
  (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'success-revoked-authority-replay') = '42501'
  and
  (select result ->> 'message'
   from pg_temp.t036_registration_results
   where result_key = 'success-revoked-authority-replay') =
    'durable_intake_registration_unavailable'
  and (
    select pg_catalog.count(*)
    from veroxa_private.durable_intakes_v1 intake
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'success-a'
  ) = 1,
  'current authority loss denies accepted replay without changing its graph'
);

-- A refreshed signed token in the same still-current Auth session may change
-- iat/exp and method/AAL projection. Lost-ack replay reads the original
-- acceptance receipt and never rewrites that historical context.
update pg_temp.t036_auth_contexts auth_context
set auth_session_issued_at =
      pg_catalog.date_trunc('second', pg_catalog.clock_timestamp()) -
        interval '1 minute',
    auth_session_expires_at =
      pg_catalog.date_trunc('second', pg_catalog.clock_timestamp()) +
        interval '8 seconds'
where auth_context.actor_id =
  '16000000-0000-4000-8000-000000000361'::uuid;

select pg_temp.t036_seed_registration_case(
  'auth-refresh-replay-a',
  '26000000-0000-4000-8000-000000000361',
  '16000000-0000-4000-8000-000000000361',
  2, false, false, interval '6 seconds'
);

select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000361',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'auth-refresh-first',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'auth-refresh-replay-a';

reset role;

select pg_catalog.pg_sleep(8.2);

create temporary table t036_refreshed_auth_projection
on commit drop
as
select
  auth_context.actor_id,
  auth_context.auth_session_id,
  'aal2'::text as auth_session_aal,
  '[{"method":"totp"}]'::jsonb as auth_session_amr,
  veroxa_private.durable_intake_sha256_jsonb_v1(
    pg_catalog.jsonb_build_object(
      'schema', 'veroxa-durable-intake-auth-method-v1',
      'role', 'authenticated',
      'aal', 'aal2',
      'amr', '[{"method":"totp"}]'::jsonb
    )
  ) as auth_session_method_sha256,
  pg_catalog.date_trunc('second', pg_catalog.clock_timestamp()) -
    interval '1 minute' as auth_session_issued_at,
  pg_catalog.date_trunc('second', pg_catalog.clock_timestamp()) +
    interval '1 hour' as auth_session_expires_at
from pg_temp.t036_auth_contexts auth_context
where auth_context.actor_id =
  '16000000-0000-4000-8000-000000000361'::uuid;

select pg_catalog.set_config(
  't036.preserve_explicit_auth_claims', 'on', true
);
select pg_temp.t036_set_auth_context(
  refreshed.actor_id,
  refreshed.auth_session_id,
  refreshed.auth_session_aal,
  refreshed.auth_session_amr,
  refreshed.auth_session_issued_at,
  refreshed.auth_session_expires_at
)
from pg_temp.t036_refreshed_auth_projection refreshed;
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'auth-refresh-replay',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'auth-refresh-replay-a';

reset role;
select pg_catalog.set_config(
  't036.preserve_explicit_auth_claims', 'off', true
);

select ok(
  (select result ->> 'ok'
   from pg_temp.t036_registration_results
   where result_key = 'auth-refresh-first') = 'true'
  and (
    select replay_result.result -> 'result'
    from pg_temp.t036_registration_results replay_result
    where replay_result.result_key = 'auth-refresh-replay'
  ) = (
    select first_result.result -> 'result'
    from pg_temp.t036_registration_results first_result
    where first_result.result_key = 'auth-refresh-first'
  )
  and (
    select (
      select pg_catalog.count(*)
      from pg_catalog.jsonb_object_keys(
        result_record.result -> 'result'
      ) safe_result_field
    )
    from pg_temp.t036_registration_results result_record
    where result_record.result_key = 'auth-refresh-replay'
  ) = 5
  and (
    select pg_catalog.count(*)
    from veroxa_private.durable_intakes_v1 intake
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'auth-refresh-replay-a'
  ) = 1
  and exists (
    select 1
    from pg_temp.t036_registration_cases test_case
    join veroxa_private.durable_intake_registration_admissions_v1 admission
      on admission.id = test_case.registration_admission_id
    join veroxa_private.durable_intakes_v1 intake
      on intake.registration_admission_id = admission.id
     and intake.registration_auth_session_id = admission.auth_session_id
     and intake.registration_auth_session_aal = admission.auth_session_aal
     and intake.registration_auth_session_method_sha256 =
       admission.auth_session_method_sha256
     and intake.registration_auth_session_issued_at =
       admission.auth_session_issued_at
     and intake.registration_auth_session_expires_at =
       admission.auth_session_expires_at
    cross join pg_temp.t036_refreshed_auth_projection refreshed
    where test_case.case_key = 'auth-refresh-replay-a'
      and refreshed.auth_session_id = admission.auth_session_id
      and refreshed.auth_session_aal <> admission.auth_session_aal
      and refreshed.auth_session_method_sha256 <>
        admission.auth_session_method_sha256
      and refreshed.auth_session_issued_at <>
        admission.auth_session_issued_at
      and refreshed.auth_session_expires_at <>
        admission.auth_session_expires_at
  ),
  'same-session refreshed JWT returns the exact receipt after original token expiry without rewriting lineage'
);

-- Restore the default long-lived test token for all subsequent first-use
-- fixtures. The accepted refresh fixture remains bound to its original token.
update pg_temp.t036_auth_contexts auth_context
set auth_session_aal = 'aal1',
    auth_session_amr = '[{"method":"password"}]'::jsonb,
    auth_session_method_sha256 =
      veroxa_private.durable_intake_sha256_jsonb_v1(
        pg_catalog.jsonb_build_object(
          'schema', 'veroxa-durable-intake-auth-method-v1',
          'role', 'authenticated',
          'aal', 'aal1',
          'amr', '[{"method":"password"}]'::jsonb
        )
      ),
    auth_session_issued_at = auth_session.created_at,
    auth_session_expires_at = auth_session.not_after
from auth.sessions auth_session
where auth_context.auth_session_id = auth_session.id
  and auth_context.actor_id =
    '16000000-0000-4000-8000-000000000361'::uuid;

-- The benign-drift proof above intentionally advanced all three current
-- authority versions after the accepted success graph. Restore the exact
-- synthetic versions before exercising later, already-seeded first-use cases;
-- accepted replay remains governed by current active authority rather than by
-- equality with its immutable historical acceptance snapshot.
update public.veroxa_restaurants restaurant
set updated_at = historical.authority_restaurant_updated_at
from pg_temp.t036_success_authority_snapshot historical
where restaurant.id =
  '26000000-0000-4000-8000-000000000361'::uuid;

update public.veroxa_restaurant_members membership
set updated_at = historical.authority_membership_updated_at
from pg_temp.t036_success_authority_snapshot historical
where membership.restaurant_id =
    '26000000-0000-4000-8000-000000000361'::uuid
  and membership.user_id =
    '16000000-0000-4000-8000-000000000361'::uuid;

update public.veroxa_user_profiles profile
set updated_at = historical.authority_profile_updated_at
from pg_temp.t036_success_authority_snapshot historical
where profile.user_id =
  '16000000-0000-4000-8000-000000000361'::uuid;

-- A committed receipt never bypasses current Auth-session validity.
select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000361',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
values (
  'auth-session-deleted-replay',
  pg_temp.t036_probe_deleted_auth_session_replay_v1('success-a')
);

reset role;

select pg_catalog.set_config(
  't036.preserve_explicit_auth_claims', 'on', true
);
select pg_temp.t036_set_auth_context(
  auth_context.actor_id,
  auth_context.auth_session_id,
  auth_context.auth_session_aal,
  auth_context.auth_session_amr,
  pg_catalog.date_trunc('second', pg_catalog.clock_timestamp()) -
    interval '2 minutes',
  pg_catalog.date_trunc('second', pg_catalog.clock_timestamp()) -
    interval '1 minute'
)
from pg_temp.t036_auth_contexts auth_context
where auth_context.actor_id =
  '16000000-0000-4000-8000-000000000361'::uuid;
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'auth-session-expired-replay',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'success-a';

reset role;

select pg_temp.t036_set_auth_context(
  auth_context.actor_id,
  '18000000-0000-4000-8000-000000000399'::uuid,
  auth_context.auth_session_aal,
  auth_context.auth_session_amr,
  pg_catalog.date_trunc('second', pg_catalog.clock_timestamp()) -
    interval '1 minute',
  pg_catalog.date_trunc('second', pg_catalog.clock_timestamp()) +
    interval '1 hour'
)
from pg_temp.t036_auth_contexts auth_context
where auth_context.actor_id =
  '16000000-0000-4000-8000-000000000361'::uuid;
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'auth-session-different-replay',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'success-a';

reset role;

select pg_temp.t036_set_auth_context(
  auth_context.actor_id,
  auth_context.auth_session_id,
  auth_context.auth_session_aal,
  auth_context.auth_session_amr,
  auth_context.auth_session_issued_at,
  auth_context.auth_session_expires_at
)
from pg_temp.t036_auth_contexts auth_context
where auth_context.actor_id =
  '16000000-0000-4000-8000-000000000361'::uuid;
select pg_catalog.set_config(
  'request.jwt.claims',
  (
    pg_catalog.current_setting('request.jwt.claims', true)::jsonb ||
    pg_catalog.jsonb_build_object('role', 'service_role')
  )::text,
  true
);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'auth-session-wrong-jwt-role',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'success-a';

reset role;
select pg_catalog.set_config(
  't036.preserve_explicit_auth_claims', 'off', true
);

select ok(
  (
    select pg_catalog.count(*)
    from pg_temp.t036_registration_results result_record
    where result_record.result_key in (
      'auth-session-deleted-replay',
      'auth-session-expired-replay',
      'auth-session-different-replay',
      'auth-session-wrong-jwt-role'
    )
      and result_record.result ->> 'sqlstate' = '42501'
      and result_record.result ->> 'message' =
        'durable_intake_registration_unavailable'
  ) = 4
  and exists (
    select 1
    from auth.sessions auth_session
    join pg_temp.t036_auth_contexts auth_context
      on auth_context.auth_session_id = auth_session.id
    where auth_context.actor_id =
      '16000000-0000-4000-8000-000000000361'::uuid
  )
  and (
    select pg_catalog.count(*)
    from veroxa_private.durable_intakes_v1 intake
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'success-a'
  ) = 1,
  'deleted, expired, different-session, and wrong-role JWTs deny committed replay'
);

-- Cross both the signed-token expiry and the Auth session's not_after while a
-- BEFORE INSERT hook delays the first graph row. Final authorization recheck
-- must win over every later product deadline and roll back the whole attempt.
create temporary table t036_auth_deadline_backup
on commit drop
as
select
  auth_context.*,
  auth_session.not_after as stored_not_after
from pg_temp.t036_auth_contexts auth_context
join auth.sessions auth_session
  on auth_session.id = auth_context.auth_session_id
where auth_context.actor_id =
  '16000000-0000-4000-8000-000000000361'::uuid;

update pg_temp.t036_auth_contexts auth_context
set auth_session_issued_at =
      pg_catalog.date_trunc('second', pg_catalog.clock_timestamp()) -
        interval '1 minute',
    auth_session_expires_at =
      pg_catalog.date_trunc('second', pg_catalog.clock_timestamp()) +
        interval '8 seconds'
where auth_context.actor_id =
  '16000000-0000-4000-8000-000000000361'::uuid;

update auth.sessions auth_session
set not_after = pg_catalog.date_trunc(
      'second', pg_catalog.clock_timestamp()
    ) + interval '8 seconds'
from pg_temp.t036_auth_contexts auth_context
where auth_context.auth_session_id = auth_session.id
  and auth_context.actor_id =
    '16000000-0000-4000-8000-000000000361'::uuid;

select pg_temp.t036_seed_registration_case(
  'auth-deadline-crossing-a',
  '26000000-0000-4000-8000-000000000361',
  '16000000-0000-4000-8000-000000000361',
  2, false, false, interval '6 seconds'
);

create function pg_temp.t036_delay_first_graph_for_auth_v1()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $function$
begin
  if new.upload_session_id = (
      select test_case.upload_session_id
      from pg_temp.t036_registration_cases test_case
      where test_case.case_key = 'auth-deadline-crossing-a'
    )
    and pg_catalog.current_setting(
      't036.auth_deadline_crossing', true
    ) = 'armed' then
    perform pg_catalog.set_config(
      't036.auth_deadline_crossing', 'spent', true
    );
    perform pg_catalog.pg_sleep(8.2);
  end if;
  return new;
end
$function$;

create trigger t036_delay_first_graph_for_auth_v1
before insert on veroxa_private.durable_intake_correlation_roots_v1
for each row execute function pg_temp.t036_delay_first_graph_for_auth_v1();

select pg_catalog.set_config(
  't036.auth_deadline_crossing', 'armed', true
);
select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000361',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'auth-deadline-crossing',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'auth-deadline-crossing-a';

reset role;
drop trigger t036_delay_first_graph_for_auth_v1
on veroxa_private.durable_intake_correlation_roots_v1;

update auth.sessions auth_session
set not_after = backup.stored_not_after
from pg_temp.t036_auth_deadline_backup backup
where auth_session.id = backup.auth_session_id;

update pg_temp.t036_auth_contexts auth_context
set auth_session_aal = backup.auth_session_aal,
    auth_session_amr = backup.auth_session_amr,
    auth_session_method_sha256 = backup.auth_session_method_sha256,
    auth_session_issued_at = backup.auth_session_issued_at,
    auth_session_expires_at = backup.auth_session_expires_at
from pg_temp.t036_auth_deadline_backup backup
where auth_context.actor_id = backup.actor_id;

select ok(
  (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'auth-deadline-crossing') = '42501'
  and (select result ->> 'message'
   from pg_temp.t036_registration_results
   where result_key = 'auth-deadline-crossing') =
    'durable_intake_registration_unavailable'
  and not exists (
    select 1
    from veroxa_private.durable_intakes_v1 intake
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'auth-deadline-crossing-a'
  )
  and exists (
    select 1
    from veroxa_private.durable_intake_upload_sessions_v1 upload_session
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = upload_session.id
    where test_case.case_key = 'auth-deadline-crossing-a'
      and upload_session.state = 'stored_pending_intake'
      and upload_session.state_version = 2
  ),
  'token exp and Auth not_after crossing before first graph write fail closed with zero graph'
);

-- Replay remains valid after admission expiry, but first use does not.
select pg_temp.t036_seed_registration_case(
  'expiry-replay-a',
  '26000000-0000-4000-8000-000000000361',
  '16000000-0000-4000-8000-000000000361',
  2, false, false, interval '5 seconds'
);
select pg_temp.t036_seed_registration_case(
  'expired-first-a',
  '26000000-0000-4000-8000-000000000361',
  '16000000-0000-4000-8000-000000000361',
  2, false, false, interval '5 seconds'
);

select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000361',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'expiry-replay-first',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'expiry-replay-a';

reset role;
select pg_catalog.pg_sleep(5.2);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'expiry-replay-after-deadline',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'expiry-replay-a';

insert into pg_temp.t036_registration_results (result_key, result)
select
  'expired-first-use',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'expired-first-a';

reset role;

select ok(
  (
    select replay.result #> '{result}'
    from pg_temp.t036_registration_results replay
    where replay.result_key = 'expiry-replay-after-deadline'
  ) = (
    select first_result.result #> '{result}'
    from pg_temp.t036_registration_results first_result
    where first_result.result_key = 'expiry-replay-first'
  )
  and (
    select replay.result ->> 'ok'
    from pg_temp.t036_registration_results replay
    where replay.result_key = 'expiry-replay-after-deadline'
  ) = 'true',
  'an exact committed receipt remains byte-identically replayable after expiry'
);

select ok(
  (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'expired-first-use') = '22023'
  and not exists (
    select 1
    from veroxa_private.durable_intakes_v1 intake
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'expired-first-a'
  ),
  'an expired admission with no prior commit is rejected without a graph'
);

-- ---------------------------------------------------------------------------
-- Foreign-tenant indistinguishability
-- ---------------------------------------------------------------------------

select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000361',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'foreign-admission',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'foreign-b';

insert into pg_temp.t036_registration_results (result_key, result)
values (
  'missing-admission',
  pg_temp.t036_call_registration(
    '00000000-0000-4000-8000-000000000036',
    pg_catalog.repeat('f', 64)
  )
);

reset role;

select ok(
  (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'foreign-admission') = '42501'
  and
  (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'missing-admission') = '42501'
  and
  (select result ->> 'message'
   from pg_temp.t036_registration_results
   where result_key = 'foreign-admission') =
  (select result ->> 'message'
   from pg_temp.t036_registration_results
   where result_key = 'missing-admission')
  and
  (select result ->> 'message'
   from pg_temp.t036_registration_results
   where result_key = 'foreign-admission') =
    'durable_intake_registration_unavailable',
  'foreign and nonexistent admissions are exactly indistinguishable'
);

select ok(
  not exists (
    select 1
    from veroxa_private.durable_intakes_v1 intake
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'foreign-b'
  )
  and exists (
    select 1
    from veroxa_private.durable_intake_upload_sessions_v1 upload_session
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = upload_session.id
    where test_case.case_key = 'foreign-b'
      and upload_session.state = 'stored_pending_intake'
      and upload_session.state_version = 2
  ),
  'foreign probing creates no graph and changes no foreign session state'
);

-- ---------------------------------------------------------------------------
-- Forced failure after the graph writes proves statement-level atomic rollback
-- ---------------------------------------------------------------------------

create function pg_temp.t036_force_late_audit_failure_v1()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
begin
  if new.tenant_id = '26000000-0000-4000-8000-000000000363'::uuid then
    raise exception 't036_forced_late_registration_failure'
      using errcode = '40001';
  end if;
  return new;
end
$function$;

create trigger t036_force_late_audit_failure_v1
before insert
on veroxa_private.durable_intake_audit_events_v1
for each row execute function pg_temp.t036_force_late_audit_failure_v1();

select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000363',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'late-rollback',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'late-rollback';

reset role;

drop trigger t036_force_late_audit_failure_v1
on veroxa_private.durable_intake_audit_events_v1;

select ok(
  (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'late-rollback') = '40001'
  and
  (select result ->> 'message'
   from pg_temp.t036_registration_results
   where result_key = 'late-rollback') =
    'durable_intake_registration_retry',
  'a forced failure after graph writes reaches the caller as retryable failure'
);

select ok(
  not exists (
    select 1
    from veroxa_private.durable_intakes_v1 intake
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'late-rollback'
  )
  and not exists (
    select 1
    from veroxa_private.durable_intake_correlation_roots_v1 root_record
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = root_record.upload_session_id
    where test_case.case_key = 'late-rollback'
  )
  and not exists (
    select 1
    from veroxa_private.durable_intake_receipts_v1 receipt
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = receipt.upload_session_id
    where test_case.case_key = 'late-rollback'
  )
  and exists (
    select 1
    from veroxa_private.durable_intake_upload_sessions_v1 upload_session
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = upload_session.id
    where test_case.case_key = 'late-rollback'
      and upload_session.state = 'stored_pending_intake'
      and upload_session.state_version = 2
      and (
        select pg_catalog.count(*)
        from veroxa_private.durable_intake_upload_state_transitions_v1 transition
        where transition.upload_session_id = upload_session.id
      ) = 2
  ),
  'late failure rolls back every graph row, transition, and session CAS'
);

-- ---------------------------------------------------------------------------
-- Internal failures collapse to stable retry/conflict/unavailable contracts
-- ---------------------------------------------------------------------------

create function pg_temp.t036_force_internal_failure_v1()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
declare
  forced_sqlstate text := pg_catalog.current_setting(
    't036.forced_sqlstate', true
  );
begin
  if forced_sqlstate is not null and forced_sqlstate <> '' then
    raise exception using
      errcode = forced_sqlstate,
      message = 't036_leak_relation_veroxa_private_audit_events',
      detail = 't036_leak_detail_internal_row',
      hint = 't036_leak_hint_internal_constraint',
      schema = 'veroxa_private',
      table = 'durable_intake_audit_events_v1',
      constraint = 't036_leak_constraint_internal';
  end if;
  return new;
end
$function$;

create function pg_temp.t036_call_with_forced_sqlstate_v1(
  forced_sqlstate text,
  admission_id uuid,
  request_sha256 text
)
returns jsonb
language plpgsql
set search_path = pg_catalog, pg_temp
as $function$
begin
  perform pg_catalog.set_config(
    't036.forced_sqlstate', forced_sqlstate, true
  );
  return pg_temp.t036_call_registration(admission_id, request_sha256);
end
$function$;

grant execute on function
  pg_temp.t036_call_with_forced_sqlstate_v1(text,uuid,text)
to authenticated;

create trigger t036_force_internal_failure_v1
before insert
on veroxa_private.durable_intake_audit_events_v1
for each row execute function pg_temp.t036_force_internal_failure_v1();

select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000363',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'sanitized-' || forced_case.sqlstate,
  pg_temp.t036_call_with_forced_sqlstate_v1(
    forced_case.sqlstate,
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from (
  values ('55P03'), ('57014'), ('40P01'), ('40001'),
         ('23505'), ('23514'), ('P0003'), ('P0002'),
         ('42501'), ('42P01'), ('XX000')
) forced_case(sqlstate)
cross join pg_temp.t036_registration_cases test_case
where test_case.case_key = 'sanitized-errors';

reset role;

drop trigger t036_force_internal_failure_v1
on veroxa_private.durable_intake_audit_events_v1;
select pg_catalog.set_config('t036.forced_sqlstate', '', true);

select ok(
  (
    select pg_catalog.count(*) = 4
      and pg_catalog.bool_and(result_record.result ->> 'ok' = 'false')
      and pg_catalog.bool_and(result_record.result ->> 'sqlstate' = '40001')
      and pg_catalog.bool_and(
        result_record.result ->> 'message' =
          'durable_intake_registration_retry'
      )
      and pg_catalog.bool_and(
        (result_record.result - 'sqlstate' - 'message' - 'ok')::text
          !~* 't036_leak|veroxa_private|internal_constraint'
      )
    from pg_temp.t036_registration_results result_record
    where result_record.result_key in (
      'sanitized-55P03', 'sanitized-57014',
      'sanitized-40P01', 'sanitized-40001'
    )
  ),
  'lock, timeout, deadlock, and serialization failures expose one safe retry contract'
);

select ok(
  (select result ->> 'ok'
   from pg_temp.t036_registration_results
   where result_key = 'sanitized-23505') = 'false'
  and
  (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'sanitized-23505') = '22023'
  and
  (select result ->> 'message'
   from pg_temp.t036_registration_results
   where result_key = 'sanitized-23505') =
    'durable_intake_registration_conflict'
  and
  (select (result - 'sqlstate' - 'message' - 'ok')::text
   from pg_temp.t036_registration_results
   where result_key = 'sanitized-23505')
    !~* 't036_leak|veroxa_private|internal_constraint',
  'unexpected uniqueness failures expose one safe semantic-conflict contract'
);

select ok(
  (
    select pg_catalog.count(*) = 6
      and pg_catalog.bool_and(result_record.result ->> 'ok' = 'false')
      and pg_catalog.bool_and(result_record.result ->> 'sqlstate' = '42501')
      and pg_catalog.bool_and(
        result_record.result ->> 'message' =
          'durable_intake_registration_unavailable'
      )
      and pg_catalog.bool_and(
        (result_record.result - 'sqlstate' - 'message' - 'ok')::text
          !~* 't036_leak|veroxa_private|internal_constraint'
      )
    from pg_temp.t036_registration_results result_record
    where result_record.result_key in (
      'sanitized-23514', 'sanitized-P0003', 'sanitized-P0002',
      'sanitized-42501', 'sanitized-42P01', 'sanitized-XX000'
    )
  ),
  'integrity, privilege, catalog, and runtime failures expose one safe unavailable contract'
);

select ok(
  not exists (
    select 1
    from veroxa_private.durable_intakes_v1 intake
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'sanitized-errors'
  ),
  'every sanitized internal failure rolls back the attempted accepted graph'
);

-- Force one exact named, deferred T036 graph FK to fail only when the RPC
-- validates its reviewed constraint list. The public boundary must collapse
-- the internal constraint identity and roll the entire statement back.
create function pg_temp.t036_break_named_association_fk_v1()
returns trigger
language plpgsql
set search_path = pg_catalog, extensions
as $function$
begin
  new.rights_instruction_id := extensions.gen_random_uuid();
  return new;
end
$function$;

create trigger t036_break_named_association_fk_v1
before insert
on veroxa_private.durable_intake_association_instructions_v1
for each row execute function pg_temp.t036_break_named_association_fk_v1();

select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000363',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'named-deferred-constraint',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'named-constraint-failure';

reset role;

drop trigger t036_break_named_association_fk_v1
on veroxa_private.durable_intake_association_instructions_v1;

select ok(
  (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'named-deferred-constraint') = '42501'
  and (select result ->> 'message'
   from pg_temp.t036_registration_results
   where result_key = 'named-deferred-constraint') =
    'durable_intake_registration_unavailable'
  and (select result ->> 'constraint'
   from pg_temp.t036_registration_results
   where result_key = 'named-deferred-constraint') = ''
  and (select result ->> 'table'
   from pg_temp.t036_registration_results
   where result_key = 'named-deferred-constraint') = ''
  and (select result ->> 'schema'
   from pg_temp.t036_registration_results
   where result_key = 'named-deferred-constraint') = ''
  and (select result ->> 'detail'
   from pg_temp.t036_registration_results
   where result_key = 'named-deferred-constraint') = ''
  and (select result ->> 'hint'
   from pg_temp.t036_registration_results
   where result_key = 'named-deferred-constraint') = ''
  and (select result ->> 'context'
   from pg_temp.t036_registration_results
   where result_key = 'named-deferred-constraint') !~*
    'durable_association_rights_graph_fk|rights_instruction_id'
  and not exists (
    select 1
    from veroxa_private.durable_intakes_v1 intake
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'named-constraint-failure'
  )
  and exists (
    select 1
    from veroxa_private.durable_intake_upload_sessions_v1 upload_session
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = upload_session.id
    where test_case.case_key = 'named-constraint-failure'
      and upload_session.state = 'stored_pending_intake'
      and upload_session.state_version = 2
  ),
  'named deferred graph failure is diagnostics-free and atomically unavailable'
);

-- The RPC validates only its named constraints inside a deliberately rolled
-- back subtransaction. Prove it neither forces an unrelated deferred caller FK
-- early nor relaxes that same FK when the caller selected IMMEDIATE mode.
set constraints t036_caller_mode_fk deferred;
insert into pg_temp.t036_caller_constraint_child (id, parent_id)
values (1, 999);

select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000361',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'caller-mode-deferred',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'caller-mode-deferred';

reset role;
delete from pg_temp.t036_caller_constraint_child where id = 1;

set constraints t036_caller_mode_fk immediate;

select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000361',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'caller-mode-immediate',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'caller-mode-immediate';

reset role;

insert into pg_temp.t036_registration_results (result_key, result)
values (
  'caller-mode-immediate-invalid-child',
  pg_temp.t036_capture_sql($sql$
    insert into pg_temp.t036_caller_constraint_child (id, parent_id)
    values (2, 999)
  $sql$)
);

set constraints t036_caller_mode_fk deferred;

select ok(
  (select result ->> 'ok'
   from pg_temp.t036_registration_results
   where result_key = 'caller-mode-deferred') = 'true'
  and (select result ->> 'ok'
   from pg_temp.t036_registration_results
   where result_key = 'caller-mode-immediate') = 'true'
  and (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'caller-mode-immediate-invalid-child') = '23503'
  and not exists (
    select 1 from pg_temp.t036_caller_constraint_child
  ),
  'caller constraint mode remains exact for both initially DEFERRED and IMMEDIATE'
);

-- A delay after the audit insert crosses only the final deadline re-sample;
-- every already-written graph row must still roll back before the session CAS.
select pg_temp.t036_seed_registration_case(
  'late-expiry-final',
  '26000000-0000-4000-8000-000000000363',
  '16000000-0000-4000-8000-000000000363',
  2, false, false, interval '8 seconds'
);

create function pg_temp.t036_delay_late_graph_v1()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
begin
  if new.tenant_id = '26000000-0000-4000-8000-000000000363'::uuid
    and pg_catalog.current_setting('t036.late_expiry', true) = 'armed' then
    perform pg_catalog.set_config('t036.late_expiry', 'spent', true);
    perform pg_catalog.pg_sleep(8.2);
  end if;
  return new;
end
$function$;

create trigger t036_delay_late_graph_v1
before insert on veroxa_private.durable_intake_audit_events_v1
for each row execute function pg_temp.t036_delay_late_graph_v1();

select pg_catalog.set_config('t036.late_expiry', 'armed', true);
select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000363',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'late-expiry-final',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'late-expiry-final';

reset role;
drop trigger t036_delay_late_graph_v1
on veroxa_private.durable_intake_audit_events_v1;
select pg_catalog.set_config('t036.late_expiry', '', true);

select ok(
  (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'late-expiry-final') = '22023'
  and
  (select result ->> 'message'
   from pg_temp.t036_registration_results
   where result_key = 'late-expiry-final') =
    'durable_intake_registration_ineligible'
  and not exists (
    select 1
    from veroxa_private.durable_intakes_v1 intake
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'late-expiry-final'
  )
  and exists (
    select 1
    from veroxa_private.durable_intake_upload_sessions_v1 upload_session
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = upload_session.id
    where test_case.case_key = 'late-expiry-final'
      and upload_session.state = 'stored_pending_intake'
      and upload_session.state_version = 2
  ),
  'deadline expiry during graph writes rolls back the graph and final session CAS'
);

-- Advancing one locked authority version after admission makes the exact
-- snapshot stale and must fail before any graph or session mutation.
do $t036_suspend_membership_timestamp_trigger$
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
  where trigger_record.tgrelid =
      'public.veroxa_restaurant_members'::pg_catalog.regclass
    and trigger_record.tgname = 'veroxa_restaurant_members_set_updated_at'
    and not trigger_record.tgisinternal
    and trigger_record.tgenabled = 'O'
    and trigger_record.tgtype = 19
    and function_namespace.nspname = 'veroxa_private'
    and trigger_function.proname = 'set_updated_at'
    and pg_catalog.pg_get_function_identity_arguments(trigger_function.oid) = ''
    and trigger_function.prorettype = 'pg_catalog.trigger'::pg_catalog.regtype
    and not trigger_function.prosecdef
    and 'search_path=pg_catalog' = any (
      coalesce(trigger_function.proconfig, '{}'::text[])
    );

  if matching_trigger_count <> 1 or exists (
    select 1
    from pg_catalog.pg_trigger other_trigger
    where other_trigger.tgrelid =
        'public.veroxa_restaurant_members'::pg_catalog.regclass
      and not other_trigger.tgisinternal
      and other_trigger.tgenabled <> 'O'
  ) then
    raise exception 't036_membership_timestamp_trigger_precondition_failed';
  end if;

  execute 'alter table public.veroxa_restaurant_members disable trigger veroxa_restaurant_members_set_updated_at';

  if not exists (
       select 1
       from pg_catalog.pg_trigger trigger_record
       where trigger_record.tgrelid =
           'public.veroxa_restaurant_members'::pg_catalog.regclass
         and trigger_record.tgname =
           'veroxa_restaurant_members_set_updated_at'
         and not trigger_record.tgisinternal
         and trigger_record.tgenabled = 'D'
     ) or exists (
       select 1
       from pg_catalog.pg_trigger other_trigger
       where other_trigger.tgrelid =
           'public.veroxa_restaurant_members'::pg_catalog.regclass
         and not other_trigger.tgisinternal
         and other_trigger.tgname <>
           'veroxa_restaurant_members_set_updated_at'
         and other_trigger.tgenabled <> 'O'
     ) then
    raise exception 't036_membership_timestamp_trigger_suspension_failed';
  end if;
end
$t036_suspend_membership_timestamp_trigger$;

update public.veroxa_restaurant_members membership
set updated_at = membership.updated_at + interval '1 second'
where membership.restaurant_id =
    '26000000-0000-4000-8000-000000000363'::uuid
  and membership.user_id =
    '16000000-0000-4000-8000-000000000363'::uuid;

do $t036_restore_membership_timestamp_trigger$
begin
  execute 'alter table public.veroxa_restaurant_members enable trigger veroxa_restaurant_members_set_updated_at';

  if not exists (
       select 1
       from pg_catalog.pg_trigger trigger_record
       join pg_catalog.pg_proc trigger_function
         on trigger_function.oid = trigger_record.tgfoid
       join pg_catalog.pg_namespace function_namespace
         on function_namespace.oid = trigger_function.pronamespace
       where trigger_record.tgrelid =
           'public.veroxa_restaurant_members'::pg_catalog.regclass
         and trigger_record.tgname =
           'veroxa_restaurant_members_set_updated_at'
         and not trigger_record.tgisinternal
         and trigger_record.tgenabled = 'O'
         and trigger_record.tgtype = 19
         and function_namespace.nspname = 'veroxa_private'
         and trigger_function.proname = 'set_updated_at'
         and pg_catalog.pg_get_function_identity_arguments(
           trigger_function.oid
         ) = ''
         and trigger_function.prorettype =
           'pg_catalog.trigger'::pg_catalog.regtype
         and not trigger_function.prosecdef
     ) or exists (
       select 1
       from pg_catalog.pg_trigger other_trigger
       where other_trigger.tgrelid =
           'public.veroxa_restaurant_members'::pg_catalog.regclass
         and not other_trigger.tgisinternal
         and other_trigger.tgenabled <> 'O'
     ) then
    raise exception 't036_membership_timestamp_trigger_restore_failed';
  end if;
end
$t036_restore_membership_timestamp_trigger$;

select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000363',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'authority-drift',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'authority-drift';

reset role;

select ok(
  (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'authority-drift') = '42501'
  and
  (select result ->> 'message'
   from pg_temp.t036_registration_results
   where result_key = 'authority-drift') =
    'durable_intake_registration_unavailable'
  and not exists (
    select 1
    from veroxa_private.durable_intakes_v1 intake
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'authority-drift'
  ),
  'a stale membership authority version fails closed with zero graph mutation'
);

-- ---------------------------------------------------------------------------
-- Committed history and observed provider evidence are immutable
-- ---------------------------------------------------------------------------

select ok(
  pg_temp.t036_capture_sql($sql$
    update veroxa_private.durable_intake_receipts_v1
    set digest_evidence_state = digest_evidence_state
    where upload_session_id = (
      select upload_session_id from pg_temp.t036_registration_cases
      where case_key = 'success-a'
    )
  $sql$) ->> 'sqlstate' = '55000'
  and pg_temp.t036_capture_sql($sql$
    delete from veroxa_private.durable_intake_registration_admissions_v1
    where id = (
      select registration_admission_id from pg_temp.t036_registration_cases
      where case_key = 'success-a'
    )
  $sql$) ->> 'sqlstate' = '55000'
  and pg_temp.t036_capture_sql($sql$
    delete from veroxa_private.durable_intake_correlation_roots_v1
    where upload_session_id = (
      select upload_session_id from pg_temp.t036_registration_cases
      where case_key = 'success-a'
    )
  $sql$) ->> 'sqlstate' = '55000',
  'receipt, admission, and correlation identity history is immutable'
);

select ok(
  pg_temp.t036_capture_sql($sql$
    update veroxa_private.durable_intake_upload_state_transitions_v1
    set evidence_snapshot_sha256 = evidence_snapshot_sha256
    where upload_session_id = (
      select upload_session_id from pg_temp.t036_registration_cases
      where case_key = 'success-a'
    )
      and to_state = 'accepted'
  $sql$) ->> 'sqlstate' = '55000'
  and pg_temp.t036_capture_sql($sql$
    delete from veroxa_private.durable_intake_upload_state_transitions_v1
    where upload_session_id = (
      select upload_session_id from pg_temp.t036_registration_cases
      where case_key = 'success-a'
    )
      and to_state = 'accepted'
  $sql$) ->> 'sqlstate' = '55000',
  'accepted transition history rejects both UPDATE and DELETE mutations'
);

select ok(
  pg_temp.t036_capture_sql($sql$
    update veroxa_private.durable_intake_rights_instructions_v1
    set canonical_instruction_sha256 = canonical_instruction_sha256
    where upload_session_id = (
      select upload_session_id from pg_temp.t036_registration_cases
      where case_key = 'success-a'
    )
  $sql$) ->> 'sqlstate' = '55000'
  and pg_temp.t036_capture_sql($sql$
    delete from veroxa_private.durable_intake_association_instructions_v1
    where upload_session_id = (
      select upload_session_id from pg_temp.t036_registration_cases
      where case_key = 'success-a'
    )
  $sql$) ->> 'sqlstate' = '55000'
  and pg_temp.t036_capture_sql($sql$
    delete from veroxa_private.durable_intake_audit_events_v1
    where aggregate_id = (
      select upload_session_id from pg_temp.t036_registration_cases
      where case_key = 'success-a'
    )
  $sql$) ->> 'sqlstate' = '55000'
  and pg_temp.t036_capture_sql($sql$
    update veroxa_private.durable_intake_storage_observations_v1
    set updated_at = updated_at
    where id = (
      select storage_observation_id from pg_temp.t036_registration_cases
      where case_key = 'success-a'
    )
  $sql$) ->> 'sqlstate' = '55000',
  'rights, association, audit, and observed provider evidence are immutable'
);

-- ---------------------------------------------------------------------------
-- Stale CAS and every Client-owned recovery attempt fail closed without claim mutation
-- ---------------------------------------------------------------------------

select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000361',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'stale-cas',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'stale-a';

insert into pg_temp.t036_registration_results (result_key, result)
select
  'recovery-mismatch',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'recovery-mismatch-a';

insert into pg_temp.t036_registration_results (result_key, result)
select
  'recovery-valid',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'recovery-valid-a';

insert into pg_temp.t036_registration_results (result_key, result)
select
  'recovery-valid-replay',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'recovery-valid-a';

insert into pg_temp.t036_registration_results (result_key, result)
select
  'association-candidate',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'association-candidate-a';

reset role;

select is(
  (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'stale-cas'),
  '22023',
  'an admission naming a stale session version is ineligible'
);

select ok(
  not exists (
    select 1
    from veroxa_private.durable_intakes_v1 intake
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'stale-a'
  )
  and exists (
    select 1
    from veroxa_private.durable_intake_upload_sessions_v1 upload_session
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = upload_session.id
    where test_case.case_key = 'stale-a'
      and upload_session.state = 'stored_pending_intake'
      and upload_session.state_version = 2
  ),
  'stale admission leaves the graph empty and session version unchanged'
);

select is(
  (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'recovery-mismatch'),
  '22023',
  'mismatched recovery claim fence is ineligible'
);

select ok(
  not exists (
    select 1
    from veroxa_private.durable_intakes_v1 intake
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'recovery-mismatch-a'
  )
  and exists (
    select 1
    from veroxa_private.durable_intake_upload_sessions_v1 upload_session
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = upload_session.id
    join veroxa_private.durable_intake_upload_recovery_bindings_v1 recovery_binding
      on recovery_binding.id = upload_session.active_recovery_binding_id
     and recovery_binding.upload_session_id = upload_session.id
     and recovery_binding.tenant_id = upload_session.tenant_id
     and recovery_binding.restaurant_id = upload_session.restaurant_id
    join veroxa_private.durable_intake_recovery_claims_v1 recovery_claim
      on recovery_claim.id = recovery_binding.recovery_claim_id
     and recovery_claim.tenant_id = recovery_binding.tenant_id
     and recovery_claim.restaurant_id = recovery_binding.restaurant_id
    where test_case.case_key = 'recovery-mismatch-a'
      and upload_session.state = 'reconciling'
      and upload_session.state_version = 3
      and recovery_binding.claim_fence_version = 1
      and recovery_claim.fence_version = 2
      and recovery_claim.state = 'claimed'
      and recovery_claim.claim_token is not null
      and recovery_claim.resolved_at is null
  ),
  'recovery mismatch creates no graph and does not consume or resolve the claim'
);

select ok(
  exists (
    select 1
    from pg_temp.t036_registration_results stored_result
    where stored_result.result_key = 'recovery-valid'
      and stored_result.result ->> 'ok' = 'false'
      and stored_result.result ->> 'sqlstate' = '22023'
      and stored_result.result ->> 'message' =
        'durable_intake_registration_ineligible'
  ),
  'the public Client RPC rejects first-use from reconciling state'
);

select ok(
  not exists (
    select 1
    from pg_temp.t036_registration_cases test_case
    join veroxa_private.durable_intake_registration_admissions_v1 admission
      on admission.id = test_case.registration_admission_id
     and admission.tenant_id = test_case.tenant_id
     and admission.restaurant_id = test_case.tenant_id
    join veroxa_private.durable_intake_upload_sessions_v1 upload_session
      on upload_session.id = test_case.upload_session_id
     and upload_session.tenant_id = test_case.tenant_id
     and upload_session.restaurant_id = test_case.tenant_id
    join veroxa_private.durable_intake_upload_recovery_bindings_v1 recovery_binding
      on recovery_binding.id = admission.recovery_binding_id
     and recovery_binding.upload_session_id = upload_session.id
     and recovery_binding.tenant_id = upload_session.tenant_id
     and recovery_binding.restaurant_id = upload_session.restaurant_id
    join veroxa_private.durable_intake_correlation_roots_v1 root_record
      on root_record.id = recovery_binding.correlation_root_id
     and root_record.upload_session_id = upload_session.id
     and root_record.tenant_id = upload_session.tenant_id
     and root_record.restaurant_id = upload_session.restaurant_id
    join veroxa_private.durable_intake_upload_state_transitions_v1 transition
      on transition.id = upload_session.last_transition_id
     and transition.upload_session_id = upload_session.id
     and transition.tenant_id = upload_session.tenant_id
     and transition.restaurant_id = upload_session.restaurant_id
    join veroxa_private.durable_intakes_v1 intake
      on intake.id = upload_session.accepted_intake_id
     and intake.upload_session_id = upload_session.id
     and intake.tenant_id = upload_session.tenant_id
     and intake.restaurant_id = upload_session.restaurant_id
    join veroxa_private.durable_intake_receipts_v1 receipt
      on receipt.id = upload_session.accepted_receipt_id
     and receipt.intake_id = intake.id
     and receipt.tenant_id = intake.tenant_id
     and receipt.restaurant_id = intake.restaurant_id
    join veroxa_private.durable_intake_processing_jobs_v1 job
      on job.id = receipt.processing_job_id
     and job.initial_receipt_id = receipt.id
     and job.intake_id = intake.id
     and job.tenant_id = intake.tenant_id
     and job.restaurant_id = intake.restaurant_id
    join veroxa_private.durable_intake_audit_events_v1 event_record
      on event_record.correlation_root_id = root_record.id
     and event_record.aggregate_id = upload_session.id
     and event_record.tenant_id = upload_session.tenant_id
     and event_record.restaurant_id = upload_session.restaurant_id
    where test_case.case_key = 'recovery-valid-a'
      and admission.recovery_binding_id is not null
      and upload_session.state = 'accepted'
      and upload_session.state_version = 4
      and upload_session.active_recovery_binding_id is null
      and transition.from_state = 'reconciling'
      and transition.to_state = 'accepted'
      and transition.expected_state_version = 3
      and transition.result_state_version = 4
      and transition.recovery_binding_id = admission.recovery_binding_id
      and transition.accepted_receipt_id = receipt.id
      and intake.correlation_root_id = root_record.id
      and receipt.correlation_root_id = root_record.id
      and job.correlation_root_id = root_record.id
      and transition.correlation_root_id = root_record.id
      and event_record.correlation_root_id = root_record.id
      and (
        select pg_catalog.count(*)
        from veroxa_private.durable_intake_correlation_roots_v1 root_count
        where root_count.upload_session_id = upload_session.id
          and root_count.tenant_id = upload_session.tenant_id
          and root_count.restaurant_id = upload_session.restaurant_id
      ) = 1
  ),
  'the public Client RPC creates no accepted graph from a recovery claim'
);

select ok(
  exists (
    select 1
    from pg_temp.t036_registration_cases test_case
    join veroxa_private.durable_intake_registration_admissions_v1 admission
      on admission.id = test_case.registration_admission_id
     and admission.tenant_id = test_case.tenant_id
     and admission.restaurant_id = test_case.tenant_id
    join veroxa_private.durable_intake_upload_recovery_bindings_v1 recovery_binding
      on recovery_binding.id = admission.recovery_binding_id
     and recovery_binding.upload_session_id = test_case.upload_session_id
     and recovery_binding.tenant_id = admission.tenant_id
     and recovery_binding.restaurant_id = admission.restaurant_id
    join veroxa_private.durable_intake_recovery_claims_v1 recovery_claim
      on recovery_claim.id = recovery_binding.recovery_claim_id
     and recovery_claim.tenant_id = recovery_binding.tenant_id
     and recovery_claim.restaurant_id = recovery_binding.restaurant_id
    where test_case.case_key = 'recovery-valid-a'
      and recovery_binding.claim_kind = 'registration_reconciliation'
      and recovery_binding.expected_state_version = 2
      and recovery_binding.claim_fence_version = 1
      and recovery_binding.binding_operation_id =
        admission.registration_operation_id
      and recovery_claim.fence_version = 1
      and recovery_claim.state = 'claimed'
      and recovery_claim.claim_token is not null
      and recovery_claim.lease_expires_at is not null
      and recovery_claim.next_attempt_at is null
      and recovery_claim.outcome_class is null
      and recovery_claim.resolved_at is null
  ),
  'the Client RPC cannot resolve, close, or consume the worker-owned claim'
);

select ok(
  (
    select replay.result ->> 'sqlstate'
    from pg_temp.t036_registration_results replay
    where replay.result_key = 'recovery-valid-replay'
  ) = (
    select first_result.result ->> 'sqlstate'
    from pg_temp.t036_registration_results first_result
    where first_result.result_key = 'recovery-valid'
  )
  and (
    select replay.result ->> 'ok'
    from pg_temp.t036_registration_results replay
    where replay.result_key = 'recovery-valid-replay'
  ) = 'false'
  and (
    select replay.result ->> 'message'
    from pg_temp.t036_registration_results replay
    where replay.result_key = 'recovery-valid-replay'
  ) = 'durable_intake_registration_ineligible',
  'repeated Client attempts remain safely ineligible without claim mutation'
);

select ok(
  exists (
    select 1
    from pg_temp.t036_registration_results stored_result
    where stored_result.result_key = 'association-candidate'
      and stored_result.result ->> 'ok' = 'true'
      and (
        select pg_catalog.count(*)
        from pg_catalog.jsonb_object_keys(
          stored_result.result -> 'result'
        ) safe_result_field
      ) = 5
      and stored_result.result #>> '{result,semantic_result}' = 'accepted'
      and stored_result.result #>> '{result,digest_verification_state}' =
        'pending_async_verification'
  )
  and exists (
    select 1
    from veroxa_private.durable_intake_association_instructions_v1 association
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = association.upload_session_id
    join veroxa_private.durable_intake_registration_admissions_v1 admission
      on admission.id = test_case.registration_admission_id
     and admission.tenant_id = association.tenant_id
     and admission.restaurant_id = association.restaurant_id
    join public.veroxa_restaurant_truth_fields truth
      on truth.id = association.target_id
     and truth.restaurant_id = association.restaurant_id
    join public.veroxa_restaurant_members confirmer_membership
      on confirmer_membership.restaurant_id = truth.restaurant_id
     and confirmer_membership.user_id = truth.owner_confirmed_by
    join public.veroxa_user_profiles confirmer_profile
      on confirmer_profile.user_id = truth.owner_confirmed_by
    join veroxa_private.durable_intakes_v1 intake
      on intake.association_instruction_id = association.id
     and intake.upload_session_id = association.upload_session_id
     and intake.tenant_id = association.tenant_id
     and intake.restaurant_id = association.restaurant_id
    join veroxa_private.durable_intake_audit_events_v1 audit_event
      on audit_event.aggregate_id = association.upload_session_id
     and audit_event.correlation_root_id = association.correlation_root_id
     and audit_event.event_type = 'durable_intake.accepted.v1'
     and audit_event.tenant_id = association.tenant_id
     and audit_event.restaurant_id = association.restaurant_id
    join veroxa_private.durable_intake_audit_events_v1 association_event
      on association_event.aggregate_id = association.id
     and association_event.correlation_root_id = association.correlation_root_id
     and association_event.event_type =
       'durable_intake.restaurant_association_created.v1'
     and association_event.tenant_id = association.tenant_id
     and association_event.restaurant_id = association.restaurant_id
    where test_case.case_key = 'association-candidate-a'
      and association.association_mode = 'restaurant_supplied_candidate'
      and association.state = 'active_candidate'
      and association.target_type = 'restaurant_truth_field'
      and association.target_id = admission.association_target_id
      and association.target_version = admission.association_target_version
      and association.truth_snapshot_id = truth.id
      and association.truth_snapshot_id = admission.association_truth_snapshot_id
      and association.truth_snapshot_sha256 =
        admission.association_truth_snapshot_sha256
      and association.association_authorization_sha256 =
        veroxa_private.durable_intake_sha256_jsonb_v1(
          pg_catalog.jsonb_build_object(
            'schema', 'veroxa-durable-intake-association-authorization-v1',
            'tenantId', admission.tenant_id,
            'restaurantId', admission.restaurant_id,
            'actorId', admission.actor_id,
            'registrationAdmissionId', admission.id,
            'registrationOperationId', admission.registration_operation_id,
            'authSessionId', admission.auth_session_id,
            'authSessionAal', admission.auth_session_aal,
            'authSessionMethodSha256',
              admission.auth_session_method_sha256,
            'authSessionIssuedAt', admission.auth_session_issued_at,
            'authSessionExpiresAt', admission.auth_session_expires_at,
            'associationMode', admission.association_mode,
            'targetType', admission.association_target_type,
            'targetId', admission.association_target_id,
            'targetVersion', admission.association_target_version,
            'truthSnapshotId', admission.association_truth_snapshot_id,
            'truthSnapshotSha256',
              admission.association_truth_snapshot_sha256,
            'associationSchemaVersion', admission.association_schema_version,
            'associationPolicyVersion', admission.association_policy_version
          )
        )
      and audit_event.applicable_versions ->>
        'associationAuthorizationSha256' =
          association.association_authorization_sha256
      and audit_event.applicable_versions ->> 'associationTargetVersion' =
        association.target_version
      and association_event.subject_kind =
        'durable_intake_association_instruction'
      and association_event.subject_id = association.id
      and association_event.aggregate_kind =
        'durable_intake_association_instruction'
      and association_event.aggregate_sequence = 1
      and association_event.causation_event_id is null
      and association_event.parent_event_id = audit_event.id
      and association_event.before_state is null
      and association_event.after_state = 'active_candidate'
      and association_event.outcome_class = 'created'
      and association_event.reason_class = 'atomic_registration'
      and association_event.semantic_event_key =
        'durable-intake-restaurant-association-created:' ||
          admission.registration_operation_id::text
      and association_event.canonical_event_sha256 <>
        audit_event.canonical_event_sha256
      and association_event.applicable_versions =
        audit_event.applicable_versions
      and association_event.safe_evidence = audit_event.safe_evidence
      and not association_event.external_action_allowed
      and (
        select pg_catalog.count(*)
        from veroxa_private.durable_intake_audit_events_v1 exact_event
        where exact_event.correlation_root_id = association.correlation_root_id
          and exact_event.tenant_id = association.tenant_id
          and exact_event.restaurant_id = association.restaurant_id
      ) = 5
      and truth.field_key = 'menu.primary'
      and truth.section = 'menu'
      and truth.status = 'owner_confirmed'::public.veroxa_truth_status_v1
      and truth.source = 'owner'
      and truth.evidence_class = 'unknown'
      and truth.is_current
      and truth.owner_confirmed_by <> admission.actor_id
      and confirmer_membership.status <>
        'active'::public.veroxa_account_status_v1
      and confirmer_membership.role = 'client'::public.veroxa_role_v1
      and confirmer_profile.status <>
        'active'::public.veroxa_account_status_v1
      and confirmer_profile.role = 'client'::public.veroxa_role_v1
      and pg_catalog.lower(
        association.protected_context::text || truth.value_json::text ||
        audit_event.applicable_versions::text || audit_event.safe_evidence::text
      ) not like '%momo%'
  ),
  'a distinct historical confirmer can back one non-Momo candidate without live delegation'
);

-- A lost acknowledgement remains exactly replayable after the restaurant
-- publishes a current successor. First use already locked and committed the
-- immutable truth snapshot; replay must not reinterpret later restaurant truth.
do $truth_supersession$
declare
  target_truth public.veroxa_restaurant_truth_fields%rowtype;
  target_actor_id uuid;
  prior_request_jwt_claim_sub text;
  prior_request_jwt_claim_role text;
  prior_request_jwt_claims text;
begin
  select truth.*
  into strict target_truth
  from pg_temp.t036_registration_cases test_case
  join veroxa_private.durable_intake_registration_admissions_v1 admission
    on admission.id = test_case.registration_admission_id
  join public.veroxa_restaurant_truth_fields truth
    on truth.id = admission.association_target_id
   and truth.restaurant_id = admission.restaurant_id
  where test_case.case_key = 'association-candidate-a';

  select admission.actor_id
  into strict target_actor_id
  from pg_temp.t036_registration_cases test_case
  join veroxa_private.durable_intake_registration_admissions_v1 admission
    on admission.id = test_case.registration_admission_id
  where test_case.case_key = 'association-candidate-a';

  prior_request_jwt_claim_sub := pg_catalog.current_setting(
    'request.jwt.claim.sub', true
  );
  prior_request_jwt_claim_role := pg_catalog.current_setting(
    'request.jwt.claim.role', true
  );
  prior_request_jwt_claims := pg_catalog.current_setting(
    'request.jwt.claims', true
  );

  begin
    perform pg_temp.t036_set_auth_context(target_actor_id);
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'veroxa-truth-v4:' || target_truth.restaurant_id::text,
        0
      )
    );

    update public.veroxa_restaurant_truth_fields truth
    set is_current = false,
        status = 'superseded'::public.veroxa_truth_status_v1
    where truth.id = target_truth.id;

    insert into public.veroxa_restaurant_truth_fields (
      id, restaurant_id, field_key, section, value_json, status, source,
      is_current, owner_confirmed_by, owner_confirmed_at, supersedes_id,
      created_by
    ) values (
      extensions.gen_random_uuid(), target_truth.restaurant_id,
      target_truth.field_key, target_truth.section,
      pg_catalog.jsonb_build_object(
        'kind', 'restaurant_menu',
        'label', 'T036 restaurant-general successor after lost acknowledgement'
      ),
      'owner_confirmed'::public.veroxa_truth_status_v1,
      'owner', true, target_truth.owner_confirmed_by,
      pg_catalog.clock_timestamp(),
      target_truth.id, target_actor_id
    );
  exception when others then
    perform pg_catalog.set_config(
      'request.jwt.claim.sub',
      coalesce(prior_request_jwt_claim_sub, ''),
      true
    );
    perform pg_catalog.set_config(
      'request.jwt.claim.role',
      coalesce(prior_request_jwt_claim_role, ''),
      true
    );
    perform pg_catalog.set_config(
      'request.jwt.claims',
      coalesce(prior_request_jwt_claims, ''),
      true
    );
    raise;
  end;

  perform pg_catalog.set_config(
    'request.jwt.claim.sub',
    coalesce(prior_request_jwt_claim_sub, ''),
    true
  );
  perform pg_catalog.set_config(
    'request.jwt.claim.role',
    coalesce(prior_request_jwt_claim_role, ''),
    true
  );
  perform pg_catalog.set_config(
    'request.jwt.claims',
    coalesce(prior_request_jwt_claims, ''),
    true
  );
end
$truth_supersession$;

select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000361',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'association-candidate-replay-after-supersession',
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key = 'association-candidate-a';

reset role;

select ok(
  (
    select replay_result.result -> 'result'
    from pg_temp.t036_registration_results replay_result
    where replay_result.result_key =
      'association-candidate-replay-after-supersession'
  ) = (
    select first_result.result -> 'result'
    from pg_temp.t036_registration_results first_result
    where first_result.result_key = 'association-candidate'
  )
  and (
    select pg_catalog.count(*)
    from veroxa_private.durable_intakes_v1 intake
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'association-candidate-a'
  ) = 1
  and (
    select pg_catalog.count(*)
    from veroxa_private.durable_intake_audit_events_v1 event_record
    join veroxa_private.durable_intakes_v1 intake
      on intake.correlation_root_id = event_record.correlation_root_id
     and intake.tenant_id = event_record.tenant_id
     and intake.restaurant_id = event_record.restaurant_id
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key = 'association-candidate-a'
  ) = 5
  and exists (
    select 1
    from pg_temp.t036_registration_cases test_case
    join veroxa_private.durable_intake_registration_admissions_v1 admission
      on admission.id = test_case.registration_admission_id
    join veroxa_private.durable_intake_association_instructions_v1 association
      on association.upload_session_id = test_case.upload_session_id
     and association.target_id = admission.association_target_id
     and association.target_version = admission.association_target_version
     and association.truth_snapshot_sha256 =
       admission.association_truth_snapshot_sha256
    join public.veroxa_restaurant_truth_fields old_truth
      on old_truth.id = admission.association_target_id
     and old_truth.status = 'superseded'::public.veroxa_truth_status_v1
     and not old_truth.is_current
    join public.veroxa_restaurant_truth_fields successor_truth
      on successor_truth.supersedes_id = old_truth.id
     and successor_truth.restaurant_id = old_truth.restaurant_id
     and successor_truth.field_key = old_truth.field_key
     and successor_truth.is_current
     and successor_truth.status =
       'owner_confirmed'::public.veroxa_truth_status_v1
    where test_case.case_key = 'association-candidate-a'
  ),
  'lost-ack replay stays byte-identical after the bound truth is superseded'
);

-- Every first-use truth mismatch is exercised in an isolated subtransaction,
-- so intentionally malformed deferred graphs never survive to test commit.
select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000362',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
values
  ('truth-negative-wrong-tenant',
    pg_temp.t036_probe_truth_case_v1(
      'truth-negative-wrong-tenant', 'wrong_tenant')),
  ('truth-negative-unsupported-key',
    pg_temp.t036_probe_truth_case_v1(
      'truth-negative-unsupported-key', 'unsupported_key')),
  ('truth-negative-wrong-target-version',
    pg_temp.t036_probe_truth_case_v1(
      'truth-negative-wrong-target-version', 'wrong_target_version')),
  ('truth-negative-snapshot-hash',
    pg_temp.t036_probe_truth_case_v1(
      'truth-negative-snapshot-hash', 'snapshot_hash_drift')),
  ('truth-negative-noncurrent',
    pg_temp.t036_probe_truth_case_v1(
      'truth-negative-noncurrent', 'noncurrent')),
  ('truth-negative-superseded',
    pg_temp.t036_probe_truth_case_v1(
      'truth-negative-superseded', 'superseded')),
  ('truth-negative-unconfirmed',
    pg_temp.t036_probe_truth_case_v1(
      'truth-negative-unconfirmed', 'unconfirmed')),
  ('truth-negative-source',
    pg_temp.t036_probe_truth_case_v1(
      'truth-negative-source', 'source_mismatch')),
  ('truth-structural-unsupported-type',
    pg_temp.t036_probe_truth_case_v1(
      'truth-structural-unsupported-type', 'unsupported_type')),
  ('truth-structural-snapshot-id',
    pg_temp.t036_probe_truth_case_v1(
      'truth-structural-snapshot-id', 'snapshot_id_drift')),
  ('truth-structural-missing-confirmation',
    pg_temp.t036_probe_truth_case_v1(
      'truth-structural-missing-confirmation', 'missing_confirmation'));

reset role;

select ok(
  (
    select pg_catalog.count(*)
    from pg_temp.t036_registration_results result_record
    where result_record.result_key like 'truth-negative-%'
      and result_record.result ->> 'sqlstate' = '22023'
      and result_record.result ->> 'message' =
        'durable_intake_registration_ineligible'
      and (result_record.result ->> 'graph_count')::bigint = 0
      and result_record.result ->> 'session_state' =
        'stored_pending_intake'
      and (result_record.result ->> 'session_version')::bigint = 2
  ) = 8
  and not exists (
    select 1
    from pg_temp.t036_registration_cases test_case
    where test_case.case_key like 'truth-negative-%'
  ),
  'wrong tenant, key, version, snapshot, currentness, status, and source all fail closed with zero graph'
);

select ok(
  (
    select pg_catalog.count(*)
    from pg_temp.t036_registration_results result_record
    where result_record.result_key like 'truth-structural-%'
      and result_record.result ->> 'sqlstate' = '23514'
      and (result_record.result ->> 'graph_count')::bigint = 0
  ) = 3
  and not exists (
    select 1
    from pg_temp.t036_registration_cases test_case
    where test_case.case_key like 'truth-structural-%'
  ),
  'unsupported target type, divergent snapshot identity, and missing confirmation are schema-rejected with zero graph'
);

select is(
  pg_temp.t036_probe_cross_session_transition_v1() ->> 'sqlstate',
  '23503',
  'accepted session R1 cannot point at same-tenant accepted transition R2'
);
insert into pg_temp.t036_registration_results (result_key, result)
values (
  'recovery-wrong-root',
  pg_temp.t036_probe_wrong_recovery_root_v1()
);

select ok(
  (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'recovery-wrong-root') = '22023'
  and
  (select result ->> 'message'
   from pg_temp.t036_registration_results
   where result_key = 'recovery-wrong-root') =
    'durable_intake_registration_ineligible'
  and not exists (
    select 1
    from pg_temp.t036_registration_cases test_case
    where test_case.case_key = 'recovery-wrong-root-a'
  ),
  'the public Client path cannot exercise or fork recovery-root ownership'
);

-- ---------------------------------------------------------------------------
-- Restaurant-general rollout, authorization, and quota eligibility registry
-- ---------------------------------------------------------------------------

select pg_temp.t036_seed_registration_case(
  'eligibility-negative-stale',
  '26000000-0000-4000-8000-000000000361',
  '16000000-0000-4000-8000-000000000361',
  2, false, false, interval '30 minutes', 'stale'
);
select pg_catalog.pg_sleep(5.2);

select pg_temp.t036_seed_registration_case(
  'eligibility-negative-superseded',
  '26000000-0000-4000-8000-000000000361',
  '16000000-0000-4000-8000-000000000361',
  2, false, false, interval '30 minutes', 'superseded'
);
select pg_temp.t036_seed_registration_case(
  'eligibility-negative-disabled',
  '26000000-0000-4000-8000-000000000361',
  '16000000-0000-4000-8000-000000000361',
  2, false, false, interval '30 minutes', 'disabled'
);
select pg_temp.t036_seed_registration_case(
  'eligibility-negative-emergency',
  '26000000-0000-4000-8000-000000000361',
  '16000000-0000-4000-8000-000000000361',
  2, false, false, interval '30 minutes', 'emergency_stop'
);
select pg_temp.t036_seed_registration_case(
  'eligibility-negative-quota',
  '26000000-0000-4000-8000-000000000361',
  '16000000-0000-4000-8000-000000000361',
  2, false, false, interval '30 minutes', 'quota_exhausted'
);

select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000361',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
select
  'registry-' || test_case.case_key,
  pg_temp.t036_call_registration(
    test_case.registration_admission_id,
    test_case.registration_request_sha256
  )
from pg_temp.t036_registration_cases test_case
where test_case.case_key like 'eligibility-negative-%'
order by test_case.case_key;

insert into pg_temp.t036_registration_results (result_key, result)
values
  (
    'registry-eligibility-negative-missing',
    pg_temp.t036_probe_invalid_fixture_v1(
      'eligibility-negative-missing', 'missing', false
    )
  ),
  (
    'registry-eligibility-negative-version',
    pg_temp.t036_probe_invalid_fixture_v1(
      'eligibility-negative-version', 'version_mismatch', false
    )
  ),
  (
    'intent-deadline-mismatch',
    pg_temp.t036_probe_invalid_fixture_v1(
      'intent-deadline-mismatch', 'valid', true
    )
  );

reset role;

select ok(
  exists (
    select 1
    from pg_temp.t036_registration_cases test_case
    join veroxa_private.durable_intake_registration_admissions_v1 admission
      on admission.id = test_case.registration_admission_id
    join veroxa_private.durable_intake_registration_eligibility_decisions_v1 decision_record
      on decision_record.id = admission.eligibility_decision_id
     and decision_record.decision_version = admission.eligibility_decision_version
     and decision_record.canonical_decision_sha256 =
       admission.eligibility_decision_sha256
     and decision_record.capability_binding_sha256 =
       admission.eligibility_capability_binding_sha256
    where test_case.case_key = 'success-a'
      and decision_record.rollout_enabled
      and not decision_record.emergency_stop_active
      and decision_record.authorization_result = 'allowed'
      and decision_record.quota_result = 'allowed'
      and decision_record.eligibility_result = 'allowed'
      and decision_record.expires_at > pg_catalog.clock_timestamp()
      and not exists (
        select 1
        from veroxa_private.durable_intake_registration_eligibility_decisions_v1 successor
        where successor.supersedes_decision_id = decision_record.id
      )
  ),
  'a current enabled restaurant-general decision with reserved quota permits registration'
);

select ok(
  (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'registry-eligibility-negative-missing') = '42501'
  and (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'registry-eligibility-negative-version') = '42501'
  and not exists (
    select 1
    from pg_temp.t036_registration_results result_record
    where result_record.result_key in (
      'registry-eligibility-negative-stale',
      'registry-eligibility-negative-superseded',
      'registry-eligibility-negative-disabled',
      'registry-eligibility-negative-emergency',
      'registry-eligibility-negative-quota'
    )
      and result_record.result ->> 'sqlstate' <> '22023'
  )
  and not exists (
    select 1
    from veroxa_private.durable_intakes_v1 intake
    join pg_temp.t036_registration_cases test_case
      on test_case.upload_session_id = intake.upload_session_id
    where test_case.case_key like 'eligibility-negative-%'
  ),
  'missing, stale, superseded, stopped, blocked-quota, and mismatched decisions fail closed'
);

select ok(
  not exists (
    select 1
    from pg_catalog.pg_attribute attribute
    where attribute.attrelid =
      'veroxa_private.durable_intake_registration_eligibility_decisions_v1'::pg_catalog.regclass
      and not attribute.attisdropped
      and attribute.attname ilike '%momo%'
  )
  and not exists (
    select 1
    from veroxa_private.durable_intake_registration_eligibility_decisions_v1 decision_record
    where pg_catalog.to_jsonb(decision_record)::text ilike '%momo%'
  ),
  'eligibility is restaurant-general and contains no Momo identifier or ontology'
);

select ok(
  (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'intent-deadline-mismatch') = '22023'
  and not exists (
    select 1
    from pg_temp.t036_registration_cases test_case
    where test_case.case_key = 'intent-deadline-mismatch'
  )
  and exists (
    select 1
    from pg_catalog.pg_constraint constraint_record
    where constraint_record.conrelid =
      'veroxa_private.durable_intake_upload_sessions_v1'::pg_catalog.regclass
      and constraint_record.conname =
        'durable_upload_session_intent_deadline_fk'
      and pg_catalog.pg_get_constraintdef(constraint_record.oid)
        like '%upload_intent_id, transfer_expires_at, client_retry_expires_at%'
  ),
  'session deadlines must exactly equal the locked intent and cannot extend authority'
);

-- ---------------------------------------------------------------------------
-- Browser/request roles cannot bypass the dormant RPC or private relations
-- ---------------------------------------------------------------------------

-- Preserve these deliberately nonexistent request identities so the wrapper
-- does not normalize them through a synthetic auth-context row before the
-- database checks the direct RPC EXECUTE privilege.
select pg_catalog.set_config(
  't036.preserve_explicit_auth_claims', 'on', true
);
select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '00000000-0000-4000-8000-000000000036',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'anon', true);
set local role anon;

insert into pg_temp.t036_registration_results (result_key, result)
values (
  'anon-rpc-denied',
  pg_temp.t036_call_registration(
    '00000000-0000-4000-8000-000000000036',
    pg_catalog.repeat('0', 64)
  )
);

reset role;

select is(
  (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'anon-rpc-denied'),
  '42501',
  'anon cannot execute the dormant registration RPC directly'
);

select pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
set local role service_role;

insert into pg_temp.t036_registration_results (result_key, result)
values (
  'service-rpc-denied',
  pg_temp.t036_call_registration(
    '00000000-0000-4000-8000-000000000036',
    pg_catalog.repeat('0', 64)
  )
);

reset role;

select is(
  (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'service-rpc-denied'),
  '42501',
  'service_role receives no accidental direct RPC execution grant'
);

select pg_catalog.set_config(
  't036.preserve_explicit_auth_claims', 'off', true
);
select pg_catalog.set_config(
  'request.jwt.claim.sub',
  '16000000-0000-4000-8000-000000000361',
  true
);
select pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

insert into pg_temp.t036_registration_results (result_key, result)
values (
  'direct-table-read-denied',
  pg_temp.t036_capture_sql(
    'select pg_catalog.count(*) from veroxa_private.durable_intake_registration_admissions_v1'
  )
), (
  'direct-table-write-denied',
  pg_temp.t036_capture_sql(
    'delete from veroxa_private.durable_intake_registration_admissions_v1'
  )
);

reset role;

select is(
  (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'direct-table-read-denied'),
  '42501',
  'authenticated callers cannot read trusted registration admissions directly'
);

select is(
  (select result ->> 'sqlstate'
   from pg_temp.t036_registration_results
   where result_key = 'direct-table-write-denied'),
  '42501',
  'authenticated callers cannot mutate trusted registration admissions directly'
);

-- ---------------------------------------------------------------------------
-- Final authority and digest-boundary readback
-- ---------------------------------------------------------------------------

select ok(
  (select pg_catalog.count(*)
   from veroxa_private.durable_intake_digest_evidence_v1) = 0
  and not exists (
    select 1
    from veroxa_private.durable_intake_receipts_v1 receipt
    where receipt.digest_evidence_state <> 'pending_async_verification'
       or receipt.external_action_allowed
  )
  and not exists (
    select 1
    from veroxa_private.durable_intake_processing_jobs_v1 job
    where job.external_action_allowed or job.provider_execution_allowed
  )
  and not exists (
    select 1
    from veroxa_private.durable_intake_upload_sessions_v1 upload_session
    where upload_session.external_action_allowed
       or upload_session.provider_execution_allowed
       or upload_session.deletion_allowed
  )
  and not exists (
    select 1
    from veroxa_private.durable_intake_registration_admissions_v1 admission
    where admission.external_action_allowed
       or admission.provider_execution_allowed
       or admission.deletion_allowed
  ),
  'registration creates pending receipts only, no digest evidence or action authority'
);

-- Restore the exact inherited pilot trigger before pgTAP finish. This check
-- proves the test-only exception did not leak to any other truth-table trigger;
-- the enclosing rollback independently restores all DDL if an earlier failure
-- aborts this script before reaching here.
do $t036_restore_legacy_truth_scope$
begin
  execute 'alter table public.veroxa_restaurant_truth_fields enable trigger veroxa_restaurant_truth_fields_momo_scope';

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
    raise exception 't036_legacy_truth_scope_restore_failed';
  end if;
end
$t036_restore_legacy_truth_scope$;

select * from finish();
rollback;
