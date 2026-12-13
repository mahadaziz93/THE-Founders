"use client";

import * as React from "react";
import Link from "next/link";
import {
  BadgeCheck,
  CornerDownRight,
  Flag,
  Loader2,
  MessageSquare,
  Pencil,
  Send,
  Trash2,
} from "lucide-react";
import { UserAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { FieldError, TextAreaField } from "@/components/ui/fields";
import {
  createCommentAction,
  deleteCommentAction,
  loadMoreCommentsAction,
  updateCommentAction,
} from "../actions";
import type { PostCommentItem } from "../types";
import { ReportDialog } from "./report-dialog";

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return `${diffHrs}h`;
  const diffDays = Math.floor(diffHrs / 24);
  if (diffDays < 7) return `${diffDays}d`;
  return date.toLocaleDateString();
}

interface PostCommentsProps {
  postId: string;
  viewerId: string | null;
  initialComments?: PostCommentItem[];
  initialHasMore?: boolean;
  initialNextCursor?: string | null;
  autoLoad?: boolean;
  onCommentsCountChange?: (nextCount: number) => void;
}

export function PostComments({
  postId,
  viewerId,
  initialComments,
  initialHasMore = false,
  initialNextCursor = null,
  autoLoad = true,
  onCommentsCountChange,
}: PostCommentsProps) {
  const [comments, setComments] = React.useState<PostCommentItem[]>(
    initialComments ?? []
  );
  const [loaded, setLoaded] = React.useState(initialComments !== undefined);
  const [loading, setLoading] = React.useState(false);
  const [hasMore, setHasMore] = React.useState(initialHasMore);
  const [nextCursor, setNextCursor] = React.useState<string | null>(
    initialNextCursor
  );
  const [error, setError] = React.useState<string | null>(null);

  // Composer state
  const [newComment, setNewComment] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [fieldError, setFieldError] = React.useState<string | null>(null);

  // Reply state
  const [replyingToId, setReplyingToId] = React.useState<string | null>(null);
  const [replyBody, setReplyBody] = React.useState("");
  const [replyBusy, setReplyBusy] = React.useState(false);

  // Edit state
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editBody, setEditBody] = React.useState("");
  const [editBusy, setEditBusy] = React.useState(false);

  // Delete / Report state
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [reportTargetId, setReportTargetId] = React.useState<string | null>(
    null
  );

  React.useEffect(() => {
    if (loaded || !autoLoad) return;
    let active = true;
    async function loadInitial() {
      setLoading(true);
      setError(null);
      try {
        const res = await loadMoreCommentsAction({
          postId,
          cursor: null,
          limit: 15,
        });
        if (!active) return;
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setComments(res.data.items);
        setHasMore(res.data.hasMore);
        setNextCursor(res.data.nextCursor);
        setLoaded(true);
      } catch {
        if (active) setError("Could not load comments.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadInitial();
    return () => {
      active = false;
    };
  }, [postId, loaded, autoLoad]);

  async function handleLoadMore() {
    if (!nextCursor || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await loadMoreCommentsAction({
        postId,
        cursor: nextCursor,
        limit: 15,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setComments((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        const appended = res.data.items.filter((c) => !seen.has(c.id));
        return [...prev, ...appended];
      });
      setHasMore(res.data.hasMore);
      setNextCursor(res.data.nextCursor);
    } catch {
      setError("Could not load more comments.");
    } finally {
      setLoading(false);
    }
  }

  async function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    if (!viewerId || submitting) return;
    setSubmitting(true);
    setError(null);
    setFieldError(null);
    try {
      const res = await createCommentAction({
        postId,
        parentCommentId: null,
        body: newComment,
      });
      if (!res.ok) {
        setFieldError(res.fieldErrors?.body?.[0] ?? res.error);
        return;
      }
      setNewComment("");
      setComments((prev) => [...prev, res.data.comment]);
      setLoaded(true);
      onCommentsCountChange?.(res.data.commentsCount);
    } catch {
      setError("Network error while posting comment.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAddReply(parentId: string, e: React.FormEvent) {
    e.preventDefault();
    if (!viewerId || replyBusy) return;
    setReplyBusy(true);
    setError(null);
    try {
      const res = await createCommentAction({
        postId,
        parentCommentId: parentId,
        body: replyBody,
      });
      if (!res.ok) {
        setError(res.fieldErrors?.body?.[0] ?? res.error);
        return;
      }
      setReplyBody("");
      setReplyingToId(null);
      setComments((prev) =>
        prev.map((c) =>
          c.id === parentId
            ? { ...c, replies: [...c.replies, res.data.comment] }
            : c
        )
      );
      onCommentsCountChange?.(res.data.commentsCount);
    } catch {
      setError("Network error while posting reply.");
    } finally {
      setReplyBusy(false);
    }
  }

  async function handleSaveEdit(
    commentId: string,
    parentId: string | null,
    e: React.FormEvent
  ) {
    e.preventDefault();
    if (editBusy) return;
    setEditBusy(true);
    setError(null);
    try {
      const res = await updateCommentAction({ commentId, body: editBody });
      if (!res.ok) {
        setError(res.fieldErrors?.body?.[0] ?? res.error);
        return;
      }
      setComments((prev) =>
        prev.map((c) => {
          if (parentId === null && c.id === commentId) {
            return { ...c, body: res.data.body, editedAt: res.data.editedAt };
          }
          if (parentId !== null && c.id === parentId) {
            return {
              ...c,
              replies: c.replies.map((r) =>
                r.id === commentId
                  ? { ...r, body: res.data.body, editedAt: res.data.editedAt }
                  : r
              ),
            };
          }
          return c;
        })
      );
      setEditingId(null);
      setEditBody("");
    } catch {
      setError("Network error while updating comment.");
    } finally {
      setEditBusy(false);
    }
  }

  async function handleDelete(commentId: string, parentId: string | null) {
    if (!window.confirm("Delete this comment?")) return;
    setDeletingId(commentId);
    setError(null);
    try {
      const res = await deleteCommentAction(commentId, postId);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setComments((prev) =>
        parentId === null
          ? prev.filter((c) => c.id !== commentId)
          : prev.map((c) =>
              c.id === parentId
                ? { ...c, replies: c.replies.filter((r) => r.id !== commentId) }
                : c
            )
      );
      if (res.data.commentsCount !== null) {
        onCommentsCountChange?.(res.data.commentsCount);
      }
    } catch {
      setError("Network error while deleting comment.");
    } finally {
      setDeletingId(null);
    }
  }

  function renderCommentRow(comment: PostCommentItem, isReply: boolean) {
    const isEditing = editingId === comment.id;

    return (
      <div key={comment.id} className={isReply ? "pl-8" : ""}>
        <div className="flex items-start gap-2.5 rounded-xl bg-surface p-3">
          <Link href={`/u/${comment.author.username}`} className="shrink-0">
            <UserAvatar
              src={comment.author.avatarUrl}
              name={comment.author.fullName}
              size="sm"
            />
          </Link>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <Link
                  href={`/u/${comment.author.username}`}
                  className="font-semibold text-ink hover:text-accent hover:underline"
                >
                  {comment.author.fullName}
                </Link>
                {comment.author.isVerified ? (
                  <BadgeCheck className="h-3.5 w-3.5 text-accent" />
                ) : null}
                <span className="text-ink-subtle">
                  @{comment.author.username} ·{" "}
                  {formatShortTime(comment.createdAt)}
                  {comment.editedAt ? " · Edited" : ""}
                </span>
              </div>

              {viewerId ? (
                <div className="flex items-center gap-1">
                  {comment.isAuthor ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(comment.id);
                          setEditBody(comment.body);
                        }}
                        aria-label="Edit comment"
                        className="rounded-md p-1 text-ink-subtle hover:bg-surface-subtle hover:text-ink"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={deletingId === comment.id}
                        onClick={() =>
                          handleDelete(comment.id, comment.parentCommentId)
                        }
                        aria-label="Delete comment"
                        className="rounded-md p-1 text-ink-subtle hover:bg-danger/10 hover:text-danger"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setReportTargetId(comment.id)}
                      aria-label="Report comment"
                      title="Report comment"
                      className="rounded-md p-1 text-ink-subtle hover:bg-surface-subtle hover:text-danger"
                    >
                      <Flag className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ) : null}
            </div>

            {isEditing ? (
              <form
                onSubmit={(e) =>
                  handleSaveEdit(comment.id, comment.parentCommentId, e)
                }
                className="space-y-2 pt-1"
              >
                <TextAreaField
                  value={editBody}
                  maxLength={1500}
                  onChange={(e) => setEditBody(e.target.value)}
                  className="min-h-[68px] text-xs"
                />
                <div className="flex justify-end gap-1.5">
                  <Button
                    type="button"
                    tone="ghost"
                    size="sm"
                    onClick={() => {
                      setEditingId(null);
                      setEditBody("");
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={editBusy || !editBody.trim()}
                  >
                    {editBusy ? "Saving..." : "Save"}
                  </Button>
                </div>
              </form>
            ) : (
              <p className="whitespace-pre-line break-words text-xs leading-relaxed text-ink">
                {comment.body}
              </p>
            )}

            {!isReply && viewerId && !isEditing ? (
              <div className="pt-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setReplyingToId((prev) =>
                      prev === comment.id ? null : comment.id
                    );
                    setReplyBody("");
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted hover:text-accent"
                >
                  <CornerDownRight className="h-3 w-3" />
                  Reply
                </button>
              </div>
            ) : null}
          </div>
        </div>

        {/* 1-level replies */}
        {!isReply && comment.replies.length > 0 ? (
          <div className="mt-2 space-y-2">
            {comment.replies.map((reply) => renderCommentRow(reply, true))}
          </div>
        ) : null}

        {/* Inline reply form */}
        {!isReply && replyingToId === comment.id ? (
          <form
            onSubmit={(e) => handleAddReply(comment.id, e)}
            className="mt-2 flex items-start gap-2 pl-8"
          >
            <TextAreaField
              value={replyBody}
              maxLength={1500}
              onChange={(e) => setReplyBody(e.target.value)}
              placeholder={`Reply to ${comment.author.fullName}...`}
              className="min-h-[60px] flex-1 text-xs"
            />
            <div className="flex flex-col gap-1">
              <Button
                type="submit"
                size="sm"
                disabled={replyBusy || !replyBody.trim()}
              >
                {replyBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
              </Button>
              <Button
                type="button"
                tone="ghost"
                size="sm"
                onClick={() => setReplyingToId(null)}
              >
                Cancel
              </Button>
            </div>
          </form>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-3 border-t border-border pt-3">
      {viewerId ? (
        <form onSubmit={handleAddComment} className="space-y-1.5" noValidate>
          <div className="flex items-start gap-2">
            <TextAreaField
              value={newComment}
              maxLength={1500}
              disabled={submitting}
              onChange={(e) => setNewComment(e.target.value)}
              placeholder="Add a thoughtful founder comment..."
              aria-label="Add a comment"
              className="min-h-[64px] flex-1 text-xs"
            />
            <Button
              type="submit"
              size="sm"
              disabled={submitting || !newComment.trim()}
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              <span>Post</span>
            </Button>
          </div>
          <FieldError message={fieldError} />
        </form>
      ) : (
        <p className="text-xs text-ink-muted">
          <Link href="/login" className="font-medium text-accent hover:underline">
            Sign in
          </Link>{" "}
          to join the conversation.
        </p>
      )}

      {error ? (
        <p role="alert" className="text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}

      {loading && comments.length === 0 ? (
        <div className="space-y-2 py-2">
          <div className="h-14 animate-pulse rounded-xl bg-surface-subtle" />
          <div className="h-14 animate-pulse rounded-xl bg-surface-subtle" />
        </div>
      ) : comments.length === 0 ? (
        <div className="flex items-center gap-2 py-2 text-xs text-ink-muted">
          <MessageSquare className="h-4 w-4 text-ink-subtle" />
          <span>No comments yet. Start the discussion.</span>
        </div>
      ) : (
        <div className="space-y-2.5">
          {comments.map((c) => renderCommentRow(c, false))}
        </div>
      )}

      {hasMore && nextCursor ? (
        <div className="flex justify-center pt-1">
          <Button
            type="button"
            tone="outline"
            size="sm"
            disabled={loading}
            onClick={handleLoadMore}
          >
            {loading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Loading comments...
              </>
            ) : (
              "Load more comments"
            )}
          </Button>
        </div>
      ) : null}

      {reportTargetId ? (
        <ReportDialog
          open={Boolean(reportTargetId)}
          onOpenChange={(open) => {
            if (!open) setReportTargetId(null);
          }}
          targetType="comment"
          targetId={reportTargetId}
        />
      ) : null}
    </div>
  );
}
