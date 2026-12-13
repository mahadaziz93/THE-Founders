import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanupOrphanAttachmentsSchema,
  decodeConversationCursor,
  decodeMessageCursor,
  editMessageSchema,
  encodeConversationCursor,
  encodeMessageCursor,
  MAX_MESSAGE_BODY_LENGTH,
  prepareMessageAttachmentSchema,
  sendMessageSchema,
  typingBroadcastPayloadSchema,
  updateConversationPreferencesSchema,
} from "@/features/messaging/schemas";
import {
  MAX_MESSAGE_ATTACHMENTS,
  MAX_MESSAGE_IMAGE_BYTES,
  MESSAGE_ATTACHMENTS_BUCKET,
  MESSAGE_ATTACHMENT_SIGNED_URL_TTL_SECONDS,
} from "@/lib/supabase/storage";
import { resetMemoryRateLimits } from "@/lib/rate-limit";

const SUPABASE_ORIGIN = "https://example.supabase.co";

const mockGetUser = vi.fn();
const mockFrom = vi.fn();
const mockRpc = vi.fn();
const mockStorageCreateSignedUploadUrl = vi.fn();
const mockStorageCreateSignedUrl = vi.fn();
const mockStorageCreateSignedUrls = vi.fn();
const mockStorageRemove = vi.fn();
const mockStorageInfo = vi.fn();
const mockStorageFrom = vi.fn(() => ({
  createSignedUploadUrl: mockStorageCreateSignedUploadUrl,
  createSignedUrl: mockStorageCreateSignedUrl,
  createSignedUrls: mockStorageCreateSignedUrls,
  remove: mockStorageRemove,
  info: mockStorageInfo,
}));
const mockRevalidatePath = vi.fn();

vi.mock("server-only", () => ({}));

vi.mock("@/lib/env", () => ({
  isSupabaseConfigured: () => true,
  getPublicEnv: () => ({
    supabaseUrl: SUPABASE_ORIGIN,
    supabasePublishableKey: "test-publishable-key",
    siteUrl: "http://localhost:3000",
  }),
  getServerEnv: () => ({}),
}));

vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => ({
    auth: { getUser: mockGetUser },
    from: mockFrom,
    rpc: mockRpc,
    storage: { from: mockStorageFrom },
  })),
}));

import { verifyUploadedMessageAttachment } from "@/features/messaging/attachments";
import {
  cleanupOrphanMessageAttachmentsAction,
  createMessageAttachmentUploadAction,
  deleteMessageAction,
  editMessageAction,
  getMessageWithAttachmentsAction,
  getOrCreateDirectConversationAction,
  loadMoreConversationsAction,
  loadMoreMessagesAction,
  markConversationReadAction,
  sendMessageAction,
  updateConversationPreferencesAction,
  verifyUploadedMessageAttachmentAction,
} from "@/features/messaging/actions";
import {
  getConversationDetail,
  getConversationMessages,
  getMyConversations,
  getUnreadMessagesCount,
} from "@/features/messaging/queries";
import { deleteNotificationAction } from "@/features/notifications/actions";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const CONV_ID = "33333333-3333-4333-8333-333333333333";
const MSG_ID = "44444444-4444-4444-8444-444444444444";
const MSG_ID_2 = "55555555-5555-4555-8555-555555555555";
const ATT_ID = "66666666-6666-4666-8666-666666666666";

const JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01,
  0x00, 0x00, 0x01,
]);
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52,
]);
const WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56,
  0x50, 0x38, 0x20,
]);
const HTML_BYTES = new TextEncoder().encode("<html><script>alert(1)</script>");
const PDF_BYTES = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n");

function validAttachmentPath(
  ext: "jpg" | "png" | "webp" = "jpg",
  suffix = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  convId = CONV_ID,
  userId = USER_A
) {
  return `${convId}/${userId}/msg-${suffix}.${ext}`;
}

function makeRangeResponse(
  bytes: Uint8Array,
  totalBytes: number,
  status: 206 | 200 = 206
): Response {
  const headers = new Headers();
  if (status === 206) {
    headers.set("content-range", `bytes 0-${bytes.byteLength - 1}/${totalBytes}`);
  } else {
    headers.set("content-length", String(totalBytes));
  }
  return new Response(new Uint8Array(bytes), { status, headers });
}

