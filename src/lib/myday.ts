// My day: a person's own board (to-dos, meds, food, water, countdowns, journal, goals, notes) and
// the small rules around it. Pure (no server imports), unit-tested. The board is one JSON document
// per person (PersonalBoard), private to them.

export type Todo = { id: string; t: string; d: boolean; dt: string };
export type Countdown = { id: string; n: string; d: string };
export type Goal = { id: string; n: string; c: number; t: number };
export type Board = {
  todos: Todo[];
  /** Meals eaten per day: { "2026-12-05": { Breakfast: "09:10" } }. */
  food: Record<string, Record<string, string | null>>;
  /** Water per day in fifths of a tumbler. */
  water: Record<string, number>;
  cup: number;
  meds: Record<string, { am?: string | null; pm?: string | null }>;
  medT: { am: string; pm: string };
  /** Turn the meds card on or off (not everyone wants it). */
  showMeds: boolean;
  countdowns: Countdown[];
  journal: Record<string, string>;
  /** Goals per month: { "2026-12": [...] }. */
  goals: Record<string, Goal[]>;
  notes: string;
  /** Weekly earnings goal in dollars (owner and managers). */
  weekGoal: number;
  /** Where the weather is for (null = the company's home town, Sullivan, MO). */
  place: { name: string; lat: number; lng: number } | null;
};

/** The app's look, a per-person choice (`User.look`): the brand's black and white, or the dark Halloween theme. */
export const LOOKS = ["classic", "halloween"] as const;
export type Look = (typeof LOOKS)[number];
export const cleanLook = (v: unknown): Look => (v === "halloween" ? "halloween" : "classic");

/**
 * Tap one of the five sections of a tumbler (cup 0 is the first, section 0 the bottom fifth): the day's
 * water becomes that level. Tapping the top filled section of the current level empties that fifth,
 * so a mis-tap is undone with a second tap.
 */
export function tapWater(n: number, cup: number, section: number) {
  const level = cup * 5 + section + 1;
  return Math.max(0, Math.min(60, n === level ? level - 1 : level));
}
/** Weather until someone picks another place: Sullivan, MO 63080. */
export const HOME_PLACE = { name: "Sullivan, MO", lat: 38.2081, lng: -91.1604 };

export const MEALS = ["Breakfast", "Lunch", "Dinner", "Snack"] as const;
export const BOARD_MAX_BYTES = 400_000;

export const emptyBoard = (): Board => ({
  todos: [], food: {}, water: {}, cup: 40, meds: {}, medT: { am: "08:00", pm: "21:00" }, showMeds: true,
  countdowns: [], journal: {}, goals: {}, notes: "", weekGoal: 0, place: null,
});

