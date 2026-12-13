import { z } from "zod";
import {
  ALLOWED_PITCH_DOCUMENT_MIME_TYPES,
  MAX_PITCH_DOCUMENT_BYTES,
  MAX_PITCH_DOCUMENTS,
} from "@/lib/supabase/storage";
import type {
  PitchAccessStatusEnum,
  PitchStatusEnum,
} from "@/types/database.types";

export const uuidSchema = z.string().uuid("Invalid identifier.");

// Matches PostgreSQL timestamptz ISO-8601 strings (up to microsecond precision
// with Z or numeric timezone offset) while rejecting PostgREST filter characters.
const PG_TIMESTAMPTZ_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/;

export const MAX_FUNDING_AMOUNT_USD = 10_000_000_000;

export const STARTUP_STAGES = [
  "idea",
  "mvp",
  "pre_seed",
  "seed",
  "series_a",
  "series_b_plus",
  "bootstrapped",
  "profitable",
] as const;

export const PITCH_VISIBILITIES = ["public", "private"] as const;

export const PITCH_DECK_ACCESS_MODES = ["open", "request_only"] as const;

export const PITCH_STATUSES = [
  "draft",
  "active",
  "paused",
  "funded",
  "archived",
] as const;

export const INITIAL_PITCH_STATUSES = ["draft", "active"] as const;

export const PITCH_ACCESS_DECISIONS = [
  "approved",
  "declined",
  "revoked",
] as const;

export const PITCH_INTEREST_TYPES = [
  "investor",
  "co_founder",
  "advisor",
  "partner",
  "customer",
  "general",
] as const;

export const PITCH_INTEREST_STATUSES = [
  "new",
  "reviewed",
  "replied",
  "archived",
] as const;

export const ALLOWED_PITCH_STATUS_TRANSITIONS: Record<
  PitchStatusEnum,
  readonly PitchStatusEnum[]
> = {
  draft: ["active", "archived"],
  active: ["paused", "funded", "archived"],
  paused: ["active", "funded", "archived"],
  funded: ["active", "paused", "archived"],
  archived: ["active"],
};

export function isAllowedPitchStatusTransition(
  current: PitchStatusEnum,
  next: PitchStatusEnum
): boolean {
  if (current === next) return false;
  return ALLOWED_PITCH_STATUS_TRANSITIONS[current].includes(next);
}

export const ALLOWED_PITCH_ACCESS_TRANSITIONS: Record<
  PitchAccessStatusEnum,
  readonly PitchAccessStatusEnum[]
> = {
  pending: ["approved", "declined"],
  approved: ["approved", "revoked"],
  declined: ["approved"],
  revoked: ["approved"],
};

export function isAllowedPitchAccessTransition(
  current: PitchAccessStatusEnum,
  next: PitchAccessStatusEnum
): boolean {
  return ALLOWED_PITCH_ACCESS_TRANSITIONS[current].includes(next);
}

/**
 * Normalizes optional string inputs: trims whitespace and turns empty strings
 * into `null`, preserving `undefined` for partial PATCH updates.
 */
function optionalNullableText(maxLength: number, label: string) {
  return z
    .string()
    .trim()
    .max(maxLength, `${label} must be ${maxLength} characters or fewer.`)
    .transform((val) => (val.length === 0 ? null : val))
    .nullable()
    .optional();
}

