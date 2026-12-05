import Link from "next/link";
import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { serviceTypes } from "@/lib/pricing";
import { JobForm } from "../JobForm";
import { visibleLocationIds } from "@/lib/access";
import { jobDefaults, parseTemplate } from "@/lib/templates";
import { fmtDate, today } from "@/lib/format";
import { suggestPeople } from "@/lib/suggest";
import { fmtMinutes } from "@/lib/estimate";
import { SuggestionList } from "../Suggestions";

type Opt = { id: string; name: string };

type Q = { locationId?: string; date?: string; error?: string; serviceTypeId?: string; userId?: string; startTime?: string; endTime?: string; notes?: string; tasks?: string; repeat?: string; endDate?: string };

export default async function NewJob({ searchParams }: { searchParams: Promise<Q> }) {
  const me = await requireUser("MANAGER");
  const sp = await searchParams;
  const sb = admin();
  const ids = await visibleLocationIds(me);
  const [locations, staff, services] = await Promise.all([
    ids ? sb.from("Location").select("id, name, jobTemplate").eq("active", true).in("id", ids).order("name") : sb.from("Location").select("id, name, jobTemplate").eq("active", true).order("name"),
    sb.from("User").select("id, name").eq("active", true).order("name"),
    serviceTypes(),
  ]);
  const locs = must(locations, "locations") as (Opt & { jobTemplate: unknown })[];
  const team = must(staff, "team") as Opt[];
  // Each location's template, checked against what can still be picked (retired services, old staff).
  const templates = Object.fromEntries(locs.flatMap((l) => {
    const t = parseTemplate(l.jobTemplate);
    if (!t) return [];
    const ok = { ...t, serviceTypeId: services.some((x) => x.id === t.serviceTypeId) ? t.serviceTypeId : null, userId: team.some((u) => u.id === t.userId) ? t.userId : null };
    return [[l.id, jobDefaults(ok, services[0]?.id)]];
  }));
  // Back from "Who's free?": rank people for the date and time typed in.
  const asked = !!(sp.locationId && sp.date && sp.startTime && locs.some((l) => l.id === sp.locationId));
  const suggested = asked ? await suggestPeople({ locationId: sp.locationId!, serviceTypeId: sp.serviceTypeId || null, date: sp.date!, startTime: sp.startTime!, endTime: sp.endTime || null }) : null;
  const pick = (userId: string) => "/jobs/new?" + new URLSearchParams(Object.entries({ ...sp, userId, error: undefined }).filter(([, v]) => v != null && v !== "") as [string, string][]).toString();
  return (
    <>
      <PageHeader title="New work order" />
      {sp.error && <div className="mb-4 max-w-2xl rounded-lg bg-red-50 p-3 text-sm text-red-800">{sp.error.slice(0, 200)}</div>}
      <JobForm key={JSON.stringify(sp)} locations={locs} staff={team} serviceTypes={services} defaults={sp} today={today()} templates={templates} />
      {suggested && (
        <section className="mt-5 max-w-2xl">
          <h2 className="h2">Who&apos;s free</h2>
          <p className="muted mb-2">{fmtDate(sp.date!)} at {sp.startTime}, about {fmtMinutes(Math.round(suggested.hours * 60))}{suggested.est?.source === "history" ? ` (from ${suggested.est.visits} past visit${suggested.est.visits === 1 ? "" : "s"})` : suggested.est?.source === "tasks" ? " (from the floor plan's task times)" : " (no history yet)"}. Best fit first.</p>
          <SuggestionList fits={suggested.fits} right={(f) => sp.userId === f.id
            ? <span className="badge bg-slate-100 text-slate-700">picked</span>
            : <Link href={pick(f.id)} className="btn-secondary">Pick</Link>} />
        </section>
      )}
    </>
  );
}
