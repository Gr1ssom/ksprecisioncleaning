import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { Badge, PageHeader } from "@/components/ui";
import { locationManageable, visibleLocationIds } from "@/lib/access";
import { serviceTypes } from "@/lib/pricing";
import { describeEnd, describeSeries } from "@/lib/series";
import { fmtDate, today } from "@/lib/format";
import { setPause, skipVisit, stopSeries } from "@/app/actions/plan";
import type { Assignment, JobSeries, SeriesLink } from "@/lib/types";
import { JobForm } from "../../JobForm";

export const dynamic = "force-dynamic";

export default async function SeriesPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string; created?: string; error?: string }> }) {
  const me = await requireUser("MANAGER");
  const { id } = await params;
  const sp = await searchParams;
  const sb = admin();
  const s = must(await sb.from("JobSeries").select("*, location:Location(name)").eq("id", id).maybeSingle(), "series") as (JobSeries & { location: { name: string } }) | null;
  if (!s || !(await locationManageable(me, s.locationId))) notFound();
  const ids = await visibleLocationIds(me);
  const [lr, ur, services, vr] = await Promise.all([
    ids ? sb.from("Location").select("id, name").eq("active", true).in("id", ids).order("name") : sb.from("Location").select("id, name").eq("active", true).order("name"),
    sb.from("User").select("id, name").eq("active", true).order("name"),
    serviceTypes(false),
    sb.from("Assignment").select("id, date, startTime, status, detached, seriesDate, user:User!Assignment_userId_fkey(name)").eq("seriesId", id).gte("date", today(-14)).order("date").limit(40),
  ]);
  const visits = must(vr, "visits") as unknown as (Pick<Assignment, "id" | "date" | "startTime" | "status"> & Pick<SeriesLink, "detached" | "seriesDate"> & { user: { name: string } | null })[];
  const t = today();
  const pauses = s.pauses ?? [];
  return (
    <>
      <Link href="/jobs/series" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-slate-500"><ArrowLeft className="h-4 w-4" />Repeating work orders</Link>
      <PageHeader title={s.location.name} subtitle={`${describeSeries(s)} at ${s.startTime}${describeEnd(s, fmtDate) ? ` · ${describeEnd(s, fmtDate)}` : ""}`}
        action={<span className={`badge ${s.active ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{s.active ? "active" : "stopped"}</span>} />
      {sp.created && <div className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{sp.created === "job" ? "The work order now repeats and is the first visit of this series." : "Series created."} Visits for the next 8 weeks are on the schedule; more are added each day.</div>}
      {sp.saved && <div className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Saved. Every future visit that still follows the series now matches.</div>}
      {sp.error && <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{sp.error.slice(0, 200)}</div>}

      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <section>
          <h2 className="h2 mb-2">Every future visit</h2>
          {s.active ? (
            <JobForm locations={must(lr, "locations") as { id: string; name: string }[]} staff={must(ur, "team") as { id: string; name: string }[]}
              serviceTypes={services.filter((x) => x.active || x.id === s.serviceTypeId)} series={s} today={t} />
          ) : <p className="muted">This series is stopped. Past visits stay on record.</p>}
          {s.active && (
            <form action={stopSeries.bind(null, s.id)} className="mt-4">
              <button className="btn-danger">Stop repeating</button>
              <p className="mt-1 text-xs text-slate-500">Future visits that haven&apos;t started come off the schedule. Past visits stay.</p>
            </form>
          )}
        </section>
        <section>
          <h2 className="h2 mb-2">Visits</h2>
          <div className="card divide-y divide-slate-100 p-0 text-sm">
            {visits.map((v) => (
              <div key={v.id} className="flex items-center justify-between gap-2 p-3">
                <Link href={`/jobs/${v.id}`} className="min-w-0 flex-1">
                  <div className="font-medium">{fmtDate(v.date)} · {v.startTime}</div>
                  <div className="truncate text-xs text-slate-500">
                    {v.user?.name ?? "Open shift"}
                    {v.detached && " · changed on its own"}
                    {v.seriesDate && v.seriesDate !== v.date && ` · moved from ${fmtDate(v.seriesDate)}`}
                  </div>
                </Link>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge value={v.status} label={v.status === "CANCELLED" ? "skipped" : undefined} />
                  {v.date >= t && v.status === "SCHEDULED" && <form action={skipVisit.bind(null, v.id, true)}><button className="btn-secondary">Skip</button></form>}
                  {v.date >= t && v.status === "CANCELLED" && <form action={skipVisit.bind(null, v.id, false)}><button className="btn-secondary">Put back</button></form>}
                </div>
              </div>
            ))}
            {visits.length === 0 && <div className="p-3 text-slate-500">No visits in the last two weeks or coming up.</div>}
          </div>

          {s.active && (
            <>
              <h2 className="h2 mb-1 mt-5">Pauses</h2>
              <p className="muted mb-2">No visits between these dates (a client away, a holiday). The series carries on afterwards.</p>
              <div className="card space-y-3 text-sm">
                {pauses.length > 0 && (
                  <ul className="divide-y divide-slate-100">
                    {pauses.map((p) => (
                      <li key={p.from + p.to} className="flex items-center justify-between gap-2 py-2">
                        <span className={p.to < t ? "text-slate-500" : ""}>{fmtDate(p.from)}{p.to !== p.from ? ` – ${fmtDate(p.to)}` : ""}{p.to < t ? " (over)" : ""}</span>
                        <form action={setPause.bind(null, s.id)}><input type="hidden" name="remove" value={`${p.from}|${p.to}`} /><button className="btn-secondary">Remove</button></form>
                      </li>
                    ))}
                  </ul>
                )}
                <form action={setPause.bind(null, s.id)} className="grid grid-cols-2 items-end gap-2">
                  <div><label className="label" htmlFor="pz-from">From</label><input id="pz-from" type="date" name="from" min={t} className="input" required /></div>
                  <div><label className="label" htmlFor="pz-to">To</label><input id="pz-to" type="date" name="to" min={t} className="input" required /></div>
                  <button className="btn-secondary col-span-2">Add pause</button>
                </form>
              </div>
            </>
          )}
        </section>
      </div>
    </>
  );
}
