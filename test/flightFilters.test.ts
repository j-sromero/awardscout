import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterFlightRows, matchesFlightFilters, type FlightFilters } from '../web/src/lib/flightFilters.ts';
import type { FlightRow } from '../server/search.ts';

test('origin filters allow multiple airports and clearing restores all rows', () => {
  const filters: FlightFilters = { cabins: [], sources: [], directOnly: false };
  const rows = ['MAD', 'CDG', 'LHR'].map((origin) => ({ origin, cabin: 'business', source: 'qatar', miles: 60000, direct: true } as FlightRow));
  assert.deepEqual(filterFlightRows(rows, filters), rows);
  assert.deepEqual(filterFlightRows(rows, { ...filters, origins: ['MAD'] }), [rows[0]]);
  assert.deepEqual(filterFlightRows(rows, { ...filters, origins: ['MAD', 'LHR'] }), [rows[0], rows[2]]);
  assert.deepEqual(filterFlightRows(rows, { ...filters, origins: [] }), rows);
  assert.deepEqual(filterFlightRows(rows, { ...filters, origins: ['MAD'], sources: ['iberia'] }), []);
});

test('program filters can include or exclude the selected programs', () => {
  const filters: FlightFilters = { cabins: [], sources: ['qatar', 'alaska'], directOnly: false };
  const rows = ['qatar', 'alaska', 'iberia'].map((source) => ({ origin: 'MAD', cabin: 'business', source, miles: 60000, direct: true } as FlightRow));
  assert.deepEqual(filterFlightRows(rows, filters), [rows[0], rows[1]]);
  assert.deepEqual(filterFlightRows(rows, { ...filters, sourceMode: 'include' }), [rows[0], rows[1]]);
  assert.deepEqual(filterFlightRows(rows, { ...filters, sourceMode: 'exclude' }), [rows[2]]);
  assert.deepEqual(filterFlightRows(rows, { ...filters, sources: [], sourceMode: 'exclude' }), rows);
});

test('flight filters apply consistently without a minimum-seat constraint', () => {
  const filters: FlightFilters = { cabins: ['business'], sources: ['qatar'], maxMiles: 70000, directOnly: false };
  const row = { cabin: 'business', source: 'qatar', miles: 60000, direct: true, seats: 2, seatsKnown: true } as FlightRow;
  assert.equal(matchesFlightFilters(row, filters), true);
  assert.equal(matchesFlightFilters({ ...row, seats: 0, seatsKnown: false }, filters), true);
  for (const change of [{ cabin: 'economy' as const }, { source: 'iberia' }, { miles: 70001 }]) {
    assert.equal(matchesFlightFilters({ ...row, ...change }, filters), false);
  }
});

test('minimum seats filters on bulk summary without changing its price', () => {
  const row = {
    key: 'qatar-business', availabilityId: 'availability-1', cabin: 'business', source: 'qatar',
    miles: 90000, taxes: 1, taxesCurrency: 'USD', taxesUsd: 1, seats: 3, seatsKnown: true,
    direct: false, airlines: ['QR'], trips: [
      { id: 'one-seat', miles: 90000, taxes: 2, taxesCurrency: 'USD', seats: 1, durationMin: 400, carriers: ['QR'], stops: 1 },
      { id: 'three-seats', miles: 180000, taxes: 3, taxesCurrency: 'USD', seats: 3, durationMin: 500, carriers: ['QR'], stops: 1 },
    ],
  } as FlightRow;
  const [matched] = filterFlightRows([row], { cabins: [], sources: [], directOnly: false, minSeats: 2 });
  assert.equal(matched.miles, 90000);
  assert.equal(matched.seats, 3);
  assert.equal(matched.taxes, 1);
  assert.equal(filterFlightRows([{ ...row, seats: 1 }], { cabins: [], sources: [], directOnly: false, minSeats: 2 }).length, 0);
  assert.equal(filterFlightRows([{ ...row, seats: 0, seatsKnown: false }], { cabins: [], sources: [], directOnly: false, minSeats: 2 }).length, 1);
});

test('nonstop projection uses the nonstop fare before applying price and seat filters', () => {
  const row = {
    key: 'MAD-JFK', miles: 57500, taxes: 120, taxesUsd: 120, seats: 2, seatsKnown: true,
    direct: true, cabin: 'business', source: 'american',
    nonstop: { miles: 267000, taxes: 46.09, taxesUsd: 46.09, taxesCurrency: 'USD',
      seats: 0, seatsKnown: false, airlines: ['AA'], valueUsd: 4318.09 },
  } as FlightRow;
  const filters: FlightFilters = { cabins: [], sources: [], directOnly: true };
  const [projected] = filterFlightRows([row], filters);
  assert.equal(projected.miles, 267000);
  assert.equal(projected.taxes, 46.09);
  assert.equal(projected.seatsKnown, false);
  assert.deepEqual(projected.airlines, ['AA']);
  assert.equal(filterFlightRows([row], { ...filters, maxMiles: 100000 }).length, 0);
  assert.equal(filterFlightRows([row], { ...filters, directOnly: false })[0], row);
  assert.equal(row.miles, 57500, 'toggling nonstop never mutates the original fare');
  assert.equal(filterFlightRows([{ ...row, nonstop: undefined }], filters).length, 0,
    'a direct-flight flag alone cannot validate a connecting summary fare');
});
