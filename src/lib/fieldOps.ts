import "server-only";
import { admin, must } from "./supabase/server";
import { fenceCheck } from "./geo";
import { notifyLowStock } from "./notify";
import { reorderCheck } from "./purchasing";
import { afterCheckOut } from "./clientReports";
import type { Profile } from "./types";
import type { Assignment, Location, Sop, SupplyDepot } from "./types";
import { canWorkJob, visibleClientIds, visibleLocationIds } from "./access";
import { localDate } from "./format";
import { sopSteps } from "./sops";
import { jobBriefing, unackedRoomTasks } from "./briefing";
import { needsBriefing } from "./briefingRules";

/**
 * Field actions shared by the server actions (online) and /api/field (replaying actions a phone
 * saved while it had no signal). Each takes the time the action happened on the phone.
 */
export type Geo = { lat: number | null; lng: number | null; acc: number | null };
export type FieldOp =
  | { op: "checkIn"; assignmentId: string; geo: Geo; note?: string | null }
  | { op: "checkOut"; assignmentId: string; geo: Geo; note?: string | null }
  | { op: "startRoom"; assignmentId: string; roomId: string; /** "Got it": acknowledges this room's new tasks. */ ack?: boolean }
  | { op: "ackBriefing"; assignmentId: string }
  | { op: "stopRoom"; assignmentId: string }
  | { op: "setRoomTask"; assignmentId: string; roomId: string; label: string; done: boolean }
  | { op: "finishRoom"; assignmentId: string; roomId: string; labels: string[] }
  | { op: "setTask"; assignmentId: string; index: number; done: boolean }
  | { op: "clock"; on: boolean; geo: Geo }
  | { op: "break"; on: boolean }
  /** Tick or untick one typed step of an SOP (per person, SOP version and Chicago day). */
  | { op: "setSopStep"; sopId: string; step: number; done: boolean }
  /** Untick every step of an SOP for today. */
  | { op: "clearSop"; sopId: string }
  /** A cleaner's note on one room during a job; it stays with the room for the next visit. `id` makes a replay harmless. */
  | { op: "addRoomNote"; assignmentId: string; roomId: string; body: string; id?: string };

/** Load a job the person may work on: their own, or (managers) any job at a location they manage. */
export async function jobFor(user: Profile, assignmentId: string) {
  const a = must(await admin().from("Assignment").select("*, location:Location(*)").eq("id", assignmentId).single(), "job") as Assignment & { location: Location };
  if (!(await canWorkJob(user, a))) throw new FieldError("This work order isn't assigned to you. Ask your manager.");
  return a;
}

/**
 * Load an SOP the person may read, with the same rules as the SOPs page: company SOPs for
 * everyone; location SOPs where they may open the location; client SOPs where they may open the
 * client (field roles: a client of a location they may open).
 */
async function sopFor(user: Profile, sopId: string) {
  const sb = admin();
  const s = must(await sb.from("Sop").select("id, version, body, locationId, clientId").eq("id", sopId).maybeSingle(), "SOP") as Pick<Sop, "id" | "version" | "body" | "locationId" | "clientId"> | null;
  if (!s) throw new FieldError("This SOP was removed. Refresh the page.");
  const refuse = () => { throw new FieldError("This SOP isn't one you can see. Ask your manager."); };
  if (s.locationId) {
    const ids = await visibleLocationIds(user);
    if (ids && !ids.includes(s.locationId)) refuse();
  } else if (s.clientId) {
    let clients: (string | null)[] | null;
    if (user.role === "STAFF" || user.role === "TRAINER") {
      const ids = await visibleLocationIds(user);
      clients = ids ? (ids.length ? (must(await sb.from("Location").select("clientId").in("id", ids), "locations") as { clientId: string | null }[]).map((l) => l.clientId) : []) : null;
    } else clients = await visibleClientIds(user);
    if (clients && !clients.includes(s.clientId)) refuse();
  }
  return s;
}

/**
 * Before the assigned person works a room: what's new for the job must be acknowledged, and so must
 * any task in this room they haven't seen ("Got it, start this room" sends ack). Managers helping
 * on someone else's job are not held up.
 */
