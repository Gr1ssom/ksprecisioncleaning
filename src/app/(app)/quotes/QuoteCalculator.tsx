"use client";
import { useState } from "react";
import { Ruler } from "lucide-react";
import { saveQuote } from "@/app/actions/quotes";
import { QUOTE_FREQUENCIES, cleanHome, fmtDuration, priceQuote, sqftCheck, teamMinutes, type QuoteAddonDef, type QuoteRules } from "@/lib/quote";

type Svc = { id: string; name: string; multiplier: number };
type Loc = { id: string; name: string; clientId: string | null; bedrooms: number | null; fullBaths: number | null; halfBaths: number | null; sqft: number | null; sqftMeasuredAt: string | null };
export type CalcDefaults = {
  id?: string; clientId?: string; locationId?: string; requestId?: string; prospectName?: string; prospectEmail?: string; prospectPhone?: string; address?: string;
  serviceTypeId?: string; frequency?: string; bedrooms?: number; fullBaths?: number; halfBaths?: number; sqft?: number; sqftMeasured?: boolean; addonIds?: string[]; note?: string;
};

const money = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD" });

/**
 * The quote calculator: who it's for, the home, the clean, how often, add-ons, with the price
 * worked out live as you type. The server prices it again on save (same `priceQuote()`).
 */
