import { cachedSearch, bulkAvailability, getTrips, roomsRequest, type RawAvailability, type RawTrip, type MultiPage } from './seatsClient.ts';
import { resolvePlace, getAirport, seatsRegionOf, distanceMiles, type Place } from './airports.ts';
import { CABINS, CABIN_LETTER, PROGRAM_BY_CODE, type Cabin } from './reference/programs.ts';
import { AIRCRAFT_PATTERNS, airlineName } from './reference/airlines.ts';
import { annotateAviosChart, type RowChart } from './avios.ts';
import { getSettings, type Settings } from './settings.ts';
import { db } from './db.ts';
import { addDays, todayIso, toUsd, weekday, median, daysBetween } from './util.ts';
import { pruneDirectSearch } from './directRoutes.ts';
import { applyQatarRowTaxes, hasQatarFeeRoute } from './awardTaxes.ts';

export type SortKey = 'miles' | 'value' | 'date' | 'taxes' | 'seats' | 'duration' | 'updated';

export interface FlightQuery {
  origins: string[];
  destinations: string[];
  startDate?: string;
  endDate?: string;
  cabins?: Cabin[];
  sources?: string[];
  excludeSources?: string[];
  banks?: string[];
  carriers?: string[];
  directOnly?: boolean;
  minSeats?: number;
  maxMiles?: number;
  maxDataAgeHours?: number;
  maxTaxes?: number;
  maxStops?: number;
  maxDurationHours?: number;
  departAfter?: number;
  departBefore?: number;
  aircraft?: string[];
  weekdays?: number[];
  mixedCabinPct?: number;
  includeFiltered?: boolean;
  includeTrips?: boolean;
  sort?: SortKey;
  roundTrip?: { startDate?: string; endDate?: string; minNights?: number; maxNights?: number } | null;
  limit?: number;
  maxPages?: number;
  force?: boolean;
  /** Skip writing this run to the search history (used by background watches). */
  noHistory?: boolean;
}

export interface TripSegment {
  flightNumber: string; origin: string; destination: string; departsAt: string; arrivesAt: string;
  departsAtUtc?: string; arrivesAtUtc?: string;
  durationMin?: number; aircraft: string; aircraftCode: string; fareClass: string; distance: number; cabin?: string;
}

export interface TripSummary {
  id: string; departsAt: string; arrivesAt: string; durationMin: number; stops: number; connections: string[];
  flightNumbers: string[]; carriers: string[]; aircraft: string[]; fareClasses: string[]; miles: number; taxes: number;
  taxesCurrency: string; taxesKnown?: boolean; seats: number; cabin: Cabin; mixedCabinPct?: number; distance?: number; segments?: TripSegment[];
  qatarFee?: import('./reference/qatarFees.ts').QatarFeeEstimate;
}

export interface FlightRow {
  key: string; availabilityId: string; date: string; origin: string; destination: string; originRegion: string;
  destinationRegion: string; distance: number; source: string; cabin: Cabin; miles: number; taxes: number;
  taxesCurrency: string; taxesUsd: number; taxesEstimated?: boolean; taxesRouteEstimated?: boolean; seats: number; seatsKnown: boolean; airlines: string[]; direct: boolean;
  directMiles?: number; directTaxes?: number; updatedAt: string; ageHours: number; valueUsd: number;
  nonstop?: Pick<FlightRow, 'miles' | 'taxes' | 'taxesCurrency' | 'taxesUsd' | 'seats' | 'seatsKnown' | 'airlines' | 'valueUsd'>;
  dealRatio?: number; deal?: 'great' | 'good'; trips?: TripSummary[]; affordable?: { via: string; balance: number }[];
  /** Avios award-chart price for this route (Avios programs only). */
  chart?: RowChart;
  liveObservation?: { taxes?: string; taxesKnown: boolean; warnings: string[] };
}

export const MAX_AVAILABILITY_AGE_MS = 5 * 24 * 60 * 60_000;

export function filterFreshAvailability<T extends { UpdatedAt: string }>(items: T[], now = Date.now(), maxAgeMs = MAX_AVAILABILITY_AGE_MS) {
  const fresh: T[] = [];
  let stale = 0;
  for (const item of items) {
    const updatedAt = Date.parse(item.UpdatedAt);
    if (!Number.isFinite(updatedAt) || now - updatedAt > maxAgeMs) stale++;
    else fresh.push(item);
  }
  return { items: fresh, stale };
}

export interface ResolvedSide { input: string; place: Place | null; codes: string[] }

export interface FlightSummary {
  total: number;
  cheapest?: FlightRow;
  bestValue?: FlightRow;
  earliest?: FlightRow;
  byCabin: Partial<Record<Cabin, { count: number; minMiles: number; key: string }>>;
  byProgram: { source: string; count: number; minMiles: number; minByCabin: Partial<Record<Cabin, number>> }[];
  byDate: Record<string, Partial<Record<Cabin, number>>>;
  byDestination: { code: string; count: number; minMiles: number; cabin: Cabin; key: string; date: string; source: string }[];
  directCount: number;
  dateRange: [string, string] | null;
  airlines: { code: string; name: string; count: number }[];
}

export interface FlightSearchResult {
  query: FlightQuery;
  resolved: { origins: ResolvedSide[]; destinations: ResolvedSide[]; startDate: string; endDate: string };
  rows: FlightRow[];
  totalRows: number;
  summary: FlightSummary;
  roundTrip?: RoundTripResult;
  meta: { calls: number; cached: number; pages: number; hasMore: boolean; fetchedAt: number; tookMs: number; warnings: string[]; staleResults: number };
}

export interface RoundTripCombo { outKey: string; retKey: string; nights: number; totalMiles: number; totalTaxesUsd: number; totalValueUsd: number; cabin: Cabin }
export interface RoundTripResult {
  returnRows: FlightRow[]; combos: RoundTripCombo[]; returnSummary: FlightSummary;
  returnWindow?: { startDate: string; endDate: string }; maxNights?: number;
}

// ---------- normalization ----------

const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v) || 0);
const splitCodes = (s: unknown): string[] => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);