async function roomGate(a: Assignment & { location: Location }, userId: string, roomId: string, ack: boolean, atIso: string) {
  if (a.userId !== userId) return;
  const sb = admin();
  const done = must(await sb.from("JobBriefing").select("id").match({ assignmentId: a.id, userId }).maybeSingle(), "briefing");
  if (!done && needsBriefing({ acked: false, ...(await jobBriefing(a, a.location.clientId, userId)) })) throw new FieldError("Read and acknowledge what's new for this work order first.");
  const fresh = await unackedRoomTasks(roomId, a.serviceTypeId, userId);
  if (!fresh.length) return;
  if (!ack) throw new FieldError("This room has tasks you haven't seen yet. Open the room and acknowledge them first.");
  must(await sb.from("TaskAck").upsert(fresh.map((label) => ({ userId, roomId, label, assignmentId: a.id, ackedAt: atIso })), { onConflict: "userId,roomId,label", ignoreDuplicates: true }), "save acknowledgement");
}

/** An error worth showing the person as is (not a crash). */
export class FieldError extends Error {}

/** Clamp a phone's time: never in the future, never more than 7 days back. */
export function clampAt(at: string | number | undefined, now = Date.now()) {
  const t = at == null ? now : typeof at === "number" ? at : Date.parse(at);
  if (!Number.isFinite(t)) return new Date(now).toISOString();
  return new Date(Math.min(now, Math.max(now - 7 * 86400_000, t))).toISOString();
}

const rpcError = (e: unknown) => {
  const m = (e as Error).message ?? "";
  const known = m.match(/(Check out of your job before ending your day\.|Start your day before taking a break\.)/);
  if (known) throw new FieldError(known[1]);
  throw e;
};

