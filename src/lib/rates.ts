// Pure pay maths with rate history (no database). Unit-tested in tests/rates.test.ts.
// A rate applies from its effectiveFrom day (Chicago) until the next one. Labour rates belong to
// one person; the mileage rate is company-wide and only W-2 employees are paid it.
import { localDate, payWeek } from "./format";
import type { Span } from "./worktime";

export type RateRow = { rate: number; effectiveFrom: string };

/** The rate in force on a day (YYYY-MM-DD): the latest row on or before it, else the fallback. */
export function rateOn(rows: RateRow[], day: string, fallback: number): number {
  let best: RateRow | null = null;
  for (const r of rows) if (r.effectiveFrom <= day && (!best || r.effectiveFrom > best.effectiveFrom)) best = r;
  return best ? Number(best.rate) : fallback;
}

/** The rate in force today and its history, newest first. */
export function history<T extends RateRow>(rows: T[]): T[] {
  return [...rows].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
}

const H = 3_600_000;
const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Pay for paid spans with a rate per day. W-2: hours over `limit` in a pay week (Mon–Sun, Chicago)
 * earn half the week's average rate on top (the 1.5× premium; with one rate it is exactly
 * regular × rate + overtime × 1.5 × rate). 1099 contractors have no overtime: every hour is regular.
 */
export function labourPay(spans: Span[], rateFor: (day: string) => number, opts: { overtime: boolean; limit?: number }) {
  const limit = opts.limit ?? 40;
  const weeks = new Map<string, { hours: number; pay: number }>();
  for (const s of spans) {
    const h = (s.end - s.start) / H;
    if (h <= 0) continue;
    const wk = payWeek(new Date(s.start));
    const w = weeks.get(wk) ?? { hours: 0, pay: 0 };
    w.hours += h;
    w.pay += h * rateFor(localDate(new Date(s.start).toISOString()));
    weeks.set(wk, w);
  }
  let regular = 0, overtime = 0, gross = 0;
  for (const w of weeks.values()) {
    const ot = opts.overtime ? Math.max(0, w.hours - limit) : 0;
    regular += w.hours - ot;
    overtime += ot;
    gross += w.pay + (w.hours ? ot * 0.5 * (w.pay / w.hours) : 0);
  }
  return { regular: r2(regular), overtime: r2(overtime), gross: r2(gross) };
}

/**
 * Miles per day: a manager's figure for the day wins, otherwise the straight-line miles between
 * check-ins. Mileage pay = miles × the mileage rate that day, W-2 only.
 */
export function mileage(byDay: Map<string, number>, overrides: Record<string, number>, rateFor: (day: string) => number, paid: boolean) {
  const days = new Map(byDay);
  for (const [d, m] of Object.entries(overrides)) days.set(d, Number(m));
  let miles = 0, pay = 0;
  for (const [d, m] of days) { miles += m; pay += m * rateFor(d); }
  return { miles: Math.round(miles * 10) / 10, pay: paid ? r2(pay) : 0, days };
}

/** Missouri minimum wage for non-exempt employees (2026). Shown as a warning, never enforced. */
export const MO_MIN_WAGE = 15;
/** 1099-NEC is due for a contractor paid this much or more in a calendar year (payments from 2026). */
export const NEC_THRESHOLD = 2000;
