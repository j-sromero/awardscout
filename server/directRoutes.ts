import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AIRPORTS, getAirport, distanceMiles, resolvePlace } from './airports.ts';
import { greatCircleMiles } from './distance.ts';

export interface Carrier { code: string; name: string }
export interface DirectRoute { from: string; to: string; carriers: Carrier[] }
export interface DirectRouteData {
  asOf: string;
  source: { name: string; url: string };
  routes: DirectRoute[];
}
export interface ConnectingRoute {
  via: string; legs: [DirectRoute, DirectRoute]; distanceMiles: number | null;
}
export interface RouteConnectionsData extends DirectRouteData {
  connections: ConnectingRoute[];
  sameAirlineConnections: ConnectingRoute[];
}

export function withinMaxDetour(direct: number, first: number, second: number): boolean {
  if (![direct, first, second].every(Number.isFinite) || direct <= 0 || first < 0 || second < 0) {
    throw new Error('Cannot determine route detour from invalid airport distances');
  }
  return first + second <= direct * 1.5;
}

export function sameAirlineConnections(connections: ConnectingRoute[], from: string, to: string): ConnectingRoute[] {
  const origin = getAirport(from), destination = getAirport(to);
  if (!origin || !destination) throw new Error('Cannot determine route detour without airport coordinates');
  const direct = greatCircleMiles(origin, destination);
  return connections.flatMap((connection) => {
    const stop = getAirport(connection.via);
    if (!stop) throw new Error(`Cannot determine route detour for ${connection.via}: airport coordinates unavailable`);
    if (!withinMaxDetour(direct, greatCircleMiles(origin, stop), greatCircleMiles(stop, destination))) return [];
    const secondCodes = new Set(connection.legs[1].carriers.map((carrier) => carrier.code).filter(Boolean));
    const shared = connection.legs[0].carriers.filter((carrier) => carrier.code && secondCodes.has(carrier.code));
    if (!shared.length) return [];
    return [{ ...connection, legs: [
      { ...connection.legs[0], carriers: shared },
      { ...connection.legs[1], carriers: shared },
    ] as [DirectRoute, DirectRoute] }];
  });
}

export function routeConnections(from: string, to: string, data?: DirectRouteData): RouteConnectionsData {
  const origin = from.trim().toUpperCase(), destination = to.trim().toUpperCase();
  if (!getAirport(origin) || !getAirport(destination) || origin === destination) {
    throw Object.assign(new Error('Choose two different valid airports'), { status: 400 });
  }
  const source = data ?? routeSnapshot();
  const direct = directRoutes(origin, destination, source);
  const onward = new Map(source.routes.filter((r) => r.to === destination && r.from !== origin).map((r) => [r.from, r]));
  const connections: ConnectingRoute[] = [];
  const seen = new Set<string>();
  for (const first of source.routes) {
    if (first.from !== origin || first.to === origin || first.to === destination || seen.has(first.to)) continue;
    const second = onward.get(first.to);
    if (!second) continue;
    const a = distanceMiles(origin, first.to), b = distanceMiles(first.to, destination);
    connections.push({ via: first.to, legs: [first, second], distanceMiles: a === null || b === null ? null : Math.round(a + b) });
    seen.add(first.to);
  }
  connections.sort((a, b) => (a.distanceMiles ?? Infinity) - (b.distanceMiles ?? Infinity) || a.via.localeCompare(b.via));
  return { ...direct, connections, sameAirlineConnections: sameAirlineConnections(connections, origin, destination) };
}

export interface RawRouteAirport { routes: { iata: string; carriers: { iata: string; name: string }[] }[] }
export function buildDirectRoutes(raw: Record<string, RawRouteAirport>): { routes: DirectRoute[]; skipped: number } {
  const pairs = new Map<string, DirectRoute>();
  let skipped = 0;
  for (const [from, airport] of Object.entries(raw)) {
    if (!Array.isArray(airport.routes)) throw new Error(`Invalid route list for ${from}`);
    for (const route of airport.routes) {
      if (!getAirport(from) || !getAirport(route.iata) || from === route.iata) { skipped++; continue; }
      if (!Array.isArray(route.carriers) || route.carriers.some((c) => typeof c.iata !== 'string' || typeof c.name !== 'string')) {
        throw new Error(`Invalid carriers for ${from}-${route.iata}`);
      }
      const key = `${from}-${route.iata}`;
      const entry = pairs.get(key) ?? { from, to: route.iata, carriers: [] };
      for (const c of route.carriers) {
        if (!entry.carriers.some((existing) => existing.code === c.iata && existing.name === c.name)) entry.carriers.push({ code: c.iata, name: c.name });
      }
      pairs.set(key, entry);
    }
  }
  return { routes: [...pairs.values()], skipped };
}

