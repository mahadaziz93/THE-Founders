"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { mapDatabaseActionError } from "@/lib/supabase/errors";
import { isSupabaseConfigured } from "@/lib/env";
import {
  buildPitchDocumentPath,
  isOwnedPitchDocumentPath,
  MAX_PITCH_DOCUMENT_BYTES,
  MAX_PITCH_DOCUMENTS,
  PITCH_DECKS_BUCKET,
  type AllowedPitchDocumentMime,
} from "@/lib/supabase/storage";
import { rateLimit } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";
import { getOrCreateDirectConversationAction } from "@/features/messaging/actions";
import type { ActionResult } from "@/types/api";
import type {
  Database,
  PitchAccessGrantRow,
  PitchDocumentRow,
  PitchInterestRow,
  PitchStatusEnum,
} from "@/types/database.types";
import {
  issueAuditedPitchDocumentDownloadUrl,
  verifyUploadedPitchDocument,
} from "./attachments";
import {
  getDiscoverablePitches,
  getMyPitches,
  getSharedWithMePitches,
} from "./queries";
import {
  attachPitchDocumentSchema,
  cleanupOrphanPitchDocumentsSchema,
  contactPitchFounderSchema,
  createPitchSchema,
  deletePitchDocumentSchema,
  deletePitchSchema,
  discoverPitchesSchema,
  grantPitchAccessSchema,
  isAllowedPitchAccessTransition,
  isAllowedPitchStatusTransition,
  loadMoreMyPitchesSchema,
  loadMoreSharedPitchesSchema,
  preparePitchDocumentUploadSchema,
  requestPitchAccessSchema,
  requestPitchDocumentDownloadSchema,
  respondPitchAccessSchema,
  submitPitchInterestSchema,
  updateOwnPitchInterestSchema,
  updatePitchDocumentSchema,
  updatePitchInterestStatusSchema,
  updatePitchSchema,
  updatePitchStatusSchema,
  verifyPitchDocumentSchema,
  withdrawPitchAccessSchema,
  withdrawPitchInterestSchema,
} from "./schemas";
import type {
  PitchAccessGrantSummary,
  PitchDocumentItem,
  PitchesPageResult,
  PitchInterestSummary,
  PreparedPitchDocumentUpload,
  SignedPitchDocumentDownload,
  VerifiedPitchDocumentResult,
} from "./types";

function isCurrentlySuspended(
  suspendedUntil: string | null | undefined
): boolean {
  if (!suspendedUntil) return false;
  const ts = Date.parse(suspendedUntil);
  return Number.isFinite(ts) && ts > Date.now();
}

async function requirePitchUser() {
  if (!isSupabaseConfigured()) {
    return {
      ok: false as const,
      error: "Supabase is not configured yet. Add credentials to .env.local.",
    };
  }
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false as const, error: "Please sign in to continue." };
  }

  // M-1: Fail-closed active-account check so suspended users cannot invoke
  // Pitch Vault mutations, uploads, downloads, or access-grant actions.
  const { data: callerProfile, error: profileError } = await supabase
    .from("profiles")
    .select("id, suspended_until, account_visibility")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError || !callerProfile) {
    logger.warn("pitches.caller_profile_verify_failed", {
      userId: user.id,
      code: profileError?.code ?? "missing_profile",
    });
    return {
      ok: false as const,
      error: "Could not verify your account status. Please try again.",
    };
  }

  if (isCurrentlySuspended(callerProfile.suspended_until)) {
    return {
      ok: false as const,
      error:
        "Your account is currently suspended and cannot perform Pitch Vault actions.",
    };
  }

  return { ok: true as const, supabase, user, callerProfile };
}

/**
 * Verifies grantee eligibility for pitch access approval / re-approval without
 * moderator/admin privilege bleed:
 * 1. Grantee profile exists and is NOT currently suspended.
 * 2. Neither account is `private` (social visibility required in both directions).
 * 3. If either account is `connections_only`, an `accepted` connection exists.
 * Fails closed on any lookup error. Independently enforced at DB layer in 0012.
 */
async function verifyGranteeEligibleForPitchAccess(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  founderProfile: {
    id: string;
    account_visibility: Database["public"]["Enums"]["visibility_enum"];
  },
  granteeId: string
): Promise<boolean> {
  if (granteeId === founderProfile.id) return false;

  const { data: granteeProfile, error: granteeError } = await supabase
    .from("profiles")
    .select("id, account_visibility, suspended_until")
    .eq("id", granteeId)
    .maybeSingle();

  if (granteeError || !granteeProfile) {
    return false;
  }

  if (isCurrentlySuspended(granteeProfile.suspended_until)) {
    return false;
  }

  // Enforce social visibility strictly (never inherit moderator/admin read bypass)
  if (
    granteeProfile.account_visibility === "private" ||
    founderProfile.account_visibility === "private"
  ) {
    return false;
  }

  if (
    founderProfile.account_visibility === "connections_only" ||
    granteeProfile.account_visibility === "connections_only"
  ) {
    const { data: connection, error: connError } = await supabase
      .from("connections")
      .select("id")
      .eq("status", "accepted")
      .or(
        `and(requester_id.eq.${founderProfile.id},addressee_id.eq.${granteeId}),and(requester_id.eq.${granteeId},addressee_id.eq.${founderProfile.id})`
      )
      .maybeSingle();

    if (connError || !connection) {
      return false;
    }
  }

  return true;
}

function revalidatePitchViews(pitchId?: string) {
  revalidatePath("/pitches");
  revalidatePath("/pitches/mine");
  revalidatePath("/notifications");
  if (pitchId) {
    revalidatePath(`/pitches/${pitchId}`);
    revalidatePath(`/pitches/${pitchId}/edit`);
  }
}

function toAllowedPitchMime(mime: string): AllowedPitchDocumentMime {
  if (
    mime === "application/pdf" ||
    mime === "image/jpeg" ||
    mime === "image/png" ||
    mime === "image/webp"
  ) {
    return mime;
  }
  return "application/pdf";
}

function mapPitchDocument(row: PitchDocumentRow): PitchDocumentItem {
  return {
    id: row.id,
    pitchId: row.pitch_id,
    uploaderId: row.uploader_id,
    title: row.title,
    fileName: row.file_name,
    storagePath: row.storage_path,
    mimeType: toAllowedPitchMime(row.mime_type),
    byteSize: row.byte_size,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
  };
}

