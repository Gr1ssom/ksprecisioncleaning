import "server-only";
import { admin, must } from "./supabase/server";
import { getSetting, setSettings } from "./settings";
import { leads, notify } from "./notify";
import { cleanAreas, cleanRadius, parseScanReply } from "./myday";
import { localDate } from "./format";

// Daily lead scan: Claude, with Anthropic's server-side web search, looks for PUBLIC posts from the
// last couple of weeks where people in the service area ask for a house or commercial cleaner
// (public Facebook posts and pages, Reddit, Nextdoor's public pages, Craigslist, local forums).
// It can't see private Facebook groups or anything behind a login, and we never scrape. Each
// link is kept once (LeadFind.url is unique) for a manager to save as a lead or dismiss.
// Needs ANTHROPIC_API_KEY and at least one service area; never throws.

export type LeadScanSettings = { enabled: boolean; areas: string[]; radius: number; lastRun: string | null; lastNote: string | null };

/** Until the owner changes it: the I-44 stretch from Sullivan to Cuba, 25 miles around. */
export const DEFAULT_AREAS = ["63080 (Sullivan, MO)", "65453 (Cuba, MO)"];

export async function getLeadScan(): Promise<LeadScanSettings> {
  const s = (await getSetting<Partial<LeadScanSettings>>("leadScan")) ?? {};
  return { enabled: s.enabled !== false, areas: s.areas ? cleanAreas(s.areas) : DEFAULT_AREAS, radius: cleanRadius(s.radius), lastRun: s.lastRun ?? null, lastNote: s.lastNote ?? null };
}

const MODEL = "claude-opus-5-5";
const SYSTEM = "You help a small residential and commercial cleaning company find people who are publicly asking for cleaning help. "
  + "Use web search. Only report posts you actually saw in search results, with their real links; never invent a post or a URL. "
  + "Skip ads and posts by cleaning businesses offering their own services, job postings for cleaners looking for work, and anything older than about three weeks. "
  + "Finish with the JSON answer only, no other text.";

function prompt(areas: string[], radius: number, today: string) {
  return [
    `Today is ${today}. Find recent public posts (last 3 weeks) from people or businesses within about ${radius} miles of: ${areas.join("; ")}${areas.length > 1 ? " (and the towns between them)" : ""}. Include nearby towns in that range, not only the ones named.`,
    "They are asking for, or asking for recommendations for: a house cleaner, maid service, deep clean, move-in/move-out clean, Airbnb turnover, post-construction clean, or office / commercial / janitorial cleaning.",
    "Look on public Facebook posts, pages and public groups, Reddit (local subreddits), Nextdoor public posts, Craigslist (services wanted / gigs), and local forums or community boards.",
    "Up to 15 posts, best and newest first. For each: the direct link to the post, a short title, one or two sentences of what they need, the site, residential or commercial, when it was posted if shown, and the town.",
    'Answer with only this JSON: {"posts":[{"url":"https://...","title":"...","snippet":"...","site":"facebook.com","kind":"residential","posted":"2 days ago","area":"Town"}]}',
  ].join("\n");
}

type ApiReply = { stop_reason?: string; content?: { type: string; text?: string }[]; error?: { message?: string } };

async function ask(key: string, areas: string[], radius: number, today: string): Promise<{ text: string } | { note: string }> {
  const messages: { role: "user" | "assistant"; content: unknown }[] = [{ role: "user", content: prompt(areas, radius, today) }];
  for (let turn = 0; turn < 3; turn++) {
    let res: Response;
    try {
      res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2026-10-21", "anthropic-beta": "server-side-fallback-2026-07-01" },
        body: JSON.stringify({
          model: MODEL, max_tokens: 16000, output_config: { effort: "low" }, fallbacks: "default", system: SYSTEM,
          tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 8 }], messages,
        }),
        signal: AbortSignal.timeout(240_000), cache: "no-store",
      });
    } catch (e) {
      return { note: `Couldn't reach the AI service (${(e as Error).name === "TimeoutError" ? "timed out" : "network error"}).` };
    }
    const body = (await res.json().catch(() => null)) as ApiReply | null;
    if (!res.ok || !body) {
      console.error(`Lead scan: Anthropic API ${res.status}: ${body?.error?.message?.slice(0, 200) ?? "no body"}`);
      return { note: res.status === 401 || res.status === 403 ? "The AI service refused the API key." : res.status === 429 ? "Too many searches right now; it tries again tomorrow." : `The search failed (error ${res.status}).` };
    }
    if (body.stop_reason === "pause_turn") { messages.push({ role: "assistant", content: body.content ?? [] }); continue; }
    if (body.stop_reason === "refusal") return { note: "The search declined this request." };
    return { text: (body.content ?? []).filter((b) => b.type === "text" && b.text).map((b) => b.text).join("\n") };
  }
  return { note: "The search took too long." };
}

/** Run the scan now. Returns how many new posts were kept, or a note saying why none. */
export async function runLeadScan(): Promise<{ added: number; note: string | null }> {
  const s = await getLeadScan();
  const day = localDate(new Date());
  const done = async (added: number, note: string | null) => {
    await setSettings({ leadScan: { ...s, lastRun: new Date().toISOString(), lastNote: note } }).catch(() => {});
    return { added, note };
  };
  try {
    if (!s.areas.length) return { added: 0, note: "Add your service area first." };
    const key = process.env.ANTHROPIC_API_KEY?.trim();
    if (!key) return done(0, "The scan needs ANTHROPIC_API_KEY on the server (the same key the Safety Data Sheet lookup uses).");
    const r = await ask(key, s.areas, s.radius, day);
    if ("note" in r) return done(0, r.note);
    const posts = parseScanReply(r.text);
    if (!posts.length) return done(0, "No new public posts asking for a cleaner this time.");
    const rows = must(await admin().from("LeadFind").upsert(posts, { onConflict: "url", ignoreDuplicates: true }).select("id"), "save posts") as { id: string }[];
    if (rows.length) {
      await notify(await leads("both"), { kind: "request", title: `${rows.length} new ${rows.length === 1 ? "post" : "posts"} asking for a cleaner`, body: "Found online today. Save the good ones as leads.", url: "/leads#found", dedupe: `lead-scan:${day}` });
    }
    return done(rows.length, rows.length ? null : "Nothing new since the last scan.");
  } catch (e) {
    console.error("Lead scan failed:", e);
    return done(0, "The scan failed; it tries again tomorrow.");
  }
}
