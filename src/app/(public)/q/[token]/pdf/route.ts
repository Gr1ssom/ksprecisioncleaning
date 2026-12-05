import { baseUrl } from "@/lib/email";
import { getQuoteRules, loadQuoteByToken, pdfData } from "@/lib/quotes";
import { quotePdf, quotePdfName } from "@/lib/quotePdf";

export const dynamic = "force-dynamic";

/** The customer's quote as a PDF (the token is the key; drafts are never served). */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const q = await loadQuoteByToken(token);
  if (!q || q.status === "DRAFT") return new Response("Quote not found.", { status: 404 });
  const pdf = quotePdf(pdfData(q, await getQuoteRules(), q.status === "SENT" ? `${await baseUrl()}/q/${token}` : null));
  return new Response(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${quotePdfName(q.number)}"`,
      "Content-Length": String(pdf.byteLength),
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
