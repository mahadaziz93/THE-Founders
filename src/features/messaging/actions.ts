"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { mapDatabaseActionError } from "@/lib/supabase/errors";
import { isSupabaseConfigured } from "@/lib/env";
import {
  buildMessageAttachmentPath,
  isOwnedMessageAttachmentPath,
  MAX_MESSAGE_ATTACHMENTS,
  MAX_MESSAGE_IMAGE_BYTES,
  MESSAGE_ATTACHMENTS_BUCKET,
  MESSAGE_ATTACHMENT_SIGNED_URL_TTL_SECONDS,
} from "@/lib/supabase/storage";
import { rateLimit } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";
import type { ActionResult } from "@/types/api";
import type { Database } from "@/types/database.types";
import {
  verifyUploadedMessageAttachment,
  type VerifiedUploadedAttachment,
} from "./attachments";
import {
  getConversationMessages,
  getHydratedMessageById,
  getMyConversations,
  hydrateMessagesWithAttachments,
} from "./queries";
import {
  cleanupOrphanAttachmentsSchema,
  deleteMessageSchema,
  editMessageSchema,
  getMessageWithAttachmentsSchema,
  loadMoreConversationsSchema,
  loadMoreMessagesSchema,
  markConversationReadSchema,
  prepareMessageAttachmentSchema,
  sendMessageSchema,
  startDirectConversationSchema,
  updateConversationPreferencesSchema,
  verifyMessageAttachmentSchema,
} from "./schemas";
import type {
  ConversationsPageResult,
  MessageItem,
  MessagesPageResult,
  PreparedAttachmentUpload,
  VerifiedAttachmentPreview,
} from "./types";

async function requireMessagingUser() {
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
  return { ok: true as const, supabase, user };
}

function revalidateMessagingViews(conversationId?: string) {
  revalidatePath("/messages");
  revalidatePath("/notifications");
  if (conversationId) {
    revalidatePath(`/messages/${conversationId}`);
  }
}

export async function getOrCreateDirectConversationAction(
  input: unknown
): Promise<ActionResult<{ conversationId: string }>> {
  const auth = await requireMessagingUser();
  if (!auth.ok) return auth;

  const parsed = startDirectConversationSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Invalid recipient selected.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const { targetUserId } = parsed.data;
  if (targetUserId === auth.user.id) {
    return {
      ok: false,
      error: "Cannot start a conversation with this user.",
    };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "messaging:create_conversation",
    limit: 20,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many conversation requests. Please wait a moment.",
    };
  }

  const { data: conversationId, error } = await auth.supabase.rpc(
    "get_or_create_direct_conversation",
    { p_target_user_id: targetUserId }
  );

  if (error || !conversationId) {
    logger.warn("messaging.start_conversation_failed", {
      userId: auth.user.id,
      code: error?.code,
    });
    if (error?.code === "42501") {
      // Unified anti-oracle message so blocks, DM policies, and suspensions are indistinguishable
      return {
        ok: false,
        error: "Cannot start a conversation with this user.",
      };
    }
    return {
      ok: false,
      error: mapDatabaseActionError(
        error,
        "Could not start conversation right now."
      ),
    };
  }

  revalidateMessagingViews(conversationId);
  return { ok: true, data: { conversationId } };
}

export async function loadMoreConversationsAction(
  input: unknown
): Promise<ActionResult<ConversationsPageResult>> {
  const auth = await requireMessagingUser();
  if (!auth.ok) return auth;

  const rl = await rateLimit(auth.user.id, {
    namespace: "messaging:load_conversations",
    limit: 90,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many conversation requests. Please pause briefly.",
    };
  }

  const parsed = loadMoreConversationsSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid conversation pagination parameters." };
  }

  const page = await getMyConversations(auth.user.id, {
    cursor: parsed.data.cursor ?? null,
    limit: parsed.data.limit,
  });

  return { ok: true, data: page };
}

export async function loadMoreMessagesAction(
  input: unknown
): Promise<ActionResult<MessagesPageResult>> {
  const auth = await requireMessagingUser();
  if (!auth.ok) return auth;

  const rl = await rateLimit(auth.user.id, {
    namespace: "messaging:load_messages",
    limit: 120,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many message history requests. Please pause briefly.",
    };
  }

  const parsed = loadMoreMessagesSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid message pagination parameters." };
  }

  const page = await getConversationMessages(
    auth.user.id,
    parsed.data.conversationId,
    {
      cursor: parsed.data.cursor ?? null,
      limit: parsed.data.limit,
    }
  );

  return { ok: true, data: page };
}

