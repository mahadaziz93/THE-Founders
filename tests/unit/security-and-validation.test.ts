import { describe, expect, it, beforeEach, afterEach } from "vitest";
import {
  onboardingSchema,
  resetPasswordSchema,
  signUpSchema,
} from "@/features/auth/schemas";
import {
  educationSchema,
  evaluateSecurityChecklist,
  experienceSchema,
  toSkillSlug,
  updateProfileSchema,
} from "@/features/profiles/schemas";
import {
  connectionIdSchema,
  decodeFollowListCursor,
  encodeFollowListCursor,
  followActionSchema,
  loadMoreFollowListSchema,
  loadMoreSuggestionsSchema,
  sendConnectionRequestSchema,
} from "@/features/network/schemas";
import {
  decodeNotificationCursor,
  encodeNotificationCursor,
  loadMoreNotificationsSchema,
} from "@/features/notifications/schemas";
import { getPublicEnv, isSupabaseConfigured } from "@/lib/env";
import {
  isMissingSchemaError,
  mapDatabaseActionError,
} from "@/lib/supabase/errors";
import {
  buildUserMediaPath,
  detectImageMimeFromBytes,
} from "@/lib/supabase/storage";
import { redactValue } from "@/lib/logger";
import { rateLimit, resetMemoryRateLimits } from "@/lib/rate-limit";
import { normalizeUsername, sanitizeExternalUrl } from "@/lib/utils";

describe("Auth & Profile Validation Schemas", () => {
  it("enforces password complexity on signup", () => {
    const weak = signUpSchema.safeParse({
      fullName: "Ada Lovelace",
      email: "ada@example.com",
      password: "password",
    });
    expect(weak.success).toBe(false);

    const strong = signUpSchema.safeParse({
      fullName: "Ada Lovelace",
      email: "ada@example.com",
      password: "Founder2026!",
    });
    expect(strong.success).toBe(true);
  });

  it("enforces safe username syntax in onboarding", () => {
    expect(
      onboardingSchema.safeParse({
        username: "bad-handle!",
        fullName: "Ada",
        primaryRole: "founder",
        headline: "Building engines",
      }).success
    ).toBe(false);

    expect(
      onboardingSchema.safeParse({
        username: "ada_lovelace",
        fullName: "Ada Lovelace",
        primaryRole: "founder",
        headline: "Founder & Chief Architect",
      }).success
    ).toBe(true);
  });

  it("rejects javascript: URLs in profile links", () => {
    const res = updateProfileSchema.safeParse({
      username: "founder_one",
      fullName: "Founder One",
      primaryRole: "founder",
      websiteUrl: "javascript:alert(1)",
    });
    expect(res.success).toBe(false);
    expect(sanitizeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeExternalUrl("https://thefounders.example")).toBe(
      "https://thefounders.example/"
    );
  });

  it("validates chronological experience & education ranges", () => {
    expect(
      experienceSchema.safeParse({
        companyName: "Acme AI",
        title: "CEO",
        employmentType: "founder",
        startDate: "2024-06-01",
        endDate: "2023-01-01",
        isCurrent: false,
      }).success
    ).toBe(false);

    expect(
      educationSchema.safeParse({
        institution: "MIT",
        startYear: 2022,
        endYear: 2019,
      }).success
    ).toBe(false);
  });

  it("normalizes handles and skill slugs cleanly", () => {
    expect(normalizeUsername("  Alex-Rivera! 42 ")).toBe("alexrivera42");
    expect(toSkillSlug("AI & ML Systems")).toBe("ai-ml-systems");
  });
});

describe("Storage Magic-Byte Validation & Path Safety", () => {
  it("recognizes valid JPEG, PNG, and WebP signatures", () => {
    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
    ]);
    const webp = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x12, 0x34, 0x56, 0x78, 0x57, 0x45, 0x42, 0x50,
    ]);
    const htmlSpoof = new TextEncoder().encode("<html><script>alert(1)</script>");

    expect(detectImageMimeFromBytes(jpeg)).toBe("image/jpeg");
    expect(detectImageMimeFromBytes(png)).toBe("image/png");
    expect(detectImageMimeFromBytes(webp)).toBe("image/webp");
    expect(detectImageMimeFromBytes(htmlSpoof)).toBeNull();
  });

  it("prevents path traversal when generating user storage keys", () => {
    const key = buildUserMediaPath("../../admin", "avatar", "../png");
    expect(key).not.toContain("..");
    expect(key).toMatch(/^admin\/avatar-[a-f0-9-]+\.png$/);
  });
});

