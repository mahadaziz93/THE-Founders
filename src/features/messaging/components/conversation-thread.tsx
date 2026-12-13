"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  AlertCircle,
  Archive,
  ArrowDown,
  ArrowLeft,
  BadgeCheck,
  Bell,
  BellOff,
  ExternalLink,
  Loader2,
  MoreVertical,
  RefreshCw,
  Wifi,
  WifiOff,
} from "lucide-react";
import { ROLE_LABELS } from "@/lib/utils";
import { UserAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  getMessageWithAttachmentsAction,
  loadMoreMessagesAction,
  markConversationReadAction,
  updateConversationPreferencesAction,
} from "../actions";
import { subscribeToConversationRealtime } from "../realtime";
import type {
  ConversationDetail,
  ConversationRealtimeHandle,
  MessageItem,
  MessagesPageResult,
  RealtimeChannelStatus,
} from "../types";
import {
  formatMessageDateDivider,
  isMessageReadByPartner,
  mergeMessagesChronologically,
  prependOlderMessages,
} from "../ui-state";
import { useInboxRealtime } from "./inbox-realtime-provider";
import { MessageBubble } from "./message-bubble";
import { MessageComposer } from "./message-composer";
import { useIsHydrated } from "./use-is-hydrated";

/**
 * Coordinates deferred read-receipt synchronization across browser tab
 * visibility transitions (L-3):
 * - Never marks incoming messages read while the tab is hidden.
 * - Marks pending unread messages read once the user returns to the visible tab.
 * - Avoids redundant calls when nothing arrived while hidden and restores the
 *   pending flag if the read RPC fails transiently.
 */
export function createVisibilityReadCoordinator(deps: {
  isDocumentVisible: () => boolean;
  markAsRead: () => Promise<boolean>;
}) {
  let pendingReadOnVisible = false;

  const flushIfVisible = async (): Promise<boolean> => {
    if (!pendingReadOnVisible || !deps.isDocumentVisible()) {
      return false;
    }
    pendingReadOnVisible = false;
    const ok = await deps.markAsRead();
    if (!ok) {
      pendingReadOnVisible = true;
    }
    return ok;
  };

  return {
    handleIncomingUnread(): Promise<boolean> {
      pendingReadOnVisible = true;
      return flushIfVisible();
    },
    handleVisibilityChange(): Promise<boolean> {
      return flushIfVisible();
    },
    hasPendingRead(): boolean {
      return pendingReadOnVisible;
    },
    clearPending(): void {
      pendingReadOnVisible = false;
    },
  };
}

interface ConversationThreadProps {
  currentUserId: string;
  initialDetail: ConversationDetail;
  initialMessagesPage: MessagesPageResult;
  onConversationRead?: (conversationId: string, totalUnreadCount: number) => void;
}

