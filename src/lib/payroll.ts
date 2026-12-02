import "server-only";
import { admin, must } from "./supabase/server";
import { getRules } from "./settings";
import { mileageByDay, paidSpans, type BreakRow, type Rules, type Worked } from "./worktime";
import { labourPay, mileage, rateOn, type RateRow } from "./rates";
import { loadRates } from "./payRates";
import { localDate } from "./format";
import type { PayType, Profile, TimeEntry } from "./types";

export type PayrollRow = {
  userId: string; name: string; email: string; waveEmployeeId: string | null; rate: number;
  regular: number; overtime: number; gross: number; entries: number; unapproved: number;
  miles: number; mileagePay: number;
  /** W-2 employee or 1099 contractor (no overtime, no mileage pay). */
  payType: PayType;
  /** Days whose miles a manager entered by hand. */
  milesEdited: number;
};

type Person = Pick<Profile, "id" | "name" | "email" | "waveEmployeeId" | "hourlyRate"> & { payType?: PayType };
export type PayInput = {
  user: Person; shifts: Worked[]; jobs: Worked[]; breaks: BreakRow[];
  points?: { at: string; lat: number | null; lng: number | null }[];
  /** This person's labour rate history (else hourlyRate throughout). */
  labor?: RateRow[];
  /** Manager-entered miles per Chicago day. */
  milesByDay?: Record<string, number>;
};

/**
 * Pay per employee for shifts that start in [from, to). Paid time follows the owner's rules
 * (Settings): whole shifts or job time only, breaks paid or not. Overtime = over 40 h in a
 * Mon–Sun week, Chicago time.
 */
export async function payrollFor(from: Date, to: Date, approvedOnly: boolean): Promise<PayrollRow[]> {
  const sb = admin();
  const [ur, sr, jr, br, cr, rules, rates] = await Promise.all([
    sb.from("User").select("id, name, email, waveEmployeeId, hourlyRate, payType"),
    sb.from("Shift").select("userId, clockIn, clockOut, approved, miles").gte("clockIn", from.toISOString()).lt("clockIn", to.toISOString()).not("clockOut", "is", null),
    sb.from("TimeEntry").select("userId, clockIn, clockOut, approved").gte("clockIn", from.toISOString()).lt("clockIn", to.toISOString()).not("clockOut", "is", null),
    sb.from("Break").select("userId, startedAt, endedAt").gte("startedAt", from.toISOString()).lt("startedAt", to.toISOString()),
    sb.from("Checkin").select("userId, at, latitude, longitude").gte("at", from.toISOString()).lt("at", to.toISOString()),
    getRules(),
    loadRates(),
  ]);
  const users = must(ur, "team") as Person[];
  const shifts = must(sr, "shifts") as (Worked & { userId: string; miles: number | null })[];
  const jobs = must(jr, "time entries") as (Worked & { userId: string })[];
  const breaks = must(br, "breaks") as (BreakRow & { userId: string })[];
  const checkins = must(cr, "check-ins") as { userId: string; at: string; latitude: number | null; longitude: number | null }[];
  const people: PayInput[] = users.map((u) => ({
    user: u,
    shifts: shifts.filter((s) => s.userId === u.id),
    jobs: jobs.filter((j) => j.userId === u.id),
    breaks: breaks.filter((b) => b.userId === u.id),
    points: checkins.filter((c) => c.userId === u.id).map((c) => ({ at: c.at, lat: c.latitude, lng: c.longitude })),
    labor: rates.labor.get(u.id),
    milesByDay: Object.fromEntries(shifts.filter((s) => s.userId === u.id && s.miles != null).map((s) => [localDate(s.clockIn), Number(s.miles)])),
  })).filter((p) => p.shifts.length || p.jobs.length);
  return computePay(people, rules, approvedOnly, rates.mileage);
}

/**
 * Pure pay maths (unit-tested). Rates follow their history (the rate in force each day); without
 * history, the person's hourly rate and the mileage rule. 1099 contractors get no overtime and no
 * mileage pay.
 */
export function computePay(people: PayInput[], rules: Rules, approvedOnly: boolean, mileageRates: RateRow[] = []): PayrollRow[] {
  return people.map((p) => {
    const spans = paidSpans(p, rules, { approvedOnly });
    const payType: PayType = p.user.payType ?? "W2";
    const w2 = payType === "W2";
    const rate = Number(p.user.hourlyRate);
    const pay = labourPay(spans, (day) => rateOn(p.labor ?? [], day, rate), { overtime: w2 });
    const all = [...p.shifts, ...p.jobs];
    const overrides = p.milesByDay ?? {};
    const m = mileage(mileageByDay(p.points ?? []), overrides, (day) => rateOn(mileageRates, day, rules.mileageRate), w2);
    return {
      userId: p.user.id, name: p.user.name, email: p.user.email, waveEmployeeId: p.user.waveEmployeeId, rate,
      regular: pay.regular, overtime: pay.overtime, gross: pay.gross,
      entries: all.length, unapproved: all.filter((w) => !w.approved).length,
      miles: m.miles, mileagePay: m.pay, payType, milesEdited: Object.keys(overrides).length,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

type Entry = TimeEntry & { user: Pick<Profile, "name" | "email" | "waveEmployeeId" | "hourlyRate"> };
/** Job-time-only payroll (kept for the original tests): each entry is job time, no shifts or breaks. */
export function computePayroll(entries: Entry[], approvedOnly: boolean): PayrollRow[] {
  const by = new Map<string, PayInput>();
  for (const e of entries) {
    const p = by.get(e.userId) ?? { user: { id: e.userId, ...e.user }, shifts: [], jobs: [], breaks: [] };
    p.jobs.push(e);
    by.set(e.userId, p);
  }
  return computePay([...by.values()], { paidDriveTime: false, paidBreaks: false, breakAfterHours: 0, overtimeHours: 40, lateMinutes: 15, lateAlertTo: "both", mileageRate: 0 }, approvedOnly);
}
