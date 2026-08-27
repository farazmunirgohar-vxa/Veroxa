import type { MomoWorkspaceData } from "./momo-data.ts";
import {
  momoCanonicalOwnerTruthCompletion,
  momoConnectedPlatformWorkflowAvailable,
  momoConnectionIsCurrentlyEligible,
} from "./momo-operating-gates.ts";

export type MomoTeamDestination =
  | "team-intelligence"
  | "team-media"
  | "team-content"
  | "team-presence"
  | "team-work"
  | "team-reports"
  | "team-readiness";

export type MomoTeamAttention = {
  key: string;
  title: string;
  detail: string;
  action: string;
  destination: MomoTeamDestination;
  tone: "urgent" | "decision" | "standard";
};

export type MomoTeamStageStatus =
  | "Complete"
  | "Deferred"
  | "In progress"
  | "Needs attention"
  | "Waiting on Momo"
  | "Blocked"
  | "Not started";

export type MomoTeamStage = {
  key: string;
  title: string;
  status: MomoTeamStageStatus;
  detail: string;
  destination: MomoTeamDestination;
};

export type MomoTeamRecentUpdate = {
  id: string;
  title: string;
  occurredAt: string;
};

type RankedMomoTeamAttention = {
  item: MomoTeamAttention;
  occurredAt: number;
};

const attentionToneRank: Record<MomoTeamAttention["tone"], number> = {
  urgent: 0,
  decision: 1,
  standard: 2,
};

const attentionTime = (value: string | null | undefined): number => {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : 0;
};

const latestAttentionTime = (
  values: Array<string | null | undefined>,
): string | null => {
  let latest: string | null = null;
  let latestTime = 0;
  for (const value of values) {
    const parsed = attentionTime(value);
    if (parsed > latestTime) {
      latest = value ?? null;
      latestTime = parsed;
    }
  }
  return latest;
};

const providerCapability = (provider: string) =>
  provider === "google_business" ? "google_business_publish"
    : provider === "facebook" ? "facebook_publish"
      : provider === "instagram" ? "instagram_publish"
        : null;

const recentUpdateTitle = (eventType: string) => {
  const value = eventType.toLowerCase();
  if (value.includes("media")) return "Media updated";
  if (value.includes("content") || value.includes("approval")) return "Content review updated";
  if (value.includes("report")) return "Report updated";
  if (value.includes("work") || value.includes("task")) return "Task updated";
  if (value.includes("presence") || value.includes("connection")) return "Online presence updated";
  if (value.includes("onboarding") || value.includes("truth") || value.includes("confirmation")) return "Restaurant details updated";
  if (value.includes("publish")) return "Publishing status updated";
  return "Momo workspace updated";
};

const incidentTitle = (stage: string) => {
  if (stage === "media_intake") return "Media upload needs attention";
  if (stage === "rights_reconciliation") return "Media permission needs attention";
  if (stage === "automation_reservation") return "Automatic preparation could not start";
  if (stage === "provider_review") return "Provider result needs review";
  if (stage === "content_processing") return "Content preparation needs recovery";
  return "Content package failed verification";
};

const incidentDetail = (value: unknown): string => {
  if (!Array.isArray(value)) return "Open the exception to review its verified evidence and safest next action.";
  const messages = value.filter((item): item is string => typeof item === "string")
    .map((item) => item.replaceAll("_", " "));
  return messages.length ? messages.join(" · ") : "Open the exception to review its verified evidence and safest next action.";
};

