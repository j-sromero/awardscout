// Live British Airways and Iberia reward seats (server/baLive.ts): one shared dialog, a button to open it, and the Settings card.
// Finnair can't be searched live (avios-cli has no Finnair search and finnair.com blocks automated browsers), so it gets a link.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, Radar, RefreshCw, CheckCircle2, XCircle, Clock, LogIn, LogOut, Download, AlertTriangle } from 'lucide-react';
import { ApiFailure, del, get, post } from '../lib/api.ts';
import { useStore } from '../lib/store.tsx';
import { CABINS, CABIN_COLOR, airlineName, cls, fmtDateLong, fmtDuration, fmtInt, fmtMiles, fmtMonth, localTime, relTime } from '../lib/format.ts';
import { Modal, Segmented, Spinner } from './ui.tsx';
import { CalendarHeatmap, type DayCell } from './CalendarHeatmap.tsx';
import { SeasonTag } from './AviosChart.tsx';
import { TravelLoading } from './TravelLoading.tsx';
import { britishAirwaysAwardUrl, finnairAwardUrl, iberiaAwardUrl } from '../../../server/bookingLinks.ts';
import type { AviosAccount, AviosAccounts, BaBest, BaCalendar, BaDay, BaJourney, BaLiveWidget, BaStatus, BaTrip, BrowserProfiles, Cabin, LiveLogin, LiveProgramme, LoginJob } from '../lib/types.ts';
import type { BaDayPrice } from '../../../server/baLive.ts';
import type { I18nKey } from '../lib/i18n.ts';

export interface BaLiveTarget {
  origin: string; destination: string; month?: string; date?: string; cabin?: Cabin;
  /** Open in return mode; the way back is searched in returnMonth (or returnDate's month, or the outbound month). */
  roundTrip?: boolean; returnMonth?: string; returnDate?: string;
  /** What seats.aero showed for the row the dialog was opened from. */
  seen?: { miles: number; date: string; program: string };
  /** Whose finder to search; by default Iberia for Iberia results (when logged in), else British Airways. */
  programme?: LiveProgramme;
}

/** seats.aero programs whose results are worth re-checking live (BA's finder also lists Iberia flights, and Iberia's lists BA's). */
export const BA_LIVE_SOURCES = new Set(['british', 'iberia']);
export const LIVE_PROGRAMMES: LiveProgramme[] = ['ba', 'iberia'];
export const LIVE_SHORT: Record<LiveProgramme, string> = { ba: 'BA', iberia: 'Iberia' };
export const LIVE_LONG: Record<LiveProgramme, string> = { ba: 'British Airways', iberia: 'Iberia' };
const BA_FINDER_URL = 'https://www.avios.com/en-GB/spend-avios/search-reward-flights';
/** Flights each programme prices on its own chart; the rest are partner flights. */
const OWN_CARRIERS: Record<LiveProgramme, Set<string>> = { ba: new Set(['BA', 'CJ']), iberia: new Set(['IB', 'I2', 'YW']) };

/** One programme's login from the status (older servers only report British Airways at the top level). */
export function liveLogin(s: BaStatus | null | undefined, p: LiveProgramme): LiveLogin | undefined {
  if (!s) return undefined;
  return s.programmes?.[p] ?? (p === 'ba' ? { loggedIn: !!s.loggedIn, sessionExpires: s.sessionExpires, expired: s.expired, loginInProgress: s.loginInProgress } : undefined);
}
export const liveReady = (s: BaStatus | null | undefined, p: LiveProgramme) => { const l = liveLogin(s, p); return !!(s?.installed && l?.loggedIn && !l.expired); };

/** Iberia for Iberia results, else British Airways; falls back to the other programme when only that one is logged in. */
function pickProgramme(target: BaLiveTarget, s: BaStatus | null | undefined): LiveProgramme {
  const want: LiveProgramme = target.programme ?? (target.seen?.program === 'iberia' && liveReady(s, 'iberia') ? 'iberia' : 'ba');
  const other: LiveProgramme = want === 'ba' ? 'iberia' : 'ba';
  return !liveReady(s, want) && liveReady(s, other) ? other : want;
}

/** Link to Finnair's award search for a Finnair result (it can't be searched live from here). */
export function FinnairAwardLink({ origin, destination, date, icon, className }: { origin: string; destination: string; date: string; icon?: boolean; className?: string }) {
  const { t } = useStore();
  const href = finnairAwardUrl(origin, destination, date);
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  return icon
    ? <a className={className ?? 'icon-btn'} href={href} target="_blank" rel="noopener noreferrer" title={t('ba.finnairHint')} aria-label={t('ba.finnair')} onClick={stop}><ExternalLink size={14} /></a>
    : <a className={cls('btn btn-sm', className)} href={href} target="_blank" rel="noopener noreferrer" title={t('ba.finnairHint')} onClick={stop}><ExternalLink size={14} />{t('ba.finnair')}</a>;
}

const LOGIN_CODES = new Set(['not_logged_in', 'expired', 'login_required']);
const KNOWN_CODES = new Set(['not_installed', 'wrong_programme', 'busy', 'blocked', 'timeout', 'out_of_range', 'login_in_progress']);
const WAIT_CODES = new Set(['busy', 'blocked', 'cooldown']);

let opener: ((t: BaLiveTarget) => void) | null = null;
export function openBaLive(target: BaLiveTarget) { opener?.(target); }

let statusReq: Promise<BaStatus | null> | null = null;
export function fetchBaStatus(force = false): Promise<BaStatus | null> {
  if (force || !statusReq) statusReq = get<BaStatus>('/ba/status').catch(() => null);
  return statusReq;
}
const BA_STATUS_EVENT = 'awardscout:ba-status';
/** Re-read the live status everywhere it's shown (after a BA or Iberia login or logout). */
export function refreshBaStatus() { void fetchBaStatus(true).then(() => window.dispatchEvent(new Event(BA_STATUS_EVENT))); }
export function useBaStatus(): BaStatus | null | undefined {
  const [s, setS] = useState<BaStatus | null | undefined>();
  useEffect(() => {
    let live = true;
    const read = () => { fetchBaStatus().then((v) => live && setS(v)); };
    read();
    window.addEventListener(BA_STATUS_EVENT, read);
    return () => { live = false; window.removeEventListener(BA_STATUS_EVENT, read); };
  }, []);
  return s;
}

