import type { Metadata } from "next";
import { PhasePreview } from "@/components/shared/phase-preview";

export const metadata: Metadata = { title: "Opportunities" };

export default function OpportunitiesPage() {
  return (
    <PhasePreview
      phaseLabel="Scheduled · Phase 4"
      title="Co-Founder & Startup Opportunities"
      description="Explore co-founder searches, early engineering roles, and advisory seats across verified startups."
      highlights={[
        "Transparent stage, compensation, and equity bands per listing.",
        "Private applicant tracking visible strictly to applicants and startup admins via RLS.",
        "Direct integration with Permissioned Pitch Deck vaults for investor & partner outreach.",
      ]}
    />
  );
}
