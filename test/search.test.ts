import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { searchFlights, explore, pairRoundTrips, normalizeAvailability, filterFreshAvailability, MAX_AVAILABILITY_AGE_MS, recordSearch, historyKey, normalizeHotelResult, type FlightRow } from '../server/search.ts';
import { getSettings } from '../server/settings.ts';
import { cacheClear, db } from '../server/db.ts';
import { fixture, json, mockFetch, seatsRoute } from './helpers.ts';

const MAR = { startDate: '2027-03-01', endDate: '2027-03-31' };
beforeEach(() => cacheClear());

test('browse fetches exactly one bulk page and resumes its cursor without losing cabin rows', async () => {
  const sample = fixture<{ data: any[] }>('search-mad-tyo.json').data.find((a) => a.JAvailable)!;
  const calls = mockFetch((url) => {
    if (!url.pathname.endsWith('/availability')) return undefined;
    const second = url.searchParams.get('cursor') === '123';
    return json({
      data: Array.from({ length: second ? 1 : 810 }, (_, i) => ({
        ...sample, ID: `${second ? 'next' : 'first'}-${i}`, Source: 'aeroplan',
        Date: '2027-03-11', UpdatedAt: new Date().toISOString(),
      })),
      hasMore: !second, cursor: second ? 456 : 123,
    });
  });
  const query = { sources: ['aeroplan'], ...MAR, browse: true, maxPages: 6 };
  const first = await explore(query);
  assert.equal(calls.length, 1);
  assert.equal(first.meta.calls, 1);
  assert.equal(first.rows.length, first.totalRows);
  assert.ok(first.rows.length > 800);
  assert.deepEqual(first.meta.next, { cursor: 123, skip: 810 });
  const second = await explore({ ...query, page: first.meta.next });
  assert.equal(calls.length, 2);
  assert.equal(new URL(calls[1].url).searchParams.get('skip'), '810');
  assert.equal(second.meta.hasMore, false);
  assert.equal(second.meta.next, undefined);
  await explore(query);
  assert.equal(calls.length, 2, 'reloading the first page reuses its cached response');
});

test('browse can exclude a destination region without restricting the upstream page to that region', async () => {
  const sample = fixture<{ data: any[] }>('search-mad-tyo.json').data.find((a) => a.JAvailable)!;
  const calls = mockFetch(() => json({ data: ['Europe', 'Asia'].map((region) => ({
    ...sample, ID: region, Date: '2027-03-11', UpdatedAt: new Date().toISOString(),
    Route: { ...sample.Route, DestinationRegion: region },
  })), hasMore: true, cursor: 123 }));
  const query = { sources: ['aeroplan'], ...MAR, browse: true, destinationRegion: 'Europe', destinationRegionMode: 'exclude' as const };
  const result = await explore(query);
  assert.ok(result.rows.length > 0);
  assert.ok(result.rows.every((row) => row.destinationRegion === 'Asia'));
  assert.equal(new URL(calls[0].url).searchParams.has('destination_region'), false);
  assert.deepEqual(result.meta.next, { cursor: 123, skip: 2 });
  const included = await explore({ ...query, destinationRegionMode: 'include' });
  assert.equal(new URL(calls[1].url).searchParams.get('destination_region'), 'Europe');
  assert.ok(included.rows.length > 0);
});

test('browse includes and excludes multiple destination regions using the same cached page', async () => {
  const sample = fixture<{ data: any[] }>('search-mad-tyo.json').data.find((a) => a.JAvailable)!;
  const calls = mockFetch(() => json({ data: ['Europe', 'Asia', 'Oceania'].map((region) => ({
    ...sample, ID: region, Date: '2027-03-11', UpdatedAt: new Date().toISOString(),
    Route: { ...sample.Route, DestinationRegion: region },
  })), hasMore: false }));
  const query = { sources: ['aeroplan'], ...MAR, browse: true, destinationRegions: ['Europe', 'Asia'] };
  const included = await explore({ ...query, destinationRegionMode: 'include' });
  assert.deepEqual(new Set(included.rows.map((r) => r.destinationRegion)), new Set(['Europe', 'Asia']));
  const excluded = await explore({ ...query, destinationRegionMode: 'exclude' });
  assert.deepEqual(new Set(excluded.rows.map((r) => r.destinationRegion)), new Set(['Oceania']));
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).searchParams.has('destination_region'), false);
  const independent = await explore({ ...query, destinationRegions: ['Europe', 'Asia'], excludedDestinationRegions: ['Europe'] });
  assert.deepEqual(new Set(independent.rows.map((r) => r.destinationRegion)), new Set(['Asia']));
  const exclusionsOnly = await explore({ ...query, destinationRegions: [], excludedDestinationRegions: ['Europe', 'Asia'] });
  assert.deepEqual(new Set(exclusionsOnly.rows.map((r) => r.destinationRegion)), new Set(['Oceania']));
  await assert.rejects(() => explore({ ...query, destinationRegions: [123] } as unknown as Parameters<typeof explore>[0]), /list of region names/);
});

