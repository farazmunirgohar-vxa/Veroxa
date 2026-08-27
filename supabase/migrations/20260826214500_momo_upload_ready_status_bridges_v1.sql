-- Forward-only migration: momo_upload_ready_status_bridges_v1.
--
-- Raw upload-to-Ready workflows and events remain private. Team receives a
-- bounded operational monitor containing only identifiers, lifecycle state,
-- counters, due/dead-letter timestamps, and an allowlisted failure category.
-- Client receives a smaller restaurant-safe status bridge. Both paths are
-- tenant-bound, read-only, and authorize no external action.

do $upload_ready_status_bridge_dependencies$
begin
  if to_regclass(
       'veroxa_private.momo_upload_ready_workflows_v1'
     ) is null
     or to_regclass(
       'veroxa_private.momo_upload_ready_provider_reviews_v1'
     ) is null
     or to_regclass(
       'veroxa_private.momo_client_owned_profile_locks_v1'
     ) is null
     or to_regclass('public.veroxa_media_assets') is null
     or to_regclass('public.veroxa_media_rights') is null
     or to_regclass(
       'public.veroxa_media_upload_instructions_v1'
     ) is null
     or to_regclass(
       'public.veroxa_private_media_assessment_intakes_v1'
     ) is null
     or to_regclass(
       'public.veroxa_momo_media_intake_verifications'
     ) is null
     or to_regclass(
       'veroxa_private.media_upload_sessions_v1'
     ) is null
     or to_regclass(
       'public.veroxa_private_media_assessments_v1'
     ) is null
     or to_regclass(
       'public.veroxa_private_media_assessment_asset_links_v1'
     ) is null
     or to_regclass(
       'public.veroxa_media_restaurant_associations_v1'
     ) is null
     or to_regclass(
       'public.veroxa_momo_automation_advances_v2'
     ) is null
     or to_regclass(
       'public.veroxa_momo_media_canonical_identities_v2'
     ) is null
     or to_regclass(
       'public.veroxa_momo_media_asset_identity_links_v2'
     ) is null
     or to_regclass('public.veroxa_presence_profiles') is null
     or to_regclass('public.veroxa_provider_connections') is null
     or to_regclass(
       'public.veroxa_momo_ready_packages_v2'
     ) is null
     or to_regclass(
       'public.veroxa_momo_ready_variants_v2'
     ) is null
     or to_regclass(
       'public.veroxa_momo_content_ai_runs'
     ) is null
     or to_regclass(
       'public.veroxa_momo_media_ai_candidates'
     ) is null
     or to_regclass(
       'veroxa_private.momo_ready_images_v4'
     ) is null
     or to_regclass(
       'storage.objects'
     ) is null
     or to_regclass(
       'veroxa_private.momo_upload_ready_workflow_events_v1'
     ) is null
     or to_regprocedure(
       'public.veroxa_current_user_is_team_for_restaurant(uuid)'
     ) is null
     or to_regprocedure(
       'public.veroxa_current_user_has_active_restaurant(uuid)'
     ) is null
     or to_regprocedure(
       'veroxa_private.canonical_https_url_v1(text)'
     ) is null
     or to_regprocedure(
       'veroxa_private.momo_canonical_json_v1(jsonb)'
     ) is null
     or to_regprocedure(
       'veroxa_private.private_media_assessment_output_valid_v1(jsonb)'
     ) is null
     or to_regprocedure(
       'veroxa_private.momo_content_ai_safe_retry_parent_v2(uuid,uuid,uuid,text,uuid)'
     ) is null
     or to_regprocedure(
       'veroxa_private.momo_evidence_class_for_user_v1(uuid,uuid)'
     ) is null
     or to_regprocedure(
       'veroxa_private.actor_has_supported_operational_membership_v1(uuid,uuid,public.veroxa_role_v1)'
     ) is null
     or to_regprocedure(
       'public.veroxa_provider_preflight_v1(uuid,text,text)'
     ) is null
     or to_regprocedure(
       'public.veroxa_run_momo_preconnection_gate_v1(uuid)'
     ) is null
     or to_regprocedure(
       'public.veroxa_update_momo_presence_v1(uuid,uuid,text,public.veroxa_connection_status_v1,public.veroxa_truth_status_v1,text,uuid)'
     ) is null
     or to_regprocedure(
       'public.veroxa_request_momo_action_consent_v1(uuid,text,text,text,jsonb,timestamptz)'
     ) is null
     or to_regprocedure(
       'public.veroxa_decide_momo_action_consent_v1(uuid,text,text)'
     ) is null
     or to_regprocedure(
       'public.veroxa_validate_momo_action_consent_v1(uuid,uuid,text,text,jsonb)'
     ) is null
     or to_regprocedure(
       'public.veroxa_submit_momo_confirmation_v1(uuid,text,uuid,text,text,jsonb,text)'
     ) is null
     or to_regprocedure(
       'public.veroxa_apply_confirmation_v1(uuid,public.veroxa_review_status_v1,jsonb,text)'
     ) is null then
    raise exception using
      errcode = '55000',
      message = 'momo_upload_ready_status_bridge_dependencies_required_v1';
  end if;
end;
$upload_ready_status_bridge_dependencies$;

-- A provider-review incident is canonical-asset scoped. Distinct source
-- workflows may therefore converge on the same open incident. The coordinator
-- migration originally made incident_id unique in addition to the intended
-- workflow primary key; remove only that generated uniqueness constraint while
-- proving the workflow key and incident foreign key remain exact.
do $upload_ready_provider_review_many_to_one$
declare
  review_relation oid := to_regclass(
    'veroxa_private.momo_upload_ready_provider_reviews_v1'
  );
  incident_relation oid := to_regclass(
    'public.veroxa_momo_exception_incidents_v2'
  );
  workflow_attribute smallint;
  incident_attribute smallint;
  incident_target_attribute smallint;
begin
  select attribute.attnum::smallint into workflow_attribute
  from pg_catalog.pg_attribute attribute
  where attribute.attrelid = review_relation
    and attribute.attname = 'workflow_id'
    and attribute.attnum > 0
    and not attribute.attisdropped;
  select attribute.attnum::smallint into incident_attribute
  from pg_catalog.pg_attribute attribute
  where attribute.attrelid = review_relation
    and attribute.attname = 'incident_id'
    and attribute.attnum > 0
    and not attribute.attisdropped;
  select attribute.attnum::smallint into incident_target_attribute
  from pg_catalog.pg_attribute attribute
  where attribute.attrelid = incident_relation
    and attribute.attname = 'id'
    and attribute.attnum > 0
    and not attribute.attisdropped;
  if workflow_attribute is null
     or incident_attribute is null
     or incident_target_attribute is null then
    raise exception using errcode = '55000',
      message = 'momo_upload_ready_provider_review_key_shape_required_v1';
  end if;
  if not exists (
    select 1
    from pg_catalog.pg_constraint constraint_record
    where constraint_record.conrelid = review_relation
      and constraint_record.conname =
        'momo_upload_ready_provider_reviews_v1_pkey'
      and constraint_record.contype = 'p'
      and constraint_record.conkey =
        array[workflow_attribute]::smallint[]
  ) or not exists (
    select 1
    from pg_catalog.pg_constraint constraint_record
    where constraint_record.conrelid = review_relation
      and constraint_record.conname =
        'momo_upload_ready_provider_reviews_v1_incident_id_fkey'
      and constraint_record.contype = 'f'
      and constraint_record.conkey =
        array[incident_attribute]::smallint[]
      and constraint_record.confrelid = incident_relation
      and constraint_record.confkey =
        array[incident_target_attribute]::smallint[]
  ) then
    raise exception using errcode = '55000',
      message = 'momo_upload_ready_provider_review_authority_keys_required_v1';
  end if;
  if not exists (
    select 1
    from pg_catalog.pg_constraint constraint_record
    where constraint_record.conrelid = review_relation
      and constraint_record.conname =
        'momo_upload_ready_provider_reviews_v1_incident_id_key'
      and constraint_record.contype = 'u'
      and constraint_record.conkey =
        array[incident_attribute]::smallint[]
  ) then
    raise exception using errcode = '55000',
      message = 'momo_upload_ready_provider_review_default_unique_required_v1';
  end if;

  alter table veroxa_private.momo_upload_ready_provider_reviews_v1
    drop constraint momo_upload_ready_provider_reviews_v1_incident_id_key;

  if exists (
    select 1
    from pg_catalog.pg_constraint constraint_record
    where constraint_record.conrelid = review_relation
      and constraint_record.conname =
        'momo_upload_ready_provider_reviews_v1_incident_id_key'
  ) or not exists (
    select 1
    from pg_catalog.pg_constraint constraint_record
    where constraint_record.conrelid = review_relation
      and constraint_record.conname =
        'momo_upload_ready_provider_reviews_v1_pkey'
      and constraint_record.contype = 'p'
      and constraint_record.conkey =
        array[workflow_attribute]::smallint[]
  ) or not exists (
    select 1
    from pg_catalog.pg_constraint constraint_record
    where constraint_record.conrelid = review_relation
      and constraint_record.conname =
        'momo_upload_ready_provider_reviews_v1_incident_id_fkey'
      and constraint_record.contype = 'f'
      and constraint_record.conkey =
        array[incident_attribute]::smallint[]
      and constraint_record.confrelid = incident_relation
      and constraint_record.confkey =
        array[incident_target_attribute]::smallint[]
  ) then
    raise exception using errcode = '55000',
      message = 'momo_upload_ready_provider_review_many_to_one_failed_v1';
  end if;
