-- ============================================================================
-- Phase 3 Migration 0009: Fail-Closed Posts/Engagement RLS, Feed & Edit RPCs
-- Prepared locally for review — DO NOT apply without explicit approval.
-- ============================================================================

-- 1. Atomic Post-Like Notification Deduplication Index
--    Created in 0009 (after 0008 commits the new notification_type_enum values)
--    to prevent SQLSTATE 55P04 while providing O(log N) race-proof dedup.
CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_post_like
  ON public.notifications (recipient_id, actor_id, entity_id)
  WHERE type = 'post_like' AND entity_type = 'post';

-- 2. Read/Audit Post Visibility Helper (private schema — never exposed via PostgREST)
--    Delegates social visibility to private.can_interact_with_post() and adds
--    read-only moderator/admin audit access strictly for SELECT policies.
--    Social writes (likes, comments, saves, reports) and personal feeds use
--    private.can_interact_with_post() directly so moderators never gain social
--    write privileges or see restricted posts in their personal feed.
CREATE OR REPLACE FUNCTION private.can_view_post(viewer_id uuid, p_post_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    private.can_interact_with_post(viewer_id, p_post_id)
    OR (
      private.is_moderator_or_admin()
      AND EXISTS (
        SELECT 1
        FROM public.posts p
        WHERE p.id = p_post_id
          AND p.deleted_at IS NULL
      )
    );
$$;

GRANT EXECUTE ON FUNCTION private.can_view_post(uuid, uuid) TO authenticated, anon;

-- 3. Enable Fail-Closed RLS on 100% of Phase 3 Tables
ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.content_reports ENABLE ROW LEVEL SECURITY;

-- 4. Posts RLS Policies (soft-delete only; hard DELETE is revoked in 0008)
DROP POLICY IF EXISTS "posts_select_visible" ON public.posts;
CREATE POLICY "posts_select_visible"
ON public.posts
FOR SELECT
TO authenticated, anon
USING (
  deleted_at IS NULL
  AND (
    author_id = (SELECT auth.uid())
    OR private.is_moderator_or_admin()
    OR (
      is_hidden = false
      AND private.can_view_profile((SELECT auth.uid()), author_id)
      AND (
        visibility = 'public'
        OR (
          visibility = 'followers'
          AND (
            private.is_following((SELECT auth.uid()), author_id)
            OR private.is_connected((SELECT auth.uid()), author_id)
          )
        )
        OR (
          visibility = 'connections'
          AND private.is_connected((SELECT auth.uid()), author_id)
        )
      )
    )
  )
);

DROP POLICY IF EXISTS "posts_insert_own" ON public.posts;
CREATE POLICY "posts_insert_own"
ON public.posts
FOR INSERT
TO authenticated
WITH CHECK (
  author_id = (SELECT auth.uid())
  AND deleted_at IS NULL
);

DROP POLICY IF EXISTS "posts_update_own" ON public.posts;
CREATE POLICY "posts_update_own"
ON public.posts
FOR UPDATE
TO authenticated
USING (
  author_id = (SELECT auth.uid())
  AND deleted_at IS NULL
)
WITH CHECK (
  author_id = (SELECT auth.uid())
);

-- Explicitly ensure no client hard-delete policy exists
DROP POLICY IF EXISTS "posts_delete_own" ON public.posts;

-- 5. Post Media RLS Policies
DROP POLICY IF EXISTS "post_media_select_visible" ON public.post_media;
CREATE POLICY "post_media_select_visible"
ON public.post_media
FOR SELECT
TO authenticated, anon
USING (private.can_view_post((SELECT auth.uid()), post_id));

DROP POLICY IF EXISTS "post_media_insert_own" ON public.post_media;
CREATE POLICY "post_media_insert_own"
ON public.post_media
FOR INSERT
TO authenticated
WITH CHECK (
  uploader_id = (SELECT auth.uid())
  AND EXISTS (
    SELECT 1
    FROM public.posts p
    WHERE p.id = post_id
      AND p.author_id = (SELECT auth.uid())
      AND p.deleted_at IS NULL
  )
);

DROP POLICY IF EXISTS "post_media_update_own" ON public.post_media;
CREATE POLICY "post_media_update_own"
ON public.post_media
FOR UPDATE
TO authenticated
USING (uploader_id = (SELECT auth.uid()))
WITH CHECK (uploader_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "post_media_delete_own" ON public.post_media;
CREATE POLICY "post_media_delete_own"
ON public.post_media
FOR DELETE
TO authenticated
USING (uploader_id = (SELECT auth.uid()));

-- 6. Post Likes RLS Policies
--    Reads respect profile privacy & blocks; writes require social post access
--    via can_interact_with_post (no moderator bypass onto private/blocked posts).
DROP POLICY IF EXISTS "post_likes_select_visible" ON public.post_likes;
CREATE POLICY "post_likes_select_visible"
ON public.post_likes
FOR SELECT
TO authenticated, anon
USING (
  private.can_view_post((SELECT auth.uid()), post_id)
  AND (
    user_id = (SELECT auth.uid())
    OR (
      NOT private.is_blocked((SELECT auth.uid()), user_id)
      AND private.can_view_profile((SELECT auth.uid()), user_id)
    )
  )
);

DROP POLICY IF EXISTS "post_likes_insert_authenticated" ON public.post_likes;
CREATE POLICY "post_likes_insert_authenticated"
ON public.post_likes
FOR INSERT
TO authenticated
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND private.can_interact_with_post((SELECT auth.uid()), post_id)
);

DROP POLICY IF EXISTS "post_likes_delete_own" ON public.post_likes;
CREATE POLICY "post_likes_delete_own"
ON public.post_likes
FOR DELETE
TO authenticated
USING (user_id = (SELECT auth.uid()));

-- 7. Post Comments RLS Policies (soft-delete only; hard DELETE revoked in 0008)
--    SELECT enforces commenter profile visibility (private/connections_only/
--    suspended) consistently with profiles_select_visible so no comment text or
--    author_id leaks and pagination never drops rows.
DROP POLICY IF EXISTS "post_comments_select_visible" ON public.post_comments;
CREATE POLICY "post_comments_select_visible"
ON public.post_comments
FOR SELECT
TO authenticated, anon
USING (
  deleted_at IS NULL
  AND private.can_view_post((SELECT auth.uid()), post_id)
  AND (
    author_id = (SELECT auth.uid())
    OR private.is_moderator_or_admin()
    OR (
      NOT private.is_blocked((SELECT auth.uid()), author_id)
      AND private.can_view_profile((SELECT auth.uid()), author_id)
    )
  )
);

DROP POLICY IF EXISTS "post_comments_insert_authenticated" ON public.post_comments;
CREATE POLICY "post_comments_insert_authenticated"
ON public.post_comments
FOR INSERT
TO authenticated
WITH CHECK (
  author_id = (SELECT auth.uid())
  AND deleted_at IS NULL
  AND private.can_interact_with_post((SELECT auth.uid()), post_id)
);

-- Own-comment updates (body edits are additionally gated by can_interact_with_post
-- inside handle_post_comment_before_write, while soft-deletion remains allowed).
DROP POLICY IF EXISTS "post_comments_update_own" ON public.post_comments;
CREATE POLICY "post_comments_update_own"
ON public.post_comments
FOR UPDATE
TO authenticated
USING (
  author_id = (SELECT auth.uid())
  AND deleted_at IS NULL
)
WITH CHECK (
  author_id = (SELECT auth.uid())
);

-- Explicitly ensure no client hard-delete policy exists
DROP POLICY IF EXISTS "post_comments_delete_own" ON public.post_comments;

-- 8. Saved Posts RLS Policies (strictly private to owner; social visibility enforced)
DROP POLICY IF EXISTS "saved_posts_select_own" ON public.saved_posts;
CREATE POLICY "saved_posts_select_own"
ON public.saved_posts
FOR SELECT
TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND private.can_interact_with_post((SELECT auth.uid()), post_id)
);

