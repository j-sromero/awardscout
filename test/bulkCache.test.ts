import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bulkAvailability, BULK_AVAILABILITY_TTL_MS, cachedSearch } from '../server/seatsClient.ts';
import { cacheClear, db } from '../server/db.ts';
import { getSettings, updateSettings } from '../server/settings.ts';
import { mockFetch, json } from './helpers.ts';

test('bulk availability reuses each page for 24 hours unless explicitly forced', async () => {
  cacheClear();
  const previous = getSettings().cacheTtlMinutes;
  const fetch = globalThis.fetch;
  updateSettings({ cacheTtlMinutes: 0 });
  const calls = mockFetch(() => json({ data: [], hasMore: false, cursor: 123 }));
  const params = { source: 'qatar', cabin: 'business', start_date: '2027-01-01', end_date: '2027-12-31' };
  try {
    const [initial, shared] = await Promise.all([bulkAvailability(params, 1), bulkAvailability(params, 1)]);
    assert.equal(calls.length, 1);
    assert.equal(initial.calls, 1);
    assert.equal(shared.calls, 0);
    assert.equal(shared.cached, 1);
    const entry = db.prepare('SELECT created_at, expires_at FROM cache').get() as { created_at: number; expires_at: number };
    assert.equal(entry.expires_at - entry.created_at, BULK_AVAILABILITY_TTL_MS);
    db.prepare('UPDATE cache SET created_at = created_at - ?, expires_at = expires_at - ?').run(10 * 60_000, 10 * 60_000);
    assert.equal((await bulkAvailability(params, 1)).calls, 0);
    assert.equal(calls.length, 1, 'identical query ten minutes later spends no calls');
    assert.equal((await bulkAvailability(params, 1, { force: true })).calls, 1);
    assert.equal(calls.length, 2, 'explicit force bypasses the 24h cache');
    assert.equal((await bulkAvailability(params, 1)).calls, 0);
    assert.equal(calls.length, 2, 'forced fetch refreshes the 24h cache for subsequent calls');
    await bulkAvailability({ ...params, skip: 1000, cursor: 123 }, 1);
    assert.equal(calls.length, 3, 'continuation page has an independent cache entry');
    await bulkAvailability({ ...params, source: 'alaska' }, 1);
    assert.equal(calls.length, 4, 'different program has an independent cache entry');
    db.prepare('UPDATE cache SET expires_at = ?').run(Date.now() - 1);
    assert.equal((await bulkAvailability(params, 1)).calls, 1);
    assert.equal(calls.length, 5, 'expired page refreshes upstream');
    await cachedSearch({ origin_airport: 'MAD', destination_airport: 'HKG' }, 1);
    await cachedSearch({ origin_airport: 'MAD', destination_airport: 'HKG' }, 1);
    assert.equal(calls.length, 7, 'normal search still follows configured TTL');
  } finally {
    globalThis.fetch = fetch;
    updateSettings({ cacheTtlMinutes: previous });
    cacheClear();
  }
});
