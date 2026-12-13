import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isMissingSchemaError } from "@/lib/supabase/errors";
import { isSupabaseConfigured } from "@/lib/env";
import { AVATAR_BUCKET, getPublicStorageUrl } from "@/lib/supabase/storage";
import type { ConnectionRow, Profile } from "@/types/database.types";
import type {
  ConnectionRelation,
  FollowListKind,
  FollowListPage,
  FounderCardItem,
  FounderSummary,
  NetworkSnapshot,
  RelationshipState,
  SuggestedFoundersPage,
} from "./types";
import { decodeFollowListCursor, encodeFollowListCursor } from "./schemas";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const EMPTY_RELATIONSHIP: RelationshipState = {
  isFollowing: false,
  isFollowedBy: false,
  connection: null,
};

export function toFounderSummary(profile: Profile): FounderSummary {
  return {
    id: profile.id,
    username: profile.username,
    fullName: profile.full_name || `@${profile.username}`,
    headline: profile.headline,
    avatarUrl: getPublicStorageUrl(AVATAR_BUCKET, profile.avatar_path),
    primaryRole: profile.primary_role,
    location: profile.location,
    isVerified: profile.is_verified,
    industries: profile.industries ?? [],
    followersCount: profile.followers_count,
    connectionsCount: profile.connections_count,
  };
}

function buildRelationshipMap(
  viewerId: string | null,
  targetIds: string[],
  outgoingFollows: Set<string>,
  incomingFollows: Set<string>,
  connections: ConnectionRow[]
): Map<string, RelationshipState> {
  const map = new Map<string, RelationshipState>();
  if (!viewerId) {
    for (const id of targetIds) {
      map.set(id, { ...EMPTY_RELATIONSHIP });
    }
    return map;
  }

  const connByOther = new Map<string, ConnectionRelation>();
  for (const conn of connections) {
    if (conn.status !== "pending" && conn.status !== "accepted") continue;
    const isOutgoing = conn.requester_id === viewerId;
    const otherId = isOutgoing ? conn.addressee_id : conn.requester_id;
    connByOther.set(otherId, {
      id: conn.id,
      status: conn.status,
      direction: isOutgoing ? "outgoing" : "incoming",
    });
  }

  for (const id of targetIds) {
    map.set(id, {
      isFollowing: outgoingFollows.has(id),
      isFollowedBy: incomingFollows.has(id),
      connection: connByOther.get(id) ?? null,
    });
  }
  return map;
}

export async function getRelationshipState(
  viewerId: string | null,
  targetId: string
): Promise<{ schemaReady: boolean; state: RelationshipState }> {
  if (!isSupabaseConfigured() || !viewerId || viewerId === targetId) {
    return { schemaReady: true, state: { ...EMPTY_RELATIONSHIP } };
  }

  const supabase = await createSupabaseServerClient();
  const [followOut, followIn, connRes] = await Promise.all([
    supabase
      .from("follows")
      .select("following_id")
      .eq("follower_id", viewerId)
      .eq("following_id", targetId)
      .maybeSingle(),
    supabase
      .from("follows")
      .select("follower_id")
      .eq("follower_id", targetId)
      .eq("following_id", viewerId)
      .maybeSingle(),
    supabase
      .from("connections")
      .select("*")
      .in("status", ["pending", "accepted"])
      .or(
        `and(requester_id.eq.${viewerId},addressee_id.eq.${targetId}),and(requester_id.eq.${targetId},addressee_id.eq.${viewerId})`
      )
      .maybeSingle(),
  ]);

  if (
    isMissingSchemaError(followOut.error) ||
    isMissingSchemaError(connRes.error)
  ) {
    return { schemaReady: false, state: { ...EMPTY_RELATIONSHIP } };
  }

  const conn = connRes.data;
  return {
    schemaReady: true,
    state: {
      isFollowing: Boolean(followOut.data),
      isFollowedBy: Boolean(followIn.data),
      connection: conn
        ? {
            id: conn.id,
            status: conn.status,
            direction: conn.requester_id === viewerId ? "outgoing" : "incoming",
          }
        : null,
    },
  };
}

