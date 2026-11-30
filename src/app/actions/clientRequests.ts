"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { canOpenClient, locationManageable } from "@/lib/access";
import { canMove, REQUEST_REPEATS, type RequestStatus } from "@/lib/clientRequestRules";
import { bookRequest, loadRequest, type RequestRow } from "@/lib/requestBooking";
import { baseUrl, emailConfigured, linkEmail, sendEmail } from "@/lib/email";
import { fmtDate, money } from "@/lib/format";
import type { Profile } from "@/lib/types";

const s = (f: FormData, k: string) => (String(f.get(k) ?? "").trim() || null);
const back = (error?: string, anchor = "") => { revalidatePath("/", "layout"); redirect(`/requests${error ? `?error=${encodeURIComponent(error)}` : "?saved=1"}${anchor}`); };

/** Load a request the manager may handle: its client in their scope. */
async function mine(me: Profile, id: string) {
  const r = await loadRequest(id);
  if (!r || !(await canOpenClient(me, r.clientId))) back("That request is outside the clients you manage.");
  return r!;
}

/** The quote / booking fields a manager fills in on a request. */
async function readPlan(me: Profile, r: RequestRow, f: FormData) {
  const locationId = s(f, "locationId");
  const date = s(f, "date");
  const time = s(f, "time");
  const repeat = String(f.get("repeat") ?? "once");
  if (!locationId) return { error: "Pick the location (add it on Clients first if it's a new address)." };
  if (!(await locationManageable(me, locationId))) return { error: "That location is outside the ones you manage." };
  const loc = must(await admin().from("Location").select("clientId").eq("id", locationId).single(), "location") as { clientId: string | null };
  if (loc.clientId !== r.clientId) return { error: `Pick one of ${r.client.name}'s locations.` };
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Pick a date." };
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return { error: "That time doesn't look right." };
  if (!(REQUEST_REPEATS as readonly string[]).includes(repeat)) return { error: "Pick how often it repeats." };
  const priceRaw = s(f, "price");
  const price = priceRaw == null ? null : Math.round(Number(priceRaw) * 100) / 100;
  if (price != null && !(price > 0 && price < 100000)) return { error: "Enter the price as a number, like 185." };
  return { plan: { locationId, serviceTypeId: s(f, "serviceTypeId"), quoteDate: date, quoteTime: time, repeat, quotePrice: price, quoteNote: s(f, "note") } };
}

/** Send the client a quote; they accept or decline it on their portal. Emailed when email is set up. */
export async function quoteRequest(form: FormData) {
  const me = await requireUser("MANAGER");
  const r = await mine(me, String(form.get("id")));
  if (!canMove(r.status as RequestStatus, "QUOTED", "manager")) return back("That request was already booked or closed.");
  const p = await readPlan(me, r, form);
  if ("error" in p) return back(p.error, `#req-${r.id}`);
  if (p.plan.quotePrice == null) return back("A quote needs a price.", `#req-${r.id}`);
  must(await admin().from("ClientRequest").update({ ...p.plan, status: "QUOTED", quotedAt: new Date().toISOString(), quotedById: me.id }).eq("id", r.id), "save quote");
  await audit(me, "request.quote", "ClientRequest", r.id, `Quote to ${r.client.name}: ${money(p.plan.quotePrice)} for ${fmtDate(p.plan.quoteDate)}`, { after: { price: p.plan.quotePrice, date: p.plan.quoteDate, repeat: p.plan.repeat } });
  // Tell the client by email when possible; otherwise the page offers their portal link to send.
  const c = must(await admin().from("Client").select("email, portalToken, contactName").eq("id", r.clientId).single(), "client") as { email: string | null; portalToken: string; contactName: string | null };
  let note = "";
  if (emailConfigured() && c.email) {
    try {
      const url = `${await baseUrl()}/c/${c.portalToken}#requests`;
      const m = linkEmail({ greeting: `Hi ${c.contactName ?? r.client.name},`, lines: [`Your quote is ready: ${money(p.plan.quotePrice)} per visit, starting ${fmtDate(p.plan.quoteDate)}.`, "Accept it on your page to book the visit."], button: "See the quote", url });
      await sendEmail({ to: c.email, subject: "Your quote from KS Precision Cleaning", ...m });
    } catch (e) { note = (e as Error).message; }
  }
  revalidatePath("/", "layout");
  redirect(`/requests?quoted=${r.id}${note ? `&error=${encodeURIComponent(`Quote saved, but the email didn't send: ${note}`)}` : ""}#req-${r.id}`);
}

/** Book it straight away (e.g. agreed on the phone): the job or series is made now. */
export async function bookRequestNow(form: FormData) {
  const me = await requireUser("MANAGER");
  const r = await mine(me, String(form.get("id")));
  if (!canMove(r.status as RequestStatus, "BOOKED", "manager")) return back("That request was already booked or closed.");
  const p = await readPlan(me, r, form);
  if ("error" in p) return back(p.error, `#req-${r.id}`);
  must(await admin().from("ClientRequest").update(p.plan).eq("id", r.id), "save request");
  const fresh = (await loadRequest(r.id))!;
  let url: string;
  try { url = (await bookRequest(fresh, { userId: me.id, via: "manager" })).url; }
  catch (e) { return back((e as Error).message, `#req-${r.id}`); }
  revalidatePath("/", "layout");
  redirect(url);
}

/** Close a request without booking (spam, duplicate, handled another way). Kept for the record. */
export async function closeRequest(form: FormData) {
  const me = await requireUser("MANAGER");
  const r = await mine(me, String(form.get("id")));
  if (!canMove(r.status as RequestStatus, "CLOSED", "manager")) return back("That request is already finished.");
  const note = s(form, "closeNote");
  must(await admin().from("ClientRequest").update({ status: "CLOSED", closedById: me.id, closeNote: note, answeredAt: new Date().toISOString() }).eq("id", r.id), "close request");
  await audit(me, "request.close", "ClientRequest", r.id, `Closed ${r.client.name}'s request${note ? `: ${note}` : ""}`);
  back();
}
