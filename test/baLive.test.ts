import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BA_LIVE, BaLiveError, baLiveCalendar, baLiveDayPrice, baSearchesPending, baStatus, cheapestRoundTrip, priceCalendar, priceJourney, runBaBridge, setBaLoginActive, setBaRunner,
  type BaCalendar, type BaRunner, type BaSegment,
} from '../server/baLive.ts';
import { CHART_BY_ID, priceRoute } from '../server/avios.ts';
import { fixture } from './helpers.ts';

const calendar = () => ({ ok: true as const, version: '0.6.1', fetchedAt: '2026-11-26T15:00:00+00:00', ...fixture('ba-calendar.json') });
const nextMonth = (n = 1) => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
const seg = (from: string, to: string, carrier: string, peak = false): BaSegment => ({
  from, to, depart: '2027-01-05T07:00:00', arrive: '2027-01-05T09:00:00', duration: 120, carrier, flight: `${carrier}1`, operator: carrier, operatorFlight: `${carrier}1`, peak, cabins: {},
});

function fakeRunner(reply: (args: string[]) => unknown = () => calendar(), delayMs = 0) {
  const calls: string[][] = [];
  const run: BaRunner = async (args) => {
    calls.push(args);
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    return reply(args) as Awaited<ReturnType<BaRunner>>;
  };
  setBaRunner(run);
  return calls;
}

const rejectsWith = (p: Promise<unknown>, code: string) => assert.rejects(p, (e: unknown) => e instanceof BaLiveError && e.code === code);

beforeEach(() => {
  Object.assign(BA_LIVE, { cooldownMs: 0, blockedPauseMs: 60_000, cacheMs: 60_000, maxQueue: 2 });
  setBaRunner(async () => { throw new Error('test did not set a bridge runner'); });
});

test('BA flights are priced on BA’s chart with the live peak flag', () => {
  const off = priceJourney([seg('LHR', 'MAD', 'BA')], 'economy')!;
  assert.deepEqual([off.avios, off.off, off.peak, off.season, off.charts, off.estimate], [13000, 13000, 14000, 'off', ['ba'], false]);
  const peak = priceJourney([seg('LHR', 'MAD', 'BA', true)], 'business')!;
  assert.deepEqual([peak.avios, peak.season], [24500, 'peak']);
});

test('Iberia-operated flights on BA’s finder use BA’s partner chart (no peak split)', () => {
  const p = priceJourney([seg('LHR', 'MAD', 'IB', true)], 'economy')!;
  assert.equal(p.charts[0], 'ba-partner');
  assert.equal(p.season, null);
  assert.equal(p.estimate, true, 'partner pricing on BA’s finder is labelled an estimate');
  assert.equal(p.avios, priceRoute(CHART_BY_ID.get('ba-partner')!, ['LHR', 'MAD'])!.oneWay.economy!.off);
});

test('BA connections keep the free UK domestic connection; unknown carriers are left unpriced', () => {
  const via = priceJourney([seg('EDI', 'LHR', 'BA'), seg('LHR', 'JFK', 'BA')], 'business')!;
  assert.equal(via.avios, priceRoute(CHART_BY_ID.get('ba')!, ['LHR', 'JFK'])!.oneWay.business!.off);
  assert.equal(priceJourney([seg('LHR', 'MAD', 'XX')], 'economy'), undefined);
});

test('calendar pricing picks the cheapest bookable seat per cabin and skips companion-voucher-only seats', () => {
  const cal = priceCalendar(calendar());
  assert.deepEqual(cal.best.economy, { avios: 13000, seats: 9, flight: 'BA0456', date: '2027-01-05', peak: false });
  assert.deepEqual(cal.best.business, { avios: 24500, seats: 4, flight: 'BA0456', date: '2027-01-02', peak: true });
  assert.deepEqual(cal.daysWithSeats, { economy: 2, business: 1 });
  const jan5 = cal.days.find((d) => d.date === '2027-01-05')!;
  assert.equal(jan5.journeys.length, 2, 'flights without reward seats are dropped');
  assert.equal(jan5.journeys[0].cabins.business!.voucherOnly, true);
  assert.equal(jan5.journeys[1].cabins.economy!.price!.charts[0], 'ba-partner');
  assert.equal(jan5.peak, true);
  assert.equal(cal.days.find((d) => d.date === '2027-01-06')!.outOfRange, true);
});

