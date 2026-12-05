"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Check, ChevronLeft, ChevronRight, Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Minus, Moon, Pill, Plus, Search, Sun, Trash2, X,
} from "lucide-react";
import { MEALS, addDay, daysBetween, fifths, medStreak, moonPhase, nextHalloween, upcoming, type Board } from "@/lib/myday";
import { saveBoard, findWeatherPlace } from "@/app/actions/myday";
import type { Weather } from "@/lib/weather";

export type DayJob = { id: string; date: string; start: string; end: string | null; status: string; title: string; service: string | null; who: string | null; price: number | null };
export type WorkSummary = {
  weekFrom: string; weekTo: string; earned: number; booked: number; jobsWeek: number; unpriced: number;
  unpaid: number; unpaidCount: number; overdue: number; overdueCount: number; paidMonth: number;
  recent: { id: string; number: string; client: string; total: number; status: string }[];
  pay: { gross: number; hours: number } | null;
  leads: { open: number; due: number; found: number };
};

const TZ = "America/Chicago";
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const nowTime = () => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
const clock = (t: string | null | undefined) => {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")}${h < 12 ? "am" : "pm"}`;
};
const dayLabel = (d: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
const newId = () => Math.random().toString(36).slice(2, 10);

export function MyDay({ initial, today, jobs, work, owner, weather }: { initial: Board; today: string; jobs: DayJob[]; work: WorkSummary | null; owner: boolean; weather: Weather | null }) {
  const [b, setB] = useState<Board>(initial);
  const [saving, setSaving] = useState<"idle" | "saving" | "saved" | string>("idle");
  const first = useRef(true);

  // Save a moment after the last change. The server keeps only this person's own board.
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setSaving("saving");
    const t = setTimeout(async () => {
      try {
        const r = await saveBoard(b);
        setSaving("error" in r ? r.error : "saved");
      } catch {
        setSaving("Couldn't save just now. Check your connection; your changes stay on this screen.");
      }
    }, 800);
    return () => clearTimeout(t);
  }, [b]);

  const set = (f: (x: Board) => Board) => setB((x) => f(structuredClone(x)));

  return (
    <div className="space-y-5">
      <TopStrip b={b} set={set} today={today} weather={weather} />
      <div className="text-right text-xs text-slate-500" aria-live="polite">
        {saving === "saving" ? "Saving…" : saving === "saved" ? "Saved" : saving === "idle" ? "" : <span className="rounded bg-red-50 px-2 py-1 text-red-800">{saving}</span>}
      </div>
      {work && <WorkCards w={work} owner={owner} goal={b.weekGoal} setGoal={(n) => set((x) => ({ ...x, weekGoal: n }))} />}
      <div className="grid gap-5 lg:grid-cols-2">
        <Todos b={b} set={set} today={today} />
        <Calendar b={b} today={today} jobs={jobs} showMoney={!!work} />
      </div>
      <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
        {b.showMeds && <Meds b={b} set={set} today={today} />}
        <Food b={b} set={set} today={today} />
        <Water b={b} set={set} today={today} />
        <Countdowns b={b} set={set} today={today} />
        <Goals b={b} set={set} today={today} />
        <Notes b={b} set={set} />
      </div>
      <Journal b={b} set={set} today={today} />
      <Settings b={b} set={set} />
    </div>
  );
}

type Part = { b: Board; set: (f: (x: Board) => Board) => void; today: string };

function Card({ title, children, action, id }: { title: string; children: React.ReactNode; action?: React.ReactNode; id?: string }) {
  return (
    <section className="card min-w-0" id={id}>
      <div className="mb-3 flex items-center gap-3"><h2 className="eyebrow">{title}</h2><span className="rule" />{action}</div>
      {children}
    </section>
  );
}

// ---------- Moon, weather and countdowns ----------
function MoonIcon({ fraction, size = 44 }: { fraction: number; size?: number }) {
  const r = 20, c = 22;
  const rx = Math.abs(Math.cos(2 * Math.PI * fraction)) * r;
  const waxing = fraction < 0.5;
  const gibbous = fraction > 0.25 && fraction < 0.75;
  // The lit side is a half circle; the terminator is an ellipse bulging one way or the other.
  const d = waxing
    ? `M${c},${c - r} A${r},${r} 0 0 1 ${c},${c + r} A${rx},${r} 0 0 ${gibbous ? 1 : 0} ${c},${c - r}Z`
    : `M${c},${c - r} A${r},${r} 0 0 0 ${c},${c + r} A${rx},${r} 0 0 ${gibbous ? 0 : 1} ${c},${c - r}Z`;
  return (
    <svg width={size} height={size} viewBox="0 0 44 44" aria-hidden className="shrink-0">
      <circle cx={c} cy={c} r={r} className="fill-slate-200 stroke-slate-400" strokeWidth="1" />
      <path d={d} className="fill-ink" />
    </svg>
  );
}

