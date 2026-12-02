import "server-only";
import { admin, must } from "./supabase/server";
import { audit } from "./audit";
import { money } from "./format";
import type { PayRate } from "./types";

/** Every rate row, oldest first (the history is small: a few per person). */
export async function loadRates(): Promise<{ labor: Map<string, PayRate[]>; mileage: PayRate[] }> {
  const rows = must(await admin().from("PayRate").select("*").order("effectiveFrom"), "pay rates") as PayRate[];
  const labor = new Map<string, PayRate[]>();
  for (const r of rows) if (r.kind === "LABOR" && r.userId) labor.set(r.userId, [...(labor.get(r.userId) ?? []), { ...r, rate: Number(r.rate) }]);
  return { labor, mileage: rows.filter((r) => r.kind === "MILEAGE").map((r) => ({ ...r, rate: Number(r.rate) })) };
}

/**
 * Record a rate from a day on. A second change on the same day replaces that day's row. Keeps
 * User.hourlyRate / the mileage setting as "the rate today" when the change is already in force.
 */
export async function recordRate(me: { id: string }, r: { kind: "LABOR" | "MILEAGE"; userId: string | null; rate: number; effectiveFrom: string; note?: string | null }) {
  if (!Number.isFinite(r.rate) || r.rate < 0) throw new Error("Enter a rate of 0 or more.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.effectiveFrom)) throw new Error("Pick the day the rate starts.");
  const sb = admin();
  let q = sb.from("PayRate").select("id").eq("kind", r.kind).eq("effectiveFrom", r.effectiveFrom);
  q = r.userId ? q.eq("userId", r.userId) : q.is("userId", null);
  const same = must(await q.maybeSingle(), "pay rate") as { id: string } | null;
  const row = { kind: r.kind, userId: r.userId, rate: r.rate, effectiveFrom: r.effectiveFrom, note: r.note ?? null, createdById: me.id };
  if (same) must(await sb.from("PayRate").update(row).eq("id", same.id), "save rate");
  else must(await sb.from("PayRate").insert(row), "save rate");
  const what = r.kind === "MILEAGE" ? `mileage rate ${money(r.rate)}/mi` : `pay rate ${money(r.rate)}/h`;
  await audit(me, `rate.${r.kind.toLowerCase()}`, r.kind === "LABOR" ? "User" : "Setting", r.userId, `Set ${what} from ${r.effectiveFrom}`, { after: row });
}
