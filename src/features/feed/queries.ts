import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isMissingSchemaError } from "@/lib/supabase/errors";
import { isSupabaseConfigured } from "@/lib/env";
import {
  AVATAR_BUCKET,
  getPublicStorageUrl,
  POST_MEDIA_BUCKET,
  POST_MEDIA_SIGNED_URL_TTL_SECONDS,
} from "@/lib/supabase/storage";
import type {
  PostCategoryEnum,
  PostCommentRow,
  PostVisibilityEnum,
  UserRoleEnum,
} from "@/types/database.types";
import { decodeKeysetCursor, encodeKeysetCursor } from "./schemas";
import type {
  CommentsPageResult,
  FeedMode,
  FeedPageResult,
  PostAuthorSummary,
  PostCardItem,
  PostCommentItem,
  PostMediaItem,
} from "./types";

const SIGNED_URL_TTL_SECONDS = POST_MEDIA_SIGNED_URL_TTL_SECONDS;

interface RawPostRecord {
  id: string;
  author_id: string;
  body: string;
  category: PostCategoryEnum;
  visibility: PostVisibilityEnum;
  has_media: boolean;
  likes_count: number;
  comments_count?: number;
  saves_count: number;
  is_hidden: boolean;
  edited_at: string | null;
  created_at: string;
}

type SupabaseClientType = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/**
 * Queries viewer-scoped visible comment counts strictly under caller RLS
 * (excluding private-profile, non-connected connections_only, suspended,
 * blocked, soft-deleted comments, and replies whose parent is hidden).
 * Fails closed to 0 per post on error so raw totals are never exposed.
 */
export async function getVisibleCommentCountsMap(
  supabase: SupabaseClientType,
  postIds: string[]
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const uniqueIds = Array.from(new Set(postIds));
  if (uniqueIds.length === 0) return counts;

  const { data, error } = await supabase.rpc("get_visible_comment_counts", {
    p_post_ids: uniqueIds,
  });

  if (error || !data) {
    return counts;
  }

  for (const row of data) {
    counts.set(row.post_id, row.visible_comments_count);
  }
  return counts;
}

export async function getVisibleCommentCount(
  supabase: SupabaseClientType,
  postId: string
): Promise<number | null> {
  const { data, error } = await supabase.rpc("get_visible_comment_counts", {
    p_post_ids: [postId],
  });
  if (error) return null;
  const match = (data ?? []).find((row) => row.post_id === postId);
  return match?.visible_comments_count ?? 0;
}

function toAuthorSummary(row: {
  id: string;
  username: string;
  full_name: string;
  headline: string | null;
  avatar_path: string | null;
  primary_role: UserRoleEnum;
  is_verified: boolean;
  search_indexable: boolean;
}): PostAuthorSummary {
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name || `@${row.username}`,
    headline: row.headline,
    avatarUrl: getPublicStorageUrl(AVATAR_BUCKET, row.avatar_path),
    primaryRole: row.primary_role,
    isVerified: row.is_verified,
    searchIndexable: row.search_indexable,
  };
}

/**
 * Batched zero-N+1 hydrator for post feeds, profile posts, saved posts, and
 * single-post pages. Signs private post-media URLs in a single storage request
 * under the caller's verified session so storage RLS enforces post visibility.
 */
