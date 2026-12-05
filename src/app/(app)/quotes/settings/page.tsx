import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { admin, must } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui";
import { saveQuoteAddon, saveQuoteRules, setQuoteAddonActive } from "@/app/actions/quotes";
import { getQuoteRules, quoteAddons } from "@/lib/quotes";
import { DEFAULT_QUOTE_RULES, QUOTE_FREQUENCIES, fmtDuration, priceQuote } from "@/lib/quote";
import { money } from "@/lib/format";
import { baseUrl } from "@/lib/email";
import { ShareLink } from "@/components/ShareLink";

export const dynamic = "force-dynamic";

/** How the quote calculator prices a clean. The owner edits; managers see the numbers. */
export default async function QuoteSettings({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const me = await requireUser("MANAGER");
  const sp = await searchParams;
  const owner = me.role === "OWNER";
  const [r, addons, services] = await Promise.all([
    getQuoteRules(),
    quoteAddons(false),
    admin().from("ServiceType").select("id, name, quoteMultiplier").eq("active", true).order("sortOrder").order("name").then((x) => must(x, "services") as { id: string; name: string; quoteMultiplier: number }[]),
  ]);
  // A worked example so the numbers mean something: 3 bed, 2 bath, 1,800 sq ft, standard, every 2 weeks.
  const ex = priceQuote({ bedrooms: 3, fullBaths: 2, halfBaths: 0, sqft: 1800, multiplier: 1, serviceName: "Standard clean", frequency: "w2", addons: [] }, r);
  const ro = !owner;
  const publicUrl = `${await baseUrl()}/get-quote`;
  const num = (name: string, label: string, value: number, hint?: string, step = "1") => (
    <div><label className="label" htmlFor={`q-${name}`}>{label}</label>
      <input id={`q-${name}`} name={name} type="number" step={step} min="0" inputMode="decimal" className="input" defaultValue={value} disabled={ro} required />
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}</div>
  );
  return (
    <>
      <PageHeader title="Quote prices" subtitle={owner ? "How the calculator prices a clean. Changes apply to new quotes; sent quotes keep their price." : "How the calculator prices a clean. Only the owner can change these."}
        action={<Link href="/quotes" className="btn-secondary">Quotes</Link>} />
      {sp.saved && <div className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Saved.</div>}
      {sp.error && <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{sp.error.slice(0, 200)}</div>}

      <div className="card mb-4 text-sm">
        <div className="eyebrow mb-1">Example with these settings</div>
        3 bed, 2 bath, 1,800 sq ft, standard clean every 2 weeks: <b>{money(ex.perVisit)}</b> per visit ({money(ex.oneTime)} one-time), about {fmtDuration(ex.minutes)} of work.
      </div>

      <form action={saveQuoteRules} className="space-y-4">
        <section className="card space-y-3">
          <h2 className="h2">Price</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {num("hourlyRate", "Price per cleaner-hour ($)", r.hourlyRate, `Default ${money(DEFAULT_QUOTE_RULES.hourlyRate)}.`, "0.01")}
            {num("minimum", "Minimum visit price ($)", r.minimum, "No clean is quoted below this (before add-ons).", "0.01")}
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="roundDollars" defaultChecked={r.roundDollars} disabled={ro} className="h-5 w-5" />Round prices to whole dollars</label>
        </section>
        <section className="card space-y-3">
          <h2 className="h2">Work time</h2>
          <p className="text-sm text-slate-500">Minutes of work for a standard clean. The price is these minutes times the hourly price.</p>
          <div className="grid gap-3 sm:grid-cols-3">
            {num("baseMinutes", "Every home (min)", r.baseMinutes, "Kitchen, living areas, setup.")}
            {num("perBedroom", "Per bedroom (min)", r.perBedroom)}
            {num("perFullBath", "Per full bath (min)", r.perFullBath)}
            {num("perHalfBath", "Per half bath (min)", r.perHalfBath)}
            {num("perThousandSqft", "Per 1,000 sq ft (min)", r.perThousandSqft, "Floors, dusting and halls scale with size.")}
          </div>
        </section>
        <section className="card space-y-3">
          <h2 className="h2">Kind of clean</h2>
          <p className="text-sm text-slate-500">Work time is multiplied by this: 1 = standard, 1.5 = half as long again (deep clean), 0.85 = lighter upkeep.</p>
          <div className="grid gap-3 sm:grid-cols-3">
            {services.map((t) => (
              <div key={t.id}><label className="label" htmlFor={`m-${t.id}`}>{t.name}</label>
                <input id={`m-${t.id}`} name={`mult_${t.id}`} type="number" step="0.05" min="0.1" max="5" inputMode="decimal" className="input" defaultValue={Number(t.quoteMultiplier ?? 1)} disabled={ro} /></div>
            ))}
          </div>
        </section>
        <section className="card space-y-3">
          <h2 className="h2">Discount for regular visits (%)</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {QUOTE_FREQUENCIES.filter((f) => f.value !== "once").map((f) => (
              <div key={f.value}><label className="label" htmlFor={`d-${f.value}`}>{f.label}</label>
                <input id={`d-${f.value}`} name={`disc_${f.value}`} type="number" step="0.5" min="0" max="90" inputMode="decimal" className="input" defaultValue={r.discounts[f.value] ?? 0} disabled={ro} /></div>
            ))}
          </div>
        </section>
        <section className="card space-y-3">
          <h2 className="h2">Online quotes</h2>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="publicEnabled" defaultChecked={r.publicEnabled} disabled={ro} className="h-5 w-5" />Anyone can ask for a quote on the public page</label>
          <p className="text-sm text-slate-500">Visitors enter their home and see a price range (the size give or take the laser tolerance). Each request lands here as a draft quote marked Website, and managers get an alert. Link it from your website, Google profile or social pages:</p>
          <ShareLink url={publicUrl} text="Get a cleaning quote from KS Precision Cleaning:" emailReady={false} />
        </section>
        <section className="card space-y-3">
          <h2 className="h2">Quote terms</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {num("validDays", "Days a quote stays valid", r.validDays)}
            {num("sqftTolerance", "Laser check tolerance (%)", r.sqftTolerance, "When the laser measurement is further off than this, the app asks for an updated quote.")}
          </div>
        </section>
        {owner && <button className="btn-primary">Save</button>}
      </form>

      <section id="addons" className="mt-6 space-y-3">
        <h2 className="h2">Add-ons</h2>
        <p className="text-sm text-slate-500">Extras a customer can add. Charged at full price on the visits they&apos;re done.</p>
        {addons.map((a) => (
          <form key={a.id} action={saveQuoteAddon} className={`card grid gap-3 sm:grid-cols-[1fr_8rem_8rem_auto] sm:items-end ${a.active ? "" : "opacity-60"}`}>
            <input type="hidden" name="id" value={a.id} />
            <div><label className="label" htmlFor={`an-${a.id}`}>Name</label><input id={`an-${a.id}`} name="name" className="input" defaultValue={a.name} disabled={ro} required /></div>
            <div><label className="label" htmlFor={`ap-${a.id}`}>Price ($)</label><input id={`ap-${a.id}`} name="price" type="number" step="0.01" min="0" inputMode="decimal" className="input" defaultValue={a.price} disabled={ro} required /></div>
            <div><label className="label" htmlFor={`am-${a.id}`}>Extra min</label><input id={`am-${a.id}`} name="minutes" type="number" min="0" max="600" inputMode="numeric" className="input" defaultValue={a.minutes} disabled={ro} /></div>
            {owner && <div className="flex gap-2">
              <button className="btn-secondary">Save</button>
              <button formAction={setQuoteAddonActive.bind(null, a.id, !a.active)} className="btn-secondary">{a.active ? "Retire" : "Bring back"}</button>
            </div>}
          </form>
        ))}
        {owner && (
          <form action={saveQuoteAddon} className="card grid gap-3 sm:grid-cols-[1fr_8rem_8rem_auto] sm:items-end">
            <div><label className="label" htmlFor="an-new">New add-on</label><input id="an-new" name="name" className="input" placeholder="e.g. Inside cabinets" required /></div>
            <div><label className="label" htmlFor="ap-new">Price ($)</label><input id="ap-new" name="price" type="number" step="0.01" min="0" inputMode="decimal" className="input" required /></div>
            <div><label className="label" htmlFor="am-new">Extra min</label><input id="am-new" name="minutes" type="number" min="0" max="600" inputMode="numeric" className="input" defaultValue={30} /></div>
            <button className="btn-primary">Add</button>
          </form>
        )}
      </section>
    </>
  );
}
