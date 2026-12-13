import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { ThemeToggle } from "@/components/layout/theme-provider";
import { BrandLogo } from "@/components/shared/brand-logo";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-surface text-ink lg:grid lg:grid-cols-12">
      {/* Brand Panel (Desktop) */}
      <aside className="relative hidden flex-col justify-between border-r border-border bg-surface-elevated p-10 lg:col-span-5 lg:flex">
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="flex items-center gap-2.5 font-display text-lg font-bold tracking-tight"
          >
            <BrandLogo size="md" priority />
            <span>The Founders</span>
          </Link>
          <ThemeToggle />
        </div>

        <div className="space-y-4">
          <p className="font-display text-3xl font-bold leading-tight tracking-tight text-ink">
            Build your venture in public alongside verified founders, operators,
            and early-stage backers.
          </p>
          <p className="text-sm leading-relaxed text-ink-muted">
            One platform connecting professional credibility, visual product
            storytelling, and structured startup discovery.
          </p>
        </div>

        <div className="flex items-center gap-2.5 rounded-xl border border-border bg-surface p-4 text-xs text-ink-muted">
          <ShieldCheck className="h-4 w-4 shrink-0 text-accent" />
          <span>
            Protected with Supabase Auth PKCE, TOTP MFA support, and PostgreSQL
            Row Level Security.
          </span>
        </div>
      </aside>

      {/* Interactive Auth Area */}
      <div className="flex min-h-screen flex-col justify-between p-4 sm:p-8 lg:col-span-7">
        <div className="flex items-center justify-between lg:hidden">
          <Link
            href="/"
            className="flex items-center gap-2 font-display text-base font-bold"
          >
            <BrandLogo size="sm" priority />
            <span>The Founders</span>
          </Link>
          <ThemeToggle />
        </div>

        <div className="mx-auto my-auto flex w-full max-w-md flex-col py-8">
          <div className="mb-5 hidden lg:block">
            <Link
              href="/"
              aria-label="The Founders home"
              className="inline-flex rounded-2xl focus-ring"
            >
              <BrandLogo size="lg" priority />
            </Link>
          </div>
          {children}
        </div>

        <p className="text-center text-xs text-ink-subtle">
          By continuing, you agree to respectful, verified participation across
          The Founders ecosystem.
        </p>
      </div>
    </div>
  );
}