describe("Logger Secret & PII Redaction", () => {
  it("redacts sensitive keys, JWTs, and masks email addresses", () => {
    // Build a synthetic JWT fixture at runtime so static secret scanners do not
    // mistake the test literal for a real credential while testing the exact format.
    const syntheticJwt = [
      Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString(
        "base64url"
      ),
      Buffer.from(JSON.stringify({ sub: "123" })).toString("base64url"),
      "signature123",
    ].join(".");

    const sanitized = redactValue({
      email: "founder@startup.com",
      password: "SuperSecretPassword1",
      SUPABASE_SERVICE_ROLE_KEY: "secret-key-value",
      nested: {
        authorization: "Bearer abc",
        jwt: syntheticJwt,
      },
    }) as Record<string, unknown>;

    expect(sanitized.email).toBe("fo***@startup.com");
    expect(sanitized.password).toBe("[REDACTED]");
    expect(sanitized.SUPABASE_SERVICE_ROLE_KEY).toBe("[REDACTED]");
    const nested = sanitized.nested as Record<string, unknown>;
    expect(nested.authorization).toBe("[REDACTED]");
    expect(nested.jwt).toBe("[REDACTED_JWT]");
  });
});

describe("Sliding-Window Rate Limiter (Local Memory Fallback)", () => {
  beforeEach(() => {
    resetMemoryRateLimits();
  });

  it("enforces configured request cap within the window", async () => {
    const cfg = { namespace: "test:login", limit: 3, windowSeconds: 60 };
    const r1 = await rateLimit("user-1", cfg);
    const r2 = await rateLimit("user-1", cfg);
    const r3 = await rateLimit("user-1", cfg);
    const r4 = await rateLimit("user-1", cfg);

    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(true);
    expect(r3.allowed).toBe(true);
    expect(r4.allowed).toBe(false);
    expect(r4.remaining).toBe(0);
    expect(r4.retryAfterSeconds).toBeGreaterThan(0);
  });
});

describe("Environment Validation", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("accepts NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and falls back to ANON_KEY", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://demo-project.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY =
      "sb_publishable_demo_valid_key_1234567890";
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    expect(isSupabaseConfigured()).toBe(true);
    expect(getPublicEnv().supabasePublishableKey).toBe(
      "sb_publishable_demo_valid_key_1234567890"
    );

    delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY =
      "legacy_anon_demo_valid_key_1234567890";
    expect(isSupabaseConfigured()).toBe(true);
    expect(getPublicEnv().supabasePublishableKey).toBe(
      "legacy_anon_demo_valid_key_1234567890"
    );
  });

  it("rejects placeholder credentials cleanly", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL =
      "https://YOUR_PROJECT_REF.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY =
      "YOUR_SUPABASE_PUBLISHABLE_KEY";
    expect(isSupabaseConfigured()).toBe(false);
  });
});

