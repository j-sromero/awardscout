// Live seats.aero searches (server/seatsLive.ts) through the seats.aero MCP server and a linked Pro account.
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, XCircle, Clock, LogIn, LogOut, RefreshCw, ExternalLink, Zap } from 'lucide-react';
import { del, get, post } from '../lib/api.ts';
import { useStore } from '../lib/store.tsx';
import { cls, fmtDateLong, fmtDuration, fmtInt, fmtTaxText, localTime, relTime, programName } from '../lib/format.ts';
import { ErrorBox, Modal, Spinner } from './ui.tsx';
import { TravelLoading } from './TravelLoading.tsx';
import { filterLiveCabins, liveCabin } from '../lib/liveCabins.ts';
import type { Cabin, SeatsLiveStatus } from '../lib/types.ts';
import type { SeatsLiveResult, SeatsLiveSearchRequest } from '../../../server/seatsLiveSearchTypes.ts';

export const SEATS_LIVE_EVENT = 'seats-live-status';
let statusCache: { at: number; value: SeatsLiveStatus | null } | null = null;
let inflight: Promise<SeatsLiveStatus | null> | null = null;

/** Shared status read (one request for every button on the page); `check` asks seats.aero again. */
export function fetchSeatsLiveStatus(check = false): Promise<SeatsLiveStatus | null> {
  if (!check && statusCache && Date.now() - statusCache.at < 60_000) return Promise.resolve(statusCache.value);
  if (!check && inflight) return inflight;
  const p = get<SeatsLiveStatus>(`/seats/live/status${check ? '?check=1' : ''}`).catch(() => null).then((value) => {
    statusCache = { at: Date.now(), value };
    window.dispatchEvent(new Event(SEATS_LIVE_EVENT));
    return value;
  });
  if (!check) inflight = p.finally(() => { inflight = null; });
  return p;
}

export function useSeatsLiveStatus(): SeatsLiveStatus | null | undefined {
  const [s, setS] = useState<SeatsLiveStatus | null | undefined>(statusCache?.value);
  useEffect(() => {
    void fetchSeatsLiveStatus().then(setS);
    const read = () => setS(statusCache?.value ?? null);
    window.addEventListener(SEATS_LIVE_EVENT, read);
    return () => window.removeEventListener(SEATS_LIVE_EVENT, read);
  }, []);
  return s;
}

