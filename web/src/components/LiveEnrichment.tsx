import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Zap } from 'lucide-react';
import { post, ApiFailure } from '../lib/api.ts';
import { useStore } from '../lib/store.tsx';
import { CABIN_COLOR, cls, fmtDay, fmtMiles, programName, programShort } from '../lib/format.ts';
import { liveEnrichmentRestriction } from '../lib/liveEnrichment.ts';
import { ErrorBox, ProgramIcon } from './ui.tsx';
import { BrowseLoading } from './BrowseLoading.tsx';
import type { Cabin, FlightRow, FlightSearchResult } from '../lib/types.ts';
import type { LiveBatchPlan, LiveFilterDiagnostics } from '../../../server/liveEnrichment.ts';

type CheckStatus = 'found' | 'filtered' | 'empty' | 'error';

interface LiveCheckOutcome {
  origin: string;
  destination: string;
  date: string;
  program: string;
  status: CheckStatus;
  matchedRows: number;
  returnedItineraries: number;
  cabins: Partial<Record<Cabin, number>>;
  rejected: Partial<Record<keyof LiveFilterDiagnostics['rejected'], number>>;
  warnings: string[];
  error?: string;
}

export function LiveEnrichment({ result, disabled, onRows }: {
  result: FlightSearchResult; disabled: boolean; onRows: (rows: FlightRow[]) => void;
}) {
  const { t, lang, refreshQuota } = useStore();
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);
  const [completed, setCompleted] = useState(0);
  const [total, setTotal] = useState(0);
  const [currentProgram, setCurrentProgram] = useState<string>();
  const [outcomes, setOutcomes] = useState<LiveCheckOutcome[]>([]);
  const [showDetails, setShowDetails] = useState(false);
  const [selectedProgram, setSelectedProgram] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<CheckStatus | 'all'>('all');
  const [error, setError] = useState<Error | null>(null);
  const [notice, setNotice] = useState<'tooMany' | 'empty' | null>(null);
  const [plannedCount, setPlannedCount] = useState(0);
  const [limit, setLimit] = useState(0);
  const stop = useRef(false), mounted = useRef(true), active = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; stop.current = true; };
  }, []);
  useEffect(() => { if (disabled) stop.current = true; }, [disabled]);
  const restriction = liveEnrichmentRestriction(result.query);

  const run = async () => {
    if (active.current || disabled) return;
    active.current = true; stop.current = false;
    setBusy(true); setRunning(false); setCompleted(0); setTotal(0); setCurrentProgram(undefined);
    setOutcomes([]); setShowDetails(false); setSelectedProgram(null); setStatusFilter('all');
    setError(null); setNotice(null);
    try {
      let plan: LiveBatchPlan;
      do {
        plan = await post<LiveBatchPlan>('/seats/live/plan', {
          query: { ...result.query, startDate: result.resolved.startDate, endDate: result.resolved.endDate },
          trackedOnly: true, directoryBudget: 1,
        });
        if (stop.current || !mounted.current) return;
      } while (plan.directoryMissing > 0);
      setPlannedCount(plan.count);
      setLimit(plan.limit);
      if (plan.count > plan.limit) { setNotice('tooMany'); return; }
      if (plan.count === 0) { setNotice('empty'); return; }
      if (plan.requests.length !== plan.count) throw new Error(t('le.invalidPlan'));
      setRunning(true); setTotal(plan.count);
      for (const target of plan.requests) {
        if (stop.current || !mounted.current) break;
        if (mounted.current) setCurrentProgram(target.program);
        try {
          const response = await post<{ rows: FlightRow[]; warnings: string[]; returnedItineraries: number; diagnostics: LiveFilterDiagnostics }>('/seats/live/enrich', { query: result.query, target });
          if (!mounted.current) break;
          onRows(response.rows);
          const status: CheckStatus = response.rows.length > 0 ? 'found' : response.returnedItineraries > 0 ? 'filtered' : 'empty';
          const warnings = [...new Set(response.warnings.filter(Boolean))];
          setOutcomes((old) => [...old, {
            origin: target.origin, destination: target.destination, date: target.date, program: target.program,
            status, matchedRows: response.rows.length, returnedItineraries: response.returnedItineraries,
            cabins: response.diagnostics.cabins, rejected: response.diagnostics.rejected, warnings,
          }]);
        } catch (e) {
          if (!mounted.current) break;
          const message = e instanceof Error ? e.message : String(e);
          setOutcomes((old) => [...old, {
            origin: target.origin, destination: target.destination, date: target.date, program: target.program,
            status: 'error', matchedRows: 0, returnedItineraries: 0, cabins: {}, rejected: {}, warnings: [], error: message,
          }]);
          if (e instanceof ApiFailure && [401, 409, 429].includes(e.status)) stop.current = true;
        }
        if (mounted.current) setCompleted((n) => n + 1);
      }
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e : new Error(String(e)));
    } finally {
      active.current = false;
      if (mounted.current) { setBusy(false); setRunning(false); }
      try { await refreshQuota(); }
      catch (e) { if (mounted.current) setError(e instanceof Error ? e : new Error(String(e))); }
    }
  };

  const summary = useMemo(() => {
    const counts: Record<CheckStatus, number> = { found: 0, filtered: 0, empty: 0, error: 0 };
    const byProgram = new Map<string, { program: string; total: number; found: number; filtered: number; empty: number; error: number; awards: number }>();
    for (const item of outcomes) {
      counts[item.status]++;
      const entry = byProgram.get(item.program) ?? { program: item.program, total: 0, found: 0, filtered: 0, empty: 0, error: 0, awards: 0 };
      entry.total++;
      entry[item.status]++;
      entry.awards += item.matchedRows;
      byProgram.set(item.program, entry);
    }
    const programs = [...byProgram.values()].sort((a, b) =>
      (b.found - a.found) || (b.total - a.total) || programShort(a.program).localeCompare(programShort(b.program)));
    return { counts, programs };
  }, [outcomes]);

  const visibleOutcomes = useMemo(() => outcomes.filter((item) =>
    (!selectedProgram || item.program === selectedProgram) && (statusFilter === 'all' || item.status === statusFilter)),
  [outcomes, selectedProgram, statusFilter]);

  const shortReason = (reason: keyof LiveFilterDiagnostics['rejected']) => {
    const q = result.query;
    switch (reason) {
      case 'cabin': return t('le.shortReason.cabin');
      case 'seats': return t('le.shortReason.seats', { seats: q.minSeats ?? 1 });
      case 'miles': return t('le.shortReason.miles', { miles: fmtMiles(q.maxMiles) });
      case 'taxes': return t('le.shortReason.taxes', { taxes: q.maxTaxes ?? '' });
      case 'unknownTaxes': return t('le.shortReason.unknownTaxes');
      case 'age': return t('le.shortReason.age', { hours: q.maxDataAgeHours ?? 120 });
      case 'nonstop': return t('le.shortReason.nonstop');
      case 'stops': return t('le.shortReason.stops', { stops: q.maxStops ?? '' });
      case 'duration': return t('le.shortReason.duration', { duration: q.maxDurationHours ?? '' });
      case 'departure': return t('le.shortReason.departure');
      case 'carrier': return t('le.shortReason.carrier');
      default: return t('le.shortReason.other');
    }
  };

  const shortError = (message: string) => {
    if (message.includes('ERROR_LIVE_SEARCH_UNSUPPORTED_ROUTE') || /unsupported/i.test(message)) return t('le.shortError.unsupported');
    if (message.length > 52) return `${message.slice(0, 49)}…`;
    return message;
  };

  return <section className="live-enrichment">
    <div className="le-header">
      <button className="btn btn-sm" disabled={busy || disabled || !!restriction} onClick={() => void run()}><Zap size={14} />{t('le.title')}</button>
      {!busy && completed > 0 && <div className="le-summary-pills" role="status">
        <span className="muted small">{t('le.completed', { n: completed })}</span>
        {summary.counts.found > 0 && <span className="le-pill le-pill-ok"><CheckCircle2 size={12} />{t('le.summaryFound', { n: summary.counts.found })}</span>}
        {summary.counts.filtered > 0 && <span className="le-pill">{t('le.summaryFiltered', { n: summary.counts.filtered })}</span>}
        {summary.counts.empty > 0 && <span className="le-pill le-pill-muted">{t('le.summaryEmpty', { n: summary.counts.empty })}</span>}
        {summary.counts.error > 0 && <span className="le-pill le-pill-warn"><AlertTriangle size={12} />{t(summary.counts.error === 1 ? 'le.summaryErrorOne' : 'le.summaryError', { n: summary.counts.error })}</span>}
        {outcomes.length > 0 && <button type="button" className="btn btn-sm btn-ghost le-details-btn"
          aria-expanded={showDetails} onClick={() => setShowDetails((open) => !open)}>
          {t(showDetails ? 'le.hideDetails' : 'le.showDetails')}
          {showDetails ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </button>}
      </div>}
    </div>
    {restriction ? <p className="muted small">{t(`le.${restriction}`)}</p> : <>
      {notice === 'tooMany' && <p className="warn-text" role="status">{t('le.tooManyCount', { count: plannedCount, limit })}</p>}
      {notice === 'empty' && <p className="muted small" role="status">{t('le.noTrackedChecks')}</p>}
      {busy && <BrowseLoading completed={completed} total={running ? total : undefined}
        progressLabel={running ? t('le.progress', { n: completed, total }) : t('le.preparing')}
        programCode={running ? currentProgram : undefined}
        programName={running && currentProgram ? programShort(currentProgram) : undefined}
        stopLabel={running ? t('le.stop') : t('le.stopPreparing')}
        onStop={() => { stop.current = true; }} />}
    </>}
    {error && <ErrorBox error={error} />}
    {!busy && summary.programs.length > 0 && (
      <div className="le-programs" aria-label={t('le.programsLabel')}>
        {summary.programs.map((p) => {
          const activeProg = selectedProgram === p.program && showDetails;
          const title = `${programName(p.program)}: ${t('le.summaryFound', { n: p.found })}, ${t('le.summaryFiltered', { n: p.filtered })}, ${t('le.summaryEmpty', { n: p.empty })}${p.error ? `, ${t('le.summaryError', { n: p.error })}` : ''}`;
          return <button key={p.program} type="button" title={title}
            className={cls('le-prog-chip', p.found > 0 && 'has-found', p.found === 0 && p.error > 0 && 'has-error', activeProg && 'active')}
            aria-pressed={activeProg}
            onClick={() => {
              if (activeProg) { setSelectedProgram(null); }
              else { setSelectedProgram(p.program); setShowDetails(true); }
            }}>
            <ProgramIcon code={p.program} />
            <span className="le-prog-name">{programShort(p.program)}</span>
            <span className={cls('le-prog-stat', p.found > 0 ? 'ok' : p.error > 0 ? 'warn' : 'muted')}>
              {p.found > 0 ? `${p.found}/${p.total}` : p.error > 0 ? `${p.error}!` : `0/${p.total}`}
            </span>
          </button>;
        })}
      </div>
    )}
    {!busy && showDetails && outcomes.length > 0 && (
      <div className="le-details">
        <div className="le-filters">
          {(['all', 'found', 'filtered', 'empty', 'error'] as const).map((status) => {
            const count = status === 'all' ? outcomes.length : summary.counts[status];
            if (status !== 'all' && count === 0) return null;
            return <button key={status} type="button"
              className={cls('le-filter-btn', statusFilter === status && 'active')}
              onClick={() => setStatusFilter(status)}>
              {t(`le.filter.${status}`)} <span className="mono">{count}</span>
            </button>;
          })}
          {selectedProgram && <button type="button" className="le-filter-clear" onClick={() => setSelectedProgram(null)}>
            {programShort(selectedProgram)} ×
          </button>}
        </div>
        <div className="le-list">
          {visibleOutcomes.map((item, i) => (
            <div className={cls('le-item', `le-item-${item.status}`)} key={`${item.program}-${item.origin}-${item.destination}-${item.date}-${i}`}>
              <div className="le-item-left">
                <ProgramIcon code={item.program} />
                <span className="le-item-prog">{programShort(item.program)}</span>
                <span className="le-item-route mono">{item.origin}<span className="arrow">→</span>{item.destination}</span>
                <span className="muted small">{fmtDay(item.date, lang)}</span>
              </div>
              <div className="le-item-right">
                {item.status === 'found' && <span className="le-pill le-pill-ok">{t('le.rowFound', { n: item.matchedRows })}</span>}
                {item.status === 'filtered' && <>
                  <span className="le-cabins">
                    {(Object.entries(item.cabins) as [Cabin, number][]).map(([cabin, count]) => (
                      <span key={cabin} className="le-cabin-pill" style={{ '--c': CABIN_COLOR[cabin] } as CSSProperties}>
                        {count} {t(`cabin.${cabin}`)}
                      </span>
                    ))}
                  </span>
                  {(Object.keys(item.rejected) as (keyof LiveFilterDiagnostics['rejected'])[]).slice(0, 2).map((reason) => (
                    <span key={reason} className="le-reason-pill">{shortReason(reason)}</span>
                  ))}
                </>}
                {item.status === 'empty' && <span className="le-pill le-pill-muted">{t('le.rowEmpty')}</span>}
                {item.status === 'error' && <span className="le-pill le-pill-warn" title={item.error}>{shortError(item.error ?? '')}</span>}
                {item.warnings.length > 0 && <span className="le-warn-icon" title={item.warnings.join('\n')} aria-label={item.warnings.join('; ')}>
                  <AlertTriangle size={13} />
                </span>}
              </div>
            </div>
          ))}
        </div>
      </div>
    )}
  </section>;
}
