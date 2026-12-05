import { requireUser } from "@/lib/auth";
import { Empty, PageHeader, Stat } from "@/components/ui";
import { payrollFor } from "@/lib/payroll";
import { fromLocalInput, isoDay, money, todayUTC } from "@/lib/format";
import { getRules } from "@/lib/settings";
import Link from "next/link";
import { MO_MIN_WAGE, NEC_THRESHOLD } from "@/lib/rates";

export const dynamic = "force-dynamic";

export default async function Payroll({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; all?: string }> }) {
  await requireUser("OWNER");
  const sp = await searchParams;
  // Default: the last full two-week period ending last Sunday.
  const t = todayUTC();
  const lastSunday = new Date(t.getTime() - (t.getUTCDay() || 7) * 86400_000);
  const from = sp.from ?? isoDay(new Date(lastSunday.getTime() - 13 * 86400_000));
  const to = sp.to ?? isoDay(lastSunday);
  const all = sp.all === "1";
  // Days run midnight to midnight Chicago time.
  const end = isoDay(new Date(Date.parse(to + "T00:00:00Z") + 86400_000));
  const [rows, rules] = await Promise.all([payrollFor(fromLocalInput(`${from}T00:00`), fromLocalInput(`${end}T00:00`), !all), getRules()]);
  const miles = rows.reduce((s, r) => s + r.miles, 0);
  const w2 = rows.filter((r) => r.payType === "W2");
  const c1099 = rows.filter((r) => r.payType === "1099");
  const low = w2.filter((r) => r.rate > 0 && r.rate < MO_MIN_WAGE);
  // Contractors' pay so far this calendar year (for the 1099-NEC threshold).
  const yearStart = `${to.slice(0, 4)}-01-01`;
  const ytdBy = new Map(c1099.length ? (await payrollFor(fromLocalInput(`${yearStart}T00:00`), fromLocalInput(`${end}T00:00`), false)).filter((r) => r.payType === "1099").map((r) => [r.userId, r.gross]) : []);
  const gross = rows.reduce((s, r) => s + r.gross, 0);
  const unapproved = rows.reduce((s, r) => s + r.unapproved, 0);
  const qs = new URLSearchParams({ from, to, ...(all ? { all: "1" } : {}) }).toString();

  return (
    <>
      <PageHeader title="Payroll" subtitle={`Hours from the shift clock and check-ins (${rules.paidDriveTime ? "whole days" : "work order time only"}, breaks ${rules.paidBreaks ? "paid" : "unpaid"}), ready for Wave Payroll.`}
        action={<div className="flex flex-wrap gap-2"><Link href="/payroll/rates" className="btn-secondary">Pay rates</Link><a href={`/payroll/export?${qs}`} className="btn-primary">Download CSV</a></div>} />
      <form className="mb-4 flex flex-wrap items-end gap-2">
        <div><label className="label">From</label><input type="date" name="from" defaultValue={from} className="input" /></div>
        <div><label className="label">To</label><input type="date" name="to" defaultValue={to} className="input" /></div>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="all" value="1" defaultChecked={all} className="h-5 w-5" /> Include unapproved</label>
        <button className="btn-secondary">Update</button>
      </form>
      {unapproved > 0 && !all && <div className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{unapproved} entries in this period aren&apos;t approved and are left out. Approve them under Hours first.</div>}
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Employees" value={rows.length} />
        <Stat label="Total hours" value={rows.reduce((s, r) => s + r.regular + r.overtime, 0).toFixed(2)} />
        <Stat label="Estimated gross" value={money(gross)} tone="blue" />
        <Stat label="Mileage" value={`${miles.toFixed(1)} mi`} hint={`${money(rows.reduce((s, r) => s + r.mileagePay, 0))} to W-2 staff at ${money(rules.mileageRate)}/mi`} />
      </div>
      {rows.length === 0 ? <Empty>No completed time entries in this period.</Empty> : (
        <>
          {low.length > 0 && <div className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">Below the Missouri minimum wage ({money(MO_MIN_WAGE)}/h in 2026) for W-2 employees: {low.map((r) => r.name).join(", ")}. Check their pay rate under Pay rates.</div>}
          <h2 className="h2 mb-2">W-2 employees <span className="text-sm font-normal text-slate-500">· enter in Wave Payroll</span></h2>
          {w2.length === 0 ? <div className="mb-5"><Empty>No W-2 hours in this period.</Empty></div> : (
            <div className="card mb-5 overflow-x-auto p-0">
              <table className="tbl">
                <thead><tr><th>Employee</th><th>Wave ID</th><th className="text-right">Regular</th><th className="text-right">Overtime</th><th className="text-right">Rate today</th><th className="text-right">Gross (est.)</th><th className="text-right">Miles</th><th className="text-right">Mileage pay</th></tr></thead>
                <tbody>
                  {w2.map((r) => (
                    <tr key={r.userId}>
                      <td className="font-medium"><Link href={`/team/${r.userId}`} className="underline-offset-2 hover:underline">{r.name}</Link><div className="text-xs text-slate-500">{r.email}</div></td>
                      <td>{r.waveEmployeeId ?? <span className="text-xs text-amber-600">not set</span>}</td>
                      <td className="text-right tabular-nums">{r.regular.toFixed(2)}</td>
                      <td className="text-right tabular-nums">{r.overtime.toFixed(2)}</td>
                      <td className="text-right tabular-nums">{money(r.rate)}</td>
                      <td className="text-right font-semibold tabular-nums">{money(r.gross)}</td>
                      <td className="text-right tabular-nums">{r.miles.toFixed(1)}{r.milesEdited > 0 && <span className="block text-xs text-slate-500">{r.milesEdited} day{r.milesEdited === 1 ? "" : "s"} entered</span>}</td>
                      <td className="text-right tabular-nums">{money(r.mileagePay)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {c1099.length > 0 && (
            <>
              <h2 className="h2 mb-2">1099 contractors <span className="text-sm font-normal text-slate-500">· pay as a vendor, not through payroll</span></h2>
              <div className="card mb-5 overflow-x-auto p-0">
                <table className="tbl">
                  <thead><tr><th>Contractor</th><th className="text-right">Hours</th><th className="text-right">Rate today</th><th className="text-right">Pay (est.)</th><th className="text-right">Miles (not paid)</th><th className="text-right">Paid this year</th></tr></thead>
                  <tbody>
                    {c1099.map((r) => {
                      const ytd = ytdBy.get(r.userId) ?? 0;
                      return (
                        <tr key={r.userId}>
                          <td className="font-medium"><Link href={`/team/${r.userId}`} className="underline-offset-2 hover:underline">{r.name}</Link><div className="text-xs text-slate-500">{r.email}</div></td>
                          <td className="text-right tabular-nums">{r.regular.toFixed(2)}</td>
                          <td className="text-right tabular-nums">{money(r.rate)}</td>
                          <td className="text-right font-semibold tabular-nums">{money(r.gross)}</td>
                          <td className="text-right tabular-nums">{r.miles.toFixed(1)}</td>
                          <td className="text-right tabular-nums">{money(ytd)}{ytd >= NEC_THRESHOLD && <span className="block text-xs text-amber-700">1099-NEC due Jan 31</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
      <div className="card mt-5 text-sm text-slate-600">
        <div className="mb-1 font-semibold text-slate-800">Getting this into Wave</div>
        Wave Payroll doesn&apos;t offer an API for hours, so the app gives you a ready-to-enter sheet. In Wave: <b>Payroll → Run payroll</b>, pick this pay period, then enter each person&apos;s regular and overtime hours from the CSV. Overtime is any time over 40 hours in a Monday–Sunday week, at 1.5×. Wave calculates taxes and deductions itself. Mileage covers each day&apos;s round trip: supply pickup → client → supply drop-off, as the straight-line distance between check-ins (real driving is usually a bit longer) unless a manager entered the day&apos;s miles under Hours. Only W-2 employees are paid mileage, at the rate in force that day; add it in Wave as a non-taxable reimbursement. Rates follow their history (Pay rates), so a raise from a date only changes hours from that date. 1099 contractors aren&apos;t in Wave Payroll: pay them as a vendor (Wave → Purchases → Bills), with no overtime or withholding.
      </div>
    </>
  );
}
