import { useEffect, useMemo, useRef, useState } from 'react';
import { Map as MapIcon, List, Calculator, Search as SearchIcon, X, PlaneTakeoff, PlaneLanding, Globe2 } from 'lucide-react';
import { get, post } from '../lib/api.ts';
import { useStore, useAirports, useLocalStorage, loadAirports } from '../lib/store.tsx';
import { matchesAirportSize, type AirportSize } from '../lib/airportSize.ts';
import { chartMapAirports } from '../lib/chartMapAirports.ts';
import { CABINS, CABIN_COLOR, fmtInt, fmtMiles, fmtUsd, cls, todayIso, addDaysIso } from '../lib/format.ts';
import { AirportInput, tokensToCodes, codesToTokens, type PlaceToken } from './AirportInput.tsx';
import { MapView, type MapMarker, type MapArc, type MapPoint } from './MapView.tsx';
import { RoutePartners, type RouteTarget } from './RoutePartners.tsx';
import { HomeAvios } from './HomeAvios.tsx';
import { useQatarDestination, type QatarProgress } from './useQatarDestination.ts';
import { qatarMapOption } from '../lib/qatarMapPrices.ts';
import { encodeQuery } from './FlightResults.tsx';
import { Field, PillSelect, Segmented, Spinner, ErrorBox, Empty, Tabs } from './ui.tsx';
import type { Cabin, CabinPrice, AviosMapResult, MapPlace, MapOption, MapChart, MapMode } from '../lib/types.ts';
import type { DirectRouteData } from '../../../server/directRoutes.ts';

type SeasonView = 'off' | 'peak';
interface CmForm { from: PlaceToken[]; to: PlaceToken[]; cabin: Cabin; hidden: string[]; season: SeasonView; nonstop: boolean; max?: number; direct?: boolean; airportSize?: AirportSize; airportFilterChosen?: boolean }
interface Row { p: MapPlace; opts: MapOption[]; best: number }
interface NetRow { p: MapPlace; score: number }
interface DirectMapData extends DirectRouteData { from: string[]; to: string[] }

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const at = (p: CabinPrice, season: SeasonView) => (season === 'peak' ? p.peak ?? p.off : p.off);
const hasPeak = (p: CabinPrice) => p.peak !== undefined && p.peak !== p.off;
const airportToken = (code: string): PlaceToken[] => [{ label: code, codes: [code], kind: 'airport' }];
const last = (o: MapOption) => o.route[o.route.length - 1];
/** Places shown on the map and in the ranking until "See more". */
const TOP = 5;

/** What to send for one end: a region's name (so the server can expand it to every airport there) or the airport codes. */
function endParam(tokens: PlaceToken[]): string {
  if (tokens.length === 1 && tokens[0].kind === 'region' && !/\+\d+$/.test(tokens[0].label)) return tokens[0].label;
  return tokensToCodes(tokens).join(',');
}
/** Tokens for a deep-link value: a code list, or free text such as "Europe" or "Tokyo". */
function paramTokens(v: string | null): PlaceToken[] {
  const s = (v ?? '').replace(/\s*,\s*/g, ',').trim();
  if (!s) return [];
  return /^[A-Za-z]{3}(,[A-Za-z]{3})*$/.test(s) ? codesToTokens(s.toUpperCase().split(',')) : [{ label: s, codes: [s], kind: 'region' }];
}
const tokenLabel = (tokens: PlaceToken[], fallback = '') => (tokens.length && tokens.length <= 3 ? tokens.map((x) => x.label).join(', ') : fallback);

/**
 * Fixed-chart Avios map. With nothing chosen it shows every airport the chart airlines serve; with a destination,
 * every place you could start from, cheapest first; with an origin, everywhere you can go.
 */
