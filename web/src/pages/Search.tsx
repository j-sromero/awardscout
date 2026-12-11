import { useEffect, useRef, useState } from 'react';
import { Search as SearchIcon, ArrowLeftRight, ArrowRight, SlidersHorizontal, Wand2, Plane, RotateCcw, CircleHelp } from 'lucide-react';
import { post } from '../lib/api.ts';
import { useStore, useLocalStorage, useAirports, type AirportLite } from '../lib/store.tsx';
import { CABINS, CABIN_COLOR, addDaysIso, todayIso, weekdayShort, fmtDate, cls } from '../lib/format.ts';
import { AirportInput, codesToTokens, tokensToCodes, type PlaceToken } from '../components/AirportInput.tsx';
import { encodeQuery, FlightResults } from '../components/FlightResults.tsx';
import { LiveEnrichment } from '../components/LiveEnrichment.tsx';
import { mergeLiveRows } from '../lib/liveEnrichment.ts';
import { HubAlternatives } from '../components/HubAlternatives.tsx';
import { BrowseAvailability } from '../components/BrowseAvailability.tsx';
import { LuckyDeals } from '../components/LuckyDeals.tsx';
import { DataAgeField } from '../components/DataAgeField.tsx';
import { Field, NumberInput, PillSelect, MultiSelect, Toggle, Segmented, Spinner, ErrorBox, Empty, useProgramOptions } from '../components/ui.tsx';
import type { Cabin, FlightQuery, FlightSearchResult, Place } from '../lib/types.ts';

interface Form {
  origins: PlaceToken[]; destinations: PlaceToken[]; startDate: string; endDate: string; roundTrip: boolean; retStart: string; retEnd: string;
  minNights?: number; maxNights?: number; cabins: Cabin[]; sources: string[]; excludeSources: string[]; banks: string[]; carriers: string; aircraft: string;
  directOnly: boolean; minSeats?: number; maxMiles?: number; maxTaxes?: number; maxStops?: number; maxDurationHours?: number; departAfter?: number;
  departBefore?: number; weekdays: number[]; includeTrips: boolean; durationDefaultVersion?: 1; maxDataAgeHours?: number;
}

const blank = (): Form => {
  const s = addDaysIso(todayIso(), 1);
  return {
    origins: [], destinations: [], startDate: s, endDate: addDaysIso(s, 60), roundTrip: false, retStart: '', retEnd: '', cabins: [], sources: [], excludeSources: [],
    banks: [], carriers: '', aircraft: '', directOnly: false, weekdays: [], includeTrips: true, durationDefaultVersion: 1, maxDataAgeHours: 120,
  };
};

const toTokens = (ps: Place[]): PlaceToken[] => ps.map((p) => ({ label: p.kind === 'airport' ? p.key : p.label, codes: p.airports, kind: p.kind }));
/** "Madrid (MAD) → Tokyo (HND, NRT)": single-airport chips are grouped by their city. */
const tokensTitle = (ts: PlaceToken[], airports: Map<string, AirportLite> | null) => {
  const parts: { city?: string; label: string; codes: string[] }[] = [];
  for (const x of ts) {
    const city = x.kind === 'airport' && x.codes.length === 1 ? (airports?.get(x.codes[0])?.metro ?? airports?.get(x.codes[0])?.city) : undefined;
    const same = city ? parts.find((p) => p.city === city) : undefined;
    if (same) same.codes.push(x.codes[0]);
    else parts.push({ city, label: x.label, codes: city ? [x.codes[0]] : [] });
  }
  return parts.map((p) => (p.city ? `${p.city} (${p.codes.join(', ')})` : p.label)).join(', ');
};
const csv = (s: string) => s.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);

export function formToQuery(f: Form): FlightQuery {
  return {
    origins: tokensToCodes(f.origins), destinations: tokensToCodes(f.destinations), startDate: f.startDate || undefined, endDate: f.endDate || undefined,
    cabins: f.cabins.length ? f.cabins : undefined, sources: f.sources.length ? f.sources : undefined, excludeSources: f.excludeSources.length ? f.excludeSources : undefined,
    banks: f.banks?.length ? f.banks : undefined, carriers: f.carriers ? csv(f.carriers).map((c) => c.toUpperCase()) : undefined, aircraft: f.aircraft ? csv(f.aircraft) : undefined,
    directOnly: f.directOnly || undefined, minSeats: f.minSeats, maxMiles: f.maxMiles, maxTaxes: f.maxTaxes, maxStops: f.maxStops, maxDurationHours: f.maxDurationHours,
    maxDataAgeHours: f.maxDataAgeHours ?? 120,
    departAfter: f.departAfter, departBefore: f.departBefore, weekdays: f.weekdays.length ? f.weekdays : undefined, includeTrips: f.includeTrips || f.roundTrip,
    roundTrip: f.roundTrip ? { startDate: f.retStart || undefined, endDate: f.retEnd || undefined, minNights: f.minNights, maxNights: f.maxNights } : null,
  };
}

