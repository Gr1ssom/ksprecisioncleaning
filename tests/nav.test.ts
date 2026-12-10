import { describe, expect, it } from "vitest";
import { activeTab, itemActive, navFor, pagesFor, tabsFor } from "../src/lib/nav";

const hrefs = (role: "STAFF" | "TRAINER" | "MANAGER" | "OWNER") => pagesFor(navFor(role)).map((p) => p.href);

describe("navigation", () => {
  it("gives the owner nine sidebar entries that still reach every page", () => {
    expect(navFor("OWNER").map((i) => i.label)).toEqual(["Dashboard", "Check in", "Work orders", "Clients", "Hours", "Invoices", "Inventory", "Team", "More"]);
    expect(hrefs("OWNER").sort()).toEqual(["/account", "/activity", "/checkin", "/clients", "/dashboard", "/expenses", "/inventory", "/inventory/orders", "/invoices", "/issues", "/jobs", "/jobs/months", "/jobs/route", "/jobs/series", "/leads", "/locations", "/my-day", "/notifications", "/payroll", "/payroll/rates", "/quotes", "/receipts", "/reports", "/reports/people", "/reports/trends", "/requests", "/sds", "/settings", "/sops", "/team", "/team/training", "/time", "/timeoff"]);
  });
  it("never links a role to a page above it", () => {
    expect(hrefs("MANAGER")).not.toContain("/payroll");
    expect(hrefs("MANAGER")).not.toContain("/activity");
    // Expenses and pay rates are the owner's.
    expect(hrefs("MANAGER")).not.toContain("/expenses");
    expect(hrefs("MANAGER")).not.toContain("/payroll/rates");
    expect(hrefs("MANAGER")).toContain("/receipts");
    // Labour cost and per-cleaner pay are the owner's.
    expect(hrefs("MANAGER")).not.toContain("/reports/trends");
    expect(hrefs("MANAGER")).not.toContain("/reports/people");
    expect(hrefs("MANAGER")).toContain("/inventory/orders");
    for (const h of ["/clients", "/invoices", "/inventory", "/team", "/settings", "/reports", "/payroll", "/activity", "/requests", "/jobs/series", "/jobs/months", "/inventory/orders", "/expenses", "/payroll/rates", "/quotes", "/leads"]) expect(hrefs("STAFF")).not.toContain(h);
    expect(hrefs("STAFF")).not.toContain("/team/training");
    expect(hrefs("TRAINER")).toContain("/team/training");
    expect(hrefs("STAFF")).toEqual(["/dashboard", "/my-day", "/checkin", "/jobs", "/locations", "/sops", "/sds", "/issues", "/time", "/timeoff", "/receipts", "/notifications", "/account"]);
  });
  it("shows section tabs only where there is more than one page to switch between", () => {
    expect(tabsFor("OWNER", "/locations/abc").map((t) => t.label)).toEqual(["Clients", "Leads", "Quotes", "Locations", "SOPs", "Safety sheets"]);
    expect(tabsFor("MANAGER", "/my-day").map((t) => t.label)).toEqual(["Dashboard", "My day"]);
    expect(tabsFor("OWNER", "/payroll").map((t) => t.label)).toEqual(["Hours", "Requests", "Time off", "Payroll", "Pay rates"]);
    expect(activeTab(tabsFor("OWNER", "/payroll/rates"), "/payroll/rates")).toBe("/payroll/rates");
    expect(tabsFor("MANAGER", "/time").map((t) => t.label)).toEqual(["Hours", "Requests", "Time off"]); // no Payroll tab for managers
    expect(tabsFor("MANAGER", "/issues").map((t) => t.label)).toEqual(["Reports", "Issues", "Alerts", "Settings", "My account"]);
    expect(tabsFor("OWNER", "/reports/trends").map((t) => t.label)).toEqual(["Reports", "Trends", "People", "Expenses", "Activity", "Issues", "Alerts", "Settings", "My account"]);
    expect(tabsFor("MANAGER", "/jobs/abc").map((t) => t.label)).toEqual(["Schedule", "Series", "Client months", "Route"]);
    expect(tabsFor("MANAGER", "/inventory/orders").map((t) => t.label)).toEqual(["Stock", "Orders", "Receipts"]);
    expect(tabsFor("STAFF", "/sops")).toEqual([]);
    expect(tabsFor("STAFF", "/jobs")).toEqual([]); // staff keep a flat list (the route is linked from their day)
  });
  it("highlights the section for any page inside it", () => {
    const more = navFor("OWNER").find((i) => i.label === "More")!;
    expect(itemActive("/settings", more)).toBe(true);
    expect(itemActive("/jobs", more)).toBe(false);
  });
  it("highlights only the most specific tab", () => {
    const jobs = navFor("MANAGER").find((i) => i.label === "Work orders")!.tabs!;
    expect(activeTab(jobs, "/jobs/series/abc")).toBe("/jobs/series");
    expect(activeTab(jobs, "/jobs/abc")).toBe("/jobs");
    expect(activeTab(jobs, "/settings")).toBeNull();
  });
});
