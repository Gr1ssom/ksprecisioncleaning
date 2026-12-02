// Expenses and receipts (pure, tested in tests/money.test.ts).
import type { ReceiptLine } from "./types";

export const EXPENSE_CATEGORIES = [
  "Rent", "Utilities", "Supplies", "Equipment", "Fuel", "Vehicle", "Insurance", "Phone and internet",
  "Software", "Marketing", "Professional fees", "Licences and permits", "Bank fees", "Meals", "Other",
] as const;

/** Receipt lines typed on the form (desc_N, qty_N, cost_N, supply_N), blank rows dropped. */
export function parseLines(form: { get(k: string): unknown }, max = 40): ReceiptLine[] {
  const out: ReceiptLine[] = [];
  for (let i = 0; i < max; i++) {
    const description = String(form.get(`desc_${i}`) ?? "").trim().slice(0, 200);
    const qty = Number(form.get(`qty_${i}`) || 1);
    const unitCost = Number(form.get(`cost_${i}`) || 0);
    const supplyId = String(form.get(`supply_${i}`) ?? "").trim() || null;
    if (!description && !supplyId) continue;
    if (!Number.isFinite(qty) || !Number.isFinite(unitCost) || qty <= 0 || unitCost < 0) continue;
    out.push({ description, qty: Math.round(qty * 100) / 100, unitCost: Math.round(unitCost * 100) / 100, supplyId });
  }
  return out;
}

export const linesTotal = (lines: ReceiptLine[]) => Math.round(lines.reduce((s, l) => s + l.qty * l.unitCost, 0) * 100) / 100;

/** Amount per category, biggest first. */
export function byCategory(rows: { category: string; amount: number }[]) {
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.category, (m.get(r.category) ?? 0) + Number(r.amount));
  return [...m.entries()].map(([category, amount]) => ({ category, amount: Math.round(amount * 100) / 100 })).sort((a, b) => b.amount - a.amount);
}

/** The last n months as YYYY-MM, oldest first, ending with the month of `today` (YYYY-MM-DD). */
export function lastMonths(today: string, n: number) {
  const [y, m] = today.split("-").map(Number);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1));
    return d.toISOString().slice(0, 7);
  });
}

/** Cash in and out per month: invoices paid (by paid date) vs expenses (by date). */
export function cashFlow(months: string[], paid: { date: string; amount: number }[], spent: { date: string; amount: number }[]) {
  const sum = (rows: { date: string; amount: number }[], mo: string) => Math.round(rows.filter((r) => r.date.slice(0, 7) === mo).reduce((s, r) => s + Number(r.amount), 0) * 100) / 100;
  return months.map((mo) => { const inflow = sum(paid, mo), outflow = sum(spent, mo); return { month: mo, inflow, outflow, net: Math.round((inflow - outflow) * 100) / 100 }; });
}
