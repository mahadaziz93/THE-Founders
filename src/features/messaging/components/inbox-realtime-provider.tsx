"use client";

import * as React from "react";
import type { ActionResult } from "@/types/api";
import { getUnreadNotificationCountAction } from "@/features/notifications/actions";
import { loadMoreConversationsAction } from "../actions";
import { subscribeToInboxRealtime } from "../realtime";
import type {
  InboxRealtimeHandle,
  RealtimeChannelStatus,
  RealtimeInboxEvent,
} from "../types";

type InboxEventListener = (event: RealtimeInboxEvent) => void;

export interface InboxRealtimeContextValue {
  hasProvider: boolean;
  unreadMessages: number;
  unreadNotifications: number;
  realtimeStatus: RealtimeChannelStatus | "CONNECTING" | "IDLE";
  setTotalUnreadMessages: (count: number) => void;
  setTotalUnreadNotifications: (count: number) => void;
  reconcileUnreadNotifications: () => void;
  subscribeInboxEvents: (listener: InboxEventListener) => () => void;
}

const DEFAULT_CONTEXT: InboxRealtimeContextValue = {
  hasProvider: false,
  unreadMessages: 0,
  unreadNotifications: 0,
  realtimeStatus: "IDLE",
  setTotalUnreadMessages: () => {},
  setTotalUnreadNotifications: () => {},
  reconcileUnreadNotifications: () => {},
  subscribeInboxEvents: () => () => {},
};

const InboxRealtimeContext =
  React.createContext<InboxRealtimeContextValue>(DEFAULT_CONTEXT);

export function useInboxRealtime(): InboxRealtimeContextValue {
  return React.useContext(InboxRealtimeContext);
}

/**
 * Authoritative, debounced, out-of-order-safe reconciler for unread
 * notifications (M-2). Collapses burst / duplicate Realtime `INSERT` and
 * `UPDATE` events into a single lightweight server count lookup under caller
 * RLS so cross-tab reads, coalesced `new_message` updates, and mark-read
 * transitions never drift the badge.
 */
export function createNotificationUnreadReconciler(deps: {
  fetchAuthoritativeCount: () => Promise<ActionResult<{ unreadCount: number }>>;
  onCount: (count: number) => void;
  debounceMs?: number;
}) {
  const debounceMs = deps.debounceMs ?? 350;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let latestSeq = 0;
  let disposed = false;

  const runFetch = async () => {
    if (disposed) return;
    const seq = ++latestSeq;
    try {
      const res = await deps.fetchAuthoritativeCount();
      if (!disposed && seq === latestSeq && res.ok) {
        deps.onCount(Math.max(0, res.data.unreadCount));
      }
    } catch {
      // Keep last known count on transient failure; next event or navigation reconciles
    }
  };

  return {
    schedule() {
      if (disposed) return;
      if (timer) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        timer = null;
        void runFetch();
      }, debounceMs);
    },
    handleRealtimeEvent(event: RealtimeInboxEvent) {
      if (
        event.source === "notifications" &&
        (event.eventType === "INSERT" || event.eventType === "UPDATE")
      ) {
        this.schedule();
      }
    },
    dispose() {
      disposed = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}

interface InboxRealtimeProviderProps {
  currentUserId: string | null;
  initialUnreadMessages: number;
  initialUnreadNotifications: number;
  children: React.ReactNode;
}

/**
 * Owns a single private user-scoped inbox Realtime channel (`inbox:<auth.uid()>`,
 * `config: { private: true }`) for the platform shell so multiple components
 * (sidebar badges, mobile nav, inbox view) stay synchronized without creating
 * duplicate channels or triggering full-page refreshes on incoming messages.
 */
