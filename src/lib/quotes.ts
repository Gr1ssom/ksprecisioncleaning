import "server-only";
import { admin, must } from "./supabase/server";
import { getSetting } from "./settings";
import { visibleClientIds } from "./access";
import { cleanQuoteRules, type QuoteRules } from "./quote";
import type { QuotePdfData } from "./quotePdf";
import type { Client, Location, Profile, Quote, QuoteAddon, ServiceType } from "./types";

/** The owner's quote settings over the defaults. */
export async function getQuoteRules(): Promise<QuoteRules> {
  return cleanQuoteRules(await getSetting<unknown>("quoteRules"));
}

export async function quoteAddons(activeOnly = true) {
  let q = admin().from("QuoteAddon").select("*").order("sortOrder").order("name");
  if (activeOnly) q = q.eq("active", true);
  return (must(await q, "add-ons") as QuoteAddon[]).map((a) => ({ ...a, price: Number(a.price) }));
}

export type QuoteRow = Quote & {
  client: Pick<Client, "name" | "contactName" | "email" | "phone" | "billingAddress"> | null;
  location: Pick<Location, "name" | "address" | "sqft" | "sqftMeasuredAt"> | null;
  serviceType: Pick<ServiceType, "name"> | null;
};

const SELECT = "*, client:Client(name, contactName, email, phone, billingAddress), location:Location(name, address, sqft, sqftMeasuredAt), serviceType:ServiceType(name)";
const norm = (q: QuoteRow): QuoteRow => ({ ...q, perVisit: Number(q.perVisit), oneTime: Number(q.oneTime), lines: (q.lines ?? []).map((l) => ({ ...l, amount: Number(l.amount) })) });

export async function loadQuote(id: string) {
  const q = must(await admin().from("Quote").select(SELECT).eq("id", id).maybeSingle(), "quote") as QuoteRow | null;
  return q && norm(q);
}
/** A quote by its customer link. The token is the only key (no sign-in). */
export async function loadQuoteByToken(token: string) {
  if (!/^[a-f0-9]{40,80}$/.test(token)) return null;
  const q = must(await admin().from("Quote").select(SELECT).eq("token", token).maybeSingle(), "quote") as QuoteRow | null;
  return q && norm(q);
}

/**
 * May this person see the quote? A client's quote: the client must be in their scope. A quote for
 * someone not yet a client: managers without a limit, and whoever made it.
 */
export async function canSeeQuote(me: Profile, q: Pick<Quote, "clientId" | "createdById">) {
  const ids = await visibleClientIds(me);
  if (!ids) return true;
  return q.clientId ? ids.includes(q.clientId) : q.createdById === me.id;
}

/** Who the quote is for, as shown on it. */
export const quoteTo = (q: QuoteRow) => ({
  name: q.client?.name ?? q.prospectName ?? "Customer",
  contactName: q.client?.contactName ?? null,
  email: q.client?.email ?? q.prospectEmail,
  phone: q.client?.phone ?? q.prospectPhone,
  address: q.location?.address ?? q.address ?? q.client?.billingAddress ?? null,
});

export function pdfData(q: QuoteRow, rules: QuoteRules, acceptUrl: string | null): QuotePdfData {
  return {
    number: q.number, createdAt: q.createdAt.slice(0, 10), validUntil: q.validUntil, status: q.status, to: quoteTo(q),
    serviceName: q.serviceType?.name ?? q.inputs.serviceName ?? "Cleaning", frequency: q.frequency,
    home: { bedrooms: q.bedrooms, fullBaths: q.fullBaths, halfBaths: q.halfBaths, sqft: q.sqft, measured: q.sqftMeasured, measuredOn: q.sqftMeasured ? q.location?.sqftMeasuredAt?.slice(0, 10) ?? null : null },
    lines: q.lines, perVisit: q.perVisit, oneTime: q.oneTime, minutes: q.minutes, note: q.note, acceptUrl, tolerancePct: rules.sqftTolerance,
  };
}

/** What the public "Get a quote" page may show: active services with their multiplier, active add-ons, the rules. */
export async function publicQuoteOptions() {
  const [rules, addons, services] = await Promise.all([
    getQuoteRules(),
    quoteAddons(),
    admin().from("ServiceType").select("id, name, quoteMultiplier").eq("active", true).order("sortOrder").order("name")
      .then((r) => (must(r, "services") as { id: string; name: string; quoteMultiplier: number }[]).map((t) => ({ id: t.id, name: t.name, multiplier: Number(t.quoteMultiplier ?? 1) }))),
  ]);
  return { rules, services, addons: addons.map((a) => ({ id: a.id, name: a.name, price: a.price, minutes: a.minutes })) };
}
