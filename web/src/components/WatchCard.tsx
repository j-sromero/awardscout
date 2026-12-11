import { useEffect, useRef, useState } from 'react';
import { Play, Pause, Trash2, RefreshCw, Plane, BedDouble, AlertTriangle, ChevronDown, ChevronRight, Pencil, Clock, History, CalendarClock, Sparkles, ExternalLink, Square, X } from 'lucide-react';
import { post, patch, del } from '../lib/api.ts';
import { useStore } from '../lib/store.tsx';
import { fmtMiles, fmtDate, fmtUsd, relTime, cls, fmtInt, fmtBytes, programShort } from '../lib/format.ts';
import { Spinner, CabinBadge, ProgramBadge, Toggle } from './ui.tsx';
import type { Watch, WatchMatch, QuotaState, Cabin } from '../lib/types.ts';
import type { WatchLiveSummary } from '../../../server/watcher.ts';
import { quotaUsage } from '../../../server/quotaUsage.ts';
import { summarizeAirports } from '../../../server/reference/places.ts';
import { WatchDialog } from './WatchDialog.tsx';

function formatRoute(route: string): string {
  return route.replace(/^([A-Z]{3})\s*[-→]\s*([A-Z]{3})$/, '$1 → $2');
}

function bestRouteLabel(best: NonNullable<Watch['best']>, isFlight: boolean): string | null {
  if (best.origin && best.destination) return `${best.origin} → ${best.destination}`;
  if (!best.name) return null;
  if (isFlight) {
    const m = best.name.match(/^([A-Z]{3})\s*[-→]\s*([A-Z]{3})\b/);
    if (m) return `${m[1]} → ${m[2]}`;
  }
  return best.name;
}

function isAutoFlightName(name: string, origins: string[]): boolean {
  const first = origins[0]?.toUpperCase();
  if (!first) return false;
  return name.toUpperCase().startsWith(`${first}`) && name.includes('→');
}

