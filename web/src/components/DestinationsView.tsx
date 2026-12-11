import { useMemo, useState } from 'react';
import { Map as MapIcon, List } from 'lucide-react';
import { useStore, useAirports } from '../lib/store.tsx';
import { CABIN_COLOR, fmtMiles, fmtDate, fmtUsd, heat, heatColor, cls, CABINS } from '../lib/format.ts';
import { MapView, type MapMarker, type MapArc } from './MapView.tsx';
import { CabinBadge, ProgramBadge, Tabs, Empty, PillSelect } from './ui.tsx';
import { FlightResults } from './FlightResults.tsx';
import type { Cabin, ExploreWidget, FlightQuery, FlightRow } from '../lib/types.ts';

type Item = ExploreWidget['items'][number];

/** Build destination items from raw rows (used by the Explore page). */
export function itemsFromRows(rows: FlightRow[], airports: Map<string, { city: string; countryName: string; lat: number; lon: number }> | null): Item[] {
  const by = new Map<string, Item>();
  for (const r of rows) {
    const it = by.get(r.destination);
    if (!it || r.miles < it.minMiles) {
      const a = airports?.get(r.destination);
      by.set(r.destination, {
        code: r.destination, city: a?.city ?? r.destination, country: a?.countryName ?? '', lat: a?.lat ?? 0, lon: a?.lon ?? 0, minMiles: r.miles, cabin: r.cabin,
        date: r.date, source: r.source, count: (it?.count ?? 0) + 1, key: r.key, taxesUsd: r.taxesUsd, deal: r.deal,
      });
    } else it.count++;
  }
  return [...by.values()].sort((a, b) => a.minMiles - b.minMiles);
}

export function DestinationsView({ items, rows, origin, query, compact }: { items: Item[]; rows: FlightRow[]; origin: string[]; query: FlightQuery; compact?: boolean }) {
  const { t, lang } = useStore();
  const airports = useAirports();
  const [view, setView] = useState<'map' | 'list'>('map');
  const [sel, setSel] = useState<string | null>(null);
  const [cabins, setCabins] = useState<Cabin[]>([]);
  const [limit, setLimit] = useState(compact ? 10 : 50);

  const shown = useMemo(() => {
    if (!cabins.length) return items;
    // Re-derive per-destination best price for the chosen cabins.
    const sub = rows.filter((r) => cabins.includes(r.cabin));
    return itemsFromRows(sub, airports).map((i) => ({ ...i, lat: i.lat || items.find((x) => x.code === i.code)?.lat || 0, lon: i.lon || items.find((x) => x.code === i.code)?.lon || 0 }));
  }, [items, rows, cabins, airports]);

  const { markers, arcs } = useMemo(() => {
    const vals = shown.map((i) => i.minMiles);
    const min = Math.min(...vals), max = Math.max(...vals);
    const markers: MapMarker[] = shown.filter((i) => i.lat || i.lon).map((i) => ({
      id: i.code, lat: i.lat, lon: i.lon, label: `${i.code} ${fmtMiles(i.minMiles)}`, color: heatColor(heat(i.minMiles, min, max)), active: sel === i.code,
      tooltip: `${i.city}${i.country ? `, ${i.country}` : ''} · ${fmtMiles(i.minMiles)} ${t(`cabin.${i.cabin}`)} · ${fmtDate(i.date, lang)}`, onClick: () => setSel(i.code === sel ? null : i.code),
    }));
    const arcs: MapArc[] = [];
    const o = origin.map((c) => airports?.get(c)).filter(Boolean);
    if (o.length && o.length <= 4) {
      for (const a of o) markers.push({ id: `o-${a!.iata}`, lat: a!.lat, lon: a!.lon, label: a!.iata, kind: 'origin', color: '#e2e8f0' });
      if (sel) {
        const d = shown.find((i) => i.code === sel);
        if (d) for (const a of o) arcs.push({ id: `${a!.iata}-${sel}`, from: [a!.lat, a!.lon], to: [d.lat, d.lon], color: CABIN_COLOR[d.cabin], weight: 2.5 });
      }
    }
    return { markers, arcs };
  }, [shown, sel, origin, airports, t, lang]);

  const selRows = useMemo(() => (sel ? rows.filter((r) => r.destination === sel && (!cabins.length || cabins.includes(r.cabin))) : []), [rows, sel, cabins]);
  const presentCabins = CABINS.filter((c) => rows.some((r) => r.cabin === c));

  if (!items.length) return <Empty title={t('res.noResults')} />;
  return (
    <div className="destinations">
      <div className="results-toolbar">
        <Tabs small value={view} onChange={setView} items={[{ value: 'map', label: t('res.map'), icon: <MapIcon size={14} /> }, { value: 'list', label: t('res.destinations'), icon: <List size={14} />, badge: shown.length }]} />
        {presentCabins.length > 1 && <PillSelect value={cabins} onChange={setCabins} options={presentCabins.map((c) => ({ value: c, label: t(`cabin.${c}`), color: CABIN_COLOR[c] }))} />}
      </div>
      {view === 'map' ? <MapView markers={markers} arcs={arcs} height={compact ? 340 : 480} fitKey={`${shown.length}-${cabins.join()}`} /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>{t('res.destinations')}</th><th>{t('common.cabin')}</th><th className="num">{t('common.miles')}</th><th className="num">{t('common.taxes')}</th><th>{t('common.date')}</th><th>{t('common.program')}</th><th className="num">#</th></tr></thead>
            <tbody>
              {shown.slice(0, limit).map((i) => (
                <tr key={i.code} className={cls(sel === i.code && 'hl')} onClick={() => setSel(i.code === sel ? null : i.code)}>
                  <td><span className="mono">{i.code}</span> <span>{i.city}</span> <span className="muted small">{i.country}</span></td>
                  <td><CabinBadge cabin={i.cabin} /></td>
                  <td className="num"><span className="miles">{fmtMiles(i.minMiles)}</span></td>
                  <td className="num muted">{fmtUsd(i.taxesUsd)}</td>
                  <td className="nowrap">{fmtDate(i.date, lang)}</td>
                  <td><ProgramBadge code={i.source} /></td>
                  <td className="num muted">{i.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {limit < shown.length && <div className="table-foot"><button className="btn btn-sm" onClick={() => setLimit(limit + 50)}>{t('common.more')}</button></div>}
        </div>
      )}
      {sel && selRows.length > 0 && (
        <div className="dest-detail">
          <FlightResults key={sel} compact rows={selRows} query={{ ...query, destinations: [sel] }} title={<>{origin.slice(0, 3).join('/')} → {sel} · {items.find((i) => i.code === sel)?.city}</>} />
        </div>
      )}
    </div>
  );
}
