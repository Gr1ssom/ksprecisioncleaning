// Quote calculator: a price from the size of the home, the kind of clean, how often and add-ons.
// Pure (no server imports), unit-tested. Settings come from the "quoteRules" setting (owner).

/** How often the visits repeat, as the repeat choices on requests and jobs ("once" = a one-time clean). */
export const QUOTE_FREQUENCIES = [
  { value: "once", label: "One-time" },
  { value: "wd", label: "Every weekday" },
  { value: "w1", label: "Weekly" },
  { value: "w2", label: "Every 2 weeks" },
  { value: "w4", label: "Every 4 weeks" },
  { value: "m", label: "Monthly" },
] as const;
export type QuoteFrequency = (typeof QUOTE_FREQUENCIES)[number]["value"];
export const frequencyLabel = (f: string) => QUOTE_FREQUENCIES.find((x) => x.value === f)?.label ?? "One-time";

export type QuoteRules = {
  /** Dollars per cleaner-hour. */
  hourlyRate: number;
  /** No visit is priced below this (before add-ons). */
  minimum: number;
  /** Minutes of work: a base, plus per bedroom, full bath, half bath and per 1,000 sq ft. */
  baseMinutes: number; perBedroom: number; perFullBath: number; perHalfBath: number; perThousandSqft: number;
  /** Percent off each visit by frequency (a one-time clean gets none). */
  discounts: Record<string, number>;
  /** Days a sent quote stays valid. */
  validDays: number;
  /** A laser measurement more than this percent from the quoted size asks for a new quote. */
  sqftTolerance: number;
  /** Round prices to the nearest whole dollar (looks cleaner on a quote). */
  roundDollars: boolean;
  /** The public "Get a quote" page (/get-quote) is open. */
  publicEnabled: boolean;
};

export const DEFAULT_QUOTE_RULES: QuoteRules = {
  hourlyRate: 60, minimum: 150,
  baseMinutes: 45, perBedroom: 25, perFullBath: 35, perHalfBath: 15, perThousandSqft: 30,
  discounts: { once: 0, wd: 25, w1: 20, w2: 15, w4: 10, m: 5 },
  validDays: 14, sqftTolerance: 10, roundDollars: true, publicEnabled: true,
};

/** Saved rules (any shape) over the defaults: unknown keys dropped, bad numbers replaced. */
export function cleanQuoteRules(saved: unknown): QuoteRules {
  const s = (saved && typeof saved === "object" ? saved : {}) as Record<string, unknown>;
  const num = (k: keyof QuoteRules, lo: number, hi: number) => {
    const v = Number(s[k]);
    return Number.isFinite(v) && v >= lo && v <= hi ? v : (DEFAULT_QUOTE_RULES[k] as number);
  };
  const disc: Record<string, number> = { ...DEFAULT_QUOTE_RULES.discounts };
  const sd = (s.discounts && typeof s.discounts === "object" ? s.discounts : {}) as Record<string, unknown>;
  for (const f of QUOTE_FREQUENCIES) {
    const v = Number(sd[f.value]);
    if (Number.isFinite(v) && v >= 0 && v <= 90) disc[f.value] = v;
  }
  disc.once = 0;
  return {
    hourlyRate: num("hourlyRate", 1, 1000), minimum: num("minimum", 0, 10000),
    baseMinutes: num("baseMinutes", 0, 600), perBedroom: num("perBedroom", 0, 300), perFullBath: num("perFullBath", 0, 300),
    perHalfBath: num("perHalfBath", 0, 300), perThousandSqft: num("perThousandSqft", 0, 600),
    discounts: disc, validDays: Math.round(num("validDays", 1, 120)), sqftTolerance: num("sqftTolerance", 1, 50),
    roundDollars: typeof s.roundDollars === "boolean" ? s.roundDollars : DEFAULT_QUOTE_RULES.roundDollars,
    publicEnabled: typeof s.publicEnabled === "boolean" ? s.publicEnabled : DEFAULT_QUOTE_RULES.publicEnabled,
  };
}

export type QuoteAddonDef = { id: string; name: string; price: number; minutes: number };
export type QuoteInput = {
  bedrooms: number; fullBaths: number; halfBaths: number; sqft: number;
  /** The service's multiplier (1 = standard; e.g. 1.5 for a deep clean). */
  multiplier: number; serviceName: string;
  frequency: string;
  addons: QuoteAddonDef[];
};
export type QuoteLine = { kind: "base" | "discount" | "addon" | "minimum"; description: string; amount: number };
export type QuoteResult = {
  lines: QuoteLine[];
  /** Price of each visit at the quoted frequency (discount applied, add-ons included). */
  perVisit: number;
  /** The same clean booked once (no frequency discount). */
  oneTime: number;
  discountPct: number;
  /** Cleaner-minutes for one visit (add-ons included). */
  minutes: number;
};

const money2 = (v: number) => Math.round(v * 100) / 100;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const fmtNum = (n: number) => n.toLocaleString("en-US");

/** "3 bed, 2 bath, 1 half bath, 1,800 sq ft". */
export function homeSize(h: { bedrooms: number; fullBaths: number; halfBaths: number; sqft: number }) {
  const parts = [`${h.bedrooms} bed`, `${h.fullBaths} bath`];
  if (h.halfBaths) parts.push(plural(h.halfBaths, "half bath", "half baths"));
  if (h.sqft) parts.push(`${fmtNum(h.sqft)} sq ft`);
  return parts.join(", ");
}

