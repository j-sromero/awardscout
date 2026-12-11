import { test } from 'node:test';
import assert from 'node:assert/strict';
import { awardTax, rowTaxesUnknown } from '../web/src/lib/awardTaxes.ts';
import { compareFlightRows, compareRoundTripCombos } from '../web/src/lib/flightSort.ts';
import { purchaseComparison } from '../web/src/lib/cashComparison.ts';
import { DEFAULT_PURCHASE_OFFERS } from '../server/reference/purchaseOffers.ts';
import { filterRows, pairRoundTrips, type FlightRow, type TripSummary } from '../server/search.ts';
import { applyQatarRowTaxes, qatarSummaryTax } from '../server/awardTaxes.ts';
import { withSelectedComboTaxes } from '../web/src/lib/flightSort.ts';
import { FX_TO_USD } from '../server/reference/exchangeRates.ts';

const row = { source: 'qatar', origin: 'LHR', destination: 'MLE', date: '2027-09-01' } as FlightRow;
const trip = { cabin: 'business', miles: 65000, taxes: 0, taxesCurrency: 'USD', departsAt: '2027-09-01T15:35:00',
  stops: 1, connections: ['DOH'], carriers: ['QR'], flightNumbers: ['QR110', 'QR676'] } as TripSummary;

test('Qatar manual estimates require exact qualifying itinerary and never override provided taxes', () => {
  assert.deepEqual(awardTax(row, trip), { amount: 622.3, currency: 'USD', estimated: true, usd: 622.3 });
  assert.deepEqual(awardTax(row, { ...trip, taxes: 527, taxesCurrency: 'GBP' }), { amount: 527 * FX_TO_USD.GBP, currency: 'USD', estimated: false });
  assert.deepEqual(awardTax(row, { ...trip, taxesKnown: true }), { amount: 622.3, currency: 'USD', estimated: true, usd: 622.3 });
  assert.deepEqual(awardTax({ ...row, source: 'british' }, { ...trip, taxesKnown: true }), { amount: 0, currency: 'USD', estimated: false });
  assert.equal(awardTax(row, { ...trip, connections: [] }), undefined);
  assert.equal(awardTax(row, { ...trip, connections: ['AUH'] }), undefined);
  assert.equal(awardTax(row, { ...trip, flightNumbers: ['QR110', 'BA676'] }), undefined);
  assert.equal(awardTax(row, { ...trip, mixedCabinPct: 90 }), undefined);
  assert.equal(awardTax({ ...row, date: '2028-09-01' }, { ...trip, departsAt: '2028-09-01T15:35:00' }), undefined);
  assert.equal(awardTax({ ...row, source: 'british' }, trip), undefined);
  assert.deepEqual(awardTax({ ...row, origin: 'MLE', destination: 'LHR' }, trip), { amount: 457.2, currency: 'USD', estimated: true, usd: 457.2 });
});

test('cash purchase estimates include labeled manual Qatar fees', () => {
  const match = { trip, identical: true, offer: { priceUsd: 3000, airlines: ['Qatar'], segments: [] } };
  const value = purchaseComparison(match, row, DEFAULT_PURCHASE_OFFERS)!;
  assert.equal(value.estimatedTaxes, true);
  assert.equal(value.taxesUsd, 622.3);
  assert.ok(value.totalUsd && value.totalUsd > value.pointsUsd);
});

test('Qatar summary zeros remain unknown and sort after known fees', () => {
  const unknown = { ...row, taxesUsd: 0 };
  const known = { ...row, taxesUsd: 30 };
  assert.equal(rowTaxesUnknown(unknown), true);
  assert.equal(rowTaxesUnknown({ ...unknown, liveObservation: { taxesKnown: true } } as FlightRow), true);
  for (const dir of [1, -1] as const) {
    assert.ok(compareFlightRows(unknown, known, 'taxes', dir, false) > 0);
    const combo = (out: FlightRow) => ({ out, ret: known, totalTaxesUsd: out.taxesUsd + known.taxesUsd } as Parameters<typeof compareRoundTripCombos>[0]);
    assert.ok(compareRoundTripCombos(combo(unknown), combo(known), 'taxes', dir) > 0);
  }
});