test('browse rejects invalid continuation and propagates upstream failures', async () => {
  for (const q of [
    { sources: ['aeroplan', 'united'], browse: true },
    { sources: ['aeroplan'], browse: true, page: { skip: -1 } },
    { sources: ['aeroplan'], browse: true, page: { skip: 1, cursor: NaN } },
    { sources: ['aeroplan'], page: { skip: 1 } },
  ]) await assert.rejects(() => explore(q), /valid page cursor/);
  mockFetch(() => new Response(JSON.stringify({ message: 'Unavailable' }), { status: 403 }));
  await assert.rejects(() => explore({ sources: ['aeroplan'], browse: true, ...MAR }));
});

test('freshness filter rejects records older than five days and undated records', () => {
  const now = Date.now();
  assert.equal(MAX_AVAILABILITY_AGE_MS, 5 * 24 * 60 * 60_000);
  const item = (UpdatedAt: string) => ({ ID: UpdatedAt, UpdatedAt });
  const result = filterFreshAvailability([
    item(new Date(now - MAX_AVAILABILITY_AGE_MS).toISOString()),
    item(new Date(now - MAX_AVAILABILITY_AGE_MS - 1).toISOString()),
    item('not-a-date'),
  ], now);
  assert.equal(result.items.length, 1);
  assert.equal(result.stale, 2);
});

test('explore data age filters cached bulk pages locally without new API calls', async () => {
  const sample = fixture<{ data: any[] }>('search-mad-tyo.json').data.find((a) => a.JAvailable)!;
  const now = Date.now();
  const calls = mockFetch(() => json({ data: [
    { ...sample, ID: 'recent', Date: '2027-03-11', UpdatedAt: new Date(now - 2 * 86400_000).toISOString() },
    { ...sample, ID: 'old', Date: '2027-03-11', UpdatedAt: new Date(now - 9 * 86400_000).toISOString() },
    { ...sample, ID: 'invalid', Date: '2027-03-11', UpdatedAt: 'invalid' },
  ], hasMore: false, cursor: 1 }));
  const query = { sources: ['aeroplan'], ...MAR, browse: true };
  const defaults = await explore(query);
  assert.deepEqual(new Set(defaults.rows.map((row) => row.availabilityId)), new Set(['recent']));
  assert.equal(defaults.meta.staleResults, 2);
  const relaxed = await explore({ ...query, maxDataAgeHours: 240 });
  assert.deepEqual(new Set(relaxed.rows.map((row) => row.availabilityId)), new Set(['recent', 'old']));
  assert.equal(relaxed.meta.staleResults, 1);
  assert.equal(relaxed.meta.calls, 0);
  assert.equal(relaxed.meta.cached, 1);
  assert.equal(calls.length, 1);
  const strict = await explore({ ...query, maxDataAgeHours: 24 });
  assert.equal(strict.rows.length, 0);
  assert.equal(strict.meta.staleResults, 3);
  assert.equal(calls.length, 1);
  for (const maxDataAgeHours of [0, -1, NaN, Infinity, '24', null]) {
    await assert.rejects(() => explore({ ...query, maxDataAgeHours } as Parameters<typeof explore>[0]), /positive number/);
  }
});

test('normalizeAvailability turns one record into per-cabin rows with taxes in currency units', () => {
  const raw = fixture<{ data: any[] }>('search-mad-tyo.json').data.find((a) => a.JAvailable && a.Source === 'iberia')!;
  const rows = normalizeAvailability(raw, undefined, getSettings());
  const j = rows.find((r) => r.cabin === 'business')!;
  assert.equal(j.miles, Number(raw.JMileageCost));
  assert.equal(j.taxes, raw.JTotalTaxes / 100);
  assert.equal(j.origin, 'MAD');
  assert.ok(j.valueUsd > j.taxesUsd);
});

