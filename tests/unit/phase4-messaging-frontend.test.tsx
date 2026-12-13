import fs from "node:fs";
import path from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ConversationDetail,
  ConversationListItem,
  ConversationsPageResult,
  MessageItem,
  MessagesPageResult,
} from "@/features/messaging/types";
import type { RelationshipState } from "@/features/network/types";

const {
  mockPush,
  mockRefresh,
  mockPathname,
  mockNotFound,
  mockGetCurrentUserProfile,
  mockGetMyConversations,
  mockGetConversationDetail,
  mockGetConversationMessages,
  mockGetOrCreateDirectConversationAction,
  mockFrom,
} = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockRefresh: vi.fn(),
  mockPathname: vi.fn(() => "/messages"),
  mockNotFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  mockGetCurrentUserProfile: vi.fn(),
  mockGetMyConversations: vi.fn(),
  mockGetConversationDetail: vi.fn(),
  mockGetConversationMessages: vi.fn(),
  mockGetOrCreateDirectConversationAction: vi.fn(),
  mockFrom: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
  usePathname: () => mockPathname(),
  notFound: mockNotFound,
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => React.createElement("a", { href, ...rest }, children),
}));

vi.mock("@/lib/env", () => ({
  isSupabaseConfigured: () => true,
  getPublicEnv: () => ({
    supabaseUrl: "https://demo-project.supabase.co",
    supabasePublishableKey: "sb_publishable_test_key",
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => ({
    from: mockFrom,
  })),
}));

vi.mock("@/features/profiles/queries", () => ({
  getCurrentUserProfile: mockGetCurrentUserProfile,
}));

vi.mock("@/features/messaging/queries", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getMyConversations: mockGetMyConversations,
    getConversationDetail: mockGetConversationDetail,
    getConversationMessages: mockGetConversationMessages,
  };
});

vi.mock("@/features/messaging/actions", () => ({
  getOrCreateDirectConversationAction: mockGetOrCreateDirectConversationAction,
  loadMoreConversationsAction: vi.fn(),
  loadMoreMessagesAction: vi.fn(),
  getMessageWithAttachmentsAction: vi.fn(),
  createMessageAttachmentUploadAction: vi.fn(),
  verifyUploadedMessageAttachmentAction: vi.fn(),
  cleanupOrphanMessageAttachmentsAction: vi.fn(),
  sendMessageAction: vi.fn(),
  editMessageAction: vi.fn(),
  deleteMessageAction: vi.fn(),
  markConversationReadAction: vi.fn(),
  updateConversationPreferencesAction: vi.fn(),
}));

vi.mock("@/components/layout/theme-provider", () => ({
  ThemeToggle: () => React.createElement("button", { type: "button" }, "Theme"),
  useTheme: () => ({ theme: "light", toggleTheme: vi.fn() }),
}));

import {
  applyInboxEventToConversations,
  filterConversations,
  formatConversationTime,
  getDirectMessageEligibility,
  isMessageReadByPartner,
  isRetryableAttachmentError,
  mergeMessagesChronologically,
  prependOlderMessages,
} from "@/features/messaging/ui-state";
import { findDirectConversationIdWithUser } from "@/features/messaging/queries";
import { ConversationList } from "@/features/messaging/components/conversation-list";
import { DirectMessageButton } from "@/features/messaging/components/direct-message-button";
import { MessageAttachmentGallery } from "@/features/messaging/components/message-attachment-gallery";
import { MessageBubble } from "@/features/messaging/components/message-bubble";
import { MessageComposer } from "@/features/messaging/components/message-composer";
import { MessagingWorkspace } from "@/features/messaging/components/messaging-workspace";
import { AppShell } from "@/components/layout/app-shell";
import { PRIMARY_NAV_ITEMS } from "@/components/layout/nav-items";
import MessagesPage from "@/app/(platform)/messages/page";
import ConversationPage from "@/app/(platform)/messages/[conversationId]/page";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const USER_C = "66666666-6666-4666-8666-666666666666";
const CONV_1 = "33333333-3333-4333-8333-333333333333";
const CONV_2 = "44444444-4444-4444-8444-444444444444";
const MSG_1 = "55555555-5555-4555-8555-555555555551";
const MSG_2 = "55555555-5555-4555-8555-555555555552";
const MSG_3 = "55555555-5555-4555-8555-555555555553";

