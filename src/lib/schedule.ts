// Who fits a job best, and the day's route. Pure (unit-tested).
import { distanceM } from "./geo";
import { jobSpan, weekdayOf, type Availability, type Sched, type TimeOffRow } from "./worktime";

export type PersonDay = {
  id: string; name: string;
  timeOff: TimeOffRow[];
  availability: Availability[];
  /** Their other jobs that day (not cancelled), with the location's coordinates when known. */
  otherJobs: (Sched & { lat: number | null; lng: number | null })[];
  /** Paid hours so far that week + estimated hours of their jobs still to come (not this one). */
  weekHours: number;
  /** Training sign-off for this location (from trainingFit): a note, a penalty, or a block when required. */
  training?: { note: string | null; score: number; blocked: boolean };
};

export type Fit = {
  id: string; name: string;
  /** Plain reasons, worst first ("Approved time off", "Free all day"). */
  notes: string[];
  /** Something that rules them out: approved time off, not working that day, or another job at the same time. */
  blocked: boolean;
  weekHours: number; projected: number;
  /** Straight-line miles to their nearest other job that day, null if they have none there. */
  miles: number | null;
  score: number;
};

/**
 * Rank people for a job (`jobHrs` = its expected length). Lower score is better: anything that
 * blocks them first, then not-decided time off, outside their hours, overtime, then lighter weeks
 * and shorter hops from their other jobs that day.
 */
export function rankPeople(job: Sched & { id?: string }, jobHrs: number, site: { lat: number | null; lng: number | null }, people: PersonDay[], overtimeHours: number): Fit[] {
  const mine = { start: jobSpan(job).start, end: jobSpan(job).start + jobHrs * 3_600_000 };
  return people.map((p) => {
    const notes: string[] = [];
    let score = 0, blocked = false;
    const off = p.timeOff.find((o) => (o.status === "APPROVED" || o.status === "PENDING") && o.startDate <= job.date && job.date <= o.endDate);
    if (off?.status === "APPROVED") { notes.push("Approved time off"); blocked = true; score += 1000; }
    else if (off) { notes.push("Asked for that day off"); score += 200; }
    const av = p.availability.find((a) => a.weekday === weekdayOf(job.date));
    if (av && !av.available) { notes.push("Doesn't work that weekday"); blocked = true; score += 1000; }
    else if (av?.startTime && av.endTime) {
      const endMin = Math.round((mine.end - mine.start) / 60000) + toMin(job.startTime);
      if (job.startTime < av.startTime || endMin > toMin(av.endTime)) { notes.push(`Only available ${av.startTime}–${av.endTime}`); score += 150; }
    }
    if (p.training?.note) {
      if (p.training.blocked) { notes.push(p.training.note); blocked = true; }
      else notes.push(p.training.note);
      score += p.training.score;
    }
    const others = p.otherJobs.filter((o) => o.id !== job.id && o.date === job.date);
    const clash = others.find((o) => { const s = jobSpan(o); return s.start < mine.end && mine.start < s.end; });
    if (clash) { notes.push(`Another work order at ${clash.startTime}`); blocked = true; score += 1000; }
    const projected = p.weekHours + jobHrs;
    if (projected > overtimeHours) { notes.push(`Overtime: about ${Math.round(projected)} h that week`); score += 100; }
    let miles: number | null = null;
    if (site.lat != null && site.lng != null) {
      for (const o of others) if (o.lat != null && o.lng != null) {
        const mi = distanceM(site.lat, site.lng, o.lat, o.lng) / 1609.344;
        if (miles == null || mi < miles) miles = mi;
      }
    }
    if (!others.length && !blocked) notes.push("No other work orders that day");
    else if (miles != null && !clash) notes.push(`${miles < 0.1 ? "Same site" : `${miles.toFixed(1)} mi`} from their other work order that day`);
    // Lighter weeks first (2 points an hour), then shorter hops (1 point a mile, capped).
    score += p.weekHours * 2 + (miles == null ? 5 : Math.min(miles, 30));
    return { id: p.id, name: p.name, notes, blocked, weekHours: round1(p.weekHours), projected: round1(projected), miles: miles == null ? null : round1(miles), score };
  }).sort((a, b) => a.score - b.score || a.name.localeCompare(b.name));
}
const toMin = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
const round1 = (v: number) => Math.round(v * 10) / 10;

/** Google Maps allows a destination plus up to 9 stops on the way in one link. */
export const MAX_ROUTE_STOPS = 10;
/**
 * One "Directions for the day" link: from wherever the phone is, through each stop in order, to the
 * last one. Free Google Maps link, no API key. Stops past the 10th are left off (say so on screen).
 */
export function directionsUrl(addresses: string[]): string | null {
  const stops = addresses.map((a) => a.trim()).filter(Boolean).slice(0, MAX_ROUTE_STOPS);
  if (!stops.length) return null;
  const p = new URLSearchParams({ api: "1", destination: stops[stops.length - 1], travelmode: "driving" });
  if (stops.length > 1) p.set("waypoints", stops.slice(0, -1).join("|"));
  return `https://www.google.com/maps/dir/?${p.toString()}`;
}