function WeatherIcon({ code, day, className = "h-5 w-5" }: { code: number; day: boolean; className?: string }) {
  const I = code === 0 ? (day ? Sun : Moon) : code <= 2 ? (day ? CloudSun : Cloud) : code === 3 ? Cloud : code <= 48 ? CloudFog : code <= 57 ? CloudDrizzle : code <= 67 || (code >= 80 && code <= 82) ? CloudRain : code <= 77 || code === 85 || code === 86 ? CloudSnow : CloudLightning;
  return <I className={className} aria-hidden />;
}
const sky = (code: number) => (code === 0 ? "Clear" : code <= 2 ? "Partly cloudy" : code === 3 ? "Cloudy" : code <= 48 ? "Fog" : code <= 57 ? "Drizzle" : code <= 67 ? "Rain" : code <= 77 ? "Snow" : code <= 82 ? "Showers" : code <= 86 ? "Snow showers" : "Storms");

function TopStrip({ b, set, today, weather }: Part & { weather: Weather | null }) {
  const moon = useMemo(() => moonPhase(new Date(today + "T12:00:00Z")), [today]);
  const halloween = nextHalloween(today);
  const cds = upcoming([...b.countdowns, ...(b.countdowns.some((c) => c.d === halloween) ? [] : [{ id: "halloween", n: "Halloween", d: halloween }])], today).slice(0, 4);
  const now = weather?.hours[0];
  return (
    <div className="grid gap-3 md:grid-cols-[auto_1fr]">
      <div className="card flex items-center gap-3">
        <MoonIcon fraction={moon.fraction} />
        <div>
          <div className="font-serif text-lg font-bold text-slate-900">{moon.name}</div>
          <div className="text-xs text-slate-500">{moon.lit}% lit · {moon.toFull === 0 ? "full tonight" : `full in ${moon.toFull} day${moon.toFull === 1 ? "" : "s"}`}</div>
        </div>
      </div>
      <div className="card min-w-0">
        {weather && now ? (
          <>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <WeatherIcon code={now.code} day={now.day} className="h-6 w-6 self-center text-slate-700" />
              <span className="font-serif text-3xl font-black text-slate-900">{now.temp}°</span>
              <span className="text-sm text-slate-600">{sky(now.code)} · feels {now.feels}° · H {weather.high}° L {weather.low}°</span>
              {weather.sunset && <span className="text-xs text-slate-500">Sunset {clock(weather.sunset.slice(11, 16))}</span>}
              <span className="ml-auto text-xs text-slate-500">{b.place?.name}</span>
            </div>
            <div className="-mx-1 mt-3 flex gap-1 overflow-x-auto pb-1">
              {weather.hours.map((h) => (
                <div key={h.t} className="flex min-w-14 flex-col items-center rounded-md px-1 py-1 text-xs text-slate-600">
                  <span>{clock(h.t.slice(11, 16)).replace(":00", "")}</span>
                  <WeatherIcon code={h.code} day={h.day} className="my-1 h-4 w-4" />
                  <span className="font-semibold text-slate-900">{h.temp}°</span>
                  <span className={h.pop >= 40 ? "font-semibold text-slate-900" : ""}>{h.pop}%</span>
                </div>
              ))}
            </div>
          </>
        ) : (
          <PlaceForm b={b} set={set} today={today} />
        )}
        {cds.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-200 pt-3">
            {cds.map((c) => (
              <span key={c.id} className="badge bg-slate-100 text-slate-700">
                {c.n}: {c.days === 0 ? "today" : `${c.days} day${c.days === 1 ? "" : "s"}`}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function PlaceForm({ b, set }: Part) {
  const [q, setQ] = useState(b.place?.name ?? "");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true); setErr(null);
      const r = await findWeatherPlace(q).catch(() => ({ error: "Couldn't look that up. Try again." }));
      setBusy(false);
      if ("error" in r) setErr(r.error); else set((x) => ({ ...x, place: r.place }));
    }}>
      <div className="min-w-48 flex-1">
        <label className="label" htmlFor="md-place">Weather for</label>
        <input id="md-place" className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Town, state (Sullivan, MO)" />
      </div>
      <button className="btn-secondary" disabled={busy || !q.trim()}>{busy ? "Finding…" : "Show weather"}</button>
      {err && <p className="w-full rounded bg-red-50 px-2 py-1 text-sm text-red-800">{err}</p>}
    </form>
  );
}

// ---------- Work (managers and owner) ----------
function WorkCards({ w, owner, goal, setGoal }: { w: WorkSummary; owner: boolean; goal: number; setGoal: (n: number) => void }) {
  const total = w.earned + w.booked;
  const pct = goal > 0 ? Math.min(100, Math.round((total / goal) * 100)) : 0;
  const [editing, setEditing] = useState(false);
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="card">
        <div className="eyebrow">This week</div>
        <div className="mt-1 font-serif text-2xl font-black text-slate-900">{usd(w.earned)}</div>
        <div className="text-xs text-slate-500">done · {usd(w.booked)} still booked · {w.jobsWeek} visits{w.unpriced ? ` · ${w.unpriced} not priced` : ""}</div>
        {goal > 0 && (
          <div className="mt-2">
            <div className="h-2 overflow-hidden rounded-full bg-slate-200"><div className="h-full bg-ink" style={{ width: `${pct}%` }} /></div>
            <div className="mt-1 text-xs text-slate-500">{pct}% of {usd(goal)} goal</div>
          </div>
        )}
        {editing ? (
          <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); setGoal(Number(new FormData(e.currentTarget).get("goal")) || 0); setEditing(false); }}>
            <input name="goal" type="number" min={0} step={50} defaultValue={goal || ""} className="input" aria-label="Weekly goal in dollars" placeholder="Weekly goal $" />
            <button className="btn-secondary">Save</button>
          </form>
        ) : (
          <button type="button" className="mt-1 min-h-10 text-xs font-semibold text-slate-600 underline" onClick={() => setEditing(true)}>{goal ? "Change goal" : "Set a weekly goal"}</button>
        )}
      </div>
      <Link href="/invoices" className="card block hover:border-ink">
        <div className="eyebrow">Unpaid invoices</div>
        <div className="mt-1 font-serif text-2xl font-black text-slate-900">{usd(w.unpaid)}</div>
        <div className="text-xs text-slate-500">{w.unpaidCount} sent</div>
        {w.overdueCount > 0 && <div className="mt-1"><span className="badge bg-red-100 text-red-700">{usd(w.overdue)} overdue ({w.overdueCount})</span></div>}
        <div className="mt-1 text-xs text-slate-500">{usd(w.paidMonth)} paid this month</div>
      </Link>
      {owner && w.pay ? (
        <Link href="/payroll" className="card block hover:border-ink">
          <div className="eyebrow">Pay this week</div>
          <div className="mt-1 font-serif text-2xl font-black text-slate-900">{usd(w.pay.gross)}</div>
          <div className="text-xs text-slate-500">{w.pay.hours.toFixed(1)} paid hours so far</div>
        </Link>
      ) : (
        <div className="card">
          <div className="eyebrow">Recent invoices</div>
          <RecentInvoices w={w} />
        </div>
      )}
      <Link href="/leads" className="card block hover:border-ink">
        <div className="eyebrow">Leads</div>
        <div className="mt-1 font-serif text-2xl font-black text-slate-900">{w.leads.open}</div>
        <div className="text-xs text-slate-500">open{w.leads.due ? ` · ${w.leads.due} to follow up` : ""}</div>
        {w.leads.found > 0 && <div className="mt-1"><span className="badge bg-amber-100 text-amber-800">{w.leads.found} new found online</span></div>}
      </Link>
      {owner && w.pay && w.recent.length > 0 && (
        <div className="card sm:col-span-2 lg:col-span-4">
          <div className="eyebrow">Recent invoices</div>
          <RecentInvoices w={w} />
        </div>
      )}
    </div>
  );
}
function RecentInvoices({ w }: { w: WorkSummary }) {
  if (!w.recent.length) return <p className="mt-1 text-sm text-slate-500">None yet.</p>;
  const tone: Record<string, string> = { PAID: "bg-emerald-100 text-emerald-700", SENT: "bg-blue-100 text-blue-700", OVERDUE: "bg-red-100 text-red-700" };
  return (
    <ul className="mt-1 divide-y divide-slate-200 text-sm">
      {w.recent.map((i) => (
        <li key={i.id}><Link href={`/invoices/${i.id}`} className="flex min-h-10 items-center gap-2 hover:underline">
          <span className="text-slate-500">#{i.number}</span><span className="min-w-0 flex-1 truncate text-slate-800">{i.client}</span>
          <span className="font-semibold text-slate-900">{usd(i.total)}</span><span className={`badge ${tone[i.status] ?? "bg-slate-100 text-slate-700"}`}>{i.status.toLowerCase()}</span>
        </Link></li>
      ))}
    </ul>
  );
}

