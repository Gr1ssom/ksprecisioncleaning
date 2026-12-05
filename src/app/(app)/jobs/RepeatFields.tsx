"use client";
import { useState } from "react";
import {
  MAX_EVERY, MAX_VISITS, REPEAT_CHOICES, WEEK_ORDER, WEEKDAYS, WEEKDAYS_SHORT, choiceOf, describeEnd, describeSeries, dow,
  nextDates, nthOf, ordinal, parseRepeat, patternFromChoice, weeklyDays, type SeriesRule,
} from "@/lib/series";

type Freq = "daily" | "weekly" | "monthly";
type MonthBy = "nth" | "last" | "day" | "lastday";
export type RepeatStart = SeriesRule & { endDate: string | null; maxVisits: number | null; startDate: string };

const short = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const long = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** The custom builder's fields that match a rule (so "Custom…" starts from what was picked). */
function customOf(r: SeriesRule | null, startDate: string) {
  const freq: Freq = !r ? "weekly" : r.pattern === "daily" ? "daily" : r.pattern === "weekly" ? "weekly" : "monthly";
  const every = !r ? 1 : r.pattern === "daily" ? r.everyDays ?? 1 : r.pattern === "weekly" ? r.everyWeeks : r.everyMonths ?? 1;
  const days = r?.pattern === "weekly" ? weeklyDays({ daysOfWeek: r.daysOfWeek, startDate }) : startDate ? [dow(startDate)] : [1];
  const monthBy: MonthBy = r?.pattern === "monthday" ? (r.monthDay === 31 ? "lastday" : "day") : r?.pattern === "monthly" && r.nth === 5 ? "last" : "nth";
  return { freq, every, days, monthBy };
}

/**
 * "Repeats" on the job and series forms: quick choices (every weekday, every 2 weeks, monthly …) or
 * a custom rule (every N days / weeks on chosen days / months by weekday or date), an end (never,
 * on a date, after N visits), and a preview of the next visits. The server reads the same fields
 * with `parseRepeat()`.
 */
