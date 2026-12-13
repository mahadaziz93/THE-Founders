import { z } from "zod";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_MESSAGE_ATTACHMENTS,
  MAX_MESSAGE_IMAGE_BYTES,
} from "@/lib/supabase/storage";

export const uuidSchema = z.string().uuid("Invalid identifier.");

// Matches PostgreSQL timestamptz ISO-8601 strings (up to microsecond precision
// with Z or numeric timezone offset) while rejecting PostgREST filter characters.
const PG_TIMESTAMPTZ_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/;

export const MAX_MESSAGE_BODY_LENGTH = 4000;

export const conversationCursorPayloadSchema = z.object({
  sortAt: z.string().regex(PG_TIMESTAMPTZ_REGEX, "Invalid timestamp."),
  id: uuidSchema,
});

export type ConversationCursor = z.infer<typeof conversationCursorPayloadSchema>;

export function encodeConversationCursor(cursor: ConversationCursor): string {
  const validated = conversationCursorPayloadSchema.parse(cursor);
  return Buffer.from(JSON.stringify(validated), "utf8").toString("base64url");
}

export function decodeConversationCursor(
  token: string | null | undefined
): ConversationCursor | null {
  if (!token || token.length > 512) return null;
  try {
    const json = Buffer.from(token, "base64url").toString("utf8");
    const parsed = conversationCursorPayloadSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export const messageCursorPayloadSchema = z.object({
  createdAt: z.string().regex(PG_TIMESTAMPTZ_REGEX, "Invalid timestamp."),
  id: uuidSchema,
});

export type MessageCursor = z.infer<typeof messageCursorPayloadSchema>;

export function encodeMessageCursor(cursor: MessageCursor): string {
  const validated = messageCursorPayloadSchema.parse(cursor);
  return Buffer.from(JSON.stringify(validated), "utf8").toString("base64url");
}

export function decodeMessageCursor(
  token: string | null | undefined
): MessageCursor | null {
  if (!token || token.length > 512) return null;
  try {
    const json = Buffer.from(token, "base64url").toString("utf8");
    const parsed = messageCursorPayloadSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export const startDirectConversationSchema = z.object({
  targetUserId: uuidSchema,
});

export const prepareMessageAttachmentSchema = z.object({
  conversationId: uuidSchema,
  mimeType: z.enum(ALLOWED_IMAGE_MIME_TYPES),
  byteSize: z
    .number()
    .int("File size must be a whole number of bytes.")
    .min(1, "Attachment file cannot be empty.")
    .max(
      MAX_MESSAGE_IMAGE_BYTES,
      `Attachments must be ${Math.round(MAX_MESSAGE_IMAGE_BYTES / (1024 * 1024))} MB or smaller.`
    ),
});

export const verifyMessageAttachmentSchema = z.object({
  conversationId: uuidSchema,
  storagePath: z.string().min(20).max(200),
});

export const messageAttachmentInputSchema = z.object({
  storagePath: z.string().min(20).max(200),
  width: z.number().int().min(1).max(12_000).nullable().optional(),
  height: z.number().int().min(1).max(12_000).nullable().optional(),
});

export const sendMessageSchema = z
  .object({
    conversationId: uuidSchema,
    body: z
      .string()
      .trim()
      .max(
        MAX_MESSAGE_BODY_LENGTH,
        `Messages must be ${MAX_MESSAGE_BODY_LENGTH.toLocaleString()} characters or fewer.`
      )
      .default(""),
    attachments: z
      .array(messageAttachmentInputSchema)
      .max(
        MAX_MESSAGE_ATTACHMENTS,
        `Attach at most ${MAX_MESSAGE_ATTACHMENTS} images per message.`
      )
      .default([]),
    pitchId: uuidSchema.nullable().optional(),
  })
  .refine((data) => data.body.length >= 1 || data.attachments.length >= 1, {
    message: "Write a message or attach at least one image.",
    path: ["body"],
  })
  .refine(
    (data) => {
      const uniquePaths = new Set(data.attachments.map((a) => a.storagePath));
      return uniquePaths.size === data.attachments.length;
    },
    {
      message: "Duplicate image attachments are not allowed.",
      path: ["attachments"],
    }
  );

export const editMessageSchema = z.object({
  messageId: uuidSchema,
  body: z
    .string()
    .trim()
    .min(1, "Message cannot be empty.")
    .max(
      MAX_MESSAGE_BODY_LENGTH,
      `Messages must be ${MAX_MESSAGE_BODY_LENGTH.toLocaleString()} characters or fewer.`
    ),
});

export const deleteMessageSchema = z.object({
  messageId: uuidSchema,
});

export const markConversationReadSchema = z.object({
  conversationId: uuidSchema,
});

export const updateConversationPreferencesSchema = z
  .object({
    conversationId: uuidSchema,
    mutedUntil: z
      .string()
      .regex(PG_TIMESTAMPTZ_REGEX, "Invalid mute expiration timestamp.")
      .nullable()
      .optional(),
    archived: z.boolean().optional(),
  })
  .refine(
    (data) => data.mutedUntil !== undefined || data.archived !== undefined,
    {
      message: "Provide at least one preference to update.",
    }
  );

export const loadMoreConversationsSchema = z.object({
  cursor: z.string().min(1).max(512).nullable().optional(),
  limit: z.number().int().min(1).max(50).default(20),
});

export const loadMoreMessagesSchema = z.object({
  conversationId: uuidSchema,
  cursor: z.string().min(1).max(512).nullable().optional(),
  limit: z.number().int().min(1).max(50).default(30),
});

export const getMessageWithAttachmentsSchema = z.object({
  conversationId: uuidSchema,
  messageId: uuidSchema,
});

export const cleanupOrphanAttachmentsSchema = z.object({
  conversationId: uuidSchema,
  storagePaths: z.array(z.string().min(20).max(200)).max(8),
});

export const typingBroadcastPayloadSchema = z.object({
  conversationId: uuidSchema,
  userId: uuidSchema,
  isTyping: z.boolean(),
  sentAt: z.number().int().positive(),
});

export type StartDirectConversationInput = z.infer<
  typeof startDirectConversationSchema
>;
export type PrepareMessageAttachmentInput = z.infer<
  typeof prepareMessageAttachmentSchema
>;
export type SendMessageInput = z.infer<typeof sendMessageSchema>;
export type EditMessageInput = z.infer<typeof editMessageSchema>;
export type UpdateConversationPreferencesInput = z.infer<
  typeof updateConversationPreferencesSchema
>;
