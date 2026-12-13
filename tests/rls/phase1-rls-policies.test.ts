import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const MIGRATIONS_DIR = path.resolve(process.cwd(), "supabase/migrations");

function readMigration(filenamePart: string): string {
  const files = fs.readdirSync(MIGRATIONS_DIR).sort();
  const match = files.find((f) => f.includes(filenamePart));
  if (!match) {
    throw new Error(`Migration matching "${filenamePart}" not found`);
  }
  return fs.readFileSync(path.join(MIGRATIONS_DIR, match), "utf8");
}

function readAllMigrations(): string {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  return files
    .map((file) => fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"))
    .join("\n\n");
}

describe("Phase 1 & Phase 2 PostgreSQL RLS & Security Audit", () => {
  const sql = readAllMigrations();
  const sqlNoComments = sql.replace(/--.*$/gm, "");
  const mig0002 = readMigration("0002_").replace(/--.*$/gm, "");
  const mig0003 = readMigration("0003_").replace(/--.*$/gm, "");
  const mig0005 = readMigration("0005_").replace(/--.*$/gm, "");
  const mig0006 = readMigration("0006_").replace(/--.*$/gm, "");
  const mig0007 = readMigration("0007_").replace(/--.*$/gm, "");

  it("enables Row Level Security on every public table created in migrations", () => {
    const createdTables = [
      ...sqlNoComments.matchAll(
        /CREATE TABLE IF NOT EXISTS public\.([a-z0-9_]+)/gi
      ),
    ].map((match) => match[1]?.toLowerCase());

    expect(createdTables.length).toBeGreaterThanOrEqual(10);
    expect(createdTables).toContain("follows");
    expect(createdTables).toContain("connections");
    expect(createdTables).toContain("notifications");

    for (const table of createdTables) {
      const rlsPattern = new RegExp(
        `ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY;`,
        "i"
      );
      expect(
        rlsPattern.test(sqlNoComments),
        `Missing ENABLE ROW LEVEL SECURITY on public.${table}`
      ).toBe(true);
    }
  });

  it("never relies on user-editable user_metadata for role authorization", () => {
    expect(sqlNoComments).not.toMatch(/auth\.jwt\(\)\s*->\s*'user_metadata'/i);
    expect(sqlNoComments).toMatch(/auth\.jwt\(\)\)\s*->\s*'app_metadata'/i);
  });

  it("sets explicit empty search_path on every SECURITY DEFINER function", () => {
    const definerBlocks = sqlNoComments.split(/SECURITY DEFINER/gi).slice(1);
    expect(definerBlocks.length).toBeGreaterThanOrEqual(10);

    for (const block of definerBlocks) {
      const header = block.slice(0, 120);
      expect(header).toMatch(/SET search_path = ''/i);
    }
  });

  it("protects privileged profile columns via both trigger and column-level GRANT/REVOKE", () => {
    expect(mig0002).toMatch(
      /REVOKE UPDATE ON public\.profiles FROM authenticated/i
    );
    expect(mig0002).toMatch(/trg_guard_profile_privileged_columns/i);
    expect(mig0002).not.toMatch(
      /GRANT UPDATE \([\s\S]*system_role[\s\S]*\) ON public\.profiles/i
    );
    expect(mig0002).not.toMatch(
      /GRANT UPDATE \([\s\S]*is_verified[\s\S]*\) ON public\.profiles/i
    );
  });

  it("restricts avatars storage writes strictly to the caller's auth.uid() folder", () => {
    expect(sqlNoComments).toMatch(/CREATE POLICY "avatars_owner_insert"/i);
    expect(sqlNoComments).toMatch(
      /\(storage\.foldername\(name\)\)\[1\] = \(SELECT auth\.uid\(\)\)::text/i
    );
  });

  it("enforces explicit REVOKE hardening on audit_logs, notifications, follows, skills, endorsements, and blocks", () => {
    expect(mig0002).toMatch(
      /REVOKE INSERT, UPDATE, DELETE ON public\.audit_logs FROM anon, authenticated/i
    );
    expect(mig0002).toMatch(
      /REVOKE UPDATE ON public\.profile_skills, public\.skill_endorsements FROM anon, authenticated/i
    );
    expect(mig0002).toMatch(
      /REVOKE UPDATE ON public\.user_blocks FROM anon, authenticated/i
    );
    expect(mig0005).toMatch(
      /REVOKE UPDATE ON public\.follows FROM anon, authenticated/i
    );
    expect(mig0005).toMatch(
      /REVOKE INSERT, UPDATE ON public\.notifications FROM authenticated, anon/i
    );
    expect(mig0005).toMatch(
      /GRANT UPDATE \(read_at\) ON public\.notifications TO authenticated/i
    );
  });

  it("protects connections with column-level status-only UPDATE, canonical uniqueness, and immutable field trigger", () => {
    expect(mig0005).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS uq_connections_active_pair[\s\S]*LEAST\(requester_id, addressee_id\)[\s\S]*GREATEST\(requester_id, addressee_id\)/i
    );
    expect(mig0005).toMatch(
      /REVOKE UPDATE ON public\.connections FROM authenticated, anon/i
    );
    expect(mig0005).toMatch(
      /GRANT UPDATE \(status\) ON public\.connections TO authenticated/i
    );

    const connTriggerBody = mig0005.match(
      /CREATE OR REPLACE FUNCTION public\.handle_connection_before_write[\s\S]*?\$\$;/i
    )?.[0];
    expect(connTriggerBody).toBeTruthy();
    expect(connTriggerBody).toMatch(/NEW\.intro_note IS DISTINCT FROM OLD\.intro_note/i);
    expect(connTriggerBody).toMatch(/NEW\.responded_at IS DISTINCT FROM OLD\.responded_at/i);
    expect(connTriggerBody).toMatch(/NEW\.created_at IS DISTINCT FROM OLD\.created_at/i);
    // Must NEVER check current_user inside a SECURITY DEFINER function for privilege bypass
    expect(connTriggerBody).not.toMatch(/\bcurrent_user\b/i);
    expect(connTriggerBody).toMatch(/current_setting\('role', true\)/i);
  });

  it("validates skills length constraints and safely caps every notification title at 180 chars", () => {
    expect(mig0002).toMatch(
      /CONSTRAINT skills_name_len CHECK \(char_length\(trim\(name\)\) BETWEEN 2 AND 60\)/i
    );
    expect(mig0002).toMatch(
      /CONSTRAINT skills_category_len CHECK \(category IS NULL OR char_length\(category\) <= 60\)/i
    );

    const notifInserts = mig0005.match(
      /INSERT INTO public\.notifications[\s\S]*?VALUES\s*\([\s\S]*?\);/gi
    );
    expect(notifInserts?.length).toBe(4);
    for (const block of notifInserts ?? []) {
      expect(block).toMatch(/left\([\s\S]*?,\s*180\s*\)/i);
    }

    const endorseNotifyBody = mig0005.match(
      /CREATE OR REPLACE FUNCTION public\.handle_skill_endorsement_notify[\s\S]*?\$\$;/i
    )?.[0];
    expect(endorseNotifyBody).toBeTruthy();
    expect(endorseNotifyBody).toMatch(/recipient_username/i);
    expect(endorseNotifyBody).toMatch(/\/u\/' \|\| coalesce\(recipient_username/i);
  });

  it("enforces blocked-user privacy across cleanup triggers, notifications RLS, and endorsements RLS", () => {
    const cleanupBody = mig0005.match(
      /CREATE OR REPLACE FUNCTION public\.handle_user_block_cleanup[\s\S]*?\$\$;/i
    )?.[0];
    expect(cleanupBody).toBeTruthy();
    expect(cleanupBody).toMatch(/DELETE FROM public\.follows/i);
    expect(cleanupBody).toMatch(/DELETE FROM public\.connections/i);
    expect(cleanupBody).toMatch(/DELETE FROM public\.notifications/i);

    const notifPolicy = mig0006.match(
      /CREATE POLICY "notifications_select_recipient"[\s\S]*?;/i
    )?.[0];
    expect(notifPolicy).toBeTruthy();
    expect(notifPolicy).toMatch(
      /NOT private\.is_blocked\(\(SELECT auth\.uid\(\)\), actor_id\)/i
    );

    const endorsePolicy = mig0003.match(
      /CREATE POLICY "endorsements_select_visible"[\s\S]*?;/i
    )?.[0];
    expect(endorsePolicy).toBeTruthy();
    expect(endorsePolicy).toMatch(
      /NOT private\.is_blocked\(\(SELECT auth\.uid\(\)\), endorser_id\)/i
    );
  });

  it("updates profile counters in deterministic UUID order to prevent deadlocks", () => {
    const followAfterBody = mig0005.match(
      /CREATE OR REPLACE FUNCTION public\.handle_follow_after_change[\s\S]*?\$\$;/i
    )?.[0];
    expect(followAfterBody).toBeTruthy();
    expect(followAfterBody).toMatch(/IF NEW\.follower_id < NEW\.following_id THEN/i);
    expect(followAfterBody).toMatch(/IF OLD\.follower_id < OLD\.following_id THEN/i);

    const connAfterBody = mig0005.match(
      /CREATE OR REPLACE FUNCTION public\.handle_connection_after_change[\s\S]*?\$\$;/i
    )?.[0];
    expect(connAfterBody).toBeTruthy();
    expect(connAfterBody).toMatch(/WHERE id = LEAST\(NEW\.requester_id, NEW\.addressee_id\)/i);
    expect(connAfterBody).toMatch(/WHERE id = GREATEST\(NEW\.requester_id, NEW\.addressee_id\)/i);
    expect(connAfterBody).toMatch(/WHERE id = LEAST\(OLD\.requester_id, OLD\.addressee_id\)/i);
    expect(connAfterBody).toMatch(/WHERE id = GREATEST\(OLD\.requester_id, OLD\.addressee_id\)/i);
  });

  it("prevents client notification spoofing and enforces connections_only visibility via private.is_connected", () => {
    expect(mig0006).not.toMatch(
      /CREATE POLICY[\s\S]{0,80}ON public\.notifications[\s\S]{0,40}FOR INSERT/i
    );
    expect(mig0006).toMatch(
      /CREATE OR REPLACE FUNCTION private\.is_connected/i
    );
    expect(mig0006).toMatch(
      /account_visibility = 'connections_only'[\s\S]*private\.is_connected/i
    );
  });

  it("secures get_my_blocked_accounts() as minimal blocker-only SECURITY DEFINER RPC without relaxing profiles RLS", () => {
    const blockedRpc = mig0007.match(
      /CREATE OR REPLACE FUNCTION public\.get_my_blocked_accounts\(\)[\s\S]*?\$\$;/i
    )?.[0];
    expect(blockedRpc).toBeTruthy();
    expect(blockedRpc).toMatch(/SECURITY DEFINER/i);
    expect(blockedRpc).toMatch(/SET search_path = ''/i);
    expect(blockedRpc).toMatch(/WHERE ub\.blocker_id = \(SELECT auth\.uid\(\)\)/i);
    // Must not leak non-identity profile fields
    expect(blockedRpc).not.toMatch(/\bp\.(bio|headline|dm_policy|location)\b/i);
    expect(mig0007).toMatch(
      /REVOKE ALL ON FUNCTION public\.get_my_blocked_accounts\(\) FROM PUBLIC, anon;/i
    );
    expect(mig0007).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.get_my_blocked_accounts\(\) TO authenticated;/i
    );
    // Must not modify or weaken profiles RLS policies
    expect(mig0007).not.toMatch(/POLICY\s+"profiles_select_visible"/i);
  });

  it("keeps get_suggested_founders() RLS-enforced via SECURITY INVOKER and adds pagination indexes", () => {
    const suggestRpc = mig0007.match(
      /CREATE OR REPLACE FUNCTION public\.get_suggested_founders\([\s\S]*?\$\$;/i
    )?.[0];
    expect(suggestRpc).toBeTruthy();
    expect(suggestRpc).toMatch(/SECURITY INVOKER/i);
    expect(suggestRpc).not.toMatch(/SECURITY DEFINER/i);
    expect(suggestRpc).toMatch(/SET search_path = ''/i);
    expect(suggestRpc).toMatch(/AS is_followed_by/i);
    expect(suggestRpc).toMatch(/NOT private\.is_blocked\(v_viewer_id, p\.id\)/i);
    expect(suggestRpc).toMatch(/FROM public\.follows f_out/i);
    expect(suggestRpc).toMatch(/FROM public\.connections c/i);

    expect(mig0007).toMatch(
      /REVOKE ALL ON FUNCTION public\.get_suggested_founders\(integer, integer\) FROM PUBLIC, anon;/i
    );
    expect(mig0007).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.get_suggested_founders\(integer, integer\) TO authenticated;/i
    );
    expect(mig0007).toMatch(/idx_profiles_discover_public/i);
    expect(mig0007).toMatch(/idx_notifications_recipient_created_id/i);
  });
});
