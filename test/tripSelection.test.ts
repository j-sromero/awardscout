import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectDetailTrips } from '../web/src/lib/tripSelection.ts';
import type { TripSummary } from '../server/search.ts';

const direct: TripSummary = {
  id: 'KL898', cabin: 'business', miles: 354000, seats: 2, taxes: 307, taxesCurrency: 'USD',
  departsAt: '2027-05-21T10:55:00Z', arrivesAt: '2027-05-21T17:20:00Z', durationMin: 745,
  stops: 0, connections: [], flightNumbers: ['KL898'], carriers: ['KL'], aircraft: [], fareClasses: [],
};
test('three-passenger details omit the two-seat direct and summarize a matching itinerary', () => {
  const connection = { ...direct, id: 'connection', seats: 9, miles: 505500, taxes: 325.39 };
  const result = selectDetailTrips([direct, connection], 'business', 3);
  assert.deepEqual(result.trips, [connection]);
  assert.equal(result.cheapest, connection);
  assert.equal(selectDetailTrips([direct], 'business', 2).cheapest, direct);
});
test('cabin filtering, no matches and unknown seat counts preserve intended behavior', () => {
  assert.deepEqual(selectDetailTrips([direct], 'first', 3), { trips: [], cheapest: undefined });
  assert.deepEqual(selectDetailTrips([direct], 'business', 3), { trips: [], cheapest: undefined });
  const unknown = { ...direct, seats: 0 };
  assert.equal(selectDetailTrips([unknown], 'business', 3).cheapest, unknown);
  assert.equal(selectDetailTrips([direct]).cheapest, direct);
});

test('nonstop details exclude cheaper connections from both itinerary list and summary', () => {
  const nonstop = { ...direct, miles: 267000 };
  const connection = { ...direct, id: 'via-LHR', stops: 1, miles: 57500 };
  const result = selectDetailTrips([connection, nonstop], 'business', 1, 0);
  assert.deepEqual(result.trips, [nonstop]);
  assert.equal(result.cheapest?.miles, 267000);
  assert.equal(selectDetailTrips([connection], 'business', 1, 0).cheapest, undefined);
});
