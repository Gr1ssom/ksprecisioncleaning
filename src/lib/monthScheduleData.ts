import "server-only";
import { admin, must } from "./supabase/server";
import { audit } from "./audit";
import { scopeOf } from "./access";
import { locationInScope } from "./scopeRules";
import { baseUrl, emailConfigured, linkEmail, sendEmail } from "./email";
import { leads, notify } from "./notify";
import { getSetting } from "./settings";
import { estKey, estimatesFor } from "./estimates";
import { fmtDate, today } from "./format";
import { reportRecipient } from "./clientReports";
import { MIN_NOTICE_DAYS, addDays, fmt12, monthBounds, monthLabel, openDays, visitMinutes, type Booked, type MovableVisit, type Person, type SlotRules } from "./monthSchedule";
import type { Role } from "./session";
import type { Client, ScheduleChange, ScheduleNotice } from "./types";

/** Owner/manager switch: email every client their month on the 1st. Off until someone turns it on. */
export const AUTO_SEND_KEY = "scheduleAutoSend";
export const autoSendOn = async () => (await getSetting<boolean>(AUTO_SEND_KEY)) === true;

export type MonthVisit = MovableVisit & {
  endTime: string | null; status: string; userId: string | null; location: string; service: string | null;
  /** Can the client still ask to move it (not started, not today or earlier)? */
  movable: boolean;
};
type ClientRow = Pick<Client, "id" | "name" | "contactName" | "email" | "reportEmail" | "portalToken">;
export type ClientMonth = { client: ClientRow; month: string; visits: MonthVisit[]; notice: ScheduleNotice | null; changes: ScheduleChange[] };

type VisitRow = {
  id: string; date: string; startTime: string; endTime: string | null; status: string; userId: string | null; locationId: string; serviceTypeId: string | null;
  location: { name: string; clientId: string }; serviceType: { name: string } | null; checkins: { id: string }[];
};

/** A client's visits in a month (not cancelled) with their notice and changes. Null when there's no such client. */
export async function loadClientMonth(clientId: string, month: string): Promise<ClientMonth | null> {
  const sb = admin();
  const { first, last } = monthBounds(month);
  const [cr, vr, nr] = await Promise.all([
    sb.from("Client").select("id, name, contactName, email, reportEmail, portalToken").eq("id", clientId).maybeSingle(),
    sb.from("Assignment").select("id, date, startTime, endTime, status, userId, locationId, serviceTypeId, location:Location!inner(name, clientId), serviceType:ServiceType(name), checkins:Checkin(id)")
      .eq("location.clientId", clientId).gte("date", first).lte("date", last).neq("status", "CANCELLED").order("date").order("startTime"),
    sb.from("ScheduleNotice").select("*").eq("clientId", clientId).eq("month", first).maybeSingle(),
  ]);
  const client = must(cr, "client") as ClientRow | null;
  if (!client) return null;
  const rows = must(vr, "visits") as unknown as VisitRow[];
  const notice = must(nr, "schedule notice") as ScheduleNotice | null;
  const [est, changes] = await Promise.all([
    estimatesFor(rows.map((r) => ({ locationId: r.locationId, serviceTypeId: r.serviceTypeId }))),
    notice ? sb.from("ScheduleChange").select("*").eq("noticeId", notice.id).order("createdAt", { ascending: false }).then((r) => must(r, "schedule changes") as ScheduleChange[]) : Promise.resolve([]),
  ]);
  const earliest = addDays(today(), MIN_NOTICE_DAYS);
  const visits = rows.map((r) => ({
    id: r.id, date: r.date, startTime: r.startTime, endTime: r.endTime, status: r.status, userId: r.userId, locationId: r.locationId,
    location: r.location.name, service: r.serviceType?.name ?? null,
    minutes: visitMinutes(r.startTime, r.endTime, est.get(estKey(r.locationId, r.serviceTypeId))?.minutes),
    movable: r.status === "SCHEDULED" && !r.checkins.length && r.date >= earliest,
  }));
  return { client, month, visits, notice, changes };
}

