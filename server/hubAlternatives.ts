import { cachedSearch, type RawAvailability } from './seatsClient.ts';
import { normalizeAvailability, resolveSide, tripMatches, type FlightQuery, type FlightRow, type TripSummary } from './search.ts';
import { isEnrichmentQuery } from './liveEnrichment.ts';
import { PROGRAM_HUBS } from './reference/hubs.ts';
import { getSettings } from './settings.ts';
import { addDays, todayIso, weekday, FX_TO_USD } from './util.ts';
import { awardTax, needsQatarFee, qatarFeeRouting, type AwardTax } from './awardTaxes.ts';
import { fetchQatarFees } from './qatarFees.ts';

export interface HubLeg {
  origin: string; destination: string; updatedAt: string; trip: TripSummary; tax?: AwardTax;
}
export interface HubAlternative {
  key: string; program: string; hub: string; legs: [HubLeg, HubLeg];
  miles: number; taxesUsd?: number; taxesEstimated: boolean; seats: number; layoverMin: number; durationMin: number;
}
export interface HubAlternativesResult {
  alternatives: HubAlternative[]; total: number; calls: number;
  skippedTrips: number; incomplete: boolean;
  feeErrors?: { route: string; message: string }[];
}

// Partner API timestamps are local airport clocks even when suffixed with Z.
function hubInstant(local: string, zone: string): number | undefined {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(local.replace(' ', 'T'));
  if (!match) return undefined;
  const target = `${match[1]}T${match[2]}`;
  const nominal = Date.parse(`${target}:00Z`);
  if (!Number.isFinite(nominal)) return undefined;
  const formatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const format = (instant: number) => formatter.format(new Date(instant)).replace(' ', 'T');
  const candidates = new Set<number>();
  for (const shift of [-86400_000, 0, 86400_000]) {
    const sample = nominal + shift;
    const offset = Date.parse(`${format(sample)}:00Z`) - sample;
    const instant = nominal - offset;
    if (format(instant) === target) candidates.add(instant);
  }
  // Ambiguous or nonexistent clocks at a DST transition cannot prove a connection.
  return candidates.size === 1 ? [...candidates][0] : undefined;
}

function usableLegs(rows: FlightRow[], q: FlightQuery, now: number) {
  const legs: HubLeg[] = [];
  let skipped = 0;
  for (const row of rows) {
    const age = now - Date.parse(row.updatedAt);
    if (!Number.isFinite(age) || age > (q.maxDataAgeHours ?? 120) * 3600_000) continue;
    if (!row.trips?.length) { skipped++; continue; }
    for (const trip of row.trips) {
      if (trip.stops !== 0 || !trip.flightNumbers.length || trip.durationMin <= 0 ||
        !Number.isFinite(trip.durationMin) || !Number.isFinite(trip.miles) || trip.miles <= 0 ||
        !Number.isFinite(trip.seats) || trip.seats < (q.minSeats ?? 1)) { skipped++; continue; }
      if (q.cabins?.length && !q.cabins.includes(trip.cabin)) continue;
      if ((trip.mixedCabinPct ?? 0) > 100 - (q.mixedCabinPct ?? 100)) continue;
      legs.push({ origin: row.origin, destination: row.destination, updatedAt: row.updatedAt, trip, tax: awardTax(row, trip) });
    }
  }
  return { legs, skipped };
}

