import { test } from 'node:test';
import assert from 'node:assert/strict';
import { annotateAffordability, effectiveSources, searchFlights, type FlightRow } from '../server/search.ts';
import { getSettings, updateSettings } from '../server/settings.ts';
import { parseMessage } from '../server/ai/parser.ts';

test('legacy bank filters are rejected rather than broadening a search', () => {
  assert.throws(() => effectiveSources({ origins: ['MAD'], destinations: ['HKG'], banks: ['revolut_es'] }), /no longer supported/);
  assert.deepEqual(effectiveSources({ origins: ['MAD'], destinations: ['HKG'], sources: ['iberia'] }), ['iberia']);
  assert.deepEqual(parseMessage('what are the transfer partners of Revolut?').banks, ['revolut_es']);
  assert.deepEqual(parseMessage('transfer partners amex spain').banks, ['amex_es']);
});

test('executing a legacy bank-filtered search fails explicitly', async () => {
  await assert.rejects(searchFlights({ origins: ['MAD'], destinations: ['HKG'], banks: ['amex_es'], noHistory: true }), /no longer supported/);
});

test('flight affordability ignores bank balances and uses programme balances', () => {
  const rows = [
    { source: 'delta', miles: 666 },
    { source: 'delta', miles: 667 },
    { source: 'eurobonus', miles: 800 },
    { source: 'eurobonus', miles: 801 },
    { source: 'qatar', miles: 1 },
  ] as FlightRow[];
  annotateAffordability(rows, { ...getSettings(), balances: { amex_es: 1000, delta: 666 } });
  assert.deepEqual(rows.map((r) => r.affordable?.map((a) => a.via) ?? []), [['delta'], [], [], [], []]);
});

test('saving programme balances preserves stored bank balances', () => {
  updateSettings({ balances: { amex_es: 1234, british: 50 } });
  const saved = updateSettings({ balances: { british: 100 } });
  assert.equal(saved.balances.amex_es, 1234);
  assert.equal(saved.balances.british, 100);
});
