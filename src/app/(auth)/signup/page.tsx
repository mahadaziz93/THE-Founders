import type { Metadata } from "next";
import { SignUpForm } from "@/features/auth/components/auth-forms";

export const metadata: Metadata = {
  title: "Create account",
};

export default function SignUpPage() {
  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
          Create your founder account
        </h1>
        <p className="text-sm text-ink-muted">
          Claim your handle and join entrepreneurs, operators, and investors.
        </p>
      </div>
      <SignUpForm />
    </div>
  );
}