test('bulk availability preserves separate nonstop prices, taxes, carriers and unknown seats', () => {
  const raw = fixture<{ data: any[] }>('search-mad-tyo.json').data.find((a) => a.JAvailable)!;
  const [row] = normalizeAvailability({
    ...raw, JAvailableRaw: true, JDirectRaw: true, JMileageCostRaw: 57500,
    JTotalTaxesRaw: 12000, JRemainingSeatsRaw: 2, JAirlinesRaw: 'BA,AA,IB',
    JDirectMileageCostRaw: 267000, JDirectTotalTaxesRaw: 4609,
    JDirectRemainingSeatsRaw: 0, JDirectAirlinesRaw: 'AA',
  }, ['business'], getSettings(), { useRaw: true });
  assert.equal(row.miles, 57500);
  assert.equal(row.nonstop?.miles, 267000);
  assert.equal(row.nonstop?.taxes, 46.09);
  assert.equal(row.nonstop?.seatsKnown, false);
  assert.deepEqual(row.nonstop?.airlines, ['AA']);
});

test('Qatar fee routes request itinerary details and use matched fees in search', async () => {
  const sample = fixture<{ data: any[] }>('search-mad-tyo.json').data.find((a) => a.JAvailable)!;
  const rawTrip = {
    ID: 'qatar-trip', TotalDuration: 770, Stops: 1, Carriers: 'QR', RemainingSeats: 2,
    MileageCost: 65000, TotalTaxes: 0, FlightNumbers: 'QR110,QR676', DepartsAt: '2027-09-01T15:35:00Z',
    ArrivesAt: '2027-09-02T08:25:00Z', Cabin: 'business', Connections: ['DOH'],
  };
  const calls = mockFetch((url) => url.pathname.endsWith('/search') ? json({
    data: [{ ...sample, ID: 'qatar-route', Source: 'qatar', Date: '2027-09-01',
      Route: { ...sample.Route, OriginAirport: 'LHR', DestinationAirport: 'MLE' },
      UpdatedAt: new Date().toISOString(), JAvailableRaw: true, JMileageCostRaw: 65000,
      JTotalTaxesRaw: 0, JAirlinesRaw: 'QR', JRemainingSeatsRaw: 2, AvailabilityTrips: [rawTrip] }],
    hasMore: false, cursor: 1,
  }) : undefined);
  const query = { origins: ['LHR'], destinations: ['MLE'], startDate: '2027-09-01', endDate: '2027-09-01',
    cabins: ['business'] as const, sources: ['qatar'], noHistory: true };
  const result = await searchFlights({ ...query, cabins: [...query.cabins] });
  assert.equal(new URL(calls[0].url).searchParams.get('include_trips'), 'true');
  assert.equal(new URL(calls[0].url).searchParams.get('minify_trips'), null);
  assert.equal(result.rows[0].taxesUsd, 622.3);
  assert.equal(result.rows[0].taxesEstimated, true);
  const filtered = await searchFlights({ ...query, cabins: [...query.cabins], maxTaxes: 600 });
  assert.equal(filtered.rows.length, 0);
});

test('available Miles & More fares with zero reported seats remain unknown rather than unavailable', () => {
  const sample = fixture<{ data: any[] }>('search-mad-tyo.json').data.find((a) => a.JAvailable)!;
  const raw = {
    ...sample, Source: 'lufthansa', JAvailableRaw: true, JMileageCostRaw: 65361,
    JRemainingSeatsRaw: 0, JDirectRaw: true, JDirectMileageCostRaw: 65361,
    JDirectRemainingSeatsRaw: 0,
  };
  const [unknown] = normalizeAvailability(raw, ['business'], getSettings(), { useRaw: true, directOnly: true });
  assert.equal(unknown.seatsKnown, false);
  assert.equal(unknown.miles, 65361);
  const [known] = normalizeAvailability({ ...raw, JRemainingSeatsRaw: 2, JDirectRemainingSeatsRaw: 2 }, ['business'], getSettings(), { useRaw: true, directOnly: true });
  assert.equal(known.seatsKnown, true);
  assert.equal(known.seats, 2);
});

