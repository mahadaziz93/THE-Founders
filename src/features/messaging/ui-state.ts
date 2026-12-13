import type { DmPolicyEnum } from "@/types/database.types";
import type { RelationshipState } from "@/features/network/types";
import type {
  ConversationListItem,
  MessageItem,
  RealtimeInboxEvent,
} from "./types";

export type DirectMessageEligibility =
  | "hidden"
  | "open"
  | "can_start"
  | "connections_only"
  | "disabled"
  | "unavailable";

export interface DirectMessageEligibilityInput {
  viewerId: string | null;
  viewerSuspendedUntil?: string | null;
  targetProfile: {
    id: string;
    dm_policy: DmPolicyEnum;
    suspended_until: string | null;
  };
  relationship: RelationshipState;
  existingConversationId: string | null;
}

export function isTimestampInFuture(
  iso: string | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!iso) return false;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) && parsed > nowMs;
}

/**
 * Pure UI helper determining which direct-message affordance to show on a user
 * profile. This is strictly a UX hint — `getOrCreateDirectConversationAction`
 * and PostgreSQL `private.can_initiate_dm` remain the sole security authority.
 */
export function getDirectMessageEligibility(
  input: DirectMessageEligibilityInput,
  nowMs: number = Date.now()
): DirectMessageEligibility {
  const {
    viewerId,
    viewerSuspendedUntil,
    targetProfile,
    relationship,
    existingConversationId,
  } = input;

  if (!viewerId || viewerId === targetProfile.id) {
    return "hidden";
  }

  if (
    isTimestampInFuture(viewerSuspendedUntil, nowMs) ||
    isTimestampInFuture(targetProfile.suspended_until, nowMs)
  ) {
    return "unavailable";
  }

  // Existing non-blocked canonical threads can be resumed even if dm_policy was later tightened
  if (existingConversationId) {
    return "open";
  }

  if (targetProfile.dm_policy === "everyone") {
    return "can_start";
  }

  if (targetProfile.dm_policy === "connections_only") {
    return relationship.connection?.status === "accepted"
      ? "can_start"
      : "connections_only";
  }

  return "disabled";
}

/**
 * Filters already-authorized inbox conversations safely on partner identity or
 * latest message preview. Never queries unauthorized conversations.
 */
