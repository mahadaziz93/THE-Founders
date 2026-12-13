"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { mapDatabaseActionError } from "@/lib/supabase/errors";
import { isSupabaseConfigured } from "@/lib/env";
import {
  AVATAR_BUCKET,
  buildUserMediaPath,
  getPublicStorageUrl,
  isOwnedPostMediaPath,
  MAX_POST_IMAGES,
  POST_MEDIA_BUCKET,
  POST_MEDIA_SIGNED_URL_TTL_SECONDS,
  validateUploadedImage,
} from "@/lib/supabase/storage";
import { rateLimit } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";
import type { ActionResult } from "@/types/api";
import type { Database } from "@/types/database.types";
import {
  getPersonalizedFeed,
  getPostById,
  getPostComments,
  getProfilePosts,
  getSavedPostsFeed,
  getVisibleCommentCount,
  hydratePosts,
} from "./queries";
import {
  createCommentSchema,
  createPostSchema,
  decodeKeysetCursor,
  loadMoreCommentsSchema,
  loadMoreFeedSchema,
  loadMoreProfilePostsSchema,
  loadMoreSavedPostsSchema,
  reportContentSchema,
  toggleEngagementSchema,
  togglePostHiddenSchema,
  updateCommentSchema,
  updatePostSchema,
  uuidSchema,
} from "./schemas";
import type { PostCardItem, PostCommentItem } from "./types";

async function requireFeedUser() {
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

function revalidateFeedViews(postId?: string) {
  revalidatePath("/feed");
  revalidatePath("/saved");
  revalidatePath("/notifications");
  revalidatePath("/u/[username]", "page");
  if (postId) {
    revalidatePath(`/posts/${postId}`);
  }
}

export async function uploadPostMediaImageAction(formData: FormData): Promise<
  ActionResult<{
    storagePath: string;
    mimeType: "image/jpeg" | "image/png" | "image/webp";
    byteSize: number;
    signedUrl: string | null;
  }>
> {
  const auth = await requireFeedUser();
  if (!auth.ok) return auth;

  const rl = await rateLimit(auth.user.id, {
    namespace: "feed:media_upload",
    limit: 30,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many image uploads in a short period. Please pause briefly.",
    };
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return { ok: false, error: "Select an image file to upload." };
  }

  const validated = await validateUploadedImage(file, "post");
  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }

  const storagePath = buildUserMediaPath(
    auth.user.id,
    "post",
    validated.value.ext
  );
  const buffer = await file.arrayBuffer();

  const { error: uploadError } = await auth.supabase.storage
    .from(POST_MEDIA_BUCKET)
    .upload(storagePath, buffer, {
      contentType: validated.value.mime,
      cacheControl: "31536000",
      upsert: false,
    });

  if (uploadError) {
    logger.warn("feed.media_upload_failed", {
      userId: auth.user.id,
      message: uploadError.message,
    });
    return {
      ok: false,
      error:
        "Could not upload image. Ensure Phase 3 storage migration 0010 is applied.",
    };
  }

  const { data: signed } = await auth.supabase.storage
    .from(POST_MEDIA_BUCKET)
    .createSignedUrl(storagePath, POST_MEDIA_SIGNED_URL_TTL_SECONDS);

  return {
    ok: true,
    data: {
      storagePath,
      mimeType: validated.value.mime,
      byteSize: validated.value.size,
      signedUrl: signed?.signedUrl ?? null,
    },
  };
}

export async function cleanupOrphanPostMediaAction(
  storagePaths: string[]
): Promise<ActionResult<null>> {
  const auth = await requireFeedUser();
  if (!auth.ok) return auth;

  const ownedPaths = Array.from(
    new Set(
      storagePaths
        .filter(
          (p) => typeof p === "string" && isOwnedPostMediaPath(auth.user.id, p)
        )
        .slice(0, MAX_POST_IMAGES)
    )
  );

  if (ownedPaths.length === 0) {
    return { ok: true, data: null };
  }

  // Never delete objects already attached to a published post
  const { data: attachedRows, error: lookupError } = await auth.supabase
    .from("post_media")
    .select("storage_path")
    .eq("uploader_id", auth.user.id)
    .in("storage_path", ownedPaths);

  if (lookupError) {
    logger.warn("feed.orphan_cleanup_lookup_failed", {
      userId: auth.user.id,
      code: lookupError.code,
    });
    return { ok: false, error: "Could not verify unattached media files." };
  }

  const attachedSet = new Set((attachedRows ?? []).map((r) => r.storage_path));
  const trulyOrphanPaths = ownedPaths.filter((p) => !attachedSet.has(p));

  if (trulyOrphanPaths.length > 0) {
    const { error: removeError } = await auth.supabase.storage
      .from(POST_MEDIA_BUCKET)
      .remove(trulyOrphanPaths);
    if (removeError) {
      logger.warn("feed.orphan_cleanup_remove_failed", {
        userId: auth.user.id,
        message: removeError.message,
      });
    }
  }
  return { ok: true, data: null };
}