test('matching Qatar itinerary fees are used for search filters and round-trip totals', () => {
  const outbound = { ...row, key: 'out', cabin: 'business', miles: 65000, taxes: 0, taxesUsd: 0, valueUsd: 780, trips: [trip] } as FlightRow;
  const backTrip = { ...trip, departsAt: '2027-09-11T10:05:00', flightNumbers: ['QR677', 'QR15'] };
  const back = { ...outbound, key: 'back', origin: 'MLE', destination: 'LHR', date: '2027-09-11', trips: [backTrip] };
  assert.deepEqual(filterRows([{ ...outbound }], { origins: ['LHR'], destinations: ['MLE'], maxTaxes: 600 }, '2027-09-01', '2027-09-01'), []);
  const [out] = filterRows([{ ...outbound }], { origins: ['LHR'], destinations: ['MLE'], maxTaxes: 623 }, '2027-09-01', '2027-09-01');
  const [ret] = filterRows([back], { origins: ['MLE'], destinations: ['LHR'] }, '2027-09-11', '2027-09-11');
  assert.equal(out.taxesUsd, 622.3);
  assert.equal(out.valueUsd, 1402.3);
  assert.equal(out.taxesEstimated, true);
  assert.equal(ret.taxesUsd, 457.2);
  assert.equal(pairRoundTrips([out], [ret], 1, 60)[0].totalTaxesUsd, 1079.5);
});

test('ambiguous and mismatched Qatar itineraries do not assign row fees', () => {
  const candidate = { ...row, miles: 65000, taxesUsd: 0, valueUsd: 780, trips: [trip, { ...trip, connections: ['AUH'] }] } as FlightRow;
  applyQatarRowTaxes(candidate);
  assert.equal(candidate.taxesUsd, 0);
  assert.equal(candidate.taxesEstimated, undefined);
  const direct = { ...candidate, direct: true, trips: [trip] };
  applyQatarRowTaxes(direct, true);
  assert.equal(direct.taxesUsd, 0);
});

test('round-trip summary estimates a saved Qatar route before details are loaded', () => {
  const minified = { ...trip, departsAt: '', connections: [], flightNumbers: [] };
  const out = { ...row, cabin: 'business', miles: 65000, taxesUsd: 0, trips: [minified] } as FlightRow;
  const ret = { ...out, source: 'aeroplan', taxesUsd: 291.74 };
  const combo = { out, ret, totalTaxesUsd: 291.74 } as Parameters<typeof withSelectedComboTaxes>[0];
  const result = withSelectedComboTaxes(combo);
  assert.equal(result.totalTaxesUsd, 914.04);
  assert.equal(result.out.taxesRouteEstimated, true);
  assert.equal(withSelectedComboTaxes(combo, { out: null }).out.liveObservation?.taxesKnown, false);
  assert.equal(qatarSummaryTax({ ...out, trips: [{ ...minified, connections: ['AUH'] }] }), undefined);
  assert.equal(qatarSummaryTax({ ...out, trips: [{ ...minified, carriers: ['BA'] }] }), undefined);
  assert.equal(qatarSummaryTax({ ...out, trips: [{ ...minified, stops: 0 }] }), undefined);
  assert.equal(qatarSummaryTax({ ...out, trips: [{ ...minified, mixedCabinPct: 90 }] }), undefined);
  assert.equal(qatarSummaryTax({ ...out, trips: [] }), undefined);
  assert.equal(qatarSummaryTax({ ...out, date: '2028-09-01' }), undefined);
});

test('direct Malé and Doha estimates apply directionally to economy, business and first', () => {
  for (const [origin, destination, values] of [
    ['MLE', 'DOH', { economy: 162.05, business: 362.05, first: 362.05 }],
    ['DOH', 'MLE', { economy: 99, business: 159, first: 159 }],
  ] as const) {
    for (const cabin of ['economy', 'business', 'first'] as const) {
      const direct = { ...trip, cabin, stops: 0, connections: [], flightNumbers: ['QR675'] };
      const directRow = { ...row, origin, destination, cabin, miles: direct.miles, taxesUsd: 0, trips: [direct] };
      const expected = { amount: values[cabin], currency: 'USD', estimated: true, usd: values[cabin] };
      assert.deepEqual(awardTax(directRow, direct), expected);
      assert.deepEqual(qatarSummaryTax(directRow), expected);
      const priced = { ...directRow, valueUsd: 780 };
      applyQatarRowTaxes(priced);
      assert.equal(priced.taxesUsd, values[cabin]);
      assert.equal(priced.taxesEstimated, true);
    }
  }
  assert.equal(awardTax(row, { ...trip, cabin: 'first' }), undefined);
  assert.equal(qatarSummaryTax({ ...row, cabin: 'first', miles: trip.miles, taxesUsd: 0, trips: [{ ...trip, cabin: 'first' }] }), undefined);
  assert.equal(awardTax({ ...row, origin: 'DOH', destination: 'MLE' }, { ...trip, stops: 1 }), undefined);
});
