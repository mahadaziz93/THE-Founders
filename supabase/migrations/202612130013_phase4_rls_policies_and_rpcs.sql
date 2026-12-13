-- ============================================================================
-- Phase 4 Migration 0013: Fail-Closed RLS, Private Realtime Channels & RPCs
-- Prepared locally for review — DO NOT apply without explicit approval.
-- ============================================================================

-- 1. Coalesced Unread Message Notification Unique Index
--    Created in 0013 (after 0011 committed the 'new_message' enum value) to avoid
--    SQLSTATE 55P04 while enforcing at most 1 unread notification per conversation.
CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_unread_message
  ON public.notifications (recipient_id, entity_id)
  WHERE type = 'new_message' AND entity_type = 'conversation' AND read_at IS NULL;

-- 2. DM Permission & Private Realtime Channel Authorization Helpers
--    Uses private.can_socially_view_profile() (NO moderator/admin bypass) and
--    enforces profiles.dm_policy ('everyone', 'connections_only', 'no_one'),
--    bidirectional blocks, profile visibility, and non-suspension.
CREATE OR REPLACE FUNCTION private.can_initiate_dm(
  sender_id uuid,
  recipient_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN sender_id IS NULL OR recipient_id IS NULL OR sender_id = recipient_id THEN false
    WHEN private.is_blocked(sender_id, recipient_id) THEN false
    WHEN NOT private.can_socially_view_profile(sender_id, recipient_id) THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.profiles sender_p
      INNER JOIN public.profiles recipient_p ON recipient_p.id = recipient_id
      WHERE sender_p.id = sender_id
        AND (sender_p.suspended_until IS NULL OR sender_p.suspended_until <= NOW())
        AND (recipient_p.suspended_until IS NULL OR recipient_p.suspended_until <= NOW())
        AND (
          recipient_p.dm_policy = 'everyone'
          OR (
            recipient_p.dm_policy = 'connections_only'
            AND private.is_connected(sender_id, recipient_id)
          )
        )
    )
  END;
$$;

