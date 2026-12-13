import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildUserInboxTopic,
  subscribeToConversationRealtime,
  subscribeToInboxRealtime,
  TYPING_BROADCAST_EVENT,
  TYPING_EXPIRE_MS,
  TYPING_THROTTLE_MS,
} from "@/features/messaging/realtime";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const CONV_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_CONV_ID = "44444444-4444-4444-8444-444444444444";
const MSG_ID = "55555555-5555-4555-8555-555555555555";

interface RegisteredHandler {
  type: string;
  filter: Record<string, unknown>;
  callback: (payload: Record<string, unknown>) => void;
}

function createFakeRealtimeClient() {
  const handlers: RegisteredHandler[] = [];
  let subscribeCallback: ((status: string, err?: Error) => void) | null = null;
  let presenceStateMap: Record<string, unknown[]> = {};

  const mockSetAuth = vi.fn().mockResolvedValue(undefined);
  const mockSend = vi.fn().mockResolvedValue("ok");
  const mockTrack = vi.fn().mockResolvedValue("ok");
  const mockUntrack = vi.fn().mockResolvedValue("ok");
  const mockRemoveChannel = vi.fn().mockResolvedValue("ok");

  const fakeChannel = {
    on: vi.fn(
      (
        type: string,
        filter: Record<string, unknown>,
        callback: (payload: Record<string, unknown>) => void
      ) => {
        handlers.push({ type, filter, callback });
        return fakeChannel;
      }
    ),
    subscribe: vi.fn((cb?: (status: string, err?: Error) => void) => {
      subscribeCallback = cb ?? null;
      return fakeChannel;
    }),
    send: mockSend,
    track: mockTrack,
    untrack: mockUntrack,
    presenceState: vi.fn(() => presenceStateMap),
  };

  const mockChannelFactory = vi.fn(() => fakeChannel);

  const client = {
    realtime: { setAuth: mockSetAuth },
    channel: mockChannelFactory,
    removeChannel: mockRemoveChannel,
  };

  return {
    client: client as unknown as Parameters<
      typeof subscribeToConversationRealtime
    >[0]["client"],
    handlers,
    fakeChannel,
    mockSetAuth,
    mockChannelFactory,
    mockSend,
    mockTrack,
    mockUntrack,
    mockRemoveChannel,
    triggerStatus(status: string, err?: Error) {
      subscribeCallback?.(status, err);
    },
    setPresenceState(next: Record<string, unknown[]>) {
      presenceStateMap = next;
    },
  };
}