test('passenger filtering retains available unknown-seat fares but excludes known insufficient seats', async () => {
  const sample = fixture<{ data: any[] }>('search-mad-tyo.json').data.find((a) => a.JAvailable)!;
  mockFetch(() => json({ data: [0, 2, 3].map((seats) => ({
    ...sample, ID: `lufthansa-${seats}`, Source: 'lufthansa', Date: '2027-03-11',
    UpdatedAt: new Date().toISOString(), JAvailableRaw: true, JMileageCostRaw: 65361, JRemainingSeatsRaw: seats,
  })), hasMore: false, cursor: 1 }));
  const result = await searchFlights({ origins: ['MAD'], destinations: ['TYO'], ...MAR, cabins: ['business'], minSeats: 3, noHistory: true });
  assert.deepEqual(result.rows.map((r) => r.availabilityId).sort(), ['lufthansa-0', 'lufthansa-3']);
});

test('passenger filtering prices each result and round trip using itineraries with enough seats', async () => {
  const sample = fixture<{ data: any[] }>('search-mad-tyo.json').data.find((a) => a.JAvailable)!;
  const makeTrip = (id: string, miles: number, seats: number) => ({
    ID: id, TotalDuration: 700, Stops: 1, Carriers: 'QR', RemainingSeats: seats, MileageCost: miles,
    TotalTaxes: 0, FlightNumbers: 'QR110,QR676', DepartsAt: id === 'higher-two-seats' ? undefined : '2027-09-16T15:00:00Z',
    ArrivesAt: '2027-09-17T08:00:00Z', Cabin: 'business', Connections: ['DOH'],
  });
  const calls = mockFetch((url) => {
    if (!url.pathname.endsWith('/search')) return undefined;
    const outbound = url.searchParams.get('origin_airport') === 'LHR';
    const date = outbound ? '2027-09-16' : '2027-09-24';
    return json({ data: [{ ...sample, ID: outbound ? 'out' : 'ret', Source: 'qatar', Date: date,
      Route: { ...sample.Route, OriginAirport: outbound ? 'LHR' : 'MLE', DestinationAirport: outbound ? 'MLE' : 'LHR' },
      UpdatedAt: new Date().toISOString(), JAvailableRaw: true, JMileageCostRaw: 65000,
      JTotalTaxesRaw: 0, JAirlinesRaw: 'QR', JRemainingSeatsRaw: 9,
      AvailabilityTrips: [makeTrip('cheap-one-seat', 65000, 1), makeTrip('higher-two-seats', 130000, 2)] }],
    hasMore: false, cursor: 1 });
  });
  const result = await searchFlights({ origins: ['LHR'], destinations: ['MLE'], startDate: '2027-09-16', endDate: '2027-09-16',
    cabins: ['business'], sources: ['qatar'], minSeats: 2, noHistory: true,
    roundTrip: { startDate: '2027-09-24', endDate: '2027-09-24', minNights: 1, maxNights: 10 } });
  assert.equal(new URL(calls[0].url).searchParams.get('include_trips'), 'true');
  assert.equal(result.rows[0].miles, 130000);
  assert.equal(result.rows[0].seats, 2);
  assert.deepEqual(result.rows[0].trips?.map((t) => t.id), ['higher-two-seats']);
  assert.equal(result.roundTrip?.returnRows[0].miles, 130000);
  assert.equal(result.roundTrip?.combos[0].totalMiles, 260000);
});

test('searchFlights applies a selected maximum data age, including values above the default', async () => {
  const sample = fixture<{ data: any[] }>('search-mad-tyo.json').data.find((a) => a.JAvailable)!;
  const now = Date.now();
  mockFetch((url) => url.pathname.endsWith('/search') ? json({
    data: [3, 7].map((days) => ({
      ...sample, ID: `age-${days}`, Date: '2027-03-11',
      UpdatedAt: new Date(now - days * 86_400_000).toISOString(),
    })), hasMore: false, cursor: 1,
  }) : undefined);
  const query = { origins: ['MAD'], destinations: ['TYO'], ...MAR, noHistory: true };
  const strict = await searchFlights({ ...query, maxDataAgeHours: 24 });
  assert.equal(strict.rows.length, 0);
  assert.equal(strict.meta.staleResults, 2);
  const relaxed = await searchFlights({ ...query, maxDataAgeHours: 10 * 24 });
  assert.ok(relaxed.rows.some((r) => r.availabilityId === 'age-3'));
  assert.ok(relaxed.rows.some((r) => r.availabilityId === 'age-7'));
  assert.equal(relaxed.meta.staleResults, 0);
});

