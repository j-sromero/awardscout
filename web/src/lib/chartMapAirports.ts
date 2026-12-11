import { matchesAirportSize, type AirportSize } from './airportSize.ts';

export interface MapAirport { iata: string; lat: number; lon: number; rank: number }

export function chartMapAirports<T extends MapAirport>(airports: Iterable<T>, size: AirportSize, anchors: ReadonlySet<string>): T[] {
  return [...airports].filter((airport) =>
    Number.isFinite(airport.lat) && Number.isFinite(airport.lon)
    && (matchesAirportSize(airport.rank, size, airport.iata) || anchors.has(airport.iata))
  );
}
