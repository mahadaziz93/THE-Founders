export default function PitchVaultLoading() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading Pitch Vault">
      <div className="animate-pulse rounded-2xl border border-border bg-surface-elevated p-6 shadow-card">
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="h-7 w-40 rounded-lg bg-surface-subtle" />
            <div className="h-4 w-72 rounded-lg bg-surface-subtle" />
          </div>
          <div className="flex gap-2">
            <div className="h-9 w-32 rounded-xl bg-surface-subtle" />
            <div className="h-9 w-28 rounded-xl bg-surface-subtle" />
          </div>
        </div>
        <div className="mt-6 h-11 w-full rounded-xl bg-surface-subtle" />
        <div className="mt-5 space-y-4">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="h-40 rounded-2xl border border-border bg-surface-subtle/50"
            />
          ))}
        </div>
      </div>
    </div>
  );
}
