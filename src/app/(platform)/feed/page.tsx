import type { Metadata } from "next";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Bookmark,
  CheckCircle2,
  Circle,
  Compass,
  UserPlus,
} from "lucide-react";
import {
  getCurrentUserProfile,
  getHasVerifiedMfa,
} from "@/features/profiles/queries";
import { evaluateSecurityChecklist } from "@/features/profiles/schemas";
import { getNetworkSnapshot } from "@/features/network/queries";
import { getUnreadNotificationCount } from "@/features/notifications/queries";
import { FounderPersonCard } from "@/features/network/components/founder-person-card";
import { getPersonalizedFeed } from "@/features/feed/queries";
import { FeedStream } from "@/features/feed/components/feed-stream";
import { isSupabaseConfigured } from "@/lib/env";
import { formatCompactNumber, ROLE_LABELS } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Panel,
  PanelBody,
  PanelHeader,
  PanelSubtitle,
  PanelTitle,
  PillBadge,
} from "@/components/ui/surface";

export const metadata: Metadata = {
  title: "Feed",
};

export default async function DashboardHomePage() {
  const current = await getCurrentUserProfile();
  const configured = isSupabaseConfigured();

  const [snapshot, unreadCount, hasVerifiedMfa, initialFeed] = current
    ? await Promise.all([
        getNetworkSnapshot(current.userId),
        getUnreadNotificationCount(current.userId),
        getHasVerifiedMfa(),
        getPersonalizedFeed(current.userId, { mode: "for_you", limit: 15 }),
      ])
    : [
        null,
        0,
        false,
        {
          schemaReady: configured,
          items: [],
          hasMore: false,
          nextCursor: null,
        },
      ];

  const securityItem = evaluateSecurityChecklist(
    current?.profile,
    hasVerifiedMfa
  );

  const checklist = [
    {
      label: "Claim unique @username and complete onboarding",
      done: Boolean(current?.profile.onboarding_completed),
      href: "/onboarding",
    },
    {
      label: "Add a professional headline and short founder bio",
      done: Boolean(current?.profile.headline && current?.profile.bio),
      href: "/settings",
    },
    {
      label: "Upload a profile photo or cover image",
      done: Boolean(current?.profile.avatar_path),
      href: current ? `/u/${current.profile.username}` : "/settings",
    },
    {
      label: securityItem.label,
      done: securityItem.done,
      href: securityItem.href,
    },
  ];

  const remainingSetupItems = checklist.filter((item) => !item.done).length;

  return (
    <div className="space-y-6">
      {/* Executive Welcome & Network KPI Header */}
      <Panel>
        <PanelHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <PillBadge tone="accent">The Home of Founders</PillBadge>
              {current ? (
                <PillBadge>
                  {ROLE_LABELS[current.profile.primary_role] ?? "Founder"}
                </PillBadge>
              ) : null}
            </div>
            {current ? (
              <div className="flex items-center gap-2">
                <Button asChild tone="outline" size="sm">
                  <Link href="/saved">
                    <Bookmark className="h-3.5 w-3.5" />
                    Saved
                  </Link>
                </Button>
                <Button asChild tone="outline" size="sm">
                  <Link href={`/u/${current.profile.username}`}>
                    My profile
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
                <Button asChild size="sm">
                  <Link href="/network?tab=discover">Find founders</Link>
                </Button>
              </div>
            ) : null}
          </div>

          <PanelTitle className="mt-2 text-2xl">
            {current
              ? `Welcome back, ${current.profile.full_name || `@${current.profile.username}`}`
              : "Welcome to The Founders"}
          </PanelTitle>
          <PanelSubtitle>
            {current?.profile.headline ??
              (configured
                ? "Share build-in-public milestones, follow ambitious founders, and grow your startup network."
                : "Configure your Supabase credentials in .env.local to activate live authentication and networking.")}
          </PanelSubtitle>
        </PanelHeader>

        <PanelBody className="space-y-4">
          {current && snapshot && !snapshot.schemaReady ? (
            <div
              role="status"
              className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning/10 p-4 text-xs text-ink"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <div className="space-y-1">
                <p className="font-semibold">
                  Database migrations pending approval
                </p>
                <p className="text-ink-muted">
                  Supabase migrations <code className="font-mono">0001</code>–
                  <code className="font-mono">0010</code> have not been applied
                  to your hosted project yet. Networking counts, suggested
                  founders, and feed posts will populate automatically once
                  applied.
                </p>
              </div>
            </div>
          ) : null}

          {/* KPI Strip */}
          {current ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Link
                href="/network?tab=connections"
                className="rounded-xl border border-border bg-surface p-3.5 transition-colors hover:border-accent/40"
              >
                <p className="font-mono text-xl font-bold text-ink">
                  {formatCompactNumber(current.profile.connections_count)}
                </p>
                <p className="text-xs text-ink-muted">Connections</p>
              </Link>
              <Link
                href="/network?tab=followers"
                className="rounded-xl border border-border bg-surface p-3.5 transition-colors hover:border-accent/40"
              >
                <p className="font-mono text-xl font-bold text-ink">
                  {formatCompactNumber(current.profile.followers_count)}
                </p>
                <p className="text-xs text-ink-muted">Followers</p>
              </Link>
              <Link
                href="/network?tab=requests"
                className="rounded-xl border border-border bg-surface p-3.5 transition-colors hover:border-accent/40"
              >
                <p className="font-mono text-xl font-bold text-accent">
                  {snapshot?.incomingRequests.length ?? 0}
                </p>
                <p className="text-xs text-ink-muted">Pending requests</p>
              </Link>
              <Link
                href="/notifications"
                className="rounded-xl border border-border bg-surface p-3.5 transition-colors hover:border-accent/40"
              >
                <p className="font-mono text-xl font-bold text-ink">
                  {unreadCount}
                </p>
                <p className="text-xs text-ink-muted">Unread alerts</p>
              </Link>
            </div>
          ) : null}
        </PanelBody>
      </Panel>

      {/* Incoming Connection Requests Quick Actions */}
      {current && snapshot && snapshot.incomingRequests.length > 0 ? (
        <Panel>
          <PanelHeader className="flex-row items-center justify-between">
            <div className="flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-accent" />
              <PanelTitle>
                Incoming Connection Requests ({snapshot.incomingRequests.length})
              </PanelTitle>
            </div>
            <Link
              href="/network?tab=requests"
              className="text-xs font-medium text-accent hover:underline"
            >
              Manage all
            </Link>
          </PanelHeader>
          <PanelBody className="space-y-3">
            {snapshot.incomingRequests.slice(0, 3).map((person) => (
              <FounderPersonCard
                key={person.id}
                person={person}
                viewerId={current.userId}
                compact
              />
            ))}
          </PanelBody>
        </Panel>
      ) : null}

      {/* Phase 3 Social Feed: Post Composer, For You / Following, Carousels, Likes & Comments */}
      {current ? (
        <FeedStream
          mode="home"
          viewerId={current.userId}
          composerAuthor={{
            fullName:
              current.profile.full_name || `@${current.profile.username}`,
            avatarUrl: current.avatarUrl,
          }}
          initialFeed={initialFeed}
        />
      ) : null}

      {/* Suggested Founders Section (Visible on all viewports) */}
      {current && snapshot ? (
        <Panel>
          <PanelHeader className="flex-row items-center justify-between">
            <div className="flex items-center gap-2">
              <Compass className="h-5 w-5 text-accent" />
              <PanelTitle>Suggested People</PanelTitle>
            </div>
            <Link
              href="/network?tab=discover"
              className="text-xs font-medium text-accent hover:underline"
            >
              View directory
            </Link>
          </PanelHeader>
          <PanelBody className="space-y-3">
            {snapshot.suggestions.length === 0 ? (
              <p className="text-xs leading-relaxed text-ink-muted">
                {snapshot.schemaReady
                  ? "No additional public founder profiles match yet. As new entrepreneurs join and complete onboarding, recommendations based on shared industries will appear here."
                  : "Apply the prepared SQL migrations to query real founder recommendations."}
              </p>
            ) : (
              snapshot.suggestions.slice(0, 4).map((person) => (
                <FounderPersonCard
                  key={person.id}
                  person={person}
                  viewerId={current.userId}
                  compact
                />
              ))
            )}
          </PanelBody>
        </Panel>
      ) : null}

      {/* Profile Completion Checklist */}
      {remainingSetupItems > 0 ? (
        <Panel>
          <PanelHeader>
            <div className="flex items-center justify-between gap-2">
              <PanelTitle>Profile &amp; Security Checklist</PanelTitle>
              <Link
                href="/notifications"
                className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
              >
                <Bell className="h-3.5 w-3.5" />
                Notifications
              </Link>
            </div>
          </PanelHeader>
          <PanelBody className="space-y-2.5">
            {checklist.map((item) => (
              <Link
                key={item.label}
                href={item.href}
                className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm transition-colors hover:border-accent/40"
              >
                <span className="flex items-center gap-3">
                  {item.done ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
                  ) : (
                    <Circle className="h-4 w-4 shrink-0 text-ink-subtle" />
                  )}
                  <span
                    className={
                      item.done
                        ? "text-ink-muted line-through"
                        : "font-medium text-ink"
                    }
                  >
                    {item.label}
                  </span>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 text-ink-subtle" />
              </Link>
            ))}
          </PanelBody>
        </Panel>
      ) : null}
    </div>
  );
}