function normCabin(c: string): Cabin {
  const l = c.toLowerCase();
  if (l.startsWith('prem')) return 'premium';
  if (l.startsWith('bus')) return 'business';
  if (l.startsWith('fir')) return 'first';
  return 'economy';
}

export function normalizeTrip(t: RawTrip): TripSummary {
  const segs = t.AvailabilitySegments?.slice().sort((a, b) => a.Order - b.Order);
  return {
    id: t.ID, departsAt: t.DepartsAt, arrivesAt: t.ArrivesAt, durationMin: t.TotalDuration, stops: t.Stops,
    connections: t.Connections ?? (segs ? segs.slice(0, -1).map((s) => s.DestinationAirport) : []),
    flightNumbers: splitCodes(t.FlightNumbers), carriers: [...new Set(splitCodes(t.Carriers))],
    aircraft: t.Aircraft ?? segs?.map((s) => s.AircraftName) ?? [], fareClasses: t.FareClasses ?? segs?.map((s) => s.FareClass) ?? [],
    miles: t.MileageCost, taxes: t.TotalTaxes / 100, taxesCurrency: t.TaxesCurrency || 'USD', seats: t.RemainingSeats,
    cabin: normCabin(t.Cabin), mixedCabinPct: t.MixedCabinPct, distance: t.TotalSegmentDistance,
    segments: segs?.map((s) => ({
      flightNumber: s.FlightNumber, origin: s.OriginAirport, destination: s.DestinationAirport, departsAt: s.DepartsAt,
      arrivesAt: s.ArrivesAt, durationMin: s.Duration, aircraft: s.AircraftName, aircraftCode: s.AircraftCode,
      fareClass: s.FareClass, distance: s.Distance, cabin: s.Cabin,
    })),
  };
}

export function normalizeAvailability(a: RawAvailability, cabins: Cabin[] | undefined, settings: Settings, opts: { useRaw?: boolean; directOnly?: boolean } = {}): FlightRow[] {
  const rows: FlightRow[] = [];
  const now = Date.now();
  const trips = (a.AvailabilityTrips ?? []).map(normalizeTrip);
  for (const cabin of cabins?.length ? cabins : CABINS) {
    const L = CABIN_LETTER[cabin];
    const raw = opts.useRaw ? 'Raw' : '';
    if (!a[`${L}Available${raw}`]) continue;
    const direct = !!a[`${L}Direct${raw}`];
    if (opts.directOnly && !direct) continue;
    let miles = num(a[`${L}MileageCost${raw}`]);
    let taxes = num(a[`${L}TotalTaxes${raw}`]) / 100;
    let seats = num(a[`${L}RemainingSeats${raw}`]);
    let airlines = splitCodes(a[`${L}Airlines${raw}`]);
    const directMiles = num(a[`${L}DirectMileageCost${raw}`]) || undefined;
    const directTaxes = directMiles ? num(a[`${L}DirectTotalTaxes${raw}`]) / 100 : undefined;
    const directSeats = num(a[`${L}DirectRemainingSeats${raw}`]);
    const directAirlines = splitCodes(a[`${L}DirectAirlines${raw}`]);
    if (opts.directOnly && directMiles) {
      miles = directMiles;
      taxes = directTaxes ?? taxes;
      seats = directSeats;
      airlines = directAirlines;
    }
    if (!miles) continue;
    const currency = a.TaxesCurrency || 'USD';
    const taxesUsd = toUsd(taxes, currency);
    const cpp = settings.valuations[a.Source] ?? PROGRAM_BY_CODE[a.Source]?.cpp ?? 1.2;
    const cabinTrips = trips.filter((t) => t.cabin === cabin);
    rows.push({
      key: `${a.ID}:${L}`, availabilityId: a.ID, date: a.Date, origin: a.Route.OriginAirport, destination: a.Route.DestinationAirport,
      originRegion: a.Route.OriginRegion, destinationRegion: a.Route.DestinationRegion,
      distance: a.Route.Distance || distanceMiles(a.Route.OriginAirport, a.Route.DestinationAirport) || 0,
      source: a.Source, cabin, miles, taxes, taxesCurrency: currency, taxesUsd, seats,
      seatsKnown: seats > 0, airlines, direct, directMiles, directTaxes,
      updatedAt: a.UpdatedAt, ageHours: Math.max(0, (now - Date.parse(a.UpdatedAt)) / 3_600_000),
      valueUsd: Math.round(miles * cpp) / 100 + taxesUsd,
      nonstop: direct && directMiles ? {
        miles: directMiles, taxes: directTaxes ?? 0, taxesCurrency: currency,
        taxesUsd: toUsd(directTaxes ?? 0, currency), seats: directSeats, seatsKnown: directSeats > 0,
        airlines: directAirlines, valueUsd: Math.round(directMiles * cpp) / 100 + toUsd(directTaxes ?? 0, currency),
      } : undefined,
      trips: cabinTrips.length ? cabinTrips.sort((x, y) => x.miles - y.miles || x.durationMin - y.durationMin) : undefined,
    });
  }
  return rows;
}

// ---------- filtering / sorting ----------

export function needsTrips(q: FlightQuery): boolean {
  return !!(q.includeTrips || (q.minSeats != null && q.minSeats > 1) || q.maxStops !== undefined || q.maxDurationHours || q.departAfter !== undefined || q.departBefore !== undefined || q.aircraft?.length);
}

function localHour(iso: string): number {
  return Number(iso.slice(11, 13)) + Number(iso.slice(14, 16)) / 60;
}

