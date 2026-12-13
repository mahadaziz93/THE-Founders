import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Bookmark, Lock } from "lucide-react";
import { getCurrentUserProfile } from "@/features/profiles/queries";
import { getSavedPostsFeed } from "@/features/feed/queries";
import { FeedStream } from "@/features/feed/components/feed-stream";
import {
  Panel,
  PanelHeader,
  PanelSubtitle,
  PanelTitle,
  PillBadge,
} from "@/components/ui/surface";

export const metadata: Metadata = {
  title: "Saved Posts",
  robots: { index: false, follow: false },
};

export default async function SavedPostsPage() {
  const current = await getCurrentUserProfile();
  if (!current) {
    redirect("/login?next=/saved");
  }

  const savedFeed = await getSavedPostsFeed(current.userId, { limit: 15 });

  return (
    <div className="space-y-5">
      <Panel>
        <PanelHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bookmark className="h-5 w-5 text-accent" />
              <PanelTitle className="text-2xl">Saved Posts</PanelTitle>
            </div>
            <PillBadge tone="neutral">
              <Lock className="h-3 w-3" />
              Only visible to you
            </PillBadge>
          </div>
          <PanelSubtitle>
            Posts you bookmarked from across The Founders. Your saved list is
            private and automatically removes content you no longer have access
            to view.
          </PanelSubtitle>
        </PanelHeader>
      </Panel>

      <FeedStream
        mode="saved"
        viewerId={current.userId}
        initialFeed={savedFeed}
      />
    </div>
  );
}