export async function createPostAction(
  input: unknown
): Promise<ActionResult<{ post: PostCardItem }>> {
  const auth = await requireFeedUser();
  if (!auth.ok) return auth;

  const parsed = createPostSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please fix the highlighted fields.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const { body, category, visibility, media } = parsed.data;

  // Enforce strict ownership format on every uploaded media path
  for (const item of media) {
    if (!isOwnedPostMediaPath(auth.user.id, item.storagePath)) {
      return {
        ok: false,
        error: "One or more attached media paths are invalid.",
      };
    }
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "feed:create_post",
    limit: 15,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "You are publishing posts too quickly. Please pause briefly.",
    };
  }

  const { data: insertedPost, error: postError } = await auth.supabase
    .from("posts")
    .insert({
      author_id: auth.user.id,
      body,
      category,
      visibility,
      has_media: media.length > 0,
    })
    .select(
      "id, author_id, body, category, visibility, has_media, likes_count, saves_count, is_hidden, edited_at, created_at"
    )
    .single();

  if (postError || !insertedPost) {
    if (media.length > 0) {
      await auth.supabase.storage
        .from(POST_MEDIA_BUCKET)
        .remove(media.map((m) => m.storagePath));
    }
    logger.warn("feed.create_post_failed", {
      userId: auth.user.id,
      code: postError?.code,
    });
    return {
      ok: false,
      error: mapDatabaseActionError(postError, "Could not publish post."),
    };
  }

  if (media.length > 0) {
    const mediaRows = media.map((item, idx) => ({
      post_id: insertedPost.id,
      uploader_id: auth.user.id,
      storage_bucket: POST_MEDIA_BUCKET,
      storage_path: item.storagePath,
      mime_type: item.mimeType,
      byte_size: item.byteSize,
      width: item.width ?? null,
      height: item.height ?? null,
      alt_text: item.altText || null,
      sort_order: idx,
    }));

    const { error: mediaError } = await auth.supabase
      .from("post_media")
      .insert(mediaRows);

    if (mediaError) {
      // Soft-delete the post (hard DELETE is revoked for audit integrity) and
      // remove newly uploaded media so no broken post or orphan files remain.
      await auth.supabase
        .from("posts")
        .update({ deleted_at: new Date().toISOString() })
        .eq("id", insertedPost.id)
        .eq("author_id", auth.user.id);
      const { error: rollbackRemoveErr } = await auth.supabase.storage
        .from(POST_MEDIA_BUCKET)
        .remove(media.map((m) => m.storagePath));
      if (rollbackRemoveErr) {
        logger.warn("feed.create_post_rollback_storage_failed", {
          userId: auth.user.id,
          postId: insertedPost.id,
          message: rollbackRemoveErr.message,
        });
      }

      logger.warn("feed.post_media_insert_failed", {
        userId: auth.user.id,
        postId: insertedPost.id,
        code: mediaError.code,
      });
      return {
        ok: false,
        error: mapDatabaseActionError(
          mediaError,
          "Could not attach uploaded images to your post."
        ),
      };
    }
  }

  const hydrated = await hydratePosts(auth.supabase, [insertedPost], auth.user.id);
  const post = hydrated[0];
  if (!post) {
    return { ok: false, error: "Post published, but could not load preview." };
  }

  revalidateFeedViews(post.id);
  return { ok: true, data: { post }, message: "Post published." };
}

