import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseReleaseRows } from '../server/reference/releaseSchema.ts';
import snapshot from '../server/reference/releases.json' with { type: 'json' };
import { combinedReleases, horizonDate, monthCells, releaseMonth } from '../server/reference/releaseCalendar.ts';

const row = { carrier_iata: 'IB', carrier_name: 'Iberia', days_out: 357, latest_date: '2027-11-30' };

test('combined calendar includes every carrier once at its maximum horizon across programs', () => {
  const combined = combinedReleases(snapshot.programs);
  const all = Object.values(snapshot.programs).flat();
  assert.equal(combined.length, new Set(all.map((r) => r.carrier)).size);
  for (const carrier of combined) {
    const observations = all.filter((r) => r.carrier === carrier.carrier);
    assert.equal(carrier.daysOut, Math.max(...observations.map((r) => r.daysOut)));
    assert.equal(carrier.latestDate, observations.filter((r) => r.daysOut === carrier.daysOut)
      .map((r) => r.latestDate).sort().at(-1));
  }
  assert.deepEqual(combinedReleases({}), []);
});
test('calendar horizons move with today and handle leap days and year boundaries', () => {
  assert.equal(horizonDate('2026-12-10', 357), '2027-12-02');
  assert.equal(horizonDate('2026-12-11', 357), '2027-12-03');
  assert.equal(horizonDate('2028-02-28', 1), '2028-02-29');
  assert.equal(horizonDate('2027-12-31', 1), '2028-01-01');
  assert.equal(releaseMonth('2026-12-10').toISOString().slice(0, 10), '2027-10-01');
  assert.equal(releaseMonth('2026-12-10', 3).toISOString().slice(0, 10), '2028-01-01');
});

test('calendar grids start on Monday and include every day exactly once', () => {
  const cells = monthCells(new Date('2028-02-01T00:00:00Z'));
  assert.equal(cells.length, 42);
  assert.equal(cells[0], null);
  assert.equal(cells[1], '2028-02-01');
  assert.equal(cells.filter(Boolean).length, 29);
  assert.equal(new Set(cells.filter(Boolean)).size, 29);
});
test('release import preserves days ahead and latest dates independently', () => {
  assert.deepEqual(parseReleaseRows({ rows: [row] }), [
    { carrier: 'IB', name: 'Iberia', daysOut: 357, latestDate: '2027-11-30' },
  ]);
  assert.deepEqual(parseReleaseRows({ rows: [] }), []);
});

test('release import rejects malformed, duplicate and impossible observations', () => {
  for (const bad of [null, {}, { rows: null }, { rows: [null] },
    { rows: [{ ...row, days_out: -1 }] }, { rows: [{ ...row, days_out: '357' }] },
    { rows: [{ ...row, latest_date: '2027-02-30' }] }, { rows: [{ ...row, carrier_iata: '' }] },
    { rows: [{ ...row, carrier_name: '' }] }, { rows: [row, row] }]) {
    assert.throws(() => parseReleaseRows(bad), /Invalid|Duplicate/);
  }
});

test('saved snapshot covers every program in the source selector and has valid carrier observations', () => {
  assert.equal(Object.keys(snapshot.programs).length, 30);
  assert.equal(snapshot.source, 'https://seats.aero/tools/releases');
  assert.ok(Number.isFinite(Date.parse(snapshot.capturedAt)));
  for (const rows of Object.values(snapshot.programs)) {
    assert.deepEqual(parseReleaseRows({ rows: rows.map((r) => ({
      carrier_iata: r.carrier, carrier_name: r.name, days_out: r.daysOut, latest_date: r.latestDate,
    })) }), rows);
  }
  assert.ok(snapshot.programs.iberia.some((r) => r.carrier === 'IB'));
  assert.ok(snapshot.programs.aeroplan.some((r) => r.carrier === 'LH'));
});
