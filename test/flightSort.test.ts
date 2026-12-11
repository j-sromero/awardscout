import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareFlightRows, compareRoundTripCombos, withSelectedComboTaxes, type ComboSortKey, type ResolvedCombo, type ResultSortKey } from '../web/src/lib/flightSort.ts';
import type { FlightRow, TripSummary } from '../server/search.ts';

const row = (source: string, cabin: FlightRow['cabin'], trips?: [number, number][]): FlightRow => ({
  source, cabin, trips: trips?.map(([durationMin, stops]) => ({ durationMin, stops } as TripSummary)),
} as FlightRow);
const sort = (rows: FlightRow[], key: ResultSortKey, dir: 1 | -1 = 1, directOnly = false) =>
  [...rows].sort((a, b) => compareFlightRows(a, b, key, dir, directOnly));

test('program and cabin sort in both directions', () => {
  const rows = [row('qatar', 'first'), row('alaska', 'business'), row('iberia', 'economy'), row('delta', 'premium')];
  assert.deepEqual(sort(rows, 'program').map((r) => r.source), ['alaska', 'delta', 'iberia', 'qatar']);
  assert.deepEqual(sort(rows, 'program', -1).map((r) => r.source), ['qatar', 'iberia', 'delta', 'alaska']);
  assert.deepEqual(sort(rows, 'cabin').map((r) => r.cabin), ['economy', 'premium', 'business', 'first']);
  assert.deepEqual(sort(rows, 'cabin', -1).map((r) => r.cabin), ['first', 'business', 'premium', 'economy']);
});
test('all seven round-trip data columns sort in both directions', () => {
  const a: ResolvedCombo = { outKey: 'a', retKey: 'a', nights: 10, cabin: 'economy', totalMiles: 50000, totalTaxesUsd: 100, totalValueUsd: 0,
    out: { ...row('alaska', 'economy'), date: '2027-01-01', origin: 'LHR', destination: 'NRT' },
    ret: { ...row('alaska', 'economy'), date: '2027-01-11', origin: 'NRT', destination: 'LHR' } };
  const b: ResolvedCombo = { ...a, outKey: 'b', retKey: 'b', nights: 20, cabin: 'business', totalMiles: 100000, totalTaxesUsd: 200,
    out: { ...a.out, source: 'qatar', date: '2027-02-01' }, ret: { ...a.ret, source: 'qatar', date: '2027-02-21' } };
  for (const key of ['outbound', 'return', 'nights', 'cabin', 'programs', 'total', 'taxes'] satisfies ComboSortKey[]) {
    assert.deepEqual([b, a].sort((x, y) => compareRoundTripCombos(x, y, key, 1)).map((c) => c.outKey), ['a', 'b']);
    assert.deepEqual([a, b].sort((x, y) => compareRoundTripCombos(x, y, key, -1)).map((c) => c.outKey), ['b', 'a']);
  }
  const unknown = { ...a, outKey: 'unknown', out: { ...a.out, liveObservation: { taxesKnown: false } as FlightRow['liveObservation'] } };
  for (const dir of [1, -1] as const) {
    assert.equal([unknown, b].sort((x, y) => compareRoundTripCombos(x, y, 'taxes', dir))[1], unknown);
  }
  const sameProgramPair = { ...a, ret: { ...a.ret, source: 'alaska' } };
  assert.equal(compareRoundTripCombos(a, sameProgramPair, 'programs', 1), 0);
});

test('duration sorts by shortest displayed itinerary, excluding unknowns last in both directions', () => {
  const rows = [
    row('unknown', 'economy'),
    row('long', 'economy', [[800, 0], [600, 1]]),
    row('short', 'economy', [[400, 0]]),
    row('invalid', 'economy', [[0, 0], [NaN, 0]]),
  ];
  assert.deepEqual(sort(rows, 'duration').map((r) => r.source), ['short', 'long', 'unknown', 'invalid']);
  assert.deepEqual(sort(rows, 'duration', -1).map((r) => r.source), ['long', 'short', 'unknown', 'invalid']);
  const direct = [row('connecting', 'economy', [[300, 1]]), row('direct', 'economy', [[500, 0]])];
  assert.deepEqual(sort(direct, 'duration', -1, true).map((r) => r.source), ['direct', 'connecting']);
});

test('selected itinerary taxes affect displayed totals and explicit tax sorting', () => {
  const leg = { ...row('qatar', 'business'), taxesUsd: 0 };
  const a: ResolvedCombo = { outKey: 'a', retKey: 'a', nights: 8, cabin: 'business', totalMiles: 260000,
    totalTaxesUsd: 0, totalValueUsd: 0, out: leg, ret: leg };
  const b = { ...a, outKey: 'b', retKey: 'b' };
  const updated = withSelectedComboTaxes(a, {
    out: { amount: 622.3, currency: 'USD', estimated: true },
    ret: { amount: 457.2, currency: 'USD', estimated: true },
  });
  assert.equal(updated.totalTaxesUsd, 1079.5);
  assert.equal(updated.out.taxesEstimated, true);
  assert.ok(compareRoundTripCombos(updated, b, 'taxes', 1) < 0);
  assert.deepEqual([a, b].sort((x, y) => compareRoundTripCombos(x, y, 'total', 1)).map((c) => c.outKey), ['a', 'b']);
});
