-- T036: atomic durable-intake registration RPC.
--
-- This forward-only migration installs one authenticated transaction boundary
-- between a browser-independent storage observation and durable processing.
-- The caller supplies opaque identifiers, versioned instruction inputs, and a
-- canonical request SHA-256. The database re-derives that request hash, locks
-- every authoritative row in a stable order, and supplies every committed ID,
-- timestamp, graph hash, receipt handle, and job hash.
--
-- The accepted receipt deliberately records only pending_async_verification.
-- It never claims a full-byte digest. A later browser-independent verifier may
-- append authoritative digest evidence without mutating this receipt.
--
-- No statement reads object bytes, invokes a provider, performs an external
-- write, or permits deletion, publishing, scheduling, or deployment.

create or replace function public.veroxa_register_durable_intake_v1(
  p_upload_session_id uuid,
  p_registration_operation_id uuid,
  p_registration_request_sha256 text,
  p_expected_state_version bigint,
  p_contract_version integer,
  p_schema_version integer,
  p_policy_version text,
  p_rights_provenance_class text,
  p_rights_attestation_version text,
  p_rights_private_use_scopes jsonb,
  p_association_mode text,
  p_workflow_graph_id text,
  p_workflow_version text,
  p_rights_restrictions jsonb default '{}'::jsonb,
  p_rights_evidence_class text default null,
  p_rights_evidence_reference text default null,
  p_rights_expires_at timestamptz default null,
  p_association_target_type text default null,
  p_association_target_id uuid default null,
  p_association_target_version text default null,
  p_association_truth_snapshot_id uuid default null,
  p_association_truth_snapshot_sha256 text default null,
  p_association_protected_context jsonb default '{}'::jsonb,
  p_max_attempts integer default 10
)
returns table (
  semantic_result text,
  replayed boolean,
  client_receipt_handle uuid,
  client_intake_handle uuid,
  client_correlation_handle uuid,
  state_version bigint,
  accepted_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_session veroxa_private.durable_intake_upload_sessions_v1%rowtype;
  v_locked_session veroxa_private.durable_intake_upload_sessions_v1%rowtype;
  v_intent veroxa_private.durable_intake_upload_intents_v1%rowtype;
  v_binding veroxa_private.durable_intake_object_bindings_v1%rowtype;
  v_observation veroxa_private.durable_intake_storage_observations_v1%rowtype;
  v_existing_intake veroxa_private.durable_intakes_v1%rowtype;
  v_existing_receipt veroxa_private.durable_intake_receipts_v1%rowtype;
  v_request_payload jsonb;
  v_computed_request_sha256 text;
  v_root_id uuid := extensions.gen_random_uuid();
  v_rights_id uuid := extensions.gen_random_uuid();
  v_association_id uuid := extensions.gen_random_uuid();
  v_intake_id uuid := extensions.gen_random_uuid();
  v_job_id uuid := extensions.gen_random_uuid();
  v_receipt_id uuid := extensions.gen_random_uuid();
  v_audit_event_id uuid := extensions.gen_random_uuid();
  v_transition_id uuid := extensions.gen_random_uuid();
  v_safe_correlation_id uuid := extensions.gen_random_uuid();
  v_client_receipt_handle uuid := extensions.gen_random_uuid();
  v_client_intake_handle uuid := extensions.gen_random_uuid();
  v_client_correlation_handle uuid := extensions.gen_random_uuid();
  v_accepted_at timestamptz;
  v_result_state_version bigint;
  v_root_sha256 text;
  v_rights_sha256 text;
  v_association_sha256 text;
  v_intake_sha256 text;
  v_job_input_sha256 text;
  v_job_idempotency_sha256 text;
  v_receipt_sha256 text;
  v_audit_sha256 text;
  v_evidence_snapshot_sha256 text;
  v_state_sha256 text;
begin
  if v_actor_id is null then
    raise exception using errcode = '42501',
      message = 'durable_intake_authentication_required_v1';
  end if;

  if p_upload_session_id is null
     or p_registration_operation_id is null
     or p_registration_request_sha256 is null
     or p_registration_request_sha256 !~ '^[0-9a-f]{64}$'
     or p_expected_state_version is null
     or p_expected_state_version < 1
     or p_contract_version is null
     or p_contract_version < 1
     or p_schema_version is null
     or p_schema_version < 1
     or p_policy_version is null
     or pg_catalog.char_length(p_policy_version) not between 1 and 128
     or p_workflow_graph_id is null
     or pg_catalog.char_length(p_workflow_graph_id) not between 1 and 128
     or p_workflow_version is null
     or pg_catalog.char_length(p_workflow_version) not between 1 and 128
     or p_max_attempts is null
     or p_max_attempts not between 1 and 20 then
    raise exception using errcode = '22023',
      message = 'durable_intake_registration_contract_required_v1';
  end if;

  if p_rights_provenance_class is null
     or p_rights_provenance_class not in (
       'restaurant_created', 'restaurant_owned', 'licensed',
       'commissioned', 'other_supported'
     )
     or p_rights_attestation_version is null
     or pg_catalog.char_length(p_rights_attestation_version) not between 1 and 128
     or pg_catalog.jsonb_typeof(p_rights_private_use_scopes) is distinct from 'array'
     or pg_catalog.jsonb_array_length(p_rights_private_use_scopes) not between 1 and 8
     or not p_rights_private_use_scopes <@
       '["storage","technical_verification","safe_transformation","internal_assessment","package_preparation","internal_team_review"]'::jsonb
     or pg_catalog.jsonb_typeof(p_rights_restrictions) is distinct from 'object'
     or (p_rights_evidence_reference is not null and
       pg_catalog.char_length(p_rights_evidence_reference) not between 1 and 256) then
    raise exception using errcode = '22023',
      message = 'durable_intake_rights_contract_required_v1';
  end if;

  if p_association_mode is null
     or p_association_mode not in ('unassociated', 'restaurant_supplied_candidate')
     or pg_catalog.jsonb_typeof(p_association_protected_context) is distinct from 'object'
     or (
       p_association_mode = 'unassociated' and (
         p_association_target_type is not null
         or p_association_target_id is not null
         or p_association_target_version is not null
         or p_association_truth_snapshot_id is not null
         or p_association_truth_snapshot_sha256 is not null
       )
     )
     or (
       p_association_mode = 'restaurant_supplied_candidate' and (
         p_association_target_type is null
         or p_association_target_id is null
         or p_association_target_version is null
         or p_association_truth_snapshot_id is null
         or p_association_truth_snapshot_sha256 !~ '^[0-9a-f]{64}$'
       )
     ) then
    raise exception using errcode = '22023',
      message = 'durable_intake_association_contract_required_v1';
  end if;

  -- This JSON shape is the only accepted caller-side request-hash contract.
  -- jsonb text is stable and key ordered; the server always re-derives it.
  v_request_payload := pg_catalog.jsonb_build_object(
    'association', pg_catalog.jsonb_build_object(
      'mode', p_association_mode,
      'protectedContext', p_association_protected_context,
      'targetId', p_association_target_id,
      'targetType', p_association_target_type,
      'targetVersion', p_association_target_version,
      'truthSnapshotId', p_association_truth_snapshot_id,
      'truthSnapshotSha256', p_association_truth_snapshot_sha256
    ),
    'contractVersion', p_contract_version,
    'expectedStateVersion', p_expected_state_version,
    'maxAttempts', p_max_attempts,
    'operationId', p_registration_operation_id,
    'policyVersion', p_policy_version,
    'rights', pg_catalog.jsonb_build_object(
      'attestationVersion', p_rights_attestation_version,
      'evidenceClass', p_rights_evidence_class,
      'evidenceReference', p_rights_evidence_reference,
      'expiresAt', p_rights_expires_at,
      'privateUseScopes', p_rights_private_use_scopes,
      'provenanceClass', p_rights_provenance_class,
      'restrictions', p_rights_restrictions
    ),
    'schemaVersion', p_schema_version,
    'uploadSessionId', p_upload_session_id,
    'workflowGraphId', p_workflow_graph_id,
    'workflowVersion', p_workflow_version
  );
  v_computed_request_sha256 := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(v_request_payload::text, 'UTF8'),
      'sha256'
    ),
    'hex'
  );
  if v_computed_request_sha256 is distinct from p_registration_request_sha256 then
    raise exception using errcode = '22023',
      message = 'durable_intake_request_hash_mismatch_v1';
  end if;

  -- Read only enough immutable identity to establish the stable tenant lock.
  select candidate.* into v_session
  from veroxa_private.durable_intake_upload_sessions_v1 candidate
  where candidate.id = p_upload_session_id;
  if v_session.id is null then
    raise exception using errcode = '23503',
      message = 'durable_intake_upload_session_required_v1';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'durable-intake-registration-v1:' || v_session.tenant_id::text || ':' ||
      p_registration_operation_id::text,
    0
  ));

  -- Deterministic row-lock order: intent, session, object binding, observation.
  select candidate.* into v_intent
  from veroxa_private.durable_intake_upload_intents_v1 candidate
  where candidate.id = v_session.upload_intent_id
    and candidate.tenant_id = v_session.tenant_id
    and candidate.restaurant_id = v_session.restaurant_id
  for update;

  select candidate.* into v_locked_session
  from veroxa_private.durable_intake_upload_sessions_v1 candidate
  where candidate.id = p_upload_session_id
  for update;

  if v_locked_session.id is null
     or v_intent.id is null
     or v_locked_session.tenant_id is distinct from v_session.tenant_id
     or v_locked_session.restaurant_id is distinct from v_session.restaurant_id
     or v_locked_session.upload_intent_id is distinct from v_session.upload_intent_id then
    raise exception using errcode = '23514',
      message = 'durable_intake_authoritative_graph_conflict_v1';
  end if;
  v_session := v_locked_session;

  select candidate.* into v_binding
  from veroxa_private.durable_intake_object_bindings_v1 candidate
  where candidate.id = v_session.object_binding_id
    and candidate.tenant_id = v_session.tenant_id
    and candidate.restaurant_id = v_session.restaurant_id
  for update;

  select candidate.* into v_observation
  from veroxa_private.durable_intake_storage_observations_v1 candidate
  where candidate.id = v_session.storage_observation_id
    and candidate.object_binding_id = v_session.object_binding_id
    and candidate.tenant_id = v_session.tenant_id
    and candidate.restaurant_id = v_session.restaurant_id
  for update;

  if v_session.actor_id is distinct from v_actor_id
     or v_intent.actor_id is distinct from v_actor_id
     or not veroxa_private.actor_has_supported_operational_membership_v1(
       v_session.restaurant_id,
       v_actor_id,
       'client'::public.veroxa_role_v1
     )
     or not exists (
       select 1
       from public.veroxa_restaurants restaurant
       where restaurant.id = v_session.restaurant_id
         and restaurant.status::text = 'active'
     ) then
    raise exception using errcode = '42501',
      message = 'durable_intake_actor_authority_required_v1';
  end if;

  -- Unknown-commit recovery: exact replay returns the original complete graph.
  select candidate.* into v_existing_intake
  from veroxa_private.durable_intakes_v1 candidate
  where candidate.tenant_id = v_session.tenant_id
    and candidate.restaurant_id = v_session.restaurant_id
    and candidate.upload_session_id = p_upload_session_id;
  if v_existing_intake.id is not null then
    if v_existing_intake.registration_operation_id is distinct from
         p_registration_operation_id
       or v_existing_intake.registration_request_sha256 is distinct from
         p_registration_request_sha256
       or v_existing_intake.actor_id is distinct from v_actor_id then
      raise exception using errcode = '23505',
        message = 'durable_intake_registration_replay_conflict_v1';
    end if;
    select candidate.* into strict v_existing_receipt
    from veroxa_private.durable_intake_receipts_v1 candidate
    where candidate.intake_id = v_existing_intake.id
      and candidate.tenant_id = v_existing_intake.tenant_id
      and candidate.restaurant_id = v_existing_intake.restaurant_id;
    if v_session.state is distinct from 'accepted'
       or v_session.accepted_intake_id is distinct from v_existing_intake.id
       or v_session.accepted_receipt_id is distinct from v_existing_receipt.id
       or v_session.accepted_correlation_root_id is distinct from
         v_existing_intake.correlation_root_id then
      raise exception using errcode = '23514',
        message = 'durable_intake_registration_replay_incomplete_v1';
    end if;
    return query select
      'accepted'::text,
      true,
      v_existing_receipt.client_receipt_handle,
      v_existing_receipt.client_intake_handle,
      v_existing_receipt.client_correlation_handle,
      v_session.state_version,
      v_existing_receipt.accepted_at;
    return;
  end if;

  if v_session.state is distinct from 'stored_pending_intake'
     or v_session.state_version is distinct from p_expected_state_version
     or v_session.active_transfer_claim_id is not null
     or v_session.active_recovery_binding_id is not null
     or v_session.accepted_intake_id is not null
     or v_session.accepted_receipt_id is not null
     or v_session.accepted_correlation_root_id is not null
     or v_session.empty_terminal_receipt_id is not null
     or v_session.contract_version is distinct from p_contract_version
     or v_session.schema_version is distinct from p_schema_version
     or v_session.policy_version is distinct from p_policy_version
     or v_intent.contract_version is distinct from p_contract_version
     or v_intent.schema_version is distinct from p_schema_version
     or v_intent.policy_version is distinct from p_policy_version
     or v_intent.client_retry_expires_at <= pg_catalog.clock_timestamp()
     or (p_rights_expires_at is not null and
       p_rights_expires_at <= pg_catalog.clock_timestamp()) then
    raise exception using errcode = '23514',
      message = 'durable_intake_session_not_registration_eligible_v1';
  end if;

  if v_binding.id is null
     or v_observation.id is null
     or v_binding.upload_intent_id is distinct from v_intent.id
     or v_binding.upload_session_id is distinct from p_upload_session_id
     or not v_binding.write_once
     or v_binding.overwrite_allowed
     or v_observation.observation_state is distinct from 'observed'
     or v_observation.provider_object_id is null
     or v_observation.observed_byte_length is distinct from
       v_binding.declared_byte_length
     or v_observation.observed_content_type is distinct from
       v_binding.declared_mime_type
     or v_observation.observation_tokens_sha256 is null
     or v_observation.canonical_observation_sha256 is null
     or v_observation.observed_at is null then
    raise exception using errcode = '23514',
      message = 'durable_intake_storage_observation_incomplete_v1';
  end if;

  v_accepted_at := pg_catalog.clock_timestamp();
  v_result_state_version := v_session.state_version + 1;

  v_root_sha256 := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'objectBindingId', v_binding.id,
      'rootId', v_root_id,
      'schemaVersion', p_schema_version,
      'storageObservationId', v_observation.id,
      'tenantId', v_session.tenant_id,
      'uploadIntentId', v_intent.id,
      'uploadSessionId', v_session.id
    )::text, 'UTF8'), 'sha256'), 'hex');

  v_rights_sha256 := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'actorId', v_actor_id,
      'attestationVersion', p_rights_attestation_version,
      'correlationRootId', v_root_id,
      'effectiveAt', v_accepted_at,
      'evidenceClass', p_rights_evidence_class,
      'evidenceReference', p_rights_evidence_reference,
      'expiresAt', p_rights_expires_at,
      'instructionId', v_rights_id,
      'objectBindingId', v_binding.id,
      'policyVersion', p_policy_version,
      'privateUseScopes', p_rights_private_use_scopes,
      'provenanceClass', p_rights_provenance_class,
      'restrictions', p_rights_restrictions,
      'schemaVersion', p_schema_version,
      'storageObservationId', v_observation.id
    )::text, 'UTF8'), 'sha256'), 'hex');

  v_association_sha256 := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(pg_catalog.jsonb_build_object(
      'actorId', v_actor_id,
      'associationMode', p_association_mode,
      'correlationRootId', v_root_id,
      'effectiveAt', v_accepted_at,
      'instructionId', v_association_id,
      'objectBindingId', v_binding.id,
      'policyVersion', p_policy_version,
      'protectedContext', p_association_protected_context,
      'rightsInstructionId', v_rights_id,
      'schemaVersion', p_schema_version,
      'storageObservationId', v_observation.id,
      'targetId', p_association_target_id,
      'targetType', p_association_target_type,
      'targetVersion', p_association_target_version,
      'truthSnapshotId', p_association_truth_snapshot_id,
      'truthSnapshotSha256', p_association_truth_snapshot_sha256
    )::text, 'UTF8'), 'sha256'), 'hex');

  v_intake_sha256 := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'acceptedAt', v_accepted_at,
      'associationInstructionId', v_association_id,
      'correlationRootId', v_root_id,
      'intakeId', v_intake_id,
      'objectBindingId', v_binding.id,
      'operationId', p_registration_operation_id,
      'registrationRequestSha256', p_registration_request_sha256,
      'rightsInstructionId', v_rights_id,
      'storageObservationId', v_observation.id,
      'tenantId', v_session.tenant_id,
      'uploadIntentId', v_intent.id,
      'uploadSessionId', v_session.id
    )::text, 'UTF8'), 'sha256'), 'hex');

  v_job_input_sha256 := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'associationInstructionSha256', v_association_sha256,
      'intakeSha256', v_intake_sha256,
      'objectBindingSha256', v_binding.canonical_binding_sha256,
      'observationSha256', v_observation.canonical_observation_sha256,
      'rightsInstructionSha256', v_rights_sha256,
      'workflowGraphId', p_workflow_graph_id,
      'workflowVersion', p_workflow_version
    )::text, 'UTF8'), 'sha256'), 'hex');
  v_job_idempotency_sha256 := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(pg_catalog.jsonb_build_object(
      'intakeId', v_intake_id,
      'rootWorkClass', 'durable_intake_processing',
      'tenantId', v_session.tenant_id,
      'workflowGraphId', p_workflow_graph_id,
      'workflowVersion', p_workflow_version
    )::text, 'UTF8'), 'sha256'), 'hex');

  v_receipt_sha256 := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'acceptedAt', v_accepted_at,
      'associationInstructionId', v_association_id,
      'clientCorrelationHandle', v_client_correlation_handle,
      'clientIntakeHandle', v_client_intake_handle,
      'clientReceiptHandle', v_client_receipt_handle,
      'correlationRootId', v_root_id,
      'digestState', 'pending_async_verification',
      'intakeId', v_intake_id,
      'processingJobId', v_job_id,
      'receiptId', v_receipt_id,
      'rightsInstructionId', v_rights_id,
      'semanticResult', 'accepted'
    )::text, 'UTF8'), 'sha256'), 'hex');

  v_audit_sha256 := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'afterState', 'accepted',
      'beforeState', 'stored_pending_intake',
      'correlationRootId', v_root_id,
      'eventId', v_audit_event_id,
      'eventType', 'durable_intake_registered',
      'intakeId', v_intake_id,
      'operationId', p_registration_operation_id,
      'receiptDigestState', 'pending_async_verification',
      'receiptId', v_receipt_id,
      'tenantId', v_session.tenant_id
    )::text, 'UTF8'), 'sha256'), 'hex');
  v_evidence_snapshot_sha256 := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(pg_catalog.jsonb_build_object(
      'bindingSha256', v_binding.canonical_binding_sha256,
      'observationSha256', v_observation.canonical_observation_sha256,
      'registrationRequestSha256', p_registration_request_sha256,
      'receiptSha256', v_receipt_sha256
    )::text, 'UTF8'), 'sha256'), 'hex');
  v_state_sha256 := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'acceptedAt', v_accepted_at,
      'correlationRootId', v_root_id,
      'intakeId', v_intake_id,
      'receiptId', v_receipt_id,
      'state', 'accepted',
      'stateVersion', v_result_state_version,
      'uploadSessionId', v_session.id
    )::text, 'UTF8'), 'sha256'), 'hex');

  insert into veroxa_private.durable_intake_correlation_roots_v1 (
    id, tenant_id, restaurant_id, upload_intent_id, upload_session_id,
    object_binding_id, storage_observation_id, root_schema_version,
    canonical_root_sha256, created_at
  ) values (
    v_root_id, v_session.tenant_id, v_session.restaurant_id, v_intent.id,
    v_session.id, v_binding.id, v_observation.id, p_schema_version,
    v_root_sha256, v_accepted_at
  );

  insert into veroxa_private.durable_intake_rights_instructions_v1 (
    id, tenant_id, restaurant_id, instruction_key, instruction_version,
    supersedes_instruction_id, object_binding_id, storage_observation_id,
    correlation_root_id, authorizing_actor_id, actor_authority_class,
    provenance_class, attestation_version, private_use_scopes, restrictions,
    evidence_class, evidence_reference, state, instruction_schema_version,
    instruction_policy_version, canonical_instruction_sha256, effective_at,
    expires_at, received_at, transition_reason
  ) values (
    v_rights_id, v_session.tenant_id, v_session.restaurant_id,
    extensions.gen_random_uuid(), 1, null, v_binding.id, v_observation.id,
    v_root_id, v_actor_id, 'authenticated_restaurant_user',
    p_rights_provenance_class, p_rights_attestation_version,
    p_rights_private_use_scopes, p_rights_restrictions,
    p_rights_evidence_class, p_rights_evidence_reference, 'active',
    p_schema_version, p_policy_version, v_rights_sha256, v_accepted_at,
    p_rights_expires_at, v_accepted_at, 'initial_atomic_registration'
  );

  insert into veroxa_private.durable_intake_association_instructions_v1 (
    id, tenant_id, restaurant_id, instruction_key, instruction_version,
    supersedes_instruction_id, object_binding_id, storage_observation_id,
    rights_instruction_id, correlation_root_id, authorizing_actor_id,
    actor_authority_class, association_mode, state, target_type, target_id,
    target_version, truth_snapshot_id, truth_snapshot_sha256,
    protected_context, instruction_schema_version,
    instruction_policy_version, canonical_instruction_sha256, effective_at,
    received_at, transition_reason
  ) values (
    v_association_id, v_session.tenant_id, v_session.restaurant_id,
    extensions.gen_random_uuid(), 1, null, v_binding.id, v_observation.id,
    v_rights_id, v_root_id, v_actor_id, 'authenticated_restaurant_user',
    p_association_mode,
    case when p_association_mode = 'unassociated'
      then 'active_unassociated' else 'active_candidate' end,
    p_association_target_type, p_association_target_id,
    p_association_target_version, p_association_truth_snapshot_id,
    p_association_truth_snapshot_sha256, p_association_protected_context,
    p_schema_version, p_policy_version, v_association_sha256, v_accepted_at,
    v_accepted_at, 'initial_atomic_registration'
  );

  insert into veroxa_private.durable_intakes_v1 (
    id, tenant_id, restaurant_id, actor_id, upload_intent_id,
    upload_session_id, object_binding_id, storage_observation_id,
    rights_instruction_id, association_instruction_id, correlation_root_id,
    registration_operation_id, registration_request_sha256,
    registration_schema_version, registration_policy_version, accepted_at,
    canonical_intake_sha256
  ) values (
    v_intake_id, v_session.tenant_id, v_session.restaurant_id, v_actor_id,
    v_intent.id, v_session.id, v_binding.id, v_observation.id, v_rights_id,
    v_association_id, v_root_id, p_registration_operation_id,
    p_registration_request_sha256, p_schema_version, p_policy_version,
    v_accepted_at, v_intake_sha256
  );

  insert into veroxa_private.durable_intake_processing_jobs_v1 (
    id, tenant_id, restaurant_id, intake_id, object_binding_id,
    rights_instruction_id, association_instruction_id, correlation_root_id,
    workflow_graph_id, workflow_version, root_work_class, input_sha256,
    job_idempotency_sha256, state, available_at, attempt_count, max_attempts,
    fence_version, created_at, updated_at
  ) values (
    v_job_id, v_session.tenant_id, v_session.restaurant_id, v_intake_id,
    v_binding.id, v_rights_id, v_association_id, v_root_id,
    p_workflow_graph_id, p_workflow_version, 'durable_intake_processing',
    v_job_input_sha256, v_job_idempotency_sha256, 'queued', v_accepted_at,
    0, p_max_attempts, 0, v_accepted_at, v_accepted_at
  );

  insert into veroxa_private.durable_intake_receipts_v1 (
    id, tenant_id, restaurant_id, actor_id, actor_authority_class, intake_id,
    upload_intent_id, upload_session_id, object_binding_id,
    storage_observation_id, rights_instruction_id, association_instruction_id,
    processing_job_id, correlation_root_id, semantic_result,
    receipt_schema_version, receipt_policy_version, accepted_at,
    canonical_receipt_sha256, client_receipt_handle, client_intake_handle,
    client_correlation_handle
  ) values (
    v_receipt_id, v_session.tenant_id, v_session.restaurant_id, v_actor_id,
    'authenticated_restaurant_user', v_intake_id, v_intent.id, v_session.id,
    v_binding.id, v_observation.id, v_rights_id, v_association_id, v_job_id,
    v_root_id, 'accepted', p_schema_version, p_policy_version, v_accepted_at,
    v_receipt_sha256, v_client_receipt_handle, v_client_intake_handle,
    v_client_correlation_handle
  );

  insert into veroxa_private.durable_intake_audit_events_v1 (
    id, tenant_id, restaurant_id, correlation_root_id, subject_kind,
    subject_id, aggregate_kind, aggregate_id, aggregate_sequence, event_type,
    event_schema_version, causation_event_id, parent_event_id,
    actor_authority_class, before_state, after_state, outcome_class,
    reason_class, applicable_versions, safe_evidence, semantic_event_key,
    canonical_event_sha256, occurred_at, recorded_at
  ) values (
    v_audit_event_id, v_session.tenant_id, v_session.restaurant_id, v_root_id,
    'durable_intake', v_intake_id, 'durable_upload_session', v_session.id,
    v_result_state_version, 'durable_intake_registered', p_schema_version,
    null, null, 'authenticated_restaurant_user', 'stored_pending_intake',
    'accepted', 'committed', 'atomic_registration',
    pg_catalog.jsonb_build_object(
      'contractVersion', p_contract_version,
      'policyVersion', p_policy_version,
      'schemaVersion', p_schema_version,
      'workflowGraphId', p_workflow_graph_id,
      'workflowVersion', p_workflow_version
    ),
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'evidenceClass', 'browser_independent_storage_observation',
      'receiptDigestState', 'pending_async_verification',
      'storageObservationId', v_observation.id
    )),
    'durable-intake-registration:' || v_intake_id::text,
    v_audit_sha256, v_accepted_at, v_accepted_at
  );

  insert into veroxa_private.durable_intake_upload_state_transitions_v1 (
    id, tenant_id, restaurant_id, upload_session_id, prior_transition_id,
    from_state, to_state, expected_state_version, result_state_version,
    transition_operation_id, actor_id, actor_authority_class, reason_code,
    safe_correlation_id, correlation_root_id, storage_observation_id,
    transfer_claim_id, recovery_binding_id, accepted_receipt_id,
    empty_terminal_receipt_id, evidence_snapshot_sha256, contract_version,
    schema_version, policy_version, server_recorded_at
  ) values (
    v_transition_id, v_session.tenant_id, v_session.restaurant_id,
    v_session.id, v_session.last_transition_id, v_session.state, 'accepted',
    v_session.state_version, v_result_state_version,
    p_registration_operation_id, v_actor_id, 'authenticated_restaurant_user',
    'atomic_intake_registration', v_safe_correlation_id, v_root_id,
    v_observation.id, null, null, v_receipt_id, null,
    v_evidence_snapshot_sha256, p_contract_version, p_schema_version,
    p_policy_version, v_accepted_at
  );

  update veroxa_private.durable_intake_upload_sessions_v1 target
  set state = 'accepted',
      state_version = v_result_state_version,
      last_transition_id = v_transition_id,
      accepted_intake_id = v_intake_id,
      accepted_receipt_id = v_receipt_id,
      accepted_correlation_root_id = v_root_id,
      active_transfer_claim_id = null,
      active_recovery_binding_id = null,
      accepted_at = v_accepted_at,
      terminal_at = v_accepted_at,
      state_entered_at = v_accepted_at,
      canonical_state_sha256 = v_state_sha256,
      updated_at = v_accepted_at
  where target.id = v_session.id
    and target.tenant_id = v_session.tenant_id
    and target.restaurant_id = v_session.restaurant_id
    and target.state = 'stored_pending_intake'
    and target.state_version = p_expected_state_version;
  if not found then
    raise exception using errcode = '40001',
      message = 'durable_intake_registration_cas_conflict_v1';
  end if;

  return query select
    'accepted'::text,
    false,
    v_client_receipt_handle,
    v_client_intake_handle,
    v_client_correlation_handle,
    v_result_state_version,
    v_accepted_at;
