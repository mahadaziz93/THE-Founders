"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  FolderLock,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { SelectField, TextField } from "@/components/ui/fields";
import {
  Panel,
  PanelBody,
  PanelHeader,
  PanelSubtitle,
  PanelTitle,
  PillBadge,
} from "@/components/ui/surface";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { StartupStageEnum } from "@/types/database.types";
import {
  discoverPitchesAction,
  loadMoreSharedPitchesAction,
  withdrawPitchAccessRequestAction,
  withdrawPitchInterestAction,
} from "../actions";
import {
  ACCESS_STATUS_LABELS,
  ACCESS_STATUS_TONES,
  COMMON_PITCH_INDUSTRIES,
  formatUtcDate,
  INTEREST_STATUS_LABELS,
  INTEREST_TYPE_LABELS,
  STAGE_LABELS,
} from "../format";
import { STARTUP_STAGES } from "../schemas";
import type {
  MyPitchAccessRequestItem,
  MyPitchInterestItem,
  PitchCardItem,
  PitchesPageResult,
} from "../types";
import { PitchCard } from "./pitch-card";

interface PitchDiscoveryViewProps {
  initialDiscover: PitchesPageResult;
  initialShared: PitchesPageResult;
  initialMyRequests: MyPitchAccessRequestItem[];
  initialMyInterests: MyPitchInterestItem[];
}

function PitchListSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading pitches">
      {[0, 1, 2].map((idx) => (
        <div
          key={idx}
          className="animate-pulse rounded-2xl border border-border bg-surface-elevated p-5 shadow-card"
        >
          <div className="h-5 w-48 rounded-lg bg-surface-subtle" />
          <div className="mt-2 h-4 w-3/4 rounded-lg bg-surface-subtle" />
          <div className="mt-4 h-10 w-full rounded-lg bg-surface-subtle" />
          <div className="mt-4 flex items-center justify-between border-t border-border pt-3">
            <div className="h-8 w-36 rounded-lg bg-surface-subtle" />
            <div className="h-8 w-24 rounded-lg bg-surface-subtle" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function PitchDiscoveryView({
  initialDiscover,
  initialShared,
  initialMyRequests,
  initialMyInterests,
}: PitchDiscoveryViewProps) {
  const router = useRouter();

  // Discover state
  const [items, setItems] = React.useState<PitchCardItem[]>(
    initialDiscover.items
  );
  const [hasMore, setHasMore] = React.useState(initialDiscover.hasMore);
  const [nextCursor, setNextCursor] = React.useState<string | null>(
    initialDiscover.nextCursor
  );
  const [search, setSearch] = React.useState("");
  const [stage, setStage] = React.useState<StartupStageEnum | "">("");
  const [industry, setIndustry] = React.useState("");
  const [fundingFilter, setFundingFilter] = React.useState<
    "all" | "raising" | "not_raising"
  >("all");
  const [searching, setSearching] = React.useState(false);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [discoverError, setDiscoverError] = React.useState<string | null>(null);

  // Shared-with-me state
  const [sharedItems, setSharedItems] = React.useState<PitchCardItem[]>(
    initialShared.items
  );
  const [sharedHasMore, setSharedHasMore] = React.useState(
    initialShared.hasMore
  );
  const [sharedCursor, setSharedCursor] = React.useState<string | null>(
    initialShared.nextCursor
  );
  const [loadingMoreShared, setLoadingMoreShared] = React.useState(false);
  const [sharedError, setSharedError] = React.useState<string | null>(null);

  // My requests & inquiries state
  const [myRequests, setMyRequests] =
    React.useState<MyPitchAccessRequestItem[]>(initialMyRequests);
  const [myInterests, setMyInterests] =
    React.useState<MyPitchInterestItem[]>(initialMyInterests);
  const [withdrawingId, setWithdrawingId] = React.useState<string | null>(null);
  const [activityError, setActivityError] = React.useState<string | null>(null);

  const requestSeqRef = React.useRef(0);

  const hasActiveFilters = Boolean(
    search.trim() || stage || industry.trim() || fundingFilter !== "all"
  );

  function buildFilterPayload(cursor: string | null) {
    return {
      search: search.trim() || null,
      stage: stage || null,
      industry: industry.trim() || null,
      fundingSeeking:
        fundingFilter === "all"
          ? null
          : fundingFilter === "raising"
            ? true
            : false,
      cursor,
      limit: 15,
    };
  }

  async function runDiscoverSearch(
    override?: Partial<{
      search: string;
      stage: StartupStageEnum | "";
      industry: string;
      fundingFilter: "all" | "raising" | "not_raising";
    }>
  ) {
    const seq = ++requestSeqRef.current;
    setSearching(true);
    setDiscoverError(null);

    const nextSearch = override?.search ?? search;
    const nextStage = override?.stage ?? stage;
    const nextIndustry = override?.industry ?? industry;
    const nextFunding = override?.fundingFilter ?? fundingFilter;

    const res = await discoverPitchesAction({
      search: nextSearch.trim() || null,
      stage: nextStage || null,
      industry: nextIndustry.trim() || null,
      fundingSeeking:
        nextFunding === "all" ? null : nextFunding === "raising" ? true : false,
      cursor: null,
      limit: 15,
    });

    if (seq !== requestSeqRef.current) return;
    setSearching(false);

    if (!res.ok) {
      setDiscoverError(res.error);
      return;
    }

    setItems(res.data.items);
    setHasMore(res.data.hasMore);
    setNextCursor(res.data.nextCursor);
  }

  async function handleLoadMoreDiscover() {
    if (!nextCursor || loadingMore || searching) return;
    const seq = requestSeqRef.current;
    setLoadingMore(true);
    setDiscoverError(null);

    const res = await discoverPitchesAction(buildFilterPayload(nextCursor));
    if (seq !== requestSeqRef.current) return;
    setLoadingMore(false);

    if (!res.ok) {
      setDiscoverError(res.error);
      return;
    }

    setItems((prev) => {
      const seen = new Set(prev.map((item) => item.id));
      const appended = res.data.items.filter((item) => !seen.has(item.id));
      return [...prev, ...appended];
    });
    setHasMore(res.data.hasMore);
    setNextCursor(res.data.nextCursor);
  }

  async function handleLoadMoreShared() {
    if (!sharedCursor || loadingMoreShared) return;
    setLoadingMoreShared(true);
    setSharedError(null);

    const res = await loadMoreSharedPitchesAction({
      cursor: sharedCursor,
      limit: 20,
    });
    setLoadingMoreShared(false);

    if (!res.ok) {
      setSharedError(res.error);
      return;
    }

    setSharedItems((prev) => {
      const seen = new Set(prev.map((item) => item.id));
      const appended = res.data.items.filter((item) => !seen.has(item.id));
      return [...prev, ...appended];
    });
    setSharedHasMore(res.data.hasMore);
    setSharedCursor(res.data.nextCursor);
  }

  async function handleClearFilters() {
    setSearch("");
    setStage("");
    setIndustry("");
    setFundingFilter("all");
    await runDiscoverSearch({
      search: "",
      stage: "",
      industry: "",
      fundingFilter: "all",
    });
  }

  async function handleWithdrawAccessRequest(grantId: string) {
    if (withdrawingId) return;
    setWithdrawingId(grantId);
    setActivityError(null);
    const res = await withdrawPitchAccessRequestAction({ grantId });
    setWithdrawingId(null);

    if (!res.ok) {
      setActivityError(res.error);
      return;
    }

    setMyRequests((prev) => prev.filter((item) => item.id !== grantId));
    router.refresh();
  }

  async function handleWithdrawInterest(interestId: string) {
    if (withdrawingId) return;
    setWithdrawingId(interestId);
    setActivityError(null);
    const res = await withdrawPitchInterestAction({ interestId });
    setWithdrawingId(null);

    if (!res.ok) {
      setActivityError(res.error);
      return;
    }

    setMyInterests((prev) => prev.filter((item) => item.id !== interestId));
    router.refresh();
  }

  return (
    <div className="space-y-5">
      <Panel>
        <PanelHeader className="flex-row flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent-soft text-accent">
                <FolderLock className="h-5 w-5" />
              </span>
              <PanelTitle className="text-2xl">Pitch Vault</PanelTitle>
            </div>
            <PanelSubtitle>
              Discover vetted founder pitches, request gated deck access, and
              manage private investor data rooms.
            </PanelSubtitle>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild tone="outline" size="sm">
              <Link href="/pitches/mine">Founder Dashboard</Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/pitches/new">
                <Plus className="h-4 w-4" />
                Create Pitch
              </Link>
            </Button>
          </div>
        </PanelHeader>

        <PanelBody className="space-y-4">
          {!initialDiscover.schemaReady ? (
            <div
              role="status"
              className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning/10 p-4 text-xs text-ink"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <div className="space-y-1">
                <p className="font-semibold">
                  Phase 4 Pitch Vault migrations not yet applied
                </p>
                <p className="text-ink-muted">
                  Apply migrations{" "}
                  <code className="font-mono">0011</code>–
                  <code className="font-mono">0014</code> in{" "}
                  <code className="font-mono">supabase/migrations/</code> to
                  enable live Pitch Vault discovery and private deck storage.
                </p>
              </div>
            </div>
          ) : null}

          <Tabs defaultValue="discover">
            <TabsList>
              <TabsTrigger value="discover">Discover Pitches</TabsTrigger>
              <TabsTrigger value="shared">
                Shared With Me ({sharedItems.length})
              </TabsTrigger>
              <TabsTrigger value="activity">
                My Requests &amp; Inquiries (
                {myRequests.length + myInterests.length})
              </TabsTrigger>
            </TabsList>

            {/* Tab 1: Discover Public Active Pitches */}
            <TabsContent value="discover" className="space-y-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runDiscoverSearch();
                }}
                className="grid gap-3 rounded-xl border border-border bg-surface-subtle/50 p-3.5 sm:grid-cols-12"
              >
                <div className="relative sm:col-span-5">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
                  <TextField
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search startups, problems, or markets..."
                    aria-label="Search pitches"
                    className="pl-9"
                  />
                </div>

                <div className="sm:col-span-3">
                  <SelectField
                    aria-label="Filter by business stage"
                    value={stage}
                    onChange={(e) =>
                      setStage(e.target.value as StartupStageEnum | "")
                    }
                  >
                    <option value="">All stages</option>
                    {STARTUP_STAGES.map((item) => (
                      <option key={item} value={item}>
                        {STAGE_LABELS[item]}
                      </option>
                    ))}
                  </SelectField>
                </div>

                <div className="sm:col-span-2">
                  <TextField
                    list="discover-industry-options"
                    aria-label="Filter by industry"
                    value={industry}
                    onChange={(e) => setIndustry(e.target.value)}
                    placeholder="Industry"
                  />
                  <datalist id="discover-industry-options">
                    {COMMON_PITCH_INDUSTRIES.map((ind) => (
                      <option key={ind} value={ind} />
                    ))}
                  </datalist>
                </div>

                <div className="sm:col-span-2">
                  <SelectField
                    aria-label="Filter by funding status"
                    value={fundingFilter}
                    onChange={(e) =>
                      setFundingFilter(
                        e.target.value as "all" | "raising" | "not_raising"
                      )
                    }
                  >
                    <option value="all">Any funding</option>
                    <option value="raising">Raising</option>
                    <option value="not_raising">Not raising</option>
                  </SelectField>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 sm:col-span-12">
                  {hasActiveFilters ? (
                    <Button
                      type="button"
                      tone="ghost"
                      size="sm"
                      disabled={searching}
                      onClick={() => void handleClearFilters()}
                    >
                      <X className="h-3.5 w-3.5" />
                      Clear filters
                    </Button>
                  ) : null}
                  <Button type="submit" size="sm" disabled={searching}>
                    {searching ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                    )}
                    Apply filters
                  </Button>
                </div>
              </form>

              {discoverError ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger/30 bg-danger/10 p-4 text-sm text-danger"
                >
                  <span>{discoverError}</span>
                  <Button
                    type="button"
                    tone="outline"
                    size="sm"
                    onClick={() => void runDiscoverSearch()}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry
                  </Button>
                </div>
              ) : null}

              {searching ? (
                <PitchListSkeleton />
              ) : items.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border bg-surface-subtle/50 px-6 py-12 text-center">
                  <FolderLock className="mx-auto h-8 w-8 text-ink-subtle" />
                  <h2 className="mt-3 font-display text-base font-semibold text-ink">
                    {hasActiveFilters
                      ? "No pitches match those filters"
                      : "No active public pitches yet"}
                  </h2>
                  <p className="mt-1 text-xs text-ink-muted">
                    {hasActiveFilters
                      ? "Try broadening your search terms, industry, or stage filters."
                      : "Be the first founder to publish a pitch in the Pitch Vault."}
                  </p>
                  <div className="mt-4 flex justify-center gap-2">
                    {hasActiveFilters ? (
                      <Button
                        type="button"
                        tone="outline"
                        size="sm"
                        onClick={() => void handleClearFilters()}
                      >
                        Reset filters
                      </Button>
                    ) : (
                      <Button asChild size="sm">
                        <Link href="/pitches/new">Create Pitch</Link>
                      </Button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  {items.map((pitch) => (
                    <PitchCard key={pitch.id} pitch={pitch} />
                  ))}
                  {hasMore && nextCursor ? (
                    <div className="flex justify-center pt-2">
                      <Button
                        type="button"
                        tone="outline"
                        size="sm"
                        disabled={loadingMore}
                        onClick={() => void handleLoadMoreDiscover()}
                      >
                        {loadingMore ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Loading more pitches...
                          </>
                        ) : (
                          "Load more pitches"
                        )}
                      </Button>
                    </div>
                  ) : null}
                </div>
              )}
            </TabsContent>

            {/* Tab 2: Pitches Shared Directly With Viewer */}
            <TabsContent value="shared" className="space-y-4">
              {sharedError ? (
                <p role="alert" className="text-xs font-medium text-danger">
                  {sharedError}
                </p>
              ) : null}

              {sharedItems.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border bg-surface-subtle/50 px-6 py-12 text-center">
                  <h2 className="font-display text-base font-semibold text-ink">
                    No pitches shared with you yet
                  </h2>
                  <p className="mt-1 text-xs text-ink-muted">
                    Private pitches and gated decks approved by founders will
                    appear here.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {sharedItems.map((pitch) => (
                    <PitchCard key={pitch.id} pitch={pitch} showStatus />
                  ))}
                  {sharedHasMore && sharedCursor ? (
                    <div className="flex justify-center pt-2">
                      <Button
                        type="button"
                        tone="outline"
                        size="sm"
                        disabled={loadingMoreShared}
                        onClick={() => void handleLoadMoreShared()}
                      >
                        {loadingMoreShared ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Loading more...
                          </>
                        ) : (
                          "Load more shared pitches"
                        )}
                      </Button>
                    </div>
                  ) : null}
                </div>
              )}
            </TabsContent>

            {/* Tab 3: My Pending/Approved Requests & Submitted Inquiries */}
            <TabsContent value="activity" className="space-y-6">
              {activityError ? (
                <p role="alert" className="text-xs font-medium text-danger">
                  {activityError}
                </p>
              ) : null}

              <div className="space-y-3">
                <h3 className="font-display text-sm font-semibold text-ink">
                  Deck Access Requests ({myRequests.length})
                </h3>
                {myRequests.length === 0 ? (
                  <p className="rounded-xl border border-border bg-surface-subtle/50 p-4 text-xs text-ink-muted">
                    You have no pending or active pitch access requests.
                  </p>
                ) : (
                  <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
                    {myRequests.map((req) => (
                      <li
                        key={req.id}
                        className="flex flex-wrap items-center justify-between gap-3 bg-surface-elevated p-4"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            {req.pitch ? (
                              <Link
                                href={`/pitches/${req.pitch.id}`}
                                className="text-sm font-semibold text-ink hover:text-accent hover:underline"
                              >
                                {req.pitch.startupName}
                              </Link>
                            ) : (
                              <span className="text-sm font-medium text-ink-muted">
                                Unavailable pitch
                              </span>
                            )}
                            <PillBadge
                              tone={
                                req.status === "approved" &&
                                !req.isActiveApproval
                                  ? "warning"
                                  : ACCESS_STATUS_TONES[req.status]
                              }
                            >
                              {req.status === "approved" &&
                              !req.isActiveApproval
                                ? "Expired"
                                : ACCESS_STATUS_LABELS[req.status]}
                            </PillBadge>
                          </div>
                          {req.requestNote ? (
                            <p className="text-xs text-ink-muted">
                              {req.requestNote}
                            </p>
                          ) : null}
                          <p className="text-[11px] text-ink-subtle">
                            Requested {formatUtcDate(req.createdAt)}
                            {req.expiresAt
                              ? ` · ${
                                  req.status === "approved" &&
                                  !req.isActiveApproval
                                    ? "Expired"
                                    : "Expires"
                                } ${formatUtcDate(req.expiresAt)}`
                              : ""}
                          </p>
                        </div>

                        {req.status === "pending" ? (
                          <Button
                            type="button"
                            tone="outline"
                            size="sm"
                            disabled={withdrawingId !== null}
                            onClick={() =>
                              void handleWithdrawAccessRequest(req.id)
                            }
                          >
                            {withdrawingId === req.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : null}
                            Withdraw
                          </Button>
                        ) : req.pitch ? (
                          <Button asChild tone="outline" size="sm">
                            <Link href={`/pitches/${req.pitch.id}`}>
                              Open Pitch
                            </Link>
                          </Button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="space-y-3">
                <h3 className="font-display text-sm font-semibold text-ink">
                  Submitted Pitch Inquiries ({myInterests.length})
                </h3>
                {myInterests.length === 0 ? (
                  <p className="rounded-xl border border-border bg-surface-subtle/50 p-4 text-xs text-ink-muted">
                    You have not expressed interest in any pitches yet.
                  </p>
                ) : (
                  <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
                    {myInterests.map((inquiry) => (
                      <li
                        key={inquiry.id}
                        className="flex flex-wrap items-start justify-between gap-3 bg-surface-elevated p-4"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            {inquiry.pitch ? (
                              <Link
                                href={`/pitches/${inquiry.pitch.id}`}
                                className="text-sm font-semibold text-ink hover:text-accent hover:underline"
                              >
                                {inquiry.pitch.startupName}
                              </Link>
                            ) : (
                              <span className="text-sm font-medium text-ink-muted">
                                Unavailable pitch
                              </span>
                            )}
                            <PillBadge tone="accent">
                              {INTEREST_TYPE_LABELS[inquiry.interestType]}
                            </PillBadge>
                            <PillBadge tone="neutral">
                              {INTEREST_STATUS_LABELS[inquiry.status]}
                            </PillBadge>
                          </div>
                          <p className="text-xs leading-relaxed text-ink-muted">
                            {inquiry.message}
                          </p>
                          <p className="text-[11px] text-ink-subtle">
                            Sent {formatUtcDate(inquiry.createdAt)}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          {inquiry.conversationId ? (
                            <Button asChild tone="outline" size="sm">
                              <Link href={`/messages/${inquiry.conversationId}`}>
                                Open Chat
                              </Link>
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            tone="ghost"
                            size="sm"
                            disabled={withdrawingId !== null}
                            onClick={() =>
                              void handleWithdrawInterest(inquiry.id)
                            }
                          >
                            {withdrawingId === inquiry.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : null}
                            Withdraw
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </TabsContent>
          </Tabs>
        </PanelBody>
      </Panel>
    </div>
  );
}
