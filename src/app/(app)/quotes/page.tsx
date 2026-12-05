import Link from "next/link";
import { Calculator, Settings2 } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { admin, must } from "@/lib/supabase/server";
import { Badge, Empty, PageHeader } from "@/components/ui";
import { visibleClientIds } from "@/lib/access";
import { fmtDate, money, today } from "@/lib/format";
import { frequencyLabel, homeSize, quoteState } from "@/lib/quote";
import type { Quote } from "@/lib/types";

export const dynamic = "force-dynamic";

type Row = Quote & { client: { name: string } | null; serviceType: { name: string } | null };

/** Every quote this person may see, newest first, with a filter by state. */
export default async function QuotesPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const me = await requireUser("MANAGER");
  const sp = await searchParams;
  const ids = await visibleClientIds(me);
  let q = admin().from("Quote").select("*, client:Client(name), serviceType:ServiceType(name)").order("createdAt", { ascending: false }).limit(300);
  if (ids) q = q.or(`clientId.in.(${ids.length ? ids.join(",") : "00000000-0000-0000-0000-000000000000"}),and(clientId.is.null,createdById.eq.${me.id}))`);
  const rows = must(await q, "quotes") as Row[];
  const t = today();
  const withState = rows.map((r) => ({ ...r, state: quoteState(r, t) }));
  const show = ["open", "ACCEPTED", "DECLINED", "EXPIRED", "all"].includes(sp.show ?? "") ? sp.show! : "open";
  const list = withState.filter((r) => show === "all" ? true : show === "open" ? r.state === "DRAFT" || r.state === "SENT" : r.state === show);
  const count = (s: string) => withState.filter((r) => (s === "open" ? r.state === "DRAFT" || r.state === "SENT" : r.state === s)).length;
  const tabs: [string, string][] = [["open", `Open (${count("open")})`], ["ACCEPTED", `Accepted (${count("ACCEPTED")})`], ["EXPIRED", `Expired (${count("EXPIRED")})`], ["DECLINED", `Declined (${count("DECLINED")})`], ["all", "All"]];
  return (
    <>
      <PageHeader title="Quotes" subtitle="Price a home from its size, the kind of clean and how often, then send a branded PDF the customer can accept online."
        action={<div className="flex flex-wrap gap-2">
          <Link href="/quotes/settings" className="btn-secondary"><Settings2 className="h-4 w-4" />Prices</Link>
          <Link href="/quotes/new" className="btn-primary"><Calculator className="h-4 w-4" />New quote</Link>
        </div>} />
      <div className="mb-4 flex flex-wrap gap-2">
        {tabs.map(([k, label]) => <Link key={k} href={`/quotes?show=${k}`} className={`chip ${show === k ? "bg-ink text-paper" : "bg-slate-100 text-slate-700"}`}>{label}</Link>)}
      </div>
      {list.length === 0 ? <Empty>No quotes here yet. <Link href="/quotes/new" className="underline">Make one</Link>.</Empty> : (
        <div className="space-y-2">
          {list.map((r) => (
            <Link key={r.id} href={`/quotes/${r.id}`} className="card block hover:border-slate-400">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2"><span className="font-semibold">{r.client?.name ?? r.prospectName}</span><Badge value={r.state} />{r.source === "WEB" && <span className="badge bg-sky-100 text-sky-800">website</span>}</div>
                  <div className="mt-0.5 text-sm text-slate-500">{r.number} · {r.serviceType?.name ?? "Cleaning"} · {frequencyLabel(r.frequency)}</div>
                  <div className="text-xs text-slate-500">{homeSize(r)}{r.sqftMeasured ? " (laser)" : ""} · {fmtDate(r.createdAt.slice(0, 10))}{r.validUntil && r.state === "SENT" ? ` · valid until ${fmtDate(r.validUntil)}` : ""}</div>
                </div>
                <div className="text-right">
                  <div className="font-serif text-2xl font-black">{money(Number(r.perVisit))}</div>
                  <div className="text-xs text-slate-500">{r.frequency === "once" ? "one-time" : "per visit"}</div>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
