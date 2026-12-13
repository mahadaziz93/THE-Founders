-- ============================================================================
-- Phase 4 Migration 0011: Realtime 1:1 Messaging Schema, Triggers & Publication
-- Prepared locally for review — DO NOT apply without explicit approval.
-- ============================================================================

-- 1. Messaging Domain Enums
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'conversation_type_enum') THEN
    CREATE TYPE public.conversation_type_enum AS ENUM (
      'direct'
    );
  END IF;
END
$$;

-- Extend notification_type_enum safely for messaging (partial unique dedup index
-- referencing 'new_message' is created in migration 0013 after this commits).
ALTER TYPE public.notification_type_enum ADD VALUE IF NOT EXISTS 'new_message';

-- 2. Safe UUID Parser Helper (prevents Storage RLS cast crashes on non-UUID paths)
CREATE OR REPLACE FUNCTION private.try_parse_uuid(raw text)
RETURNS uuid
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN raw IS NOT NULL
      AND raw ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN raw::uuid
    ELSE NULL
  END;
$$;

REVOKE ALL ON FUNCTION private.try_parse_uuid(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.try_parse_uuid(text) TO authenticated;

-- Social-only profile visibility helper (NO moderator/admin bypass).
-- Used across Phase 4 DM initiation, Pitch Vault visibility, deck downloads,
-- and founder invites so moderators never inherit unintended social privileges
-- over private or non-connected connections_only accounts.
CREATE OR REPLACE FUNCTION private.can_socially_view_profile(
  viewer_id uuid,
  target_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN viewer_id IS NULL OR target_id IS NULL THEN false
    WHEN viewer_id = target_id THEN true
    WHEN private.is_blocked(viewer_id, target_id) THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = target_id
        AND (p.suspended_until IS NULL OR p.suspended_until <= NOW())
        AND (
          p.account_visibility = 'public'
          OR (
            p.account_visibility = 'connections_only'
            AND private.is_connected(viewer_id, target_id)
          )
        )
    )
  END;
$$;

REVOKE ALL ON FUNCTION private.can_socially_view_profile(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_socially_view_profile(uuid, uuid) TO authenticated;

-- 3. Conversations Table (canonical 1:1 direct threads; created via RPC only)
CREATE TABLE IF NOT EXISTS public.conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type public.conversation_type_enum NOT NULL DEFAULT 'direct',
  direct_user_low uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  direct_user_high uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  last_message_id uuid,
  last_message_at timestamptz,
  last_message_preview text,
  last_message_sender_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),

  CONSTRAINT conversations_direct_pair_order CHECK (direct_user_low < direct_user_high),
  CONSTRAINT conversations_preview_len CHECK (
    last_message_preview IS NULL OR char_length(last_message_preview) <= 160
  )
);

ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;

CREATE UNIQUE INDEX IF NOT EXISTS uq_conversations_direct_pair
  ON public.conversations (direct_user_low, direct_user_high)
  WHERE type = 'direct';

CREATE INDEX IF NOT EXISTS idx_conversations_last_message
  ON public.conversations (last_message_at DESC NULLS LAST, id DESC);

CREATE INDEX IF NOT EXISTS idx_conversations_user_low
  ON public.conversations (direct_user_low);

CREATE INDEX IF NOT EXISTS idx_conversations_user_high
  ON public.conversations (direct_user_high);

-- Least privilege: authenticated clients read conversations via RLS only;
-- creation happens via get_or_create_direct_conversation() and metadata via triggers.
REVOKE ALL ON public.conversations FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.conversations FROM authenticated;
GRANT SELECT ON public.conversations TO authenticated;

-- 4. Conversation Participants Table (strictly private per-user inbox state:
--    unread counts, mute & archive preferences — never readable by the peer)
CREATE TABLE IF NOT EXISTS public.conversation_participants (
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  unread_count integer NOT NULL DEFAULT 0 CHECK (unread_count >= 0),
  muted_until timestamptz,
  archived_at timestamptz,
  joined_at timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY (conversation_id, user_id)
);

