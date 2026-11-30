import "server-only";
import { admin, must } from "./supabase/server";
import { today } from "./format";
import { SERIES_WEEKS_AHEAD, addDays, seriesDates } from "./series";
import type { JobSeries } from "./types";

const horizon = () => addDays(today(), SERIES_WEEKS_AHEAD * 7);
/** The fields a series copies onto each of its visits. */
const visitFields = (s: JobSeries) => ({
  locationId: s.locationId, serviceTypeId: s.serviceTypeId, userId: s.userId, startTime: s.startTime,
  endTime: s.endTime, notes: s.notes, tasks: (s.tasks ?? []).map((t) => ({ label: t.label, done: false })),
});

/**
 * Make each active series' visits from today up to 8 weeks ahead. Slots that already have a visit
 * (even one moved, changed or cancelled on its own) are left alone, so this can run any number of
 * times; /api/cron runs it once a day. Returns how many visits were added.
 */
export async function topUpSeries(seriesIds?: string[]) {
  const sb = admin();
  let q = sb.from("JobSeries").select("*").eq("active", true);
  if (seriesIds) q = q.in("id", seriesIds);
  const all = must(await q, "series") as JobSeries[];
  let added = 0;
  for (const s of all) {
    const dates = seriesDates(s, today(), horizon());
    if (!dates.length) continue;
    const rows = dates.map((d) => ({ ...visitFields(s), date: d, seriesId: s.id, seriesDate: d, createdById: s.createdById }));
    const made = must(await sb.from("Assignment").upsert(rows, { onConflict: "seriesId,seriesDate", ignoreDuplicates: true }).select("id"), "series visits") as { id: string }[];
    added += made.length;
  }
  return added;
}

/** Future visits of a series that still follow it: scheduled, from today on, not changed on their own. */
async function followingVisits(seriesId: string) {
  return must(await admin().from("Assignment").select("id, seriesDate, date")
    .eq("seriesId", seriesId).eq("status", "SCHEDULED").eq("detached", false).gte("date", today()), "series visits") as { id: string; seriesDate: string; date: string }[];
}

/**
 * Take visits off the schedule. A visit nobody has touched yet (no check-in, time, briefing or
 * request) is a placeholder the series made, so it is removed; anything else is cancelled instead,
 * keeping its history.
 */
async function dropVisits(ids: string[]) {
  if (!ids.length) return { removed: 0, cancelled: 0 };
  const sb = admin();
  const [ci, te, jb, sc] = await Promise.all([
    sb.from("Checkin").select("assignmentId").in("assignmentId", ids),
    sb.from("TimeEntry").select("assignmentId").in("assignmentId", ids),
    sb.from("JobBriefing").select("assignmentId").in("assignmentId", ids),
    sb.from("ShiftClaim").select("assignmentId").in("assignmentId", ids),
  ]);
  const touched = new Set([ci, te, jb, sc].flatMap((r) => (must(r, "visit history") as { assignmentId: string }[]).map((x) => x.assignmentId)));
  const cancel = ids.filter((id) => touched.has(id)), remove = ids.filter((id) => !touched.has(id));
  if (remove.length) must(await sb.from("Assignment").delete().in("id", remove), "remove visits");
  if (cancel.length) must(await sb.from("Assignment").update({ status: "CANCELLED" }).in("id", cancel), "cancel visits");
  return { removed: remove.length, cancelled: cancel.length };
}

/**
 * After a series is edited: its future visits that still follow it take the new location, service,
 * person, times, notes and checklist; visits on dates the new pattern no longer has come off; new
 * dates are added. Visits changed on their own (detached) and past visits are never touched.
 */
export async function replanSeries(s: JobSeries) {
  const sb = admin();
  const future = await followingVisits(s.id);
  const keep = new Set(s.active ? seriesDates(s, today(), horizon()) : []);
  const stay = future.filter((v) => keep.has(v.seriesDate));
  const gone = future.filter((v) => !keep.has(v.seriesDate)).map((v) => v.id);
  if (stay.length) must(await sb.from("Assignment").update(visitFields(s)).in("id", stay.map((v) => v.id)), "update visits");
  const dropped = await dropVisits(gone);
  const added = s.active ? await topUpSeries([s.id]) : 0;
  return { updated: stay.length, ...dropped, added };
}
