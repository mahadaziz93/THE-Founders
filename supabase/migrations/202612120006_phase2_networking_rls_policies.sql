-- ============================================================================
-- Phase 2 Migration 0006: Networking & Notifications RLS Policies
-- Prepared for review — DO NOT apply without explicit approval.
-- ============================================================================

-- 1. Hardened Relationship Helper Functions (isolated in private schema)
CREATE OR REPLACE FUNCTION private.is_connected(u1 uuid, u2 uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN u1 IS NULL OR u2 IS NULL OR u1 = u2 THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.connections c
      WHERE c.status = 'accepted'
        AND (
          (c.requester_id = u1 AND c.addressee_id = u2)
          OR (c.requester_id = u2 AND c.addressee_id = u1)
        )
    )
  END;
$$;

CREATE OR REPLACE FUNCTION private.is_following(follower uuid, target uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN follower IS NULL OR target IS NULL OR follower = target THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.follows f
      WHERE f.follower_id = follower
        AND f.following_id = target
    )
  END;
$$;

-- Upgrade profile visibility helper to support `connections_only`
CREATE OR REPLACE FUNCTION private.can_view_profile(viewer_id uuid, target_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN viewer_id = target_id THEN true
    WHEN private.is_moderator_or_admin() THEN true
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

GRANT EXECUTE ON FUNCTION private.is_connected(uuid, uuid) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION private.is_following(uuid, uuid) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION private.can_view_profile(uuid, uuid) TO authenticated, anon;

-- Refresh profiles SELECT policy to honor connections_only
DROP POLICY IF EXISTS "profiles_select_visible" ON public.profiles;
CREATE POLICY "profiles_select_visible"
ON public.profiles
FOR SELECT
TO authenticated, anon
USING (
  id = (SELECT auth.uid())
  OR private.is_moderator_or_admin()
  OR (
    (suspended_until IS NULL OR suspended_until <= NOW())
    AND NOT private.is_blocked((SELECT auth.uid()), id)
    AND (
      account_visibility = 'public'
      OR (
        account_visibility = 'connections_only'
        AND private.is_connected((SELECT auth.uid()), id)
      )
    )
  )
);

-- 2. Enable Fail-Closed RLS on All Phase 2 Tables
ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- 3. Follows Policies
DROP POLICY IF EXISTS "follows_select_visible" ON public.follows;
CREATE POLICY "follows_select_visible"
ON public.follows
FOR SELECT
TO authenticated, anon
USING (
  NOT private.is_blocked((SELECT auth.uid()), follower_id)
  AND NOT private.is_blocked((SELECT auth.uid()), following_id)
  AND (
    follower_id = (SELECT auth.uid())
    OR following_id = (SELECT auth.uid())
    OR (
      private.can_view_profile((SELECT auth.uid()), follower_id)
      AND private.can_view_profile((SELECT auth.uid()), following_id)
    )
  )
);

DROP POLICY IF EXISTS "follows_insert_own" ON public.follows;
CREATE POLICY "follows_insert_own"
ON public.follows
FOR INSERT
TO authenticated
WITH CHECK (
  follower_id = (SELECT auth.uid())
  AND follower_id <> following_id
  AND NOT private.is_blocked((SELECT auth.uid()), following_id)
  AND private.can_view_profile((SELECT auth.uid()), following_id)
);

DROP POLICY IF EXISTS "follows_delete_own" ON public.follows;
CREATE POLICY "follows_delete_own"
ON public.follows
FOR DELETE
TO authenticated
USING (follower_id = (SELECT auth.uid()));

-- 4. Connections Policies
DROP POLICY IF EXISTS "connections_select_participant" ON public.connections;
CREATE POLICY "connections_select_participant"
ON public.connections
FOR SELECT
TO authenticated
USING (
  requester_id = (SELECT auth.uid())
  OR addressee_id = (SELECT auth.uid())
);

DROP POLICY IF EXISTS "connections_insert_requester" ON public.connections;
CREATE POLICY "connections_insert_requester"
ON public.connections
FOR INSERT
TO authenticated
WITH CHECK (
  requester_id = (SELECT auth.uid())
  AND requester_id <> addressee_id
  AND status = 'pending'
  AND NOT private.is_blocked((SELECT auth.uid()), addressee_id)
  AND private.can_view_profile((SELECT auth.uid()), addressee_id)
);

DROP POLICY IF EXISTS "connections_update_participant" ON public.connections;
CREATE POLICY "connections_update_participant"
ON public.connections
FOR UPDATE
TO authenticated
USING (
  requester_id = (SELECT auth.uid())
  OR addressee_id = (SELECT auth.uid())
)
WITH CHECK (
  requester_id = (SELECT auth.uid())
  OR addressee_id = (SELECT auth.uid())
);

DROP POLICY IF EXISTS "connections_delete_participant" ON public.connections;
CREATE POLICY "connections_delete_participant"
ON public.connections
FOR DELETE
TO authenticated
USING (
  requester_id = (SELECT auth.uid())
  OR addressee_id = (SELECT auth.uid())
);

-- 5. Notifications Policies (strictly recipient-scoped; NO client INSERT policy)
DROP POLICY IF EXISTS "notifications_select_recipient" ON public.notifications;
CREATE POLICY "notifications_select_recipient"
ON public.notifications
FOR SELECT
TO authenticated
USING (
  recipient_id = (SELECT auth.uid())
  AND (
    actor_id IS NULL
    OR NOT private.is_blocked((SELECT auth.uid()), actor_id)
  )
);

DROP POLICY IF EXISTS "notifications_update_recipient" ON public.notifications;
CREATE POLICY "notifications_update_recipient"
ON public.notifications
FOR UPDATE
TO authenticated
USING (recipient_id = (SELECT auth.uid()))
WITH CHECK (recipient_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "notifications_delete_recipient" ON public.notifications;
CREATE POLICY "notifications_delete_recipient"
ON public.notifications
FOR DELETE
TO authenticated
USING (recipient_id = (SELECT auth.uid()));