// ---------- To-dos ----------
function Todos({ b, set, today }: Part) {
  const [text, setText] = useState("");
  const [dt, setDt] = useState(today);
  const [showDone, setShowDone] = useState(false);
  const open = b.todos.filter((t) => !t.d).sort((x, y) => x.dt.localeCompare(y.dt));
  const done = b.todos.filter((t) => t.d);
  const late = open.filter((t) => t.dt < today).length;
  return (
    <Card title="To-dos" action={late ? <span className="badge bg-red-100 text-red-700">{late} overdue</span> : undefined}>
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); const t = text.trim(); if (!t) return; set((x) => ({ ...x, todos: [...x.todos, { id: newId(), t, d: false, dt }] })); setText(""); }}>
        <input className="input min-w-0 flex-[2_1_12rem]" value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a to-do" aria-label="New to-do" maxLength={300} />
        <input type="date" className="input min-w-0 flex-[1_1_9rem]" value={dt} onChange={(e) => setDt(e.target.value || today)} aria-label="Due" />
        <button className="btn-primary" disabled={!text.trim()}><Plus className="h-4 w-4" />Add</button>
      </form>
      <ul className="mt-3 divide-y divide-slate-200">
        {open.length === 0 && <li className="py-3 text-sm text-slate-500">Nothing to do. Nice.</li>}
        {open.map((t) => <TodoRow key={t.id} t={t} today={today} set={set} />)}
      </ul>
      {done.length > 0 && (
        <div className="mt-2">
          <button type="button" className="min-h-10 text-sm font-semibold text-slate-600" onClick={() => setShowDone(!showDone)}>{showDone ? "Hide" : "Show"} done ({done.length})</button>
          {showDone && (
            <>
              <ul className="divide-y divide-slate-200">{done.slice(-30).reverse().map((t) => <TodoRow key={t.id} t={t} today={today} set={set} />)}</ul>
              <button type="button" className="btn-secondary mt-2" onClick={() => set((x) => ({ ...x, todos: x.todos.filter((t) => !t.d) }))}>Clear done</button>
            </>
          )}
        </div>
      )}
    </Card>
  );
}
function TodoRow({ t, today, set }: { t: Board["todos"][number]; today: string; set: Part["set"] }) {
  const n = daysBetween(today, t.dt);
  return (
    <li className="flex min-h-12 items-center gap-3">
      <button type="button" aria-label={t.d ? "Mark not done" : "Mark done"} onClick={() => set((x) => ({ ...x, todos: x.todos.map((y) => (y.id === t.id ? { ...y, d: !y.d } : y)) }))}
        className="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center">
        <span className={`flex h-7 w-7 items-center justify-center rounded border ${t.d ? "border-ink bg-ink text-paper" : "border-slate-400"}`}>{t.d && <Check className="h-4 w-4" />}</span>
      </button>
      <span className={`min-w-0 flex-1 text-sm ${t.d ? "text-slate-400 line-through" : "text-slate-900"}`}>{t.t}</span>
      {!t.d && <span className={n < 0 ? "badge bg-red-100 text-red-700" : "text-xs text-slate-500"}>{n === 0 ? "today" : n === 1 ? "tomorrow" : n < 0 ? `${-n}d late` : dayLabel(t.dt, { month: "short", day: "numeric" })}</span>}
      <button type="button" aria-label="Delete" className="flex h-10 w-10 items-center justify-center text-slate-400 hover:text-red-700" onClick={() => set((x) => ({ ...x, todos: x.todos.filter((y) => y.id !== t.id) }))}><X className="h-4 w-4" /></button>
    </li>
  );
}

