import { describe, expect, it } from "vitest";
import { byCategory, cashFlow, lastMonths, linesTotal, parseLines } from "@/lib/money";

const form = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });

describe("receipt lines", () => {
  it("keeps filled rows, defaults qty to 1 and drops bad numbers", () => {
    const lines = parseLines(form({ desc_0: "Bleach", qty_0: "2", cost_0: "3.49", supply_0: "s1", desc_1: "", desc_2: "Gloves", cost_2: "8", desc_3: "Bad", qty_3: "-1", cost_3: "2" }));
    expect(lines).toEqual([{ description: "Bleach", qty: 2, unitCost: 3.49, supplyId: "s1" }, { description: "Gloves", qty: 1, unitCost: 8, supplyId: null }]);
    expect(linesTotal(lines)).toBe(14.98);
  });
});

describe("expense summaries", () => {
  it("totals by category, biggest first", () => {
    expect(byCategory([{ category: "Fuel", amount: 40 }, { category: "Rent", amount: 900 }, { category: "Fuel", amount: 35.5 }]))
      .toEqual([{ category: "Rent", amount: 900 }, { category: "Fuel", amount: 75.5 }]);
  });
  it("lists the last months across a year end", () => expect(lastMonths("2027-01-15", 3)).toEqual(["2026-11", "2026-12", "2027-01"]));
  it("builds monthly cash in and out", () => {
    expect(cashFlow(["2026-11", "2026-12"], [{ date: "2026-12-03", amount: 300 }], [{ date: "2026-11-01", amount: 900 }, { date: "2026-12-10", amount: 50 }]))
      .toEqual([{ month: "2026-11", inflow: 0, outflow: 900, net: -900 }, { month: "2026-12", inflow: 300, outflow: 50, net: 250 }]);
  });
});
