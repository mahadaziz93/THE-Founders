import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel, PanelBody } from "@/components/ui/surface";

export const metadata: Metadata = {
  title: "Privacy Policy",
};

export default function PrivacyPolicyPage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <Button asChild tone="ghost" size="sm" className="mb-6">
        <Link href="/">
          <ArrowLeft className="h-4 w-4" />
          Back to The Founders
        </Link>
      </Button>

      <Panel>
        <PanelBody className="space-y-6">
          <div className="flex items-center gap-2.5 text-accent">
            <ShieldCheck className="h-5 w-5" />
            <span className="text-xs font-semibold uppercase tracking-wider">
              Privacy &amp; Data Protection
            </span>
          </div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-ink">
            Privacy Policy
          </h1>
          <p className="text-sm leading-relaxed text-ink-muted">
            The Founders is engineered with database-enforced privacy controls.
            You control who can view your profile, whether external search
            engines may index your public page, and who can initiate direct
            messages.
          </p>
          <section className="space-y-2">
            <h2 className="font-display text-lg font-semibold text-ink">
              1. Information You Provide
            </h2>
            <p className="text-sm leading-relaxed text-ink-muted">
              Account details (email, authentication identifiers), founder
              profile attributes (username, headline, bio, venture history,
              education, skills), and uploaded profile media are stored in
              encrypted PostgreSQL and Supabase Storage buckets.
            </p>
          </section>
          <section className="space-y-2">
            <h2 className="font-display text-lg font-semibold text-ink">
              2. Security &amp; Access Controls
            </h2>
            <p className="text-sm leading-relaxed text-ink-muted">
              PostgreSQL Row Level Security (RLS) restricts private profile data,
              block lists, and future pitch rooms at the database layer. Logs
              automatically redact credentials and sensitive tokens.
            </p>
          </section>
          <section className="space-y-2">
            <h2 className="font-display text-lg font-semibold text-ink">
              3. Your Rights
            </h2>
            <p className="text-sm leading-relaxed text-ink-muted">
              You may update visibility settings, manage blocked accounts, or
              request data portability and account deletion under GDPR/CCPA
              standards.
            </p>
          </section>
        </PanelBody>
      </Panel>
    </main>
  );
}
