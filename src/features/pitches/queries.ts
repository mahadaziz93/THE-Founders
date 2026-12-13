import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isMissingSchemaError } from "@/lib/supabase/errors";
import { isSupabaseConfigured } from "@/lib/env";
import {
  AVATAR_BUCKET,
  getPublicStorageUrl,
  type AllowedPitchDocumentMime,
} from "@/lib/supabase/storage";
import type {
  PitchAccessGrantRow,
  PitchDocumentRow,
  PitchInterestRow,
  PitchRow,
  PitchStatusEnum,
  UserRoleEnum,
} from "@/types/database.types";
import { decodePitchCursor, encodePitchCursor, uuidSchema } from "./schemas";
import type {
  MyPitchAccessRequestItem,
  MyPitchInterestItem,
  PitchAccessGrantItem,
  PitchAccessGrantSummary,
  PitchCardItem,
  PitchDetail,
  PitchDiscoveryFilters,
  PitchDocumentItem,
  PitchesPageResult,
  PitchInterestItem,
  PitchInterestSummary,
  PitchProfileSummary,
} from "./types";

type SupabaseClientType = Awaited<ReturnType<typeof createSupabaseServerClient>>;

interface ProfileSummaryRow {
  id: string;
  username: string;
  full_name: string;
  headline: string | null;
  avatar_path: string | null;
  primary_role: UserRoleEnum;
  is_verified: boolean;
}

function toProfileSummary(row: ProfileSummaryRow): PitchProfileSummary {
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name || `@${row.username}`,
    headline: row.headline,
    avatarUrl: getPublicStorageUrl(AVATAR_BUCKET, row.avatar_path),
    primaryRole: row.primary_role,
    isVerified: row.is_verified,
  };
}

function fallbackProfileSummary(userId: string): PitchProfileSummary {
  return {
    id: userId,
    username: "founder",
    fullName: "Founder",
    headline: null,
    avatarUrl: null,
    primaryRole: "founder",
    isVerified: false,
  };
}

function toAllowedPitchMime(mime: string): AllowedPitchDocumentMime {
  if (
    mime === "application/pdf" ||
    mime === "image/jpeg" ||
    mime === "image/png" ||
    mime === "image/webp"
  ) {
    return mime;
  }
  return "application/pdf";
}

export function isGrantActiveApproval(grant: {
  status: string;
  expires_at: string | null;
}): boolean {
  if (grant.status !== "approved") return false;
  if (!grant.expires_at) return true;
  const expiresMs = Date.parse(grant.expires_at);
  return Number.isFinite(expiresMs) && expiresMs > Date.now();
}

async function hydrateProfileSummaries(
  supabase: SupabaseClientType,
  userIds: string[]
): Promise<Map<string, PitchProfileSummary>> {
  const map = new Map<string, PitchProfileSummary>();
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  if (uniqueIds.length === 0) return map;

  const { data } = await supabase
    .from("profiles")
    .select(
      "id, username, full_name, headline, avatar_path, primary_role, is_verified"
    )
    .in("id", uniqueIds);

  for (const row of (data ?? []) as ProfileSummaryRow[]) {
    map.set(row.id, toProfileSummary(row));
  }

  return map;
}

type PitchCardSourceRow = Pick<
  PitchRow,
  | "id"
  | "founder_id"
  | "startup_name"
  | "tagline"
  | "description"
  | "industry"
  | "stage"
  | "location"
  | "website_url"
  | "funding_seeking"
  | "funding_amount_min_usd"
  | "funding_amount_max_usd"
  | "funding_currency"
  | "funding_round_label"
  | "visibility"
  | "deck_access_mode"
  | "status"
  | "interests_count"
  | "documents_count"
  | "created_at"
  | "updated_at"
>;

