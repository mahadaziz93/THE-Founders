import Link from "next/link";
import { BadgeCheck, MapPin } from "lucide-react";
import { UserAvatar } from "@/components/ui/avatar";
import { PillBadge } from "@/components/ui/surface";
import { ROLE_LABELS } from "@/lib/utils";
import type { FounderCardItem } from "../types";
import { RelationshipActions } from "./relationship-actions";

interface FounderPersonCardProps {
  person: FounderCardItem;
  viewerId: string | null;
  compact?: boolean;
}

export function FounderPersonCard({
  person,
  viewerId,
  compact = false,
}: FounderPersonCardProps) {
  const isSelf = viewerId === person.id;

  return (
    <article className="flex flex-col justify-between gap-4 rounded-2xl border border-border bg-surface-elevated p-4 shadow-card transition-colors hover:border-border-strong sm:flex-row sm:items-start">
      <div className="flex min-w-0 items-start gap-3.5">
        <Link href={`/u/${person.username}`} className="shrink-0 focus-ring rounded-full">
          <UserAvatar
            src={person.avatarUrl}
            name={person.fullName}
            size={compact ? "md" : "lg"}
          />
        </Link>

        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Link
              href={`/u/${person.username}`}
              className="truncate font-display text-sm font-semibold text-ink hover:text-accent hover:underline"
            >
              {person.fullName}
            </Link>
            {person.isVerified ? (
              <BadgeCheck
                aria-label="Verified founder"
                className="h-4 w-4 shrink-0 text-accent"
              />
            ) : null}
            <PillBadge tone="accent">
              {ROLE_LABELS[person.primaryRole] ?? "Founder"}
            </PillBadge>
            {person.relationship.isFollowedBy ? (
              <PillBadge tone="neutral">Follows you</PillBadge>
            ) : null}
          </div>

          <p className="text-xs text-ink-subtle">@{person.username}</p>

          {person.headline ? (
            <p className="line-clamp-2 text-xs leading-relaxed text-ink-muted">
              {person.headline}
            </p>
          ) : null}

          {!compact && (person.location || person.industries.length > 0) ? (
            <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-ink-subtle">
              {person.location ? (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3 w-3" />
                  {person.location}
                </span>
              ) : null}
              {person.industries.slice(0, 2).map((ind) => (
                <span
                  key={ind}
                  className="rounded-md bg-surface-subtle px-1.5 py-0.5 text-ink-muted"
                >
                  {ind}
                </span>
              ))}
            </div>
          ) : null}

          {person.introNote ? (
            <blockquote className="mt-2 rounded-xl border border-border bg-surface px-3 py-2 text-xs italic text-ink-muted">
              “{person.introNote}”
            </blockquote>
          ) : null}
        </div>
      </div>

      {!isSelf && viewerId ? (
        <div className="shrink-0 self-end sm:self-center">
          <RelationshipActions
            targetUserId={person.id}
            targetName={person.fullName}
            initialState={person.relationship}
            compact={compact}
          />
        </div>
      ) : null}
    </article>
  );
}
