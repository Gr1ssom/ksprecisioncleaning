import { notFound } from "next/navigation";
import { admin, must } from "@/lib/supabase/server";
import type { Client, Invoice } from "@/lib/types";
import { requireUser } from "@/lib/auth";
import { Badge, PageHeader } from "@/components/ui";
import { fmtDate, fmtDateTime, money } from "@/lib/format";
import { waveConfigured } from "@/lib/wave";
import { InvoiceActions } from "./InvoiceActions";
import { canOpenClient } from "@/lib/access";
import { FileDown } from "lucide-react";

export const dynamic = "force-dynamic";

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireUser("MANAGER");
  const { id } = await params;
  const inv = must(await admin().from("Invoice").select("*, client:Client(*)").eq("id", id).maybeSingle(), "invoice") as (Invoice & { client: Client }) | null;
  if (!inv || !(await canOpenClient(me, inv.clientId))) notFound();
  const lines = inv.lines;
  return (
    <>
      <PageHeader title={`Invoice ${inv.number}`} subtitle={inv.client.name} action={<Badge value={inv.status} />} />
      {inv.waveError && <div className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-700">{inv.waveError}</div>}
      <div className="card mb-4 max-w-3xl">
        <div className="mb-4 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
          <div><div className="label">Bill to</div>{inv.client.name}<div className="text-xs text-slate-500">{inv.client.email}</div></div>
          <div><div className="label">Issued</div>{fmtDate(inv.issueDate)}</div>
          <div><div className="label">Due</div>{fmtDate(inv.dueDate)}</div>
          <div><div className="label">Wave</div>{inv.waveViewUrl ? <a href={inv.waveViewUrl} target="_blank" rel="noreferrer" className="text-brand-600 underline">View in Wave</a> : "—"}</div>
        </div>
        <table className="tbl">
          <thead><tr><th>Description</th><th className="text-right">Qty</th><th className="text-right">Price</th><th className="text-right">Amount</th></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}><td>{l.description}</td><td className="text-right">{l.quantity}</td><td className="text-right">{money(l.unitPrice)}</td><td className="text-right">{money(l.quantity * l.unitPrice)}</td></tr>
            ))}
            <tr><td colSpan={3} className="text-right font-semibold">Total</td><td className="text-right text-lg font-bold">{money(inv.total)}</td></tr>
          </tbody>
        </table>
        {inv.memo && <p className="mt-3 text-sm text-slate-600">Memo: {inv.memo}</p>}
        {inv.sentAt && <p className="mt-2 text-xs text-slate-500">Sent {fmtDateTime(inv.sentAt)}</p>}
        {inv.status === "PAID" && inv.paidAt && <p className="mt-1 text-xs text-slate-500">Marked paid {fmtDateTime(inv.paidAt)}</p>}
      </div>
      <div className="flex flex-wrap items-start gap-2">
        <InvoiceActions id={inv.id} status={inv.status} wave={waveConfigured()} />
        <a href={`/invoices/${inv.id}/pdf`} download className="btn-secondary"><FileDown className="h-4 w-4" />Download PDF</a>
      </div>
    </>
  );
}
