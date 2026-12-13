-- ============================================================================
-- Phase 4 Migration 0012: Pitch Vault Schema, Access Grants, Interests & Cleanup
-- Prepared locally for review — DO NOT apply without explicit approval.
-- ============================================================================

-- 1. Pitch Vault Domain Enums (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'startup_stage_enum') THEN
    CREATE TYPE public.startup_stage_enum AS ENUM (
      'idea',
      'mvp',
      'pre_seed',
      'seed',
      'series_a',
      'series_b_plus',
      'bootstrapped',
      'profitable'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'pitch_visibility_enum') THEN
    CREATE TYPE public.pitch_visibility_enum AS ENUM (
      'public',
      'private'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'pitch_deck_access_enum') THEN
    CREATE TYPE public.pitch_deck_access_enum AS ENUM (
      'open',
      'request_only'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'pitch_status_enum') THEN
    CREATE TYPE public.pitch_status_enum AS ENUM (
      'draft',
      'active',
      'paused',
      'funded',
      'archived'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'pitch_access_status_enum') THEN
    CREATE TYPE public.pitch_access_status_enum AS ENUM (
      'pending',
      'approved',
      'declined',
      'revoked'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'pitch_interest_type_enum') THEN
    CREATE TYPE public.pitch_interest_type_enum AS ENUM (
      'investor',
      'co_founder',
      'advisor',
      'partner',
      'customer',
      'general'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'pitch_interest_status_enum') THEN
    CREATE TYPE public.pitch_interest_status_enum AS ENUM (
      'new',
      'reviewed',
      'replied',
      'archived'
    );
  END IF;
END
$$;

-- Extend notification_type_enum safely for Pitch Vault lifecycle events
ALTER TYPE public.notification_type_enum ADD VALUE IF NOT EXISTS 'pitch_interest';
ALTER TYPE public.notification_type_enum ADD VALUE IF NOT EXISTS 'pitch_access_request';
ALTER TYPE public.notification_type_enum ADD VALUE IF NOT EXISTS 'pitch_access_granted';

-- 2. Pitches Table (authenticated-only Pitch Vault; soft-delete only)
CREATE TABLE IF NOT EXISTS public.pitches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  founder_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  startup_name text NOT NULL,
  tagline text NOT NULL,
  description text NOT NULL,
  industry text NOT NULL,
  stage public.startup_stage_enum NOT NULL DEFAULT 'mvp',
  location text,
  website_url text,
  funding_seeking boolean NOT NULL DEFAULT true,
  funding_amount_min_usd bigint,
  funding_amount_max_usd bigint,
  funding_currency text NOT NULL DEFAULT 'USD',
  funding_round_label text,
  use_of_funds text,
  traction_summary text,
  visibility public.pitch_visibility_enum NOT NULL DEFAULT 'public',
  deck_access_mode public.pitch_deck_access_enum NOT NULL DEFAULT 'open',
  status public.pitch_status_enum NOT NULL DEFAULT 'active',
  interests_count integer NOT NULL DEFAULT 0 CHECK (interests_count >= 0),
  documents_count integer NOT NULL DEFAULT 0 CHECK (documents_count >= 0),
  search_vector tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(startup_name, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(tagline, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(industry, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(description, '')), 'C')
  ) STORED,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),

  CONSTRAINT pitches_startup_name_len CHECK (char_length(trim(startup_name)) BETWEEN 2 AND 120),
  CONSTRAINT pitches_tagline_len CHECK (char_length(trim(tagline)) BETWEEN 5 AND 180),
  CONSTRAINT pitches_description_len CHECK (char_length(trim(description)) BETWEEN 20 AND 5000),
  CONSTRAINT pitches_industry_len CHECK (char_length(trim(industry)) BETWEEN 2 AND 80),
  CONSTRAINT pitches_location_len CHECK (location IS NULL OR char_length(location) <= 100),
  CONSTRAINT pitches_website_valid CHECK (
    website_url IS NULL
    OR (char_length(website_url) <= 250 AND website_url ~* '^https?://')
  ),
  CONSTRAINT pitches_funding_min_valid CHECK (
    funding_amount_min_usd IS NULL
    OR (funding_amount_min_usd >= 0 AND funding_amount_min_usd <= 10000000000)
  ),
  CONSTRAINT pitches_funding_max_valid CHECK (
    funding_amount_max_usd IS NULL
    OR (funding_amount_max_usd >= 0 AND funding_amount_max_usd <= 10000000000)
  ),
  CONSTRAINT pitches_funding_range_order CHECK (
    funding_amount_min_usd IS NULL
    OR funding_amount_max_usd IS NULL
    OR funding_amount_max_usd >= funding_amount_min_usd
  ),
  CONSTRAINT pitches_currency_format CHECK (funding_currency ~ '^[A-Z]{3}$'),
  CONSTRAINT pitches_round_label_len CHECK (
    funding_round_label IS NULL OR char_length(funding_round_label) <= 60
  ),
  CONSTRAINT pitches_use_of_funds_len CHECK (
    use_of_funds IS NULL OR char_length(use_of_funds) <= 1500
  ),
  CONSTRAINT pitches_traction_len CHECK (
    traction_summary IS NULL OR char_length(traction_summary) <= 1500
  ),
  CONSTRAINT pitches_private_deck_must_be_gated CHECK (
    visibility = 'public' OR deck_access_mode = 'request_only'
  )
);

