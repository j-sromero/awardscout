import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kvSet } from '../server/db.ts';
import { fetchQatarCalculator, getQatarCalculator, parseQatarResult } from '../server/qatarCalculator.ts';

test('bundled Qatar observations are directional and preserve the sampled dates', () => {
  const found = getQatarCalculator('MAD', 'MLE');
  assert.equal(found?.samples.offPeak.prices.business, 65000);
  assert.equal(found?.samples.peak.prices.business, 78000);
  assert.equal(found?.samples.offPeak.date, '2026-12-08');
  assert.equal(found?.samples.peak.date, '2026-12-20');
  assert.equal(getQatarCalculator('MLE', 'MAD'), null);
  assert.throws(() => getQatarCalculator('MAD', 'MAD'), /different valid/);
});

test('calculator validates response route, provenance, sample dates and prices', () => {
  const value = getQatarCalculator('MAD', 'MLE')!;
  assert.deepEqual(parseQatarResult(value, 'MAD', 'MLE'), value);
  assert.throws(() => parseQatarResult(value, 'MLE', 'MAD'), /route or provenance/);
  assert.throws(() => parseQatarResult({ ...value, source: 'https://example.com' }, 'MAD', 'MLE'), /route or provenance/);
  assert.throws(() => parseQatarResult({ ...value, samples: { ...value.samples, peak: { date: '2026-02-30', prices: { economy: 1 } } } }, 'MAD', 'MLE'), /invalid sample date/);
  assert.throws(() => parseQatarResult({ ...value, samples: { ...value.samples, peak: { date: '2026-12-20', prices: { economy: 0 } } } }, 'MAD', 'MLE'), /invalid cabin prices/);
});

test('persistent route cache is reused without starting a browser', async () => {
  const seeded = getQatarCalculator('MAD', 'MLE')!;
  const saved = { ...seeded, origin: 'MLE', destination: 'MAD' };
  kvSet('qatar-calculator:v1:MLE:MAD', saved);
  assert.deepEqual(await fetchQatarCalculator('MLE', 'MAD'), saved);
  assert.equal(getQatarCalculator('MAD', 'MLE')?.origin, 'MAD');
});
