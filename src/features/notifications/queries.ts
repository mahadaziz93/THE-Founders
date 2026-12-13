import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isMissingSchemaError } from "@/lib/supabase/errors";
import { isSupabaseConfigured } from "@/lib/env";
import { AVATAR_BUCKET, getPublicStorageUrl } from "@/lib/supabase/storage";
import type { NotificationTypeEnum } from "@/types/database.types";
import {
  decodeNotificationCursor,
  encodeNotificationCursor,
} from "./schemas";

export interface NotificationItem {
  id: string;
  type: NotificationTypeEnum;
  title: string;
  body: string | null;
  actionUrl: string | null;
  readAt: string | null;
  createdAt: string;
  actor: {
    id: string;
    username: string;
    fullName: string;
    avatarUrl: string | null;
  } | null;
}

export interface NotificationsPageResult {
  schemaReady: boolean;
  unreadCount: number;
  items: NotificationItem[];
  hasMore: boolean;
  nextCursor: string | null;
}

export async function getUnreadNotificationCount(
  userId: string | null
): Promise<number> {
  if (!isSupabaseConfigured() || !userId) return 0;

  const supabase = await createSupabaseServerClient();
  const { count, error } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("recipient_id", userId)
    .is("read_at", null);

  if (error || isMissingSchemaError(error)) {
    return 0;
  }
  return count ?? 0;
}

export async function getNotifications(
  userId: string,
  options: { limit?: number; cursor?: string | null } = {}
): Promise<NotificationsPageResult> {
  if (!isSupabaseConfigured()) {
    return {
      schemaReady: false,
      unreadCount: 0,
      items: [],
      hasMore: false,
      nextCursor: null,
    };
  }

  const safeLimit = Math.min(Math.max(Math.trunc(options.limit ?? 20) || 20, 1), 50);
  const decodedCursor = options.cursor
    ? decodeNotificationCursor(options.cursor)
    : null;

  if (options.cursor && !decodedCursor) {
    const unreadCount = await getUnreadNotificationCount(userId);
    return {
      schemaReady: true,
      unreadCount,
      items: [],
      hasMore: false,
      nextCursor: null,
    };
  }

  const supabase = await createSupabaseServerClient();
  let pageQuery = supabase
    .from("notifications")
    .select("*")
    .eq("recipient_id", userId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(safeLimit + 1);

  if (decodedCursor) {
    pageQuery = pageQuery.or(
      `created_at.lt."${decodedCursor.createdAt}",and(created_at.eq."${decodedCursor.createdAt}",id.lt."${decodedCursor.id}")`
    );
  }

  const [pageRes, unreadRes] = await Promise.all([
    pageQuery,
    supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("recipient_id", userId)
      .is("read_at", null),
  ]);

  if (
    isMissingSchemaError(pageRes.error) ||
    isMissingSchemaError(unreadRes.error)
  ) {
    return {
      schemaReady: false,
      unreadCount: 0,
      items: [],
      hasMore: false,
      nextCursor: null,
    };
  }

  const unreadCount = unreadRes.error ? 0 : (unreadRes.count ?? 0);
  if (pageRes.error) {
    return {
      schemaReady: true,
      unreadCount,
      items: [],
      hasMore: false,
      nextCursor: null,
    };
  }

  const rawRows = pageRes.data ?? [];
  const hasMore = rawRows.length > safeLimit;
  const rows = hasMore ? rawRows.slice(0, safeLimit) : rawRows;
  const lastRow = rows[rows.length - 1];
  const nextCursor =
    hasMore && lastRow
      ? encodeNotificationCursor({
          createdAt: lastRow.created_at,
          id: lastRow.id,
        })
      : null;

  const actorIds = Array.from(
    new Set(rows.map((r) => r.actor_id).filter((id): id is string => Boolean(id)))
  );

  const actorMap = new Map<
    string,
    { id: string; username: string; fullName: string; avatarUrl: string | null }
  >();

  if (actorIds.length > 0) {
    const { data: actors } = await supabase
      .from("profiles")
      .select("id, username, full_name, avatar_path")
      .in("id", actorIds);

    for (const actor of actors ?? []) {
      actorMap.set(actor.id, {
        id: actor.id,
        username: actor.username,
        fullName: actor.full_name || `@${actor.username}`,
        avatarUrl: getPublicStorageUrl(AVATAR_BUCKET, actor.avatar_path),
      });
    }
  }

  const items: NotificationItem[] = rows.map((row) => ({
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    actionUrl: row.action_url,
    readAt: row.read_at,
    createdAt: row.created_at,
    actor: row.actor_id ? (actorMap.get(row.actor_id) ?? null) : null,
  }));

  return { schemaReady: true, unreadCount, items, hasMore, nextCursor };
}
