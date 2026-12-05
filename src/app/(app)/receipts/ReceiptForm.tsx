"use client";
import { useState } from "react";
import { Plus, X } from "lucide-react";
import { PhotoInput } from "@/components/PhotoInput";
import { submitReceipt } from "@/app/actions/money";
import { EXPENSE_CATEGORIES } from "@/lib/money";

type Opt = { id: string; name: string };
type Row = { key: number; supplyId: string; desc: string; qty: string; cost: string };

/** Scan in a receipt: photo, store, date, total, and the items on it (optional). */
export function ReceiptForm({ supplies, depots, jobs, lead, today }: { supplies: Opt[]; depots: Opt[]; jobs: Opt[]; lead: boolean; today: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [n, setN] = useState(0);
  const add = () => { setRows((r) => [...r, { key: n, supplyId: "", desc: "", qty: "1", cost: "" }]); setN(n + 1); };
  const set = (key: number, p: Partial<Row>) => setRows((r) => r.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const sum = rows.reduce((s, r) => s + (Number(r.qty) || 0) * (Number(r.cost) || 0), 0);
  return (
    <form action={submitReceipt} className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <PhotoInput name="photo" label="Scan the receipt" />
        <label className="text-xs text-slate-500">…or upload a photo or PDF (emailed receipts)<input type="file" name="file" accept="application/pdf,image/*" className="input mt-1" /></label>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="text-xs text-slate-500">Store<input name="vendor" className="input mt-1" placeholder="e.g. Costco" /></label>
        <label className="text-xs text-slate-500">Date<input name="purchaseDate" type="date" defaultValue={today} className="input mt-1" /></label>
        <label className="text-xs text-slate-500">Total ($)<input name="total" type="number" step="0.01" min="0" inputMode="decimal" className="input mt-1" placeholder={sum ? sum.toFixed(2) : "0.00"} /></label>
        <label className="text-xs text-slate-500">Category
          <select name="category" defaultValue="Supplies" className="input mt-1">{EXPENSE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
        </label>
        {jobs.length > 0 && (
          <label className="text-xs text-slate-500">For a work order (optional)
            <select name="assignmentId" className="input mt-1"><option value="">No work order</option>{jobs.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}</select>
          </label>
        )}
        <label className="text-xs text-slate-500">What for<input name="purpose" className="input mt-1" placeholder="e.g. ran out of glass cleaner" /></label>
      </div>

      <fieldset>
        <legend className="label">Items on the receipt (optional)</legend>
        <div className="space-y-2">
          {rows.map((r, i) => (
            <div key={r.key} className="grid grid-cols-[1fr_auto] gap-2 rounded-lg border border-slate-200 p-2 sm:grid-cols-[2fr_1fr_5rem_6rem_auto]">
              <select name={`supply_${i}`} value={r.supplyId} onChange={(e) => set(r.key, { supplyId: e.target.value, desc: r.desc || (supplies.find((s) => s.id === e.target.value)?.name ?? "") })} className="input col-span-2 sm:col-span-1" aria-label="Inventory item">
                <option value="">Not an inventory item</option>{supplies.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <input name={`desc_${i}`} value={r.desc} onChange={(e) => set(r.key, { desc: e.target.value })} className="input col-span-2 sm:col-span-1" placeholder="Description" aria-label="Description" />
              <input name={`qty_${i}`} value={r.qty} onChange={(e) => set(r.key, { qty: e.target.value })} type="number" min="0" step="1" inputMode="numeric" className="input" aria-label="Quantity" />
              <input name={`cost_${i}`} value={r.cost} onChange={(e) => set(r.key, { cost: e.target.value })} type="number" min="0" step="0.01" inputMode="decimal" className="input" placeholder="Each $" aria-label="Price each" />
              <button type="button" onClick={() => setRows((x) => x.filter((y) => y.key !== r.key))} className="btn-secondary h-11 w-11 p-0" aria-label="Remove item"><X className="h-4 w-4" /></button>
            </div>
          ))}
        </div>
        <button type="button" onClick={add} className="btn-secondary mt-2"><Plus className="h-4 w-4" />Add an item</button>
        {sum > 0 && <p className="mt-1 text-xs text-slate-500">Items add up to ${sum.toFixed(2)} (tax not included).</p>}
      </fieldset>

      {lead && depots.length > 0 && (
        <label className="block text-xs text-slate-500">Put the inventory items into stock at
          <select name="depotId" className="input mt-1"><option value="">Don&apos;t add to stock</option>{depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
        </label>
      )}
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="reimburse" className="h-5 w-5" />I paid with my own money: pay me back</label>
      <button className="btn-primary w-full sm:w-auto">Send receipt</button>
    </form>
  );
}
