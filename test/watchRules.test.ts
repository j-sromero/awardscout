import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { cacheClear, db } from '../server/db.ts';
import { createWatch, getWatch, listNotifications, nonstopAtWatchFare, runWatch, setWatchLiveCollector, updateWatch } from '../server/watcher.ts';
import { bestWatchImprovement, flightWatchCost, validateFlightWatchRules } from '../server/watchRules.ts';
import { DEFAULT_PURCHASE_OFFERS } from '../server/reference/purchaseOffers.ts';
import { searchFlights, searchHotels, type FlightRow } from '../server/search.ts';
import { getQuota } from '../server/seatsClient.ts';
import { getSettings } from '../server/settings.ts';
import { fixture, json, mockFetch } from './helpers.ts';

beforeEach(() => {
  db.exec('DELETE FROM email_deliveries; DELETE FROM notifications; DELETE FROM watches');
  cacheClear();
});

test('scheduled flight checks bypass valid cache and refresh availability each time', async () => {
  const raw = fixture<{ data: Record<string, unknown>[] }>('search-mad-tyo.json').data[0];
  let miles = 28250;
  const calls = mockFetch((url) => {
    if (url.hostname !== 'seats.aero' || !url.pathname.endsWith('/search')) return undefined;
    return json({ data: [{ ...raw, YMileageCost: miles, YMileageCostRaw: miles,
      YDirectMileageCost: miles, YDirectMileageCostRaw: miles, UpdatedAt: new Date().toISOString() }],
      count: 1, hasMore: false, cursor: 1 });
  });
  const query = { origins: ['MAD'], destinations: ['NRT'], startDate: '2027-03-01',
    endDate: '2027-03-31', cabins: ['economy' as const], directOnly: true, noHistory: true };
  await searchFlights(query);
  assert.equal((await searchFlights(query)).meta.cached, 1);
  assert.equal(calls.length, 1);
  const watch = createWatch({ runNow: false, intervalMinutes: 360, spec: { kind: 'flight', query } });
  miles = 28000;
  const first = await runWatch(watch.id);
  assert.equal(calls.length, 2);
  assert.equal(first.watch.lastMatches[0].miles, 28000);
  assert.equal(first.watch.nextRunAt! - first.watch.lastRunAt!, 360 * 60_000);
  miles = 27000;
  const second = await runWatch(watch.id);
  assert.equal(calls.length, 3);
  assert.equal(second.newMatches[0].miles, 27000);
  assert.equal((await searchFlights(query)).rows[0].miles, 27000);
  assert.equal(calls.length, 3);
});

test('scheduled hotel checks bypass valid cache', async () => {
  const calls = mockFetch((url) => {
    if (!url.pathname.endsWith('/search')) return undefined;
    return json({ data: [], count: 0, has_more: false });
  });
  const query = { location: 'Paris', startDate: '2027-03-01', endDate: '2027-03-05', noHistory: true };
  await searchHotels(query);
  assert.equal((await searchHotels(query)).cached, true);
  assert.equal(calls.length, 1);
  const watch = createWatch({ runNow: false, spec: { kind: 'hotel', query } });
  await runWatch(watch.id);
  assert.equal(calls.length, 2);
  await runWatch(watch.id);
  assert.equal(calls.length, 3);
});

test('scheduled checks still skip fresh requests below the quota reserve', async () => {
  const quota = getQuota();
  const saved = { ...quota };
  const calls = mockFetch();
  try {
    quota.remaining = getSettings().watchQuotaReserve - 1;
    quota.resetAt = Date.now() + 3_600_000;
    const watch = createWatch({ runNow: false, spec: { kind: 'flight', query: { origins: ['MAD'], destinations: ['NRT'] } } });
    const result = await runWatch(watch.id);
    assert.match(result.skipped!, /preserve API quota/);
    assert.equal(result.watch.lastRunAt, null);
    assert.equal(calls.length, 0);
  } finally {
    Object.assign(quota, saved);
  }
});