export function QuoteCalculator({ rules, services, addons, clients, locations, d = {} }: {
  rules: QuoteRules; services: Svc[]; addons: QuoteAddonDef[]; clients: { id: string; name: string }[]; locations: Loc[]; d?: CalcDefaults;
}) {
  const [who, setWho] = useState<"client" | "new">(d.prospectName || !clients.length ? "new" : "client");
  const [clientId, setClientId] = useState(d.clientId ?? "");
  const theirs = locations.filter((l) => l.clientId === clientId);
  const [locationId, setLocationId] = useState(d.locationId ?? "");
  const loc = theirs.find((l) => l.id === locationId) ?? null;
  const [home, setHome] = useState({
    bedrooms: String(d.bedrooms ?? loc?.bedrooms ?? 3), fullBaths: String(d.fullBaths ?? loc?.fullBaths ?? 2),
    halfBaths: String(d.halfBaths ?? loc?.halfBaths ?? 0), sqft: String(d.sqft ?? loc?.sqft ?? ""),
  });
  const [laser, setLaser] = useState(d.sqftMeasured ?? false);
  const [serviceTypeId, setService] = useState(d.serviceTypeId ?? services[0]?.id ?? "");
  const [frequency, setFrequency] = useState(d.frequency ?? "w2");
  const [picked, setPicked] = useState<string[]>(d.addonIds ?? []);
  const [cleaners, setCleaners] = useState(2);

  const pickLocation = (id: string) => {
    setLocationId(id);
    const l = theirs.find((x) => x.id === id);
    if (l?.sqft) setHome({ bedrooms: String(l.bedrooms ?? home.bedrooms), fullBaths: String(l.fullBaths ?? home.fullBaths), halfBaths: String(l.halfBaths ?? 0), sqft: String(l.sqft) });
    setLaser(false);
  };
  const svc = services.find((x) => x.id === serviceTypeId);
  const checked = cleanHome(home);
  const result = checked.ok && svc
    ? priceQuote({ ...checked.value, multiplier: svc.multiplier, serviceName: svc.name, frequency, addons: addons.filter((a) => picked.includes(a.id)) }, rules)
    : null;
  const measured = loc?.sqftMeasuredAt && loc.sqft ? loc : null;
  const vsLaser = measured && checked.ok ? sqftCheck(checked.value.sqft, measured.sqft!, rules.sqftTolerance) : null;
  const set = (k: keyof typeof home) => (e: React.ChangeEvent<HTMLInputElement>) => { setHome({ ...home, [k]: e.target.value }); if (k === "sqft") setLaser(false); };

  return (
    <form action={saveQuote} className="grid gap-5 lg:grid-cols-[1fr_360px]">
      {d.id && <input type="hidden" name="id" value={d.id} />}
      {d.requestId && <input type="hidden" name="requestId" value={d.requestId} />}
      <div className="space-y-5">
        <section className="card space-y-3">
          <h2 className="h2">Who it&apos;s for</h2>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Who it's for">
            {(["client", "new"] as const).map((w) => (
              <label key={w} className="chip cursor-pointer border border-slate-300 text-slate-700 has-[:checked]:border-ink has-[:checked]:bg-ink has-[:checked]:text-paper">
                <input type="radio" className="sr-only" checked={who === w} onChange={() => setWho(w)} disabled={w === "client" && !clients.length} />
                {w === "client" ? "A client" : "Someone new"}
              </label>
            ))}
          </div>
          {who === "client" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="q-client">Client</label>
                <select id="q-client" name="clientId" className="input" value={clientId} onChange={(e) => { setClientId(e.target.value); setLocationId(""); }} required>
                  <option value="">Pick a client</option>
                  {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="q-loc">Location</label>
                <select id="q-loc" name="locationId" className="input" value={locationId} onChange={(e) => pickLocation(e.target.value)} disabled={!clientId}>
                  <option value="">{theirs.length ? "Pick a location" : "No locations yet"}</option>
                  {theirs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </div>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <div><label className="label" htmlFor="q-name">Name</label><input id="q-name" name="prospectName" className="input" defaultValue={d.prospectName} required autoComplete="off" /></div>
              <div><label className="label" htmlFor="q-phone">Phone</label><input id="q-phone" name="prospectPhone" type="tel" className="input" defaultValue={d.prospectPhone} autoComplete="off" /></div>
              <div><label className="label" htmlFor="q-email">Email</label><input id="q-email" name="prospectEmail" type="email" className="input" defaultValue={d.prospectEmail} autoComplete="off" /></div>
              <div><label className="label" htmlFor="q-addr">Address</label><input id="q-addr" name="address" className="input" defaultValue={d.address} autoComplete="off" /></div>
            </div>
          )}
        </section>

        <section className="card space-y-3">
          <h2 className="h2">The home</h2>
          <div className="grid grid-cols-3 gap-3">
            <div><label className="label" htmlFor="q-bed">Bedrooms</label><input id="q-bed" name="bedrooms" type="number" inputMode="numeric" min={0} max={20} className="input" value={home.bedrooms} onChange={set("bedrooms")} required /></div>
            <div><label className="label" htmlFor="q-bath">Full baths</label><input id="q-bath" name="fullBaths" type="number" inputMode="numeric" min={0} max={20} className="input" value={home.fullBaths} onChange={set("fullBaths")} required /></div>
            <div><label className="label" htmlFor="q-half">Half baths</label><input id="q-half" name="halfBaths" type="number" inputMode="numeric" min={0} max={20} className="input" value={home.halfBaths} onChange={set("halfBaths")} /></div>
          </div>
          <div className="grid items-end gap-3 sm:grid-cols-2">
            <div><label className="label" htmlFor="q-sqft">Square feet</label><input id="q-sqft" name="sqft" type="number" inputMode="numeric" min={100} max={50000} step={1} className="input" value={home.sqft} onChange={set("sqft")} placeholder="1800" required /></div>
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" name="sqftMeasured" checked={laser} onChange={(e) => setLaser(e.target.checked)} className="h-5 w-5" />
              <Ruler className="h-4 w-4" aria-hidden />Measured on site with the laser
            </label>
          </div>
          {measured && (
            <p className="text-xs text-slate-500">
              {measured.name} was laser-measured at <b>{measured.sqft!.toLocaleString("en-US")} sq ft</b>.
              {vsLaser?.outside && <> That&apos;s {Math.abs(vsLaser.diffPct)}% {vsLaser.diffPct > 0 ? "more" : "less"} than the size above.
                <button type="button" className="btn-secondary mt-2 flex" onClick={() => { setHome({ ...home, sqft: String(measured.sqft) }); setLaser(true); }}>Use the measured size</button></>}
            </p>
          )}
          {!laser && <p className="text-xs text-slate-500">An estimate is fine: the quote says it&apos;s confirmed with the laser at the first visit (within {rules.sqftTolerance}%).</p>}
        </section>

        <section className="card space-y-3">
          <h2 className="h2">The clean</h2>
          <fieldset>
            <legend className="label">Kind of clean</legend>
            <div className="flex flex-wrap gap-1.5">
              {services.map((t) => (
                <label key={t.id} className="chip cursor-pointer border border-slate-300 text-slate-700 has-[:checked]:border-ink has-[:checked]:bg-ink has-[:checked]:text-paper">
                  <input type="radio" name="serviceTypeId" value={t.id} checked={serviceTypeId === t.id} onChange={() => setService(t.id)} className="sr-only" />{t.name}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="label">How often</legend>
            <div className="flex flex-wrap gap-1.5">
              {QUOTE_FREQUENCIES.map((f) => (
                <label key={f.value} className="chip cursor-pointer border border-slate-300 text-slate-700 has-[:checked]:border-ink has-[:checked]:bg-ink has-[:checked]:text-paper">
                  <input type="radio" name="frequency" value={f.value} checked={frequency === f.value} onChange={() => setFrequency(f.value)} className="sr-only" />
                  {f.label}{f.value !== "once" && rules.discounts[f.value] ? ` −${rules.discounts[f.value]}%` : ""}
                </label>
              ))}
            </div>
          </fieldset>
          {addons.length > 0 && (
            <fieldset>
              <legend className="label">Add-ons</legend>
              <div className="grid gap-1 sm:grid-cols-2">
                {addons.map((a) => (
                  <label key={a.id} className="flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-md border border-slate-200 px-3 text-sm has-[:checked]:border-ink">
                    <span className="flex items-center gap-2">
                      <input type="checkbox" name="addonIds" value={a.id} checked={picked.includes(a.id)} onChange={() => setPicked(picked.includes(a.id) ? picked.filter((x) => x !== a.id) : [...picked, a.id])} className="h-5 w-5" />
                      {a.name}
                    </span>
                    <span className="text-slate-500">{money(a.price)}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <div>
            <label className="label" htmlFor="q-note">Note on the quote (optional)</label>
            <textarea id="q-note" name="note" rows={2} className="input" defaultValue={d.note} placeholder="e.g. First clean includes inside the windows." />
          </div>
        </section>
      </div>

      <aside className="lg:sticky lg:top-4 lg:self-start">
        <div className="card space-y-3">
          <div className="eyebrow">{frequency === "once" ? "Price" : "Price per visit"}</div>
          {result ? (
            <>
              <div className="font-serif text-4xl font-black">{money(result.perVisit)}</div>
              {frequency !== "once" && <p className="text-sm text-slate-600">One-time price {money(result.oneTime)}{result.discountPct ? ` (saves ${result.discountPct}% per visit)` : ""}</p>}
              <ul className="divide-y divide-slate-100 border-y border-slate-200 text-sm">
                {result.lines.map((l, i) => (
                  <li key={i} className="flex justify-between gap-3 py-2"><span className="min-w-0">{l.description}</span><span className="shrink-0 tabular-nums">{l.amount < 0 ? `−${money(-l.amount)}` : money(l.amount)}</span></li>
                ))}
              </ul>
              <div className="text-sm">
                <div>Work: <b>{fmtDuration(result.minutes)}</b> ({money(rules.hourlyRate)}/hour)</div>
                <div className="mt-1 flex items-center gap-2 text-slate-600">
                  On site with
                  <select aria-label="Cleaners" className="input w-20 py-1" value={cleaners} onChange={(e) => setCleaners(Number(e.target.value))}>
                    {[1, 2, 3, 4].map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  {cleaners === 1 ? "cleaner" : "cleaners"}: <b className="text-slate-900">{fmtDuration(teamMinutes(result.minutes, cleaners))}</b>
                </div>
              </div>
            </>
          ) : (
            <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-800">{!checked.ok ? checked.error : "Pick the kind of clean."}</p>
          )}
          <button className="btn-primary w-full" disabled={!result}>Save quote</button>
          <p className="text-xs text-slate-500">Saved as a draft. Next you can download the PDF and send it.</p>
        </div>
      </aside>
    </form>
  );
}
