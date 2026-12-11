import { useEffect, useMemo, useState } from 'react';
import { Compass, Search as SearchIcon } from 'lucide-react';
import { post } from '../lib/api.ts';
import { useStore, useAirports, useLocalStorage } from '../lib/store.tsx';
import { CABINS, CABIN_COLOR, addDaysIso, todayIso, fmtDate, regionLabel } from '../lib/format.ts';
import { AirportInput, tokensToCodes, type PlaceToken } from '../components/AirportInput.tsx';
import { DestinationsView, itemsFromRows } from '../components/DestinationsView.tsx';
import { FlightResults } from '../components/FlightResults.tsx';
import { AwardChartMap } from '../components/ChartMap.tsx';
import { Field, MultiSelect, PillSelect, NumberInput, Toggle, Spinner, ErrorBox, Empty, Tabs, useProgramOptions } from '../components/ui.tsx';
import type { Cabin, ExploreResult } from '../lib/types.ts';
import { DataAgeField } from '../components/DataAgeField.tsx';

interface ExForm { sources: string[]; cabin: Cabin[]; originRegion: string; destinationRegion: string; origins: PlaceToken[]; destinations: PlaceToken[]; startDate: string; endDate: string; maxMiles?: number; directOnly: boolean; minSeats?: number; maxDataAgeHours?: number }

