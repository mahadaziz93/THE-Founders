import type { Metadata } from "next";
import { PhasePreview } from "@/components/shared/phase-preview";

export const metadata: Metadata = { title: "Startups" };

export default function StartupsPage() {
  return (
    <PhasePreview
      phaseLabel="Scheduled · Phase 3"
      title="Startup Ecosystem Directory"
      description="Discover verified ventures, track launch milestones, and follow founding teams across stages and verticals."
      highlights={[
        "Filterable directory by stage, industry, hiring status, and active fundraising.",
        "Dedicated Startup Showcase pages with founding team rosters and traction timelines.",
        "Role-based Startup Admin dashboard protected by PostgreSQL RLS.",
      ]}
    />
  );
}
