"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { audit, diff } from "@/lib/audit";
import { canOpenClient, locationManageable } from "@/lib/access";
import { leads, leadsForClient, notify } from "@/lib/notify";
import { baseUrl, emailConfigured, linkEmail, sendEmail } from "@/lib/email";
import { setSettings } from "@/lib/settings";
import { addDays } from "@/lib/series";
import { fmtDate, money, today } from "@/lib/format";
import { priceAction } from "@/lib/clientRequestRules";
import { canSeeQuote, getQuoteRules, loadQuote, loadQuoteByToken, quoteAddons, quoteTo, type QuoteRow } from "@/lib/quotes";
import { QUOTE_FREQUENCIES, cleanHome, cleanQuoteRules, frequencyLabel, priceQuote, quoteState } from "@/lib/quote";
import type { Profile } from "@/lib/types";

const s = (f: FormData, k: string) => (String(f.get(k) ?? "").trim() || null);
const go = (path: string, error?: string) => { revalidatePath("/", "layout"); redirect(error ? `${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(error)}` : path); };

async function mine(me: Profile, id: string) {
  const q = await loadQuote(id);
  if (!q || !(await canSeeQuote(me, q))) go("/quotes", "That quote doesn't exist or is outside the clients you manage.");
  return q!;
}

/** Save the home's size on a location (from a quote, or the location page). `laser` marks it measured on site. */
async function writeHomeSize(me: Profile, locationId: string, h: { bedrooms: number; fullBaths: number; halfBaths: number; sqft: number }, laser: boolean, force: boolean) {
  const sb = admin();
  const prev = must(await sb.from("Location").select("name, bedrooms, fullBaths, halfBaths, sqft, sqftMeasuredAt").eq("id", locationId).single(), "location") as { name: string; bedrooms: number | null; fullBaths: number | null; halfBaths: number | null; sqft: number | null; sqftMeasuredAt: string | null };
  // From a quote (not forced): fill in a location's size only when it has none or it was just
  // measured, so an estimate never overwrites a laser measurement. A typed change of square footage
  // without the laser clears the old measurement.
  if (!force && !laser && prev.sqft != null) return;
  const stamp = laser ? { sqftMeasuredAt: new Date().toISOString(), sqftMeasuredById: me.id } : prev.sqft !== h.sqft ? { sqftMeasuredAt: null, sqftMeasuredById: null } : {};
  const next = { ...h, ...stamp };
  must(await sb.from("Location").update(next).eq("id", locationId), "save home size");
  await audit(me, "location.update", "Location", locationId, `${prev.name}: home size ${h.bedrooms} bed, ${h.fullBaths} bath, ${h.halfBaths} half, ${h.sqft} sq ft${laser ? " (laser-measured)" : ""}`, diff(prev, next));
}

