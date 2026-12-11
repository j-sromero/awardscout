import type { Cabin, TripSummary } from './types.ts';

export function selectDetailTrips(trips: TripSummary[], cabin?: Cabin, minSeats = 1, maxStops?: number) {
  const matching = trips.filter((trip) => (!cabin || trip.cabin === cabin) && (trip.seats <= 0 || trip.seats >= minSeats)
    && (maxStops === undefined || trip.stops <= maxStops));
  const cheapest = matching.reduce<TripSummary | undefined>((best, trip) =>
    !best || trip.miles < best.miles ? trip : best, undefined);
  return { trips: matching, cheapest };
}
