import type { FlightRow } from './types.ts';
import { britishAirwaysAwardUrl, finnairAwardUrl, iberiaAwardUrl, isValidAwardLeg, qatarAwardUrl } from '../../../server/bookingLinks.ts';

type Leg = Pick<FlightRow, 'origin' | 'destination' | 'date' | 'cabin'>;
export interface LegFilters { origin: string; destination: string; startDate: string; endDate: string }

export function matchesLegFilters(row: Pick<Leg, 'origin' | 'destination' | 'date'>, filters: LegFilters): boolean {
  return (!filters.origin || row.origin === filters.origin)
    && (!filters.destination || row.destination === filters.destination)
    && (!filters.startDate || row.date >= filters.startDate)
    && (!filters.endDate || row.date <= filters.endDate);
}

function dateMillis(date: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date ? undefined : parsed.getTime();
}

export function compatibleStay(out: Leg, ret: Leg, minNights: number, maxNights: number): number | undefined {
  if (out.origin !== ret.destination || out.destination !== ret.origin || out.cabin !== ret.cabin) return undefined;
  const start = dateMillis(out.date), end = dateMillis(ret.date);
  if (start === undefined || end === undefined) return undefined;
  const nights = (end - start) / 86_400_000;
  return nights >= minNights && nights <= maxNights ? nights : undefined;
}

export function prefilledBookingUrl(row: Leg & Pick<FlightRow, 'source'>, minSeats?: number): string | undefined {
  const { origin, destination, date, cabin, source } = row;
  switch (source) {
    case 'british': return britishAirwaysAwardUrl(origin, destination, date);
    case 'iberia': return iberiaAwardUrl(origin, destination, date);
    case 'qatar': return qatarAwardUrl(origin, destination, date, cabin, minSeats);
    case 'finnair':
      return isValidAwardLeg(origin, destination, date) ? finnairAwardUrl(origin.trim().toUpperCase(), destination.trim().toUpperCase(), date) : undefined;
    default: return undefined;
  }
}

export function availableBookingUrl(links: { link: string; primary?: boolean }[]): string | undefined {
  const safe = links.filter(({ link }) => {
    if (!URL.canParse(link)) return false;
    return new URL(link).protocol === 'https:';
  });
  return (safe.find((link) => link.primary) ?? safe[0])?.link;
}