test('watch cost uses saved rates, Boost, known FX and explicit unknown information', () => {
  const row = { source: 'british', miles: 60000, taxesUsd: 50, taxesCurrency: 'USD', seatsKnown: false } as FlightRow;
  assert.deepEqual(flightWatchCost(row, 2, DEFAULT_PURCHASE_OFFERS), { totalUsd: 590, existingAvios: 15000, unknownSeats: true });
  assert.equal(flightWatchCost({ ...row, taxesCurrency: 'XYZ' }, 2, DEFAULT_PURCHASE_OFFERS).unknownCost, true);
  assert.equal(flightWatchCost({ ...row, source: 'singapore' }, 2, DEFAULT_PURCHASE_OFFERS).unknownCost, true);
  assert.equal(flightWatchCost({ ...row, liveObservation: { taxesKnown: false, warnings: [] } }, 2, DEFAULT_PURCHASE_OFFERS).unknownCost, true);
  assert.equal(flightWatchCost({ ...row, source: 'qatar', taxesUsd: 0 }, 2, DEFAULT_PURCHASE_OFFERS).unknownCost, true);
  assert.equal(flightWatchCost({ ...row, seatsKnown: true }, 2, DEFAULT_PURCHASE_OFFERS).unknownSeats, undefined);
});

test('best comparison ignores unknown costs and alerts only for a strictly lower known cost', () => {
  assert.deepEqual(bestWatchImprovement([{ totalUsd: 95 }], [{ totalUsd: 100 }]), [{ totalUsd: 95 }]);
  assert.deepEqual(bestWatchImprovement([{ totalUsd: 100 }], [{ totalUsd: 100 }]), []);
  assert.deepEqual(bestWatchImprovement([{}], [{ totalUsd: 100 }]), []);
  assert.deepEqual(bestWatchImprovement([{ totalUsd: 95 }], [{}]), []);
  assert.deepEqual(bestWatchImprovement([{ totalUsd: 110 }, { totalUsd: 80 }], [{ totalUsd: 100 }]), [{ totalUsd: 80 }]);
});

test('invalid watch rules are rejected on creation and editing', () => {
  for (const rules of [null, [], { maxPurchaseUsd: 0 }, { maxPurchaseUsd: Infinity }, { notifyMode: 'bad' }, { other: true }]) {
    assert.throws(() => validateFlightWatchRules(rules), /Invalid flight watch conditions/);
  }
});

test('best mode establishes baseline, alerts on improvement, and resetting conditions clears it', async () => {
  const raw = fixture<{ data: Record<string, unknown>[] }>('search-mad-tyo.json').data[0];
  let miles = 28250;
  mockFetch((url) => {
    if (url.hostname !== 'seats.aero' || !url.pathname.endsWith('/search')) return undefined;
    return json({ data: [{ ...raw, YMileageCost: String(miles), YMileageCostRaw: miles,
      YDirectMileageCost: miles, YDirectMileageCostRaw: miles, UpdatedAt: new Date().toISOString() }], count: 1, hasMore: false, cursor: 1 });
  });

  const spec = { kind: 'flight' as const, query: { origins: ['MAD'], destinations: ['NRT'], startDate: '2027-03-01',
    endDate: '2027-03-31', cabins: ['economy' as const], directOnly: true },
    rules: { maxPurchaseUsd: 400, notifyMode: 'best' as const } };
  const watch = createWatch({ spec, runNow: false });
  const first = await runWatch(watch.id, { manual: true });
  assert.equal(first.watch.lastMatches.length, 1);
  assert.equal(first.watch.lastMatches[0].totalUsd, 347.87);
  assert.equal(first.watch.lastMatches[0].nonstopAtFare, true);
  assert.equal(first.watch.best?.nonstopAtFare, true);
  assert.equal(listNotifications().length, 0);
  miles = 28000;
  const second = await runWatch(watch.id, { manual: true });
  assert.equal(second.newMatches.length, 1);
  assert.equal(second.newMatches[0].totalUsd, 345.6);
  assert.match(listNotifications()[0].title, /best estimated cost improved/);
  await runWatch(watch.id, { manual: true });
  assert.equal(listNotifications().length, 1);
  updateWatch(watch.id, { spec: { ...spec, rules: { ...spec.rules, maxPurchaseUsd: 200 } } });
  assert.equal(getWatch(watch.id)!.lastRunAt, null);
  const filtered = await runWatch(watch.id, { manual: true });
  assert.equal(filtered.watch.matchCount, 0);
});

