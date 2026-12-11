import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pairHubAlternatives, searchHubAlternatives } from '../server/hubAlternatives.ts';
import type { FlightQuery, FlightRow, TripSummary } from '../server/search.ts';
import type { RawAvailability, RawTrip } from '../server/seatsClient.ts';
import { json, mockFetch } from './helpers.ts';
import { setQatarFeesRunner } from '../server/qatarFees.ts';

const now = Date.now();
const updatedAt = new Date(now).toISOString();
const query: FlightQuery = {
  origins: ['PEK'], destinations: ['MAD'], startDate: '2099-05-21', endDate: '2099-05-21',
  cabins: ['business'], sources: ['flyingblue'], minSeats: 3,
};
const trip: TripSummary = {
  id: 'out', departsAt: '2099-05-21T23:05:00Z', arrivesAt: '2099-05-22T06:00:00Z',
  durationMin: 775, stops: 0, connections: [], flightNumbers: ['AF201'], carriers: ['AF'],
  aircraft: ['Boeing 777-300ER'], fareClasses: ['J'], miles: 348500, taxes: 100, taxesCurrency: 'EUR',
  seats: 4, cabin: 'business',
};
function row(origin: string, destination: string, t: TripSummary): FlightRow {
  return {
    key: t.id, availabilityId: t.id, date: t.departsAt.slice(0, 10), origin, destination,
    originRegion: '', destinationRegion: '', distance: 1000, source: 'flyingblue',
    cabin: t.cabin, miles: 1, taxes: 1, taxesCurrency: 'USD', taxesUsd: 1, seats: 9, seatsKnown: true,
    airlines: ['AF'], direct: true, updatedAt, ageHours: 0, valueUsd: 1, trips: [t],
  };
}
const first = row('PEK', 'CDG', trip);
const onwardTrip: TripSummary = {
  ...trip, id: 'onward', departsAt: '2099-05-22T10:00:00Z', arrivesAt: '2099-05-22T12:00:00Z',
  durationMin: 120, flightNumbers: ['AF1000'], miles: 20000, taxes: 20, taxesCurrency: 'USD', seats: 5,
};
const onward = row('CDG', 'MAD', onwardTrip);
const pair = (a = first, b = onward, q = query) => pairHubAlternatives([a], [b], q, 'flyingblue', now);

test('Iberia Madrid and British Airways Heathrow hubs pair separate awards', () => {
  for (const [program, hub] of [['iberia', 'MAD'], ['british', 'LHR']]) {
    const a = { ...first, source: program, destination: hub };
    const b = { ...onward, source: program, origin: hub, destination: 'JFK' };
    const result = pairHubAlternatives([a], [b], { ...query, destinations: ['JFK'], sources: [program] }, program, now);
    assert.equal(result.total, 1, program);
    assert.equal(result.alternatives[0].hub, hub);
    assert.equal(result.alternatives[0].program, program);
    assert.equal(result.alternatives[0].layoverMin, 240);
  }
});

test('pairs next-day direct awards using actual itinerary prices, seats, taxes and hub-local connection times', () => {
  const result = pair();
  assert.equal(result.total, 1);
  const a = result.alternatives[0];
  assert.equal(a.miles, 368500);
  assert.equal(a.taxesUsd, 128);
  assert.equal(a.seats, 4);
  assert.equal(a.layoverMin, 240);
  assert.equal(a.durationMin, 1135);
  assert.equal(a.legs[1].trip.departsAt.slice(0, 10), '2099-05-22');
  assert.equal(first.miles, 1);
});

test('does not combine incompatible airports, cabins, programs, seats or unusable data', () => {
  const changes: Partial<FlightRow>[] = [
    { origin: 'ORY' }, { source: 'american' }, { trips: undefined },
    { updatedAt: new Date(now - 121 * 3600_000).toISOString() },
    ...[
      { cabin: 'economy' as const }, { seats: 2 }, { seats: 0 }, { stops: 1 }, { miles: 0 },
      { durationMin: 0 },
      { departsAt: '2099-05-21T10:00:00Z' }, { departsAt: '2099-05-22T09:59:00Z' },
      { departsAt: '2099-05-23T06:01:00Z' }, { departsAt: 'invalid' }, { mixedCabinPct: 1 },
    ].map((change) => ({ trips: [{ ...onwardTrip, ...change }] })),
  ];
  for (const change of changes) assert.equal(pair(first, { ...onward, ...change }).total, 0, JSON.stringify(change));
  assert.equal(pair({ ...first, trips: [{ ...trip, seats: 2 }] }).total, 0, 'summary seats must not override trip seats');
  assert.equal(pair(first, { ...onward, trips: [{ ...onwardTrip, departsAt: '2099-05-23T06:00:00Z' }] }).total, 1, '24h boundary');
});

