import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isMomoContentHash, isMomoContentUuid } from "./momo-content-ai-contract.ts";
import { momoReadyMediaAiAutomaticAttemptScope } from "./momo-media-ai-contract.ts";
import { finalizeMomoMediaUpload, finalizeMomoMediaUploadSession, MomoMediaFinalizeRequestError } from "./momo-media-finalize-client.ts";
import {
  parseMomoMediaFinalizeApiResult,
  type MomoMediaFinalizeApiResult,
  type MomoMediaFinalizeFailureReceipt,
} from "./momo-media-finalize-contract.ts";
import {
  parseMomoClientUploadReadyStatuses,
  type MomoClientUploadReadyStatus,
} from "./momo-upload-ready-monitor.ts";
import { updateHardenedVeroxaPassword } from "./veroxa-password-update.ts";
import { VEROXA_MEDIA_RESTAURANT_ASSOCIATIONS, VEROXA_PRIVATE_MEDIA_ASSESSMENT_MAX_SOURCE_BYTES, VEROXA_PRIVATE_MEDIA_ASSESSMENT_MIN_SOURCE_BYTES, VEROXA_PRIVATE_MEDIA_MIME_TYPES, hasStrongPrivateFoodEvidence, parseVeroxaPrivateMediaAssessment, type VeroxaMediaEvidenceClass, type VeroxaMediaRestaurantAssociation, type VeroxaPrivateMediaAssessment } from "./veroxa-private-media-assessment.ts";

export type MomoClientPublicConfig = {
  url: string;
  publishableKey: string;
};

export type MomoClientDecision = {
  id: string;
  subjectType: string;
  subjectId: string | null;
  kind: string;
  decision: string | null;
  proposedValue: unknown;
  notes: string | null;
  status: string;
  submittedAt: string;
  reviewedAt: string | null;
};

export type MomoOwnerTruthSubjectSnapshot = {
  truthFieldId: string;
  subjectSnapshotSha256: string;
};

export type MomoOwnerTruthConfirmationItem = MomoOwnerTruthSubjectSnapshot & {
  decision: "confirm" | "correct";
  proposedValue: unknown | null;
  notes: string | null;
};

export type MomoOwnerContactValue = {
  name: string;
  email: string | null;
  phone: string | null;
  isPrimary: boolean;
};

export type MomoOwnerContactConfirmationResult = {
  confirmationId: string;
  contactId: string;
  status: "approved";
  appliedSubjectSnapshotSha256: string;
  appliedAt: string;
};

const momoContactRpcMessage = (error: unknown): string =>
  error && typeof error === "object" && "message" in error &&
  typeof error.message === "string"
    ? error.message
    : "";

const momoContactRpcWasRejected = (error: unknown): boolean =>
  Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      typeof error.code === "string" &&
      /^[0-9A-Z]{5}$/u.test(error.code),
  );

export type MomoClientSnapshot = {
  mediaReadbackAvailable: boolean;
  mediaPipelineReadbackAvailable: boolean;
  mediaAssessmentReadbackAvailable: boolean;
  profile: {
    truthFields: Array<{
      id: string;
      fieldKey: string;
      section: string;
      value: unknown;
      status: string;
      source: string;
      ownerConfirmedAt: string | null;
      updatedAt: string | null;
    }>;
    contacts: Array<{
      id: string;
      kind: string;
      name: string;
      email: string | null;
      phone: string | null;
      isPrimary: boolean;
      status: string;
      subjectSnapshotSha256: string | null;
    }>;
    presence: Array<{
      id: string;
      provider: string;
      publicUrl: string | null;
      accessStatus: string;
      truthStatus: string;
      lastCheckedAt: string | null;
    }>;
  };
  decisions: MomoClientDecision[];
  actionConsents: Array<{
    id: string;
    actionKind: "business_profile_change" | "review_reply" | "google_post" | "social_post" | "website_change" | "access_connection";
    description: string;
    scope: {
      target: string;
      operation: string;
      before?: unknown;
      after?: unknown;
      contentPreview?: string;
      scheduledFor?: string;
      batchSize?: number;
    };
    status: string;
    requestedAt: string;
    expiresAt: string;
    decidedAt: string | null;
    decisionNotes: string | null;
    revokedAt: string | null;
    revocationNotes: string | null;
  }>;
  media: Array<{
    id: string;
    storagePath: string;
    displayFileName: string;
    mimeType: string;
    fileSize: number;
    status: string;
    createdAt: string;
    rightsId: string | null;
    rightsStatus: string | null;
    usageScope: string[];
    validFrom: string | null;
    expiresAt: string | null;
    reviewStatus: string | null;
    publicUseApproved: boolean;
    renditionStatus: "ready" | null;
    renditionStoragePath: string | null;
    renditionAltText: string | null;
    renditionWidth: number | null;
    renditionHeight: number | null;
    pipelineStatus: "uploaded" | "verified" | "processing" | "needs_attention" | "veroxa_ready" | null;
    pipelineVerificationStatus: "verified" | null;
    exactDuplicate: boolean;
    pipelineAttentionReasons: MomoClientAttentionReason[];
    uploadReadyPreparationStage: MomoClientUploadReadyStatus["preparation_stage"] | null;
    uploadReadyPreparationStatus: MomoClientUploadReadyStatus["preparation_status"] | null;
    uploadReadyRetryAt: string | null;
    uploadReadyExceptionRecordedAt: string | null;
    sourceContentSha256: string | null;
    platformReady: boolean;
    privateAssessmentStatus: "reserved" | "provider_running" | "completed" | "failed" | null;
    privateAssessment: VeroxaPrivateMediaAssessment | null;
    assessmentReusedFromId: string | null;
    restaurantAssociation: VeroxaMediaRestaurantAssociation | null;
    associationEvidenceClass: VeroxaMediaEvidenceClass | null;
    associationId: string | null;
    associationRecordedAt: string | null;
    uploadInstruction: VeroxaMediaRestaurantAssociation | null;
    uploadInstructionNote: string | null;
    uploadInstructionEvidenceClass: VeroxaMediaEvidenceClass | "unknown" | null;
    uploadInstructionCreatedAt: string | null;
    sourceMediaDiscarded: boolean;
    sourceMediaDiscardedAt: string | null;
  }>;
  contentDirections: Array<{
    contentItemId: string;
    title: string;
    concept: string;
    masterCaption: string | null;
    manualPillar: string | null;
    mediaDisplayFileName: string | null;
    confirmationStatus: string | null;
  }>;
  schedule: Array<{
    contentItemId: string;
    title: string;
    itemId: string;
    channel: string;
    caption: string;
    status: "scheduled" | "published";
    scheduledFor: string | null;
    timezone: string;
    publishedAt: string | null;
  }>;
  reports: Array<{
    id: string;
    reportType: string;
    periodStart: string;
    periodEnd: string;
    summary: unknown;
    status: string;
    approvedAt: string | null;
    publishedAt: string | null;
    updatedAt: string | null;
  }>;
};

export type MomoClientRequest = {
  id: string;
  requestType: "onboarding" | "truth_update" | "media" | "content" | "website" | "reporting" | "support";
  title: string;
  details: string;
  priority: "normal" | "urgent";
  status: "open" | "acknowledged" | "in_progress" | "completed" | "cancelled";
  createdBy: string;
  createdByRole: "team" | "client";
  requestCategory: MomoClientRequestReasonCategory | null;
  subjectType: string | null;
  subjectId: string | null;
  context: MomoClientRequestContext;
  lastMessageAt: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
};

export type MomoClientRequestReasonCategory = "factual_error" | "seo_improvement" | "missing_evidence" | "outdated_information" | "compliance" | "owner_clarification" | "operational_change";

export type MomoClientRequestContext = {
  affectedField?: string;
  affectedPlatform?: string;
  suggestedCorrection?: string;
};

export type MomoClientMessage = {
  id: string;
  senderRole: "team" | "client";
  body: string;
  createdAt: string;
};

let config: MomoClientPublicConfig | null = null;
let client: SupabaseClient | null = null;

const validConfig = (value: MomoClientPublicConfig | null | undefined): value is MomoClientPublicConfig => {
  if (!value?.publishableKey?.startsWith("sb_publishable_")) return false;
  try {
    const parsed = new URL(value.url);
    return parsed.protocol === "https:" && parsed.hostname.endsWith(".supabase.co") && !parsed.username && !parsed.password && !parsed.port && (parsed.pathname === "/" || parsed.pathname === "") && !parsed.search && !parsed.hash;
  } catch {
    return false;
  }
};

export function configureMomoClient(configValue: MomoClientPublicConfig | null | undefined): void {
  if (!validConfig(configValue)) return;
  const normalized = {
    url: new URL(configValue.url).origin,
    publishableKey: configValue.publishableKey.trim(),
  };
  if (config && (config.url !== normalized.url || config.publishableKey !== normalized.publishableKey)) client = null;
  config = normalized;
}

function requiredClient(): SupabaseClient {
  if (!client) {
    if (!config) throw new Error("configuration_unavailable");
    client = createBrowserClient(config.url, config.publishableKey);
  }
  return client;
}

const records = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item))) : []);

const textValue = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

const dateValue = (value: unknown): string | null => {
  const text = textValue(value);
  return text && Number.isFinite(Date.parse(text)) ? text : null;
};

const stringList = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

