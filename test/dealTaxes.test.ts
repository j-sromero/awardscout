import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { dealTaxesUsd } from '../web/src/lib/dealTaxes.ts';

test('deal taxes convert supported currencies to USD using reference rates', () => {
  assert.deepEqual(dealTaxesUsd('€100.00 EUR'), { amount: 108, converted: true });
  assert.deepEqual(dealTaxesUsd('£1,253.88 GBP'), { amount: 1253.88 * 1.27, converted: true });
  assert.deepEqual(dealTaxesUsd('د.إ1625.00 AED'), { amount: 1625 * 0.272, converted: true });
  assert.deepEqual(dealTaxesUsd('$241.49 USD'), { amount: 241.49, converted: false });
  assert.deepEqual(dealTaxesUsd('$100.00 CAD'), { amount: 72, converted: true });
});

test('unknown, ambiguous and malformed taxes are not represented as USD', () => {
  for (const value of [undefined, null, '', '$100', '$0.00 USD', '100 XYZ', '-100 USD', 'USD 10.00 or 20.00', 'USD 1.234,56', 'not provided']) {
    assert.equal(dealTaxesUsd(value), undefined, String(value));
  }
});
