// Pure Safety Data Sheet rules (no server imports) so they can be unit tested and used in forms.

export const SDS_FILE_MAX = 7_000_000; // server actions accept 8 MB bodies
export const SDS_FILE_ACCEPT = ".pdf,image/*";
export const SDS_FETCH_MAX = 10_000_000; // a PDF found online is stored up to 10 MB
const EXT_OK = /\.(pdf|png|jpe?g|webp|heic)$/i;

/** Why a file can't be attached as an SDS, or null when it is fine. */
export function sdsFileProblem(f: { name: string; size: number }): string | null {
  if (!EXT_OK.test(f.name)) return "That file type isn't supported. Use the SDS PDF, or a photo of it.";
  if (f.size > SDS_FILE_MAX) return "That file is over 7 MB. Paste the link to the SDS instead.";
  return null;
}

/** The product name without sizes and pack counts ("Clorox Clean-Up 32 oz (case of 9)" → "Clorox Clean-Up"). */
export function cleanProductName(name: string): string {
  return name
    .replace(/[\r\n\t"]+/g, " ")
    .replace(/\((?:[^)]*\b(?:case|pack|pk|ct|count)\b[^)]*)\)/gi, " ")
    .replace(/\b(?:case|pack|box)\s+of\s+\d+\b/gi, " ")
    .replace(/\b\d+(?:\.\d+)?\s*(?:-\s*)?(?:fl\.?\s*oz|oz|ounces?|gal(?:lons?)?|qt|quarts?|l|liters?|litres?|ml|lbs?|pounds?|kg|g|ct|count|pk|pack|rolls?|sheets?)\b\.?/gi, " ")
    .replace(/\b\d+\s*[x×]\s*\d+\b/gi, " ")
    .replace(/[\s,/–—-]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, 160);
}

// Common janitorial brands, longest first so "Simple Green" wins over "Green".
const BRANDS = [
  "Bar Keepers Friend", "Scrubbing Bubbles", "Seventh Generation", "Spic and Span", "Simple Green", "Formula 409",
  "Lime-A-Way", "Goo Gone", "Soft Scrub", "Old English", "Mr. Clean", "Pine-Sol", "Clean Quick", "Murphy",
  "Clorox", "Lysol", "Zep", "Ecolab", "Spartan", "3M", "Diversey", "Betco", "Windex", "Comet", "Bona", "Rubbermaid",
  "Method", "Nilodor", "Avmor", "Hillyard", "Claire", "Stearns", "Nyco", "Fabuloso", "Ajax", "Dawn", "Weiman", "Purell",
  "GOJO", "CLR", "Tilex", "Pledge", "Glade", "Febreze", "Brillo", "Swiffer", "Odoban", "Oust", "Kaivac", "Misty",
  "Sani-Cloth", "PDI", "Sprayway", "Stanley Home", "Cascade", "Finish", "Pure Bright", "Bleach-Rite",
].sort((a, b) => b.length - a.length);

/** A best guess at the manufacturer or brand from an inventory name; null when nothing matches. */
export function guessManufacturer(name: string): string | null {
  const n = ` ${name.toLowerCase()} `;
  for (const b of BRANDS) {
    const esc = b.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`[^a-z0-9]${esc}[^a-z0-9]`).test(n)) return b;
  }
  return null;
}

/** One-tap web search for the sheet when the automatic search found nothing. */
export function sdsSearchUrl(name: string): string {
  const q = `"${cleanProductName(name) || name.replace(/"/g, "")}" safety data sheet pdf`;
  return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
}

/** Does this look like a PDF file? ("%PDF-" in the first 1 KB, as the PDF spec allows.) */
export function isPdf(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 1024);
  for (let i = 0; i + 4 < head.length; i++) {
    if (head[i] === 0x25 && head[i + 1] === 0x50 && head[i + 2] === 0x44 && head[i + 3] === 0x46 && head[i + 4] === 0x2d) return true;
  }
  return false;
}

/**
 * Is this a public web address the server may fetch? Only http(s), no login in the URL, and no
 * local or private-network hosts (the link comes from the web, so it must not reach inside).
 */
export function publicUrl(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password) return null;
  if (u.port && u.port !== "80" && u.port !== "443") return null;
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h.includes(".") || /\.(local|localhost|internal|lan|home|corp)$/.test(h) || h === "localhost") return null;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(":")) return null; // bare IP addresses (v4 or v6)
  return u.toString();
}

export type SdsReply = { found: boolean; productName: string | null; manufacturer: string | null; urls: string[] };

/**
 * Pull the JSON answer out of the model's reply. Accepts a bare object, a ```json fence, or an
 * object surrounded by prose; returns null when there is no usable answer.
 */
export function parseSdsReply(text: string): SdsReply | null {
  const candidates: string[] = [];
  for (const m of text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) candidates.push(m[1]);
  // Every balanced {...} at the top level, last first (the answer usually comes last).
  const objs: string[] = [];
  let depth = 0, start = -1, inStr = false, esc = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === "\"") inStr = false; continue; }
    if (c === "\"") { if (depth > 0) inStr = true; continue; }
    if (c === "{") { if (depth === 0) start = i; depth++; }
    else if (c === "}" && depth > 0) { depth--; if (depth === 0 && start >= 0) objs.push(text.slice(start, i + 1)); }
  }
  candidates.push(...objs.reverse());
  for (const raw of candidates) {
    let v: unknown;
    try { v = JSON.parse(raw.trim()); } catch { continue; }
    if (!v || typeof v !== "object" || Array.isArray(v)) continue;
    const o = v as Record<string, unknown>;
    if (!("urls" in o) && !("found" in o) && !("url" in o)) continue;
    const list = Array.isArray(o.urls) ? o.urls : typeof o.url === "string" ? [o.url] : [];
    const urls = [...new Set(list.filter((x): x is string => typeof x === "string").map(publicUrl).filter((x): x is string => !!x))].slice(0, 3);
    const str = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim().slice(0, 160) : null);
    return { found: o.found === true && urls.length > 0, productName: str(o.productName), manufacturer: str(o.manufacturer), urls };
  }
  return null;
}

/** A file name people recognise when they download the stored copy. */
export function sdsFileName(productName: string): string {
  const slug = cleanProductName(productName).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return `${slug || "product"}-sds.pdf`;
}

/** A search left SEARCHING this long didn't finish (the server stopped it); offer to try again. */
export const SDS_SEARCH_STALE_MS = 15 * 60_000;
export type SdsState = "found" | "searching" | "stuck" | "missing";
/** What the page shows for an item: its active sheet (or none). */
export function sdsState(sheet: { status: string; updatedAt: string; filePath: string | null; url: string | null } | null | undefined, now = Date.now()): SdsState {
  if (!sheet) return "missing";
  if (sheet.status === "FOUND" && (sheet.filePath || sheet.url)) return "found";
  if (sheet.status === "SEARCHING") return now - Date.parse(sheet.updatedAt) > SDS_SEARCH_STALE_MS ? "stuck" : "searching";
  return "missing";
}
