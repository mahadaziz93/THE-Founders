import type { Metadata } from "next";
import Link from "next/link";
import { getCurrentUserProfile } from "@/features/profiles/queries";
import { ProfileEditForm } from "@/features/profiles/components/profile-edit-form";
import { Panel, PanelBody } from "@/components/ui/surface";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Profile Settings",
};

export default async function ProfileSettingsPage() {
  const current = await getCurrentUserProfile();

  if (!current) {
    return (
      <Panel>
        <PanelBody className="space-y-3">
          <p className="text-sm text-ink-muted">
            Sign in with a connected Supabase project to edit your founder
            profile.
          </p>
          <Button asChild size="sm">
            <Link href="/login">Go to Sign in</Link>
          </Button>
        </PanelBody>
      </Panel>
    );
  }

  return <ProfileEditForm profile={current.profile} />;
}
