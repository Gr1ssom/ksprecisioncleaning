import { TriangleAlert } from "lucide-react";
import type { Fit } from "@/lib/schedule";

/**
 * People ranked for a job, best fit first. Anything that rules someone out (approved time off, not
 * working that day, another job at the same time) shows as a warning; `right` renders their button.
 */
export function SuggestionList({ fits, right }: { fits: Fit[]; right: (f: Fit) => React.ReactNode }) {
  if (!fits.length) return <p className="muted">Nobody can work at this location. Check people&apos;s limits on the Team page.</p>;
  return (
    <div className="card divide-y divide-slate-100 p-0">
      {fits.map((f, i) => (
        <div key={f.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
          <div className="min-w-0 flex-1">
            <div className="font-semibold">
              {f.name}
              {i === 0 && !f.blocked && <span className="badge ml-2 bg-emerald-100 text-emerald-700">best fit</span>}
              {f.blocked && <span className="badge ml-2 bg-red-100 text-red-700">clash</span>}
            </div>
            <div className="text-xs text-slate-500">
              {f.projected.toFixed(1)} h that week with this work order
              {f.notes.length > 0 && " · "}
              {f.notes.map((n, k) => (
                <span key={n} className={f.blocked && k === 0 ? "font-medium text-red-700" : undefined}>
                  {k > 0 && " · "}{f.blocked && k === 0 && <TriangleAlert className="mr-0.5 inline h-3 w-3 align-[-1px]" />}{n}
                </span>
              ))}
            </div>
          </div>
          <div className="shrink-0">{right(f)}</div>
        </div>
      ))}
    </div>
  );
}
