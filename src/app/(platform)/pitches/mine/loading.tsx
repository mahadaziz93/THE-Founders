export default function MyPitchesLoading() {
  return (
    <div
      className="animate-pulse space-y-5 rounded-2xl border border-border bg-surface-elevated p-6 shadow-card"
      aria-busy="true"
      aria-label="Loading Founder Pitch Dashboard"
    >
      <div className="h-7 w-56 rounded-lg bg-surface-subtle" />
      <div className="grid grid-cols-3 gap-3">
        {[0, 1, 2].map((idx) => (
          <div key={idx} className="h-20 rounded-xl bg-surface-subtle" />
        ))}
      </div>
      <div className="space-y-4">
        {[0, 1].map((idx) => (
          <div key={idx} className="h-36 rounded-2xl bg-surface-subtle/60" />
        ))}
      </div>
    </div>
  );
}
