import { admin, must } from "@/lib/supabase/server";
import type { Client, Invoice } from "@/lib/types";
import { requireUser } from "@/lib/auth";
import { canOpenClient } from "@/lib/access";
import { invoicePdf, invoicePdfName } from "@/lib/invoicePdf";

export const dynamic = "force-dynamic";

/** The invoice as a PDF download. Same access as the invoice page: managers and up, within their client scope. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await requireUser("MANAGER");
  const { id } = await params;
  const inv = must(await admin().from("Invoice").select("*, client:Client(*)").eq("id", id).maybeSingle(), "invoice") as (Invoice & { client: Client }) | null;
  if (!inv || !(await canOpenClient(me, inv.clientId))) return new Response("Invoice not found.", { status: 404 });
  const pdf = invoicePdf({ ...inv, total: Number(inv.total) });
  return new Response(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${invoicePdfName(inv.number)}"`,
      "Content-Length": String(pdf.byteLength),
      "Cache-Control": "private, no-store",
    },
  });
}
