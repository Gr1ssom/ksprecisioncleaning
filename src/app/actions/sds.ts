"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { audit, diff } from "@/lib/audit";
import { uploadDoc } from "@/lib/storage";
import { cleanLink } from "@/lib/sops";
import { sdsFileProblem } from "@/lib/sdsRules";
import { queueSdsLookup } from "@/lib/sds";
import type { SafetySheet } from "@/lib/types";

const s = (f: FormData, k: string) => (String(f.get(k) ?? "").trim() || null);
const refresh = () => { revalidatePath("/sds"); revalidatePath("/inventory"); };

/**
 * Add a Safety Data Sheet by hand, or replace one (`replaces`): the old sheet is archived, never deleted.
 * A link, an uploaded PDF/photo, or both.
 */
export async function saveSheet(_: unknown, form: FormData): Promise<{ error?: string }> {
  const me = await requireUser("MANAGER");
  const sb = admin();
  const productName = s(form, "productName");
  if (!productName) return { error: "Give the product name, as it is on the label." };
  let url: string | null;
  try { url = cleanLink(s(form, "url")); }
  catch { return { error: "That link doesn't look right. Copy the address of the SDS page or PDF and paste it again." }; }
  const file = form.get("file");
  const upload = file instanceof File && file.size > 0 ? file : null;
  if (upload) { const problem = sdsFileProblem(upload); if (problem) return { error: problem }; }
  if (!url && !upload) return { error: "Paste a link to the SDS or upload the PDF, so staff have something to open." };

  const replaces = s(form, "replaces");
  const prev = replaces ? (must(await sb.from("SafetySheet").select("*").eq("id", replaces).maybeSingle(), "SDS") as SafetySheet | null) : null;
  if (replaces && (!prev || prev.archivedAt)) return { error: "That SDS was changed meanwhile. Refresh the page and try again." };
  const supplyId = prev ? prev.supplyId : s(form, "supplyId");
  if (supplyId && !prev) {
    const item = must(await sb.from("Supply").select("id").eq("id", supplyId).maybeSingle(), "item");
    if (!item) return { error: "That inventory item no longer exists. Pick another or leave it blank." };
  }

  let filePath: string | null = null;
  if (upload) {
    try { filePath = await uploadDoc(upload, "sds"); }
    catch (e) { return { error: `${(e as Error).message}. Try again, or paste a link instead.` }; }
  }
  const now = new Date().toISOString();
  // One active sheet per item: the one being replaced, or whatever the item has now, is archived.
  const { data: current } = supplyId
    ? await sb.from("SafetySheet").select("*").eq("supplyId", supplyId).is("archivedAt", null)
    : { data: [] };
  const old = [...((current ?? []) as SafetySheet[]), ...(prev && !prev.supplyId ? [prev] : [])];
  if (old.length) must(await sb.from("SafetySheet").update({ archivedAt: now, updatedAt: now }).in("id", old.map((o) => o.id)), "archive old SDS");
  const data = { supplyId, productName, manufacturer: s(form, "manufacturer"), url, filePath, fileName: upload ? upload.name : null, source: "MANUAL", status: "FOUND", note: null, checkedAt: now };
  const row = must(await sb.from("SafetySheet").insert(data).select("id").single(), "save SDS") as { id: string };
  const was = old[0];
  await audit(me, was ? "sds.replace" : "sds.create", "SafetySheet", row.id,
    was ? `Replaced the SDS for "${productName}"` : `Added the SDS for "${productName}"`,
    was ? diff({ productName: was.productName, manufacturer: was.manufacturer, url: was.url, fileName: was.fileName, source: was.source }, { productName, manufacturer: data.manufacturer, url, fileName: data.fileName, source: "MANUAL" })
      : { after: { productName, manufacturer: data.manufacturer, url, fileName: data.fileName } });
  refresh();
  redirect(supplyId ? `/sds#supply-${supplyId}` : `/sds#sheet-${row.id}`);
}

/** Archive a sheet (kept for the record). The item then shows "No SDS yet". */
export async function archiveSheet(form: FormData) {
  const me = await requireUser("MANAGER");
  const id = String(form.get("id") ?? "");
  const sb = admin();
  const prev = must(await sb.from("SafetySheet").select("productName, archivedAt").eq("id", id).maybeSingle(), "SDS") as Pick<SafetySheet, "productName" | "archivedAt"> | null;
  if (!prev || prev.archivedAt) redirect("/sds");
  const now = new Date().toISOString();
  must(await sb.from("SafetySheet").update({ archivedAt: now, updatedAt: now }).eq("id", id), "archive SDS");
  await audit(me, "sds.archive", "SafetySheet", id, `Archived the SDS for "${prev.productName}"`);
  refresh();
  redirect("/sds");
}

/** Run the automatic search again for an inventory item (not for a sheet attached by hand). */
export async function retrySds(form: FormData) {
  const me = await requireUser("MANAGER");
  const supplyId = String(form.get("supplyId") ?? "");
  const { data: item } = await admin().from("Supply").select("name").eq("id", supplyId).maybeSingle();
  if (!item) redirect(`/sds?error=${encodeURIComponent("That inventory item no longer exists.")}`);
  const r = await queueSdsLookup(supplyId, me);
  if (r === "queued") await audit(me, "sds.retry", "Supply", supplyId, `Started an automatic SDS search for "${item.name}"`);
  refresh();
  redirect(r === "queued" ? `/sds#supply-${supplyId}` : `/sds?error=${encodeURIComponent("The search couldn't start. Archive a sheet attached by hand first, or try again in a minute.")}`);
}
