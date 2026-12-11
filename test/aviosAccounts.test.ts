import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  aviosAccounts, aviosBalance, browserProfiles, cancelLogin, loginJob, logout, resetAviosAccounts, startLogin, type LoginJob,
} from '../server/aviosAccounts.ts';
import { BA_LIVE, BaLiveError, baLiveCalendar, baStatus, setBaRunner, type BaRunner } from '../server/baLive.ts';
import { fixture } from './helpers.ts';

const nextMonth = () => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 7); };
const account = (programme: string, name: string) => ({ programme, name, loggedIn: true, liveSearch: programme === 'ba', sessionExpires: '2027-01-01T00:00:00+00:00', expired: false });

type Reply = Awaited<ReturnType<BaRunner>>;
/** A fake bridge: `reply` answers each command; login/import wait for `release()` or the abort signal. */
function fakeBridge(reply: (args: string[]) => Reply) {
  const calls: string[][] = [];
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  setBaRunner(async (args, { signal }) => {
    calls.push(args);
    if (args[0] === 'login' || args[0] === 'import') {
      const aborted = await Promise.race([
        gate.then(() => false),
        new Promise<boolean>((r) => signal?.addEventListener('abort', () => r(true), { once: true })),
      ]);
      if (aborted) return { ok: false, error: { code: 'cancelled', message: 'Login cancelled.' } };
    }
    return reply(args);
  });
  resetAviosAccounts();
  return { calls, release: () => release() };
}

