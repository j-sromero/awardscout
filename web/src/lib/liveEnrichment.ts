import type { FlightQuery, FlightRow, FlightSearchResult } from './types.ts';
import type { SeatsLiveSearchRequest } from '../../../server/seatsLiveSearchTypes.ts';

export function liveSearchPlan(result: FlightSearchResult, supported: string[]): SeatsLiveSearchRequest[] {
  const q = result.query;
  const origins = [...new Set(result.resolved.origins.flatMap((side) => side.codes))];
  const destinations = [...new Set(result.resolved.destinations.flatMap((side) => side.codes))];
  const programs = supported.filter((program) => (!q.sources?.length || q.sources.includes(program)) && !q.excludeSources?.includes(program));
  const plan: SeatsLiveSearchRequest[] = [];
  const start = Date.parse(`${result.resolved.startDate}T00:00:00Z`);
  const end = Date.parse(`${result.resolved.endDate}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start > 60 * 86400_000) {
    throw new Error('Live enrichment requires a valid date window of at most 60 days.');
  }
  for (let time = start; time <= end; time += 86400_000) {
    if (q.weekdays?.length && !q.weekdays.includes(new Date(time).getUTCDay())) continue;
    for (const origin of origins) for (const destination of destinations) {
      if (origin === destination) continue;
      for (const program of programs) plan.push({
        origin, destination, date: new Date(time).toISOString().slice(0, 10), program,
        minSeats: q.minSeats ?? 1, maxStops: q.directOnly ? 0 : q.maxStops, minCabinPct: q.mixedCabinPct,
        ...(q.force ? { force: true } : {}),
      });
    }
  }
  return plan;
}

const rowIdentity = (row: FlightRow) => JSON.stringify([row.date, row.origin, row.destination, row.source, row.cabin]);

export function mergeLiveRows(existing: FlightRow[], incoming: FlightRow[]): FlightRow[] {
  const merged = new Map(existing.map((row) => [rowIdentity(row), row]));
  for (const row of incoming) {
    const key = rowIdentity(row);
    const previous = merged.get(key);
    if (!previous || Date.parse(row.updatedAt) >= Date.parse(previous.updatedAt)) merged.set(key, row);
  }
  return [...merged.values()];
}

export function liveEnrichmentRestriction(query: FlightQuery): 'roundTrip' | 'aircraft' | null {
  if (query.roundTrip) return 'roundTrip';
  if (query.aircraft?.length) return 'aircraft';
  return null;
}
