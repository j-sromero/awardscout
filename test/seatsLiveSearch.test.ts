import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kvGet, kvSet, db, cacheClear, cacheSet } from '../server/db.ts';
import { _resetSeatsLive, searchSeatsLive, seatsLiveStatus, SeatsLiveError, routeDirectoryCacheKey, ROUTE_DIRECTORY_TTL, migrateUnsupportedRouteExpiry } from '../server/seatsLive.ts';
import { runOffline } from '../server/ai/offlineAgent.ts';
import { executeTool, type ToolContext } from '../server/ai/tools.ts';
import { enrichLiveSearch, planLiveEnrichment } from '../server/liveEnrichment.ts';
import { getSettings, updateSettings } from '../server/settings.ts';

const request = { origin: 'PEK', destination: 'MAD', date: '2099-05-15', program: 'flyingblue', minSeats: 2, maxStops: 0, minCabinPct: 75 };
const flight = {
  origin: 'PEK', destination: 'MAD', cabin: 'business', departs_at: '2099-05-15T10:00:00', arrives_at: '2099-05-16T08:00:00',
  stops: 1, flights: 'AF123 AF456', miles_price: 60000, mileage_program: 'flyingblue', operating_carriers: ['AF'],
  duration_minutes: 900, minutes_old: 12, mixed_cabin_pct: 10, taxes: 'EUR 95', warnings: ['Mixed cabin'],
};
const result = { origin: 'PEK', destination: 'MAD', date: '2099-05-15', program: 'flyingblue', live: true, trip_count: 1, flights: [flight], warnings: '' };

function installMock(t: import('node:test').TestContext, response: unknown, isError = false) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  _resetSeatsLive();
  kvSet('seatsLive:tokens', { access: 'test-token', accessExpires: Date.now() + 3600000, refresh: null, scope: 'seats.awards.live', connectedAt: Date.now(), refreshedAt: Date.now() });
  t.mock.method(globalThis, 'fetch', async (_input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const body = JSON.parse(String(init?.body)) as { id?: number; method: string; params?: { name?: string; arguments?: Record<string, unknown> } };
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
    let value: unknown;
    if (body.method === 'initialize') value = {};
    else if (body.method === 'tools/list') value = { tools: [{ name: 'live_search', inputSchema: { properties: { program: { enum: ['flyingblue', 'united'] } } } }] };
    else if (body.method === 'tools/call') {
      const name = body.params?.name ?? '';
      calls.push({ name, args: body.params?.arguments ?? {} });
      value = name === 'get_capabilities' ? { structuredContent: { live_search: true } }
        : isError ? { isError: true, content: [{ type: 'text', text: String(response) }] } : { structuredContent: response };
    } else throw new Error(`Unexpected method ${body.method}`);
    return Response.json({ jsonrpc: '2.0', id: body.id, result: value });
  });
  t.after(() => _resetSeatsLive());
  return calls;
}

test('discovers supported programs and passes exact passenger and search filters to live MCP', async (t) => {
  const calls = installMock(t, result);
  assert.deepEqual((await seatsLiveStatus()).livePrograms, ['flyingblue', 'united']);
  assert.deepEqual(await searchSeatsLive(request), result);
  const live = calls.find((c) => c.name === 'live_search');
  assert.deepEqual(live?.args, { origin: 'PEK', destination: 'MAD', date: '2099-05-15', program: 'flyingblue', min_seats: 2, max_stops: 0, min_cabin_pct: 75, max_results: 50 });
});

test('rejects invalid and unsupported searches before spending live quota', async (t) => {
  const calls = installMock(t, result);
  for (const change of [{ origin: 'LON' }, { date: '2099-02-29' }, { minSeats: 0 }, { minCabinPct: 0 }, { program: 'qatar' }]) {
    await assert.rejects(searchSeatsLive({ ...request, ...change }), (e: unknown) => e instanceof SeatsLiveError && e.code === 'invalid');
  }
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 0);
});

test('direct-only live checks skip absent connections without a paid search', async (t) => {
  const calls = installMock(t, result);
  const skipped = await searchSeatsLive({ ...request, origin: 'LCY', destination: 'YVR' });
  assert.equal(skipped.trip_count, 0);
  assert.match(skipped.warnings ?? '', /No live call was made/);
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 0);
  await assert.rejects(searchSeatsLive({ ...request, origin: 'LCY', destination: 'YVR', maxStops: 1 }), /unexpected live-search response/);
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 1);
});

