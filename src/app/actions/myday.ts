"use server";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { audit, diff } from "@/lib/audit";
import { setSettings } from "@/lib/settings";
import { findPlace } from "@/lib/weather";
import { getLeadScan, runLeadScan } from "@/lib/leadScan";
import { BOARD_MAX_BYTES, LEAD_STATUSES, cleanLook, cleanAreas, cleanBoard, cleanRadius, cleanLink, leadOpen } from "@/lib/myday";
import type { Lead, LeadFind } from "@/lib/types";

// ---------- My day (each person's own board) ----------
/**
 * Save the signed-in person's board. Only ever their own row: the id comes from the session, never
 * from the form. Returns an error message instead of throwing, so typing never shows an error page.
 */
export async function saveBoard(raw: unknown): Promise<{ ok: true } | { error: string }> {
  const me = await requireUser();
  const data = cleanBoard(raw);
  if (JSON.stringify(data).length > BOARD_MAX_BYTES) return { error: "Your board is full. Clear some old journal entries or notes." };
  const { error } = await admin().from("PersonalBoard").upsert({ userId: me.id, data, updatedAt: new Date().toISOString() }, { onConflict: "userId" });
  if (error) { console.error("saveBoard:", error.message); return { error: "Couldn't save just now. Your changes stay on this screen; try again in a moment." }; }
  return { ok: true };
}

/** Where My day's weather is for: a town or ZIP, looked up once and kept on the board. */
export async function findWeatherPlace(name: string): Promise<{ place: { name: string; lat: number; lng: number } } | { error: string }> {
  await requireUser();
  const place = await findPlace(String(name ?? ""));
  return place ? { place } : { error: "Couldn't find that place. Try a town and state, like Springfield, MO." };
}

/** The signed-in person's look for the whole app (classic or Halloween). Their own row only. */
export async function setLook(look: string): Promise<{ ok: true } | { error: string }> {
  const me = await requireUser();
  const { error } = await admin().from("User").update({ look: cleanLook(look) }).eq("id", me.id);
  if (error) { console.error("setLook:", error.message); return { error: "Couldn't change the look just now. Try again in a moment." }; }
  revalidatePath("/", "layout");
  return { ok: true };
}

// ---------- Leads (prospective clients) ----------
const s = (f: FormData, k: string, max = 300) => (String(f.get(k) ?? "").trim().slice(0, max) || null);
const go = (path: string, error?: string) => { revalidatePath("/", "layout"); redirect(error ? `${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(error)}` : path); };
const money = (v: FormDataEntryValue | null) => { const n = Math.round(Number(v) * 100) / 100; return v != null && String(v).trim() !== "" && n >= 0 && n < 1_000_000 ? n : null; };
const day = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

export async function addLead(form: FormData) {
  const me = await requireUser("MANAGER");
  const name = s(form, "name", 160);
  if (!name) return go("/leads", "Give the lead a name.");
  const url = form.get("url") ? cleanLink(String(form.get("url"))) : null;
  if (form.get("url") && String(form.get("url")).trim() && !url) return go("/leads", "That link doesn't look right. Paste the full address starting with https://");
  const row = must(await admin().from("Lead").insert({
    name, contact: s(form, "contact"), area: s(form, "area"), service: s(form, "service"), quote: money(form.get("quote")),
    followUp: day(s(form, "followUp")), notes: s(form, "notes", 2000), url, source: "MANUAL", createdById: me.id,
  }).select("id").single(), "add lead") as { id: string };
  await audit(me, "lead.create", "Lead", row.id, `New lead: ${name}`);
  go("/leads");
}

/** Change a lead (status, follow-up, quote, notes …). Closing it as won or lost stamps closedAt. */
export async function updateLead(id: string, form: FormData) {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const prev = must(await sb.from("Lead").select("*").eq("id", id).maybeSingle(), "lead") as Lead | null;
  if (!prev) return go("/leads", "That lead doesn't exist any more.");
  const status = String(form.get("status") ?? prev.status);
  if (!(LEAD_STATUSES as readonly string[]).includes(status)) return go("/leads", "Pick a status.");
  const next: Partial<Lead> = { status: status as Lead["status"], updatedAt: new Date().toISOString() };
  if (form.has("followUp")) next.followUp = day(s(form, "followUp"));
  if (form.has("quote")) next.quote = money(form.get("quote"));
  if (form.has("notes")) next.notes = s(form, "notes", 2000);
  if (form.has("contact")) next.contact = s(form, "contact");
  if (leadOpen(prev.status) !== leadOpen(status)) next.closedAt = leadOpen(status) ? null : new Date().toISOString();
  must(await sb.from("Lead").update(next).eq("id", id), "save lead");
  const { updatedAt: _u, ...changed } = next;
  void _u;
  await audit(me, "lead.update", "Lead", id, `Lead ${prev.name}: ${status.toLowerCase()}`, diff(prev as unknown as Record<string, unknown>, changed as Record<string, unknown>));
  go(String(form.get("back") ?? "/leads").startsWith("/") ? String(form.get("back") ?? "/leads") : "/leads");
}

/** Keep a post the scan found as a lead (or open the lead it already became). */
export async function saveFind(id: string) {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const f = must(await sb.from("LeadFind").select("*").eq("id", id).maybeSingle(), "post") as LeadFind | null;
  if (!f) return go("/leads", "That post is gone.");
  if (f.leadId) return go(`/leads#lead-${f.leadId}`);
  const lead = must(await sb.from("Lead").insert({
    name: f.title.slice(0, 160), area: f.area, service: f.kind === "COMMERCIAL" ? "Commercial clean" : "Residential clean",
    notes: [f.snippet, f.site && `Found on ${f.site}${f.posted ? `, posted ${f.posted}` : ""}`].filter(Boolean).join("\n"),
    url: f.url, source: "SCAN", followUp: new Date().toISOString().slice(0, 10), createdById: me.id,
  }).select("id").single(), "save lead") as { id: string };
  must(await sb.from("LeadFind").update({ status: "SAVED", leadId: lead.id, decidedAt: new Date().toISOString() }).eq("id", id), "save post");
  await audit(me, "lead.create", "Lead", lead.id, `Lead from a post on ${f.site ?? "the web"}: ${f.title.slice(0, 80)}`);
  go(`/leads#lead-${lead.id}`);
}

export async function dismissFind(id: string) {
  await requireUser("MANAGER");
  must(await admin().from("LeadFind").update({ status: "DISMISSED", decidedAt: new Date().toISOString() }).eq("id", id).eq("status", "NEW"), "dismiss post");
  go("/leads#found");
}

/** The owner's scan settings: on/off and the service area (towns, one per line). */
export async function saveLeadScan(form: FormData) {
  const me = await requireUser("OWNER");
  const prev = await getLeadScan();
  const next = { ...prev, enabled: form.get("enabled") === "on", areas: cleanAreas(String(form.get("areas") ?? "")), radius: cleanRadius(form.get("radius")) };
  await setSettings({ leadScan: next });
  await audit(me, "settings.leadScan", "Setting", "leadScan", `Lead scan ${next.enabled ? "on" : "off"}: ${next.radius} mi around ${next.areas.join("; ") || "no area"}`, diff(prev as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>));
  go("/leads?saved=1#scan");
}

/** Scan now (managers). Runs after the response, since a search takes a minute or two. */
export async function scanNow() {
  await requireUser("MANAGER");
  const sc = await getLeadScan();
  if (!sc.areas.length) return go("/leads#scan", "Add your service area first.");
  after(async () => { await runLeadScan(); });
  go("/leads?scanning=1#found");
}
