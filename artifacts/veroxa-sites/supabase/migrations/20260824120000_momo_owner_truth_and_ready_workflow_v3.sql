-- Forward-only migration: momo_owner_truth_and_ready_workflow_v3.
-- Never edit these bytes after the migration is applied.

-- ---------------------------------------------------------------------------
-- One restaurant-owned, atomic confirmation for the complete current profile.
-- ---------------------------------------------------------------------------

create or replace function public.veroxa_owner_confirm_all_truth_v2(
  p_restaurant_id uuid,
  p_items jsonb
)
returns table (
  batch_id uuid,
  confirmations_applied integer,
  completed_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  current_count integer;
  item jsonb;
  applied_count integer := 0;
  result_batch_id uuid := gen_random_uuid();
  result_completed_at timestamptz;
begin
  if actor_id is null
     or not public.veroxa_current_user_has_active_restaurant(
       p_restaurant_id
     )
     or veroxa_private.momo_evidence_class_for_user_v1(
       p_restaurant_id, actor_id
     ) is distinct from 'real_owner' then
    raise exception using errcode = '42501',
      message = 'active_real_owner_client_required';
  end if;

  if pg_catalog.jsonb_typeof(p_items) is distinct from 'array'
     or pg_catalog.jsonb_array_length(p_items) not between 1 and 128 then
    raise exception using errcode = '22023',
      message = 'complete_owner_truth_items_required';
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_items) entry(value)
    where pg_catalog.jsonb_typeof(entry.value) is distinct from 'object'
      or not coalesce(entry.value ?& array[
        'truthFieldId', 'expectedSubjectSnapshotSha256', 'decision',
        'proposedValue', 'notes'
      ], false)
      or entry.value - array[
        'truthFieldId', 'expectedSubjectSnapshotSha256', 'decision',
        'proposedValue', 'notes'
      ] <> '{}'::jsonb
      or pg_catalog.jsonb_typeof(entry.value -> 'truthFieldId')
        is distinct from 'string'
      or entry.value ->> 'truthFieldId' !~
        '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      or pg_catalog.jsonb_typeof(
        entry.value -> 'expectedSubjectSnapshotSha256'
      ) is distinct from 'string'
      or entry.value ->> 'expectedSubjectSnapshotSha256'
        !~ '^[0-9a-f]{64}$'
      or entry.value ->> 'decision' not in ('confirm', 'correct')
      or (
        entry.value -> 'notes' <> 'null'::jsonb
        and (
          pg_catalog.jsonb_typeof(entry.value -> 'notes')
            is distinct from 'string'
          or pg_catalog.char_length(entry.value ->> 'notes') > 2000
        )
      )
      or (
        entry.value ->> 'decision' = 'confirm'
        and entry.value -> 'proposedValue' <> 'null'::jsonb
      )
      or (
        entry.value ->> 'decision' = 'correct'
        and entry.value -> 'proposedValue' = 'null'::jsonb
      )
  ) then
    raise exception using errcode = '22023',
      message = 'valid_complete_owner_truth_items_required';
  end if;

  if (
    select pg_catalog.count(*)
    from (
      select entry.value ->> 'truthFieldId' as truth_field_id
      from pg_catalog.jsonb_array_elements(p_items) entry(value)
      group by entry.value ->> 'truthFieldId'
    ) unique_items
  ) <> pg_catalog.jsonb_array_length(p_items) then
    raise exception using errcode = '22023',
      message = 'duplicate_owner_truth_item';
  end if;

  -- A row lock cannot exclude a concurrent insert of a newly-current field.
  -- Complete-profile confirmation is rare and short, so serialize all truth
  -- field writers while this transaction verifies and replaces the exact set.
  lock table public.veroxa_restaurant_truth_fields
    in share row exclusive mode;

  select pg_catalog.count(*)::integer into current_count
  from public.veroxa_restaurant_truth_fields field
  where field.restaurant_id = p_restaurant_id
    and field.is_current
    and field.status <> 'superseded';

  if current_count <> pg_catalog.jsonb_array_length(p_items)
     or exists (
       select 1
       from public.veroxa_restaurant_truth_fields field
       where field.restaurant_id = p_restaurant_id
         and field.is_current
         and field.status <> 'superseded'
         and not exists (
           select 1
           from pg_catalog.jsonb_array_elements(p_items) entry(value)
           where (entry.value ->> 'truthFieldId')::uuid = field.id
         )
     ) then
    raise exception using errcode = '40001',
      message = 'complete_truth_profile_changed_refresh_required';
  end if;

  -- Lock the complete current profile in a deterministic order. Every inner
  -- application remains snapshot-bound and the enclosing transaction rolls
  -- back all fields if even one field changes or fails validation.
  perform field.id
  from public.veroxa_restaurant_truth_fields field
  where field.restaurant_id = p_restaurant_id
    and field.is_current
    and field.status <> 'superseded'
  order by field.id
  for update;

  for item in
    select entry.value
    from pg_catalog.jsonb_array_elements(p_items) entry(value)
    order by entry.value ->> 'truthFieldId'
  loop
    perform result.confirmation_id
    from public.veroxa_owner_apply_truth_confirmation_v1(
      p_restaurant_id,
      (item ->> 'truthFieldId')::uuid,
      item ->> 'expectedSubjectSnapshotSha256',
      item ->> 'decision',
      case
        when item ->> 'decision' = 'correct'
          then item -> 'proposedValue'
        else null::jsonb
      end,
      nullif(pg_catalog.btrim(item ->> 'notes'), '')
    ) result;
    applied_count := applied_count + 1;
  end loop;

  if applied_count <> current_count then
    raise exception using errcode = '40001',
      message = 'complete_truth_profile_application_incomplete';
  end if;

  result_completed_at := pg_catalog.clock_timestamp();
  return query select result_batch_id, applied_count, result_completed_at;
