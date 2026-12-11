import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterLiveCabins } from '../web/src/lib/liveCabins.ts';
import type { SeatsLiveFlight } from '../server/seatsLiveSearchTypes.ts';

const flights: SeatsLiveFlight[] = ['economy', 'Premium Economy', 'premium_economy', 'business', 'first'].map((cabin) => ({
  origin: 'PEK', destination: 'AMS', cabin, departs_at: '2027-05-25 10:00', arrives_at: '2027-05-25 16:00',
  stops: 0, flights: 'KL898', miles_price: 30000, mileage_program: 'flyingblue',
  operating_carriers: ['KL'], duration_minutes: 720, minutes_old: 3,
}));

test('live dialog respects selected cabins and premium cabin aliases', () => {
  assert.deepEqual(filterLiveCabins(flights, ['premium', 'business']).map((flight) => flight.cabin),
    ['Premium Economy', 'premium_economy', 'business']);
  assert.deepEqual(filterLiveCabins(flights, ['business']).map((flight) => flight.cabin), ['business']);
  assert.deepEqual(filterLiveCabins(flights.slice(0, 1), ['business']), []);
});

test('no selected cabin keeps all returned cabins without changing the source results', () => {
  assert.equal(filterLiveCabins(flights, []), flights);
  assert.equal(filterLiveCabins(flights), flights);
  assert.equal(flights.length, 5);
});
