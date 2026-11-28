// Pure scope rules (no server imports) so they can be unit tested.

/** What a person is limited to. `null` = no limit (owners, and anyone without scope rows). */
export type Scope = { locationIds: string[]; clientIds: string[] } | null;
export type ScopeRow = { clientId: string | null; locationId: string | null };

/**
 * Turn someone's scope rows into the locations and clients they can work with.
 * A scoped client brings all of its locations; a scoped location brings its client along
 * (so its manager can still see that client's prices and invoices).
 */
export function resolveScope(rows: ScopeRow[], locations: { id: string; clientId: string | null }[]): Scope {
  if (!rows.length) return null;
  const wholeClients = new Set(rows.map((r) => r.clientId).filter((x): x is string => !!x));
  const locs = new Set(rows.map((r) => r.locationId).filter((x): x is string => !!x));
  const clients = new Set(wholeClients);
  for (const l of locations) {
    if (l.clientId && wholeClients.has(l.clientId)) locs.add(l.id);
    else if (locs.has(l.id) && l.clientId) clients.add(l.clientId);
  }
  return { locationIds: [...locs], clientIds: [...clients] };
}

export const locationInScope = (scope: Scope, locationId: string | null | undefined) => !scope || (!!locationId && scope.locationIds.includes(locationId));
export const clientInScope = (scope: Scope, clientId: string | null | undefined) => !scope || (!!clientId && scope.clientIds.includes(clientId));

/** Form values ("client:<id>" / "location:<id>") → rows to store. */
export function parseScopeValues(values: string[]): ScopeRow[] {
  const out: ScopeRow[] = [], seen = new Set<string>();
  for (const v of values) {
    const [kind, id] = [v.slice(0, v.indexOf(":")), v.slice(v.indexOf(":") + 1).trim()];
    if (!id || seen.has(v) || (kind !== "client" && kind !== "location")) continue;
    seen.add(v);
    out.push(kind === "client" ? { clientId: id, locationId: null } : { clientId: null, locationId: id });
  }
  return out;
}

/**
 * Can a field worker see a site's access notes (key box, alarm code) for this job right now?
 * Only on their own job, and only on the day of the visit or while it is in progress,
 * so a code can't be looked up again later.
 */
export function showAccessNotes(job: { userId: string | null; date: string; status: string }, userId: string, todayIso: string) {
  if (job.userId !== userId) return false;
  if (job.status === "IN_PROGRESS") return true;
  return job.status === "SCHEDULED" && job.date === todayIso;
}