DROP POLICY IF EXISTS "saved_posts_insert_own" ON public.saved_posts;
CREATE POLICY "saved_posts_insert_own"
ON public.saved_posts
FOR INSERT
TO authenticated
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND private.can_interact_with_post((SELECT auth.uid()), post_id)
);

DROP POLICY IF EXISTS "saved_posts_delete_own" ON public.saved_posts;
CREATE POLICY "saved_posts_delete_own"
ON public.saved_posts
FOR DELETE
TO authenticated
USING (user_id = (SELECT auth.uid()));

-- 9. Content Reports RLS Policies (strictly private to reporter or moderators)
DROP POLICY IF EXISTS "content_reports_select_own_or_mod" ON public.content_reports;
CREATE POLICY "content_reports_select_own_or_mod"
ON public.content_reports
FOR SELECT
TO authenticated
USING (
  reporter_id = (SELECT auth.uid())
  OR private.is_moderator_or_admin()
);

DROP POLICY IF EXISTS "content_reports_insert_authenticated" ON public.content_reports;
CREATE POLICY "content_reports_insert_authenticated"
ON public.content_reports
FOR INSERT
TO authenticated
WITH CHECK (
  reporter_id = (SELECT auth.uid())
  AND status = 'open'
  AND (
    (
      target_type = 'post'
      AND post_id IS NOT NULL
      AND comment_id IS NULL
      AND private.can_interact_with_post((SELECT auth.uid()), post_id)
    )
    OR (
      target_type = 'comment'
      AND comment_id IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.post_comments c
        WHERE c.id = comment_id
          AND c.deleted_at IS NULL
          AND NOT private.is_blocked((SELECT auth.uid()), c.author_id)
          AND private.can_view_profile((SELECT auth.uid()), c.author_id)
          AND private.can_interact_with_post((SELECT auth.uid()), c.post_id)
      )
    )
  )
);