export async function hydratePosts(
  supabase: SupabaseClientType,
  rawPosts: RawPostRecord[],
  viewerId: string | null,
  options: { precomputedCommentCounts?: boolean } = {}
): Promise<PostCardItem[]> {
  if (rawPosts.length === 0) return [];

  const postIds = rawPosts.map((p) => p.id);
  const authorIds = Array.from(new Set(rawPosts.map((p) => p.author_id)));
  const precomputed = Boolean(options.precomputedCommentCounts);

  const [authorsRes, mediaRes, likesRes, savesRes, visibleCommentCounts] =
    await Promise.all([
      supabase
        .from("profiles")
        .select(
          "id, username, full_name, headline, avatar_path, primary_role, is_verified, search_indexable"
        )
        .in("id", authorIds),
      supabase
        .from("post_media")
        .select(
          "id, post_id, storage_path, mime_type, byte_size, width, height, alt_text, sort_order"
        )
        .in("post_id", postIds)
        .order("sort_order", { ascending: true }),
      viewerId
        ? supabase
            .from("post_likes")
            .select("post_id")
            .eq("user_id", viewerId)
            .in("post_id", postIds)
        : Promise.resolve({ data: [] as Array<{ post_id: string }> }),
      viewerId
        ? supabase
            .from("saved_posts")
            .select("post_id")
            .eq("user_id", viewerId)
            .in("post_id", postIds)
        : Promise.resolve({ data: [] as Array<{ post_id: string }> }),
      precomputed
        ? Promise.resolve(new Map<string, number>())
        : getVisibleCommentCountsMap(supabase, postIds),
    ]);

  const authorMap = new Map<string, PostAuthorSummary>();
  for (const row of authorsRes.data ?? []) {
    authorMap.set(row.id, toAuthorSummary(row));
  }

  const rawMedia = mediaRes.data ?? [];
  const signedUrlMap = new Map<string, string>();
  if (rawMedia.length > 0) {
    const paths = Array.from(new Set(rawMedia.map((m) => m.storage_path)));
    const { data: signedList } = await supabase.storage
      .from(POST_MEDIA_BUCKET)
      .createSignedUrls(paths, SIGNED_URL_TTL_SECONDS);

    for (const entry of signedList ?? []) {
      if (entry.path && entry.signedUrl) {
        signedUrlMap.set(entry.path, entry.signedUrl);
      }
    }
  }

  const mediaByPost = new Map<string, PostMediaItem[]>();
  for (const row of rawMedia) {
    const list = mediaByPost.get(row.post_id) ?? [];
    list.push({
      id: row.id,
      storagePath: row.storage_path,
      signedUrl: signedUrlMap.get(row.storage_path) ?? null,
      mimeType: row.mime_type,
      byteSize: row.byte_size,
      width: row.width,
      height: row.height,
      altText: row.alt_text,
      sortOrder: row.sort_order,
    });
    mediaByPost.set(row.post_id, list);
  }

  const likedSet = new Set((likesRes.data ?? []).map((r) => r.post_id));
  const savedSet = new Set((savesRes.data ?? []).map((r) => r.post_id));

  const hydrated: PostCardItem[] = [];
  for (const post of rawPosts) {
    const author = authorMap.get(post.author_id);
    if (!author) continue;
    const media = mediaByPost.get(post.id) ?? [];
    hydrated.push({
      id: post.id,
      author,
      body: post.body,
      category: post.category,
      visibility: post.visibility,
      hasMedia: post.has_media || media.length > 0,
      media,
      likesCount: post.likes_count,
      commentsCount: precomputed
        ? (post.comments_count ?? 0)
        : (visibleCommentCounts.get(post.id) ?? 0),
      savesCount: post.saves_count,
      likedByViewer: likedSet.has(post.id),
      savedByViewer: savedSet.has(post.id),
      isHidden: post.is_hidden,
      isAuthor: viewerId === post.author_id,
      editedAt: post.edited_at,
      createdAt: post.created_at,
    });
  }

  return hydrated;
}

export async function getPersonalizedFeed(
  viewerId: string | null,
  options: {
    mode?: FeedMode;
    category?: PostCategoryEnum | null;
    cursor?: string | null;
    limit?: number;
  } = {}
): Promise<FeedPageResult> {
  if (!isSupabaseConfigured() || !viewerId) {
    return {
      schemaReady: isSupabaseConfigured(),
      items: [],
      hasMore: false,
      nextCursor: null,
    };
  }

  const safeLimit = Math.min(Math.max(Math.trunc(options.limit ?? 15) || 15, 1), 30);
  const mode: FeedMode = options.mode === "following" ? "following" : "for_you";
  const decodedCursor = options.cursor
    ? decodeKeysetCursor(options.cursor)
    : null;

  if (options.cursor && !decodedCursor) {
    return { schemaReady: true, items: [], hasMore: false, nextCursor: null };
  }

  const supabase = await createSupabaseServerClient();
  const { data: rpcData, error: rpcError } = await supabase.rpc(
    "get_personalized_feed",
    {
      p_mode: mode,
      p_category: options.category ?? null,
      p_cursor_created_at: decodedCursor?.createdAt ?? null,
      p_cursor_id: decodedCursor?.id ?? null,
      p_limit: safeLimit + 1,
    }
  );

  if (isMissingSchemaError(rpcError)) {
    return { schemaReady: false, items: [], hasMore: false, nextCursor: null };
  }

  if (rpcError || !rpcData) {
    return { schemaReady: true, items: [], hasMore: false, nextCursor: null };
  }

  const hasMore = rpcData.length > safeLimit;
  const pageRows = hasMore ? rpcData.slice(0, safeLimit) : rpcData;
  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor =
    hasMore && lastRow
      ? encodeKeysetCursor({ createdAt: lastRow.created_at, id: lastRow.id })
      : null;

  const items = await hydratePosts(supabase, pageRows, viewerId, {
    precomputedCommentCounts: true,
  });
  return { schemaReady: true, items, hasMore, nextCursor };
}

