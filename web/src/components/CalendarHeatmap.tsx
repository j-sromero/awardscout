import { useMemo } from 'react';
import { addDaysIso, cls, fmtMiles, fmtMonth, heat, heatColor, weekdayOf, weekdayShort } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';

export interface DayCell { value: number; label?: string; title?: string; dot?: string }

/** Month grids coloured from cheap (green) to expensive (red). */
export function CalendarHeatmap({ data, start, end, selected, onPick, maxMonths = 13, showLegend = true }: { data: Record<string, DayCell>; start: string; end: string; selected?: string | null; onPick?: (d: string | null) => void; maxMonths?: number; showLegend?: boolean }) {
  const { lang } = useStore();
  const months = useMemo(() => {
    const keys = Object.keys(data).sort();
    let s = start, e = end;
    // Trim the visible range to months that actually contain data when the window is huge.
    if (keys.length) { s = keys[0] < s ? keys[0] : s; e = keys[keys.length - 1] > e ? keys[keys.length - 1] : e; }
    const first = keys.length ? keys[0] : s;
    const last = keys.length ? keys[keys.length - 1] : e;
    const out: { key: string; days: (string | null)[] }[] = [];
    let cur = `${first.slice(0, 7)}-01`;
    while (cur <= last && out.length < maxMonths) {
      const m = cur.slice(0, 7);
      const days: (string | null)[] = Array(weekdayOf(cur)).fill(null);
      let d = cur;
      while (d.slice(0, 7) === m) { days.push(d); d = addDaysIso(d, 1); }
      out.push({ key: m, days });
      cur = d;
    }
    return out;
  }, [data, start, end, maxMonths]);

  const values = Object.values(data).map((c) => c.value).filter((v) => v > 0);
  const min = values.length ? Math.min(...values) : 0, max = values.length ? Math.max(...values) : 0;

  return (
    <div className="calendar">
      {months.map((m) => (
        <div key={m.key} className="cal-month">
          <div className="cal-title">{fmtMonth(`${m.key}-01`, lang)}</div>
          <div className="cal-grid">
            {[0, 1, 2, 3, 4, 5, 6].map((i) => <div key={i} className="cal-wd">{weekdayShort(i, lang)}</div>)}
            {m.days.map((d, i) => {
              if (!d) return <div key={`x${i}`} />;
              const c = data[d];
              const inRange = d >= start && d <= end;
              return (
                <button key={d} type="button" disabled={!c} title={c?.title}
                  className={cls('cal-day', c && 'has', selected === d && 'sel', !inRange && 'out')}
                  style={c ? ({ '--h': heatColor(heat(c.value, min, max), 0.85) } as React.CSSProperties) : undefined}
                  onClick={() => c && onPick?.(selected === d ? null : d)}>
                  <span className="cal-num">{Number(d.slice(8))}</span>
                  {c && <span className="cal-val">{c.label ?? fmtMiles(c.value)}</span>}
                  {c?.dot && <span className="cal-dot" style={{ background: c.dot }} />}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {showLegend && values.length > 0 && (
        <div className="cal-legend">
          <span>{fmtMiles(min)}</span><span className="cal-legend-bar" /><span>{fmtMiles(max)}</span>
        </div>
      )}
    </div>
  );
}
