import { useMemo, useState } from 'react';
import { LayoutGrid, Map as MapIcon, CalendarDays, Eye, ExternalLink, Star, Wallet, MapPin, BedDouble } from 'lucide-react';
import { get } from '../lib/api.ts';
import { useStore, useAsync, useFavorites } from '../lib/store.tsx';
import { fmtInt, fmtMiles, fmtMoney, fmtCpp, fmtDate, cls, heat, heatColor, bankName, addDaysIso, hotelBrandName } from '../lib/format.ts';
import { Tabs, Segmented, PillSelect, Empty, Modal, Spinner, ErrorBox } from './ui.tsx';
import { MapView, type MapMarker } from './MapView.tsx';
import { CalendarHeatmap, type DayCell } from './CalendarHeatmap.tsx';
import { WatchDialog, type WatchDraft } from './WatchDialog.tsx';
import type { HotelResult, HotelInfo } from '../lib/types.ts';

const BRAND_LABEL: Record<string, string> = { hyatt: 'Hyatt', hilton: 'Hilton', marriott: 'Marriott', ihg: 'IHG', choice: 'Choice', wyndham: 'Wyndham', iprefer: 'I Prefer', accor: 'Accor', bestwestern: 'Best Western' };
export const hotelProgramLabel = (s: string) => BRAND_LABEL[s] ?? s;

type SortH = 'points' | 'cpp' | 'name';

