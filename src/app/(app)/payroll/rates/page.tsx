import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { admin, must } from "@/lib/supabase/server";
import { Badge, PageHeader } from "@/components/ui";
import { addRate } from "@/app/actions/people";
import { loadRates } from "@/lib/payRates";
import { history, MO_MIN_WAGE, rateOn } from "@/lib/rates";
import { fmtDate, money, today } from "@/lib/format";
import type { PayRate, Profile } from "@/lib/types";

export const dynamic = "force-dynamic";

function Hist({ rows, unit }: { rows: PayRate[]; unit: string }) {
  const now = today();
  return (
    <ul className="mt-2 divide-y divide-slate-100 text-sm">
      {history(rows).map((r) => (
        <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
          <span className="tabular-nums"><b>{money(r.rate)}</b>{unit} <span className="text-slate-500">from {fmtDate(r.effectiveFrom)}</span>{r.effectiveFrom > now && <span className="badge ml-2 bg-blue-100 text-blue-700">upcoming</span>}</span>
          <span className="text-xs text-slate-500">{r.note}</span>
        </li>
      ))}
      {rows.length === 0 && <li className="py-1.5 text-slate-500">No history yet.</li>}
    </ul>
  );
}

function RateForm({ kind, userId, label }: { kind: "LABOR" | "MILEAGE"; userId?: string; label: string }) {
  return (
    <form action={addRate} className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_2fr_auto] sm:items-end">
      <input type="hidden" name="kind" value={kind} />{userId && <input type="hidden" name="userId" value={userId} />}
      <label className="text-xs text-slate-500">{label}<input name="rate" type="number" step="0.01" min="0" inputMode="decimal" required className="input mt-1" /></label>
      <label className="text-xs text-slate-500">Starts<input name="effectiveFrom" type="date" defaultValue={today()} required className="input mt-1" /></label>
      <label className="text-xs text-slate-500">Note<input name="note" className="input mt-1" placeholder="e.g. 6-month raise" /></label>
      <button className="btn-secondary">Add</button>
    </form>
  );
}

/** Owner only: labour and mileage rates with their history. Pay uses the rate in force each day. */
export default async function Rates({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  await requireUser("OWNER");
  const sp = await searchParams;
  const [people, rates] = await Promise.all([
    admin().from("User").select("id, name, role, hourlyRate, payType, active").order("active", { ascending: false }).order("name").then((r) => must(r, "team") as Pick<Profile, "id" | "name" | "role" | "hourlyRate" | "payType" | "active">[]),
    loadRates(),
  ]);
  const now = today();
  const mileNow = rateOn(rates.mileage, now, 0);
  return (
    <>
      <PageHeader title="Pay rates" subtitle="Hourly pay per person and the mileage rate, with history. A new rate applies from its start day; older hours keep the old rate." />
      {sp.saved && <div className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">Saved.</div>}
      {sp.error && <div className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{sp.error.slice(0, 200)}</div>}
      <section className="card mb-5">
        <h2 className="h2">Mileage rate: {money(mileNow)} a mile</h2>
        <p className="muted">Paid to W-2 employees for the day&apos;s round trip (supply pickup → client → drop-off). 1099 contractors aren&apos;t paid mileage.</p>
        <Hist rows={rates.mileage} unit="/mi" />
        <RateForm kind="MILEAGE" label="New rate ($ per mile)" />
      </section>
      <h2 className="h2 mb-2">Hourly pay</h2>
      <div className="space-y-2">
        {people.map((p) => {
          const rows = rates.labor.get(p.id) ?? [];
          const cur = rateOn(rows, now, Number(p.hourlyRate));
          return (
            <details key={p.id} className={`card ${p.active ? "" : "opacity-60"}`}>
              <summary className="flex min-h-11 cursor-pointer flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">{p.name}</span>
                <span className="flex items-center gap-2">
                  <Badge value={p.payType ?? "W2"} label={p.payType === "1099" ? "1099" : "W-2"} />
                  <span className="tabular-nums">{money(cur)}/h</span>
                  {p.payType !== "1099" && cur > 0 && cur < MO_MIN_WAGE && <span className="badge bg-amber-100 text-amber-800">below MO minimum</span>}
                </span>
              </summary>
              <Hist rows={rows} unit="/h" />
              <RateForm kind="LABOR" userId={p.id} label="New rate ($ per hour)" />
              <Link href={`/team/${p.id}`} className="mt-2 inline-flex min-h-11 items-center text-sm underline underline-offset-2">Open {p.name.split(" ")[0]}&apos;s page</Link>
            </details>
          );
        })}
      </div>
      <p className="muted mt-4">Missouri minimum wage is {money(MO_MIN_WAGE)}/h in 2026 for W-2 employees. Confirm current rates with your accountant.</p>
    </>
  );
}