end;
$$;

revoke all on function public.veroxa_owner_confirm_all_truth_v2(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.veroxa_owner_confirm_all_truth_v2(uuid, jsonb)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Ready-v3 Team semantics: approve the exact package for the internal
-- scheduling handoff, or reject that exact package with durable feedback.
-- Neither path schedules, posts, connects a provider, or permits an external
-- write. Rejection does not destroy the source media and a future package may
-- use the typed feedback as preparation context.
-- ---------------------------------------------------------------------------

create table veroxa_private.momo_ready_workflow_decisions_v3 (
  id uuid primary key default gen_random_uuid(),
  schema_version text not null default
    'momo-ready-workflow-decision-2026-08-24-v3'
    check (
      schema_version = 'momo-ready-workflow-decision-2026-08-24-v3'
    ),
  restaurant_id uuid not null
    references public.veroxa_restaurants(id) on delete restrict,
  ready_package_id uuid not null unique
    references public.veroxa_momo_ready_packages_v2(id) on delete restrict,
  output_sha256 text not null check (output_sha256 ~ '^[0-9a-f]{64}$'),
  source_content_sha256 text not null
    check (source_content_sha256 ~ '^[0-9a-f]{64}$'),
  review_snapshot_sha256 text not null
    check (review_snapshot_sha256 ~ '^[0-9a-f]{64}$'),
  decision text not null
    check (decision in ('approved_for_scheduling', 'rejected')),
  decision_reason text,
  approval_attestation text,
  approval_attestation_sha256 text,
  legacy_authority_id uuid references
    veroxa_private.momo_ready_decisions_v2(id) on delete restrict,
  scheduling_queue_state text not null check (
    scheduling_queue_state in (
      'approved_pending_schedule_configuration', 'not_approved'
    )
  ),
  feedback_capture_status text not null check (
    feedback_capture_status in (
      'not_applicable', 'captured_for_veroxa_preparation'
    )
  ),
  decision_request_sha256 text not null unique
    check (decision_request_sha256 ~ '^[0-9a-f]{64}$'),
  decided_by uuid not null
    references public.veroxa_user_profiles(user_id) on delete restrict,
  decided_at timestamptz not null default pg_catalog.clock_timestamp(),
  external_write_allowed boolean not null default false
    check (not external_write_allowed),
  constraint momo_ready_workflow_decisions_v3_semantics check (
    (
      decision = 'approved_for_scheduling'
      and decision_reason is null
      and approval_attestation =
        'Team Faraz inspected the exact Veroxa Ready image and its Instagram, Facebook, and Google Business package. This approves the exact package for Veroxa''s internal scheduling handoff only; it does not choose a time, connect a provider, schedule, publish, or authorize any external write.'
      and approval_attestation_sha256 = pg_catalog.encode(
        extensions.digest(
          pg_catalog.convert_to(approval_attestation, 'UTF8'), 'sha256'
        ),
        'hex'
      )
      and legacy_authority_id is not null
      and scheduling_queue_state =
        'approved_pending_schedule_configuration'
      and feedback_capture_status = 'not_applicable'
    )
    or (
      decision = 'rejected'
      and decision_reason is not null
      and decision_reason = pg_catalog.btrim(decision_reason)
      and pg_catalog.char_length(decision_reason) between 4 and 1000
      and decision_reason !~ '[[:cntrl:]]'
      and approval_attestation is null
      and approval_attestation_sha256 is null
      and legacy_authority_id is null
      and scheduling_queue_state = 'not_approved'
      and feedback_capture_status =
        'captured_for_veroxa_preparation'
    )
  )
);

create index momo_ready_workflow_decisions_v3_restaurant_time_idx
  on veroxa_private.momo_ready_workflow_decisions_v3 (
    restaurant_id, decided_at desc, id desc
  );

create trigger momo_ready_workflow_decisions_v3_append_only
before update or delete
on veroxa_private.momo_ready_workflow_decisions_v3
for each row execute function veroxa_private.momo_v2_append_only_guard();

alter table veroxa_private.momo_ready_workflow_decisions_v3
  enable row level security;
alter table veroxa_private.momo_ready_workflow_decisions_v3
  force row level security;
revoke all on table veroxa_private.momo_ready_workflow_decisions_v3
  from public, anon, authenticated, service_role;

create or replace function
  veroxa_private.validate_momo_ready_workflow_decision_v3()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  ready public.veroxa_momo_ready_packages_v2%rowtype;
  status record;
  expected_request_sha256 text;
begin
  if actor_id is null
     or new.decided_by is distinct from actor_id
     or not public.veroxa_current_user_is_team_for_restaurant(
       new.restaurant_id
     ) then
    raise exception using errcode = '42501',
      message = 'active_team_ready_workflow_decision_required_v3';
  end if;

  select candidate.* into ready
  from public.veroxa_momo_ready_packages_v2 candidate
  where candidate.id = new.ready_package_id
    and candidate.restaurant_id = new.restaurant_id
  for key share;

  select candidate.* into status
  from public.veroxa_momo_ready_review_status_v2(
    new.restaurant_id, new.ready_package_id
  ) candidate;

  expected_request_sha256 := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        veroxa_private.momo_canonical_json_v1(
          pg_catalog.jsonb_build_object(
            'schemaVersion',
              'momo-ready-workflow-decision-request-2026-08-24-v3',
            'restaurantId', new.restaurant_id,
            'readyPackageId', new.ready_package_id,
            'outputSha256', new.output_sha256,
            'sourceContentSha256', new.source_content_sha256,
            'reviewSnapshotSha256', new.review_snapshot_sha256,
            'decision', new.decision,
            'reason', new.decision_reason,
            'approvalAttestation', new.approval_attestation,
            'externalWriteAllowed', false
          )
        ),
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  if ready.id is null
     or ready.status <> 'veroxa_ready'
     or ready.external_write_allowed
     or new.output_sha256 is distinct from ready.output_sha256
     or new.source_content_sha256 is distinct from
       ready.source_content_sha256
     or status.ready_package_id is null
     or new.review_snapshot_sha256 is distinct from
       status.current_review_snapshot_sha256
     or not status.snapshot_current
     or new.decision_request_sha256 is distinct from
       expected_request_sha256
     or new.external_write_allowed then
    raise exception using errcode = '23514',
      message = 'momo_ready_workflow_decision_coherence_failed_v3';
  end if;

  if new.decision = 'approved_for_scheduling' and (
    status.review_state not in (
      'awaiting_team_review', 'approved_for_manual_export'
    )
    or status.blocker_codes <> '[]'::jsonb
    or status.terminal_decision = 'discarded'
    or status.decision_id is distinct from new.legacy_authority_id
  ) then
    raise exception using errcode = '23514',
      message = 'momo_ready_scheduling_approval_not_current_v3';
  end if;

  if new.decision = 'rejected' and (
    status.review_state <> 'awaiting_team_review'
    or status.terminal_decision is not null
    or status.blocker_codes <> '[]'::jsonb
  ) then
    raise exception using errcode = '23514',
      message = 'momo_ready_rejection_not_current_v3';
  end if;

  new.decided_at := pg_catalog.clock_timestamp();
  new.external_write_allowed := false;
  return new;
end;
$$;

revoke all on function
  veroxa_private.validate_momo_ready_workflow_decision_v3()
  from public, anon, authenticated, service_role;

create trigger momo_ready_workflow_decisions_v3_validate
before insert
on veroxa_private.momo_ready_workflow_decisions_v3
for each row execute function
  veroxa_private.validate_momo_ready_workflow_decision_v3();

create or replace function public.veroxa_momo_ready_review_status_v3(
  p_restaurant_id uuid,
  p_ready_package_id uuid default null
)
returns table (
  ready_package_id uuid,
  review_state text,
  terminal_decision text,
  decision_review_snapshot_sha256 text,
  decision_id uuid,
  decided_by uuid,
  decided_at timestamptz,
  rejection_reason text,
  feedback_capture_status text,
  scheduling_queue_state text,
  current_review_snapshot_sha256 text,
  snapshot_current boolean,
  can_enter_scheduling_queue boolean,
  source_excluded boolean,
  external_write_allowed boolean,
  blocker_codes jsonb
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
      message = 'momo_ready_team_review_required_v3';
  end if;

  return query
  with base as materialized (
    select status.*
    from public.veroxa_momo_ready_review_status_v2(
      p_restaurant_id, p_ready_package_id
    ) status
  )
  select base.ready_package_id,
    case
      when workflow.decision = 'rejected' then 'rejected'
      when workflow.decision = 'approved_for_scheduling'
       and base.review_state = 'approved_for_manual_export'
       and base.snapshot_current
       and base.can_manual_export
       and base.blocker_codes = '[]'::jsonb
        then 'approved_for_scheduling'
      when workflow.decision = 'approved_for_scheduling'
        then 'blocked'
      when workflow.id is null and base.review_state = 'discarded'
        then 'rejected'
      when workflow.id is null
       and base.review_state = 'approved_for_manual_export'
       and base.snapshot_current
       and base.can_manual_export
       and base.blocker_codes = '[]'::jsonb
        then 'awaiting_team_review'
      else base.review_state
    end,
    case
      when workflow.id is not null then workflow.decision
      when base.review_state = 'discarded' then 'rejected'
      else null::text
    end,
    case
      when workflow.id is not null then workflow.review_snapshot_sha256
      when base.review_state = 'discarded'
        then base.decision_review_snapshot_sha256
      else null::text
    end,
    coalesce(
      workflow.id,
      case when base.review_state = 'discarded' then base.decision_id end
    ),
    coalesce(
      workflow.decided_by,
      case when base.review_state = 'discarded' then base.decided_by end
    ),
    coalesce(
      workflow.decided_at,
      case when base.review_state = 'discarded' then base.decided_at end
    ),
    coalesce(
      workflow.decision_reason,
      case when base.review_state = 'discarded' then base.decision_reason end
    ),
    case
      when workflow.decision = 'rejected'
        then workflow.feedback_capture_status
      when workflow.id is null and base.review_state = 'discarded'
        then 'legacy_rejection_retained'
      else 'not_applicable'
    end,
    case
      when workflow.decision = 'approved_for_scheduling'
       and base.review_state = 'approved_for_manual_export'
       and base.snapshot_current
       and base.can_manual_export
       and base.blocker_codes = '[]'::jsonb
        then workflow.scheduling_queue_state
      else 'not_approved'
    end,
    base.current_review_snapshot_sha256,
    case
      when workflow.id is not null
        then workflow.review_snapshot_sha256 =
          base.current_review_snapshot_sha256
      else base.snapshot_current
    end,
    workflow.decision = 'approved_for_scheduling'
      and base.review_state = 'approved_for_manual_export'
      and workflow.review_snapshot_sha256 =
        base.current_review_snapshot_sha256
      and base.snapshot_current
      and base.can_manual_export
      and base.blocker_codes = '[]'::jsonb,
    workflow.id is null and base.review_state = 'discarded',
    false,
    case
      when workflow.decision = 'rejected'
        then '[]'::jsonb
      when workflow.decision = 'approved_for_scheduling'
       and workflow.review_snapshot_sha256 <>
         base.current_review_snapshot_sha256
        then veroxa_private.momo_ready_v2_blockers_v1(
          base.blocker_codes, 'review_snapshot_stale'
        )
      when workflow.id is null
       and base.review_state = 'approved_for_manual_export'
       and base.snapshot_current
       and base.can_manual_export
        then '[]'::jsonb
      else base.blocker_codes
    end
  from base
  left join veroxa_private.momo_ready_workflow_decisions_v3 workflow
    on workflow.ready_package_id = base.ready_package_id
   and workflow.restaurant_id = p_restaurant_id
   and not workflow.external_write_allowed
  order by base.ready_package_id;
end;
$$;

revoke all on function public.veroxa_momo_ready_review_status_v3(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.veroxa_momo_ready_review_status_v3(uuid, uuid)
  to authenticated;

create or replace function public.veroxa_decide_momo_ready_package_v3(
  p_ready_package_id uuid,
  p_decision text,
  p_expected_review_snapshot_sha256 text,
  p_reason text default null,
  p_approval_attestation text default null
)
returns table (
  decision_id uuid,
  ready_package_id uuid,
  review_state text,
  terminal_decision text,
  decision_review_snapshot_sha256 text,
  replayed boolean,
  decided_by uuid,
  decided_at timestamptz,
  rejection_reason text,
  feedback_capture_status text,
  scheduling_queue_state text,
  current_review_snapshot_sha256 text,
  snapshot_current boolean,
  can_enter_scheduling_queue boolean,
  source_excluded boolean,
  external_write_allowed boolean,
  blocker_codes jsonb
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  ready public.veroxa_momo_ready_packages_v2%rowtype;
  base record;
  existing veroxa_private.momo_ready_workflow_decisions_v3%rowtype;
  inserted veroxa_private.momo_ready_workflow_decisions_v3%rowtype;
  legacy_decision record;
  normalized_reason text := nullif(pg_catalog.btrim(p_reason), '');
  normalized_attestation text := nullif(
    pg_catalog.btrim(p_approval_attestation), ''
  );
  request_sha256 text;
  approval_attestation_sha256 text;
  result_status record;
begin
  select candidate.* into ready
  from public.veroxa_momo_ready_packages_v2 candidate
  where candidate.id = p_ready_package_id
  for update;

  if actor_id is null
     or ready.id is null
     or not public.veroxa_current_user_is_team_for_restaurant(
       ready.restaurant_id
     ) then
    raise exception using errcode = '42501',
      message = 'active_team_ready_workflow_decision_required_v3';
  end if;
  if p_decision not in ('approved_for_scheduling', 'rejected')
     or p_expected_review_snapshot_sha256 is null
     or p_expected_review_snapshot_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023',
      message = 'valid_ready_workflow_decision_required_v3';
  end if;
  if p_decision = 'rejected' and (
    normalized_reason is null
    or pg_catalog.char_length(normalized_reason) not between 4 and 1000
    or normalized_reason ~ '[[:cntrl:]]'
    or normalized_attestation is not null
  ) then
    raise exception using errcode = '22023',
      message = 'momo_ready_rejection_reason_required_v3';
  end if;
  if p_decision = 'approved_for_scheduling' and (
    normalized_reason is not null
    or normalized_attestation is distinct from
      'Team Faraz inspected the exact Veroxa Ready image and its Instagram, Facebook, and Google Business package. This approves the exact package for Veroxa''s internal scheduling handoff only; it does not choose a time, connect a provider, schedule, publish, or authorize any external write.'
  ) then
    raise exception using errcode = '22023',
      message = 'exact_ready_scheduling_attestation_required_v3';
  end if;

  select decision.* into existing
  from veroxa_private.momo_ready_workflow_decisions_v3 decision
  where decision.ready_package_id = ready.id;

  if found then
    if existing.decision is distinct from p_decision
       or existing.review_snapshot_sha256 is distinct from
         p_expected_review_snapshot_sha256
       or existing.decision_reason is distinct from normalized_reason
       or existing.approval_attestation is distinct from
         normalized_attestation then
      raise exception using errcode = '23505',
        message = 'ready_workflow_decision_terminal_conflict_v3';
    end if;
    select status.* into result_status
    from public.veroxa_momo_ready_review_status_v3(
      ready.restaurant_id, ready.id
    ) status;
    return query select existing.id, result_status.ready_package_id,
      result_status.review_state, result_status.terminal_decision,
      result_status.decision_review_snapshot_sha256, true,
      result_status.decided_by, result_status.decided_at,
      result_status.rejection_reason,
      result_status.feedback_capture_status,
      result_status.scheduling_queue_state,
      result_status.current_review_snapshot_sha256,
      result_status.snapshot_current,
      result_status.can_enter_scheduling_queue,
      result_status.source_excluded,
      false, result_status.blocker_codes;
    return;
  end if;

  select status.* into base
  from public.veroxa_momo_ready_review_status_v2(
    ready.restaurant_id, ready.id
  ) status;

  if base.ready_package_id is null
     or base.current_review_snapshot_sha256 is distinct from
       p_expected_review_snapshot_sha256
     or not base.snapshot_current
     or base.blocker_codes <> '[]'::jsonb then
    raise exception using errcode = '40001',
      message = 'ready_package_changed_refresh_required_v3';
  end if;

  if p_decision = 'rejected' then
    if base.review_state <> 'awaiting_team_review'
       or base.terminal_decision is not null then
      raise exception using errcode = '23514',
        message = 'ready_package_not_rejectable_v3';
    end if;
  else
    if base.review_state not in (
      'awaiting_team_review', 'approved_for_manual_export'
    ) or base.terminal_decision = 'discarded' then
      raise exception using errcode = '23514',
        message = 'ready_package_not_approvable_for_scheduling_v3';
    end if;
    select decision.* into legacy_decision
    from public.veroxa_decide_momo_ready_package_v2(
      ready.id,
      'approved_for_manual_export',
      p_expected_review_snapshot_sha256,
      null,
      'Team Faraz reviewed the exact rendered image, generic visual assessment and tags, owner-grounded public copy, alt text, calls to action, and the current evidence snapshot. This approval permits manual copy and download only; it does not schedule, post, connect a provider, or authorize any external write.'
    ) decision;
    if legacy_decision.decision_id is null
       or legacy_decision.review_state <>
         'approved_for_manual_export'
       or not legacy_decision.snapshot_current
       or not legacy_decision.can_manual_export
       or legacy_decision.external_write_allowed then
      raise exception using errcode = '40001',
        message = 'ready_scheduling_authority_not_current_v3';
    end if;
    approval_attestation_sha256 := pg_catalog.encode(
      extensions.digest(
        pg_catalog.convert_to(normalized_attestation, 'UTF8'), 'sha256'
      ),
      'hex'
    );
  end if;

  request_sha256 := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        veroxa_private.momo_canonical_json_v1(
          pg_catalog.jsonb_build_object(
            'schemaVersion',
              'momo-ready-workflow-decision-request-2026-08-24-v3',
            'restaurantId', ready.restaurant_id,
            'readyPackageId', ready.id,
            'outputSha256', ready.output_sha256,
            'sourceContentSha256', ready.source_content_sha256,
            'reviewSnapshotSha256',
              p_expected_review_snapshot_sha256,
            'decision', p_decision,
            'reason', normalized_reason,
            'approvalAttestation', normalized_attestation,
            'externalWriteAllowed', false
          )
        ),
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into veroxa_private.momo_ready_workflow_decisions_v3 (
    restaurant_id,
    ready_package_id,
    output_sha256,
    source_content_sha256,
    review_snapshot_sha256,
    decision,
    decision_reason,
    approval_attestation,
    approval_attestation_sha256,
    legacy_authority_id,
    scheduling_queue_state,
    feedback_capture_status,
    decision_request_sha256,
    decided_by
  ) values (
    ready.restaurant_id,
    ready.id,
    ready.output_sha256,
    ready.source_content_sha256,
    p_expected_review_snapshot_sha256,
    p_decision,
    case when p_decision = 'rejected' then normalized_reason end,
    case
      when p_decision = 'approved_for_scheduling'
        then normalized_attestation
    end,
    approval_attestation_sha256,
    case
      when p_decision = 'approved_for_scheduling'
        then legacy_decision.decision_id
    end,
    case
      when p_decision = 'approved_for_scheduling'
        then 'approved_pending_schedule_configuration'
      else 'not_approved'
    end,
    case
      when p_decision = 'rejected'
        then 'captured_for_veroxa_preparation'
      else 'not_applicable'
    end,
    request_sha256,
    actor_id
  ) returning * into inserted;

  select status.* into result_status
  from public.veroxa_momo_ready_review_status_v3(
    ready.restaurant_id, ready.id
  ) status;

  return query select inserted.id, result_status.ready_package_id,
    result_status.review_state, result_status.terminal_decision,
    result_status.decision_review_snapshot_sha256, false,
    result_status.decided_by, result_status.decided_at,
    result_status.rejection_reason,
    result_status.feedback_capture_status,
    result_status.scheduling_queue_state,
    result_status.current_review_snapshot_sha256,
    result_status.snapshot_current,
    result_status.can_enter_scheduling_queue,
    result_status.source_excluded,
    false, result_status.blocker_codes;
end;
$$;

revoke all on function public.veroxa_decide_momo_ready_package_v3(
  uuid, text, text, text, text
) from public, anon, authenticated, service_role;
grant execute on function public.veroxa_decide_momo_ready_package_v3(
  uuid, text, text, text, text
) to authenticated;

-- Only the v3 decision entry point may create new Ready decisions. The v2
-- status function remains readable for the v3 adapter and historical audit.
revoke execute on function public.veroxa_decide_momo_ready_package_v2(
  uuid, text, text, text, text
) from authenticated;
revoke execute on function public.veroxa_record_momo_ready_disposition_v1(
  uuid, uuid, text, text, text, text, jsonb
) from authenticated;
