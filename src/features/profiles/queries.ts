import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isMissingSchemaError } from "@/lib/supabase/errors";
import { isSupabaseConfigured } from "@/lib/env";
import { AVATAR_BUCKET, getPublicStorageUrl } from "@/lib/supabase/storage";
import type {
  Profile,
  ProfileEducation,
  ProfileExperience,
  ProfileSkillWithDetail,
  Skill,
} from "@/types/database.types";

export interface CurrentUserContext {
  userId: string;
  email: string | null;
  profile: Profile;
  avatarUrl: string | null;
  coverUrl: string | null;
}

export async function getCurrentUserProfile(): Promise<CurrentUserContext | null> {
  if (!isSupabaseConfigured()) return null;

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile) return null;

  return {
    userId: user.id,
    email: user.email ?? null,
    profile,
    avatarUrl: getPublicStorageUrl(AVATAR_BUCKET, profile.avatar_path),
    coverUrl: getPublicStorageUrl(AVATAR_BUCKET, profile.cover_path),
  };
}

export interface ProfileBundle {
  profile: Profile;
  avatarUrl: string | null;
  coverUrl: string | null;
  experiences: ProfileExperience[];
  education: ProfileEducation[];
  skills: ProfileSkillWithDetail[];
  endorsedSkillIds: string[];
  isOwnProfile: boolean;
  viewerId: string | null;
}

export async function getProfileBundleByUsername(
  username: string
): Promise<ProfileBundle | null> {
  if (!isSupabaseConfigured()) return null;

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: profile } = await supabase
    .from("profiles")
    .select("*")
    .eq("username", username.toLowerCase())
    .maybeSingle();

  if (!profile) return null;

  const [expRes, eduRes, skillsRes] = await Promise.all([
    supabase
      .from("profile_experiences")
      .select("*")
      .eq("user_id", profile.id)
      .order("is_current", { ascending: false })
      .order("start_date", { ascending: false }),
    supabase
      .from("profile_education")
      .select("*")
      .eq("user_id", profile.id)
      .order("end_year", { ascending: false, nullsFirst: true }),
    supabase
      .from("profile_skills")
      .select("id, user_id, skill_id, endorsements_count, created_at, skill:skills(*)")
      .eq("user_id", profile.id)
      .order("endorsements_count", { ascending: false }),
  ]);

  const rawSkills = (skillsRes.data ?? []) as unknown as Array<{
    id: string;
    user_id: string;
    skill_id: string;
    endorsements_count: number;
    created_at: string;
    skill: Skill | null;
  }>;

  const skills: ProfileSkillWithDetail[] = rawSkills
    .filter((row): row is ProfileSkillWithDetail => row.skill !== null);

  let endorsedSkillIds: string[] = [];
  if (user && skills.length > 0) {
    const { data: endorsements } = await supabase
      .from("skill_endorsements")
      .select("profile_skill_id")
      .eq("endorser_id", user.id)
      .in(
        "profile_skill_id",
        skills.map((s) => s.id)
      );
    endorsedSkillIds = (endorsements ?? []).map((e) => e.profile_skill_id);
  }

  return {
    profile,
    avatarUrl: getPublicStorageUrl(AVATAR_BUCKET, profile.avatar_path),
    coverUrl: getPublicStorageUrl(AVATAR_BUCKET, profile.cover_path),
    experiences: expRes.data ?? [],
    education: eduRes.data ?? [],
    skills,
    endorsedSkillIds,
    isOwnProfile: user?.id === profile.id,
    viewerId: user?.id ?? null,
  };
}

export async function getSuggestedSkills(): Promise<Skill[]> {
  if (!isSupabaseConfigured()) return [];
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("skills")
    .select("*")
    .order("name", { ascending: true })
    .limit(40);
  return data ?? [];
}

export async function getHasVerifiedMfa(): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.mfa.listFactors();
    if (error || !data) return false;
    const factors = [...(data.totp ?? []), ...(data.all ?? [])];
    return factors.some((factor) => factor.status === "verified");
  } catch {
    return false;
  }
}

export interface BlockedAccountEntry {
  blockedId: string;
  username: string | null;
  fullName: string | null;
  createdAt: string;
  reason: string | null;
}

export async function getBlockedUsers(): Promise<BlockedAccountEntry[]> {
  if (!isSupabaseConfigured()) return [];
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const { data: rpcData, error: rpcError } = await supabase.rpc(
    "get_my_blocked_accounts"
  );

  if (!rpcError && rpcData) {
    return rpcData.map((row) => ({
      blockedId: row.blocked_id,
      username: row.username || null,
      fullName: row.full_name?.trim() || null,
      createdAt: row.created_at,
      reason: row.reason,
    }));
  }

  // Graceful fallback if migration 0007 has not been applied yet
  if (rpcError && !isMissingSchemaError(rpcError)) {
    return [];
  }

  const { data } = await supabase
    .from("user_blocks")
    .select("blocked_id, created_at, reason")
    .eq("blocker_id", user.id)
    .order("created_at", { ascending: false });

  return (data ?? []).map((row) => ({
    blockedId: row.blocked_id,
    username: null,
    fullName: null,
    createdAt: row.created_at,
    reason: row.reason,
  }));
}
