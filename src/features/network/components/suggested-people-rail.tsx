import Link from "next/link";
import { BadgeCheck, Compass } from "lucide-react";
import { UserAvatar } from "@/components/ui/avatar";
import { ROLE_LABELS } from "@/lib/utils";
import type { FounderCardItem } from "../types";
import { RelationshipActions } from "./relationship-actions";

interface SuggestedPeopleRailProps {
  schemaReady: boolean;
  items: FounderCardItem[];
}

export function SuggestedPeopleRail({
  schemaReady,
  items,
}: SuggestedPeopleRailProps) {
  return (
    <div className="rounded-2xl border border-border bg-surface-elevated p-5 shadow-card">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-display text-sm font-semibold text-ink">
          Suggested Founders
        </h3>
        <Link
          href="/network?tab=discover"
          className="text-xs font-medium text-accent hover:underline"
        >
          See all
        </Link>
      </div>

      {!schemaReady ? (
        <p className="mt-3 text-xs leading-relaxed text-ink-muted">
          Apply the prepared SQL migrations to populate real founder
          recommendations matched to your industries.
        </p>
      ) : items.length === 0 ? (
        <div className="mt-4 flex flex-col items-center py-4 text-center">
          <Compass className="h-6 w-6 text-ink-subtle" />
          <p className="mt-2 text-xs text-ink-muted">
            No new founder suggestions yet. Invite co-founders or explore your
            Network hub.
          </p>
        </div>
      ) : (
        <ul className="mt-4 space-y-4">
          {items.slice(0, 4).map((person) => (
            <li
              key={person.id}
              className="space-y-2.5 border-b border-border pb-3.5 last:border-b-0 last:pb-0"
            >
              <div className="flex items-start gap-2.5">
                <Link href={`/u/${person.username}`} className="shrink-0">
                  <UserAvatar
                    src={person.avatarUrl}
                    name={person.fullName}
                    size="sm"
                  />
                </Link>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1">
                    <Link
                      href={`/u/${person.username}`}
                      className="truncate text-xs font-semibold text-ink hover:text-accent hover:underline"
                    >
                      {person.fullName}
                    </Link>
                    {person.isVerified ? (
                      <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-accent" />
                    ) : null}
                  </div>
                  <p className="truncate text-[11px] text-ink-subtle">
                    @{person.username} ·{" "}
                    {ROLE_LABELS[person.primaryRole] ?? "Founder"}
                    {person.relationship.isFollowedBy ? " · Follows you" : ""}
                  </p>
                  {person.headline ? (
                    <p className="mt-0.5 line-clamp-1 text-[11px] text-ink-muted">
                      {person.headline}
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="flex justify-end">
                <RelationshipActions
                  targetUserId={person.id}
                  targetName={person.fullName}
                  initialState={person.relationship}
                  compact
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
