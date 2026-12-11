// Live reward seats from the avios.com finder via avios-cli (server/ba/bridge.py): British Airways, and Iberia
// on its side of the same finder. Seats are priced on our Avios charts.
// The finder's bot protection blocks IPs that search too often, so live searches (both programmes share one
// connection) run one at a time with a cooldown and results are cached; a block pauses live searching for a while.
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CHART_BY_ID, priceRoute } from './avios.ts';
import { CABINS, type Cabin } from './reference/programs.ts';
import type { AviosChart } from './reference/avios-types.ts';

/** avios-cli logins that can search live. Finnair isn't one: its award search blocks automated browsers. */
export const LIVE_PROGRAMMES = ['ba', 'iberia'] as const;
export type LiveProgramme = (typeof LIVE_PROGRAMMES)[number];
export const LIVE_NAME: Record<LiveProgramme, string> = { ba: 'British Airways', iberia: 'Iberia' };
export const isLiveProgramme = (p: unknown): p is LiveProgramme => (LIVE_PROGRAMMES as readonly unknown[]).includes(p);

export const BA_LIVE = {
  python: process.env.AVIOS_PYTHON || join(homedir(), '.local/share/pipx/venvs/avios-cli/bin/python'),
  bridge: join(import.meta.dirname, 'ba', 'bridge.py'),
  cooldownMs: 30_000,
  blockedPauseMs: 15 * 60_000,
  cacheMs: 10 * 60_000,
  statusCacheMs: 15_000,
  timeoutMs: 150_000,
  /** Searches allowed in flight at once: one running plus one waiting for the cooldown. */
  maxQueue: 2,
};

// ---------- bridge output ----------

export interface BaCabinSeats { seats: number; rbd?: string[]; voucherOnly: boolean; liveAvios?: number }
export interface BaSegment {
  from: string; to: string; fromCity?: string | null; toCity?: string | null; depart: string; arrive: string; duration: number;
  carrier: string; flight: string; operator: string; operatorFlight: string; peak: boolean; equipment?: string;
  cabins: Partial<Record<Cabin, BaCabinSeats>>;
}
interface RawJourney { direct: boolean; duration: number; peak: boolean; segments: BaSegment[]; cabins: Partial<Record<Cabin, BaCabinSeats>> }
interface RawDay { date: string; level: number; outOfRange: boolean; journeyCount: number; journeys: RawJourney[] }
interface RawCalendar {
  ok: true; version: string; fetchedAt: string; origin: string; destination: string; month: string;
  originCity?: string | null; destinationCity?: string | null; monthsAvailable: string[]; days: RawDay[];
}
type BridgeReply = { ok: true; [k: string]: unknown } | { ok: false; error: { code: string; message: string } };

// ---------- priced output ----------

export interface LivePrice {
  /** One-way Avios per adult for this flight's season (the finder's live peak flag), from the published chart. */
  avios: number; off: number; peak?: number; season: 'peak' | 'off' | null; charts: string[]; bands: string[];
  /** True when a sector is priced on the programme's partner chart: how the finder prices partner flights is unverified. */
  estimate: boolean;
}
export interface BaJourney extends RawJourney { cabins: Partial<Record<Cabin, BaCabinSeats & { price?: LivePrice }>> }
/** `peak` is the season actually priced (the live flag only moves the programme's own chart); `estimate` marks partner-chart prices. */
export interface BaBest { avios?: number; seats: number; flight: string; date: string; peak: boolean; estimate?: boolean }
export interface BaDay extends Omit<RawDay, 'journeys'> { journeys: BaJourney[]; peak: boolean; best: Partial<Record<Cabin, BaBest>> }
export interface BaCalendar extends Omit<RawCalendar, 'ok' | 'days'> {
  /** Whose finder (and award chart) these seats come from. */
  programme: LiveProgramme;
  days: BaDay[]; best: Partial<Record<Cabin, BaBest>>; daysWithSeats: Partial<Record<Cabin, number>>; cached: boolean; ageSeconds: number;
}

