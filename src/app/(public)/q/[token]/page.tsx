import { notFound } from "next/navigation";
import { Check, Download, Ruler } from "lucide-react";
import { answerQuote } from "@/app/actions/quotes";
import { getQuoteRules, loadQuoteByToken, quoteTo } from "@/lib/quotes";
import { fmtDuration, frequencyLabel, quoteState } from "@/lib/quote";
import { fmtDate, money, today } from "@/lib/format";

export const dynamic = "force-dynamic";

/** The customer's quote, opened by its secret link: the price, what it covers, the PDF and Accept / Decline. */
export default async function PublicQuote({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ answered?: string; error?: string }> }) {
  const { token } = await params;
  const sp = await searchParams;
  const q = await loadQuoteByToken(token);
  if (!q || q.status === "DRAFT") notFound();
  const rules = await getQuoteRules();
  const state = quoteState(q, today());
  const to = quoteTo(q);
  const once = q.frequency === "once";
  const accept = answerQuote.bind(null, token, true);
  const decline = answerQuote.bind(null, token, false);
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="eyebrow">Quote {q.number}</div>
          <h1 className="h1 mt-1">{to.name}</h1>
          <p className="muted mt-1">{[q.serviceType?.name ?? q.inputs.serviceName, frequencyLabel(q.frequency), q.validUntil && state === "SENT" ? `valid until ${fmtDate(q.validUntil)}` : null].filter(Boolean).join(" · ")}</p>
        </div>
        <a href={`/q/${token}/pdf`} className="btn-secondary"><Download className="h-4 w-4" />Download PDF</a>
      </div>

      {sp.answered === "accepted" && <div className="mt-4 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800"><b>Thank you!</b> We&apos;ve got your acceptance and will be in touch to set up your {once ? "visit" : "first visit"}.</div>}
      {sp.answered === "declined" && <div className="mt-4 rounded-xl bg-slate-100 p-4 text-sm text-slate-700">Thanks for letting us know. If anything changes, just reply to us.</div>}
      {sp.error === "closed" && <div className="mt-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-800">This quote can&apos;t be answered online any more. Please call or email us and we&apos;ll update it.</div>}

      <section className="card mt-5">
        <div className="eyebrow">{once ? "Price" : "Price per visit"}</div>
        <div className="flex flex-wrap items-baseline gap-x-3">
          <span className="font-serif text-5xl font-black">{money(q.perVisit)}</span>
          <span className="text-sm text-slate-500">{once ? "one-time clean" : frequencyLabel(q.frequency).toLowerCase()}</span>
        </div>
        <p className="mt-1 text-sm text-slate-500">About {fmtDuration(q.minutes)} of work{!once && q.oneTime !== q.perVisit ? ` · ${money(q.oneTime)} as a one-time clean` : ""}</p>
        <div className="mt-4 divide-y divide-slate-100 border-t border-slate-200 text-sm">
          {q.lines.map((l, i) => (
            <div key={i} className="flex justify-between gap-3 py-2"><span className="text-slate-700">{l.description}</span><span className="whitespace-nowrap font-semibold tabular-nums">{l.amount < 0 ? `−${money(-l.amount)}` : money(l.amount)}</span></div>
          ))}
          <div className="flex justify-between gap-3 py-2 font-semibold"><span>{once ? "Total" : "Total per visit"}</span><span className="tabular-nums">{money(q.perVisit)}</span></div>
        </div>
      </section>

      <section className="card mt-4">
        <div className="eyebrow mb-2">Your home</div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {([["Bedrooms", q.bedrooms], ["Full baths", q.fullBaths], ["Half baths", q.halfBaths], ["Square feet", q.sqft.toLocaleString("en-US")]] as const).map(([k, v]) => (
            <div key={k}><div className="font-serif text-2xl font-black">{v}</div><div className="text-xs text-slate-500">{k}</div></div>
          ))}
        </div>
        <p className="mt-3 text-sm text-slate-600"><Ruler className="mr-1 inline h-4 w-4 align-[-3px]" />{q.sqftMeasured
          ? "Square footage measured on site with a laser measure."
          : `Square footage is an estimate. We confirm it with a laser measure at the first visit; if it differs by more than ${rules.sqftTolerance}%, we send an updated price before the next visit.`}</p>
      </section>

      {q.note && <section className="card mt-4 text-sm"><div className="eyebrow mb-1">Note</div>{q.note}</section>}

      {state === "SENT" && !sp.answered && (
        <section className="card mt-4">
          <h2 className="h2">Ready to go ahead?</h2>
          <form action={accept} className="mt-3 space-y-3">
            <div><label className="label" htmlFor="qa-note">Anything we should know? (optional)</label>
              <textarea id="qa-note" name="note" rows={2} maxLength={500} className="input" placeholder="Best days, entry, pets…" /></div>
            <button className="btn-success w-full sm:w-auto"><Check className="h-4 w-4" />Accept quote</button>
          </form>
          <details className="mt-4 border-t border-slate-100 pt-2">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">Decline</summary>
            <form action={decline} className="mt-2 space-y-3">
              <div><label className="label" htmlFor="qd-note">Mind telling us why? (optional)</label>
                <textarea id="qd-note" name="note" rows={2} maxLength={500} className="input" /></div>
              <button className="btn-secondary">Decline quote</button>
            </form>
          </details>
        </section>
      )}
      {state === "EXPIRED" && <div className="mt-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-800">This quote expired on {fmtDate(q.validUntil!)}. Get in touch and we&apos;ll send a fresh one.</div>}
      {state === "ACCEPTED" && !sp.answered && <div className="mt-4 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">You accepted this quote. Thank you!</div>}

      <p className="mt-6 text-xs text-slate-500">Prices are per visit and include our team&apos;s time, equipment and cleaning products. Add-ons are charged only on visits where they are done. Please let us know at least 24 hours before a visit if you need to change or skip it.</p>
    </>
  );
}
