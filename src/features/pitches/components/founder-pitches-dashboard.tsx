"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  FileText,
  FolderLock,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Trash2,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/fields";
import {
  Panel,
  PanelBody,
  PanelHeader,
  PanelSubtitle,
  PanelTitle,
  PillBadge,
} from "@/components/ui/surface";
import type { PitchStatusEnum } from "@/types/database.types";
import {
  deletePitchAction,
  loadMoreMyPitchesAction,
  updatePitchStatusAction,
} from "../actions";
import {
  formatFundingRange,
  formatUtcDate,
  STAGE_LABELS,
  STATUS_BADGE_TONES,
  STATUS_LABELS,
} from "../format";
import { ALLOWED_PITCH_STATUS_TRANSITIONS, PITCH_STATUSES } from "../schemas";
import type { PitchCardItem, PitchesPageResult } from "../types";

interface FounderPitchesDashboardProps {
  initialPage: PitchesPageResult;
}

export function FounderPitchesDashboard({
  initialPage,
}: FounderPitchesDashboardProps) {
  const router = useRouter();
  const [pitches, setPitches] = React.useState<PitchCardItem[]>(
    initialPage.items
  );
  const [hasMore, setHasMore] = React.useState(initialPage.hasMore);
  const [nextCursor, setNextCursor] = React.useState<string | null>(
    initialPage.nextCursor
  );
  const [statusFilter, setStatusFilter] = React.useState<
    PitchStatusEnum | "all"
  >("all");
  const [loadingFilter, setLoadingFilter] = React.useState(false);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [busyPitchId, setBusyPitchId] = React.useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(
    null
  );
  const [error, setError] = React.useState<string | null>(null);

  // Preserve unfiltered summary stats even while the founder switches status filters.
  const [summaryCounts, setSummaryCounts] = React.useState(() => ({
    active: initialPage.items.filter((p) => p.status === "active").length,
    draft: initialPage.items.filter((p) => p.status === "draft").length,
    inquiries: initialPage.items.reduce((sum, p) => sum + p.interestsCount, 0),
  }));
  const filterSeqRef = React.useRef(0);

  async function handleFilterChange(nextFilter: PitchStatusEnum | "all") {
    const seq = ++filterSeqRef.current;
    setStatusFilter(nextFilter);
    setLoadingFilter(true);
    setError(null);
    const res = await loadMoreMyPitchesAction({
      status: nextFilter === "all" ? null : nextFilter,
      cursor: null,
      limit: 20,
    });
    if (seq !== filterSeqRef.current) return;
    setLoadingFilter(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setPitches(res.data.items);
    setHasMore(res.data.hasMore);
    setNextCursor(res.data.nextCursor);
    if (nextFilter === "all") {
      setSummaryCounts({
        active: res.data.items.filter((p) => p.status === "active").length,
        draft: res.data.items.filter((p) => p.status === "draft").length,
        inquiries: res.data.items.reduce((sum, p) => sum + p.interestsCount, 0),
      });
    }
  }

  async function handleLoadMore() {
    if (!nextCursor || loadingMore || loadingFilter) return;
    const seq = filterSeqRef.current;
    setLoadingMore(true);
    setError(null);
    const res = await loadMoreMyPitchesAction({
      status: statusFilter === "all" ? null : statusFilter,
      cursor: nextCursor,
      limit: 20,
    });
    if (seq !== filterSeqRef.current) return;
    setLoadingMore(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    const existingIds = new Set(pitches.map((item) => item.id));
    const appended = res.data.items.filter((i) => !existingIds.has(i.id));
    setPitches((prev) => {
      const seen = new Set(prev.map((item) => item.id));
      return [...prev, ...res.data.items.filter((i) => !seen.has(i.id))];
    });
    if (statusFilter === "all" && appended.length > 0) {
      setSummaryCounts((prev) => ({
        active:
          prev.active + appended.filter((p) => p.status === "active").length,
        draft: prev.draft + appended.filter((p) => p.status === "draft").length,
        inquiries:
          prev.inquiries +
          appended.reduce((sum, p) => sum + p.interestsCount, 0),
      }));
    }
    setHasMore(res.data.hasMore);
    setNextCursor(res.data.nextCursor);
  }

  async function handleTransition(pitchId: string, nextStatus: PitchStatusEnum) {
    if (busyPitchId) return;
    const targetPitch = pitches.find((item) => item.id === pitchId);
    const previousStatus = targetPitch?.status ?? null;
    setBusyPitchId(pitchId);
    setError(null);
    const res = await updatePitchStatusAction({ pitchId, status: nextStatus });
    setBusyPitchId(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    const updatedStatus = res.data.status;
    setPitches((prev) => {
      if (statusFilter !== "all" && updatedStatus !== statusFilter) {
        return prev.filter((item) => item.id !== pitchId);
      }
      return prev.map((item) =>
        item.id === pitchId ? { ...item, status: updatedStatus } : item
      );
    });
    if (previousStatus && previousStatus !== updatedStatus) {
      setSummaryCounts((prev) => ({
        ...prev,
        active: Math.max(
          0,
          prev.active +
            (updatedStatus === "active" ? 1 : 0) -
            (previousStatus === "active" ? 1 : 0)
        ),
        draft: Math.max(
          0,
          prev.draft +
            (updatedStatus === "draft" ? 1 : 0) -
            (previousStatus === "draft" ? 1 : 0)
        ),
      }));
    }
    router.refresh();
  }

  async function handleDelete(pitchId: string) {
    if (busyPitchId) return;
    const targetPitch = pitches.find((item) => item.id === pitchId);
    setBusyPitchId(pitchId);
    setError(null);
    const res = await deletePitchAction({ pitchId });
    setBusyPitchId(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setConfirmDeleteId(null);
    setPitches((prev) => prev.filter((item) => item.id !== pitchId));
    if (targetPitch) {
      setSummaryCounts((prev) => ({
        active: Math.max(
          0,
          prev.active - (targetPitch.status === "active" ? 1 : 0)
        ),
        draft: Math.max(
          0,
          prev.draft - (targetPitch.status === "draft" ? 1 : 0)
        ),
        inquiries: Math.max(0, prev.inquiries - targetPitch.interestsCount),
      }));
    }
    router.refresh();
  }

  return (
    <div className="space-y-5">
      <Panel>
        <PanelHeader className="flex-row flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <PanelTitle className="text-2xl">Founder Pitch Dashboard</PanelTitle>
            <PanelSubtitle>
              Create drafts, publish pitches, manage private decks, and review
              investor access requests and inquiries.
            </PanelSubtitle>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild tone="outline" size="sm">
              <Link href="/pitches">Explore Vault</Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/pitches/new">
                <Plus className="h-4 w-4" />
                New Pitch
              </Link>
            </Button>
          </div>
        </PanelHeader>

        <PanelBody className="space-y-5">
          {/* Summary Stats */}
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-xl border border-border bg-surface-subtle/50 p-3.5">
              <p className="text-xs text-ink-muted">Active pitches</p>
              <p className="mt-1 font-display text-2xl font-bold text-ink">
                {summaryCounts.active}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-surface-subtle/50 p-3.5">
              <p className="text-xs text-ink-muted">Drafts</p>
              <p className="mt-1 font-display text-2xl font-bold text-ink">
                {summaryCounts.draft}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-surface-subtle/50 p-3.5">
              <p className="text-xs text-ink-muted">Inquiries received</p>
              <p className="mt-1 font-display text-2xl font-bold text-ink">
                {summaryCounts.inquiries}
              </p>
            </div>
          </div>

          {/* Status Filter Bar */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(["all", ...PITCH_STATUSES] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => void handleFilterChange(status)}
                className={`rounded-xl px-3 py-1.5 text-xs font-medium transition-colors focus-ring ${
                  statusFilter === status
                    ? "bg-accent text-accent-foreground"
                    : "border border-border bg-surface-elevated text-ink-muted hover:bg-surface-subtle hover:text-ink"
                }`}
              >
                {status === "all" ? "All" : STATUS_LABELS[status]}
              </button>
            ))}
          </div>

          <FieldError message={error} />

          {loadingFilter ? (
            <div className="flex items-center justify-center py-12 text-sm text-ink-muted">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Loading your pitches...
            </div>
          ) : pitches.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-surface-subtle/50 px-6 py-12 text-center">
              <FolderLock className="mx-auto h-8 w-8 text-ink-subtle" />
              <h2 className="mt-3 font-display text-base font-semibold text-ink">
                {statusFilter === "all"
                  ? "You have not created a pitch yet"
                  : `No ${STATUS_LABELS[statusFilter].toLowerCase()} pitches`}
              </h2>
              <p className="mt-1 text-xs text-ink-muted">
                Draft your startup narrative, attach a private pitch deck, and
                control investor access from one place.
              </p>
              <div className="mt-4">
                <Button asChild size="sm">
                  <Link href="/pitches/new">
                    <Plus className="h-4 w-4" />
                    Create Your First Pitch
                  </Link>
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {pitches.map((pitch) => {
                const transitions = ALLOWED_PITCH_STATUS_TRANSITIONS[pitch.status];
                const isBusy = busyPitchId === pitch.id;
                const isConfirmingDelete = confirmDeleteId === pitch.id;

                return (
                  <article
                    key={pitch.id}
                    className="rounded-2xl border border-border bg-surface-elevated p-5 shadow-card"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/pitches/${pitch.id}`}
                            className="font-display text-lg font-semibold text-ink hover:text-accent hover:underline"
                          >
                            {pitch.startupName}
                          </Link>
                          <PillBadge tone={STATUS_BADGE_TONES[pitch.status]}>
                            {STATUS_LABELS[pitch.status]}
                          </PillBadge>
                          <PillBadge tone="accent">
                            {STAGE_LABELS[pitch.stage]}
                          </PillBadge>
                          {pitch.visibility === "private" ? (
                            <PillBadge tone="warning">
                              <Lock className="h-3 w-3" />
                              Private
                            </PillBadge>
                          ) : null}
                        </div>
                        <p className="text-sm text-ink-muted">{pitch.tagline}</p>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-subtle">
                          <span>
                            {formatFundingRange({
                              fundingSeeking: pitch.fundingSeeking,
                              minUsd: pitch.fundingAmountMinUsd,
                              maxUsd: pitch.fundingAmountMaxUsd,
                              currency: pitch.fundingCurrency,
                              roundLabel: pitch.fundingRoundLabel,
                            })}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <FileText className="h-3.5 w-3.5" />
                            {pitch.documentsCount} docs
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Users className="h-3.5 w-3.5" />
                            {pitch.interestsCount} inquiries
                          </span>
                          <span>Updated {formatUtcDate(pitch.updatedAt)}</span>
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <Button asChild tone="outline" size="sm">
                          <Link href={`/pitches/${pitch.id}`}>
                            Manage &amp; Requests
                          </Link>
                        </Button>
                        <Button asChild tone="outline" size="sm">
                          <Link href={`/pitches/${pitch.id}/edit`}>
                            <Pencil className="h-3.5 w-3.5" />
                            Edit
                          </Link>
                        </Button>
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-3.5">
                      {transitions.map((nextStatus) => (
                        <Button
                          key={nextStatus}
                          type="button"
                          tone={nextStatus === "active" ? "primary" : "secondary"}
                          size="sm"
                          disabled={isBusy}
                          onClick={() =>
                            void handleTransition(pitch.id, nextStatus)
                          }
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : null}
                          {nextStatus === "active"
                            ? pitch.status === "draft"
                              ? "Publish"
                              : "Set Active"
                            : STATUS_LABELS[nextStatus]}
                        </Button>
                      ))}

                      <div className="ml-auto flex items-center gap-2">
                        {isConfirmingDelete ? (
                          <>
                            <Button
                              type="button"
                              tone="danger"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => void handleDelete(pitch.id)}
                            >
                              Confirm Delete
                            </Button>
                            <Button
                              type="button"
                              tone="ghost"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Cancel
                            </Button>
                          </>
                        ) : (
                          <Button
                            type="button"
                            tone="ghost"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteId(pitch.id)}
                            className="text-danger hover:bg-danger/10 hover:text-danger"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete
                          </Button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}

              {hasMore && nextCursor ? (
                <div className="flex justify-center pt-2">
                  <Button
                    type="button"
                    tone="outline"
                    size="sm"
                    disabled={loadingMore}
                    onClick={() => void handleLoadMore()}
                  >
                    {loadingMore ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Loading more...
                      </>
                    ) : (
                      "Load more pitches"
                    )}
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </PanelBody>
      </Panel>
    </div>
  );
}