// ---------- Quotes ----------
/** Price and save a quote (new, or a draft being changed). The price is worked out again here. */
export async function saveQuote(form: FormData) {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const id = s(form, "id");
  const back = id ? `/quotes/${id}/edit` : `/quotes/new`;
  const clientId = s(form, "clientId");
  const locationId = clientId ? s(form, "locationId") : null;
  const requestId = s(form, "requestId");
  const prospectName = clientId ? null : s(form, "prospectName");
  if (!clientId && !prospectName) return go(back, "Pick a client, or type the name of the person the quote is for.");
  if (clientId && !(await canOpenClient(me, clientId))) return go(back, "That client is outside the ones you manage.");
  if (locationId) {
    const loc = must(await sb.from("Location").select("clientId").eq("id", locationId).single(), "location") as { clientId: string | null };
    if (loc.clientId !== clientId || !(await locationManageable(me, locationId))) return go(back, "Pick one of that client's locations.");
  }
  const home = cleanHome({ bedrooms: form.get("bedrooms"), fullBaths: form.get("fullBaths"), halfBaths: form.get("halfBaths"), sqft: form.get("sqft") });
  if (!home.ok) return go(back, home.error);
  const frequency = String(form.get("frequency") ?? "once");
  if (!QUOTE_FREQUENCIES.some((f) => f.value === frequency)) return go(back, "Pick how often the clean repeats.");
  const serviceTypeId = s(form, "serviceTypeId");
  const svc = serviceTypeId ? must(await sb.from("ServiceType").select("name, quoteMultiplier").eq("id", serviceTypeId).maybeSingle(), "service") as { name: string; quoteMultiplier: number } | null : null;
  if (!svc) return go(back, "Pick the kind of clean.");
  const addonIds = form.getAll("addonIds").map(String);
  const addons = (await quoteAddons(false)).filter((a) => addonIds.includes(a.id));
  const rules = await getQuoteRules();
  const laser = form.get("sqftMeasured") === "on";
  const priced = priceQuote({ ...home.value, multiplier: Number(svc.quoteMultiplier), serviceName: svc.name, frequency, addons }, rules);
  const email = s(form, "prospectEmail");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return go(back, "That email address doesn't look right.");
  const row = {
    clientId, locationId, requestId, prospectName, prospectEmail: clientId ? null : email, prospectPhone: clientId ? null : s(form, "prospectPhone"),
    address: locationId ? null : s(form, "address"), serviceTypeId, frequency, ...home.value, sqftMeasured: laser,
    inputs: { addonIds: addons.map((a) => a.id), multiplier: Number(svc.quoteMultiplier), serviceName: svc.name, rules: { hourlyRate: rules.hourlyRate, minimum: rules.minimum } },
    lines: priced.lines, perVisit: priced.perVisit, oneTime: priced.oneTime, minutes: priced.minutes, note: s(form, "note"),
  };
  let quoteId = id;
  if (id) {
    const prev = await mine(me, id);
    if (prev.status !== "DRAFT") return go(`/quotes/${id}`, "Only a draft can be changed. Make a new quote instead.");
    must(await sb.from("Quote").update(row).eq("id", id), "save quote");
  } else {
    quoteId = (must(await sb.from("Quote").insert({ ...row, createdById: me.id }).select("id").single(), "save quote") as { id: string }).id;
  }
  if (locationId) await writeHomeSize(me, locationId, home.value, laser, false);
  const fresh = (await loadQuote(quoteId!))!;
  await audit(me, id ? "quote.update" : "quote.create", "Quote", quoteId, `Quote ${fresh.number} for ${quoteTo(fresh).name}: ${money(priced.perVisit)} ${frequency === "once" ? "one-time" : "per visit"} (${svc.name}, ${frequencyLabel(frequency).toLowerCase()})`);
  go(`/quotes/${quoteId}`);
}

/** Send the quote: it becomes valid for the owner's number of days and is emailed when email is set up. */
export async function sendQuote(id: string) {
  const me = await requireUser("MANAGER");
  const q = await mine(me, id);
  if (q.status !== "DRAFT" && q.status !== "SENT") return go(`/quotes/${id}`, "That quote was already answered.");
  const rules = await getQuoteRules();
  const validUntil = addDays(today(), rules.validDays);
  must(await admin().from("Quote").update({ status: "SENT", sentAt: new Date().toISOString(), validUntil }).eq("id", id), "send quote");
  await audit(me, "quote.send", "Quote", id, `Quote ${q.number} sent to ${quoteTo(q).name}, valid until ${fmtDate(validUntil)}`, { before: { status: q.status }, after: { status: "SENT", validUntil } });
  const to = quoteTo(q);
  if (!emailConfigured() || !to.email) return go(`/quotes/${id}?sent=link`);
  try {
    const url = `${await baseUrl()}/q/${q.token}`;
    const per = q.frequency === "once" ? `${money(q.perVisit)} for a one-time clean` : `${money(q.perVisit)} per visit, ${frequencyLabel(q.frequency).toLowerCase()}`;
    const m = linkEmail({ greeting: `Hi ${to.contactName ?? to.name},`, lines: [`Thank you for asking us. Your quote ${q.number} is ready: ${per}.`, `It's valid until ${fmtDate(validUntil)}. You can download it as a PDF and accept it online.`], button: "See your quote", url });
    await sendEmail({ to: to.email, subject: `Your quote from KS Precision Cleaning (${q.number})`, ...m });
  } catch (e) {
    return go(`/quotes/${id}?sent=link`, `Quote marked sent, but the email didn't go: ${(e as Error).message}`);
  }
  go(`/quotes/${id}?sent=email`);
}

