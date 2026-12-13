import type { Metadata } from "next";
import { ForgotPasswordForm } from "@/features/auth/components/auth-forms";

export const metadata: Metadata = {
  title: "Reset password",
};

export default function ForgotPasswordPage() {
  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
          Reset your password
        </h1>
        <p className="text-sm text-ink-muted">
          Enter your email and we will send a secure recovery link.
        </p>
      </div>
      <ForgotPasswordForm />
    </div>
  );
}
