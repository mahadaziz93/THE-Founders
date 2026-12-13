"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { mapDatabaseActionError } from "@/lib/supabase/errors";
import { isSupabaseConfigured } from "@/lib/env";
import { rateLimit } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";
import type { ActionResult } from "@/types/api";
import { getFollowListPage, getSuggestedFounders } from "./queries";
import {
  connectionIdSchema,
  decodeFollowListCursor,
  followActionSchema,
  loadMoreFollowListSchema,
  loadMoreSuggestionsSchema,
  sendConnectionRequestSchema,
} from "./schemas";
import type { FounderCardItem } from "./types";

async function requireNetworkUser() {
  if (!isSupabaseConfigured()) {
    return {
      ok: false as const,
      error: "Supabase is not configured yet. Add credentials to .env.local.",
    };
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

function revalidateNetworkViews() {
  revalidatePath("/network");
  revalidatePath("/feed");
  revalidatePath("/notifications");
  revalidatePath("/pitches");
  revalidatePath("/pitches/[pitchId]", "page");
  revalidatePath("/u/[username]", "page");
}

export async function followUserAction(
  targetUserId: string
): Promise<ActionResult<{ following: boolean }>> {
  const auth = await requireNetworkUser();
  if (!auth.ok) return auth;

  const parsed = followActionSchema.safeParse({ targetUserId });
  if (!parsed.success) {
    return { ok: false, error: "Invalid user selected." };
  }
  if (parsed.data.targetUserId === auth.user.id) {
    return { ok: false, error: "You cannot follow yourself." };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "network:follow",
    limit: 40,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "You are following accounts too quickly. Please pause briefly.",
    };
  }

  const { error } = await auth.supabase.from("follows").insert({
    follower_id: auth.user.id,
    following_id: parsed.data.targetUserId,
  });

  if (error && error.code !== "23505") {
    logger.warn("network.follow_failed", {
      userId: auth.user.id,
      code: error.code,
    });
    return {
      ok: false,
      error: mapDatabaseActionError(error, "Unable to follow this account."),
    };
  }

  revalidateNetworkViews();
  return { ok: true, data: { following: true } };
}

export async function unfollowUserAction(
  targetUserId: string
): Promise<ActionResult<{ following: boolean }>> {
  const auth = await requireNetworkUser();
  if (!auth.ok) return auth;

  const parsed = followActionSchema.safeParse({ targetUserId });
  if (!parsed.success) {
    return { ok: false, error: "Invalid user selected." };
  }

  const { error } = await auth.supabase
    .from("follows")
    .delete()
    .eq("follower_id", auth.user.id)
    .eq("following_id", parsed.data.targetUserId);

  if (error) {
    return {
      ok: false,
      error: mapDatabaseActionError(error, "Unable to unfollow this account."),
    };
  }

  revalidateNetworkViews();
  return { ok: true, data: { following: false } };
}

export async function sendConnectionRequestAction(
  input: unknown
): Promise<ActionResult<{ connectionId: string }>> {
  const auth = await requireNetworkUser();
  if (!auth.ok) return auth;

  const parsed = sendConnectionRequestSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review your connection request.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const { addresseeId, introNote } = parsed.data;
  if (addresseeId === auth.user.id) {
    return { ok: false, error: "You cannot connect with yourself." };
  }

  const rl = await rateLimit(auth.user.id, {
    namespace: "network:connect_request",
    limit: 25,
    windowSeconds: 3600,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Connection request limit reached for this hour. Try again later.",
    };
  }

  // Check if an active or pending relationship already exists in either direction
  const { data: existing } = await auth.supabase
    .from("connections")
    .select("id, status, requester_id")
    .in("status", ["pending", "accepted"])
    .or(
      `and(requester_id.eq.${auth.user.id},addressee_id.eq.${addresseeId}),and(requester_id.eq.${addresseeId},addressee_id.eq.${auth.user.id})`
    )
    .maybeSingle();

  if (existing) {
    if (existing.status === "accepted") {
      return { ok: false, error: "You are already connected with this founder." };
    }
    if (existing.requester_id === auth.user.id) {
      return { ok: false, error: "A connection request is already pending." };
    }
    return {
      ok: false,
      error:
        "This founder already sent you a request—accept it in your Network hub.",
    };
  }

  const { data, error } = await auth.supabase
    .from("connections")
    .insert({
      requester_id: auth.user.id,
      addressee_id: addresseeId,
      status: "pending",
      intro_note: introNote || null,
    })
    .select("id")
    .single();

  if (error || !data) {
    logger.warn("network.connect_request_failed", {
      userId: auth.user.id,
      code: error?.code,
    });
    return {
      ok: false,
      error: mapDatabaseActionError(
        error,
        "Unable to send connection request."
      ),
    };
  }

  revalidateNetworkViews();
  return {
    ok: true,
    data: { connectionId: data.id },
    message: "Connection request sent.",
  };
}

export async function acceptConnectionRequestAction(
  connectionId: string
): Promise<ActionResult<null>> {
  const auth = await requireNetworkUser();
  if (!auth.ok) return auth;

  const parsed = connectionIdSchema.safeParse({ connectionId });
  if (!parsed.success) {
    return { ok: false, error: "Invalid connection request." };
  }

  const { data, error } = await auth.supabase
    .from("connections")
    .update({ status: "accepted" })
    .eq("id", parsed.data.connectionId)
    .eq("addressee_id", auth.user.id)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();

  if (error) {
    return {
      ok: false,
      error: mapDatabaseActionError(
        error,
        "Unable to accept connection request."
      ),
    };
  }
  if (!data) {
    return {
      ok: false,
      error: "This connection request is no longer pending.",
    };
  }

  revalidateNetworkViews();
  return { ok: true, data: null, message: "Connection accepted." };
}

export async function rejectConnectionRequestAction(
  connectionId: string
): Promise<ActionResult<null>> {
  const auth = await requireNetworkUser();
  if (!auth.ok) return auth;

  const parsed = connectionIdSchema.safeParse({ connectionId });
  if (!parsed.success) {
    return { ok: false, error: "Invalid connection request." };
  }

  const { data, error } = await auth.supabase
    .from("connections")
    .update({ status: "declined" })
    .eq("id", parsed.data.connectionId)
    .eq("addressee_id", auth.user.id)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();

  if (error) {
    return {
      ok: false,
      error: mapDatabaseActionError(
        error,
        "Unable to decline connection request."
      ),
    };
  }
  if (!data) {
    return {
      ok: false,
      error: "This connection request is no longer pending.",
    };
  }

  revalidateNetworkViews();
  return { ok: true, data: null, message: "Connection request declined." };
}

export async function cancelConnectionRequestAction(
  connectionId: string
): Promise<ActionResult<null>> {
  const auth = await requireNetworkUser();
  if (!auth.ok) return auth;

  const parsed = connectionIdSchema.safeParse({ connectionId });
  if (!parsed.success) {
    return { ok: false, error: "Invalid connection request." };
  }

  const { error } = await auth.supabase
    .from("connections")
    .delete()
    .eq("id", parsed.data.connectionId)
    .eq("requester_id", auth.user.id)
    .eq("status", "pending");

  if (error) {
    return {
      ok: false,
      error: mapDatabaseActionError(
        error,
        "Unable to cancel connection request."
      ),
    };
  }

  revalidateNetworkViews();
  return { ok: true, data: null, message: "Connection request cancelled." };
}

export async function removeConnectionAction(
  connectionId: string
): Promise<ActionResult<null>> {
  const auth = await requireNetworkUser();
  if (!auth.ok) return auth;

  const parsed = connectionIdSchema.safeParse({ connectionId });
  if (!parsed.success) {
    return { ok: false, error: "Invalid connection." };
  }

  const { error } = await auth.supabase
    .from("connections")
    .delete()
    .eq("id", parsed.data.connectionId)
    .eq("status", "accepted")
    .or(`requester_id.eq.${auth.user.id},addressee_id.eq.${auth.user.id}`);

  if (error) {
    return {
      ok: false,
      error: mapDatabaseActionError(error, "Unable to remove connection."),
    };
  }

  revalidateNetworkViews();
  return { ok: true, data: null, message: "Connection removed." };
}

export async function loadMoreSuggestionsAction(input: unknown): Promise<
  ActionResult<{
    items: FounderCardItem[];
    hasMore: boolean;
    nextOffset: number | null;
  }>
> {
  const auth = await requireNetworkUser();
  if (!auth.ok) return auth;

  const parsed = loadMoreSuggestionsSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid pagination parameters." };
  }

  const page = await getSuggestedFounders(
    auth.user.id,
    parsed.data.limit,
    parsed.data.offset
  );

  if (!page.schemaReady) {
    return {
      ok: false,
      error: "Database migrations have not been applied to your Supabase project yet.",
    };
  }

  return {
    ok: true,
    data: {
      items: page.items,
      hasMore: page.hasMore,
      nextOffset: page.nextOffset,
    },
  };
}

export async function loadMoreFollowListAction(input: unknown): Promise<
  ActionResult<{
    items: FounderCardItem[];
    hasMore: boolean;
    nextCursor: string | null;
  }>
> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      error: "Supabase is not configured yet. Add credentials to .env.local.",
    };
  }

  const parsed = loadMoreFollowListSchema.safeParse(input);
  if (!parsed.success || !decodeFollowListCursor(parsed.data.cursor)) {
    return { ok: false, error: "Invalid pagination cursor." };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const page = await getFollowListPage(
    parsed.data.targetProfileId,
    parsed.data.list,
    user?.id ?? null,
    {
      limit: parsed.data.limit,
      cursor: parsed.data.cursor,
    }
  );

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
      hasMore: page.hasMore,
      nextCursor: page.nextCursor,
    },
  };
}
