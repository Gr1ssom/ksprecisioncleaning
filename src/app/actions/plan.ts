"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { audit, diff } from "@/lib/audit";
import { notify } from "@/lib/notify";
import { fmtDate, today } from "@/lib/format";
import { locationManageable, scopeOf } from "@/lib/access";
import { locationInScope } from "@/lib/scopeRules";
import { cleanPauses, describeEnd, describeSeries, parseRepeat, patternFromChoice, seriesDates } from "@/lib/series";
import { replanSeries, topUpSeries } from "@/lib/seriesJobs";
import { reorderCheck } from "@/lib/purchasing";
import { movedEnd, rescheduleProblem } from "@/lib/reschedule";
import { trainingProblem } from "@/lib/training";
import { monthLabel, moveProblem } from "@/lib/monthSchedule";
import { loadClientMonth, slotRulesFor, tellClientDecision } from "@/lib/monthScheduleData";
import type { Assignment, JobSeries, Profile, PurchaseOrder, ScheduleChange } from "@/lib/types";
import type { Role } from "@/lib/session";

const s = (f: FormData, k: string) => (String(f.get(k) ?? "").trim() || null);
const lines = (v: string | null) => (v ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
/** Redirect, adding ?error=… before any #anchor so the page still scrolls to it. */
const back = (path: string, error?: string) => {
  revalidatePath("/", "layout");
  if (!error) redirect(path);
  const [p, hash] = path.split("#");
  redirect(`${p}${p.includes("?") ? "&" : "?"}error=${encodeURIComponent(error)}${hash ? `#${hash}` : ""}`);
};
/** Add a query flag to a path that may end in #anchor. */
const withFlag = (path: string, flag: string) => { const [p, hash] = path.split("#"); return `${p}${p.includes("?") ? "&" : "?"}${flag}${hash ? `#${hash}` : ""}`; };

/** Is this person allowed to work at this location (their scope)? Null person = open shift. */
async function personFits(userId: string | null, locationId: string) {
  if (!userId) return null;
  const who = must(await admin().from("User").select("name, role, active").eq("id", userId).single(), "team member") as Pick<Profile, "name" | "role" | "active">;
  if (!who.active) return `${who.name}'s login is turned off. Pick someone else.`;
  if (!locationInScope(await scopeOf(userId, who.role as Role), locationId)) return `${who.name} is limited to other locations. Pick someone else, or change their limit on the Team page.`;
  return trainingProblem(userId, locationId);
}

// ---------- Recurring series ----------
/**
 * Create a series (the new-job form when "Repeats" is set), turn an existing one-off job into one
 * (its edit form, the job becomes the first visit), or edit one (the series page). Editing changes
 * every future visit that still follows the series; visits changed on their own and past visits
 * stay as they are.
 */
export async function saveSeries(form: FormData) {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const id = s(form, "seriesId");
  // Saving an existing one-off job with "Repeats" set: it becomes the series' first visit.
  const fromJobId = id ? null : s(form, "id");
  const startDate = String(form.get("date") ?? form.get("startDate") ?? "");
  // The client page's quick "how often" form comes back to that client, not the job screens.
  const returnTo = s(form, "returnTo")?.startsWith("/clients") ? s(form, "returnTo")! : null;
  const errorTo = returnTo ?? (id ? `/jobs/series/${id}` : fromJobId ? `/jobs/${fromJobId}/edit` : "/jobs/new");
  const parsed = parseRepeat({ get: (k) => s(form, k), getAll: (k) => form.getAll(k).map(String) }, startDate);
  if (!parsed.ok) return back(errorTo, parsed.error);
  if (!parsed.value) return back(errorTo, "Pick how often it repeats.");
  const { rule, endDate, maxVisits } = parsed.value;
  const data = {
    locationId: String(form.get("locationId")), serviceTypeId: s(form, "serviceTypeId"), userId: s(form, "userId"),
    startTime: String(form.get("startTime") || "09:00"), endTime: s(form, "endTime"), notes: s(form, "notes"),
    tasks: lines(s(form, "tasks")).map((label) => ({ label, done: false })),
    ...rule, startDate, endDate, maxVisits,
  };
  if (!(await locationManageable(me, data.locationId))) return back(errorTo, "That location is outside the clients and locations you manage.");
  const misfit = await personFits(data.userId, data.locationId);
  if (misfit) return back(errorTo, misfit);
  const loc = must(await sb.from("Location").select("name").eq("id", data.locationId).single(), "location") as { name: string };
  const how = `${describeSeries(data)} at ${data.startTime}`;
  const until = describeEnd(data, fmtDate);

  if (id) {
    const prev = must(await sb.from("JobSeries").select("*").eq("id", id).single(), "series") as JobSeries;
    if (!(await locationManageable(me, prev.locationId))) return back(errorTo, "That series is outside the clients and locations you manage.");
    const row = must(await sb.from("JobSeries").update({ ...data, updatedAt: new Date().toISOString() }).eq("id", id).select("*").single(), "save series") as JobSeries;
    const r = await replanSeries(row);
    const ch = diff(prev as unknown as Record<string, unknown>, data as unknown as Record<string, unknown>);
    await audit(me, "series.update", "JobSeries", id, `Series at ${loc.name}: ${how}${until ? `, ${until}` : ""}. Future visits: ${r.updated} updated, ${r.added} added, ${r.removed + r.cancelled} taken off`, ch);
    const ruleChanged = ["startTime", "startDate", "pattern", "everyWeeks", "everyDays", "everyMonths", "nth", "monthDay", "locationId", "endDate", "maxVisits"]
      .some((k) => JSON.stringify((prev as unknown as Record<string, unknown>)[k] ?? null) !== JSON.stringify((data as unknown as Record<string, unknown>)[k] ?? null))
      || JSON.stringify(prev.daysOfWeek ?? null) !== JSON.stringify(data.daysOfWeek ?? null);
    if (prev.userId !== data.userId) {
      await notify([data.userId], { kind: "job", title: `New repeating work order: ${loc.name}`, body: how, url: "/jobs" });
      await notify([prev.userId], { kind: "job", title: `Repeating work order moved to someone else: ${loc.name}`, body: describeSeries(prev), url: "/jobs" });
    } else if (ruleChanged) {
      await notify([data.userId], { kind: "job", title: `Repeating work order changed: ${loc.name}`, body: `Now ${how}${until ? `, ${until}` : ""}.`, url: "/jobs" });
    }
    return back(`/jobs/series/${id}?saved=1`);
  }

  // Turning a one-off job into a series: check it first, before anything is written.
  type JobRow = Pick<Assignment, "id" | "locationId" | "date" | "status" | "tasks" | "userId"> & { seriesId: string | null };
  let job: JobRow | null = null;
  if (fromJobId) {
    job = must(await sb.from("Assignment").select("id, locationId, date, status, tasks, userId, seriesId").eq("id", fromJobId).single(), "job") as JobRow;
    if (!(await locationManageable(me, job.locationId))) return back(errorTo, "That work order is outside the clients and locations you manage.");
    if (job.seriesId) return back(`/jobs/${fromJobId}`, "This work order already repeats. Edit its series instead.");
    if (job.status === "CANCELLED" || job.status === "MISSED") return back(errorTo, "A cancelled or missed work order can't start a series. Make a new repeating work order instead.");
  }
  const row = must(await sb.from("JobSeries").insert({ ...data, createdById: me.id }).select("*").single(), "create series") as JobSeries;
  if (job) {
    // The job keeps its ticks and history and becomes the series' visit on its date. If the pattern
    // doesn't land on that date, it is linked but changed-on-its-own, so series edits leave it be.
    const onPattern = seriesDates(row, data.startDate, data.startDate).length === 1;
    const tasks = data.tasks.map((t) => ({ label: t.label, done: job!.tasks?.find((x) => x.label === t.label)?.done ?? false }));
    must(await sb.from("Assignment").update({
      locationId: data.locationId, serviceTypeId: data.serviceTypeId, userId: data.userId, date: data.startDate, startTime: data.startTime,
      endTime: data.endTime, notes: data.notes, tasks, seriesId: row.id, seriesDate: data.startDate, detached: !onPattern,
    }).eq("id", job.id), "link job to series");
  }
  const added = await topUpSeries([row.id]);
  await audit(me, "series.create", "JobSeries", row.id, `${job ? "Made a work order repeat" : "New series"} at ${loc.name}: ${how}, from ${fmtDate(startDate)}${until ? `, ${until}` : ""} (${added} visits made ahead)`);
  const firstUrl = job ? `/jobs/${job.id}` : "/jobs";
  if (data.userId) await notify([data.userId], { kind: "job", title: `New repeating work order: ${loc.name}`, body: `${how}, from ${fmtDate(startDate)}${until ? `, ${until}` : ""}.`, url: firstUrl });
  else {
    const field = must(await sb.from("User").select("id, role").eq("active", true).in("role", ["STAFF", "TRAINER"]), "staff") as { id: string; role: Role }[];
    const ok = (await Promise.all(field.map(async (u) => (locationInScope(await scopeOf(u.id, u.role), data.locationId) ? u.id : null)))).filter((x): x is string => !!x);
    await notify(ok, { kind: "open_shift", title: `Open repeating shift: ${loc.name}`, body: `${how}. Ask for a visit if you can take it.`, url: "/jobs?who=open" });
  }
  if (job && job.userId && job.userId !== data.userId) await notify([job.userId], { kind: "job", title: `Work order moved to someone else: ${loc.name}`, body: `${fmtDate(job.date)}`, url: "/jobs" });
  return back(returnTo ? withFlag(returnTo, "saved=schedule") : `/jobs/series/${row.id}?created=${job ? "job" : "1"}`);
}

/**
 * Change only how often a series repeats (the client page's quick form): a quick choice and the date
 * of the first visit at the new frequency. Who, when, what and the end stay as they are; every future
 * visit that still follows the series is replanned (visits changed on their own are left alone).
 */
export async function changeFrequency(seriesId: string, form: FormData) {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const returnTo = s(form, "returnTo")?.startsWith("/clients") ? s(form, "returnTo")! : `/jobs/series/${seriesId}`;
  const prev = must(await sb.from("JobSeries").select("*, location:Location(name)").eq("id", seriesId).single(), "series") as JobSeries & { location: { name: string } };
  if (!(await locationManageable(me, prev.locationId))) return back(returnTo, "That series is outside the clients and locations you manage.");
  if (!prev.active) return back(returnTo, "That series is stopped. Open it on Work orders → Series to start it again.");
  const from = s(form, "from") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return back(returnTo, "Pick the date of the first visit at the new frequency.");
  if (from < today()) return back(returnTo, "Pick a first visit from today on. Past visits stay as they are.");
  const rule = patternFromChoice(s(form, "repeat") ?? "", from);
  if (!rule) return back(returnTo, "Pick how often to clean.");
  if (prev.endDate && prev.endDate < from) return back(returnTo, `This series ends ${fmtDate(prev.endDate)}, before that date. Change the end on the series page.`);
  const next = { ...rule, startDate: from };
  const row = must(await sb.from("JobSeries").update({ ...next, updatedAt: new Date().toISOString() }).eq("id", seriesId).select("*").single(), "save how often") as JobSeries;
  const r = await replanSeries(row);
  const how = `${describeSeries(row)} at ${row.startTime}`;
  await audit(me, "series.update", "JobSeries", seriesId, `Series at ${prev.location.name}: now ${how}, from ${fmtDate(from)}. Future visits: ${r.updated} updated, ${r.added} added, ${r.removed + r.cancelled} taken off`,
    diff(prev as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>));
  await notify([prev.userId], { kind: "job", title: `Repeating work order changed: ${prev.location.name}`, body: `Now ${how}, from ${fmtDate(from)}.`, url: "/jobs" });
  return back(withFlag(returnTo, "saved=schedule"));
}

/** Pause a series between two dates (no visits then), or take a pause off. Visits already made in the range come off. */
export async function setPause(seriesId: string, form: FormData) {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const prev = must(await sb.from("JobSeries").select("*, location:Location(name)").eq("id", seriesId).single(), "series") as JobSeries & { location: { name: string } };
  const to = `/jobs/series/${seriesId}`;
  if (!(await locationManageable(me, prev.locationId))) return back(to, "That series is outside the clients and locations you manage.");
  const remove = s(form, "remove");
  let pauses = prev.pauses ?? [];
  let summary: string;
  if (remove) {
    const [from, until] = remove.split("|");
    pauses = pauses.filter((p) => !(p.from === from && p.to === until));
    summary = `Took off the pause ${fmtDate(from)} – ${fmtDate(until)}`;
  } else {
    const from = s(form, "from") ?? "", until = s(form, "to") ?? from;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(until)) return back(to, "Pick the first and last day of the pause.");
    if (until < from) return back(to, "The pause ends before it starts. Pick the dates again.");
    if (until < today()) return back(to, "That pause is already over. Pick dates from today on.");
    pauses = cleanPauses([...pauses, { from, to: until }]);
    summary = `Paused ${fmtDate(from)} – ${fmtDate(until)}`;
  }
  const row = must(await sb.from("JobSeries").update({ pauses, updatedAt: new Date().toISOString() }).eq("id", seriesId).select("*").single(), "save pause") as JobSeries;
  const r = await replanSeries(row);
  await audit(me, "series.update", "JobSeries", seriesId, `Series at ${prev.location.name}: ${summary}. Future visits: ${r.added} added, ${r.removed + r.cancelled} taken off`, { before: { pauses: prev.pauses }, after: { pauses } });
  await notify([prev.userId], { kind: "job", title: `Repeating work order ${remove ? "back on" : "paused"}: ${prev.location.name}`, body: summary, url: "/jobs" });
  back(to);
}

/** Stop a series: no more visits are made, and future visits that still follow it come off. */
export async function stopSeries(id: string) {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const prev = must(await sb.from("JobSeries").select("*, location:Location(name)").eq("id", id).single(), "series") as JobSeries & { location: { name: string } };
  if (!(await locationManageable(me, prev.locationId))) return back(`/jobs/series/${id}`, "That series is outside the clients and locations you manage.");
  const row = must(await sb.from("JobSeries").update({ active: false, updatedAt: new Date().toISOString() }).eq("id", id).select("*").single(), "stop series") as JobSeries;
  const r = await replanSeries(row);
  await audit(me, "series.stop", "JobSeries", id, `Stopped series at ${prev.location.name} (${describeSeries(prev)}); ${r.removed + r.cancelled} future visits taken off`, { before: { active: true }, after: { active: false } });
  await notify([prev.userId], { kind: "job", title: `Repeating work order ended: ${prev.location.name}`, body: `${describeSeries(prev)}: no more visits from ${fmtDate(today())}.`, url: "/jobs" });
  back(`/jobs/series/${id}`);
}

/** Skip one date of a series (the visit is cancelled; its slot stays so it isn't made again). */
export async function skipVisit(jobId: string, skip: boolean) {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const j = must(await sb.from("Assignment").select("id, userId, date, startTime, status, locationId, seriesId, location:Location(name)").eq("id", jobId).single(), "job") as unknown as { id: string; userId: string | null; date: string; startTime: string; status: string; locationId: string; seriesId: string | null; location: { name: string } };
  if (!(await locationManageable(me, j.locationId))) return back(`/jobs/${jobId}`, "That work order is outside the clients and locations you manage.");
  const want = skip ? "CANCELLED" : "SCHEDULED";
  if (skip ? j.status !== "SCHEDULED" : j.status !== "CANCELLED") return back(j.seriesId ? `/jobs/series/${j.seriesId}` : `/jobs/${jobId}`, skip ? "Only a visit that hasn't started can be skipped." : "Only a skipped visit can be put back.");
  must(await sb.from("Assignment").update({ status: want }).eq("id", jobId), "skip visit");
  await audit(me, "job.status", "Assignment", jobId, `${skip ? "Skipped" : "Put back"} visit at ${j.location.name} on ${j.date}`, { before: { status: j.status }, after: { status: want } });
  await notify([j.userId], { kind: "job", title: `${skip ? "Visit skipped" : "Visit back on"}: ${j.location.name}`, body: `${fmtDate(j.date)} at ${j.startTime}`, url: `/jobs/${jobId}` });
  back(j.seriesId ? `/jobs/series/${j.seriesId}` : `/jobs/${jobId}`);
}

/**
 * Move a work order that hasn't started to another date and/or time (the work order page: one-tap
 * moves or a date and time). The same person keeps it; its length is kept unless an end is given.
 * A series visit moved on its own no longer follows the series. The cleaner is told; audited.
 */
export async function rescheduleJob(jobId: string, form: FormData) {
  const me = await requireUser("MANAGER");
  const to = `/jobs/${jobId}`;
  const startTime = s(form, "startTime");
  const r = await moveWorkOrder(me, jobId, { date: s(form, "date") ?? "", startTime, endTime: form.has("endTime") ? s(form, "endTime") : undefined, reason: s(form, "reason") });
  if ("error" in r) return back(`${to}?reschedule=1#reschedule`, r.error);
  back(`${to}?moved=1`);
}

/**
 * Drag a work order to another day on the schedule (or tap Move, then the day): same time, same person.
 * Returns where it was, so the schedule can offer Undo. Never redirects.
 */
export async function moveToDay(jobId: string, date: string): Promise<{ ok: true; from: string; label: string } | { error: string }> {
  const me = await requireUser("MANAGER");
  const r = await moveWorkOrder(me, jobId, { date: String(date ?? ""), startTime: null, endTime: undefined, reason: null });
  if ("error" in r) return r;
  revalidatePath("/", "layout");
  return r;
}

/**
 * A manager accepts or declines a date a client picked on their monthly schedule. Accepting checks
 * the slot is still free, then moves the work order like Reschedule does (audited, cleaner told).
 * The client is emailed the answer when email is set up; their schedule page shows it either way.
 */
export async function decideScheduleChange(changeId: string, accept: boolean) {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const ch = must(await sb.from("ScheduleChange").select("*, notice:ScheduleNotice(clientId, month), job:Assignment(locationId, location:Location(name))").eq("id", changeId).maybeSingle(), "schedule change") as
    (ScheduleChange & { notice: { clientId: string; month: string }; job: { locationId: string; location: { name: string } } }) | null;
  if (!ch) return back("/jobs/months", "That change doesn't exist any more. Refresh the page.");
  const month = ch.notice.month.slice(0, 7);
  const to = `/jobs/months?month=${month}#c-${ch.notice.clientId}`;
  if (!(await locationManageable(me, ch.job.locationId))) return back(to, "That client is outside the clients and locations you manage.");
  if (ch.status !== "PENDING") return back(to, "That change was already decided, or the client replaced it.");
  const now = new Date().toISOString();
  if (accept) {
    const m = await loadClientMonth(ch.notice.clientId, month);
    const v = m?.visits.find((x) => x.id === ch.assignmentId);
    if (!v || !v.movable) return back(to, "That visit can't move any more (it started, was cancelled or is too soon). Decline it, or use Reschedule on the work order.");
    const rules = (await slotRulesFor([v], month)).get(v.id)!;
    const problem = moveProblem(v, month, { date: ch.toDate, time: ch.toTime }, rules);
    if (problem) return back(to, `${problem.replace("Pick another open time.", "")} Decline it, or use Reschedule on the work order to move it anyway.`.trim());
  }
  // Claim the change first so two managers can't both act on it.
  const claimed = must(await sb.from("ScheduleChange").update({ status: accept ? "ACCEPTED" : "DECLINED", decidedAt: now, decidedById: me.id })
    .eq("id", changeId).eq("status", "PENDING").select("id"), "decide change") as { id: string }[];
  if (!claimed.length) return back(to, "Someone else just decided that change.");
  if (accept) {
    const r = await moveWorkOrder(me, ch.assignmentId, { date: ch.toDate, startTime: ch.toTime, endTime: undefined, reason: `Client asked on their ${monthLabel(month)} schedule` });
    if ("error" in r) {
      must(await sb.from("ScheduleChange").update({ status: "PENDING", decidedAt: null, decidedById: null }).eq("id", changeId), "undo decision");
      return back(to, r.error);
    }
  } else {
    await audit(me, "schedule.decline", "Assignment", ch.assignmentId, `Declined the client's request to move ${ch.job.location.name} from ${fmtDate(ch.fromDate)} ${ch.fromTime} to ${fmtDate(ch.toDate)} ${ch.toTime}`);
  }
  await tellClientDecision(ch.notice.clientId, month, ch, accept);
  back(to);
}

/** The one place a work order is moved: checks, saves, audits and tells the cleaner. */
async function moveWorkOrder(me: Profile, jobId: string, want: { date: string; startTime: string | null; endTime: string | null | undefined; reason: string | null }):
  Promise<{ ok: true; from: string; label: string } | { error: string }> {
  const sb = admin();
  const [jr, cr] = await Promise.all([
    sb.from("Assignment").select("id, userId, date, startTime, endTime, status, locationId, seriesId, location:Location(name)").eq("id", jobId).maybeSingle(),
    sb.from("Checkin").select("id", { count: "exact", head: true }).eq("assignmentId", jobId),
  ]);
  const j = must(jr, "work order") as unknown as
    { id: string; userId: string | null; date: string; startTime: string; endTime: string | null; status: string; locationId: string; seriesId: string | null; location: { name: string } } | null;
  if (!j) return { error: "That work order doesn't exist any more. Refresh the page." };
  if (!(await locationManageable(me, j.locationId))) return { error: "That work order is outside the clients and locations you manage." };
  const startTime = want.startTime ?? j.startTime;
  const endTime = want.endTime !== undefined ? want.endTime : movedEnd(j.startTime, j.endTime, startTime);
  const problem = rescheduleProblem({ status: j.status, date: j.date, startTime: j.startTime, started: (cr.count ?? 0) > 0 }, { date: want.date, startTime, endTime }, today());
  if (problem) return { error: problem };
  const next = { date: want.date, startTime, endTime };
  must(await sb.from("Assignment").update({ ...next, ...(j.seriesId ? { detached: true } : {}) }).eq("id", jobId), "reschedule work order");
  const was = `${fmtDate(j.date)} at ${j.startTime}`, now = `${fmtDate(want.date)} at ${startTime}`;
  const why = want.reason?.slice(0, 200) ?? null;
  await audit(me, "job.reschedule", "Assignment", jobId, `Work order at ${j.location.name} moved from ${was} to ${now}${why ? ` (${why})` : ""}`,
    diff({ date: j.date, startTime: j.startTime, endTime: j.endTime }, next));
  await notify([j.userId], { kind: "job", title: `Work order moved: ${j.location.name}`, body: `Now ${now} (was ${was}).${why ? ` ${why}` : ""}`, url: `/jobs/${jobId}` });
  return { ok: true, from: j.date, label: `${j.location.name} moved to ${fmtDate(want.date)}` };
}

/** Give a job to someone (from the suggestions on a job). */
export async function assignJob(jobId: string, userId: string) {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const j = must(await sb.from("Assignment").select("id, userId, date, startTime, status, locationId, seriesId, location:Location(name)").eq("id", jobId).single(), "job") as unknown as { id: string; userId: string | null; date: string; startTime: string; status: string; locationId: string; seriesId: string | null; location: { name: string } };
  if (!(await locationManageable(me, j.locationId))) return back(`/jobs/${jobId}`, "That work order is outside the clients and locations you manage.");
  if (j.status !== "SCHEDULED") return back(`/jobs/${jobId}`, "Only a work order that hasn't started can be given to someone else.");
  const misfit = await personFits(userId, j.locationId);
  if (misfit) return back(`/jobs/${jobId}`, misfit);
  if (j.userId === userId) return back(`/jobs/${jobId}`);
  // A series visit given to someone else on its own no longer follows the series.
  must(await sb.from("Assignment").update({ userId, ...(j.seriesId ? { detached: true } : {}) }).eq("id", jobId), "assign job");
  // Anyone who asked for this open shift: their request is settled.
  must(await sb.from("ShiftClaim").update({ status: "APPROVED", decidedById: me.id, decidedAt: new Date().toISOString() }).eq("assignmentId", jobId).eq("userId", userId).eq("status", "PENDING"), "requests");
  must(await sb.from("ShiftClaim").update({ status: "DENIED", decidedById: me.id, decidedAt: new Date().toISOString() }).eq("assignmentId", jobId).neq("userId", userId).eq("status", "PENDING"), "requests");
  const when = `${fmtDate(j.date)} at ${j.startTime}`;
  await notify([userId], { kind: "job", title: `New work order: ${j.location.name}`, body: when, url: `/jobs/${jobId}` });
  await notify([j.userId], { kind: "job", title: `Work order moved to someone else: ${j.location.name}`, body: when, url: "/jobs" });
  back(`/jobs/${jobId}`);
}

// ---------- Purchase orders ----------
type PoRow = PurchaseOrder & { depot: { name: string } };
async function loadPo(id: string) {
  return must(await admin().from("PurchaseOrder").select("*, depot:SupplyDepot(name)").eq("id", id).single(), "order") as unknown as PoRow;
}
const toOrders = (error?: string) => back("/inventory/orders", error);

/** Look at stock now and add anything low to the drafts (the same check pickups run). */
export async function checkStockNow() {
  await requireUser("MANAGER");
  await reorderCheck();
  toOrders();
}

/** Save quantities, vendor and note on an open order. Quantity 0 takes the line off. */
export async function savePurchaseOrder(form: FormData) {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const po = await loadPo(String(form.get("id")));
  if (po.status !== "DRAFT" && po.status !== "ORDERED") return toOrders("That order was already received or cancelled.");
  const lineRows = must(await sb.from("PurchaseOrderLine").select("id, supplyId, qty, supply:Supply(name)").eq("orderId", po.id), "order lines") as unknown as { id: string; supplyId: string; qty: number; supply: { name: string } }[];
  const changes: string[] = [];
  for (const l of lineRows) {
    const raw = form.get(`qty_${l.id}`);
    if (raw == null) continue;
    const q = Math.max(0, Math.min(9999, Math.floor(Number(raw) || 0)));
    if (q === l.qty) continue;
    if (q === 0) must(await sb.from("PurchaseOrderLine").delete().eq("id", l.id), "remove line");
    else must(await sb.from("PurchaseOrderLine").update({ qty: q }).eq("id", l.id), "save line");
    changes.push(`${l.supply.name} ${l.qty} → ${q}`);
  }
  const addId = s(form, "addSupplyId"), addQty = Math.floor(Number(form.get("addQty") || 0));
  if (addId && addQty > 0) {
    const sup = must(await sb.from("Supply").select("name, unitCost").eq("id", addId).single(), "supply") as { name: string; unitCost: number };
    must(await sb.from("PurchaseOrderLine").upsert({ orderId: po.id, supplyId: addId, qty: addQty, unitCost: sup.unitCost }, { onConflict: "orderId,supplyId" }), "add line");
    changes.push(`added ${addQty} ${sup.name}`);
  }
  const vendor = s(form, "vendor"), note = s(form, "note");
  if (vendor !== po.vendor || note !== po.note) {
    must(await sb.from("PurchaseOrder").update({ vendor, note }).eq("id", po.id), "save order");
    if (vendor !== po.vendor) changes.push(`vendor ${vendor ?? "none"}`);
  }
  if (changes.length) await audit(me, "stock.order", "PurchaseOrder", po.id, `${po.number} (${po.depot.name}): ${changes.join(", ")}`);
  toOrders();
}

/** Draft → ordered (sent to the supplier outside the app). */
export async function markOrdered(id: string) {
  const me = await requireUser("MANAGER");
  const po = await loadPo(id);
  if (po.status !== "DRAFT") return toOrders("Only a draft can be marked ordered.");
  const n = (await admin().from("PurchaseOrderLine").select("id", { count: "exact", head: true }).eq("orderId", id)).count ?? 0;
  if (!n) return toOrders("Add at least one item before marking the order as ordered.");
  must(await admin().from("PurchaseOrder").update({ status: "ORDERED", orderedAt: new Date().toISOString(), orderedById: me.id }).eq("id", id), "mark ordered");
  await audit(me, "stock.order", "PurchaseOrder", id, `${po.number} (${po.depot.name}) marked ordered`, { before: { status: po.status }, after: { status: "ORDERED" } });
  toOrders();
}

/** Ordered (or draft) → received: every line goes into stock at the depot, all at once. */
export async function markReceived(id: string) {
  const me = await requireUser("MANAGER");
  const po = await loadPo(id);
  const lineRows = must(await admin().from("PurchaseOrderLine").select("qty, unitCost, supply:Supply(name)").eq("orderId", id), "order lines") as unknown as { qty: number; unitCost: number; supply: { name: string } }[];
  if (!lineRows.length) return toOrders("This order has no items to receive.");
  const r = await admin().rpc("receive_purchase_order", { p_order: id, p_user: me.id });
  if (r.error) return toOrders(/already received or cancelled/.test(r.error.message) ? "This order was already received or cancelled." : `Couldn't receive the order: ${r.error.message}. Try again.`);
  const total = lineRows.reduce((t, l) => t + l.qty * Number(l.unitCost), 0);
  await audit(me, "stock.receive", "PurchaseOrder", id, `${po.number} received at ${po.depot.name}: ${lineRows.map((l) => `+${l.qty} ${l.supply.name}`).join(", ")} ($${total.toFixed(2)})`,
    { before: { status: po.status }, after: { status: "RECEIVED", items: lineRows.map((l) => ({ name: l.supply.name, qty: l.qty })) } });
  toOrders();
}

/** Cancel an order nobody will place (kept for the record, never deleted). */
export async function cancelPurchaseOrder(id: string) {
  const me = await requireUser("MANAGER");
  const po = await loadPo(id);
  if (po.status !== "DRAFT" && po.status !== "ORDERED") return toOrders("That order was already received or cancelled.");
  must(await admin().from("PurchaseOrder").update({ status: "CANCELLED" }).eq("id", id), "cancel order");
  await audit(me, "stock.order", "PurchaseOrder", id, `${po.number} (${po.depot.name}) cancelled`, { before: { status: po.status }, after: { status: "CANCELLED" } });
  toOrders();
}
