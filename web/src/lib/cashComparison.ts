import type { CashOffer, CashQuery, CashResult } from '../../../server/cashFlights.ts';
import type { FlightRow, TripSummary } from './types.ts';
import { FX_TO_USD } from '../../../server/reference/exchangeRates.ts';
import { purchaseEstimate, type PurchaseOffer } from '../../../server/reference/purchaseOffers.ts';
import { METROS } from '../../../server/reference/places.ts';
import { awardTax } from './awardTaxes.ts';

export type CashFlightRow = Pick<FlightRow, 'key' | 'availabilityId' | 'origin' | 'destination' | 'date' | 'source' | 'cabin' | 'miles'>
  & Partial<Pick<FlightRow, 'updatedAt' | 'taxes' | 'taxesCurrency' | 'trips' | 'liveObservation'>>;

export const cashQueryKey = (q: CashQuery) => JSON.stringify([q.origin, q.destination, q.date, q.cabin, q.adults,
  ...(q.departureHour === undefined ? [] : [q.departureHour]), ...(q.departureEndHour === undefined ? [] : [q.departureEndHour])]);
export const cashRowKey = (r: CashFlightRow, minSeats: number, maxStops?: number, minCabinPct?: number) =>
  JSON.stringify([r.key, r.cabin, r.miles, r.updatedAt, r.taxes, r.taxesCurrency, r.trips, r.liveObservation, minSeats, maxStops, minCabinPct]);
const normalizedFlight = (s: string) => s.replace(/^([A-Z0-9]{2})0+(?=\d)/, '$1');
const localMinute = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s) ? s.replace(' ', 'T').slice(0, 16) : undefined;
export function hasCashTripDetails(row: CashFlightRow): boolean {
  return !!row.trips?.length && row.trips.every((trip) => !!localMinute(trip.departsAt) && trip.flightNumbers?.length > 0 && trip.carriers?.length > 0);
}
export interface CashMatch { offer: CashOffer; trip: TripSummary; identical: boolean; flexible?: boolean; connectionUnverified?: boolean; scheduleMismatch?: boolean;
  separateTickets?: { priceUsd: number; flightNumber: string; searchUrl: string }[] }
const matchRank = (match: CashMatch) => match.identical ? 0 : !match.flexible ? 1
  : match.scheduleMismatch ? 2 : match.connectionUnverified ? 4 : 3;