async function hydrateProfilesWithRelationships(
  viewerId: string | null,
  profileIds: string[]
): Promise<{
  schemaReady: boolean;
  profilesById: Map<string, FounderSummary>;
  relationsById: Map<string, RelationshipState>;
}> {
  const uniqueIds = Array.from(new Set(profileIds));
  if (uniqueIds.length === 0 || !isSupabaseConfigured()) {
    return {
      schemaReady: true,
      profilesById: new Map(),
      relationsById: new Map(),
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data: profiles, error: profilesErr } = await supabase
    .from("profiles")
    .select("*")
    .in("id", uniqueIds);

  if (isMissingSchemaError(profilesErr)) {
    return {
      schemaReady: false,
      profilesById: new Map(),
      relationsById: new Map(),
    };
  }

  const profilesById = new Map<string, FounderSummary>();
  for (const row of profiles ?? []) {
    profilesById.set(row.id, toFounderSummary(row));
  }

  if (!viewerId) {
    return {
      schemaReady: true,
      profilesById,
      relationsById: buildRelationshipMap(
        null,
        uniqueIds,
        new Set(),
        new Set(),
        []
      ),
    };
  }

  const [outFollowsRes, inFollowsRes, connsRes] = await Promise.all([
    supabase
      .from("follows")
      .select("following_id")
      .eq("follower_id", viewerId)
      .in("following_id", uniqueIds),
    supabase
      .from("follows")
      .select("follower_id")
      .eq("following_id", viewerId)
      .in("follower_id", uniqueIds),
    supabase
      .from("connections")
      .select("*")
      .in("status", ["pending", "accepted"])
      .or(`requester_id.eq.${viewerId},addressee_id.eq.${viewerId}`),
  ]);

  if (
    isMissingSchemaError(outFollowsRes.error) ||
    isMissingSchemaError(connsRes.error)
  ) {
    return {
      schemaReady: false,
      profilesById,
      relationsById: buildRelationshipMap(
        null,
        uniqueIds,
        new Set(),
        new Set(),
        []
      ),
    };
  }

  const outSet = new Set((outFollowsRes.data ?? []).map((r) => r.following_id));
  const inSet = new Set((inFollowsRes.data ?? []).map((r) => r.follower_id));
  const relationsById = buildRelationshipMap(
    viewerId,
    uniqueIds,
    outSet,
    inSet,
    connsRes.data ?? []
  );

  return { schemaReady: true, profilesById, relationsById };
}

export async function getFollowListPage(
  targetProfileId: string,
  list: FollowListKind,
  viewerId: string | null,
  options: { limit?: number; cursor?: string | null } = {}
): Promise<FollowListPage> {
  if (!isSupabaseConfigured()) {
    return { schemaReady: false, items: [], hasMore: false, nextCursor: null };
  }

  const safeLimit = Math.min(Math.max(Math.trunc(options.limit ?? 24) || 24, 1), 50);
  const decodedCursor = options.cursor
    ? decodeFollowListCursor(options.cursor)
    : null;

  if (options.cursor && !decodedCursor) {
    return { schemaReady: true, items: [], hasMore: false, nextCursor: null };
  }

  const supabase = await createSupabaseServerClient();
  let rawRows: Array<{ userId: string; createdAt: string }> = [];

  if (list === "followers") {
    let query = supabase
      .from("follows")
      .select("follower_id, created_at")
      .eq("following_id", targetProfileId)
      .order("created_at", { ascending: false })
      .order("follower_id", { ascending: false })
      .limit(safeLimit + 1);

    if (decodedCursor) {
      query = query.or(
        `created_at.lt."${decodedCursor.createdAt}",and(created_at.eq."${decodedCursor.createdAt}",follower_id.lt."${decodedCursor.userId}")`
      );
    }

    const { data, error } = await query;
    if (isMissingSchemaError(error)) {
      return { schemaReady: false, items: [], hasMore: false, nextCursor: null };
    }
    if (error) {
      return { schemaReady: true, items: [], hasMore: false, nextCursor: null };
    }
    rawRows = (data ?? []).map((row) => ({
      userId: row.follower_id,
      createdAt: row.created_at,
    }));
  } else {
    let query = supabase
      .from("follows")
      .select("following_id, created_at")
      .eq("follower_id", targetProfileId)
      .order("created_at", { ascending: false })
      .order("following_id", { ascending: false })
      .limit(safeLimit + 1);

    if (decodedCursor) {
      query = query.or(
        `created_at.lt."${decodedCursor.createdAt}",and(created_at.eq."${decodedCursor.createdAt}",following_id.lt."${decodedCursor.userId}")`
      );
    }

    const { data, error } = await query;
    if (isMissingSchemaError(error)) {
      return { schemaReady: false, items: [], hasMore: false, nextCursor: null };
    }
    if (error) {
      return { schemaReady: true, items: [], hasMore: false, nextCursor: null };
    }
    rawRows = (data ?? []).map((row) => ({
      userId: row.following_id,
      createdAt: row.created_at,
    }));
  }

  const hasMore = rawRows.length > safeLimit;
  const pageRows = hasMore ? rawRows.slice(0, safeLimit) : rawRows;
  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor =
    hasMore && lastRow
      ? encodeFollowListCursor({
          createdAt: lastRow.createdAt,
          userId: lastRow.userId,
        })
      : null;

  const hydrated = await hydrateProfilesWithRelationships(
    viewerId,
    pageRows.map((row) => row.userId)
  );

  const items: FounderCardItem[] = [];
  for (const row of pageRows) {
    const summary = hydrated.profilesById.get(row.userId);
    if (!summary) continue;
    items.push({
      ...summary,
      relationship: hydrated.relationsById.get(row.userId) ?? {
        ...EMPTY_RELATIONSHIP,
      },
      timestamp: row.createdAt,
    });
  }

  return {
    schemaReady: hydrated.schemaReady,
    items,
    hasMore,
    nextCursor,
  };
}

export async function getFollowersAndFollowing(
  targetProfileId: string,
  viewerId: string | null,
  limit = 24
): Promise<{
  schemaReady: boolean;
  followers: FounderCardItem[];
  followersHasMore: boolean;
  followersNextCursor: string | null;
  following: FounderCardItem[];
  followingHasMore: boolean;
  followingNextCursor: string | null;
}> {
  if (!isSupabaseConfigured()) {
    return {
      schemaReady: false,
      followers: [],
      followersHasMore: false,
      followersNextCursor: null,
      following: [],
      followingHasMore: false,
      followingNextCursor: null,
    };
  }

  const [followersPage, followingPage] = await Promise.all([
    getFollowListPage(targetProfileId, "followers", viewerId, { limit }),
    getFollowListPage(targetProfileId, "following", viewerId, { limit }),
  ]);

  if (!followersPage.schemaReady || !followingPage.schemaReady) {
    return {
      schemaReady: false,
      followers: [],
      followersHasMore: false,
      followersNextCursor: null,
      following: [],
      followingHasMore: false,
      followingNextCursor: null,
    };
  }

  return {
    schemaReady: true,
    followers: followersPage.items,
    followersHasMore: followersPage.hasMore,
    followersNextCursor: followersPage.nextCursor,
    following: followingPage.items,
    followingHasMore: followingPage.hasMore,
    followingNextCursor: followingPage.nextCursor,
  };
}

export async function getSuggestedFounders(
  viewerId: string | null,
  limit = 6,
  offset = 0
): Promise<SuggestedFoundersPage> {
  if (!isSupabaseConfigured() || !viewerId) {
    return {
      schemaReady: isSupabaseConfigured(),
      items: [],
      hasMore: false,
      nextOffset: null,
    };
  }

  const safeLimit = Math.min(Math.max(Math.trunc(limit) || 6, 1), 50);
  const safeOffset = Math.max(Math.trunc(offset) || 0, 0);
  const supabase = await createSupabaseServerClient();

  // Primary path: RLS-enforced SQL RPC (migration 0007) handles full-table
  // exclusion, industry ranking, deterministic pagination, and is_followed_by.
  const { data: rpcData, error: rpcError } = await supabase.rpc(
    "get_suggested_founders",
    {
      p_limit: safeLimit + 1,
      p_offset: safeOffset,
    }
  );

  if (!rpcError && rpcData) {
    const hasMore = rpcData.length > safeLimit;
    const pageRows = hasMore ? rpcData.slice(0, safeLimit) : rpcData;
    const items: FounderCardItem[] = pageRows.map((row) => ({
      id: row.id,
      username: row.username,
      fullName: row.full_name || `@${row.username}`,
      headline: row.headline,
      avatarUrl: getPublicStorageUrl(AVATAR_BUCKET, row.avatar_path),
      primaryRole: row.primary_role,
      location: row.location,
      isVerified: row.is_verified,
      industries: row.industries ?? [],
      followersCount: row.followers_count,
      connectionsCount: row.connections_count,
      relationship: {
        isFollowing: false,
        isFollowedBy: Boolean(row.is_followed_by),
        connection: null,
      },
    }));

    return {
      schemaReady: true,
      items,
      hasMore,
      nextOffset: hasMore ? safeOffset + items.length : null,
    };
  }

  // Graceful fallback when migration 0007 has not been applied yet
  if (rpcError && !isMissingSchemaError(rpcError)) {
    return {
      schemaReady: true,
      items: [],
      hasMore: false,
      nextOffset: null,
    };
  }

  const [viewerProfileRes, followsRes, connsRes] = await Promise.all([
    supabase
      .from("profiles")
      .select("industries, primary_role")
      .eq("id", viewerId)
      .maybeSingle(),
    supabase
      .from("follows")
      .select("following_id")
      .eq("follower_id", viewerId),
    supabase
      .from("connections")
      .select("requester_id, addressee_id, status")
      .in("status", ["pending", "accepted"])
      .or(`requester_id.eq.${viewerId},addressee_id.eq.${viewerId}`),
  ]);

  if (
    isMissingSchemaError(viewerProfileRes.error) ||
    isMissingSchemaError(followsRes.error) ||
    isMissingSchemaError(connsRes.error)
  ) {
    return {
      schemaReady: false,
      items: [],
      hasMore: false,
      nextOffset: null,
    };
  }

  const excluded = new Set<string>([viewerId]);
  for (const f of followsRes.data ?? []) {
    excluded.add(f.following_id);
  }
  for (const c of connsRes.data ?? []) {
    excluded.add(c.requester_id === viewerId ? c.addressee_id : c.requester_id);
  }

  const excludedSafeUuids = Array.from(excluded).filter((id) =>
    UUID_PATTERN.test(id)
  );

  let eligibleWindow: Profile[] = [];

  if (excludedSafeUuids.length <= 150) {
    let query = supabase
      .from("profiles")
      .select("*")
      .eq("account_visibility", "public")
      .eq("onboarding_completed", true)
      .order("followers_count", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(safeOffset, safeOffset + safeLimit);

    if (excludedSafeUuids.length > 0) {
      query = query.not("id", "in", `(${excludedSafeUuids.join(",")})`);
    }

    const { data: candidates, error: candidatesErr } = await query;
    if (isMissingSchemaError(candidatesErr)) {
      return {
        schemaReady: false,
        items: [],
        hasMore: false,
        nextOffset: null,
      };
    }
    eligibleWindow = candidates ?? [];
  } else {
    // Bounded chunk scan when exclusion list exceeds safe PostgREST URL length
    const needed = safeOffset + safeLimit + 1;
    const collected: Profile[] = [];
    const chunkSize = 100;
    const maxChunks = 6;

    for (let chunk = 0; chunk < maxChunks && collected.length < needed; chunk++) {
      const from = chunk * chunkSize;
      const to = from + chunkSize - 1;
      const { data: batch, error: batchErr } = await supabase
        .from("profiles")
        .select("*")
        .neq("id", viewerId)
        .eq("account_visibility", "public")
        .eq("onboarding_completed", true)
        .order("followers_count", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to);

      if (isMissingSchemaError(batchErr)) {
        return {
          schemaReady: false,
          items: [],
          hasMore: false,
          nextOffset: null,
        };
      }
      if (!batch || batch.length === 0) break;

      for (const profile of batch) {
        if (!excluded.has(profile.id)) {
          collected.push(profile);
        }
      }
      if (batch.length < chunkSize) break;
    }

    eligibleWindow = collected.slice(safeOffset, safeOffset + safeLimit + 1);
  }

  const hasMore = eligibleWindow.length > safeLimit;
  let pageProfiles = hasMore
    ? eligibleWindow.slice(0, safeLimit)
    : eligibleWindow;

  // Apply industry affinity ranking when all remaining candidates fit on page 1
  if (safeOffset === 0 && !hasMore && pageProfiles.length > 1) {
    const viewerIndustries = new Set(viewerProfileRes.data?.industries ?? []);
    pageProfiles = [...pageProfiles].sort((a, b) => {
      const scoreOf = (p: Profile) => {
        const sharedIndustries = (p.industries ?? []).filter((ind) =>
          viewerIndustries.has(ind)
        ).length;
        return (
          sharedIndustries * 10 +
          (p.is_verified ? 4 : 0) +
          Math.min(p.followers_count, 50) * 0.2
        );
      };
      return scoreOf(b) - scoreOf(a);
    });
  }

  let incomingSet = new Set<string>();
  if (pageProfiles.length > 0) {
    const { data: incomingFollows } = await supabase
      .from("follows")
      .select("follower_id")
      .eq("following_id", viewerId)
      .in(
        "follower_id",
        pageProfiles.map((p) => p.id)
      );
    incomingSet = new Set((incomingFollows ?? []).map((f) => f.follower_id));
  }

  const items: FounderCardItem[] = pageProfiles.map((profile) => ({
    ...toFounderSummary(profile),
    relationship: {
      isFollowing: false,
      isFollowedBy: incomingSet.has(profile.id),
      connection: null,
    },
  }));

  return {
    schemaReady: true,
    items,
    hasMore,
    nextOffset: hasMore ? safeOffset + items.length : null,
  };
}

export async function getNetworkSnapshot(
  viewerId: string
): Promise<NetworkSnapshot> {
  if (!isSupabaseConfigured()) {
    return {
      schemaReady: false,
      counts: { connections: 0, followers: 0, following: 0 },
      connections: [],
      incomingRequests: [],
      outgoingRequests: [],
      followers: [],
      followersHasMore: false,
      followersNextCursor: null,
      following: [],
      followingHasMore: false,
      followingNextCursor: null,
      suggestions: [],
      suggestionsHasMore: false,
      suggestionsNextOffset: null,
    };
  }

  const supabase = await createSupabaseServerClient();
  const [viewerCountsRes, connsRes, followLists, suggestionsRes] =
    await Promise.all([
      supabase
        .from("profiles")
        .select("connections_count, followers_count, following_count")
        .eq("id", viewerId)
        .maybeSingle(),
      supabase
        .from("connections")
        .select("*")
        .in("status", ["pending", "accepted"])
        .or(`requester_id.eq.${viewerId},addressee_id.eq.${viewerId}`)
        .order("updated_at", { ascending: false }),
      getFollowersAndFollowing(viewerId, viewerId, 24),
      getSuggestedFounders(viewerId, 12, 0),
    ]);

  if (
    isMissingSchemaError(viewerCountsRes.error) ||
    isMissingSchemaError(connsRes.error) ||
    !followLists.schemaReady ||
    !suggestionsRes.schemaReady
  ) {
    return {
      schemaReady: false,
      counts: { connections: 0, followers: 0, following: 0 },
      connections: [],
      incomingRequests: [],
      outgoingRequests: [],
      followers: [],
      followersHasMore: false,
      followersNextCursor: null,
      following: [],
      followingHasMore: false,
      followingNextCursor: null,
      suggestions: [],
      suggestionsHasMore: false,
      suggestionsNextOffset: null,
    };
  }

  const rows = connsRes.data ?? [];
  const otherIds = rows.map((r) =>
    r.requester_id === viewerId ? r.addressee_id : r.requester_id
  );
  const hydrated = await hydrateProfilesWithRelationships(viewerId, otherIds);

  const connections: FounderCardItem[] = [];
  const incomingRequests: FounderCardItem[] = [];
  const outgoingRequests: FounderCardItem[] = [];

  for (const row of rows) {
    const isOutgoing = row.requester_id === viewerId;
    const otherId = isOutgoing ? row.addressee_id : row.requester_id;
    const summary = hydrated.profilesById.get(otherId);
    if (!summary) continue;

    const card: FounderCardItem = {
      ...summary,
      relationship: hydrated.relationsById.get(otherId) ?? {
        isFollowing: false,
        isFollowedBy: false,
        connection: {
          id: row.id,
          status: row.status,
          direction: isOutgoing ? "outgoing" : "incoming",
        },
      },
      introNote: row.intro_note,
      timestamp: row.responded_at ?? row.created_at,
    };

    if (row.status === "accepted") {
      connections.push(card);
    } else if (row.status === "pending") {
      if (isOutgoing) {
        outgoingRequests.push(card);
      } else {
        incomingRequests.push(card);
      }
    }
  }

  return {
    schemaReady: true,
    counts: {
      connections:
        viewerCountsRes.data?.connections_count ?? connections.length,
      followers:
        viewerCountsRes.data?.followers_count ?? followLists.followers.length,
      following:
        viewerCountsRes.data?.following_count ?? followLists.following.length,
    },
    connections,
    incomingRequests,
    outgoingRequests,
    followers: followLists.followers,
    followersHasMore: followLists.followersHasMore,
    followersNextCursor: followLists.followersNextCursor,
    following: followLists.following,
    followingHasMore: followLists.followingHasMore,
    followingNextCursor: followLists.followingNextCursor,
    suggestions: suggestionsRes.items,
    suggestionsHasMore: suggestionsRes.hasMore,
    suggestionsNextOffset: suggestionsRes.nextOffset,
  };
}
