export default function ConversationLoading() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading conversation"
      className="flex h-[calc(100vh-8.5rem)] min-h-[540px] overflow-hidden rounded-2xl border border-border bg-surface-elevated shadow-card md:h-[calc(100vh-3.5rem)]"
    >
      <div className="hidden w-[340px] shrink-0 border-r border-border p-4 lg:block">
        <div className="h-6 w-28 animate-pulse rounded-lg bg-surface-subtle" />
        <div className="mt-3 h-9 w-full animate-pulse rounded-xl bg-surface-subtle" />
        <div className="mt-5 space-y-4">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div key={idx} className="flex items-center gap-3">
              <div className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-surface-subtle" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-28 animate-pulse rounded bg-surface-subtle" />
                <div className="h-3 w-44 animate-pulse rounded bg-surface-subtle" />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-border px-5 py-3.5">
          <div className="h-10 w-10 animate-pulse rounded-full bg-surface-subtle" />
          <div className="space-y-1.5">
            <div className="h-4 w-36 animate-pulse rounded bg-surface-subtle" />
            <div className="h-3 w-24 animate-pulse rounded bg-surface-subtle" />
          </div>
        </div>
        <div className="flex-1 space-y-4 p-5">
          <div className="h-12 w-2/3 animate-pulse rounded-2xl bg-surface-subtle" />
          <div className="ml-auto h-14 w-1/2 animate-pulse rounded-2xl bg-surface-subtle" />
          <div className="h-10 w-3/5 animate-pulse rounded-2xl bg-surface-subtle" />
        </div>
        <div className="border-t border-border p-4">
          <div className="h-11 w-full animate-pulse rounded-xl bg-surface-subtle" />
        </div>
      </div>
    </div>
  );
}