export function buildMomoTeamSummary(data: MomoWorkspaceData) {
  const ownerTruth = momoCanonicalOwnerTruthCompletion(data);
  const authoritativeProfileComplete =
    data.teamPlatformWorkflowGate?.profile_lock_recorded === true;
  const connectedPlatformWorkflowAvailable =
    momoConnectedPlatformWorkflowAvailable(data);
  const eligibleConnections = data.connections.filter((connection) => {
    const capability = providerCapability(connection.provider);
    return capability ? momoConnectionIsCurrentlyEligible(connection, capability) : false;
  }).length;
  const pendingConfirmations = data.confirmations.filter((item) => ["pending", "in_review"].includes(item.status)).length;
  const pendingReportApprovals = data.approvals.filter((item) =>
    item.status === "pending" && item.subject_type === "report").length;
  const blockedWork = data.work.filter((item) => item.status === "blocked" || Boolean(item.blocked_reason)).length;
  const failedWork = data.work.filter((item) => item.status === "failed").length;
  const openAlerts = data.alerts.filter((item) => ["open", "active"].includes(item.status)).length;
  const openIncidents = (data.exceptionIncidentsV2 ?? []).filter((item) => item.status === "open");
  const mediaIncidents = openIncidents.filter((item) => ["media_intake", "rights_reconciliation", "automation_reservation", "provider_review"].includes(item.stage));
  const contentIncidents = openIncidents.filter((item) => ["content_processing", "content_validation"].includes(item.stage));
  const coordinatorRetries = (data.uploadReadyTeamMonitor ?? []).filter(
    (item) => item.workflow_state === "retry_wait",
  );
  const coordinatorDeadLetters = (data.uploadReadyTeamMonitor ?? []).filter(
    (item) => item.workflow_state === "dead_letter",
  );
  const openProviderReviewIncidentIds = new Set(
    mediaIncidents
      .filter((item) => item.stage === "provider_review")
      .map((item) => item.id.toLowerCase()),
  );
  const coordinatorDeadLettersWithoutIncident = coordinatorDeadLetters.filter(
    (workflow) => !workflow.exception_incident_id ||
      !openProviderReviewIncidentIds.has(workflow.exception_incident_id),
  );
  const latestAutomationRunByIdentity = new Map<string, MomoWorkspaceData["contentAiRuns"][number]>();
  for (const run of data.contentAiRuns) {
    if (run.decision_mode === "automation_policy_v2" && run.automation_identity_id &&
      !latestAutomationRunByIdentity.has(run.automation_identity_id)) {
      latestAutomationRunByIdentity.set(run.automation_identity_id, run);
    }
  }
  const veroxaReady = (data.veroxaReadyPackagesV2 ?? []).filter((item) =>
    !item.identity_id || !latestAutomationRunByIdentity.has(item.identity_id) ||
    latestAutomationRunByIdentity.get(item.identity_id)?.id === item.content_ai_run_id
  );
  const automationRuns = [...latestAutomationRunByIdentity.values()].filter((item) =>
    !["materialized", "rejected", "failed"].includes(item.status) &&
    !veroxaReady.some((ready) => ready.content_ai_run_id === item.id)
  );
  const identityLinks = data.mediaIdentityLinksV2 ?? [];
  const canonicalMediaCount = identityLinks.length
    ? new Set(identityLinks.map((item) => item.identity_id)).size
    : new Set(data.media.map((item) => item.content_sha256 || item.id)).size;
  const readyCanonicalCount = new Set(veroxaReady.map((item) => item.identity_id || item.canonical_asset_id)).size;

  const attentionCandidates: RankedMomoTeamAttention[] = [];
  const addAttention = (
    item: MomoTeamAttention,
    occurredAt?: string | null,
  ) => attentionCandidates.push({ item, occurredAt: attentionTime(occurredAt) });
  for (const workflow of coordinatorDeadLettersWithoutIncident) addAttention({
    key: `momo-upload-ready-${workflow.workflow_id}`,
    title: "Automatic preparation stopped safely",
    detail: `Asset ${workflow.asset_id.slice(0, 8)}… · ${workflow.failure_code?.replaceAll("_", " ") || "terminal preparation failure"} · exception recorded ${workflow.dead_lettered_at || "without a timestamp"}`,
    action: "Review automatic exception",
    destination: "team-media",
    tone: "urgent",
  }, workflow.dead_lettered_at);
  for (const incident of openIncidents) addAttention({
    key: `momo-exception-${incident.id}`,
    title: incidentTitle(incident.stage),
    detail: `${incidentDetail(incident.blockers)}${incident.occurrence_count > 1 ? ` · ${incident.occurrence_count} matching occurrences consolidated` : ""}`,
    action: "Review exception",
    destination: ["content_processing", "content_validation"].includes(incident.stage) ? "team-content" : "team-media",
    tone: ["content_processing", "content_validation", "provider_review"].includes(incident.stage) ? "urgent" : "standard",
  }, incident.last_seen_at);
  if (openAlerts || failedWork) addAttention({
    key: "recovery",
    title: `${openAlerts + failedWork} urgent ${openAlerts + failedWork === 1 ? "issue needs" : "issues need"} review`,
    detail: "Open the work area to see the problem, owner, and safest next action.",
    action: "Review issue",
    destination: "team-work",
    tone: "urgent",
  }, latestAttentionTime([
    ...data.alerts
      .filter((item) => ["open", "active"].includes(item.status))
      .map((item) => item.opened_at),
    ...data.work
      .filter((item) => item.status === "failed")
      .map((item) => item.updated_at),
  ]));
  if (pendingConfirmations) addAttention({
    key: "restaurant-decisions",
    title: `${pendingConfirmations} restaurant ${pendingConfirmations === 1 ? "detail is" : "details are"} waiting for you`,
    detail: "Review the proposed Momo information and either accept it or request a correction.",
    action: "Review details",
    destination: "team-intelligence",
    tone: "decision",
  }, latestAttentionTime(data.confirmations
    .filter((item) => ["pending", "in_review"].includes(item.status))
    .map((item) => item.created_at)));
  if (pendingReportApprovals) addAttention({
    key: "report-decisions",
    title: `${pendingReportApprovals} report ${pendingReportApprovals === 1 ? "decision" : "decisions"} waiting`,
    detail: "Check the evidence and wording before a progress update can be released.",
    action: "Review report",
    destination: "team-reports",
    tone: "decision",
  }, latestAttentionTime(data.approvals
    .filter((item) => item.status === "pending" && item.subject_type === "report")
    .map((item) => item.requested_at)));
  if (blockedWork) addAttention({
    key: "blocked-work",
    title: `${blockedWork} ${blockedWork === 1 ? "task is" : "tasks are"} blocked`,
    detail: "See what is missing and whether Veroxa or Momo owns the next step.",
    action: "Resolve blocker",
    destination: "team-work",
    tone: "urgent",
  }, latestAttentionTime(data.work
    .filter((item) => item.status === "blocked" || Boolean(item.blocked_reason))
    .map((item) => item.updated_at)));
  if (attentionCandidates.length === 0 && data.readinessGate?.blocker_count) addAttention({
    key: "readiness-blockers",
    title: `${data.readinessGate.blocker_count} readiness ${data.readinessGate.blocker_count === 1 ? "blocker remains" : "blockers remain"}`,
    detail: "Review the exact unfinished requirements before the pilot can advance.",
    action: "Review progress",
    destination: "team-readiness",
    tone: "standard",
  });

  const attention = attentionCandidates
    .sort((left, right) =>
      attentionToneRank[left.item.tone] - attentionToneRank[right.item.tone] ||
      right.occurredAt - left.occurredAt ||
      left.item.key.localeCompare(right.item.key))
    .map(({ item }) => item)
    .slice(0, 5);

  const releasedReports = data.reports.filter((item) => ["approved", "published"].includes(item.status)).length;
  const terminalMediaExceptionCount =
    coordinatorDeadLettersWithoutIncident.length + mediaIncidents.length;
  const stages: MomoTeamStage[] = [
    {
      key: "restaurant",
      title: "Restaurant setup",
      status: ownerTruth.currentFieldCount === 0 && !authoritativeProfileComplete ? "Not started" : pendingConfirmations ? "Needs attention" : authoritativeProfileComplete ? "Complete" : ownerTruth.usableFieldCount ? "In progress" : "Waiting on Momo",
      detail: authoritativeProfileComplete
        ? "Durable real-owner profile completion recorded"
        : ownerTruth.currentFieldCount
          ? `${ownerTruth.usableFieldCount} of ${ownerTruth.canonicalFieldCount} displayed details; durable real-owner completion not recorded`
        : "No restaurant details recorded",
      destination: "team-intelligence",
    },
    {
      key: "media",
      title: "Media readiness",
      status: data.media.length === 0 ? "Waiting on Momo" : terminalMediaExceptionCount ? "Needs attention" : readyCanonicalCount > 0 && readyCanonicalCount >= canonicalMediaCount ? "Complete" : "In progress",
      detail: data.media.length ? terminalMediaExceptionCount ? `${terminalMediaExceptionCount} consolidated media exception${terminalMediaExceptionCount === 1 ? "" : "s"}; Client status stays truthful` : coordinatorRetries.length ? `${coordinatorRetries.length} automatic preparation ${coordinatorRetries.length === 1 ? "retry is" : "retries are"} in progress; Veroxa will retry without Team action` : `${readyCanonicalCount} canonical media package${readyCanonicalCount === 1 ? "" : "s"} Veroxa Ready; routine work stays automatic` : "No media uploaded",
      destination: "team-media",
    },
    {
      key: "content",
      title: "Content readiness",
      status: contentIncidents.length ? "Needs attention" : veroxaReady.length ? "Complete" : automationRuns.length ? "In progress" : "Not started",
      detail: contentIncidents.length ? `${contentIncidents.length} consolidated content exception${contentIncidents.length === 1 ? "" : "s"}` : veroxaReady.length ? `${veroxaReady.length} unscheduled package${veroxaReady.length === 1 ? "" : "s"} Veroxa Ready; posting is off` : automationRuns.length ? `${automationRuns.length} automatic preparation${automationRuns.length === 1 ? " is" : "s are"} in progress` : "No v2 package prepared",
      destination: "team-content",
    },
    {
      key: "presence",
      title: "Online presence",
      status: !connectedPlatformWorkflowAvailable ? "Deferred" : data.connections.length === 0 ? "Not started" : eligibleConnections === data.connections.length ? "Complete" : eligibleConnections ? "In progress" : "Waiting on Momo",
      detail: !connectedPlatformWorkflowAvailable ? "Connected platforms stay deferred until the durable profile marker and canonical automatic Ready proof both exist" : data.connections.length ? `${eligibleConnections} of ${data.connections.length} connections ready` : "No connections recorded",
      destination: "team-presence",
    },
    {
      key: "reporting",
      title: "Reporting",
      status: pendingReportApprovals ? "Needs attention" : data.reports.length === 0 ? "Not started" : "In progress",
      detail: data.reports.length ? `${releasedReports} of ${data.reports.length} reports released` : "No report prepared",
      destination: "team-reports",
    },
    {
      key: "readiness",
      title: "Final readiness",
      status: !connectedPlatformWorkflowAvailable ? "Deferred" : data.readinessGate?.can_activate ? "Complete" : data.readinessGate?.blocker_count ? "Blocked" : data.readinessGate ? "In progress" : "Not started",
      detail: !connectedPlatformWorkflowAvailable ? "Final connected-platform readiness remains deferred until upload-to-Ready proof" : data.readinessGate ? `${data.readinessGate.verified_count} of ${data.readinessGate.required_count} requirements verified` : "Final gate not evaluated",
      destination: "team-readiness",
    },
  ];

  const recentUpdates: MomoTeamRecentUpdate[] = data.activity.slice(0, 3).map((item) => ({
    id: item.id,
    title: recentUpdateTitle(item.event_type),
    occurredAt: item.occurred_at,
  }));

  return {
    attention,
    stages,
    recentUpdates,
    nextAction: attention[0] ?? stages.find((stage) =>
      !["Complete", "Deferred"].includes(stage.status)
    ) ?? null,
  };
}