test('a day whose cheapest seat is a peak Iberia flight is not marked peak: the partner chart has no peak price', () => {
  const ib = seg('LHR', 'MAD', 'IB', true);
  const journey = { segments: [ib], direct: true, duration: 120, peak: true, cabins: { economy: { seats: 2, rbd: ['X'], voucherOnly: false } } };
  const raw = { ...calendar(), days: [{ date: '2027-01-07', level: 1, outOfRange: false, journeyCount: 1, journeys: [journey] }] };
  const day = priceCalendar(raw as Parameters<typeof priceCalendar>[0]).days[0];
  assert.equal(day.peak, true, 'BA still flags the Iberia flight as peak');
  assert.deepEqual([day.best.economy!.peak, day.best.economy!.estimate], [false, true]);
});

test('live calendar validates input before touching BA', async () => {
  const calls = fakeRunner();
  await rejectsWith(baLiveCalendar({ origin: 'LONDON', destination: 'MAD', month: nextMonth() }), 'invalid');
  await rejectsWith(baLiveCalendar({ origin: 'LON', destination: 'LON', month: nextMonth() }), 'invalid');
  await rejectsWith(baLiveCalendar({ origin: 'LON', destination: 'MAD', month: '2027-13' }), 'invalid');
  await rejectsWith(baLiveCalendar({ origin: 'LON', destination: 'MAD', month: nextMonth(-1) }), 'out_of_range');
  await rejectsWith(baLiveCalendar({ origin: 'LON', destination: 'MAD', month: nextMonth(13) }), 'out_of_range');
  assert.equal(calls.length, 0);
});

test('selected-date price check validates, deduplicates and caches independently of the monthly calendar', async () => {
  const date = `${nextMonth()}-05`;
  const raw = calendar();
  raw.days[0].date = date;
  raw.days[0].journeys[0].cabins.economy.liveAvios = 12345;
  const calls = fakeRunner(() => raw, 10);
  const query = { origin: 'lon', destination: 'mad', date };
  await rejectsWith(baLiveDayPrice({ ...query, date: `${nextMonth()}-32` }), 'invalid');
  await rejectsWith(baLiveDayPrice({ ...query, destination: 'LON' }), 'invalid');
  const [a, b] = await Promise.all([baLiveDayPrice(query), baLiveDayPrice(query)]);
  assert.deepEqual(calls, [['price-day', 'LON', 'MAD', date]]);
  assert.equal(a.day!.journeys[0].cabins.economy!.liveAvios, 12345);
  assert.equal(b.cached, false);
  assert.equal((await baLiveDayPrice(query)).cached, true);
  await baLiveCalendar({ origin: 'LON', destination: 'MAD', month: nextMonth() });
  assert.equal(calls.length, 2, 'month search has a separate cache');
});

test('missing BA prices are not cached and blocked price checks pause other live searches', async () => {
  const date = `${nextMonth()}-05`;
  const calls = fakeRunner();
  await baLiveDayPrice({ origin: 'LON', destination: 'MAD', date });
  await baLiveDayPrice({ origin: 'LON', destination: 'MAD', date });
  assert.equal(calls.length, 2);
  const blocked = fakeRunner(() => ({ ok: false, error: { code: 'blocked', message: 'Akamai 403' } }));
  await rejectsWith(baLiveDayPrice({ origin: 'LON', destination: 'MAD', date }), 'blocked');
  await rejectsWith(baLiveCalendar({ origin: 'MAD', destination: 'LON', month: nextMonth(), programme: 'iberia' }), 'blocked');
  assert.equal(blocked.length, 1);
});

test('live calendar caches results and shares one search between simultaneous callers', async () => {
  const calls = fakeRunner(undefined, 20);
  const q = { origin: 'lon', destination: 'mad', month: nextMonth() };
  const [a, b] = await Promise.all([baLiveCalendar(q), baLiveCalendar(q)]);
  assert.deepEqual(calls, [['calendar', 'LON', 'MAD', q.month]]);
  assert.equal(a.cached, false);
  assert.equal(b.best.economy!.avios, 13000);
  const c = await baLiveCalendar(q);
  assert.equal(c.cached, true);
  assert.equal(calls.length, 1);
  await baLiveCalendar({ ...q, refresh: true });
  assert.equal(calls.length, 2, 'refresh bypasses the cache');
});

