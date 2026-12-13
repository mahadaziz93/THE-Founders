"use client";

import * as React from "react";
import { Globe, ImagePlus, Loader2, Lock, Send, Users, X } from "lucide-react";
import type {
  PostCategoryEnum,
  PostVisibilityEnum,
} from "@/types/database.types";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_POST_IMAGE_BYTES,
  MAX_POST_IMAGES,
} from "@/lib/supabase/storage";
import { UserAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  FieldError,
  SelectField,
  TextAreaField,
  TextField,
} from "@/components/ui/fields";
import { Panel, PanelBody } from "@/components/ui/surface";
import {
  cleanupOrphanPostMediaAction,
  createPostAction,
  uploadPostMediaImageAction,
} from "../actions";
import { POST_CATEGORY_VALUES, POST_VISIBILITY_VALUES } from "../schemas";
import {
  POST_CATEGORY_LABELS,
  POST_VISIBILITY_LABELS,
  type PostCardItem,
} from "../types";

interface PendingImage {
  id: string;
  file: File;
  previewUrl: string;
  altText: string;
}

interface PostComposerProps {
  authorName: string;
  authorAvatarUrl: string | null;
  disabled?: boolean;
  onPostCreated?: (post: PostCardItem) => void;
}

export function PostComposer({
  authorName,
  authorAvatarUrl,
  disabled = false,
  onPostCreated,
}: PostComposerProps) {
  const [body, setBody] = React.useState("");
  const [category, setCategory] =
    React.useState<PostCategoryEnum>("build_in_public");
  const [visibility, setVisibility] =
    React.useState<PostVisibilityEnum>("public");
  const [attachments, setAttachments] = React.useState<PendingImage[]>([]);
  const [submitting, setSubmitting] = React.useState(false);
  const [uploadProgress, setUploadProgress] = React.useState<string | null>(
    null
  );
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<
    Record<string, string[] | undefined>
  >({});

  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const submitLockRef = React.useRef(false);
  const previewUrlsRef = React.useRef<Set<string>>(new Set());

  React.useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
      urls.clear();
    };
  }, []);

  function handleSelectImages(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;

    setError(null);
    const remainingSlots = MAX_POST_IMAGES - attachments.length;
    if (remainingSlots <= 0) {
      setError(`You can attach up to ${MAX_POST_IMAGES} images per post.`);
      return;
    }

    const accepted: PendingImage[] = [];
    const rejectedMessages: string[] = [];

    for (const file of files.slice(0, remainingSlots)) {
      if (
        !ALLOWED_IMAGE_MIME_TYPES.includes(
          file.type as (typeof ALLOWED_IMAGE_MIME_TYPES)[number]
        )
      ) {
        rejectedMessages.push(
          `"${file.name}" is not a JPEG, PNG, or WebP image.`
        );
        continue;
      }
      if (file.size <= 0 || file.size > MAX_POST_IMAGE_BYTES) {
        rejectedMessages.push(`"${file.name}" exceeds the 8 MB image limit.`);
        continue;
      }
      const previewUrl = URL.createObjectURL(file);
      previewUrlsRef.current.add(previewUrl);
      accepted.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        previewUrl,
        altText: "",
      });
    }

    if (files.length > remainingSlots) {
      rejectedMessages.push(
        `Only the first ${remainingSlots} image(s) were added (max ${MAX_POST_IMAGES}).`
      );
    }

    if (accepted.length > 0) {
      setAttachments((prev) => [...prev, ...accepted]);
    }
    if (rejectedMessages.length > 0) {
      setError(rejectedMessages[0] ?? null);
    }
  }

  function removeAttachment(id: string) {
    setAttachments((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
        previewUrlsRef.current.delete(target.previewUrl);
      }
      return prev.filter((item) => item.id !== id);
    });
  }

  function updateAltText(id: string, value: string) {
    setAttachments((prev) =>
      prev.map((item) => (item.id === id ? { ...item, altText: value } : item))
    );
  }

  async function handlePublish(event: React.FormEvent) {
    event.preventDefault();
    if (submitLockRef.current || submitting || disabled) return;

    const trimmed = body.trim();
    if (trimmed.length === 0 && attachments.length === 0) {
      setError("Write an update or attach at least one image before publishing.");
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    setError(null);
    setFieldErrors({});
    setUploadProgress(null);

    const uploadedMedia: Array<{
      storagePath: string;
      mimeType: "image/jpeg" | "image/png" | "image/webp";
      byteSize: number;
      altText: string;
    }> = [];

    try {
      for (let idx = 0; idx < attachments.length; idx++) {
        const item = attachments[idx];
        if (!item) continue;
        setUploadProgress(
          `Uploading image ${idx + 1} of ${attachments.length}...`
        );
        const formData = new FormData();
        formData.append("file", item.file);

        const uploadRes = await uploadPostMediaImageAction(formData);
        if (!uploadRes.ok) {
          if (uploadedMedia.length > 0) {
            await cleanupOrphanPostMediaAction(
              uploadedMedia.map((m) => m.storagePath)
            );
          }
          setError(uploadRes.error);
          return;
        }

        uploadedMedia.push({
          storagePath: uploadRes.data.storagePath,
          mimeType: uploadRes.data.mimeType,
          byteSize: uploadRes.data.byteSize,
          altText: item.altText.trim(),
        });
      }

      setUploadProgress("Publishing...");
      const res = await createPostAction({
        body: trimmed,
        category,
        visibility,
        media: uploadedMedia,
      });

      if (!res.ok) {
        setError(res.error);
        setFieldErrors(res.fieldErrors ?? {});
        return;
      }

      // Reset composer cleanly
      for (const item of attachments) {
        URL.revokeObjectURL(item.previewUrl);
        previewUrlsRef.current.delete(item.previewUrl);
      }
      setBody("");
      setAttachments([]);
      setCategory("build_in_public");
      setVisibility("public");
      onPostCreated?.(res.data.post);
    } catch {
      if (uploadedMedia.length > 0) {
        await cleanupOrphanPostMediaAction(
          uploadedMedia.map((m) => m.storagePath)
        ).catch(() => undefined);
      }
      setError("Network error while publishing post. Please try again.");
    } finally {
      setUploadProgress(null);
      setSubmitting(false);
      submitLockRef.current = false;
    }
  }

  const canPublish =
    !disabled &&
    !submitting &&
    (body.trim().length > 0 || attachments.length > 0);

  const VisibilityIcon =
    visibility === "public"
      ? Globe
      : visibility === "private"
        ? Lock
        : Users;

  return (
    <Panel>
      <PanelBody className="space-y-4">
        <form onSubmit={handlePublish} className="space-y-4" noValidate>
          <div className="flex items-start gap-3">
            <UserAvatar src={authorAvatarUrl} name={authorName} size="md" />
            <div className="min-w-0 flex-1 space-y-2">
              <TextAreaField
                value={body}
                onChange={(e) => setBody(e.target.value)}
                maxLength={3000}
                disabled={disabled || submitting}
                placeholder="Share a launch milestone, product demo, lesson learned, or founder question..."
                aria-label="Write a post"
                className="min-h-[96px] resize-y"
              />
              <div className="flex items-center justify-between text-[11px] text-ink-subtle">
                <FieldError message={fieldErrors.body?.[0]} />
                <span>{body.length}/3000</span>
              </div>
            </div>
          </div>

          {/* Attached Image Preview Grid */}
          {attachments.length > 0 ? (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {attachments.map((item, idx) => (
                <div
                  key={item.id}
                  className="group relative overflow-hidden rounded-xl border border-border bg-surface"
                >
                  <div className="relative aspect-square bg-surface-subtle">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={item.previewUrl}
                      alt={item.altText || `Attachment ${idx + 1}`}
                      className="h-full w-full object-cover"
                    />
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => removeAttachment(item.id)}
                      aria-label={`Remove image ${idx + 1}`}
                      className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black/90 focus-ring"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                    <span className="absolute bottom-1.5 left-1.5 rounded-full bg-black/65 px-2 py-0.5 font-mono text-[10px] text-white">
                      {idx + 1}
                    </span>
                  </div>
                  <div className="p-1.5">
                    <TextField
                      value={item.altText}
                      maxLength={300}
                      disabled={submitting}
                      onChange={(e) => updateAltText(item.id, e.target.value)}
                      placeholder="Alt text (optional)"
                      aria-label={`Alt text for image ${idx + 1}`}
                      className="h-7 rounded-lg px-2 text-[11px]"
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="text-xs font-medium text-danger">
              {error}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="hidden"
                onChange={handleSelectImages}
              />
              <Button
                type="button"
                tone="outline"
                size="sm"
                disabled={
                  disabled ||
                  submitting ||
                  attachments.length >= MAX_POST_IMAGES
                }
                onClick={() => fileInputRef.current?.click()}
              >
                <ImagePlus className="h-4 w-4 text-accent" />
                <span>
                  Photos
                  {attachments.length > 0
                    ? ` (${attachments.length}/${MAX_POST_IMAGES})`
                    : ""}
                </span>
              </Button>

              <SelectField
                aria-label="Post category"
                value={category}
                disabled={disabled || submitting}
                onChange={(e) =>
                  setCategory(e.target.value as PostCategoryEnum)
                }
                className="h-8 w-auto min-w-[136px] rounded-xl px-2.5 py-1 text-xs"
              >
                {POST_CATEGORY_VALUES.map((cat) => (
                  <option key={cat} value={cat}>
                    {POST_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </SelectField>

              <div className="inline-flex items-center gap-1.5">
                <VisibilityIcon className="h-3.5 w-3.5 text-ink-subtle" />
                <SelectField
                  aria-label="Post visibility"
                  value={visibility}
                  disabled={disabled || submitting}
                  onChange={(e) =>
                    setVisibility(e.target.value as PostVisibilityEnum)
                  }
                  className="h-8 w-auto min-w-[130px] rounded-xl px-2.5 py-1 text-xs"
                >
                  {POST_VISIBILITY_VALUES.map((vis) => (
                    <option key={vis} value={vis}>
                      {POST_VISIBILITY_LABELS[vis]}
                    </option>
                  ))}
                </SelectField>
              </div>
            </div>

            <Button type="submit" size="sm" disabled={!canPublish}>
              {submitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>{uploadProgress ?? "Publishing..."}</span>
                </>
              ) : (
                <>
                  <Send className="h-3.5 w-3.5" />
                  <span>Publish</span>
                </>
              )}
            </Button>
          </div>
        </form>
      </PanelBody>
    </Panel>
  );
}
