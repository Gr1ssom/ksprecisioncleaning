/**
 * Invoice PDF, written by hand: no PDF library. Pure (no database, no Node APIs), so it is unit-tested.
 * Uses the standard 14 fonts (Helvetica, Helvetica-Bold) with WinAnsiEncoding, on US Letter pages.
 * Every byte of the file is written as one char code 0–255, so string offsets are byte offsets.
 */
import { fmtDate, localDate, money } from "./format";

// ---------------------------------------------------------------- low-level writer

/** Unicode characters WinAnsiEncoding has outside Latin-1 (0x80–0x9F). */
const WIN_ANSI_EXTRA: Record<string, number> = {
  "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87, "ˆ": 0x88, "‰": 0x89, "Š": 0x8a,
  "‹": 0x8b, "Œ": 0x8c, "Ž": 0x8e, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97,
  "˜": 0x98, "™": 0x99, "š": 0x9a, "›": 0x9b, "œ": 0x9c, "ž": 0x9e, "Ÿ": 0x9f,
};

/** One character as a WinAnsi byte. Accented letters it lacks lose the accent; anything else is "?". */
function winAnsiByte(ch: string): number {
  const c = ch.codePointAt(0)!;
  if (c === 0x09 || c === 0x0a || c === 0x0d) return 0x20;
  if (c >= 0x20 && c <= 0x7e) return c;
  if (c >= 0xa0 && c <= 0xff) return c; // WinAnsi matches Latin-1 here
  if (WIN_ANSI_EXTRA[ch] !== undefined) return WIN_ANSI_EXTRA[ch];
  if (c === 0x2212) return 0x2d; // minus sign
  if (c === 0x2009 || c === 0x202f || c === 0x00a0) return 0x20; // thin / narrow spaces
  const base = ch.normalize("NFKD").replace(/[̀-ͯ]/g, "");
  if (base.length === 1 && base !== ch) return winAnsiByte(base);
  return 0x3f; // "?"
}

/** Text as WinAnsi bytes (char codes 0–255). */
export const toWinAnsi = (s: string) => Array.from(s, winAnsiByte);

/** A PDF literal string: ( ) \ escaped, bytes above 126 as octal, so the content stays plain ASCII. */
export function pdfText(s: string): string {
  let out = "(";
  for (const b of toWinAnsi(s)) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) out += "\\" + String.fromCharCode(b);
    else if (b < 0x20 || b > 0x7e) out += "\\" + b.toString(8).padStart(3, "0");
    else out += String.fromCharCode(b);
  }
  return out + ")";
}

// Glyph widths (1/1000 em) for codes 32–126, from the Adobe AFM files.
const HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const HELV_BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];

/** Width of a string in points. Characters outside ASCII are measured as their base letter (or 556). */
export function textWidth(s: string, size: number, bold = false): number {
  const table = bold ? HELV_BOLD : HELV;
  let w = 0;
  for (const ch of s) {
    let b = winAnsiByte(ch);
    if (b > 0x7e) {
      const base = ch.normalize("NFKD").replace(/[̀-ͯ]/g, "");
      b = base.length === 1 ? winAnsiByte(base) : 0;
    }
    w += b >= 0x20 && b <= 0x7e ? table[b - 0x20] : 556;
  }
  return (w * size) / 1000;
}

/** Split text into lines no wider than `width`: at spaces, and inside words that are too long alone. */
export function wrapText(s: string, width: number, size: number, bold = false): string[] {
  const out: string[] = [];
  for (const para of s.replace(/\r\n?/g, "\n").split("\n")) {
    const words = para.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
    let line = "";
    for (let word of words) {
      const next = line ? `${line} ${word}` : word;
      if (textWidth(next, size, bold) <= width) { line = next; continue; }
      if (line) out.push(line);
      line = "";
      while (textWidth(word, size, bold) > width) {
        let cut = 1;
        const chars = Array.from(word);
        while (cut < chars.length && textWidth(chars.slice(0, cut + 1).join(""), size, bold) <= width) cut++;
        out.push(chars.slice(0, cut).join(""));
        word = chars.slice(cut).join("");
      }
      line = word;
    }
    out.push(line);
  }
  // Drop blank lines at the end (a trailing newline), but keep at least one line.
  while (out.length > 1 && out[out.length - 1] === "") out.pop();
  return out;
}

/** Page size: US Letter, in points. */
export const PAGE_W = 612;
export const PAGE_H = 792;

/**
 * Assemble a PDF from one content stream per page (F1 = Helvetica, F2 = Helvetica-Bold).
 * Content streams must be ASCII (use pdfText for strings). Returns the file's bytes.
 */
