import { test } from 'node:test';
import assert from 'node:assert/strict';
import { itineraryDuration, layoverDuration } from '../web/src/lib/flightDuration.ts';
import type { TripSegment, TripSummary } from '../server/search.ts';

test('itinerary duration shows provided valid times and respects nonstop filtering', () => {
  const trip = (durationMin: number, stops: number) => ({ durationMin, stops } as TripSummary);
  const trips = [trip(480, 0), trip(570, 1), trip(0, 0), trip(NaN, 0)];
  assert.equal(itineraryDuration(trips, false), '8h – 9h 30m');
  assert.equal(itineraryDuration(trips, true), '8h');
  assert.equal(itineraryDuration([trip(570, 1)], true), null);
  assert.equal(itineraryDuration(undefined, false), null);
});

test('layovers use UTC when available and same-airport local times otherwise', () => {
  const arrival = { destination: 'DOH', arrivesAt: '2026-12-08T23:15:00' } as TripSegment;
  const departure = { origin: 'DOH', departsAt: '2026-12-09T01:45:00' } as TripSegment;
  assert.equal(layoverDuration(arrival, departure), 150);
  assert.equal(layoverDuration({ ...arrival, arrivesAtUtc: '2026-12-08T20:15:00Z' },
    { ...departure, departsAtUtc: '2026-12-08T22:45:00Z' }), 150);
  assert.equal(layoverDuration(arrival, { ...departure, origin: 'DXB' }), undefined);
  assert.equal(layoverDuration(arrival, { ...departure, departsAt: 'invalid' }), undefined);
  assert.equal(layoverDuration(arrival, { ...departure, departsAt: '2026-12-08T22:00:00' }), undefined);
});
