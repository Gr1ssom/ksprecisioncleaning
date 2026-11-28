// Pure acknowledgement rules (no server imports) so they can be unit tested.

/** SOPs this person hasn't acknowledged at their current version (new ones, and ones changed since). */
export function unreadSops<S extends { id: string; version: number }>(sops: S[], acks: { sopId: string; version: number }[]): S[] {
  const seen = new Set(acks.map((a) => `${a.sopId}|${a.version}`));
  return sops.filter((s) => !seen.has(`${s.id}|${s.version}`));
}

/** Tasks in a room this person hasn't acknowledged yet: everything on a first visit, later only what was added. */
export function newTaskLabels(labels: string[], acked: string[]): string[] {
  const seen = new Set(acked);
  return [...new Set(labels)].filter((l) => !seen.has(l));
}

/** Does this person have to acknowledge anything before starting the job? */
export const needsBriefing = (b: { acked: boolean; newSops: unknown[]; newTasks: Record<string, string[]> }) =>
  !b.acked && (b.newSops.length > 0 || Object.values(b.newTasks).some((l) => l.length > 0));
