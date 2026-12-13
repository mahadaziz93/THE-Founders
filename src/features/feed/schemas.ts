import { z } from "zod";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_POST_IMAGE_BYTES,
  MAX_POST_IMAGES,
} from "@/lib/supabase/storage";

export const POST_CATEGORY_VALUES = [
  "build_in_public",
  "product_launch",
  "fundraising",
  "hiring",
  "lessons_learned",
  "industry_insight",
  "question",
  "general",
] as const;

export const POST_VISIBILITY_VALUES = [
  "public",
  "followers",
  "connections",
  "private",
] as const;

export const REPORT_REASON_VALUES = [
  "spam",
  "harassment",
  "misinformation",
  "inappropriate_content",
  "impersonation",
  "intellectual_property",
  "other",
] as const;

export const uuidSchema = z.string().uuid("Invalid identifier.");

// Matches PostgreSQL timestamptz ISO-8601 strings (up to microsecond precision
// with Z or numeric timezone offset) while rejecting PostgREST filter chars.
const PG_TIMESTAMPTZ_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/;

export const uploadedMediaItemSchema = z.object({
  storagePath: z.string().min(10).max(200),
  mimeType: z.enum(ALLOWED_IMAGE_MIME_TYPES),
  byteSize: z.number().int().min(1).max(MAX_POST_IMAGE_BYTES),
  width: z.number().int().min(1).max(12_000).nullable().optional(),
  height: z.number().int().min(1).max(12_000).nullable().optional(),
  altText: z
    .string()
    .trim()
    .max(300, "Image alt text must be 300 characters or fewer.")
    .optional()
    .or(z.literal("")),
});

export const createPostSchema = z
  .object({
    body: z
      .string()
      .trim()
      .max(3000, "Post content must be 3,000 characters or fewer.")
      .default(""),
    category: z.enum(POST_CATEGORY_VALUES).default("general"),
    visibility: z.enum(POST_VISIBILITY_VALUES).default("public"),
    media: z
      .array(uploadedMediaItemSchema)
      .max(MAX_POST_IMAGES, `Attach at most ${MAX_POST_IMAGES} images per post.`)
      .default([]),
  })
  .refine((data) => data.body.length >= 1 || data.media.length >= 1, {
    message: "Write an update or attach at least one image before publishing.",
    path: ["body"],
  });

export const updatePostSchema = z.object({
  postId: uuidSchema,
  body: z
    .string()
    .trim()
    .max(3000, "Post content must be 3,000 characters or fewer.")
    .default(""),
  category: z.enum(POST_CATEGORY_VALUES),
  visibility: z.enum(POST_VISIBILITY_VALUES),
  removedMediaIds: z.array(uuidSchema).max(MAX_POST_IMAGES).default([]),
  addedMedia: z.array(uploadedMediaItemSchema).max(MAX_POST_IMAGES).default([]),
});

export const togglePostHiddenSchema = z.object({
  postId: uuidSchema,
  hidden: z.boolean(),
});

export const toggleEngagementSchema = z.object({
  postId: uuidSchema,
  active: z.boolean(),
});

export const createCommentSchema = z.object({
  postId: uuidSchema,
  parentCommentId: uuidSchema.nullable().optional(),
  body: z
    .string()
    .trim()
    .min(1, "Write a comment before posting.")
    .max(1500, "Comments must be 1,500 characters or fewer."),
});

export const updateCommentSchema = z.object({
  commentId: uuidSchema,
  body: z
    .string()
    .trim()
    .min(1, "Comment cannot be empty.")
    .max(1500, "Comments must be 1,500 characters or fewer."),
});

export const reportContentSchema = z.object({
  targetType: z.enum(["post", "comment"]),
  targetId: uuidSchema,
  reason: z.enum(REPORT_REASON_VALUES),
  details: z
    .string()
    .trim()
    .max(1000, "Additional details must be 1,000 characters or fewer.")
    .optional()
    .or(z.literal("")),
});

export const keysetCursorPayloadSchema = z.object({
  createdAt: z.string().regex(PG_TIMESTAMPTZ_REGEX, "Invalid timestamp."),
  id: uuidSchema,
});

export type KeysetCursor = z.infer<typeof keysetCursorPayloadSchema>;

export function encodeKeysetCursor(cursor: KeysetCursor): string {
  const validated = keysetCursorPayloadSchema.parse(cursor);
  return Buffer.from(JSON.stringify(validated), "utf8").toString("base64url");
}

export function decodeKeysetCursor(
  token: string | null | undefined
): KeysetCursor | null {
  if (!token || token.length > 512) return null;
  try {
    const json = Buffer.from(token, "base64url").toString("utf8");
    const parsed = keysetCursorPayloadSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export const loadMoreFeedSchema = z.object({
  mode: z.enum(["for_you", "following"]).default("for_you"),
  category: z.enum(POST_CATEGORY_VALUES).nullable().optional(),
  cursor: z.string().min(1).max(512).nullable().optional(),
  limit: z.number().int().min(1).max(30).default(15),
});

export const loadMoreProfilePostsSchema = z.object({
  authorId: uuidSchema,
  cursor: z.string().min(1).max(512),
  limit: z.number().int().min(1).max(30).default(15),
});

export const loadMoreSavedPostsSchema = z.object({
  cursor: z.string().min(1).max(512),
  limit: z.number().int().min(1).max(30).default(15),
});

export const loadMoreCommentsSchema = z.object({
  postId: uuidSchema,
  cursor: z.string().min(1).max(512).nullable().optional(),
  limit: z.number().int().min(1).max(50).default(15),
});

export type CreatePostInput = z.infer<typeof createPostSchema>;
export type UpdatePostInput = z.infer<typeof updatePostSchema>;
export type CreateCommentInput = z.infer<typeof createCommentSchema>;
export type ReportContentInput = z.infer<typeof reportContentSchema>;
