import "server-only";
import { admin, must } from "./supabase/server";
import { fromLocalInput, localDate, today } from "./format";
import { getRules } from "./settings";
import { rateBook } from "./pricing";
import { payrollFor } from "./payroll";
import { qualityByKey, type QualityRow, type RoomResult } from "./quality";
import { lastWeeks, mondayOf, onTime, weeklyLabour, type LabourPerson, type WeekLabour } from "./trends";
import type { BreakRow, Worked } from "./worktime";

const addDays = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400_000).toISOString().slice(0, 10);

type Visit = { id: string; userId: string | null; locationId: string; serviceTypeId: string | null; date: string; startTime: string; status: string; noCharge: boolean; location: { clientId: string | null } };

/** Completed visits since a date with their first site check-in (for on-time), price inputs and supplies. */
async function visitsSince(from: string) {
  const sb = admin();
  const visits = must(await sb.from("Assignment").select("id, userId, locationId, serviceTypeId, date, startTime, status, noCharge, location:Location(clientId)")
    .gte("date", from).lte("date", today()).eq("status", "COMPLETED").limit(5000), "visits") as unknown as Visit[];
  const ids = visits.map((v) => v.id);
  const chunks = Array.from({ length: Math.ceil(ids.length / 300) }, (_, i) => ids.slice(i * 300, i * 300 + 300));
  const [ci, te, sm] = await Promise.all([
    Promise.all(chunks.map((c) => sb.from("Checkin").select("assignmentId, at").eq("type", "SITE_IN").in("assignmentId", c))),
    Promise.all(chunks.map((c) => sb.from("TimeEntry").select("assignmentId, userId, clockIn, clockOut").in("assignmentId", c).not("clockOut", "is", null))),
    Promise.all(chunks.map((c) => sb.from("StockMovement").select("assignmentId, delta, supply:Supply(unitCost)").eq("reason", "PICKUP").in("assignmentId", c))),
  ]);
  const firstIn = new Map<string, string>();
  for (const r of ci.flatMap((x) => must(x, "check-ins") as { assignmentId: string; at: string }[])) {
    const prev = firstIn.get(r.assignmentId);
    if (!prev || r.at < prev) firstIn.set(r.assignmentId, r.at);
  }
  const jobHours = new Map<string, { userId: string; hours: number }>();
  for (const r of te.flatMap((x) => must(x, "job time") as { assignmentId: string; userId: string; clockIn: string; clockOut: string }[]))
    jobHours.set(r.assignmentId, { userId: r.userId, hours: (Date.parse(r.clockOut) - Date.parse(r.clockIn)) / 3_600_000 });
  const supplies = new Map<string, number>();
  for (const r of sm.flatMap((x) => must(x, "supplies") as unknown as { assignmentId: string; delta: number; supply: { unitCost: number } }[]))
    supplies.set(r.assignmentId, (supplies.get(r.assignmentId) ?? 0) + -r.delta * Number(r.supply.unitCost));
  return { visits, firstIn, jobHours, supplies };
}

/** Paid time per person since an instant (closed shifts, job time and breaks), for labour cost. */
async function labourSince(from: Date) {
  const sb = admin();
  const iso = from.toISOString();
  const [ur, sr, jr, br] = await Promise.all([
    sb.from("User").select("id, name, hourlyRate"),
    sb.from("Shift").select("userId, clockIn, clockOut, approved").gte("clockIn", iso).not("clockOut", "is", null),
    sb.from("TimeEntry").select("userId, clockIn, clockOut, approved").gte("clockIn", iso).not("clockOut", "is", null),
    sb.from("Break").select("userId, startedAt, endedAt").gte("startedAt", iso),
  ]);
  const users = must(ur, "team") as { id: string; name: string; hourlyRate: number }[];
  const shifts = must(sr, "shifts") as (Worked & { userId: string })[], jobs = must(jr, "job time") as (Worked & { userId: string })[], breaks = must(br, "breaks") as (BreakRow & { userId: string })[];
  return users.map((u): LabourPerson & { id: string } => ({
    id: u.id, rate: Number(u.hourlyRate),
    shifts: shifts.filter((x) => x.userId === u.id), jobs: jobs.filter((x) => x.userId === u.id), breaks: breaks.filter((x) => x.userId === u.id),
  }));
}

export type WeekRow = WeekLabour & { week: string; revenue: number; labourPct: number | null; onTime: number | null; arrivals: number; quality: number | null };
export type ClientRow = { clientId: string; name: string; visits: number; revenue: number; labour: number; supplies: number; margin: number; marginPct: number | null; unpriced: number };

