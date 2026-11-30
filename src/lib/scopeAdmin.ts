import "server-only";
import { admin, must } from "./supabase/server";
import { scopeOf } from "./access";
import { parseScopeValues, type ScopeRow } from "./scopeRules";
import type { Role } from "./session";

type Who = { id: string; role: Role };
export type ScopeOptions = { clients: { id: string; name: string; locations: { id: string; name: string }[] }[]; loose: { id: string; name: string }[]; selected: string[] };
const valueOf = (r: ScopeRow) => (r.clientId ? `client:${r.clientId}` : `location:${r.locationId}`);

/**
 * The clients and locations `me` may tick for someone else: everything for an unlimited person,
 * otherwise only what is inside their own scope (a limited manager can't hand out more than they have).
 */
export async function scopeOptions(me: Who, targetId?: string): Promise<ScopeOptions> {
  const sb = admin();
  const [mine, cr, lr, rows] = await Promise.all([
    scopeOf(me.id, me.role),
    sb.from("Client").select("id, name").order("name"),
    sb.from("Location").select("id, name, clientId").eq("active", true).order("name"),
    targetId ? sb.from("UserScope").select("clientId, locationId").eq("userId", targetId) : null,
  ]);
  const myRows = mine ? (must(await sb.from("UserScope").select("clientId, locationId").eq("userId", me.id), "scope") as ScopeRow[]) : [];
  const wholeClients = new Set(myRows.map((r) => r.clientId).filter(Boolean));
  const locations = (must(lr, "locations") as { id: string; name: string; clientId: string | null }[]).filter((l) => !mine || mine.locationIds.includes(l.id));
  const clients = (must(cr, "clients") as { id: string; name: string }[])
    // A limited manager can offer a whole client only if they hold the whole client themselves.
    .filter((c) => !mine || wholeClients.has(c.id))
    .map((c) => ({ ...c, locations: locations.filter((l) => l.clientId === c.id).map(({ id, name }) => ({ id, name })) }));
  const inClient = new Set(clients.flatMap((c) => c.locations.map((l) => l.id)));
  return {
    clients,
    loose: locations.filter((l) => !inClient.has(l.id)).map(({ id, name }) => ({ id, name })),
    selected: rows ? (must(rows, "scope") as ScopeRow[]).map(valueOf) : [],
  };
}

/**
 * Replace someone's scope with the ticked values, touching only what `me` is allowed to hand out
 * (rows outside a limited manager's own scope are left as they were). Returns a summary or null.
 */
export async function saveScope(me: Who, targetId: string, values: string[]): Promise<string | null> {
  const sb = admin();
  const opts = await scopeOptions(me, targetId);
  const allowed = new Set([...opts.clients.map((c) => `client:${c.id}`), ...opts.clients.flatMap((c) => c.locations.map((l) => `location:${l.id}`)), ...opts.loose.map((l) => `location:${l.id}`)]);
  const want = parseScopeValues(values).filter((r) => allowed.has(valueOf(r)));
  const before = opts.selected.filter((v) => allowed.has(v)).sort();
  const after = want.map(valueOf).sort();
  if (before.join() === after.join()) return null;
  const drop = parseScopeValues(before.filter((v) => !after.includes(v)));
  for (const r of drop) {
    const q = sb.from("UserScope").delete().eq("userId", targetId);
    must(await (r.clientId ? q.eq("clientId", r.clientId) : q.eq("locationId", r.locationId!)), "remove scope");
  }
  const add = want.filter((r) => !before.includes(valueOf(r)));
  if (add.length) must(await sb.from("UserScope").insert(add.map((r) => ({ userId: targetId, ...r }))), "save scope");
  return after.length ? `limited to ${after.length} client${after.length === 1 ? "" : "s"}/location${after.length === 1 ? "" : "s"}` : "no longer limited";
}
