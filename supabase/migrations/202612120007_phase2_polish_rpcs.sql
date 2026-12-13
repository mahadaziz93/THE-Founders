-- ============================================================================
-- Phase 2 Migration 0007: Polish RPCs & Discovery/Notification Pagination Indexes
-- Prepared locally for review — DO NOT apply without explicit approval.
-- ============================================================================

-- 1. Secure Blocked-Account Identity Lookup
--    Allows a signed-in user to view ONLY the minimal identity (username and
--    full_name) of accounts they personally blocked in Settings -> Privacy,
--    without relaxing profiles_select_visible RLS or exposing blocked profiles
--    anywhere else on the platform.
CREATE OR REPLACE FUNCTION public.get_my_blocked_accounts()
RETURNS TABLE (
  blocked_id uuid,
  username text,
  full_name text,
  reason text,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    ub.blocked_id,
    p.username::text AS username,
    p.full_name,
    ub.reason,
    ub.created_at
  FROM public.user_blocks ub
  INNER JOIN public.profiles p ON p.id = ub.blocked_id
  WHERE ub.blocker_id = (SELECT auth.uid())
  ORDER BY ub.created_at DESC, ub.blocked_id DESC;
$$;

REVOKE ALL ON FUNCTION public.get_my_blocked_accounts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_blocked_accounts() TO authenticated;

-- 2. Paginated Suggested Founders Discovery (RLS-Enforced)
--    Runs as SECURITY INVOKER so all profiles, follows, connections, and block
--    RLS policies remain fully enforced. Excludes self, followed accounts, and
--    pending/accepted connections in SQL before applying ranking and pagination,
--    and accurately reports whether each suggested founder already follows the
--    caller (is_followed_by).
CREATE OR REPLACE FUNCTION public.get_suggested_founders(
  p_limit integer DEFAULT 12,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  id uuid,
  username text,
  full_name text,
  headline text,
  avatar_path text,
  primary_role public.user_role_enum,
  location text,
  is_verified boolean,
  industries text[],
  followers_count integer,
  connections_count integer,
  is_followed_by boolean
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_viewer_id uuid := (SELECT auth.uid());
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 12), 1), 51);
  v_offset integer := LEAST(GREATEST(COALESCE(p_offset, 0), 0), 10000);
  v_viewer_industries text[] := '{}'::text[];
BEGIN
  IF v_viewer_id IS NULL THEN
    RETURN;
  END IF;

  SELECT COALESCE(vp.industries, '{}'::text[])
  INTO v_viewer_industries
  FROM public.profiles vp
  WHERE vp.id = v_viewer_id;

  v_viewer_industries := COALESCE(v_viewer_industries, '{}'::text[]);

  RETURN QUERY
  SELECT
    p.id,
    p.username::text AS username,
    p.full_name,
    p.headline,
    p.avatar_path,
    p.primary_role,
    p.location,
    p.is_verified,
    p.industries,
    p.followers_count,
    p.connections_count,
    EXISTS (
      SELECT 1
      FROM public.follows f_in
      WHERE f_in.follower_id = p.id
        AND f_in.following_id = v_viewer_id
    ) AS is_followed_by
  FROM public.profiles p
  WHERE p.id <> v_viewer_id
    AND p.account_visibility = 'public'
    AND p.onboarding_completed = true
    AND (p.suspended_until IS NULL OR p.suspended_until <= NOW())
    AND NOT private.is_blocked(v_viewer_id, p.id)
    AND NOT EXISTS (
      SELECT 1
      FROM public.follows f_out
      WHERE f_out.follower_id = v_viewer_id
        AND f_out.following_id = p.id
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.connections c
      WHERE c.status IN ('pending', 'accepted')
        AND (
          (c.requester_id = v_viewer_id AND c.addressee_id = p.id)
          OR (c.requester_id = p.id AND c.addressee_id = v_viewer_id)
        )
    )
  ORDER BY
    (
      (
        SELECT COUNT(DISTINCT ind)::numeric
        FROM unnest(COALESCE(p.industries, '{}'::text[])) AS ind
        WHERE ind = ANY(v_viewer_industries)
      ) * 10
      + CASE WHEN p.is_verified THEN 4 ELSE 0 END
      + LEAST(p.followers_count, 50) * 0.2
    ) DESC,
    p.followers_count DESC,
    p.created_at DESC,
    p.id DESC
  LIMIT v_limit
  OFFSET v_offset;
END;
$$;

REVOKE ALL ON FUNCTION public.get_suggested_founders(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_suggested_founders(integer, integer) TO authenticated;

-- 3. Supporting Indexes for Discovery & Keyset Notification Pagination
CREATE INDEX IF NOT EXISTS idx_profiles_discover_public
  ON public.profiles (followers_count DESC, created_at DESC, id DESC)
  WHERE account_visibility = 'public' AND onboarding_completed = true;

CREATE INDEX IF NOT EXISTS idx_notifications_recipient_created_id
  ON public.notifications (recipient_id, created_at DESC, id DESC);