const monthKey = (offset = 0) => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + offset); return d.toISOString().slice(0, 7); };
const shiftMonth = (m: string, n: number) => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
const flightNo = (f: string) => f.replace(/^([A-Z0-9]{2})0+(?=\d)/, '$1');
const seatsText = (t: (k: I18nKey, v?: Record<string, string | number>) => string, n: number) => (n === 1 ? t('ba.oneSeat') : t('ba.nSeats', { n }));
const daysIn = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();

function AirlineBookingLink({ programme, origin, destination, date, className = 'btn btn-sm btn-ghost' }: { programme: LiveProgramme; origin: string; destination: string; date: string | null | undefined; className?: string }) {
  const { t } = useStore();
  const href = date ? (programme === 'ba' ? britishAirwaysAwardUrl(origin, destination, date) : iberiaAwardUrl(origin, destination, date)) : undefined;
  return href
    ? <a className={className} href={href} target="_blank" rel="noopener noreferrer" title={t('ba.bookAirlineHint', { p: LIVE_LONG[programme] })}><ExternalLink size={14} />{t('ba.bookAirline', { p: LIVE_LONG[programme] })}</a>
    : <span className="muted small">{t('ba.bookPickDay', { p: LIVE_LONG[programme] })}</span>;
}

/** Mount once: renders the live dialog whenever openBaLive() is called. */
export function BaLiveHost() {
  const [target, setTarget] = useState<BaLiveTarget | null>(null);
  useEffect(() => { opener = setTarget; return () => { opener = null; }; }, []);
  return target ? <BaLiveDialog key={`${target.programme ?? 'ba'}-${target.origin}-${target.destination}-${target.date ?? target.month}-${target.returnDate ?? target.returnMonth ?? ''}`} target={target} onClose={() => setTarget(null)} /> : null;
}

/** "Live on BA" / "Live on Iberia" button; hidden when avios-cli is not installed on the server. */
export function BaLiveButton({ target, icon, className, onOpen }: { target: BaLiveTarget; icon?: boolean; className?: string; onOpen?: () => void }) {
  const { t } = useStore();
  const status = useBaStatus();
  if (!status?.installed) return null;
  const programme = pickProgramme(target, status);
  const p = { p: LIVE_SHORT[programme] };
  const open = (e: React.MouseEvent) => { e.stopPropagation(); onOpen?.(); openBaLive({ ...target, programme }); };
  return icon
    ? <button className={className ?? 'icon-btn'} title={t('ba.checkHint', p)} aria-label={t('ba.check', p)} onClick={open}><Radar size={14} /></button>
    : <button className={cls('btn btn-sm', className)} title={t('ba.checkHint', p)} onClick={open}><Radar size={14} />{t('ba.check', p)}</button>;
}

type Load = { kind: 'loading'; since: number } | { kind: 'error'; err: ApiFailure } | { kind: 'data'; data: BaTrip };

/** Cheapest outbound + return pair in a cabin, coming back on or after the outbound day. */
function cheapestTrip(out: BaCalendar, back: BaCalendar, cabin: Cabin): { out: BaBest; back: BaBest; avios: number } | null {
  const backs = back.days.map((d) => d.best[cabin]).filter((b): b is BaBest => !!b?.avios);
  let best: { out: BaBest; back: BaBest; avios: number } | null = null;
  for (const d of out.days) {
    const o = d.best[cabin];
    if (!o?.avios) continue;
    for (const b of backs) {
      if (b.date < o.date) continue;
      const avios = o.avios + b.avios!;
      if (!best || avios < best.avios) best = { out: o, back: b, avios };
    }
  }
  return best;
}

