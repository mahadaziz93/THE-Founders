import Link from "next/link";
import { ArrowLeft, Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Panel,
  PanelBody,
  PanelHeader,
  PanelSubtitle,
  PanelTitle,
  PillBadge,
} from "@/components/ui/surface";

interface PhasePreviewProps {
  phaseLabel: string;
  title: string;
  description: string;
  highlights: string[];
}

export function PhasePreview({
  phaseLabel,
  title,
  description,
  highlights,
}: PhasePreviewProps) {
  return (
    <Panel>
      <PanelHeader>
        <div className="flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <Layers className="h-4 w-4" />
          </span>
          <PillBadge tone="accent">{phaseLabel}</PillBadge>
        </div>
        <PanelTitle className="mt-2 text-2xl">{title}</PanelTitle>
        <PanelSubtitle>{description}</PanelSubtitle>
      </PanelHeader>
      <PanelBody className="space-y-5">
        <div className="rounded-xl border border-border bg-surface p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-subtle">
            Planned Capabilities
          </p>
          <ul className="mt-2.5 space-y-2 text-sm text-ink-muted">
            {highlights.map((item) => (
              <li key={item} className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
        <Button asChild tone="outline" size="sm">
          <Link href="/feed">
            <ArrowLeft className="h-3.5 w-3.5" />
            Return to Home Feed
          </Link>
        </Button>
      </PanelBody>
    </Panel>
  );
}
