import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { getAirport } from './airports.ts';
import { cacheGet, cacheSet } from './db.ts';
import { config } from './config.ts';
import { CABINS, type Cabin } from './reference/programs.ts';

export interface CashQuery { origin: string; destination: string; date: string; cabin: Cabin; adults: number; departureHour?: number; departureEndHour?: number }
export interface CashSegment { origin: string; destination: string; departsAt: string; arrivesAt: string; flightNumber: string; durationMin: number }
export interface CashOffer { priceUsd: number; airlines: string[]; segments: CashSegment[] }
export interface CashResult { query: CashQuery; observedAt: string; searchUrl: string; offers: CashOffer[] }
const execute = promisify(execFile);
let queue: Promise<unknown> = Promise.resolve();
const pending = new Map<string, Promise<CashResult>>();
const object = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Invalid cash-flight response object');
  return v as Record<string, unknown>;
};
const string = (v: unknown): string => {
  if (typeof v !== 'string') throw new Error('Invalid cash-flight response string');
  return v;
};
const number = (v: unknown): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('Invalid cash-flight response number');
  return v;
};
function localTime(v: unknown): string {
  const obj = object(v);
  if (!Array.isArray(obj.date) || obj.date.length !== 3 || !Array.isArray(obj.time) || obj.time.length !== 2) throw new Error('Invalid cash-flight timestamp');
  const [y, m, d] = obj.date.map(number), [h, min] = obj.time.map(number);
  const stamp = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  if (!Number.isFinite(Date.parse(`${stamp}Z`)) || new Date(`${stamp}Z`).toISOString().slice(0, 16) !== stamp) throw new Error('Invalid cash-flight timestamp');
  return stamp;
}
export function validateCashQuery(v: unknown): CashQuery {
  const obj = v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
  const origin = typeof obj.origin === 'string' ? obj.origin : '', destination = typeof obj.destination === 'string' ? obj.destination : '', date = typeof obj.date === 'string' ? obj.date : '';
  if (!/^[A-Z]{3}$/.test(origin) || !/^[A-Z]{3}$/.test(destination) || !getAirport(origin) || !getAirport(destination) || origin === destination || !/^\d{4}-\d{2}-\d{2}$/.test(date)
    || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date
    || !CABINS.includes(obj.cabin as Cabin) || obj.adults !== 1
    || (obj.departureHour !== undefined && (typeof obj.departureHour !== 'number' || !Number.isInteger(obj.departureHour) || obj.departureHour < 0 || obj.departureHour > 23))
    || (obj.departureEndHour !== undefined && (typeof obj.departureEndHour !== 'number' || !Number.isInteger(obj.departureEndHour)
      || typeof obj.departureHour !== 'number' || obj.departureEndHour <= obj.departureHour || obj.departureEndHour > 24))) {
    throw Object.assign(new Error('Choose valid airports, date and cabin. Cash comparison currently supports one adult.'), { status: 400 });
  }
  return { origin, destination, date, cabin: obj.cabin as Cabin, adults: number(obj.adults),
    ...(obj.departureHour === undefined ? {} : { departureHour: number(obj.departureHour) }),
    ...(obj.departureEndHour === undefined ? {} : { departureEndHour: number(obj.departureEndHour) }) };
}
export function cashKey(q: CashQuery): string { return JSON.stringify([q.origin, q.destination, q.date, q.cabin, q.adults,
  ...(q.departureHour === undefined ? [] : [q.departureHour]), ...(q.departureEndHour === undefined ? [] : [q.departureEndHour])]); }