export async function getMessageWithAttachmentsAction(
  input: unknown
): Promise<ActionResult<{ message: MessageItem | null }>> {
  const auth = await requireMessagingUser();
  if (!auth.ok) return auth;

  const rl = await rateLimit(auth.user.id, {
    namespace: "messaging:hydrate_message",
    limit: 120,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many attachment requests. Please pause briefly.",
    };
  }

  const parsed = getMessageWithAttachmentsSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid message lookup parameters." };
  }

  const message = await getHydratedMessageById(
    auth.user.id,
    parsed.data.conversationId,
    parsed.data.messageId
  );

  return { ok: true, data: { message } };
}

/**
 * Issues a single-use signed upload URL for a private chat image attachment.
 * Enforces membership, non-blocked, non-suspended, 8 MB limit, allowed MIME,
 * and immutable (`upsert: false`) conversation-scoped storage paths.
 */
export async function createMessageAttachmentUploadAction(
  input: unknown
): Promise<ActionResult<PreparedAttachmentUpload>> {
  const auth = await requireMessagingUser();
  if (!auth.ok) return auth;

  const parsed = prepareMessageAttachmentSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please select a valid JPEG, PNG, or WebP image up to 8 MB.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "messaging:attachment_upload",
    limit: 30,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many attachment uploads in a short period. Please pause briefly.",
    };
  }

  const { conversationId, mimeType } = parsed.data;

  // L-2: Authoritative database check covering membership, bidirectional blocks,
  // and suspension for BOTH participants without leaking private profile fields.
  const { data: canSend, error: canSendError } = await auth.supabase.rpc(
    "can_send_in_conversation",
    { p_conversation_id: conversationId }
  );

  if (canSendError) {
    logger.warn("messaging.can_send_check_failed", {
      userId: auth.user.id,
      conversationId,
      code: canSendError.code,
    });
    return {
      ok: false,
      error: mapDatabaseActionError(
        canSendError,
        "Could not verify conversation permissions right now."
      ),
    };
  }

  if (canSend !== true) {
    return {
      ok: false,
      error: "You cannot send attachments in this conversation.",
    };
  }

  const storagePath = buildMessageAttachmentPath(
    conversationId,
    auth.user.id,
    mimeType
  );

  // Storage RLS `message_attachments_storage_insert` also enforces
  // `private.can_send_in_conversation(auth.uid(), conversation_id)` and path format.
  const { data: uploadData, error: uploadError } = await auth.supabase.storage
    .from(MESSAGE_ATTACHMENTS_BUCKET)
    .createSignedUploadUrl(storagePath, { upsert: false });

  if (uploadError || !uploadData?.signedUrl || !uploadData?.token) {
    logger.warn("messaging.signed_upload_url_failed", {
      userId: auth.user.id,
      conversationId,
      message: uploadError?.message ?? "missing_upload_token",
    });
    return {
      ok: false,
      error: "Could not prepare image upload right now. Please try again.",
    };
  }

  return {
    ok: true,
    data: {
      storagePath: uploadData.path,
      signedUrl: uploadData.signedUrl,
      token: uploadData.token,
      mimeType,
      maxBytes: MAX_MESSAGE_IMAGE_BYTES,
    },
  };
}

/**
 * Optional pre-send verification step for composer previews. Verifies active
 * send permissions (membership, non-blocked, non-suspended), runs 16-byte
 * magic-byte and size checks, and deletes confirmed invalid objects immediately.
 * Note: `sendMessageAction` ALWAYS re-verifies every attachment server-side
 * before calling the atomic RPC so clients cannot bypass inspection.
 */
export async function verifyUploadedMessageAttachmentAction(
  input: unknown
): Promise<ActionResult<VerifiedAttachmentPreview>> {
  const auth = await requireMessagingUser();
  if (!auth.ok) return auth;

  const parsed = verifyMessageAttachmentSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid attachment verification payload." };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "messaging:attachment_verify",
    limit: 40,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many attachment verification requests. Please pause briefly.",
    };
  }

  // L-4: Enforce active send permissions (including suspension) before preview signing
  const { data: canSend, error: canSendError } = await auth.supabase.rpc(
    "can_send_in_conversation",
    { p_conversation_id: parsed.data.conversationId }
  );
  if (canSendError || canSend !== true) {
    return {
      ok: false,
      error: "You cannot attach images to this conversation.",
    };
  }

  const verified = await verifyUploadedMessageAttachment({
    supabase: auth.supabase,
    conversationId: parsed.data.conversationId,
    uploaderId: auth.user.id,
    storagePath: parsed.data.storagePath,
  });

  if (!verified.ok) {
    return { ok: false, error: verified.error };
  }

  const { data: signed } = await auth.supabase.storage
    .from(MESSAGE_ATTACHMENTS_BUCKET)
    .createSignedUrl(
      verified.value.storagePath,
      MESSAGE_ATTACHMENT_SIGNED_URL_TTL_SECONDS
    );

  return {
    ok: true,
    data: {
      storagePath: verified.value.storagePath,
      mimeType: verified.value.detectedMime,
      byteSize: verified.value.byteSize,
      signedUrl: signed?.signedUrl ?? null,
    },
  };
}

