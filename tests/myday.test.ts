import { describe, expect, it } from "vitest";
import { HOME_PLACE, cleanLook, tapWater, lastDays, partOfDay, cleanAreas, cleanBoard, cleanLink, cleanRadius, daysBetween, emptyBoard, fifths, medStreak, moonPhase, nextHalloween, parseScanReply, upcoming } from "../src/lib/myday";

describe("My day board", () => {
  it("cleans anything into a well-formed board", () => {
    expect(cleanBoard(null)).toEqual(emptyBoard());
    const b = cleanBoard({
      todos: [{ id: "a", t: " Call Pat ", d: true, dt: "2026-12-05" }, { t: "", dt: "2026-12-05" }, { t: "no date" }],
      food: { "2026-12-05": { Breakfast: "09:10", Brunch: "10:00", Lunch: "bad" }, nope: { Dinner: "18:00" } },
      water: { "2026-12-05": 99, "2026-12-04": "3" }, cup: 33,
      meds: { "2026-12-05": { am: "08:01", pm: 5 } }, medT: { am: "07:30", pm: "x" },
      goals: { "2026-12": [{ n: "Run", t: 4, c: 9 }], "2026-13-01": [{ n: "x" }] },
      place: { name: "Cuba, Missouri", lat: 38.06, lng: -91.4 }, weekGoal: -5, evil: "<script>",
    });
    expect(b.todos).toEqual([{ id: "a", t: "Call Pat", d: true, dt: "2026-12-05" }]);
    expect(b.food).toEqual({ "2026-12-05": { Breakfast: "09:10" } });
    expect(b.water).toEqual({ "2026-12-05": 60, "2026-12-04": 3 });
    expect(b.cup).toBe(40);
    expect(b.meds).toEqual({ "2026-12-05": { am: "08:01", pm: null } });
    expect(b.medT).toEqual({ am: "07:30", pm: "21:00" });
    expect(b.goals["2026-12"][0]).toMatchObject({ n: "Run", t: 4, c: 4 });
    expect(Object.keys(b.goals)).toEqual(["2026-12"]);
    expect(b.place).toEqual({ name: "Cuba, Missouri", lat: 38.06, lng: -91.4 });
    expect(b.weekGoal).toBe(0);
    expect("evil" in b).toBe(false);
    expect(cleanBoard({ place: { name: "x", lat: 200, lng: 0 } }).place).toBeNull();
  });
  it("reads the look and defaults the weather to Sullivan", () => {
    expect(cleanLook("halloween")).toBe("halloween");
    expect(cleanLook("neon")).toBe("classic");
    expect(cleanLook(undefined)).toBe("classic");
    expect("theme" in cleanBoard({ theme: "halloween" })).toBe(false); // the look lives on the person now
    expect(HOME_PLACE.name).toBe("Sullivan, MO");
    expect(Math.abs(HOME_PLACE.lat - 38.21)).toBeLessThan(0.05);
  });
  it("lists the last two weeks and names the time of day", () => {
    const d = lastDays("2026-12-05", 14);
    expect(d).toHaveLength(14);
    expect(d[0]).toBe("2026-11-22");
    expect(d[13]).toBe("2026-12-05");
    expect([partOfDay(6), partOfDay(12), partOfDay(16), partOfDay(17), partOfDay(23)]).toEqual(["morning", "afternoon", "afternoon", "evening", "evening"]);
  });
  it("counts days, countdowns and Halloween", () => {
    expect(daysBetween("2026-12-05", "2026-12-25")).toBe(20);
    expect(nextHalloween("2026-10-31")).toBe("2026-10-31");
    expect(nextHalloween("2026-12-05")).toBe("2027-10-31");
    expect(upcoming([{ id: "1", n: "Past", d: "2026-12-01" }, { id: "2", n: "Xmas", d: "2026-12-25" }, { id: "3", n: "Today", d: "2026-12-05" }], "2026-12-05").map((c) => [c.n, c.days]))
      .toEqual([["Today", 0], ["Xmas", 20]]);
  });
  it("keeps a meds streak going until a day is missed", () => {
    const both = { am: "08:00", pm: "21:00" };
    expect(medStreak({ "2026-12-03": both, "2026-12-04": both }, "2026-12-05")).toBe(2); // today not done yet
    expect(medStreak({ "2026-12-03": both, "2026-12-04": both, "2026-12-05": both }, "2026-12-05")).toBe(3);
    expect(medStreak({ "2026-12-02": both, "2026-12-04": { am: "08:00" } }, "2026-12-05")).toBe(0);
  });
  it("fills a tumbler to the section tapped", () => {
    expect(tapWater(0, 0, 2)).toBe(3); // third fifth of the first tumbler
    expect(tapWater(3, 0, 2)).toBe(2); // tapping the top filled fifth again takes it off
    expect(tapWater(3, 0, 0)).toBe(1); // tapping lower lowers the level
    expect(tapWater(5, 1, 0)).toBe(6); // first fifth of the second tumbler
    expect(tapWater(0, 20, 4)).toBe(60); // never past the cap
  });
  it("writes water in fifths of a tumbler", () => {
    expect(fifths(0)).toBe("0");
    expect(fifths(3)).toBe("3/5");
    expect(fifths(5)).toBe("1");
    expect(fifths(12)).toBe("2 2/5");
  });
  it("names the moon", () => {
    expect(moonPhase(new Date(Date.UTC(2000, 0, 6, 18, 14))).name).toBe("New moon");
    const full = moonPhase(new Date(Date.UTC(2000, 0, 21, 12)));
    expect(full.name).toBe("Full moon");
    expect(full.lit).toBeGreaterThan(95);
    const m = moonPhase(new Date());
    expect(m.lit).toBeGreaterThanOrEqual(0);
    expect(m.lit).toBeLessThanOrEqual(100);
  });
});

