import { Fragment, useId, useMemo, useState, type ReactNode } from 'react';
import {
  List, CalendarDays, Grid3x3, Map as MapIcon, Repeat, Eye, Download, ExternalLink, Star, ArrowUpDown, ArrowUp, ArrowDown, Info, Wallet,
  SlidersHorizontal, Link2, X, ChevronDown, ChevronUp,
} from 'lucide-react';
import { downloadFile, get } from '../lib/api.ts';
import { useStore, useAirports, useFavorites, airportCity } from '../lib/store.tsx';
import {
  CABINS, CABIN_COLOR, CABIN_LETTER, addDaysIso, fmtMiles, fmtUsd, fmtUsdExact, fmtTaxText, fmtDate, fmtInt, ageLabel, relTime, programShort, airlineName, toCsv, cls, programName,
} from '../lib/format.ts';
import { Tabs, CabinBadge, ProgramBadge, PillSelect, MultiSelect, NumberInput, Toggle, Empty, Segmented, copyText } from './ui.tsx';
import { CalendarHeatmap, type DayCell } from './CalendarHeatmap.tsx';
import { MapView, type MapMarker, type MapArc } from './MapView.tsx';
import { TripDetailsModal, type DetailsTarget } from './TripDetails.tsx';
import { WatchDialog, type WatchDraft } from './WatchDialog.tsx';
import { summarizeAirports } from '../../../server/reference/places.ts';
import type { Cabin, FlightQuery, FlightRow, FlightSummary, RoundTripResult, TripDetailsResponse } from '../lib/types.ts';
import { MilesWithChart } from './AviosChart.tsx';
import { BaLiveButton, BA_LIVE_SOURCES, FinnairAwardLink } from './BaLive.tsx';
import { AlaskaLiveButton } from './AlaskaLive.tsx';
import { filterFlightRows, matchesFlightFilters, type FlightFilters } from '../lib/flightFilters.ts';
import { itineraryDuration } from '../lib/flightDuration.ts';
import { compareFlightRows, compareRoundTripCombos, withSelectedComboTaxes, type ComboSortKey, type ResolvedCombo, type ResultSortKey, type SelectedComboTaxes } from '../lib/flightSort.ts';
import { availableBookingUrl, compatibleStay, matchesLegFilters, prefilledBookingUrl, type LegFilters } from '../lib/roundTripSelection.ts';
import { SeatsLiveButton } from './SeatsLive.tsx';
import { CashPrice, useCashComparisons } from './CashComparison.tsx';
import { cashRowKey, comparisonValue } from '../lib/cashComparison.ts';
import { RoundTripDetails } from './RoundTripDetails.tsx';
import { rowTaxesUnknown, type AwardTax } from '../lib/awardTaxes.ts';

export type ResultsView = 'list' | 'calendar' | 'programs' | 'map' | 'roundtrip';

export interface FlightResultsProps {
  rows: FlightRow[];
  summary?: FlightSummary;
  query: FlightQuery;
  roundTrip?: RoundTripResult;
  dateRange?: [string, string];
  highlightDate?: string;
  initialView?: ResultsView;
  compact?: boolean;
  total?: number;
  warnings?: string[];
  meta?: { calls: number; cached: number; tookMs: number; staleResults?: number };
  title?: ReactNode;
  subtitle?: ReactNode;
  extraActions?: ReactNode;
}

interface Filters extends FlightFilters { day: string | null; origin: string | null; dest: string | null; sort: ResultSortKey; dir: 1 | -1 }
const emptyLegFilters = (): LegFilters => ({ origin: '', destination: '', startDate: '', endDate: '' });

export function encodeQuery(q: FlightQuery) {
  const { force: _f, limit: _l, maxPages: _m, ...rest } = q;
  return encodeURIComponent(JSON.stringify(rest));
}

