"use client";
import { useState } from "react";
import { saveAssignment } from "@/app/actions/manage";
import { saveSeries } from "@/app/actions/plan";
import { REPEAT_CHOICES, choiceOf, describeSeries, patternFromChoice } from "@/lib/series";
import type { jobDefaults } from "@/lib/templates";
import type { JobSeries } from "@/lib/types";

type Opt = { id: string; name: string };
type Defaults = ReturnType<typeof jobDefaults>;

/**
 * New / edit job. A new job fills in from the location's job template (service, usual times and
 * cleaner, checklist, notes) and refills when another location is picked.
 */
export function JobForm({ locations, staff, serviceTypes, job, series, defaults, templates = {}, today }: {
  locations: Opt[]; staff: Opt[]; serviceTypes: Opt[]; today?: string;
  job?: { id: string; locationId: string; serviceTypeId: string | null; userId: string | null; date: string; startTime: string; endTime: string | null; notes: string | null; tasks: { label: string; done: boolean }[]; seriesId?: string | null };
  /** Editing a whole series (the series page). */
  series?: JobSeries;
  /** Values carried in the address (e.g. back from "Who's free?"); they win over the template. */
  defaults?: { locationId?: string; date?: string; serviceTypeId?: string; userId?: string; startTime?: string; endTime?: string; notes?: string; tasks?: string; repeat?: string; endDate?: string };
  /** Per location: what a new job starts with (from its template, else plain defaults). */
  templates?: Record<string, Defaults>;
}) {
  const src = job ?? series;
  const firstLoc = src?.locationId ?? defaults?.locationId ?? locations[0]?.id ?? "";
  const fill = (loc: string): Defaults => templates[loc] ?? { serviceTypeId: serviceTypes[0]?.id ?? "", startTime: "18:00", endTime: "", userId: "", tasks: "", notes: "" };
  const carried = (base: Defaults): Defaults => {
    const d = defaults ?? {};
    return { serviceTypeId: d.serviceTypeId ?? base.serviceTypeId, startTime: d.startTime ?? base.startTime, endTime: d.endTime ?? base.endTime, userId: d.userId ?? base.userId, tasks: d.tasks ?? base.tasks, notes: d.notes ?? base.notes };
  };
  const [locationId, setLocationId] = useState(firstLoc);
  const [v, setV] = useState<Defaults>(() => src
    ? { serviceTypeId: src.serviceTypeId ?? serviceTypes[0]?.id ?? "", startTime: src.startTime, endTime: src.endTime ?? "", userId: src.userId ?? "", tasks: src.tasks.map((t) => t.label).join("\n"), notes: src.notes ?? "" }
    : carried(fill(firstLoc)));
  const [date, setDate] = useState(series?.startDate ?? job?.date ?? defaults?.date ?? today ?? "");
  const [repeat, setRepeat] = useState(series ? choiceOf(series) : defaults?.repeat ?? "once");
  const set = (k: keyof Defaults) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  const fromTemplate = !src && !!templates[locationId];
  const pattern = date ? patternFromChoice(repeat, date) : null;

  return (
    <form action={series ? saveSeries : saveAssignment} className="card max-w-2xl space-y-4">
      {job && <input type="hidden" name="id" value={job.id} />}
      {series && <input type="hidden" name="seriesId" value={series.id} />}
      {job?.seriesId && <p className="rounded-lg bg-slate-100 p-3 text-sm text-slate-700">This visit is part of a repeating series. Changes here apply to this visit only; it then stops following the series. To change every future visit, edit the series.</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="jf-loc">Location</label>
          <select id="jf-loc" name="locationId" className="input" value={locationId} required
            onChange={(e) => { setLocationId(e.target.value); if (!src) setV(fill(e.target.value)); }}>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
          {fromTemplate && <p className="mt-1 text-xs text-slate-500">Filled in from this location&apos;s job template.</p>}
        </div>
        <div>
          <label className="label" htmlFor="jf-svc">Service</label>
          <select id="jf-svc" name="serviceTypeId" className="input" value={v.serviceTypeId} onChange={set("serviceTypeId")} required>
            {serviceTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="jf-user">Assign to</label>
          <select id="jf-user" name="userId" className="input" value={v.userId} onChange={set("userId")}>
            <option value="">Unassigned (open shift)</option>
            {staff.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="jf-date">{series ? "First visit" : "Date"}</label>
          <input id="jf-date" type="date" name="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} required />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div><label className="label" htmlFor="jf-start">Start</label><input id="jf-start" type="time" name="startTime" className="input" value={v.startTime} onChange={set("startTime")} required /></div>
          <div><label className="label" htmlFor="jf-end">End</label><input id="jf-end" type="time" name="endTime" className="input" value={v.endTime} onChange={set("endTime")} /></div>
        </div>
      </div>
      <div>
        <label className="label" htmlFor="jf-tasks">Job checklist (one per line)</label>
        <textarea id="jf-tasks" name="tasks" rows={4} className="input" placeholder={"Room tasks come from the floor plan.\nAdd anything extra for this visit here."}
          value={v.tasks} onChange={set("tasks")} />
      </div>
      <div>
        <label className="label" htmlFor="jf-notes">Notes</label>
        <textarea id="jf-notes" name="notes" rows={2} className="input" value={v.notes} onChange={set("notes")} />
      </div>
      {!job && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="jf-repeat">Repeats</label>
            <select id="jf-repeat" name="repeat" className="input" value={repeat} onChange={(e) => setRepeat(e.target.value)}>
              {REPEAT_CHOICES.filter((c) => !series || c.value !== "once").map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
            {pattern && date && <p className="mt-1 text-xs text-slate-500">{describeSeries({ ...pattern, startDate: date })}. Visits are made 8 weeks ahead.</p>}
          </div>
          {repeat !== "once" && (
            <div>
              <label className="label" htmlFor="jf-end">Ends (optional)</label>
              <input id="jf-end" type="date" name="endDate" className="input" min={date} defaultValue={series?.endDate ?? defaults?.endDate ?? ""} />
            </div>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary">{job || series ? "Save" : "Create"}</button>
        {!job && !series && (
          // Re-opens this page with what's typed so far and ranks people for that date and time.
          <button className="btn-secondary" formAction="/jobs/new" formMethod="get" formNoValidate>Who&apos;s free?</button>
        )}
      </div>
    </form>
  );
}