test('batch preview prunes disconnected routes and counts eligible checks without searching live', async (t) => {
  const calls = installMock(t, result);
  const query = { origins: ['LCY', 'LHR'], destinations: ['YVR'], startDate: request.date, endDate: '2099-05-16', directOnly: true, minSeats: 3 };
  const plan = await planLiveEnrichment(query);
  assert.equal(plan.count, 4);
  assert.equal(plan.skipped, 4);
  assert.equal(plan.limit, 200);
  assert.ok(plan.requests.every((target) => target.origin === 'LHR' && target.minSeats === 3 && target.maxStops === 0 && !target.force));
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 0);
});

test('batch preview skips remembered unsupported routes and blocks batches above 200', async (t) => {
  const calls = installMock(t, 'ERROR_LIVE_SEARCH_UNSUPPORTED_ROUTE: unsupported.', true);
  await assert.rejects(searchSeatsLive(request), { code: 'unsupported_route' });
  const plan = await planLiveEnrichment({ origins: ['PEK'], destinations: ['MAD'], startDate: request.date, endDate: '2099-05-16' });
  assert.equal(plan.count, 2);
  assert.equal(plan.skipped, 2);
  assert.ok(plan.requests.every((target) => target.program === 'united'));
  const large = await planLiveEnrichment({ origins: ['LHR', 'CDG'], destinations: ['YVR'], startDate: '2099-05-01', endDate: '2099-06-30' });
  assert.equal(large.count, 244);
  assert.deepEqual(large.requests, []);
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 1);
});

test('batch preview honors selected programs, weekdays and unsupported search modes', async (t) => {
  installMock(t, result);
  const date = '2099-05-15';
  const query = { origins: ['PEK'], destinations: ['MAD'], startDate: date, endDate: '2099-05-16', sources: ['flyingblue'], weekdays: [new Date(`${date}T00:00:00Z`).getUTCDay()] };
  const plan = await planLiveEnrichment(query);
  assert.equal(plan.count, 1);
  assert.equal(plan.requests[0].date, date);
  await assert.rejects(planLiveEnrichment({ ...query, roundTrip: {} }), /one-way/);
  await assert.rejects(planLiveEnrichment({ ...query, endDate: '2100-05-15' }), /60 days/);
});

test('tracked preview asks before directory calls, caches routes and filters programs per date', async (t) => {
  const page = { routes: [{ origin_airport: 'PEK', destination_airport: 'MAD', mileage_program: 'united' }],
    total_routes: 1, offset: 0, limit: 100, has_more: false, next_offset: null };
  const calls = installMock(t, page);
  cacheClear();
  t.after(() => cacheClear());
  const query = { origins: ['PEK'], destinations: ['MAD'], startDate: request.date, endDate: '2099-05-16' };
  const preview = await planLiveEnrichment(query, { trackedOnly: true });
  assert.equal(preview.directoryMissing, 1);
  assert.equal(preview.requests.length, 0);
  assert.equal(calls.filter((c) => c.name === 'list_routes').length, 0);
  const plan = await planLiveEnrichment(query, { trackedOnly: true, directoryBudget: 1 });
  assert.equal(plan.directoryMissing, 0);
  assert.equal(plan.count, 2);
  assert.equal(plan.untracked, 2);
  assert.ok(plan.requests.every((target) => target.program === 'united'));
  assert.equal(calls.filter((c) => c.name === 'list_routes').length, 1);
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 0);
  assert.equal((await planLiveEnrichment(query, { trackedOnly: true })).count, 2);
  assert.equal(calls.filter((c) => c.name === 'list_routes').length, 1);
  assert.equal((await planLiveEnrichment(query, { trackedOnly: false })).count, 4);
});