export function tripMatches(t: TripSummary, q: FlightQuery, onReject?: (reason: FlightFilterReason) => void): boolean {
  const reject = (reason: FlightFilterReason) => { onReject?.(reason); return false; };
  if (q.maxStops !== undefined && t.stops > q.maxStops) return reject('stops');
  if (q.maxDurationHours && t.durationMin > q.maxDurationHours * 60) return reject('duration');
  if (q.departAfter !== undefined || q.departBefore !== undefined) {
    if (!t.departsAt) return reject('departure');
    const h = localHour(t.departsAt);
    if (!Number.isFinite(h)) return reject('departure');
    if (q.departAfter !== undefined && q.departBefore !== undefined && q.departAfter > q.departBefore) {
      if (h < q.departAfter && h > q.departBefore) return reject('departure');
    } else {
      if (q.departAfter !== undefined && h < q.departAfter) return reject('departure');
      if (q.departBefore !== undefined && h > q.departBefore) return reject('departure');
    }
  }
  if (q.aircraft?.length) {
    const pats = AIRCRAFT_PATTERNS.filter((p) => q.aircraft!.some((a) => a.toLowerCase() === p.label.toLowerCase()));
    if (pats.length && !t.aircraft.some((ac) => pats.some((p) => p.match.test(ac)))) return reject('aircraft');
  }
  if (q.minSeats && t.seats > 0 && t.seats < q.minSeats) return reject('seats');
  if (q.maxMiles && t.miles > q.maxMiles) return reject('miles');
  if (q.carriers?.length && !t.carriers.some((c) => q.carriers!.includes(c))) return reject('carrier');
  return true;
}

export type FlightFilterReason = 'date' | 'program' | 'cabin' | 'weekday' | 'carrier' | 'itinerary' | 'miles' | 'taxes' | 'seats' | 'stops' | 'duration' | 'departure' | 'aircraft';

export function filterRows(rows: FlightRow[], q: FlightQuery, start: string, end: string, onReject?: (reason: FlightFilterReason) => void): FlightRow[] {
  const allowedSources = effectiveSources(q);
  const tripFilters = q.maxStops !== undefined || !!q.maxDurationHours || q.departAfter !== undefined || q.departBefore !== undefined || !!q.aircraft?.length;
  const out: FlightRow[] = [];
  for (const r of rows) {
    if (r.date < start || r.date > end) { onReject?.('date'); continue; }
    if (allowedSources && !allowedSources.includes(r.source)) { onReject?.('program'); continue; }
    if (q.excludeSources?.includes(r.source)) { onReject?.('program'); continue; }
    if (q.cabins?.length && !q.cabins.includes(r.cabin)) { onReject?.('cabin'); continue; }
    if (q.weekdays?.length && !q.weekdays.includes(weekday(r.date))) { onReject?.('weekday'); continue; }
    if (q.carriers?.length && !r.airlines.some((c) => q.carriers!.includes(c))) { onReject?.('carrier'); continue; }
    if (tripFilters || (q.minSeats != null && q.minSeats > 1 && r.trips?.length)) {
      if (!r.trips) { onReject?.('itinerary'); continue; }
      let reason: FlightFilterReason = 'itinerary';
      const ok = r.trips.filter((t) => {
        if (q.directOnly && t.stops !== 0) { reason = 'stops'; return false; }
        return tripMatches(t, q, (rejected) => { reason = rejected; });
      });
      if (!ok.length) { onReject?.(reason); continue; }
      r.trips = ok;
      const best = ok.reduce((a, b) => (a.miles < b.miles || (a.miles === b.miles && a.seats >= b.seats) ? a : b));
      if (best.miles > r.miles) {
        const oldMiles = r.miles;
        const oldTaxes = r.taxesUsd;
        r.miles = best.miles;
        r.taxes = best.taxes;
        r.taxesCurrency = best.taxesCurrency;
        r.taxesUsd = toUsd(best.taxes, best.taxesCurrency);
        r.valueUsd = (r.valueUsd - oldTaxes) * best.miles / oldMiles + r.taxesUsd;
        r.taxesEstimated = false;
        r.seats = best.seats;
        r.seatsKnown = best.seats > 0;
      }
    }
    applyQatarRowTaxes(r, !!q.directOnly);
    if (q.maxMiles && r.miles > q.maxMiles) { onReject?.('miles'); continue; }
    if (q.maxTaxes !== undefined && q.maxTaxes !== null && r.taxesUsd > q.maxTaxes) { onReject?.('taxes'); continue; }
    if (q.minSeats && q.minSeats > 1 && r.seatsKnown && r.seats < q.minSeats) { onReject?.('seats'); continue; }
    out.push(r);
  }
  return out;
}

export function effectiveSources(q: FlightQuery): string[] | undefined {
  if (q.banks?.length) throw Object.assign(new Error('Bank transfer filters are no longer supported. Select mileage programmes instead.'), { status: 400, code: 'bank_filter_removed' });
  return q.sources?.length ? [...q.sources] : undefined;
}

export function sortRows(rows: FlightRow[], sort: SortKey = 'miles'): FlightRow[] {
  const minDur = (r: FlightRow) => (r.trips?.length ? Math.min(...r.trips.map((t) => t.durationMin)) : Number.MAX_SAFE_INTEGER);
  const cmp: Record<SortKey, (a: FlightRow, b: FlightRow) => number> = {
    miles: (a, b) => a.miles - b.miles || a.taxesUsd - b.taxesUsd || a.date.localeCompare(b.date),
    value: (a, b) => a.valueUsd - b.valueUsd || a.miles - b.miles,
    date: (a, b) => a.date.localeCompare(b.date) || a.miles - b.miles,
    taxes: (a, b) => a.taxesUsd - b.taxesUsd || a.miles - b.miles,
    seats: (a, b) => b.seats - a.seats || a.miles - b.miles,
    duration: (a, b) => minDur(a) - minDur(b) || a.miles - b.miles,
    updated: (a, b) => a.ageHours - b.ageHours,
  };
  return rows.sort(cmp[sort] ?? cmp.miles);
}

export function annotateDeals(rows: FlightRow[]) {
  const groups = new Map<string, number[]>();
  const regionGroups = new Map<string, number[]>();
  for (const r of rows) {
    const g = `${r.origin}-${r.destination}-${r.cabin}`;
    const rg = `${r.originRegion}-${r.destinationRegion}-${r.cabin}-${Math.round(r.distance / 1500)}`;
    groups.set(g, [...(groups.get(g) ?? []), r.miles]);
    regionGroups.set(rg, [...(regionGroups.get(rg) ?? []), r.miles]);
  }
  const med = new Map([...groups].map(([k, v]) => [k, v.length >= 5 ? median(v) : 0]));
  const rmed = new Map([...regionGroups].map(([k, v]) => [k, v.length >= 5 ? median(v) : 0]));
  for (const r of rows) {
    const m = med.get(`${r.origin}-${r.destination}-${r.cabin}`) || rmed.get(`${r.originRegion}-${r.destinationRegion}-${r.cabin}-${Math.round(r.distance / 1500)}`) || 0;
    if (!m) continue;
    r.dealRatio = Math.round((r.miles / m) * 100) / 100;
    if (r.dealRatio <= 0.7) r.deal = 'great';
    else if (r.dealRatio <= 0.85) r.deal = 'good';
  }
}

