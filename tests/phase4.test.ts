import { describe, expect, it } from "vitest";
import { choiceOf, describeSeries, isLastOfMonth, nthOf, nthWeekday, patternFromChoice, seriesDates } from "../src/lib/series";
import { dayLimit, estimateMinutes, expectedEnd, fmtMinutes, loadHours, median, overbooked } from "../src/lib/estimate";
import { directionsUrl, rankPeople, type PersonDay } from "../src/lib/schedule";
import { lastWeeks, mondayOf, onTime, pct, weeklyLabour } from "../src/lib/trends";

describe("job series dates", () => {
  const weekly = (everyWeeks: number, endDate: string | null = null) => ({ pattern: "weekly" as const, everyWeeks, nth: null, startDate: "2026-12-01", endDate });
  it("lands every week, every 2 and every 4 weeks on the start weekday", () => {
    expect(seriesDates(weekly(1), "2026-12-01", "2026-12-22")).toEqual(["2026-12-01", "2026-12-08", "2026-12-15", "2026-12-22"]);
    expect(seriesDates(weekly(2), "2026-12-01", "2027-01-05")).toEqual(["2026-12-01", "2026-12-15", "2026-12-29"]);
    expect(seriesDates(weekly(4), "2026-12-01", "2027-02-01")).toEqual(["2026-12-01", "2026-12-29", "2027-01-26"]);
  });
  it("keeps the every-2-weeks rhythm when asked from a later date", () => {
    expect(seriesDates(weekly(2), "2026-12-10", "2026-12-31")).toEqual(["2026-12-15", "2026-12-29"]);
  });
  it("never goes before the start or past the end", () => {
    expect(seriesDates(weekly(1, "2026-12-10"), "2026-11-01", "2026-12-31")).toEqual(["2026-12-01", "2026-12-08"]);
    expect(seriesDates(weekly(1, "2026-11-30"), "2026-11-01", "2026-12-31")).toEqual([]);
  });
  it("monthly on the nth weekday, and the last one", () => {
    // 2026-12-08 is the 2nd Tuesday of December.
    expect(nthOf("2026-12-08")).toBe(2);
    const m = { pattern: "monthly" as const, everyWeeks: 1, nth: 2, startDate: "2026-12-08", endDate: null };
    expect(seriesDates(m, "2026-12-01", "2027-03-31")).toEqual(["2026-12-08", "2027-01-12", "2027-02-09", "2027-03-09"]);
    const last = { ...m, nth: 5, startDate: "2026-12-25" }; // a Friday
    expect(seriesDates(last, "2026-12-01", "2027-02-28")).toEqual(["2026-12-25", "2027-01-29", "2027-02-26"]);
    expect(nthWeekday("2027-02", 1, 5)).toBe("2027-02-22");
    expect(nthWeekday("2027-02", 1, 4)).toBe("2027-02-22");
    expect(isLastOfMonth("2026-12-25")).toBe(true);
  });
  it("describes and round-trips the form choice", () => {
    expect(describeSeries(weekly(1))).toBe("Every week on Tuesday");
    expect(describeSeries(weekly(2))).toBe("Every 2 weeks on Tuesday");
    expect(describeSeries({ pattern: "monthly", everyWeeks: 1, nth: 5, startDate: "2026-12-25" })).toBe("Monthly on the last Friday");
    expect(patternFromChoice("once", "2026-12-01")).toBeNull();
    expect(patternFromChoice("m", "2026-12-29")).toEqual({ pattern: "monthly", everyWeeks: 1, nth: 4 }); // 5th Tuesday → 4th
    for (const c of ["w1", "w2", "w4", "m", "mlast"]) expect(choiceOf(patternFromChoice(c, "2026-12-08")!)).toBe(c);
  });
});

