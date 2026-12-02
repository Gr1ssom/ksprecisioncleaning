import { admin, must } from "@/lib/supabase/server";
import type { Client, Invoice } from "@/lib/types";
import { loadPortal } from "@/lib/clientReports";
import { invoicePdf, invoicePdfName } from "@/lib/invoicePdf";

export const dynamic = "force-dynamic";

/**
 * A client's invoice as a PDF, from their portal link (no login). Only invoices loadPortal() lists for
 * that token (this client's sent and paid ones) can be downloaded.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string; id: string }> }) {
  const { token, id } = await params;
  const portal = await loadPortal(token);
  if (!portal || !portal.invoices.some((i) => i.id === id)) return new Response("Invoice not found.", { status: 404 });
  const inv = must(await admin().from("Invoice").select("*, client:Client(*)").eq("id", id).maybeSingle(), "invoice") as (Invoice & { client: Client }) | null;
  if (!inv || inv.client.portalToken !== token) return new Response("Invoice not found.", { status: 404 });
  const pdf = invoicePdf({ ...inv, total: Number(inv.total) });
  return new Response(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${invoicePdfName(inv.number)}"`,
      "Content-Length": String(pdf.byteLength),
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
