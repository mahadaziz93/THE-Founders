import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import type { Database } from "@/types/database.types";
import { getPublicEnv, isSupabaseConfigured } from "@/lib/env";

const PROTECTED_PREFIXES = [
  "/feed",
  "/saved",
  "/reels",
  "/network",
  "/startups/new",
  "/opportunities",
  "/pitches",
  "/communities",
  "/messages",
  "/notifications",
  "/create",
  "/settings",
  "/onboarding",
  "/admin",
];

const AUTH_ROUTES = ["/login", "/signup", "/forgot-password"];

function matchesPrefix(pathname: string, prefixes: string[]): boolean {
  return prefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export async function updateSession(request: NextRequest) {
  const requestId = crypto.randomUUID();
  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });
  response.headers.set("x-request-id", requestId);

  if (!isSupabaseConfigured()) {
    return response;
  }

  const env = getPublicEnv();
  const supabase = createServerClient<Database>(
    env.supabaseUrl,
    env.supabasePublishableKey,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value } of cookiesToSet) {
            request.cookies.set(name, value);
          }
          response = NextResponse.next({ request });
          response.headers.set("x-request-id", requestId);
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  function redirectWithCookies(url: URL): NextResponse {
    const redirectResponse = NextResponse.redirect(url);
    redirectResponse.headers.set("x-request-id", requestId);
    for (const cookie of response.cookies.getAll()) {
      redirectResponse.cookies.set(cookie);
    }
    return redirectResponse;
  }

  const { pathname } = request.nextUrl;

  if (!user && matchesPrefix(pathname, PROTECTED_PREFIXES)) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.searchParams.set("next", pathname);
    return redirectWithCookies(loginUrl);
  }

  if (user) {
    const isAuthPage = matchesPrefix(pathname, AUTH_ROUTES);
    const isProtected = matchesPrefix(pathname, PROTECTED_PREFIXES);

    if (isAuthPage || isProtected) {
      const { data: profile, error: profileErr } = await supabase
        .from("profiles")
        .select("onboarding_completed, system_role")
        .eq("id", user.id)
        .maybeSingle();

      // If Phase 1 migrations have not been applied yet, do not trap users in a redirect loop
      if (profileErr && (profileErr.code === "42P01" || profileErr.code === "PGRST205")) {
        return response;
      }

      const onboardingDone = profile?.onboarding_completed ?? false;

      if (isAuthPage) {
        const dest = request.nextUrl.clone();
        dest.pathname = onboardingDone ? "/feed" : "/onboarding";
        dest.search = "";
        return redirectWithCookies(dest);
      }

      if (!onboardingDone && pathname !== "/onboarding") {
        const onboardingUrl = request.nextUrl.clone();
        onboardingUrl.pathname = "/onboarding";
        return redirectWithCookies(onboardingUrl);
      }

      if (onboardingDone && pathname === "/onboarding") {
        const feedUrl = request.nextUrl.clone();
        feedUrl.pathname = "/feed";
        return redirectWithCookies(feedUrl);
      }

      if (
        pathname.startsWith("/admin") &&
        profile?.system_role !== "moderator" &&
        profile?.system_role !== "admin"
      ) {
        const feedUrl = request.nextUrl.clone();
        feedUrl.pathname = "/feed";
        return redirectWithCookies(feedUrl);
      }
    }
  }

  return response;
}
