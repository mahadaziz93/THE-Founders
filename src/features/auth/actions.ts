"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  isMissingSchemaError,
  mapDatabaseActionError,
} from "@/lib/supabase/errors";
import { getAppUrl, isSupabaseConfigured } from "@/lib/env";
import { rateLimit } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";
import { toSkillSlug } from "@/features/profiles/schemas";
import type { ActionResult } from "@/types/api";
import {
  forgotPasswordSchema,
  onboardingSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  signInSchema,
  signUpSchema,
  USERNAME_REGEX,
} from "./schemas";

async function getClientFingerprint(): Promise<string> {
  const hdrs = await headers();
  const forwarded = hdrs.get("x-forwarded-for")?.split(",")[0]?.trim();
  const realIp = hdrs.get("x-real-ip")?.trim();
  return forwarded || realIp || "local";
}

function sanitizeNextPath(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//")) {
    return "/feed";
  }
  return next;
}

export async function signInWithEmailAction(
  input: unknown,
  nextPath?: string
): Promise<ActionResult<{ redirectTo: string }>> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      error: "Supabase is not configured yet. Add credentials to .env.local.",
    };
  }

  const parsed = signInSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please fix the highlighted fields.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const clientKey = await getClientFingerprint();
  const rl = await rateLimit(`${clientKey}:${parsed.data.email.toLowerCase()}`, {
    namespace: "auth:signin",
    limit: 8,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: `Too many sign-in attempts. Please try again in ${rl.retryAfterSeconds}s.`,
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error || !data.user) {
    logger.warn("auth.signin_failed", {
      email: parsed.data.email,
      code: error?.code ?? "invalid_credentials",
    });
    const isUnconfirmed =
      error?.code === "email_not_confirmed" ||
      error?.message?.toLowerCase().includes("email not confirmed");
    return {
      ok: false,
      error: isUnconfirmed
        ? "Please verify your email address before signing in. You can resend the link on the verification page."
        : "Invalid email or password.",
    };
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("onboarding_completed")
    .eq("id", data.user.id)
    .maybeSingle();

  if (isMissingSchemaError(profileError)) {
    return { ok: true, data: { redirectTo: "/feed" } };
  }

  const destination = profile?.onboarding_completed
    ? sanitizeNextPath(nextPath)
    : "/onboarding";

  return { ok: true, data: { redirectTo: destination } };
}

export async function signUpWithEmailAction(
  input: unknown
): Promise<
  ActionResult<{ requiresEmailVerification: boolean; redirectTo: string }>
> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      error: "Supabase is not configured yet. Add credentials to .env.local.",
    };
  }

  const parsed = signUpSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the highlighted fields.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const clientKey = await getClientFingerprint();
  const rl = await rateLimit(clientKey, {
    namespace: "auth:signup",
    limit: 5,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many sign-up attempts. Please try again shortly.",
    };
  }

  const supabase = await createSupabaseServerClient();
  const redirectUrl = `${getAppUrl()}/api/auth/callback?next=/onboarding`;

  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      emailRedirectTo: redirectUrl,
      data: {
        full_name: parsed.data.fullName,
      },
    },
  });

  if (error) {
    logger.warn("auth.signup_failed", {
      email: parsed.data.email,
      code: error.code ?? "signup_error",
    });
    return {
      ok: false,
      error: error.message || "Unable to create account right now.",
    };
  }

  const needsVerification = !data.session;
  const verifyTarget = `/verify-email?email=${encodeURIComponent(parsed.data.email)}`;
  return {
    ok: true,
    data: {
      requiresEmailVerification: needsVerification,
      redirectTo: needsVerification ? verifyTarget : "/onboarding",
    },
  };
}

export async function resendVerificationEmailAction(
  input: unknown
): Promise<ActionResult<null>> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      error: "Supabase is not configured yet. Add credentials to .env.local.",
    };
  }

  const parsed = resendVerificationSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Enter a valid email address.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const clientKey = await getClientFingerprint();
  const rl = await rateLimit(`${clientKey}:${parsed.data.email.toLowerCase()}`, {
    namespace: "auth:resend_verification",
    limit: 3,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: `Please wait ${rl.retryAfterSeconds}s before requesting another link.`,
    };
  }

  const supabase = await createSupabaseServerClient();
  await supabase.auth.resend({
    type: "signup",
    email: parsed.data.email,
    options: {
      emailRedirectTo: `${getAppUrl()}/api/auth/callback?next=/onboarding`,
    },
  });

  return {
    ok: true,
    data: null,
    message:
      "If that email is awaiting verification, a fresh confirmation link has been sent.",
  };
}