/**
 * What "free" means for each of these visits: the cleaner's time off, weekly hours and other work
 * orders that month (or, for an open shift, everyone in the field who may work that location), and
 * the dates the location already has a visit. One read for all visits.
 */
export async function slotRulesFor(visits: MonthVisit[], month: string): Promise<Map<string, SlotRules>> {
  const out = new Map<string, SlotRules>();
  if (!visits.length) return out;
  const sb = admin();
  const { first, last } = monthBounds(month);
  const openShift = visits.some((v) => !v.userId);
  const field = openShift
    ? must(await sb.from("User").select("id, role").eq("active", true).in("role", ["STAFF", "TRAINER"]), "field team") as { id: string; role: Role }[]
    : [];
  const ids = [...new Set([...visits.map((v) => v.userId).filter((x): x is string => !!x), ...field.map((f) => f.id)])];
  const locIds = [...new Set(visits.map((v) => v.locationId))];
  const [tr, ar, jr, lr] = await Promise.all([
    ids.length ? sb.from("TimeOff").select("userId, startDate, endDate, status").in("userId", ids).lte("startDate", last).gte("endDate", first) : null,
    ids.length ? sb.from("Availability").select("userId, weekday, available, startTime, endTime").in("userId", ids) : null,
    ids.length ? sb.from("Assignment").select("id, userId, date, startTime, endTime, locationId, serviceTypeId").in("userId", ids).gte("date", first).lte("date", last).neq("status", "CANCELLED") : null,
    sb.from("Assignment").select("id, date, locationId").in("locationId", locIds).gte("date", first).lte("date", last).neq("status", "CANCELLED"),
  ]);
  type Off = { userId: string; startDate: string; endDate: string; status: string };
  type Av = { userId: string; weekday: number; available: boolean; startTime: string | null; endTime: string | null };
  type Job = { id: string; userId: string; date: string; startTime: string; endTime: string | null; locationId: string; serviceTypeId: string | null };
  const off = tr ? must(tr, "time off") as Off[] : [];
  const av = ar ? must(ar, "availability") as Av[] : [];
  const jobs = jr ? must(jr, "their work orders") as Job[] : [];
  const atLocation = must(lr, "location visits") as { id: string; date: string; locationId: string }[];
  const est = await estimatesFor(jobs.map((j) => ({ locationId: j.locationId, serviceTypeId: j.serviceTypeId })));
  const person = (id: string): Person => ({
    id, timeOff: off.filter((o) => o.userId === id), availability: av.filter((a) => a.userId === id),
    jobs: jobs.filter((j) => j.userId === id).map<Booked>((j) => ({ id: j.id, date: j.date, start: j.startTime, minutes: visitMinutes(j.startTime, j.endTime, est.get(estKey(j.locationId, j.serviceTypeId))?.minutes) })),
  });
  // Open shifts: only people allowed to work that location (their scope).
  const scoped = new Map<string, string[]>();
  for (const loc of openShift ? locIds : []) {
    const okIds = await Promise.all(field.map(async (f) => (locationInScope(await scopeOf(f.id, f.role), loc) ? f.id : null)));
    scoped.set(loc, okIds.filter((x): x is string => !!x));
  }
  const t = today();
  for (const v of visits) {
    out.set(v.id, {
      people: v.userId ? [person(v.userId)] : (scoped.get(v.locationId) ?? []).map(person),
      locationDates: atLocation.filter((a) => a.locationId === v.locationId).map(({ id, date }) => ({ id, date })),
      today: t,
    });
  }
  return out;
}

/** The client's month page link. */
export const monthUrl = async (portalToken: string, month: string) => `${await baseUrl()}/c/${portalToken}/schedule/${month}`;

/**
 * Mark a client's month as sent (the row is made on first send) and email it when an email sender
 * is set up and the client has an address. Returns an error to show, or null. Never throws.
 */
