// Recurring job series: which dates a pattern lands on, and how to say it. Pure (unit-tested).

/**
 * - "daily": every `everyDays` days from the start date.
 * - "weekly": every `everyWeeks` weeks (Mon–Sun weeks counted from the start date's week) on each
 *   of `daysOfWeek` (0 = Sunday … 6 = Saturday; empty or null = the start date's weekday).
 * - "monthly": every `everyMonths` months on the nth weekday of the start date (nth 5 = the last).
 * - "monthday": every `everyMonths` months on day `monthDay` (1–31; a short month uses its last day).
 */
export type SeriesFreq = "daily" | "weekly" | "monthly" | "monthday";
export type Pause = { from: string; to: string };

export type SeriesRule = {
  pattern: SeriesFreq;
  everyWeeks: number;
  /** Monthly only: 1–4 = first…fourth, 5 = the last one of the month. */
  nth: number | null;
  everyDays?: number;
  everyMonths?: number;
  daysOfWeek?: number[] | null;
  monthDay?: number | null;
};
export type SeriesPattern = SeriesRule & {
  startDate: string;
  endDate: string | null;
  /** Stop after this many visits (pauses don't count). */
  maxVisits?: number | null;
  /** Date ranges with no visits (a client away, the office closed). */
  pauses?: Pause[] | null;
};

/** How far ahead a series keeps its visits made (topped up daily by /api/cron). */
export const SERIES_WEEKS_AHEAD = 8;
export const MAX_EVERY = { daily: 30, weekly: 8, monthly: 12, monthday: 12 } as const;
export const MAX_VISITS = 500;

