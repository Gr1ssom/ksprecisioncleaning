import { describe, expect, it } from "vitest";
import { canMove, parseRequest, priceAction } from "../src/lib/clientRequestRules";

const opts = { locations: ["loc1", "loc2"], services: ["std", "deep"], today: "2026-12-01" };

describe("client portal requests", () => {
  it("accepts a normal visit request and cleans it up", () => {
    const r = parseRequest({ kind: "VISIT", locationId: "loc1", serviceTypeId: "std", preferredDate: "2026-12-05", preferredTime: "09:30", repeat: "w2", details: "  Kitchen extra  ", contactName: "Pat", contactPhone: "555" }, opts);
    expect(r).toEqual({ ok: true, value: { kind: "VISIT", locationId: "loc1", serviceTypeId: "std", preferredDate: "2026-12-05", preferredTime: "09:30", repeat: "w2", details: "Kitchen extra", contactName: "Pat", contactPhone: "555" } });
  });
  it("only lets a client pick their own locations and listed services", () => {
    expect(parseRequest({ locationId: "someone-else" }, opts).ok).toBe(false);
    expect(parseRequest({ locationId: "loc1", serviceTypeId: "secret" }, opts).ok).toBe(false);
  });
  it("needs a location or an address in the details", () => {
    expect(parseRequest({}, opts)).toMatchObject({ ok: false });
    expect(parseRequest({ details: "12 Elm St" }, opts)).toMatchObject({ ok: true, value: { locationId: null, kind: "VISIT", repeat: "once" } });
  });
  it("rejects past, far-off or malformed dates and times", () => {
    expect(parseRequest({ locationId: "loc1", preferredDate: "2026-11-30" }, opts).ok).toBe(false);
    expect(parseRequest({ locationId: "loc1", preferredDate: "2028-01-01" }, opts).ok).toBe(false);
    expect(parseRequest({ locationId: "loc1", preferredDate: "tomorrow" }, opts).ok).toBe(false);
    expect(parseRequest({ locationId: "loc1", preferredTime: "25:00" }, opts).ok).toBe(false);
  });
  it("caps text and ignores unknown repeat values", () => {
    const r = parseRequest({ locationId: "loc1", details: "x".repeat(5000), repeat: "daily", kind: "HACK" }, opts);
    expect(r.ok && r.value.details!.length).toBe(1000);
    expect(r.ok && r.value.repeat).toBe("once");
    expect(r.ok && r.value.kind).toBe("VISIT");
  });
});

describe("request status changes", () => {
  it("lets the client only answer a quote", () => {
    expect(canMove("QUOTED", "BOOKED", "client")).toBe(true);
    expect(canMove("QUOTED", "DECLINED", "client")).toBe(true);
    expect(canMove("NEW", "BOOKED", "client")).toBe(false);
    expect(canMove("BOOKED", "DECLINED", "client")).toBe(false);
  });
  it("lets managers quote, re-quote, book or close open requests, never reopen booked ones", () => {
    expect(canMove("NEW", "QUOTED", "manager")).toBe(true);
    expect(canMove("QUOTED", "QUOTED", "manager")).toBe(true);
    expect(canMove("NEW", "BOOKED", "manager")).toBe(true);
    expect(canMove("DECLINED", "CLOSED", "manager")).toBe(true);
    expect(canMove("BOOKED", "QUOTED", "manager")).toBe(false);
    expect(canMove("BOOKED", "CLOSED", "manager")).toBe(false);
  });
  it("never overwrites a client's existing price with a quote", () => {
    expect(priceAction(185, null)).toBe("set");
    expect(priceAction(185, 185)).toBe("none");
    expect(priceAction(200, 185)).toBe("differs");
    expect(priceAction(null, 185)).toBe("none");
  });
});
