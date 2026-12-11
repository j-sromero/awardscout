import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { cacheClear, kvSet } from '../server/db.ts';
import { _resetSeatsLive, callTool, ROUTE_DIRECTORY_TTL, routeDirectoryCacheKey } from '../server/seatsLive.ts';

const args = { origin: 'PEK', destination: 'MAD', limit: 100, offset: 0 };
const page = {
  routes: [{ origin_airport: 'PEK', destination_airport: 'MAD', mileage_program: 'united' }],
  total_routes: 1, offset: 0, limit: 100, has_more: false, next_offset: null,
};

function installMock(t: TestContext, response: unknown = page, isError = false) {
  _resetSeatsLive();
  cacheClear();
  kvSet('seatsLive:tokens', { access: 'test-token', accessExpires: Date.now() + 90 * 86400_000,
    refresh: null, scope: 'seats.reference.read', connectedAt: Date.now(), refreshedAt: Date.now() });
  const calls: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (_input: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (body.method === 'initialize') return Response.json({ jsonrpc: '2.0', id: body.id, result: {} });
    assert.equal(body.method, 'tools/call');
    calls.push(body.params);
    return Response.json({ jsonrpc: '2.0', id: body.id, result: { structuredContent: response, isError } });
  });
  t.after(() => { _resetSeatsLive(); cacheClear(); });
  return calls;
}

test('route pages persist across client resets and expire after 30 days', async (t) => {
  const calls = installMock(t);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  await callTool('list_routes', args);
  _resetSeatsLive();
  t.mock.method(Date, 'now', () => now + ROUTE_DIRECTORY_TTL - 1);
  assert.deepEqual((await callTool('list_routes', args)).data, page);
  assert.equal(calls.length, 1);
  kvSet('seatsLive:tokens', { access: 'test-token', accessExpires: now + 90 * 86400_000, scope: 'seats.reference.read' });
  t.mock.method(Date, 'now', () => now + ROUTE_DIRECTORY_TTL + 1);
  await callTool('list_routes', args);
  assert.equal(calls.length, 2);
});

test('concurrent route lookups share work without sharing mutable results', async (t) => {
  const calls = installMock(t);
  const [a, b] = await Promise.all([callTool('list_routes', args), callTool('list_routes', args)]);
  assert.equal(calls.length, 1);
  a.data.routes.length = 0;
  assert.deepEqual(b.data, page);
  assert.deepEqual((await callTool('list_routes', args)).data, page);
});

test('empty route pages are cached and cache clearing forces a new lookup', async (t) => {
  const empty = { ...page, routes: [], total_routes: 0 };
  const calls = installMock(t, empty);
  await callTool('list_routes', args);
  assert.deepEqual((await callTool('list_routes', args)).data, empty);
  assert.equal(calls.length, 1);
  cacheClear();
  await callTool('list_routes', args);
  assert.equal(calls.length, 2);
});

test('filters and pagination pages have separate keys with equivalent defaults', () => {
  const key = routeDirectoryCacheKey(args);
  for (const change of [{ origin: 'PKX' }, { destination: 'CDG' }, { offset: 100 }, { limit: 25 },
    { destination: null, mileage_program: 'united' }]) {
    assert.notEqual(routeDirectoryCacheKey({ ...args, ...change }), key);
  }
  assert.equal(routeDirectoryCacheKey({ origin: 'PEK', destination: 'MAD' }),
    routeDirectoryCacheKey({ origin: 'PEK', destination: 'MAD', mileage_program: null, limit: 0, offset: null }));
  assert.equal(routeDirectoryCacheKey({ ...args, extra: true }), undefined);
  assert.equal(routeDirectoryCacheKey({ origin: 'PEK' }), undefined);
});

test('upstream tool errors are not cached', async (t) => {
  const calls = installMock(t, { error: 'unavailable' }, true);
  for (let i = 0; i < 2; i++) assert.equal((await callTool('list_routes', args)).isError, true);
  assert.equal(calls.length, 2);
});

test('malformed directory responses are reported and not cached', async (t) => {
  const calls = installMock(t, { routes: [] });
  for (let i = 0; i < 2; i++) await assert.rejects(callTool('list_routes', args), /invalid route directory response/);
  assert.equal(calls.length, 2);
});

test('other MCP tools retain their uncached behavior', async (t) => {
  const calls = installMock(t, { deals: [] });
  await callTool('find_deals', {});
  await callTool('find_deals', {});
  assert.equal(calls.length, 2);
});
