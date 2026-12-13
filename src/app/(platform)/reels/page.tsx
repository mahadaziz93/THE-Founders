import type { Metadata } from "next";
import { PhasePreview } from "@/components/shared/phase-preview";

export const metadata: Metadata = { title: "Reels" };

export default function ReelsPage() {
  return (
    <PhasePreview
      phaseLabel="Scheduled · Phase 3"
      title="Founder Reels"
      description="Full-viewport vertical product demos, build-in-public clips, and startup launch stories."
      highlights={[
        "Scroll-snap vertical playback with adaptive HLS video provider abstraction.",
        "Floating founder & startup stage pills with instant follow, save, and comment drawers.",
        "Keyset-paginated ranking backed by watch-time and completion signals.",
      ]}
    />
  );
}
