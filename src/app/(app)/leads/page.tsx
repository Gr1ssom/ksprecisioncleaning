import Link from "next/link";
import { ExternalLink, Search } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { admin, must } from "@/lib/supabase/server";
import { Empty, PageHeader } from "@/components/ui";
import { fmtDate, fmtDateTime, money, today } from "@/lib/format";
import { LEAD_STATUSES, leadLabel, leadOpen } from "@/lib/myday";
import { getLeadScan } from "@/lib/leadScan";
import { addLead, dismissFind, saveFind, saveLeadScan, scanNow, updateLead } from "@/app/actions/myday";
import type { Lead, LeadFind } from "@/lib/types";

export const dynamic = "force-dynamic";
// "Scan now" runs the web search after the reply; give it time to finish.
export const maxDuration = 300;

const TONE: Record<string, string> = {
  NEW: "bg-blue-100 text-blue-700", CONTACTED: "bg-slate-100 text-slate-700", WALKTHROUGH: "bg-purple-100 text-purple-800",
  QUOTED: "bg-amber-100 text-amber-800", WON: "bg-emerald-100 text-emerald-700", LOST: "bg-red-100 text-red-700",
};
const SOURCE: Record<string, string> = { MANUAL: "added by hand", SCAN: "found online", WEB_QUOTE: "website quote" };
const FILTERS = [["open", "Open"], ["won", "Won"], ["lost", "Lost"], ["all", "All"]] as const;