test('unknown seats and cost are retained and labeled, while known cost over the limit is excluded', async () => {
  const raw = fixture<{ data: Record<string, unknown>[] }>('search-mad-tyo.json').data[0];
  mockFetch((url) => {
    if (url.hostname !== 'seats.aero' || !url.pathname.endsWith('/search')) return undefined;
    return json({ data: [
      { ...raw, ID: 'unknown', TaxesCurrency: 'XYZ', YRemainingSeats: 0, YRemainingSeatsRaw: 0, UpdatedAt: new Date().toISOString() },
      { ...raw, ID: 'expensive', UpdatedAt: new Date().toISOString() },
    ], count: 2, hasMore: false, cursor: 1 });
  });
  const watch = createWatch({ runNow: false, spec: { kind: 'flight', query: {
    origins: ['MAD'], destinations: ['NRT'], startDate: '2027-03-01', endDate: '2027-03-31', cabins: ['economy'], minSeats: 2,
  }, rules: { maxPurchaseUsd: 200, notifyMode: 'new' } } });
  const result = await runWatch(watch.id, { manual: true });
  assert.equal(result.watch.matchCount, 1);
  assert.equal(result.watch.lastMatches[0].unknownCost, true);
  assert.equal(result.watch.lastMatches[0].unknownSeats, true);
  assert.equal(result.watch.lastMatches[0].taxesUsd, undefined);
  assert.match(listNotifications()[0].body, /seat count unknown.*estimated cost unknown/);
});

test('watch marks nonstop only at the displayed fare', async () => {
  const raw = fixture<{ data: Record<string, unknown>[] }>('search-mad-tyo.json').data[0];
  mockFetch((url) => {
    if (url.hostname !== 'seats.aero' || !url.pathname.endsWith('/search')) return undefined;
    return json({ data: [
      { ...raw, ID: 'has-nonstop', YDirectMileageCost: 70000, YDirectMileageCostRaw: 70000, UpdatedAt: new Date().toISOString() },
      { ...raw, ID: 'same-fare', UpdatedAt: new Date().toISOString() },
      { ...raw, ID: 'other-tax', YDirectTotalTaxes: 12000, YDirectTotalTaxesRaw: 12000, UpdatedAt: new Date().toISOString() },
      { ...raw, ID: 'unknown-fare', YDirectMileageCost: 0, YDirectMileageCostRaw: 0, UpdatedAt: new Date().toISOString() },
      { ...raw, ID: 'connecting', YDirect: false, YDirectRaw: false, YDirectMileageCost: 0, YDirectMileageCostRaw: 0, UpdatedAt: new Date().toISOString() },
    ], count: 2, hasMore: false, cursor: 1 });
  });
  const watch = createWatch({ runNow: false, spec: { kind: 'flight', query: {
    origins: ['MAD'], destinations: ['NRT'], startDate: '2027-03-01', endDate: '2027-03-31', cabins: ['economy'],
  } } });
  const result = await runWatch(watch.id, { manual: true });
  const direct = result.watch.lastMatches.find((match) => match.key.startsWith('has-nonstop'))!;
  const connecting = result.watch.lastMatches.find((match) => match.key.startsWith('connecting'))!;
  assert.equal(direct.miles, 28250);
  assert.equal(direct.nonstopAtFare, undefined);
  const separate = result.watch.lastMatches.find((m) => m.key === 'has-nonstop|economy|nonstop')!;
  assert.equal(separate.miles, 70000);
  assert.equal(separate.nonstopAtFare, true);
  assert.equal(connecting.nonstopAtFare, undefined);
  assert.equal(result.watch.lastMatches.find((m) => m.key.startsWith('same-fare'))?.nonstopAtFare, true);
  assert.equal(result.watch.lastMatches.find((m) => m.key.startsWith('other-tax'))?.nonstopAtFare, undefined);
  assert.equal(result.watch.lastMatches.find((m) => m.key.startsWith('unknown-fare'))?.nonstopAtFare, undefined);
  assert.equal(result.watch.lastMatches.filter((m) => m.key.startsWith('same-fare')).length, 1);
  assert.equal(result.watch.lastMatches.find((m) => m.key === 'other-tax|economy|nonstop')?.nonstopAtFare, true);
});

