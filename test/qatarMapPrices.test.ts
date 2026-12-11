import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aviosMap, qatarDestinationOrigins } from '../server/avios.ts';
import { getQatarCalculator } from '../server/qatarCalculator.ts';
import { qatarMapOption } from '../web/src/lib/qatarMapPrices.ts';
import { directRoutes } from '../server/directRoutes.ts';
import { MAJOR_HUBS } from '../server/reference/airportHubs.ts';

test('destination lookup checks only Qatar-served direct major hubs and home', () => {
  const origins = qatarDestinationOrigins('DPS', 'MAD');
  assert.deepEqual(origins.slice(0, 2), ['DOH', 'MAD']);
  assert.equal(origins.length, 24);
  assert.ok(!origins.includes('BAH'));
  const direct = new Set(directRoutes('', 'DPS').routes.map((r) => r.from));
  for (const origin of origins.filter((code) => code !== 'MAD')) {
    assert.ok(MAJOR_HUBS.has(origin), `${origin} is a major hub`);
    assert.ok(direct.has(origin), `${origin} has a direct route to DPS`);
  }
  assert.ok(origins.includes('SIN'), 'direct Qatar-served hubs are retained');
  assert.ok(!origins.includes('DPS'));
  assert.ok(!origins.includes('XXQ'));
  assert.ok(qatarDestinationOrigins('DOH').includes('MAD'));
  assert.deepEqual(qatarDestinationOrigins('DOH', 'DOH').filter((x) => x === 'DOH'), []);
  assert.equal(qatarDestinationOrigins('DPS', 'BAH').filter((x) => x === 'BAH').length, 1, 'home remains an exception');
  assert.throws(() => qatarDestinationOrigins('XXQ'), /valid airports/);
});

test('Explore hub option retains Qatar connections without changing ordinary map queries', () => {
  const basic = aviosMap({ to: 'MLE', cabin: 'business' });
  const hubs = aviosMap({ to: 'MLE', cabin: 'business', qatarHubs: true });
  assert.ok(hubs.places.length > basic.places.length);
  assert.ok(hubs.places.find((p) => p.code === 'BAH')?.options.some((o) => o.chart === 'qr'));
  assert.equal(aviosMap({ to: 'MLE', cabin: 'business' }), basic);
});

test('only matching Qatar quotes override chart prices and unavailable cabins remain unknown', () => {
  const option = aviosMap({ from: 'MAD', to: 'MLE', cabin: 'business' }).places
    .find((p) => p.code === 'MAD')!.options.find((o) => o.chart === 'qr')!;
  const quote = getQatarCalculator('MAD', 'MLE')!;
  const result = qatarMapOption(option, quote)!;
  assert.deepEqual(result.prices.business, { off: 65000, peak: 78000 });
  assert.equal(result.calculator?.offPeakDate, quote.samples.offPeak.date);
  assert.equal(qatarMapOption(option, undefined), null);
  assert.equal(qatarMapOption(option, { ...quote, origin: 'DOH' }), null);
  assert.equal(qatarMapOption(option, { ...quote, destination: 'DPS' }), null);
  const missing = { ...quote, samples: { ...quote.samples, peak: { ...quote.samples.peak, prices: { economy: 1 } } } };
  assert.deepEqual(qatarMapOption(option, missing)?.prices.business, { off: 65000 });
  const other = { ...option, chart: 'ba' };
  assert.equal(qatarMapOption(other, undefined), other);
});
