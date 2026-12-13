import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Panel,
  PanelBody,
  PanelHeader,
  PanelSubtitle,
  PanelTitle,
} from "@/components/ui/surface";
import { getCurrentUserProfile } from "@/features/profiles/queries";
import { getPitchDetail } from "@/features/pitches/queries";
import { isProfileSuspended } from "@/features/pitches/format";
import { uuidSchema } from "@/features/pitches/schemas";
import { PitchDocumentsManager } from "@/features/pitches/components/pitch-documents-manager";
import { PitchForm } from "@/features/pitches/components/pitch-form";
import { PitchUnavailable } from "@/features/pitches/components/pitch-unavailable";

export const metadata: Metadata = {
  title: "Edit Pitch · Pitch Vault",
};

export default async function EditPitchPage({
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
            Sign in with an active account to edit your pitch.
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
        description="Your account is currently suspended and cannot edit pitches in the Pitch Vault."
        backHref="/feed"
        backLabel="Return to Feed"
      />
    );
  }

  if (!uuidSchema.safeParse(pitchId).success) {
    return <PitchUnavailable />;
  }

  const { pitch } = await getPitchDetail(current.userId, pitchId);
  if (!pitch || !pitch.isOwner) {
    // Generic unavailable state prevents leaking private pitch existence to non-owners
    return <PitchUnavailable />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button asChild tone="ghost" size="sm">
          <Link href={`/pitches/${pitch.id}`}>
            <ArrowLeft className="h-4 w-4" />
            Back to Pitch
          </Link>
        </Button>
        <Button asChild tone="outline" size="sm">
          <Link href="/pitches/mine">Founder Dashboard</Link>
        </Button>
      </div>

      <Panel>
        <PanelHeader>
          <PanelTitle className="text-2xl">
            Edit {pitch.startupName}
          </PanelTitle>
          <PanelSubtitle>
            Update startup narrative, funding details, visibility controls, or
            private pitch deck files.
          </PanelSubtitle>
        </PanelHeader>
        <PanelBody className="pt-2" />
      </Panel>

      <PitchForm mode="edit" initialPitch={pitch} />

      <PitchDocumentsManager
        pitchId={pitch.id}
        initialDocuments={pitch.documents}
        isOwner
        canDownloadDocuments
      />
    </div>
  );
}