export function HotelResults({ results, location, dateRange, nights, compact }: { results: HotelResult[]; location: string; dateRange: [string, string]; nights?: number; compact?: boolean }) {
  const { t, lang, toast } = useStore();
  const [view, setView] = useState<'grid' | 'map'>('grid');
  const [sort, setSort] = useState<SortH>('points');
  const [sources, setSources] = useState<string[]>([]);
  const [limit, setLimit] = useState(compact ? 6 : 48);
  const [cal, setCal] = useState<HotelInfo | null>(null);
  const [watch, setWatch] = useState<WatchDraft | null>(null);
  const [active, setActive] = useState<string | null>(null);

  const present = useMemo(() => [...new Set(results.map((r) => r.hotel.source))].sort(), [results]);
  const pts = (r: HotelResult) => r.standardPoints || r.suitePoints || Infinity;
  const list = useMemo(() => {
    const xs = results.filter((r) => !sources.length || sources.includes(r.hotel.source));
    const s: Record<SortH, (a: HotelResult, b: HotelResult) => number> = {
      points: (a, b) => pts(a) - pts(b), cpp: (a, b) => (b.cpp || 0) - (a.cpp || 0), name: (a, b) => a.hotel.name.localeCompare(b.hotel.name),
    };
    return xs.sort(s[sort]);
  }, [results, sources, sort]);

  const markers = useMemo<MapMarker[]>(() => {
    const vals = list.map(pts).filter(Number.isFinite);
    const min = Math.min(...vals), max = Math.max(...vals);
    return list.filter((r) => r.hotel.lat && r.hotel.lng).map((r) => ({
      id: r.hotel.id, lat: r.hotel.lat, lon: r.hotel.lng, label: Number.isFinite(pts(r)) ? fmtMiles(pts(r)) : '·', active: active === r.hotel.id,
      color: Number.isFinite(pts(r)) ? heatColor(heat(pts(r), min, max)) : '#64748b', tooltip: `${r.hotel.name} · ${hotelProgramLabel(r.hotel.source)}`,
      onClick: () => { setActive(r.hotel.id); setCal(r.hotel); },
    }));
  }, [list, active]);

  const favs = useFavorites();
  const save = async (r: HotelResult) => {
    const on = await favs.toggle(`hotel:${r.hotel.id}`, 'hotel', r);
    toast(`${t(on ? 'common.saved' : 'common.unsaved')}: ${r.hotel.name}`, on ? 'success' : 'info');
  };

  if (!results.length) return <Empty icon={<BedDouble />} title={t('res.noResults')} />;

  return (
    <div className={cls('hotels', compact && 'hotels-compact')}>
      <div className="results-toolbar">
        <Tabs small value={view} onChange={setView} items={[{ value: 'grid', label: t('res.list'), icon: <LayoutGrid size={14} />, badge: list.length }, { value: 'map', label: t('res.map'), icon: <MapIcon size={14} /> }]} />
        {present.length > 1 && <PillSelect value={sources} onChange={setSources} options={present.map((s) => ({ value: s, label: hotelProgramLabel(s) }))} />}
        <div className="spacer" />
        <Segmented size="sm" value={sort} onChange={setSort} items={[{ value: 'points', label: t('hotels.sortPoints') }, { value: 'cpp', label: t('hotels.sortCpp') }, { value: 'name', label: t('hotels.sortName') }]} />
        <button className="btn btn-sm btn-ghost" onClick={() => setWatch({ kind: 'hotel', query: { location, startDate: dateRange[0], endDate: dateRange[1], nights, sources: sources.length ? sources : undefined }, name: `🏨 ${location} ${dateRange[0]}` })}><Eye size={14} />{t('common.watch')}</button>
      </div>
      {view === 'map' ? <MapView markers={markers} height={compact ? 340 : 520} /> : (
        <>
          <div className="hotel-grid">
            {list.slice(0, limit).map((r) => (
              <div key={r.hotel.id} className="hotel-card">
                <div className="hotel-img" style={r.hotel.image ? { backgroundImage: `url("${r.hotel.image}")` } : undefined}>
                  <span className={cls('hotel-prog', `hp-${r.hotel.source}`)}>{hotelProgramLabel(r.hotel.source)}</span>
                  {r.hotel.awardCategory && r.hotel.awardCategory !== '0' && <span className="hotel-cat">{t('hotels.category')} {r.hotel.awardCategory}</span>}
                </div>
                <div className="hotel-body">
                  <div className="hotel-name" title={r.hotel.name}>{r.hotel.name}</div>
                  <div className="hotel-loc muted small"><MapPin size={12} /> {[r.hotel.city, r.hotel.country].filter(Boolean).join(', ')}{r.hotel.brand ? ` · ${hotelBrandName(r.hotel.brand)}` : ''}</div>
                  <div className="hotel-prices">
                    {r.standardPoints > 0 && (
                      <div className="hp">
                        <span className="hp-label">{t('hotels.standard')}</span>
                        <span className="hp-val">{fmtInt(r.standardPoints)}</span>
                        <span className="hp-sub">{r.standardDate ? fmtDate(r.standardDate, lang) : ''}{r.standardNights > 1 ? ` · ${r.standardNights}n` : ''}</span>
                      </div>
                    )}
                    {r.suitePoints > 0 && (
                      <div className="hp">
                        <span className="hp-label">{t('hotels.suite')}</span>
                        <span className="hp-val">{fmtInt(r.suitePoints)}</span>
                        <span className="hp-sub">{r.suiteDate ? fmtDate(r.suiteDate, lang) : ''}</span>
                      </div>
                    )}
                    {r.standardCash > 0 && (
                      <div className="hp">
                        <span className="hp-label">{t('hotels.cash')}</span>
                        <span className="hp-val small">{fmtMoney(r.standardCash, r.currency)}</span>
                        <span className={cls('hp-sub', r.cpp >= 1.5 && 'good')}>{fmtCpp(r.cpp)}</span>
                      </div>
                    )}
                  </div>
                  {r.affordable?.some((a) => a.via === r.hotel.source) ? <div className="afford-line"><Wallet size={12} /> {t('res.affordable')} {r.affordable.filter((a) => a.via === r.hotel.source).map((a) => bankName(a.via)).join(', ')}</div> : null}
                  <div className="hotel-actions">
                    <button className="btn btn-xs" onClick={() => setCal(r.hotel)}><CalendarDays size={12} />{t('hotels.calendar')}</button>
                    <button className={cls('icon-btn', favs.has(`hotel:${r.hotel.id}`) && 'on')} title={t(favs.has(`hotel:${r.hotel.id}`) ? 'common.unfavorite' : 'common.favorite')} aria-pressed={favs.has(`hotel:${r.hotel.id}`)} onClick={() => save(r)}><Star size={14} fill={favs.has(`hotel:${r.hotel.id}`) ? 'currentColor' : 'none'} /></button>
                    {r.hotel.url && <a className="icon-btn" title={t('hotels.view')} href={r.hotel.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} /></a>}
                  </div>
                </div>
              </div>
            ))}
          </div>
          {limit < list.length && <div className="table-foot"><button className="btn btn-sm" onClick={() => setLimit(limit + 24)}>{t('common.more')} ({list.length - limit})</button></div>}
        </>
      )}
      <HotelCalendarModal hotel={cal} start={dateRange[0]} end={dateRange[1]} onClose={() => setCal(null)} />
      <WatchDialog draft={watch} onClose={() => setWatch(null)} />
    </div>
  );
}

