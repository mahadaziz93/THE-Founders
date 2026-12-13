"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Bell,
  Briefcase,
  Check,
  CheckCheck,
  CornerDownRight,
  Heart,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  MessageSquare,
  Sparkles,
  ThumbsUp,
  Trash2,
  UserCheck,
  UserPlus,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { UserAvatar } from "@/components/ui/avatar";
import {
  Panel,
  PanelBody,
  PanelHeader,
  PanelSubtitle,
  PanelTitle,
  PillBadge,
} from "@/components/ui/surface";
import type { NotificationTypeEnum } from "@/types/database.types";
import type { NotificationItem } from "../queries";
import {
  deleteNotificationAction,
  loadMoreNotificationsAction,
  markAllNotificationsReadAction,
  markNotificationReadAction,
} from "../actions";

const TYPE_ICONS: Record<
  NotificationTypeEnum,
  React.ComponentType<{ className?: string }>
> = {
  follow: UserPlus,
  connection_request: UserPlus,
  connection_accepted: UserCheck,
  skill_endorsement: ThumbsUp,
  post_like: Heart,
  post_comment: MessageSquare,
  comment_reply: CornerDownRight,
  new_message: Mail,
  pitch_interest: Briefcase,
  pitch_access_request: Lock,
  pitch_access_granted: KeyRound,
  system: Sparkles,
};

function formatTimeLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const diffDays = Math.floor(diffHrs / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString();
}

