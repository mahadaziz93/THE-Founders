import type { ActionResult } from "@/types/api";
import type { AllowedImageMime } from "@/lib/supabase/storage";
import type {
  PreparedAttachmentUpload,
  VerifiedAttachmentPreview,
} from "./types";
import { isRetryableAttachmentError } from "./ui-state";

export type DraftAttachmentStatus = "uploading" | "verifying" | "ready" | "error";

export interface DraftAttachment {
  id: string;
  file: File;
  previewUrl: string;
  mimeType: AllowedImageMime;
  byteSize: number;
  width: number | null;
  height: number | null;
  storagePath: string | null;
  uploadedToStorage: boolean;
  status: DraftAttachmentStatus;
  error: string | null;
  retryable: boolean;
}

export interface DraftAttachmentLifecycleDeps {
  conversationId: string;
  createUpload: (input: {
    conversationId: string;
    mimeType: AllowedImageMime;
    byteSize: number;
  }) => Promise<ActionResult<PreparedAttachmentUpload>>;
  uploadToSignedUrl: (
    storagePath: string,
    token: string,
    file: File,
    mimeType: AllowedImageMime
  ) => Promise<{ error: { message: string } | null }>;
  verifyUpload: (input: {
    conversationId: string;
    storagePath: string;
  }) => Promise<ActionResult<VerifiedAttachmentPreview>>;
  cleanupOrphans: (input: {
    conversationId: string;
    storagePaths: string[];
  }) => Promise<ActionResult<null>>;
  revokePreviewUrl: (url: string) => void;
  onPatchDraft: (id: string, patch: Partial<DraftAttachment>) => void;
}

export interface DraftAttachmentController {
  trackPreviewUrl: (url: string) => void;
  runPipeline: (draft: DraftAttachment) => Promise<void>;
  markDraftRemoved: (draft: DraftAttachment | undefined, id: string) => void;
  markSentAndReleasePreviews: (sentDrafts: DraftAttachment[]) => void;
  dispose: () => void;
  isDisposed: () => boolean;
  getTrackedOrphanPaths: () => string[];
}

/**
 * Manages the async upload, server verification, removal, and unmount cleanup
 * lifecycle for private message draft attachments.
 *
 * Security & React 19 StrictMode invariants (M-3):
 * - All ref/Set mutations, `URL.revokeObjectURL`, and orphan cleanup Server
 *   Action calls execute OUTSIDE React functional state updaters.
 * - Tracks `removedDraftIds` and `disposed` state so uploads completing after
 *   draft removal or component unmount are immediately deleted from Storage and
 *   NEVER proceed to verification or message submission.
 * - Deduplicates cleanup per `storagePath` (`cleanedPaths`) so each abandoned
 *   object triggers at most one cleanup call.
 */
