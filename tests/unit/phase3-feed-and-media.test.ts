import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createCommentSchema,
  createPostSchema,
  decodeKeysetCursor,
  encodeKeysetCursor,
  loadMoreCommentsSchema,
  loadMoreFeedSchema,
  loadMoreProfilePostsSchema,
  loadMoreSavedPostsSchema,
  reportContentSchema,
  toggleEngagementSchema,
  togglePostHiddenSchema,
  updateCommentSchema,
  updatePostSchema,
} from "@/features/feed/schemas";
import {
  buildUserMediaPath,
  isOwnedPostMediaPath,
  MAX_POST_IMAGE_BYTES,
  MAX_POST_IMAGES,
  POST_MEDIA_SIGNED_URL_TTL_SECONDS,
  validateUploadedImage,
} from "@/lib/supabase/storage";

const mockGetUser = vi.fn();
const mockFrom = vi.fn();
const mockRpc = vi.fn();
const mockStorageRemove = vi.fn();
const mockStorageFrom = vi.fn(() => ({
  remove: mockStorageRemove,
}));

vi.mock("@/lib/env", () => ({
  isSupabaseConfigured: () => true,
  getServerEnv: () => ({}),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => ({
    auth: { getUser: mockGetUser },
    from: mockFrom,
    rpc: mockRpc,
    storage: { from: mockStorageFrom },
  })),
}));

import {
  cleanupOrphanPostMediaAction,
  createCommentAction,
  createPostAction,
  deleteCommentAction,
  deletePostAction,
  togglePostHiddenAction,
  updateCommentAction,
  updatePostAction,
} from "@/features/feed/actions";
import {
  getPostComments,
  getVisibleCommentCount,
  hydratePosts,
} from "@/features/feed/queries";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const POST_ID = "33333333-3333-4333-8333-333333333333";
const COMMENT_ID = "44444444-4444-4444-8444-444444444444";
const MEDIA_ID = "55555555-5555-4555-8555-555555555555";

function makeValidMedia(index = 0) {
  return {
    storagePath: `${USER_A}/post-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa${index}.jpg`,
    mimeType: "image/jpeg" as const,
    byteSize: 256_000,
    altText: `Slide ${index + 1}`,
  };
}

describe("Phase 3 Post Creation, Editing & Visibility Schemas", () => {
  it("accepts valid text-only, image-only, and carousel posts", () => {
    expect(
      createPostSchema.safeParse({
        body: "Shipping our v2 onboarding flow today #buildinpublic",
        category: "build_in_public",
        visibility: "public",
        media: [],
      }).success
    ).toBe(true);

    expect(
      createPostSchema.safeParse({
        body: "",
        category: "product_launch",
        visibility: "followers",
        media: [makeValidMedia(1)],
      }).success
    ).toBe(true);

    expect(
      createPostSchema.safeParse({
        body: "Behind the scenes from demo day",
        category: "fundraising",
        visibility: "connections",
        media: [makeValidMedia(1), makeValidMedia(2), makeValidMedia(3)],
      }).success
    ).toBe(true);
  });

  it("rejects empty posts without images, oversized text, and >10 images", () => {
    expect(
      createPostSchema.safeParse({
        body: "   ",
        category: "general",
        visibility: "public",
        media: [],
      }).success
    ).toBe(false);

    expect(
      createPostSchema.safeParse({
        body: "a".repeat(3001),
        category: "general",
        visibility: "public",
        media: [],
      }).success
    ).toBe(false);

    const elevenImages = Array.from({ length: MAX_POST_IMAGES + 1 }, (_, i) =>
      makeValidMedia(i % 10)
    );
    expect(
      createPostSchema.safeParse({
        body: "Too many slides",
        category: "general",
        visibility: "public",
        media: elevenImages,
      }).success
    ).toBe(false);
  });

  it("validates updatePostSchema and togglePostHiddenSchema", () => {
    expect(
      updatePostSchema.safeParse({
        postId: POST_ID,
        body: "Updated milestone numbers",
        category: "lessons_learned",
        visibility: "private",
        removedMediaIds: [MEDIA_ID],
        addedMedia: [],
      }).success
    ).toBe(true);

    expect(
      updatePostSchema.safeParse({
        postId: "not-a-uuid",
        body: "Bad ID",
        category: "general",
        visibility: "public",
      }).success
    ).toBe(false);

    expect(
      togglePostHiddenSchema.safeParse({
        postId: POST_ID,
        hidden: true,
      }).success
    ).toBe(true);
  });
});