describe("Phase 4 Stage 2 Messaging Schemas & Cursors", () => {
  it("validates text-only, attachment-only, and combined messages while enforcing bounds", () => {
    expect(
      sendMessageSchema.safeParse({
        conversationId: CONV_ID,
        body: "Let's connect on our Series A roadmap.",
        attachments: [],
      }).success
    ).toBe(true);

    expect(
      sendMessageSchema.safeParse({
        conversationId: CONV_ID,
        body: "",
        attachments: [{ storagePath: validAttachmentPath("png") }],
      }).success
    ).toBe(true);

    // Reject empty message without attachments
    expect(
      sendMessageSchema.safeParse({
        conversationId: CONV_ID,
        body: "   ",
        attachments: [],
      }).success
    ).toBe(false);

    // Reject body over 4000 characters
    expect(
      sendMessageSchema.safeParse({
        conversationId: CONV_ID,
        body: "x".repeat(MAX_MESSAGE_BODY_LENGTH + 1),
        attachments: [],
      }).success
    ).toBe(false);

    // Reject more than 4 attachments
    const fiveAttachments = Array.from(
      { length: MAX_MESSAGE_ATTACHMENTS + 1 },
      (_, i) => ({
        storagePath: validAttachmentPath(
          "jpg",
          `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa${i}`
        ),
      })
    );
    expect(
      sendMessageSchema.safeParse({
        conversationId: CONV_ID,
        body: "",
        attachments: fiveAttachments,
      }).success
    ).toBe(false);

    // Reject duplicate storage paths in one message
    const dupPath = validAttachmentPath("jpg");
    expect(
      sendMessageSchema.safeParse({
        conversationId: CONV_ID,
        body: "",
        attachments: [{ storagePath: dupPath }, { storagePath: dupPath }],
      }).success
    ).toBe(false);
  });

  it("enforces 8 MB attachment upload limits and allowed image MIME types", () => {
    expect(
      prepareMessageAttachmentSchema.safeParse({
        conversationId: CONV_ID,
        mimeType: "image/webp",
        byteSize: MAX_MESSAGE_IMAGE_BYTES,
      }).success
    ).toBe(true);

    expect(
      prepareMessageAttachmentSchema.safeParse({
        conversationId: CONV_ID,
        mimeType: "image/jpeg",
        byteSize: MAX_MESSAGE_IMAGE_BYTES + 1,
      }).success
    ).toBe(false);

    expect(
      prepareMessageAttachmentSchema.safeParse({
        conversationId: CONV_ID,
        mimeType: "application/pdf",
        byteSize: 1024,
      }).success
    ).toBe(false);

    expect(
      editMessageSchema.safeParse({ messageId: MSG_ID, body: "  " }).success
    ).toBe(false);

    expect(
      updateConversationPreferencesSchema.safeParse({ conversationId: CONV_ID })
        .success
    ).toBe(false);

    expect(
      cleanupOrphanAttachmentsSchema.safeParse({
        conversationId: CONV_ID,
        storagePaths: [validAttachmentPath("jpg")],
      }).success
    ).toBe(true);

    expect(
      typingBroadcastPayloadSchema.safeParse({
        conversationId: CONV_ID,
        userId: USER_A,
        isTyping: true,
        sentAt: Date.now(),
      }).success
    ).toBe(true);
  });

  it("round-trips keyset cursors and rejects tampered or PostgREST-injection payloads", () => {
    const convToken = encodeConversationCursor({
      sortAt: "2026-12-13T10:15:30.123456+00:00",
      id: CONV_ID,
    });
    expect(decodeConversationCursor(convToken)).toEqual({
      sortAt: "2026-12-13T10:15:30.123456+00:00",
      id: CONV_ID,
    });

    const msgToken = encodeMessageCursor({
      createdAt: "2026-12-13T10:15:30Z",
      id: MSG_ID,
    });
    expect(decodeMessageCursor(msgToken)).toEqual({
      createdAt: "2026-12-13T10:15:30Z",
      id: MSG_ID,
    });

    const injected = Buffer.from(
      JSON.stringify({
        createdAt: '2026-12-13T10:00:00Z",id.neq."00000000-0000-0000-0000-000000000000',
        id: MSG_ID,
      }),
      "utf8"
    ).toString("base64url");
    expect(decodeMessageCursor(injected)).toBeNull();
    expect(decodeConversationCursor("not-valid-base64-json")).toBeNull();
  });
});

