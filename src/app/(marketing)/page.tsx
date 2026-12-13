import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  Briefcase,
  Clapperboard,
  Lock,
  Play,
  Rocket,
  ShieldCheck,
  TrendingUp,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { PillBadge } from "@/components/ui/surface";
import { ThemeToggle } from "@/components/layout/theme-provider";
import { BrandLogo } from "@/components/shared/brand-logo";

const PILLARS = [
  {
    icon: Users,
    badge: "Professional Graph",
    title: "High-Signal Executive Networking",
    description:
      "Verified founder, operator, and investor profiles with structured venture history, skills, peer endorsements, and mutual connections.",
  },
  {
    icon: Clapperboard,
    badge: "Creator Storytelling",
    title: "Visual Carousels & Founder Reels",
    description:
      "Share product launches, milestone carousels, and vertical short-form Reels engineered for authentic build-in-public momentum.",
  },
  {
    icon: Rocket,
    badge: "Startup Hub",
    title: "Dedicated Startup Ecosystem",
    description:
      "Company showcase pages, founding team rosters, traction timelines, co-founder & hiring boards, and permissioned Pitch Deck vaults.",
  },
];

const ECOSYSTEM_SIGNALS = [
  {
    icon: TrendingUp,
    label: "Traction & Milestones",
    detail: "Structured launch timelines, funding rounds, and verified startup badges.",
  },
  {
    icon: Briefcase,
    label: "Co-Founder & Team Hiring",
    detail: "Transparent stage, role, and equity bands with private applicant tracking.",
  },
  {
    icon: Lock,
    label: "Permissioned Pitch Vaults",
    detail: "Private storage buckets with explicit access approvals and expiring signed URLs.",
  },
];