describe("Phase 3 Likes, Comments & Reporting Validation", () => {
  it("validates like/save toggle payloads", () => {
    expect(
      toggleEngagementSchema.safeParse({ postId: POST_ID, active: false })
        .success
    ).toBe(true);
    expect(
      toggleEngagementSchema.safeParse({ postId: "invalid", active: true })
        .success
    ).toBe(false);
  });

  it("validates comments, replies, and comment edits", () => {
    expect(
      createCommentSchema.safeParse({
        postId: POST_ID,
        body: "Congrats on shipping this milestone!",
      }).success
    ).toBe(true);

    expect(
      createCommentSchema.safeParse({
        postId: POST_ID,
        parentCommentId: COMMENT_ID,
        body: "Thanks! Happy to share our architecture notes.",
      }).success
    ).toBe(true);

    expect(
      createCommentSchema.safeParse({
        postId: POST_ID,
        body: "    ",
      }).success
    ).toBe(false);

    expect(
      createCommentSchema.safeParse({
        postId: POST_ID,
        body: "x".repeat(1501),
      }).success
    ).toBe(false);

    expect(
      updateCommentSchema.safeParse({
        commentId: COMMENT_ID,
        body: "Refined reply",
      }).success
    ).toBe(true);
  });

  it("validates post and comment reports strictly", () => {
    expect(
      reportContentSchema.safeParse({
        targetType: "post",
        targetId: POST_ID,
        reason: "spam",
        details: "Unsolicited promotional spam link.",
      }).success
    ).toBe(true);

    expect(
      reportContentSchema.safeParse({
        targetType: "comment",
        targetId: COMMENT_ID,
        reason: "harassment",
      }).success
    ).toBe(true);

    expect(
      reportContentSchema.safeParse({
        targetType: "profile",
        targetId: POST_ID,
        reason: "spam",
      }).success
    ).toBe(false);

    expect(
      reportContentSchema.safeParse({
        targetType: "post",
        targetId: POST_ID,
        reason: "spam",
        details: "d".repeat(1001),
      }).success
    ).toBe(false);
  });
});

describe("Phase 3 Keyset Pagination & Cursor Injection Safety", () => {
  it("round-trips valid keyset cursors accurately", () => {
    const createdAt = "2026-12-12T18:30:00.123456+00:00";
    const cursor = encodeKeysetCursor({ createdAt, id: POST_ID });
    const decoded = decodeKeysetCursor(cursor);
    expect(decoded).toEqual({ createdAt, id: POST_ID });
  });

  it("rejects crafted PostgREST injection cursors and invalid limits", () => {
    const injected = Buffer.from(
      `2026-12-12T00:00:00Z),id.eq.${POST_ID}|${POST_ID}`,
      "utf8"
    ).toString("base64url");
    expect(decodeKeysetCursor(injected)).toBeNull();
    expect(decodeKeysetCursor("not-valid-base64!!!")).toBeNull();

    expect(
      loadMoreFeedSchema.safeParse({
        mode: "for_you",
        category: "build_in_public",
        limit: 15,
      }).success
    ).toBe(true);

    expect(
      loadMoreFeedSchema.safeParse({
        mode: "following",
        limit: 99,
      }).success
    ).toBe(false);

    expect(
      loadMoreProfilePostsSchema.safeParse({
        authorId: USER_A,
        cursor: encodeKeysetCursor({
          createdAt: "2026-12-12T10:00:00Z",
          id: POST_ID,
        }),
        limit: 15,
      }).success
    ).toBe(true);

    expect(
      loadMoreSavedPostsSchema.safeParse({
        cursor: encodeKeysetCursor({
          createdAt: "2026-12-12T10:00:00Z",
          id: POST_ID,
        }),
        limit: 15,
      }).success
    ).toBe(true);

    expect(
      loadMoreCommentsSchema.safeParse({
        postId: POST_ID,
        limit: 20,
      }).success
    ).toBe(true);
  });
});

