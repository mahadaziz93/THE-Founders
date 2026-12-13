import { z } from "zod";

const PLACEHOLDER_MARKERS = [
  "YOUR_PROJECT_REF",
  "YOUR_SUPABASE_",
  "YOUR_PASSWORD",
  "CHANGE_ME_",
];

function isPlaceholder(value: string | undefined): boolean {
  if (!value || !value.trim()) return true;
  return PLACEHOLDER_MARKERS.some((marker) => value.includes(marker));
}

/**
 * Static property accesses are required so Next.js inlines NEXT_PUBLIC_*
 * values into client bundles during compilation.
 */
function readPublicSupabaseKey(): string | undefined {
  return (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

const publicEnvSchema = z.object({
  appUrl: z.string().url().default("http://localhost:3000"),
  supabaseUrl: z.string().url(),
  supabasePublishableKey: z.string().min(20),
});

const serverEnvSchema = z.object({
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20).optional(),
  UPSTASH_REDIS_REST_URL: z.string().url().optional().or(z.literal("")),
  UPSTASH_REDIS_REST_TOKEN: z.string().optional().or(z.literal("")),
  SECURITY_HASH_SALT: z.string().min(16).optional(),
  VIDEO_PROVIDER: z
    .enum(["supabase_storage", "cloudflare_stream", "mux"])
    .default("supabase_storage"),
});

export type PublicEnv = z.infer<typeof publicEnvSchema>;
export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function isSupabaseConfigured(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = readPublicSupabaseKey();
  if (isPlaceholder(url) || isPlaceholder(key)) {
    return false;
  }
  const parsed = publicEnvSchema.safeParse({
    appUrl: process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
    supabaseUrl: url,
    supabasePublishableKey: key,
  });
  return parsed.success;
}

export function getPublicEnv(): PublicEnv {
  const parsed = publicEnvSchema.safeParse({
    appUrl: process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    supabasePublishableKey: readPublicSupabaseKey(),
  });

  if (!parsed.success) {
    throw new Error(
      "Missing or invalid public Supabase environment variables. Configure NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (or NEXT_PUBLIC_SUPABASE_ANON_KEY) in .env.local."
    );
  }

  return parsed.data;
}

export function getAppUrl(): string {
  const raw = process.env.NEXT_PUBLIC_APP_URL;
  if (!raw) return "http://localhost:3000";
  try {
    return new URL(raw).origin;
  } catch {
    return "http://localhost:3000";
  }
}

export function getServerEnv(): ServerEnv {
  if (typeof window !== "undefined") {
    throw new Error("getServerEnv() must never be called in the browser.");
  }

  const parsed = serverEnvSchema.safeParse({
    SUPABASE_SERVICE_ROLE_KEY: isPlaceholder(
      process.env.SUPABASE_SERVICE_ROLE_KEY
    )
      ? undefined
      : process.env.SUPABASE_SERVICE_ROLE_KEY,
    UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
    UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
    SECURITY_HASH_SALT: isPlaceholder(process.env.SECURITY_HASH_SALT)
      ? undefined
      : process.env.SECURITY_HASH_SALT,
    VIDEO_PROVIDER: process.env.VIDEO_PROVIDER ?? "supabase_storage",
  });

  if (!parsed.success) {
    throw new Error("Invalid server environment configuration.");
  }

  return parsed.data;
}
