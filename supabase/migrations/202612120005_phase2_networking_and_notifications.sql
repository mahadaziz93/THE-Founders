-- ============================================================================
-- Phase 2 Migration 0005: Networking Graph (Follows, Connections) & Notifications
-- Prepared for review — DO NOT apply without explicit approval.
-- ============================================================================

-- 1. Phase 2 Domain Enums
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'connection_status_enum') THEN
    CREATE TYPE public.connection_status_enum AS ENUM (
      'pending',
      'accepted',
      'declined',
      'withdrawn'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'notification_type_enum') THEN
    CREATE TYPE public.notification_type_enum AS ENUM (
      'follow',
      'connection_request',
      'connection_accepted',
      'skill_endorsement',
      'system'
    );
  END IF;
END
$$;

-- 2. Upgrade profile privilege guard so trusted SECURITY DEFINER counter triggers
--    (running with effective current_user = postgres/supabase_admin) can atomically
--    update followers_count / following_count / connections_count while direct
--    authenticated client updates remain strictly forbidden.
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

  IF current_user IN ('service_role', 'postgres', 'supabase_admin')
    OR caller_role IN ('service_role', 'postgres', 'supabase_admin')
    OR jwt_role = 'admin'
  THEN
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

-- 3. Asymmetric Follows Table
CREATE TABLE IF NOT EXISTS public.follows (
  follower_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  following_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY (follower_id, following_id),
  CONSTRAINT follows_no_self CHECK (follower_id <> following_id)
);

CREATE INDEX IF NOT EXISTS idx_follows_following_created
  ON public.follows (following_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_follows_follower_created
  ON public.follows (follower_id, created_at DESC);

-- Follows are immutable edges (insert or delete only)
REVOKE UPDATE ON public.follows FROM anon, authenticated;

-- 4. Mutual Connections Table
CREATE TABLE IF NOT EXISTS public.connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  addressee_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status public.connection_status_enum NOT NULL DEFAULT 'pending',
  intro_note text,
  responded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),

  CONSTRAINT connections_no_self CHECK (requester_id <> addressee_id),
  CONSTRAINT connections_intro_note_len CHECK (
    intro_note IS NULL OR char_length(intro_note) <= 300
  )
);

-- Canonical pair uniqueness prevents duplicate A->B and B->A pending/accepted rows
CREATE UNIQUE INDEX IF NOT EXISTS uq_connections_active_pair
  ON public.connections (
    LEAST(requester_id, addressee_id),
    GREATEST(requester_id, addressee_id)
  )
  WHERE status IN ('pending', 'accepted');

CREATE INDEX IF NOT EXISTS idx_connections_requester_status
  ON public.connections (requester_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_connections_addressee_status
  ON public.connections (addressee_id, status, created_at DESC);

DROP TRIGGER IF EXISTS trg_connections_updated_at ON public.connections;
CREATE TRIGGER trg_connections_updated_at
  BEFORE UPDATE ON public.connections
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Defense-in-depth: authenticated clients may only UPDATE connection status
REVOKE UPDATE ON public.connections FROM authenticated, anon;
GRANT UPDATE (status) ON public.connections TO authenticated;

-- 5. Notifications Table (server/trigger-inserted only; users may mark read or delete)
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  type public.notification_type_enum NOT NULL,
  entity_type text,
  entity_id uuid,
  title text NOT NULL,
  body text,
  action_url text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT NOW(),

  CONSTRAINT notifications_title_len CHECK (char_length(trim(title)) BETWEEN 1 AND 180),
  CONSTRAINT notifications_body_len CHECK (body IS NULL OR char_length(body) <= 400)
);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient_created
  ON public.notifications (recipient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_recipient_unread
  ON public.notifications (recipient_id, created_at DESC)
  WHERE read_at IS NULL;

-- Prevent client inserts and restrict client updates strictly to read_at
REVOKE INSERT, UPDATE ON public.notifications FROM authenticated, anon;
GRANT UPDATE (read_at) ON public.notifications TO authenticated;

-- 6. Follows Lifecycle Triggers (block guard, deadlock-free counters, notification)
CREATE OR REPLACE FUNCTION public.handle_follow_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.follower_id = NEW.following_id THEN
    RAISE EXCEPTION 'Users cannot follow themselves' USING ERRCODE = '23514';
  END IF;

  IF private.is_blocked(NEW.follower_id, NEW.following_id) THEN
    RAISE EXCEPTION 'Cannot follow a blocked user' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_follows_before_insert ON public.follows;
CREATE TRIGGER trg_follows_before_insert
  BEFORE INSERT ON public.follows
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_follow_before_insert();

CREATE OR REPLACE FUNCTION public.handle_follow_after_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor_name text;
  actor_username text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Deterministic UUID lock ordering prevents deadlocks on simultaneous mutual follows
    IF NEW.follower_id < NEW.following_id THEN
      UPDATE public.profiles
      SET following_count = following_count + 1
      WHERE id = NEW.follower_id;

      UPDATE public.profiles
      SET followers_count = followers_count + 1
      WHERE id = NEW.following_id;
    ELSE
      UPDATE public.profiles
      SET followers_count = followers_count + 1
      WHERE id = NEW.following_id;

      UPDATE public.profiles
      SET following_count = following_count + 1
      WHERE id = NEW.follower_id;
    END IF;

    SELECT coalesce(nullif(trim(full_name), ''), username::text), username::text
    INTO actor_name, actor_username
    FROM public.profiles
    WHERE id = NEW.follower_id;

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
      NEW.following_id,
      NEW.follower_id,
      'follow',
      'profile',
      NEW.follower_id,
      left(coalesce(actor_name, 'A founder') || ' started following you', 180),
      'View their founder profile and recent credentials.',
      '/u/' || coalesce(actor_username, '')
    );

    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.follower_id < OLD.following_id THEN
      UPDATE public.profiles
      SET following_count = GREATEST(0, following_count - 1)
      WHERE id = OLD.follower_id;

      UPDATE public.profiles
      SET followers_count = GREATEST(0, followers_count - 1)
      WHERE id = OLD.following_id;
    ELSE
      UPDATE public.profiles
      SET followers_count = GREATEST(0, followers_count - 1)
      WHERE id = OLD.following_id;

      UPDATE public.profiles
      SET following_count = GREATEST(0, following_count - 1)
      WHERE id = OLD.follower_id;
    END IF;

    RETURN OLD;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_follows_after_change ON public.follows;
