import { describe, expect, it } from "vitest";
import { DEFAULT_QUOTE_RULES, cleanHome, cleanQuoteRules, fmtDuration, quoteRange, homeSize, priceQuote, quoteState, sqftCheck, teamMinutes, type QuoteInput } from "../src/lib/quote";
import { quotePdf, quotePdfName, type QuotePdfData } from "../src/lib/quotePdf";

const R = DEFAULT_QUOTE_RULES;
const home: QuoteInput = { bedrooms: 3, fullBaths: 2, halfBaths: 0, sqft: 1800, multiplier: 1, serviceName: "Standard clean", frequency: "once", addons: [] };

describe("priceQuote", () => {
  it("prices minutes × hourly rate", () => {
    // 45 + 3×25 + 2×35 + 1.8×30 = 244 min → 244/60 × 60 = $244
    const r = priceQuote(home, R);
    expect(r.minutes).toBe(244);
    expect(r.perVisit).toBe(244);
    expect(r.oneTime).toBe(244);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0].description).toBe("Standard clean: 3 bed, 2 bath, 1,800 sq ft");
  });
  it("takes the frequency discount off the clean but not the add-ons", () => {
    const r = priceQuote({ ...home, frequency: "w2", addons: [{ id: "a", name: "Inside oven", price: 35, minutes: 30 }] }, R);
    expect(r.discountPct).toBe(15);
    expect(r.lines.map((l) => l.amount)).toEqual([244, -37, 35]);
    expect(r.perVisit).toBe(242);
    expect(r.oneTime).toBe(279);
    expect(r.minutes).toBe(274);
  });
  it("applies the service multiplier to time and price", () => {
    const r = priceQuote({ ...home, multiplier: 1.5, serviceName: "Deep clean" }, R);
    expect(r.minutes).toBe(366);
    expect(r.perVisit).toBe(366);
  });
  it("never prices below the minimum, and says so", () => {
    const r = priceQuote({ ...home, bedrooms: 0, fullBaths: 1, sqft: 400 }, R);
    expect(r.perVisit).toBe(150);
    expect(r.lines[0].kind).toBe("minimum");
    expect(r.lines[0].description).toContain("minimum visit price");
  });
  it("keeps cents when rounding is off", () => {
    const r = priceQuote({ ...home, sqft: 1850 }, { ...R, roundDollars: false });
    expect(r.perVisit).toBe(245.5);
  });
  it("gives no discount on a one-time clean even if one is set", () => {
    expect(priceQuote(home, { ...R, discounts: { ...R.discounts, once: 50 } }).discountPct).toBe(0);
  });
});

describe("quoteRange", () => {
  it("brackets the price by the laser tolerance on square footage, to $5", () => {
    // 1,620 sq ft → $239 and 1,980 sq ft → $250 (see priceQuote above).
    expect(quoteRange(home, R)).toEqual({ low: 235, high: 250 });
  });
  it("collapses to the minimum for a tiny home", () => {
    expect(quoteRange({ ...home, bedrooms: 0, fullBaths: 1, sqft: 300 }, R)).toEqual({ low: 150, high: 150 });
  });
});

describe("cleanQuoteRules", () => {
  it("falls back to the defaults for junk", () => {
    expect(cleanQuoteRules(null)).toEqual(R);
    expect(cleanQuoteRules({ hourlyRate: "abc", minimum: -5, discounts: { w1: 200, w2: "12" }, roundDollars: "yes" })).toEqual({ ...R, discounts: { ...R.discounts, w2: 12 } });
  });
  it("keeps good values and forces no discount on one-time", () => {
    const r = cleanQuoteRules({ hourlyRate: 72.5, validDays: 30.4, discounts: { once: 10 }, publicEnabled: false });
    expect(r.publicEnabled).toBe(false);
    expect(r.hourlyRate).toBe(72.5);
    expect(r.validDays).toBe(30);
    expect(r.discounts.once).toBe(0);
  });
});

describe("cleanHome", () => {
  it("accepts typed numbers", () => {
    expect(cleanHome({ bedrooms: "3", fullBaths: "2", halfBaths: "", sqft: "1800" })).toEqual({ ok: true, value: { bedrooms: 3, fullBaths: 2, halfBaths: 0, sqft: 1800 } });
  });
  it("refuses missing or out-of-range values with a message", () => {
    expect(cleanHome({ bedrooms: "", fullBaths: 1, sqft: 1000 })).toMatchObject({ ok: false, error: expect.stringContaining("bedrooms") });
    expect(cleanHome({ bedrooms: 2, fullBaths: 1, sqft: 50 })).toMatchObject({ ok: false, error: expect.stringContaining("square footage") });
    expect(cleanHome({ bedrooms: 2, fullBaths: 30, sqft: 1000 })).toMatchObject({ ok: false });
  });
});