export async function sendMonthSchedule(clientId: string, month: string, actor: { id: string } | null, opts: { email: boolean }): Promise<string | null> {
  try {
    const m = await loadClientMonth(clientId, month);
    if (!m) return "That client doesn't exist any more.";
    if (!m.visits.length) return `${m.client.name} has no visits in ${monthLabel(month)}.`;
    const sb = admin();
    const first = monthBounds(month).first;
    const to = reportRecipient(m.client);
    let emailError: string | null = null;
    if (opts.email) {
      if (!emailConfigured()) emailError = "Email isn't set up yet. Copy or text the link instead.";
      else if (!to) emailError = "This client has no email. Add one on the Clients page, or copy the link.";
      else {
        try {
          const url = await monthUrl(m.client.portalToken, month);
          const n = m.visits.length;
          await sendEmail({ to, subject: `Your cleaning schedule for ${monthLabel(month)}`, ...linkEmail({
            greeting: `Hi ${m.client.contactName ?? m.client.name},`,
            lines: [
              `Here is your cleaning schedule for ${monthLabel(month)}: ${n} visit${n === 1 ? "" : "s"}, starting ${fmtDate(m.visits[0].date)} at ${fmt12(m.visits[0].startTime)}.`,
              "If a date doesn't work, pick another open date on the calendar or leave us a note. If it all looks right, tap “Looks good”.",
            ],
            button: "Review my schedule", url,
          }) });
        } catch (e) { emailError = (e as Error).message; }
      }
    }
    const sent = !opts.email || !emailError;
    const patch = { emailError, ...(sent ? { sentAt: new Date().toISOString(), sentTo: opts.email ? to : null, sentById: actor?.id ?? null } : {}) };
    if (m.notice) must(await sb.from("ScheduleNotice").update(patch).eq("id", m.notice.id), "mark schedule sent");
    else must(await sb.from("ScheduleNotice").insert({ clientId, month: first, status: "SENT", ...patch }), "save schedule notice");
    if (sent) await audit(actor, actor ? "schedule.send" : "auto.schedule.send", "Client", clientId,
      `${monthLabel(month)} schedule ${opts.email ? `emailed to ${to}` : "link shared"} for ${m.client.name} (${m.visits.length} visits)`);
    return emailError;
  } catch (e) {
    console.error("sending a month schedule failed", e);
    return `Couldn't send it: ${(e as Error).message}`;
  }
}