export function AwardChartMap() {
  const { t, route, navigate, settings } = useStore();
  const airports = useAirports();
  const [stored, setF] = useLocalStorage<CmForm>('explore.chartMap.v2', { from: [], to: [], cabin: 'economy', hidden: [], season: 'off', nonstop: false });
  const [from, setFrom] = useState<PlaceToken[]>([]);
  const [to, setTo] = useState<PlaceToken[]>([]);
  const [savedHome, setHome] = useLocalStorage<PlaceToken[] | null>('explore.homeAirport', null);
  const home = savedHome ?? airportToken(settings?.homeAirports?.[0] ?? 'MAD');
  const f: CmForm = { ...stored, from, to, hidden: [], nonstop: false, max: undefined, direct: true };
  const set = (p: Partial<CmForm>) => {
    if (p.from !== undefined) setFrom(p.from);
    if (p.to !== undefined) setTo(p.to);
    setF({ ...f, ...p, from: [], to: [] });
  };
  useEffect(() => {
    setF({ ...stored, from: [], to: [] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setF]);
  const [res, setRes] = useState<AviosMapResult | null>(null);
  const [resKey, setResKey] = useState('');
  const [err, setErr] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<'map' | 'list'>('map');
  const [sel, setSel] = useState<string | null>(null);
  const [limit, setLimit] = useState(60);
  const [shown, setShown] = useState(TOP);
  const [direct, setDirect] = useState<DirectMapData | null>(null);
  const [directError, setDirectError] = useState<Error | null>(null);
  const [directBusy, setDirectBusy] = useState(false);
  const [routeTarget, setRouteTarget] = useState<RouteTarget | null>(null);
  const [airportError, setAirportError] = useState<Error | null>(null);
  const [pickedAirport, setPickedAirport] = useState<string | null>(null);
  const [editHome, setEditHome] = useState(false);
  const lastPair = useRef('');
  const fromQ = endParam(f.from), toQ = endParam(f.to);
  const netView = !fromQ && !toQ;
  const size = f.airportFilterChosen ? f.airportSize ?? 'all' : 'all';
  useEffect(() => {
    if (airports) return;
    loadAirports().catch((e: Error) => setAirportError(e));
  }, [airports]);

  // Deep link: #/explore?view=charts&to=Tokyo&from=Europe&cabin=business
  useEffect(() => {
    const p = route.params, from = p.get('from'), to = p.get('to'), cabin = p.get('cabin') as Cabin | null;
    if (from === null && to === null && !cabin) return;
    set({ ...(from !== null || to !== null ? { from: paramTokens(from), to: paramTokens(to) } : {}), ...(cabin && CABINS.includes(cabin) ? { cabin } : {}) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.raw]);

  const qs = new URLSearchParams();
  if (fromQ) qs.set('from', fromQ);
  if (toQ) qs.set('to', toQ);
  if (toQ) qs.set('qatarHubs', '1');
  qs.set('cabin', f.cabin);
  // The network view counts reach over the airlines left on, so it refetches when they change.
  const key = qs.toString();

  useEffect(() => {
    const ctrl = new AbortController();
    setBusy(true);
    setErr(null);
    get<AviosMapResult>(`/avios/map?${key}`, ctrl.signal)
      .then((r) => {
        setRes(r);
        setResKey(key);
        setBusy(false);
        setLimit(60);
        setShown(TOP);
        setSel((s) => (r.mode !== 'network' && r.places.length === 1 ? r.places[0].code : s && r.places.some((p) => p.code === s) && r.mode !== 'network' ? s : null));
      })
      .catch((e: Error) => { if (!ctrl.signal.aborted) { setErr(e); setBusy(false); } });
    return () => ctrl.abort();
  }, [key]);

  const mode: MapMode = res?.mode ?? 'network';
  const directFrom = res?.from?.airports.length === 1 ? res.from.airports[0] : '';
  const directTo = res?.to?.airports.length === 1 ? res.to.airports[0] : '';
  const directReady = !!res && resKey === key && !busy && (fromQ ? !!directFrom : true) && (toQ ? !!directTo : true) && !!(directFrom || directTo);
  useEffect(() => {
    if (!fromQ || !toQ) { lastPair.current = ''; setRouteTarget(null); return; }
    if (!directReady || !directFrom || !directTo) return;
    const pair = `${directFrom}-${directTo}`;
    if (pair !== lastPair.current) {
      lastPair.current = pair;
      setRouteTarget({ from: directFrom, to: directTo });
    }
  }, [fromQ, toQ, directReady, directFrom, directTo]);
  useEffect(() => {
    setDirect(null);
    setDirectError(null);
    if (!res || resKey !== key || busy || (!fromQ && !toQ)) { setDirectBusy(false); return; }
    const ctrl = new AbortController();
    setDirectBusy(true);
    post<DirectMapData>('/direct-routes/map', { from: fromQ, to: toQ }, ctrl.signal)
      .then((r) => { setDirect(r); setDirectBusy(false); })
      .catch((e: Error) => { if (!ctrl.signal.aborted) { setDirectError(e); setDirectBusy(false); } });
    return () => ctrl.abort();
  }, [res, resKey, key, busy, fromQ, toQ]);
  const charts = useMemo(() => new Map((res?.charts ?? []).map((c) => [c.id, c])), [res]);
  const fromLabel = tokenLabel(f.from, res?.from?.label), toLabel = tokenLabel(f.to, res?.to?.label);
  const goTo = (code: string) => { set({ to: airportToken(code), from: [] }); setView('map'); };
  const goFrom = (code: string) => { set({ from: airportToken(code), to: [] }); setView('map'); };
  const explicitPair = !!directFrom && !!directTo && !!fromQ && !!toQ;
  const homeCode = home.length === 1 && home[0].kind === 'airport' && home[0].codes.length === 1 ? home[0].codes[0] : '';
  const qatarDestination = toQ && resKey === key && !busy && res?.to?.airports.length === 1 ? res.to.airports[0] : '';
  const { progress: qatarProgress, retry: retryQatar, stop: stopQatar } = useQatarDestination(qatarDestination, homeCode);
  const anchorCodes = useMemo(() => new Set([...(direct?.from ?? res?.from?.airports ?? []), ...(direct?.to ?? res?.to?.airports ?? [])]), [direct, res]);
  const filteredDirect = useMemo(() => (direct?.routes ?? []).filter((r) =>
    (anchorCodes.has(r.from) || matchesAirportSize(airports?.get(r.from)?.rank, size, r.from))
    && (anchorCodes.has(r.to) || matchesAirportSize(airports?.get(r.to)?.rank, size, r.to))
  ), [direct, anchorCodes, airports, size]);

  const rows = useMemo(() => {
    const out: Row[] = [];
    if (res?.mode === 'network') return out;
    for (const p of res?.places ?? []) {
      if (!explicitPair && !matchesAirportSize(airports?.get(p.code)?.rank, size, p.code)) continue;
      const options = p.options.map((o) => qatarMapOption(o, qatarProgress?.results[o.route[0]]))
        .filter((o): o is MapOption => o !== null);
      const opts = options.filter((o) => !f.hidden.includes(o.chart) && o.prices[f.cabin]
        && !(o.calculator && f.season === 'peak' && o.prices[f.cabin]?.peak === undefined)
        && (!f.nonstop || o.nonstop) && (f.max === undefined || at(o.prices[f.cabin]!, f.season) <= f.max));
      if (!opts.length) continue;
      opts.sort((a, b) => at(a.prices[f.cabin]!, f.season) - at(b.prices[f.cabin]!, f.season) || a.route.length - b.route.length);
      out.push({ p: { ...p, options }, opts, best: at(opts[0].prices[f.cabin]!, f.season) });
    }
    return out.sort((a, b) => a.best - b.best || a.p.code.localeCompare(b.p.code));
  }, [res, f.hidden, f.cabin, f.nonstop, f.max, f.season, airports, size, explicitPair, qatarProgress]);

  const netRows = useMemo(() => {
    if (res?.mode !== 'network') return [];
    return res.places
      .filter((p) => Object.keys(p.network!.charts).some((id) => !f.hidden.includes(id)))
      .filter((p) => matchesAirportSize(airports?.get(p.code)?.rank, size, p.code))
      .map((p) => ({ p, score: f.nonstop ? p.network!.nonstop : p.network!.reach }))
      .sort((a, b) => b.score - a.score || a.p.code.localeCompare(b.p.code));
  }, [res, f.hidden, f.nonstop, airports, size]);

  const selRow = sel ? rows.find((r) => r.p.code === sel) : undefined;
  const homeDestination = resKey !== key || busy ? ''
    : toQ && res?.to?.airports.length === 1 ? res.to.airports[0]
      : mode === 'from' ? selRow?.p.code ?? '' : '';
  const points = useMemo<MapPoint[]>(() => {
    if (!airports) return [];
    const connected = new Set(filteredDirect.flatMap((r) => [r.from, r.to]));
    return chartMapAirports(airports.values(), size, anchorCodes)
      .filter((a) => netView || connected.has(a.iata) || (anchorCodes.size <= 12 && anchorCodes.has(a.iata)))
      .map((a) => {
        return { id: a.iata, lat: a.lat, lon: a.lon, color: anchorCodes.has(a.iata) ? '#202632' : '#8293a5',
          labelPriority: a.rank, tooltip: `${a.iata} · ${a.city} · ${a.countryName}`, onClick: () => setPickedAirport(a.iata) };
      });
  }, [airports, filteredDirect, anchorCodes, netView, size]);
  const { markers, arcs } = useMemo(() => {
    const markers: MapMarker[] = [];
    const arcs: MapArc[] = [];
    for (const code of anchorCodes.size <= 12 ? anchorCodes : []) {
      const a = airports?.get(code);
      if (a) markers.push({ id: `a-${code}`, lat: a.lat, lon: a.lon, label: code, kind: 'origin', tooltip: esc(a.city), onClick: () => setPickedAirport(code) });
    }
    for (const r of filteredDirect) {
      const a = airports?.get(r.from), b = airports?.get(r.to);
      if (!a || !b) continue;
      const airlines = r.carriers.map((c) => c.name || c.code).join(', ') || t('cmap.directUnknown');
      arcs.push({ id: `direct-${r.from}-${r.to}`, from: [a.lat, a.lon], to: [b.lat, b.lon], color: '#8faac1', weight: 1.1, opacity: 0.4, dashed: true, tooltip: `${esc(r.from)} → ${esc(r.to)} · ${esc(airlines)}`, onClick: () => setRouteTarget({ from: r.from, to: r.to }) });
    }
    return { markers, arcs };
  }, [anchorCodes, airports, filteredDirect, t]);

  const cheapest = rows[0];
  const fitKey = res ? `${res.mode}|${res.from?.airports.join(',') ?? ''}|${res.to?.airports.join(',') ?? ''}|${filteredDirect.map((r) => `${r.from}-${r.to}`).join(',')}|${size}` : '';
  const count = mode === 'network' ? netRows.length : rows.length;
  const season = t(f.season === 'peak' ? 'av.peak' : 'av.offPeak').toLowerCase(), cabinLc = t(`cabin.${f.cabin}` as never).toLowerCase();

  return (
    <>
      <div className="card search-form">
        <div className="sf-row cmap-controls">
          <Field label={t('common.from')} className="sf-grow">
            <AirportInput label={t('common.from')} value={f.from} onChange={(v) => set({ from: v })} placeholder={t('cmap.anywhere')} />
            <div className="cmap-home-control">
              <button type="button" className="cmap-home-pill" onClick={() => setEditHome(!editHome)} aria-expanded={editHome}>
                {t('cmap.homeAirport')}: {homeCode || '—'}
              </button>
              {editHome && <AirportInput label={t('cmap.homeAirport')} value={home} onChange={(v) => { setHome(v); if (v.length) setEditHome(false); }} single placeholder="MAD" />}
            </div>
          </Field>
          <button className="btn btn-ghost swap-btn" title={t('search.swap')} aria-label={t('search.swap')} onClick={() => set({ from: f.to, to: f.from })}>⇄</button>
          <Field label={t('common.to')} className="sf-grow">
            <AirportInput label={t('common.to')} value={f.to} onChange={(v) => set({ to: v })} placeholder={t('cmap.anywhere')} />
          </Field>
          <Field label={t('common.cabin')}>
            <PillSelect single value={[f.cabin]} onChange={(v) => v[0] && set({ cabin: v[0] })} options={CABINS.map((c) => ({ value: c, label: t(`cabin.${c}`), color: CABIN_COLOR[c] }))} />
          </Field>
          <Field label={t('cmap.airportSize')}>
            <Segmented value={size} onChange={(v) => set({ airportSize: v, airportFilterChosen: true })} items={[{ value: 'hubs', label: t('cmap.sizeHubs') }, { value: 'all', label: t('cmap.sizeAll') }, { value: 'medium', label: t('cmap.sizeMedium') }, { value: 'large', label: t('cmap.sizeLarge') }]} />
          </Field>
        </div>
      </div>
      {err && <ErrorBox error={err} />}
      {!airports && (airportError ? <ErrorBox error={airportError} /> : <div className="card pad"><Spinner label={t('common.loading')} /></div>)}
      {busy && !res && <div className="card pad"><Spinner label={t('common.loading')} /></div>}
      {res && airports && (
        <div className={busy ? 'card loading-dim' : 'card'}>
          {view === 'map' && <div className="cmap-map-area"><div className={mode === 'network' ? 'cmap-map-layout' : 'cmap-map-layout with-side'}>
            <div className="cmap-map-column">
            <div className="cmap-map cmap-main-map">
              <MapView markers={markers} points={points} arcs={arcs} height="min(70vh, 700px)" fitKey={fitKey} fitPoints singleWorld pointLabels />
              {pickedAirport && <div className="cmap-pick" role="group" aria-label={t('cmap.chooseAirport', { code: pickedAirport })}>
                <b>{pickedAirport}</b><span>{airports.get(pickedAirport)?.city}</span>
                <button className="btn btn-sm" onClick={() => { set({ from: airportToken(pickedAirport) }); setPickedAirport(null); setSel(null); }}>{t('cmap.setFrom')}</button>
                <button className="btn btn-sm btn-primary" onClick={() => { set({ to: airportToken(pickedAirport) }); setPickedAirport(null); setSel(null); }}>{t('cmap.setTo')}</button>
                <button className="icon-btn" onClick={() => setPickedAirport(null)} aria-label={t('common.close')}><X size={15} /></button>
              </div>}
            </div>
            <div className="cmap-legend small muted">{t(netView ? 'cmap.mapHelp' : 'cmap.directMapHelp')}</div>
            </div>
            {mode !== 'network' && <div className="cmap-map-sidebar">
              <div className="cmap-season">
                <span className="small muted">{t('cmap.season')}</span>
                <Segmented value={f.season} onChange={(v) => set({ season: v })} items={[{ value: 'off', label: t('av.offPeak') }, { value: 'peak', label: t('av.peak') }]} />
              </div>
              {qatarProgress && <QatarLookupStatus progress={qatarProgress} retry={retryQatar} stop={stopQatar} />}
              {!qatarDestination && <div className="cmap-qatar-progress small muted">{t('cmap.qatarChooseDestination')}</div>}
              <div className="cmap-comparisons">
                <RankList rows={rows} shown={shown} onMore={() => setShown(shown + TOP)} onReset={() => setShown(TOP)} mode={mode} charts={charts} cabin={f.cabin} season={f.season} sel={sel} onSel={setSel} />
                {homeCode && homeDestination && homeCode !== homeDestination && <HomeAvios key={`${homeCode}-${homeDestination}-${f.cabin}`} home={homeCode} destination={homeDestination} cabin={f.cabin} season={f.season} />}
              </div>
              {toQ && res.to?.airports.length !== 1 && <div className="pad small muted">{t('cmap.homeSingleDestination')}</div>}
            </div>}
          </div></div>}
          <div className="results-head">
            <div>
              <div className="results-title">
                {mode === 'network' ? t('cmap.netTitle', { n: count }) : mode === 'to' ? t('cmap.toTitle', { place: toLabel, n: count }) : t('cmap.resultsTitle', { place: fromLabel, n: count })}
              </div>
              <div className="results-sub">
                {mode === 'network' ? t('cmap.netSub') : (
                  <>
                    {mode === 'to' && fromLabel && <>{t('cmap.startingIn', { place: fromLabel })} · </>}
                    {cheapest
                      ? t(mode === 'to' ? 'cmap.cheapestFrom' : 'cmap.cheapest', { price: fmtInt(cheapest.best), city: cheapest.p.city, cabin: cabinLc, season })
                      : t('cmap.noVerifiedPrices')}
                    {' · '}{t('cmap.nonstopCount', { n: rows.filter((r) => r.opts.some((o) => o.nonstop)).length })}
                  </>
                )}
              </div>
            </div>
            <div className="spacer" />
            {directReady && directFrom && directTo && <button className="btn btn-sm" onClick={() => setRouteTarget({ from: directFrom, to: directTo })}>{t('routePartners.open')}</button>}
            {mode !== 'network' && <button className="btn btn-sm btn-ghost" onClick={() => set({ from: [], to: [] })}><Globe2 size={14} />{t('cmap.wholeNetwork')}</button>}
            <Tabs small value={view} onChange={setView} items={[
              { value: 'map', label: t('res.map'), icon: <MapIcon size={14} /> },
              { value: 'list', label: t(mode === 'network' ? 'cmap.listNet' : mode === 'to' ? 'cmap.listTo' : 'res.destinations'), icon: <List size={14} />, badge: count },
            ]} />
          </div>
          {view === 'list' && mode !== 'network' && <div className="cmap-season">
            <span className="small muted">{t('cmap.season')}</span>
            <Segmented value={f.season} onChange={(v) => set({ season: v })} items={[{ value: 'off', label: t('av.offPeak') }, { value: 'peak', label: t('av.peak') }]} />
          </div>}
          {view === 'list' && qatarProgress && <QatarLookupStatus progress={qatarProgress} retry={retryQatar} stop={stopQatar} />}
          {view === 'list' && mode !== 'network' && !qatarDestination && <div className="cmap-qatar-progress small muted">{t('cmap.qatarChooseDestination')}</div>}
          {view === 'list' && (mode === 'network' ? (
            <NetList rows={netRows} charts={charts} hidden={f.hidden} limit={limit} onMore={() => setLimit(limit + 60)} onTo={goTo} onFrom={goFrom} />
          ) : (
            <PlaceList rows={rows} mode={mode} charts={charts} cabin={f.cabin} season={f.season} sel={sel} onSel={setSel} limit={limit} onMore={() => setLimit(limit + 60)} />
          ))}
          {view === 'list' && mode !== 'network' && toQ && res.to?.airports.length !== 1 && <div className="pad small muted">{t('cmap.homeSingleDestination')}</div>}
          {view === 'list' && homeCode && homeDestination && homeCode !== homeDestination && <HomeAvios key={`${homeCode}-${homeDestination}-${f.cabin}`} home={homeCode} destination={homeDestination} cabin={f.cabin} season={f.season} />}
          {selRow && mode !== 'network' && (
            <PlaceDetail row={selRow} mode={mode} endLabel={mode === 'to' ? toLabel : fromLabel} charts={charts} hidden={f.hidden} cabin={f.cabin} onClose={() => setSel(null)} navigate={navigate} onRoute={setRouteTarget}
              onCross={() => (mode === 'to' ? goFrom(selRow.p.code) : goTo(selRow.p.code))} />
          )}
          {f.direct && directBusy && <div className="pad"><Spinner label={t('common.loading')} /></div>}
          {f.direct && directError && <ErrorBox error={directError} />}
          {f.direct && direct && (
            <div className="pad">
              <b>{t('cmap.directTitle', { n: filteredDirect.length })}</b>
              <div className="small muted">{t('cmap.directDisclaimer', { date: direct.asOf })} <a href={direct.source.url} target="_blank" rel="noopener">{direct.source.name}</a></div>
              <details>
                <summary>{t('cmap.directList')}</summary>
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>{t('av.route')}</th><th>{t('common.airlines')}</th></tr></thead>
                    <tbody>{filteredDirect.map((r) => <tr key={`${r.from}-${r.to}`}><td className="nowrap"><button className="btn btn-sm btn-ghost" onClick={() => setRouteTarget({ from: r.from, to: r.to })}>{r.from} → {r.to}</button></td><td>{r.carriers.map((c) => c.name ? `${c.name} (${c.code})` : c.code).join(', ') || t('cmap.directUnknown')}</td></tr>)}</tbody>
                  </table>
                </div>
              </details>
            </div>
          )}
          {routeTarget && <RoutePartners target={routeTarget} onClose={() => setRouteTarget(null)} />}
          <div className="cmap-sources small muted">
            {t('cmap.sources', { routes: res.asOf.routes, charts: res.asOf.charts })} <a href={res.routesSource.url} target="_blank" rel="noopener">{res.routesSource.name}</a>
          </div>
        </div>
      )}
    </>
  );
}

function QatarLookupStatus({ progress, retry, stop }: { progress: QatarProgress; retry: () => void; stop: () => void }) {
  const { t } = useStore();
  if (!progress.total && !progress.error) return null;
  return <div className="cmap-qatar-progress small muted" role="status">
    {progress.error || progress.stopped
      ? t('cmap.qatarFailed', { from: progress.current ?? '—', completed: progress.completed, total: progress.total })
      : progress.finished ? t('cmap.qatarComplete', { completed: progress.completed, total: progress.total })
        : t('cmap.qatarProgress', { completed: progress.completed, total: progress.total, from: progress.current ?? '—' })}
    {progress.error && <ErrorBox error={progress.error} />}
    {!!progress.failures.length && <details><summary>{t('cmap.qatarFailures', { n: progress.failures.length })}</summary>
      {progress.failures.map(({ origin, error }) => <div key={origin}>{origin}: {error.message}</div>)}
    </details>}
    {(progress.error || progress.stopped || (progress.finished && !!progress.failures.length))
      ? <button className="btn btn-sm" onClick={retry}>{t('cmap.homeRetry')}</button>
      : !progress.finished && <button className="btn btn-sm" onClick={stop}>{t('cmap.qatarStop')}</button>}
  </div>;
}

/** Compact ranking beside the map, cheapest first; a row expands to every airline's price. */
function RankList({ rows, shown, onMore, onReset, mode, charts, cabin, season, sel, onSel }: {
  rows: Row[]; shown: number; onMore: () => void; onReset: () => void; mode: MapMode; charts: Map<string, MapChart>; cabin: Cabin; season: SeasonView; sel: string | null; onSel: (c: string | null) => void;
}) {
  const { t } = useStore();
  const box = useRef<HTMLOListElement>(null);

  // Keep the selected row in view without scrolling the page (the app scrolls inside <main>).
  useEffect(() => {
    const b = box.current, el = b?.querySelector('.cmap-rank-row.on');
    if (!b || !el) return;
    const br = b.getBoundingClientRect(), er = el.getBoundingClientRect();
    if (er.top < br.top) b.scrollTop -= br.top - er.top;
    else if (er.bottom > br.bottom) b.scrollTop += Math.min(er.bottom - br.bottom, er.top - br.top);
  }, [sel, shown]);

  let rank = 0, prev = -1;
  const ranks = rows.map((r, i) => (r.best === prev ? rank : ((prev = r.best), (rank = i + 1))));
  const n = Math.min(shown, rows.length);
  const list = rows.slice(0, n).map((r, i) => ({ r, i }));
  const selIdx = sel ? rows.findIndex((r) => r.p.code === sel) : -1;
  const extra = selIdx >= n ? { r: rows[selIdx], i: selIdx } : undefined;
  // The cut-off is arbitrary among equal prices, so say how many more cost the same.
  const ties = n && n < rows.length ? rows.slice(n).filter((r) => r.best === rows[n - 1].best).length : 0;

  const item = ({ r, i }: { r: Row; i: number }) => {
    const on = r.p.code === sel, o = r.opts[0], c = charts.get(o.chart)!, fee = o.fees?.[cabin];
    return (
      <li key={r.p.code} className={cls('cmap-rank-row', on && 'on')}>
        <button className="cmap-rank-main" onClick={() => onSel(on ? null : r.p.code)} aria-expanded={on}>
          <span className="cmap-rank-n">{ranks[i]}</span>
          <span className="cmap-rank-place">
            <span className="nowrap"><b className="mono">{r.p.code}</b> {r.p.city}</span>
            <span className="muted small nowrap"><i className="dot" style={{ background: c.color }} />{c.shortName} · {o.route.join('–')}{r.opts.length > 1 ? ` · +${r.opts.length - 1}` : ''}</span>
            {o.chart === 'qr' && <span className="muted small">{o.calculator ? t('cmap.qatarVerified', { date: season === 'peak' ? o.calculator.peakDate : o.calculator.offPeakDate }) : t('cmap.qatarEstimate')}</span>}
          </span>
          <span className="cmap-rank-price">
            <b className={season === 'peak' ? 'season-peak-text' : 'season-off-text'}>{fmtMiles(r.best)}</b>
            {fee
              ? <span className="muted small" title={fee.estimated ? t('qfees.note') : t('common.taxes')}>+{fee.estimated ? `(${t('cash.estimated')}) ` : ''}{fmtUsd(fee.amount)}</span>
              : <span className="dim small" title={t('sl.taxesUnknown')}>—</span>}
          </span>
        </button>
        {on && (
          <table className="cmap-rank-opts">
            <thead><tr><th /><th /><th className="num season-off-text" title={t('av.offPeak')}>{t('cmap.offShort')}</th><th className="num season-peak-text" title={t('av.peak')}>{t('cmap.peakShort')}</th></tr></thead>
            <tbody>
              {r.opts.map((x) => {
                const xc = charts.get(x.chart)!, xp = x.prices[cabin]!;
                return (
                  <tr key={x.chart} title={`${xc.name} · ${x.calculator ? t('cmap.qatarVerified', { date: season === 'peak' ? x.calculator.peakDate : x.calculator.offPeakDate }) : x.chart === 'qr' ? t('cmap.qatarEstimate') : x.band}`}>
                    <td className="nowrap"><i className="dot" style={{ background: xc.color }} />{xc.shortName}</td>
                    <td className="muted">{x.route.join('–')}</td>
                    <td className="num season-off-text">{fmtInt(xp.off)}</td>
                    <td className="num">{hasPeak(xp) ? <span className="season-peak-text">{fmtInt(xp.peak)}</span> : <span className="muted">{xp.peak === undefined ? t('av.noPeak') : '='}</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </li>
    );
  };

  return (
    <aside className="cmap-side">
      <div className="cmap-side-h" title={mode === 'to' ? t('cmap.noFeeders') : undefined}>
        <b>{t(mode === 'to' ? 'cmap.rankTo' : 'cmap.rankFrom')}</b>
        <div className="muted small">{t(`cabin.${cabin}` as never)} · {t(season === 'peak' ? 'av.peak' : 'av.offPeak')} · {t('av.oneWayPerPax')}</div>
      </div>
      {!rows.length ? <div className="muted small cmap-side-empty">{t('cmap.noVerifiedPrices')}</div> : (
        <ol className="cmap-rank" ref={box}>
          {list.map(item)}
          {extra && <li className="cmap-rank-gap muted" aria-hidden>⋯</li>}
          {extra && item(extra)}
        </ol>
      )}
      {rows.length > TOP && (
        <div className="cmap-side-f">
          {n < rows.length && <button className="btn btn-sm" onClick={onMore}>{t('cmap.seeMore')}</button>}
          {shown > TOP && <button className="btn btn-sm btn-ghost" onClick={onReset}>{t('cmap.topOnly', { n: TOP })}</button>}
          <span className="muted small cmap-side-count">
            {t('cmap.ofTotal', { n, total: rows.length })}
            {ties > 0 && <> · {t('cmap.ties', { n: ties, price: fmtMiles(rows[n - 1].best) })}</>}
          </span>
        </div>
      )}
    </aside>
  );
}

function PriceCell({ p, alt, altLabel }: { p?: CabinPrice; alt?: CabinPrice; altLabel?: string }) {
  const { t } = useStore();
  if (!p) return <td className="num muted">—</td>;
  return (
    <td className="num nowrap">
      <span className="season-off-text">{fmtInt(p.off)}</span>
      {hasPeak(p) ? <span className="season-peak-text"> / {fmtInt(p.peak)}</span> : <span className="muted small"> {p.peak === undefined ? t('av.noPeak') : ''}</span>}
      {alt && altLabel && alt.off !== p.off && <div className="muted small">{t('cmap.fare', { fare: altLabel, price: `${fmtInt(alt.off)}${hasPeak(alt) ? ` / ${fmtInt(alt.peak)}` : ''}` })}</div>}
    </td>
  );
}

function PriceCols({ p, season }: { p: CabinPrice; season: SeasonView }) {
  const { t } = useStore();
  return (
    <>
      <td className="num nowrap season-off-text">{season === 'off' ? <b>{fmtInt(p.off)}</b> : fmtInt(p.off)}</td>
      <td className="num nowrap">{hasPeak(p) ? <span className="season-peak-text">{season === 'peak' ? <b>{fmtInt(p.peak)}</b> : fmtInt(p.peak)}</span> : <span className="muted small">{p.peak === undefined ? t('av.noPeak') : t('av.samePrice')}</span>}</td>
    </>
  );
}

function NetList({ rows, charts, hidden, limit, onMore, onTo, onFrom }: { rows: NetRow[]; charts: Map<string, MapChart>; hidden: string[]; limit: number; onMore: () => void; onTo: (c: string) => void; onFrom: (c: string) => void }) {
  const { t } = useStore();
  if (!rows.length) return <Empty title={t('cmap.empty')} />;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>{t('cmap.airport')}</th><th>{t('common.airlines')}</th><th className="num">{t('cmap.nonstopDest')}</th><th className="num">{t('cmap.reachCol')}</th><th /></tr></thead>
        <tbody>
          {rows.slice(0, limit).map(({ p }) => (
            <tr key={p.code}>
              <td><span className="mono">{p.code}</span> {p.city} <span className="muted small">{p.country}</span></td>
              <td>
                <div className="cmap-chips">
                  {Object.entries(p.network!.charts).filter(([id]) => !hidden.includes(id)).sort((a, b) => b[1] - a[1]).map(([id, n]) => {
                    const c = charts.get(id);
                    return c && <span key={id} className="cmap-chip" title={c.name}><span className="dot" style={{ background: c.color }} />{c.shortName} <b>{n}</b></span>;
                  })}
                </div>
              </td>
              <td className="num">{fmtInt(p.network!.nonstop)}</td>
              <td className="num"><b>{fmtInt(p.network!.reach)}</b></td>
              <td className="nowrap">
                <button className="btn btn-sm" title={t('cmap.startForHint', { city: p.city })} onClick={() => onTo(p.code)}><PlaneLanding size={14} />{t('cmap.toHere')}</button>{' '}
                <button className="btn btn-sm btn-ghost" title={t('cmap.allFromHint', { city: p.city })} onClick={() => onFrom(p.code)}><PlaneTakeoff size={14} />{t('cmap.fromHere')}</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {limit < rows.length && <div className="table-foot"><button className="btn btn-sm" onClick={onMore}>{t('common.more')}</button></div>}
    </div>
  );
}

function PlaceList({ rows, mode, charts, cabin, season, sel, onSel, limit, onMore }: { rows: Row[]; mode: MapMode; charts: Map<string, MapChart>; cabin: Cabin; season: SeasonView; sel: string | null; onSel: (c: string | null) => void; limit: number; onMore: () => void }) {
  const { t } = useStore();
  if (!rows.length) return <Empty title={t('cmap.noVerifiedPrices')} />;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>{t(mode === 'to' ? 'cmap.startPoint' : 'cmap.destination')}</th><th>{t('common.airlines')}</th><th>{t('av.route')}</th><th className={cls('num', season === 'off' && 'cmap-cur')}>{t('av.offPeak')}</th><th className={cls('num', season === 'peak' && 'cmap-cur')}>{t('av.peak')}</th></tr></thead>
        <tbody>
          {rows.slice(0, limit).map((r) => (
            <tr key={r.p.code} className={cls('clickable', sel === r.p.code && 'hl')} onClick={() => onSel(sel === r.p.code ? null : r.p.code)}>
              <td><span className="mono">{r.p.code}</span> {r.p.city} <span className="muted small">{r.p.country}</span></td>
              <td>
                <div className="cmap-chips">
                  {r.opts.map((o) => {
                    const c = charts.get(o.chart)!;
                    const p = o.prices[cabin]!;
                    return (
                      <span key={o.chart} className="cmap-chip" title={`${c.name} · ${o.route.join(' → ')} · ${o.calculator ? t('cmap.qatarVerified', { date: season === 'peak' ? o.calculator.peakDate : o.calculator.offPeakDate }) : o.chart === 'qr' ? t('cmap.qatarEstimate') : o.band}`}>
                        <span className="dot" style={{ background: c.color }} />{c.shortName}{' '}
                        <span><b className="season-off-text">{fmtMiles(p.off)}</b>{hasPeak(p) && <b className="season-peak-text">/{fmtMiles(p.peak)}</b>}</span>
                      </span>
                    );
                  })}
                </div>
              </td>
              <td className="muted small">{r.opts[0].route.join(' → ')} · {r.opts[0].calculator ? t('cmap.qatarVerified', { date: season === 'peak' ? r.opts[0].calculator.peakDate : r.opts[0].calculator.offPeakDate }) : r.opts[0].chart === 'qr' ? t('cmap.qatarEstimate') : r.opts[0].band}</td>
              <PriceCols p={r.opts[0].prices[cabin]!} season={season} />
            </tr>
          ))}
        </tbody>
      </table>
      {limit < rows.length && <div className="table-foot"><button className="btn btn-sm" onClick={onMore}>{t('common.more')}</button></div>}
    </div>
  );
}

function PlaceDetail({ row, mode, endLabel, charts, hidden, cabin, onClose, onCross, navigate, onRoute }: {
  row: Row; mode: MapMode; endLabel: string; charts: Map<string, MapChart>; hidden: string[]; cabin: Cabin; onClose: () => void; onCross: () => void; navigate: (h: string) => void; onRoute: (r: RouteTarget) => void;
}) {
  const { t } = useStore();
  const d = row.p;
  const opts = d.options.filter((o) => !hidden.includes(o.chart)).sort((a, b) => (a.prices[cabin]?.off ?? Infinity) - (b.prices[cabin]?.off ?? Infinity));
  const cabins = CABINS.filter((c) => opts.some((o) => o.prices[c]));
  const search = (o: MapOption) => {
    const src = charts.get(o.chart)?.source;
    navigate(`/search?q=${encodeQuery({ origins: [o.route[0]], destinations: [last(o)], cabins: [cabin], sources: src ? [src] : undefined, startDate: todayIso(), endDate: addDaysIso(todayIso(), 60) })}&run=1`);
  };
  const here = `${d.city} (${d.code})`;
  return (
    <div className="dest-detail cmap-detail">
      <div className="cmap-detail-h">
        <b>{mode === 'to' ? `${here} → ${endLabel}` : `${endLabel} → ${here}`}</b> <span className="muted">{d.name} · {d.country}</span>
        <div className="spacer" />
        {row.opts[0] && <button className="btn btn-sm" onClick={() => onRoute({ from: row.opts[0].route[0], to: last(row.opts[0]) })}>{t('routePartners.open')}</button>}
        <button className="btn btn-sm btn-ghost" title={t(mode === 'to' ? 'cmap.allFromHint' : 'cmap.startForHint', { city: d.city })} onClick={onCross}>
          {mode === 'to' ? <PlaneTakeoff size={14} /> : <PlaneLanding size={14} />}{t(mode === 'to' ? 'cmap.allFrom' : 'cmap.startFor', { city: d.city })}
        </button>
        <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label={t('common.close')}><X size={16} /></button>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{t('av.airline')}</th><th>{t('av.route')}</th><th>{t('av.band')}</th>
              {cabins.map((c) => <th key={c} className={cls('num', c === cabin && 'cmap-cur')} style={{ color: CABIN_COLOR[c] }}>{t(`cabin.${c}` as never)}</th>)}
              <th />
            </tr>
          </thead>
          <tbody>
            {opts.map((o) => {
              const c = charts.get(o.chart)!;
              return (
                <tr key={o.chart}>
                  <td>
                    <div className="av-airline"><span className="dot" style={{ background: c.color }} /><b>{c.shortName}</b></div>
                    <div className="av-badges">
                      {o.nonstop && <span className="tag tag-xs">{t('av.nonstop')}</span>}
                      {o.seen && <span className="tag tag-xs ok" title={t('cmap.seenHint')}>{t('cmap.seen')}</span>}
                      {o.chart === 'qr' ? <span className="tag tag-xs muted">{o.calculator ? t('cmap.qatarVerified', { date: `${o.calculator.offPeakDate} / ${o.calculator.peakDate}` }) : t('cmap.qatarEstimate')}</span>
                        : o.estimated && <span className="tag tag-xs muted" title={t('av.estimatedHint')}>{t('av.estimated')}</span>}
                    </div>
                  </td>
                  <td>
                    <span className="nowrap">{o.sectors.map((s, i) => <span key={i}>{i === 0 && <b>{s.from}</b>} → <b>{s.to}</b> <span className="muted small">{fmtInt(s.distance)} mi</span> </span>)}</span>
                  </td>
                  <td><span className="av-band">{o.band}</span></td>
                  {cabins.map((cb) => <PriceCell key={cb} p={o.prices[cb]} alt={c.altFare ? o.fare?.[cb] : undefined} altLabel={c.altFare?.label} />)}
                  <td className="nowrap">
                    <button className="btn btn-sm btn-ghost" title={t('av.openCalc')} onClick={() => navigate(`/avios?from=${o.route[0]}&to=${last(o)}&cabin=${cabin}`)}><Calculator size={14} /></button>
                    {c.source && <button className="btn btn-sm" title={t('av.searchHint')} onClick={() => search(o)}><SearchIcon size={14} />{t('av.searchFlights')}</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="av-legend small"><span className="season-off-text">■ {t('av.offPeak')}</span> <span className="season-peak-text">■ {t('av.peak')}</span> · {t('av.oneWayPerPax')}</div>
    </div>
  );
}