export function pairHubAlternatives(out: FlightRow[], onward: FlightRow[], q: FlightQuery, program: string, now = Date.now(),
  onPair?: (a: HubLeg, b: HubLeg) => void): HubAlternativesResult {
  const config = PROGRAM_HUBS.find((entry) => entry.program === program);
  if (!config) throw Object.assign(new Error('Unsupported hub program.'), { status: 400 });
  const first = usableLegs(out.filter((row) => row.source === program), q, now);
  const second = usableLegs(onward.filter((row) => row.source === program), q, now);
  const alternatives: HubAlternative[] = [];
  const seen = new Set<string>();
  let total = 0, skippedTrips = first.skipped + second.skipped;
  for (const a of first.legs) {
    const hub = config.hubs.find((entry) => entry.code === a.destination);
    if (!hub || (q.startDate && a.trip.departsAt.slice(0, 10) < q.startDate) ||
      (q.endDate && a.trip.departsAt.slice(0, 10) > q.endDate) ||
      (q.weekdays?.length && !q.weekdays.includes(weekday(a.trip.departsAt.slice(0, 10))))) continue;
    const arrival = hubInstant(a.trip.arrivesAt, hub.zone);
    if (arrival === undefined) { skippedTrips++; continue; }
    for (const b of second.legs) {
      if (b.origin !== hub.code || b.destination === a.origin || a.trip.cabin !== b.trip.cabin) continue;
      const departure = hubInstant(b.trip.departsAt, hub.zone);
      if (departure === undefined) continue;
      const layoverMin = (departure - arrival) / 60_000;
      if (layoverMin < 240 || layoverMin > 1440) continue;
      const miles = a.trip.miles + b.trip.miles;
      const taxUsd = (leg: HubLeg) => leg.tax && FX_TO_USD[leg.tax.currency.toUpperCase()] !== undefined
        ? leg.tax.amount * FX_TO_USD[leg.tax.currency.toUpperCase()] : undefined;
      const firstTax = taxUsd(a), secondTax = taxUsd(b);
      const taxesUsd = firstTax !== undefined && secondTax !== undefined ? firstTax + secondTax : undefined;
      const seats = Math.min(a.trip.seats, b.trip.seats);
      const durationMin = a.trip.durationMin + layoverMin + b.trip.durationMin;
      const combined: TripSummary = {
        ...a.trip, arrivesAt: b.trip.arrivesAt, stops: 1, durationMin, miles, seats,
        carriers: [...a.trip.carriers, ...b.trip.carriers], aircraft: [...a.trip.aircraft, ...b.trip.aircraft],
      };
      if (!tripMatches(combined, q) || (q.maxTaxes != null && taxesUsd !== undefined && taxesUsd > q.maxTaxes)) continue;
      const key = JSON.stringify([program, a.origin, hub.code, b.destination, a.trip.id, b.trip.id]);
      if (seen.has(key)) continue;
      seen.add(key); total++;
      onPair?.(a, b);
      alternatives.push({ key, program, hub: hub.code, legs: [a, b], miles, taxesUsd,
        taxesEstimated: !!(a.tax?.estimated || b.tax?.estimated), seats, layoverMin, durationMin });
      alternatives.sort((x, y) => x.miles - y.miles || x.durationMin - y.durationMin || x.key.localeCompare(y.key));
      if (alternatives.length > 50) alternatives.pop();
    }
  }
  return { alternatives, total, calls: 0, skippedTrips, incomplete: false };
}