test('nonstop marker requires requested seats and respects filtered itineraries', () => {
  const base = { direct: true, miles: 50000, taxes: 100, taxesCurrency: 'USD',
    nonstop: { miles: 50000, taxes: 100, taxesCurrency: 'USD', seats: 2, seatsKnown: true } } as FlightRow;
  assert.equal(nonstopAtWatchFare(base, 2), true);
  assert.equal(nonstopAtWatchFare({ ...base, nonstop: { ...base.nonstop!, seats: 1 } }, 2), false);
  assert.equal(nonstopAtWatchFare({ ...base, nonstop: { ...base.nonstop!, seatsKnown: false } }, 2), false);
  assert.equal(nonstopAtWatchFare({ ...base, trips: [{ miles: 50000, taxes: 100, taxesCurrency: 'USD', stops: 1 }] as FlightRow['trips'] }, 2), false);
});

test('separate nonstop fares must meet the watch mileage, seat and cost limits', async () => {
  const raw = fixture<{ data: Record<string, unknown>[] }>('search-mad-tyo.json').data[0];
  let directSeats = 2;
  mockFetch((url) => {
    if (url.hostname !== 'seats.aero' || !url.pathname.endsWith('/search')) return undefined;
    return json({ data: [{ ...raw, ID: 'fare', YDirectMileageCost: 70000, YDirectMileageCostRaw: 70000,
      YDirectRemainingSeats: directSeats, YDirectRemainingSeatsRaw: directSeats, UpdatedAt: new Date().toISOString() }], count: 1, hasMore: false, cursor: 1 });
  });
  const query = { origins: ['MAD'], destinations: ['NRT'], startDate: '2027-03-01', endDate: '2027-03-31', cabins: ['economy' as const], minSeats: 2 };
  const watch = createWatch({ runNow: false, spec: { kind: 'flight', query: { ...query, maxMiles: 50000 }, rules: { maxPurchaseUsd: 800 } } });
  let result = await runWatch(watch.id, { manual: true });
  assert.equal(result.watch.lastMatches.length, 1);
  updateWatch(watch.id, { spec: { kind: 'flight', query, rules: { maxPurchaseUsd: 500 } } });
  result = await runWatch(watch.id, { manual: true });
  assert.equal(result.watch.lastMatches.length, 1);
  updateWatch(watch.id, { spec: { kind: 'flight', query, rules: { maxPurchaseUsd: 800 } } });
  result = await runWatch(watch.id, { manual: true });
  assert.equal(result.watch.lastMatches.length, 2);
  assert.equal(result.watch.lastMatches.find((m) => m.nonstopAtFare)?.totalUsd, 723.6);
  directSeats = 1;
  result = await runWatch(watch.id, { manual: true });
  assert.equal(result.watch.lastMatches.length, 1);
});

