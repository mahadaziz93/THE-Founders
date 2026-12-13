"use client";

import * as React from "react";
import { Github, Globe, Linkedin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

type SupportedOAuthProvider = "google" | "linkedin_oidc" | "github";

const PROVIDERS: Array<{
  id: SupportedOAuthProvider;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "google", label: "Continue with Google", icon: Globe },
  { id: "linkedin_oidc", label: "Continue with LinkedIn", icon: Linkedin },
  { id: "github", label: "Continue with GitHub", icon: Github },
];

export function OAuthButtons({
  disabled,
  nextPath = "/feed",
}: {
  disabled?: boolean;
  nextPath?: string;
}) {
  const [pendingProvider, setPendingProvider] =
    React.useState<SupportedOAuthProvider | null>(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  async function handleOAuth(provider: SupportedOAuthProvider) {
    setErrorMessage(null);
    setPendingProvider(provider);
    try {
      const supabase = createSupabaseBrowserClient();
      const redirectTo = `${window.location.origin}/api/auth/callback?next=${encodeURIComponent(
        nextPath
      )}`;
      const { error } = await supabase.auth.signInWithOAuth({
        provider,
        options: { redirectTo },
      });
      if (error) {
        setErrorMessage(error.message);
        setPendingProvider(null);
      }
    } catch {
      setErrorMessage(
        "Supabase OAuth is not configured in .env.local yet. Configure your project credentials first."
      );
      setPendingProvider(null);
    }
  }

  return (
    <div className="space-y-2.5">
      {PROVIDERS.map((provider) => {
        const Icon = provider.icon;
        const isLoading = pendingProvider === provider.id;
        return (
          <Button
            key={provider.id}
            type="button"
            tone="outline"
            className="w-full justify-center"
            disabled={disabled || pendingProvider !== null}
            onClick={() => handleOAuth(provider.id)}
          >
            <Icon className="h-4 w-4 text-ink-muted" />
            <span>{isLoading ? "Redirecting..." : provider.label}</span>
          </Button>
        );
      })}
      {errorMessage ? (
        <p role="alert" className="text-xs font-medium text-danger">
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
}
