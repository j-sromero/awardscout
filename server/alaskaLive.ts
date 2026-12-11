import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { getAirport } from './airports.ts';
import { config } from './config.ts';

export interface AlaskaLiveRequest {
  origin: string; destination: string; date: string; adults: number;
}

export interface AlaskaDay {
  date: string; available: boolean; pointsPerPerson?: number; usdTaxesPerPerson?: number;
}

export interface AlaskaCalendar {
  origin: string; destination: string; month: string; adults: number; cabin: 'business';
  source: string; retrievedAt: string; fareBasis: string; days: AlaskaDay[];
}

const execute = promisify(execFile);
type Runner = (request: AlaskaLiveRequest, signal: AbortSignal) => Promise<unknown>;
const runBrowser: Runner = async (request, signal) => {
  const python = process.env.ALASKA_CALENDAR_PYTHON || resolve(homedir(), '.local/share/pipx/venvs/avios-cli/bin/python');
  try {
    const { stdout } = await execute(python, [
      resolve(config.root, 'scripts/alaska-calendar-poc.py'), request.origin, request.destination,
      request.date.slice(0, 7), '--date', request.date, '--adults', String(request.adults), '--cabin', 'business',
    ], { signal, timeout: 12 * 60_000, maxBuffer: 1024 * 1024 });
    return JSON.parse(stdout) as unknown;
  } catch (error) {
    const e = error as Error & { code?: string; stderr?: string; killed?: boolean };
    if (signal.aborted) throw Object.assign(new Error('Alaska search cancelled.'), { status: 499 });
    const diagnostic = e.stderr?.split('\n').find((line) => line.startsWith('Alaska calendar error: '))?.slice(23);
    throw Object.assign(new Error(e.code === 'ENOENT'
      ? 'Alaska calendar Python runtime is missing; see README setup.'
      : e.killed ? 'Alaska calendar search timed out.' : diagnostic || `Alaska calendar failed: ${e.message}`), { status: 502 });
  }
};

let runner: Runner = runBrowser;
let busy = false;
export function setAlaskaRunner(value?: Runner) { runner = value ?? runBrowser; }

function invalid(message: string): never { throw Object.assign(new Error(message), { status: 400 }); }
function validDate(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
}

export function validateAlaskaRequest(value: unknown): AlaskaLiveRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid('Invalid Alaska search.');
  const q = value as Record<string, unknown>;
  if (typeof q.origin !== 'string' || typeof q.destination !== 'string' || !/^[A-Z]{3}$/.test(q.origin)
    || !/^[A-Z]{3}$/.test(q.destination) || q.origin === q.destination || !getAirport(q.origin) || !getAirport(q.destination)) {
    return invalid('Choose two different valid airport codes.');
  }
  if (typeof q.date !== 'string' || !validDate(q.date)) return invalid('Choose a valid date.');
  if (typeof q.adults !== 'number' || !Number.isInteger(q.adults) || q.adults < 1 || q.adults > 8) return invalid('Choose 1 to 8 adults.');
  return { origin: q.origin, destination: q.destination, date: q.date, adults: q.adults };
}

export function parseAlaskaCalendar(value: unknown, q: AlaskaLiveRequest): AlaskaCalendar {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Alaska calendar response.');
  const v = value as Record<string, unknown>;
  const month = q.date.slice(0, 7);
  if (v.origin !== q.origin || v.destination !== q.destination || v.month !== month || v.adults !== q.adults
    || v.cabin !== 'business' || typeof v.source !== 'string' || typeof v.retrievedAt !== 'string'
    || !Number.isFinite(Date.parse(v.retrievedAt)) || v.fareBasis !== 'per person, one way' || !Array.isArray(v.days)) {
    throw new Error('Alaska calendar response does not match the search.');
  }
  const source = new URL(v.source);
  if (source.origin !== 'https://www.alaskaair.com' || source.username || source.password || source.pathname !== '/search/calendar'
    || source.searchParams.get('O') !== q.origin || source.searchParams.get('D') !== q.destination
    || source.searchParams.get('OD') !== q.date || source.searchParams.get('CM') !== month
    || source.searchParams.get('A') !== String(q.adults) || source.searchParams.get('FareType') !== 'Business'
    || source.searchParams.get('ShoppingMethod') !== 'onlineaward' || source.searchParams.get('RT') !== 'false') {
    throw new Error('Invalid Alaska calendar source.');
  }
  const count = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  if (v.days.length !== count) throw new Error('Alaska calendar returned an incomplete month.');
  const days = v.days.map((item: unknown, index: number): AlaskaDay => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Invalid Alaska calendar day.');
    const day = item as Record<string, unknown>;
    if (day.date !== `${month}-${String(index + 1).padStart(2, '0')}` || typeof day.available !== 'boolean') throw new Error('Invalid Alaska calendar date.');
    if (!day.available) return { date: day.date as string, available: false };
    if (typeof day.pointsPerPerson !== 'number' || !Number.isSafeInteger(day.pointsPerPerson) || day.pointsPerPerson <= 0
      || typeof day.usdTaxesPerPerson !== 'number' || !Number.isFinite(day.usdTaxesPerPerson) || day.usdTaxesPerPerson < 0) {
      throw new Error('Invalid Alaska calendar fare.');
    }
    return { date: day.date as string, available: true, pointsPerPerson: day.pointsPerPerson, usdTaxesPerPerson: day.usdTaxesPerPerson };
  });
  return { origin: q.origin, destination: q.destination, month, adults: q.adults, cabin: 'business',
    source: source.href, retrievedAt: v.retrievedAt, fareBasis: v.fareBasis, days };
}

export async function searchAlaskaCalendar(input: unknown, signal: AbortSignal): Promise<AlaskaCalendar> {
  const q = validateAlaskaRequest(input);
  if (signal.aborted) throw Object.assign(new Error('Alaska search cancelled.'), { status: 499 });
  if (busy) throw Object.assign(new Error('Another Alaska calendar search is already running.'), { status: 409 });
  busy = true;
  try { return parseAlaskaCalendar(await runner(q, signal), q); }
  finally { busy = false; }
}
