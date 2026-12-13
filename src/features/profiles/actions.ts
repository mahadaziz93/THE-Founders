"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import {
  AVATAR_BUCKET,
  buildUserMediaPath,
  getPublicStorageUrl,
  validateUploadedImage,
} from "@/lib/supabase/storage";
import { rateLimit } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";
import type { ActionResult } from "@/types/api";
import {
  educationSchema,
  experienceSchema,
  privacySettingsSchema,
  skillNameSchema,
  toSkillSlug,
  updateProfileSchema,
} from "./schemas";

async function requireAuthenticatedUser() {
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

export async function updateProfileAction(
  input: unknown
): Promise<ActionResult<{ username: string }>> {
  const auth = await requireAuthenticatedUser();
  if (!auth.ok) return auth;

  const parsed = updateProfileSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please fix the highlighted fields.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const { supabase, user } = auth;
  const [{ data: previousProfile }, { data: available }] = await Promise.all([
    supabase
      .from("profiles")
      .select("username")
      .eq("id", user.id)
      .maybeSingle(),
    supabase.rpc("is_username_available", {
      candidate: parsed.data.username,
    }),
  ]);
  if (!available) {
    return {
      ok: false,
      error: "That handle is already taken.",
      fieldErrors: { username: ["Choose another handle."] },
    };
  }

  const { error } = await supabase
    .from("profiles")
    .update({
      username: parsed.data.username,
      full_name: parsed.data.fullName,
      primary_role: parsed.data.primaryRole,
      headline: parsed.data.headline || null,
      bio: parsed.data.bio || null,
      location: parsed.data.location || null,
      website_url: parsed.data.websiteUrl || null,
      linkedin_url: parsed.data.linkedinUrl || null,
      github_url: parsed.data.githubUrl || null,
      x_url: parsed.data.xUrl || null,
      industries: parsed.data.industries,
      open_to: parsed.data.openTo,
    })
    .eq("id", user.id);

  if (error) {
    logger.error("profile.update_failed", { userId: user.id, code: error.code });
    return { ok: false, error: "Unable to save profile changes." };
  }

  if (
    previousProfile?.username &&
    previousProfile.username.toLowerCase() !== parsed.data.username.toLowerCase()
  ) {
    revalidatePath(`/u/${previousProfile.username.toLowerCase()}`);
  }
  revalidatePath(`/u/${parsed.data.username}`);
  revalidatePath("/u/[username]", "page");
  revalidatePath("/settings");
  revalidatePath("/feed");
  revalidatePath("/network");
  revalidatePath("/pitches");
  return {
    ok: true,
    data: { username: parsed.data.username },
    message: "Profile updated.",
  };
}

export async function uploadProfileImageAction(
  formData: FormData
): Promise<ActionResult<{ url: string; path: string }>> {
  const auth = await requireAuthenticatedUser();
  if (!auth.ok) return auth;

  const { supabase, user } = auth;
  const rl = await rateLimit(user.id, {
    namespace: "profile:image_upload",
    limit: 12,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many uploads in a short period. Please wait a moment.",
    };
  }

  const kind = formData.get("kind") === "cover" ? "cover" : "avatar";
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return { ok: false, error: "Select an image file to upload." };
  }

  const validated = await validateUploadedImage(file, kind);
  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }

  const { data: currentProfile } = await supabase
    .from("profiles")
    .select("username, avatar_path, cover_path")
    .eq("id", user.id)
    .maybeSingle();

  const storagePath = buildUserMediaPath(user.id, kind, validated.value.ext);
  const buffer = await file.arrayBuffer();

  const { error: uploadError } = await supabase.storage
    .from(AVATAR_BUCKET)
    .upload(storagePath, buffer, {
      contentType: validated.value.mime,
      cacheControl: "31536000",
      upsert: false,
    });

  if (uploadError) {
    logger.error("profile.image_upload_failed", {
      userId: user.id,
      kind,
      message: uploadError.message,
    });
    return {
      ok: false,
      error: "Failed to upload image. Ensure the avatars storage bucket exists.",
    };
  }

  const updatePayload =
    kind === "cover"
      ? { cover_path: storagePath }
      : { avatar_path: storagePath };
  const { error: updateError } = await supabase
    .from("profiles")
    .update(updatePayload)
    .eq("id", user.id);

  if (updateError) {
    await supabase.storage.from(AVATAR_BUCKET).remove([storagePath]);
    return { ok: false, error: "Could not save uploaded image reference." };
  }

  const previousPath =
    kind === "cover" ? currentProfile?.cover_path : currentProfile?.avatar_path;
  if (previousPath && previousPath !== storagePath) {
    await supabase.storage.from(AVATAR_BUCKET).remove([previousPath]);
  }

  if (currentProfile?.username) {
    revalidatePath(`/u/${currentProfile.username}`);
  }
  revalidatePath("/settings");
  revalidatePath("/feed");
  revalidatePath("/pitches");

  return {
    ok: true,
    data: {
      path: storagePath,
      url: getPublicStorageUrl(AVATAR_BUCKET, storagePath) ?? "",
    },
    message: kind === "cover" ? "Cover banner updated." : "Avatar updated.",
  };
}

