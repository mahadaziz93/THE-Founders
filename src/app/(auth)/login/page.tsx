import type { Metadata } from "next";
import { SignInForm } from "@/features/auth/components/auth-forms";

export const metadata: Metadata = {
  title: "Sign in",
};

const CALLBACK_ERROR_MESSAGES: Record<string, string> = {
  auth_callback_failed:
    "Authentication callback failed or expired. Please try signing in again.",
  auth_callback_missing:
    "Authentication link was incomplete or expired. Please sign in again.",
  session_expired: "Your session expired. Sign in to continue.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const params = await searchParams;
  const callbackError = params.error
    ? CALLBACK_ERROR_MESSAGES[params.error]
    : undefined;

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
          Welcome back
        </h1>
        <p className="text-sm text-ink-muted">
          Sign in to access The Home of Founders—your profile, network, and
          entrepreneur workspace.
        </p>
      </div>
      <SignInForm nextPath={params.next} callbackError={callbackError} />
    </div>
  );
}
