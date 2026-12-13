import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isMissingSchemaError } from "@/lib/supabase/errors";
import { isSupabaseConfigured } from "@/lib/env";
import { logger } from "@/lib/logger";

function safeRedirectTarget(nextParam: string | null): string {
  if (!nextParam || !nextParam.startsWith("/") || nextParam.startsWith("//")) {
    return "/feed";
  }
  return nextParam;
}

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const next = safeRedirectTarget(searchParams.get("next"));

  if (!isSupabaseConfigured() || !code) {
    return NextResponse.redirect(`${origin}/login?error=auth_callback_missing`);
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error || !data.user) {
    logger.warn("auth.callback_exchange_failed", {
      code: error?.code ?? "exchange_failed",
    });
    return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
  }

  // Always honor explicit password recovery destinations
  if (next === "/reset-password") {
    return NextResponse.redirect(`${origin}/reset-password`);
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("onboarding_completed")
    .eq("id", data.user.id)
    .maybeSingle();

  if (isMissingSchemaError(profileError)) {
    return NextResponse.redirect(`${origin}/feed`);
  }

  const destination = profile?.onboarding_completed ? next : "/onboarding";
  return NextResponse.redirect(`${origin}${destination}`);
}
