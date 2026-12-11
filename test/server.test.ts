import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { request } from 'node:http';
import { server } from '../server/index.ts';
import { stopWatcher } from '../server/watcher.ts';
import { setBaRunner } from '../server/baLive.ts';
import { resetAviosAccounts } from '../server/aviosAccounts.ts';
import { fixture, mockFetch, seatsRoute } from './helpers.ts';
import { config } from '../server/config.ts';

let base = '';
const realFetch = globalThis.fetch;

before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { stopWatcher(); server.close(); });

class Raw { text: string; constructor(text: string) { this.text = text; } }

/** Talk to our own server with node:http so the fetch mock (for seats.aero) does not intercept it. */
function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; text: string; json: () => any }> {
  return new Promise((resolve, reject) => {
    const req = request(`${base}${path}`, { method, headers: { 'content-type': 'application/json', ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (text += c));
      res.on('end', () => resolve({ status: res.statusCode!, text, json: () => JSON.parse(text) }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body instanceof Raw ? body.text : JSON.stringify(body));
    req.end();
  });
}

test('GET /api/meta exposes reference data and never the API key', async () => {
  const r = await call('GET', '/api/meta');
  assert.equal(r.status, 200);
  const m = r.json();
  assert.equal(m.name, 'AwardScout');
  assert.ok(m.programs.length > 20);
  assert.ok(!r.text.includes(config.seatsApiKey), 'seats.aero key must stay server-side');
});

test('email status is safe and test sends reject cross-site or disabled requests', async () => {
  const status = await call('GET', '/api/email/status');
  assert.equal(status.status, 200);
  assert.equal(status.json().configured, false);
  assert.ok(!status.text.includes('password'));
  assert.equal((await call('POST', '/api/email/test', {}, { origin: 'https://other.example' })).status, 403);
  const result = await call('POST', '/api/email/test', {});
  assert.notEqual(result.status, 200);
  assert.match(result.text, /disabled/);
});

test('airport suggest and resolve', async () => {
  const s = (await call('GET', '/api/airports/suggest?q=tokyo&limit=3')).json();
  assert.equal(s[0].key, 'TYO');
  const p = (await call('GET', '/api/airports/resolve?q=Lisboa')).json();
  assert.deepEqual(p.airports, ['LIS']);
  assert.equal((await call('GET', '/api/airports/ZZZ')).status, 404);
});

test('Qatar fee endpoint rejects invalid airports and foreign origins', async () => {
  assert.equal((await call('POST', '/api/avios/qatar-fees', { from: 'MAD', to: 'HKG' },
    { origin: 'https://other.example' })).status, 403);
  assert.equal((await call('POST', '/api/avios/qatar-fees', { from: 'MAD', to: 'MAD' })).status, 400);
});

test('Alaska live search refuses cross-site and invalid requests before opening a browser', async () => {
  assert.equal((await call('POST', '/api/alaska/live', {}, { origin: 'https://other.example' })).status, 403);
  assert.equal((await call('POST', '/api/alaska/live', { origin: 'MAD', destination: 'MAD', date: '2027-02-05', adults: 2 })).status, 400);
});

test('balance refresh rejects foreign origins and unsupported accounts', async () => {
  assert.equal((await call('POST', '/api/ba/accounts/ba/balance', {}, { origin: 'https://other.example' })).status, 403);
  assert.equal((await call('POST', '/api/ba/accounts/aerlingus/balance', {})).status, 400);
});

test('wallet changes persist selections and reject invalid balance updates', async () => {
  assert.equal((await call('PATCH', '/api/wallet', { add: 'finnair' }, { origin: 'https://other.example' })).status, 403);
  assert.equal((await call('PATCH', '/api/wallet', { add: 'finnair' })).status, 200);
  assert.equal((await call('PATCH', '/api/wallet', { balances: { finnair: 0 } })).status, 200);
  const settings = (await call('GET', '/api/settings')).json();
  assert.ok(settings.walletPrograms.includes('finnair'));
  assert.equal(settings.balances.finnair, 0);
  assert.equal((await call('PATCH', '/api/wallet', { balances: { finnair: -1 } })).status, 400);
  assert.equal((await call('PATCH', '/api/wallet', { balances: { amex_es: 100 } })).status, 400);
  assert.equal((await call('PATCH', '/api/wallet', { add: 'british', remove: 'finnair' })).status, 400);
  assert.equal((await call('PATCH', '/api/wallet', { balances: { finnair: 10 }, households: { finnair: 30 } })).status, 200);
  const household = (await call('GET', '/api/settings')).json();
  assert.equal(household.balances.finnair, 30);
  assert.deepEqual(household.householdBalances.finnair, { personal: 10, household: 30 });
  assert.equal((await call('PATCH', '/api/wallet', { balances: { finnair: 10 }, households: { finnair: '30' } })).status, 400);
  assert.equal((await call('PATCH', '/api/wallet', { balances: { finnair: 10 }, households: [30] })).status, 400);
  assert.equal((await call('PATCH', '/api/wallet', { households: { finnair: 30 } })).status, 400);
  assert.equal((await call('PATCH', '/api/wallet', { remove: 'finnair' })).status, 200);
});

test('imported BA and Iberia household balances take precedence and keep both figures after reload', async () => {
  resetAviosAccounts();
  try {
    for (const [programme, code] of [['ba', 'british'], ['iberia', 'iberia']]) {
      assert.equal((await call('PATCH', '/api/wallet', { add: code })).status, 200);
      for (const household of [45000, 12000, 3000]) {
        setBaRunner(async () => ({ ok: true, programme, balance: 12000, household }));
        const imported = await call('POST', `/api/ba/accounts/${programme}/balance`);
        assert.equal(imported.status, 200);
        assert.deepEqual(imported.json(), { programme, balance: 12000, household });
        const result = imported.json();
        const saved = await call('PATCH', '/api/wallet', { balances: { [code]: result.balance }, households: { [code]: result.household } });
        assert.equal(saved.status, 200);
        assert.equal(saved.json().balances[code], household);
        const reloaded = (await call('GET', '/api/settings')).json();
        assert.equal(reloaded.balances[code], household);
        assert.deepEqual(reloaded.householdBalances[code], { personal: 12000, household });
      }
      assert.equal((await call('PATCH', '/api/wallet', { remove: code })).status, 200);
    }
  } finally {
    setBaRunner();
    resetAviosAccounts();
  }
});

test('China country suggestions and resolution include Beijing and Shanghai airports', async () => {
  const resolved = (await call('GET', '/api/airports/resolve?q=China')).json();
  const suggestions = (await call('GET', '/api/airports/suggest?q=china&limit=10')).json();
  const china = suggestions.find((p: { kind: string; key: string }) => p.kind === 'country' && p.key === 'CN');
  assert.ok(china);
  assert.deepEqual(china.airports, resolved.airports);
  for (const code of ['PEK', 'PKX', 'PVG', 'SHA', 'CAN']) assert.ok(resolved.airports.includes(code), code);
  assert.equal(resolved.airports.length, 12);
});

test('direct routes endpoint validates inputs and returns airline metadata', async () => {
  assert.equal((await call('GET', '/api/direct-routes')).status, 400);
  assert.equal((await call('GET', '/api/direct-routes?from=XXQ')).status, 400);
  const r = await call('GET', '/api/direct-routes?from=MAD&to=BCN');
  assert.equal(r.status, 200);
  assert.ok(r.json().routes.some((route: { carriers: { code: string }[] }) => route.carriers.some((c) => c.code === 'VY')));
});

test('POST /api/parse returns structured intent', async () => {
  const p = (await call('POST', '/api/parse', { text: 'business from Madrid to Tokyo in March' })).json();
  assert.equal(p.intent, 'flight');
  assert.deepEqual(p.cabins, ['business']);
});

test('POST /api/chat streams agent events over SSE and stores the conversation', async () => {
  mockFetch(seatsRoute());
  const r = await call('POST', '/api/chat', { message: 'business from Madrid to Tokyo in March', engine: 'offline' });
  assert.equal(r.status, 200);
  const events = r.text.split('\n\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));
  assert.equal(events[0].type, 'conversation');
  assert.ok(events.some((e) => e.type === 'widget' && e.widget.type === 'flights'));
  assert.ok(events.some((e) => e.type === 'text'));
  assert.equal(events.at(-1).type, 'done');
  const conv = (await call('GET', `/api/conversations/${events[0].id}`)).json();
  assert.equal(conv.messages.length, 2);
  const list = (await call('GET', '/api/conversations')).json();
  assert.ok(list.some((c: { id: string }) => c.id === events[0].id));
  globalThis.fetch = realFetch;
});

test('flight search endpoint validates input', async () => {
  assert.equal((await call('POST', '/api/search', { origins: 'MAD' })).status, 400);
  assert.equal((await call('POST', '/api/explore', { sources: [] })).status, 400);
  assert.equal((await call('POST', '/api/chat', { message: '' })).status, 400);
  assert.equal((await call('POST', '/api/parse', new Raw('{bad'))).status, 400);
});

test('seats.aero live search rejects cross-site and invalid requests without running a search', async () => {
  const body = { origin: 'PEK', destination: 'MAD', date: '2099-05-15', program: 'flyingblue' };
  assert.equal((await call('POST', '/api/seats/live/search', body, { origin: 'https://example.com' })).status, 403);
  const invalid = await call('POST', '/api/seats/live/search', { ...body, date: '2099-02-29' });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.json().code, 'invalid');
});

test('live BA endpoints: status, validation, and Retry-After on a block', async () => {
  const live = new Date(); live.setUTCMonth(live.getUTCMonth() + 1, 1);
  const month = live.toISOString().slice(0, 7);
  setBaRunner(async (args) => (args[0] === 'status' ? { ok: true, version: '0.6.1', loggedIn: false } : { ok: false, error: { code: 'blocked', message: 'Akamai 403' } }));
  try {
    const st = (await call('GET', '/api/ba/status')).json();
    assert.deepEqual([st.installed, st.loggedIn, st.busy], [true, false, false]);
    const bad = await call('GET', `/api/ba/live?from=LON&to=LON&month=${month}`);
    assert.deepEqual([bad.status, bad.json().code], [400, 'invalid']);
    const finnair = await call('GET', `/api/ba/live?programme=finnair&from=HEL&to=LON&month=${month}`);
    assert.deepEqual([finnair.status, finnair.json().code], [400, 'invalid'], 'only BA and Iberia can be searched live');
    const crossSite = await call('POST', '/api/ba/live/price-day', { origin: 'LON', destination: 'MAD', date: `${month}-05` }, { origin: 'https://other.example' });
    assert.equal(crossSite.status, 403);
    const invalidPrice = await call('POST', '/api/ba/live/price-day', { origin: 'LON', destination: 'MAD', date: `${month}-32` });
    assert.deepEqual([invalidPrice.status, invalidPrice.json().code], [400, 'invalid']);
    const blocked = await new Promise<{ status: number; retryAfter?: string; body: any }>((resolve, reject) => {
      request(`${base}/api/ba/live?from=LON&to=MAD&month=${month}`, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode!, retryAfter: res.headers['retry-after'], body: JSON.parse(text) }));
      }).on('error', reject).end();
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.code, 'blocked');
    assert.ok(blocked.body.retryAfter > 0);
    assert.equal(blocked.retryAfter, String(blocked.body.retryAfter));
  } finally { setBaRunner(); }
});