export function ConversationThread({
  currentUserId,
  initialDetail,
  initialMessagesPage,
  onConversationRead,
}: ConversationThreadProps) {
  const router = useRouter();
  const hydrated = useIsHydrated();
  const {
    hasProvider,
    setTotalUnreadMessages,
    reconcileUnreadNotifications,
  } = useInboxRealtime();

  const [detail, setDetail] = React.useState<ConversationDetail>(initialDetail);
  const [messages, setMessages] = React.useState<MessageItem[]>(
    initialMessagesPage.items
  );
  const [hasMore, setHasMore] = React.useState(initialMessagesPage.hasMore);
  const [nextCursor, setNextCursor] = React.useState<string | null>(
    initialMessagesPage.nextCursor
  );
  const [loadingOlder, setLoadingOlder] = React.useState(false);
  const [olderError, setOlderError] = React.useState<string | null>(null);

  const [partnerLastReadAt, setPartnerLastReadAt] = React.useState<
    string | null
  >(initialDetail.partnerLastReadAt);
  const [partnerLastReadMessageId, setPartnerLastReadMessageId] =
    React.useState<string | null>(initialDetail.partnerLastReadMessageId);
  const [isPartnerTyping, setIsPartnerTyping] = React.useState(false);
  const [isPartnerActive, setIsPartnerActive] = React.useState(false);
  const [channelStatus, setChannelStatus] = React.useState<
    RealtimeChannelStatus | "CONNECTING" | "IDLE"
  >(initialDetail.canSend ? "CONNECTING" : "IDLE");
  const [reconnectAttempt, setReconnectAttempt] = React.useState(0);

  const [prefBusy, setPrefBusy] = React.useState(false);
  const [prefError, setPrefError] = React.useState<string | null>(null);
  const [hasUnseenBelow, setHasUnseenBelow] = React.useState(false);

  const scrollContainerRef = React.useRef<HTMLDivElement>(null);
  const scrollAnchorRef = React.useRef<{
    prevHeight: number;
    prevTop: number;
  } | null>(null);
  const shouldStickToBottomRef = React.useRef(true);
  const realtimeHandleRef = React.useRef<ConversationRealtimeHandle | null>(
    null
  );
  const markReadInFlightRef = React.useRef(false);

  // Sync state when navigating between conversations
  React.useEffect(() => {
    setDetail(initialDetail);
    setMessages(initialMessagesPage.items);
    setHasMore(initialMessagesPage.hasMore);
    setNextCursor(initialMessagesPage.nextCursor);
    setPartnerLastReadAt(initialDetail.partnerLastReadAt);
    setPartnerLastReadMessageId(initialDetail.partnerLastReadMessageId);
    setIsPartnerTyping(false);
    setIsPartnerActive(false);
    setOlderError(null);
    setPrefError(null);
    setHasUnseenBelow(false);
    shouldStickToBottomRef.current = true;
    scrollAnchorRef.current = null;
  }, [initialDetail, initialMessagesPage]);

  const scrollToBottom = React.useCallback((behavior: ScrollBehavior = "auto") => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    setHasUnseenBelow(false);
  }, []);

  // Preserve exact scroll offset when prepending older messages, or snap to bottom on new arrival
  React.useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    if (scrollAnchorRef.current) {
      const { prevHeight, prevTop } = scrollAnchorRef.current;
      scrollAnchorRef.current = null;
      const heightDelta = el.scrollHeight - prevHeight;
      el.scrollTop = prevTop + Math.max(0, heightDelta);
      return;
    }

    if (shouldStickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      setHasUnseenBelow(false);
    }
  }, [messages]);

  const markAsRead = React.useCallback(async (): Promise<boolean> => {
    if (markReadInFlightRef.current) return false;
    markReadInFlightRef.current = true;
    try {
      const res = await markConversationReadAction({
        conversationId: detail.conversationId,
      });
      if (res.ok) {
        setDetail((prev) => ({ ...prev, myUnreadCount: 0 }));
        if (hasProvider) {
          setTotalUnreadMessages(res.data.totalUnreadCount);
          // M-2: Reconcile unread notification badge since mark_conversation_read
          // clears any coalesced `new_message` notification for this thread.
          reconcileUnreadNotifications();
        }
        onConversationRead?.(detail.conversationId, res.data.totalUnreadCount);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      markReadInFlightRef.current = false;
    }
  }, [
    detail.conversationId,
    hasProvider,
    setTotalUnreadMessages,
    reconcileUnreadNotifications,
    onConversationRead,
  ]);

  const visibilityReadCoordinatorRef = React.useRef<ReturnType<
    typeof createVisibilityReadCoordinator
  > | null>(null);

  // L-3: Register & cleanly remove `visibilitychange` listener so messages
  // received while tab is hidden are marked read as soon as the user returns.
  React.useEffect(() => {
    const coordinator = createVisibilityReadCoordinator({
      isDocumentVisible: () =>
        typeof document === "undefined" ||
        document.visibilityState === "visible",
      markAsRead,
    });
    visibilityReadCoordinatorRef.current = coordinator;

    const handleVisibilityChange = () => {
      void coordinator.handleVisibilityChange();
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    return () => {
      coordinator.clearPending();
      if (visibilityReadCoordinatorRef.current === coordinator) {
        visibilityReadCoordinatorRef.current = null;
      }
      if (typeof document !== "undefined") {
        document.removeEventListener(
          "visibilitychange",
          handleVisibilityChange
        );
      }
    };
  }, [detail.conversationId, markAsRead]);

  // Automatically clear unread count on opening a thread with unread messages
  // (deferred until visible if opened in a background tab).
  React.useEffect(() => {
    if (initialDetail.myUnreadCount > 0) {
      void visibilityReadCoordinatorRef.current?.handleIncomingUnread();
    }
  }, [initialDetail.conversationId, initialDetail.myUnreadCount]);

  const hydrateAttachmentsForMessage = React.useCallback(
    async (messageId: string) => {
      const res = await getMessageWithAttachmentsAction({
        conversationId: detail.conversationId,
        messageId,
      });
      if (res.ok && res.data.message) {
        setMessages((prev) =>
          mergeMessagesChronologically(prev, res.data.message!)
        );
      }
    },
    [detail.conversationId]
  );

  // Subscribe to private, conversation-scoped Realtime channel ONLY when eligible
  React.useEffect(() => {
    if (!detail.canSend) {
      setChannelStatus("IDLE");
      setIsPartnerActive(false);
      setIsPartnerTyping(false);
      return;
    }

    let cancelled = false;
    let activeHandle: ConversationRealtimeHandle | null = null;
    setChannelStatus("CONNECTING");

    void subscribeToConversationRealtime({
      conversationId: detail.conversationId,
      currentUserId,
      trackPresence: true,
      onMessage: (event) => {
        if (cancelled) return;

        const el = scrollContainerRef.current;
        const nearBottom =
          !el || el.scrollHeight - el.scrollTop - el.clientHeight < 140;

        shouldStickToBottomRef.current = event.message.isOwn || nearBottom;
        if (!shouldStickToBottomRef.current && event.eventType === "INSERT") {
          setHasUnseenBelow(true);
        }

        setMessages((prev) => mergeMessagesChronologically(prev, event.message));

        if (event.requiresAttachmentHydration) {
          void hydrateAttachmentsForMessage(event.message.id);
        }

        if (event.eventType === "INSERT" && !event.message.isOwn) {
          void visibilityReadCoordinatorRef.current?.handleIncomingUnread();
        }
      },
      onReadReceipt: (receipt) => {
        if (cancelled) return;
        if (receipt.userId.toLowerCase() !== currentUserId.toLowerCase()) {
          setPartnerLastReadAt(receipt.lastReadAt);
          setPartnerLastReadMessageId(receipt.lastReadMessageId);
        }
      },
      onTypingChange: (event) => {
        if (cancelled) return;
        setIsPartnerTyping(event.isTyping);
      },
      onPeerPresenceChange: (active) => {
        if (cancelled) return;
        setIsPartnerActive(active);
      },
      onStatusChange: (status) => {
        if (cancelled) return;
        setChannelStatus(status);
      },
    })
      .then((handle) => {
        if (cancelled) {
          void handle.unsubscribe();
          return;
        }
        activeHandle = handle;
        realtimeHandleRef.current = handle;
      })
      .catch(() => {
        if (!cancelled) {
          setChannelStatus("CHANNEL_ERROR");
        }
      });

    return () => {
      cancelled = true;
      realtimeHandleRef.current = null;
      if (activeHandle) {
        void activeHandle.unsubscribe();
      }
    };
  }, [
    detail.conversationId,
    detail.canSend,
    currentUserId,
    reconnectAttempt,
    hydrateAttachmentsForMessage,
  ]);

  async function handleLoadOlder() {
    if (!nextCursor || loadingOlder) return;
    setLoadingOlder(true);
    setOlderError(null);

    const el = scrollContainerRef.current;
    if (el) {
      scrollAnchorRef.current = {
        prevHeight: el.scrollHeight,
        prevTop: el.scrollTop,
      };
      shouldStickToBottomRef.current = false;
    }

    try {
      const res = await loadMoreMessagesAction({
        conversationId: detail.conversationId,
        cursor: nextCursor,
        limit: 30,
      });

      if (!res.ok) {
        scrollAnchorRef.current = null;
        setOlderError(res.error);
        return;
      }

      setMessages((prev) => prependOlderMessages(prev, res.data.items));
      setHasMore(res.data.hasMore);
      setNextCursor(res.data.nextCursor);
    } catch {
      scrollAnchorRef.current = null;
      setOlderError("Could not load older messages. Please retry.");
    } finally {
      setLoadingOlder(false);
    }
  }

  function handleScroll() {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < 120) {
      shouldStickToBottomRef.current = true;
      if (hasUnseenBelow) setHasUnseenBelow(false);
    } else {
      shouldStickToBottomRef.current = false;
    }
  }

  async function handleToggleMute() {
    if (prefBusy) return;
    setPrefBusy(true);
    setPrefError(null);
    const nextMutedUntil = detail.isMuted
      ? null
      : new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    try {
      const res = await updateConversationPreferencesAction({
        conversationId: detail.conversationId,
        mutedUntil: nextMutedUntil,
      });
      if (!res.ok) {
        setPrefError(res.error);
        return;
      }
      setDetail((prev) => ({
        ...prev,
        myMutedUntil: res.data.mutedUntil,
        isMuted: res.data.mutedUntil !== null,
      }));
    } catch {
      setPrefError("Could not update mute setting.");
    } finally {
      setPrefBusy(false);
    }
  }

  async function handleArchive() {
    if (prefBusy) return;
    setPrefBusy(true);
    setPrefError(null);
    try {
      const res = await updateConversationPreferencesAction({
        conversationId: detail.conversationId,
        archived: true,
      });
      if (!res.ok) {
        setPrefError(res.error);
        return;
      }
      router.push("/messages");
    } catch {
      setPrefError("Could not archive this conversation.");
    } finally {
      setPrefBusy(false);
    }
  }

  // Track the latest own non-deleted message ID so read receipts appear cleanly
  const latestOwnMessageId = React.useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      if (msg && msg.isOwn && !msg.isDeleted) return msg.id;
    }
    return null;
  }, [messages]);

  return (
    <section
      aria-label={`Conversation with ${detail.partner.fullName}`}
      className="flex h-full flex-col bg-surface"
    >
      {/* Conversation Header */}
      <header className="flex items-center justify-between gap-3 border-b border-border bg-surface-elevated px-3 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            href="/messages"
            aria-label="Back to messages inbox"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-subtle hover:text-ink focus-ring lg:hidden"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>

          <Link
            href={`/u/${detail.partner.username}`}
            className="relative shrink-0 rounded-full focus-ring"
          >
            <UserAvatar
              src={detail.partner.avatarUrl}
              name={detail.partner.fullName}
              size="md"
            />
            {isPartnerActive ? (
              <span
                aria-label="Active in this conversation"
                title="Active in this conversation"
                className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-surface-elevated bg-success"
              />
            ) : null}
          </Link>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Link
                href={`/u/${detail.partner.username}`}
                className="truncate font-display text-sm font-bold text-ink hover:text-accent hover:underline sm:text-base"
              >
                {detail.partner.fullName}
              </Link>
              {detail.partner.isVerified ? (
                <BadgeCheck
                  aria-label="Verified founder"
                  className="h-4 w-4 shrink-0 text-accent"
                />
              ) : null}
              {detail.isMuted ? (
                <BellOff
                  aria-label="Muted"
                  className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                />
              ) : null}
            </div>
            <p className="truncate text-xs text-ink-muted">
              {isPartnerTyping ? (
                <span className="font-medium text-accent">Typing...</span>
              ) : isPartnerActive ? (
                <span className="font-medium text-success">Active in chat</span>
              ) : (
                <>
                  @{detail.partner.username} ·{" "}
                  {ROLE_LABELS[detail.partner.primaryRole] ?? "Founder"}
                </>
              )}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {/* Realtime Connection Pill */}
          {detail.canSend ? (
            channelStatus === "SUBSCRIBED" ? (
              <span
                title="Private encrypted Realtime channel active"
                className="hidden items-center gap-1 rounded-full border border-success/25 bg-success/10 px-2.5 py-0.5 text-[11px] font-medium text-success sm:inline-flex"
              >
                <Wifi className="h-3 w-3" />
                Live
              </span>
            ) : channelStatus === "CONNECTING" ? (
              <span className="hidden items-center gap-1 rounded-full border border-border bg-surface-subtle px-2.5 py-0.5 text-[11px] text-ink-muted sm:inline-flex">
                <Loader2 className="h-3 w-3 animate-spin" />
                Connecting
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setReconnectAttempt((n) => n + 1)}
                className="inline-flex items-center gap-1 rounded-full border border-warning/30 bg-warning/10 px-2.5 py-0.5 text-[11px] font-medium text-warning hover:bg-warning/20 focus-ring"
              >
                <WifiOff className="h-3 w-3" />
                Reconnect
              </button>
            )
          ) : null}

          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button
                type="button"
                tone="ghost"
                size="icon"
                disabled={prefBusy}
                aria-label="Conversation options"
              >
                <MoreVertical className="h-4 w-4" />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                sideOffset={6}
                align="end"
                className="z-50 min-w-[200px] rounded-2xl border border-border bg-surface-elevated p-1.5 shadow-soft"
              >
                <DropdownMenu.Item asChild>
                  <Link
                    href={`/u/${detail.partner.username}`}
                    className="flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-ink outline-none hover:bg-surface-subtle focus:bg-surface-subtle"
                  >
                    <ExternalLink className="h-3.5 w-3.5 text-ink-muted" />
                    View founder profile
                  </Link>
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  onSelect={() => void handleToggleMute()}
                  className="flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-ink outline-none hover:bg-surface-subtle focus:bg-surface-subtle"
                >
                  {detail.isMuted ? (
                    <>
                      <Bell className="h-3.5 w-3.5 text-ink-muted" />
                      Unmute notifications
                    </>
                  ) : (
                    <>
                      <BellOff className="h-3.5 w-3.5 text-ink-muted" />
                      Mute for 24 hours
                    </>
                  )}
                </DropdownMenu.Item>
                <DropdownMenu.Separator className="my-1 h-px bg-border" />
                <DropdownMenu.Item
                  onSelect={() => void handleArchive()}
                  className="flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-ink-muted outline-none hover:bg-surface-subtle hover:text-ink focus:bg-surface-subtle"
                >
                  <Archive className="h-3.5 w-3.5" />
                  Archive conversation
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </header>

      {prefError ? (
        <div
          role="alert"
          className="border-b border-danger/25 bg-danger/10 px-4 py-2 text-xs text-danger"
        >
          {prefError}
        </div>
      ) : null}

      {/* Scrollable Message History */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="relative flex-1 overflow-y-auto px-3 py-4 sm:px-5"
      >
        {/* Load Older Pagination Control */}
        {hasMore && nextCursor ? (
          <div className="mb-4 flex justify-center">
            <Button
              type="button"
              tone="outline"
              size="sm"
              disabled={loadingOlder}
              onClick={handleLoadOlder}
            >
              {loadingOlder ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Loading earlier messages...
                </>
              ) : (
                "Load earlier messages"
              )}
            </Button>
          </div>
        ) : null}

        {olderError ? (
          <div
            role="alert"
            className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger"
          >
            <span className="flex items-center gap-1.5">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              {olderError}
            </span>
            <button
              type="button"
              onClick={handleLoadOlder}
              className="inline-flex shrink-0 items-center gap-1 font-semibold underline focus-ring"
            >
              <RefreshCw className="h-3 w-3" />
              Retry
            </button>
          </div>
        ) : null}

        {messages.length === 0 ? (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center text-center">
            <UserAvatar
              src={detail.partner.avatarUrl}
              name={detail.partner.fullName}
              size="lg"
            />
            <h2 className="mt-3 font-display text-base font-semibold text-ink">
              {detail.partner.fullName}
            </h2>
            {detail.partner.headline ? (
              <p className="mt-0.5 max-w-sm text-xs text-ink-muted">
                {detail.partner.headline}
              </p>
            ) : null}
            <p className="mt-2 max-w-xs text-xs text-ink-subtle">
              This is the beginning of your private direct conversation.
            </p>
          </div>
        ) : (
          <div className="space-y-3" role="log" aria-live="polite">
            {messages.map((msg, idx) => {
              const prevMsg = idx > 0 ? messages[idx - 1] : null;
              const dateOptions = hydrated
                ? undefined
                : { deterministic: true };
              const currDay = formatMessageDateDivider(
                msg.createdAt,
                dateOptions
              );
              const prevDay = prevMsg
                ? formatMessageDateDivider(prevMsg.createdAt, dateOptions)
                : null;
              const showDateDivider = currDay !== "" && currDay !== prevDay;
              const showPartnerHeader =
                !msg.isOwn &&
                (!prevMsg ||
                  prevMsg.senderId !== msg.senderId ||
                  showDateDivider);
              const isRead = isMessageReadByPartner(
                msg,
                partnerLastReadAt,
                partnerLastReadMessageId
              );

              return (
                <React.Fragment key={msg.id}>
                  {showDateDivider ? (
                    <div className="flex items-center justify-center py-2">
                      <span className="rounded-full border border-border bg-surface-elevated px-3 py-0.5 text-[11px] font-medium text-ink-subtle">
                        {currDay}
                      </span>
                    </div>
                  ) : null}

                  <MessageBubble
                    message={msg}
                    partner={detail.partner}
                    showPartnerHeader={showPartnerHeader}
                    canSend={detail.canSend}
                    isReadByPartner={isRead}
                    showReadReceipt={msg.id === latestOwnMessageId}
                    onMessageUpdated={(updated) => {
                      setMessages((prev) =>
                        mergeMessagesChronologically(prev, updated)
                      );
                    }}
                    onMessageDeleted={(messageId, deletedAt) => {
                      setMessages((prev) =>
                        prev.map((m) =>
                          m.id === messageId
                            ? {
                                ...m,
                                body: "",
                                hasAttachment: false,
                                attachments: [],
                                pitchId: null,
                                deletedAt,
                                isDeleted: true,
                              }
                            : m
                        )
                      );
                    }}
                    onRefreshAttachments={hydrateAttachmentsForMessage}
                  />
                </React.Fragment>
              );
            })}
          </div>
        )}

        {/* Typing Indicator Bubble */}
        {isPartnerTyping ? (
          <div
            role="status"
            aria-live="polite"
            className="mt-3 flex items-center gap-2 text-xs text-ink-muted"
          >
            <UserAvatar
              src={detail.partner.avatarUrl}
              name={detail.partner.fullName}
              size="sm"
            />
            <span className="rounded-2xl border border-border bg-surface-elevated px-3 py-1.5 text-xs text-ink-muted">
              {detail.partner.fullName} is typing...
            </span>
          </div>
        ) : null}
      </div>

      {/* Jump to Latest Pill when user scrolled up */}
      {hasUnseenBelow ? (
        <div className="pointer-events-none relative flex justify-center">
          <button
            type="button"
            onClick={() => scrollToBottom("smooth")}
            className="pointer-events-auto absolute -top-11 inline-flex items-center gap-1 rounded-full bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground shadow-md hover:bg-accent/90 focus-ring"
          >
            <ArrowDown className="h-3.5 w-3.5" />
            New message
          </button>
        </div>
      ) : null}

      {/* Message Composer */}
      <MessageComposer
        conversationId={detail.conversationId}
        partnerName={detail.partner.fullName}
        canSend={detail.canSend}
        onMessageSent={(sent) => {
          shouldStickToBottomRef.current = true;
          setMessages((prev) => mergeMessagesChronologically(prev, sent));
        }}
        onTypingChange={(typing) => {
          void realtimeHandleRef.current?.sendTyping(typing);
        }}
      />
    </section>
  );
}
