import { requireUser } from "@/lib/auth";
import { baseUrl } from "@/lib/email";
import { canSeeQuote, getQuoteRules, loadQuote, pdfData } from "@/lib/quotes";
import { quotePdf, quotePdfName } from "@/lib/quotePdf";

export const dynamic = "force-dynamic";

/** The quote as a PDF (managers, within their client scope). ?view=1 opens it in the browser instead of downloading. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await requireUser("MANAGER");
  const { id } = await params;
  const q = await loadQuote(id);
  if (!q || !(await canSeeQuote(me, q))) return new Response("Quote not found.", { status: 404 });
  const pdf = quotePdf(pdfData(q, await getQuoteRules(), `${await baseUrl()}/q/${q.token}`));
  const inline = new URL(req.url).searchParams.has("view");
  return new Response(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${quotePdfName(q.number)}"`,
      "Content-Length": String(pdf.byteLength),
      "Cache-Control": "private, no-store",
    },
  });
}
