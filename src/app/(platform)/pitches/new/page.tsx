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
import { isProfileSuspended } from "@/features/pitches/format";
import { PitchForm } from "@/features/pitches/components/pitch-form";
import { PitchUnavailable } from "@/features/pitches/components/pitch-unavailable";

export const metadata: Metadata = {
  title: "Create Pitch · Pitch Vault",
};

export default async function NewPitchPage() {
  const current = await getCurrentUserProfile();

  if (!current) {
    return (
      <Panel>
        <PanelBody className="space-y-3">
          <p className="text-sm text-ink-muted">
            Sign in with an active account to create a pitch in the Pitch Vault.
          </p>
          <Button asChild size="sm">
            <Link href="/login?next=/pitches/new">Sign in</Link>
          </Button>
        </PanelBody>
      </Panel>
    );
  }

  if (isProfileSuspended(current.profile)) {
    return (
      <PitchUnavailable
        title="Account suspended"
        description="Your account is currently suspended and cannot publish pitches in the Pitch Vault."
        backHref="/feed"
        backLabel="Return to Feed"
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <Button asChild tone="ghost" size="sm">
          <Link href="/pitches/mine">
            <ArrowLeft className="h-4 w-4" />
            Back to Founder Dashboard
          </Link>
        </Button>
      </div>

      <Panel>
        <PanelHeader>
          <PanelTitle className="text-2xl">Create a Startup Pitch</PanelTitle>
          <PanelSubtitle>
            Save a private draft or publish immediately. After creating your
            pitch, you can attach up to 5 private pitch deck PDFs or images.
          </PanelSubtitle>
        </PanelHeader>
        <PanelBody className="pt-2" />
      </Panel>

      <PitchForm mode="create" />
    </div>
  );
}
