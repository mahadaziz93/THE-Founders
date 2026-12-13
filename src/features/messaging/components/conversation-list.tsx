"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BadgeCheck,
  BellOff,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  Users,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { UserAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { PillBadge } from "@/components/ui/surface";
import { loadMoreConversationsAction } from "../actions";
import { subscribeToInboxRealtime } from "../realtime";
import type {
  ConversationListItem,
  ConversationsPageResult,
  InboxRealtimeHandle,
  RealtimeInboxEvent,
} from "../types";
import {
  applyInboxEventToConversations,
  filterConversations,
  formatConversationTime,
  formatConversationTimeUtc,
  shouldScheduleInboxRefresh,
} from "../ui-state";
import { useInboxRealtime } from "./inbox-realtime-provider";
import { useIsHydrated } from "./use-is-hydrated";

export type InboxErrorRetryAction = "refresh" | "load_more";

export interface InboxErrorState {
  message: string;
  retryAction: InboxErrorRetryAction;
}

/**
 * Pure, batching-safe dispatcher for own-row `conversation_participants`
 * Realtime events (M-1). Evaluates refresh eligibility against `getItems()`
 * OUTSIDE React's `setItems` updater so React 18/19 automatic batching never
 * drops `INSERT` refreshes and state updaters remain 100% pure.
 */
export function dispatchInboxParticipantEvent(params: {
  event: RealtimeInboxEvent;
  getItems: () => ConversationListItem[];
  setItems: (
    updater: (prev: ConversationListItem[]) => ConversationListItem[]
  ) => void;
  scheduleRefresh: () => void;
}): boolean {
  const { event, getItems, setItems, scheduleRefresh } = params;
  if (event.source !== "conversation_participants") return false;

  const shouldRefresh = shouldScheduleInboxRefresh(getItems(), event);

  // Strictly pure React state updater — zero external variable mutations
  setItems((prev) => applyInboxEventToConversations(prev, event).items);

  if (shouldRefresh) {
    scheduleRefresh();
  }
  return shouldRefresh;
}

/**
 * Dispatches the error banner's Retry action to the exact failed operation
 * (L-4): retries `loadMore` when page 2+ pagination failed, or `refreshTop`
 * when a page-1 refresh failed.
 */
export function executeInboxErrorRetry(
  errorState: InboxErrorState | null,
  handlers: {
    refreshTop: () => Promise<void>;
    loadMore: () => Promise<void>;
  }
): Promise<void> | undefined {
  if (!errorState) return undefined;
  return errorState.retryAction === "load_more"
    ? handlers.loadMore()
    : handlers.refreshTop();
}

interface ConversationListProps {
  currentUserId: string;
  initialPage: ConversationsPageResult;
  activeConversationId?: string | null;
  readSync?: { conversationId: string; totalUnreadCount: number } | null;
}

export function ConversationList({
  currentUserId,
  initialPage,
  activeConversationId = null,
  readSync = null,
}: ConversationListProps) {
  const hydrated = useIsHydrated();
  const {
    hasProvider,
    setTotalUnreadMessages,
    subscribeInboxEvents,
  } = useInboxRealtime();

  const [items, setItems] = React.useState<ConversationListItem[]>(
    initialPage.items
  );
  const [hasMore, setHasMore] = React.useState(initialPage.hasMore);
  const [nextCursor, setNextCursor] = React.useState<string | null>(
    initialPage.nextCursor
  );
  const [totalUnread, setTotalUnread] = React.useState(
    initialPage.totalUnreadCount
  );
  const [query, setQuery] = React.useState("");
  const [unreadOnly, setUnreadOnly] = React.useState(false);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);
  const [errorState, setErrorState] = React.useState<InboxErrorState | null>(
    null
  );

  const itemsRef = React.useRef<ConversationListItem[]>(initialPage.items);
  const refreshTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const refreshInFlightRef = React.useRef(false);
  const loadMoreInFlightRef = React.useRef(false);

  React.useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  React.useEffect(() => {
    itemsRef.current = initialPage.items;
    setItems(initialPage.items);
    setHasMore(initialPage.hasMore);
    setNextCursor(initialPage.nextCursor);
    setTotalUnread(initialPage.totalUnreadCount);
    setErrorState(null);
    if (hasProvider) {
      setTotalUnreadMessages(initialPage.totalUnreadCount);
    }
  }, [initialPage, hasProvider, setTotalUnreadMessages]);

  React.useEffect(() => {
    if (!readSync) return;
    setItems((prev) =>
      prev.map((item) =>
        item.conversationId === readSync.conversationId
          ? { ...item, myUnreadCount: 0 }
          : item
      )
    );
    setTotalUnread(Math.max(0, readSync.totalUnreadCount));
  }, [readSync]);

  const refreshTopConversations = React.useCallback(async () => {
    if (refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    setRefreshing(true);
    setErrorState(null);
    try {
      const res = await loadMoreConversationsAction({ limit: 20 });
      if (!res.ok) {
        setErrorState({ message: res.error, retryAction: "refresh" });
        return;
      }
      setItems((prev) => {
        const freshIds = new Set(res.data.items.map((c) => c.conversationId));
        const olderKept = prev.filter((c) => !freshIds.has(c.conversationId));
        return [...res.data.items, ...olderKept];
      });
      setTotalUnread(res.data.totalUnreadCount);
      if (hasProvider) {
        setTotalUnreadMessages(res.data.totalUnreadCount);
      }
    } catch {
      setErrorState({
        message: "Could not refresh conversations right now.",
        retryAction: "refresh",
      });
    } finally {
      refreshInFlightRef.current = false;
      setRefreshing(false);
    }
  }, [hasProvider, setTotalUnreadMessages]);

  const scheduleTopRefresh = React.useCallback(() => {
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
    }
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null;
      void refreshTopConversations();
    }, 350);
  }, [refreshTopConversations]);

  const handleInboxEvent = React.useCallback(
    (event: RealtimeInboxEvent) => {
      dispatchInboxParticipantEvent({
        event,
        getItems: () => itemsRef.current,
        setItems,
        scheduleRefresh: scheduleTopRefresh,
      });
    },
    [scheduleTopRefresh]
  );

  // Use the shared InboxRealtimeProvider channel when inside AppShell so only
  // ONE private `inbox:<uid>` channel is opened; fall back safely if standalone.
  React.useEffect(() => {
    if (!initialPage.schemaReady) return;

    if (hasProvider) {
      return subscribeInboxEvents(handleInboxEvent);
    }

    let cancelled = false;
    let standaloneHandle: InboxRealtimeHandle | null = null;
    void subscribeToInboxRealtime({
      currentUserId,
      onInboxChange: (event) => {
        if (!cancelled) handleInboxEvent(event);
      },
    })
      .then((handle) => {
        if (cancelled) {
          void handle.unsubscribe();
          return;
        }
        standaloneHandle = handle;
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      if (standaloneHandle) {
        void standaloneHandle.unsubscribe();
      }
    };
  }, [
    currentUserId,
    initialPage.schemaReady,
    hasProvider,
    subscribeInboxEvents,
    handleInboxEvent,
  ]);

  React.useEffect(() => {
    return () => {
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
    };
  }, []);

  const handleLoadMore = React.useCallback(async () => {
    if (!nextCursor || loadMoreInFlightRef.current) return;
    loadMoreInFlightRef.current = true;
    setLoadingMore(true);
    setErrorState(null);
    try {
      const res = await loadMoreConversationsAction({
        cursor: nextCursor,
        limit: 20,
      });
      if (!res.ok) {
        setErrorState({ message: res.error, retryAction: "load_more" });
        return;
      }
      setItems((prev) => {
        const seen = new Set(prev.map((c) => c.conversationId));
        const appended = res.data.items.filter(
          (c) => !seen.has(c.conversationId)
        );
        return [...prev, ...appended];
      });
      setHasMore(res.data.hasMore);
      setNextCursor(res.data.nextCursor);
      setTotalUnread(res.data.totalUnreadCount);
      if (hasProvider) {
        setTotalUnreadMessages(res.data.totalUnreadCount);
      }
    } catch {
      setErrorState({
        message: "Could not load older conversations. Please retry.",
        retryAction: "load_more",
      });
    } finally {
      loadMoreInFlightRef.current = false;
      setLoadingMore(false);
    }
  }, [nextCursor, hasProvider, setTotalUnreadMessages]);

  const visibleItems = React.useMemo(
    () => filterConversations(items, query, { unreadOnly }),
    [items, query, unreadOnly]
  );

  return (
    <section
      aria-label="Conversations inbox"
      className="flex h-full flex-col bg-surface-elevated"
    >
      {/* Inbox Header */}
      <div className="border-b border-border px-4 py-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h1 className="font-display text-lg font-bold tracking-tight text-ink">
              Messages
            </h1>
            {totalUnread > 0 ? (
              <PillBadge tone="accent">{totalUnread} unread</PillBadge>
            ) : null}
          </div>
          <Button
            type="button"
            tone="ghost"
            size="icon"
            disabled={refreshing}
            onClick={() => void refreshTopConversations()}
            aria-label="Refresh conversations"
            title="Refresh conversations"
          >
            <RefreshCw
              className={cn("h-4 w-4", refreshing ? "animate-spin" : "")}
            />
          </Button>
        </div>

        {/* Search & Filter */}
        <div className="mt-3 flex items-center gap-2">
          <div className="relative flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search conversations..."
              aria-label="Search conversations"
              className="h-9 w-full rounded-xl border border-border-strong bg-surface pl-9 pr-8 text-xs text-ink placeholder:text-ink-subtle transition-colors focus-ring"
            />
            {query ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-0.5 text-ink-subtle hover:text-ink focus-ring"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => setUnreadOnly((prev) => !prev)}
            aria-pressed={unreadOnly}
            className={cn(
              "h-9 shrink-0 rounded-xl border px-3 text-xs font-medium transition-colors focus-ring",
              unreadOnly
                ? "border-accent/40 bg-accent-soft text-accent"
                : "border-border-strong bg-surface text-ink-muted hover:text-ink"
            )}
          >
            Unread
          </button>
        </div>
      </div>

      {/* Schema Not Ready Banner */}
      {!initialPage.schemaReady ? (
        <div className="p-4">
          <div
            role="status"
            className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning/10 p-3.5 text-xs text-ink"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
            <div className="space-y-1">
              <p className="font-semibold">
                Messaging migrations not yet applied
              </p>
              <p className="text-ink-muted">
                Apply Phase 4 migrations{" "}
                <code className="font-mono">0011</code>–
                <code className="font-mono">0014</code> to enable direct
                messaging and private Realtime channels.
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {/* Error State (L-4: retries exact failed operation — page 1 refresh vs pagination) */}
      {errorState ? (
        <div
          role="alert"
          className="mx-4 mt-3 flex items-center justify-between gap-2 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger"
        >
          <span>{errorState.message}</span>
          <button
            type="button"
            disabled={refreshing || loadingMore}
            onClick={() =>
              void executeInboxErrorRetry(errorState, {
                refreshTop: refreshTopConversations,
                loadMore: handleLoadMore,
              })
            }
            className="shrink-0 font-semibold underline disabled:opacity-50 focus-ring"
          >
            Retry
          </button>
        </div>
      ) : null}

      {/* Conversations List */}
      <div className="flex-1 overflow-y-auto">
        {items.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-subtle text-ink-subtle">
              <MessageSquare className="h-6 w-6" />
            </div>
            <h2 className="mt-3 font-display text-base font-semibold text-ink">
              No conversations yet
            </h2>
            <p className="mt-1 max-w-xs text-xs leading-relaxed text-ink-muted">
              Start a direct conversation from any founder&apos;s profile whose
              messaging preferences allow new messages.
            </p>
            <Button asChild tone="outline" size="sm" className="mt-4">
              <Link href="/network">
                <Users className="h-3.5 w-3.5" />
                Explore your network
              </Link>
            </Button>
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <p className="text-sm font-medium text-ink">
              No matching conversations
            </p>
            <p className="mt-1 text-xs text-ink-muted">
              {unreadOnly
                ? "You have no unread messages in loaded threads."
                : `No loaded conversations match "${query.trim()}".`}
            </p>
            <Button
              type="button"
              tone="ghost"
              size="sm"
              className="mt-3"
              onClick={() => {
                setQuery("");
                setUnreadOnly(false);
              }}
            >
              Reset filters
            </Button>
          </div>
        ) : (
          <ul className="divide-y divide-border" role="list">
            {visibleItems.map((conv) => {
              const isActive = conv.conversationId === activeConversationId;
              const isUnread = conv.myUnreadCount > 0;
              const previewText = conv.lastMessagePreview
                ? conv.lastMessageSenderId === currentUserId
                  ? `You: ${conv.lastMessagePreview}`
                  : conv.lastMessagePreview
                : "No messages yet";
              const timestampIso = conv.lastMessageAt ?? conv.createdAt;
              const timeLabel = hydrated
                ? formatConversationTime(timestampIso)
                : formatConversationTimeUtc(timestampIso);

              return (
                <li key={conv.conversationId}>
                  <Link
                    href={`/messages/${conv.conversationId}`}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "flex items-start gap-3 px-4 py-3.5 transition-colors focus-ring",
                      isActive
                        ? "bg-accent-soft/60"
                        : isUnread
                          ? "bg-accent-soft/20 hover:bg-surface-subtle"
                          : "hover:bg-surface-subtle"
                    )}
                  >
                    <UserAvatar
                      src={conv.partner.avatarUrl}
                      name={conv.partner.fullName}
                      size="md"
                      className="mt-0.5 shrink-0"
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1">
                          <span
                            className={cn(
                              "truncate text-sm",
                              isUnread
                                ? "font-bold text-ink"
                                : "font-semibold text-ink"
                            )}
                          >
                            {conv.partner.fullName}
                          </span>
                          {conv.partner.isVerified ? (
                            <BadgeCheck
                              aria-label="Verified founder"
                              className="h-3.5 w-3.5 shrink-0 text-accent"
                            />
                          ) : null}
                          {conv.isMuted ? (
                            <BellOff
                              aria-label="Muted conversation"
                              className="h-3 w-3 shrink-0 text-ink-subtle"
                            />
                          ) : null}
                        </div>

                        <time
                          dateTime={timestampIso}
                          className="shrink-0 text-[11px] text-ink-subtle"
                        >
                          {timeLabel}
                        </time>
                      </div>

                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <p
                          className={cn(
                            "truncate text-xs",
                            isUnread
                              ? "font-medium text-ink"
                              : "text-ink-muted"
                          )}
                        >
                          {previewText}
                        </p>
                        {isUnread ? (
                          <span
                            aria-label={`${conv.myUnreadCount} unread messages`}
                            className="inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-accent px-1.5 font-mono text-[10px] font-bold text-accent-foreground"
                          >
                            {conv.myUnreadCount > 99
                              ? "99+"
                              : conv.myUnreadCount}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}

        {hasMore && nextCursor ? (
          <div className="border-t border-border p-3 text-center">
            <Button
              type="button"
              tone="outline"
              size="sm"
              disabled={loadingMore}
              onClick={() => void handleLoadMore()}
              className="w-full"
            >
              {loadingMore ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Loading older conversations...
                </>
              ) : (
                "Load older conversations"
              )}
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
