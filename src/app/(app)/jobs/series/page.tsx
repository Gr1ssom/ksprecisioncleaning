import Link from "next/link";
import { Repeat } from "lucide-react";
import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { Empty, PageHeader } from "@/components/ui";
import { visibleLocationIds } from "@/lib/access";
import { describeEnd, describeSeries } from "@/lib/series";
import { fmtDate, today } from "@/lib/format";
import type { JobSeries } from "@/lib/types";

export const dynamic = "force-dynamic";

/** Repeating jobs (managers): what repeats, how often, who does it, and the next visit. */
export default async function SeriesList() {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const ids = await visibleLocationIds(me);
  let q = sb.from("JobSeries").select("*, location:Location(name), user:User!JobSeries_userId_fkey(name), serviceType:ServiceType(name)").order("active", { ascending: false }).order("createdAt", { ascending: false });
  if (ids) q = q.in("locationId", ids);
  const rows = must(await q, "series") as (JobSeries & { location: { name: string }; user: { name: string } | null; serviceType: { name: string } | null })[];
  const next = rows.length
    ? (must(await sb.from("Assignment").select("seriesId, date").in("seriesId", rows.map((r) => r.id)).eq("status", "SCHEDULED").gte("date", today()).order("date"), "next visits") as { seriesId: string; date: string }[])
    : [];
  const nextOf = (id: string) => next.find((n) => n.seriesId === id)?.date;
  return (
    <>
      <PageHeader title="Repeating work orders" subtitle="Edit a series once to change every future visit." action={<Link href="/jobs/new?repeat=w1" className="btn-primary">New repeating work order</Link>} />
      {rows.length === 0 ? (
        <Empty>No repeating work orders yet. On a new work order pick how often it repeats, or open a work order and choose &quot;Make repeating&quot;.</Empty>
      ) : (
        <div className="space-y-2">
          {rows.map((r) => (
            <Link key={r.id} href={`/jobs/series/${r.id}`} className="card flex items-center justify-between gap-3 hover:border-brand-500">
              <div className="min-w-0">
                <div className="truncate font-semibold"><Repeat className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />{r.location.name}</div>
                <div className="truncate text-xs text-slate-500">
                  {r.serviceType?.name ?? "Clean"} · {describeSeries(r)} at {r.startTime} · {r.user?.name ?? "Open shift"}
                </div>
                <div className="truncate text-xs text-slate-500">
                  {r.active ? (nextOf(r.id) ? `Next visit ${fmtDate(nextOf(r.id)!)}` : "No visits coming up") : "Stopped"}
                  {r.active && describeEnd(r, fmtDate) ? ` · ${describeEnd(r, fmtDate)}` : ""}
                  {r.active && (r.pauses ?? []).some((p) => p.to >= today()) ? " · paused dates set" : ""}
                </div>
              </div>
              <span className={`badge shrink-0 ${r.active ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{r.active ? "active" : "stopped"}</span>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
