import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Panel, PanelBody } from "@/components/ui/surface";
import { getCurrentUserProfile } from "@/features/profiles/queries";
import { getMyPitches } from "@/features/pitches/queries";
import { isProfileSuspended } from "@/features/pitches/format";
import { FounderPitchesDashboard } from "@/features/pitches/components/founder-pitches-dashboard";
import { PitchUnavailable } from "@/features/pitches/components/pitch-unavailable";

export const metadata: Metadata = {
  title: "Founder Pitch Dashboard",
};

export default async function MyPitchesPage() {
  const current = await getCurrentUserProfile();

  if (!current) {
    return (
      <Panel>
        <PanelBody className="space-y-3">
          <p className="text-sm text-ink-muted">
            Sign in to manage your startup pitches, access requests, and
            investor inquiries.
          </p>
          <Button asChild size="sm">
            <Link href="/login?next=/pitches/mine">Sign in</Link>
          </Button>
        </PanelBody>
      </Panel>
    );
  }

  if (isProfileSuspended(current.profile)) {
    return (
      <PitchUnavailable
        title="Account suspended"
        description="Your account is currently suspended and cannot manage pitches in the Pitch Vault."
        backHref="/feed"
        backLabel="Return to Feed"
      />
    );
  }

  const initialPage = await getMyPitches(current.userId, { limit: 20 });

  return <FounderPitchesDashboard initialPage={initialPage} />;
}
