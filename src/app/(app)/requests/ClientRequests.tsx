import Link from "next/link";
import { Badge, Empty } from "@/components/ui";
import { ShareLink } from "@/components/ShareLink";
import { bookRequestNow, closeRequest, quoteRequest } from "@/app/actions/clientRequests";
import { REQUEST_LABEL, REQUEST_REPEATS, type RequestStatus } from "@/lib/clientRequestRules";
import { REPEAT_CHOICES, describeSeries, patternFromChoice } from "@/lib/series";
import { fmtDate, fmtDateTime, money } from "@/lib/format";
import type { RequestRow } from "@/lib/requestBooking";

type Opt = { id: string; name: string };
export type RequestView = RequestRow & {
  location: { name: string } | null; serviceType: { name: string } | null;
  assignmentId: string | null; seriesId: string | null; quotedAt: string | null; closeNote: string | null;
};

const repeatText = (repeat: string, date: string | null) => {
  if (repeat === "once") return "One visit";
  const p = date ? patternFromChoice(repeat, date) : null;
  return p && date ? describeSeries({ ...p, startDate: date }) : REPEAT_CHOICES.find((c) => c.value === repeat)?.label ?? repeat;
};

/** Client requests from the portal: quote them, book them, or close them. */
export function ClientRequests({ rows, locations, services, prices, portal, emailReady, quotedId }: {
  rows: RequestView[]; locations: (Opt & { clientId: string })[]; services: Opt[];
  /** Client's usual price per service: `${clientId}|${serviceTypeId}`. */
  prices: Record<string, number>;
  /** Portal link per client (to send a quote when email isn't set up). */
  portal: Record<string, string>; emailReady: boolean; quotedId?: string;
}) {
  const open = rows.filter((r) => r.status === "NEW" || r.status === "QUOTED");
  const done = rows.filter((r) => r.status !== "NEW" && r.status !== "QUOTED");
  return (
    <section className="mb-6">
      <h2 className="h2 mb-2">Client requests</h2>
      {open.length === 0 && <Empty>No requests waiting. Clients ask for visits and quotes from their portal link.</Empty>}
      <div className="space-y-3">
        {open.map((r) => {
          const locs = locations.filter((l) => l.clientId === r.clientId);
          const svc = r.serviceTypeId ?? services[0]?.id ?? "";
          const usual = prices[`${r.clientId}|${svc}`];
          return (
            <div key={r.id} id={`req-${r.id}`} className="card scroll-mt-20">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="font-semibold">{r.client.name} <span className="font-normal text-slate-500">· {r.kind === "QUOTE" ? "wants a quote" : "wants a visit"}</span></div>
                  <div className="text-xs text-slate-500">
                    Sent {fmtDateTime(r.createdAt)}{r.contactName && ` · ${r.contactName}`}{r.contactPhone && <> · <a className="underline" href={`tel:${r.contactPhone}`}>{r.contactPhone}</a></>}
                  </div>
                </div>
                <Badge value={`REQ_${r.status}`} label={REQUEST_LABEL[r.status as RequestStatus].team} />
              </div>
              <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
                <div><dt className="inline text-slate-500">Where: </dt><dd className="inline">{r.location?.name ?? "Somewhere else (see details)"}</dd></div>
                <div><dt className="inline text-slate-500">Service: </dt><dd className="inline">{r.serviceType?.name ?? "Not chosen"}</dd></div>
                <div><dt className="inline text-slate-500">Asked for: </dt><dd className="inline">{r.preferredDate ? fmtDate(r.preferredDate) : "Any date"}{r.preferredTime ? ` at ${r.preferredTime}` : ""}</dd></div>
                <div><dt className="inline text-slate-500">How often: </dt><dd className="inline">{repeatText(r.repeat, r.preferredDate)}</dd></div>
              </dl>
              {r.details && <p className="mt-2 rounded-lg bg-slate-50 p-2 text-sm text-slate-700">“{r.details}”</p>}
              {r.status === "QUOTED" && (
                <div className="mt-3 rounded-lg border border-slate-200 p-3 text-sm">
                  <div>Quote sent {r.quotedAt ? fmtDateTime(r.quotedAt) : ""}: <b>{money(r.quotePrice)}</b> per visit · {r.quoteDate ? fmtDate(r.quoteDate) : ""}{r.quoteTime ? ` at ${r.quoteTime}` : ""} · {repeatText(r.repeat, r.quoteDate)}</div>
                  <p className="mt-1 text-xs text-slate-500">Waiting for the client to accept or decline on their page.</p>
                  {(quotedId === r.id || !emailReady) && portal[r.clientId] && (
                    <div className="mt-2"><ShareLink url={`${portal[r.clientId]}#requests`} text="Your quote from KS Precision Cleaning is ready:" emailReady={false} /></div>
                  )}
                </div>
              )}
              <details className="mt-3 border-t border-slate-100 pt-2" open={r.status === "NEW"}>
                <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">{r.status === "QUOTED" ? "Change the quote or book it" : "Quote or book"}</summary>
                {locs.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-600">{r.client.name} has no locations you manage. <Link className="underline" href="/clients">Add the address on Clients</Link>, then come back.</p>
                ) : (
                  <form className="mt-2 grid gap-3 sm:grid-cols-2">
                    <input type="hidden" name="id" value={r.id} />
                    <div><label className="label" htmlFor={`l-${r.id}`}>Location</label>
                      <select id={`l-${r.id}`} name="locationId" className="input" defaultValue={r.locationId ?? locs[0].id}>{locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>
                    <div><label className="label" htmlFor={`s-${r.id}`}>Service</label>
                      <select id={`s-${r.id}`} name="serviceTypeId" className="input" defaultValue={svc}>{services.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
                    <div><label className="label" htmlFor={`d-${r.id}`}>Date</label>
                      <input id={`d-${r.id}`} type="date" name="date" className="input" defaultValue={r.quoteDate ?? r.preferredDate ?? ""} required /></div>
                    <div><label className="label" htmlFor={`t-${r.id}`}>Start</label>
                      <input id={`t-${r.id}`} type="time" name="time" className="input" defaultValue={r.quoteTime ?? r.preferredTime ?? ""} /></div>
                    <div><label className="label" htmlFor={`r-${r.id}`}>Repeats</label>
                      <select id={`r-${r.id}`} name="repeat" className="input" defaultValue={r.repeat}>{REPEAT_CHOICES.filter((c) => (REQUEST_REPEATS as readonly string[]).includes(c.value)).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></div>
                    <div><label className="label" htmlFor={`p-${r.id}`}>Price per visit ($)</label>
                      <input id={`p-${r.id}`} type="number" step="0.01" min="1" name="price" className="input" defaultValue={r.quotePrice ?? usual ?? ""} placeholder={usual ? String(usual) : "e.g. 185"} />
                      <p className="mt-1 text-xs text-slate-500">{usual ? `Their usual price for this service is ${money(usual)}.` : "No price set for this client and service yet; an accepted quote sets it."}</p></div>
                    <div className="sm:col-span-2"><label className="label" htmlFor={`n-${r.id}`}>Note for the client (optional)</label>
                      <textarea id={`n-${r.id}`} name="note" rows={2} className="input" defaultValue={r.quoteNote ?? ""} placeholder="What's included, access, anything to prepare" /></div>
                    <div className="flex flex-wrap gap-2 sm:col-span-2">
                      <button formAction={quoteRequest} className="btn-primary">{r.status === "QUOTED" ? "Send new quote" : "Send quote"}</button>
                      <button formAction={bookRequestNow} className="btn-secondary">Book now</button>
                    </div>
                    <p className="text-xs text-slate-500 sm:col-span-2">Not sure of the price? <Link className="underline" href={`/quotes/new?requestId=${r.id}`}>Price it with the quote calculator</Link> (home size, kind of clean, add-ons) and send a branded PDF.</p>
                    <p className="text-xs text-slate-500 sm:col-span-2">Send quote: the client accepts it on their page and the visit is booked then. Book now: for something already agreed (e.g. on the phone).</p>
                  </form>
                )}
                <form action={closeRequest} className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
                  <input type="hidden" name="id" value={r.id} />
                  <div className="min-w-48 flex-1"><label className="label" htmlFor={`c-${r.id}`}>Close without booking</label>
                    <input id={`c-${r.id}`} name="closeNote" className="input" placeholder="Why (optional): duplicate, handled by phone…" /></div>
                  <button className="btn-secondary">Close</button>
                </form>
              </details>
            </div>
          );
        })}
      </div>
      {done.length > 0 && (
        <details className="card mt-3 p-0">
          <summary className="flex min-h-12 cursor-pointer items-center px-4 text-sm font-semibold">Answered in the last 30 days ({done.length})</summary>
          <div className="divide-y divide-slate-100 text-sm">
            {done.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                <span>{r.client.name} · {r.location?.name ?? "other address"}{r.closeNote && <span className="text-slate-500"> · {r.closeNote}</span>}</span>
                <span className="flex items-center gap-2">
                  {r.assignmentId && <Link className="inline-flex min-h-11 min-w-11 items-center justify-center underline" href={`/jobs/${r.assignmentId}`}>Work order</Link>}
                  {r.seriesId && <Link className="inline-flex min-h-11 min-w-11 items-center justify-center underline" href={`/jobs/series/${r.seriesId}`}>Series</Link>}
                  <Badge value={`REQ_${r.status}`} label={REQUEST_LABEL[r.status as RequestStatus].team} />
                </span>
              </div>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