export function WatchCard({ watch, description, onChange, actions = true }: { watch: Watch; description?: string; onChange?: () => void; actions?: boolean }) {
  const { t, lang, toast, refreshQuota } = useStore();
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [nonstopOnly, setNonstopOnly] = useState(false);
  const [editing, setEditing] = useState(false);
  const [dismissedLiveRun, setDismissedLiveRun] = useState<number | null | undefined>(undefined);
  const [liveProgress, setLiveProgress] = useState<{ completed: number; total: number } | null>(null);
  const [liveStopping, setLiveStopping] = useState(false);
  const liveAbort = useRef<AbortController | null>(null);
  useEffect(() => () => liveAbort.current?.abort(), []);
  const stopLive = async () => {
    setLiveStopping(true);
    try { await post(`/watches/${watch.id}/live/stop`); } catch (e) { setLiveStopping(false); toast((e as Error).message, 'error'); }
  };
  const isFlight = watch.spec.kind === 'flight';
  const liveEnabled = watch.spec.kind === 'flight' && !!watch.spec.liveEnrichment;
  useEffect(() => {
    if (busy !== 'run' || !liveEnabled) return;
    const es = new EventSource('/api/events');
    es.addEventListener('watch-live', (e) => {
      const data = JSON.parse((e as MessageEvent).data) as { watchId: string; completed: number; total: number };
      if (data.watchId === watch.id) setLiveProgress({ completed: data.completed, total: data.total });
    });
    return () => es.close();
  }, [busy, liveEnabled, watch.id]);
  const liveMessage = (r: { live?: WatchLiveSummary; liveError?: string }) => {
    if (r.liveError) return t('watch.live.failed', { err: r.liveError });
    const l = r.live;
    if (!l) return '';
    if (l.notice === 'tooMany') return t('watch.live.tooMany', { n: l.planned, limit: l.limit });
    if (l.notice === 'empty') return t('watch.live.empty');
    const unsuccessful = l.errors + l.planned - l.completed;
    return t(l.betterFlights ? 'watch.live.better' : 'watch.live.noBetter', { n: l.betterFlights })
      + (unsuccessful ? ` ${t('watch.live.unsuccessful', { n: unsuccessful, total: l.planned })}` : '');
  };
  const runNow = () => run('run', async () => {
    const controller = new AbortController();
    liveAbort.current = controller;
    setLiveProgress(null);
    try {
      const r = await post<{ newMatches: WatchMatch[]; skipped?: string; live?: WatchLiveSummary; liveError?: string }>(`/watches/${watch.id}/run`, {}, controller.signal);
      if (r.skipped) toast(r.skipped, 'info');
      else if (r.live || r.liveError) {
        const problem = r.liveError || r.live?.notice === 'tooMany' || (r.live?.errors ?? 0) > 0;
        toast(`${t(r.newMatches.length === 1 ? 'watch.newMatch' : 'watch.newMatches', { n: r.newMatches.length })} · ${liveMessage(r)}`, problem ? 'info' : 'success');
      } else {
        toast(t(r.newMatches.length === 1 ? 'watch.newMatch' : 'watch.newMatches', { n: r.newMatches.length }), 'success');
      }
    } finally {
      liveAbort.current = null;
      setLiveProgress(null);
      setLiveStopping(false);
      refreshQuota().catch(() => undefined);
    }
  });
  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    try { await fn(); onChange?.(); } catch (e) { toast((e as Error).message, 'error'); } finally { setBusy(null); }
  };
  const iv = watch.intervalMinutes < 60 ? `${watch.intervalMinutes}${t('watch.minutes')}` : `${+(watch.intervalMinutes / 60).toFixed(1)}${t('watch.hours')}`;
  const matches = watch.lastMatches ?? [];
  const nonstopCount = isFlight ? matches.filter((m) => m.nonstopAtFare).length : 0;
  const canFilterNonstop = nonstopCount > 0 && nonstopCount < matches.length;
  const visibleMatches = nonstopOnly && canFilterNonstop ? matches.filter((m) => m.nonstopAtFare) : matches;
  const bestRoute = watch.best ? bestRouteLabel(watch.best, isFlight) : null;

  const flightSpec = watch.spec.kind === 'flight' ? watch.spec : null;
  const originGroup = flightSpec ? summarizeAirports(flightSpec.query.origins) : null;
  const destGroup = flightSpec ? summarizeAirports(flightSpec.query.destinations) : null;
  const autoName = flightSpec ? isAutoFlightName(watch.name, flightSpec.query.origins) : false;
  const flightCriteria: string[] = [];
  if (flightSpec) {
    const q = flightSpec.query;
    if (!autoName && originGroup && destGroup) flightCriteria.push(`${originGroup.label} → ${destGroup.label}`);
    if (q.startDate) flightCriteria.push(q.endDate && q.endDate !== q.startDate ? `${q.startDate} – ${q.endDate}` : q.startDate);
    if (q.maxMiles) flightCriteria.push(`≤ ${fmtMiles(q.maxMiles)}`);
    if (q.directOnly) flightCriteria.push(t('common.nonstop'));
    if (q.sources?.length) flightCriteria.push(q.sources.map(programShort).join('/'));
    if (q.minSeats && q.minSeats > 1) flightCriteria.push(`${q.minSeats} ${t('common.seats').toLowerCase()}`);
    if (flightSpec.rules?.maxPurchaseUsd) flightCriteria.push(`≤ ${fmtUsd(flightSpec.rules.maxPurchaseUsd)} ${t('watch.estimatedCost')}`);
    if (flightSpec.rules?.notifyMode === 'best') flightCriteria.push(t('watch.bestOnly'));
  }
  const showHotelDesc = !isFlight && !!description && description.trim() !== watch.name.trim();

  return (
    <div className={cls('watch-card', !watch.active && 'paused', watch.lastError && 'errored')}>
      <div className="wc-head">
        <span className="wc-icon">{isFlight ? <Plane size={17} /> : <BedDouble size={17} />}</span>
        <div className="wc-title">
          <div className="wc-name">
            {flightSpec && autoName && originGroup && destGroup ? (
              <span className="wc-name-route mono">
                <span title={originGroup.title}>{originGroup.label}</span>
                <span className="wc-arrow">→</span>
                <span title={destGroup.title}>{destGroup.label}</span>
              </span>
            ) : (
              <span>{watch.name}</span>
            )}
            {flightSpec?.query.cabins?.length ? (
              <span className="wc-name-cabins">
                {flightSpec.query.cabins.map((c) => <CabinBadge key={c} cabin={c} short />)}
              </span>
            ) : null}
          </div>
          {flightSpec && flightCriteria.length > 0 && <div className="wc-desc muted small">{flightCriteria.join(' · ')}</div>}
          {showHotelDesc && <div className="wc-desc muted small">{description}</div>}
          <div className="wc-stats">
            <span className="wc-stat"><Clock size={12} />{iv}</span>
            <span className="wc-stat"><History size={12} />{t('watch.lastRun')}: {watch.lastRunAt ? relTime(watch.lastRunAt, lang) : t('watch.never')}</span>
            {watch.active && watch.nextRunAt && <span className="wc-stat"><CalendarClock size={12} />{t('watch.nextRun')}: {relTime(watch.nextRunAt, lang)}</span>}
            <span className="wc-stat"><b>{watch.matchCount}</b> {t(watch.matchCount === 1 ? 'watch.match' : 'watch.matches')}</span>
            {nonstopCount > 0 && <span className="wc-stat wc-stat-ok"><b>{nonstopCount}</b> {t('common.nonstop').toLowerCase()}</span>}
          </div>
        </div>
        <span className={cls('wc-status', watch.active ? 'active' : 'paused')}>
          <span className="wc-status-dot" />
          {watch.active ? t('watch.active') : t('watch.paused')}
        </span>
      </div>

      {watch.best && (
        <div className="wc-best">
          <div className="wc-best-main">
            <span className="wc-best-eyebrow"><Sparkles size={11} />{t('watch.best')}</span>
            {bestRoute && <span className={cls('wc-best-route', isFlight && 'mono')}>{bestRoute}</span>}
            <WatchNonstop match={watch.best} />
            {watch.best.cabin && <CabinBadge cabin={watch.best.cabin as Cabin} short />}
            {watch.best.source && <ProgramBadge code={watch.best.source} />}
            {watch.best.date && <span className="wc-best-date">{fmtDate(watch.best.date, lang)}</span>}
          </div>
          <div className="wc-best-price">
            <span className="miles">{fmtMiles(watch.best.miles)}</span>
            <div className="wc-best-sub">
              {watch.best.taxesUsd ? <span className="muted">+{fmtUsd(watch.best.taxesUsd)}</span> : null}
              {watch.best.totalUsd !== undefined && <span className="wc-best-est">{fmtUsd(watch.best.totalUsd)} {t('watch.estimatedCost')}</span>}
            </div>
          </div>
        </div>
      )}

      {watch.lastError && <div className="wc-error"><AlertTriangle size={13} /> {watch.lastError}</div>}
      {watch.lastLive && !watch.lastError && dismissedLiveRun !== watch.lastRunAt && (
        <div className="watch-summary wc-live-summary" role="status">
          <button type="button" className="btn btn-xs btn-ghost wc-live-close" aria-label={t('common.close')}
            title={t('common.close')} onClick={() => setDismissedLiveRun(watch.lastRunAt)}><X size={14} /></button>
          {liveMessage({ live: watch.lastLive })}
          {watch.lastLive.lastError && <details>
            <summary>{t('common.details')}</summary>
            <span className="muted">{watch.lastLive.lastError}</span>
          </details>}
        </div>
      )}

      {matches.length > 0 && (
        <div className="wc-matches">
          <div className="wc-matches-bar">
            <button type="button" className="wc-matches-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              <span><b>{matches.length}</b> {t(matches.length === 1 ? 'watch.match' : 'watch.matches')}</span>
              {nonstopCount > 0 && !open && <span className="duration-nonstop watch-nonstop">{nonstopCount} {t('common.nonstop')}</span>}
            </button>
            {open && canFilterNonstop && (
              <div className="segmented segmented-sm wc-matches-filter">
                <button type="button" className={cls(!nonstopOnly && 'active')} onClick={() => setNonstopOnly(false)}>
                  {t('common.all')} ({matches.length})
                </button>
                <button type="button" className={cls(nonstopOnly && 'active')} onClick={() => setNonstopOnly(true)}>
                  {t('common.nonstop')} ({nonstopCount})
                </button>
              </div>
            )}
          </div>
          {open && <MatchList matches={visibleMatches} isFlight={isFlight} />}
        </div>
      )}

      {actions && (
        <div className="wc-actions">
          {busy === 'run' && liveEnabled ? (
            <>
              <span className="wc-live-progress small muted" role="status">
                <Spinner size={12} />{liveProgress ? t('watch.live.progress', { done: liveProgress.completed, total: liveProgress.total }) : t('watch.live.planning')}
              </span>
              <button className="btn btn-sm btn-ghost" disabled={liveStopping} onClick={() => void stopLive()}>{liveStopping ? <Spinner size={12} /> : <Square size={12} />}{t('watch.live.stop')}</button>
            </>
          ) : (
            <button className="btn btn-sm" disabled={!!busy} onClick={() => void runNow()}>
              {busy === 'run' ? <Spinner size={12} /> : <RefreshCw size={12} />}{t('common.run')}
            </button>
          )}
          {flightSpec && (
            <Toggle className="wc-live-toggle" checked={liveEnabled} disabled={!!busy} title={t('watch.live.hint')} label={t('watch.live.include')}
              onChange={(liveEnrichment) => void run('liveToggle', () => patch(`/watches/${watch.id}`, { spec: { ...flightSpec, liveEnrichment } }))} />
          )}
          {isFlight && <button className="btn btn-sm btn-ghost" disabled={!!busy} onClick={() => setEditing(true)}><Pencil size={12} />{t('common.edit')}</button>}
          <button className="btn btn-sm btn-ghost" disabled={!!busy} onClick={() => run('toggle', () => patch(`/watches/${watch.id}`, { active: !watch.active }))}>
            {watch.active ? <Pause size={12} /> : <Play size={12} />}{watch.active ? t('watch.pause') : t('watch.resume')}
          </button>
          <button className="btn btn-sm btn-ghost danger wc-delete" disabled={!!busy} onClick={() => confirm(t('watch.deleteConfirm')) && run('del', () => del(`/watches/${watch.id}`))}><Trash2 size={12} />{t('common.delete')}</button>
        </div>
      )}
      {editing && watch.spec.kind === 'flight' && <WatchDialog watch={watch} draft={{ kind: 'flight', query: watch.spec.query, name: watch.name }}
        onClose={() => setEditing(false)} onCreated={() => onChange?.()} />}
    </div>
  );
}