/**
 * Safely deletes abandoned draft uploads in `message-attachments` without ever
 * removing objects already referenced by a sent message.
 */
export async function cleanupOrphanMessageAttachmentsAction(
  input: unknown
): Promise<ActionResult<null>> {
  const auth = await requireMessagingUser();
  if (!auth.ok) return auth;

  const rl = await rateLimit(auth.user.id, {
    namespace: "messaging:cleanup_orphans",
    limit: 30,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many cleanup requests. Please pause briefly.",
    };
  }

  const parsed = cleanupOrphanAttachmentsSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid attachment cleanup parameters." };
  }

  const { conversationId, storagePaths } = parsed.data;
  const ownedPaths = Array.from(
    new Set(
      storagePaths
        .filter((p) =>
          isOwnedMessageAttachmentPath(conversationId, auth.user.id, p)
        )
        .slice(0, MAX_MESSAGE_ATTACHMENTS * 2)
    )
  );

  if (ownedPaths.length === 0) {
    return { ok: true, data: null };
  }

  const { data: attachedRows, error: lookupError } = await auth.supabase
    .from("message_attachments")
    .select("storage_path")
    .eq("uploader_id", auth.user.id)
    .in("storage_path", ownedPaths);

  if (lookupError) {
    logger.warn("messaging.orphan_cleanup_lookup_failed", {
      userId: auth.user.id,
      conversationId,
      code: lookupError.code,
    });
    return { ok: false, error: "Could not verify unattached media files." };
  }

  const attachedSet = new Set((attachedRows ?? []).map((r) => r.storage_path));
  const orphanPaths = ownedPaths.filter((p) => !attachedSet.has(p));

  if (orphanPaths.length > 0) {
    const { error: removeError } = await auth.supabase.storage
      .from(MESSAGE_ATTACHMENTS_BUCKET)
      .remove(orphanPaths);
    if (removeError) {
      logger.warn("messaging.orphan_cleanup_remove_failed", {
        userId: auth.user.id,
        conversationId,
        message: removeError.message,
      });
    }
  }

  return { ok: true, data: null };
}

/**
 * Sends a direct message with optional verified image attachments (up to 4)
 * inside a single atomic PostgreSQL transaction via `send_message_with_attachments`.
 *
 * Security invariants:
 * - `sender_id` and `uploader_id` are ALWAYS derived from `auth.uid()` in SQL.
 * - Every attached object undergoes server-side 16-byte magic-byte, extension,
 *   and size (<= 8 MB) verification BEFORE calling the RPC; ALL confirmed
 *   invalid objects in the batch are deleted immediately from Storage.
 * - Client-supplied MIME types and byte sizes are ignored in favor of server-
 *   detected values.
 * - Message + attachment metadata insert atomically in ONE database transaction
 *   under caller RLS (SECURITY INVOKER), so any failure rolls back messages,
 *   unread counters, previews, and notifications completely.
 */
