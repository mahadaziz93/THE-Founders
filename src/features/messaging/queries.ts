import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isMissingSchemaError } from "@/lib/supabase/errors";
import { isSupabaseConfigured } from "@/lib/env";
import {
  AVATAR_BUCKET,
  getPublicStorageUrl,
  type AllowedImageMime,
} from "@/lib/supabase/storage";
import type {
  MessageAttachmentRow,
  MessageRow,
  UserRoleEnum,
} from "@/types/database.types";
import { signMessageAttachmentPaths } from "./attachments";
import {
  decodeConversationCursor,
  decodeMessageCursor,
  encodeConversationCursor,
  encodeMessageCursor,
  uuidSchema,
} from "./schemas";
import type {
  ConversationDetail,
  ConversationListItem,
  ConversationPartnerSummary,
  ConversationsPageResult,
  MessageAttachmentItem,
  MessageItem,
  MessagesPageResult,
} from "./types";

type SupabaseClientType = Awaited<ReturnType<typeof createSupabaseServerClient>>;

function isCurrentlyMuted(mutedUntil: string | null): boolean {
  if (!mutedUntil) return false;
  const ts = Date.parse(mutedUntil);
  return Number.isFinite(ts) && ts > Date.now();
}

function toPartnerSummary(row: {
  id: string;
  username: string;
  full_name: string;
  headline: string | null;
  avatar_path: string | null;
  primary_role: UserRoleEnum;
  is_verified: boolean;
}): ConversationPartnerSummary {
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name || `@${row.username}`,
    headline: row.headline,
    avatarUrl: getPublicStorageUrl(AVATAR_BUCKET, row.avatar_path),
    primaryRole: row.primary_role,
    isVerified: row.is_verified,
  };
}

function fallbackPartnerSummary(partnerId: string): ConversationPartnerSummary {
  return {
    id: partnerId,
    username: "founder",
    fullName: "Founder",
    headline: null,
    avatarUrl: null,
    primaryRole: "founder",
    isVerified: false,
  };
}

function toAllowedMime(mime: string): AllowedImageMime {
  if (mime === "image/png" || mime === "image/webp") return mime;
  return "image/jpeg";
}

function mapAttachmentRow(
  row: MessageAttachmentRow,
  signedUrl: string | null
): MessageAttachmentItem {
  return {
    id: row.id,
    messageId: row.message_id,
    storagePath: row.storage_path,
    signedUrl,
    mimeType: toAllowedMime(row.mime_type),
    byteSize: row.byte_size,
    width: row.width,
    height: row.height,
    sortOrder: row.sort_order,
  };
}

