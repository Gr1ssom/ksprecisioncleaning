import { describe, expect, it } from "vitest";
import { cleanProductName, guessManufacturer, isPdf, parseSdsReply, publicUrl, sdsFileName, sdsFileProblem, sdsSearchUrl, sdsState } from "../src/lib/sdsRules";

const bytes = (s: string) => new TextEncoder().encode(s);

describe("SDS lookup helpers", () => {
  it("reads the JSON answer from a bare reply, a fence or surrounding prose", () => {
    const plain = parseSdsReply('{"found": true, "productName": "Clean-Up", "manufacturer": "Clorox", "urls": ["https://www.clorox.com/sds/cleanup.pdf"]}');
    expect(plain).toEqual({ found: true, productName: "Clean-Up", manufacturer: "Clorox", urls: ["https://www.clorox.com/sds/cleanup.pdf"] });
    const fenced = parseSdsReply('Here it is:\n```json\n{"found": true, "urls": ["https://a.example.com/x.pdf"]}\n```');
    expect(fenced?.urls).toEqual(["https://a.example.com/x.pdf"]);
    const prose = parseSdsReply('I searched {not json} and found it. {"found": true, "manufacturer": "Zep", "urls": ["https://zep.com/a.pdf", "https://zep.com/a.pdf"]} Done.');
    expect(prose).toMatchObject({ manufacturer: "Zep", urls: ["https://zep.com/a.pdf"] });
  });
  it("drops unsafe links and treats no links as not found", () => {
    const r = parseSdsReply('{"found": true, "urls": ["http://localhost/x.pdf", "file:///etc/passwd", "https://10.0.0.1/a.pdf", "ftp://x.com/a.pdf"]}');
    expect(r).toEqual({ found: false, productName: null, manufacturer: null, urls: [] });
    expect(parseSdsReply("Sorry, I couldn't find it.")).toBeNull();
    expect(parseSdsReply('{"found": false, "urls": []}')?.found).toBe(false);
  });
  it("only fetches public web addresses", () => {
    expect(publicUrl("https://www.zep.com/sds/123.pdf")).toBe("https://www.zep.com/sds/123.pdf");
    expect(publicUrl("http://169.254.169.254/latest")).toBeNull();
    expect(publicUrl("https://user:pw@zep.com/a.pdf")).toBeNull();
    expect(publicUrl("https://[::1]/a.pdf")).toBeNull();
    expect(publicUrl("https://db.internal/a.pdf")).toBeNull();
    expect(publicUrl("https://zep.com:8443/a.pdf")).toBeNull();
    expect(publicUrl("not a url")).toBeNull();
  });
  it("recognises a PDF by its first bytes, not its name", () => {
    expect(isPdf(bytes("%PDF-1.7\n..."))).toBe(true);
    expect(isPdf(bytes("﻿  %PDF-1.4"))).toBe(true);
    expect(isPdf(bytes("<!doctype html><title>Not found</title>"))).toBe(false);
    expect(isPdf(new Uint8Array())).toBe(false);
  });
  it("builds a one-tap web search", () => {
    const url = sdsSearchUrl('Clorox Clean-Up 32 oz (case of 9)');
    expect(url.startsWith("https://www.google.com/search?q=")).toBe(true);
    expect(decodeURIComponent(url.split("q=")[1])).toBe('"Clorox Clean-Up" safety data sheet pdf');
  });
  it("tidies names and guesses the brand", () => {
    expect(cleanProductName("Simple Green All-Purpose Cleaner 1 gal")).toBe("Simple Green All-Purpose Cleaner");
    expect(cleanProductName('Lysol "Disinfectant" Spray 19oz, 12 pack')).toBe("Lysol Disinfectant Spray");
    expect(guessManufacturer("Simple Green All-Purpose 1 gal")).toBe("Simple Green");
    expect(guessManufacturer("zep neutral floor cleaner")).toBe("Zep");
    expect(guessManufacturer("Microfiber cloths blue")).toBeNull();
    expect(sdsFileName("Clorox Clean-Up 32 oz")).toBe("clorox-clean-up-sds.pdf");
  });
  it("checks hand uploads like the SOP form", () => {
    expect(sdsFileProblem({ name: "sheet.pdf", size: 1000 })).toBeNull();
    expect(sdsFileProblem({ name: "photo.JPG", size: 1000 })).toBeNull();
    expect(sdsFileProblem({ name: "sheet.docx", size: 1000 })).toMatch(/isn't supported/);
    expect(sdsFileProblem({ name: "sheet.pdf", size: 8_000_000 })).toMatch(/over 7 MB/);
  });
  it("says what the page shows for an item", () => {
    const now = Date.parse("2026-12-02T12:00:00Z");
    const at = (min: number) => new Date(now - min * 60_000).toISOString();
    expect(sdsState(null, now)).toBe("missing");
    expect(sdsState({ status: "FOUND", updatedAt: at(1), filePath: "sds/a.pdf", url: null }, now)).toBe("found");
    expect(sdsState({ status: "FOUND", updatedAt: at(1), filePath: null, url: null }, now)).toBe("missing");
    expect(sdsState({ status: "SEARCHING", updatedAt: at(2), filePath: null, url: null }, now)).toBe("searching");
    expect(sdsState({ status: "SEARCHING", updatedAt: at(30), filePath: null, url: null }, now)).toBe("stuck");
    expect(sdsState({ status: "NOT_FOUND", updatedAt: at(1), filePath: null, url: null }, now)).toBe("missing");
  });
});
