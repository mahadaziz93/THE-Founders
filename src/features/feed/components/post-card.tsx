"use client";

import * as React from "react";
import Link from "next/link";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  ArrowUpRight,
  BadgeCheck,
  Bookmark,
  Eye,
  EyeOff,
  Flag,
  Globe,
  Heart,
  ImagePlus,
  Loader2,
  Lock,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type {
  PostCategoryEnum,
  PostVisibilityEnum,
} from "@/types/database.types";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_POST_IMAGE_BYTES,
  MAX_POST_IMAGES,
} from "@/lib/supabase/storage";
import { cn, formatCompactNumber } from "@/lib/utils";
import { UserAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  FieldError,
  SelectField,
  TextAreaField,
} from "@/components/ui/fields";
import { Panel, PanelBody, PillBadge } from "@/components/ui/surface";
import {
  cleanupOrphanPostMediaAction,
  deletePostAction,
  togglePostHiddenAction,
  togglePostLikeAction,
  toggleSavePostAction,
  updatePostAction,
  uploadPostMediaImageAction,
} from "../actions";
import { POST_CATEGORY_VALUES, POST_VISIBILITY_VALUES } from "../schemas";
import {
  POST_CATEGORY_LABELS,
  POST_VISIBILITY_LABELS,
  type PostCardItem,
  type PostCommentItem,
} from "../types";
import { PostComments } from "./post-comments";
import { PostMediaCarousel } from "./post-media-carousel";
import { ReportDialog } from "./report-dialog";

function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const diffDays = Math.floor(diffHrs / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year:
      date.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined,
  });
}