ALTER TABLE public.conversation_participants ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_conv_participants_user_active
  ON public.conversation_participants (user_id, archived_at, unread_count);

CREATE INDEX IF NOT EXISTS idx_conv_participants_user_unread
  ON public.conversation_participants (user_id)
  WHERE unread_count > 0;

REVOKE ALL ON public.conversation_participants FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.conversation_participants FROM authenticated;
GRANT SELECT ON public.conversation_participants TO authenticated;
GRANT UPDATE (muted_until, archived_at) ON public.conversation_participants TO authenticated;

-- Guard server-managed participant fields (unread_count, joined_at, keys)
CREATE OR REPLACE FUNCTION public.guard_conversation_participant_update()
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
  IF v_uid IS NULL OR OLD.user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Unauthorized conversation preference update'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.unread_count IS DISTINCT FROM OLD.unread_count
    OR NEW.joined_at IS DISTINCT FROM OLD.joined_at
  THEN
    RAISE EXCEPTION 'Modification of protected participant fields is not permitted'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_conv_participants_guard_update ON public.conversation_participants;
CREATE TRIGGER trg_conv_participants_guard_update
  BEFORE UPDATE ON public.conversation_participants
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_conversation_participant_update();

-- 4b. Conversation Read Receipts Table (peer-visible read markers ONLY;
--     completely separated from private mute/archive/unread_count settings)
CREATE TABLE IF NOT EXISTS public.conversation_read_receipts (
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  last_read_at timestamptz,
  last_read_message_id uuid,
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY (conversation_id, user_id)
);

ALTER TABLE public.conversation_read_receipts ENABLE ROW LEVEL SECURITY;

-- Server/trigger/RPC managed only; clients read via member RLS and update via mark_conversation_read()
REVOKE ALL ON public.conversation_read_receipts FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.conversation_read_receipts FROM authenticated;
GRANT SELECT ON public.conversation_read_receipts TO authenticated;

-- 5. Private Conversation Membership & Block Helpers (used by triggers, RLS & Storage)
CREATE OR REPLACE FUNCTION private.is_conversation_member(
  viewer_id uuid,
  p_conversation_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN viewer_id IS NULL OR p_conversation_id IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.conversation_participants cp
      WHERE cp.conversation_id = p_conversation_id
        AND cp.user_id = viewer_id
    )
  END;
$$;

