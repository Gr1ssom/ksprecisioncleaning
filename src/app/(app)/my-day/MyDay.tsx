"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Check, ChevronLeft, ChevronRight, Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Minus, Moon, Pill, Plus, Search, Sun, Trash2, X,
} from "lucide-react";
import { MEALS, addDay, daysBetween, fifths, tapWater, type Look, lastDays, medStreak, moonPhase, nextHalloween, partOfDay, upcoming, type Board } from "@/lib/myday";
import { saveBoard, findWeatherPlace } from "@/app/actions/myday";
import type { Weather } from "@/lib/weather";
import { LookToggle } from "@/components/LookToggle";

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

export function MyDay({ initial, today, jobs, work, owner, look, weather, firstName, placeName }: {
  initial: Board; today: string; jobs: DayJob[]; work: WorkSummary | null; owner: boolean; look: Look; weather: Weather | null; firstName: string; placeName: string;
}) {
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
    <div>
      <div className="@container space-y-5">
        <Header today={today} firstName={firstName} look={look} />
        <WeatherCard weather={weather} placeName={placeName} />
        <CountdownTiles b={b} today={today} />
        <div className="text-right text-xs text-slate-500" aria-live="polite">
          {saving === "saving" ? "Saving…" : saving === "saved" ? "Saved" : saving === "idle" ? "" : <span className="rounded bg-red-50 px-2 py-1 text-red-800">{saving}</span>}
        </div>
        {work && <WorkCards w={work} owner={owner} goal={b.weekGoal} setGoal={(n) => set((x) => ({ ...x, weekGoal: n }))} />}
        <div className="grid gap-5 @4xl:grid-cols-[2fr_3fr]">
          <Todos b={b} set={set} today={today} />
          <Calendar b={b} today={today} jobs={jobs} showMoney={!!work} />
        </div>
        <div className="grid gap-5 @xl:grid-cols-2 @5xl:grid-cols-4">
          {b.showMeds && <Meds b={b} set={set} today={today} />}
          <Food b={b} set={set} today={today} />
          <Water b={b} set={set} today={today} />
          <Countdowns b={b} set={set} today={today} />
        </div>
        <div className="grid gap-5 @xl:grid-cols-2">
          <Goals b={b} set={set} today={today} />
          <Notes b={b} set={set} />
        </div>
        <Journal b={b} set={set} today={today} />
        <Settings b={b} set={set} placeName={placeName} look={look} />
      </div>
    </div>
  );
}

type Part = { b: Board; set: (f: (x: Board) => Board) => void; today: string };

function Card({ title, children, action, id }: { title: string; children: React.ReactNode; action?: React.ReactNode; id?: string }) {
  return (
    <section className="card min-w-0" id={id}>
      <div className="mb-3 flex items-center gap-3"><h2 className="myday-title eyebrow">{title}</h2><span className="rule" />{action}</div>
      {children}
    </section>
  );
}

// ---------- Header: greeting, clock, moon ----------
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
      <circle cx={c} cy={c} r={r} className="moon-dark fill-slate-200 stroke-slate-400" strokeWidth="1" />
      <path d={d} className="moon-lit fill-ink" />
    </svg>
  );
}

/** The time in Chicago, ticking every 15 seconds (empty until the page is on the phone, to avoid a mismatch). */
function useClock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);
  return now;
}
const chicagoHour = (d: Date) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(d));

