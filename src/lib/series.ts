// Recurring job series: which dates a pattern lands on, and how to say it. Pure (unit-tested).

export type SeriesPattern = {
  /** "weekly": every `everyWeeks` weeks on the start date's weekday. "monthly": the nth weekday of each month. */
  pattern: "weekly" | "monthly";
  everyWeeks: number;
  /** Monthly only: 1–4 = first…fourth, 5 = the last one of the month. */
  nth: number | null;
  startDate: string;
  endDate: string | null;
};

/** How far ahead a series keeps its visits made (topped up daily by /api/cron). */
export const SERIES_WEEKS_AHEAD = 8;

const DAY = 86400_000;
const t = (iso: string) => Date.parse(iso + "T00:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (date: string, n: number) => iso(t(date) + n * DAY);
/** 0 = Sunday … 6 = Saturday, for a "YYYY-MM-DD" date. */
const dow = (date: string) => new Date(t(date)).getUTCDay();
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ORDINAL = ["", "1st", "2nd", "3rd", "4th", "last"];

/** Which occurrence of its weekday a date is in its month (1–5; 5 only when it is also the last). */
export function nthOf(date: string): number {
  return Math.ceil(Number(date.slice(8, 10)) / 7);
}
/** Is this date the last of its weekday in its month? */
export const isLastOfMonth = (date: string) => addDays(date, 7).slice(5, 7) !== date.slice(5, 7);

/** The nth (1–4, 5 = last) given weekday of a month ("YYYY-MM"), or null if it doesn't exist. */
export function nthWeekday(month: string, weekday: number, nth: number): string | null {
  const first = `${month}-01`;
  const firstHit = addDays(first, (weekday - dow(first) + 7) % 7);
  if (nth >= 5) {
    let d = firstHit;
    while (addDays(d, 7).slice(0, 7) === month) d = addDays(d, 7);
    return d;
  }
  const d = addDays(firstHit, (nth - 1) * 7);
  return d.slice(0, 7) === month ? d : null;
}

/** Every date the series lands on in [from, to] (inclusive), never before its start or after its end. */
export function seriesDates(s: SeriesPattern, from: string, to: string): string[] {
  const lo = from > s.startDate ? from : s.startDate;
  const hi = s.endDate && s.endDate < to ? s.endDate : to;
  if (lo > hi) return [];
  const out: string[] = [];
  if (s.pattern === "weekly") {
    const step = Math.max(1, Math.min(8, Math.round(s.everyWeeks || 1))) * 7;
    // First occurrence on or after `lo`, counted from the start date so the rhythm never drifts.
    const k = Math.max(0, Math.ceil((t(lo) - t(s.startDate)) / DAY / step));
    for (let d = addDays(s.startDate, k * step); d <= hi; d = addDays(d, step)) out.push(d);
    return out;
  }
  const weekday = dow(s.startDate);
  const nth = s.nth ?? nthOf(s.startDate);
  let month = lo.slice(0, 7);
  while (`${month}-01` <= hi) {
    const d = nthWeekday(month, weekday, nth);
    if (d && d >= lo && d <= hi) out.push(d);
    const [y, m] = month.split("-").map(Number);
    month = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  }
  return out;
}

/** "Every week on Tuesday", "Every 2 weeks on Friday", "Monthly on the 2nd Tuesday", "Monthly on the last Friday". */
export function describeSeries(s: Pick<SeriesPattern, "pattern" | "everyWeeks" | "nth" | "startDate">): string {
  const day = WEEKDAYS[dow(s.startDate)];
  if (s.pattern === "monthly") return `Monthly on the ${ORDINAL[Math.min(5, s.nth ?? nthOf(s.startDate))]} ${day}`;
  return s.everyWeeks > 1 ? `Every ${s.everyWeeks} weeks on ${day}` : `Every week on ${day}`;
}

/** Repeat choices on the job form ("once" = a single job, no series). */
export const REPEAT_CHOICES = [
  { value: "once", label: "Just once" },
  { value: "w1", label: "Every week" },
  { value: "w2", label: "Every 2 weeks" },
  { value: "w4", label: "Every 4 weeks" },
  { value: "m", label: "Monthly (same weekday)" },
  { value: "mlast", label: "Monthly (last weekday)" },
] as const;

/** A repeat choice + start date → the pattern to store, or null for a one-off job. */
export function patternFromChoice(choice: string, startDate: string): Pick<SeriesPattern, "pattern" | "everyWeeks" | "nth"> | null {
  if (choice === "w1" || choice === "w2" || choice === "w4") return { pattern: "weekly", everyWeeks: Number(choice.slice(1)), nth: null };
  if (choice === "m") return { pattern: "monthly", everyWeeks: 1, nth: Math.min(4, nthOf(startDate)) };
  if (choice === "mlast") return { pattern: "monthly", everyWeeks: 1, nth: 5 };
  return null;
}
/** The form choice that matches a stored pattern. */
export function choiceOf(s: Pick<SeriesPattern, "pattern" | "everyWeeks" | "nth">): string {
  if (s.pattern === "monthly") return s.nth === 5 ? "mlast" : "m";
  return `w${s.everyWeeks}`;
}
