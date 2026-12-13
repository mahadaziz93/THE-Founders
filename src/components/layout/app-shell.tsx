"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell,
  Bookmark,
  Briefcase,
  Clapperboard,
  FolderLock,
  Home,
  MessageSquare,
  Rocket,
  Settings,
  User as UserIcon,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { BrandLogo } from "@/components/shared/brand-logo";
import { PRIMARY_NAV_ITEMS, type NavItem } from "./nav-items";
import { ThemeToggle } from "./theme-provider";
import { UserProfileMenu } from "./user-profile-menu";
import { Button } from "@/components/ui/button";
import { PillBadge } from "@/components/ui/surface";
import {
  InboxRealtimeProvider,
  useInboxRealtime,
} from "@/features/messaging/components/inbox-realtime-provider";

export interface ShellUserSummary {
  id: string;
  username: string;
  fullName: string;
  headline: string | null;
  avatarUrl: string | null;
  primaryRole: string;
  isVerified: boolean;
}

const ICONS: Record<
  NavItem["iconName"],
  React.ComponentType<{ className?: string }>
> = {
  home: Home,
  bookmark: Bookmark,
  clapperboard: Clapperboard,
  rocket: Rocket,
  users: Users,
  briefcase: Briefcase,
  vault: FolderLock,
  message: MessageSquare,
  bell: Bell,
  settings: Settings,
};

interface AppShellProps {
  user: ShellUserSummary | null;
  unreadNotifications?: number;
  unreadMessages?: number;
  pendingRequests?: number;
  signOutAction?: () => Promise<void>;
  rightRail?: React.ReactNode;
  children: React.ReactNode;
}

export function AppShell({
  user,
  unreadNotifications = 0,
  unreadMessages = 0,
  pendingRequests = 0,
  signOutAction,
  rightRail,
  children,
}: AppShellProps) {
  return (
    <InboxRealtimeProvider
      currentUserId={user?.id ?? null}
      initialUnreadMessages={unreadMessages}
      initialUnreadNotifications={unreadNotifications}
    >
      <AppShellInner
        user={user}
        pendingRequests={pendingRequests}
        signOutAction={signOutAction}
        rightRail={rightRail}
      >
        {children}
      </AppShellInner>
    </InboxRealtimeProvider>
  );
}

