"use client";

/**
 * "Hide charts" / "Show charts" for a report page. The choice is remembered per page in
 * localStorage (default on) and read after hydration, so the server always renders the charts.
 * Charts that are on also print. A second area on the same page can follow the same switch
 * with `toggle={false}`.
 */
import type { ReactNode } from "react";
import { BarChart3, EyeOff } from "lucide-react";
import { usePref } from "./Chart";

export function ChartArea({ page, children, toggle = true, className = "grid gap-4 lg:grid-cols-2" }: {
  page: string; children: ReactNode; toggle?: boolean; className?: string;
}) {
  const [pref, setPref] = usePref(`charts:${page}`);
  const on = pref !== "off";
  return (
    <div className="mb-5">
      {toggle && (
        <div className="mb-3 flex justify-end print:hidden">
          <button type="button" className="btn-secondary" aria-pressed={on} onClick={() => setPref(on ? "off" : "on")}>
            {on ? <EyeOff className="h-4 w-4" aria-hidden /> : <BarChart3 className="h-4 w-4" aria-hidden />}
            {on ? "Hide charts" : "Show charts"}
          </button>
        </div>
      )}
      {on && <div className={className}>{children}</div>}
    </div>
  );
}
