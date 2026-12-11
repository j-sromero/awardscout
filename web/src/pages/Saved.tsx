import { useMemo, useState } from 'react';
import { Star, History, Trash2, Play, Plane, BedDouble, ExternalLink } from 'lucide-react';
import { get, del } from '../lib/api.ts';
import { useStore, useAsync } from '../lib/store.tsx';
import { fmtDate, fmtMiles, fmtUsd, relTime, programName } from '../lib/format.ts';
import { encodeQuery } from '../components/FlightResults.tsx';
import { TripDetailsModal, type DetailsTarget } from '../components/TripDetails.tsx';
import { hotelProgramLabel } from '../components/HotelResults.tsx';
import { Spinner, ErrorBox, Empty, Tabs, CabinBadge, ProgramBadge } from '../components/ui.tsx';
import type { Favorite, FlightRow, HistoryItem, HotelResult } from '../lib/types.ts';

export function SavedPage() {
  const { t, lang, bump, invalidate, navigate, toast } = useStore();
  const [tab, setTab] = useState<'favorites' | 'history'>('favorites');
  const favs = useAsync(() => get<Favorite[]>('/favorites'), [bump]);
  const hist = useAsync(() => get<HistoryItem[]>('/history?limit=200'), [bump, tab]);
  const [details, setDetails] = useState<DetailsTarget | null>(null);
  const [kind, setKind] = useState<'all' | 'flight' | 'hotel'>('all');

  const flights = useMemo(() => (favs.data ?? []).filter((f) => f.kind === 'flight'), [favs.data]);
  const hotels = useMemo(() => (favs.data ?? []).filter((f) => f.kind === 'hotel'), [favs.data]);

  const remove = async (id: string) => {
    await del(`/favorites/${encodeURIComponent(id)}`);
    invalidate();
  };
  const clearHistory = async () => {
    if (!confirm(t('saved.clearConfirm'))) return;
    await del('/history');
    invalidate();
    toast(t('common.clear'), 'success');
  };
  const rerun = (h: HistoryItem) => {
    if (h.kind === 'hotel') navigate(`/hotels?q=${encodeURIComponent(JSON.stringify(h.query))}&run=1`);
    else navigate(`/search?q=${encodeQuery(h.query)}&run=1`);
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1><Star size={22} /> {t('saved.title')}</h1>
        </div>
      </div>
      <Tabs value={tab} onChange={setTab} items={[
        { value: 'favorites', label: t('saved.favorites'), icon: <Star size={15} />, badge: favs.data?.length || undefined },
        { value: 'history', label: t('saved.history'), icon: <History size={15} />, badge: hist.data?.length || undefined },
      ]} />

      {tab === 'favorites' && (
        <>
          {favs.loading && !favs.data && <div className="card pad"><Spinner /></div>}
          {favs.error && <ErrorBox error={favs.error} onRetry={favs.reload} />}
          {favs.data && favs.data.length === 0 && <Empty icon={<Star />} title={t('common.none')}>{t('saved.emptyHint')}</Empty>}
          {favs.data && favs.data.length > 0 && (
            <div className="row-gap mb">
              {(['all', 'flight', 'hotel'] as const).map((k) => (
                <button key={k} className={kind === k ? 'pill on' : 'pill'} aria-pressed={kind === k} onClick={() => setKind(k)}>
                  {k === 'all' ? `${t('common.all')} · ${flights.length + hotels.length}` : k === 'flight' ? <><Plane size={13} /> {t('res.trips')} · {flights.length}</> : <><BedDouble size={13} /> {t('nav.hotels')} · {hotels.length}</>}
                </button>
              ))}
            </div>
          )}
          {kind !== 'hotel' && flights.length > 0 && (
            <div className="card">
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>{t('common.date')}</th><th>{t('common.route')}</th><th>{t('common.cabin')}</th><th>{t('common.program')}</th><th className="num">{t('common.miles')}</th><th className="num">{t('common.taxes')}</th><th>{t('common.airlines')}</th><th>{t('common.saved')}</th><th /></tr></thead>
                  <tbody>
                    {flights.map((f) => {
                      const r = f.data as FlightRow & { bookingMinSeats?: number };
                      return (
                        <tr key={f.id} className="clickable" onClick={() => setDetails({ availabilityId: r.availabilityId, cabin: r.cabin, row: r, minSeats: r.bookingMinSeats })}>
                          <td className="nowrap">{fmtDate(r.date, lang)}</td>
                          <td className="mono strong">{r.origin} → {r.destination}{r.direct ? <span className="chip chip-soft small ml">{t('common.nonstop')}</span> : null}</td>
                          <td>{r.cabin && <CabinBadge cabin={r.cabin} />}</td>
                          <td><ProgramBadge code={r.source} /></td>
                          <td className="num strong">{fmtMiles(r.miles)}</td>
                          <td className="num">{r.taxesUsd != null ? fmtUsd(r.taxesUsd) : '—'}</td>
                          <td className="small">{(r.airlines ?? []).join(', ')}</td>
                          <td className="muted small nowrap">{relTime(f.createdAt, lang)}</td>
                          <td><button className="icon-btn" title={t('common.delete')} onClick={(e) => { e.stopPropagation(); remove(f.id); }}><Trash2 size={15} /></button></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {kind !== 'flight' && hotels.length > 0 && (
            <div className="hotel-grid mt">
              {hotels.map((f) => {
                const h = f.data as HotelResult;
                return (
                  <div key={f.id} className="hotel-card">
                    {h.hotel.image && <div className="hotel-img" style={{ backgroundImage: `url(${h.hotel.image})` }} />}
                    <div className="hotel-body">
                      <div className="hotel-prog">{hotelProgramLabel(h.hotel.source)}</div>
                      <div className="hotel-name">{h.hotel.name}</div>
                      <div className="muted small">{[h.hotel.city, h.hotel.country].filter(Boolean).join(', ')}</div>
                      <div className="hotel-price">{h.standardPoints ? <><strong>{fmtMiles(h.standardPoints)}</strong> {t('common.points').toLowerCase()}{t('hotels.perNight')}</> : '—'}</div>
                      <div className="row-gap mt-sm">
                        {h.hotel.url && <a className="btn btn-sm" href={h.hotel.url} target="_blank" rel="noreferrer"><ExternalLink size={13} />{t('common.open')}</a>}
                        <button className="btn btn-sm btn-ghost" onClick={() => remove(f.id)}><Trash2 size={13} />{t('common.delete')}</button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {tab === 'history' && (
        <div className="card">
          <div className="results-head">
            <div className="results-title">{t('saved.history')}</div>
            <div className="spacer" />
            <button className="btn btn-sm btn-danger" disabled={!hist.data?.length} onClick={clearHistory}><Trash2 size={14} />{t('saved.clearHistory')}</button>
          </div>
          {hist.loading && !hist.data && <div className="pad"><Spinner /></div>}
          {hist.error && <ErrorBox error={hist.error} onRetry={hist.reload} />}
          {hist.data && hist.data.length === 0 && <Empty icon={<History />}>{t('common.none')}</Empty>}
          {!!hist.data?.length && (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th /><th>{t('common.route')}</th><th>{t('common.dates')}</th><th className="num">{t('common.results')}</th><th>{t('res.cheapest')}</th><th>{t('common.updated')}</th><th /></tr></thead>
                <tbody>
                  {hist.data.map((h) => (
                    <tr key={h.id}>
                      <td>{h.kind === 'hotel' ? <BedDouble size={15} /> : <Plane size={15} />}</td>
                      <td className="strong">{h.label}</td>
                      <td className="small nowrap">{h.query?.startDate ? `${fmtDate(h.query.startDate, lang)} – ${fmtDate(h.query.endDate ?? h.query.startDate, lang)}` : '—'}{h.query?.roundTrip ? ` · ${t('search.roundtrip')}` : ''}</td>
                      <td className="num">{h.count}</td>
                      <td className="small">
                        {h.best?.miles != null && <><strong>{fmtMiles(h.best.miles)}</strong> {h.best.cabin && <CabinBadge cabin={h.best.cabin} short />} {programName(h.best.source)} · {fmtDate(h.best.date, lang)}</>}
                        {h.best?.points != null && <><strong>{fmtMiles(h.best.points)}</strong> · {h.best.name}</>}
                      </td>
                      <td className="muted small nowrap">{relTime(h.createdAt, lang)}</td>
                      <td><button className="btn btn-sm" onClick={() => rerun(h)}><Play size={13} />{t('saved.rerun')}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      <TripDetailsModal target={details} onClose={() => setDetails(null)} />
    </div>
  );
}
