import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { getAirport } from './airports.ts';
import { config } from './config.ts';
import { kvGet, kvSet, cacheGet, cacheSet } from './db.ts';
import { QATAR_FEE_SOURCE, QATAR_FEE_YEAR, type QatarFeesResult, type QatarFeeEstimate } from './reference/qatarFees.ts';

const execute = promisify(execFile);
const pending = new Map<string, Promise<QatarFeesResult>>();
let queue: Promise<unknown> = Promise.resolve();

type FeesRunner = (origin: string, destination: string) => Promise<unknown>;
let runner: FeesRunner | null = null;

export function setQatarFeesRunner(next: FeesRunner | null) {
  runner = next;
}

async function runQatarFeesScript(origin: string, destination: string): Promise<unknown> {
  if (runner) return runner(origin, destination);
  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    throw new Error('Qatar fee checker needs a visible desktop browser; no display is available.');
  }
  const python = process.env.QATAR_FEES_PYTHON || process.env.QATAR_CALCULATOR_PYTHON
    || resolve(homedir(), '.local/share/awardscout/cash-venv/bin/python');
  let stdout: string;
  try {
    ({ stdout } = await execute(python, [resolve(config.root, 'scripts/qatar-fees.py'), origin, destination],
      { timeout: 90_000, maxBuffer: 1024 * 1024 }));
  } catch (error) {
    const e = error as Error & { code?: string; stderr?: string; killed?: boolean };
    const diagnostic = e.stderr?.split('\n').find((line) => line.startsWith('Qatar fee checker error: '))?.slice(25);
    throw new Error(e.code === 'ENOENT' ? 'Qatar fee checker Python runtime is missing; see README setup.'
      : e.killed ? 'Qatar fee checker timed out.' : diagnostic || `Qatar fee checker failed: ${e.message}`, { cause: error });
  }
  if (stdout.length > 64_000) throw new Error('AwardsPlanner Qatar fee response is too large.');
  return JSON.parse(stdout);
}

export function parseQatarFees(value: unknown, origin: string, destination: string): QatarFeesResult {
  if (!value || typeof value !== 'object' || !('fees' in value) || !Array.isArray(value.fees) || value.fees.length > 100) {
    throw new Error('AwardsPlanner returned invalid Qatar fee data.');
  }
  const fees: QatarFeeEstimate[] = value.fees.map((raw: unknown) => {
    if (!raw || typeof raw !== 'object' || !('routing' in raw) || typeof raw.routing !== 'string'
      || !('cabin' in raw) || !['economy', 'business', 'first'].includes(String(raw.cabin))
      || !('amount' in raw) || typeof raw.amount !== 'number' || !Number.isFinite(raw.amount) || raw.amount <= 0
      || !('currency' in raw) || raw.currency !== 'USD' || !('carrier' in raw) || raw.carrier !== 'QR'
      || !('stops' in raw) || !('legCarriers' in raw) || typeof raw.legCarriers !== 'string') {
      throw new Error('AwardsPlanner returned invalid Qatar fee data.');
    }
    const airports = raw.routing.split('-');
    if (airports[0] !== origin || airports.at(-1) !== destination || airports.length < 2 || airports.length > 3
      || airports.some((airport) => !/^[A-Z]{3}$/.test(airport))
      || (airports.length === 3 && airports[1] !== 'DOH')
      || raw.stops !== airports.length - 2 || raw.legCarriers !== airports.slice(1).map(() => 'QR').join('+')) {
      throw new Error('AwardsPlanner returned mismatched Qatar fee routing.');
    }
    const cabin = raw.cabin;
    if (cabin !== 'economy' && cabin !== 'business' && cabin !== 'first') throw new Error('Invalid Qatar fee cabin.');
    return { routing: raw.routing, cabin, amount: raw.amount, currency: 'USD',
      source: QATAR_FEE_SOURCE, travelYear: QATAR_FEE_YEAR, retrievedAt: new Date().toISOString() };
  });
  if (new Set(fees.map((fee) => `${fee.routing}:${fee.cabin}`)).size !== fees.length) {
    throw new Error('AwardsPlanner returned duplicate Qatar fees.');
  }
  return { origin, destination, fees };
}

export function fetchQatarFees(origin: unknown, destination: unknown): Promise<QatarFeesResult> {
  if (typeof origin !== 'string' || typeof destination !== 'string' || !/^[A-Z]{3}$/.test(origin)
    || !/^[A-Z]{3}$/.test(destination) || origin === destination || !getAirport(origin) || !getAirport(destination)) {
    throw Object.assign(new Error('Choose two different valid airport codes.'), { status: 400 });
  }
  const key = `qatar-fees:v1:${QATAR_FEE_YEAR}:${origin}:${destination}`;
  const cached = kvGet<QatarFeesResult | null>(key, null) ?? cacheGet(key) as QatarFeesResult | undefined;
  if (cached) return Promise.resolve(cached);
  const existing = pending.get(key);
  if (existing) return existing;
  const work = queue.then(async () => {
    const payload = await runQatarFeesScript(origin, destination);
    const result = parseQatarFees(payload, origin, destination);
    if (result.fees.length) kvSet(key, result);
    else cacheSet(key, result, 5 * 60_000);
    return result;
  }).finally(() => pending.delete(key));
  // Serialize lookups and leave a gap even after failures; each caller still receives its error.
  queue = work.then(() => new Promise((resolve) => setTimeout(resolve, 1000)),
    () => new Promise((resolve) => setTimeout(resolve, 1000)));
  pending.set(key, work);
  return work;
}
