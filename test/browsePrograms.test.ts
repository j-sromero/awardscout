import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BROWSE_PROGRAMS } from '../server/reference/browsePrograms.ts';
import { PROGRAMS } from '../server/reference/programs.ts';

test('browse selector matches the supplied Explore list without altering route-search programs', () => {
  const codes = BROWSE_PROGRAMS.map((p) => p.code);
  assert.equal(codes.length, 30);
  assert.equal(new Set(codes).size, codes.length);
  for (const code of ['livelo', 'porter', 'iberia', 'british', 'qatar', 'lifemiles', 'asiamiles']) {
    assert.ok(codes.includes(code), code);
  }
  for (const code of ['connectmiles', 'singapore', 'spirit']) {
    assert.ok(!codes.includes(code), code);
    assert.ok(PROGRAMS.some((p) => p.code === code), `${code} remains in route search`);
  }
});