end;
$upload_ready_provider_review_many_to_one$;

-- The connected-platform boundary is server-owned. The durable profile marker
-- is permanent after exact real-owner completion; the Ready side is proven by
-- the private coordinator's exact original-session/intake/rights authority,
-- canonical processing lineage, completed workflow, immutable completion
-- event, and exact v2/V4 Ready binding. It is deliberately historical proof
-- that the automatic path succeeded: a later Team reject or source tombstone
-- changes current asset eligibility, but does not erase completed-system proof.
-- Transient UI row counts are never authority.
create or replace function
  veroxa_private.momo_team_platform_workflow_gate_v1(
    p_restaurant_id uuid
  )
returns table (
  profile_lock_recorded boolean,
  canonical_ready_proof_recorded boolean,
  connected_platform_workflow_available boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with gate_evidence as (
    select
      exists (
        select 1
        from veroxa_private.momo_client_owned_profile_locks_v1 profile_lock
        where profile_lock.restaurant_id = p_restaurant_id
      ) as profile_lock_recorded,
      exists (
        select 1
        from veroxa_private.momo_upload_ready_workflows_v1 workflow
        join public.veroxa_media_assets source_asset
          on source_asset.id = workflow.asset_id
         and source_asset.restaurant_id = workflow.restaurant_id
         and source_asset.content_sha256 = workflow.source_content_sha256
         and source_asset.uploaded_by = workflow.actor_id
        join public.veroxa_media_rights rights
          on rights.id = workflow.rights_id
         and rights.restaurant_id = workflow.restaurant_id
         and rights.asset_id = workflow.asset_id
         and rights.rights_status = 'confirmed'
         and rights.evidence_class = 'real_owner'
         and rights.confirmed_by = workflow.actor_id
         and rights.attestation_version = 'momo-media-rights-v1'
         and rights.attestation_sha256 ~ '^[0-9a-f]{64}$'
         and rights.usage_scope @>
           '["facebook","instagram","google_business"]'::jsonb
         and pg_catalog.jsonb_array_length(rights.usage_scope) = 3
         and not rights.team_private_assessment_only
         and rights.expires_at is null
         and (rights.valid_from is null
           or rights.valid_from <= pg_catalog.now())
        join public.veroxa_media_upload_instructions_v1 instruction
          on instruction.id = workflow.instruction_id
         and instruction.restaurant_id = workflow.restaurant_id
         and instruction.asset_id = workflow.asset_id
         and instruction.rights_id = workflow.rights_id
         and instruction.submitted_by = workflow.actor_id
         and instruction.requested_association =
           'represents_current_restaurant_offering'
         and instruction.evidence_class = 'real_owner'
         and not instruction.external_write_allowed
        join public.veroxa_private_media_assessment_intakes_v1 intake
          on intake.id = workflow.intake_id
         and intake.restaurant_id = workflow.restaurant_id
         and intake.asset_id = workflow.asset_id
         and intake.initiated_by = workflow.actor_id
         and intake.status = 'verified'
         and intake.platform_ready
         and intake.content_sha256 = workflow.source_content_sha256
         and intake.storage_path = source_asset.storage_path
         and intake.detected_mime_type = source_asset.mime_type
         and intake.file_size = source_asset.file_size
         and intake.width = source_asset.width
         and intake.height = source_asset.height
         and not intake.external_write_allowed
        join public.veroxa_momo_media_intake_verifications verification
          on verification.id = workflow.intake_id
         and verification.restaurant_id = workflow.restaurant_id
         and verification.asset_id = workflow.asset_id
         and verification.status = 'verified'
         and verification.storage_path = intake.storage_path
         and verification.storage_object_id = intake.storage_object_id
         and verification.storage_object_version =
           intake.storage_object_version
         and verification.detected_mime_type = intake.detected_mime_type
         and verification.file_size = intake.file_size
         and verification.width = intake.width
         and verification.height = intake.height
         and verification.content_sha256 = workflow.source_content_sha256
         and verification.initiated_by = workflow.actor_id
         and not verification.external_write_allowed
        join veroxa_private.media_upload_sessions_v1 upload_session
          on upload_session.id = workflow.upload_session_id
         and upload_session.restaurant_id = workflow.restaurant_id
         and upload_session.asset_id = workflow.asset_id
         and upload_session.rights_id = workflow.rights_id
         and upload_session.instruction_id = workflow.instruction_id
         and upload_session.state = 'registered'
         and upload_session.created_by_actor_id = workflow.actor_id
         and upload_session.registered_by_actor_id = workflow.actor_id
         and upload_session.original_sha256 =
           workflow.source_content_sha256
         and upload_session.observed_sha256 =
           workflow.source_content_sha256
         and upload_session.storage_path = intake.storage_path
         and upload_session.storage_object_id = intake.storage_object_id
         and upload_session.storage_object_version =
           intake.storage_object_version
         and upload_session.requested_association =
           instruction.requested_association
         and upload_session.usage_scope = rights.usage_scope
         and upload_session.expires_on is null
         and not upload_session.external_write_allowed
         and source_asset.storage_path = upload_session.storage_path
         and source_asset.mime_type = upload_session.declared_mime_type
         and source_asset.file_size = upload_session.declared_file_size
         and source_asset.original_file_name =
           upload_session.original_file_name
         and upload_session.content_request_sha256 =
           pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
             veroxa_private.momo_canonical_json_v1(
               pg_catalog.jsonb_build_object(
                 'schemaVersion', 'veroxa-media-upload-content-v1',
                 'restaurantId', upload_session.restaurant_id,
                 'originalSha256', upload_session.original_sha256,
                 'mimeType', upload_session.declared_mime_type,
                 'fileSize', upload_session.declared_file_size,
                 'originalFileName', upload_session.original_file_name,
                 'usageScope', upload_session.usage_scope,
                 'expiresOn', upload_session.expires_on,
                 'requestedAssociation',
                   upload_session.requested_association,
                 'associationNote', upload_session.association_note,
                 'externalWriteAllowed', false
               )
             ), 'UTF8'
           ), 'sha256'), 'hex')
        join storage.objects source_object
          on source_object.bucket_id = 'restaurant-media'
         and source_object.name = intake.storage_path
         and source_object.id = intake.storage_object_id
         and source_object.version = intake.storage_object_version
         and coalesce(source_object.metadata ->> 'mimetype', '') =
           intake.detected_mime_type
         and case
           when coalesce(source_object.metadata ->> 'size', '')
             ~ '^[0-9]{1,30}$'
           then (source_object.metadata ->> 'size')::numeric =
             intake.file_size::numeric
           else false
         end
        join public.veroxa_private_media_assessment_asset_links_v1
          assessment_link
          on assessment_link.assessment_id = workflow.assessment_id
         and assessment_link.restaurant_id = workflow.restaurant_id
         and assessment_link.asset_id = workflow.asset_id
         and assessment_link.intake_id = workflow.intake_id
         and assessment_link.source_content_sha256 =
           workflow.source_content_sha256
         and assessment_link.evidence_class = 'real_owner'
         and assessment_link.linked_by = workflow.actor_id
         and not assessment_link.external_write_allowed
        join public.veroxa_private_media_assessments_v1 assessment
          on assessment.id = workflow.assessment_id
         and assessment.restaurant_id = workflow.restaurant_id
         and assessment.status = 'completed'
         and assessment.source_content_sha256 =
           workflow.source_content_sha256
         and assessment.model = 'gpt-5.6-sol'
         and assessment.prompt_version =
           'veroxa-private-media-assessment-2026-08-08-v2'
         and assessment.schema_version =
           'veroxa-private-media-assessment-v1'
         and assessment.provider_called
         and assessment.output_sha256 ~ '^[0-9a-f]{64}$'
         and veroxa_private.private_media_assessment_output_valid_v1(
           assessment.output_payload
         )
         and not assessment.external_write_allowed
         and (
           assessment_link.reused_from_assessment_id = assessment.id
           or (
             assessment.requested_by = workflow.actor_id
             and assessment.request_hash = workflow.assessment_request_hash
             and assessment.idempotency_hash =
               workflow.assessment_idempotency_hash
           )
         )
        join public.veroxa_media_restaurant_associations_v1 association
          on association.id = workflow.association_id
         and association.restaurant_id = workflow.restaurant_id
         and association.asset_id = workflow.asset_id
         and association.rights_id = workflow.rights_id
         and association.source_content_sha256 =
           workflow.source_content_sha256
         and association.association =
           'represents_current_restaurant_offering'
         and association.evidence_class = 'real_owner'
         and association.recorded_by = workflow.actor_id
         and not association.external_write_allowed
        join public.veroxa_momo_content_ai_runs run
          on run.id = workflow.content_ai_run_id
         and run.restaurant_id = workflow.restaurant_id
         and run.source_asset_id = workflow.processing_asset_id
         and run.request_hash = workflow.content_ai_request_hash
         and run.source_content_sha256 = workflow.source_content_sha256
         and run.preparation_contract_version =
           'momo-veroxa-ready-2026-08-24-v4'
         and run.decision_mode = 'automation_policy_v2'
         and run.revision_generation = 0
         and run.revision_of_run_id is null
         and run.revision_feedback_decision_id is null
         and run.revision_feedback is null
         and run.revision_feedback_sha256 is null
         and run.status in ('pending_review', 'materialized', 'rejected')
         and run.target_platforms =
           '["facebook","google_business","instagram"]'::jsonb
         and run.model = 'gpt-5.6-sol'
         and run.reasoning_effort = 'high'
         and run.prompt_version = 'momo-content-package-2026-08-01-v4'
         and run.schema_version = 'momo-content-package-v1'
         and run.validator_version =
           'momo-content-validator-2026-08-01-v4'
         and run.pricing_version =
           'openai-gpt-5.6-sol-2026-08-01-v2'
         and not run.external_write_allowed
        join public.veroxa_momo_automation_advances_v2 advance
          on advance.restaurant_id = workflow.restaurant_id
         and advance.source_asset_id = workflow.asset_id
         and advance.intake_verification_id = workflow.intake_id
         and advance.actor_id = workflow.actor_id
         and advance.content_ai_run_id = run.id
         and advance.processing_asset_id = workflow.processing_asset_id
         and advance.outcome in (
           'queued', 'replayed', 'duplicate_reused', 'already_ready'
         )
         and advance.policy_version =
           'momo-upload-veroxa-ready-2026-08-02-v2'
         and not advance.external_write_allowed
        join public.veroxa_momo_media_asset_identity_links_v2 identity_link
          on identity_link.restaurant_id = workflow.restaurant_id
         and identity_link.asset_id = workflow.asset_id
         and identity_link.verification_id = workflow.intake_id
         and identity_link.rights_id = workflow.rights_id
         and identity_link.content_sha256 = workflow.source_content_sha256
         and identity_link.rights_attestation_sha256 =
           rights.attestation_sha256
         and identity_link.identity_id = run.automation_identity_id
        join public.veroxa_momo_media_canonical_identities_v2 identity
          on identity.id = identity_link.identity_id
         and identity.restaurant_id = workflow.restaurant_id
         and identity.content_sha256 = workflow.source_content_sha256
         and identity.canonical_asset_id = identity_link.canonical_asset_id
         and identity.id = advance.identity_id
         and identity.canonical_asset_id = advance.canonical_asset_id
         and advance.idempotency_sha256 =
           pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
             'momo-advance-transition-v2:' ||
             veroxa_private.momo_canonical_json_v1(
               pg_catalog.jsonb_build_object(
                 'verificationId', workflow.intake_id,
                 'identityId', identity.id,
                 'actorId', workflow.actor_id,
                 'requestHash', run.request_hash,
                 'outcome', advance.outcome,
                 'runId', run.id,
                 'reasonCodes', advance.reason_codes
               )
             ), 'UTF8'
           ), 'sha256'), 'hex')
        join public.veroxa_momo_media_asset_identity_links_v2
          processing_identity_link
          on processing_identity_link.identity_id = identity.id
         and processing_identity_link.restaurant_id = workflow.restaurant_id
         and processing_identity_link.asset_id = workflow.processing_asset_id
         and processing_identity_link.verification_id =
           run.intake_verification_id
         and processing_identity_link.canonical_asset_id =
           identity.canonical_asset_id
         and processing_identity_link.content_sha256 =
           workflow.source_content_sha256
         and processing_identity_link.rights_id = run.rights_id
         and processing_identity_link.rights_attestation_sha256 =
           run.rights_attestation_sha256
        join public.veroxa_media_assets processing_asset
          on processing_asset.id = workflow.processing_asset_id
         and processing_asset.restaurant_id = workflow.restaurant_id
         and processing_asset.content_sha256 = workflow.source_content_sha256
        join public.veroxa_momo_media_intake_verifications
          processing_verification
          on processing_verification.id =
            processing_identity_link.verification_id
         and processing_verification.restaurant_id = workflow.restaurant_id
         and processing_verification.asset_id = processing_asset.id
         and processing_verification.status = 'verified'
         and processing_verification.storage_path =
           processing_asset.storage_path
         and processing_verification.detected_mime_type =
           processing_asset.mime_type
         and processing_verification.file_size = processing_asset.file_size
         and processing_verification.width = processing_asset.width
         and processing_verification.height = processing_asset.height
         and processing_verification.content_sha256 =
           workflow.source_content_sha256
         and not processing_verification.external_write_allowed
        join storage.objects processing_object
          on processing_object.bucket_id = 'restaurant-media'
         and processing_object.name = processing_verification.storage_path
         and processing_object.id =
           processing_verification.storage_object_id
         and processing_object.version =
           processing_verification.storage_object_version
         and coalesce(processing_object.metadata ->> 'mimetype', '') =
           processing_verification.detected_mime_type
         and case
           when coalesce(processing_object.metadata ->> 'size', '')
             ~ '^[0-9]{1,30}$'
           then (processing_object.metadata ->> 'size')::numeric =
             processing_verification.file_size::numeric
           else false
         end
        join public.veroxa_media_rights processing_rights
          on processing_rights.id = processing_identity_link.rights_id
         and processing_rights.id = run.rights_id
         and processing_rights.restaurant_id = workflow.restaurant_id
         and processing_rights.asset_id = processing_asset.id
         and processing_rights.rights_status = 'confirmed'
         and processing_rights.evidence_class = 'real_owner'
         and processing_rights.attestation_version =
           'momo-media-rights-v1'
         and processing_rights.attestation_sha256 =
           run.rights_attestation_sha256
         and processing_rights.usage_scope @>
           '["facebook","instagram","google_business"]'::jsonb
         and pg_catalog.jsonb_array_length(
           processing_rights.usage_scope
         ) = 3
         and not processing_rights.team_private_assessment_only
         and (processing_rights.valid_from is null
           or processing_rights.valid_from <= pg_catalog.now())
         and (processing_rights.expires_at is null
           or processing_rights.expires_at > pg_catalog.now())
         and run.intake_verification_id = processing_verification.id
         and run.source_storage_path = processing_verification.storage_path
         and run.source_storage_object_id =
           processing_verification.storage_object_id
         and run.source_storage_object_version =
           processing_verification.storage_object_version
         and run.source_mime_type = processing_verification.detected_mime_type
         and run.source_file_size = processing_verification.file_size
         and run.source_width = processing_verification.width
         and run.source_height = processing_verification.height
         and run.source_content_sha256 =
           processing_verification.content_sha256
         and run.automation_policy_version =
           'momo-upload-veroxa-ready-2026-08-02-v2'
         and run.automation_initiated_by = workflow.actor_id
         and run.automation_identity_id = identity.id
         and run.truth_snapshot_sha256 =
           pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
             run.truth_snapshot::text, 'UTF8'
           ), 'sha256'), 'hex')
         and run.client_request_hash =
           pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
             veroxa_private.momo_canonical_json_v1(
               pg_catalog.jsonb_build_object(
                 'canonicalAssetId', identity.canonical_asset_id,
                 'processingAssetId', processing_asset.id,
                 'model', 'gpt-5.6-sol',
                 'promptVersion',
                   'momo-content-package-2026-08-01-v4',
                 'validatorVersion',
                   'momo-content-validator-2026-08-01-v4',
                 'budgetAuthorizerId', run.requested_by,
                 'automationPolicyVersion',
                   'momo-upload-veroxa-ready-2026-08-02-v2'
               )
             ), 'UTF8'
           ), 'sha256'), 'hex')
         and run.request_hash =
           pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
             pg_catalog.concat_ws('|', run.client_request_hash,
               identity.canonical_asset_id::text,
               identity.id::text, processing_asset.id::text,
               processing_verification.id::text,
               processing_verification.storage_object_id::text,
               processing_verification.storage_object_version,
               workflow.source_content_sha256,
               processing_rights.id::text,
               processing_rights.attestation_sha256,
               run.requested_by::text, run.truth_snapshot_sha256,
               run.target_platforms::text, 'automation_policy_v2'
             ), 'UTF8'
           ), 'sha256'), 'hex')
         and (
           (
             run.automation_retry_generation = 0
             and run.automation_retry_of_run_id is null
             and run.idempotency_hash =
               pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
                 'momo-content-auto-v2:' || run.request_hash, 'UTF8'
               ), 'sha256'), 'hex')
           ) or (
             run.automation_retry_generation = 1
             and run.automation_retry_of_run_id is not null
             and run.idempotency_hash =
               pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
                 'momo-content-auto-v2-retry:1:' ||
                 run.automation_retry_of_run_id::text || ':' ||
                 run.request_hash, 'UTF8'
               ), 'sha256'), 'hex')
             and veroxa_private.momo_content_ai_safe_retry_parent_v2(
               run.automation_retry_of_run_id, workflow.restaurant_id,
               identity.id, run.request_hash, run.requested_by
             )
           )
         )
        join public.veroxa_momo_ready_packages_v2 ready
          on ready.id = workflow.ready_package_id
         and ready.restaurant_id = workflow.restaurant_id
         and ready.content_ai_run_id = workflow.content_ai_run_id
         and ready.source_asset_id = workflow.processing_asset_id
         and ready.source_content_sha256 = workflow.source_content_sha256
         and ready.identity_id = identity.id
         and ready.canonical_asset_id = identity.canonical_asset_id
         and ready.intake_verification_id = run.intake_verification_id
         and ready.rights_id = run.rights_id
         and ready.rights_attestation_sha256 = run.rights_attestation_sha256
         and ready.truth_snapshot_sha256 = run.truth_snapshot_sha256
         and ready.source_storage_path = run.source_storage_path
         and ready.source_storage_object_id = run.source_storage_object_id
         and ready.source_storage_object_version =
           run.source_storage_object_version
         and ready.source_mime_type = run.source_mime_type
         and ready.source_file_size = run.source_file_size
         and ready.source_width = run.source_width
         and ready.source_height = run.source_height
         and ready.output_payload = run.output_payload
         and ready.output_canonical = run.output_canonical
         and ready.output_sha256 = run.output_sha256
         and ready.validation_report = run.validation_report
         and ready.validation_canonical = run.validation_canonical
         and ready.validation_sha256 = run.validation_sha256
         and ready.decision_mode = 'automation_policy_v2'
         and ready.policy_version =
           'momo-upload-veroxa-ready-2026-08-02-v2'
         and ready.status = 'veroxa_ready'
         and not ready.external_write_allowed
        join veroxa_private.momo_ready_images_v4 ready_image
          on ready_image.ready_package_id = ready.id
         and ready_image.restaurant_id = workflow.restaurant_id
         and ready_image.content_ai_run_id = run.id
         and ready_image.candidate_id = workflow.image_candidate_id
         and ready_image.source_asset_id = workflow.processing_asset_id
         and ready_image.revision_generation = 0
         and ready_image.revision_of_ready_package_id is null
         and ready_image.feedback_decision_id is null
         and not ready_image.external_write_allowed
        join public.veroxa_momo_media_ai_candidates candidate
          on candidate.id = ready_image.candidate_id
         and candidate.restaurant_id = workflow.restaurant_id
         and candidate.content_ai_run_id = run.id
         and candidate.source_asset_id = workflow.processing_asset_id
         and candidate.workflow_reference_id = workflow.association_id
         and candidate.source_content_sha256 = workflow.source_content_sha256
         and candidate.source_storage_path = run.source_storage_path
         and candidate.source_storage_object_id = run.source_storage_object_id
         and candidate.source_storage_object_version =
           run.source_storage_object_version
         and candidate.source_mime_type = run.source_mime_type
         and candidate.source_file_size = run.source_file_size
         and candidate.evidence_class = 'real_owner'
         and candidate.rights_id = run.rights_id
         and candidate.rights_attestation_sha256 =
           run.rights_attestation_sha256
         and candidate.requested_by = workflow.actor_id
         and candidate.workflow_mode = 'veroxa_ready_v4'
         and candidate.request_hash = workflow.image_request_hash
         and candidate.idempotency_hash = workflow.image_idempotency_hash
         and candidate.request_snapshot = pg_catalog.jsonb_build_object(
           'schemaVersion', 4,
           'restaurantId', run.restaurant_id,
           'contentAiRunId', run.id,
           'workflowReferenceId', workflow.association_id,
           'sourceAssetId', run.source_asset_id,
           'sourceContentSha256', run.source_content_sha256,
           'sourceStorageObjectVersion', run.source_storage_object_version,
           'rightsId', run.rights_id,
           'rightsAttestationSha256', run.rights_attestation_sha256,
           'targetPlatforms', run.target_platforms,
           'revisionGeneration', run.revision_generation,
           'revisionFeedbackSha256', run.revision_feedback_sha256,
           'goal', 'professional_food_finish',
           'presetKey', 'instagram_square',
           'quality', 'high',
           'outputWidth', 2048,
           'outputHeight', 2048,
           'model', 'gpt-image-2',
           'promptVersion', 'momo-media-ai-v2',
           'externalWriteAllowed', false
         )
         and candidate.status in ('pending_review', 'approved', 'rejected')
         and candidate.goal = 'professional_food_finish'
         and candidate.preset_key = 'instagram_square'
         and candidate.intended_use = 'instagram'
         and candidate.quality = 'high'
         and candidate.model = 'gpt-image-2'
         and candidate.prompt_version = 'momo-media-ai-v2'
         and candidate.processing_attestation_version =
           'momo-media-ai-processing-v3'
         and candidate.storage_path = ready_image.storage_path
         and candidate.storage_object_id = ready_image.storage_object_id
         and candidate.storage_object_version =
           ready_image.storage_object_version
         and candidate.content_sha256 = ready_image.content_sha256
         and candidate.output_mime_type = 'image/png'
         and candidate.output_width = ready_image.width
         and candidate.output_height = ready_image.height
         and not candidate.external_write_allowed
        join storage.objects object_record
          on object_record.bucket_id = 'restaurant-media'
         and object_record.name = ready_image.storage_path
         and object_record.id = ready_image.storage_object_id
         and object_record.version = ready_image.storage_object_version
         and coalesce(object_record.metadata ->> 'mimetype', '') = 'image/png'
         and case
           when coalesce(object_record.metadata ->> 'size', '')
             ~ '^[0-9]{1,30}$'
           then (object_record.metadata ->> 'size')::numeric =
             ready_image.file_size::numeric
           else false
         end
        join veroxa_private.momo_upload_ready_workflow_events_v1 event
          on event.workflow_id = workflow.id
         and event.restaurant_id = workflow.restaurant_id
         and event.stage = 'ready'
         and event.event_kind = 'completed'
         and event.result_id = workflow.ready_package_id
         and event.attempt_number = workflow.total_claim_count
         and event.error_code is null
         and event.event_payload = pg_catalog.jsonb_build_object(
           'contentAiRunId', run.id,
           'imageCandidateId', candidate.id,
           'sourceContentSha256', workflow.source_content_sha256,
           'externalWriteAllowed', false
         )
         and event.event_idempotency_sha256 =
           pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
             'momo-upload-ready-event-v1:' || workflow.id::text || ':' ||
             'ready-completed:' || ready.id::text, 'UTF8'
           ), 'sha256'), 'hex')
         and not event.external_write_allowed
        where workflow.restaurant_id = p_restaurant_id
          and workflow.state = 'completed'
          and workflow.stage = 'ready'
          and workflow.completed_at is not null
          and workflow.processing_asset_id is not null
          and workflow.content_ai_run_id is not null
          and workflow.image_candidate_id is not null
          and workflow.ready_package_id is not null
          and not workflow.external_write_allowed
          and workflow.image_request_hash =
            pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
              '{"schemaVersion":1,"restaurantId":"' ||
              workflow.restaurant_id::text || '","assetId":"' ||
              run.source_asset_id::text ||
              '","goal":"professional_food_finish","preset":"instagram_square"' ||
              ',"quality":"high","altText":"' ||
              'Faithful enhanced food image for private Ready review.' ||
              '","model":"gpt-image-2","promptVersion":"momo-media-ai-v2"' ||
              ',"readyWorkflow":true,"workflowReferenceId":"' ||
              workflow.association_id::text || '"}', 'UTF8'
            ), 'sha256'), 'hex')
          and workflow.image_idempotency_hash =
            pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
              workflow.restaurant_id::text || ':' ||
              'momo-ready-v4:' || run.source_asset_id::text || ':' ||
              workflow.association_id::text || ':' ||
              pg_catalog.substr(workflow.source_content_sha256, 1, 16),
              'UTF8'
            ), 'sha256'), 'hex')
          and workflow.workflow_idempotency_sha256 =
            pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
              veroxa_private.momo_canonical_json_v1(
                pg_catalog.jsonb_build_object(
                  'schemaVersion', 1,
                  'restaurantId', workflow.restaurant_id,
                  'assetId', workflow.asset_id,
                  'rightsId', workflow.rights_id,
                  'instructionId', workflow.instruction_id,
                  'intakeId', workflow.intake_id,
                  'uploadSessionId', workflow.upload_session_id,
                  'actorId', workflow.actor_id,
                  'sourceContentSha256', workflow.source_content_sha256,
                  'requestedAssociation',
                    instruction.requested_association,
                  'rightsAttestationSha256', rights.attestation_sha256,
                  'externalWriteAllowed', false
                )
              ), 'UTF8'
            ), 'sha256'), 'hex')
          and workflow.assessment_request_hash =
            pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
              veroxa_private.momo_canonical_json_v1(
                pg_catalog.jsonb_build_object(
                  'assetId', workflow.asset_id,
                  'model', 'gpt-5.6-sol',
                  'promptVersion',
                    'veroxa-private-media-assessment-2026-08-08-v2',
                  'schemaVersion',
                    'veroxa-private-media-assessment-v1'
                )
              ), 'UTF8'
            ), 'sha256'), 'hex')
          and workflow.assessment_idempotency_hash =
            pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
              workflow.restaurant_id::text || ':' ||
                'momo-upload-ready-assessment-v1:' ||
                workflow.intake_id::text,
              'UTF8'
            ), 'sha256'), 'hex')
          and veroxa_private.actor_has_supported_operational_membership_v1(
            workflow.restaurant_id, workflow.actor_id,
            'client'::public.veroxa_role_v1
          )
          and veroxa_private.momo_evidence_class_for_user_v1(
            workflow.restaurant_id, workflow.actor_id
          ) = 'real_owner'
          and (
            select pg_catalog.count(distinct variant.platform)
            from public.veroxa_momo_ready_variants_v2 variant
            where variant.ready_package_id = ready.id
              and variant.restaurant_id = workflow.restaurant_id
              and variant.status = 'veroxa_ready'
              and not variant.external_write_allowed
          ) = 3
      ) as canonical_ready_proof_recorded
  )
  select evidence.profile_lock_recorded,
    evidence.canonical_ready_proof_recorded,
    evidence.profile_lock_recorded
      and evidence.canonical_ready_proof_recorded
  from gate_evidence evidence;
