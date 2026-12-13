import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getCurrentUserProfile } from "@/features/profiles/queries";
import {
  getConversationDetail,
  getConversationMessages,
  getMyConversations,
} from "@/features/messaging/queries";
import { uuidSchema } from "@/features/messaging/schemas";
import { MessagingWorkspace } from "@/features/messaging/components/messaging-workspace";
import { Panel, PanelBody } from "@/components/ui/surface";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Conversation · Messages",
};

export default async function ConversationPage({
  params,
}: {
  params: Promise<{ conversationId: string }>;
}) {
  const { conversationId } = await params;

  if (!uuidSchema.safeParse(conversationId).success) {
    notFound();
  }

  const current = await getCurrentUserProfile();
  if (!current) {
    return (
      <Panel>
        <PanelBody className="space-y-3">
          <p className="text-sm text-ink-muted">
            Sign in with an active account to view this conversation.
          </p>
          <Button asChild size="sm">
            <Link
              href={`/login?next=${encodeURIComponent(`/messages/${conversationId}`)}`}
            >
              Sign in
            </Link>
          </Button>
        </PanelBody>
      </Panel>
    );
  }

  const [initialConversations, detail] = await Promise.all([
    getMyConversations(current.userId, { limit: 20 }),
    getConversationDetail(current.userId, conversationId),
  ]);

  if (!detail) {
    return (
      <MessagingWorkspace
        currentUserId={current.userId}
        initialConversations={initialConversations}
        activeConversationId={conversationId}
        unavailableConversation
      />
    );
  }

  const initialMessages = await getConversationMessages(
    current.userId,
    detail.conversationId,
    { limit: 30 }
  );

  return (
    <MessagingWorkspace
      currentUserId={current.userId}
      initialConversations={initialConversations}
      activeConversationId={detail.conversationId}
      activeDetail={detail}
      initialMessages={initialMessages}
    />
  );
}