const safeWebsiteUrlSchema = z
  .string()
  .trim()
  .max(250, "Website URL must be 250 characters or fewer.")
  .transform((val) => (val.length === 0 ? null : val))
  .refine(
    (val) => {
      if (val === null) return true;
      if (!/^https?:\/\//i.test(val)) return false;
      try {
        const parsed = new URL(val);
        return (
          (parsed.protocol === "https:" || parsed.protocol === "http:") &&
          parsed.hostname.length > 0
        );
      } catch {
        return false;
      }
    },
    { message: "Website URL must start with http:// or https://." }
  )
  .nullable()
  .optional();

const fundingAmountSchema = z
  .number()
  .int("Funding amount must be a whole number.")
  .min(0, "Funding amount cannot be negative.")
  .max(
    MAX_FUNDING_AMOUNT_USD,
    "Funding amount exceeds the maximum allowed value."
  )
  .nullable()
  .optional();

const fundingCurrencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Funding currency must be a 3-letter ISO code (e.g. USD).")
  .default("USD");

const futureOptionalExpiresAtSchema = z
  .string()
  .trim()
  .regex(PG_TIMESTAMPTZ_REGEX, "Invalid expiration timestamp.")
  .refine(
    (val) => {
      const ts = Date.parse(val);
      return Number.isFinite(ts) && ts > Date.now();
    },
    { message: "Access expiration must be in the future." }
  )
  .nullable()
  .optional();

// Keyset pagination cursor for Pitch Vault listings
export const pitchCursorPayloadSchema = z.object({
  createdAt: z.string().regex(PG_TIMESTAMPTZ_REGEX, "Invalid timestamp."),
  id: uuidSchema,
});

export type PitchCursor = z.infer<typeof pitchCursorPayloadSchema>;

export function encodePitchCursor(cursor: PitchCursor): string {
  const validated = pitchCursorPayloadSchema.parse(cursor);
  return Buffer.from(JSON.stringify(validated), "utf8").toString("base64url");
}

export function decodePitchCursor(
  token: string | null | undefined
): PitchCursor | null {
  if (!token || token.length > 512) return null;
  try {
    const json = Buffer.from(token, "base64url").toString("utf8");
    const parsed = pitchCursorPayloadSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// ============================================================================
// Pitch Management Schemas
// ============================================================================

export const createPitchSchema = z
  .object({
    startupName: z
      .string()
      .trim()
      .min(2, "Startup name must be at least 2 characters.")
      .max(120, "Startup name must be 120 characters or fewer."),
    tagline: z
      .string()
      .trim()
      .min(5, "Tagline must be at least 5 characters.")
      .max(180, "Tagline must be 180 characters or fewer."),
    description: z
      .string()
      .trim()
      .min(20, "Description must be at least 20 characters.")
      .max(5000, "Description must be 5,000 characters or fewer."),
    industry: z
      .string()
      .trim()
      .min(2, "Industry must be at least 2 characters.")
      .max(80, "Industry must be 80 characters or fewer."),
    stage: z.enum(STARTUP_STAGES).default("idea"),
    location: optionalNullableText(100, "Location"),
    websiteUrl: safeWebsiteUrlSchema,
    fundingSeeking: z.boolean().default(true),
    fundingAmountMinUsd: fundingAmountSchema,
    fundingAmountMaxUsd: fundingAmountSchema,
    fundingCurrency: fundingCurrencySchema,
    fundingRoundLabel: optionalNullableText(60, "Funding round label"),
    useOfFunds: optionalNullableText(1500, "Use of funds"),
    tractionSummary: optionalNullableText(1500, "Traction summary"),
    visibility: z.enum(PITCH_VISIBILITIES).default("public"),
    deckAccessMode: z.enum(PITCH_DECK_ACCESS_MODES).default("request_only"),
    status: z.enum(INITIAL_PITCH_STATUSES).default("draft"),
  })
  .superRefine((data, ctx) => {
    if (
      data.fundingAmountMinUsd !== null &&
      data.fundingAmountMinUsd !== undefined &&
      data.fundingAmountMaxUsd !== null &&
      data.fundingAmountMaxUsd !== undefined &&
      data.fundingAmountMaxUsd < data.fundingAmountMinUsd
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Maximum funding amount must be greater than or equal to minimum.",
        path: ["fundingAmountMaxUsd"],
      });
    }
    if (data.visibility === "private" && data.deckAccessMode === "open") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Private pitches must require deck access approval.",
        path: ["deckAccessMode"],
      });
    }
  });

