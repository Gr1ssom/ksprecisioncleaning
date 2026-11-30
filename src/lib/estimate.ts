// How long a visit takes, from history; how loaded a person's day is. Pure (unit-tested).
import { jobHours, type Availability, type Sched } from "./worktime";

/** How many recent visits the estimate looks at. */
export const HISTORY_VISITS = 10;
/** Planned day when someone hasn't set their available hours for that weekday. */
export const DEFAULT_DAY_HOURS = 8;

export function median(xs: number[]): number | null {
  const s = xs.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export type Estimate = { minutes: number; source: "history" | "tasks"; visits: number } | null;

/**
 * A visit's expected length. `history` = minutes of past closed visits at the same location and
 * service, newest first: the median of the last 10 (so one odd visit doesn't skew it). With no
 * history, the floor plan's task minutes. Rounded to 5 minutes.
 */
export function estimateMinutes(history: number[], taskMinutes: number | null | undefined): Estimate {
  // Ignore anything under 5 minutes or over 16 hours (a forgotten check-out, a test tap).
  const recent = history.filter((m) => m >= 5 && m <= 16 * 60).slice(0, HISTORY_VISITS);
  const med = median(recent);
  const r5 = (m: number) => Math.max(5, Math.round(m / 5) * 5);
  if (med != null) return { minutes: r5(med), source: "history", visits: recent.length };
  if (taskMinutes && taskMinutes > 0) return { minutes: r5(taskMinutes), source: "tasks", visits: 0 };
  return null;
}

/** "2 h 10 min", "45 min". */
export function fmtMinutes(m: number) {
  const h = Math.floor(m / 60), r = Math.round(m % 60);
  return h ? (r ? `${h} h ${r} min` : `${h} h`) : `${r} min`;
}

/** Hours a job takes up on the schedule: the estimate when there is one, else its scheduled length. */
export const loadHours = (job: Sched, est: Estimate) => (est ? est.minutes / 60 : jobHours(job));

/** End time ("HH:MM") a job is expected to finish: its own end time, else start + estimate. */
export function expectedEnd(job: Sched, est: Estimate) {
  if (job.endTime) return job.endTime;
  const [h, m] = job.startTime.split(":").map(Number);
  const end = Math.min(h * 60 + m + Math.round(loadHours(job, est) * 60), 23 * 60 + 59);
  return `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`;
}

/** Hours someone can work on a weekday: their set window, 0 if unavailable, 8 if nothing is set. */
export function dayLimit(av: Availability | undefined) {
  if (!av) return DEFAULT_DAY_HOURS;
  if (!av.available) return 0;
  if (!av.startTime || !av.endTime) return DEFAULT_DAY_HOURS;
  const [sh, sm] = av.startTime.split(":").map(Number), [eh, em] = av.endTime.split(":").map(Number);
  return Math.max(0, (eh * 60 + em - sh * 60 - sm) / 60);
}

/** Is a day overbooked? Estimated job hours over what the person is available for. */
export function overbooked(hours: number, av: Availability | undefined) {
  const limit = dayLimit(av);
  return { hours: Math.round(hours * 10) / 10, limit: Math.round(limit * 10) / 10, over: hours > limit + 0.05, set: !!av };
}
