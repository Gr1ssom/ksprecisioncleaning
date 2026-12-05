import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { admin, must } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui";
import { canOpenClient } from "@/lib/access";
import { loadQuote, canSeeQuote } from "@/lib/quotes";
import { QuoteCalculator, type CalcDefaults } from "../QuoteCalculator";
import { calcProps } from "../calcProps";

export const dynamic = "force-dynamic";

/** New quote. Opened plain, from a client request (?requestId), a location (?clientId&locationId) or to redo a quote (?from). */
export default async function NewQuote({ searchParams }: { searchParams: Promise<{ leadId?: string; requestId?: string; clientId?: string; locationId?: string; from?: string; error?: string }> }) {
  const me = await requireUser("MANAGER");
  const sp = await searchParams;
  const props = await calcProps(me);
  let d: CalcDefaults = {};
  if (sp.from) {
    const q = await loadQuote(sp.from);
    if (q && (await canSeeQuote(me, q))) {
      d = { clientId: q.clientId ?? undefined, locationId: q.locationId ?? undefined, prospectName: q.prospectName ?? undefined, prospectEmail: q.prospectEmail ?? undefined,
        prospectPhone: q.prospectPhone ?? undefined, address: q.address ?? undefined, serviceTypeId: q.serviceTypeId ?? undefined, frequency: q.frequency,
        bedrooms: q.bedrooms, fullBaths: q.fullBaths, halfBaths: q.halfBaths, addonIds: q.inputs.addonIds, note: q.note ?? undefined, requestId: q.requestId ?? undefined };
      // Redoing a quote after the laser: start from the measured size.
      const l = q.locationId ? props.locations.find((x) => x.id === q.locationId) : null;
      d.sqft = l?.sqftMeasuredAt && l.sqft ? l.sqft : q.sqft;
      d.sqftMeasured = !!(l?.sqftMeasuredAt && l.sqft);
    }
  } else if (sp.requestId) {
    const r = must(await admin().from("ClientRequest").select("clientId, locationId, serviceTypeId, repeat").eq("id", sp.requestId).maybeSingle(), "request") as { clientId: string; locationId: string | null; serviceTypeId: string | null; repeat: string } | null;
    if (r && (await canOpenClient(me, r.clientId))) d = { requestId: sp.requestId, clientId: r.clientId, locationId: r.locationId ?? undefined, serviceTypeId: r.serviceTypeId ?? undefined, frequency: r.repeat === "md" ? "m" : r.repeat };
  } else if (sp.leadId) {
    // A lead from the Leads list: start a prospect quote with their name and contact.
    const l = must(await admin().from("Lead").select("name, contact, area, clientId").eq("id", sp.leadId).maybeSingle(), "lead") as { name: string; contact: string | null; area: string | null; clientId: string | null } | null;
    if (l && l.clientId && (await canOpenClient(me, l.clientId))) d = { clientId: l.clientId };
    else if (l) {
      const parts = (l.contact ?? "").split(/[·,;]/).map((x) => x.trim());
      d = { prospectName: l.name, prospectEmail: parts.find((x) => x.includes("@")), prospectPhone: parts.find((x) => /\d{3}.*\d{4}/.test(x) && !x.includes("@")), address: l.area ?? undefined };
    }
  } else if (sp.clientId && (await canOpenClient(me, sp.clientId))) {
    d = { clientId: sp.clientId, locationId: sp.locationId };
  }
  return (
    <>
      <PageHeader title="New quote" subtitle="Price a clean from the home's size, the kind of clean and how often."
        action={<Link href="/quotes/settings" className="btn-secondary">Prices and add-ons</Link>} />
      {sp.error && <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{sp.error.slice(0, 200)}</div>}
      <QuoteCalculator {...props} d={d} />
    </>
  );
}