export function FlightResults(props: FlightResultsProps) {
  const { rows, query, roundTrip, compact } = props;
  const { t, lang, navigate, toast } = useStore();
  const airports = useAirports();
  const airportTitle = (code: string) => {
    const airport = airports?.get(code);
    return airport ? `${airport.city} · ${airport.name}` : undefined;
  };
  const hasRt = !!roundTrip;
  const [view, setView] = useState<ResultsView>(props.initialView && (props.initialView !== 'roundtrip' || hasRt) ? props.initialView : hasRt ? 'roundtrip' : 'list');
  const [leg, setLeg] = useState<'out' | 'ret'>('out');
  const [f, setF] = useState<Filters>({ cabins: query.cabins ?? [], sources: [], sourceMode: 'include', directOnly: false, day: null, origin: null, dest: null, sort: query.sort ?? 'miles', dir: 1 });
  const [limit, setLimit] = useState(compact ? 6 : 60);
  const [selectedCabins, setSelectedCabins] = useState<Record<string, Cabin>>({});
  const [legLimits, setLegLimits] = useState({ out: 6, ret: 6 });
  const [legFilters, setLegFilters] = useState({ out: emptyLegFilters(), ret: emptyLegFilters() });
  const [comboSort, setComboSort] = useState<{ key: ComboSortKey; dir: 1 | -1 }>({ key: 'total', dir: 1 });
  const [expandedCombos, setExpandedCombos] = useState<Record<string, boolean>>({});
  const [selectedTaxes, setSelectedTaxes] = useState<{ rows: FlightRow[]; values: Record<string, SelectedComboTaxes> }>({ rows, values: {} });
  const [sortTaxes, setSortTaxes] = useState(selectedTaxes);
  const comboDetailsId = useId();
  const [outbound, setOutbound] = useState<{ key: string; rows: FlightRow[] } | null>(null);
  const [showFilters, setShowFilters] = useState(!compact);
  const [details, setDetails] = useState<DetailsTarget | null>(null);
  const [watch, setWatch] = useState<WatchDraft | null>(null);
  const set = (p: Partial<Filters>) => {
    setOutbound((current) => {
      const row = current?.rows === rows ? rows.find((r) => r.key === current.key) : undefined;
      return row && matchesFlightFilters(row, { ...f, ...p }) ? current : null;
    });
    setF((x) => ({ ...x, ...p })); setLimit(compact ? 6 : 60); setLegLimits({ out: 6, ret: 6 });
  };
  const setLegFilter = (direction: 'out' | 'ret', patch: Partial<LegFilters>) => {
    const next = { ...legFilters[direction], ...patch };
    if (direction === 'out') setOutbound((current) => {
      const row = current?.rows === rows ? rows.find((r) => r.key === current.key) : undefined;
      return row && matchesLegFilters(row, next) ? current : null;
    });
    setLegFilters((current) => {
      const updated = { ...current, [direction]: next };
      if (direction === 'out' && patch.startDate) {
        const startDate = addDaysIso(patch.startDate, query.roundTrip?.minNights ?? 1);
        updated.ret = { ...current.ret, startDate,
          endDate: current.ret.endDate && current.ret.endDate < startDate ? startDate : current.ret.endDate };
      }
      return updated;
    });
    setLegLimits({ out: 6, ret: 6 });
    setLimit(compact ? 6 : 60);
  };
  // seats.aero's BA/Iberia data can lag, so an empty single-route BA/Iberia search offers their own finders instead.
  const liveTarget = query.origins?.length === 1 && query.destinations?.length === 1 && query.origins[0] !== query.destinations[0] &&
    (!query.sources?.length || query.sources.some((s) => BA_LIVE_SOURCES.has(s)))
    ? {
      origin: query.origins[0], destination: query.destinations[0], date: query.startDate, cabin: query.cabins?.[0],
      ...(query.sources?.length && query.sources.every((s) => s === 'iberia' || !BA_LIVE_SOURCES.has(s)) ? { programme: 'iberia' as const } : {}),
      ...(query.roundTrip ? { roundTrip: true, ...(query.roundTrip.startDate ? { returnMonth: query.roundTrip.startDate.slice(0, 7) } : {}) } : {}),
    } : null;

  const baseRows = leg === 'ret' && roundTrip ? roundTrip.returnRows : rows;
  const filterChoices = useMemo(() => view === 'roundtrip' && roundTrip ? [...rows, ...roundTrip.returnRows] : baseRows, [view, roundTrip, rows, baseRows]);
  const presentPrograms = useMemo(() => [...new Set([...filterChoices.map((r) => r.source), ...f.sources])].sort(), [filterChoices, f.sources]);
  const presentOrigins = useMemo(() => [...new Set([...query.origins, ...filterChoices.map((r) => r.origin)])].sort(), [query.origins, filterChoices]);
  const presentCabins = useMemo(() => {
    const m: Partial<Record<Cabin, number>> = {};
    for (const r of filterFlightRows(filterChoices, { cabins: [], sources: [], directOnly: !!query.directOnly || f.directOnly })) {
      m[r.cabin] = Math.min(m[r.cabin] ?? Infinity, r.miles);
    }
    return m;
  }, [filterChoices, query.directOnly, f.directOnly]);

  const filtered = useMemo(() => filterFlightRows(baseRows, { ...f, directOnly: !!query.directOnly || f.directOnly }), [baseRows, f, query.directOnly]);

  const roundTripLegs = useMemo(() => {
    const filterAndSort = (xs: FlightRow[], direction: 'out' | 'ret') => filterFlightRows(xs, { ...f, directOnly: !!query.directOnly || f.directOnly }).filter((r) => matchesLegFilters(r, legFilters[direction]))
      .sort((a, b) => compareFlightRows(a, b, f.sort, f.dir, !!query.directOnly || f.directOnly));
    return { out: filterAndSort(rows, 'out'), ret: filterAndSort(roundTrip?.returnRows ?? [], 'ret') };
  }, [rows, roundTrip, f, query.directOnly, legFilters]);
  const selectedOutbound = outbound?.rows === rows ? roundTripLegs.out.find((r) => r.key === outbound.key) : undefined;
  const compatibleReturns = selectedOutbound
    ? roundTripLegs.ret.filter((r) => compatibleStay(selectedOutbound, r, query.roundTrip?.minNights ?? 1, query.roundTrip?.maxNights ?? roundTrip?.maxNights ?? 60) !== undefined)
    : roundTripLegs.ret;

  const listRows = useMemo(() => {
    const xs = filtered.filter((r) => (!f.day || r.date === f.day) && (!f.origin || r.origin === f.origin) && (!f.dest || r.destination === f.dest));
    return xs.sort((a, b) => compareFlightRows(a, b, f.sort, f.dir, !!query.directOnly || f.directOnly));
  }, [filtered, f.day, f.origin, f.dest, f.sort, f.dir, f.directOnly, query.directOnly]);
  const listGroups = useMemo(() => {
    const groups = new Map<string, FlightRow[]>();
    for (const row of listRows) {
      const key = JSON.stringify([row.date, row.origin, row.destination, row.source]);
      const group = groups.get(key);
      if (group) group.push(row);
      else groups.set(key, [row]);
    }
    return [...groups.entries()];
  }, [listRows]);
  const singleCabinSelected = (f.cabins.length ? f.cabins : query.cabins ?? CABINS).length === 1;
  const cashMinSeats = Math.max(query.minSeats ?? 1, f.minSeats ?? 1);
  const cashStops = query.directOnly || f.directOnly ? 0 : query.maxStops;
  const visibleCashRows = listGroups.slice(0, limit).map(([key, group]) => group.find((row) => row.cabin === selectedCabins[key]) ?? group[0]);
  const cash = useCashComparisons(visibleCashRows, cashMinSeats, cashStops, query.mixedCabinPct);
  const calData = useMemo(() => {
    const out: Record<string, DayCell & { cabin: Cabin; n: number }> = {};
    for (const r of filtered) {
      const c = out[r.date];
      if (!c || r.miles < c.value) out[r.date] = { value: r.miles, cabin: r.cabin, n: (c?.n ?? 0) + 1, dot: CABIN_COLOR[r.cabin], title: '' };
      else c.n++;
    }
    for (const [d, c] of Object.entries(out)) c.title = `${fmtDate(d, lang)}: ${fmtInt(c.value)} (${t(`cabin.${c.cabin}`)}) · ${c.n} ${t(c.n === 1 ? 'common.result' : 'common.results')}`;
    return out;
  }, [filtered, lang, t]);

  const matrix = useMemo(() => {
    const m = new Map<string, Partial<Record<Cabin, { min: number; n: number }>>>();
    for (const r of filtered) {
      const row = m.get(r.source) ?? {};
      const c = row[r.cabin];
      row[r.cabin] = c ? { min: Math.min(c.min, r.miles), n: c.n + 1 } : { min: r.miles, n: 1 };
      m.set(r.source, row);
    }
    const colMin: Partial<Record<Cabin, number>> = {};
    for (const row of m.values()) for (const c of CABINS) if (row[c]) colMin[c] = Math.min(colMin[c] ?? Infinity, row[c]!.min);
    const list = [...m.entries()].sort((a, b) => Math.min(...Object.values(a[1]).map((x) => x!.min)) - Math.min(...Object.values(b[1]).map((x) => x!.min)));
    return { list, colMin };
  }, [filtered]);

  const mapData = useMemo(() => {
    if (!airports) return { markers: [] as MapMarker[], arcs: [] as MapArc[] };
    const pairs = new Map<string, { o: string; d: string; min: number; cabin: Cabin; n: number }>();
    for (const r of filtered) {
      const k = `${r.origin}-${r.destination}`;
      const p = pairs.get(k);
      if (!p || r.miles < p.min) pairs.set(k, { o: r.origin, d: r.destination, min: r.miles, cabin: r.cabin, n: (p?.n ?? 0) + 1 });
      else p.n++;
    }
    const markers: MapMarker[] = [], arcs: MapArc[] = [];
    const destBest = new Map<string, { min: number; cabin: Cabin }>();
    const origins = new Set<string>();
    for (const p of pairs.values()) {
      const a = airports.get(p.o), b = airports.get(p.d);
      if (!a || !b) continue;
      origins.add(p.o);
      arcs.push({ id: `${p.o}-${p.d}`, from: [a.lat, a.lon], to: [b.lat, b.lon], color: CABIN_COLOR[p.cabin], weight: 1.5 + Math.min(3, Math.log2(p.n + 1) / 2), tooltip: `${p.o} → ${p.d}: ${fmtInt(p.min)} · ${p.n}`, onClick: () => { set({ origin: p.o, dest: p.d }); setView('list'); } });
      const db = destBest.get(p.d);
      if (!db || p.min < db.min) destBest.set(p.d, { min: p.min, cabin: p.cabin });
    }
    for (const o of origins) {
      const a = airports.get(o)!;
      markers.push({ id: `o-${o}`, lat: a.lat, lon: a.lon, label: o, kind: 'origin', color: '#e2e8f0', active: f.origin === o, tooltip: `${a.city} (${o})`, onClick: () => { set({ origin: o, dest: null }); setView('list'); } });
    }
    for (const [d, best] of destBest) {
      if (origins.has(d)) continue;
      const b = airports.get(d)!;
      markers.push({ id: `d-${d}`, lat: b.lat, lon: b.lon, label: `${d} ${fmtMiles(best.min)}`, color: CABIN_COLOR[best.cabin], active: f.dest === d, tooltip: `${b.city}, ${b.countryName}`, onClick: () => { set({ origin: null, dest: d }); setView('list'); } });
    }
    return { markers, arcs };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, airports, f.origin, f.dest]);

  const combos = useMemo(() => {
    if (!roundTrip) return [];
    const byKey = new Map<string, FlightRow>();
    for (const r of roundTripLegs.out) byKey.set(r.key, r);
    for (const r of roundTripLegs.ret) byKey.set(r.key, r);
    const comboKey = (c: ResolvedCombo) => `${c.outKey}|${c.retKey}|${c.cabin}`;
    return roundTrip.combos
      .map((c) => ({ ...c, out: byKey.get(c.outKey), ret: byKey.get(c.retKey) }))
      .filter((c): c is ResolvedCombo => !!c.out && !!c.ret && matchesFlightFilters(c.out, f) && matchesFlightFilters(c.ret, f)
        && matchesLegFilters(c.out, legFilters.out) && matchesLegFilters(c.ret, legFilters.ret))
      .map((c) => ({ ...c, totalMiles: c.out.miles + c.ret.miles,
        totalTaxesUsd: c.out.taxesUsd + c.ret.taxesUsd, totalValueUsd: c.out.valueUsd + c.ret.valueUsd }))
      .sort((a, b) => compareRoundTripCombos(
        withSelectedComboTaxes(a, sortTaxes.rows === rows ? sortTaxes.values[comboKey(a)] : undefined),
        withSelectedComboTaxes(b, sortTaxes.rows === rows ? sortTaxes.values[comboKey(b)] : undefined),
        comboSort.key, comboSort.dir))
      .map((c) => withSelectedComboTaxes(c, selectedTaxes.rows === rows ? selectedTaxes.values[comboKey(c)] : undefined));
  }, [roundTrip, rows, f, comboSort, legFilters, selectedTaxes, sortTaxes, roundTripLegs]);

  const updateSelectedTax = (key: string, leg: 'out' | 'ret', tax: AwardTax | undefined) => {
    setSelectedTaxes((current) => {
      const values = current.rows === rows ? current.values : {};
      const previous = values[key]?.[leg];
      if (previous === null && !tax || previous && tax && previous.amount === tax.amount && previous.currency === tax.currency && previous.estimated === tax.estimated && previous.usd === tax.usd) return current;
      return { rows, values: { ...values, [key]: { ...values[key], [leg]: tax ?? null } } };
    });
  };

  const effectiveQuery = (): FlightQuery => ({
    ...query, cabins: f.cabins.length ? f.cabins : query.cabins,
    ...(f.sources.length && f.sourceMode === 'exclude'
      ? { excludeSources: [...new Set([...(query.excludeSources ?? []), ...f.sources])] }
      : { sources: f.sources.length ? f.sources : query.sources }),
    maxMiles: f.maxMiles ?? query.maxMiles, directOnly: f.directOnly || query.directOnly,
    minSeats: f.minSeats != null && query.minSeats != null ? Math.max(f.minSeats, query.minSeats) : f.minSeats ?? query.minSeats,
  });
  const watchName = () => `${summarizeAirports(query.origins).label} → ${summarizeAirports(query.destinations).label}${f.cabins.length ? ` · ${f.cabins.map((c) => t(`cabin.${c}`)).join('/')}` : ''}`;

  const exportCsv = () => {
    const data = listRows.map((r) => {
      const comparison = cash.comparisons[cashRowKey(r, cashMinSeats, cashStops, query.mixedCabinPct)];
      const value = comparison?.match ? comparisonValue(comparison.match, r) : undefined;
      return {
        date: r.date, origin: r.origin, destination: r.destination, program: programName(r.source), cabin: r.cabin, miles: r.miles,
        taxes_usd: rowTaxesUnknown(r) ? '' : r.taxesUsd.toFixed(2), seats: r.seatsKnown ? r.seats : '', airlines: r.airlines.join(' '), direct: r.direct ? 'yes' : 'no',
        duration: itineraryDuration(r.trips, !!query.directOnly || f.directOnly) ?? '',
        cash_usd: comparison?.match?.offer.priceUsd ?? '', cents_per_mile: value ? value.usdPerMile * 100 : '',
        valuation_basis: value ? value.gross ? 'gross; taxes unknown' : value.approximateFx ? 'net; approximate FX' : 'net' : '',
        cash_match: comparison?.match ? comparison.match.scheduleMismatch ? 'same flights; departure time differs'
          : comparison.match.connectionUnverified ? 'alternative; award connection unverified'
          : comparison.match.flexible ? 'same-city alternative within 60 minutes' : comparison.match.identical ? 'same flight times' : 'comparable departure' : '',
        cash_observed_at: comparison?.result?.observedAt ?? '', cash_url: comparison?.result?.searchUrl ?? '',
        deal: r.deal ?? '', updated: r.updatedAt,
        observation_source: r.liveObservation ? 'MCP live check' : 'cached', taxes_original: r.liveObservation?.taxes ?? '',
      };
    });
    downloadFile(`awards-${query.origins.slice(0, 2).join('-')}-${query.destinations.slice(0, 2).join('-')}.csv`, toCsv(data));
  };

  const favs = useFavorites();
  const favId = (r: FlightRow) => `flight:${r.key}:${r.cabin}`;
  const favorite = async (r: FlightRow) => {
    const { trips: _t, ...data } = r;
    const on = await favs.toggle(favId(r), 'flight', { ...data, bookingMinSeats: effectiveQuery().minSeats });
    toast(`${t(on ? 'common.saved' : 'common.unsaved')}: ${r.origin}→${r.destination} ${fmtDate(r.date, lang)}`, on ? 'success' : 'info');
  };

  const openDetails = (r: FlightRow) => setDetails({ availabilityId: r.availabilityId, cabin: r.cabin, row: r, minSeats: effectiveQuery().minSeats, maxStops: query.directOnly || f.directOnly ? 0 : query.maxStops, minCabinPct: query.mixedCabinPct });
  const openBookings = (out: FlightRow, ret: FlightRow) => {
    const tabs = [window.open('', '_blank'), window.open('', '_blank')];
    if (tabs.some((tab) => !tab)) {
      tabs.forEach((tab) => tab?.close());
      toast(t('res.bookingPopupsBlocked'), 'error');
      return;
    }
    const minSeats = effectiveQuery().minSeats;
    for (const [index, row] of [out, ret].entries()) {
      const tab = tabs[index]!;
      tab.opener = null;
      tab.document.title = t('res.loadingBooking');
      tab.document.body.textContent = t('res.loadingBooking');
      const resolveUrl = async () => {
        const prefilled = prefilledBookingUrl(row, minSeats);
        if (prefilled) return prefilled;
        const data = await get<TripDetailsResponse>(`/trips/${encodeURIComponent(row.availabilityId)}?cabin=${encodeURIComponent(row.cabin)}`);
        const url = availableBookingUrl(data.bookingLinks);
        if (!url) throw new Error(t('res.noBookingLink'));
        return url;
      };
      void resolveUrl().then((url) => {
        if (!tab.closed) tab.location.href = url;
      }).catch((error: unknown) => {
        if (!tab.closed) tab.close();
        toast(t('res.bookingFailed', { leg: t(index === 0 ? 'res.outbound' : 'res.return'), error: error instanceof Error ? error.message : String(error) }), 'error');
      });
    }
  };
  const sortBy = (k: ResultSortKey) => set(f.sort === k ? { dir: (f.dir * -1) as 1 | -1 } : { sort: k, dir: 1 });
  const SortTh = ({ k, children, className, numeric, title }: { k: ResultSortKey; children: ReactNode; className?: string; numeric?: boolean; title?: string }) => {
    const icon = f.sort === k ? (f.dir === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : <ArrowUpDown size={12} className="dim" />;
    return (
      <th className={cls(className, f.sort === k && 'sorted')} title={title} aria-sort={f.sort === k ? (f.dir === 1 ? 'ascending' : 'descending') : undefined}>
        <button type="button" className={cls('flight-sort', numeric && 'flight-sort-numeric')} onClick={() => sortBy(k)}>
          {numeric && icon}<span>{children}</span>{!numeric && icon}
        </button>
      </th>
    );
  };
  const ComboSortTh = ({ k, children, numeric }: { k: ComboSortKey; children: ReactNode; numeric?: boolean }) => {
    const active = comboSort.key === k;
    const icon = active ? (comboSort.dir === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : <ArrowUpDown size={12} className="dim" />;
    return <th className={cls(numeric && 'num', active && 'sorted')} aria-sort={active ? comboSort.dir === 1 ? 'ascending' : 'descending' : undefined}>
      <button type="button" className={cls('flight-sort', numeric && 'flight-sort-numeric')} onClick={() => {
        setComboSort({ key: k, dir: active && comboSort.dir === 1 ? -1 : 1 });
        setSortTaxes(selectedTaxes);
        setLimit(compact ? 6 : 60);
      }}>{numeric && icon}<span>{children}</span>{!numeric && icon}</button>
    </th>;
  };

  const total = props.total ?? rows.length;
  const range = props.dateRange ?? (props.summary?.dateRange ?? [query.startDate ?? '', query.endDate ?? '']);

  return (
    <div className={cls('results', compact && 'results-compact')}>
      {(props.title || props.subtitle) && (
        <div className="results-head">
          <div>
            {props.title && <div className="results-title">{props.title}</div>}
            {props.subtitle && <div className="results-sub">{props.subtitle}</div>}
          </div>
        </div>
      )}

      <div className="results-toolbar">
        <Tabs<ResultsView> small value={view} onChange={setView} items={[
          { value: 'roundtrip', label: t('res.roundtrip'), icon: <Repeat size={14} />, hidden: !hasRt, badge: combos.length || undefined },
          { value: 'list', label: t('res.list'), icon: <List size={14} />, badge: listGroups.length },
          { value: 'calendar', label: t('res.calendar'), icon: <CalendarDays size={14} /> },
          { value: 'programs', label: t('res.programs'), icon: <Grid3x3 size={14} />, badge: presentPrograms.length },
          { value: 'map', label: t('res.map'), icon: <MapIcon size={14} /> },
        ]} />
        {hasRt && view !== 'roundtrip' && (
          <div className="segmented segmented-sm">
            <button className={cls(leg === 'out' && 'active')} onClick={() => { setLeg('out'); set({ day: null, origin: null, dest: null }); }}>{t('res.outbound')}</button>
            <button className={cls(leg === 'ret' && 'active')} onClick={() => { setLeg('ret'); set({ day: null, origin: null, dest: null }); }}>{t('res.return')} · {roundTrip!.returnRows.length}</button>
          </div>
        )}
        <div className="spacer" />
        {compact && <button className={cls('btn btn-sm btn-ghost', showFilters && 'on')} onClick={() => setShowFilters(!showFilters)}><SlidersHorizontal size={14} />{t('common.filter')}</button>}
        <button className="btn btn-sm btn-ghost" onClick={() => setWatch({ kind: 'flight', query: effectiveQuery(), name: watchName() })}><Eye size={14} />{t('common.watch')}</button>
        <button className="btn btn-sm btn-ghost" onClick={exportCsv} disabled={!listRows.length}><Download size={14} />{t('common.export')}</button>
        {compact
          ? <button className="btn btn-sm btn-ghost" onClick={() => navigate(`/search?q=${encodeQuery(query)}&run=1`)}><ExternalLink size={14} />{t('chat.openSearch')}</button>
          : <button className="btn btn-sm btn-ghost" onClick={async () => { await copyText(`${location.origin}/#/search?q=${encodeQuery(query)}&run=1`); toast(t('common.copied'), 'success'); }}><Link2 size={14} />{t('common.share')}</button>}
        {props.extraActions}
      </div>

      {showFilters && (
        <div className="filter-bar">
          <PillSelect<Cabin> value={f.cabins} onChange={(v) => set({ cabins: v })}
            options={CABINS.filter((c) => presentCabins[c] != null || f.cabins.includes(c)).map((c) => ({
              value: c, color: CABIN_COLOR[c], label: <><b>{CABIN_LETTER[c]}</b> {t(`cabin.${c}`)} <span className="pill-sub">{presentCabins[c] != null ? fmtMiles(presentCabins[c]) : '—'}</span></>,
            }))} />
          {(presentPrograms.length > 1 || f.sources.length > 0) && (
            <div className="fb-item fb-programs">
              <MultiSelect value={f.sources} onChange={(v) => set({ sources: v })} ariaLabel={t('common.programs')}
                placeholder={`${t('common.programs')}: ${t('common.all')}`}
                displayValue={f.sources.length ? `${t('common.programs')}: ${t(f.sourceMode === 'exclude' ? 'browse.exclude' : 'browse.include')} ${f.sources.length}` : undefined}
                options={presentPrograms.map((p) => {
                  const miles = filterChoices.filter((r) => r.source === p).map((r) => r.miles);
                  return { value: p, label: programShort(p), hint: miles.length ? fmtMiles(Math.min(...miles)) : '—' };
                })}
                header={<div className="browse-region-mode" role="group" aria-label={t('res.programMode')}>
                  <Segmented value={f.sourceMode ?? 'include'} onChange={(sourceMode) => set({ sourceMode })} size="sm"
                    items={[
                      { value: 'include', label: t('browse.include') },
                      { value: 'exclude', label: t('browse.exclude') },
                    ]} />
                </div>} />
            </div>
          )}
          {presentOrigins.length > 1 && (
            <div className="fb-item fb-origins">
              <MultiSelect value={f.origins ?? []} onChange={(origins) => set({ origins, origin: null })}
                ariaLabel={t('res.origins')} placeholder={`${t('res.origins')}: ${t('common.all')}`}
                options={presentOrigins.map((code) => ({ value: code, label: `${code} · ${airportCity(code)}` }))} />
            </div>
          )}
          <div className="fb-item fb-num"><NumberInput value={f.maxMiles} onChange={(v) => set({ maxMiles: v })} placeholder={t('res.maxMiles')} step={5000} /></div>
          <div className="fb-item fb-num"><NumberInput value={f.minSeats} onChange={(v) => set({ minSeats: v })} placeholder={t('res.minSeats')} min={1} max={9} /></div>
          <Toggle checked={f.directOnly} onChange={(v) => set({ directOnly: v })} label={t('res.directOnly')} />
          {(f.cabins.length > 0 || f.sources.length > 0 || !!f.origins?.length || f.maxMiles != null || f.directOnly || f.minSeats != null || f.day || f.origin || f.dest) && (
            <button className="btn btn-xs btn-ghost" onClick={() => set({ cabins: [], sources: [], sourceMode: 'include', origins: [], maxMiles: undefined, directOnly: false, minSeats: undefined, day: null, origin: null, dest: null })}><X size={12} />{t('common.reset')}</button>
          )}
        </div>
      )}

      {(f.day || f.origin || f.dest) && view === 'list' && (
        <div className="active-filters">
          {f.day && <span className="chip">{fmtDate(f.day, lang)}<button onClick={() => set({ day: null })}><X size={12} /></button></span>}
          {f.origin && <span className="chip">{f.origin} · {airportCity(f.origin)} →<button onClick={() => set({ origin: null })}><X size={12} /></button></span>}
          {f.dest && <span className="chip">→ {f.dest} · {airportCity(f.dest)}<button onClick={() => set({ dest: null })}><X size={12} /></button></span>}
        </div>
      )}

      <div className="results-body">
        {view === 'list' && (listRows.length === 0 ? (
          <Empty title={t('res.noResults')}>
            {liveTarget && <><p className="muted small">{t('ba.emptyHint')}</p><BaLiveButton target={liveTarget} /></>}
          </Empty>
        ) : (
          <>
            <div className="table-wrap">
              <table className="table flights-table grouped-flights-table">
                <thead>
                  <tr>
                    <SortTh k="date">{t('common.date')}</SortTh>
                    <th>{t('common.route')}</th>
                    <SortTh k="program">{t('common.program')}</SortTh>
                    <SortTh k="miles" className="num" numeric>{singleCabinSelected ? t('common.miles') : `${t('common.cabin')} / ${t('common.miles')}`}</SortTh>
                    <SortTh k="duration" className="num" numeric>{t('res.duration')}</SortTh>
                    <SortTh k="taxes" className="num" numeric>{t('common.taxes')}</SortTh>
                    <SortTh k="seats" className="num hide-sm" numeric>{t('common.seats')}</SortTh>
                    <th className="hide-md">{t('common.airlines')}</th>
                    <th className="num">{t('cash.price')}</th>
                    <SortTh k="updated" className="num hide-sm" numeric>{t('res.age')}</SortTh>
                    <th className="actions" />
                  </tr>
                </thead>
                <tbody>
                  {listGroups.slice(0, limit).map(([key, group]) => {
                    const r = group.find((row) => row.cabin === selectedCabins[key]) ?? group[0];
                    const duration = itineraryDuration(r.trips, !!query.directOnly || f.directOnly);
                    const destCity = query.destinations.length > 3 ? airportCity(group[0].destination) : '';
                    return (
                    <tr key={key} className={cls(group[0].date === props.highlightDate && 'hl')}>
                      <td className="nowrap">{fmtDate(group[0].date, lang)}</td>
                      <td className="nowrap route-cell" title={destCity || undefined}>
                        <span className="route-wrap">
                          <span className="route-codes"><span className="mono" title={airportTitle(group[0].origin)}>{group[0].origin}</span><span className="arrow">→</span><span className="mono" title={airportTitle(group[0].destination)}>{group[0].destination}</span></span>
                          {destCity && <span className="route-city muted small">{destCity}</span>}
                        </span>
                      </td>
                      <td><ProgramBadge code={group[0].source} /></td>
                      <td className={cls('num', !singleCabinSelected && 'cabins-cell')}>{singleCabinSelected ? <MilesWithChart miles={r.miles} chart={r.chart} source={r.source} /> : <div className="grouped-cabin-pills">
                        {[...group].sort((a, b) => CABINS.indexOf(a.cabin) - CABINS.indexOf(b.cabin)).map((row) => <button
                          key={`${row.key}:${row.cabin}`} type="button" className="grouped-cabin-pill"
                          style={{ '--c': CABIN_COLOR[row.cabin] } as React.CSSProperties}
                          aria-pressed={r === row}
                          onClick={() => setSelectedCabins((current) => ({ ...current, [key]: row.cabin }))}>
                          {t(`cabin.${row.cabin}`)} <MilesWithChart miles={row.miles} chart={row.chart} source={row.source} />
                          {row.affordable?.some((a) => a.via === row.source) && <Wallet size={11} aria-label={t('res.affordable')} />}
                        </button>)}
                      </div>}</td>
                      <td className="num small duration-cell" title={duration ? t('res.listDurationHint') : t('res.notProvided')}>
                        <div className="duration-stack">
                          <span>{duration ?? <span className="dim">—</span>}</span>
                          {r.direct && <span className="duration-nonstop">{t('common.nonstop')}</span>}
                        </div>
                      </td>
                      <td className="num muted">{rowTaxesUnknown(r) ? <span className="dim" title={t('sl.taxesUnknown')}>—</span> : r.taxesEstimated ? `(${t('cash.estimated')}) ${fmtUsdExact(r.taxesUsd)}` : r.liveObservation ? r.liveObservation.taxes != null ? fmtTaxText(r.liveObservation.taxes) : <span className="dim" title={t('sl.taxesUnknown')}>—</span> : fmtUsd(r.taxesUsd)}</td>
                      <td className="num hide-sm">{r.seatsKnown ? r.seats : <span className="dim" title={t('res.seatsUnknown')}>—</span>}</td>
                      <td className="hide-md airlines-cell" title={r.airlines.map(airlineName).join(', ')}>
                        <span className="mono small">{r.airlines.slice(0, 4).join(' ')}</span>
                      </td>
                      <td className="num"><CashPrice row={r} comparison={cash.comparisons[cashRowKey(r, cashMinSeats, cashStops, query.mixedCabinPct)]}
                        onCheck={() => cash.checkRow(r)} disabled={!!cash.progress}
                        loading={cash.loadingKeys.includes(cashRowKey(r, cashMinSeats, cashStops, query.mixedCabinPct))} /></td>
                      <td className="num muted small hide-sm age-cell">
                        <div className="duration-stack">
                          <span>{ageLabel(r.ageHours)}</span>
                          {r.liveObservation && <span className="live-check-label">{t('le.live')}</span>}
                        </div>
                      </td>
                      <td className="actions">
                        <SeatsLiveButton row={r} cabins={effectiveQuery().cabins ?? []} minSeats={effectiveQuery().minSeats} maxStops={query.directOnly || f.directOnly ? 0 : query.maxStops} minCabinPct={query.mixedCabinPct} />
                        <button className={cls('icon-btn', favs.has(favId(r)) && 'on')} title={t(favs.has(favId(r)) ? 'common.unfavorite' : 'common.favorite')} aria-pressed={favs.has(favId(r))} onClick={() => favorite(r)}><Star size={14} fill={favs.has(favId(r)) ? 'currentColor' : 'none'} /></button>
                        {BA_LIVE_SOURCES.has(r.source) && <BaLiveButton icon target={{ origin: r.origin, destination: r.destination, date: r.date, cabin: r.cabin, seen: { miles: r.miles, date: r.date, program: r.source } }} />}
                        {r.source === 'alaska' && <AlaskaLiveButton icon target={{ origin: r.origin, destination: r.destination, date: r.date, adults: effectiveQuery().minSeats }} />}
                        {r.source === 'finnair' && <FinnairAwardLink icon origin={r.origin} destination={r.destination} date={r.date} />}
                        <button className="icon-btn" title={t('common.details')} onClick={() => openDetails(r)}><Info size={14} /></button>
                      </td>
                    </tr>
                  );})}
                </tbody>
              </table>
            </div>
            <div className="table-foot">
              <span className="muted">{t('res.showing')} {Math.min(limit, listGroups.length)} {t('res.of')} {listGroups.length}{total > rows.length ? ` (${total} total)` : ''}</span>
              {limit < listGroups.length && <button className="btn btn-sm" onClick={() => setLimit(limit + (compact ? 20 : 100))}>{t('common.more')}</button>}
              {limit > (compact ? 6 : 60) && <button className="btn btn-sm btn-ghost" onClick={() => setLimit(compact ? 6 : 60)}>{t('common.less')}</button>}
            </div>
          </>
        ))}

        {view === 'calendar' && (
          <>
            <div className="hint">{t('res.calendarHint')}</div>
            <CalendarHeatmap data={calData} start={range[0] || Object.keys(calData).sort()[0] || ''} end={range[1] || Object.keys(calData).sort().at(-1) || ''}
              selected={f.day} onPick={(d) => { set({ day: d }); if (d) setView('list'); }} maxMonths={compact ? 4 : 13} />
          </>
        )}

        {view === 'programs' && (
          <>
            <div className="hint">{t('res.matrixHint')}</div>
            <div className="table-wrap">
              <table className="table matrix">
                <thead><tr><th>{t('common.program')}</th>{CABINS.map((c) => <th key={c} className="num"><CabinBadge cabin={c} /></th>)}</tr></thead>
                <tbody>
                  {matrix.list.map(([src, cells]) => (
                    <tr key={src}>
                      <td><ProgramBadge code={src} full /></td>
                      {CABINS.map((c) => {
                        const cell = cells[c];
                        return (
                          <td key={c} className={cls('num matrix-cell', cell && 'has', cell && matrix.colMin[c] === cell.min && 'best')}
                            onClick={() => cell && (set({ sources: [src], sourceMode: 'include', cabins: [c] }), setView('list'))}>
                            {cell ? <><span className="miles">{fmtMiles(cell.min)}</span><span className="muted small"> ×{cell.n}</span></> : <span className="dim">—</span>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {view === 'map' && <MapView markers={mapData.markers} arcs={mapData.arcs} height={compact ? 320 : 480} />}

        {view === 'roundtrip' && hasRt && (
          <>
            <div className="hint">
              {t('res.roundTripCounts', { out: total, back: roundTrip!.returnSummary.total })}
              {roundTrip!.returnWindow && <> · {t('res.returnSearched', { start: fmtDate(roundTrip!.returnWindow.startDate, lang), end: fmtDate(roundTrip!.returnWindow.endDate, lang) })}</>}
              {!query.roundTrip?.maxNights && roundTrip!.maxNights && <> · {t('res.defaultMaxNights', { n: roundTrip!.maxNights })}</>}
            </div>
            <div className="roundtrip-legs">
              {(['out', 'ret'] as const).map((direction) => {
                const legRows = direction === 'out' ? roundTripLegs.out : compatibleReturns;
                const title = t(direction === 'out' ? 'res.outbound' : 'res.return');
                const filters = legFilters[direction];
                const allLegRows = direction === 'out' ? rows : roundTrip!.returnRows;
                const origins = [...new Set(allLegRows.map((r) => r.origin))].sort();
                const destinations = [...new Set(allLegRows.map((r) => r.destination))].sort();
                const singleDestination = query.destinations.length === 1;
                return (
                  <section className={cls('roundtrip-leg', direction === 'ret' && 'roundtrip-leg-return')} key={direction} aria-label={title}>
                    <div className="roundtrip-leg-head">
                      <h3>{title}</h3>
                      <span className="muted small">{t('res.loadedMatches', { n: legRows.length })}</span>
                    </div>
                    <div className="roundtrip-leg-filters">
                      <div className="roundtrip-airport-pair">
                      {(!singleDestination || direction === 'out') && <label>{t('common.from')}<span className="roundtrip-airport-control"><select className="input" aria-label={`${title} · ${t('common.from')}`} value={filters.origin}
                        onChange={(e) => setLegFilter(direction, { origin: e.target.value })}>
                        <option value="">{t('common.all')}</option>
                        {origins.map((code) => <option key={code} value={code}>{code} · {airportCity(code)}</option>)}
                      </select></span></label>}
                      {(!singleDestination || direction === 'ret') && <label>{t('common.to')}<span className="roundtrip-airport-control"><select className="input" aria-label={`${title} · ${t('common.to')}`} value={filters.destination}
                        onChange={(e) => setLegFilter(direction, { destination: e.target.value })}>
                        <option value="">{t('common.all')}</option>
                        {destinations.map((code) => <option key={code} value={code}>{code} · {airportCity(code)}</option>)}
                      </select></span></label>}
                      </div>
                      <div className="roundtrip-date-window"><span>{t(direction === 'out' ? 'search.outboundWindow' : 'search.returnWindow')}</span>
                      <div className="roundtrip-date-pair">
                      <input className="input" type="date" aria-label={`${title} · ${t('common.start')}`} value={filters.startDate}
                        onChange={(e) => setLegFilter(direction, { startDate: e.target.value,
                          ...(filters.endDate && e.target.value > filters.endDate ? { endDate: e.target.value } : {}) })} />
                      <input className="input" type="date" aria-label={`${title} · ${t('common.end')}`} value={filters.endDate} min={filters.startDate || undefined}
                        onChange={(e) => setLegFilter(direction, { endDate: e.target.value,
                          ...(e.target.value && filters.startDate > e.target.value ? { startDate: e.target.value } : {}) })} />
                      </div></div>
                      {Object.values(filters).some(Boolean) && <button type="button" className="btn btn-xs btn-ghost"
                        onClick={() => setLegFilter(direction, emptyLegFilters())}>{t('common.reset')}</button>}
                    </div>
                    {legRows.length === 0 ? <p className="roundtrip-leg-empty">{t(direction === 'ret' && selectedOutbound ? 'res.noCompatibleReturns' : 'res.noLegResults')}</p> : (
                      <>
                        <div className="roundtrip-leg-list">
                          {legRows.slice(0, legLimits[direction]).map((r) => {
                            const nights = direction === 'ret' && selectedOutbound
                              ? compatibleStay(selectedOutbound, r, query.roundTrip?.minNights ?? 1, query.roundTrip?.maxNights ?? roundTrip?.maxNights ?? 60)
                              : undefined;
                            return (
                            <div className={cls('roundtrip-leg-item', direction === 'out' && selectedOutbound?.key === r.key && 'selected')} key={r.key}>
                            <button type="button" className="roundtrip-leg-row" aria-pressed={direction === 'out' ? selectedOutbound?.key === r.key : undefined} disabled={direction === 'ret' && !selectedOutbound} onClick={() => {
                              if (direction === 'out') {
                                setOutbound({ key: r.key, rows });
                                setLegLimits((v) => ({ ...v, ret: 6 }));
                              } else if (selectedOutbound) openBookings(selectedOutbound, r);
                            }}>
                              <span className="roundtrip-leg-top">
                                <span><strong>{fmtDate(r.date, lang)}</strong> <span className="mono"><span title={airportTitle(r.origin)}>{r.origin}</span> → <span title={airportTitle(r.destination)}>{r.destination}</span></span>{nights !== undefined && <span className="roundtrip-stay"> · {t(nights === 1 ? 'res.stayNight' : 'res.stayNights', { n: nights })}</span>}</span>
                                <span className="roundtrip-leg-price">
                                  <strong>{fmtMiles(r.miles)} {t('common.miles').toLowerCase()}</strong>
                                  <span className="muted small">{rowTaxesUnknown(r) ? t('sl.taxesUnknown') : `+ ${r.taxesEstimated ? `(${t('cash.estimated')}) ${fmtUsdExact(r.taxesUsd)}` : fmtUsd(r.taxesUsd)}`}</span>
                                  <span className="muted small">{r.seatsKnown ? `${r.seats} ${t(r.seats === 1 ? 'common.seat' : 'common.seats').toLowerCase()}` : t('res.seatsUnknown')}</span>
                                </span>
                              </span>
                              <span className="roundtrip-leg-meta">
                                <ProgramBadge code={r.source} /> <CabinBadge cabin={r.cabin} short /> {r.direct && <span className="tag ok">{t('common.nonstop')}</span>}
                                <span className="muted small">{t('res.flightTime')}: {itineraryDuration(r.trips, !!query.directOnly || f.directOnly) ?? t('res.notProvided')}</span>
                                <span className="muted small" title={r.updatedAt || undefined}>{t('res.lastUpdated')}: {relTime(r.updatedAt, lang)}</span>
                              </span>
                            </button>
                            <button type="button" className="btn btn-xs btn-ghost roundtrip-details" onClick={() => openDetails(r)}>{t('common.details')}</button>
                            <SeatsLiveButton row={r} cabins={effectiveQuery().cabins ?? []} minSeats={effectiveQuery().minSeats} maxStops={query.directOnly || f.directOnly ? 0 : query.maxStops} minCabinPct={query.mixedCabinPct} />
                            {r.source === 'alaska' && <AlaskaLiveButton icon target={{ origin: r.origin, destination: r.destination, date: r.date, adults: effectiveQuery().minSeats }} />}
                            </div>
                          ); })}
                        </div>
                        {legLimits[direction] < legRows.length && <div className="roundtrip-leg-more"><button type="button" className="btn btn-sm" onClick={() => setLegLimits((v) => ({ ...v, [direction]: v[direction] + 6 }))}>{t('res.moreLeg', { leg: title })}</button></div>}
                      </>
                    )}
                  </section>
                );
              })}
            </div>
            <p className="hint roundtrip-independent">{t(selectedOutbound ? 'res.chooseReturn' : 'res.chooseOutbound')}</p>
            <p className="hint roundtrip-independent">{t('res.bookingSelectionHint')}</p>
            <p className="hint roundtrip-independent">{t('res.durationHint')}</p>
            {combos.length === 0 ? (
              <Empty title={t(roundTrip!.returnSummary.total === 0 ? 'res.noReturnFlights' : roundTrip!.combos.length ? 'res.noFilteredCombos' : 'res.noRoundTrips')}>
                <p className="muted small">{t(roundTrip!.returnSummary.total === 0 ? 'res.noReturnHint' : 'res.noRoundTripsHint')}</p>
              </Empty>
            ) : (
              <>
                <div className="hint">{t('res.combos')}</div>
                <div className="table-wrap">
                  <table className="table combos">
                    <thead><tr>
                      <ComboSortTh k="outbound">{t('res.outbound')}</ComboSortTh>
                      <ComboSortTh k="return">{t('res.return')}</ComboSortTh>
                      <ComboSortTh k="nights" numeric>{t('common.nights')}</ComboSortTh>
                      <ComboSortTh k="cabin">{t('common.cabin')}</ComboSortTh>
                      <ComboSortTh k="programs">{t('common.programs')}</ComboSortTh>
                      <ComboSortTh k="total" numeric>{t('res.total')}</ComboSortTh>
                      <ComboSortTh k="taxes" numeric>{t('common.taxes')}</ComboSortTh>
                      <th>{t('common.details')}</th><th />
                    </tr></thead>
                    <tbody>
                      {combos.slice(0, limit).map((c) => {
                        const key = `${c.outKey}|${c.retKey}|${c.cabin}`;
                        const expanded = !!expandedCombos[key];
                        const panelId = `${comboDetailsId}-${encodeURIComponent(key)}`;
                        return <Fragment key={key}>
                        <tr className={cls(expanded && 'combo-row-expanded')}>
                          <td className="nowrap clickable" onClick={() => openDetails(c.out!)}>{fmtDate(c.out!.date, lang)} <span className="mono small muted">{c.out!.origin}→{c.out!.destination}</span></td>
                          <td className="nowrap clickable" onClick={() => openDetails(c.ret!)}>{fmtDate(c.ret!.date, lang)} <span className="mono small muted">{c.ret!.origin}→{c.ret!.destination}</span></td>
                          <td className="num">{c.nights}</td>
                          <td><CabinBadge cabin={c.cabin} /></td>
                          <td className="nowrap"><ProgramBadge code={c.out!.source} />{c.ret!.source !== c.out!.source && <> + <ProgramBadge code={c.ret!.source} /></>}</td>
                          <td className="num"><MilesWithChart miles={c.totalMiles} parts={[{ source: c.out!.source, miles: c.out!.miles }, { source: c.ret!.source, miles: c.ret!.miles }]} /></td>
                          <td className="num muted" title={c.out!.taxesRouteEstimated || c.ret!.taxesRouteEstimated ? t('res.routeTaxEstimateHint') : undefined}>{rowTaxesUnknown(c.out!) || rowTaxesUnknown(c.ret!) ? t('sl.taxesUnknown') : c.out!.taxesEstimated || c.ret!.taxesEstimated ? fmtUsdExact(c.totalTaxesUsd) : fmtUsd(c.totalTaxesUsd)}</td>
                          <td><button type="button" className={cls('btn btn-xs combo-details-toggle', expanded && 'on')}
                            aria-expanded={expanded} aria-controls={panelId}
                            onClick={() => setExpandedCombos((current) => ({ ...current, [key]: !current[key] }))}>
                            {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}{t('common.details')}
                          </button></td>
                          <td className="actions">
                            <button className="btn btn-xs btn-ghost" onClick={() => openDetails(c.out!)}>{t('res.outbound')}</button>
                            <button className="btn btn-xs btn-ghost" onClick={() => openDetails(c.ret!)}>{t('res.return')}</button>
                          </td>
                        </tr>
                        {key in expandedCombos && <tr className="combo-detail-row" hidden={!expanded} id={panelId}>
                          <td colSpan={9}><RoundTripDetails out={rows.find((r) => r.key === c.outKey)!} ret={roundTrip!.returnRows.find((r) => r.key === c.retKey)!} minSeats={cashMinSeats} maxStops={cashStops} minCabinPct={query.mixedCabinPct} onTaxes={(leg, tax) => updateSelectedTax(key, leg, tax)} /></td>
                        </tr>}
                        </Fragment>;
                      })}
                    </tbody>
                  </table>
                </div>
                {limit < combos.length && <div className="table-foot"><button className="btn btn-sm" onClick={() => setLimit(limit + 20)}>{t('common.more')}</button></div>}
              </>
            )}
          </>
        )}
      </div>

      {(props.warnings?.length || props.meta) ? (
        <div className="results-foot">
          {props.meta && <span>{props.meta.calls} {t('common.calls')} · {props.meta.cached} {t('common.cached')} · {(props.meta.tookMs / 1000).toFixed(1)}s</span>}
          {!!props.meta?.staleResults && <span className="warn-text">{t('search.staleResults', { n: props.meta.staleResults })}</span>}
          {props.warnings?.map((w) => <span key={w} className="warn-text">⚠ {w}</span>)}
        </div>
      ) : null}

      <TripDetailsModal target={details} onClose={() => setDetails(null)}
        onWatch={(row) => { setDetails(null); if (row) setWatch({ kind: 'flight', query: { ...effectiveQuery(), origins: [row.origin], destinations: [row.destination], cabins: row.cabin ? [row.cabin] : query.cabins }, name: `${row.origin} → ${row.destination}${row.cabin ? ` · ${t(`cabin.${row.cabin}`)}` : ''}` }); }} />
      <WatchDialog draft={watch} onClose={() => setWatch(null)} />
    </div>
  );
}