/** Prospective clients, and public posts the daily scan found where people ask for a cleaner. */
export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ show?: string; error?: string; saved?: string; scanning?: string; finds?: string }> }) {
  const me = await requireUser("MANAGER");
  const sp = await searchParams;
  const show = FILTERS.some(([k]) => k === sp.show) ? sp.show! : "open";
  const sb = admin();
  let lq = sb.from("Lead").select("*").order("followUp", { ascending: true, nullsFirst: false }).order("createdAt", { ascending: false }).limit(300);
  if (show === "open") lq = lq.not("status", "in", "(WON,LOST)");
  else if (show === "won") lq = lq.eq("status", "WON");
  else if (show === "lost") lq = lq.eq("status", "LOST");
  const allFinds = sp.finds === "all";
  let fq = sb.from("LeadFind").select("*").order("foundAt", { ascending: false }).limit(allFinds ? 100 : 40);
  if (!allFinds) fq = fq.eq("status", "NEW");
  const [rLeads, rFinds, scan] = await Promise.all([lq, fq, getLeadScan()]);
  const list = must(rLeads, "leads") as Lead[];
  const finds = must(rFinds, "posts found") as LeadFind[];
  const now = today();
  const owner = me.role === "OWNER";

  return (
    <>
      <PageHeader title="Leads" subtitle="People who might become clients: follow them up from first contact to booked." />
      {sp.error && <div className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{sp.error}</div>}
      {sp.saved && <div className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">Scan settings saved.</div>}

      <div className="mb-4 flex flex-wrap gap-2">
        {FILTERS.map(([k, label]) => (
          <Link key={k} href={k === "open" ? "/leads" : `/leads?show=${k}`} className={`chip ${show === k ? "bg-ink text-paper" : "bg-slate-100 text-slate-700"}`}>{label}</Link>
        ))}
      </div>

      <details className="card mb-5">
        <summary className="flex min-h-10 cursor-pointer items-center font-semibold text-slate-900">Add a lead</summary>
        <form action={addLead} className="mt-3 grid gap-3 sm:grid-cols-2">
          <div><label className="label" htmlFor="l-name">Name</label><input id="l-name" name="name" className="input" required maxLength={160} /></div>
          <div><label className="label" htmlFor="l-contact">Phone or email</label><input id="l-contact" name="contact" className="input" maxLength={300} /></div>
          <div><label className="label" htmlFor="l-area">Town or address</label><input id="l-area" name="area" className="input" maxLength={300} /></div>
          <div><label className="label" htmlFor="l-service">What they need</label><input id="l-service" name="service" className="input" placeholder="Weekly clean, office, move-out …" maxLength={300} /></div>
          <div><label className="label" htmlFor="l-quote">Quote ($, optional)</label><input id="l-quote" name="quote" type="number" min={0} step="0.01" className="input" /></div>
          <div><label className="label" htmlFor="l-follow">Follow up on</label><input id="l-follow" name="followUp" type="date" className="input" defaultValue={now} /></div>
          <div className="sm:col-span-2"><label className="label" htmlFor="l-url">Link (a Facebook post, listing …)</label><input id="l-url" name="url" type="url" className="input" placeholder="https://" /></div>
          <div className="sm:col-span-2"><label className="label" htmlFor="l-notes">Notes</label><textarea id="l-notes" name="notes" className="input min-h-20" maxLength={2000} /></div>
          <div className="sm:col-span-2"><button className="btn-primary">Add</button></div>
        </form>
      </details>

      {list.length === 0 ? <Empty>{show === "open" ? "No open leads. Add one, or save a post from Found online below." : "None here."}</Empty> : (
        <ul className="space-y-3">
          {list.map((l) => {
            const due = leadOpen(l.status) && l.followUp && l.followUp <= now;
            return (
              <li key={l.id} id={`lead-${l.id}`} className="card scroll-mt-20">
                <div className="flex flex-wrap items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-slate-900">{l.name}</div>
                    <div className="text-sm text-slate-600">{[l.service, l.area, l.contact].filter(Boolean).join(" · ") || "No details yet"}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className={`badge ${TONE[l.status]}`}>{leadLabel(l.status)}</span>
                      {l.quote != null && <span>{money(l.quote)}</span>}
                      <span>{SOURCE[l.source] ?? l.source}, {fmtDate(l.createdAt)}</span>
                      {leadOpen(l.status) && l.followUp && <span className={due ? "badge bg-red-100 text-red-700" : ""}>follow up {l.followUp === now ? "today" : fmtDate(l.followUp + "T12:00:00Z")}</span>}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {l.url && <a href={l.url} target="_blank" rel="noopener noreferrer nofollow" className="btn-secondary"><ExternalLink className="h-4 w-4" />Post</a>}
                    {l.quoteId ? <Link href={`/quotes/${l.quoteId}`} className="btn-secondary">Quote</Link> : leadOpen(l.status) && <Link href={`/quotes/new?leadId=${l.id}`} className="btn-secondary">Make a quote</Link>}
                  </div>
                </div>
                {l.notes && <p className="mt-2 whitespace-pre-line text-sm text-slate-700">{l.notes}</p>}
                <details className="mt-2">
                  <summary className="flex min-h-10 cursor-pointer items-center text-sm font-semibold text-slate-700">Update</summary>
                  <form action={updateLead.bind(null, l.id)} className="mt-2 grid gap-3 sm:grid-cols-4">
                    <input type="hidden" name="back" value={`/leads${show === "open" ? "" : `?show=${show}`}#lead-${l.id}`} />
                    <div><label className="label" htmlFor={`s-${l.id}`}>Status</label>
                      <select id={`s-${l.id}`} name="status" className="input" defaultValue={l.status}>{LEAD_STATUSES.map((s) => <option key={s} value={s}>{leadLabel(s)}</option>)}</select></div>
                    <div><label className="label" htmlFor={`f-${l.id}`}>Follow up on</label><input id={`f-${l.id}`} name="followUp" type="date" className="input" defaultValue={l.followUp ?? ""} /></div>
                    <div><label className="label" htmlFor={`q-${l.id}`}>Quote ($)</label><input id={`q-${l.id}`} name="quote" type="number" min={0} step="0.01" className="input" defaultValue={l.quote ?? ""} /></div>
                    <div><label className="label" htmlFor={`c-${l.id}`}>Phone or email</label><input id={`c-${l.id}`} name="contact" className="input" defaultValue={l.contact ?? ""} maxLength={300} /></div>
                    <div className="sm:col-span-4"><label className="label" htmlFor={`n-${l.id}`}>Notes</label><textarea id={`n-${l.id}`} name="notes" className="input min-h-20" defaultValue={l.notes ?? ""} maxLength={2000} /></div>
                    <div className="sm:col-span-4"><button className="btn-primary">Save</button></div>
                  </form>
                </details>
              </li>
            );
          })}
        </ul>
      )}

      <section id="found" className="mt-8 scroll-mt-20">
        <div className="mb-3 flex items-center gap-3"><h2 className="h2">Found online</h2><span className="rule" />
          <Link href={allFinds ? "/leads#found" : "/leads?finds=all#found"} className="text-sm font-semibold text-slate-600 underline">{allFinds ? "New only" : "Show all"}</Link></div>
        {sp.scanning && <div className="mb-3 rounded-xl bg-blue-50 p-3 text-sm text-blue-800">Searching now. It takes a minute or two; you&apos;ll get an alert if it finds anything, and the list updates by itself.</div>}
        <p className="mb-3 text-sm text-slate-600">
          Once a day the app searches public posts within {scan.radius} miles of {scan.areas.join(" and ") || "your service area"} where people ask for a house or office cleaner
          (public Facebook posts and groups, Reddit, Nextdoor, Craigslist, local boards). Private Facebook groups can&apos;t be searched: when you see a post there, add it above with its link.
        </p>
        {finds.length === 0 ? <Empty>{scan.lastRun ? "Nothing new to look at." : "No scan has run yet."}</Empty> : (
          <ul className="space-y-3">
            {finds.map((f) => (
              <li key={f.id} className="card">
                <div className="flex flex-wrap items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <a href={f.url} target="_blank" rel="noopener noreferrer nofollow" className="font-semibold text-slate-900 underline-offset-2 hover:underline">{f.title}</a>
                    {f.snippet && <p className="mt-1 text-sm text-slate-700">{f.snippet}</p>}
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className={`badge ${f.kind === "COMMERCIAL" ? "bg-purple-100 text-purple-800" : "bg-blue-100 text-blue-700"}`}>{f.kind === "COMMERCIAL" ? "commercial" : "residential"}</span>
                      {[f.site, f.area, f.posted && `posted ${f.posted}`, `found ${fmtDate(f.foundAt)}`].filter(Boolean).join(" · ")}
                      {f.status !== "NEW" && <span className="badge bg-slate-100 text-slate-700">{f.status === "SAVED" ? "saved" : "dismissed"}</span>}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <a href={f.url} target="_blank" rel="noopener noreferrer nofollow" className="btn-secondary"><ExternalLink className="h-4 w-4" />Open</a>
                    {f.status !== "DISMISSED" && <form action={saveFind.bind(null, f.id)}><button className="btn-primary">{f.leadId ? "View lead" : "Save as lead"}</button></form>}
                    {f.status === "NEW" && <form action={dismissFind.bind(null, f.id)}><button className="btn-secondary">Dismiss</button></form>}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section id="scan" className="card mt-8 scroll-mt-20">
        <div className="mb-3 flex items-center gap-3"><h2 className="eyebrow">Daily scan</h2><span className="rule" /></div>
        <p className="text-sm text-slate-600">
          {scan.enabled ? "On" : "Off"} · {scan.radius} miles around {scan.areas.join("; ") || "no area set"}.
          {scan.lastRun ? ` Last run ${fmtDateTime(scan.lastRun)}${scan.lastNote ? `: ${scan.lastNote}` : "."}` : " Hasn't run yet."}
        </p>
        <p className="mt-1 text-xs text-slate-500">The search uses AI with web search; check a post before you contact anyone. It only reads what anyone can see without logging in.</p>
        {owner && (
          <form action={saveLeadScan} className="mt-3 grid gap-3 sm:grid-cols-[2fr_1fr]">
            <div><label className="label" htmlFor="scan-areas">Service area (ZIP codes or towns, one per line)</label>
              <textarea id="scan-areas" name="areas" className="input min-h-24" defaultValue={scan.areas.join("\n")} placeholder={"63080 (Sullivan, MO)\n65453 (Cuba, MO)"} /></div>
            <div className="space-y-3">
              <div><label className="label" htmlFor="scan-radius">Range (miles around them)</label>
                <input id="scan-radius" name="radius" type="number" min={5} max={100} step={5} className="input" defaultValue={scan.radius} /></div>
              <label className="flex min-h-11 items-center gap-2 text-sm text-slate-800"><input type="checkbox" name="enabled" className="h-5 w-5" defaultChecked={scan.enabled} />Scan every day</label>
            </div>
            <div className="sm:col-span-2"><button className="btn-primary">Save</button></div>
          </form>
        )}
        <form action={scanNow} className="mt-3"><button className="btn-secondary" disabled={!scan.areas.length}><Search className="h-4 w-4" />Scan now</button></form>
      </section>
    </>
  );
}