ALTER TABLE public.pitches ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_pitches_search_vector
  ON public.pitches USING GIN (search_vector);

CREATE INDEX IF NOT EXISTS idx_pitches_public_active_created
  ON public.pitches (created_at DESC, id DESC)
  WHERE deleted_at IS NULL AND visibility = 'public' AND status = 'active';

CREATE INDEX IF NOT EXISTS idx_pitches_founder_created
  ON public.pitches (founder_id, created_at DESC, id DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_pitches_stage_industry_created
  ON public.pitches (stage, industry, created_at DESC, id DESC)
  WHERE deleted_at IS NULL AND visibility = 'public' AND status = 'active';

-- Link messages.pitch_id now that public.pitches exists (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'messages_pitch_id_fkey'
      AND conrelid = 'public.messages'::regclass
  ) THEN
    ALTER TABLE public.messages
      ADD CONSTRAINT messages_pitch_id_fkey
      FOREIGN KEY (pitch_id) REFERENCES public.pitches(id) ON DELETE SET NULL;
  END IF;
END
$$;

-- Least privilege: zero anon access; no client counter/timestamp forgery or hard DELETE
REVOKE ALL ON public.pitches FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.pitches FROM authenticated;
GRANT SELECT ON public.pitches TO authenticated;
GRANT INSERT (
  founder_id,
  startup_name,
  tagline,
  description,
  industry,
  stage,
  location,
  website_url,
  funding_seeking,
  funding_amount_min_usd,
  funding_amount_max_usd,
  funding_currency,
  funding_round_label,
  use_of_funds,
  traction_summary,
  visibility,
  deck_access_mode,
  status
) ON public.pitches TO authenticated;
GRANT UPDATE (
  startup_name,
  tagline,
  description,
  industry,
  stage,
  location,
  website_url,
  funding_seeking,
  funding_amount_min_usd,
  funding_amount_max_usd,
  funding_currency,
  funding_round_label,
  use_of_funds,
  traction_summary,
  visibility,
  deck_access_mode,
  status,
  deleted_at
) ON public.pitches TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_pitch_immutable_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_caller_active boolean;
BEGIN
  IF current_user IN ('service_role', 'postgres', 'supabase_admin') THEN
    IF NEW.visibility = 'private' THEN
      NEW.deck_access_mode := 'request_only';
    END IF;
    RETURN NEW;
  END IF;

  v_uid := (SELECT auth.uid());

  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = v_uid
      AND (p.suspended_until IS NULL OR p.suspended_until <= NOW())
  )
  INTO v_caller_active;

  IF NOT v_caller_active THEN
    RAISE EXCEPTION 'Account is currently suspended' USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF v_uid IS NULL OR NEW.founder_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Unauthorized pitch creation' USING ERRCODE = '42501';
    END IF;

    IF NEW.visibility = 'private' THEN
      NEW.deck_access_mode := 'request_only';
    END IF;

    NEW.interests_count := 0;
    NEW.documents_count := 0;
    NEW.deleted_at := NULL;
    NEW.created_at := NOW();
    NEW.updated_at := NOW();
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF v_uid IS NULL OR OLD.founder_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Unauthorized pitch update' USING ERRCODE = '42501';
    END IF;

    IF OLD.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Deleted pitches cannot be modified' USING ERRCODE = '42501';
    END IF;

    IF NEW.founder_id IS DISTINCT FROM OLD.founder_id
      OR NEW.interests_count IS DISTINCT FROM OLD.interests_count
      OR NEW.documents_count IS DISTINCT FROM OLD.documents_count
      OR NEW.created_at IS DISTINCT FROM OLD.created_at
      OR NEW.updated_at IS DISTINCT FROM OLD.updated_at
    THEN
      RAISE EXCEPTION 'Modification of protected pitch fields is not permitted'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.visibility = 'private' THEN
      NEW.deck_access_mode := 'request_only';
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

DROP TRIGGER IF EXISTS trg_guard_pitch_immutable_columns ON public.pitches;
CREATE TRIGGER trg_guard_pitch_immutable_columns
  BEFORE INSERT OR UPDATE ON public.pitches
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_pitch_immutable_columns();

-- 3. Pitch Access Grants Table (private pitch invites & gated deck access requests)
CREATE TABLE IF NOT EXISTS public.pitch_access_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pitch_id uuid NOT NULL REFERENCES public.pitches(id) ON DELETE CASCADE,
  grantee_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status public.pitch_access_status_enum NOT NULL DEFAULT 'pending',
  request_note text,
  granted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  responded_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),

  CONSTRAINT pitch_access_note_len CHECK (
    request_note IS NULL OR char_length(request_note) <= 500
  ),
  CONSTRAINT uq_pitch_access_pitch_grantee UNIQUE (pitch_id, grantee_id)
);