export function buildPdf(pages: string[], title = "", opts: { serif?: boolean } = {}): Uint8Array<ArrayBuffer> {
  const objs: string[] = []; // objs[i] is object number i + 1
  const pageIds = pages.map((_, i) => 5 + i * 2);
  // F3 = Times-Bold (the serif "KS" of the logo), only when asked for: it goes after the pages.
  const serifId = 5 + pages.length * 2;
  const fonts = `/F1 3 0 R /F2 4 0 R${opts.serif ? ` /F3 ${serifId} 0 R` : ""}`;
  objs.push("<< /Type /Catalog /Pages 2 0 R >>");
  objs.push(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`);
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  for (const [i, content] of pages.entries()) {
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << ${fonts} >> >> /Contents ${pageIds[i] + 1} 0 R >>`);
    objs.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  }
  if (opts.serif) objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold /Encoding /WinAnsiEncoding >>");
  objs.push(`<< /Title ${pdfText(title)} /Producer (KS Precision Cleaning) >>`);
  const infoId = objs.length;

  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"; // binary comment: tells tools the file is binary
  const offsets: number[] = [];
  objs.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}

// ---------------------------------------------------------------- invoice layout

export type InvoicePdfData = {
  number: string;
  issueDate: string;
  dueDate: string;
  status: "DRAFT" | "SENT" | "PAID" | "VOID" | string;
  paidAt?: string | null;
  memo?: string | null;
  total: number;
  lines: { description: string; quantity: number; unitPrice: number }[];
  client: { name: string; contactName?: string | null; email?: string | null; phone?: string | null; billingAddress?: string | null };
};

export const COMPANY = "KS Precision Cleaning LLC";

/** "KSPC-invoice-1042.pdf" (anything but letters, digits, - and _ in the number becomes -). */
export const invoicePdfName = (number: string) => `KSPC-invoice-${String(number).replace(/[^A-Za-z0-9_-]+/g, "-") || "draft"}.pdf`;

const qty = (q: number) => Number(q).toLocaleString("en-US", { maximumFractionDigits: 2 });
const n = (v: number) => (Math.round(v * 100) / 100).toString();

const M = 54; // side margins
const RIGHT = PAGE_W - M;
const BOTTOM = 72; // keep clear for the footer
const COL_QTY = 392, COL_PRICE = 474, COL_AMT = RIGHT; // right edges of the number columns
const DESC_W = 300;

