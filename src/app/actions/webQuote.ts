"use server";
import { redirect } from "next/navigation";
import { admin, must } from "@/lib/supabase/server";
import { leads, notify } from "@/lib/notify";
import { getQuoteRules, quoteAddons } from "@/lib/quotes";
import { QUOTE_FREQUENCIES, cleanHome, priceQuote, quoteRange } from "@/lib/quote";

/** Web quote requests: at most this many per email or phone a day, and this many in all a day. */
const PER_CONTACT = 3, PER_DAY = 60;

/**
 * The public "Get a quote" page (no sign-in). Prices the home on the server with the owner's rules,
 * saves it as a draft quote marked WEB for a manager to check (ideally after the laser) and send,
 * and alerts managers. The visitor sees a price range, never a binding price.
 */
export async function requestWebQuote(form: FormData) {
  const back = (error: string) => redirect(`/get-quote?error=${encodeURIComponent(error)}`);
  const rules = await getQuoteRules();
  if (!rules.publicEnabled) redirect("/get-quote");
  if (String(form.get("website") ?? "")) redirect("/get-quote?thanks=1"); // a bot filled the hidden field
  const str = (k: string, max = 200) => String(form.get(k) ?? "").trim().slice(0, max) || null;
  const name = str("name", 120), email = str("email")?.toLowerCase() ?? null, phone = str("phone", 40), address = str("address", 300);
  if (!name) return back("Please enter your name.");
  if (!email && !phone) return back("Please enter a phone number or email so we can reach you.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return back("That email address doesn't look right.");
  if (phone && phone.replace(/\D/g, "").length < 10) return back("Please enter a 10-digit phone number.");
  if (!address) return back("Please enter the address of the home.");
  const home = cleanHome({ bedrooms: form.get("bedrooms"), fullBaths: form.get("fullBaths"), halfBaths: form.get("halfBaths"), sqft: form.get("sqft") });
  if (!home.ok) return back(home.error);
  const frequency = String(form.get("frequency") ?? "once");
  if (!QUOTE_FREQUENCIES.some((f) => f.value === frequency)) return back("Please pick how often you'd like us to come.");
  const sb = admin();
  const svc = must(await sb.from("ServiceType").select("id, name, quoteMultiplier").eq("id", String(form.get("serviceTypeId") ?? "")).eq("active", true).maybeSingle(), "service") as { id: string; name: string; quoteMultiplier: number } | null;
  if (!svc) return back("Please pick the kind of clean.");
  const ids = form.getAll("addonIds").map(String);
  const addons = (await quoteAddons()).filter((a) => ids.includes(a.id));

  // Flood guard: a few a day per person, and a ceiling for the whole site.
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const recent = must(await sb.from("Quote").select("prospectEmail, prospectPhone").eq("source", "WEB").gte("createdAt", since).limit(PER_DAY + 1), "recent quotes") as { prospectEmail: string | null; prospectPhone: string | null }[];
  const digits = (p: string | null) => (p ?? "").replace(/\D/g, "").slice(-10);
  const theirs = recent.filter((r) => (email && r.prospectEmail === email) || (phone && digits(r.prospectPhone) === digits(phone))).length;
  if (theirs >= PER_CONTACT) return back("We already have your request. We'll be in touch soon, or give us a call.");
  if (recent.length >= PER_DAY) return back("We're getting a lot of requests right now. Please call or email us instead.");

  const input = { ...home.value, multiplier: Number(svc.quoteMultiplier ?? 1), serviceName: svc.name, frequency, addons };
  const priced = priceQuote(input, rules);
  const range = quoteRange(input, rules);
  const note = str("note", 1000);
  const row = must(await sb.from("Quote").insert({
    source: "WEB", prospectName: name, prospectEmail: email, prospectPhone: phone, address, serviceTypeId: svc.id, frequency, ...home.value, sqftMeasured: false,
    inputs: { addonIds: addons.map((a) => a.id), multiplier: input.multiplier, serviceName: svc.name, rules: { hourlyRate: rules.hourlyRate, minimum: rules.minimum }, range },
    lines: priced.lines, perVisit: priced.perVisit, oneTime: priced.oneTime, minutes: priced.minutes,
    note: note ? `From the customer: ${note}` : null,
  }).select("id").single(), "save quote request") as { id: string };
  // Also on the Leads list, so every prospect is followed up in one place. Best effort.
  const lead = await sb.from("Lead").insert({
    name: name.slice(0, 160), contact: [phone, email].filter(Boolean).join(" · ") || null, area: address,
    service: svc.name, quote: priced.perVisit, source: "WEB_QUOTE", quoteId: row.id, status: "QUOTED",
    followUp: new Date().toISOString().slice(0, 10), notes: note ? `From the customer: ${note}` : null,
  });
  if (lead.error) console.error("Web quote lead:", lead.error.message);
  await notify(await leads("both"), {
    kind: "request", title: `New quote request: ${name}`,
    body: `${svc.name}, ${home.value.bedrooms} bed / ${home.value.fullBaths} bath, ${home.value.sqft.toLocaleString("en-US")} sq ft. Shown $${range.low}–$${range.high}. Check it and send.`,
    url: `/quotes/${row.id}`, dedupe: `web-quote:${row.id}`,
  });
  redirect(`/get-quote?thanks=1&low=${range.low}&high=${range.high}`);
}
