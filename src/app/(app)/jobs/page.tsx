import { Plus } from "lucide-react";
import Link from "next/link";
import { admin, must } from "@/lib/supabase/server";
import type { Assignment, Location, Profile, ServiceType } from "@/lib/types";
import { requireUser } from "@/lib/auth";
import { Badge, Empty, PageHeader } from "@/components/ui";
import { isoDay, todayUTC } from "@/lib/format";
import { scopeOf, visibleLocationIds } from "@/lib/access";
import { isLead } from "@/lib/session";
import { estimatesFor, estKey } from "@/lib/estimates";
import { expectedEnd, loadHours, overbooked } from "@/lib/estimate";
import { weekdayOf, type Availability } from "@/lib/worktime";
import { Move, Navigation, TriangleAlert } from "lucide-react";
import { MoveBoard } from "./MoveBoard";

export const dynamic = "force-dynamic";

export default async function Jobs({ searchParams }: { searchParams: Promise<{ week?: string; who?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const offset = Number(sp.week ?? 0);
  const t = todayUTC();
  const monday = new Date(t.getTime() - ((t.getUTCDay() + 6) % 7) * 86400_000 + offset * 7 * 86400_000);
  const days = Array.from({ length: 7 }, (_, i) => new Date(monday.getTime() + i * 86400_000));
  const staffView = user.role === "STAFF";
  const lead = isLead(user.role); // trainers see the schedule but don't change it
  const scope = await scopeOf(user.id, user.role);
  const sb = admin();
  let jq = sb.from("Assignment").select("*, location:Location(name), user:User!Assignment_userId_fkey(name), serviceType:ServiceType(name)")
    .gte("date", isoDay(days[0])).lte("date", isoDay(days[6])).order("date").order("startTime");
  if (staffView) jq = jq.or(`userId.eq.${user.id},userId.is.null`);
  else {
    // Trainers and managers: everyone's jobs, inside the places they look after.
    const ids = await visibleLocationIds(user);
    if (ids) jq = jq.in("locationId", ids);
    if (sp.who === "open") jq = jq.is("userId", null);
    else if (sp.who) jq = jq.eq("userId", sp.who);
  }
  const [jr, ur] = await Promise.all([jq, staffView ? null : sb.from("User").select("id, name").eq("active", true).order("name")]);
  const jobs = (must(jr, "jobs") as (Assignment & { location: Pick<Location, "name">; user: Pick<Profile, "name"> | null; serviceType: Pick<ServiceType, "name"> | null })[])
    .filter((j) => !staffView || j.userId === user.id || !scope || scope.locationIds.includes(j.locationId));
  const staff = ur ? (must(ur, "team") as Pick<Profile, "id" | "name">[]) : [];
  // Job length from history (or task times) feeds each card's end time and each person's day load.
  const live = jobs.filter((j) => j.status !== "CANCELLED");
  const ests = await estimatesFor(live);
  const estOf = (j: (typeof jobs)[number]) => ests.get(estKey(j.locationId, j.serviceTypeId)) ?? null;
  const workers = [...new Set(live.map((j) => j.userId).filter((x): x is string => !!x))];
  const avail = workers.length ? (must(await sb.from("Availability").select("userId, weekday, available, startTime, endTime").in("userId", workers), "availability") as (Availability & { userId: string })[]) : [];
  const nameOf = (id: string) => staff.find((p) => p.id === id)?.name ?? (id === user.id ? user.name : "Someone");
  /** People whose estimated hours that day are over what they're available for. */
  const overOn = (day: string) => workers.flatMap((uid) => {
    const h = live.filter((j) => j.userId === uid && isoDay(j.date) === day).reduce((t, j) => t + loadHours(j, estOf(j)), 0);
    if (!h) return [];
    const o = overbooked(h, avail.find((a) => a.userId === uid && a.weekday === weekdayOf(day)));
    return o.over ? [{ uid, ...o }] : [];
  });
  const q = (o: Record<string, string | number | undefined>) => "?" + new URLSearchParams(Object.entries({ week: offset, who: sp.who, ...o }).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)])).toString();

  return (
    <>
      <PageHeader title={staffView ? "My work orders" : "Schedule"} subtitle={`Week of ${monday.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`}
        action={lead && <Link href="/jobs/new" className="btn-primary">New work order</Link>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Link href={q({ week: offset - 1 })} className="btn-secondary">← Prev</Link>
        <Link href={q({ week: 0 })} className="btn-secondary">This week</Link>
        <Link href={q({ week: offset + 1 })} className="btn-secondary">Next →</Link>
        {!staffView && (
          <div className="flex flex-wrap gap-1 text-sm">
            <Link href={q({ who: "" })} className={`chip ${!sp.who ? "bg-ink text-paper" : "bg-slate-100 text-slate-700"}`}>Everyone</Link>
            <Link href={q({ who: "open" })} className={`chip ${sp.who === "open" ? "bg-ink text-paper" : "bg-slate-100 text-slate-700"}`}>Open shifts</Link>
            {staff.map((s) => <Link key={s.id} href={q({ who: s.id })} className={`chip ${sp.who === s.id ? "bg-ink text-paper" : "bg-slate-100 text-slate-700"}`}>{s.name.split(" ")[0]}</Link>)}
          </div>
        )}
      </div>
      {lead && <p className="mb-2 hidden text-xs text-slate-500 md:block">Drag a work order to another day to move it (same time, same cleaner), or use its Move button.</p>}
      <MoveBoard>
      <div className="grid gap-3 md:grid-cols-7">
        {days.map((d) => {
          const dayJobs = jobs.filter((j) => isoDay(j.date) === isoDay(d));
          const isToday = isoDay(d) === isoDay(t);
          return (
            <div key={d.toISOString()} data-drop-date={lead && isoDay(d) >= isoDay(t) ? isoDay(d) : undefined} className={`rounded-xl border p-2 ${isToday ? "border-brand-500 bg-brand-50" : "border-slate-200 bg-surface"}`}>
              <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-600">
                {d.toLocaleDateString("en-US", { weekday: "short", month: "numeric", day: "numeric", timeZone: "UTC" })}
                {lead && <Link href={`/jobs/new?date=${isoDay(d)}`} className="-m-2 flex h-10 w-10 items-center justify-center text-brand-600" title="Add work order" aria-label="Add work order"><Plus className="h-3.5 w-3.5" /></Link>}
              </div>
              <div className="space-y-1.5">
                {lead && isoDay(d) >= isoDay(t) && (
                  <button type="button" data-drop-here={isoDay(d)} className="min-h-11 w-full items-center justify-center rounded-lg border-2 border-dashed border-ink text-xs font-semibold text-slate-900">Move here</button>
                )}
                {overOn(isoDay(d)).map((o) => {
                  const text = <><TriangleAlert className="mr-0.5 inline h-3 w-3 align-[-1px]" />{o.uid === user.id ? "You're" : `${nameOf(o.uid).split(" ")[0]} is`} overbooked: {o.hours} of {o.limit} h</>;
                  const cls = "flex min-h-10 items-center rounded-lg bg-amber-50 px-1.5 py-1 text-[11px] font-medium text-amber-800";
                  // Managers open that person's day; field roles only their own.
                  return lead || o.uid === user.id
                    ? <Link key={o.uid} href={`/jobs/route?${new URLSearchParams({ ...(lead ? { who: o.uid } : {}), date: isoDay(d) })}`} className={cls}>{text}</Link>
                    : <div key={o.uid} className={cls}>{text}</div>;
                })}
                {dayJobs.map((j) => {
                  const tk = j.tasks ?? [];
                  // Managers can move a work order that hasn't started (the server also checks for check-ins).
                  const movable = lead && j.status === "SCHEDULED" && isoDay(j.date) >= isoDay(t);
                  return (
                    <div key={j.id} className="relative" {...(movable ? { "data-move-id": j.id, "data-move-date": isoDay(j.date), draggable: true } : {})}>
                    <Link href={`/jobs/${j.id}`} draggable={false} className={`block rounded-lg border p-2 text-xs hover:border-brand-500 ${movable ? "cursor-grab active:cursor-grabbing" : ""} ${j.userId ? "border-slate-200 bg-surface" : "border-dashed border-amber-400 bg-surface"}`}>
                      <div className={`font-semibold text-slate-900 ${movable ? "pr-7" : ""}`}>{j.startTime}{j.status !== "CANCELLED" && `–${expectedEnd(j, estOf(j))}`} · {j.location.name}</div>
                      {j.serviceType && <div className="text-[11px] font-medium text-brand-600">{j.serviceType.name}</div>}
                      <div className="mt-0.5 flex items-center justify-between gap-1 text-slate-500">
                        <span className="truncate">{j.user?.name ?? "Open shift"}</span>
                        <Badge value={j.status} />
                      </div>
                      {tk.length > 0 && <div className="mt-1 h-1 rounded bg-slate-200"><div className="h-1 rounded bg-emerald-500" style={{ width: `${(tk.filter((x) => x.done).length / tk.length) * 100}%` }} /></div>}
                    </Link>
                    {movable && (
                      <button type="button" data-move-btn={j.id} className="absolute right-0 top-0 flex h-11 w-10 items-center justify-center rounded-lg text-slate-500 hover:text-slate-900" aria-label={`Move ${j.location.name} to another day`} title="Move to another day">
                        <Move className="h-4 w-4" />
                      </button>
                    )}
                    </div>
                  );
                })}
                {dayJobs.length === 0 && <div className="py-2 text-center text-[11px] text-slate-400">—</div>}
                {(staffView || (lead && sp.who && sp.who !== "open")) && dayJobs.some((j) => j.status !== "CANCELLED" && j.userId) && (
                  <Link href={`/jobs/route?${new URLSearchParams({ ...(staffView ? {} : { who: sp.who! }), date: isoDay(d) })}`} className="flex min-h-10 items-center justify-center gap-1 rounded-lg text-[11px] font-semibold text-slate-600 hover:bg-slate-100">
                    <Navigation className="h-3 w-3" />Route for the day
                  </Link>
                )}
              </div>
            </div>
          );
        })}
      </div>
      </MoveBoard>
      {jobs.length === 0 && <div className="mt-4"><Empty>No work orders this week.</Empty></div>}
    </>
  );
}