function makeConversationItem(
  overrides: Partial<ConversationListItem> = {}
): ConversationListItem {
  return {
    conversationId: CONV_1,
    partner: {
      id: USER_B,
      username: "sarahchen",
      fullName: "Sarah Chen",
      headline: "Founder at FinStack",
      avatarUrl: null,
      primaryRole: "founder",
      isVerified: true,
    },
    lastMessageId: MSG_2,
    lastMessageAt: "2026-12-13T11:55:00.000Z",
    lastMessagePreview: "Let's review the seed deck tomorrow",
    lastMessageSenderId: USER_B,
    myUnreadCount: 2,
    myLastReadAt: "2026-12-13T11:00:00.000Z",
    myMutedUntil: null,
    isMuted: false,
    partnerLastReadAt: "2026-12-13T11:50:00.000Z",
    partnerLastReadMessageId: MSG_1,
    sortAt: "2026-12-13T11:55:00.000Z",
    createdAt: "2026-12-12T09:00:00.000Z",
    ...overrides,
  };
}

function makeDetail(
  overrides: Partial<ConversationDetail> = {}
): ConversationDetail {
  return {
    conversationId: CONV_1,
    partner: {
      id: USER_B,
      username: "sarahchen",
      fullName: "Sarah Chen",
      headline: "Founder at FinStack",
      avatarUrl: null,
      primaryRole: "founder",
      isVerified: true,
    },
    myUnreadCount: 0,
    myMutedUntil: null,
    isMuted: false,
    myArchivedAt: null,
    myLastReadAt: "2026-12-13T11:55:00.000Z",
    partnerLastReadAt: "2026-12-13T11:50:00.000Z",
    partnerLastReadMessageId: MSG_1,
    canSend: true,
    createdAt: "2026-12-12T09:00:00.000Z",
    ...overrides,
  };
}

function makeMessage(overrides: Partial<MessageItem> = {}): MessageItem {
  return {
    id: MSG_1,
    conversationId: CONV_1,
    senderId: USER_A,
    isOwn: true,
    body: "Hello Sarah!",
    hasAttachment: false,
    attachments: [],
    pitchId: null,
    editedAt: null,
    deletedAt: null,
    isDeleted: false,
    createdAt: "2026-12-13T11:45:00.000Z",
    updatedAt: "2026-12-13T11:45:00.000Z",
    ...overrides,
  };
}

const EMPTY_REL: RelationshipState = {
  isFollowing: false,
  isFollowedBy: false,
  connection: null,
};

