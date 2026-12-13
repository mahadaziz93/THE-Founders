"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { mapDatabaseActionError } from "@/lib/supabase/errors";
import { isSupabaseConfigured } from "@/lib/env";
import { rateLimit } from "@/lib/rate-limit";
import type { ActionResult } from "@/types/api";
import {
  getNotifications,
  getUnreadNotificationCount,
  type NotificationItem,
} from "./queries";
import {
  decodeNotificationCursor,
  loadMoreNotificationsSchema,
  notificationIdSchema,
} from "./schemas";

async function requireUser() {
  if (!isSupabaseConfigured()) {
    return { ok: false as const, error: "Supabase is not configured yet." };
  }
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false as const, error: "Please sign in to continue." };
  }
  return { ok: true as const, supabase, user };
}

export async function markNotificationReadAction(
  notificationId: string
): Promise<ActionResult<null>> {
  const auth = await requireUser();
  if (!auth.ok) return auth;

  const parsed = notificationIdSchema.safeParse(notificationId);
  if (!parsed.success) {
    return { ok: false, error: "Invalid notification." };
  }

  const { error } = await auth.supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("id", parsed.data)
    .eq("recipient_id", auth.user.id);

  if (error) {
    return {
      ok: false,
      error: mapDatabaseActionError(error, "Could not mark notification read."),
    };
  }

  revalidatePath("/notifications");
  revalidatePath("/feed");
  return { ok: true, data: null };
}

export async function markAllNotificationsReadAction(): Promise<
  ActionResult<null>
> {
  const auth = await requireUser();
  if (!auth.ok) return auth;

  const { error } = await auth.supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("recipient_id", auth.user.id)
    .is("read_at", null);

  if (error) {
    return {
      ok: false,
      error: mapDatabaseActionError(
        error,
        "Could not mark notifications as read."
      ),
    };
  }

  revalidatePath("/notifications");
  revalidatePath("/feed");
  return { ok: true, data: null, message: "All notifications marked read." };
}

export async function deleteNotificationAction(
  notificationId: string
): Promise<ActionResult<null>> {
  const auth = await requireUser();
  if (!auth.ok) return auth;

  const parsed = notificationIdSchema.safeParse(notificationId);
  if (!parsed.success) {
    return { ok: false, error: "Invalid notification." };
  }

  const { error } = await auth.supabase
    .from("notifications")
    .delete()
    .eq("id", parsed.data)
    .eq("recipient_id", auth.user.id);

  if (error) {
    return {
      ok: false,
      error: mapDatabaseActionError(error, "Could not dismiss notification."),
    };
  }

  revalidatePath("/notifications");
  revalidatePath("/feed");
  return { ok: true, data: null };
}

export async function loadMoreNotificationsAction(input: unknown): Promise<
  ActionResult<{
    items: NotificationItem[];
    unreadCount: number;
    hasMore: boolean;
    nextCursor: string | null;
  }>
> {
  const auth = await requireUser();
  if (!auth.ok) return auth;

  const parsed = loadMoreNotificationsSchema.safeParse(input);
  if (!parsed.success || !decodeNotificationCursor(parsed.data.cursor)) {
    return { ok: false, error: "Invalid pagination cursor." };
  }

  const page = await getNotifications(auth.user.id, {
    cursor: parsed.data.cursor,
    limit: parsed.data.limit,
  });

  if (!page.schemaReady) {
    return {
      ok: false,
      error:
        "Database migrations have not been applied to your Supabase project yet.",
    };
  }

  return {
    ok: true,
    data: {
      items: page.items,
      unreadCount: page.unreadCount,
      hasMore: page.hasMore,
      nextCursor: page.nextCursor,
    },
  };
}

/**
 * Authoritative, lightweight unread notification count lookup under caller RLS
 * (`notifications_select_own`) used by the private inbox Realtime provider to
 * reconcile shell badges without blind client-side arithmetic.
 */
export async function getUnreadNotificationCountAction(): Promise<
  ActionResult<{ unreadCount: number }>
> {
  const auth = await requireUser();
  if (!auth.ok) return auth;

  const rl = await rateLimit(auth.user.id, {
    namespace: "notifications:unread_count",
    limit: 120,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many notification sync requests. Please pause briefly.",
    };
  }

  const unreadCount = await getUnreadNotificationCount(auth.user.id);
  return { ok: true, data: { unreadCount: Math.max(0, unreadCount) } };
}