describe("Phase 4 Stage 2 Private Conversation Realtime & Inbox Sync", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("never defines or references a global presence channel anywhere in messaging Realtime code", () => {
    const realtimeSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/features/messaging/realtime.ts"),
      "utf8"
    );
    expect(realtimeSource).not.toMatch(/presence:founders/i);
    expect(realtimeSource).toMatch(/private:\s*true/);
    expect(realtimeSource).toMatch(/buildPrivateConversationTopic/);
  });

  it("subscribes to private conversation:<uuid> channel with setAuth(), delivers messages, read receipts, typing, and scoped presence", async () => {
    const fake = createFakeRealtimeClient();
    const onMessage = vi.fn();
    const onReadReceipt = vi.fn();
    const onTypingChange = vi.fn();
    const onPeerPresenceChange = vi.fn();
    const onStatusChange = vi.fn();

    const handle = await subscribeToConversationRealtime({
      conversationId: CONV_ID.toUpperCase(),
      currentUserId: USER_A,
      client: fake.client,
      onMessage,
      onReadReceipt,
      onTypingChange,
      onPeerPresenceChange,
      onStatusChange,
    });

    // 1. Authenticates Realtime socket BEFORE opening private channel
    expect(fake.mockSetAuth).toHaveBeenCalledTimes(1);
    expect(fake.mockChannelFactory).toHaveBeenCalledWith(
      `conversation:${CONV_ID}`,
      {
        config: {
          private: true,
          broadcast: { self: false },
          presence: { key: USER_A },
        },
      }
    );

    // 2. Transitions to SUBSCRIBED and tracks strictly conversation-scoped presence
    fake.triggerStatus("SUBSCRIBED");
    expect(onStatusChange).toHaveBeenCalledWith("SUBSCRIBED", undefined);
    expect(fake.mockTrack).toHaveBeenCalledWith(
      expect.objectContaining({ userId: USER_A })
    );

    // 3. Message INSERT with attachment triggers requiresAttachmentHydration
    const msgInsertHandler = fake.handlers.find(
      (h) =>
        h.type === "postgres_changes" &&
        h.filter.table === "messages" &&
        h.filter.event === "INSERT"
    );
    expect(msgInsertHandler?.filter.filter).toBe(`conversation_id=eq.${CONV_ID}`);
    msgInsertHandler?.callback({
      new: {
        id: MSG_ID,
        conversation_id: CONV_ID,
        sender_id: USER_B,
        body: "Look at this deck",
        has_attachment: true,
        pitch_id: null,
        edited_at: null,
        deleted_at: null,
        created_at: "2026-12-13T12:00:01Z",
        updated_at: "2026-12-13T12:00:01Z",
      },
    });
    expect(onMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "INSERT",
        requiresAttachmentHydration: true,
        message: expect.objectContaining({
          id: MSG_ID,
          isOwn: false,
          hasAttachment: true,
        }),
      })
    );

    // 4. Message UPDATE soft-delete scrubs body and disables attachment hydration
    const msgUpdateHandler = fake.handlers.find(
      (h) =>
        h.type === "postgres_changes" &&
        h.filter.table === "messages" &&
        h.filter.event === "UPDATE"
    );
    msgUpdateHandler?.callback({
      new: {
        id: MSG_ID,
        conversation_id: CONV_ID,
        sender_id: USER_B,
        body: "Stale body must be cleared",
        has_attachment: true,
        deleted_at: "2026-12-13T12:00:05Z",
        created_at: "2026-12-13T12:00:01Z",
        updated_at: "2026-12-13T12:00:05Z",
      },
    });
    expect(onMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        eventType: "UPDATE",
        requiresAttachmentHydration: false,
        message: expect.objectContaining({
          isDeleted: true,
          body: "",
          hasAttachment: false,
        }),
      })
    );

    // 5. Read receipt sync from conversation_read_receipts
    const receiptHandler = fake.handlers.find(
      (h) =>
        h.type === "postgres_changes" &&
        h.filter.table === "conversation_read_receipts" &&
        h.filter.event === "UPDATE"
    );
    receiptHandler?.callback({
      new: {
        conversation_id: CONV_ID,
        user_id: USER_B,
        last_read_at: "2026-12-13T12:00:10Z",
        last_read_message_id: MSG_ID,
        updated_at: "2026-12-13T12:00:10Z",
      },
    });
    expect(onReadReceipt).toHaveBeenCalledWith({
      conversationId: CONV_ID,
      userId: USER_B,
      lastReadAt: "2026-12-13T12:00:10Z",
      lastReadMessageId: MSG_ID,
      updatedAt: "2026-12-13T12:00:10Z",
    });

    // 6. Private typing broadcast throttling & stop event
    await handle.sendTyping(true);
    await handle.sendTyping(true); // throttled within TYPING_THROTTLE_MS
    expect(fake.mockSend).toHaveBeenCalledTimes(1);
    expect(fake.mockSend).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "broadcast",
        event: TYPING_BROADCAST_EVENT,
        payload: expect.objectContaining({
          conversationId: CONV_ID,
          userId: USER_A,
          isTyping: true,
        }),
      })
    );

    vi.advanceTimersByTime(TYPING_THROTTLE_MS + 10);
    await handle.sendTyping(true);
    expect(fake.mockSend).toHaveBeenCalledTimes(2);

    // Inbound typing validates conversationId & ignores self/malformed events
    const typingHandler = fake.handlers.find(
      (h) => h.type === "broadcast" && h.filter.event === TYPING_BROADCAST_EVENT
    );
    // Ignored: wrong conversation
    typingHandler?.callback({
      payload: {
        conversationId: OTHER_CONV_ID,
        userId: USER_B,
        isTyping: true,
        sentAt: Date.now(),
      },
    });
    // Ignored: self event
    typingHandler?.callback({
      payload: {
        conversationId: CONV_ID,
        userId: USER_A,
        isTyping: true,
        sentAt: Date.now(),
      },
    });
    expect(onTypingChange).not.toHaveBeenCalled();

    // Valid peer typing auto-expires after TYPING_EXPIRE_MS
    typingHandler?.callback({
      payload: {
        conversationId: CONV_ID,
        userId: USER_B,
        isTyping: true,
        sentAt: Date.now(),
      },
    });
    expect(onTypingChange).toHaveBeenCalledWith(
      expect.objectContaining({ userId: USER_B, isTyping: true })
    );

    vi.advanceTimersByTime(TYPING_EXPIRE_MS + 50);
    expect(onTypingChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ userId: USER_B, isTyping: false })
    );

    // 7. Scoped presence reflects ONLY peer inside this conversation
    const presenceSync = fake.handlers.find(
      (h) => h.type === "presence" && h.filter.event === "sync"
    );
    fake.setPresenceState({ [USER_A]: [{}] });
    presenceSync?.callback({});
    expect(onPeerPresenceChange).toHaveBeenLastCalledWith(false);

    fake.setPresenceState({ [USER_A]: [{}], [USER_B]: [{}] });
    presenceSync?.callback({});
    expect(onPeerPresenceChange).toHaveBeenLastCalledWith(true);

    // 8. Clean teardown sends stop-typing, untracks presence, removes channel
    await handle.unsubscribe();
    expect(fake.mockSend).toHaveBeenLastCalledWith(
      expect.objectContaining({
        event: TYPING_BROADCAST_EVENT,
        payload: expect.objectContaining({ isTyping: false }),
      })
    );
    expect(fake.mockUntrack).toHaveBeenCalledTimes(1);
    expect(fake.mockRemoveChannel).toHaveBeenCalledWith(fake.fakeChannel);
  });

  it("rejects non-UUID conversation/user identifiers before opening any channel", async () => {
    const fake = createFakeRealtimeClient();
    await expect(
      subscribeToConversationRealtime({
        conversationId: "presence:founders",
        currentUserId: USER_A,
        client: fake.client,
      })
    ).rejects.toThrow(/Invalid conversation ID/i);
    expect(fake.mockChannelFactory).not.toHaveBeenCalled();
    expect(() => buildUserInboxTopic("global")).toThrow(/Invalid user ID/i);
  });

  it("L-3: resets presence tracking on disconnect and re-tracks conversation presence on reconnect", async () => {
    const fake = createFakeRealtimeClient();
    const onStatusChange = vi.fn();

    const handle = await subscribeToConversationRealtime({
      conversationId: CONV_ID,
      currentUserId: USER_A,
      client: fake.client,
      onStatusChange,
    });

    fake.triggerStatus("SUBSCRIBED");
    expect(fake.mockTrack).toHaveBeenCalledTimes(1);

    // Duplicate SUBSCRIBED without drop should not double-track
    fake.triggerStatus("SUBSCRIBED");
    expect(fake.mockTrack).toHaveBeenCalledTimes(1);

    // Connection drops and later reconnects -> must re-track presence
    fake.triggerStatus("TIMED_OUT");
    fake.triggerStatus("SUBSCRIBED");
    expect(fake.mockTrack).toHaveBeenCalledTimes(2);

    fake.triggerStatus("CLOSED");
    fake.triggerStatus("SUBSCRIBED");
    expect(fake.mockTrack).toHaveBeenCalledTimes(3);

    await handle.unsubscribe();
  });

  it("H-1, M-2R-A & M-2R-B: subscribeToInboxRealtime uses private:true, strictly user-scoped INSERT/UPDATE only, and zero DELETE/Broadcast/Presence listeners", async () => {
    const fake = createFakeRealtimeClient();
    const onInboxChange = vi.fn();

    const handle = await subscribeToInboxRealtime({
      currentUserId: USER_A,
      client: fake.client,
      onInboxChange,
    });

    expect(fake.mockSetAuth).toHaveBeenCalledTimes(1);
    // H-1: Must pass { config: { private: true } } for Supabase private-only mode
    expect(fake.mockChannelFactory).toHaveBeenCalledWith(`inbox:${USER_A}`, {
      config: {
        private: true,
      },
    });

    // Strictly Postgres Changes only — zero broadcast or presence handlers
    expect(fake.handlers.every((h) => h.type === "postgres_changes")).toBe(true);
    expect(fake.handlers).toHaveLength(4);

    // M-2R-A & M-2R-B: Zero DELETE or wildcard (*) subscriptions on any table
    expect(
      fake.handlers.some(
        (h) => h.filter.event === "DELETE" || h.filter.event === "*"
      )
    ).toBe(false);

    // Every listener MUST be explicitly user-scoped (no unfiltered table listeners)
    const participantHandlers = fake.handlers.filter(
      (h) => h.filter.table === "conversation_participants"
    );
    const notifHandlers = fake.handlers.filter(
      (h) => h.filter.table === "notifications"
    );
    expect(participantHandlers.map((h) => h.filter.event).sort()).toEqual([
      "INSERT",
      "UPDATE",
    ]);
    expect(notifHandlers.map((h) => h.filter.event).sort()).toEqual([
      "INSERT",
      "UPDATE",
    ]);
    for (const h of participantHandlers) {
      expect(h.filter.filter).toBe(`user_id=eq.${USER_A}`);
    }
    for (const h of notifHandlers) {
      expect(h.filter.filter).toBe(`recipient_id=eq.${USER_A}`);
    }

    const participantUpdateHandler = participantHandlers.find(
      (h) => h.filter.event === "UPDATE"
    );
    const notifInsertHandler = notifHandlers.find(
      (h) => h.filter.event === "INSERT"
    );

    participantUpdateHandler?.callback({
      eventType: "UPDATE",
      new: { conversation_id: CONV_ID, unread_count: 4 },
    });
    expect(onInboxChange).toHaveBeenCalledWith({
      source: "conversation_participants",
      eventType: "UPDATE",
      conversationId: CONV_ID,
      unreadCount: 4,
    });

    notifInsertHandler?.callback({
      eventType: "INSERT",
      new: { id: MSG_ID, type: "new_message" },
    });
    expect(onInboxChange).toHaveBeenCalledWith({
      source: "notifications",
      eventType: "INSERT",
      notificationId: MSG_ID,
      notificationType: "new_message",
    });

    // Static check: realtime.ts contains zero postgres_changes DELETE listeners
    const realtimeSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/features/messaging/realtime.ts"),
      "utf8"
    );
    expect(realtimeSource).not.toMatch(/event:\s*["']DELETE["']/);

    await handle.unsubscribe();
    expect(fake.mockRemoveChannel).toHaveBeenCalledWith(fake.fakeChannel);
  });
});