end;
$function$;

revoke all on function public.veroxa_register_durable_intake_v1(
  uuid, uuid, text, bigint, integer, integer, text, text, text, jsonb,
  text, text, text, jsonb, text, text, timestamptz, text, uuid, text,
  uuid, text, jsonb, integer
) from public, anon, authenticated, service_role;
grant execute on function public.veroxa_register_durable_intake_v1(
  uuid, uuid, text, bigint, integer, integer, text, text, text, jsonb,
  text, text, text, jsonb, text, text, timestamptz, text, uuid, text,
  uuid, text, jsonb, integer
) to authenticated;

-- The durable roots, initial instructions, receipts, and audit events are
-- append-only history. Intakes and jobs intentionally remain updateable only
-- through later versioned invalidation/recovery functions.
create trigger durable_intake_correlation_roots_immutable_v1
before update or delete
on veroxa_private.durable_intake_correlation_roots_v1
for each row execute function
  veroxa_private.reject_durable_intake_state_history_mutation_v1();
create trigger durable_intake_rights_instructions_immutable_v1
before update or delete
on veroxa_private.durable_intake_rights_instructions_v1
for each row execute function
  veroxa_private.reject_durable_intake_state_history_mutation_v1();
create trigger durable_intake_association_instructions_immutable_v1
before update or delete
on veroxa_private.durable_intake_association_instructions_v1
for each row execute function
  veroxa_private.reject_durable_intake_state_history_mutation_v1();
create trigger durable_intake_receipts_immutable_v1
before update or delete
on veroxa_private.durable_intake_receipts_v1
for each row execute function
  veroxa_private.reject_durable_intake_state_history_mutation_v1();
create trigger durable_intake_audit_events_immutable_v1
before update or delete
on veroxa_private.durable_intake_audit_events_v1
for each row execute function
  veroxa_private.reject_durable_intake_state_history_mutation_v1();