export interface LiveLogin { loggedIn: boolean; sessionExpires?: string | null; expired?: boolean; loginInProgress?: boolean }
export interface BaStatus {
  installed: boolean; loggedIn: boolean; programme?: string; version?: string; sessionExpires?: string | null; expired?: boolean;
  busy: boolean; queued: number; cooldownSeconds: number; pausedUntil?: string; error?: { code: string; message: string };
  /** A British Airways login is using the search browser profile, so live BA searches wait for it. */
  loginInProgress?: boolean;
  /** Each live programme's saved login (the top-level login fields are British Airways'). */
  programmes?: Partial<Record<LiveProgramme, LiveLogin>>;
  lastSearch?: { at: string; route: string; ok: boolean; code?: string; programme: LiveProgramme };
}

export class BaLiveError extends Error {
  status: number; code: string; retryAfter?: number;
  constructor(status: number, code: string, message: string, retryAfter?: number) {
    super(message); this.status = status; this.code = code; if (retryAfter !== undefined) this.retryAfter = retryAfter;
  }
}

export const HTTP_STATUS: Record<string, number> = {
  invalid: 400, out_of_range: 400, not_logged_in: 401, expired: 401, login_required: 401, not_signed_in: 401, login_failed: 401,
  access: 403, wrong_programme: 409, login_in_progress: 409, cancelled: 409, busy: 429, blocked: 429, cooldown: 429,
  protocol: 502, no_display: 503, not_installed: 503, timeout: 504,
};

// ---------- running the bridge ----------

/** `signal` stops the bridge (SIGTERM, which it turns into a clean `cancelled` reply). */
export type BaRunner = (args: string[], opts: { timeoutMs: number; input?: string; signal?: AbortSignal }) => Promise<BridgeReply>;

