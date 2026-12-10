"use client";
import { useState } from "react";
import { useFormStatus } from "react-dom";
import { CalendarClock, Check, Undo2, X } from "lucide-react";
import { fmt12 } from "@/lib/monthSchedule";
import type { PortalVisit } from "@/lib/monthScheduleData";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const short = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

type Move = { date: string; time: string };
/** A visit drawn on a calendar day: where it is ("now"), where it was ("old") or where it's going ("new"). */
type DayItem = { v: PortalVisit; time: string; kind: "now" | "old" | "new" };

/**
 * The client's month: a calendar of their visits and, for each visit, "Change date", which turns
 * the calendar into a picker (dates with no open time are crossed out), then the open times that
 * day. Nothing is saved until they send; the server checks every pick again.
 */
export function ScheduleReview({ action, weeks, visits, comment }: {
  action: (form: FormData) => Promise<void>; weeks: (string | null)[][]; visits: PortalVisit[]; comment: string | null;
}) {
  const [moves, setMoves] = useState<Record<string, Move>>({});
  const [picking, setPicking] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const pickingVisit = visits.find((v) => v.id === picking) ?? null;
  const moved = Object.keys(moves).length;

  const startPick = (id: string) => { setPicking(id); setDay(null); document.getElementById("calendar")?.scrollIntoView({ behavior: "smooth", block: "start" }); };
  const choose = (time: string) => {
    if (!pickingVisit || !day) return;
    setMoves((m) => ({ ...m, [pickingVisit.id]: { date: day, time } }));
    setPicking(null); setDay(null);
  };
  const undo = (id: string) => setMoves((m) => { const n = { ...m }; delete n[id]; return n; });
  // What shows on each calendar day: visits where they are now, or where the client is moving them.
  const onDay = (d: string) => visits.flatMap((v): DayItem[] => {
    const mv = moves[v.id];
    if (mv) return mv.date === d ? [{ v, time: mv.time, kind: "new" }] : v.date === d ? [{ v, time: v.startTime, kind: "old" }] : [];
    return v.date === d ? [{ v, time: v.startTime, kind: "now" }] : [];
  });

  return (
    <form action={action} className="space-y-5">
      <section id="calendar" className="scroll-mt-4">
        {pickingVisit && (
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink p-3 text-sm">
            <span><b>Pick a new date</b> for your {short(pickingVisit.date)} visit at {pickingVisit.location}. Crossed-out dates are booked.</span>
            <button type="button" className="btn-secondary" onClick={() => { setPicking(null); setDay(null); }}><X className="h-4 w-4" />Cancel</button>
          </div>
        )}
        <div className="card p-2 sm:p-3">
          <div className="grid grid-cols-7 gap-1 text-center">
            {WEEKDAYS.map((w) => <div key={w} className="eyebrow py-1">{w}</div>)}
            {weeks.flat().map((d, i) => {
              if (!d) return <div key={`pad${i}`} />;
              const items = onDay(d);
              const num = Number(d.slice(8));
              if (pickingVisit) {
                const open = (pickingVisit.open[d] ?? []).length > 0;
                const sel = day === d;
                return (
                  <button key={d} type="button" disabled={!open} onClick={() => setDay(d)} aria-pressed={sel}
                    aria-label={`${short(d)}${open ? "" : ", booked"}`}
                    className={`flex min-h-12 flex-col items-center justify-center rounded-lg border text-sm ${sel ? "border-ink bg-ink font-bold text-paper" : open ? "border-slate-300 bg-surface font-semibold hover:border-ink" : "border-transparent text-slate-400 line-through"}`}>
                    {num}
                  </button>
                );
              }
              return (
                <div key={d} className={`flex min-h-12 flex-col items-center rounded-lg border p-0.5 text-sm ${items.length ? "border-slate-300" : "border-transparent"}`}>
                  <span className={items.length ? "font-bold" : "text-slate-500"}>{num}</span>
                  {items.map(({ v, time, kind }) => (
                    <span key={v.id} className={`mt-0.5 w-full truncate rounded px-0.5 text-[10px] font-semibold leading-4 sm:text-xs ${kind === "now" ? "bg-ink text-paper" : kind === "new" ? "border border-dashed border-ink" : "text-slate-400 line-through"}`}>
                      {fmt12(time).replace(":00", "").replace(" ", "").toLowerCase()}
                    </span>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
        {pickingVisit && day && (
          <div className="card mt-2">
            <div className="label">Open times on {short(day)}</div>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {(pickingVisit.open[day] ?? []).map((t) => (
                <button key={t} type="button" className="btn-secondary min-h-11" onClick={() => choose(t)}>{fmt12(t)}</button>
              ))}
            </div>
          </div>
        )}
        {!pickingVisit && <p className="mt-2 text-xs text-slate-500">Filled boxes are your visits. A dashed box is a new date you picked; it isn&apos;t booked until we confirm it.</p>}
      </section>

      <section>
        <div className="mb-2 flex items-center gap-3"><h2 className="h2">Your visits</h2><span className="rule" /></div>
        <ul className="card divide-y divide-slate-100 p-0 text-sm">
          {visits.map((v) => {
            const mv = moves[v.id];
            return (
              <li key={v.id} className="flex min-h-14 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2">
                <span>
                  <span className={`font-semibold ${mv ? "text-slate-500 line-through" : ""}`}>{short(v.date)} · {fmt12(v.startTime)}</span>
                  <span className="block text-slate-600">{v.location}{v.service ? ` · ${v.service}` : ""}</span>
                  {mv && <span className="mt-1 block font-semibold">New: {short(mv.date)} · {fmt12(mv.time)}</span>}
                  {!mv && v.pending && <span className="mt-1 block text-xs text-slate-600">You asked for {short(v.pending.date)} at {fmt12(v.pending.time)}. We&apos;ll confirm it here.</span>}
                  {!mv && !v.pending && v.decided && (
                    <span className="mt-1 block text-xs text-slate-600">{v.decided.accepted ? "Moved as you asked." : `We couldn't move it to ${short(v.decided.date)} at ${fmt12(v.decided.time)}.`}</span>
                  )}
                  {mv && <input type="hidden" name={`move_${v.id}`} value={`${mv.date} ${mv.time}`} />}
                </span>
                {mv ? (
                  <button type="button" className="btn-secondary" onClick={() => undo(v.id)}><Undo2 className="h-4 w-4" />Undo</button>
                ) : v.movable ? (
                  Object.keys(v.open).length
                    ? <button type="button" className="btn-secondary" onClick={() => startPick(v.id)}><CalendarClock className="h-4 w-4" />Change date</button>
                    : <span className="text-xs text-slate-500">No other open dates this month</span>
                ) : (
                  <span className="text-xs text-slate-500">Too soon to change here. Call us.</span>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section id="answer" className="scroll-mt-4">
        <div className="mb-2 flex items-center gap-3"><h2 className="h2">Anything we should know?</h2><span className="rule" /></div>
        <div className="card space-y-3">
          <label className="label" htmlFor="sched-note">Note (optional)</label>
          <textarea id="sched-note" name="comment" rows={3} maxLength={1000} defaultValue={comment ?? ""} className="input"
            placeholder="E.g. we're away the week of the 20th, please skip the guest room, new gate code" />
          <Buttons moved={moved} />
        </div>
      </section>
    </form>
  );
}

/** "Looks good" when nothing changed; "Send changes" once a date is picked. Disabled while sending. */
function Buttons({ moved }: { moved: number }) {
  const { pending } = useFormStatus();
  return (
    <div className="flex flex-wrap gap-2">
      {moved ? (
        <button name="intent" value="changes" disabled={pending} className="btn-primary w-full sm:w-auto">
          <Check className="h-4 w-4" />{pending ? "Sending…" : `Send ${moved} change${moved === 1 ? "" : "s"}`}
        </button>
      ) : (
        <>
          <button name="intent" value="confirm" disabled={pending} className="btn-primary w-full sm:w-auto"><Check className="h-4 w-4" />{pending ? "Sending…" : "Looks good"}</button>
          <button name="intent" value="changes" disabled={pending} className="btn-secondary w-full sm:w-auto">Send note only</button>
        </>
      )}
    </div>
  );
}
