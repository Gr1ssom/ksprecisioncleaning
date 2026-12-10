import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, CreditCard, ExternalLink, FileDown, Star } from "lucide-react";
import { answerQuote, submitRequest } from "@/app/actions/public";
import { REQUEST_LABEL, type RequestStatus } from "@/lib/clientRequestRules";
import { describeSeries, patternFromChoice } from "@/lib/series";
import { loadPortal } from "@/lib/clientReports";
import { monthLabel, monthOf, shiftMonth } from "@/lib/monthSchedule";
import { Badge, Empty } from "@/components/ui";
import { fmtDate, money, today } from "@/lib/format";

export const dynamic = "force-dynamic";

/** A client's read-only portal: upcoming visits, past visit reports and invoices. Opened by its secret link. */
export default async function PortalPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ requested?: string; booked?: string; declined?: string; error?: string }> }) {
  const { token } = await params;
  const sp = await searchParams;
  const p = await loadPortal(token);
  if (!p) notFound();
  const now = today();
  return (
    <>
      <div className="eyebrow">Your visits</div>
      <h1 className="h1 mt-1">{p.clientName}</h1>
      <p className="muted mt-1">Upcoming visits, reports from past visits, and your invoices. Ask for a visit or a quote below.</p>
      {sp.requested && <div className="mt-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">Thanks, we got your request and will get back to you soon.</div>}
      {sp.booked && <div className="mt-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">Booked. You&apos;ll see the visit under Upcoming.</div>}
      {sp.declined && <div className="mt-4 rounded-xl bg-slate-100 p-3 text-sm text-slate-700">Quote declined. Ask again any time.</div>}
      {sp.error && <div className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{sp.error.slice(0, 200)}</div>}

      <section className="mt-6">
        <div className="mb-2 flex items-center gap-3"><h2 className="h2">Upcoming</h2><span className="rule" /></div>
        <div className="mb-2 flex flex-wrap gap-2">
          {[monthOf(now), shiftMonth(monthOf(now), 1)].map((m) => (
            <Link key={m} href={`/c/${token}/schedule/${m}`} className="btn-secondary"><CalendarDays className="h-4 w-4" />{monthLabel(m)} schedule</Link>
          ))}
        </div>
        {p.upcoming.length ? (
          <ul className="card divide-y divide-slate-100 p-0 text-sm">
            {p.upcoming.map((v) => (
              <li key={v.id} className="flex flex-wrap items-baseline justify-between gap-x-3 px-4 py-3">
                <span className="font-semibold">{fmtDate(v.date)} · {v.startTime}</span>
                <span className="text-slate-600">{v.location}{v.service ? ` · ${v.service}` : ""}</span>
              </li>
            ))}
          </ul>
        ) : <Empty>No visits scheduled yet.</Empty>}
      </section>

      <section className="mt-6">
        <div className="mb-2 flex items-center gap-3"><h2 className="h2">Past visits</h2><span className="rule" /></div>
        {p.past.length ? (
          <ul className="card divide-y divide-slate-100 p-0 text-sm">
            {p.past.map((v) => (
              <li key={v.id} className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2">
                <span><span className="font-semibold">{fmtDate(v.date)}</span> <span className="text-slate-600">· {v.location}{v.service ? ` · ${v.service}` : ""}</span></span>
                <span className="flex items-center gap-3">
                  {v.rating != null && <span className="inline-flex items-center gap-0.5 text-xs text-slate-600"><Star className="h-3.5 w-3.5 fill-current" />{v.rating}/5</span>}
                  {v.reportToken
                    ? <Link href={`/r/${v.reportToken}`} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-2">Report</Link>
                    : <span className="text-xs text-slate-500">No report</span>}
                </span>
              </li>
            ))}
          </ul>
        ) : <Empty>No finished visits in the last 6 months.</Empty>}
      </section>

      <section id="requests" className="mt-6 scroll-mt-4">
        <div className="mb-2 flex items-center gap-3"><h2 className="h2">Your requests</h2><span className="rule" /></div>
        {p.requests.length ? (
          <ul className="space-y-2">
            {p.requests.map((r) => (
              <li key={r.id} className="card text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">{r.kind === "QUOTE" ? "Quote" : "Visit"} · {r.location ?? "Other address"}{r.service ? ` · ${r.service}` : ""}</span>
                  <Badge value={`REQ_${r.status}`} label={REQUEST_LABEL[r.status as RequestStatus].client} />
                </div>
                <div className="text-xs text-slate-500">Sent {fmtDate(r.createdAt)}{r.preferredDate ? ` · asked for ${fmtDate(r.preferredDate)}` : ""}</div>
                {r.status === "QUOTED" && r.quotePrice != null && (
                  <div className="mt-3 rounded-lg border border-slate-200 p-3">
                    <div className="font-serif text-2xl font-black">{money(r.quotePrice)} <span className="font-sans text-sm font-normal text-slate-600">per visit</span></div>
                    <div className="mt-1 text-slate-700">
                      {r.quoteDate && <>Starting {fmtDate(r.quoteDate)}{r.quoteTime ? ` at ${r.quoteTime}` : ""}</>}
                      {r.repeat !== "once" && r.quoteDate && (() => { const pt = patternFromChoice(r.repeat, r.quoteDate); return pt ? ` · ${describeSeries({ ...pt, startDate: r.quoteDate })}` : ""; })()}
                    </div>
                    {r.quoteNote && <p className="mt-1 text-slate-600">{r.quoteNote}</p>}
                    <div className="mt-3 flex flex-wrap gap-2">
                      <form action={answerQuote.bind(null, token, r.id, true)}><button className="btn-primary">Accept and book</button></form>
                      <form action={answerQuote.bind(null, token, r.id, false)}><button className="btn-secondary">Decline</button></form>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : <Empty>No requests yet.</Empty>}
      </section>

      <section id="ask" className="mt-6 scroll-mt-4">
        <div className="mb-2 flex items-center gap-3"><h2 className="h2">Ask for a visit or a quote</h2><span className="rule" /></div>
        <form action={submitRequest.bind(null, token)} className="card space-y-3">
          <fieldset className="grid grid-cols-2 gap-2">
            <legend className="label">What do you need?</legend>
            <label className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm"><input type="radio" name="kind" value="VISIT" defaultChecked />Book a visit</label>
            <label className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm"><input type="radio" name="kind" value="QUOTE" />Get a quote first</label>
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="label" htmlFor="rq-loc">Where</label>
              <select id="rq-loc" name="locationId" className="input" defaultValue={p.locations[0]?.id ?? ""}>
                {p.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                <option value="">Somewhere else (write the address below)</option>
              </select></div>
            <div><label className="label" htmlFor="rq-svc">Service</label>
              <select id="rq-svc" name="serviceTypeId" className="input" defaultValue="">
                <option value="">Not sure</option>
                {p.services.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select></div>
            <div><label className="label" htmlFor="rq-date">Preferred date</label><input id="rq-date" type="date" name="preferredDate" min={now} className="input" /></div>
            <div><label className="label" htmlFor="rq-time">Preferred time</label><input id="rq-time" type="time" name="preferredTime" className="input" /></div>
            <div><label className="label" htmlFor="rq-rep">How often</label>
              <select id="rq-rep" name="repeat" className="input" defaultValue="once">
                <option value="once">Just once</option><option value="wd">Every weekday (Mon–Fri)</option><option value="w1">Every week</option><option value="w2">Every 2 weeks</option><option value="w4">Every 4 weeks</option><option value="m">Monthly (same weekday)</option><option value="md">Monthly (same date)</option>
              </select></div>
          </div>
          <div><label className="label" htmlFor="rq-det">Details</label>
            <textarea id="rq-det" name="details" rows={3} maxLength={1000} className="input" placeholder="Anything we should know: rooms, extras, access, a new address" /></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="label" htmlFor="rq-name">Your name</label><input id="rq-name" name="contactName" maxLength={80} className="input" autoComplete="name" /></div>
            <div><label className="label" htmlFor="rq-phone">Phone</label><input id="rq-phone" name="contactPhone" type="tel" maxLength={30} className="input" autoComplete="tel" /></div>
          </div>
          <button className="btn-primary w-full sm:w-auto">Send request</button>
          <p className="text-xs text-slate-500">We&apos;ll confirm the booking or send you a quote here.</p>
        </form>
      </section>

      <section className="mt-6">
        <div className="mb-2 flex items-center gap-3"><h2 className="h2">Invoices</h2><span className="rule" /></div>
        {p.invoices.length ? (
          <ul className="card divide-y divide-slate-100 p-0 text-sm">
            {p.invoices.map((i) => (
              <li key={i.id} className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2">
                <span><span className="font-semibold">{i.number}</span> <span className="text-slate-600">· {fmtDate(i.issueDate)}</span>
                  {i.status === "SENT" && <span className={`block text-xs ${i.dueDate < now ? "font-semibold text-red-600" : "text-slate-500"}`}>Due {fmtDate(i.dueDate)}</span>}
                </span>
                <span className="flex items-center gap-3">
                  <span className="tabular-nums">{money(i.total)}</span>
                  <Badge value={i.status} label={i.status === "SENT" ? "unpaid" : "paid"} />
                  <a href={`/c/${token}/invoices/${i.id}/pdf`} download aria-label={`Download invoice ${i.number} as PDF`} className="inline-flex min-h-11 items-center gap-1 font-semibold underline underline-offset-2"><FileDown className="h-3.5 w-3.5" />PDF</a>
                  {i.viewUrl && (i.status === "SENT"
                    ? <a href={i.viewUrl} target="_blank" rel="noreferrer" className="btn-primary"><CreditCard className="h-4 w-4" />Pay</a>
                    : <a href={i.viewUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 font-semibold underline underline-offset-2">View<ExternalLink className="h-3.5 w-3.5" /></a>)}
                </span>
              </li>
            ))}
          </ul>
        ) : <Empty>No invoices yet.</Empty>}
      </section>
    </>
  );
}
