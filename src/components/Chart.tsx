"use client";

/**
 * One chart component for the reports: inline SVG, no chart library.
 * Brand: ink for the first series and a grey ramp for the rest; slate classes flip in dark mode.
 * Values are formatted by key (server components can't pass functions to client components).
 * When `styles` has more than one entry, a switch changes the style and remembers it per chart id.
 * Every bar, point and slice carries an SVG <title> with its exact value.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ChartArea as AreaIcon, ChartBar, ChartColumn, ChartColumnStacked, ChartLine, ChartPie, Donut } from "lucide-react";

export type ChartStyle = "bar" | "hbar" | "stacked" | "line" | "area" | "pie" | "donut";
export type ChartFormat = "money" | "money0" | "hours" | "percent" | "number" | "miles";
export type ChartSeries = {
  name: string;
  values: (number | null)[];
  /** Show this series only in these styles (e.g. a "left after costs" part that only makes sense stacked). */
  only?: ChartStyle[];
};

const STYLE_META: Record<ChartStyle, { label: string; Icon: typeof ChartBar }> = {
  bar: { label: "Bars", Icon: ChartColumn },
  hbar: { label: "Rows", Icon: ChartBar },
  stacked: { label: "Stacked", Icon: ChartColumnStacked },
  line: { label: "Line", Icon: ChartLine },
  area: { label: "Area", Icon: AreaIcon },
  pie: { label: "Pie", Icon: ChartPie },
  donut: { label: "Donut", Icon: Donut },
};

/** Series colours: ink first, then greys far enough apart to tell neighbours apart. */
const SERIES_FILL = ["fill-slate-900", "fill-slate-400", "fill-slate-600", "fill-slate-300", "fill-slate-700"];
const SERIES_STROKE = ["stroke-slate-900", "stroke-slate-400", "stroke-slate-600", "stroke-slate-300", "stroke-slate-700"];
const SERIES_DASH = [undefined, "6 4", "2 3", "8 3 2 3", undefined];
/** Pie slices, biggest (darkest) first; the 7th is "Other". */
const SLICE_FILL = ["fill-slate-900", "fill-slate-700", "fill-slate-600", "fill-slate-500", "fill-slate-400", "fill-slate-300", "fill-slate-200"];
/** The last, lightest slice ("Other") gets an outline so it still shows on the dark card. */
const sliceClass = (i: number) => (i >= SLICE_FILL.length - 1 ? `${SLICE_FILL[SLICE_FILL.length - 1]} stroke-slate-400` : `${SLICE_FILL[i]} stroke-surface`);
const MAX_SLICES = 6;
const FONT = 12;
/** Rough width of one character as a share of the font size (Montserrat is wide). */
const CHAR = 0.66;

const usd = (v: number, digits: number) =>
  v.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });

/** Exact value, for hover titles and legends. */
export function formatValue(v: number, f: ChartFormat): string {
  switch (f) {
    case "money": return usd(v, 2);
    case "money0": return usd(v, 0);
    case "hours": return `${v.toLocaleString("en-US", { maximumFractionDigits: 1 })} h`;
    case "percent": return `${Math.round(v)}%`;
    case "miles": return `${v.toLocaleString("en-US", { maximumFractionDigits: 1 })} mi`;
    default: return v.toLocaleString("en-US", { maximumFractionDigits: 1 });
  }
}

