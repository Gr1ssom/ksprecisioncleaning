import "server-only";
import { after } from "next/server";
import { admin } from "./supabase/server";
import { removeImages } from "./storage";
import { audit } from "./audit";
import { SDS_FETCH_MAX, cleanProductName, guessManufacturer, isPdf, parseSdsReply, publicUrl, sdsFileName } from "./sdsRules";

// Automatic Safety Data Sheet lookup. When an inventory item is added (or renamed) we ask Claude,
// with Anthropic's server-side web search, for the manufacturer's SDS PDF, then fetch it ourselves,
// check it really is a PDF and keep a copy in the private media bucket (folder sds/). Nothing here
// throws to the user: every failure ends as NOT_FOUND with a note, and the page offers a web search
// and "Attach by hand".

type SupplyRef = { id: string; name: string; sku: string | null };
export type SdsResult =
  | { status: "FOUND"; url: string; filePath: string; fileName: string; productName: string | null; manufacturer: string | null }
  | { status: "NOT_FOUND"; note: string; manufacturer: string | null };

const MODEL = "claude-opus-5-5";
const API_TIMEOUT_MS = 180_000;
const FETCH_TIMEOUT_MS = 15_000;

const SYSTEM = "You find official Safety Data Sheets (SDS) for janitorial and cleaning products for a US commercial cleaning company. "
  + "Use web search. Only give links you actually saw in search results; never make up or guess a URL. "
  + "Finish with the JSON answer only, no other text.";

function prompt(s: SupplyRef) {
  const name = cleanProductName(s.name) || s.name.replace(/["\r\n]+/g, " ").slice(0, 160);
  const guess = guessManufacturer(s.name);
  return [
    "Find the official Safety Data Sheet (SDS, GHS format, US English) for this product.",
    `Product as written in our inventory: "${name}"`,
    `SKU / item number: ${s.sku ? s.sku.replace(/[\r\n]+/g, " ").slice(0, 60) : "none"}`,
    `Likely manufacturer (guessed from the name, may be wrong): ${guess ?? "unknown"}`,
    "",
    "Give direct links to the SDS PDF file itself, not a search page, product page or SDS portal page.",
    "Prefer the manufacturer's own website; use a large distributor's copy only if the manufacturer has none.",
    "Up to 3 links, best first.",
    "Answer with only this JSON:",
    '{"found": true or false, "productName": "official product name", "manufacturer": "company name", "urls": ["https://..."]}',
  ].join("\n");
}

type ApiBlock = { type: string; text?: string };
type ApiReply = { stop_reason?: string; content?: ApiBlock[]; error?: { message?: string } };

/** Ask Claude (with web search) for candidate SDS links. Returns the reply text, or a note on failure. */
async function askClaude(key: string, s: SupplyRef): Promise<{ text: string } | { note: string }> {
  const messages: { role: "user" | "assistant"; content: unknown }[] = [{ role: "user", content: prompt(s) }];
  // Server tools can pause a long turn (pause_turn); send the turn back to let it finish.
  for (let turn = 0; turn < 3; turn++) {
    let res: Response;
    try {
      res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": key,
          "anthropic-version": "2026-10-21",
          "anthropic-beta": "server-side-fallback-2026-07-01",
        },
        body: JSON.stringify({
          model: MODEL,
          max_tokens: 16000,
          output_config: { effort: "low" },
          fallbacks: "default", // if the model declines, the API retries on a fallback model
          system: SYSTEM,
          tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 5 }],
          messages,
        }),
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
        cache: "no-store",
      });
    } catch (e) {
      return { note: `The automatic search couldn't reach the AI service (${(e as Error).name === "TimeoutError" ? "timed out" : "network error"}).` };
    }
    const body = (await res.json().catch(() => null)) as ApiReply | null;
    if (!res.ok || !body) {
      const why = res.status === 401 || res.status === 403 ? "the API key was refused" : res.status === 429 ? "too many searches right now" : `error ${res.status}`;
      console.error(`SDS lookup: Anthropic API ${res.status}: ${body?.error?.message?.slice(0, 200) ?? "no body"}`);
      return { note: `The automatic search failed (${why}).` };
    }
    if (body.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: body.content ?? [] });
      continue;
    }
    if (body.stop_reason === "refusal") return { note: "The automatic search declined this product." };
    const text = (body.content ?? []).filter((b) => b.type === "text" && b.text).map((b) => b.text).join("\n");
    return { text };
  }
  return { note: "The automatic search took too long." };
}

