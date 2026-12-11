import { fmtDuration } from './format.ts';
import type { TripSegment, TripSummary } from './types.ts';

export function layoverDuration(arrival: TripSegment, departure: TripSegment): number | undefined {
  if (arrival.destination !== departure.origin) return undefined;
  const localTimestamp = (value: string) => /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value)
    ? Date.parse(`${value.replace(' ', 'T').slice(0, 19)}Z`) : NaN;
  const minutes = arrival.arrivesAtUtc && departure.departsAtUtc
    ? (Date.parse(departure.departsAtUtc) - Date.parse(arrival.arrivesAtUtc)) / 60000
    : (localTimestamp(departure.departsAt) - localTimestamp(arrival.arrivesAt)) / 60000;
  return Number.isFinite(minutes) && minutes >= 0 ? Math.round(minutes) : undefined;
}

export function itineraryDurationRange(trips: TripSummary[] | undefined, directOnly: boolean): { min: number; max: number } | null {
  const durations = (trips ?? [])
    .filter((trip) => (!directOnly || trip.stops === 0) && Number.isFinite(trip.durationMin) && trip.durationMin > 0)
    .map((trip) => trip.durationMin);
  if (!durations.length) return null;
  return { min: Math.min(...durations), max: Math.max(...durations) };
}

export function itineraryDuration(trips: TripSummary[] | undefined, directOnly: boolean): string | null {
  const range = itineraryDurationRange(trips, directOnly);
  if (!range) return null;
  return range.min === range.max ? fmtDuration(range.min) : `${fmtDuration(range.min)} – ${fmtDuration(range.max)}`;
}