function queryToForm(q: FlightQuery): Form {
  const b = blank();
  return {
    ...b, origins: codesToTokens(q.origins), destinations: codesToTokens(q.destinations), startDate: q.startDate ?? b.startDate, endDate: q.endDate ?? b.endDate,
    roundTrip: !!q.roundTrip, retStart: q.roundTrip?.startDate ?? '', retEnd: q.roundTrip?.endDate ?? '', minNights: q.roundTrip?.minNights, maxNights: q.roundTrip?.maxNights,
    cabins: q.cabins ?? [], sources: q.sources ?? [], excludeSources: q.excludeSources ?? [], banks: q.banks ?? [], carriers: (q.carriers ?? []).join(', '),
    aircraft: (q.aircraft ?? []).join(', '), directOnly: !!q.directOnly, minSeats: q.minSeats, maxMiles: q.maxMiles, maxTaxes: q.maxTaxes, maxStops: q.maxStops,
    maxDataAgeHours: q.maxDataAgeHours ?? 120,
    maxDurationHours: q.maxDurationHours, departAfter: q.departAfter, departBefore: q.departBefore, weekdays: q.weekdays ?? [], includeTrips: q.includeTrips !== false,
  };
}

export function SearchPage() {
  const { t, lang, route, settings, refreshQuota, toast, navigate } = useStore();
  const [saved, setSaved] = useLocalStorage<Form | null>('search.form', null);
  const [f, setF] = useState<Form>(() => saved ? { ...saved, includeTrips: saved.durationDefaultVersion === 1 ? saved.includeTrips : true, durationDefaultVersion: 1 } : blank());
  const [adv, setAdv] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const infoRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [res, setRes] = useState<(FlightSearchResult & { titleTokens?: [PlaceToken[], PlaceToken[]]; searchId: number }) | null>(null);
  const searchId = useRef(0);
  const airports = useAirports();
  const [nl, setNl] = useState('');
  const [understood, setUnderstood] = useState<string[]>([]);
  const programOpts = useProgramOptions();
  const handled = useRef<string | null>(null);
  const browse = route.params.get('mode') === 'browse';
  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));

  // Home airports become the default origin.
  useEffect(() => {
    if (!f.origins.length && settings?.homeAirports?.length) set({ origins: codesToTokens(settings.homeAirports) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings?.homeAirports?.join()]);

  const run = async (form = f, force = false) => {
    const q = formToQuery(form);
    if (force) q.force = true;
    if (q.banks?.length) { toast(t('search.bankFilterRemoved'), 'error'); return; }
    if (!q.origins.length || !q.destinations.length) { toast(t('search.needPlaces'), 'error'); return; }
    const searchRoute = `search?q=${encodeQuery(q)}&run=1`;
    handled.current = searchRoute;
    navigate(`/${searchRoute}`, true);
    ++searchId.current;
    setBusy(true);
    setErr(null);
    setSaved(form);
    try {
      const r = await post<FlightSearchResult>('/search', q);
      setRes({ ...r, titleTokens: [form.origins, form.destinations], searchId: ++searchId.current });
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
      refreshQuota().catch(() => undefined);
    }
  };

  // Deep links: #/search?q=<json>&run=1
  useEffect(() => {
    const q = route.params.get('q');
    const dest = route.params.get('dest');
    if ((!q && !dest) || handled.current === route.raw) return;
    handled.current = route.raw;
    try {
      // dest=<PlaceToken> swaps only the destination and keeps the rest of the current form.
      const form = q ? queryToForm(JSON.parse(q) as FlightQuery) : { ...f, destinations: [JSON.parse(dest!) as PlaceToken] };
      setF(form);
      if (route.params.get('run') === '1' && form.origins.length) run(form);
    } catch { /* ignore malformed links */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.raw]);

  const parseNl = async () => {
    if (!nl.trim()) return;
    const p = await post<{ origins: Place[]; destinations: Place[]; dates?: { start: string; end: string }; returnDates?: { start: string; end: string }; roundTrip?: boolean; nights?: { min: number; max: number }; cabins?: Cabin[]; passengers?: number; maxMiles?: number; maxTaxes?: number; directOnly?: boolean; maxStops?: number; sources?: string[]; banks?: string[]; carriers?: string[]; weekdays?: number[]; understood?: string[] }>('/parse', { text: nl });
    if (p.banks?.length) { toast(t('search.bankFilterRemoved'), 'error'); return; }
    const next: Form = {
      ...f,
      origins: p.origins.length ? toTokens(p.origins) : f.origins, destinations: p.destinations.length ? toTokens(p.destinations) : f.destinations,
      startDate: p.dates?.start ?? f.startDate, endDate: p.dates?.end ?? f.endDate, roundTrip: p.roundTrip ?? f.roundTrip,
      retStart: p.returnDates?.start ?? f.retStart, retEnd: p.returnDates?.end ?? f.retEnd, minNights: p.nights?.min ?? f.minNights, maxNights: p.nights?.max ?? f.maxNights,
      cabins: p.cabins ?? f.cabins, minSeats: p.passengers ?? f.minSeats, maxMiles: p.maxMiles ?? f.maxMiles, maxTaxes: p.maxTaxes ?? f.maxTaxes,
      directOnly: p.directOnly ?? f.directOnly, maxStops: p.maxStops ?? f.maxStops, sources: p.sources ?? f.sources, banks: p.banks ?? f.banks,
      carriers: p.carriers?.join(', ') ?? f.carriers, weekdays: p.weekdays ?? f.weekdays,
    };
    setF(next);
    setUnderstood(p.understood ?? []);
    if (next.origins.length && next.destinations.length) run(next);
  };

  useEffect(() => {
    if (!showInfo) return;
    const onDown = (e: MouseEvent) => { if (infoRef.current && !infoRef.current.contains(e.target as Node)) setShowInfo(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowInfo(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [showInfo]);

  const wd = [1, 2, 3, 4, 5, 6, 0];

  return (
    <div className="page">
      <div className="search-mode">
        <Segmented value={browse ? 'browse' : 'search'} onChange={(v) => navigate(v === 'browse' ? '/search?mode=browse' : '/search')}
          items={[{ value: 'search', label: t('common.search') }, { value: 'browse', label: t('browse.title') }]} />
        <div className="info-pop-wrap" ref={infoRef}>
          <button type="button" className={cls('icon-btn', showInfo && 'on')} aria-expanded={showInfo} aria-label={t('search.title')} onClick={() => setShowInfo((v) => !v)}>
            <CircleHelp size={16} />
          </button>
          {showInfo && <div className="info-popover" role="note">{t(browse ? 'browse.hint' : 'search.sub')}</div>}
        </div>
        <LuckyDeals />
      </div>
      {browse ? <BrowseAvailability /> : <>
      {!!f.banks?.length && <div className="card">
        <p>{t('search.bankFilterRemoved')}</p>
        <button className="btn" onClick={() => set({ banks: [] })}>{t('search.clearBankFilter')}</button>
      </div>}
      <div className="card nl-card">
        <Wand2 size={16} className="nl-icon" />
        <input className="input nl-input" placeholder={`${t('search.askAi')}: ${lang === 'es' ? '"business de Madrid a Nueva York en mayo, directo"' : '"business Madrid to New York in May, nonstop"'}`}
          value={nl} onChange={(e) => setNl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && parseNl()} />
        <button className="btn" onClick={parseNl} disabled={!nl.trim()}>{t('common.apply')}</button>
        {understood.length > 0 && <div className="nl-understood"><span className="muted small">{t('search.parsed')}:</span>{understood.map((u) => <span key={u} className="chip chip-soft small">{u}</span>)}</div>}
      </div>

      <div className="card search-form">
        <div className="sf-route">
          <Field label={t('search.origins')} className="sf-place"><AirportInput label={t('search.origins')} value={f.origins} onChange={(v) => set({ origins: v })} placeholder="MAD, London, Japan, Europe…" /></Field>
          <button className="icon-btn sf-swap" title={t('search.swap')} onClick={() => set({ origins: f.destinations, destinations: f.origins })}><ArrowLeftRight size={16} /></button>
          <Field label={t('search.destinations')} className="sf-place"><AirportInput label={t('search.destinations')} value={f.destinations} onChange={(v) => set({ destinations: v })} placeholder="TYO, New York, Caribbean…" /></Field>
        </div>
        <div className="sf-dates">
          <Field className="sf-trip-type" label={t('search.tripType')}>
            <Segmented value={f.roundTrip ? 'rt' : 'ow'} onChange={(v) => set({ roundTrip: v === 'rt' })} items={[{ value: 'ow', label: t('search.oneway') }, { value: 'rt', label: t('search.roundtrip') }]} />
          </Field>
          <div className="sf-date-container">
            <div className="sf-date-journey">
              <Field className="sf-date-window" label={t('search.outboundWindow')}>
                <div className="sf-date-pair">
                  <input className="input" type="date" aria-label={`${t('search.outboundWindow')} · ${t('common.start')}`} value={f.startDate} min={todayIso()} onChange={(e) => set({ startDate: e.target.value, endDate: f.endDate < e.target.value ? e.target.value : f.endDate })} />
                  <input className="input" type="date" aria-label={`${t('search.outboundWindow')} · ${t('common.end')}`} value={f.endDate} min={todayIso()} onChange={(e) => set({ endDate: e.target.value, startDate: e.target.value && f.startDate > e.target.value ? e.target.value : f.startDate })} />
                </div>
              </Field>
              {f.roundTrip && (
                <>
                  <span className="sf-date-arrow" aria-hidden="true"><ArrowRight size={17} /></span>
                  <Field className="sf-date-window" label={`${t('search.returnWindow')} (${t('common.optional')})`}>
                    <div className="sf-date-pair">
                      <input className="input" type="date" aria-label={`${t('search.returnWindow')} · ${t('common.start')}`} value={f.retStart} min={f.startDate} onChange={(e) => set({ retStart: e.target.value, retEnd: f.retEnd && f.retEnd < e.target.value ? e.target.value : f.retEnd })} />
                      <input className="input" type="date" aria-label={`${t('search.returnWindow')} · ${t('common.end')}`} value={f.retEnd} min={f.startDate} onChange={(e) => set({ retEnd: e.target.value, retStart: e.target.value && f.retStart > e.target.value ? e.target.value : f.retStart })} />
                    </div>
                  </Field>
                </>
              )}
            </div>
          </div>
          {f.roundTrip && (
            <Field className="sf-stay" label={t('search.nightsRange')}>
              <div className="sf-date-pair">
                <NumberInput aria-label={`${t('search.nightsRange')} · ${t('common.min')}`} value={f.minNights} onChange={(v) => set({ minNights: v })} placeholder={t('common.min')} min={1} />
                <NumberInput aria-label={`${t('search.nightsRange')} · ${t('common.max')}`} value={f.maxNights} onChange={(v) => set({ maxNights: v })} placeholder={t('common.max')} min={1} />
              </div>
            </Field>
          )}
        </div>
        <div className="sf-row">
          <Field label={t('common.cabins')}>
            <PillSelect value={f.cabins} onChange={(v) => set({ cabins: v })} options={CABINS.map((c) => ({ value: c, label: t(`cabin.${c}`), color: CABIN_COLOR[c] }))} />
          </Field>
          <Field label={t('common.programs')} className="sf-grow"><MultiSelect value={f.sources} onChange={(v) => set({ sources: v })} options={programOpts} placeholder={t('common.all')} /></Field>
          <DataAgeField value={f.maxDataAgeHours ?? 120} onChange={(maxDataAgeHours) => set({ maxDataAgeHours })} />
          <Field label={t('res.maxMiles')}><NumberInput className="w-num" value={f.maxMiles} onChange={(v) => set({ maxMiles: v })} placeholder={t('common.any')} step={5000} /></Field>
          <Field label={t('common.passengers')}><NumberInput className="w-xs" value={f.minSeats} onChange={(v) => set({ minSeats: v })} placeholder="1" min={1} max={9} /></Field>
          <Field label=" "><Toggle checked={f.directOnly} onChange={(v) => set({ directOnly: v })} label={t('res.directOnly')} /></Field>
        </div>
        {adv && (
          <div className="sf-adv">
            <Field label={t('search.excludeSources')}><MultiSelect value={f.excludeSources} onChange={(v) => set({ excludeSources: v })} options={programOpts} placeholder="—" /></Field>
            <Field label={t('search.carriers')}><input className="input" value={f.carriers} placeholder="NH, JL, IB" onChange={(e) => set({ carriers: e.target.value })} /></Field>
            <Field label={t('search.aircraft')}><input className="input" value={f.aircraft} placeholder="A380, 787" onChange={(e) => set({ aircraft: e.target.value })} /></Field>
            <Field label={t('search.maxTaxes')}><NumberInput value={f.maxTaxes} onChange={(v) => set({ maxTaxes: v })} placeholder={t('common.any')} step={50} /></Field>
            <Field label={t('search.maxStops')}><NumberInput value={f.maxStops} onChange={(v) => set({ maxStops: v })} placeholder={t('common.any')} min={0} max={3} /></Field>
            <Field label={t('search.maxDuration')}><NumberInput value={f.maxDurationHours} onChange={(v) => set({ maxDurationHours: v })} placeholder={t('common.any')} min={1} /></Field>
            <Field label={t('search.departAfter')}><NumberInput value={f.departAfter} onChange={(v) => set({ departAfter: v })} placeholder="0" min={0} max={23} /></Field>
            <Field label={t('search.departBefore')}><NumberInput value={f.departBefore} onChange={(v) => set({ departBefore: v })} placeholder="24" min={1} max={24} /></Field>
            <Field label={t('search.weekdays')} className="span-2">
              <PillSelect value={f.weekdays} onChange={(v) => set({ weekdays: v })} options={wd.map((d) => ({ value: d, label: weekdayShort((d + 6) % 7, lang) }))} />
            </Field>
            <Field label=" ">{f.roundTrip ? <span className="muted small">{t('search.roundTripDetails')}</span> : <Toggle checked={f.includeTrips} onChange={(v) => set({ includeTrips: v })} label={t('search.includeTrips')} />}</Field>
          </div>
        )}
        <div className="sf-actions">
          <button className="btn btn-ghost" onClick={() => setAdv(!adv)}><SlidersHorizontal size={15} />{t('search.advanced')}</button>
          <button className="btn btn-ghost" onClick={() => { setF({ ...blank(), origins: f.origins }); setUnderstood([]); }}><RotateCcw size={15} />{t('common.reset')}</button>
          <div className="spacer" />
          <button className="btn btn-primary btn-lg" disabled={busy} onClick={() => run()}>{busy ? <Spinner size={16} /> : <SearchIcon size={16} />}{t('common.search')}</button>
          {res && <button className="btn" disabled={busy} onClick={() => run(f, true)}>{t('common.refresh')}</button>}
        </div>
      </div>

      {err && <ErrorBox error={err} onRetry={() => run()} />}
      {busy && !res && <div className="card pad"><Spinner label={t('common.loading')} /></div>}
      {res && (
        <div className={busy ? 'card loading-dim' : 'card'}>
          <LiveEnrichment key={`live:${res.searchId}`} result={res} disabled={busy} onRows={(incoming) => {
            const id = res.searchId;
            setRes((current) => {
              if (!current || current.searchId !== id || searchId.current !== id || !incoming.length) return current;
              const rows = mergeLiveRows(current.rows, incoming);
              return { ...current, rows, totalRows: rows.length };
            });
          }} />
          <FlightResults key={res.searchId} rows={res.rows} summary={res.summary} query={res.query} roundTrip={res.roundTrip} total={res.totalRows}
            warnings={res.meta.warnings} meta={res.meta}
            title={res.titleTokens ? `${tokensTitle(res.titleTokens[0], airports)} → ${tokensTitle(res.titleTokens[1], airports)}` : <>{res.resolved.origins.map((o) => o.place?.label ?? o.input).join(', ')} → {res.resolved.destinations.map((d) => d.place?.label ?? d.input).join(', ')}</>}
            subtitle={`${fmtDate(res.resolved.startDate, lang)} – ${fmtDate(res.resolved.endDate, lang)} · ${res.totalRows} ${t(res.totalRows === 1 ? 'common.result' : 'common.results')}`} />
          <HubAlternatives key={`hubs:${res.searchId}`} result={res} disabled={busy} />
        </div>
      )}
      {!res && !busy && !err && <Empty icon={<Plane />} title={t('search.title')}>{t('search.sub')}</Empty>}
      </>}
    </div>
  );
}
