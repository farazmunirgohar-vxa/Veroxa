begin;

select plan(12);

select ok(
  to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  ) is not null,
  'one versioned atomic durable-intake registration RPC exists'
);

select ok(
  coalesce((
    select routine.prosecdef
    from pg_catalog.pg_proc routine
    where routine.oid = to_regprocedure(
      'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
    )
  ), false),
  'the protected RPC is security definer'
);

select ok(
  coalesce((
    select 'search_path=""' = any(routine.proconfig)
    from pg_catalog.pg_proc routine
    where routine.oid = to_regprocedure(
      'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
    )
  ), false),
  'the security-definer RPC has an empty search path'
);

select ok(
  not pg_catalog.has_function_privilege(
    'anon',
    to_regprocedure('public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'),
    'execute'
  )
  and pg_catalog.has_function_privilege(
    'authenticated',
    to_regprocedure('public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'),
    'execute'
  )
  and not pg_catalog.has_function_privilege(
    'service_role',
    to_regprocedure('public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'),
    'execute'
  ),
  'only authenticated callers receive direct execute authority'
);

select ok(
  pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) like '%auth.uid()%'
  and pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) like '%actor_has_supported_operational_membership_v1%'
  and pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) like '%client''::public.veroxa_role_v1%',
  'actor identity and current tenant membership are rechecked inside the boundary'
);

select ok(
  pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) like '%pg_advisory_xact_lock%'
  and pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) like '%for update%'
  and pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) like '%state_version = p_expected_state_version%',
  'idempotency, ordered row locks, and final compare-and-swap are enforced'
);

select ok(
  pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) like '%v_computed_request_sha256 is distinct from p_registration_request_sha256%'
  and pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) like '%durable_intake_registration_replay_conflict_v1%',
  'the server re-derives request identity and rejects mismatched replay'
);

select ok(
  pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) like '%pending_async_verification%'
  and pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) not like '%observed_content_sha256%'
  and pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) not like '%content_digest%'
  and pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) not like '%full_byte_sha256%',
  'accepted receipt remains digest-pending under ERR-T026-DIGEST-BOUNDARY-001'
);

select ok(
  pg_catalog.pg_get_function_result(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) = 'TABLE(semantic_result text, replayed boolean, client_receipt_handle uuid, client_intake_handle uuid, client_correlation_handle uuid, state_version bigint, accepted_at timestamp with time zone)',
  'result projection exposes only semantic status and opaque client handles'
);

select ok(
  pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) like '%durable_intake_correlation_roots_v1%'
  and pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) like '%durable_intake_rights_instructions_v1%'
  and pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) like '%durable_intake_association_instructions_v1%'
  and pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) like '%durable_intake_processing_jobs_v1%'
  and pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) like '%durable_intake_upload_state_transitions_v1%',
  'one transaction writes the complete initial durable graph and state event'
);

select ok(
  (select pg_catalog.count(*) = 5
   from pg_catalog.pg_trigger trigger_row
   where trigger_row.tgname in (
     'durable_intake_correlation_roots_immutable_v1',
     'durable_intake_rights_instructions_immutable_v1',
     'durable_intake_association_instructions_immutable_v1',
     'durable_intake_receipts_immutable_v1',
     'durable_intake_audit_events_immutable_v1'
   ) and not trigger_row.tgisinternal),
  'registration history is append-only while future job transitions remain possible'
);

select ok(
  pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) not like '%storage.objects%'
  and pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) not like '%net.http%'
  and pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) not like '%extensions.http%'
  and pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) not like '%provider_execution_allowed = true%'
  and pg_catalog.pg_get_functiondef(to_regprocedure(
    'public.veroxa_register_durable_intake_v1(uuid,uuid,text,bigint,integer,integer,text,text,text,jsonb,text,text,text,jsonb,text,text,timestamptz,text,uuid,text,uuid,text,jsonb,integer)'
  )) not like '%external_action_allowed = true%',
  'registration performs no storage, provider, or external action'
);

select * from finish();
rollback;