-- 10. Viewer-Scoped Visible Comment Counts RPC (SECURITY INVOKER — 100% RLS)
--     Computes exact per-viewer visible comment counts for a batch of posts
--     strictly under post_comments_select_visible RLS (excluding soft-deleted,
--     blocked, suspended, private-profile, non-connected connections_only
--     comments, and replies whose parent comment is not visible to the viewer).
--     Returns only posts with visible_comments_count > 0 (no existence oracle).
CREATE OR REPLACE FUNCTION public.get_visible_comment_counts(
  p_post_ids uuid[]
)
RETURNS TABLE (
  post_id uuid,
  visible_comments_count integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH bounded_ids AS (
    SELECT COALESCE(p_post_ids[1:60], '{}'::uuid[]) AS ids
  ),
  visible_comments AS (
    SELECT c.id, c.post_id, c.parent_comment_id
    FROM public.post_comments c
    CROSS JOIN bounded_ids b
    WHERE c.post_id = ANY(b.ids)
      AND c.deleted_at IS NULL
  )
  SELECT
    vc.post_id,
    COUNT(*)::integer AS visible_comments_count
  FROM visible_comments vc
  LEFT JOIN visible_comments parent
    ON parent.id = vc.parent_comment_id
    AND parent.post_id = vc.post_id
  WHERE vc.parent_comment_id IS NULL
     OR parent.id IS NOT NULL
  GROUP BY vc.post_id;
$$;

REVOKE ALL ON FUNCTION public.get_visible_comment_counts(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_visible_comment_counts(uuid[])
  TO authenticated, anon;

-- 11. Personalized Feed RPC (SECURITY INVOKER — 100% RLS + Social Visibility)
--     Explicitly uses private.can_interact_with_post() so moderators/admins
--     never receive restricted (private/followers/connections/private-profile/
--     suspended/blocked) posts in their personal social feed, and computes
--     viewer-scoped comments_count via get_visible_comment_counts() so hidden
--     private-profile or blocked comments are never revealed in counts.
CREATE OR REPLACE FUNCTION public.get_personalized_feed(
  p_mode text DEFAULT 'for_you',
  p_category public.post_category_enum DEFAULT NULL,
  p_cursor_created_at timestamptz DEFAULT NULL,
  p_cursor_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 15
)
RETURNS TABLE (
  id uuid,
  author_id uuid,
  body text,
  category public.post_category_enum,
  visibility public.post_visibility_enum,
  has_media boolean,
  likes_count integer,
  comments_count integer,
  saves_count integer,
  is_hidden boolean,
  edited_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_viewer_id uuid := (SELECT auth.uid());
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 15), 1), 51);
  v_mode text := CASE WHEN p_mode = 'following' THEN 'following' ELSE 'for_you' END;