const actionScope = (value: unknown): MomoClientSnapshot["actionConsents"][number]["scope"] | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.target !== "string" || row.target.trim().length < 2 || typeof row.operation !== "string" || row.operation.trim().length < 2) return null;
  if (row.contentPreview !== undefined && typeof row.contentPreview !== "string") return null;
  if (row.scheduledFor !== undefined && !dateValue(row.scheduledFor)) return null;
  if (row.batchSize !== undefined && (typeof row.batchSize !== "number" || !Number.isInteger(row.batchSize) || row.batchSize < 1 || row.batchSize > 50)) return null;
  return {
    target: row.target.trim(),
    operation: row.operation.trim(),
    ...(row.before !== undefined ? { before: row.before } : {}),
    ...(row.after !== undefined ? { after: row.after } : {}),
    ...(typeof row.contentPreview === "string" ? { contentPreview: row.contentPreview } : {}),
    ...(typeof row.scheduledFor === "string" ? { scheduledFor: row.scheduledFor } : {}),
    ...(typeof row.batchSize === "number" ? { batchSize: row.batchSize } : {}),
  };
};

export function parseMomoClientSnapshot(value: unknown): MomoClientSnapshot {
  const root = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const profile = root.profile && typeof root.profile === "object" && !Array.isArray(root.profile) ? (root.profile as Record<string, unknown>) : {};

  return {
    mediaReadbackAvailable: false,
    mediaPipelineReadbackAvailable: false,
    mediaAssessmentReadbackAvailable: false,
    profile: {
      truthFields: records(profile.truthFields)
        .map((row) => ({
          id: String(row.id || ""),
          fieldKey: String(row.fieldKey || ""),
          section: String(row.section || ""),
          value: row.value,
          status: String(row.status || "unknown"),
          source: String(row.source || "unknown"),
          ownerConfirmedAt: textValue(row.ownerConfirmedAt),
          updatedAt: textValue(row.updatedAt),
        }))
        .filter((row) => row.id && row.fieldKey),
      contacts: records(profile.contacts)
        .map((row) => ({
          id: String(row.id || ""),
          kind: String(row.kind || "contact"),
          name: String(row.name || ""),
          email: textValue(row.email),
          phone: textValue(row.phone),
          isPrimary: row.isPrimary === true,
          status: String(row.status || "unknown"),
          subjectSnapshotSha256: isMomoContentHash(
            row.subjectSnapshotSha256,
          )
            ? row.subjectSnapshotSha256
            : null,
        }))
        .filter((row) => row.id && row.name),
      presence: records(profile.presence)
        .map((row) => ({
          id: String(row.id || ""),
          provider: String(row.provider || "online_profile"),
          publicUrl: textValue(row.publicUrl),
          accessStatus: String(row.accessStatus || "not_connected"),
          truthStatus: String(row.truthStatus || "unverified"),
          lastCheckedAt: textValue(row.lastCheckedAt),
        }))
        .filter((row) => row.id),
    },
    decisions: records(root.confirmations)
      .map((row) => ({
        id: String(row.id || ""),
        subjectType: String(row.subjectType || ""),
        subjectId: textValue(row.subjectId),
        kind: String(row.kind || ""),
        decision: textValue(row.decision),
        proposedValue: row.proposedValue,
        notes: textValue(row.notes),
        status: String(row.status || "unknown"),
        submittedAt: String(row.submittedAt || ""),
        reviewedAt: textValue(row.reviewedAt),
      }))
      .filter(
        (row) =>
          row.id &&
          row.subjectType !== "onboarding_step" &&
          row.kind !== "onboarding" &&
          row.subjectType !== "contact" &&
          row.kind !== "contact",
      ),
    actionConsents: records(root.actionConsents)
      .map((row) => ({
        id: String(row.id || ""),
        actionKind: String(row.actionKind || "") as MomoClientSnapshot["actionConsents"][number]["actionKind"],
        description: String(row.description || ""),
        scope: actionScope(row.scope),
        status: String(row.status || "unknown"),
        requestedAt: String(row.requestedAt || ""),
        expiresAt: String(row.expiresAt || ""),
        decidedAt: dateValue(row.decidedAt),
        decisionNotes: textValue(row.decisionNotes),
        revokedAt: dateValue(row.revokedAt),
        revocationNotes: textValue(row.revocationNotes),
      }))
      .filter((row): row is MomoClientSnapshot["actionConsents"][number] => Boolean(row.id && row.description && row.scope && ["business_profile_change", "review_reply", "google_post", "social_post", "website_change", "access_connection"].includes(row.actionKind) && ["pending", "approved", "rejected", "revoked", "expired"].includes(row.status) && dateValue(row.requestedAt) && dateValue(row.expiresAt))),
    media: records(root.media)
      .map((row) => ({
        id: String(row.id || ""),
        storagePath: String(row.storagePath || ""),
        displayFileName: String(row.displayFileName || "Private media"),
        mimeType: String(row.mimeType || "application/octet-stream"),
        fileSize: Number(row.fileSize || 0),
        status: String(row.status || "unknown"),
        createdAt: String(row.createdAt || ""),
        rightsId: textValue(row.rightsId),
        rightsStatus: textValue(row.rightsStatus),
        usageScope: stringList(row.usageScope),
        validFrom: textValue(row.validFrom),
        expiresAt: textValue(row.expiresAt),
        reviewStatus: textValue(row.reviewStatus),
        publicUseApproved: row.publicUseApproved === true,
        renditionStatus: null,
        renditionStoragePath: null,
        renditionAltText: null,
        renditionWidth: null,
        renditionHeight: null,
        pipelineStatus: null,
        pipelineVerificationStatus: null,
        exactDuplicate: false,
        pipelineAttentionReasons: [],
        uploadReadyPreparationStage: null,
        uploadReadyPreparationStatus: null,
        uploadReadyRetryAt: null,
        uploadReadyExceptionRecordedAt: null,
        sourceContentSha256: null,
        platformReady: false,
        privateAssessmentStatus: null,
        privateAssessment: null,
        assessmentReusedFromId: null,
        restaurantAssociation: null,
        associationEvidenceClass: null,
        associationId: null,
        associationRecordedAt: null,
        uploadInstruction: null,
        uploadInstructionNote: null,
        uploadInstructionEvidenceClass: null,
        uploadInstructionCreatedAt: null,
        sourceMediaDiscarded: false,
        sourceMediaDiscardedAt: null,
      }))
      .filter((row) => row.id && /^restaurants\/[0-9a-f-]{36}\/uploads\//.test(row.storagePath) && Number.isFinite(row.fileSize) && row.fileSize > 0 && row.fileSize <= 104857600 && Boolean(dateValue(row.createdAt)) && (!row.expiresAt || Boolean(dateValue(row.expiresAt)))),
    contentDirections: records(root.pendingContentConfirmations)
      .map((row) => ({
        contentItemId: String(row.contentItemId || ""),
        title: String(row.title || "Content direction"),
        concept: String(row.concept || ""),
        masterCaption: textValue(row.masterCaption),
        manualPillar: textValue(row.manualPillar),
        mediaDisplayFileName: textValue(row.mediaDisplayFileName),
        confirmationStatus: textValue(row.confirmationStatus),
      }))
      .filter((row) => row.contentItemId),
    schedule: records(root.contentCalendar)
      .map((row) => ({
        contentItemId: String(row.contentItemId || ""),
        title: String(row.title || "Scheduled content"),
        itemId: String(row.itemId || ""),
        channel: String(row.channel || row.platform || "social"),
        caption: String(row.caption || ""),
        status: row.calendarStatus as "scheduled" | "published",
        scheduledFor: dateValue(row.scheduledFor),
        timezone: String(row.timezone || ""),
        publishedAt: dateValue(row.publishedAt),
      }))
      .filter((row) => row.contentItemId && row.itemId && row.caption && ["scheduled", "published"].includes(row.status) && row.timezone === "America/Chicago" && (row.status === "scheduled" ? Boolean(row.scheduledFor) : Boolean(row.publishedAt))),
    reports: records(root.reports)
      .map((row) => ({
        id: String(row.id || ""),
        reportType: String(row.reportType || "report"),
        periodStart: String(row.periodStart || ""),
        periodEnd: String(row.periodEnd || ""),
        summary: row.summary,
        status: String(row.status || ""),
        approvedAt: dateValue(row.approvedAt),
        publishedAt: dateValue(row.publishedAt),
        updatedAt: dateValue(row.updatedAt),
      }))
      .filter((row) => row.id && row.status === "approved" && /^\d{4}-\d{2}-\d{2}$/.test(row.periodStart) && /^\d{4}-\d{2}-\d{2}$/.test(row.periodEnd) && Boolean(row.approvedAt)),
  };
}

const MOMO_CLIENT_PIPELINE_STATUSES = new Set(["uploaded", "verified", "processing", "needs_attention", "veroxa_ready"]);
const MOMO_CLIENT_ATTENTION_ORDER = ["permission_needs_update", "image_needs_replacement", "checking_temporarily_unavailable", "preparation_needs_veroxa_review", "preparation_exception_recorded"] as const;
export type MomoClientAttentionReason = (typeof MOMO_CLIENT_ATTENTION_ORDER)[number];
const MOMO_CLIENT_ATTENTION_REASONS = new Set<MomoClientAttentionReason>(MOMO_CLIENT_ATTENTION_ORDER);

function momoClientMediaRightsCurrent(item: MomoClientSnapshot["media"][number], now = Date.now()): boolean {
  const validFrom = item.validFrom ? Date.parse(item.validFrom) : null;
  const expiresAt = item.expiresAt ? Date.parse(item.expiresAt) : null;
  return item.rightsStatus === "confirmed" && (validFrom === null || (Number.isFinite(validFrom) && validFrom <= now)) && (expiresAt === null || (Number.isFinite(expiresAt) && expiresAt > now));
}

export function mergeMomoClientUploadPipelineV3(snapshot: MomoClientSnapshot, value: unknown): MomoClientSnapshot {
  const cleared: MomoClientSnapshot = {
    ...snapshot,
    mediaPipelineReadbackAvailable: false,
    mediaAssessmentReadbackAvailable: false,
    media: snapshot.media.map((item) => ({
      ...item,
      pipelineStatus: null,
      pipelineVerificationStatus: null,
      exactDuplicate: false,
      pipelineAttentionReasons: [],
      uploadReadyPreparationStage: null,
      uploadReadyPreparationStatus: null,
      uploadReadyRetryAt: null,
      uploadReadyExceptionRecordedAt: null,
      sourceContentSha256: null,
      platformReady: false,
      privateAssessmentStatus: null,
      privateAssessment: null,
      assessmentReusedFromId: null,
      restaurantAssociation: null,
      associationEvidenceClass: null,
      associationId: null,
      associationRecordedAt: null,
      sourceMediaDiscarded: false,
      sourceMediaDiscardedAt: null,
    })),
  };
  if (!Array.isArray(value)) return cleared;

  type PipelineReadback = Pick<MomoClientSnapshot["media"][number], "pipelineStatus" | "pipelineVerificationStatus" | "exactDuplicate" | "pipelineAttentionReasons">;
  const mediaById = new Map(snapshot.media.map((item) => [item.id, item]));
  const knownAssetIds = new Set(mediaById.keys());
  const byAsset = new Map<string, PipelineReadback>();
  const duplicates = new Set<string>();
  const seenKnownAssets = new Set<string>();
  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
    const row = candidate as Record<string, unknown>;
    const assetId = typeof row.asset_id === "string" ? row.asset_id.toLowerCase() : "";
    if (!knownAssetIds.has(assetId)) continue;
    if (seenKnownAssets.has(assetId)) {
      duplicates.add(assetId);
      byAsset.delete(assetId);
      continue;
    }
    seenKnownAssets.add(assetId);
    const pipelineStatus = typeof row.pipeline_status === "string" ? row.pipeline_status : "";
    const attentionReasons = Array.isArray(row.attention_reasons) ? row.attention_reasons.filter((item): item is MomoClientAttentionReason => typeof item === "string" && MOMO_CLIENT_ATTENTION_REASONS.has(item as MomoClientAttentionReason)) : [];
    const sortedReasons = attentionReasons.every((item, index) => index === 0 || MOMO_CLIENT_ATTENTION_ORDER.indexOf(attentionReasons[index - 1]) < MOMO_CLIENT_ATTENTION_ORDER.indexOf(item));
    const verificationStatus = row.verification_status === null ? null : row.verification_status === "verified" ? "verified" : "invalid";
    if (!MOMO_CLIENT_PIPELINE_STATUSES.has(pipelineStatus) || typeof row.is_exact_duplicate !== "boolean" || row.external_write_allowed !== false || verificationStatus === "invalid" || !Array.isArray(row.attention_reasons) || attentionReasons.length !== row.attention_reasons.length || attentionReasons.length > MOMO_CLIENT_ATTENTION_ORDER.length || new Set(attentionReasons).size !== attentionReasons.length || !sortedReasons || (["verified", "processing", "veroxa_ready"].includes(pipelineStatus) && verificationStatus !== "verified") || (pipelineStatus === "needs_attention") !== attentionReasons.length > 0) continue;
    const mediaItem = mediaById.get(assetId)!;
    const rightsCurrent = momoClientMediaRightsCurrent(mediaItem);
    const effectivePipelineStatus = rightsCurrent ? (pipelineStatus as PipelineReadback["pipelineStatus"]) : "needs_attention";
    const effectiveAttentionReasons: MomoClientAttentionReason[] = rightsCurrent ? attentionReasons : ["permission_needs_update"];
    byAsset.set(assetId, {
      pipelineStatus: effectivePipelineStatus,
      pipelineVerificationStatus: verificationStatus,
      exactDuplicate: row.is_exact_duplicate,
      pipelineAttentionReasons: effectiveAttentionReasons,
    });
  }
  for (const assetId of duplicates) byAsset.delete(assetId);
  return {
    ...cleared,
    mediaPipelineReadbackAvailable: true,
    media: cleared.media.map((item) => ({
      ...item,
      ...(byAsset.get(item.id) || {}),
    })),
  };
}

