import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import observations from '../data/qatar-calculator-observations.json' with { type: 'json' };
import { getAirport } from './airports.ts';
import { kvGet, kvSet } from './db.ts';
import { config } from './config.ts';

type Prices = { economy: number; business?: number; first?: number };
export interface QatarCalculatorResult {
  origin: string; destination: string; source: string; retrievedAt: string;
  samples: { offPeak: { date: string; prices: Prices }; peak: { date: string; prices: Prices } };
}

const execute = promisify(execFile);
const source = observations.source;
const pending = new Map<string, Promise<QatarCalculatorResult>>();
let queue: Promise<unknown> = Promise.resolve();

function route(origin: unknown, destination: unknown): { origin: string; destination: string } {
  if (typeof origin !== 'string' || typeof destination !== 'string' || !/^[A-Z]{3}$/.test(origin)
    || !/^[A-Z]{3}$/.test(destination) || origin === destination || !getAirport(origin) || !getAirport(destination)) {
    throw Object.assign(new Error('Choose two different valid airport codes.'), { status: 400 });
  }
  return { origin, destination };
}

function object(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Invalid Qatar calculator response.');
  return v as Record<string, unknown>;
}

export function parseQatarResult(value: unknown, origin: string, destination: string): QatarCalculatorResult {
  const result = object(value), samples = object(result.samples);
  if (result.origin !== origin || result.destination !== destination || result.source !== source
    || typeof result.retrievedAt !== 'string' || !Number.isFinite(Date.parse(result.retrievedAt))) {
    throw new Error('Qatar calculator response has invalid route or provenance.');
  }
  const sample = (value: unknown) => {
    const raw = object(value), prices = object(raw.prices);
    if (typeof raw.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.date)
      || !Number.isFinite(Date.parse(raw.date)) || new Date(raw.date).toISOString().slice(0, 10) !== raw.date) {
      throw new Error('Qatar calculator returned an invalid sample date.');
    }
    const number = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
    if (!number(prices.economy) || (prices.business !== undefined && !number(prices.business))
      || (prices.first !== undefined && !number(prices.first))) throw new Error('Qatar calculator returned invalid cabin prices.');
    return { date: raw.date, prices: { economy: prices.economy,
      ...(number(prices.business) ? { business: prices.business } : {}),
      ...(number(prices.first) ? { first: prices.first } : {}) } };
  };
  return { origin, destination, source, retrievedAt: result.retrievedAt,
    samples: { offPeak: sample(samples.offPeak), peak: sample(samples.peak) } };
}

export function getQatarCalculator(origin: string, destination: string): QatarCalculatorResult | null {
  route(origin, destination);
  const cached = kvGet<unknown>(`qatar-calculator:v1:${origin}:${destination}`, null);
  if (cached !== null) return parseQatarResult(cached, origin, destination);
  const found = observations.observations.find((r) => r.origin === origin && r.destination === destination);
  if (!found) return null;
  return parseQatarResult({ origin, destination, source, retrievedAt: observations.retrievedAt,
    samples: { offPeak: { date: observations.sampleDates.offPeak, prices: found.offPeak },
      peak: { date: observations.sampleDates.peak, prices: found.peak } } }, origin, destination);
}

export function fetchQatarCalculator(origin: string, destination: string): Promise<QatarCalculatorResult> {
  route(origin, destination);
  const cached = getQatarCalculator(origin, destination);
  if (cached) return Promise.resolve(cached);
  const key = `${origin}:${destination}`;
  const existing = pending.get(key);
  if (existing) return existing;
  const work = queue.then(async () => {
    if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
      throw new Error('Qatar calculator needs a visible desktop browser; no display is available.');
    }
    const python = process.env.QATAR_CALCULATOR_PYTHON || resolve(homedir(), '.local/share/awardscout/cash-venv/bin/python');
    let stdout: string;
    try {
      ({ stdout } = await execute(python, [resolve(config.root, 'scripts/qatar-calculator.py'), origin, destination],
        { timeout: 150000, maxBuffer: 1024 * 1024 }));
    } catch (error) {
      const e = error as Error & { code?: string; stderr?: string; killed?: boolean };
      const diagnostic = e.stderr?.split('\n').find((line) => line.startsWith('Qatar calculator error: '))?.slice(24);
      throw new Error(e.code === 'ENOENT' ? 'Qatar calculator Python runtime is missing; see README setup.'
        : e.killed ? 'Qatar calculator timed out.' : diagnostic || `Qatar calculator failed: ${e.message}`, { cause: error });
    }
    const result = parseQatarResult(JSON.parse(stdout), origin, destination);
    kvSet(`qatar-calculator:v1:${key}`, result);
    return result;
  }).finally(() => pending.delete(key));
  queue = work.catch(() => undefined);
  pending.set(key, work);
  return work;
}