test('live searches run one at a time with a cooldown, and a full queue is refused', async () => {
  BA_LIVE.cooldownMs = 120;
  const starts: number[] = [];
  fakeRunner(() => { starts.push(Date.now()); return calendar(); }, 10);
  const first = baLiveCalendar({ origin: 'LON', destination: 'MAD', month: nextMonth() });
  const second = baLiveCalendar({ origin: 'LON', destination: 'BCN', month: nextMonth() });
  await rejectsWith(baLiveCalendar({ origin: 'LON', destination: 'NCE', month: nextMonth() }), 'busy');
  await Promise.all([first, second]);
  assert.equal(starts.length, 2);
  assert.ok(starts[1] - starts[0] >= 120, `second search started ${starts[1] - starts[0]} ms after the first`);
});

test('bridge errors map to HTTP errors, and a BA block pauses live searching', async () => {
  fakeRunner(() => ({ ok: false, error: { code: 'not_logged_in', message: 'Run `avios login ba`.' } }));
  await assert.rejects(baLiveCalendar({ origin: 'LON', destination: 'MAD', month: nextMonth() }), (e: BaLiveError) => e.status === 401 && e.code === 'not_logged_in');

  const calls = fakeRunner(() => ({ ok: false, error: { code: 'blocked', message: 'Akamai 403' } }));
  await assert.rejects(baLiveCalendar({ origin: 'LON', destination: 'MAD', month: nextMonth() }), (e: BaLiveError) => e.status === 429 && (e.retryAfter ?? 0) > 0);
  await rejectsWith(baLiveCalendar({ origin: 'LON', destination: 'JFK', month: nextMonth() }), 'blocked');
  assert.equal(calls.length, 1, 'no second request while paused');
  const status = await baStatus();
  assert.ok(status.pausedUntil && Date.parse(status.pausedUntil) > Date.now());
  assert.deepEqual(status.lastSearch && [status.lastSearch.ok, status.lastSearch.code], [false, 'blocked']);
});

test('queued live searches on either programme stop when the other programme is blocked', async () => {
  BA_LIVE.cooldownMs = 20;
  for (const programme of ['ba', 'iberia'] as const) {
    const calls = fakeRunner(() => ({ ok: false, error: { code: 'blocked', message: 'Akamai 403' } }));
    const query = { origin: 'MAD', destination: 'JFK', month: nextMonth() };
    const first = baLiveCalendar({ ...query, programme });
    const queued = baLiveCalendar({ ...query, programme: programme === 'ba' ? 'iberia' : 'ba' });
    await Promise.all([rejectsWith(first, 'blocked'), rejectsWith(queued, 'blocked')]);
    assert.equal(calls.length, 1, 'an already queued search must not contact avios.com during the shared pause');
    assert.equal(baSearchesPending('ba'), false);
    assert.equal(baSearchesPending('iberia'), false);
  }
});

test('status reports login state, queue and cooldown', async () => {
  BA_LIVE.cooldownMs = 5_000;
  fakeRunner((args) => (args[0] === 'status'
    ? { ok: true, version: '0.6.1', loggedIn: true, programme: 'British Airways', sessionExpires: '2026-12-25T15:18:33+00:00', expired: false }
    : calendar()));
  await baLiveCalendar({ origin: 'LON', destination: 'MAD', month: nextMonth() });
  const s = await baStatus();
  assert.equal(s.installed, true);
  assert.equal(s.loggedIn, true);
  assert.equal(s.sessionExpires, '2026-12-25T15:18:33+00:00');
  assert.equal(s.busy, false);
  assert.ok(s.cooldownSeconds > 0 && s.cooldownSeconds <= 5);
  assert.equal(s.lastSearch?.ok, true);

  fakeRunner(() => ({ ok: false, error: { code: 'not_installed', message: 'missing' } }));
  const missing = await baStatus();
  assert.equal(missing.installed, false);
  assert.equal(missing.error?.code, 'not_installed');
});

