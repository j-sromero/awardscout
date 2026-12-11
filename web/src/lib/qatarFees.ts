import { useMemo } from 'react';
import { post } from './api.ts';
import { useAsync } from './store.tsx';
import { needsQatarFee, qatarFeeRouting } from '../../../server/awardTaxes.ts';
import type { FlightRow, TripSummary } from './types.ts';
import type { QatarFeesResult } from '../../../server/reference/qatarFees.ts';

const pending = new Map<string, Promise<QatarFeesResult>>();
export function useQatarFees(row: Pick<FlightRow, 'source' | 'origin' | 'destination' | 'date' | 'liveObservation'> | undefined, trips: TripSummary[]) {
  const needed = !!row && trips.some((trip) => needsQatarFee(row, trip));
  const key = needed ? `${row.origin}:${row.destination}:${row.date.slice(0, 4)}` : '';
  const state = useAsync(async () => {
    if (!needed || !row) return undefined;
    let request = pending.get(key);
    if (!request) {
      request = post<QatarFeesResult>('/avios/qatar-fees', { from: row.origin, to: row.destination })
        .finally(() => pending.delete(key));
      pending.set(key, request);
    }
    return { key, result: await request };
  }, [key]);
  const enriched = useMemo(() => trips.map((trip) => {
    if (!row || !needsQatarFee(row, trip) || state.data?.key !== key) return trip;
    const routing = qatarFeeRouting(row, trip);
    const fee = state.data.result.fees.find((fee) => fee.routing === routing && fee.cabin === trip.cabin);
    return fee ? { ...trip, qatarFee: fee } : trip;
  }), [trips, row, state.data, key]);
  return { trips: enriched, loading: needed && state.loading, error: needed ? state.error : null,
    reload: state.reload, unavailable: needed && !state.loading && !state.error && state.data?.key === key
      && enriched.some((trip) => row && needsQatarFee(row, trip)) };
}