describe("Phase 4 Stage 2 Server-Side 16-Byte Magic-Byte Attachment Verification", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    resetMemoryRateLimits();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function makeMockSupabaseForVerify(existingRow: { id: string } | null = null) {
    mockFrom.mockImplementation((table: string) => {
      if (table === "message_attachments") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: existingRow,
                error: null,
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });
    return {
      from: mockFrom,
      storage: { from: mockStorageFrom },
    } as unknown as Parameters<typeof verifyUploadedMessageAttachment>[0]["supabase"];
  }

  it("verifies valid JPEG, PNG, and WebP 16-byte headers via Range request and returns server-derived metadata", async () => {
    const cases: Array<{
      ext: "jpg" | "png" | "webp";
      mime: "image/jpeg" | "image/png" | "image/webp";
      bytes: Uint8Array;
      size: number;
    }> = [
      { ext: "jpg", mime: "image/jpeg", bytes: JPEG_BYTES, size: 120_500 },
      { ext: "png", mime: "image/png", bytes: PNG_BYTES, size: 480_210 },
      { ext: "webp", mime: "image/webp", bytes: WEBP_BYTES, size: 95_000 },
    ];

    for (const c of cases) {
      const storagePath = validAttachmentPath(c.ext);
      const supabase = makeMockSupabaseForVerify(null);
      mockStorageCreateSignedUrl.mockResolvedValueOnce({
        data: {
          signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/message-attachments/${storagePath}?token=ok`,
        },
        error: null,
      });

      const fetchSpy = vi.fn().mockResolvedValueOnce(
        makeRangeResponse(c.bytes, c.size, 206)
      );
      globalThis.fetch = fetchSpy as unknown as typeof fetch;

      const result = await verifyUploadedMessageAttachment({
        supabase,
        conversationId: CONV_ID,
        uploaderId: USER_A,
        storagePath,
      });

      expect(result).toEqual({
        ok: true,
        value: {
          storagePath,
          detectedMime: c.mime,
          byteSize: c.size,
        },
      });
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining(SUPABASE_ORIGIN),
        expect.objectContaining({
          headers: { Range: "bytes=0-15" },
        })
      );
      expect(mockStorageRemove).not.toHaveBeenCalled();
    }
  });

  it("rejects spoofed HTML/PDF payloads and immediately deletes the invalid object from storage", async () => {
    for (const badBytes of [HTML_BYTES, PDF_BYTES]) {
      vi.clearAllMocks();
      const storagePath = validAttachmentPath("jpg");
      const supabase = makeMockSupabaseForVerify(null);
      mockStorageCreateSignedUrl.mockResolvedValueOnce({
        data: {
          signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/message-attachments/${storagePath}?token=bad`,
        },
        error: null,
      });
      mockStorageRemove.mockResolvedValueOnce({ data: [], error: null });
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce(makeRangeResponse(badBytes, 2048, 206)) as unknown as typeof fetch;

      const result = await verifyUploadedMessageAttachment({
        supabase,
        conversationId: CONV_ID,
        uploaderId: USER_A,
        storagePath,
      });

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.deletedInvalidObject).toBe(true);
      }
      expect(mockStorageFrom).toHaveBeenCalledWith(MESSAGE_ATTACHMENTS_BUCKET);
      expect(mockStorageRemove).toHaveBeenCalledWith([storagePath]);
    }
  });

  it("rejects extension/MIME mismatches (e.g., PNG bytes uploaded to .jpg path) and deletes the object", async () => {
    const storagePath = validAttachmentPath("jpg");
    const supabase = makeMockSupabaseForVerify(null);
    mockStorageCreateSignedUrl.mockResolvedValueOnce({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/message-attachments/${storagePath}?token=mismatch`,
      },
      error: null,
    });
    mockStorageRemove.mockResolvedValueOnce({ data: [], error: null });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(makeRangeResponse(PNG_BYTES, 4096, 206)) as unknown as typeof fetch;

    const result = await verifyUploadedMessageAttachment({
      supabase,
      conversationId: CONV_ID,
      uploaderId: USER_A,
      storagePath,
    });

    expect(result.ok).toBe(false);
    expect(mockStorageRemove).toHaveBeenCalledWith([storagePath]);
  });

  it("rejects objects exceeding 8 MB before buffering and deletes them from storage", async () => {
    const storagePath = validAttachmentPath("jpg");
    const supabase = makeMockSupabaseForVerify(null);
    mockStorageCreateSignedUrl.mockResolvedValueOnce({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/message-attachments/${storagePath}?token=big`,
      },
      error: null,
    });
    mockStorageRemove.mockResolvedValueOnce({ data: [], error: null });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        makeRangeResponse(JPEG_BYTES, MAX_MESSAGE_IMAGE_BYTES + 1, 206)
      ) as unknown as typeof fetch;

    const result = await verifyUploadedMessageAttachment({
      supabase,
      conversationId: CONV_ID,
      uploaderId: USER_A,
      storagePath,
    });

    expect(result.ok).toBe(false);
    expect(mockStorageRemove).toHaveBeenCalledWith([storagePath]);
  });

  it("blocks SSRF against untrusted signed URL origins and refuses to delete already-attached files", async () => {
    // 1. Untrusted origin
    const storagePath = validAttachmentPath("jpg");
    const supabase = makeMockSupabaseForVerify(null);
    mockStorageCreateSignedUrl.mockResolvedValueOnce({
      data: { signedUrl: "https://evil.attacker.invalid/secret" },
      error: null,
    });
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const ssrfResult = await verifyUploadedMessageAttachment({
      supabase,
      conversationId: CONV_ID,
      uploaderId: USER_A,
      storagePath,
    });
    expect(ssrfResult.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. Already-attached path reuse must NOT delete the legitimate object
    vi.clearAllMocks();
    const supabaseExisting = makeMockSupabaseForVerify({ id: ATT_ID });
    const reuseResult = await verifyUploadedMessageAttachment({
      supabase: supabaseExisting,
      conversationId: CONV_ID,
      uploaderId: USER_A,
      storagePath,
    });
    expect(reuseResult.ok).toBe(false);
    expect(mockStorageRemove).not.toHaveBeenCalled();

    // 3. Cross-user / path traversal rejected immediately
    const traversalResult = await verifyUploadedMessageAttachment({
      supabase: supabaseExisting,
      conversationId: CONV_ID,
      uploaderId: USER_A,
      storagePath: `${CONV_ID}/${USER_B}/msg-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg`,
    });
    expect(traversalResult.ok).toBe(false);
    expect(mockStorageRemove).not.toHaveBeenCalled();
  });
  it("L-1: deletes confirmed empty objects (416) but preserves valid uploads on transient 429/5xx errors, and supports 200 OK + storage.info() fallback", async () => {
    const storagePath = validAttachmentPath("png");

    // 1. HTTP 416 (empty 0-byte object) -> deleted immediately
    const supabase416 = makeMockSupabaseForVerify(null);
    mockStorageCreateSignedUrl.mockResolvedValueOnce({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/message-attachments/${storagePath}?token=empty`,
      },
      error: null,
    });
    mockStorageRemove.mockResolvedValueOnce({ data: [], error: null });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 416 })) as unknown as typeof fetch;

    const emptyRes = await verifyUploadedMessageAttachment({
      supabase: supabase416,
      conversationId: CONV_ID,
      uploaderId: USER_A,
      storagePath,
    });
    expect(emptyRes.ok).toBe(false);
    if (!emptyRes.ok) expect(emptyRes.deletedInvalidObject).toBe(true);
    expect(mockStorageRemove).toHaveBeenCalledWith([storagePath]);

    // 2. Transient 429 and 503 -> retryable error WITHOUT deleting the object
    for (const status of [429, 503]) {
      vi.clearAllMocks();
      const supabaseTransient = makeMockSupabaseForVerify(null);
      mockStorageCreateSignedUrl.mockResolvedValueOnce({
        data: {
          signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/message-attachments/${storagePath}?token=retry`,
        },
        error: null,
      });
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce(new Response("busy", { status })) as unknown as typeof fetch;

      const res = await verifyUploadedMessageAttachment({
        supabase: supabaseTransient,
        conversationId: CONV_ID,
        uploaderId: USER_A,
        storagePath,
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.deletedInvalidObject).toBe(false);
        expect(res.error).toMatch(/retry/i);
      }
      expect(mockStorageRemove).not.toHaveBeenCalled();
    }

    // 3. HTTP 200 OK without Content-Length falls back to storage.info()
    vi.clearAllMocks();
    const supabaseInfo = makeMockSupabaseForVerify(null);
    mockStorageCreateSignedUrl.mockResolvedValueOnce({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/message-attachments/${storagePath}?token=ok200`,
      },
      error: null,
    });
    mockStorageInfo.mockResolvedValueOnce({
      data: { size: 65_536 },
      error: null,
    });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(new Uint8Array(PNG_BYTES), { status: 200 })
      ) as unknown as typeof fetch;

    const okInfo = await verifyUploadedMessageAttachment({
      supabase: supabaseInfo,
      conversationId: CONV_ID,
      uploaderId: USER_A,
      storagePath,
    });
    expect(okInfo).toEqual({
      ok: true,
      value: {
        storagePath,
        detectedMime: "image/png",
        byteSize: 65_536,
      },
    });
    expect(mockStorageInfo).toHaveBeenCalledWith(storagePath);
  });

  it("L-1R: preserves upload on unknown size (HTTP 200 without Content-Length and failed storage.info) while deleting confirmed invalid sizes", async () => {
    const storagePath = validAttachmentPath("png");

    // 1. Unknown size (HTTP 200 without Content-Length + storage.info error) -> retryable, NOT deleted
    const supabaseUnknown = makeMockSupabaseForVerify(null);
    mockStorageCreateSignedUrl.mockResolvedValueOnce({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/message-attachments/${storagePath}?token=nosize`,
      },
      error: null,
    });
    mockStorageInfo.mockResolvedValueOnce({
      data: null,
      error: { message: "temporary info outage" },
    });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(new Uint8Array(PNG_BYTES), { status: 200 })
      ) as unknown as typeof fetch;

    const unknownRes = await verifyUploadedMessageAttachment({
      supabase: supabaseUnknown,
      conversationId: CONV_ID,
      uploaderId: USER_A,
      storagePath,
    });
    expect(unknownRes.ok).toBe(false);
    if (!unknownRes.ok) {
      expect(unknownRes.deletedInvalidObject).toBe(false);
      expect(unknownRes.error).toMatch(/retry/i);
    }
    expect(mockStorageRemove).not.toHaveBeenCalled();

    // 2. Confirmed invalid sizes (0 bytes and > 8 MB from storage.info) -> DELETED
    for (const invalidSize of [0, MAX_MESSAGE_IMAGE_BYTES + 1]) {
      vi.clearAllMocks();
      const supabaseInvalid = makeMockSupabaseForVerify(null);
      mockStorageCreateSignedUrl.mockResolvedValueOnce({
        data: {
          signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/message-attachments/${storagePath}?token=badsize`,
        },
        error: null,
      });
      mockStorageInfo.mockResolvedValueOnce({
        data: { size: invalidSize },
        error: null,
      });
      mockStorageRemove.mockResolvedValueOnce({ data: [], error: null });
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(new Uint8Array(PNG_BYTES), { status: 200 })
        ) as unknown as typeof fetch;

      const badRes = await verifyUploadedMessageAttachment({
        supabase: supabaseInvalid,
        conversationId: CONV_ID,
        uploaderId: USER_A,
        storagePath,
      });
      expect(badRes.ok).toBe(false);
      if (!badRes.ok) {
        expect(badRes.deletedInvalidObject).toBe(true);
      }
      expect(mockStorageRemove).toHaveBeenCalledWith([storagePath]);
    }
  });
});

describe("Phase 4 Stage 2 Messaging Server Actions & Queries", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    resetMemoryRateLimits();
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_A } } });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("rejects unauthenticated requests across messaging mutations", async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });

    const r1 = await getOrCreateDirectConversationAction({ targetUserId: USER_B });
    const r2 = await sendMessageAction({ conversationId: CONV_ID, body: "Hi" });
    const r3 = await editMessageAction({ messageId: MSG_ID, body: "Edited" });
    const r4 = await deleteMessageAction({ messageId: MSG_ID });
    const r5 = await markConversationReadAction({ conversationId: CONV_ID });

    for (const r of [r1, r2, r3, r4, r5]) {
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/sign in/i);
    }
  });

  it("getOrCreateDirectConversationAction blocks self-DM and returns unified anti-oracle errors on 42501", async () => {
    const selfRes = await getOrCreateDirectConversationAction({
      targetUserId: USER_A,
    });
    expect(selfRes.ok).toBe(false);
    expect(mockRpc).not.toHaveBeenCalled();

    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { code: "42501", message: "blocked or dm_policy restricted" },
    });
    const deniedRes = await getOrCreateDirectConversationAction({
      targetUserId: USER_B,
    });
    expect(deniedRes).toEqual({
      ok: false,
      error: "Cannot start a conversation with this user.",
    });

    mockRpc.mockResolvedValueOnce({ data: CONV_ID, error: null });
    const okRes = await getOrCreateDirectConversationAction({
      targetUserId: USER_B,
    });
    expect(okRes).toEqual({ ok: true, data: { conversationId: CONV_ID } });
    expect(mockRevalidatePath).toHaveBeenCalledWith("/messages");
    expect(mockRevalidatePath).toHaveBeenCalledWith(`/messages/${CONV_ID}`);
  });

  it("L-2: createMessageAttachmentUploadAction uses can_send_in_conversation RPC and enforces immutable upsert:false paths", async () => {
    // Denied when either participant is suspended or blocked (even if partner profile is hidden by RLS)
    mockRpc.mockResolvedValueOnce({ data: false, error: null });
    const deniedRes = await createMessageAttachmentUploadAction({
      conversationId: CONV_ID,
      mimeType: "image/png",
      byteSize: 512_000,
    });
    expect(deniedRes.ok).toBe(false);
    expect(mockStorageCreateSignedUploadUrl).not.toHaveBeenCalled();

    // Allowed when can_send_in_conversation returns true
    mockRpc.mockResolvedValueOnce({ data: true, error: null });
    mockStorageCreateSignedUploadUrl.mockImplementationOnce(
      async (storagePath: string) => ({
        data: {
          path: storagePath,
          signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/upload/sign/message-attachments/${storagePath}?token=tok`,
          token: "tok",
        },
        error: null,
      })
    );

    const res = await createMessageAttachmentUploadAction({
      conversationId: CONV_ID,
      mimeType: "image/png",
      byteSize: 512_000,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.storagePath).toMatch(
        new RegExp(`^${CONV_ID}/${USER_A}/msg-[0-9a-f-]+\\.png$`)
      );
      expect(res.data.maxBytes).toBe(MAX_MESSAGE_IMAGE_BYTES);
    }
    expect(mockRpc).toHaveBeenCalledWith("can_send_in_conversation", {
      p_conversation_id: CONV_ID,
    });
    expect(mockStorageCreateSignedUploadUrl).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^${CONV_ID}/${USER_A}/msg-`)),
      { upsert: false }
    );
  });

  it("M-1 & L-4: sendMessageAction cleans up ALL invalid attachments in a batch before RPC and uses atomic send_message_with_attachments RPC", async () => {
    // Part 1 (L-4): batch with TWO invalid uploads deletes BOTH objects and never calls RPC
    const badPath1 = validAttachmentPath("jpg", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1");
    const badPath2 = validAttachmentPath("png", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2");
    mockFrom.mockImplementation((table: string) => {
      if (table === "message_attachments") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    mockStorageCreateSignedUrl
      .mockResolvedValueOnce({
        data: {
          signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/message-attachments/${badPath1}?token=t1`,
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/message-attachments/${badPath2}?token=t2`,
        },
        error: null,
      });
    mockStorageRemove.mockResolvedValue({ data: [], error: null });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(makeRangeResponse(HTML_BYTES, 128, 206))
      .mockResolvedValueOnce(makeRangeResponse(PDF_BYTES, 256, 206)) as unknown as typeof fetch;

    const rejected = await sendMessageAction({
      conversationId: CONV_ID,
      senderId: USER_B, // Must be ignored!
      body: "Check these",
      attachments: [{ storagePath: badPath1 }, { storagePath: badPath2 }],
    });

    expect(rejected.ok).toBe(false);
    expect(mockStorageRemove).toHaveBeenCalledWith([badPath1]);
    expect(mockStorageRemove).toHaveBeenCalledWith([badPath2]);
    expect(mockRpc).not.toHaveBeenCalled();

    // Part 2 (M-1): valid PNG passes magic-byte check and invokes atomic RPC
    // (no separate messages.insert + message_attachments.insert + soft-delete rollback)
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_A } } });
    const goodPath = validAttachmentPath("png");
    const directMessageWriteSpy = vi.fn();

    mockFrom.mockImplementation((table: string) => {
      if (table === "message_attachments") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
            in: vi.fn().mockReturnValue({
              order: vi.fn().mockResolvedValue({
                data: [
                  {
                    id: ATT_ID,
                    message_id: MSG_ID,
                    conversation_id: CONV_ID,
                    uploader_id: USER_A,
                    storage_bucket: MESSAGE_ATTACHMENTS_BUCKET,
                    storage_path: goodPath,
                    mime_type: "image/png",
                    byte_size: 32_768,
                    width: 1200,
                    height: 800,
                    sort_order: 0,
                    created_at: "2026-12-13T10:00:00Z",
                  },
                ],
                error: null,
              }),
            }),
          }),
          insert: directMessageWriteSpy,
        };
      }
      if (table === "messages") {
        return {
          insert: directMessageWriteSpy,
          update: directMessageWriteSpy,
          delete: directMessageWriteSpy,
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    mockStorageCreateSignedUrl.mockResolvedValueOnce({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/message-attachments/${goodPath}?token=t3`,
      },
      error: null,
    });
    mockStorageCreateSignedUrls.mockResolvedValueOnce({
      data: [
        {
          path: goodPath,
          signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/message-attachments/${goodPath}?token=view`,
        },
      ],
      error: null,
    });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(makeRangeResponse(PNG_BYTES, 32_768, 206)) as unknown as typeof fetch;

    mockRpc.mockResolvedValueOnce({
      data: [
        {
          id: MSG_ID,
          conversation_id: CONV_ID,
          sender_id: USER_A,
          body: "Slide preview",
          has_attachment: true,
          pitch_id: null,
          edited_at: null,
          deleted_at: null,
          created_at: "2026-12-13T10:00:00Z",
          updated_at: "2026-12-13T10:00:00Z",
        },
      ],
      error: null,
    });

    const sent = await sendMessageAction({
      conversationId: CONV_ID,
      senderId: USER_B, // Spoof attempt ignored
      body: "Slide preview",
      attachments: [{ storagePath: goodPath, width: 1200, height: 800 }],
    });

    expect(sent.ok).toBe(true);
    expect(directMessageWriteSpy).not.toHaveBeenCalled();
    expect(mockRpc).toHaveBeenCalledWith("send_message_with_attachments", {
      p_conversation_id: CONV_ID,
      p_body: "Slide preview",
      p_pitch_id: null,
      p_attachments: [
        {
          storage_path: goodPath,
          mime_type: "image/png",
          byte_size: 32_768,
          width: 1200,
          height: 800,
        },
      ],
    });

    // Part 3 (M-1): if atomic RPC fails (e.g. duplicate storage_path 23505),
    // Postgres rolls back atomically; zero compensating UPDATE/DELETE issued
    mockStorageCreateSignedUrl.mockResolvedValueOnce({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/message-attachments/${goodPath}?token=t4`,
      },
      error: null,
    });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(makeRangeResponse(PNG_BYTES, 32_768, 206)) as unknown as typeof fetch;
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { code: "23505", message: "duplicate storage_path" },
    });

    const failedRpc = await sendMessageAction({
      conversationId: CONV_ID,
      body: "Retry",
      attachments: [{ storagePath: goodPath }],
    });
    expect(failedRpc.ok).toBe(false);
    expect(directMessageWriteSpy).not.toHaveBeenCalled();
  });

  it("editMessageAction and deleteMessageAction enforce soft-delete and remove detached storage files", async () => {
    // Edit own message
    const editUpdateSpy = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          is: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  id: MSG_ID,
                  conversation_id: CONV_ID,
                  sender_id: USER_A,
                  body: "Updated message body",
                  has_attachment: false,
                  pitch_id: null,
                  edited_at: "2026-12-13T10:05:00Z",
                  deleted_at: null,
                  created_at: "2026-12-13T10:00:00Z",
                  updated_at: "2026-12-13T10:05:00Z",
                },
                error: null,
              }),
            }),
          }),
        }),
      }),
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === "messages") return { update: editUpdateSpy };
      throw new Error(`Unexpected table ${table}`);
    });

    const editRes = await editMessageAction({
      messageId: MSG_ID,
      body: "Updated message body",
    });
    expect(editRes.ok).toBe(true);
    expect(editUpdateSpy).toHaveBeenCalledWith({ body: "Updated message body" });

    // Soft-delete own message with attachment cleanup
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_A } } });
    const ownedPath = validAttachmentPath("webp");
    const hardDeleteSpy = vi.fn();

    mockFrom.mockImplementation((table: string) => {
      if (table === "message_attachments") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({
                data: [{ storage_path: ownedPath, conversation_id: CONV_ID }],
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "messages") {
        return {
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                is: vi.fn().mockReturnValue({
                  select: vi.fn().mockReturnValue({
                    maybeSingle: vi.fn().mockResolvedValue({
                      data: {
                        id: MSG_ID,
                        conversation_id: CONV_ID,
                        deleted_at: "2026-12-13T10:06:00Z",
                      },
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          }),
          delete: hardDeleteSpy,
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });
    mockStorageRemove.mockResolvedValueOnce({ data: [], error: null });

    const delRes = await deleteMessageAction({ messageId: MSG_ID });
    expect(delRes.ok).toBe(true);
    expect(hardDeleteSpy).not.toHaveBeenCalled();
    expect(mockStorageRemove).toHaveBeenCalledWith([ownedPath]);
  });

  it("markConversationReadAction, updateConversationPreferencesAction, and cleanupOrphanMessageAttachmentsAction enforce least-privilege semantics", async () => {
    // 1. Mark read
    mockRpc.mockResolvedValueOnce({ data: 3, error: null });
    const readRes = await markConversationReadAction({ conversationId: CONV_ID });
    expect(readRes).toEqual({
      ok: true,
      data: { conversationId: CONV_ID, totalUnreadCount: 3 },
    });
    expect(mockRevalidatePath).toHaveBeenCalledWith("/notifications");

    // 2. Preferences update touches ONLY muted_until / archived_at
    const prefUpdateSpy = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: {
                conversation_id: CONV_ID,
                muted_until: "2026-12-14T10:00:00Z",
                archived_at: null,
              },
              error: null,
            }),
          }),
        }),
      }),
    });
    mockFrom.mockImplementationOnce(() => ({ update: prefUpdateSpy }));

    const prefRes = await updateConversationPreferencesAction({
      conversationId: CONV_ID,
      mutedUntil: "2026-12-14T10:00:00Z",
      archived: false,
    });
    expect(prefRes.ok).toBe(true);
    expect(prefUpdateSpy).toHaveBeenCalledWith({
      muted_until: "2026-12-14T10:00:00Z",
      archived_at: null,
    });

    // 3. Orphan cleanup refuses to delete attached or foreign objects
    const attachedPath = validAttachmentPath(
      "jpg",
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1"
    );
    const orphanPath = validAttachmentPath(
      "jpg",
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2"
    );
    const foreignPath = validAttachmentPath(
      "jpg",
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3",
      CONV_ID,
      USER_B
    );
    mockFrom.mockImplementationOnce(() => ({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          in: vi.fn().mockResolvedValue({
            data: [{ storage_path: attachedPath }],
            error: null,
          }),
        }),
      }),
    }));
    mockStorageRemove.mockResolvedValueOnce({ data: [], error: null });

    const cleanRes = await cleanupOrphanMessageAttachmentsAction({
      conversationId: CONV_ID,
      storagePaths: [attachedPath, orphanPath, foreignPath],
    });
    expect(cleanRes.ok).toBe(true);
    expect(mockStorageRemove).toHaveBeenCalledWith([orphanPath]);
  });

  it("getConversationMessages paginates via keyset cursor, signs attachments with short TTL, and scrubs deleted messages", async () => {
    const imgPath = validAttachmentPath("jpg");
    const pageRows = [
      {
        id: MSG_ID_2,
        conversation_id: CONV_ID,
        sender_id: USER_B,
        body: "Should be scrubbed",
        has_attachment: true,
        pitch_id: null,
        edited_at: null,
        deleted_at: "2026-12-13T10:05:00Z",
        created_at: "2026-12-13T10:02:00Z",
        updated_at: "2026-12-13T10:05:00Z",
      },
      {
        id: MSG_ID,
        conversation_id: CONV_ID,
        sender_id: USER_A,
        body: "Newer slide",
        has_attachment: true,
        pitch_id: null,
        edited_at: null,
        deleted_at: null,
        created_at: "2026-12-13T10:01:00Z",
        updated_at: "2026-12-13T10:01:00Z",
      },
      // Extra row triggers hasMore = true for limit = 2
      {
        id: "77777777-7777-4777-8777-777777777777",
        conversation_id: CONV_ID,
        sender_id: USER_A,
        body: "Older message",
        has_attachment: false,
        pitch_id: null,
        edited_at: null,
        deleted_at: null,
        created_at: "2026-12-13T10:00:00Z",
        updated_at: "2026-12-13T10:00:00Z",
      },
    ];

    mockFrom.mockImplementation((table: string) => {
      if (table === "messages") {
        const chain = {
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: pageRows, error: null }),
        };
        return { select: vi.fn().mockReturnValue(chain) };
      }
      if (table === "message_attachments") {
        return {
          select: vi.fn().mockReturnValue({
            in: vi.fn().mockReturnValue({
              order: vi.fn().mockResolvedValue({
                data: [
                  {
                    id: ATT_ID,
                    message_id: MSG_ID,
                    conversation_id: CONV_ID,
                    uploader_id: USER_A,
                    storage_bucket: MESSAGE_ATTACHMENTS_BUCKET,
                    storage_path: imgPath,
                    mime_type: "image/jpeg",
                    byte_size: 80_000,
                    width: 800,
                    height: 600,
                    sort_order: 0,
                    created_at: "2026-12-13T10:01:00Z",
                  },
                ],
                error: null,
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    mockStorageCreateSignedUrls.mockResolvedValueOnce({
      data: [
        {
          path: imgPath,
          signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/message-attachments/${imgPath}?token=short`,
        },
      ],
      error: null,
    });

    const page = await getConversationMessages(USER_A, CONV_ID, { limit: 2 });

    expect(page.schemaReady).toBe(true);
    expect(page.hasMore).toBe(true);
    // nextCursor points to the oldest message returned in this page (MSG_ID)
    expect(decodeMessageCursor(page.nextCursor)).toEqual({
      createdAt: "2026-12-13T10:01:00Z",
      id: MSG_ID,
    });
    // Returned items are sorted chronologically oldest -> newest
    expect(page.items.map((m) => m.id)).toEqual([MSG_ID, MSG_ID_2]);
    expect(page.items[0]?.attachments).toHaveLength(1);
    expect(page.items[0]?.attachments[0]?.signedUrl).toContain("token=short");
    // Soft-deleted message has scrubbed body & zero attachments
    expect(page.items[1]?.isDeleted).toBe(true);
    expect(page.items[1]?.body).toBe("");
    expect(page.items[1]?.attachments).toEqual([]);
    expect(mockStorageCreateSignedUrls).toHaveBeenCalledWith(
      [imgPath],
      MESSAGE_ATTACHMENT_SIGNED_URL_TTL_SECONDS
    );
  });

  it("getMyConversations hydrates partners in a single batch and falls back cleanly for private partner profiles", async () => {
    mockRpc.mockImplementation(async (fnName: string) => {
      if (fnName === "get_my_conversations") {
        return {
          data: [
            {
              conversation_id: CONV_ID,
              partner_id: USER_B,
              last_message_id: MSG_ID,
              last_message_at: "2026-12-13T10:02:00Z",
              last_message_preview: "Hello!",
              last_message_sender_id: USER_B,
              my_unread_count: 2,
              my_last_read_at: "2026-12-13T09:50:00Z",
              my_muted_until: null,
              partner_last_read_at: "2026-12-13T10:02:00Z",
              partner_last_read_message_id: MSG_ID,
              sort_at: "2026-12-13T10:02:00Z",
              created_at: "2026-12-13T09:00:00Z",
            },
          ],
          error: null,
        };
      }
      if (fnName === "get_unread_messages_count") {
        return { data: 2, error: null };
      }
      throw new Error(`Unexpected RPC ${fnName}`);
    });

    // Simulate partner switching profile to private (no profile row returned)
    mockFrom.mockImplementationOnce(() => ({
      select: vi.fn().mockReturnValue({
        in: vi.fn().mockResolvedValue({ data: [], error: null }),
      }),
    }));

    const result = await getMyConversations(USER_A, { limit: 20 });
    expect(result.schemaReady).toBe(true);
    expect(result.totalUnreadCount).toBe(2);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.partner.id).toBe(USER_B);
    expect(result.items[0]?.partner.fullName).toBe("Founder");
    expect(result.items[0]?.myUnreadCount).toBe(2);
  });

  it("L-2, L-4 & L-5: getConversationDetail reports suspended partner canSend=false accurately, and verifyUploadedMessageAttachmentAction blocks suspended users", async () => {
    // 1. getConversationDetail with partner hidden by profiles RLS (suspended): canSend MUST be false
    mockRpc.mockResolvedValueOnce({ data: false, error: null });
    mockFrom.mockImplementation((table: string) => {
      if (table === "conversations") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  id: CONV_ID,
                  direct_user_low: USER_A,
                  direct_user_high: USER_B,
                  created_at: "2026-12-13T09:00:00Z",
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "conversation_participants") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { unread_count: 1, muted_until: null, archived_at: null },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === "conversation_read_receipts") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({
              data: [
                {
                  user_id: USER_B,
                  last_read_at: "2026-12-13T09:30:00Z",
                  last_read_message_id: MSG_ID,
                },
              ],
              error: null,
            }),
          }),
        };
      }
      if (table === "profiles") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const detail = await getConversationDetail(USER_A, CONV_ID);
    expect(detail).not.toBeNull();
    expect(detail?.canSend).toBe(false);
    expect(detail?.partner.id).toBe(USER_B);
    expect(detail?.partnerLastReadMessageId).toBe(MSG_ID);

    // 2. getUnreadMessagesCount
    mockRpc.mockResolvedValueOnce({ data: 5, error: null });
    expect(await getUnreadMessagesCount(USER_A)).toBe(5);

    // 3. verifyUploadedMessageAttachmentAction rejects suspended user before signing preview URL
    const path1 = validAttachmentPath("jpg");
    mockRpc.mockResolvedValueOnce({ data: false, error: null });
    const suspendedVerify = await verifyUploadedMessageAttachmentAction({
      conversationId: CONV_ID,
      storagePath: path1,
    });
    expect(suspendedVerify.ok).toBe(false);
    expect(mockStorageCreateSignedUrl).not.toHaveBeenCalled();

    // 4. verifyUploadedMessageAttachmentAction succeeds for active user
    mockRpc.mockResolvedValueOnce({ data: true, error: null });
    mockFrom.mockImplementationOnce(() => ({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }),
      }),
    }));
    mockStorageCreateSignedUrl
      .mockResolvedValueOnce({
        data: {
          signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/message-attachments/${path1}?token=inspect`,
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/message-attachments/${path1}?token=preview`,
        },
        error: null,
      });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(makeRangeResponse(JPEG_BYTES, 54_321, 206)) as unknown as typeof fetch;

    const okVerify = await verifyUploadedMessageAttachmentAction({
      conversationId: CONV_ID,
      storagePath: path1,
    });
    expect(okVerify).toEqual({
      ok: true,
      data: {
        storagePath: path1,
        mimeType: "image/jpeg",
        byteSize: 54_321,
        signedUrl: expect.stringContaining("token=preview"),
      },
    });
  });

  it("M-3 & L-5: enforces user-scoped rate limits on markRead, preferences, orphan cleanup, and read/hydration actions", async () => {
    // 1. updateConversationPreferencesAction throttles after 30 calls/min
    mockFrom.mockImplementation(() => ({
      update: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  conversation_id: CONV_ID,
                  muted_until: null,
                  archived_at: null,
                },
                error: null,
              }),
            }),
          }),
        }),
      }),
    }));
    for (let i = 0; i < 30; i++) {
      const ok = await updateConversationPreferencesAction({
        conversationId: CONV_ID,
        archived: false,
      });
      expect(ok.ok).toBe(true);
    }
    const throttledPref = await updateConversationPreferencesAction({
      conversationId: CONV_ID,
      archived: false,
    });
    expect(throttledPref.ok).toBe(false);
    if (!throttledPref.ok) expect(throttledPref.error).toMatch(/too many/i);

    // 2. cleanupOrphanMessageAttachmentsAction throttles after 30 calls/5min
    for (let i = 0; i < 30; i++) {
      const ok = await cleanupOrphanMessageAttachmentsAction({
        conversationId: CONV_ID,
        storagePaths: [],
      });
      expect(ok.ok).toBe(true);
    }
    const throttledCleanup = await cleanupOrphanMessageAttachmentsAction({
      conversationId: CONV_ID,
      storagePaths: [],
    });
    expect(throttledCleanup.ok).toBe(false);

    // 3. markConversationReadAction throttles after 90 calls/min
    mockRpc.mockResolvedValue({ data: 0, error: null });
    for (let i = 0; i < 90; i++) {
      const ok = await markConversationReadAction({ conversationId: CONV_ID });
      expect(ok.ok).toBe(true);
    }
    const throttledRead = await markConversationReadAction({
      conversationId: CONV_ID,
    });
    expect(throttledRead.ok).toBe(false);

    // 4. loadMoreConversationsAction, loadMoreMessagesAction, getMessageWithAttachmentsAction execute & throttle
    mockRpc.mockResolvedValue({ data: [], error: null });
    mockFrom.mockImplementation(() => ({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
          order: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue({ data: [], error: null }),
            }),
          }),
        }),
      }),
    }));

    const convPage = await loadMoreConversationsAction({ limit: 10 });
    expect(convPage.ok).toBe(true);

    for (let i = 0; i < 120; i++) {
      const ok = await loadMoreMessagesAction({ conversationId: CONV_ID, limit: 10 });
      expect(ok.ok).toBe(true);
    }
    const throttledMsgs = await loadMoreMessagesAction({
      conversationId: CONV_ID,
      limit: 10,
    });
    expect(throttledMsgs.ok).toBe(false);

    for (let i = 0; i < 120; i++) {
      const ok = await getMessageWithAttachmentsAction({
        conversationId: CONV_ID,
        messageId: MSG_ID,
      });
      expect(ok.ok).toBe(true);
    }
    const throttledHydrate = await getMessageWithAttachmentsAction({
      conversationId: CONV_ID,
      messageId: MSG_ID,
    });
    expect(throttledHydrate.ok).toBe(false);
  });

  it("M-2R-B: notification dismissal updates local UI via deleteNotificationAction response and path revalidation without unfiltered Realtime DELETE", async () => {
    const eqRecipientSpy = vi.fn().mockResolvedValue({ error: null });
    const eqIdSpy = vi.fn().mockReturnValue({ eq: eqRecipientSpy });
    const deleteSpy = vi.fn().mockReturnValue({ eq: eqIdSpy });

    mockFrom.mockImplementationOnce((table: string) => {
      expect(table).toBe("notifications");
      return { delete: deleteSpy };
    });

    const res = await deleteNotificationAction(MSG_ID);
    expect(res).toEqual({ ok: true, data: null });
    expect(eqIdSpy).toHaveBeenCalledWith("id", MSG_ID);
    expect(eqRecipientSpy).toHaveBeenCalledWith("recipient_id", USER_A);
    expect(mockRevalidatePath).toHaveBeenCalledWith("/notifications");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/feed");
  });
});