export const cashCityAirports = (code: string): string[] => METROS.find((metro) => metro.airports.includes(code))?.airports ?? [code];
function eligibleCashTrip(row: CashFlightRow, trip: TripSummary, minSeats: number, maxStops?: number, minCabinPct?: number) {
  return trip.cabin === row.cabin && trip.miles === row.miles && !(trip.seats > 0 && trip.seats < minSeats)
    && !(maxStops != null && trip.stops > maxStops)
    && !(minCabinPct != null && trip.mixedCabinPct != null && trip.mixedCabinPct < minCabinPct)
    && !!localMinute(trip.departsAt) && !!trip.flightNumbers?.length && !!trip.carriers?.length;
}
export function cashDepartureHours(row: CashFlightRow, trips: TripSummary[], minSeats: number, maxStops?: number, minCabinPct?: number): number[] {
  return [...new Set(trips.filter((trip) => eligibleCashTrip(row, trip, minSeats, maxStops, minCabinPct))
    .map((trip) => Number(localMinute(trip.departsAt)!.slice(11, 13))))];
}
export function matchCashFlight(row: CashFlightRow, trips: TripSummary[], result: CashResult, minSeats: number, maxStops?: number, minCabinPct?: number, allowFlexible = false): CashMatch | undefined {
  if (!(allowFlexible ? cashCityAirports(row.origin).includes(result.query.origin) && cashCityAirports(row.destination).includes(result.query.destination)
    : result.query.origin === row.origin && result.query.destination === row.destination)
    || result.query.date !== row.date || result.query.cabin !== row.cabin || result.query.adults !== 1) return undefined;
  const matches: CashMatch[] = [];
  for (const trip of trips) {
    if (!eligibleCashTrip(row, trip, minSeats, maxStops, minCabinPct)) continue;
    const flightNumbers = trip.flightNumbers.map(normalizedFlight);
    for (const offer of result.offers) {
      const first = offer.segments[0];
      if (!first || !first.flightNumber || first.origin !== result.query.origin || offer.segments.at(-1)?.destination !== result.query.destination) continue;
      const strict = result.query.origin === row.origin && result.query.destination === row.destination
        && first.departsAt === localMinute(trip.departsAt) && normalizedFlight(first.flightNumber) === flightNumbers[0];
      const sameFlights = result.query.origin === row.origin && result.query.destination === row.destination
        && flightNumbers.length > 0 && offer.segments.length === flightNumbers.length
        && offer.segments.every((segment, i) => !!segment.flightNumber && normalizedFlight(segment.flightNumber) === flightNumbers[i]);
      const departureDifference = Math.abs(Date.parse(`${localMinute(first.departsAt)}Z`) - Date.parse(`${localMinute(trip.departsAt)}Z`));
      const scheduleMismatch = !strict && sameFlights && first.departsAt.slice(0, 10) === row.date
        && Number.isFinite(departureDifference) && departureDifference <= 120 * 60000;
      if (!strict && (!allowFlexible || first.departsAt.slice(0, 10) !== row.date
        || !localMinute(first.departsAt) || !Number.isFinite(departureDifference)
        || (!scheduleMismatch && departureDifference > 60 * 60000))) continue;
      const codes = [...new Set(offer.segments.map((s) => s.flightNumber.slice(0, 2)))].sort();
      if (codes.join(',') !== [...new Set(trip.carriers)].sort().join(',')) continue;
      const cashStops = offer.segments.slice(0, -1).map((s) => s.destination);
      const awardStops = trip.segments?.length ? trip.segments.slice(0, -1).map((s) => s.destination) : trip.connections;
      const connectionUnverified = awardStops.length !== trip.stops;
      if (connectionUnverified) {
        if (!allowFlexible || trip.stops !== cashStops.length || normalizedFlight(first.flightNumber) !== flightNumbers[0]) continue;
      } else if (cashStops.join(',') !== awardStops.join(',')) continue;
      const identical = strict && offer.segments.length === flightNumbers.length && offer.segments.every((s, i) =>
        normalizedFlight(s.flightNumber) === flightNumbers[i] && localMinute(trip.segments?.[i]?.departsAt) === s.departsAt
        && localMinute(trip.segments?.[i]?.arrivesAt) === s.arrivesAt);
      matches.push({ offer, trip, identical, ...(!strict || connectionUnverified ? { flexible: true } : {}),
        ...(connectionUnverified ? { connectionUnverified: true } : {}), ...(scheduleMismatch ? { scheduleMismatch: true } : {}) });
    }
  }
  return matches.sort((a, b) => matchRank(a) - matchRank(b) || Number(!!a.connectionUnverified) - Number(!!b.connectionUnverified)
    || a.offer.priceUsd - b.offer.priceUsd)[0];
}
export function cashJourneyDuration(offer: CashOffer): number | undefined {
  let total = 0;
  for (const [index, segment] of offer.segments.entries()) {
    if (!Number.isFinite(segment.durationMin) || segment.durationMin <= 0) return undefined;
    total += segment.durationMin;
    const next = offer.segments[index + 1];
    if (next) {
      if (segment.destination !== next.origin || !localMinute(segment.arrivesAt) || !localMinute(next.departsAt)) return undefined;
      const layover = (Date.parse(`${localMinute(next.departsAt)}Z`) - Date.parse(`${localMinute(segment.arrivesAt)}Z`)) / 60000;
      if (!Number.isFinite(layover) || layover < 0) return undefined;
      total += layover;
    }
  }
  return offer.segments.length ? total : undefined;
}
export async function findCashComparison(row: CashFlightRow, trips: TripSummary[], initial: CashResult, minSeats: number,
  maxStops: number | undefined, minCabinPct: number | undefined, search: (query: CashQuery) => Promise<CashResult>, stopped: () => boolean) {
  const matchResult = (result: CashResult, flexible = false) => matchCashFlight(row, trips, result, minSeats, maxStops, minCabinPct, flexible);
  let match = matchResult(initial);
  if (match) return { result: initial, match };
  const candidates: { result: CashResult; match: CashMatch }[] = [];
  const collect = (result: CashResult) => {
    const alternative = matchResult(result, true);
    if (alternative) candidates.push({ result, match: alternative });
  };
  const best = () => candidates.sort((a, b) => matchRank(a.match) - matchRank(b.match)
    || Number(!!a.match.connectionUnverified) - Number(!!b.match.connectionUnverified) || a.match.offer.priceUsd - b.match.offer.priceUsd)[0];
  collect(initial);
  const searchOrReport = async (q: CashQuery) => {
    try { return await search(q); }
    catch (error) {
      const candidate = best();
      if (!candidate) throw error;
      return { ...candidate, warning: error instanceof Error ? error.message : String(error) };
    }
  };
  const hours = cashDepartureHours(row, trips, minSeats, maxStops, minCabinPct);
  const query: CashQuery = { origin: row.origin, destination: row.destination, date: row.date, cabin: row.cabin, adults: 1 };
  for (const departureHour of hours) {
    if (stopped()) return { result: initial };
    const searched = await searchOrReport({ ...query, departureHour });
    if ('result' in searched) return searched;
    const result = searched;
    match = matchResult(result);
    if (match) return { result, match };
    collect(result);
  }
  if (best()?.match.scheduleMismatch) return best()!;
  for (const hour of hours) {
    if (stopped()) return { result: initial };
    const searched = await searchOrReport({ ...query, departureHour: Math.max(0, hour - 2), departureEndHour: Math.min(24, hour + 3) });
    if ('result' in searched) return searched;
    match = matchResult(searched);
    if (match) return { result: searched, match };
    collect(searched);
  }
  if (best()?.match.scheduleMismatch) return best()!;
  for (const origin of cashCityAirports(row.origin)) {
    for (const destination of cashCityAirports(row.destination)) {
      if (origin === destination) continue;
      for (const hour of hours) {
        if (stopped()) return { result: initial };
        const searched = await searchOrReport({ ...query, origin, destination, departureHour: Math.max(0, hour - 1), departureEndHour: Math.min(24, hour + 2) });
        if ('result' in searched) return searched;
        const result = searched;
        match = matchResult(result, true);
        if (match) {
          if (!match.flexible && !match.connectionUnverified) return { result, match };
          candidates.push({ result, match });
        }
      }
    }
  }
  return best() ?? { result: initial };
}

