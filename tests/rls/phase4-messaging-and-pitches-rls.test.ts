import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const MIGRATIONS_DIR = path.resolve(process.cwd(), "supabase/migrations");
const DB_TYPES_PATH = path.resolve(process.cwd(), "src/types/database.types.ts");

function readMigration(filenamePart: string): string {
  const files = fs.readdirSync(MIGRATIONS_DIR).sort();
  const match = files.find((f) => f.includes(filenamePart));
  if (!match) {
    throw new Error(`Migration matching "${filenamePart}" not found`);
  }
  return fs
    .readFileSync(path.join(MIGRATIONS_DIR, match), "utf8")
    .replace(/--.*$/gm, "");
}

function extractSqlGrantedInsertCols(sql: string, table: string): string[] {
  const match = sql.match(
    new RegExp(
      `GRANT INSERT \\(([^)]+)\\) ON public\\.${table} TO authenticated;`,
      "i"
    )
  );
  if (!match?.[1]) {
    throw new Error(`No GRANT INSERT (...) found for public.${table}`);
  }
  return match[1]
    .split(",")
    .map((col) => col.trim().toLowerCase())
    .filter(Boolean)
    .sort();
}

function extractTsInsertKeys(tsSource: string, table: string): string[] {
  const tableMatch = tsSource.match(
    new RegExp(`${table}: \\{[\\s\\S]*?Insert: \\{([\\s\\S]*?)\\};`, "m")
  );
  if (!tableMatch?.[1]) {
    throw new Error(`No TypeScript Insert block found for ${table}`);
  }
  return [...tableMatch[1].matchAll(/^\s*([a-z0-9_]+)\??:/gm)]
    .map((m) => (m[1] ?? "").trim())
    .filter(Boolean)
    .sort();
}

