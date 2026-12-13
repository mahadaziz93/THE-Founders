"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Bookmark,
  Compass,
  FileText,
  Loader2,
  RefreshCw,
  Sparkles,
  Users,
} from "lucide-react";
import type { PostCategoryEnum } from "@/types/database.types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Panel, PanelBody } from "@/components/ui/surface";
import {
  loadMoreFeedAction,
  loadMoreProfilePostsAction,
  loadMoreSavedPostsAction,
} from "../actions";
import { POST_CATEGORY_VALUES } from "../schemas";
import {
  POST_CATEGORY_LABELS,
  type FeedMode,
  type FeedPageResult,
  type PostCardItem,
} from "../types";
import { PostCard } from "./post-card";
import { PostComposer } from "./post-composer";

export function PostCardSkeleton() {
  return (
    <Panel>
      <PanelBody className="space-y-4">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 animate-pulse rounded-full bg-surface-subtle" />
          <div className="flex-1 space-y-2">
            <div className="h-3.5 w-40 animate-pulse rounded bg-surface-subtle" />
            <div className="h-3 w-56 animate-pulse rounded bg-surface-subtle" />
          </div>
        </div>
        <div className="space-y-2">
          <div className="h-3.5 w-full animate-pulse rounded bg-surface-subtle" />
          <div className="h-3.5 w-5/6 animate-pulse rounded bg-surface-subtle" />
          <div className="h-3.5 w-2/3 animate-pulse rounded bg-surface-subtle" />
        </div>
        <div className="flex gap-4 border-t border-border pt-3">
          <div className="h-6 w-14 animate-pulse rounded-lg bg-surface-subtle" />
          <div className="h-6 w-14 animate-pulse rounded-lg bg-surface-subtle" />
        </div>
      </PanelBody>
    </Panel>
  );
}

interface FeedStreamProps {
  mode: "home" | "profile" | "saved";
  viewerId: string | null;
  authorId?: string;
  authorUsername?: string;
  isOwnProfile?: boolean;
  composerAuthor?: {
    fullName: string;
    avatarUrl: string | null;
  } | null;
  initialFeed: FeedPageResult;
}

