"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { fenceCheck } from "@/lib/geo";
import { uploadImage } from "@/lib/storage";
import type { Assignment, Location, SupplyDepot } from "@/lib/types";
import { canWorkJob, scopeOf } from "@/lib/access";
import { locationInScope } from "@/lib/scopeRules";
import { jobBriefing, unackedRoomTasks } from "@/lib/briefing";
import { needsBriefing } from "@/lib/briefingRules";
import { audit } from "@/lib/audit";
import { today } from "@/lib/format";

const num = (v: FormDataEntryValue | null) => (v === null || v === "" ? null : Number(v));
const geo = (f: FormData) => ({ lat: num(f.get("lat")), lng: num(f.get("lng")), acc: num(f.get("acc")) });
const str = (f: FormData, k: string) => (String(f.get(k) ?? "").trim() || null);

/** Load a job the current user may work on: their own, or (managers) any job at a location they manage. */
async function canTouch(assignmentId: string) {
  const user = await requireUser();
  const a = must(await admin().from("Assignment").select("*, location:Location(*)").eq("id", assignmentId).single(), "job") as Assignment & { location: Location };
  if (!(await canWorkJob(user, a))) throw new Error(a.userId ? "This job is assigned to someone else." : "Claim this open shift first, then check in.");
  return { user, a };
}

type Result = { error?: string };

/** Take an open shift. Whoever taps first gets it; the update only matches while nobody holds it. */
export async function claimShift(assignmentId: string): Promise<Result> {
  const user = await requireUser();
  const sb = admin();
  const job = must(await sb.from("Assignment").select("id, userId, status, date, locationId, location:Location(name)").eq("id", assignmentId).maybeSingle(), "job") as unknown as
    (Pick<Assignment, "id" | "userId" | "status" | "date" | "locationId"> & { location: { name: string } }) | null;
  if (!job) return { error: "That shift no longer exists." };
  if (!locationInScope(await scopeOf(user.id, user.role), job.locationId)) return { error: "That shift is at a location you aren't set up for. Ask your manager." };
  if (job.status !== "SCHEDULED" || job.date < today()) return { error: "That shift is no longer open." };
  const got = must(await sb.from("Assignment").update({ userId: user.id }).eq("id", assignmentId).is("userId", null).eq("status", "SCHEDULED").select("id"), "claim shift") as { id: string }[];
  if (!got.length) return { error: "Someone else just took that shift." };
  await audit(user, "job.claim", "Assignment", assignmentId, `${user.name} claimed the open shift at ${job.location.name} on ${job.date}`, { before: { userId: null }, after: { userId: user.id } });
  revalidatePath("/", "layout");
  return {};
}

/**
 * Start of a job: the assigned person acknowledges what is new for them here (SOPs added or changed,
 * and tasks added to rooms). Marks those SOPs as read; tasks are acknowledged again room by room.
 */
export async function ackJobBriefing(assignmentId: string): Promise<Result> {
  const { user, a } = await canTouch(assignmentId);
  const b = await jobBriefing(a, a.location.clientId, user.id);
  const sb = admin();
  if (b.newSops.length) must(await sb.from("SopAck").upsert(b.newSops.map((s) => ({ sopId: s.id, userId: user.id, version: s.version })), { onConflict: "sopId,userId,version", ignoreDuplicates: true }), "mark SOPs read");
  must(await sb.from("JobBriefing").upsert({ assignmentId: a.id, userId: user.id, sopCount: b.newSops.length, taskCount: Object.values(b.newTasks).reduce((n, l) => n + l.length, 0) }, { onConflict: "assignmentId,userId", ignoreDuplicates: true }), "save acknowledgement");
  revalidatePath(`/jobs/${a.id}`);
  return {};
}

/** Rules for the assigned person before they work a room. Managers helping on a job are not held up. */
async function roomGate(a: Assignment & { location: Location }, userId: string, roomId: string, ack: boolean): Promise<string | null> {
  if (a.userId !== userId) return null;
  const done = must(await admin().from("JobBriefing").select("id").match({ assignmentId: a.id, userId }).maybeSingle(), "briefing");
  if (!done && needsBriefing({ acked: false, ...(await jobBriefing(a, a.location.clientId, userId)) })) return "Read and acknowledge what's new for this job first.";
  const fresh = await unackedRoomTasks(roomId, a.serviceTypeId, userId);
  if (!fresh.length) return null;
  if (!ack) return "This room has tasks you haven't seen yet. Acknowledge them first.";
  must(await admin().from("TaskAck").upsert(fresh.map((label) => ({ userId, roomId, label, assignmentId: a.id })), { onConflict: "userId,roomId,label", ignoreDuplicates: true }), "save acknowledgement");
  return null;
}

/** Supply pickup check-in: GPS-verified at the depot + decrements stock (one transaction). */
export async function supplyPickup(form: FormData) {
  const user = await requireUser();
  const depotId = String(form.get("depotId"));
  const depot = must(await admin().from("SupplyDepot").select("*").eq("id", depotId).single(), "pickup location") as SupplyDepot;
  const g = geo(form);
  const fence = fenceCheck(g, depot);
  const items = [...form.entries()]
    .filter(([k, v]) => k.startsWith("qty_") && Number(v) > 0)
    .map(([k, v]) => ({ supplyId: k.slice(4), qty: Math.floor(Number(v)) }));
  must(await admin().rpc("supply_pickup", {
    p_user: user.id, p_depot: depotId, p_lat: g.lat, p_lng: g.lng, p_acc: g.acc,
    p_distance: fence.distanceM, p_within: fence.withinFence, p_note: str(form, "note"), p_items: items,
  }), "pickup");
  revalidatePath("/", "layout");
  redirect(`/checkin?done=pickup&fence=${fence.withinFence ?? "na"}`);
}

