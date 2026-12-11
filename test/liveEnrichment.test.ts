import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLiveResult, enrichLiveSearch, type LiveFilterDiagnostics } from '../server/liveEnrichment.ts';
import { summarize, type FlightQuery, type FlightSearchResult } from '../server/search.ts';
import type { SeatsLiveFlight, SeatsLiveResult } from '../server/seatsLiveSearchTypes.ts';
import { liveSearchPlan, mergeLiveRows, liveEnrichmentRestriction } from '../web/src/lib/liveEnrichment.ts';

const query: FlightQuery = {
  origins: ['BJS'], destinations: ['MAD'], startDate: '2099-05-27', endDate: '2099-05-27',
  cabins: ['business'], minSeats: 2,
};
const flight: SeatsLiveFlight = {
  origin: 'PEK', destination: 'MAD', cabin: 'business', departs_at: '2099-05-27 00:30', arrives_at: '2099-05-27 23:00',
  stops: 1, flights: 'MS956 MS753', miles_price: 140000, mileage_program: 'united',
  operating_carriers: ['MS'], duration_minutes: 900, minutes_old: 12, remaining_seats: 2, taxes: '€42.50 EUR',
};
const result: SeatsLiveResult = {
  origin: 'PEK', destination: 'MAD', date: query.startDate!, program: 'united', live: true, trip_count: 1, flights: [flight],
};
function searchResult(): FlightSearchResult {
  return {
    query, resolved: {
      origins: [{ input: 'BJS', place: null, codes: ['PEK', 'PKX', 'PEK'] }],
      destinations: [{ input: 'MAD', place: null, codes: ['MAD'] }],
      startDate: '2099-05-27', endDate: '2099-05-29',
    },
    rows: [], totalRows: 0, summary: summarize([]),
    meta: { calls: 1, cached: 0, pages: 1, hasMore: false, fetchedAt: 0, tookMs: 1, warnings: [], staleResults: 0 },
  };
}

test('plan counts distinct resolved airports × days × supported programs, with no quota calls', () => {
  const plan = liveSearchPlan(searchResult(), ['united', 'american']);
  assert.equal(plan.length, 12);
  assert.deepEqual(plan[0], {
    origin: 'PEK', destination: 'MAD', date: '2099-05-27', program: 'united', minSeats: 2,
    maxStops: undefined, minCabinPct: undefined,
  });
});

test('plan respects selected/excluded programs, weekdays and nonstop parameters', () => {
  const search = searchResult();
  search.query = { ...query, sources: ['united', 'american', 'iberia'], excludeSources: ['american'], weekdays: [new Date('2099-05-27T00:00:00Z').getUTCDay()], directOnly: true, mixedCabinPct: 90 };
  const plan = liveSearchPlan(search, ['united', 'american']);
  assert.equal(plan.length, 2);
  assert.ok(plan.every((target) => target.program === 'united' && target.maxStops === 0 && target.minCabinPct === 90));
  assert.deepEqual(liveSearchPlan(search, []), []);
});

test('invalid or unbounded date plans fail explicitly', () => {
  const search = searchResult();
  search.resolved.endDate = '2100-05-27';
  assert.throws(() => liveSearchPlan(search, ['united']), /60 days/);
});

test('explicit search refresh also bypasses cached live enrichment', () => {
  const search = searchResult();
  search.query = { ...query, force: true };
  assert.ok(liveSearchPlan(search, ['united']).every((target) => target.force === true));
});

test('normalizer preserves price, cabin taxes, seats, observation age and embedded itinerary', () => {
  const now = Date.parse('2099-05-01T10:00:00Z');
  const [row] = normalizeLiveResult(result, query, now);
  assert.equal(row.miles, 140000);
  assert.equal(row.taxes, 42.5);
  assert.equal(row.taxesCurrency, 'EUR');
  assert.ok(Math.abs(row.taxesUsd - 45.9) < 1e-10);
  assert.equal(row.seats, 2);
  assert.equal(row.ageHours, 0.2);
  assert.equal(row.updatedAt, '2099-05-01T09:48:00.000Z');
  assert.equal(row.liveObservation?.taxesKnown, true);
  assert.equal(row.trips?.[0].departsAt, '2099-05-27T00:30');
  assert.match(row.availabilityId, /^live:/);
});

test('filters apply before picking the cheapest itinerary in each cabin', () => {
  const multi: SeatsLiveResult = { ...result, flights: [
    { ...flight, miles_price: 100000, duration_minutes: 1500 },
    flight,
    { ...flight, miles_price: 145000, taxes: 'USD 30', remaining_seats: 3 },
    { ...flight, cabin: 'economy', miles_price: 30000 },
  ] };
  const rows = normalizeLiveResult(multi, { ...query, maxDurationHours: 20 });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].miles, 140000);
  assert.equal(rows[0].trips?.length, 2);
  assert.equal(rows[0].taxesCurrency, 'EUR');
  assert.deepEqual(normalizeLiveResult(result, { ...query, directOnly: true }), []);
  assert.deepEqual(normalizeLiveResult(result, { ...query, maxTaxes: 40 }), []);
  assert.deepEqual(normalizeLiveResult(result, { ...query, maxMiles: 100000 }), []);
  assert.deepEqual(normalizeLiveResult(result, { ...query, minSeats: 3 }), []);
  assert.deepEqual(normalizeLiveResult(result, { ...query, maxDataAgeHours: 0.1 }), []);
});

