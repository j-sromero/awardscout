import { getAirport, distanceMiles, seatsRegionOf } from './airports.ts';
import { callTool, cachedRouteDirectoryPage, searchSeatsLive, seatsLiveStatus, liveRouteSkipReason, SeatsLiveError } from './seatsLive.ts';
import type { SeatsLiveResult, SeatsLiveSearchRequest } from './seatsLiveSearchTypes.ts';
import { filterRows, annotateAffordability, resolveSide, type FlightFilterReason, type FlightQuery, type FlightRow, type TripSummary } from './search.ts';
import { CABINS, PROGRAM_BY_CODE } from './reference/programs.ts';
import { getSettings } from './settings.ts';
import { toUsd } from './util.ts';
import { parseMcpTaxes } from './reference/mcpTaxes.ts';
import { annotateAviosChart } from './avios.ts';

export const MAX_LIVE_BATCH = 200;
export interface LiveBatchPlan {
  requests: SeatsLiveSearchRequest[]; count: number; skipped: number; limit: number;
  directoryMissing: number; untracked: number;
}

export async function planLiveEnrichment(input: unknown, options: { trackedOnly?: boolean; directoryBudget?: number } = {}): Promise<LiveBatchPlan> {
  if (typeof options.trackedOnly !== 'undefined' && typeof options.trackedOnly !== 'boolean' ||
    options.directoryBudget !== undefined && (!Number.isSafeInteger(options.directoryBudget) || options.directoryBudget < 0)) {
    throw Object.assign(new Error('Invalid live preview options.'), { status: 400 });
  }
  if (!isEnrichmentQuery(input) || input.roundTrip || input.aircraft?.length || input.banks?.length) {
    throw Object.assign(new Error('Live enrichment requires a one-way query without aircraft filters.'), { status: 400 });
  }
  const q = input;
  const start = Date.parse(`${q.startDate}T00:00:00Z`), end = Date.parse(`${q.endDate}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start > 60 * 86400_000) {
    throw Object.assign(new Error('Live enrichment requires a date window of at most 60 days.'), { status: 400 });
  }
  const status = await seatsLiveStatus();
  if (!status.connected || !status.live) throw Object.assign(new Error('Link a live-enabled Seats.aero account in Settings.'), { status: 409 });
  const programs = (status.livePrograms ?? []).filter((p) => (!q.sources?.length || q.sources.includes(p)) && !q.excludeSources?.includes(p));
  const origins = [...new Set(resolveSide(q.origins).flatMap((side) => side.codes))];
  const destinations = [...new Set(resolveSide(q.destinations).flatMap((side) => side.codes))];
  const tracked = new Map<string, Set<string>>();
  let directoryMissing = 0, budget = options.directoryBudget ?? 0;
  if (options.trackedOnly && programs.length) {
    for (const origin of origins) for (const destination of destinations) {
      if (origin === destination) continue;
      const found = new Set<string>();
      let offset = 0;
      let total: number | undefined;
      while (true) {
        let page = cachedRouteDirectoryPage(origin, destination, offset);
        if (!page && budget > 0) {
          budget--;
          const response = await callTool('list_routes', { origin, destination, limit: 100, offset });
          if (response.isError) throw new SeatsLiveError(502, 'upstream', response.text || 'Seats.aero could not list routes.');
          page = cachedRouteDirectoryPage(origin, destination, offset);
          if (!page) throw new SeatsLiveError(502, 'upstream', 'Seats.aero did not save the requested route directory page.');
        }
        if (!page) { directoryMissing++; break; }
        if (total !== undefined && total !== page.total_routes ||
          page.has_more && (page.routes.length === 0 || page.next_offset !== offset + page.routes.length || page.next_offset >= page.total_routes) ||
          !page.has_more && offset + page.routes.length < page.total_routes) {
          throw new SeatsLiveError(502, 'upstream', 'The saved route directory pages are inconsistent. Clear the cache and retry the preview.');
        }
        total = page.total_routes;
        for (const route of page.routes) found.add(route.mileage_program);
        if (!page.has_more) break;
        if (page.next_offset === null || page.next_offset <= offset) throw new SeatsLiveError(502, 'upstream', 'Invalid route directory pagination.');
        offset = page.next_offset;
      }
      tracked.set(JSON.stringify([origin, destination]), found);
    }
  }
  if (directoryMissing) return { requests: [], count: 0, skipped: 0, limit: MAX_LIVE_BATCH, directoryMissing, untracked: 0 };
  const requests: SeatsLiveSearchRequest[] = [];
  let count = 0, skipped = 0, untracked = 0;
  for (const origin of origins) for (const destination of destinations) {
    if (origin === destination) continue;
    for (const program of programs) {
      const skip = liveRouteSkipReason(origin, destination, program, !!q.directOnly || q.maxStops === 0);
      for (let day = start; day <= end; day += 86400_000) {
        if (q.weekdays?.length && !q.weekdays.includes(new Date(day).getUTCDay())) continue;
        if (options.trackedOnly && !tracked.get(JSON.stringify([origin, destination]))?.has(program)) { untracked++; continue; }
        if (skip) { skipped++; continue; }
        count++;
        if (requests.length < MAX_LIVE_BATCH) requests.push({
          origin, destination, program, date: new Date(day).toISOString().slice(0, 10),
          minSeats: q.minSeats ?? 1, maxStops: q.directOnly ? 0 : q.maxStops, minCabinPct: q.mixedCabinPct,
        });
      }
    }
  }
  return { requests: count > MAX_LIVE_BATCH ? [] : requests, count, skipped, limit: MAX_LIVE_BATCH, directoryMissing, untracked };
}

export function isEnrichmentQuery(value: unknown): value is FlightQuery {
  if (!value || typeof value !== 'object' || !('origins' in value) || !('destinations' in value) ||
      !Array.isArray(value.origins) || !value.origins.length || !Array.isArray(value.destinations) || !value.destinations.length) return false;
  const arrays = ['origins', 'destinations', 'cabins', 'sources', 'excludeSources', 'banks', 'carriers', 'aircraft'];
  const numbers = ['minSeats', 'maxMiles', 'maxDataAgeHours', 'maxTaxes', 'maxStops', 'maxDurationHours', 'departAfter', 'departBefore', 'mixedCabinPct'];
  return Object.entries(value).every(([key, field]) => {
    if (field === undefined || (key === 'maxTaxes' && field === null)) return true;
    if (arrays.includes(key)) return Array.isArray(field) && field.every((item) => typeof item === 'string');
    if (key === 'weekdays') return Array.isArray(field) && field.every((day) => Number.isInteger(day) && day >= 0 && day <= 6);
    if (numbers.includes(key)) return typeof field === 'number' && Number.isFinite(field) && field >= 0;
    if (key === 'startDate' || key === 'endDate') return typeof field === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(field);
    if (key === 'directOnly') return typeof field === 'boolean';
    return true;
  });
}

export interface LiveFilterDiagnostics {
  cabins: Partial<Record<typeof CABINS[number], number>>;
  rejected: Partial<Record<FlightFilterReason | 'nonstop' | 'unknownTaxes' | 'age', number>>;
}

export function normalizeLiveResult(result: SeatsLiveResult, query: FlightQuery, now = Date.now(), diagnostics?: LiveFilterDiagnostics): FlightRow[] {
  const settings = getSettings();
  const origin = getAirport(result.origin);
  const destination = getAirport(result.destination);
  if (!origin || !destination) throw new Error('Live search returned unknown airports.');
  const distance = distanceMiles(result.origin, result.destination);
  if (distance === null) throw new Error('Cannot compute the live route distance.');
  const rows: FlightRow[] = [];
  const reject = (reason: keyof LiveFilterDiagnostics['rejected']) => {
    if (diagnostics) diagnostics.rejected[reason] = (diagnostics.rejected[reason] ?? 0) + 1;
  };
  for (const flight of result.flights) {
    if (flight.origin !== result.origin || flight.destination !== result.destination || flight.mileage_program !== result.program
      || flight.departs_at.slice(0, 10) !== result.date) throw new Error('Live itinerary does not match the requested route, date and program.');
    const cabinName = flight.cabin.toLowerCase().replace(/[-_ ]/g, '');
    const cabin = CABINS.find((c) => c === (cabinName === 'premiumeconomy' ? 'premium' : cabinName));
    if (!cabin) throw new Error(`Unsupported live cabin: ${flight.cabin}`);
    if (diagnostics) diagnostics.cabins[cabin] = (diagnostics.cabins[cabin] ?? 0) + 1;
    if (query.directOnly && flight.stops !== 0) { reject('nonstop'); continue; }
    const taxes = parseMcpTaxes(flight.taxes);
    if (flight.minutes_old * 60_000 > (query.maxDataAgeHours ?? 120) * 3600_000) { reject('age'); continue; }
    const id = `live:${JSON.stringify([result.origin, result.destination, result.date, result.program, cabin])}`;
    const trip: TripSummary = {
      id: `${id}:${flight.flights}:${flight.departs_at}`, departsAt: flight.departs_at.replace(' ', 'T'), arrivesAt: flight.arrives_at.replace(' ', 'T'),
      durationMin: flight.duration_minutes, stops: flight.stops, connections: [],
      flightNumbers: flight.flights.split(/[\s,]+/).filter(Boolean), carriers: flight.operating_carriers,
      aircraft: [], fareClasses: [], miles: flight.miles_price, taxes: taxes?.amount ?? 0,
      taxesCurrency: taxes?.currency ?? 'USD', taxesKnown: !!taxes, seats: flight.remaining_seats ?? 0,
      cabin, mixedCabinPct: flight.mixed_cabin_pct,
    };
    const taxesUsd = taxes ? toUsd(taxes.amount, taxes.currency) : 0;
    const cpp = settings.valuations[result.program] ?? PROGRAM_BY_CODE[result.program]?.cpp ?? 1.2;
    const row: FlightRow = {
      key: id, availabilityId: id, date: result.date, origin: result.origin, destination: result.destination,
      originRegion: seatsRegionOf(result.origin) ?? '', destinationRegion: seatsRegionOf(result.destination) ?? '', distance,
      source: result.program, cabin, miles: flight.miles_price, taxes: trip.taxes, taxesCurrency: trip.taxesCurrency,
      taxesUsd, seats: trip.seats, seatsKnown: flight.remaining_seats !== undefined,
      airlines: flight.operating_carriers, direct: flight.stops === 0,
      updatedAt: new Date(now - flight.minutes_old * 60_000).toISOString(), ageHours: flight.minutes_old / 60,
      valueUsd: Math.round(flight.miles_price * cpp) / 100 + taxesUsd, trips: [trip],
      liveObservation: { taxes: flight.taxes, taxesKnown: !!taxes, warnings: flight.warnings ?? [] },
    };
    const filtered = filterRows([row], query, query.startDate ?? result.date, query.endDate ?? result.date, reject);
    if (!taxes && query.maxTaxes != null && !row.taxesEstimated) { reject('unknownTaxes'); continue; }
    rows.push(...filtered);
  }
  const grouped = new Map<string, FlightRow>();
  for (const row of rows) {
    const previous = grouped.get(row.key);
    if (!previous) { grouped.set(row.key, row); continue; }
    const trips = [...(previous.trips ?? []), ...(row.trips ?? [])];
    if (row.miles < previous.miles || (row.miles === previous.miles &&
      ((row.liveObservation?.taxesKnown && !previous.liveObservation?.taxesKnown) ||
        (row.liveObservation?.taxesKnown === previous.liveObservation?.taxesKnown && row.taxesUsd < previous.taxesUsd)))) {
      grouped.set(row.key, { ...row, trips });
    } else previous.trips = trips;
  }
  const normalized = [...grouped.values()];
  for (const row of normalized) {
    row.trips?.sort((a, b) => a.miles - b.miles || a.durationMin - b.durationMin);
    row.airlines = [...new Set(row.trips?.flatMap((trip) => trip.carriers))];
    const direct = row.trips?.filter((trip) => trip.stops === 0)[0];
    row.direct = !!direct;
    if (direct) {
      row.directMiles = direct.miles; row.directTaxes = direct.taxes;
      const taxesUsd = toUsd(direct.taxes, direct.taxesCurrency);
      row.nonstop = {
        miles: direct.miles, taxes: direct.taxes, taxesCurrency: direct.taxesCurrency, taxesUsd,
        seats: direct.seats, seatsKnown: direct.seats > 0, airlines: direct.carriers,
        valueUsd: direct.miles * (settings.valuations[row.source] ?? PROGRAM_BY_CODE[row.source]?.cpp ?? 1.2) / 100 + taxesUsd,
      };
    }
  }
  annotateAffordability(normalized, settings);
  annotateAviosChart(normalized);
  return normalized;
}

export async function enrichLiveSearch(input: unknown) {
  if (!input || typeof input !== 'object' || !('query' in input) || !('target' in input)) {
    throw Object.assign(new Error('A search query and live target are required.'), { status: 400 });
  }
  const query = input.query;
  if (!isEnrichmentQuery(query) || query.roundTrip || query.aircraft?.length || query.banks?.length) {
    throw Object.assign(new Error('Live enrichment requires a one-way query without aircraft filters.'), { status: 400 });
  }
  const result = await searchSeatsLive(input.target);
  const diagnostics: LiveFilterDiagnostics = { cabins: {}, rejected: {} };
  const rows = normalizeLiveResult(result, query, Date.now(), diagnostics);
  return {
    rows, diagnostics,
    returnedItineraries: result.flights.length,
    warnings: [
      result.warnings, result.truncated_by ? 'Live results were truncated; additional itineraries may exist.' : '',
      ...result.flights.flatMap((flight) => flight.warnings ?? []).filter((warning) => warning !== 'unknown_seat_count'),
      result.flights.some((flight) => !parseMcpTaxes(flight.taxes)) ? 'Some itineraries have unknown or unrecognized taxes. These cannot satisfy a maximum-tax filter.' : '',
    ].filter(Boolean),
  };
}

export interface LiveCollectSummary {
  planned: number; completed: number; withResults: number; errors: number; limit: number;
  stopped: boolean; notice?: 'tooMany' | 'empty'; lastError?: string;
}
export interface LiveCollectOptions { signal?: AbortSignal; onProgress?: (progress: { completed: number; total: number }) => void }

export async function collectLiveRows(query: FlightQuery, opts: LiveCollectOptions = {}): Promise<{ rows: FlightRow[]; summary: LiveCollectSummary }> {
  const summary: LiveCollectSummary = { planned: 0, completed: 0, withResults: 0, errors: 0, limit: MAX_LIVE_BATCH, stopped: false };
  let plan: LiveBatchPlan;
  do {
    if (opts.signal?.aborted) return { rows: [], summary: { ...summary, stopped: true } };
    plan = await planLiveEnrichment(query, { trackedOnly: true, directoryBudget: 1 });
  } while (plan.directoryMissing > 0);
  summary.planned = plan.count;
  summary.limit = plan.limit;
  if (plan.count > plan.limit) return { rows: [], summary: { ...summary, notice: 'tooMany' } };
  if (plan.count === 0) return { rows: [], summary: { ...summary, notice: 'empty' } };
  const rows: FlightRow[] = [];
  opts.onProgress?.({ completed: 0, total: plan.count });
  for (const target of plan.requests) {
    if (opts.signal?.aborted) { summary.stopped = true; break; }
    try {
      const found = normalizeLiveResult(await searchSeatsLive(target), query);
      rows.push(...found);
      if (found.length) summary.withResults++;
    } catch (e) {
      summary.errors++;
      summary.lastError = e instanceof Error ? e.message : String(e);
      if (e instanceof SeatsLiveError && [401, 409, 429].includes(e.status)) { summary.stopped = true; summary.completed++; break; }
    }
    summary.completed++;
    opts.onProgress?.({ completed: summary.completed, total: plan.count });
  }
  return { rows, summary };
}