export function RepeatFields({ date, initial, initialChoice, allowOnce = true, today, onChoice }: {
  date: string; initial?: RepeatStart; initialChoice?: string; allowOnce?: boolean; today?: string;
  /** Told when the choice changes (the form's button says "Save and repeat"). */
  onChoice?: (choice: string) => void;
}) {
  const startChoice = initial ? choiceOf(initial) : initialChoice && REPEAT_CHOICES.some((c) => c.value === initialChoice) ? initialChoice : allowOnce ? "once" : "w1";
  const seed = customOf(initial ?? (date ? patternFromChoice(startChoice, date) : null), initial?.startDate ?? date);
  const [choice, setChoice] = useState(startChoice);
  const [freq, setFreq] = useState<Freq>(seed.freq);
  const [every, setEvery] = useState(String(seed.every));
  const [days, setDays] = useState<number[]>(seed.days);
  const [monthBy, setMonthBy] = useState<MonthBy>(seed.monthBy);
  const [ends, setEnds] = useState(initial?.maxVisits ? "after" : initial?.endDate ? "on" : "never");
  const [endDate, setEndDate] = useState(initial?.endDate ?? "");
  const [maxVisits, setMaxVisits] = useState(String(initial?.maxVisits ?? 10));

  const pick = (v: string) => {
    if (v === "custom" && choice !== "custom" && choice !== "once" && date) {
      const c = customOf(patternFromChoice(choice, date), date);
      setFreq(c.freq); setEvery(String(c.every)); setDays(c.days); setMonthBy(c.monthBy);
    }
    setChoice(v);
    onChoice?.(v);
  };
  const toggleDay = (d: number) => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d]);

  const values: Record<string, string> = { repeat: choice, freq, every, monthBy, ends, endDate, maxVisits };
  const parsed = choice === "once" ? null : parseRepeat({ get: (k) => values[k] ?? null, getAll: (k) => (k === "days" ? days.map(String) : []) }, date);
  const ok = parsed?.ok ? parsed.value : null;
  const preview = ok && date ? nextDates({ ...ok.rule, startDate: date, endDate: ok.endDate, maxVisits: ok.maxVisits }, today && today > date ? today : date, 6) : [];
  const weekday = date ? WEEKDAYS[dow(date)] : "weekday";
  const nth = date ? ordinal(Math.min(4, nthOf(date))) : "";
  const dayNum = date ? Number(date.slice(8, 10)) : 1;
  const unit = freq === "daily" ? "day" : freq === "weekly" ? "week" : "month";

  return (
    <div id="repeat" className="space-y-3 rounded-lg border border-slate-200 p-3">
      <div className="sm:w-1/2">
        <div>
          <label className="label" htmlFor="rf-repeat">Repeats</label>
          <select id="rf-repeat" name="repeat" className="input" value={choice} onChange={(e) => pick(e.target.value)}>
            {REPEAT_CHOICES.filter((c) => allowOnce || c.value !== "once").map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </div>
      </div>

      {choice === "custom" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="label" htmlFor="rf-every">Every</label>
              <input id="rf-every" name="every" type="number" inputMode="numeric" min={1} max={MAX_EVERY[freq]} className="input w-20" value={every} onChange={(e) => setEvery(e.target.value)} />
            </div>
            <div>
              <label className="label sr-only" htmlFor="rf-freq">Unit</label>
              <select id="rf-freq" name="freq" className="input w-36" value={freq} onChange={(e) => setFreq(e.target.value as Freq)}>
                <option value="daily">{Number(every) > 1 ? "days" : "day"}</option>
                <option value="weekly">{Number(every) > 1 ? "weeks" : "week"}</option>
                <option value="monthly">{Number(every) > 1 ? "months" : "month"}</option>
              </select>
            </div>
          </div>
          {freq === "weekly" && (
            <fieldset>
              <legend className="label">On</legend>
              <div className="flex flex-wrap gap-1.5">
                {WEEK_ORDER.map((d) => (
                  <label key={d} className="chip min-w-12 cursor-pointer justify-center border border-slate-300 text-slate-700 has-[:checked]:border-ink has-[:checked]:bg-ink has-[:checked]:text-paper">
                    <input type="checkbox" name="days" value={d} checked={days.includes(d)} onChange={() => toggleDay(d)} className="sr-only" />
                    {WEEKDAYS_SHORT[d]}
                  </label>
                ))}
              </div>
              <div className="mt-2 flex flex-wrap gap-2 text-xs">
                <button type="button" className="btn-secondary" onClick={() => setDays([1, 2, 3, 4, 5])}>Weekdays</button>
                <button type="button" className="btn-secondary" onClick={() => setDays([1, 3, 5])}>Mon, Wed, Fri</button>
                <button type="button" className="btn-secondary" onClick={() => setDays([2, 4])}>Tue, Thu</button>
                <button type="button" className="btn-secondary" onClick={() => setDays([0, 6])}>Weekends</button>
              </div>
            </fieldset>
          )}
          {freq === "monthly" && (
            <div>
              <label className="label" htmlFor="rf-monthby">On</label>
              <select id="rf-monthby" name="monthBy" className="input" value={monthBy} onChange={(e) => setMonthBy(e.target.value as MonthBy)}>
                <option value="nth">The {nth} {weekday}</option>
                <option value="last">The last {weekday}</option>
                <option value="day">Day {dayNum}{dayNum > 28 ? " (or the last day)" : ""}</option>
                <option value="lastday">The last day of the month</option>
              </select>
              <p className="mt-1 text-xs text-slate-500">Based on the first visit&apos;s date. Change that date to pick another day.</p>
            </div>
          )}
          {freq === "daily" && <p className="text-xs text-slate-500">Counts every {Number(every) > 1 ? `${every} ` : ""}{unit}{Number(every) > 1 ? "s" : ""} from the first visit, weekends included. For weekdays only, pick weeks.</p>}
        </div>
      )}

      {choice !== "once" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="rf-ends">Ends</label>
            <select id="rf-ends" name="ends" className="input" value={ends} onChange={(e) => setEnds(e.target.value)}>
              <option value="never">Never</option>
              <option value="on">On a date</option>
              <option value="after">After a number of visits</option>
            </select>
          </div>
          {ends === "on" && (
            <div>
              <label className="label" htmlFor="rf-until">Last day</label>
              <input id="rf-until" type="date" name="endDate" className="input" min={date} value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
            </div>
          )}
          {ends === "after" && (
            <div>
              <label className="label" htmlFor="rf-max">Number of visits</label>
              <input id="rf-max" type="number" inputMode="numeric" name="maxVisits" min={2} max={MAX_VISITS} className="input" value={maxVisits} onChange={(e) => setMaxVisits(e.target.value)} required />
            </div>
          )}
        </div>
      )}

      {choice !== "once" && (parsed && !parsed.ok ? (
        <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-800">{parsed.error}</p>
      ) : ok && date ? (
        <div className="text-sm">
          <p><b>{describeSeries({ ...ok.rule, startDate: date })}</b>{describeEnd({ endDate: ok.endDate, maxVisits: ok.maxVisits }, long) ? `, ${describeEnd({ endDate: ok.endDate, maxVisits: ok.maxVisits }, long)}` : ""}.</p>
          <p className="mt-1 text-xs text-slate-500">Next visits: {preview.map(short).join(" · ")}{preview.length === 6 ? " …" : ""}</p>
          <p className="mt-1 text-xs text-slate-500">Visits are put on the schedule 8 weeks ahead and topped up each day.</p>
        </div>
      ) : null)}
    </div>
  );
}
