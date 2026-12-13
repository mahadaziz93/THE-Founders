-- ============================================================================
-- Phase 1 Migration 0002: Profiles, Career Credentials, Skills, Blocks & Audit
-- ============================================================================

-- 1. Profiles (1:1 with auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username citext NOT NULL UNIQUE,
  full_name text NOT NULL DEFAULT '',
  headline text,
  bio text,
  avatar_path text,
  cover_path text,
  location text,
  website_url text,
  linkedin_url text,
  github_url text,
  x_url text,
  primary_role public.user_role_enum NOT NULL DEFAULT 'founder',
  open_to text[] NOT NULL DEFAULT '{}'::text[],
  industries text[] NOT NULL DEFAULT '{}'::text[],
  account_visibility public.visibility_enum NOT NULL DEFAULT 'public',
  dm_policy public.dm_policy_enum NOT NULL DEFAULT 'everyone',
  search_indexable boolean NOT NULL DEFAULT true,
  is_verified boolean NOT NULL DEFAULT false,
  verification_tier text,
  system_role public.system_role_enum NOT NULL DEFAULT 'user',
  followers_count integer NOT NULL DEFAULT 0 CHECK (followers_count >= 0),
  following_count integer NOT NULL DEFAULT 0 CHECK (following_count >= 0),
  connections_count integer NOT NULL DEFAULT 0 CHECK (connections_count >= 0),
  onboarding_completed boolean NOT NULL DEFAULT false,
  suspended_until timestamptz,
  search_vector tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(full_name, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(username::text, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(headline, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(bio, '')), 'C')
  ) STORED,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),

  CONSTRAINT profiles_username_format CHECK (username::text ~ '^[a-z0-9_]{3,30}$'),
  CONSTRAINT profiles_full_name_len CHECK (char_length(full_name) <= 100),
  CONSTRAINT profiles_headline_len CHECK (headline IS NULL OR char_length(headline) <= 160),
  CONSTRAINT profiles_bio_len CHECK (bio IS NULL OR char_length(bio) <= 1500),
  CONSTRAINT profiles_open_to_max CHECK (coalesce(array_length(open_to, 1), 0) <= 10),
  CONSTRAINT profiles_industries_max CHECK (coalesce(array_length(industries, 1), 0) <= 10)
);

CREATE INDEX IF NOT EXISTS idx_profiles_search_vector
  ON public.profiles USING GIN (search_vector);
CREATE INDEX IF NOT EXISTS idx_profiles_username_trgm
  ON public.profiles USING GIN ((username::text) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_profiles_role_visibility
  ON public.profiles (primary_role, account_visibility);

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 2. Work & Venture Experience
CREATE TABLE IF NOT EXISTS public.profile_experiences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  company_name text NOT NULL,
  title text NOT NULL,
  employment_type public.employment_type_enum NOT NULL DEFAULT 'founder',
  location text,
  start_date date NOT NULL,
  end_date date,
  is_current boolean NOT NULL DEFAULT false,
  description text,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),

  CONSTRAINT exp_company_len CHECK (char_length(trim(company_name)) BETWEEN 1 AND 120),
  CONSTRAINT exp_title_len CHECK (char_length(trim(title)) BETWEEN 1 AND 120),
  CONSTRAINT exp_description_len CHECK (description IS NULL OR char_length(description) <= 2000),
  CONSTRAINT exp_date_order CHECK (end_date IS NULL OR end_date >= start_date),
  CONSTRAINT exp_current_end_date CHECK (NOT is_current OR end_date IS NULL)
);

CREATE INDEX IF NOT EXISTS idx_profile_experiences_user_date
  ON public.profile_experiences (user_id, is_current DESC, start_date DESC);