function mapAccessGrant(row: PitchAccessGrantRow): PitchAccessGrantSummary {
  const isActiveApproval =
    row.status === "approved" &&
    (!row.expires_at ||
      (Number.isFinite(Date.parse(row.expires_at)) &&
        Date.parse(row.expires_at) > Date.now()));

  return {
    id: row.id,
    pitchId: row.pitch_id,
    granteeId: row.grantee_id,
    status: row.status,
    requestNote: row.request_note,
    grantedBy: row.granted_by,
    respondedAt: row.responded_at,
    expiresAt: row.expires_at,
    isActiveApproval,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapInterest(row: PitchInterestRow): PitchInterestSummary {
  return {
    id: row.id,
    pitchId: row.pitch_id,
    interestedUserId: row.interested_user_id,
    interestType: row.interest_type,
    message: row.message,
    status: row.status,
    conversationId: row.conversation_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isLivePitchStatusForAccess(status: PitchStatusEnum): boolean {
  return status === "active" || status === "paused" || status === "funded";
}

// ============================================================================
// A. Pitch Management Actions
// ============================================================================

export async function createPitchAction(
  input: unknown
): Promise<ActionResult<{ pitchId: string; status: PitchStatusEnum }>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const parsed = createPitchSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the pitch details and fix any validation errors.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:create",
    limit: 15,
    windowSeconds: 3600,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "You have created too many pitches recently. Please try again later.",
    };
  }

  const data = parsed.data;
  const effectiveDeckAccessMode =
    data.visibility === "private" ? "request_only" : data.deckAccessMode;

  const insertPayload: Database["public"]["Tables"]["pitches"]["Insert"] = {
    founder_id: auth.user.id,
    startup_name: data.startupName,
    tagline: data.tagline,
    description: data.description,
    industry: data.industry,
    stage: data.stage,
    location: data.location ?? null,
    website_url: data.websiteUrl ?? null,
    funding_seeking: data.fundingSeeking,
    funding_amount_min_usd: data.fundingAmountMinUsd ?? null,
    funding_amount_max_usd: data.fundingAmountMaxUsd ?? null,
    funding_currency: data.fundingCurrency,
    funding_round_label: data.fundingRoundLabel ?? null,
    use_of_funds: data.useOfFunds ?? null,
    traction_summary: data.tractionSummary ?? null,
    visibility: data.visibility,
    deck_access_mode: effectiveDeckAccessMode,
    status: data.status,
  };

  const { data: created, error } = await auth.supabase
    .from("pitches")
    .insert(insertPayload)
    .select("id, status")
    .single();

  if (error || !created) {
    logger.warn("pitches.create_failed", {
      userId: auth.user.id,
      code: error?.code,
    });
    return {
      ok: false,
      error: mapDatabaseActionError(error, "Could not create pitch right now."),
    };
  }

  revalidatePitchViews(created.id);
  return {
    ok: true,
    data: { pitchId: created.id, status: created.status },
    message:
      created.status === "active"
        ? "Pitch published to the Pitch Vault."
        : "Pitch draft saved.",
  };
}

export async function updatePitchAction(
  input: unknown
): Promise<ActionResult<{ pitchId: string; status: PitchStatusEnum }>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const parsed = updatePitchSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the pitch changes and fix any validation errors.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:update",
    limit: 40,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many pitch update requests. Please wait a moment.",
    };
  }

  const data = parsed.data;

  const { data: existing, error: fetchError } = await auth.supabase
    .from("pitches")
    .select(
      "id, founder_id, visibility, deck_access_mode, status, funding_amount_min_usd, funding_amount_max_usd, deleted_at"
    )
    .eq("id", data.pitchId)
    .eq("founder_id", auth.user.id)
    .is("deleted_at", null)
    .maybeSingle();

  if (fetchError || !existing) {
    return {
      ok: false,
      error: "Pitch not found or you do not have permission to edit it.",
    };
  }

  const effectiveVisibility = data.visibility ?? existing.visibility;
  if (effectiveVisibility === "private" && data.deckAccessMode === "open") {
    return {
      ok: false,
      error: "Private pitches must require deck access approval.",
      fieldErrors: {
        deckAccessMode: ["Private pitches must require deck access approval."],
      },
    };
  }

  const effectiveMin =
    data.fundingAmountMinUsd !== undefined
      ? data.fundingAmountMinUsd
      : existing.funding_amount_min_usd;
  const effectiveMax =
    data.fundingAmountMaxUsd !== undefined
      ? data.fundingAmountMaxUsd
      : existing.funding_amount_max_usd;

  if (
    effectiveMin !== null &&
    effectiveMax !== null &&
    effectiveMax < effectiveMin
  ) {
    return {
      ok: false,
      error: "Maximum funding amount must be greater than or equal to minimum.",
      fieldErrors: {
        fundingAmountMaxUsd: [
          "Maximum funding amount must be greater than or equal to minimum.",
        ],
      },
    };
  }

  if (data.status !== undefined && data.status !== existing.status) {
    if (!isAllowedPitchStatusTransition(existing.status, data.status)) {
      return {
        ok: false,
        error: `Cannot transition pitch status from "${existing.status}" to "${data.status}".`,
        fieldErrors: {
          status: [
            `Invalid status transition from "${existing.status}" to "${data.status}".`,
          ],
        },
      };
    }
  }

  const updatePayload: Database["public"]["Tables"]["pitches"]["Update"] = {};
  if (data.startupName !== undefined)
    updatePayload.startup_name = data.startupName;
  if (data.tagline !== undefined) updatePayload.tagline = data.tagline;
  if (data.description !== undefined)
    updatePayload.description = data.description;
  if (data.industry !== undefined) updatePayload.industry = data.industry;
  if (data.stage !== undefined) updatePayload.stage = data.stage;
  if (data.location !== undefined) updatePayload.location = data.location;
  if (data.websiteUrl !== undefined) updatePayload.website_url = data.websiteUrl;
  if (data.fundingSeeking !== undefined)
    updatePayload.funding_seeking = data.fundingSeeking;
  if (data.fundingAmountMinUsd !== undefined)
    updatePayload.funding_amount_min_usd = data.fundingAmountMinUsd;
  if (data.fundingAmountMaxUsd !== undefined)
    updatePayload.funding_amount_max_usd = data.fundingAmountMaxUsd;
  if (data.fundingCurrency !== undefined)
    updatePayload.funding_currency = data.fundingCurrency;
  if (data.fundingRoundLabel !== undefined)
    updatePayload.funding_round_label = data.fundingRoundLabel;
  if (data.useOfFunds !== undefined) updatePayload.use_of_funds = data.useOfFunds;
  if (data.tractionSummary !== undefined)
    updatePayload.traction_summary = data.tractionSummary;
  if (data.visibility !== undefined) updatePayload.visibility = data.visibility;
  if (effectiveVisibility === "private") {
    updatePayload.deck_access_mode = "request_only";
  } else if (data.deckAccessMode !== undefined) {
    updatePayload.deck_access_mode = data.deckAccessMode;
  }
  if (data.status !== undefined) updatePayload.status = data.status;

  let updateQuery = auth.supabase
    .from("pitches")
    .update(updatePayload)
    .eq("id", data.pitchId)
    .eq("founder_id", auth.user.id)
    .is("deleted_at", null);

  if (data.status !== undefined && data.status !== existing.status) {
    updateQuery = updateQuery.eq("status", existing.status);
  }

  const { data: updated, error: updateError } = await updateQuery
    .select("id, status")
    .maybeSingle();

  if (updateError) {
    logger.warn("pitches.update_failed", {
      userId: auth.user.id,
      pitchId: data.pitchId,
      code: updateError.code,
    });
    return {
      ok: false,
      error: mapDatabaseActionError(
        updateError,
        "Could not update pitch right now."
      ),
    };
  }

  if (!updated) {
    return {
      ok: false,
      error:
        data.status !== undefined && data.status !== existing.status
          ? "Pitch status changed concurrently. Please refresh and try again."
          : "Pitch not found or you do not have permission to edit it.",
    };
  }

  revalidatePitchViews(updated.id);
  return {
    ok: true,
    data: { pitchId: updated.id, status: updated.status },
    message: "Pitch updated.",
  };
}

