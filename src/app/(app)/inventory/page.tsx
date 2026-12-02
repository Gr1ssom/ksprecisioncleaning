import { admin, must } from "@/lib/supabase/server";
import type { Profile, StockLevel, StockMovement, Supply, SupplyDepot } from "@/lib/types";
import { requireUser } from "@/lib/auth";
import { PageHeader, Stat } from "@/components/ui";
import { adjustStock, saveDepot, saveSupply } from "@/app/actions/manage";
import { GeoFields } from "@/components/GeoFields";
import { fmtDateTime, money } from "@/lib/format";
import { sdsState } from "@/lib/sdsRules";

export const dynamic = "force-dynamic";

export default async function Inventory() {
  await requireUser("MANAGER");
  const sb = admin();
  const [sr, dr, mr, ur] = await Promise.all([
    sb.from("Supply").select("*, stock:StockLevel(*)").order("name"),
    sb.from("SupplyDepot").select("*").order("name"),
    sb.from("StockMovement").select("*, supply:Supply(name), depot:SupplyDepot(name), user:User(name)").order("at", { ascending: false }).limit(20),
    sb.from("StockMovement").select("supplyId, delta").eq("reason", "PICKUP").gte("at", new Date(Date.now() - 30 * 86400_000).toISOString()),
  ]);
  const supplies = must(sr, "supplies") as (Supply & { stock: StockLevel[] })[];
  // Safety Data Sheet per item (best effort: a failed read just hides the badges).
  const sds = new Map(((await sb.from("SafetySheet").select("supplyId, status, url, filePath, updatedAt").is("archivedAt", null)).data ?? [])
    .map((x) => [x.supplyId as string, sdsState(x as { status: string; updatedAt: string; filePath: string | null; url: string | null })]));
  const depots = must(dr, "pickup locations") as SupplyDepot[];
  const moves = must(mr, "movements") as (StockMovement & { supply: Pick<Supply, "name">; depot: Pick<SupplyDepot, "name">; user: Pick<Profile, "name"> | null })[];
  const usedBy = new Map<string, number>();
  for (const m of must(ur, "usage") as Pick<StockMovement, "supplyId" | "delta">[]) usedBy.set(m.supplyId, (usedBy.get(m.supplyId) ?? 0) - m.delta);
  const qty = (s: (typeof supplies)[number], d: string) => s.stock.find((x) => x.depotId === d)?.quantity ?? 0;
  const value = supplies.reduce((sum, s) => sum + s.stock.reduce((a, x) => a + x.quantity, 0) * Number(s.unitCost), 0);
  const lowCount = supplies.reduce((n, s) => n + depots.filter((d) => qty(s, d.id) <= s.reorderAt).length, 0);
  const used = (id: string) => usedBy.get(id) ?? 0;
  const spend30 = supplies.reduce((sum, s) => sum + used(s.id) * Number(s.unitCost), 0);

  return (
    <>
      <PageHeader title="Inventory" subtitle="Stock by pickup location. Staff pickups deduct automatically." />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Items" value={supplies.length} />
        <Stat label="Stock value" value={money(value)} />
        <Stat label="Low / reorder" value={lowCount} tone={lowCount ? "red" : "slate"} />
        <Stat label="Used last 30 days" value={money(spend30)} />
      </div>
      <div className="card mb-6 overflow-x-auto p-0">
        <table className="tbl">
          <thead><tr><th>Supply</th>{depots.map((d) => <th key={d.id} className="text-center">{d.name}</th>)}<th className="text-right">Used 30d</th><th>Adjust</th></tr></thead>
          <tbody>
            {supplies.map((s) => (
              <tr key={s.id}>
                <td><div className="font-medium">{s.name}</div><div className="text-xs text-slate-500">{s.sku} · {money(s.unitCost)}/{s.unit} · reorder at {s.reorderAt}</div>
                  {(() => { const st = sds.get(s.id) ?? "missing"; return (
                    <a href={`/sds#supply-${s.id}`} className={`badge mt-1 ${st === "found" ? "bg-emerald-100 text-emerald-700" : st === "missing" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-800"}`}>
                      {st === "found" ? "SDS" : st === "missing" ? "No SDS yet" : st === "searching" ? "Looking for SDS…" : "SDS search stopped"}
                    </a>); })()}</td>
                {depots.map((d) => {
                  const q = qty(s, d.id);
                  return <td key={d.id} className={`text-center text-base font-semibold tabular-nums ${q <= 0 ? "text-red-600" : q <= s.reorderAt ? "text-amber-600" : ""}`}>{q}</td>;
                })}
                <td className="text-right tabular-nums">{used(s.id)}</td>
                <td>
                  <form action={adjustStock} className="flex items-center gap-1">
                    <input type="hidden" name="supplyId" value={s.id} />
                    <select name="depotId" className="input w-32 px-2 py-1 text-xs">{depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
                    <input name="delta" type="number" className="input w-16 px-2 py-1 text-xs" placeholder="+/-" />
                    <select name="reason" className="input w-24 px-2 py-1 text-xs"><option value="RESTOCK">Restock</option><option value="ADJUST">Count fix</option><option value="TRANSFER">Transfer</option></select>
                    <button className="btn-secondary px-2 py-1 text-xs">Apply</button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        <section>
          <h2 className="h2 mb-2">Recent movements</h2>
          <div className="card divide-y divide-slate-100 p-0 text-sm">
            {moves.map((m) => (
              <div key={m.id} className="flex justify-between gap-2 p-3">
                <span>{m.supply.name} <span className="text-slate-500">· {m.depot.name} · {m.user?.name ?? "system"} · {fmtDateTime(m.at)}</span></span>
                <span className={`font-semibold tabular-nums ${m.delta < 0 ? "text-red-600" : "text-emerald-600"}`}>{m.delta > 0 ? "+" : ""}{m.delta}</span>
              </div>
            ))}
            {moves.length === 0 && <div className="p-3 text-slate-500">No movements yet.</div>}
          </div>
        </section>
        <section className="space-y-3">
          <details className="card">
            <summary className="cursor-pointer font-semibold text-brand-600">New supply item</summary>
            <form action={saveSupply} className="mt-3 grid grid-cols-2 gap-2">
              <input name="name" placeholder="Name" className="input col-span-2" required />
              <input name="sku" placeholder="SKU" className="input" />
              <input name="unit" placeholder="Unit (case, gallon…)" className="input" />
              <input name="unitCost" type="number" step="0.01" placeholder="Unit cost" className="input" />
              <input name="reorderAt" type="number" placeholder="Reorder at" className="input" />
              <button className="btn-primary col-span-2">Add</button>
            </form>
          </details>
          <details className="card">
            <summary className="cursor-pointer font-semibold text-brand-600">New pickup location</summary>
            <form action={saveDepot} className="mt-3 grid grid-cols-2 gap-2">
              <input name="name" placeholder="Name" className="input col-span-2" required />
              <div className="col-span-2"><GeoFields /></div>
              <button className="btn-primary col-span-2">Add</button>
            </form>
          </details>
        </section>
      </div>
    </>
  );
}