export function NotificationsFeed({
  schemaReady,
  items,
  unreadCount,
  initialHasMore = false,
  initialNextCursor = null,
}: {
  schemaReady: boolean;
  items: NotificationItem[];
  unreadCount: number;
  initialHasMore?: boolean;
  initialNextCursor?: string | null;
}) {
  const router = useRouter();
  const [feedItems, setFeedItems] = React.useState<NotificationItem[]>(items);
  const [currentUnreadCount, setCurrentUnreadCount] =
    React.useState<number>(unreadCount);
  const [hasMore, setHasMore] = React.useState<boolean>(initialHasMore);
  const [nextCursor, setNextCursor] = React.useState<string | null>(
    initialNextCursor
  );
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const hasLoadedExtraRef = React.useRef(false);
  const dismissedIdsRef = React.useRef<Set<string>>(new Set());

  React.useEffect(() => {
    setCurrentUnreadCount(unreadCount);
    setFeedItems((prev) => {
      const freshFirstPage = items.filter(
        (item) => !dismissedIdsRef.current.has(item.id)
      );
      if (!hasLoadedExtraRef.current) {
        return freshFirstPage;
      }
      const refreshedIds = new Set(freshFirstPage.map((item) => item.id));
      const preservedOlder = prev.filter(
        (item) =>
          !refreshedIds.has(item.id) && !dismissedIdsRef.current.has(item.id)
      );
      return [...freshFirstPage, ...preservedOlder];
    });
    if (!hasLoadedExtraRef.current) {
      setHasMore(initialHasMore);
      setNextCursor(initialNextCursor);
    }
  }, [items, unreadCount, initialHasMore, initialNextCursor]);

  async function handleMarkRead(id: string) {
    setBusyId(id);
    setError(null);
    const res = await markNotificationReadAction(id);
    setBusyId(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    const readAt = new Date().toISOString();
    const wasUnread = feedItems.some(
      (item) => item.id === id && item.readAt === null
    );
    setFeedItems((prev) =>
      prev.map((item) =>
        item.id === id && item.readAt === null ? { ...item, readAt } : item
      )
    );
    if (wasUnread) {
      setCurrentUnreadCount((prev) => Math.max(0, prev - 1));
    }
    router.refresh();
  }

  async function handleMarkAllRead() {
    setBusyId("all");
    setError(null);
    const res = await markAllNotificationsReadAction();
    setBusyId(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    const readAt = new Date().toISOString();
    setFeedItems((prev) =>
      prev.map((item) => (item.readAt === null ? { ...item, readAt } : item))
    );
    setCurrentUnreadCount(0);
    router.refresh();
  }

  async function handleDelete(id: string) {
    setBusyId(id);
    setError(null);
    const res = await deleteNotificationAction(id);
    setBusyId(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    dismissedIdsRef.current.add(id);
    const target = feedItems.find((item) => item.id === id);
    setFeedItems((prev) => prev.filter((item) => item.id !== id));
    if (target && target.readAt === null) {
      setCurrentUnreadCount((prev) => Math.max(0, prev - 1));
    }
    router.refresh();
  }

  async function handleLoadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    const res = await loadMoreNotificationsAction({
      cursor: nextCursor,
      limit: 20,
    });
    setLoadingMore(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }

    hasLoadedExtraRef.current = true;
    setCurrentUnreadCount(res.data.unreadCount);
    setFeedItems((prev) => {
      const seen = new Set(prev.map((item) => item.id));
      const appended = res.data.items.filter(
        (item) => !seen.has(item.id) && !dismissedIdsRef.current.has(item.id)
      );
      return [...prev, ...appended];
    });
    setHasMore(res.data.hasMore);
    setNextCursor(res.data.nextCursor);
  }

  return (
    <div className="space-y-5">
      <Panel>
        <PanelHeader className="flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <PanelTitle className="text-2xl">Notifications</PanelTitle>
              {currentUnreadCount > 0 ? (
                <PillBadge tone="accent">
                  {currentUnreadCount} unread
                </PillBadge>
              ) : null}
            </div>
            <PanelSubtitle>
              Stay updated on followers, connections, direct messages, Pitch
              Vault access requests and interests, and post activity.
            </PanelSubtitle>
          </div>
          {currentUnreadCount > 0 ? (
            <Button
              type="button"
              tone="outline"
              size="sm"
              disabled={busyId !== null}
              onClick={handleMarkAllRead}
            >
              <CheckCheck className="h-4 w-4" />
              Mark all read
            </Button>
          ) : null}
        </PanelHeader>

        <PanelBody className="space-y-3">
          {!schemaReady ? (
            <div
              role="status"
              className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning/10 p-4 text-xs text-ink"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <div className="space-y-1">
                <p className="font-semibold">
                  Database migrations not yet applied
                </p>
                <p className="text-ink-muted">
                  Apply migrations{" "}
                  <code className="font-mono">0001</code>–
                  <code className="font-mono">0006</code> in{" "}
                  <code className="font-mono">supabase/migrations/</code> to
                  enable automatic notifications for follows, connections, and
                  endorsements.
                </p>
              </div>
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="text-xs font-medium text-danger">
              {error}
            </p>
          ) : null}

          {feedItems.length === 0 ? (
            <div className="flex flex-col items-center py-12 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-subtle text-ink-subtle">
                <Bell className="h-6 w-6" />
              </div>
              <h2 className="mt-3 font-display text-base font-semibold text-ink">
                You are all caught up
              </h2>
              <p className="mt-1 max-w-sm text-xs text-ink-muted">
                When founders follow you, connect with you, endorse your skills,
                or engage with your posts, updates will appear here.
              </p>
            </div>
          ) : (
            <>
              <ul className="divide-y divide-border rounded-xl border border-border overflow-hidden">
                {feedItems.map((item) => {
                  const Icon = TYPE_ICONS[item.type] ?? Bell;
                  const isUnread = item.readAt === null;
                  const safeHref =
                    item.actionUrl && item.actionUrl.startsWith("/")
                      ? item.actionUrl
                      : null;

                  return (
                    <li
                      key={item.id}
                      className={cn(
                        "flex items-start justify-between gap-3 p-4 transition-colors",
                        isUnread ? "bg-accent-soft/40" : "bg-surface-elevated"
                      )}
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        {item.actor ? (
                          <Link
                            href={`/u/${item.actor.username}`}
                            className="shrink-0"
                          >
                            <UserAvatar
                              src={item.actor.avatarUrl}
                              name={item.actor.fullName}
                              size="md"
                            />
                          </Link>
                        ) : (
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
                            <Icon className="h-4 w-4" />
                          </span>
                        )}

                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2">
                            {isUnread ? (
                              <span
                                aria-label="Unread"
                                className="h-2 w-2 shrink-0 rounded-full bg-accent"
                              />
                            ) : null}
                            {safeHref ? (
                              <Link
                                href={safeHref}
                                onClick={() => {
                                  if (isUnread) void handleMarkRead(item.id);
                                }}
                                className="text-sm font-semibold text-ink hover:text-accent hover:underline"
                              >
                                {item.title}
                              </Link>
                            ) : (
                              <p className="text-sm font-semibold text-ink">
                                {item.title}
                              </p>
                            )}
                          </div>
                          {item.body ? (
                            <p className="text-xs leading-relaxed text-ink-muted">
                              {item.body}
                            </p>
                          ) : null}
                          <p className="text-[11px] text-ink-subtle">
                            {formatTimeLabel(item.createdAt)}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        {isUnread ? (
                          <Button
                            type="button"
                            tone="ghost"
                            size="icon"
                            aria-label="Mark as read"
                            title="Mark as read"
                            disabled={busyId !== null}
                            onClick={() => handleMarkRead(item.id)}
                          >
                            <Check className="h-4 w-4 text-accent" />
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          tone="ghost"
                          size="icon"
                          aria-label="Dismiss notification"
                          title="Dismiss"
                          disabled={busyId !== null}
                          onClick={() => handleDelete(item.id)}
                        >
                          <Trash2 className="h-4 w-4 text-ink-subtle hover:text-danger" />
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {hasMore && nextCursor ? (
                <div className="flex justify-center pt-2">
                  <Button
                    type="button"
                    tone="outline"
                    size="sm"
                    disabled={loadingMore || busyId !== null}
                    onClick={handleLoadMore}
                  >
                    {loadingMore ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Loading notifications...
                      </>
                    ) : (
                      "Load older notifications"
                    )}
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </PanelBody>
      </Panel>
    </div>
  );
}