describe("Phase 4 Stage 3 Messaging Frontend — State Logic, Rendering & Security", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPathname.mockReturnValue("/messages");
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  // 1. Direct-message policy enforcement (everyone / connections_only / no_one / blocked / suspended)
  it("enforces dm_policy, connection status, suspension, self-DM, and existing-thread rules in getDirectMessageEligibility", () => {
    const now = Date.parse("2026-12-13T12:00:00Z");

    // Unauthenticated & self-profile -> hidden
    expect(
      getDirectMessageEligibility(
        {
          viewerId: null,
          targetProfile: { id: USER_B, dm_policy: "everyone", suspended_until: null },
          relationship: EMPTY_REL,
          existingConversationId: null,
        },
        now
      )
    ).toBe("hidden");

    expect(
      getDirectMessageEligibility(
        {
          viewerId: USER_A,
          targetProfile: { id: USER_A, dm_policy: "everyone", suspended_until: null },
          relationship: EMPTY_REL,
          existingConversationId: null,
        },
        now
      )
    ).toBe("hidden");

    // Suspended target OR suspended viewer -> unavailable (even with existing conversation)
    expect(
      getDirectMessageEligibility(
        {
          viewerId: USER_A,
          targetProfile: {
            id: USER_B,
            dm_policy: "everyone",
            suspended_until: "2026-12-20T00:00:00Z",
          },
          relationship: EMPTY_REL,
          existingConversationId: CONV_1,
        },
        now
      )
    ).toBe("unavailable");

    expect(
      getDirectMessageEligibility(
        {
          viewerId: USER_A,
          viewerSuspendedUntil: "2026-12-14T00:00:00Z",
          targetProfile: { id: USER_B, dm_policy: "everyone", suspended_until: null },
          relationship: EMPTY_REL,
          existingConversationId: null,
        },
        now
      )
    ).toBe("unavailable");

    // everyone -> can_start
    expect(
      getDirectMessageEligibility(
        {
          viewerId: USER_A,
          targetProfile: { id: USER_B, dm_policy: "everyone", suspended_until: null },
          relationship: EMPTY_REL,
          existingConversationId: null,
        },
        now
      )
    ).toBe("can_start");

    // connections_only without accepted connection -> connections_only
    expect(
      getDirectMessageEligibility(
        {
          viewerId: USER_A,
          targetProfile: {
            id: USER_B,
            dm_policy: "connections_only",
            suspended_until: null,
          },
          relationship: {
            isFollowing: true,
            isFollowedBy: true,
            connection: { id: "c1", status: "pending", direction: "outgoing" },
          },
          existingConversationId: null,
        },
        now
      )
    ).toBe("connections_only");

    // connections_only WITH accepted connection -> can_start
    expect(
      getDirectMessageEligibility(
        {
          viewerId: USER_A,
          targetProfile: {
            id: USER_B,
            dm_policy: "connections_only",
            suspended_until: null,
          },
          relationship: {
            isFollowing: true,
            isFollowedBy: false,
            connection: { id: "c1", status: "accepted", direction: "outgoing" },
          },
          existingConversationId: null,
        },
        now
      )
    ).toBe("can_start");

    // no_one without existing conversation -> disabled; with existing conversation -> open
    expect(
      getDirectMessageEligibility(
        {
          viewerId: USER_A,
          targetProfile: { id: USER_B, dm_policy: "no_one", suspended_until: null },
          relationship: EMPTY_REL,
          existingConversationId: null,
        },
        now
      )
    ).toBe("disabled");

    expect(
      getDirectMessageEligibility(
        {
          viewerId: USER_A,
          targetProfile: { id: USER_B, dm_policy: "no_one", suspended_until: null },
          relationship: EMPTY_REL,
          existingConversationId: CONV_1,
        },
        now
      )
    ).toBe("open");
  });

  // 2. DirectMessageButton rendering respects dm_policy cleanly
  it("DirectMessageButton hides for disabled/unavailable, locks for connections_only, and renders Message for eligible profiles", () => {
    expect(
      renderToStaticMarkup(
        React.createElement(DirectMessageButton, {
          targetUserId: USER_B,
          targetName: "Sarah Chen",
          eligibility: "disabled",
        })
      )
    ).toBe("");

    expect(
      renderToStaticMarkup(
        React.createElement(DirectMessageButton, {
          targetUserId: USER_B,
          targetName: "Sarah Chen",
          eligibility: "unavailable",
        })
      )
    ).toBe("");

    const lockedHtml = renderToStaticMarkup(
      React.createElement(DirectMessageButton, {
        targetUserId: USER_B,
        targetName: "Sarah Chen",
        eligibility: "connections_only",
      })
    );
    expect(lockedHtml).toContain("Connect to message");
    expect(lockedHtml).toContain("disabled");

    const openHtml = renderToStaticMarkup(
      React.createElement(DirectMessageButton, {
        targetUserId: USER_B,
        targetName: "Sarah Chen",
        eligibility: "can_start",
      })
    );
    expect(openHtml).toContain("Message");
    expect(openHtml).not.toContain("Connect to message");
  });

  // 3. findDirectConversationIdWithUser enforces canonical UUID order under caller RLS
  it("findDirectConversationIdWithUser queries canonical (direct_user_low, direct_user_high) strictly under caller RLS", async () => {
    const maybeSingleSpy = vi
      .fn()
      .mockResolvedValue({ data: { id: CONV_1 }, error: null });
    const eqHighSpy = vi.fn().mockReturnValue({ maybeSingle: maybeSingleSpy });
    const eqLowSpy = vi.fn().mockReturnValue({ eq: eqHighSpy });
    const eqTypeSpy = vi.fn().mockReturnValue({ eq: eqLowSpy });
    const selectSpy = vi.fn().mockReturnValue({ eq: eqTypeSpy });

    mockFrom.mockImplementationOnce((table: string) => {
      expect(table).toBe("conversations");
      return { select: selectSpy };
    });

    // Pass reversed order (USER_B > USER_A) — must normalize low=USER_A, high=USER_B
    const convId = await findDirectConversationIdWithUser(USER_B, USER_A);
    expect(convId).toBe(CONV_1);
    expect(eqTypeSpy).toHaveBeenCalledWith("type", "direct");
    expect(eqLowSpy).toHaveBeenCalledWith("direct_user_low", USER_A);
    expect(eqHighSpy).toHaveBeenCalledWith("direct_user_high", USER_B);

    // Self lookup and invalid UUID return null without querying DB
    expect(await findDirectConversationIdWithUser(USER_A, USER_A)).toBeNull();
    expect(await findDirectConversationIdWithUser(USER_A, "bad-id")).toBeNull();
    expect(mockFrom).toHaveBeenCalledTimes(1);
  });

  // 4. Inbox rendering, search filtering, pagination, empty & schema-not-ready states
  it("renders ConversationList with previews, unread badges, muted indicator, pagination, empty state, and filters safely", () => {
    const conv1 = makeConversationItem();
    const conv2 = makeConversationItem({
      conversationId: CONV_2,
      partner: {
        id: USER_C,
        username: "marcuslee",
        fullName: "Marcus Lee",
        headline: "Seed Investor",
        avatarUrl: null,
        primaryRole: "investor",
        isVerified: false,
      },
      lastMessagePreview: "Thanks for sharing the metrics",
      lastMessageSenderId: USER_A,
      myUnreadCount: 0,
      isMuted: true,
    });

    const page: ConversationsPageResult = {
      schemaReady: true,
      items: [conv1, conv2],
      hasMore: true,
      nextCursor: "cursor-page-2",
      totalUnreadCount: 2,
    };

    const html = renderToStaticMarkup(
      React.createElement(ConversationList, {
        currentUserId: USER_A,
        initialPage: page,
        activeConversationId: CONV_1,
      })
    );

    expect(html).toContain("Sarah Chen");
    expect(html).toContain("Let&#x27;s review the seed deck tomorrow");
    expect(html).toContain("2 unread");
    expect(html).toContain("Marcus Lee");
    expect(html).toContain("You: Thanks for sharing the metrics");
    expect(html).toContain("Muted conversation");
    expect(html).toContain("Load older conversations");

    // Safe client-side search & unread-only filtering over authorized conversations
    expect(filterConversations([conv1, conv2], "marcus")).toHaveLength(1);
    expect(filterConversations([conv1, conv2], "seed deck")).toHaveLength(1);
    expect(
      filterConversations([conv1, conv2], "", { unreadOnly: true }).map(
        (c) => c.conversationId
      )
    ).toEqual([CONV_1]);

    // Empty + schema-not-ready rendering
    const emptyHtml = renderToStaticMarkup(
      React.createElement(ConversationList, {
        currentUserId: USER_A,
        initialPage: {
          schemaReady: false,
          items: [],
          hasMore: false,
          nextCursor: null,
          totalUnreadCount: 0,
        },
      })
    );
    expect(emptyHtml).toContain("No conversations yet");
    expect(emptyHtml).toContain("Messaging migrations not yet applied");
    expect(emptyHtml).toContain("/network");
  });

  // 5. Conversation access restrictions: invalid UUID, non-member/blocked anti-oracle, unauthenticated
  it("enforces conversation access restrictions on /messages and /messages/[conversationId] without leaking existence", async () => {
    // Unauthenticated /messages renders sign-in prompt
    mockGetCurrentUserProfile.mockResolvedValueOnce(null);
    const anonEl = await MessagesPage();
    const anonHtml = renderToStaticMarkup(anonEl);
    expect(anonHtml).toContain("Sign in");
    expect(anonHtml).toContain("/login?next=/messages");

    // Invalid UUID on /messages/[conversationId] triggers notFound()
    await expect(
      ConversationPage({ params: Promise.resolve({ conversationId: "not-a-uuid" }) })
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mockNotFound).toHaveBeenCalledTimes(1);

    // Non-member, blocked, or nonexistent conversation (detail === null) -> unified anti-oracle UI
    mockGetCurrentUserProfile.mockResolvedValueOnce({
      userId: USER_A,
      email: "a@founders.dev",
      profile: { id: USER_A, username: "founder_a" },
      avatarUrl: null,
      coverUrl: null,
    });
    mockGetMyConversations.mockResolvedValueOnce({
      schemaReady: true,
      items: [],
      hasMore: false,
      nextCursor: null,
      totalUnreadCount: 0,
    });
    mockGetConversationDetail.mockResolvedValueOnce(null);

    const deniedEl = await ConversationPage({
      params: Promise.resolve({ conversationId: CONV_1 }),
    });
    const deniedHtml = renderToStaticMarkup(deniedEl);
    expect(deniedHtml).toContain("Conversation unavailable");
    expect(deniedHtml).toContain("Back to Messages");
    expect(deniedHtml).not.toContain("blocked");
    expect(deniedHtml).not.toContain("suspended");
    expect(mockGetConversationMessages).not.toHaveBeenCalled();
  });

  // 6. Message chronological merging, keyset prepend, edits, soft-delete tombstones, and read receipts
  it("merges chronological messages, preserves hydrated attachments across edits, scrubs tombstones, and computes read receipts accurately", () => {
    const m1 = makeMessage({
      id: MSG_1,
      body: "First",
      createdAt: "2026-12-13T10:00:00.000Z",
    });
    const m2 = makeMessage({
      id: MSG_2,
      senderId: USER_B,
      isOwn: false,
      body: "Second",
      hasAttachment: true,
      attachments: [
        {
          id: "att-1",
          messageId: MSG_2,
          storagePath: `${CONV_1}/${USER_B}/msg-11111111-1111-4111-8111-111111111111.png`,
          signedUrl: "https://demo-project.supabase.co/storage/v1/object/sign/ok",
          mimeType: "image/png",
          byteSize: 2048,
          width: 400,
          height: 300,
          sortOrder: 0,
        },
      ],
      createdAt: "2026-12-13T10:05:00.000Z",
    });
    const m3 = makeMessage({
      id: MSG_3,
      body: "Third",
      createdAt: "2026-12-13T10:10:00.000Z",
    });

    // Prepending older page deduplicates overlapping m2 and sorts ascending
    const merged = prependOlderMessages([m2, m3], [m1, m2]);
    expect(merged.map((m) => m.id)).toEqual([MSG_1, MSG_2, MSG_3]);

    // Realtime UPDATE (edit) with empty unhydrated attachments preserves existing signed URLs
    const afterEdit = mergeMessagesChronologically(merged, {
      ...m2,
      body: "Second (updated)",
      editedAt: "2026-12-13T10:06:00.000Z",
      attachments: [],
    });
    expect(afterEdit[1]?.body).toBe("Second (updated)");
    expect(afterEdit[1]?.attachments).toHaveLength(1);

    // Peer soft-delete UPDATE clears attachments & body completely
    const afterDelete = mergeMessagesChronologically(afterEdit, {
      ...m2,
      body: "",
      hasAttachment: false,
      attachments: [],
      deletedAt: "2026-12-13T10:07:00.000Z",
      isDeleted: true,
    });
    expect(afterDelete[1]?.isDeleted).toBe(true);
    expect(afterDelete[1]?.body).toBe("");
    expect(afterDelete[1]?.attachments).toHaveLength(0);

    // Read receipt checks: own non-deleted read via ID or timestamp; peer/deleted always false
    expect(isMessageReadByPartner(m1, "2026-12-13T10:05:00.000Z", null)).toBe(true);
    expect(isMessageReadByPartner(m3, "2026-12-13T10:05:00.000Z", null)).toBe(false);
    expect(isMessageReadByPartner(m3, null, MSG_3)).toBe(true);
    expect(isMessageReadByPartner(m2, "2026-12-13T12:00:00.000Z", MSG_2)).toBe(false);
    expect(
      isMessageReadByPartner(
        { ...m1, isDeleted: true, deletedAt: "2026-12-13T10:02:00.000Z" },
        "2026-12-13T12:00:00.000Z",
        MSG_1
      )
    ).toBe(false);
  });

  // 7. MessageBubble authorization & tombstone rendering
  it("MessageBubble renders edit/delete controls only for own messages, displays read receipts, and scrubs peer-deleted messages", () => {
    const partner = makeDetail().partner;
    const noop = () => {};
    const noopAsync = async () => {};

    // Own non-deleted message with read receipt & edited flag
    const ownHtml = renderToStaticMarkup(
      React.createElement(MessageBubble, {
        message: makeMessage({
          body: "Updated pitch timeline",
          editedAt: "2026-12-13T11:46:00.000Z",
        }),
        partner,
        showPartnerHeader: false,
        canSend: true,
        isReadByPartner: true,
        showReadReceipt: true,
        onMessageUpdated: noop,
        onMessageDeleted: noop,
        onRefreshAttachments: noopAsync,
      })
    );
    expect(ownHtml).toContain("Updated pitch timeline");
    expect(ownHtml).toContain("Edited");
    expect(ownHtml).toContain("Seen");
    expect(ownHtml).toContain("Edit message");
    expect(ownHtml).toContain("Delete message");

    // Received peer message MUST NOT expose Edit or Delete buttons
    const peerHtml = renderToStaticMarkup(
      React.createElement(MessageBubble, {
        message: makeMessage({
          id: MSG_2,
          senderId: USER_B,
          isOwn: false,
          body: "Sounds good!",
        }),
        partner,
        showPartnerHeader: true,
        canSend: true,
        isReadByPartner: false,
        showReadReceipt: false,
        onMessageUpdated: noop,
        onMessageDeleted: noop,
        onRefreshAttachments: noopAsync,
      })
    );
    expect(peerHtml).toContain("Sarah Chen");
    expect(peerHtml).toContain("Sounds good!");
    expect(peerHtml).not.toContain("Edit message");
    expect(peerHtml).not.toContain("Delete message");

    // Peer-deleted message renders tombstone only
    const deletedHtml = renderToStaticMarkup(
      React.createElement(MessageBubble, {
        message: makeMessage({
          id: MSG_2,
          senderId: USER_B,
          isOwn: false,
          body: "",
          deletedAt: "2026-12-13T11:50:00.000Z",
          isDeleted: true,
        }),
        partner,
        showPartnerHeader: true,
        canSend: true,
        isReadByPartner: false,
        showReadReceipt: false,
        onMessageUpdated: noop,
        onMessageDeleted: noop,
        onRefreshAttachments: noopAsync,
      })
    );
    expect(deletedHtml).toContain("This message was deleted");
    expect(deletedHtml).not.toContain("Edit message");
    expect(deletedHtml).not.toContain("Delete message");

    // Own message when !canSend hides Edit while keeping Delete available
    const lockedOwnHtml = renderToStaticMarkup(
      React.createElement(MessageBubble, {
        message: makeMessage({ body: "Old message" }),
        partner,
        showPartnerHeader: false,
        canSend: false,
        isReadByPartner: false,
        showReadReceipt: true,
        onMessageUpdated: noop,
        onMessageDeleted: noop,
        onRefreshAttachments: noopAsync,
      })
    );
    expect(lockedOwnHtml).not.toContain("Edit message");
    expect(lockedOwnHtml).toContain("Delete message");
    expect(lockedOwnHtml).toContain("Sent");
  });

  // 8. MessageComposer & Attachment fallback/retry states + suspended/blocked lock
  it("MessageComposer enforces maxLength and locks when canSend is false; MessageAttachmentGallery provides fallback reload for missing signed URLs", () => {
    const activeComposerHtml = renderToStaticMarkup(
      React.createElement(MessageComposer, {
        conversationId: CONV_1,
        partnerName: "Sarah Chen",
        canSend: true,
        onMessageSent: () => {},
      })
    );
    expect(activeComposerHtml).toContain('maxLength="4000"');
    expect(activeComposerHtml).toContain("Attach images");
    expect(activeComposerHtml).toContain("image/jpeg,image/png,image/webp");

    const lockedComposerHtml = renderToStaticMarkup(
      React.createElement(MessageComposer, {
        conversationId: CONV_1,
        partnerName: "Sarah Chen",
        canSend: false,
        onMessageSent: () => {},
      })
    );
    expect(lockedComposerHtml).toContain(
      "You can no longer send messages in this conversation"
    );
    expect(lockedComposerHtml).not.toContain("<textarea");

    // Broken / expired signed URL renders graceful fallback + reload action
    const galleryHtml = renderToStaticMarkup(
      React.createElement(MessageAttachmentGallery, {
        attachments: [
          {
            id: "att-expired",
            messageId: MSG_1,
            storagePath: `${CONV_1}/${USER_A}/msg-11111111-1111-4111-8111-111111111111.jpg`,
            signedUrl: null,
            mimeType: "image/jpeg",
            byteSize: 4096,
            width: 800,
            height: 600,
            sortOrder: 0,
          },
        ],
        isOwn: true,
        onRefreshSignedUrls: async () => {},
      })
    );
    expect(galleryHtml).toContain("Image preview unavailable");
    expect(galleryHtml).toContain("Reload image");

    // Retryable vs permanent attachment error classification
    expect(
      isRetryableAttachmentError(
        "Storage is temporarily busy while verifying your image. Please retry shortly."
      )
    ).toBe(true);
    expect(
      isRetryableAttachmentError(
        "Could not verify image size right now. Please retry shortly."
      )
    ).toBe(true);
    expect(
      isRetryableAttachmentError(
        "Uploaded file is not a valid JPEG, PNG, or WebP image and was removed."
      )
    ).toBe(false);
  });

  // 9. Unread count Realtime updates, AppShell navigation & full-width Messages workspace
  it("applies inbox Realtime unread updates cleanly and wires Messages navigation and live badge in AppShell", () => {
    const initial = [makeConversationItem({ myUnreadCount: 1 })];

    // Unread count increases on existing thread -> updates count & signals preview refresh
    const inc = applyInboxEventToConversations(initial, {
      source: "conversation_participants",
      eventType: "UPDATE",
      conversationId: CONV_1,
      unreadCount: 3,
    });
    expect(inc.matchedConversation).toBe(true);
    expect(inc.shouldRefreshList).toBe(true);
    expect(inc.items[0]?.myUnreadCount).toBe(3);

    // Marking read zeroes unread count without triggering unnecessary reload flag
    const cleared = applyInboxEventToConversations(inc.items, {
      source: "conversation_participants",
      eventType: "UPDATE",
      conversationId: CONV_1,
      unreadCount: 0,
    });
    expect(cleared.items[0]?.myUnreadCount).toBe(0);
    expect(cleared.shouldRefreshList).toBe(false);

    // Unseen conversation triggers list refresh
    const unseen = applyInboxEventToConversations(initial, {
      source: "conversation_participants",
      eventType: "INSERT",
      conversationId: CONV_2,
      unreadCount: 1,
    });
    expect(unseen.matchedConversation).toBe(false);
    expect(unseen.shouldRefreshList).toBe(true);

    // PRIMARY_NAV_ITEMS promotes Messages without P4 tag
    const msgNav = PRIMARY_NAV_ITEMS.find((i) => i.href === "/messages");
    expect(msgNav).toBeDefined();
    expect(msgNav?.phaseTag).toBeUndefined();

    // AppShell displays live unreadMessages badge and hides Right Context Rail on /messages
    mockPathname.mockReturnValue("/messages");
    const shellOnMessages = renderToStaticMarkup(
      <AppShell
        user={{
          id: USER_A,
          username: "founder_a",
          fullName: "Alex Rivera",
          headline: "CEO",
          avatarUrl: null,
          primaryRole: "founder",
          isVerified: true,
        }}
        unreadMessages={4}
        unreadNotifications={2}
        pendingRequests={1}
        rightRail={<div>SUGGESTED_RAIL_MARKER</div>}
      >
        <div>WORKSPACE_CONTENT</div>
      </AppShell>
    );
    expect(shellOnMessages).toContain('href="/messages"');
    expect(shellOnMessages).toContain(">4<");
    expect(shellOnMessages).toContain("WORKSPACE_CONTENT");
    expect(shellOnMessages).not.toContain("SUGGESTED_RAIL_MARKER");

    // Outside /messages (e.g. /feed), Right Context Rail stays visible
    mockPathname.mockReturnValue("/feed");
    const shellOnFeed = renderToStaticMarkup(
      <AppShell
        user={{
          id: USER_A,
          username: "founder_a",
          fullName: "Alex Rivera",
          headline: "CEO",
          avatarUrl: null,
          primaryRole: "founder",
          isVerified: true,
        }}
        unreadMessages={4}
        rightRail={<div>SUGGESTED_RAIL_MARKER</div>}
      >
        <div>FEED_CONTENT</div>
      </AppShell>
    );
    expect(shellOnFeed).toContain("SUGGESTED_RAIL_MARKER");
  });

  // 10. Split-pane MessagingWorkspace rendering & Realtime security invariants across all Stage 3 UI components
  it("MessagingWorkspace renders active thread with messages and Stage 3 UI components preserve strict Realtime and attachment security invariants", () => {
    const initialConversations: ConversationsPageResult = {
      schemaReady: true,
      items: [makeConversationItem()],
      hasMore: false,
      nextCursor: null,
      totalUnreadCount: 0,
    };
    const initialMessages: MessagesPageResult = {
      schemaReady: true,
      items: [
        makeMessage({ id: MSG_1, body: "Ready for launch?" }),
        makeMessage({
          id: MSG_2,
          senderId: USER_B,
          isOwn: false,
          body: "Yes, shipping now!",
          createdAt: "2026-12-13T11:46:00.000Z",
        }),
      ],
      hasMore: true,
      nextCursor: "older-cursor",
    };

    const workspaceHtml = renderToStaticMarkup(
      React.createElement(MessagingWorkspace, {
        currentUserId: USER_A,
        initialConversations,
        activeConversationId: CONV_1,
        activeDetail: makeDetail(),
        initialMessages,
      })
    );
    expect(workspaceHtml).toContain("Ready for launch?");
    expect(workspaceHtml).toContain("Yes, shipping now!");
    expect(workspaceHtml).toContain("Load earlier messages");
    expect(
      formatConversationTime("2026-12-13T11:55:00.000Z", Date.parse("2026-12-13T12:00:00.000Z"))
    ).toBe("5m");

    // Static security verification across ALL Stage 3 frontend components
    const componentDir = path.resolve(
      process.cwd(),
      "src/features/messaging/components"
    );
    const componentFiles = fs
      .readdirSync(componentDir)
      .filter((f) => f.endsWith(".tsx"));
    expect(componentFiles.length).toBeGreaterThanOrEqual(7);

    const combinedComponents = componentFiles
      .map((f) => fs.readFileSync(path.join(componentDir, f), "utf8"))
      .join("\n");

    // Never opens raw/public channels or global presence directly in UI components
    expect(combinedComponents).not.toMatch(/presence:founders/i);
    expect(combinedComponents).not.toMatch(/\.channel\(/);
    expect(combinedComponents).not.toMatch(/postgres_changes/);
    expect(combinedComponents).not.toMatch(/event:\s*["']DELETE["']/);

    // Attachment composer uses signed upload (upsert: false), server verification, and orphan cleanup
    const composerSrc = fs.readFileSync(
      path.join(componentDir, "message-composer.tsx"),
      "utf8"
    );
    expect(composerSrc).toMatch(/validateUploadedImage\(/);
    expect(composerSrc).toMatch(/createMessageAttachmentUploadAction\(/);
    expect(composerSrc).toMatch(/uploadToSignedUrl\(/);
    expect(composerSrc).toMatch(/upsert:\s*false/);
    expect(composerSrc).toMatch(/verifyUploadedMessageAttachmentAction\(/);
    expect(composerSrc).toMatch(/cleanupOrphanMessageAttachmentsAction\(/);
    expect(composerSrc).toMatch(/sendMessageAction\(/);

    // ConversationThread gates private Realtime channel on `detail.canSend` and cleans up on unmount
    const threadSrc = fs.readFileSync(
      path.join(componentDir, "conversation-thread.tsx"),
      "utf8"
    );
    expect(threadSrc).toMatch(/if\s*\(!detail\.canSend\)/);
    expect(threadSrc).toMatch(/subscribeToConversationRealtime\(/);
    expect(threadSrc).toMatch(/activeHandle\.unsubscribe\(\)/);
    expect(threadSrc).toMatch(/scrollAnchorRef/);
  });
});