test('searchFlights rejects invalid maximum data ages before making API calls', async () => {
  const calls = mockFetch(seatsRoute());
  for (const maxDataAgeHours of [0, -1, NaN, Infinity]) {
    await assert.rejects(searchFlights({
      origins: ['MAD'], destinations: ['TYO'], ...MAR,
      maxDataAgeHours,
    }), { code: 'invalid_data_age' });
  }
  assert.equal(calls.length, 0);
});

test('searchFlights: sends selected filters, sorts by miles, reuses cache and supports explicit refresh', async () => {
  const calls = mockFetch(seatsRoute());
  const r = await searchFlights({ origins: ['MAD'], destinations: ['TYO'], ...MAR, cabins: ['business'] });
  const cached = await searchFlights({ origins: ['MAD'], destinations: ['TYO'], ...MAR, cabins: ['business'] });
  assert.equal(calls.length, 1);
  assert.equal(cached.meta.calls, 0);
  assert.equal(cached.meta.cached, 1);
  await searchFlights({ origins: ['MAD'], destinations: ['TYO'], ...MAR, cabins: ['business'], force: true });
  assert.equal(calls.length, 2);
  const u = new URL(calls[0].url);
  assert.equal(u.searchParams.get('destination_airport'), 'HND,NRT');
  assert.equal(u.searchParams.get('cabins'), 'business');
  assert.equal(u.searchParams.get('include_filtered'), 'true');
  assert.equal(new URL(calls[1].url).toString(), u.toString(), 'the repeated search makes the same Partner API request');
  assert.ok(r.rows.length >= 3);
  assert.ok(r.rows.every((x, i) => i === 0 || r.rows[i - 1].miles <= x.miles));
  assert.equal(r.summary.cheapest?.miles, 70500);
  assert.ok(r.summary.byProgram.some((p) => p.source === 'iberia'));
});

test('searchFlights includes dynamic-only fares and their raw nonstop price by default', async () => {
  const sample = fixture<{ data: any[] }>('search-mad-tyo.json').data.find((a) => a.JAvailable)!;
  mockFetch((url) => url.pathname.endsWith('/search') ? json({
    data: [{
      ...sample, JAvailable: false, JMileageCost: '0', JDirect: false,
      JAvailableRaw: true, JMileageCostRaw: 250000, JDirectRaw: true,
      JDirectMileageCostRaw: 305500, JDirectTotalTaxesRaw: 4639,
      JDirectRemainingSeatsRaw: 7, JDirectAirlinesRaw: 'AA',
      UpdatedAt: new Date().toISOString(),
    }], hasMore: false, cursor: 1,
  }) : undefined);
  const query = { origins: ['MAD'], destinations: ['TYO'], ...MAR, cabins: ['business'] as const, directOnly: true, noHistory: true };
  const result = await searchFlights({ ...query, cabins: [...query.cabins] });
  assert.equal(result.rows.length, 1);
  const row = result.rows[0];
  assert.equal(row.miles, 305500);
  assert.equal(row.taxes, 46.39);
  assert.equal(row.seats, 7);
  assert.deepEqual(row.airlines, ['AA']);
  const filtered = await searchFlights({ ...query, cabins: [...query.cabins], includeFiltered: false });
  assert.equal(filtered.rows.length, 0);
});

test('Explore reuses cached pages even on refresh within 24 hours', async () => {
  const calls = mockFetch((url) => url.pathname.endsWith('/availability')
    ? json({ data: [], hasMore: false, cursor: 1 }) : undefined);
  const query = { sources: ['american'], ...MAR };
  await explore(query);
  assert.equal((await explore(query)).meta.cached, 1);
  assert.equal(calls.length, 1);
  assert.equal((await explore({ ...query, force: true })).meta.calls, 0);
  assert.equal(calls.length, 1);
});

test('direct-only searches skip disconnected airports without splitting batched requests', async () => {
  const calls = mockFetch(() => json({ data: [], hasMore: false, cursor: 1 }));
  const query = { origins: ['MAD', 'LCY'], destinations: ['YVR'], ...MAR, noHistory: true };
  const empty = await searchFlights({ ...query, directOnly: true, roundTrip: { minNights: 1, maxNights: 2 } });
  assert.equal(empty.meta.calls, 0);
  assert.equal(empty.totalRows, 0);
  assert.ok(empty.meta.warnings.some((warning) => warning.includes('route snapshot')));
  const mixed = await searchFlights({ ...query, origins: ['MAD', 'LCY', 'LHR'], directOnly: true });
  assert.equal(mixed.meta.calls, 1);
  assert.equal(new URL(calls[0].url).searchParams.get('origin_airport'), 'LHR');
  await searchFlights(query);
  assert.equal(calls.length, 2, 'connecting searches are not pruned');
  const bulk = await explore({ sources: ['american'], origins: ['MAD'], destinations: ['YVR'], ...MAR, directOnly: true });
  assert.equal(bulk.meta.calls, 0);
  assert.equal(calls.length, 2);
});