export function InboxRealtimeProvider({
  currentUserId,
  initialUnreadMessages,
  initialUnreadNotifications,
  children,
}: InboxRealtimeProviderProps) {
  const [unreadMessages, setUnreadMessages] = React.useState(
    Math.max(0, initialUnreadMessages)
  );
  const [unreadNotifications, setUnreadNotifications] = React.useState(
    Math.max(0, initialUnreadNotifications)
  );
  const [realtimeStatus, setRealtimeStatus] = React.useState<
    RealtimeChannelStatus | "CONNECTING" | "IDLE"
  >(currentUserId ? "CONNECTING" : "IDLE");

  const listenersRef = React.useRef<Set<InboxEventListener>>(new Set());
  const msgSyncTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const notifReconcilerRef = React.useRef<ReturnType<
    typeof createNotificationUnreadReconciler
  > | null>(null);

  React.useEffect(() => {
    setUnreadMessages(Math.max(0, initialUnreadMessages));
  }, [initialUnreadMessages]);

  React.useEffect(() => {
    setUnreadNotifications(Math.max(0, initialUnreadNotifications));
  }, [initialUnreadNotifications]);

  const setTotalUnreadMessages = React.useCallback((count: number) => {
    setUnreadMessages(Math.max(0, count));
  }, []);

  const setTotalUnreadNotifications = React.useCallback((count: number) => {
    setUnreadNotifications(Math.max(0, count));
  }, []);

  const reconcileUnreadNotifications = React.useCallback(() => {
    notifReconcilerRef.current?.schedule();
  }, []);

  const subscribeInboxEvents = React.useCallback(
    (listener: InboxEventListener) => {
      listenersRef.current.add(listener);
      return () => {
        listenersRef.current.delete(listener);
      };
    },
    []
  );

  React.useEffect(() => {
    if (!currentUserId) {
      setRealtimeStatus("IDLE");
      notifReconcilerRef.current?.dispose();
      notifReconcilerRef.current = null;
      return;
    }

    let cancelled = false;
    let activeHandle: InboxRealtimeHandle | null = null;
    setRealtimeStatus("CONNECTING");

    const notifReconciler = createNotificationUnreadReconciler({
      fetchAuthoritativeCount: getUnreadNotificationCountAction,
      onCount: (count) => {
        if (!cancelled) {
          setUnreadNotifications(count);
        }
      },
      debounceMs: 350,
    });
    notifReconcilerRef.current = notifReconciler;

    const scheduleUnreadMessagesReconcile = () => {
      if (msgSyncTimerRef.current) {
        clearTimeout(msgSyncTimerRef.current);
      }
      msgSyncTimerRef.current = setTimeout(async () => {
        msgSyncTimerRef.current = null;
        if (cancelled) return;
        const res = await loadMoreConversationsAction({ limit: 1 });
        if (!cancelled && res.ok && res.data.schemaReady) {
          setUnreadMessages(Math.max(0, res.data.totalUnreadCount));
        }
      }, 450);
    };

    void subscribeToInboxRealtime({
      currentUserId,
      onInboxChange: (event) => {
        if (cancelled) return;

        for (const listener of listenersRef.current) {
          listener(event);
        }

        if (event.source === "conversation_participants") {
          if (listenersRef.current.size === 0) {
            scheduleUnreadMessagesReconcile();
          }
        } else if (event.source === "notifications") {
          // M-2: Reconcile authoritatively on both INSERT and UPDATE (e.g. when
          // mark_conversation_read clears a coalesced new_message notification
          // or another tab marks notifications read).
          notifReconciler.handleRealtimeEvent(event);
        }
      },
      onStatusChange: (status) => {
        if (!cancelled) {
          setRealtimeStatus(status);
        }
      },
    })
      .then((handle) => {
        if (cancelled) {
          void handle.unsubscribe();
          return;
        }
        activeHandle = handle;
      })
      .catch(() => {
        if (!cancelled) {
          setRealtimeStatus("CHANNEL_ERROR");
        }
      });

    return () => {
      cancelled = true;
      notifReconciler.dispose();
      if (notifReconcilerRef.current === notifReconciler) {
        notifReconcilerRef.current = null;
      }
      if (msgSyncTimerRef.current) {
        clearTimeout(msgSyncTimerRef.current);
        msgSyncTimerRef.current = null;
      }
      if (activeHandle) {
        void activeHandle.unsubscribe();
      }
    };
  }, [currentUserId]);

  const value = React.useMemo<InboxRealtimeContextValue>(
    () => ({
      hasProvider: true,
      unreadMessages,
      unreadNotifications,
      realtimeStatus,
      setTotalUnreadMessages,
      setTotalUnreadNotifications,
      reconcileUnreadNotifications,
      subscribeInboxEvents,
    }),
    [
      unreadMessages,
      unreadNotifications,
      realtimeStatus,
      setTotalUnreadMessages,
      setTotalUnreadNotifications,
      reconcileUnreadNotifications,
      subscribeInboxEvents,
    ]
  );

  return (
    <InboxRealtimeContext.Provider value={value}>
      {children}
    </InboxRealtimeContext.Provider>
  );
}