export async function updatePitchStatusAction(
  input: unknown
): Promise<ActionResult<{ pitchId: string; status: PitchStatusEnum }>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const parsed = updatePitchStatusSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Invalid pitch status request.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:status",
    limit: 30,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many pitch status changes. Please pause briefly.",
    };
  }

  const { pitchId, status: nextStatus } = parsed.data;

  const { data: existing, error: fetchError } = await auth.supabase
    .from("pitches")
    .select("id, status")
    .eq("id", pitchId)
    .eq("founder_id", auth.user.id)
    .is("deleted_at", null)
    .maybeSingle();

  if (fetchError || !existing) {
    return {
      ok: false,
      error: "Pitch not found or you do not have permission to update it.",
    };
  }

  if (existing.status === nextStatus) {
    return {
      ok: true,
      data: { pitchId: existing.id, status: existing.status },
    };
  }

  if (!isAllowedPitchStatusTransition(existing.status, nextStatus)) {
    return {
      ok: false,
      error: `Cannot transition pitch status from "${existing.status}" to "${nextStatus}".`,
    };
  }

  const { data: updated, error: updateError } = await auth.supabase
    .from("pitches")
    .update({ status: nextStatus })
    .eq("id", pitchId)
    .eq("founder_id", auth.user.id)
    .eq("status", existing.status)
    .is("deleted_at", null)
    .select("id, status")
    .maybeSingle();

  if (updateError) {
    logger.warn("pitches.status_update_failed", {
      userId: auth.user.id,
      pitchId,
      code: updateError.code,
    });
    return {
      ok: false,
      error: mapDatabaseActionError(
        updateError,
        "Could not update pitch status right now."
      ),
    };
  }

  if (!updated) {
    return {
      ok: false,
      error: "Pitch status changed concurrently. Please refresh and try again.",
    };
  }

  revalidatePitchViews(updated.id);
  return {
    ok: true,
    data: { pitchId: updated.id, status: updated.status },
    message:
      nextStatus === "active"
        ? "Pitch is now active."
        : `Pitch marked as ${nextStatus}.`,
  };
}

/**
 * Soft-deletes an owned pitch (`deleted_at = NOW()`). Hard DELETE is revoked
 * at the database layer. Associated private pitch deck files are cleaned up
 * best-effort after soft-deletion succeeds.
 */
export async function deletePitchAction(
  input: unknown
): Promise<ActionResult<{ pitchId: string }>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const parsed = deletePitchSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid pitch identifier." };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:delete",
    limit: 20,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many pitch deletion requests. Please wait a moment.",
    };
  }

  const { pitchId } = parsed.data;

  const { data: existing, error: fetchError } = await auth.supabase
    .from("pitches")
    .select("id")
    .eq("id", pitchId)
    .eq("founder_id", auth.user.id)
    .is("deleted_at", null)
    .maybeSingle();

  if (fetchError || !existing) {
    return {
      ok: false,
      error: "Pitch not found or you do not have permission to delete it.",
    };
  }

  const { data: docRows, error: docLookupError } = await auth.supabase
    .from("pitch_documents")
    .select("storage_path")
    .eq("pitch_id", pitchId)
    .eq("uploader_id", auth.user.id);

  if (docLookupError) {
    logger.warn("pitches.soft_delete_doc_lookup_failed", {
      userId: auth.user.id,
      pitchId,
      code: docLookupError.code,
    });
    return {
      ok: false,
      error: mapDatabaseActionError(
        docLookupError,
        "Could not delete pitch right now."
      ),
    };
  }

  const ownedPaths = (docRows ?? [])
    .map((row) => row.storage_path)
    .filter((path) => isOwnedPitchDocumentPath(auth.user.id, pitchId, path));

  // H-1: Soft delete with count: "exact" and NO `.select()` so PostgreSQL's
  // `pitches_select_visible` (`deleted_at IS NULL`) does not reject RETURNING rows.
  const { error: deleteError, count } = await auth.supabase
    .from("pitches")
    .update({ deleted_at: new Date().toISOString() }, { count: "exact" })
    .eq("id", pitchId)
    .eq("founder_id", auth.user.id)
    .is("deleted_at", null);

  if (deleteError) {
    logger.warn("pitches.soft_delete_failed", {
      userId: auth.user.id,
      pitchId,
      code: deleteError.code,
    });
    return {
      ok: false,
      error: mapDatabaseActionError(
        deleteError,
        "Could not delete pitch right now."
      ),
    };
  }

  if (!count) {
    return {
      ok: false,
      error: "Pitch not found or already deleted.",
    };
  }

  if (ownedPaths.length > 0) {
    const { error: storageError } = await auth.supabase.storage
      .from(PITCH_DECKS_BUCKET)
      .remove(ownedPaths);
    if (storageError) {
      logger.warn("pitches.soft_delete_storage_cleanup_failed", {
        userId: auth.user.id,
        pitchId,
        count: ownedPaths.length,
        message: storageError.message,
      });
    }
  }

  revalidatePitchViews(pitchId);
  return {
    ok: true,
    data: { pitchId },
    message: "Pitch deleted.",
  };
}

export async function discoverPitchesAction(
  input: unknown
): Promise<ActionResult<PitchesPageResult>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:discover",
    limit: 90,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many Pitch Vault search requests. Please pause briefly.",
    };
  }

  const parsed = discoverPitchesSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Invalid pitch discovery filters.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const page = await getDiscoverablePitches(auth.user.id, parsed.data);
  return { ok: true, data: page };
}

export async function loadMoreMyPitchesAction(
  input: unknown
): Promise<ActionResult<PitchesPageResult>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:my_list",
    limit: 90,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many pitch list requests. Please pause briefly.",
    };
  }

  const parsed = loadMoreMyPitchesSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid pitch list parameters." };
  }

  const page = await getMyPitches(auth.user.id, {
    status: parsed.data.status ?? null,
    cursor: parsed.data.cursor ?? null,
    limit: parsed.data.limit,
  });
  return { ok: true, data: page };
}

export async function loadMoreSharedPitchesAction(
  input: unknown
): Promise<ActionResult<PitchesPageResult>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:shared_list",
    limit: 90,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many shared pitch requests. Please pause briefly.",
    };
  }

  const parsed = loadMoreSharedPitchesSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid shared pitch parameters." };
  }

  const page = await getSharedWithMePitches(auth.user.id, {
    cursor: parsed.data.cursor ?? null,
    limit: parsed.data.limit,
  });
  return { ok: true, data: page };
}

// ============================================================================
// B. Pitch Deck Uploads, Verification & Audited Signed Downloads
// ============================================================================

