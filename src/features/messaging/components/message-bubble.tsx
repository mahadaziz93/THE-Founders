"use client";

import * as React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Check,
  CheckCheck,
  Loader2,
  Pencil,
  Trash2,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { UserAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { deleteMessageAction, editMessageAction } from "../actions";
import { MAX_MESSAGE_BODY_LENGTH } from "../schemas";
import type { ConversationPartnerSummary, MessageItem } from "../types";
import { formatMessageTimestamp } from "../ui-state";
import { MessageAttachmentGallery } from "./message-attachment-gallery";
import { useIsHydrated } from "./use-is-hydrated";

interface MessageBubbleProps {
  message: MessageItem;
  partner: ConversationPartnerSummary;
  showPartnerHeader: boolean;
  canSend: boolean;
  isReadByPartner: boolean;
  showReadReceipt: boolean;
  onMessageUpdated: (updated: MessageItem) => void;
  onMessageDeleted: (messageId: string, deletedAt: string) => void;
  onRefreshAttachments: (messageId: string) => Promise<void>;
}

export function MessageBubble({
  message,
  partner,
  showPartnerHeader,
  canSend,
  isReadByPartner,
  showReadReceipt,
  onMessageUpdated,
  onMessageDeleted,
  onRefreshAttachments,
}: MessageBubbleProps) {
  const hydrated = useIsHydrated();
  const [editing, setEditing] = React.useState(false);
  const [draftBody, setDraftBody] = React.useState(message.body);
  const [savingEdit, setSavingEdit] = React.useState(false);
  const [editError, setEditError] = React.useState<string | null>(null);

  const [confirmDeleteOpen, setConfirmDeleteOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!editing) {
      setDraftBody(message.body);
    }
  }, [message.body, editing]);

  const canEdit = message.isOwn && !message.isDeleted && canSend;
  const canDelete = message.isOwn && !message.isDeleted;

  async function handleSaveEdit(event: React.FormEvent) {
    event.preventDefault();
    if (savingEdit || !canEdit) return;

    const trimmed = draftBody.trim();
    if (trimmed.length === 0) {
      setEditError("Message cannot be empty.");
      return;
    }
    if (trimmed.length > MAX_MESSAGE_BODY_LENGTH) {
      setEditError(
        `Message must be ${MAX_MESSAGE_BODY_LENGTH.toLocaleString()} characters or fewer.`
      );
      return;
    }
    if (trimmed === message.body) {
      setEditing(false);
      setEditError(null);
      return;
    }

    setSavingEdit(true);
    setEditError(null);
    try {
      const res = await editMessageAction({
        messageId: message.id,
        body: trimmed,
      });
      if (!res.ok) {
        setEditError(res.error);
        return;
      }
      onMessageUpdated(res.data.message);
      setEditing(false);
    } catch {
      setEditError("Could not save changes. Please retry.");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleConfirmDelete() {
    if (deleting || !canDelete) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await deleteMessageAction({ messageId: message.id });
      if (!res.ok) {
        setDeleteError(res.error);
        return;
      }
      setConfirmDeleteOpen(false);
      onMessageDeleted(res.data.messageId, res.data.deletedAt);
    } catch {
      setDeleteError("Could not delete message right now. Please try again.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div
      className={cn(
        "group flex items-end gap-2.5",
        message.isOwn ? "justify-end" : "justify-start"
      )}
    >
      {/* Partner Avatar (grouped) */}
      {!message.isOwn ? (
        <div className="w-8 shrink-0">
          {showPartnerHeader ? (
            <UserAvatar
              src={partner.avatarUrl}
              name={partner.fullName}
              size="sm"
            />
          ) : null}
        </div>
      ) : null}

      <div
        className={cn(
          "flex max-w-[82%] flex-col sm:max-w-[72%]",
          message.isOwn ? "items-end" : "items-start"
        )}
      >
        {!message.isOwn && showPartnerHeader ? (
          <span className="mb-1 px-1 text-[11px] font-medium text-ink-muted">
            {partner.fullName}
          </span>
        ) : null}

        <div className="flex items-center gap-1.5">
          {/* Own message actions (left of bubble) */}
          {message.isOwn && !message.isDeleted && !editing ? (
            <div className="flex items-center gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
              {canEdit ? (
                <button
                  type="button"
                  onClick={() => {
                    setDraftBody(message.body);
                    setEditError(null);
                    setEditing(true);
                  }}
                  aria-label="Edit message"
                  title="Edit message"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-subtle hover:bg-surface-subtle hover:text-ink focus-ring"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              ) : null}
              {canDelete ? (
                <button
                  type="button"
                  onClick={() => {
                    setDeleteError(null);
                    setConfirmDeleteOpen(true);
                  }}
                  aria-label="Delete message"
                  title="Delete message"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-subtle hover:bg-danger/10 hover:text-danger focus-ring"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Message Bubble Content */}
          <div
            className={cn(
              "rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed shadow-xs",
              message.isDeleted
                ? "border border-dashed border-border bg-surface-subtle/70 italic text-ink-subtle"
                : message.isOwn
                  ? "bg-accent text-accent-foreground"
                  : "border border-border bg-surface-elevated text-ink"
            )}
          >
            {message.isDeleted ? (
              <p className="text-xs">This message was deleted</p>
            ) : editing ? (
              <form onSubmit={handleSaveEdit} className="min-w-[220px] space-y-2">
                <textarea
                  value={draftBody}
                  onChange={(e) => {
                    setDraftBody(e.target.value);
                    if (editError) setEditError(null);
                  }}
                  maxLength={MAX_MESSAGE_BODY_LENGTH}
                  rows={2}
                  disabled={savingEdit}
                  aria-label="Edit message text"
                  className="w-full resize-none rounded-xl border border-border-strong bg-surface-elevated px-2.5 py-2 text-xs text-ink focus-ring"
                />
                {editError ? (
                  <p
                    role="alert"
                    className="rounded-lg bg-surface-elevated px-2 py-1 text-[11px] font-medium text-danger"
                  >
                    {editError}
                  </p>
                ) : null}
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    type="button"
                    tone="secondary"
                    size="sm"
                    disabled={savingEdit}
                    onClick={() => {
                      setEditing(false);
                      setEditError(null);
                      setDraftBody(message.body);
                    }}
                    className="h-7 px-2.5 text-[11px]"
                  >
                    <X className="h-3 w-3" />
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    tone="outline"
                    size="sm"
                    disabled={savingEdit || draftBody.trim().length === 0}
                    className="h-7 bg-surface-elevated px-2.5 text-[11px] text-ink"
                  >
                    {savingEdit ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Check className="h-3 w-3" />
                    )}
                    {savingEdit ? "Saving..." : "Save"}
                  </Button>
                </div>
              </form>
            ) : (
              <div className="space-y-2">
                {message.attachments.length > 0 ? (
                  <MessageAttachmentGallery
                    attachments={message.attachments}
                    isOwn={message.isOwn}
                    onRefreshSignedUrls={() => onRefreshAttachments(message.id)}
                  />
                ) : message.hasAttachment ? (
                  <div
                    className={cn(
                      "flex items-center gap-2 rounded-xl px-2.5 py-2 text-xs",
                      message.isOwn
                        ? "bg-accent-foreground/10 text-accent-foreground"
                        : "bg-surface-subtle text-ink-muted"
                    )}
                  >
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Loading private image...</span>
                  </div>
                ) : null}

                {message.body ? (
                  <p className="whitespace-pre-wrap break-words">
                    {message.body}
                  </p>
                ) : null}
              </div>
            )}
          </div>
        </div>

        {/* Timestamp, Edited Marker & Read Receipt */}
        <div
          className={cn(
            "mt-1 flex items-center gap-1.5 px-1 text-[11px] text-ink-subtle",
            message.isOwn ? "justify-end" : "justify-start"
          )}
        >
          <time dateTime={message.createdAt}>
            {formatMessageTimestamp(
              message.createdAt,
              hydrated ? undefined : { timeZone: "UTC" }
            )}
          </time>
          {!message.isDeleted && message.editedAt ? (
            <span>· Edited</span>
          ) : null}
          {message.isOwn && !message.isDeleted && showReadReceipt ? (
            <span
              className={cn(
                "inline-flex items-center gap-0.5",
                isReadByPartner ? "text-accent" : "text-ink-subtle"
              )}
              aria-label={isReadByPartner ? "Seen by recipient" : "Sent"}
            >
              {isReadByPartner ? (
                <>
                  <CheckCheck className="h-3.5 w-3.5" />
                  <span>Seen</span>
                </>
              ) : (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>Sent</span>
                </>
              )}
            </span>
          ) : null}
        </div>
      </div>

      {/* Destructive Delete Confirmation Dialog */}
      <Dialog.Root
        open={confirmDeleteOpen}
        onOpenChange={(open) => {
          if (!deleting) setConfirmDeleteOpen(open);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[min(92vw,420px)] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-surface-elevated p-5 shadow-2xl focus:outline-none">
            <Dialog.Title className="font-display text-base font-semibold text-ink">
              Delete this message?
            </Dialog.Title>
            <Dialog.Description className="mt-1.5 text-xs leading-relaxed text-ink-muted">
              This will permanently remove the message content and any attached
              images for both participants. This action cannot be undone.
            </Dialog.Description>

            {deleteError ? (
              <p
                role="alert"
                className="mt-3 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger"
              >
                {deleteError}
              </p>
            ) : null}

            <div className="mt-5 flex items-center justify-end gap-2">
              <Button
                type="button"
                tone="outline"
                size="sm"
                disabled={deleting}
                onClick={() => setConfirmDeleteOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                tone="danger"
                size="sm"
                disabled={deleting}
                onClick={handleConfirmDelete}
              >
                {deleting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                {deleting ? "Deleting..." : "Delete message"}
              </Button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