export async function addExperienceAction(
  input: unknown
): Promise<ActionResult<{ id: string }>> {
  const auth = await requireAuthenticatedUser();
  if (!auth.ok) return auth;

  const parsed = experienceSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please fix the highlighted experience fields.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const { supabase, user } = auth;
  const { data, error } = await supabase
    .from("profile_experiences")
    .insert({
      user_id: user.id,
      company_name: parsed.data.companyName,
      title: parsed.data.title,
      employment_type: parsed.data.employmentType,
      location: parsed.data.location || null,
      start_date: parsed.data.startDate,
      end_date: parsed.data.isCurrent ? null : parsed.data.endDate || null,
      is_current: parsed.data.isCurrent,
      description: parsed.data.description || null,
    })
    .select("id")
    .single();

  if (error || !data) {
    return { ok: false, error: "Unable to add experience entry." };
  }

  revalidatePath("/u/[username]", "page");
  return { ok: true, data: { id: data.id }, message: "Experience added." };
}

export async function updateExperienceAction(
  experienceId: string,
  input: unknown
): Promise<ActionResult<null>> {
  const auth = await requireAuthenticatedUser();
  if (!auth.ok) return auth;

  const parsed = experienceSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please fix the highlighted experience fields.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const { error } = await auth.supabase
    .from("profile_experiences")
    .update({
      company_name: parsed.data.companyName,
      title: parsed.data.title,
      employment_type: parsed.data.employmentType,
      location: parsed.data.location || null,
      start_date: parsed.data.startDate,
      end_date: parsed.data.isCurrent ? null : parsed.data.endDate || null,
      is_current: parsed.data.isCurrent,
      description: parsed.data.description || null,
    })
    .eq("id", experienceId)
    .eq("user_id", auth.user.id);

  if (error) {
    return { ok: false, error: "Could not update experience entry." };
  }

  revalidatePath("/u/[username]", "page");
  return { ok: true, data: null, message: "Experience updated." };
}

export async function deleteExperienceAction(
  experienceId: string
): Promise<ActionResult<null>> {
  const auth = await requireAuthenticatedUser();
  if (!auth.ok) return auth;

  const { error } = await auth.supabase
    .from("profile_experiences")
    .delete()
    .eq("id", experienceId)
    .eq("user_id", auth.user.id);

  if (error) {
    return { ok: false, error: "Could not remove experience entry." };
  }

  revalidatePath("/u/[username]", "page");
  return { ok: true, data: null };
}

export async function addEducationAction(
  input: unknown
): Promise<ActionResult<{ id: string }>> {
  const auth = await requireAuthenticatedUser();
  if (!auth.ok) return auth;

  const parsed = educationSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please fix the highlighted education fields.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const startYear =
    parsed.data.startYear && !Number.isNaN(parsed.data.startYear)
      ? parsed.data.startYear
      : null;
  const endYear =
    parsed.data.endYear && !Number.isNaN(parsed.data.endYear)
      ? parsed.data.endYear
      : null;

  const { data, error } = await auth.supabase
    .from("profile_education")
    .insert({
      user_id: auth.user.id,
      institution: parsed.data.institution,
      degree: parsed.data.degree || null,
      field_of_study: parsed.data.fieldOfStudy || null,
      start_year: startYear,
      end_year: endYear,
      description: parsed.data.description || null,
    })
    .select("id")
    .single();

  if (error || !data) {
    return { ok: false, error: "Unable to add education entry." };
  }

  revalidatePath("/u/[username]", "page");
  return { ok: true, data: { id: data.id }, message: "Education added." };
}

