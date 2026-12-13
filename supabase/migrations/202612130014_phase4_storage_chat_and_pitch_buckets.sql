-- ============================================================================
-- Phase 4 Migration 0014: Private Chat Attachments & Pitch Decks Storage Buckets
-- Prepared locally for review — DO NOT apply without explicit approval.
-- ============================================================================

-- 1. Create PRIVATE bucket `message-attachments` (public = false, 8 MB images)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'message-attachments',
  'message-attachments',
  false,
  8388608, -- 8 MB max per chat image
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 2. Create PRIVATE bucket `pitch-decks` (public = false, 15 MB PDF / images)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'pitch-decks',
  'pitch-decks',
  false,
  15728640, -- 15 MB max per pitch deck / document
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 3. `message-attachments` Storage Policies (authenticated-only, immutable, block-aware)
--    Path format: `{conversation_id}/{uploader_id}/msg-{uuid}.{jpg|png|webp}`
--    Uses private.try_parse_uuid() so non-UUID object names in other buckets
--    never trigger PostgreSQL cast errors during policy evaluation.
DROP POLICY IF EXISTS "message_attachments_storage_select" ON storage.objects;
CREATE POLICY "message_attachments_storage_select"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'message-attachments'
  AND (
    (
      (storage.foldername(name))[2] = (SELECT auth.uid())::text
      AND private.is_conversation_member(
        (SELECT auth.uid()),
        private.try_parse_uuid((storage.foldername(name))[1])
      )
      AND NOT private.is_conversation_blocked(
        private.try_parse_uuid((storage.foldername(name))[1])
      )
    )
    OR EXISTS (
      SELECT 1
      FROM public.message_attachments ma
      INNER JOIN public.messages m ON m.id = ma.message_id
      WHERE ma.storage_bucket = 'message-attachments'
        AND ma.storage_path = name
        AND m.deleted_at IS NULL
        AND private.is_conversation_member((SELECT auth.uid()), ma.conversation_id)
        AND NOT private.is_conversation_blocked(ma.conversation_id)
    )
  )
);

DROP POLICY IF EXISTS "message_attachments_storage_insert" ON storage.objects;
CREATE POLICY "message_attachments_storage_insert"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'message-attachments'
  AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
  AND private.can_send_in_conversation(
    (SELECT auth.uid()),
    private.try_parse_uuid((storage.foldername(name))[1])
  )
  AND name ~ (
    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/' ||
    (SELECT auth.uid())::text ||
    '/msg-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
  )
);

-- Uploaded chat attachments are immutable (no in-place overwrites)
DROP POLICY IF EXISTS "message_attachments_storage_update" ON storage.objects;

DROP POLICY IF EXISTS "message_attachments_storage_delete" ON storage.objects;
CREATE POLICY "message_attachments_storage_delete"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'message-attachments'
  AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
);

-- 4. `pitch-decks` Storage Policies (authenticated-only, immutable, grant-verified)
--    Path format: `{founder_id}/{pitch_id}/deck-{uuid}.{pdf|jpg|png|webp}`
--    Revoked or expired grants immediately fail private.can_download_pitch_document()
--    so unauthorized users can never mint signed URLs or download documents.
DROP POLICY IF EXISTS "pitch_decks_storage_select" ON storage.objects;
CREATE POLICY "pitch_decks_storage_select"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'pitch-decks'
  AND (
    (storage.foldername(name))[1] = (SELECT auth.uid())::text
    OR EXISTS (
      SELECT 1
      FROM public.pitch_documents pd
      WHERE pd.storage_bucket = 'pitch-decks'
        AND pd.storage_path = name
        AND private.can_download_pitch_document((SELECT auth.uid()), pd.pitch_id)
    )
  )
);

DROP POLICY IF EXISTS "pitch_decks_storage_insert" ON storage.objects;
CREATE POLICY "pitch_decks_storage_insert"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'pitch-decks'
  AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  AND EXISTS (
    SELECT 1
    FROM public.pitches p
    WHERE p.id = private.try_parse_uuid((storage.foldername(name))[2])
      AND p.founder_id = (SELECT auth.uid())
      AND p.deleted_at IS NULL
  )
  AND name ~ (
    '^' || (SELECT auth.uid())::text ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/deck-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|png|webp)$'
  )
);

-- Uploaded pitch deck files are immutable (no in-place overwrites)
DROP POLICY IF EXISTS "pitch_decks_storage_update" ON storage.objects;

DROP POLICY IF EXISTS "pitch_decks_storage_delete" ON storage.objects;
CREATE POLICY "pitch_decks_storage_delete"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'pitch-decks'
  AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
);