export const updatePitchSchema = z
  .object({
    pitchId: uuidSchema,
    startupName: z
      .string()
      .trim()
      .min(2, "Startup name must be at least 2 characters.")
      .max(120, "Startup name must be 120 characters or fewer.")
      .optional(),
    tagline: z
      .string()
      .trim()
      .min(5, "Tagline must be at least 5 characters.")
      .max(180, "Tagline must be 180 characters or fewer.")
      .optional(),
    description: z
      .string()
      .trim()
      .min(20, "Description must be at least 20 characters.")
      .max(5000, "Description must be 5,000 characters or fewer.")
      .optional(),
    industry: z
      .string()
      .trim()
      .min(2, "Industry must be at least 2 characters.")
      .max(80, "Industry must be 80 characters or fewer.")
      .optional(),
    stage: z.enum(STARTUP_STAGES).optional(),
    location: optionalNullableText(100, "Location"),
    websiteUrl: safeWebsiteUrlSchema,
    fundingSeeking: z.boolean().optional(),
    fundingAmountMinUsd: fundingAmountSchema,
    fundingAmountMaxUsd: fundingAmountSchema,
    fundingCurrency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, "Funding currency must be a 3-letter ISO code.")
      .optional(),
    fundingRoundLabel: optionalNullableText(60, "Funding round label"),
    useOfFunds: optionalNullableText(1500, "Use of funds"),
    tractionSummary: optionalNullableText(1500, "Traction summary"),
    visibility: z.enum(PITCH_VISIBILITIES).optional(),
    deckAccessMode: z.enum(PITCH_DECK_ACCESS_MODES).optional(),
    status: z.enum(PITCH_STATUSES).optional(),
  })
  .superRefine((data, ctx) => {
    const updatableKeys = Object.keys(data).filter(
      (key) => key !== "pitchId" && data[key as keyof typeof data] !== undefined
    );
    if (updatableKeys.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide at least one pitch field to update.",
      });
    }
    if (
      data.fundingAmountMinUsd !== null &&
      data.fundingAmountMinUsd !== undefined &&
      data.fundingAmountMaxUsd !== null &&
      data.fundingAmountMaxUsd !== undefined &&
      data.fundingAmountMaxUsd < data.fundingAmountMinUsd
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Maximum funding amount must be greater than or equal to minimum.",
        path: ["fundingAmountMaxUsd"],
      });
    }
    if (data.visibility === "private" && data.deckAccessMode === "open") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Private pitches must require deck access approval.",
        path: ["deckAccessMode"],
      });
    }
  });

export const updatePitchStatusSchema = z.object({
  pitchId: uuidSchema,
  status: z.enum(PITCH_STATUSES),
});

export const deletePitchSchema = z.object({
  pitchId: uuidSchema,
});

export const discoverPitchesSchema = z.object({
  search: z
    .string()
    .trim()
    .max(200, "Search query is too long.")
    .transform((val) => (val.length === 0 ? null : val))
    .nullable()
    .optional(),
  stage: z.enum(STARTUP_STAGES).nullable().optional(),
  industry: z
    .string()
    .trim()
    .max(80, "Industry filter is too long.")
    .transform((val) => (val.length === 0 ? null : val))
    .nullable()
    .optional(),
  fundingSeeking: z.boolean().nullable().optional(),
  cursor: z.string().min(1).max(512).nullable().optional(),
  limit: z.number().int().min(1).max(50).default(15),
});

export const loadMoreMyPitchesSchema = z.object({
  status: z.enum(PITCH_STATUSES).nullable().optional(),
  cursor: z.string().min(1).max(512).nullable().optional(),
  limit: z.number().int().min(1).max(50).default(20),
});

export const loadMoreSharedPitchesSchema = z.object({
  cursor: z.string().min(1).max(512).nullable().optional(),
  limit: z.number().int().min(1).max(50).default(20),
});

// ============================================================================
// Pitch Document Schemas
// ============================================================================