function BaLiveDialog({ target, onClose }: { target: BaLiveTarget; onClose: () => void }) {
  const { t, lang } = useStore();
  const first = monthKey(), last = monthKey(12);
  const clamp = (m: string) => (m < first ? first : m > last ? last : m);
  const initial = clamp(target.month ?? target.date?.slice(0, 7) ?? monthKey(1));
  const [month, setMonth] = useState(initial);
  const [trip, setTrip] = useState<'one' | 'return'>(target.roundTrip || target.returnMonth || target.returnDate ? 'return' : 'one');
  const [retMonth, setRetMonth] = useState(() => {
    const m = clamp(target.returnMonth ?? target.returnDate?.slice(0, 7) ?? initial);
    return m < initial ? initial : m;
  });
  const back = trip === 'return' ? (retMonth < month ? month : retMonth) : null;
  const [cabin, setCabin] = useState<Cabin>(target.cabin ?? 'economy');
  const [day, setDay] = useState<string | null>(null);
  const [retDay, setRetDay] = useState<string | null>(null);
  const [load, setLoad] = useState<Load>({ kind: 'loading', since: Date.now() });
  const [now, setNow] = useState(Date.now());
  const [programme, setProgramme] = useState<LiveProgramme>(target.programme ?? 'ba');
  const status = useBaStatus();
  const ctl = useRef<AbortController | null>(null);
  const who = LIVE_LONG[programme];

  const run = useCallback((refresh = false) => {
    ctl.current?.abort();
    const c = (ctl.current = new AbortController());
    setLoad({ kind: 'loading', since: Date.now() });
    const qs = new URLSearchParams({
      from: target.origin, to: target.destination, month, ...(programme !== 'ba' ? { programme } : {}), ...(back ? { return: back } : {}), ...(refresh ? { refresh: '1' } : {}),
    });
    get<BaTrip>(`/ba/live?${qs}`, c.signal).then(
      (data) => { if (!c.signal.aborted) { setLoad({ kind: 'data', data }); fetchBaStatus(true); } },
      (err) => { if (!c.signal.aborted) { setLoad({ kind: 'error', err: err instanceof ApiFailure ? err : new ApiFailure(0, String(err?.message ?? err)) }); fetchBaStatus(true); } },
    );
  }, [target.origin, target.destination, month, back, programme]);

  useEffect(() => { run(); return () => ctl.current?.abort(); }, [run]);
  const ticking = load.kind === 'loading' || (load.kind === 'error' && !!load.err.retryAfter);
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [ticking]);

  const data = load.kind === 'data' ? load.data : null;
  const inbound = back ? data?.inbound : undefined;
  useEffect(() => { setDay(null); setRetDay(null); }, [month, back, programme]);

  const moveMonth = (n: number) => { const m = shiftMonth(month, n); setMonth(m); if (retMonth < m) setRetMonth(m); };
  const loading = load.kind === 'loading';
  const title = (
    <span className="route-title">
      <Radar size={16} /> {t('ba.title', { p: who })} · <strong>{target.origin}</strong> {back ? '⇄' : '→'} <strong>{target.destination}</strong>
    </span>
  );
  const footer = (
    <>
      <span className="muted small">{t(programme === 'iberia' ? 'ba.priceNoteIb' : 'ba.priceNote')}{back && programme === 'iberia' ? ` ${t('ba.tripNote')}` : ''}</span>
      <div className="spacer" />
      <AirlineBookingLink programme={programme} origin={day ? target.origin : target.destination} destination={day ? target.destination : target.origin} date={day ?? (back ? retDay : null)} />
    </>
  );
  const stepper = (value: string, min: string, set: (n: number) => void, label?: string) => (
    <div className="ba-month">
      {label && <span className="muted small">{label}</span>}
      <button className="icon-btn" disabled={value <= min || loading} onClick={() => set(-1)} aria-label={t('ba.prevMonth')} title={t('ba.monthHint')}><ChevronLeft size={16} /></button>
      <b>{fmtMonth(`${value}-01`, lang)}</b>
      <button className="icon-btn" disabled={value >= last || loading} onClick={() => set(1)} aria-label={t('ba.nextMonth')} title={t('ba.monthHint')}><ChevronRight size={16} /></button>
    </div>
  );
  const count = (c: Cabin) => (data ? (inbound ? `${data.daysWithSeats[c] ?? 0}/${inbound.daysWithSeats[c] ?? 0}` : String(data.daysWithSeats[c] ?? 0)) : null);

  return (
    <Modal open onClose={onClose} wide title={title} footer={footer}>
      <div className="ba-live">
        <div className="ba-toolbar">
          {(programme !== 'ba' || liveLogin(status, 'iberia')?.loggedIn) && (
            <Segmented size="sm" value={programme} onChange={setProgramme}
              items={LIVE_PROGRAMMES.map((p) => ({ value: p, label: LIVE_SHORT[p], title: t('ba.programmeHint', { p: LIVE_LONG[p] }) }))} />
          )}
          <Segmented size="sm" value={trip} onChange={setTrip} items={[
            { value: 'one', label: t('ba.oneWay') }, { value: 'return', label: t('ba.return'), title: t('ba.tripHint') },
          ]} />
          {stepper(month, first, moveMonth, back ? t('ba.outbound') : undefined)}
          {back && stepper(back, month, (n) => setRetMonth(shiftMonth(back, n)), t('ba.inbound'))}
          <Segmented size="sm" value={cabin} onChange={setCabin} items={CABINS.map((c) => ({
            value: c, label: <>{t(`cabin.${c}`)}{data ? <span className="muted"> {count(c)}</span> : null}</>,
            title: data ? (inbound ? t('ba.daysBoth', { out: data.daysWithSeats[c] ?? 0, back: inbound.daysWithSeats[c] ?? 0 }) : t('ba.daysWith', { n: data.daysWithSeats[c] ?? 0, total: daysIn(month) })) : undefined,
          }))} />
          <div className="spacer" />
          {data && <span className="muted small" title={new Date(data.fetchedAt).toLocaleString()}>{data.cached && (!back || inbound?.cached !== false) ? t('ba.cached', { ago: relTime(Date.now() - data.ageSeconds * 1000, lang) }) : t('ba.fresh')}</span>}
          <button className="btn btn-sm" disabled={loading} onClick={() => run(true)} title={t('ba.refreshHint')}><RefreshCw size={14} />{t('ba.refresh')}</button>
        </div>

        {loading && (
          <TravelLoading key={load.since}
            label={t('ba.searching', { p: who, s: Math.max(0, Math.round((now - load.since) / 1000)) })}
            hint={t('ba.searchingHint', { p: who })} />
        )}
        {load.kind === 'error' && <BaError err={load.err} now={now} programme={programme} onRetry={() => run()} onSettings={onClose} />}
        {data && !back && <BaMonth data={data} cabin={cabin} day={day} onDay={setDay} seen={target.seen} programme={programme} />}
        {data && back && (
          <>
            {inbound && programme !== 'ba' && <TripTotal out={data} back={inbound} cabin={cabin} day={day} retDay={retDay} onPick={(o, b) => { setDay(o); setRetDay(b); }} />}
            <h3 className="ba-leg">{t('ba.outbound')} · {target.origin} → {target.destination} · <span className="cap">{fmtMonth(`${month}-01`, lang)}</span></h3>
            <BaMonth data={data} cabin={cabin} day={day} onDay={setDay} seen={target.seen} programme={programme} />
            <h3 className="ba-leg">{t('ba.inbound')} · {target.destination} → {target.origin} · <span className="cap">{fmtMonth(`${back}-01`, lang)}</span></h3>
            {inbound
              ? <BaMonth data={inbound} cabin={cabin} day={retDay} onDay={setRetDay} programme={programme} />
              : data.inboundError && <BaError err={new ApiFailure(HTTP_LIKE[data.inboundError.code] ?? 502, data.inboundError.message, data.inboundError.code, data.inboundError.retryAfter)} now={now} programme={programme} onRetry={() => run()} onSettings={onClose} />}
          </>
        )}
      </div>
    </Modal>
  );
}

/** Only used to rebuild an ApiFailure for a failed return leg (BaError reads the code, not the status). */
const HTTP_LIKE: Record<string, number> = { blocked: 429, busy: 429, timeout: 504 };

function TripTotal({ out, back, cabin, day, retDay, onPick }: { out: BaCalendar; back: BaCalendar; cabin: Cabin; day: string | null; retDay: string | null; onPick: (out: string, back: string) => void }) {
  const { t, lang } = useStore();
  const pair = useMemo(() => cheapestTrip(out, back, cabin), [out, back, cabin]);
  const o = day ? out.days.find((d) => d.date === day)?.best[cabin] : undefined;
  const b = retDay ? back.days.find((d) => d.date === retDay)?.best[cabin] : undefined;
  const cab = t(`cabin.${cabin}`).toLowerCase();
  const isPair = pair && pair.out.date === day && pair.back.date === retDay;
  return (
    <div className="ba-trip">
      {pair ? (
        <span>
          {t('ba.cheapestTrip', { cabin: cab })}: <b className="big-miles">{fmtInt(pair.avios)}</b> Avios
          <span className="muted"> · {t('ba.tripDates', { out: fmtDateLong(pair.out.date, lang), back: fmtDateLong(pair.back.date, lang) })}</span>
          {!isPair && <button className="btn btn-xs btn-ghost" onClick={() => onPick(pair.out.date, pair.back.date)}>{t('ba.useDates')}</button>}
        </span>
      ) : <span className="muted">{t('ba.noTrip', { cabin: cab })}</span>}
      {o?.avios && b?.avios && !isPair && (
        <span className="small">
          {t('ba.yourTrip')}: {fmtInt(o.avios)} + {fmtInt(b.avios)} = <b>{fmtInt(o.avios + b.avios)}</b> Avios
          {retDay! < day! && <span className="warn-text"> · {t('ba.backBeforeOut')}</span>}
        </span>
      )}
    </div>
  );
}

