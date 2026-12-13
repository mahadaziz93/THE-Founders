export default function MessagesLoading() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading messages inbox"
      className="flex h-[calc(100vh-8.5rem)] min-h-[540px] overflow-hidden rounded-2xl border border-border bg-surface-elevated shadow-card md:h-[calc(100vh-3.5rem)]"
    >
      <div className="w-full shrink-0 border-r border-border p-4 lg:w-[340px]">
        <div className="h-6 w-28 animate-pulse rounded-lg bg-surface-subtle" />
        <div className="mt-3 h-9 w-full animate-pulse rounded-xl bg-surface-subtle" />
        <div className="mt-5 space-y-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="flex items-center gap-3">
              <div className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-surface-subtle" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-32 animate-pulse rounded bg-surface-subtle" />
                <div className="h-3 w-48 animate-pulse rounded bg-surface-subtle" />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="hidden flex-1 flex-col items-center justify-center p-8 lg:flex">
        <div className="h-12 w-12 animate-pulse rounded-2xl bg-surface-subtle" />
        <div className="mt-4 h-4 w-44 animate-pulse rounded bg-surface-subtle" />
        <div className="mt-2 h-3 w-64 animate-pulse rounded bg-surface-subtle" />
      </div>
    </div>
  );
}
