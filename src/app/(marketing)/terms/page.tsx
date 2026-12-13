import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, FileCheck2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel, PanelBody } from "@/components/ui/surface";

export const metadata: Metadata = {
  title: "Terms of Service",
};

export default function TermsPage() {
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
            <FileCheck2 className="h-5 w-5" />
            <span className="text-xs font-semibold uppercase tracking-wider">
              Community Standards
            </span>
          </div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-ink">
            Terms of Service
          </h1>
          <p className="text-sm leading-relaxed text-ink-muted">
            Participation on The Founders requires truthful representation of
            your identity, startup affiliations, and fundraising claims.
          </p>
          <section className="space-y-2">
            <h2 className="font-display text-lg font-semibold text-ink">
              1. Authentic Representation
            </h2>
            <p className="text-sm leading-relaxed text-ink-muted">
              Impersonation of founders, investors, or companies, misleading
              financial claims, automated spam outreach, and abusive conduct are
              strictly prohibited and subject to account suspension.
            </p>
          </section>
          <section className="space-y-2">
            <h2 className="font-display text-lg font-semibold text-ink">
              2. Content &amp; Confidentiality
            </h2>
            <p className="text-sm leading-relaxed text-ink-muted">
              You retain ownership of content you publish while granting the
              platform permission to display it according to your chosen
              visibility tier. Confidential pitch materials shared through gated
              rooms may not be redistributed without authorization.
            </p>
          </section>
        </PanelBody>
      </Panel>
    </main>
  );
}
