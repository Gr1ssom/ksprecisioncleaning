import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { Badge, Empty, PageHeader } from "@/components/ui";
import { fmtDateTime, money } from "@/lib/format";
import { cancelPurchaseOrder, checkStockNow, markOrdered, markReceived, savePurchaseOrder } from "@/app/actions/plan";
import type { PurchaseOrder, PurchaseOrderLine, StockLevel, Supply } from "@/lib/types";

export const dynamic = "force-dynamic";

type Order = PurchaseOrder & { depot: { name: string }; lines: (PurchaseOrderLine & { supply: Pick<Supply, "name" | "unit" | "reorderAt"> })[] };

/**
 * Purchase orders. Anything at or below its reorder point lands on its pickup location's draft
 * (made automatically after pickups and stock changes, and checked daily); the owner is told once
 * per draft. Edit quantities, mark ordered, then received (which adds the stock).
 */
export default async function Orders({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  await requireUser("MANAGER");
  const sp = await searchParams;
  const sb = admin();
  const [or, sr, lr] = await Promise.all([
    sb.from("PurchaseOrder").select("*, depot:SupplyDepot(name), lines:PurchaseOrderLine(*, supply:Supply(name, unit, reorderAt))").order("createdAt", { ascending: false }).limit(40),
    sb.from("Supply").select("id, name, unit").order("name"),
    sb.from("StockLevel").select("supplyId, depotId, quantity"),
  ]);
  const orders = must(or, "orders") as unknown as Order[];
  const supplies = must(sr, "supplies") as Pick<Supply, "id" | "name" | "unit">[];
  const stock = must(lr, "stock") as Pick<StockLevel, "supplyId" | "depotId" | "quantity">[];
  const onHand = (supplyId: string, depotId: string) => stock.find((x) => x.supplyId === supplyId && x.depotId === depotId)?.quantity ?? 0;
  const open = orders.filter((o) => o.status === "DRAFT" || o.status === "ORDERED");
  const done = orders.filter((o) => o.status === "RECEIVED" || o.status === "CANCELLED");
  const total = (o: Order) => o.lines.reduce((t, l) => t + l.qty * Number(l.unitCost), 0);

  return (
    <>
      <PageHeader title="Purchase orders" subtitle="Low stock fills a draft for each pickup location. Review it, order, then mark it received."
        action={<form action={checkStockNow}><button className="btn-secondary">Check stock now</button></form>} />
      {sp.error && <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{sp.error.slice(0, 200)}</div>}
      {open.length === 0 && <Empty>No open orders. When something drops to its reorder point, a draft appears here.</Empty>}
      <div className="space-y-4">
        {open.map((o) => (
          <section key={o.id} className="card">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-serif text-xl font-black">{o.number}</div>
                <div className="text-xs text-slate-500">{o.depot.name} · started {fmtDateTime(o.createdAt)}{o.orderedAt ? ` · ordered ${fmtDateTime(o.orderedAt)}` : ""}</div>
              </div>
              <Badge value={o.status} />
            </div>
            <form action={savePurchaseOrder} className="space-y-3">
              <input type="hidden" name="id" value={o.id} />
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {o.lines.map((l) => (
                  <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0 text-sm">
                      <div className="font-medium">{l.supply.name}</div>
                      <div className="text-xs text-slate-500">{onHand(l.supplyId, o.depotId)} {l.supply.unit} on hand · reorder at {l.supply.reorderAt} · {money(l.unitCost)}/{l.supply.unit}</div>
                    </div>
                    <label className="flex items-center gap-2 text-sm">
                      <span className="sr-only">Quantity of {l.supply.name}</span>
                      <input name={`qty_${l.id}`} type="number" min={0} max={9999} defaultValue={l.qty} className="input w-24 text-right" />
                      <span className="w-20 text-right tabular-nums text-slate-500">{money(l.qty * Number(l.unitCost))}</span>
                    </label>
                  </div>
                ))}
                {o.lines.length === 0 && <div className="px-3 py-2 text-sm text-slate-500">No items yet.</div>}
              </div>
              <div className="grid gap-2 sm:grid-cols-[1fr_7rem]">
                <select name="addSupplyId" className="input" defaultValue="" aria-label="Add an item">
                  <option value="">Add an item…</option>
                  {supplies.filter((x) => !o.lines.some((l) => l.supplyId === x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
                <input name="addQty" type="number" min={1} placeholder="Qty" className="input" aria-label="Quantity to add" />
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <input name="vendor" className="input" placeholder="Supplier (optional)" defaultValue={o.vendor ?? ""} aria-label="Supplier" />
                <input name="note" className="input" placeholder="Note (optional)" defaultValue={o.note ?? ""} aria-label="Note" />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm">Total <b className="tabular-nums">{money(total(o))}</b></span>
                <button className="btn-secondary">Save</button>
              </div>
              <p className="text-xs text-slate-500">Set a quantity to 0 to take an item off.</p>
            </form>
            <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-200 pt-3">
              {o.status === "DRAFT" && <form action={markOrdered.bind(null, o.id)}><button className="btn-primary">Mark ordered</button></form>}
              <form action={markReceived.bind(null, o.id)}><button className={o.status === "ORDERED" ? "btn-primary" : "btn-secondary"}>Mark received</button></form>
              <form action={cancelPurchaseOrder.bind(null, o.id)}><button className="btn-secondary">Cancel order</button></form>
            </div>
            <p className="mt-1 text-xs text-slate-500">Received adds every item to {o.depot.name}&apos;s stock. Save changed quantities first.</p>
          </section>
        ))}
      </div>
      {done.length > 0 && (
        <>
          <h2 className="h2 mb-2 mt-8">Past orders</h2>
          <div className="card divide-y divide-slate-100 p-0 text-sm">
            {done.map((o) => (
              <div key={o.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <span><b>{o.number}</b> · {o.depot.name} · {o.lines.length} item{o.lines.length === 1 ? "" : "s"}<span className="block text-xs text-slate-500">{o.receivedAt ? `Received ${fmtDateTime(o.receivedAt)}` : `Started ${fmtDateTime(o.createdAt)}`}</span></span>
                <span className="flex items-center gap-2"><span className="tabular-nums">{money(total(o))}</span><Badge value={o.status} /></span>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}
