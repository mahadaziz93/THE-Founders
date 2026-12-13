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
  return fs
    .readFileSync(path.join(MIGRATIONS_DIR, match), "utf8")
    .replace(/--.*$/gm, "");
}

describe("Phase 3 Posts, Media, Engagement & Storage Security Audit", () => {
  const mig0008 = readMigration("0008_");
  const mig0009 = readMigration("0009_");
  const mig0010 = readMigration("0010_");
  const combinedPhase3 = `${mig0008}\n${mig0009}\n${mig0010}`;

  it("enables Row Level Security on every Phase 3 table", () => {
    const expectedTables = [
      "posts",
      "post_media",
      "post_likes",
      "post_comments",
      "saved_posts",
      "content_reports",
    ];

    for (const table of expectedTables) {
      expect(
        new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table}\\b`, "i").test(
          mig0008
        ),
        `Missing CREATE TABLE public.${table}`
      ).toBe(true);
      expect(
        new RegExp(
          `ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY;`,
          "i"
        ).test(mig0009),
        `Missing ENABLE ROW LEVEL SECURITY on public.${table}`
      ).toBe(true);
    }
  });

  it("sets explicit empty search_path on every Phase 3 SECURITY DEFINER function", () => {
    const definerBlocks = combinedPhase3.split(/SECURITY DEFINER/gi).slice(1);
    expect(definerBlocks.length).toBeGreaterThanOrEqual(8);

    for (const block of definerBlocks) {
      expect(block.slice(0, 120)).toMatch(/SET search_path = ''/i);
    }
  });

  it("H-1 & L-6: restricts INSERT columns and prevents forged counters and timestamps across all Phase 3 tables", () => {
    // posts: SELECT excludes raw comments_count; INSERT excludes counters/timestamps/edited_at/deleted_at
    expect(mig0008).toMatch(
      /REVOKE SELECT, INSERT, UPDATE, DELETE ON public\.posts FROM authenticated, anon/i
    );
    expect(mig0008).toMatch(
      /GRANT SELECT \([\s\S]*likes_count,[\s\S]*saves_count[\s\S]*\) ON public\.posts TO authenticated, anon/i
    );
    expect(mig0008).not.toMatch(
      /GRANT SELECT \([^)]*comments_count[^)]*\) ON public\.posts/i
    );
    expect(mig0008).toMatch(
      /GRANT INSERT \(\s*author_id,\s*body,\s*category,\s*visibility,\s*has_media,\s*is_hidden\s*\) ON public\.posts TO authenticated/i
    );
    // Trigger runs BEFORE INSERT OR UPDATE and zeroes counters & stamps created_at := NOW()
    expect(mig0008).toMatch(
      /BEFORE INSERT OR UPDATE ON public\.posts[\s\S]*guard_post_immutable_columns/i
    );
    expect(mig0008).toMatch(/NEW\.likes_count := 0;/i);
    expect(mig0008).toMatch(/NEW\.comments_count := 0;/i);
    expect(mig0008).toMatch(/NEW\.saves_count := 0;/i);
    expect(mig0008).toMatch(/NEW\.created_at := NOW\(\);/i);

    // post_comments, post_media, post_likes, saved_posts, content_reports exclude created_at on INSERT
    expect(mig0008).toMatch(
      /REVOKE INSERT, UPDATE, DELETE ON public\.post_comments FROM authenticated, anon/i
    );
    expect(mig0008).toMatch(
      /GRANT INSERT \(\s*post_id,\s*author_id,\s*parent_comment_id,\s*body\s*\) ON public\.post_comments TO authenticated/i
    );
    expect(mig0008).toMatch(
      /REVOKE INSERT, UPDATE ON public\.saved_posts FROM anon, authenticated[\s\S]*GRANT INSERT \(user_id, post_id\) ON public\.saved_posts TO authenticated/i
    );
    expect(mig0008).toMatch(
      /REVOKE INSERT, UPDATE, DELETE ON public\.content_reports FROM anon, authenticated[\s\S]*GRANT INSERT \(\s*reporter_id,\s*target_type,\s*post_id,\s*comment_id,\s*reason,\s*details,\s*status\s*\) ON public\.content_reports TO authenticated/i
    );
    expect(mig0008).toMatch(
      /REVOKE INSERT, UPDATE ON public\.post_likes FROM anon, authenticated[\s\S]*GRANT INSERT \(post_id, user_id\) ON public\.post_likes TO authenticated/i
    );
    expect(mig0008).toMatch(
      /REVOKE INSERT, UPDATE ON public\.post_media FROM authenticated, anon/i
    );
  });

  it("H-2: eliminates pre-RLS SECURITY DEFINER BEFORE INSERT trigger oracles", () => {
    // post_media_before_insert verifies auth.uid() BEFORE querying public.posts
    // and collapses nonexistent/non-owned posts into a single 42501 error
    const mediaTrigger = mig0008.slice(
      mig0008.indexOf("FUNCTION public.handle_post_media_before_insert"),
      mig0008.indexOf("FUNCTION public.handle_post_media_after_change")
    );
    expect(mediaTrigger).toMatch(/NEW\.uploader_id IS DISTINCT FROM v_uid/i);
    expect(mediaTrigger).toMatch(/p\.author_id = NEW\.uploader_id/i);
    expect(mediaTrigger).not.toMatch(/Target post does not exist/i);
    expect(mediaTrigger).not.toMatch(/Media uploader must match post author/i);

    // post_comment_before_write runs as SECURITY INVOKER (under caller RLS) and
    // checks auth.uid() + can_interact_with_post BEFORE touching parent_comment_id
    const commentTrigger = mig0008.slice(
      mig0008.indexOf("FUNCTION public.handle_post_comment_before_write"),
      mig0008.indexOf("FUNCTION public.handle_post_comment_after_change")
    );
    expect(commentTrigger).not.toMatch(/SECURITY DEFINER/i);
    expect(commentTrigger).toMatch(/SET search_path = ''/i);
    expect(commentTrigger).toMatch(/NEW\.author_id IS DISTINCT FROM v_uid/i);
    expect(commentTrigger).toMatch(
      /NOT private\.can_interact_with_post\(v_uid, NEW\.post_id\)/i
    );
    expect(commentTrigger).not.toMatch(/Cannot reply to a blocked user/i);
    expect(commentTrigger).not.toMatch(/Reply must belong to the same post/i);

    // content_report_before_insert checks auth.uid() and can_interact_with_post
    // BEFORE distinguishing self-report vs nonexistent
    const reportTrigger = mig0008.slice(
      mig0008.indexOf("FUNCTION public.handle_content_report_before_insert"),
      mig0008.indexOf("FUNCTION public.handle_user_block_cleanup")
    );
    expect(reportTrigger).toMatch(/NEW\.reporter_id IS DISTINCT FROM v_uid/i);
    expect(reportTrigger).toMatch(
      /NOT private\.can_interact_with_post\(v_uid, NEW\.post_id\)/i
    );
    expect(reportTrigger).toMatch(
      /NOT private\.can_interact_with_post\(v_uid, v_comment_post_id\)/i
    );
    expect(reportTrigger).not.toMatch(/Reported post does not exist/i);
    expect(reportTrigger).not.toMatch(/Reported comment does not exist/i);
  });

  it("H-3: revokes client hard DELETE on posts and post_comments (soft-delete only)", () => {
    expect(mig0008).toMatch(
      /REVOKE SELECT, INSERT, UPDATE, DELETE ON public\.posts FROM authenticated, anon/i
    );
    expect(mig0008).toMatch(
      /REVOKE INSERT, UPDATE, DELETE ON public\.post_comments FROM authenticated, anon/i
    );
    expect(mig0009).not.toMatch(/CREATE POLICY "posts_delete_own"/i);
    expect(mig0009).not.toMatch(/CREATE POLICY "post_comments_delete_own"/i);
    expect(mig0009).toMatch(/DROP POLICY IF EXISTS "posts_delete_own"/i);
    expect(mig0009).toMatch(/DROP POLICY IF EXISTS "post_comments_delete_own"/i);
  });

  it("H-4: prevents blocked users from editing existing comments while allowing soft-delete and cleaning mutual comments on block", () => {
    const commentTrigger = mig0008.slice(
      mig0008.indexOf("FUNCTION public.handle_post_comment_before_write"),
      mig0008.indexOf("FUNCTION public.handle_post_comment_after_change")
    );
    expect(commentTrigger).toMatch(
      /IF NEW\.body IS DISTINCT FROM OLD\.body THEN[\s\S]*IF NOT private\.can_interact_with_post\(v_uid, OLD\.post_id\) THEN[\s\S]*RAISE EXCEPTION 'You can no longer edit comments on this post'/i
    );

    const blockCleanup = mig0008.slice(
      mig0008.indexOf("FUNCTION public.handle_user_block_cleanup")
    );
    expect(blockCleanup).toMatch(/DELETE FROM public\.saved_posts sp/i);
    expect(blockCleanup).toMatch(/DELETE FROM public\.post_likes pl/i);
    expect(blockCleanup).toMatch(
      /UPDATE public\.post_comments pc[\s\S]*SET deleted_at = NOW\(\)/i
    );
  });

  it("M-1 & M-2: cascades soft deletion to child replies and gates reply/comment notifications on post & profile visibility", () => {
    const commentAfter = mig0008.slice(
      mig0008.indexOf("FUNCTION public.handle_post_comment_after_change"),
      mig0008.indexOf("CREATE TABLE IF NOT EXISTS public.saved_posts")
    );
    expect(commentAfter).toMatch(
      /IF NEW\.parent_comment_id IS NULL THEN[\s\S]*UPDATE public\.post_comments[\s\S]*SET deleted_at = NEW\.deleted_at[\s\S]*WHERE parent_comment_id = NEW\.id[\s\S]*AND deleted_at IS NULL/i
    );
    expect(commentAfter).toMatch(
      /private\.can_interact_with_post\(v_parent_author_id, NEW\.post_id\)/i
    );
    expect(commentAfter).toMatch(
      /private\.can_view_profile\(v_parent_author_id, NEW\.author_id\)/i
    );
    expect(commentAfter).toMatch(
      /private\.can_view_profile\(v_post_author_id, NEW\.author_id\)/i
    );
    expect(commentAfter).toMatch(
      /v_post_author_id IS DISTINCT FROM v_parent_author_id/i
    );
    expect(commentAfter).toMatch(
      /left\(coalesce\(v_actor_name, 'A founder'\) \|\| ' replied to your comment', 180\)/i
    );
    expect(commentAfter).toMatch(
      /left\(coalesce\(v_actor_name, 'A founder'\) \|\| ' commented on your post', 180\)/i
    );
  });

  it("M-3: aligns comment and like visibility and viewer-scoped comment counts strictly with profile privacy", () => {
    expect(mig0009).toMatch(
      /CREATE POLICY "post_comments_select_visible"[\s\S]*deleted_at IS NULL[\s\S]*NOT private\.is_blocked\(\(SELECT auth\.uid\(\)\), author_id\)[\s\S]*private\.can_view_profile\(\(SELECT auth\.uid\(\)\), author_id\)/i
    );
    expect(mig0009).toMatch(
      /CREATE POLICY "post_likes_select_visible"[\s\S]*private\.can_view_profile\(\(SELECT auth\.uid\(\)\), user_id\)/i
    );

    // Raw posts.comments_count cannot be selected directly by clients
    expect(mig0008).not.toMatch(
      /GRANT SELECT \([^)]*comments_count[^)]*\) ON public\.posts/i
    );

    // Viewer-scoped count RPC runs as SECURITY INVOKER (caller RLS), clamps batch size,
    // excludes soft-deleted rows and replies whose parent comment is not visible
    const countsFn = mig0009.slice(
      mig0009.indexOf("FUNCTION public.get_visible_comment_counts"),
      mig0009.indexOf("FUNCTION public.get_personalized_feed")
    );
    expect(countsFn).toMatch(/SECURITY INVOKER[\s\S]*SET search_path = ''/i);
    expect(countsFn).not.toMatch(/SECURITY DEFINER/i);
    expect(countsFn).toMatch(/p_post_ids\[1:60\]/i);
    expect(countsFn).toMatch(/c\.deleted_at IS NULL/i);
    expect(countsFn).toMatch(
      /LEFT JOIN visible_comments parent[\s\S]*WHERE vc\.parent_comment_id IS NULL[\s\S]*OR parent\.id IS NOT NULL/i
    );
    expect(countsFn).toMatch(
      /REVOKE ALL ON FUNCTION public\.get_visible_comment_counts\(uuid\[\]\) FROM PUBLIC[\s\S]*GRANT EXECUTE ON FUNCTION public\.get_visible_comment_counts\(uuid\[\]\)[\s\S]*TO authenticated, anon/i
    );

    // get_personalized_feed delegates comments_count to get_visible_comment_counts()
    const feedFn = mig0009.slice(
      mig0009.indexOf("FUNCTION public.get_personalized_feed"),
      mig0009.indexOf("FUNCTION public.update_post_with_media")
    );
    expect(feedFn).toMatch(
      /CROSS JOIN LATERAL public\.get_visible_comment_counts\(pi\.ids\)/i
    );
    expect(feedFn).toMatch(
      /COALESCE\(vc\.visible_comments_count, 0\) AS comments_count/i
    );
    expect(feedFn).not.toMatch(/p\.comments_count/i);
  });

  it("M-4 & L-5: revokes client UPDATE on edited_at, updated_at, and has_media, and removes blanket updated_at counter trigger", () => {
    expect(mig0008).toMatch(
      /GRANT UPDATE \(\s*body,\s*category,\s*visibility,\s*is_hidden,\s*deleted_at\s*\) ON public\.posts TO authenticated/i
    );
    expect(mig0008).not.toMatch(
      /GRANT UPDATE \([^)]*(edited_at|updated_at|has_media|likes_count|comments_count|saves_count)[^)]*\) ON public\.posts/i
    );
    expect(mig0008).toMatch(
      /GRANT UPDATE \(body, deleted_at\) ON public\.post_comments TO authenticated/i
    );
    expect(mig0008).not.toMatch(
      /GRANT UPDATE \([^)]*(edited_at|updated_at)[^)]*\) ON public\.post_comments/i
    );
    expect(mig0008).toMatch(
      /DROP TRIGGER IF EXISTS trg_posts_updated_at ON public\.posts/i
    );
    expect(mig0008).not.toMatch(/CREATE TRIGGER trg_posts_updated_at/i);
  });

  it("M-5: separates moderator audit visibility from personal feed and social interaction permissions", () => {
    // can_interact_with_post must NOT contain any moderator/admin bypass
    const interactFn = mig0008.slice(
      mig0008.indexOf("FUNCTION private.can_interact_with_post"),
      mig0008.indexOf("GRANT EXECUTE ON FUNCTION private.can_interact_with_post")
    );
    expect(interactFn).toMatch(/SECURITY DEFINER[\s\S]*SET search_path = ''/i);
    expect(interactFn).not.toMatch(/is_moderator_or_admin/i);
    expect(interactFn).toMatch(/p\.is_hidden = false/i);
    expect(interactFn).toMatch(/author\.suspended_until IS NULL OR author\.suspended_until <= NOW\(\)/i);
    expect(interactFn).toMatch(/NOT private\.is_blocked\(viewer_id, p\.author_id\)/i);
    expect(interactFn).toMatch(/author\.account_visibility = 'public'/i);
    expect(interactFn).toMatch(/author\.account_visibility = 'connections_only'/i);

    // Personal feed & social engagement policies use can_interact_with_post
    expect(mig0009).toMatch(
      /CREATE OR REPLACE FUNCTION public\.get_personalized_feed\([\s\S]*SECURITY INVOKER[\s\S]*SET search_path = ''[\s\S]*private\.can_interact_with_post\(v_viewer_id, p\.id\)/i
    );
    expect(mig0009).toMatch(
      /CREATE POLICY "post_likes_insert_authenticated"[\s\S]*private\.can_interact_with_post\(\(SELECT auth\.uid\(\)\), post_id\)/i
    );
    expect(mig0009).toMatch(
      /CREATE POLICY "post_comments_insert_authenticated"[\s\S]*private\.can_interact_with_post\(\(SELECT auth\.uid\(\)\), post_id\)/i
    );
    expect(mig0009).toMatch(
      /CREATE POLICY "saved_posts_select_own"[\s\S]*user_id = \(SELECT auth\.uid\(\)\)[\s\S]*private\.can_interact_with_post\(\(SELECT auth\.uid\(\)\), post_id\)/i
    );
    expect(mig0009).toMatch(
      /CREATE POLICY "saved_posts_insert_own"[\s\S]*private\.can_interact_with_post\(\(SELECT auth\.uid\(\)\), post_id\)/i
    );
    expect(mig0009).toMatch(
      /CREATE POLICY "content_reports_insert_authenticated"[\s\S]*private\.can_interact_with_post\(\(SELECT auth\.uid\(\)\), post_id\)/i
    );

    // Revoke PUBLIC/anon on both Phase 3 RPCs
    expect(mig0009).toMatch(
      /REVOKE ALL ON FUNCTION public\.get_personalized_feed[\s\S]*FROM PUBLIC, anon[\s\S]*GRANT EXECUTE ON FUNCTION public\.get_personalized_feed[\s\S]*TO authenticated/i
    );
    expect(mig0009).toMatch(
      /CREATE OR REPLACE FUNCTION public\.update_post_with_media[\s\S]*SECURITY INVOKER[\s\S]*SET search_path = ''/i
    );
    expect(mig0009).toMatch(
      /REVOKE ALL ON FUNCTION public\.update_post_with_media[\s\S]*FROM PUBLIC, anon[\s\S]*GRANT EXECUTE ON FUNCTION public\.update_post_with_media[\s\S]*TO authenticated/i
    );
  });

  it("M-6 & L-3: makes post-media storage bucket private, immutable (no UPDATE policy), and strictly UUID-validated", () => {
    const strictUuidRegex =
      "\\[0-9a-f\\]\\{8\\}-\\[0-9a-f\\]\\{4\\}-\\[0-9a-f\\]\\{4\\}-\\[0-9a-f\\]\\{4\\}-\\[0-9a-f\\]\\{12\\}";

    expect(mig0008).toMatch(new RegExp(strictUuidRegex, "i"));
    expect(mig0010).toMatch(/'post-media'[\s\S]*false[\s\S]*8388608/i);
    expect(mig0010).toMatch(/CREATE POLICY "post_media_storage_owner_insert"/i);
    expect(mig0010).toMatch(new RegExp(strictUuidRegex, "i"));
    expect(mig0010).toMatch(
      /DROP POLICY IF EXISTS "post_media_storage_owner_update" ON storage\.objects/i
    );
    expect(mig0010).not.toMatch(/CREATE POLICY "post_media_storage_owner_update"/i);
    expect(mig0010).toMatch(/CREATE POLICY "post_media_storage_authorized_read"/i);
    expect(mig0010).toMatch(
      /private\.can_view_post\(\(SELECT auth\.uid\(\)\), pm\.post_id\)/i
    );
  });

  it("L-1: defines atomic post_like deduplication index in 0009 (post-enum commit) and ON CONFLICT DO NOTHING in 0008", () => {
    expect(mig0008).toMatch(
      /INSERT INTO public\.notifications[\s\S]*'post_like'[\s\S]*ON CONFLICT DO NOTHING/i
    );
    expect(mig0008).not.toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_post_like/i);
    expect(mig0009).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_post_like[\s\S]*ON public\.notifications \(recipient_id, actor_id, entity_id\)[\s\S]*WHERE type = 'post_like' AND entity_type = 'post'/i
    );
  });
});
