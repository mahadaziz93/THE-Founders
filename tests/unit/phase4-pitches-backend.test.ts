import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPitchSchema,
  decodePitchCursor,
  encodePitchCursor,
  grantPitchAccessSchema,
  isAllowedPitchAccessTransition,
  isAllowedPitchStatusTransition,
  preparePitchDocumentUploadSchema,
  respondPitchAccessSchema,
  sanitizeDocumentFileName,
  submitPitchInterestSchema,
  updatePitchSchema,
} from "@/features/pitches/schemas";
import {
  MAX_PITCH_DOCUMENT_BYTES,
  MAX_PITCH_DOCUMENTS,
  PITCH_DECKS_BUCKET,
  PITCH_DECK_SIGNED_URL_TTL_SECONDS,
} from "@/lib/supabase/storage";
import { resetMemoryRateLimits } from "@/lib/rate-limit";

const SUPABASE_ORIGIN = "https://example.supabase.co";

const mockGetUser = vi.fn();
const mockFrom = vi.fn();
const mockRpc = vi.fn();
const mockStorageCreateSignedUploadUrl = vi.fn();
const mockStorageCreateSignedUrl = vi.fn();
const mockStorageRemove = vi.fn();
const mockStorageInfo = vi.fn();
const mockStorageFrom = vi.fn(() => ({
  createSignedUploadUrl: mockStorageCreateSignedUploadUrl,
  createSignedUrl: mockStorageCreateSignedUrl,
  remove: mockStorageRemove,
  info: mockStorageInfo,
}));
const mockRevalidatePath = vi.fn();
const mockGetOrCreateDirectConversationAction = vi.fn();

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

vi.mock("@/features/messaging/actions", () => ({
  getOrCreateDirectConversationAction: (...args: unknown[]) =>
    mockGetOrCreateDirectConversationAction(...args),
}));

import {
  issueAuditedPitchDocumentDownloadUrl,
  verifyUploadedPitchDocument,
} from "@/features/pitches/attachments";
import {
  attachPitchDocumentAction,
  cleanupOrphanPitchDocumentsAction,
  contactPitchFounderAction,
  createPitchAction,
  createPitchDocumentUploadAction,
  deletePitchAction,
  deletePitchDocumentAction,
  discoverPitchesAction,
  getPitchDocumentDownloadUrlAction,
  grantPitchAccessAction,
  loadMoreMyPitchesAction,
  loadMoreSharedPitchesAction,
  requestPitchAccessAction,
  respondToPitchAccessAction,
  submitPitchInterestAction,
  updateOwnPitchInterestAction,
  updatePitchAction,
  updatePitchDocumentAction,
  updatePitchInterestStatusAction,
  updatePitchStatusAction,
  verifyUploadedPitchDocumentAction,
  withdrawPitchAccessRequestAction,
  withdrawPitchInterestAction,
} from "@/features/pitches/actions";
import {
  getDiscoverablePitches,
  getMyPitchAccessRequests,
  getMyPitchInterests,
  getMyPitches,
  getPitchAccessGrantsForFounder,
  getPitchDetail,
  getPitchInterestsForFounder,
  getSharedWithMePitches,
} from "@/features/pitches/queries";

const FOUNDER_ID = "11111111-1111-4111-8111-111111111111";
const INVESTOR_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_USER_ID = "33333333-3333-4333-8333-333333333333";
const PITCH_ID = "44444444-4444-4444-8444-444444444444";
const PITCH_ID_2 = "55555555-5555-4555-8555-555555555555";
const DOC_ID = "66666666-6666-4666-8666-666666666666";
const GRANT_ID = "77777777-7777-4777-8777-777777777777";
const INTEREST_ID = "88888888-8888-4888-8888-888888888888";
const CONV_ID = "99999999-9999-4999-8999-999999999999";

const PDF_BYTES = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<<>>");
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

const FUTURE_ISO = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
const PAST_ISO = new Date(Date.now() - 60 * 1000).toISOString();

