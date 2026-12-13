"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { buildPrivateConversationTopic } from "@/lib/supabase/storage";
import { typingBroadcastPayloadSchema, uuidSchema } from "./schemas";
import type {
  ConversationRealtimeHandle,
  InboxRealtimeHandle,
  MessageItem,
  RealtimeChannelStatus,
  RealtimeInboxEvent,
  RealtimeMessageEvent,
  RealtimeReadReceiptEvent,
  RealtimeTypingEvent,
} from "./types";

export const TYPING_THROTTLE_MS = 2000;
export const TYPING_EXPIRE_MS = 4500;
export const TYPING_BROADCAST_EVENT = "typing" as const;

type BrowserSupabaseClient = ReturnType<typeof createSupabaseBrowserClient>;

export interface ConversationRealtimeOptions {
  conversationId: string;
  currentUserId: string;
  /** Optional dependency injection for unit testing */
  client?: BrowserSupabaseClient;
  /** Track presence inside THIS private conversation channel only (default: true) */
  trackPresence?: boolean;
  onMessage?: (event: RealtimeMessageEvent) => void;
  onReadReceipt?: (event: RealtimeReadReceiptEvent) => void;
  onTypingChange?: (event: RealtimeTypingEvent) => void;
  onPeerPresenceChange?: (isPeerActive: boolean) => void;
  onStatusChange?: (status: RealtimeChannelStatus, error?: Error) => void;
}

export interface InboxRealtimeOptions {
  currentUserId: string;
  /** Optional dependency injection for unit testing */
  client?: BrowserSupabaseClient;
  onInboxChange?: (event: RealtimeInboxEvent) => void;
  onStatusChange?: (status: RealtimeChannelStatus, error?: Error) => void;
}

/**
 * Builds the single-user inbox Postgres Changes channel name (`inbox:<uuid>`).
 * Used strictly for own-row Postgres Changes (`conversation_participants` and
 * `notifications`); never carries Broadcast or Presence.
 */
export function buildUserInboxTopic(userId: string): string {
  const normalized = userId.toLowerCase();
  if (!uuidSchema.safeParse(normalized).success) {
    throw new Error("Invalid user ID for inbox Realtime subscription.");
  }
  return `inbox:${normalized}`;
}

function normalizeStatus(status: string): RealtimeChannelStatus {
  if (
    status === "SUBSCRIBED" ||
    status === "CHANNEL_ERROR" ||
    status === "TIMED_OUT" ||
    status === "CLOSED"
  ) {
    return status;
  }
  return "CHANNEL_ERROR";
}

function parseRealtimeMessageRow(
  raw: Record<string, unknown>,
  viewerId: string
): MessageItem | null {
  if (
    typeof raw.id !== "string" ||
    typeof raw.conversation_id !== "string" ||
    typeof raw.sender_id !== "string" ||
    typeof raw.created_at !== "string"
  ) {
    return null;
  }

  const deletedAt = typeof raw.deleted_at === "string" ? raw.deleted_at : null;
  const isDeleted = deletedAt !== null;
  const body = isDeleted ? "" : typeof raw.body === "string" ? raw.body : "";
  const hasAttachment = isDeleted ? false : Boolean(raw.has_attachment);

  return {
    id: raw.id,
    conversationId: raw.conversation_id,
    senderId: raw.sender_id,
    isOwn: raw.sender_id.toLowerCase() === viewerId.toLowerCase(),
    body,
    hasAttachment,
    attachments: [],
    pitchId: isDeleted
      ? null
      : typeof raw.pitch_id === "string"
        ? raw.pitch_id
        : null,
    editedAt: typeof raw.edited_at === "string" ? raw.edited_at : null,
    deletedAt,
    isDeleted,
    createdAt: raw.created_at,
    updatedAt:
      typeof raw.updated_at === "string" ? raw.updated_at : raw.created_at,
  };
}

