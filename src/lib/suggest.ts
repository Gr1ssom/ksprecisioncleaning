import "server-only";
import { admin, must } from "./supabase/server";
import { getRules } from "./settings";
import { scopeOf } from "./access";
import { locationInScope } from "./scopeRules";
import { weekHours, weekOf } from "./work";
import { estimatesFor, estKey } from "./estimates";
import { loadHours, type Estimate } from "./estimate";
import { rankPeople, type Fit, type PersonDay } from "./schedule";
import type { Availability, TimeOffRow } from "./worktime";
import type { Role } from "./session";
import { getTrainingRule, signedOffAt } from "./training";
import { trainingFit } from "./trainingRules";

export type JobDraft = { id?: string; locationId: string; serviceTypeId: string | null; date: string; startTime: string; endTime: string | null };

/**
 * Staff and trainers ranked for a job: everyone active who may work at that location (scope), scored on time
 * off, availability, overlapping jobs, projected week hours (worked so far + estimated hours of
 * their jobs still to come) and straight-line distance from their other jobs that day.
 */
export async function suggestPeople(job: JobDraft): Promise<{ fits: Fit[]; est: Estimate; hours: number }> {
  const sb = admin();
  const { monday, sunday } = weekOf(job.date);
  const [ur, loc, rules] = await Promise.all([
    // The people who do the cleaning: staff and trainers (managers and owners can still be picked by hand).
    sb.from("User").select("id, name, role").eq("active", true).in("role", ["STAFF", "TRAINER"]).order("name"),
    sb.from("Location").select("latitude, longitude").eq("id", job.locationId).single(),
    getRules(),
  ]);
  const everyone = must(ur, "team") as { id: string; name: string; role: Role }[];
  const people = (await Promise.all(everyone.map(async (u) => (locationInScope(await scopeOf(u.id, u.role), job.locationId) ? u : null)))).filter((u): u is (typeof everyone)[number] => !!u);
  const ids = people.map((p) => p.id);
  if (!ids.length) return { fits: [], est: null, hours: 0 };
  const site = must(loc, "location") as { latitude: number | null; longitude: number | null };
  const [tr, ar, jr, worked, rule, signed] = await Promise.all([
    sb.from("TimeOff").select("userId, startDate, endDate, status").in("userId", ids).lte("startDate", job.date).gte("endDate", job.date),
    sb.from("Availability").select("userId, weekday, available, startTime, endTime").in("userId", ids),
    sb.from("Assignment").select("id, userId, locationId, serviceTypeId, date, startTime, endTime, status, location:Location(latitude, longitude)")
      .in("userId", ids).gte("date", monday).lte("date", sunday).in("status", ["SCHEDULED", "IN_PROGRESS"]),
    weekHours(ids, job.date),
    getTrainingRule(),
    signedOffAt(ids, job.locationId),
  ]);
  type J = { id: string; userId: string; locationId: string; serviceTypeId: string | null; date: string; startTime: string; endTime: string | null; status: string; location: { latitude: number | null; longitude: number | null } };
  const jobs = (must(jr, "jobs") as unknown as J[]).filter((j) => j.id !== job.id);
  const ests = await estimatesFor([...jobs, job]);
  const est = ests.get(estKey(job.locationId, job.serviceTypeId)) ?? null;
  const timeOff = must(tr, "time off") as (TimeOffRow & { userId: string })[];
  const avail = must(ar, "availability") as (Availability & { userId: string })[];
  const days: PersonDay[] = people.map((p) => {
    const mine = jobs.filter((j) => j.userId === p.id);
    // Still to come this week: scheduled jobs (in-progress ones are already in worked hours).
    const upcoming = mine.filter((j) => j.status === "SCHEDULED").reduce((s, j) => s + loadHours(j, ests.get(estKey(j.locationId, j.serviceTypeId)) ?? null), 0);
    return {
      id: p.id, name: p.name,
      timeOff: timeOff.filter((t) => t.userId === p.id), availability: avail.filter((a) => a.userId === p.id),
      otherJobs: mine.filter((j) => j.date === job.date).map((j) => ({ ...j, lat: j.location.latitude, lng: j.location.longitude })),
      weekHours: (worked[p.id] ?? 0) + upcoming,
      training: trainingFit(rule, p.role, signed.has(p.id)),
    };
  });
  const hours = loadHours(job, est);
  return { fits: rankPeople(job, hours, { lat: site.latitude, lng: site.longitude }, days, rules.overtimeHours), est, hours };
}