export function createDraftAttachmentController(
  deps: DraftAttachmentLifecycleDeps
): DraftAttachmentController {
  let disposed = false;
  const previewUrls = new Set<string>();
  const uploadedPaths = new Set<string>();
  const cleanedPaths = new Set<string>();
  const removedDraftIds = new Set<string>();

  const cleanupSinglePathOnce = (storagePath: string) => {
    if (cleanedPaths.has(storagePath)) return;
    cleanedPaths.add(storagePath);
    uploadedPaths.delete(storagePath);
    void deps
      .cleanupOrphans({
        conversationId: deps.conversationId,
        storagePaths: [storagePath],
      })
      .catch(() => undefined);
  };

  const isStale = (draftId: string) => disposed || removedDraftIds.has(draftId);

  return {
    trackPreviewUrl(url: string) {
      previewUrls.add(url);
    },

    async runPipeline(draft: DraftAttachment): Promise<void> {
      if (isStale(draft.id)) return;

      let storagePath = draft.storagePath;
      let uploadedToStorage = draft.uploadedToStorage;

      try {
        if (!uploadedToStorage || !storagePath) {
          deps.onPatchDraft(draft.id, {
            status: "uploading",
            error: null,
            retryable: false,
          });

          const prepared = await deps.createUpload({
            conversationId: deps.conversationId,
            mimeType: draft.mimeType,
            byteSize: draft.byteSize,
          });

          if (isStale(draft.id)) return;
          if (!prepared.ok) {
            deps.onPatchDraft(draft.id, {
              status: "error",
              error: prepared.error,
              retryable: true,
            });
            return;
          }

          storagePath = prepared.data.storagePath;

          const { error: uploadError } = await deps.uploadToSignedUrl(
            storagePath,
            prepared.data.token,
            draft.file,
            prepared.data.mimeType
          );

          if (uploadError) {
            if (isStale(draft.id)) return;
            deps.onPatchDraft(draft.id, {
              status: "error",
              error: "Upload interrupted. Retry to upload this image.",
              retryable: true,
              storagePath: null,
              uploadedToStorage: false,
            });
            return;
          }

          // Upload landed in Storage. If the draft was removed or component
          // unmounted while upload was in flight, delete the orphan immediately
          // and NEVER run verification or update removed state.
          if (isStale(draft.id)) {
            cleanupSinglePathOnce(storagePath);
            return;
          }

          uploadedToStorage = true;
          uploadedPaths.add(storagePath);
          deps.onPatchDraft(draft.id, {
            storagePath,
            uploadedToStorage: true,
            status: "verifying",
            error: null,
          });
        } else {
          deps.onPatchDraft(draft.id, {
            status: "verifying",
            error: null,
          });
        }

        const verified = await deps.verifyUpload({
          conversationId: deps.conversationId,
          storagePath,
        });

        // If removed or unmounted while verification was in flight:
        // clean up if object still exists (valid or retryable error).
        if (isStale(draft.id)) {
          if (verified.ok || isRetryableAttachmentError(verified.error)) {
            cleanupSinglePathOnce(storagePath);
          } else {
            uploadedPaths.delete(storagePath);
          }
          return;
        }

        if (!verified.ok) {
          const retryable = isRetryableAttachmentError(verified.error);
          if (!retryable) {
            // Confirmed-invalid objects are already deleted server-side
            uploadedPaths.delete(storagePath);
          }
          deps.onPatchDraft(draft.id, {
            status: "error",
            error: verified.error,
            retryable,
            storagePath: retryable ? storagePath : null,
            uploadedToStorage: retryable ? uploadedToStorage : false,
          });
          return;
        }

        deps.onPatchDraft(draft.id, {
          status: "ready",
          storagePath: verified.data.storagePath,
          mimeType: verified.data.mimeType,
          byteSize: verified.data.byteSize,
          uploadedToStorage: true,
          error: null,
          retryable: false,
        });
      } catch {
        if (isStale(draft.id)) {
          if (uploadedToStorage && storagePath) {
            cleanupSinglePathOnce(storagePath);
          }
          return;
        }
        deps.onPatchDraft(draft.id, {
          status: "error",
          error: "Network error while uploading image. Retry to continue.",
          retryable: true,
        });
      }
    },

    markDraftRemoved(draft: DraftAttachment | undefined, id: string) {
      removedDraftIds.add(id);
      if (!draft) return;

      if (previewUrls.delete(draft.previewUrl)) {
        deps.revokePreviewUrl(draft.previewUrl);
      }

      if (draft.storagePath && draft.uploadedToStorage) {
        cleanupSinglePathOnce(draft.storagePath);
      }
    },

    markSentAndReleasePreviews(sentDrafts: DraftAttachment[]) {
      for (const att of sentDrafts) {
        if (att.storagePath) {
          uploadedPaths.delete(att.storagePath);
        }
        if (previewUrls.delete(att.previewUrl)) {
          deps.revokePreviewUrl(att.previewUrl);
        }
      }
    },

    dispose() {
      if (disposed) return;
      disposed = true;

      for (const url of previewUrls) {
        deps.revokePreviewUrl(url);
      }
      previewUrls.clear();

      const leftover = Array.from(uploadedPaths).filter(
        (p) => !cleanedPaths.has(p)
      );
      for (const p of leftover) {
        cleanedPaths.add(p);
      }
      uploadedPaths.clear();

      if (leftover.length > 0) {
        void deps
          .cleanupOrphans({
            conversationId: deps.conversationId,
            storagePaths: leftover,
          })
          .catch(() => undefined);
      }
    },

    isDisposed() {
      return disposed;
    },

    getTrackedOrphanPaths() {
      return Array.from(uploadedPaths);
    },
  };
}
