import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDirectRoutes, directRoutes, directRoutesForAirports, resolveDirectMapEnd, routeConnections, sameAirlineConnections, withinMaxDetour, directConnectionKnownAbsent, pruneDirectSearch, type DirectRouteData, type ConnectingRoute } from '../server/directRoutes.ts';
import { getAirport } from '../server/airports.ts';
import { greatCircleMiles } from '../server/distance.ts';

const data: DirectRouteData = {
  asOf: '2026-09-25',
  source: { name: 'test', url: 'https://example.com' },
  routes: [
    { from: 'MAD', to: 'BCN', carriers: [{ code: 'VY', name: 'Vueling' }] },
    { from: 'BCN', to: 'MAD', carriers: [{ code: 'IB', name: 'Iberia' }] },
    { from: 'MAD', to: 'LHR', carriers: [] },
  ],
};

test('direct routes preserve direction, carriers and exact airport filters', () => {
  assert.deepEqual(directRoutes('mad', '', data).routes, [data.routes[0], data.routes[2]]);
  assert.deepEqual(directRoutes('', 'mad', data).routes, [data.routes[1]]);
  assert.deepEqual(directRoutes('MAD', 'BCN', data).routes, [data.routes[0]]);
  assert.deepEqual(directRoutes('BCN', 'LHR', data).routes, []);
  assert.throws(() => directRoutes('', '', data), /valid origin/);
  assert.throws(() => directRoutes('XXQ', '', data), /valid origin/);
});

test('multi-airport map routes preserve direction and intersect selected endpoints', () => {
  assert.deepEqual(directRoutesForAirports(['MAD', 'BCN'], [], data).routes, data.routes);
  assert.deepEqual(directRoutesForAirports([], ['MAD', 'LHR'], data).routes, [data.routes[1], data.routes[2]]);
  assert.deepEqual(directRoutesForAirports(['MAD'], ['BCN', 'LHR'], data).routes, [data.routes[0], data.routes[2]]);
  assert.deepEqual(directRoutesForAirports(['BCN'], ['LHR'], data).routes, []);
  assert.throws(() => directRoutesForAirports([], [], data), /valid origin/);
  assert.throws(() => directRoutesForAirports(['XXQ'], [], data), /valid origin/);
});

test('direct map resolves broad regions without limiting them to chart airlines', () => {
  assert.deepEqual(resolveDirectMapEnd('MAD,BCN'), ['MAD', 'BCN']);
  assert.ok(resolveDirectMapEnd('LON').includes('LHR'));
  assert.ok(resolveDirectMapEnd('Europe').includes('MAD'));
  assert.ok(resolveDirectMapEnd('Europe').length > 500);
  assert.throws(() => resolveDirectMapEnd('XXQ'), /valid/);
});

test('snapshot builder merges repeated directional routes, retains carriers and skips unknown airports', () => {
  const result = buildDirectRoutes({
    MAD: { routes: [
      { iata: 'BCN', carriers: [{ iata: 'VY', name: 'Vueling' }] },
      { iata: 'BCN', carriers: [{ iata: 'VY', name: 'Vueling' }, { iata: 'IB', name: 'Iberia' }] },
      { iata: 'XXQ', carriers: [] },
    ] },
    BCN: { routes: [{ iata: 'MAD', carriers: [{ iata: 'IB', name: 'Iberia' }] }] },
  });
  assert.equal(result.skipped, 1);
  assert.equal(result.routes.length, 2);
  assert.deepEqual(result.routes[0].carriers, [{ code: 'VY', name: 'Vueling' }, { code: 'IB', name: 'Iberia' }]);
  assert.equal(result.routes[1].from, 'BCN');
});

