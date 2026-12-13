import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function getInitials(name: string | null | undefined): string {
  if (!name?.trim()) return "TF";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return (parts[0] ?? "TF").slice(0, 2).toUpperCase();
  const first = parts[0]?.[0] ?? "";
  const last = parts[parts.length - 1]?.[0] ?? "";
  return `${first}${last}`.toUpperCase() || "TF";
}

export function sanitizeExternalUrl(url: string | null | undefined): string | null {
  if (!url?.trim()) return null;
  const trimmed = url.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function normalizeUsername(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "")
    .slice(0, 30);
}

export function formatMonthYear(dateIso: string | null | undefined): string {
  if (!dateIso) return "Present";
  const parsed = new Date(dateIso);
  if (Number.isNaN(parsed.getTime())) return dateIso;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    year: "numeric",
  }).format(parsed);
}

export function formatCompactNumber(value: number): string {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

export const ROLE_LABELS: Record<string, string> = {
  founder: "Founder",
  co_founder: "Co-Founder",
  investor: "Investor",
  operator: "Operator",
  advisor: "Advisor",
  builder: "Builder",
};

export const EMPLOYMENT_LABELS: Record<string, string> = {
  founder: "Founder",
  full_time: "Full-time",
  part_time: "Part-time",
  contract: "Contract",
  advisor: "Advisor",
  investor: "Investor",
  internship: "Internship",
};

export const OPEN_TO_OPTIONS = [
  "Co-founders",
  "Pre-seed / Seed Funding",
  "Angel Investing",
  "Advisory Roles",
  "Hiring Engineers",
  "Product Partnerships",
  "Customer Discovery",
] as const;

export const INDUSTRY_OPTIONS = [
  "AI & Machine Learning",
  "B2B SaaS",
  "FinTech",
  "Developer Tools",
  "Climate & Energy",
  "HealthTech",
  "Consumer Social",
  "Marketplaces",
  "Cybersecurity",
  "Hardware & Robotics",
] as const;
