import type {
  PitchAccessStatusEnum,
  PitchInterestStatusEnum,
  PitchInterestTypeEnum,
  PitchStatusEnum,
  StartupStageEnum,
} from "@/types/database.types";

export const STAGE_LABELS: Record<StartupStageEnum, string> = {
  idea: "Idea",
  mvp: "MVP",
  pre_seed: "Pre-Seed",
  seed: "Seed",
  series_a: "Series A",
  series_b_plus: "Series B+",
  bootstrapped: "Bootstrapped",
  profitable: "Profitable",
};

export const STATUS_LABELS: Record<PitchStatusEnum, string> = {
  draft: "Draft",
  active: "Active",
  paused: "Paused",
  funded: "Funded",
  archived: "Archived",
};

export const STATUS_BADGE_TONES: Record<
  PitchStatusEnum,
  "neutral" | "accent" | "success" | "warning" | "danger"
> = {
  draft: "neutral",
  active: "success",
  paused: "warning",
  funded: "accent",
  archived: "neutral",
};

export const ACCESS_STATUS_LABELS: Record<PitchAccessStatusEnum, string> = {
  pending: "Pending review",
  approved: "Approved",
  declined: "Declined",
  revoked: "Revoked",
};

export const ACCESS_STATUS_TONES: Record<
  PitchAccessStatusEnum,
  "neutral" | "accent" | "success" | "warning" | "danger"
> = {
  pending: "warning",
  approved: "success",
  declined: "neutral",
  revoked: "danger",
};

export const INTEREST_TYPE_LABELS: Record<PitchInterestTypeEnum, string> = {
  investor: "Investor",
  co_founder: "Co-Founder",
  advisor: "Advisor",
  partner: "Strategic Partner",
  customer: "Design Partner / Customer",
  general: "General Inquiry",
};

export const INTEREST_STATUS_LABELS: Record<PitchInterestStatusEnum, string> = {
  new: "New",
  reviewed: "Reviewed",
  replied: "Replied",
  archived: "Archived",
};

export const COMMON_PITCH_INDUSTRIES = [
  "AI & Machine Learning",
  "B2B SaaS",
  "Climate Tech",
  "Consumer",
  "Cybersecurity",
  "Developer Tools",
  "E-Commerce",
  "EdTech",
  "FinTech",
  "HealthTech",
  "Logistics & Supply Chain",
  "Marketplace",
  "Robotics & Hardware",
] as const;

const compactCurrencyFormatterCache = new Map<string, Intl.NumberFormat>();

function formatCompactMoney(amount: number, currency: string): string {
  const safeCurrency = /^[A-Z]{3}$/.test(currency) ? currency : "USD";
  let formatter = compactCurrencyFormatterCache.get(safeCurrency);
  if (!formatter) {
    try {
      formatter = new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: safeCurrency,
        notation: "compact",
        maximumFractionDigits: 1,
      });
    } catch {
      formatter = new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        notation: "compact",
        maximumFractionDigits: 1,
      });
    }
    compactCurrencyFormatterCache.set(safeCurrency, formatter);
  }
  return formatter.format(amount);
}

export function formatFundingRange(params: {
  fundingSeeking: boolean;
  minUsd: number | null;
  maxUsd: number | null;
  currency: string;
  roundLabel?: string | null;
}): string {
  const { fundingSeeking, minUsd, maxUsd, currency, roundLabel } = params;
  if (!fundingSeeking) {
    return roundLabel ? `Not raising (${roundLabel})` : "Not actively raising";
  }

  let rangeText = "Seeking funding";
  if (minUsd !== null && maxUsd !== null) {
    rangeText =
      minUsd === maxUsd
        ? formatCompactMoney(minUsd, currency)
        : `${formatCompactMoney(minUsd, currency)} – ${formatCompactMoney(maxUsd, currency)}`;
  } else if (minUsd !== null) {
    rangeText = `From ${formatCompactMoney(minUsd, currency)}`;
  } else if (maxUsd !== null) {
    rangeText = `Up to ${formatCompactMoney(maxUsd, currency)}`;
  }

  return roundLabel ? `${roundLabel} · ${rangeText}` : rangeText;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

const UTC_DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

/**
 * Deterministic UTC date formatter safe for Next.js SSR hydration.
 */
export function formatUtcDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return UTC_DATE_FORMATTER.format(date);
}

export interface StructuredPitchNarrative {
  problem: string;
  solution: string;
  businessDetails: string;
}

export function isProfileSuspended(
  profile: { suspended_until?: string | null } | null | undefined
): boolean {
  const suspendedUntil = profile?.suspended_until;
  if (!suspendedUntil) return false;
  const ts = Date.parse(suspendedUntil);
  return Number.isFinite(ts) && ts > Date.now();
}

export function composePitchDescription(
  sections: StructuredPitchNarrative
): string {
  const problem = sections.problem.trim();
  const solution = sections.solution.trim();
  const details = sections.businessDetails.trim();

  if (!problem && !solution) {
    return details;
  }

  const parts: string[] = [];
  if (problem) parts.push(`## Problem\n${problem}`);
  if (solution) parts.push(`## Solution\n${solution}`);
  if (details) parts.push(`## Product & Business Model\n${details}`);
  return parts.join("\n\n");
}

const NARRATIVE_HEADING_RE =
  /^##\s+(Problem|Solution|Product & Business Model)\s*$/;

export function parsePitchDescription(
  description: string
): StructuredPitchNarrative {
  const normalized = description.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return { problem: "", solution: "", businessDetails: "" };
  }

  const lines = normalized.split("\n");
  let currentSection: "problem" | "solution" | "businessDetails" | null = null;
  let foundKnownHeading = false;
  const buffers: Record<"problem" | "solution" | "businessDetails", string[]> = {
    problem: [],
    solution: [],
    businessDetails: [],
  };

  for (const line of lines) {
    const match = line.match(NARRATIVE_HEADING_RE);
    if (match) {
      foundKnownHeading = true;
      const heading = match[1];
      if (heading === "Problem") currentSection = "problem";
      else if (heading === "Solution") currentSection = "solution";
      else currentSection = "businessDetails";
      continue;
    }

    if (currentSection) {
      buffers[currentSection].push(line);
    } else {
      buffers.businessDetails.push(line);
    }
  }

  if (!foundKnownHeading) {
    return {
      problem: "",
      solution: "",
      businessDetails: normalized,
    };
  }

  return {
    problem: buffers.problem.join("\n").trim(),
    solution: buffers.solution.join("\n").trim(),
    businessDetails: buffers.businessDetails.join("\n").trim(),
  };
}
