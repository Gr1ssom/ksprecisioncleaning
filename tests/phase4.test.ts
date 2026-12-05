import { describe, expect, it } from "vitest";
import { choiceOf, describeEnd, describeSeries, isLastOfMonth, nextDates, nthOf, nthWeekday, parseRepeat, patternFromChoice, seriesDates } from "../src/lib/series";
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
    expect(patternFromChoice("m", "2026-12-29")).toMatchObject({ pattern: "monthly", everyWeeks: 1, nth: 4 }); // 5th Tuesday → 4th
    for (const c of ["d1", "wd", "w1", "w2", "w3", "w4", "m", "mlast", "md"]) expect(choiceOf({ ...patternFromChoice(c, "2026-12-08")!, startDate: "2026-12-08" })).toBe(c);
    expect(patternFromChoice("custom", "2026-12-08")).toBeNull();
  });
});

describe("flexible repeats", () => {
  // 2026-12-07 is a Monday.
  const base = { everyWeeks: 1, nth: null, startDate: "2026-12-07", endDate: null };
  it("every weekday, and several days a week", () => {
    const wd = { ...base, pattern: "weekly" as const, daysOfWeek: [1, 2, 3, 4, 5] };
    expect(seriesDates(wd, "2026-12-07", "2026-12-15")).toEqual(["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-14", "2026-12-15"]);
    expect(describeSeries(wd)).toBe("Every weekday (Mon–Fri)");
    const mwf = { ...base, pattern: "weekly" as const, everyWeeks: 2, daysOfWeek: [5, 1, 3] };
    expect(seriesDates(mwf, "2026-12-07", "2026-12-27")).toEqual(["2026-12-07", "2026-12-09", "2026-12-11", "2026-12-21", "2026-12-23", "2026-12-25"]);
    expect(describeSeries(mwf)).toBe("Every 2 weeks on Mon, Wed and Fri");
    expect(describeSeries({ ...base, pattern: "weekly", daysOfWeek: [2, 4] })).toBe("Every week on Tue and Thu");
  });
  it("a start mid-week only counts days from the start on, and the 2-week rhythm follows the start week", () => {
    const tt = { ...base, startDate: "2026-12-09", pattern: "weekly" as const, everyWeeks: 2, daysOfWeek: [1, 4] }; // a Wednesday
    expect(seriesDates(tt, "2026-12-01", "2026-12-31")).toEqual(["2026-12-10", "2026-12-21", "2026-12-24"]);
  });
  it("every N days, weekends included", () => {
    const d3 = { ...base, pattern: "daily" as const, everyDays: 3 };
    expect(seriesDates(d3, "2026-12-08", "2026-12-20")).toEqual(["2026-12-10", "2026-12-13", "2026-12-16", "2026-12-19"]);
    expect(describeSeries(d3)).toBe("Every 3 days");
    expect(describeSeries({ ...base, pattern: "daily" })).toBe("Every day");
  });
  it("every N months on a weekday or a date, short months use their last day", () => {
    const q = { ...base, startDate: "2026-12-08", pattern: "monthly" as const, nth: 2, everyMonths: 3 };
    expect(seriesDates(q, "2026-12-01", "2027-12-31")).toEqual(["2026-12-08", "2027-03-09", "2027-06-08", "2027-09-14", "2027-12-14"]);
    expect(describeSeries(q)).toBe("Every 3 months on the 2nd Tuesday");
    const d31 = { ...base, startDate: "2027-01-31", pattern: "monthday" as const, monthDay: 31 };
    expect(seriesDates(d31, "2027-01-01", "2027-04-30")).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect(describeSeries(d31)).toBe("Monthly on the last day");
    expect(describeSeries({ ...d31, monthDay: 15, everyMonths: 2 })).toBe("Every 2 months on the 15th");
  });
  it("stops after a number of visits, counted from the start, and skips pauses without counting them", () => {
    const w = { ...base, pattern: "weekly" as const, maxVisits: 3, pauses: [{ from: "2026-12-14", to: "2026-12-20" }] };
    expect(seriesDates(w, "2026-12-01", "2027-03-01")).toEqual(["2026-12-07", "2026-12-21", "2026-12-28"]);
    expect(seriesDates(w, "2026-12-22", "2027-03-01")).toEqual(["2026-12-28"]);
    expect(nextDates({ ...base, pattern: "weekly" }, "2026-12-08", 2)).toEqual(["2026-12-14", "2026-12-21"]);
    expect(describeEnd({ endDate: null, maxVisits: 3 }, (d) => d)).toBe("3 visits");
    expect(describeEnd({ endDate: "2027-01-01", maxVisits: null }, (d) => d)).toBe("until 2027-01-01");
  });
  it("reads the form and says what to fix", () => {
    const form = (o: Record<string, string>, days: string[] = []) => ({ get: (k: string) => o[k] ?? null, getAll: (k: string) => (k === "days" ? days : []) });
    expect(parseRepeat(form({ repeat: "once" }), "2026-12-07")).toEqual({ ok: true, value: null });
    const c = parseRepeat(form({ repeat: "custom", freq: "weekly", every: "1", ends: "after", maxVisits: "12" }, ["1", "3", "5"]), "2026-12-07");
    expect(c.ok && c.value).toMatchObject({ rule: { pattern: "weekly", daysOfWeek: [1, 3, 5] }, maxVisits: 12, endDate: null });
    expect(parseRepeat(form({ repeat: "custom", freq: "weekly", every: "1" }), "2026-12-07")).toEqual({ ok: false, error: "Pick at least one day of the week." });
    expect(parseRepeat(form({ repeat: "custom", freq: "daily", every: "99" }), "2026-12-07").ok).toBe(false);
    expect(parseRepeat(form({ repeat: "w1", ends: "on", endDate: "2026-12-01" }), "2026-12-07").ok).toBe(false);
    const m = parseRepeat(form({ repeat: "custom", freq: "monthly", every: "3", monthBy: "lastday" }), "2026-12-07");
    expect(m.ok && m.value?.rule).toMatchObject({ pattern: "monthday", everyMonths: 3, monthDay: 31 });
    expect(parseRepeat(form({ repeat: "wd", ends: "on", endDate: "2026-12-06" }), "2026-12-05").ok).toBe(false); // weekend only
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
    expect(ranked.find((r) => r.id === "clash")!.notes).toContain("Another work order at 19:00");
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
