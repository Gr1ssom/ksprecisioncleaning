/**
 * Small week-by-week chart drawn as inline SVG on the server (no chart library, no client code).
 * Brand: ink for the main series, light grey for the second; colour is never needed to tell them
 * apart (legend + shade). One axis only: put measures of different scale in separate charts.
 * Hovering a bar or point shows its exact value (SVG <title>); a table view sits under the charts.
 */
type Series = { name: string; values: (number | null)[]; tone?: "ink" | "muted" };

const W = 640, H = 200, PAD_L = 56, PAD_B = 28, PAD_T = 12, PAD_R = 8;

export function WeekChart({ title, weeks, series, kind = "bar", format, max: fixedMax }: {
  title: string; weeks: string[]; series: Series[]; kind?: "bar" | "line";
  format: (v: number) => string; max?: number;
}) {
  const all = series.flatMap((s) => s.values).filter((v): v is number => v != null);
  const max = fixedMax ?? Math.max(1, ...all) * 1.1;
  const plotW = W - PAD_L - PAD_R, plotH = H - PAD_T - PAD_B;
  const y = (v: number) => PAD_T + plotH - (Math.max(0, v) / max) * plotH;
  const slot = plotW / weeks.length;
  const label = (w: string) => new Date(w + "T12:00:00Z").toLocaleDateString("en-US", { month: "numeric", day: "numeric", timeZone: "UTC" });
  const ticks = [0, 0.5, 1].map((f) => f * max);
  const every = weeks.length > 16 ? 4 : weeks.length > 8 ? 2 : 1;
  const tone = (s: Series) => (s.tone === "muted" ? "fill-slate-300 stroke-slate-400" : "fill-current stroke-current");
  const hasData = all.length > 0;

  return (
    <figure className="card">
      <figcaption className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <span className="eyebrow">{title}</span>
        {series.length > 1 && (
          <span className="flex gap-3 text-xs text-slate-600">
            {series.map((s) => (
              <span key={s.name} className="inline-flex items-center gap-1">
                <svg width="10" height="10" aria-hidden><rect width="10" height="10" rx="2" className={tone(s)} /></svg>{s.name}
              </span>
            ))}
          </span>
        )}
      </figcaption>
      {!hasData ? <p className="py-10 text-center text-sm text-slate-500">No data in these weeks yet.</p> : (
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full text-slate-900" role="img" aria-label={`${title}, week by week`}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD_L} x2={W - PAD_R} y1={y(t)} y2={y(t)} className="stroke-slate-200" strokeWidth={1} />
              <text x={PAD_L - 6} y={y(t) + 4} textAnchor="end" className="fill-slate-500 text-[15px]">{format(t)}</text>
            </g>
          ))}
          {weeks.map((w, i) => i % every === 0 && (
            <text key={w} x={PAD_L + slot * i + slot / 2} y={H - 7} textAnchor="middle" className="fill-slate-500 text-[15px]">{label(w)}</text>
          ))}
          {kind === "bar" ? series.map((s, si) => {
            const bw = Math.max(3, Math.min(18, (slot - 6) / series.length - 2));
            return s.values.map((v, i) => v == null ? null : (
              <rect key={`${s.name}${i}`} x={PAD_L + slot * i + slot / 2 - (bw * series.length + 2 * (series.length - 1)) / 2 + si * (bw + 2)} y={y(v)}
                width={bw} height={Math.max(0, PAD_T + plotH - y(v))} rx={2} className={tone(s)} strokeWidth={0}>
                <title>{`${s.name}, week of ${label(weeks[i])}: ${format(v)}`}</title>
              </rect>
            ));
          }) : series.map((s) => {
            const pts = s.values.map((v, i) => (v == null ? null : [PAD_L + slot * i + slot / 2, y(v)] as const));
            const d = pts.reduce((acc, p, i) => (p ? `${acc}${acc && pts[i - 1] ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}` : acc), "");
            return (
              <g key={s.name}>
                <path d={d} fill="none" strokeWidth={2} className={s.tone === "muted" ? "stroke-slate-400" : "stroke-current"} />
                {pts.map((p, i) => p && (
                  <circle key={i} cx={p[0]} cy={p[1]} r={4} strokeWidth={2} className={`${s.tone === "muted" ? "fill-slate-300 stroke-slate-400" : "fill-current stroke-current"}`}>
                    <title>{`${s.name}, week of ${label(weeks[i])}: ${format(s.values[i]!)}`}</title>
                  </circle>
                ))}
              </g>
            );
          })}
        </svg>
      )}
    </figure>
  );
}