export async function getProfilePosts(
  authorId: string,
  viewerId: string | null,
  options: { cursor?: string | null; limit?: number } = {}
): Promise<FeedPageResult> {
  if (!isSupabaseConfigured()) {
    return { schemaReady: false, items: [], hasMore: false, nextCursor: null };
  }

  const safeLimit = Math.min(Math.max(Math.trunc(options.limit ?? 15) || 15, 1), 30);
  const decodedCursor = options.cursor
    ? decodeKeysetCursor(options.cursor)
    : null;

  if (options.cursor && !decodedCursor) {
    return { schemaReady: true, items: [], hasMore: false, nextCursor: null };
  }

  const supabase = await createSupabaseServerClient();
  let query = supabase
    .from("posts")
    .select(
      "id, author_id, body, category, visibility, has_media, likes_count, saves_count, is_hidden, edited_at, created_at"
    )
    .eq("author_id", authorId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(safeLimit + 1);

  if (viewerId !== authorId) {
    query = query.eq("is_hidden", false);
  }

  if (decodedCursor) {
    query = query.or(
      `created_at.lt."${decodedCursor.createdAt}",and(created_at.eq."${decodedCursor.createdAt}",id.lt."${decodedCursor.id}")`
    );
  }

  const { data, error } = await query;
  if (isMissingSchemaError(error)) {
    return { schemaReady: false, items: [], hasMore: false, nextCursor: null };
  }
  if (error || !data) {
    return { schemaReady: true, items: [], hasMore: false, nextCursor: null };
  }

  const hasMore = data.length > safeLimit;
  const pageRows = hasMore ? data.slice(0, safeLimit) : data;
  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor =
    hasMore && lastRow
      ? encodeKeysetCursor({ createdAt: lastRow.created_at, id: lastRow.id })
      : null;

  const items = await hydratePosts(supabase, pageRows, viewerId);
  return { schemaReady: true, items, hasMore, nextCursor };
}

export async function getPostById(
  postId: string,
  viewerId: string | null
): Promise<{ schemaReady: boolean; post: PostCardItem | null }> {
  if (!isSupabaseConfigured()) {
    return { schemaReady: false, post: null };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("posts")
    .select(
      "id, author_id, body, category, visibility, has_media, likes_count, saves_count, is_hidden, edited_at, created_at"
    )
    .eq("id", postId)
    .is("deleted_at", null)
    .maybeSingle();

  if (isMissingSchemaError(error)) {
    return { schemaReady: false, post: null };
  }
  if (error || !data) {
    return { schemaReady: true, post: null };
  }

  const items = await hydratePosts(supabase, [data], viewerId);
  return { schemaReady: true, post: items[0] ?? null };
}

export async function getSavedPostsFeed(
  viewerId: string | null,
  options: { cursor?: string | null; limit?: number } = {}
): Promise<FeedPageResult> {
  if (!isSupabaseConfigured() || !viewerId) {
    return {
      schemaReady: isSupabaseConfigured(),
      items: [],
      hasMore: false,
      nextCursor: null,
    };
  }

  const safeLimit = Math.min(Math.max(Math.trunc(options.limit ?? 15) || 15, 1), 30);
  const decodedCursor = options.cursor
    ? decodeKeysetCursor(options.cursor)
    : null;

  if (options.cursor && !decodedCursor) {
    return { schemaReady: true, items: [], hasMore: false, nextCursor: null };
  }

  const supabase = await createSupabaseServerClient();
  let query = supabase
    .from("saved_posts")
    .select("post_id, created_at")
    .eq("user_id", viewerId)
    .order("created_at", { ascending: false })
    .order("post_id", { ascending: false })
    .limit(safeLimit + 1);

  if (decodedCursor) {
    query = query.or(
      `created_at.lt."${decodedCursor.createdAt}",and(created_at.eq."${decodedCursor.createdAt}",post_id.lt."${decodedCursor.id}")`
    );
  }

  const { data: savedRows, error: savedError } = await query;
  if (isMissingSchemaError(savedError)) {
    return { schemaReady: false, items: [], hasMore: false, nextCursor: null };
  }
  if (savedError || !savedRows || savedRows.length === 0) {
    return { schemaReady: true, items: [], hasMore: false, nextCursor: null };
  }

  const hasMore = savedRows.length > safeLimit;
  const pageSaved = hasMore ? savedRows.slice(0, safeLimit) : savedRows;
  const lastSaved = pageSaved[pageSaved.length - 1];
  const nextCursor =
    hasMore && lastSaved
      ? encodeKeysetCursor({
          createdAt: lastSaved.created_at,
          id: lastSaved.post_id,
        })
      : null;

  const orderedPostIds = pageSaved.map((r) => r.post_id);
  const { data: postsData, error: postsError } = await supabase
    .from("posts")
    .select(
      "id, author_id, body, category, visibility, has_media, likes_count, saves_count, is_hidden, edited_at, created_at"
    )
    .in("id", orderedPostIds)
    .is("deleted_at", null);

  if (isMissingSchemaError(postsError)) {
    return { schemaReady: false, items: [], hasMore: false, nextCursor: null };
  }

  const postsById = new Map((postsData ?? []).map((p) => [p.id, p]));
  const orderedRawPosts: RawPostRecord[] = [];
  for (const id of orderedPostIds) {
    const found = postsById.get(id);
    if (found) orderedRawPosts.push(found);
  }

  const items = await hydratePosts(supabase, orderedRawPosts, viewerId);
  return { schemaReady: true, items, hasMore, nextCursor };
}

export async function getPostComments(
  postId: string,
  viewerId: string | null,
  options: { cursor?: string | null; limit?: number } = {}
): Promise<CommentsPageResult> {
  if (!isSupabaseConfigured()) {
    return { schemaReady: false, items: [], hasMore: false, nextCursor: null };
  }

  const safeLimit = Math.min(Math.max(Math.trunc(options.limit ?? 15) || 15, 1), 50);
  const decodedCursor = options.cursor
    ? decodeKeysetCursor(options.cursor)
    : null;

  if (options.cursor && !decodedCursor) {
    return { schemaReady: true, items: [], hasMore: false, nextCursor: null };
  }

  const supabase = await createSupabaseServerClient();
  let topQuery = supabase
    .from("post_comments")
    .select("*")
    .eq("post_id", postId)
    .is("parent_comment_id", null)
    .is("deleted_at", null)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(safeLimit + 1);

  if (decodedCursor) {
    topQuery = topQuery.or(
      `created_at.gt."${decodedCursor.createdAt}",and(created_at.eq."${decodedCursor.createdAt}",id.gt."${decodedCursor.id}")`
    );
  }

  const { data: topRows, error: topError } = await topQuery;
  if (isMissingSchemaError(topError)) {
    return { schemaReady: false, items: [], hasMore: false, nextCursor: null };
  }
  if (topError || !topRows || topRows.length === 0) {
    return { schemaReady: true, items: [], hasMore: false, nextCursor: null };
  }

  const hasMore = topRows.length > safeLimit;
  const pageTopRows = hasMore ? topRows.slice(0, safeLimit) : topRows;
  const lastRow = pageTopRows[pageTopRows.length - 1];
  const nextCursor =
    hasMore && lastRow
      ? encodeKeysetCursor({ createdAt: lastRow.created_at, id: lastRow.id })
      : null;

  const parentIds = pageTopRows.map((c) => c.id);
  const { data: replyRows } = await supabase
    .from("post_comments")
    .select("*")
    .eq("post_id", postId)
    .in("parent_comment_id", parentIds)
    .is("deleted_at", null)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });

  const allComments: PostCommentRow[] = [...pageTopRows, ...(replyRows ?? [])];
  const authorIds = Array.from(new Set(allComments.map((c) => c.author_id)));

  const { data: authorsData } = await supabase
    .from("profiles")
    .select(
      "id, username, full_name, headline, avatar_path, primary_role, is_verified, search_indexable"
    )
    .in("id", authorIds);

  const authorMap = new Map<string, PostAuthorSummary>();
  for (const row of authorsData ?? []) {
    authorMap.set(row.id, toAuthorSummary(row));
  }

  // post_comments_select_visible enforces profile visibility at the DB layer,
  // matching profiles_select_visible. As a defense-in-depth fallback against a
  // concurrent privacy change between the two reads, keep page integrity clean.
  function fallbackAuthor(authorId: string): PostAuthorSummary {
    return {
      id: authorId,
      username: "founder",
      fullName: "Founder",
      headline: null,
      avatarUrl: null,
      primaryRole: "founder",
      isVerified: false,
      searchIndexable: false,
    };
  }

  const repliesByParent = new Map<string, PostCommentItem[]>();
  for (const reply of replyRows ?? []) {
    if (!reply.parent_comment_id) continue;
    const author = authorMap.get(reply.author_id) ?? fallbackAuthor(reply.author_id);
    const bucket = repliesByParent.get(reply.parent_comment_id) ?? [];
    bucket.push({
      id: reply.id,
      postId: reply.post_id,
      parentCommentId: reply.parent_comment_id,
      author,
      body: reply.body,
      isAuthor: viewerId === reply.author_id,
      editedAt: reply.edited_at,
      createdAt: reply.created_at,
      replies: [],
    });
    repliesByParent.set(reply.parent_comment_id, bucket);
  }

  const items: PostCommentItem[] = [];
  for (const comment of pageTopRows) {
    const author =
      authorMap.get(comment.author_id) ?? fallbackAuthor(comment.author_id);
    items.push({
      id: comment.id,
      postId: comment.post_id,
      parentCommentId: null,
      author,
      body: comment.body,
      isAuthor: viewerId === comment.author_id,
      editedAt: comment.edited_at,
      createdAt: comment.created_at,
      replies: repliesByParent.get(comment.id) ?? [],
    });
  }

  return { schemaReady: true, items, hasMore, nextCursor };
}