function parseRealtimeReadReceiptRow(
  raw: Record<string, unknown>
): RealtimeReadReceiptEvent | null {
  if (
    typeof raw.conversation_id !== "string" ||
    typeof raw.user_id !== "string" ||
    typeof raw.updated_at !== "string"
  ) {
    return null;
  }

  return {
    conversationId: raw.conversation_id,
    userId: raw.user_id,
    lastReadAt: typeof raw.last_read_at === "string" ? raw.last_read_at : null,
    lastReadMessageId:
      typeof raw.last_read_message_id === "string"
        ? raw.last_read_message_id
        : null,
    updatedAt: raw.updated_at,
  };
}

/**
 * Subscribes to a strictly private, conversation-scoped Realtime channel
 * (`conversation:<uuid>` with `{ config: { private: true } }`) authorized by
 * `realtime.messages` RLS (`private.can_access_conversation_topic`).
 *
 * Delivers:
 * - Realtime message INSERT/UPDATE (edits & soft-delete tombstones)
 * - Realtime peer read-receipt updates (`conversation_read_receipts`)
 * - Private Broadcast typing indicators (`event: "typing"`) with throttle & expiry
 * - Conversation-scoped Presence (strictly between this conversation's 2 members)
 *
 * Never subscribes to any global presence channel.
 */