/**
 * What happens when a quote is accepted: a client with no price yet for that service gets the
 * quoted price (an existing price is never changed), and managers are told.
 */
async function accepted(q: QuoteRow, by: Profile | null) {
  const sb = admin();
  let note = "";
  if (q.clientId && q.serviceTypeId) {
    const cur = must(await sb.from("ClientRate").select("price").eq("clientId", q.clientId).eq("serviceTypeId", q.serviceTypeId).maybeSingle(), "price") as { price: number } | null;
    const act = priceAction(q.perVisit, cur ? Number(cur.price) : null);
    if (act === "set") {
      must(await sb.from("ClientRate").insert({ clientId: q.clientId, serviceTypeId: q.serviceTypeId, price: q.perVisit }), "set price");
      await audit(by, "price.set", "ClientRate", null, `${quoteTo(q).name}: price set to ${money(q.perVisit)} from accepted quote ${q.number}`, { after: { serviceTypeId: q.serviceTypeId, price: q.perVisit } });
      note = ` Their price for ${q.serviceType?.name ?? "this service"} is now ${money(q.perVisit)}.`;
    } else if (act === "differs") note = ` Their usual price (${money(cur!.price)}) is unchanged; change it on Clients if the quote should apply.`;
  }
  const who = q.clientId ? await leadsForClient(q.clientId) : await leads("both");
  await notify(who.filter((u) => u !== by?.id), {
    kind: "request", title: `Quote accepted: ${quoteTo(q).name}`, body: `${q.number}, ${money(q.perVisit)}${q.frequency === "once" ? "" : " per visit"}. Book the first visit.${note}`,
    url: `/quotes/${q.id}`, dedupe: `quote-accepted:${q.id}`,
  });
  return note;
}

/** A manager records the customer's answer (given by phone or in person). */
export async function answerQuoteAsManager(id: string, accept: boolean) {
  const me = await requireUser("MANAGER");
  const q = await mine(me, id);
  if (q.status === "ACCEPTED" || q.status === "DECLINED") return go(`/quotes/${id}`, "That quote was already answered.");
  const status = accept ? "ACCEPTED" : "DECLINED";
  must(await admin().from("Quote").update({ status, answeredAt: new Date().toISOString(), answerNote: "Recorded by a manager" }).eq("id", id), "answer quote");
  await audit(me, "quote.answer", "Quote", id, `Quote ${q.number}: ${status.toLowerCase()} (recorded by ${me.name})`, { before: { status: q.status }, after: { status } });
  const note = accept ? await accepted({ ...q, status }, me) : "";
  go(`/quotes/${id}?answered=${status.toLowerCase()}${note ? `&note=${encodeURIComponent(note.trim())}` : ""}`);
}

/** The customer accepts or declines on the quote's link (no sign-in; the token is the key). */
export async function answerQuote(token: string, accept: boolean, form: FormData) {
  const q = await loadQuoteByToken(token);
  if (!q) redirect("/");
  if (q.status !== "SENT" || quoteState(q, today()) === "EXPIRED") redirect(`/q/${token}?error=closed`);
  const status = accept ? "ACCEPTED" : "DECLINED";
  const answerNote = String(form.get("note") ?? "").trim().slice(0, 500) || null;
  must(await admin().from("Quote").update({ status, answeredAt: new Date().toISOString(), answerNote }).eq("id", q.id).eq("status", "SENT"), "answer quote");
  await audit(null, "quote.answer", "Quote", q.id, `Quote ${q.number}: ${status.toLowerCase()} by the customer${answerNote ? `: ${answerNote}` : ""}`, { before: { status: "SENT" }, after: { status } });
  if (accept) await accepted({ ...q, status }, null);
  else {
    const who = q.clientId ? await leadsForClient(q.clientId) : await leads("both");
    await notify(who, { kind: "request", title: `Quote declined: ${quoteTo(q).name}`, body: `${q.number}${answerNote ? `: “${answerNote.slice(0, 140)}”` : ""}`, url: `/quotes/${q.id}`, dedupe: `quote-declined:${q.id}` });
  }
  redirect(`/q/${token}?answered=${status.toLowerCase()}`);
}