CREATE OR REPLACE FUNCTION private.is_conversation_blocked(
  p_conversation_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_conversation_id IS NULL THEN true
    ELSE COALESCE(
      (
        SELECT private.is_blocked(c.direct_user_low, c.direct_user_high)
        FROM public.conversations c
        WHERE c.id = p_conversation_id
      ),
      true
    )
  END;
$$;

CREATE OR REPLACE FUNCTION private.can_send_in_conversation(
  sender uuid,
  p_conversation_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN sender IS NULL OR p_conversation_id IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.conversations c
      INNER JOIN public.conversation_participants cp
        ON cp.conversation_id = c.id
        AND cp.user_id = sender
      INNER JOIN public.profiles p_low ON p_low.id = c.direct_user_low
      INNER JOIN public.profiles p_high ON p_high.id = c.direct_user_high
      WHERE c.id = p_conversation_id
        AND NOT private.is_blocked(c.direct_user_low, c.direct_user_high)
        AND (p_low.suspended_until IS NULL OR p_low.suspended_until <= NOW())
        AND (p_high.suspended_until IS NULL OR p_high.suspended_until <= NOW())
    )
  END;
$$;

REVOKE ALL ON FUNCTION private.is_conversation_member(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.is_conversation_blocked(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.can_send_in_conversation(uuid, uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION private.is_conversation_member(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_conversation_blocked(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.can_send_in_conversation(uuid, uuid) TO authenticated;

-- 6. Messages Table (soft-delete only; body scrubbed on delete for safe Realtime tombstones)
CREATE TABLE IF NOT EXISTS public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  body text NOT NULL DEFAULT '',
  has_attachment boolean NOT NULL DEFAULT false,
  pitch_id uuid,
  edited_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),

  CONSTRAINT messages_body_len CHECK (char_length(body) <= 4000),
  CONSTRAINT messages_content_required CHECK (
    deleted_at IS NOT NULL
    OR char_length(trim(body)) >= 1
    OR has_attachment = true
  )
);

ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_messages_conv_created_id
  ON public.messages (conversation_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_messages_sender_created
  ON public.messages (sender_id, created_at DESC);

REVOKE ALL ON public.messages FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.messages FROM authenticated;
GRANT SELECT ON public.messages TO authenticated;
GRANT INSERT (
  conversation_id,
  sender_id,
  body,
  has_attachment,
  pitch_id
) ON public.messages TO authenticated;
GRANT UPDATE (body, deleted_at) ON public.messages TO authenticated;

-- Runs as SECURITY INVOKER so direct client writes execute under caller privileges
-- and cannot forge timestamps, sender_id, edited_at, or edit deleted/blocked messages.
CREATE OR REPLACE FUNCTION public.handle_message_before_write()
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
    IF v_uid IS NULL
      OR NEW.sender_id IS DISTINCT FROM v_uid
      OR NOT private.can_send_in_conversation(v_uid, NEW.conversation_id)
    THEN
      RAISE EXCEPTION 'Unauthorized message action' USING ERRCODE = '42501';
    END IF;

    NEW.edited_at := NULL;
    NEW.deleted_at := NULL;
    NEW.created_at := NOW();
    NEW.updated_at := NOW();
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF v_uid IS NULL OR OLD.sender_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Unauthorized message action' USING ERRCODE = '42501';
    END IF;

    IF OLD.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Deleted messages cannot be modified' USING ERRCODE = '42501';
    END IF;

    IF NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
      OR NEW.sender_id IS DISTINCT FROM OLD.sender_id
      OR NEW.has_attachment IS DISTINCT FROM OLD.has_attachment
      OR NEW.pitch_id IS DISTINCT FROM OLD.pitch_id
      OR NEW.created_at IS DISTINCT FROM OLD.created_at
      OR NEW.edited_at IS DISTINCT FROM OLD.edited_at
      OR NEW.updated_at IS DISTINCT FROM OLD.updated_at
    THEN
      RAISE EXCEPTION 'Modification of protected message fields is not permitted'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.deleted_at IS NOT NULL THEN
      -- Soft delete: scrub text and attachment flag so Realtime UPDATE delivers
      -- a clean tombstone without ever leaking deleted message content.
      NEW.deleted_at := NOW();
      NEW.body := '';
      NEW.has_attachment := false;
      NEW.updated_at := NOW();
      RETURN NEW;
    END IF;

    IF NEW.body IS DISTINCT FROM OLD.body THEN
      IF NOT private.can_send_in_conversation(v_uid, OLD.conversation_id) THEN
        RAISE EXCEPTION 'You can no longer edit messages in this conversation'
          USING ERRCODE = '42501';
      END IF;
      NEW.edited_at := NOW();
    END IF;

    NEW.updated_at := NOW();
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_messages_before_write ON public.messages;
CREATE TRIGGER trg_messages_before_write
  BEFORE INSERT OR UPDATE ON public.messages
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_message_before_write();

-- Maintain conversation metadata, unread counters, soft-delete attachment cleanup,
-- and coalesced per-conversation 'new_message' notifications.
CREATE OR REPLACE FUNCTION public.handle_message_after_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_preview text;
  v_low uuid;
  v_high uuid;
  v_recipient_id uuid;
  v_muted_until timestamptz;
  v_sender_name text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.deleted_at IS NULL THEN
      v_preview := left(
        coalesce(
          nullif(trim(NEW.body), ''),
          CASE WHEN NEW.has_attachment THEN 'Sent an image' ELSE 'Sent a message' END
        ),
        160
      );

      UPDATE public.conversations
      SET
        last_message_id = NEW.id,
        last_message_at = NEW.created_at,
        last_message_preview = v_preview,
        last_message_sender_id = NEW.sender_id,
        updated_at = NOW()
      WHERE id = NEW.conversation_id
      RETURNING direct_user_low, direct_user_high
      INTO v_low, v_high;

      -- Deterministic participant row-lock order (L-1 & L-1R): always lock/update
      -- conversation_participants in ascending user_id order (v_low -> v_high)
      -- and BEFORE touching conversation_read_receipts or public.notifications.
      IF v_low IS NOT NULL AND v_high IS NOT NULL AND NEW.sender_id IN (v_low, v_high) THEN
        IF NEW.sender_id = v_low THEN
          -- Sender is v_low: zero sender unread first, then increment v_high recipient
          UPDATE public.conversation_participants
          SET
            unread_count = 0,
            archived_at = NULL
          WHERE conversation_id = NEW.conversation_id
            AND user_id = v_low;

          UPDATE public.conversation_participants
          SET
            unread_count = unread_count + 1,
            archived_at = NULL
          WHERE conversation_id = NEW.conversation_id
            AND user_id = v_high
          RETURNING user_id, muted_until
          INTO v_recipient_id, v_muted_until;
        ELSE
          -- Sender is v_high: increment v_low recipient first, then zero v_high sender
          UPDATE public.conversation_participants
          SET
            unread_count = unread_count + 1,
            archived_at = NULL
          WHERE conversation_id = NEW.conversation_id
            AND user_id = v_low
          RETURNING user_id, muted_until
          INTO v_recipient_id, v_muted_until;

          UPDATE public.conversation_participants
          SET
            unread_count = 0,
            archived_at = NULL
          WHERE conversation_id = NEW.conversation_id
            AND user_id = v_high;
        END IF;
      ELSE
        -- Fallback for any non-direct conversation: lock rows in deterministic user_id order
        PERFORM 1
        FROM public.conversation_participants
        WHERE conversation_id = NEW.conversation_id
        ORDER BY user_id ASC
        FOR UPDATE;

        UPDATE public.conversation_participants
        SET
          unread_count = 0,
          archived_at = NULL
        WHERE conversation_id = NEW.conversation_id
          AND user_id = NEW.sender_id;

        UPDATE public.conversation_participants
        SET
          unread_count = unread_count + 1,
          archived_at = NULL
        WHERE conversation_id = NEW.conversation_id
          AND user_id <> NEW.sender_id
        RETURNING user_id, muted_until
        INTO v_recipient_id, v_muted_until;
      END IF;

      -- Sender automatically has read up to their own message
      INSERT INTO public.conversation_read_receipts (
        conversation_id,
        user_id,
        last_read_at,
        last_read_message_id,
        updated_at
      )
      VALUES (
        NEW.conversation_id,
        NEW.sender_id,
        NEW.created_at,
        NEW.id,
        NOW()
      )
      ON CONFLICT (conversation_id, user_id) DO UPDATE
      SET
        last_read_at = GREATEST(
          COALESCE(public.conversation_read_receipts.last_read_at, '-infinity'::timestamptz),
          EXCLUDED.last_read_at
        ),
        last_read_message_id = EXCLUDED.last_read_message_id,
        updated_at = NOW();

      -- Clear any unread 'new_message' notification for the sender on this thread
      UPDATE public.notifications
      SET read_at = NOW()
      WHERE recipient_id = NEW.sender_id
        AND type = 'new_message'
        AND entity_type = 'conversation'
        AND entity_id = NEW.conversation_id
        AND read_at IS NULL;

      -- Coalesced notification (at most 1 unread 'new_message' per conversation).
      -- Intentionally uses a generic body rather than copying private message
      -- text so edited or soft-deleted message content can never persist in
      -- notification records.
      IF v_recipient_id IS NOT NULL
        AND NOT private.is_blocked(NEW.sender_id, v_recipient_id)
        AND (v_muted_until IS NULL OR v_muted_until <= NOW())
      THEN
        SELECT coalesce(nullif(trim(full_name), ''), username::text)
        INTO v_sender_name
        FROM public.profiles
        WHERE id = NEW.sender_id;

        UPDATE public.notifications
        SET
          actor_id = NEW.sender_id,
          title = left(coalesce(v_sender_name, 'A founder') || ' sent you a message', 180),
          body = 'Open Messages to read the latest message.',
          action_url = '/messages/' || NEW.conversation_id::text,
          created_at = NOW()
        WHERE recipient_id = v_recipient_id
          AND type = 'new_message'
          AND entity_type = 'conversation'
          AND entity_id = NEW.conversation_id
          AND read_at IS NULL;

        IF NOT FOUND THEN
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
            v_recipient_id,
            NEW.sender_id,
            'new_message',
            'conversation',
            NEW.conversation_id,
            left(coalesce(v_sender_name, 'A founder') || ' sent you a message', 180),
            'Open Messages to read the latest message.',
            '/messages/' || NEW.conversation_id::text
          )
          ON CONFLICT DO NOTHING;
        END IF;
      END IF;
    END IF;

    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
      -- Immediately detach message_attachments rows so storage RLS revokes access
      DELETE FROM public.message_attachments
      WHERE message_id = NEW.id;

      UPDATE public.conversations
      SET
        last_message_preview = 'Message deleted',
        updated_at = NOW()
      WHERE id = NEW.conversation_id
        AND last_message_id = NEW.id;

      -- Ensure any unread message notification for this conversation reflects deletion
      UPDATE public.notifications
      SET body = 'A recent message was deleted.'
      WHERE type = 'new_message'
        AND entity_type = 'conversation'
        AND entity_id = NEW.conversation_id
        AND actor_id = NEW.sender_id
        AND read_at IS NULL;
    ELSIF NEW.deleted_at IS NULL AND OLD.body IS DISTINCT FROM NEW.body THEN
      v_preview := left(
        coalesce(
          nullif(trim(NEW.body), ''),
          CASE WHEN NEW.has_attachment THEN 'Sent an image' ELSE 'Sent a message' END
        ),
        160
      );

      UPDATE public.conversations
      SET
        last_message_preview = v_preview,
        updated_at = NOW()
      WHERE id = NEW.conversation_id
        AND last_message_id = NEW.id;
    END IF;

    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_messages_after_change ON public.messages;
CREATE TRIGGER trg_messages_after_change
  AFTER INSERT OR UPDATE ON public.messages
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_message_after_change();

-- 7. Message Attachments Table (up to 4 immutable images per message, 8 MB max each)
CREATE TABLE IF NOT EXISTS public.message_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  uploader_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  storage_bucket text NOT NULL DEFAULT 'message-attachments',
  storage_path text NOT NULL UNIQUE,
  mime_type text NOT NULL,
  byte_size integer NOT NULL,
  width integer,
  height integer,
  sort_order smallint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT NOW(),

  CONSTRAINT msg_attach_bucket_valid CHECK (storage_bucket = 'message-attachments'),
  CONSTRAINT msg_attach_mime_valid CHECK (
    mime_type IN ('image/jpeg', 'image/png', 'image/webp')
  ),
  CONSTRAINT msg_attach_size_valid CHECK (byte_size > 0 AND byte_size <= 8388608),
  CONSTRAINT msg_attach_dims_valid CHECK (
    (width IS NULL OR (width > 0 AND width <= 12000))
    AND (height IS NULL OR (height > 0 AND height <= 12000))
  ),
  CONSTRAINT msg_attach_order_valid CHECK (sort_order BETWEEN 0 AND 3),
  CONSTRAINT msg_attach_path_owner_format CHECK (
    storage_path ~ (
      '^' || conversation_id::text || '/' || uploader_id::text ||
      '/msg-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
    )
  ),
  CONSTRAINT uq_msg_attach_message_order UNIQUE (message_id, sort_order)
);

ALTER TABLE public.message_attachments ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_message_attachments_msg_order
  ON public.message_attachments (message_id, sort_order ASC);

CREATE INDEX IF NOT EXISTS idx_message_attachments_conv_created
  ON public.message_attachments (conversation_id, created_at DESC);

REVOKE ALL ON public.message_attachments FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.message_attachments FROM authenticated;
GRANT SELECT, DELETE ON public.message_attachments TO authenticated;
GRANT INSERT (
  message_id,
  conversation_id,
  uploader_id,
  storage_bucket,
  storage_path,
  mime_type,
  byte_size,
  width,
  height,
  sort_order
) ON public.message_attachments TO authenticated;

-- Anti-oracle BEFORE INSERT trigger: checks auth.uid() & ownership in a single
-- query and collapses all unauthorized cases into one generic 42501 error.
CREATE OR REPLACE FUNCTION public.handle_message_attachment_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_role text;
  v_is_privileged boolean;
  v_uid uuid;
  v_owned_msg_id uuid;
  v_existing_count integer;
BEGIN
  v_caller_role := coalesce(nullif(current_setting('role', true), 'none'), session_user);
  v_is_privileged := v_caller_role IN ('service_role', 'postgres', 'supabase_admin');

  IF NOT v_is_privileged THEN
    v_uid := (SELECT auth.uid());
    IF v_uid IS NULL OR NEW.uploader_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Unauthorized message attachment' USING ERRCODE = '42501';
    END IF;
    NEW.created_at := NOW();
  END IF;

  SELECT m.id
  INTO v_owned_msg_id
  FROM public.messages m
  WHERE m.id = NEW.message_id
    AND m.conversation_id = NEW.conversation_id
    AND m.sender_id = NEW.uploader_id
    AND m.deleted_at IS NULL;

  IF v_owned_msg_id IS NULL
    OR (NOT v_is_privileged AND NOT private.can_send_in_conversation(v_uid, NEW.conversation_id))
  THEN
    RAISE EXCEPTION 'Unauthorized message attachment' USING ERRCODE = '42501';
  END IF;

  SELECT COUNT(*)
  INTO v_existing_count
  FROM public.message_attachments ma
  WHERE ma.message_id = NEW.message_id;

  IF v_existing_count >= 4 THEN
    RAISE EXCEPTION 'A message can include at most 4 image attachments'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_message_attachments_before_insert ON public.message_attachments;
CREATE TRIGGER trg_message_attachments_before_insert
  BEFORE INSERT ON public.message_attachments
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_message_attachment_before_insert();

CREATE OR REPLACE FUNCTION public.handle_message_attachment_after_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_message_id uuid;
  v_has_any boolean;
BEGIN
  v_message_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.message_id ELSE NEW.message_id END;

  SELECT EXISTS (
    SELECT 1 FROM public.message_attachments ma WHERE ma.message_id = v_message_id
  )
  INTO v_has_any;

  UPDATE public.messages m
  SET has_attachment = v_has_any
  WHERE m.id = v_message_id
    AND m.deleted_at IS NULL
    AND (v_has_any = true OR char_length(trim(m.body)) >= 1);

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_message_attachments_after_change ON public.message_attachments;
CREATE TRIGGER trg_message_attachments_after_change
  AFTER INSERT OR DELETE ON public.message_attachments
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_message_attachment_after_change();

-- 8. Enable Supabase Realtime Postgres Changes Publication (idempotent)
--    FULL replica identity on notifications allows recipient_id filtering on DELETE.
ALTER TABLE public.notifications REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'messages'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'conversation_participants'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.conversation_participants;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'conversation_read_receipts'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.conversation_read_receipts;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'notifications'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
    END IF;
  END IF;
END
$$;
