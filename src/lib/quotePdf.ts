/**
 * Quote PDF: the branded quote a customer gets (download, print or attach). Pure, like the invoice
 * PDF it shares a writer with (src/lib/invoicePdf.ts), so it is unit-tested.
 */
import { COMPANY, PAGE_H, PAGE_W, buildPdf, pdfText, textWidth, wrapText } from "./invoicePdf";
import { fmtDate, money } from "./format";
import { fmtDuration, frequencyLabel } from "./quote";

export type QuotePdfData = {
  number: string;
  createdAt: string; // YYYY-MM-DD
  validUntil: string | null;
  status: string;
  to: { name: string; contactName?: string | null; email?: string | null; phone?: string | null; address?: string | null };
  serviceName: string;
  frequency: string;
  home: { bedrooms: number; fullBaths: number; halfBaths: number; sqft: number; measured: boolean; measuredOn?: string | null };
  lines: { description: string; amount: number }[];
  perVisit: number;
  oneTime: number;
  minutes: number;
  note?: string | null;
  /** Where the customer accepts it online. */
  acceptUrl?: string | null;
  /** Percent a laser measurement may differ before the price is redone. */
  tolerancePct: number;
};

export const quotePdfName = (number: string) => `KSPC-quote-${String(number).replace(/[^A-Za-z0-9_-]+/g, "-") || "draft"}.pdf`;

const n = (v: number) => (Math.round(v * 100) / 100).toString();
const M = 54, RIGHT = PAGE_W - M, BOTTOM = 72;
// Times-Bold widths for the logo's "KS" (Adobe AFM), so it can be centred between its rules.
const KS_W = (778 + 556) / 1000;