function BaError({ err, now, programme, onRetry, onSettings }: { err: ApiFailure; now: number; programme: LiveProgramme; onRetry: () => void; onSettings?: () => void }) {
  const { t } = useStore();
  const p = { p: LIVE_LONG[programme], s: LIVE_SHORT[programme] };
  const [at] = useState(Date.now());
  const code = err.code ?? 'error';
  const wait = err.retryAfter ? Math.max(0, err.retryAfter - Math.round((now - at) / 1000)) : 0;
  const known = KNOWN_CODES.has(code) ? code : LOGIN_CODES.has(code) ? 'login' : null;
  return (
    <div className={cls('ba-error', WAIT_CODES.has(code) ? 'warn' : 'err')}>
      <div><XCircle size={16} /> <b>{known ? t(`ba.err.${known}` as I18nKey, p) : t('common.error')}</b></div>
      {!known || code === 'wrong_programme' ? <div className="muted small">{err.message}</div> : null}
      {code === 'not_installed' && <BaSetup install programme={programme} />}
      {LOGIN_CODES.has(code) && <BaSetup onSettings={onSettings} programme={programme} />}
      <div className="row-gap">
        <button className="btn btn-sm" disabled={wait > 0} onClick={onRetry}><RefreshCw size={14} />{wait > 0 ? t('ba.retryIn', { s: wait }) : t('common.retry')}</button>
      </div>
    </div>
  );
}

/** Setup steps: install avios-cli, then log in (for BA, with the workaround for avios.com sending Spain to Iberia). */
function BaSetup({ install, onSettings, programme = 'ba' }: { install?: boolean; onSettings?: () => void; programme?: LiveProgramme }) {
  const { t } = useStore();
  return (
    <ol className="ba-steps">
      {install && <li>{t('ba.setupInstall')} <code>pipx install avios-cli</code></li>}
      <li>{t('ba.setupLogin', { p: LIVE_LONG[programme] })} <code>npm run avios-login {programme}</code>{onSettings && <> · <a href="#/settings" onClick={onSettings}>{t('ba.loginInSettings')}</a></>}</li>
      {programme === 'ba' && <li>{t('ba.setupIberia')} <code className="ba-url">{BA_FINDER_URL}</code></li>}
    </ol>
  );
}

/** Heatmap cells for one cabin from each day's cheapest seat (the dialog's full days or the chat card's compact ones). */
function dayCells(days: { date: string; best: BaDay['best'] }[], cabin: Cabin, t: (k: I18nKey, v?: Record<string, string | number>) => string, lang: string): Record<string, DayCell> {
  const out: Record<string, DayCell> = {};
  for (const d of days) {
    const b = d.best[cabin];
    if (!b) continue;
    out[d.date] = {
      value: b.avios ?? 0, label: b.avios ? fmtMiles(b.avios) : `${b.seats}×`,
      title: `${fmtDateLong(d.date, lang)} · ${b.avios ? `${fmtInt(b.avios)} Avios · ` : ''}${seatsText(t, b.seats)} · ${flightNo(b.flight)}${b.peak ? ` · ${t('av.peak')}` : ''}${b.estimate ? ` · ${t('av.estimated')}` : ''}`,
      // BA reports peak per flight (Iberia flights follow Iberia's calendar); mark only the season actually priced.
      dot: b.peak ? 'rgba(11, 14, 23, 0.8)' : undefined,
    };
  }
  return out;
}

function BaMonth({ data, cabin, day, onDay, seen, programme }: { data: BaCalendar; cabin: Cabin; day: string | null; onDay: (d: string | null) => void; seen?: BaLiveTarget['seen']; programme: LiveProgramme }) {
  const { t, lang } = useStore();
  const best = data.best[cabin];
  const cal = useMemo(() => {
    if (programme !== 'ba') return dayCells(data.days, cabin, t, lang);
    return Object.fromEntries(data.days.flatMap((d) => {
      const b = d.best[cabin];
      return b ? [[d.date, { value: 0, label: `${b.seats}×`, title: `${fmtDateLong(d.date, lang)} · ${seatsText(t, b.seats)} · ${flightNo(b.flight)}` }]] : [];
    }));
  }, [data, cabin, lang, t, programme]);
  const sel = day ? data.days.find((d) => d.date === day) : undefined;

  return (
    <section className="ba-month-result">
      <div className="ba-summary ba-month-summary">
        {programme === 'ba' ? <span>{t('ba.liveMonthHint')}</span> : best ? (
          <span>
            {t('ba.best', { cabin: t(`cabin.${cabin}`).toLowerCase() })}: <b className="big-miles">{best.avios ? fmtInt(best.avios) : '—'}</b> Avios
            <span className="muted"> · {fmtDateLong(best.date, lang)} · {flightNo(best.flight)} · {seatsText(t, best.seats)}</span>
          </span>
        ) : <span className="muted">{t('ba.noSeats', { cabin: t(`cabin.${cabin}`).toLowerCase(), p: LIVE_SHORT[programme] })}</span>}
        <span className="muted small">{t('ba.daysWith', { n: data.daysWithSeats[cabin] ?? 0, total: daysIn(data.month) })}</span>
        {seen && <span className="tag muted" title={t('ba.seenHint')}>{t('ba.seen', { miles: fmtMiles(seen.miles), date: fmtDateLong(seen.date, lang) })}</span>}
      </div>

      <div className="ba-month-layout">
        <div className="ba-calendar-panel">
          <CalendarHeatmap data={cal} start={`${data.month}-01`} end={`${data.month}-${String(daysIn(data.month)).padStart(2, '0')}`} selected={day} onPick={onDay} maxMonths={1} showLegend={programme !== 'ba'} />
          {programme !== 'ba' && <div className="ba-legend small"><span className="ba-legend-cell"><span className="ba-dot" /></span>{t('ba.peakDay')}</div>}
        </div>
        <div className="ba-day-panel">
          {sel ? (
            <DayFlights key={`${programme}:${data.origin}:${data.destination}:${sel.date}:${data.fetchedAt}`} data={data} selected={sel} cabin={cabin} programme={programme} />
          ) : <div className="ba-day-placeholder"><Radar size={32} /><p>{t('ba.pickDay')}</p></div>}
        </div>
      </div>
    </section>
  );
}