describe("job length from history", () => {
  it("uses the median of the last 10 real visits", () => {
    expect(median([30, 10, 20])).toBe(20);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(estimateMinutes([120, 130, 400, 125], 60)).toEqual({ minutes: 130, source: "history", visits: 4 });
    // A forgotten check-out (20 h) and a 2-minute tap are ignored.
    expect(estimateMinutes([1200, 2, 90], null)).toEqual({ minutes: 90, source: "history", visits: 1 });
    expect(estimateMinutes(Array(15).fill(60).concat([500]), null)?.visits).toBe(10);
  });
  it("falls back to task minutes, then nothing", () => {
    expect(estimateMinutes([], 47)).toEqual({ minutes: 45, source: "tasks", visits: 0 });
    expect(estimateMinutes([], 0)).toBeNull();
  });
  it("feeds schedule load and the expected end", () => {
    const job = { date: "2026-12-01", startTime: "18:00", endTime: null };
    expect(loadHours(job, { minutes: 90, source: "history", visits: 3 })).toBe(1.5);
    expect(loadHours(job, null)).toBe(3);
    expect(expectedEnd(job, { minutes: 90, source: "history", visits: 3 })).toBe("19:30");
    expect(expectedEnd({ ...job, endTime: "20:00" }, null)).toBe("20:00");
    expect(fmtMinutes(130)).toBe("2 h 10 min");
    expect(fmtMinutes(45)).toBe("45 min");
  });
  it("flags overbooked days against availability (8 h when not set)", () => {
    expect(dayLimit(undefined)).toBe(8);
    expect(dayLimit({ weekday: 1, available: false, startTime: null, endTime: null })).toBe(0);
    expect(dayLimit({ weekday: 1, available: true, startTime: "09:00", endTime: "15:30" })).toBe(6.5);
    expect(overbooked(9, undefined).over).toBe(true);
    expect(overbooked(8, undefined).over).toBe(false);
    expect(overbooked(7, { weekday: 1, available: true, startTime: "09:00", endTime: "15:00" })).toMatchObject({ over: true, limit: 6 });
  });
});

describe("suggesting people for a job", () => {
  // Tuesday 2026-12-01, 18:00, 2 hours.
  const job = { id: "j", date: "2026-12-01", startTime: "18:00", endTime: null };
  const site = { lat: 41.88, lng: -87.63 };
  const p = (id: string, x: Partial<PersonDay> = {}): PersonDay => ({ id, name: id, timeOff: [], availability: [], otherJobs: [], weekHours: 10, ...x });
  it("puts blocked people last and lighter weeks first", () => {
    const ranked = rankPeople(job, 2, site, [
      p("busy", { weekHours: 30 }),
      p("light", { weekHours: 5 }),
      p("off", { timeOff: [{ startDate: "2026-12-01", endDate: "2026-12-02", status: "APPROVED" }] }),
      p("clash", { otherJobs: [{ id: "x", date: "2026-12-01", startTime: "19:00", endTime: "20:00", lat: null, lng: null }] }),
      p("noTue", { availability: [{ weekday: 1, available: false, startTime: null, endTime: null }] }),
    ], 40);
    expect(ranked.slice(0, 2).map((r) => r.id)).toEqual(["light", "busy"]);
    expect(ranked.slice(2).every((r) => r.blocked)).toBe(true);
    expect(ranked.find((r) => r.id === "off")!.notes).toContain("Approved time off");
    expect(ranked.find((r) => r.id === "clash")!.notes).toContain("Another job at 19:00");
  });
  it("prefers someone already nearby that day, and warns about overtime and pending time off", () => {
    const near = p("near", { weekHours: 12, otherJobs: [{ id: "a", date: "2026-12-01", startTime: "09:00", endTime: "11:00", lat: 41.881, lng: -87.631 }] });
    const far = p("far", { weekHours: 12, otherJobs: [{ id: "b", date: "2026-12-01", startTime: "09:00", endTime: "11:00", lat: 42.2, lng: -87.9 }] });
    const ranked = rankPeople(job, 2, site, [far, near], 40);
    expect(ranked[0].id).toBe("near");
    expect(ranked[1].miles).toBeGreaterThan(20);
    const ot = rankPeople(job, 2, site, [p("ot", { weekHours: 39 })], 40)[0];
    expect(ot.notes.some((n) => n.startsWith("Overtime"))).toBe(true);
    expect(ot.blocked).toBe(false);
    const pend = rankPeople(job, 2, site, [p("pend", { timeOff: [{ startDate: "2026-12-01", endDate: "2026-12-01", status: "PENDING" }] })], 40)[0];
    expect(pend.notes).toContain("Asked for that day off");
    expect(pend.blocked).toBe(false);
  });
  it("flags a job outside someone's available hours", () => {
    const r = rankPeople(job, 2, site, [p("early", { availability: [{ weekday: 1, available: true, startTime: "08:00", endTime: "19:00" }] })], 40)[0];
    expect(r.notes).toContain("Only available 08:00–19:00");
  });
});