/** One invoice as PDF bytes. Long descriptions wrap; many lines carry on over more pages. */
export function invoicePdf(inv: InvoicePdfData): Uint8Array<ArrayBuffer> {
  const pages: string[][] = [];
  let ops: string[] = [];
  let y = 0;

  const text = (s: string, x: number, yy: number, size: number, bold = false, gray = 0) =>
    ops.push(`BT ${n(gray)} g /${bold ? "F2" : "F1"} ${n(size)} Tf ${n(x)} ${n(yy)} Td ${pdfText(s)} Tj ET`);
  const textRight = (s: string, xr: number, yy: number, size: number, bold = false, gray = 0) =>
    text(s, xr - textWidth(s, size, bold), yy, size, bold, gray);
  const rule = (yy: number, gray = 0.8, w = 0.75) => ops.push(`${n(gray)} G ${n(w)} w ${M} ${n(yy)} m ${RIGHT} ${n(yy)} l S`);

  const tableHeader = () => {
    text("DESCRIPTION", M, y, 8, true, 0.35);
    textRight("QTY", COL_QTY, y, 8, true, 0.35);
    textRight("UNIT PRICE", COL_PRICE, y, 8, true, 0.35);
    textRight("AMOUNT", COL_AMT, y, 8, true, 0.35);
    rule(y - 6, 0);
    y -= 21;
  };
  const newPage = (continued: boolean) => {
    ops = [];
    pages.push(ops);
    y = PAGE_H - M;
    if (continued) {
      text(COMPANY, M, y - 10, 10, true);
      textRight(`Invoice ${inv.number} (continued)`, RIGHT, y - 10, 10, false, 0.35);
      y -= 40;
    }
  };
  const ensure = (h: number, header: boolean) => {
    if (y - h >= BOTTOM) return;
    newPage(true);
    if (header) tableHeader();
  };

  // ---- first page: heading, status, dates, bill to
  newPage(false);
  text(COMPANY, M, y - 18, 20, true);
  text("RESIDENTIAL | COMMERCIAL", M, y - 34, 8, false, 0.4);
  textRight("INVOICE", RIGHT, y - 16, 10, true, 0.4);
  textRight(String(inv.number), RIGHT, y - 36, 18, true);
  y -= 52;
  rule(y, 0, 1.25);
  y -= 30;

  const status = String(inv.status).toUpperCase();
  if (status === "VOID" || status === "PAID") {
    // A stamp so a void or paid invoice can't be mistaken for one that is due.
    const [r, g, b] = status === "VOID" ? [0.8, 0.1, 0.1] : [0.05, 0.5, 0.25];
    const label = status;
    const w = textWidth(label, 22, true) + 24;
    const x = RIGHT - w;
    ops.push(`${r} ${g} ${b} RG 2 w ${n(x)} ${n(y - 14)} ${n(w)} 32 re S`);
    ops.push(`BT ${r} ${g} ${b} rg /F2 22 Tf ${n(x + 12)} ${n(y - 6)} Td ${pdfText(label)} Tj ET`);
    const note = status === "VOID" ? "This invoice is void. Nothing is owed on it." : inv.paidAt ? `Paid ${fmtDate(localDate(inv.paidAt))}. Thank you.` : "Paid. Thank you.";
    textRight(note, RIGHT, y - 28, 9, false, 0.3);
  } else {
    textRight(status === "DRAFT" ? "Draft" : status === "SENT" ? "Due" : status, RIGHT, y + 4, 9, true, 0.4);
    textRight(money(inv.total), RIGHT, y - 14, 16, true);
  }

  // Bill to (left) and dates (middle)
  let by = y + 4;
  text("BILL TO", M, by, 8, true, 0.4);
  by -= 16;
  const billLines: { s: string; bold: boolean }[] = [{ s: inv.client.name, bold: true }];
  if (inv.client.contactName && inv.client.contactName !== inv.client.name) billLines.push({ s: inv.client.contactName, bold: false });
  for (const l of (inv.client.billingAddress ?? "").split(/\r?\n/)) if (l.trim()) billLines.push({ s: l.trim(), bold: false });
  if (inv.client.email) billLines.push({ s: inv.client.email, bold: false });
  if (inv.client.phone) billLines.push({ s: inv.client.phone, bold: false });
  for (const { s, bold } of billLines) {
    for (const l of wrapText(s, 210, 10, bold)) { text(l, M, by, 10, bold); by -= 13; }
  }
  let dy = y + 4;
  const DX = 290;
  for (const [label, value] of [["ISSUED", fmtDate(inv.issueDate)], ["DUE", fmtDate(inv.dueDate)]] as const) {
    text(label, DX, dy, 8, true, 0.4);
    text(value, DX, dy - 14, 10);
    dy -= 34;
  }
  y = Math.min(by, dy, y - 40) - 24;

  // ---- lines
  tableHeader();
  if (!inv.lines.length) {
    text("No lines.", M, y, 10, false, 0.4);
    y -= 18;
  }
  for (const line of inv.lines) {
    const desc = wrapText(line.description || "-", DESC_W, 10);
    // Last baseline, 7pt to the row's rule, 14pt to the next baseline: even space around each rule.
    const h = (desc.length - 1) * 13 + 21;
    ensure(h, true);
    desc.forEach((d, i) => text(d, M, y - i * 13, 10));
    textRight(qty(line.quantity), COL_QTY, y, 10);
    textRight(money(line.unitPrice), COL_PRICE, y, 10);
    textRight(money(Number(line.quantity) * Number(line.unitPrice)), COL_AMT, y, 10);
    y -= h;
    rule(y + 14);
  }

  // ---- total
  ensure(40, false);
  y -= 8;
  textRight("Total", COL_PRICE, y, 11, true);
  textRight(money(inv.total), COL_AMT, y, 13, true);
  y -= 8;
  ops.push(`0 G 1 w ${COL_QTY} ${n(y)} m ${RIGHT} ${n(y)} l S`);
  y -= 30;

  // ---- memo
  if (inv.memo?.trim()) {
    const memo = wrapText(inv.memo.trim(), RIGHT - M, 10);
    ensure(Math.min(15 + memo.length * 13, 200), false); // keep a short memo together
    text("MEMO", M, y, 8, true, 0.4);
    y -= 15;
    for (const l of memo) {
      ensure(13, false);
      text(l, M, y, 10, false, 0.15);
      y -= 13;
    }
  }

  // ---- footers, now that the page count is known
  pages.forEach((p, i) => {
    ops = p;
    rule(50, 0.8);
    text(`${COMPANY}  ·  Invoice ${inv.number}`, M, 36, 8, false, 0.45);
    textRight(`Page ${i + 1} of ${pages.length}`, RIGHT, 36, 8, false, 0.45);
  });

  return buildPdf(pages.map((p) => p.join("\n")), `Invoice ${inv.number}`);
}
