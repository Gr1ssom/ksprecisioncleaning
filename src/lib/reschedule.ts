// Moving a work order to another day or time. Pure (no server-only), unit-tested.

const mins = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const hhmm = (n: number) => `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));
const isTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

/** The end time after moving the start, keeping the same length (never past 23:59). Null when there was no end. */
export function movedEnd(start: string, end: string | null, newStart: string): string | null {
  if (!end || !isTime(start) || !isTime(end) || !isTime(newStart)) return end;
  const len = mins(end) - mins(start);
  if (len <= 0) return end;
  return hhmm(Math.min(mins(newStart) + len, 23 * 60 + 59));
}

/** Why a work order can't move to this date and time, or null when it can. */
export function rescheduleProblem(job: { status: string; date: string; startTime: string; started: boolean }, to: { date: string; startTime: string; endTime: string | null }, today: string): string | null {
  if (job.status !== "SCHEDULED" || job.started) return "Only a work order that hasn't started can be rescheduled.";
  if (!isDay(to.date)) return "Pick the new date.";
  if (!isTime(to.startTime)) return "Pick the new start time.";
  if (to.endTime && (!isTime(to.endTime) || mins(to.endTime) <= mins(to.startTime))) return "The end time must be after the start time.";
  if (to.date < today) return "Pick today or a later date.";
  if (to.date === job.date && to.startTime === job.startTime) return "That's when it already is. Pick another date or time.";
  return null;
}

/** One-tap moves offered on the work order: the next day, and the same weekday one and two weeks on. */
export function quickMoves(date: string, today: string): { label: string; date: string }[] {
  const add = (n: number) => new Date(Date.parse(date + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
  const day = add(1) >= today ? add(1) : today;
  return [
    { label: "Next day", date: day },
    { label: "1 week later", date: add(7) },
    { label: "2 weeks later", date: add(14) },
  ].filter((m, i, all) => m.date >= today && all.findIndex((x) => x.date === m.date) === i);
}