/** Check typed home details: whole numbers in sensible ranges. */
export function cleanHome(v: { bedrooms?: unknown; fullBaths?: unknown; halfBaths?: unknown; sqft?: unknown }): { ok: true; value: { bedrooms: number; fullBaths: number; halfBaths: number; sqft: number } } | { ok: false; error: string } {
  const int = (x: unknown) => (x === "" || x == null ? NaN : Math.round(Number(x)));
  const bedrooms = int(v.bedrooms), fullBaths = int(v.fullBaths), halfBaths = int(v.halfBaths ?? 0) || 0, sqft = int(v.sqft);
  if (!(bedrooms >= 0 && bedrooms <= 20)) return { ok: false, error: "Enter the number of bedrooms (0 to 20)." };
  if (!(fullBaths >= 0 && fullBaths <= 20)) return { ok: false, error: "Enter the number of full bathrooms (0 to 20)." };
  if (!(halfBaths >= 0 && halfBaths <= 20)) return { ok: false, error: "Enter the number of half bathrooms (0 to 20)." };
  if (!(sqft >= 100 && sqft <= 50000)) return { ok: false, error: "Enter the square footage (100 to 50,000)." };
  return { ok: true, value: { bedrooms, fullBaths, halfBaths, sqft } };
}

/**
 * Price a clean. Minutes = base + per room + per 1,000 sq ft, times the service's multiplier; the
 * labour price is minutes × hourly rate, never below the minimum; the frequency discount comes off
 * that; add-ons are added at full price. The one-time price is the same without the discount.
 */
export function priceQuote(q: QuoteInput, r: QuoteRules): QuoteResult {
  const mult = q.multiplier > 0 ? q.multiplier : 1;
  const coreMinutes = (r.baseMinutes + q.bedrooms * r.perBedroom + q.fullBaths * r.perFullBath + q.halfBaths * r.perHalfBath + (q.sqft / 1000) * r.perThousandSqft) * mult;
  const round = (v: number) => (r.roundDollars ? Math.round(v) : money2(v));
  const labour = round((coreMinutes / 60) * r.hourlyRate);
  const base = Math.max(labour, round(r.minimum));
  const discountPct = q.frequency === "once" ? 0 : Math.max(0, Math.min(90, r.discounts[q.frequency] ?? 0));
  const discount = round((base * discountPct) / 100);
  const addonTotal = q.addons.reduce((t, a) => t + money2(a.price), 0);
  const lines: QuoteLine[] = [
    { kind: labour < base ? "minimum" : "base", description: `${q.serviceName}: ${homeSize(q)}${labour < base ? " (minimum visit price)" : ""}`, amount: base },
  ];
  if (discount) lines.push({ kind: "discount", description: `${frequencyLabel(q.frequency)} discount (${discountPct}%)`, amount: -discount });
  for (const a of q.addons) lines.push({ kind: "addon", description: a.name, amount: money2(a.price) });
  return {
    lines,
    perVisit: money2(base - discount + addonTotal),
    oneTime: money2(base + addonTotal),
    discountPct,
    minutes: Math.round(coreMinutes + q.addons.reduce((t, a) => t + Math.max(0, a.minutes || 0), 0)),
  };
}

/**
 * The price range a customer sees on the public page before anyone has measured: the same clean
 * priced with the square footage off by the laser tolerance either way (rounded to $5).
 */
export function quoteRange(q: QuoteInput, r: QuoteRules) {
  const t = r.sqftTolerance / 100;
  const at = (sqft: number) => priceQuote({ ...q, sqft: Math.max(1, Math.round(sqft)) }, r).perVisit;
  const low = Math.floor(at(q.sqft * (1 - t)) / 5) * 5, high = Math.ceil(at(q.sqft * (1 + t)) / 5) * 5;
  return { low: Math.min(low, high), high: Math.max(low, high) };
}

/** "3 h 50 min", "45 min". */
export function fmtDuration(minutes: number) {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60), r = m % 60;
  return h ? (r ? `${h} h ${r} min` : `${h} h`) : `${r} min`;
}

/** Time on site with this many cleaners sharing the work (rounded to 5 minutes). */
export const teamMinutes = (minutes: number, cleaners: number) => Math.round(minutes / Math.max(1, cleaners) / 5) * 5;

/**
 * A laser measurement against the size a price was quoted on: how far off it is, and whether it is
 * past the tolerance (then the price should be redone).
 */
export function sqftCheck(quoted: number, measured: number, tolerancePct: number) {
  if (!(quoted > 0) || !(measured > 0)) return { diffPct: 0, outside: false };
  const diffPct = Math.round(((measured - quoted) / quoted) * 1000) / 10;
  return { diffPct, outside: Math.abs(diffPct) > tolerancePct };
}

/** A quote's state for people: expired once its valid-until date has passed and nobody answered. */
export type QuoteStatus = "DRAFT" | "SENT" | "ACCEPTED" | "DECLINED";
export function quoteState(q: { status: QuoteStatus; validUntil: string | null }, today: string): QuoteStatus | "EXPIRED" {
  if ((q.status === "SENT" || q.status === "DRAFT") && q.validUntil && q.validUntil < today) return "EXPIRED";
  return q.status;
}
