import { FileText } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { admin, must } from "@/lib/supabase/server";
import { Badge, Empty, PageHeader, Stat } from "@/components/ui";
import { signedUrls } from "@/lib/storage";
import { isLead } from "@/lib/session";
import { decideReceipt, markReimbursed, stockReceipt } from "@/app/actions/money";
import { fmtDate, fmtDateTime, money, today } from "@/lib/format";
import type { Assignment, Location, Receipt } from "@/lib/types";
import { ReceiptForm } from "./ReceiptForm";

export const dynamic = "force-dynamic";

type Row = Receipt & { submittedBy: { name: string } | null; depot: { name: string } | null };

/** Receipts: anyone scans one in; the owner approves, books it as an expense and pays people back. */
export default async function Receipts({ searchParams }: { searchParams: Promise<{ sent?: string; error?: string; new?: string; show?: string }> }) {
  const me = await requireUser("STAFF");
  const sp = await searchParams;
  const owner = me.role === "OWNER";
  const lead = isLead(me.role);
  const sb = admin();
  let q = sb.from("Receipt").select("*, submittedBy:User!Receipt_submittedById_fkey(name), depot:SupplyDepot(name)").order("createdAt", { ascending: false }).limit(sp.show === "all" ? 500 : 60);
  // The owner sees everyone's; others see their own (managers also see what was logged into stock).
  if (!owner) q = q.eq("submittedById", me.id);
  const [rows, supplies, depots, jobs] = await Promise.all([
    q.then((r) => must(r, "receipts") as Row[]),
    sb.from("Supply").select("id, name").order("name").then((r) => must(r, "supplies") as { id: string; name: string }[]),
    lead ? sb.from("SupplyDepot").select("id, name").order("name").then((r) => must(r, "supply locations") as { id: string; name: string }[]) : [],
    sb.from("Assignment").select("id, date, startTime, location:Location(name)").eq("userId", me.id).gte("date", today(-14)).lte("date", today(1)).order("date", { ascending: false }).limit(20)
      .then((r) => (must(r, "jobs") as unknown as (Pick<Assignment, "id" | "date" | "startTime"> & { location: Pick<Location, "name"> })[]).map((j) => ({ id: j.id, name: `${fmtDate(j.date)} · ${j.location.name}` }))),
  ]);
  const urls = await signedUrls(rows.map((r) => r.photoPath), 600);
  const waiting = rows.filter((r) => r.status === "SUBMITTED");
  const owed = rows.filter((r) => r.status === "APPROVED" && r.reimburse);
  const supplyName = Object.fromEntries(supplies.map((s) => [s.id, s.name]));

  const card = (r: Row) => (
    <li key={r.id} id={r.id} className="card scroll-mt-20">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="font-semibold">{money(r.total)}{r.vendor && <span className="font-normal text-slate-600"> · {r.vendor}</span>}</div>
          <div className="text-xs text-slate-500">{fmtDate(r.purchaseDate)} · {r.category}{owner && r.submittedBy ? ` · ${r.submittedBy.name}` : ""}{r.purpose ? ` · ${r.purpose}` : ""}</div>
        </div>
        <span className="flex flex-wrap items-center gap-1">
          {r.reimburse && <span className="badge bg-blue-100 text-blue-700">pay back</span>}
          <Badge value={r.status} label={{ SUBMITTED: "waiting", APPROVED: "approved", REJECTED: "not approved", REIMBURSED: "paid back" }[r.status]} />
        </span>
      </div>
      {r.lines.length > 0 && (
        <table className="tbl mt-2 text-sm">
          <tbody>{r.lines.map((l, i) => <tr key={i}><td>{l.description || (l.supplyId ? supplyName[l.supplyId] : "")}{l.supplyId && <span className="block text-xs text-slate-500">inventory item</span>}</td><td className="text-right tabular-nums">{l.qty} × {money(l.unitCost)}</td><td className="text-right tabular-nums">{money(l.qty * l.unitCost)}</td></tr>)}</tbody>
        </table>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        {r.photoPath && (urls[r.photoPath] ? <a href={urls[r.photoPath]} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 underline underline-offset-2"><FileText className="h-4 w-4" />View receipt</a> : <span className="text-xs text-amber-700">Receipt couldn&apos;t be loaded. Refresh.</span>)}
        {r.stockedAt && <span className="text-xs text-slate-500">Added to stock{r.depot ? ` at ${r.depot.name}` : ""}</span>}
        {r.decisionNote && <span className="text-xs text-slate-600">Note: {r.decisionNote}</span>}
        {r.reimbursedAt && <span className="text-xs text-slate-500">Paid back {fmtDateTime(r.reimbursedAt)}</span>}
      </div>
      {owner && r.status === "SUBMITTED" && (
        <form action={decideReceipt} className="mt-3 space-y-2 border-t border-slate-100 pt-3">
          <input type="hidden" name="id" value={r.id} />
          <input name="note" className="input" placeholder="Note to them (optional)" />
          {depots.length > 0 && r.lines.some((l) => l.supplyId) && !r.stockedAt && (
            <select name="depotId" className="input" aria-label="Add items to stock at"><option value="">Don&apos;t add the items to stock</option>{depots.map((d) => <option key={d.id} value={d.id}>Add items to stock at {d.name}</option>)}</select>
          )}
          <div className="flex gap-2"><button name="decision" value="approve" className="btn-success flex-1">Approve</button><button name="decision" value="reject" className="btn-danger flex-1">Reject</button></div>
        </form>
      )}
      {owner && r.status === "APPROVED" && r.reimburse && (
        <form action={markReimbursed} className="mt-3 border-t border-slate-100 pt-3"><input type="hidden" name="id" value={r.id} /><button className="btn-secondary">Mark paid back</button></form>
      )}
      {lead && r.status !== "REJECTED" && !r.stockedAt && r.lines.some((l) => l.supplyId) && depots.length > 0 && r.status !== "SUBMITTED" && (
        <form action={stockReceipt} className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
          <input type="hidden" name="id" value={r.id} />
          <select name="depotId" className="input flex-1" aria-label="Supply location">{depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
          <button className="btn-secondary">Add items to stock</button>
        </form>
      )}
    </li>
  );

  return (
    <>
      <PageHeader title="Receipts" subtitle={owner ? "Scan receipts, approve what the team sends and pay people back. Approved receipts are booked as expenses." : "Scan a receipt for supplies or anything you bought for work. The owner approves it and pays you back if you paid."} />
      {sp.error && <div className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{sp.error.slice(0, 200)}</div>}
      {sp.sent && <div className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{owner ? "Saved and booked as an expense." : "Sent. You'll get an alert when the owner approves it."}</div>}
      {owner && (
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3">
          <Stat label="Waiting for you" value={waiting.length} tone={waiting.length ? "amber" : "slate"} />
          <Stat label="To pay back" value={money(owed.reduce((s, r) => s + Number(r.total), 0))} hint={`${owed.length} receipt${owed.length === 1 ? "" : "s"}`} tone={owed.length ? "blue" : "slate"} />
        </div>
      )}
      <details className="card mb-5" open={!!sp.new || rows.length === 0}>
        <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Scan a receipt</summary>
        <div className="mt-3"><ReceiptForm supplies={supplies} depots={depots} jobs={jobs} lead={lead} today={today()} /></div>
      </details>
      <p className="muted mb-3">Pay-backs: add them in Wave as a non-taxable reimbursement on the next payroll for W-2 staff, or as a bill payment for a 1099 contractor. Receipts can&apos;t be read automatically yet: type the total (and items if you want them in stock).</p>
      {owner && waiting.length > 0 && <><h2 className="h2 mb-2">Waiting for approval</h2><ul className="mb-5 space-y-3">{waiting.map(card)}</ul></>}
      {owner && owed.length > 0 && <><h2 className="h2 mb-2">To pay back</h2><ul className="mb-5 space-y-3">{owed.map(card)}</ul></>}
      <h2 className="h2 mb-2">{owner ? "All receipts" : "My receipts"}</h2>
      {rows.length === 0 ? <Empty>No receipts yet.</Empty> : <ul className="space-y-3">{rows.filter((r) => !owner || (r.status !== "SUBMITTED" && !(r.status === "APPROVED" && r.reimburse))).map(card)}</ul>}
      {rows.length >= 60 && sp.show !== "all" && <a href="/receipts?show=all" className="btn-secondary mt-3">Show older</a>}
    </>
  );
}
