import Link from "next/link";
import { Navigation, TriangleAlert } from "lucide-react";
import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { Badge, Empty, PageHeader } from "@/components/ui";
import { visibleLocationIds } from "@/lib/access";
import { isLead } from "@/lib/session";
import { fmtDate, today } from "@/lib/format";
import { estimatesFor, estKey } from "@/lib/estimates";
import { expectedEnd, fmtMinutes, loadHours, overbooked } from "@/lib/estimate";
import { MAX_ROUTE_STOPS, directionsUrl } from "@/lib/schedule";
import { distanceM } from "@/lib/geo";
import { addDays } from "@/lib/series";
import { weekdayOf, type Availability } from "@/lib/worktime";

export const dynamic = "force-dynamic";

type Stop = {
  id: string; date: string; startTime: string; endTime: string | null; status: string; serviceTypeId: string | null; locationId: string;
  location: { name: string; address: string; latitude: number | null; longitude: number | null }; serviceType: { name: string } | null;
};

/** A person's day: jobs in order, how long each should take, the hop between them, and one directions link. */
export default async function RoutePage({ searchParams }: { searchParams: Promise<{ who?: string; date?: string }> }) {
  const me = await requireUser();
  const sp = await searchParams;
  const lead = isLead(me.role);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? "") ? sp.date! : today();
  // Field roles see only their own day; managers pick anyone (inside the places they look after).
  const who = lead && sp.who ? sp.who : me.id;
  const sb = admin();
  const ids = lead ? await visibleLocationIds(me) : null;
  let q = sb.from("Assignment").select("id, date, startTime, endTime, status, serviceTypeId, locationId, location:Location(name, address, latitude, longitude), serviceType:ServiceType(name)")
    .eq("userId", who).eq("date", date).neq("status", "CANCELLED").order("startTime");
  if (ids) q = q.in("locationId", ids);
  const [jr, ur, ar] = await Promise.all([
    q,
    lead ? sb.from("User").select("id, name").eq("active", true).order("name") : null,
    sb.from("Availability").select("weekday, available, startTime, endTime").eq("userId", who),
  ]);
  const stops = must(jr, "jobs") as unknown as Stop[];
  const people = ur ? (must(ur, "team") as { id: string; name: string }[]) : [];
  const person = who === me.id ? me.name : people.find((p) => p.id === who)?.name ?? "Someone";
  const ests = await estimatesFor(stops);
  const est = (s: Stop) => ests.get(estKey(s.locationId, s.serviceTypeId)) ?? null;
  const total = stops.reduce((h, s) => h + loadHours(s, est(s)), 0);
  const av = (must(ar, "availability") as Availability[]).find((a) => a.weekday === weekdayOf(date));
  const load = overbooked(total, av);
  const left = stops.filter((s) => s.status !== "COMPLETED");
  const link = directionsUrl((left.length ? left : stops).map((s) => s.location.address));
  const hop = (a: Stop, b: Stop) => (a.location.latitude != null && a.location.longitude != null && b.location.latitude != null && b.location.longitude != null
    ? distanceM(a.location.latitude, a.location.longitude, b.location.latitude, b.location.longitude) / 1609.344 : null);
  const q2 = (o: Record<string, string>) => "?" + new URLSearchParams({ ...(lead && sp.who ? { who: sp.who } : {}), date, ...o }).toString();

  return (
    <>
      <PageHeader title={who === me.id ? "My day" : `${person.split(" ")[0]}'s day`} subtitle={`${fmtDate(date)} · ${stops.length} work order${stops.length === 1 ? "" : "s"} · about ${fmtMinutes(Math.round(total * 60))} of work`} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Link href={q2({ date: addDays(date, -1) })} className="btn-secondary">← Day before</Link>
        <Link href={q2({ date: today() })} className="btn-secondary">Today</Link>
        <Link href={q2({ date: addDays(date, 1) })} className="btn-secondary">Next day →</Link>
      </div>
      {lead && (
        <div className="mb-4 flex flex-wrap gap-1 text-sm">
          {people.map((p) => <Link key={p.id} href={"?" + new URLSearchParams({ who: p.id, date }).toString()} className={`chip ${p.id === who ? "bg-ink text-paper" : "bg-slate-100 text-slate-700"}`}>{p.name.split(" ")[0]}</Link>)}
        </div>
      )}
      {load.over && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          <TriangleAlert className="mr-1 inline h-4 w-4 align-[-3px]" />Overbooked: about {load.hours} h of work orders, {load.limit === 0 ? "on a day they don't work" : `${load.limit} h available${load.set ? "" : " (8 h unless they set their hours)"}`}.
        </div>
      )}
      {stops.length === 0 ? <Empty>No work orders this day.</Empty> : (
        <>
          {link && (
            <a href={link} target="_blank" rel="noreferrer" className="btn-primary mb-1 w-full sm:w-auto"><Navigation className="h-4 w-4" />Directions for the day</a>
          )}
          <p className="muted mb-3">Opens Google Maps from where you are, through {left.length && left.length < stops.length ? "the work orders still to do" : "each work order"} in order.{(left.length || stops.length) > MAX_ROUTE_STOPS ? ` Only the first ${MAX_ROUTE_STOPS} stops fit in one link.` : ""}</p>
          <ol className="space-y-2">
            {stops.map((s, i) => {
              const e = est(s);
              const mi = i > 0 ? hop(stops[i - 1], s) : null;
              return (
                <li key={s.id}>
                  {mi != null && <div className="py-1 pl-4 text-xs text-slate-500">{mi < 0.1 ? "Same site" : `${mi.toFixed(1)} mi straight-line`}</div>}
                  <Link href={`/jobs/${s.id}`} className="card flex items-center gap-3 hover:border-brand-500">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink text-sm font-bold text-paper">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-slate-600">{s.startTime}–{expectedEnd(s, e)}</div>
                      <div className="font-semibold">{s.location.name}</div>
                      <div className="text-xs text-slate-500">{s.location.address}</div>
                      <div className="text-xs text-slate-500">
                        {s.serviceType?.name ?? "Clean"} · {e ? `about ${fmtMinutes(e.minutes)}${e.source === "history" ? "" : " (from task times)"}` : "no estimate yet"}
                      </div>
                    </div>
                    <Badge value={s.status} />
                  </Link>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </>
  );
}