/**
 * Owner trends for the last `n` weeks (Mon–Sun, Chicago): revenue from invoices sent or paid
 * (by issue date), labour cost from paid time (paidSpans, overtime 1.5×), labour %, on-time
 * arrival, people working, quality (Phase 3 inspections + client ratings), and margin per client.
 */
export async function ownerTrends(n: number) {
  const sb = admin();
  const weeks = lastWeeks(n, today());
  const fromDate = weeks[0];
  const from = fromLocalInput(`${fromDate}T00:00`);
  const [rules, invRes, labour, v, rate, cr, qr, fr] = await Promise.all([
    getRules(),
    sb.from("Invoice").select("total, issueDate, status").in("status", ["SENT", "PAID"]).gte("issueDate", fromDate),
    labourSince(from),
    visitsSince(fromDate),
    rateBook(),
    sb.from("Client").select("id, name"),
    sb.from("InspectionRoom").select("result, inspection:Inspection!inner(completedAt)").not("inspection.completedAt", "is", null).gte("inspection.completedAt", from.toISOString()),
    sb.from("VisitFeedback").select("rating, updatedAt").gte("updatedAt", from.toISOString()),
  ]);
  const lab = weeklyLabour(labour, rules, weeks);
  const revenue = new Map<string, number>();
  for (const i of must(invRes, "invoices") as { total: number; issueDate: string }[]) {
    const w = mondayOf(i.issueDate);
    revenue.set(w, (revenue.get(w) ?? 0) + Number(i.total));
  }
  const arrivals = new Map<string, { on: number; all: number }>();
  for (const x of v.visits) {
    const at = v.firstIn.get(x.id);
    if (!at) continue;
    const w = mondayOf(x.date), a = arrivals.get(w) ?? { on: 0, all: 0 };
    a.all++; if (onTime(x, at, rules.lateMinutes)) a.on++;
    arrivals.set(w, a);
  }
  const rooms = must(qr, "inspections") as unknown as { result: RoomResult; inspection: { completedAt: string } }[];
  const ratings = must(fr, "ratings") as { rating: number; updatedAt: string }[];
  const quality = qualityByKey(rooms.map((r) => ({ key: mondayOf(localDate(r.inspection.completedAt)), result: r.result })), ratings.map((r) => ({ key: mondayOf(localDate(r.updatedAt)), rating: r.rating })));

  const rows: WeekRow[] = weeks.map((w) => {
    const l = lab.get(w)!, rev = Math.round((revenue.get(w) ?? 0) * 100) / 100, a = arrivals.get(w);
    return { week: w, ...l, revenue: rev, labourPct: rev > 0 ? Math.round((l.cost / rev) * 100) : null, onTime: a?.all ? Math.round((a.on / a.all) * 100) : null, arrivals: a?.all ?? 0, quality: quality.get(w)?.score ?? null };
  });

  // Margin per client: priced visits (never no-charge re-cleans) less job time × pay rate and supplies used.
  const rates = new Map(labour.map((p) => [p.id, p.rate]));
  const names = new Map((must(cr, "clients") as { id: string; name: string }[]).map((c) => [c.id, c.name]));
  const byClient = new Map<string, ClientRow>();
  for (const x of v.visits) {
    const cid = x.location.clientId;
    if (!cid) continue;
    const r = byClient.get(cid) ?? { clientId: cid, name: names.get(cid) ?? "Client", visits: 0, revenue: 0, labour: 0, supplies: 0, margin: 0, marginPct: null, unpriced: 0 };
    const price = x.noCharge ? 0 : rate(cid, x.serviceTypeId);
    r.visits++;
    if (price == null) r.unpriced++; else r.revenue += price;
    const jh = v.jobHours.get(x.id);
    if (jh) r.labour += jh.hours * (rates.get(jh.userId) ?? 0);
    r.supplies += v.supplies.get(x.id) ?? 0;
    byClient.set(cid, r);
  }
  const clients = [...byClient.values()].map((r) => {
    const margin = r.revenue - r.labour - r.supplies;
    return { ...r, revenue: round2(r.revenue), labour: round2(r.labour), supplies: round2(r.supplies), margin: round2(margin), marginPct: r.revenue > 0 ? Math.round((margin / r.revenue) * 100) : null };
  }).sort((a, b) => b.revenue - a.revenue);
  return { weeks, rows, clients, lateMinutes: rules.lateMinutes };
}
const round2 = (v: number) => Math.round(v * 100) / 100;

export type PersonRow = {
  userId: string; name: string; active: boolean; rate: number;
  regular: number; overtime: number; gross: number;
  jobs: number; onTime: number | null; arrivals: number;
  /** Their closed room time against each room's usual time (100 = usual, under 100 = quicker). */
  roomVsUsual: number | null; roomVisits: number;
  issues: number;
  quality: QualityRow | null;
};