export default function MarketingLandingPage() {
  return (
    <div className="min-h-screen bg-surface text-ink">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-border bg-surface-elevated/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link
            href="/"
            className="flex items-center gap-2.5 font-display text-lg font-bold tracking-tight"
          >
            <BrandLogo size="md" priority />
            <span>The Founders</span>
          </Link>

          <nav
            aria-label="Landing navigation"
            className="hidden items-center gap-6 text-sm font-medium text-ink-muted md:flex"
          >
            <a href="#platform" className="transition-colors hover:text-ink">
              Platform
            </a>
            <a href="#ecosystem" className="transition-colors hover:text-ink">
              Startup Ecosystem
            </a>
            <a href="#security" className="transition-colors hover:text-ink">
              Security
            </a>
          </nav>

          <div className="flex items-center gap-2 sm:gap-3">
            <ThemeToggle />
            <Button asChild tone="ghost" size="sm">
              <Link href="/login">Sign in</Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/signup">Join free</Link>
            </Button>
          </div>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="relative overflow-hidden border-b border-border bg-gradient-to-b from-surface-elevated via-surface to-surface">
          <div className="mx-auto grid max-w-6xl gap-12 px-4 pb-20 pt-14 sm:px-6 lg:grid-cols-12 lg:items-center lg:pt-20">
            <div className="lg:col-span-7">
              <PillBadge tone="accent" className="mb-5">
                Built for Founders, Startup Teams &amp; Operators
              </PillBadge>
              <h1 className="font-display text-4xl font-extrabold leading-[1.1] tracking-tight text-ink sm:text-5xl lg:text-6xl">
                Build in public. Connect with signal. Grow your venture.
              </h1>
              <p className="mt-6 max-w-xl text-base leading-relaxed text-ink-muted sm:text-lg">
                The Founders unifies executive professional networking, visual
                posts &amp; short-form Reels, and a dedicated startup ecosystem—backed
                by database-enforced privacy from day one.
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
                <Button asChild size="lg" className="w-full sm:w-auto">
                  <Link href="/signup">
                    Claim your founder handle
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
                <Button
                  asChild
                  tone="outline"
                  size="lg"
                  className="w-full sm:w-auto"
                >
                  <Link href="/login">Sign in to workspace</Link>
                </Button>
              </div>
              <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-ink-muted">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-accent" />
                  PostgreSQL Row Level Security
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Lock className="h-4 w-4 text-accent" />
                  OAuth PKCE &amp; TOTP MFA
                </span>
              </div>
            </div>

            {/* Executive Workspace Preview Mockup */}
            <div className="lg:col-span-5">
              <div className="rounded-2xl border border-border bg-surface-elevated p-5 shadow-soft">
                {/* Founder Identity Card Preview */}
                <div className="flex items-start justify-between gap-3 border-b border-border pb-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-12 w-12 items-center justify-center rounded-full bg-accent-soft font-display text-sm font-bold text-accent">
                      AR
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="font-display text-sm font-bold text-ink">
                          Alex Rivera
                        </span>
                        <BadgeCheck className="h-4 w-4 text-accent" />
                      </div>
                      <p className="text-xs text-ink-muted">
                        Co-Founder &amp; CEO · CloudForge AI
                      </p>
                    </div>
                  </div>
                  <PillBadge tone="accent">Seed · Hiring</PillBadge>
                </div>

                {/* Visual Milestone / Reel Preview */}
                <div className="mt-4 rounded-xl border border-border bg-surface p-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-ink">
                      Shipped v2.0 Realtime Inference Engine
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 font-mono text-[10px] font-medium text-accent">
                      <Play className="h-2.5 w-2.5" />
                      0:42 Reel
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-ink-muted">
                    Cut p95 latency by 62% across 140 design partners. Sharing a
                    quick architecture breakdown and opening two founding
                    engineer roles.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <PillBadge tone="success">Open to: Founding Engineers</PillBadge>
                    <PillBadge tone="neutral">#BuildInPublic</PillBadge>
                    <PillBadge tone="neutral">AI Infrastructure</PillBadge>
                  </div>
                </div>

                {/* Startup Signal Footer */}
                <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl border border-border bg-surface px-2 py-2.5">
                    <p className="font-mono text-sm font-bold text-ink">Seed</p>
                    <p className="text-[11px] text-ink-subtle">Stage</p>
                  </div>
                  <div className="rounded-xl border border-border bg-surface px-2 py-2.5">
                    <p className="font-mono text-sm font-bold text-ink">12</p>
                    <p className="text-[11px] text-ink-subtle">Team</p>
                  </div>
                  <div className="rounded-xl border border-border bg-surface px-2 py-2.5">
                    <p className="font-mono text-sm font-bold text-accent">
                      Gated
                    </p>
                    <p className="text-[11px] text-ink-subtle">Pitch Vault</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Three Product Pillars */}
        <section id="platform" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-accent">
              Unified Platform Architecture
            </p>
            <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-ink">
              Three ecosystems designed as one coherent experience.
            </h2>
          </div>

          <div className="mt-10 grid gap-5 md:grid-cols-3">
            {PILLARS.map((pillar) => {
              const Icon = pillar.icon;
              return (
                <article
                  key={pillar.title}
                  className="flex flex-col rounded-2xl border border-border bg-surface-elevated p-6 shadow-card transition-shadow hover:shadow-soft"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent-soft text-accent">
                      <Icon className="h-5 w-5" />
                    </div>
                    <PillBadge>{pillar.badge}</PillBadge>
                  </div>
                  <h3 className="mt-5 font-display text-lg font-semibold text-ink">
                    {pillar.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                    {pillar.description}
                  </p>
                </article>
              );
            })}
          </div>
        </section>

        {/* Startup Ecosystem Highlight */}
        <section
          id="ecosystem"
          className="border-y border-border bg-surface-elevated py-20"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="grid gap-10 lg:grid-cols-12 lg:items-center">
              <div className="lg:col-span-5">
                <p className="text-xs font-semibold uppercase tracking-wider text-accent">
                  Dedicated Startup Ecosystem
                </p>
                <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-ink">
                  Built around how real companies ship, recruit, and raise.
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-ink-muted">
                  Move beyond generic social feeds. Link your founder profile to
                  your startup page, document verifiable milestones, and share
                  sensitive fundraising materials strictly on your terms.
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-3 lg:col-span-7">
                {ECOSYSTEM_SIGNALS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.label}
                      className="rounded-2xl border border-border bg-surface p-5"
                    >
                      <Icon className="h-5 w-5 text-accent" />
                      <h3 className="mt-3 font-display text-sm font-semibold text-ink">
                        {item.label}
                      </h3>
                      <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
                        {item.detail}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Security & Privacy Strip */}
        <section id="security" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <div className="rounded-2xl border border-border bg-surface-elevated p-6 sm:p-10">
            <div className="grid gap-8 md:grid-cols-2 md:items-center">
              <div>
                <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-accent">
                  <ShieldCheck className="h-4 w-4" />
                  Security by Architecture
                </div>
                <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">
                  Fail-closed PostgreSQL RLS across every table and bucket.
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-ink-muted">
                  Granular profile visibility, TOTP multi-factor authentication,
                  column-level privilege guards, bidirectional block isolation,
                  and magic-byte media verification protect every member by
                  default.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  {
                    label: "OAuth PKCE + TOTP MFA",
                    detail: "Google, LinkedIn OIDC, GitHub & email auth",
                  },
                  {
                    label: "Zero Privilege Escalation",
                    detail: "Protected role & verification columns in SQL",
                  },
                  {
                    label: "Strict CSP & Rate Limits",
                    detail: "Hardened HTTP headers and sliding-window caps",
                  },
                  {
                    label: "Responsive 3-Breakpoint UI",
                    detail: "Desktop, tablet, and mobile-native navigation",
                  },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-xl border border-border bg-surface p-4"
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                      <Lock className="h-3.5 w-3.5 text-accent" />
                      {item.label}
                    </div>
                    <p className="mt-1 text-xs text-ink-muted">{item.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border bg-surface-elevated py-8">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 text-xs text-ink-muted sm:flex-row sm:px-6">
          <div className="flex items-center gap-2">
            <BrandLogo size="xs" />
            <p>© {new Date().getFullYear()} The Founders. Built for builders.</p>
          </div>
          <div className="flex items-center gap-4">
            <Link href="/privacy" className="hover:text-ink">
              Privacy
            </Link>
            <Link href="/terms" className="hover:text-ink">
              Terms
            </Link>
            <Link href="/login" className="hover:text-ink">
              Sign in
            </Link>
            <Link href="/api/v1/health" className="hover:text-ink">
              System status
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
