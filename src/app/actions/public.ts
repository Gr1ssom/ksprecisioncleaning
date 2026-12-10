"use server";
import { redirect } from "next/navigation";
import { admin, must } from "@/lib/supabase/server";
import { isLowRating } from "@/lib/quality";
import { leads, leadsForClient, notify } from "@/lib/notify";
import { fmtDate, today } from "@/lib/format";
import { REQUESTS_PER_DAY, canMove, parseRequest, type RequestStatus } from "@/lib/clientRequestRules";
import { bookRequest, loadRequest } from "@/lib/requestBooking";
import { fmt12, isMonth, monthBounds, monthLabel, moveProblem, parseAnswer } from "@/lib/monthSchedule";
import { loadClientMonth, slotRulesFor } from "@/lib/monthScheduleData";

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

// ---------- Client portal: the monthly schedule (no sign-in; the portal token is the key) ----------
/**
 * The client's answer to their month: "Looks good", or a note and/or new dates for some visits.
 * Every new date is checked again here with the same rules the calendar used (a slot may have been
 * booked since the page loaded). A newer answer replaces a change still waiting for the same visit.
 */
export async function answerSchedule(token: string, month: string, form: FormData) {
  const c = await portalClient(token);
  if (!isMonth(month)) redirect(`/c/${token}`);
  const page = `/c/${token}/schedule/${month}`;
  const fail = (msg: string): never => redirect(`${page}?error=${encodeURIComponent(msg)}#answer`);
  const parsed = parseAnswer(Object.fromEntries(form.entries()));
  if (!parsed.ok) return fail(parsed.error);
  const m = await loadClientMonth(c.id, month);
  if (!m) redirect("/");
  if (!m.visits.length) return fail(`There are no visits in ${monthLabel(month)} to answer for.`);
  const { intent, comment, moves } = parsed.value;

  // Check every move; later moves can't take a slot an earlier one in this answer just took.
  const rules = await slotRulesFor(m.visits.filter((v) => v.movable), month);
  for (const mv of moves) {
    const v = m.visits.find((x) => x.id === mv.assignmentId);
    if (!v || !v.movable) return fail("One of those visits can't be moved any more (it's too soon or already started). Call us to change it.");
    const r = rules.get(v.id)!;
    const problem = moveProblem(v, month, { date: mv.date, time: mv.time }, r);
    if (problem) return fail(`${v.location}, ${fmtDate(v.date)}: ${problem}`);
    for (const other of rules.values()) {
      for (const p of other.people) if (p.id === v.userId) p.jobs.push({ id: `${v.id}:new`, date: mv.date, start: mv.time, minutes: v.minutes });
      if (other.locationDates.some((d) => d.id === v.id)) other.locationDates.push({ id: `${v.id}:new`, date: mv.date });
    }
  }

  const sb = admin();
  const now = new Date().toISOString();
  const notice = must(await sb.from("ScheduleNotice").upsert({
    clientId: c.id, month: monthBounds(month).first, status: intent === "confirm" ? "CONFIRMED" : "CHANGES", comment, respondedAt: now, reviewedAt: null, reviewedById: null,
  }, { onConflict: "clientId,month" }).select("id").single(), "save your answer") as { id: string };
  // "Looks good" takes back anything still waiting; new dates replace what was waiting for those visits.
  const withdraw = intent === "confirm" ? m.visits.map((v) => v.id) : moves.map((x) => x.assignmentId);
  if (withdraw.length) must(await sb.from("ScheduleChange").update({ status: "WITHDRAWN", decidedAt: now }).eq("status", "PENDING").in("assignmentId", withdraw), "replace earlier changes");
  if (moves.length) {
    must(await sb.from("ScheduleChange").insert(moves.map((mv) => {
      const v = m.visits.find((x) => x.id === mv.assignmentId)!;
      return { noticeId: notice.id, assignmentId: v.id, fromDate: v.date, fromTime: v.startTime, toDate: mv.date, toTime: mv.time };
    })), "save the new dates");
  }
  const what = intent === "confirm" ? "confirmed" : moves.length ? `asked to move ${moves.length} visit${moves.length === 1 ? "" : "s"}` : "left a note";
  await notify(await leadsForClient(c.id), {
    kind: "schedule", title: `${c.name} ${what} (${monthLabel(month)})`,
    body: [
      ...moves.slice(0, 3).map((mv) => { const v = m.visits.find((x) => x.id === mv.assignmentId)!; return `${fmtDate(v.date)} → ${fmtDate(mv.date)} ${fmt12(mv.time)}`; }),
      comment ? `“${comment.slice(0, 120)}”` : null,
    ].filter(Boolean).join(" · ") || null,
    url: `/jobs/months?month=${month}#c-${c.id}`, dedupe: `schedule-answer:${notice.id}:${now.slice(0, 16)}`,
  });
  redirect(`${page}?sent=${intent}#answer`);
}
