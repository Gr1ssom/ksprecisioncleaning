import { FileText, Search } from "lucide-react";
import { admin, must } from "@/lib/supabase/server";
import type { SafetySheet, Supply } from "@/lib/types";
import { requireUser } from "@/lib/auth";
import { isLead } from "@/lib/session";
import { Empty, PageHeader } from "@/components/ui";
import { signedUrls } from "@/lib/storage";
import { fmtDate } from "@/lib/format";
import { sdsSearchUrl, sdsState, type SdsState } from "@/lib/sdsRules";
import { archiveSheet, retrySds } from "@/app/actions/sds";
import { SdsForm } from "./SdsForm";

export const dynamic = "force-dynamic";

type Item = Pick<Supply, "id" | "name" | "sku">;
type Row = { key: string; name: string; sheet: SafetySheet | null; item: Item | null; state: SdsState };

const STATE_BADGE: Record<SdsState, [string, string]> = {
  found: ["", ""],
  searching: ["bg-amber-100 text-amber-800", "Looking for the SDS…"],
  stuck: ["bg-amber-100 text-amber-800", "Search didn't finish"],
  missing: ["bg-red-100 text-red-700", "No SDS yet"],
};

/** Safety Data Sheets: everyone signed in can open them (OSHA HazCom: ready access for staff). */
export default async function SafetySheets({ searchParams }: { searchParams: Promise<{ q?: string; error?: string }> }) {
  const user = await requireUser("STAFF");
  const lead = isLead(user.role);
  const sp = await searchParams;
  const sb = admin();
  const [sheets, items] = await Promise.all([
    sb.from("SafetySheet").select("*").is("archivedAt", null).order("productName").then((r) => must(r, "safety data sheets") as SafetySheet[]),
    sb.from("Supply").select("id, name, sku").order("name").then((r) => must(r, "inventory") as Item[]),
  ]);
  const itemById = new Map(items.map((i) => [i.id, i]));
  const withSheet = new Set(sheets.map((x) => x.supplyId).filter(Boolean));
  const now = Date.now();
  let rows: Row[] = [
    ...sheets.map((sh) => ({ key: sh.supplyId && itemById.has(sh.supplyId) ? `supply-${sh.supplyId}` : `sheet-${sh.id}`, name: sh.productName, sheet: sh, item: sh.supplyId ? itemById.get(sh.supplyId) ?? null : null, state: sdsState(sh, now) })),
    ...items.filter((i) => !withSheet.has(i.id)).map((i) => ({ key: `supply-${i.id}`, name: i.name, sheet: null, item: i, state: "missing" as const })),
  ];
  const q = (sp.q ?? "").trim().toLowerCase();
  if (q) rows = rows.filter((r) => [r.name, r.sheet?.manufacturer, r.item?.name, r.item?.sku].some((v) => v?.toLowerCase().includes(q)));
  rows.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const letter = /^[a-z]/i.test(r.name) ? r.name[0].toUpperCase() : "#";
    groups.set(letter, [...(groups.get(letter) ?? []), r]);
  }
  const fileUrls = await signedUrls(sheets.map((x) => x.filePath));
  const missingCount = items.filter((i) => !sheets.some((x) => x.supplyId === i.id && sdsState(x, now) === "found")).length;

  return (
    <>
      <PageHeader title="Safety data sheets" subtitle="What is in each product, its hazards and first aid. Open one before using a product you don't know." />
      {sp.error && <div className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{sp.error.slice(0, 200)}</div>}
      {lead && missingCount > 0 && (
        <div className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
          {missingCount} inventory {missingCount === 1 ? "item has" : "items have"} no SDS yet. OSHA requires one on hand for every chemical product staff use.
        </div>
      )}
      <form className="mb-4"><input name="q" defaultValue={sp.q} className="input max-w-sm" placeholder="Search products…" aria-label="Search products" /></form>
      {rows.length === 0 && <Empty>{q ? "Nothing matches that search." : "No products yet. Items added to inventory show up here."}</Empty>}
      {[...groups.entries()].map(([letter, list]) => (
        <section key={letter} className="mb-5">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{letter}</h2>
          <div className="space-y-2">
            {list.map((r) => {
              const sh = r.sheet;
              const openUrl = sh?.filePath ? fileUrls[sh.filePath] ?? sh.url : sh?.url;
              const [tone, label] = STATE_BADGE[r.state];
              return (
                <div key={r.key} id={r.key} className="card scroll-mt-20">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold">{r.name}</div>
                      <div className="text-xs text-slate-500">
                        {[sh?.manufacturer, r.item && r.item.name !== r.name ? `Inventory: ${r.item.name}` : null, r.item?.sku ? `SKU ${r.item.sku}` : null].filter(Boolean).join(" · ") || " "}
                      </div>
                    </div>
                    {r.state === "found" && sh
                      ? <span className={`badge ${sh.source === "AUTO" ? "bg-blue-100 text-blue-700" : "bg-slate-100 text-slate-700"}`}>{sh.source === "AUTO" ? "found automatically" : "added by hand"}</span>
                      : <span className={`badge ${tone}`}>{label}</span>}
                  </div>

                  {r.state === "found" && sh && (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {openUrl
                        ? <a href={openUrl} target="_blank" rel="noreferrer" className="btn-secondary"><FileText className="h-4 w-4" />Open SDS</a>
                        : <span className="text-sm text-amber-700">The file couldn&apos;t be loaded. Refresh the page.</span>}
                      {sh.filePath && sh.url && <a href={sh.url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-sm text-slate-500 underline underline-offset-2">Source</a>}
                      <span className="text-xs text-slate-500">{sh.checkedAt ? `Checked ${fmtDate(sh.checkedAt)}` : `Added ${fmtDate(sh.createdAt)}`}</span>
                    </div>
                  )}

                  {r.state !== "found" && (
                    <div className="mt-3 space-y-2">
                      {r.state === "searching" && <p className="text-sm text-slate-500">Searching the manufacturer&apos;s site. This takes a minute or two; refresh to see it.</p>}
                      {r.state === "missing" && sh?.note && <p className="text-sm text-slate-500">{sh.note}</p>}
                      {r.state === "missing" && !lead && <p className="text-sm text-slate-500">Ask a manager to add it. Until then, read the product label before use.</p>}
                      <div className="flex flex-wrap items-center gap-2">
                        <a href={sdsSearchUrl(r.item?.name ?? r.name)} target="_blank" rel="noreferrer" className="btn-secondary"><Search className="h-4 w-4" />Search the web</a>
                        {lead && r.item && r.state !== "searching" && (
                          <form action={retrySds}><input type="hidden" name="supplyId" value={r.item.id} /><button className="btn-secondary">Search again</button></form>
                        )}
                      </div>
                      {lead && (
                        <details className="border-t border-slate-100 pt-2">
                          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">Attach by hand</summary>
                          <SdsForm supplyId={r.item?.id} productName={r.item?.name ?? r.name} sheet={sh && !r.item ? sh : undefined} />
                        </details>
                      )}
                    </div>
                  )}

                  {lead && sh && r.state === "found" && (
                    <details className="mt-3 border-t border-slate-100 pt-2">
                      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">Replace or archive</summary>
                      <SdsForm sheet={sh} />
                      <form action={archiveSheet} className="mt-3 border-t border-slate-100 pt-3">
                        <input type="hidden" name="id" value={sh.id} />
                        <button className="btn-secondary">Archive</button>
                        <p className="mt-1 text-xs text-slate-500">Archived sheets are kept for the record but no longer shown.</p>
                      </form>
                    </details>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {lead && (
        <details id="new" className="card max-w-2xl">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-brand-600">Add a sheet</summary>
          <SdsForm items={items.filter((i) => !withSheet.has(i.id))} />
        </details>
      )}
    </>
  );
}