// ---------- Home size (laser) ----------
/** Save a location's size from its page. Ticking "measured with the laser" records who measured it and when. */
export async function saveHomeSize(locationId: string, form: FormData) {
  const me = await requireUser("MANAGER");
  if (!(await locationManageable(me, locationId))) return go(`/locations/${locationId}`, "That location is outside the ones you manage.");
  const home = cleanHome({ bedrooms: form.get("bedrooms"), fullBaths: form.get("fullBaths"), halfBaths: form.get("halfBaths"), sqft: form.get("sqft") });
  if (!home.ok) return go(`/locations/${locationId}#home`, home.error);
  await writeHomeSize(me, locationId, home.value, form.get("laser") === "on", true);
  go(`/locations/${locationId}?homeSaved=1#home`);
}

// ---------- Settings (owner) ----------
export async function saveQuoteRules(form: FormData) {
  const me = await requireUser("OWNER");
  const prev = await getQuoteRules();
  const raw: Record<string, unknown> = {};
  for (const k of ["hourlyRate", "minimum", "baseMinutes", "perBedroom", "perFullBath", "perHalfBath", "perThousandSqft", "validDays", "sqftTolerance"]) raw[k] = form.get(k);
  raw.discounts = Object.fromEntries(QUOTE_FREQUENCIES.map((f) => [f.value, form.get(`disc_${f.value}`)]));
  raw.roundDollars = form.get("roundDollars") === "on";
  raw.publicEnabled = form.get("publicEnabled") === "on";
  const next = cleanQuoteRules(raw);
  await setSettings({ quoteRules: next });
  await audit(me, "price.rules", "Setting", "quoteRules", "Quote calculator settings changed", diff(prev as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>));
  // Service multipliers on the same form.
  const sb = admin();
  for (const [k, v] of form.entries()) {
    if (!k.startsWith("mult_")) continue;
    const m = Math.round(Number(v) * 100) / 100;
    if (m > 0 && m <= 5) must(await sb.from("ServiceType").update({ quoteMultiplier: m }).eq("id", k.slice(5)), "save multiplier");
  }
  go("/quotes/settings?saved=1");
}

export async function saveQuoteAddon(form: FormData) {
  const me = await requireUser("OWNER");
  const id = s(form, "id");
  const name = s(form, "name");
  const price = Math.round(Number(form.get("price")) * 100) / 100;
  const minutes = Math.round(Number(form.get("minutes") || 0));
  if (!name) return go("/quotes/settings#addons", "Give the add-on a name.");
  if (!(price >= 0 && price < 10000)) return go("/quotes/settings#addons", "Enter the add-on price as a number, like 35.");
  if (!(minutes >= 0 && minutes <= 600)) return go("/quotes/settings#addons", "Enter the extra minutes (0 to 600).");
  const sb = admin();
  if (id) {
    const prev = must(await sb.from("QuoteAddon").select("name, price, minutes").eq("id", id).single(), "add-on") as Record<string, unknown>;
    must(await sb.from("QuoteAddon").update({ name, price, minutes }).eq("id", id), "save add-on");
    await audit(me, "price.addon", "QuoteAddon", id, `Add-on ${name}: ${money(price)}, ${minutes} min`, diff(prev, { name, price, minutes }));
  } else {
    const n = (must(await sb.from("QuoteAddon").select("id"), "add-ons") as unknown[]).length;
    const row = must(await sb.from("QuoteAddon").insert({ name, price, minutes, sortOrder: n + 1 }).select("id").single(), "add add-on") as { id: string };
    await audit(me, "price.addon", "QuoteAddon", row.id, `New add-on ${name}: ${money(price)}, ${minutes} min`);
  }
  go("/quotes/settings?saved=1#addons");
}

export async function setQuoteAddonActive(id: string, active: boolean) {
  const me = await requireUser("OWNER");
  must(await admin().from("QuoteAddon").update({ active }).eq("id", id), "save add-on");
  await audit(me, "price.addon", "QuoteAddon", id, `Add-on ${active ? "brought back" : "retired"}`, { before: { active: !active }, after: { active } });
  go("/quotes/settings#addons");
}