test('bundled snapshot includes non-Avios airline on MAD to BCN', () => {
  const result = directRoutes('MAD', 'BCN');
  assert.match(result.asOf, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(result.routes.some((r) => r.carriers.some((c) => c.code === 'VY')));
  assert.equal(new Set(result.routes.map((r) => `${r.from}-${r.to}`)).size, result.routes.length);
});

test('connection pruning preserves direction and unknown coverage', () => {
  assert.equal(directConnectionKnownAbsent('MAD', 'LHR', data), false);
  assert.equal(directConnectionKnownAbsent('BCN', 'LHR', data), true);
  assert.equal(directConnectionKnownAbsent('LHR', 'MAD', data), false, 'no departure coverage means unknown');
  assert.equal(directConnectionKnownAbsent('MAD', 'MAD', data), true);
  assert.deepEqual(pruneDirectSearch(['MAD', 'LCY', 'LHR'], ['YVR']), {
    origins: ['LHR'], destinations: ['YVR'], skippedPairs: 2,
  });

});

test('one-stop routes retain directional airlines per leg and direct options', () => {
    const result = routeConnections('mad', 'lhr', {
      ...data, routes: [...data.routes, { from: 'BCN', to: 'LHR', carriers: [{ code: 'BA', name: 'British Airways' }] }],
    });
    assert.deepEqual(result.routes, [data.routes[2]]);
    assert.equal(result.connections.length, 1);
    assert.equal(result.connections[0].via, 'BCN');
    assert.deepEqual(result.connections[0].legs[0].carriers, data.routes[0].carriers);
    assert.equal(result.connections[0].legs[1].carriers[0].code, 'BA');
    assert.ok(result.connections[0].distanceMiles! > 0);
    assert.deepEqual(routeConnections('LHR', 'MAD', data).connections, []);
    assert.throws(() => routeConnections('MAD', 'MAD', data), /different valid/);
    assert.throws(() => routeConnections('', 'LHR', data), /different valid/);
  });

test('bundled one-stop connections have consistent endpoints and shortest-distance ordering', () => {
    const result = routeConnections('MAD', 'YVR');
    assert.ok(result.connections.length > 0);
    for (const [i, connection] of result.connections.entries()) {
      assert.equal(connection.legs[0].from, 'MAD');
      assert.equal(connection.legs[0].to, connection.via);
      assert.equal(connection.legs[1].from, connection.via);
      assert.equal(connection.legs[1].to, 'YVR');
      if (i) assert.ok(result.connections[i - 1].distanceMiles! <= connection.distanceMiles!);
    }
});

test('detour threshold includes exactly 50% and excludes longer connections', () => {
  assert.equal(withinMaxDetour(100, 75, 75), true);
  assert.equal(withinMaxDetour(100, 75, 75.0001), false);
  assert.throws(() => withinMaxDetour(0, 1, 1), /invalid airport distances/);
  assert.throws(() => withinMaxDetour(100, NaN, 1), /invalid airport distances/);
});

test('same-airline connections keep matching codes on both legs and exclude excessive detours', () => {
  const connections: ConnectingRoute[] = [
    { via: 'LHR', distanceMiles: 0, legs: [
      { from: 'MAD', to: 'LHR', carriers: [{ code: 'BA', name: 'British Airways' }, { code: 'IB', name: 'Iberia' }] },
      { from: 'LHR', to: 'YVR', carriers: [{ code: 'BA', name: 'BA' }, { code: 'AC', name: 'Air Canada' }] },
    ] },
    { via: 'HKG', distanceMiles: 0, legs: [
      { from: 'MAD', to: 'HKG', carriers: [{ code: 'CX', name: 'Cathay Pacific' }] },
      { from: 'HKG', to: 'YVR', carriers: [{ code: 'CX', name: 'Cathay Pacific' }] },
    ] },
  ];
  const result = sameAirlineConnections(connections, 'MAD', 'YVR');
  assert.deepEqual(result.map((route) => route.via), ['LHR']);
  assert.deepEqual(result[0].legs.map((leg) => leg.carriers.map((carrier) => carrier.code)), [['BA'], ['BA']]);
  assert.equal(connections[0].legs[0].carriers.length, 2, 'original routes remain unchanged');
  assert.throws(() => sameAirlineConnections([{ ...connections[0], via: 'XXX' }], 'MAD', 'YVR'), /coordinates unavailable/);
});

test('bundled same-airline connections satisfy the distance and carrier requirements', () => {
  const result = routeConnections('MAD', 'MLE');
  assert.ok(result.connections.some((route) => route.via === 'HKG'));
  assert.ok(!result.sameAirlineConnections.some((route) => route.via === 'HKG'));
  assert.ok(result.sameAirlineConnections.length > 0);
  const from = getAirport('MAD')!, to = getAirport('MLE')!;
  for (const connection of result.sameAirlineConnections) {
    const stop = getAirport(connection.via)!;
    assert.ok(withinMaxDetour(greatCircleMiles(from, to), greatCircleMiles(from, stop), greatCircleMiles(stop, to)));
    assert.ok(connection.legs[0].carriers.length > 0);
    assert.deepEqual(connection.legs[0].carriers.map((c) => c.code), connection.legs[1].carriers.map((c) => c.code));
  }
});