function DayFlights({ data, selected, cabin, programme }: { data: BaCalendar; selected: BaDay; cabin: Cabin; programme: LiveProgramme }) {
  const { t, lang } = useStore();
  const [result, setResult] = useState<BaDayPrice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const check = useCallback(() => {
    controller.current?.abort();
    const c = (controller.current = new AbortController());
    setBusy(true); setError(null);
    post<BaDayPrice>('/ba/live/price-day', { origin: data.origin, destination: data.destination, date: selected.date }, c.signal).then(
      (r) => { if (!c.signal.aborted) { setResult(r); setBusy(false); refreshBaStatus(); } },
      (e) => { if (!c.signal.aborted) { setError((e as Error).message); setBusy(false); refreshBaStatus(); } },
    );
  }, [data.origin, data.destination, selected.date]);
  useEffect(() => { if (programme === 'ba') check(); }, [check, programme]);
  const journeys = [...(result ? result.day?.journeys ?? [] : selected.journeys)].sort((a, b) => a.segments[0].depart.localeCompare(b.segments[0].depart));
  const dayCabins = CABINS.filter((c) => journeys.some((j) => j.cabins[c]));
  const hasPrices = journeys.some((j) => Object.values(j.cabins).some((c) => c?.liveAvios !== undefined));
  return (
    <div className="ba-day">
      <div className="row-gap">
        <h4>{t('ba.flights', { date: fmtDateLong(selected.date, lang) })}</h4>
        <AirlineBookingLink programme={programme} origin={data.origin} destination={data.destination} date={selected.date} />
        {programme === 'ba' && (error || (result && !hasPrices)) && <button className="btn btn-sm" disabled={busy} onClick={check}><RefreshCw size={14} />{t('common.retry')}</button>}
      </div>
      {programme === 'ba' && busy && <Spinner label={t('ba.pricesLoading')} />}
      {programme === 'ba' && <p className="muted small">{t('ba.pricesHint')}</p>}
      {error && <div className="err-text" role="alert">{t('ba.pricesError', { error })}</div>}
      {result && <p className="muted small">{t(hasPrices ? 'ba.pricesResult' : 'ba.pricesMissing')} · {t(result.cached ? 'ba.cached' : 'ba.searched', { ago: relTime(result.fetchedAt, lang) })}</p>}
      {result && journeys.length === 0 && <div className="hint">{t('ba.noFlightsNow')}</div>}
      {journeys.length > 0 && <div className="table-wrap">
        <table className="table ba-flights">
          <thead><tr>
            <th>{t('ba.flight')}</th><th>{t('ba.times')}</th>
            {dayCabins.map((c) => <th key={c} className={cls('num', c === cabin && 'ba-cur')} style={{ color: CABIN_COLOR[c] }}>{t(`cabin.${c}`)}</th>)}
          </tr></thead>
          <tbody>{journeys.map((j, i) => <JourneyRow key={i} j={j} cabins={dayCabins} cabin={cabin} programme={programme} checked={!!result} liveOnly={programme === 'ba'} />)}</tbody>
        </table>
      </div>}
    </div>
  );
}

function JourneyRow({ j, cabins, cabin, programme, checked = false, liveOnly = false }: { j: BaJourney; cabins: Cabin[]; cabin: Cabin; programme: LiveProgramme; checked?: boolean; liveOnly?: boolean }) {
  const { t } = useStore();
  const s0 = j.segments[0], sN = j.segments[j.segments.length - 1];
  const season = Object.values(j.cabins).find((c) => c?.price?.season)?.price?.season ?? null;
  return (
    <tr>
      <td>
        {j.segments.map((s, i) => (
          <div key={i} className="nowrap">
            <b className="mono">{flightNo(s.flight)}</b> <span className="muted small">{s.from}–{s.to}{s.equipment ? ` · ${s.equipment}` : ''}</span>
            {s.operator && s.operator !== s.carrier && <span className="muted small"> · {t('ba.operatedBy', { c: airlineName(s.operator) })}</span>}
          </div>
        ))}
        <div className="av-badges">
          {j.direct ? <span className="tag tag-xs">{t('common.nonstop')}</span> : <span className="tag tag-xs muted">{j.segments.length - 1} {t(j.segments.length === 2 ? 'common.stop' : 'common.stops')}</span>}
          <SeasonTag season={season} small />
        </div>
      </td>
      <td className="nowrap">
        <span className="mono">{localTime(s0.depart)}–{localTime(sN.arrive)}</span>
        <div className="muted small"><Clock size={11} /> {fmtDuration(j.duration)}</div>
      </td>
      {cabins.map((c) => {
        const seats = j.cabins[c];
        if (!seats) return <td key={c} className="num dim">—</td>;
        return (
          <td key={c} className={cls('num', c === cabin && 'ba-cur')}>
            <b className={cls(seats.voucherOnly && 'dim')}>{seats.liveAvios !== undefined ? fmtInt(seats.liveAvios) : !liveOnly && seats.price ? fmtInt(seats.price.avios) : '—'}</b>
            <div className="muted small">{seatsText(t, seats.seats)}</div>
            {seats.voucherOnly && <span className="tag tag-xs warn" title={t('ba.voucherHint')}>{t('ba.voucher')}</span>}
            {checked && <span className="tag tag-xs muted">{t(seats.liveAvios !== undefined ? 'ba.actualPrice' : 'ba.priceUnavailable')}</span>}
            {!liveOnly && seats.liveAvios === undefined && seats.price?.estimate && <span className="tag tag-xs muted" title={t(programme === 'iberia' ? 'ba.estimateHintIb' : 'ba.estimateHint')}>{t('av.estimated')}</span>}
          </td>
        );
      })}
    </tr>
  );
}