export async function sendMessageAction(
  input: unknown
): Promise<ActionResult<{ message: MessageItem }>> {
  const auth = await requireMessagingUser();
  if (!auth.ok) return auth;

  const parsed = sendMessageSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please fix your message before sending.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "messaging:send_message",
    limit: 60,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "You are sending messages too quickly. Please pause briefly.",
    };
  }

  const { conversationId, body, attachments, pitchId } = parsed.data;

  // Verify every uploaded attachment server-side (16-byte magic bytes + size <= 8 MB)
  // BEFORE invoking the atomic RPC. Inspect the full batch so every confirmed-invalid
  // uploaded object is deleted immediately rather than stopping on the first failure (L-4).
  const verifiedAttachments: Array<
    VerifiedUploadedAttachment & {
      width: number | null;
      height: number | null;
    }
  > = [];
  let firstVerificationError: string | null = null;

  for (const att of attachments) {
    const verification = await verifyUploadedMessageAttachment({
      supabase: auth.supabase,
      conversationId,
      uploaderId: auth.user.id,
      storagePath: att.storagePath,
    });
    if (!verification.ok) {
      if (!firstVerificationError) {
        firstVerificationError = verification.error;
      }
      continue;
    }
    verifiedAttachments.push({
      ...verification.value,
      width: att.width ?? null,
      height: att.height ?? null,
    });
  }

  if (firstVerificationError) {
    return { ok: false, error: firstVerificationError };
  }

  // M-1: Single atomic PostgreSQL transaction via SECURITY INVOKER RPC
  const rpcAttachments = verifiedAttachments.map((att) => ({
    storage_path: att.storagePath,
    mime_type: att.detectedMime,
    byte_size: att.byteSize,
    width: att.width,
    height: att.height,
  }));

  const { data: rpcRows, error: sendError } = await auth.supabase.rpc(
    "send_message_with_attachments",
    {
      p_conversation_id: conversationId,
      p_body: body,
      p_pitch_id: pitchId ?? null,
      p_attachments: rpcAttachments,
    }
  );

  const insertedMessage = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;

  if (sendError || !insertedMessage) {
    logger.warn("messaging.send_message_failed", {
      userId: auth.user.id,
      conversationId,
      code: sendError?.code,
    });
    return {
      ok: false,
      error: mapDatabaseActionError(
        sendError,
        "Could not send message right now."
      ),
    };
  }

  const [hydrated] = await hydrateMessagesWithAttachments(
    auth.supabase,
    [insertedMessage],
    auth.user.id
  );

  if (!hydrated) {
    return { ok: false, error: "Message was sent but could not be loaded." };
  }

  revalidateMessagingViews(conversationId);
  return { ok: true, data: { message: hydrated } };
}

export async function editMessageAction(
  input: unknown
): Promise<ActionResult<{ message: MessageItem }>> {
  const auth = await requireMessagingUser();
  if (!auth.ok) return auth;

  const parsed = editMessageSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please enter a valid message.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "messaging:edit_message",
    limit: 40,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many message edits. Please pause briefly.",
    };
  }

  const { messageId, body } = parsed.data;

  // `messages_update_own` RLS + `handle_message_before_write` trigger enforce
  // ownership, non-deleted, non-blocked, non-suspended, and set `edited_at = NOW()`.
  const { data: updated, error } = await auth.supabase
    .from("messages")
    .update({ body })
    .eq("id", messageId)
    .eq("sender_id", auth.user.id)
    .is("deleted_at", null)
    .select("*")
    .maybeSingle();

  if (error) {
    logger.warn("messaging.edit_message_failed", {
      userId: auth.user.id,
      messageId,
      code: error.code,
    });
    return {
      ok: false,
      error: mapDatabaseActionError(
        error,
        "You can no longer edit this message."
      ),
    };
  }

  if (!updated) {
    return {
      ok: false,
      error: "Message could not be edited. It may have been deleted or access has changed.",
    };
  }

  const [hydrated] = await hydrateMessagesWithAttachments(
    auth.supabase,
    [updated],
    auth.user.id
  );

  if (!hydrated) {
    return { ok: false, error: "Message was updated but could not be loaded." };
  }

  revalidateMessagingViews(updated.conversation_id);
  return { ok: true, data: { message: hydrated } };
}

/**
 * Soft-deletes the caller's own message. The database trigger scrubs `body = ''`,
 * sets `has_attachment = false`, deletes `message_attachments` rows, updates
 * `conversations.last_message_preview`, and updates unread notifications.
 * Detached private storage objects are then cleaned up under uploader ownership.
 */
export async function deleteMessageAction(
  input: unknown
): Promise<
  ActionResult<{ messageId: string; conversationId: string; deletedAt: string }>