/**
 * Issues a single-use immutable signed upload URL (`upsert: false`) in the
 * private `pitch-decks` bucket for an owned, non-deleted pitch.
 */
export async function createPitchDocumentUploadAction(
  input: unknown
): Promise<ActionResult<PreparedPitchDocumentUpload>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const parsed = preparePitchDocumentUploadSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error:
        "Unsupported pitch document. Upload a PDF, JPEG, PNG, or WebP file up to 15 MB.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:doc_upload",
    limit: 30,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many pitch document uploads. Please wait a moment.",
    };
  }

  const { pitchId, mimeType } = parsed.data;

  const { data: pitch, error: pitchError } = await auth.supabase
    .from("pitches")
    .select("id")
    .eq("id", pitchId)
    .eq("founder_id", auth.user.id)
    .is("deleted_at", null)
    .maybeSingle();

  if (pitchError || !pitch) {
    return {
      ok: false,
      error: "Pitch not found or you do not have permission to upload documents.",
    };
  }

  const { count: existingCount, error: countError } = await auth.supabase
    .from("pitch_documents")
    .select("id", { count: "exact", head: true })
    .eq("pitch_id", pitchId);

  if (countError) {
    return {
      ok: false,
      error: "Could not verify pitch document capacity right now.",
    };
  }

  if ((existingCount ?? 0) >= MAX_PITCH_DOCUMENTS) {
    return {
      ok: false,
      error: `A pitch can have at most ${MAX_PITCH_DOCUMENTS} documents.`,
    };
  }

  let storagePath: string;
  try {
    storagePath = buildPitchDocumentPath(auth.user.id, pitchId, mimeType);
  } catch {
    return { ok: false, error: "Invalid pitch document upload request." };
  }

  const { data: signed, error: signError } = await auth.supabase.storage
    .from(PITCH_DECKS_BUCKET)
    .createSignedUploadUrl(storagePath, { upsert: false });

  if (signError || !signed?.token || !signed?.signedUrl) {
    logger.warn("pitches.create_signed_upload_failed", {
      userId: auth.user.id,
      pitchId,
      message: signError?.message ?? "missing_signed_upload",
    });
    return {
      ok: false,
      error: "Could not prepare document upload. Please try again.",
    };
  }

  return {
    ok: true,
    data: {
      pitchId,
      storagePath,
      token: signed.token,
      signedUrl: signed.signedUrl,
      maxBytes: MAX_PITCH_DOCUMENT_BYTES,
      expectedMime: mimeType,
    },
  };
}

/**
 * Verifies an uploaded private pitch document's magic bytes and exact file size
 * server-side, deleting confirmed-invalid files immediately.
 */
export async function verifyUploadedPitchDocumentAction(
  input: unknown
): Promise<ActionResult<VerifiedPitchDocumentResult>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const parsed = verifyPitchDocumentSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid pitch document verification request." };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:doc_verify",
    limit: 40,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many document verification attempts. Please pause briefly.",
    };
  }

  const { pitchId, storagePath } = parsed.data;

  const { data: pitch, error: pitchError } = await auth.supabase
    .from("pitches")
    .select("id")
    .eq("id", pitchId)
    .eq("founder_id", auth.user.id)
    .is("deleted_at", null)
    .maybeSingle();

  if (pitchError || !pitch) {
    return {
      ok: false,
      error: "Pitch not found or you do not have permission to verify documents.",
    };
  }

  const verified = await verifyUploadedPitchDocument({
    supabase: auth.supabase,
    founderId: auth.user.id,
    pitchId,
    storagePath,
  });

  if (!verified.ok) {
    return { ok: false, error: verified.error };
  }

  return {
    ok: true,
    data: {
      pitchId,
      storagePath: verified.value.storagePath,
      mimeType: verified.value.detectedMime,
      byteSize: verified.value.byteSize,
    },
  };
}

/**
 * Attaches an uploaded private pitch document to a pitch AFTER mandatory
 * server-side magic-byte and size verification. Never trusts client-supplied
 * MIME types, byte sizes, or uploader IDs.
 */
export async function attachPitchDocumentAction(
  input: unknown
): Promise<ActionResult<{ document: PitchDocumentItem }>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const parsed = attachPitchDocumentSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the pitch document details.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:doc_attach",
    limit: 30,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many document attachment requests. Please wait a moment.",
    };
  }

  const { pitchId, storagePath, title, fileName, sortOrder } = parsed.data;

  const { data: pitch, error: pitchError } = await auth.supabase
    .from("pitches")
    .select("id")
    .eq("id", pitchId)
    .eq("founder_id", auth.user.id)
    .is("deleted_at", null)
    .maybeSingle();

  if (pitchError || !pitch) {
    return {
      ok: false,
      error: "Pitch not found or you do not have permission to attach documents.",
    };
  }

  const { data: existingDocs, error: existingDocsError } = await auth.supabase
    .from("pitch_documents")
    .select("sort_order")
    .eq("pitch_id", pitchId);

  if (existingDocsError) {
    return {
      ok: false,
      error: "Could not inspect existing pitch documents right now.",
    };
  }

  const usedSlots = new Set(
    (existingDocs ?? []).map((row) => row.sort_order)
  );
  if (usedSlots.size >= MAX_PITCH_DOCUMENTS) {
    return {
      ok: false,
      error: `A pitch can have at most ${MAX_PITCH_DOCUMENTS} documents.`,
    };
  }

  let resolvedSortOrder: number;
  if (sortOrder !== undefined) {
    if (usedSlots.has(sortOrder)) {
      return {
        ok: false,
        error: "That document order slot is already occupied.",
        fieldErrors: { sortOrder: ["Choose an available document order slot."] },
      };
    }
    resolvedSortOrder = sortOrder;
  } else {
    let candidate = 0;
    while (candidate < MAX_PITCH_DOCUMENTS && usedSlots.has(candidate)) {
      candidate += 1;
    }
    if (candidate >= MAX_PITCH_DOCUMENTS) {
      return {
        ok: false,
        error: `A pitch can have at most ${MAX_PITCH_DOCUMENTS} documents.`,
      };
    }
    resolvedSortOrder = candidate;
  }

  // Always verify magic bytes & byte size server-side right before DB insert
  const verified = await verifyUploadedPitchDocument({
    supabase: auth.supabase,
    founderId: auth.user.id,
    pitchId,
    storagePath,
  });

  if (!verified.ok) {
    return { ok: false, error: verified.error };
  }

  const buildInsertPayload = (
    targetSortOrder: number
  ): Database["public"]["Tables"]["pitch_documents"]["Insert"] => ({
    pitch_id: pitchId,
    uploader_id: auth.user.id,
    title,
    file_name: fileName,
    storage_bucket: PITCH_DECKS_BUCKET,
    storage_path: verified.value.storagePath,
    mime_type: verified.value.detectedMime,
    byte_size: verified.value.byteSize,
    sort_order: targetSortOrder,
  });

  let { data: inserted, error: insertError } = await auth.supabase
    .from("pitch_documents")
    .insert(buildInsertPayload(resolvedSortOrder))
    .select("*")
    .single();

  // L-1: Retry once with the next free slot if concurrent uploads collided on
  // `uq_pitch_docs_pitch_order` (never retry duplicate `storage_path` conflicts).
  const isStoragePathUniqueConflict =
    insertError?.code === "23505" &&
    /storage_path|pitch_documents_storage_path_key/i.test(
      insertError.message ?? ""
    );

  if (
    sortOrder === undefined &&
    insertError?.code === "23505" &&
    !isStoragePathUniqueConflict
  ) {
    const { data: refreshedDocs, error: refreshError } = await auth.supabase
      .from("pitch_documents")
      .select("sort_order")
      .eq("pitch_id", pitchId);

    if (!refreshError) {
      const refreshedSlots = new Set(
        (refreshedDocs ?? []).map((row) => row.sort_order)
      );
      let nextSlot = 0;
      while (nextSlot < MAX_PITCH_DOCUMENTS && refreshedSlots.has(nextSlot)) {
        nextSlot += 1;
      }
      if (nextSlot >= MAX_PITCH_DOCUMENTS) {
        return {
          ok: false,
          error: `A pitch can have at most ${MAX_PITCH_DOCUMENTS} documents.`,
        };
      }
      const retryRes = await auth.supabase
        .from("pitch_documents")
        .insert(buildInsertPayload(nextSlot))
        .select("*")
        .single();
      inserted = retryRes.data;
      insertError = retryRes.error;
    }
  }

  if (insertError || !inserted) {
    logger.warn("pitches.attach_document_failed", {
      userId: auth.user.id,
      pitchId,
      code: insertError?.code,
    });
    if (
      insertError?.code === "23505" &&
      /storage_path|pitch_documents_storage_path_key/i.test(
        insertError.message ?? ""
      )
    ) {
      return {
        ok: false,
        error: "This file is already attached to a pitch.",
      };
    }
    if (insertError?.code === "23514") {
      return {
        ok: false,
        error: `A pitch can have at most ${MAX_PITCH_DOCUMENTS} documents.`,
      };
    }
    return {
      ok: false,
      error: mapDatabaseActionError(
        insertError,
        "Could not attach pitch document right now."
      ),
    };
  }

  revalidatePitchViews(pitchId);
  return {
    ok: true,
    data: { document: mapPitchDocument(inserted as PitchDocumentRow) },
    message: "Pitch document attached.",
  };
}

