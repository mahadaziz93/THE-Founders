import type { Metadata } from "next";
import Link from "next/link";
import { getCurrentUserProfile } from "@/features/profiles/queries";
import { getMyConversations } from "@/features/messaging/queries";
import { MessagingWorkspace } from "@/features/messaging/components/messaging-workspace";
import { Panel, PanelBody } from "@/components/ui/surface";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Messages",
};

export default async function MessagesPage() {
  const current = await getCurrentUserProfile();

  if (!current) {
    return (
      <Panel>
        <PanelBody className="space-y-3">
          <p className="text-sm text-ink-muted">
            Sign in with an active account to view and send direct messages.
          </p>
          <Button asChild size="sm">
            <Link href="/login?next=/messages">Sign in</Link>
          </Button>
        </PanelBody>
      </Panel>
    );
  }

  const initialConversations = await getMyConversations(current.userId, {
    limit: 20,
  });

  return (
    <MessagingWorkspace
      currentUserId={current.userId}
      initialConversations={initialConversations}
    />
  );
}