// ---------- Calendar (to-dos + jobs from the app) ----------
function Calendar({ b, today, jobs, showMoney }: { b: Board; today: string; jobs: DayJob[]; showMoney: boolean }) {
  const [view, setView] = useState<"month" | "week">("month");
  const [month, setMonth] = useState(today.slice(0, 7));
  const [sel, setSel] = useState(today);
  const byDay = useMemo(() => {
    const m = new Map<string, { jobs: DayJob[]; todos: Board["todos"] }>();
    const at = (d: string) => m.get(d) ?? (m.set(d, { jobs: [], todos: [] }), m.get(d)!);
    for (const j of jobs) at(j.date).jobs.push(j);
    for (const t of b.todos) at(t.dt).todos.push(t);
    return m;
  }, [jobs, b.todos]);
  const first = `${month}-01`;
  const lead = (new Date(first + "T12:00:00Z").getUTCDay() + 6) % 7; // Monday first
  const days = Array.from({ length: 42 }, (_, i) => addDay(first, i - lead));
  const weekStart = addDay(sel, -((new Date(sel + "T12:00:00Z").getUTCDay() + 6) % 7));
  const week = Array.from({ length: 7 }, (_, i) => addDay(weekStart, i));
  const shift = (n: number) => {
    if (view === "week") { const d = addDay(sel, 7 * n); setSel(d); setMonth(d.slice(0, 7)); return; }
    const [y, mo] = month.split("-").map(Number);
    const d = new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7);
    setMonth(d);
  };
  return (
    <Card title="Calendar" action={
      <div className="flex gap-1">
        {(["month", "week"] as const).map((v) => <button key={v} type="button" onClick={() => setView(v)} className={`chip ${view === v ? "bg-ink text-paper" : "bg-slate-100 text-slate-700"}`}>{v === "month" ? "Month" : "Week"}</button>)}
      </div>
    }>
      <div className="mb-2 flex items-center gap-2">
        <button type="button" className="btn-secondary px-3" aria-label="Back" onClick={() => shift(-1)}><ChevronLeft className="h-4 w-4" /></button>
        <div className="flex-1 text-center font-serif text-lg font-bold text-slate-900">
          {view === "month" ? new Date(first + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) : `${dayLabel(week[0], { month: "short", day: "numeric" })} – ${dayLabel(week[6], { month: "short", day: "numeric" })}`}
        </div>
        <button type="button" className="btn-secondary px-3" aria-label="Next" onClick={() => shift(1)}><ChevronRight className="h-4 w-4" /></button>
        <button type="button" className="btn-secondary" onClick={() => { setSel(today); setMonth(today.slice(0, 7)); }}>Today</button>
      </div>
      {view === "month" ? (
        <div className="grid grid-cols-7 gap-px overflow-hidden rounded-md border border-slate-200 bg-slate-200 text-center">
          {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <div key={i} className="bg-surface py-1 text-[11px] font-semibold text-slate-500">{d}</div>)}
          {days.map((d) => {
            const x = byDay.get(d), n = (x?.jobs.length ?? 0), open = x?.todos.filter((t) => !t.d).length ?? 0;
            const inMonth = d.startsWith(month);
            return (
              <button key={d} type="button" onClick={() => setSel(d)} aria-label={`${dayLabel(d)}: ${n} jobs, ${open} to-dos`}
                className={`flex min-h-12 flex-col items-center justify-start gap-0.5 bg-surface py-1 text-sm ${inMonth ? "text-slate-900" : "text-slate-400"} ${sel === d ? "ring-2 ring-inset ring-ink" : ""}`}>
                <span className={`flex h-6 w-6 items-center justify-center rounded-full ${d === today ? "bg-ink font-bold text-paper" : ""}`}>{Number(d.slice(8))}</span>
                <span className="flex gap-0.5">
                  {n > 0 && <span className="rounded bg-slate-200 px-1 text-[10px] font-semibold text-slate-700">{n}</span>}
                  {open > 0 && <span className="h-1.5 w-1.5 self-center rounded-full bg-slate-500" />}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-7 gap-1">
          {week.map((d) => {
            const x = byDay.get(d);
            return (
              <button key={d} type="button" onClick={() => setSel(d)} className={`flex min-h-16 flex-col items-center rounded-md border p-1 text-xs ${sel === d ? "border-ink" : "border-slate-200"}`}>
                <span className="text-slate-500">{dayLabel(d, { weekday: "narrow" })}</span>
                <span className={`flex h-6 w-6 items-center justify-center rounded-full text-sm ${d === today ? "bg-ink font-bold text-paper" : "text-slate-900"}`}>{Number(d.slice(8))}</span>
                <span className="text-slate-600">{x?.jobs.length ? `${x.jobs.length} job${x.jobs.length === 1 ? "" : "s"}` : ""}</span>
              </button>
            );
          })}
        </div>
      )}
      <DayList d={sel} x={byDay.get(sel)} today={today} showMoney={showMoney} />
    </Card>
  );
}
function DayList({ d, x, today, showMoney }: { d: string; x?: { jobs: DayJob[]; todos: Board["todos"] }; today: string; showMoney: boolean }) {
  const total = (x?.jobs ?? []).reduce((s, j) => s + (j.price ?? 0), 0);
  return (
    <div className="mt-3">
      <div className="flex items-baseline gap-2"><span className="font-semibold text-slate-900">{d === today ? "Today" : dayLabel(d, { weekday: "long", month: "short", day: "numeric" })}</span>
        {showMoney && total > 0 && <span className="text-xs text-slate-500">{usd(total)} booked</span>}</div>
      {!x || (!x.jobs.length && !x.todos.length) ? <p className="mt-1 text-sm text-slate-500">Nothing on this day.</p> : (
        <ul className="mt-1 divide-y divide-slate-200 text-sm">
          {x.jobs.map((j) => (
            <li key={j.id}><Link href={`/jobs/${j.id}`} className="flex min-h-11 items-center gap-2 hover:underline">
              <span className="w-16 shrink-0 text-slate-500">{clock(j.start)}</span>
              <span className="min-w-0 flex-1 truncate text-slate-900">{j.title}{j.service ? <span className="text-slate-500"> · {j.service}</span> : null}{j.who ? <span className="text-slate-500"> · {j.who}</span> : null}</span>
              {j.status === "COMPLETED" && <Check className="h-4 w-4 text-emerald-700" aria-label="done" />}
            </Link></li>
          ))}
          {x.todos.map((t) => (
            <li key={t.id} className="flex min-h-11 items-center gap-2"><span className="w-16 shrink-0 text-slate-500">To-do</span><span className={t.d ? "text-slate-400 line-through" : "text-slate-900"}>{t.t}</span></li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------- Meds, food, water ----------
function Meds({ b, set, today }: Part) {
  const m = b.meds[today] ?? {};
  const streak = medStreak(b.meds, today);
  const tick = (k: "am" | "pm") => set((x) => ({ ...x, meds: { ...x.meds, [today]: { ...x.meds[today], [k]: x.meds[today]?.[k] ? null : nowTime() } } }));
  return (
    <Card title="Meds" action={streak > 0 ? <span className="badge bg-slate-100 text-slate-700">{streak} day streak</span> : undefined}>
      <div className="grid grid-cols-2 gap-2">
        {(["am", "pm"] as const).map((k) => (
          <button key={k} type="button" onClick={() => tick(k)} className={`flex min-h-16 flex-col items-center justify-center rounded-md border ${m[k] ? "border-ink bg-ink text-paper" : "border-slate-300 text-slate-800"}`}>
            <span className="flex items-center gap-1 text-sm font-semibold"><Pill className="h-4 w-4" />{k === "am" ? "Morning" : "Evening"}</span>
            <span className="text-xs opacity-80">{m[k] ? `Taken ${clock(m[k])}` : `Due ${clock(b.medT[k])}`}</span>
          </button>
        ))}
      </div>
    </Card>
  );
}
function Food({ b, set, today }: Part) {
  const f = b.food[today] ?? {};
  return (
    <Card title="Food">
      <div className="grid grid-cols-2 gap-2">
        {MEALS.map((m) => (
          <button key={m} type="button" onClick={() => set((x) => ({ ...x, food: { ...x.food, [today]: { ...x.food[today], [m]: x.food[today]?.[m] ? null : nowTime() } } }))}
            className={`flex min-h-14 flex-col items-center justify-center rounded-md border ${f[m] ? "border-ink bg-ink text-paper" : "border-slate-300 text-slate-800"}`}>
            <span className="text-sm font-semibold">{m}</span>
            <span className="text-xs opacity-80">{f[m] ? clock(f[m]) : "Tap when eaten"}</span>
          </button>
        ))}
      </div>
    </Card>
  );
}
function Tumbler({ fill }: { fill: number }) {
  return (
    <svg viewBox="0 0 24 32" className="h-10 w-8" aria-hidden>
      <defs><clipPath id={`cup-${fill}`}><path d="M3 2h18l-2 28H5z" /></clipPath></defs>
      <rect x="0" y={32 - 32 * fill} width="24" height={32 * fill} className="fill-slate-400" clipPath={`url(#cup-${fill})`} />
      <path d="M3 2h18l-2 28H5z" fill="none" className="stroke-slate-700" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}
function Water({ b, set, today }: Part) {
  const n = b.water[today] ?? 0;
  const oz = Math.round((n / 5) * b.cup);
  const cups = Math.max(3, Math.ceil(n / 5) + (n % 5 === 0 ? 1 : 0));
  const add = (d: number) => set((x) => ({ ...x, water: { ...x.water, [today]: Math.max(0, Math.min(60, (x.water[today] ?? 0) + d)) } }));
  return (
    <Card title="Water" action={<span className="text-xs text-slate-500">{oz} oz</span>}>
      <div className="flex flex-wrap items-end gap-1">
        {Array.from({ length: cups }, (_, i) => <Tumbler key={i} fill={Math.max(0, Math.min(1, (n - i * 5) / 5))} />)}
      </div>
      <div className="mt-2 text-sm text-slate-700">{fifths(n)} tumbler{n === 5 ? "" : "s"} of {b.cup} oz</div>
      <div className="mt-2 grid grid-cols-[auto_1fr_1fr] gap-2">
        <button type="button" className="btn-secondary px-3" onClick={() => add(-1)} aria-label="Less water" disabled={!n}><Minus className="h-4 w-4" /></button>
        <button type="button" className="btn-secondary px-2" onClick={() => add(1)}><Plus className="h-4 w-4" />1/5</button>
        <button type="button" className="btn-primary px-2" onClick={() => add(5)}><Plus className="h-4 w-4" />Full</button>
      </div>
    </Card>
  );
}

// ---------- Countdowns, goals, notes ----------
function Countdowns({ b, set, today }: Part) {
  const [n, setN] = useState(""), [d, setD] = useState("");
  const list = upcoming(b.countdowns, today);
  return (
    <Card title="Countdowns">
      <ul className="divide-y divide-slate-200 text-sm">
        {list.length === 0 && <li className="py-2 text-slate-500">Add a date to count down to. Halloween is always on.</li>}
        {list.map((c) => (
          <li key={c.id} className="flex min-h-11 items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-slate-900">{c.n}</span>
            <span className="font-serif text-lg font-bold text-slate-900">{c.days}</span><span className="text-xs text-slate-500">day{c.days === 1 ? "" : "s"}</span>
            <button type="button" aria-label={`Remove ${c.n}`} className="flex h-10 w-10 items-center justify-center text-slate-400 hover:text-red-700" onClick={() => set((x) => ({ ...x, countdowns: x.countdowns.filter((y) => y.id !== c.id) }))}><Trash2 className="h-4 w-4" /></button>
          </li>
        ))}
      </ul>
      <form className="mt-2 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (!n.trim() || !d) return; set((x) => ({ ...x, countdowns: [...x.countdowns, { id: newId(), n: n.trim(), d }] })); setN(""); setD(""); }}>
        <input className="input min-w-0 flex-[2_1_8rem]" value={n} onChange={(e) => setN(e.target.value)} placeholder="What" aria-label="Countdown name" maxLength={80} />
        <input type="date" className="input flex-[1_1_8rem]" value={d} min={today} onChange={(e) => setD(e.target.value)} aria-label="Date" />
        <button className="btn-secondary" disabled={!n.trim() || !d}>Add</button>
      </form>
    </Card>
  );
}
function Goals({ b, set, today }: Part) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const [n, setN] = useState(""), [t, setT] = useState("1");
  const list = b.goals[month] ?? [];
  const upd = (f: (g: Board["goals"][string]) => Board["goals"][string]) => set((x) => ({ ...x, goals: { ...x.goals, [month]: f(x.goals[month] ?? []) } }));
  const shift = (k: number) => { const [y, m] = month.split("-").map(Number); setMonth(new Date(Date.UTC(y, m - 1 + k, 1)).toISOString().slice(0, 7)); };
  return (
    <Card title="Goals" action={
      <div className="flex items-center">
        <button type="button" className="flex h-10 w-8 items-center justify-center text-slate-500" aria-label="Last month" onClick={() => shift(-1)}><ChevronLeft className="h-4 w-4" /></button>
        <span className="text-xs font-semibold text-slate-700">{new Date(month + "-15T12:00:00Z").toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" })}</span>
        <button type="button" className="flex h-10 w-8 items-center justify-center text-slate-500" aria-label="Next month" onClick={() => shift(1)}><ChevronRight className="h-4 w-4" /></button>
      </div>
    }>
      <ul className="space-y-3">
        {list.length === 0 && <li className="text-sm text-slate-500">No goals for this month yet.</li>}
        {list.map((g) => (
          <li key={g.id}>
            <div className={`text-sm ${g.c >= g.t ? "text-slate-500 line-through" : "text-slate-900"}`}>{g.n}</div>
            <div className="flex items-center gap-2 text-sm">
              <span className="flex-1 text-xs text-slate-500">{g.c} of {g.t}</span>
              <button type="button" aria-label="One less" className="flex h-10 w-10 items-center justify-center rounded border border-slate-300 text-slate-700" onClick={() => upd((gs) => gs.map((y) => (y.id === g.id ? { ...y, c: Math.max(0, y.c - 1) } : y)))}><Minus className="h-4 w-4" /></button>
              <button type="button" aria-label="One more" className="flex h-10 w-10 items-center justify-center rounded border border-slate-300 text-slate-700" onClick={() => upd((gs) => gs.map((y) => (y.id === g.id ? { ...y, c: Math.min(y.t, y.c + 1) } : y)))}><Plus className="h-4 w-4" /></button>
              <button type="button" aria-label={`Remove ${g.n}`} className="flex h-10 w-8 items-center justify-center text-slate-400 hover:text-red-700" onClick={() => upd((gs) => gs.filter((y) => y.id !== g.id))}><X className="h-4 w-4" /></button>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-200"><div className="h-full bg-ink" style={{ width: `${Math.round((g.c / g.t) * 100)}%` }} /></div>
          </li>
        ))}
      </ul>
      <form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (!n.trim()) return; upd((gs) => [...gs, { id: newId(), n: n.trim(), c: 0, t: Math.max(1, Math.round(Number(t) || 1)) }]); setN(""); setT("1"); }}>
        <input className="input min-w-0 flex-[3_1_8rem]" value={n} onChange={(e) => setN(e.target.value)} placeholder="New goal" aria-label="Goal" maxLength={120} />
        <input type="number" min={1} className="input flex-[1_1_4rem]" value={t} onChange={(e) => setT(e.target.value)} aria-label="Times" />
        <button className="btn-secondary" disabled={!n.trim()}>Add</button>
      </form>
    </Card>
  );
}
function Notes({ b, set }: Omit<Part, "today">) {
  return (
    <Card title="Brain dump">
      <textarea className="input min-h-40" value={b.notes} onChange={(e) => { const v = e.target.value; set((x) => ({ ...x, notes: v })); }} placeholder="Anything on your mind" aria-label="Notes" maxLength={50000} />
    </Card>
  );
}

// ---------- Journal ----------
function Journal({ b, set, today }: Part) {
  const [d, setD] = useState(today);
  const [q, setQ] = useState("");
  const hits = q.trim().length >= 2 ? Object.entries(b.journal).filter(([, t]) => t.toLowerCase().includes(q.trim().toLowerCase())).sort((x, y) => y[0].localeCompare(x[0])).slice(0, 20) : [];
  return (
    <Card title="Journal">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-secondary px-3" aria-label="Day before" onClick={() => setD(addDay(d, -1))}><ChevronLeft className="h-4 w-4" /></button>
        <input type="date" className="input w-auto flex-[1_1_9rem]" value={d} max={today} onChange={(e) => setD(e.target.value || today)} aria-label="Journal day" />
        <button type="button" className="btn-secondary px-3" aria-label="Day after" disabled={d >= today} onClick={() => setD(addDay(d, 1))}><ChevronRight className="h-4 w-4" /></button>
        <div className="relative min-w-40 flex-[2_1_12rem]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input className="input pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your journal" aria-label="Search journal" />
        </div>
      </div>
      {hits.length > 0 && (
        <ul className="mt-2 divide-y divide-slate-200 rounded-md border border-slate-200 text-sm">
          {hits.map(([day, t]) => (
            <li key={day}><button type="button" className="block min-h-11 w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => { setD(day); setQ(""); }}>
              <span className="font-semibold text-slate-900">{dayLabel(day)}</span> <span className="text-slate-600">{t.slice(0, 120)}</span>
            </button></li>
          ))}
        </ul>
      )}
      {q.trim().length >= 2 && !hits.length && <p className="mt-2 text-sm text-slate-500">No entries mention that.</p>}
      <textarea className="input mt-3 min-h-48" value={b.journal[d] ?? ""} aria-label={`Journal for ${d}`} placeholder={d === today ? "How did today go?" : "Nothing written that day."}
        onChange={(e) => { const v = e.target.value; set((x) => { const j = { ...x.journal }; if (v.trim()) j[d] = v; else delete j[d]; return { ...x, journal: j }; }); }} />
    </Card>
  );
}

// ---------- Settings ----------
function Settings({ b, set }: Omit<Part, "today">) {
  return (
    <details className="card">
      <summary className="eyebrow flex min-h-10 cursor-pointer items-center">My day settings</summary>
      <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex min-h-11 items-center gap-2 text-sm text-slate-800">
          <input type="checkbox" className="h-5 w-5" checked={b.showMeds} onChange={(e) => { const v = e.target.checked; set((x) => ({ ...x, showMeds: v })); }} />Show the meds card
        </label>
        {(["am", "pm"] as const).map((k) => (
          <div key={k}><label className="label" htmlFor={`md-med-${k}`}>{k === "am" ? "Morning" : "Evening"} meds at</label>
            <input id={`md-med-${k}`} type="time" className="input" value={b.medT[k]} onChange={(e) => { const v = e.target.value; if (v) set((x) => ({ ...x, medT: { ...x.medT, [k]: v } })); }} /></div>
        ))}
        <div><label className="label" htmlFor="md-cup">Tumbler size</label>
          <select id="md-cup" className="input" value={b.cup} onChange={(e) => { const v = Number(e.target.value); set((x) => ({ ...x, cup: v })); }}>
            {[20, 30, 40].map((c) => <option key={c} value={c}>{c} oz</option>)}
          </select></div>
        {b.place && (
          <div className="flex items-end gap-2 sm:col-span-2">
            <span className="text-sm text-slate-700">Weather for {b.place.name}</span>
            <button type="button" className="btn-secondary" onClick={() => set((x) => ({ ...x, place: null }))}>Change</button>
          </div>
        )}
      </div>
      <p className="mt-3 text-xs text-slate-500">Only you can see your board. It saves as you go.</p>
    </details>
  );
}
