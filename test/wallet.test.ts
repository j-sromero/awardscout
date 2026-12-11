import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kvSet } from '../server/db.ts';
import { getSettings, updateSettings, updateWallet } from '../server/settings.ts';

test('wallet migration, selection and updates preserve unrelated balances', () => {
  kvSet('settings', { balances: { british: 123, amex_es: 900, flyingblue: 40 } });
  assert.deepEqual(new Set(getSettings().walletPrograms), new Set(['british', 'flyingblue']));
  let settings = updateWallet({ add: 'finnair' });
  assert.ok(settings.walletPrograms?.includes('finnair'));
  assert.equal(settings.balances.finnair, undefined);
  settings = updateWallet({ balances: { british: 0, finnair: 700 } });
  assert.equal(settings.balances.british, 0);
  assert.equal(settings.balances.finnair, 700);
  assert.equal(settings.balances.flyingblue, 40);
  assert.equal(settings.balances.amex_es, 900);
  assert.ok(settings.walletPrograms?.includes('british'));
  settings = updateWallet({ remove: 'finnair' });
  assert.equal(settings.balances.finnair, undefined);
  assert.ok(!settings.walletPrograms?.includes('finnair'));
  assert.throws(() => updateWallet({ balances: { finnair: 9 } }), /not in the wallet/);
  assert.throws(() => updateWallet({ balances: { british: -1 } }), /Invalid programme balance/);
  assert.throws(() => updateWallet({ add: 'amex_es' }), /Unknown mileage programme/);
  updateSettings({ walletPrograms: [] });
  assert.deepEqual(getSettings().walletPrograms, []);
});

test('household balances count towards the wallet and keep the personal figure for display', () => {
  kvSet('settings', { balances: { british: 100, iberia: 50 }, walletPrograms: ['british', 'iberia', 'finnair'] });
  let settings = updateWallet({ balances: { british: 12000, iberia: 3000, finnair: 700 }, households: { british: 45000, iberia: 0 } });
  assert.deepEqual(settings.balances, { british: 45000, iberia: 3000, finnair: 700 });
  assert.deepEqual(settings.householdBalances, { british: { personal: 12000, household: 45000 } });
  // The household balance takes precedence even when it is below the personal one.
  settings = updateWallet({ balances: { iberia: 3000 }, households: { iberia: 1000 } });
  assert.equal(settings.balances.iberia, 1000);
  assert.deepEqual(settings.householdBalances?.iberia, { personal: 3000, household: 1000 });
  assert.equal(getSettings().balances.iberia, 1000);
  assert.deepEqual(getSettings().householdBalances?.iberia, { personal: 3000, household: 1000 });
  // A refresh without a household (left the household) drops the breakdown; other accounts keep theirs.
  settings = updateWallet({ balances: { iberia: 3200 } });
  assert.equal(settings.balances.iberia, 3200);
  assert.equal(settings.householdBalances?.iberia, undefined);
  assert.deepEqual(settings.householdBalances?.british, { personal: 12000, household: 45000 });
  // A balance saved another way supersedes the stale breakdown.
  settings = updateSettings({ balances: { ...settings.balances, british: 500 } });
  assert.equal(settings.balances.british, 500);
  assert.equal(settings.householdBalances?.british, undefined);
  updateWallet({ balances: { british: 12000 }, households: { british: 45000 } });
  settings = updateWallet({ remove: 'british' });
  assert.equal(settings.balances.british, undefined);
  assert.equal(settings.householdBalances?.british, undefined);
  assert.throws(() => updateWallet({ balances: { iberia: 1 }, households: { finnair: 5 } }), /no matching personal balance/);
  assert.throws(() => updateWallet({ balances: { iberia: 1 }, households: { iberia: -5 } }), /Invalid household balance/);
});