export function annotateAffordability(rows: FlightRow[], settings: Settings) {
  const bal = settings.balances ?? {};
  if (!Object.values(bal).some((v) => v > 0)) return;
  for (const r of rows) {
    const opts: { via: string; balance: number }[] = [];
    if ((bal[r.source] ?? 0) >= r.miles) opts.push({ via: r.source, balance: bal[r.source] });
    if (opts.length) r.affordable = opts;
  }
}

export function summarize(rows: FlightRow[]): FlightSummary {
  const s: FlightSummary = { total: rows.length, byCabin: {}, byProgram: [], byDate: {}, byDestination: [], directCount: 0, dateRange: null, airlines: [] };
  if (!rows.length) return s;
  const programs = new Map<string, FlightSummary['byProgram'][number]>();
  const dests = new Map<string, FlightSummary['byDestination'][number]>();
  const airlines = new Map<string, number>();
  let first = rows[0].date, last = rows[0].date;
  for (const r of rows) {
    if (!s.cheapest || r.miles < s.cheapest.miles || (r.miles === s.cheapest.miles && r.taxesUsd < s.cheapest.taxesUsd)) s.cheapest = r;
    if (!s.bestValue || r.valueUsd < s.bestValue.valueUsd) s.bestValue = r;
    if (!s.earliest || r.date < s.earliest.date || (r.date === s.earliest.date && r.miles < s.earliest.miles)) s.earliest = r;
    const bc = s.byCabin[r.cabin];
    if (!bc) s.byCabin[r.cabin] = { count: 1, minMiles: r.miles, key: r.key };
    else { bc.count++; if (r.miles < bc.minMiles) { bc.minMiles = r.miles; bc.key = r.key; } }
    const p = programs.get(r.source) ?? { source: r.source, count: 0, minMiles: Infinity, minByCabin: {} };
    p.count++;
    p.minMiles = Math.min(p.minMiles, r.miles);
    p.minByCabin[r.cabin] = Math.min(p.minByCabin[r.cabin] ?? Infinity, r.miles);
    programs.set(r.source, p);
    const day = (s.byDate[r.date] ??= {});
    day[r.cabin] = Math.min(day[r.cabin] ?? Infinity, r.miles);
    const d = dests.get(r.destination);
    if (!d) dests.set(r.destination, { code: r.destination, count: 1, minMiles: r.miles, cabin: r.cabin, key: r.key, date: r.date, source: r.source });
    else { d.count++; if (r.miles < d.minMiles) Object.assign(d, { minMiles: r.miles, cabin: r.cabin, key: r.key, date: r.date, source: r.source }); }
    if (r.direct) s.directCount++;
    for (const a of r.airlines) airlines.set(a, (airlines.get(a) ?? 0) + 1);
    if (r.date < first) first = r.date;
    if (r.date > last) last = r.date;
  }
  s.byProgram = [...programs.values()].sort((a, b) => a.minMiles - b.minMiles);
  s.byDestination = [...dests.values()].sort((a, b) => a.minMiles - b.minMiles);
  s.dateRange = [first, last];
  s.airlines = [...airlines].sort((a, b) => b[1] - a[1]).map(([code, count]) => ({ code, name: airlineName(code), count }));
  return s;
}

// ---------- orchestration ----------

export function resolveSide(inputs: string[]): ResolvedSide[] {
  return inputs.map((input) => {
    const place = resolvePlace(input) ?? null;
    return { input, place, codes: place ? place.airports : /^[A-Za-z]{3}$/.test(input) ? [input.toUpperCase()] : [] };
  });
}

function uniqueCodes(sides: ResolvedSide[]): string[] {
  return [...new Set(sides.flatMap((s) => s.codes))];
}

export function defaultDates(q: Pick<FlightQuery, 'startDate' | 'endDate'>, settings: Settings): { start: string; end: string } {
  const today = todayIso();
  let start = q.startDate && q.startDate >= today ? q.startDate : today;
  let end = q.endDate ?? addDays(start, settings.defaultWindowDays);
  if (end < start) end = start;
  const maxEnd = addDays(today, 365);
  if (end > maxEnd) end = maxEnd;
  if (start > maxEnd) start = maxEnd;
  return { start, end };
}

function recordObservations(rows: FlightRow[]) {
  if (!rows.length) return;
  const observedAt = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  const best = new Map<string, FlightRow>();
  for (const r of rows) {
    const k = `${r.origin}|${r.destination}|${r.date}|${r.cabin}|${r.source}`;
    const b = best.get(k);
    if (!b || r.miles < b.miles) best.set(k, r);
  }
  const stmt = db.prepare('INSERT OR REPLACE INTO observations (observed_at, origin, destination, date, cabin, source, miles, taxes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  db.exec('BEGIN');
  try {
    for (const r of best.values()) stmt.run(observedAt, r.origin, r.destination, r.date, r.cabin, r.source, r.miles, r.taxesUsd);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

const HISTORY_VOLATILE = new Set(['force', 'limit', 'noHistory', 'skip']);
const HISTORY_MAX = 500;

/** Stable JSON for a query: volatile flags dropped, keys sorted, empty values removed — so re-runs dedupe. */
export function historyKey(query: unknown): string {
  const norm = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v).sort()) {
        const x = (v as Record<string, unknown>)[k];
        if (HISTORY_VOLATILE.has(k) || x === undefined || x === null || x === '' || (Array.isArray(x) && !x.length)) continue;
        out[k] = norm(x);
      }
      return out;
    }
    return v;
  };
  return JSON.stringify(norm(query));
}

