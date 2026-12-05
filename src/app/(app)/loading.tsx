/**
 * Shown the moment a link is tapped, while the next page loads on the server. It also lets Next
 * prefetch the app's shell, so navigation responds at once instead of sitting on the old page.
 */
export default function Loading() {
  return (
    <div role="status" aria-label="Loading" className="animate-pulse">
      <div className="mb-5 space-y-2">
        <div className="h-8 w-48 rounded-lg bg-slate-200" />
        <div className="h-4 w-72 max-w-full rounded bg-slate-100" />
      </div>
      <div className="space-y-3">
        {[0, 1, 2].map((i) => <div key={i} className="card h-24 bg-surface"><div className="h-4 w-1/3 rounded bg-slate-200" /><div className="mt-3 h-3 w-2/3 rounded bg-slate-100" /></div>)}
      </div>
      <span className="sr-only">Loading…</span>
    </div>
  );
}
