import Link from "next/link";
import {
  BadgeCheck,
  Briefcase,
  FileText,
  Globe,
  Lock,
  MapPin,
  Users,
} from "lucide-react";
import { UserAvatar } from "@/components/ui/avatar";
import { PillBadge } from "@/components/ui/surface";
import {
  formatFundingRange,
  formatUtcDate,
  STAGE_LABELS,
  STATUS_BADGE_TONES,
  STATUS_LABELS,
} from "../format";
import type { PitchCardItem } from "../types";

export function PitchCard({
  pitch,
  showStatus = false,
}: {
  pitch: PitchCardItem;
  showStatus?: boolean;
}) {
  const fundingLabel = formatFundingRange({
    fundingSeeking: pitch.fundingSeeking,
    minUsd: pitch.fundingAmountMinUsd,
    maxUsd: pitch.fundingAmountMaxUsd,
    currency: pitch.fundingCurrency,
    roundLabel: pitch.fundingRoundLabel,
  });

  return (
    <article className="group rounded-2xl border border-border bg-surface-elevated p-5 shadow-card transition-colors hover:border-border-strong">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/pitches/${pitch.id}`}
              className="font-display text-lg font-semibold tracking-tight text-ink transition-colors hover:text-accent focus-ring rounded-md"
            >
              {pitch.startupName}
            </Link>
            <PillBadge tone="accent">{STAGE_LABELS[pitch.stage]}</PillBadge>
            <PillBadge tone="neutral">{pitch.industry}</PillBadge>
            {showStatus ? (
              <PillBadge tone={STATUS_BADGE_TONES[pitch.status]}>
                {STATUS_LABELS[pitch.status]}
              </PillBadge>
            ) : null}
          </div>
          <p className="text-sm font-medium text-ink-muted">{pitch.tagline}</p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {pitch.visibility === "private" ? (
            <PillBadge tone="warning">
              <Lock className="h-3 w-3" />
              Private
            </PillBadge>
          ) : pitch.deckAccessMode === "request_only" ? (
            <PillBadge tone="neutral">
              <Lock className="h-3 w-3" />
              Gated deck
            </PillBadge>
          ) : (
            <PillBadge tone="success">
              <Globe className="h-3 w-3" />
              Open deck
            </PillBadge>
          )}
        </div>
      </div>

      <p className="mt-3 line-clamp-2 text-sm leading-relaxed text-ink-muted">
        {pitch.description.replace(/^##\s+/gm, "")}
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-ink-muted">
        <span className="inline-flex items-center gap-1.5 font-medium text-ink">
          <Briefcase className="h-3.5 w-3.5 text-accent" />
          {fundingLabel}
        </span>
        {pitch.location ? (
          <span className="inline-flex items-center gap-1">
            <MapPin className="h-3.5 w-3.5 text-ink-subtle" />
            {pitch.location}
          </span>
        ) : null}
        <span className="inline-flex items-center gap-1">
          <FileText className="h-3.5 w-3.5 text-ink-subtle" />
          {pitch.documentsCount}{" "}
          {pitch.documentsCount === 1 ? "document" : "documents"}
        </span>
        <span className="inline-flex items-center gap-1">
          <Users className="h-3.5 w-3.5 text-ink-subtle" />
          {pitch.interestsCount}{" "}
          {pitch.interestsCount === 1 ? "inquiry" : "inquiries"}
        </span>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3.5">
        <Link
          href={`/u/${pitch.founder.username}`}
          className="flex min-w-0 items-center gap-2.5 rounded-lg focus-ring"
        >
          <UserAvatar
            src={pitch.founder.avatarUrl}
            name={pitch.founder.fullName}
            size="sm"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1">
              <span className="truncate text-xs font-semibold text-ink hover:text-accent">
                {pitch.founder.fullName}
              </span>
              {pitch.founder.isVerified ? (
                <BadgeCheck
                  aria-label="Verified founder"
                  className="h-3.5 w-3.5 shrink-0 text-accent"
                />
              ) : null}
            </div>
            <p className="truncate text-[11px] text-ink-subtle">
              @{pitch.founder.username}
              {pitch.createdAt ? ` · ${formatUtcDate(pitch.createdAt)}` : ""}
            </p>
          </div>
        </Link>

        <Link
          href={`/pitches/${pitch.id}`}
          className="inline-flex items-center rounded-xl border border-border-strong bg-surface-subtle px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-accent-soft hover:text-accent focus-ring"
        >
          View pitch
        </Link>
      </div>
    </article>
  );
}
