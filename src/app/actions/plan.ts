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
import { describeSeries, patternFromChoice } from "@/lib/series";
import { replanSeries, topUpSeries } from "@/lib/seriesJobs";
import { reorderCheck } from "@/lib/purchasing";
import { trainingProblem } from "@/lib/training";
import type { JobSeries, Profile, PurchaseOrder } from "@/lib/types";
import type { Role } from "@/lib/session";

const s = (f: FormData, k: string) => (String(f.get(k) ?? "").trim() || null);
const lines = (v: string | null) => (v ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
const back = (path: string, error?: string) => { revalidatePath("/", "layout"); redirect(error ? `${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(error)}` : path); };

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
 * Create a series (from the new-job form when "Repeats" is set) or edit one (the series page).
 * Editing changes every future visit that still follows the series; visits changed on their own
 * and past visits stay as they are.
 */
export async function saveSeries(form: FormData) {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const id = s(form, "seriesId");
  const startDate = String(form.get("date") ?? form.get("startDate") ?? "");
  const pattern = patternFromChoice(String(form.get("repeat") ?? ""), startDate);
  const errorTo = id ? `/jobs/series/${id}` : "/jobs/new";
  if (!pattern || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return back(errorTo, "Pick how often it repeats and a first date.");
  const endDate = s(form, "endDate");
  if (endDate && endDate < startDate) return back(errorTo, "The end date is before the first visit. Pick a later end date or leave it blank.");
  const data = {
    locationId: String(form.get("locationId")), serviceTypeId: s(form, "serviceTypeId"), userId: s(form, "userId"),
    startTime: String(form.get("startTime") || "09:00"), endTime: s(form, "endTime"), notes: s(form, "notes"),
    tasks: lines(s(form, "tasks")).map((label) => ({ label, done: false })),
    ...pattern, startDate, endDate,
  };
  if (!(await locationManageable(me, data.locationId))) return back(errorTo, "That location is outside the clients and locations you manage.");
  const misfit = await personFits(data.userId, data.locationId);
  if (misfit) return back(errorTo, misfit);
  const loc = must(await sb.from("Location").select("name").eq("id", data.locationId).single(), "location") as { name: string };
  const how = `${describeSeries(data)} at ${data.startTime}`;

  if (id) {
    const prev = must(await sb.from("JobSeries").select("*").eq("id", id).single(), "series") as JobSeries;
    if (!(await locationManageable(me, prev.locationId))) return back(errorTo, "That series is outside the clients and locations you manage.");
    const row = must(await sb.from("JobSeries").update({ ...data, updatedAt: new Date().toISOString() }).eq("id", id).select("*").single(), "save series") as JobSeries;
    const r = await replanSeries(row);
    const ch = diff(prev as unknown as Record<string, unknown>, data as unknown as Record<string, unknown>);
    await audit(me, "series.update", "JobSeries", id, `Series at ${loc.name}: ${how}. Future visits: ${r.updated} updated, ${r.added} added, ${r.removed + r.cancelled} taken off`, ch);
    if (prev.userId !== data.userId) {
      await notify([data.userId], { kind: "job", title: `New repeating job: ${loc.name}`, body: how, url: "/jobs" });
      await notify([prev.userId], { kind: "job", title: `Repeating job moved to someone else: ${loc.name}`, body: describeSeries(prev), url: "/jobs" });
    } else if (prev.startTime !== data.startTime || prev.startDate !== data.startDate || prev.pattern !== data.pattern || prev.everyWeeks !== data.everyWeeks || prev.nth !== data.nth || prev.locationId !== data.locationId) {
      await notify([data.userId], { kind: "job", title: `Repeating job changed: ${loc.name}`, body: `Now ${how}.`, url: "/jobs" });
    }
    return back(`/jobs/series/${id}?saved=1`);
  }
  const row = must(await sb.from("JobSeries").insert({ ...data, createdById: me.id }).select("*").single(), "create series") as JobSeries;
  const added = await topUpSeries([row.id]);
  await audit(me, "series.create", "JobSeries", row.id, `New series at ${loc.name}: ${how}, from ${fmtDate(startDate)}${endDate ? ` to ${fmtDate(endDate)}` : ""} (${added} visits made ahead)`);
  if (data.userId) await notify([data.userId], { kind: "job", title: `New repeating job: ${loc.name}`, body: `${how}, from ${fmtDate(startDate)}.`, url: "/jobs" });
  else {
    const field = must(await sb.from("User").select("id, role").eq("active", true).in("role", ["STAFF", "TRAINER"]), "staff") as { id: string; role: Role }[];
    const ok = (await Promise.all(field.map(async (u) => (locationInScope(await scopeOf(u.id, u.role), data.locationId) ? u.id : null)))).filter((x): x is string => !!x);
    await notify(ok, { kind: "open_shift", title: `Open repeating shift: ${loc.name}`, body: `${how}. Ask for a visit if you can take it.`, url: "/jobs?who=open" });
  }
  return back(`/jobs/series/${row.id}?created=1`);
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
  await notify([prev.userId], { kind: "job", title: `Repeating job ended: ${prev.location.name}`, body: `${describeSeries(prev)}: no more visits from ${fmtDate(today())}.`, url: "/jobs" });
  back(`/jobs/series/${id}`);
}

/** Skip one date of a series (the visit is cancelled; its slot stays so it isn't made again). */
export async function skipVisit(jobId: string, skip: boolean) {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const j = must(await sb.from("Assignment").select("id, userId, date, startTime, status, locationId, seriesId, location:Location(name)").eq("id", jobId).single(), "job") as unknown as { id: string; userId: string | null; date: string; startTime: string; status: string; locationId: string; seriesId: string | null; location: { name: string } };
  if (!(await locationManageable(me, j.locationId))) return back(`/jobs/${jobId}`, "That job is outside the clients and locations you manage.");
  const want = skip ? "CANCELLED" : "SCHEDULED";
  if (skip ? j.status !== "SCHEDULED" : j.status !== "CANCELLED") return back(j.seriesId ? `/jobs/series/${j.seriesId}` : `/jobs/${jobId}`, skip ? "Only a visit that hasn't started can be skipped." : "Only a skipped visit can be put back.");
  must(await sb.from("Assignment").update({ status: want }).eq("id", jobId), "skip visit");
  await audit(me, "job.status", "Assignment", jobId, `${skip ? "Skipped" : "Put back"} visit at ${j.location.name} on ${j.date}`, { before: { status: j.status }, after: { status: want } });
  await notify([j.userId], { kind: "job", title: `${skip ? "Visit skipped" : "Visit back on"}: ${j.location.name}`, body: `${fmtDate(j.date)} at ${j.startTime}`, url: `/jobs/${jobId}` });
  back(j.seriesId ? `/jobs/series/${j.seriesId}` : `/jobs/${jobId}`);
}

/** Give a job to someone (from the suggestions on a job). */
export async function assignJob(jobId: string, userId: string) {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const j = must(await sb.from("Assignment").select("id, userId, date, startTime, status, locationId, seriesId, location:Location(name)").eq("id", jobId).single(), "job") as unknown as { id: string; userId: string | null; date: string; startTime: string; status: string; locationId: string; seriesId: string | null; location: { name: string } };
  if (!(await locationManageable(me, j.locationId))) return back(`/jobs/${jobId}`, "That job is outside the clients and locations you manage.");
  if (j.status !== "SCHEDULED") return back(`/jobs/${jobId}`, "Only a job that hasn't started can be given to someone else.");
  const misfit = await personFits(userId, j.locationId);
  if (misfit) return back(`/jobs/${jobId}`, misfit);
  if (j.userId === userId) return back(`/jobs/${jobId}`);
  // A series visit given to someone else on its own no longer follows the series.
  must(await sb.from("Assignment").update({ userId, ...(j.seriesId ? { detached: true } : {}) }).eq("id", jobId), "assign job");
  // Anyone who asked for this open shift: their request is settled.
  must(await sb.from("ShiftClaim").update({ status: "APPROVED", decidedById: me.id, decidedAt: new Date().toISOString() }).eq("assignmentId", jobId).eq("userId", userId).eq("status", "PENDING"), "requests");
  must(await sb.from("ShiftClaim").update({ status: "DENIED", decidedById: me.id, decidedAt: new Date().toISOString() }).eq("assignmentId", jobId).neq("userId", userId).eq("status", "PENDING"), "requests");
  const when = `${fmtDate(j.date)} at ${j.startTime}`;
  await notify([userId], { kind: "job", title: `New job: ${j.location.name}`, body: when, url: `/jobs/${jobId}` });
  await notify([j.userId], { kind: "job", title: `Job moved to someone else: ${j.location.name}`, body: when, url: "/jobs" });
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
