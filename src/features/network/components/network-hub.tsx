"use client";

import * as React from "react";
import {
  AlertTriangle,
  Compass,
  Loader2,
  Search,
  UserCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TextField } from "@/components/ui/fields";
import {
  Panel,
  PanelBody,
  PanelHeader,
  PanelSubtitle,
  PanelTitle,
  PillBadge,
} from "@/components/ui/surface";
import {
  loadMoreFollowListAction,
  loadMoreSuggestionsAction,
} from "../actions";
import type { FounderCardItem, NetworkSnapshot } from "../types";
import { FounderPersonCard } from "./founder-person-card";

interface NetworkHubProps {
  viewerId: string;
  snapshot: NetworkSnapshot;
  defaultTab?: string;
}

function matchesFilter(item: FounderCardItem, query: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  return (
    item.fullName.toLowerCase().includes(q) ||
    item.username.toLowerCase().includes(q) ||
    (item.headline?.toLowerCase().includes(q) ?? false) ||
    (item.location?.toLowerCase().includes(q) ?? false) ||
    item.industries.some((ind) => ind.toLowerCase().includes(q))
  );
}

function EmptyListState({
  icon: Icon,
  title,
  description,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
}) {
  return (
    <Panel>
      <PanelBody className="flex flex-col items-center py-12 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-subtle text-ink-subtle">
          <Icon className="h-6 w-6" />
        </div>
        <h3 className="mt-3 font-display text-base font-semibold text-ink">
          {title}
        </h3>
        <p className="mt-1 max-w-sm text-xs leading-relaxed text-ink-muted">
          {description}
        </p>
      </PanelBody>
    </Panel>
  );
}

