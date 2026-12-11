import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAJOR_HUBS, matchesAirportSize } from '../web/src/lib/airportSize.ts';
import { getAirport } from '../server/airports.ts';

test('airport size filter uses OurAirports thresholds without inventing unknown sizes', () => {
  assert.equal(matchesAirportSize(1, 'all'), true);
  assert.equal(matchesAirportSize(undefined, 'all'), true);
  assert.equal(matchesAirportSize(1, 'medium'), false);
  assert.equal(matchesAirportSize(2, 'medium'), true);
  assert.equal(matchesAirportSize(2, 'large'), false);
  assert.equal(matchesAirportSize(3, 'large'), true);
  assert.equal(matchesAirportSize(undefined, 'large'), false);
  assert.equal(matchesAirportSize(getAirport('SYX')?.rank, 'large'), true);
  assert.equal(matchesAirportSize(getAirport('LCY')?.rank, 'large'), false);
});

test('curated hubs are known airports and exclude SYX despite its large classification', () => {
  for (const code of MAJOR_HUBS) assert.ok(getAirport(code), code);
  for (const code of ['HKG', 'LHR', 'MAD', 'BKK', 'SIN']) assert.equal(matchesAirportSize(getAirport(code)?.rank, 'hubs', code), true, code);
  assert.equal(matchesAirportSize(getAirport('SYX')?.rank, 'hubs', 'SYX'), false);
  assert.equal(matchesAirportSize(3, 'hubs'), false);
});