let snapshot: DirectRouteData | undefined;
let connections: Map<string, Set<string>> | undefined;
function routeSnapshot(): DirectRouteData {
  return snapshot ??= JSON.parse(readFileSync(resolve(import.meta.dirname, '../data/direct-routes.json'), 'utf8')) as DirectRouteData;
}

export function directConnectionKnownAbsent(from: string, to: string, data?: DirectRouteData): boolean {
  const index = data ? connectionIndex(data) : (connections ??= connectionIndex(routeSnapshot()));
  const destinations = index.get(from);
  return from === to || (destinations !== undefined && !destinations.has(to));
}

function connectionIndex(data: DirectRouteData): Map<string, Set<string>> {
  const index = new Map<string, Set<string>>();
  for (const route of data.routes) {
    let destinations = index.get(route.from);
    if (!destinations) { destinations = new Set(); index.set(route.from, destinations); }
    destinations.add(route.to);
  }
  return index;
}

export function pruneDirectSearch(origins: string[], destinations: string[]) {
  const viableOrigins = new Set<string>(), viableDestinations = new Set<string>();
  let skippedPairs = 0;
  for (const from of origins) for (const to of destinations) {
    if (directConnectionKnownAbsent(from, to)) { skippedPairs++; continue; }
    viableOrigins.add(from); viableDestinations.add(to);
  }
  return { origins: [...viableOrigins], destinations: [...viableDestinations], skippedPairs };
}

export function directRoutes(from: string, to: string, data?: DirectRouteData): DirectRouteData {
  const origin = from.trim().toUpperCase(), destination = to.trim().toUpperCase();
  if ((!origin && !destination) || (origin && !getAirport(origin)) || (destination && !getAirport(destination))) {
    throw Object.assign(new Error('Choose a valid origin or destination airport'), { status: 400 });
  }

  const source = data ?? routeSnapshot();
  return {
    asOf: source.asOf,
    source: source.source,
    routes: source.routes.filter((r) => (!origin || r.from === origin) && (!destination || r.to === destination)),
  };
}

export function resolveDirectMapEnd(text: string): string[] {
  const value = text.trim();
  if (!value) return [];
  if (/^[A-Za-z]{3}(\s*,\s*[A-Za-z]{3})*$/.test(value)) {
    const codes = [...new Set(value.split(',').map((code) => code.trim().toUpperCase()))];
    if (codes.length === 1 && !getAirport(codes[0])) {
      const place = resolvePlace(codes[0]);
      if (place) return place.airports;
    }
    if (codes.some((code) => !getAirport(code))) throw Object.assign(new Error('Choose valid airports'), { status: 400 });
    return codes;
  }
  const place = resolvePlace(value);
  if (!place) throw Object.assign(new Error('Choose a valid place'), { status: 400 });
  const continents: Record<string, string> = { europe: 'EU', asia: 'AS', 'north-america': 'NA', 'south-america': 'SA', africa: 'AF', oceania: 'OC' };
  const continent = place.kind === 'region' ? continents[place.key] : undefined;
  return continent ? AIRPORTS.filter((airport) => airport.continent === continent).map((airport) => airport.iata) : place.airports;
}

export function directRoutesForAirports(from: string[], to: string[], data?: DirectRouteData): DirectRouteData {
  if ((!from.length && !to.length) || [...from, ...to].some((code) => !/^[A-Z]{3}$/.test(code) || !getAirport(code))) {
    throw Object.assign(new Error('Choose valid origin or destination airports'), { status: 400 });
  }
  const origins = new Set(from), destinations = new Set(to);
  const source = data ?? routeSnapshot();
  return { asOf: source.asOf, source: source.source,
    routes: source.routes.filter((r) => (!origins.size || origins.has(r.from)) && (!destinations.size || destinations.has(r.to))) };
}