const VEROXA_PRIVATE_ASSESSMENT_STATUSES = new Set(["reserved", "provider_running", "completed", "failed"]);

export function mergeMomoClientUploadPipelineV4(snapshot: MomoClientSnapshot, value: unknown): MomoClientSnapshot {
  if (!Array.isArray(value)) return mergeMomoClientUploadPipelineV3(snapshot, null);
  type AssessmentReadback = Pick<MomoClientSnapshot["media"][number], "sourceContentSha256" | "platformReady" | "privateAssessmentStatus" | "privateAssessment" | "assessmentReusedFromId" | "restaurantAssociation" | "associationEvidenceClass" | "associationId" | "associationRecordedAt" | "sourceMediaDiscarded" | "sourceMediaDiscardedAt">;
  const known = new Set(snapshot.media.map((item) => item.id));
  const byAsset = new Map<string, AssessmentReadback>();
  const baseRowByAsset = new Map<string, unknown>();
  const duplicates = new Set<string>();
  const seenKnownAssets = new Set<string>();
  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      continue;
    }
    const row = candidate as Record<string, unknown>;
    const assetId = typeof row.asset_id === "string" ? row.asset_id.toLowerCase() : "";
    if (!known.has(assetId)) continue;
    if (seenKnownAssets.has(assetId)) {
      duplicates.add(assetId);
      byAsset.delete(assetId);
      baseRowByAsset.delete(assetId);
      continue;
    }
    seenKnownAssets.add(assetId);
    const sourceContentSha256 = typeof row.source_content_sha256 === "string" && /^[0-9a-f]{64}$/u.test(row.source_content_sha256) ? row.source_content_sha256 : null;
    const status = row.private_assessment_status === null ? null : typeof row.private_assessment_status === "string" && VEROXA_PRIVATE_ASSESSMENT_STATUSES.has(row.private_assessment_status) ? (row.private_assessment_status as AssessmentReadback["privateAssessmentStatus"]) : "invalid";
    const assessment = row.private_assessment === null ? null : parseVeroxaPrivateMediaAssessment(row.private_assessment);
    const reusedFrom = row.assessment_reused_from_id === null ? null : isMomoContentUuid(row.assessment_reused_from_id) ? row.assessment_reused_from_id.toLowerCase() : "invalid";
    const association = row.restaurant_association === null ? null : typeof row.restaurant_association === "string" && VEROXA_MEDIA_RESTAURANT_ASSOCIATIONS.includes(row.restaurant_association as VeroxaMediaRestaurantAssociation) ? (row.restaurant_association as VeroxaMediaRestaurantAssociation) : "invalid";
    const associationEvidenceClass = row.association_evidence_class === null ? null : row.association_evidence_class === "real_owner" || row.association_evidence_class === "development_proxy" ? row.association_evidence_class : "invalid";
    const associationId = row.association_id === null ? null : isMomoContentUuid(row.association_id) ? row.association_id.toLowerCase() : "invalid";
    const associationRecordedAt = row.association_recorded_at === null ? null : dateValue(row.association_recorded_at);
    const associationFieldsNull = association === null && associationEvidenceClass === null && associationId === null && associationRecordedAt === null;
    const associationFieldsPresent = association !== null && association !== "invalid" && associationEvidenceClass !== null && associationEvidenceClass !== "invalid" && associationId !== null && associationId !== "invalid" && associationRecordedAt !== null;
    const hasSourceMediaDiscarded = Object.prototype.hasOwnProperty.call(row, "source_media_discarded");
    const hasSourceMediaDiscardedAt = Object.prototype.hasOwnProperty.call(row, "source_media_discarded_at");
    const sourceMediaDiscarded = hasSourceMediaDiscarded && typeof row.source_media_discarded === "boolean" ? row.source_media_discarded : null;
    const sourceMediaDiscardedAt = !hasSourceMediaDiscardedAt ? "invalid" : row.source_media_discarded_at === null ? null : (dateValue(row.source_media_discarded_at) ?? "invalid");
    const sourceDiscardFieldsCoherent = sourceMediaDiscarded === true ? sourceMediaDiscardedAt !== null && sourceMediaDiscardedAt !== "invalid" && row.pipeline_status === "verified" : sourceMediaDiscarded === false && sourceMediaDiscardedAt === null;
    const mediaItem = snapshot.media.find((item) => item.id === assetId);
    const readyEvidenceComplete = status === "completed" &&
      hasStrongPrivateFoodEvidence(assessment || null) &&
      Boolean(mediaItem && VEROXA_PRIVATE_MEDIA_MIME_TYPES.some(
        (mimeType) => mimeType === mediaItem.mimeType,
      )) &&
      row.platform_ready === true &&
      association === "represents_current_restaurant_offering" &&
      associationEvidenceClass === "real_owner" && associationFieldsPresent;
    if (!sourceContentSha256 || typeof row.platform_ready !== "boolean" || status === "invalid" || reusedFrom === "invalid" || association === "invalid" || associationEvidenceClass === "invalid" || associationId === "invalid" || (status === "completed") !== Boolean(assessment) || (reusedFrom !== null && status !== "completed") || (!associationFieldsNull && !associationFieldsPresent) || sourceMediaDiscarded === null || !sourceDiscardFieldsCoherent || (row.pipeline_status === "veroxa_ready" && !readyEvidenceComplete) || row.external_write_allowed !== false) continue;
    byAsset.set(assetId, {
      sourceContentSha256,
      platformReady: row.platform_ready,
      privateAssessmentStatus: status,
      privateAssessment: assessment,
      assessmentReusedFromId: reusedFrom,
      restaurantAssociation: association,
      associationEvidenceClass,
      associationId,
      associationRecordedAt,
      sourceMediaDiscarded,
      sourceMediaDiscardedAt: sourceMediaDiscardedAt === "invalid" ? null : sourceMediaDiscardedAt,
    });
    baseRowByAsset.set(assetId, candidate);
  }
  for (const assetId of duplicates) {
    byAsset.delete(assetId);
    baseRowByAsset.delete(assetId);
  }
  const withPipeline = mergeMomoClientUploadPipelineV3(snapshot, [...baseRowByAsset.values()]);
  if (
    byAsset.size !== known.size ||
    withPipeline.media.some((item) => item.pipelineStatus === null)
  ) return mergeMomoClientUploadPipelineV3(snapshot, null);
  return {
    ...withPipeline,
    mediaAssessmentReadbackAvailable: true,
    media: withPipeline.media.map((item) => {
      const assessment = byAsset.get(item.id);
      if (!assessment || item.pipelineStatus === null) return item;
      return assessment.sourceMediaDiscarded
        ? {
            ...item,
            ...assessment,
            pipelineStatus: "verified" as const,
            pipelineVerificationStatus: "verified" as const,
            pipelineAttentionReasons: [],
          }
        : { ...item, ...assessment };
    }),
  };
}