test('a round trip searches both legs in one bridge run, and caches each leg on its own', async () => {
  const calls = fakeRunner((args) => (args.length === 5 ? { ...calendar(), return: calendar() } : calendar()));
  const [m, rm] = [nextMonth(), nextMonth(2)];
  const trip = await baLiveCalendar({ origin: 'LON', destination: 'MAD', month: m, returnMonth: rm });
  assert.deepEqual(calls, [['calendar', 'LON', 'MAD', m, rm]]);
  assert.equal(trip.cached, false);
  assert.equal(trip.best.economy!.avios, 13000);
  assert.equal(trip.inbound!.best.economy!.avios, 13000);
  assert.ok(!('return' in trip), 'the raw return reply is not passed on');

  assert.equal((await baLiveCalendar({ origin: 'MAD', destination: 'LON', month: rm })).cached, true, 'the return leg is cached as a one-way search');
  const again = await baLiveCalendar({ origin: 'LON', destination: 'MAD', month: m, returnMonth: rm });
  assert.deepEqual([again.cached, again.inbound!.cached, calls.length], [true, true, 1]);

  const other = await baLiveCalendar({ origin: 'LON', destination: 'MAD', month: m, returnMonth: nextMonth(3) });
  assert.deepEqual(calls.slice(1), [['calendar', 'MAD', 'LON', nextMonth(3)]], 'a cached outbound only fetches the new return month');
  assert.deepEqual([other.cached, other.inbound!.cached], [true, false]);
});

test('a failed return leg keeps the outbound; a block on it still pauses live searching', async () => {
  const calls = fakeRunner(() => ({ ...calendar(), return: { ok: false, error: { code: 'blocked', message: 'Akamai 403' } } }));
  const trip = await baLiveCalendar({ origin: 'LON', destination: 'MAD', month: nextMonth(), returnMonth: nextMonth() });
  assert.equal(trip.best.economy!.avios, 13000);
  assert.equal(trip.inbound, undefined);
  assert.equal(trip.inboundError!.code, 'blocked');
  assert.ok((trip.inboundError!.retryAfter ?? 0) > 0);
  await rejectsWith(baLiveCalendar({ origin: 'LON', destination: 'BCN', month: nextMonth() }), 'blocked');
  assert.equal(calls.length, 1);
});

test('round trips validate the return month before touching BA', async () => {
  const calls = fakeRunner();
  await rejectsWith(baLiveCalendar({ origin: 'LON', destination: 'MAD', month: nextMonth(2), returnMonth: nextMonth(1) }), 'invalid');
  await rejectsWith(baLiveCalendar({ origin: 'LON', destination: 'MAD', month: nextMonth(), returnMonth: '2027-1' }), 'invalid');
  await rejectsWith(baLiveCalendar({ origin: 'LON', destination: 'MAD', month: nextMonth(), returnMonth: nextMonth(13) }), 'out_of_range');
  assert.equal(calls.length, 0);
});

test('the cheapest round trip pairs each outbound with a return on or after its day', () => {
  const best = (avios: number, date: string) => ({ avios, seats: 2, flight: 'BA1', date, peak: false });
  const cal = (days: [string, number?][]) => ({ days: days.map(([date, avios]) => ({ date, best: avios ? { economy: best(avios, date) } : {} })) }) as unknown as BaCalendar;
  const out = cal([['2027-01-02', 9000], ['2027-01-10', 7000], ['2027-01-20']]);
  const back = cal([['2027-01-05', 6000], ['2027-01-12', 8000]]);
  const r = cheapestRoundTrip(out, back, 'economy')!;
  assert.deepEqual([r.avios, r.out.date, r.back.date], [15000, '2027-01-02', '2027-01-05'], '7,000 on the 10th can only pair with the 8,000 return');
  assert.equal(cheapestRoundTrip(cal([['2027-01-20', 5000]]), back, 'economy'), undefined, 'no return after the outbound');
  assert.equal(cheapestRoundTrip(out, back, 'business'), undefined);
});

test('a British Airways login holds live searches until it finishes', async () => {
  const calls = fakeRunner((args) => (args[0] === 'status' ? { ok: true, version: '0.6.1', loggedIn: false } : calendar()));
  setBaLoginActive(true);
  await assert.rejects(baLiveCalendar({ origin: 'LON', destination: 'MAD', month: nextMonth() }), (e: BaLiveError) => e.status === 409 && e.code === 'login_in_progress');
  assert.equal((await baStatus()).loginInProgress, true);
  setBaLoginActive(false);
  await baLiveCalendar({ origin: 'LON', destination: 'MAD', month: nextMonth() });
  assert.deepEqual(calls.map((c) => c[0]), ['status', 'calendar']);
  assert.equal((await baStatus()).loginInProgress, undefined);
});