DROP TRIGGER IF EXISTS trg_profile_experiences_updated_at ON public.profile_experiences;
CREATE TRIGGER trg_profile_experiences_updated_at
  BEFORE UPDATE ON public.profile_experiences
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 3. Education
CREATE TABLE IF NOT EXISTS public.profile_education (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  institution text NOT NULL,
  degree text,
  field_of_study text,
  start_year smallint,
  end_year smallint,
  description text,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),

  CONSTRAINT edu_institution_len CHECK (char_length(trim(institution)) BETWEEN 1 AND 140),
  CONSTRAINT edu_years_valid CHECK (
    (start_year IS NULL OR start_year BETWEEN 1950 AND 2100)
    AND (end_year IS NULL OR end_year BETWEEN 1950 AND 2110)
    AND (start_year IS NULL OR end_year IS NULL OR end_year >= start_year)
  )
);

CREATE INDEX IF NOT EXISTS idx_profile_education_user
  ON public.profile_education (user_id, end_year DESC NULLS FIRST);

DROP TRIGGER IF EXISTS trg_profile_education_updated_at ON public.profile_education;
CREATE TRIGGER trg_profile_education_updated_at
  BEFORE UPDATE ON public.profile_education
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 4. Skills & Endorsements
CREATE TABLE IF NOT EXISTS public.skills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug citext NOT NULL UNIQUE,
  name text NOT NULL,
  category text,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT skills_slug_format CHECK (slug::text ~ '^[a-z0-9-]{2,60}$'),
  CONSTRAINT skills_name_len CHECK (char_length(trim(name)) BETWEEN 2 AND 60),
  CONSTRAINT skills_category_len CHECK (category IS NULL OR char_length(category) <= 60)
);

CREATE TABLE IF NOT EXISTS public.profile_skills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  skill_id uuid NOT NULL REFERENCES public.skills(id) ON DELETE CASCADE,
  endorsements_count integer NOT NULL DEFAULT 0 CHECK (endorsements_count >= 0),
  created_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_profile_skills_pair UNIQUE (user_id, skill_id)
);

CREATE INDEX IF NOT EXISTS idx_profile_skills_user
  ON public.profile_skills (user_id, endorsements_count DESC);

CREATE TABLE IF NOT EXISTS public.skill_endorsements (
  profile_skill_id uuid NOT NULL REFERENCES public.profile_skills(id) ON DELETE CASCADE,
  endorser_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY (profile_skill_id, endorser_id)
);

-- Maintain endorsements_count & block self-endorsement
CREATE OR REPLACE FUNCTION public.handle_skill_endorsement_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  skill_owner uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT user_id INTO skill_owner
    FROM public.profile_skills
    WHERE id = NEW.profile_skill_id;

    IF skill_owner = NEW.endorser_id THEN
      RAISE EXCEPTION 'Users cannot endorse their own skills';
    END IF;

    UPDATE public.profile_skills
    SET endorsements_count = endorsements_count + 1
    WHERE id = NEW.profile_skill_id;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.profile_skills
    SET endorsements_count = GREATEST(0, endorsements_count - 1)
    WHERE id = OLD.profile_skill_id;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_skill_endorsements_counter ON public.skill_endorsements;
CREATE TRIGGER trg_skill_endorsements_counter
  AFTER INSERT OR DELETE ON public.skill_endorsements
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_skill_endorsement_change();

-- Defense-in-depth: clients add/remove profile skills & endorsements, never mutate rows directly
REVOKE UPDATE ON public.profile_skills, public.skill_endorsements FROM anon, authenticated;

-- 5. User Blocks (foundation for bidirectional RLS safety across all phases)
CREATE TABLE IF NOT EXISTS public.user_blocks (
  blocker_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reason text,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY (blocker_id, blocked_id),
  CONSTRAINT user_blocks_no_self CHECK (blocker_id <> blocked_id)
);

CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked
  ON public.user_blocks (blocked_id, blocker_id);

REVOKE UPDATE ON public.user_blocks FROM anon, authenticated;

-- 6. Immutable Audit Logs
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id text,
  ip_hash text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created
  ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor
  ON public.audit_logs (actor_id, created_at DESC);