const isDay = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isTime = (s: unknown): s is string => typeof s === "string" && /^\d{2}:\d{2}$/.test(s);
const str = (s: unknown, max: number) => (typeof s === "string" ? s.slice(0, max) : "");
const id = (s: unknown) => (typeof s === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(s) ? s : Math.random().toString(36).slice(2, 10));
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Any saved or sent value → a well-formed board (unknown keys dropped, bad values replaced). */
export function cleanBoard(raw: unknown): Board {
  const r = obj(raw);
  const b = emptyBoard();
  if (Array.isArray(r.todos)) b.todos = r.todos.slice(0, 1000).flatMap((x) => {
    const t = obj(x);
    const text = str(t.t, 300).trim();
    return text && isDay(t.dt) ? [{ id: id(t.id), t: text, d: t.d === true, dt: t.dt }] : [];
  });
  for (const [k, v] of Object.entries(obj(r.food))) if (isDay(k)) {
    const meals: Record<string, string | null> = {};
    for (const m of MEALS) { const t = obj(v)[m]; if (isTime(t)) meals[m] = t; }
    if (Object.keys(meals).length) b.food[k] = meals;
  }
  for (const [k, v] of Object.entries(obj(r.water))) if (isDay(k) && Number.isFinite(Number(v))) b.water[k] = Math.max(0, Math.min(60, Math.round(Number(v))));
  b.cup = [20, 30, 40].includes(Number(r.cup)) ? Number(r.cup) : 40;
  for (const [k, v] of Object.entries(obj(r.meds))) if (isDay(k)) {
    const m = obj(v), am = isTime(m.am) ? m.am : null, pm = isTime(m.pm) ? m.pm : null;
    if (am || pm) b.meds[k] = { am, pm };
  }
  const mt = obj(r.medT);
  b.medT = { am: isTime(mt.am) ? mt.am : b.medT.am, pm: isTime(mt.pm) ? mt.pm : b.medT.pm };
  b.showMeds = r.showMeds !== false;
  if (Array.isArray(r.countdowns)) b.countdowns = r.countdowns.slice(0, 50).flatMap((x) => {
    const c = obj(x), n = str(c.n, 80).trim();
    return n && isDay(c.d) ? [{ id: id(c.id), n, d: c.d }] : [];
  });
  for (const [k, v] of Object.entries(obj(r.journal))) { const t = str(v, 20000); if (isDay(k) && t.trim()) b.journal[k] = t; }
  for (const [k, v] of Object.entries(obj(r.goals))) if (/^\d{4}-\d{2}$/.test(k) && Array.isArray(v)) {
    const gs = v.slice(0, 30).flatMap((x) => {
      const g = obj(x), n = str(g.n, 120).trim(), t = Math.max(1, Math.min(10000, Math.round(Number(g.t) || 1)));
      return n ? [{ id: id(g.id), n, t, c: Math.max(0, Math.min(t, Math.round(Number(g.c) || 0))) }] : [];
    });
    if (gs.length) b.goals[k] = gs;
  }
  b.notes = str(r.notes, 50000);
  b.weekGoal = Math.max(0, Math.min(1_000_000, Math.round(Number(r.weekGoal) || 0)));
  const p = obj(r.place), lat = Number(p.lat), lng = Number(p.lng);
  b.place = str(p.name, 120).trim() && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && Number.isFinite(lat) && Number.isFinite(lng) ? { name: str(p.name, 120).trim(), lat, lng } : null;
  return b;
}

/** Days out of the last `n` (today included) on which `done(day)` holds, oldest first. */
export function lastDays(today: string, n: number) {
  return Array.from({ length: n }, (_, i) => addDay(today, i - n + 1));
}

/** Morning, afternoon or evening at an hour of the day (0–23). */
export const partOfDay = (h: number) => (h < 12 ? "morning" : h < 17 ? "afternoon" : "evening");

const DAY = 86_400_000;
const utc = (d: string) => Date.parse(d + "T00:00:00Z");
/** Whole days from `from` to `to` (both YYYY-MM-DD). */
export const daysBetween = (from: string, to: string) => Math.round((utc(to) - utc(from)) / DAY);
export const addDay = (d: string, n: number) => new Date(utc(d) + n * DAY).toISOString().slice(0, 10);

/** The next Halloween on or after today. */
export function nextHalloween(today: string) {
  const y = Number(today.slice(0, 4));
  const d = `${y}-10-31`;
  return d >= today ? d : `${y + 1}-10-31`;
}

/** Countdowns still ahead (today included), nearest first, with the days left. */
export function upcoming(cs: Countdown[], today: string) {
  return cs.map((c) => ({ ...c, days: daysBetween(today, c.d) })).filter((c) => c.days >= 0).sort((a, b) => a.days - b.days);
}

/** Days in a row (ending today, or yesterday if today isn't done yet) with both doses taken. */
export function medStreak(meds: Board["meds"], today: string) {
  const both = (d: string) => !!(meds[d]?.am && meds[d]?.pm);
  let d = both(today) ? today : addDay(today, -1), n = 0;
  while (both(d) && n < 3650) { n++; d = addDay(d, -1); }
  return n;
}

/** Water: "2 3/5" style counts of a tumbler from fifths. */
export function fifths(n: number) {
  const t = Math.floor(n / 5), r = n % 5;
  return r ? `${t ? `${t} ` : ""}${r}/5` : String(t);
}

/**
 * The moon on a date: age in days since the new moon, the share lit and its name. Mean synodic
 * month from a known new moon (6 Jan 2000 18:14 UTC); good to within about a day.
 */