> {
  const auth = await requireMessagingUser();
  if (!auth.ok) return auth;

  const parsed = deleteMessageSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid message identifier." };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "messaging:delete_message",
    limit: 30,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many message deletions. Please pause briefly.",
    };
  }

  const { messageId } = parsed.data;

  // Collect owned attachment paths before soft-delete trigger detaches DB rows
  const { data: existingAttachments } = await auth.supabase
    .from("message_attachments")
    .select("storage_path, conversation_id")
    .eq("message_id", messageId)
    .eq("uploader_id", auth.user.id);

  const { data: deleted, error } = await auth.supabase
    .from("messages")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", messageId)
    .eq("sender_id", auth.user.id)
    .is("deleted_at", null)
    .select("id, conversation_id, deleted_at")
    .maybeSingle();

  if (error) {
    logger.warn("messaging.delete_message_failed", {
      userId: auth.user.id,
      messageId,
      code: error.code,
    });
    return {
      ok: false,
      error: mapDatabaseActionError(error, "Could not delete this message."),
    };
  }

  if (!deleted || !deleted.deleted_at) {
    return {
      ok: false,
      error: "Message could not be deleted or was already removed.",
    };
  }

  const pathsToRemove = (existingAttachments ?? [])
    .map((a) => a.storage_path)
    .filter((p) =>
      isOwnedMessageAttachmentPath(deleted.conversation_id, auth.user.id, p)
    );

  if (pathsToRemove.length > 0) {
    const { error: removeError } = await auth.supabase.storage
      .from(MESSAGE_ATTACHMENTS_BUCKET)
      .remove(pathsToRemove);
    if (removeError) {
      logger.warn("messaging.delete_message_storage_cleanup_failed", {
        userId: auth.user.id,
        messageId,
        conversationId: deleted.conversation_id,
        message: removeError.message,
      });
    }
  }

  revalidateMessagingViews(deleted.conversation_id);
  return {
    ok: true,
    data: {
      messageId: deleted.id,
      conversationId: deleted.conversation_id,
      deletedAt: deleted.deleted_at,
    },
  };
}

/**
 * Marks a conversation read via `public.mark_conversation_read()`, updating
 * `conversation_read_receipts`, zeroing `unread_count`, clearing coalesced
 * unread `new_message` notifications, and returning the updated total unread count.
 */
export async function markConversationReadAction(
  input: unknown
): Promise<ActionResult<{ conversationId: string; totalUnreadCount: number }>> {
  const auth = await requireMessagingUser();
  if (!auth.ok) return auth;

  const rl = await rateLimit(auth.user.id, {
    namespace: "messaging:mark_read",
    limit: 90,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many read-status updates. Please pause briefly.",
    };
  }

  const parsed = markConversationReadSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid conversation identifier." };
  }

  const { conversationId } = parsed.data;
  const { data: totalUnread, error } = await auth.supabase.rpc(
    "mark_conversation_read",
    { p_conversation_id: conversationId }
  );

  if (error) {
    logger.warn("messaging.mark_read_failed", {
      userId: auth.user.id,
      conversationId,
      code: error.code,
    });
    return {
      ok: false,
      error: mapDatabaseActionError(
        error,
        "Could not update read status for this conversation."
      ),
    };
  }

  revalidateMessagingViews(conversationId);
  return {
    ok: true,
    data: {
      conversationId,
      totalUnreadCount: typeof totalUnread === "number" ? Math.max(0, totalUnread) : 0,
    },
  };
}

/**
 * Updates private per-user conversation preferences (`muted_until`, `archived_at`)
 * on `public.conversation_participants` for the authenticated user ONLY.
 */
export async function updateConversationPreferencesAction(
  input: unknown
): Promise<
  ActionResult<{
    conversationId: string;
    mutedUntil: string | null;
    archivedAt: string | null;
  }>
> {
  const auth = await requireMessagingUser();
  if (!auth.ok) return auth;

  const rl = await rateLimit(auth.user.id, {
    namespace: "messaging:update_preferences",
    limit: 30,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many preference updates. Please pause briefly.",
    };
  }

  const parsed = updateConversationPreferencesSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Invalid conversation preference update.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const { conversationId, mutedUntil, archived } = parsed.data;
  const updatePayload: Database["public"]["Tables"]["conversation_participants"]["Update"] =
    {};

  if (mutedUntil !== undefined) {
    updatePayload.muted_until = mutedUntil;
  }
  if (archived !== undefined) {
    updatePayload.archived_at = archived ? new Date().toISOString() : null;
  }

  const { data: updated, error } = await auth.supabase
    .from("conversation_participants")
    .update(updatePayload)
    .eq("conversation_id", conversationId)
    .eq("user_id", auth.user.id)
    .select("conversation_id, muted_until, archived_at")
    .maybeSingle();

  if (error) {
    logger.warn("messaging.update_preferences_failed", {
      userId: auth.user.id,
      conversationId,
      code: error.code,
    });
    return {
      ok: false,
      error: mapDatabaseActionError(
        error,
        "Could not update conversation preferences."
      ),
    };
  }

  if (!updated) {
    return {
      ok: false,
      error: "Conversation not found or no longer accessible.",
    };
  }

  revalidateMessagingViews(conversationId);
  return {
    ok: true,
    data: {
      conversationId: updated.conversation_id,
      mutedUntil: updated.muted_until,
      archivedAt: updated.archived_at,
    },
  };
}
