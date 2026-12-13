import type { Metadata } from "next";
import Link from "next/link";
import {
  getBlockedUsers,
  getCurrentUserProfile,
} from "@/features/profiles/queries";
import { PrivacySettingsForm } from "@/features/profiles/components/privacy-settings-form";
import { Panel, PanelBody } from "@/components/ui/surface";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Privacy & Safety Settings",
};

export default async function PrivacySettingsPage() {
  const [current, blockedUsers] = await Promise.all([
    getCurrentUserProfile(),
    getBlockedUsers(),
  ]);

  if (!current) {
    return (
      <Panel>
        <PanelBody className="space-y-3">
          <p className="text-sm text-ink-muted">
            Sign in with a connected Supabase project to configure privacy
            settings.
          </p>
          <Button asChild size="sm">
            <Link href="/login">Go to Sign in</Link>
          </Button>
        </PanelBody>
      </Panel>
    );
  }

  return (
    <PrivacySettingsForm
      profile={current.profile}
      blockedUsers={blockedUsers}
    />
  );
}