function mapPitchCardRow(
  row: PitchCardSourceRow,
  viewerId: string,
  profiles: Map<string, PitchProfileSummary>
): PitchCardItem {
  return {
    id: row.id,
    founderId: row.founder_id,
    founder:
      profiles.get(row.founder_id) ?? fallbackProfileSummary(row.founder_id),
    startupName: row.startup_name,
    tagline: row.tagline,
    description: row.description,
    industry: row.industry,
    stage: row.stage,
    location: row.location,
    websiteUrl: row.website_url,
    fundingSeeking: row.funding_seeking,
    fundingAmountMinUsd: row.funding_amount_min_usd,
    fundingAmountMaxUsd: row.funding_amount_max_usd,
    fundingCurrency: row.funding_currency,
    fundingRoundLabel: row.funding_round_label,
    visibility: row.visibility,
    deckAccessMode: row.deck_access_mode,
    status: row.status,
    interestsCount: Math.max(0, row.interests_count ?? 0),
    documentsCount: Math.max(0, row.documents_count ?? 0),
    isOwner: row.founder_id === viewerId,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPitchDocumentRow(
  row: PitchDocumentRow,
  includeStoragePath: boolean
): PitchDocumentItem {
  return {
    id: row.id,
    pitchId: row.pitch_id,
    uploaderId: row.uploader_id,
    title: row.title,
    fileName: row.file_name,
    storagePath: includeStoragePath ? row.storage_path : null,
    mimeType: toAllowedPitchMime(row.mime_type),
    byteSize: row.byte_size,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
  };
}

function mapAccessGrantSummary(
  row: PitchAccessGrantRow
): PitchAccessGrantSummary {
  return {
    id: row.id,
    pitchId: row.pitch_id,
    granteeId: row.grantee_id,
    status: row.status,
    requestNote: row.request_note,
    grantedBy: row.granted_by,
    respondedAt: row.responded_at,
    expiresAt: row.expires_at,
    isActiveApproval: isGrantActiveApproval(row),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapInterestSummary(row: PitchInterestRow): PitchInterestSummary {
  return {
    id: row.id,
    pitchId: row.pitch_id,
    interestedUserId: row.interested_user_id,
    interestType: row.interest_type,
    message: row.message,
    status: row.status,
    conversationId: row.conversation_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Keyset-paginated discovery of active public pitches via the RLS-respecting
 * `get_discoverable_pitches` SECURITY INVOKER RPC.
 * Private pitches, drafts, paused/archived pitches, and blocked/suspended
 * founders are never returned.
 */
export async function getDiscoverablePitches(
  viewerId: string,
  filters: PitchDiscoveryFilters = {}
): Promise<PitchesPageResult> {
  if (!isSupabaseConfigured() || !uuidSchema.safeParse(viewerId).success) {
    return {
      schemaReady: isSupabaseConfigured(),
      items: [],
      hasMore: false,
      nextCursor: null,
    };
  }

  const safeLimit = Math.min(
    Math.max(Math.trunc(filters.limit ?? 15) || 15, 1),
    50
  );
  const decodedCursor = filters.cursor
    ? decodePitchCursor(filters.cursor)
    : null;

  if (filters.cursor && !decodedCursor) {
    return { schemaReady: true, items: [], hasMore: false, nextCursor: null };
  }

  const normalizedSearch = filters.search?.trim().slice(0, 200) || null;
  const normalizedIndustry = filters.industry?.trim().slice(0, 80) || null;

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("get_discoverable_pitches", {
    p_search: normalizedSearch,
    p_stage: filters.stage ?? null,
    p_industry: normalizedIndustry,
    p_funding_seeking:
      typeof filters.fundingSeeking === "boolean"
        ? filters.fundingSeeking
        : null,
    p_cursor_created_at: decodedCursor?.createdAt ?? null,
    p_cursor_id: decodedCursor?.id ?? null,
    p_limit: safeLimit + 1,
  });

  if (error) {
    if (isMissingSchemaError(error)) {
      return {
        schemaReady: false,
        items: [],
        hasMore: false,
        nextCursor: null,
      };
    }
    return { schemaReady: true, items: [], hasMore: false, nextCursor: null };
  }

  const rows = (data ?? []) as PitchCardSourceRow[];
  const hasMore = rows.length > safeLimit;
  const pageRows = hasMore ? rows.slice(0, safeLimit) : rows;

  const profiles = await hydrateProfileSummaries(
    supabase,
    pageRows.map((row) => row.founder_id)
  );
  const items = pageRows.map((row) =>
    mapPitchCardRow(row, viewerId, profiles)
  );

  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor =
    hasMore && lastRow
      ? encodePitchCursor({ createdAt: lastRow.created_at, id: lastRow.id })
      : null;

  return {
    schemaReady: true,
    items,
    hasMore,
    nextCursor,
  };
}

/**
 * Retrieves the authenticated founder's own non-deleted pitches across all
 * lifecycle statuses (`draft`, `active`, `paused`, `funded`, `archived`).
 */
export async function getMyPitches(
  founderId: string,
  options: {
    status?: PitchStatusEnum | null;
    cursor?: string | null;
    limit?: number;
  } = {}
): Promise<PitchesPageResult> {
  if (!isSupabaseConfigured() || !uuidSchema.safeParse(founderId).success) {
    return {
      schemaReady: isSupabaseConfigured(),
      items: [],
      hasMore: false,
      nextCursor: null,
    };
  }

  const safeLimit = Math.min(
    Math.max(Math.trunc(options.limit ?? 20) || 20, 1),
    50
  );
  const decodedCursor = options.cursor
    ? decodePitchCursor(options.cursor)
    : null;

  if (options.cursor && !decodedCursor) {
    return { schemaReady: true, items: [], hasMore: false, nextCursor: null };
  }

  const supabase = await createSupabaseServerClient();
  let query = supabase
    .from("pitches")
    .select("*")
    .eq("founder_id", founderId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(safeLimit + 1);

  if (options.status) {
    query = query.eq("status", options.status);
  }

  if (decodedCursor) {
    query = query.or(
      `created_at.lt."${decodedCursor.createdAt}",and(created_at.eq."${decodedCursor.createdAt}",id.lt."${decodedCursor.id}")`
    );
  }

  const { data, error } = await query;

  if (error) {
    if (isMissingSchemaError(error)) {
      return {
        schemaReady: false,
        items: [],
        hasMore: false,
        nextCursor: null,
      };
    }
    return { schemaReady: true, items: [], hasMore: false, nextCursor: null };
  }

  const rows = (data ?? []) as PitchRow[];
  const hasMore = rows.length > safeLimit;
  const pageRows = hasMore ? rows.slice(0, safeLimit) : rows;
  const profiles = await hydrateProfileSummaries(supabase, [founderId]);

  const items = pageRows.map((row) =>
    mapPitchCardRow(row, founderId, profiles)
  );
  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor =
    hasMore && lastRow
      ? encodePitchCursor({ createdAt: lastRow.created_at, id: lastRow.id })
      : null;

  return {
    schemaReady: true,
    items,
    hasMore,
    nextCursor,
  };
}

/**
 * Retrieves non-deleted pitches shared directly with the authenticated user
 * through an active, non-expired `approved` access grant.
 */
export async function getSharedWithMePitches(
  viewerId: string,
  options: { cursor?: string | null; limit?: number } = {}
): Promise<PitchesPageResult> {
  if (!isSupabaseConfigured() || !uuidSchema.safeParse(viewerId).success) {
    return {
      schemaReady: isSupabaseConfigured(),
      items: [],
      hasMore: false,
      nextCursor: null,
    };
  }

  const safeLimit = Math.min(
    Math.max(Math.trunc(options.limit ?? 20) || 20, 1),
    50
  );
  const decodedCursor = options.cursor
    ? decodePitchCursor(options.cursor)
    : null;

  if (options.cursor && !decodedCursor) {
    return { schemaReady: true, items: [], hasMore: false, nextCursor: null };
  }

  const supabase = await createSupabaseServerClient();
  const { data: grantRows, error: grantsError } = await supabase
    .from("pitch_access_grants")
    .select("pitch_id, status, expires_at")
    .eq("grantee_id", viewerId)
    .eq("status", "approved");

  if (grantsError) {
    if (isMissingSchemaError(grantsError)) {
      return {
        schemaReady: false,
        items: [],
        hasMore: false,
        nextCursor: null,
      };
    }
    return { schemaReady: true, items: [], hasMore: false, nextCursor: null };
  }

  const activePitchIds = Array.from(
    new Set(
      (grantRows ?? [])
        .filter((row) => isGrantActiveApproval(row))
        .map((row) => row.pitch_id)
    )
  );

  if (activePitchIds.length === 0) {
    return { schemaReady: true, items: [], hasMore: false, nextCursor: null };
  }

  let query = supabase
    .from("pitches")
    .select("*")
    .in("id", activePitchIds)
    .neq("founder_id", viewerId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(safeLimit + 1);

  if (decodedCursor) {
    query = query.or(
      `created_at.lt."${decodedCursor.createdAt}",and(created_at.eq."${decodedCursor.createdAt}",id.lt."${decodedCursor.id}")`
    );
  }

  const { data, error } = await query;
  if (error) {
    return {
      schemaReady: !isMissingSchemaError(error),
      items: [],
      hasMore: false,
      nextCursor: null,
    };
  }

  const rows = (data ?? []) as PitchRow[];
  const hasMore = rows.length > safeLimit;
  const pageRows = hasMore ? rows.slice(0, safeLimit) : rows;
  const profiles = await hydrateProfileSummaries(
    supabase,
    pageRows.map((row) => row.founder_id)
  );

  const items = pageRows.map((row) =>
    mapPitchCardRow(row, viewerId, profiles)
  );
  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor =
    hasMore && lastRow
      ? encodePitchCursor({ createdAt: lastRow.created_at, id: lastRow.id })
      : null;

  return {
    schemaReady: true,
    items,
    hasMore,
    nextCursor,
  };
}

/**
 * Retrieves a single visible pitch detail under caller RLS (`pitches_select_visible`),
 * along with document metadata (without pre-signing private deck URLs),
 * the caller's own access grant (if any), and the caller's own interest inquiry.
 */
export async function getPitchDetail(
  viewerId: string,
  pitchId: string
): Promise<{ schemaReady: boolean; pitch: PitchDetail | null }> {
  if (
    !isSupabaseConfigured() ||
    !uuidSchema.safeParse(viewerId).success ||
    !uuidSchema.safeParse(pitchId).success
  ) {
    return { schemaReady: isSupabaseConfigured(), pitch: null };
  }

  const supabase = await createSupabaseServerClient();
  const { data: pitchRow, error: pitchError } = await supabase
    .from("pitches")
    .select("*")
    .eq("id", pitchId)
    .is("deleted_at", null)
    .maybeSingle();

  if (pitchError) {
    if (isMissingSchemaError(pitchError)) {
      return { schemaReady: false, pitch: null };
    }
    return { schemaReady: true, pitch: null };
  }

  if (!pitchRow) {
    return { schemaReady: true, pitch: null };
  }

  const isOwner = pitchRow.founder_id === viewerId;

  const [profiles, docsRes, grantRes, interestRes] = await Promise.all([
    hydrateProfileSummaries(supabase, [pitchRow.founder_id]),
    supabase
      .from("pitch_documents")
      .select("*")
      .eq("pitch_id", pitchId)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }),
    isOwner
      ? Promise.resolve({ data: null, error: null })
      : supabase
          .from("pitch_access_grants")
          .select("*")
          .eq("pitch_id", pitchId)
          .eq("grantee_id", viewerId)
          .maybeSingle(),
    isOwner
      ? Promise.resolve({ data: null, error: null })
      : supabase
          .from("pitch_interests")
          .select("*")
          .eq("pitch_id", pitchId)
          .eq("interested_user_id", viewerId)
          .maybeSingle(),
  ]);

  const documents = ((docsRes.data ?? []) as PitchDocumentRow[]).map((doc) =>
    mapPitchDocumentRow(doc, isOwner)
  );
  const viewerAccessGrant = grantRes.data
    ? mapAccessGrantSummary(grantRes.data as PitchAccessGrantRow)
    : null;
  const viewerInterest = interestRes.data
    ? mapInterestSummary(interestRes.data as PitchInterestRow)
    : null;

  const isLiveForGrants =
    pitchRow.status === "active" ||
    pitchRow.status === "paused" ||
    pitchRow.status === "funded";

  const canDownloadDocuments =
    isOwner ||
    (pitchRow.visibility === "public" &&
      pitchRow.status === "active" &&
      pitchRow.deck_access_mode === "open") ||
    Boolean(viewerAccessGrant?.isActiveApproval && isLiveForGrants);

  const card = mapPitchCardRow(pitchRow, viewerId, profiles);

  return {
    schemaReady: true,
    pitch: {
      ...card,
      useOfFunds: pitchRow.use_of_funds,
      tractionSummary: pitchRow.traction_summary,
      documents,
      canDownloadDocuments,
      viewerAccessGrant,
      viewerInterest,
    },
  };
}

/**
 * Founder-only list of incoming access requests and active/historical grants
 * for an owned non-deleted pitch. Blocked grantees are excluded by RLS.
 */
export async function getPitchAccessGrantsForFounder(
  founderId: string,
  pitchId: string
): Promise<{
  schemaReady: boolean;
  authorized: boolean;
  items: PitchAccessGrantItem[];
}> {
  if (
    !isSupabaseConfigured() ||
    !uuidSchema.safeParse(founderId).success ||
    !uuidSchema.safeParse(pitchId).success
  ) {
    return {
      schemaReady: isSupabaseConfigured(),
      authorized: false,
      items: [],
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data: pitch, error: pitchError } = await supabase
    .from("pitches")
    .select("id")
    .eq("id", pitchId)
    .eq("founder_id", founderId)
    .is("deleted_at", null)
    .maybeSingle();

  if (pitchError) {
    return {
      schemaReady: !isMissingSchemaError(pitchError),
      authorized: false,
      items: [],
    };
  }

  if (!pitch) {
    return { schemaReady: true, authorized: false, items: [] };
  }

  const { data: rows, error } = await supabase
    .from("pitch_access_grants")
    .select("*")
    .eq("pitch_id", pitchId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });

  if (error) {
    return {
      schemaReady: !isMissingSchemaError(error),
      authorized: true,
      items: [],
    };
  }

  const grants = (rows ?? []) as PitchAccessGrantRow[];
  const profiles = await hydrateProfileSummaries(
    supabase,
    grants.map((g) => g.grantee_id)
  );

  return {
    schemaReady: true,
    authorized: true,
    items: grants.map((grant) => ({
      ...mapAccessGrantSummary(grant),
      grantee:
        profiles.get(grant.grantee_id) ??
        fallbackProfileSummary(grant.grantee_id),
    })),
  };
}

/**
 * Lists the authenticated user's own pending access requests and active
 * approved grants. Associated pitch metadata is hydrated under caller RLS so
 * private or no-longer-visible pitches never leak details.
 */
export async function getMyPitchAccessRequests(
  userId: string
): Promise<{ schemaReady: boolean; items: MyPitchAccessRequestItem[] }> {
  if (!isSupabaseConfigured() || !uuidSchema.safeParse(userId).success) {
    return { schemaReady: isSupabaseConfigured(), items: [] };
  }

  const supabase = await createSupabaseServerClient();
  const { data: rows, error } = await supabase
    .from("pitch_access_grants")
    .select("*")
    .eq("grantee_id", userId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });

  if (error) {
    return {
      schemaReady: !isMissingSchemaError(error),
      items: [],
    };
  }

  const grants = (rows ?? []) as PitchAccessGrantRow[];
  const pitchIds = Array.from(new Set(grants.map((g) => g.pitch_id)));
  const pitchMap = new Map<
    string,
    NonNullable<MyPitchAccessRequestItem["pitch"]>
  >();

  if (pitchIds.length > 0) {
    const { data: pitchRows } = await supabase
      .from("pitches")
      .select(
        "id, startup_name, tagline, industry, stage, status, visibility, deck_access_mode, founder_id"
      )
      .in("id", pitchIds)
      .is("deleted_at", null);

    for (const p of pitchRows ?? []) {
      pitchMap.set(p.id, {
        id: p.id,
        startupName: p.startup_name,
        tagline: p.tagline,
        industry: p.industry,
        stage: p.stage,
        status: p.status,
        visibility: p.visibility,
        deckAccessMode: p.deck_access_mode,
        founderId: p.founder_id,
      });
    }
  }

  return {
    schemaReady: true,
    items: grants.map((grant) => ({
      ...mapAccessGrantSummary(grant),
      pitch: pitchMap.get(grant.pitch_id) ?? null,
    })),
  };
}

/**
 * Founder-only list of received interest inquiries for an owned non-deleted pitch.
 */
export async function getPitchInterestsForFounder(
  founderId: string,
  pitchId: string
): Promise<{
  schemaReady: boolean;
  authorized: boolean;
  items: PitchInterestItem[];
}> {
  if (
    !isSupabaseConfigured() ||
    !uuidSchema.safeParse(founderId).success ||
    !uuidSchema.safeParse(pitchId).success
  ) {
    return {
      schemaReady: isSupabaseConfigured(),
      authorized: false,
      items: [],
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data: pitch, error: pitchError } = await supabase
    .from("pitches")
    .select("id")
    .eq("id", pitchId)
    .eq("founder_id", founderId)
    .is("deleted_at", null)
    .maybeSingle();

  if (pitchError) {
    return {
      schemaReady: !isMissingSchemaError(pitchError),
      authorized: false,
      items: [],
    };
  }

  if (!pitch) {
    return { schemaReady: true, authorized: false, items: [] };
  }

  const { data: rows, error } = await supabase
    .from("pitch_interests")
    .select("*")
    .eq("pitch_id", pitchId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });

  if (error) {
    return {
      schemaReady: !isMissingSchemaError(error),
      authorized: true,
      items: [],
    };
  }

  const interests = (rows ?? []) as PitchInterestRow[];
  const profiles = await hydrateProfileSummaries(
    supabase,
    interests.map((item) => item.interested_user_id)
  );

  return {
    schemaReady: true,
    authorized: true,
    items: interests.map((interest) => ({
      ...mapInterestSummary(interest),
      interestedUser:
        profiles.get(interest.interested_user_id) ??
        fallbackProfileSummary(interest.interested_user_id),
    })),
  };
}

/**
 * Lists the authenticated user's own submitted pitch interest inquiries.
 */
export async function getMyPitchInterests(
  userId: string
): Promise<{ schemaReady: boolean; items: MyPitchInterestItem[] }> {
  if (!isSupabaseConfigured() || !uuidSchema.safeParse(userId).success) {
    return { schemaReady: isSupabaseConfigured(), items: [] };
  }

  const supabase = await createSupabaseServerClient();
  const { data: rows, error } = await supabase
    .from("pitch_interests")
    .select("*")
    .eq("interested_user_id", userId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });

  if (error) {
    return {
      schemaReady: !isMissingSchemaError(error),
      items: [],
    };
  }

  const interests = (rows ?? []) as PitchInterestRow[];
  const pitchIds = Array.from(new Set(interests.map((i) => i.pitch_id)));
  const pitchMap = new Map<
    string,
    NonNullable<MyPitchInterestItem["pitch"]>
  >();

  if (pitchIds.length > 0) {
    const { data: pitchRows } = await supabase
      .from("pitches")
      .select("id, startup_name, tagline, industry, stage, status, founder_id")
      .in("id", pitchIds)
      .is("deleted_at", null);

    for (const p of pitchRows ?? []) {
      pitchMap.set(p.id, {
        id: p.id,
        startupName: p.startup_name,
        tagline: p.tagline,
        industry: p.industry,
        stage: p.stage,
        status: p.status,
        founderId: p.founder_id,
      });
    }
  }

  return {
    schemaReady: true,
    items: interests.map((interest) => ({
      ...mapInterestSummary(interest),
      pitch: pitchMap.get(interest.pitch_id) ?? null,
    })),
  };
}