/** Read a response body up to `cap` bytes; null when it is bigger. */
async function readCapped(res: Response, cap: number): Promise<Uint8Array | null> {
  const len = Number(res.headers.get("content-length") ?? "0");
  if (len > cap) return null;
  const reader = res.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

/** Download a candidate link and keep it only if it really is a PDF (checked by its first bytes). */
async function fetchPdf(url: string): Promise<{ bytes: Uint8Array } | { why: string }> {
  const safe = publicUrl(url);
  if (!safe) return { why: "not a public web link" };
  let res: Response;
  try {
    res = await fetch(safe, {
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { accept: "application/pdf,*/*;q=0.5", "user-agent": "Mozilla/5.0 (compatible; SDS-fetch/1.0)" },
      cache: "no-store",
    });
  } catch (e) {
    return { why: (e as Error).name === "TimeoutError" ? "timed out" : "couldn't be reached" };
  }
  if (res.url && !publicUrl(res.url)) return { why: "redirected somewhere private" };
  if (!res.ok) return { why: `answered ${res.status}` };
  const bytes = await readCapped(res, SDS_FETCH_MAX).catch(() => null);
  if (!bytes) return { why: "over 10 MB or cut off" };
  if (!isPdf(bytes)) return { why: "isn't a PDF" };
  return { bytes };
}

async function uploadPdf(bytes: Uint8Array): Promise<string> {
  const path = `sds/${crypto.randomUUID()}.pdf`;
  const { error } = await admin().storage.from("media").upload(path, Buffer.from(bytes), { contentType: "application/pdf", upsert: false });
  if (error) throw new Error(`Upload failed: ${error.message}`);
  return path;
}

/**
 * Find an item's SDS online, verify it and store a copy. Never throws.
 * Needs ANTHROPIC_API_KEY; without it the result is NOT_FOUND with a note saying so.
 */
export async function findSds(supply: SupplyRef): Promise<SdsResult> {
  const guess = guessManufacturer(supply.name);
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) return { status: "NOT_FOUND", manufacturer: guess, note: "Automatic search isn't set up. Search the web or attach it by hand." };
  try {
    const asked = await askClaude(key, supply);
    if ("note" in asked) return { status: "NOT_FOUND", manufacturer: guess, note: `${asked.note} Search the web or attach it by hand.` };
    const reply = parseSdsReply(asked.text);
    if (!reply || !reply.urls.length) return { status: "NOT_FOUND", manufacturer: reply?.manufacturer ?? guess, note: "No SDS was found online. Search the web or attach it by hand." };
    const tried: string[] = [];
    for (const url of reply.urls) {
      const got = await fetchPdf(url);
      if ("why" in got) { tried.push(`${new URL(url).hostname} ${got.why}`); continue; }
      const filePath = await uploadPdf(got.bytes);
      return { status: "FOUND", url, filePath, fileName: sdsFileName(reply.productName ?? supply.name), productName: reply.productName, manufacturer: reply.manufacturer ?? guess };
    }
    return { status: "NOT_FOUND", manufacturer: reply.manufacturer ?? guess, note: `Links were found but none was a usable PDF (${tried.join("; ").slice(0, 300)}). Search the web or attach it by hand.` };
  } catch (e) {
    console.error("SDS lookup failed:", (e as Error).message);
    return { status: "NOT_FOUND", manufacturer: guess, note: "The automatic search stopped with an error. Try again, or attach it by hand." };
  }
}