export async function runFieldOp(user: Profile, f: FieldOp, atIso: string) {
  const sb = admin();
  switch (f.op) {
    case "checkIn":
    case "checkOut": {
      const a = await jobFor(user, f.assignmentId);
      if (f.op === "checkIn" && a.status === "CANCELLED") throw new FieldError("This work order was cancelled.");
      const fence = fenceCheck(f.geo, a.location);
      must(await sb.rpc(f.op === "checkIn" ? "site_check_in" : "site_check_out", {
        p_assignment: a.id, p_user: user.id, p_lat: f.geo.lat, p_lng: f.geo.lng, p_acc: f.geo.acc,
        p_distance: fence.distanceM, p_within: fence.withinFence, p_note: f.note ?? null, p_at: atIso,
      }), f.op === "checkIn" ? "check-in" : "check-out");
      // Client visit report (if the client gets them). Never fails the check-out.
      if (f.op === "checkOut") await afterCheckOut(a.id);
      return { assignmentId: a.id, withinFence: fence.withinFence };
    }
    case "ackBriefing": {
      // Start of the job: the assigned person confirms the SOPs and tasks that are new for them here.
      const a = await jobFor(user, f.assignmentId);
      const b = await jobBriefing(a, a.location.clientId, user.id);
      if (b.newSops.length) must(await sb.from("SopAck").upsert(b.newSops.map((x) => ({ sopId: x.id, userId: user.id, version: x.version })), { onConflict: "sopId,userId,version", ignoreDuplicates: true }), "mark SOPs read");
      must(await sb.from("JobBriefing").upsert({ assignmentId: a.id, userId: user.id, sopCount: b.newSops.length, taskCount: Object.values(b.newTasks).reduce((n, l) => n + l.length, 0), ackedAt: atIso }, { onConflict: "assignmentId,userId", ignoreDuplicates: true }), "save acknowledgement");
      return {};
    }
    case "startRoom":
    case "stopRoom": {
      const a = await jobFor(user, f.assignmentId);
      if (f.op === "startRoom") await roomGate(a, user.id, f.roomId, !!f.ack, atIso);
      must(await sb.rpc("start_room", { p_assignment: a.id, p_user: user.id, p_room: f.op === "startRoom" ? f.roomId : null, p_at: atIso }), "room timer");
      return {};
    }
    case "setRoomTask": {
      const a = await jobFor(user, f.assignmentId);
      if (f.done) must(await sb.from("RoomTaskCheck").upsert({ assignmentId: a.id, roomId: f.roomId, label: f.label, userId: user.id, doneAt: atIso }, { onConflict: "assignmentId,roomId,label", ignoreDuplicates: true }), "tick");
      else must(await sb.from("RoomTaskCheck").delete().match({ assignmentId: a.id, roomId: f.roomId, label: f.label }), "untick");
      return {};
    }
    case "finishRoom": {
      const a = await jobFor(user, f.assignmentId);
      const rows = f.labels.map((label) => ({ assignmentId: a.id, roomId: f.roomId, label, userId: user.id, doneAt: atIso }));
      if (rows.length) must(await sb.from("RoomTaskCheck").upsert(rows, { onConflict: "assignmentId,roomId,label", ignoreDuplicates: true }), "finish room");
      return {};
    }
    case "setTask": {
      const a = await jobFor(user, f.assignmentId);
      const tasks = a.tasks ?? [];
      if (tasks[f.index]) tasks[f.index].done = f.done;
      must(await sb.from("Assignment").update({ tasks }).eq("id", a.id), "save checklist");
      return {};
    }
    case "addRoomNote": {
      const a = await jobFor(user, f.assignmentId);
      const body = String(f.body ?? "").trim().slice(0, 1000);
      if (!body) throw new FieldError("Write the note first.");
      // The room must be on this job's floor plan.
      const room = must(await sb.from("Room").select("id, layout:Layout!inner(locationId)").eq("id", f.roomId).maybeSingle(), "room") as unknown as { id: string; layout: { locationId: string } } | null;
      if (!room || room.layout.locationId !== a.locationId) throw new FieldError("That room isn't on this work order's floor plan. Refresh the page.");
      const row = { roomId: room.id, assignmentId: a.id, userId: user.id, body, createdAt: atIso, ...(f.id ? { id: f.id } : {}) };
      must(await sb.from("RoomNote").upsert(row, { onConflict: "id", ignoreDuplicates: true }), "save room note");
      return {};
    }
    case "setSopStep":
    case "clearSop": {
      const s = await sopFor(user, f.sopId);
      const key = { userId: user.id, sopId: s.id, version: s.version, day: localDate(atIso) };
      if (f.op === "clearSop") {
        must(await sb.from("SopCheck").delete().match(key), "clear SOP ticks");
        return {};
      }
      if (!Number.isInteger(f.step) || f.step < 0 || f.step >= sopSteps(s.body).length) throw new FieldError("This SOP has changed since the page loaded. Refresh and tick the step again.");
      if (f.done) must(await sb.from("SopCheck").upsert({ ...key, step: f.step, doneAt: atIso }, { onConflict: "userId,sopId,version,step,day", ignoreDuplicates: true }), "tick SOP step");
      else must(await sb.from("SopCheck").delete().match({ ...key, step: f.step }), "untick SOP step");
      return {};
    }
    case "clock":
      await sb.rpc("shift_clock", { p_user: user.id, p_in: f.on, p_at: atIso, p_lat: f.geo.lat, p_lng: f.geo.lng }).then((r) => { if (r.error) rpcError(r.error); });
      return {};
    case "break":
      await sb.rpc("shift_break", { p_user: user.id, p_start: f.on, p_at: atIso }).then((r) => { if (r.error) rpcError(r.error); });
      return {};
  }
}

/**
 * Supply pickup (online only: it needs current stock). Returns whether it was inside the fence.
 * `assignmentId` (optional) ties the supplies to a job, so their cost shows on that visit and client.
 */
export async function pickup(user: Profile, depotId: string, geo: Geo, note: string | null, items: { supplyId: string; qty: number }[], assignmentId: string | null = null) {
  if (assignmentId) await jobFor(user, assignmentId); // only a job they may work on
  const depot = must(await admin().from("SupplyDepot").select("*").eq("id", depotId).single(), "pickup location") as SupplyDepot;
  const fence = fenceCheck(geo, depot);
  must(await admin().rpc("supply_pickup", {
    p_user: user.id, p_depot: depotId, p_lat: geo.lat, p_lng: geo.lng, p_acc: geo.acc,
    p_distance: fence.distanceM, p_within: fence.withinFence, p_note: note, p_items: items, p_assignment: assignmentId,
  }), "pickup");
  await notifyLowStock(depotId, items.map((i) => i.supplyId));
  await reorderCheck([depotId]);
  return fence;
}
