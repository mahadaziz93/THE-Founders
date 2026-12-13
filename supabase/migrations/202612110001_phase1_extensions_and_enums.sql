-- ============================================================================
-- Phase 1 Migration 0001: Extensions, Private Schema, Enums & Core Triggers
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Dedicated schema for SECURITY DEFINER RLS helper functions (never exposed via PostgREST)
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
REVOKE ALL ON SCHEMA private FROM anon, authenticated;
GRANT USAGE ON SCHEMA private TO authenticated, anon, service_role;

-- Domain Enums
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'user_role_enum') THEN
    CREATE TYPE public.user_role_enum AS ENUM (
      'founder',
      'co_founder',
      'investor',
      'operator',
      'advisor',
      'builder'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'visibility_enum') THEN
    CREATE TYPE public.visibility_enum AS ENUM (
      'public',
      'connections_only',
      'private'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'dm_policy_enum') THEN
    CREATE TYPE public.dm_policy_enum AS ENUM (
      'everyone',
      'connections_only',
      'no_one'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'system_role_enum') THEN
    CREATE TYPE public.system_role_enum AS ENUM (
      'user',
      'moderator',
      'admin'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'employment_type_enum') THEN
    CREATE TYPE public.employment_type_enum AS ENUM (
      'founder',
      'full_time',
      'part_time',
      'contract',
      'advisor',
      'investor',
      'internship'
    );
  END IF;
END
$$;

-- Shared timestamp trigger
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;