describe("directions for the day", () => {
  it("builds one Google Maps link through every stop in order", () => {
    const url = directionsUrl(["1 A St, Chicago", "2 B St, Chicago", "3 C St, Chicago"])!;
    const q = new URL(url).searchParams;
    expect(q.get("destination")).toBe("3 C St, Chicago");
    expect(q.get("waypoints")).toBe("1 A St, Chicago|2 B St, Chicago");
    expect(q.get("origin")).toBeNull(); // from wherever the phone is
    expect(new URL(directionsUrl(["Only stop"])!).searchParams.get("waypoints")).toBeNull();
    expect(directionsUrl([" ", ""])).toBeNull();
    expect(new URL(directionsUrl(Array.from({ length: 14 }, (_, i) => `${i}`))!).searchParams.get("destination")).toBe("9");
  });
});

describe("owner trends", () => {
  it("buckets dates into Mon–Sun weeks", () => {
    expect(mondayOf("2026-12-06")).toBe("2026-11-30"); // Sunday
    expect(mondayOf("2026-11-30")).toBe("2026-11-30");
    expect(lastWeeks(3, "2026-12-02")).toEqual(["2026-11-16", "2026-11-23", "2026-11-30"]);
  });
  it("costs labour from paid time with overtime at 1.5× per person per week", () => {
    // 45 h in one week (5 × 9 h shifts, Chicago daytime), $20/h → 40 × 20 + 5 × 30 = 950.
    const shifts = ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"].map((d) => ({ clockIn: `${d}T14:00:00Z`, clockOut: `${d}T23:00:00Z`, approved: true }));
    const other = { rate: 15, shifts: [{ clockIn: "2026-12-01T14:00:00Z", clockOut: "2026-12-01T18:00:00Z", approved: true }], jobs: [], breaks: [{ startedAt: "2026-12-01T15:00:00Z", endedAt: "2026-12-01T16:00:00Z" }] };
    const w = weeklyLabour([{ rate: 20, shifts, jobs: [], breaks: [] }, other], { paidDriveTime: true, paidBreaks: false }, ["2026-11-23", "2026-11-30"]);
    expect(w.get("2026-11-30")).toEqual({ hours: 48, overtime: 5, cost: 950 + 45, staff: 2 });
    expect(w.get("2026-11-23")).toEqual({ hours: 0, overtime: 0, cost: 0, staff: 0 });
    // Job time only when drive time isn't paid.
    const jobOnly = weeklyLabour([{ rate: 20, shifts, jobs: [{ clockIn: "2026-12-01T15:00:00Z", clockOut: "2026-12-01T17:00:00Z", approved: true }], breaks: [] }], { paidDriveTime: false, paidBreaks: false }, ["2026-11-30"]);
    expect(jobOnly.get("2026-11-30")).toMatchObject({ hours: 2, cost: 40 });
  });
  it("counts arrival as on time within the late grace (Chicago time)", () => {
    // 18:00 Chicago on Dec 1 = 00:00 UTC Dec 2.
    expect(onTime({ date: "2026-12-01", startTime: "18:00" }, "2026-12-02T00:10:00Z", 15)).toBe(true);
    expect(onTime({ date: "2026-12-01", startTime: "18:00" }, "2026-12-02T00:16:00Z", 15)).toBe(false);
    expect(pct(3, 4)).toBe(75);
    expect(pct(1, 0)).toBeNull();
  });
});
