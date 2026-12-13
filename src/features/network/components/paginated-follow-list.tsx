"use client";

import * as React from "react";
import { Loader2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel, PanelBody } from "@/components/ui/surface";
import { loadMoreFollowListAction } from "../actions";
import type { FollowListKind, FounderCardItem } from "../types";
import { FounderPersonCard } from "./founder-person-card";

interface PaginatedFollowListProps {
  targetProfileId: string;
  list: FollowListKind;
  viewerId: string | null;
  initialItems: FounderCardItem[];
  initialHasMore: boolean;
  initialNextCursor: string | null;
  emptyTitle: string;
  emptyDescription: string;
  compact?: boolean;
}

export function PaginatedFollowList({
  targetProfileId,
  list,
  viewerId,
  initialItems,
  initialHasMore,
  initialNextCursor,
  emptyTitle,
  emptyDescription,
  compact = true,
}: PaginatedFollowListProps) {
  const [items, setItems] = React.useState<FounderCardItem[]>(initialItems);
  const [hasMore, setHasMore] = React.useState(initialHasMore);
  const [nextCursor, setNextCursor] = React.useState<string | null>(
    initialNextCursor
  );
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setItems(initialItems);
    setHasMore(initialHasMore);
    setNextCursor(initialNextCursor);
    setError(null);
  }, [initialItems, initialHasMore, initialNextCursor]);

  async function handleLoadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    const res = await loadMoreFollowListAction({
      targetProfileId,
      list,
      cursor: nextCursor,
      limit: 24,
    });
    setLoadingMore(false);

    if (!res.ok) {
      setError(res.error);
      return;
    }

    setItems((prev) => {
      const seen = new Set(prev.map((person) => person.id));
      const appended = res.data.items.filter((person) => !seen.has(person.id));
      return [...prev, ...appended];
    });
    setHasMore(res.data.hasMore);
    setNextCursor(res.data.nextCursor);
  }

  if (items.length === 0) {
    return (
      <Panel>
        <PanelBody className="flex flex-col items-center py-12 text-center">
          <Users className="h-8 w-8 text-ink-subtle" />
          <h3 className="mt-3 font-display text-base font-semibold text-ink">
            {emptyTitle}
          </h3>
          <p className="mt-1 max-w-sm text-xs text-ink-muted">
            {emptyDescription}
          </p>
        </PanelBody>
      </Panel>
    );
  }

  return (
    <div className="space-y-3">
      {items.map((person) => (
        <FounderPersonCard
          key={person.id}
          person={person}
          viewerId={viewerId}
          compact={compact}
        />
      ))}
      {error ? (
        <p role="alert" className="text-center text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}
      {hasMore && nextCursor ? (
        <div className="flex justify-center pt-2">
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
                Loading...
              </>
            ) : list === "followers" ? (
              "Load more followers"
            ) : (
              "Load more following"
            )}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