describe("lead scan", () => {
  it("keeps only safe links, without tracking", () => {
    expect(cleanLink("https://www.facebook.com/groups/1/posts/2/?fbclid=abc&mibextid=x#c")).toBe("https://www.facebook.com/groups/1/posts/2/");
    expect(cleanLink("https://reddit.com/r/stl/comments/x?utm_source=a&id=3")).toBe("https://reddit.com/r/stl/comments/x?id=3");
    expect(cleanLink("javascript:alert(1)")).toBeNull();
    expect(cleanLink("https://user:pw@example.com/")).toBeNull();
    expect(cleanLink("not a url")).toBeNull();
    expect(cleanLink(5)).toBeNull();
  });
  it("reads the reply, skipping bad posts and repeats", () => {
    const text = `Here is what I found:\n{"posts":[
      {"url":"https://www.facebook.com/groups/1/posts/2?fbclid=z","title":"Need a  house cleaner","snippet":"Biweekly in Cuba","site":"facebook.com","kind":"residential","posted":"2 days ago","area":"Cuba"},
      {"url":"https://www.facebook.com/groups/1/posts/2","title":"Same post again"},
      {"url":"ftp://x","title":"Bad link"},
      {"url":"https://craigslist.org/x","title":"Office cleaning wanted","kind":"Commercial"},
      {"url":"https://a.com","title":""}]}`;
    const posts = parseScanReply(text);
    expect(posts).toHaveLength(2);
    expect(posts[0]).toEqual({ url: "https://www.facebook.com/groups/1/posts/2", title: "Need a house cleaner", snippet: "Biweekly in Cuba", site: "facebook.com", kind: "RESIDENTIAL", posted: "2 days ago", area: "Cuba" });
    expect(posts[1]).toMatchObject({ kind: "COMMERCIAL", site: "craigslist.org", snippet: null });
    expect(parseScanReply("no json")).toEqual([]);
    expect(parseScanReply('{"posts": "x"}')).toEqual([]);
  });
  it("reads the service area and range", () => {
    expect(cleanAreas("63080 (Sullivan, MO)\n65453 (Cuba, MO)\n\n63080 (sullivan, mo)")).toEqual(["63080 (Sullivan, MO)", "65453 (Cuba, MO)"]);
    expect(cleanAreas("a;b;c;d;e;f;g")).toHaveLength(6);
    expect(cleanAreas(null)).toEqual([]);
    expect(cleanRadius(undefined)).toBe(25);
    expect(cleanRadius("40")).toBe(40);
    expect(cleanRadius(2)).toBe(5);
    expect(cleanRadius(500)).toBe(100);
  });
});