export function mergeMomoClientUploadReadyStatusV1(
  snapshot: MomoClientSnapshot,
  value: unknown,
): MomoClientSnapshot {
  const clearCoordinatorAndPipeline = (): MomoClientSnapshot => ({
    ...snapshot,
    mediaPipelineReadbackAvailable: false,
    media: snapshot.media.map((item) => ({
      ...item,
      pipelineStatus: null,
      pipelineVerificationStatus: null,
      exactDuplicate: false,
      pipelineAttentionReasons: [],
      uploadReadyPreparationStage: null,
      uploadReadyPreparationStatus: null,
      uploadReadyRetryAt: null,
      uploadReadyExceptionRecordedAt: null,
    })),
  });
  const statuses = parseMomoClientUploadReadyStatuses(value);
  const knownAssetIds = new Set(snapshot.media.map((item) => item.id));
  if (!statuses || statuses.some((item) => !knownAssetIds.has(item.asset_id))) {
    return clearCoordinatorAndPipeline();
  }

  const byAsset = new Map(statuses.map((item) => [item.asset_id, item]));
  const hasCanonicalV4Readback = (
    item: MomoClientSnapshot["media"][number],
  ): boolean =>
    snapshot.mediaPipelineReadbackAvailable &&
    snapshot.mediaAssessmentReadbackAvailable &&
    item.pipelineStatus !== null &&
    Boolean(item.sourceContentSha256);
  const hasCanonicalReadyEvidence = (
    item: MomoClientSnapshot["media"][number],
  ): boolean =>
    hasCanonicalV4Readback(item) &&
    item.pipelineVerificationStatus === "verified" &&
    item.pipelineStatus === "veroxa_ready" &&
    item.pipelineAttentionReasons.length === 0 &&
    item.privateAssessmentStatus === "completed" &&
    hasStrongPrivateFoodEvidence(item.privateAssessment) &&
    VEROXA_PRIVATE_MEDIA_MIME_TYPES.some(
      (mimeType) => mimeType === item.mimeType,
    ) &&
    item.platformReady &&
    momoClientMediaRightsCurrent(item) &&
    !item.sourceMediaDiscarded &&
    item.restaurantAssociation ===
      "represents_current_restaurant_offering" &&
    item.associationEvidenceClass === "real_owner" &&
    Boolean(item.associationId) &&
    Boolean(item.associationRecordedAt);
  const bridgeReadyWithoutCanonicalEvidence = snapshot.media.some((item) =>
    byAsset.get(item.id)?.preparation_status === "ready" &&
    !item.sourceMediaDiscarded &&
    !hasCanonicalReadyEvidence(item)
  );
  const coordinatorWithoutCanonicalV4 = snapshot.media.some((item) =>
    byAsset.has(item.id) && !hasCanonicalV4Readback(item)
  );
  return {
    ...snapshot,
    mediaPipelineReadbackAvailable:
      snapshot.mediaPipelineReadbackAvailable &&
      !coordinatorWithoutCanonicalV4 &&
      !bridgeReadyWithoutCanonicalEvidence,
    media: snapshot.media.map((item) => {
      const coordinator = byAsset.get(item.id);
      const base = {
        ...item,
        uploadReadyPreparationStage: coordinator?.preparation_stage ?? null,
        uploadReadyPreparationStatus: coordinator?.preparation_status ?? null,
        uploadReadyRetryAt: coordinator?.retry_at ?? null,
        uploadReadyExceptionRecordedAt:
          coordinator?.exception_recorded_at ?? null,
      };
      if (!coordinator) return base;
      if (!hasCanonicalV4Readback(item)) {
        return {
          ...base,
          uploadReadyPreparationStage: null,
          uploadReadyPreparationStatus: null,
          uploadReadyRetryAt: null,
          uploadReadyExceptionRecordedAt: null,
        };
      }
      if (item.sourceMediaDiscarded) {
        return {
          ...base,
          uploadReadyPreparationStage: null,
          uploadReadyPreparationStatus: null,
          uploadReadyRetryAt: null,
          uploadReadyExceptionRecordedAt: null,
        };
      }
      if (!momoClientMediaRightsCurrent(item)) {
        return {
          ...base,
          pipelineStatus: "needs_attention" as const,
          pipelineVerificationStatus: item.pipelineVerificationStatus,
          pipelineAttentionReasons: ["permission_needs_update"] as MomoClientAttentionReason[],
          uploadReadyPreparationStage: null,
          uploadReadyPreparationStatus: null,
          uploadReadyRetryAt: null,
          uploadReadyExceptionRecordedAt: null,
        };
      }
      if (
        coordinator.preparation_status === "ready" &&
        !hasCanonicalReadyEvidence(item)
      ) {
        const clearInvalidReady = item.pipelineStatus === "veroxa_ready";
        return {
          ...base,
          pipelineStatus: clearInvalidReady ? null : item.pipelineStatus,
          pipelineVerificationStatus: clearInvalidReady
            ? null
            : item.pipelineVerificationStatus,
          exactDuplicate: clearInvalidReady ? false : item.exactDuplicate,
          pipelineAttentionReasons: clearInvalidReady
            ? []
            : item.pipelineAttentionReasons,
          uploadReadyPreparationStage: null,
          uploadReadyPreparationStatus: null,
          uploadReadyRetryAt: null,
          uploadReadyExceptionRecordedAt: null,
        };
      }
      if (coordinator.preparation_status === "needs_veroxa_attention") {
        return {
          ...base,
          pipelineStatus: "needs_attention" as const,
          pipelineVerificationStatus: "verified" as const,
          pipelineAttentionReasons: ["preparation_exception_recorded"] as MomoClientAttentionReason[],
        };
      }
      if (coordinator.preparation_status === "ready") {
        return {
          ...base,
          pipelineStatus: "veroxa_ready" as const,
          pipelineVerificationStatus: "verified" as const,
          pipelineAttentionReasons: [] as MomoClientAttentionReason[],
        };
      }
      return {
        ...base,
        pipelineStatus: "processing" as const,
        pipelineVerificationStatus: "verified" as const,
        pipelineAttentionReasons: [] as MomoClientAttentionReason[],
      };
    }),
  };
}

export function mergeMomoClientMediaReadback(snapshot: MomoClientSnapshot, value: unknown, restaurantId: string): MomoClientSnapshot {
  const cleared: MomoClientSnapshot = {
    ...snapshot,
    mediaReadbackAvailable: false,
    media: snapshot.media.map((item) => ({
      ...item,
      renditionStatus: null,
      renditionStoragePath: null,
      renditionAltText: null,
      renditionWidth: null,
      renditionHeight: null,
    })),
  };
  if (!Array.isArray(value)) return cleared;

  type Readback = Pick<MomoClientSnapshot["media"][number], "renditionStatus" | "renditionStoragePath" | "renditionAltText" | "renditionWidth" | "renditionHeight">;
  const knownAssetIds = new Set(snapshot.media.map((item) => item.id));
  const byAsset = new Map<string, Readback>();
  const duplicates = new Set<string>();
  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
    const row = candidate as Record<string, unknown>;
    const assetId = typeof row.assetId === "string" ? row.assetId : "";
    if (!knownAssetIds.has(assetId)) continue;
    if (byAsset.has(assetId)) {
      duplicates.add(assetId);
      byAsset.delete(assetId);
      continue;
    }
    if (row.renditionStatus !== "ready") continue;
    const storagePath = typeof row.renditionStoragePath === "string" ? row.renditionStoragePath : "";
    const pathParts = storagePath.split("/");
    const canonicalPath = pathParts.length === 5 && pathParts[0] === "restaurants" && pathParts[1] === restaurantId && pathParts[2] === "renditions" && pathParts[3] === assetId && /^[a-f0-9]{64}[.](jpg|png|webp)$/.test(pathParts[4]);
    const altText = typeof row.renditionAltText === "string" ? row.renditionAltText.trim() : "";
    const width = Number(row.renditionWidth);
    const height = Number(row.renditionHeight);
    if (!canonicalPath || altText.length < 1 || altText.length > 280 || !Number.isInteger(width) || width < 1 || width > 8000 || !Number.isInteger(height) || height < 1 || height > 8000) continue;
    byAsset.set(assetId, {
      renditionStatus: "ready",
      renditionStoragePath: storagePath,
      renditionAltText: altText,
      renditionWidth: width,
      renditionHeight: height,
    });
  }
  for (const assetId of duplicates) byAsset.delete(assetId);

  return {
    ...cleared,
    mediaReadbackAvailable: true,
    media: cleared.media.map((item) => ({
      ...item,
      ...(byAsset.get(item.id) || {}),
    })),
  };
}

