// A client's monthly schedule: the month's dates, and which dates and times a visit could move to.
// Pure (no server-only), unit-tested. Used by the portal page, the client's answer and the
// manager's accept, so all three agree on what "free" means.
import { weekdayOf, type Availability, type TimeOffRow } from "./worktime";

/** Minutes between the start times offered. */
export const SLOT_STEP = 30;
/** Hours offered when the cleaner has no set hours for that weekday (start no earlier, finish no later). */
export const DAY_FIRST = "07:00";
export const DAY_LAST = "21:00";
/** A visit can move to tomorrow at the earliest. */
export const MIN_NOTICE_DAYS = 1;
/** Length used when a visit has no end time and no estimate. */
export const DEFAULT_VISIT_MINUTES = 180;
export const COMMENT_MAX = 1000;

export type NoticeStatus = "SENT" | "CONFIRMED" | "CHANGES" | "REVIEWED";
export const NOTICE_LABEL: Record<NoticeStatus | "NOT_SENT", string> = {
  NOT_SENT: "not sent", SENT: "waiting for client", CONFIRMED: "confirmed", CHANGES: "changes asked", REVIEWED: "reviewed",
};

// ---------- Months and dates ----------
export const isMonth = (s: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
export const monthOf = (date: string) => date.slice(0, 7);
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (date: string, n: number) => day(Date.parse(date + "T00:00:00Z") + n * 86_400_000);

/** First and last day of a "YYYY-MM" month. */
export function monthBounds(month: string) {
  const [y, m] = month.split("-").map(Number);
  return { first: `${month}-01`, last: day(Date.UTC(y, m, 0)) };
}
/** The month n months after (or before) this one. */
export function shiftMonth(month: string, n: number) {
  const [y, m] = month.split("-").map(Number);
  return day(Date.UTC(y, m - 1 + n, 1)).slice(0, 7);
}
export function monthLabel(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}
/** Every date in the month. */
export function monthDays(month: string) {
  const { first, last } = monthBounds(month);
  const out: string[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) out.push(d);
  return out;
}
/** The month as calendar weeks, Monday first; null pads the first and last week. */
export function monthWeeks(month: string): (string | null)[][] {
  const days = monthDays(month);
  const cells: (string | null)[] = [...Array(weekdayOf(days[0])).fill(null), ...days];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

// ---------- Times ----------
export const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
export const toTime = (n: number) => `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
const isTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
/** "13:30" → "1:30 PM", for clients. */
export function fmt12(t: string) {
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
/** Minutes a visit takes: its set end, else the estimate, else 3 hours. */
export function visitMinutes(startTime: string, endTime: string | null, estimate: number | null | undefined) {
  if (endTime && isTime(endTime) && toMin(endTime) > toMin(startTime)) return toMin(endTime) - toMin(startTime);
  return estimate && estimate > 0 ? Math.round(estimate) : DEFAULT_VISIT_MINUTES;
}

// ---------- Who is free ----------
/** A job already on someone's calendar: date, start and length in minutes. */
export type Booked = { id: string; date: string; start: string; minutes: number };
export type Person = { id: string; timeOff: TimeOffRow[]; availability: Availability[]; jobs: Booked[] };

/**
 * Could this person take a visit of `minutes` starting `date` at `start`? Not when they have time
 * off (approved, or asked for and not decided), don't work that weekday, it falls outside their
 * hours (or 7am–9pm when none are set), or it overlaps another of their work orders. `skip` is
 * the visit being moved: its current slot doesn't count against it.
 */
export function personFree(p: Person, date: string, start: string, minutes: number, skip: string | null): boolean {
  if (p.timeOff.some((o) => (o.status === "APPROVED" || o.status === "PENDING") && o.startDate <= date && date <= o.endDate)) return false;
  const av = p.availability.find((a) => a.weekday === weekdayOf(date));
  if (av && !av.available) return false;
  const from = av?.startTime ? toMin(av.startTime) : toMin(DAY_FIRST);
  const until = av?.endTime ? toMin(av.endTime) : toMin(DAY_LAST);
  const s = toMin(start), e = s + minutes;
  if (s < from || e > until) return false;
  return !p.jobs.some((j) => j.id !== skip && j.date === date && toMin(j.start) < e && s < toMin(j.start) + j.minutes);
}

/** Candidate start times in a day, every SLOT_STEP minutes; personFree() narrows them to working hours. */
export function dayStarts(minutes: number) {
  const out: string[] = [];
  for (let s = 0; s + minutes <= 24 * 60; s += SLOT_STEP) out.push(toTime(s));
  return out;
}

export type MovableVisit = { id: string; date: string; startTime: string; minutes: number; locationId: string };
export type SlotRules = {
  /** The visit's cleaner, or for an open shift everyone who could take it. Free if any one of them is. */
  people: Person[];
  /** Dates the same location already has another visit (not cancelled): never offered. */
  locationDates: { id: string; date: string }[];
  /** Today's date (Chicago). */
  today: string;
};

/** Open start times for a visit on one date (empty = that date is booked out). */
export function freeTimes(v: MovableVisit, date: string, r: SlotRules): string[] {
  if (date < addDays(r.today, MIN_NOTICE_DAYS)) return [];
  if (r.locationDates.some((x) => x.id !== v.id && x.date === date)) return [];
  if (!r.people.length) return [];
  return dayStarts(v.minutes).filter((t) => !(date === v.date && t === v.startTime) && r.people.some((p) => personFree(p, date, t, v.minutes, v.id)));
}

/** Open times for every date of the month: { "2027-01-14": ["09:00", …] }. Dates with none are left out. */
export function openDays(v: MovableVisit, month: string, r: SlotRules): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const d of monthDays(month)) { const t = freeTimes(v, d, r); if (t.length) out[d] = t; }
  return out;
}

/** Why a visit can't move to this date and time, or null when it's open. */
export function moveProblem(v: MovableVisit, month: string, to: { date: string; time: string }, r: SlotRules): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(to.date) || !isTime(to.time)) return "Pick a date and a time from the calendar.";
  if (monthOf(to.date) !== month) return `Pick a date in ${monthLabel(month)}.`;
  if (to.date === v.date && to.time === v.startTime) return "That's when the visit already is.";
  if (to.date < addDays(r.today, MIN_NOTICE_DAYS)) return "Pick a date from tomorrow on.";
  if (!freeTimes(v, to.date, r).includes(to.time)) return `${fmt12(to.time)} on that date was just booked. Pick another open time.`;
  return null;
}

// ---------- The client's answer ----------
export type Answer = { intent: "confirm" | "changes"; comment: string | null; moves: { assignmentId: string; date: string; time: string }[] };

/**
 * Read the portal form: intent ("confirm" or "changes"), a note, and move_<visitId> = "YYYY-MM-DD HH:MM"
 * for each visit to move. "Looks good" with moves or "Send changes" with nothing to send is refused.
 */
export function parseAnswer(entries: Record<string, unknown>): { ok: true; value: Answer } | { ok: false; error: string } {
  const intent = entries.intent === "confirm" ? "confirm" : entries.intent === "changes" ? "changes" : null;
  if (!intent) return { ok: false, error: "Tap “Looks good” or “Send changes”." };
  const comment = String(entries.comment ?? "").trim().slice(0, COMMENT_MAX) || null;
  const moves: Answer["moves"] = [];
  for (const [k, v] of Object.entries(entries)) {
    if (!k.startsWith("move_") || typeof v !== "string" || !v.trim()) continue;
    const [date, time] = v.trim().split(" ");
    moves.push({ assignmentId: k.slice(5), date: date ?? "", time: time ?? "" });
  }
  if (intent === "confirm" && moves.length) return { ok: false, error: "You picked new dates. Tap “Send changes” to send them." };
  if (intent === "changes" && !moves.length && !comment) return { ok: false, error: "Pick a new date for a visit or write us a note, then send." };
  return { ok: true, value: { intent, comment, moves } };
}