export async function updatePitchDocumentAction(
  input: unknown
): Promise<ActionResult<{ document: PitchDocumentItem }>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const parsed = updatePitchDocumentSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the document details.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:doc_update",
    limit: 40,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many document updates. Please pause briefly.",
    };
  }

  const updatePayload: Database["public"]["Tables"]["pitch_documents"]["Update"] =
    {};
  if (parsed.data.title !== undefined) updatePayload.title = parsed.data.title;
  if (parsed.data.sortOrder !== undefined)
    updatePayload.sort_order = parsed.data.sortOrder;

  const { data: updated, error } = await auth.supabase
    .from("pitch_documents")
    .update(updatePayload)
    .eq("id", parsed.data.documentId)
    .eq("uploader_id", auth.user.id)
    .select("*")
    .maybeSingle();

  if (error) {
    if (error.code === "23505") {
      return {
        ok: false,
        error: "Another document already uses that display order.",
      };
    }
    return {
      ok: false,
      error: mapDatabaseActionError(
        error,
        "Could not update document details."
      ),
    };
  }

  if (!updated) {
    return {
      ok: false,
      error: "Document not found or you do not have permission to edit it.",
    };
  }

  revalidatePitchViews(updated.pitch_id);
  return {
    ok: true,
    data: { document: mapPitchDocument(updated as PitchDocumentRow) },
  };
}

export async function deletePitchDocumentAction(
  input: unknown
): Promise<ActionResult<{ documentId: string; pitchId: string }>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const parsed = deletePitchDocumentSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid pitch document identifier." };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:doc_delete",
    limit: 30,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many document deletion requests. Please wait a moment.",
    };
  }

  // Delete DB row FIRST under RLS (`pitch_docs_delete_own`) so unauthorized
  // callers can never remove Storage files belonging to another user.
  const { data: deleted, error } = await auth.supabase
    .from("pitch_documents")
    .delete()
    .eq("id", parsed.data.documentId)
    .eq("uploader_id", auth.user.id)
    .select("id, pitch_id, storage_path")
    .maybeSingle();

  if (error) {
    logger.warn("pitches.delete_document_failed", {
      userId: auth.user.id,
      documentId: parsed.data.documentId,
      code: error.code,
    });
    return {
      ok: false,
      error: mapDatabaseActionError(error, "Could not remove pitch document."),
    };
  }

  if (!deleted) {
    return {
      ok: false,
      error: "Document not found or you do not have permission to remove it.",
    };
  }

  if (
    isOwnedPitchDocumentPath(auth.user.id, deleted.pitch_id, deleted.storage_path)
  ) {
    const { error: storageError } = await auth.supabase.storage
      .from(PITCH_DECKS_BUCKET)
      .remove([deleted.storage_path]);
    if (storageError) {
      logger.warn("pitches.delete_document_storage_cleanup_failed", {
        userId: auth.user.id,
        pitchId: deleted.pitch_id,
        documentId: deleted.id,
        message: storageError.message,
      });
    }
  }

  revalidatePitchViews(deleted.pitch_id);
  return {
    ok: true,
    data: { documentId: deleted.id, pitchId: deleted.pitch_id },
    message: "Pitch document removed.",
  };
}

/**
 * Deletes unattached uploaded pitch document objects owned by the authenticated
 * founder. Already-attached paths are strictly skipped and never deleted.
 */
export async function cleanupOrphanPitchDocumentsAction(
  input: unknown
): Promise<ActionResult<{ removedCount: number }>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const parsed = cleanupOrphanPitchDocumentsSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid cleanup request." };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:doc_cleanup",
    limit: 30,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many cleanup requests. Please pause briefly.",
    };
  }

  const { pitchId, storagePaths } = parsed.data;
  const ownedPaths = Array.from(
    new Set(
      storagePaths.filter((path) =>
        isOwnedPitchDocumentPath(auth.user.id, pitchId, path)
      )
    )
  );

  if (ownedPaths.length === 0) {
    return { ok: true, data: { removedCount: 0 } };
  }

  const { data: attachedRows, error: lookupError } = await auth.supabase
    .from("pitch_documents")
    .select("storage_path")
    .in("storage_path", ownedPaths);

  if (lookupError) {
    return { ok: false, error: "Could not verify unattached pitch documents." };
  }

  const attachedSet = new Set(
    (attachedRows ?? []).map((row) => row.storage_path)
  );
  const deletable = ownedPaths.filter((path) => !attachedSet.has(path));

  if (deletable.length === 0) {
    return { ok: true, data: { removedCount: 0 } };
  }

  const { error: removeError } = await auth.supabase.storage
    .from(PITCH_DECKS_BUCKET)
    .remove(deletable);

  if (removeError) {
    logger.warn("pitches.orphan_document_cleanup_failed", {
      userId: auth.user.id,
      pitchId,
      count: deletable.length,
      message: removeError.message,
    });
    return { ok: false, error: "Could not remove unattached pitch documents." };
  }

  return { ok: true, data: { removedCount: deletable.length } };
}

