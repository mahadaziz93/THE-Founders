-- ============================================================================
-- Phase 3 Migration 0008: Posts, Media, Likes, Comments, Saved Posts & Reports
-- Prepared locally for review — DO NOT apply without explicit approval.
-- ============================================================================

-- 1. Phase 3 Domain Enums (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'post_category_enum') THEN
    CREATE TYPE public.post_category_enum AS ENUM (
      'build_in_public',
      'product_launch',
      'fundraising',
      'hiring',
      'lessons_learned',
      'industry_insight',
      'question',
      'general'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'post_visibility_enum') THEN
    CREATE TYPE public.post_visibility_enum AS ENUM (
      'public',
      'followers',
      'connections',
      'private'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'report_target_type_enum') THEN
    CREATE TYPE public.report_target_type_enum AS ENUM (
      'post',
      'comment'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'report_reason_enum') THEN
    CREATE TYPE public.report_reason_enum AS ENUM (
      'spam',
      'harassment',
      'misinformation',
      'inappropriate_content',
      'impersonation',
      'intellectual_property',
      'other'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'report_status_enum') THEN
    CREATE TYPE public.report_status_enum AS ENUM (
      'open',
      'reviewing',
      'resolved',
      'dismissed'
    );
  END IF;
END
$$;

-- Extend existing notification_type_enum safely for post/comment engagement.
-- Note: Any partial index referencing these new enum labels is placed in
-- migration 0009 so this enum extension commits first (avoiding SQLSTATE 55P04).
ALTER TYPE public.notification_type_enum ADD VALUE IF NOT EXISTS 'post_like';
ALTER TYPE public.notification_type_enum ADD VALUE IF NOT EXISTS 'post_comment';
ALTER TYPE public.notification_type_enum ADD VALUE IF NOT EXISTS 'comment_reply';

-- 2. Posts Table
CREATE TABLE IF NOT EXISTS public.posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  body text NOT NULL DEFAULT '',
  category public.post_category_enum NOT NULL DEFAULT 'general',
  visibility public.post_visibility_enum NOT NULL DEFAULT 'public',
  has_media boolean NOT NULL DEFAULT false,
  likes_count integer NOT NULL DEFAULT 0 CHECK (likes_count >= 0),
  comments_count integer NOT NULL DEFAULT 0 CHECK (comments_count >= 0),
  saves_count integer NOT NULL DEFAULT 0 CHECK (saves_count >= 0),
  is_hidden boolean NOT NULL DEFAULT false,
  edited_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),

  CONSTRAINT posts_body_len CHECK (char_length(body) <= 3000),
  CONSTRAINT posts_content_required CHECK (
    char_length(trim(body)) >= 1 OR has_media = true
  )
);

CREATE INDEX IF NOT EXISTS idx_posts_feed_created_id
  ON public.posts (created_at DESC, id DESC)
  WHERE deleted_at IS NULL AND is_hidden = false;

