import Link from "next/link";
import { Lock, Shield, UserCog } from "lucide-react";

const SETTINGS_LINKS = [
  { href: "/settings", label: "Profile", icon: UserCog },
  { href: "/settings/privacy", label: "Privacy & Safety", icon: Shield },
  { href: "/settings/security", label: "Security & MFA", icon: Lock },
];

export default function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
          Account Settings
        </h1>
        <p className="text-sm text-ink-muted">
          Manage your public identity, database-enforced privacy rules, and
          two-factor security.
        </p>
      </div>

      <nav
        aria-label="Settings navigation"
        className="flex flex-wrap gap-2 border-b border-border pb-3"
      >
        {SETTINGS_LINKS.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className="inline-flex items-center gap-2 rounded-xl border border-border bg-surface-elevated px-3.5 py-2 text-xs font-medium text-ink transition-colors hover:border-accent/50 hover:text-accent focus-ring"
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </Link>
          );
        })}
      </nav>

      {children}
    </div>
  );
}