export function recordSearch(kind: string, label: string, query: unknown, count: number, best?: unknown) {
  const key = historyKey(query);
  db.prepare('DELETE FROM searches WHERE kind = ? AND query = ?').run(kind, key);
  db.prepare('INSERT INTO searches (created_at, kind, label, query, result_count, best) VALUES (?, ?, ?, ?, ?, ?)')
    .run(Date.now(), kind, label, key, count, best ? JSON.stringify(best) : null);
  db.prepare('DELETE FROM searches WHERE id NOT IN (SELECT id FROM searches ORDER BY created_at DESC LIMIT ?)').run(HISTORY_MAX);
}

async function runOneWay(q: FlightQuery, origins: string[], destinations: string[], start: string, end: string, settings: Settings) {
  if (q.directOnly) {
    const pruned = pruneDirectSearch(origins, destinations);
    origins = pruned.origins; destinations = pruned.destinations;
  }
  if (!origins.length || !destinations.length) {
    return {
      rows: [], stale: 0,
      res: { items: [], calls: 0, cached: 0, pages: 0, hasMore: false, fetchedAt: Date.now() } satisfies MultiPage<RawAvailability>,
    };
  }
  const sources = effectiveSources(q);
  const feeRoutes = origins.length * destinations.length <= 30 && !q.excludeSources?.includes('qatar')
    && (!sources?.length || sources.includes('qatar')) && hasQatarFeeRoute(origins, destinations);
  const trips = needsTrips(q) || feeRoutes;
  const broad = origins.length * destinations.length <= 30;
  const res: MultiPage<RawAvailability> = await cachedSearch({
    origin_airport: origins.join(','),
    destination_airport: destinations.join(','),
    start_date: start,
    end_date: end,
    cabins: q.cabins?.length ? q.cabins.join(',') : undefined,
    sources: sources?.join(','),
    carriers: q.carriers?.length ? q.carriers.join(',') : undefined,
    only_direct_flights: q.directOnly || undefined,
    include_trips: trips || undefined,
    minify_trips: trips && !feeRoutes ? true : undefined,
    include_filtered: q.includeFiltered !== false,
    min_cabin_pct: q.mixedCabinPct !== undefined && q.mixedCabinPct < 100 ? q.mixedCabinPct : undefined,
    order_by: broad || q.sort !== 'date' ? 'lowest_mileage' : undefined,
  }, q.maxPages ?? settings.maxPagesPerSearch, { force: q.force });
  const recent = filterFreshAvailability(res.items, Date.now(), q.maxDataAgeHours === undefined ? undefined : q.maxDataAgeHours * 3_600_000);
  let rows = recent.items.flatMap((a) => normalizeAvailability(a, q.cabins, settings, { useRaw: q.includeFiltered !== false, directOnly: q.directOnly }));
  rows = filterRows(rows, q, start, end);
  try { recordObservations(rows); } catch { /* observations are best-effort */ }
  annotateDeals(rows);
  annotateAffordability(rows, settings);
  annotateAviosChart(rows);
  sortRows(rows, q.sort ?? 'miles');
  return { rows, res, stale: recent.stale };
}

export async function searchFlights(q: FlightQuery): Promise<FlightSearchResult> {
  if (q.maxDataAgeHours !== undefined && (!Number.isFinite(q.maxDataAgeHours) || q.maxDataAgeHours <= 0)) {
    throw Object.assign(new Error('Maximum data age must be a positive number of hours.'), { status: 400, code: 'invalid_data_age' });
  }
  const t0 = Date.now();
  const settings = getSettings();
  const warnings: string[] = [];
  let staleResults = 0;
  const origins = resolveSide(q.origins.length ? q.origins : settings.homeAirports);
  const destinations = resolveSide(q.destinations);
  const o = uniqueCodes(origins), d = uniqueCodes(destinations);
  for (const side of [...origins, ...destinations]) if (!side.codes.length) warnings.push(`Could not find an airport for "${side.input}".`);
  if (!o.length) throw Object.assign(new Error('Please tell me where you are flying from.'), { status: 400, code: 'missing_origin' });
  if (!d.length) throw Object.assign(new Error('Please tell me where you want to fly to.'), { status: 400, code: 'missing_destination' });
  if (o.length * d.length > 400) warnings.push('That is a very broad search; results are limited to the cheapest options returned by seats.aero.');
  const { start, end } = defaultDates(q, settings);
  if (q.directOnly) {
    const pruned = pruneDirectSearch(o, d);
    if (pruned.origins.length !== o.length || pruned.destinations.length !== d.length) {
      warnings.push('Direct-only search omitted airports with no listed connection to the opposite side in the bundled route snapshot. Airports with unknown coverage were retained; seasonal and newly added routes may differ.');
    }
  }
  let returnWindow: { startDate: string; endDate: string; minNights: number; maxNights: number } | undefined;
  if (q.roundTrip) {
    const minNights = q.roundTrip.minNights ?? 1, maxNights = q.roundTrip.maxNights ?? 60;
    if (!Number.isInteger(minNights) || !Number.isInteger(maxNights) || minNights < 1 || maxNights < minNights) {
      throw Object.assign(new Error('Trip length must have a positive minimum and a maximum at least as large.'), { status: 400, code: 'invalid_trip_length' });
    }
    const rs = q.roundTrip.startDate ?? addDays(start, minNights);
    const re = q.roundTrip.endDate ?? addDays(end, maxNights);
    const returnEnd = re > addDays(todayIso(), 365) ? addDays(todayIso(), 365) : re;
    if (rs > returnEnd) throw Object.assign(new Error('The return window ends before it starts or is beyond the search horizon.'), { status: 400, code: 'invalid_return_window' });
    returnWindow = { startDate: rs, endDate: returnEnd, minNights, maxNights };
  }
  const { rows, res, stale } = await runOneWay(q, o, d.filter((x) => !(o.length === 1 && x === o[0])), start, end, settings);
  staleResults += stale;
  let calls = res.calls, cached = res.cached, pages = res.pages;
  if (res.hasMore) warnings.push('More results exist than were fetched; narrow the dates or airports for a complete picture.');

  let roundTrip: RoundTripResult | undefined;
  if (returnWindow) {
    const { startDate: rs, endDate: returnEnd, minNights, maxNights } = returnWindow;
    const rq: FlightQuery = { ...q, origins: q.destinations, destinations: q.origins, startDate: rs, endDate: returnEnd };
    const back = await runOneWay(rq, d, o, rs, returnEnd, settings);
    staleResults += back.stale;
    calls += back.res.calls; cached += back.res.cached; pages += back.res.pages;
    if (back.res.hasMore) warnings.push('More return results exist than were fetched; narrow the dates or airports for a complete picture.');
    const returnRows = back.rows.slice(0, q.limit ?? 300);
    roundTrip = {
      returnRows, combos: pairRoundTrips(rows.slice(0, q.limit ?? 600), returnRows, minNights, maxNights), returnSummary: summarize(back.rows),
      returnWindow: { startDate: rs, endDate: returnEnd }, maxNights,
    };
  }
  const summary = summarize(rows);
  const result: FlightSearchResult = {
    query: q,
    resolved: { origins, destinations, startDate: start, endDate: end },
    rows: rows.slice(0, q.limit ?? 600),
    totalRows: rows.length,
    summary,
    roundTrip,
    meta: { calls, cached, pages, hasMore: res.hasMore, fetchedAt: res.fetchedAt, tookMs: Date.now() - t0, warnings, staleResults },
  };
  if (!q.noHistory) try {
    recordSearch('flight', `${o.join(',')} → ${d.slice(0, 6).join(',')}${d.length > 6 ? '…' : ''}`, q, rows.length, summary.cheapest ? { miles: summary.cheapest.miles, cabin: summary.cheapest.cabin, source: summary.cheapest.source, date: summary.cheapest.date } : undefined);
  } catch { /* history is best-effort */ }
  return result;
}