/**
 * Generates an audited, short-lived (5-minute) signed download URL for a
 * private pitch document. Strictly enforces `log_pitch_document_access` RPC
 * FIRST so revoked, declined, pending, expired, blocked, or suspended callers
 * are rejected immediately before any signed URL can be created.
 */
export async function getPitchDocumentDownloadUrlAction(
  input: unknown
): Promise<ActionResult<SignedPitchDocumentDownload>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const parsed = requestPitchDocumentDownloadSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid pitch document identifier." };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:doc_download",
    limit: 60,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many document download requests. Please pause briefly.",
    };
  }

  const result = await issueAuditedPitchDocumentDownloadUrl({
    supabase: auth.supabase,
    viewerId: auth.user.id,
    documentId: parsed.data.documentId,
  });

  if (!result.ok) {
    return { ok: false, error: result.error };
  }

  return { ok: true, data: result.value };
}

// ============================================================================
// C. Pitch Access Requests & Grants Actions
// ============================================================================

/**
 * Submits a `pending` deck access request on an active public gated pitch.
 * The `pitch_access_request` notification to the founder is generated
 * atomically by PostgreSQL trigger `handle_pitch_access_after_change`.
 */
export async function requestPitchAccessAction(
  input: unknown
): Promise<ActionResult<{ grant: PitchAccessGrantSummary }>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const parsed = requestPitchAccessSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review your access request.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:access_request",
    limit: 20,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many pitch access requests. Please wait a moment.",
    };
  }

  const { pitchId, requestNote } = parsed.data;

  const insertPayload: Database["public"]["Tables"]["pitch_access_grants"]["Insert"] =
    {
      pitch_id: pitchId,
      grantee_id: auth.user.id,
      status: "pending",
      request_note: requestNote ?? null,
    };

  const { data: created, error } = await auth.supabase
    .from("pitch_access_grants")
    .insert(insertPayload)
    .select("*")
    .single();

  if (error || !created) {
    logger.warn("pitches.access_request_failed", {
      userId: auth.user.id,
      pitchId,
      code: error?.code,
    });
    if (error?.code === "23505") {
      return {
        ok: false,
        error: "An access request or grant already exists for this pitch.",
      };
    }
    if (error?.code === "42501") {
      // Unified anti-oracle message so private pitches, blocks, and status are indistinguishable
      return {
        ok: false,
        error: "Cannot request access to this pitch.",
      };
    }
    return {
      ok: false,
      error: mapDatabaseActionError(
        error,
        "Could not submit access request right now."
      ),
    };
  }

  revalidatePitchViews(pitchId);
  return {
    ok: true,
    data: { grant: mapAccessGrant(created as PitchAccessGrantRow) },
    message: "Access request sent to the founder.",
  };
}

/**
 * Founder-only direct invite/grant for a public or private live pitch
 * (`active`, `paused`, or `funded`). Re-activates an existing pending, declined,
 * or revoked grant if one already exists for `(pitchId, granteeId)`.
 * The `pitch_access_granted` notification is generated atomically by DB trigger.
 */
export async function grantPitchAccessAction(
  input: unknown
): Promise<ActionResult<{ grant: PitchAccessGrantSummary }>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const parsed = grantPitchAccessSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the pitch access grant details.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:access_invite",
    limit: 30,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many pitch access grants. Please pause briefly.",
    };
  }

  const { pitchId, granteeId, expiresAt } = parsed.data;
  if (granteeId === auth.user.id) {
    return {
      ok: false,
      error: "You already own this pitch.",
    };
  }

  const { data: pitch, error: pitchError } = await auth.supabase
    .from("pitches")
    .select("id, status")
    .eq("id", pitchId)
    .eq("founder_id", auth.user.id)
    .is("deleted_at", null)
    .maybeSingle();

  if (pitchError || !pitch) {
    return {
      ok: false,
      error: "Pitch not found or you do not have permission to grant access.",
    };
  }

  if (!isLivePitchStatusForAccess(pitch.status)) {
    return {
      ok: false,
      error:
        "Publish or reactivate this pitch before granting access to other members.",
    };
  }

  // M-1: Verify grantee is active and socially eligible (no moderator/admin bypass)
  const granteeEligible = await verifyGranteeEligibleForPitchAccess(
    auth.supabase,
    auth.callerProfile,
    granteeId
  );
  if (!granteeEligible) {
    return {
      ok: false,
      error: "Cannot grant access to this user for this pitch.",
    };
  }

  // M-3: Fail closed on existing-grant lookup errors instead of falling through to INSERT
  const { data: existingGrant, error: existingGrantError } = await auth.supabase
    .from("pitch_access_grants")
    .select("id, status")
    .eq("pitch_id", pitchId)
    .eq("grantee_id", granteeId)
    .maybeSingle();

  if (existingGrantError) {
    logger.warn("pitches.access_grant_lookup_failed", {
      userId: auth.user.id,
      pitchId,
      code: existingGrantError.code,
    });
    return {
      ok: false,
      error: mapDatabaseActionError(
        existingGrantError,
        "Could not verify existing pitch access right now."
      ),
    };
  }

  if (existingGrant) {
    if (!isAllowedPitchAccessTransition(existingGrant.status, "approved")) {
      return {
        ok: false,
        error: "Cannot grant access for this request in its current state.",
      };
    }

    const { data: updated, error: updateError } = await auth.supabase
      .from("pitch_access_grants")
      .update({
        status: "approved",
        expires_at: expiresAt ?? null,
      })
      .eq("id", existingGrant.id)
      .eq("status", existingGrant.status)
      .select("*")
      .maybeSingle();

    if (updateError) {
      logger.warn("pitches.access_regrant_failed", {
        userId: auth.user.id,
        pitchId,
        code: updateError.code,
      });
      if (updateError.code === "42501") {
        return {
          ok: false,
          error: "Cannot grant access to this user for this pitch.",
        };
      }
      return {
        ok: false,
        error: mapDatabaseActionError(
          updateError,
          "Could not update pitch access right now."
        ),
      };
    }

    if (!updated) {
      return {
        ok: false,
        error: "Access grant changed concurrently. Please refresh and try again.",
      };
    }

    revalidatePitchViews(pitchId);
    return {
      ok: true,
      data: { grant: mapAccessGrant(updated as PitchAccessGrantRow) },
      message: "Pitch access granted.",
    };
  }

  const insertPayload: Database["public"]["Tables"]["pitch_access_grants"]["Insert"] =
    {
      pitch_id: pitchId,
      grantee_id: granteeId,
      status: "approved",
      expires_at: expiresAt ?? null,
    };

  const { data: created, error } = await auth.supabase
    .from("pitch_access_grants")
    .insert(insertPayload)
    .select("*")
    .single();

  if (error || !created) {
    logger.warn("pitches.access_grant_failed", {
      userId: auth.user.id,
      pitchId,
      code: error?.code,
    });
    if (error?.code === "23505") {
      return {
        ok: false,
        error:
          "An access request or grant already exists for this member. Refresh and try again.",
      };
    }
    if (error?.code === "42501") {
      return {
        ok: false,
        error: "Cannot grant access to this user for this pitch.",
      };
    }
    return {
      ok: false,
      error: mapDatabaseActionError(
        error,
        "Could not grant pitch access right now."
      ),
    };
  }

  revalidatePitchViews(pitchId);
  return {
    ok: true,
    data: { grant: mapAccessGrant(created as PitchAccessGrantRow) },
    message: "Pitch access granted.",
  };
}