/** Short value for axis ticks. */
function formatTick(v: number, f: ChartFormat): string {
  const abs = Math.abs(v), sign = v < 0 ? "-" : "";
  const compact = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${+(n / 1000).toFixed(n >= 1e4 ? 0 : 1)}k` : `${+n.toFixed(n < 10 && n % 1 ? 1 : 0)}`);
  switch (f) {
    case "money": case "money0": return `${sign}$${compact(abs)}`;
    case "hours": return `${sign}${compact(abs)} h`;
    case "percent": return `${Math.round(v)}%`;
    case "miles": return `${sign}${compact(abs)} mi`;
    default: return `${sign}${compact(abs)}`;
  }
}

/** A "nice" step (1, 2, 2.5, 5 × 10^n) so ticks land on round numbers. */
function niceStep(range: number, count: number) {
  const raw = range / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
}

function scaleFor(lo: number, hi: number, fixedMax?: number) {
  lo = Math.min(0, lo);
  hi = Math.max(fixedMax ?? 0, hi, lo === 0 ? 1 : 0);
  if (fixedMax != null && hi <= fixedMax) {
    const step = niceStep(fixedMax - lo, 4);
    const min = Math.floor(lo / step) * step;
    const ticks: number[] = [];
    for (let t = min; t <= fixedMax + 1e-9; t += step) ticks.push(t);
    return { min, max: fixedMax, ticks };
  }
  const step = niceStep(hi - lo || 1, 4);
  const min = Math.floor(lo / step) * step, max = Math.ceil((hi * 1.02) / step) * step;
  const ticks: number[] = [];
  for (let t = min; t <= max + 1e-9; t += step) ticks.push(+t.toFixed(10));
  return { min, max, ticks };
}

const clip = (s: string, chars: number) => (s.length <= chars ? s : `${s.slice(0, Math.max(1, chars - 1))}…`);

// ---------- remembered style (localStorage, read after hydration) ----------

const EVT = "ks-chart-pref";
function subscribe(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(EVT, cb);
  return () => { window.removeEventListener("storage", cb); window.removeEventListener(EVT, cb); };
}
export function readPref(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
export function writePref(key: string, value: string) {
  try { window.localStorage.setItem(key, value); } catch { /* storage off: keep it for this view only */ }
  window.dispatchEvent(new Event(EVT));
}
export function usePref(key: string): [string | null, (v: string) => void] {
  const stored = useSyncExternalStore(subscribe, () => readPref(key), () => null);
  // Fallback when storage is blocked: remember the choice in memory for this page view.
  const [local, setLocal] = useState<string | null>(null);
  return [local ?? stored, (v: string) => { setLocal(v); writePref(key, v); }];
}

/** Width of the chart box in CSS pixels, so the SVG draws at 1:1 and text stays 12px on phones. */
function useWidth(fallback: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const next = Math.round(entries[0].contentRect.width);
      if (next > 0) setW(next);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

// ---------- component ----------

export function Chart({ id, title, labels, series, styles, format, max, note, labelPrefix, empty = "No data in this period yet." }: {
  id: string; title: string; labels: string[]; series: ChartSeries[]; styles: ChartStyle[];
  format: ChartFormat; max?: number; note?: string;
  /** Words before a label in hover titles, e.g. "week of". */
  labelPrefix?: string;
  empty?: string;
}) {
  const [pref, setPref] = usePref(`chart-style:${id}`);
  const style: ChartStyle = styles.find((s) => s === pref) ?? styles[0] ?? "bar";
  const [boxRef, width] = useWidth(480);
  const shown = series.filter((s) => !s.only || s.only.includes(style));
  const isPie = style === "pie" || style === "donut";
  const hasData = isPie
    ? (shown[0]?.values ?? []).some((v) => v != null && v > 0)
    : shown.some((s) => s.values.some((v) => v != null && v !== 0));

  return (
    <figure className="card min-w-0">
      <figcaption className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="eyebrow">{title}</span>
        {!isPie && shown.length > 1 && (
          <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
            {shown.map((s, i) => (
              <span key={s.name} className="inline-flex items-center gap-1.5">
                <svg width="12" height="12" aria-hidden><rect width="12" height="12" rx="2" className={SERIES_FILL[i % SERIES_FILL.length]} /></svg>{s.name}
              </span>
            ))}
          </span>
        )}
      </figcaption>
      {styles.length > 1 && (
        <div className="mb-3 flex flex-wrap gap-1.5 print:hidden" role="group" aria-label={`${title}: chart style`}>
          {styles.map((s) => {
            const { label, Icon } = STYLE_META[s];
            const on = s === style;
            return (
              <button key={s} type="button" aria-pressed={on} onClick={() => setPref(s)}
                className={`chip min-h-11 gap-1.5 border px-3 md:min-h-8 ${on ? "border-ink bg-ink text-paper" : "border-slate-300 bg-surface text-slate-700 hover:border-ink"}`}>
                <Icon className="h-4 w-4" aria-hidden />{label}
              </button>
            );
          })}
        </div>
      )}
      <div ref={boxRef} className="w-full text-slate-900">
        {!hasData ? <p className="py-10 text-center text-sm text-slate-500">{empty}</p>
          : isPie ? <Pie labels={labels} s={shown[0]} donut={style === "donut"} format={format} title={title} />
          : style === "hbar" ? <HBars labels={labels} series={shown} format={format} max={max} width={width} title={title} labelPrefix={labelPrefix} />
          : <Columns labels={labels} series={shown} format={format} max={max} width={width} title={title} labelPrefix={labelPrefix}
              mode={style === "line" || style === "area" ? style : style === "stacked" ? "stacked" : "bar"} />}
      </div>
      {note && <p className="mt-2 text-xs text-slate-500">{note}</p>}
    </figure>
  );
}

type PlotProps = { labels: string[]; series: ChartSeries[]; format: ChartFormat; max?: number; width: number; title: string; labelPrefix?: string };
const tip = (s: string, label: string, v: number, f: ChartFormat, prefix?: string) => `${s}, ${prefix ? `${prefix} ` : ""}${label}: ${formatValue(v, f)}`;

/** Vertical bars (grouped or stacked), lines and areas over categories. */
function Columns({ labels, series, format, max: fixedMax, width, title, labelPrefix, mode }: PlotProps & { mode: "bar" | "stacked" | "line" | "area" }) {
  const W = Math.max(240, width), H = 220;
  const n = labels.length;
  const vals = series.map((s) => labels.map((_, i) => s.values[i] ?? null));
  // Stacked: positives pile up from zero, negatives pile down.
  const stackTop = labels.map((_, i) => vals.reduce((t, v) => t + Math.max(0, v[i] ?? 0), 0));
  const stackBottom = labels.map((_, i) => vals.reduce((t, v) => t + Math.min(0, v[i] ?? 0), 0));
  const flat = vals.flat().filter((v): v is number => v != null);
  const lo = mode === "stacked" ? Math.min(0, ...stackBottom) : Math.min(0, ...flat);
  const hi = mode === "stacked" ? Math.max(0, ...stackTop) : Math.max(0, ...flat);
  const sc = scaleFor(lo, hi, fixedMax);
  const tickW = Math.max(...sc.ticks.map((t) => formatTick(t, format).length)) * FONT * CHAR + 10;
  const PAD_L = Math.ceil(tickW), PAD_R = 6, PAD_T = 8, PAD_B = 26;
  const plotW = W - PAD_L - PAD_R, plotH = H - PAD_T - PAD_B;
  const y = (v: number) => PAD_T + plotH - ((v - sc.min) / (sc.max - sc.min)) * plotH;
  const slot = plotW / Math.max(1, n);
  const cx = (i: number) => PAD_L + slot * i + slot / 2;
  // Category labels: skip some so they never collide; clip long names to the room they have.
  const longest = Math.max(...labels.map((l) => l.length), 1);
  const perLabel = Math.min(longest, 14) * FONT * CHAR + 10;
  const every = Math.max(1, Math.ceil(perLabel / slot));
  const chars = Math.min(14, Math.max(3, Math.floor((slot * every - 10) / (FONT * CHAR))));
  // Keep the first and last labels inside the chart instead of centring them past its edge.
  const labelX = (i: number, text: string) => {
    const half = (text.length * FONT * CHAR) / 2 + 2;
    return Math.max(half, Math.min(W - half, cx(i)));
  };

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" className="block h-auto" role="img" aria-label={title} style={{ fontSize: FONT }}>
      {sc.ticks.map((t) => (
        <g key={t}>
          <line x1={PAD_L} x2={W - PAD_R} y1={y(t)} y2={y(t)} className={t === 0 ? "stroke-slate-400" : "stroke-slate-200"} strokeWidth={1} />
          <text x={PAD_L - 6} y={y(t) + 4} textAnchor="end" className="fill-slate-500">{formatTick(t, format)}</text>
        </g>
      ))}
      {labels.map((l, i) => i % every === 0 && (
        <text key={i} x={labelX(i, clip(l, chars))} y={H - 8} textAnchor="middle" className="fill-slate-500">{clip(l, chars)}<title>{l}</title></text>
      ))}
      {mode === "bar" && vals.map((v, si) => {
        const k = series.length;
        const bw = Math.max(2, Math.min(36, (slot * 0.72) / k - (k > 1 ? 2 : 0)));
        const groupW = bw * k + 2 * (k - 1);
        return v.map((val, i) => val == null ? null : (
          <rect key={`${si}-${i}`} x={cx(i) - groupW / 2 + si * (bw + 2)} y={Math.min(y(val), y(0))} width={bw}
            height={Math.max(val === 0 ? 0 : 1, Math.abs(y(val) - y(0)))} rx={2} className={SERIES_FILL[si % SERIES_FILL.length]}>
            <title>{tip(series[si].name, labels[i], val, format, labelPrefix)}</title>
          </rect>
        ));
      })}
      {mode === "stacked" && (() => {
        const bw = Math.max(3, Math.min(40, slot * 0.6));
        const up = labels.map(() => 0), down = labels.map(() => 0);
        return vals.map((v, si) => v.map((val, i) => {
          if (val == null || val === 0) return null;
          const base = val > 0 ? up[i] : down[i];
          const top = base + val;
          if (val > 0) up[i] = top; else down[i] = top;
          return (
            <rect key={`${si}-${i}`} x={cx(i) - bw / 2} y={Math.min(y(base), y(top))} width={bw} height={Math.max(1, Math.abs(y(top) - y(base)))}
              className={`${SERIES_FILL[si % SERIES_FILL.length]} stroke-surface`} strokeWidth={1}>
              <title>{tip(series[si].name, labels[i], val, format, labelPrefix)}</title>
            </rect>
          );
        }));
      })()}
      {(mode === "line" || mode === "area") && vals.map((v, si) => {
        const pts = v.map((val, i) => (val == null ? null : ([cx(i), y(val)] as const)));
        const d = pts.reduce((acc, p, i) => (p ? `${acc}${acc && pts[i - 1] ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}` : acc), "");
        // Area: one filled shape per unbroken run of points, down to the zero line.
        const runs: (readonly [number, number])[][] = [];
        pts.forEach((p, i) => { if (!p) return; if (i === 0 || !pts[i - 1]) runs.push([]); runs[runs.length - 1].push(p); });
        const r = n > 20 ? 3 : 4;
        return (
          <g key={si}>
            {mode === "area" && runs.map((run, ri) => (
              <path key={ri} d={`M${run[0][0]},${y(0)}${run.map((p) => `L${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("")}L${run[run.length - 1][0]},${y(0)}Z`}
                className={SERIES_FILL[si % SERIES_FILL.length]} fillOpacity={series.length > 1 ? 0.18 : 0.22} />
            ))}
            <path d={d} fill="none" strokeWidth={2.25} strokeLinejoin="round" strokeDasharray={SERIES_DASH[si % SERIES_DASH.length]} className={SERIES_STROKE[si % SERIES_STROKE.length]} />
            {pts.map((p, i) => p && (
              <circle key={i} cx={p[0]} cy={p[1]} r={r} strokeWidth={2} className={`${SERIES_FILL[si % SERIES_FILL.length]} stroke-surface`}>
                <title>{tip(series[si].name, labels[i], v[i]!, format, labelPrefix)}</title>
              </circle>
            ))}
          </g>
        );
      })}
    </svg>
  );
}

