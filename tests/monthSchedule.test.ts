import { describe, expect, it } from "vitest";
import {
  fmt12, freeTimes, monthBounds, monthWeeks, moveProblem, openDays, parseAnswer, personFree, shiftMonth, visitMinutes,
  type Person, type SlotRules,
} from "../src/lib/monthSchedule";

const free: Person = { id: "p1", timeOff: [], availability: [], jobs: [] };
// Visit on Wed 2027-01-13 at 09:00 for 2 hours. "Today" is 2027-01-04.
const visit = { id: "v1", date: "2027-01-13", startTime: "09:00", minutes: 120, locationId: "L1" };
const rules = (people: Person[] = [free], extra: Partial<SlotRules> = {}): SlotRules => ({ people, locationDates: [{ id: "v1", date: "2027-01-13" }], today: "2027-01-04", ...extra });

describe("months", () => {
  it("knows month edges, leap years and the next month", () => {
    expect(monthBounds("2027-02")).toEqual({ first: "2027-02-01", last: "2027-02-28" });
    expect(monthBounds("2028-02").last).toBe("2028-02-29");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
  });
  it("lays a month out in Monday-first weeks", () => {
    const w = monthWeeks("2027-01"); // 1 Jan 2027 is a Friday
    expect(w[0]).toEqual([null, null, null, null, "2027-01-01", "2027-01-02", "2027-01-03"]);
    expect(w.every((row) => row.length === 7)).toBe(true);
    expect(w.flat().filter(Boolean)).toHaveLength(31);
  });
  it("formats times for clients and works out a visit's length", () => {
    expect(fmt12("00:30")).toBe("12:30 AM");
    expect(fmt12("13:05")).toBe("1:05 PM");
    expect(visitMinutes("09:00", "11:30", 999)).toBe(150);
    expect(visitMinutes("09:00", null, 95)).toBe(95);
    expect(visitMinutes("09:00", null, null)).toBe(180);
  });
});

describe("who is free", () => {
  it("blocks time off (approved or asked for), days off, hours and overlapping work", () => {
    expect(personFree(free, "2027-01-14", "09:00", 120, null)).toBe(true);
    expect(personFree({ ...free, timeOff: [{ startDate: "2027-01-14", endDate: "2027-01-15", status: "PENDING" }] }, "2027-01-14", "09:00", 120, null)).toBe(false);
    expect(personFree({ ...free, timeOff: [{ startDate: "2027-01-14", endDate: "2027-01-14", status: "DENIED" }] }, "2027-01-14", "09:00", 120, null)).toBe(true);
    // 2027-01-14 is a Thursday (weekday 3).
    expect(personFree({ ...free, availability: [{ weekday: 3, available: false, startTime: null, endTime: null }] }, "2027-01-14", "09:00", 120, null)).toBe(false);
    const hours = { ...free, availability: [{ weekday: 3, available: true, startTime: "08:00", endTime: "12:00" }] };
    expect(personFree(hours, "2027-01-14", "10:00", 120, null)).toBe(true);
    expect(personFree(hours, "2027-01-14", "10:30", 120, null)).toBe(false);
    // Without set hours: 7am to 9pm.
    expect(personFree(free, "2027-01-14", "06:30", 60, null)).toBe(false);
    expect(personFree(free, "2027-01-14", "19:00", 120, null)).toBe(true);
    expect(personFree(free, "2027-01-14", "19:30", 120, null)).toBe(false);
    const busy = { ...free, jobs: [{ id: "x", date: "2027-01-14", start: "10:00", minutes: 60 }] };
    expect(personFree(busy, "2027-01-14", "09:00", 60, null)).toBe(true); // ends as the other starts
    expect(personFree(busy, "2027-01-14", "09:30", 60, null)).toBe(false);
    expect(personFree(busy, "2027-01-14", "09:30", 60, "x")).toBe(true); // the visit being moved
  });
  it("offers open times on a date, none on the visit's own slot, past dates or the location's other visit days", () => {
    const busy = { ...free, jobs: [{ id: "x", date: "2027-01-14", start: "12:00", minutes: 180 }] };
    const t = freeTimes(visit, "2027-01-14", rules([busy]));
    expect(t[0]).toBe("07:00");
    expect(t).toContain("10:00");
    expect(t).not.toContain("10:30"); // would run into the 12:00 job
    expect(t).not.toContain("13:00");
    expect(t).toContain("15:00");
    expect(t.at(-1)).toBe("19:00");
    expect(freeTimes(visit, "2027-01-13", rules())).not.toContain("09:00");
    expect(freeTimes(visit, "2027-01-13", rules())).toContain("09:30");
    expect(freeTimes(visit, "2027-01-04", rules())).toEqual([]); // today
    expect(freeTimes(visit, "2027-01-20", rules([free], { locationDates: [{ id: "v1", date: "2027-01-13" }, { id: "v2", date: "2027-01-20" }] }))).toEqual([]);
    expect(freeTimes(visit, "2027-01-14", rules([]))).toEqual([]);
  });
  it("an open shift is free when anyone who could take it is", () => {
    const off = { ...free, id: "p2", timeOff: [{ startDate: "2027-01-14", endDate: "2027-01-14", status: "APPROVED" }] };
    expect(freeTimes(visit, "2027-01-14", rules([off]))).toEqual([]);
    expect(freeTimes(visit, "2027-01-14", rules([off, free])).length).toBeGreaterThan(0);
  });
  it("lists the month's open dates and checks a pick again", () => {
    const days = openDays(visit, "2027-01", rules());
    expect(Object.keys(days)[0]).toBe("2027-01-05");
    expect(days["2027-01-04"]).toBeUndefined();
    expect(moveProblem(visit, "2027-01", { date: "2027-01-14", time: "10:00" }, rules())).toBeNull();
    expect(moveProblem(visit, "2027-01", { date: "2027-02-01", time: "10:00" }, rules())).toMatch(/January 2027/);
    expect(moveProblem(visit, "2027-01", { date: "2027-01-13", time: "09:00" }, rules())).toMatch(/already/);
    expect(moveProblem(visit, "2027-01", { date: "2027-01-14", time: "22:00" }, rules())).toMatch(/just booked/);
    expect(moveProblem(visit, "2027-01", { date: "bad", time: "10:00" }, rules())).toMatch(/calendar/);
  });
});

describe("the client's answer", () => {
  it("reads moves and a note, and refuses mixed or empty answers", () => {
    const ok = parseAnswer({ intent: "changes", comment: "  Gate code changed  ", move_v1: "2027-01-14 10:00", move_v2: "" });
    expect(ok).toEqual({ ok: true, value: { intent: "changes", comment: "Gate code changed", moves: [{ assignmentId: "v1", date: "2027-01-14", time: "10:00" }] } });
    expect(parseAnswer({ intent: "confirm" })).toEqual({ ok: true, value: { intent: "confirm", comment: null, moves: [] } });
    expect(parseAnswer({ intent: "confirm", move_v1: "2027-01-14 10:00" }).ok).toBe(false);
    expect(parseAnswer({ intent: "changes", comment: " " }).ok).toBe(false);
    expect(parseAnswer({}).ok).toBe(false);
  });
});