export async function findSeparateTicketComparison(row: CashFlightRow, trips: TripSummary[], minSeats: number,
  maxStops: number | undefined, minCabinPct: number | undefined, search: (query: CashQuery) => Promise<CashResult>, stopped: () => boolean) {
  for (const trip of trips) {
    if (stopped()) return undefined;
    if (!eligibleCashTrip(row, trip, minSeats, maxStops, minCabinPct) || trip.stops < 1
      || trip.segments?.length !== trip.stops + 1) continue;
    const segments = trip.segments;
    if (segments[0].origin !== row.origin || segments.at(-1)?.destination !== row.destination
      || segments.some((segment, i) => !localMinute(segment.departsAt) || !localMinute(segment.arrivesAt)
        || !segment.flightNumber || normalizedFlight(segment.flightNumber) !== normalizedFlight(trip.flightNumbers[i] ?? '')
        || (segment.cabin && segment.cabin.toLowerCase() !== trip.cabin)
        || (i > 0 && segment.origin !== segments[i - 1].destination))) continue;
    const tickets: NonNullable<CashMatch['separateTickets']> = [];
    const cashSegments: CashOffer['segments'] = [];
    let lastResult: CashResult | undefined;
    for (const segment of segments) {
      if (stopped()) return undefined;
      const query: CashQuery = { origin: segment.origin, destination: segment.destination,
        date: segment.departsAt.slice(0, 10), cabin: trip.cabin, adults: 1 };
      const exact = (result: CashResult) => {
        if (result.query.origin !== query.origin || result.query.destination !== query.destination
          || result.query.date !== query.date || result.query.cabin !== query.cabin || result.query.adults !== 1) return undefined;
        return result.offers.filter((offer) => offer.segments.length === 1 && Number.isFinite(offer.priceUsd) && offer.priceUsd > 0
          && offer.segments[0].origin === segment.origin && offer.segments[0].destination === segment.destination
          && normalizedFlight(offer.segments[0].flightNumber) === normalizedFlight(segment.flightNumber)
          && localMinute(offer.segments[0].departsAt) === localMinute(segment.departsAt)
          && localMinute(offer.segments[0].arrivesAt) === localMinute(segment.arrivesAt))
          .sort((a, b) => a.priceUsd - b.priceUsd)[0];
      };
      let result = await search(query);
      let offer = exact(result);
      if (!offer) {
        result = await search({ ...query, departureHour: Number(segment.departsAt.slice(11, 13)) });
        offer = exact(result);
      }
      if (!offer) break;
      tickets.push({ priceUsd: offer.priceUsd, flightNumber: segment.flightNumber, searchUrl: result.searchUrl });
      cashSegments.push(offer.segments[0]);
      lastResult = result;
    }
    if (tickets.length === segments.length && lastResult && !stopped()) {
      const offer: CashOffer = { priceUsd: tickets.reduce((sum, ticket) => sum + ticket.priceUsd, 0),
        airlines: trip.carriers, segments: cashSegments };
      return { result: lastResult, match: { offer, trip, identical: true, separateTickets: tickets } satisfies CashMatch };
    }
  }
  return undefined;
}
export function mileValue(priceUsd: number, miles: number, taxes: number, currency: string, taxesKnown: boolean) {
  if (!Number.isFinite(priceUsd) || priceUsd <= 0 || !Number.isFinite(miles) || miles <= 0) throw new Error('Cash fare and miles must be positive');
  const rate = FX_TO_USD[currency.toUpperCase()];
  const gross = !taxesKnown || !Number.isFinite(taxes) || taxes < 0 || !rate;
  const taxesUsd = gross ? undefined : taxes * rate;
  return { usdPerMile: (priceUsd - (taxesUsd ?? 0)) / miles, gross, approximateFx: !gross && currency.toUpperCase() !== 'USD' };
}
export function comparisonValue(match: CashMatch, row: CashFlightRow) {
  const trip = match.trip;
  const taxes = awardTax(row, trip);
  return { ...mileValue(match.offer.priceUsd, trip.miles, taxes?.usd ?? taxes?.amount ?? 0, taxes?.usd != null ? 'USD' : taxes?.currency ?? 'USD', !!taxes),
    estimatedTaxes: taxes?.estimated ?? false };
}
export function purchaseComparison(match: CashMatch, row: CashFlightRow, offers: PurchaseOffer[]) {
  const estimate = purchaseEstimate(row.source, match.trip.miles, offers);
  if (!estimate) return undefined;
  const value = comparisonValue(match, row);
  const { pointsUsd } = estimate;
  const taxes = awardTax(row, match.trip);
  const taxesUsd = value.gross || !taxes ? undefined : taxes.usd ?? taxes.amount * FX_TO_USD[taxes.currency.toUpperCase()];
  const totalUsd = taxesUsd === undefined ? undefined : pointsUsd + taxesUsd;
  return { ...estimate, taxesUsd, totalUsd, approximateFx: value.approximateFx, estimatedTaxes: value.estimatedTaxes,
    savingsPct: totalUsd === undefined ? undefined : 100 * (1 - totalUsd / match.offer.priceUsd) };
}
