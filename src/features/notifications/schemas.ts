import { z } from "zod";

export const notificationIdSchema = z
  .string()
  .uuid("Invalid notification ID.");

// Matches PostgreSQL timestamptz ISO-8601 strings (up to microsecond precision
// with Z or numeric timezone offset) while rejecting PostgREST filter chars.
const PG_TIMESTAMPTZ_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/;

export const notificationCursorPayloadSchema = z.object({
  createdAt: z.string().regex(PG_TIMESTAMPTZ_REGEX, "Invalid timestamp."),
  id: z.string().uuid("Invalid cursor identifier."),
});

export type NotificationCursor = z.infer<
  typeof notificationCursorPayloadSchema
>;

export const loadMoreNotificationsSchema = z.object({
  cursor: z.string().min(1).max(512),
  limit: z.number().int().min(1).max(50).default(20),
});

export function encodeNotificationCursor(cursor: NotificationCursor): string {
  const validated = notificationCursorPayloadSchema.parse(cursor);
  return Buffer.from(JSON.stringify(validated), "utf8").toString("base64url");
}

export function decodeNotificationCursor(
  token: string | null | undefined
): NotificationCursor | null {
  if (!token || token.length > 512) return null;
  try {
    const json = Buffer.from(token, "base64url").toString("utf8");
    const parsed = notificationCursorPayloadSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