describe("Phase 3 Post Image Upload Validation, TTL & Path Safety", () => {
  it("uses a hardened short signed-URL TTL (<= 15 minutes)", () => {
    expect(POST_MEDIA_SIGNED_URL_TTL_SECONDS).toBeGreaterThanOrEqual(60);
    expect(POST_MEDIA_SIGNED_URL_TTL_SECONDS).toBeLessThanOrEqual(900);
  });

  it("validates ownership-scoped post storage paths and blocks cross-user or traversal paths", () => {
    const generated = buildUserMediaPath(USER_A, "post", "webp");
    expect(isOwnedPostMediaPath(USER_A, generated)).toBe(true);
    expect(isOwnedPostMediaPath(USER_B, generated)).toBe(false);

    expect(
      isOwnedPostMediaPath(USER_A, `${USER_A}/../${USER_B}/post-${POST_ID}.jpg`)
    ).toBe(false);
    expect(
      isOwnedPostMediaPath(USER_A, `${USER_A}/avatar-${POST_ID}.jpg`)
    ).toBe(false);
    expect(
      isOwnedPostMediaPath(USER_A, `${USER_A}/post-${POST_ID}.svg`)
    ).toBe(false);
    expect(
      isOwnedPostMediaPath(
        USER_A,
        `https://evil.example/${USER_A}/post-${POST_ID}.png`
      )
    ).toBe(false);
    // Reject non-UUID 36-hyphen string
    expect(
      isOwnedPostMediaPath(
        USER_A,
        `${USER_A}/post-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.jpg`
      )
    ).toBe(false);
  });

  it("verifies magic bytes and 8 MB limit for post images", async () => {
    const validPng = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const pngFile = new File([validPng], "launch.png", { type: "image/png" });
    const pngRes = await validateUploadedImage(pngFile, "post");
    expect(pngRes.ok).toBe(true);
    if (pngRes.ok) {
      expect(pngRes.value.mime).toBe("image/png");
      expect(pngRes.value.ext).toBe("png");
    }

    const spoofed = new File(
      ["<html><script>alert(1)</script></html>"],
      "fake.jpg",
      { type: "image/jpeg" }
    );
    const spoofRes = await validateUploadedImage(spoofed, "post");
    expect(spoofRes.ok).toBe(false);

    const oversizedBytes = new Uint8Array(MAX_POST_IMAGE_BYTES + 1);
    oversizedBytes.set([0xff, 0xd8, 0xff, 0xe0], 0);
    const hugeFile = new File([oversizedBytes], "huge.jpg", {
      type: "image/jpeg",
    });
    const hugeRes = await validateUploadedImage(hugeFile, "post");
    expect(hugeRes.ok).toBe(false);
  });
});