CREATE INDEX IF NOT EXISTS idx_posts_author_created_id
  ON public.posts (author_id, created_at DESC, id DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_posts_category_created_id
  ON public.posts (category, created_at DESC, id DESC)
  WHERE deleted_at IS NULL AND is_hidden = false;

-- Social post visibility helper (NO moderator/admin bypass).
-- Used for personalized feeds, social engagement writes (likes, comments,
-- saves, reports), and reply notifications. Strictly enforces author profile
-- visibility, non-suspension, bidirectional blocks, non-hidden/non-deleted
-- state, and post audience rules for every caller including moderators/admins.
CREATE OR REPLACE FUNCTION private.can_interact_with_post(
  viewer_id uuid,
  p_post_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.posts p
    INNER JOIN public.profiles author ON author.id = p.author_id
    WHERE p.id = p_post_id
      AND p.deleted_at IS NULL
      AND (
        p.author_id = viewer_id
        OR (
          p.is_hidden = false
          AND (author.suspended_until IS NULL OR author.suspended_until <= NOW())
          AND NOT private.is_blocked(viewer_id, p.author_id)
          AND (
            author.account_visibility = 'public'
            OR (
              author.account_visibility = 'connections_only'
              AND private.is_connected(viewer_id, p.author_id)
            )
          )
          AND (
            p.visibility = 'public'
            OR (
              p.visibility = 'followers'
              AND (
                private.is_following(viewer_id, p.author_id)
                OR private.is_connected(viewer_id, p.author_id)
              )
            )
            OR (
              p.visibility = 'connections'
              AND private.is_connected(viewer_id, p.author_id)
            )
          )
        )
      )
  );
$$;

GRANT EXECUTE ON FUNCTION private.can_interact_with_post(uuid, uuid)
  TO authenticated, anon;

-- Remove blanket updated_at trigger so engagement counter bumps (likes,
-- comments, saves) do not overwrite posts.updated_at; guard_post_columns
-- stamps updated_at/edited_at strictly on content/state transitions.
DROP TRIGGER IF EXISTS trg_posts_updated_at ON public.posts;

-- Protect server-managed & immutable post fields on both INSERT and UPDATE.
-- Runs as SECURITY INVOKER so trusted SECURITY DEFINER triggers (running as
-- postgres/supabase_admin) can update counters and has_media while direct
-- client mutations to counters, timestamps, author_id, edited_at, and
-- has_media (on UPDATE) are blocked.
CREATE OR REPLACE FUNCTION public.guard_post_immutable_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
BEGIN
  IF current_user IN ('service_role', 'postgres', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  v_uid := (SELECT auth.uid());

  IF TG_OP = 'INSERT' THEN
    IF v_uid IS NULL OR NEW.author_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Unauthorized post creation' USING ERRCODE = '42501';
    END IF;

    NEW.likes_count := 0;
    NEW.comments_count := 0;
    NEW.saves_count := 0;
    NEW.edited_at := NULL;
    NEW.deleted_at := NULL;
    NEW.created_at := NOW();
    NEW.updated_at := NOW();
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF v_uid IS NULL OR OLD.author_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Modification of protected post fields is not permitted'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Deleted posts cannot be modified'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.author_id IS DISTINCT FROM OLD.author_id
      OR NEW.created_at IS DISTINCT FROM OLD.created_at
      OR NEW.likes_count IS DISTINCT FROM OLD.likes_count
      OR NEW.comments_count IS DISTINCT FROM OLD.comments_count
      OR NEW.saves_count IS DISTINCT FROM OLD.saves_count
      OR NEW.has_media IS DISTINCT FROM OLD.has_media
      OR NEW.edited_at IS DISTINCT FROM OLD.edited_at
      OR NEW.updated_at IS DISTINCT FROM OLD.updated_at
    THEN
      RAISE EXCEPTION 'Modification of protected post fields is not permitted'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.body IS DISTINCT FROM OLD.body
      OR NEW.category IS DISTINCT FROM OLD.category
      OR NEW.visibility IS DISTINCT FROM OLD.visibility
    THEN
      NEW.edited_at := NOW();
    END IF;

    IF NEW.deleted_at IS NOT NULL THEN
      NEW.deleted_at := NOW();
    END IF;

    NEW.updated_at := NOW();
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_post_immutable_columns ON public.posts;
CREATE TRIGGER trg_guard_post_immutable_columns
  BEFORE INSERT OR UPDATE ON public.posts
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_post_immutable_columns();

-- Least-privilege column grants:
-- - Clients cannot SELECT raw denormalized posts.comments_count directly
--   (preventing private-profile or blocked-user comments from leaking via
--   PostgREST; viewer-scoped counts are served via get_visible_comment_counts()
--   and get_personalized_feed() under caller RLS)
-- - Clients cannot forge counters, created_at, edited_at, or deleted_at on INSERT
-- - Clients cannot overwrite edited_at, updated_at, has_media, or counters on UPDATE
-- - Clients cannot hard-DELETE posts (soft-delete only via deleted_at so
--   content_reports audit evidence cannot be wiped via ON DELETE CASCADE)
REVOKE SELECT, INSERT, UPDATE, DELETE ON public.posts FROM authenticated, anon;
GRANT SELECT (
  id,
  author_id,
  body,
  category,
  visibility,
  has_media,
  likes_count,
  saves_count,
  is_hidden,
  edited_at,
  deleted_at,
  created_at,
  updated_at
) ON public.posts TO authenticated, anon;
GRANT INSERT (
  author_id,
  body,
  category,
  visibility,
  has_media,
  is_hidden
) ON public.posts TO authenticated;
GRANT UPDATE (
  body,
  category,
  visibility,
  is_hidden,
  deleted_at
) ON public.posts TO authenticated;

-- 3. Post Media Table (ordered single image or multi-image carousel up to 10 items)
CREATE TABLE IF NOT EXISTS public.post_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  uploader_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  storage_bucket text NOT NULL DEFAULT 'post-media',
  storage_path text NOT NULL UNIQUE,
  mime_type text NOT NULL,
  byte_size integer NOT NULL,
  width integer,
  height integer,
  alt_text text,
  sort_order smallint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT NOW(),

  CONSTRAINT post_media_bucket_valid CHECK (storage_bucket = 'post-media'),
  CONSTRAINT post_media_mime_valid CHECK (
    mime_type IN ('image/jpeg', 'image/png', 'image/webp')
  ),
  CONSTRAINT post_media_size_valid CHECK (byte_size > 0 AND byte_size <= 8388608),
  CONSTRAINT post_media_dims_valid CHECK (
    (width IS NULL OR (width > 0 AND width <= 12000))
    AND (height IS NULL OR (height > 0 AND height <= 12000))
  ),
  CONSTRAINT post_media_alt_len CHECK (
    alt_text IS NULL OR char_length(alt_text) <= 300
  ),
  CONSTRAINT post_media_order_valid CHECK (sort_order BETWEEN 0 AND 9),
  CONSTRAINT post_media_path_owner_format CHECK (
    storage_path ~ (
      '^' || uploader_id::text ||
      '/post-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
    )
  ),
  CONSTRAINT uq_post_media_post_order UNIQUE (post_id, sort_order)
);

CREATE INDEX IF NOT EXISTS idx_post_media_post_order
  ON public.post_media (post_id, sort_order ASC);

CREATE INDEX IF NOT EXISTS idx_post_media_uploader
  ON public.post_media (uploader_id, created_at DESC);

REVOKE INSERT, UPDATE ON public.post_media FROM authenticated, anon;
GRANT INSERT (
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
) ON public.post_media TO authenticated;
GRANT UPDATE (alt_text, sort_order) ON public.post_media TO authenticated;

-- Validate ownership & max carousel count (10) on insert WITHOUT leaking
-- existence, authorship, or media counts of other users' posts before RLS.
CREATE OR REPLACE FUNCTION public.handle_post_media_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_role text;
  v_is_privileged boolean;
  v_uid uuid;
  v_owned_post_id uuid;
  v_existing_count integer;
BEGIN
  v_caller_role := coalesce(nullif(current_setting('role', true), 'none'), session_user);
  v_is_privileged := v_caller_role IN ('service_role', 'postgres', 'supabase_admin');

  IF NOT v_is_privileged THEN
    v_uid := (SELECT auth.uid());
    IF v_uid IS NULL OR NEW.uploader_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Unauthorized media attachment' USING ERRCODE = '42501';
    END IF;
    NEW.created_at := NOW();
  END IF;

  -- Collapse nonexistent, deleted, and non-owned posts into a single 42501
  -- error for non-privileged callers so no cross-user oracle exists.
  SELECT p.id
  INTO v_owned_post_id
  FROM public.posts p
  WHERE p.id = NEW.post_id
    AND p.deleted_at IS NULL
    AND p.author_id = NEW.uploader_id;

  IF v_owned_post_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized media attachment' USING ERRCODE = '42501';
  END IF;

  SELECT COUNT(*)
  INTO v_existing_count
  FROM public.post_media pm
  WHERE pm.post_id = NEW.post_id;

  IF v_existing_count >= 10 THEN
    RAISE EXCEPTION 'A post can include at most 10 images' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_post_media_before_insert ON public.post_media;
CREATE TRIGGER trg_post_media_before_insert
  BEFORE INSERT ON public.post_media
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_post_media_before_insert();

CREATE OR REPLACE FUNCTION public.handle_post_media_after_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_post_id uuid;
  v_has_any boolean;
BEGIN
  v_post_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.post_id ELSE NEW.post_id END;

  SELECT EXISTS (
    SELECT 1 FROM public.post_media pm WHERE pm.post_id = v_post_id
  )
  INTO v_has_any;

  -- Keep has_media authoritative and stamp edited_at when media is modified
  -- after initial publish (> 5 seconds old), without violating posts_content_required
  -- mid-transaction during atomic media replacement.
  UPDATE public.posts p
  SET
    has_media = v_has_any,
    edited_at = CASE
      WHEN p.created_at < NOW() - INTERVAL '5 seconds' THEN NOW()
      ELSE p.edited_at
    END,
    updated_at = CASE
      WHEN p.created_at < NOW() - INTERVAL '5 seconds' THEN NOW()
      ELSE p.updated_at
    END
  WHERE p.id = v_post_id
    AND (v_has_any = true OR char_length(trim(p.body)) >= 1);

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_post_media_after_change ON public.post_media;
CREATE TRIGGER trg_post_media_after_change
  AFTER INSERT OR DELETE ON public.post_media
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_post_media_after_change();

-- 4. Post Likes Table (duplicate-proof composite PK)
CREATE TABLE IF NOT EXISTS public.post_likes (
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY (post_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_post_likes_user_created
  ON public.post_likes (user_id, created_at DESC);

REVOKE INSERT, UPDATE ON public.post_likes FROM anon, authenticated;
GRANT INSERT (post_id, user_id) ON public.post_likes TO authenticated;

-- Maintain likes_count & emit atomically deduplicated post_like notification
CREATE OR REPLACE FUNCTION public.handle_post_like_after_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_author_id uuid;
  v_actor_name text;
  v_post_snippet text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.posts
    SET likes_count = likes_count + 1
    WHERE id = NEW.post_id
    RETURNING author_id, left(nullif(trim(body), ''), 120)
    INTO v_author_id, v_post_snippet;

    IF v_author_id IS NOT NULL
      AND v_author_id <> NEW.user_id
      AND NOT private.is_blocked(v_author_id, NEW.user_id)
      AND NOT EXISTS (
        SELECT 1
        FROM public.notifications n
        WHERE n.recipient_id = v_author_id
          AND n.actor_id = NEW.user_id
          AND n.type = 'post_like'
          AND n.entity_type = 'post'
          AND n.entity_id = NEW.post_id
      )
    THEN
      SELECT coalesce(nullif(trim(full_name), ''), username::text)
      INTO v_actor_name
      FROM public.profiles
      WHERE id = NEW.user_id;

      INSERT INTO public.notifications (
        recipient_id,
        actor_id,
        type,
        entity_type,
        entity_id,
        title,
        body,
        action_url
      )
      VALUES (
        v_author_id,
        NEW.user_id,
        'post_like',
        'post',
        NEW.post_id,
        left(coalesce(v_actor_name, 'A founder') || ' liked your post', 180),
        left(coalesce(v_post_snippet, 'View engagement on your founder post.'), 400),
        '/posts/' || NEW.post_id::text
      )
      ON CONFLICT DO NOTHING;
    END IF;

    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.posts
    SET likes_count = GREATEST(0, likes_count - 1)
    WHERE id = OLD.post_id;

    RETURN OLD;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_post_likes_after_change ON public.post_likes;
CREATE TRIGGER trg_post_likes_after_change
  AFTER INSERT OR DELETE ON public.post_likes
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_post_like_after_change();

-- 5. Post Comments Table (with single-level replies)
CREATE TABLE IF NOT EXISTS public.post_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  parent_comment_id uuid REFERENCES public.post_comments(id) ON DELETE CASCADE,
  body text NOT NULL,
  edited_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),

  CONSTRAINT post_comments_body_len CHECK (char_length(trim(body)) BETWEEN 1 AND 1500)
);

CREATE INDEX IF NOT EXISTS idx_post_comments_post_created_id
  ON public.post_comments (post_id, created_at ASC, id ASC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_post_comments_parent_created
  ON public.post_comments (parent_comment_id, created_at ASC, id ASC)
  WHERE parent_comment_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_post_comments_author_created
  ON public.post_comments (author_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_post_comments_updated_at ON public.post_comments;
CREATE TRIGGER trg_post_comments_updated_at
  BEFORE UPDATE ON public.post_comments
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Least-privilege grants on post_comments:
-- - Clients cannot forge created_at, edited_at, or deleted_at on INSERT
-- - Clients cannot overwrite edited_at or updated_at on UPDATE
-- - Clients cannot hard-DELETE comments (soft-delete via deleted_at only so
--   content_reports evidence is preserved and child replies cascade cleanly)
REVOKE INSERT, UPDATE, DELETE ON public.post_comments FROM authenticated, anon;
GRANT INSERT (
  post_id,
  author_id,
  parent_comment_id,
  body
) ON public.post_comments TO authenticated;
GRANT UPDATE (body, deleted_at) ON public.post_comments TO authenticated;

-- Runs as SECURITY INVOKER so:
-- 1. Direct client INSERT queries public.post_comments under the caller's own
--    RLS policies (making cross-user block/existence oracles impossible).
-- 2. Trusted SECURITY DEFINER cascade triggers (parent soft-delete & block
--    cleanup running as postgres/supabase_admin) pass through cleanly while
--    direct client mutations enforce ownership, immutability, and post access.
CREATE OR REPLACE FUNCTION public.handle_post_comment_before_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_parent_post_id uuid;
  v_parent_parent_id uuid;
  v_parent_author_id uuid;
BEGIN
  IF current_user IN ('service_role', 'postgres', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  v_uid := (SELECT auth.uid());

  IF TG_OP = 'INSERT' THEN
    IF v_uid IS NULL OR NEW.author_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Unauthorized comment action' USING ERRCODE = '42501';
    END IF;

    IF NOT private.can_interact_with_post(v_uid, NEW.post_id) THEN
      RAISE EXCEPTION 'Unauthorized comment action' USING ERRCODE = '42501';
    END IF;

    NEW.edited_at := NULL;
    NEW.deleted_at := NULL;
    NEW.created_at := NOW();
    NEW.updated_at := NOW();

    IF NEW.parent_comment_id IS NOT NULL THEN
      -- Runs under caller RLS (post_comments_select_visible): invisible,
      -- deleted, blocked, or private-author comments return no row and yield
      -- the exact same generic error.
      SELECT c.post_id, c.parent_comment_id, c.author_id
      INTO v_parent_post_id, v_parent_parent_id, v_parent_author_id
      FROM public.post_comments c
      WHERE c.id = NEW.parent_comment_id
        AND c.deleted_at IS NULL;

      IF v_parent_post_id IS NULL
        OR v_parent_post_id IS DISTINCT FROM NEW.post_id
        OR private.is_blocked(v_uid, v_parent_author_id)
      THEN
        RAISE EXCEPTION 'Parent comment is not available' USING ERRCODE = '23503';
      END IF;

      IF v_parent_parent_id IS NOT NULL THEN
        RAISE EXCEPTION 'Nested replies beyond one level are not supported'
          USING ERRCODE = '23514';
      END IF;
    END IF;

    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF v_uid IS NULL OR OLD.author_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Immutable comment fields cannot be modified'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Deleted comments cannot be modified'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.post_id IS DISTINCT FROM OLD.post_id
      OR NEW.author_id IS DISTINCT FROM OLD.author_id
      OR NEW.parent_comment_id IS DISTINCT FROM OLD.parent_comment_id
      OR NEW.created_at IS DISTINCT FROM OLD.created_at
      OR NEW.edited_at IS DISTINCT FROM OLD.edited_at
    THEN
      RAISE EXCEPTION 'Immutable comment fields cannot be modified'
        USING ERRCODE = '42501';
    END IF;

    -- Prevent blocked users or users who lost post access from editing text,
    -- while still allowing legitimate self-soft-deletion via deleted_at.
    IF NEW.body IS DISTINCT FROM OLD.body THEN
      IF NOT private.can_interact_with_post(v_uid, OLD.post_id) THEN
        RAISE EXCEPTION 'You can no longer edit comments on this post'
          USING ERRCODE = '42501';
      END IF;
      NEW.edited_at := NOW();
    END IF;

    IF NEW.deleted_at IS NOT NULL THEN
      NEW.deleted_at := NOW();
    END IF;

    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_post_comments_before_write ON public.post_comments;
CREATE TRIGGER trg_post_comments_before_write
  BEFORE INSERT OR UPDATE ON public.post_comments
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_post_comment_before_write();

CREATE OR REPLACE FUNCTION public.handle_post_comment_after_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_post_author_id uuid;
  v_parent_author_id uuid;
  v_actor_name text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.deleted_at IS NULL THEN
      UPDATE public.posts
      SET comments_count = comments_count + 1
      WHERE id = NEW.post_id
      RETURNING author_id INTO v_post_author_id;

      SELECT coalesce(nullif(trim(full_name), ''), username::text)
      INTO v_actor_name
      FROM public.profiles
      WHERE id = NEW.author_id;

      -- Notify parent comment author on replies ONLY if they still have access
      -- to the post and can view the replier's profile (no blocked/revoked leak).
      IF NEW.parent_comment_id IS NOT NULL THEN
        SELECT c.author_id
        INTO v_parent_author_id
        FROM public.post_comments c
        WHERE c.id = NEW.parent_comment_id;

        IF v_parent_author_id IS NOT NULL
          AND v_parent_author_id <> NEW.author_id
          AND NOT private.is_blocked(v_parent_author_id, NEW.author_id)
          AND private.can_interact_with_post(v_parent_author_id, NEW.post_id)
          AND private.can_view_profile(v_parent_author_id, NEW.author_id)
        THEN
          INSERT INTO public.notifications (
            recipient_id,
            actor_id,
            type,
            entity_type,
            entity_id,
            title,
            body,
            action_url
          )
          VALUES (
            v_parent_author_id,
            NEW.author_id,
            'comment_reply',
            'comment',
            NEW.id,
            left(coalesce(v_actor_name, 'A founder') || ' replied to your comment', 180),
            left(trim(NEW.body), 400),
            '/posts/' || NEW.post_id::text
          );
        END IF;
      END IF;

      -- Notify post author (skip if self, blocked, private-profile mismatch, or
      -- already notified as parent author)
      IF v_post_author_id IS NOT NULL
        AND v_post_author_id <> NEW.author_id
        AND v_post_author_id IS DISTINCT FROM v_parent_author_id
        AND NOT private.is_blocked(v_post_author_id, NEW.author_id)
        AND private.can_view_profile(v_post_author_id, NEW.author_id)
      THEN
        INSERT INTO public.notifications (
          recipient_id,
          actor_id,
          type,
          entity_type,
          entity_id,
          title,
          body,
          action_url
        )
        VALUES (
          v_post_author_id,
          NEW.author_id,
          'post_comment',
          'comment',
          NEW.id,
          left(coalesce(v_actor_name, 'A founder') || ' commented on your post', 180),
          left(trim(NEW.body), 400),
          '/posts/' || NEW.post_id::text
        );
      END IF;
    END IF;

    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
      UPDATE public.posts
      SET comments_count = GREATEST(0, comments_count - 1)
      WHERE id = NEW.post_id;

      -- Cascade soft-deletion to child replies so no replies become permanently
      -- orphaned and posts.comments_count stays exact (each child triggers its
      -- own decrement).
      IF NEW.parent_comment_id IS NULL THEN
        UPDATE public.post_comments
        SET deleted_at = NEW.deleted_at
        WHERE parent_comment_id = NEW.id
          AND deleted_at IS NULL;
      END IF;
    ELSIF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL THEN
      UPDATE public.posts
      SET comments_count = comments_count + 1
      WHERE id = NEW.post_id;
    END IF;

    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.deleted_at IS NULL THEN
      UPDATE public.posts
      SET comments_count = GREATEST(0, comments_count - 1)
      WHERE id = OLD.post_id;
    END IF;

    RETURN OLD;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_post_comments_after_change ON public.post_comments;
CREATE TRIGGER trg_post_comments_after_change
  AFTER INSERT OR UPDATE OR DELETE ON public.post_comments
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_post_comment_after_change();

-- 6. Saved Posts Table (strictly private to owner via RLS)
CREATE TABLE IF NOT EXISTS public.saved_posts (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, post_id)
);

CREATE INDEX IF NOT EXISTS idx_saved_posts_user_created_post
  ON public.saved_posts (user_id, created_at DESC, post_id DESC);

REVOKE INSERT, UPDATE ON public.saved_posts FROM anon, authenticated;
GRANT INSERT (user_id, post_id) ON public.saved_posts TO authenticated;

CREATE OR REPLACE FUNCTION public.handle_saved_post_after_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.posts
    SET saves_count = saves_count + 1
    WHERE id = NEW.post_id;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.posts
    SET saves_count = GREATEST(0, saves_count - 1)
    WHERE id = OLD.post_id;
    RETURN OLD;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_saved_posts_after_change ON public.saved_posts;
CREATE TRIGGER trg_saved_posts_after_change
  AFTER INSERT OR DELETE ON public.saved_posts
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_saved_post_after_change();

-- 7. Content Reports Table (append-only for users; triage-ready for moderators)
CREATE TABLE IF NOT EXISTS public.content_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  target_type public.report_target_type_enum NOT NULL,
  post_id uuid REFERENCES public.posts(id) ON DELETE CASCADE,
  comment_id uuid REFERENCES public.post_comments(id) ON DELETE CASCADE,
  reason public.report_reason_enum NOT NULL,
  details text,
  status public.report_status_enum NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),

  CONSTRAINT content_reports_details_len CHECK (
    details IS NULL OR char_length(details) <= 1000
  ),
  CONSTRAINT content_reports_target_valid CHECK (
    (target_type = 'post' AND post_id IS NOT NULL AND comment_id IS NULL)
    OR (target_type = 'comment' AND comment_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_content_reports_post_open
  ON public.content_reports (reporter_id, post_id)
  WHERE target_type = 'post' AND status IN ('open', 'reviewing');

CREATE UNIQUE INDEX IF NOT EXISTS uq_content_reports_comment_open
  ON public.content_reports (reporter_id, comment_id)
  WHERE target_type = 'comment' AND status IN ('open', 'reviewing');

CREATE INDEX IF NOT EXISTS idx_content_reports_status_created
  ON public.content_reports (status, created_at DESC);

DROP TRIGGER IF EXISTS trg_content_reports_updated_at ON public.content_reports;
CREATE TRIGGER trg_content_reports_updated_at
  BEFORE UPDATE ON public.content_reports
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Clients may only INSERT reports (excluding timestamps) and cannot UPDATE/DELETE
REVOKE INSERT, UPDATE, DELETE ON public.content_reports FROM anon, authenticated;
GRANT INSERT (
  reporter_id,
  target_type,
  post_id,
  comment_id,
  reason,
  details,
  status
) ON public.content_reports TO authenticated;

-- Verify caller identity & target visibility BEFORE target-specific checks so
-- direct API calls cannot probe existence or authorship of private/hidden/
-- blocked posts or comments.
CREATE OR REPLACE FUNCTION public.handle_content_report_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_role text;
  v_is_privileged boolean;
  v_uid uuid;
  v_target_author uuid;
  v_comment_post_id uuid;
BEGIN
  v_caller_role := coalesce(nullif(current_setting('role', true), 'none'), session_user);
  v_is_privileged := v_caller_role IN ('service_role', 'postgres', 'supabase_admin');

  IF NOT v_is_privileged THEN
    v_uid := (SELECT auth.uid());
    IF v_uid IS NULL OR NEW.reporter_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Unauthorized report submission' USING ERRCODE = '42501';
    END IF;
    NEW.status := 'open';
    NEW.created_at := NOW();
    NEW.updated_at := NOW();
  END IF;

  IF NEW.target_type = 'post' THEN
    IF NOT v_is_privileged AND NOT private.can_interact_with_post(v_uid, NEW.post_id) THEN
      RAISE EXCEPTION 'Content is not available to report' USING ERRCODE = '42501';
    END IF;

    SELECT p.author_id
    INTO v_target_author
    FROM public.posts p
    WHERE p.id = NEW.post_id
      AND p.deleted_at IS NULL;

    IF v_target_author IS NULL THEN
      RAISE EXCEPTION 'Content is not available to report' USING ERRCODE = '42501';
    END IF;

    IF v_target_author = NEW.reporter_id THEN
      RAISE EXCEPTION 'You cannot report your own post' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.target_type = 'comment' THEN
    SELECT c.author_id, c.post_id
    INTO v_target_author, v_comment_post_id
    FROM public.post_comments c
    WHERE c.id = NEW.comment_id
      AND c.deleted_at IS NULL;

    IF v_target_author IS NULL
      OR (
        NOT v_is_privileged AND (
          private.is_blocked(v_uid, v_target_author)
          OR NOT private.can_view_profile(v_uid, v_target_author)
          OR NOT private.can_interact_with_post(v_uid, v_comment_post_id)
        )
      )
    THEN
      RAISE EXCEPTION 'Content is not available to report' USING ERRCODE = '42501';
    END IF;

    IF v_target_author = NEW.reporter_id THEN
      RAISE EXCEPTION 'You cannot report your own comment' USING ERRCODE = '23514';
    END IF;

    NEW.post_id := v_comment_post_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_content_reports_before_insert ON public.content_reports;
CREATE TRIGGER trg_content_reports_before_insert
  BEFORE INSERT ON public.content_reports
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_content_report_before_insert();

-- 8. Extend Block Cleanup Trigger to sever mutual follows, connections,
--    notifications, saved_posts, post_likes, and soft-delete mutual comments
--    on each other's posts (cascading replies & updating counters accurately).
CREATE OR REPLACE FUNCTION public.handle_user_block_cleanup()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.follows
  WHERE (follower_id = NEW.blocker_id AND following_id = NEW.blocked_id)
     OR (follower_id = NEW.blocked_id AND following_id = NEW.blocker_id);

  DELETE FROM public.connections
  WHERE (requester_id = NEW.blocker_id AND addressee_id = NEW.blocked_id)
     OR (requester_id = NEW.blocked_id AND addressee_id = NEW.blocker_id);

  DELETE FROM public.notifications
  WHERE (recipient_id = NEW.blocker_id AND actor_id = NEW.blocked_id)
     OR (recipient_id = NEW.blocked_id AND actor_id = NEW.blocker_id);

  DELETE FROM public.saved_posts sp
  USING public.posts p
  WHERE sp.post_id = p.id
    AND (
      (sp.user_id = NEW.blocker_id AND p.author_id = NEW.blocked_id)
      OR (sp.user_id = NEW.blocked_id AND p.author_id = NEW.blocker_id)
    );

  DELETE FROM public.post_likes pl
  USING public.posts p
  WHERE pl.post_id = p.id
    AND (
      (pl.user_id = NEW.blocker_id AND p.author_id = NEW.blocked_id)
      OR (pl.user_id = NEW.blocked_id AND p.author_id = NEW.blocker_id)
    );

  -- Soft-delete mutual comments on each other's posts (preserves audit/report
  -- history, cascades to child replies, and decrements comments_count cleanly).
  UPDATE public.post_comments pc
  SET deleted_at = NOW()
  FROM public.posts p
  WHERE pc.post_id = p.id
    AND pc.deleted_at IS NULL
    AND (
      (pc.author_id = NEW.blocked_id AND p.author_id = NEW.blocker_id)
      OR (pc.author_id = NEW.blocker_id AND p.author_id = NEW.blocked_id)
    );

  RETURN NEW;
END;
$$;