BEGIN
  IF v_viewer_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH page_posts AS (
    SELECT
      p.id,
      p.author_id,
      p.body,
      p.category,
      p.visibility,
      p.has_media,
      p.likes_count,
      p.saves_count,
      p.is_hidden,
      p.edited_at,
      p.created_at,
      p.updated_at
    FROM public.posts p
    WHERE p.deleted_at IS NULL
      AND p.is_hidden = false
      AND private.can_interact_with_post(v_viewer_id, p.id)
      AND (p_category IS NULL OR p.category = p_category)
      AND (
        p_cursor_created_at IS NULL
        OR p_cursor_id IS NULL
        OR p.created_at < p_cursor_created_at
        OR (p.created_at = p_cursor_created_at AND p.id < p_cursor_id)
      )
      AND (
        v_mode = 'for_you'
        OR p.author_id = v_viewer_id
        OR EXISTS (
          SELECT 1
          FROM public.follows f
          WHERE f.follower_id = v_viewer_id
            AND f.following_id = p.author_id
        )
        OR EXISTS (
          SELECT 1
          FROM public.connections c
          WHERE c.status = 'accepted'
            AND (
              (c.requester_id = v_viewer_id AND c.addressee_id = p.author_id)
              OR (c.requester_id = p.author_id AND c.addressee_id = v_viewer_id)
            )
        )
      )
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT v_limit
  ),
  page_ids AS (
    SELECT COALESCE(array_agg(pp_id.id), '{}'::uuid[]) AS ids
    FROM page_posts pp_id
  ),
  visible_counts AS (
    SELECT vc.post_id, vc.visible_comments_count
    FROM page_ids pi
    CROSS JOIN LATERAL public.get_visible_comment_counts(pi.ids) vc
  )
  SELECT
    pp.id,
    pp.author_id,
    pp.body,
    pp.category,
    pp.visibility,
    pp.has_media,
    pp.likes_count,
    COALESCE(vc.visible_comments_count, 0) AS comments_count,
    pp.saves_count,
    pp.is_hidden,
    pp.edited_at,
    pp.created_at,
    pp.updated_at
  FROM page_posts pp
  LEFT JOIN visible_counts vc ON vc.post_id = pp.id
  ORDER BY pp.created_at DESC, pp.id DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_personalized_feed(
  text,
  public.post_category_enum,
  timestamptz,
  uuid,
  integer
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_personalized_feed(
  text,
  public.post_category_enum,
  timestamptz,
  uuid,
  integer
) TO authenticated;

-- 12. Atomic Post & Media Edit RPC (SECURITY INVOKER — Transactional & RLS-Safe)
--     Executes post text/category/visibility updates, removed media deletions,
--     sort_order compaction, and new media insertions atomically inside one
--     transaction. If any step fails, all DB changes roll back so existing
--     Storage files are NEVER deleted before replacement succeeds.
CREATE OR REPLACE FUNCTION public.update_post_with_media(
  p_post_id uuid,
  p_body text,
  p_category public.post_category_enum,
  p_visibility public.post_visibility_enum,
  p_removed_media_ids uuid[] DEFAULT '{}'::uuid[],
  p_added_media jsonb DEFAULT '[]'::jsonb
)
RETURNS TABLE (
  removed_storage_paths text[]
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_locked_post_id uuid;
  v_clean_body text := COALESCE(p_body, '');
  v_removed_filter uuid[] := COALESCE(p_removed_media_ids, '{}'::uuid[]);
  v_added_json jsonb := COALESCE(p_added_media, '[]'::jsonb);
  v_added_count integer := 0;
  v_kept_count integer := 0;
  v_max_kept_order integer := -1;
  v_final_count integer := 0;
  v_base_order integer := 0;
  v_idx integer := 0;
  v_removed_ids uuid[] := '{}'::uuid[];
  v_removed_paths text[] := '{}'::text[];
  v_kept_row record;
  v_elem jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF jsonb_typeof(v_added_json) <> 'array' THEN
    RAISE EXCEPTION 'Invalid media payload' USING ERRCODE = '22023';
  END IF;

  v_added_count := jsonb_array_length(v_added_json);

  SELECT p.id
  INTO v_locked_post_id
  FROM public.posts p
  WHERE p.id = p_post_id
    AND p.author_id = v_uid
    AND p.deleted_at IS NULL
  FOR UPDATE;

  IF v_locked_post_id IS NULL THEN
    RAISE EXCEPTION 'You do not have permission to edit this post'
      USING ERRCODE = '42501';
  END IF;

  SELECT
    COALESCE(array_agg(pm.id) FILTER (WHERE pm.id = ANY(v_removed_filter)), '{}'::uuid[]),
    COALESCE(array_agg(pm.storage_path) FILTER (WHERE pm.id = ANY(v_removed_filter)), '{}'::text[]),
    COUNT(*) FILTER (WHERE NOT (pm.id = ANY(v_removed_filter))),
    COALESCE(MAX(pm.sort_order) FILTER (WHERE NOT (pm.id = ANY(v_removed_filter))), -1)
  INTO v_removed_ids, v_removed_paths, v_kept_count, v_max_kept_order
  FROM public.post_media pm
  WHERE pm.post_id = p_post_id
    AND pm.uploader_id = v_uid;

  v_final_count := v_kept_count + v_added_count;

  IF v_final_count > 10 THEN
    RAISE EXCEPTION 'A post can include at most 10 images' USING ERRCODE = '23514';
  END IF;

  IF char_length(trim(v_clean_body)) < 1 AND v_final_count = 0 THEN
    RAISE EXCEPTION 'A post must contain text or at least one image'
      USING ERRCODE = '23514';
  END IF;

  -- When body is non-empty, update post text first so removing all media sets
  -- has_media = false cleanly without violating posts_content_required.
  IF char_length(trim(v_clean_body)) >= 1 THEN
    UPDATE public.posts
    SET
      body = v_clean_body,
      category = p_category,
      visibility = p_visibility
    WHERE id = p_post_id
      AND author_id = v_uid
      AND deleted_at IS NULL;
  END IF;

  IF array_length(v_removed_ids, 1) IS NOT NULL THEN
    DELETE FROM public.post_media
    WHERE post_id = p_post_id
      AND uploader_id = v_uid
      AND id = ANY(v_removed_ids);
  END IF;

  -- Compact kept media sort_order monotonically downward when needed so new
  -- items fit within 0..9 without unique constraint collisions.
  IF v_added_count > 0 THEN
    IF v_max_kept_order + 1 + v_added_count > 10 THEN
      v_idx := 0;
      FOR v_kept_row IN
        SELECT pm.id, pm.sort_order
        FROM public.post_media pm
        WHERE pm.post_id = p_post_id
          AND pm.uploader_id = v_uid
        ORDER BY pm.sort_order ASC
      LOOP
        IF v_kept_row.sort_order <> v_idx THEN
          UPDATE public.post_media
          SET sort_order = v_idx
          WHERE id = v_kept_row.id
            AND uploader_id = v_uid;
        END IF;
        v_idx := v_idx + 1;
      END LOOP;
      v_base_order := v_kept_count;
    ELSE
      v_base_order := v_max_kept_order + 1;
    END IF;

    v_idx := 0;
    FOR v_elem IN SELECT value FROM jsonb_array_elements(v_added_json)
    LOOP
      INSERT INTO public.post_media (
        post_id,
        uploader_id,
        storage_bucket,
        storage_path,
        mime_type,
        byte_size,
        width,
        height,
        alt_text,
        sort_order
      )
      VALUES (
        p_post_id,
        v_uid,
        'post-media',
        v_elem ->> 'storage_path',
        v_elem ->> 'mime_type',
        (v_elem ->> 'byte_size')::integer,
        NULLIF(v_elem ->> 'width', '')::integer,
        NULLIF(v_elem ->> 'height', '')::integer,
        NULLIF(trim(COALESCE(v_elem ->> 'alt_text', '')), ''),
        v_base_order + v_idx
      );
      v_idx := v_idx + 1;
    END LOOP;
  END IF;

  -- When body is empty (captionless photo post), update post fields AFTER
  -- inserting media so has_media = true is already satisfied.
  IF char_length(trim(v_clean_body)) < 1 THEN
    UPDATE public.posts
    SET
      body = '',
      category = p_category,
      visibility = p_visibility
    WHERE id = p_post_id
      AND author_id = v_uid
      AND deleted_at IS NULL;
  END IF;

  RETURN QUERY SELECT v_removed_paths;
END;
$$;

REVOKE ALL ON FUNCTION public.update_post_with_media(
  uuid,
  text,
  public.post_category_enum,
  public.post_visibility_enum,
  uuid[],
  jsonb
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.update_post_with_media(
  uuid,
  text,
  public.post_category_enum,
  public.post_visibility_enum,
  uuid[],
  jsonb
) TO authenticated;