describe("Phase 3 Hardening Patch Behavioral Checks (H-3, M-4, M-7, L-4, L-5)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_A } } });
    mockStorageRemove.mockResolvedValue({ error: null });
  });

  it("M-7: failed atomic media replacement removes ONLY new uploads and NEVER deletes existing files", async () => {
    const newMedia = makeValidMedia(2);
    mockRpc.mockResolvedValue({
      data: null,
      error: { code: "23514", message: "A post can include at most 10 images" },
    });

    const res = await updatePostAction({
      postId: POST_ID,
      body: "",
      category: "product_launch",
      visibility: "public",
      removedMediaIds: [MEDIA_ID],
      addedMedia: [newMedia],
    });

    expect(res.ok).toBe(false);
    expect(mockRpc).toHaveBeenCalledWith(
      "update_post_with_media",
      expect.objectContaining({
        p_post_id: POST_ID,
        p_removed_media_ids: [MEDIA_ID],
      })
    );
    // Only the newly uploaded replacement file is cleaned up; existing media is untouched
    expect(mockStorageRemove).toHaveBeenCalledTimes(1);
    expect(mockStorageRemove).toHaveBeenCalledWith([newMedia.storagePath]);
  });

  it("H-3: createPostAction rolls back via soft-delete UPDATE (never hard DELETE) when post_media insert fails", async () => {
    const uploaded = makeValidMedia(1);
    const hardDeleteSpy = vi.fn();
    const softDeleteUpdateSpy = vi.fn(() => ({
      eq: vi.fn(() => ({
        eq: vi.fn().mockResolvedValue({ error: null }),
      })),
    }));

    mockFrom.mockImplementation((table: string) => {
      if (table === "posts") {
        return {
          insert: vi.fn(() => ({
            select: vi.fn(() => ({
              single: vi.fn().mockResolvedValue({
                data: { id: POST_ID, author_id: USER_A },
                error: null,
              }),
            })),
          })),
          update: softDeleteUpdateSpy,
          delete: hardDeleteSpy,
        };
      }
      if (table === "post_media") {
        return {
          insert: vi.fn().mockResolvedValue({
            error: { code: "23514", message: "Media attachment failed" },
          }),
        };
      }
      return {};
    });

    const res = await createPostAction({
      body: "Launch photos",
      category: "product_launch",
      visibility: "public",
      media: [uploaded],
    });

    expect(res.ok).toBe(false);
    expect(hardDeleteSpy).not.toHaveBeenCalled();
    expect(softDeleteUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ deleted_at: expect.any(String) })
    );
    expect(mockStorageRemove).toHaveBeenCalledWith([uploaded.storagePath]);
  });

  it("M-4: updateCommentAction sends only body (never client-supplied edited_at)", async () => {
    const updateSpy = vi.fn(() => ({
      eq: vi.fn(() => ({
        eq: vi.fn(() => ({
          is: vi.fn(() => ({
            select: vi.fn(() => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  post_id: POST_ID,
                  body: "Updated body",
                  edited_at: "2026-12-12T20:00:00Z",
                },
                error: null,
              }),
            })),
          })),
        })),
      })),
    }));

    mockFrom.mockReturnValue({ update: updateSpy });

    const res = await updateCommentAction({
      commentId: COMMENT_ID,
      body: "Updated body",
    });

    expect(res.ok).toBe(true);
    expect(updateSpy).toHaveBeenCalledWith({ body: "Updated body" });
  });

  it("L-5: deletePostAction, deleteCommentAction, and togglePostHiddenAction reject 0-row no-ops instead of returning false success", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "post_media") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn().mockResolvedValue({ data: [], error: null }),
            })),
          })),
        };
      }
      const chain = {
        eq: vi.fn(() => chain),
        is: vi.fn().mockResolvedValue({ error: null, count: 0 }),
      };
      return {
        update: vi.fn(() => chain),
      };
    });

    const delPost = await deletePostAction(POST_ID);
    expect(delPost.ok).toBe(false);
    expect(mockStorageRemove).not.toHaveBeenCalled();

    const delComment = await deleteCommentAction(COMMENT_ID, POST_ID);
    expect(delComment.ok).toBe(false);

    const hidePost = await togglePostHiddenAction({
      postId: POST_ID,
      hidden: true,
    });
    expect(hidePost.ok).toBe(false);
  });

  it("L-5: cleanupOrphanPostMediaAction refuses to delete media paths already attached in post_media", async () => {
    const attachedPath = makeValidMedia(1).storagePath;
    const orphanPath = makeValidMedia(2).storagePath;

    mockFrom.mockImplementation((table: string) => {
      if (table === "post_media") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              in: vi.fn().mockResolvedValue({
                data: [{ storage_path: attachedPath }],
                error: null,
              }),
            })),
          })),
        };
      }
      return {};
    });

    const res = await cleanupOrphanPostMediaAction([attachedPath, orphanPath]);
    expect(res.ok).toBe(true);
    expect(mockStorageRemove).toHaveBeenCalledTimes(1);
    expect(mockStorageRemove).toHaveBeenCalledWith([orphanPath]);
  });

  it("L-4: /posts/[postId] metadata respects author searchIndexable preference", () => {
    const postPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/(platform)/posts/[postId]/page.tsx"),
      "utf8"
    );
    expect(postPageSrc).toMatch(
      /res\.post\.visibility === "public" && res\.post\.author\.searchIndexable/
    );
  });
});

