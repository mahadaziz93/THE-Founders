import type { Metadata } from "next";
import Link from "next/link";
import { MailCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ResendVerificationForm } from "@/features/auth/components/auth-forms";

export const metadata: Metadata = {
  title: "Verify your email",
};

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ email?: string }>;
}) {
  const params = await searchParams;

  return (
    <div className="space-y-6 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-soft text-accent">
        <MailCheck className="h-7 w-7" />
      </div>
      <div className="space-y-2">
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
          Check your inbox
        </h1>
        <p className="text-sm leading-relaxed text-ink-muted">
          We sent a verification link to your email address. Click the link to
          activate your account and begin onboarding at The Founders.
        </p>
      </div>

      <div className="rounded-2xl border border-border bg-surface-elevated p-4">
        <ResendVerificationForm initialEmail={params.email ?? ""} />
      </div>

      <Button asChild tone="outline" className="w-full">
        <Link href="/login">Back to sign in</Link>
      </Button>
    </div>
  );
}
