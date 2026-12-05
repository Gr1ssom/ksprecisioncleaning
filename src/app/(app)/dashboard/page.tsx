import { Navigation, ShoppingCart } from "lucide-react";
import { CalendarClock, Clock, MapPin, Megaphone, Package, TriangleAlert, UserSearch } from "lucide-react";
import { ShiftCard } from "@/components/ShiftCard";
import { weekHours, weekOf } from "@/lib/work";
import { getRules } from "@/lib/settings";
import { payrollFor } from "@/lib/payroll";
import { weekdayOf, type Availability } from "@/lib/worktime";
import { estimatesFor, estKey } from "@/lib/estimates";
import { loadHours, overbooked } from "@/lib/estimate";
import Link from "next/link";
import { admin, must } from "@/lib/supabase/server";
import type { Announcement, Assignment, Checkin, Invoice, Location, Profile, Shift, StockLevel, Supply, SupplyDepot, TimeEntry } from "@/lib/types";
import { postAnnouncement } from "@/app/actions/manage";
import { rateBook } from "@/lib/pricing";
import { requireUser } from "@/lib/auth";
import { Badge, Empty, FenceBadge, PageHeader, Stat } from "@/components/ui";
import { APP_TZ, fmtDate, fmtDateTime, fmtTime, hoursBetween, localDate, money, today, todayUTC } from "@/lib/format";
import { scopeOf } from "@/lib/access";
import { isField, type Role } from "@/lib/session";
import { getTrainingRule, loadTraining } from "@/lib/training";
import { onboardingProgress } from "@/lib/trainingRules";
import { Onboarding } from "../team/training/PersonTraining";
import type { Scope } from "@/lib/scopeRules";

export const dynamic = "force-dynamic";

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const user = await requireUser();
  const { error } = await searchParams;
  const announcements = must(await admin().from("Announcement").select("*").order("createdAt", { ascending: false }).limit(2), "announcements") as Announcement[];
  return (
    <>
      <PageHeader title={`Hi, ${user.name.split(" ")[0]}`} subtitle={new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: APP_TZ })} />
      {error && <div className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {announcements.map((a) => (
        <div key={a.id} className="mb-4 rounded-xl border border-brand-100 bg-brand-50 p-4 text-sm">
          <div className="font-semibold text-slate-900"><Megaphone className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />{a.title}</div>
          <div className="mt-1 text-slate-700">{a.body}</div>
        </div>
      ))}
      {isField(user.role) ? <StaffDash userId={user.id} role={user.role} /> : (
        <>
          <ManagerDash owner={user.role === "OWNER"} scope={await scopeOf(user.id, user.role)} />
          <LeadsWidget />
        </>
      )}
    </>
  );
}

