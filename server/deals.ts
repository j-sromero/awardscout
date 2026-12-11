import { callTool, SeatsLiveError } from './seatsLive.ts';
import { AIRPORTS } from './airports.ts';
import { CABINS, type Cabin } from './reference/programs.ts';

const DEAL_ORIGIN_COUNTRIES = new Set(['ES', 'IT', 'PT', 'FR', 'DE', 'GB']);
export const DEAL_ORIGINS = [...new Set(AIRPORTS.filter((airport) => DEAL_ORIGIN_COUNTRIES.has(airport.country)).map((airport) => airport.iata))];
const DEAL_ORIGIN_SET = new Set(DEAL_ORIGINS);

export interface Deal {
  origin: string; destination: string; cabin: Cabin; miles_price: number;
  mileage_program: string; departs_at: string; stops: number;
  taxes?: string | null; carriers?: string | null; flight_numbers?: string | null; remaining_seats?: number | null;
}

export interface DealsResult { deals: Deal[]; has_more: boolean }

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const optionalString = (value: unknown) => value === undefined || value === null || typeof value === 'string';
const optionalSeats = (value: unknown) => value === undefined || value === null ||
  (typeof value === 'number' && Number.isInteger(value) && value >= 0);

function isDeal(value: unknown): value is Deal {
  return record(value) && typeof value.origin === 'string' && /^[A-Z]{3}$/.test(value.origin)
    && typeof value.destination === 'string' && /^[A-Z]{3}$/.test(value.destination)
    && typeof value.cabin === 'string' && CABINS.some((cabin) => cabin === value.cabin)
    && typeof value.miles_price === 'number' && Number.isFinite(value.miles_price) && value.miles_price > 0
    && typeof value.mileage_program === 'string' && value.mileage_program.length > 0
    && typeof value.departs_at === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value.departs_at)
    && typeof value.stops === 'number' && Number.isInteger(value.stops) && value.stops >= 0
    && optionalString(value.taxes) && optionalString(value.carriers) && optionalString(value.flight_numbers)
    && optionalSeats(value.remaining_seats);
}

export async function findDeals(run = callTool): Promise<DealsResult> {
  const result = await run('find_deals', { origins: DEAL_ORIGINS });
  if (result.isError) throw new SeatsLiveError(502, 'upstream', result.text || 'Seats.aero could not find deals.');
  const data: unknown = result.data;
  if (!record(data) || !Array.isArray(data.deals) || !data.deals.every(isDeal) || typeof data.has_more !== 'boolean') {
    throw new SeatsLiveError(502, 'upstream', 'Seats.aero returned an invalid deals response.');
  }
  return { deals: data.deals.filter((deal) => DEAL_ORIGIN_SET.has(deal.origin)), has_more: data.has_more };
}