export async function updatePostAction(
  input: unknown
): Promise<ActionResult<{ post: PostCardItem }>> {
  const auth = await requireFeedUser();
  if (!auth.ok) return auth;

  const parsed = updatePostSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please fix the highlighted fields.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const { postId, body, category, visibility, removedMediaIds, addedMedia } =
    parsed.data;

  for (const item of addedMedia) {
    if (!isOwnedPostMediaPath(auth.user.id, item.storagePath)) {
      return {
        ok: false,
        error: "One or more attached media paths are invalid.",
      };
    }
  }

  const addedPayload = addedMedia.map((item) => ({
    storage_path: item.storagePath,
    mime_type: item.mimeType,
    byte_size: item.byteSize,
    width: item.width ?? null,
    height: item.height ?? null,
    alt_text: item.altText || null,
  }));

  // Execute post + media modifications atomically inside a single PostgreSQL
  // transaction (SECURITY INVOKER — full RLS & column grants enforced).
  // Existing Storage objects are NEVER deleted until the DB transaction commits.
  const { data: rpcRows, error: rpcError } = await auth.supabase.rpc(
    "update_post_with_media",
    {
      p_post_id: postId,
      p_body: body,
      p_category: category,
      p_visibility: visibility,
      p_removed_media_ids: removedMediaIds,
      p_added_media: addedPayload,
    }
  );

  if (rpcError) {
    if (addedMedia.length > 0) {
      const { error: cleanupErr } = await auth.supabase.storage
        .from(POST_MEDIA_BUCKET)
        .remove(addedMedia.map((m) => m.storagePath));
      if (cleanupErr) {
        logger.warn("feed.update_post_cleanup_added_media_failed", {
          userId: auth.user.id,
          postId,
          message: cleanupErr.message,
        });
      }
    }

    const mapped = mapDatabaseActionError(rpcError, "Could not update post.");
    const isEmptyContent =
      rpcError.code === "23514" &&
      rpcError.message?.toLowerCase().includes("contain text");

    return {
      ok: false,
      error: mapped,
      ...(isEmptyContent
        ? { fieldErrors: { body: ["Add text or keep at least one image."] } }
        : {}),
    };
  }

  const removedPaths = (rpcRows?.[0]?.removed_storage_paths ?? []).filter((p) =>
    isOwnedPostMediaPath(auth.user.id, p)
  );

  if (removedPaths.length > 0) {
    const { error: storageRemoveErr } = await auth.supabase.storage
      .from(POST_MEDIA_BUCKET)
      .remove(removedPaths);
    if (storageRemoveErr) {
      logger.warn("feed.update_post_remove_old_media_failed", {
        userId: auth.user.id,
        postId,
        message: storageRemoveErr.message,
      });
    }
  }

  const refreshed = await getPostById(postId, auth.user.id);
  if (!refreshed.post) {
    return { ok: false, error: "Could not reload updated post." };
  }

  revalidateFeedViews(postId);
  return { ok: true, data: { post: refreshed.post }, message: "Post updated." };
}

export async function togglePostHiddenAction(
  input: unknown
): Promise<ActionResult<{ isHidden: boolean }>> {
  const auth = await requireFeedUser();
  if (!auth.ok) return auth;

  const parsed = togglePostHiddenSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid post reference." };
  }

  const { error, count } = await auth.supabase
    .from("posts")
    .update({ is_hidden: parsed.data.hidden }, { count: "exact" })
    .eq("id", parsed.data.postId)
    .eq("author_id", auth.user.id)
    .is("deleted_at", null);

  if (error) {
    return {
      ok: false,
      error: mapDatabaseActionError(error, "Could not update post visibility."),
    };
  }

  if (!count) {
    return { ok: false, error: "Post not found or not editable." };
  }

  revalidateFeedViews(parsed.data.postId);
  return {
    ok: true,
    data: { isHidden: parsed.data.hidden },
    message: parsed.data.hidden
      ? "Post hidden from feeds."
      : "Post restored to feeds.",
  };
}

export async function deletePostAction(
  postId: string
): Promise<ActionResult<null>> {
  const auth = await requireFeedUser();
  if (!auth.ok) return auth;

  const parsedId = uuidSchema.safeParse(postId);
  if (!parsedId.success) {
    return { ok: false, error: "Invalid post." };
  }

  const { data: mediaRows, error: mediaLookupErr } = await auth.supabase
    .from("post_media")
    .select("storage_path")
    .eq("post_id", parsedId.data)
    .eq("uploader_id", auth.user.id);

  if (mediaLookupErr) {
    return {
      ok: false,
      error: mapDatabaseActionError(mediaLookupErr, "Could not delete post."),
    };
  }

  // Soft delete with count: "exact" (no .select() so SELECT RLS deleted_at IS NULL
  // does not reject RETURNING rows, while still detecting 0-row no-ops).
  const { error, count } = await auth.supabase
    .from("posts")
    .update({ deleted_at: new Date().toISOString() }, { count: "exact" })
    .eq("id", parsedId.data)
    .eq("author_id", auth.user.id)
    .is("deleted_at", null);

  if (error) {
    return {
      ok: false,
      error: mapDatabaseActionError(error, "Could not delete post."),
    };
  }

  if (!count) {
    return { ok: false, error: "Post not found or already deleted." };
  }

  const ownedPaths = (mediaRows ?? [])
    .map((m) => m.storage_path)
    .filter((p) => isOwnedPostMediaPath(auth.user.id, p));

  if (ownedPaths.length > 0) {
    const { error: removeErr } = await auth.supabase.storage
      .from(POST_MEDIA_BUCKET)
      .remove(ownedPaths);
    if (removeErr) {
      logger.warn("feed.delete_post_storage_cleanup_failed", {
        userId: auth.user.id,
        postId: parsedId.data,
        message: removeErr.message,
      });
    }
  }

  revalidateFeedViews(parsedId.data);
  return { ok: true, data: null, message: "Post deleted." };
}

