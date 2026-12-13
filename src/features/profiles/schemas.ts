import { z } from "zod";
import { USER_ROLE_VALUES, USERNAME_REGEX } from "@/features/auth/schemas";

const safeHttpUrl = z
  .string()
  .trim()
  .max(250, "URL is too long.")
  .refine(
    (val) => {
      if (!val) return true;
      try {
        const u = new URL(val);
        return u.protocol === "https:" || u.protocol === "http:";
      } catch {
        return false;
      }
    },
    { message: "Enter a valid http:// or https:// URL." }
  )
  .optional()
  .or(z.literal(""));

export const EMPLOYMENT_TYPE_VALUES = [
  "founder",
  "full_time",
  "part_time",
  "contract",
  "advisor",
  "investor",
  "internship",
] as const;

export const VISIBILITY_VALUES = [
  "public",
  "connections_only",
  "private",
] as const;

export const DM_POLICY_VALUES = [
  "everyone",
  "connections_only",
  "no_one",
] as const;

export const updateProfileSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      USERNAME_REGEX,
      "Username must be 3–30 chars (lowercase letters, digits, underscores)."
    ),
  fullName: z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters.")
    .max(100),
  primaryRole: z.enum(USER_ROLE_VALUES),
  headline: z.string().trim().max(160).optional().or(z.literal("")),
  bio: z.string().trim().max(1500).optional().or(z.literal("")),
  location: z.string().trim().max(100).optional().or(z.literal("")),
  websiteUrl: safeHttpUrl,
  linkedinUrl: safeHttpUrl,
  githubUrl: safeHttpUrl,
  xUrl: safeHttpUrl,
  industries: z.array(z.string().trim().min(1)).max(10).default([]),
  openTo: z.array(z.string().trim().min(1)).max(10).default([]),
});

export const experienceSchema = z
  .object({
    companyName: z.string().trim().min(1, "Company name is required.").max(120),
    title: z.string().trim().min(1, "Title is required.").max(120),
    employmentType: z.enum(EMPLOYMENT_TYPE_VALUES),
    location: z.string().trim().max(100).optional().or(z.literal("")),
    startDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Select a valid start date."),
    endDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Select a valid end date.")
      .optional()
      .or(z.literal("")),
    isCurrent: z.boolean().default(false),
    description: z.string().trim().max(2000).optional().or(z.literal("")),
  })
  .refine(
    (data) => {
      if (data.isCurrent || !data.endDate) return true;
      return data.endDate >= data.startDate;
    },
    {
      message: "End date must be on or after the start date.",
      path: ["endDate"],
    }
  );

export const educationSchema = z
  .object({
    institution: z.string().trim().min(1, "Institution is required.").max(140),
    degree: z.string().trim().max(120).optional().or(z.literal("")),
    fieldOfStudy: z.string().trim().max(120).optional().or(z.literal("")),
    startYear: z.coerce.number().int().min(1950).max(2100).optional().or(z.nan()),
    endYear: z.coerce.number().int().min(1950).max(2110).optional().or(z.nan()),
    description: z.string().trim().max(1000).optional().or(z.literal("")),
  })
  .refine(
    (data) => {
      const start = Number.isNaN(data.startYear) ? undefined : data.startYear;
      const end = Number.isNaN(data.endYear) ? undefined : data.endYear;
      if (start && end) return end >= start;
      return true;
    },
    {
      message: "End year must be on or after start year.",
      path: ["endYear"],
    }
  );

export const skillNameSchema = z
  .string()
  .trim()
  .min(2, "Skill name must be at least 2 characters.")
  .max(60, "Skill name must be 60 characters or fewer.");

export const privacySettingsSchema = z.object({
  accountVisibility: z.enum(VISIBILITY_VALUES),
  dmPolicy: z.enum(DM_POLICY_VALUES),
  searchIndexable: z.boolean(),
});

export function toSkillSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export interface SecurityChecklistStatus {
  done: boolean;
  label: string;
  href: string;
  hasCustomPrivacy: boolean;
  hasVerifiedMfa: boolean;
}

export function evaluateSecurityChecklist(
  profile:
    | {
        account_visibility: string;
        dm_policy: string;
        search_indexable: boolean;
      }
    | null
    | undefined,
  hasVerifiedMfa: boolean
): SecurityChecklistStatus {
  const hasCustomPrivacy = Boolean(
    profile &&
      (profile.account_visibility !== "public" ||
        profile.dm_policy !== "everyone" ||
        !profile.search_indexable)
  );

  if (hasVerifiedMfa && hasCustomPrivacy) {
    return {
      done: true,
      label: "Visibility rules and two-factor security configured",
      href: "/settings/security",
      hasCustomPrivacy,
      hasVerifiedMfa,
    };
  }

  if (hasVerifiedMfa) {
    return {
      done: true,
      label: "Two-factor security enabled (public visibility active)",
      href: "/settings/privacy",
      hasCustomPrivacy,
      hasVerifiedMfa,
    };
  }

  if (hasCustomPrivacy) {
    return {
      done: false,
      label: "Visibility rules customized — enable two-factor security",
      href: "/settings/security",
      hasCustomPrivacy,
      hasVerifiedMfa,
    };
  }

  return {
    done: false,
    label: "Configure visibility rules and two-factor security",
    href: "/settings/security",
    hasCustomPrivacy,
    hasVerifiedMfa,
  };
}
