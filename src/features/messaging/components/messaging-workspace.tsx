"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, Lock, MessageSquare, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import type {
  ConversationDetail,
  ConversationsPageResult,
  MessagesPageResult,
} from "../types";
import { ConversationList } from "./conversation-list";
import { ConversationThread } from "./conversation-thread";

interface MessagingWorkspaceProps {
  currentUserId: string;
  initialConversations: ConversationsPageResult;
  activeConversationId?: string | null;
  activeDetail?: ConversationDetail | null;
  initialMessages?: MessagesPageResult | null;
  unavailableConversation?: boolean;
}

export function MessagingWorkspace({
  currentUserId,
  initialConversations,
  activeConversationId = null,
  activeDetail = null,
  initialMessages = null,
  unavailableConversation = false,
}: MessagingWorkspaceProps) {
  const hasActiveRoute = Boolean(activeConversationId);
  const [readSync, setReadSync] = React.useState<{
    conversationId: string;
    totalUnreadCount: number;
  } | null>(null);

  const handleConversationRead = React.useCallback(
    (conversationId: string, totalUnreadCount: number) => {
      setReadSync({ conversationId, totalUnreadCount });
    },
    []
  );

  return (
    <div className="flex h-[calc(100vh-8.5rem)] min-h-[540px] overflow-hidden rounded-2xl border border-border bg-surface-elevated shadow-card md:h-[calc(100vh-3.5rem)]">
      {/* Left Pane: Inbox List (hidden on mobile/tablet when viewing a thread) */}
      <div
        className={cn(
          "w-full shrink-0 border-r border-border lg:block lg:w-[340px]",
          hasActiveRoute ? "hidden" : "block"
        )}
      >
        <ConversationList
          currentUserId={currentUserId}
          initialPage={initialConversations}
          activeConversationId={activeConversationId}
          readSync={readSync}
        />
      </div>

      {/* Right Pane: Active Thread, Unavailable Notice, or Desktop Empty Prompt */}
      <div
        className={cn(
          "min-w-0 flex-1 flex-col",
          hasActiveRoute ? "flex" : "hidden lg:flex"
        )}
      >
        {activeDetail && initialMessages ? (
          <ConversationThread
            key={activeDetail.conversationId}
            currentUserId={currentUserId}
            initialDetail={activeDetail}
            initialMessagesPage={initialMessages}
            onConversationRead={handleConversationRead}
          />
        ) : unavailableConversation ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-subtle text-ink-subtle">
              <Lock className="h-6 w-6" />
            </div>
            <h2 className="mt-4 font-display text-lg font-semibold text-ink">
              Conversation unavailable
            </h2>
            <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-ink-muted">
              This conversation does not exist or you no longer have permission
              to access it.
            </p>
            <Button asChild tone="outline" size="sm" className="mt-4">
              <Link href="/messages">
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Messages
              </Link>
            </Button>
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center bg-surface/40 px-6 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-soft text-accent">
              <MessageSquare className="h-7 w-7" />
            </div>
            <h2 className="mt-4 font-display text-lg font-semibold text-ink">
              Founder Direct Messaging
            </h2>
            <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-ink-muted">
              Select a conversation from the left to view messages, share
              private images, and collaborate in real time.
            </p>
            {initialConversations.items.length === 0 ? (
              <Button asChild tone="outline" size="sm" className="mt-4">
                <Link href="/network">
                  <Users className="h-3.5 w-3.5" />
                  Browse founders
                </Link>
              </Button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