export async function togglePostLikeAction(
  input: unknown
): Promise<ActionResult<{ liked: boolean; likesCount: number }>> {
  const auth = await requireFeedUser();
  if (!auth.ok) return auth;

  const parsed = toggleEngagementSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid post." };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "feed:like",
    limit: 60,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return { ok: false, error: "Slow down a moment before liking more posts." };
  }

  const { postId, active } = parsed.data;
  if (active) {
    const { error } = await auth.supabase
      .from("post_likes")
      .delete()
      .eq("post_id", postId)
      .eq("user_id", auth.user.id);

    if (error) {
      return {
        ok: false,
        error: mapDatabaseActionError(error, "Could not remove like."),
      };
    }
  } else {
    const { error } = await auth.supabase.from("post_likes").insert({
      post_id: postId,
      user_id: auth.user.id,
    });

    if (error && error.code !== "23505") {
      return {
        ok: false,
        error: mapDatabaseActionError(error, "Could not like this post."),
      };
    }
  }

  const { data: postRow } = await auth.supabase
    .from("posts")
    .select("likes_count")
    .eq("id", postId)
    .maybeSingle();

  revalidatePath(`/posts/${postId}`);
  return {
    ok: true,
    data: {
      liked: !active,
      likesCount: postRow?.likes_count ?? 0,
    },
  };
}

export async function toggleSavePostAction(
  input: unknown
): Promise<ActionResult<{ saved: boolean; savesCount: number }>> {
  const auth = await requireFeedUser();
  if (!auth.ok) return auth;

  const parsed = toggleEngagementSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid post." };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "feed:save",
    limit: 60,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return { ok: false, error: "Too many save actions. Please pause briefly." };
  }

  const { postId, active } = parsed.data;
  if (active) {
    const { error } = await auth.supabase
      .from("saved_posts")
      .delete()
      .eq("post_id", postId)
      .eq("user_id", auth.user.id);

    if (error) {
      return {
        ok: false,
        error: mapDatabaseActionError(error, "Could not unsave post."),
      };
    }
  } else {
    const { error } = await auth.supabase.from("saved_posts").insert({
      post_id: postId,
      user_id: auth.user.id,
    });

    if (error && error.code !== "23505") {
      return {
        ok: false,
        error: mapDatabaseActionError(error, "Could not save this post."),
      };
    }
  }

  const { data: postRow } = await auth.supabase
    .from("posts")
    .select("saves_count")
    .eq("id", postId)
    .maybeSingle();

  revalidatePath("/saved");
  revalidatePath(`/posts/${postId}`);
  return {
    ok: true,
    data: {
      saved: !active,
      savesCount: postRow?.saves_count ?? 0,
    },
  };
}