/** Run the lookup for a SEARCHING sheet and record the result (unless someone replaced or archived it meanwhile). Never throws. */
export async function runSdsLookup(sheetId: string, supply: SupplyRef) {
  const sb = admin();
  const now = () => new Date().toISOString();
  try {
    const r = await findSds(supply);
    const patch = r.status === "FOUND"
      ? { status: "FOUND", url: r.url, filePath: r.filePath, fileName: r.fileName, productName: r.productName ?? supply.name, manufacturer: r.manufacturer, note: null }
      : { status: "NOT_FOUND", manufacturer: r.manufacturer, note: r.note };
    const { data, error } = await sb.from("SafetySheet").update({ ...patch, checkedAt: now(), updatedAt: now() })
      .eq("id", sheetId).eq("status", "SEARCHING").is("archivedAt", null).select("id");
    const saved = !error && (data?.length ?? 0) > 0;
    if (!saved) {
      if (r.status === "FOUND") await removeImages([r.filePath]); // the copy we just stored is no longer wanted
      if (error) console.error("SDS lookup: saving the result failed:", error.message);
      return;
    }
    await audit(null, r.status === "FOUND" ? "auto.sds.found" : "auto.sds.not_found", "SafetySheet", sheetId,
      r.status === "FOUND" ? `Found the SDS for "${supply.name}" online` : `No SDS found online for "${supply.name}"`,
      { after: r.status === "FOUND" ? { url: r.url, manufacturer: r.manufacturer } : { note: r.note } });
  } catch (e) {
    console.error("SDS lookup failed:", (e as Error).message);
    await sb.from("SafetySheet").update({ status: "NOT_FOUND", note: "The automatic search stopped with an error. Try again, or attach it by hand.", checkedAt: now(), updatedAt: now() })
      .eq("id", sheetId).eq("status", "SEARCHING");
  }
}

/**
 * Mark an inventory item's SDS as "Looking for the SDS…" now and search after the response is sent.
 * A sheet attached by hand is left alone. A sheet found automatically for the old name is archived
 * (kept) and a new search starts. Never throws, so saving the item can't fail because of it.
 */
export async function queueSdsLookup(supplyId: string, actor: { id: string } | null = null): Promise<"queued" | "skipped"> {
  try {
    const sb = admin();
    const { data: supply } = await sb.from("Supply").select("id, name, sku").eq("id", supplyId).maybeSingle();
    if (!supply) return "skipped";
    const { data: active } = await sb.from("SafetySheet").select("id, source, status").eq("supplyId", supplyId).is("archivedAt", null).maybeSingle();
    const now = new Date().toISOString();
    let sheetId: string;
    if (active?.source === "MANUAL") return "skipped";
    if (active && active.status !== "FOUND") {
      const { error } = await sb.from("SafetySheet").update({ status: "SEARCHING", productName: supply.name, note: null, updatedAt: now }).eq("id", active.id);
      if (error) throw new Error(error.message);
      sheetId = active.id;
    } else {
      if (active) {
        await sb.from("SafetySheet").update({ archivedAt: now, updatedAt: now }).eq("id", active.id);
        await audit(actor, "sds.archive", "SafetySheet", active.id, `Archived the SDS found for "${supply.name}"'s old name; searching again`);
      }
      const { data, error } = await sb.from("SafetySheet").insert({ supplyId, productName: supply.name, source: "AUTO", status: "SEARCHING" }).select("id").single();
      if (error || !data) throw new Error(error?.message ?? "no row");
      sheetId = data.id as string;
    }
    after(() => runSdsLookup(sheetId, supply as SupplyRef));
    return "queued";
  } catch (e) {
    console.error("SDS lookup couldn't start:", (e as Error).message);
    return "skipped";
  }
}
