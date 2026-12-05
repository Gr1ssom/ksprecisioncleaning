import { describe, expect, it } from "vitest";
import { movedEnd, quickMoves, rescheduleProblem } from "../src/lib/reschedule";

describe("rescheduling a work order", () => {
  it("keeps the same length when the start moves", () => {
    expect(movedEnd("09:00", "11:30", "13:00")).toBe("15:30");
    expect(movedEnd("09:00", null, "13:00")).toBeNull();
    expect(movedEnd("20:00", "23:00", "22:00")).toBe("23:59");
  });
  it("only moves work that hasn't started, to a real later time", () => {
    const job = { status: "SCHEDULED", date: "2026-12-08", startTime: "09:00", started: false };
    expect(rescheduleProblem(job, { date: "2026-12-09", startTime: "09:00", endTime: null }, "2026-12-05")).toBeNull();
    expect(rescheduleProblem({ ...job, started: true }, { date: "2026-12-09", startTime: "09:00", endTime: null }, "2026-12-05")).toMatch(/hasn't started/);
    expect(rescheduleProblem({ ...job, status: "COMPLETED" }, { date: "2026-12-09", startTime: "09:00", endTime: null }, "2026-12-05")).toMatch(/hasn't started/);
    expect(rescheduleProblem(job, { date: "2026-12-01", startTime: "09:00", endTime: null }, "2026-12-05")).toMatch(/later date/);
    expect(rescheduleProblem(job, { date: "2026-12-08", startTime: "09:00", endTime: null }, "2026-12-05")).toMatch(/already/);
    expect(rescheduleProblem(job, { date: "2026-12-09", startTime: "10:00", endTime: "09:00" }, "2026-12-05")).toMatch(/after the start/);
    expect(rescheduleProblem(job, { date: "nope", startTime: "10:00", endTime: null }, "2026-12-05")).toMatch(/date/);
  });
  it("offers next day and one or two weeks on, never in the past", () => {
    expect(quickMoves("2026-12-08", "2026-12-05").map((m) => m.date)).toEqual(["2026-12-09", "2026-12-15", "2026-12-22"]);
    expect(quickMoves("2026-11-20", "2026-12-05").map((m) => m.date)).toEqual(["2026-12-05"]);
  });
});
