// Owner trends and per-cleaner numbers: week buckets, labour cost, on-time arrival. Pure (unit-tested).
import { fromLocalInput } from "./format";
import { hoursByWeek, paidSpans, type BreakRow, type Rules, type Worked } from "./worktime";

const DAY = 86400_000;
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);

/** Monday of the Mon–Sun week a calendar date ("YYYY-MM-DD") sits in. */
export function mondayOf(date: string) {
  const dow = new Date(date + "T00:00:00Z").getUTCDay();
  return addDays(date, -((dow + 6) % 7));
}
/** The last `n` week Mondays, oldest first, ending with the week of `today`. */
export function lastWeeks(n: number, today: string) {
  const end = mondayOf(today);
  return Array.from({ length: n }, (_, i) => addDays(end, -(n - 1 - i) * 7));
}

export type LabourPerson = { rate: number; shifts: Worked[]; jobs: Worked[]; breaks: BreakRow[] };
export type WeekLabour = { hours: number; overtime: number; cost: number; staff: number };

/**
 * Labour per pay week from paid time (paidSpans: the owner's drive-time and break rules), each
 * person's hours over 40 in a week paid at 1.5×. Staff = people with any paid time that week.
 */
export function weeklyLabour(people: LabourPerson[], rules: Pick<Rules, "paidDriveTime" | "paidBreaks">, weeks: string[], limit = 40) {
  const out = new Map<string, WeekLabour>(weeks.map((w) => [w, { hours: 0, overtime: 0, cost: 0, staff: 0 }]));
  for (const p of people) {
    for (const [wk, h] of hoursByWeek(paidSpans(p, rules))) {
      const row = out.get(wk);
      if (!row || h <= 0) continue;
      const reg = Math.min(h, limit), ot = Math.max(0, h - limit);
      row.hours += h; row.overtime += ot; row.cost += reg * p.rate + ot * p.rate * 1.5; row.staff++;
    }
  }
  for (const r of out.values()) { r.hours = round2(r.hours); r.overtime = round2(r.overtime); r.cost = round2(r.cost); }
  return out;
}
const round2 = (v: number) => Math.round(v * 100) / 100;

/** Arrived on time: first check-in no later than start + the late grace (Settings, minutes). */
export function onTime(job: { date: string; startTime: string }, checkInAt: string, graceMin: number) {
  const start = fromLocalInput(`${job.date}T${job.startTime}`).getTime();
  return Date.parse(checkInAt) <= start + graceMin * 60_000;
}

/** Share as a whole percent, or null with nothing to divide by. */
export const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : null);