test('watch liveEnrichment toggle preserves matches, runs on scheduled checks and reports errors', async (t) => {
  t.after(() => setWatchLiveCollector());
  const raw = fixture<{ data: Record<string, unknown>[] }>('search-mad-tyo.json').data[0];
  mockFetch((url) => {
    if (url.hostname !== 'seats.aero' || !url.pathname.endsWith('/search')) return undefined;
    return json({ data: [{ ...raw, ID: 'cached', UpdatedAt: new Date(Date.now() - 3600_000).toISOString() }], count: 1, hasMore: false, cursor: 1 });
  });
  const query = { origins: ['MAD'], destinations: ['NRT'], startDate: '2027-03-01', endDate: '2027-03-31', cabins: ['economy' as const] };
  const watch = createWatch({ runNow: false, spec: { kind: 'flight', query } });
  const baseline = await runWatch(watch.id, { manual: true });
  const cached = baseline.watch.lastMatches[0];
  const [row] = (await searchFlights({ ...query, noHistory: true })).rows;

  let collectorCalls = 0;
  let seen: { startDate?: string; endDate?: string } | undefined;
  setWatchLiveCollector(async (q, opts) => {
    collectorCalls++;
    seen = q;
    opts?.onProgress?.({ completed: 2, total: 2 });
    const live = (id: string, extra: Partial<FlightRow>) => ({ ...row, key: id, availabilityId: id,
      nonstop: undefined, direct: false, updatedAt: new Date().toISOString(), ...extra });
    return {
      rows: [live('live:same', { miles: cached.miles - 1000 }), live('live:new', { date: '2027-03-30', miles: cached.miles + 5000 })],
      summary: { planned: 168, completed: 168, withResults: 2, errors: 25, limit: 200, stopped: false,
        lastError: 'Live search failed for this route.' },
    };
  });

  // Off by default: scheduled run does not invoke live collector.
  const offRun = await runWatch(watch.id);
  assert.equal(collectorCalls, 0);

  // Enabling liveEnrichment preserves baseline lastRunAt and matches.
  const toggled = updateWatch(watch.id, { spec: { kind: 'flight', query, liveEnrichment: true } })!;
  assert.equal(toggled.lastRunAt, offRun.watch.lastRunAt);
  assert.equal(toggled.matchCount, offRun.watch.matchCount);

  // Scheduled run now invokes live collector automatically and merges results.
  const scheduled = await runWatch(watch.id);
  assert.equal(collectorCalls, 1);
  assert.equal(seen?.startDate, '2027-03-01');
  assert.equal(seen?.endDate, '2027-03-31');
  assert.equal(scheduled.live?.withResults, 2);
  assert.equal(scheduled.live?.betterFlights, 2);
  assert.deepEqual(scheduled.watch.lastLive, scheduled.live);
  assert.deepEqual(getWatch(watch.id)?.lastLive, scheduled.live);
  assert.equal(scheduled.watch.lastError, null);
  const same = scheduled.watch.lastMatches.find((m) => m.key === cached.key)!;
  assert.equal(same.miles, cached.miles - 1000);
  assert.ok(scheduled.watch.lastMatches.some((m) => m.key === 'live:new|economy'));
  assert.deepEqual(scheduled.newMatches.map((m) => m.key).filter((key) => !key.endsWith('|nonstop')).sort(), [cached.key, 'live:new|economy'].sort());

  setWatchLiveCollector(async () => ({
    rows: [{ ...row, updatedAt: new Date().toISOString() }],
    summary: { planned: 168, completed: 168, withResults: 1, errors: 25, limit: 200, stopped: false,
      lastError: 'Live search failed for this route.' },
  }));
  const unchanged = await runWatch(watch.id);
  assert.equal(unchanged.watch.lastLive?.betterFlights, 0);
  assert.equal(unchanged.watch.lastLive?.errors, 25);
  assert.equal(unchanged.watch.lastLive?.planned, 168);
  assert.equal(unchanged.watch.lastError, null);
  assert.equal(unchanged.watch.lastMatches.find((m) => m.key === cached.key)?.miles, cached.miles);

  setWatchLiveCollector(async () => ({
    rows: [],
    summary: { planned: 168, completed: 10, withResults: 0, errors: 2, limit: 200, stopped: true },
  }));
  const stopped = await runWatch(watch.id);
  assert.equal(stopped.live?.betterFlights, 0);
  assert.equal(stopped.watch.lastMatches.find((m) => m.key === cached.key)?.miles, cached.miles);

  // Failed live check reports error on watch card while preserving cached matches.
  setWatchLiveCollector(async () => { throw new Error('Link a live-enabled Seats.aero account in Settings.'); });
  const failed = await runWatch(watch.id);
  assert.match(failed.liveError ?? '', /Link a live-enabled/);
  assert.match(failed.watch.lastError ?? '', /Live check failed: Link a live-enabled/);
  assert.equal(failed.watch.lastMatches.find((m) => m.key === cached.key)?.miles, cached.miles);
  assert.equal(failed.watch.lastLive, undefined);
});