const DAY = 86400_000;
const t = (iso: string) => Date.parse(iso + "T00:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (date: string, n: number) => iso(t(date) + n * DAY);
/** 0 = Sunday … 6 = Saturday, for a "YYYY-MM-DD" date. */
export const dow = (date: string) => new Date(t(date)).getUTCDay();
const clampInt = (v: unknown, lo: number, hi: number, dflt: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= lo ? Math.min(hi, n) : dflt;
};
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Monday first, the way the week is shown on the form. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const ORDINAL = ["", "1st", "2nd", "3rd", "4th", "last"];
export const ordinal = (n: number) => {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${s}`;
};

/** Which occurrence of its weekday a date is in its month (1–5; 5 only when it is also the last). */
export function nthOf(date: string): number {
  return Math.ceil(Number(date.slice(8, 10)) / 7);
}
/** Is this date the last of its weekday in its month? */
export const isLastOfMonth = (date: string) => addDays(date, 7).slice(5, 7) !== date.slice(5, 7);

const nextMonth = (month: string, n = 1) => {
  const [y, m] = month.split("-").map(Number);
  const k = y * 12 + (m - 1) + n;
  return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`;
};
const daysIn = (month: string) => Number(addDays(`${nextMonth(month)}-01`, -1).slice(8, 10));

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

/** Day `day` of a month, or its last day when the month is shorter. */
export const monthDayOf = (month: string, day: number) => `${month}-${String(Math.min(day, daysIn(month))).padStart(2, "0")}`;

/** The weekdays a weekly rule lands on, sorted Monday first (the start date's weekday when none are set). */
export function weeklyDays(s: Pick<SeriesPattern, "daysOfWeek" | "startDate">): number[] {
  const set = new Set((s.daysOfWeek ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6));
  if (!set.size) set.add(dow(s.startDate));
  return WEEK_ORDER.filter((d) => set.has(d));
}

const mondayOf = (date: string) => addDays(date, -((dow(date) + 6) % 7));
const paused = (d: string, pauses: Pause[] | null | undefined) => !!pauses?.some((p) => d >= p.from && d <= p.to);

/** Every date the rule makes from its start, in order, up to `hi` (no end, count or pauses applied). */
function* candidates(s: SeriesPattern, hi: string): Generator<string> {
  if (s.pattern === "daily") {
    const step = clampInt(s.everyDays, 1, MAX_EVERY.daily, 1);
    for (let d = s.startDate; d <= hi; d = addDays(d, step)) yield d;
    return;
  }
  if (s.pattern === "weekly") {
    const step = clampInt(s.everyWeeks, 1, MAX_EVERY.weekly, 1) * 7;
    const days = weeklyDays(s);
    for (let mon = mondayOf(s.startDate); mon <= hi; mon = addDays(mon, step)) {
      for (const wd of days) {
        const d = addDays(mon, (wd + 6) % 7);
        if (d >= s.startDate && d <= hi) yield d;
      }
    }
    return;
  }
  const step = clampInt(s.everyMonths, 1, MAX_EVERY.monthly, 1);
  const weekday = dow(s.startDate);
  const nth = s.nth ?? nthOf(s.startDate);
  const day = clampInt(s.monthDay, 1, 31, Number(s.startDate.slice(8, 10)));
  for (let month = s.startDate.slice(0, 7); `${month}-01` <= hi; month = nextMonth(month, step)) {
    const d = s.pattern === "monthday" ? monthDayOf(month, day) : nthWeekday(month, weekday, nth);
    if (d && d >= s.startDate && d <= hi) yield d;
  }
}

/**
 * Every date the series lands on in [from, to] (inclusive): never before its start or after its
 * end, never in a pause, and no more than `maxVisits` counted from the start.
 */
export function seriesDates(s: SeriesPattern, from: string, to: string): string[] {
  const hi = s.endDate && s.endDate < to ? s.endDate : to;
  if (from > hi || s.startDate > hi) return [];
  const out: string[] = [];
  let made = 0;
  for (const d of candidates(s, hi)) {
    if (paused(d, s.pauses)) continue;
    made++;
    if (s.maxVisits && made > s.maxVisits) break;
    if (d >= from) out.push(d);
  }
  return out;
}

/** The next `n` visit dates on or after `from` (for the form's preview). */
export function nextDates(s: SeriesPattern, from: string, n: number): string[] {
  return seriesDates(s, from, addDays(from, 3 * 366)).slice(0, n);
}

const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const every = (n: number, unit: string) => (n > 1 ? `Every ${n} ${unit}s` : `Every ${unit}`);

/**
 * "Every week on Tuesday", "Every weekday (Mon–Fri)", "Every 2 weeks on Mon, Wed and Fri",
 * "Every 3 days", "Monthly on the 2nd Tuesday", "Every 3 months on the 15th", "Monthly on the last day".
 */
export function describeSeries(s: Pick<SeriesPattern, "pattern" | "everyWeeks" | "nth" | "startDate" | "everyDays" | "everyMonths" | "daysOfWeek" | "monthDay">): string {
  if (s.pattern === "daily") return every(clampInt(s.everyDays, 1, MAX_EVERY.daily, 1), "day");
  const months = clampInt(s.everyMonths, 1, MAX_EVERY.monthly, 1);
  const monthly = months > 1 ? `Every ${months} months` : "Monthly";
  if (s.pattern === "monthly") return `${monthly} on the ${ORDINAL[Math.min(5, s.nth ?? nthOf(s.startDate))]} ${WEEKDAYS[dow(s.startDate)]}`;
  if (s.pattern === "monthday") {
    const d = clampInt(s.monthDay, 1, 31, Number(s.startDate.slice(8, 10)));
    return `${monthly} on the ${d === 31 ? "last day" : d > 28 ? `${ordinal(d)} (or the last day)` : ordinal(d)}`;
  }
  const weeks = clampInt(s.everyWeeks, 1, MAX_EVERY.weekly, 1);
  const days = weeklyDays(s);
  const key = days.join(",");
  if (weeks === 1 && key === "1,2,3,4,5") return "Every weekday (Mon–Fri)";
  if (weeks === 1 && days.length === 7) return "Every day";
  const on = key === "1,2,3,4,5" ? "on weekdays (Mon–Fri)" : days.length === 7 ? "on every day" : `on ${list(days.map((d) => (days.length > 1 ? WEEKDAYS_SHORT : WEEKDAYS)[d]))}`;
  return `${every(weeks, "week")} ${on}`;
}

/** "Every week on Tuesday, until 5 Mar 2027" style tail: the end, if any. */
export function describeEnd(s: Pick<SeriesPattern, "endDate" | "maxVisits">, fmt: (d: string) => string): string {
  if (s.maxVisits) return `${s.maxVisits} visit${s.maxVisits === 1 ? "" : "s"}${s.endDate ? `, until ${fmt(s.endDate)} at the latest` : ""}`;
  return s.endDate ? `until ${fmt(s.endDate)}` : "";
}

/** Quick repeat choices on the job form ("once" = a single job; "custom" opens the full builder). */
export const REPEAT_CHOICES = [
  { value: "once", label: "Doesn't repeat" },
  { value: "d1", label: "Every day" },
  { value: "wd", label: "Every weekday (Mon–Fri)" },
  { value: "w1", label: "Every week" },
  { value: "w2", label: "Every 2 weeks" },
  { value: "w3", label: "Every 3 weeks" },
  { value: "w4", label: "Every 4 weeks" },
  { value: "m", label: "Monthly (same weekday)" },
  { value: "mlast", label: "Monthly (last weekday)" },
  { value: "md", label: "Monthly (same date)" },
  { value: "custom", label: "Custom…" },
] as const;

const rule = (r: Partial<SeriesRule> & Pick<SeriesRule, "pattern">): SeriesRule =>
  ({ everyWeeks: 1, nth: null, everyDays: 1, everyMonths: 1, daysOfWeek: null, monthDay: null, ...r });

/** A quick repeat choice + start date → the rule to store, or null for a one-off job (or "custom"). */
export function patternFromChoice(choice: string, startDate: string): SeriesRule | null {
  if (choice === "d1") return rule({ pattern: "daily" });
  if (choice === "wd") return rule({ pattern: "weekly", daysOfWeek: [1, 2, 3, 4, 5] });
  if (/^w[1-4]$/.test(choice)) return rule({ pattern: "weekly", everyWeeks: Number(choice.slice(1)) });
  if (choice === "m") return rule({ pattern: "monthly", nth: Math.min(4, nthOf(startDate)) });
  if (choice === "mlast") return rule({ pattern: "monthly", nth: 5 });
  if (choice === "md") return rule({ pattern: "monthday", monthDay: Number(startDate.slice(8, 10)) });
  return null;
}

/** The quick choice that matches a stored rule, or "custom". */
export function choiceOf(s: SeriesRule & { startDate?: string }): string {
  const months = s.everyMonths ?? 1, days = s.daysOfWeek ?? [];
  if (s.pattern === "daily") return (s.everyDays ?? 1) === 1 ? "d1" : "custom";
  if (s.pattern === "monthly") return months === 1 ? (s.nth === 5 ? "mlast" : "m") : "custom";
  if (s.pattern === "monthday") return months === 1 && s.startDate && s.monthDay === Number(s.startDate.slice(8, 10)) ? "md" : "custom";
  const key = [...days].sort().join(",");
  if (s.everyWeeks === 1 && key === "1,2,3,4,5") return "wd";
  const single = !days.length || (days.length === 1 && (!s.startDate || days[0] === dow(s.startDate)));
  return single && s.everyWeeks <= 4 ? `w${s.everyWeeks}` : "custom";
}

/** What the repeat fields of a form hold, read through `get`/`getAll` (FormData or a plain object). */
export type RepeatInput = { get: (k: string) => string | null; getAll: (k: string) => string[] };
export type ParsedRepeat = { rule: SeriesRule; endDate: string | null; maxVisits: number | null };

/**
 * The repeat part of the job / series form → a rule and its end, null for "Doesn't repeat", or a
 * sentence saying what to fix.
 */
export function parseRepeat(f: RepeatInput, startDate: string): { ok: true; value: ParsedRepeat | null } | { ok: false; error: string } {
  const choice = f.get("repeat") ?? "once";
  if (choice === "once") return { ok: true, value: null };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || Number.isNaN(t(startDate))) return { ok: false, error: "Pick the date of the first visit." };
  let r = patternFromChoice(choice, startDate);
  if (!r && choice === "custom") {
    const freq = f.get("freq") as SeriesFreq | null;
    if (freq !== "daily" && freq !== "weekly" && freq !== "monthly") return { ok: false, error: "Pick whether it repeats by day, week or month." };
    const n = Math.round(Number(f.get("every") || 1));
    if (!Number.isFinite(n) || n < 1 || n > MAX_EVERY[freq]) return { ok: false, error: `"Every" must be a number from 1 to ${MAX_EVERY[freq]}.` };
    if (freq === "daily") r = rule({ pattern: "daily", everyDays: n });
    else if (freq === "weekly") {
      const days = [...new Set(f.getAll("days").map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))];
      if (!days.length) return { ok: false, error: "Pick at least one day of the week." };
      r = rule({ pattern: "weekly", everyWeeks: n, daysOfWeek: WEEK_ORDER.filter((d) => days.includes(d)) });
    } else {
      const by = f.get("monthBy") ?? "nth";
      if (by === "day") r = rule({ pattern: "monthday", everyMonths: n, monthDay: Number(startDate.slice(8, 10)) });
      else if (by === "lastday") r = rule({ pattern: "monthday", everyMonths: n, monthDay: 31 });
      else r = rule({ pattern: "monthly", everyMonths: n, nth: by === "last" ? 5 : Math.min(4, nthOf(startDate)) });
    }
  }
  if (!r) return { ok: false, error: "Pick how often it repeats." };
  const ends = f.get("ends") ?? (f.get("endDate") ? "on" : "never");
  let endDate: string | null = null, maxVisits: number | null = null;
  if (ends === "on") {
    endDate = f.get("endDate") || null;
    if (!endDate || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return { ok: false, error: "Pick the end date, or choose \"Never\"." };
    if (endDate < startDate) return { ok: false, error: "The end date is before the first visit. Pick a later end date." };
  } else if (ends === "after") {
    maxVisits = Math.round(Number(f.get("maxVisits")));
    if (!Number.isFinite(maxVisits) || maxVisits < 2 || maxVisits > MAX_VISITS) return { ok: false, error: `The number of visits must be from 2 to ${MAX_VISITS}.` };
  }
  if (!seriesDates({ ...r, startDate, endDate, maxVisits }, startDate, addDays(startDate, 400)).length)
    return { ok: false, error: "That pattern has no visits between the first date and the end. Check the days and the end date." };
  return { ok: true, value: { rule: r, endDate, maxVisits } };
}

/** Check pauses typed on the series page: inside the order, not reversed, at most 20. */
export function cleanPauses(pauses: Pause[]): Pause[] {
  return pauses
    .filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.from) && /^\d{4}-\d{2}-\d{2}$/.test(p.to) && p.from <= p.to)
    .sort((a, b) => a.from.localeCompare(b.from))
    .slice(-20);
}
