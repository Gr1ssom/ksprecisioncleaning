import "server-only";
import { admin, must } from "./supabase/server";
import { notify } from "./notify";
import { scopeOf } from "./access";
import { locationInScope } from "./scopeRules";
import { parseTemplate } from "./templates";
import { describeSeries, patternFromChoice } from "./series";
import { topUpSeries } from "./seriesJobs";
import { fmtDate } from "./format";
import { trainedFor, trainingProblem } from "./training";
import type { Role } from "./session";

export type Booking = { locationId: string; serviceTypeId: string | null; date: string; startTime: string | null; repeat: string; notes: string | null; createdById: string | null };

/**
 * Book a visit (or a repeating series) at a location, filling the rest from the location's job
 * template: usual cleaner (if still active and allowed there), end time, checklist. Without a
 * usual cleaner it is an open shift and the staff who may work there are told.
 */
export async function bookVisit(b: Booking): Promise<{ assignmentId: string | null; seriesId: string | null; summary: string }> {
  const sb = admin();
  const loc = must(await sb.from("Location").select("name, jobTemplate").eq("id", b.locationId).single(), "location") as { name: string; jobTemplate: unknown };
  const t = parseTemplate(loc.jobTemplate);
  let userId = t?.userId ?? null;
  if (userId) {
    const u = must(await sb.from("User").select("role, active").eq("id", userId).maybeSingle(), "cleaner") as { role: Role; active: boolean } | null;
    if (!u?.active || !locationInScope(await scopeOf(userId, u.role), b.locationId) || (await trainingProblem(userId, b.locationId))) userId = null;
  }
  let serviceTypeId = b.serviceTypeId ?? t?.serviceTypeId ?? null;
  if (!serviceTypeId) serviceTypeId = (must(await sb.from("ServiceType").select("id").eq("active", true).order("sortOrder").limit(1), "services") as { id: string }[])[0]?.id ?? null;
  const fields = {
    locationId: b.locationId, serviceTypeId, userId, startTime: b.startTime ?? t?.startTime ?? "09:00", endTime: t?.endTime ?? null,
    notes: [t?.notes, b.notes].filter(Boolean).join("\n") || null, tasks: (t?.tasks ?? []).map((label) => ({ label, done: false })),
  };
  const pattern = patternFromChoice(b.repeat, b.date);
  let assignmentId: string | null = null, seriesId: string | null = null, summary: string;
  if (pattern) {
    const s = must(await sb.from("JobSeries").insert({ ...fields, ...pattern, startDate: b.date, createdById: b.createdById }).select("id").single(), "book series") as { id: string };
    seriesId = s.id;
    await topUpSeries([s.id]);
    summary = `${describeSeries({ ...pattern, startDate: b.date })} at ${fields.startTime}, from ${fmtDate(b.date)}`;
  } else {
    const a = must(await sb.from("Assignment").insert({ ...fields, date: b.date, createdById: b.createdById }).select("id").single(), "book visit") as { id: string };
    assignmentId = a.id;
    summary = `${fmtDate(b.date)} at ${fields.startTime}`;
  }
  const url = assignmentId ? `/jobs/${assignmentId}` : "/jobs";
  if (userId) await notify([userId], { kind: "job", title: `New work order: ${loc.name}`, body: summary, url });
  else {
    const field = must(await sb.from("User").select("id, role").eq("active", true).in("role", ["STAFF", "TRAINER"]), "staff") as { id: string; role: Role }[];
    const inScope = (await Promise.all(field.map(async (u) => (locationInScope(await scopeOf(u.id, u.role), b.locationId) ? u : null)))).filter((x): x is (typeof field)[number] => !!x);
    const ok = (await trainedFor(inScope, b.locationId)).map((u) => u.id);
    await notify(ok, { kind: "open_shift", title: `Open shift: ${loc.name}`, body: `${summary}. Ask for it if you can take it.`, url: assignmentId ? url : "/jobs?who=open" });
  }
  return { assignmentId, seriesId, summary };
}
