import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Panel, PanelBody } from "@/components/ui/surface";
import { getCurrentUserProfile } from "@/features/profiles/queries";
import {
  getPitchAccessGrantsForFounder,
  getPitchDetail,
  getPitchInterestsForFounder,
} from "@/features/pitches/queries";
import { isProfileSuspended } from "@/features/pitches/format";
import { uuidSchema } from "@/features/pitches/schemas";
import { PitchDetailView } from "@/features/pitches/components/pitch-detail-view";
import { PitchUnavailable } from "@/features/pitches/components/pitch-unavailable";

export const metadata: Metadata = {
  title: "Pitch Details · Pitch Vault",
};

export default async function PitchDetailPage({
  params,
}: {
  params: Promise<{ pitchId: string }>;
}) {
  const { pitchId } = await params;
  const current = await getCurrentUserProfile();

  if (!current) {
    return (
      <Panel>
        <PanelBody className="space-y-3">
          <p className="text-sm text-ink-muted">
            Sign in with an active account to view pitches in the Pitch Vault.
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
        description="Your account is currently suspended and cannot access pitches in the Pitch Vault."
        backHref="/feed"
        backLabel="Return to Feed"
      />
    );
  }

  // Validate route parameter strictly before querying to avoid malformed UUID errors
  // and render a generic unavailable state so private pitch existence is never leaked.
  if (!uuidSchema.safeParse(pitchId).success) {
    return <PitchUnavailable />;
  }

  const { pitch } = await getPitchDetail(current.userId, pitchId);
  if (!pitch) {
    return <PitchUnavailable />;
  }

  const [grantsRes, interestsRes] = pitch.isOwner
    ? await Promise.all([
        getPitchAccessGrantsForFounder(current.userId, pitch.id),
        getPitchInterestsForFounder(current.userId, pitch.id),
      ])
    : [
        { schemaReady: true, authorized: false, items: [] },
        { schemaReady: true, authorized: false, items: [] },
      ];

  return (
    <PitchDetailView
      pitch={pitch}
      initialFounderGrants={grantsRes.items}
      initialFounderInterests={interestsRes.items}
    />
  );
}