test('unknown taxes do not hide pairs or masquerade as zero, even with a tax limit', () => {
  for (const change of [{ taxes: 0 }, { taxesKnown: false }, { taxesCurrency: 'XYZ' }]) {
    const result = pair(first, { ...onward, trips: [{ ...onwardTrip, ...change }] }, { ...query, maxTaxes: 1 });
    assert.equal(result.total, 1);
    assert.equal(result.alternatives[0].taxesUsd, undefined);
  }
  const zero = pair(first, { ...onward, trips: [{ ...onwardTrip, taxes: 0, taxesKnown: true }] });
  assert.equal(zero.alternatives[0].taxesUsd, 108);
});

test('combined budgets, stops, duration, first departure hours, weekdays and aircraft filters apply', () => {
  const rejecting: Partial<FlightQuery>[] = [
    { maxMiles: 368499 }, { maxTaxes: 127 }, { maxStops: 0 }, { maxDurationHours: 18 },
    { departBefore: 20 }, { weekdays: [(new Date('2099-05-21T00:00:00Z').getUTCDay() + 1) % 7] },
    { aircraft: ['A350'] },
  ];
  for (const change of rejecting) assert.equal(pair(first, onward, { ...query, ...change }).total, 0, JSON.stringify(change));
  assert.equal(pair(first, onward, { ...query, maxMiles: 368500, maxTaxes: 128, maxDurationHours: 19, maxStops: 1, departAfter: 22 }).total, 1);
});

test('DST transitions use elapsed time and ambiguous or nonexistent hub clocks are not paired', () => {
  const springQuery = { ...query, startDate: '2027-03-27', endDate: '2027-03-27' };
  const a = { ...first, trips: [{ ...trip, departsAt: '2027-03-27T18:00:00Z', arrivesAt: '2027-03-28T00:30:00Z' }] };
  const b = { ...onward, trips: [{ ...onwardTrip, departsAt: '2027-03-28T05:30:00Z' }] };
  assert.equal(pair(a, b, springQuery).alternatives[0].layoverMin, 240);
  assert.equal(pair(a, { ...b, trips: [{ ...onwardTrip, departsAt: '2027-03-28T02:30:00Z' }] }, springQuery).total, 0);
  const fallQuery = { ...query, startDate: '2027-10-30', endDate: '2027-10-30' };
  assert.equal(pair({ ...first, trips: [{ ...trip, departsAt: '2027-10-30T18:00:00Z', arrivesAt: '2027-10-31T02:30:00Z' }] },
    { ...onward, trips: [{ ...onwardTrip, departsAt: '2027-10-31T08:30:00Z' }] }, fallQuery).total, 0);
});

test('deduplicates pairs and caps the cheapest alternatives without hiding the total', () => {
  const out = { ...first, trips: [trip, trip] };
  const back = { ...onward, trips: Array.from({ length: 60 }, (_, i) => ({ ...onwardTrip, id: `back${i}`, miles: 20000 + i * 1000 })).reverse() };
  const result = pair(out, back);
  assert.equal(result.total, 60);
  assert.equal(result.alternatives.length, 50);
  assert.equal(result.alternatives[0].miles, 368500);
  assert.equal(result.alternatives[49].miles, 417500);
});

function raw(r: FlightRow): RawAvailability {
  return {
    ID: r.availabilityId, RouteID: r.availabilityId, Date: r.date, Source: r.source, UpdatedAt: r.updatedAt, CreatedAt: r.updatedAt,
    Route: { ID: r.availabilityId, OriginAirport: r.origin, DestinationAirport: r.destination, OriginRegion: '', DestinationRegion: '', Distance: 1000, Source: r.source },
    JAvailableRaw: true, JMileageCostRaw: 1, JRemainingSeatsRaw: 9, JAirlinesRaw: 'AF',
    AvailabilityTrips: r.trips?.map((t): RawTrip => ({
      ID: t.id, AvailabilityID: r.availabilityId, TotalDuration: t.durationMin, Stops: t.stops, Carriers: t.carriers.join(','),
      RemainingSeats: t.seats, MileageCost: t.miles, TotalTaxes: t.taxes * 100, TaxesCurrency: t.taxesCurrency,
      FlightNumbers: t.flightNumbers.join(','), DepartsAt: t.departsAt, ArrivesAt: t.arrivesAt, Cabin: t.cabin, Source: r.source, UpdatedAt: r.updatedAt,
    })),
  };
}

test('endpoint requests raw direct-leg data including onward rollover, with no MCP calls', async (t) => {
  const calls = mockFetch((url) => {
    assert.ok(url.pathname.endsWith('/search'));
    assert.equal(url.searchParams.get('include_filtered'), 'true');
    assert.equal(url.searchParams.get('include_trips'), 'true');
    assert.equal(url.searchParams.get('only_direct_flights'), 'true');
    const outbound = url.searchParams.get('origin_airport') === 'PEK';
    assert.equal(url.searchParams.get('end_date'), outbound ? '2099-05-21' : '2099-05-24');
    return json({ data: [raw(outbound ? first : onward)], hasMore: !outbound, cursor: 1 });
  });
  t.after(() => { globalThis.fetch = async () => { throw new Error('Unmocked network call'); }; });
  const result = await searchHubAlternatives({ query: { ...query, force: true }, program: 'flyingblue' });
  assert.equal(calls.length, 2);
  assert.equal(result.calls, 2);
  assert.equal(result.incomplete, true);
  assert.equal(result.alternatives[0].miles, 368500);
  assert.equal((await searchHubAlternatives({ query, program: 'flyingblue' })).calls, 0);
  assert.equal(calls.length, 2);
  assert.equal((await searchHubAlternatives({ query: { ...query, force: true }, program: 'flyingblue' })).calls, 2);
  assert.equal(calls.length, 4);
});