export async function siteCheckIn(form: FormData) {
  const { user, a } = await canTouch(String(form.get("assignmentId")));
  const g = geo(form);
  const fence = fenceCheck(g, a.location);
  must(await admin().rpc("site_check_in", {
    p_assignment: a.id, p_user: user.id, p_lat: g.lat, p_lng: g.lng, p_acc: g.acc,
    p_distance: fence.distanceM, p_within: fence.withinFence, p_note: str(form, "note"),
  }), "check-in");
  revalidatePath("/", "layout");
  redirect(`/jobs/${a.id}`);
}

export async function siteCheckOut(form: FormData) {
  const { user, a } = await canTouch(String(form.get("assignmentId")));
  const g = geo(form);
  const fence = fenceCheck(g, a.location);
  must(await admin().rpc("site_check_out", {
    p_assignment: a.id, p_user: user.id, p_lat: g.lat, p_lng: g.lng, p_acc: g.acc,
    p_distance: fence.distanceM, p_within: fence.withinFence, p_note: str(form, "note"),
  }), "check-out");
  revalidatePath("/", "layout");
  redirect(`/jobs/${a.id}?done=1`);
}

export async function toggleTask(assignmentId: string, index: number) {
  const { a } = await canTouch(assignmentId);
  const tasks = a.tasks ?? [];
  if (tasks[index]) tasks[index].done = !tasks[index].done;
  must(await admin().from("Assignment").update({ tasks }).eq("id", a.id), "save checklist");
  revalidatePath(`/jobs/${a.id}`);
}

/** Start the timer for a room. Only one room runs at a time per person per job. */
export async function startRoom(assignmentId: string, roomId: string, ack = false): Promise<Result> {
  const { user, a } = await canTouch(assignmentId);
  const blocked = await roomGate(a, user.id, roomId, ack);
  if (blocked) { revalidatePath(`/jobs/${a.id}`); return { error: blocked }; }
  must(await admin().rpc("start_room", { p_assignment: a.id, p_user: user.id, p_room: roomId }), "start room");
  revalidatePath(`/jobs/${a.id}`);
  return {};
}

export async function stopRoom(assignmentId: string) {
  const { user, a } = await canTouch(assignmentId);
  must(await admin().rpc("start_room", { p_assignment: a.id, p_user: user.id, p_room: null }), "stop room");
  revalidatePath(`/jobs/${a.id}`);
}

export async function toggleRoomTask(assignmentId: string, roomId: string, label: string) {
  const { user, a } = await canTouch(assignmentId);
  if (await roomGate(a, user.id, roomId, false)) { revalidatePath(`/jobs/${a.id}`); return; }
  const sb = admin();
  const existing = must(await sb.from("RoomTaskCheck").select("id").match({ assignmentId: a.id, roomId, label }).maybeSingle(), "task");
  if (existing) must(await sb.from("RoomTaskCheck").delete().eq("id", (existing as { id: string }).id), "untick");
  else must(await sb.from("RoomTaskCheck").insert({ assignmentId: a.id, roomId, label, userId: user.id }), "tick");
  revalidatePath(`/jobs/${a.id}`);
}

/** Tick every remaining task in a room at once. */
export async function finishRoom(assignmentId: string, roomId: string, labels: string[]) {
  const { user, a } = await canTouch(assignmentId);
  if (await roomGate(a, user.id, roomId, false)) { revalidatePath(`/jobs/${a.id}`); return; }
  const rows = labels.map((label) => ({ assignmentId: a.id, roomId, label, userId: user.id }));
  if (rows.length) must(await admin().from("RoomTaskCheck").upsert(rows, { onConflict: "assignmentId,roomId,label", ignoreDuplicates: true }), "finish room");
  revalidatePath(`/jobs/${a.id}`);
}

/** Before/after photo for a room on a job (stored in Supabase Storage). */
export async function addRoomPhoto(form: FormData) {
  const { user, a } = await canTouch(String(form.get("assignmentId")));
  const roomId = String(form.get("roomId"));
  const kind = form.get("kind") === "before" ? "before" : "after";
  const file = form.get("photo");
  if (!(file instanceof File) || !file.size) return;
  const path = await uploadImage(file, `jobs/${a.id}/${roomId}`);
  must(await admin().from("RoomPhoto").insert({ assignmentId: a.id, roomId, userId: user.id, kind, path }), "save photo");
  revalidatePath(`/jobs/${a.id}`);
}

export async function reportIssue(form: FormData) {
  const user = await requireUser();
  const photo = form.get("photo");
  const photoPath = photo instanceof File && photo.size > 0 ? await uploadImage(photo, "issues") : null;
  must(await admin().from("Issue").insert({
    title: String(form.get("title")), detail: str(form, "detail"), locationId: str(form, "locationId"), reportedById: user.id, photoPath,
  }), "report issue");
  revalidatePath("/", "layout");
  redirect(str(form, "back") ?? "/issues");
}

export async function ackSop(sopId: string) {
  const user = await requireUser();
  const sop = must(await admin().from("Sop").select("version").eq("id", sopId).single(), "SOP") as { version: number };
  must(await admin().from("SopAck").upsert({ sopId, userId: user.id, version: sop.version }, { onConflict: "sopId,userId,version", ignoreDuplicates: true }), "mark read");
  revalidatePath("/sops");
}
