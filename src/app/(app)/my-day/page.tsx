import { requireUser } from "@/lib/auth";
import { admin, must } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui";
import { APP_TZ, localDate } from "@/lib/format";
import { addDay, cleanBoard } from "@/lib/myday";
import { getWeather } from "@/lib/weather";
import { visibleClientIds, visibleLocationIds } from "@/lib/access";
import { rateBook } from "@/lib/pricing";
import { payrollFor } from "@/lib/payroll";
import { weekOf } from "@/lib/work";
import { isLead } from "@/lib/session";
import { MyDay, type DayJob, type WorkSummary } from "./MyDay";

export const dynamic = "force-dynamic";

/**
 * My day: a personal board (to-dos, calendar, meds, food, water, countdowns, journal, goals, notes)
 * with the person's jobs from the app on the calendar and, for managers and the owner, the money
 * at a glance. The board is private to its owner; the work figures follow the usual scope rules.
 */
export default async function MyDayPage() {
  const me = await requireUser();
  const lead = isLead(me.role);
  const owner = me.role === "OWNER";
  const sb = admin();
  const today = localDate(new Date());
  const wk = weekOf();
  const from = `${addDay(today.slice(0, 7) + "-01", -1).slice(0, 7)}-01`; // first of last month
  const to = addDay(today, 62);

  const [boardRow, locIds, clientIds] = await Promise.all([
    sb.from("PersonalBoard").select("data").eq("userId", me.id).maybeSingle(),
    lead ? visibleLocationIds(me) : null,
    lead ? visibleClientIds(me) : null,
  ]);
  const board = cleanBoard((must(boardRow, "your board") as { data: unknown } | null)?.data ?? {});

  let jq = sb.from("Assignment")
    .select("id, date, startTime, endTime, status, locationId, serviceTypeId, userId, noCharge, location:Location(name, clientId), serviceType:ServiceType(name), user:User!Assignment_userId_fkey(name)")
    .gte("date", from).lte("date", to).neq("status", "CANCELLED").order("date").order("startTime").limit(2000);
  if (!lead) jq = jq.eq("userId", me.id);
  else if (locIds) jq = jq.in("locationId", locIds.length ? locIds : ["-"]);

  const [rJobs, weather, rInv, rates, pay, rLeads, rFinds] = await Promise.all([
    jq,
    board.place ? getWeather(board.place.lat, board.place.lng) : null,
    lead ? sb.from("Invoice").select("id, number, status, total, dueDate, paidAt, clientId, client:Client(name)").in("status", ["SENT", "PAID"]).order("issueDate", { ascending: false }).limit(500) : null,
    lead ? rateBook() : null,
    owner ? payrollFor(wk.from, wk.to, false) : null,
    lead ? sb.from("Lead").select("id, followUp", { count: "exact" }).not("status", "in", "(WON,LOST)") : null,
    lead ? sb.from("LeadFind").select("id", { count: "exact", head: true }).eq("status", "NEW") : null,
  ]);

  type Row = { id: string; date: string; startTime: string; endTime: string | null; status: string; locationId: string; serviceTypeId: string | null; userId: string | null; noCharge: boolean;
    location: { name: string; clientId: string | null } | null; serviceType: { name: string } | null; user: { name: string } | null };
  const rows = must(rJobs, "jobs") as unknown as Row[];
  const price = (r: Row) => (rates && !r.noCharge ? rates(r.location?.clientId, r.serviceTypeId) : null);
  const jobs: DayJob[] = rows.map((r) => ({
    id: r.id, date: r.date, start: r.startTime, end: r.endTime, status: r.status,
    title: r.location?.name ?? "Job", service: r.serviceType?.name ?? null,
    who: lead ? (r.user?.name ?? "Open shift") : null, price: lead ? price(r) : null,
  }));

  let work: WorkSummary | null = null;
  if (lead) {
    const inClient = (id: string) => !clientIds || clientIds.includes(id);
    const inv = (must(rInv!, "invoices") as unknown as { id: string; number: string; status: string; total: number; dueDate: string; paidAt: string | null; clientId: string; client: { name: string } | null }[]).filter((i) => inClient(i.clientId));
    const sent = inv.filter((i) => i.status === "SENT");
    const month = today.slice(0, 7);
    const week = rows.filter((r) => r.date >= wk.monday && r.date <= wk.sunday);
    const sum = (xs: Row[]) => xs.reduce((s, r) => s + (price(r) ?? 0), 0);
    const leadRows = must(rLeads!, "leads") as { id: string; followUp: string | null }[];
    work = {
      weekFrom: wk.monday, weekTo: wk.sunday,
      earned: sum(week.filter((r) => r.status === "COMPLETED")),
      booked: sum(week.filter((r) => r.status !== "COMPLETED")),
      jobsWeek: week.length,
      unpriced: week.filter((r) => !r.noCharge && price(r) == null).length,
      unpaid: sent.reduce((s, i) => s + Number(i.total), 0), unpaidCount: sent.length,
      overdue: sent.filter((i) => i.dueDate < today).reduce((s, i) => s + Number(i.total), 0),
      overdueCount: sent.filter((i) => i.dueDate < today).length,
      paidMonth: inv.filter((i) => i.status === "PAID" && i.paidAt && localDate(i.paidAt).startsWith(month)).reduce((s, i) => s + Number(i.total), 0),
      recent: inv.slice(0, 5).map((i) => ({ id: i.id, number: i.number, client: i.client?.name ?? "", total: Number(i.total), status: i.status === "SENT" && i.dueDate < today ? "OVERDUE" : i.status })),
      pay: pay ? { gross: pay.reduce((s, p) => s + p.gross, 0), hours: pay.reduce((s, p) => s + p.regular + p.overtime, 0) } : null,
      leads: { open: leadRows.length, due: leadRows.filter((l) => l.followUp && l.followUp <= today).length, found: rFinds?.count ?? 0 },
    };
  }

  // The current hour in Chicago, to start the weather strip from now.
  const hourNow = new Intl.DateTimeFormat("en-CA", { timeZone: APP_TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).format(new Date()).replace(", ", "T") + ":00";
  return (
    <>
      <PageHeader title={`Hi, ${me.name.split(" ")[0]}`} subtitle={new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: APP_TZ })} />
      <MyDay initial={board} today={today} jobs={jobs} work={work} owner={owner}
        weather={weather ? { ...weather, hours: weather.hours.filter((h) => h.t >= hourNow).slice(0, 12) } : null} />
    </>
  );
}