export function pairRoundTrips(out: FlightRow[], back: FlightRow[], minNights: number, maxNights: number): RoundTripCombo[] {
  const topBy = (rows: FlightRow[]) => {
    const m = new Map<string, FlightRow>();
    for (const r of rows) {
      const k = `${r.date}|${r.cabin}`;
      const b = m.get(k);
      if (!b || r.valueUsd < b.valueUsd) m.set(k, r);
    }
    return [...m.values()];
  };
  const o = topBy(out), b = topBy(back);
  const combos: RoundTripCombo[] = [];
  for (const x of o) for (const y of b) {
    if (x.cabin !== y.cabin) continue;
    const nights = daysBetween(x.date, y.date);
    if (nights < minNights || nights > maxNights) continue;
    combos.push({ outKey: x.key, retKey: y.key, nights, cabin: x.cabin, totalMiles: x.miles + y.miles, totalTaxesUsd: Math.round((x.taxesUsd + y.taxesUsd) * 100) / 100, totalValueUsd: Math.round((x.valueUsd + y.valueUsd) * 100) / 100 });
  }
  return combos.sort((p, q) => p.totalValueUsd - q.totalValueUsd).slice(0, 60);
}

// ---------- trips ----------

export async function flightDetails(availabilityId: string, opts: { cabin?: Cabin; includeFiltered?: boolean; mixedCabinPct?: number } = {}) {
  const res = await getTrips(availabilityId, { include_filtered: opts.includeFiltered !== false, min_cabin_pct: opts.mixedCabinPct });
  let trips = (res.data.data ?? []).map(normalizeTrip);
  if (opts.cabin) trips = trips.filter((t) => t.cabin === opts.cabin);
  trips.sort((a, b) => a.miles - b.miles || a.durationMin - b.durationMin);
  return {
    availabilityId, trips, bookingLinks: res.data.booking_links ?? [], carriers: res.data.carriers ?? {},
    coordinates: { origin: res.data.origin_coordinates, destination: res.data.destination_coordinates }, cached: res.cached,
  };
}

// ---------- explore (bulk availability) ----------

export interface ExploreQuery {
  sources: string[]; cabin?: Cabin; originRegion?: string; destinationRegion?: string; startDate?: string; endDate?: string;
  origins?: string[]; destinations?: string[]; maxMiles?: number; directOnly?: boolean; minSeats?: number; maxPages?: number; force?: boolean;
  maxDataAgeHours?: number;
  destinationRegionMode?: 'include' | 'exclude';
  destinationRegions?: string[];
  excludedDestinationRegions?: string[];
  browse?: boolean; page?: { cursor?: number; skip: number };
}

