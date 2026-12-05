import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarPlus, Check, Download, FileText, Pencil, Ruler, Send, X } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { Badge, PageHeader } from "@/components/ui";
import { ShareLink } from "@/components/ShareLink";
import { answerQuoteAsManager, sendQuote } from "@/app/actions/quotes";
import { baseUrl, emailConfigured } from "@/lib/email";
import { fmtDate, fmtDateTime, money, today } from "@/lib/format";
import { canSeeQuote, getQuoteRules, loadQuote, quoteTo } from "@/lib/quotes";
import { fmtDuration, frequencyLabel, quoteState, sqftCheck, teamMinutes } from "@/lib/quote";

export const dynamic = "force-dynamic";

type SP = { error?: string; sent?: string; answered?: string; note?: string; saved?: string };

/** One quote: the price, what it is based on, the customer link and what to do next. */
export default async function QuotePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const me = await requireUser("MANAGER");
  const { id } = await params;
  const sp = await searchParams;
  const q = await loadQuote(id);
  if (!q || !(await canSeeQuote(me, q))) notFound();
  const rules = await getQuoteRules();
  const state = quoteState(q, today());
  const to = quoteTo(q);
  const url = `${await baseUrl()}/q/${q.token}`;
  const once = q.frequency === "once";
  // The laser measured the home after this quote and it is off by more than the tolerance.
  const loc = q.location;
  const laser = loc?.sqftMeasuredAt && loc.sqft && !q.sqftMeasured ? sqftCheck(q.sqft, loc.sqft, rules.sqftTolerance) : null;
  const bookHref = q.locationId
    ? `/jobs/new?${new URLSearchParams({ locationId: q.locationId, ...(q.serviceTypeId ? { serviceTypeId: q.serviceTypeId } : {}), repeat: once ? "once" : q.frequency }).toString()}`
    : null;
  return (
    <>
      <PageHeader title={`Quote ${q.number}`} subtitle={`${to.name} · ${q.serviceType?.name ?? q.inputs.serviceName ?? "Cleaning"} · ${frequencyLabel(q.frequency)}`}
        action={<div className="flex flex-wrap gap-2">
          <a href={`/quotes/${q.id}/pdf`} className="btn-secondary"><Download className="h-4 w-4" />PDF</a>
          <a href={`/quotes/${q.id}/pdf?view=1`} target="_blank" rel="noreferrer" className="btn-secondary"><FileText className="h-4 w-4" />View</a>
        </div>} />
      {sp.error && <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{sp.error.slice(0, 300)}</div>}
      {q.source === "WEB" && state === "DRAFT" && (
        <div className="mb-4 rounded-xl bg-sky-50 p-3 text-sm text-sky-900">Asked for on the website. They were shown {q.inputs.range ? `$${q.inputs.range.low}–$${q.inputs.range.high}` : "a price range"}. Check the details (call them, or measure with the laser), edit if needed, then send.</div>
      )}
      {sp.sent === "email" && <div className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Emailed to {to.email}. They can accept it online.</div>}
      {sp.answered && <div className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Recorded as {sp.answered}.{sp.note ? ` ${sp.note}` : ""}</div>}

      {laser?.outside && (
        <div className="mb-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
          <div className="flex items-center gap-2 font-semibold"><Ruler className="h-4 w-4" />The laser measured {loc!.sqft!.toLocaleString("en-US")} sq ft, {Math.abs(laser.diffPct)}% {laser.diffPct > 0 ? "more" : "less"} than quoted</div>
          <p className="mt-1">This quote used {q.sqft.toLocaleString("en-US")} sq ft. That is outside the {rules.sqftTolerance}% the quote promises, so send an updated price.</p>
          <Link href={`/quotes/new?from=${q.id}`} className="btn-secondary mt-3">Re-quote with the measured size</Link>
        </div>
      )}
      {laser && !laser.outside && (
        <div className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800"><Ruler className="mr-1 inline h-4 w-4 align-[-3px]" />Laser-checked: {loc!.sqft!.toLocaleString("en-US")} sq ft is within {rules.sqftTolerance}% of the quoted size. The price stands.</div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-4">
          <section className="card">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="eyebrow">{once ? "Price" : "Price per visit"}</div>
                <div className="font-serif text-4xl font-black">{money(q.perVisit)}</div>
                {!once && q.oneTime !== q.perVisit && <div className="text-sm text-slate-500">{money(q.oneTime)} as a one-time clean</div>}
              </div>
              <Badge value={state} />
            </div>
            <div className="mt-4 divide-y divide-slate-100 border-t border-slate-200 text-sm">
              {q.lines.map((l, i) => (
                <div key={i} className="flex justify-between gap-3 py-2"><span className="text-slate-700">{l.description}</span><span className="whitespace-nowrap font-semibold tabular-nums">{l.amount < 0 ? `−${money(-l.amount)}` : money(l.amount)}</span></div>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              {[1, 2, 3, 4].map((n) => <div key={n}><div className="eyebrow">{n === 1 ? "1 cleaner" : `${n} cleaners`}</div><div className="font-semibold">{fmtDuration(teamMinutes(q.minutes, n))}</div></div>)}
            </div>
          </section>

          <section className="card">
            <h2 className="h2 mb-2">The home</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {([["Bedrooms", q.bedrooms], ["Full baths", q.fullBaths], ["Half baths", q.halfBaths], ["Square feet", q.sqft.toLocaleString("en-US")]] as const).map(([k, v]) => (
                <div key={k}><div className="font-serif text-2xl font-black">{v}</div><div className="text-xs text-slate-500">{k}</div></div>
              ))}
            </div>
            <p className="mt-3 text-sm text-slate-600">{q.sqftMeasured ? "Square footage measured on site with the laser." : `Square footage is an estimate; the quote says it is confirmed with the laser at the first visit (within ${rules.sqftTolerance}%).`}
              {q.locationId && <> <Link className="underline" href={`/locations/${q.locationId}#home`}>Record the laser measurement</Link>.</>}</p>
          </section>

          {q.note && <section className="card text-sm"><div className="eyebrow mb-1">Note on the quote</div>{q.note}</section>}
          {q.answerNote && <section className="card text-sm"><div className="eyebrow mb-1">{state === "DECLINED" ? "Why they declined" : "Their note"}</div>{q.answerNote}</section>}
        </div>

        <aside className="space-y-4">
          <section className="card text-sm">
            <div className="eyebrow mb-1">Prepared for</div>
            <div className="font-semibold">{to.name}</div>
            {to.contactName && to.contactName !== to.name && <div>{to.contactName}</div>}
            {to.address && <div className="whitespace-pre-line text-slate-600">{to.address}</div>}
            {to.email && <div className="text-slate-600">{to.email}</div>}
            {to.phone && <div className="text-slate-600">{to.phone}</div>}
            <div className="mt-3 space-y-0.5 border-t border-slate-100 pt-2 text-xs text-slate-500">
              <div>Made {fmtDateTime(q.createdAt)}</div>
              {q.sentAt && <div>Sent {fmtDateTime(q.sentAt)}{q.validUntil ? `, valid until ${fmtDate(q.validUntil)}` : ""}</div>}
              {q.answeredAt && <div>{state === "ACCEPTED" ? "Accepted" : "Declined"} {fmtDateTime(q.answeredAt)}</div>}
              {q.location && <div>Location: <Link className="underline" href={`/locations/${q.locationId}`}>{q.location.name}</Link></div>}
            </div>
          </section>

          {(state === "DRAFT" || state === "SENT" || state === "EXPIRED") && (
            <section className="card space-y-3">
              {state === "DRAFT" && <>
                <form action={sendQuote.bind(null, q.id)}><button className="btn-primary w-full"><Send className="h-4 w-4" />{emailConfigured() && to.email ? "Send" : "Mark sent and get link"}</button></form>
                <p className="text-xs text-slate-500">{emailConfigured() && to.email ? `Emails ${to.email} a link to see the quote, download the PDF and accept it.` : "Gives you a link to text or email yourself. It's valid for " + rules.validDays + " days from today."}</p>
                <Link href={`/quotes/${q.id}/edit`} className="btn-secondary w-full"><Pencil className="h-4 w-4" />Edit</Link>
              </>}
              {state !== "DRAFT" && <>
                <div className="eyebrow">Customer link</div>
                <ShareLink url={url} text={`Your quote from KS Precision Cleaning (${q.number}):`} emailReady={false} />
              </>}
              {state === "EXPIRED" && <form action={sendQuote.bind(null, q.id)}><button className="btn-secondary w-full"><Send className="h-4 w-4" />Send again ({rules.validDays} more days)</button></form>}
              {state !== "DRAFT" && (
                <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3">
                  <p className="col-span-2 text-xs text-slate-500">Answered by phone or in person? Record it:</p>
                  <form action={answerQuoteAsManager.bind(null, q.id, true)}><button className="btn-success w-full"><Check className="h-4 w-4" />Accepted</button></form>
                  <form action={answerQuoteAsManager.bind(null, q.id, false)}><button className="btn-secondary w-full"><X className="h-4 w-4" />Declined</button></form>
                </div>
              )}
            </section>
          )}

          {state === "ACCEPTED" && (
            <section className="card space-y-2">
              <div className="eyebrow">Next</div>
              {bookHref
                ? <Link href={bookHref} className="btn-primary w-full"><CalendarPlus className="h-4 w-4" />Book the {once ? "visit" : "first visit"}</Link>
                : <p className="text-sm text-slate-600">Add {to.name} as a client with this address on <Link className="underline" href="/clients">Clients</Link>, then book the visit.</p>}
              {q.requestId && <p className="text-xs text-slate-500">This quote answers a portal request; you can also book it from <Link className="underline" href="/requests">Requests</Link>.</p>}
            </section>
          )}
          <Link href={`/quotes/new?from=${q.id}`} className="btn-secondary w-full">Copy into a new quote</Link>
        </aside>
      </div>
    </>
  );
}
