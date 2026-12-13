export interface SupabaseErrorLike {
  code?: string | null;
  message?: string | null;
}

/**
 * Identifies PostgreSQL / PostgREST errors caused when SQL migrations have not
 * yet been applied to the target Supabase database.
 */
export function isMissingSchemaError(
  error: SupabaseErrorLike | null | undefined
): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    error.code === "PGRST202" ||
    error.code === "42883"
  );
}

/**
 * Converts low-level PostgreSQL error codes into safe user-facing messages
 * without leaking internal schema details.
 */
export function mapDatabaseActionError(
  error: SupabaseErrorLike | null | undefined,
  fallback: string
): string {
  if (!error) return fallback;
  if (isMissingSchemaError(error)) {
    return "Database migrations have not been applied to your Supabase project yet.";
  }
  if (error.code === "23505") {
    return "This record or relationship already exists.";
  }
  if (error.code === "23514") {
    return "This action violates a data integrity rule.";
  }
  if (error.code === "42501") {
    return "You do not have permission to perform this action.";
  }
  return fallback;
}