export async function loadMomoClientSnapshot(restaurantId: string): Promise<MomoClientSnapshot> {
  const client = requiredClient();
  const { data, error } = await client.rpc("veroxa_momo_client_snapshot_v1", {
    target_restaurant_id: restaurantId,
  });
  if (error || !data) throw new Error("workspace_unavailable");
  const snapshot = parseMomoClientSnapshot(Array.isArray(data) ? data[0] : data);
  const readback = await client.rpc("veroxa_momo_client_media_status_v1", {
    target_restaurant_id: restaurantId,
  });
  const withRenditions = readback.error ? snapshot : mergeMomoClientMediaReadback(snapshot, readback.data, restaurantId);
  const pipelineV4 = await client.rpc("veroxa_momo_client_upload_status_v4", {
    p_restaurant_id: restaurantId,
  });
  const withPipeline = !pipelineV4.error ? mergeMomoClientUploadPipelineV4(withRenditions, pipelineV4.data) : withRenditions;
  const uploadReadyStatus = await client.rpc(
    "veroxa_momo_client_upload_ready_status_v1",
    { p_restaurant_id: restaurantId },
  );
  const withCoordinatorStatus = mergeMomoClientUploadReadyStatusV1(
    withPipeline,
    uploadReadyStatus.error ? null : uploadReadyStatus.data,
  );
  const instructions = await client.rpc("veroxa_momo_media_upload_instructions_v1", { p_restaurant_id: restaurantId });
  if (!instructions.error) {
    return mergeMomoClientMediaUploadInstructions(withCoordinatorStatus, instructions.data);
  }
  // v3 cannot represent the terminal source-media tombstone. Falling back
  // could therefore show discarded bytes as Ready during a transient v4
  // failure. Keep all pipeline/Ready state unavailable until v4 is readable.
  return withCoordinatorStatus;
}

export function mergeMomoClientMediaUploadInstructions(snapshot: MomoClientSnapshot, value: unknown): MomoClientSnapshot {
  if (!Array.isArray(value)) return snapshot;
  type UploadInstruction = Pick<MomoClientSnapshot["media"][number], "uploadInstruction" | "uploadInstructionNote" | "uploadInstructionEvidenceClass" | "uploadInstructionCreatedAt">;
  const knownAssetIds = new Set(snapshot.media.map((item) => item.id));
  const byAsset = new Map<string, UploadInstruction>();
  const duplicates = new Set<string>();
  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      continue;
    }
    const row = candidate as Record<string, unknown>;
    const assetId = typeof row.asset_id === "string" ? row.asset_id.toLowerCase() : "";
    const instruction = typeof row.requested_association === "string" && VEROXA_MEDIA_RESTAURANT_ASSOCIATIONS.includes(row.requested_association as VeroxaMediaRestaurantAssociation) ? (row.requested_association as VeroxaMediaRestaurantAssociation) : null;
    const evidenceClass = row.evidence_class === "real_owner" || row.evidence_class === "development_proxy" || row.evidence_class === "unknown" ? (row.evidence_class as VeroxaMediaEvidenceClass | "unknown") : null;
    const note = row.association_note === null ? null : typeof row.association_note === "string" && row.association_note.length > 0 && row.association_note.length <= 2000 ? row.association_note : "invalid";
    const createdAt = dateValue(row.created_at);
    if (!knownAssetIds.has(assetId) || !instruction || !evidenceClass || note === "invalid" || !createdAt || row.external_write_allowed !== false || !isMomoContentUuid(row.instruction_id) || !isMomoContentUuid(row.rights_id)) continue;
    if (byAsset.has(assetId)) {
      duplicates.add(assetId);
      byAsset.delete(assetId);
      continue;
    }
    byAsset.set(assetId, {
      uploadInstruction: instruction,
      uploadInstructionNote: note,
      uploadInstructionEvidenceClass: evidenceClass,
      uploadInstructionCreatedAt: createdAt,
    });
  }
  for (const assetId of duplicates) byAsset.delete(assetId);
  return {
    ...snapshot,
    media: snapshot.media.map((item) => ({
      ...item,
      ...(byAsset.get(item.id) || {}),
    })),
  };
}

const requestTypes = new Set<MomoClientRequest["requestType"]>(["onboarding", "truth_update", "media", "content", "website", "reporting", "support"]);
const requestStatuses = new Set<MomoClientRequest["status"]>(["open", "acknowledged", "in_progress", "completed", "cancelled"]);
const requestReasonCategories = new Set<MomoClientRequestReasonCategory>(["factual_error", "seo_improvement", "missing_evidence", "outdated_information", "compliance", "owner_clarification", "operational_change"]);

const strictRequestRows = (value: unknown, errorCode: string): Record<string, unknown>[] => {
  if (!Array.isArray(value) || value.some((item) => !item || typeof item !== "object" || Array.isArray(item))) {
    throw new Error(errorCode);
  }
  return value as Record<string, unknown>[];
};

const singleRequestMutationRow = (value: unknown, errorCode: string): Record<string, unknown> => {
  const row = Array.isArray(value) ? (value.length === 1 ? value[0] : null) : value;
  if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error(errorCode);
  return row as Record<string, unknown>;
};

const requestContextFromRow = (value: unknown): MomoClientRequestContext | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if ((row.affectedField !== undefined && typeof row.affectedField !== "string") || (row.affectedPlatform !== undefined && typeof row.affectedPlatform !== "string") || (row.suggestedCorrection !== undefined && typeof row.suggestedCorrection !== "string")) return null;
  return {
    ...(typeof row.affectedField === "string" && row.affectedField.trim() ? { affectedField: row.affectedField.trim() } : {}),
    ...(typeof row.affectedPlatform === "string" && row.affectedPlatform.trim() ? { affectedPlatform: row.affectedPlatform.trim() } : {}),
    ...(typeof row.suggestedCorrection === "string" && row.suggestedCorrection.trim() ? { suggestedCorrection: row.suggestedCorrection.trim() } : {}),
  };
};

export const parseMomoClientRequestRow = (row: Record<string, unknown>): MomoClientRequest | null => {
  const requestType = row.requestType;
  const priority = row.priority;
  const status = row.status;
  const requestCategory = row.requestCategory;
  const context = requestContextFromRow(row.context);
  if (typeof row.id !== "string" || typeof requestType !== "string" || !requestTypes.has(requestType as MomoClientRequest["requestType"]) || typeof row.title !== "string" || typeof row.details !== "string" || (priority !== "normal" && priority !== "urgent") || typeof status !== "string" || !requestStatuses.has(status as MomoClientRequest["status"]) || typeof row.createdBy !== "string" || (row.createdByRole !== "team" && row.createdByRole !== "client") || (requestCategory !== null && (typeof requestCategory !== "string" || !requestReasonCategories.has(requestCategory as MomoClientRequestReasonCategory))) || (row.subjectType !== null && typeof row.subjectType !== "string") || (row.subjectId !== null && typeof row.subjectId !== "string") || context === null || (row.lastMessageAt !== null && typeof row.lastMessageAt !== "string") || typeof row.createdAt !== "string" || typeof row.updatedAt !== "string" || (row.completedAt !== null && typeof row.completedAt !== "string")) return null;
  return {
    id: row.id,
    requestType: requestType as MomoClientRequest["requestType"],
    title: row.title,
    details: row.details,
    priority,
    status: status as MomoClientRequest["status"],
    createdBy: row.createdBy,
    createdByRole: row.createdByRole,
    requestCategory: requestCategory as MomoClientRequestReasonCategory | null,
    subjectType: row.subjectType as string | null,
    subjectId: row.subjectId as string | null,
    context,
    lastMessageAt: row.lastMessageAt as string | null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    completedAt: row.completedAt as string | null,
  };
};

export const parseMomoClientMessageRow = (row: Record<string, unknown>): MomoClientMessage | null => {
  if (typeof row.id !== "string" || (row.senderRole !== "team" && row.senderRole !== "client") || typeof row.body !== "string" || typeof row.createdAt !== "string") return null;
  return {
    id: row.id,
    senderRole: row.senderRole,
    body: row.body,
    createdAt: row.createdAt,
  };
};

export async function loadMomoClientRequests(restaurantId: string): Promise<MomoClientRequest[]> {
  const { data, error } = await requiredClient().rpc("veroxa_list_client_requests_v1", {
    p_restaurant_id: restaurantId,
    p_before: null,
    p_limit: 25,
  });
  if (error) throw new Error("requests_unavailable");
  const result = strictRequestRows(data, "requests_unavailable").map(parseMomoClientRequestRow);
  if (result.some((item) => !item)) throw new Error("requests_unavailable");
  return result as MomoClientRequest[];
}

export async function loadMomoClientMessages(requestId: string): Promise<MomoClientMessage[]> {
  const { data, error } = await requiredClient().rpc("veroxa_request_thread_v1", {
    p_request_id: requestId,
    p_before: null,
    p_limit: 50,
  });
  if (error) throw new Error("conversation_unavailable");
  const result = strictRequestRows(data, "conversation_unavailable").map(parseMomoClientMessageRow);
  if (result.some((item) => !item)) throw new Error("conversation_unavailable");
  return result as MomoClientMessage[];
}