test('Qatar hub search estimates qualifying direct legs and preserves unknown taxes on lookup failure', async (t) => {
    const departure = '2027-05-25';
    const inbound = { ...row('PKX', 'DOH', {
      ...trip, departsAt: `${departure}T01:45:00Z`, arrivesAt: `${departure}T05:40:00Z`,
      flightNumbers: ['QR893'], carriers: ['QR'], miles: 100000, seats: 9, taxes: 0,
    }), source: 'qatar', date: departure };
    const onwardQatar = { ...row('DOH', 'MAD', {
      ...onwardTrip, departsAt: `${departure}T15:15:00Z`, arrivesAt: `${departure}T21:25:00Z`,
      flightNumbers: ['QR151'], carriers: ['QR'], miles: 43000, seats: 2, taxes: 0,
    }), source: 'qatar', date: departure };
    const q = { ...query, origins: ['PKX'], destinations: ['MAD'], startDate: departure, endDate: departure,
      sources: ['qatar'], minSeats: 2, force: true };
    mockFetch((url) => json({ data: [raw(url.searchParams.get('origin_airport') === 'PKX' ? inbound : onwardQatar)], hasMore: false }));
    t.after(() => { setQatarFeesRunner(null); globalThis.fetch = async () => { throw new Error('Unmocked network call'); }; });
    const lookups: string[] = [];
    setQatarFeesRunner(async (origin, destination) => {
      const routing = `${origin}-${destination}`;
      lookups.push(routing);
      if (origin === 'DOH') throw new Error('checker unavailable');
      return { fees: [{ routing, cabin: 'business', amount: 72, currency: 'USD', carrier: 'QR', stops: 0, legCarriers: 'QR' }] };
    });
    const partial = await searchHubAlternatives({ query: q, program: 'qatar' });
    assert.deepEqual(lookups, ['PKX-DOH', 'DOH-MAD']);
    assert.equal(partial.total, 1);
    assert.equal(partial.alternatives[0].legs[0].tax?.amount, 72);
    assert.equal(partial.alternatives[0].taxesUsd, undefined);
    assert.match(partial.feeErrors![0].message, /checker unavailable/);
    setQatarFeesRunner(async (origin, destination) => ({ fees: [{
      routing: `${origin}-${destination}`, cabin: 'business', amount: 40, currency: 'USD', carrier: 'QR', stops: 0, legCarriers: 'QR',
    }] }));
    const result = await searchHubAlternatives({ query: q, program: 'qatar' });
    assert.equal(result.alternatives[0].taxesUsd, 112);
    assert.equal(result.alternatives[0].taxesEstimated, true);
    assert.equal((await searchHubAlternatives({ query: { ...q, maxTaxes: 100 }, program: 'qatar' })).total, 0);
});

test('summary-only prices are not paired and upstream errors remain explicit', async (t) => {
  const savedFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = savedFetch; });
  mockFetch((url) => json({
    data: [{ ...raw(url.searchParams.get('origin_airport') === 'PEK' ? first : onward), AvailabilityTrips: null }],
    hasMore: false, cursor: 1,
  }));
  const result = await searchHubAlternatives({ query: { ...query, force: true }, program: 'flyingblue' });
  assert.equal(result.total, 0);
  assert.equal(result.skippedTrips, 2);
  mockFetch(() => new Response(JSON.stringify({ code: 'user_rate_limit_exceeded', message: 'Quota exhausted' }), { status: 429 }));
  await assert.rejects(searchHubAlternatives({ query: { ...query, force: true }, program: 'flyingblue' }), { status: 429 });
});

test('invalid or disallowed requests fail before any quota-consuming request', async () => {
  const changes = [
    { directOnly: true }, { maxStops: 0 }, { roundTrip: {} }, { sources: ['united'] }, { excludeSources: ['flyingblue'] },
    { startDate: '2099-02-30' }, { endDate: '2099-05-28' }, { minSeats: 0 }, { maxDataAgeHours: 0 }, { mixedCabinPct: 101 },
    { origins: ['PEK', 'PKX', 'HKG', 'SIN', 'NRT'] },
  ];
  for (const change of changes) await assert.rejects(searchHubAlternatives({ query: { ...query, ...change }, program: 'flyingblue' }), { status: 400 });
  await assert.rejects(searchHubAlternatives(null), { status: 400 });
  await assert.rejects(searchHubAlternatives({ query, program: 'unsupported' }), { status: 400 });
});