describe("Phase 3 M-3 Viewer-Scoped Comment Count Consistency", () => {
  const AUTHOR_PUBLIC = USER_A;
  const COMMENTER_PUBLIC = USER_B;
  const COMMENTER_PRIVATE = "66666666-6666-4666-8666-666666666666";
  const VIEWER_STRANGER = "77777777-7777-4777-8777-777777777777";
  const VIEWER_WHO_BLOCKED_PUBLIC = "88888888-8888-4888-8888-888888888888";

  interface SimulatedProfile {
    id: string;
    username: string;
    full_name: string;
    headline: string | null;
    avatar_path: string | null;
    primary_role: "founder";
    is_verified: boolean;
    search_indexable: boolean;
    account_visibility: "public" | "connections_only" | "private";
  }

  interface SimulatedComment {
    id: string;
    post_id: string;
    author_id: string;
    parent_comment_id: string | null;
    body: string;
    edited_at: string | null;
    deleted_at: string | null;
    created_at: string;
    updated_at: string;
  }

  const profiles: SimulatedProfile[] = [
    {
      id: AUTHOR_PUBLIC,
      username: "public_founder",
      full_name: "Public Founder",
      headline: "Building in public",
      avatar_path: null,
      primary_role: "founder",
      is_verified: true,
      search_indexable: true,
      account_visibility: "public",
    },
    {
      id: COMMENTER_PUBLIC,
      username: "open_builder",
      full_name: "Open Builder",
      headline: "Engineer",
      avatar_path: null,
      primary_role: "founder",
      is_verified: false,
      search_indexable: true,
      account_visibility: "public",
    },
    {
      id: COMMENTER_PRIVATE,
      username: "stealth_founder",
      full_name: "Stealth Founder",
      headline: "Stealth mode",
      avatar_path: null,
      primary_role: "founder",
      is_verified: false,
      search_indexable: false,
      account_visibility: "private",
    },
  ];

  // Blocks between VIEWER_WHO_BLOCKED_PUBLIC and COMMENTER_PUBLIC
  function isBlocked(u1: string | null, u2: string): boolean {
    if (!u1 || u1 === u2) return false;
    return (
      (u1 === VIEWER_WHO_BLOCKED_PUBLIC && u2 === COMMENTER_PUBLIC) ||
      (u2 === VIEWER_WHO_BLOCKED_PUBLIC && u1 === COMMENTER_PUBLIC)
    );
  }

  function canViewProfile(viewerId: string | null, targetId: string): boolean {
    if (viewerId === targetId) return true;
    if (isBlocked(viewerId, targetId)) return false;
    const p = profiles.find((row) => row.id === targetId);
    return p?.account_visibility === "public";
  }

  // Simulates PostgreSQL RLS (post_comments_select_visible + profiles_select_visible)
  // and public.get_visible_comment_counts() for a specific viewer.
  function createViewerClient(
    viewerId: string | null,
    comments: SimulatedComment[]
  ) {
    const visibleRawForViewer = comments.filter(
      (c) =>
        c.deleted_at === null &&
        !isBlocked(viewerId, c.author_id) &&
        canViewProfile(viewerId, c.author_id)
    );
    const visibleIds = new Set(visibleRawForViewer.map((c) => c.id));

    return {
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: viewerId ? { id: viewerId } : null },
        }),
      },
      from: vi.fn((table: string) => {
        if (table === "profiles") {
          return {
            select: vi.fn(() => ({
              in: vi.fn((_col: string, ids: string[]) =>
                Promise.resolve({
                  data: profiles.filter(
                    (p) => ids.includes(p.id) && canViewProfile(viewerId, p.id)
                  ),
                  error: null,
                })
              ),
              eq: vi.fn((_col: string, id: string) => ({
                maybeSingle: vi.fn().mockResolvedValue({
                  data:
                    profiles.find(
                      (p) => p.id === id && canViewProfile(viewerId, p.id)
                    ) ?? null,
                  error: null,
                }),
              })),
            })),
          };
        }
        if (table === "post_media") {
          return {
            select: vi.fn(() => ({
              in: vi.fn(() => ({
                order: vi.fn().mockResolvedValue({ data: [], error: null }),
              })),
            })),
          };
        }
        if (table === "post_likes" || table === "saved_posts") {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                in: vi.fn().mockResolvedValue({ data: [], error: null }),
              })),
            })),
          };
        }
        if (table === "post_comments") {
          return {
            select: vi.fn(() => {
              let rows = [...visibleRawForViewer];
              const query = {
                eq: vi.fn((col: string, val: string) => {
                  if (col === "post_id") {
                    rows = rows.filter((r) => r.post_id === val);
                  }
                  return query;
                }),
                is: vi.fn((col: string, val: null) => {
                  if (col === "parent_comment_id" && val === null) {
                    rows = rows.filter((r) => r.parent_comment_id === null);
                  }
                  if (col === "deleted_at" && val === null) {
                    rows = rows.filter((r) => r.deleted_at === null);
                  }
                  return query;
                }),
                in: vi.fn((col: string, vals: string[]) => {
                  if (col === "parent_comment_id") {
                    rows = rows.filter(
                      (r) =>
                        r.parent_comment_id !== null &&
                        vals.includes(r.parent_comment_id)
                    );
                  }
                  return query;
                }),
                order: vi.fn(() => query),
                limit: vi.fn((n: number) =>
                  Promise.resolve({ data: rows.slice(0, n), error: null })
                ),
                then: (
                  resolve: (v: { data: SimulatedComment[]; error: null }) => void
                ) => resolve({ data: rows, error: null }),
              };
              return query;
            }),
          };
        }
        return {};
      }),
      rpc: vi.fn((fnName: string, args: { p_post_ids: string[] }) => {
        if (fnName === "get_visible_comment_counts") {
          const idSet = new Set(args.p_post_ids.slice(0, 60));
          const counts = new Map<string, number>();
          for (const c of visibleRawForViewer) {
            if (!idSet.has(c.post_id)) continue;
            if (
              c.parent_comment_id !== null &&
              !visibleIds.has(c.parent_comment_id)
            ) {
              continue;
            }
            counts.set(c.post_id, (counts.get(c.post_id) ?? 0) + 1);
          }
          return Promise.resolve({
            data: Array.from(counts.entries()).map(
              ([post_id, visible_comments_count]) => ({
                post_id,
                visible_comments_count,
              })
            ),
            error: null,
          });
        }
        return Promise.resolve({ data: null, error: null });
      }),
      storage: { from: mockStorageFrom },
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("computes viewer-consistent comment counts across public, private, blocked, reply-to-private, and soft-deleted comments", async () => {
    const comments: SimulatedComment[] = [
      // 1. Active public top-level comment (visible to non-blocked viewers)
      {
        id: "c1000000-0000-4000-8000-000000000001",
        post_id: POST_ID,
        author_id: COMMENTER_PUBLIC,
        parent_comment_id: null,
        body: "Great launch!",
        edited_at: null,
        deleted_at: null,
        created_at: "2026-12-12T10:00:00Z",
        updated_at: "2026-12-12T10:00:00Z",
      },
      // 2. Active private-profile top-level comment (visible ONLY to COMMENTER_PRIVATE)
      {
        id: "c2000000-0000-4000-8000-000000000002",
        post_id: POST_ID,
        author_id: COMMENTER_PRIVATE,
        parent_comment_id: null,
        body: "Private founder feedback",
        edited_at: null,
        deleted_at: null,
        created_at: "2026-12-12T10:01:00Z",
        updated_at: "2026-12-12T10:01:00Z",
      },
      // 3. Public reply to the private-profile comment (unreachable when parent is hidden)
      {
        id: "c3000000-0000-4000-8000-000000000003",
        post_id: POST_ID,
        author_id: COMMENTER_PUBLIC,
        parent_comment_id: "c2000000-0000-4000-8000-000000000002",
        body: "Reply under private parent",
        edited_at: null,
        deleted_at: null,
        created_at: "2026-12-12T10:02:00Z",
        updated_at: "2026-12-12T10:02:00Z",
      },
      // 4. Soft-deleted public comment (hidden from everyone)
      {
        id: "c4000000-0000-4000-8000-000000000004",
        post_id: POST_ID,
        author_id: COMMENTER_PUBLIC,
        parent_comment_id: null,
        body: "Deleted comment",
        edited_at: null,
        deleted_at: "2026-12-12T10:03:00Z",
        created_at: "2026-12-12T10:02:30Z",
        updated_at: "2026-12-12T10:03:00Z",
      },
    ];

    const rawPost = {
      id: POST_ID,
      author_id: AUTHOR_PUBLIC,
      body: "Shipping Phase 3",
      category: "product_launch" as const,
      visibility: "public" as const,
      has_media: false,
      likes_count: 5,
      // Raw denormalized total (3 active comments) MUST NOT leak to unauthorized viewers
      comments_count: 3,
      saves_count: 1,
      is_hidden: false,
      edited_at: null,
      created_at: "2026-12-12T09:00:00Z",
    };

    const { createSupabaseServerClient } = await import("@/lib/supabase/server");

    // 1. Unauthorized stranger: sees ONLY c1 (public) -> count MUST be 1 (hides c2 private, c3 reply-under-private, c4 deleted)
    const strangerClient = createViewerClient(VIEWER_STRANGER, comments);
    vi.mocked(createSupabaseServerClient).mockResolvedValue(
      strangerClient as never
    );
    const [strangerPost] = await hydratePosts(
      strangerClient as never,
      [rawPost],
      VIEWER_STRANGER
    );
    const strangerComments = await getPostComments(POST_ID, VIEWER_STRANGER);
    const strangerRenderedTotal = strangerComments.items.reduce(
      (sum, c) => sum + 1 + c.replies.length,
      0
    );
    expect(strangerPost?.commentsCount).toBe(1);
    expect(strangerRenderedTotal).toBe(1);
    expect(strangerComments.items[0]?.author.id).toBe(COMMENTER_PUBLIC);

    // 2. Private comment author: sees c1 (public) + c2 (own private) + c3 (public reply to own c2) -> count MUST be 3 (still excludes soft-deleted c4)
    const privateAuthorClient = createViewerClient(COMMENTER_PRIVATE, comments);
    vi.mocked(createSupabaseServerClient).mockResolvedValue(
      privateAuthorClient as never
    );
    const [privateAuthorPost] = await hydratePosts(
      privateAuthorClient as never,
      [rawPost],
      COMMENTER_PRIVATE
    );
    const privateAuthorComments = await getPostComments(
      POST_ID,
      COMMENTER_PRIVATE
    );
    const privateAuthorRenderedTotal = privateAuthorComments.items.reduce(
      (sum, c) => sum + 1 + c.replies.length,
      0
    );
    expect(privateAuthorPost?.commentsCount).toBe(3);
    expect(privateAuthorRenderedTotal).toBe(3);

    // 3. Viewer who blocked COMMENTER_PUBLIC: c1 is blocked, c2 is private, c3 is blocked+hidden parent, c4 is deleted -> count MUST be 0
    const blockerClient = createViewerClient(VIEWER_WHO_BLOCKED_PUBLIC, comments);
    vi.mocked(createSupabaseServerClient).mockResolvedValue(
      blockerClient as never
    );
    const [blockerPost] = await hydratePosts(
      blockerClient as never,
      [rawPost],
      VIEWER_WHO_BLOCKED_PUBLIC
    );
    const blockerComments = await getPostComments(
      POST_ID,
      VIEWER_WHO_BLOCKED_PUBLIC
    );
    expect(blockerPost?.commentsCount).toBe(0);
    expect(blockerComments.items).toHaveLength(0);

    // 4. Anonymous visitor: sees ONLY public non-deleted c1 -> count MUST be 1
    const anonClient = createViewerClient(null, comments);
    vi.mocked(createSupabaseServerClient).mockResolvedValue(anonClient as never);
    const [anonPost] = await hydratePosts(anonClient as never, [rawPost], null);
    const anonComments = await getPostComments(POST_ID, null);
    expect(anonPost?.commentsCount).toBe(1);
    expect(anonComments.items).toHaveLength(1);
  });

  it("createCommentAction and deleteCommentAction use viewer-scoped get_visible_comment_counts (never raw posts.comments_count)", async () => {
    const { createSupabaseServerClient } = await import("@/lib/supabase/server");
    const postsSelectSpy = vi.fn();
    const rpcSpy = vi.fn().mockResolvedValue({
      data: [{ post_id: POST_ID, visible_comments_count: 1 }],
      error: null,
    });

    const mockClient = {
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: { id: USER_A } } }),
      },
      from: vi.fn((table: string) => {
        if (table === "posts") {
          return { select: postsSelectSpy };
        }
        if (table === "post_comments") {
          const updateChain = {
            eq: vi.fn(() => updateChain),
            is: vi.fn().mockResolvedValue({ error: null, count: 1 }),
          };
          return {
            insert: vi.fn(() => ({
              select: vi.fn(() => ({
                single: vi.fn().mockResolvedValue({
                  data: {
                    id: COMMENT_ID,
                    post_id: POST_ID,
                    author_id: USER_A,
                    parent_comment_id: null,
                    body: "Visible comment",
                    edited_at: null,
                    deleted_at: null,
                    created_at: "2026-12-12T12:00:00Z",
                    updated_at: "2026-12-12T12:00:00Z",
                  },
                  error: null,
                }),
              })),
            })),
            update: vi.fn(() => updateChain),
          };
        }
        if (table === "profiles") {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: profiles[0],
                  error: null,
                }),
              })),
            })),
          };
        }
        return {};
      }),
      rpc: rpcSpy,
      storage: { from: mockStorageFrom },
    };

    vi.mocked(createSupabaseServerClient).mockResolvedValue(mockClient as never);

    const created = await createCommentAction({
      postId: POST_ID,
      body: "Visible comment",
    });
    expect(created.ok).toBe(true);
    if (created.ok) {
      expect(created.data.commentsCount).toBe(1);
    }

    // After deletion, visible count drops to 0 (no row returned -> 0, not null/raw)
    rpcSpy.mockResolvedValueOnce({ data: [], error: null });
    const deleted = await deleteCommentAction(COMMENT_ID, POST_ID);
    expect(deleted.ok).toBe(true);
    if (deleted.ok) {
      expect(deleted.data.commentsCount).toBe(0);
    }

    // Raw posts.comments_count table column was NEVER queried
    expect(postsSelectSpy).not.toHaveBeenCalled();
    expect(rpcSpy).toHaveBeenCalledWith("get_visible_comment_counts", {
      p_post_ids: [POST_ID],
    });

    // Direct helper fails closed to null on RPC error (never leaks raw count)
    rpcSpy.mockResolvedValueOnce({
      data: null,
      error: { message: "transient error" },
    });
    expect(await getVisibleCommentCount(mockClient as never, POST_ID)).toBeNull();
  });
});