export function ExplorePage() {
  const { t, lang, meta, refreshQuota, route } = useStore();
  const [chartMode, setChartMode] = useLocalStorage('explore.chartMode.v2', true);
  const airports = useAirports();
  const programOpts = useProgramOptions();
  const [saved, setSaved] = useLocalStorage<ExForm | null>('explore.form', null);
  const [f, setF] = useState<ExForm>(() => saved ? { ...saved, origins: [], destinations: [] } : { sources: ['aeroplan'], cabin: ['business'], originRegion: 'Europe', destinationRegion: 'Asia', origins: [], destinations: [], startDate: addDaysIso(todayIso(), 1), endDate: addDaysIso(todayIso(), 90), directOnly: false });
  useEffect(() => {
    if (saved) setSaved({ ...saved, origins: [], destinations: [] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setSaved]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [res, setRes] = useState<ExploreResult | null>(null);
  const [tab, setTab] = useState<'map' | 'routes'>('map');
  const set = (p: Partial<ExForm>) => setF((x) => ({ ...x, ...p }));

  // #/explore?view=charts opens the award-chart map.
  useEffect(() => {
    const v = route.params.get('view');
    if (v) setChartMode(v === 'charts');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.raw]);

  const run = async (force = false) => {
    setBusy(true);
    setErr(null);
    setSaved({ ...f, origins: [], destinations: [] });
    try {
      const r = await post<ExploreResult>('/explore', {
        sources: f.sources, cabin: f.cabin[0], originRegion: f.originRegion || undefined, destinationRegion: f.destinationRegion || undefined,
        origins: f.origins.length ? tokensToCodes(f.origins) : undefined, destinations: f.destinations.length ? tokensToCodes(f.destinations) : undefined,
        startDate: f.startDate, endDate: f.endDate, maxMiles: f.maxMiles, directOnly: f.directOnly || undefined, minSeats: f.minSeats, maxDataAgeHours: f.maxDataAgeHours ?? 120, force,
      });
      setRes(r);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
      refreshQuota().catch(() => undefined);
    }
  };

  const items = useMemo(() => (res ? itemsFromRows(res.rows, airports) : []), [res, airports]);
  const originCodes = useMemo(() => (res ? [...new Set(res.rows.map((r) => r.origin))] : []), [res]);
  const regions = meta?.seatsRegions ?? [];

  return (
    <div className="page page-explore">
      <div className="page-head">
        <div>
          <h1><Compass size={22} /> {t('explore.title')}</h1>
          <p className="muted">{t(chartMode ? 'cmap.sub' : 'explore.sub')}</p>
        </div>
        <div className="spacer" />
        <div className="cmap-toggle"><Toggle checked={chartMode} onChange={setChartMode} label={t('cmap.toggle')} title={t('cmap.toggleHint')} /></div>
      </div>
      {chartMode ? <AwardChartMap /> : <>
      <div className="card search-form">
        <div className="sf-row">
          <Field label={t('explore.pickPrograms')} className="sf-grow" hint={t('explore.quotaNote')}>
            <MultiSelect value={f.sources} onChange={(v) => set({ sources: v })} options={programOpts} max={6} placeholder="Aeroplan, United…" />
          </Field>
          <Field label={t('common.cabin')}>
            <PillSelect single value={f.cabin} onChange={(v) => set({ cabin: v })} options={CABINS.map((c) => ({ value: c, label: t(`cabin.${c}`), color: CABIN_COLOR[c] }))} />
          </Field>
        </div>
        <div className="sf-row">
          <Field label={t('explore.originRegion')}>
            <select className="input" value={f.originRegion} onChange={(e) => set({ originRegion: e.target.value })}>
              <option value="">{t('common.any')}</option>
              {regions.map((r) => <option key={r} value={r}>{regionLabel(r, lang)}</option>)}
            </select>
          </Field>
          <Field label={t('explore.destRegion')}>
            <select className="input" value={f.destinationRegion} onChange={(e) => set({ destinationRegion: e.target.value })}>
              <option value="">{t('common.any')}</option>
              {regions.map((r) => <option key={r} value={r}>{regionLabel(r, lang)}</option>)}
            </select>
          </Field>
          <Field label={t('common.start')}><input className="input" type="date" value={f.startDate} min={todayIso()} onChange={(e) => set({ startDate: e.target.value })} /></Field>
          <Field label={t('common.end')}><input className="input" type="date" value={f.endDate} min={f.startDate} onChange={(e) => set({ endDate: e.target.value })} /></Field>
          <DataAgeField value={f.maxDataAgeHours ?? 120} onChange={(maxDataAgeHours) => set({ maxDataAgeHours })} />
          <Field label={t('res.maxMiles')}><NumberInput className="w-num" value={f.maxMiles} onChange={(v) => set({ maxMiles: v })} placeholder={t('common.any')} step={5000} /></Field>
          <Field label={t('res.minSeats')}><NumberInput className="w-xs" value={f.minSeats} onChange={(v) => set({ minSeats: v })} placeholder="1" min={1} max={9} /></Field>
          <Field label=" "><Toggle checked={f.directOnly} onChange={(v) => set({ directOnly: v })} label={t('res.directOnly')} /></Field>
        </div>
        <div className="sf-row">
          <Field label={t('explore.originsOpt')} className="sf-grow"><AirportInput label={t('explore.originsOpt')} value={f.origins} onChange={(v) => set({ origins: v })} placeholder="MAD, LON…" /></Field>
          <Field label={t('explore.destsOpt')} className="sf-grow"><AirportInput label={t('explore.destsOpt')} value={f.destinations} onChange={(v) => set({ destinations: v })} placeholder="TYO, BKK…" /></Field>
        </div>
        <div className="sf-actions">
          <span className="muted small">{f.sources.length}/6 {t('common.programs').toLowerCase()}</span>
          <div className="spacer" />
          <button className="btn btn-primary btn-lg" disabled={busy || !f.sources.length} onClick={() => run()}>{busy ? <Spinner size={16} /> : <SearchIcon size={16} />}{t('common.search')}</button>
          {res && <button className="btn" disabled={busy || !f.sources.length} onClick={() => run(true)}>{t('common.refresh')}</button>}
        </div>
      </div>
      {err && <ErrorBox error={err} onRetry={() => run()} />}
      {busy && !res && <div className="card pad"><Spinner label={t('common.loading')} /></div>}
      {res && (
        <div className={busy ? 'card loading-dim' : 'card'}>
          <div className="results-head">
            <div>
              <div className="results-title">{res.resolved.originRegion ? regionLabel(res.resolved.originRegion, lang) : originCodes.slice(0, 4).join(', ')} → {res.resolved.destinationRegion ? regionLabel(res.resolved.destinationRegion, lang) : t('common.any')}</div>
              <div className="results-sub">{fmtDate(res.resolved.startDate, lang)} – {fmtDate(res.resolved.endDate, lang)} · {res.totalRows} {t(res.totalRows === 1 ? 'common.result' : 'common.results')} · {res.routes.length} {t('res.routes').toLowerCase()} · {res.meta.calls} {t('common.calls')}{res.meta.hasMore ? <span title={t('res.moreHint')}> · {t('res.more')}</span> : null}</div>
            </div>
            <div className="spacer" />
            <Tabs small value={tab} onChange={setTab} items={[{ value: 'map', label: t('res.destinations') }, { value: 'routes', label: t('res.trips'), badge: res.rows.length }]} />
          </div>
          {tab === 'map'
            ? <>
              {!!res.meta.staleResults && <p className="warn-text">{t('search.staleResults', { n: res.meta.staleResults })}</p>}
              <DestinationsView items={items} rows={res.rows} origin={originCodes} query={{ origins: originCodes, destinations: items.map((i) => i.code), startDate: res.resolved.startDate, endDate: res.resolved.endDate, sources: res.query.sources, cabins: res.query.cabin ? [res.query.cabin] : [], minSeats: res.query.minSeats }} />
            </>
            : <FlightResults rows={res.rows} summary={res.summary} query={{ origins: originCodes, destinations: items.map((i) => i.code), startDate: res.resolved.startDate, endDate: res.resolved.endDate, sources: res.query.sources, cabins: res.query.cabin ? [res.query.cabin] : [], minSeats: res.query.minSeats }} warnings={res.meta.warnings} meta={res.meta} />}
        </div>
      )}
      {!res && !busy && !err && <Empty icon={<Compass />} title={t('explore.title')}>{t('explore.sub')}</Empty>}
      </>}
    </div>
  );
}