CREATE TRIGGER trg_follows_after_change
  AFTER INSERT OR DELETE ON public.follows
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_follow_after_change();

-- 7. Connections Lifecycle Triggers (state machine, immutable fields, counters, notifications)
CREATE OR REPLACE FUNCTION public.handle_connection_before_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  caller_uid uuid;
  caller_role text;
  is_privileged boolean;
BEGIN
  caller_uid := (SELECT auth.uid());
  -- Evaluate caller role (NOT current_user, which is always the definer owner here)
  caller_role := coalesce(nullif(current_setting('role', true), 'none'), session_user);
  is_privileged := caller_role IN ('service_role', 'postgres', 'supabase_admin');

  IF TG_OP = 'INSERT' THEN
    IF NEW.requester_id = NEW.addressee_id THEN
      RAISE EXCEPTION 'Users cannot connect with themselves' USING ERRCODE = '23514';
    END IF;

    IF NOT is_privileged AND NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'New connection requests must start in pending status'
        USING ERRCODE = '42501';
    END IF;

    IF private.is_blocked(NEW.requester_id, NEW.addressee_id) THEN
      RAISE EXCEPTION 'Cannot send a connection request to a blocked user'
        USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.requester_id IS DISTINCT FROM OLD.requester_id
      OR NEW.addressee_id IS DISTINCT FROM OLD.addressee_id
    THEN
      RAISE EXCEPTION 'Connection participants are immutable' USING ERRCODE = '42501';
    END IF;

    IF NOT is_privileged THEN
      IF NEW.intro_note IS DISTINCT FROM OLD.intro_note
        OR NEW.responded_at IS DISTINCT FROM OLD.responded_at
        OR NEW.created_at IS DISTINCT FROM OLD.created_at
      THEN
        RAISE EXCEPTION 'Only connection status may be modified' USING ERRCODE = '42501';
      END IF;

      IF OLD.status <> 'pending' AND NEW.status IS DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'Only pending connection requests can transition status'
          USING ERRCODE = '42501';
      END IF;

      IF OLD.status = 'pending' AND NEW.status IN ('accepted', 'declined') THEN
        IF caller_uid IS DISTINCT FROM OLD.addressee_id THEN
          RAISE EXCEPTION 'Only the recipient can accept or decline a connection request'
            USING ERRCODE = '42501';
        END IF;
        NEW.responded_at := NOW();
      ELSIF OLD.status = 'pending' AND NEW.status = 'withdrawn' THEN
        IF caller_uid IS DISTINCT FROM OLD.requester_id THEN
          RAISE EXCEPTION 'Only the sender can withdraw a pending request'
            USING ERRCODE = '42501';
        END IF;
        NEW.responded_at := NOW();
      ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'Invalid connection status transition' USING ERRCODE = '42501';
      END IF;
    ELSIF OLD.status = 'pending'
      AND NEW.status IN ('accepted', 'declined', 'withdrawn')
      AND NEW.responded_at IS NULL
    THEN
      NEW.responded_at := NOW();
    END IF;

    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_connections_before_write ON public.connections;
