"use client";

import * as React from "react";
import {
  AlertCircle,
  CheckCircle2,
  ImagePlus,
  Loader2,
  Lock,
  RefreshCw,
  Send,
  X,
} from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_MESSAGE_ATTACHMENTS,
  MAX_MESSAGE_IMAGE_BYTES,
  MESSAGE_ATTACHMENTS_BUCKET,
  validateUploadedImage,
} from "@/lib/supabase/storage";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  cleanupOrphanMessageAttachmentsAction,
  createMessageAttachmentUploadAction,
  sendMessageAction,
  verifyUploadedMessageAttachmentAction,
} from "../actions";
import {
  createDraftAttachmentController,
  type DraftAttachment,
  type DraftAttachmentController,
} from "../composer-attachments";
import { MAX_MESSAGE_BODY_LENGTH } from "../schemas";
import type { MessageItem } from "../types";

interface MessageComposerProps {
  conversationId: string;
  partnerName: string;
  canSend: boolean;
  onMessageSent: (message: MessageItem) => void;
  onTypingChange?: (isTyping: boolean) => void;
}

function readImageDimensions(
  objectUrl: string
): Promise<{ width: number | null; height: number | null }> {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || typeof Image === "undefined") {
      resolve({ width: null, height: null });
      return;
    }
    const img = new Image();
    img.onload = () => {
      const width =
        Number.isFinite(img.naturalWidth) && img.naturalWidth > 0
          ? Math.min(img.naturalWidth, 12_000)
          : null;
      const height =
        Number.isFinite(img.naturalHeight) && img.naturalHeight > 0
          ? Math.min(img.naturalHeight, 12_000)
          : null;
      resolve({ width, height });
    };
    img.onerror = () => resolve({ width: null, height: null });
    img.src = objectUrl;
  });
}

