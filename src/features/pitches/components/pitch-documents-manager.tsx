"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Check,
  Download,
  FileImage,
  FileText,
  Loader2,
  Lock,
  Pencil,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  ALLOWED_PITCH_DOCUMENT_MIME_TYPES,
  MAX_PITCH_DOCUMENT_BYTES,
  MAX_PITCH_DOCUMENTS,
  PITCH_DECKS_BUCKET,
  validateUploadedPitchDocument,
} from "@/lib/supabase/storage";
import { Button } from "@/components/ui/button";
import { FieldError, FieldLabel, TextField } from "@/components/ui/fields";
import {
  Panel,
  PanelBody,
  PanelHeader,
  PanelSubtitle,
  PanelTitle,
  PillBadge,
} from "@/components/ui/surface";
import {
  attachPitchDocumentAction,
  cleanupOrphanPitchDocumentsAction,
  createPitchDocumentUploadAction,
  deletePitchDocumentAction,
  getPitchDocumentDownloadUrlAction,
  updatePitchDocumentAction,
} from "../actions";
import { formatFileSize, formatUtcDate } from "../format";
import type { PitchDocumentItem } from "../types";

interface PitchDocumentsManagerProps {
  pitchId: string;
  initialDocuments: PitchDocumentItem[];
  isOwner: boolean;
  canDownloadDocuments: boolean;
}

type UploadStage =
  | "idle"
  | "preparing"
  | "uploading"
  | "verifying"
  | "error";

interface PendingUpload {
  file: File;
  title: string;
  storagePath: string | null;
  uploadedToStorage: boolean;
  stage: UploadStage;
  error: string | null;
}

const MAX_MB = Math.round(MAX_PITCH_DOCUMENT_BYTES / (1024 * 1024));

function defaultTitleFromFileName(name: string): string {
  const withoutExt = name.replace(/\.[^/.]+$/, "");
  return withoutExt.replace(/[_-]+/g, " ").trim().slice(0, 120) || "Pitch Deck";
}

