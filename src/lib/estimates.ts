import "server-only";
import { admin, must } from "./supabase/server";
import { today } from "./format";
import { appliesTo, normalizeTasks } from "./tasks";
import { estimateMinutes, type Estimate } from "./estimate";
import type { Room, RoomTypeTask } from "./types";

/** Key for an estimate: one per location and service type. */
export const estKey = (locationId: string, serviceTypeId: string | null) => `${locationId}|${serviceTypeId ?? ""}`;

type Past = {
  locationId: string; serviceTypeId: string | null;
  timeEntry: { clockIn: string; clockOut: string | null } | { clockIn: string; clockOut: string | null }[] | null;
  roomSessions: { startedAt: string; endedAt: string | null }[];
};

/**
 * Expected visit length for each (location, service): past completed visits from the last year
 * (job time on site, else the sum of closed room timers), newest first, else the floor plan's
 * task minutes for that service. See estimateMinutes() for the rule.
 */
export async function estimatesFor(pairs: { locationId: string; serviceTypeId: string | null }[]): Promise<Map<string, Estimate>> {
  const out = new Map<string, Estimate>();
  const locIds = [...new Set(pairs.map((p) => p.locationId))];
  if (!locIds.length) return out;
  const sb = admin();
  const [pr, lr, cr] = await Promise.all([
    sb.from("Assignment").select("locationId, serviceTypeId, date, timeEntry:TimeEntry(clockIn, clockOut), roomSessions:RoomSession(startedAt, endedAt)")
      .in("locationId", locIds).eq("status", "COMPLETED").gte("date", today(-365)).order("date", { ascending: false }).limit(2000),
    sb.from("Layout").select("locationId, rooms:Room(type, customTasks)").in("locationId", locIds),
    sb.from("RoomTypeTask").select("roomType, serviceTypeIds, minutes"),
  ]);
  const past = must(pr, "past visits") as Past[];
  const layouts = must(lr, "floor plans") as { locationId: string; rooms: Pick<Room, "type" | "customTasks">[] }[];
  const common = must(cr, "room tasks") as Pick<RoomTypeTask, "roomType" | "serviceTypeIds" | "minutes">[];

  const history = new Map<string, number[]>();
  for (const v of past) {
    const te = Array.isArray(v.timeEntry) ? v.timeEntry[0] : v.timeEntry;
    let min = te?.clockOut ? (Date.parse(te.clockOut) - Date.parse(te.clockIn)) / 60000 : 0;
    if (!min) min = v.roomSessions.reduce((s, r) => s + (r.endedAt ? (Date.parse(r.endedAt) - Date.parse(r.startedAt)) / 60000 : 0), 0);
    if (min <= 0) continue;
    const k = estKey(v.locationId, v.serviceTypeId);
    history.set(k, [...(history.get(k) ?? []), min]);
  }
  const taskMinutes = (locationId: string, serviceTypeId: string | null) => {
    let m = 0;
    for (const l of layouts.filter((x) => x.locationId === locationId)) for (const r of l.rooms) {
      for (const c of common) if (c.roomType === r.type && appliesTo(c, serviceTypeId)) m += c.minutes ?? 0;
      for (const t of normalizeTasks(r.customTasks)) if (appliesTo(t, serviceTypeId)) m += t.minutes ?? 0;
    }
    return m;
  };
  for (const p of pairs) {
    const k = estKey(p.locationId, p.serviceTypeId);
    if (!out.has(k)) out.set(k, estimateMinutes(history.get(k) ?? [], taskMinutes(p.locationId, p.serviceTypeId)));
  }
  return out;
}
