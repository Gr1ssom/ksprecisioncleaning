"use client";
import { BellRing } from "lucide-react";

type NewSop = { id: string; title: string; version: number; scope: string; steps: string[]; linkUrl: string | null; fileUrl: string | null; fileName: string | null };

/**
 * Shown to the assigned person when they begin a job and something is new for them here:
 * SOPs added or changed, and tasks added to rooms. The room map stays locked until they acknowledge.
 * Presentational: RoomMap owns the state so the acknowledgement also works without signal.
 */
export type BriefingData = { sops: NewSop[]; rooms: { id: string; name: string; labels: string[]; all: boolean }[]; firstVisit: boolean };

export function Briefing({ sops, rooms, firstVisit, pending, onAck }: BriefingData & { pending: boolean; onAck: () => void }) {
  const tasks = rooms.reduce((n, r) => n + r.labels.length, 0);
  return (
    <section className="mb-5 rounded-lg border-2 border-amber-400 bg-amber-50 p-4 text-amber-900">
      <h2 className="flex items-center gap-2 text-base font-bold"><BellRing className="h-5 w-5" />{firstVisit ? "Before you start: this site's SOPs and tasks" : "Before you start: what's new here"}</h2>
      <p className="mt-1 text-sm">Read these, then acknowledge to unlock the room map. You&apos;ll confirm each room&apos;s tasks again when you start that room.</p>

      {sops.length > 0 && (
        <div className="mt-3">
          <div className="text-xs font-bold uppercase tracking-wider">SOPs ({sops.length})</div>
          <div className="mt-1 space-y-2">
            {sops.map((s) => (
              <details key={s.id} className="rounded-md bg-white p-3 text-slate-900" open={sops.length === 1}>
                <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 font-semibold md:min-h-0">
                  <span>{s.title}</span><span className="shrink-0 text-xs font-normal text-slate-600">{s.scope}{s.version > 1 ? ` · updated (v${s.version})` : ""}</span>
                </summary>
                {s.steps.length > 0 && <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">{s.steps.map((l, i) => <li key={i}>{l}</li>)}</ol>}
                <div className="mt-2 flex flex-wrap gap-2">
                  {s.linkUrl && <a href={s.linkUrl} target="_blank" rel="noreferrer" className="btn-secondary">Open document</a>}
                  {s.fileUrl && <a href={s.fileUrl} target="_blank" rel="noreferrer" className="btn-secondary">{s.fileName ?? "Open file"}</a>}
                </div>
              </details>
            ))}
          </div>
        </div>
      )}

      {tasks > 0 && (
        <div className="mt-3">
          <div className="text-xs font-bold uppercase tracking-wider">{firstVisit ? `Tasks by room (${tasks})` : `New tasks (${tasks})`}</div>
          <ul className="mt-1 space-y-1 text-sm">
            {rooms.filter((r) => r.labels.length).map((r) => (
              <li key={r.id} className="rounded-md bg-white p-2 text-slate-900">
                <span className="font-semibold">{r.name}</span>{r.all && !firstVisit && <span className="ml-2 text-xs text-slate-600">new room for you</span>}
                <span className="block text-slate-700">{r.labels.join(" · ")}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <button type="button" disabled={pending} className="btn-primary mt-4 w-full sm:w-auto" onClick={onAck}>I&apos;ve read these, start the work order</button>
    </section>
  );
}
