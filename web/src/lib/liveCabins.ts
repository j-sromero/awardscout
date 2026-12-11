import type { Cabin } from './types.ts';
import type { SeatsLiveFlight } from '../../../server/seatsLiveSearchTypes.ts';

export function liveCabin(value: string): string {
  const cabin = value.toLowerCase().replace(/[-_ ]/g, '');
  return cabin === 'premiumeconomy' ? 'premium' : cabin;
}

export function filterLiveCabins(flights: SeatsLiveFlight[], cabins?: Cabin[]): SeatsLiveFlight[] {
  return cabins?.length ? flights.filter((flight) => cabins.some((cabin) => cabin === liveCabin(flight.cabin))) : flights;
}