export function moonPhase(at: Date) {
  const syn = 29.530588853;
  const age = ((((at.getTime() - Date.UTC(2000, 0, 6, 18, 14)) / DAY) % syn) + syn) % syn;
  const f = age / syn;
  const lit = Math.round(((1 - Math.cos(2 * Math.PI * f)) / 2) * 100);
  const names: [number, string][] = [[1.85, "New moon"], [5.54, "Waxing crescent"], [9.23, "First quarter"], [12.92, "Waxing gibbous"], [16.61, "Full moon"], [20.3, "Waning gibbous"], [23.99, "Last quarter"], [27.68, "Waning crescent"], [30, "New moon"]];
  const name = names.find((x) => age < x[0])![1];
  const toFull = Math.round((((14.765 - age) % syn) + syn) % syn);
  return { age, fraction: f, lit, name, toFull, toNew: Math.round(syn - age) };
}

// ---------- Leads ----------
export const LEAD_STATUSES = ["NEW", "CONTACTED", "WALKTHROUGH", "QUOTED", "WON", "LOST"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const leadLabel = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
export const leadOpen = (s: string) => s !== "WON" && s !== "LOST";

/** A link a scan may keep: http(s), no credentials, tracking parameters dropped, no fragment. */
export function cleanLink(u: unknown): string | null {
  if (typeof u !== "string") return null;
  let url: URL;
  try { url = new URL(u.trim()); } catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  url.hash = "";
  for (const k of [...url.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$|mibextid$|ref$|__)/i.test(k)) url.searchParams.delete(k);
  const out = url.toString();
  return out.length <= 1000 ? out : null;
}

export type FoundPost = { url: string; title: string; snippet: string | null; site: string | null; kind: "RESIDENTIAL" | "COMMERCIAL"; posted: string | null; area: string | null };

/**
 * Read the scan's reply: the last JSON object in the text with a "posts" list. Keeps only posts with
 * a usable link and a title, at most 25, one per link.
 */
export function parseScanReply(text: string): FoundPost[] {
  const at = text.lastIndexOf('{"posts"') >= 0 ? text.lastIndexOf('{"posts"') : text.indexOf("{");
  if (at < 0) return [];
  let raw: unknown;
  const end = text.lastIndexOf("}");
  try { raw = JSON.parse(text.slice(at, end + 1)); } catch { return []; }
  const list = Array.isArray(obj(raw).posts) ? (obj(raw).posts as unknown[]) : [];
  const seen = new Set<string>();
  const out: FoundPost[] = [];
  for (const x of list) {
    const p = obj(x), url = cleanLink(p.url), title = str(p.title, 200).replace(/\s+/g, " ").trim();
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    let site: string | null = str(p.site, 60).trim() || null;
    if (!site) { try { site = new URL(url).hostname.replace(/^www\./, ""); } catch { site = null; } }
    out.push({
      url, title, site,
      snippet: str(p.snippet, 500).replace(/\s+/g, " ").trim() || null,
      kind: /commercial|office|business|janitor/i.test(str(p.kind, 30)) ? "COMMERCIAL" : "RESIDENTIAL",
      posted: str(p.posted, 40).trim() || null,
      area: str(p.area, 80).trim() || null,
    });
    if (out.length >= 25) break;
  }
  return out;
}

/** Service areas (towns or ZIP codes) typed one per line or separated by semicolons: trimmed, de-duplicated, at most 6. */
export function cleanAreas(v: unknown): string[] {
  const parts = (typeof v === "string" ? v.split(/[\n;]+/) : Array.isArray(v) ? v.map(String) : []).map((s) => s.replace(/\s+/g, " ").trim().slice(0, 80)).filter(Boolean);
  const seen = new Set<string>();
  return parts.filter((p) => !seen.has(p.toLowerCase()) && !!seen.add(p.toLowerCase())).slice(0, 6);
}

/** Miles around the service area the scan looks: 5–100, 25 when unset. */
export const cleanRadius = (v: unknown) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? Math.max(5, Math.min(100, n)) : 25; };
