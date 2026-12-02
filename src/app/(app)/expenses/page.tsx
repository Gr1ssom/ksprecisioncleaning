import Link from "next/link";
import { FileText, Repeat } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { admin, must } from "@/lib/supabase/server";
import { Empty, PageHeader, Stat } from "@/components/ui";
import { Chart } from "@/components/Chart";
import { ChartArea } from "@/components/ChartToggle";
import { PhotoInput } from "@/components/PhotoInput";
import { signedUrls } from "@/lib/storage";
import { copyMonthly, saveExpense, voidExpense } from "@/app/actions/money";
import { byCategory, cashFlow, EXPENSE_CATEGORIES, lastMonths } from "@/lib/money";
import { fmtDate, money, today } from "@/lib/format";
import type { Expense, Invoice } from "@/lib/types";

export const dynamic = "force-dynamic";

const monthName = (mo: string) => new Date(mo + "-15T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const shortMonth = (mo: string) => new Date(mo + "-15T12:00:00Z").toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });

function ExpenseFields({ e, month }: { e?: Expense; month: string }) {
  return (
    <form action={saveExpense} className="grid gap-2 sm:grid-cols-2">
      {e && <input type="hidden" name="id" value={e.id} />}
      <input type="hidden" name="month" value={month} />
      <label className="text-xs text-slate-500">Amount ($)<input name="amount" type="number" step="0.01" min="0" inputMode="decimal" defaultValue={e ? String(e.amount) : ""} required className="input mt-1" /></label>
      <label className="text-xs text-slate-500">Date<input name="date" type="date" defaultValue={e?.date ?? today()} className="input mt-1" /></label>
      <label className="text-xs text-slate-500">Category
        <select name="category" defaultValue={e?.category ?? "Rent"} className="input mt-1">{EXPENSE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
      </label>
      <label className="text-xs text-slate-500">Paid to<input name="vendor" defaultValue={e?.vendor ?? ""} className="input mt-1" placeholder="e.g. landlord, Evergy" /></label>
      <label className="text-xs text-slate-500 sm:col-span-2">Note<input name="note" defaultValue={e?.note ?? ""} className="input mt-1" /></label>
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="monthly" defaultChecked={e?.monthly ?? false} className="h-5 w-5" />Repeats every month</label>
      <PhotoInput name="photo" label={e?.receiptPath ? "Replace receipt" : "Add receipt photo"} />
      <button className="btn-primary w-fit">Save</button>
    </form>
  );
}

/** Owner only: business expenses (rent, utilities …), cash in and out, overdue invoices. */
export default async function Expenses({ searchParams }: { searchParams: Promise<{ month?: string; error?: string }> }) {
  await requireUser("OWNER");
  const sp = await searchParams;
  const now = today();
  const month = /^\d{4}-\d{2}$/.test(sp.month ?? "") ? sp.month! : now.slice(0, 7);
  const months = lastMonths(now, 12);
  const first = `${months[0]}-01`;
  const sb = admin();
  const [all, paid, overdue, waiting] = await Promise.all([
    sb.from("Expense").select("*").is("voidedAt", null).gte("date", first).order("date", { ascending: false }).then((r) => must(r, "expenses") as Expense[]),
    sb.from("Invoice").select("total, paidAt").eq("status", "PAID").gte("paidAt", first).then((r) => must(r, "paid invoices") as Pick<Invoice, "total" | "paidAt">[]),
    sb.from("Invoice").select("id, number, total, dueDate, client:Client(name)").eq("status", "SENT").lt("dueDate", now).order("dueDate").then((r) => must(r, "overdue invoices") as unknown as (Pick<Invoice, "id" | "number" | "total" | "dueDate"> & { client: { name: string } | null })[]),
    sb.from("Receipt").select("id", { count: "exact", head: true }).eq("status", "SUBMITTED").then((r) => r.count ?? 0),
  ]);
  // Older months picked from the menu still load.
  const list = month < months[0]
    ? must(await sb.from("Expense").select("*").is("voidedAt", null).gte("date", `${month}-01`).lt("date", new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 10)).order("date", { ascending: false }), "expenses") as Expense[]
    : all.filter((e) => e.date.startsWith(month));
  const urls = await signedUrls(list.map((e) => e.receiptPath), 600);
  const cats = byCategory(list.map((e) => ({ category: e.category, amount: Number(e.amount) })));
  const flow = cashFlow(months, paid.map((p) => ({ date: (p.paidAt ?? "").slice(0, 10), amount: Number(p.total) })), all.map((e) => ({ date: e.date, amount: Number(e.amount) })));
  const total = list.reduce((s, e) => s + Number(e.amount), 0);
  const prevMonth = months[months.indexOf(month) - 1];
  const lastMonthly = all.some((e) => e.monthly && prevMonth && e.date.startsWith(prevMonth));

  return (
    <>
      <PageHeader title="Expenses" subtitle="Rent, utilities, fuel and everything else the business pays. Approved receipts land here too." action={<Link href="/receipts" className="btn-secondary">Receipts{waiting ? ` (${waiting} waiting)` : ""}</Link>} />
      {sp.error && <div className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{sp.error.slice(0, 200)}</div>}
      <form className="mb-4 flex flex-wrap gap-2">
        <select name="month" defaultValue={month} className="input w-52" aria-label="Month">{[...months].reverse().map((m) => <option key={m} value={m}>{monthName(m)}</option>)}</select>
        <button className="btn-secondary">Show</button>
      </form>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label={`Spent in ${shortMonth(month)}`} value={money(total)} hint={`${list.length} expense${list.length === 1 ? "" : "s"}`} />
        <Stat label="Biggest" value={cats[0] ? cats[0].category : "—"} hint={cats[0] ? money(cats[0].amount) : undefined} />
        <Stat label="Overdue invoices" value={overdue.length} hint={money(overdue.reduce((s, i) => s + Number(i.total), 0))} tone={overdue.length ? "red" : "slate"} href="/invoices" />
        <Stat label="Net, 12 months" value={money(flow.reduce((s, f) => s + f.net, 0))} hint="paid invoices less expenses" />
      </div>

      <ChartArea page="expenses">
        <Chart id="expenses-cash-flow" title="Cash flow (money in vs out)" format="money0" styles={["bar", "line", "area"]}
          labels={flow.map((f) => shortMonth(f.month))}
          series={[{ name: "In (invoices paid)", values: flow.map((f) => f.inflow) }, { name: "Out (expenses)", values: flow.map((f) => f.outflow) }, { name: "Net", values: flow.map((f) => f.net), only: ["line"] }]}
          note="Payroll isn't included: Wave runs it. Add it as an expense if you want it counted." />
        <Chart id="expenses-by-category" title={`Where the money went, ${monthName(month)}`} format="money" styles={["donut", "pie", "hbar"]}
          labels={cats.map((c) => c.category)} series={[{ name: "Spent", values: cats.map((c) => c.amount) }]} />
      </ChartArea>

      {overdue.length > 0 && (
        <section className="card mb-5 mt-5">
          <h2 className="h2 mb-2">Overdue invoices</h2>
          <ul className="divide-y divide-slate-100">
            {overdue.map((i) => (
              <li key={i.id}><Link href={`/invoices/${i.id}`} className="flex min-h-11 items-center justify-between gap-2 text-sm">
                <span><b>{i.client?.name ?? "Client"}</b> <span className="text-red-600">· due {fmtDate(i.dueDate)}</span></span><span className="tabular-nums">{money(i.total)}</span>
              </Link></li>
            ))}
          </ul>
        </section>
      )}

      <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_380px]">
        <section>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="h2">{monthName(month)}</h2>
            {lastMonthly && (
              <form action={copyMonthly}><input type="hidden" name="month" value={month} /><button className="btn-secondary"><Repeat className="h-4 w-4" />Add repeating expenses</button></form>
            )}
          </div>
          {list.length === 0 ? <Empty>No expenses this month.</Empty> : (
            <ul className="space-y-2">
              {list.map((e) => (
                <li key={e.id}>
                  <details className="card">
                    <summary className="flex min-h-11 cursor-pointer flex-wrap items-center justify-between gap-2">
                      <span><b>{e.category}</b>{e.vendor && <span className="text-slate-600"> · {e.vendor}</span>}<span className="block text-xs text-slate-500">{fmtDate(e.date)}{e.monthly ? " · monthly" : ""}{e.receiptId ? " · from a receipt" : ""}{e.note ? ` · ${e.note}` : ""}</span></span>
                      <span className="font-semibold tabular-nums">{money(e.amount)}</span>
                    </summary>
                    {e.receiptPath && urls[e.receiptPath] && <a href={urls[e.receiptPath]} target="_blank" rel="noreferrer" className="mt-2 inline-flex min-h-11 items-center gap-1 text-sm underline underline-offset-2"><FileText className="h-4 w-4" />View receipt</a>}
                    <div className="mt-3"><ExpenseFields e={e} month={month} /></div>
                    <form action={voidExpense} className="mt-3 border-t border-slate-100 pt-2"><input type="hidden" name="id" value={e.id} /><button className="inline-flex min-h-11 items-center text-sm font-semibold text-red-600">Void this expense</button></form>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card h-fit">
          <h2 className="h2 mb-3">Log an expense</h2>
          <ExpenseFields month={month} />
        </section>
      </div>
    </>
  );
}
