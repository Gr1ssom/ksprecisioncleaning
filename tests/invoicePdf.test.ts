import { describe, expect, it } from "vitest";
import { buildPdf, invoicePdf, invoicePdfName, pdfText, textWidth, toWinAnsi, wrapText, type InvoicePdfData } from "../src/lib/invoicePdf";

const str = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join("");

/** Check the xref table: every in-use entry points exactly at "N 0 obj". */
function checkXref(pdf: string) {
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(pdf)![1]);
  expect(pdf.slice(start, start + 4)).toBe("xref");
  const [, first, count] = /^xref\n(\d+) (\d+)\n/.exec(pdf.slice(start))!.map(Number);
  expect(first).toBe(0);
  const head = /^xref\n\d+ \d+\n/.exec(pdf.slice(start))![0].length;
  for (let i = 1; i < count; i++) {
    const entry = pdf.slice(start + head + i * 20, start + head + (i + 1) * 20);
    expect(entry).toMatch(/^\d{10} 00000 n \n$/);
    const off = Number(entry.slice(0, 10));
    expect(pdf.slice(off, off + `${i} 0 obj`.length)).toBe(`${i} 0 obj`);
  }
  expect(pdf).toContain(`/Size ${count}`);
  return count;
}

const base: InvoicePdfData = {
  number: "1042", issueDate: "2026-11-01", dueDate: "2026-12-01", status: "SENT", total: 330, memo: "Thanks (again) for your business \\ see you soon.",
  lines: [{ description: "Standard clean · Main office", quantity: 2, unitPrice: 150 }, { description: "Deep clean — kitchen", quantity: 1, unitPrice: 30 }],
  client: { name: "Café Olé", contactName: "Zoë Smith", email: "ap@example.com", phone: null, billingAddress: "12 Main St\nSpringfield, MO 65801" },
};

describe("pdf strings", () => {
  it("escapes ( ) and backslash", () => {
    expect(pdfText("a(b)c\\d")).toBe("(a\\(b\\)c\\\\d)");
  });
  it("writes non-ASCII as WinAnsi octal and replaces what it can't encode", () => {
    expect(pdfText("é")).toBe("(\\351)");
    expect(pdfText("—’€")).toBe("(\\227\\222\\200)");
    expect(pdfText("ő")).toBe("(o)"); // accent WinAnsi lacks: base letter
    expect(pdfText("日😀")).toBe("(??)");
    expect(pdfText("a\tb\nc")).toBe("(a b c)");
    expect(toWinAnsi("Aé")).toEqual([65, 233]);
  });
});

describe("text layout", () => {
  it("measures Helvetica widths", () => {
    expect(textWidth("A", 10)).toBeCloseTo(6.67);
    expect(textWidth("i", 1000, true)).toBe(278);
  });
  it("wraps at spaces and inside overlong words", () => {
    const lines = wrapText("one two three four five six seven", 60, 10);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(textWidth(l, 10)).toBeLessThanOrEqual(60);
    expect(lines.join(" ")).toBe("one two three four five six seven");
    const long = wrapText("x".repeat(200), 50, 10);
    expect(long.join("")).toBe("x".repeat(200));
    expect(wrapText("a\nb", 500, 10)).toEqual(["a", "b"]);
  });
});

describe("buildPdf", () => {
  it("is a well-formed file with correct xref offsets", () => {
    const pdf = str(buildPdf(["BT /F1 12 Tf 72 720 Td (Hello) Tj ET", "BT /F2 12 Tf 72 720 Td (Two) Tj ET"], "Test"));
    expect(pdf.startsWith("%PDF-1.4\n")).toBe(true);
    expect(pdf.endsWith("%%EOF\n")).toBe(true);
    expect(checkXref(pdf)).toBe(10); // free entry + catalog, pages, 2 fonts, 2×(page + content), info
    expect(pdf).toContain("/Count 2");
    expect(pdf).toContain("<< /Length 36 >>");
  });
});

describe("invoicePdf", () => {
  it("renders the invoice with its details", () => {
    const pdf = str(invoicePdf(base));
    checkXref(pdf);
    expect(pdf).toContain("(KS Precision Cleaning LLC)");
    expect(pdf).toContain("(1042)");
    expect(pdf).toContain("(Caf\\351 Ol\\351)");
    expect(pdf).toContain("($330.00)");
    expect(pdf).toContain("(Nov 1, 2026)");
    expect(pdf).toContain("(Dec 1, 2026)");
    expect(pdf).toContain("\\(again\\)");
    expect(pdf).not.toContain("(VOID)");
  });
  it("marks void and paid invoices", () => {
    expect(str(invoicePdf({ ...base, status: "VOID" }))).toContain("(VOID)");
    const paid = str(invoicePdf({ ...base, status: "PAID", paidAt: "2026-11-20T15:00:00Z" }));
    expect(paid).toContain("(PAID)");
    expect(paid).toContain("(Paid Nov 20, 2026. Thank you.)");
  });
  it("carries many lines over several pages", () => {
    const lines = Array.from({ length: 90 }, (_, i) => ({ description: `Visit ${i + 1}: standard clean of the whole building including restrooms, kitchen and lobby`, quantity: 1, unitPrice: 100 }));
    const pdf = str(invoicePdf({ ...base, lines, total: 9000 }));
    const pages = (pdf.match(/\/Type \/Page /g) ?? []).length;
    expect(pages).toBeGreaterThan(2);
    expect(pdf).toContain(`/Count ${pages}`);
    expect(pdf).toContain(`(Page ${pages} of ${pages})`);
    expect(pdf).toContain("(Invoice 1042 \\(continued\\))");
    checkXref(pdf);
  });
  it("names the file safely", () => {
    expect(invoicePdfName("1042")).toBe("KSPC-invoice-1042.pdf");
    expect(invoicePdfName('10/42 "x"')).toBe("KSPC-invoice-10-42-x-.pdf");
  });
});
