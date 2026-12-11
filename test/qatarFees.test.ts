import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchQatarFees, parseQatarFees, setQatarFeesRunner } from '../server/qatarFees.ts';
import { awardTax, needsQatarFee } from '../server/awardTaxes.ts';
import { kvGet } from '../server/db.ts';
import type { TripSummary } from '../server/search.ts';
import { purchaseComparison } from '../web/src/lib/cashComparison.ts';
import { DEFAULT_PURCHASE_OFFERS } from '../server/reference/purchaseOffers.ts';
import type { FlightRow } from '../server/search.ts';

const fee = { routing: 'MAD-DOH-HKG', cabin: 'business', amount: 245.7, currency: 'USD',
  carrier: 'QR', legCarriers: 'QR+QR', stops: 1 };
const economyFee = { ...fee, cabin: 'economy', amount: 155.7 };
const row = { source: 'qatar', origin: 'MAD', destination: 'HKG', date: '2027-01-14' };
const trip = { id: 'qr', cabin: 'business', miles: 150000, taxes: 0, taxesCurrency: 'USD', taxesKnown: false,
  departsAt: '2027-01-14T15:20:00', stops: 1, connections: ['DOH'], carriers: ['QR'],
  flightNumbers: ['QR150', 'QR816'] } as TripSummary;

test('checker parser preserves exact fee and rejects invalid routes, carriers, cabins and amounts', () => {
  const result = parseQatarFees({ fees: [fee] }, 'MAD', 'HKG');
  assert.equal(result.fees[0].amount, 245.7);
  assert.equal(result.fees[0].travelYear, 2027);
  for (const change of [
    { routing: 'HKG-DOH-MAD' }, { routing: 'MAD-AUH-HKG' }, { cabin: 'premium' },
    { amount: 0 }, { amount: -1 }, { amount: '245.7' }, { amount: Infinity },
    { currency: 'EUR' }, { carrier: 'BA' }, { legCarriers: 'QR+BA' }, { stops: 0 },
  ]) assert.throws(() => parseQatarFees({ fees: [{ ...fee, ...change }] }, 'MAD', 'HKG'));
  assert.throws(() => parseQatarFees({ fees: [fee, fee] }, 'MAD', 'HKG'));
  assert.throws(() => parseQatarFees({}, 'MAD', 'HKG'));
  assert.deepEqual(parseQatarFees({ fees: [] }, 'MAD', 'HKG').fees, []);
});

test('on-demand fees replace unknown taxes only on matching Qatar itineraries', () => {
  assert.equal(needsQatarFee(row, trip), true);
  const enriched = { ...trip, qatarFee: parseQatarFees({ fees: [fee] }, 'MAD', 'HKG').fees[0] };
  assert.deepEqual(awardTax(row, enriched), { amount: 245.7, currency: 'USD', estimated: true, usd: 245.7 });
  assert.equal(needsQatarFee(row, enriched), false);
  assert.equal(needsQatarFee({ ...row, source: 'aeroplan' }, trip), false);
  assert.equal(needsQatarFee({ ...row, date: '2026-12-09' }, { ...trip, departsAt: '2026-12-09T15:20:00' }), true);
  assert.deepEqual(awardTax({ ...row, date: '2026-12-09' }, { ...enriched, departsAt: '2026-12-09T15:20:00' }), { amount: 245.7, currency: 'USD', estimated: true, usd: 245.7 });
  assert.equal(needsQatarFee({ ...row, date: '2028-01-14' }, { ...trip, departsAt: '2028-01-14T15:20:00' }), false);
  assert.equal(needsQatarFee(row, { ...trip, mixedCabinPct: 90 }), false);
  assert.equal(needsQatarFee(row, { ...trip, flightNumbers: ['QR150', 'BA816'] }), false);
  assert.equal(needsQatarFee(row, { ...trip, connections: [] }), false);
  assert.equal(needsQatarFee(row, { ...trip, taxes: 100 }), false);
  assert.equal(awardTax(row, { ...enriched, taxes: 100, taxesKnown: true })?.estimated, false);
  assert.equal(awardTax(row, { ...enriched, qatarFee: { ...enriched.qatarFee, routing: 'HKG-DOH-MAD' } }), undefined);
  assert.equal(awardTax(row, { ...enriched, cabin: 'first' }), undefined);
  assert.equal(needsQatarFee({ ...row, origin: 'LHR', destination: 'MLE', date: '2027-01-14' }, trip), false,
    'existing manual fees avoid network lookups');
  const comparison = purchaseComparison({ trip: enriched, identical: true,
    offer: { priceUsd: 4000, airlines: ['Qatar'], segments: [] } }, row as FlightRow, DEFAULT_PURCHASE_OFFERS)!;
  assert.equal(comparison.taxesUsd, 245.7);
  assert.equal(comparison.estimatedTaxes, true);
});

test('fee lookups deduplicate concurrent calls and persist successful estimates', async () => {
  let calls = 0;
  setQatarFeesRunner(async (origin, destination) => {
    calls++;
    assert.equal(origin, 'MAD');
    assert.equal(destination, 'HKG');
    return { fees: [economyFee, fee] };
  });
  try {
    const [a, b] = await Promise.all([fetchQatarFees('MAD', 'HKG'), fetchQatarFees('MAD', 'HKG')]);
    assert.deepEqual(a, b);
    assert.equal(calls, 1);
    assert.deepEqual(await fetchQatarFees('MAD', 'HKG'), a);
    assert.equal(calls, 1);
    assert.deepEqual(kvGet('qatar-fees:v1:2027:MAD:HKG', null), a);
    assert.deepEqual(a.fees.map(({ cabin, amount }) => ({ cabin, amount })), [
      { cabin: 'economy', amount: 155.7 }, { cabin: 'business', amount: 245.7 },
    ]);
    assert.throws(() => fetchQatarFees('MAD', 'MAD'), /different valid/);
    assert.throws(() => fetchQatarFees('../', 'HKG'), /different valid/);
  } finally { setQatarFeesRunner(null); }
});

test('unavailable routes remain unknown; failures are not persisted and can be retried', async () => {
  let calls = 0;
  setQatarFeesRunner(async () => { calls++; return { fees: [] }; });
  try {
    assert.deepEqual((await fetchQatarFees('MAD', 'NRT')).fees, []);
    assert.deepEqual((await fetchQatarFees('MAD', 'NRT')).fees, []);
    assert.equal(calls, 1);
    assert.equal(kvGet('qatar-fees:v1:2027:MAD:NRT', null), null);
    setQatarFeesRunner(async () => { throw new Error('Qatar fee checker returned HTTP 503.'); });
    await assert.rejects(fetchQatarFees('MAD', 'SIN'), /HTTP 503/);
    assert.equal(kvGet('qatar-fees:v1:2027:MAD:SIN', null), null);
    setQatarFeesRunner(async () => ({ fees: [{ ...fee, routing: 'MAD-DOH-SIN' }] }));
    assert.equal((await fetchQatarFees('MAD', 'SIN')).fees[0].amount, 245.7);
  } finally { setQatarFeesRunner(null); }
});