export async function createMomoClientRequest(input: { restaurantId: string; requestType: MomoClientRequest["requestType"]; title: string; details: string; priority: MomoClientRequest["priority"]; idempotencyKey: string }): Promise<string> {
  const { data, error } = await requiredClient().rpc("veroxa_create_client_request_v1", {
    p_restaurant_id: input.restaurantId,
    p_request_type: input.requestType,
    p_title: input.title.trim(),
    p_details: input.details.trim(),
    p_priority: input.priority,
    p_idempotency_key: `request:${input.idempotencyKey}`,
  });
  if (error) throw new Error("request_save_failed");
  const row = singleRequestMutationRow(data, "request_save_failed");
  if (typeof row.request_id !== "string" || typeof row.status !== "string" || !requestStatuses.has(row.status as MomoClientRequest["status"]) || typeof row.created_at !== "string") throw new Error("request_save_failed");
  return row.request_id;
}

export async function appendMomoClientMessage(requestId: string, body: string, idempotencyKey: string): Promise<string> {
  const { data, error } = await requiredClient().rpc("veroxa_append_request_message_v1", {
    p_request_id: requestId,
    p_body: body.trim(),
    p_idempotency_key: `message:${idempotencyKey}`,
  });
  if (error) throw new Error("message_save_failed");
  const row = singleRequestMutationRow(data, "message_save_failed");
  if (typeof row.message_id !== "string" || typeof row.created_at !== "string") throw new Error("message_save_failed");
  return row.message_id;
}

export async function registerMomoClientPrimaryContact(input: {
  restaurantId: string;
  name: string;
  email: string | null;
  phone: string | null;
  clientIdempotencyKey: string;
}): Promise<string> {
  const name = input.name.trim();
  const email = input.email?.trim().toLowerCase() || null;
  const phone = input.phone?.trim() || null;
  if (
    !isMomoContentUuid(input.restaurantId) ||
    !isMomoContentUuid(input.clientIdempotencyKey) ||
    !name ||
    (!email && !phone)
  ) {
    throw new Error("owner_contact_confirmation_invalid");
  }
  const client = requiredClient();
  const parameters = {
    p_restaurant_id: input.restaurantId.toLowerCase(),
    p_name: name,
    p_email: email,
    p_phone: phone,
    p_client_idempotency_key: input.clientIdempotencyKey.toLowerCase(),
  };
  let response = await client.rpc(
    "veroxa_register_primary_contact_v2",
    parameters,
  );
  if (response.error && !momoContactRpcWasRejected(response.error)) {
    response = await client.rpc(
      "veroxa_register_primary_contact_v2",
      parameters,
    );
  }
  if (response.error) {
    throw new Error(
      momoContactRpcWasRejected(response.error)
        ? "owner_contact_confirmation_failed"
        : "owner_contact_confirmation_uncertain",
    );
  }
  if (!isMomoContentUuid(response.data)) {
    throw new Error("owner_contact_confirmation_uncertain");
  }
  return response.data.toLowerCase();
}

export async function applyMomoClientContactConfirmation(input: {
  restaurantId: string;
  contactId: string;
  expectedSubjectSnapshotSha256: string;
  decision: "confirm" | "correct";
  proposedValue: MomoOwnerContactValue | null;
  notes?: string;
  clientIdempotencyKey: string;
}): Promise<MomoOwnerContactConfirmationResult> {
  const proposedValue = input.proposedValue
    ? {
        name: input.proposedValue.name.trim(),
        email: input.proposedValue.email?.trim().toLowerCase() || null,
        phone: input.proposedValue.phone?.trim() || null,
        isPrimary: input.proposedValue.isPrimary,
      }
    : null;
  if (
    !isMomoContentUuid(input.restaurantId) ||
    !isMomoContentUuid(input.contactId) ||
    !isMomoContentHash(input.expectedSubjectSnapshotSha256) ||
    !isMomoContentUuid(input.clientIdempotencyKey) ||
    (input.decision === "confirm" && proposedValue !== null) ||
    (input.decision === "correct" &&
      (!proposedValue ||
        !proposedValue.name ||
        (!proposedValue.email && !proposedValue.phone))) ||
    (input.notes?.trim().length ?? 0) > 2000
  ) {
    throw new Error("owner_contact_confirmation_invalid");
  }
  const client = requiredClient();
  const parameters = {
    p_restaurant_id: input.restaurantId.toLowerCase(),
    p_contact_id: input.contactId.toLowerCase(),
    p_expected_subject_snapshot_sha256:
      input.expectedSubjectSnapshotSha256,
    p_decision: input.decision,
    p_proposed_value: proposedValue,
    p_notes: input.notes?.trim() || null,
    p_client_idempotency_key: input.clientIdempotencyKey.toLowerCase(),
  };
  let response = await client.rpc(
    "veroxa_owner_apply_contact_confirmation_v1",
    parameters,
  );
  if (
    response.error &&
    momoContactRpcMessage(response.error).includes(
      "contact_subject_changed_refresh_required",
    )
  ) {
    throw new Error("owner_contact_confirmation_stale");
  }
  if (response.error && !momoContactRpcWasRejected(response.error)) {
    response = await client.rpc(
      "veroxa_owner_apply_contact_confirmation_v1",
      parameters,
    );
  }
  if (
    response.error &&
    momoContactRpcMessage(response.error).includes(
      "contact_subject_changed_refresh_required",
    )
  ) {
    throw new Error("owner_contact_confirmation_stale");
  }
  if (response.error) {
    throw new Error(
      momoContactRpcWasRejected(response.error)
        ? "owner_contact_confirmation_failed"
        : "owner_contact_confirmation_uncertain",
    );
  }
  const data = response.data;
  const raw = Array.isArray(data) ? (data.length === 1 ? data[0] : null) : data;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("owner_contact_confirmation_uncertain");
  }
  const row = raw as Record<string, unknown>;
  if (
    Object.keys(row).sort().join(",") !==
      "applied_at,applied_subject_snapshot_sha256,confirmation_id,contact_id,status" ||
    !isMomoContentUuid(row.confirmation_id) ||
    !isMomoContentUuid(row.contact_id) ||
    row.contact_id.toLowerCase() !== input.contactId.toLowerCase() ||
    row.status !== "approved" ||
    !isMomoContentHash(row.applied_subject_snapshot_sha256) ||
    typeof row.applied_at !== "string" ||
    Number.isNaN(Date.parse(row.applied_at))
  ) {
    throw new Error("owner_contact_confirmation_uncertain");
  }
  return {
    confirmationId: row.confirmation_id.toLowerCase(),
    contactId: row.contact_id.toLowerCase(),
    status: "approved",
    appliedSubjectSnapshotSha256: row.applied_subject_snapshot_sha256,
    appliedAt: row.applied_at,
  };
}

export async function submitMomoClientDecision(input: { restaurantId: string; subjectType: "truth_field" | "presence_profile" | "media_rights" | "content_item"; subjectId: string; kind: "business_truth" | "presence" | "usage_rights" | "content_direction"; decision: "confirm" | "correct" | "reject" | "needs_help"; proposedValue?: unknown; notes?: string }): Promise<void> {
  const { data, error } = await requiredClient().rpc("veroxa_submit_momo_confirmation_v1", {
    p_restaurant_id: input.restaurantId,
    p_subject_type: input.subjectType,
    p_subject_id: input.subjectId,
    p_confirmation_kind: input.kind,
    p_decision: input.decision,
    p_proposed_value: input.proposedValue ?? null,
    p_notes: input.notes?.trim() || null,
  });
  if (error || !data) throw new Error("decision_save_failed");
}

export async function loadMomoOwnerTruthSubjectSnapshots(restaurantId: string): Promise<MomoOwnerTruthSubjectSnapshot[]> {
  if (!isMomoContentUuid(restaurantId)) {
    throw new Error("owner_truth_snapshots_unavailable");
  }
  const { data, error } = await requiredClient().rpc("veroxa_owner_truth_subject_snapshots_v1", { p_restaurant_id: restaurantId.toLowerCase() });
  if (error || !Array.isArray(data)) {
    throw new Error("owner_truth_snapshots_unavailable");
  }
  const result = data.map((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("owner_truth_snapshots_unavailable");
    }
    const row = value as Record<string, unknown>;
    if (Object.keys(row).sort().join(",") !== "subject_snapshot_sha256,truth_field_id" || !isMomoContentUuid(row.truth_field_id) || !isMomoContentHash(row.subject_snapshot_sha256)) throw new Error("owner_truth_snapshots_unavailable");
    return {
      truthFieldId: row.truth_field_id.toLowerCase(),
      subjectSnapshotSha256: row.subject_snapshot_sha256,
    };
  });
  if (result.length < 1 || new Set(result.map((item) => item.truthFieldId)).size !== result.length) throw new Error("owner_truth_snapshots_unavailable");
  return result;
}

