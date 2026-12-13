-- ============================================================================
-- Phase 1 Migration 0003: Hardened RLS Helper Functions & Fail-Closed Policies
-- ============================================================================

-- 1. Security Definer Helper Functions (isolated in private schema)
CREATE OR REPLACE FUNCTION private.is_blocked(u1 uuid, u2 uuid)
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
      FROM public.user_blocks b
      WHERE (b.blocker_id = u1 AND b.blocked_id = u2)
         OR (b.blocker_id = u2 AND b.blocked_id = u1)
    )
  END;
$$;

CREATE OR REPLACE FUNCTION private.is_moderator_or_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(
    ((SELECT auth.jwt()) -> 'app_metadata' ->> 'system_role') IN ('moderator', 'admin'),
    false
  );
$$;

CREATE OR REPLACE FUNCTION private.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(
    ((SELECT auth.jwt()) -> 'app_metadata' ->> 'system_role') = 'admin',
    false
  );
$$;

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
        AND p.account_visibility = 'public'
    )
  END;
$$;

GRANT EXECUTE ON FUNCTION private.is_blocked(uuid, uuid) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION private.is_moderator_or_admin() TO authenticated, anon;
GRANT EXECUTE ON FUNCTION private.is_admin() TO authenticated, anon;
GRANT EXECUTE ON FUNCTION private.can_view_profile(uuid, uuid) TO authenticated, anon;

-- 2. Enable RLS on 100% of Phase 1 tables (fail-closed)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profile_experiences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profile_education ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profile_skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.skill_endorsements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- 3. Profiles Policies
DROP POLICY IF EXISTS "profiles_select_visible" ON public.profiles;
CREATE POLICY "profiles_select_visible"
ON public.profiles
FOR SELECT
TO authenticated, anon
USING (
  id = (SELECT auth.uid())
  OR private.is_moderator_or_admin()
  OR (
    account_visibility = 'public'
    AND (suspended_until IS NULL OR suspended_until <= NOW())
    AND NOT private.is_blocked((SELECT auth.uid()), id)
  )
);

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own"
ON public.profiles
FOR UPDATE
TO authenticated
USING (id = (SELECT auth.uid()))
WITH CHECK (id = (SELECT auth.uid()));

-- 4. Profile Experiences Policies
DROP POLICY IF EXISTS "experiences_select_visible" ON public.profile_experiences;
CREATE POLICY "experiences_select_visible"
ON public.profile_experiences
FOR SELECT
TO authenticated, anon
USING (private.can_view_profile((SELECT auth.uid()), user_id));

DROP POLICY IF EXISTS "experiences_insert_own" ON public.profile_experiences;
CREATE POLICY "experiences_insert_own"
ON public.profile_experiences
FOR INSERT
TO authenticated
WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "experiences_update_own" ON public.profile_experiences;
CREATE POLICY "experiences_update_own"
ON public.profile_experiences
FOR UPDATE
TO authenticated
USING (user_id = (SELECT auth.uid()))
WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "experiences_delete_own" ON public.profile_experiences;
CREATE POLICY "experiences_delete_own"
ON public.profile_experiences
FOR DELETE
TO authenticated
USING (user_id = (SELECT auth.uid()));

-- 5. Profile Education Policies
DROP POLICY IF EXISTS "education_select_visible" ON public.profile_education;
CREATE POLICY "education_select_visible"
ON public.profile_education
FOR SELECT
TO authenticated, anon
USING (private.can_view_profile((SELECT auth.uid()), user_id));

DROP POLICY IF EXISTS "education_insert_own" ON public.profile_education;
CREATE POLICY "education_insert_own"
ON public.profile_education
FOR INSERT
TO authenticated
WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "education_update_own" ON public.profile_education;
CREATE POLICY "education_update_own"
ON public.profile_education
FOR UPDATE
TO authenticated
USING (user_id = (SELECT auth.uid()))
WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "education_delete_own" ON public.profile_education;
CREATE POLICY "education_delete_own"
ON public.profile_education
FOR DELETE
TO authenticated
USING (user_id = (SELECT auth.uid()));

