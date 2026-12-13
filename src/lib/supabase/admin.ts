import "server-only";

import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { getPublicEnv, getServerEnv } from "@/lib/env";

/**
 * Privileged Supabase service-role client.
 *
 * SECURITY:
 * - Strictly server-only (enforced via `server-only` import guard).
 * - Bypasses RLS: ONLY use inside audited admin/webhook/system workflows.
 * - Never return raw service-role responses without explicit authorization checks.
 */
export function createSupabaseAdminClient() {
  const publicEnv = getPublicEnv();
  const serverEnv = getServerEnv();

  if (!serverEnv.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY is not configured in the server environment."
    );
  }

  return createClient<Database>(
    publicEnv.supabaseUrl,
    serverEnv.SUPABASE_SERVICE_ROLE_KEY,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    }
  );
}