/** Settings → Live seats.aero: link or unlink the Pro account and show whether it can search live. */
export function SeatsLiveSettings() {
  const { t, lang, toast } = useStore();
  const [s, setS] = useState<SeatsLiveStatus | null | undefined>();
  const [busy, setBusy] = useState<'check' | 'connect' | 'disconnect' | null>(null);
  const load = useCallback(async (check = false) => {
    if (check) setBusy('check');
    setS(await fetchSeatsLiveStatus(check));
    setBusy(null);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const connect = async () => {
    setBusy('connect');
    try {
      const { url } = await post<{ url: string }>('/seats/connect');
      window.location.assign(url);
    } catch (e) {
      toast((e as Error).message, 'error');
      setBusy(null);
    }

  };
  const disconnect = async () => {
    if (!window.confirm(t('sl.disconnectConfirm'))) return;
    setBusy('disconnect');
    try {
      await del('/seats/connect');
      toast(t('sl.disconnected'), 'success');
      await load(true);
    } catch (e) { toast((e as Error).message, 'error'); setBusy(null); }
  };

  if (s === undefined) return <Spinner />;
  if (s === null) return <div className="muted small">{t('common.serverDown', { err: '/api/seats/live/status' })}</div>;
  const ok = (good: boolean | null, text: string) => (
    <div className={cls('ba-check', good === null ? 'warn-text' : good ? 'ok-text' : 'err-text')}>{good === null ? <Clock size={15} /> : good ? <CheckCircle2 size={15} /> : <XCircle size={15} />} {text}</div>
  );
  return (
    <div className="ba-settings">
      <p className="muted small">{t('sl.intro')}</p>
      {ok(s.connected, s.connected ? t('sl.connected', { date: s.connectedAt ? fmtDateLong(new Date(s.connectedAt).toISOString().slice(0, 10), lang) : '—' }) : t('sl.notConnected'))}
      {s.connected && ok(s.live, s.live === null ? t('sl.liveUnknown') : s.live ? t('sl.liveOk') : t('sl.liveNo'))}
      {s.lastError && <div className="muted small">{t('sl.lastError', { err: `${s.lastError.message} · ${relTime(s.lastError.at, lang)}` })}</div>}
      {!s.connected && <p className="muted small">{t('sl.howto')}</p>}
      <div className="row-gap ba-try">
        {s.connected
          ? <button className="btn btn-sm btn-ghost" disabled={!!busy} onClick={disconnect}><LogOut size={14} />{t('sl.disconnect')}</button>
          : <button className="btn btn-sm" disabled={!!busy} onClick={connect}>{busy === 'connect' ? <Spinner size={14} /> : <LogIn size={14} />}{busy === 'connect' ? t('sl.connecting') : t('sl.connect')}</button>}
        <button className="btn btn-sm btn-ghost" disabled={!!busy} onClick={() => load(true)}><RefreshCw size={14} className={cls(busy === 'check' && 'spin')} />{t('sl.check')}</button>
        {s.connected && <a className="btn btn-sm btn-ghost" href="https://seats.aero/mcp/connections" target="_blank" rel="noopener noreferrer"><ExternalLink size={14} />{t('sl.manage')}</a>}
      </div>
    </div>
  );
}

export function SeatsLiveButton({ row, minSeats, maxStops, minCabinPct, cabins }: {
  row: { origin: string; destination: string; date: string; source: string; cabin?: Cabin };
  minSeats?: number; maxStops?: number; minCabinPct?: number; cabins?: Cabin[];
}) {
  const { t, lang, refreshQuota } = useStore();
  const status = useSeatsLiveStatus();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [result, setResult] = useState<SeatsLiveResult | null>(null);
  const running = useRef(false);
  const unsupported = status?.livePrograms != null && !status.livePrograms.includes(row.source);
  const flights = filterLiveCabins(result?.flights ?? [], cabins ?? (row.cabin ? [row.cabin] : undefined));
  const run = async () => {
    if (running.current || status?.connected === false || status?.live === false || unsupported) return;
    running.current = true;
    setBusy(true); setError(null); setResult(null);
    try {
      const request: SeatsLiveSearchRequest = {
        origin: row.origin, destination: row.destination, date: row.date, program: row.source,
        ...(minSeats !== undefined ? { minSeats } : {}),
        ...(maxStops !== undefined ? { maxStops } : {}),
        ...(minCabinPct !== undefined && minCabinPct > 0 ? { minCabinPct } : {}),
      };
      setResult(await post<SeatsLiveResult>('/seats/live/search', request));
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)));
    } finally {
      running.current = false;
      setBusy(false);
      void refreshQuota().catch((e: unknown) => console.error('Unable to refresh quota after live search', e));
    }
  };
  if (unsupported) return null;
  return (
    <>
      <button type="button" className="icon-btn"
        title={t('sl.button')} aria-label={t('sl.button')} onClick={() => { setOpen(true); void run(); }}><Zap size={14} /></button>
      {createPortal(<Modal open={open} onClose={() => setOpen(false)} wide title={t('sl.title')}>
        <div className="seats-live">
          <div className="seats-live-header">
            <div><strong>{row.origin} <span className="muted">→</span> {row.destination}</strong><p className="muted small">{fmtDateLong(row.date, lang)} · {programName(row.source)}</p></div>
            <div className="seats-live-filters"><span className="tag">{minSeats ?? 1} {t((minSeats ?? 1) === 1 ? 'common.seat' : 'common.seats')}</span>{maxStops === 0 && <span className="tag">{t('common.nonstop')}</span>}</div>
          </div>
          {status && !status.connected && <p className="warn-text">{t('sl.connectFirst')} <a href="#/settings" onClick={() => setOpen(false)}>{t('sl.openSettings')}</a></p>}
          {status?.connected && status.live === false && <p className="warn-text">{t('sl.liveNo')}</p>}
          {status?.connected && status.live === null && <p className="warn-text">{t('sl.liveUnknown')}</p>}
          {minCabinPct !== undefined && minCabinPct > 0 && minCabinPct < 100 && <p className="warn-text">{t('sl.mixedAllowed', { n: minCabinPct })}</p>}
          {busy && <TravelLoading label={t('sl.searching')} hint="" />}
          {error && <ErrorBox error={error} onRetry={run} />}
          {result && (
            <div className="seats-live-results" aria-live="polite">
              {result.warnings && <p className="warn-text small">{result.warnings}</p>}
              {!!result.truncated_by && <p className="warn-text small">{t('sl.truncated')}</p>}
              {!flights.length && <div className="seats-live-flight" role="status">
                <strong>{t('sl.unconfirmed')}</strong>
                <p className="muted">{t('sl.noFlights')}</p>
              </div>}
              {flights.map((flight, index) => (
                <div className={cls('seats-live-flight seats-live-flight-compact', row.cabin && liveCabin(flight.cabin) === row.cabin && 'seats-live-matching')} key={`${flight.flights}-${flight.departs_at}-${flight.cabin}-${index}`}>
                  <div className="seats-live-flight-head"><strong>{flight.flights || t('sl.flightUnknown')}</strong><span className="tag">{flight.cabin}</span>{flight.operating_carriers.length > 0 && <span className="muted small">{flight.operating_carriers.join(', ')}</span>}</div>
                  <div className="seats-live-itinerary">
                    <div className="seats-live-airport"><strong>{localTime(flight.departs_at)}</strong><span>{flight.origin}</span>{flight.departs_at.slice(0, 10) !== row.date && <small>{flight.departs_at.slice(0, 10)}</small>}</div>
                    <div className="seats-live-duration"><span>{fmtDuration(flight.duration_minutes)}</span><div className="seats-live-route-line" /><small>{flight.stops === 0 ? t('common.nonstop') : `${flight.stops} ${t(flight.stops === 1 ? 'common.stop' : 'common.stops')}`}</small></div>
                    <div className="seats-live-airport"><strong>{localTime(flight.arrives_at)}</strong><span>{flight.destination}</span>{flight.arrives_at.slice(0, 10) !== row.date && <small>{flight.arrives_at.slice(0, 10)}</small>}</div>
                    <div className="seats-live-price">
                      <strong>{fmtInt(flight.miles_price)}</strong><span>{t('common.miles')}</span>
                      <small>{flight.taxes ? `+ ${fmtTaxText(flight.taxes)}` : t('sl.taxesUnknown')}</small>
                      <span className="seats-live-observed">{t('sl.observedAge', { n: Math.ceil(flight.minutes_old) })}</span>
                      {flight.remaining_seats !== undefined && <span className="seats-live-seats">{flight.remaining_seats} {t(flight.remaining_seats === 1 ? 'common.seat' : 'common.seats').toLowerCase()}</span>}
                    </div>
                  </div>
                  {flight.base_miles_price !== undefined && <div className="small">{t('sl.basePrice', { n: fmtInt(flight.base_miles_price) })}{flight.discount_label || flight.discount_key ? ` · ${flight.discount_label ?? flight.discount_key}` : ''}</div>}
                  {flight.mixed_cabin_pct !== undefined && flight.mixed_cabin_pct > 0 && <div className="warn-text small">{t('sl.mixedWarning', { n: flight.mixed_cabin_pct })}</div>}
                  {flight.warnings?.filter((warning) => warning !== 'unknown_seat_count').map((warning, i) => <div className="warn-text small" key={i}>{warning}</div>)}
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>, document.body)}
    </>
  );
}