export async function subscribeToConversationRealtime(
  options: ConversationRealtimeOptions
): Promise<ConversationRealtimeHandle> {
  const normalizedConvId = options.conversationId.toLowerCase();
  const normalizedUserId = options.currentUserId.toLowerCase();

  if (!uuidSchema.safeParse(normalizedUserId).success) {
    throw new Error("Invalid current user ID for conversation Realtime.");
  }

  // Enforces strict `conversation:<uuid>` format matching `0013` RLS regex
  const topic = buildPrivateConversationTopic(normalizedConvId);
  const client = options.client ?? createSupabaseBrowserClient();
  const trackPresence = options.trackPresence ?? true;

  // Ensure the Realtime WebSocket carries the authenticated user's JWT before
  // joining a private RLS-protected channel.
  await client.realtime.setAuth();

  let isClosed = false;
  let isSubscribed = false;
  let hasTrackedPresence = false;
  let localTypingActive = false;
  let lastTypingSentAt = 0;
  let lastPeerPresence: boolean | null = null;
  let remoteTypingTimer: ReturnType<typeof setTimeout> | null = null;

  const clearRemoteTypingTimer = () => {
    if (remoteTypingTimer) {
      clearTimeout(remoteTypingTimer);
      remoteTypingTimer = null;
    }
  };

  const channel: RealtimeChannel = client.channel(topic, {
    config: {
      private: true,
      broadcast: { self: false },
      presence: { key: normalizedUserId },
    },
  });

  const emitPeerPresence = () => {
    if (isClosed || !options.onPeerPresenceChange) return;
    const state = channel.presenceState();
    const isPeerActive = Object.keys(state).some(
      (key) => key.toLowerCase() !== normalizedUserId
    );
    if (lastPeerPresence !== isPeerActive) {
      lastPeerPresence = isPeerActive;
      options.onPeerPresenceChange(isPeerActive);
    }
  };

  channel
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "messages",
        filter: `conversation_id=eq.${normalizedConvId}`,
      },
      (payload) => {
        if (isClosed || !options.onMessage) return;
        const message = parseRealtimeMessageRow(
          (payload.new ?? {}) as Record<string, unknown>,
          normalizedUserId
        );
        if (!message) return;
        options.onMessage({
          eventType: "INSERT",
          message,
          requiresAttachmentHydration:
            !message.isDeleted && message.hasAttachment,
        });
      }
    )
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "messages",
        filter: `conversation_id=eq.${normalizedConvId}`,
      },
      (payload) => {
        if (isClosed || !options.onMessage) return;
        const message = parseRealtimeMessageRow(
          (payload.new ?? {}) as Record<string, unknown>,
          normalizedUserId
        );
        if (!message) return;
        options.onMessage({
          eventType: "UPDATE",
          message,
          requiresAttachmentHydration:
            !message.isDeleted && message.hasAttachment,
        });
      }
    )
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "conversation_read_receipts",
        filter: `conversation_id=eq.${normalizedConvId}`,
      },
      (payload) => {
        if (isClosed || !options.onReadReceipt) return;
        const receipt = parseRealtimeReadReceiptRow(
          (payload.new ?? {}) as Record<string, unknown>
        );
        if (receipt) options.onReadReceipt(receipt);
      }
    )
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "conversation_read_receipts",
        filter: `conversation_id=eq.${normalizedConvId}`,
      },
      (payload) => {
        if (isClosed || !options.onReadReceipt) return;
        const receipt = parseRealtimeReadReceiptRow(
          (payload.new ?? {}) as Record<string, unknown>
        );
        if (receipt) options.onReadReceipt(receipt);
      }
    )
    .on("broadcast", { event: TYPING_BROADCAST_EVENT }, (envelope) => {
      if (isClosed || !options.onTypingChange) return;
      const parsed = typingBroadcastPayloadSchema.safeParse(envelope.payload);
      if (!parsed.success) return;

      const event = parsed.data;
      if (
        event.conversationId.toLowerCase() !== normalizedConvId ||
        event.userId.toLowerCase() === normalizedUserId
      ) {
        return;
      }

      clearRemoteTypingTimer();
      options.onTypingChange(event);

      if (event.isTyping) {
        remoteTypingTimer = setTimeout(() => {
          if (isClosed) return;
          options.onTypingChange?.({
            conversationId: event.conversationId,
            userId: event.userId,
            isTyping: false,
            sentAt: Date.now(),
          });
        }, TYPING_EXPIRE_MS);
      }
    })
    .on("presence", { event: "sync" }, emitPeerPresence)
    .on("presence", { event: "join" }, emitPeerPresence)
    .on("presence", { event: "leave" }, emitPeerPresence)
    .subscribe((status, err) => {
      if (isClosed) return;
      const normalized = normalizeStatus(status);
      isSubscribed = normalized === "SUBSCRIBED";

      // L-3: Reset presence tracking flag whenever the channel drops so a
      // subsequent reconnect (`SUBSCRIBED`) re-tracks conversation presence.
      if (!isSubscribed) {
        hasTrackedPresence = false;
      } else if (trackPresence && !hasTrackedPresence) {
        hasTrackedPresence = true;
        void channel.track({
          userId: normalizedUserId,
          activeAt: new Date().toISOString(),
        });
      }

      options.onStatusChange?.(normalized, err);
    });

  const sendTyping = async (isTyping: boolean): Promise<void> => {
    if (isClosed || !isSubscribed) return;

    const now = Date.now();
    if (isTyping) {
      if (localTypingActive && now - lastTypingSentAt < TYPING_THROTTLE_MS) {
        return;
      }
      localTypingActive = true;
      lastTypingSentAt = now;
    } else {
      if (!localTypingActive) return;
      localTypingActive = false;
      lastTypingSentAt = 0;
    }

    await channel.send({
      type: "broadcast",
      event: TYPING_BROADCAST_EVENT,
      payload: {
        conversationId: normalizedConvId,
        userId: normalizedUserId,
        isTyping,
        sentAt: now,
      },
    });
  };

  const unsubscribe = async (): Promise<void> => {
    if (isClosed) return;
    isClosed = true;
    clearRemoteTypingTimer();

    if (localTypingActive && isSubscribed) {
      localTypingActive = false;
      try {
        await channel.send({
          type: "broadcast",
          event: TYPING_BROADCAST_EVENT,
          payload: {
            conversationId: normalizedConvId,
            userId: normalizedUserId,
            isTyping: false,
            sentAt: Date.now(),
          },
        });
      } catch {
        // Ignore teardown send errors
      }
    }

    if (hasTrackedPresence) {
      hasTrackedPresence = false;
      try {
        await channel.untrack();
      } catch {
        // Ignore teardown untrack errors
      }
    }

    isSubscribed = false;
    await client.removeChannel(channel);
  };

  return { sendTyping, unsubscribe };
}