export function sanitizeDocumentFileName(rawName: string): string {
  const base = rawName.split(/[\\/]/).pop() ?? rawName;
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/["';<>|:*?]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);

  if (cleaned.length === 0 || /^\.+$/.test(cleaned)) {
    return "";
  }
  return cleaned;
}

export const preparePitchDocumentUploadSchema = z.object({
  pitchId: uuidSchema,
  mimeType: z.enum(ALLOWED_PITCH_DOCUMENT_MIME_TYPES),
  byteSize: z
    .number()
    .int("File size must be a whole number of bytes.")
    .min(1, "Document file cannot be empty.")
    .max(
      MAX_PITCH_DOCUMENT_BYTES,
      `Pitch documents must be ${Math.round(MAX_PITCH_DOCUMENT_BYTES / (1024 * 1024))} MB or smaller.`
    ),
});

export const verifyPitchDocumentSchema = z.object({
  pitchId: uuidSchema,
  storagePath: z.string().min(20).max(200),
});

export const attachPitchDocumentSchema = z.object({
  pitchId: uuidSchema,
  storagePath: z.string().min(20).max(200),
  title: z
    .string()
    .trim()
    .min(1, "Document title is required.")
    .max(120, "Document title must be 120 characters or fewer."),
  fileName: z
    .string()
    .transform(sanitizeDocumentFileName)
    .pipe(
      z
        .string()
        .min(1, "File name is required.")
        .max(160, "File name must be 160 characters or fewer.")
    ),
  sortOrder: z
    .number()
    .int("Sort order must be an integer.")
    .min(0)
    .max(MAX_PITCH_DOCUMENTS - 1)
    .optional(),
});

export const updatePitchDocumentSchema = z
  .object({
    documentId: uuidSchema,
    title: z
      .string()
      .trim()
      .min(1, "Document title is required.")
      .max(120, "Document title must be 120 characters or fewer.")
      .optional(),
    sortOrder: z
      .number()
      .int("Sort order must be an integer.")
      .min(0)
      .max(MAX_PITCH_DOCUMENTS - 1)
      .optional(),
  })
  .refine((data) => data.title !== undefined || data.sortOrder !== undefined, {
    message: "Provide a document title or sort order to update.",
  });

export const deletePitchDocumentSchema = z.object({
  documentId: uuidSchema,
});

export const cleanupOrphanPitchDocumentsSchema = z.object({
  pitchId: uuidSchema,
  storagePaths: z.array(z.string().min(20).max(200)).max(10),
});

export const requestPitchDocumentDownloadSchema = z.object({
  documentId: uuidSchema,
});

// ============================================================================
// Pitch Access Request & Grant Schemas
// ============================================================================

export const requestPitchAccessSchema = z.object({
  pitchId: uuidSchema,
  requestNote: optionalNullableText(500, "Access request note"),
});

export const grantPitchAccessSchema = z.object({
  pitchId: uuidSchema,
  granteeId: uuidSchema,
  expiresAt: futureOptionalExpiresAtSchema,
});

export const respondPitchAccessSchema = z
  .object({
    grantId: uuidSchema,
    decision: z.enum(PITCH_ACCESS_DECISIONS),
    expiresAt: futureOptionalExpiresAtSchema,
  })
  .superRefine((data, ctx) => {
    if (data.decision !== "approved" && data.expiresAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Expiration can only be set when approving pitch access.",
        path: ["expiresAt"],
      });
    }
  });

export const withdrawPitchAccessSchema = z.object({
  grantId: uuidSchema,
});

// ============================================================================
// Pitch Interest & Founder Contact Schemas
// ============================================================================

export const submitPitchInterestSchema = z.object({
  pitchId: uuidSchema,
  interestType: z.enum(PITCH_INTEREST_TYPES).default("general"),
  message: z
    .string()
    .trim()
    .min(10, "Please share at least 10 characters about your interest.")
    .max(1500, "Interest message must be 1,500 characters or fewer."),
  conversationId: uuidSchema.nullable().optional(),
});

export const updateOwnPitchInterestSchema = z
  .object({
    interestId: uuidSchema,
    interestType: z.enum(PITCH_INTEREST_TYPES).optional(),
    message: z
      .string()
      .trim()
      .min(10, "Please share at least 10 characters about your interest.")
      .max(1500, "Interest message must be 1,500 characters or fewer.")
      .optional(),
  })
  .refine(
    (data) => data.interestType !== undefined || data.message !== undefined,
    {
      message: "Provide an interest type or message to update.",
    }
  );

export const updatePitchInterestStatusSchema = z.object({
  interestId: uuidSchema,
  status: z.enum(PITCH_INTEREST_STATUSES),
});

export const withdrawPitchInterestSchema = z.object({
  interestId: uuidSchema,
});

export const contactPitchFounderSchema = z.object({
  pitchId: uuidSchema,
});

export type CreatePitchInput = z.infer<typeof createPitchSchema>;
export type UpdatePitchInput = z.infer<typeof updatePitchSchema>;
export type UpdatePitchStatusInput = z.infer<typeof updatePitchStatusSchema>;
export type DiscoverPitchesInput = z.infer<typeof discoverPitchesSchema>;
export type PreparePitchDocumentUploadInput = z.infer<
  typeof preparePitchDocumentUploadSchema
>;
export type AttachPitchDocumentInput = z.infer<typeof attachPitchDocumentSchema>;
export type RequestPitchAccessInput = z.infer<typeof requestPitchAccessSchema>;
export type GrantPitchAccessInput = z.infer<typeof grantPitchAccessSchema>;
export type RespondPitchAccessInput = z.infer<typeof respondPitchAccessSchema>;
export type SubmitPitchInterestInput = z.infer<typeof submitPitchInterestSchema>;
export type UpdateOwnPitchInterestInput = z.infer<
  typeof updateOwnPitchInterestSchema
>;
export type UpdatePitchInterestStatusInput = z.infer<
  typeof updatePitchInterestStatusSchema
>;
export type ContactPitchFounderInput = z.infer<typeof contactPitchFounderSchema>;
