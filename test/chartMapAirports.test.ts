import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIRPORTS } from '../server/airports.ts';
import { chartMapAirports } from '../web/src/lib/chartMapAirports.ts';

test('all airport mode includes airports outside the chart network', () => {
  const result = chartMapAirports(AIRPORTS, 'all', new Set());
  assert.equal(result.length, AIRPORTS.length);
  assert.ok(result.some((airport) => airport.iata === 'CFN'));
});

test('airport filter retains selected anchors and rejects invalid coordinates', () => {
  const airports = [
    { iata: 'AAA', rank: 1, lat: 10, lon: 20 },
    { iata: 'BBB', rank: 1, lat: 10, lon: 20 },
    { iata: 'CCC', rank: 3, lat: 10, lon: 20 },
    { iata: 'DDD', rank: 3, lat: NaN, lon: 20 },
  ];
  assert.deepEqual(chartMapAirports(airports, 'large', new Set(['AAA'])).map((a) => a.iata), ['AAA', 'CCC']);
});
