import Link from "next/link";
import { Calculator, Ruler } from "lucide-react";
import { admin, must } from "@/lib/supabase/server";
import { saveHomeSize } from "@/app/actions/quotes";
import { getQuoteRules } from "@/lib/quotes";
import { sqftCheck } from "@/lib/quote";
import { fmtDate } from "@/lib/format";
import type { Location } from "@/lib/types";

/**
 * The home's size (managers): bedrooms, baths and square feet, and whether the square footage was
 * measured with the laser. When a measurement is further from a sent or accepted quote's estimate
 * than the tolerance, it says so and offers a new quote.
 */
export async function HomeSize({ loc, error, saved }: { loc: Location; error?: string; saved?: boolean }) {
  const sb = admin();
  const [rules, quotes, by] = await Promise.all([
    getQuoteRules(),
    sb.from("Quote").select("id, number, sqft, status").eq("locationId", loc.id).eq("sqftMeasured", false).in("status", ["SENT", "ACCEPTED"]).order("createdAt", { ascending: false }).limit(1)
      .then((r) => must(r, "quotes") as { id: string; number: string; sqft: number; status: string }[]),
    loc.sqftMeasuredById ? sb.from("User").select("name").eq("id", loc.sqftMeasuredById).maybeSingle().then((r) => (must(r, "user") as { name: string } | null)?.name ?? null) : null,
  ]);
  const last = quotes[0];
  const check = last && loc.sqft && loc.sqftMeasuredAt ? sqftCheck(last.sqft, loc.sqft, rules.sqftTolerance) : null;
  return (
    <section id="home" className="mb-6 scroll-mt-20">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="h2">Home size</h2>
        <Link href={`/quotes/new?clientId=${loc.clientId ?? ""}&locationId=${loc.id}`} className="btn-secondary"><Calculator className="h-4 w-4" />Quote</Link>
      </div>
      {error && <div className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error.slice(0, 200)}</div>}
      {saved && <div className="mb-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Home size saved.</div>}
      {check?.outside && (
        <div className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          <b>The laser is {Math.abs(check.diffPct)}% {check.diffPct > 0 ? "over" : "under"} quote {last.number}</b> ({last.sqft.toLocaleString("en-US")} sq ft quoted). That&apos;s past the {rules.sqftTolerance}% the quote allows: send an updated price.
          <div className="mt-2"><Link href={`/quotes/new?from=${last.id}`} className="btn-secondary">Re-quote with {loc.sqft!.toLocaleString("en-US")} sq ft</Link></div>
        </div>
      )}
      {check && !check.outside && <div className="mb-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">The laser measurement is within {rules.sqftTolerance}% of quote {last.number}. The price stands.</div>}
      <form action={saveHomeSize.bind(null, loc.id)} className="card grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div><label className="label" htmlFor="h-bed">Bedrooms</label><input id="h-bed" name="bedrooms" type="number" min="0" max="20" inputMode="numeric" className="input" defaultValue={loc.bedrooms ?? ""} required /></div>
        <div><label className="label" htmlFor="h-fb">Full baths</label><input id="h-fb" name="fullBaths" type="number" min="0" max="20" inputMode="numeric" className="input" defaultValue={loc.fullBaths ?? ""} required /></div>
        <div><label className="label" htmlFor="h-hb">Half baths</label><input id="h-hb" name="halfBaths" type="number" min="0" max="20" inputMode="numeric" className="input" defaultValue={loc.halfBaths ?? 0} /></div>
        <div><label className="label" htmlFor="h-sq">Square feet</label><input id="h-sq" name="sqft" type="number" min="100" max="50000" inputMode="numeric" className="input" defaultValue={loc.sqft ?? ""} required /></div>
        <label className="col-span-2 flex min-h-11 items-center gap-2 text-sm sm:col-span-3"><input type="checkbox" name="laser" className="h-5 w-5" /><Ruler className="h-4 w-4" />Measured on site with the laser just now</label>
        <button className="btn-secondary col-span-2 sm:col-span-1">Save</button>
        <p className="col-span-2 text-xs text-slate-500 sm:col-span-4">{loc.sqftMeasuredAt
          ? `Square footage laser-measured ${fmtDate(loc.sqftMeasuredAt.slice(0, 10))}${by ? ` by ${by}` : ""}.`
          : loc.sqft ? "Square footage is an estimate. Measure it with the laser on the first visit and tick the box." : "Not recorded yet. Fill it in for quotes, or measure it on site."}</p>
      </form>
    </section>
  );
}