export async function searchHubAlternatives(input: unknown): Promise<HubAlternativesResult> {
  const bad = (message: string): never => { throw Object.assign(new Error(message), { status: 400 }); };
  if (!input || typeof input !== 'object' || !('query' in input) || !('program' in input) ||
    !isEnrichmentQuery(input.query) || typeof input.program !== 'string') return bad('A valid search query and hub program are required.');
  const q = input.query, program = input.program;
  if ((q.minSeats !== undefined && (!Number.isInteger(q.minSeats) || q.minSeats < 1 || q.minSeats > 9)) ||
    (q.maxDataAgeHours !== undefined && q.maxDataAgeHours <= 0) ||
    (q.mixedCabinPct !== undefined && (!Number.isInteger(q.mixedCabinPct) || q.mixedCabinPct < 1 || q.mixedCabinPct > 100))) return bad('Invalid passenger count, cabin percentage or maximum data age.');
  const config = PROGRAM_HUBS.find((entry) => entry.program === program);
  if (!config || q.roundTrip || q.directOnly || q.maxStops === 0 || q.banks?.length) return bad('Hub alternatives require a one-way connecting search and a supported program.');
  if ((q.sources?.length && !q.sources.includes(program)) || q.excludeSources?.includes(program)) return bad('Hub program is excluded by the search.');
  const start = q.startDate, end = q.endDate;
  if (!start || !end || !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) ||
    new Date(`${start}T00:00:00Z`).toISOString().slice(0, 10) !== start ||
    new Date(`${end}T00:00:00Z`).toISOString().slice(0, 10) !== end ||
    start < todayIso() || end < start || Date.parse(end) - Date.parse(start) > 6 * 86400_000) return bad('Select a departure window of at most seven days, today or later.');
  const origins = [...new Set(resolveSide(q.origins).flatMap((side) => side.codes))];
  const destinations = [...new Set(resolveSide(q.destinations).flatMap((side) => side.codes))];
  if (!origins.length || !destinations.length || origins.length > 4 || destinations.length > 4) return bad('Select one to four airports on each side for hub alternatives.');
  const hubs: string[] = config.hubs.map((hub) => hub.code).filter((hub) => !origins.includes(hub) && !destinations.includes(hub));
  if (!hubs.length) return bad('The hub must differ from the origin and destination.');
  const params = {
    start_date: start, end_date: end, sources: program, include_filtered: true, include_trips: true, only_direct_flights: true,
    min_cabin_pct: q.mixedCabinPct,
  };
  const first = await cachedSearch({ ...params, origin_airport: origins.join(','), destination_airport: hubs.join(',') }, 1, { force: q.force });
  // Long-haul arrivals may be two local calendar days after departure; allow the next day for the onward flight.
  const second = await cachedSearch({ ...params, origin_airport: hubs.join(','), destination_airport: destinations.join(','), end_date: addDays(end, 3) }, 1, { force: q.force });
  const settings = getSettings();
  const normalize = (items: RawAvailability[]) => items.flatMap((item) => normalizeAvailability(item, q.cabins, settings, { useRaw: true }));
  const outbound = normalize(first.items.filter((row) => row.Source === program && origins.includes(row.Route.OriginAirport) && hubs.includes(row.Route.DestinationAirport)));
  const onward = normalize(second.items.filter((row) => row.Source === program && hubs.includes(row.Route.OriginAirport) && destinations.includes(row.Route.DestinationAirport)));
  const candidates = new Map<string, HubLeg[]>();
  const collect = (leg: HubLeg) => {
    const row = { source: program, origin: leg.origin, destination: leg.destination, date: leg.trip.departsAt.slice(0, 10) };
    if (!needsQatarFee(row, leg.trip)) return;
    const key = `${leg.origin}-${leg.destination}`;
    const legs = candidates.get(key) ?? [];
    if (!legs.some((item) => item.trip === leg.trip)) legs.push(leg);
    candidates.set(key, legs);
  };
  pairHubAlternatives(outbound, onward, { ...q, maxTaxes: undefined }, program, Date.now(), (a, b) => { collect(a); collect(b); });
  const feeErrors: { route: string; message: string }[] = [];
  for (const [route, legs] of candidates) {
    const { origin, destination } = legs[0];
    try {
      const fees = await fetchQatarFees(origin, destination);
      for (const leg of legs) {
        const row = { source: program, origin, destination, date: leg.trip.departsAt.slice(0, 10) };
        const routing = qatarFeeRouting(row, leg.trip);
        const fee = fees.fees.find((item) => item.routing === routing && item.cabin === leg.trip.cabin);
        if (fee) leg.trip.qatarFee = fee;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[hub fees] ${route}: ${message}`);
      feeErrors.push({ route, message });
    }
  }
  const result = pairHubAlternatives(outbound, onward, q, program);
  return { ...result, calls: first.calls + second.calls, incomplete: first.hasMore || second.hasMore, feeErrors };
}