export function NetworkHub({
  viewerId,
  snapshot,
  defaultTab = "connections",
}: NetworkHubProps) {
  const [query, setQuery] = React.useState("");
  const [followersItems, setFollowersItems] = React.useState<FounderCardItem[]>(
    snapshot.followers
  );
  const [hasMoreFollowers, setHasMoreFollowers] = React.useState(
    snapshot.followersHasMore
  );
  const [nextFollowersCursor, setNextFollowersCursor] = React.useState<
    string | null
  >(snapshot.followersNextCursor);
  const [loadingFollowers, setLoadingFollowers] = React.useState(false);
  const [followersError, setFollowersError] = React.useState<string | null>(
    null
  );

  const [followingItems, setFollowingItems] = React.useState<FounderCardItem[]>(
    snapshot.following
  );
  const [hasMoreFollowing, setHasMoreFollowing] = React.useState(
    snapshot.followingHasMore
  );
  const [nextFollowingCursor, setNextFollowingCursor] = React.useState<
    string | null
  >(snapshot.followingNextCursor);
  const [loadingFollowing, setLoadingFollowing] = React.useState(false);
  const [followingError, setFollowingError] = React.useState<string | null>(
    null
  );

  const [discovered, setDiscovered] = React.useState<FounderCardItem[]>(
    snapshot.suggestions
  );
  const [hasMoreSuggestions, setHasMoreSuggestions] = React.useState(
    snapshot.suggestionsHasMore
  );
  const [nextSuggestionsOffset, setNextSuggestionsOffset] = React.useState<
    number | null
  >(snapshot.suggestionsNextOffset);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [loadMoreError, setLoadMoreError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setFollowersItems(snapshot.followers);
    setHasMoreFollowers(snapshot.followersHasMore);
    setNextFollowersCursor(snapshot.followersNextCursor);
    setFollowersError(null);
  }, [
    snapshot.followers,
    snapshot.followersHasMore,
    snapshot.followersNextCursor,
  ]);

  React.useEffect(() => {
    setFollowingItems(snapshot.following);
    setHasMoreFollowing(snapshot.followingHasMore);
    setNextFollowingCursor(snapshot.followingNextCursor);
    setFollowingError(null);
  }, [
    snapshot.following,
    snapshot.followingHasMore,
    snapshot.followingNextCursor,
  ]);

  React.useEffect(() => {
    setDiscovered(snapshot.suggestions);
    setHasMoreSuggestions(snapshot.suggestionsHasMore);
    setNextSuggestionsOffset(snapshot.suggestionsNextOffset);
    setLoadMoreError(null);
  }, [
    snapshot.suggestions,
    snapshot.suggestionsHasMore,
    snapshot.suggestionsNextOffset,
  ]);

  async function handleLoadMoreFollowers() {
    if (!nextFollowersCursor || loadingFollowers) return;
    setLoadingFollowers(true);
    setFollowersError(null);
    const res = await loadMoreFollowListAction({
      targetProfileId: viewerId,
      list: "followers",
      cursor: nextFollowersCursor,
      limit: 24,
    });
    setLoadingFollowers(false);

    if (!res.ok) {
      setFollowersError(res.error);
      return;
    }

    setFollowersItems((prev) => {
      const seen = new Set(prev.map((item) => item.id));
      const appended = res.data.items.filter((item) => !seen.has(item.id));
      return [...prev, ...appended];
    });
    setHasMoreFollowers(res.data.hasMore);
    setNextFollowersCursor(res.data.nextCursor);
  }

  async function handleLoadMoreFollowing() {
    if (!nextFollowingCursor || loadingFollowing) return;
    setLoadingFollowing(true);
    setFollowingError(null);
    const res = await loadMoreFollowListAction({
      targetProfileId: viewerId,
      list: "following",
      cursor: nextFollowingCursor,
      limit: 24,
    });
    setLoadingFollowing(false);

    if (!res.ok) {
      setFollowingError(res.error);
      return;
    }

    setFollowingItems((prev) => {
      const seen = new Set(prev.map((item) => item.id));
      const appended = res.data.items.filter((item) => !seen.has(item.id));
      return [...prev, ...appended];
    });
    setHasMoreFollowing(res.data.hasMore);
    setNextFollowingCursor(res.data.nextCursor);
  }

  async function handleLoadMoreSuggestions() {
    if (nextSuggestionsOffset === null || loadingMore) return;
    setLoadingMore(true);
    setLoadMoreError(null);
    const res = await loadMoreSuggestionsAction({
      offset: nextSuggestionsOffset,
      limit: 12,
    });
    setLoadingMore(false);

    if (!res.ok) {
      setLoadMoreError(res.error);
      return;
    }

    setDiscovered((prev) => {
      const seen = new Set(prev.map((item) => item.id));
      const appended = res.data.items.filter((item) => !seen.has(item.id));
      return [...prev, ...appended];
    });
    setHasMoreSuggestions(res.data.hasMore);
    setNextSuggestionsOffset(res.data.nextOffset);
  }

  const connections = snapshot.connections.filter((p) => matchesFilter(p, query));
  const incoming = snapshot.incomingRequests.filter((p) =>
    matchesFilter(p, query)
  );
  const outgoing = snapshot.outgoingRequests.filter((p) =>
    matchesFilter(p, query)
  );
  const followers = followersItems.filter((p) => matchesFilter(p, query));
  const following = followingItems.filter((p) => matchesFilter(p, query));
  const suggestions = discovered.filter((p) => matchesFilter(p, query));

  const pendingCount =
    snapshot.incomingRequests.length + snapshot.outgoingRequests.length;

  return (
    <div className="space-y-6">
      <Panel>
        <PanelHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <PanelTitle className="text-2xl">Founder Network</PanelTitle>
              <PanelSubtitle>
                Manage mutual connections, invitations, followers, and discover
                entrepreneurs building in your space.
              </PanelSubtitle>
            </div>
            <div className="flex flex-wrap gap-2">
              <PillBadge tone="accent">
                {snapshot.counts.connections} Connections
              </PillBadge>
              <PillBadge>{snapshot.counts.followers} Followers</PillBadge>
              {snapshot.incomingRequests.length > 0 ? (
                <PillBadge tone="warning">
                  {snapshot.incomingRequests.length} Pending
                </PillBadge>
              ) : null}
            </div>
          </div>
        </PanelHeader>

        <PanelBody className="space-y-4">
          {!snapshot.schemaReady ? (
            <div
              role="status"
              className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning/10 p-4 text-xs text-ink"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <div className="space-y-1">
                <p className="font-semibold">
                  Database migrations not yet applied
                </p>
                <p className="text-ink-muted">
                  Apply migrations{" "}
                  <code className="font-mono">0001</code>–
                  <code className="font-mono">0006</code> in{" "}
                  <code className="font-mono">supabase/migrations/</code> to
                  activate live connections, follows, and discovery on your
                  Supabase database.
                </p>
              </div>
            </div>
          ) : null}

          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
            <TextField
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter founders by name, @handle, headline, location, or industry..."
              className="pl-10"
              aria-label="Filter network lists"
            />
          </div>
        </PanelBody>
      </Panel>

      <Tabs defaultValue={defaultTab}>
        <TabsList aria-label="Network views">
          <TabsTrigger value="connections">
            Connections ({query ? connections.length : snapshot.counts.connections})
          </TabsTrigger>
          <TabsTrigger value="requests">
            Requests ({pendingCount})
          </TabsTrigger>
          <TabsTrigger value="followers">
            Followers ({query ? followers.length : snapshot.counts.followers})
          </TabsTrigger>
          <TabsTrigger value="following">
            Following ({query ? following.length : snapshot.counts.following})
          </TabsTrigger>
          <TabsTrigger value="discover">
            Discover ({suggestions.length}
            {hasMoreSuggestions && !query ? "+" : ""})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="connections" className="space-y-3">
          {connections.length === 0 ? (
            <EmptyListState
              icon={UserCheck}
              title="No connections yet"
              description="Send connection requests to founders, operators, and advisors from the Discover tab to start building your trusted circle."
            />
          ) : (
            connections.map((person) => (
              <FounderPersonCard
                key={person.id}
                person={person}
                viewerId={viewerId}
              />
            ))
          )}
        </TabsContent>

        <TabsContent value="requests" className="space-y-6">
          <div className="space-y-3">
            <h2 className="font-display text-sm font-semibold uppercase tracking-wider text-ink-muted">
              Incoming Requests ({incoming.length})
            </h2>
            {incoming.length === 0 ? (
              <EmptyListState
                icon={UserPlus}
                title="No pending invitations"
                description="When another founder requests to connect with you, you can review their note and accept or decline here."
              />
            ) : (
              incoming.map((person) => (
                <FounderPersonCard
                  key={person.id}
                  person={person}
                  viewerId={viewerId}
                />
              ))
            )}
          </div>

          <div className="space-y-3">
            <h2 className="font-display text-sm font-semibold uppercase tracking-wider text-ink-muted">
              Sent Requests ({outgoing.length})
            </h2>
            {outgoing.length === 0 ? (
              <p className="rounded-2xl border border-border bg-surface-elevated p-5 text-xs text-ink-muted">
                You have no outgoing pending connection requests.
              </p>
            ) : (
              outgoing.map((person) => (
                <FounderPersonCard
                  key={person.id}
                  person={person}
                  viewerId={viewerId}
                />
              ))
            )}
          </div>
        </TabsContent>

        <TabsContent value="followers" className="space-y-3">
          {followers.length === 0 ? (
            <EmptyListState
              icon={Users}
              title="No followers yet"
              description="Founders who follow your public profile will appear here."
            />
          ) : (
            followers.map((person) => (
              <FounderPersonCard
                key={person.id}
                person={person}
                viewerId={viewerId}
              />
            ))
          )}
          {followersError ? (
            <p role="alert" className="text-center text-xs font-medium text-danger">
              {followersError}
            </p>
          ) : null}
          {hasMoreFollowers && nextFollowersCursor ? (
            <div className="flex justify-center pt-2">
              <Button
                type="button"
                tone="outline"
                size="sm"
                disabled={loadingFollowers}
                onClick={handleLoadMoreFollowers}
              >
                {loadingFollowers ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading followers...
                  </>
                ) : (
                  "Load more followers"
                )}
              </Button>
            </div>
          ) : null}
        </TabsContent>

        <TabsContent value="following" className="space-y-3">
          {following.length === 0 ? (
            <EmptyListState
              icon={Users}
              title="Not following anyone yet"
              description="Follow founders and builders in the Discover tab to keep track of their work and updates."
            />
          ) : (
            following.map((person) => (
              <FounderPersonCard
                key={person.id}
                person={person}
                viewerId={viewerId}
              />
            ))
          )}
          {followingError ? (
            <p role="alert" className="text-center text-xs font-medium text-danger">
              {followingError}
            </p>
          ) : null}
          {hasMoreFollowing && nextFollowingCursor ? (
            <div className="flex justify-center pt-2">
              <Button
                type="button"
                tone="outline"
                size="sm"
                disabled={loadingFollowing}
                onClick={handleLoadMoreFollowing}
              >
                {loadingFollowing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading following...
                  </>
                ) : (
                  "Load more following"
                )}
              </Button>
            </div>
          ) : null}
        </TabsContent>

        <TabsContent value="discover" className="space-y-3">
          {suggestions.length === 0 ? (
            <EmptyListState
              icon={Compass}
              title="No new suggestions right now"
              description="As more founders complete onboarding on The Founders, tailored people in your industries will appear here."
            />
          ) : (
            suggestions.map((person) => (
              <FounderPersonCard
                key={person.id}
                person={person}
                viewerId={viewerId}
              />
            ))
          )}
          {loadMoreError ? (
            <p role="alert" className="text-center text-xs font-medium text-danger">
              {loadMoreError}
            </p>
          ) : null}
          {hasMoreSuggestions && nextSuggestionsOffset !== null ? (
            <div className="flex justify-center pt-2">
              <Button
                type="button"
                tone="outline"
                size="sm"
                disabled={loadingMore}
                onClick={handleLoadMoreSuggestions}
              >
                {loadingMore ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading founders...
                  </>
                ) : (
                  "Load more founders"
                )}
              </Button>
            </div>
          ) : null}
        </TabsContent>
      </Tabs>
    </div>
  );
}