interface AvailRec { arrival_date: string; num_nights: number; standard_award_available: boolean; standard_award_cost: number; suite_award_available: boolean; suite_award_cost: number; standard_cash_cost: number; cash_currency_code: string; standard_cpp: number }

export function HotelCalendarModal({ hotel, start, end, onClose }: { hotel: HotelInfo | null; start: string; end: string; onClose: () => void }) {
  return (
    <Modal open={!!hotel} onClose={onClose} wide title={hotel ? <span><BedDouble size={16} /> {hotel.name}</span> : ''}>
      {hotel && <HotelCalendarBody hotel={hotel} start={start} end={end} />}
    </Modal>
  );
}

function HotelCalendarBody({ hotel, start, end }: { hotel: HotelInfo; start: string; end: string }) {
  const { t, lang } = useStore();
  const [kind, setKind] = useState<'standard' | 'suite'>('standard');
  // Show at least a 60-day window so the calendar is useful even for short stays.
  const s = start, e = end && end > addDaysIso(start, 60) ? end : addDaysIso(start, 60);
  const { data, error, loading, reload } = useAsync(
    () => get<{ data: AvailRec[] }>(`/hotels/availability?hotelId=${encodeURIComponent(hotel.id)}&startDate=${s}&endDate=${e}&nights=1&take=400`),
    [hotel.id, s, e],
  );
  const cells = useMemo(() => {
    const out: Record<string, DayCell> = {};
    for (const r of data?.data ?? []) {
      const avail = kind === 'standard' ? r.standard_award_available : r.suite_award_available;
      const cost = kind === 'standard' ? r.standard_award_cost : r.suite_award_cost;
      if (!avail || !cost) continue;
      const c = out[r.arrival_date];
      if (!c || cost < c.value) out[r.arrival_date] = { value: cost, title: `${fmtDate(r.arrival_date, lang)} · ${fmtInt(cost)} pts${r.standard_cash_cost ? ` · ${fmtMoney(r.standard_cash_cost / 100, r.cash_currency_code)}` : ''}` };
    }
    return out;
  }, [data, kind, lang]);
  return (
    <div>
      <div className="row-gap wrap">
        <span className="muted">{[hotel.address, ...[hotel.city, hotel.country].filter((x) => x && !hotel.address?.toLowerCase().includes(x.toLowerCase()))].filter(Boolean).join(', ')}</span>
        <div className="spacer" />
        <Segmented size="sm" value={kind} onChange={setKind} items={[{ value: 'standard', label: t('hotels.standard') }, { value: 'suite', label: t('hotels.suite') }]} />
        {hotel.url && <a className="btn btn-sm btn-primary" href={hotel.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} />{t('hotels.view')}</a>}
      </div>
      {loading && <Spinner label={t('common.loading')} />}
      {error && <ErrorBox error={error} onRetry={reload} />}
      {data && (Object.keys(cells).length ? <CalendarHeatmap data={cells} start={s} end={e} maxMonths={4} /> : <Empty title={t('res.noResults')} />)}
    </div>
  );
}