export function FeedStream({
  mode,
  viewerId,
  authorId,
  authorUsername,
  isOwnProfile = false,
  composerAuthor = null,
  initialFeed,
}: FeedStreamProps) {
  const [feedMode, setFeedMode] = React.useState<FeedMode>("for_you");
  const [selectedCategory, setSelectedCategory] =
    React.useState<PostCategoryEnum | null>(null);
  const [items, setItems] = React.useState<PostCardItem[]>(initialFeed.items);
  const [hasMore, setHasMore] = React.useState(initialFeed.hasMore);
  const [nextCursor, setNextCursor] = React.useState<string | null>(
    initialFeed.nextCursor
  );
  const [switching, setSwitching] = React.useState(false);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const schemaReady = initialFeed.schemaReady;
  const activeFetchRef = React.useRef(0);

  async function refreshHomeFeed(
    nextMode: FeedMode,
    nextCategory: PostCategoryEnum | null
  ) {
    if (!schemaReady) return;
    const reqId = ++activeFetchRef.current;
    setSwitching(true);
    setError(null);

    try {
      const res = await loadMoreFeedAction({
        mode: nextMode,
        category: nextCategory,
        limit: 15,
      });

      if (reqId !== activeFetchRef.current) return;

      if (!res.ok) {
        setError(res.error);
        return;
      }

      setItems(res.data.items);
      setHasMore(res.data.hasMore);
      setNextCursor(res.data.nextCursor);
    } catch {
      if (reqId !== activeFetchRef.current) return;
      setError("Could not load feed updates. Please try again.");
    } finally {
      if (reqId === activeFetchRef.current) {
        setSwitching(false);
      }
    }
  }

  function handleSwitchMode(nextMode: FeedMode) {
    if (nextMode === feedMode) return;
    setFeedMode(nextMode);
    void refreshHomeFeed(nextMode, selectedCategory);
  }

  function handleSelectCategory(nextCategory: PostCategoryEnum | null) {
    if (nextCategory === selectedCategory) return;
    setSelectedCategory(nextCategory);
    void refreshHomeFeed(feedMode, nextCategory);
  }

  async function handleLoadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setError(null);

    try {
      let res;
      if (mode === "home") {
        res = await loadMoreFeedAction({
          mode: feedMode,
          category: selectedCategory,
          cursor: nextCursor,
          limit: 15,
        });
      } else if (mode === "profile" && authorId) {
        res = await loadMoreProfilePostsAction({
          authorId,
          cursor: nextCursor,
          limit: 15,
        });
      } else if (mode === "saved") {
        res = await loadMoreSavedPostsAction({
          cursor: nextCursor,
          limit: 15,
        });
      } else {
        return;
      }

      if (!res.ok) {
        setError(res.error);
        return;
      }

      setItems((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const appended = res.data.items.filter((p) => !seen.has(p.id));
        return [...prev, ...appended];
      });
      setHasMore(res.data.hasMore);
      setNextCursor(res.data.nextCursor);
    } catch {
      setError("Network error while loading more posts.");
    } finally {
      setLoadingMore(false);
    }
  }

  function handlePostCreated(post: PostCardItem) {
    if (
      mode === "home" &&
      selectedCategory !== null &&
      selectedCategory !== post.category
    ) {
      setSelectedCategory(null);
    }
    setItems((prev) => [post, ...prev.filter((item) => item.id !== post.id)]);
  }

  function handlePostUpdated(updated: PostCardItem) {
    setItems((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item))
    );
  }

  function handlePostDeleted(postId: string) {
    setItems((prev) => prev.filter((item) => item.id !== postId));
  }

  function handlePostUnsaved(postId: string) {
    if (mode === "saved") {
      setItems((prev) => prev.filter((item) => item.id !== postId));
    }
  }

  const showComposer =
    Boolean(composerAuthor) &&
    (mode === "home" || (mode === "profile" && isOwnProfile));

  return (
    <div className="space-y-4">
      {!schemaReady ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning/10 p-4 text-xs text-ink"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <div className="space-y-1">
            <p className="font-semibold">
              Phase 3 database migrations pending deployment
            </p>
            <p className="text-ink-muted">
              Apply prepared migrations <code className="font-mono">0008</code>–
              <code className="font-mono">0010</code> in{" "}
              <code className="font-mono">supabase/migrations/</code> to enable
              founder posts, private photo carousels, likes, comments, saved
              posts, and content reporting.
            </p>
          </div>
        </div>
      ) : null}

      {showComposer && composerAuthor ? (
        <PostComposer
          authorName={composerAuthor.fullName}
          authorAvatarUrl={composerAuthor.avatarUrl}
          disabled={!schemaReady}
          onPostCreated={handlePostCreated}
        />
      ) : null}

      {/* Home Feed Controls: For You / Following + Category Pills */}
      {mode === "home" ? (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Feed view"
              className="inline-flex rounded-xl border border-border bg-surface-elevated p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={feedMode === "for_you"}
                onClick={() => handleSwitchMode("for_you")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors",
                  feedMode === "for_you"
                    ? "bg-accent text-accent-foreground shadow-xs"
                    : "text-ink-muted hover:text-ink"
                )}
              >
                <Sparkles className="h-3.5 w-3.5" />
                For You
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={feedMode === "following"}
                onClick={() => handleSwitchMode("following")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors",
                  feedMode === "following"
                    ? "bg-accent text-accent-foreground shadow-xs"
                    : "text-ink-muted hover:text-ink"
                )}
              >
                <Users className="h-3.5 w-3.5" />
                Following
              </button>
            </div>

            <Button
              type="button"
              tone="ghost"
              size="sm"
              disabled={switching || !schemaReady}
              onClick={() => void refreshHomeFeed(feedMode, selectedCategory)}
            >
              <RefreshCw
                className={cn("h-3.5 w-3.5", switching && "animate-spin")}
              />
              Refresh
            </Button>
          </div>

          <div
            aria-label="Filter posts by category"
            className="flex items-center gap-1.5 overflow-x-auto pb-1"
          >
            <button
              type="button"
              onClick={() => handleSelectCategory(null)}
              className={cn(
                "shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                selectedCategory === null
                  ? "border-accent bg-accent-soft text-accent"
                  : "border-border bg-surface-elevated text-ink-muted hover:text-ink"
              )}
            >
              All topics
            </button>
            {POST_CATEGORY_VALUES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => handleSelectCategory(cat)}
                className={cn(
                  "shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  selectedCategory === cat
                    ? "border-accent bg-accent-soft text-accent"
                    : "border-border bg-surface-elevated text-ink-muted hover:text-ink"
                )}
              >
                {POST_CATEGORY_LABELS[cat]}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* Error State */}
      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-xs text-ink"
        >
          <span className="font-medium text-danger">{error}</span>
          {mode === "home" ? (
            <Button
              type="button"
              tone="outline"
              size="sm"
              onClick={() => void refreshHomeFeed(feedMode, selectedCategory)}
            >
              Try again
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* Stream Body */}
      {switching ? (
        <div className="space-y-4">
          <PostCardSkeleton />
          <PostCardSkeleton />
        </div>
      ) : items.length === 0 ? (
        <Panel>
          <PanelBody className="flex flex-col items-center py-12 text-center">
            {mode === "saved" ? (
              <>
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-subtle text-ink-subtle">
                  <Bookmark className="h-6 w-6" />
                </div>
                <h3 className="mt-3 font-display text-base font-semibold text-ink">
                  No saved posts yet
                </h3>
                <p className="mt-1 max-w-sm text-xs text-ink-muted">
                  Bookmark founder insights, fundraising lessons, or product
                  launches from your feed to revisit them privately here.
                </p>
                <Button asChild tone="outline" size="sm" className="mt-4">
                  <Link href="/feed">Browse feed</Link>
                </Button>
              </>
            ) : mode === "profile" ? (
              <>
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-subtle text-ink-subtle">
                  <FileText className="h-6 w-6" />
                </div>
                <h3 className="mt-3 font-display text-base font-semibold text-ink">
                  {isOwnProfile
                    ? "Share your first founder update"
                    : "No posts to display"}
                </h3>
                <p className="mt-1 max-w-sm text-xs text-ink-muted">
                  {isOwnProfile
                    ? "Use the composer above to publish a milestone, build-in-public update, or photo carousel."
                    : `When @${authorUsername ?? "this founder"} publishes visible posts, they will appear here.`}
                </p>
              </>
            ) : feedMode === "following" ? (
              <>
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-subtle text-ink-subtle">
                  <Compass className="h-6 w-6" />
                </div>
                <h3 className="mt-3 font-display text-base font-semibold text-ink">
                  Your Following feed is quiet
                </h3>
                <p className="mt-1 max-w-sm text-xs text-ink-muted">
                  {selectedCategory
                    ? `No posts in ${POST_CATEGORY_LABELS[selectedCategory]} from founders you follow yet.`
                    : "Follow or connect with more founders to see their latest build-in-public updates and launches here."}
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  {selectedCategory ? (
                    <Button
                      type="button"
                      tone="outline"
                      size="sm"
                      onClick={() => handleSelectCategory(null)}
                    >
                      Show all topics
                    </Button>
                  ) : null}
                  <Button asChild size="sm">
                    <Link href="/network?tab=discover">Discover founders</Link>
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-subtle text-ink-subtle">
                  <Sparkles className="h-6 w-6" />
                </div>
                <h3 className="mt-3 font-display text-base font-semibold text-ink">
                  {selectedCategory
                    ? `No ${POST_CATEGORY_LABELS[selectedCategory]} posts yet`
                    : "The founder feed is ready for your first post"}
                </h3>
                <p className="mt-1 max-w-sm text-xs text-ink-muted">
                  {selectedCategory
                    ? "Switch back to All topics or publish the first update in this category."
                    : "Share a milestone, ask a founder question, or post photos from what you are building."}
                </p>
                {selectedCategory ? (
                  <Button
                    type="button"
                    tone="outline"
                    size="sm"
                    className="mt-4"
                    onClick={() => handleSelectCategory(null)}
                  >
                    View all topics
                  </Button>
                ) : null}
              </>
            )}
          </PanelBody>
        </Panel>
      ) : (
        <div className="space-y-4">
          {items.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              viewerId={viewerId}
              onUpdated={handlePostUpdated}
              onDeleted={handlePostDeleted}
              onUnsaved={handlePostUnsaved}
            />
          ))}

          {hasMore && nextCursor ? (
            <div className="flex justify-center pt-1">
              <Button
                type="button"
                tone="outline"
                size="sm"
                disabled={loadingMore}
                onClick={handleLoadMore}
              >
                {loadingMore ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading more posts...
                  </>
                ) : (
                  "Load more posts"
                )}
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