export async function explore(q: ExploreQuery) {
  if ([q.destinationRegions, q.excludedDestinationRegions].some((regions) => regions !== undefined && (!Array.isArray(regions)
    || regions.some((region) => typeof region !== 'string' || !region.trim())))) {
    throw Object.assign(new Error('Destination regions must be a list of region names.'), { status: 400 });
  }
  if (q.destinationRegionMode !== undefined && q.destinationRegionMode !== 'include' && q.destinationRegionMode !== 'exclude') {
    throw Object.assign(new Error('Destination region mode must be include or exclude.'), { status: 400 });
  }
  if (q.maxDataAgeHours !== undefined && (typeof q.maxDataAgeHours !== 'number'
    || !Number.isFinite(q.maxDataAgeHours) || q.maxDataAgeHours <= 0)) {
    throw Object.assign(new Error('Maximum data age must be a positive number of hours.'), { status: 400 });
  }
  if ((q.browse && q.sources.length !== 1) || (q.page && (!q.browse
    || !Number.isSafeInteger(q.page.skip) || q.page.skip < 0
    || (q.page.cursor !== undefined && (!Number.isSafeInteger(q.page.cursor) || q.page.cursor < 0))))) {
    throw Object.assign(new Error('Browsing requires one program and a valid page cursor.'), { status: 400 });
  }
  const t0 = Date.now();
  const settings = getSettings();
  const { start, end } = defaultDates(q, settings);
  const originCodes = q.origins?.length ? [...new Set(q.origins.flatMap((x) => resolvePlace(x)?.airports ?? [x.toUpperCase()]))] : undefined;
  const destCodes = q.destinations?.length ? [...new Set(q.destinations.flatMap((x) => resolvePlace(x)?.airports ?? [x.toUpperCase()]))] : undefined;
  const originRegion = q.originRegion ?? (originCodes?.length ? seatsRegionOf(originCodes[0]) ?? undefined : undefined);
  const destinationRegions = q.destinationRegions ?? (q.destinationRegion ? [q.destinationRegion] : []);
  const excludeDestinationRegion = q.destinationRegionMode === 'exclude' && destinationRegions.length > 0;
  const destinationRegion = excludeDestinationRegion || destinationRegions.length > 1 ? undefined
    : destinationRegions[0] ?? (destCodes?.length ? seatsRegionOf(destCodes[0]) ?? undefined : undefined);
  let calls = 0, cached = 0, hasMore = false, staleResults = 0;
  const warnings: string[] = [];
  const all: FlightRow[] = [];
  const noDirectPairs = q.directOnly && originCodes && destCodes && !pruneDirectSearch(originCodes, destCodes).origins.length;
  if (noDirectPairs) warnings.push('Direct-only search skipped: no connections between the selected airports are listed in the bundled route snapshot. Seasonal and newly added routes may differ.');
  const results = await Promise.allSettled((noDirectPairs ? [] : q.sources).map((source) => bulkAvailability({
    source, cabin: q.cabin, start_date: start, end_date: end, origin_region: originRegion, destination_region: destinationRegion, include_filtered: true,
    ...(q.browse ? q.page : {}),
  }, q.browse ? 1 : q.maxPages ?? 2, { force: q.force })));
  const first = results[0];
  if (q.browse && first?.status === 'rejected') throw first.reason;
  const next = q.browse && first?.status === 'fulfilled' ? first.value.next : undefined;
  results.forEach((r, i) => {
    if (r.status === 'rejected') { warnings.push(`${q.sources[i]}: ${(r.reason as Error).message}`); return; }
    calls += r.value.calls; cached += r.value.cached; hasMore ||= r.value.hasMore;
    const recent = filterFreshAvailability(r.value.items, Date.now(),
      q.maxDataAgeHours === undefined ? undefined : q.maxDataAgeHours * 3_600_000);
    staleResults += recent.stale;
    for (const a of recent.items) all.push(...normalizeAvailability(a, q.cabin ? [q.cabin] : undefined, settings, { useRaw: true, directOnly: q.directOnly }));
  });
  let rows = all.filter((r) => r.date >= start && r.date <= end && (!originCodes || originCodes.includes(r.origin)) && (!destCodes || destCodes.includes(r.destination))
    && (!destinationRegions.length || (excludeDestinationRegion
      ? !destinationRegions.includes(r.destinationRegion) : destinationRegions.includes(r.destinationRegion)))
    && !q.excludedDestinationRegions?.includes(r.destinationRegion)
    && (!q.maxMiles || r.miles <= q.maxMiles) && (!q.minSeats || q.minSeats <= 1 || !r.seatsKnown || r.seats >= q.minSeats));
  annotateDeals(rows);
  annotateAffordability(rows, settings);
  annotateAviosChart(rows);
  rows = sortRows(rows, 'miles');
  const routes = new Map<string, { origin: string; destination: string; cabin: Cabin; count: number; best: FlightRow; dates: string[] }>();
  for (const r of rows) {
    const k = `${r.origin}-${r.destination}-${r.cabin}`;
    const e = routes.get(k);
    if (!e) routes.set(k, { origin: r.origin, destination: r.destination, cabin: r.cabin, count: 1, best: r, dates: [r.date] });
    else { e.count++; if (e.dates.length < 60) e.dates.push(r.date); }
  }
  if (hasMore && !q.browse) warnings.push('Bulk results were truncated; add a region, cabin or narrower dates for completeness.');
  try { recordObservations(rows); } catch { /* best-effort */ }
  return {
    query: q, resolved: { startDate: start, endDate: end, originRegion, destinationRegion, origins: originCodes, destinations: destCodes },
    routes: [...routes.values()].sort((a, b) => a.best.miles - b.best.miles).slice(0, 400),
    rows: q.browse ? rows : rows.slice(0, 800), totalRows: rows.length, summary: summarize(rows),
    meta: { calls, cached, hasMore, tookMs: Date.now() - t0, warnings, staleResults, next },
  };
}

// ---------- price history ----------

export function routeHistory(origin: string, destination: string, cabin?: Cabin) {
  const args: (string | number)[] = [origin.toUpperCase(), destination.toUpperCase()];
  let where = 'origin = ? AND destination = ?';
  if (cabin) { where += ' AND cabin = ?'; args.push(cabin); }
  const byObserved = db.prepare(`SELECT observed_at AS t, cabin, source, MIN(miles) AS miles, COUNT(*) AS n FROM observations WHERE ${where} GROUP BY observed_at, cabin, source ORDER BY observed_at`).all(...args);
  const byDate = db.prepare(`SELECT date, cabin, source, MIN(miles) AS miles FROM observations WHERE ${where} AND date >= ? GROUP BY date, cabin, source ORDER BY date`).all(...args, todayIso());
  const stats = db.prepare(`SELECT cabin, source, MIN(miles) AS min, AVG(miles) AS avg, COUNT(*) AS n FROM observations WHERE ${where} GROUP BY cabin, source ORDER BY cabin, min`).all(...args);
  return { origin, destination, cabin, byObserved, byDate, stats };
}

export function topRoutes(limit = 30) {
  return db.prepare('SELECT origin, destination, COUNT(*) AS n, MIN(miles) AS min FROM observations GROUP BY origin, destination ORDER BY n DESC LIMIT ?').all(limit);
}

// ---------- hotels (rooms.aero) ----------

export interface HotelQuery {
  location?: string; bbox?: { swLat: number; swLng: number; neLat: number; neLng: number }; startDate?: string; endDate?: string;
  nights?: number; sources?: string[]; maxPoints?: number; minCpp?: number; take?: number; skip?: number; force?: boolean; noHistory?: boolean;
}

