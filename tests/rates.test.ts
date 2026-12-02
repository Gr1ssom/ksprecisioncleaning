import { describe, expect, it } from "vitest";
import { labourPay, mileage, rateOn } from "@/lib/rates";
import { computePay } from "@/lib/payroll";
import { DEFAULT_RULES } from "@/lib/worktime";

// 9-hour days, Mon–Fri of the Chicago week of 2026-11-16 (14:00–23:00 UTC = 8 AM–5 PM CST).
const days = ["16", "17", "18", "19", "20"];
const spans = days.map((d) => ({ start: Date.parse(`2026-11-${d}T14:00:00Z`), end: Date.parse(`2026-11-${d}T23:00:00Z`) }));
const w = (clockIn: string, hours: number) => ({ clockIn, clockOut: new Date(Date.parse(clockIn) + hours * 3600_000).toISOString(), approved: true });

describe("rateOn", () => {
  const rows = [{ rate: 18, effectiveFrom: "2026-01-01" }, { rate: 20, effectiveFrom: "2026-11-18" }];
  it("uses the latest rate on or before the day", () => {
    expect(rateOn(rows, "2026-11-17", 0)).toBe(18);
    expect(rateOn(rows, "2026-11-18", 0)).toBe(20);
    expect(rateOn(rows, "2027-02-01", 0)).toBe(20);
  });
  it("falls back before the first row", () => expect(rateOn(rows, "2025-12-31", 15)).toBe(15));
});

describe("labourPay", () => {
  it("matches regular + 1.5x overtime with one rate", () => {
    expect(labourPay(spans, () => 20, { overtime: true })).toEqual({ regular: 40, overtime: 5, gross: 40 * 20 + 5 * 30 });
  });
  it("weights the overtime premium by the week's average rate when the rate changes mid-week", () => {
    const r = labourPay(spans, (d) => (d >= "2026-11-18" ? 20 : 18), { overtime: true });
    const straight = 18 * 18 + 27 * 20; // 864
    expect(r.gross).toBeCloseTo(straight + 5 * 0.5 * (straight / 45), 2);
  });
  it("gives 1099 contractors no overtime", () => {
    expect(labourPay(spans, () => 25, { overtime: false })).toEqual({ regular: 45, overtime: 0, gross: 45 * 25 });
  });
});

describe("mileage", () => {
  it("lets a manager's figure replace the straight-line miles for that day", () => {
    const m = mileage(new Map([["2026-11-17", 10], ["2026-11-18", 4]]), { "2026-11-17": 23 }, () => 0.76, true);
    expect(m.miles).toBe(27);
    expect(m.pay).toBeCloseTo(27 * 0.76, 2);
  });
  it("pays contractors nothing for miles but still counts them", () => {
    const m = mileage(new Map([["2026-11-17", 10]]), {}, () => 0.76, false);
    expect(m).toMatchObject({ miles: 10, pay: 0 });
  });
});

describe("computePay with pay types and rate history", () => {
  const points = [
    { at: "2026-11-17T14:00:00Z", lat: 38.627, lng: -90.199 }, // supply pickup
    { at: "2026-11-17T15:00:00Z", lat: 38.627, lng: -90.180 }, // client, ~1 mile east
    { at: "2026-11-17T18:00:00Z", lat: 38.627, lng: -90.180 }, // check out at client
    { at: "2026-11-17T19:00:00Z", lat: 38.627, lng: -90.199 }, // supply drop-off
  ];
  const base = { shifts: [w("2026-11-17T14:00:00Z", 5)], jobs: [], breaks: [], points };
  it("pays a W-2 round trip at the mileage rate in force", () => {
    const user = { id: "u1", name: "Ana", email: "a@x", waveEmployeeId: null, hourlyRate: 20, payType: "W2" as const };
    const [r] = computePay([{ user, ...base, labor: [{ rate: 22, effectiveFrom: "2026-11-01" }] }], DEFAULT_RULES, true, [{ rate: 0.76, effectiveFrom: "2026-01-01" }]);
    expect(r.gross).toBe(110);
    expect(r.miles).toBeCloseTo(2.1, 1);
    expect(r.mileagePay).toBeCloseTo(r.miles * 0.76, 1);
  });
  it("pays a 1099 contractor hours only", () => {
    const user = { id: "u2", name: "Bo", email: "b@x", waveEmployeeId: null, hourlyRate: 30, payType: "1099" as const };
    const [r] = computePay([{ user, ...base }], DEFAULT_RULES, true);
    expect(r).toMatchObject({ payType: "1099", gross: 150, mileagePay: 0, overtime: 0 });
  });
});