/**
 * Founder-only approval, decline, or revocation of a pitch access grant.
 * DB triggers automatically notify on approval and clean up granted
 * notifications on revocation.
 */
export async function respondToPitchAccessAction(
  input: unknown
): Promise<ActionResult<{ grant: PitchAccessGrantSummary }>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const parsed = respondPitchAccessSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Invalid access grant response.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:access_respond",
    limit: 40,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many access management actions. Please pause briefly.",
    };
  }

  const { grantId, decision, expiresAt } = parsed.data;

  const { data: existingGrant, error: grantError } = await auth.supabase
    .from("pitch_access_grants")
    .select("id, pitch_id, grantee_id, status")
    .eq("id", grantId)
    .maybeSingle();

  if (grantError || !existingGrant) {
    return {
      ok: false,
      error: "Access request not found or you do not have permission to manage it.",
    };
  }

  const { data: pitch, error: pitchError } = await auth.supabase
    .from("pitches")
    .select("id, founder_id, status")
    .eq("id", existingGrant.pitch_id)
    .eq("founder_id", auth.user.id)
    .is("deleted_at", null)
    .maybeSingle();

  if (pitchError || !pitch) {
    return {
      ok: false,
      error: "Only the pitch founder can manage access requests.",
    };
  }

  // M-2: Enforce explicit grant state transitions so approved -> declined
  // cannot bypass revocation notification cleanup (0012 trigger fires on 'revoked').
  if (!isAllowedPitchAccessTransition(existingGrant.status, decision)) {
    return {
      ok: false,
      error: `Cannot change pitch access from "${existingGrant.status}" to "${decision}".`,
    };
  }

  if (decision === "approved") {
    if (!isLivePitchStatusForAccess(pitch.status)) {
      return {
        ok: false,
        error: "Cannot approve access on a draft or archived pitch.",
      };
    }

    // M-1: Verify grantee is active and socially permitted to view founder's profile
    const granteeEligible = await verifyGranteeEligibleForPitchAccess(
      auth.supabase,
      auth.callerProfile,
      existingGrant.grantee_id
    );
    if (!granteeEligible) {
      return {
        ok: false,
        error: "Cannot grant access to this user for this pitch.",
      };
    }
  }

  const updatePayload: Database["public"]["Tables"]["pitch_access_grants"]["Update"] =
    {
      status: decision,
      expires_at: decision === "approved" ? (expiresAt ?? null) : null,
    };

  const { data: updated, error: updateError } = await auth.supabase
    .from("pitch_access_grants")
    .update(updatePayload)
    .eq("id", grantId)
    .eq("status", existingGrant.status)
    .select("*")
    .maybeSingle();

  if (updateError) {
    logger.warn("pitches.access_respond_failed", {
      userId: auth.user.id,
      grantId,
      decision,
      code: updateError.code,
    });
    if (updateError.code === "42501") {
      return {
        ok: false,
        error: "You do not have permission to update this access grant.",
      };
    }
    return {
      ok: false,
      error: mapDatabaseActionError(
        updateError,
        "Could not update pitch access request right now."
      ),
    };
  }

  if (!updated) {
    return {
      ok: false,
      error:
        "This access request was updated concurrently. Please refresh and try again.",
    };
  }

  revalidatePitchViews(existingGrant.pitch_id);
  return {
    ok: true,
    data: { grant: mapAccessGrant(updated as PitchAccessGrantRow) },
    message:
      decision === "approved"
        ? "Access approved."
        : decision === "revoked"
          ? "Access revoked."
          : "Access request declined.",
  };
}

/**
 * Requester-only withdrawal of their own `pending` pitch access request.
 */
export async function withdrawPitchAccessRequestAction(
  input: unknown
): Promise<ActionResult<{ grantId: string; pitchId: string }>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const parsed = withdrawPitchAccessSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid access request identifier." };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:access_withdraw",
    limit: 30,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many withdrawal requests. Please wait a moment.",
    };
  }

  const { data: deleted, error } = await auth.supabase
    .from("pitch_access_grants")
    .delete()
    .eq("id", parsed.data.grantId)
    .eq("grantee_id", auth.user.id)
    .eq("status", "pending")
    .select("id, pitch_id")
    .maybeSingle();

  if (error) {
    logger.warn("pitches.access_withdraw_failed", {
      userId: auth.user.id,
      grantId: parsed.data.grantId,
      code: error.code,
    });
    return {
      ok: false,
      error: mapDatabaseActionError(
        error,
        "Could not withdraw access request right now."
      ),
    };
  }

  if (!deleted) {
    return {
      ok: false,
      error: "Pending access request not found or cannot be withdrawn.",
    };
  }

  revalidatePitchViews(deleted.pitch_id);
  return {
    ok: true,
    data: { grantId: deleted.id, pitchId: deleted.pitch_id },
    message: "Access request withdrawn.",
  };
}

// ============================================================================
// D. Pitch Interest Submissions Actions
// ============================================================================

/**
 * Submits a structured interest inquiry on a visible pitch. Explicitly omits
 * `status` on INSERT to match SQL column-level grants (`status` defaults to
 * `'new'` in PostgreSQL). DB trigger atomically increments `interests_count`
 * and sends a `pitch_interest` notification to the founder.
 */
export async function submitPitchInterestAction(
  input: unknown
): Promise<ActionResult<{ interest: PitchInterestSummary }>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const parsed = submitPitchInterestSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review your interest message.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:interest_submit",
    limit: 20,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many interest submissions. Please wait a moment.",
    };
  }

  const { pitchId, interestType, message, conversationId } = parsed.data;

  const insertPayload: Database["public"]["Tables"]["pitch_interests"]["Insert"] =
    {
      pitch_id: pitchId,
      interested_user_id: auth.user.id,
      interest_type: interestType,
      message,
      conversation_id: conversationId ?? null,
    };

  const { data: created, error } = await auth.supabase
    .from("pitch_interests")
    .insert(insertPayload)
    .select("*")
    .single();

  if (error || !created) {
    logger.warn("pitches.interest_submit_failed", {
      userId: auth.user.id,
      pitchId,
      code: error?.code,
    });
    if (error?.code === "23505") {
      return {
        ok: false,
        error: "You have already submitted interest in this pitch.",
      };
    }
    if (error?.code === "42501") {
      return {
        ok: false,
        error: "Cannot submit interest for this pitch.",
      };
    }
    return {
      ok: false,
      error: mapDatabaseActionError(
        error,
        "Could not submit pitch interest right now."
      ),
    };
  }

  revalidatePitchViews(pitchId);
  return {
    ok: true,
    data: { interest: mapInterest(created as PitchInterestRow) },
    message: "Your interest has been shared with the founder.",
  };
}

