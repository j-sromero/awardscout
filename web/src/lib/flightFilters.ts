import type { Cabin, FlightRow } from './types.ts';
import { nonstopRow } from '../../../server/nonstopRows.ts';

export function filterFlightRows(rows: FlightRow[], filters: FlightFilters): FlightRow[] {
  return rows.flatMap((row) => {
    const candidate = filters.directOnly ? nonstopRow(row) : row;
    return candidate && matchesFlightFilters(candidate, filters) ? [candidate] : [];
  });
}

export interface FlightFilters {
  cabins: Cabin[]; sources: string[]; sourceMode?: 'include' | 'exclude'; origins?: string[]; maxMiles?: number; directOnly: boolean; minSeats?: number;
}

export function matchesFlightFilters(row: FlightRow, filters: FlightFilters): boolean {
  return (!filters.cabins.length || filters.cabins.includes(row.cabin)) &&
    (!filters.sources.length || filters.sources.includes(row.source) === (filters.sourceMode !== 'exclude')) &&
    (!filters.origins?.length || filters.origins.includes(row.origin)) &&
    (filters.maxMiles == null || row.miles <= filters.maxMiles) &&
    (!filters.directOnly || row.direct) &&
    (filters.minSeats == null || !row.seatsKnown || row.seats >= filters.minSeats);
}