function mapMessageRow(
  row: MessageRow,
  viewerId: string,
  attachments: MessageAttachmentItem[]
): MessageItem {
  const isDeleted = row.deleted_at !== null;
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    isOwn: row.sender_id === viewerId,
    body: isDeleted ? "" : row.body,
    hasAttachment: isDeleted ? false : row.has_attachment || attachments.length > 0,
    attachments: isDeleted ? [] : attachments,
    pitchId: isDeleted ? null : row.pitch_id,
    editedAt: row.edited_at,
    deletedAt: row.deleted_at,
    isDeleted,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Returns total unread direct messages across non-archived, non-blocked threads
 * strictly under caller RLS (`public.get_unread_messages_count`).
 */
export async function getUnreadMessagesCount(
  viewerId: string | null
): Promise<number> {
  if (!isSupabaseConfigured() || !viewerId) return 0;

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("get_unread_messages_count");
  if (error || isMissingSchemaError(error) || typeof data !== "number") {
    return 0;
  }
  return Math.max(0, data);
}

/**
 * Keyset-paginated inbox conversations list with zero-N+1 partner hydration,
 * unread counters, and separated peer read receipts (`public.get_my_conversations`).
 */
export async function getMyConversations(
  viewerId: string | null,
  options: { cursor?: string | null; limit?: number } = {}
): Promise<ConversationsPageResult> {
  if (!isSupabaseConfigured() || !viewerId) {
    return {
      schemaReady: isSupabaseConfigured(),
      items: [],
      hasMore: false,
      nextCursor: null,
      totalUnreadCount: 0,
    };
  }

  const safeLimit = Math.min(Math.max(Math.trunc(options.limit ?? 20) || 20, 1), 50);
  const decodedCursor = options.cursor
    ? decodeConversationCursor(options.cursor)
    : null;

  if (options.cursor && !decodedCursor) {
    const totalUnreadCount = await getUnreadMessagesCount(viewerId);
    return {
      schemaReady: true,
      items: [],
      hasMore: false,
      nextCursor: null,
      totalUnreadCount,
    };
  }

  const supabase = await createSupabaseServerClient();

  const [listRes, unreadRes] = await Promise.all([
    supabase.rpc("get_my_conversations", {
      p_cursor_at: decodedCursor?.sortAt ?? null,
      p_cursor_id: decodedCursor?.id ?? null,
      p_limit: safeLimit + 1,
    }),
    supabase.rpc("get_unread_messages_count"),
  ]);

  if (isMissingSchemaError(listRes.error) || isMissingSchemaError(unreadRes.error)) {
    return {
      schemaReady: false,
      items: [],
      hasMore: false,
      nextCursor: null,
      totalUnreadCount: 0,
    };
  }

  const totalUnreadCount =
    unreadRes.error || typeof unreadRes.data !== "number"
      ? 0
      : Math.max(0, unreadRes.data);

  if (listRes.error) {
    return {
      schemaReady: true,
      items: [],
      hasMore: false,
      nextCursor: null,
      totalUnreadCount,
    };
  }

  const rawRows = listRes.data ?? [];
  const hasMore = rawRows.length > safeLimit;
  const pageRows = hasMore ? rawRows.slice(0, safeLimit) : rawRows;
  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor =
    hasMore && lastRow
      ? encodeConversationCursor({
          sortAt: lastRow.sort_at,
          id: lastRow.conversation_id,
        })
      : null;

  const partnerIds = Array.from(new Set(pageRows.map((r) => r.partner_id)));
  const partnerMap = new Map<string, ConversationPartnerSummary>();

  if (partnerIds.length > 0) {
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id, username, full_name, headline, avatar_path, primary_role, is_verified")
      .in("id", partnerIds);

    for (const profile of profiles ?? []) {
      partnerMap.set(profile.id, toPartnerSummary(profile));
    }
  }

  const items: ConversationListItem[] = pageRows.map((row) => ({
    conversationId: row.conversation_id,
    partner:
      partnerMap.get(row.partner_id) ?? fallbackPartnerSummary(row.partner_id),
    lastMessageId: row.last_message_id,
    lastMessageAt: row.last_message_at,
    lastMessagePreview: row.last_message_preview,
    lastMessageSenderId: row.last_message_sender_id,
    myUnreadCount: row.my_unread_count,
    myLastReadAt: row.my_last_read_at,
    myMutedUntil: row.my_muted_until,
    isMuted: isCurrentlyMuted(row.my_muted_until),
    partnerLastReadAt: row.partner_last_read_at,
    partnerLastReadMessageId: row.partner_last_read_message_id,
    sortAt: row.sort_at,
    createdAt: row.created_at,
  }));

  return {
    schemaReady: true,
    items,
    hasMore,
    nextCursor,
    totalUnreadCount,
  };
}

/**
 * Fetches a single authorized conversation header with own private settings
 * (muted/archived/unread) and separated peer read receipts. Returns null if the
 * conversation does not exist, viewer is not a member, or either party blocked.
 */
export async function getConversationDetail(
  viewerId: string | null,
  conversationId: string
): Promise<ConversationDetail | null> {
  if (!isSupabaseConfigured() || !viewerId) return null;
  if (!uuidSchema.safeParse(conversationId).success) return null;

  const supabase = await createSupabaseServerClient();

  const [convRes, myPartRes, receiptsRes, canSendRes] = await Promise.all([
    supabase
      .from("conversations")
      .select("id, direct_user_low, direct_user_high, created_at")
      .eq("id", conversationId)
      .maybeSingle(),
    supabase
      .from("conversation_participants")
      .select("unread_count, muted_until, archived_at")
      .eq("conversation_id", conversationId)
      .eq("user_id", viewerId)
      .maybeSingle(),
    supabase
      .from("conversation_read_receipts")
      .select("user_id, last_read_at, last_read_message_id")
      .eq("conversation_id", conversationId),
    supabase.rpc("can_send_in_conversation", {
      p_conversation_id: conversationId,
    }),
  ]);

  if (convRes.error || !convRes.data || myPartRes.error || !myPartRes.data) {
    return null;
  }

  const conv = convRes.data;
  const partnerId =
    conv.direct_user_low === viewerId
      ? conv.direct_user_high
      : conv.direct_user_low;

  const { data: partnerProfile } = await supabase
    .from("profiles")
    .select("id, username, full_name, headline, avatar_path, primary_role, is_verified")
    .eq("id", partnerId)
    .maybeSingle();

  const receipts = receiptsRes.data ?? [];
  const myReceipt = receipts.find((r) => r.user_id === viewerId) ?? null;
  const partnerReceipt = receipts.find((r) => r.user_id === partnerId) ?? null;

  // L-2: Derived authoritatively from public.can_send_in_conversation() so
  // partner suspension is accurately reflected even when profiles RLS hides it.
  const canSend = !canSendRes.error && canSendRes.data === true;

  return {
    conversationId: conv.id,
    partner: partnerProfile
      ? toPartnerSummary(partnerProfile)
      : fallbackPartnerSummary(partnerId),
    myUnreadCount: myPartRes.data.unread_count,
    myMutedUntil: myPartRes.data.muted_until,
    isMuted: isCurrentlyMuted(myPartRes.data.muted_until),
    myArchivedAt: myPartRes.data.archived_at,
    myLastReadAt: myReceipt?.last_read_at ?? null,
    partnerLastReadAt: partnerReceipt?.last_read_at ?? null,
    partnerLastReadMessageId: partnerReceipt?.last_read_message_id ?? null,
    canSend,
    createdAt: conv.created_at,
  };
}

/**
 * Hydrates attachments and short-lived signed URLs for a batch of messages in a
 * single DB query and a single batched Storage signing request (zero N+1).
 */
export async function hydrateMessagesWithAttachments(
  supabase: SupabaseClientType,
  rawMessages: MessageRow[],
  viewerId: string
): Promise<MessageItem[]> {
  if (rawMessages.length === 0) return [];

  const attachableIds = rawMessages
    .filter((m) => m.has_attachment && m.deleted_at === null)
    .map((m) => m.id);

  const attachmentsByMsg = new Map<string, MessageAttachmentItem[]>();

  if (attachableIds.length > 0) {
    const { data: rawAttachments } = await supabase
      .from("message_attachments")
      .select("*")
      .in("message_id", attachableIds)
      .order("sort_order", { ascending: true });

    const rows = rawAttachments ?? [];
    if (rows.length > 0) {
      const signedMap = await signMessageAttachmentPaths(
        supabase,
        rows.map((r) => r.storage_path)
      );

      for (const att of rows) {
        const list = attachmentsByMsg.get(att.message_id) ?? [];
        list.push(mapAttachmentRow(att, signedMap.get(att.storage_path) ?? null));
        attachmentsByMsg.set(att.message_id, list);
      }
    }
  }

  return rawMessages.map((msg) =>
    mapMessageRow(msg, viewerId, attachmentsByMsg.get(msg.id) ?? [])
  );
}

/**
 * Cursor-based keyset pagination for conversation messages.
 *
 * Queries newest-first (`created_at DESC, id DESC`) using `(created_at, id)`
 * keyset cursor so `nextCursor` always points to the oldest message in this page
 * (for loading older history). Returned `items` are ordered chronologically
 * ascending (`oldest -> newest`) for direct chat thread rendering.
 */
export async function getConversationMessages(
  viewerId: string | null,
  conversationId: string,
  options: { cursor?: string | null; limit?: number } = {}
): Promise<MessagesPageResult> {
  if (!isSupabaseConfigured() || !viewerId) {
    return {
      schemaReady: isSupabaseConfigured(),
      items: [],
      hasMore: false,
      nextCursor: null,
    };
  }

  if (!uuidSchema.safeParse(conversationId).success) {
    return {
      schemaReady: true,
      items: [],
      hasMore: false,
      nextCursor: null,
    };
  }

  const safeLimit = Math.min(Math.max(Math.trunc(options.limit ?? 30) || 30, 1), 50);
  const decodedCursor = options.cursor
    ? decodeMessageCursor(options.cursor)
    : null;

  if (options.cursor && !decodedCursor) {
    return {
      schemaReady: true,
      items: [],
      hasMore: false,
      nextCursor: null,
    };
  }

  const supabase = await createSupabaseServerClient();

  let query = supabase
    .from("messages")
    .select("*")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(safeLimit + 1);

  if (decodedCursor) {
    query = query.or(
      `created_at.lt."${decodedCursor.createdAt}",and(created_at.eq."${decodedCursor.createdAt}",id.lt."${decodedCursor.id}")`
    );
  }

  const { data, error } = await query;

  if (isMissingSchemaError(error)) {
    return {
      schemaReady: false,
      items: [],
      hasMore: false,
      nextCursor: null,
    };
  }

  if (error) {
    return {
      schemaReady: true,
      items: [],
      hasMore: false,
      nextCursor: null,
    };
  }

  const rawRows = data ?? [];
  const hasMore = rawRows.length > safeLimit;
  const pageDesc = hasMore ? rawRows.slice(0, safeLimit) : rawRows;
  const oldestInPage = pageDesc[pageDesc.length - 1];
  const nextCursor =
    hasMore && oldestInPage
      ? encodeMessageCursor({
          createdAt: oldestInPage.created_at,
          id: oldestInPage.id,
        })
      : null;

  const hydratedDesc = await hydrateMessagesWithAttachments(
    supabase,
    pageDesc,
    viewerId
  );

  return {
    schemaReady: true,
    items: hydratedDesc.reverse(),
    hasMore,
    nextCursor,
  };
}

/**
 * Fetches and hydrates a single message (including fresh short-lived signed URLs
 * for its attachments) under caller RLS. Used after Realtime delivers an INSERT
 * with `has_attachment === true`.
 */
export async function getHydratedMessageById(
  viewerId: string | null,
  conversationId: string,
  messageId: string
): Promise<MessageItem | null> {
  if (!isSupabaseConfigured() || !viewerId) return null;
  if (
    !uuidSchema.safeParse(conversationId).success ||
    !uuidSchema.safeParse(messageId).success
  ) {
    return null;
  }

  const supabase = await createSupabaseServerClient();
  const { data: msg, error } = await supabase
    .from("messages")
    .select("*")
    .eq("id", messageId)
    .eq("conversation_id", conversationId)
    .maybeSingle();

  if (error || !msg) return null;

  const [hydrated] = await hydrateMessagesWithAttachments(
    supabase,
    [msg],
    viewerId
  );
  return hydrated ?? null;
}

/**
 * Looks up an existing non-blocked canonical 1:1 conversation between the
 * authenticated viewer and `targetUserId` strictly under caller RLS
 * (`conversations_select_member`). Returns null if none exists, viewer is not a
 * member, or a block exists.
 */
export async function findDirectConversationIdWithUser(
  viewerId: string | null,
  targetUserId: string
): Promise<string | null> {
  if (!isSupabaseConfigured() || !viewerId || viewerId === targetUserId) {
    return null;
  }
  if (
    !uuidSchema.safeParse(viewerId).success ||
    !uuidSchema.safeParse(targetUserId).success
  ) {
    return null;
  }

  const [low, high] =
    viewerId.toLowerCase() < targetUserId.toLowerCase()
      ? [viewerId.toLowerCase(), targetUserId.toLowerCase()]
      : [targetUserId.toLowerCase(), viewerId.toLowerCase()];

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("conversations")
    .select("id")
    .eq("type", "direct")
    .eq("direct_user_low", low)
    .eq("direct_user_high", high)
    .maybeSingle();

  if (error || isMissingSchemaError(error) || !data?.id) {
    return null;
  }
  return data.id;
}