async function settled(): Promise<LoginJob> {
  for (let i = 0; i < 200; i++) {
    const j = loginJob();
    if (j && j.state !== 'running') { await new Promise((r) => setImmediate(r)); return j; }
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('login job never finished');
}

const refuses = (fn: () => unknown, code: string, status?: number) => assert.throws(fn, (e: unknown) => e instanceof BaLiveError && e.code === code && (status === undefined || e.status === status));

beforeEach(() => {
  Object.assign(BA_LIVE, { cooldownMs: 0, cacheMs: 60_000, maxQueue: 2 });
  setBaRunner(async () => { throw new Error('test did not set a bridge runner'); });
  resetAviosAccounts();
});

test('login requests are validated before anything runs', () => {
  const { calls } = fakeBridge(() => ({ ok: true }));
  refuses(() => startLogin({ programme: 'qantas' }), 'invalid', 400);
  refuses(() => startLogin({ programme: 'ba', method: 'sms' }), 'invalid');
  refuses(() => startLogin({ programme: 'finnair', method: 'browser' }), 'invalid');
  refuses(() => startLogin({ programme: 'ba', method: 'browser', browser: 'netscape' }), 'invalid');
  refuses(() => startLogin({ programme: 'ba', method: 'browser', profile: '../../etc' }), 'invalid');
  assert.equal(calls.length, 0);
  assert.equal(loginJob(), null);
});

test('a window login runs in the background and reports the saved account', async () => {
  const { calls, release } = fakeBridge(() => ({ ok: true, ...account('iberia', 'Iberia'), saved: '31 cookies', verified: true }));
  const job = startLogin({ programme: 'Iberia' });
  assert.deepEqual([job.programme, job.method, job.state], ['iberia', 'window', 'running']);
  assert.deepEqual(calls, [['login', 'iberia']]);
  refuses(() => startLogin({ programme: 'aerlingus' }), 'login_in_progress', 409);
  release();
  const done = await settled();
  assert.equal(done.id, job.id);
  assert.deepEqual([done.state, done.saved, done.verified, done.account?.loggedIn, done.account?.name], ['done', '31 cookies', true, true, 'Iberia']);
  assert.ok(done.finishedAt);
  assert.ok(!('ok' in (done.account ?? {})));
  startLogin({ programme: 'aerlingus' });
  assert.equal(loginJob()?.programme, 'aerlingus', 'a new login can start once the last one finished');
});

test('importing from a browser passes the browser and profile; a session that is not signed in fails', async () => {
  const { calls, release } = fakeBridge(() => ({ ok: false, error: { code: 'not_signed_in', message: 'Sign in on avios.com in Chrome first.' } }));
  const job = startLogin({ programme: 'ba', method: 'browser', browser: 'Chrome', profile: 'Profile 1' });
  assert.deepEqual([job.method, job.browser, job.profile], ['browser', 'chrome', 'Profile 1']);
  assert.deepEqual(calls, [['import', 'ba', 'chrome', 'Profile 1']]);
  release();
  const failed = await settled();
  assert.deepEqual([failed.state, failed.error?.code], ['failed', 'not_signed_in']);
});

test('a BA login holds live searches, and cancelling it releases them', async () => {
  fakeBridge((args) => (args[0] === 'status' ? { ok: true, version: '0.6.1', loggedIn: true } : { ...fixture('ba-calendar.json'), ok: true, version: '0.6.1' }));
  startLogin({ programme: 'ba' });
  await assert.rejects(baLiveCalendar({ origin: 'LON', destination: 'MAD', month: nextMonth() }), (e: BaLiveError) => e.code === 'login_in_progress');
  assert.equal((await baStatus()).loginInProgress, true);
  await assert.rejects(logout('ba'), (e: BaLiveError) => e.code === 'login_in_progress');

  assert.equal(cancelLogin()?.state, 'running', 'cancel returns at once; the bridge closes its window');
  const cancelled = await settled();
  assert.equal(cancelled.state, 'cancelled');
  assert.equal((await baStatus()).loginInProgress, undefined);
  const cal = await baLiveCalendar({ origin: 'LON', destination: 'MAD', month: nextMonth() });
  assert.equal(cal.best.economy!.avios, 13000);
});

test('a BA login waits for running live searches; other programmes do not', async () => {
  let finish: () => void = () => {};
  const searching = new Promise<void>((r) => { finish = r; });
  setBaRunner(async (args) => {
    if (args[0] === 'calendar') { await searching; return { ...fixture('ba-calendar.json'), ok: true, version: '0.6.1' } as Reply; }
    return { ok: false, error: { code: 'cancelled', message: 'x' } };
  });
  resetAviosAccounts();
  const search = baLiveCalendar({ origin: 'LON', destination: 'MAD', month: nextMonth() });
  refuses(() => startLogin({ programme: 'ba' }), 'busy', 429);
  assert.equal(startLogin({ programme: 'iberia' }).state, 'running');
  cancelLogin();
  finish();
  await search;
  await settled();
  assert.equal(startLogin({ programme: 'ba' }).state, 'running');
  cancelLogin();
  await settled();
});

test('accounts include the running login; profiles are cached; logout reports what it removed', async () => {
  const { calls } = fakeBridge((args) => {
    if (args[0] === 'accounts') return { ok: true, version: '0.6.1', canOpenWindow: true, accounts: [account('ba', 'British Airways'), { programme: 'iberia', name: 'Iberia', loggedIn: false, liveSearch: false }] };
    if (args[0] === 'profiles') return { ok: true, browsers: [{ id: 'chrome', name: 'Google Chrome', profiles: [{ id: 'Default', name: 'J' }] }] };
    if (args[0] === 'logout') return { ok: true, removed: true, programme: args[1], name: 'Iberia', loggedIn: false, liveSearch: false };
    return { ok: false, error: { code: 'error', message: 'unexpected' } };
  });
  const before = await aviosAccounts();
  assert.deepEqual([before.installed, before.canOpenWindow, before.accounts.length, before.login], [true, true, 2, undefined]);
  startLogin({ programme: 'aerlingus' });
  assert.equal((await aviosAccounts()).login?.programme, 'aerlingus');
  cancelLogin();
  await settled();

  const p = await browserProfiles();
  assert.equal(p.browsers[0].profiles[0].name, 'J');
  await browserProfiles();
  assert.equal(calls.filter((c) => c[0] === 'profiles').length, 1);

  const out = await logout('IBERIA');
  assert.deepEqual([out.removed, out.programme, out.loggedIn], [true, 'iberia', false]);
  assert.ok(!('ok' in out));
  await assert.rejects(logout('qantas'), (e: BaLiveError) => e.code === 'invalid');
});

test('accounts degrade to "not installed" without avios-cli', async () => {
  setBaRunner();
  const a = await aviosAccounts();
  assert.deepEqual([a.installed, a.canOpenWindow, a.accounts, a.error?.code], [false, false, [], 'not_installed']);
});

test('balance import validates the programme and result, including zero and errors', async () => {
  const { calls } = fakeBridge((args) => {
    if (args[1] === 'ba') return { ok: true, programme: 'ba', balance: 0 };
    if (args[1] === 'iberia') return { ok: false, error: { code: 'expired', message: 'Session expired' } };
    return { ok: true, programme: 'finnair', balance: 12000 };
  });
  assert.deepEqual(await aviosBalance('BA'), { programme: 'ba', balance: 0 });
  assert.deepEqual(await aviosBalance('finnair'), { programme: 'finnair', balance: 12000 });
  await assert.rejects(aviosBalance('iberia'), (e: BaLiveError) => e.code === 'expired');
  await assert.rejects(aviosBalance('aerlingus'), (e: BaLiveError) => e.code === 'invalid');
  assert.deepEqual(calls, [['balance', 'ba'], ['balance', 'finnair'], ['balance', 'iberia']]);
  setBaRunner(async () => ({ ok: true, programme: 'ba', balance: -1 }));
  await assert.rejects(aviosBalance('ba'), (e: BaLiveError) => e.code === 'protocol');
  setBaRunner(async () => ({ ok: true, programme: 'iberia', balance: 123 }));
  await assert.rejects(aviosBalance('ba'), (e: BaLiveError) => e.code === 'protocol');
});

test('balance import passes a household balance through and ignores an empty one', async () => {
  setBaRunner(async () => ({ ok: true, programme: 'ba', balance: 12000, household: 45000 }));
  assert.deepEqual(await aviosBalance('ba'), { programme: 'ba', balance: 12000, household: 45000 });
  for (const household of [0, null]) {
    setBaRunner(async () => ({ ok: true, programme: 'ba', balance: 12000, household }));
    assert.deepEqual(await aviosBalance('ba'), { programme: 'ba', balance: 12000 });
  }
  for (const household of [-1, 1.5, '45000']) {
    setBaRunner(async () => ({ ok: true, programme: 'ba', balance: 12000, household }));
    await assert.rejects(aviosBalance('ba'), (e: BaLiveError) => e.code === 'protocol');
  }
});

test('balance import cannot run while the same account is logging in', async () => {
  fakeBridge(() => ({ ok: false, error: { code: 'cancelled', message: 'cancelled' } }));
  startLogin({ programme: 'ba' });
  await assert.rejects(aviosBalance('ba'), (e: BaLiveError) => e.code === 'login_in_progress');
  cancelLogin();
  await settled();
});