export async function createCommentAction(
  input: unknown
): Promise<ActionResult<{ comment: PostCommentItem; commentsCount: number }>> {
  const auth = await requireFeedUser();
  if (!auth.ok) return auth;

  const parsed = createCommentSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please fix your comment.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "feed:comment",
    limit: 30,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "You are commenting too quickly. Please pause briefly.",
    };
  }

  const { postId, parentCommentId, body } = parsed.data;
  const { data: inserted, error } = await auth.supabase
    .from("post_comments")
    .insert({
      post_id: postId,
      author_id: auth.user.id,
      parent_comment_id: parentCommentId ?? null,
      body,
    })
    .select("*")
    .single();

  if (error || !inserted) {
    return {
      ok: false,
      error: mapDatabaseActionError(error, "Could not post comment."),
    };
  }

  const [{ data: authorRow }, visibleCommentsCount] = await Promise.all([
    auth.supabase
      .from("profiles")
      .select(
        "id, username, full_name, headline, avatar_path, primary_role, is_verified, search_indexable"
      )
      .eq("id", auth.user.id)
      .maybeSingle(),
    getVisibleCommentCount(auth.supabase, postId),
  ]);

  const comment: PostCommentItem = {
    id: inserted.id,
    postId: inserted.post_id,
    parentCommentId: inserted.parent_comment_id,
    author: authorRow
      ? {
          id: authorRow.id,
          username: authorRow.username,
          fullName: authorRow.full_name || `@${authorRow.username}`,
          headline: authorRow.headline,
          avatarUrl: getPublicStorageUrl(AVATAR_BUCKET, authorRow.avatar_path),
          primaryRole: authorRow.primary_role,
          isVerified: authorRow.is_verified,
          searchIndexable: authorRow.search_indexable,
        }
      : {
          id: auth.user.id,
          username: "founder",
          fullName: "Founder",
          headline: null,
          avatarUrl: null,
          primaryRole: "founder",
          isVerified: false,
          searchIndexable: false,
        },
    body: inserted.body,
    isAuthor: true,
    editedAt: inserted.edited_at,
    createdAt: inserted.created_at,
    replies: [],
  };

  revalidatePath(`/posts/${postId}`);
  return {
    ok: true,
    data: {
      comment,
      commentsCount: visibleCommentsCount ?? 1,
    },
  };
}

export async function updateCommentAction(
  input: unknown
): Promise<ActionResult<{ body: string; editedAt: string }>> {
  const auth = await requireFeedUser();
  if (!auth.ok) return auth;

  const parsed = updateCommentSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review your comment.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  // edited_at is server-managed by handle_post_comment_before_write trigger
  const { data, error } = await auth.supabase
    .from("post_comments")
    .update({ body: parsed.data.body })
    .eq("id", parsed.data.commentId)
    .eq("author_id", auth.user.id)
    .is("deleted_at", null)
    .select("post_id, body, edited_at")
    .maybeSingle();

  if (error) {
    return {
      ok: false,
      error: mapDatabaseActionError(error, "Could not update comment."),
    };
  }
  if (!data) {
    return { ok: false, error: "Comment not found or not editable." };
  }

  revalidatePath(`/posts/${data.post_id}`);
  return {
    ok: true,
    data: {
      body: data.body,
      editedAt: data.edited_at ?? new Date().toISOString(),
    },
  };
}

export async function deleteCommentAction(
  commentId: string,
  postId: string
): Promise<ActionResult<{ commentsCount: number | null }>> {
  const auth = await requireFeedUser();
  if (!auth.ok) return auth;

  const parsedCommentId = uuidSchema.safeParse(commentId);
  const parsedPostId = uuidSchema.safeParse(postId);
  if (!parsedCommentId.success || !parsedPostId.success) {
    return { ok: false, error: "Invalid comment." };
  }

  // Soft delete with count: "exact" (no .select() so SELECT RLS deleted_at IS NULL
  // does not fail, while still detecting 0-row no-ops).
  const { error, count } = await auth.supabase
    .from("post_comments")
    .update({ deleted_at: new Date().toISOString() }, { count: "exact" })
    .eq("id", parsedCommentId.data)
    .eq("post_id", parsedPostId.data)
    .eq("author_id", auth.user.id)
    .is("deleted_at", null);

  if (error) {
    return {
      ok: false,
      error: mapDatabaseActionError(error, "Could not delete comment."),
    };
  }

  if (!count) {
    return { ok: false, error: "Comment not found or already deleted." };
  }

  const visibleCommentsCount = await getVisibleCommentCount(
    auth.supabase,
    parsedPostId.data
  );

  revalidatePath(`/posts/${parsedPostId.data}`);
  return {
    ok: true,
    data: { commentsCount: visibleCommentsCount },
  };
}

export async function reportContentAction(
  input: unknown
): Promise<ActionResult<null>> {
  const auth = await requireFeedUser();
  if (!auth.ok) return auth;

  const parsed = reportContentSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please select a valid report reason.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "feed:report",
    limit: 10,
    windowSeconds: 3600,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Report limit reached for this hour. Try again later.",
    };
  }

  const { targetType, targetId, reason, details } = parsed.data;
  const payload: Database["public"]["Tables"]["content_reports"]["Insert"] = {
    reporter_id: auth.user.id,
    target_type: targetType,
    post_id: targetType === "post" ? targetId : null,
    comment_id: targetType === "comment" ? targetId : null,
    reason,
    details: details || null,
    status: "open",
  };

  const { error } = await auth.supabase.from("content_reports").insert(payload);

  if (error) {
    if (error.code === "23505") {
      return {
        ok: true,
        data: null,
        message: "You have already submitted an open report for this content.",
      };
    }
    return {
      ok: false,
      error: mapDatabaseActionError(error, "Could not submit report."),
    };
  }

  return {
    ok: true,
    data: null,
    message: "Thank you. Your report has been submitted for safety review.",
  };
}