describe("Phase 2 Networking, Password Reset & Schema Error Validation", () => {
  const validUuid = "550e8400-e29b-41d4-a716-446655440000";

  it("validates UUIDs and intro note length on networking schemas", () => {
    expect(
      followActionSchema.safeParse({ targetUserId: "not-a-uuid" }).success
    ).toBe(false);
    expect(
      followActionSchema.safeParse({ targetUserId: validUuid }).success
    ).toBe(true);

    expect(
      sendConnectionRequestSchema.safeParse({
        addresseeId: validUuid,
        introNote: "x".repeat(301),
      }).success
    ).toBe(false);

    expect(
      sendConnectionRequestSchema.safeParse({
        addresseeId: validUuid,
        introNote: "Loved your talk on distributed inference!",
      }).success
    ).toBe(true);

    expect(
      connectionIdSchema.safeParse({ connectionId: validUuid }).success
    ).toBe(true);
  });

  it("enforces matching strong passwords in resetPasswordSchema", () => {
    expect(
      resetPasswordSchema.safeParse({
        password: "Founder2026!",
        confirmPassword: "Different2026!",
      }).success
    ).toBe(false);

    // Reject weak passwords lacking uppercase, lowercase, or digit
    expect(
      resetPasswordSchema.safeParse({
        password: "lowercaseonly",
        confirmPassword: "lowercaseonly",
      }).success
    ).toBe(false);
    expect(
      resetPasswordSchema.safeParse({
        password: "NoDigitsHere",
        confirmPassword: "NoDigitsHere",
      }).success
    ).toBe(false);
    expect(
      resetPasswordSchema.safeParse({
        password: "UPPERCASE123",
        confirmPassword: "UPPERCASE123",
      }).success
    ).toBe(false);

    expect(
      resetPasswordSchema.safeParse({
        password: "Founder2026!",
        confirmPassword: "Founder2026!",
      }).success
    ).toBe(true);
  });

  it("detects missing migration schema errors (including missing RPC PGRST202) and maps DB codes safely", () => {
    expect(isMissingSchemaError({ code: "42P01" })).toBe(true);
    expect(isMissingSchemaError({ code: "PGRST205" })).toBe(true);
    expect(isMissingSchemaError({ code: "PGRST202" })).toBe(true);
    expect(isMissingSchemaError({ code: "42883" })).toBe(true);
    expect(isMissingSchemaError({ code: "23505" })).toBe(false);

    expect(mapDatabaseActionError({ code: "42P01" }, "fallback")).toContain(
      "Database migrations"
    );
    expect(mapDatabaseActionError({ code: "42501" }, "fallback")).toContain(
      "permission"
    );
    expect(mapDatabaseActionError({ code: "23505" }, "fallback")).toContain(
      "already exists"
    );
  });

  it("validates Suggested Founders pagination parameters", () => {
    expect(
      loadMoreSuggestionsSchema.safeParse({ offset: 12, limit: 12 }).success
    ).toBe(true);
    expect(
      loadMoreSuggestionsSchema.safeParse({ offset: -1, limit: 12 }).success
    ).toBe(false);
    expect(
      loadMoreSuggestionsSchema.safeParse({ offset: 1.5, limit: 12 }).success
    ).toBe(false);
    expect(
      loadMoreSuggestionsSchema.safeParse({ offset: 0, limit: 100 }).success
    ).toBe(false);
  });

  it("safely encodes, decodes, and validates keyset notification pagination cursors", () => {
    const pgTimestamp = "2026-12-12T10:15:30.123456+00:00";
    const token = encodeNotificationCursor({
      createdAt: pgTimestamp,
      id: validUuid,
    });
    expect(loadMoreNotificationsSchema.safeParse({ cursor: token }).success).toBe(
      true
    );
    expect(decodeNotificationCursor(token)).toEqual({
      createdAt: pgTimestamp,
      id: validUuid,
    });

    const zToken = encodeNotificationCursor({
      createdAt: "2026-12-12T10:15:30Z",
      id: validUuid,
    });
    expect(decodeNotificationCursor(zToken)).toEqual({
      createdAt: "2026-12-12T10:15:30Z",
      id: validUuid,
    });

    // Reject forged or injection-bearing cursors
    const injected = Buffer.from(
      JSON.stringify({
        createdAt: '2026-12-12T10:15:30Z"),id.eq."0000',
        id: validUuid,
      }),
      "utf8"
    ).toString("base64url");
    expect(decodeNotificationCursor(injected)).toBeNull();
    expect(decodeNotificationCursor("not-valid-base64-json!!!")).toBeNull();
    expect(decodeNotificationCursor("x".repeat(600))).toBeNull();
  });

  it("safely encodes, decodes, and validates keyset follow-list pagination cursors", () => {
    const pgTimestamp = "2026-12-12T10:15:30.654321+00:00";
    const token = encodeFollowListCursor({
      createdAt: pgTimestamp,
      userId: validUuid,
    });
    expect(
      loadMoreFollowListSchema.safeParse({
        targetProfileId: validUuid,
        list: "followers",
        cursor: token,
        limit: 24,
      }).success
    ).toBe(true);
    expect(
      loadMoreFollowListSchema.safeParse({
        targetProfileId: validUuid,
        list: "connections",
        cursor: token,
      }).success
    ).toBe(false);
    expect(decodeFollowListCursor(token)).toEqual({
      createdAt: pgTimestamp,
      userId: validUuid,
    });

    const injected = Buffer.from(
      JSON.stringify({
        createdAt: '2026-12-12T10:15:30Z"),follower_id.eq."0000',
        userId: validUuid,
      }),
      "utf8"
    ).toString("base64url");
    expect(decodeFollowListCursor(injected)).toBeNull();
    expect(decodeFollowListCursor("invalid-cursor")).toBeNull();
  });

  it("dynamically evaluates Dashboard security checklist from privacy settings and verified MFA", () => {
    const defaults = {
      account_visibility: "public",
      dm_policy: "everyone",
      search_indexable: true,
    };
    const customPrivacy = {
      account_visibility: "connections_only",
      dm_policy: "connections_only",
      search_indexable: false,
    };

    const neither = evaluateSecurityChecklist(defaults, false);
    expect(neither.done).toBe(false);
    expect(neither.hasCustomPrivacy).toBe(false);
    expect(neither.hasVerifiedMfa).toBe(false);

    const privacyOnly = evaluateSecurityChecklist(customPrivacy, false);
    expect(privacyOnly.done).toBe(false);
    expect(privacyOnly.hasCustomPrivacy).toBe(true);
    expect(privacyOnly.label).toContain("Visibility rules customized");

    const mfaOnly = evaluateSecurityChecklist(defaults, true);
    expect(mfaOnly.done).toBe(true);
    expect(mfaOnly.hasVerifiedMfa).toBe(true);

    const both = evaluateSecurityChecklist(customPrivacy, true);
    expect(both.done).toBe(true);
    expect(both.hasCustomPrivacy).toBe(true);
    expect(both.hasVerifiedMfa).toBe(true);
  });
});