export function MatchList({ matches, isFlight = true }: { matches: WatchMatch[]; isFlight?: boolean }) {
  const { lang, t } = useStore();
  return (
    <div className="match-table">
      <div className="match-head">
        <span>{t('common.route')}</span>
        <span>{t('common.date')}</span>
        <span>{t('common.program')}</span>
        <span className="hide-sm">{t('common.seats')}</span>
        <span className="match-head-price">{t('common.miles')}</span>
      </div>
      <ul className="match-list">
        {matches.map((m) => (
          <li key={m.key} className="match-row">
            <span className="watch-match-route">
              <span className={cls('wc-route-code', isFlight && 'mono')}>{m.route ? formatRoute(m.route) : m.title}</span>
              <WatchNonstop match={m} />
            </span>
            <span className="small muted nowrap">{m.date ? fmtDate(m.date, lang) : '—'}</span>
            <span className="watch-match-program">
              {m.cabin && <CabinBadge cabin={m.cabin as Cabin} short />}
              {m.source && <ProgramBadge code={m.source} />}
            </span>
            <span className="watch-match-seats hide-sm">
              {m.unknownSeats ? <span className="small warn-text">{t('watch.unknownSeats')}</span>
                : m.seats !== undefined ? <span className="small muted">{m.seats} {t(m.seats === 1 ? 'common.seat' : 'common.seats').toLowerCase()}</span>
                : <span className="small muted">—</span>}
            </span>
            <span className="watch-match-price">
              <span className="watch-match-miles">
                <span className="miles">{fmtMiles(m.miles)}</span>
                {m.taxesUsd !== undefined && <span className="small muted">+{fmtUsd(m.taxesUsd)}</span>}
                {m.url && <a href={m.url} target="_blank" rel="noopener noreferrer" className="watch-match-link" aria-label="Open"><ExternalLink size={12} /></a>}
              </span>
              {(m.totalUsd !== undefined || m.unknownCost || m.existingAvios !== undefined) && (
                <span className="watch-match-cost">
                  {m.totalUsd !== undefined && <span className="small">{fmtUsd(m.totalUsd)} {t('watch.estimatedCost')}</span>}
                  {m.unknownCost && <span className="small warn-text">{t('watch.unknownCost')}</span>}
                  {m.existingAvios !== undefined && <span className="small muted">· {t('cash.shortBoost', { amount: fmtInt(m.existingAvios) })}</span>}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function WatchNonstop({ match }: { match: Pick<WatchMatch, 'nonstopAtFare'> }) {
  const { t } = useStore();
  if (!match.nonstopAtFare) return null;
  return <span className="duration-nonstop watch-nonstop" title={t('watch.nonstopAtFare')}>{t('common.nonstop')}</span>;
}

export function QuotaBars({ seats, rooms, cache }: { seats: QuotaState | null; rooms?: QuotaState | null; cache?: { entries: number; bytes: number } }) {
  const { t, lang } = useStore();
  const bar = (label: string, q: QuotaState | null | undefined) => {
    if (!q) return null;
    const usage = quotaUsage(q);
    return (
      <div className="quota-row">
        <div className="quota-label"><span>{label}</span><span><b>{usage ? fmtInt(usage.used) : '—'}</b> / {q.limit != null && Number.isFinite(q.limit) && q.limit > 0 ? fmtInt(q.limit) : '—'}</span></div>
        <div className="quota-bar"><div className={cls('quota-fill', usage && (usage.percent > 85 ? 'low' : usage.percent > 60 ? 'mid' : 'ok'))} style={{ width: `${usage?.percent ?? 0}%` }} /></div>
        <div className="quota-sub muted small">
          {q.callsToday} {t('header.callsToday')} · {q.cacheHitsToday} {t('header.cacheHits')}{q.resetAt ? ` · ${t('header.resets')} ${relTime(q.resetAt, lang)}` : ''}
        </div>
      </div>
    );
  };
  return (
    <div className="quota-bars">
      {bar(t('header.quota'), seats)}
      {bar(t('header.rooms'), rooms)}
      {cache && <div className="muted small">{t('ins.cache')}: {fmtInt(cache.entries)} {t('ins.entries')} · {fmtBytes(cache.bytes)}</div>}
    </div>
  );
}