/** Pay and performance per cleaner over the last `days` days (owner). */
export async function peopleFigures(days: number): Promise<{ rows: PersonRow[]; from: string; lateMinutes: number }> {
  const sb = admin();
  const fromDate = addDays(today(), -days + 1);
  const from = fromLocalInput(`${fromDate}T00:00`);
  const [rules, pay, ur, v, ir, rs, qr, fr] = await Promise.all([
    getRules(),
    payrollFor(from, new Date(), false),
    sb.from("User").select("id, name, active, hourlyRate, role").order("name"),
    visitsSince(fromDate),
    sb.from("Issue").select("reportedById").gte("createdAt", from.toISOString()).not("reportedById", "is", null),
    sb.from("RoomSession").select("userId, roomId, assignmentId, startedAt, endedAt").gte("startedAt", from.toISOString()).not("endedAt", "is", null),
    sb.from("InspectionRoom").select("result, inspection:Inspection!inner(cleanerId, completedAt)").not("inspection.completedAt", "is", null).gte("inspection.completedAt", from.toISOString()),
    sb.from("VisitFeedback").select("rating, cleanerId").gte("updatedAt", from.toISOString()),
  ]);
  const users = must(ur, "team") as { id: string; name: string; active: boolean; hourlyRate: number; role: string }[];
  const issues = must(ir, "issues") as { reportedById: string }[];
  const sessions = must(rs, "room timers") as { userId: string; roomId: string; assignmentId: string; startedAt: string; endedAt: string }[];
  // "Usual" per room = its average minutes per visit over all closed timers (everyone, all time).
  const roomIds = [...new Set(sessions.map((s) => s.roomId))];
  const usual = new Map<string, number>();
  if (roomIds.length) {
    const hist = must(await sb.from("RoomSession").select("roomId, assignmentId, startedAt, endedAt").in("roomId", roomIds).not("endedAt", "is", null), "room history") as { roomId: string; assignmentId: string; startedAt: string; endedAt: string }[];
    const acc = new Map<string, { min: number; visits: Set<string> }>();
    for (const h of hist) {
      const a = acc.get(h.roomId) ?? { min: 0, visits: new Set<string>() };
      a.min += (Date.parse(h.endedAt) - Date.parse(h.startedAt)) / 60000; a.visits.add(h.assignmentId);
      acc.set(h.roomId, a);
    }
    for (const [k, a] of acc) usual.set(k, a.min / a.visits.size);
  }
  const quality = qualityByKey(
    (must(qr, "inspections") as unknown as { result: RoomResult; inspection: { cleanerId: string | null } }[]).map((x) => ({ key: x.inspection.cleanerId, result: x.result })),
    (must(fr, "ratings") as { rating: number; cleanerId: string | null }[]).map((x) => ({ key: x.cleanerId, rating: x.rating })),
  );

  const rows = users.map((u): PersonRow => {
    const p = pay.find((x) => x.userId === u.id);
    const mine = v.visits.filter((x) => x.userId === u.id);
    let on = 0, arrivals = 0;
    for (const x of mine) { const at = v.firstIn.get(x.id); if (at) { arrivals++; if (onTime(x, at, rules.lateMinutes)) on++; } }
    // Their minutes per room visit vs that room's usual.
    const perVisit = new Map<string, { roomId: string; min: number }>();
    for (const s of sessions.filter((x) => x.userId === u.id)) {
      const k = `${s.assignmentId}|${s.roomId}`, e = perVisit.get(k) ?? { roomId: s.roomId, min: 0 };
      e.min += (Date.parse(s.endedAt) - Date.parse(s.startedAt)) / 60000; perVisit.set(k, e);
    }
    let theirs = 0, base = 0;
    for (const e of perVisit.values()) { const us = usual.get(e.roomId); if (us) { theirs += e.min; base += us; } }
    return {
      userId: u.id, name: u.name, active: u.active, rate: Number(u.hourlyRate),
      regular: p?.regular ?? 0, overtime: p?.overtime ?? 0, gross: p?.gross ?? 0,
      jobs: mine.length, onTime: arrivals ? Math.round((on / arrivals) * 100) : null, arrivals,
      roomVsUsual: base > 0 ? Math.round((theirs / base) * 100) : null, roomVisits: perVisit.size,
      issues: issues.filter((i) => i.reportedById === u.id).length,
      quality: quality.get(u.id) ?? null,
    };
  }).filter((r) => r.active || r.regular + r.overtime > 0 || r.jobs > 0);
  return { rows, from: fromDate, lateMinutes: rules.lateMinutes };
}
