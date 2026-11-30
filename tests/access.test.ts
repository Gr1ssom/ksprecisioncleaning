import { describe, expect, it } from "vitest";
import { clientInScope, locationInScope, parseScopeValues, resolveScope, showAccessNotes } from "../src/lib/scopeRules";
import { needsBriefing, newTaskLabels, unreadSops } from "../src/lib/briefingRules";
import { assignableRoles, canManage } from "../src/lib/team";
import { atLeast, isField, isLead } from "../src/lib/session";
import { navFor } from "../src/lib/nav";

const LOCS = [{ id: "L1", clientId: "C1" }, { id: "L2", clientId: "C1" }, { id: "L3", clientId: "C2" }, { id: "L4", clientId: null }];

describe("scope", () => {
  it("no rows means no limit", () => {
    expect(resolveScope([], LOCS)).toBeNull();
    expect(locationInScope(null, "L3")).toBe(true);
    expect(clientInScope(null, "C2")).toBe(true);
  });
  it("a whole client brings every one of its locations", () => {
    const s = resolveScope([{ clientId: "C1", locationId: null }], LOCS)!;
    expect(s.locationIds.sort()).toEqual(["L1", "L2"]);
    expect(s.clientIds).toEqual(["C1"]);
    expect(locationInScope(s, "L3")).toBe(false);
  });
  it("a single location brings its client along but not the client's other locations", () => {
    const s = resolveScope([{ clientId: null, locationId: "L1" }, { clientId: null, locationId: "L4" }], LOCS)!;
    expect(s.locationIds.sort()).toEqual(["L1", "L4"]);
    expect(s.clientIds).toEqual(["C1"]);
    expect(locationInScope(s, "L2")).toBe(false);
    expect(clientInScope(s, "C2")).toBe(false);
  });
  it("reads ticked form values and ignores junk", () => {
    expect(parseScopeValues(["client:C1", "location:L3", "client:C1", "nonsense", "team:x", "location:"])).toEqual([
      { clientId: "C1", locationId: null }, { clientId: null, locationId: "L3" },
    ]);
  });
});

describe("site access notes (key box, alarm)", () => {
  const me = "u1", today = "2026-11-24";
  it("show on the day of your own job and while you are on site", () => {
    expect(showAccessNotes({ userId: me, date: today, status: "SCHEDULED" }, me, today)).toBe(true);
    expect(showAccessNotes({ userId: me, date: "2026-11-23", status: "IN_PROGRESS" }, me, today)).toBe(true);
  });
  it("stay hidden before the day, after the job, and on other people's or open jobs", () => {
    expect(showAccessNotes({ userId: me, date: "2026-11-30", status: "SCHEDULED" }, me, today)).toBe(false);
    expect(showAccessNotes({ userId: me, date: today, status: "COMPLETED" }, me, today)).toBe(false);
    expect(showAccessNotes({ userId: "u2", date: today, status: "SCHEDULED" }, me, today)).toBe(false);
    expect(showAccessNotes({ userId: null, date: today, status: "SCHEDULED" }, me, today)).toBe(false);
  });
});

describe("acknowledging what is new on a job", () => {
  it("asks about SOPs that are new or changed since they were read", () => {
    const sops = [{ id: "a", version: 1 }, { id: "b", version: 3 }, { id: "c", version: 1 }];
    expect(unreadSops(sops, [{ sopId: "a", version: 1 }, { sopId: "b", version: 2 }]).map((s) => s.id)).toEqual(["b", "c"]);
  });
  it("asks about every task on a first visit and only added tasks afterwards", () => {
    expect(newTaskLabels(["Mop", "Dust"], [])).toEqual(["Mop", "Dust"]);
    expect(newTaskLabels(["Mop", "Dust", "Wipe glass"], ["Mop", "Dust"])).toEqual(["Wipe glass"]);
    expect(newTaskLabels(["Mop"], ["Mop", "Old task that was removed"])).toEqual([]);
  });
  it("needs a briefing only when something is new and it hasn't been acknowledged on this job", () => {
    expect(needsBriefing({ acked: false, newSops: [], newTasks: {} })).toBe(false);
    expect(needsBriefing({ acked: false, newSops: [{}], newTasks: {} })).toBe(true);
    expect(needsBriefing({ acked: false, newSops: [], newTasks: { r1: ["Mop"] } })).toBe(true);
    expect(needsBriefing({ acked: true, newSops: [], newTasks: { r1: ["Mop"] } })).toBe(false);
  });
});

describe("trainer access level", () => {
  it("sits between staff and manager", () => {
    expect(atLeast("TRAINER", "STAFF")).toBe(true);
    expect(atLeast("TRAINER", "MANAGER")).toBe(false);
    expect(isField("TRAINER")).toBe(true);
    expect(isLead("TRAINER")).toBe(false);
    expect(isLead("MANAGER")).toBe(true);
  });
  it("is managed by managers and can manage nobody", () => {
    const t = { id: "t", role: "TRAINER" as const }, m = { id: "m", role: "MANAGER" as const }, s = { id: "s", role: "STAFF" as const };
    expect(canManage(m, t)).toBe(true);
    expect(canManage(t, s)).toBe(false);
    expect(assignableRoles(m)).toEqual(["STAFF", "TRAINER"]);
    expect(assignableRoles(t)).toEqual([]);
  });
  it("gets the field navigation, with no manager pages", () => {
    const pages = navFor("TRAINER").map((i) => i.href);
    // The field list, plus Training (they sign people off).
    expect(pages.filter((h) => h !== "/team/training")).toEqual(navFor("STAFF").map((i) => i.href));
    expect(pages).toContain("/team/training");
    for (const h of ["/clients", "/invoices", "/team", "/payroll", "/reports"]) expect(pages).not.toContain(h);
  });
});
