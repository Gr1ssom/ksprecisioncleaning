import { admin, must } from "@/lib/supabase/server";
import type { Client, ClientRate, Location, ServiceType } from "@/lib/types";
import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { saveClient } from "@/app/actions/manage";
import { money } from "@/lib/format";
import Link from "next/link";
import { BookOpen, MapPin, Repeat } from "lucide-react";
import { NewLocations } from "./NewLocations";
import { HomeFlags } from "@/components/HomeFlags";
import { scopeOf } from "@/lib/access";
import { ShareLink } from "@/components/ShareLink";
import { baseUrl, emailConfigured } from "@/lib/email";
import { emailPortalLink, rotatePortalToken } from "@/app/actions/quality";
import { ClientSchedule, scheduleSummary, type ScheduleSeries } from "./ClientSchedule";
import { today as todayDate } from "@/lib/format";

export const dynamic = "force-dynamic";

type Svc = { id: string; name: string };
type Loc = { id: string; name: string; address: string; latitude: number | null; active: boolean };
type C = { smoking?: boolean; pets?: boolean; petNotes?: string | null; reportsEnabled?: boolean; reportEmail?: string | null; locations?: Loc[]; sops?: { id: string; title: string }[]; rates?: { serviceTypeId: string; price: unknown }[]; id?: string; name?: string; contactName?: string | null; email?: string | null; phone?: string | null; billingAddress?: string | null; waveCustomerId?: string | null; notes?: string | null };
function ClientFields({ c, services }: { c?: C; services: Svc[] }) {
  return (
    <form action={saveClient} className="mt-3 grid gap-2 sm:grid-cols-2">
      {c?.id && <input type="hidden" name="id" value={c.id} />}
      <input name="name" defaultValue={c?.name} placeholder="Business / client name" className="input" required />
      <input name="contactName" defaultValue={c?.contactName ?? ""} placeholder="Contact" className="input" />
      <input name="email" type="email" defaultValue={c?.email ?? ""} placeholder="Billing email (invoices go here)" className="input" />
      <input name="phone" defaultValue={c?.phone ?? ""} placeholder="Phone" className="input" />
      <input name="billingAddress" defaultValue={c?.billingAddress ?? ""} placeholder="Billing address" className="input sm:col-span-2" />
      <input name="waveCustomerId" defaultValue={c?.waveCustomerId ?? ""} placeholder="Wave customer ID (blank = created on first send)" className="input sm:col-span-2" />
      <textarea name="notes" defaultValue={c?.notes ?? ""} placeholder="Notes" className="input sm:col-span-2" rows={2} />
      <fieldset className="space-y-1 sm:col-span-2">
        <legend className="label">At the home or site</legend>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="smoking" defaultChecked={c?.smoking ?? false} className="h-5 w-5" />Smoking household</label>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="pets" defaultChecked={c?.pets ?? false} className="h-5 w-5" />Pets</label>
        <input name="petNotes" defaultValue={c?.petNotes ?? ""} placeholder="Which pets? (e.g. 2 dogs, friendly; cat stays in the bedroom)" className="input" />
        <p className="text-xs text-slate-500">Shown to whoever cleans there, on the work order and check-in screens.</p>
      </fieldset>
      <fieldset className="space-y-2 sm:col-span-2">
        <legend className="label">Visit reports</legend>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" name="reportsEnabled" defaultChecked={c?.reportsEnabled ?? false} />
          Send a visit report after each check-out (rooms done, photos, time by room, cleaner&apos;s note)
        </label>
        <input name="reportEmail" type="email" defaultValue={c?.reportEmail ?? ""} placeholder="Report email (blank = billing email)" className="input" />
      </fieldset>
      <fieldset className="sm:col-span-2">
        <legend className="label">Price per visit</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {services.map((t) => (
            <label key={t.id} className="text-sm">
              <span className="mb-1 block text-slate-600">{t.name}</span>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-2 text-sm text-slate-400">$</span>
                <input name={`rate_${t.id}`} type="number" step="0.01" min="0" className="input pl-6"
                  defaultValue={c?.rates?.find((r) => r.serviceTypeId === t.id)?.price != null ? String(c.rates!.find((r) => r.serviceTypeId === t.id)!.price) : ""}
                  placeholder="Not priced" />
              </div>
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-slate-500">Leave blank if you don&apos;t offer that service to this client. Visits without a price can&apos;t be invoiced.</p>
      </fieldset>
      <fieldset className="sm:col-span-2">
        <legend className="label">Locations</legend>
        {c?.locations && c.locations.length > 0 && (
          <ul className="mb-2 divide-y divide-slate-100 rounded-md border border-slate-200 text-sm">
            {c.locations.map((l) => (
              <li key={l.id}>
                <Link href={`/locations/${l.id}`} className="flex min-h-11 flex-wrap items-center gap-x-2 px-3 py-1.5 hover:underline">
                  <MapPin className="h-4 w-4 shrink-0 text-slate-500" /><span className="font-semibold">{l.name}</span>
                  <span className="text-slate-500">{l.address}</span>
                  {!l.active && <span className="badge bg-slate-100 text-slate-700">inactive</span>}
                  {l.latitude == null && <span className="badge bg-amber-100 text-amber-800">no map position</span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
        <NewLocations start={c?.id ? 0 : 1} />
      </fieldset>
      {c?.id && (
        <fieldset className="sm:col-span-2">
          <legend className="label">SOPs for this client</legend>
          {c.sops && c.sops.length > 0 && (
            <ul className="mb-2 divide-y divide-slate-100 rounded-md border border-slate-200 text-sm">
              {c.sops.map((s) => <li key={s.id}><Link href={`/sops#${s.id}`} className="flex min-h-11 items-center gap-2 px-3 hover:underline"><BookOpen className="h-4 w-4 shrink-0 text-slate-500" />{s.title}</Link></li>)}
            </ul>
          )}
          <Link href={`/sops?for=client:${c.id}#new`} className="btn-secondary">Add SOP</Link>
        </fieldset>
      )}
      <button className="btn-primary w-fit">Save</button>
    </form>
  );
}

export default async function Clients({ searchParams }: { searchParams: Promise<{ open?: string; error?: string; saved?: string }> }) {
  const me = await requireUser("MANAGER");
  const scope = await scopeOf(me.id, me.role);
  const sb = admin();
  const sp = await searchParams;
  const today = todayDate();
  const [base, c, st, rSeries, rNext, rTeam] = await Promise.all([
    baseUrl(),
    sb.from("Client").select("*, locations:Location(id, name, address, latitude, active, jobTemplate), sops:Sop(id, title), rates:ClientRate(*), invoices:Invoice(id, status)").order("name"),
    sb.from("ServiceType").select("*").eq("active", true).order("sortOrder").order("name"),
    sb.from("JobSeries").select("*, user:User!JobSeries_userId_fkey(name), serviceType:ServiceType(name)").eq("active", true).order("createdAt"),
    sb.from("Assignment").select("seriesId, date").not("seriesId", "is", null).eq("status", "SCHEDULED").gte("date", today).order("date").limit(5000),
    sb.from("User").select("id, name").eq("active", true).order("name"),
  ]);
  const nextBy = new Map<string, string>();
  for (const v of must(rNext, "next visits") as { seriesId: string; date: string }[]) if (!nextBy.has(v.seriesId)) nextBy.set(v.seriesId, v.date);
  const allSeries = (must(rSeries, "repeating jobs") as Omit<ScheduleSeries, "next">[]).map((x) => ({ ...x, next: nextBy.get(x.id) ?? null }));
  const team = must(rTeam, "team") as { id: string; name: string }[];
  const services = must(st, "services") as ServiceType[];
  const clients = (must(c, "clients") as (Client & { locations: Pick<Location, "id" | "name" | "address" | "latitude" | "active" | "jobTemplate">[]; sops: { id: string; title: string }[]; rates: ClientRate[]; invoices: { id: string; status: string }[] })[])
    .filter((x) => !scope || scope.clientIds.includes(x.id))
    .map((x) => ({ ...x, locations: x.locations.filter((l) => !scope || scope.locationIds.includes(l.id)) }))
    .map((x) => ({ ...x, locations: [...x.locations].sort((a, b) => a.name.localeCompare(b.name)), sops: [...x.sops].sort((a, b) => a.title.localeCompare(b.title)), invoices: x.invoices.filter((i) => i.status === "SENT") }));
  return (
    <>
      <PageHeader title="Clients" />
      {sp.error && <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{sp.error.slice(0, 200)}</div>}
      {sp.saved === "schedule" && <div className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Saved. Future visits now follow the new frequency.</div>}
      <div className="space-y-3">
        {clients.map((c) => {
          const series = allSeries.filter((x) => c.locations.some((l) => l.id === x.locationId));
          const often = scheduleSummary(series);
          return (
          <details key={c.id} id={`client-${c.id}`} className="card scroll-mt-4" open={sp.open === c.id}>
            <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2">
              <span>
                <span className="font-semibold">{c.name}</span> <span className="text-sm text-slate-500">· {c.contactName ?? "no contact"} · {c.email ?? "no email"}</span> <HomeFlags c={c} />
                <span className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-500">
                  {services.map((t) => {
                    const r = c.rates.find((x) => x.serviceTypeId === t.id);
                    return <span key={t.id}>{t.name}: {r ? <b className="text-slate-700">{money(r.price)}</b> : <span className="text-amber-600">not priced</span>}</span>;
                  })}
                </span>
              </span>
              <span className="flex gap-2 text-xs">
                <span className="badge bg-slate-100 text-slate-700">{c.locations.length} location{c.locations.length === 1 ? "" : "s"}</span>
                {often ? <span className="badge bg-slate-100 text-slate-700"><Repeat className="mr-1 h-3 w-3" />{often}</span> : c.locations.some((l) => l.active) && <span className="badge bg-amber-100 text-amber-800">no repeating cleans</span>}
                {c.invoices.length > 0 && <span className="badge bg-blue-100 text-blue-700">{c.invoices.length} unpaid</span>}
                {c.reportsEnabled && <span className="badge bg-emerald-100 text-emerald-700">reports on</span>}
                {c.waveCustomerId ? <span className="badge bg-emerald-100 text-emerald-700">linked to Wave</span> : <span className="badge bg-slate-100 text-slate-500">not in Wave yet</span>}
              </span>
            </summary>
            <ClientSchedule clientId={c.id} locations={c.locations} series={series} services={services} team={team} today={today} />
            <ClientFields c={c} services={services} />
            <div className="mt-4 border-t border-slate-200 pt-3">
              <div className="label">Client portal</div>
              <p className="mb-2 text-sm text-slate-600">A read-only link for {c.name}: upcoming visits, visit reports and invoices. No password, so share it only with the client.</p>
              <ShareLink url={`${base}/c/${c.portalToken}`} text={`Your visits and invoices with KS Precision Cleaning:`}
                emailReady={emailConfigured() && !!(c.reportEmail || c.email)} email={emailPortalLink.bind(null, c.id)} />
              {me.role === "OWNER" && (
                <details className="mt-2">
                  <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">Make a new link</summary>
                  <form action={rotatePortalToken.bind(null, c.id)} className="mt-1 flex flex-wrap items-center gap-2">
                    <span className="text-sm text-slate-600">The old link stops working at once.</span>
                    <button className="btn-danger">Make new link</button>
                  </form>
                </details>
              )}
            </div>
          </details>
          );
        })}
        <details className="card"><summary className="cursor-pointer font-semibold text-brand-600">New client</summary><ClientFields services={services} /></details>
      </div>
    </>
  );
}
