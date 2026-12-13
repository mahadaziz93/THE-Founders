"use client";

import * as React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  ChevronLeft,
  ChevronRight,
  ImageOff,
  Maximize2,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { PostMediaItem } from "../types";

interface PostMediaCarouselProps {
  media: PostMediaItem[];
  authorName: string;
}

export function PostMediaCarousel({
  media,
  authorName,
}: PostMediaCarouselProps) {
  const [index, setIndex] = React.useState(0);
  const [lightboxOpen, setLightboxOpen] = React.useState(false);
  const [failedIds, setFailedIds] = React.useState<Set<string>>(new Set());

  const safeIndex = Math.min(index, Math.max(0, media.length - 1));
  const current = media[safeIndex];
  const hasMultiple = media.length > 1;

  if (media.length === 0 || !current) return null;

  function goPrev() {
    setIndex((prev) => (prev > 0 ? prev - 1 : media.length - 1));
  }

  function goNext() {
    setIndex((prev) => (prev < media.length - 1 ? prev + 1 : 0));
  }

  function markFailed(id: string) {
    setFailedIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }

  const isMissing = !current.signedUrl || failedIds.has(current.id);
  const altText =
    current.altText?.trim() ||
    `Photo ${safeIndex + 1} of ${media.length} shared by ${authorName}`;

  return (
    <div className="space-y-2">
      <div
        className="group relative overflow-hidden rounded-xl border border-border bg-surface-subtle"
        onKeyDown={(e) => {
          if (!hasMultiple) return;
          if (e.key === "ArrowLeft") goPrev();
          if (e.key === "ArrowRight") goNext();
        }}
        tabIndex={hasMultiple ? 0 : -1}
        aria-roledescription={hasMultiple ? "carousel" : undefined}
        aria-label={hasMultiple ? `Post image carousel (${media.length} photos)` : undefined}
      >
        <div className="relative flex aspect-[4/3] max-h-[520px] w-full items-center justify-center bg-surface-subtle">
          {isMissing ? (
            <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center text-ink-subtle">
              <ImageOff className="h-7 w-7" />
              <p className="text-xs font-medium">Image unavailable</p>
            </div>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={current.signedUrl ?? ""}
              alt={altText}
              loading="lazy"
              onError={() => markFailed(current.id)}
              onClick={() => setLightboxOpen(true)}
              className="h-full w-full cursor-zoom-in object-cover transition-transform duration-300"
            />
          )}
        </div>

        {/* Counter badge for multi-image carousels */}
        {hasMultiple ? (
          <span className="pointer-events-none absolute right-3 top-3 rounded-full bg-black/65 px-2.5 py-0.5 font-mono text-[11px] font-medium text-white backdrop-blur-sm">
            {safeIndex + 1} / {media.length}
          </span>
        ) : null}

        {/* Expand preview button */}
        {!isMissing ? (
          <button
            type="button"
            onClick={() => setLightboxOpen(true)}
            aria-label="Preview full image"
            className="absolute bottom-3 right-3 inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white opacity-0 transition-opacity hover:bg-black/80 focus:opacity-100 group-hover:opacity-100"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        ) : null}

        {/* Previous / Next Controls */}
        {hasMultiple ? (
          <>
            <button
              type="button"
              onClick={goPrev}
              aria-label="Previous image"
              className="absolute left-2.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white shadow-sm backdrop-blur-sm transition-colors hover:bg-black/80 focus-ring"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={goNext}
              aria-label="Next image"
              className="absolute right-2.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white shadow-sm backdrop-blur-sm transition-colors hover:bg-black/80 focus-ring"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </>
        ) : null}
      </div>

      {/* Carousel indicator dots */}
      {hasMultiple ? (
        <div
          className="flex items-center justify-center gap-1.5"
          role="tablist"
          aria-label="Select post image"
        >
          {media.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={idx === safeIndex}
              aria-label={`View image ${idx + 1} of ${media.length}`}
              onClick={() => setIndex(idx)}
              className={cn(
                "h-1.5 rounded-full transition-all focus-ring",
                idx === safeIndex
                  ? "w-5 bg-accent"
                  : "w-1.5 bg-border-strong hover:bg-ink-subtle"
              )}
            />
          ))}
        </div>
      ) : null}

      {/* Fullscreen Image Preview Lightbox */}
      <Dialog.Root open={lightboxOpen} onOpenChange={setLightboxOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm" />
          <Dialog.Content
            className="fixed inset-4 z-50 flex flex-col items-center justify-center outline-none sm:inset-8"
            aria-label="Image preview"
          >
            <Dialog.Title className="sr-only">{altText}</Dialog.Title>
            <Dialog.Description className="sr-only">
              Full-size image preview with navigation controls
            </Dialog.Description>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close image preview"
                className="absolute right-2 top-2 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black/90 focus-ring"
              >
                <X className="h-5 w-5" />
              </button>
            </Dialog.Close>

            <div className="relative flex max-h-[85vh] max-w-[92vw] items-center justify-center">
              {!isMissing ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={current.signedUrl ?? ""}
                  alt={altText}
                  className="max-h-[85vh] max-w-full rounded-xl object-contain shadow-soft"
                />
              ) : null}

              {hasMultiple ? (
                <>
                  <button
                    type="button"
                    onClick={goPrev}
                    aria-label="Previous image"
                    className="absolute left-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black/90 focus-ring"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={goNext}
                    aria-label="Next image"
                    className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black/90 focus-ring"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </>
              ) : null}
            </div>

            {current.altText ? (
              <p className="mt-3 max-w-xl text-center text-xs text-white/80">
                {current.altText}
              </p>
            ) : null}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