describe("Phase 4 Realtime Messaging, Pitch Vault & Private Storage Security Audit", () => {
  const mig0011 = readMigration("0011_");
  const mig0012 = readMigration("0012_");
  const mig0013 = readMigration("0013_");
  const mig0014 = readMigration("0014_");
  const dbTypes = fs.readFileSync(DB_TYPES_PATH, "utf8");
  const combinedPhase4 = `${mig0011}\n${mig0012}\n${mig0013}\n${mig0014}`;

  it("enables fail-closed Row Level Security on every Phase 4 table and denies all anon access", () => {
    const messagingTables = [
      "conversations",
      "conversation_participants",
      "conversation_read_receipts",
      "messages",
      "message_attachments",
    ];
    const pitchTables = [
      "pitches",
      "pitch_documents",
      "pitch_access_grants",
      "pitch_interests",
    ];

    for (const table of messagingTables) {
      expect(
        new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table}\\b`, "i").test(
          mig0011
        ),
        `Missing CREATE TABLE public.${table}`
      ).toBe(true);
      expect(
        new RegExp(`REVOKE ALL ON public\\.${table} FROM PUBLIC, anon;`, "i").test(
          mig0011
        ),
        `Missing REVOKE ALL FROM PUBLIC, anon on public.${table}`
      ).toBe(true);
      expect(
        new RegExp(
          `ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY;`,
          "i"
        ).test(mig0013),
        `Missing ENABLE ROW LEVEL SECURITY on public.${table}`
      ).toBe(true);
    }

    for (const table of pitchTables) {
      expect(
        new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table}\\b`, "i").test(
          mig0012
        ),
        `Missing CREATE TABLE public.${table}`
      ).toBe(true);
      expect(
        new RegExp(`REVOKE ALL ON public\\.${table} FROM PUBLIC, anon;`, "i").test(
          mig0012
        ),
        `Missing REVOKE ALL FROM PUBLIC, anon on public.${table}`
      ).toBe(true);
      expect(
        new RegExp(
          `ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY;`,
          "i"
        ).test(mig0013),
        `Missing ENABLE ROW LEVEL SECURITY on public.${table}`
      ).toBe(true);
    }

    // Zero policies or grants targeting anon or public across migrations 0013 and 0014
    expect(mig0013).not.toMatch(/\bTO\s+(authenticated,\s*anon|anon|public)\b/i);
    expect(mig0014).not.toMatch(/\bTO\s+(authenticated,\s*anon|anon|public)\b/i);

    const allPolicies = [
      ...mig0013.matchAll(/CREATE POLICY\s+"([^"]+)"([\s\S]*?);/gi),
      ...mig0014.matchAll(/CREATE POLICY\s+"([^"]+)"([\s\S]*?);/gi),
    ];
    expect(allPolicies.length).toBeGreaterThanOrEqual(26);
    for (const [, policyName, body] of allPolicies) {
      const policyBody = body ?? "";
      expect(
        /\bTO\s+authenticated\b/i.test(policyBody),
        `Policy "${policyName}" must be scoped TO authenticated`
      ).toBe(true);
      expect(
        /\bTO\s+(authenticated,\s*anon|anon|public)\b/i.test(policyBody),
        `Policy "${policyName}" must never grant anon or public access`
      ).toBe(false);
    }
  });

  it("sets explicit empty search_path on every Phase 4 SECURITY DEFINER function", () => {
    const definerBlocks = combinedPhase4.split(/SECURITY DEFINER/gi).slice(1);
    expect(definerBlocks.length).toBeGreaterThanOrEqual(17);

    for (const block of definerBlocks) {
      expect(block.slice(0, 120)).toMatch(/SET search_path = ''/i);
    }
  });

  it("H-1: isolates social profile visibility from moderator/admin audit bypass across all Phase 4 migrations", () => {
    const socialVisFn = mig0011.slice(
      mig0011.indexOf("FUNCTION private.can_socially_view_profile"),
      mig0011.indexOf("CREATE TABLE IF NOT EXISTS public.conversations")
    );
    expect(socialVisFn).toMatch(/SECURITY DEFINER[\s\S]*SET search_path = ''/i);
    // Negative check: must NEVER grant moderator or admin bypass
    expect(socialVisFn).not.toMatch(/is_moderator_or_admin|is_admin|system_role/i);
    expect(socialVisFn).toMatch(/private\.is_blocked\(viewer_id, target_id\) THEN false/i);
    expect(socialVisFn).toMatch(/p\.account_visibility = 'public'/i);
    expect(socialVisFn).toMatch(
      /p\.account_visibility = 'connections_only'[\s\S]*private\.is_connected\(viewer_id, target_id\)/i
    );
    expect(socialVisFn).toMatch(
      /REVOKE ALL ON FUNCTION private\.can_socially_view_profile\(uuid, uuid\) FROM PUBLIC, anon/i
    );

    // Negative check: no Phase 4 migration may invoke moderator-bypassing private.can_view_profile()
    expect(combinedPhase4).not.toMatch(/private\.can_view_profile\s*\(/i);

    // Positive checks: DM initiation, pitch visibility, deck downloads, and access grants use can_socially_view_profile
    expect(mig0012).toMatch(/private\.can_socially_view_profile\(viewer_id, p\.founder_id\)/i);
    expect(mig0012).toMatch(/private\.can_socially_view_profile\(v_founder_id, NEW\.grantee_id\)/i);
    expect(mig0012).toMatch(/private\.can_socially_view_profile\(v_uid, v_founder_id\)/i);
    expect(mig0013).toMatch(/private\.can_socially_view_profile\(sender_id, recipient_id\)/i);
    expect(mig0013).toMatch(/private\.can_socially_view_profile\(\(SELECT auth\.uid\(\)\), p\.founder_id\)/i);
    expect(mig0013).toMatch(/private\.can_socially_view_profile\(\(SELECT auth\.uid\(\)\), grantee_id\)/i);
  });

  it("M-1: separates private participant settings from peer-visible read receipts across RLS, RPCs, and Realtime", () => {
    // conversation_participants contains only private per-user state; SELECT is own-row ONLY
    const participantsTable = mig0011.slice(
      mig0011.indexOf("CREATE TABLE IF NOT EXISTS public.conversation_participants"),
      mig0011.indexOf("CREATE TABLE IF NOT EXISTS public.conversation_read_receipts")
    );
    expect(participantsTable).not.toMatch(/\blast_read_at\b|\blast_read_message_id\b/i);

    expect(mig0013).toMatch(/DROP POLICY IF EXISTS "conv_participants_select_member" ON public\.conversation_participants/i);
    expect(mig0013).not.toMatch(/CREATE POLICY "conv_participants_select_member"/i);
    expect(mig0013).toMatch(
      /CREATE POLICY "conv_participants_select_own"[\s\S]*ON public\.conversation_participants[\s\S]*FOR SELECT[\s\S]*TO authenticated[\s\S]*user_id = \(SELECT auth\.uid\(\)\)[\s\S]*NOT private\.is_conversation_blocked\(conversation_id\)/i
    );

    // conversation_read_receipts exposes ONLY read markers to members and revokes all client writes
    expect(mig0011).toMatch(
      /REVOKE ALL ON public\.conversation_read_receipts FROM PUBLIC, anon;[\s\S]*REVOKE INSERT, UPDATE, DELETE ON public\.conversation_read_receipts FROM authenticated;[\s\S]*GRANT SELECT ON public\.conversation_read_receipts TO authenticated;/i
    );
    expect(mig0011).toMatch(
      /ALTER PUBLICATION supabase_realtime ADD TABLE public\.conversation_read_receipts/i
    );
    expect(mig0013).toMatch(
      /CREATE POLICY "conv_read_receipts_select_member"[\s\S]*ON public\.conversation_read_receipts[\s\S]*FOR SELECT[\s\S]*TO authenticated[\s\S]*private\.is_conversation_member\(\(SELECT auth\.uid\(\)\), conversation_id\)[\s\S]*NOT private\.is_conversation_blocked\(conversation_id\)/i
    );

    // get_my_conversations joins peer read receipts from conversation_read_receipts (never peer's conversation_participants)
    const convRpc = mig0013.slice(
      mig0013.indexOf("FUNCTION public.get_my_conversations"),
      mig0013.indexOf("FUNCTION public.get_discoverable_pitches")
    );
    expect(convRpc).toMatch(/LEFT JOIN public\.conversation_read_receipts peer_rr/i);
    expect(convRpc).not.toMatch(/LEFT JOIN public\.conversation_participants peer/i);
  });

  it("M-2 & L-2: prevents private/deleted/edited DM text from persisting in notifications and clears sender unread notice on reply", () => {
    const msgAfterFn = mig0011.slice(
      mig0011.indexOf("FUNCTION public.handle_message_after_change"),
      mig0011.indexOf("CREATE TABLE IF NOT EXISTS public.message_attachments")
    );
    // Negative check: notifications must NEVER store raw v_preview or NEW.body
    expect(msgAfterFn).not.toMatch(/body\s*=\s*left\(v_preview/i);
    expect(msgAfterFn).not.toMatch(/left\(v_preview,\s*400\)/i);
    expect(msgAfterFn).toMatch(/Open Messages to read the latest message\./i);
    expect(msgAfterFn).toMatch(/A recent message was deleted\./i);

    // L-2: sender reply marks sender's unread new_message notification read
    expect(msgAfterFn).toMatch(
      /UPDATE public\.notifications[\s\S]*SET read_at = NOW\(\)[\s\S]*WHERE recipient_id = NEW\.sender_id[\s\S]*AND type = 'new_message'[\s\S]*AND entity_type = 'conversation'[\s\S]*AND entity_id = NEW\.conversation_id[\s\S]*AND read_at IS NULL/i
    );
  });

  it("M-3 & L-5: allows viewing/withdrawing own pending access requests & inquiries without bypassing pitch privacy, and blocks draft/archived invites", () => {
    // Non-recursive helpers exist and are authenticated-only
    expect(mig0012).toMatch(/CREATE OR REPLACE FUNCTION private\.is_pitch_founder\(/i);
    expect(mig0012).toMatch(
      /CREATE OR REPLACE FUNCTION private\.is_pitch_accessible_for_participant_record\(/i
    );

    // pitch_access_select_participant hides revoked, declined, and expired grants from grantees
    const accessSelectPolicy = mig0013.slice(
      mig0013.indexOf('CREATE POLICY "pitch_access_select_participant"'),
      mig0013.indexOf('DROP POLICY IF EXISTS "pitch_access_insert_authenticated"')
    );
    expect(accessSelectPolicy).toMatch(/status = 'pending'/i);
    expect(accessSelectPolicy).toMatch(
      /status = 'approved'[\s\S]*expires_at IS NULL OR expires_at > NOW\(\)/i
    );
    expect(accessSelectPolicy).toMatch(/private\.is_pitch_accessible_for_participant_record/i);
    expect(accessSelectPolicy).toMatch(/private\.is_pitch_founder/i);
    expect(accessSelectPolicy).not.toMatch(/FROM public\.pitches/i);

    // pitch_interests_select_participant uses non-recursive helpers so withdrawal works even if pitch status changes
    const interestSelectPolicy = mig0013.slice(
      mig0013.indexOf('CREATE POLICY "pitch_interests_select_participant"'),
      mig0013.indexOf('DROP POLICY IF EXISTS "pitch_interests_insert_authenticated"')
    );
    expect(interestSelectPolicy).toMatch(/private\.is_pitch_accessible_for_participant_record/i);
    expect(interestSelectPolicy).toMatch(/private\.is_pitch_founder/i);
    expect(interestSelectPolicy).not.toMatch(/FROM public\.pitches/i);

    // L-5 & L-5R: founder cannot invite or approve grantees onto draft or archived pitches
    const accessTrigger = mig0012.slice(
      mig0012.indexOf("FUNCTION public.handle_pitch_access_before_write"),
      mig0012.indexOf("FUNCTION public.handle_pitch_access_after_change")
    );
    const accessInsertBranch = accessTrigger.slice(
      accessTrigger.indexOf("IF TG_OP = 'INSERT' THEN"),
      accessTrigger.indexOf("ELSIF TG_OP = 'UPDATE' THEN")
    );
    const accessUpdateBranch = accessTrigger.slice(
      accessTrigger.indexOf("ELSIF TG_OP = 'UPDATE' THEN")
    );
    expect(accessInsertBranch).toMatch(
      /v_pitch_status NOT IN \('active', 'paused', 'funded'\)/i
    );

    // L-5R: UPDATE branch rejects transitioning/approving on draft/archived (or NULL) pitch status,
    // while keeping declined/revoked transitions available outside the approved guard
    const approvedGuardIdx = accessUpdateBranch.indexOf("IF NEW.status = 'approved' THEN");
    expect(approvedGuardIdx).toBeGreaterThan(-1);
    const beforeApprovedGuard = accessUpdateBranch.slice(0, approvedGuardIdx);
    const approvedGuardBlock = accessUpdateBranch.slice(
      approvedGuardIdx,
      accessUpdateBranch.indexOf("IF NEW.status IS DISTINCT FROM OLD.status THEN")
    );
    expect(beforeApprovedGuard).toMatch(
      /NEW\.status NOT IN \('approved', 'declined', 'revoked'\)/i
    );
    expect(beforeApprovedGuard).not.toMatch(/v_pitch_status/i);
    expect(approvedGuardBlock).toMatch(
      /IF v_pitch_status IS NULL OR v_pitch_status NOT IN \('active', 'paused', 'funded'\) THEN[\s\S]*RAISE EXCEPTION[\s\S]*USING ERRCODE = '42501'/i
    );
    expect(approvedGuardBlock).toMatch(
      /private\.is_blocked\(v_founder_id, OLD\.grantee_id\)/i
    );
    expect(approvedGuardBlock).toMatch(
      /NEW\.expires_at IS NOT NULL AND NEW\.expires_at <= NOW\(\)/i
    );

    // Grantee pending-request withdrawal remains permitted via DELETE policy
    expect(mig0013).toMatch(
      /CREATE POLICY "pitch_access_delete_grantee_pending"[\s\S]*FOR DELETE[\s\S]*grantee_id = \(SELECT auth\.uid\(\)\)[\s\S]*status = 'pending'/i
    );

    const accessInsertPolicy = mig0013.slice(
      mig0013.indexOf('CREATE POLICY "pitch_access_insert_authenticated"'),
      mig0013.indexOf('DROP POLICY IF EXISTS "pitch_access_update_founder"')
    );
    expect(accessInsertPolicy).toMatch(
      /p\.status IN \('active', 'paused', 'funded'\)/i
    );
  });

  it("M-4: enforces exact parity between SQL GRANT INSERT columns and Phase 4 TypeScript Insert types (no un-granted id)", () => {
    const sqlByTable: Array<{ table: string; sql: string }> = [
      { table: "messages", sql: mig0011 },
      { table: "message_attachments", sql: mig0011 },
      { table: "pitches", sql: mig0012 },
      { table: "pitch_documents", sql: mig0012 },
      { table: "pitch_access_grants", sql: mig0012 },
      { table: "pitch_interests", sql: mig0012 },
    ];

    for (const { table, sql } of sqlByTable) {
      const grantedCols = extractSqlGrantedInsertCols(sql, table);
      const tsKeys = extractTsInsertKeys(dbTypes, table);
      expect(
        grantedCols,
        `SQL GRANT INSERT columns for public.${table} must not include id`
      ).not.toContain("id");
      expect(
        tsKeys,
        `TypeScript Insert keys for ${table} must exactly match SQL GRANT INSERT columns`
      ).toEqual(grantedCols);
    }

    // Server-managed tables must reject all client Insert/Update in TypeScript
    expect(dbTypes).toMatch(
      /conversations:\s*\{[\s\S]*?Insert:\s*Record<string, never>;[\s\S]*?Update:\s*Record<string, never>;/m
    );
    expect(dbTypes).toMatch(
      /conversation_read_receipts:\s*\{[\s\S]*?Insert:\s*Record<string, never>;[\s\S]*?Update:\s*Record<string, never>;/m
    );
  });

  it("enforces private, conversation-scoped Realtime Presence & Broadcast RLS without any global presence channel and blocks suspended users (L-3)", () => {
    // Must NEVER define or allow a global presence channel
    expect(combinedPhase4).not.toMatch(/presence:founders/i);
    expect(combinedPhase4).not.toMatch(/ALTER TABLE realtime\.messages ENABLE ROW LEVEL SECURITY/i);

    // Private topic authorization helper validates exact `conversation:<uuid>` format and
    // delegates to can_send_in_conversation (membership + non-blocked + non-suspended)
    const topicFn = mig0013.slice(
      mig0013.indexOf("FUNCTION private.can_access_conversation_topic"),
      mig0013.indexOf("REVOKE ALL ON FUNCTION private.can_initiate_dm")
    );
    expect(topicFn).toMatch(/SECURITY DEFINER[\s\S]*SET search_path = ''/i);
    expect(topicFn).toMatch(
      /\^conversation:\[0-9a-f\]\{8\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{12\}\$/i
    );
    expect(topicFn).toMatch(/RETURN private\.can_send_in_conversation\(viewer_id, v_conv_id\);/i);

    // realtime.messages RLS policies restrict both SELECT and INSERT strictly to authenticated members
    expect(mig0013).toMatch(/IF to_regclass\('realtime\.messages'\) IS NOT NULL THEN/i);
    expect(mig0013).toMatch(
      /CREATE POLICY "conversation_realtime_select_member"[\s\S]*ON realtime\.messages[\s\S]*FOR SELECT[\s\S]*TO authenticated[\s\S]*realtime\.messages\.extension IN \('presence', 'broadcast'\)[\s\S]*private\.can_access_conversation_topic\(\s*\(SELECT auth\.uid\(\)\),\s*\(SELECT realtime\.topic\(\)\)\s*\)/i
    );
    expect(mig0013).toMatch(
      /CREATE POLICY "conversation_realtime_insert_member"[\s\S]*ON realtime\.messages[\s\S]*FOR INSERT[\s\S]*TO authenticated[\s\S]*realtime\.messages\.extension IN \('presence', 'broadcast'\)[\s\S]*private\.can_access_conversation_topic\(\s*\(SELECT auth\.uid\(\)\),\s*\(SELECT realtime\.topic\(\)\)\s*\)/i
    );
  });

  it("enforces canonical 1:1 conversations, dm_policy, anti-oracle DM creation, and explicit block guard on message updates (I-2)", () => {
    expect(mig0011).toMatch(/CONSTRAINT conversations_direct_pair_order CHECK \(direct_user_low < direct_user_high\)/i);
    expect(mig0011).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS uq_conversations_direct_pair[\s\S]*ON public\.conversations \(direct_user_low, direct_user_high\)[\s\S]*WHERE type = 'direct'/i
    );
    expect(mig0011).toMatch(
      /REVOKE INSERT, UPDATE, DELETE ON public\.conversations FROM authenticated/i
    );

    // Participants cannot forge unread_count directly
    expect(mig0011).toMatch(
      /GRANT UPDATE \(muted_until, archived_at\) ON public\.conversation_participants TO authenticated/i
    );
    expect(mig0011).not.toMatch(
      /GRANT UPDATE \([^)]*(unread_count|joined_at)[^)]*\) ON public\.conversation_participants/i
    );

    // Messages cannot be hard-deleted; soft-delete scrubs body, removes attachment links, and blocks blocked updates
    expect(mig0011).toMatch(/REVOKE INSERT, UPDATE, DELETE ON public\.messages FROM authenticated/i);
    expect(mig0011).toMatch(/GRANT UPDATE \(body, deleted_at\) ON public\.messages TO authenticated/i);
    expect(mig0011).toMatch(/NEW\.deleted_at := NOW\(\);[\s\S]*NEW\.body := '';[\s\S]*NEW\.has_attachment := false;/i);
    expect(mig0011).toMatch(/DELETE FROM public\.message_attachments[\s\S]*WHERE message_id = NEW\.id;/i);
    expect(mig0013).toMatch(
      /CREATE POLICY "messages_update_own"[\s\S]*sender_id = \(SELECT auth\.uid\(\)\)[\s\S]*deleted_at IS NULL[\s\S]*NOT private\.is_conversation_blocked\(conversation_id\)/i
    );
    expect(mig0013).toMatch(/DROP POLICY IF EXISTS "messages_delete_own" ON public\.messages/i);
    expect(mig0013).not.toMatch(/CREATE POLICY "messages_delete_own"/i);

    // dm_policy enforced in can_initiate_dm and unified error in get_or_create_direct_conversation
    const dmHelper = mig0013.slice(
      mig0013.indexOf("FUNCTION private.can_initiate_dm"),
      mig0013.indexOf("FUNCTION private.can_access_conversation_topic")
    );
    expect(dmHelper).toMatch(/private\.is_blocked\(sender_id, recipient_id\) THEN false/i);
    expect(dmHelper).toMatch(/private\.can_socially_view_profile\(sender_id, recipient_id\)/i);
    expect(dmHelper).toMatch(/recipient_p\.dm_policy = 'everyone'/i);
    expect(dmHelper).toMatch(/recipient_p\.dm_policy = 'connections_only'[\s\S]*private\.is_connected\(sender_id, recipient_id\)/i);

    const createConvRpc = mig0013.slice(
      mig0013.indexOf("FUNCTION public.get_or_create_direct_conversation"),
      mig0013.indexOf("FUNCTION public.mark_conversation_read")
    );
    expect(createConvRpc).not.toMatch(/does not accept new direct messages/i);
    expect(createConvRpc).toMatch(/private\.can_initiate_dm\(v_uid, p_target_user_id\)/i);
  });

  it("enforces Pitch Vault access rules, bounded search & audit throttling (L-4), and immediate denial on revoked or expired grants", () => {
    expect(mig0012).toMatch(
      /CONSTRAINT pitches_private_deck_must_be_gated CHECK \(\s*visibility = 'public' OR deck_access_mode = 'request_only'\s*\)/i
    );
    expect(mig0012).toMatch(/IF NEW\.visibility = 'private' THEN[\s\S]*NEW\.deck_access_mode := 'request_only';/i);
    expect(mig0012).toMatch(/REVOKE INSERT, UPDATE, DELETE ON public\.pitches FROM authenticated/i);
    expect(mig0013).toMatch(/DROP POLICY IF EXISTS "pitches_delete_own" ON public\.pitches/i);
    expect(mig0013).not.toMatch(/CREATE POLICY "pitches_delete_own"/i);

    const viewPitchFn = mig0012.slice(
      mig0012.indexOf("FUNCTION private.can_view_pitch"),
      mig0012.indexOf("FUNCTION private.can_download_pitch_document")
    );
    const downloadDocFn = mig0012.slice(
      mig0012.indexOf("FUNCTION private.can_download_pitch_document"),
      mig0012.indexOf("REVOKE ALL ON FUNCTION private.is_pitch_founder")
    );
    for (const fn of [viewPitchFn, downloadDocFn]) {
      expect(fn).toMatch(/p\.deleted_at IS NULL/i);
      expect(fn).toMatch(/NOT private\.is_blocked\(viewer_id, p\.founder_id\)/i);
      expect(fn).toMatch(/g\.status = 'approved'/i);
      expect(fn).toMatch(/g\.expires_at IS NULL OR g\.expires_at > NOW\(\)/i);
    }
    expect(downloadDocFn).toMatch(/p\.deck_access_mode = 'open'/i);

    // Discovery RPC bounds search & industry strings (L-4) and returns ONLY public active pitches
    const discoverFn = mig0013.slice(
      mig0013.indexOf("FUNCTION public.get_discoverable_pitches"),
      mig0013.indexOf("FUNCTION public.log_pitch_document_access")
    );
    expect(discoverFn).toMatch(/SECURITY INVOKER[\s\S]*SET search_path = ''/i);
    expect(discoverFn).toMatch(/left\(trim\(COALESCE\(p_search, ''\)\), 200\)/i);
    expect(discoverFn).toMatch(/left\(trim\(COALESCE\(p_industry, ''\)\), 80\)/i);
    expect(discoverFn).toMatch(/p\.visibility = 'public'/i);
    expect(discoverFn).toMatch(/p\.status = 'active'/i);
    expect(discoverFn).toMatch(/private\.can_view_pitch\(v_uid, p\.id\)/i);

    // Audit logger verifies download permission and coalesces rapid duplicates within 30s (L-4)
    const auditFn = mig0013.slice(
      mig0013.indexOf("FUNCTION public.log_pitch_document_access"),
      mig0013.indexOf("REVOKE ALL ON FUNCTION public.get_or_create_direct_conversation")
    );
    expect(auditFn).toMatch(/NOT private\.can_download_pitch_document\(v_uid, v_pitch_id\)/i);
    expect(auditFn).toMatch(/INTERVAL '30 seconds'/i);
    expect(auditFn).toMatch(/INSERT INTO public\.audit_logs/i);

    // Stage 4 Hardening (M-1 & M-2): suspended callers/viewers/grantees blocked across 0012
    // and explicit grant status transitions prevent approved -> declined cleanup bypass
    expect(viewPitchFn).toMatch(/INNER JOIN public\.profiles viewer ON viewer\.id = viewer_id/i);
    expect(viewPitchFn).toMatch(/viewer\.suspended_until IS NULL OR viewer\.suspended_until <= NOW\(\)/i);
    expect(downloadDocFn).toMatch(/INNER JOIN public\.profiles viewer ON viewer\.id = viewer_id/i);
    expect(downloadDocFn).toMatch(/viewer\.suspended_until IS NULL OR viewer\.suspended_until <= NOW\(\)/i);

    const pitchGuardFn = mig0012.slice(
      mig0012.indexOf("FUNCTION public.guard_pitch_immutable_columns"),
      mig0012.indexOf("CREATE TABLE IF NOT EXISTS public.pitch_access_grants")
    );
    expect(pitchGuardFn).toMatch(/p\.suspended_until IS NULL OR p\.suspended_until <= NOW\(\)/i);

    const accessTrigger = mig0012.slice(
      mig0012.indexOf("FUNCTION public.handle_pitch_access_before_write"),
      mig0012.indexOf("FUNCTION public.handle_pitch_access_after_change")
    );
    expect(accessTrigger).toMatch(/cp\.suspended_until IS NULL OR cp\.suspended_until <= NOW\(\)/i);
    expect(accessTrigger).toMatch(
      /\(NEW\.status = 'declined' AND OLD\.status <> 'pending'\)[\s\S]*\(NEW\.status = 'revoked' AND OLD\.status <> 'approved'\)/i
    );
    expect(accessTrigger).toMatch(/private\.can_socially_view_profile\(OLD\.grantee_id, v_founder_id\)/i);
    expect(accessTrigger).toMatch(/private\.can_socially_view_profile\(v_founder_id, OLD\.grantee_id\)/i);

    const docBeforeInsertFn = mig0012.slice(
      mig0012.indexOf("FUNCTION public.handle_pitch_document_before_insert"),
      mig0012.indexOf("FUNCTION public.handle_pitch_document_after_change")
    );
    expect(docBeforeInsertFn).toMatch(/cp\.suspended_until IS NULL OR cp\.suspended_until <= NOW\(\)/i);

    const interestBeforeWriteFn = mig0012.slice(
      mig0012.indexOf("FUNCTION public.handle_pitch_interest_before_write"),
      mig0012.indexOf("FUNCTION public.handle_pitch_interest_after_change")
    );
    expect(interestBeforeWriteFn).toMatch(/cp\.suspended_until IS NULL OR cp\.suspended_until <= NOW\(\)/i);
  });

  it("configures private immutable Storage buckets with approved 8 MB image / 15 MB PDF limits and safe UUID parsing", () => {
    const strictUuidRegex =
      "\\[0-9a-f\\]\\{8\\}-\\[0-9a-f\\]\\{4\\}-\\[0-9a-f\\]\\{4\\}-\\[0-9a-f\\]\\{4\\}-\\[0-9a-f\\]\\{12\\}";

    expect(mig0014).toMatch(
      /'message-attachments',\s*'message-attachments',\s*false,\s*8388608,\s*ARRAY\['image\/jpeg', 'image\/png', 'image\/webp'\]/i
    );
    expect(mig0014).toMatch(
      /'pitch-decks',\s*'pitch-decks',\s*false,\s*15728640,\s*ARRAY\['application\/pdf', 'image\/jpeg', 'image\/png', 'image\/webp'\]/i
    );

    expect(mig0014).toMatch(/private\.try_parse_uuid\(\(storage\.foldername\(name\)\)\[1\]\)/i);
    expect(mig0014).toMatch(/private\.try_parse_uuid\(\(storage\.foldername\(name\)\)\[2\]\)/i);
    expect(mig0014).toMatch(new RegExp(strictUuidRegex, "i"));

    expect(mig0014).toMatch(/DROP POLICY IF EXISTS "message_attachments_storage_update" ON storage\.objects/i);
    expect(mig0014).toMatch(/DROP POLICY IF EXISTS "pitch_decks_storage_update" ON storage\.objects/i);
    expect(mig0014).not.toMatch(/CREATE POLICY "message_attachments_storage_update"/i);
    expect(mig0014).not.toMatch(/CREATE POLICY "pitch_decks_storage_update"/i);

    expect(mig0014).toMatch(
      /CREATE POLICY "pitch_decks_storage_select"[\s\S]*private\.can_download_pitch_document\(\(SELECT auth\.uid\(\)\), pd\.pitch_id\)/i
    );
  });

  it("defers enum-filtered notification dedup index to 0013, preserves Phase 2-3 block cleanups, and aligns lock order (L-1)", () => {
    expect(mig0011).not.toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_unread_message/i);
    expect(mig0013).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_unread_message[\s\S]*ON public\.notifications \(recipient_id, entity_id\)[\s\S]*WHERE type = 'new_message' AND entity_type = 'conversation' AND read_at IS NULL/i
    );

    // L-1 & L-1R lock order: BOTH handle_message_after_change and handle_user_block_cleanup
    // lock/update conversation_participants in deterministic ascending user_id order
    // (v_low -> v_high) AND strictly BEFORE touching conversation_read_receipts or notifications
    const msgAfterStart = mig0011.indexOf(
      "FUNCTION public.handle_message_after_change"
    );
    const msgAfterInsert = mig0011.slice(
      msgAfterStart,
      mig0011.indexOf("ELSIF TG_OP = 'UPDATE' THEN", msgAfterStart)
    );
    expect(msgAfterInsert).toMatch(
      /RETURNING direct_user_low, direct_user_high[\s\S]*INTO v_low, v_high;/i
    );

    const lowSenderBranchStart = msgAfterInsert.indexOf("IF NEW.sender_id = v_low THEN");
    const highSenderBranchStart = msgAfterInsert.indexOf("ELSE", lowSenderBranchStart);
    const directBranchEnd = msgAfterInsert.indexOf("END IF;", highSenderBranchStart);
    expect(lowSenderBranchStart).toBeGreaterThan(-1);
    expect(highSenderBranchStart).toBeGreaterThan(lowSenderBranchStart);
    expect(directBranchEnd).toBeGreaterThan(highSenderBranchStart);

    const lowSenderBranch = msgAfterInsert.slice(lowSenderBranchStart, highSenderBranchStart);
    const highSenderBranch = msgAfterInsert.slice(highSenderBranchStart, directBranchEnd);

    // When sender is v_low: update v_low (unread=0) before v_high (unread+1)
    const lowBranchLowIdx = lowSenderBranch.indexOf("AND user_id = v_low;");
    const lowBranchHighIdx = lowSenderBranch.indexOf("AND user_id = v_high");
    expect(lowBranchLowIdx).toBeGreaterThan(-1);
    expect(lowBranchHighIdx).toBeGreaterThan(lowBranchLowIdx);
    expect(lowSenderBranch.slice(0, lowBranchLowIdx)).toMatch(/unread_count = 0/i);
    expect(lowSenderBranch.slice(lowBranchLowIdx)).toMatch(
      /unread_count = unread_count \+ 1[\s\S]*AND user_id = v_high[\s\S]*RETURNING user_id, muted_until[\s\S]*INTO v_recipient_id, v_muted_until/i
    );

    // When sender is v_high: update v_low (unread+1) before v_high (unread=0)
    const highBranchLowIdx = highSenderBranch.indexOf("AND user_id = v_low");
    const highBranchHighIdx = highSenderBranch.indexOf("AND user_id = v_high;");
    expect(highBranchLowIdx).toBeGreaterThan(-1);
    expect(highBranchHighIdx).toBeGreaterThan(highBranchLowIdx);
    expect(highSenderBranch.slice(0, highBranchHighIdx)).toMatch(
      /unread_count = unread_count \+ 1[\s\S]*AND user_id = v_low[\s\S]*RETURNING user_id, muted_until[\s\S]*INTO v_recipient_id, v_muted_until/i
    );
    expect(highSenderBranch.slice(highBranchLowIdx)).toMatch(
      /unread_count = 0[\s\S]*AND user_id = v_high;/i
    );

    // Fallback non-direct path also locks rows in deterministic user_id ASC order
    expect(msgAfterInsert).toMatch(/ORDER BY user_id ASC[\s\S]*FOR UPDATE;/i);

    const lastParticipantUpdateIdx = msgAfterInsert.lastIndexOf(
      "UPDATE public.conversation_participants"
    );
    const readReceiptInsertIdx = msgAfterInsert.indexOf(
      "INSERT INTO public.conversation_read_receipts"
    );
    const firstNotificationTouchIdx = msgAfterInsert.indexOf(
      "UPDATE public.notifications"
    );
    expect(lastParticipantUpdateIdx).toBeGreaterThan(-1);
    expect(readReceiptInsertIdx).toBeGreaterThan(lastParticipantUpdateIdx);
    expect(firstNotificationTouchIdx).toBeGreaterThan(readReceiptInsertIdx);

    const blockCleanup = mig0012.slice(
      mig0012.indexOf("FUNCTION public.handle_user_block_cleanup")
    );
    expect(blockCleanup).toMatch(/v_low uuid := LEAST\(NEW\.blocker_id, NEW\.blocked_id\);/i);
    expect(blockCleanup).toMatch(/v_high uuid := GREATEST\(NEW\.blocker_id, NEW\.blocked_id\);/i);

    const blockLowParticipantIdx = blockCleanup.indexOf("AND user_id = v_low;");
    const blockHighParticipantIdx = blockCleanup.indexOf("AND user_id = v_high;");
    const blockNotifDeleteIdx = blockCleanup.indexOf(
      "DELETE FROM public.notifications"
    );
    expect(blockLowParticipantIdx).toBeGreaterThan(-1);
    expect(blockHighParticipantIdx).toBeGreaterThan(blockLowParticipantIdx);
    expect(blockNotifDeleteIdx).toBeGreaterThan(blockHighParticipantIdx);

    // All Phase 2-3 cleanups preserved alongside Phase 4 cleanup
    expect(blockCleanup).toMatch(/DELETE FROM public\.follows/i);
    expect(blockCleanup).toMatch(/DELETE FROM public\.connections/i);
    expect(blockCleanup).toMatch(/DELETE FROM public\.notifications/i);
    expect(blockCleanup).toMatch(/DELETE FROM public\.saved_posts sp/i);
    expect(blockCleanup).toMatch(/DELETE FROM public\.post_likes pl/i);
    expect(blockCleanup).toMatch(/UPDATE public\.post_comments pc[\s\S]*SET deleted_at = NOW\(\)/i);
    expect(blockCleanup).toMatch(/DELETE FROM public\.pitch_access_grants g/i);
    expect(blockCleanup).toMatch(/DELETE FROM public\.pitch_interests pi/i);

    const rpcs = [
      "get_or_create_direct_conversation",
      "mark_conversation_read",
      "get_unread_messages_count",
      "can_send_in_conversation",
      "send_message_with_attachments",
      "get_my_conversations",
      "get_discoverable_pitches",
      "log_pitch_document_access",
    ];
    for (const rpc of rpcs) {
      expect(
        new RegExp(
          `REVOKE ALL ON FUNCTION public\\.${rpc}\\([\\s\\S]*?\\) FROM PUBLIC, anon;`,
          "i"
        ).test(mig0013),
        `Missing REVOKE FROM PUBLIC, anon on public.${rpc}`
      ).toBe(true);
      expect(
        new RegExp(
          `GRANT EXECUTE ON FUNCTION public\\.${rpc}\\([\\s\\S]*?\\) TO authenticated;`,
          "i"
        ).test(mig0013),
        `Missing GRANT TO authenticated on public.${rpc}`
      ).toBe(true);
    }
  });

  it("H-1 (Stage 2): enforces private-only own-user inbox Realtime SELECT policy without cross-user access, suspended access, or INSERT writes", () => {
    const inboxFn = mig0013.slice(
      mig0013.indexOf("FUNCTION private.can_access_inbox_topic"),
      mig0013.indexOf("REVOKE ALL ON FUNCTION private.can_initiate_dm")
    );
    expect(inboxFn).toMatch(/SECURITY DEFINER[\s\S]*SET search_path = ''/i);
    expect(inboxFn).toMatch(
      /\^inbox:\[0-9a-f\]\{8\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{12\}\$/i
    );
    // Exact own-user equality blocks cross-user inbox subscriptions
    expect(inboxFn).toMatch(/p_topic <> \('inbox:' \|\| viewer_id::text\)/i);
    // Suspended users are denied
    expect(inboxFn).toMatch(/p\.suspended_until IS NULL OR p\.suspended_until <= NOW\(\)/i);
    expect(mig0013).toMatch(
      /REVOKE ALL ON FUNCTION private\.can_access_inbox_topic\(uuid, text\) FROM PUBLIC, anon;/i
    );
    expect(mig0013).toMatch(
      /GRANT EXECUTE ON FUNCTION private\.can_access_inbox_topic\(uuid, text\) TO authenticated;/i
    );

    // SELECT-only policy on realtime.messages for inbox:<auth.uid()>; NO INSERT policy
    expect(mig0013).toMatch(
      /CREATE POLICY "inbox_realtime_select_own"[\s\S]*ON realtime\.messages[\s\S]*FOR SELECT[\s\S]*TO authenticated[\s\S]*realtime\.messages\.extension IN \('presence', 'broadcast'\)[\s\S]*private\.can_access_inbox_topic\(\s*\(SELECT auth\.uid\(\)\),\s*\(SELECT realtime\.topic\(\)\)\s*\)/i
    );
    expect(mig0013).toMatch(/DROP POLICY IF EXISTS "inbox_realtime_insert_own" ON realtime\.messages/i);
    expect(mig0013).not.toMatch(/CREATE POLICY "inbox_realtime_insert_own"/i);
  });

  it("M-1 & L-2 (Stage 2): enforces atomic SECURITY INVOKER send_message_with_attachments and can_send_in_conversation RPCs", () => {
    const canSendFn = mig0013.slice(
      mig0013.indexOf("FUNCTION public.can_send_in_conversation"),
      mig0013.indexOf("FUNCTION public.send_message_with_attachments")
    );
    expect(canSendFn).toMatch(/SECURITY INVOKER[\s\S]*SET search_path = ''/i);
    expect(canSendFn).toMatch(
      /SELECT private\.can_send_in_conversation\(\(SELECT auth\.uid\(\)\), p_conversation_id\);/i
    );

    const atomicSendFn = mig0013.slice(
      mig0013.indexOf("FUNCTION public.send_message_with_attachments"),
      mig0013.indexOf("FUNCTION public.get_my_conversations")
    );
    expect(atomicSendFn).toMatch(/SECURITY INVOKER[\s\S]*SET search_path = ''/i);
    // Derives sender strictly from auth.uid(), never caller-supplied sender_id
    expect(atomicSendFn).toMatch(/v_uid uuid := \(SELECT auth\.uid\(\)\);/i);
    expect(atomicSendFn).toMatch(/NOT private\.can_send_in_conversation\(v_uid, p_conversation_id\)/i);
    expect(atomicSendFn).toMatch(/NOT private\.can_view_pitch\(v_uid, p_pitch_id\)/i);
    expect(atomicSendFn).toMatch(/v_attach_count > 4/i);
    expect(atomicSendFn).toMatch(/v_storage_path = ANY\(v_seen_paths\)/i);
    expect(atomicSendFn).toMatch(/v_mime_type NOT IN \('image\/jpeg', 'image\/png', 'image\/webp'\)/i);
    expect(atomicSendFn).toMatch(/v_byte_size <= 0 OR v_byte_size > 8388608/i);
    expect(atomicSendFn).toMatch(/INSERT INTO public\.messages/i);
    expect(atomicSendFn).toMatch(/INSERT INTO public\.message_attachments/i);
  });
});