function validDeckPath(
  ext: "pdf" | "jpg" | "png" | "webp" = "pdf",
  suffix = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  founderId = FOUNDER_ID,
  pitchId = PITCH_ID
) {
  return `${founderId}/${pitchId}/deck-${suffix}.${ext}`;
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

function samplePitchRow(overrides: Record<string, unknown> = {}) {
  return {
    id: PITCH_ID,
    founder_id: FOUNDER_ID,
    startup_name: "NovaGrid Energy",
    tagline: "Autonomous microgrid orchestration for industrial campuses",
    description:
      "NovaGrid reduces industrial peak electricity costs by 32% using predictive battery dispatch and real-time utility tariff arbitrage.",
    industry: "Climate Tech",
    stage: "seed",
    location: "San Francisco, CA",
    website_url: "https://novagrid.example.com",
    funding_seeking: true,
    funding_amount_min_usd: 1500000,
    funding_amount_max_usd: 3000000,
    funding_currency: "USD",
    funding_round_label: "Seed Round",
    use_of_funds: "Hardware pilot deployments and grid engineering hires.",
    traction_summary: "$420k ARR across 4 manufacturing facilities.",
    visibility: "public",
    deck_access_mode: "request_only",
    status: "active",
    interests_count: 3,
    documents_count: 1,
    deleted_at: null,
    created_at: "2026-12-13T10:00:00.000Z",
    updated_at: "2026-12-13T10:00:00.000Z",
    ...overrides,
  };
}

function sampleProfileRow(id = FOUNDER_ID, username = "elena") {
  return {
    id,
    username,
    full_name: "Elena Vance",
    headline: "CEO & Co-Founder at NovaGrid",
    avatar_path: null,
    primary_role: "founder",
    is_verified: true,
  };
}

type ProfileFixture = {
  id: string;
  suspended_until: string | null;
  account_visibility: "public" | "connections_only" | "private";
};

function makeProfilesTableMock(
  profilesById: Record<string, ProfileFixture | null>,
  options: { error?: { code: string; message: string } | null } = {}
) {
  return {
    select: vi.fn().mockReturnValue({
      eq: vi.fn((_col: string, id: string) => ({
        maybeSingle: vi.fn().mockResolvedValue({
          data: options.error ? null : (profilesById[id] ?? null),
          error: options.error ?? null,
        }),
      })),
      in: vi.fn().mockResolvedValue({
        data: Object.values(profilesById)
          .filter((p): p is ProfileFixture => Boolean(p))
          .map((p) => sampleProfileRow(p.id, `user_${p.id.slice(0, 4)}`)),
        error: null,
      }),
    }),
  };
}

const ACTIVE_PROFILES: Record<string, ProfileFixture> = {
  [FOUNDER_ID]: {
    id: FOUNDER_ID,
    suspended_until: null,
    account_visibility: "public",
  },
  [INVESTOR_ID]: {
    id: INVESTOR_ID,
    suspended_until: null,
    account_visibility: "public",
  },
  [OTHER_USER_ID]: {
    id: OTHER_USER_ID,
    suspended_until: null,
    account_visibility: "public",
  },
};

function routeTables(
  handlers: Record<string, () => unknown>,
  profilesById: Record<string, ProfileFixture | null> = ACTIVE_PROFILES
) {
  mockFrom.mockImplementation((table: string) => {
    if (handlers[table]) {
      return handlers[table]();
    }
    if (table === "profiles") {
      return makeProfilesTableMock(profilesById);
    }
    throw new Error(`Unexpected table ${table}`);
  });
}

describe("Phase 4 Stage 4 Pitch Vault Schemas, State Machines & Cursors", () => {
  it("validates pitch creation fields, URL protocols, funding bounds, and private deck gating", () => {
    expect(
      createPitchSchema.safeParse({
        startupName: "NovaGrid Energy",
        tagline: "Autonomous microgrid orchestration for campuses",
        description:
          "NovaGrid optimizes industrial energy storage with predictive dispatch and real-time tariff bidding.",
        industry: "Climate Tech",
        stage: "seed",
        websiteUrl: "https://novagrid.example.com",
        fundingSeeking: true,
        fundingAmountMinUsd: 1_000_000,
        fundingAmountMaxUsd: 2_500_000,
        visibility: "private",
        deckAccessMode: "request_only",
        status: "draft",
      }).success
    ).toBe(true);

    expect(
      createPitchSchema.safeParse({
        startupName: "NovaGrid",
        tagline: "Autonomous microgrid orchestration",
        description:
          "NovaGrid optimizes industrial energy storage with predictive dispatch.",
        industry: "Climate Tech",
        websiteUrl: "javascript:alert(1)",
      }).success
    ).toBe(false);

    expect(
      createPitchSchema.safeParse({
        startupName: "NovaGrid",
        tagline: "Autonomous microgrid orchestration",
        description:
          "NovaGrid optimizes industrial energy storage with predictive dispatch.",
        industry: "Climate Tech",
        fundingAmountMinUsd: 3_000_000,
        fundingAmountMaxUsd: 1_000_000,
      }).success
    ).toBe(false);

    expect(
      createPitchSchema.safeParse({
        startupName: "NovaGrid",
        tagline: "Autonomous microgrid orchestration",
        description:
          "NovaGrid optimizes industrial energy storage with predictive dispatch.",
        industry: "Climate Tech",
        visibility: "private",
        deckAccessMode: "open",
      }).success
    ).toBe(false);

    expect(
      createPitchSchema.safeParse({
        startupName: "NovaGrid",
        tagline: "Autonomous microgrid orchestration",
        description:
          "NovaGrid optimizes industrial energy storage with predictive dispatch.",
        industry: "Climate Tech",
        status: "archived",
      }).success
    ).toBe(false);
  });

  it("enforces allowed pitch status and access-grant transitions strictly", () => {
    expect(isAllowedPitchStatusTransition("draft", "active")).toBe(true);
    expect(isAllowedPitchStatusTransition("draft", "archived")).toBe(true);
    expect(isAllowedPitchStatusTransition("draft", "paused")).toBe(false);
    expect(isAllowedPitchStatusTransition("draft", "funded")).toBe(false);
    expect(isAllowedPitchStatusTransition("active", "draft")).toBe(false);
    expect(isAllowedPitchStatusTransition("active", "paused")).toBe(true);
    expect(isAllowedPitchStatusTransition("active", "funded")).toBe(true);
    expect(isAllowedPitchStatusTransition("active", "archived")).toBe(true);
    expect(isAllowedPitchStatusTransition("archived", "active")).toBe(true);
    expect(isAllowedPitchStatusTransition("archived", "draft")).toBe(false);
    expect(isAllowedPitchStatusTransition("active", "active")).toBe(false);

    // M-2: Access grant state machine
    expect(isAllowedPitchAccessTransition("pending", "approved")).toBe(true);
    expect(isAllowedPitchAccessTransition("pending", "declined")).toBe(true);
    expect(isAllowedPitchAccessTransition("pending", "revoked")).toBe(false);
    expect(isAllowedPitchAccessTransition("approved", "revoked")).toBe(true);
    expect(isAllowedPitchAccessTransition("approved", "approved")).toBe(true);
    expect(isAllowedPitchAccessTransition("approved", "declined")).toBe(false);
    expect(isAllowedPitchAccessTransition("declined", "approved")).toBe(true);
    expect(isAllowedPitchAccessTransition("declined", "revoked")).toBe(false);
    expect(isAllowedPitchAccessTransition("revoked", "approved")).toBe(true);
    expect(isAllowedPitchAccessTransition("revoked", "declined")).toBe(false);
  });

  it("enforces 15 MB pitch document size limit, allowed MIME types, and hardened filename sanitization (L-3)", () => {
    expect(
      preparePitchDocumentUploadSchema.safeParse({
        pitchId: PITCH_ID,
        mimeType: "application/pdf",
        byteSize: MAX_PITCH_DOCUMENT_BYTES,
      }).success
    ).toBe(true);

    expect(
      preparePitchDocumentUploadSchema.safeParse({
        pitchId: PITCH_ID,
        mimeType: "application/pdf",
        byteSize: MAX_PITCH_DOCUMENT_BYTES + 1,
      }).success
    ).toBe(false);

    expect(
      preparePitchDocumentUploadSchema.safeParse({
        pitchId: PITCH_ID,
        mimeType: "text/html",
        byteSize: 1024,
      }).success
    ).toBe(false);

    // L-3: strips path traversal, control chars, unsafe header punctuation, and rejects dot-only names
    expect(
      sanitizeDocumentFileName('../../secrets/Q4\u0000" ;<script>  Deck.pdf')
    ).toBe("Q4 script Deck.pdf");
    expect(sanitizeDocumentFileName("..")).toBe("");
    expect(sanitizeDocumentFileName(".")).toBe("");
    expect(sanitizeDocumentFileName("NovaGrid_Seed-Deck (v2).pdf")).toBe(
      "NovaGrid_Seed-Deck (v2).pdf"
    );
  });

  it("round-trips valid pitch cursors and rejects PostgREST filter injection", () => {
    const token = encodePitchCursor({
      createdAt: "2026-12-13T10:00:00.123456Z",
      id: PITCH_ID,
    });
    expect(decodePitchCursor(token)).toEqual({
      createdAt: "2026-12-13T10:00:00.123456Z",
      id: PITCH_ID,
    });

    const injected = Buffer.from(
      JSON.stringify({
        createdAt: '2026-12-13T10:00:00Z",visibility.eq.private',
        id: PITCH_ID,
      }),
      "utf8"
    ).toString("base64url");
    expect(decodePitchCursor(injected)).toBeNull();
    expect(decodePitchCursor("not-valid-base64-json")).toBeNull();
  });

  it("validates access grant expiration timestamps and interest message bounds", () => {
    expect(
      grantPitchAccessSchema.safeParse({
        pitchId: PITCH_ID,
        granteeId: INVESTOR_ID,
        expiresAt: FUTURE_ISO,
      }).success
    ).toBe(true);

    expect(
      grantPitchAccessSchema.safeParse({
        pitchId: PITCH_ID,
        granteeId: INVESTOR_ID,
        expiresAt: PAST_ISO,
      }).success
    ).toBe(false);

    expect(
      respondPitchAccessSchema.safeParse({
        grantId: GRANT_ID,
        decision: "revoked",
        expiresAt: FUTURE_ISO,
      }).success
    ).toBe(false);

    expect(
      submitPitchInterestSchema.safeParse({
        pitchId: PITCH_ID,
        interestType: "investor",
        message: "Too short",
      }).success
    ).toBe(false);

    expect(updatePitchSchema.safeParse({ pitchId: PITCH_ID }).success).toBe(
      false
    );
  });
});

describe("Phase 4 Stage 4 Pitch Document Verification & Audited Downloads", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    resetMemoryRateLimits();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function makeSupabaseStub() {
    return {
      from: mockFrom,
      rpc: mockRpc,
      storage: { from: mockStorageFrom },
    } as unknown as Parameters<typeof verifyUploadedPitchDocument>[0]["supabase"];
  }

  function stubUnattachedDocLookup() {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }),
      }),
    });
  }

  it("accepts valid PDF, JPEG, PNG, and WebP pitch documents under 15 MB with redirect:error and timeout signal (L-3)", async () => {
    const cases: Array<{
      ext: "pdf" | "jpg" | "png" | "webp";
      bytes: Uint8Array;
      mime: string;
      size: number;
    }> = [
      { ext: "pdf", bytes: PDF_BYTES, mime: "application/pdf", size: 4_500_000 },
      { ext: "jpg", bytes: JPEG_BYTES, mime: "image/jpeg", size: 320_000 },
      { ext: "png", bytes: PNG_BYTES, mime: "image/png", size: 512_000 },
      { ext: "webp", bytes: WEBP_BYTES, mime: "image/webp", size: 180_000 },
    ];

    for (const c of cases) {
      vi.clearAllMocks();
      stubUnattachedDocLookup();
      const storagePath = validDeckPath(c.ext);
      mockStorageCreateSignedUrl.mockResolvedValue({
        data: {
          signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/${PITCH_DECKS_BUCKET}/${storagePath}?token=abc`,
        },
        error: null,
      });

      const fetchSpy = vi
        .fn()
        .mockResolvedValue(makeRangeResponse(c.bytes, c.size, 206));
      globalThis.fetch = fetchSpy as unknown as typeof fetch;

      const result = await verifyUploadedPitchDocument({
        supabase: makeSupabaseStub(),
        founderId: FOUNDER_ID,
        pitchId: PITCH_ID,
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
          cache: "no-store",
          redirect: "error",
          signal: expect.any(AbortSignal),
        })
      );
      expect(mockStorageRemove).not.toHaveBeenCalled();
    }
  });

  it("supports HTTP 200 + storage.info() fallback for both valid and confirmed oversized files", async () => {
    const storagePath = validDeckPath("pdf");

    // 1. Valid size via storage.info()
    stubUnattachedDocLookup();
    mockStorageCreateSignedUrl.mockResolvedValue({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/${PITCH_DECKS_BUCKET}/${storagePath}?token=info-ok`,
      },
      error: null,
    });
    mockStorageInfo.mockResolvedValue({
      data: { size: 2_500_000 },
      error: null,
    });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(new Uint8Array(PDF_BYTES), { status: 200 })
      ) as unknown as typeof fetch;

    const validViaInfo = await verifyUploadedPitchDocument({
      supabase: makeSupabaseStub(),
      founderId: FOUNDER_ID,
      pitchId: PITCH_ID,
      storagePath,
    });
    expect(validViaInfo).toEqual({
      ok: true,
      value: {
        storagePath,
        detectedMime: "application/pdf",
        byteSize: 2_500_000,
      },
    });
    expect(mockStorageRemove).not.toHaveBeenCalled();

    // 2. Confirmed oversized via storage.info() -> deleted
    vi.clearAllMocks();
    stubUnattachedDocLookup();
    mockStorageCreateSignedUrl.mockResolvedValue({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/${PITCH_DECKS_BUCKET}/${storagePath}?token=info-big`,
      },
      error: null,
    });
    mockStorageInfo.mockResolvedValue({
      data: { size: MAX_PITCH_DOCUMENT_BYTES + 10 },
      error: null,
    });
    mockStorageRemove.mockResolvedValue({ data: [], error: null });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(new Uint8Array(PDF_BYTES), { status: 200 })
      ) as unknown as typeof fetch;

    const oversizedViaInfo = await verifyUploadedPitchDocument({
      supabase: makeSupabaseStub(),
      founderId: FOUNDER_ID,
      pitchId: PITCH_ID,
      storagePath,
    });
    expect(oversizedViaInfo.ok).toBe(false);
    if (!oversizedViaInfo.ok) {
      expect(oversizedViaInfo.deletedInvalidObject).toBe(true);
    }
    expect(mockStorageRemove).toHaveBeenCalledWith([storagePath]);
  });

  it("rejects and deletes spoofed HTML and extension-to-MIME mismatches", async () => {
    stubUnattachedDocLookup();
    const storagePath = validDeckPath("pdf");
    mockStorageCreateSignedUrl.mockResolvedValue({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/${PITCH_DECKS_BUCKET}/${storagePath}?token=spoof`,
      },
      error: null,
    });
    mockStorageRemove.mockResolvedValue({ data: [], error: null });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(makeRangeResponse(HTML_BYTES, 4096, 206)) as unknown as typeof fetch;

    const spoofed = await verifyUploadedPitchDocument({
      supabase: makeSupabaseStub(),
      founderId: FOUNDER_ID,
      pitchId: PITCH_ID,
      storagePath,
    });
    expect(spoofed.ok).toBe(false);
    if (!spoofed.ok) expect(spoofed.deletedInvalidObject).toBe(true);
    expect(mockStorageRemove).toHaveBeenCalledWith([storagePath]);

    // PNG bytes uploaded to .pdf path
    vi.clearAllMocks();
    stubUnattachedDocLookup();
    mockStorageCreateSignedUrl.mockResolvedValue({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/${PITCH_DECKS_BUCKET}/${storagePath}?token=mismatch`,
      },
      error: null,
    });
    mockStorageRemove.mockResolvedValue({ data: [], error: null });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(makeRangeResponse(PNG_BYTES, 2048, 206)) as unknown as typeof fetch;

    const mismatch = await verifyUploadedPitchDocument({
      supabase: makeSupabaseStub(),
      founderId: FOUNDER_ID,
      pitchId: PITCH_ID,
      storagePath,
    });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.deletedInvalidObject).toBe(true);
    expect(mockStorageRemove).toHaveBeenCalledWith([storagePath]);
  });

  it("rejects and deletes confirmed empty (416) and oversized (>15 MB) uploads", async () => {
    stubUnattachedDocLookup();
    const emptyPath = validDeckPath("pdf");
    mockStorageCreateSignedUrl.mockResolvedValue({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/${PITCH_DECKS_BUCKET}/${emptyPath}?token=empty`,
      },
      error: null,
    });
    mockStorageRemove.mockResolvedValue({ data: [], error: null });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 416 })) as unknown as typeof fetch;

    const emptyResult = await verifyUploadedPitchDocument({
      supabase: makeSupabaseStub(),
      founderId: FOUNDER_ID,
      pitchId: PITCH_ID,
      storagePath: emptyPath,
    });
    expect(emptyResult.ok).toBe(false);
    if (!emptyResult.ok) expect(emptyResult.deletedInvalidObject).toBe(true);
    expect(mockStorageRemove).toHaveBeenCalledWith([emptyPath]);

    vi.clearAllMocks();
    stubUnattachedDocLookup();
    const bigPath = validDeckPath("pdf");
    mockStorageCreateSignedUrl.mockResolvedValue({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/${PITCH_DECKS_BUCKET}/${bigPath}?token=big`,
      },
      error: null,
    });
    mockStorageRemove.mockResolvedValue({ data: [], error: null });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(
        makeRangeResponse(PDF_BYTES, MAX_PITCH_DOCUMENT_BYTES + 1, 206)
      ) as unknown as typeof fetch;

    const bigResult = await verifyUploadedPitchDocument({
      supabase: makeSupabaseStub(),
      founderId: FOUNDER_ID,
      pitchId: PITCH_ID,
      storagePath: bigPath,
    });
    expect(bigResult.ok).toBe(false);
    if (!bigResult.ok) expect(bigResult.deletedInvalidObject).toBe(true);
    expect(mockStorageRemove).toHaveBeenCalledWith([bigPath]);
  });

  it("preserves uploaded objects without deletion on 429, 503, unknown size, redirects, and timeouts (L-3)", async () => {
    const storagePath = validDeckPath("pdf");

    for (const status of [429, 503]) {
      vi.clearAllMocks();
      stubUnattachedDocLookup();
      mockStorageCreateSignedUrl.mockResolvedValue({
        data: {
          signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/${PITCH_DECKS_BUCKET}/${storagePath}?token=t-${status}`,
        },
        error: null,
      });
      globalThis.fetch = vi
        .fn()
        .mockResolvedValue(new Response(null, { status })) as unknown as typeof fetch;

      const res = await verifyUploadedPitchDocument({
        supabase: makeSupabaseStub(),
        founderId: FOUNDER_ID,
        pitchId: PITCH_ID,
        storagePath,
      });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.deletedInvalidObject).toBe(false);
      expect(mockStorageRemove).not.toHaveBeenCalled();
    }

    // Timeout error -> retryable, NO deletion
    vi.clearAllMocks();
    stubUnattachedDocLookup();
    mockStorageCreateSignedUrl.mockResolvedValue({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/${PITCH_DECKS_BUCKET}/${storagePath}?token=timeout`,
      },
      error: null,
    });
    const timeoutErr = new Error("The operation timed out");
    timeoutErr.name = "TimeoutError";
    globalThis.fetch = vi.fn().mockRejectedValue(timeoutErr) as unknown as typeof fetch;

    const timeoutRes = await verifyUploadedPitchDocument({
      supabase: makeSupabaseStub(),
      founderId: FOUNDER_ID,
      pitchId: PITCH_ID,
      storagePath,
    });
    expect(timeoutRes.ok).toBe(false);
    if (!timeoutRes.ok) {
      expect(timeoutRes.error).toContain("Timed out");
      expect(timeoutRes.deletedInvalidObject).toBe(false);
    }
    expect(mockStorageRemove).not.toHaveBeenCalled();

    // Redirect error (fetch rejects on redirect: "error") -> NO deletion
    vi.clearAllMocks();
    stubUnattachedDocLookup();
    mockStorageCreateSignedUrl.mockResolvedValue({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/${PITCH_DECKS_BUCKET}/${storagePath}?token=redir`,
      },
      error: null,
    });
    globalThis.fetch = vi
      .fn()
      .mockRejectedValue(new TypeError("redirect mode is set to error")) as unknown as typeof fetch;

    const redirRes = await verifyUploadedPitchDocument({
      supabase: makeSupabaseStub(),
      founderId: FOUNDER_ID,
      pitchId: PITCH_ID,
      storagePath,
    });
    expect(redirRes.ok).toBe(false);
    if (!redirRes.ok) expect(redirRes.deletedInvalidObject).toBe(false);
    expect(mockStorageRemove).not.toHaveBeenCalled();

    // Unknown size (200 without Content-Length and info() fails) -> NO deletion
    vi.clearAllMocks();
    stubUnattachedDocLookup();
    mockStorageCreateSignedUrl.mockResolvedValue({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/${PITCH_DECKS_BUCKET}/${storagePath}?token=nosize`,
      },
      error: null,
    });
    mockStorageInfo.mockResolvedValue({
      data: null,
      error: { message: "Temporary metadata outage" },
    });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(new Uint8Array(PDF_BYTES), { status: 200 })
      ) as unknown as typeof fetch;

    const resUnknown = await verifyUploadedPitchDocument({
      supabase: makeSupabaseStub(),
      founderId: FOUNDER_ID,
      pitchId: PITCH_ID,
      storagePath,
    });
    expect(resUnknown.ok).toBe(false);
    if (!resUnknown.ok) expect(resUnknown.deletedInvalidObject).toBe(false);
    expect(mockStorageRemove).not.toHaveBeenCalled();
  });

  it("rejects untrusted signed URL origins (SSRF) and already-attached paths without deletion", async () => {
    stubUnattachedDocLookup();
    const storagePath = validDeckPath("pdf");
    mockStorageCreateSignedUrl.mockResolvedValue({
      data: { signedUrl: "https://evil.attacker.example/ssrf" },
      error: null,
    });
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const ssrfResult = await verifyUploadedPitchDocument({
      supabase: makeSupabaseStub(),
      founderId: FOUNDER_ID,
      pitchId: PITCH_ID,
      storagePath,
    });
    expect(ssrfResult.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mockStorageRemove).not.toHaveBeenCalled();

    vi.clearAllMocks();
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi
            .fn()
            .mockResolvedValue({ data: { id: DOC_ID }, error: null }),
        }),
      }),
    });

    const dupResult = await verifyUploadedPitchDocument({
      supabase: makeSupabaseStub(),
      founderId: FOUNDER_ID,
      pitchId: PITCH_ID,
      storagePath,
    });
    expect(dupResult.ok).toBe(false);
    expect(mockStorageCreateSignedUrl).not.toHaveBeenCalled();
    expect(mockStorageRemove).not.toHaveBeenCalled();
  });

  it("denies signed download URL issuance when log_pitch_document_access rejects and mints 300s URL on approval", async () => {
    mockRpc.mockResolvedValue({ data: false, error: null });
    const denied = await issueAuditedPitchDocumentDownloadUrl({
      supabase: makeSupabaseStub(),
      viewerId: INVESTOR_ID,
      documentId: DOC_ID,
    });
    expect(denied.ok).toBe(false);
    expect(mockRpc).toHaveBeenCalledWith("log_pitch_document_access", {
      p_document_id: DOC_ID,
    });
    expect(mockFrom).not.toHaveBeenCalled();
    expect(mockStorageCreateSignedUrl).not.toHaveBeenCalled();

    vi.clearAllMocks();
    const storagePath = validDeckPath("pdf");
    mockRpc.mockResolvedValue({ data: true, error: null });
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({
            data: {
              id: DOC_ID,
              pitch_id: PITCH_ID,
              storage_path: storagePath,
              file_name: "NovaGrid-Seed-Deck.pdf",
              mime_type: "application/pdf",
            },
            error: null,
          }),
        }),
      }),
    });
    mockStorageCreateSignedUrl.mockResolvedValue({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/${PITCH_DECKS_BUCKET}/${storagePath}?token=ok`,
      },
      error: null,
    });

    const res = await issueAuditedPitchDocumentDownloadUrl({
      supabase: makeSupabaseStub(),
      viewerId: INVESTOR_ID,
      documentId: DOC_ID,
    });
    expect(res).toEqual({
      ok: true,
      value: {
        documentId: DOC_ID,
        pitchId: PITCH_ID,
        fileName: "NovaGrid-Seed-Deck.pdf",
        mimeType: "application/pdf",
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/${PITCH_DECKS_BUCKET}/${storagePath}?token=ok`,
        expiresInSeconds: PITCH_DECK_SIGNED_URL_TTL_SECONDS,
      },
    });
  });
});

describe("Phase 4 Stage 4 Auth, Suspension, Pitch Lifecycle, Documents, Access Grants & Interests", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    resetMemoryRateLimits();
    mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("blocks unauthenticated callers and suspended callers fail-closed across Pitch Vault actions (M-1)", async () => {
    // 1. Unauthenticated caller (user: null)
    mockGetUser.mockResolvedValue({ data: { user: null } });

    expect(
      (
        await createPitchAction({
          startupName: "NovaGrid",
          tagline: "Autonomous microgrid orchestration",
          description:
            "NovaGrid reduces industrial peak electricity costs using predictive battery dispatch.",
          industry: "Climate Tech",
        })
      ).ok
    ).toBe(false);
    expect(
      (await getPitchDocumentDownloadUrlAction({ documentId: DOC_ID })).ok
    ).toBe(false);
    expect(
      (await requestPitchAccessAction({ pitchId: PITCH_ID })).ok
    ).toBe(false);
    expect(
      (
        await submitPitchInterestAction({
          pitchId: PITCH_ID,
          message: "Interested in learning more about your seed round.",
        })
      ).ok
    ).toBe(false);
    expect(
      (await contactPitchFounderAction({ pitchId: PITCH_ID })).ok
    ).toBe(false);
    expect(mockFrom).not.toHaveBeenCalled();

    // 2. Suspended caller (suspended_until in the future) blocked across all actions
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
    routeTables(
      {},
      {
        [FOUNDER_ID]: {
          id: FOUNDER_ID,
          suspended_until: FUTURE_ISO,
          account_visibility: "public",
        },
      }
    );

    const suspendedChecks = await Promise.all([
      createPitchAction({
        startupName: "NovaGrid",
        tagline: "Autonomous microgrid orchestration",
        description:
          "NovaGrid reduces industrial peak electricity costs using predictive battery dispatch.",
        industry: "Climate Tech",
      }),
      updatePitchStatusAction({ pitchId: PITCH_ID, status: "active" }),
      deletePitchAction({ pitchId: PITCH_ID }),
      createPitchDocumentUploadAction({
        pitchId: PITCH_ID,
        mimeType: "application/pdf",
        byteSize: 1024,
      }),
      getPitchDocumentDownloadUrlAction({ documentId: DOC_ID }),
      requestPitchAccessAction({ pitchId: PITCH_ID }),
      grantPitchAccessAction({ pitchId: PITCH_ID, granteeId: INVESTOR_ID }),
      respondToPitchAccessAction({ grantId: GRANT_ID, decision: "approved" }),
      submitPitchInterestAction({
        pitchId: PITCH_ID,
        message: "Interested in learning more about your seed round.",
      }),
      contactPitchFounderAction({ pitchId: PITCH_ID }),
    ]);

    for (const res of suspendedChecks) {
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toContain("suspended");
      }
    }
    expect(mockRpc).not.toHaveBeenCalled();
    expect(mockGetOrCreateDirectConversationAction).not.toHaveBeenCalled();

    // 3. Profile lookup error fails closed
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
    mockFrom.mockReturnValue(
      makeProfilesTableMock(
        {},
        { error: { code: "500", message: "db outage" } }
      )
    );
    const failedLookup = await deletePitchAction({ pitchId: PITCH_ID });
    expect(failedLookup.ok).toBe(false);
  });

  it("derives founder_id strictly from session and ignores client-supplied founderId/counters", async () => {
    const insertSpy = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({
          data: { id: PITCH_ID, status: "draft" },
          error: null,
        }),
      }),
    });
    routeTables({ pitches: () => ({ insert: insertSpy }) });

    const res = await createPitchAction({
      founderId: OTHER_USER_ID,
      founder_id: OTHER_USER_ID,
      interests_count: 999,
      documents_count: 5,
      startupName: "NovaGrid Energy",
      tagline: "Autonomous microgrid orchestration for campuses",
      description:
        "NovaGrid reduces industrial peak electricity costs by 32% with predictive storage dispatch.",
      industry: "Climate Tech",
      stage: "seed",
      visibility: "private",
      deckAccessMode: "request_only",
      status: "draft",
    });

    expect(res.ok).toBe(true);
    const payload = insertSpy.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload.founder_id).toBe(FOUNDER_ID);
    expect(payload.deck_access_mode).toBe("request_only");
    expect(payload).not.toHaveProperty("id");
    expect(payload).not.toHaveProperty("interests_count");
    expect(payload).not.toHaveProperty("documents_count");
    expect(payload).not.toHaveProperty("deleted_at");
    expect(payload).not.toHaveProperty("created_at");
    expect(payload).not.toHaveProperty("updated_at");
  });

  it("blocks unauthorized updates, invalid transitions, private/open drift, and enforces optimistic status concurrency (L-2)", async () => {
    // 1. Non-owner update rejected
    mockGetUser.mockResolvedValue({ data: { user: { id: INVESTOR_ID } } });
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue({ data: null, error: null }),
              }),
            }),
          }),
        }),
      }),
    });
    expect(
      (
        await updatePitchAction({
          pitchId: PITCH_ID,
          tagline: "Tampered tagline by another user",
        })
      ).ok
    ).toBe(false);

    // 2. Owner attempting invalid transition active -> draft
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { id: PITCH_ID, status: "active" },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
    });
    const invalidTransition = await updatePitchStatusAction({
      pitchId: PITCH_ID,
      status: "draft",
    });
    expect(invalidTransition.ok).toBe(false);

    // 3. Optimistic concurrency: status update matches `.eq("status", existing.status)` and detects concurrent drift
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
    const statusMatchSpy = vi.fn().mockReturnValue({
      is: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }),
      }),
    });
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { id: PITCH_ID, status: "draft" },
                  error: null,
                }),
              }),
            }),
          }),
        }),
        update: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({ eq: statusMatchSpy }),
          }),
        }),
      }),
    });
    const concurrentStatus = await updatePitchStatusAction({
      pitchId: PITCH_ID,
      status: "active",
    });
    expect(concurrentStatus.ok).toBe(false);
    if (!concurrentStatus.ok) {
      expect(concurrentStatus.error).toContain("concurrently");
    }
    expect(statusMatchSpy).toHaveBeenCalledWith("status", "draft");

    // 4. Existing private pitch rejects deckAccessMode: "open"
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: {
                    id: PITCH_ID,
                    founder_id: FOUNDER_ID,
                    visibility: "private",
                    deck_access_mode: "request_only",
                    status: "active",
                    funding_amount_min_usd: 500_000,
                    funding_amount_max_usd: 1_500_000,
                    deleted_at: null,
                  },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
    });
    expect(
      (await updatePitchAction({ pitchId: PITCH_ID, deckAccessMode: "open" }))
        .ok
    ).toBe(false);
  });

  it("H-1 & L-2: soft-deletes pitches with count:exact and NO .select(), checks doc lookup errors, and handles 0-row / storage cleanup failures safely", async () => {
    const ownedPath = validDeckPath("pdf");
    const foreignPath = validDeckPath(
      "pdf",
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      OTHER_USER_ID
    );

    // 1. Happy path: uses `{ count: "exact" }`, NEVER chains `.select()` on soft-delete UPDATE
    const deleteSpy = vi.fn();
    const selectAfterUpdateSpy = vi.fn();
    const updateSpy = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          is: vi.fn().mockResolvedValue({ error: null, count: 1 }),
          select: selectAfterUpdateSpy,
        }),
      }),
    });

    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue({ data: { id: PITCH_ID }, error: null }),
              }),
            }),
          }),
        }),
        update: updateSpy,
        delete: deleteSpy,
      }),
      pitch_documents: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({
              data: [{ storage_path: ownedPath }, { storage_path: foreignPath }],
              error: null,
            }),
          }),
        }),
      }),
    });
    mockStorageRemove.mockResolvedValue({
      data: null,
      error: { message: "transient storage remove error" },
    });

    const res = await deletePitchAction({ pitchId: PITCH_ID });
    expect(res.ok).toBe(true);
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(selectAfterUpdateSpy).not.toHaveBeenCalled();
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ deleted_at: expect.any(String) }),
      { count: "exact" }
    );
    expect(mockStorageRemove).toHaveBeenCalledWith([ownedPath]);

    // 2. pitch_documents lookup failure aborts BEFORE soft-delete & storage cleanup
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
    const updateAbortedSpy = vi.fn();
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue({ data: { id: PITCH_ID }, error: null }),
              }),
            }),
          }),
        }),
        update: updateAbortedSpy,
      }),
      pitch_documents: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({
              data: null,
              error: { code: "500", message: "db error" },
            }),
          }),
        }),
      }),
    });
    const docLookupFail = await deletePitchAction({ pitchId: PITCH_ID });
    expect(docLookupFail.ok).toBe(false);
    expect(updateAbortedSpy).not.toHaveBeenCalled();
    expect(mockStorageRemove).not.toHaveBeenCalled();

    // 3. Soft-delete count === 0 returns failure and does NOT delete Storage files
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue({ data: { id: PITCH_ID }, error: null }),
              }),
            }),
          }),
        }),
        update: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockResolvedValue({ error: null, count: 0 }),
            }),
          }),
        }),
      }),
      pitch_documents: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({
              data: [{ storage_path: ownedPath }],
              error: null,
            }),
          }),
        }),
      }),
    });
    const zeroCountRes = await deletePitchAction({ pitchId: PITCH_ID });
    expect(zeroCountRes.ok).toBe(false);
    expect(mockStorageRemove).not.toHaveBeenCalled();
  });

  it("issues immutable signed upload URLs (`upsert: false`), enforces 5-doc cap, and verifies uploaded docs via action", async () => {
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue({ data: { id: PITCH_ID }, error: null }),
              }),
            }),
          }),
        }),
      }),
      pitch_documents: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValue({ count: 2, error: null }),
        }),
      }),
    });
    mockStorageCreateSignedUploadUrl.mockResolvedValue({
      data: {
        token: "upload-token",
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/upload/sign/${PITCH_DECKS_BUCKET}/x`,
      },
      error: null,
    });

    const prepared = await createPitchDocumentUploadAction({
      pitchId: PITCH_ID,
      mimeType: "application/pdf",
      byteSize: 2_000_000,
    });
    expect(prepared.ok).toBe(true);
    expect(mockStorageCreateSignedUploadUrl).toHaveBeenCalledWith(
      expect.stringMatching(/\.pdf$/),
      { upsert: false }
    );

    // verifyUploadedPitchDocumentAction happy path
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
    const deckPath = validDeckPath("pdf");
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue({ data: { id: PITCH_ID }, error: null }),
              }),
            }),
          }),
        }),
      }),
      pitch_documents: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
        }),
      }),
    });
    mockStorageCreateSignedUrl.mockResolvedValue({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/${PITCH_DECKS_BUCKET}/${deckPath}?token=ok`,
      },
      error: null,
    });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(
        makeRangeResponse(PDF_BYTES, 123_456, 206)
      ) as unknown as typeof fetch;

    const verifyActionRes = await verifyUploadedPitchDocumentAction({
      pitchId: PITCH_ID,
      storagePath: deckPath,
    });
    expect(verifyActionRes).toEqual({
      ok: true,
      data: {
        pitchId: PITCH_ID,
        storagePath: deckPath,
        mimeType: "application/pdf",
        byteSize: 123_456,
      },
    });

    // At 5-document cap -> rejected before signing
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue({ data: { id: PITCH_ID }, error: null }),
              }),
            }),
          }),
        }),
      }),
      pitch_documents: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi
            .fn()
            .mockResolvedValue({ count: MAX_PITCH_DOCUMENTS, error: null }),
        }),
      }),
    });
    const overCap = await createPitchDocumentUploadAction({
      pitchId: PITCH_ID,
      mimeType: "application/pdf",
      byteSize: 500_000,
    });
    expect(overCap.ok).toBe(false);
    expect(mockStorageCreateSignedUploadUrl).not.toHaveBeenCalled();
  });

  it("L-1: attachPitchDocumentAction happy path, sort-order collision retry, duplicate storage_path, 23514 cap, and invalid upload rejection", async () => {
    const storagePath = validDeckPath("pdf");

    // 1. Happy path + sort-order collision retry (slot 1 collides -> retries with slot 2)
    const insertedPayloads: Array<Record<string, unknown>> = [];
    let docSelectCount = 0;
    let docInsertCount = 0;
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue({ data: { id: PITCH_ID }, error: null }),
              }),
            }),
          }),
        }),
      }),
      pitch_documents: () => ({
        select: vi.fn((cols: string) => {
          if (cols === "sort_order") {
            docSelectCount += 1;
            return {
              eq: vi.fn().mockResolvedValue({
                data:
                  docSelectCount === 1
                    ? [{ sort_order: 0 }]
                    : [{ sort_order: 0 }, { sort_order: 1 }],
                error: null,
              }),
            };
          }
          return {
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          };
        }),
        insert: vi.fn((payload: Record<string, unknown>) => {
          insertedPayloads.push(payload);
          docInsertCount += 1;
          return {
            select: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue(
                docInsertCount === 1
                  ? {
                      data: null,
                      error: {
                        code: "23505",
                        message:
                          'duplicate key value violates unique constraint "uq_pitch_docs_pitch_order"',
                      },
                    }
                  : {
                      data: {
                        id: DOC_ID,
                        pitch_id: PITCH_ID,
                        uploader_id: FOUNDER_ID,
                        title: "Seed Deck",
                        file_name: "Seed-Deck.pdf",
                        storage_bucket: PITCH_DECKS_BUCKET,
                        storage_path: storagePath,
                        mime_type: "application/pdf",
                        byte_size: 409_600,
                        sort_order: 2,
                        created_at: "2026-12-13T10:00:00.000Z",
                      },
                      error: null,
                    }
              ),
            }),
          };
        }),
      }),
    });
    mockStorageCreateSignedUrl.mockResolvedValue({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/${PITCH_DECKS_BUCKET}/${storagePath}?token=ok`,
      },
      error: null,
    });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(
        makeRangeResponse(PDF_BYTES, 409_600, 206)
      ) as unknown as typeof fetch;

    const retried = await attachPitchDocumentAction({
      pitchId: PITCH_ID,
      storagePath,
      title: "Seed Deck",
      fileName: "../Seed-Deck.pdf",
    });
    expect(retried.ok).toBe(true);
    expect(insertedPayloads).toHaveLength(2);
    expect(insertedPayloads[0]?.sort_order).toBe(1);
    expect(insertedPayloads[1]?.sort_order).toBe(2);
    expect(insertedPayloads[1]?.mime_type).toBe("application/pdf");
    expect(insertedPayloads[1]?.byte_size).toBe(409_600);
    expect(insertedPayloads[1]?.file_name).toBe("Seed-Deck.pdf");

    // 2. Duplicate storage_path 23505 does NOT retry
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
    const dupPathInsertSpy = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({
          data: null,
          error: {
            code: "23505",
            message:
              'duplicate key value violates unique constraint "pitch_documents_storage_path_key"',
          },
        }),
      }),
    });
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue({ data: { id: PITCH_ID }, error: null }),
              }),
            }),
          }),
        }),
      }),
      pitch_documents: () => ({
        select: vi.fn((cols: string) =>
          cols === "sort_order"
            ? { eq: vi.fn().mockResolvedValue({ data: [], error: null }) }
            : {
                eq: vi.fn().mockReturnValue({
                  maybeSingle: vi
                    .fn()
                    .mockResolvedValue({ data: null, error: null }),
                }),
              }
        ),
        insert: dupPathInsertSpy,
      }),
    });
    mockStorageCreateSignedUrl.mockResolvedValue({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/${PITCH_DECKS_BUCKET}/${storagePath}?token=ok`,
      },
      error: null,
    });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(
        makeRangeResponse(PDF_BYTES, 409_600, 206)
      ) as unknown as typeof fetch;

    const dupPathRes = await attachPitchDocumentAction({
      pitchId: PITCH_ID,
      storagePath,
      title: "Seed Deck",
      fileName: "Seed-Deck.pdf",
    });
    expect(dupPathRes.ok).toBe(false);
    if (!dupPathRes.ok) {
      expect(dupPathRes.error).toContain("already attached");
    }
    expect(dupPathInsertSpy).toHaveBeenCalledTimes(1);

    // 3. DB trigger 23514 cap returns clear max-documents error
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue({ data: { id: PITCH_ID }, error: null }),
              }),
            }),
          }),
        }),
      }),
      pitch_documents: () => ({
        select: vi.fn((cols: string) =>
          cols === "sort_order"
            ? { eq: vi.fn().mockResolvedValue({ data: [], error: null }) }
            : {
                eq: vi.fn().mockReturnValue({
                  maybeSingle: vi
                    .fn()
                    .mockResolvedValue({ data: null, error: null }),
                }),
              }
        ),
        insert: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: null,
              error: {
                code: "23514",
                message: "A pitch can include at most 5 documents",
              },
            }),
          }),
        }),
      }),
    });
    mockStorageCreateSignedUrl.mockResolvedValue({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/${PITCH_DECKS_BUCKET}/${storagePath}?token=ok`,
      },
      error: null,
    });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(
        makeRangeResponse(PDF_BYTES, 409_600, 206)
      ) as unknown as typeof fetch;

    const capErr = await attachPitchDocumentAction({
      pitchId: PITCH_ID,
      storagePath,
      title: "Sixth Deck",
      fileName: "Sixth.pdf",
    });
    expect(capErr.ok).toBe(false);
    if (!capErr.ok) {
      expect(capErr.error).toContain("at most 5 documents");
    }

    // 4. Invalid upload is deleted and never inserted
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
    const blockedInsertSpy = vi.fn();
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue({ data: { id: PITCH_ID }, error: null }),
              }),
            }),
          }),
        }),
      }),
      pitch_documents: () => ({
        select: vi.fn((cols: string) =>
          cols === "sort_order"
            ? { eq: vi.fn().mockResolvedValue({ data: [], error: null }) }
            : {
                eq: vi.fn().mockReturnValue({
                  maybeSingle: vi
                    .fn()
                    .mockResolvedValue({ data: null, error: null }),
                }),
              }
        ),
        insert: blockedInsertSpy,
      }),
    });
    mockStorageCreateSignedUrl.mockResolvedValue({
      data: {
        signedUrl: `${SUPABASE_ORIGIN}/storage/v1/object/sign/${PITCH_DECKS_BUCKET}/${storagePath}?token=bad`,
      },
      error: null,
    });
    mockStorageRemove.mockResolvedValue({ data: [], error: null });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(makeRangeResponse(HTML_BYTES, 1024, 206)) as unknown as typeof fetch;

    const invalidAttach = await attachPitchDocumentAction({
      pitchId: PITCH_ID,
      storagePath,
      title: "Seed Deck",
      fileName: "Seed-Deck.pdf",
    });
    expect(invalidAttach.ok).toBe(false);
    expect(blockedInsertSpy).not.toHaveBeenCalled();
    expect(mockStorageRemove).toHaveBeenCalledWith([storagePath]);
  });

  it("deletes pitch document DB row first and skips already-attached files during orphan cleanup", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: INVESTOR_ID } } });
    routeTables({
      pitch_documents: () => ({
        delete: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              select: vi.fn().mockReturnValue({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue({ data: null, error: null }),
              }),
            }),
          }),
        }),
      }),
    });
    expect((await deletePitchDocumentAction({ documentId: DOC_ID })).ok).toBe(
      false
    );
    expect(mockStorageRemove).not.toHaveBeenCalled();

    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
    const attachedPath = validDeckPath(
      "pdf",
      "11111111-1111-4111-8111-111111111111"
    );
    const orphanPath = validDeckPath(
      "pdf",
      "22222222-2222-4222-8222-222222222222"
    );
    const foreignPath = validDeckPath(
      "pdf",
      "33333333-3333-4333-8333-333333333333",
      OTHER_USER_ID
    );
    routeTables({
      pitch_documents: () => ({
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockResolvedValue({
            data: [{ storage_path: attachedPath }],
            error: null,
          }),
        }),
      }),
    });
    mockStorageRemove.mockResolvedValue({ data: [], error: null });

    const cleanup = await cleanupOrphanPitchDocumentsAction({
      pitchId: PITCH_ID,
      storagePaths: [attachedPath, orphanPath, foreignPath],
    });
    expect(cleanup).toEqual({ ok: true, data: { removedCount: 1 } });
    expect(mockStorageRemove).toHaveBeenCalledWith([orphanPath]);

    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
    const docUpdateSpy = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: {
                id: DOC_ID,
                pitch_id: PITCH_ID,
                uploader_id: FOUNDER_ID,
                title: "Q4 Investor Deck",
                file_name: "deck.pdf",
                storage_bucket: PITCH_DECKS_BUCKET,
                storage_path: attachedPath,
                mime_type: "application/pdf",
                byte_size: 2048,
                sort_order: 1,
                created_at: "2026-12-13T10:00:00.000Z",
              },
              error: null,
            }),
          }),
        }),
      }),
    });
    routeTables({ pitch_documents: () => ({ update: docUpdateSpy }) });

    const docUpdate = await updatePitchDocumentAction({
      documentId: DOC_ID,
      title: "Q4 Investor Deck",
      sortOrder: 1,
    });
    expect(docUpdate.ok).toBe(true);
    expect(docUpdateSpy).toHaveBeenCalledWith({
      title: "Q4 Investor Deck",
      sort_order: 1,
    });
  });

  it("M-1, M-2 & M-3: enforces grantee suspension & social visibility, explicit grant transitions, optimistic concurrency, lookup error fail-closed, and 23505 insert races", async () => {
    // 1. M-3: grantPitchAccessAction fails closed when existing-grant lookup errors (NEVER falls through to INSERT)
    const insertShouldNotRun = vi.fn();
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { id: PITCH_ID, status: "active" },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
      pitch_access_grants: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: null,
                error: { code: "500", message: "lookup failed" },
              }),
            }),
          }),
        }),
        insert: insertShouldNotRun,
      }),
    });
    const lookupFailed = await grantPitchAccessAction({
      pitchId: PITCH_ID,
      granteeId: INVESTOR_ID,
    });
    expect(lookupFailed.ok).toBe(false);
    expect(insertShouldNotRun).not.toHaveBeenCalled();

    // 2. M-3: grantPitchAccessAction handles 23505 unique insert race cleanly
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { id: PITCH_ID, status: "active" },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
      pitch_access_grants: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi
                .fn()
                .mockResolvedValue({ data: null, error: null }),
            }),
          }),
        }),
        insert: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: null,
              error: { code: "23505", message: "duplicate key" },
            }),
          }),
        }),
      }),
    });
    const raceInsert = await grantPitchAccessAction({
      pitchId: PITCH_ID,
      granteeId: INVESTOR_ID,
    });
    expect(raceInsert.ok).toBe(false);
    if (!raceInsert.ok) {
      expect(raceInsert.error).toContain("already exists");
    }

    // 3. M-1: suspended grantee or private/non-connected connections_only profile blocked on grant/approval
    for (const badProfiles of [
      // Suspended grantee
      {
        [FOUNDER_ID]: {
          id: FOUNDER_ID,
          suspended_until: null,
          account_visibility: "public" as const,
        },
        [INVESTOR_ID]: {
          id: INVESTOR_ID,
          suspended_until: FUTURE_ISO,
          account_visibility: "public" as const,
        },
      },
      // Private grantee (even if moderator could read profile)
      {
        [FOUNDER_ID]: {
          id: FOUNDER_ID,
          suspended_until: null,
          account_visibility: "public" as const,
        },
        [INVESTOR_ID]: {
          id: INVESTOR_ID,
          suspended_until: null,
          account_visibility: "private" as const,
        },
      },
      // Non-connected connections_only founder
      {
        [FOUNDER_ID]: {
          id: FOUNDER_ID,
          suspended_until: null,
          account_visibility: "connections_only" as const,
        },
        [INVESTOR_ID]: {
          id: INVESTOR_ID,
          suspended_until: null,
          account_visibility: "public" as const,
        },
      },
    ]) {
      vi.clearAllMocks();
      mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
      const updateNotCalled = vi.fn();
      routeTables(
        {
          pitches: () => ({
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  is: vi.fn().mockReturnValue({
                    maybeSingle: vi.fn().mockResolvedValue({
                      data: {
                        id: PITCH_ID,
                        founder_id: FOUNDER_ID,
                        status: "active",
                      },
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          }),
          pitch_access_grants: () => ({
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: {
                    id: GRANT_ID,
                    pitch_id: PITCH_ID,
                    grantee_id: INVESTOR_ID,
                    status: "pending",
                  },
                  error: null,
                }),
              }),
            }),
            update: updateNotCalled,
          }),
          connections: () => ({
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                or: vi.fn().mockReturnValue({
                  maybeSingle: vi
                    .fn()
                    .mockResolvedValue({ data: null, error: null }),
                }),
              }),
            }),
          }),
        },
        badProfiles
      );

      const deniedApprove = await respondToPitchAccessAction({
        grantId: GRANT_ID,
        decision: "approved",
      });
      expect(deniedApprove.ok).toBe(false);
      expect(updateNotCalled).not.toHaveBeenCalled();
    }

    // 4. M-2: approved -> declined & pending -> revoked are strictly forbidden
    for (const [currentStatus, forbiddenDecision] of [
      ["approved", "declined"],
      ["pending", "revoked"],
      ["declined", "revoked"],
      ["revoked", "declined"],
    ] as const) {
      vi.clearAllMocks();
      mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
      const badTransitionUpdate = vi.fn();
      routeTables({
        pitch_access_grants: () => ({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  id: GRANT_ID,
                  pitch_id: PITCH_ID,
                  grantee_id: INVESTOR_ID,
                  status: currentStatus,
                },
                error: null,
              }),
            }),
          }),
          update: badTransitionUpdate,
        }),
        pitches: () => ({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                is: vi.fn().mockReturnValue({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: {
                      id: PITCH_ID,
                      founder_id: FOUNDER_ID,
                      status: "active",
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        }),
      });
      const rejected = await respondToPitchAccessAction({
        grantId: GRANT_ID,
        decision: forbiddenDecision,
      });
      expect(rejected.ok).toBe(false);
      expect(badTransitionUpdate).not.toHaveBeenCalled();
    }

    // 5. M-2: valid approved -> revoked uses optimistic concurrency `.eq("status", "approved")` and detects concurrent changes
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
    const statusEqSpy = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      }),
    });
    routeTables({
      pitch_access_grants: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: {
                id: GRANT_ID,
                pitch_id: PITCH_ID,
                grantee_id: INVESTOR_ID,
                status: "approved",
              },
              error: null,
            }),
          }),
        }),
        update: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({ eq: statusEqSpy }),
        }),
      }),
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: {
                    id: PITCH_ID,
                    founder_id: FOUNDER_ID,
                    status: "active",
                  },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
    });
    const concurrentRevoke = await respondToPitchAccessAction({
      grantId: GRANT_ID,
      decision: "revoked",
    });
    expect(concurrentRevoke.ok).toBe(false);
    if (!concurrentRevoke.ok) {
      expect(concurrentRevoke.error).toContain("concurrently");
    }
    expect(statusEqSpy).toHaveBeenCalledWith("status", "approved");

    // 6. Valid re-approval (`revoked -> approved`) succeeds when grantee is active and socially connected
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
    routeTables(
      {
        pitch_access_grants: () => ({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  id: GRANT_ID,
                  pitch_id: PITCH_ID,
                  grantee_id: INVESTOR_ID,
                  status: "revoked",
                },
                error: null,
              }),
            }),
          }),
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                select: vi.fn().mockReturnValue({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: {
                      id: GRANT_ID,
                      pitch_id: PITCH_ID,
                      grantee_id: INVESTOR_ID,
                      status: "approved",
                      request_note: null,
                      granted_by: FOUNDER_ID,
                      responded_at: "2026-12-13T10:00:00.000Z",
                      expires_at: FUTURE_ISO,
                      created_at: "2026-12-13T09:00:00.000Z",
                      updated_at: "2026-12-13T10:00:00.000Z",
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        }),
        pitches: () => ({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                is: vi.fn().mockReturnValue({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: {
                      id: PITCH_ID,
                      founder_id: FOUNDER_ID,
                      status: "active",
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        }),
        connections: () => ({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              or: vi.fn().mockReturnValue({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue({ data: { id: "conn-1" }, error: null }),
              }),
            }),
          }),
        }),
      },
      {
        [FOUNDER_ID]: {
          id: FOUNDER_ID,
          suspended_until: null,
          account_visibility: "connections_only",
        },
        [INVESTOR_ID]: {
          id: INVESTOR_ID,
          suspended_until: null,
          account_visibility: "public",
        },
      }
    );
    const reapproved = await respondToPitchAccessAction({
      grantId: GRANT_ID,
      decision: "approved",
      expiresAt: FUTURE_ISO,
    });
    expect(reapproved.ok).toBe(true);
    if (reapproved.ok) {
      expect(reapproved.data.grant.status).toBe("approved");
      expect(reapproved.data.grant.isActiveApproval).toBe(true);
    }
  });

  it("enforces pitch access request anti-oracle errors, duplicate prevention, and requester-only pending withdrawal", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: INVESTOR_ID } } });
    const insertSpy = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({
          data: null,
          error: { code: "23505", message: "duplicate key" },
        }),
      }),
    });
    routeTables({ pitch_access_grants: () => ({ insert: insertSpy }) });

    const dupRequest = await requestPitchAccessAction({
      pitchId: PITCH_ID,
      granteeId: OTHER_USER_ID,
      status: "approved",
      requestNote: "Interested in leading your Seed round.",
    });
    expect(dupRequest.ok).toBe(false);
    expect(insertSpy).toHaveBeenCalledWith({
      pitch_id: PITCH_ID,
      grantee_id: INVESTOR_ID,
      status: "pending",
      request_note: "Interested in leading your Seed round.",
    });

    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: INVESTOR_ID } } });
    routeTables({
      pitch_access_grants: () => ({
        insert: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: null,
              error: { code: "42501", message: "Unauthorized" },
            }),
          }),
        }),
      }),
    });
    expect(await requestPitchAccessAction({ pitchId: PITCH_ID })).toEqual({
      ok: false,
      error: "Cannot request access to this pitch.",
    });

    // Withdrawal scoped strictly to grantee_id = auth.uid() AND status = 'pending'
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: INVESTOR_ID } } });
    const eqStatusSpy = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        maybeSingle: vi.fn().mockResolvedValue({
          data: { id: GRANT_ID, pitch_id: PITCH_ID },
          error: null,
        }),
      }),
    });
    const eqGranteeSpy = vi.fn().mockReturnValue({ eq: eqStatusSpy });
    const eqIdSpy = vi.fn().mockReturnValue({ eq: eqGranteeSpy });
    routeTables({
      pitch_access_grants: () => ({
        delete: vi.fn().mockReturnValue({ eq: eqIdSpy }),
      }),
    });
    const withdrawn = await withdrawPitchAccessRequestAction({
      grantId: GRANT_ID,
    });
    expect(withdrawn.ok).toBe(true);
    expect(eqIdSpy).toHaveBeenCalledWith("id", GRANT_ID);
    expect(eqGranteeSpy).toHaveBeenCalledWith("grantee_id", INVESTOR_ID);
    expect(eqStatusSpy).toHaveBeenCalledWith("status", "pending");
  });

  it("enforces pitch interest column grants (omits status on INSERT), duplicate protection, and founder-only status updates", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: INVESTOR_ID } } });
    const interestInsertSpy = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({
          data: {
            id: INTEREST_ID,
            pitch_id: PITCH_ID,
            interested_user_id: INVESTOR_ID,
            interest_type: "investor",
            message:
              "We invest in Seed climate infrastructure across North America.",
            status: "new",
            conversation_id: null,
            created_at: "2026-12-13T10:00:00.000Z",
            updated_at: "2026-12-13T10:00:00.000Z",
          },
          error: null,
        }),
      }),
    });
    routeTables({ pitch_interests: () => ({ insert: interestInsertSpy }) });

    const created = await submitPitchInterestAction({
      pitchId: PITCH_ID,
      interestedUserId: OTHER_USER_ID,
      status: "reviewed",
      interestType: "investor",
      message: "We invest in Seed climate infrastructure across North America.",
    });
    expect(created.ok).toBe(true);
    const payload = interestInsertSpy.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(payload.interested_user_id).toBe(INVESTOR_ID);
    expect(payload).not.toHaveProperty("status");
    expect(mockFrom).not.toHaveBeenCalledWith("notifications");

    // Duplicate 23505
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: INVESTOR_ID } } });
    routeTables({
      pitch_interests: () => ({
        insert: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: null,
              error: { code: "23505", message: "duplicate key" },
            }),
          }),
        }),
      }),
    });
    const dupInterest = await submitPitchInterestAction({
      pitchId: PITCH_ID,
      interestType: "investor",
      message: "Following up with a duplicate interest submission.",
    });
    expect(dupInterest.ok).toBe(false);

    // Interested user update only touches message/interest_type
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: INVESTOR_ID } } });
    const ownUpdateSpy = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: {
                id: INTEREST_ID,
                pitch_id: PITCH_ID,
                interested_user_id: INVESTOR_ID,
                interest_type: "advisor",
                message: "Updated note offering go-to-market advisory support.",
                status: "new",
                conversation_id: null,
                created_at: "2026-12-13T10:00:00.000Z",
                updated_at: "2026-12-13T10:05:00.000Z",
              },
              error: null,
            }),
          }),
        }),
      }),
    });
    routeTables({ pitch_interests: () => ({ update: ownUpdateSpy }) });
    const ownUpdate = await updateOwnPitchInterestAction({
      interestId: INTEREST_ID,
      interestType: "advisor",
      message: "Updated note offering go-to-market advisory support.",
    });
    expect(ownUpdate.ok).toBe(true);
    expect(ownUpdateSpy).toHaveBeenCalledWith({
      interest_type: "advisor",
      message: "Updated note offering go-to-market advisory support.",
    });

    // Non-founder cannot update inquiry status
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: INVESTOR_ID } } });
    routeTables({
      pitch_interests: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: { id: INTEREST_ID, pitch_id: PITCH_ID },
              error: null,
            }),
          }),
        }),
      }),
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue({ data: null, error: null }),
              }),
            }),
          }),
        }),
      }),
    });
    expect(
      (
        await updatePitchInterestStatusAction({
          interestId: INTEREST_ID,
          status: "reviewed",
        })
      ).ok
    ).toBe(false);

    // Withdraw own interest scoped strictly to interested_user_id = auth.uid()
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: INVESTOR_ID } } });
    const withdrawUserSpy = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        maybeSingle: vi.fn().mockResolvedValue({
          data: { id: INTEREST_ID, pitch_id: PITCH_ID },
          error: null,
        }),
      }),
    });
    routeTables({
      pitch_interests: () => ({
        delete: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({ eq: withdrawUserSpy }),
        }),
      }),
    });
    const withdrawRes = await withdrawPitchInterestAction({
      interestId: INTEREST_ID,
    });
    expect(withdrawRes.ok).toBe(true);
    expect(withdrawUserSpy).toHaveBeenCalledWith(
      "interested_user_id",
      INVESTOR_ID
    );
  });

  it("contacts pitch founder via Stage 2 getOrCreateDirectConversationAction and respects visibility & DM policies", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: INVESTOR_ID } } });
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            is: vi.fn().mockReturnValue({
              maybeSingle: vi
                .fn()
                .mockResolvedValue({ data: null, error: null }),
            }),
          }),
        }),
      }),
    });
    expect(await contactPitchFounderAction({ pitchId: PITCH_ID })).toEqual({
      ok: false,
      error: "Cannot start a conversation with this founder.",
    });
    expect(mockGetOrCreateDirectConversationAction).not.toHaveBeenCalled();

    // Self-contact blocked
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: FOUNDER_ID } } });
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            is: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { id: PITCH_ID, founder_id: FOUNDER_ID },
                error: null,
              }),
            }),
          }),
        }),
      }),
    });
    expect((await contactPitchFounderAction({ pitchId: PITCH_ID })).ok).toBe(
      false
    );
    expect(mockGetOrCreateDirectConversationAction).not.toHaveBeenCalled();

    // DM policy denial propagated cleanly
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: INVESTOR_ID } } });
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            is: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { id: PITCH_ID, founder_id: FOUNDER_ID },
                error: null,
              }),
            }),
          }),
        }),
      }),
    });
    mockGetOrCreateDirectConversationAction.mockResolvedValue({
      ok: false,
      error: "Cannot start a conversation with this user.",
    });
    expect(await contactPitchFounderAction({ pitchId: PITCH_ID })).toEqual({
      ok: false,
      error: "Cannot start a conversation with this user.",
    });

    // Allowed contact links conversation_id onto existing pitch_interests row
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: INVESTOR_ID } } });
    const linkUpdateSpy = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          is: vi.fn().mockResolvedValue({ error: null }),
        }),
      }),
    });
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            is: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { id: PITCH_ID, founder_id: FOUNDER_ID },
                error: null,
              }),
            }),
          }),
        }),
      }),
      pitch_interests: () => ({ update: linkUpdateSpy }),
    });
    mockGetOrCreateDirectConversationAction.mockResolvedValue({
      ok: true,
      data: { conversationId: CONV_ID },
    });
    expect(await contactPitchFounderAction({ pitchId: PITCH_ID })).toEqual({
      ok: true,
      data: {
        conversationId: CONV_ID,
        founderId: FOUNDER_ID,
        pitchId: PITCH_ID,
      },
    });
    expect(linkUpdateSpy).toHaveBeenCalledWith({ conversation_id: CONV_ID });
  });

  it("L-4: genuinely enforces user-scoped rate limits on pitch creation, access requests, downloads, and founder contact", async () => {
    // 1. Pitch creation (15 / hr)
    routeTables({
      pitches: () => ({
        insert: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: { id: PITCH_ID, status: "draft" },
              error: null,
            }),
          }),
        }),
      }),
    });
    const validCreateInput = {
      startupName: "NovaGrid Energy",
      tagline: "Autonomous microgrid orchestration for campuses",
      description:
        "NovaGrid reduces industrial peak electricity costs by 32% with predictive battery dispatch.",
      industry: "Climate Tech",
    };
    for (let i = 0; i < 15; i += 1) {
      expect((await createPitchAction(validCreateInput)).ok).toBe(true);
    }
    expect((await createPitchAction(validCreateInput)).ok).toBe(false);
    // Independent bucket for different user
    mockGetUser.mockResolvedValue({ data: { user: { id: OTHER_USER_ID } } });
    expect((await createPitchAction(validCreateInput)).ok).toBe(true);

    // 2. Access requests (20 / 5 min)
    vi.clearAllMocks();
    resetMemoryRateLimits();
    mockGetUser.mockResolvedValue({ data: { user: { id: INVESTOR_ID } } });
    const reqInsertSpy = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({
          data: null,
          error: { code: "42501", message: "denied" },
        }),
      }),
    });
    routeTables({ pitch_access_grants: () => ({ insert: reqInsertSpy }) });
    for (let i = 0; i < 20; i += 1) {
      await requestPitchAccessAction({ pitchId: PITCH_ID });
    }
    const reqThrottled = await requestPitchAccessAction({ pitchId: PITCH_ID });
    expect(reqThrottled.ok).toBe(false);
    if (!reqThrottled.ok) {
      expect(reqThrottled.error).toContain("Too many pitch access");
    }
    expect(reqInsertSpy).toHaveBeenCalledTimes(20);

    // 3. Downloads (60 / 5 min)
    vi.clearAllMocks();
    resetMemoryRateLimits();
    mockGetUser.mockResolvedValue({ data: { user: { id: INVESTOR_ID } } });
    routeTables({});
    mockRpc.mockResolvedValue({ data: false, error: null });
    for (let i = 0; i < 60; i += 1) {
      await getPitchDocumentDownloadUrlAction({ documentId: DOC_ID });
    }
    const dlThrottled = await getPitchDocumentDownloadUrlAction({
      documentId: DOC_ID,
    });
    expect(dlThrottled.ok).toBe(false);
    expect(mockRpc).toHaveBeenCalledTimes(60);

    // 4. Founder contact (20 / 5 min)
    vi.clearAllMocks();
    resetMemoryRateLimits();
    mockGetUser.mockResolvedValue({ data: { user: { id: INVESTOR_ID } } });
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            is: vi.fn().mockReturnValue({
              maybeSingle: vi
                .fn()
                .mockResolvedValue({ data: null, error: null }),
            }),
          }),
        }),
      }),
    });
    for (let i = 0; i < 20; i += 1) {
      await contactPitchFounderAction({ pitchId: PITCH_ID });
    }
    const contactThrottled = await contactPitchFounderAction({
      pitchId: PITCH_ID,
    });
    expect(contactThrottled.ok).toBe(false);
    if (!contactThrottled.ok) {
      expect(contactThrottled.error).toContain("Too many founder contact");
    }
  });
});