test('searchFlights excludes stale Partner API records and reports how many it hid', async () => {
  const sample = fixture<{ data: any[] }>('search-mad-tyo.json').data.find((a) => a.JAvailable && a.JDirect && a.Source === 'iberia')!;
  const calls = mockFetch((url) => url.pathname.endsWith('/search')
    ? json({ data: [
      { ...sample, ID: 'fresh', Date: '2027-03-11', UpdatedAt: new Date().toISOString() },
      { ...sample, ID: 'stale', Date: '2027-03-11', UpdatedAt: new Date(Date.now() - MAX_AVAILABILITY_AGE_MS - 1).toISOString() },
    ], hasMore: false, cursor: 1 })
    : undefined);
  const result = await searchFlights({
    origins: ['MAD'], destinations: ['TYO'], ...MAR, cabins: ['business'], sources: ['iberia'], directOnly: true, noHistory: true,
  });
  const request = new URL(calls[0].url);
  assert.equal(request.searchParams.get('sources'), 'iberia');
  assert.equal(request.searchParams.get('cabins'), 'business');
  assert.equal(request.searchParams.get('only_direct_flights'), 'true');
  assert.ok(result.rows.length > 0);
  assert.ok(result.rows.every((row) => row.source === 'iberia' && row.cabin === 'business' && row.direct));
  assert.equal(result.meta.staleResults, 1);
});

test('one-way searches with itinerary details request and retain total journey durations', async () => {
  const sample = fixture<{ data: any[] }>('search-mad-tyo.json').data.find((a) => a.JAvailable)!;
  const trips = fixture<{ data: any[] }>('trip-mad-nrt.json').data;
  const calls = mockFetch((url) => url.pathname.endsWith('/search')
    ? json({ data: [{ ...sample, UpdatedAt: new Date().toISOString(), Date: '2027-03-11', AvailabilityTrips: trips }], hasMore: false, cursor: 1 })
    : undefined);
  const r = await searchFlights({ origins: ['MAD'], destinations: ['NRT'], ...MAR, cabins: ['business'], includeTrips: true, noHistory: true });
  const request = new URL(calls[0].url);
  assert.equal(request.searchParams.get('include_trips'), 'true');
  assert.equal(request.searchParams.get('minify_trips'), 'true');
  assert.equal(r.rows[0].trips?.[0].durationMin, 850);
});

test('searchFlights: local filters (nonstop, max miles, programs, carriers, weekdays)', async () => {
  mockFetch(seatsRoute());
  const all = await searchFlights({ origins: ['MAD'], destinations: ['TYO'], ...MAR });
  const direct = await searchFlights({ origins: ['MAD'], destinations: ['TYO'], ...MAR, directOnly: true });
  assert.ok(direct.rows.length > 0 && direct.rows.length < all.rows.length);
  assert.ok(direct.rows.every((r) => r.direct));
  const cap = await searchFlights({ origins: ['MAD'], destinations: ['TYO'], ...MAR, maxMiles: 40000 });
  assert.ok(cap.rows.every((r) => r.miles <= 40000));
  const prog = await searchFlights({ origins: ['MAD'], destinations: ['TYO'], ...MAR, sources: ['american'] });
  assert.ok(prog.rows.length > 0 && prog.rows.every((r) => r.source === 'american'));
  const ib = await searchFlights({ origins: ['MAD'], destinations: ['TYO'], ...MAR, carriers: ['IB'] });
  assert.ok(ib.rows.every((r) => r.airlines.includes('IB')));
  const thu = await searchFlights({ origins: ['MAD'], destinations: ['TYO'], ...MAR, weekdays: [4] });
  assert.ok(thu.rows.every((r) => new Date(`${r.date}T00:00:00Z`).getUTCDay() === 4));
});

