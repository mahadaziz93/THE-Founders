import type { Metadata } from "next";
import { isSupabaseConfigured } from "@/lib/env";
import { MfaSecurityPanel } from "@/features/profiles/components/mfa-security-panel";

export const metadata: Metadata = {
  title: "Security & MFA Settings",
};

export default function SecuritySettingsPage() {
  return <MfaSecurityPanel supabaseReady={isSupabaseConfigured()} />;
}