export async function confirmAllMomoOwnerTruth(input: { restaurantId: string; items: MomoOwnerTruthConfirmationItem[] }): Promise<{ batchId: string; confirmationsApplied: number }> {
  if (!isMomoContentUuid(input.restaurantId) || input.items.length < 1 || input.items.length > 128 || new Set(input.items.map((item) => item.truthFieldId)).size !== input.items.length || input.items.some((item) => !isMomoContentUuid(item.truthFieldId) || !isMomoContentHash(item.subjectSnapshotSha256) || !["confirm", "correct"].includes(item.decision) || (item.decision === "confirm" && item.proposedValue !== null) || (item.decision === "correct" && item.proposedValue === null) || (item.notes !== null && item.notes.length > 2000))) throw new Error("owner_truth_confirmation_invalid");

  const { data, error } = await requiredClient().rpc("veroxa_owner_confirm_all_truth_v2", {
    p_restaurant_id: input.restaurantId.toLowerCase(),
    p_items: input.items.map((item) => ({
      truthFieldId: item.truthFieldId.toLowerCase(),
      expectedSubjectSnapshotSha256: item.subjectSnapshotSha256,
      decision: item.decision,
      proposedValue: item.proposedValue,
      notes: item.notes?.trim() || null,
    })),
  });
  if (error) throw new Error("owner_truth_confirmation_failed");
  const raw = Array.isArray(data) ? data[0] : data;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("owner_truth_confirmation_failed");
  }
  const row = raw as Record<string, unknown>;
  if (Object.keys(row).sort().join(",") !== "batch_id,completed_at,confirmations_applied" || !isMomoContentUuid(row.batch_id) || !Number.isSafeInteger(row.confirmations_applied) || row.confirmations_applied !== input.items.length || typeof row.completed_at !== "string" || Number.isNaN(Date.parse(row.completed_at))) throw new Error("owner_truth_confirmation_failed");
  return {
    batchId: row.batch_id.toLowerCase(),
    confirmationsApplied: row.confirmations_applied as number,
  };
}

const MOMO_CLIENT_MIN_MEDIA_BYTES = VEROXA_PRIVATE_MEDIA_ASSESSMENT_MIN_SOURCE_BYTES;
const MOMO_CLIENT_MAX_MEDIA_BYTES = VEROXA_PRIVATE_MEDIA_ASSESSMENT_MAX_SOURCE_BYTES;
const MOMO_CLIENT_MEDIA_SCOPES = ["facebook", "instagram", "google_business"] as const;

export type MomoReadyImagePreparationResult = {
  candidateId: string;
  status: string;
  readyResult: Record<string, unknown> | null;
  externalWriteAllowed: false;
};

export async function requestMomoReadyImagePreparation(input: { restaurantId: string; assetId: string; workflowReferenceId: string; sourceContentSha256: string }): Promise<MomoReadyImagePreparationResult> {
  if (!isMomoContentUuid(input.restaurantId)) {
    throw new Error("momo_ready_image_request_invalid");
  }
  const scope = momoReadyMediaAiAutomaticAttemptScope(input);
  if (!scope) throw new Error("momo_ready_image_request_invalid");
  const response = await fetch("/api/momo/ready-image/prepare", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "idempotency-key": scope.idempotencyKey,
    },
    body: JSON.stringify({
      restaurantId: input.restaurantId.toLowerCase(),
      assetId: input.assetId.toLowerCase(),
      goal: scope.goal,
      preset: scope.preset,
      quality: scope.quality,
      altText: "Faithful enhanced food image for private Ready review.",
      standingAutomation: true,
      idempotencyKey: scope.idempotencyKey,
      readyWorkflow: true,
      workflowReferenceId: input.workflowReferenceId.toLowerCase(),
    }),
  });
  const raw = await response.text();
  if (!raw || raw.length > 50_000) {
    throw new Error("momo_ready_image_response_invalid");
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("momo_ready_image_response_invalid");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("momo_ready_image_response_invalid");
  }
  const row = value as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(typeof row.error === "string" ? row.error : "momo_ready_image_request_failed");
  }
  if (!isMomoContentUuid(row.candidateId) || typeof row.status !== "string" || (row.externalWriteAllowed !== false && row.externalWriteAllowed !== undefined) || (row.readyResult !== null && row.readyResult !== undefined && (typeof row.readyResult !== "object" || Array.isArray(row.readyResult)))) {
    throw new Error("momo_ready_image_response_invalid");
  }
  return {
    candidateId: row.candidateId.toLowerCase(),
    status: row.status,
    readyResult: row.readyResult && typeof row.readyResult === "object" ? (row.readyResult as Record<string, unknown>) : null,
    externalWriteAllowed: false,
  };
}

type MomoClientMediaUploadClient = Pick<SupabaseClient, "storage" | "rpc">;

export type MomoClientMediaUploadOutcome =
  | (MomoMediaFinalizeApiResult & {
      assetId: string;
      storagePath: string;
      rightsId?: string | null;
    })
  | {
      status: "uploaded_but_needs_attention";
      assetId: string | null;
      storagePath: string;
      errorCode: string;
      failureReceipt: MomoMediaFinalizeFailureReceipt | null;
      externalWriteAllowed: false;
      rightsId?: string | null;
    };

export class MomoClientMediaUploadRetryError extends Error {
  readonly code = "media_upload_retry_required";
  readonly failureCode: string;
  readonly storagePath: string;

  constructor(failureCode: string, storagePath: string) {
    super("media_upload_retry_required");
    this.name = "MomoClientMediaUploadRetryError";
    this.failureCode = failureCode;
    this.storagePath = storagePath;
  }
}

export class MomoClientMediaCurrentOfferingAuthorityError extends Error {
  readonly code = "media_current_offering_owner_authority_required";

  constructor() {
    super("media_current_offering_owner_authority_required");
    this.name = "MomoClientMediaCurrentOfferingAuthorityError";
  }
}

export type MomoClientMediaUploadDependencies = {
  client: MomoClientMediaUploadClient;
  finalize?: typeof finalizeMomoMediaUpload;
  finalizeSession?: typeof finalizeMomoMediaUploadSession;
  sha256?: (file: File) => Promise<string>;
  randomUuid?: () => string;
};

type MomoMediaUploadSession = {
  uploadSessionId: string;
  storagePath: string;
  status: "initiated" | "registered";
  assetId: string | null;
  rightsId: string | null;
};