export async function updateEducationAction(
  educationId: string,
  input: unknown
): Promise<ActionResult<null>> {
  const auth = await requireAuthenticatedUser();
  if (!auth.ok) return auth;

  const parsed = educationSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please fix the highlighted education fields.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const startYear =
    parsed.data.startYear && !Number.isNaN(parsed.data.startYear)
      ? parsed.data.startYear
      : null;
  const endYear =
    parsed.data.endYear && !Number.isNaN(parsed.data.endYear)
      ? parsed.data.endYear
      : null;

  const { error } = await auth.supabase
    .from("profile_education")
    .update({
      institution: parsed.data.institution,
      degree: parsed.data.degree || null,
      field_of_study: parsed.data.fieldOfStudy || null,
      start_year: startYear,
      end_year: endYear,
      description: parsed.data.description || null,
    })
    .eq("id", educationId)
    .eq("user_id", auth.user.id);

  if (error) {
    return { ok: false, error: "Could not update education entry." };
  }

  revalidatePath("/u/[username]", "page");
  return { ok: true, data: null, message: "Education updated." };
}

export async function deleteEducationAction(
  educationId: string
): Promise<ActionResult<null>> {
  const auth = await requireAuthenticatedUser();
  if (!auth.ok) return auth;

  const { error } = await auth.supabase
    .from("profile_education")
    .delete()
    .eq("id", educationId)
    .eq("user_id", auth.user.id);

  if (error) {
    return { ok: false, error: "Could not remove education entry." };
  }

  revalidatePath("/u/[username]", "page");
  return { ok: true, data: null };
}

export async function addSkillAction(
  rawSkillName: string
): Promise<ActionResult<null>> {
  const auth = await requireAuthenticatedUser();
  if (!auth.ok) return auth;

  const parsed = skillNameSchema.safeParse(rawSkillName);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.errors[0]?.message ?? "Invalid skill name.",
    };
  }

  const slug = toSkillSlug(parsed.data);
  if (slug.length < 2) {
    return { ok: false, error: "Skill name must contain letters or numbers." };
  }

  const { supabase, user } = auth;
  let skillId: string | null = null;

  const { data: existing } = await supabase
    .from("skills")
    .select("id")
    .eq("slug", slug)
    .maybeSingle();

  if (existing) {
    skillId = existing.id;
  } else {
    const { data: created, error: createErr } = await supabase
      .from("skills")
      .insert({ slug, name: parsed.data })
      .select("id")
      .single();

    if (createErr || !created) {
      return { ok: false, error: "Unable to register skill." };
    }
    skillId = created.id;
  }

  const { error: linkError } = await supabase
    .from("profile_skills")
    .insert({ user_id: user.id, skill_id: skillId });

  if (linkError) {
    return {
      ok: false,
      error:
        linkError.code === "23505"
          ? "You already listed this skill."
          : "Unable to add skill.",
    };
  }

  revalidatePath("/u/[username]", "page");
  return { ok: true, data: null, message: "Skill added." };
}

export async function removeSkillAction(
  profileSkillId: string
): Promise<ActionResult<null>> {
  const auth = await requireAuthenticatedUser();
  if (!auth.ok) return auth;

  const { error } = await auth.supabase
    .from("profile_skills")
    .delete()
    .eq("id", profileSkillId)
    .eq("user_id", auth.user.id);

  if (error) {
    return { ok: false, error: "Could not remove skill." };
  }

  revalidatePath("/u/[username]", "page");
  return { ok: true, data: null };
}

