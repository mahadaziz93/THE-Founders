import { AlertTriangle } from "lucide-react";

export function SetupBanner({ configured }: { configured: boolean }) {
  if (configured) return null;

  return (
    <div
      role="status"
      className="border-b border-warning/30 bg-warning/10 px-4 py-2.5 text-xs text-ink"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
          <span>
            <strong>Supabase not connected yet.</strong> Copy{" "}
            <code className="rounded bg-surface-elevated px-1.5 py-0.5 font-mono">
              .env.example
            </code>{" "}
            to{" "}
            <code className="rounded bg-surface-elevated px-1.5 py-0.5 font-mono">
              .env.local
            </code>{" "}
            with your{" "}
            <code className="rounded bg-surface-elevated px-1.5 py-0.5 font-mono">
              NEXT_PUBLIC_SUPABASE_URL
            </code>{" "}
            &amp;{" "}
            <code className="rounded bg-surface-elevated px-1.5 py-0.5 font-mono">
              NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
            </code>
            , then apply migrations under{" "}
            <code className="rounded bg-surface-elevated px-1.5 py-0.5 font-mono">
              supabase/migrations/
            </code>
            .
          </span>
        </div>
      </div>
    </div>
  );
}
