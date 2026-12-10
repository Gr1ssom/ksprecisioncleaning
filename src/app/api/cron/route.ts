import { NextResponse, after } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { admin, must } from "@/lib/supabase/server";
import { leads, notify } from "@/lib/notify";
import { getRules, getSetting, setSettings } from "@/lib/settings";
import { topUpSeries } from "@/lib/seriesJobs";
import { getLeadScan, runLeadScan } from "@/lib/leadScan";
import { reorderCheck } from "@/lib/purchasing";
import { fromLocalInput, localDate, today } from "@/lib/format";
import { createMonthlyDrafts, syncWavePaid } from "@/lib/billingRun";
import { sendMonthlySchedules } from "@/lib/monthScheduleData";
import type { Assignment, Shift } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Called by the database every 5 minutes (pg_cron, see the Phase 2 migration) with a key only the
 * database and this server know. Sends reminders before jobs and "not checked in" alerts. Each
 * alert has a dedupe key, so running again never repeats one. Also makes the monthly draft
 * invoices and sends client schedules on the 1st, and checks Wave for paid invoices about once an hour.
 */
export async function POST(req: Request) {
  const sb = admin();
  const row = must(await sb.from("AppSecret").select("value").eq("key", "cron").maybeSingle(), "cron key") as { value: string } | null;
  const given = Buffer.from(req.headers.get("x-cron-key") ?? "");
  const want = Buffer.from(row?.value ?? "");
  if (!row || given.length !== want.length || !timingSafeEqual(given, want)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const rules = await getRules();
  const now = Date.now();
  const jobs = must(await sb.from("Assignment").select("id, userId, date, startTime, status, location:Location(name)")
    .eq("date", today()).eq("status", "SCHEDULED"), "jobs") as unknown as (Assignment & { location: { name: string } })[];
  const managers = await leads(rules.lateAlertTo);
  let reminders = 0, late = 0, long = 0;

  for (const j of jobs) {
    const start = fromLocalInput(`${j.date}T${j.startTime}`).getTime();
    const mins = (start - now) / 60000;
    if (j.userId && mins > 0 && mins <= 35) {
      reminders++;
      await notify([j.userId], { kind: "reminder", title: `Work order at ${j.startTime}: ${j.location.name}`, body: "Starts in about 30 minutes.", url: `/jobs/${j.id}`, dedupe: `remind:${j.id}:${j.date}:${j.startTime}` });
    }
    // Late: past start + grace, but not hours later (no alerts for long-past jobs).
    if (mins <= -rules.lateMinutes && mins > -6 * 60) {
      late++;
      if (j.userId) {
        await notify([j.userId], { kind: "late", title: `You haven't checked in at ${j.location.name}`, body: `It started at ${j.startTime}. Check in when you arrive.`, url: `/jobs/${j.id}`, dedupe: `late:${j.id}:${j.date}:${j.startTime}` });
        await notify(managers.filter((id) => id !== j.userId), { kind: "late", title: `Not checked in: ${j.location.name}`, body: `Started at ${j.startTime}, no check-in yet.`, url: `/jobs/${j.id}`, dedupe: `late:${j.id}:${j.date}:${j.startTime}` });
      } else {
        await notify(managers, { kind: "late", title: `Open shift not covered: ${j.location.name}`, body: `Started at ${j.startTime} with nobody assigned.`, url: `/jobs/${j.id}`, dedupe: `late:${j.id}:${j.date}:${j.startTime}` });
      }
    }
  }

  // Forgot to end the day: a nudge after 12 hours on the clock.
  const open = must(await sb.from("Shift").select("id, userId, clockIn").is("clockOut", null).lt("clockIn", new Date(now - 12 * 3600_000).toISOString()), "open days") as Pick<Shift, "id" | "userId" | "clockIn">[];
  for (const s of open) {
    long++;
    await notify([s.userId], { kind: "long_shift", title: "Still working?", body: "You've been on the clock for 12+ hours. End your day if you're done.", url: "/dashboard", dedupe: `long:${s.id}` });
  }
  // Month start (Chicago): draft invoices for last month's visits, once (the run is claimed per month).
  // About once an hour: mark sent invoices paid when Wave says so (skipped without Wave).
  const errors: string[] = [];
  let drafts: unknown = null, wave: unknown = null, schedules: unknown = null;
  const day = localDate(new Date(now));
  if (day.endsWith("-01")) {
    try { drafts = await createMonthlyDrafts(null, { claim: true, day }); } catch (e) { errors.push(`Monthly draft invoices failed: ${(e as Error).message}`); }
    // Each client's schedule for the month starting today (only when the switch is on; each client once).
    try { schedules = await sendMonthlySchedules(day.slice(0, 7)); } catch (e) { errors.push(`Sending monthly client schedules failed: ${(e as Error).message}`); }
  }
  if (new Date(now).getUTCMinutes() < 5) {
    try { wave = await syncWavePaid(null); } catch (e) { errors.push(`Checking Wave for paid invoices failed: ${(e as Error).message}`); }
  }
  // Once a Chicago day: top up repeating jobs to 8 weeks ahead (each slot is made once, so a
  // repeat run adds nothing) and put anything low on the depots' draft purchase orders.
  let series: number | null = null, reorder: number | null = null;
  if ((await getSetting<string>("dailyPlanRun")) !== day) {
    await setSettings({ dailyPlanRun: day });
    try { series = await topUpSeries(); } catch (e) { errors.push(`Topping up repeating work orders failed: ${(e as Error).message}`); }
    reorder = await reorderCheck();
    // The lead scan searches the web for a minute or two: it runs after this reply and never throws.
    const scan = await getLeadScan();
    if (scan.enabled && scan.areas.length) after(async () => { await runLeadScan(); });
  }
  // Thrown after the alerts went out, so the error lands on Activity without blocking them.
  if (errors.length) throw new Error(errors.join(" "));
  return NextResponse.json({ ok: true, reminders, late, long, drafts, wave, schedules, series, reorder });
}