CREATE TRIGGER trg_connections_before_write
  BEFORE INSERT OR UPDATE ON public.connections
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_connection_before_write();

CREATE OR REPLACE FUNCTION public.handle_connection_after_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor_name text;
  actor_username text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT coalesce(nullif(trim(full_name), ''), username::text), username::text
    INTO actor_name, actor_username
    FROM public.profiles
    WHERE id = NEW.requester_id;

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
      NEW.addressee_id,
      NEW.requester_id,
      'connection_request',
      'connection',
      NEW.id,
      left(coalesce(actor_name, 'A founder') || ' sent you a connection request', 180),
      left(
        coalesce(nullif(trim(NEW.intro_note), ''), 'Review and respond from your Network hub.'),
        400
      ),
      '/network'
    );

    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'pending' AND NEW.status = 'accepted' THEN
      -- Deterministic UUID lock ordering prevents deadlocks across concurrent updates
      UPDATE public.profiles
      SET connections_count = connections_count + 1
      WHERE id = LEAST(NEW.requester_id, NEW.addressee_id);

      UPDATE public.profiles
      SET connections_count = connections_count + 1
      WHERE id = GREATEST(NEW.requester_id, NEW.addressee_id);

      SELECT coalesce(nullif(trim(full_name), ''), username::text), username::text
      INTO actor_name, actor_username
      FROM public.profiles
      WHERE id = NEW.addressee_id;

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
        NEW.requester_id,
        NEW.addressee_id,
        'connection_accepted',
        'profile',
        NEW.addressee_id,
        left(coalesce(actor_name, 'A founder') || ' accepted your connection request', 180),
        'You are now connected on The Founders.',
        '/u/' || coalesce(actor_username, '')
      );
    END IF;

    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.status = 'accepted' THEN
      UPDATE public.profiles
      SET connections_count = GREATEST(0, connections_count - 1)
      WHERE id = LEAST(OLD.requester_id, OLD.addressee_id);

      UPDATE public.profiles
      SET connections_count = GREATEST(0, connections_count - 1)
      WHERE id = GREATEST(OLD.requester_id, OLD.addressee_id);
    END IF;

    RETURN OLD;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_connections_after_change ON public.connections;
CREATE TRIGGER trg_connections_after_change
  AFTER INSERT OR UPDATE OR DELETE ON public.connections
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_connection_after_change();

-- 8. Block Cleanup Trigger: sever follows, connections & notifications when blocking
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

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_user_blocks_cleanup ON public.user_blocks;
CREATE TRIGGER trg_user_blocks_cleanup
  AFTER INSERT ON public.user_blocks
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_user_block_cleanup();

-- 9. Skill Endorsement Notification Trigger
CREATE OR REPLACE FUNCTION public.handle_skill_endorsement_notify()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  target_owner uuid;
  recipient_username text;
  skill_label text;
  endorser_name text;
BEGIN
  SELECT ps.user_id, p_owner.username::text, s.name
  INTO target_owner, recipient_username, skill_label
  FROM public.profile_skills ps
  JOIN public.profiles p_owner ON p_owner.id = ps.user_id
  JOIN public.skills s ON s.id = ps.skill_id
  WHERE ps.id = NEW.profile_skill_id;

  IF target_owner IS NULL OR target_owner = NEW.endorser_id THEN
    RETURN NEW;
  END IF;

  SELECT coalesce(nullif(trim(full_name), ''), username::text)
  INTO endorser_name
  FROM public.profiles
  WHERE id = NEW.endorser_id;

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
    target_owner,
    NEW.endorser_id,
    'skill_endorsement',
    'skill',
    NEW.profile_skill_id,
    left(
      coalesce(endorser_name, 'A founder') || ' endorsed you for ' || coalesce(skill_label, 'a skill'),
      180
    ),
    'View endorsements on your founder profile.',
    '/u/' || coalesce(recipient_username, '')
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_skill_endorsement_notify ON public.skill_endorsements;
CREATE TRIGGER trg_skill_endorsement_notify
  AFTER INSERT ON public.skill_endorsements
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_skill_endorsement_notify();