describe("laser check and helpers", () => {
  it("flags a measurement past the tolerance either way", () => {
    expect(sqftCheck(1800, 1900, 10)).toEqual({ diffPct: 5.6, outside: false });
    expect(sqftCheck(1800, 2100, 10)).toEqual({ diffPct: 16.7, outside: true });
    expect(sqftCheck(2000, 1700, 10)).toEqual({ diffPct: -15, outside: true });
    expect(sqftCheck(0, 1700, 10)).toEqual({ diffPct: 0, outside: false });
  });
  it("expires unanswered quotes after their date", () => {
    expect(quoteState({ status: "SENT", validUntil: "2026-12-01" }, "2026-12-02")).toBe("EXPIRED");
    expect(quoteState({ status: "SENT", validUntil: "2026-12-02" }, "2026-12-02")).toBe("SENT");
    expect(quoteState({ status: "ACCEPTED", validUntil: "2026-12-01" }, "2026-12-09")).toBe("ACCEPTED");
    expect(quoteState({ status: "DRAFT", validUntil: null }, "2026-12-09")).toBe("DRAFT");
  });
  it("formats sizes and durations", () => {
    expect(homeSize({ bedrooms: 4, fullBaths: 2, halfBaths: 1, sqft: 2400 })).toBe("4 bed, 2 bath, 1 half bath, 2,400 sq ft");
    expect(fmtDuration(244)).toBe("4 h 4 min");
    expect(fmtDuration(45)).toBe("45 min");
    expect(fmtDuration(120)).toBe("2 h");
    expect(teamMinutes(244, 2)).toBe(120);
  });
});

const str = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join("");
function checkXref(pdf: string) {
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(pdf)![1]);
  expect(pdf.slice(start, start + 4)).toBe("xref");
  const [, , count] = /^xref\n(\d+) (\d+)\n/.exec(pdf.slice(start))!.map(Number);
  const head = /^xref\n\d+ \d+\n/.exec(pdf.slice(start))![0].length;
  for (let i = 1; i < count; i++) {
    const off = Number(pdf.slice(start + head + i * 20, start + head + i * 20 + 10));
    expect(pdf.slice(off, off + `${i} 0 obj`.length)).toBe(`${i} 0 obj`);
  }
  return count;
}

describe("quotePdf", () => {
  const q: QuotePdfData = {
    number: "Q-1001", createdAt: "2026-12-05", validUntil: "2026-12-19", status: "SENT",
    to: { name: "Zoë Smith", email: "zoe@example.com", phone: "555-0100", address: "12 Main St\nSpringfield, MO 65801" },
    serviceName: "Deep clean", frequency: "w2",
    home: { bedrooms: 3, fullBaths: 2, halfBaths: 1, sqft: 1800, measured: false },
    lines: [{ description: "Deep clean: 3 bed, 2 bath, 1 half bath, 1,800 sq ft", amount: 389 }, { description: "Every 2 weeks discount (15%)", amount: -58 }, { description: "Inside oven", amount: 35 }],
    perVisit: 366, oneTime: 424, minutes: 419, note: "Pets (two cats) — we'll keep doors closed.", acceptUrl: "https://example.com/q/abc", tolerancePct: 10,
  };
  it("writes a valid one-page PDF with the serif font, logo and laser note", () => {
    const pdf = str(quotePdf(q));
    expect(pdf.startsWith("%PDF-1.")).toBe(true);
    checkXref(pdf);
    expect(pdf).toContain("/Times-Bold");
    expect(pdf).toContain("/Count 1");
    expect(pdf).toContain("(PRECISION CLEANING)");
    expect(pdf).toContain("($366.00)");
    expect(pdf).toContain("laser measure");
    expect(pdf).toContain("(Zo\\353 Smith)");
  });
  it("runs onto more pages when the lines are long, still valid", () => {
    const many = { ...q, lines: Array.from({ length: 60 }, (_, i) => ({ description: `Add-on ${i}`, amount: 10 })) };
    const pdf = str(quotePdf(many));
    checkXref(pdf);
    expect(pdf).toMatch(/\/Count [2-9]/);
    expect(pdf).toContain("\\(continued\\)");
  });
  it("names the file safely", () => {
    expect(quotePdfName("Q-1001")).toBe("KSPC-quote-Q-1001.pdf");
    expect(quotePdfName("a/b c")).toBe("KSPC-quote-a-b-c.pdf");
  });
});