export async function updateOwnPitchInterestAction(
  input: unknown
): Promise<ActionResult<{ interest: PitchInterestSummary }>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const parsed = updateOwnPitchInterestSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review your updated interest details.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:interest_update",
    limit: 30,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many interest updates. Please wait a moment.",
    };
  }

  const updatePayload: Database["public"]["Tables"]["pitch_interests"]["Update"] =
    {};
  if (parsed.data.interestType !== undefined) {
    updatePayload.interest_type = parsed.data.interestType;
  }
  if (parsed.data.message !== undefined) {
    updatePayload.message = parsed.data.message;
  }

  const { data: updated, error } = await auth.supabase
    .from("pitch_interests")
    .update(updatePayload)
    .eq("id", parsed.data.interestId)
    .eq("interested_user_id", auth.user.id)
    .select("*")
    .maybeSingle();

  if (error || !updated) {
    logger.warn("pitches.interest_update_failed", {
      userId: auth.user.id,
      interestId: parsed.data.interestId,
      code: error?.code,
    });
    return {
      ok: false,
      error: mapDatabaseActionError(
        error,
        "Interest inquiry not found or cannot be updated."
      ),
    };
  }

  revalidatePitchViews(updated.pitch_id);
  return {
    ok: true,
    data: { interest: mapInterest(updated as PitchInterestRow) },
    message: "Interest inquiry updated.",
  };
}

export async function updatePitchInterestStatusAction(
  input: unknown
): Promise<ActionResult<{ interest: PitchInterestSummary }>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const parsed = updatePitchInterestStatusSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Invalid inquiry status.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:interest_status",
    limit: 40,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many inquiry status updates. Please pause briefly.",
    };
  }

  const { interestId, status } = parsed.data;

  const { data: existing, error: fetchError } = await auth.supabase
    .from("pitch_interests")
    .select("id, pitch_id")
    .eq("id", interestId)
    .maybeSingle();

  if (fetchError || !existing) {
    return {
      ok: false,
      error: "Inquiry not found or you do not have permission to update it.",
    };
  }

  const { data: pitch, error: pitchError } = await auth.supabase
    .from("pitches")
    .select("id")
    .eq("id", existing.pitch_id)
    .eq("founder_id", auth.user.id)
    .is("deleted_at", null)
    .maybeSingle();

  if (pitchError || !pitch) {
    return {
      ok: false,
      error: "Only the pitch founder can update inquiry status.",
    };
  }

  const { data: updated, error: updateError } = await auth.supabase
    .from("pitch_interests")
    .update({ status })
    .eq("id", interestId)
    .select("*")
    .maybeSingle();

  if (updateError || !updated) {
    logger.warn("pitches.interest_status_failed", {
      userId: auth.user.id,
      interestId,
      code: updateError?.code,
    });
    return {
      ok: false,
      error: mapDatabaseActionError(
        updateError,
        "Could not update inquiry status right now."
      ),
    };
  }

  revalidatePitchViews(existing.pitch_id);
  return {
    ok: true,
    data: { interest: mapInterest(updated as PitchInterestRow) },
  };
}

export async function withdrawPitchInterestAction(
  input: unknown
): Promise<ActionResult<{ interestId: string; pitchId: string }>> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const parsed = withdrawPitchInterestSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid interest inquiry identifier." };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:interest_withdraw",
    limit: 30,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many withdrawal requests. Please wait a moment.",
    };
  }

  const { data: deleted, error } = await auth.supabase
    .from("pitch_interests")
    .delete()
    .eq("id", parsed.data.interestId)
    .eq("interested_user_id", auth.user.id)
    .select("id, pitch_id")
    .maybeSingle();

  if (error) {
    logger.warn("pitches.interest_withdraw_failed", {
      userId: auth.user.id,
      interestId: parsed.data.interestId,
      code: error.code,
    });
    return {
      ok: false,
      error: mapDatabaseActionError(
        error,
        "Could not withdraw interest inquiry right now."
      ),
    };
  }

  if (!deleted) {
    return {
      ok: false,
      error: "Interest inquiry not found or you cannot withdraw it.",
    };
  }

  revalidatePitchViews(deleted.pitch_id);
  return {
    ok: true,
    data: { interestId: deleted.id, pitchId: deleted.pitch_id },
    message: "Interest inquiry withdrawn.",
  };
}

// ============================================================================
// E. Founder Contact Integration (Reuses Stage 2 Messaging Backend)
// ============================================================================

/**
 * Initiates or resumes a 1:1 direct conversation with a visible pitch's founder
 * by delegating strictly to the audited Stage 2 `getOrCreateDirectConversationAction`.
 * Never bypasses `dm_policy`, blocking, suspension, or connection requirements.
 */
export async function contactPitchFounderAction(
  input: unknown
): Promise<
  ActionResult<{ conversationId: string; founderId: string; pitchId: string }>
> {
  const auth = await requirePitchUser();
  if (!auth.ok) return auth;

  const parsed = contactPitchFounderSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid pitch identifier." };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "pitches:contact_founder",
    limit: 20,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many founder contact requests. Please wait a moment.",
    };
  }

  const { pitchId } = parsed.data;

  // Verify the caller can view the pitch under RLS (`pitches_select_visible`)
  const { data: pitch, error: pitchError } = await auth.supabase
    .from("pitches")
    .select("id, founder_id")
    .eq("id", pitchId)
    .is("deleted_at", null)
    .maybeSingle();

  if (pitchError || !pitch) {
    return {
      ok: false,
      error: "Cannot start a conversation with this founder.",
    };
  }

  if (pitch.founder_id === auth.user.id) {
    return {
      ok: false,
      error: "You cannot start a conversation with yourself.",
    };
  }

  // Reuse existing Stage 2 DM backend — enforces dm_policy, blocks, suspension,
  // connection rules, canonical 1:1 conversation deduplication, and anti-oracle errors.
  const conversationResult = await getOrCreateDirectConversationAction({
    targetUserId: pitch.founder_id,
  });

  if (!conversationResult.ok) {
    return {
      ok: false,
      error: conversationResult.error,
    };
  }

  const { conversationId } = conversationResult.data;

  // Best-effort link the conversation onto an existing interest inquiry if present
  const { error: linkError } = await auth.supabase
    .from("pitch_interests")
    .update({ conversation_id: conversationId })
    .eq("pitch_id", pitchId)
    .eq("interested_user_id", auth.user.id)
    .is("conversation_id", null);

  if (linkError) {
    logger.warn("pitches.contact_interest_link_failed", {
      userId: auth.user.id,
      pitchId,
      code: linkError.code,
    });
  }

  revalidatePitchViews(pitchId);
  return {
    ok: true,
    data: {
      conversationId,
      founderId: pitch.founder_id,
      pitchId,
    },
  };
}
