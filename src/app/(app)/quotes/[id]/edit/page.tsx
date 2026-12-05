import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { canSeeQuote, loadQuote } from "@/lib/quotes";
import { QuoteCalculator } from "../../QuoteCalculator";
import { calcProps } from "../../calcProps";

export const dynamic = "force-dynamic";

/** Change a draft quote (a sent one is fixed; make a new one instead). */
export default async function EditQuote({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const me = await requireUser("MANAGER");
  const { id } = await params;
  const sp = await searchParams;
  const q = await loadQuote(id);
  if (!q || !(await canSeeQuote(me, q))) notFound();
  if (q.status !== "DRAFT") redirect(`/quotes/${id}`);
  const props = await calcProps(me);
  return (
    <>
      <PageHeader title={`Edit quote ${q.number}`} />
      {sp.error && <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{sp.error.slice(0, 200)}</div>}
      <QuoteCalculator {...props} d={{
        id: q.id, clientId: q.clientId ?? undefined, locationId: q.locationId ?? undefined, requestId: q.requestId ?? undefined, prospectName: q.prospectName ?? undefined,
        prospectEmail: q.prospectEmail ?? undefined, prospectPhone: q.prospectPhone ?? undefined, address: q.address ?? undefined, serviceTypeId: q.serviceTypeId ?? undefined,
        frequency: q.frequency, bedrooms: q.bedrooms, fullBaths: q.fullBaths, halfBaths: q.halfBaths, sqft: q.sqft, sqftMeasured: q.sqftMeasured, addonIds: q.inputs.addonIds, note: q.note ?? undefined,
      }} />
    </>
  );
}