test('searchFlights: missing origin is a 400 with a code', async () => {
  mockFetch(seatsRoute());
  await assert.rejects(searchFlights({ origins: [], destinations: ['TYO'] }), (e: Error & { status?: number; code?: string }) => e.status === 400 && e.code === 'missing_origin');
});

test('pairRoundTrips respects the night window and same cabin', () => {
  const row = (date: string, miles: number, cabin: FlightRow['cabin'] = 'business') => ({ key: `${date}${cabin}`, date, miles, cabin, valueUsd: miles / 100, taxesUsd: 0, source: 'x' }) as FlightRow;
  const out = [row('2027-03-01', 50000), row('2027-03-02', 60000, 'economy')];
  const back = [row('2027-03-05', 40000), row('2027-03-30', 30000), row('2027-03-06', 10000, 'economy')];
  const byKey = new Map([...out, ...back].map((r) => [r.key, r]));
  const combos = pairRoundTrips(out, back, 3, 10);
  assert.equal(combos.length, 2);
  for (const c of combos) {
    assert.equal(byKey.get(c.outKey)!.cabin, byKey.get(c.retKey)!.cabin);
    assert.equal(c.cabin, byKey.get(c.outKey)!.cabin);
    assert.ok(c.nights >= 3 && c.nights <= 10);
    assert.equal(c.totalMiles, byKey.get(c.outKey)!.miles + byKey.get(c.retKey)!.miles);
  }
  assert.ok(!combos.some((c) => c.retKey.startsWith('2027-03-30')), 'outside the night window');
});

test('round trip searches both directions over the full default stay and returns visible combinations', async () => {
  const sample = fixture<{ data: any[] }>('search-mad-tyo.json').data.find((a) => a.JAvailable && a.JDirect)!;
  const trips = fixture<{ data: any[] }>('trip-mad-nrt.json').data.map((trip) => ({ ...trip, RemainingSeats: 2 }));
  const outbound = { ...sample, UpdatedAt: new Date().toISOString(), ID: 'out', Date: '2027-03-11', JRemainingSeats: 2, JDirectRemainingSeats: 2, JRemainingSeatsRaw: 2, JDirectRemainingSeatsRaw: 2, AvailabilityTrips: trips };
  const inbound = {
    ...sample, UpdatedAt: new Date().toISOString(), ID: 'return', Date: '2027-04-20', JRemainingSeats: 2, JDirectRemainingSeats: 2, JRemainingSeatsRaw: 2, JDirectRemainingSeatsRaw: 2, AvailabilityTrips: trips,
    Route: { ...sample.Route, OriginAirport: 'NRT', DestinationAirport: 'MAD', OriginRegion: 'Asia', DestinationRegion: 'Europe' },
  };
  const calls = mockFetch((url) => {
    if (!url.pathname.endsWith('/search')) return undefined;
    return json({ data: url.searchParams.get('origin_airport') === 'MAD' ? [outbound] : [inbound], hasMore: false, cursor: 1 });
  });
  const r = await searchFlights({ origins: ['MAD'], destinations: ['NRT'], startDate: '2027-03-01', endDate: '2027-03-31', cabins: ['business'], directOnly: true, minSeats: 2, includeTrips: true, roundTrip: { minNights: 7 }, noHistory: true });
  assert.equal(calls.length, 2);
  for (const call of calls) {
    const request = new URL(call.url);
    assert.equal(request.searchParams.get('include_trips'), 'true');
    assert.equal(request.searchParams.get('minify_trips'), 'true');
  }
  const url = new URL(calls[1].url);
  assert.equal(url.searchParams.get('origin_airport'), 'NRT');
  assert.equal(url.searchParams.get('destination_airport'), 'MAD');
  assert.equal(url.searchParams.get('start_date'), '2027-03-08');
  assert.equal(url.searchParams.get('end_date'), '2027-05-30');
  assert.deepEqual(r.roundTrip?.returnWindow, { startDate: '2027-03-08', endDate: '2027-05-30' });
  assert.equal(r.roundTrip?.returnRows.length, 1);
  assert.equal(r.rows[0].trips?.[0].durationMin, 850);
  assert.equal(r.roundTrip?.returnRows[0].trips?.[0].durationMin, 850);
  assert.equal(r.roundTrip?.combos.length, 1);
  assert.equal(r.roundTrip?.combos[0].nights, 40);
  assert.equal(r.roundTrip?.combos[0].retKey, r.roundTrip?.returnRows[0].key);
});

