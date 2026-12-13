"use client";

import * as React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ImageOff, Loader2, RefreshCw, X, ZoomIn } from "lucide-react";
import { cn } from "@/lib/utils";
import type { MessageAttachmentItem } from "../types";

interface MessageAttachmentGalleryProps {
  attachments: MessageAttachmentItem[];
  isOwn: boolean;
  onRefreshSignedUrls?: () => Promise<void>;
}

export function MessageAttachmentGallery({
  attachments,
  isOwn,
  onRefreshSignedUrls,
}: MessageAttachmentGalleryProps) {
  const [failedIds, setFailedIds] = React.useState<Set<string>>(
    () => new Set()
  );
  const [refreshing, setRefreshing] = React.useState(false);
  const [lightboxItem, setLightboxItem] =
    React.useState<MessageAttachmentItem | null>(null);

  // Reset failure markers when fresh signed URLs arrive
  React.useEffect(() => {
    setFailedIds(new Set());
  }, [attachments]);

  if (attachments.length === 0) return null;

  async function handleReload() {
    if (!onRefreshSignedUrls || refreshing) return;
    setRefreshing(true);
    try {
      await onRefreshSignedUrls();
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <>
      <div
        className={cn(
          "grid gap-1.5",
          attachments.length === 1 ? "grid-cols-1" : "grid-cols-2"
        )}
      >
        {attachments.map((att, index) => {
          const isBroken = !att.signedUrl || failedIds.has(att.id);

          if (isBroken) {
            return (
              <div
                key={att.id}
                className={cn(
                  "flex min-h-[120px] flex-col items-center justify-center gap-2 rounded-xl border p-3 text-center text-xs",
                  isOwn
                    ? "border-accent-foreground/20 bg-accent-foreground/10 text-accent-foreground"
                    : "border-border bg-surface-subtle text-ink-muted"
                )}
              >
                <ImageOff className="h-5 w-5 opacity-75" />
                <span>Image preview unavailable</span>
                {onRefreshSignedUrls ? (
                  <button
                    type="button"
                    disabled={refreshing}
                    onClick={handleReload}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors focus-ring",
                      isOwn
                        ? "bg-accent-foreground/15 text-accent-foreground hover:bg-accent-foreground/25"
                        : "bg-surface-elevated text-ink border border-border hover:bg-surface"
                    )}
                  >
                    {refreshing ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3 w-3" />
                    )}
                    {refreshing ? "Refreshing..." : "Reload image"}
                  </button>
                ) : null}
              </div>
            );
          }

          return (
            <button
              key={att.id}
              type="button"
              onClick={() => setLightboxItem(att)}
              aria-label={`View image attachment ${index + 1}`}
              className="group relative overflow-hidden rounded-xl border border-black/10 bg-black/5 text-left focus-ring"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={att.signedUrl ?? ""}
                alt={`Message attachment ${index + 1}`}
                loading="lazy"
                onError={() => {
                  setFailedIds((prev) => {
                    const next = new Set(prev);
                    next.add(att.id);
                    return next;
                  });
                }}
                className={cn(
                  "w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]",
                  attachments.length === 1
                    ? "max-h-[300px] min-h-[140px]"
                    : "h-36"
                )}
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </span>
            </button>
          );
        })}
      </div>

      <Dialog.Root
        open={lightboxItem !== null}
        onOpenChange={(open) => {
          if (!open) setLightboxItem(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm" />
          <Dialog.Content
            aria-describedby={undefined}
            className="fixed left-1/2 top-1/2 z-50 flex max-h-[90vh] w-[min(92vw,860px)] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-2xl border border-border bg-surface-elevated p-3 shadow-2xl focus:outline-none"
          >
            <div className="mb-2 flex w-full items-center justify-between px-1">
              <Dialog.Title className="text-xs font-medium text-ink-muted">
                Private image attachment
              </Dialog.Title>
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label="Close image preview"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-subtle hover:text-ink focus-ring"
                >
                  <X className="h-4 w-4" />
                </button>
              </Dialog.Close>
            </div>
            {lightboxItem?.signedUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={lightboxItem.signedUrl}
                alt="Expanded message attachment"
                className="max-h-[78vh] w-auto max-w-full rounded-xl object-contain"
              />
            ) : null}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