/** The quote as PDF bytes: logo, who it is for, the price, the home, the lines and the terms. */
export function quotePdf(q: QuotePdfData): Uint8Array<ArrayBuffer> {
  const pages: string[][] = [];
  let ops: string[] = [];
  let y = 0;
  const text = (s: string, x: number, yy: number, size: number, font: "F1" | "F2" | "F3" = "F1", gray = 0) =>
    ops.push(`BT ${n(gray)} g /${font} ${n(size)} Tf ${n(x)} ${n(yy)} Td ${pdfText(s)} Tj ET`);
  const textRight = (s: string, xr: number, yy: number, size: number, bold = false, gray = 0) =>
    text(s, xr - textWidth(s, size, bold), yy, size, bold ? "F2" : "F1", gray);
  /** Wide-tracked caps, like the logo's PRECISION CLEANING (Tc = extra space per character). */
  const tracked = (s: string, x: number, yy: number, size: number, track: number, gray = 0) =>
    ops.push(`BT ${n(gray)} g /F2 ${n(size)} Tf ${n(track)} Tc ${n(x)} ${n(yy)} Td ${pdfText(s)} Tj 0 Tc ET`);
  const trackedWidth = (s: string, size: number, track: number) => textWidth(s, size, true) + track * (Array.from(s).length - 1);
  const rule = (yy: number, gray = 0.8, w = 0.75, x0 = M, x1 = RIGHT) => ops.push(`${n(gray)} G ${n(w)} w ${n(x0)} ${n(yy)} m ${n(x1)} ${n(yy)} l S`);
  const box = (x: number, yy: number, w: number, h: number, fill: number) => ops.push(`${n(fill)} g ${n(x)} ${n(yy)} ${n(w)} ${n(h)} re f`);
  const label = (s: string, x: number, yy: number) => tracked(s.toUpperCase(), x, yy, 7.5, 1.2, 0.42);
  const newPage = (continued: boolean) => {
    ops = [];
    pages.push(ops);
    y = PAGE_H - M;
    if (continued) {
      text(COMPANY, M, y - 10, 10, "F2");
      textRight(`Quote ${q.number} (continued)`, RIGHT, y - 10, 10, false, 0.35);
      y -= 40;
    }
  };
  const ensure = (h: number) => { if (y - h < BOTTOM) newPage(true); };

  // ---- header: the logo lockup (rules either side of a serif KS, PRECISION CLEANING under it)
  newPage(false);
  const logoW = 190, ksSize = 34, ksW = KS_W * ksSize, cx = M + logoW / 2;
  const ruleY = y - 16;
  ops.push(`0 g ${n(M)} ${n(ruleY)} ${n(cx - ksW / 2 - 10 - M)} 2 re f`);
  ops.push(`0 g ${n(cx + ksW / 2 + 10)} ${n(ruleY)} ${n(M + logoW - (cx + ksW / 2 + 10))} 2 re f`);
  text("KS", cx - ksW / 2, y - 28, ksSize, "F3");
  const pcTrack = 2.6, pcSize = 9.5;
  tracked("PRECISION CLEANING", cx - trackedWidth("PRECISION CLEANING", pcSize, pcTrack) / 2, y - 44, pcSize, pcTrack);
  const rcTrack = 1.6;
  tracked("RESIDENTIAL | COMMERCIAL", cx - trackedWidth("RESIDENTIAL | COMMERCIAL", 6.5, rcTrack) / 2, y - 56, 6.5, rcTrack, 0.42);
  textRight("QUOTE", RIGHT, y - 14, 10, true, 0.42);
  textRight(q.number, RIGHT, y - 36, 20, true);
  y -= 72;
  rule(y, 0, 1.25);
  y -= 26;

  // ---- prepared for (left) and the facts (right)
  let ly = y;
  label("Prepared for", M, ly);
  ly -= 15;
  const who: { s: string; bold: boolean }[] = [{ s: q.to.name, bold: true }];
  if (q.to.contactName && q.to.contactName !== q.to.name) who.push({ s: q.to.contactName, bold: false });
  for (const l of (q.to.address ?? "").split(/\r?\n/)) if (l.trim()) who.push({ s: l.trim(), bold: false });
  if (q.to.email) who.push({ s: q.to.email, bold: false });
  if (q.to.phone) who.push({ s: q.to.phone, bold: false });
  for (const { s, bold } of who) for (const l of wrapText(s, 240, 10, bold)) { text(l, M, ly, 10, bold ? "F2" : "F1"); ly -= 13; }
  const facts: [string, string][] = [
    ["Date", fmtDate(q.createdAt)],
    ["Valid until", q.validUntil ? fmtDate(q.validUntil) : "-"],
    ["Service", q.serviceName],
    ["How often", frequencyLabel(q.frequency)],
  ];
  const FX = 330, FV = 410;
  let fy = y;
  for (const [k, v] of facts) {
    label(k, FX, fy);
    for (const [i, l] of wrapText(v, RIGHT - FV, 10, true).entries()) text(l, FV, fy - i * 12, 10, "F2");
    fy -= 20;
  }
  y = Math.min(ly, fy) - 14;

  // ---- the price, in a band
  const bandH = 74;
  box(M, y - bandH, RIGHT - M, bandH, 0.95);
  const once = q.frequency === "once";
  label(once ? "Price" : "Price per visit", M + 18, y - 20);
  const big = money(q.perVisit);
  text(big, M + 18, y - 52, 30, "F2");
  text(once ? "one-time clean" : frequencyLabel(q.frequency).toLowerCase(), M + 26 + textWidth(big, 30, true), y - 52, 10, "F1", 0.35);
  const RX = 360;
  if (!once && q.oneTime !== q.perVisit) {
    label("One-time price", RX, y - 20);
    text(money(q.oneTime), RX, y - 36, 12, "F2");
  }
  label("Time on site", RX, y - 50);
  text(`About ${fmtDuration(q.minutes)}`, RX, y - 64, 10, "F2");
  y -= bandH + 26;

  // ---- the home
  label("The home", M, y);
  y -= 16;
  const h = q.home;
  const cells: [string, string][] = [
    ["Bedrooms", String(h.bedrooms)], ["Full baths", String(h.fullBaths)], ["Half baths", String(h.halfBaths)], ["Square feet", h.sqft.toLocaleString("en-US")],
  ];
  const cw = (RIGHT - M) / cells.length;
  cells.forEach(([k, v], i) => {
    text(v, M + i * cw, y - 4, 16, "F2");
    text(k, M + i * cw, y - 18, 8.5, "F1", 0.4);
  });
  y -= 34;
  const sizeNote = h.measured
    ? `Square footage measured on site with a laser measure${h.measuredOn ? ` on ${fmtDate(h.measuredOn)}` : ""}.`
    : `Square footage is an estimate. We confirm it with a laser measure at the first visit; if it differs by more than ${q.tolerancePct}%, we send an updated price before the next visit.`;
  for (const l of wrapText(sizeNote, RIGHT - M, 9)) { text(l, M, y, 9, "F1", 0.3); y -= 12; }
  y -= 16;

  // ---- lines
  label("Description", M, y);
  textRight("AMOUNT", RIGHT, y, 7.5, true, 0.42);
  rule(y - 6, 0);
  y -= 21;
  for (const line of q.lines) {
    const desc = wrapText(line.description || "-", 380, 10);
    const lh = (desc.length - 1) * 13 + 21;
    ensure(lh);
    desc.forEach((d, i) => text(d, M, y - i * 13, 10));
    textRight(line.amount < 0 ? `-${money(-line.amount)}` : money(line.amount), RIGHT, y, 10);
    y -= lh;
    rule(y + 14);
  }
  ensure(36);
  y -= 6;
  textRight(once ? "Total" : "Total per visit", RIGHT - 110, y, 11, true);
  textRight(money(q.perVisit), RIGHT, y, 13, true);
  y -= 8;
  ops.push(`0 G 1 w ${n(RIGHT - 220)} ${n(y)} m ${n(RIGHT)} ${n(y)} l S`);
  y -= 28;

  // ---- note, how to accept, terms
  const para = (title: string, body: string, size = 9.5, gray = 0.15) => {
    const ls = wrapText(body, RIGHT - M, size);
    ensure(Math.min(16 + ls.length * (size + 3), 160));
    label(title, M, y);
    y -= 15;
    for (const l of ls) { ensure(size + 3); text(l, M, y, size, "F1", gray); y -= size + 3; }
    y -= 14;
  };
  if (q.note?.trim()) para("Note", q.note.trim(), 10);
  if (q.acceptUrl) para("To accept", `Accept or decline online at ${q.acceptUrl}, or reply to us by phone or email. We'll then set up your ${once ? "visit" : "first visit"}.`);
  para("Terms", [
    q.validUntil ? `This quote is valid until ${fmtDate(q.validUntil)}.` : "",
    "Prices are per visit and include our team's time, equipment and cleaning products.",
    "Add-ons are charged only on visits where they are done.",
    "Please let us know at least 24 hours before a visit if you need to change or skip it.",
  ].filter(Boolean).join(" "), 8.5, 0.35);

  // ---- footers
  pages.forEach((p, i) => {
    ops = p;
    rule(50, 0.8);
    text(`${COMPANY}  ·  Quote ${q.number}`, M, 36, 8, "F1", 0.45);
    textRight(`Page ${i + 1} of ${pages.length}`, RIGHT, 36, 8, false, 0.45);
  });
  return buildPdf(pages.map((p) => p.join("\n")), `Quote ${q.number}`, { serif: true });
}
