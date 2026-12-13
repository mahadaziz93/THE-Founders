export default function PitchDetailLoading() {
  return (
    <div
      className="animate-pulse space-y-5"
      aria-busy="true"
      aria-label="Loading pitch details"
    >
      <div className="h-8 w-36 rounded-xl bg-surface-subtle" />
      <div className="h-56 rounded-2xl border border-border bg-surface-elevated p-6 shadow-card" />
      <div className="h-48 rounded-2xl border border-border bg-surface-elevated p-6 shadow-card" />
      <div className="h-40 rounded-2xl border border-border bg-surface-elevated p-6 shadow-card" />
    </div>
  );
}
