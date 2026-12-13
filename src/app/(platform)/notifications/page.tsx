import type { Metadata } from "next";
import Link from "next/link";
import { getCurrentUserProfile } from "@/features/profiles/queries";
import { getNotifications } from "@/features/notifications/queries";
import { NotificationsFeed } from "@/features/notifications/components/notifications-feed";
import { Panel, PanelBody } from "@/components/ui/surface";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Notifications",
};

export default async function NotificationsPage() {
  const current = await getCurrentUserProfile();

  if (!current) {
    return (
      <Panel>
        <PanelBody className="space-y-3">
          <p className="text-sm text-ink-muted">
            Sign in with an active Supabase schema to view your notifications.
          </p>
          <Button asChild size="sm">
            <Link href="/login">Sign in</Link>
          </Button>
        </PanelBody>
      </Panel>
    );
  }

  const data = await getNotifications(current.userId);

  return (
    <NotificationsFeed
      schemaReady={data.schemaReady}
      items={data.items}
      unreadCount={data.unreadCount}
      initialHasMore={data.hasMore}
      initialNextCursor={data.nextCursor}
    />
  );
}
