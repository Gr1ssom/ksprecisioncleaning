import "server-only";
import { cache } from "react";
import { notFound } from "next/navigation";
import { admin, must } from "./supabase/server";
import { today } from "./format";
import { isLead, type Role } from "./session";
import { clientInScope, locationInScope, resolveScope, type Scope, type ScopeRow } from "./scopeRules";

type Who = { id: string; role: Role };

/** The clients/locations this person is limited to; null = no limit. Owners are never limited. */
export const scopeOf = cache(async (userId: string, role: Role): Promise<Scope> => {
  if (role === "OWNER") return null;
  const sb = admin();
  const rows = must(await sb.from("UserScope").select("clientId, locationId").eq("userId", userId), "scope") as ScopeRow[];
  if (!rows.length) return null;
  const locations = must(await sb.from("Location").select("id, clientId"), "locations") as { id: string; clientId: string | null }[];
  return resolveScope(rows, locations);
});

/** Locations where this person has a job today or later, or one in progress. */
export const scheduledLocationIds = cache(async (userId: string): Promise<string[]> => {
  const rows = must(await admin().from("Assignment").select("locationId, status, date").eq("userId", userId).in("status", ["SCHEDULED", "IN_PROGRESS"]), "schedule") as { locationId: string; status: string; date: string }[];
  const t = today();
  return [...new Set(rows.filter((r) => r.status === "IN_PROGRESS" || r.date >= t).map((r) => r.locationId))];
});

/**
 * Location ids this person may open; null = every location.
 * Staff: only where they are scheduled (so site details can't be looked up afterwards).
 * Trainers: their scope plus where they are scheduled. Managers: their scope. Owners: all.
 */
export async function visibleLocationIds(user: Who): Promise<string[] | null> {
  if (user.role === "STAFF") return scheduledLocationIds(user.id);
  const scope = await scopeOf(user.id, user.role);
  if (!scope) return null;
  if (user.role === "TRAINER") return [...new Set([...scope.locationIds, ...(await scheduledLocationIds(user.id))])];
  return scope.locationIds;
}

/** Client ids a manager may open; null = every client. Field roles have no client access at all. */
export async function visibleClientIds(user: Who): Promise<string[] | null> {
  const scope = await scopeOf(user.id, user.role);
  return scope ? scope.clientIds : null;
}

export async function canOpenLocation(user: Who, locationId: string | null | undefined) {
  const ids = await visibleLocationIds(user);
  return !ids || (!!locationId && ids.includes(locationId));
}
export async function canOpenClient(user: Who, clientId: string | null | undefined) {
  return clientInScope(await scopeOf(user.id, user.role), clientId);
}
/** For pages: 404 instead of showing a location outside what this person may open. */
export async function requireLocation(user: Who, locationId: string | null | undefined) {
  if (!(await canOpenLocation(user, locationId))) notFound();
}
/** For manager actions: stop with a plain message when a location is outside what they manage. */
export async function assertLocation(user: Who, locationId: string | null | undefined) {
  if (!(await locationManageable(user, locationId))) throw new Error("That location is outside the clients and locations you manage. Ask the owner.");
}
/** Same, starting from a job. */
export async function assertJob(user: Who, assignmentId: string) {
  const a = must(await admin().from("Assignment").select("locationId").eq("id", assignmentId).single(), "job") as { locationId: string };
  await assertLocation(user, a.locationId);
}
/** For manager actions: is this location inside their scope? (Schedule doesn't count here.) */
export async function locationManageable(user: Who, locationId: string | null | undefined) {
  return isLead(user.role) && locationInScope(await scopeOf(user.id, user.role), locationId);
}

type JobRef = { userId: string | null; locationId: string };
/**
 * May this person open a job? Their own always. Open shifts: field roles within their scope.
 * Other people's jobs: trainers and managers within their scope, owners always.
 */
export async function canOpenJob(user: Who, job: JobRef) {
  if (job.userId === user.id || user.role === "OWNER") return true;
  const scope = await scopeOf(user.id, user.role);
  if (user.role === "STAFF") return job.userId === null && locationInScope(scope, job.locationId);
  return locationInScope(scope, job.locationId);
}
/** May this person check in, run timers and tick tasks on a job? The assignee, or a manager in scope. */
export async function canWorkJob(user: Who, job: JobRef) {
  if (job.userId === user.id) return true;
  return locationManageable(user, job.locationId);
}

/**
 * Narrow a query to the locations this person may see. `col` is the location-id column
 * (use "id" on Location itself). No-op when they have no limit.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function onlyLocations<Q extends { in: (col: string, values: string[]) => any }>(q: Q, ids: string[] | null, col = "locationId"): Q {
  return ids ? q.in(col, ids) : q;
}
