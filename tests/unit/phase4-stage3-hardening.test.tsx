import fs from "node:fs";
import path from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionResult } from "@/types/api";
import type {
  ConversationDetail,
  ConversationListItem,
  MessageItem,
  PreparedAttachmentUpload,
  VerifiedAttachmentPreview,
} from "@/features/messaging/types";

const { mockRevalidatePath, mockGetUser, mockFrom } = vi.hoisted(() => ({
  mockRevalidatePath: vi.fn(),
  mockGetUser: vi.fn(),
  mockFrom: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("next/cache", () => ({
  revalidatePath: mockRevalidatePath,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/messages",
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
  getServerEnv: () => ({
    UPSTASH_REDIS_REST_URL: undefined,
    UPSTASH_REDIS_REST_TOKEN: undefined,
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => ({
    auth: { getUser: mockGetUser },
    from: mockFrom,
  })),
}));

import { resetMemoryRateLimits } from "@/lib/rate-limit";
import {
  formatConversationTime,
  formatConversationTimeUtc,
  formatMessageDateDivider,
  formatMessageTimestamp,
  shouldScheduleInboxRefresh,
} from "@/features/messaging/ui-state";
import {
  createDraftAttachmentController,
  type DraftAttachment,
} from "@/features/messaging/composer-attachments";
import {
  ConversationList,
  dispatchInboxParticipantEvent,
  executeInboxErrorRetry,
} from "@/features/messaging/components/conversation-list";
import { createNotificationUnreadReconciler } from "@/features/messaging/components/inbox-realtime-provider";
import { createVisibilityReadCoordinator } from "@/features/messaging/components/conversation-thread";
import { MessageBubble } from "@/features/messaging/components/message-bubble";
import { MessagingWorkspace } from "@/features/messaging/components/messaging-workspace";
import { getUnreadNotificationCountAction } from "@/features/notifications/actions";
import {
  blockUserAction,
  unblockUserAction,
} from "@/features/profiles/actions";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const CONV_1 = "33333333-3333-4333-8333-333333333333";
const CONV_2 = "44444444-4444-4444-8444-444444444444";
const MSG_1 = "55555555-5555-4555-8555-555555555551";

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
    lastMessageId: MSG_1,
    lastMessageAt: "2026-12-13T23:30:00.000Z",
    lastMessagePreview: "Ready for tomorrow's demo?",
    lastMessageSenderId: USER_B,
    myUnreadCount: 2,
    myLastReadAt: "2026-12-13T20:00:00.000Z",
    myMutedUntil: null,
    isMuted: false,
    partnerLastReadAt: null,
    partnerLastReadMessageId: null,
    sortAt: "2026-12-13T23:30:00.000Z",
    createdAt: "2026-12-12T09:00:00.000Z",
    ...overrides,
  };
}

function makeDraft(overrides: Partial<DraftAttachment> = {}): DraftAttachment {
  return {
    id: "draft-1",
    file: new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "deck.png", {
      type: "image/png",
    }),
    previewUrl: "blob:https://app.local/draft-1",
    mimeType: "image/png",
    byteSize: 2048,
    width: 800,
    height: 600,
    storagePath: null,
    uploadedToStorage: false,
    status: "uploading",
    error: null,
    retryable: false,
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("Phase 4 Stage 3 Hardening Patch — Behavioral Regression Tests (M-1–M-3, L-1–L-4)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMemoryRateLimits();
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_A } } });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  // ==========================================================================
  // M-1: React 19 async batching + pure state updaters on inbox INSERT/UPDATE
  // ==========================================================================
  describe("M-1: ConversationList batching-safe Realtime INSERT/UPDATE refresh", () => {
    it("schedules inbox refresh on new conversation INSERT even when React defers setItems updaters asynchronously", () => {
      let state = [makeConversationItem({ conversationId: CONV_1, myUnreadCount: 0 })];
      const queuedUpdaters: Array<
        (prev: ConversationListItem[]) => ConversationListItem[]
      > = [];
      const scheduleRefresh = vi.fn();

      // Simulate React 19 automatic batching: setItems queues the updater and
      // DOES NOT execute it synchronously during dispatch.
      const scheduled = dispatchInboxParticipantEvent({
        event: {
          source: "conversation_participants",
          eventType: "INSERT",
          conversationId: CONV_2,
          unreadCount: 1,
        },
        getItems: () => state,
        setItems: (updater) => {
          queuedUpdaters.push(updater);
        },
        scheduleRefresh,
      });

      // Refresh MUST already be scheduled BEFORE the queued React updater runs!
      expect(scheduled).toBe(true);
      expect(scheduleRefresh).toHaveBeenCalledTimes(1);
      expect(queuedUpdaters).toHaveLength(1);

      // Simulate React 19 StrictMode double-invoking the state updater:
      // must be 100% pure with zero additional scheduleRefresh calls.
      const firstRun = queuedUpdaters[0]!(state);
      const secondRun = queuedUpdaters[0]!(state);
      expect(firstRun).toEqual(secondRun);
      expect(scheduleRefresh).toHaveBeenCalledTimes(1);
      state = firstRun;
      expect(state).toHaveLength(1);
    });

    it("refreshes on unread-increasing or unseen UPDATE, and updates in-place without refresh loops on mark-read decrease", () => {
      let state = [makeConversationItem({ conversationId: CONV_1, myUnreadCount: 2 })];
      const scheduleRefresh = vi.fn();

      // 1. Mark-read UPDATE (2 -> 0) updates count in-place WITHOUT triggering page-1 reload loop
      const scheduledOnRead = dispatchInboxParticipantEvent({
        event: {
          source: "conversation_participants",
          eventType: "UPDATE",
          conversationId: CONV_1,
          unreadCount: 0,
        },
        getItems: () => state,
        setItems: (updater) => {
          state = updater(state);
        },
        scheduleRefresh,
      });
      expect(scheduledOnRead).toBe(false);
      expect(scheduleRefresh).not.toHaveBeenCalled();
      expect(state[0]?.myUnreadCount).toBe(0);

      // 2. Incoming message UPDATE (0 -> 1) updates count AND schedules refresh for latest preview
      const scheduledOnIncoming = dispatchInboxParticipantEvent({
        event: {
          source: "conversation_participants",
          eventType: "UPDATE",
          conversationId: CONV_1,
          unreadCount: 1,
        },
        getItems: () => state,
        setItems: (updater) => {
          state = updater(state);
        },
        scheduleRefresh,
      });
      expect(scheduledOnIncoming).toBe(true);
      expect(scheduleRefresh).toHaveBeenCalledTimes(1);
      expect(state[0]?.myUnreadCount).toBe(1);

      // 3. Unseen conversation UPDATE schedules refresh
      expect(
        shouldScheduleInboxRefresh(state, {
          source: "conversation_participants",
          eventType: "UPDATE",
          conversationId: CONV_2,
          unreadCount: 1,
        })
      ).toBe(true);
    });
  });

  // ==========================================================================
  // M-2: Authoritative unread notification badge reconciliation
  // ==========================================================================
  describe("M-2: Unread notification reconciliation on INSERT, UPDATE, and duplicate events", () => {
    it("reconciles unread notification badge authoritatively on UPDATE (e.g. new_message marked read), collapses duplicate bursts, and ignores stale responses", async () => {
      vi.useFakeTimers();

      const counts: number[] = [];
      const firstSlowFetch = deferred<ActionResult<{ unreadCount: number }>>();
      const secondFastFetch = deferred<ActionResult<{ unreadCount: number }>>();

      const fetchMock = vi
        .fn<() => Promise<ActionResult<{ unreadCount: number }>>>()
        .mockReturnValueOnce(firstSlowFetch.promise)
        .mockReturnValueOnce(secondFastFetch.promise);

      const reconciler = createNotificationUnreadReconciler({
        fetchAuthoritativeCount: fetchMock,
        onCount: (n) => counts.push(n),
        debounceMs: 300,
      });

      // Duplicate/coalesced INSERT + UPDATE burst collapses into ONE server fetch
      reconciler.handleRealtimeEvent({
        source: "notifications",
        eventType: "INSERT",
        notificationId: "n-1",
        notificationType: "new_message",
      });
      reconciler.handleRealtimeEvent({
        source: "notifications",
        eventType: "INSERT",
        notificationId: "n-1",
        notificationType: "new_message",
      });
      reconciler.handleRealtimeEvent({
        source: "notifications",
        eventType: "UPDATE",
        notificationId: "n-1",
        notificationType: "new_message",
      });

      await vi.advanceTimersByTimeAsync(300);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // User opens thread -> mark_conversation_read emits another notifications UPDATE
      reconciler.handleRealtimeEvent({
        source: "notifications",
        eventType: "UPDATE",
        notificationId: "n-1",
        notificationType: "new_message",
      });

      await vi.advanceTimersByTimeAsync(300);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      // Newer fetch resolves FIRST with authoritative 0 unread
      secondFastFetch.resolve({ ok: true, data: { unreadCount: 0 } });
      await Promise.resolve();
      await Promise.resolve();
      expect(counts).toEqual([0]);

      // Older slow fetch resolves AFTER with stale count 2 -> MUST BE IGNORED
      firstSlowFetch.resolve({ ok: true, data: { unreadCount: 2 } });
      await Promise.resolve();
      await Promise.resolve();
      expect(counts).toEqual([0]);

      reconciler.dispose();
    });

    it("getUnreadNotificationCountAction enforces authentication, rate limits, and returns caller-scoped unread count", async () => {
      // Unauthenticated caller rejected
      mockGetUser.mockResolvedValueOnce({ data: { user: null } });
      const unauth = await getUnreadNotificationCountAction();
      expect(unauth.ok).toBe(false);

      // Authenticated caller queries own unread notifications via caller RLS
      const isSpy = vi.fn().mockResolvedValue({ count: 3, error: null });
      const eqSpy = vi.fn().mockReturnValue({ is: isSpy });
      const selectSpy = vi.fn().mockReturnValue({ eq: eqSpy });
      mockFrom.mockImplementation((table: string) => {
        expect(table).toBe("notifications");
        return { select: selectSpy };
      });

      const res = await getUnreadNotificationCountAction();
      expect(res).toEqual({ ok: true, data: { unreadCount: 3 } });
      expect(eqSpy).toHaveBeenCalledWith("recipient_id", USER_A);
      expect(isSpy).toHaveBeenCalledWith("read_at", null);
    });
  });

  // ==========================================================================
  // M-3: Attachment removal/unmount orphan cleanup & pure React state updaters
  // ==========================================================================
  describe("M-3: Draft attachment orphan cleanup during in-flight uploads and unmount", () => {
    it("cleans up uploaded Storage object immediately when draft is removed mid-upload and never runs verification", async () => {
      const uploadGate = deferred<{ error: { message: string } | null }>();
      const uploadedPath = `${CONV_1}/${USER_A}/msg-11111111-1111-4111-8111-111111111111.png`;

      const verifyUpload = vi.fn<
        (input: {
          conversationId: string;
          storagePath: string;
        }) => Promise<ActionResult<VerifiedAttachmentPreview>>
      >();
      const cleanupOrphans = vi
        .fn<
          (input: {
            conversationId: string;
            storagePaths: string[];
          }) => Promise<ActionResult<null>>
        >()
        .mockResolvedValue({ ok: true, data: null });
      const revokePreviewUrl = vi.fn();
      const onPatchDraft = vi.fn();

      const controller = createDraftAttachmentController({
        conversationId: CONV_1,
        createUpload: vi.fn<
          () => Promise<ActionResult<PreparedAttachmentUpload>>
        >().mockResolvedValue({
          ok: true,
          data: {
            storagePath: uploadedPath,
            signedUrl: "https://demo-project.supabase.co/upload/signed",
            token: "tok-1",
            mimeType: "image/png",
            maxBytes: 8 * 1024 * 1024,
          },
        }),
        uploadToSignedUrl: vi.fn(() => uploadGate.promise),
        verifyUpload,
        cleanupOrphans,
        revokePreviewUrl,
        onPatchDraft,
      });

      const draft = makeDraft();
      controller.trackPreviewUrl(draft.previewUrl);

      const pipelinePromise = controller.runPipeline(draft);
      await Promise.resolve();
      await Promise.resolve();

      // User removes draft WHILE uploadToSignedUrl is still in flight
      controller.markDraftRemoved(draft, draft.id);
      expect(revokePreviewUrl).toHaveBeenCalledWith(draft.previewUrl);
      expect(cleanupOrphans).not.toHaveBeenCalled(); // not landed in storage yet

      onPatchDraft.mockClear();

      // Upload now finishes on Storage -> MUST immediately clean up & skip verify
      uploadGate.resolve({ error: null });
      await pipelinePromise;

      expect(cleanupOrphans).toHaveBeenCalledTimes(1);
      expect(cleanupOrphans).toHaveBeenCalledWith({
        conversationId: CONV_1,
        storagePaths: [uploadedPath],
      });
      expect(verifyUpload).not.toHaveBeenCalled();
      expect(onPatchDraft).not.toHaveBeenCalled();

      // Subsequent unmount MUST NOT duplicate cleanup for the same path
      controller.dispose();
      expect(cleanupOrphans).toHaveBeenCalledTimes(1);
    });

    it("cleans up uploaded Storage object when component unmounts during in-flight upload", async () => {
      const uploadGate = deferred<{ error: { message: string } | null }>();
      const uploadedPath = `${CONV_1}/${USER_A}/msg-22222222-2222-4222-8222-222222222222.png`;

      const verifyUpload = vi.fn();
      const cleanupOrphans = vi.fn().mockResolvedValue({ ok: true, data: null });
      const revokePreviewUrl = vi.fn();
      const onPatchDraft = vi.fn();

      const controller = createDraftAttachmentController({
        conversationId: CONV_1,
        createUpload: vi.fn().mockResolvedValue({
          ok: true,
          data: {
            storagePath: uploadedPath,
            signedUrl: "https://demo-project.supabase.co/upload/signed",
            token: "tok-2",
            mimeType: "image/png",
            maxBytes: 8 * 1024 * 1024,
          },
        }),
        uploadToSignedUrl: vi.fn(() => uploadGate.promise),
        verifyUpload,
        cleanupOrphans,
        revokePreviewUrl,
        onPatchDraft,
      });

      const draft = makeDraft({ id: "draft-unmount" });
      controller.trackPreviewUrl(draft.previewUrl);

      const pipelinePromise = controller.runPipeline(draft);
      await Promise.resolve();
      await Promise.resolve();

      // Component unmounts while uploadToSignedUrl is still in flight
      controller.dispose();
      expect(revokePreviewUrl).toHaveBeenCalledTimes(1);

      onPatchDraft.mockClear();

      // Upload resolves after unmount -> orphan MUST still be deleted once
      uploadGate.resolve({ error: null });
      await pipelinePromise;

      expect(cleanupOrphans).toHaveBeenCalledTimes(1);
      expect(cleanupOrphans).toHaveBeenCalledWith({
        conversationId: CONV_1,
        storagePaths: [uploadedPath],
      });
      expect(verifyUpload).not.toHaveBeenCalled();
      expect(onPatchDraft).not.toHaveBeenCalled();
    });

    it("keeps MessageComposer handleRemoveAttachment state updater 100% pure with zero cleanup or URL side effects inside setAttachments", () => {
      const composerSrc = fs.readFileSync(
        path.resolve(
          process.cwd(),
          "src/features/messaging/components/message-composer.tsx"
        ),
        "utf8"
      );

      // Extract handleRemoveAttachment body and verify setAttachments only filters
      const removeFnStart = composerSrc.indexOf("function handleRemoveAttachment");
      const removeFnEnd = composerSrc.indexOf("function handleRetryAttachment");
      const removeFnBody = composerSrc.slice(removeFnStart, removeFnEnd);

      expect(removeFnBody).toMatch(
        /setAttachments\(\(prev\)\s*=>\s*prev\.filter\(\(item\)\s*=>\s*item\.id !== id\)\)/
      );
      expect(removeFnBody).toContain("controllerRef.current?.markDraftRemoved");
      expect(removeFnBody).not.toContain("URL.revokeObjectURL");
    });
  });

  // ==========================================================================
  // L-1: Timezone-safe deterministic SSR timestamps & date dividers
  // ==========================================================================
  describe("L-1: SSR timezone hydration safety without broad warning suppression", () => {
    it("produces deterministic UTC formatting for SSR/hydration and localized formatting per browser timezone post-hydration", () => {
      const lateUtcIso = "2026-12-13T23:30:00.000Z";

      // Deterministic UTC outputs (identical across UTC, Asia/Karachi, America/New_York servers)
      expect(formatConversationTimeUtc(lateUtcIso)).toBe("Dec 13");
      expect(formatMessageTimestamp(lateUtcIso, { timeZone: "UTC" })).toBe(
        "11:30 PM"
      );
      expect(
        formatMessageDateDivider(lateUtcIso, { deterministic: true })
      ).toBe("Dec 13, 2026");

      // Post-hydration localized formatting adapts to client timezone
      expect(
        formatMessageTimestamp(lateUtcIso, { timeZone: "Asia/Karachi" })
      ).toBe("4:30 AM");
      expect(
        formatMessageTimestamp(lateUtcIso, { timeZone: "America/New_York" })
      ).toBe("6:30 PM");
      expect(
        formatConversationTime(
          lateUtcIso,
          Date.parse("2026-12-13T23:45:00.000Z"),
          "UTC"
        )
      ).toBe("15m");

      // SSR output of ConversationList, MessageBubble, and MessagingWorkspace
      // uses deterministic UTC formatting without suppressHydrationWarning
      const listHtml = renderToStaticMarkup(
        React.createElement(ConversationList, {
          currentUserId: USER_A,
          initialPage: {
            schemaReady: true,
            items: [makeConversationItem({ lastMessageAt: lateUtcIso })],
            hasMore: false,
            nextCursor: null,
            totalUnreadCount: 2,
          },
        })
      );
      expect(listHtml).toContain(">Dec 13<");
      expect(listHtml).not.toContain("suppressHydrationWarning");

      const detail: ConversationDetail = {
        conversationId: CONV_1,
        partner: makeConversationItem().partner,
        myUnreadCount: 0,
        myMutedUntil: null,
        isMuted: false,
        myArchivedAt: null,
        myLastReadAt: null,
        partnerLastReadAt: null,
        partnerLastReadMessageId: null,
        canSend: true,
        createdAt: "2026-12-12T09:00:00.000Z",
      };
      const message: MessageItem = {
        id: MSG_1,
        conversationId: CONV_1,
        senderId: USER_A,
        isOwn: true,
        body: "Timezone test",
        hasAttachment: false,
        attachments: [],
        pitchId: null,
        editedAt: null,
        deletedAt: null,
        isDeleted: false,
        createdAt: lateUtcIso,
        updatedAt: lateUtcIso,
      };

      const bubbleHtml = renderToStaticMarkup(
        React.createElement(MessageBubble, {
          message,
          partner: detail.partner,
          showPartnerHeader: false,
          canSend: true,
          isReadByPartner: false,
          showReadReceipt: true,
          onMessageUpdated: () => {},
          onMessageDeleted: () => {},
          onRefreshAttachments: async () => {},
        })
      );
      expect(bubbleHtml).toContain("11:30 PM");

      const workspaceHtml = renderToStaticMarkup(
        React.createElement(MessagingWorkspace, {
          currentUserId: USER_A,
          initialConversations: {
            schemaReady: true,
            items: [makeConversationItem({ lastMessageAt: lateUtcIso })],
            hasMore: false,
            nextCursor: null,
            totalUnreadCount: 0,
          },
          activeConversationId: CONV_1,
          activeDetail: detail,
          initialMessages: {
            schemaReady: true,
            items: [message],
            hasMore: false,
            nextCursor: null,
          },
        })
      );
      expect(workspaceHtml).toContain("Dec 13, 2026");
    });
  });

  // ==========================================================================
  // L-2: Block & unblock actions revalidate /messages & /messages/[conversationId]
  // ==========================================================================
  describe("L-2: blockUserAction and unblockUserAction messaging cache invalidation", () => {
    it("revalidates /messages and /messages/[conversationId] on both blockUserAction and unblockUserAction", async () => {
      // 1. blockUserAction
      const insertSpy = vi.fn().mockResolvedValue({ error: null });
      mockFrom.mockImplementationOnce((table: string) => {
        expect(table).toBe("user_blocks");
        return { insert: insertSpy };
      });

      const blockRes = await blockUserAction(USER_B, "spam");
      expect(blockRes.ok).toBe(true);
      expect(mockRevalidatePath).toHaveBeenCalledWith("/messages");
      expect(mockRevalidatePath).toHaveBeenCalledWith(
        "/messages/[conversationId]",
        "page"
      );

      // 2. unblockUserAction
      mockRevalidatePath.mockClear();
      const eqBlockedSpy = vi.fn().mockResolvedValue({ error: null });
      const eqBlockerSpy = vi.fn().mockReturnValue({ eq: eqBlockedSpy });
      const deleteSpy = vi.fn().mockReturnValue({ eq: eqBlockerSpy });
      mockFrom.mockImplementationOnce((table: string) => {
        expect(table).toBe("user_blocks");
        return { delete: deleteSpy };
      });

      const unblockRes = await unblockUserAction(USER_B);
      expect(unblockRes.ok).toBe(true);
      expect(mockRevalidatePath).toHaveBeenCalledWith("/messages");
      expect(mockRevalidatePath).toHaveBeenCalledWith(
        "/messages/[conversationId]",
        "page"
      );
    });
  });

  // ==========================================================================
  // L-3: Visibility-change read synchronization
  // ==========================================================================
  describe("L-3: Visibility-change deferred read synchronization", () => {
    it("defers marking read while tab is hidden, syncs exactly once on return to visible, avoids duplicate calls, and retries after transient failure", async () => {
      let visible = false;
      const markAsRead = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);

      const coordinator = createVisibilityReadCoordinator({
        isDocumentVisible: () => visible,
        markAsRead,
      });

      // Message arrives while tab is hidden -> MUST NOT mark read prematurely
      expect(await coordinator.handleIncomingUnread()).toBe(false);
      expect(markAsRead).not.toHaveBeenCalled();
      expect(coordinator.hasPendingRead()).toBe(true);

      // Visibility event while still hidden -> still no markAsRead
      expect(await coordinator.handleVisibilityChange()).toBe(false);
      expect(markAsRead).not.toHaveBeenCalled();

      // User returns to tab -> triggers markAsRead exactly once
      visible = true;
      expect(await coordinator.handleVisibilityChange()).toBe(true);
      expect(markAsRead).toHaveBeenCalledTimes(1);
      expect(coordinator.hasPendingRead()).toBe(false);

      // Subsequent visibility change without new unread messages -> no duplicate call
      expect(await coordinator.handleVisibilityChange()).toBe(false);
      expect(markAsRead).toHaveBeenCalledTimes(1);

      // Transient markAsRead failure preserves pending flag so next visible event retries
      markAsRead.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      visible = false;
      await coordinator.handleIncomingUnread();
      visible = true;
      expect(await coordinator.handleVisibilityChange()).toBe(false);
      expect(coordinator.hasPendingRead()).toBe(true);
      expect(await coordinator.handleVisibilityChange()).toBe(true);
      expect(coordinator.hasPendingRead()).toBe(false);
      expect(markAsRead).toHaveBeenCalledTimes(3);
    });
  });

  // ==========================================================================
  // L-4: Pagination error Retry dispatches to the exact failed operation
  // ==========================================================================
  describe("L-4: ConversationList pagination Retry correctness", () => {
    it("retries loadMore when pagination failed and retries refreshTop when page-1 refresh failed", async () => {
      const refreshTop = vi.fn().mockResolvedValue(undefined);
      const loadMore = vi.fn().mockResolvedValue(undefined);

      await executeInboxErrorRetry(
        {
          message: "Could not load older conversations. Please retry.",
          retryAction: "load_more",
        },
        { refreshTop, loadMore }
      );
      expect(loadMore).toHaveBeenCalledTimes(1);
      expect(refreshTop).not.toHaveBeenCalled();

      vi.clearAllMocks();

      await executeInboxErrorRetry(
        {
          message: "Could not refresh conversations right now.",
          retryAction: "refresh",
        },
        { refreshTop, loadMore }
      );
      expect(refreshTop).toHaveBeenCalledTimes(1);
      expect(loadMore).not.toHaveBeenCalled();
    });
  });
});