test('round trip reports no matching return flights and warns on truncated return results', async () => {
  const sample = fixture<{ data: any[] }>('search-mad-tyo.json').data.find((a) => a.JAvailable && a.JDirect)!;
  const out = { ...sample, UpdatedAt: new Date().toISOString(), ID: 'out', Date: '2027-03-11', JRemainingSeats: 2, JDirectRemainingSeats: 2, JRemainingSeatsRaw: 2, JDirectRemainingSeatsRaw: 2 };
  const back = { ...out, ID: 'back', Date: '2027-03-20', JDirect: false, JDirectRaw: false, Route: { ...out.Route, OriginAirport: 'NRT', DestinationAirport: 'MAD' } };
  mockFetch((url) => url.pathname.endsWith('/search')
    ? json({ data: [url.searchParams.get('origin_airport') === 'MAD' ? out : back], hasMore: url.searchParams.get('origin_airport') === 'NRT', cursor: 1 })
    : undefined);
  const r = await searchFlights({ origins: ['MAD'], destinations: ['NRT'], ...MAR, cabins: ['business'], directOnly: true, minSeats: 2, maxPages: 1, roundTrip: { minNights: 7, maxNights: 14 }, noHistory: true });
  assert.equal(r.rows.length, 1);
  assert.equal(r.roundTrip?.returnSummary.total, 0);
  assert.deepEqual(r.roundTrip?.combos, []);
  assert.ok(r.meta.warnings.some((w) => w.includes('return results')));
});

test('invalid trip length or return windows fail before an API call', async () => {
  const calls = mockFetch(seatsRoute());
  for (const roundTrip of [{ minNights: 10, maxNights: 3 }, { minNights: 0 }, { minNights: 1.5 }, { startDate: '2027-04-20', endDate: '2027-04-10' }]) {
    await assert.rejects(searchFlights({ origins: ['MAD'], destinations: ['NRT'], ...MAR, roundTrip }), (e: Error & { status?: number }) => e.status === 400);
  }
  assert.equal(calls.length, 0);
});

test('recordSearch dedupes identical queries (ignoring volatile flags) and keeps the newest', () => {
  db.prepare('DELETE FROM searches').run();
  const q = { origins: ['MAD'], destinations: ['TYO'], cabins: ['business'], startDate: '2027-03-01' };
  recordSearch('flight', 'MAD → TYO', q, 3);
  recordSearch('flight', 'MAD → TYO', { ...q, force: true, limit: 400, sources: [] }, 5);
  recordSearch('flight', 'MAD → TYO', { destinations: ['TYO'], startDate: '2027-03-01', cabins: ['business'], origins: ['MAD'] }, 7);
  recordSearch('flight', 'MAD → OSA', { ...q, destinations: ['OSA'] }, 1);
  const rows = db.prepare('SELECT label, query, result_count FROM searches ORDER BY created_at DESC, id DESC').all() as { label: string; query: string; result_count: number }[];
  assert.equal(rows.length, 2);
  assert.equal(rows[1].result_count, 7, 'latest run of the duplicate wins');
  assert.equal(rows[1].query, historyKey(q));
  assert.ok(!rows[1].query.includes('force'));
});

test('watch runs (noHistory) do not write to the search history', async () => {
  db.prepare('DELETE FROM searches').run();
  mockFetch(seatsRoute());
  await searchFlights({ origins: ['MAD'], destinations: ['TYO'], ...MAR, noHistory: true });
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM searches').get() as { n: number }).n, 0);
  await searchFlights({ origins: ['MAD'], destinations: ['TYO'], ...MAR });
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM searches').get() as { n: number }).n, 1);
});

test('normalizeHotelResult strips literal "null" fragments from upstream hotel text', () => {
  const r = normalizeHotelResult({
    hotel: { id: 'h1', name: 'Caption by Hyatt', address: '12-1 Nihonbashi Kabutocho, Chuo-ku, Tokyo null, 103-0026, Japan', state: 'null', city: 'Tokyo', country: 'Japan', brand: null },
    lowest_award_standard: 25000,
  }, getSettings());
  assert.equal(r.hotel.address, '12-1 Nihonbashi Kabutocho, Chuo-ku, Tokyo, 103-0026, Japan');
  assert.equal(r.hotel.state, '');
  assert.equal(r.hotel.brand, '');
  assert.equal(r.hotel.city, 'Tokyo');
});
