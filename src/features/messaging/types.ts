import type { UserRoleEnum } from "@/types/database.types";
import type { AllowedImageMime } from "@/lib/supabase/storage";

export interface ConversationPartnerSummary {
  id: string;
  username: string;
  fullName: string;
  headline: string | null;
  avatarUrl: string | null;
  primaryRole: UserRoleEnum;
  isVerified: boolean;
}

export interface ConversationListItem {
  conversationId: string;
  partner: ConversationPartnerSummary;
  lastMessageId: string | null;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  lastMessageSenderId: string | null;
  myUnreadCount: number;
  myLastReadAt: string | null;
  myMutedUntil: string | null;
  isMuted: boolean;
  partnerLastReadAt: string | null;
  partnerLastReadMessageId: string | null;
  sortAt: string;
  createdAt: string;
}

export interface ConversationsPageResult {
  schemaReady: boolean;
  items: ConversationListItem[];
  hasMore: boolean;
  nextCursor: string | null;
  totalUnreadCount: number;
}

export interface ConversationDetail {
  conversationId: string;
  partner: ConversationPartnerSummary;
  myUnreadCount: number;
  myMutedUntil: string | null;
  isMuted: boolean;
  myArchivedAt: string | null;
  myLastReadAt: string | null;
  partnerLastReadAt: string | null;
  partnerLastReadMessageId: string | null;
  canSend: boolean;
  createdAt: string;
}

export interface MessageAttachmentItem {
  id: string;
  messageId: string;
  storagePath: string;
  signedUrl: string | null;
  mimeType: AllowedImageMime;
  byteSize: number;
  width: number | null;
  height: number | null;
  sortOrder: number;
}

export interface MessageItem {
  id: string;
  conversationId: string;
  senderId: string;
  isOwn: boolean;
  body: string;
  hasAttachment: boolean;
  attachments: MessageAttachmentItem[];
  pitchId: string | null;
  editedAt: string | null;
  deletedAt: string | null;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MessagesPageResult {
  schemaReady: boolean;
  items: MessageItem[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface PreparedAttachmentUpload {
  storagePath: string;
  signedUrl: string;
  token: string;
  mimeType: AllowedImageMime;
  maxBytes: number;
}

export interface VerifiedAttachmentPreview {
  storagePath: string;
  mimeType: AllowedImageMime;
  byteSize: number;
  signedUrl: string | null;
}

export type RealtimeChannelStatus =
  | "SUBSCRIBED"
  | "CHANNEL_ERROR"
  | "TIMED_OUT"
  | "CLOSED";

export interface RealtimeMessageEvent {
  eventType: "INSERT" | "UPDATE";
  message: MessageItem;
  /** True when a non-deleted message has attachments requiring signed-URL hydration */
  requiresAttachmentHydration: boolean;
}

export interface RealtimeReadReceiptEvent {
  conversationId: string;
  userId: string;
  lastReadAt: string | null;
  lastReadMessageId: string | null;
  updatedAt: string;
}

export interface RealtimeTypingEvent {
  conversationId: string;
  userId: string;
  isTyping: boolean;
  sentAt: number;
}

export interface RealtimeInboxEvent {
  source: "conversation_participants" | "notifications";
  eventType: "INSERT" | "UPDATE";
  conversationId?: string;
  unreadCount?: number;
  notificationId?: string;
  notificationType?: string;
}

export interface ConversationRealtimeHandle {
  sendTyping: (isTyping: boolean) => Promise<void>;
  unsubscribe: () => Promise<void>;
}

export interface InboxRealtimeHandle {
  unsubscribe: () => Promise<void>;
}
