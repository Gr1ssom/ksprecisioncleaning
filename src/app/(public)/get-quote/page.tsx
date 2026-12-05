import type { Metadata } from "next";
import { CheckCircle2 } from "lucide-react";
import { publicQuoteOptions } from "@/lib/quotes";
import { GetQuoteForm } from "./GetQuoteForm";

export const dynamic = "force-dynamic";
// Unlike the token pages, this one is meant to be found and linked from the website.
export const metadata: Metadata = { title: "Get a quote · KS Precision Cleaning", robots: { index: true, follow: true } };

/** Anyone can price their home here and ask for a quote; it lands as a draft quote for a manager. */
export default async function GetQuote({ searchParams }: { searchParams: Promise<{ thanks?: string; low?: string; high?: string; error?: string }> }) {
  const sp = await searchParams;
  const { rules, services, addons } = await publicQuoteOptions();
  if (sp.thanks) {
    const low = Number(sp.low), high = Number(sp.high);
    return (
      <div className="card mx-auto max-w-lg text-center">
        <CheckCircle2 className="mx-auto h-10 w-10" />
        <h1 className="h1 mt-2">Thank you</h1>
        {low > 0 && high > 0 && <p className="mt-2">Your estimate: <b>${low}{high !== low ? ` – $${high}` : ""}</b>.</p>}
        <p className="muted mt-2">We&apos;ll be in touch soon to confirm the details and send your exact price.</p>
      </div>
    );
  }
  if (!rules.publicEnabled || services.length === 0) {
    return <div className="card text-center"><h1 className="h1">Get a quote</h1><p className="muted mt-2">Online quotes aren&apos;t available right now. Please call or email us.</p></div>;
  }
  return (
    <>
      <div className="eyebrow">Residential | Commercial</div>
      <h1 className="h1 mt-1">Get a quote</h1>
      <p className="muted mt-1">Tell us about your home and see your price range right away.</p>
      {sp.error && <div className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{sp.error.slice(0, 200)}</div>}
      <div className="mt-5"><GetQuoteForm rules={rules} services={services} addons={addons} /></div>
    </>
  );
}