export const runBaBridge: BaRunner = (args, { timeoutMs, input, signal }) => new Promise((resolve) => {
  let out = '', err = '', settled = false, exited = false;
  const done = (reply: BridgeReply) => {
    if (settled) return;
    settled = true; clearTimeout(timer); signal?.removeEventListener('abort', stop); resolve(reply);
  };
  const child = spawn(BA_LIVE.python, [BA_LIVE.bridge, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
  // The bridge closes its browser on SIGTERM; SIGKILL only if that hangs.
  const stop = () => {
    if (exited) return;
    child.kill('SIGTERM');
    setTimeout(() => { if (!exited) child.kill('SIGKILL'); }, 15_000).unref();
  };
  const timer = setTimeout(() => {
    stop();
    done({ ok: false, error: { code: 'timeout', message: `avios-cli took longer than ${Math.round(timeoutMs / 1000)} s` } });
  }, timeoutMs);
  if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
  child.stdout.on('data', (d: Buffer) => { out += d; });
  child.stderr.on('data', (d: Buffer) => { err = (err + d).slice(-2000); });
  child.on('error', (e: NodeJS.ErrnoException) => done({
    ok: false,
    error: e.code === 'ENOENT'
      ? { code: 'not_installed', message: `avios-cli not found at ${BA_LIVE.python}. Install it with \`pipx install avios-cli\` or set AVIOS_PYTHON.` }
      : { code: 'error', message: e.message },
  }));
  child.on('close', (code) => {
    exited = true;
    const line = out.trim().split('\n').pop() ?? '';
    if (err.includes('WARNING: Could not minimize the BA live-search Chrome window:')) {
      console.warn('Could not minimize the BA live-search Chrome window; the search may remain visible.');
    }
    try {
      const reply = JSON.parse(line) as BridgeReply;
      done(reply);
    } catch {
      done({ ok: false, error: { code: 'error', message: `avios-cli bridge exited with ${code}: ${err.trim().split('\n').pop() ?? 'no output'}` } });
    }
  });
  child.stdin.on('error', () => {});
  child.stdin.end(input ?? '');
});

let runner: BaRunner = runBaBridge;
/** Swap the bridge runner (tests); call with no argument to restore the real one. */
export function setBaRunner(r?: BaRunner) { runner = r ?? runBaBridge; resetBaLive(); }
/** Run a bridge command through the current runner (account commands in aviosAccounts.ts). */
export const callBaBridge: BaRunner = (args, opts) => runner(args, opts);

// ---------- scheduling ----------

const cache = new Map<string, { at: number; data: Omit<BaCalendar, 'cached' | 'ageSeconds'> }>();
const inflight = new Map<string, Promise<BaCalendar>>();
const dayPriceCache = new Map<string, { at: number; data: BaDayPrice }>();
const dayPriceInflight = new Map<string, Promise<BaDayPrice>>();
let chain: Promise<unknown> = Promise.resolve();
let queued = 0, running = false, nextAllowed = 0, pausedUntil = 0;
let lastSearch: BaStatus['lastSearch'];
let statusCache: { at: number; data: Omit<BaStatus, 'busy' | 'queued' | 'cooldownSeconds' | 'pausedUntil' | 'lastSearch' | 'loginInProgress'> } | undefined;
const loginActive = new Set<LiveProgramme>();
const pendingBy = new Map<LiveProgramme, number>();

export function resetBaLive() {
  cache.clear(); inflight.clear(); dayPriceCache.clear(); dayPriceInflight.clear(); chain = Promise.resolve();
  queued = 0; running = false; nextAllowed = 0; pausedUntil = 0; lastSearch = undefined; statusCache = undefined;
  loginActive.clear(); pendingBy.clear();
}

// A login and that programme's live searches share avios-cli's browser profile (chrome-profile/<programme>), so they never overlap.
/** True while live searches for this programme are running or waiting. */
export const baSearchesPending = (programme: LiveProgramme = 'ba') => (pendingBy.get(programme) ?? 0) > 0;
/** Hold (or release) a programme's live searches for its login. */
export function setBaLoginActive(on: boolean, programme: LiveProgramme = 'ba') { if (on) loginActive.add(programme); else loginActive.delete(programme); }
/** Forget the cached login state (after a login or logout). */
export function invalidateBaStatus() { statusCache = undefined; }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const secondsUntil = (t: number) => Math.max(0, Math.ceil((t - Date.now()) / 1000));

function checkPause() {
  if (pausedUntil > Date.now()) {
    throw new BaLiveError(429, 'blocked', 'avios.com blocked live searches from this connection; paused to let it clear.', secondsUntil(pausedUntil));
  }
}

function schedule<T>(programme: LiveProgramme, fn: () => Promise<T>): Promise<T> {
  if (loginActive.has(programme)) throw new BaLiveError(409, 'login_in_progress', `A ${LIVE_NAME[programme]} login is in progress. Finish or cancel it in Settings first.`);
  checkPause();
  if (queued >= BA_LIVE.maxQueue) {
    throw new BaLiveError(429, 'busy', 'Another live search is running. Try again shortly.', secondsUntil(nextAllowed) + 30);
  }
  queued++;
  pendingBy.set(programme, (pendingBy.get(programme) ?? 0) + 1);
  const run = chain.then(async () => {
    checkPause();
    const wait = nextAllowed - Date.now();
    if (wait > 0) await sleep(wait);
    running = true;
    try { return await fn(); } finally { running = false; nextAllowed = Date.now() + BA_LIVE.cooldownMs; }
  }).finally(() => { queued--; pendingBy.set(programme, (pendingBy.get(programme) ?? 1) - 1); });
  chain = run.catch(() => {});
  return run;
}

// ---------- pricing ----------

/** Each programme's own chart (the live peak flag applies to it) and the chart for partner-operated sectors. */
const CHARTS: Record<LiveProgramme, { own: AviosChart; partner: AviosChart }> = {
  ba: { own: CHART_BY_ID.get('ba')!, partner: CHART_BY_ID.get('ba-partner')! },
  iberia: { own: CHART_BY_ID.get('ib')!, partner: CHART_BY_ID.get('ib-oneworld')! },
};

function sectorChart(s: BaSegment, { own, partner }: { own: AviosChart; partner: AviosChart }): AviosChart | undefined {
  const c = s.operator || s.carrier;
  return own.carriers.includes(c) ? own : partner.carriers.includes(c) ? partner : undefined;
}

/**
 * Keep BA's free UK connection when all flights are its own. Otherwise price each flight separately,
 * preserving Iberia's per-flight peak flags and fixed-price routes.
 */
export function priceJourney(segments: BaSegment[], cabin: Cabin, programme: LiveProgramme = 'ba'): LivePrice | undefined {
  const pair = CHARTS[programme];
  const charts = segments.map((s) => sectorChart(s, pair));
  if (!segments.length || charts.some((c) => !c)) return undefined;
  const groups = programme === 'ba' && charts.every((c) => c === pair.own)
    ? [{ chart: pair.own, route: [segments[0].from, ...segments.map((s) => s.to)], peak: segments.some((s) => s.peak) }]
    : segments.map((s, i) => ({ chart: charts[i]!, route: [s.from, s.to], peak: s.peak }));
  let avios = 0, off = 0, peak = 0, hasPeak = false, anyPeak = false;
  const bands: string[] = [];
  for (const g of groups) {
    const p = priceRoute(g.chart, g.route);
    const cp = p?.oneWay[cabin];
    if (!p || !cp) return undefined;
    const split = cp.peak !== undefined && cp.peak !== cp.off;
    off += cp.off; peak += cp.peak ?? cp.off;
    if (split) hasPeak = true;
    const isPeak = split && g.peak;
    if (isPeak) anyPeak = true;
    avios += isPeak ? cp.peak! : cp.off;
    bands.push(p.band);
  }
  return {
    avios, off, ...(hasPeak ? { peak } : {}), season: hasPeak ? (anyPeak ? 'peak' : 'off') : null,
    charts: [...new Set(groups.map((g) => g.chart.id))], bands, estimate: groups.some((g) => g.chart !== pair.own),
  };
}

function better(a: BaBest | undefined, b: BaBest): boolean {
  if (!a) return true;
  if ((b.avios ?? Infinity) !== (a.avios ?? Infinity)) return (b.avios ?? Infinity) < (a.avios ?? Infinity);
  return b.seats > a.seats;
}

export function priceCalendar(raw: RawCalendar, programme: LiveProgramme = 'ba'): Omit<BaCalendar, 'cached' | 'ageSeconds'> {
  const best: BaCalendar['best'] = {};
  const daysWithSeats: BaCalendar['daysWithSeats'] = {};
  const days = raw.days.map((d): BaDay => {
    const dayBest: BaDay['best'] = {};
    const journeys = d.journeys.map((j): BaJourney => {
      const cabins: BaJourney['cabins'] = {};
      for (const cabin of CABINS) {
        const seats = j.cabins[cabin];
        if (!seats) continue;
        const price = priceJourney(j.segments, cabin, programme);
        cabins[cabin] = price ? { ...seats, price } : { ...seats };
        if (seats.voucherOnly) continue;
        const cand: BaBest = {
          ...(price ? { avios: price.avios } : {}), seats: seats.seats, flight: j.segments.map((s) => s.flight).join('+'), date: d.date,
          peak: price ? price.season === 'peak' : j.peak, ...(price?.estimate ? { estimate: true } : {}),
        };
        if (better(dayBest[cabin], cand)) dayBest[cabin] = cand;
      }
      return { ...j, cabins };
    });
    for (const cabin of CABINS) {
      const b = dayBest[cabin];
      if (!b) continue;
      daysWithSeats[cabin] = (daysWithSeats[cabin] ?? 0) + 1;
      if (better(best[cabin], b)) best[cabin] = b;
    }
    return { ...d, journeys, peak: d.journeys.some((j) => j.peak), best: dayBest };
  });
  const { ok: _ok, days: _days, ...rest } = raw;
  return { ...rest, programme, days, best, daysWithSeats };
}

// ---------- public API ----------

const AIRPORT_RE = /^[A-Z]{3}$/;
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

function monthIndex(m: string) { const [, y, mo] = MONTH_RE.exec(m)!; return Number(y) * 12 + Number(mo) - 1; }

export interface BaLiveQuery {
  origin: string; destination: string; month: string;
  /** Also search the way back (destination → origin) in this month, in the same browser session. */
  returnMonth?: string; refresh?: boolean;
  /** Whose finder to search (default British Airways). */
  programme?: LiveProgramme;
}
export interface BaLegError { code: string; message: string; retryAfter?: number }
/** The outbound month, plus the return month when one was asked for (a failed return leg keeps the outbound). */
export interface BaTrip extends BaCalendar { inbound?: BaCalendar; inboundError?: BaLegError }
export interface BaDayPrice { date: string; day: BaDay | null; fetchedAt: string; cached: boolean }

interface Leg { programme: LiveProgramme; origin: string; destination: string; month: string; route: string; key: string }

function checkMonth(month: string, label: string, programme: LiveProgramme) {
  if (!MONTH_RE.test(month)) throw new BaLiveError(400, 'invalid', `${label} must be YYYY-MM`);
  const now = new Date();
  const offset = monthIndex(month) - (now.getUTCFullYear() * 12 + now.getUTCMonth());
  // Both finders sell reward seats about 355 days ahead.
  if (offset < 0 || offset > 12) throw new BaLiveError(400, 'out_of_range', `${LIVE_NAME[programme]} only sells reward seats from this month to about 12 months ahead`);
}

const legKey = (programme: LiveProgramme, origin: string, destination: string, month: string): Leg => {
  const route = `${origin}-${destination}-${month}`;
  return { programme, origin, destination, month, route, key: `${programme}:${route}` };
};

/** BA keeps the bridge's original `calendar` command; other programmes go through `live PROGRAMME`. */
const searchArgs = (leg: Leg, returnMonth?: string) => [
  ...(leg.programme === 'ba' ? ['calendar'] : ['live', leg.programme]), leg.origin, leg.destination, leg.month, ...(returnMonth ? [returnMonth] : []),
];

function fromCache(leg: Leg): BaCalendar | undefined {
  const hit = cache.get(leg.key);
  return hit && Date.now() - hit.at < BA_LIVE.cacheMs ? { ...hit.data, cached: true, ageSeconds: Math.round((Date.now() - hit.at) / 1000) } : undefined;
}

function bridgeError(e: { code: string; message: string }): BaLiveError {
  if (e.code === 'blocked') pausedUntil = Date.now() + BA_LIVE.blockedPauseMs;
  return new BaLiveError(HTTP_STATUS[e.code] ?? 502, e.code, e.message, e.code === 'blocked' ? secondsUntil(pausedUntil) : undefined);
}

function store(leg: Leg, raw: RawCalendar): BaCalendar {
  const data = priceCalendar(raw, leg.programme);
  cache.set(leg.key, { at: Date.now(), data });
  return { ...data, cached: false, ageSeconds: 0 };
}

/** Explicit, one-date BA finder price check. Monthly chart estimates remain unchanged. */
export async function baLiveDayPrice(q: { origin: string; destination: string; date: string }): Promise<BaDayPrice> {
  if (typeof q?.origin !== 'string' || typeof q.destination !== 'string' || typeof q.date !== 'string') {
    throw new BaLiveError(400, 'invalid', 'origin, destination and date are required');
  }
  const origin = q.origin.trim().toUpperCase(), destination = q.destination.trim().toUpperCase(), date = q.date.trim();
  if (!AIRPORT_RE.test(origin) || !AIRPORT_RE.test(destination) || origin === destination) {
    throw new BaLiveError(400, 'invalid', 'origin and destination must be different 3-letter codes');
  }
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : new Date(NaN);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new BaLiveError(400, 'invalid', 'date must be a valid YYYY-MM-DD date');
  }
  checkMonth(date.slice(0, 7), 'date', 'ba');
  if (date < new Date().toISOString().slice(0, 10)) throw new BaLiveError(400, 'out_of_range', 'date must not be in the past');
  const key = `${origin}:${destination}:${date}`;
  const hit = dayPriceCache.get(key);
  if (hit && Date.now() - hit.at < BA_LIVE.cacheMs) return { ...hit.data, cached: true };
  const pending = dayPriceInflight.get(key);
  if (pending) return pending;
  const job = schedule('ba', async () => {
    const reply = await runner(['price-day', origin, destination, date], { timeoutMs: BA_LIVE.timeoutMs });
    lastSearch = { at: new Date().toISOString(), route: `${origin}-${destination}-${date}`, programme: 'ba', ok: reply.ok, ...(reply.ok ? {} : { code: reply.error.code }) };
    if (!reply.ok) { statusCache = undefined; throw bridgeError(reply.error); }
    const raw = reply as unknown as RawCalendar;
    const calendar = priceCalendar(raw, 'ba');
    const day = calendar.days.find((d) => d.date === date) ?? null;
    const data: BaDayPrice = { date, day, fetchedAt: raw.fetchedAt, cached: false };
    // Missing prices may be a transient upstream failure; never cache them as a successful price check.
    if (day?.journeys.some((j) => Object.values(j.cabins).some((c) => c?.liveAvios !== undefined))) {
      dayPriceCache.set(key, { at: Date.now(), data });
    }
    return data;
  });
  dayPriceInflight.set(key, job);
  void job.finally(() => { if (dayPriceInflight.get(key) === job) dayPriceInflight.delete(key); }).catch(() => {});
  return job;
}

function track<T>(keys: string[], job: Promise<T>, pick: (r: T, i: number) => Promise<BaCalendar> | BaCalendar) {
  keys.forEach((key, i) => {
    const p = job.then((r) => pick(r, i));
    p.catch(() => {});
    inflight.set(key, p);
    void p.finally(() => { if (inflight.get(key) === p) inflight.delete(key); }).catch(() => {});
  });
}

/** One leg: from cache, joined to a search already running, or a new search. */
async function searchLeg(leg: Leg, refresh?: boolean): Promise<BaCalendar> {
  const hit = refresh ? undefined : fromCache(leg);
  if (hit) return hit;
  const pending = inflight.get(leg.key);
  if (pending) return pending;
  const job = schedule(leg.programme, async () => {
    const reply = await runner(searchArgs(leg), { timeoutMs: BA_LIVE.timeoutMs });
    lastSearch = { at: new Date().toISOString(), route: leg.route, programme: leg.programme, ok: reply.ok, ...(reply.ok ? {} : { code: reply.error.code }) };
    if (!reply.ok) { statusCache = undefined; throw bridgeError(reply.error); }
    return store(leg, reply as unknown as RawCalendar);
  });
  track([leg.key], job, (r) => r);
  return job;
}

/** Both legs in one bridge run (one browser session, as `avios flights --return-month` does). */
function searchBoth(out: Leg, back: Leg): Promise<{ outbound: BaCalendar; inbound?: BaCalendar; inboundError?: BaLegError }> {
  const job = schedule(out.programme, async () => {
    const reply = await runner(searchArgs(out, back.month), { timeoutMs: BA_LIVE.timeoutMs * 2 });
    lastSearch = { at: new Date().toISOString(), route: `${out.route} + ${back.route}`, programme: out.programme, ok: reply.ok, ...(reply.ok ? {} : { code: reply.error.code }) };
    if (!reply.ok) { statusCache = undefined; throw bridgeError(reply.error); }
    const { return: ret, ...outRaw } = reply as unknown as RawCalendar & { return?: BridgeReply };
    const outbound = store(out, outRaw);
    if (ret?.ok) return { outbound, inbound: store(back, ret as unknown as RawCalendar) };
    const e = bridgeError(ret && !ret.ok ? ret.error : { code: 'error', message: 'avios-cli returned no return leg' });
    return { outbound, inboundError: { code: e.code, message: e.message, ...(e.retryAfter !== undefined ? { retryAfter: e.retryAfter } : {}) } };
  });
  track([out.key, back.key], job, (r, i) => {
    if (i === 0) return r.outbound;
    if (r.inbound) return r.inbound;
    throw new BaLiveError(HTTP_STATUS[r.inboundError!.code] ?? 502, r.inboundError!.code, r.inboundError!.message, r.inboundError!.retryAfter);
  });
  return job;
}

export interface BaRoundTrip { avios: number; out: BaBest; back: BaBest }

/** Cheapest outbound + return pair in a cabin, coming back on or after the outbound day. */
export function cheapestRoundTrip(out: BaCalendar, back: BaCalendar, cabin: Cabin): BaRoundTrip | undefined {
  const backs = back.days.map((d) => d.best[cabin]).filter((b): b is BaBest => !!b?.avios);
  let best: BaRoundTrip | undefined;
  for (const d of out.days) {
    const o = d.best[cabin];
    if (!o?.avios) continue;
    for (const b of backs) {
      if (b.date < o.date) continue;
      const avios = o.avios + b.avios!;
      if (!best || avios < best.avios) best = { avios, out: o, back: b };
    }
  }
  return best;
}

/** Live reward seats for a route and month on one programme's finder, optionally with the way back (each finder also lists the other's flights). */
export async function baLiveCalendar(q: BaLiveQuery): Promise<BaTrip> {
  const programme = q.programme ?? 'ba';
  if (!isLiveProgramme(programme)) throw new BaLiveError(400, 'invalid', `programme must be one of ${LIVE_PROGRAMMES.join(', ')}`);
  const origin = q.origin.trim().toUpperCase(), destination = q.destination.trim().toUpperCase(), month = q.month.trim();
  if (!AIRPORT_RE.test(origin) || !AIRPORT_RE.test(destination)) throw new BaLiveError(400, 'invalid', 'origin and destination must be 3-letter airport or city codes');
  if (origin === destination) throw new BaLiveError(400, 'invalid', 'origin and destination must differ');
  checkMonth(month, 'month', programme);
  const out = legKey(programme, origin, destination, month);
  const returnMonth = q.returnMonth?.trim();
  if (!returnMonth) return searchLeg(out, q.refresh);
  checkMonth(returnMonth, 'return month', programme);
  if (monthIndex(returnMonth) < monthIndex(month)) throw new BaLiveError(400, 'invalid', 'the return month must not be before the outbound month');
  const back = legKey(programme, destination, origin, returnMonth);

  // Fetch only what's missing: a leg that is cached or already being searched isn't searched again.
  const ready = (leg: Leg) => !q.refresh && (!!fromCache(leg) || inflight.has(leg.key));
  if (ready(out) || ready(back)) {
    const inbound = searchLeg(back);
    inbound.catch(() => {});
    const outbound = await searchLeg(out);
    try { return { ...outbound, inbound: await inbound }; } catch (e) {
      if (!(e instanceof BaLiveError)) throw e;
      return { ...outbound, inboundError: { code: e.code, message: e.message, ...(e.retryAfter !== undefined ? { retryAfter: e.retryAfter } : {}) } };
    }
  }
  const r = await searchBoth(out, back);
  return { ...r.outbound, ...(r.inbound ? { inbound: r.inbound } : {}), ...(r.inboundError ? { inboundError: r.inboundError } : {}) };
}

export async function baStatus(): Promise<BaStatus> {
  if (!statusCache || Date.now() - statusCache.at > BA_LIVE.statusCacheMs) {
    const reply = await runner(['status'], { timeoutMs: 20_000 });
    const live = reply.ok && reply.live && typeof reply.live === 'object' ? reply.live as Partial<Record<LiveProgramme, LiveLogin>> : undefined;
    statusCache = {
      at: Date.now(),
      data: reply.ok
        ? {
          installed: true, loggedIn: !!reply.loggedIn, version: reply.version as string,
          ...(reply.loggedIn ? { programme: reply.programme as string, sessionExpires: (reply.sessionExpires as string | null) ?? null, expired: !!reply.expired } : {}),
          programmes: Object.fromEntries(LIVE_PROGRAMMES.map((p) => {
            const l = live?.[p] ?? (p === 'ba' ? { loggedIn: !!reply.loggedIn, ...(reply.loggedIn ? { sessionExpires: (reply.sessionExpires as string | null) ?? null, expired: !!reply.expired } : {}) } : { loggedIn: false });
            return [p, { loggedIn: !!l.loggedIn, ...(l.loggedIn ? { sessionExpires: l.sessionExpires ?? null, expired: !!l.expired } : {}) }];
          })),
        }
        : { installed: reply.error.code !== 'not_installed', loggedIn: false, error: reply.error },
    };
  }
  const { programmes, ...data } = statusCache.data;
  return {
    ...data, busy: running, queued, cooldownSeconds: secondsUntil(nextAllowed),
    ...(programmes ? { programmes: Object.fromEntries(Object.entries(programmes).map(([p, l]) => [p, { ...l, ...(loginActive.has(p as LiveProgramme) ? { loginInProgress: true } : {}) }])) } : {}),
    ...(pausedUntil > Date.now() ? { pausedUntil: new Date(pausedUntil).toISOString() } : {}),
    ...(lastSearch ? { lastSearch } : {}), ...(loginActive.has('ba') ? { loginInProgress: true } : {}),
  };
}