describe("Phase 4 Stage 4 Pitch Queries, Privacy Boundaries & Notification Contract", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMemoryRateLimits();
    mockGetUser.mockResolvedValue({ data: { user: { id: INVESTOR_ID } } });
  });

  it("paginates discoverable pitches, my pitches, and shared pitches via RPC & read actions", async () => {
    const row1 = samplePitchRow({
      id: PITCH_ID,
      created_at: "2026-12-13T12:00:00.000Z",
    });
    const row2 = samplePitchRow({
      id: PITCH_ID_2,
      created_at: "2026-12-13T11:00:00.000Z",
    });
    mockRpc.mockResolvedValue({ data: [row1, row2], error: null });
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            is: vi.fn().mockReturnValue({
              order: vi.fn().mockReturnValue({
                order: vi.fn().mockReturnValue({
                  limit: vi
                    .fn()
                    .mockResolvedValue({ data: [row1], error: null }),
                }),
              }),
            }),
          }),
        }),
      }),
      pitch_access_grants: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ data: [], error: null }),
          }),
        }),
      }),
    });

    const page = await getDiscoverablePitches(INVESTOR_ID, {
      search: "microgrid",
      stage: "seed",
      limit: 1,
    });
    expect(page.items).toHaveLength(1);
    expect(page.hasMore).toBe(true);
    expect(decodePitchCursor(page.nextCursor)).toEqual({
      createdAt: "2026-12-13T12:00:00.000Z",
      id: PITCH_ID,
    });

    expect((await discoverPitchesAction({ limit: 1 })).ok).toBe(true);
    expect((await loadMoreMyPitchesAction({ limit: 5 })).ok).toBe(true);
    expect((await loadMoreSharedPitchesAction({ limit: 5 })).ok).toBe(true);
  });

  it("hides storagePath from non-owners in getPitchDetail, computes canDownloadDocuments accurately, and never pre-signs deck URLs", async () => {
    const docRow = {
      id: DOC_ID,
      pitch_id: PITCH_ID,
      uploader_id: FOUNDER_ID,
      title: "Seed Deck",
      file_name: "seed-deck.pdf",
      storage_bucket: PITCH_DECKS_BUCKET,
      storage_path: validDeckPath("pdf"),
      mime_type: "application/pdf",
      byte_size: 1_500_000,
      sort_order: 0,
      created_at: "2026-12-13T10:00:00.000Z",
    };

    const stubDetailTables = (grantRow: Record<string, unknown> | null) =>
      routeTables({
        pitches: () => ({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: samplePitchRow({ deck_access_mode: "request_only" }),
                  error: null,
                }),
              }),
            }),
          }),
        }),
        pitch_documents: () => ({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              order: vi.fn().mockReturnValue({
                order: vi
                  .fn()
                  .mockResolvedValue({ data: [docRow], error: null }),
              }),
            }),
          }),
        }),
        pitch_access_grants: () => ({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue({ data: grantRow, error: null }),
              }),
            }),
          }),
        }),
        pitch_interests: () => ({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue({ data: null, error: null }),
              }),
            }),
          }),
        }),
      });

    // Non-owner with expired grant: canDownloadDocuments === false AND storagePath === null
    stubDetailTables({
      id: GRANT_ID,
      pitch_id: PITCH_ID,
      grantee_id: INVESTOR_ID,
      status: "approved",
      request_note: null,
      granted_by: FOUNDER_ID,
      responded_at: "2026-12-13T09:00:00.000Z",
      expires_at: PAST_ISO,
      created_at: "2026-12-13T08:00:00.000Z",
      updated_at: "2026-12-13T09:00:00.000Z",
    });
    const expiredDetail = await getPitchDetail(INVESTOR_ID, PITCH_ID);
    expect(expiredDetail.pitch?.canDownloadDocuments).toBe(false);
    expect(expiredDetail.pitch?.documents[0]?.storagePath).toBeNull();
    expect(mockStorageCreateSignedUrl).not.toHaveBeenCalled();

    // Owner view receives storagePath and canDownloadDocuments === true
    stubDetailTables(null);
    const ownerDetail = await getPitchDetail(FOUNDER_ID, PITCH_ID);
    expect(ownerDetail.pitch?.canDownloadDocuments).toBe(true);
    expect(ownerDetail.pitch?.documents[0]?.storagePath).toBe(
      docRow.storage_path
    );

    // Founder-only queries fail closed for non-founders
    vi.clearAllMocks();
    routeTables({
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue({ data: null, error: null }),
              }),
            }),
          }),
        }),
      }),
    });
    expect(await getPitchAccessGrantsForFounder(INVESTOR_ID, PITCH_ID)).toEqual(
      { schemaReady: true, authorized: false, items: [] }
    );
    expect(await getPitchInterestsForFounder(INVESTOR_ID, PITCH_ID)).toEqual({
      schemaReady: true,
      authorized: false,
      items: [],
    });
  });

  it("filters expired grants in getSharedWithMePitches and hydrates my requests & interests safely", async () => {
    routeTables({
      pitch_access_grants: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({
              data: [
                {
                  pitch_id: PITCH_ID,
                  status: "approved",
                  expires_at: PAST_ISO,
                },
              ],
              error: null,
            }),
          }),
        }),
      }),
    });
    expect(await getSharedWithMePitches(INVESTOR_ID)).toEqual({
      schemaReady: true,
      items: [],
      hasMore: false,
      nextCursor: null,
    });
    expect((await getMyPitches(FOUNDER_ID, { cursor: "invalid" })).items).toEqual(
      []
    );

    vi.clearAllMocks();
    routeTables({
      pitch_access_grants: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
              order: vi.fn().mockResolvedValue({
                data: [
                  {
                    id: GRANT_ID,
                    pitch_id: PITCH_ID,
                    grantee_id: INVESTOR_ID,
                    status: "pending",
                    request_note: "Please share your deck",
                    granted_by: null,
                    responded_at: null,
                    expires_at: null,
                    created_at: "2026-12-13T10:00:00.000Z",
                    updated_at: "2026-12-13T10:00:00.000Z",
                  },
                ],
                error: null,
              }),
            }),
          }),
        }),
      }),
      pitch_interests: () => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
              order: vi.fn().mockResolvedValue({
                data: [
                  {
                    id: INTEREST_ID,
                    pitch_id: PITCH_ID,
                    interested_user_id: INVESTOR_ID,
                    interest_type: "investor",
                    message: "Interested in leading your Seed round.",
                    status: "new",
                    conversation_id: null,
                    created_at: "2026-12-13T10:00:00.000Z",
                    updated_at: "2026-12-13T10:00:00.000Z",
                  },
                ],
                error: null,
              }),
            }),
          }),
        }),
      }),
      pitches: () => ({
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            is: vi.fn().mockResolvedValue({ data: [], error: null }),
          }),
        }),
      }),
    });

    const myRequests = await getMyPitchAccessRequests(INVESTOR_ID);
    expect(myRequests.items).toHaveLength(1);
    expect(myRequests.items[0]?.pitch).toBeNull();

    const myInterests = await getMyPitchInterests(INVESTOR_ID);
    expect(myInterests.items).toHaveLength(1);
    expect(myInterests.items[0]?.pitch).toBeNull();
  });

  it("matches migration 0012 trigger-driven pitch notification contract (no duplicate app-side inserts)", () => {
    const pitchMigrationSql = readFileSync(
      path.join(
        process.cwd(),
        "supabase/migrations/202612130012_phase4_pitch_vault_schema.sql"
      ),
      "utf8"
    );
    const pitchActionsSource = readFileSync(
      path.join(process.cwd(), "src/features/pitches/actions.ts"),
      "utf8"
    );

    expect(pitchMigrationSql).toContain("'pitch_access_request'");
    expect(pitchMigrationSql).toContain("'pitch_access_granted'");
    expect(pitchMigrationSql).toContain("'pitch_interest'");
    expect(pitchMigrationSql).toContain("NEW.status = 'revoked'");
    expect(pitchMigrationSql).toContain("DELETE FROM public.notifications");
    expect(pitchActionsSource).not.toContain('.from("notifications")');
    expect(pitchActionsSource).toContain("getOrCreateDirectConversationAction");
  });
});
