import Link from "next/link";
import { Repeat } from "lucide-react";
import { REPEAT_CHOICES, choiceOf, describeEnd, describeSeries } from "@/lib/series";
import { fmtDate } from "@/lib/format";
import { jobDefaults, parseTemplate } from "@/lib/templates";
import { changeFrequency, saveSeries } from "@/app/actions/plan";
import type { JobSeries } from "@/lib/types";

/** How often a client can be cleaned, as quick choices (one-offs and custom rules live on Jobs). */
export const FREQUENCIES = REPEAT_CHOICES.filter((c) => c.value !== "once" && c.value !== "custom");

export type ScheduleSeries = JobSeries & { user: { name: string } | null; serviceType: { name: string } | null; next: string | null };
type Opt = { id: string; name: string };

/**
 * A client's cleaning frequency, location by location, on the Clients page: see how often each place
 * is cleaned, change it in two taps, or set up repeating cleans where there are none. Everything goes
 * through the same series actions as Jobs → Series, so visits, alerts and the audit log follow.
 */
export function ClientSchedule({ clientId, locations, series, services, team, today }: {
  clientId: string; locations: (Opt & { jobTemplate: unknown; active: boolean })[]; series: ScheduleSeries[]; services: Opt[]; team: Opt[]; today: string;
}) {
  const back = `/clients?open=${clientId}#client-${clientId}`;
  const live = locations.filter((l) => l.active);
  return (
    <div className="mt-3 rounded-lg border border-slate-200 p-3">
      <div className="label">How often we clean</div>
      {live.length === 0 && <p className="text-sm text-slate-500">Add a location below first, then set how often it&apos;s cleaned here.</p>}
      <ul className="divide-y divide-slate-200">
        {live.map((l) => {
          const mine = series.filter((s) => s.locationId === l.id);
          const t = jobDefaults(parseTemplate(l.jobTemplate), services[0]?.id);
          return (
            <li key={l.id} className="py-2">
              <div className="text-sm font-semibold text-slate-900">{l.name}</div>
              {mine.map((s) => {
                const choice = choiceOf(s);
                return (
                  <div key={s.id} className="mt-1">
                    <div className="flex flex-wrap items-center gap-x-2 text-sm text-slate-700">
                      <Repeat className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                      <b>{describeSeries(s)}</b> at {s.startTime}
                      <span className="text-slate-500">· {s.serviceType?.name ?? "Clean"} · {s.user?.name ?? "Open shift"}{s.next ? ` · next ${fmtDate(s.next)}` : ""}{describeEnd(s, fmtDate) ? ` · ${describeEnd(s, fmtDate)}` : ""}</span>
                    </div>
                    <form action={changeFrequency.bind(null, s.id)} className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end">
                      <input type="hidden" name="returnTo" value={back} />
                      <div><label className="label" htmlFor={`f-${s.id}`}>How often</label>
                        <select id={`f-${s.id}`} name="repeat" className="input" defaultValue={choice === "custom" ? "" : choice}>
                          {choice === "custom" && <option value="" disabled>{describeSeries(s)} (custom)</option>}
                          {FREQUENCIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                        </select></div>
                      <div><label className="label" htmlFor={`d-${s.id}`}>Starting</label>
                        <input id={`d-${s.id}`} type="date" name="from" className="input" min={today} defaultValue={s.next && s.next >= today ? s.next : today} required /></div>
                      <div className="flex gap-2">
                        <button className="btn-primary">Save</button>
                        <Link href={`/jobs/series/${s.id}`} className="btn-secondary">More</Link>
                      </div>
                    </form>
                  </div>
                );
              })}
              {mine.length === 0 && (
                <details className="mt-1">
                  <summary className="text-sm font-semibold text-slate-700">No repeating cleans yet · <span className="underline">Set how often</span></summary>
                  <form action={saveSeries} className="mt-2 grid gap-2 sm:grid-cols-2">
                    <input type="hidden" name="returnTo" value={back} />
                    <input type="hidden" name="locationId" value={l.id} />
                    {t.endTime && <input type="hidden" name="endTime" value={t.endTime} />}
                    {t.notes && <input type="hidden" name="notes" value={t.notes} />}
                    <div><label className="label" htmlFor={`nf-${l.id}`}>How often</label>
                      <select id={`nf-${l.id}`} name="repeat" className="input" defaultValue="w2">
                        {FREQUENCIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                      </select></div>
                    <div><label className="label" htmlFor={`nd-${l.id}`}>First visit</label>
                      <input id={`nd-${l.id}`} type="date" name="date" className="input" min={today} defaultValue={today} required /></div>
                    <div><label className="label" htmlFor={`nt-${l.id}`}>Start time</label>
                      <input id={`nt-${l.id}`} type="time" name="startTime" className="input" defaultValue={t.startTime} required /></div>
                    <div><label className="label" htmlFor={`ns-${l.id}`}>Service</label>
                      <select id={`ns-${l.id}`} name="serviceTypeId" className="input" defaultValue={t.serviceTypeId}>
                        {services.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select></div>
                    <div className="sm:col-span-2"><label className="label" htmlFor={`nu-${l.id}`}>Cleaner</label>
                      <select id={`nu-${l.id}`} name="userId" className="input" defaultValue={team.some((u) => u.id === t.userId) ? t.userId : ""}>
                        <option value="">Open shift (staff can ask for it)</option>
                        {team.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                      </select></div>
                    {t.tasks && <textarea name="tasks" defaultValue={t.tasks} hidden readOnly />}
                    <button className="btn-primary w-fit">Start repeating cleans</button>
                  </form>
                </details>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs text-slate-500">Weekly visits fall on the weekday of the starting date; monthly ones on the same weekday or date of the month. Changing how often replans every future visit that still follows the series; visits changed on their own and past visits stay as they are.</p>
    </div>
  );
}

/** One short line for the client row: each place's frequency, or that nothing repeats. */
export function scheduleSummary(series: ScheduleSeries[]) {
  if (!series.length) return null;
  const kinds = [...new Set(series.map((s) => describeSeries(s)))];
  return kinds.length === 1 ? kinds[0] : `${series.length} repeating cleans`;
}