async function StaffDash({ userId, role }: { userId: string; role: Role }) {
  const sb = admin();
  const scope = await scopeOf(userId, role);
  const J = "*, location:Location(name, address), serviceType:ServiceType(name)";
  const [r1, r2, r3, r4, r5, training, rule] = await Promise.all([
    sb.from("Assignment").select(J).eq("userId", userId).eq("date", today()).neq("status", "CANCELLED").order("startTime"),
    sb.from("Assignment").select(J).eq("userId", userId).gt("date", today()).lte("date", today(7)).eq("status", "SCHEDULED").order("date").order("startTime"),
    sb.from("TimeEntry").select("*, assignment:Assignment(location:Location(name))").eq("userId", userId).is("clockOut", null).limit(1).maybeSingle(),
    weekHours([userId]),
    sb.from("Assignment").select(J).is("userId", null).gte("date", today()).eq("status", "SCHEDULED").order("date").order("startTime").limit(30),
    loadTraining([userId]),
    getTrainingRule(),
  ]);
  const onboarding = onboardingProgress(training.steps, training.done.map((d) => d.stepId));
  // When sign-offs are required, staff only see open shifts where they are signed off.
  const signed = new Set(training.signoffs.map((x) => x.locationId));
  const trained = (locationId: string) => rule !== "require" || role !== "STAFF" || signed.has(locationId);
  const jobs = must(r1, "jobs") as JobRow[];
  const upcoming = must(r2, "upcoming") as JobRow[];
  const active = must(r3, "clock") as (TimeEntry & { assignment: { location: Pick<Location, "name"> } | null }) | null;

  // Open shifts this person may ask for (inside their limit, if they have one).
  const open = (must(r5, "open shifts") as JobRow[]).filter((j) => (!scope || scope.locationIds.includes(j.locationId)) && trained(j.locationId)).slice(0, 4);
  const hoursThisWeek = r4[userId] ?? 0;
  return (
    <div className="space-y-5">
      <ShiftCard userId={userId} back="/dashboard" />
      {active?.assignment ? (
        <Link href={`/jobs/${active.assignmentId}`} className="block rounded-xl bg-emerald-600 p-4 text-white shadow">
          <div className="text-xs font-semibold uppercase opacity-80">On the clock</div>
          <div className="text-lg font-bold">{active.assignment.location.name}</div>
          <div className="text-sm opacity-90">Since {fmtTime(active.clockIn)} · tap to open the room map</div>
        </Link>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <Link href="/checkin?mode=pickup" className="card text-center hover:border-brand-500"><Package className="mx-auto h-7 w-7" strokeWidth={1.5} /><div className="mt-2 text-sm font-semibold uppercase tracking-wider">Supply pickup</div></Link>
          <Link href="/checkin?mode=site" className="card text-center hover:border-brand-500"><MapPin className="mx-auto h-7 w-7" strokeWidth={1.5} /><div className="mt-2 text-sm font-semibold uppercase tracking-wider">Arrive at site</div></Link>
        </div>
      )}
      {onboarding.total > 0 && !onboarding.complete && (
        <section id="onboarding" className="card scroll-mt-20">
          <Onboarding userId={userId} steps={training.steps} done={training.done} canTick back="/dashboard#onboarding" title="Getting started" />
        </section>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Stat label="Work orders today" value={jobs.length} />
        <Stat label="Hours this week" value={hoursThisWeek.toFixed(1)} href="/time" />
        <Stat label="Next 7 days" value={upcoming.length} hint="scheduled work orders" />
      </div>
      <section>
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="h2">Today</h2>
          {jobs.length > 0 && <Link href="/jobs/route" className="btn-secondary"><Navigation className="h-4 w-4" />Route for the day</Link>}
        </div>
        {jobs.length ? <JobList jobs={jobs} /> : <Empty>No work orders today. Enjoy the day off!</Empty>}
      </section>
      {upcoming.length > 0 && (
        <section>
          <h2 className="h2 mb-2">Coming up</h2>
          <JobList jobs={upcoming} showDate />
        </section>
      )}
      {open.length > 0 && (
        <section>
          <h2 className="h2 mb-2">Open shifts</h2>
          <p className="muted mb-2">Open one and tap &quot;Ask for this shift&quot;. Your manager approves it.</p>
          <JobList jobs={open} showDate />
        </section>
      )}
    </div>
  );
}

type JobRow = Assignment & { location: { name: string; address?: string }; user?: { name: string } | null; serviceType?: { name: string } | null };
function JobList({ jobs, showDate, showUser }: { jobs: JobRow[]; showDate?: boolean; showUser?: boolean }) {
  return (
    <div className="space-y-2">
      {jobs.map((j) => {
        const t = j.tasks ?? [];
        return (
          <div key={j.id} className="card flex items-center justify-between gap-3 hover:border-brand-500">
            <Link href={`/jobs/${j.id}`} className="min-w-0 flex-1 py-1">
              <div className="truncate font-semibold">{j.location.name}</div>
              <div className="truncate text-xs text-slate-500">
                {j.serviceType && `${j.serviceType.name} · `}{showDate && `${fmtDate(j.date)} · `}{j.startTime}{j.endTime ? `–${j.endTime}` : ""}
                {showUser && ` · ${j.user?.name ?? "Unassigned"}`}
              </div>
            </Link>
            <div className="flex shrink-0 items-center gap-2">
              {t.length > 0 && <span className="text-xs text-slate-500">{t.filter((x) => x.done).length}/{t.length}</span>}
              <Badge value={j.status} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

async function ManagerDash({ owner, scope }: { owner: boolean; scope: Scope }) {
  const sb = admin();
  const monthStart = today().slice(0, 8) + "01";
  const lastMonthStart = new Date(Date.parse(monthStart + "T00:00:00Z") - 86400_000).toISOString().slice(0, 8) + "01";
  const wk = weekOf();
  // Everything that doesn't depend on another answer loads at once (each query is a round trip).
  const [r1, r2, r3, r4, r5, r6, r7, r8, r10, r11, r12, r13, r14, r9, rErrors, rAsks, rules, rate, laborMonth, laborLast] = await Promise.all([
    sb.from("Assignment").select("*, location:Location(name), user:User!Assignment_userId_fkey(name), serviceType:ServiceType(name)").eq("date", today()).neq("status", "CANCELLED").order("startTime"),
    sb.from("TimeEntry").select("*, user:User!TimeEntry_userId_fkey(name), assignment:Assignment(locationId, location:Location(name))").is("clockOut", null),
    sb.from("Checkin").select("*, user:User(name), location:Location(name), depot:SupplyDepot(name)").eq("withinFence", false).gte("at", todayUTC(-7).toISOString()).order("at", { ascending: false }).limit(40),
    sb.from("Issue").select("locationId").eq("status", "OPEN"),
    sb.from("StockLevel").select("*, supply:Supply(name, reorderAt), depot:SupplyDepot(name)"),
    sb.from("TimeEntry").select("id, assignment:Assignment(locationId)").eq("approved", false).not("clockOut", "is", null),
    sb.from("Invoice").select("status, total, issueDate, paidAt, clientId").in("status", ["SENT", "PAID"]),
    sb.from("Assignment").select("locationId, serviceTypeId, location:Location!inner(clientId)").eq("status", "COMPLETED").is("invoiceId", null).eq("noCharge", false).not("location.clientId", "is", null),
    sb.from("Shift").select("*, user:User!Shift_userId_fkey(name)").is("clockOut", null),
    sb.from("TimeOff").select("id", { count: "exact", head: true }).eq("status", "PENDING"),
    sb.from("ShiftClaim").select("id", { count: "exact", head: true }).eq("status", "PENDING"),
    sb.from("Shift").select("id", { count: "exact", head: true }).eq("approved", false).not("clockOut", "is", null),
    sb.from("Assignment").select("userId, locationId, serviceTypeId, date, startTime, endTime").gte("date", today()).lte("date", wk.sunday).eq("status", "SCHEDULED").not("userId", "is", null),
    // Owner only: profit by client needs pay rates.
    owner ? sb.from("Assignment").select("serviceTypeId, location:Location!inner(clientId, client:Client(name)), timeEntry:TimeEntry(clockIn, clockOut, user:User!TimeEntry_userId_fkey(hourlyRate))").eq("status", "COMPLETED").eq("noCharge", false).gte("date", monthStart) : null,
    owner ? sb.from("AppError").select("id", { count: "exact", head: true }).gte("at", todayUTC(-7).toISOString()) : null,
    sb.from("ClientRequest").select("clientId").eq("status", "NEW"),
    getRules(),
    rateBook(),
    // Labour follows the owner's pay rules (paid time, overtime), this month against last month.
    owner ? payrollFor(new Date(monthStart + "T06:00:00Z"), new Date(), false).then((rows) => rows.reduce((s, r) => s + r.gross, 0)) : 0,
    owner ? payrollFor(new Date(lastMonthStart + "T06:00:00Z"), new Date(monthStart + "T06:00:00Z"), false).then((rows) => rows.reduce((s, r) => s + r.gross, 0)) : 0,
  ]);
  // Managers limited to some clients/locations see only those, including the money.
  const inLoc = (id: string | null | undefined) => !scope || (!!id && scope.locationIds.includes(id));
  const inClient = (id: string | null | undefined) => !scope || (!!id && scope.clientIds.includes(id));
  const jobs = (must(r1, "jobs") as JobRow[]).filter((j) => inLoc(j.locationId));
  const onClock = (must(r2, "on the clock") as (TimeEntry & { user: Pick<Profile, "name">; assignment: { locationId: string; location: Pick<Location, "name"> } | null })[]).filter((e) => inLoc(e.assignment?.locationId));
  const flagged = (must(r3, "flags") as (Checkin & { user: Pick<Profile, "name">; location: Pick<Location, "name"> | null; depot: Pick<SupplyDepot, "name"> | null })[])
    .filter((c) => !c.locationId || inLoc(c.locationId)).slice(0, 5);
  const issues = (must(r4, "issues") as { locationId: string | null }[]).filter((i) => !i.locationId || inLoc(i.locationId)).length;
  const stock = must(r5, "stock") as (StockLevel & { supply: Pick<Supply, "name" | "reorderAt">; depot: Pick<SupplyDepot, "name"> })[];
  const unapproved = (must(r6, "hours") as unknown as { assignment: { locationId: string } | null }[]).filter((e) => !scope || inLoc(e.assignment?.locationId)).length;
  const invoices = (must(r7, "invoices") as Pick<Invoice, "status" | "total" | "issueDate" | "paidAt" | "clientId">[]).filter((i) => inClient(i.clientId));
  const sent = invoices.filter((i) => i.status === "SENT");
  const outstanding = { total: sent.reduce((s, i) => s + Number(i.total), 0), count: sent.length };
  // Paid = the month the invoice was marked paid (older invoices without a paid date fall back to the issue date).
  const paidOn = (i: (typeof invoices)[number]) => (i.paidAt ? localDate(i.paidAt) : i.issueDate);
  const paid = invoices.filter((i) => i.status === "PAID");
  const paidMonth = paid.filter((i) => paidOn(i) >= monthStart).reduce((s, i) => s + Number(i.total), 0);
  const paidLast = paid.filter((i) => paidOn(i) >= lastMonthStart && paidOn(i) < monthStart).reduce((s, i) => s + Number(i.total), 0);
  const errorsWeek = rErrors?.count ?? 0;
  const unbilled = (must(r8, "unbilled") as unknown as { locationId: string; serviceTypeId: string | null; location: { clientId: string | null } }[]).filter((a) => inLoc(a.locationId));
  const shiftsOpen = must(r10, "shifts") as (Shift & { user: Pick<Profile, "name"> })[];
  // New client requests from the portal (only clients this manager looks after).
  const clientAsks = (must(rAsks, "client requests") as { clientId: string }[]).filter((r) => inClient(r.clientId)).length;
  const requests = (r11.count ?? 0) + (r12.count ?? 0) + clientAsks;
  const unapprovedAll = unapproved + (r13.count ?? 0);
  const ahead = (must(r14, "upcoming") as { userId: string; locationId: string; serviceTypeId: string | null; date: string; startTime: string; endTime: string | null }[]).filter((a) => inLoc(a.locationId));
  // Job length from history feeds the week's load (overtime warning and overbooked days).
  const team = [...new Set([...shiftsOpen.map((s) => s.userId), ...ahead.map((a) => a.userId), ...onClock.map((e) => e.userId)])];
  const [ests, availRows, drafts, worked] = await Promise.all([
    estimatesFor(ahead),
    ahead.length ? sb.from("Availability").select("userId, weekday, available, startTime, endTime").in("userId", [...new Set(ahead.map((a) => a.userId))]).then((r) => must(r, "availability") as (Availability & { userId: string })[]) : [],
    sb.from("PurchaseOrder").select("id, number, depot:SupplyDepot(name), lines:PurchaseOrderLine(id)").eq("status", "DRAFT").then((r) => (must(r, "orders") as unknown as { id: string; number: string; depot: { name: string }; lines: { id: string }[] }[]).filter((o) => o.lines.length)),
    weekHours(team),
  ]);
  const hrs = (a: (typeof ahead)[number]) => loadHours(a, ests.get(estKey(a.locationId, a.serviceTypeId)) ?? null);
  const overDays = [...new Set(ahead.map((a) => `${a.userId}|${a.date}`))].flatMap((k) => {
    const [uid, date] = k.split("|");
    const o = overbooked(ahead.filter((a) => a.userId === uid && a.date === date).reduce((t, a) => t + hrs(a), 0), availRows.find((x) => x.userId === uid && x.weekday === weekdayOf(date)));
    return o.over ? [{ uid, date, ...o }] : [];
  }).sort((x, y) => x.date.localeCompare(y.date));
  const names = Object.fromEntries([...shiftsOpen.map((s) => [s.userId, s.user.name]), ...onClock.map((e) => [e.userId, e.user.name])]);
  const nearOT = team.map((id) => ({ id, h: (worked[id] ?? 0) + ahead.filter((a) => a.userId === id).reduce((s, a) => s + hrs(a), 0) }))
    .filter((x) => x.h > rules.overtimeHours - 2);
  if ([...nearOT.map((x) => x.id), ...overDays.map((x) => x.uid)].some((id) => !names[id])) {
    const rows = must(await sb.from("User").select("id, name").in("id", [...new Set([...nearOT.map((x) => x.id), ...overDays.map((x) => x.uid)])]), "team") as Pick<Profile, "id" | "name">[];
    for (const r of rows) names[r.id] = r.name;
  }
  const low = stock.filter((s) => s.quantity <= s.supply.reorderAt);
  const unassigned = jobs.filter((j) => !j.userId).length;
  const unbilledAmt = unbilled.reduce((s, a) => s + (rate(a.location.clientId, a.serviceTypeId) ?? 0), 0);
  const unpriced = unbilled.filter((a) => rate(a.location.clientId, a.serviceTypeId) == null).length;
  // Profit by client this month: what completed visits are worth, less the hours spent on them.
  type Visit = { serviceTypeId: string | null; location: { clientId: string | null; client: { name: string } | null }; timeEntry: { clockIn: string; clockOut: string | null; user: { hourlyRate: number } } | { clockIn: string; clockOut: string | null; user: { hourlyRate: number } }[] | null };
  const byClient = new Map<string, { name: string; visits: number; revenue: number; labor: number }>();
  for (const v of r9 ? (must(r9, "visits") as unknown as Visit[]) : []) {
    if (!v.location.clientId) continue;
    const row = byClient.get(v.location.clientId) ?? { name: v.location.client?.name ?? "Client", visits: 0, revenue: 0, labor: 0 };
    const te = Array.isArray(v.timeEntry) ? v.timeEntry[0] : v.timeEntry;
    row.visits++; row.revenue += rate(v.location.clientId, v.serviceTypeId) ?? 0;
    if (te) row.labor += hoursBetween(te.clockIn, te.clockOut) * Number(te.user.hourlyRate);
    byClient.set(v.location.clientId, row);
  }
  const profit = [...byClient.values()].sort((a, b) => (b.revenue - b.labor) - (a.revenue - a.labor));
  const versus = (now: number, before: number) => (before ? `${now >= before ? "up" : "down"} from ${money(before)} last month` : "nothing last month");

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Work orders today" value={jobs.length} hint={unassigned ? `${unassigned} unassigned` : "all covered"} tone={unassigned ? "amber" : "slate"} href="/jobs" />
        <Stat label="On the clock" value={shiftsOpen.length} hint={`${onClock.length} on site now`} tone="green" href="/time" />
        <Stat label="Open issues" value={issues} tone={issues ? "amber" : "slate"} href="/issues" />
        <Stat label="Low stock" value={low.length} tone={low.length ? "red" : "slate"} href="/inventory" />
      </div>
      <div className={`grid grid-cols-2 gap-3 ${owner ? "md:grid-cols-4" : "md:grid-cols-3"}`}>
        <Stat label="Unpaid invoices" value={money(outstanding.total)} hint={`${outstanding.count} sent`} tone="blue" href="/invoices" />
        <Stat label="Paid this month" value={money(paidMonth)} hint={versus(paidMonth, paidLast)} tone="green" href="/invoices" />
        <Stat label="Ready to bill" value={money(unbilledAmt)} hint={unpriced ? `${unpriced} visit${unpriced === 1 ? " has" : "s have"} no price set` : `${unbilled.length} completed visits`} tone={unpriced ? "amber" : "slate"} href="/invoices/new" />
        {owner && <Stat label="Labour this month" value={money(laborMonth)} hint={`${versus(laborMonth, laborLast)} · by your pay rules`} href="/payroll" />}
      </div>
      {errorsWeek > 0 && (
        <Link href="/activity?tab=errors" className="block rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{errorsWeek} app error{errorsWeek === 1 ? "" : "s"} in the last 7 days. See what happened →</Link>
      )}
      {unapprovedAll > 0 && (
        <Link href="/time" className="block rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800"><Clock className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />{unapprovedAll} time entries waiting for approval →</Link>
      )}
      {requests > 0 && (
        <Link href="/requests" className="block rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800"><CalendarClock className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />{requests} request{requests === 1 ? "" : "s"} to decide{clientAsks ? ` (${clientAsks} from clients)` : ""} →</Link>
      )}
      {drafts.map((o) => (
        <Link key={o.id} href="/inventory/orders" className="block rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800"><ShoppingCart className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />Draft order {o.number} for {o.depot.name}: {o.lines.length} item{o.lines.length === 1 ? "" : "s"} to review and order →</Link>
      ))}
      {overDays.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          <TriangleAlert className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />Overbooked this week (estimated work order hours over what they&apos;re available for):{" "}
          {overDays.map((x, i) => (
            <span key={`${x.uid}${x.date}`}>{i > 0 && " "}<Link className="inline-flex min-h-10 items-center underline underline-offset-2" href={`/jobs/route?who=${x.uid}&date=${x.date}`}>{(names[x.uid] ?? "Someone").split(" ")[0]} {new Date(x.date + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })} {x.hours} of {x.limit} h</Link></span>
          ))}
        </div>
      )}
      {nearOT.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          <TriangleAlert className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />Near overtime this week (worked + scheduled):{" "}
          {nearOT.map((x) => `${names[x.id] ?? "Someone"} ${x.h.toFixed(1)} h`).join(", ")}. Overtime starts after {rules.overtimeHours} h.
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <section>
          <div className="mb-2 flex items-center justify-between"><h2 className="h2">Today&apos;s board</h2><Link href="/jobs/new" className="btn-primary">New work order</Link></div>
          {jobs.length ? <JobList jobs={jobs} showUser /> : <Empty>Nothing scheduled today.</Empty>}
        </section>
        <section className="space-y-5">
          <div>
            <h2 className="h2 mb-2">On the clock</h2>
            {shiftsOpen.filter((s) => !onClock.some((e) => e.userId === s.userId)).length > 0 && (
              <div className="card mb-2 divide-y divide-slate-100 p-0">
                {shiftsOpen.filter((s) => !onClock.some((e) => e.userId === s.userId)).map((s) => (
                  <div key={s.id} className="flex justify-between p-3 text-sm">
                    <span><span className="font-medium">{s.user.name}</span> · between work orders</span>
                    <span className="text-slate-500">since {fmtTime(s.clockIn)}</span>
                  </div>
                ))}
              </div>
            )}
            {onClock.length ? (
              <div className="card divide-y divide-slate-100 p-0">
                {onClock.map((e) => (
                  <Link key={e.id} href={`/jobs/${e.assignmentId}`} className="flex justify-between p-3 text-sm hover:bg-slate-50">
                    <span><span className="font-medium">{e.user.name}</span> · {e.assignment?.location.name}</span>
                    <span className="text-slate-500">{hoursBetween(e.clockIn, new Date()).toFixed(1)}h</span>
                  </Link>
                ))}
              </div>
            ) : <Empty>Nobody is checked in at a work order right now.</Empty>}
          </div>
          <div>
            <h2 className="h2 mb-2">Check-ins off site (7 days)</h2>
            {flagged.length ? (
              <div className="card divide-y divide-slate-100 p-0">
                {flagged.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-2 p-3 text-sm">
                    <span><span className="font-medium">{c.user.name}</span> · <Badge value={c.type} /> {c.location?.name ?? c.depot?.name}<br /><span className="text-xs text-slate-500">{fmtDateTime(c.at)}</span></span>
                    <FenceBadge within={c.withinFence} distance={c.distanceM} />
                  </div>
                ))}
              </div>
            ) : <Empty>All check-ins were inside the geofence.</Empty>}
          </div>
          {low.length > 0 && (
            <div>
              <h2 className="h2 mb-2">Reorder soon</h2>
              <div className="card divide-y divide-slate-100 p-0">
                {low.slice(0, 6).map((s) => (
                  <div key={s.id} className="flex justify-between p-3 text-sm"><span>{s.supply.name} <span className="text-slate-500">· {s.depot.name}</span></span><span className="font-semibold text-red-600">{s.quantity} left</span></div>
                ))}
              </div>
            </div>
          )}
          {owner && profit.length > 0 && (
            <div>
              <div className="mb-2 flex items-center justify-between"><h2 className="h2">Profit by client (this month)</h2><Link href="/reports" className="text-sm underline underline-offset-2">Reports</Link></div>
              <div className="card overflow-x-auto p-0">
                <table className="tbl">
                  <thead><tr><th>Client</th><th className="text-right">Visits</th><th className="text-right">Revenue</th><th className="text-right">Labour</th><th className="text-right">Profit</th></tr></thead>
                  <tbody>
                    {profit.slice(0, 8).map((r) => (
                      <tr key={r.name}>
                        <td className="font-medium">{r.name}</td><td className="text-right">{r.visits}</td><td className="text-right">{money(r.revenue)}</td><td className="text-right">{money(r.labor)}</td>
                        <td className={`text-right font-semibold ${r.revenue - r.labor < 0 ? "text-red-600" : "text-emerald-600"}`}>{money(r.revenue - r.labor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="muted mt-1">Completed visits at each client&apos;s price, less hours at pay rate (before overtime).</p>
            </div>
          )}
          <details className="card">
            <summary className="cursor-pointer font-semibold">Post an announcement</summary>
            <AnnouncementForm />
          </details>
        </section>
      </div>
    </div>
  );
}

function AnnouncementForm() {
  return (
    <form action={postAnnouncement} className="mt-3 space-y-2">
      <input name="title" className="input" placeholder="Title" required />
      <textarea name="body" className="input" rows={3} placeholder="Message for the team" />
      <button className="btn-primary">Post</button>
    </form>
  );
}

/** Potential clients: follow-ups due and posts the daily scan found online (people asking for a cleaner). */
async function LeadsWidget() {
  const sb = admin();
  const [rFinds, rDue, rOpen] = await Promise.all([
    sb.from("LeadFind").select("id, url, title, site, area, kind, foundAt", { count: "exact" }).eq("status", "NEW").order("foundAt", { ascending: false }).limit(3),
    sb.from("Lead").select("id, name, followUp").not("status", "in", "(WON,LOST)").lte("followUp", today()).order("followUp").limit(3),
    sb.from("Lead").select("id", { count: "exact", head: true }).not("status", "in", "(WON,LOST)"),
  ]);
  const finds = must(rFinds, "posts found") as { id: string; url: string; title: string; site: string | null; area: string | null; kind: string; foundAt: string }[];
  const due = must(rDue, "leads due") as { id: string; name: string; followUp: string }[];
  const found = rFinds.count ?? 0, open = rOpen.count ?? 0;
  return (
    <section className="card mt-5">
      <div className="mb-3 flex items-center gap-3">
        <h2 className="eyebrow"><UserSearch className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />Potential leads</h2><span className="rule" />
        <Link href="/leads" className="text-sm font-semibold text-slate-700 underline">All leads</Link>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Stat label="Found online" value={found} hint="new to look at" tone={found ? "amber" : "slate"} href="/leads#found" />
        <Stat label="Follow up" value={due.length} hint="due today or late" tone={due.length ? "red" : "slate"} href="/leads" />
        <Stat label="Open leads" value={open} href="/leads" />
      </div>
      {(finds.length > 0 || due.length > 0) && (
        <ul className="mt-3 divide-y divide-slate-200 text-sm">
          {due.map((l) => (
            <li key={l.id}><Link href={`/leads#lead-${l.id}`} className="flex min-h-11 items-center gap-2 hover:underline">
              <span className="badge bg-red-100 text-red-700">follow up</span><span className="min-w-0 flex-1 truncate text-slate-900">{l.name}</span>
            </Link></li>
          ))}
          {finds.map((f) => (
            <li key={f.id}><Link href="/leads#found" className="flex min-h-11 items-center gap-2 hover:underline">
              <span className={`badge ${f.kind === "COMMERCIAL" ? "bg-purple-100 text-purple-800" : "bg-blue-100 text-blue-700"}`}>{f.kind === "COMMERCIAL" ? "commercial" : "residential"}</span>
              <span className="min-w-0 flex-1 truncate text-slate-900">{f.title}</span>
              <span className="hidden text-xs text-slate-500 sm:inline">{[f.site, f.area].filter(Boolean).join(" · ")}</span>
            </Link></li>
          ))}
        </ul>
      )}
    </section>
  );
}