/** Every client (in scope) with visits that month, for the managers' list. */
export async function clientsWithVisits(month: string, clientIds: string[] | null): Promise<{ id: string; name: string; visits: number }[]> {
  const { first, last } = monthBounds(month);
  let q = admin().from("Assignment").select("location:Location!inner(clientId, client:Client!inner(id, name))")
    .gte("date", first).lte("date", last).neq("status", "CANCELLED").not("location.clientId", "is", null);
  if (clientIds) q = q.in("location.clientId", clientIds);
  const rows = must(await q, "visits this month") as unknown as { location: { client: { id: string; name: string } } }[];
  const by = new Map<string, { id: string; name: string; visits: number }>();
  for (const r of rows) {
    const c = r.location.client;
    by.set(c.id, { ...c, visits: (by.get(c.id)?.visits ?? 0) + 1 });
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The 1st of the month (cron): when the switch is on, email each client with visits that month and
 * no schedule sent yet. Without an email sender, managers are told once that the links are ready.
 */
export async function sendMonthlySchedules(month: string): Promise<{ skipped?: string; sent: number; failed: number }> {
  if (!(await autoSendOn())) return { skipped: "off", sent: 0, failed: 0 };
  const url = `/jobs/months?month=${month}`;
  if (!emailConfigured()) {
    await notify(await leads("both"), { kind: "schedule", title: `${monthLabel(month)} schedules are ready to share`, body: "Email isn't set up, so copy or text each client their link.", url, dedupe: `schedules:${month}` });
    return { skipped: "no email", sent: 0, failed: 0 };
  }
  const clients = await clientsWithVisits(month, null);
  const done = new Set((must(await admin().from("ScheduleNotice").select("clientId").eq("month", monthBounds(month).first).not("sentAt", "is", null), "sent schedules") as { clientId: string }[]).map((r) => r.clientId));
  let sent = 0, failed = 0;
  for (const c of clients.filter((x) => !done.has(x.id))) {
    if (await sendMonthSchedule(c.id, month, null, { email: true })) failed++; else sent++;
  }
  if (sent || failed) {
    await notify(await leads("both"), {
      kind: "schedule", title: `${monthLabel(month)} schedules sent to ${sent} client${sent === 1 ? "" : "s"}`,
      body: failed ? `${failed} couldn't be emailed (no email address or the email failed). Share those links by hand.` : "You'll be told when a client asks for a change.",
      url, dedupe: `schedules:${month}`,
    });
  }
  return { sent, failed };
}

/** Email the client a manager's answer to a date they picked. Best effort: never throws. */
export async function tellClientDecision(clientId: string, month: string, ch: Pick<ScheduleChange, "fromDate" | "fromTime" | "toDate" | "toTime">, accepted: boolean) {
  try {
    if (!emailConfigured()) return;
    const c = must(await admin().from("Client").select("name, contactName, email, reportEmail, portalToken").eq("id", clientId).single(), "client") as ClientRow;
    const to = reportRecipient(c);
    if (!to) return;
    const line = accepted
      ? `Your visit on ${fmtDate(ch.fromDate)} is moved to ${fmtDate(ch.toDate)} at ${fmt12(ch.toTime)}, as you asked.`
      : `We couldn't move your ${fmtDate(ch.fromDate)} visit to ${fmtDate(ch.toDate)} at ${fmt12(ch.toTime)}, so it stays on ${fmtDate(ch.fromDate)} at ${fmt12(ch.fromTime)}. Pick another date or leave us a note on your schedule.`;
    await sendEmail({ to, subject: accepted ? `Visit moved to ${fmtDate(ch.toDate)}` : `About your ${fmtDate(ch.fromDate)} visit`, ...linkEmail({
      greeting: `Hi ${c.contactName ?? c.name},`, lines: [line], button: "See my schedule", url: await monthUrl(c.portalToken, month),
    }) });
  } catch (e) {
    console.error("emailing the client about their schedule change failed", e);
  }
}

/** One visit as the client sees it: no staff, no internal ids beyond the visit's own. */
export type PortalVisit = {
  id: string; date: string; startTime: string; location: string; service: string | null; movable: boolean;
  /** Open start times per date this month (only for visits they can move). */
  open: Record<string, string[]>;
  pending: { date: string; time: string } | null;
  decided: { date: string; time: string; accepted: boolean } | null;
};
export type PortalMonth = { clientName: string; month: string; visits: PortalVisit[]; notice: Pick<ScheduleNotice, "status" | "comment" | "respondedAt"> | null };

/** The client's month, found by their portal token. Null for a bad token. */
export async function loadPortalMonth(token: string, month: string): Promise<PortalMonth | null> {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return null;
  const c = must(await admin().from("Client").select("id").eq("portalToken", token).maybeSingle(), "client") as { id: string } | null;
  if (!c) return null;
  const m = await loadClientMonth(c.id, month);
  if (!m) return null;
  const rules = await slotRulesFor(m.visits.filter((v) => v.movable), month);
  // Newest first: the first change per visit is its latest.
  const latest = (id: string, ok: (s: string) => boolean) => m.changes.find((x) => x.assignmentId === id && ok(x.status));
  return {
    clientName: m.client.name, month,
    notice: m.notice ? { status: m.notice.status, comment: m.notice.comment, respondedAt: m.notice.respondedAt } : null,
    visits: m.visits.map((v) => {
      const p = latest(v.id, (s) => s === "PENDING");
      const d = latest(v.id, (s) => s === "ACCEPTED" || s === "DECLINED");
      return {
        id: v.id, date: v.date, startTime: v.startTime, location: v.location, service: v.service, movable: v.movable,
        open: v.movable ? openDays(v, month, rules.get(v.id)!) : {},
        pending: p ? { date: p.toDate, time: p.toTime } : null,
        decided: d && !p ? { date: d.toDate, time: d.toTime, accepted: d.status === "ACCEPTED" } : null,
      };
    }),
  };
}