export function filterConversations(
  items: ConversationListItem[],
  query: string,
  options: { unreadOnly?: boolean } = {}
): ConversationListItem[] {
  const normalized = query.trim().toLowerCase();
  return items.filter((item) => {
    if (options.unreadOnly && item.myUnreadCount <= 0) {
      return false;
    }
    if (!normalized) return true;
    const haystack = [
      item.partner.fullName,
      item.partner.username,
      item.partner.headline ?? "",
      item.lastMessagePreview ?? "",
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(normalized);
  });
}

function compareMessagesAsc(a: MessageItem, b: MessageItem): number {
  const timeDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (Number.isFinite(timeDiff) && timeDiff !== 0) {
    return timeDiff;
  }
  const isoDiff = a.createdAt.localeCompare(b.createdAt);
  if (isoDiff !== 0) return isoDiff;
  return a.id.localeCompare(b.id);
}

/**
 * Inserts or updates one or more messages in a chronological thread (`oldest -> newest`),
 * preserving already-hydrated attachments when an incoming Realtime row has not
 * yet hydrated signed URLs (unless the message was soft-deleted).
 */
export function mergeMessagesChronologically(
  existing: MessageItem[],
  incoming: MessageItem | MessageItem[]
): MessageItem[] {
  const incomingList = Array.isArray(incoming) ? incoming : [incoming];
  if (incomingList.length === 0) return existing;

  const byId = new Map<string, MessageItem>();
  for (const msg of existing) {
    byId.set(msg.id, msg);
  }

  for (const next of incomingList) {
    const prev = byId.get(next.id);
    if (!prev) {
      byId.set(next.id, next);
      continue;
    }

    const keepHydratedAttachments =
      !next.isDeleted &&
      next.hasAttachment &&
      next.attachments.length === 0 &&
      prev.attachments.length > 0;

    byId.set(next.id, {
      ...prev,
      ...next,
      attachments: next.isDeleted
        ? []
        : keepHydratedAttachments
          ? prev.attachments
          : next.attachments,
    });
  }

  return Array.from(byId.values()).sort(compareMessagesAsc);
}

/**
 * Prepends an older keyset page ahead of currently loaded messages while
 * deduplicating any overlapping rows and maintaining chronological order.
 */
export function prependOlderMessages(
  existing: MessageItem[],
  olderPage: MessageItem[]
): MessageItem[] {
  if (olderPage.length === 0) return existing;
  return mergeMessagesChronologically(olderPage, existing);
}

/**
 * Pure decision helper (M-1) determining whether an authenticated own-row
 * `conversation_participants` Realtime event should trigger a debounced page-1
 * inbox refresh. Computed OUTSIDE React state updaters so React 18/19 automatic
 * batching can never drop `INSERT` refreshes or create impure updaters.
 */
export function shouldScheduleInboxRefresh(
  items: ConversationListItem[],
  event: RealtimeInboxEvent
): boolean {
  if (event.source !== "conversation_participants" || !event.conversationId) {
    return false;
  }

  // Brand-new conversations always require fetching partner profile & preview
  if (event.eventType === "INSERT") {
    return true;
  }

  const current = items.find(
    (item) => item.conversationId === event.conversationId
  );

  // Unseen or freshly unarchived thread requires fetching top conversations
  if (!current) {
    return true;
  }

  // Pure unread decrease (e.g. marking a conversation read) is updated in-place
  // without triggering an unnecessary page-1 reload loop.
  if (
    typeof event.unreadCount === "number" &&
    event.unreadCount < current.myUnreadCount
  ) {
    return false;
  }

  // Unread increased (incoming message) or stayed equal (sender sent a message
  // or thread preview changed) -> refresh top previews & sort order.
  return true;
}

/**
 * Applies an authenticated own-row `conversation_participants` Realtime event
 * to the loaded inbox list and signals whether an unseen conversation should
 * be fetched from the server.
 */
export function applyInboxEventToConversations(
  items: ConversationListItem[],
  event: RealtimeInboxEvent
): {
  items: ConversationListItem[];
  matchedConversation: boolean;
  shouldRefreshList: boolean;
} {
  if (event.source !== "conversation_participants" || !event.conversationId) {
    return { items, matchedConversation: false, shouldRefreshList: false };
  }

  const idx = items.findIndex(
    (item) => item.conversationId === event.conversationId
  );

  if (idx === -1) {
    return {
      items,
      matchedConversation: false,
      shouldRefreshList: true,
    };
  }

  const current = items[idx];
  if (!current) {
    return { items, matchedConversation: false, shouldRefreshList: false };
  }

  const nextUnread =
    typeof event.unreadCount === "number"
      ? Math.max(0, event.unreadCount)
      : current.myUnreadCount;
  const unreadIncreased = nextUnread > current.myUnreadCount;

  const updatedItem: ConversationListItem = {
    ...current,
    myUnreadCount: nextUnread,
  };

  const nextItems = [...items];
  nextItems[idx] = updatedItem;

  return {
    items: nextItems,
    matchedConversation: true,
    // Refresh top preview & ordering when a new unread message arrives
    shouldRefreshList: unreadIncreased || event.eventType === "INSERT",
  };
}

/**
 * Determines whether the conversation partner has read a given own message,
 * using `conversation_read_receipts` (`last_read_message_id` or `last_read_at`).
 */
export function isMessageReadByPartner(
  message: MessageItem,
  partnerLastReadAt: string | null,
  partnerLastReadMessageId: string | null
): boolean {
  if (!message.isOwn || message.isDeleted) return false;
  if (partnerLastReadMessageId && partnerLastReadMessageId === message.id) {
    return true;
  }
  if (!partnerLastReadAt) return false;
  const msgTs = Date.parse(message.createdAt);
  const readTs = Date.parse(partnerLastReadAt);
  return Number.isFinite(msgTs) && Number.isFinite(readTs) && readTs >= msgTs;
}

/**
 * Classifies whether a verification/upload error is transient and safely retryable
 * (leaving the uploaded object in Storage) vs a permanent rejection.
 */
export function isRetryableAttachmentError(errorMessage: string): boolean {
  return /retry|temporarily busy|network|could not verify image size|could not inspect/i.test(
    errorMessage
  );
}

/**
 * Deterministic UTC date label for SSR and initial client hydration (L-1),
 * guaranteeing identical markup across server and browser timezones.
 */
export function formatConversationTimeUtc(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function formatConversationTime(
  iso: string | null,
  nowMs: number = Date.now(),
  timeZone?: string
): string {
  if (!iso) return "";
  const date = new Date(iso);
  const ts = date.getTime();
  if (!Number.isFinite(ts)) return "";

  const diffMs = Math.max(0, nowMs - ts);
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return "Now";
  if (diffMin < 60) return `${diffMin}m`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d`;

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

export function formatMessageTimestamp(
  iso: string,
  options?: { timeZone?: string }
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    ...(options?.timeZone ? { timeZone: options.timeZone } : {}),
  }).format(date);
}

export function formatMessageDateDivider(
  iso: string,
  nowOrOptions?:
    | number
    | { nowMs?: number; timeZone?: string; deterministic?: boolean }
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";

  if (typeof nowOrOptions === "object" && nowOrOptions?.deterministic) {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    }).format(date);
  }

  const nowMs =
    typeof nowOrOptions === "number"
      ? nowOrOptions
      : (nowOrOptions?.nowMs ?? Date.now());
  const timeZone =
    typeof nowOrOptions === "object" ? nowOrOptions?.timeZone : undefined;

  const getYmd = (target: Date) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      ...(timeZone ? { timeZone } : {}),
    }).formatToParts(target);
    const year = Number(parts.find((p) => p.type === "year")?.value ?? 0);
    const month = Number(parts.find((p) => p.type === "month")?.value ?? 1);
    const day = Number(parts.find((p) => p.type === "day")?.value ?? 1);
    return { year, month, day };
  };

  const dParts = getYmd(date);
  const nParts = getYmd(new Date(nowMs));
  const startOfDate = Date.UTC(dParts.year, dParts.month - 1, dParts.day);
  const startOfNow = Date.UTC(nParts.year, nParts.month - 1, nParts.day);
  const diffDays = Math.round((startOfNow - startOfDate) / 86_400_000);

  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    ...(dParts.year === nParts.year ? {} : { year: "numeric" }),
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}
