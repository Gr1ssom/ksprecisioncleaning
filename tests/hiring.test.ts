import { describe, expect, it } from "vitest";
import { docStatus, docsToDo, DOCS } from "@/lib/hiring";

describe("hiring paperwork", () => {
  it("asks W-2 employees for I-9, W-4 and MO W-4, and contractors for a W-9 and agreement", () => {
    const keys = (t: "W2" | "1099") => DOCS[t].filter((d) => d.need === "required").map((d) => d.key);
    expect(keys("W2")).toEqual(expect.arrayContaining(["I9", "W4", "MOW4", "NEWHIRE"]));
    expect(keys("1099")).toEqual(expect.arrayContaining(["W9", "AGREEMENT"]));
    expect(keys("1099")).not.toContain("I9");
  });
  it("marks the I-9 overdue after 3 days and the new-hire report after 20", () => {
    const s = docStatus("W2", [], "2026-11-01", "2026-11-10");
    expect(s.find((d) => d.kind.key === "I9")!.state).toBe("overdue");
    expect(s.find((d) => d.kind.key === "NEWHIRE")!.state).toBe("missing");
    expect(docStatus("W2", [], "2026-11-01", "2026-11-25").find((d) => d.kind.key === "NEWHIRE")!.state).toBe("overdue");
  });
  it("counts a date as enough for the new-hire report and flags expiring insurance", () => {
    const docs = [
      { docType: "NEWHIRE", filePath: null, completedOn: "2026-11-05", expiresOn: null },
      { docType: "COI", filePath: "hr/u/coi.pdf", completedOn: "2026-01-01", expiresOn: "2026-12-15" },
      { docType: "W9", filePath: "hr/u/w9.pdf", completedOn: null, expiresOn: null, archivedAt: "2026-11-01" },
    ];
    expect(docStatus("W2", docs, "2026-11-01", "2026-11-10").find((d) => d.kind.key === "NEWHIRE")!.state).toBe("done");
    const c = docStatus("1099", docs, null, "2026-12-01");
    expect(c.find((d) => d.kind.key === "COI")!.state).toBe("expiring");
    expect(c.find((d) => d.kind.key === "W9")!.state).toBe("missing"); // archived copies don't count
    expect(docsToDo(c)).toBe(3); // W-9, agreement, emergency contact
  });
});
