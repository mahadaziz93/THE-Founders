import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Panel, PanelBody } from "@/components/ui/surface";
import { getCurrentUserProfile } from "@/features/profiles/queries";
import {
  getDiscoverablePitches,
  getMyPitchAccessRequests,
  getMyPitchInterests,
  getSharedWithMePitches,
} from "@/features/pitches/queries";
import { isProfileSuspended } from "@/features/pitches/format";
import { PitchDiscoveryView } from "@/features/pitches/components/pitch-discovery-view";
import { PitchUnavailable } from "@/features/pitches/components/pitch-unavailable";

export const metadata: Metadata = {
  title: "Pitch Vault",
  description:
    "Discover vetted startup pitches, request gated deck access, and connect with founders.",
};

export default async function PitchVaultPage() {
  const current = await getCurrentUserProfile();

  if (!current) {
    return (
      <Panel>
        <PanelBody className="space-y-3">
          <p className="text-sm text-ink-muted">
            Sign in with an active account to explore the Pitch Vault.
          </p>
          <Button asChild size="sm">
            <Link href="/login?next=/pitches">Sign in</Link>
          </Button>
        </PanelBody>
      </Panel>
    );
  }

  if (isProfileSuspended(current.profile)) {
    return (
      <PitchUnavailable
        title="Account suspended"
        description="Your account is currently suspended and cannot access the Pitch Vault."
        backHref="/feed"
        backLabel="Return to Feed"
      />
    );
  }

  const [discoverPage, sharedPage, myRequestsRes, myInterestsRes] =
    await Promise.all([
      getDiscoverablePitches(current.userId, { limit: 15 }),
      getSharedWithMePitches(current.userId, { limit: 20 }),
      getMyPitchAccessRequests(current.userId),
      getMyPitchInterests(current.userId),
    ]);

  return (
    <PitchDiscoveryView
      initialDiscover={discoverPage}
      initialShared={sharedPage}
      initialMyRequests={myRequestsRes.items}
      initialMyInterests={myInterestsRes.items}
    />
  );
}