export function MessageComposer({
  conversationId,
  partnerName,
  canSend,
  onMessageSent,
  onTypingChange,
}: MessageComposerProps) {
  const [body, setBody] = React.useState("");
  const [attachments, setAttachments] = React.useState<DraftAttachment[]>([]);
  const [sending, setSending] = React.useState(false);
  const [sendError, setSendError] = React.useState<string | null>(null);
  const [sendRetryable, setSendRetryable] = React.useState(false);

  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const submitLockRef = React.useRef(false);
  const attachmentsRef = React.useRef<DraftAttachment[]>([]);
  const controllerRef = React.useRef<DraftAttachmentController | null>(null);

  React.useEffect(() => {
    attachmentsRef.current = attachments;
  }, [attachments]);

  // M-3: Single lifecycle controller per conversation handles removed-draft
  // tracking, in-flight upload/verification cancellation cleanup, and unmount
  // orphan cleanup OUTSIDE React state updaters (StrictMode-safe).
  React.useEffect(() => {
    const controller = createDraftAttachmentController({
      conversationId,
      createUpload: (input) => createMessageAttachmentUploadAction(input),
      uploadToSignedUrl: async (storagePath, token, file, mimeType) => {
        const supabase = createSupabaseBrowserClient();
        return supabase.storage
          .from(MESSAGE_ATTACHMENTS_BUCKET)
          .uploadToSignedUrl(storagePath, token, file, {
            contentType: mimeType,
            upsert: false,
          });
      },
      verifyUpload: (input) => verifyUploadedMessageAttachmentAction(input),
      cleanupOrphans: (input) => cleanupOrphanMessageAttachmentsAction(input),
      revokePreviewUrl: (url) => URL.revokeObjectURL(url),
      onPatchDraft: (id, patch) => {
        setAttachments((prev) =>
          prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
        );
      },
    });
    controllerRef.current = controller;

    return () => {
      controller.dispose();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, [conversationId]);

  async function handleSelectImages(
    event: React.ChangeEvent<HTMLInputElement>
  ) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    const controller = controllerRef.current;
    if (files.length === 0 || !canSend || !controller || controller.isDisposed()) {
      return;
    }

    setSendError(null);
    setSendRetryable(false);

    const remainingSlots =
      MAX_MESSAGE_ATTACHMENTS - attachmentsRef.current.length;
    if (remainingSlots <= 0) {
      setSendError(
        `You can attach up to ${MAX_MESSAGE_ATTACHMENTS} images per message.`
      );
      return;
    }

    const rejectedErrors: string[] = [];
    const acceptedDrafts: DraftAttachment[] = [];

    for (const file of files.slice(0, remainingSlots)) {
      const checked = await validateUploadedImage(file, "message");
      if (controller.isDisposed()) return;
      if (!checked.ok) {
        rejectedErrors.push(`"${file.name}": ${checked.error}`);
        continue;
      }

      const previewUrl = URL.createObjectURL(file);
      controller.trackPreviewUrl(previewUrl);
      const dims = await readImageDimensions(previewUrl);
      if (controller.isDisposed()) return;

      acceptedDrafts.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        previewUrl,
        mimeType: checked.value.mime,
        byteSize: checked.value.size,
        width: dims.width,
        height: dims.height,
        storagePath: null,
        uploadedToStorage: false,
        status: "uploading",
        error: null,
        retryable: false,
      });
    }

    if (files.length > remainingSlots) {
      rejectedErrors.push(
        `Only ${remainingSlots} more image(s) can be added (max ${MAX_MESSAGE_ATTACHMENTS}).`
      );
    }

    if (acceptedDrafts.length > 0) {
      setAttachments((prev) => [...prev, ...acceptedDrafts]);
      for (const draft of acceptedDrafts) {
        void controller.runPipeline(draft);
      }
    }

    if (rejectedErrors.length > 0) {
      setSendError(rejectedErrors[0] ?? null);
    }
  }

  // M-3: Keep React state updater strictly pure — run URL revocation, removed
  // draft tracking, and orphan cleanup OUTSIDE `setAttachments`.
  function handleRemoveAttachment(id: string) {
    const target = attachmentsRef.current.find((item) => item.id === id);
    setAttachments((prev) => prev.filter((item) => item.id !== id));
    controllerRef.current?.markDraftRemoved(target, id);
  }

  function handleRetryAttachment(draft: DraftAttachment) {
    const controller = controllerRef.current;
    if (
      !canSend ||
      !controller ||
      controller.isDisposed() ||
      draft.status === "uploading" ||
      draft.status === "verifying"
    ) {
      return;
    }
    void controller.runPipeline(draft);
  }

  const hasUploadingAttachments = attachments.some(
    (a) => a.status === "uploading" || a.status === "verifying"
  );
  const hasFailedAttachments = attachments.some((a) => a.status === "error");
  const readyAttachments = attachments.filter(
    (a): a is DraftAttachment & { storagePath: string } =>
      a.status === "ready" && typeof a.storagePath === "string"
  );

  const trimmedBody = body.trim();
  const isOverLimit = body.length > MAX_MESSAGE_BODY_LENGTH;
  const canSubmit =
    canSend &&
    !sending &&
    !hasUploadingAttachments &&
    !hasFailedAttachments &&
    !isOverLimit &&
    (trimmedBody.length > 0 || readyAttachments.length > 0);

  async function submitMessage() {
    if (submitLockRef.current || !canSubmit) return;

    submitLockRef.current = true;
    setSending(true);
    setSendError(null);
    setSendRetryable(false);
    onTypingChange?.(false);

    const submittedDrafts = [...attachments];

    try {
      const res = await sendMessageAction({
        conversationId,
        body: trimmedBody,
        attachments: readyAttachments.map((att) => ({
          storagePath: att.storagePath,
          width: att.width,
          height: att.height,
        })),
      });

      if (!res.ok) {
        setSendError(res.error);
        setSendRetryable(true);
        return;
      }

      // Attachments are persisted in DB — release preview URLs and untrack orphans
      controllerRef.current?.markSentAndReleasePreviews(submittedDrafts);

      setBody("");
      setAttachments([]);
      setSendError(null);
      setSendRetryable(false);
      onMessageSent(res.data.message);
      textareaRef.current?.focus();
    } catch {
      setSendError("Network error while sending your message. Please retry.");
      setSendRetryable(true);
    } finally {
      setSending(false);
      submitLockRef.current = false;
    }
  }

  function handleFormSubmit(event: React.FormEvent) {
    event.preventDefault();
    void submitMessage();
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (canSubmit) {
        void submitMessage();
      }
    }
  }

  if (!canSend) {
    return (
      <div
        role="status"
        className="flex items-center gap-2.5 border-t border-border bg-surface-subtle/60 px-4 py-3.5 text-xs text-ink-muted"
      >
        <Lock className="h-4 w-4 shrink-0 text-ink-subtle" />
        <span>
          You can no longer send messages in this conversation. Past messages
          remain visible where permitted.
        </span>
      </div>
    );
  }

  const remainingChars = MAX_MESSAGE_BODY_LENGTH - body.length;

  return (
    <form
      onSubmit={handleFormSubmit}
      className="border-t border-border bg-surface-elevated px-3 py-3 sm:px-4"
    >
      {/* Attachment Preview Strip */}
      {attachments.length > 0 ? (
        <div
          aria-label="Pending image attachments"
          className="mb-3 flex flex-wrap gap-2.5"
        >
          {attachments.map((att) => (
            <div
              key={att.id}
              className="relative flex w-36 flex-col overflow-hidden rounded-xl border border-border bg-surface-subtle"
            >
              <div className="relative h-24 w-full bg-black/5">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={att.previewUrl}
                  alt={att.file.name}
                  className={cn(
                    "h-full w-full object-cover transition-opacity",
                    att.status !== "ready" ? "opacity-60" : "opacity-100"
                  )}
                />
                <button
                  type="button"
                  onClick={() => handleRemoveAttachment(att.id)}
                  aria-label={`Remove ${att.file.name}`}
                  className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black focus-ring"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex items-center justify-between gap-1 px-2 py-1.5 text-[11px]">
                {att.status === "uploading" ? (
                  <span className="inline-flex items-center gap-1 text-ink-muted">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Uploading...
                  </span>
                ) : att.status === "verifying" ? (
                  <span className="inline-flex items-center gap-1 text-accent">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Verifying...
                  </span>
                ) : att.status === "ready" ? (
                  <span className="inline-flex items-center gap-1 font-medium text-success">
                    <CheckCircle2 className="h-3 w-3" />
                    Ready
                  </span>
                ) : (
                  <div className="flex w-full items-center justify-between gap-1">
                    <span
                      title={att.error ?? "Upload failed"}
                      className="inline-flex min-w-0 items-center gap-1 truncate text-danger"
                    >
                      <AlertCircle className="h-3 w-3 shrink-0" />
                      <span className="truncate">Failed</span>
                    </span>
                    {att.retryable ? (
                      <button
                        type="button"
                        onClick={() => handleRetryAttachment(att)}
                        className="inline-flex shrink-0 items-center gap-0.5 font-semibold text-accent hover:underline focus-ring"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Retry
                      </button>
                    ) : null}
                  </div>
                )}
              </div>
              {att.status === "error" && att.error ? (
                <p
                  role="alert"
                  className="border-t border-danger/20 bg-danger/5 px-2 py-1 text-[10px] leading-snug text-danger"
                >
                  {att.error}
                </p>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {/* Error & Retry Banner */}
      {sendError ? (
        <div
          role="alert"
          className="mb-2.5 flex items-center justify-between gap-2 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger"
        >
          <span className="flex items-center gap-1.5">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            {sendError}
          </span>
          {sendRetryable && canSubmit ? (
            <button
              type="button"
              onClick={() => void submitMessage()}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-danger/15 px-2 py-1 font-semibold hover:bg-danger/25 focus-ring"
            >
              <RefreshCw className="h-3 w-3" />
              Retry
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="flex items-end gap-2">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ALLOWED_IMAGE_MIME_TYPES.join(",")}
          className="hidden"
          onChange={handleSelectImages}
        />

        <Button
          type="button"
          tone="ghost"
          size="icon"
          disabled={sending || attachments.length >= MAX_MESSAGE_ATTACHMENTS}
          onClick={() => fileInputRef.current?.click()}
          aria-label={`Attach images (max ${MAX_MESSAGE_ATTACHMENTS}, up to ${Math.round(MAX_MESSAGE_IMAGE_BYTES / (1024 * 1024))} MB each)`}
          title={`Attach images (${attachments.length}/${MAX_MESSAGE_ATTACHMENTS})`}
          className="shrink-0"
        >
          <ImagePlus className="h-5 w-5" />
        </Button>

        <div className="relative min-w-0 flex-1">
          <textarea
            ref={textareaRef}
            rows={1}
            value={body}
            disabled={sending}
            maxLength={MAX_MESSAGE_BODY_LENGTH}
            aria-label={`Message ${partnerName}`}
            placeholder={`Write a message to ${partnerName}...`}
            onChange={(e) => {
              const nextValue = e.target.value;
              setBody(nextValue);
              if (sendError) setSendError(null);
              onTypingChange?.(nextValue.trim().length > 0);
            }}
            onBlur={() => {
              onTypingChange?.(false);
            }}
            onKeyDown={handleKeyDown}
            className="max-h-36 min-h-[42px] w-full resize-none rounded-xl border border-border-strong bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-subtle transition-colors focus-ring disabled:cursor-not-allowed disabled:opacity-50"
          />
        </div>

        <Button
          type="submit"
          size="md"
          disabled={!canSubmit}
          aria-label={sending ? "Sending message" : "Send message"}
          className="h-[42px] shrink-0 px-4"
        >
          {sending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Send className="h-4 w-4" />
          )}
          <span className="hidden sm:inline">
            {sending ? "Sending..." : "Send"}
          </span>
        </Button>
      </div>

      <div className="mt-1.5 flex items-center justify-between px-1 text-[11px] text-ink-subtle">
        <span>
          Press <kbd className="font-mono">Enter</kbd> to send ·{" "}
          <kbd className="font-mono">Shift+Enter</kbd> for a new line · JPEG,
          PNG, WebP up to 8 MB
        </span>
        {body.length >= MAX_MESSAGE_BODY_LENGTH - 400 ? (
          <span
            className={cn(
              "font-mono",
              remainingChars < 100 ? "font-semibold text-danger" : ""
            )}
          >
            {body.length}/{MAX_MESSAGE_BODY_LENGTH}
          </span>
        ) : null}
      </div>
    </form>
  );
}
