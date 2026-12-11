import qatarFees from '../data/qatar-award-fees.json' with { type: 'json' };
import { FX_TO_USD } from './reference/exchangeRates.ts';
import type { FlightRow, TripSummary } from './search.ts';
import { QATAR_FEE_SOURCE, QATAR_FEE_YEAR } from './reference/qatarFees.ts';

export interface AwardTax { amount: number; currency: string; estimated: boolean; usd?: number }
export function rowTaxesUnknown(row: FlightRow): boolean {
  return (row.liveObservation?.taxesKnown === false && !row.taxesEstimated)
    || (row.source === 'qatar' && row.taxesUsd === 0);
}
interface QatarRoute {
  origin: string; destination: string; via: string[]; travelYear?: number | null;
  fees: { economy: number; business: number; first?: number };
}
const routes: QatarRoute[] = qatarFees.routes;

export function awardTax(row: Pick<FlightRow, 'source' | 'origin' | 'destination' | 'date' | 'liveObservation'>, trip: TripSummary): AwardTax | undefined {
  const provided = Number.isFinite(trip.taxes) && trip.taxes >= 0 && !(row.source === 'qatar' && trip.taxes === 0)
    && (trip.taxesKnown === true || (trip.taxesKnown !== false && trip.taxes > 0 && row.liveObservation?.taxesKnown !== false));
  if (provided) {
    if (row.source !== 'qatar') return { amount: trip.taxes, currency: trip.taxesCurrency, estimated: false };
    const rate = FX_TO_USD[trip.taxesCurrency.toUpperCase()];
    return rate === undefined ? undefined : { amount: trip.taxes * rate, currency: 'USD', estimated: false };
  }
  const routing = qatarFeeRouting(row, trip);
  if (!routing) return undefined;
  const fee = trip.qatarFee;
  const travelYear = Number(row.date.slice(0, 4));
  if (fee && fee.routing === routing && fee.cabin === trip.cabin && fee.source === QATAR_FEE_SOURCE
    && fee.travelYear === QATAR_FEE_YEAR && (travelYear === 2026 || travelYear === QATAR_FEE_YEAR) && fee.currency === 'USD'
    && Number.isFinite(fee.amount) && fee.amount > 0 && Number.isFinite(Date.parse(fee.retrievedAt))) {
    return { amount: fee.amount, currency: 'USD', estimated: true, usd: fee.amount };
  }
  const entry = routes.find((route) => [route.origin, ...route.via, route.destination].join('-') === routing
    && (!('travelYear' in route) ? qatarFees.travelYear === Number(row.date.slice(0, 4))
      : route.travelYear == null || route.travelYear === Number(row.date.slice(0, 4))));
  if (!entry || trip.cabin === 'premium') return undefined;
  const amount = entry.fees[trip.cabin];
  if (amount === undefined) return undefined;
  return { amount, currency: 'USD', estimated: true, usd: amount };
}

export function qatarFeeRouting(row: Pick<FlightRow, 'source' | 'origin' | 'destination' | 'date'>, trip: TripSummary): string | undefined {
  if (row.source !== 'qatar' || !Number.isFinite(trip.taxes) || trip.taxes !== 0
    || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !trip.departsAt || trip.departsAt.slice(0, 10) !== row.date
    || trip.cabin === 'premium' || (trip.mixedCabinPct != null && trip.mixedCabinPct < 100)
    || trip.flightNumbers.length !== trip.stops + 1 || !trip.flightNumbers.every((flight) => /^QR\d+$/i.test(flight))
    || !trip.carriers.length || !trip.carriers.every((carrier) => carrier.toUpperCase() === 'QR')) return undefined;
  const stops = trip.segments?.length ? trip.segments.slice(0, -1).map((segment) => segment.destination) : trip.connections;
  if (stops.length !== trip.stops || trip.stops < 0 || trip.stops > 1
    || (trip.stops === 1 && stops[0] !== 'DOH')) return undefined;
  if (trip.segments?.length && (trip.segments.length !== trip.stops + 1
    || trip.segments[0].origin !== row.origin || trip.segments.at(-1)?.destination !== row.destination
    || trip.segments.some((segment, i) => !segment.flightNumber || segment.flightNumber.toUpperCase() !== trip.flightNumbers[i].toUpperCase()
      || (segment.cabin && segment.cabin.toLowerCase() !== trip.cabin)
      || (i > 0 && segment.origin !== trip.segments![i - 1].destination)))) return undefined;
  return [row.origin, ...stops, row.destination].join('-');
}

export function needsQatarFee(row: Parameters<typeof awardTax>[0], trip: TripSummary): boolean {
  const year = Number(row.date.slice(0, 4));
  return (year === 2026 || year === QATAR_FEE_YEAR) && !!qatarFeeRouting(row, trip) && !awardTax(row, trip);
}

export function hasQatarFeeRoute(origins: string[], destinations: string[]): boolean {
  return routes.some((route) => origins.includes(route.origin) && destinations.includes(route.destination));
}

export function qatarSummaryTax(row: FlightRow): AwardTax | undefined {
  if (row.source !== 'qatar' || row.taxesUsd !== 0 || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)
    || row.cabin === 'premium') return undefined;
  const entries = routes.filter((route) => route.origin === row.origin && route.destination === row.destination
    && (!('travelYear' in route) ? qatarFees.travelYear === Number(row.date.slice(0, 4))
      : route.travelYear == null || route.travelYear === Number(row.date.slice(0, 4))));
  if (entries.length !== 1) return undefined;
  const route = entries[0];
  const amount = route.fees[row.cabin];
  if (amount === undefined) return undefined;
  const candidates = row.trips?.filter((trip) => trip.miles === row.miles);
  if (!candidates?.length || candidates.some((trip) =>
    trip.cabin !== row.cabin || trip.taxes > 0 || trip.stops !== route.via.length
    || !trip.carriers.length || trip.carriers.some((carrier) => carrier.toUpperCase() !== 'QR')
    || (trip.departsAt && trip.departsAt.slice(0, 10) !== row.date)
    || (trip.flightNumbers.length > 0 && (trip.flightNumbers.length !== trip.stops + 1
      || trip.flightNumbers.some((flight) => !/^QR\d+$/i.test(flight))))
    || (trip.connections.length > 0 && trip.connections.join(',') !== route.via.join(','))
    || (trip.mixedCabinPct != null && trip.mixedCabinPct < 100)
    || (trip.segments?.length && trip.segments.length !== trip.stops + 1)
    || trip.segments?.some((segment, i) => segment.origin !== (i === 0 ? row.origin : route.via[i - 1])
      || segment.destination !== (i === trip.stops ? row.destination : route.via[i])
      || (segment.cabin && segment.cabin.toLowerCase() !== row.cabin)))) return undefined;
  return { amount, currency: 'USD', estimated: true, usd: amount };
}

export function applyQatarRowTaxes(row: FlightRow, directOnly = false): void {
  if (row.source !== 'qatar' || row.taxesUsd !== 0 || !row.trips?.length) return;
  const candidates = row.trips.filter((trip) => trip.miles === row.miles && (!directOnly || trip.stops === 0));
  if (!candidates.length) return;
  const taxes = candidates.map((trip) => awardTax(row, trip));
  const first = taxes[0];
  if (!first?.estimated || taxes.some((tax) => !tax?.estimated || tax.amount !== first.amount)) return;
  row.taxes = first.amount;
  row.taxesCurrency = 'USD';
  row.taxesUsd = first.amount;
  row.valueUsd += first.amount;
  row.taxesEstimated = true;
}