function AppShellInner({
  user,
  pendingRequests = 0,
  signOutAction,
  rightRail,
  children,
}: Omit<AppShellProps, "unreadNotifications" | "unreadMessages">) {
  const pathname = usePathname();
  const { unreadMessages, unreadNotifications } = useInboxRealtime();
  const profileHref = user ? `/u/${user.username}` : "/login";
  const isMessagesWorkspace =
    pathname === "/messages" || pathname.startsWith("/messages/");

  function getBadgeCount(href: string): number {
    if (href === "/notifications") return unreadNotifications;
    if (href === "/messages") return unreadMessages;
    if (href === "/network") return pendingRequests;
    return 0;
  }

  return (
    <div className="min-h-screen bg-surface text-ink">
      {/* Mobile Sticky Header */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-surface-elevated/95 px-4 backdrop-blur md:hidden">
        <Link
          href="/feed"
          className="flex items-center gap-2 font-display font-bold tracking-tight"
        >
          <BrandLogo size="sm" priority />
          <span>The Founders</span>
        </Link>
        <div className="flex items-center gap-1.5">
          <Link
            href="/pitches"
            aria-label="Pitch Vault"
            className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-subtle hover:text-ink"
          >
            <FolderLock className="h-4 w-4" />
          </Link>
          <Link
            href="/messages"
            aria-label="Messages"
            className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-subtle hover:text-ink"
          >
            <MessageSquare className="h-4 w-4" />
            {unreadMessages > 0 ? (
              <span className="absolute right-1.5 top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-accent px-1 font-mono text-[10px] font-bold text-accent-foreground">
                {unreadMessages > 9 ? "9+" : unreadMessages}
              </span>
            ) : null}
          </Link>
          <Link
            href="/notifications"
            aria-label="Notifications"
            className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-subtle hover:text-ink"
          >
            <Bell className="h-4 w-4" />
            {unreadNotifications > 0 ? (
              <span className="absolute right-1.5 top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-accent px-1 font-mono text-[10px] font-bold text-accent-foreground">
                {unreadNotifications > 9 ? "9+" : unreadNotifications}
              </span>
            ) : null}
          </Link>
          <ThemeToggle />
          {user ? (
            <UserProfileMenu
              user={user}
              signOutAction={signOutAction}
              compact
            />
          ) : (
            <Button asChild size="sm">
              <Link href="/login">Sign in</Link>
            </Button>
          )}
        </div>
      </header>

      <div className="mx-auto flex max-w-[1380px] gap-6 px-3 pb-20 pt-4 sm:px-6 md:pb-8 md:pt-6">
        {/* Desktop & Tablet Left Navigation Rail */}
        <aside className="hidden shrink-0 md:flex md:w-[72px] md:flex-col lg:w-[248px]">
          <div className="sticky top-6 flex h-[calc(100vh-3rem)] flex-col justify-between">
            <div className="flex flex-col gap-5">
              <div className="flex items-center justify-between px-2">
                <Link
                  href="/feed"
                  className="flex items-center gap-2.5 rounded-xl font-display text-lg font-bold tracking-tight text-ink focus-ring"
                >
                  <BrandLogo size="md" priority />
                  <span className="hidden lg:inline">The Founders</span>
                </Link>
                <div className="hidden lg:block">
                  <ThemeToggle />
                </div>
              </div>

              <nav
                aria-label="Primary navigation"
                className="flex flex-col gap-1"
              >
                {PRIMARY_NAV_ITEMS.map((item) => {
                  const Icon = ICONS[item.iconName];
                  const active =
                    pathname === item.href ||
                    pathname.startsWith(`${item.href}/`);
                  const badgeCount = getBadgeCount(item.href);

                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      title={item.label}
                      className={cn(
                        "group relative flex items-center justify-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors focus-ring lg:justify-between",
                        active
                          ? "bg-accent-soft text-accent"
                          : "text-ink-muted hover:bg-surface-subtle hover:text-ink"
                      )}
                    >
                      <span className="flex items-center gap-3">
                        <Icon className="h-5 w-5 shrink-0" />
                        <span className="hidden lg:inline">{item.label}</span>
                      </span>
                      {badgeCount > 0 ? (
                        <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-accent px-1.5 font-mono text-[11px] font-semibold text-accent-foreground">
                          {badgeCount > 99 ? "99+" : badgeCount}
                        </span>
                      ) : item.phaseTag ? (
                        <span className="hidden rounded-md bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-ink-subtle lg:inline">
                          {item.phaseTag}
                        </span>
                      ) : null}
                    </Link>
                  );
                })}
              </nav>
            </div>

            {/* Bottom Account Dropdown Menu */}
            <div className="border-t border-border pt-4">
              {user ? (
                <UserProfileMenu user={user} signOutAction={signOutAction} />
              ) : (
                <div className="hidden flex-col gap-2 lg:flex">
                  <Button asChild size="sm">
                    <Link href="/signup">Join The Founders</Link>
                  </Button>
                  <Button asChild tone="outline" size="sm">
                    <Link href="/login">Sign in</Link>
                  </Button>
                </div>
              )}
            </div>
          </div>
        </aside>

        {/* Center Main Canvas */}
        <main className="min-w-0 flex-1">{children}</main>

        {/* Right Context Rail (Desktop XL+, hidden on full-width Messages workspace) */}
        {!isMessagesWorkspace ? (
          <aside className="hidden w-[316px] shrink-0 xl:block">
            <div className="sticky top-6 flex flex-col gap-4">
              {rightRail}

              <div className="rounded-2xl border border-border bg-surface-elevated p-5 shadow-card">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold text-ink">
                    Platform Roadmap
                  </h3>
                  <PillBadge tone="accent">Phase 4 Active</PillBadge>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-ink-muted">
                  Pitch Vault, private deck sharing, realtime messaging, social
                  feed, and founder networking are live on The Founders.
                </p>
                <ul className="mt-3 space-y-2 text-xs text-ink-muted">
                  <li className="flex items-center justify-between">
                    <span>Pitch Vault &amp; Investor Access</span>
                    <span className="font-mono text-[11px] text-accent">
                      Live
                    </span>
                  </li>
                  <li className="flex items-center justify-between">
                    <span>Startups &amp; Short-Form Reels</span>
                    <span className="font-mono text-[11px] text-ink-subtle">
                      Planned
                    </span>
                  </li>
                  <li className="flex items-center justify-between">
                    <span>Trust, Moderation &amp; Scale</span>
                    <span className="font-mono text-[11px] text-ink-subtle">
                      Phase 5
                    </span>
                  </li>
                </ul>
              </div>
            </div>
          </aside>
        ) : null}
      </div>

      {/* Mobile Fixed Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 grid h-16 grid-cols-5 border-t border-border bg-surface-elevated/95 px-2 backdrop-blur md:hidden"
      >
        {[
          { label: "Home", href: "/feed", icon: Home, count: 0 },
          {
            label: "Network",
            href: "/network",
            icon: Users,
            count: pendingRequests,
          },
          {
            label: "Messages",
            href: "/messages",
            icon: MessageSquare,
            count: unreadMessages,
          },
          {
            label: "Alerts",
            href: "/notifications",
            icon: Bell,
            count: unreadNotifications,
          },
          { label: "Profile", href: profileHref, icon: UserIcon, count: 0 },
        ].map((item) => {
          const Icon = item.icon;
          const active =
            pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "relative flex flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-medium transition-colors",
                active ? "text-accent" : "text-ink-muted hover:text-ink"
              )}
            >
              <span className="relative">
                <Icon className="h-5 w-5" />
                {item.count > 0 ? (
                  <span className="absolute -right-2 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-accent px-1 font-mono text-[9px] font-bold text-accent-foreground">
                    {item.count > 9 ? "9+" : item.count}
                  </span>
                ) : null}
              </span>
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