test('tracked preview requires another authorization for additional directory pages', async (t) => {
  const first = { routes: [{ origin_airport: 'PEK', destination_airport: 'MAD', mileage_program: 'united' }],
    total_routes: 2, offset: 0, limit: 100, has_more: true, next_offset: 1 };
  const second = { routes: [{ origin_airport: 'PEK', destination_airport: 'MAD', mileage_program: 'flyingblue' }],
    total_routes: 2, offset: 1, limit: 100, has_more: false, next_offset: null };
  const calls = installMock(t, second);
  cacheClear();
  t.after(() => cacheClear());
  const key = routeDirectoryCacheKey({ origin: 'PEK', destination: 'MAD', limit: 100, offset: 0 });
  assert.ok(key);
  cacheSet(key, { data: first, text: '', isError: false }, ROUTE_DIRECTORY_TTL);
  const query = { origins: ['PEK'], destinations: ['MAD'], startDate: request.date, endDate: request.date };
  assert.equal((await planLiveEnrichment(query, { trackedOnly: true })).directoryMissing, 1);
  const plan = await planLiveEnrichment(query, { trackedOnly: true, directoryBudget: 1 });
  assert.equal(plan.count, 2);
  assert.equal(plan.directoryMissing, 0);
  assert.deepEqual(calls.filter((c) => c.name === 'list_routes')[0].args, { origin: 'PEK', destination: 'MAD', limit: 100, offset: 1 });
});

test('tracked preview filters empty directory results and does not exceed its authorized budget', async (t) => {
  const empty = { routes: [], total_routes: 0, offset: 0, limit: 100, has_more: false, next_offset: null };
  const calls = installMock(t, empty);
  cacheClear();
  t.after(() => cacheClear());
  const query = { origins: ['PEK'], destinations: ['MAD', 'LHR'], startDate: request.date, endDate: request.date };
  assert.equal((await planLiveEnrichment(query, { trackedOnly: true })).directoryMissing, 2);
  const partial = await planLiveEnrichment(query, { trackedOnly: true, directoryBudget: 1 });
  assert.equal(partial.directoryMissing, 1);
  assert.deepEqual(partial.requests, []);
  assert.equal(calls.filter((c) => c.name === 'list_routes').length, 1);
  const plan = await planLiveEnrichment(query, { trackedOnly: true, directoryBudget: 1 });
  assert.equal(plan.count, 0);
  assert.equal(plan.untracked, 4);
  assert.equal(calls.filter((c) => c.name === 'list_routes').length, 2);
});

test('identical live requests share an in-flight call and reuse cached data with increasing observation age', async (t) => {
  const calls = installMock(t, result);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const [a, b] = await Promise.all([searchSeatsLive(request), searchSeatsLive(request)]);
  assert.deepEqual(a, b);
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 1);
  a.flights[0].miles_price = 1;
  t.mock.method(Date, 'now', () => now + 5 * 60_000);
  const cached = await searchSeatsLive(request);
  assert.equal(cached.flights[0].miles_price, 60000);
  assert.equal(cached.flights[0].minutes_old, 17);
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 1);
  await searchSeatsLive({ ...request, force: true });
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 2);
  t.mock.method(Date, 'now', () => now + 36 * 60_000);
  await searchSeatsLive(request);
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 3);
});

test('live cache separates passenger counts, filters and account connections', async (t) => {
  const calls = installMock(t, result);
  for (const change of [{}, { minSeats: 3 }, { maxStops: 2 }, { minCabinPct: 90 }]) {
    await searchSeatsLive({ ...request, ...change });
  }
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 4);
  kvSet('seatsLive:tokens', { access: 'other-token', accessExpires: Date.now() + 600000, refresh: null, scope: 'seats.awards.live', connectedAt: Date.now() + 1, refreshedAt: Date.now() });
  await searchSeatsLive(request);
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 5);
});

test('failed live searches are not cached or left in flight', async (t) => {
  const calls = installMock(t, 'Programme unavailable', true);
  await assert.rejects(searchSeatsLive(request), /Programme unavailable/);
  await assert.rejects(searchSeatsLive(request), /Programme unavailable/);
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 2);
});

test('explicit unsupported routes are persisted and skipped across dates and passenger filters', async (t) => {
  const calls = installMock(t, 'ERROR_LIVE_SEARCH_UNSUPPORTED_ROUTE: live search is not offered for this route.', true);
  await assert.rejects(searchSeatsLive(request), { code: 'unsupported_route', status: 422 });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cache WHERE key LIKE 'seatsLive:unsupported:%'").get()?.n, 1);
  await assert.rejects(searchSeatsLive({ ...request, date: '2099-05-16', minSeats: 3, maxStops: 2 }), /No live call was made/);
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 1);
  for (const change of [{ program: 'united' }, { origin: 'MAD', destination: 'PEK' }, { destination: 'YVR' }]) {
    await assert.rejects(searchSeatsLive({ ...request, ...change }), { code: 'unsupported_route' });
  }
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 4);
});