-- Prevent client inserts, mutations, or deletions on audit logs (service_role / triggers only)
REVOKE INSERT, UPDATE, DELETE ON public.audit_logs FROM anon, authenticated;

-- 7. Auto-create Profile on auth.users signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  raw_name text;
  base_handle text;
  candidate_handle text;
  suffix text;
BEGIN
  raw_name := coalesce(
    NEW.raw_user_meta_data ->> 'full_name',
    NEW.raw_user_meta_data ->> 'name',
    split_part(coalesce(NEW.email, ''), '@', 1),
    'Founder'
  );

  base_handle := lower(
    regexp_replace(
      coalesce(
        NEW.raw_user_meta_data ->> 'username',
        NEW.raw_user_meta_data ->> 'preferred_username',
        split_part(coalesce(NEW.email, ''), '@', 1),
        'founder'
      ),
      '[^a-z0-9_]',
      '',
      'g'
    )
  );

  IF char_length(base_handle) < 3 THEN
    base_handle := 'founder';
  END IF;
  base_handle := left(base_handle, 20);
  suffix := substr(replace(NEW.id::text, '-', ''), 1, 8);
  candidate_handle := base_handle || '_' || suffix;

  INSERT INTO public.profiles (id, username, full_name, onboarding_completed)
  VALUES (
    NEW.id,
    candidate_handle,
    left(trim(raw_name), 100),
    false
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- 8. Privilege-Escalation Guard on profiles
CREATE OR REPLACE FUNCTION public.guard_profile_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  jwt_role text;
  caller_role text;
BEGIN
  caller_role := current_setting('role', true);
  jwt_role := coalesce(
    (auth.jwt() -> 'app_metadata' ->> 'system_role'),
    'user'
  );

  -- Allow service_role, postgres migrations, or verified platform admins
  IF caller_role IN ('service_role', 'postgres', 'supabase_admin') OR jwt_role = 'admin' THEN
    RETURN NEW;
  END IF;

  IF NEW.system_role IS DISTINCT FROM OLD.system_role
    OR NEW.is_verified IS DISTINCT FROM OLD.is_verified
    OR NEW.verification_tier IS DISTINCT FROM OLD.verification_tier
    OR NEW.followers_count IS DISTINCT FROM OLD.followers_count
    OR NEW.following_count IS DISTINCT FROM OLD.following_count
    OR NEW.connections_count IS DISTINCT FROM OLD.connections_count
    OR NEW.suspended_until IS DISTINCT FROM OLD.suspended_until
  THEN
    RAISE EXCEPTION 'Modification of protected profile fields is not permitted'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_privileged_columns ON public.profiles;
CREATE TRIGGER trg_guard_profile_privileged_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profile_privileged_columns();

-- Defense-in-depth column-level privilege restriction:
-- Revoke table-level UPDATE and grant UPDATE only on user-editable columns.
REVOKE UPDATE ON public.profiles FROM authenticated, anon;
GRANT UPDATE (
  username,
  full_name,
  headline,
  bio,
  avatar_path,
  cover_path,
  location,
  website_url,
  linkedin_url,
  github_url,
  x_url,
  primary_role,
  open_to,
  industries,
  account_visibility,
  dm_policy,
  search_indexable,
  onboarding_completed,
  updated_at
) ON public.profiles TO authenticated;

-- 9. Safe Username Availability Check RPC
CREATE OR REPLACE FUNCTION public.is_username_available(candidate text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  cleaned text;
BEGIN
  cleaned := lower(trim(coalesce(candidate, '')));
  IF cleaned !~ '^[a-z0-9_]{3,30}$' THEN
    RETURN false;
  END IF;

  RETURN NOT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE lower(p.username::text) = cleaned
      AND p.id IS DISTINCT FROM (SELECT auth.uid())
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.is_username_available(text) TO authenticated, anon;