export async function sha256MomoClientMediaFile(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function mediaUploadSession(value: unknown, restaurantId: string, mimeType: string, expectedOriginalSha256: string): MomoMediaUploadSession | null {
  const row = Array.isArray(value) ? value[0] : value;
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  const record = row as {
    upload_session_id?: unknown;
    storage_path?: unknown;
    session_status?: unknown;
    asset_id?: unknown;
    rights_id?: unknown;
    original_sha256?: unknown;
    external_write_allowed?: unknown;
  };
  const normalizedRestaurantId = restaurantId.toLowerCase();
  const path = typeof record.storage_path === "string" ? record.storage_path : "";
  const extension = mimeType === "image/jpeg"
    ? /\.(?:jpg|jpeg)$/u
    : mimeType === "image/png"
      ? /\.png$/u
      : mimeType === "image/webp"
        ? /\.webp$/u
        : null;
  if (!extension) return null;
  const extensionValid = extension.test(path);
  if (!isMomoContentUuid(record.upload_session_id) || !path.startsWith(`restaurants/${normalizedRestaurantId}/uploads/`) || !extensionValid || (record.session_status !== "initiated" && record.session_status !== "registered") || record.original_sha256 !== expectedOriginalSha256 || record.external_write_allowed !== false) return null;
  const assetId = isMomoContentUuid(record.asset_id) ? record.asset_id.toLowerCase() : null;
  const rightsId = isMomoContentUuid(record.rights_id) ? record.rights_id.toLowerCase() : null;
  if (record.session_status === "registered" && (!assetId || !rightsId)) {
    return null;
  }
  return {
    uploadSessionId: record.upload_session_id.toLowerCase(),
    storagePath: path,
    status: record.session_status,
    assetId,
    rightsId,
  };
}

function uploadAttention(assetId: string | null, storagePath: string, error: unknown, rightsId: string | null = null): MomoClientMediaUploadOutcome {
  const errorCode = error instanceof MomoMediaFinalizeRequestError ? error.code : typeof error === "string" && /^[a-z][a-z0-9_]{2,80}$/u.test(error) ? error : "media_verification_unavailable";
  const failureReceipt = error instanceof MomoMediaFinalizeRequestError ? error.receipt : null;
  if (assetId === null &&
    failureReceipt?.status !== "team_exception_recorded" &&
    errorCode !== "automatic_preparation_needs_attention") {
    throw new MomoClientMediaUploadRetryError(errorCode, storagePath);
  }
  return {
    status: "uploaded_but_needs_attention",
    assetId,
    storagePath,
    errorCode,
    failureReceipt,
    externalWriteAllowed: false,
    rightsId,
  };
}

function isMomoReservedStorageObjectConflict(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as {
    status?: unknown;
    statusCode?: unknown;
  };
  const statusCode = String(candidate.statusCode ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/gu, "");
  return Number(candidate.status) === 409 || ["409", "assetalreadyexists", "duplicate", "keyalreadyexists", "resourcealreadyexists"].includes(statusCode);
}

async function finalizeRegisteredMomoClientMedia(input: { restaurantId: string; assetId: string; storagePath: string }, finalize: typeof finalizeMomoMediaUpload): Promise<MomoClientMediaUploadOutcome> {
  try {
    const result = await finalize(input);
    const authoritative = parseMomoMediaFinalizeApiResult(result, input.assetId);
    if (!authoritative) throw new Error("media_preparation_queue_proof_invalid");
    return {
      ...authoritative,
      assetId: input.assetId,
      storagePath: input.storagePath,
    };
  } catch (error) {
    return uploadAttention(input.assetId, input.storagePath, error);
  }
}

async function finalizeMomoClientMediaSession(
  input: {
    restaurantId: string;
    uploadSessionId: string;
    clientIdempotencyKey: string;
    storagePath: string;
  },
  finalize: typeof finalizeMomoMediaUploadSession,
): Promise<MomoClientMediaUploadOutcome> {
  try {
    const result = await finalize(input);
    const authoritative = parseMomoMediaFinalizeApiResult({
      verificationId: result.verificationId,
      status: result.status,
      canonicalAssetId: result.canonicalAssetId,
      duplicateAssetId: result.duplicateAssetId,
      workflowId: result.workflowId,
      workflowState: result.workflowState,
      workflowStage: result.workflowStage,
      externalWriteAllowed: result.externalWriteAllowed,
    }, result.assetId);
    if (!authoritative || result.uploadSessionId !== input.uploadSessionId ||
      !isMomoContentUuid(result.rightsId)) {
      throw new Error("media_preparation_queue_proof_invalid");
    }
    return {
      ...authoritative,
      assetId: result.assetId,
      storagePath: input.storagePath,
      rightsId: result.rightsId,
    };
  } catch (error) {
    return uploadAttention(null, input.storagePath, error);
  }
}

export async function uploadMomoClientMediaWithDependencies(
  input: {
    restaurantId: string;
    file: File;
    usageScope: string[];
    restaurantAssociation: VeroxaMediaRestaurantAssociation;
    rightsAttested?: boolean;
    associationNote?: string;
    expiresAt?: string;
    clientIdempotencyKey?: string;
  },
  dependencies: MomoClientMediaUploadDependencies,
): Promise<MomoClientMediaUploadOutcome> {
  if (!isMomoContentUuid(input.restaurantId)) throw new Error("invalid_restaurant_id");
  if (!VEROXA_PRIVATE_MEDIA_MIME_TYPES.includes(
    input.file.type as (typeof VEROXA_PRIVATE_MEDIA_MIME_TYPES)[number],
  )) throw new Error("invalid_media_type");
  if (input.file.size < MOMO_CLIENT_MIN_MEDIA_BYTES || input.file.size > MOMO_CLIENT_MAX_MEDIA_BYTES) {
    throw new Error("invalid_media_size");
  }
  if (!VEROXA_MEDIA_RESTAURANT_ASSOCIATIONS.includes(input.restaurantAssociation)) throw new Error("invalid_restaurant_association");
  const usageScope = [...new Set(input.usageScope)];
  if (input.rightsAttested !== true) {
    throw new Error("media_rights_attestation_required");
  }
  if (input.restaurantAssociation !==
    "represents_current_restaurant_offering") {
    throw new Error("media_current_offering_required");
  }
  if (input.expiresAt) {
    throw new Error("media_expiry_not_supported_for_automatic_preparation");
  }
  const scopeValid = usageScope.length === MOMO_CLIENT_MEDIA_SCOPES.length &&
    MOMO_CLIENT_MEDIA_SCOPES.every((scope) => usageScope.includes(scope));
  if (!scopeValid) {
    throw new Error("invalid_media_scope");
  }
  let registered: { assetId: string; rightsId: string } | null;
  let finalized: MomoClientMediaUploadOutcome | null = null;
  const normalizedOriginalFileName = input.file.name.trim();
  const normalizedAssociationNote = input.associationNote?.trim() || null;
  const requestCanOnlyFailSharedValidationForOwnerAuthority =
    normalizedOriginalFileName.length > 0 &&
    [...normalizedOriginalFileName].length <= 255 &&
    [...(normalizedAssociationNote ?? "")].length <= 2000 &&
    !input.expiresAt;
  const originalSha256 = await (dependencies.sha256 ?? sha256MomoClientMediaFile)(input.file);
  if (!/^[0-9a-f]{64}$/u.test(originalSha256)) {
    throw new Error("media_upload_hash_failed");
  }
  const clientIdempotencyKey = input.clientIdempotencyKey ?? (dependencies.randomUuid ?? (() => crypto.randomUUID()))();
  if (!isMomoContentUuid(clientIdempotencyKey)) {
    throw new Error("media_upload_session_failed");
  }
  const begun = await dependencies.client.rpc("veroxa_begin_supported_media_upload_v2", {
      p_restaurant_id: input.restaurantId.toLowerCase(),
      p_client_idempotency_key: clientIdempotencyKey.toLowerCase(),
      p_original_sha256: originalSha256,
      p_mime_type: input.file.type,
      p_file_size: input.file.size,
      p_original_file_name: input.file.name,
      p_owner_attestation: {
        schemaVersion: "veroxa-media-owner-attestation-v1",
        ownerRightsAccepted: true,
        currentOfferingAccepted: input.restaurantAssociation === "represents_current_restaurant_offering",
      },
      p_usage_scope: usageScope,
      p_expires_on: input.expiresAt || null,
      p_requested_association: input.restaurantAssociation,
      p_association_note: normalizedAssociationNote,
  });
  if (begun.error || !begun.data) {
    if (
      begun.error?.code === "22023" &&
      begun.error.message === "invalid_media_upload_session_request" &&
      input.restaurantAssociation ===
        "represents_current_restaurant_offering" &&
      requestCanOnlyFailSharedValidationForOwnerAuthority
    ) {
      throw new MomoClientMediaCurrentOfferingAuthorityError();
    }
    throw new Error("media_upload_session_failed");
  }
  const session = mediaUploadSession(begun.data, input.restaurantId, input.file.type, originalSha256);
  if (!session) throw new Error("media_upload_session_response_invalid");
  const storagePath = session.storagePath;
  if (session.status === "registered") {
    if (!session.assetId || !session.rightsId) {
      throw new Error("media_upload_session_response_invalid");
    }
    registered = {
      assetId: session.assetId,
      rightsId: session.rightsId,
    };
    finalized = await finalizeRegisteredMomoClientMedia(
      {
        restaurantId: input.restaurantId.toLowerCase(),
        assetId: session.assetId,
        storagePath,
      },
      dependencies.finalize ?? finalizeMomoMediaUpload,
    );
  } else {
    const uploaded = await dependencies.client.storage.from("restaurant-media").upload(storagePath, input.file, {
      contentType: input.file.type,
      upsert: false,
    });
    // Only an explicit object conflict is safe to reconcile: the signed
    // server bridge will download that reserved path and verify exact bytes.
    // Every other Storage error leaves durability unproven and must stop
    // before registration or finalization can claim that an original exists.
    if (uploaded.error && !isMomoReservedStorageObjectConflict(uploaded.error)) {
      throw new Error("media_upload_failed");
    }
    finalized = await finalizeMomoClientMediaSession(
      {
        restaurantId: input.restaurantId.toLowerCase(),
        uploadSessionId: session.uploadSessionId,
        clientIdempotencyKey: clientIdempotencyKey.toLowerCase(),
        storagePath,
      },
      dependencies.finalizeSession ?? finalizeMomoMediaUploadSession,
    );
    if (finalized.status === "uploaded_but_needs_attention") {
      return finalized;
    }
    const rightsId = finalized.rightsId;
    if (!rightsId) {
      return uploadAttention(finalized.assetId, storagePath, "media_registration_response_invalid");
    }
    registered = {
      assetId: finalized.assetId,
      rightsId,
    };
  }
  if (!registered) return uploadAttention(null, storagePath, "media_registration_response_invalid");
  finalized ??= await finalizeRegisteredMomoClientMedia(
    {
      restaurantId: input.restaurantId.toLowerCase(),
      assetId: registered.assetId,
      storagePath,
    },
    dependencies.finalize ?? finalizeMomoMediaUpload,
  );
  if (finalized.status === "uploaded_but_needs_attention") {
    return { ...finalized, rightsId: registered.rightsId };
  }
  return {
    ...finalized,
    rightsId: registered.rightsId,
  };
}

export async function uploadMomoClientMedia(input: { restaurantId: string; file: File; usageScope: string[]; restaurantAssociation: VeroxaMediaRestaurantAssociation; rightsAttested: boolean; associationNote?: string; expiresAt?: string; clientIdempotencyKey?: string }): Promise<MomoClientMediaUploadOutcome> {
  return uploadMomoClientMediaWithDependencies(input, {
    client: requiredClient(),
  });
}

export async function getMomoClientMediaPreview(storagePath: string): Promise<string> {
  const { data, error } = await requiredClient().storage.from("restaurant-media").createSignedUrl(storagePath, 300);
  if (error || !data?.signedUrl) throw new Error("media_preview_failed");
  return data.signedUrl;
}

export async function revokeMomoClientMediaRights(restaurantId: string, rightsId: string, reason: string): Promise<void> {
  const { data, error } = await requiredClient().rpc("veroxa_revoke_momo_media_rights_v1", {
    p_restaurant_id: restaurantId,
    p_media_rights_id: rightsId,
    p_reason: reason.trim(),
  });
  if (error || !data) throw new Error("rights_update_failed");
}

export async function decideMomoClientAction(consentId: string, decision: "approved" | "rejected", notes?: string): Promise<void> {
  const { data, error } = await requiredClient().rpc("veroxa_decide_momo_action_consent_v1", {
    p_consent_id: consentId,
    p_decision: decision,
    p_notes: notes?.trim() || null,
  });
  if (error || typeof data !== "string") throw new Error("action_decision_failed");
}

export async function revokeMomoClientAction(consentId: string, reason: string): Promise<void> {
  const { data, error } = await requiredClient().rpc("veroxa_revoke_momo_action_consent_v1", {
    p_consent_id: consentId,
    p_reason: reason.trim(),
  });
  if (error || typeof data !== "string") throw new Error("action_revocation_failed");
}

export async function signOutMomoClient(): Promise<void> {
  const { error } = await requiredClient().auth.signOut();
  if (error) throw new Error("sign_out_failed");
}

export async function updateMomoClientPassword(password: string): Promise<{ otherRefreshSessionsRevoked: boolean }> {
  return updateHardenedVeroxaPassword(requiredClient(), password);
}