test('Iberia’s finder prices Iberia Group flights on Iberia’s chart with the peak flag', () => {
  const peak = priceJourney([seg('MAD', 'JFK', 'IB', true)], 'economy', 'iberia')!;
  assert.deepEqual([peak.avios, peak.off, peak.peak, peak.season, peak.charts, peak.estimate], [19500, 16000, 19500, 'peak', ['ib'], false], 'band 5 Basic');
  assert.equal(priceJourney([seg('MAD', 'JFK', 'IB')], 'business', 'iberia')!.avios, 40500);
  for (const c of ['I2', 'YW']) assert.deepEqual(priceJourney([seg('MAD', 'BCN', c)], 'economy', 'iberia')!.charts, ['ib']);
});

test('Iberia connections price each flight using its own peak flag', () => {
  const outward = priceJourney([seg('LIS', 'MAD', 'IB'), seg('MAD', 'JFK', 'IB', true)], 'business', 'iberia')!;
  assert.equal(outward.avios, 9750 + 59000);
  assert.deepEqual([outward.off, outward.peak, outward.estimate], [9750 + 40500, 11500 + 59000, false]);
  const reverseSeasons = priceJourney([seg('LIS', 'MAD', 'IB', true), seg('MAD', 'JFK', 'IB')], 'business', 'iberia')!;
  assert.equal(reverseSeasons.avios, 11500 + 40500);
});

test('BA-operated flights on Iberia’s finder are estimates from Iberia’s oneworld chart', () => {
  const p = priceJourney([seg('LHR', 'MAD', 'BA', true)], 'economy', 'iberia')!;
  assert.deepEqual([p.charts[0], p.estimate], ['ib-oneworld', true]);
  assert.equal(p.avios, priceRoute(CHART_BY_ID.get('ib-oneworld')!, ['LHR', 'MAD'])!.oneWay.economy!.off);
  assert.equal(priceJourney([seg('MAD', 'BCN', 'VY')], 'economy', 'iberia'), undefined, 'Vueling is on neither chart');
});

test('Iberia live searches use the live command, their own cache and their own pricing', async () => {
  const calls = fakeRunner();
  const m = nextMonth();
  const ib = await baLiveCalendar({ origin: 'LON', destination: 'MAD', month: m, programme: 'iberia' });
  assert.deepEqual(calls, [['live', 'iberia', 'LON', 'MAD', m]]);
  assert.equal(ib.programme, 'iberia');
  const jan5 = ib.days.find((d) => d.date === '2027-01-05')!;
  assert.deepEqual(jan5.journeys.map((j) => j.cabins.economy!.price!.charts[0]), ['ib-oneworld', 'ib']);
  assert.equal(jan5.journeys[1].cabins.economy!.price!.avios, 8000, 'peak IB band 2 Basic');

  const ba = await baLiveCalendar({ origin: 'LON', destination: 'MAD', month: m });
  assert.deepEqual([ba.programme, ba.cached, calls.length], ['ba', false, 2], 'the same route on BA is a separate search');
  assert.equal((await baLiveCalendar({ origin: 'LON', destination: 'MAD', month: m, programme: 'iberia' })).cached, true);

  const trip = await baLiveCalendar({ origin: 'MAD', destination: 'JFK', month: m, returnMonth: m, programme: 'iberia' });
  assert.deepEqual(calls[2], ['live', 'iberia', 'MAD', 'JFK', m, m]);
  assert.equal(trip.programme, 'iberia');
  assert.equal(calls.length, 3);
  await rejectsWith(baLiveCalendar({ origin: 'HEL', destination: 'NRT', month: m, programme: 'finnair' as never }), 'invalid');
  assert.equal(calls.length, 3);
});

test('an Iberia login holds only Iberia live searches', async () => {
  const calls = fakeRunner((args) => (args[0] === 'status'
    ? { ok: true, version: '0.6.1', loggedIn: true, live: { ba: { loggedIn: true, sessionExpires: null, expired: false }, iberia: { loggedIn: false } } }
    : calendar()));
  setBaLoginActive(true, 'iberia');
  try {
    await assert.rejects(baLiveCalendar({ origin: 'MAD', destination: 'LON', month: nextMonth(), programme: 'iberia' }), (e: BaLiveError) => e.status === 409 && e.code === 'login_in_progress' && /Iberia/.test(e.message));
    await baLiveCalendar({ origin: 'LON', destination: 'MAD', month: nextMonth() });
    const s = await baStatus();
    assert.equal(s.loginInProgress, undefined, 'the top-level flag is BA’s');
    assert.deepEqual(s.programmes, { ba: { loggedIn: true, sessionExpires: null, expired: false }, iberia: { loggedIn: false, loginInProgress: true } });
  } finally {
    setBaLoginActive(false, 'iberia');
  }
  assert.deepEqual(calls.map((c) => c[0]), ['calendar', 'status']);
});

