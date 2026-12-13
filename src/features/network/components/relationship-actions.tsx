"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  Clock,
  Loader2,
  UserCheck,
  UserMinus,
  UserPlus,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/fields";
import type { RelationshipState } from "../types";
import {
  acceptConnectionRequestAction,
  cancelConnectionRequestAction,
  followUserAction,
  rejectConnectionRequestAction,
  removeConnectionAction,
  sendConnectionRequestAction,
  unfollowUserAction,
} from "../actions";

interface RelationshipActionsProps {
  targetUserId: string;
  targetName: string;
  initialState: RelationshipState;
  compact?: boolean;
  allowIntroNote?: boolean;
  disabled?: boolean;
}

export function RelationshipActions({
  targetUserId,
  targetName,
  initialState,
  compact = false,
  allowIntroNote = false,
  disabled = false,
}: RelationshipActionsProps) {
  const router = useRouter();
  const [state, setState] = React.useState<RelationshipState>(initialState);
  const [busyAction, setBusyAction] = React.useState<string | null>(null);
  const [showNote, setShowNote] = React.useState(false);
  const [introNote, setIntroNote] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setState(initialState);
  }, [initialState]);

  async function handleFollowToggle() {
    setBusyAction("follow");
    setError(null);
    const res = state.isFollowing
      ? await unfollowUserAction(targetUserId)
      : await followUserAction(targetUserId);
    setBusyAction(null);

    if (!res.ok) {
      setError(res.error);
      return;
    }
    setState((prev) => ({ ...prev, isFollowing: res.data.following }));
    router.refresh();
  }

  async function handleSendConnection() {
    setBusyAction("connect");
    setError(null);
    const res = await sendConnectionRequestAction({
      addresseeId: targetUserId,
      introNote: introNote.trim(),
    });
    setBusyAction(null);

    if (!res.ok) {
      setError(res.error);
      return;
    }

    setShowNote(false);
    setIntroNote("");
    setState((prev) => ({
      ...prev,
      connection: {
        id: res.data.connectionId,
        status: "pending",
        direction: "outgoing",
      },
    }));
    router.refresh();
  }

  async function handleAccept() {
    if (!state.connection) return;
    setBusyAction("accept");
    setError(null);
    const res = await acceptConnectionRequestAction(state.connection.id);
    setBusyAction(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setState((prev) =>
      prev.connection
        ? {
            ...prev,
            connection: { ...prev.connection, status: "accepted" },
          }
        : prev
    );
    router.refresh();
  }

  async function handleReject() {
    if (!state.connection) return;
    setBusyAction("reject");
    setError(null);
    const res = await rejectConnectionRequestAction(state.connection.id);
    setBusyAction(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setState((prev) => ({ ...prev, connection: null }));
    router.refresh();
  }

  async function handleCancel() {
    if (!state.connection) return;
    setBusyAction("cancel");
    setError(null);
    const res = await cancelConnectionRequestAction(state.connection.id);
    setBusyAction(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setState((prev) => ({ ...prev, connection: null }));
    router.refresh();
  }

  async function handleRemoveConnection() {
    if (!state.connection) return;
    if (!window.confirm(`Remove ${targetName} from your connections?`)) {
      return;
    }
    setBusyAction("remove");
    setError(null);
    const res = await removeConnectionAction(state.connection.id);
    setBusyAction(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setState((prev) => ({ ...prev, connection: null }));
    router.refresh();
  }

  const conn = state.connection;
  const isBusy = busyAction !== null;

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {/* Connection Controls */}
        {!conn ? (
          <Button
            type="button"
            size="sm"
            disabled={disabled || isBusy}
            onClick={() => {
              if (allowIntroNote && !showNote) {
                setShowNote(true);
              } else {
                void handleSendConnection();
              }
            }}
          >
            {busyAction === "connect" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <UserPlus className="h-3.5 w-3.5" />
            )}
            <span>Connect</span>
          </Button>
        ) : conn.status === "pending" && conn.direction === "outgoing" ? (
          <Button
            type="button"
            tone="secondary"
            size="sm"
            disabled={disabled || isBusy}
            onClick={handleCancel}
            title="Cancel pending connection request"
          >
            {busyAction === "cancel" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Clock className="h-3.5 w-3.5" />
            )}
            <span>{compact ? "Pending" : "Cancel request"}</span>
          </Button>
        ) : conn.status === "pending" && conn.direction === "incoming" ? (
          <>
            <Button
              type="button"
              size="sm"
              disabled={disabled || isBusy}
              onClick={handleAccept}
            >
              {busyAction === "accept" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              <span>Accept</span>
            </Button>
            <Button
              type="button"
              tone="outline"
              size="sm"
              disabled={disabled || isBusy}
              onClick={handleReject}
            >
              {busyAction === "reject" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <X className="h-3.5 w-3.5" />
              )}
              <span>Decline</span>
            </Button>
          </>
        ) : conn.status === "accepted" ? (
          <Button
            type="button"
            tone="secondary"
            size="sm"
            disabled={disabled || isBusy}
            onClick={handleRemoveConnection}
            title="Click to remove connection"
          >
            {busyAction === "remove" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <UserCheck className="h-3.5 w-3.5 text-success" />
            )}
            <span>{compact ? "Connected" : "Connected · Remove"}</span>
          </Button>
        ) : null}

        {/* Asymmetric Follow Toggle */}
        <Button
          type="button"
          tone={state.isFollowing ? "outline" : "ghost"}
          size="sm"
          disabled={disabled || isBusy}
          onClick={handleFollowToggle}
          className={
            state.isFollowing ? "" : "border border-border text-ink hover:bg-surface-subtle"
          }
        >
          {busyAction === "follow" ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : state.isFollowing ? (
            <UserMinus className="h-3.5 w-3.5" />
          ) : null}
          <span>{state.isFollowing ? "Following" : "Follow"}</span>
        </Button>
      </div>

      {/* Optional Intro Note Bar (Profile Header) */}
      {showNote ? (
        <div className="flex w-full max-w-sm flex-col gap-2 rounded-xl border border-border bg-surface p-3 shadow-sm">
          <TextField
            value={introNote}
            maxLength={300}
            onChange={(e) => setIntroNote(e.target.value)}
            placeholder={`Add an optional note for ${targetName}...`}
            className="h-9 text-xs"
          />
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              tone="ghost"
              size="sm"
              onClick={() => setShowNote(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={isBusy}
              onClick={handleSendConnection}
            >
              {busyAction === "connect" ? "Sending..." : "Send request"}
            </Button>
          </div>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
