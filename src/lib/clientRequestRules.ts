// Client requests and quotes: what a client may send from the portal and how a request moves
// from new to booked. Pure (no server imports), unit-tested.

export type RequestKind = "VISIT" | "QUOTE";
export type RequestStatus = "NEW" | "QUOTED" | "BOOKED" | "DECLINED" | "CLOSED";
export const REQUEST_REPEATS = ["once", "wd", "w1", "w2", "w4", "m", "md"] as const;
/** At most this many requests a client can send in 24 hours (the portal link has no sign-in). */
export const REQUESTS_PER_DAY = 5;

export type RequestInput = {
  kind: RequestKind; locationId: string | null; serviceTypeId: string | null;
  preferredDate: string | null; preferredTime: string | null; repeat: string;
  details: string | null; contactName: string | null; contactPhone: string | null;
};

const DAY = 86400_000;
const clip = (v: unknown, n: number) => { const s = String(v ?? "").trim(); return s ? s.slice(0, n) : null; };

/**
 * Check a portal request form. `locations`/`services` are what this client may pick; `today` is the
 * Chicago date. Returns the clean request or a sentence saying what to fix.
 */
export function parseRequest(f: Record<string, unknown>, o: { locations: string[]; services: string[]; today: string }):
  { ok: true; value: RequestInput } | { ok: false; error: string } {
  const kind = f.kind === "QUOTE" ? "QUOTE" : "VISIT";
  const locationId = clip(f.locationId, 64);
  if (locationId && !o.locations.includes(locationId)) return { ok: false, error: "Pick one of your locations, or choose \"Somewhere else\" and give the address." };
  const serviceTypeId = clip(f.serviceTypeId, 64);
  if (serviceTypeId && !o.services.includes(serviceTypeId)) return { ok: false, error: "Pick a service from the list." };
  const preferredDate = clip(f.preferredDate, 10);
  if (preferredDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(preferredDate) || Number.isNaN(Date.parse(preferredDate))) return { ok: false, error: "That date doesn't look right. Pick it from the calendar." };
    if (preferredDate < o.today) return { ok: false, error: "Pick a date from today on." };
    if (Date.parse(preferredDate) - Date.parse(o.today) > 365 * DAY) return { ok: false, error: "Pick a date within the next year." };
  }
  const preferredTime = clip(f.preferredTime, 5);
  if (preferredTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(preferredTime)) return { ok: false, error: "That time doesn't look right. Pick it again." };
  const repeat = (REQUEST_REPEATS as readonly string[]).includes(String(f.repeat)) ? String(f.repeat) : "once";
  const details = clip(f.details, 1000);
  if (!locationId && !details) return { ok: false, error: "Tell us where: pick a location, or write the address in the details." };
  return {
    ok: true,
    value: { kind, locationId, serviceTypeId, preferredDate, preferredTime, repeat, details, contactName: clip(f.contactName, 80), contactPhone: clip(f.contactPhone, 30) },
  };
}

/** Who may move a request where. Clients answer quotes; managers quote, book or close. */
export function canMove(from: RequestStatus, to: RequestStatus, by: "client" | "manager") {
  if (by === "client") return from === "QUOTED" && (to === "BOOKED" || to === "DECLINED");
  if (to === "QUOTED") return from === "NEW" || from === "QUOTED"; // a new quote replaces the last one
  if (to === "BOOKED") return from === "NEW" || from === "QUOTED"; // booked straight away (e.g. after a call)
  if (to === "CLOSED") return from === "NEW" || from === "QUOTED" || from === "DECLINED";
  return false;
}

/** Plain words for each status, client side and team side. */
export const REQUEST_LABEL: Record<RequestStatus, { client: string; team: string }> = {
  NEW: { client: "Sent, we'll get back to you", team: "new" },
  QUOTED: { client: "Quote ready", team: "quoted" },
  BOOKED: { client: "Booked", team: "booked" },
  DECLINED: { client: "You declined", team: "declined" },
  CLOSED: { client: "Closed", team: "closed" },
};

/**
 * Should accepting a quote set the client's price for that service? Only when they have none yet:
 * an existing price is never changed by a quote (the manager is told instead).
 */
export function priceAction(quote: number | null, current: number | null): "set" | "differs" | "none" {
  if (quote == null) return "none";
  if (current == null) return "set";
  return Math.abs(current - quote) >= 0.005 ? "differs" : "none";
}
