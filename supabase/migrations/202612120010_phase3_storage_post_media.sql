-- ============================================================================
-- Phase 3 Migration 0010: Private Post Media Storage Bucket & RLS Policies
-- Prepared locally for review — DO NOT apply without explicit approval.
-- ============================================================================

-- Create PRIVATE bucket `post-media` (public = false).
-- All reads require short-lived signed URLs issued under the caller's session
-- and gated by post/profile visibility & bidirectional block checks via RLS.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'post-media',
  'post-media',
  false,
  8388608, -- 8 MB max per image
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Authorized read (governs signed URL generation and object downloads):
-- Uploader can read own folder; moderators/admins can audit reported media;
-- viewers can read ONLY objects attached to a post they can view via can_view_post().
DROP POLICY IF EXISTS "post_media_storage_authorized_read" ON storage.objects;
CREATE POLICY "post_media_storage_authorized_read"
ON storage.objects
FOR SELECT
TO authenticated, anon
USING (
  bucket_id = 'post-media'
  AND (
    (storage.foldername(name))[1] = (SELECT auth.uid())::text
    OR private.is_moderator_or_admin()
    OR EXISTS (
      SELECT 1
      FROM public.post_media pm
      WHERE pm.storage_bucket = 'post-media'
        AND pm.storage_path = name
        AND private.can_view_post((SELECT auth.uid()), pm.post_id)
    )
  )
);

-- Users may only upload immutable UUID-named images into their own `{auth.uid()}/` folder
DROP POLICY IF EXISTS "post_media_storage_owner_insert" ON storage.objects;
CREATE POLICY "post_media_storage_owner_insert"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'post-media'
  AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  AND name ~ (
    '^' || (SELECT auth.uid())::text ||
    '/post-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
  )
);

-- Uploaded post media objects are immutable once created (no in-place overwrite
-- after publication or reporting; edits upload a new UUID and delete the old file).
DROP POLICY IF EXISTS "post_media_storage_owner_update" ON storage.objects;

DROP POLICY IF EXISTS "post_media_storage_owner_delete" ON storage.objects;
CREATE POLICY "post_media_storage_owner_delete"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'post-media'
  AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
);