export interface HotelInfo {
  id: string; source: string; program: string; name: string; brand: string; awardCategory: string; address: string; city: string;
  state: string; country: string; lat: number; lng: number; image?: string; url: string; lowestAward?: number | null;
  availabilityPct?: number | null;
}
export interface HotelResult {
  hotel: HotelInfo; standardPoints: number; suitePoints: number; standardCash: number; suiteCash: number; currency: string;
  standardDate: string; standardNights: number; suiteDate: string; suiteNights: number; cpp: number; lastCheckedAt?: string | null;
  affordable?: { via: string; balance: number }[];
}

/** Upstream text sometimes carries literal "null" (e.g. "Chuo-ku, Tokyo null, 103-0026"). */
function cleanText(v: unknown): string {
  if (v == null) return '';
  return String(v)
    .replace(/\b(?:null|undefined)\b/gi, '')
    .replace(/\s+,/g, ',')
    .replace(/,(\s*,)+/g, ',')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,]+|[\s,]+$/g, '');
}

function normalizeHotel(h: Record<string, unknown>): HotelInfo {
  return {
    id: String(h.id ?? ''), source: String(h.source ?? ''), program: String(h.program ?? ''), name: cleanText(h.name), brand: cleanText(h.brand),
    awardCategory: cleanText(h.award_category), address: cleanText(h.address), city: cleanText(h.city), state: cleanText(h.state),
    country: cleanText(h.country), lat: Number(h.latitude ?? 0), lng: Number(h.longitude ?? 0), image: (h.image_url as string) || undefined,
    url: String(h.url ?? ''), lowestAward: (h.lowest_award as number | null) ?? null, availabilityPct: (h.standard_award_availability_percent as number | null) ?? null,
  };
}

export function normalizeHotelResult(r: Record<string, unknown>, settings: Settings): HotelResult {
  const out: HotelResult = {
    hotel: normalizeHotel((r.hotel ?? {}) as Record<string, unknown>), standardPoints: Number(r.lowest_award_standard ?? 0), suitePoints: Number(r.lowest_award_suite ?? 0),
    standardCash: Number(r.lowest_cash_standard ?? 0) / 100, suiteCash: Number(r.lowest_cash_suite ?? 0) / 100, currency: String(r.currency_code ?? 'USD'),
    standardDate: String(r.standard_date ?? ''), standardNights: Number(r.standard_nights ?? 1), suiteDate: String(r.suite_date ?? ''),
    suiteNights: Number(r.suite_nights ?? 1), cpp: Number(r.cpp ?? 0), lastCheckedAt: (r.last_checked_at as string | null) ?? null,
  };
  const pts = out.standardPoints || out.suitePoints;
  const bal = settings.balances?.[out.hotel.source];
  if (pts && bal && bal >= pts) out.affordable = [{ via: out.hotel.source, balance: bal }];
  return out;
}

export async function searchHotels(q: HotelQuery) {
  const today = todayIso();
  const settings = getSettings();
  const start = q.startDate && q.startDate >= today ? q.startDate : addDays(today, 1);
  const end = q.endDate && q.endDate >= start ? q.endDate : addDays(start, 30);
  const nights = q.nights ? Math.min(5, Math.max(1, Math.round(q.nights))) : undefined;
  const params: Record<string, unknown> = {
    start_date: start, end_date: end, nights, source: q.sources?.join(','), max_points: q.maxPoints, min_cpp: q.minCpp,
    take: q.take ?? 100, skip: q.skip,
  };
  if (q.bbox) Object.assign(params, { sw_lat: q.bbox.swLat, sw_lng: q.bbox.swLng, ne_lat: q.bbox.neLat, ne_lng: q.bbox.neLng });
  else params.location = q.location;
  const res = await roomsRequest<{ data: Record<string, unknown>[]; count: number; has_more: boolean }>('/search', params, { force: q.force });
  const results = (res.data.data ?? []).map((r) => normalizeHotelResult(r, settings));
  if (!q.noHistory) try { recordSearch('hotel', `${q.location ?? 'map area'} ${start}→${end}`, q, results.length, results[0] ? { points: results[0].standardPoints || results[0].suitePoints, name: results[0].hotel.name } : undefined); } catch { /* best-effort */ }
  return { query: q, resolved: { startDate: start, endDate: end, nights }, results, count: res.data.count ?? results.length, hasMore: !!res.data.has_more, cached: res.cached };
}

export async function hotelAvailability(q: { hotelId?: string; source?: string; startDate?: string; endDate?: string; nights?: number; maxPoints?: number; orderBy?: string; take?: number; country?: string; brand?: string; category?: string; roomType?: string; rateType?: string; minCpp?: number }) {
  const res = await roomsRequest<{ data: unknown[]; count: number; has_more: boolean }>('/availability', {
    hotel_id: q.hotelId, source: q.source, start_date: q.startDate, end_date: q.endDate, nights: q.nights, max_points: q.maxPoints,
    order_by: q.orderBy, take: q.take ?? 200, country: q.country, brand: q.brand, category: q.category, room_type: q.roomType,
    rate_type: q.rateType, min_cpp: q.minCpp, include_hotel: q.hotelId ? false : undefined,
  });
  return { ...res.data, cached: res.cached };
}

export async function hotelAvailabilityDetail(id: string) {
  const res = await roomsRequest<unknown>(`/availability/${encodeURIComponent(id)}`, {}, { ttlMs: 30 * 60_000 });
  return res.data;
}

export async function hotelDirectory(q: { id?: string; source?: string; country?: string; state?: string; city?: string; brand?: string; category?: string; search?: string; take?: number; skip?: number }) {
  const res = await roomsRequest<{ data: Record<string, unknown>[]; count: number; has_more: boolean }>('/hotels', {
    id: q.id, source: q.source, country: q.country, state: q.state, city: q.city, brand: q.brand, category: q.category, search: q.search, take: q.take ?? 100, skip: q.skip,
  }, { ttlMs: 24 * 3_600_000 });
  return { hotels: (res.data.data ?? []).map(normalizeHotel), count: res.data.count ?? 0, hasMore: !!res.data.has_more };
}

export function airportInfo(code: string) {
  const a = getAirport(code);
  return a ?? null;
}
