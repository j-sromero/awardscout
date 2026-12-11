export type AirportSize = 'all' | 'medium' | 'large' | 'hubs';

import { MAJOR_HUBS } from '../../../server/reference/airportHubs.ts';
export { MAJOR_HUBS };

export function matchesAirportSize(rank: number | undefined, size: AirportSize, code?: string): boolean {
  if (size === 'all') return true;
  if (size === 'hubs') return !!code && MAJOR_HUBS.has(code);
  return rank !== undefined && rank >= (size === 'large' ? 3 : 2);
}
