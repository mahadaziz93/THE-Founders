"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2, Lock, MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getOrCreateDirectConversationAction } from "../actions";
import type { DirectMessageEligibility } from "../ui-state";

interface DirectMessageButtonProps {
  targetUserId: string;
  targetName: string;
  eligibility: DirectMessageEligibility;
  disabled?: boolean;
}

export function DirectMessageButton({
  targetUserId,
  targetName,
  eligibility,
  disabled = false,
}: DirectMessageButtonProps) {
  const router = useRouter();
  const [opening, setOpening] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const lockRef = React.useRef(false);

  if (
    eligibility === "hidden" ||
    eligibility === "unavailable" ||
    eligibility === "disabled"
  ) {
    return null;
  }

  if (eligibility === "connections_only") {
    return (
      <Button
        type="button"
        tone="outline"
        size="sm"
        disabled
        title={`Connect with ${targetName} to send a direct message`}
        aria-label={`Connect with ${targetName} to send a direct message`}
      >
        <Lock className="h-3.5 w-3.5" />
        Connect to message
      </Button>
    );
  }

  async function handleStartConversation() {
    if (lockRef.current || opening || disabled) return;
    lockRef.current = true;
    setOpening(true);
    setError(null);

    try {
      const res = await getOrCreateDirectConversationAction({ targetUserId });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.push(`/messages/${res.data.conversationId}`);
    } catch {
      setError("Could not open conversation right now. Please try again.");
    } finally {
      setOpening(false);
      lockRef.current = false;
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        type="button"
        tone={eligibility === "open" ? "secondary" : "outline"}
        size="sm"
        disabled={opening || disabled}
        onClick={handleStartConversation}
        aria-label={`Message ${targetName}`}
      >
        {opening ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <MessageSquare className="h-3.5 w-3.5" />
        )}
        {opening ? "Opening..." : "Message"}
      </Button>
      {error ? (
        <p role="alert" className="text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