/**
 * Subscribes to own-user Postgres Changes (`INSERT` and `UPDATE` only) on
 * `public.conversation_participants` and `public.notifications` over a strictly
 * private channel (`inbox:<auth.uid()>` with `{ config: { private: true } }`).
 *
 * Security invariants:
 * - Private channel join is gated by `0013` `inbox_realtime_select_own`
 *   (`private.can_access_inbox_topic`) with NO INSERT policy (no client
 *   Broadcast or Presence allowed on inbox topics).
 * - Row visibility is independently enforced by PostgreSQL table RLS
 *   (`conv_participants_select_own` and `notifications_select_own`).
 * - Deliberately omits Postgres Changes `DELETE` subscriptions because Supabase
 *   Realtime bypasses RLS on `DELETE` and broadcasts primary-key columns to
 *   unfiltered subscribers. Notification dismissals update local UI through
 *   `deleteNotificationAction` responses and Next.js path revalidation.
 */
export async function subscribeToInboxRealtime(
  options: InboxRealtimeOptions
): Promise<InboxRealtimeHandle> {
  const normalizedUserId = options.currentUserId.toLowerCase();
  const topic = buildUserInboxTopic(normalizedUserId);
  const client = options.client ?? createSupabaseBrowserClient();

  await client.realtime.setAuth();

  let isClosed = false;
  const channel: RealtimeChannel = client.channel(topic, {
    config: {
      private: true,
    },
  });

  const handleParticipantWrite = (
    eventType: "INSERT" | "UPDATE",
    payload: { new?: unknown }
  ) => {
    if (isClosed || !options.onInboxChange) return;
    const row = (payload.new ?? {}) as Record<string, unknown>;
    options.onInboxChange({
      source: "conversation_participants",
      eventType,
      conversationId:
        typeof row.conversation_id === "string"
          ? row.conversation_id
          : undefined,
      unreadCount:
        typeof row.unread_count === "number" ? row.unread_count : undefined,
    });
  };

  const handleNotificationWrite = (
    eventType: "INSERT" | "UPDATE",
    payload: { new?: unknown }
  ) => {
    if (isClosed || !options.onInboxChange) return;
    const row = (payload.new ?? {}) as Record<string, unknown>;
    options.onInboxChange({
      source: "notifications",
      eventType,
      notificationId: typeof row.id === "string" ? row.id : undefined,
      notificationType: typeof row.type === "string" ? row.type : undefined,
    });
  };

  channel
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "conversation_participants",
        filter: `user_id=eq.${normalizedUserId}`,
      },
      (payload) => handleParticipantWrite("INSERT", payload)
    )
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "conversation_participants",
        filter: `user_id=eq.${normalizedUserId}`,
      },
      (payload) => handleParticipantWrite("UPDATE", payload)
    )
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "notifications",
        filter: `recipient_id=eq.${normalizedUserId}`,
      },
      (payload) => handleNotificationWrite("INSERT", payload)
    )
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "notifications",
        filter: `recipient_id=eq.${normalizedUserId}`,
      },
      (payload) => handleNotificationWrite("UPDATE", payload)
    )
    .subscribe((status, err) => {
      if (isClosed) return;
      options.onStatusChange?.(normalizeStatus(status), err);
    });

  const unsubscribe = async (): Promise<void> => {
    if (isClosed) return;
    isClosed = true;
    await client.removeChannel(channel);
  };

  return { unsubscribe };
}