-- Strictly authorizes private, conversation-scoped Realtime Presence & Broadcast
-- channels with topic format `conversation:<uuid>`. Global presence topics,
-- non-members, blocked conversations, and suspended accounts are denied.
CREATE OR REPLACE FUNCTION private.can_access_conversation_topic(
  viewer_id uuid,
  p_topic text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conv_id uuid;
BEGIN
  IF viewer_id IS NULL OR p_topic IS NULL THEN
    RETURN false;
  END IF;

  IF p_topic !~ '^conversation:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN false;
  END IF;

  v_conv_id := private.try_parse_uuid(substring(p_topic FROM 14));
  IF v_conv_id IS NULL THEN
    RETURN false;
  END IF;

  RETURN private.can_send_in_conversation(viewer_id, v_conv_id);
END;
$$;

-- Strictly authorizes a private single-user inbox channel (`inbox:<auth.uid()>`).
-- Denies cross-user subscriptions, non-UUID topics, and suspended accounts.
CREATE OR REPLACE FUNCTION private.can_access_inbox_topic(
  viewer_id uuid,
  p_topic text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF viewer_id IS NULL OR p_topic IS NULL THEN
    RETURN false;
  END IF;

  IF p_topic !~ '^inbox:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN false;
  END IF;

  IF p_topic <> ('inbox:' || viewer_id::text) THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = viewer_id
      AND (p.suspended_until IS NULL OR p.suspended_until <= NOW())
  );
END;
$$;

REVOKE ALL ON FUNCTION private.can_initiate_dm(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.can_access_conversation_topic(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.can_access_inbox_topic(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_initiate_dm(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.can_access_conversation_topic(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION private.can_access_inbox_topic(uuid, text) TO authenticated;

-- 3. Supabase Realtime Private Channel RLS Policies (realtime.messages)
--    NOTE: RLS is already enabled on realtime.messages by Supabase; do NOT run
--    ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY (owned by
--    supabase_realtime_admin). Only authenticated conversation participants may
--    subscribe to or track Presence / Broadcast on `conversation:<uuid>`.
--    Single-user private inbox channels (`inbox:<auth.uid()>`) receive SELECT-only
--    authorization (NO INSERT policy) so private-only mode permits joining for
--    own-row Postgres Changes while blocking cross-user joins, suspended users,
--    and all client Broadcast/Presence writes. Postgres Changes row visibility is
--    independently enforced by table RLS on conversation_participants & notifications.
DO $$
BEGIN
  IF to_regclass('realtime.messages') IS NOT NULL THEN
    DROP POLICY IF EXISTS "conversation_realtime_select_member" ON realtime.messages;
    CREATE POLICY "conversation_realtime_select_member"
    ON realtime.messages
    FOR SELECT
    TO authenticated
    USING (
      realtime.messages.extension IN ('presence', 'broadcast')
      AND private.can_access_conversation_topic(
        (SELECT auth.uid()),
        (SELECT realtime.topic())
      )
    );

    DROP POLICY IF EXISTS "conversation_realtime_insert_member" ON realtime.messages;
    CREATE POLICY "conversation_realtime_insert_member"
    ON realtime.messages
    FOR INSERT
    TO authenticated
    WITH CHECK (
      realtime.messages.extension IN ('presence', 'broadcast')
      AND private.can_access_conversation_topic(
        (SELECT auth.uid()),
        (SELECT realtime.topic())
      )
    );

    DROP POLICY IF EXISTS "inbox_realtime_select_own" ON realtime.messages;
    CREATE POLICY "inbox_realtime_select_own"
    ON realtime.messages
    FOR SELECT
    TO authenticated
    USING (
      realtime.messages.extension IN ('presence', 'broadcast')
      AND private.can_access_inbox_topic(
        (SELECT auth.uid()),
        (SELECT realtime.topic())
      )
    );

    -- Explicitly ensure no client INSERT policy exists for inbox topics
    DROP POLICY IF EXISTS "inbox_realtime_insert_own" ON realtime.messages;
  END IF;
END
$$;

-- 4. Enable Fail-Closed RLS on 100% of Phase 4 Tables (Zero anon Access)
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_read_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pitches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pitch_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pitch_access_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pitch_interests ENABLE ROW LEVEL SECURITY;

-- 5. Messaging RLS Policies (authenticated-only)

-- 5a. Conversations (read-only for non-blocked members; created via RPC only)
DROP POLICY IF EXISTS "conversations_select_member" ON public.conversations;
CREATE POLICY "conversations_select_member"
ON public.conversations
FOR SELECT
TO authenticated
USING (
  private.is_conversation_member((SELECT auth.uid()), id)
  AND NOT private.is_conversation_blocked(id)
);

-- 5b. Conversation Participants (strictly own row ONLY so private muted_until,
--     archived_at, and unread_count are never exposed to the conversation peer)
DROP POLICY IF EXISTS "conv_participants_select_member" ON public.conversation_participants;
DROP POLICY IF EXISTS "conv_participants_select_own" ON public.conversation_participants;
CREATE POLICY "conv_participants_select_own"
ON public.conversation_participants
FOR SELECT
TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND NOT private.is_conversation_blocked(conversation_id)
);

DROP POLICY IF EXISTS "conv_participants_update_own" ON public.conversation_participants;
CREATE POLICY "conv_participants_update_own"
ON public.conversation_participants
FOR UPDATE
TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND NOT private.is_conversation_blocked(conversation_id)
)
WITH CHECK (
  user_id = (SELECT auth.uid())
);

-- 5b-ii. Conversation Read Receipts (peer-visible read markers ONLY; no private prefs)
DROP POLICY IF EXISTS "conv_read_receipts_select_member" ON public.conversation_read_receipts;
CREATE POLICY "conv_read_receipts_select_member"
ON public.conversation_read_receipts
FOR SELECT
TO authenticated
USING (
  private.is_conversation_member((SELECT auth.uid()), conversation_id)
  AND NOT private.is_conversation_blocked(conversation_id)
);

-- 5c. Messages (member-only read/send; own non-deleted edit/soft-delete; NO hard DELETE)
DROP POLICY IF EXISTS "messages_select_member" ON public.messages;
CREATE POLICY "messages_select_member"
ON public.messages
FOR SELECT
TO authenticated
USING (
  private.is_conversation_member((SELECT auth.uid()), conversation_id)
  AND NOT private.is_conversation_blocked(conversation_id)
);

DROP POLICY IF EXISTS "messages_insert_member" ON public.messages;
CREATE POLICY "messages_insert_member"
ON public.messages
FOR INSERT
TO authenticated
WITH CHECK (
  sender_id = (SELECT auth.uid())
  AND deleted_at IS NULL
  AND private.can_send_in_conversation((SELECT auth.uid()), conversation_id)
  AND (
    pitch_id IS NULL
    OR private.can_view_pitch((SELECT auth.uid()), pitch_id)
  )
);

DROP POLICY IF EXISTS "messages_update_own" ON public.messages;
CREATE POLICY "messages_update_own"
ON public.messages
FOR UPDATE
TO authenticated
USING (
  sender_id = (SELECT auth.uid())
  AND deleted_at IS NULL
  AND NOT private.is_conversation_blocked(conversation_id)
)
WITH CHECK (
  sender_id = (SELECT auth.uid())
);

DROP POLICY IF EXISTS "messages_delete_own" ON public.messages;

-- 5d. Message Attachments (member-only read of non-deleted messages; uploader insert/delete)
DROP POLICY IF EXISTS "msg_attachments_select_member" ON public.message_attachments;
CREATE POLICY "msg_attachments_select_member"
ON public.message_attachments
FOR SELECT
TO authenticated
USING (
  private.is_conversation_member((SELECT auth.uid()), conversation_id)
  AND NOT private.is_conversation_blocked(conversation_id)
  AND EXISTS (
    SELECT 1
    FROM public.messages m
    WHERE m.id = message_id
      AND m.deleted_at IS NULL
  )
);

DROP POLICY IF EXISTS "msg_attachments_insert_own" ON public.message_attachments;
CREATE POLICY "msg_attachments_insert_own"
ON public.message_attachments
FOR INSERT
TO authenticated
WITH CHECK (
  uploader_id = (SELECT auth.uid())
  AND private.can_send_in_conversation((SELECT auth.uid()), conversation_id)
  AND EXISTS (
    SELECT 1
    FROM public.messages m
    WHERE m.id = message_id
      AND m.conversation_id = conversation_id
      AND m.sender_id = (SELECT auth.uid())
      AND m.deleted_at IS NULL
  )
);

DROP POLICY IF EXISTS "msg_attachments_delete_own" ON public.message_attachments;
CREATE POLICY "msg_attachments_delete_own"
ON public.message_attachments
FOR DELETE
TO authenticated
USING (uploader_id = (SELECT auth.uid()));

-- 6. Pitch Vault RLS Policies (strictly authenticated-only; NO anon access)

-- 6a. Pitches (soft-delete only; hard DELETE revoked in 0012)
DROP POLICY IF EXISTS "pitches_select_visible" ON public.pitches;
CREATE POLICY "pitches_select_visible"
ON public.pitches
FOR SELECT
TO authenticated
USING (
  deleted_at IS NULL
  AND private.can_view_pitch((SELECT auth.uid()), id)
);

DROP POLICY IF EXISTS "pitches_insert_own" ON public.pitches;
CREATE POLICY "pitches_insert_own"
ON public.pitches
FOR INSERT
TO authenticated
WITH CHECK (
  founder_id = (SELECT auth.uid())
  AND deleted_at IS NULL
);

DROP POLICY IF EXISTS "pitches_update_own" ON public.pitches;
CREATE POLICY "pitches_update_own"
ON public.pitches
FOR UPDATE
TO authenticated
USING (
  founder_id = (SELECT auth.uid())
  AND deleted_at IS NULL
)
WITH CHECK (
  founder_id = (SELECT auth.uid())
);

DROP POLICY IF EXISTS "pitches_delete_own" ON public.pitches;

-- 6b. Pitch Documents (metadata visible to pitch viewers; downloads strictly gated
--     by private.can_download_pitch_document() in Storage RLS & signed-url endpoint)
DROP POLICY IF EXISTS "pitch_docs_select_visible" ON public.pitch_documents;
CREATE POLICY "pitch_docs_select_visible"
ON public.pitch_documents
FOR SELECT
TO authenticated
USING (private.can_view_pitch((SELECT auth.uid()), pitch_id));

DROP POLICY IF EXISTS "pitch_docs_insert_own" ON public.pitch_documents;
CREATE POLICY "pitch_docs_insert_own"
ON public.pitch_documents
FOR INSERT
TO authenticated
WITH CHECK (
  uploader_id = (SELECT auth.uid())
  AND EXISTS (
    SELECT 1
    FROM public.pitches p
    WHERE p.id = pitch_id
      AND p.founder_id = (SELECT auth.uid())
      AND p.deleted_at IS NULL
  )
);

DROP POLICY IF EXISTS "pitch_docs_update_own" ON public.pitch_documents;
CREATE POLICY "pitch_docs_update_own"
ON public.pitch_documents
FOR UPDATE
TO authenticated
USING (uploader_id = (SELECT auth.uid()))
WITH CHECK (uploader_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "pitch_docs_delete_own" ON public.pitch_documents;
CREATE POLICY "pitch_docs_delete_own"
ON public.pitch_documents
FOR DELETE
TO authenticated
USING (uploader_id = (SELECT auth.uid()));

-- 6c. Pitch Access Grants (strictly private to grantee and pitch founder;
--     uses non-recursive private helpers so grantees can still view/withdraw
--     their own pending requests if pitch status changes, while revoked,
--     declined, and expired grants are hidden from grantees and pitch privacy
--     stays strictly fail-closed on public.pitches & pitch_documents)
DROP POLICY IF EXISTS "pitch_access_select_participant" ON public.pitch_access_grants;
CREATE POLICY "pitch_access_select_participant"
ON public.pitch_access_grants
FOR SELECT
TO authenticated
USING (
  (
    grantee_id = (SELECT auth.uid())
    AND (
      status = 'pending'
      OR (
        status = 'approved'
        AND (expires_at IS NULL OR expires_at > NOW())
      )
    )
    AND private.is_pitch_accessible_for_participant_record((SELECT auth.uid()), pitch_id)
  )
  OR (
    private.is_pitch_founder((SELECT auth.uid()), pitch_id)
    AND NOT private.is_blocked((SELECT auth.uid()), grantee_id)
  )
);

DROP POLICY IF EXISTS "pitch_access_insert_authenticated" ON public.pitch_access_grants;
CREATE POLICY "pitch_access_insert_authenticated"
ON public.pitch_access_grants
FOR INSERT
TO authenticated
WITH CHECK (
  (
    grantee_id = (SELECT auth.uid())
    AND status = 'pending'
    AND EXISTS (
      SELECT 1
      FROM public.pitches p
      WHERE p.id = pitch_id
        AND p.deleted_at IS NULL
        AND p.founder_id <> (SELECT auth.uid())
        AND p.visibility = 'public'
        AND p.status = 'active'
        AND p.deck_access_mode = 'request_only'
        AND NOT private.is_blocked((SELECT auth.uid()), p.founder_id)
        AND private.can_socially_view_profile((SELECT auth.uid()), p.founder_id)
    )
  )
  OR (
    grantee_id <> (SELECT auth.uid())
    AND status = 'approved'
    AND NOT private.is_blocked((SELECT auth.uid()), grantee_id)
    AND private.can_socially_view_profile((SELECT auth.uid()), grantee_id)
    AND EXISTS (
      SELECT 1
      FROM public.pitches p
      WHERE p.id = pitch_id
        AND p.founder_id = (SELECT auth.uid())
        AND p.status IN ('active', 'paused', 'funded')
        AND p.deleted_at IS NULL
    )
  )
);

DROP POLICY IF EXISTS "pitch_access_update_founder" ON public.pitch_access_grants;
CREATE POLICY "pitch_access_update_founder"
ON public.pitch_access_grants
FOR UPDATE
TO authenticated
USING (private.is_pitch_founder((SELECT auth.uid()), pitch_id))
WITH CHECK (private.is_pitch_founder((SELECT auth.uid()), pitch_id));

DROP POLICY IF EXISTS "pitch_access_delete_grantee_pending" ON public.pitch_access_grants;
CREATE POLICY "pitch_access_delete_grantee_pending"
ON public.pitch_access_grants
FOR DELETE
TO authenticated
USING (
  grantee_id = (SELECT auth.uid())
  AND status = 'pending'
  AND private.is_pitch_accessible_for_participant_record((SELECT auth.uid()), pitch_id)
);

-- 6d. Pitch Interests (strictly private to interested user & pitch founder;
--     interested user retains read/withdraw access to own inquiry even if
--     pitch status later changes, without bypassing pitch visibility)
DROP POLICY IF EXISTS "pitch_interests_select_participant" ON public.pitch_interests;
CREATE POLICY "pitch_interests_select_participant"
ON public.pitch_interests
FOR SELECT
TO authenticated
USING (
  (
    interested_user_id = (SELECT auth.uid())
    AND private.is_pitch_accessible_for_participant_record((SELECT auth.uid()), pitch_id)
  )
  OR (
    private.is_pitch_founder((SELECT auth.uid()), pitch_id)
    AND NOT private.is_blocked((SELECT auth.uid()), interested_user_id)
  )
);

DROP POLICY IF EXISTS "pitch_interests_insert_authenticated" ON public.pitch_interests;
CREATE POLICY "pitch_interests_insert_authenticated"
ON public.pitch_interests
FOR INSERT
TO authenticated
WITH CHECK (
  interested_user_id = (SELECT auth.uid())
  AND status = 'new'
  AND private.can_view_pitch((SELECT auth.uid()), pitch_id)
  AND EXISTS (
    SELECT 1
    FROM public.pitches p
    WHERE p.id = pitch_id
      AND p.founder_id <> (SELECT auth.uid())
      AND p.deleted_at IS NULL
  )
);

DROP POLICY IF EXISTS "pitch_interests_update_participant" ON public.pitch_interests;
CREATE POLICY "pitch_interests_update_participant"
ON public.pitch_interests
FOR UPDATE
TO authenticated
USING (
  interested_user_id = (SELECT auth.uid())
  OR private.is_pitch_founder((SELECT auth.uid()), pitch_id)
)
WITH CHECK (
  interested_user_id = (SELECT auth.uid())
  OR private.is_pitch_founder((SELECT auth.uid()), pitch_id)
);

DROP POLICY IF EXISTS "pitch_interests_delete_own" ON public.pitch_interests;
CREATE POLICY "pitch_interests_delete_own"
ON public.pitch_interests
FOR DELETE
TO authenticated
USING (
  interested_user_id = (SELECT auth.uid())
  AND private.is_pitch_accessible_for_participant_record((SELECT auth.uid()), pitch_id)
);

-- 7. Phase 4 Atomic RPCs (all authenticated-only; explicit empty search_path)

-- 7a. Race-safe canonical 1:1 direct conversation creation / resume
CREATE OR REPLACE FUNCTION public.get_or_create_direct_conversation(
  p_target_user_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_low uuid;
  v_high uuid;
  v_conv_id uuid;
  v_both_active boolean;
BEGIN
  IF v_uid IS NULL OR p_target_user_id IS NULL OR v_uid = p_target_user_id THEN
    RAISE EXCEPTION 'Cannot start a conversation with this user'
      USING ERRCODE = '42501';
  END IF;

  IF private.is_blocked(v_uid, p_target_user_id) THEN
    RAISE EXCEPTION 'Cannot start a conversation with this user'
      USING ERRCODE = '42501';
  END IF;

  v_low := LEAST(v_uid, p_target_user_id);
  v_high := GREATEST(v_uid, p_target_user_id);

  -- Resume existing canonical 1:1 thread if neither account is suspended
  SELECT c.id
  INTO v_conv_id
  FROM public.conversations c
  WHERE c.type = 'direct'
    AND c.direct_user_low = v_low
    AND c.direct_user_high = v_high;

  IF v_conv_id IS NOT NULL THEN
    SELECT COUNT(*) = 2
    INTO v_both_active
    FROM public.profiles p
    WHERE p.id IN (v_low, v_high)
      AND (p.suspended_until IS NULL OR p.suspended_until <= NOW());

    IF NOT v_both_active THEN
      RAISE EXCEPTION 'Cannot start a conversation with this user'
        USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.conversation_participants (conversation_id, user_id)
    VALUES (v_conv_id, v_low), (v_conv_id, v_high)
    ON CONFLICT (conversation_id, user_id) DO NOTHING;

    INSERT INTO public.conversation_read_receipts (conversation_id, user_id)
    VALUES (v_conv_id, v_low), (v_conv_id, v_high)
    ON CONFLICT (conversation_id, user_id) DO NOTHING;

    UPDATE public.conversation_participants
    SET archived_at = NULL
    WHERE conversation_id = v_conv_id
      AND user_id = v_uid
      AND archived_at IS NOT NULL;

    RETURN v_conv_id;
  END IF;

  -- New conversation: strictly enforce recipient dm_policy & profile visibility
  -- (uses the same 42501 error message as block checks to avoid block oracles)
  IF NOT private.can_initiate_dm(v_uid, p_target_user_id) THEN
    RAISE EXCEPTION 'Cannot start a conversation with this user'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.conversations (
    type,
    direct_user_low,
    direct_user_high,
    created_by
  )
  VALUES ('direct', v_low, v_high, v_uid)
  ON CONFLICT (direct_user_low, direct_user_high) WHERE type = 'direct'
  DO NOTHING
  RETURNING id INTO v_conv_id;

  IF v_conv_id IS NULL THEN
    SELECT c.id
    INTO v_conv_id
    FROM public.conversations c
    WHERE c.type = 'direct'
      AND c.direct_user_low = v_low
      AND c.direct_user_high = v_high;
  END IF;

  INSERT INTO public.conversation_participants (conversation_id, user_id)
  VALUES (v_conv_id, v_low), (v_conv_id, v_high)
  ON CONFLICT (conversation_id, user_id) DO NOTHING;

  INSERT INTO public.conversation_read_receipts (conversation_id, user_id)
  VALUES (v_conv_id, v_low), (v_conv_id, v_high)
  ON CONFLICT (conversation_id, user_id) DO NOTHING;

  RETURN v_conv_id;
END;
$$;

-- 7b. Mark conversation read (updates read receipt, zeroes unread_count, clears
--     coalesced 'new_message' notification, and returns updated total unread count)
CREATE OR REPLACE FUNCTION public.mark_conversation_read(
  p_conversation_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_latest_id uuid;
  v_latest_at timestamptz;
  v_total_unread integer;
BEGIN
  IF v_uid IS NULL
    OR NOT private.is_conversation_member(v_uid, p_conversation_id)
    OR private.is_conversation_blocked(p_conversation_id)
  THEN
    RAISE EXCEPTION 'Unauthorized conversation read update' USING ERRCODE = '42501';
  END IF;

  SELECT m.id, m.created_at
  INTO v_latest_id, v_latest_at
  FROM public.messages m
  WHERE m.conversation_id = p_conversation_id
  ORDER BY m.created_at DESC, m.id DESC
  LIMIT 1;

  UPDATE public.conversation_participants cp
  SET unread_count = 0
  WHERE cp.conversation_id = p_conversation_id
    AND cp.user_id = v_uid;

  INSERT INTO public.conversation_read_receipts (
    conversation_id,
    user_id,
    last_read_at,
    last_read_message_id,
    updated_at
  )
  VALUES (
    p_conversation_id,
    v_uid,
    COALESCE(v_latest_at, NOW()),
    v_latest_id,
    NOW()
  )
  ON CONFLICT (conversation_id, user_id) DO UPDATE
  SET
    last_read_at = GREATEST(
      COALESCE(public.conversation_read_receipts.last_read_at, '-infinity'::timestamptz),
      EXCLUDED.last_read_at
    ),
    last_read_message_id = COALESCE(
      EXCLUDED.last_read_message_id,
      public.conversation_read_receipts.last_read_message_id
    ),
    updated_at = NOW();

  UPDATE public.notifications n
  SET read_at = NOW()
  WHERE n.recipient_id = v_uid
    AND n.type = 'new_message'
    AND n.entity_type = 'conversation'
    AND n.entity_id = p_conversation_id
    AND n.read_at IS NULL;

  SELECT COALESCE(SUM(cp.unread_count), 0)::integer
  INTO v_total_unread
  FROM public.conversation_participants cp
  INNER JOIN public.conversations c ON c.id = cp.conversation_id
  WHERE cp.user_id = v_uid
    AND cp.archived_at IS NULL
    AND NOT private.is_blocked(c.direct_user_low, c.direct_user_high);

  RETURN COALESCE(v_total_unread, 0);
END;
$$;

-- 7c. Total unread direct messages count (SECURITY INVOKER — 100% caller RLS)
CREATE OR REPLACE FUNCTION public.get_unread_messages_count()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT COALESCE(SUM(cp.unread_count), 0)::integer
  FROM public.conversation_participants cp
  WHERE cp.user_id = (SELECT auth.uid())
    AND cp.archived_at IS NULL
    AND cp.unread_count > 0
    AND NOT private.is_conversation_blocked(cp.conversation_id);
$$;

-- 7c-ii. Authoritative send-capability check (L-2: accurately reflects both
--        participants' suspension, block status, and membership without leaking
--        private profile fields or suspended_until timestamps)
CREATE OR REPLACE FUNCTION public.can_send_in_conversation(
  p_conversation_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.can_send_in_conversation((SELECT auth.uid()), p_conversation_id);
$$;

-- 7c-iii. Atomic message + attachment metadata insert (M-1)
--         Runs as SECURITY INVOKER so 100% of caller RLS policies, column grants,
--         and BEFORE/AFTER triggers execute inside ONE PostgreSQL transaction.
--         Any failure rolls back messages, attachments, unread counts, previews,
--         and notifications atomically without leaving tombstones or orphans.
CREATE OR REPLACE FUNCTION public.send_message_with_attachments(
  p_conversation_id uuid,
  p_body text DEFAULT '',
  p_pitch_id uuid DEFAULT NULL,
  p_attachments jsonb DEFAULT '[]'::jsonb
)
RETURNS SETOF public.messages
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_body text := trim(COALESCE(p_body, ''));
  v_attachments jsonb := COALESCE(p_attachments, '[]'::jsonb);
  v_attach_count integer;
  v_idx integer;
  v_item jsonb;
  v_storage_path text;
  v_mime_type text;
  v_byte_size_raw text;
  v_byte_size integer;
  v_width_raw text;
  v_width integer;
  v_height_raw text;
  v_height integer;
  v_seen_paths text[] := ARRAY[]::text[];
  v_message public.messages%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR p_conversation_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized message action' USING ERRCODE = '42501';
  END IF;

  IF NOT private.can_send_in_conversation(v_uid, p_conversation_id) THEN
    RAISE EXCEPTION 'Unauthorized message action' USING ERRCODE = '42501';
  END IF;

  IF p_pitch_id IS NOT NULL AND NOT private.can_view_pitch(v_uid, p_pitch_id) THEN
    RAISE EXCEPTION 'Unauthorized pitch reference' USING ERRCODE = '42501';
  END IF;

  IF char_length(v_body) > 4000 THEN
    RAISE EXCEPTION 'Message exceeds maximum length of 4000 characters'
      USING ERRCODE = '23514';
  END IF;

  IF jsonb_typeof(v_attachments) <> 'array' THEN
    RAISE EXCEPTION 'Invalid attachments payload' USING ERRCODE = '22023';
  END IF;

  v_attach_count := jsonb_array_length(v_attachments);
  IF v_attach_count > 4 THEN
    RAISE EXCEPTION 'A message can include at most 4 image attachments'
      USING ERRCODE = '23514';
  END IF;

  IF char_length(v_body) = 0 AND v_attach_count = 0 THEN
    RAISE EXCEPTION 'Message must include text or at least one image attachment'
      USING ERRCODE = '23514';
  END IF;

  -- Pre-validate all attachment metadata before writing any row
  FOR v_idx IN 0 .. v_attach_count - 1 LOOP
    v_item := v_attachments -> v_idx;
    IF v_item IS NULL OR jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'Invalid attachment item' USING ERRCODE = '22023';
    END IF;

    v_storage_path := v_item ->> 'storage_path';
    v_mime_type := v_item ->> 'mime_type';
    v_byte_size_raw := v_item ->> 'byte_size';
    v_width_raw := v_item ->> 'width';
    v_height_raw := v_item ->> 'height';

    IF v_storage_path IS NULL OR v_storage_path !~ (
      '^' || p_conversation_id::text || '/' || v_uid::text ||
      '/msg-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
    ) THEN
      RAISE EXCEPTION 'Unauthorized message attachment path' USING ERRCODE = '42501';
    END IF;

    IF v_storage_path = ANY(v_seen_paths) THEN
      RAISE EXCEPTION 'Duplicate message attachment path' USING ERRCODE = '23505';
    END IF;
    v_seen_paths := array_append(v_seen_paths, v_storage_path);

    IF v_mime_type IS NULL OR v_mime_type NOT IN ('image/jpeg', 'image/png', 'image/webp') THEN
      RAISE EXCEPTION 'Unsupported message attachment MIME type' USING ERRCODE = '23514';
    END IF;

    IF NOT (
      (v_mime_type = 'image/jpeg' AND v_storage_path LIKE '%.jpg')
      OR (v_mime_type = 'image/png' AND v_storage_path LIKE '%.png')
      OR (v_mime_type = 'image/webp' AND v_storage_path LIKE '%.webp')
    ) THEN
      RAISE EXCEPTION 'Attachment MIME type does not match file extension'
        USING ERRCODE = '23514';
    END IF;

    IF v_byte_size_raw IS NULL OR v_byte_size_raw !~ '^[0-9]{1,8}$' THEN
      RAISE EXCEPTION 'Invalid message attachment size' USING ERRCODE = '23514';
    END IF;
    v_byte_size := v_byte_size_raw::integer;
    IF v_byte_size <= 0 OR v_byte_size > 8388608 THEN
      RAISE EXCEPTION 'Attachment size exceeds allowed 8 MB limit' USING ERRCODE = '23514';
    END IF;

    IF v_width_raw IS NOT NULL THEN
      IF v_width_raw !~ '^[0-9]{1,5}$' OR v_width_raw::integer <= 0 OR v_width_raw::integer > 12000 THEN
        RAISE EXCEPTION 'Invalid attachment width' USING ERRCODE = '23514';
      END IF;
    END IF;

    IF v_height_raw IS NOT NULL THEN
      IF v_height_raw !~ '^[0-9]{1,5}$' OR v_height_raw::integer <= 0 OR v_height_raw::integer > 12000 THEN
        RAISE EXCEPTION 'Invalid attachment height' USING ERRCODE = '23514';
      END IF;
    END IF;
  END LOOP;

  -- Atomic insert of message + attachment metadata (caller RLS & triggers active)
  INSERT INTO public.messages (
    conversation_id,
    sender_id,
    body,
    has_attachment,
    pitch_id
  )
  VALUES (
    p_conversation_id,
    v_uid,
    v_body,
    v_attach_count > 0,
    p_pitch_id
  )
  RETURNING *
  INTO v_message;

  FOR v_idx IN 0 .. v_attach_count - 1 LOOP
    v_item := v_attachments -> v_idx;
    v_storage_path := v_item ->> 'storage_path';
    v_mime_type := v_item ->> 'mime_type';
    v_byte_size := (v_item ->> 'byte_size')::integer;
    v_width := CASE
      WHEN (v_item ->> 'width') IS NULL THEN NULL
      ELSE (v_item ->> 'width')::integer
    END;
    v_height := CASE
      WHEN (v_item ->> 'height') IS NULL THEN NULL
      ELSE (v_item ->> 'height')::integer
    END;

    INSERT INTO public.message_attachments (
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
    )
    VALUES (
      v_message.id,
      p_conversation_id,
      v_uid,
      'message-attachments',
      v_storage_path,
      v_mime_type,
      v_byte_size,
      v_width,
      v_height,
      v_idx::smallint
    );
  END LOOP;

  RETURN NEXT v_message;
  RETURN;
END;
$$;

-- 7d. Keyset-paginated inbox conversations list (SECURITY INVOKER — 100% caller RLS)
CREATE OR REPLACE FUNCTION public.get_my_conversations(
  p_cursor_at timestamptz DEFAULT NULL,
  p_cursor_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 20
)
RETURNS TABLE (
  conversation_id uuid,
  partner_id uuid,
  last_message_id uuid,
  last_message_at timestamptz,
  last_message_preview text,
  last_message_sender_id uuid,
  my_unread_count integer,
  my_last_read_at timestamptz,
  my_muted_until timestamptz,
  partner_last_read_at timestamptz,
  partner_last_read_message_id uuid,
  sort_at timestamptz,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 51);
BEGIN
  IF v_uid IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    c.id AS conversation_id,
    CASE WHEN c.direct_user_low = v_uid THEN c.direct_user_high ELSE c.direct_user_low END AS partner_id,
    c.last_message_id,
    c.last_message_at,
    c.last_message_preview,
    c.last_message_sender_id,
    me.unread_count AS my_unread_count,
    my_rr.last_read_at AS my_last_read_at,
    me.muted_until AS my_muted_until,
    peer_rr.last_read_at AS partner_last_read_at,
    peer_rr.last_read_message_id AS partner_last_read_message_id,
    COALESCE(c.last_message_at, c.created_at) AS sort_at,
    c.created_at
  FROM public.conversations c
  INNER JOIN public.conversation_participants me
    ON me.conversation_id = c.id
    AND me.user_id = v_uid
  LEFT JOIN public.conversation_read_receipts my_rr
    ON my_rr.conversation_id = c.id
    AND my_rr.user_id = v_uid
  LEFT JOIN public.conversation_read_receipts peer_rr
    ON peer_rr.conversation_id = c.id
    AND peer_rr.user_id <> v_uid
  WHERE me.archived_at IS NULL
    AND NOT private.is_conversation_blocked(c.id)
    AND (
      p_cursor_at IS NULL
      OR p_cursor_id IS NULL
      OR COALESCE(c.last_message_at, c.created_at) < p_cursor_at
      OR (
        COALESCE(c.last_message_at, c.created_at) = p_cursor_at
        AND c.id < p_cursor_id
      )
    )
  ORDER BY COALESCE(c.last_message_at, c.created_at) DESC, c.id DESC
  LIMIT v_limit;
END;
$$;

-- 7e. Keyset-paginated Pitch Vault discovery (SECURITY INVOKER — authenticated-only)
--     Returns ONLY active public pitches from non-blocked, socially viewable founders.
--     Private pitches are never returned here.
CREATE OR REPLACE FUNCTION public.get_discoverable_pitches(
  p_search text DEFAULT NULL,
  p_stage public.startup_stage_enum DEFAULT NULL,
  p_industry text DEFAULT NULL,
  p_funding_seeking boolean DEFAULT NULL,
  p_cursor_created_at timestamptz DEFAULT NULL,
  p_cursor_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 15
)
RETURNS TABLE (
  id uuid,
  founder_id uuid,
  startup_name text,
  tagline text,
  description text,
  industry text,
  stage public.startup_stage_enum,
  location text,
  website_url text,
  funding_seeking boolean,
  funding_amount_min_usd bigint,
  funding_amount_max_usd bigint,
  funding_currency text,
  funding_round_label text,
  visibility public.pitch_visibility_enum,
  deck_access_mode public.pitch_deck_access_enum,
  status public.pitch_status_enum,
  interests_count integer,
  documents_count integer,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 15), 1), 51);
  v_search text := nullif(left(trim(COALESCE(p_search, '')), 200), '');
  v_industry text := nullif(left(trim(COALESCE(p_industry, '')), 80), '');
BEGIN
  IF v_uid IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    p.founder_id,
    p.startup_name,
    p.tagline,
    p.description,
    p.industry,
    p.stage,
    p.location,
    p.website_url,
    p.funding_seeking,
    p.funding_amount_min_usd,
    p.funding_amount_max_usd,
    p.funding_currency,
    p.funding_round_label,
    p.visibility,
    p.deck_access_mode,
    p.status,
    p.interests_count,
    p.documents_count,
    p.created_at,
    p.updated_at
  FROM public.pitches p
  WHERE p.deleted_at IS NULL
    AND p.visibility = 'public'
    AND p.status = 'active'
    AND private.can_view_pitch(v_uid, p.id)
    AND (p_stage IS NULL OR p.stage = p_stage)
    AND (v_industry IS NULL OR lower(p.industry) = lower(v_industry))
    AND (p_funding_seeking IS NULL OR p.funding_seeking = p_funding_seeking)
    AND (
      v_search IS NULL
      OR p.search_vector @@ websearch_to_tsquery('english', v_search)
    )
    AND (
      p_cursor_created_at IS NULL
      OR p_cursor_id IS NULL
      OR p.created_at < p_cursor_created_at
      OR (p.created_at = p_cursor_created_at AND p.id < p_cursor_id)
    )
  ORDER BY p.created_at DESC, p.id DESC
  LIMIT v_limit;
END;
$$;

-- 7f. Audited Pitch Document Access Logger (verifies download authorization before
--     recording to immutable audit_logs without requiring service_role in app code;
--     coalesces duplicate entries within 30s per (actor, document) to prevent flooding)
CREATE OR REPLACE FUNCTION public.log_pitch_document_access(
  p_document_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_pitch_id uuid;
BEGIN
  IF v_uid IS NULL OR p_document_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT pd.pitch_id
  INTO v_pitch_id
  FROM public.pitch_documents pd
  WHERE pd.id = p_document_id;

  IF v_pitch_id IS NULL OR NOT private.can_download_pitch_document(v_uid, v_pitch_id) THEN
    RETURN false;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.audit_logs a
    WHERE a.actor_id = v_uid
      AND a.action = 'pitch_document.signed_url_issued'
      AND a.resource_type = 'pitch_document'
      AND a.resource_id = p_document_id::text
      AND a.created_at > NOW() - INTERVAL '30 seconds'
  ) THEN
    INSERT INTO public.audit_logs (
      actor_id,
      action,
      resource_type,
      resource_id,
      metadata
    )
    VALUES (
      v_uid,
      'pitch_document.signed_url_issued',
      'pitch_document',
      p_document_id::text,
      jsonb_build_object('pitch_id', v_pitch_id)
    );
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.get_or_create_direct_conversation(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_conversation_read(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_unread_messages_count() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_send_in_conversation(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.send_message_with_attachments(uuid, text, uuid, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_conversations(timestamptz, uuid, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_discoverable_pitches(
  text,
  public.startup_stage_enum,
  text,
  boolean,
  timestamptz,
  uuid,
  integer
) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.log_pitch_document_access(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_or_create_direct_conversation(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_conversation_read(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_unread_messages_count() TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_send_in_conversation(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.send_message_with_attachments(uuid, text, uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_conversations(timestamptz, uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_discoverable_pitches(
  text,
  public.startup_stage_enum,
  text,
  boolean,
  timestamptz,
  uuid,
  integer
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.log_pitch_document_access(uuid) TO authenticated;
