import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quotaUsage } from '../server/quotaUsage.ts';

test('quota usage reflects the account-wide limit minus remaining calls', () => {
  assert.deepEqual(quotaUsage({ limit: 1000, remaining: 945 }), { used: 55, limit: 1000, percent: 5.5 });
  const usage = quotaUsage({ limit: 1000, remaining: 466 });
  assert.equal(usage?.used, 534);
  assert.equal(usage.limit, 1000);
  assert.ok(Math.abs(usage.percent - 53.4) < 1e-10);
  assert.deepEqual(quotaUsage({ limit: 1000, remaining: 0 }), { used: 1000, limit: 1000, percent: 100 });
  assert.deepEqual(quotaUsage({ limit: 1000, remaining: 1000 }), { used: 0, limit: 1000, percent: 0 });
});

test('missing or invalid quota does not invent account-wide usage', () => {
  for (const q of [null, { limit: 1000, remaining: null }, { limit: null, remaining: 20 },
    { limit: 0, remaining: 0 }, { limit: 1000, remaining: -1 }, { limit: 1000, remaining: 1001 },
    { limit: NaN, remaining: 20 }]) assert.equal(quotaUsage(q), null);
});
