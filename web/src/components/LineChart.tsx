import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';

const scale = (d0: number, d1: number, r0: number, r1: number) => (v: number) => r0 + ((v - d0) / (d1 - d0)) * (r1 - r0);

export interface Series { name: string; color: string; points: { x: number; y: number; label?: string }[] }

const PAD = { l: 52, r: 14, t: 12, b: 28 };

export function LineChart({ series, height = 260, xFormat, yFormat, step, defaultHidden }: { series: Series[]; height?: number; xFormat: (x: number) => string; yFormat: (y: number) => string; step?: boolean; defaultHidden?: string[] }) {
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<{ x: number; px: number } | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(defaultHidden));
  const hiddenKey = defaultHidden?.join('\u0000') ?? '';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setHidden(new Set(defaultHidden)), [hiddenKey]);
  const W = 800;
  const visible = series.filter((s) => !hidden.has(s.name) && s.points.length);
  const all = visible.flatMap((s) => s.points);
  const xs = all.map((p) => p.x), ys = all.map((p) => p.y);
  const xMin = Math.min(...xs), xMax = Math.max(...xs);
  // Robust top: a few extreme fares shouldn't flatten everything else. Points above are pinned to the top edge (tooltips keep real values).
  const sortedY = [...ys].sort((a, b) => a - b);
  const q97 = sortedY[Math.floor(0.97 * (sortedY.length - 1))] ?? 0;
  const rawMax = sortedY[sortedY.length - 1] ?? 0;
  const cap = sortedY.length >= 20 && rawMax > q97 * 2 ? q97 * 1.35 : rawMax;
  const yMax = cap * 1.08, yMin = Math.max(0, Math.min(...ys) * 0.85);
  const sx = scale(xMin, xMax === xMin ? xMin + 1 : xMax, PAD.l, W - PAD.r);
  const syRaw = scale(yMin, yMax === yMin ? yMin + 1 : yMax, height - PAD.b, PAD.t);
  const sy = (v: number) => syRaw(Math.min(v, yMax));
  const clipped = cap < rawMax;
  const yTicks = useMemo(() => niceTicks(yMin, yMax, 5), [yMin, yMax]);
  const xTicks = useMemo(() => (xMax === xMin ? [xMin] : Array.from({ length: 6 }, (_, i) => xMin + ((xMax - xMin) * i) / 5)), [xMin, xMax]);

  const onMove = (e: MouseEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const xv = xMin + ((px - PAD.l) / (W - PAD.l - PAD.r)) * (xMax - xMin);
    let best = xs[0], d = Infinity;
    for (const x of xs) if (Math.abs(x - xv) < d) { d = Math.abs(x - xv); best = x; }
    setHover({ x: best, px: sx(best) });
  };

  const path = (pts: Series['points']) => {
    const sorted = [...pts].sort((a, b) => a.x - b.x);
    return sorted.map((p, i) => {
      const X = sx(p.x).toFixed(1), Y = sy(p.y).toFixed(1);
      if (i === 0) return `M${X},${Y}`;
      return step ? `H${X}V${Y}` : `L${X},${Y}`;
    }).join('');
  };

  const hoverRows = hover ? visible.map((s) => ({ s, p: s.points.find((p) => p.x === hover.x) })).filter((r) => r.p) : [];

  return (
    <div className="chart">
      {!all.length ? <div className="chart-empty muted">—</div> : (
        <div className="chart-box">
          <svg ref={ref} viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" style={{ height }} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
            {yTicks.map((y) => (
              <g key={y}>
                <line x1={PAD.l} x2={W - PAD.r} y1={sy(y)} y2={sy(y)} className="chart-grid" />
                <text x={PAD.l - 6} y={sy(y) + 4} className="chart-axis" textAnchor="end">{yFormat(y)}</text>
              </g>
            ))}
            {xTicks.map((x, i) => <text key={i} x={sx(x)} y={height - 8} className="chart-axis" textAnchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}>{xFormat(x)}</text>)}
            {visible.map((s) => (
              <g key={s.name}>
                <path d={path(s.points)} fill="none" stroke={s.color} strokeWidth={2} vectorEffect="non-scaling-stroke" />
                {s.points.length < 40 && s.points.map((p, i) => <circle key={i} cx={sx(p.x)} cy={sy(p.y)} r={3} fill={s.color} />)}
                {clipped && s.points.filter((p) => p.y > yMax).map((p, i) => <path key={`c${i}`} d={`M${sx(p.x) - 4},${PAD.t + 5}L${sx(p.x)},${PAD.t - 1}L${sx(p.x) + 4},${PAD.t + 5}Z`} fill={s.color}><title>{yFormat(p.y)}</title></path>)}
              </g>
            ))}
            {hover && <line x1={hover.px} x2={hover.px} y1={PAD.t} y2={height - PAD.b} className="chart-cursor" />}
          </svg>
          {hover && hoverRows.length > 0 && (
            <div className="chart-tip" style={{ left: `${(hover.px / W) * 100}%` }}>
              <div className="strong small">{xFormat(hover.x)}</div>
              {hoverRows.map(({ s, p }) => <div key={s.name} className="small"><span className="legend-dot" style={{ background: s.color }} />{s.name}: <strong>{yFormat(p!.y)}</strong></div>)}
            </div>
          )}
        </div>
      )}
      <div className="chart-legend">
        {series.map((s) => (
          <button key={s.name} className={hidden.has(s.name) ? 'legend off' : 'legend'} onClick={() => { const n = new Set(hidden); if (n.has(s.name)) n.delete(s.name); else n.add(s.name); setHidden(n); }}>
            <span className="legend-dot" style={{ background: s.color }} />{s.name}
          </button>
        ))}
      </div>
    </div>
  );
}

function niceTicks(min: number, max: number, n: number) {
  const span = max - min || 1;
  const raw = span / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const stepV = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= n) ?? mag * 10;
  const out: number[] = [];
  for (let v = Math.ceil(min / stepV) * stepV; v <= max; v += stepV) out.push(v);
  return out;
}

export const PALETTE = ['#38bdf8', '#f59e0b', '#a78bfa', '#34d399', '#f43f5e', '#fb923c', '#22d3ee', '#e879f9', '#a3e635', '#facc15', '#60a5fa', '#f472b6'];