$$;
revoke all on function
  veroxa_private.momo_team_platform_workflow_gate_v1(uuid)
from public, anon, authenticated, service_role;

create or replace function
  public.veroxa_momo_team_platform_workflow_gate_v1(
    p_restaurant_id uuid
  )
returns table (
  profile_lock_recorded boolean,
  canonical_ready_proof_recorded boolean,
  connected_platform_workflow_available boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
     or not public.veroxa_current_user_is_team_for_restaurant(
       p_restaurant_id
     ) then
    raise exception using errcode = '42501',
      message = 'active_momo_team_required';
  end if;
  return query
  select gate.profile_lock_recorded,
    gate.canonical_ready_proof_recorded,
    gate.connected_platform_workflow_available
  from veroxa_private.momo_team_platform_workflow_gate_v1(
    p_restaurant_id
  ) gate;
end;
$$;
revoke all on function
  public.veroxa_momo_team_platform_workflow_gate_v1(uuid)
from public, anon, authenticated, service_role;
grant execute on function
  public.veroxa_momo_team_platform_workflow_gate_v1(uuid)
to authenticated;

alter function public.veroxa_request_momo_action_consent_v1(
  uuid,text,text,text,jsonb,timestamptz
)
  rename to request_momo_action_consent_pre_platform_gate_v1;
alter function public.request_momo_action_consent_pre_platform_gate_v1(
  uuid,text,text,text,jsonb,timestamptz
)
  set schema veroxa_private;
revoke all on function
  veroxa_private.request_momo_action_consent_pre_platform_gate_v1(
    uuid,text,text,text,jsonb,timestamptz
  )
from public, anon, authenticated, service_role;

create function public.veroxa_request_momo_action_consent_v1(
  p_restaurant_id uuid,
  p_action_kind text,
  p_subject_key text,
  p_client_description text,
  p_scope_snapshot jsonb,
  p_expires_at timestamptz
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
     or not public.veroxa_current_user_is_team_for_restaurant(
       p_restaurant_id
     ) then
    raise exception using errcode = '42501',
      message = 'momo_team_action_consent_required';
  end if;
  if p_action_kind = 'access_connection'
     and not (
       select gate.connected_platform_workflow_available
       from veroxa_private.momo_team_platform_workflow_gate_v1(
         p_restaurant_id
       ) gate
     ) then
    raise exception using errcode = '55000',
      message = 'momo_connected_platform_workflow_deferred_until_ready_v1';
  end if;
  return veroxa_private.request_momo_action_consent_pre_platform_gate_v1(
    p_restaurant_id, p_action_kind, p_subject_key,
    p_client_description, p_scope_snapshot, p_expires_at
  );
end;
$$;
revoke all on function public.veroxa_request_momo_action_consent_v1(
  uuid,text,text,text,jsonb,timestamptz
)
from public, anon, authenticated, service_role;
grant execute on function public.veroxa_request_momo_action_consent_v1(
  uuid,text,text,text,jsonb,timestamptz
)
to authenticated;

alter function public.veroxa_decide_momo_action_consent_v1(uuid,text,text)
  rename to decide_momo_action_consent_pre_platform_gate_v1;
alter function public.decide_momo_action_consent_pre_platform_gate_v1(
  uuid,text,text
)
  set schema veroxa_private;
revoke all on function
  veroxa_private.decide_momo_action_consent_pre_platform_gate_v1(
    uuid,text,text
  )
from public, anon, authenticated, service_role;

create function public.veroxa_decide_momo_action_consent_v1(
  p_consent_id uuid,
  p_decision text,
  p_notes text default null
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  consent_record public.veroxa_momo_action_consents%rowtype;
  actor_id uuid := (select auth.uid());
begin
  select consent.* into consent_record
  from public.veroxa_momo_action_consents consent
  where consent.id = p_consent_id;
  if consent_record.id is null
     or actor_id is null
     or not public.veroxa_current_user_has_active_restaurant(
       consent_record.restaurant_id
     )
     or veroxa_private.momo_evidence_class_for_user_v1(
       consent_record.restaurant_id, actor_id
     ) <> 'real_owner' then
    raise exception using errcode = '42501',
      message = 'momo_real_owner_action_consent_required';
  end if;
  if consent_record.action_kind = 'access_connection'
     and p_decision = 'approved'
     and not (
       select gate.connected_platform_workflow_available
       from veroxa_private.momo_team_platform_workflow_gate_v1(
         consent_record.restaurant_id
       ) gate
     ) then
    raise exception using errcode = '55000',
      message = 'momo_connected_platform_workflow_deferred_until_ready_v1';
  end if;
  return veroxa_private.decide_momo_action_consent_pre_platform_gate_v1(
    p_consent_id, p_decision, p_notes
  );
end;
$$;
revoke all on function public.veroxa_decide_momo_action_consent_v1(
  uuid,text,text
)
from public, anon, authenticated, service_role;
grant execute on function public.veroxa_decide_momo_action_consent_v1(
  uuid,text,text
)
to authenticated;

alter function public.veroxa_validate_momo_action_consent_v1(
  uuid,uuid,text,text,jsonb
)
  rename to validate_momo_action_consent_pre_platform_gate_v1;
alter function public.validate_momo_action_consent_pre_platform_gate_v1(
  uuid,uuid,text,text,jsonb
)
  set schema veroxa_private;
revoke all on function
  veroxa_private.validate_momo_action_consent_pre_platform_gate_v1(
    uuid,uuid,text,text,jsonb
  )
from public, anon, authenticated, service_role;

create function public.veroxa_validate_momo_action_consent_v1(
  p_restaurant_id uuid,
  p_consent_id uuid,
  p_action_kind text,
  p_subject_key text,
  p_scope_snapshot jsonb
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
     or not public.veroxa_current_user_is_team_for_restaurant(
       p_restaurant_id
     ) then
    raise exception using errcode = '42501',
      message = 'momo_team_action_consent_validation_required';
  end if;
  if p_action_kind = 'access_connection'
     and not (
       select gate.connected_platform_workflow_available
       from veroxa_private.momo_team_platform_workflow_gate_v1(
         p_restaurant_id
       ) gate
     ) then
    raise exception using errcode = '55000',
      message = 'momo_connected_platform_workflow_deferred_until_ready_v1';
  end if;
  return veroxa_private.validate_momo_action_consent_pre_platform_gate_v1(
    p_restaurant_id, p_consent_id, p_action_kind,
    p_subject_key, p_scope_snapshot
  );
end;
$$;
revoke all on function public.veroxa_validate_momo_action_consent_v1(
  uuid,uuid,text,text,jsonb
)
from public, anon, authenticated, service_role;
grant execute on function public.veroxa_validate_momo_action_consent_v1(
  uuid,uuid,text,text,jsonb
)
to authenticated;

alter function public.veroxa_submit_momo_confirmation_v1(
  uuid,text,uuid,text,text,jsonb,text
)
  rename to submit_momo_confirmation_pre_platform_gate_v1;
alter function public.submit_momo_confirmation_pre_platform_gate_v1(
  uuid,text,uuid,text,text,jsonb,text
)
  set schema veroxa_private;
revoke all on function
  veroxa_private.submit_momo_confirmation_pre_platform_gate_v1(
    uuid,text,uuid,text,text,jsonb,text
  )
from public, anon, authenticated, service_role;

create function public.veroxa_submit_momo_confirmation_v1(
  p_restaurant_id uuid,
  p_subject_type text,
  p_subject_id uuid,
  p_confirmation_kind text,
  p_decision text,
  p_proposed_value jsonb default null,
  p_notes text default null
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
     or not public.veroxa_current_user_has_active_restaurant(
       p_restaurant_id
     ) then
    raise exception using errcode = '42501',
      message = 'active_momo_client_required';
  end if;
  if p_subject_type = 'presence_profile'
     and p_decision in ('confirm', 'correct', 'needs_help')
     and not (
       select gate.connected_platform_workflow_available
       from veroxa_private.momo_team_platform_workflow_gate_v1(
         p_restaurant_id
       ) gate
     ) then
    raise exception using errcode = '55000',
      message = 'momo_connected_platform_workflow_deferred_until_ready_v1';
  end if;
  return veroxa_private.submit_momo_confirmation_pre_platform_gate_v1(
    p_restaurant_id, p_subject_type, p_subject_id,
    p_confirmation_kind, p_decision, p_proposed_value, p_notes
  );
end;
$$;
revoke all on function public.veroxa_submit_momo_confirmation_v1(
  uuid,text,uuid,text,text,jsonb,text
)
from public, anon, authenticated, service_role;
grant execute on function public.veroxa_submit_momo_confirmation_v1(
  uuid,text,uuid,text,text,jsonb,text
)
to authenticated;

alter function public.veroxa_apply_confirmation_v1(
  uuid,public.veroxa_review_status_v1,jsonb,text
)
  rename to apply_confirmation_pre_platform_gate_v1;
alter function public.apply_confirmation_pre_platform_gate_v1(
  uuid,public.veroxa_review_status_v1,jsonb,text
)
  set schema veroxa_private;
revoke all on function
  veroxa_private.apply_confirmation_pre_platform_gate_v1(
    uuid,public.veroxa_review_status_v1,jsonb,text
  )
from public, anon, authenticated, service_role;

create function public.veroxa_apply_confirmation_v1(
  p_confirmation_id uuid,
  p_decision public.veroxa_review_status_v1,
  p_applied_value jsonb default null,
  p_review_notes text default null
)
returns table (
  confirmation_id uuid,
  status public.veroxa_review_status_v1,
  subject_type text,
  subject_id uuid,
  reviewed_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  confirmation_record public.veroxa_confirmations%rowtype;
begin
  select confirmation.* into confirmation_record
  from public.veroxa_confirmations confirmation
  where confirmation.id = p_confirmation_id;
  if (select auth.uid()) is null
     or confirmation_record.id is null
     or not public.veroxa_current_user_is_team_for_restaurant(
       confirmation_record.restaurant_id
     ) then
    raise exception using errcode = '42501',
      message = 'momo_team_confirmation_required';
  end if;
  if confirmation_record.subject_type = 'presence_profile'
     and confirmation_record.decision in ('confirm', 'correct')
     and p_decision = 'approved'
     and not (
       select gate.connected_platform_workflow_available
       from veroxa_private.momo_team_platform_workflow_gate_v1(
         confirmation_record.restaurant_id
       ) gate
     ) then
    raise exception using errcode = '55000',
      message = 'momo_connected_platform_workflow_deferred_until_ready_v1';
  end if;
  return query
  select result.confirmation_id, result.status,
    result.subject_type, result.subject_id, result.reviewed_at
  from veroxa_private.apply_confirmation_pre_platform_gate_v1(
    p_confirmation_id, p_decision, p_applied_value, p_review_notes
  ) result;
end;
$$;
revoke all on function public.veroxa_apply_confirmation_v1(
  uuid,public.veroxa_review_status_v1,jsonb,text
)
from public, anon, authenticated, service_role;
grant execute on function public.veroxa_apply_confirmation_v1(
  uuid,public.veroxa_review_status_v1,jsonb,text
)
to authenticated;

-- Preserve the reviewed legacy implementations privately, then put the new
-- two-part gate in front of every callable connected-platform entry point.
alter function public.veroxa_provider_preflight_v1(uuid,text,text)
  rename to veroxa_provider_preflight_pre_upload_ready_gate_v1;
alter function
  public.veroxa_provider_preflight_pre_upload_ready_gate_v1(uuid,text,text)
  set schema veroxa_private;
revoke all on function
  veroxa_private.veroxa_provider_preflight_pre_upload_ready_gate_v1(
    uuid,text,text
  )
from public, anon, authenticated, service_role;

create function public.veroxa_provider_preflight_v1(
  p_restaurant_id uuid,
  p_provider text,
  p_required_capability text
)
returns table (
  provider text,
  connection_status public.veroxa_connection_status_v1,
  allowed boolean,
  blockers jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  gate_available boolean;
begin
  if (select auth.uid()) is null
     or not public.veroxa_current_user_is_team_for_restaurant(
       p_restaurant_id
     ) then
    raise exception using errcode = '42501',
      message = 'momo_team_provider_preflight_required';
  end if;
  select gate.connected_platform_workflow_available
    into strict gate_available
  from veroxa_private.momo_team_platform_workflow_gate_v1(
    p_restaurant_id
  ) gate;
  if not gate_available then
    raise exception using errcode = '55000',
      message = 'momo_connected_platform_workflow_deferred_until_ready_v1';
  end if;
  return query
  select result.provider, result.connection_status,
    result.allowed, result.blockers
  from veroxa_private.veroxa_provider_preflight_pre_upload_ready_gate_v1(
    p_restaurant_id, p_provider, p_required_capability
  ) result;
end;
$$;
revoke all on function
  public.veroxa_provider_preflight_v1(uuid,text,text)
from public, anon, authenticated, service_role;
grant execute on function
  public.veroxa_provider_preflight_v1(uuid,text,text)
to authenticated;

alter function public.veroxa_run_momo_preconnection_gate_v1(uuid)
  rename to veroxa_run_momo_preconnection_pre_upload_ready_gate_v1;
alter function
  public.veroxa_run_momo_preconnection_pre_upload_ready_gate_v1(uuid)
  set schema veroxa_private;
revoke all on function
  veroxa_private.veroxa_run_momo_preconnection_pre_upload_ready_gate_v1(uuid)
from public, anon, authenticated, service_role;

create function public.veroxa_run_momo_preconnection_gate_v1(
  p_restaurant_id uuid
)
returns table (
  gate_run_id uuid,
  status text,
  can_request_owner_access boolean,
  can_activate boolean,
  blockers jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  gate_available boolean;
begin
  if (select auth.uid()) is null
     or not public.veroxa_current_user_is_team_for_restaurant(
       p_restaurant_id
     ) then
    raise exception using errcode = '42501',
      message = 'momo_team_preconnection_gate_required';
  end if;
  select gate.connected_platform_workflow_available
    into strict gate_available
  from veroxa_private.momo_team_platform_workflow_gate_v1(
    p_restaurant_id
  ) gate;
  if not gate_available then
    raise exception using errcode = '55000',
      message = 'momo_connected_platform_workflow_deferred_until_ready_v1';
  end if;
  return query
  select result.gate_run_id, result.status,
    result.can_request_owner_access, result.can_activate, result.blockers
  from veroxa_private.veroxa_run_momo_preconnection_pre_upload_ready_gate_v1(
    p_restaurant_id
  ) result;
end;
$$;
revoke all on function
  public.veroxa_run_momo_preconnection_gate_v1(uuid)
from public, anon, authenticated, service_role;
grant execute on function
  public.veroxa_run_momo_preconnection_gate_v1(uuid)
to authenticated;

alter function public.veroxa_update_momo_presence_v1(
  uuid,uuid,text,public.veroxa_connection_status_v1,
  public.veroxa_truth_status_v1,text,uuid
)
  rename to veroxa_update_momo_presence_pre_upload_ready_gate_v1;
alter function public.veroxa_update_momo_presence_pre_upload_ready_gate_v1(
  uuid,uuid,text,public.veroxa_connection_status_v1,
  public.veroxa_truth_status_v1,text,uuid
)
  set schema veroxa_private;
revoke all on function
  veroxa_private.veroxa_update_momo_presence_pre_upload_ready_gate_v1(
    uuid,uuid,text,public.veroxa_connection_status_v1,
    public.veroxa_truth_status_v1,text,uuid
  )
from public, anon, authenticated, service_role;

create function public.veroxa_update_momo_presence_v1(
  p_restaurant_id uuid,
  p_presence_profile_id uuid,
  p_public_url text default null,
  p_access_status public.veroxa_connection_status_v1 default 'not_connected',
  p_truth_status public.veroxa_truth_status_v1 default 'unverified',
  p_notes text default null,
  p_confirmation_id uuid default null
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  gate_available boolean;
  presence_record public.veroxa_presence_profiles%rowtype;
begin
  if (select auth.uid()) is null
     or not public.veroxa_current_user_is_team_for_restaurant(
       p_restaurant_id
     ) then
    raise exception using errcode = '42501',
      message = 'momo_team_presence_update_required';
  end if;
  select presence.* into presence_record
  from public.veroxa_presence_profiles presence
  where presence.id = p_presence_profile_id
    and presence.restaurant_id = p_restaurant_id
  for update;
  if presence_record.id is null then
    raise exception using errcode = '23503',
      message = 'presence_profile_not_in_momo_scope';
  end if;
  if p_access_status = 'revoked'
     and veroxa_private.canonical_https_url_v1(p_public_url)
       is not distinct from
       veroxa_private.canonical_https_url_v1(presence_record.public_url)
     and p_truth_status = presence_record.truth_status
     and nullif(pg_catalog.btrim(p_notes), '')
       is not distinct from presence_record.notes
     and p_confirmation_id is not distinct from
       presence_record.owner_confirmation_id then
    update public.veroxa_presence_profiles target
    set access_status = 'revoked'
    where target.id = presence_record.id;
    return presence_record.id;
  end if;
  select gate.connected_platform_workflow_available
    into strict gate_available
  from veroxa_private.momo_team_platform_workflow_gate_v1(
    p_restaurant_id
  ) gate;
  if not gate_available then
    raise exception using errcode = '55000',
      message = 'momo_connected_platform_workflow_deferred_until_ready_v1';
  end if;
  return veroxa_private.veroxa_update_momo_presence_pre_upload_ready_gate_v1(
    p_restaurant_id, p_presence_profile_id, p_public_url,
    p_access_status, p_truth_status, p_notes, p_confirmation_id
  );
end;
$$;
revoke all on function public.veroxa_update_momo_presence_v1(
  uuid,uuid,text,public.veroxa_connection_status_v1,
  public.veroxa_truth_status_v1,text,uuid
)
from public, anon, authenticated, service_role;
grant execute on function public.veroxa_update_momo_presence_v1(
  uuid,uuid,text,public.veroxa_connection_status_v1,
  public.veroxa_truth_status_v1,text,uuid
)
to authenticated;

-- Direct service-role DML would bypass the exact profile-plus-Ready RPC gate.
-- Internal workflows must use the reviewed security-definer entry points;
-- provider and presence tables remain readable but cannot be mutated directly.
revoke all on table
  public.veroxa_presence_profiles,
  public.veroxa_provider_connections
from service_role;
grant select on table
  public.veroxa_presence_profiles,
  public.veroxa_provider_connections
to service_role;

comment on function
  public.veroxa_momo_team_platform_workflow_gate_v1(uuid) is
  'Tenant-bound read-only authority bridge. Connected-platform work remains deferred until the durable Client-owned profile marker and historical exact coordinator Ready proof both exist; later asset disposition does not erase completed-system proof.';

create or replace function
  public.veroxa_momo_team_upload_ready_monitor_v1(
    p_restaurant_id uuid
  )
returns table (
  workflow_id uuid,
  asset_id uuid,
  workflow_stage text,
  workflow_state text,
  stage_attempt_count smallint,
  max_stage_attempts smallint,
  total_claim_count integer,
  due_at timestamptz,
  dead_lettered_at timestamptz,
  failure_code text,
  exception_incident_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
     or not public.veroxa_current_user_is_team_for_restaurant(
       p_restaurant_id
     ) then
    raise exception using errcode = '42501',
      message = 'active_momo_team_required';
  end if;
  if (
    select pg_catalog.count(*)
    from veroxa_private.momo_upload_ready_workflows_v1 workflow
    where workflow.restaurant_id = p_restaurant_id
      and workflow.state in (
        'pending', 'leased', 'retry_wait', 'dead_letter'
      )
  ) > 100 then
    raise exception using errcode = '54000',
      message = 'momo_upload_ready_monitor_capacity_exceeded';
  end if;

  return query
  select workflow.id,
    workflow.asset_id,
    workflow.stage,
    workflow.state,
    workflow.stage_attempt_count,
    workflow.max_stage_attempts,
    workflow.total_claim_count,
    case
      when workflow.state = 'pending' then workflow.last_transition_at
      when workflow.state = 'retry_wait' then workflow.next_attempt_at
      else null
    end,
    workflow.dead_lettered_at,
    case
      when workflow.last_failure_code is null then null
      when workflow.last_failure_code = 'workflow_lease_expired'
        then 'workflow_lease_expired'
      when workflow.last_failure_code = 'workflow_source_authority_stale'
        then 'workflow_source_authority_stale'
      when workflow.state = 'retry_wait'
        then 'automatic_preparation_retryable_failure'
      when workflow.state = 'dead_letter'
        then 'automatic_preparation_terminal_failure'
      else null
    end,
    case when workflow.state = 'dead_letter'
      then provider_review.incident_id else null end
  from veroxa_private.momo_upload_ready_workflows_v1 workflow
  left join veroxa_private.momo_upload_ready_provider_reviews_v1
    provider_review on provider_review.workflow_id = workflow.id
    and provider_review.resolution_state = 'provider_review_required'
    and not provider_review.second_provider_call_allowed
    and not provider_review.external_write_allowed
  where workflow.restaurant_id = p_restaurant_id
    and workflow.state in (
      'pending', 'leased', 'retry_wait', 'dead_letter'
    )
  order by
    case workflow.state
      when 'dead_letter' then 0
      when 'retry_wait' then 1
      when 'pending' then 2
      else 3
    end,
    coalesce(
      workflow.dead_lettered_at,
      workflow.next_attempt_at,
      workflow.last_transition_at
    ) desc,
    workflow.id
  -- The 101st row makes a concurrent capacity race fail closed in the strict
  -- application parser rather than silently truncating status truth.
  limit 101;
end;
$$;

revoke all on function
  public.veroxa_momo_team_upload_ready_monitor_v1(uuid)
from public, anon, authenticated, service_role;
grant execute on function
  public.veroxa_momo_team_upload_ready_monitor_v1(uuid)
to authenticated;

create or replace function
  public.veroxa_momo_client_upload_ready_status_v1(
    p_restaurant_id uuid
  )
returns table (
  asset_id uuid,
  preparation_stage text,
  preparation_status text,
  retry_at timestamptz,
  exception_recorded_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
     or not public.veroxa_current_user_has_active_restaurant(
       p_restaurant_id
     ) then
    raise exception using errcode = '42501',
      message = 'active_momo_client_required';
  end if;
  return query
  with ranked_workflow as materialized (
    select workflow.*,
      pg_catalog.count(*) filter (
        where workflow.state <> 'completed'
      ) over () as active_workflow_count,
      pg_catalog.row_number() over (
        partition by (workflow.state = 'completed')
        order by workflow.completed_at desc nulls last, workflow.id desc
      ) as completed_workflow_rank
    from veroxa_private.momo_upload_ready_workflows_v1 workflow
    where workflow.restaurant_id = p_restaurant_id
  ),
  projected_workflow as materialized (
    select workflow.*
    from ranked_workflow workflow
    where workflow.state <> 'completed'
      or (
        workflow.state = 'completed'
        and workflow.active_workflow_count <= 100
        and workflow.completed_workflow_rank <=
          100 - workflow.active_workflow_count
      )
  )
  select workflow.asset_id,
    case workflow.stage
      when 'assessment' then 'checking_media'
      when 'association' then 'preparing_content'
      when 'image' then 'enhancing_image'
      when 'ready' then 'ready'
      else null::text
    end,
    case workflow.state
      when 'pending' then 'preparing'
      when 'leased' then 'preparing'
      when 'retry_wait' then 'retrying'
      when 'dead_letter' then 'needs_veroxa_attention'
      when 'completed' then 'ready'
      else null::text
    end,
    case when workflow.state = 'retry_wait'
      then workflow.next_attempt_at else null end,
    case when workflow.state = 'dead_letter'
      then workflow.dead_lettered_at else null end
  from projected_workflow workflow
  order by
    case workflow.state
      when 'dead_letter' then 0
      when 'retry_wait' then 1
      when 'pending' then 2
      when 'leased' then 3
      when 'completed' then 4
      else 5
    end,
    case workflow.state
      when 'dead_letter' then workflow.dead_lettered_at
      when 'retry_wait' then workflow.next_attempt_at
      when 'completed' then workflow.completed_at
      else workflow.last_transition_at
    end desc nulls last,
    workflow.id desc
  -- A normal projection contains every active workflow plus only the newest
  -- completed statuses, up to 100 rows total. The 101st active row is retained
  -- as a fail-closed sentinel for the strict application parser. Ranking and
  -- projection share this single statement snapshot.
  limit 101;
end;
$$;

revoke all on function
  public.veroxa_momo_client_upload_ready_status_v1(uuid)
from public, anon, authenticated, service_role;
grant execute on function
  public.veroxa_momo_client_upload_ready_status_v1(uuid)
to authenticated;

comment on function
  public.veroxa_momo_team_upload_ready_monitor_v1(uuid) is
  'Read-only, tenant-bound Team monitor for active upload-to-Ready lifecycle and exact sanitized incident linkage. Raw workflow/event/provider-review evidence remains private.';

comment on function
  public.veroxa_momo_client_upload_ready_status_v1(uuid) is
  'Read-only, tenant-bound Client bridge for every active preparation plus the newest completed statuses within a 100-row projection, without internal workflow data.';