export function PitchDocumentsManager({
  pitchId,
  initialDocuments,
  isOwner,
  canDownloadDocuments,
}: PitchDocumentsManagerProps) {
  const router = useRouter();
  const [documents, setDocuments] =
    React.useState<PitchDocumentItem[]>(initialDocuments);
  const [pending, setPending] = React.useState<PendingUpload | null>(null);
  const [downloadingId, setDownloadingId] = React.useState<string | null>(null);
  const [downloadError, setDownloadError] = React.useState<string | null>(null);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editingTitle, setEditingTitle] = React.useState("");
  const [savingTitle, setSavingTitle] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const pendingRef = React.useRef<PendingUpload | null>(null);
  const uploadLockRef = React.useRef(false);
  const uploadRunIdRef = React.useRef(0);
  const isMountedRef = React.useRef(true);

  React.useEffect(() => {
    setDocuments(initialDocuments);
  }, [initialDocuments]);

  React.useEffect(() => {
    pendingRef.current = pending;
  }, [pending]);

  // Track mount status and clean up any unattached uploaded object on unmount
  React.useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      uploadRunIdRef.current += 1;
      const current = pendingRef.current;
      if (current?.uploadedToStorage && current.storagePath) {
        void cleanupOrphanPitchDocumentsAction({
          pitchId,
          storagePaths: [current.storagePath],
        });
      }
    };
  }, [pitchId]);

  const atLimit = documents.length >= MAX_PITCH_DOCUMENTS;

  function isServerDeletedRejection(errorMessage: string): boolean {
    const normalized = errorMessage.toLowerCase();
    return (
      normalized.includes("was removed") ||
      normalized.includes("unsupported") ||
      normalized.includes("exceeds the") ||
      normalized.includes("file is empty")
    );
  }

  async function runUploadFlow(draft: PendingUpload) {
    if (uploadLockRef.current) return;
    uploadLockRef.current = true;
    const runId = ++uploadRunIdRef.current;
    setActionError(null);

    const isAborted = () =>
      !isMountedRef.current || uploadRunIdRef.current !== runId;

    try {
      let storagePath = draft.storagePath;
      let uploadedToStorage = draft.uploadedToStorage;

      if (!uploadedToStorage || !storagePath) {
        setPending({
          ...draft,
          stage: "preparing",
          error: null,
        });

        const clientValidated = await validateUploadedPitchDocument(draft.file);
        if (isAborted()) return;
        if (!clientValidated.ok) {
          setPending({
            ...draft,
            stage: "error",
            error: clientValidated.error,
          });
          return;
        }

        const prepared = await createPitchDocumentUploadAction({
          pitchId,
          mimeType: clientValidated.value.mime,
          byteSize: clientValidated.value.size,
        });
        if (isAborted()) return;

        if (!prepared.ok) {
          setPending({
            ...draft,
            stage: "error",
            error: prepared.error,
          });
          return;
        }

        storagePath = prepared.data.storagePath;
        setPending({
          ...draft,
          storagePath,
          uploadedToStorage: false,
          stage: "uploading",
          error: null,
        });

        const supabase = createSupabaseBrowserClient();
        const { error: uploadError } = await supabase.storage
          .from(PITCH_DECKS_BUCKET)
          .uploadToSignedUrl(storagePath, prepared.data.token, draft.file, {
            contentType: prepared.data.expectedMime,
            upsert: false,
          });

        // If discarded or unmounted mid-upload, immediately clean up the uploaded object
        if (isAborted()) {
          if (!uploadError && storagePath) {
            void cleanupOrphanPitchDocumentsAction({
              pitchId,
              storagePaths: [storagePath],
            });
          }
          return;
        }

        if (uploadError) {
          setPending({
            ...draft,
            storagePath: null,
            uploadedToStorage: false,
            stage: "error",
            error:
              uploadError.message || "File upload failed. Please try again.",
          });
          return;
        }

        uploadedToStorage = true;
      }

      if (isAborted()) {
        if (uploadedToStorage && storagePath) {
          void cleanupOrphanPitchDocumentsAction({
            pitchId,
            storagePaths: [storagePath],
          });
        }
        return;
      }

      setPending({
        ...draft,
        storagePath,
        uploadedToStorage: true,
        stage: "verifying",
        error: null,
      });

      const attached = await attachPitchDocumentAction({
        pitchId,
        storagePath,
        title: draft.title.trim() || defaultTitleFromFileName(draft.file.name),
        fileName: draft.file.name,
      });

      if (isAborted()) {
        if (!attached.ok && storagePath && !isServerDeletedRejection(attached.error)) {
          void cleanupOrphanPitchDocumentsAction({
            pitchId,
            storagePaths: [storagePath],
          });
        }
        return;
      }

      if (!attached.ok) {
        const wasDeletedServerSide = isServerDeletedRejection(attached.error);
        setPending({
          ...draft,
          storagePath: wasDeletedServerSide ? null : storagePath,
          uploadedToStorage: wasDeletedServerSide ? false : true,
          stage: "error",
          error: attached.error,
        });
        return;
      }

      setDocuments((prev) =>
        [...prev, attached.data.document].sort(
          (a, b) => a.sortOrder - b.sortOrder
        )
      );
      setPending(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      router.refresh();
    } catch {
      if (!isAborted()) {
        setPending((prev) =>
          prev
            ? {
                ...prev,
                stage: "error",
                error: "Unexpected error while uploading document. Please retry.",
              }
            : null
        );
      }
    } finally {
      if (uploadRunIdRef.current === runId) {
        uploadLockRef.current = false;
      }
    }
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    if (atLimit) {
      setActionError(
        `A pitch can include at most ${MAX_PITCH_DOCUMENTS} documents.`
      );
      e.target.value = "";
      return;
    }

    // Cancel any previous run and discard unattached draft if user selects a different file
    uploadRunIdRef.current += 1;
    uploadLockRef.current = false;
    if (pending?.uploadedToStorage && pending.storagePath) {
      void cleanupOrphanPitchDocumentsAction({
        pitchId,
        storagePaths: [pending.storagePath],
      });
    }

    const initialDraft: PendingUpload = {
      file,
      title: defaultTitleFromFileName(file.name),
      storagePath: null,
      uploadedToStorage: false,
      stage: "preparing",
      error: null,
    };
    setPending(initialDraft);
    await runUploadFlow(initialDraft);
  }

  async function handleCancelPending() {
    uploadRunIdRef.current += 1;
    uploadLockRef.current = false;
    const current = pending;
    setPending(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    if (current?.uploadedToStorage && current.storagePath) {
      await cleanupOrphanPitchDocumentsAction({
        pitchId,
        storagePaths: [current.storagePath],
      });
    }
  }

  async function handleDownload(doc: PitchDocumentItem) {
    if (!canDownloadDocuments || downloadingId) return;
    setDownloadingId(doc.id);
    setDownloadError(null);
    const res = await getPitchDocumentDownloadUrlAction({
      documentId: doc.id,
    });
    setDownloadingId(null);

    if (!res.ok) {
      setDownloadError(res.error);
      return;
    }

    window.open(res.data.signedUrl, "_blank", "noopener,noreferrer");
  }

  async function handleDelete(doc: PitchDocumentItem) {
    if (deletingId) return;
    setDeletingId(doc.id);
    setActionError(null);
    const res = await deletePitchDocumentAction({ documentId: doc.id });
    setDeletingId(null);

    if (!res.ok) {
      setActionError(res.error);
      return;
    }

    setDocuments((prev) => prev.filter((item) => item.id !== doc.id));
    router.refresh();
  }

  async function handleSaveTitle(docId: string) {
    const trimmed = editingTitle.trim();
    if (!trimmed || savingTitle) return;
    setSavingTitle(true);
    setActionError(null);
    const res = await updatePitchDocumentAction({
      documentId: docId,
      title: trimmed,
    });
    setSavingTitle(false);

    if (!res.ok) {
      setActionError(res.error);
      return;
    }

    setDocuments((prev) =>
      prev.map((item) => (item.id === docId ? res.data.document : item))
    );
    setEditingId(null);
    setEditingTitle("");
    router.refresh();
  }

  return (
    <Panel>
      <PanelHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <div>
          <PanelTitle>Pitch Deck &amp; Documents</PanelTitle>
          <PanelSubtitle>
            {isOwner
              ? `Private encrypted vault (${documents.length}/${MAX_PITCH_DOCUMENTS} files · PDF, JPEG, PNG, or WebP up to ${MAX_MB} MB).`
              : canDownloadDocuments
                ? "You have authorized access to download short-lived links for these pitch documents."
                : "Pitch documents are stored privately. Request founder approval to unlock downloads."}
          </PanelSubtitle>
        </div>
        <PillBadge tone={canDownloadDocuments ? "success" : "warning"}>
          {canDownloadDocuments ? (
            <>
              <Download className="h-3 w-3" />
              Downloads unlocked
            </>
          ) : (
            <>
              <Lock className="h-3 w-3" />
              Access gated
            </>
          )}
        </PillBadge>
      </PanelHeader>

      <PanelBody className="space-y-4">
        <FieldError message={actionError ?? downloadError} />

        {documents.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-surface-subtle/60 px-4 py-8 text-center">
            <FileText className="mx-auto h-7 w-7 text-ink-subtle" />
            <p className="mt-2 text-sm font-medium text-ink">
              No pitch documents attached yet
            </p>
            <p className="mt-1 text-xs text-ink-muted">
              {isOwner
                ? "Upload your pitch deck PDF or product visuals to share securely with approved investors."
                : "The founder has not uploaded deck files for this pitch yet."}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
            {documents.map((doc) => {
              const isPdf = doc.mimeType === "application/pdf";
              const isEditing = editingId === doc.id;
              return (
                <li
                  key={doc.id}
                  className="flex flex-wrap items-center justify-between gap-3 bg-surface-elevated p-3.5"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                      {isPdf ? (
                        <FileText className="h-5 w-5" />
                      ) : (
                        <FileImage className="h-5 w-5" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      {isEditing ? (
                        <div className="flex items-center gap-2">
                          <TextField
                            value={editingTitle}
                            onChange={(e) => setEditingTitle(e.target.value)}
                            maxLength={120}
                            aria-label="Document title"
                            className="h-8 text-xs"
                          />
                          <Button
                            type="button"
                            size="sm"
                            disabled={savingTitle || !editingTitle.trim()}
                            onClick={() => void handleSaveTitle(doc.id)}
                          >
                            {savingTitle ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Check className="h-3.5 w-3.5" />
                            )}
                            Save
                          </Button>
                          <Button
                            type="button"
                            tone="ghost"
                            size="icon"
                            aria-label="Cancel rename"
                            onClick={() => {
                              setEditingId(null);
                              setEditingTitle("");
                            }}
                          >
                            <X className="h-4 w-4" />
                          </Button>
                        </div>
                      ) : (
                        <>
                          <p className="truncate text-sm font-semibold text-ink">
                            {doc.title}
                          </p>
                          <p className="truncate text-xs text-ink-subtle">
                            {doc.fileName} · {formatFileSize(doc.byteSize)} ·{" "}
                            {isPdf ? "PDF" : doc.mimeType.replace("image/", "").toUpperCase()}
                            {doc.createdAt
                              ? ` · ${formatUtcDate(doc.createdAt)}`
                              : ""}
                          </p>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {canDownloadDocuments ? (
                      <Button
                        type="button"
                        tone="outline"
                        size="sm"
                        disabled={downloadingId !== null}
                        onClick={() => void handleDownload(doc)}
                      >
                        {downloadingId === doc.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Download className="h-3.5 w-3.5" />
                        )}
                        Download
                      </Button>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-surface-subtle px-2.5 py-1.5 text-xs text-ink-subtle">
                        <Lock className="h-3.5 w-3.5" />
                        Locked
                      </span>
                    )}

                    {isOwner && !isEditing ? (
                      <>
                        <Button
                          type="button"
                          tone="ghost"
                          size="icon"
                          aria-label={`Rename ${doc.title}`}
                          onClick={() => {
                            setEditingId(doc.id);
                            setEditingTitle(doc.title);
                          }}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          type="button"
                          tone="ghost"
                          size="icon"
                          aria-label={`Remove ${doc.title}`}
                          disabled={deletingId !== null}
                          onClick={() => void handleDelete(doc)}
                        >
                          {deletingId === doc.id ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Trash2 className="h-4 w-4 text-danger" />
                          )}
                        </Button>
                      </>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {isOwner ? (
          <div className="space-y-3 rounded-xl border border-border bg-surface-subtle/50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <FieldLabel
                htmlFor={`pitch-doc-upload-${pitchId}`}
                hint={`Max ${MAX_MB} MB · PDF, JPEG, PNG, WebP`}
              >
                Add pitch deck or supporting slide
              </FieldLabel>
              <span className="text-xs text-ink-subtle">
                {documents.length}/{MAX_PITCH_DOCUMENTS} attached
              </span>
            </div>

            {pending ? (
              <div className="space-y-2.5 rounded-xl border border-border bg-surface-elevated p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">
                      {pending.file.name}
                    </p>
                    <p className="text-xs text-ink-muted">
                      {formatFileSize(pending.file.size)} ·{" "}
                      {pending.stage === "preparing" && "Preparing secure upload..."}
                      {pending.stage === "uploading" && "Uploading to private vault..."}
                      {pending.stage === "verifying" &&
                        "Verifying file signature & attaching..."}
                      {pending.stage === "error" && "Upload paused"}
                    </p>
                  </div>
                  {pending.stage !== "error" ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" />
                  ) : (
                    <AlertCircle className="h-4 w-4 shrink-0 text-danger" />
                  )}
                </div>

                {pending.stage === "error" ? (
                  <div className="space-y-2">
                    <FieldError message={pending.error} />
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        tone="outline"
                        onClick={() => void runUploadFlow(pending)}
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Retry
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        tone="ghost"
                        onClick={() => void handleCancelPending()}
                      >
                        <X className="h-3.5 w-3.5" />
                        Discard
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <input
                  ref={fileInputRef}
                  id={`pitch-doc-upload-${pitchId}`}
                  type="file"
                  accept={ALLOWED_PITCH_DOCUMENT_MIME_TYPES.join(",")}
                  disabled={atLimit}
                  onChange={handleFileSelect}
                  className="sr-only"
                />
                <Button
                  type="button"
                  tone="outline"
                  size="sm"
                  disabled={atLimit}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className="h-4 w-4" />
                  {atLimit ? "Maximum 5 documents reached" : "Select PDF or image"}
                </Button>
                <span className="text-xs text-ink-subtle">
                  Files are magic-byte verified server-side and served only via
                  5-minute audited signed links.
                </span>
              </div>
            )}
          </div>
        ) : null}
      </PanelBody>
    </Panel>
  );
}