export async function loadMoreFeedAction(input: unknown): Promise<
  ActionResult<{
    items: PostCardItem[];
    hasMore: boolean;
    nextCursor: string | null;
  }>
> {
  const auth = await requireFeedUser();
  if (!auth.ok) return auth;

  const parsed = loadMoreFeedSchema.safeParse(input);
  if (
    !parsed.success ||
    (parsed.data.cursor && !decodeKeysetCursor(parsed.data.cursor))
  ) {
    return { ok: false, error: "Invalid feed pagination parameters." };
  }

  const page = await getPersonalizedFeed(auth.user.id, {
    mode: parsed.data.mode,
    category: parsed.data.category ?? null,
    cursor: parsed.data.cursor ?? null,
    limit: parsed.data.limit,
  });

  if (!page.schemaReady) {
    return {
      ok: false,
      error: "Phase 3 database migrations have not been applied yet.",
    };
  }

  return {
    ok: true,
    data: {
      items: page.items,
      hasMore: page.hasMore,
      nextCursor: page.nextCursor,
    },
  };
}

export async function loadMoreProfilePostsAction(input: unknown): Promise<
  ActionResult<{
    items: PostCardItem[];
    hasMore: boolean;
    nextCursor: string | null;
  }>
> {
  if (!isSupabaseConfigured()) {
    return { ok: false, error: "Supabase is not configured yet." };
  }

  const parsed = loadMoreProfilePostsSchema.safeParse(input);
  if (!parsed.success || !decodeKeysetCursor(parsed.data.cursor)) {
    return { ok: false, error: "Invalid pagination cursor." };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const page = await getProfilePosts(parsed.data.authorId, user?.id ?? null, {
    cursor: parsed.data.cursor,
    limit: parsed.data.limit,
  });

  if (!page.schemaReady) {
    return {
      ok: false,
      error: "Phase 3 database migrations have not been applied yet.",
    };
  }

  return {
    ok: true,
    data: {
      items: page.items,
      hasMore: page.hasMore,
      nextCursor: page.nextCursor,
    },
  };
}

export async function loadMoreSavedPostsAction(input: unknown): Promise<
  ActionResult<{
    items: PostCardItem[];
    hasMore: boolean;
    nextCursor: string | null;
  }>
> {
  const auth = await requireFeedUser();
  if (!auth.ok) return auth;

  const parsed = loadMoreSavedPostsSchema.safeParse(input);
  if (!parsed.success || !decodeKeysetCursor(parsed.data.cursor)) {
    return { ok: false, error: "Invalid pagination cursor." };
  }

  const page = await getSavedPostsFeed(auth.user.id, {
    cursor: parsed.data.cursor,
    limit: parsed.data.limit,
  });

  if (!page.schemaReady) {
    return {
      ok: false,
      error: "Phase 3 database migrations have not been applied yet.",
    };
  }

  return {
    ok: true,
    data: {
      items: page.items,
      hasMore: page.hasMore,
      nextCursor: page.nextCursor,
    },
  };
}

export async function loadMoreCommentsAction(input: unknown): Promise<
  ActionResult<{
    items: PostCommentItem[];
    hasMore: boolean;
    nextCursor: string | null;
  }>
> {
  if (!isSupabaseConfigured()) {
    return { ok: false, error: "Supabase is not configured yet." };
  }

  const parsed = loadMoreCommentsSchema.safeParse(input);
  if (
    !parsed.success ||
    (parsed.data.cursor && !decodeKeysetCursor(parsed.data.cursor))
  ) {
    return { ok: false, error: "Invalid comment pagination cursor." };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const page = await getPostComments(parsed.data.postId, user?.id ?? null, {
    cursor: parsed.data.cursor ?? null,
    limit: parsed.data.limit,
  });

  if (!page.schemaReady) {
    return {
      ok: false,
      error: "Phase 3 database migrations have not been applied yet.",
    };
  }

  return {
    ok: true,
    data: {
      items: page.items,
      hasMore: page.hasMore,
      nextCursor: page.nextCursor,
    },
  };
}
