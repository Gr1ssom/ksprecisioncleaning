import { requireUser } from "@/lib/auth";
import { PageHeader, Stat } from "@/components/ui";
import { Chart } from "@/components/Chart";
import { ChartArea } from "@/components/ChartToggle";
import { ownerTrends } from "@/lib/ownerFigures";
import { money } from "@/lib/format";

export const dynamic = "force-dynamic";

const wk = (w: string) => new Date(w + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Owner only: the business week by week. */
export default async function Trends({ searchParams }: { searchParams: Promise<{ weeks?: string }> }) {
  await requireUser("OWNER");
  const sp = await searchParams;
  const n = [8, 12, 26].includes(Number(sp.weeks)) ? Number(sp.weeks) : 12;
  const { weeks, rows, clients, lateMinutes } = await ownerTrends(n);
  const sum = (k: "revenue" | "cost") => rows.reduce((t, r) => t + r[k], 0);
  const rev = sum("revenue"), cost = sum("cost");
  const arrivals = rows.reduce((t, r) => t + r.arrivals, 0);
  const labels = weeks.map(wk);
  const onTimeAll = arrivals ? Math.round(rows.reduce((t, r) => t + (r.onTime ?? 0) * r.arrivals, 0) / arrivals) : null;

  return (
    <>
      <PageHeader title="Trends" subtitle={`Last ${n} weeks, Monday to Sunday (Chicago)`} />
      <form className="mb-5 flex flex-wrap gap-2">
        <select name="weeks" defaultValue={String(n)} className="input w-40" aria-label="How many weeks">
          <option value="8">8 weeks</option><option value="12">12 weeks</option><option value="26">26 weeks</option>
        </select>
        <button className="btn-secondary">Show</button>
      </form>
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Revenue" value={money(rev)} hint="invoices sent or paid" />
        <Stat label="Labour cost" value={money(cost)} hint="paid time, overtime 1.5×" />
        <Stat label="Labour %" value={rev > 0 ? `${Math.round((cost / rev) * 100)}%` : "—"} tone={rev > 0 && cost / rev > 0.5 ? "amber" : "slate"} hint="labour ÷ revenue" />
        <Stat label="On-time arrival" value={onTimeAll == null ? "—" : `${onTimeAll}%`} hint={`within ${lateMinutes} min of start`} />
      </div>
      <ChartArea page="trends">
        <Chart id="trends-revenue-labour" title="Revenue and labour cost" format="money0" labelPrefix="week of" styles={["bar", "line", "area", "stacked"]}
          labels={labels}
          series={[
            { name: "Revenue", values: rows.map((r) => r.revenue), only: ["bar", "line", "area"] },
            { name: "Labour", values: rows.map((r) => r.cost) },
            { name: "Left after labour", values: rows.map((r) => r.revenue - r.cost), only: ["stacked"] },
          ]}
          note="Stacked: each bar is the week's revenue, split into labour and what's left." />
        <Chart id="trends-labour-pct" title="Labour % of revenue" format="percent" labelPrefix="week of" styles={["line", "area", "bar"]}
          labels={labels} series={[{ name: "Labour %", values: rows.map((r) => r.labourPct) }]} />
        <Chart id="trends-on-time" title="On-time arrival" format="percent" max={100} labelPrefix="week of" styles={["line", "bar"]}
          labels={labels} series={[{ name: "On time", values: rows.map((r) => r.onTime) }]} />
        <Chart id="trends-people" title="People working" format="number" labelPrefix="week of" styles={["bar", "line"]}
          labels={labels} series={[{ name: "People", values: rows.map((r) => r.staff) }]} />
        <Chart id="trends-quality" title="Quality score (inspections and client ratings)" format="number" max={100} labelPrefix="week of" styles={["line", "area"]}
          labels={labels} series={[{ name: "Score", values: rows.map((r) => r.quality) }]} />
      </ChartArea>

      <details className="card mt-4 p-0">
        <summary className="flex min-h-12 cursor-pointer items-center px-4 font-semibold">Show the numbers</summary>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Week of</th><th className="text-right">Revenue</th><th className="text-right">Labour</th><th className="text-right">Labour %</th><th className="text-right">Hours</th><th className="text-right">Overtime</th><th className="text-right">On time</th><th className="text-right">People</th><th className="text-right">Quality</th></tr></thead>
            <tbody>
              {[...rows].reverse().map((r) => (
                <tr key={r.week}>
                  <td>{wk(r.week)}</td><td className="text-right">{money(r.revenue)}</td><td className="text-right">{money(r.cost)}</td>
                  <td className="text-right">{r.labourPct == null ? "—" : `${r.labourPct}%`}</td><td className="text-right">{r.hours.toFixed(1)}</td>
                  <td className="text-right">{r.overtime ? r.overtime.toFixed(1) : "—"}</td><td className="text-right">{r.onTime == null ? "—" : `${r.onTime}% (${r.arrivals})`}</td>
                  <td className="text-right">{r.staff}</td><td className="text-right">{r.quality ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      <h2 className="h2 mb-1 mt-8">Margin per client</h2>
      <p className="muted mb-2">Completed visits at each client&apos;s prices (re-cleans earn nothing), less work order time × pay rate and supplies picked up for those visits. Drive time between work orders isn&apos;t split per client.</p>
      {clients.length > 0 && (
        <ChartArea page="trends" toggle={false} className="grid gap-4">
          <Chart id="trends-client-margin" title="Margin by client" format="money" styles={["hbar", "bar", "pie"]}
            labels={clients.map((c) => c.name)}
            series={[
              { name: "Margin", values: clients.map((c) => c.margin), only: ["hbar", "bar"] },
              { name: "Revenue", values: clients.map((c) => c.revenue), only: ["pie"] },
            ]}
            note="Pie: each client's share of revenue." />
        </ChartArea>
      )}
      <div className="card overflow-x-auto p-0">
        <table className="tbl">
          <thead><tr><th>Client</th><th className="text-right">Visits</th><th className="text-right">Revenue</th><th className="text-right">Labour</th><th className="text-right">Supplies</th><th className="text-right">Margin</th></tr></thead>
          <tbody>
            {clients.map((c) => (
              <tr key={c.clientId}>
                <td className="font-medium">{c.name}{c.unpriced > 0 && <span className="block text-xs text-amber-700">{c.unpriced} visit{c.unpriced === 1 ? "" : "s"} not priced</span>}</td>
                <td className="text-right">{c.visits}</td><td className="text-right">{money(c.revenue)}</td><td className="text-right">{money(c.labour)}</td><td className="text-right">{money(c.supplies)}</td>
                <td className={`text-right font-semibold ${c.margin < 0 ? "text-red-600" : "text-emerald-600"}`}>{money(c.margin)}{c.marginPct != null && <span className="block text-xs font-normal text-slate-500">{c.marginPct}%</span>}</td>
              </tr>
            ))}
            {clients.length === 0 && <tr><td colSpan={6} className="text-slate-500">No completed visits for clients in these weeks.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