-- 6. Skills Taxonomy & Profile Skills
DROP POLICY IF EXISTS "skills_select_all" ON public.skills;
CREATE POLICY "skills_select_all"
ON public.skills
FOR SELECT
TO authenticated, anon
USING (true);

DROP POLICY IF EXISTS "skills_insert_authenticated" ON public.skills;
CREATE POLICY "skills_insert_authenticated"
ON public.skills
FOR INSERT
TO authenticated
WITH CHECK (true);

DROP POLICY IF EXISTS "profile_skills_select_visible" ON public.profile_skills;
CREATE POLICY "profile_skills_select_visible"
ON public.profile_skills
FOR SELECT
TO authenticated, anon
USING (private.can_view_profile((SELECT auth.uid()), user_id));

DROP POLICY IF EXISTS "profile_skills_insert_own" ON public.profile_skills;
CREATE POLICY "profile_skills_insert_own"
ON public.profile_skills
FOR INSERT
TO authenticated
WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "profile_skills_delete_own" ON public.profile_skills;
CREATE POLICY "profile_skills_delete_own"
ON public.profile_skills
FOR DELETE
TO authenticated
USING (user_id = (SELECT auth.uid()));

-- 7. Skill Endorsements
DROP POLICY IF EXISTS "endorsements_select_visible" ON public.skill_endorsements;
CREATE POLICY "endorsements_select_visible"
ON public.skill_endorsements
FOR SELECT
TO authenticated, anon
USING (
  NOT private.is_blocked((SELECT auth.uid()), endorser_id)
  AND EXISTS (
    SELECT 1
    FROM public.profile_skills ps
    WHERE ps.id = profile_skill_id
      AND private.can_view_profile((SELECT auth.uid()), ps.user_id)
  )
);

DROP POLICY IF EXISTS "endorsements_insert_authenticated" ON public.skill_endorsements;
CREATE POLICY "endorsements_insert_authenticated"
ON public.skill_endorsements
FOR INSERT
TO authenticated
WITH CHECK (
  endorser_id = (SELECT auth.uid())
  AND EXISTS (
    SELECT 1
    FROM public.profile_skills ps
    WHERE ps.id = profile_skill_id
      AND ps.user_id <> (SELECT auth.uid())
      AND private.can_view_profile((SELECT auth.uid()), ps.user_id)
  )
);

DROP POLICY IF EXISTS "endorsements_delete_own" ON public.skill_endorsements;
CREATE POLICY "endorsements_delete_own"
ON public.skill_endorsements
FOR DELETE
TO authenticated
USING (endorser_id = (SELECT auth.uid()));

-- 8. User Blocks (strictly private to blocker)
DROP POLICY IF EXISTS "user_blocks_select_own" ON public.user_blocks;
CREATE POLICY "user_blocks_select_own"
ON public.user_blocks
FOR SELECT
TO authenticated
USING (blocker_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "user_blocks_insert_own" ON public.user_blocks;
CREATE POLICY "user_blocks_insert_own"
ON public.user_blocks
FOR INSERT
TO authenticated
WITH CHECK (
  blocker_id = (SELECT auth.uid())
  AND blocked_id <> (SELECT auth.uid())
);

DROP POLICY IF EXISTS "user_blocks_delete_own" ON public.user_blocks;
CREATE POLICY "user_blocks_delete_own"
ON public.user_blocks
FOR DELETE
TO authenticated
USING (blocker_id = (SELECT auth.uid()));

-- 9. Audit Logs (append-only via service_role; readable only by admins)
DROP POLICY IF EXISTS "audit_logs_select_admin" ON public.audit_logs;
CREATE POLICY "audit_logs_select_admin"
ON public.audit_logs
FOR SELECT
TO authenticated
USING (private.is_admin());