test('unsupported routes can be explicitly retried and are retried automatically after expiry', async (t) => {
  const calls = installMock(t, 'ERROR_LIVE_SEARCH_UNSUPPORTED_ROUTE: unsupported.', true);
  const now = Date.now();
  const tokens = kvGet<Record<string, unknown>>('seatsLive:tokens', {});
  kvSet('seatsLive:tokens', { ...tokens, accessExpires: now + 31 * 86400_000 });
  t.mock.method(Date, 'now', () => now);
  await assert.rejects(searchSeatsLive(request), { code: 'unsupported_route' });
  const saved = db.prepare("SELECT created_at, expires_at FROM cache WHERE key LIKE 'seatsLive:unsupported:%'").get();
  assert.equal(Number(saved?.expires_at) - Number(saved?.created_at), 30 * 86400_000);
  t.mock.method(Date, 'now', () => now + 30 * 86400_000 - 1);
  await assert.rejects(searchSeatsLive(request), /No live call was made/);
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 1);
  t.mock.method(Date, 'now', () => now);
  await assert.rejects(searchSeatsLive({ ...request, force: true }), { code: 'unsupported_route' });
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 2);
  t.mock.method(Date, 'now', () => now + 30 * 86400_000 + 1);
  await assert.rejects(searchSeatsLive(request), { code: 'unsupported_route' });
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 3);
});

test('existing unexpired seven-day unsupported markers are extended from their original observation', (t) => {
  installMock(t, result);
  const now = Date.now();
  const insert = db.prepare('INSERT INTO cache(key,value,created_at,expires_at) VALUES (?,?,?,?)');
  insert.run('seatsLive:unsupported:active', '{}', now - 2 * 86400_000, now + 5 * 86400_000);
  insert.run('seatsLive:unsupported:expired', '{}', now - 8 * 86400_000, now - 86400_000);
  insert.run('seatsLive:unsupported:custom', '{}', now - 86400_000, now + 2 * 86400_000);
  insert.run('unrelated', '{}', now - 2 * 86400_000, now + 5 * 86400_000);
  migrateUnsupportedRouteExpiry(now);
  const expiry = (key: string) => Number(db.prepare('SELECT expires_at FROM cache WHERE key = ?').get(key)?.expires_at);
  assert.equal(expiry('seatsLive:unsupported:active'), now + 28 * 86400_000);
  assert.equal(expiry('seatsLive:unsupported:expired'), now - 86400_000);
  assert.equal(expiry('seatsLive:unsupported:custom'), now + 2 * 86400_000);
  assert.equal(expiry('unrelated'), now + 5 * 86400_000);
  db.prepare("DELETE FROM cache WHERE key = 'unrelated'").run();
});

test('empty availability is not classified as an unsupported route on other dates', async (t) => {
  const calls = installMock(t, { ...result, trip_count: 0, flights: [] });
  await searchSeatsLive(request);
  await assert.rejects(searchSeatsLive({ ...request, date: '2099-05-16' }), /unexpected live-search response/);
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 2);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cache WHERE key LIKE 'seatsLive:unsupported:%'").get()?.n, 0);
});

test('a successful forced retry clears the unsupported marker', async (t) => {
  const calls = installMock(t, 'ERROR_LIVE_SEARCH_UNSUPPORTED_ROUTE: unsupported.', true);
  await assert.rejects(searchSeatsLive(request), { code: 'unsupported_route' });
  const previousFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const body = JSON.parse(String(init?.body));
    if (body.method === 'tools/call' && body.params?.name === 'live_search') {
      return Response.json({ jsonrpc: '2.0', id: body.id, result: { structuredContent: result } });
    }
    return previousFetch(input, init);
  });
  assert.deepEqual(await searchSeatsLive({ ...request, force: true }), result);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cache WHERE key LIKE 'seatsLive:unsupported:%'").get()?.n, 0);
  assert.deepEqual(await searchSeatsLive(request), result);
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 1);
});

