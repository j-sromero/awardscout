import type { FlightRow } from './search.ts';

export function nonstopRow(row: FlightRow): FlightRow | null {
  if (!row.direct || !row.nonstop) return null;
  return {
    ...row, ...row.nonstop,
    trips: row.trips?.filter((trip) => trip.stops === 0),
    affordable: undefined, deal: undefined, dealRatio: undefined,
    taxesEstimated: false, taxesRouteEstimated: false,
    liveObservation: row.liveObservation ? {
      ...row.liveObservation,
      taxes: row.trips?.find((trip) => trip.stops === 0)?.taxesKnown === false
        ? undefined : `+ ${row.nonstop.taxes} ${row.nonstop.taxesCurrency}`,
      taxesKnown: row.trips?.find((trip) => trip.stops === 0)?.taxesKnown !== false,
    } : undefined,
  };
}
