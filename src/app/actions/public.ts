"use server";
import { redirect } from "next/navigation";
import { admin, must } from "@/lib/supabase/server";
import { isLowRating } from "@/lib/quality";
import { leads, leadsForClient, notify } from "@/lib/notify";
import { today } from "@/lib/format";
import { REQUESTS_PER_DAY, canMove, parseRequest, type RequestStatus } from "@/lib/clientRequestRules";
import { bookRequest, loadRequest } from "@/lib/requestBooking";

/**
 * A client's rating of one visit, from the visit report page (no sign-in). The report token is the
 * only key: it opens that one visit and nothing else. One rating per visit; sending again updates it.
 */
export async function submitFeedback(token: string, form: FormData) {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) redirect("/");
  const sb = admin();
  const rep = must(await sb.from("VisitReport").select("assignmentId").eq("token", token).maybeSingle(), "report") as { assignmentId: string } | null;
  if (!rep) redirect("/");
  const rating = Math.round(Number(form.get("rating")));
  if (!(rating >= 1 && rating <= 5)) redirect(`/r/${token}?error=rating`);
  const comment = String(form.get("comment") ?? "").trim().slice(0, 1000) || null;
  const a = must(await sb.from("Assignment").select("id, userId, locationId, date, location:Location(name)").eq("id", rep.assignmentId).single(), "visit") as unknown as { id: string; userId: string | null; locationId: string; date: string; location: { name: string } };
  must(await sb.from("VisitFeedback").upsert({
    assignmentId: a.id, rating, comment, cleanerId: a.userId, locationId: a.locationId, updatedAt: new Date().toISOString(),
  }, { onConflict: "assignmentId" }), "save rating");

  if (isLowRating(rating)) {
    // A complaint: one open issue per visit (kept up to date), so a manager can book a re-clean.
    const title = `Client rated ${rating}/5: ${a.location.name}`;
    const open = must(await sb.from("Issue").select("id").eq("assignmentId", a.id).eq("source", "CLIENT").eq("status", "OPEN").limit(1), "complaint") as { id: string }[];
    if (open.length) must(await sb.from("Issue").update({ title, detail: comment }).eq("id", open[0].id), "update complaint");
    else must(await sb.from("Issue").insert({ title, detail: comment, locationId: a.locationId, assignmentId: a.id, source: "CLIENT", reportedById: null }), "log complaint");
    await notify(await leads("both"), {
      kind: "feedback", title: `Low rating: ${a.location.name} (${rating}/5)`,
      body: comment ? `“${comment.slice(0, 140)}”` : "No comment left. Book a re-clean from Issues if needed.",
      url: "/issues", dedupe: `feedback:${a.id}:${rating}`,
    });
  }
  redirect(`/r/${token}?thanks=1`);
}

// ---------- Client portal: requests and quotes (no sign-in; the portal token is the key) ----------
async function portalClient(token: string) {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) redirect("/");
  const c = must(await admin().from("Client").select("id, name, locations:Location(id, active)").eq("portalToken", token).maybeSingle(), "client") as { id: string; name: string; locations: { id: string; active: boolean }[] } | null;
  if (!c) redirect("/");
  return c;
}

/** A client asks for a visit or a quote from their portal. Managers are told. */
export async function submitRequest(token: string, form: FormData) {
  const c = await portalClient(token);
  const sb = admin();
  const services = (must(await sb.from("ServiceType").select("id").eq("active", true), "services") as { id: string }[]).map((s) => s.id);
  const parsed = parseRequest(Object.fromEntries(form.entries()), { locations: c.locations.filter((l) => l.active).map((l) => l.id), services, today: today() });
  if (!parsed.ok) redirect(`/c/${token}?error=${encodeURIComponent(parsed.error)}#ask`);
  const since = new Date(Date.now() - 86400_000).toISOString();
  const recent = (await sb.from("ClientRequest").select("id", { count: "exact", head: true }).eq("clientId", c.id).gte("createdAt", since)).count ?? 0;
  if (recent >= REQUESTS_PER_DAY) redirect(`/c/${token}?error=${encodeURIComponent("You've sent several requests today. We'll be in touch; call us if it's urgent.")}#ask`);
  const row = must(await sb.from("ClientRequest").insert({ clientId: c.id, ...parsed.value }).select("id").single(), "save request") as { id: string };
  await notify(await leadsForClient(c.id), {
    kind: "request", title: `${parsed.value.kind === "QUOTE" ? "Quote request" : "Visit request"}: ${c.name}`,
    body: parsed.value.details?.slice(0, 140) ?? (parsed.value.preferredDate ? `For ${parsed.value.preferredDate}` : "From the client portal."),
    url: "/requests", dedupe: `request:${row.id}`,
  });
  redirect(`/c/${token}?requested=1#requests`);
}

/** The client accepts (books it) or declines a quote. */
export async function answerQuote(token: string, requestId: string, accept: boolean) {
  const c = await portalClient(token);
  const r = await loadRequest(requestId);
  if (!r || r.clientId !== c.id) redirect(`/c/${token}`);
  if (!canMove(r.status as RequestStatus, accept ? "BOOKED" : "DECLINED", "client")) redirect(`/c/${token}?error=${encodeURIComponent("That quote was already answered or changed. Refresh to see the latest.")}#requests`);
  if (accept) {
    try { await bookRequest(r, { userId: null, via: "client" }); }
    catch (e) { redirect(`/c/${token}?error=${encodeURIComponent(`${(e as Error).message} Please call us to book.`)}#requests`); }
    redirect(`/c/${token}?booked=1#requests`);
  }
  must(await admin().from("ClientRequest").update({ status: "DECLINED", answeredAt: new Date().toISOString() }).eq("id", r.id).eq("status", "QUOTED"), "decline quote");
  await notify(await leadsForClient(c.id), { kind: "request", title: `Quote declined: ${c.name}`, body: r.details?.slice(0, 140) ?? null, url: "/requests", dedupe: `request-declined:${r.id}` });
  redirect(`/c/${token}?declined=1#requests`);
}
