import "server-only";
import { admin, must } from "./supabase/server";
import { audit } from "./audit";
import { leadsForClient, notify } from "./notify";
import { bookVisit } from "./booking";
import { money } from "./format";
import { priceAction } from "./clientRequestRules";

export type RequestRow = {
  id: string; clientId: string; locationId: string | null; kind: string; serviceTypeId: string | null;
  preferredDate: string | null; preferredTime: string | null; repeat: string; details: string | null;
  contactName: string | null; contactPhone: string | null; status: string;
  quotePrice: number | null; quoteNote: string | null; quoteDate: string | null; quoteTime: string | null;
  createdAt: string; client: { name: string };
};

export async function loadRequest(id: string) {
  return must(await admin().from("ClientRequest").select("*, client:Client(name)").eq("id", id).maybeSingle(), "request") as RequestRow | null;
}

/**
 * Book what a request asks for (from the quote when there is one): the job or series is made, the
 * request is marked booked, and a quoted price becomes the client's price for that service only if
 * they had none (an existing price is never changed; managers are told it differs). Managers are
 * told when the client booked it themselves.
 */
export async function bookRequest(r: RequestRow, by: { userId: string | null; via: "client" | "manager" }) {
  const sb = admin();
  const date = r.quoteDate ?? r.preferredDate;
  if (!r.locationId || !date) throw new Error("This request needs a location and a date before it can be booked.");
  // Claim it first, so two taps (or a client and a manager at once) can't book it twice.
  const claimed = must(await sb.from("ClientRequest").update({ status: "BOOKED" }).eq("id", r.id).eq("status", r.status).in("status", ["NEW", "QUOTED"]).select("id"), "claim request") as { id: string }[];
  if (!claimed.length) throw new Error("This request was already booked or changed.");
  let b: Awaited<ReturnType<typeof bookVisit>>;
  try {
    b = await bookVisit({
    locationId: r.locationId, serviceTypeId: r.serviceTypeId, date, startTime: r.quoteTime ?? r.preferredTime, repeat: r.repeat,
    notes: [r.details && `Client asked: ${r.details}`, r.quoteNote && `Quote: ${r.quoteNote}`].filter(Boolean).join("\n") || null,
    createdById: by.userId,
    });
  } catch (e) {
    await sb.from("ClientRequest").update({ status: r.status }).eq("id", r.id);
    throw e;
  }
  must(await sb.from("ClientRequest").update({
    status: "BOOKED", answeredAt: new Date().toISOString(), assignmentId: b.assignmentId, seriesId: b.seriesId,
    ...(by.via === "manager" ? { closedById: by.userId } : {}),
  }).eq("id", r.id), "mark booked");

  let priceNote = "";
  const svc = r.serviceTypeId;
  if (svc && r.quotePrice != null) {
    const cur = must(await sb.from("ClientRate").select("price").eq("clientId", r.clientId).eq("serviceTypeId", svc).maybeSingle(), "price") as { price: number } | null;
    const act = priceAction(Number(r.quotePrice), cur ? Number(cur.price) : null);
    if (act === "set") {
      must(await sb.from("ClientRate").insert({ clientId: r.clientId, serviceTypeId: svc, price: r.quotePrice }), "set price");
      priceNote = ` Their price for this service is now ${money(r.quotePrice)}.`;
      await audit(by.userId ? { id: by.userId } : null, "price.set", "ClientRate", null, `${r.client.name}: price set to ${money(r.quotePrice)} from an accepted quote`, { after: { serviceTypeId: svc, price: Number(r.quotePrice) } });
    } else if (act === "differs") {
      priceNote = ` The quote (${money(r.quotePrice)}) differs from their usual price (${money(cur!.price)}); invoices use the usual price unless you change it on Clients.`;
    }
  }
  await audit(by.userId ? { id: by.userId } : null, "request.book", "ClientRequest", r.id,
    `${r.client.name}: request booked ${by.via === "client" ? "by the client accepting the quote" : "by a manager"} (${b.summary})`);
  const url = b.assignmentId ? `/jobs/${b.assignmentId}` : b.seriesId ? `/jobs/series/${b.seriesId}` : "/requests";
  await notify((await leadsForClient(r.clientId)).filter((id) => id !== by.userId), {
    kind: "request", title: by.via === "client" ? `Quote accepted: ${r.client.name}` : `Request booked: ${r.client.name}`,
    body: `${b.summary}.${priceNote}`, url, dedupe: `request-booked:${r.id}`,
  });
  return { ...b, url, priceNote };
}
