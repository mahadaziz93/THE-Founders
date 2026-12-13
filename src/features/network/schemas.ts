import { z } from "zod";

export const uuidSchema = z.string().uuid("Invalid identifier.");

export const followActionSchema = z.object({
  targetUserId: uuidSchema,
});

export const sendConnectionRequestSchema = z.object({
  addresseeId: uuidSchema,
  introNote: z
    .string()
    .trim()
    .max(300, "Intro note must be 300 characters or fewer.")
    .optional()
    .or(z.literal("")),
});

export const connectionIdSchema = z.object({
  connectionId: uuidSchema,
});

export const loadMoreSuggestionsSchema = z.object({
  offset: z.number().int().min(0).max(10_000),
  limit: z.number().int().min(1).max(50).default(12),
});

// Matches PostgreSQL timestamptz ISO-8601 strings (up to microsecond precision
// with Z or numeric timezone offset) while rejecting PostgREST filter chars.
const PG_TIMESTAMPTZ_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/;

export const followListCursorPayloadSchema = z.object({
  createdAt: z.string().regex(PG_TIMESTAMPTZ_REGEX, "Invalid timestamp."),
  userId: uuidSchema,
});

export type FollowListCursor = z.infer<typeof followListCursorPayloadSchema>;

export const loadMoreFollowListSchema = z.object({
  targetProfileId: uuidSchema,
  list: z.enum(["followers", "following"]),
  cursor: z.string().min(1).max(512),
  limit: z.number().int().min(1).max(50).default(24),
});

export function encodeFollowListCursor(cursor: FollowListCursor): string {
  const validated = followListCursorPayloadSchema.parse(cursor);
  return Buffer.from(JSON.stringify(validated), "utf8").toString("base64url");
}

export function decodeFollowListCursor(
  token: string | null | undefined
): FollowListCursor | null {
  if (!token || token.length > 512) return null;
  try {
    const json = Buffer.from(token, "base64url").toString("utf8");
    const parsed = followListCursorPayloadSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export type SendConnectionRequestInput = z.infer<
  typeof sendConnectionRequestSchema
>;
