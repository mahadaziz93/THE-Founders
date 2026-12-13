import Link from "next/link";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel, PanelBody } from "@/components/ui/surface";

/**
 * Generic unavailable state used for invalid UUIDs, deleted pitches, private
 * pitches without approved access, blocked accounts, or unauthorized edit URLs
 * so existence of private pitches is never disclosed.
 */
export function PitchUnavailable({
  title = "Pitch unavailable",
  description = "This pitch does not exist, has been removed, or you do not have permission to view it.",
  backHref = "/pitches",
  backLabel = "Back to Pitch Vault",
}: {
  title?: string;
  description?: string;
  backHref?: string;
  backLabel?: string;
}) {
  return (
    <Panel>
      <PanelBody className="flex flex-col items-center py-14 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-subtle text-ink-subtle">
          <Lock className="h-6 w-6" />
        </span>
        <h1 className="mt-4 font-display text-xl font-semibold text-ink">
          {title}
        </h1>
        <p className="mt-2 max-w-md text-sm text-ink-muted">{description}</p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Button asChild size="sm">
            <Link href={backHref}>{backLabel}</Link>
          </Button>
          <Button asChild tone="outline" size="sm">
            <Link href="/pitches/mine">Founder Dashboard</Link>
          </Button>
        </div>
      </PanelBody>
    </Panel>
  );
}
