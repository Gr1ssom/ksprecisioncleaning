"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { fmtDate, fromLocalInput, today } from "@/lib/format";
import { recordRate } from "@/lib/payRates";
import { notify, notifyLowStock } from "@/lib/notify";
import { clashesFor } from "@/lib/work";
import { removeImages, uploadDataUrl, uploadDoc } from "@/lib/storage";
import { cleanLink, parseScope, sopFileProblem } from "@/lib/sops";
import { geocode } from "@/lib/geocode";
import { saveScope } from "@/lib/scopeAdmin";
import { canOpenClient, locationManageable, scopeOf } from "@/lib/access";
import { locationInScope } from "@/lib/scopeRules";
import { isLead } from "@/lib/session";
import { audit, diff } from "@/lib/audit";
import type { Role } from "@/lib/session";
import { assignableRoles, canManage } from "@/lib/team";
import type { Assignment, Profile, TaskDef } from "@/lib/types";
import { getRules, setSettings } from "@/lib/settings";
import { saveSeries } from "./plan";
import { reorderCheck } from "@/lib/purchasing";
import { trainedFor, trainingProblem } from "@/lib/training";
import { parseQuiz } from "@/lib/trainingRules";
import type { Rules } from "@/lib/worktime";

const s = (f: FormData, k: string) => (String(f.get(k) ?? "").trim() || null);
const n = (f: FormData, k: string) => { const v = s(f, k); return v == null ? null : Number(v); };
const lines = (v: string | null) => (v ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
const done = (path: string) => { revalidatePath("/", "layout"); redirect(path); };

/** Managers limited to some clients/locations can't change anything outside them. */
async function guardLocation(me: Profile, locationId: string | null | undefined) {
  if (!(await locationManageable(me, locationId))) throw new Error("That location is outside the clients and locations you manage. Ask the owner.");
}
async function guardClient(me: Profile, clientId: string | null | undefined) {
  if (!isLead(me.role) || !(await canOpenClient(me, clientId))) throw new Error("That client is outside the clients and locations you manage. Ask the owner.");
}

// ---------- Assignments ----------
export async function saveAssignment(form: FormData) {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const id = s(form, "id");
  const data = {
    locationId: String(form.get("locationId")),
    serviceTypeId: s(form, "serviceTypeId"),
    userId: s(form, "userId"),
    date: String(form.get("date")),
    startTime: String(form.get("startTime") || "09:00"),
    endTime: s(form, "endTime"),
    notes: s(form, "notes"),
  };
  const backTo = id ? `/jobs/${id}/edit` : "/jobs/new";
  // "Repeats" on a new job makes a series (its visits are made ahead; see saveSeries); on an
  // existing one-off job it turns the job into the first visit of a new series.
  const repeat = String(form.get("repeat") ?? "once");
  if (repeat !== "once") return saveSeries(form);
  if (!(await locationManageable(me, data.locationId))) redirect(`${backTo}?error=${encodeURIComponent("That location is outside the clients and locations you manage.")}`);
  if (data.userId) {
    // People limited to certain places can only be given jobs there.
    const who = must(await sb.from("User").select("name, role").eq("id", data.userId).single(), "team member") as Pick<Profile, "name" | "role">;
    if (!locationInScope(await scopeOf(data.userId, who.role), data.locationId))
      redirect(`${backTo}?error=${encodeURIComponent(`${who.name} is limited to other locations. Pick someone else, or change their limit on the Team page.`)}`);
    // Sign-offs (when the owner requires them) only stop a new person or a new place, not edits to an existing job.
    const prev = id ? must(await sb.from("Assignment").select("userId, locationId").eq("id", id).single(), "job") as { userId: string | null; locationId: string } : null;
    const untrained = !prev || prev.userId !== data.userId || prev.locationId !== data.locationId ? await trainingProblem(data.userId, data.locationId) : null;
    if (untrained) redirect(`${backTo}?error=${encodeURIComponent(untrained)}`);
  }
  const taskLabels = lines(s(form, "tasks"));
  const loc = must(await sb.from("Location").select("name").eq("id", data.locationId).single(), "location") as { name: string };
  const when = `${fmtDate(data.date)} at ${data.startTime}`;
  if (id) {
    const prev = must(await sb.from("Assignment").select("tasks, userId, date, startTime, endTime, locationId, serviceTypeId, notes, seriesId").eq("id", id).single(), "job") as Pick<Assignment, "tasks" | "userId" | "date" | "startTime" | "endTime" | "locationId" | "serviceTypeId" | "notes"> & { seriesId: string | null };
    await guardLocation(me, prev.locationId);
    const tasks = taskLabels.map((label) => ({ label, done: prev.tasks?.find((t) => t.label === label)?.done ?? false }));
    // A series visit changed here no longer follows the series (series edits leave it alone).
    const changed = (Object.keys(data) as (keyof typeof data)[]).some((k) => (data[k] ?? null) !== (prev[k] ?? null)) || taskLabels.join("\n") !== (prev.tasks ?? []).map((t) => t.label).join("\n");
    must(await sb.from("Assignment").update({ ...data, tasks, ...(prev.seriesId && changed ? { detached: true } : {}) }).eq("id", id), "save job");
    if (prev.userId !== data.userId) {
      await notify([data.userId], { kind: "job", title: `New work order: ${loc.name}`, body: when, url: `/jobs/${id}` });
      await notify([prev.userId], { kind: "job", title: `Work order moved to someone else: ${loc.name}`, body: `${fmtDate(prev.date)} at ${prev.startTime}`, url: "/jobs" });
    } else if (prev.date !== data.date || prev.startTime !== data.startTime || prev.locationId !== data.locationId) {
      await notify([data.userId], { kind: "job", title: `Work order changed: ${loc.name}`, body: `Now ${when}.`, url: `/jobs/${id}` });
    }
    return done(`/jobs/${id}`);
  }
  const tasks = taskLabels.map((label) => ({ label, done: false }));
  const made = must(await sb.from("Assignment").insert([{ ...data, tasks, createdById: me.id }]).select("id"), "create job") as { id: string }[];
  if (data.userId) {
    await notify([data.userId], { kind: "job", title: `New work order: ${loc.name}`, body: when, url: `/jobs/${made[0].id}` });
    // Show the first visit if anything clashes (time off, availability, overlap, overtime).
    if ((await clashesFor({ ...data, id: made[0].id }, data.userId)).length) return done(`/jobs/${made[0].id}`);
  } else {
    // Tell the people who could take it: staff and trainers not limited away from this location.
    const field = must(await sb.from("User").select("id, role").eq("active", true).in("role", ["STAFF", "TRAINER"]), "staff") as { id: string; role: Role }[];
    const staff = await trainedFor((await Promise.all(field.map(async (u) => (locationInScope(await scopeOf(u.id, u.role), data.locationId) ? u : null)))).filter((u): u is { id: string; role: Role } => !!u), data.locationId);
    await notify(staff.map((u) => u.id), { kind: "open_shift", title: `Open shift: ${loc.name}`, body: `${when}. Ask for it if you can take it.`, url: `/jobs/${made[0].id}` });
  }
  done("/jobs");
}

export async function setAssignmentStatus(id: string, status: "SCHEDULED" | "CANCELLED" | "MISSED" | "COMPLETED") {
  const me = await requireUser("MANAGER");
  const prev = must(await admin().from("Assignment").select("status, date, locationId, location:Location(name)").eq("id", id).single(), "job") as unknown as { status: string; date: string; locationId: string; location: { name: string } };
  await guardLocation(me, prev.locationId);
  must(await admin().from("Assignment").update({ status }).eq("id", id), "update job");
  if (status === "CANCELLED") {
    const j = must(await admin().from("Assignment").select("userId, startTime").eq("id", id).single(), "job") as { userId: string | null; startTime: string };
    await notify([j.userId], { kind: "job", title: `Work order cancelled: ${prev.location.name}`, body: `${fmtDate(prev.date)} at ${j.startTime}`, url: `/jobs/${id}` });
  }
  await audit(me, "job.status", "Assignment", id, `Work order at ${prev.location.name} on ${prev.date}: ${prev.status.toLowerCase()} → ${status.toLowerCase()}`, { before: { status: prev.status }, after: { status } });
  revalidatePath("/", "layout");
}

// ---------- Locations / SOPs ----------
export async function saveLocation(form: FormData) {
  const me = await requireUser("MANAGER");
  const id = s(form, "id");
  const data = {
    name: String(form.get("name")), address: String(form.get("address")),
    latitude: n(form, "latitude"), longitude: n(form, "longitude"), geofenceM: n(form, "geofenceM") ?? 150,
    accessNotes: s(form, "accessNotes"), clientId: s(form, "clientId"), active: form.get("active") !== "off",
  };
  const sb = admin();
  if (id) await guardLocation(me, id);
  const myScope = await scopeOf(me.id, me.role);
  if (myScope && data.clientId && !myScope.clientIds.includes(data.clientId)) throw new Error("That client is outside the clients and locations you manage. Ask the owner.");
  const prev = id ? (must(await sb.from("Location").select("name, address, latitude, longitude, geofenceM, clientId, active").eq("id", id).single(), "location") as Record<string, unknown>) : null;
  const loc = must(id ? await sb.from("Location").update(data).eq("id", id).select("id").single() : await sb.from("Location").insert(data).select("id").single(), "save location") as { id: string };
  // A limited manager keeps access to the location they just added.
  if (!id && myScope) must(await sb.from("UserScope").insert({ userId: me.id, locationId: loc.id }), "save scope");
  const ch = diff(prev, data);
  if (!id || ch.after) await audit(me, id ? "location.update" : "location.create", "Location", loc.id, `${id ? "Updated" : "Added"} location ${data.name}${id && ch.after ? ` (${Object.keys(ch.after).join(", ")})` : ""}`, ch);
  done(`/locations/${loc.id}`);
}

export async function saveSop(_: unknown, form: FormData): Promise<{ error?: string }> {
  const me = await requireUser("TRAINER");
  const sb = admin();
  const id = s(form, "id");
  const title = s(form, "title");
  if (!title) return { error: "Give the SOP a title." };
  let linkUrl: string | null;
  try { linkUrl = cleanLink(s(form, "linkUrl")); }
  catch { return { error: "That link doesn't look right. Copy the share link from Google Drive and paste it again." }; }
  const prev = id ? (must(await sb.from("Sop").select("version, filePath, fileName, clientId, locationId").eq("id", id).single(), "SOP") as { version: number; filePath: string | null; fileName: string | null; clientId: string | null; locationId: string | null }) : null;
  const target = parseScope(s(form, "scope"));
  // Someone limited to certain clients/locations writes SOPs for those only (not company-wide ones).
  const myScope = await scopeOf(me.id, me.role);
  const outside = (t: { clientId: string | null; locationId: string | null }) =>
    !!myScope && (t.locationId ? !myScope.locationIds.includes(t.locationId) : t.clientId ? !myScope.clientIds.includes(t.clientId) : true);
  if (prev && outside(prev)) return { error: "This SOP belongs to a client or location outside the ones you look after. Ask the owner to change it." };
  if (outside(target)) return { error: "You can only write SOPs for the clients and locations you look after. Pick one of those under \"Applies to\"." };
  const file = form.get("file");
  const upload = file instanceof File && file.size > 0 ? file : null;
  if (upload) { const problem = sopFileProblem(upload); if (problem) return { error: problem }; }
  const keep = form.get("removeFile") !== "on";
  let filePath = keep ? prev?.filePath ?? null : null, fileName = keep ? prev?.fileName ?? null : null;
  const body = String(form.get("body") ?? "").trim();
  if (!body && !linkUrl && !filePath && !upload) return { error: "Add a Google Drive link, a file or typed steps so there is something to read." };
  const quiz = parseQuiz(String(form.get("quiz") ?? ""));
  if (!quiz.ok) return { error: `Quiz: ${quiz.error.slice(0, 1).toLowerCase()}${quiz.error.slice(1)}` };
  if (upload) {
    try { filePath = await uploadDoc(upload, "sops"); fileName = upload.name; }
    catch (e) { return { error: `${(e as Error).message}. Try again, or paste a Google Drive link instead.` }; }
  }
  const data = { title, category: s(form, "category") ?? "General", body, linkUrl, filePath, fileName, quiz: quiz.quiz, ...target };
  if (id && prev) {
    // A new version asks everyone to read it again.
    must(await sb.from("Sop").update({ ...data, version: prev.version + 1, updatedAt: new Date().toISOString() }).eq("id", id), "save SOP");
    await audit(me, "sop.update", "Sop", id, `SOP "${title}" saved as version ${prev.version + 1}`);
    if (prev.filePath && prev.filePath !== filePath) await removeImages([prev.filePath]);
  } else {
    const row = must(await sb.from("Sop").insert(data).select("id").single(), "add SOP") as { id: string };
    await audit(me, "sop.create", "Sop", row.id, `Added SOP "${title}"`);
  }
  const back = s(form, "back");
  done(back && back.startsWith("/") && !back.startsWith("//") ? back : "/sops");
  return {};
}

// ---------- Floor plans ----------
export async function createLayout(form: FormData) {
  const me = await requireUser("MANAGER");
  const locationId = String(form.get("locationId"));
  await guardLocation(me, locationId);
  const sb = admin();
  const count = (await sb.from("Layout").select("id", { count: "exact", head: true }).eq("locationId", locationId)).count ?? 0;
  const l = must(await sb.from("Layout").insert({ locationId, name: s(form, "name") ?? "Floor plan", sortOrder: count }).select("id").single(), "add floor plan") as { id: string };
  done(`/locations/${locationId}/layouts/${l.id}`);
}

export type RoomInput = { id?: string; name: string; type: string; points: number[][]; color: string; customTasks: TaskDef[]; notes?: string | null };
export type LayoutInput = { name: string; aspect: number; image: { keep: true } | { remove: true } | { dataUrl: string }; rooms: RoomInput[] };

/** Saves the whole floor plan from the editor: image, rooms in cleaning order, their tasks. */
export async function saveLayout(layoutId: string, payload: LayoutInput) {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const cur = must(await sb.from("Layout").select("locationId, imagePath").eq("id", layoutId).single(), "floor plan") as { locationId: string; imagePath: string | null };
  await guardLocation(me, cur.locationId);
  let imagePath = cur.imagePath;
  if ("remove" in payload.image) imagePath = null;
  if ("dataUrl" in payload.image) imagePath = await uploadDataUrl(payload.image.dataUrl, `layouts/${layoutId}`);
  if (imagePath !== cur.imagePath) await removeImages([cur.imagePath]);
  must(await sb.from("Layout").update({ name: payload.name, aspect: payload.aspect, imagePath, updatedAt: new Date().toISOString() }).eq("id", layoutId), "save floor plan");

  // Rooms removed in the editor: their history (timers/checks/photos) goes with them by design.
  const keep = payload.rooms.map((r) => r.id).filter(Boolean) as string[];
  const del = sb.from("Room").delete().eq("layoutId", layoutId);
  must(keep.length ? await del.not("id", "in", `(${keep.map((k) => `"${k}"`).join(",")})`) : await del, "remove rooms");
  const clean = (r: RoomInput, i: number) => ({
    layoutId, name: r.name.trim() || "Room", type: r.type.trim() || "Other", points: r.points, color: r.color, notes: r.notes ?? null, sortOrder: i,
    customTasks: r.customTasks.filter((t) => t.label.trim()).map((t) => ({ label: t.label.trim(), serviceTypeIds: t.serviceTypeIds ?? [], minutes: t.minutes ?? null })),
  });
  const existing = payload.rooms.map((r, i) => ({ r, i })).filter(({ r }) => r.id);
  const fresh = payload.rooms.map((r, i) => ({ r, i })).filter(({ r }) => !r.id);
  if (existing.length) must(await sb.from("Room").upsert(existing.map(({ r, i }) => ({ id: r.id, ...clean(r, i) }))), "save rooms");
  if (fresh.length) must(await sb.from("Room").insert(fresh.map(({ r, i }) => clean(r, i))), "add rooms");
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function deleteLayout(layoutId: string) {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const l = must(await sb.from("Layout").select("locationId, imagePath").eq("id", layoutId).single(), "floor plan") as { locationId: string; imagePath: string | null };
  await guardLocation(me, l.locationId);
  must(await sb.from("Layout").delete().eq("id", layoutId), "delete floor plan");
  await removeImages([l.imagePath]);
  done(`/locations/${l.locationId}`);
}

// ---------- Room type (common) tasks ----------
export async function addRoomTypeTask(form: FormData) {
  await requireUser("MANAGER");
  const roomType = String(form.get("roomType")).trim();
  const serviceTypeIds = form.getAll("serviceTypeIds").map(String).filter(Boolean);
  const minutes = n(form, "minutes");
  const sb = admin();
  const count = (await sb.from("RoomTypeTask").select("id", { count: "exact", head: true }).eq("roomType", roomType)).count ?? 0;
  const rows = lines(s(form, "labels")).map((label, i) => ({ roomType, label, serviceTypeIds, minutes, sortOrder: count + i }));
  if (rows.length) must(await sb.from("RoomTypeTask").insert(rows), "add tasks");
  done("/settings");
}
export async function updateRoomTypeTask(form: FormData) {
  await requireUser("MANAGER");
  must(await admin().from("RoomTypeTask").update({
    label: String(form.get("label")).trim(), minutes: n(form, "minutes"), serviceTypeIds: form.getAll("serviceTypeIds").map(String).filter(Boolean),
  }).eq("id", String(form.get("id"))), "save task");
  revalidatePath("/settings");
}
export async function deleteRoomTypeTask(id: string) {
  await requireUser("MANAGER");
  must(await admin().from("RoomTypeTask").delete().eq("id", id), "remove task");
  revalidatePath("/settings");
}

// ---------- Inventory ----------
export async function adjustStock(form: FormData) {
  const me = await requireUser("MANAGER");
  const delta = Math.trunc(Number(form.get("delta") || 0));
  if (!delta) return;
  const supplyId = String(form.get("supplyId")), depotId = String(form.get("depotId")), reason = String(form.get("reason") || "RESTOCK");
  must(await admin().rpc("adjust_stock", { p_supply: supplyId, p_depot: depotId, p_delta: delta, p_reason: reason, p_user: me.id }), "adjust stock");
  if (delta < 0) { await notifyLowStock(depotId, [supplyId]); await reorderCheck([depotId]); }
  const names = await Promise.all([admin().from("Supply").select("name").eq("id", supplyId).single(), admin().from("SupplyDepot").select("name").eq("id", depotId).single()]);
  await audit(me, "stock.adjust", "Supply", supplyId, `${reason.toLowerCase()} ${delta > 0 ? "+" : ""}${delta} ${names[0].data?.name ?? "supply"} at ${names[1].data?.name ?? "pickup location"}`, { after: { delta, reason, depotId } });
  revalidatePath("/inventory");
}

export async function saveSupply(form: FormData) {
  const me = await requireUser("MANAGER");
  const id = s(form, "id");
  const data = { name: String(form.get("name")), sku: s(form, "sku"), unit: s(form, "unit") ?? "each", unitCost: n(form, "unitCost") ?? 0, reorderAt: n(form, "reorderAt") ?? 5 };
  const oldName = id ? ((await admin().from("Supply").select("name").eq("id", id).maybeSingle()).data as { name: string } | null)?.name : null;
  const row = must(id ? await admin().from("Supply").update(data).eq("id", id).select("id").single() : await admin().from("Supply").insert(data).select("id").single(), "save supply") as { id: string };
  // New item or new name: look for its Safety Data Sheet online after the response (never fails the save).
  if (!id || oldName !== data.name) await (await import("@/lib/sds")).queueSdsLookup(row.id, me);
  done("/inventory");
}

export async function saveDepot(form: FormData) {
  await requireUser("MANAGER");
  must(await admin().from("SupplyDepot").insert({
    name: String(form.get("name")), address: String(form.get("address")), latitude: n(form, "latitude"), longitude: n(form, "longitude"), geofenceM: n(form, "geofenceM") ?? 150,
  }), "add pickup location");
  done("/inventory");
}

// ---------- Time ----------
/** A limited manager approves and edits hours only for jobs at their locations. */
async function guardTime(me: Profile, ids: string[]) {
  const scope = await scopeOf(me.id, me.role);
  if (!scope || !ids.length) return;
  const rows = must(await admin().from("TimeEntry").select("id, assignment:Assignment(locationId)").in("id", ids), "time entries") as unknown as { id: string; assignment: { locationId: string } | null }[];
  if (rows.length !== ids.length || rows.some((r) => !locationInScope(scope, r.assignment?.locationId))) throw new Error("Some of these hours are for locations outside the ones you manage. Ask the owner.");
}
/** Approve job time entries and/or shift-clock days. */
export async function approveTime(ids: string[], shiftIds: string[] = []) {
  const me = await requireUser("MANAGER");
  await guardTime(me, ids);
  if (ids.length) must(await admin().from("TimeEntry").update({ approved: true }).in("id", ids), "approve");
  if (shiftIds.length) must(await admin().from("Shift").update({ approved: true }).in("id", shiftIds), "approve days");
  const n = ids.length + shiftIds.length;
  await audit(me, "time.approve", ids.length ? "TimeEntry" : "Shift", n === 1 ? (ids[0] ?? shiftIds[0]) : null, `Approved ${n} time ${n === 1 ? "entry" : "entries"}`, { after: { ids, shiftIds } });
  revalidatePath("/", "layout");
}

/** Edit a shift-clock day (start/end). Edited days need approval again. */
export async function editShift(form: FormData) {
  const me = await requireUser("MANAGER");
  const id = String(form.get("id"));
  const out = s(form, "clockOut");
  const prev = must(await admin().from("Shift").select("clockIn, clockOut, note, miles, user:User!Shift_userId_fkey(name)").eq("id", id).single(), "day") as unknown as { clockIn: string; clockOut: string | null; note: string | null; miles: number | null; user: { name: string } };
  const milesIn = s(form, "miles");
  const miles = milesIn == null ? null : Math.max(0, Math.min(2000, Math.round(Number(milesIn) * 10) / 10));
  if (miles != null && !Number.isFinite(miles)) redirect(`/time?error=${encodeURIComponent("Miles must be a number, or blank to use the check-in distance.")}`);
  const next = { clockIn: fromLocalInput(String(form.get("clockIn"))).toISOString(), clockOut: out ? fromLocalInput(out).toISOString() : null, note: s(form, "note"), miles };
  if (next.clockOut && next.clockOut < next.clockIn) redirect(`/time?error=${encodeURIComponent("The end of the day can't be before its start.")}`);
  must(await admin().from("Shift").update({ ...next, approved: false }).eq("id", id), "save day");
  const norm = (v: string | null) => (v ? new Date(Math.floor(Date.parse(v) / 60000) * 60000).toISOString() : null);
  const ch = diff({ clockIn: norm(prev.clockIn), clockOut: norm(prev.clockOut), note: prev.note, miles: prev.miles == null ? null : Number(prev.miles) }, { ...next, clockIn: norm(next.clockIn), clockOut: norm(next.clockOut) });
  if (ch.after) await audit(me, "time.edit", "Shift", id, `Edited ${prev.user.name}'s day${next.note ? `: ${next.note}` : ""}`, ch);
  revalidatePath("/", "layout");
}

export async function editTime(form: FormData) {
  const me = await requireUser("MANAGER");
  const id = String(form.get("id"));
  await guardTime(me, [id]);
  const out = s(form, "clockOut");
  const prev = must(await admin().from("TimeEntry").select("clockIn, clockOut, note, user:User!TimeEntry_userId_fkey(name)").eq("id", id).single(), "time entry") as unknown as { clockIn: string; clockOut: string | null; note: string | null; user: { name: string } };
  const next = { clockIn: fromLocalInput(String(form.get("clockIn"))).toISOString(), clockOut: out ? fromLocalInput(out).toISOString() : null, note: s(form, "note") };
  // Edited entries need re-approval.
  must(await admin().from("TimeEntry").update({ ...next, approved: false }).eq("id", id), "save time");
  // The form edits to the minute, so compare to the minute (no phantom "changed by 53 seconds").
  const norm = (v: string | null) => (v ? new Date(Math.floor(Date.parse(v) / 60000) * 60000).toISOString() : null);
  const ch = diff({ clockIn: norm(prev.clockIn), clockOut: norm(prev.clockOut), note: prev.note }, { ...next, clockIn: norm(next.clockIn), clockOut: norm(next.clockOut) });
  if (ch.after) await audit(me, "time.edit", "TimeEntry", id, `Edited ${prev.user.name}'s hours${next.note ? `: ${next.note}` : ""}`, ch);
  revalidatePath("/time");
}

/**
 * Delete hours entered by mistake: a whole day (with its breaks) or one job's time. The owner asked
 * for this; the full row goes into the audit log so it can be put back by hand.
 * Managers limited to some places can delete job time there only, not whole days.
 */
export async function deleteHours(form: FormData) {
  const me = await requireUser("MANAGER");
  const id = String(form.get("id"));
  const kind = form.get("kind") === "shift" ? "Shift" : "TimeEntry";
  const sb = admin();
  if (kind === "Shift") {
    if (await scopeOf(me.id, me.role)) redirect(`/time?error=${encodeURIComponent("Only a manager without a location limit, or the owner, can delete a whole day.")}`);
    const row = must(await sb.from("Shift").select("*, user:User!Shift_userId_fkey(name)").eq("id", id).maybeSingle(), "day") as (Record<string, unknown> & { user: { name: string } }) | null;
    if (!row) return done("/time");
    const breaks = must(await sb.from("Break").select("*").eq("shiftId", id), "breaks") as Record<string, unknown>[];
    must(await sb.from("Shift").delete().eq("id", id), "delete day");
    const { user, ...before } = row;
    await audit(me, "time.delete", "Shift", id, `Deleted ${user.name}'s day of ${fmtDate(String(row.clockIn))}`, { before: { ...before, breaks }, after: null });
  } else {
    await guardTime(me, [id]);
    const row = must(await sb.from("TimeEntry").select("*, user:User!TimeEntry_userId_fkey(name)").eq("id", id).maybeSingle(), "time entry") as (Record<string, unknown> & { user: { name: string } }) | null;
    if (!row) return done("/time");
    must(await sb.from("TimeEntry").delete().eq("id", id), "delete hours");
    const { user, ...before } = row;
    await audit(me, "time.delete", "TimeEntry", id, `Deleted ${user.name}'s work order time of ${fmtDate(String(row.clockIn))}`, { before, after: null });
  }
  done(`/time?deleted=1${s(form, "qs") ? `&${s(form, "qs")}` : ""}`);
}

// ---------- Issues / announcements ----------
export async function resolveIssue(id: string) {
  const me = await requireUser("MANAGER");
  const issue = must(await admin().from("Issue").select("locationId").eq("id", id).single(), "issue") as { locationId: string | null };
  if (issue.locationId) await guardLocation(me, issue.locationId);
  must(await admin().from("Issue").update({ status: "RESOLVED", resolvedAt: new Date().toISOString() }).eq("id", id), "resolve");
  revalidatePath("/", "layout");
}

export async function postAnnouncement(form: FormData) {
  await requireUser("MANAGER");
  must(await admin().from("Announcement").insert({ title: String(form.get("title")), body: String(form.get("body") ?? "") }), "post");
  done("/dashboard");
}

// ---------- Clients ----------
export async function saveClient(form: FormData) {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const id = s(form, "id");
  const data = {
    name: String(form.get("name")), contactName: s(form, "contactName"), email: s(form, "email"), phone: s(form, "phone"), billingAddress: s(form, "billingAddress"), waveCustomerId: s(form, "waveCustomerId"), notes: s(form, "notes"),
    reportsEnabled: form.get("reportsEnabled") === "on", reportEmail: s(form, "reportEmail"),
    smoking: form.get("smoking") === "on", pets: form.get("pets") === "on", petNotes: s(form, "petNotes"),
  };
  const prevReports = id ? (must(await sb.from("Client").select("reportsEnabled, reportEmail").eq("id", id).single(), "client") as { reportsEnabled: boolean; reportEmail: string | null }) : null;
  if (id) await guardClient(me, id);
  const myScope = await scopeOf(me.id, me.role);
  const client = must(id ? await sb.from("Client").update(data).eq("id", id).select("id").single() : await sb.from("Client").insert(data).select("id").single(), "save client") as { id: string };
  // A limited manager keeps access to the client they just added (and every location under it).
  if (!id && myScope) must(await sb.from("UserScope").insert({ userId: me.id, clientId: client.id }), "save scope");
  // Per-visit price for each service type: rate_<serviceTypeId>. Blank = not offered / not priced yet.
  const set: { clientId: string; serviceTypeId: string; price: number }[] = [];
  const unset: string[] = [];
  for (const [k, v] of form.entries()) {
    if (!k.startsWith("rate_")) continue;
    const val = String(v).trim();
    if (val === "") unset.push(k.slice(5)); else set.push({ clientId: client.id, serviceTypeId: k.slice(5), price: Number(val) });
  }
  const before = Object.fromEntries((must(await sb.from("ClientRate").select("serviceTypeId, price").eq("clientId", client.id), "prices") as { serviceTypeId: string; price: number }[]).map((r) => [r.serviceTypeId, Number(r.price)]));
  if (set.length) must(await sb.from("ClientRate").upsert(set, { onConflict: "clientId,serviceTypeId" }), "save prices");
  if (unset.length) must(await sb.from("ClientRate").delete().eq("clientId", client.id).in("serviceTypeId", unset), "clear prices");
  const after: Record<string, number | null> = { ...before };
  for (const r of set) after[r.serviceTypeId] = r.price;
  for (const u of unset) after[u] = null;
  // Log prices by service name ("Deep clean: 420 → 450"), not internal ids.
  const names = Object.fromEntries((must(await sb.from("ServiceType").select("id, name"), "services") as { id: string; name: string }[]).map((t) => [t.id, t.name]));
  const byName = (o: Record<string, number | null>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [names[k] ?? k, v]));
  const ch = diff(byName(before), byName(Object.fromEntries(Object.entries(after).filter(([k, v]) => v !== null || k in before))));
  if (!id) await audit(me, "client.create", "Client", client.id, `Added client ${data.name}`, { after: ch.after });
  else if (ch.after) await audit(me, "client.prices", "Client", client.id, `Changed prices for ${data.name}`, ch);
  const rch = diff(prevReports, { reportsEnabled: data.reportsEnabled, reportEmail: data.reportEmail });
  if (id && rch.after) await audit(me, "client.reports", "Client", client.id, `Visit reports for ${data.name}: ${data.reportsEnabled ? "on" : "off"}${data.reportEmail ? ` (to ${data.reportEmail})` : ""}`, rch);
  // Locations added on the same form (loc_address / loc_name / loc_notes, one of each per row).
  const addrs = form.getAll("loc_address").map(String), locNames = form.getAll("loc_name").map(String), locNotes = form.getAll("loc_notes").map(String);
  const rows = addrs.map((address, i) => ({ address: address.trim(), name: (locNames[i] ?? "").trim(), accessNotes: (locNotes[i] ?? "").trim() || null })).filter((r) => r.address);
  if (rows.length) {
    const taken = new Set((must(await sb.from("Location").select("name").eq("clientId", client.id), "locations") as { name: string }[]).map((l) => l.name));
    // Best effort: a location without coordinates still saves and says so on its page.
    const spots = await Promise.all(rows.map((r) => geocode(r.address)));
    for (const [i, r] of rows.entries()) {
      let name = r.name || data.name;
      for (let k = 2; taken.has(name); k++) name = `${r.name || data.name} ${k}`;
      taken.add(name);
      const loc = { name, address: r.address, accessNotes: r.accessNotes, clientId: client.id, latitude: spots[i].lat ?? null, longitude: spots[i].lng ?? null, geofenceM: 150, active: true };
      const row = must(await sb.from("Location").insert(loc).select("id").single(), "add location") as { id: string };
      await audit(me, "location.create", "Location", row.id, `Added location ${name} for ${data.name}${spots[i].lat == null ? " (no map position yet)" : ""}`, { after: loc });
    }
  }
  done("/clients");
}

// ---------- Service types ----------
export async function saveServiceType(form: FormData) {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const id = s(form, "id");
  const name = String(form.get("name")).trim();
  if (id) {
    must(await sb.from("ServiceType").update({ name, active: form.get("active") !== "off" }).eq("id", id), "save service");
    await audit(me, "service.update", "ServiceType", id, `Service "${name}" ${form.get("active") === "off" ? "retired" : "saved"}`);
  }
  else {
    const count = (await sb.from("ServiceType").select("id", { count: "exact", head: true })).count ?? 0;
    must(await sb.from("ServiceType").insert({ name, sortOrder: count }), "add service");
  }
  done("/settings");
}

// ---------- Team: Supabase Auth logins + staff profiles ----------
type TeamResult = { error?: string; ok?: string; tempPassword?: string };

async function loadTarget(id: string) {
  return must(await admin().from("User").select("*").eq("id", id).single(), "team member") as Profile;
}
async function ownerCount() {
  return (await admin().from("User").select("id", { count: "exact", head: true }).eq("role", "OWNER").eq("active", true)).count ?? 0;
}
/** Has this person any work history (which must be kept for payroll and records)? */
async function hasHistory(id: string) {
  const sb = admin();
  const counts = await Promise.all([
    sb.from("TimeEntry").select("id", { count: "exact", head: true }).eq("userId", id),
    sb.from("Checkin").select("id", { count: "exact", head: true }).eq("userId", id),
    sb.from("Assignment").select("id", { count: "exact", head: true }).eq("userId", id),
    sb.from("Issue").select("id", { count: "exact", head: true }).eq("reportedById", id),
    sb.from("RoomSession").select("id", { count: "exact", head: true }).eq("userId", id),
    sb.from("RoomPhoto").select("id", { count: "exact", head: true }).eq("userId", id),
  ]);
  return counts.some((c) => (c.count ?? 0) > 0);
}

/** Add an employee (creates their Supabase login, email already confirmed) or update one. */
export async function saveUser(_: unknown, form: FormData): Promise<TeamResult> {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const id = s(form, "id");
  const role = (s(form, "role") ?? "STAFF") as Role;
  if (!assignableRoles(me).includes(role)) return { error: "You can't give that access level. Ask the owner." };
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const name = String(form.get("name") ?? "").trim();
  if (!name || !email) return { error: "Enter a name and an email." };
  const profile: Record<string, unknown> = { name, email, phone: s(form, "phone"), role, waveEmployeeId: s(form, "waveEmployeeId") };
  if (me.role === "OWNER" && form.has("hourlyRate")) profile.hourlyRate = n(form, "hourlyRate") ?? 0;
  if (me.role === "OWNER" && form.has("payType")) profile.payType = form.get("payType") === "1099" ? "1099" : "W2";
  if (me.role === "OWNER" && form.has("startDate")) profile.startDate = s(form, "startDate");
  const rateFrom = s(form, "rateFrom") ?? today();
  const pw = s(form, "password");
  // A password a manager typed is one they know: ask for a new one at next sign-in unless unticked.
  if (pw) profile.mustChangePassword = form.get("mustChange") === "on";
  if (pw && pw.length < 8) return { error: "Passwords need at least 8 characters." };

  if (id) {
    const target = await loadTarget(id);
    if (!canManage(me, target) && target.id !== me.id) return { error: "You can't edit this person. Ask the owner." };
    if (target.id === me.id && role !== me.role) return { error: "You can't change your own access level." };
    if (target.role === "OWNER" && role !== "OWNER" && (await ownerCount()) <= 1) return { error: "This is the only owner. Make someone else an owner first." };
    const { error } = await sb.auth.admin.updateUserById(id, { email, email_confirm: true, ...(pw ? { password: pw } : {}) });
    if (error) return { error: `Couldn't update the login: ${error.message}` };
    const up = await sb.from("User").update(profile).eq("id", id);
    if (up.error) return { error: `Couldn't save: ${up.error.message}` };
    const ch = diff(target as unknown as Record<string, unknown>, profile);
    if ("hourlyRate" in profile && Number(profile.hourlyRate) !== Number(target.hourlyRate)) await recordRate(me, { kind: "LABOR", userId: id, rate: Number(profile.hourlyRate), effectiveFrom: rateFrom, note: `Changed on ${name}'s page` });
    // Scope: only for other people, never owners, and only when the form showed the picker.
    const scoped = form.has("scopeShown") && target.id !== me.id && role !== "OWNER" && canManage(me, target)
      ? await saveScope(me, id, form.getAll("scope").map(String)) : null;
    if (role === "OWNER") must(await sb.from("UserScope").delete().eq("userId", id), "clear scope");
    if (ch.after || pw || scoped) await audit(me, "user.update", "User", id, `Updated ${name}${ch.after ? ` (${Object.keys(ch.after).join(", ")})` : ""}${pw ? "; set a new password" : ""}${scoped ? `; ${scoped}` : ""}`, ch);
    revalidatePath("/team", "layout");
    return { ok: "Saved." };
  }

  if (!pw) return { error: "Set a starting password (8+ characters) and give it to them." };
  const { data, error } = await sb.auth.admin.createUser({ email, password: pw, email_confirm: true, user_metadata: { name } });
  if (error || !data.user) return { error: error?.message?.includes("already") ? "Someone already uses that email." : `Couldn't create the login: ${error?.message ?? "unknown error"}` };
  const ins = await sb.from("User").insert({ id: data.user.id, hourlyRate: 0, ...profile });
  if (ins.error) {
    await sb.auth.admin.deleteUser(data.user.id); // don't leave a login without a profile
    return { error: `Couldn't save the team member: ${ins.error.message}` };
  }
  await recordRate(me, { kind: "LABOR", userId: data.user.id, rate: Number(profile.hourlyRate ?? 0), effectiveFrom: rateFrom, note: "Starting rate" });
  let ticks = form.getAll("scope").map(String);
  if (!ticks.length && (await scopeOf(me.id, me.role))) {
    // Someone added by a limited manager starts with that manager's limit, never with more.
    ticks = (must(await sb.from("UserScope").select("clientId, locationId").eq("userId", me.id), "scope") as { clientId: string | null; locationId: string | null }[])
      .map((r) => (r.clientId ? `client:${r.clientId}` : `location:${r.locationId}`));
  }
  const scoped = role !== "OWNER" ? await saveScope(me, data.user.id, ticks) : null;
  await audit(me, "user.create", "User", data.user.id, `Added ${name} as ${role.toLowerCase()}${scoped ? `, ${scoped}` : ""}`, { after: profile });
  revalidatePath("/team", "layout");
  redirect(`/team/${data.user.id}?added=1`);
}

/** Turn a login off (blocked at Supabase Auth, history kept) or back on. */
export async function setUserActive(id: string, active: boolean): Promise<TeamResult> {
  const me = await requireUser("MANAGER");
  const target = await loadTarget(id);
  if (target.id === me.id) return { error: "You can't turn off your own login." };
  if (!canManage(me, target)) return { error: "You can't change this person. Ask the owner." };
  if (!active && target.role === "OWNER" && (await ownerCount()) <= 1) return { error: "This is the only owner and can't be turned off." };
  const { error } = await admin().auth.admin.updateUserById(id, { ban_duration: active ? "none" : "876000h" });
  if (error) return { error: `Couldn't update the login: ${error.message}` };
  must(await admin().from("User").update({ active }).eq("id", id), "save status");
  await audit(me, active ? "user.activate" : "user.deactivate", "User", id, `${active ? "Turned on" : "Turned off"} ${target.name}'s login`);
  revalidatePath("/team", "layout");
  return { ok: active ? "Login turned back on." : "Login turned off. Their history is kept." };
}

/** Set a temporary password for someone who's locked out. Returned once to show the manager. */
export async function resetPassword(id: string): Promise<TeamResult> {
  const me = await requireUser("MANAGER");
  const target = await loadTarget(id);
  if (!canManage(me, target)) return { error: "You can't reset this person's password. Ask the owner." };
  const words = ["Mop", "Shine", "Fresh", "Sparkle", "Clean", "Polish", "Bright", "Tidy"];
  const temp = `${words[Math.floor(Math.random() * words.length)]}-${crypto.randomUUID().slice(0, 4)}-${Math.floor(1000 + Math.random() * 9000)}`;
  const { error } = await admin().auth.admin.updateUserById(id, { password: temp });
  if (error) return { error: `Couldn't reset the password: ${error.message}` };
  must(await admin().from("User").update({ mustChangePassword: true }).eq("id", id), "save password status");
  await audit(me, "user.password_reset", "User", id, `Set a temporary password for ${target.name}`); // never the password itself
  return { ok: "Temporary password set. Give it to them; they'll choose their own when they sign in.", tempPassword: temp };
}

/** Remove someone. With work history they're turned off instead (records are kept for payroll). */
export async function removeUser(id: string): Promise<TeamResult> {
  const me = await requireUser("MANAGER");
  const target = await loadTarget(id);
  if (target.id === me.id) return { error: "You can't remove yourself." };
  if (!canManage(me, target)) return { error: "You can't remove this person. Ask the owner." };
  if (target.role === "OWNER" && (await ownerCount()) <= 1) return { error: "This is the only owner and can't be removed." };
  if (await hasHistory(id)) {
    const r = await setUserActive(id, false);
    return r.error ? r : { ok: "They have work history, so their login was turned off instead of deleted. Hours and work orders stay for payroll." };
  }
  const sb = admin();
  await sb.from("SopAck").delete().eq("userId", id);
  await sb.from("Assignment").update({ createdById: null }).eq("createdById", id);
  must(await sb.from("User").delete().eq("id", id), "remove profile");
  await audit(me, "user.remove", "User", id, `Removed ${target.name} (${target.email}); no work history`, { before: { name: target.name, email: target.email, role: target.role } });
  const { error } = await sb.auth.admin.deleteUser(id);
  if (error) return { error: `Profile removed, but the login couldn't be deleted: ${error.message}` };
  revalidatePath("/team", "layout");
  redirect("/team?removed=1");
}

// ---------- Pay rules and alerts (owner) ----------
export async function saveRules(form: FormData) {
  const me = await requireUser("OWNER");
  const before = await getRules();
  const num = (k: string, min: number, max: number, fallback: number) => {
    const v = Number(form.get(k));
    return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
  };
  const to = String(form.get("lateAlertTo"));
  const next: Rules = {
    paidDriveTime: form.get("paidDriveTime") === "yes",
    paidBreaks: form.get("paidBreaks") === "yes",
    breakAfterHours: num("breakAfterHours", 0, 12, before.breakAfterHours),
    overtimeHours: num("overtimeHours", 1, 80, before.overtimeHours),
    lateMinutes: Math.round(num("lateMinutes", 5, 120, before.lateMinutes)),
    lateAlertTo: to === "managers" || to === "owners" ? to : "both",
    mileageRate: num("mileageRate", 0, 5, before.mileageRate),
  };
  if (next.mileageRate !== before.mileageRate) {
    const from = s(form, "mileageFrom") ?? today();
    await recordRate(me, { kind: "MILEAGE", userId: null, rate: next.mileageRate, effectiveFrom: from, note: "Changed in Settings" });
    if (from > today()) next.mileageRate = before.mileageRate; // the setting is the rate today
  }
  const appUrl = String(form.get("appUrl") ?? "").trim().replace(/\/+$/, "");
  if (appUrl && !/^https:\/\/[^\s/]+$/.test(appUrl)) redirect(`/settings?error=${encodeURIComponent("The app address must look like https://your-app.vercel.app (no path).")}`);
  await setSettings({ ...next, appUrl });
  const ch = diff(before as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>);
  if (ch.after) await audit(me, "settings.rules", "Setting", null, `Changed pay and alert rules (${Object.keys(ch.after).join(", ")})`, ch);
  done("/settings?saved=rules");
}