test('aborting a bridge run stops it with SIGTERM and returns its reply', async () => {
  const saved = { python: BA_LIVE.python, bridge: BA_LIVE.bridge };
  const dir = mkdtempSync(join(tmpdir(), 'bridge-'));
  const script = join(dir, 'bridge.py');
  writeFileSync(script, [
    'import json, signal, sys, time',
    'def stop(*_):',
    '    print(json.dumps({"ok": False, "error": {"code": "cancelled", "message": "stopped"}}), flush=True)',
    '    sys.exit(1)',
    'signal.signal(signal.SIGTERM, stop)',
    'print("ready", flush=True)',
    'time.sleep(30)',
  ].join('\n'));
  Object.assign(BA_LIVE, { python: 'python3', bridge: script });
  try {
    const ctrl = new AbortController();
    const started = Date.now();
    setTimeout(() => ctrl.abort(), 500);
    const reply = await runBaBridge(['login', 'ba'], { timeoutMs: 20_000, signal: ctrl.signal });
    assert.deepEqual(reply.ok ? null : reply.error.code, 'cancelled');
    assert.ok(Date.now() - started < 5_000);
    const late = await runBaBridge([], { timeoutMs: 20_000, signal: AbortSignal.abort() });
    assert.equal(late.ok, false, 'an already-aborted signal stops the run straight away');
  } finally {
    Object.assign(BA_LIVE, saved);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a missing avios-cli interpreter is reported as not installed', async () => {
  setBaRunner();
  const s = await baStatus();
  assert.deepEqual([s.installed, s.loggedIn, s.error?.code], [false, false, 'not_installed']);
});

const PIPX_PYTHON = join(homedir(), '.local/share/pipx/venvs/avios-cli/bin/python');
test('Python bridge minimizes BA search windows but leaves login visible', { skip: !existsSync(PIPX_PYTHON) && 'avios-cli is not installed' }, () => {
  const result = spawnSync(PIPX_PYTHON, [join(import.meta.dirname, 'ba_window_test.py')], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
});

test('bridge reports a minimization warning while preserving the search result', async () => {
  const saved = { python: BA_LIVE.python, bridge: BA_LIVE.bridge, warn: console.warn };
  const dir = mkdtempSync(join(tmpdir(), 'bridge-'));
  const script = join(dir, 'bridge.py');
  writeFileSync(script, [
    'import sys',
    'print("WARNING: Could not minimize the BA live-search Chrome window: unsupported", file=sys.stderr)',
    'print(\'{"ok": true}\')',
  ].join('\n'));
  const warnings: string[] = [];
  Object.assign(BA_LIVE, { python: 'python3', bridge: script });
  console.warn = (message: string) => { warnings.push(message); };
  try {
    assert.deepEqual(await runBaBridge(['calendar'], { timeoutMs: 20_000 }), { ok: true });
    assert.match(warnings.join('\n'), /Could not minimize the BA live-search Chrome window/);
  } finally {
    console.warn = saved.warn;
    Object.assign(BA_LIVE, { python: saved.python, bridge: saved.bridge });
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Python bridge contract (offline): status without a login and the calendar normaliser', { skip: !existsSync(PIPX_PYTHON) && 'avios-cli is not installed' }, async () => {
  const saved = { python: BA_LIVE.python, config: process.env.AVIOS_CONFIG_DIR };
  const dir = mkdtempSync(join(tmpdir(), 'avios-'));
  BA_LIVE.python = PIPX_PYTHON;
  process.env.AVIOS_CONFIG_DIR = dir;
  try {
    const status = await runBaBridge(['status'], { timeoutMs: 20_000 });
    assert.deepEqual([status.ok, status.ok && status.loggedIn], [true, false]);
    const noLogin = await runBaBridge(['calendar', 'LON', 'MAD', nextMonth()], { timeoutMs: 20_000 });
    assert.deepEqual(noLogin.ok ? null : noLogin.error.code, 'not_logged_in');
    const raw = readFileSync(join(import.meta.dirname, 'fixtures', 'ba-calendar.raw.json'), 'utf8');
    const out = await runBaBridge(['parse'], { timeoutMs: 20_000, input: raw }) as Record<string, unknown>;
    assert.equal(out.ok, true);
    assert.ok(!JSON.stringify(out).includes('signed-token'), 'pricing proofs are never forwarded');
    const { fetchedAt: _f, version: _v, ...rest } = out;
    assert.deepEqual(rest, { ok: true, ...fixture('ba-calendar.json') });
    const priced = JSON.parse(raw);
    const flight = priced.days['2027-01-02'].journeys[0].flights[0];
    flight.availability[0].price = { adult: 12345 };
    flight.availability[1].price = { adult: 0 };
    priced.days['2027-01-02'].journeys.push({ ...priced.days['2027-01-02'].journeys[0], flights: [flight, flight] });
    const pricedOut = await runBaBridge(['parse'], { timeoutMs: 20_000, input: JSON.stringify(priced) }) as Record<string, any>;
    const direct = pricedOut.days.find((d: { date: string }) => d.date === '2027-01-02').journeys[0];
    const connection = pricedOut.days.find((d: { date: string }) => d.date === '2027-01-02').journeys[1];
    assert.equal(direct.cabins.economy.liveAvios, 12345);
    assert.equal(direct.cabins.business.liveAvios, undefined, 'zero is not a usable price');
    assert.equal(connection.cabins.economy.liveAvios, undefined, 'do not mistake per-flight prices for a connection fare');
  } finally {
    BA_LIVE.python = saved.python;
    if (saved.config === undefined) delete process.env.AVIOS_CONFIG_DIR; else process.env.AVIOS_CONFIG_DIR = saved.config;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Python bridge contract (offline): accounts, logout and login/import refusals', { skip: !existsSync(PIPX_PYTHON) && 'avios-cli is not installed' }, async () => {
  const saved = { python: BA_LIVE.python, config: process.env.AVIOS_CONFIG_DIR, display: process.env.DISPLAY, wayland: process.env.WAYLAND_DISPLAY };
  const dir = mkdtempSync(join(tmpdir(), 'avios-'));
  BA_LIVE.python = PIPX_PYTHON;
  process.env.AVIOS_CONFIG_DIR = dir;
  const run = (...args: string[]) => runBaBridge(args, { timeoutMs: 20_000 }) as Promise<Record<string, any>>;
  try {
    const acc = await run('accounts');
    assert.equal(acc.ok, true);
    assert.deepEqual(acc.accounts.map((a: any) => [a.programme, a.loggedIn, a.liveSearch]),
      [['ba', false, true], ['iberia', false, true], ['aerlingus', false, false], ['finnair', false, false]]);
    assert.equal(typeof acc.canOpenWindow, 'boolean');

    const status = await run('status');
    assert.deepEqual([status.ok, status.loggedIn, status.live], [true, false, { ba: { loggedIn: false }, iberia: { loggedIn: false } }]);
    const ib = await run('live', 'iberia', 'MAD', 'JFK', '2026-12');
    assert.equal(ib.error.code, 'not_logged_in');
    assert.match(ib.error.message, /npm run avios-login iberia/);
    assert.doesNotMatch(ib.error.message, /`avios login/, 'never suggests the broken avios-cli login');
    assert.doesNotMatch(ib.error.message, /British Airways|login ba\b/, 'Iberia errors name Iberia');
    assert.equal((await run('live', 'finnair', 'HEL', 'NRT', '2026-12')).error.code, 'invalid');

    const out = await run('logout', 'iberia');
    assert.deepEqual([out.ok, out.removed, out.programme, out.loggedIn], [true, false, 'iberia', false]);
    assert.equal((await run('logout', 'qantas')).error.code, 'invalid');
    assert.equal((await run('import', 'finnair', 'chrome')).error.code, 'invalid');
    assert.equal((await run('import', 'ba', 'netscape')).error.code, 'invalid');
    assert.equal((await run('login')).error.code, 'invalid', 'wrong argument count');

    delete process.env.DISPLAY; delete process.env.WAYLAND_DISPLAY;
    if (process.platform === 'linux') assert.equal((await run('login', 'ba')).error.code, 'no_display');

    const profiles = await run('profiles');
    assert.equal(profiles.ok, true);
    assert.ok(Array.isArray(profiles.browsers));
  } finally {
    BA_LIVE.python = saved.python;
    for (const [k, v] of [['AVIOS_CONFIG_DIR', saved.config], ['DISPLAY', saved.display], ['WAYLAND_DISPLAY', saved.wayland]] as const) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
