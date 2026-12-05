import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { peopleFigures } from "@/lib/ownerFigures";
import { fmtDate, money } from "@/lib/format";
import { Chart } from "@/components/Chart";
import { ChartArea } from "@/components/ChartToggle";

export const dynamic = "force-dynamic";

/** Owner only: pay and performance per cleaner, for reviews and raises. */
export default async function People({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  await requireUser("OWNER");
  const sp = await searchParams;
  const days = [30, 90, 365].includes(Number(sp.days)) ? Number(sp.days) : 90;
  const { rows, from, lateMinutes } = await peopleFigures(days);
  const byHours = [...rows].sort((a, b) => b.regular + b.overtime - (a.regular + a.overtime));
  const byPay = [...rows].sort((a, b) => b.gross - a.gross);
  const byQuality = rows.filter((r) => r.quality?.score != null).sort((a, b) => (b.quality?.score ?? 0) - (a.quality?.score ?? 0));
  const pctCell = (v: number | null, n: number) => (v == null ? "—" : <>{v}%<span className="block text-xs text-slate-500">{n}</span></>);

  return (
    <>
      <PageHeader title="Pay and performance" subtitle={`Since ${fmtDate(from)}`} />
      <form className="mb-5 flex flex-wrap gap-2">
        <select name="days" defaultValue={String(days)} className="input w-40" aria-label="Period">
          <option value="30">30 days</option><option value="90">90 days</option><option value="365">12 months</option>
        </select>
        <button className="btn-secondary">Show</button>
      </form>
      {rows.length > 0 && (
        <ChartArea page="people">
          <Chart id="people-hours" title="Hours per person" format="hours" styles={["hbar", "bar", "pie"]}
            labels={byHours.map((r) => r.name)}
            series={[
              { name: "Regular", values: byHours.map((r) => r.regular), only: ["hbar", "bar"] },
              { name: "Overtime", values: byHours.map((r) => r.overtime), only: ["hbar", "bar"] },
              { name: "Hours", values: byHours.map((r) => r.regular + r.overtime), only: ["pie"] },
            ]} />
          <Chart id="people-pay" title="Pay per person" format="money" styles={["hbar", "bar", "pie"]}
            labels={byPay.map((r) => r.name)} series={[{ name: "Pay", values: byPay.map((r) => r.gross) }]} />
          {byQuality.length > 0 && (
            <Chart id="people-quality" title="Quality score per person" format="number" max={100} styles={["hbar", "bar"]}
              labels={byQuality.map((r) => r.name)} series={[{ name: "Score", values: byQuality.map((r) => r.quality?.score ?? null) }]} />
          )}
        </ChartArea>
      )}
      <div className="card overflow-x-auto p-0">
        <table className="tbl">
          <thead>
            <tr>
              <th>Person</th><th className="text-right">Hours</th><th className="text-right">Overtime</th><th className="text-right">Pay</th>
              <th className="text-right">Work orders</th><th className="text-right">On time</th><th className="text-right">Room time vs usual</th>
              <th className="text-right">Issues reported</th><th className="text-right">Quality</th><th className="text-right">Client rating</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.userId}>
                <td className="font-medium"><Link className="underline-offset-2 hover:underline" href={`/team/${r.userId}`}>{r.name}</Link><span className="block text-xs text-slate-500">{money(r.rate)}/h{r.active ? "" : " · turned off"}</span></td>
                <td className="text-right tabular-nums">{(r.regular + r.overtime).toFixed(1)}</td>
                <td className={`text-right tabular-nums ${r.overtime ? "text-amber-700" : ""}`}>{r.overtime ? r.overtime.toFixed(1) : "—"}</td>
                <td className="text-right tabular-nums">{money(r.gross)}</td>
                <td className="text-right tabular-nums">{r.jobs}</td>
                <td className="text-right tabular-nums">{pctCell(r.onTime, r.arrivals)}</td>
                <td className="text-right tabular-nums">{r.roomVsUsual == null ? "—" : <>{r.roomVsUsual}%<span className="block text-xs text-slate-500">{r.roomVisits} rooms</span></>}</td>
                <td className="text-right tabular-nums">{r.issues}</td>
                <td className="text-right tabular-nums">{r.quality?.score ?? "—"}{r.quality?.passRate != null && <span className="block text-xs text-slate-500">{Math.round(r.quality.passRate * 100)}% rooms passed</span>}</td>
                <td className="text-right tabular-nums">{r.quality?.avgRating != null ? <>{r.quality.avgRating} / 5<span className="block text-xs text-slate-500">{r.quality.ratings} rating{r.quality.ratings === 1 ? "" : "s"}</span></> : "—"}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={10} className="text-slate-500">Nobody has worked in this period yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <ul className="muted mt-3 list-disc space-y-1 pl-5">
        <li>Hours and pay follow your pay rules (Settings), with overtime over 40 h a week at 1.5×. Unapproved time is included.</li>
        <li>On time = checked in within {lateMinutes} minutes of the start (count underneath).</li>
        <li>Room time vs usual compares their room timers with each room&apos;s average across everyone: under 100% is quicker.</li>
        <li>Quality comes from inspections (pass 100, touch-up 60, fail 0) and client ratings, on one 0–100 scale.</li>
      </ul>
    </>
  );
}
