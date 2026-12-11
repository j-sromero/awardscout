import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { post } from '../lib/api.ts';
import { useLocalStorage, useStore } from '../lib/store.tsx';
import { CABINS, todayIso, regionLabel } from '../lib/format.ts';
import { mergeLiveRows } from '../lib/liveEnrichment.ts';
import { browseDefaults, browseQueryKey, browseRequests, browseUrlHash, nextBrowseRequest, parseBrowseUrlParams } from '../lib/browseAvailability.ts';
import { AirportInput, codesToTokens, tokensToCodes, type PlaceToken } from './AirportInput.tsx';
import { Field, Spinner, ErrorBox, Empty, MultiSelect, Segmented } from './ui.tsx';
import { BROWSE_PROGRAMS } from '../../../server/reference/browsePrograms.ts';
import { FlightResults } from './FlightResults.tsx';
import { BrowseLoading } from './BrowseLoading.tsx';
import type { Cabin, ExploreQuery, ExploreResult, FlightRow } from '../lib/types.ts';
import { DataAgeField } from './DataAgeField.tsx';

export function BrowseAvailability() {
  const { t, lang, meta, settings, refreshQuota, route, navigate } = useStore();
  const [savedHome] = useLocalStorage<PlaceToken[] | null>('explore.homeAirport', null);
  const home = savedHome?.[0]?.codes[0] ?? settings?.homeAirports?.[0] ?? 'MAD';
  const today = todayIso();
  const defaults = browseDefaults(today, home);
  const initial = parseBrowseUrlParams(route.params, today, home);
  const [source, setSource] = useState(initial.source);
  const [cabin, setCabin] = useState<Cabin>(initial.cabin);
  const [maxDataAgeHours, setMaxDataAgeHours] = useState(initial.maxDataAgeHours);
  const [originRegion, setOriginRegion] = useState(initial.originRegion);
  const [destinationRegion, setDestinationRegion] = useState(initial.destinationRegionMode === 'exclude' ? '' : initial.destinationRegion);
  const [excludedRegions, setExcludedRegions] = useState<string[]>(initial.excludedDestinationRegions
    ?? (initial.destinationRegionMode === 'exclude' && initial.destinationRegion ? initial.destinationRegion.split(',') : []));
  const [destinationRegionMode, setDestinationRegionMode] = useState<'include' | 'exclude'>(initial.destinationRegionMode ?? 'include');
  const [selectedOrigins, setOrigins] = useState<PlaceToken[] | null>(() => (initial.origins ? codesToTokens(initial.origins) : null));
  const origins = selectedOrigins ?? codesToTokens(defaults.origins);
  const [destinations, setDestinations] = useState<PlaceToken[]>(() => codesToTokens(initial.destinations));
  const [startDate, setStartDate] = useState(initial.startDate);
  const [endDate, setEndDate] = useState(initial.endDate);
  const originCodes = tokensToCodes(origins);
  const destinationCodes = tokensToCodes(destinations);
  const originKey = originCodes.join(',');
  const destinationKey = destinationCodes.join(',');
  useEffect(() => {
    const nextHash = browseUrlHash({
      source, cabin, maxDataAgeHours, originRegion, destinationRegion, destinationRegionMode: 'include', excludedDestinationRegions: excludedRegions,
      origins: originCodes, destinations: destinationCodes, startDate, endDate,
    });
    if (route.raw !== nextHash) navigate(`/${nextHash}`, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, cabin, maxDataAgeHours, originRegion, destinationRegion, excludedRegions, originKey, destinationKey, startDate, endDate]);
  const [result, setResult] = useState<ExploreResult | null>(null);
  const [rows, setRows] = useState<FlightRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [pending, setPending] = useState<ExploreQuery[]>([]);
  const [failed, setFailed] = useState<{ query: ExploreQuery; message: string }[]>([]);
  const [progress, setProgress] = useState<{ completed: number; total: number; source: string } | null>(null);
  const active = useRef(false);
  const stop = useRef(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => { stop.current = true; controller.current?.abort(); }, []);
  const query: ExploreQuery = {
    sources: source === 'all' ? defaults.sources : [source], cabin, originRegion: originRegion || undefined,
    destinationRegions: destinationRegion ? destinationRegion.split(',') : [], excludedDestinationRegions: excludedRegions,
    origins: tokensToCodes(origins), destinations: tokensToCodes(destinations), startDate, endDate, maxDataAgeHours, browse: true,
  };
  const changed = result !== null && browseQueryKey(query) !== browseQueryKey(result.query);
  const load = async (kind: 'new' | 'more' | 'retry' = 'new', force = false) => {
    if (active.current) return;
    active.current = true;
    stop.current = false;
    const ctrl = new AbortController();
    controller.current = ctrl;
    const batch = kind === 'new' ? browseRequests(query) : kind === 'more' ? pending : failed.map((f) => f.query);
    const batchQuery = kind === 'new' ? query : result?.query ?? query;
    const remaining: ExploreQuery[] = kind === 'retry' ? [...pending] : [];
    const failures: { query: ExploreQuery; message: string }[] = kind === 'more' ? [...failed] : [];
    let failedThisBatch = 0;
    if (kind === 'new') {
      setRows([]); setResult(null); setPending([]); setFailed([]);
    } else if (kind === 'retry') setFailed([]);
    setBusy(true); setError(null);
    setProgress({ completed: 0, total: batch.length, source: '' });
    try {
      for (let i = 0; i < batch.length; i++) {
        if (stop.current) { remaining.push(...batch.slice(i)); break; }
        const request = force ? { ...batch[i], force: true } : batch[i];
        setProgress({ completed: i, total: batch.length, source: request.sources[0] });
        try {
          const data = await post<ExploreResult>('/explore', request, ctrl.signal);
          if (ctrl.signal.aborted) return;
          const next = nextBrowseRequest(data);
          if (next) remaining.push(next);
          setRows((previous) => mergeLiveRows(previous, data.rows));
          setResult((previous) => ({
            ...data, query: batchQuery,
            meta: { ...data.meta, calls: (previous?.meta.calls ?? 0) + data.meta.calls,
              cached: (previous?.meta.cached ?? 0) + data.meta.cached,
              staleResults: (previous?.meta.staleResults ?? 0) + data.meta.staleResults,
              warnings: [...new Set([...(previous?.meta.warnings ?? []), ...data.meta.warnings])] },
          }));
        } catch (e) {
          if (ctrl.signal.aborted) return;
          const message = (e as Error).message;
          failedThisBatch++;
          failures.push({ query: request, message });
          setFailed([...failures]);
        }
        setProgress({ completed: i + 1, total: batch.length, source: '' });
      }
      setPending(remaining);
      setFailed(failures);
      if (failedThisBatch === batch.length && batch.length) setError(new Error(t('browse.allFailed')));
    } finally {
      active.current = false;
      if (!ctrl.signal.aborted) setBusy(false);
      refreshQuota().catch(() => undefined);
    }
  };

  return <>
    <div className="card search-form">
      <fieldset className="browse-fields" disabled={busy}>
        <div className="browse-grid">
          <Field label={t('common.program')} className="bg-program">
            <select className="input" value={source} onChange={(e) => setSource(e.target.value)}>
              <option value="all">{t('browse.allPrograms', { n: BROWSE_PROGRAMS.length })}</option>
              {BROWSE_PROGRAMS.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
            </select>
          </Field>
          <Field label={t('common.cabin')} className="bg-cabin">
            <select className="input" value={cabin} onChange={(e) => setCabin(e.target.value as Cabin)}>
              {CABINS.map((c) => <option key={c} value={c}>{t(`cabin.${c}`)}</option>)}
            </select>
          </Field>
          <DataAgeField className="bg-age" value={maxDataAgeHours} onChange={setMaxDataAgeHours} />
          <Field label={t('common.start')} className="bg-start"><input className="input" type="date" required value={startDate} min={todayIso()} onChange={(e) => setStartDate(e.target.value)} /></Field>
          <Field label={t('common.end')} className="bg-end"><input className="input" type="date" required value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} /></Field>
          <Field label={t('explore.originRegion')} className="bg-or">
            <select className="input" value={originRegion} onChange={(e) => setOriginRegion(e.target.value)}>
              <option value="">{t('common.any')}</option>
              {meta?.seatsRegions.map((r) => <option key={r} value={r}>{regionLabel(r, lang)}</option>)}
            </select>
          </Field>
          <Field label={<>{t('explore.destRegion')}{(destinationRegion || excludedRegions.length > 0) && <>
            {' · '}{t('browse.include')} {destinationRegion ? destinationRegion.split(',').length : 0}
            {' / '}{t('browse.exclude')} {excludedRegions.length}
          </>}</>} className="bg-dr">
            <MultiSelect
              ariaLabel={t('explore.destRegion')}
              value={destinationRegionMode === 'exclude' ? excludedRegions : destinationRegion ? destinationRegion.split(',') : []}
              onChange={(regions) => destinationRegionMode === 'exclude' ? setExcludedRegions(regions) : setDestinationRegion(regions.join(','))}
              options={(meta?.seatsRegions ?? []).map((r) => ({ value: r, label: regionLabel(r, lang) }))}
              placeholder={t('common.any')}
              header={<div className="browse-region-mode" role="group" aria-label={t('browse.regionMode')}>
                <Segmented value={destinationRegionMode} onChange={setDestinationRegionMode} size="sm"
                  items={[
                    { value: 'exclude', label: `${t('browse.exclude')} (${excludedRegions.length})` },
                    { value: 'include', label: `${t('browse.include')} (${destinationRegion ? destinationRegion.split(',').length : 0})` },
                  ]} />
              </div>}
            />
          </Field>
          <Field label={t('explore.originsOpt')} className="bg-orig"><AirportInput label={t('explore.originsOpt')} value={origins} onChange={setOrigins} /></Field>
          <Field label={t('explore.destsOpt')} className="bg-dest"><AirportInput label={t('explore.destsOpt')} value={destinations} onChange={setDestinations} /></Field>
        </div>
      </fieldset>
      <div className="sf-actions">
        <span className="small muted">{t('browse.cost', { n: query.sources.length })}</span>
        <div className="spacer" />
        <button
          type="button"
          className="btn"
          title={t('browse.forceRecheckHint')}
          disabled={busy || !source || !startDate || !endDate || endDate < startDate}
          onClick={() => load('new', true)}
        >
          <RefreshCw size={14} />{t('browse.forceRecheck')}
        </button>
        <button className="btn btn-primary" disabled={busy || !source || !startDate || !endDate || endDate < startDate} onClick={() => load()}>
          {busy && <Spinner size={16} />}{t('browse.load')}
        </button>
      </div>
      {busy && progress && (
        <BrowseLoading
          completed={progress.completed}
          total={progress.total}
          programCode={progress.source || undefined}
          programName={progress.source ? (BROWSE_PROGRAMS.find((p) => p.code === progress.source)?.name ?? progress.source) : undefined}
          progressLabel={t('browse.progress', { completed: progress.completed, total: progress.total })}
          stopLabel={t('browse.stop')}
          onStop={() => { stop.current = true; }}
        />
      )}
      {!!failed.length && <div className="card pad">
        <details><summary>{t('browse.failures', { n: failed.length })}</summary>
          <ul>{failed.map((f) => <li key={f.query.sources[0]}>{BROWSE_PROGRAMS.find((p) => p.code === f.query.sources[0])?.name}: {f.message}</li>)}</ul>
        </details>
        <button className="btn btn-sm" disabled={busy || changed} onClick={() => load('retry')}>{t('browse.retry')}</button>
      </div>}
    </div>
    {error && <ErrorBox error={error} />}
    {changed && <p className="small warn-text">{t('browse.changed')}</p>}
    {result && <div className="card">
      <FlightResults key={browseQueryKey(result.query)} rows={rows} query={{
        origins: result.query.origins ?? [], destinations: result.query.destinations ?? [],
        sources: result.query.sources, cabins: result.query.cabin ? [result.query.cabin] : [],
        startDate: result.resolved.startDate, endDate: result.resolved.endDate,
      }} warnings={result.meta.warnings} meta={result.meta} total={rows.length} title={t('browse.title')} />
      <div className="sf-actions pad">
        <span className="small muted">{t('browse.loaded', { n: rows.length, calls: result.meta.calls })}</span>
        <div className="spacer" />
        {!!pending.length && <button className="btn" disabled={busy || changed} onClick={() => load('more')}>
          {busy && <Spinner size={16} />}{t('browse.more')} ({pending.length})
        </button>}
      </div>
    </div>}
    {!result && !busy && !error && <Empty title={t('browse.title')}>{t('browse.empty')}</Empty>}
  </>;
}