ALTER TABLE public.pitch_access_grants ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_pitch_access_pitch_status
  ON public.pitch_access_grants (pitch_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pitch_access_grantee_status
  ON public.pitch_access_grants (grantee_id, status, created_at DESC);

REVOKE ALL ON public.pitch_access_grants FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.pitch_access_grants FROM authenticated;
GRANT SELECT, DELETE ON public.pitch_access_grants TO authenticated;
GRANT INSERT (
  pitch_id,
  grantee_id,
  status,
  request_note,
  expires_at
) ON public.pitch_access_grants TO authenticated;
GRANT UPDATE (status, expires_at) ON public.pitch_access_grants TO authenticated;

-- 4. Private Pitch Visibility, Participant & Document Download Helpers (authenticated-only)
--    Uses private.can_socially_view_profile() (NO moderator/admin bypass) and
--    strictly enforces founder ownership, bidirectional blocks, non-suspension,
--    active public visibility, and non-revoked / non-expired access grants.
CREATE OR REPLACE FUNCTION private.is_pitch_founder(
  uid uuid,
  p_pitch_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN uid IS NULL OR p_pitch_id IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.pitches p
      WHERE p.id = p_pitch_id
        AND p.founder_id = uid
        AND p.deleted_at IS NULL
    )
  END;
$$;

-- Allows a grantee or interested user to view/withdraw their own pending grant
-- or submitted pitch interest record without re-entering pitches_select_visible
-- (so pausing or privatizing a pitch never locks users out of withdrawing their
-- own records, while pitches & pitch_documents remain strictly fail-closed).
CREATE OR REPLACE FUNCTION private.is_pitch_accessible_for_participant_record(
  uid uuid,
  p_pitch_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN uid IS NULL OR p_pitch_id IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.pitches p
      WHERE p.id = p_pitch_id
        AND p.deleted_at IS NULL
        AND NOT private.is_blocked(uid, p.founder_id)
    )
  END;
$$;

CREATE OR REPLACE FUNCTION private.can_view_pitch(
  viewer_id uuid,
  p_pitch_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN viewer_id IS NULL OR p_pitch_id IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.pitches p
      INNER JOIN public.profiles founder ON founder.id = p.founder_id
      INNER JOIN public.profiles viewer ON viewer.id = viewer_id
      WHERE p.id = p_pitch_id
        AND p.deleted_at IS NULL
        AND (viewer.suspended_until IS NULL OR viewer.suspended_until <= NOW())
        AND (
          p.founder_id = viewer_id
          OR (
            (founder.suspended_until IS NULL OR founder.suspended_until <= NOW())
            AND NOT private.is_blocked(viewer_id, p.founder_id)
            AND (
              (
                p.visibility = 'public'
                AND p.status = 'active'
                AND private.can_socially_view_profile(viewer_id, p.founder_id)
              )
              OR (
                p.status IN ('active', 'paused', 'funded')
                AND EXISTS (
                  SELECT 1
                  FROM public.pitch_access_grants g
                  WHERE g.pitch_id = p.id
                    AND g.grantee_id = viewer_id
                    AND g.status = 'approved'
                    AND (g.expires_at IS NULL OR g.expires_at > NOW())
                )
              )
            )
          )
        )
    )
  END;
$$;

-- Governs signed URL minting & pitch-decks Storage SELECT RLS:
-- Revoked, declined, pending, expired grants, and suspended viewers immediately deny downloads.
CREATE OR REPLACE FUNCTION private.can_download_pitch_document(
  viewer_id uuid,
  p_pitch_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN viewer_id IS NULL OR p_pitch_id IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.pitches p
      INNER JOIN public.profiles founder ON founder.id = p.founder_id
      INNER JOIN public.profiles viewer ON viewer.id = viewer_id
      WHERE p.id = p_pitch_id
        AND p.deleted_at IS NULL
        AND (viewer.suspended_until IS NULL OR viewer.suspended_until <= NOW())
        AND (
          p.founder_id = viewer_id
          OR (
            (founder.suspended_until IS NULL OR founder.suspended_until <= NOW())
            AND NOT private.is_blocked(viewer_id, p.founder_id)
            AND (
              (
                p.visibility = 'public'
                AND p.status = 'active'
                AND p.deck_access_mode = 'open'
                AND private.can_socially_view_profile(viewer_id, p.founder_id)
              )
              OR (
                p.status IN ('active', 'paused', 'funded')
                AND EXISTS (
                  SELECT 1
                  FROM public.pitch_access_grants g
                  WHERE g.pitch_id = p.id
                    AND g.grantee_id = viewer_id
                    AND g.status = 'approved'
                    AND (g.expires_at IS NULL OR g.expires_at > NOW())
                )
              )
            )
          )
        )
    )
  END;
$$;

REVOKE ALL ON FUNCTION private.is_pitch_founder(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.is_pitch_accessible_for_participant_record(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.can_view_pitch(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.can_download_pitch_document(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_pitch_founder(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_pitch_accessible_for_participant_record(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.can_view_pitch(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.can_download_pitch_document(uuid, uuid) TO authenticated;

-- Access Grant State-Machine Trigger (anti-oracle; founder invites vs requester pending)
CREATE OR REPLACE FUNCTION public.handle_pitch_access_before_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_role text;
  v_is_privileged boolean;
  v_uid uuid;
  v_founder_id uuid;
  v_visibility public.pitch_visibility_enum;
  v_deck_mode public.pitch_deck_access_enum;
  v_pitch_status public.pitch_status_enum;
  v_caller_active boolean;
  v_grantee_active boolean;
BEGIN
  v_caller_role := coalesce(nullif(current_setting('role', true), 'none'), session_user);
  v_is_privileged := v_caller_role IN ('service_role', 'postgres', 'supabase_admin');

  IF v_is_privileged THEN
    RETURN NEW;
  END IF;

  v_uid := (SELECT auth.uid());
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized pitch access operation' USING ERRCODE = '42501';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.profiles cp
    WHERE cp.id = v_uid
      AND (cp.suspended_until IS NULL OR cp.suspended_until <= NOW())
  )
  INTO v_caller_active;

  IF NOT v_caller_active THEN
    RAISE EXCEPTION 'Unauthorized pitch access operation' USING ERRCODE = '42501';
  END IF;

  SELECT p.founder_id, p.visibility, p.deck_access_mode, p.status
  INTO v_founder_id, v_visibility, v_deck_mode, v_pitch_status
  FROM public.pitches p
  WHERE p.id = NEW.pitch_id
    AND p.deleted_at IS NULL;

  IF v_founder_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized pitch access operation' USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.grantee_id = v_founder_id THEN
      RAISE EXCEPTION 'Unauthorized pitch access operation' USING ERRCODE = '42501';
    END IF;

    IF v_uid = v_founder_id THEN
      -- Founder directly inviting/granting access to a socially viewable,
      -- non-blocked active account on a live (non-draft, non-archived) pitch
      IF v_pitch_status NOT IN ('active', 'paused', 'funded')
        OR private.is_blocked(v_founder_id, NEW.grantee_id)
        OR NOT private.can_socially_view_profile(v_founder_id, NEW.grantee_id)
        OR NOT private.can_socially_view_profile(NEW.grantee_id, v_founder_id)
      THEN
        RAISE EXCEPTION 'Unauthorized pitch access operation' USING ERRCODE = '42501';
      END IF;

      SELECT EXISTS (
        SELECT 1
        FROM public.profiles gp
        WHERE gp.id = NEW.grantee_id
          AND (gp.suspended_until IS NULL OR gp.suspended_until <= NOW())
      )
      INTO v_grantee_active;

      IF NOT v_grantee_active THEN
        RAISE EXCEPTION 'Unauthorized pitch access operation' USING ERRCODE = '42501';
      END IF;

      IF NEW.expires_at IS NOT NULL AND NEW.expires_at <= NOW() THEN
        RAISE EXCEPTION 'Access expiration must be in the future' USING ERRCODE = '23514';
      END IF;

      NEW.status := 'approved';
      NEW.granted_by := v_uid;
      NEW.responded_at := NOW();
      NEW.created_at := NOW();
      NEW.updated_at := NOW();
      RETURN NEW;
    ELSIF v_uid = NEW.grantee_id THEN
      -- Requester requesting deck access on an active public gated pitch only
      IF v_visibility <> 'public'
        OR v_pitch_status <> 'active'
        OR v_deck_mode <> 'request_only'
        OR private.is_blocked(v_uid, v_founder_id)
        OR NOT private.can_socially_view_profile(v_uid, v_founder_id)
      THEN
        RAISE EXCEPTION 'Unauthorized pitch access operation' USING ERRCODE = '42501';
      END IF;

      NEW.status := 'pending';
      NEW.granted_by := NULL;
      NEW.responded_at := NULL;
      NEW.expires_at := NULL;
      NEW.created_at := NOW();
      NEW.updated_at := NOW();
      RETURN NEW;
    ELSE
      RAISE EXCEPTION 'Unauthorized pitch access operation' USING ERRCODE = '42501';
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.pitch_id IS DISTINCT FROM OLD.pitch_id
      OR NEW.grantee_id IS DISTINCT FROM OLD.grantee_id
      OR NEW.request_note IS DISTINCT FROM OLD.request_note
      OR NEW.created_at IS DISTINCT FROM OLD.created_at
    THEN
      RAISE EXCEPTION 'Modification of immutable access grant fields is not permitted'
        USING ERRCODE = '42501';
    END IF;

    IF v_uid IS DISTINCT FROM v_founder_id THEN
      RAISE EXCEPTION 'Only the pitch founder can manage access grants'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.status NOT IN ('approved', 'declined', 'revoked') THEN
      RAISE EXCEPTION 'Invalid pitch access status transition' USING ERRCODE = '42501';
    END IF;

    -- M-2: Enforce explicit grant state transitions so approved -> declined
    -- cannot bypass pitch_access_granted revocation notification cleanup.
    IF (NEW.status = 'declined' AND OLD.status <> 'pending')
      OR (NEW.status = 'revoked' AND OLD.status <> 'approved')
    THEN
      RAISE EXCEPTION 'Invalid pitch access status transition' USING ERRCODE = '42501';
    END IF;

    IF NEW.status = 'approved' THEN
      IF v_pitch_status IS NULL OR v_pitch_status NOT IN ('active', 'paused', 'funded') THEN
        RAISE EXCEPTION 'Cannot grant pitch access on a draft or archived pitch'
          USING ERRCODE = '42501';
      END IF;
      IF private.is_blocked(v_founder_id, OLD.grantee_id)
        OR NOT private.can_socially_view_profile(v_founder_id, OLD.grantee_id)
        OR NOT private.can_socially_view_profile(OLD.grantee_id, v_founder_id)
      THEN
        RAISE EXCEPTION 'Cannot grant pitch access to this account'
          USING ERRCODE = '42501';
      END IF;
      SELECT EXISTS (
        SELECT 1
        FROM public.profiles gp
        WHERE gp.id = OLD.grantee_id
          AND (gp.suspended_until IS NULL OR gp.suspended_until <= NOW())
      )
      INTO v_grantee_active;
      IF NOT v_grantee_active THEN
        RAISE EXCEPTION 'Cannot grant pitch access to a suspended account'
          USING ERRCODE = '42501';
      END IF;
      IF NEW.expires_at IS NOT NULL AND NEW.expires_at <= NOW() THEN
        RAISE EXCEPTION 'Access expiration must be in the future' USING ERRCODE = '23514';
      END IF;
      NEW.granted_by := v_uid;
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status THEN
      NEW.responded_at := NOW();
    END IF;

    NEW.updated_at := NOW();
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pitch_access_before_write ON public.pitch_access_grants;
CREATE TRIGGER trg_pitch_access_before_write
  BEFORE INSERT OR UPDATE ON public.pitch_access_grants
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_pitch_access_before_write();

CREATE OR REPLACE FUNCTION public.handle_pitch_access_after_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_founder_id uuid;
  v_startup_name text;
  v_actor_name text;
BEGIN
  SELECT p.founder_id, p.startup_name
  INTO v_founder_id, v_startup_name
  FROM public.pitches p
  WHERE p.id = NEW.pitch_id
    AND p.deleted_at IS NULL;

  IF v_founder_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' AND NEW.status = 'pending' THEN
    IF NOT private.is_blocked(v_founder_id, NEW.grantee_id) THEN
      SELECT coalesce(nullif(trim(full_name), ''), username::text)
      INTO v_actor_name
      FROM public.profiles
      WHERE id = NEW.grantee_id;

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
        v_founder_id,
        NEW.grantee_id,
        'pitch_access_request',
        'pitch',
        NEW.pitch_id,
        left(
          coalesce(v_actor_name, 'A founder') || ' requested deck access for ' ||
          coalesce(v_startup_name, 'your pitch'),
          180
        ),
        left(
          coalesce(nullif(trim(NEW.request_note), ''), 'Review access requests in your Pitch Vault.'),
          400
        ),
        '/pitches/' || NEW.pitch_id::text
      );
    END IF;
  ELSIF (TG_OP = 'INSERT' AND NEW.status = 'approved')
    OR (TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM 'approved' AND NEW.status = 'approved')
  THEN
    IF NOT private.is_blocked(v_founder_id, NEW.grantee_id) THEN
      SELECT coalesce(nullif(trim(full_name), ''), username::text)
      INTO v_actor_name
      FROM public.profiles
      WHERE id = v_founder_id;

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
        NEW.grantee_id,
        v_founder_id,
        'pitch_access_granted',
        'pitch',
        NEW.pitch_id,
        left(
          coalesce(v_actor_name, 'A founder') || ' granted you access to ' ||
          coalesce(v_startup_name, 'a pitch'),
          180
        ),
        'Open the Pitch Vault to review the startup overview and deck documents.',
        '/pitches/' || NEW.pitch_id::text
      );
    END IF;
  ELSIF TG_OP = 'UPDATE' AND NEW.status = 'revoked' THEN
    DELETE FROM public.notifications
    WHERE recipient_id = NEW.grantee_id
      AND type = 'pitch_access_granted'
      AND entity_type = 'pitch'
      AND entity_id = NEW.pitch_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pitch_access_after_change ON public.pitch_access_grants;
CREATE TRIGGER trg_pitch_access_after_change
  AFTER INSERT OR UPDATE ON public.pitch_access_grants
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_pitch_access_after_change();

-- 5. Pitch Documents Table (up to 5 immutable files per pitch; PDF 15 MB max)
CREATE TABLE IF NOT EXISTS public.pitch_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pitch_id uuid NOT NULL REFERENCES public.pitches(id) ON DELETE CASCADE,
  uploader_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title text NOT NULL,
  file_name text NOT NULL,
  storage_bucket text NOT NULL DEFAULT 'pitch-decks',
  storage_path text NOT NULL UNIQUE,
  mime_type text NOT NULL,
  byte_size integer NOT NULL,
  sort_order smallint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT NOW(),

  CONSTRAINT pitch_docs_title_len CHECK (char_length(trim(title)) BETWEEN 1 AND 120),
  CONSTRAINT pitch_docs_filename_len CHECK (char_length(trim(file_name)) BETWEEN 1 AND 160),
  CONSTRAINT pitch_docs_bucket_valid CHECK (storage_bucket = 'pitch-decks'),
  CONSTRAINT pitch_docs_mime_valid CHECK (
    mime_type IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
  ),
  CONSTRAINT pitch_docs_size_valid CHECK (byte_size > 0 AND byte_size <= 15728640),
  CONSTRAINT pitch_docs_order_valid CHECK (sort_order BETWEEN 0 AND 4),
  CONSTRAINT pitch_docs_path_owner_format CHECK (
    storage_path ~ (
      '^' || uploader_id::text || '/' || pitch_id::text ||
      '/deck-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|png|webp)$'
    )
  ),
  CONSTRAINT uq_pitch_docs_pitch_order UNIQUE (pitch_id, sort_order)
);

ALTER TABLE public.pitch_documents ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_pitch_documents_pitch_order
  ON public.pitch_documents (pitch_id, sort_order ASC);

CREATE INDEX IF NOT EXISTS idx_pitch_documents_uploader
  ON public.pitch_documents (uploader_id, created_at DESC);

REVOKE ALL ON public.pitch_documents FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.pitch_documents FROM authenticated;
GRANT SELECT, DELETE ON public.pitch_documents TO authenticated;
GRANT INSERT (
  pitch_id,
  uploader_id,
  title,
  file_name,
  storage_bucket,
  storage_path,
  mime_type,
  byte_size,
  sort_order
) ON public.pitch_documents TO authenticated;
GRANT UPDATE (title, sort_order) ON public.pitch_documents TO authenticated;

CREATE OR REPLACE FUNCTION public.handle_pitch_document_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_role text;
  v_is_privileged boolean;
  v_uid uuid;
  v_caller_active boolean;
  v_owned_pitch_id uuid;
  v_existing_count integer;
BEGIN
  v_caller_role := coalesce(nullif(current_setting('role', true), 'none'), session_user);
  v_is_privileged := v_caller_role IN ('service_role', 'postgres', 'supabase_admin');

  IF NOT v_is_privileged THEN
    v_uid := (SELECT auth.uid());
    IF v_uid IS NULL OR NEW.uploader_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Unauthorized pitch document attachment' USING ERRCODE = '42501';
    END IF;
    SELECT EXISTS (
      SELECT 1
      FROM public.profiles cp
      WHERE cp.id = v_uid
        AND (cp.suspended_until IS NULL OR cp.suspended_until <= NOW())
    )
    INTO v_caller_active;
    IF NOT v_caller_active THEN
      RAISE EXCEPTION 'Unauthorized pitch document attachment' USING ERRCODE = '42501';
    END IF;
    NEW.created_at := NOW();
  END IF;

  SELECT p.id
  INTO v_owned_pitch_id
  FROM public.pitches p
  WHERE p.id = NEW.pitch_id
    AND p.founder_id = NEW.uploader_id
    AND p.deleted_at IS NULL;

  IF v_owned_pitch_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized pitch document attachment' USING ERRCODE = '42501';
  END IF;

  SELECT COUNT(*)
  INTO v_existing_count
  FROM public.pitch_documents pd
  WHERE pd.pitch_id = NEW.pitch_id;

  IF v_existing_count >= 5 THEN
    RAISE EXCEPTION 'A pitch can include at most 5 documents' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pitch_documents_before_insert ON public.pitch_documents;
CREATE TRIGGER trg_pitch_documents_before_insert
  BEFORE INSERT ON public.pitch_documents
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_pitch_document_before_insert();

CREATE OR REPLACE FUNCTION public.handle_pitch_document_after_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_pitch_id uuid;
  v_count integer;
BEGIN
  v_pitch_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.pitch_id ELSE NEW.pitch_id END;

  SELECT COUNT(*)::integer
  INTO v_count
  FROM public.pitch_documents pd
  WHERE pd.pitch_id = v_pitch_id;

  UPDATE public.pitches
  SET documents_count = v_count
  WHERE id = v_pitch_id;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_pitch_documents_after_change ON public.pitch_documents;
CREATE TRIGGER trg_pitch_documents_after_change
  AFTER INSERT OR DELETE ON public.pitch_documents
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_pitch_document_after_change();

-- 6. Pitch Interests Table (strictly private to interested user & pitch founder)
CREATE TABLE IF NOT EXISTS public.pitch_interests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pitch_id uuid NOT NULL REFERENCES public.pitches(id) ON DELETE CASCADE,
  interested_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  interest_type public.pitch_interest_type_enum NOT NULL DEFAULT 'investor',
  message text NOT NULL,
  status public.pitch_interest_status_enum NOT NULL DEFAULT 'new',
  conversation_id uuid REFERENCES public.conversations(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),

  CONSTRAINT pitch_interests_message_len CHECK (
    char_length(trim(message)) BETWEEN 10 AND 1500
  ),
  CONSTRAINT uq_pitch_interests_pair UNIQUE (pitch_id, interested_user_id)
);

ALTER TABLE public.pitch_interests ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_pitch_interests_pitch_status
  ON public.pitch_interests (pitch_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pitch_interests_user_created
  ON public.pitch_interests (interested_user_id, created_at DESC);

REVOKE ALL ON public.pitch_interests FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.pitch_interests FROM authenticated;
GRANT SELECT, DELETE ON public.pitch_interests TO authenticated;
GRANT INSERT (
  pitch_id,
  interested_user_id,
  interest_type,
  message,
  conversation_id
) ON public.pitch_interests TO authenticated;
GRANT UPDATE (
  interest_type,
  message,
  status,
  conversation_id
) ON public.pitch_interests TO authenticated;

CREATE OR REPLACE FUNCTION public.handle_pitch_interest_before_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_role text;
  v_is_privileged boolean;
  v_uid uuid;
  v_caller_active boolean;
  v_founder_id uuid;
BEGIN
  v_caller_role := coalesce(nullif(current_setting('role', true), 'none'), session_user);
  v_is_privileged := v_caller_role IN ('service_role', 'postgres', 'supabase_admin');

  IF v_is_privileged THEN
    RETURN NEW;
  END IF;

  v_uid := (SELECT auth.uid());
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized pitch interest action' USING ERRCODE = '42501';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.profiles cp
    WHERE cp.id = v_uid
      AND (cp.suspended_until IS NULL OR cp.suspended_until <= NOW())
  )
  INTO v_caller_active;

  IF NOT v_caller_active THEN
    RAISE EXCEPTION 'Unauthorized pitch interest action' USING ERRCODE = '42501';
  END IF;

  SELECT p.founder_id
  INTO v_founder_id
  FROM public.pitches p
  WHERE p.id = NEW.pitch_id
    AND p.deleted_at IS NULL;

  IF TG_OP = 'INSERT' THEN
    IF v_founder_id IS NULL
      OR NEW.interested_user_id IS DISTINCT FROM v_uid
      OR v_founder_id = v_uid
      OR NOT private.can_view_pitch(v_uid, NEW.pitch_id)
    THEN
      RAISE EXCEPTION 'Unauthorized pitch interest action' USING ERRCODE = '42501';
    END IF;

    IF NEW.conversation_id IS NOT NULL THEN
      IF NOT (
        private.is_conversation_member(v_uid, NEW.conversation_id)
        AND private.is_conversation_member(v_founder_id, NEW.conversation_id)
        AND NOT private.is_conversation_blocked(NEW.conversation_id)
      ) THEN
        RAISE EXCEPTION 'Invalid conversation reference' USING ERRCODE = '42501';
      END IF;
    END IF;

    NEW.status := 'new';
    NEW.created_at := NOW();
    NEW.updated_at := NOW();
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.pitch_id IS DISTINCT FROM OLD.pitch_id
      OR NEW.interested_user_id IS DISTINCT FROM OLD.interested_user_id
      OR NEW.created_at IS DISTINCT FROM OLD.created_at
    THEN
      RAISE EXCEPTION 'Immutable pitch interest fields cannot be modified'
        USING ERRCODE = '42501';
    END IF;

    IF v_uid = OLD.interested_user_id THEN
      IF NEW.status IS DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'Only the pitch founder can change inquiry status'
          USING ERRCODE = '42501';
      END IF;
      IF NOT private.can_view_pitch(v_uid, OLD.pitch_id) THEN
        RAISE EXCEPTION 'Unauthorized pitch interest action' USING ERRCODE = '42501';
      END IF;
      IF NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
        AND NEW.conversation_id IS NOT NULL
        AND NOT (
          private.is_conversation_member(v_uid, NEW.conversation_id)
          AND private.is_conversation_member(v_founder_id, NEW.conversation_id)
          AND NOT private.is_conversation_blocked(NEW.conversation_id)
        )
      THEN
        RAISE EXCEPTION 'Invalid conversation reference' USING ERRCODE = '42501';
      END IF;
    ELSIF v_uid = v_founder_id THEN
      IF NEW.interest_type IS DISTINCT FROM OLD.interest_type
        OR NEW.message IS DISTINCT FROM OLD.message
        OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
      THEN
        RAISE EXCEPTION 'Pitch founder can only update inquiry status'
          USING ERRCODE = '42501';
      END IF;
    ELSE
      RAISE EXCEPTION 'Unauthorized pitch interest action' USING ERRCODE = '42501';
    END IF;

    NEW.updated_at := NOW();
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pitch_interests_before_write ON public.pitch_interests;
CREATE TRIGGER trg_pitch_interests_before_write
  BEFORE INSERT OR UPDATE ON public.pitch_interests
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_pitch_interest_before_write();

CREATE OR REPLACE FUNCTION public.handle_pitch_interest_after_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_founder_id uuid;
  v_startup_name text;
  v_actor_name text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.pitches
    SET interests_count = interests_count + 1
    WHERE id = NEW.pitch_id
    RETURNING founder_id, startup_name
    INTO v_founder_id, v_startup_name;

    IF v_founder_id IS NOT NULL
      AND v_founder_id <> NEW.interested_user_id
      AND NOT private.is_blocked(v_founder_id, NEW.interested_user_id)
    THEN
      SELECT coalesce(nullif(trim(full_name), ''), username::text)
      INTO v_actor_name
      FROM public.profiles
      WHERE id = NEW.interested_user_id;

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
        v_founder_id,
        NEW.interested_user_id,
        'pitch_interest',
        'pitch',
        NEW.pitch_id,
        left(
          coalesce(v_actor_name, 'A founder') || ' expressed interest in ' ||
          coalesce(v_startup_name, 'your pitch'),
          180
        ),
        left(trim(NEW.message), 400),
        '/pitches/' || NEW.pitch_id::text
      );
    END IF;

    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.pitches
    SET interests_count = GREATEST(0, interests_count - 1)
    WHERE id = OLD.pitch_id;

    RETURN OLD;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_pitch_interests_after_change ON public.pitch_interests;
CREATE TRIGGER trg_pitch_interests_after_change
  AFTER INSERT OR DELETE ON public.pitch_interests
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_pitch_interest_after_change();

-- 7. Extend Block Cleanup Trigger (preserves 100% of Phase 2 & 3 cleanup + Phase 4)
CREATE OR REPLACE FUNCTION public.handle_user_block_cleanup()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_low uuid := LEAST(NEW.blocker_id, NEW.blocked_id);
  v_high uuid := GREATEST(NEW.blocker_id, NEW.blocked_id);
  v_direct_conv_id uuid;
BEGIN
  -- Lock-order alignment (L-1 & L-1R): lock/update conversation_participants
  -- in deterministic ascending user_id order (v_low -> v_high) and BEFORE
  -- deleting notifications so lock order matches handle_message_after_change().
  SELECT c.id
  INTO v_direct_conv_id
  FROM public.conversations c
  WHERE c.type = 'direct'
    AND c.direct_user_low = v_low
    AND c.direct_user_high = v_high;

  IF v_direct_conv_id IS NOT NULL THEN
    UPDATE public.conversation_participants
    SET unread_count = 0
    WHERE conversation_id = v_direct_conv_id
      AND user_id = v_low;

    UPDATE public.conversation_participants
    SET unread_count = 0
    WHERE conversation_id = v_direct_conv_id
      AND user_id = v_high;
  END IF;

  -- Phase 2 cleanup: follows, connections, notifications
  DELETE FROM public.follows
  WHERE (follower_id = NEW.blocker_id AND following_id = NEW.blocked_id)
     OR (follower_id = NEW.blocked_id AND following_id = NEW.blocker_id);

  DELETE FROM public.connections
  WHERE (requester_id = NEW.blocker_id AND addressee_id = NEW.blocked_id)
     OR (requester_id = NEW.blocked_id AND addressee_id = NEW.blocker_id);

  DELETE FROM public.notifications
  WHERE (recipient_id = NEW.blocker_id AND actor_id = NEW.blocked_id)
     OR (recipient_id = NEW.blocked_id AND actor_id = NEW.blocker_id);

  -- Phase 3 cleanup: saved posts, likes, soft-delete mutual comments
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

  UPDATE public.post_comments pc
  SET deleted_at = NOW()
  FROM public.posts p
  WHERE pc.post_id = p.id
    AND pc.deleted_at IS NULL
    AND (
      (pc.author_id = NEW.blocked_id AND p.author_id = NEW.blocker_id)
      OR (pc.author_id = NEW.blocker_id AND p.author_id = NEW.blocked_id)
    );

  -- Phase 4 cleanup: revoke/remove mutual pitch access grants & pitch interests
  DELETE FROM public.pitch_access_grants g
  USING public.pitches p
  WHERE g.pitch_id = p.id
    AND (
      (g.grantee_id = NEW.blocker_id AND p.founder_id = NEW.blocked_id)
      OR (g.grantee_id = NEW.blocked_id AND p.founder_id = NEW.blocker_id)
    );

  DELETE FROM public.pitch_interests pi
  USING public.pitches p
  WHERE pi.pitch_id = p.id
    AND (
      (pi.interested_user_id = NEW.blocker_id AND p.founder_id = NEW.blocked_id)
      OR (pi.interested_user_id = NEW.blocked_id AND p.founder_id = NEW.blocker_id)
    );

  RETURN NEW;
END;
$$;