function Header({ today, firstName, look }: { today: string; firstName: string; look: Look }) {
  const now = useClock();
  const moon = useMemo(() => moonPhase(new Date(today + "T12:00:00Z")), [today]);
  const time = now ? new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(now) : "";
  const [hm, ampm] = time.split(" ");
  return (
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div className="min-w-0">
        <h1 className="myday-greeting font-serif text-3xl font-black tracking-tight text-slate-900 md:text-4xl">
          Good {now ? partOfDay(chicagoHour(now)) : "day"}, <span className="myday-name">{firstName}</span>
        </h1>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-3">
          <span className="font-sans text-5xl font-extrabold tracking-tight text-slate-900 tabular-nums md:text-6xl">{hm || " "}<span className="ml-1 text-xl font-bold text-slate-500">{ampm}</span></span>
          <span className="text-lg font-bold text-slate-800">{dayLabel(today, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</span>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <MoonIcon fraction={moon.fraction} size={72} />
        <div>
          <div className="myday-title font-serif text-lg font-bold text-slate-900">{moon.name}</div>
          <div className="text-xs text-slate-500">{moon.lit}% lit · {moon.toFull === 0 ? "full tonight" : `full moon in ${moon.toFull} day${moon.toFull === 1 ? "" : "s"}`}</div>
          <LookToggle look={look} variant="link" />
        </div>
      </div>
    </header>
  );
}

// ---------- Weather: the whole day, hour by hour ----------
function WeatherIcon({ code, day, className = "h-5 w-5" }: { code: number; day: boolean; className?: string }) {
  const I = code === 0 ? (day ? Sun : Moon) : code <= 2 ? (day ? CloudSun : Cloud) : code === 3 ? Cloud : code <= 48 ? CloudFog : code <= 57 ? CloudDrizzle : code <= 67 || (code >= 80 && code <= 82) ? CloudRain : code <= 77 || code === 85 || code === 86 ? CloudSnow : CloudLightning;
  return <I className={className} aria-hidden />;
}
const sky = (code: number) => (code === 0 ? "Clear" : code <= 2 ? "Partly cloudy" : code === 3 ? "Cloudy" : code <= 48 ? "Fog" : code <= 57 ? "Drizzle" : code <= 67 ? "Rain" : code <= 77 ? "Snow" : code <= 82 ? "Showers" : code <= 86 ? "Snow showers" : "Storms");
const hourLabel = (t: string) => { const h = Number(t.slice(11, 13)); return `${((h + 11) % 12) + 1}${h < 12 ? "a" : "p"}`; };

function WeatherCard({ weather, placeName }: { weather: Weather | null; placeName: string }) {
  const now = useClock();
  const nowKey = now ? new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).format(now).replace(", ", "T") + ":00" : "";
  const strip = useRef<HTMLDivElement>(null);
  // Bring the current hour into view on narrow screens.
  useEffect(() => {
    const el = strip.current?.querySelector<HTMLElement>("[data-now]");
    if (el && strip.current) strip.current.scrollLeft = el.offsetLeft - strip.current.clientWidth / 2 + el.clientWidth / 2;
  }, [nowKey]);
  if (!weather || !weather.hours.length) {
    return <section className="card text-sm text-slate-500">The weather for {placeName} isn&apos;t available right now.</section>;
  }
  const cur = weather.hours.find((h) => h.t === nowKey) ?? weather.hours[0];
  return (
    <section className="card min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="font-bold text-slate-900">Today&apos;s weather</h2>
        <span className="text-sm text-slate-600">{placeName} · High {weather.high}° · Low {weather.low}°{weather.sunset ? ` · Sunset ${clock(weather.sunset.slice(11, 16))}` : ""}</span>
      </div>
      <div className="mt-1 text-xs text-slate-500">Now {cur.temp}°, feels {cur.feels}° · {sky(cur.code)} · wind {cur.wind} mph</div>
      <div ref={strip} className="-mx-2 mt-3 flex overflow-x-auto px-2 pb-1">
        {weather.hours.map((h) => {
          const isNow = h.t === nowKey;
          return (
            <div key={h.t} data-now={isNow ? "" : undefined} aria-label={`${hourLabel(h.t)}: ${h.temp} degrees, ${h.pop}% rain`}
              className={`flex min-w-[2.75rem] flex-1 flex-col items-center gap-1 rounded-md border py-2 text-xs ${isNow ? "weather-now border-ink bg-slate-100" : "border-transparent"} ${!isNow && nowKey && h.t < nowKey ? "opacity-60" : ""}`}>
              <span className={isNow ? "font-bold text-slate-900" : "text-slate-500"}>{isNow ? "Now" : hourLabel(h.t)}</span>
              <WeatherIcon code={h.code} day={h.day} className="h-5 w-5 text-slate-700" />
              <span className="text-sm font-bold text-slate-900">{h.temp}°</span>
              <span className="flex h-6 w-6 items-end overflow-hidden rounded-sm bg-slate-100" aria-hidden>
                <span className="rain-bar block w-full bg-slate-500" style={{ height: `${Math.max(0, Math.min(100, h.pop))}%` }} />
              </span>
              <span className={h.pop >= 30 ? "font-semibold text-slate-900" : "text-slate-500"}>{h.pop}%</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ---------- Countdown tiles ----------
function CountdownTiles({ b, today }: { b: Board; today: string }) {
  const halloween = nextHalloween(today);
  const list = upcoming([{ id: "halloween", n: "Halloween", d: halloween }, ...b.countdowns.filter((c) => c.d !== halloween)], today);
  // Halloween first (it's always on), then the person's own, nearest first.
  const tiles = [list.find((c) => c.id === "halloween")!, ...list.filter((c) => c.id !== "halloween")].filter(Boolean).slice(0, 6);
  return (
    <div className="flex flex-wrap gap-3">
      {tiles.map((c) => (
        <div key={c.id} className={`countdown-tile card min-w-32 flex-1 px-4 py-3 sm:flex-none ${c.id === "halloween" ? "countdown-halloween" : ""}`}>
          <div className="countdown-days font-serif text-3xl font-black text-slate-900">{c.days}</div>
          <div className="text-xs text-slate-600">{c.days === 0 ? "today" : `day${c.days === 1 ? "" : "s"} ${c.id === "halloween" ? "until" : "to"} ${c.n}`}</div>
        </div>
      ))}
    </div>
  );
}

function PlaceForm({ set }: { set: Part["set"] }) {
  const [q, setQ] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true); setErr(null);
      const r = await findWeatherPlace(q).catch(() => ({ error: "Couldn't look that up. Try again." }));
      setBusy(false);
      if ("error" in r) setErr(r.error); else { set((x) => ({ ...x, place: r.place })); setQ(""); }
    }}>
      <div className="min-w-48 flex-1">
        <label className="label" htmlFor="md-place">Weather for another town</label>
        <input id="md-place" className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Town, state (Cuba, MO)" />
      </div>
      <button className="btn-secondary" disabled={busy || !q.trim()}>{busy ? "Finding…" : "Use"}</button>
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
    <div className="grid gap-3 @lg:grid-cols-2 @4xl:grid-cols-4">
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
        <div className="card @lg:col-span-2 @4xl:col-span-4">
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
  const [view, setView] = useState<"day" | "week" | "month">("day");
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
    if (view !== "month") { const d = addDay(sel, (view === "week" ? 7 : 1) * n); setSel(d); setMonth(d.slice(0, 7)); return; }
    const [y, mo] = month.split("-").map(Number);
    const d = new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7);
    setMonth(d);
  };
  return (
    <Card title="Calendar" action={
      <div className="flex gap-1">
        {(["day", "week", "month"] as const).map((v) => <button key={v} type="button" onClick={() => setView(v)} className={`chip px-3 ${view === v ? "bg-ink text-paper" : "bg-slate-100 text-slate-700"}`}>{v === "day" ? "Day" : v === "week" ? "Week" : "Month"}</button>)}
      </div>
    }>
      <div className="mb-2 flex items-center gap-2">
        <button type="button" className="btn-secondary px-3" aria-label="Back" onClick={() => shift(-1)}><ChevronLeft className="h-4 w-4" /></button>
        <div className="flex-1 text-center font-serif text-lg font-bold text-slate-900">
          {view === "day" ? dayLabel(sel) : view === "month" ? new Date(first + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) : `${dayLabel(week[0], { month: "short", day: "numeric" })} – ${dayLabel(week[6], { month: "short", day: "numeric" })}`}
        </div>
        <button type="button" className="btn-secondary px-3" aria-label="Next" onClick={() => shift(1)}><ChevronRight className="h-4 w-4" /></button>
        <button type="button" className="btn-secondary" onClick={() => { setSel(today); setMonth(today.slice(0, 7)); }}>Today</button>
      </div>
      {view === "day" ? null : view === "month" ? (
        <div className="grid grid-cols-7 gap-px overflow-hidden rounded-md border border-slate-200 bg-slate-200 text-center">
          {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <div key={i} className="bg-surface py-1 text-[11px] font-semibold text-slate-500">{d}</div>)}
          {days.map((d) => {
            const x = byDay.get(d), n = (x?.jobs.length ?? 0), open = x?.todos.filter((t) => !t.d).length ?? 0;
            const inMonth = d.startsWith(month);
            return (
              <button key={d} type="button" onClick={() => setSel(d)} aria-label={`${dayLabel(d)}: ${n} work orders, ${open} to-dos`}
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
                <span className="text-slate-600">{x?.jobs.length ? `${x.jobs.length} work order${x.jobs.length === 1 ? "" : "s"}` : ""}</span>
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
/** Two weeks of ticks: filled squares for days done (one row per entry). */
function History({ rows, today, label }: { rows: { name: string; done: (d: string) => boolean }[]; today: string; label: string }) {
  const days = lastDays(today, 14);
  return (
    <div className="mt-3" aria-label={label}>
      {rows.map((r) => (
        <div key={r.name} className="mb-1 grid grid-cols-[repeat(14,minmax(0,1fr))] gap-0.5" title={r.name}>
          {days.map((d) => <span key={d} className={`h-2.5 rounded-sm ${r.done(d) ? "history-on bg-ink" : "bg-slate-200"} ${d === today ? "ring-1 ring-slate-500" : ""}`} title={`${r.name} ${dayLabel(d)}`} />)}
        </div>
      ))}
      <p className="mt-1 text-xs text-slate-500">{label}</p>
    </div>
  );
}

function Meds({ b, set, today }: Part) {
  const m = b.meds[today] ?? {};
  const streak = medStreak(b.meds, today);
  const now = useClock();
  const late = (k: "am" | "pm") => !m[k] && !!now && nowTime() >= b.medT[k];
  const tick = (k: "am" | "pm") => set((x) => ({ ...x, meds: { ...x.meds, [today]: { ...x.meds[today], [k]: x.meds[today]?.[k] ? null : nowTime() } } }));
  return (
    <Card title="Meds" action={streak > 0 ? <span className="badge bg-slate-100 text-slate-700">{streak} day streak</span> : undefined}>
      <div className="grid grid-cols-2 gap-2">
        {(["am", "pm"] as const).map((k) => (
          <button key={k} type="button" onClick={() => tick(k)} className={`flex min-h-16 flex-col items-center justify-center rounded-md border ${m[k] ? "border-ink bg-ink text-paper" : late(k) ? "due-late border-2 border-slate-900 text-slate-900" : "border-slate-300 text-slate-800"}`}>
            <span className="flex items-center gap-1 text-sm font-semibold"><Pill className="h-4 w-4" />{k === "am" ? "Morning" : "Evening"}</span>
            <span className="text-xs opacity-80">{m[k] ? `Taken ${clock(m[k])}` : late(k) ? `Due since ${clock(b.medT[k])}` : `Due at ${clock(b.medT[k])}`}</span>
          </button>
        ))}
      </div>
      <History today={today} label="Last 14 days: top row morning, bottom row evening" rows={[
        { name: "Morning", done: (d) => !!b.meds[d]?.am }, { name: "Evening", done: (d) => !!b.meds[d]?.pm },
      ]} />
    </Card>
  );
}
function Food({ b, set, today }: Part) {
  const f = b.food[today] ?? {};
  const ate = (d: string) => Object.values(b.food[d] ?? {}).some(Boolean);
  const days = lastDays(today, 14).filter(ate).length;
  return (
    <Card title="Food check">
      {!ate(today) && <div className="due-late mb-3 rounded-md border-2 border-slate-900 p-3"><div className="text-sm font-bold text-slate-900">Haven&apos;t eaten yet today</div><div className="text-xs text-slate-600">Tap a meal once you&apos;ve had something</div></div>}
      <div className="grid grid-cols-2 gap-2">
        {MEALS.map((m) => (
          <button key={m} type="button" onClick={() => set((x) => ({ ...x, food: { ...x.food, [today]: { ...x.food[today], [m]: x.food[today]?.[m] ? null : nowTime() } } }))}
            className={`flex min-h-14 flex-col items-center justify-center rounded-md border ${f[m] ? "border-ink bg-ink text-paper" : "border-slate-300 text-slate-800"}`}>
            <span className="text-sm font-semibold">{m}</span>
            <span className="text-xs opacity-80">{f[m] ? clock(f[m]) : "Tap when eaten"}</span>
          </button>
        ))}
      </div>
      <History today={today} label={`Ate at least once on ${days} of the last 14 days`} rows={[{ name: "Ate", done: ate }]} />
    </Card>
  );
}
/**
 * One tumbler: five tap sections, bottom to top. Tapping a section fills the tumbler to it (tapping the
 * top filled one again takes that fifth off). The water rises with a wave, bubbles and a falling drop.
 */
function Tumbler({ index, fill, n, onTap, drop }: { index: number; fill: number; n: number; onTap: (section: number) => void; drop: number }) {
  return (
    <div className="water-tumbler relative h-[130px] w-[72px] shrink-0">
      <div className="water-glass absolute inset-0">
        <div className="water-fill absolute inset-x-0 bottom-0" style={{ height: `${fill * 100}%` }}>
          {fill > 0 && (
            <>
              <svg className="water-wave" viewBox="0 0 120 8" preserveAspectRatio="none" aria-hidden><path d="M0 4 Q15 0 30 4 T60 4 T90 4 T120 4 V8 H0Z" /></svg>
              <svg className="water-wave water-wave-back" viewBox="0 0 120 8" preserveAspectRatio="none" aria-hidden><path d="M0 4 Q15 8 30 4 T60 4 T90 4 T120 4 V8 H0Z" /></svg>
              <div className="absolute inset-0 overflow-hidden" aria-hidden>
                {[18, 46, 70].map((x, k) => <span key={k} className="water-bubble" style={{ left: `${x}%`, animationDelay: `${k * 0.8 + index * 0.3}s` }} />)}
              </div>
            </>
          )}
        </div>
        {[1, 2, 3, 4].map((k) => <span key={k} className="water-tick" style={{ bottom: `${k * 20}%` }} aria-hidden />)}
        {drop > 0 && <span key={drop} className="water-drop" style={{ "--to": `${(1 - fill) * 100}%` } as React.CSSProperties} aria-hidden />}
      </div>
      <svg viewBox="0 0 72 130" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
        <path d="M3 3h66l-7 124H10z" fill="none" className="stroke-slate-700" strokeWidth="2" strokeLinejoin="round" />
      </svg>
      <div className="absolute inset-0 flex flex-col-reverse">
        {[0, 1, 2, 3, 4].map((k) => {
          const level = index * 5 + k + 1;
          return (
            <button key={k} type="button" className="flex-1 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink"
              aria-label={`Tumbler ${index + 1}, ${k === 4 ? "full" : `${k + 1}/5`}`} aria-pressed={n >= level} onClick={() => onTap(k)} />
          );
        })}
      </div>
    </div>
  );
}
function Water({ b, set, today }: Part) {
  const n = b.water[today] ?? 0;
  const oz = Math.round((n / 5) * b.cup);
  const cups = Math.max(3, Math.min(12, Math.floor(n / 5) + 1));
  const [drop, setDrop] = useState<{ cup: number; k: number } | null>(null);
  const setN = (next: number) => {
    if (next > n) setDrop((d) => ({ cup: Math.floor((next - 1) / 5), k: (d?.k ?? 0) + 1 }));
    set((x) => ({ ...x, water: { ...x.water, [today]: Math.max(0, Math.min(60, next)) } }));
  };
  return (
    <Card title="Water" action={<span className="text-xs text-slate-500">{oz} oz</span>}>
      <p className="mb-2 text-xs text-slate-500">Tap a tumbler where the water is up to.</p>
      <div className="flex flex-wrap items-end gap-2">
        {Array.from({ length: cups }, (_, i) => (
          <Tumbler key={i} index={i} n={n} fill={Math.max(0, Math.min(1, (n - i * 5) / 5))}
            onTap={(k) => setN(tapWater(n, i, k))} drop={drop?.cup === i ? drop.k : 0} />
        ))}
      </div>
      <div className="mt-2 text-sm text-slate-700" aria-live="polite">{fifths(n)} tumbler{n === 5 ? "" : "s"} of {b.cup} oz</div>
      <div className="mt-2 grid grid-cols-[auto_1fr_1fr] gap-2">
        <button type="button" className="btn-secondary px-3" onClick={() => setN(n - 1)} aria-label="Less water" disabled={!n}><Minus className="h-4 w-4" /></button>
        <button type="button" className="btn-secondary px-2" onClick={() => setN(n + 1)}><Plus className="h-4 w-4" />1/5</button>
        <button type="button" className="btn-primary px-2" onClick={() => setN(n + 5)}><Plus className="h-4 w-4" />Full</button>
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
function Settings({ b, set, placeName, look }: Omit<Part, "today"> & { placeName: string; look: Look }) {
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
        <div className="sm:col-span-2">
          <span className="label">Look (the whole app, just for you)</span>
          <LookToggle look={look} />
        </div>
        <div className="sm:col-span-2">
          <span className="label">Weather for {placeName}</span>
          {b.place ? <button type="button" className="btn-secondary" onClick={() => set((x) => ({ ...x, place: null }))}>Back to Sullivan, MO</button> : <PlaceForm set={set} />}
        </div>
      </div>
      <p className="mt-3 text-xs text-slate-500">Only you can see your board. It saves as you go.</p>
    </details>
  );
}