export function parseCashResult(v: unknown, query: CashQuery): CashResult {
  const obj = object(v), rawQuery = object(obj.query);
  if (rawQuery.origin !== query.origin || rawQuery.destination !== query.destination || rawQuery.date !== query.date
    || rawQuery.adults !== query.adults || rawQuery.currency !== 'USD' || (rawQuery.departure_hour ?? undefined) !== query.departureHour
    || (rawQuery.departure_end_hour ?? undefined) !== query.departureEndHour
    || rawQuery.cabin !== (query.cabin === 'premium' ? 'premium-economy' : query.cabin)) throw new Error('Cash-flight response does not match the requested search');
  const observedAt = string(obj.observedAt), searchUrl = string(obj.searchUrl);
  if (!Number.isFinite(Date.parse(observedAt)) || new URL(searchUrl).origin !== 'https://www.google.com') throw new Error('Invalid cash-flight observation metadata');
  if (!Array.isArray(obj.itineraries)) throw new Error('Cash-flight response missing itineraries');
  const offers: CashOffer[] = obj.itineraries.flatMap((v) => {
    const item = object(v);
    if (item.price == null) return [];
    const price = number(item.price);
    if (price <= 0 || !Array.isArray(item.airlines) || !Array.isArray(item.flights) || !item.flights.length || !Array.isArray(item.flightNumbers)) throw new Error('Invalid cash-flight itinerary');
    const numbers = item.flightNumbers.map(string);
    const segments = item.flights.map((v, i): CashSegment => {
      const seg = object(v);
      return { origin: string(object(seg.from_airport).code), destination: string(object(seg.to_airport).code),
        departsAt: localTime(seg.departure), arrivesAt: localTime(seg.arrival), durationMin: number(seg.duration), flightNumber: numbers[i] ?? '' };
    });
    if (segments[0].origin !== query.origin || segments.at(-1)?.destination !== query.destination || segments[0].departsAt.slice(0, 10) !== query.date) throw new Error('Cash itinerary has mismatching route or date');
    return [{ priceUsd: price, airlines: item.airlines.map(string), segments }];
  });
  return { query, observedAt, searchUrl, offers };
}
export function searchCashFlights(v: unknown): Promise<CashResult> {
  const query = validateCashQuery(v), key = `cash-flights:v2:USD:${cashKey(query)}`;
  const cached = cacheGet(key);
  if (cached) return Promise.resolve(cached as CashResult);
  const existing = pending.get(key);
  if (existing) return existing;
  const work = queue.then(async () => {
    const python = process.env.CASH_FLIGHTS_PYTHON || resolve(homedir(), '.local/share/awardscout/cash-venv/bin/python');
    const desktop = process.platform !== 'linux' || !!process.env.DISPLAY || !!process.env.WAYLAND_DISPLAY;
    const { stdout } = await execute(python, [resolve(config.root, 'scripts/cash-flight-poc.py'), '--browser',
      ...(desktop && process.env.CASH_FLIGHTS_HEADLESS !== '1' ? ['--headed'] : []),
      '--origin', query.origin, '--destination', query.destination, '--date', query.date, '--cabin', query.cabin === 'premium' ? 'premium-economy' : query.cabin,
      '--adults', String(query.adults), '--currency', 'USD',
      ...(query.departureHour === undefined ? [] : ['--departure-hour', String(query.departureHour)]),
      ...(query.departureEndHour === undefined ? [] : ['--departure-end-hour', String(query.departureEndHour)])], { timeout: 100000, maxBuffer: 4 * 1024 * 1024 }).catch((error: Error & { code?: string; stderr?: string; killed?: boolean }) => {
      const diagnostic = error.stderr?.split('\n').find((line) => line.startsWith('Cash search error: '))?.replace('Cash search error: ', '');
      const message = error.code === 'ENOENT' ? 'Cash-flight Python runtime is missing (ENOENT). Follow the local setup instructions in README.'
        : error.killed ? 'Cash-flight search timed out. Try again later.'
        : diagnostic ?? `Cash-flight process failed: ${error.stderr?.trim().split('\n').at(-1) ?? error.message}`;
      throw new Error(message, { cause: error });
    });
    const result = parseCashResult(JSON.parse(stdout), query);
    cacheSet(key, result, 30 * 60000);
    return result;
  }).finally(() => pending.delete(key));
  queue = work.catch(() => undefined); // A failed request must not block later queued searches.
  pending.set(key, work);
  return work;
}
