import type { Metadata } from "next";
import Link from "next/link";
import { KeyRound } from "lucide-react";
import { ResetPasswordForm } from "@/features/auth/components/auth-forms";

export const metadata: Metadata = {
  title: "Set new password",
};

export default function ResetPasswordPage() {
  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <div className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-accent-soft text-accent">
          <KeyRound className="h-5 w-5" />
        </div>
        <h1 className="pt-2 font-display text-2xl font-bold tracking-tight text-ink">
          Choose a new password
        </h1>
        <p className="text-sm text-ink-muted">
          Enter a strong password to complete account recovery.
        </p>
      </div>

      <ResetPasswordForm />

      <p className="text-center text-sm text-ink-muted">
        Need a fresh link?{" "}
        <Link
          href="/forgot-password"
          className="font-semibold text-accent hover:underline"
        >
          Request password reset
        </Link>
      </p>
    </div>
  );
}
