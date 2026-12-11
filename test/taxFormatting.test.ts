import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fmtTaxText } from '../web/src/lib/format.ts';

test('euro tax text omits the redundant currency code without changing amounts', () => {
  assert.equal(fmtTaxText('€755.03 EUR'), '€755.03');
  assert.equal(fmtTaxText('+ €1,755.03 EUR'), '+ €1,755.03');
  assert.equal(fmtTaxText('€755,03 EUR'), '€755,03');
  assert.equal(fmtTaxText('€42.51'), '€42.51');
});

test('tax text preserves currency codes without a matching euro symbol', () => {
  for (const text of ['755.03 EUR', '$320.10 USD', 'CA$42.51 CAD', 'Unknown', '']) {
    assert.equal(fmtTaxText(text), text);
  }
});
