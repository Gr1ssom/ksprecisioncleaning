import { CalendarClock } from "lucide-react";
import { rescheduleJob } from "@/app/actions/plan";
import { fmtDate } from "@/lib/format";
import { quickMoves } from "@/lib/reschedule";

/** Move a work order that hasn't started: one tap for the usual moves, or any date and time. */
export function Reschedule({ job, today, open }: { job: { id: string; date: string; startTime: string; endTime: string | null; who: string | null }; today: string; open: boolean }) {
  const act = rescheduleJob.bind(null, job.id);
  return (
    <details id="reschedule" className="card mb-4 scroll-mt-4" open={open}>
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold"><CalendarClock className="h-4 w-4" />Reschedule</summary>
      <p className="muted mt-1">Now {fmtDate(job.date)} at {job.startTime}{job.endTime ? `–${job.endTime}` : ""}. {job.who ? `${job.who} keeps it and is told.` : "It stays an open shift."}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {quickMoves(job.date, today).map((m) => (
          <form key={m.date} action={act}>
            <input type="hidden" name="date" value={m.date} />
            <button className="btn-secondary">{m.label} <span className="font-normal text-slate-500">{fmtDate(m.date)}</span></button>
          </form>
        ))}
      </div>
      <form action={act} className="mt-3 grid gap-2 sm:grid-cols-4 sm:items-end">
        <div><label className="label" htmlFor="rs-date">New date</label><input id="rs-date" type="date" name="date" className="input" min={today} defaultValue={job.date >= today ? job.date : today} required /></div>
        <div><label className="label" htmlFor="rs-start">Start</label><input id="rs-start" type="time" name="startTime" className="input" defaultValue={job.startTime} required /></div>
        <div><label className="label" htmlFor="rs-end">End (optional)</label><input id="rs-end" type="time" name="endTime" className="input" defaultValue={job.endTime ?? ""} /></div>
        <div className="sm:col-span-4"><label className="label" htmlFor="rs-why">Reason (optional, sent to the cleaner)</label><input id="rs-why" name="reason" className="input" maxLength={200} placeholder="e.g. Client asked to move it" /></div>
        <button className="btn-primary w-fit">Move work order</button>
      </form>
    </details>
  );
}