export async function requestPasswordResetAction(
  input: unknown
): Promise<ActionResult<null>> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      error: "Supabase is not configured yet. Add credentials to .env.local.",
    };
  }

  const parsed = forgotPasswordSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Enter a valid email address.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const clientKey = await getClientFingerprint();
  const rl = await rateLimit(clientKey, {
    namespace: "auth:reset",
    limit: 4,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Too many reset requests. Please try again in a few minutes.",
    };
  }

  const supabase = await createSupabaseServerClient();
  await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${getAppUrl()}/api/auth/callback?next=/reset-password`,
  });

  // Always return a generic success message to prevent email enumeration
  return {
    ok: true,
    data: null,
    message:
      "If an account exists for that address, a password reset link has been sent.",
  };
}

export async function updatePasswordAction(
  input: unknown
): Promise<ActionResult<{ redirectTo: string }>> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      error: "Supabase is not configured yet. Add credentials to .env.local.",
    };
  }

  const parsed = resetPasswordSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review your new password requirements.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      ok: false,
      error:
        "Your session or password recovery link has expired. Sign in again or request a new reset link.",
    };
  }

  const clientKey = await getClientFingerprint();
  const rl = await rateLimit(`${clientKey}:${user.id}`, {
    namespace: "auth:password_update",
    limit: 5,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return {
      ok: false,
      error: `Too many password update attempts. Please try again in ${rl.retryAfterSeconds}s.`,
    };
  }

  const { error } = await supabase.auth.updateUser({
    password: parsed.data.password,
  });

  if (error) {
    logger.warn("auth.password_update_failed", {
      userId: user.id,
      code: error.code ?? "update_failed",
    });
    return {
      ok: false,
      error: error.message || "Unable to update your password right now.",
    };
  }

  return {
    ok: true,
    data: { redirectTo: "/feed" },
    message: "Password updated successfully.",
  };
}

export async function signOutAction(): Promise<void> {
  if (isSupabaseConfigured()) {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
  }
  redirect("/login");
}

export async function checkUsernameAvailabilityAction(
  candidate: string
): Promise<ActionResult<{ available: boolean }>> {
  const cleaned = candidate.trim().toLowerCase();
  if (!USERNAME_REGEX.test(cleaned)) {
    return { ok: true, data: { available: false } };
  }
  if (!isSupabaseConfigured()) {
    return { ok: true, data: { available: true } };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("is_username_available", {
    candidate: cleaned,
  });

  if (error) {
    return {
      ok: false,
      error: mapDatabaseActionError(
        error,
        "Could not verify username availability."
      ),
    };
  }
  return { ok: true, data: { available: Boolean(data) } };
}

export async function completeOnboardingAction(
  input: unknown
): Promise<ActionResult<{ username: string }>> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      error: "Supabase is not configured yet. Add credentials to .env.local.",
    };
  }

  const parsed = onboardingSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please fix the highlighted fields.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false, error: "Your session expired. Please sign in again." };
  }

  const { data: available, error: rpcError } = await supabase.rpc(
    "is_username_available",
    {
      candidate: parsed.data.username,
    }
  );
  if (rpcError) {
    return {
      ok: false,
      error: mapDatabaseActionError(
        rpcError,
        "Unable to verify handle availability."
      ),
    };
  }
  if (!available) {
    return {
      ok: false,
      error: "That username is already taken.",
      fieldErrors: { username: ["Choose another unique handle."] },
    };
  }

  const { error } = await supabase
    .from("profiles")
    .update({
      username: parsed.data.username,
      full_name: parsed.data.fullName,
      primary_role: parsed.data.primaryRole,
      headline: parsed.data.headline,
      location: parsed.data.location || null,
      bio: parsed.data.bio || null,
      industries: parsed.data.industries,
      open_to: parsed.data.openTo,
      onboarding_completed: true,
    })
    .eq("id", user.id);

  if (error) {
    logger.error("onboarding.update_failed", {
      userId: user.id,
      code: error.code,
    });
    return {
      ok: false,
      error:
        error.code === "23505"
          ? "That username is already taken."
          : mapDatabaseActionError(error, "Unable to save your profile right now."),
    };
  }

  // Persist initial skills selected during onboarding (idempotent)
  for (const rawSkill of parsed.data.skills) {
    const slug = toSkillSlug(rawSkill);
    if (slug.length < 2) continue;

    let skillId: string | null = null;
    const { data: existingSkill } = await supabase
      .from("skills")
      .select("id")
      .eq("slug", slug)
      .maybeSingle();

    if (existingSkill) {
      skillId = existingSkill.id;
    } else {
      const { data: inserted } = await supabase
        .from("skills")
        .insert({ slug, name: rawSkill })
        .select("id")
        .maybeSingle();
      skillId = inserted?.id ?? null;
    }

    if (skillId) {
      await supabase
        .from("profile_skills")
        .upsert(
          { user_id: user.id, skill_id: skillId },
          { onConflict: "user_id,skill_id", ignoreDuplicates: true }
        );
    }
  }

  revalidatePath("/feed");
  revalidatePath("/network");
  revalidatePath(`/u/${parsed.data.username}`);
  return { ok: true, data: { username: parsed.data.username } };
}