/** The assistant's live BA/Iberia result: month summary and heatmap; a day or the button opens the full live dialog. */
export function BaLiveCard({ widget: w }: { widget: BaLiveWidget }) {
  const { t, lang } = useStore();
  const [cabin, setCabin] = useState<Cabin>(w.cabin);
  const programme: LiveProgramme = w.programme ?? 'ba';
  const own = OWN_CARRIERS[programme];
  const cal = useMemo(() => dayCells(w.days, cabin, t, lang), [w, cabin, lang, t]);
  const best = w.best[cabin];
  // Both cards of a return search open the same round-trip dialog (served from the server cache).
  const open = (date?: string | null) => openBaLive(w.leg === 'return'
    ? { programme, origin: w.destination, destination: w.origin, month: w.outboundMonth ?? w.month, returnMonth: w.month, cabin, ...(w.outboundDate ? { date: w.outboundDate } : {}), ...(date ? { returnDate: date } : {}) }
    : { programme, origin: w.origin, destination: w.destination, month: w.month, cabin, ...(date ? { date } : {}), ...(w.returnMonth ? { returnMonth: w.returnMonth, ...(w.returnDate ? { returnDate: w.returnDate } : {}) } : {}) });
  const side = (code: string, city?: string | null) => (city ? `${city} (${code})` : code);
  const flightCabins = CABINS.filter((c) => w.flights?.some((f) => f.cabins[c]));
  const pair = w.roundTrip?.[cabin];
  return (
    <div className="widget widget-plain ba-card">
      <div className="av-widget-head small">
        <Radar size={14} /> <span className="tag tag-xs" title={t('ba.title', { p: LIVE_LONG[programme] })}>{LIVE_SHORT[programme]}</span>
        {(w.leg === 'return' || w.returnMonth) && <span className="tag tag-xs">{w.leg === 'return' ? t('ba.inbound') : t('ba.outbound')}</span>}
        <b>{side(w.origin, w.originCity)} → {side(w.destination, w.destinationCity)}</b>
        <span className="muted"> · {fmtMonth(`${w.month}-01`, lang)} · <span title={new Date(w.fetchedAt).toLocaleString()}>{t('ba.searched', { ago: relTime(w.fetchedAt, lang) })}</span></span>
      </div>
      <Segmented size="sm" value={cabin} onChange={setCabin} items={CABINS.map((c) => ({
        value: c, label: <>{t(`cabin.${c}`)}<span className="muted"> {w.daysWithSeats[c] ?? 0}</span></>, title: t('ba.daysWith', { n: w.daysWithSeats[c] ?? 0, total: daysIn(w.month) }),
      }))} />
      <div className="ba-summary small">
        {best ? (
          <span>
            {t('ba.best', { cabin: t(`cabin.${cabin}`).toLowerCase() })}: <b className="big-miles">{best.avios ? fmtInt(best.avios) : '—'}</b> Avios
            <span className="muted"> · {fmtDateLong(best.date, lang)} · {flightNo(best.flight)} · {seatsText(t, best.seats)}</span>
          </span>
        ) : <span className="muted">{t('ba.noSeats', { cabin: t(`cabin.${cabin}`).toLowerCase(), p: LIVE_SHORT[programme] })}</span>}
        {w.returnMonth && (pair ? (
          <span>
            {t('ba.cheapestTrip', { cabin: t(`cabin.${cabin}`).toLowerCase() })}: <b>{fmtInt(pair.avios)}</b> Avios
            <span className="muted"> · {t('ba.tripDates', { out: fmtDateLong(pair.out, lang), back: fmtDateLong(pair.back, lang) })}</span>
          </span>
        ) : w.roundTrip && <span className="muted">{t('ba.noTrip', { cabin: t(`cabin.${cabin}`).toLowerCase() })}</span>)}
      </div>
      <CalendarHeatmap data={cal} start={`${w.month}-01`} end={`${w.month}-${String(daysIn(w.month)).padStart(2, '0')}`} selected={w.date ?? null} onPick={(d) => d && open(d)} maxMonths={1} />
      {w.date && w.flights && (
        <div className="ba-day">
          <h4>{t('ba.flights', { date: fmtDateLong(w.date, lang) })}</h4>
          {w.flights.length ? (
            <div className="table-wrap">
              <table className="table ba-flights compact">
                <thead>
                  <tr>
                    <th>{t('ba.flight')}</th><th>{t('ba.times')}</th>
                    {flightCabins.map((c) => <th key={c} className={cls('num', c === cabin && 'ba-cur')} style={{ color: CABIN_COLOR[c] }}>{t(`cabin.${c}`)}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {w.flights.map((f, i) => (
                    <tr key={i}>
                      <td>
                        <b className="mono">{f.flights.map(flightNo).join(' + ')}</b> <span className="muted small">{f.route.join('–')}</span>
                        {f.operators.some((o) => !own.has(o)) && <div className="muted small">{t('ba.operatedBy', { c: f.operators.filter((o) => !own.has(o)).map(airlineName).join(', ') })}</div>}
                      </td>
                      <td className="nowrap">
                        <span className="mono">{localTime(f.depart)}–{localTime(f.arrive)}</span>
                        <div className="muted small"><Clock size={11} /> {fmtDuration(f.duration)}</div>
                      </td>
                      {flightCabins.map((c) => {
                        const s = f.cabins[c];
                        if (!s) return <td key={c} className="num dim">—</td>;
                        return (
                          <td key={c} className={cls('num', c === cabin && 'ba-cur')}>
                            <b className={cls(s.voucherOnly && 'dim')}>{s.avios ? fmtInt(s.avios) : '?'}</b>
                            <div className="muted small">{seatsText(t, s.seats)}</div>
                            {s.voucherOnly && <span className="tag tag-xs warn" title={t('ba.voucherHint')}>{t('ba.voucher')}</span>}
                            {s.estimate && <span className="tag tag-xs muted" title={t(programme === 'iberia' ? 'ba.estimateHintIb' : 'ba.estimateHint')}>{t('av.estimated')}</span>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <div className="hint">{t('ba.noFlightsDay')}</div>}
        </div>
      )}
      <div className="pc-actions">
        <button className="btn btn-xs" title={t('ba.openHint', { p: LIVE_SHORT[programme] })} onClick={() => open(w.date)}><Radar size={13} />{t('ba.open')}</button>
        <AirlineBookingLink programme={programme} origin={w.origin} destination={w.destination} date={w.date} className="btn btn-xs btn-ghost" />
        <span className="muted small">{t(programme === 'iberia' ? 'ba.priceNoteIb' : 'ba.priceNote')}</span>
      </div>
    </div>
  );
}

/** Settings → Live reward seats: BA and Iberia login state, last search, setup steps and a quick live search. */
export function BaLiveSettings() {
  const { t, lang } = useStore();
  const [s, setS] = useState<BaStatus | null | undefined>();
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState<{ origin: string; destination: string; month: string; programme: LiveProgramme }>({ origin: 'LON', destination: 'MAD', month: monthKey(1), programme: 'ba' });
  const check = useCallback(async () => { setBusy(true); setS(await fetchBaStatus(true)); setBusy(false); }, []);
  useEffect(() => {
    void check();
    const read = () => { fetchBaStatus().then(setS); };
    window.addEventListener(BA_STATUS_EVENT, read);
    return () => window.removeEventListener(BA_STATUS_EVENT, read);
  }, [check]);

  if (s === undefined) return <Spinner />;
  if (s === null) return <div className="muted small">{t('common.serverDown', { err: '/api/ba/status' })}</div>;
  const ok = (good: boolean, text: string, key?: string) => <div key={key} className={cls('ba-check', good ? 'ok-text' : 'err-text')}>{good ? <CheckCircle2 size={15} /> : <XCircle size={15} />} {text}</div>;
  const anyReady = LIVE_PROGRAMMES.some((p) => liveReady(s, p));
  const pick = liveLogin(s, q.programme);
  const valid = /^[A-Z]{3}$/.test(q.origin) && /^[A-Z]{3}$/.test(q.destination) && q.origin !== q.destination;
  return (
    <div className="ba-settings">
      <p className="muted small">{t('set.baIntro')}</p>
      {ok(s.installed, s.installed ? t('set.baInstalled', { v: s.version ?? '' }) : t('ba.err.not_installed'))}
      {s.installed && LIVE_PROGRAMMES.map((p) => {
        const l = liveLogin(s, p), name = LIVE_LONG[p];
        return ok(!!l?.loggedIn && !l.expired, l?.loggedIn
          ? (l.expired ? t('set.baExpired', { p: name }) : t('set.baLoggedIn', { p: name, date: l.sessionExpires ? fmtDateLong(l.sessionExpires, lang) : '—' }))
          : t('set.baLoggedOut', { p: name }), p);
      })}
      {LIVE_PROGRAMMES.filter((p) => liveLogin(s, p)?.loginInProgress).map((p) => <div key={p} className="ba-check warn-text"><Clock size={15} /> {t('ba.err.login_in_progress', { p: LIVE_LONG[p] })}</div>)}
      {s.pausedUntil && <div className="ba-check warn-text"><Clock size={15} /> {t('set.baPaused', { ago: relTime(s.pausedUntil, lang) })}</div>}
      {s.lastSearch && <div className="muted small">{t('set.baLast', { route: `${LIVE_SHORT[s.lastSearch.programme ?? 'ba']} ${s.lastSearch.route}`, ago: relTime(s.lastSearch.at, lang), result: s.lastSearch.ok ? 'OK' : s.lastSearch.code ?? 'error' })}</div>}
      {!anyReady && <BaSetup install={!s.installed} />}
      <div className="row-gap ba-try">
        <select className="input" style={{ width: 'auto' }} value={q.programme} aria-label={t('ba.programme')} onChange={(e) => setQ({ ...q, programme: e.target.value as LiveProgramme })}>
          {LIVE_PROGRAMMES.map((p) => <option key={p} value={p}>{LIVE_LONG[p]}</option>)}
        </select>
        <input className="input mono" style={{ width: 70 }} maxLength={3} value={q.origin} aria-label={t('common.from')} onChange={(e) => setQ({ ...q, origin: e.target.value.toUpperCase() })} />
        <span className="arrow">→</span>
        <input className="input mono" style={{ width: 70 }} maxLength={3} value={q.destination} aria-label={t('common.to')} onChange={(e) => setQ({ ...q, destination: e.target.value.toUpperCase() })} />
        <input className="input" type="month" min={monthKey()} max={monthKey(12)} value={q.month} aria-label={t('ba.month')} onChange={(e) => setQ({ ...q, month: e.target.value })} />
        <button className="btn btn-sm" disabled={!liveReady(s, q.programme) || !valid || !!pick?.loginInProgress} title={liveReady(s, q.programme) ? undefined : t('set.baLoggedOut', { p: LIVE_LONG[q.programme] })} onClick={() => openBaLive(q)}><Radar size={14} />{t('set.baTry')}</button>
        <button className="btn btn-sm btn-ghost" disabled={busy} onClick={check}><RefreshCw size={14} className={cls(busy && 'spin')} />{t('set.baCheck')}</button>
      </div>
      <p className="muted small">{t('set.baFinnair')}</p>
      <p className="muted small">{t('set.baRisk')}</p>
    </div>
  );
}

type Note = { kind: 'ok' | 'warn' | 'err'; text: string };
const isLive = (p: string): p is LiveProgramme => (LIVE_PROGRAMMES as string[]).includes(p);

/** Settings → Avios logins: one row per avios-cli programme, logging in through a window or a browser's cookies. */
export function AviosLogins() {
  const { t, lang } = useStore();
  const [acc, setAcc] = useState<AviosAccounts | null | undefined>();
  const [job, setJob] = useState<LoginJob | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [importFor, setImportFor] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  const load = useCallback(async () => {
    try {
      const a = await get<AviosAccounts>('/ba/accounts');
      setAcc(a);
      if (a.login?.state === 'running') setJob(a.login);
    } catch { setAcc(null); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const nameOf = useCallback((p: string) => acc?.accounts.find((a) => a.programme === p)?.name ?? p, [acc]);
  const finished = useCallback((j: LoginJob) => {
    const p = nameOf(j.programme);
    setJob(j);
    if (j.state === 'done') setNote(j.warning ? { kind: 'warn', text: t('acc.warn', { w: j.warning }) } : { kind: 'ok', text: t('acc.done', { p, saved: j.saved ?? '' }) });
    else if (j.state === 'cancelled') setNote({ kind: 'warn', text: t('acc.cancelled', { p }) });
    else setNote({ kind: 'err', text: t('acc.failed', { p, err: j.error?.message ?? j.error?.code ?? '?' }) });
    void load();
    if (isLive(j.programme)) refreshBaStatus();
  }, [load, nameOf, t]);

  const running = job?.state === 'running';
  useEffect(() => {
    if (!running) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(async () => {
      const j = await get<LoginJob | null>('/ba/login').catch(() => undefined);
      if (j === undefined) return;
      if (!j || j.state !== 'running') { if (j) finished(j); else setJob(null); }
    }, 2000);
    return () => { clearInterval(tick); clearInterval(poll); };
  }, [running, finished]);

  const start = async (body: { programme: string; method: 'window' | 'browser'; browser?: string; profile?: string }) => {
    setNote(null);
    try {
      const j = await post<LoginJob>('/ba/login', body);
      setJob(j); setImportFor(null); setNow(Date.now());
      if (isLive(body.programme)) refreshBaStatus();
    } catch (e) { setNote({ kind: 'err', text: (e as Error).message }); }
  };
  const cancel = async () => { await del<LoginJob | null>('/ba/login').catch(() => null); };
  const logout = async (a: AviosAccount) => {
    if (!window.confirm(t('acc.logoutConfirm', { p: a.name }))) return;
    try {
      await del(`/ba/accounts/${a.programme}`);
      setNote({ kind: 'ok', text: t('acc.signedOut', { p: a.name }) });
      void load();
      if (isLive(a.programme)) refreshBaStatus();
    } catch (e) { setNote({ kind: 'err', text: (e as Error).message }); }
  };

  if (acc === undefined) return <Spinner />;
  if (acc === null) return <div className="muted small">{t('common.serverDown', { err: '/api/ba/accounts' })}</div>;
  if (!acc.installed) return <div className="muted small">{t('ba.err.not_installed')} <code>pipx install avios-cli</code></div>;

  return (
    <div className="acc">
      <p className="muted small">{t('acc.intro')}</p>
      {!acc.canOpenWindow && <div className="hint">{t('acc.noWindow', { cmd: 'npm run avios-login <programme>' })}</div>}
      <div className="acc-list">
        {acc.accounts.map((a) => {
          const mine = job?.programme === a.programme && running;
          return (
            <div key={a.programme} className="acc-row">
              <div className="acc-head">
                <div className="acc-name">
                  <b>{a.name}</b>
                  {a.liveSearch && <span className="tag tag-xs ok" title={t('acc.liveHint')}>{t('acc.live')}</span>}
                </div>
                <div className={cls('acc-state small', a.loggedIn ? (a.expired ? 'warn-text' : 'ok-text') : 'muted')}>
                  {a.loggedIn ? (a.expired ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />) : <XCircle size={14} />}
                  {a.loggedIn ? (a.expired ? t('acc.expired') : a.sessionExpires ? t('acc.until', { date: fmtDateLong(a.sessionExpires, lang) }) : t('acc.loggedIn')) : t('acc.out')}
                </div>
                <div className="spacer" />
                <div className="row-gap acc-actions">
                  <button className="btn btn-sm" disabled={running || !acc.canOpenWindow} title={t('acc.loginHint')} onClick={() => start({ programme: a.programme, method: 'window' })}>
                    <LogIn size={14} />{a.loggedIn ? t('acc.relogin') : t('acc.login')}
                  </button>
                  <button className={cls('btn btn-sm btn-ghost', importFor === a.programme && 'active')} disabled={running || a.programme === 'finnair'}
                    title={a.programme === 'finnair' ? t('acc.noFinnairImport') : t('acc.importHint')} onClick={() => setImportFor(importFor === a.programme ? null : a.programme)}>
                    <Download size={14} />{t('acc.import')}
                  </button>
                  {a.loggedIn && <button className="btn btn-sm btn-ghost" disabled={mine} onClick={() => logout(a)}><LogOut size={14} />{t('acc.logout')}</button>}
                </div>
              </div>
              {importFor === a.programme && !running && (
                <ImportPanel account={a} onImport={(browser, profile) => start({ programme: a.programme, method: 'browser', browser, ...(profile ? { profile } : {}) })} onClose={() => setImportFor(null)} />
              )}
              {mine && job && (
                <div className="acc-job">
                  <Spinner size={16} label={job.method === 'window' ? t('acc.windowRunning', { p: a.name }) : t('acc.importRunning', { p: a.name, b: BROWSER_LABEL[job.browser ?? ''] ?? job.browser ?? '' })} />
                  <span className="muted small mono">{Math.max(0, Math.round((now - Date.parse(job.startedAt)) / 1000))} s</span>
                  <div className="spacer" />
                  <button className="btn btn-sm" onClick={cancel}>{t('acc.cancel')}</button>
                  {job.method === 'window' && a.programme === 'ba' && <div className="muted small acc-job-note">{t('acc.baRunning')}</div>}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {note && <div className={cls('acc-note small', note.kind)}>{note.kind === 'ok' ? <CheckCircle2 size={14} /> : note.kind === 'warn' ? <AlertTriangle size={14} /> : <XCircle size={14} />} {note.text}</div>}
    </div>
  );
}

const BROWSER_LABEL: Record<string, string> = { chrome: 'Google Chrome', chromium: 'Chromium', brave: 'Brave', edge: 'Microsoft Edge', firefox: 'Firefox', safari: 'Safari' };
let profilesReq: Promise<BrowserProfiles | null> | null = null;

function ImportPanel({ account, onImport, onClose }: { account: AviosAccount; onImport: (browser: string, profile?: string) => void; onClose: () => void }) {
  const { t } = useStore();
  const [found, setFound] = useState<BrowserProfiles | null | undefined>();
  const [browser, setBrowser] = useState('chrome');
  const [profile, setProfile] = useState('');
  useEffect(() => {
    let live = true;
    (profilesReq ??= get<BrowserProfiles>('/ba/profiles').catch(() => { profilesReq = null; return null; })).then((p) => {
      if (!live) return;
      setFound(p);
      if (p?.browsers.length && !p.browsers.some((b) => b.id === 'chrome')) setBrowser(p.browsers[0].id);
    });
    return () => { live = false; };
  }, []);
  const browsers = found?.browsers.length ? found.browsers : [{ id: 'chrome', name: BROWSER_LABEL.chrome, profiles: [] }];
  const profiles = browsers.find((b) => b.id === browser)?.profiles ?? [];
  return (
    <div className="acc-import">
      <div className="row-gap">
        <label className="small muted">{t('acc.browser')}
          <select className="input input-sm" value={browser} onChange={(e) => { setBrowser(e.target.value); setProfile(''); }}>
            {browsers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
        {profiles.length > 0 && (
          <label className="small muted">{t('acc.profile')}
            <select className="input input-sm" value={profile} onChange={(e) => setProfile(e.target.value)}>
              <option value="">{t('acc.anyProfile')}</option>
              {profiles.map((p) => <option key={p.id} value={p.id}>{p.name === p.id ? p.id : `${p.name} (${p.id})`}</option>)}
            </select>
          </label>
        )}
        {found === undefined && <Spinner size={14} />}
        <button className="btn btn-sm btn-primary" onClick={() => onImport(browser, profile || undefined)}><Download size={14} />{t('acc.importGo')}</button>
        <button className="btn btn-sm btn-ghost" onClick={onClose}>{t('acc.cancel')}</button>
      </div>
      <div className="muted small">{t('acc.importNote', { p: account.name })}</div>
      {account.programme === 'ba' && <div className="muted small">{t('acc.importBaNote')}</div>}
    </div>
  );
}
