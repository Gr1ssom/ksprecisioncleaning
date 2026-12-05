"use client";
import { useState } from "react";
import { Ruler } from "lucide-react";
import { QUOTE_FREQUENCIES, quoteRange, type QuoteAddonDef, type QuoteRules } from "@/lib/quote";
import { requestWebQuote } from "@/app/actions/webQuote";

type Svc = { id: string; name: string; multiplier: number };

/** The public quote form: the home, the clean and how to reach them, with a live price range. */
export function GetQuoteForm({ rules, services, addons }: { rules: QuoteRules; services: Svc[]; addons: QuoteAddonDef[] }) {
  const [home, setHome] = useState({ bedrooms: "3", fullBaths: "2", halfBaths: "0", sqft: "" });
  const [svc, setSvc] = useState(services[0]?.id ?? "");
  const [freq, setFreq] = useState("w2");
  const [picked, setPicked] = useState<string[]>([]);
  const s = services.find((x) => x.id === svc);
  const n = (v: string) => Math.max(0, Math.round(Number(v) || 0));
  const sqft = n(home.sqft);
  const range = s && sqft >= 100 && sqft <= 50000
    ? quoteRange({ bedrooms: n(home.bedrooms), fullBaths: n(home.fullBaths), halfBaths: n(home.halfBaths), sqft, multiplier: s.multiplier, serviceName: s.name, frequency: freq, addons: addons.filter((a) => picked.includes(a.id)) }, rules)
    : null;
  const num = (k: keyof typeof home, label: string, min: number, max: number, placeholder?: string) => (
    <div><label className="label" htmlFor={`g-${k}`}>{label}</label>
      <input id={`g-${k}`} name={k} type="number" min={min} max={max} inputMode="numeric" className="input" value={home[k]} placeholder={placeholder}
        onChange={(e) => setHome({ ...home, [k]: e.target.value })} required={k !== "halfBaths"} /></div>
  );
  return (
    <form action={requestWebQuote} className="space-y-4">
      <section className="card space-y-3">
        <h2 className="eyebrow">Your home</h2>
        <div className="grid grid-cols-3 gap-3">
          {num("bedrooms", "Bedrooms", 0, 20)}
          {num("fullBaths", "Full baths", 0, 20)}
          {num("halfBaths", "Half baths", 0, 20)}
        </div>
        {num("sqft", "Square feet (your best guess)", 100, 50000, "e.g. 1800")}
      </section>

      <section className="card space-y-3">
        <h2 className="eyebrow">The clean</h2>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Kind of clean">
          {services.map((x) => (
            <label key={x.id} className={`chip cursor-pointer ${svc === x.id ? "bg-ink text-paper" : "border border-slate-300 bg-surface text-slate-700"}`}>
              <input type="radio" name="serviceTypeId" value={x.id} checked={svc === x.id} onChange={() => setSvc(x.id)} className="sr-only" />{x.name}
            </label>
          ))}
        </div>
        <div className="label">How often</div>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="How often">
          {QUOTE_FREQUENCIES.map((f) => {
            const d = f.value === "once" ? 0 : rules.discounts[f.value] ?? 0;
            return (
              <label key={f.value} className={`chip cursor-pointer ${freq === f.value ? "bg-ink text-paper" : "border border-slate-300 bg-surface text-slate-700"}`}>
                <input type="radio" name="frequency" value={f.value} checked={freq === f.value} onChange={() => setFreq(f.value)} className="sr-only" />{f.label}{d ? ` −${d}%` : ""}
              </label>
            );
          })}
        </div>
        {addons.length > 0 && <>
          <div className="label">Extras</div>
          <div className="space-y-2">
            {addons.map((a) => (
              <label key={a.id} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border border-slate-200 px-3">
                <input type="checkbox" name="addonIds" value={a.id} checked={picked.includes(a.id)} className="h-5 w-5"
                  onChange={(e) => setPicked(e.target.checked ? [...picked, a.id] : picked.filter((x) => x !== a.id))} />
                <span className="flex-1">{a.name}</span><span className="text-sm text-slate-500">+${a.price.toFixed(0)}</span>
              </label>
            ))}
          </div>
        </>}
      </section>

      <section className="card text-center">
        <div className="eyebrow">{freq === "once" ? "Estimated price" : "Estimated price per visit"}</div>
        <div className="mt-1 font-serif text-4xl font-black">{range ? (range.low === range.high ? `$${range.low}` : `$${range.low} – $${range.high}`) : "—"}</div>
        <p className="mt-2 text-sm text-slate-500">{range ? <><Ruler className="mr-1 inline h-4 w-4 align-[-3px]" />We confirm the size with a laser measure, then send your exact price.</> : "Enter the square footage to see your price."}</p>
      </section>

      <section className="card space-y-3">
        <h2 className="eyebrow">How to reach you</h2>
        <div><label className="label" htmlFor="g-name">Name</label><input id="g-name" name="name" autoComplete="name" className="input" required maxLength={120} /></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className="label" htmlFor="g-phone">Phone</label><input id="g-phone" name="phone" type="tel" autoComplete="tel" className="input" maxLength={40} /></div>
          <div><label className="label" htmlFor="g-email">Email</label><input id="g-email" name="email" type="email" autoComplete="email" className="input" maxLength={200} /></div>
        </div>
        <div><label className="label" htmlFor="g-address">Address of the home</label><textarea id="g-address" name="address" rows={2} autoComplete="street-address" className="input" required maxLength={300} /></div>
        <div><label className="label" htmlFor="g-note">Anything else? (optional)</label><textarea id="g-note" name="note" rows={2} className="input" maxLength={1000} placeholder="Pets, best days, what matters most" /></div>
        {/* Left empty by people; bots fill it in. */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden"><label htmlFor="g-website">Website</label><input id="g-website" name="website" tabIndex={-1} autoComplete="off" /></div>
        <button className="btn-primary w-full">Request my quote</button>
        <p className="text-xs text-slate-500">We&apos;ll call or email you, usually within one business day. No obligation.</p>
      </section>
    </form>
  );
}