function renderFormattedBody(body: string): React.ReactNode {
  const tokens = body.split(/(#[a-zA-Z0-9_]{2,40})/g);
  return tokens.map((part, idx) => {
    if (part.startsWith("#") && part.length > 2) {
      return (
        <span key={idx} className="font-medium text-accent">
          {part}
        </span>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

interface PendingEditImage {
  id: string;
  file: File;
  previewUrl: string;
}

interface PostCardProps {
  post: PostCardItem;
  viewerId: string | null;
  defaultShowComments?: boolean;
  initialComments?: PostCommentItem[];
  initialCommentsHasMore?: boolean;
  initialCommentsNextCursor?: string | null;
  onUpdated?: (updated: PostCardItem) => void;
  onDeleted?: (postId: string) => void;
  onUnsaved?: (postId: string) => void;
}

export function PostCard({
  post,
  viewerId,
  defaultShowComments = false,
  initialComments,
  initialCommentsHasMore = false,
  initialCommentsNextCursor = null,
  onUpdated,
  onDeleted,
  onUnsaved,
}: PostCardProps) {
  const [currentPost, setCurrentPost] = React.useState<PostCardItem>(post);
  const [liked, setLiked] = React.useState(post.likedByViewer);
  const [likesCount, setLikesCount] = React.useState(post.likesCount);
  const [likeBusy, setLikeBusy] = React.useState(false);

  const [saved, setSaved] = React.useState(post.savedByViewer);
  const [saveBusy, setSaveBusy] = React.useState(false);

  const [commentsCount, setCommentsCount] = React.useState(post.commentsCount);
  const [showComments, setShowComments] = React.useState(defaultShowComments);

  const [actionError, setActionError] = React.useState<string | null>(null);
  const [actionNotice, setActionNotice] = React.useState<string | null>(null);
  const [reportOpen, setReportOpen] = React.useState(false);

  // Author controls state
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [deleteBusy, setDeleteBusy] = React.useState(false);
  const [hideBusy, setHideBusy] = React.useState(false);

  // Edit mode state
  const [editing, setEditing] = React.useState(false);
  const [editBody, setEditBody] = React.useState(post.body);
  const [editCategory, setEditCategory] = React.useState<PostCategoryEnum>(
    post.category
  );
  const [editVisibility, setEditVisibility] =
    React.useState<PostVisibilityEnum>(post.visibility);
  const [removedMediaIds, setRemovedMediaIds] = React.useState<Set<string>>(
    new Set()
  );
  const [newImages, setNewImages] = React.useState<PendingEditImage[]>([]);
  const [editBusy, setEditBusy] = React.useState(false);
  const [editFieldErrors, setEditFieldErrors] = React.useState<
    Record<string, string[] | undefined>
  >({});

  const editFileInputRef = React.useRef<HTMLInputElement>(null);
  const editPreviewUrlsRef = React.useRef<Set<string>>(new Set());

  React.useEffect(() => {
    setCurrentPost(post);
    setLiked(post.likedByViewer);
    setLikesCount(post.likesCount);
    setSaved(post.savedByViewer);
    setCommentsCount(post.commentsCount);
  }, [post]);

  React.useEffect(() => {
    const urls = editPreviewUrlsRef.current;
    return () => {
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
      urls.clear();
    };
  }, []);

  function clearNewEditImages() {
    for (const img of newImages) {
      URL.revokeObjectURL(img.previewUrl);
      editPreviewUrlsRef.current.delete(img.previewUrl);
    }
    setNewImages([]);
  }

  function startEdit() {
    setEditBody(currentPost.body);
    setEditCategory(currentPost.category);
    setEditVisibility(currentPost.visibility);
    setRemovedMediaIds(new Set());
    clearNewEditImages();
    setEditFieldErrors({});
    setActionError(null);
    setEditing(true);
  }

  function cancelEdit() {
    clearNewEditImages();
    setRemovedMediaIds(new Set());
    setEditFieldErrors({});
    setEditing(false);
  }

  function handleSelectEditImages(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;

    const keptCount = currentPost.media.filter(
      (m) => !removedMediaIds.has(m.id)
    ).length;
    const remainingSlots = MAX_POST_IMAGES - keptCount - newImages.length;
    if (remainingSlots <= 0) {
      setActionError(`A post can include at most ${MAX_POST_IMAGES} images.`);
      return;
    }

    const accepted: PendingEditImage[] = [];
    const warnings: string[] = [];

    for (const file of files.slice(0, remainingSlots)) {
      if (
        !ALLOWED_IMAGE_MIME_TYPES.includes(
          file.type as (typeof ALLOWED_IMAGE_MIME_TYPES)[number]
        )
      ) {
        warnings.push(`${file.name}: only JPEG, PNG, or WebP images allowed.`);
        continue;
      }
      if (file.size > MAX_POST_IMAGE_BYTES) {
        warnings.push(`${file.name}: exceeds the 8 MB limit.`);
        continue;
      }
      const previewUrl = URL.createObjectURL(file);
      editPreviewUrlsRef.current.add(previewUrl);
      accepted.push({
        id: crypto.randomUUID(),
        file,
        previewUrl,
      });
    }

    if (accepted.length > 0) {
      setNewImages((prev) => [...prev, ...accepted]);
    }
    if (warnings.length > 0) {
      setActionError(warnings[0] ?? null);
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (editBusy) return;

    const keptCount = currentPost.media.filter(
      (m) => !removedMediaIds.has(m.id)
    ).length;
    const finalMediaCount = keptCount + newImages.length;

    if (editBody.trim().length === 0 && finalMediaCount === 0) {
      setEditFieldErrors({
        body: ["Add text or keep at least one image."],
      });
      return;
    }

    setEditBusy(true);
    setActionError(null);
    setEditFieldErrors({});

    const uploaded: {
      storagePath: string;
      mimeType: "image/jpeg" | "image/png" | "image/webp";
      byteSize: number;
      altText: string;
    }[] = [];

    try {
      for (const item of newImages) {
        const formData = new FormData();
        formData.set("file", item.file);
        const upRes = await uploadPostMediaImageAction(formData);
        if (!upRes.ok) {
          if (uploaded.length > 0) {
            await cleanupOrphanPostMediaAction(
              uploaded.map((u) => u.storagePath)
            );
          }
          setActionError(upRes.error);
          return;
        }
        uploaded.push({
          storagePath: upRes.data.storagePath,
          mimeType: upRes.data.mimeType,
          byteSize: upRes.data.byteSize,
          altText: "",
        });
      }

      const res = await updatePostAction({
        postId: currentPost.id,
        body: editBody.trim(),
        category: editCategory,
        visibility: editVisibility,
        removedMediaIds: Array.from(removedMediaIds),
        addedMedia: uploaded,
      });

      if (!res.ok) {
        if (uploaded.length > 0) {
          await cleanupOrphanPostMediaAction(
            uploaded.map((u) => u.storagePath)
          );
        }
        setActionError(res.error);
        setEditFieldErrors(res.fieldErrors ?? {});
        return;
      }

      clearNewEditImages();
      setRemovedMediaIds(new Set());
      setCurrentPost(res.data.post);
      setEditing(false);
      setActionNotice("Post updated.");
      onUpdated?.(res.data.post);
    } catch {
      if (uploaded.length > 0) {
        await cleanupOrphanPostMediaAction(uploaded.map((u) => u.storagePath));
      }
      setActionError("Network error while saving changes.");
    } finally {
      setEditBusy(false);
    }
  }

  async function handleToggleLike() {
    if (!viewerId) {
      setActionError("Sign in to like posts.");
      return;
    }
    if (likeBusy) return;

    const prevLiked = liked;
    const prevCount = likesCount;
    const optimisticLiked = !prevLiked;
    const optimisticCount = Math.max(0, prevCount + (optimisticLiked ? 1 : -1));

    setLiked(optimisticLiked);
    setLikesCount(optimisticCount);
    setLikeBusy(true);
    setActionError(null);

    try {
      const res = await togglePostLikeAction({
        postId: currentPost.id,
        active: prevLiked,
      });
      if (!res.ok) {
        setLiked(prevLiked);
        setLikesCount(prevCount);
        setActionError(res.error);
        return;
      }
      setLiked(res.data.liked);
      setLikesCount(res.data.likesCount);
    } catch {
      setLiked(prevLiked);
      setLikesCount(prevCount);
      setActionError("Could not update like. Please try again.");
    } finally {
      setLikeBusy(false);
    }
  }

  async function handleToggleSave() {
    if (!viewerId) {
      setActionError("Sign in to save posts.");
      return;
    }
    if (saveBusy) return;

    const prevSaved = saved;
    setSaved(!prevSaved);
    setSaveBusy(true);
    setActionError(null);

    try {
      const res = await toggleSavePostAction({
        postId: currentPost.id,
        active: prevSaved,
      });
      if (!res.ok) {
        setSaved(prevSaved);
        setActionError(res.error);
        return;
      }
      setSaved(res.data.saved);
      if (!res.data.saved) {
        onUnsaved?.(currentPost.id);
      }
    } catch {
      setSaved(prevSaved);
      setActionError("Could not update saved state. Please try again.");
    } finally {
      setSaveBusy(false);
    }
  }

  async function handleToggleHidden() {
    if (hideBusy) return;
    setHideBusy(true);
    setActionError(null);
    setActionNotice(null);

    try {
      const nextHidden = !currentPost.isHidden;
      const res = await togglePostHiddenAction({
        postId: currentPost.id,
        hidden: nextHidden,
      });
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      const nextPost = { ...currentPost, isHidden: res.data.isHidden };
      setCurrentPost(nextPost);
      setActionNotice(
        res.data.isHidden
          ? "Post hidden from feeds. Only you can see it on your profile."
          : "Post restored to feeds."
      );
      onUpdated?.(nextPost);
    } catch {
      setActionError("Could not update post visibility.");
    } finally {
      setHideBusy(false);
    }
  }

  async function handleConfirmDelete() {
    if (deleteBusy) return;
    setDeleteBusy(true);
    setActionError(null);
    try {
      const res = await deletePostAction(currentPost.id);
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      onDeleted?.(currentPost.id);
    } catch {
      setActionError("Network error while deleting post.");
    } finally {
      setDeleteBusy(false);
    }
  }

  const VisibilityIcon =
    currentPost.visibility === "private"
      ? Lock
      : currentPost.visibility === "public"
        ? Globe
        : Users;

  const keptEditMedia = currentPost.media.filter(
    (m) => !removedMediaIds.has(m.id)
  );

  return (
    <article>
      <Panel className="transition-colors">
      <PanelBody className="space-y-3.5">
        {/* Author Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <Link
              href={`/u/${currentPost.author.username}`}
              className="shrink-0 rounded-full focus-ring"
            >
              <UserAvatar
                src={currentPost.author.avatarUrl}
                name={currentPost.author.fullName}
                size="md"
              />
            </Link>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <Link
                  href={`/u/${currentPost.author.username}`}
                  className="truncate text-sm font-semibold text-ink hover:text-accent hover:underline"
                >
                  {currentPost.author.fullName}
                </Link>
                {currentPost.author.isVerified ? (
                  <BadgeCheck
                    aria-label="Verified founder"
                    className="h-4 w-4 shrink-0 text-accent"
                  />
                ) : null}
                <Link
                  href={`/u/${currentPost.author.username}`}
                  className="truncate text-xs text-ink-muted hover:underline"
                >
                  @{currentPost.author.username}
                </Link>
                <span className="text-xs text-ink-subtle" aria-hidden="true">
                  ·
                </span>
                <Link
                  href={`/posts/${currentPost.id}`}
                  className="text-xs text-ink-subtle hover:text-ink hover:underline"
                  title={new Date(currentPost.createdAt).toLocaleString()}
                >
                  {formatRelativeTime(currentPost.createdAt)}
                </Link>
                {currentPost.editedAt ? (
                  <span className="text-[11px] text-ink-subtle">(edited)</span>
                ) : null}
              </div>

              {currentPost.author.headline ? (
                <p className="mt-0.5 line-clamp-1 text-xs text-ink-muted">
                  {currentPost.author.headline}
                </p>
              ) : null}

              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <PillBadge tone="accent">
                  {POST_CATEGORY_LABELS[currentPost.category]}
                </PillBadge>
                {currentPost.visibility !== "public" ? (
                  <PillBadge tone="neutral">
                    <VisibilityIcon className="h-3 w-3" />
                    {POST_VISIBILITY_LABELS[currentPost.visibility]}
                  </PillBadge>
                ) : null}
                {currentPost.isHidden ? (
                  <PillBadge tone="warning">
                    <EyeOff className="h-3 w-3" />
                    Hidden from feeds
                  </PillBadge>
                ) : null}
              </div>
            </div>
          </div>

          {/* Overflow Menu */}
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button
                type="button"
                tone="ghost"
                size="icon"
                aria-label="Post options"
                className="h-8 w-8 shrink-0 text-ink-subtle hover:text-ink"
              >
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={6}
                className="z-50 min-w-[192px] rounded-xl border border-border bg-surface-elevated p-1.5 shadow-soft"
              >
                <DropdownMenu.Item asChild>
                  <Link
                    href={`/posts/${currentPost.id}`}
                    className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-ink outline-none hover:bg-surface-subtle focus:bg-surface-subtle"
                  >
                    <ArrowUpRight className="h-3.5 w-3.5 text-ink-muted" />
                    View post details
                  </Link>
                </DropdownMenu.Item>

                {currentPost.isAuthor ? (
                  <>
                    <DropdownMenu.Item
                      onSelect={() => startEdit()}
                      className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-ink outline-none hover:bg-surface-subtle focus:bg-surface-subtle"
                    >
                      <Pencil className="h-3.5 w-3.5 text-ink-muted" />
                      Edit post
                    </DropdownMenu.Item>
                    <DropdownMenu.Item
                      disabled={hideBusy}
                      onSelect={() => void handleToggleHidden()}
                      className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-ink outline-none hover:bg-surface-subtle focus:bg-surface-subtle"
                    >
                      {currentPost.isHidden ? (
                        <>
                          <Eye className="h-3.5 w-3.5 text-ink-muted" />
                          Restore to feeds
                        </>
                      ) : (
                        <>
                          <EyeOff className="h-3.5 w-3.5 text-ink-muted" />
                          Hide from feeds
                        </>
                      )}
                    </DropdownMenu.Item>
                    <DropdownMenu.Separator className="my-1 h-px bg-border" />
                    <DropdownMenu.Item
                      onSelect={() => setConfirmDelete(true)}
                      className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-danger outline-none hover:bg-danger/10 focus:bg-danger/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete post
                    </DropdownMenu.Item>
                  </>
                ) : viewerId ? (
                  <>
                    <DropdownMenu.Separator className="my-1 h-px bg-border" />
                    <DropdownMenu.Item
                      onSelect={() => setReportOpen(true)}
                      className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-danger outline-none hover:bg-danger/10 focus:bg-danger/10"
                    >
                      <Flag className="h-3.5 w-3.5" />
                      Report post
                    </DropdownMenu.Item>
                  </>
                ) : null}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>

        {/* Delete Confirmation Prompt */}
        {confirmDelete ? (
          <div
            role="alertdialog"
            aria-label="Confirm delete post"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger/30 bg-danger/10 p-3 text-xs"
          >
            <p className="font-medium text-ink">
              Permanently delete this post and its attached images?
            </p>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                tone="outline"
                size="sm"
                disabled={deleteBusy}
                onClick={() => setConfirmDelete(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                tone="danger"
                size="sm"
                disabled={deleteBusy}
                onClick={handleConfirmDelete}
              >
                {deleteBusy ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Deleting...
                  </>
                ) : (
                  "Delete post"
                )}
              </Button>
            </div>
          </div>
        ) : null}

        {/* Body / Edit Form */}
        {editing ? (
          <form onSubmit={handleSaveEdit} className="space-y-3 rounded-xl border border-border bg-surface p-3.5">
            <TextAreaField
              rows={4}
              maxLength={3000}
              value={editBody}
              onChange={(e) => setEditBody(e.target.value)}
              placeholder="Update your post..."
              aria-label="Edit post text"
              disabled={editBusy}
            />
            <div className="flex items-center justify-between text-[11px] text-ink-subtle">
              <FieldError message={editFieldErrors.body?.[0]} />
              <span className="ml-auto font-mono">{editBody.length}/3000</span>
            </div>

            {/* Existing & newly queued images in edit mode */}
            {keptEditMedia.length > 0 || newImages.length > 0 ? (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {keptEditMedia.map((media) => (
                  <div
                    key={media.id}
                    className="relative overflow-hidden rounded-lg border border-border bg-surface-subtle"
                  >
                    <div className="aspect-square w-full">
                      {media.signedUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={media.signedUrl}
                          alt={media.altText ?? "Attached media"}
                          className="h-full w-full object-cover"
                        />
                      ) : null}
                    </div>
                    <button
                      type="button"
                      disabled={editBusy}
                      aria-label="Remove existing image"
                      onClick={() =>
                        setRemovedMediaIds((prev) => {
                          const next = new Set(prev);
                          next.add(media.id);
                          return next;
                        })
                      }
                      className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/75 text-white hover:bg-danger"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}

                {newImages.map((img) => (
                  <div
                    key={img.id}
                    className="relative overflow-hidden rounded-lg border border-accent/40 bg-surface-subtle"
                  >
                    <div className="aspect-square w-full">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={img.previewUrl}
                        alt="New upload preview"
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={editBusy}
                      aria-label="Remove new image"
                      onClick={() => {
                        URL.revokeObjectURL(img.previewUrl);
                        editPreviewUrlsRef.current.delete(img.previewUrl);
                        setNewImages((prev) =>
                          prev.filter((item) => item.id !== img.id)
                        );
                      }}
                      className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/75 text-white hover:bg-danger"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={editFileInputRef}
                  type="file"
                  accept={ALLOWED_IMAGE_MIME_TYPES.join(",")}
                  multiple
                  className="hidden"
                  onChange={handleSelectEditImages}
                />
                <Button
                  type="button"
                  tone="outline"
                  size="sm"
                  disabled={
                    editBusy ||
                    keptEditMedia.length + newImages.length >= MAX_POST_IMAGES
                  }
                  onClick={() => editFileInputRef.current?.click()}
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  Add photos
                </Button>

                <SelectField
                  aria-label="Edit post category"
                  value={editCategory}
                  onChange={(e) =>
                    setEditCategory(e.target.value as PostCategoryEnum)
                  }
                  disabled={editBusy}
                  className="h-8 w-auto py-1 pr-7 text-xs"
                >
                  {POST_CATEGORY_VALUES.map((value) => (
                    <option key={value} value={value}>
                      {POST_CATEGORY_LABELS[value]}
                    </option>
                  ))}
                </SelectField>

                <SelectField
                  aria-label="Edit post visibility"
                  value={editVisibility}
                  onChange={(e) =>
                    setEditVisibility(e.target.value as PostVisibilityEnum)
                  }
                  disabled={editBusy}
                  className="h-8 w-auto py-1 pr-7 text-xs"
                >
                  {POST_VISIBILITY_VALUES.map((value) => (
                    <option key={value} value={value}>
                      {POST_VISIBILITY_LABELS[value]}
                    </option>
                  ))}
                </SelectField>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  tone="ghost"
                  size="sm"
                  disabled={editBusy}
                  onClick={cancelEdit}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={editBusy}>
                  {editBusy ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    "Save changes"
                  )}
                </Button>
              </div>
            </div>
          </form>
        ) : (
          <>
            {currentPost.body ? (
              <div className="whitespace-pre-line break-words text-sm leading-relaxed text-ink">
                {renderFormattedBody(currentPost.body)}
              </div>
            ) : null}

            {currentPost.media.length > 0 ? (
              <PostMediaCarousel
                media={currentPost.media}
                authorName={currentPost.author.fullName}
              />
            ) : null}
          </>
        )}

        {/* Inline Feedback */}
        {actionError ? (
          <p role="alert" className="text-xs font-medium text-danger">
            {actionError}
          </p>
        ) : null}
        {actionNotice ? (
          <p role="status" className="text-xs font-medium text-success">
            {actionNotice}
          </p>
        ) : null}

        {/* Engagement Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-border pt-2.5">
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={likeBusy}
              onClick={handleToggleLike}
              aria-pressed={liked}
              aria-label={liked ? "Unlike post" : "Like post"}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors focus-ring",
                liked
                  ? "bg-danger/10 text-danger hover:bg-danger/15"
                  : "text-ink-muted hover:bg-surface-subtle hover:text-ink"
              )}
            >
              <Heart className={cn("h-4 w-4", liked && "fill-current")} />
              <span className="font-mono">
                {formatCompactNumber(likesCount)}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowComments((prev) => !prev)}
              aria-expanded={showComments}
              aria-label="Toggle comments"
              className={cn(
                "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors focus-ring",
                showComments
                  ? "bg-accent-soft text-accent"
                  : "text-ink-muted hover:bg-surface-subtle hover:text-ink"
              )}
            >
              <MessageSquare className="h-4 w-4" />
              <span className="font-mono">
                {formatCompactNumber(commentsCount)}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={saveBusy}
              onClick={handleToggleSave}
              aria-pressed={saved}
              aria-label={saved ? "Unsave post" : "Save post"}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors focus-ring",
                saved
                  ? "bg-accent-soft text-accent"
                  : "text-ink-muted hover:bg-surface-subtle hover:text-ink"
              )}
            >
              <Bookmark className={cn("h-4 w-4", saved && "fill-current")} />
              <span className="hidden sm:inline">
                {saved ? "Saved" : "Save"}
              </span>
            </button>
          </div>
        </div>

        {/* Comments Drawer */}
        {showComments ? (
          <PostComments
            postId={currentPost.id}
            viewerId={viewerId}
            initialComments={initialComments}
            initialHasMore={initialCommentsHasMore}
            initialNextCursor={initialCommentsNextCursor}
            autoLoad={initialComments === undefined}
            onCommentsCountChange={(nextCount) => setCommentsCount(nextCount)}
          />
        ) : null}
      </PanelBody>

      <ReportDialog
        open={reportOpen}
        onOpenChange={setReportOpen}
        targetType="post"
        targetId={currentPost.id}
      />
      </Panel>
    </article>
  );
}