/** Horizontal bars: one row per label, the name above its bar, so long names fit on a phone. */
function HBars({ labels, series, format, max: fixedMax, width, title, labelPrefix }: PlotProps) {
  const W = Math.max(240, width);
  const k = series.length;
  const barH = k > 1 ? 9 : 14, gap = 2;
  const rowH = FONT + 8 + k * barH + (k - 1) * gap + 12;
  const H = labels.length * rowH + 4;
  const flat = series.flatMap((s) => labels.map((_, i) => s.values[i] ?? null)).filter((v): v is number => v != null);
  const sc = scaleFor(Math.min(0, ...flat), Math.max(0, ...flat), fixedMax);
  const x = (v: number) => ((v - sc.min) / (sc.max - sc.min)) * (W - 2) + 1;
  const chars = Math.max(6, Math.floor((W * 0.7) / (FONT * CHAR)));

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" className="block h-auto" role="img" aria-label={title} style={{ fontSize: FONT }}>
      {sc.min < 0 && <line x1={x(0)} x2={x(0)} y1={0} y2={H} className="stroke-slate-400" strokeWidth={1} />}
      {labels.map((l, i) => {
        const top = i * rowH;
        const summary = series.map((s) => s.values[i]).filter((v): v is number => v != null);
        return (
          <g key={i}>
            <text x={0} y={top + FONT + 2} className="fill-slate-700 font-medium">{clip(l, chars)}<title>{l}</title></text>
            <text x={W} y={top + FONT + 2} textAnchor="end" className="fill-slate-500 tabular-nums">
              {k === 1 && summary.length ? formatValue(summary[0], format) : ""}
            </text>
            <rect x={0} y={top + FONT + 8} width={W} height={k * barH + (k - 1) * gap} rx={2} className="fill-slate-100" />
            {series.map((s, si) => {
              const v = s.values[i];
              if (v == null) return null;
              return (
                <rect key={si} x={Math.min(x(v), x(0))} y={top + FONT + 8 + si * (barH + gap)} width={Math.max(v === 0 ? 0 : 2, Math.abs(x(v) - x(0)))} height={barH} rx={2}
                  className={SERIES_FILL[si % SERIES_FILL.length]}>
                  <title>{tip(s.name, l, v, format, labelPrefix)}</title>
                </rect>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

/** Pie or donut of the first series: slices sorted, small ones folded into "Other". */
function Pie({ labels, s, donut, format, title }: { labels: string[]; s: ChartSeries; donut: boolean; format: ChartFormat; title: string }) {
  const items = labels.map((label, i) => ({ label, v: s.values[i] ?? 0 })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
  const slices = items.length > MAX_SLICES + 1
    ? [...items.slice(0, MAX_SLICES), { label: `Other (${items.length - MAX_SLICES})`, v: items.slice(MAX_SLICES).reduce((t, x) => t + x.v, 0) }]
    : items;
  const total = slices.reduce((t, x) => t + x.v, 0);
  const R = 96, C = 100, inner = donut ? 58 : 0;
  let angle = -Math.PI / 2;
  const pt = (a: number, r: number) => `${(C + r * Math.cos(a)).toFixed(2)},${(C + r * Math.sin(a)).toFixed(2)}`;
  const pct = (v: number) => (total ? (v / total) * 100 : 0);
  const pctText = (v: number) => { const p = pct(v); return p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`; };

  const shapes: ReactNode[] = slices.map((x, i) => {
    const cls = sliceClass(i);
    const t = <title>{`${x.label}: ${formatValue(x.v, format)} (${pctText(x.v)})`}</title>;
    if (slices.length === 1) {
      return donut
        ? <path key={i} d={`M${C - R},${C}a${R},${R} 0 1,0 ${2 * R},0a${R},${R} 0 1,0 ${-2 * R},0ZM${C - inner},${C}a${inner},${inner} 0 1,1 ${2 * inner},0a${inner},${inner} 0 1,1 ${-2 * inner},0Z`} fillRule="evenodd" className={cls} strokeWidth={2}>{t}</path>
        : <circle key={i} cx={C} cy={C} r={R} className={cls} strokeWidth={2}>{t}</circle>;
    }
    const a0 = angle, a1 = angle + (x.v / total) * Math.PI * 2;
    angle = a1;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const d = donut
      ? `M${pt(a0, R)}A${R},${R} 0 ${large} 1 ${pt(a1, R)}L${pt(a1, inner)}A${inner},${inner} 0 ${large} 0 ${pt(a0, inner)}Z`
      : `M${C},${C}L${pt(a0, R)}A${R},${R} 0 ${large} 1 ${pt(a1, R)}Z`;
    return <path key={i} d={d} className={cls} strokeWidth={2} strokeLinejoin="round">{t}</path>;
  });

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
      <svg viewBox="0 0 200 200" className="h-auto w-44 shrink-0 sm:w-48" role="img" aria-label={`${title}: ${s.name}`}>
        {shapes}
        {donut && (
          <>
            <text x={C} y={C - 2} textAnchor="middle" className="fill-slate-900 font-serif font-bold" style={{ fontSize: 20 }}>{formatTick(total, format)}</text>
            <text x={C} y={C + 16} textAnchor="middle" className="fill-slate-500" style={{ fontSize: 11 }}>total</text>
          </>
        )}
      </svg>
      <div className="w-full min-w-0">
        <p className="mb-1 text-xs text-slate-500">Share of {s.name.toLowerCase()}</p>
        <ul className="w-full space-y-1 text-sm">
          {slices.map((x, i) => (
            <li key={i} className="flex items-center gap-2">
              <svg width="12" height="12" aria-hidden className="shrink-0"><rect x="0.75" y="0.75" width="10.5" height="10.5" rx="2" className={sliceClass(i)} strokeWidth={i >= SLICE_FILL.length - 1 ? 1.5 : 0} /></svg>
              <span className="min-w-0 flex-1 truncate text-slate-800" title={x.label}>{x.label}</span>
              <span className="tabular-nums text-slate-700">{formatValue(x.v, format)}</span>
              <span className="w-10 text-right tabular-nums text-slate-500">{pctText(x.v)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