test('propagates upstream errors and rejects malformed or unrelated results', async (t) => {
  installMock(t, 'Programme unavailable', true);
  await assert.rejects(searchSeatsLive(request), /Programme unavailable/);
});

test('rejects malformed or unrelated result objects', async (t) => {
  installMock(t, { ...result, date: '2099-05-16' });
  await assert.rejects(searchSeatsLive(request), /unexpected live-search response/);
});

test('accepts a successful empty live result without inventing flights', async (t) => {
  const calls = installMock(t, { ...result, trip_count: 0, flights: [] });
  assert.deepEqual((await searchSeatsLive(request)).flights, []);
  assert.deepEqual((await searchSeatsLive(request)).flights, []);
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 1);
});

test('zero cache duration disables live result reuse but retains concurrent sharing', async (t) => {
  const calls = installMock(t, result);
  const previous = getSettings().cacheTtlMinutes;
  updateSettings({ cacheTtlMinutes: 0 });
  t.after(() => updateSettings({ cacheTtlMinutes: previous }));
  await Promise.all([searchSeatsLive(request), searchSeatsLive(request)]);
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 1);
  await searchSeatsLive(request);
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 2);
});

test('enrichment uses MCP once and returns filtered main-table rows with embedded details', async (t) => {
  const calls = installMock(t, result);
  const response = await enrichLiveSearch({
    query: { origins: ['PEK'], destinations: ['MAD'], startDate: request.date, endDate: request.date, cabins: ['business'] },
    target: { ...request, maxStops: undefined },
  });
  assert.equal(calls.filter((call) => call.name === 'live_search').length, 1);
  assert.equal(response.rows.length, 1);
  assert.equal(response.returnedItineraries, 1);
  assert.equal(response.rows[0].miles, 60000);
  assert.equal(response.rows[0].trips?.[0].flightNumbers[0], 'AF123');
  assert.equal(response.rows[0].liveObservation?.taxes, 'EUR 95');
  assert.ok(response.warnings.includes('Mixed cabin'));
});

test('enrichment distinguishes upstream itineraries removed by cabin filters from an empty response', async (t) => {
  installMock(t, result);
  const response = await enrichLiveSearch({
    query: { origins: ['PEK'], destinations: ['MAD'], cabins: ['first'] },
    target: request,
  });
  assert.equal(response.returnedItineraries, 1);
  assert.deepEqual(response.rows, []);
  assert.deepEqual(response.diagnostics, { cabins: { business: 1 }, rejected: { cabin: 1 } });
});

test('enrichment rejects malformed query filters before a paid live check', async (t) => {
  const calls = installMock(t, result);
  await assert.rejects(enrichLiveSearch({
    query: { origins: ['PEK'], destinations: ['MAD'], sources: 'united' }, target: request,
  }), /requires a one-way query/);
  assert.equal(calls.filter((call) => call.name === 'live_search').length, 0);
});

test('offline assistant uses the specified programme and refuses unsupported Qatar', async (t) => {
  const calls = installMock(t, result);
  const reply = await runOffline('check Flying Blue live from PEK to MAD on 15 May 2099', {}, () => {});
  assert.match(reply.text, /AF123 AF456/);
  assert.match(reply.text, /12 min old/);
  assert.match(reply.text, /10% lower cabin/);
  const qatar = await runOffline('live Qatar LHR to MLE on 15 May 2099', {}, () => {});
  assert.match(qatar.text, /does not currently offer live searches/);
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 1);
});

test('LLM tool limits paid live searches per message', async (t) => {
  const calls = installMock(t, result);
  const ctx: ToolContext = { state: {}, lang: 'en', widgets: [], emit: () => {} };
  const args = { origin: 'PEK', destination: 'MAD', date: '2099-05-15', program: 'flyingblue' };
  assert.deepEqual(await executeTool('seats_live_search', args, ctx), result);
  assert.deepEqual(await executeTool('seats_live_search', args, ctx), { error: 'limit', message: 'Only one seats.aero live search per message. Ask again for another leg or date; do not retry automatically.' });
  assert.equal(calls.filter((c) => c.name === 'live_search').length, 1);
});