export async function toggleSkillEndorsementAction(
  profileSkillId: string,
  currentlyEndorsed: boolean
): Promise<ActionResult<{ endorsed: boolean }>> {
  const auth = await requireAuthenticatedUser();
  if (!auth.ok) return auth;

  const { supabase, user } = auth;
  if (currentlyEndorsed) {
    const { error } = await supabase
      .from("skill_endorsements")
      .delete()
      .eq("profile_skill_id", profileSkillId)
      .eq("endorser_id", user.id);

    if (error) {
      return { ok: false, error: "Could not remove endorsement." };
    }
    revalidatePath("/u/[username]", "page");
    return { ok: true, data: { endorsed: false } };
  }

  const { error } = await supabase
    .from("skill_endorsements")
    .insert({ profile_skill_id: profileSkillId, endorser_id: user.id });

  if (error) {
    return { ok: false, error: "Unable to endorse this skill." };
  }

  revalidatePath("/u/[username]", "page");
  return { ok: true, data: { endorsed: true } };
}

export async function updatePrivacySettingsAction(
  input: unknown
): Promise<ActionResult<null>> {
  const auth = await requireAuthenticatedUser();
  if (!auth.ok) return auth;

  const parsed = privacySettingsSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid privacy configuration." };
  }

  const { data: updatedProfile, error } = await auth.supabase
    .from("profiles")
    .update({
      account_visibility: parsed.data.accountVisibility,
      dm_policy: parsed.data.dmPolicy,
      search_indexable: parsed.data.searchIndexable,
    })
    .eq("id", auth.user.id)
    .select("username")
    .maybeSingle();

  if (error) {
    return { ok: false, error: "Failed to save privacy settings." };
  }

  revalidatePath("/settings/privacy");
  revalidatePath("/network");
  revalidatePath("/feed");
  revalidatePath("/saved");
  revalidatePath("/pitches");
  revalidatePath("/pitches/[pitchId]", "page");
  revalidatePath("/posts/[postId]", "page");
  revalidatePath("/u/[username]", "page");
  if (updatedProfile?.username) {
    revalidatePath(`/u/${updatedProfile.username}`);
  }
  return { ok: true, data: null, message: "Privacy preferences saved." };
}

export async function blockUserAction(
  targetUserId: string,
  reason?: string
): Promise<ActionResult<null>> {
  const auth = await requireAuthenticatedUser();
  if (!auth.ok) return auth;

  if (targetUserId === auth.user.id) {
    return { ok: false, error: "You cannot block yourself." };
  }

  const { error } = await auth.supabase.from("user_blocks").insert({
    blocker_id: auth.user.id,
    blocked_id: targetUserId,
    reason: reason?.trim().slice(0, 200) || null,
  });

  if (error && error.code !== "23505") {
    return { ok: false, error: "Could not block this account." };
  }

  revalidatePath("/settings/privacy");
  revalidatePath("/network");
  revalidatePath("/feed");
  revalidatePath("/saved");
  revalidatePath("/notifications");
  revalidatePath("/messages");
  revalidatePath("/messages/[conversationId]", "page");
  revalidatePath("/pitches");
  revalidatePath("/pitches/mine");
  revalidatePath("/pitches/[pitchId]", "page");
  revalidatePath("/posts/[postId]", "page");
  revalidatePath("/u/[username]", "page");
  return { ok: true, data: null, message: "Account blocked." };
}

export async function unblockUserAction(
  targetUserId: string
): Promise<ActionResult<null>> {
  const auth = await requireAuthenticatedUser();
  if (!auth.ok) return auth;

  const { error } = await auth.supabase
    .from("user_blocks")
    .delete()
    .eq("blocker_id", auth.user.id)
    .eq("blocked_id", targetUserId);

  if (error) {
    return { ok: false, error: "Could not unblock account." };
  }

  revalidatePath("/settings/privacy");
  revalidatePath("/network");
  revalidatePath("/feed");
  revalidatePath("/saved");
  revalidatePath("/notifications");
  revalidatePath("/messages");
  revalidatePath("/messages/[conversationId]", "page");
  revalidatePath("/pitches");
  revalidatePath("/pitches/mine");
  revalidatePath("/pitches/[pitchId]", "page");
  revalidatePath("/posts/[postId]", "page");
  revalidatePath("/u/[username]", "page");
  return { ok: true, data: null, message: "Account unblocked." };
}