test('selected-date price endpoint returns confirmed prices and the selected date', async () => {
  const live = new Date(); live.setUTCMonth(live.getUTCMonth() + 1, 1);
  const date = `${live.toISOString().slice(0, 7)}-05`;
  const raw = fixture('ba-calendar.json');
  raw.days[0].date = date;
  raw.days[0].journeys[0].cabins.economy.liveAvios = 12345;
  const calls: string[][] = [];
  setBaRunner(async (args) => { calls.push(args); return { ok: true, version: '0.6.1', fetchedAt: new Date().toISOString(), ...raw }; });
  try {
    const r = await call('POST', '/api/ba/live/price-day', { origin: 'LON', destination: 'MAD', date });
    assert.equal(r.status, 200);
    assert.equal(r.json().date, date);
    assert.equal(r.json().day.journeys[0].cabins.economy.liveAvios, 12345);
    assert.deepEqual(calls, [['price-day', 'LON', 'MAD', date]]);
  } finally { setBaRunner(); }
});

test('Avios logins: accounts, profiles, and login/logout refuse cross-site requests', async () => {
  const calls: string[][] = [];
  setBaRunner(async (args, { signal }) => {
    calls.push(args);
    if (args[0] === 'accounts') return { ok: true, version: '0.6.1', canOpenWindow: true, accounts: [{ programme: 'ba', name: 'British Airways', loggedIn: false, liveSearch: true }] };
    if (args[0] === 'profiles') return { ok: true, browsers: [] };
    if (args[0] === 'logout') return { ok: true, removed: false, programme: args[1], name: 'Iberia', loggedIn: false, liveSearch: false };
    await new Promise((r) => signal?.addEventListener('abort', r, { once: true }));
    return { ok: false, error: { code: 'cancelled', message: 'Login cancelled.' } };
  });
  resetAviosAccounts();
  const self = { origin: base };
  try {
    const acc = (await call('GET', '/api/ba/accounts')).json();
    assert.deepEqual([acc.installed, acc.accounts[0].programme], [true, 'ba']);
    assert.deepEqual((await call('GET', '/api/ba/profiles')).json(), { browsers: [] });
    assert.equal((await call('GET', '/api/ba/login')).json(), null);

    for (const headers of [{ 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { origin: 'https://evil.example' }, { origin: 'null' }, { origin: 'http://localhost:3000' }] as Record<string, string>[]) {
      assert.equal((await call('POST', '/api/ba/login', { programme: 'iberia' }, headers)).status, 403, JSON.stringify(headers));
    }
    assert.equal((await call('DELETE', '/api/ba/login', undefined, { 'sec-fetch-site': 'cross-site' })).status, 403);
    assert.equal((await call('DELETE', '/api/ba/accounts/iberia', undefined, { origin: 'https://evil.example' })).status, 403);
    assert.ok(!calls.some((c) => c[0] === 'login' || c[0] === 'logout'), 'refused requests never reach the bridge');

    const bad = await call('POST', '/api/ba/login', { programme: 'qantas' }, self);
    assert.deepEqual([bad.status, bad.json().code], [400, 'invalid']);
    const started = await call('POST', '/api/ba/login', { programme: 'iberia' }, { ...self, 'sec-fetch-site': 'same-origin' });
    assert.deepEqual([started.status, started.json().state], [200, 'running']);
    assert.equal((await call('GET', '/api/ba/login')).json().programme, 'iberia');
    const twice = await call('POST', '/api/ba/login', { programme: 'ba' }, self);
    assert.deepEqual([twice.status, twice.json().code], [409, 'login_in_progress']);
    assert.equal((await call('DELETE', '/api/ba/login', undefined, self)).status, 200);
    for (let i = 0; i < 50 && (await call('GET', '/api/ba/login')).json().state === 'running'; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal((await call('GET', '/api/ba/login')).json().state, 'cancelled');

    const out = await call('DELETE', '/api/ba/accounts/iberia', undefined, self);
    assert.deepEqual([out.status, out.json().removed], [200, false]);
  } finally { setBaRunner(); resetAviosAccounts(); }
});

test('settings round-trip masks the LLM key', async () => {
  const s = (await call('PUT', '/api/settings', { homeAirports: ['mad', 'bcn'], llm: { provider: 'openai', apiKey: 'sk-secret-123456' } })).json();
  assert.deepEqual(s.homeAirports, ['MAD', 'BCN']);
  assert.ok(!JSON.stringify(s).includes('sk-secret-123456'));
  assert.equal(s.llm.hasKey, true);
  // Sending the masked key back keeps the stored one.
  const s2 = (await call('PUT', '/api/settings', { llm: { apiKey: s.llm.apiKey } })).json();
  assert.equal(s2.llm.apiKey, s.llm.apiKey);
  await call('PUT', '/api/settings', { llm: { provider: 'none', apiKey: '' }, homeAirports: [] });
});

test('favorites CRUD', async () => {
  const { id } = (await call('POST', '/api/favorites', { kind: 'route', data: { origin: 'MAD', destination: 'NRT' } })).json();
  assert.ok((await call('GET', '/api/favorites')).json().some((f: { id: string }) => f.id === id));
  assert.equal((await call('DELETE', `/api/favorites/${id}`)).json().deleted, true);
});

test('rejects foreign Host headers (DNS rebinding) and unknown routes', async () => {
  assert.equal((await call('GET', '/api/meta', undefined, { host: 'evil.example' })).status, 403);
  assert.equal((await call('GET', '/api/nope')).status, 404);
  assert.equal((await call('POST', '/index.html')).status, 405);
});