test('unknown taxes stay explicitly unknown and cannot pass a tax cap', () => {
  const unknown = { ...result, flights: [{ ...flight, taxes: undefined }] };
  const [row] = normalizeLiveResult(unknown, query);
  assert.equal(row.liveObservation?.taxesKnown, false);
  assert.equal(row.trips?.[0].taxesKnown, false);
  assert.deepEqual(normalizeLiveResult(unknown, { ...query, maxTaxes: 300 }), []);
  const unsupportedCurrency = { ...result, flights: [{ ...flight, taxes: 'XYZ 50' }] };
  assert.equal(normalizeLiveResult(unsupportedCurrency, query)[0].liveObservation?.taxesKnown, false);
});

test('diagnostics count returned cabins and the actual first failing filter without changing results', () => {
  const cases: { change: Partial<FlightQuery>; flight?: Partial<SeatsLiveFlight>; reason: keyof LiveFilterDiagnostics['rejected'] }[] = [
    { change: { cabins: ['premium', 'first'] }, reason: 'cabin' },
    { change: { minSeats: 3 }, reason: 'seats' },
    { change: { maxMiles: 100000 }, reason: 'miles' },
    { change: { maxTaxes: 40 }, reason: 'taxes' },
    { change: { maxTaxes: 100 }, flight: { taxes: undefined }, reason: 'unknownTaxes' },
    { change: { maxDataAgeHours: 0.1 }, reason: 'age' },
    { change: { directOnly: true }, reason: 'nonstop' },
    { change: { maxStops: 0 }, reason: 'stops' },
    { change: { maxDurationHours: 10 }, reason: 'duration' },
    { change: { departAfter: 6 }, reason: 'departure' },
    { change: { carriers: ['AF'] }, reason: 'carrier' },
    { change: { sources: ['american'] }, reason: 'program' },
    { change: { endDate: '2099-05-26' }, reason: 'date' },
    { change: { weekdays: [(new Date(`${result.date}T00:00:00Z`).getUTCDay() + 1) % 7] }, reason: 'weekday' },
  ];
  for (const entry of cases) {
    const diagnostics: LiveFilterDiagnostics = { cabins: {}, rejected: {} };
    const input = { ...result, flights: [{ ...flight, ...entry.flight }] };
    const q = { ...query, ...entry.change };
    assert.deepEqual(normalizeLiveResult(input, q, Date.now(), diagnostics), normalizeLiveResult(input, q));
    assert.deepEqual(diagnostics, { cabins: { business: 1 }, rejected: { [entry.reason]: 1 } }, entry.reason);
  }
  const diagnostics: LiveFilterDiagnostics = { cabins: {}, rejected: {} };
  normalizeLiveResult({ ...result, flights: Array.from({ length: 5 }, () => ({ ...flight, cabin: 'economy' })) }, query, Date.now(), diagnostics);
  assert.deepEqual(diagnostics, { cabins: { economy: 5 }, rejected: { cabin: 5 } });
});

test('mismatched live itinerary fails explicitly rather than adding a wrong route', () => {
  assert.throws(() => normalizeLiveResult({ ...result, flights: [{ ...flight, origin: 'JFK' }] }, query), /does not match/);
});

test('merging is idempotent, keeps other cabins/programs and never erases on empty responses', () => {
  const [live] = normalizeLiveResult(result, query);
  const cached = { ...live, key: 'cached', availabilityId: 'cached', liveObservation: undefined, updatedAt: '2000-01-01T00:00:00Z' };
  const other = { ...cached, cabin: 'economy' as const };
  const merged = mergeLiveRows([cached, other], [live]);
  assert.deepEqual(merged, [live, other]);
  assert.deepEqual(mergeLiveRows(merged, [live]), merged);
  assert.deepEqual(mergeLiveRows(merged, []), merged);
  assert.deepEqual(mergeLiveRows([live], [cached]), [live]);
});

test('unsupported bulk modes are explicitly gated before a quota-consuming call', async () => {
  assert.equal(liveEnrichmentRestriction({ ...query, roundTrip: {} }), 'roundTrip');
  assert.equal(liveEnrichmentRestriction({ ...query, aircraft: ['A350'] }), 'aircraft');
  assert.equal(liveEnrichmentRestriction(query), null);
  await assert.rejects(enrichLiveSearch({ query: { ...query, roundTrip: {} }, target: {} }), /one-way query/);
});
