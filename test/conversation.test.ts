import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMessage } from '../server/ai/parser.ts';
import { mergeCriteria } from '../server/ai/offlineAgent.ts';
import { prepareQuery, type PreparedQuery } from '../server/ai/actions.ts';
import type { Criteria } from '../server/ai/types.ts';
import { TODAY } from './helpers.ts';

/** Feed a conversation through parse → merge → prepareQuery (no API calls) and return the query after each turn. */
function converse(turns: string[]): PreparedQuery[] {
  let c: Criteria | undefined;
  let pending: 'origin' | 'destination' | null = null;
  return turns.map((m) => {
    const p = parseMessage(m, { today: TODAY });
    c = mergeCriteria(c, p, pending);
    const q = prepareQuery(c);
    pending = q.missing ?? null;
    return q;
  });
}

test('refinements keep the route and stack filters', () => {
  const [a, b, c, d, e, f, g, h] = converse(['business from NYC to Tokyo in March', 'only nonstop', 'what about first?', 'and from Boston?', 'make it round trip, 10 nights', 'swap', 'one way', 'clear filters']);
  assert.deepEqual(a.query.origins, ['JFK', 'EWR', 'LGA']);
  assert.deepEqual(a.query.destinations, ['HND', 'NRT']);
  assert.deepEqual(a.query.cabins, ['business']);
  assert.equal(b.query.directOnly, true);
  assert.deepEqual(c.query.cabins, ['first']);
  assert.equal(c.query.directOnly, true, 'nonstop survives a cabin change');
  assert.deepEqual(d.query.origins, ['BOS']);
  assert.deepEqual(d.query.destinations, ['HND', 'NRT']);
  assert.deepEqual(e.query.roundTrip, { minNights: 10, maxNights: 10 });
  assert.deepEqual(f.query.origins, ['HND', 'NRT']);
  assert.deepEqual(f.query.destinations, ['BOS']);
  assert.equal(g.query.roundTrip, undefined);
  assert.equal(h.query.cabins, undefined);
  assert.equal(h.query.directOnly, undefined);
  assert.equal(h.query.startDate, '2027-03-01', 'clear filters keeps dates');
});

test('a missing origin is asked for and then filled in', () => {
  const [a, b, c] = converse(['Tokyo', 'from Madrid', 'in business next month']);
  assert.equal(a.missing, 'origin');
  assert.deepEqual(b.query.origins, ['MAD']);
  assert.deepEqual(b.query.destinations, ['HND', 'NRT']);
  assert.deepEqual(c.query.cabins, ['business']);
  assert.equal(c.query.startDate, '2026-12-01');
});

test('explore mode, then narrowing to a region', () => {
  const [a, b, c] = converse(['where can I fly from Madrid in business with Avios?', 'only in June', 'to Asia']);
  assert.equal(a.explore, true);
  assert.ok(a.query.destinations.length > 50);
  assert.ok(a.query.sources?.includes('iberia'));
  assert.equal(b.explore, true);
  assert.equal(b.query.startDate, '2027-06-01');
  assert.ok(c.query.destinations.includes('NRT'));
  assert.ok(!c.query.destinations.includes('LHR'));
  assert.ok(c.query.sources?.includes('iberia'), 'program filter is kept');
});

test('exact dates search ±3 days and a Spanish return date makes it a round trip', () => {
  const [a, b, c] = converse(['de Madrid a Nueva York el 15 de marzo', '¿y en business?', 'ida y vuelta volviendo el 25 de marzo']);
  assert.equal(a.query.startDate, '2027-03-12');
  assert.equal(a.query.endDate, '2027-03-18');
  assert.equal(a.highlightDate, '2027-03-15');
  assert.deepEqual(b.query.cabins, ['business']);
  assert.equal(c.query.roundTrip?.startDate, '2027-03-22');
  assert.equal(c.query.roundTrip?.endDate, '2027-03-28');
});

test('a new full route starts fresh, a bare destination replaces only the destination', () => {
  const [, b] = converse(['JFK to London round trip in June, 7 nights, for 2 people', 'Paris instead']);
  assert.deepEqual(b.query.origins, ['JFK']);
  assert.ok(b.query.destinations.includes('CDG'));
  assert.equal(b.query.minSeats, 2);
  assert.deepEqual(b.query.roundTrip, { minNights: 7, maxNights: 7 });
  const [, d] = converse(['business from NYC to Tokyo in March', 'economy from Madrid to Lima']);
  assert.deepEqual(d.query.origins, ['MAD']);
  assert.deepEqual(d.query.cabins, ['economy']);
  assert.equal(d.query.startDate, undefined, 'old dates do not leak into a fresh search');
});

test('themes expand to airport lists', () => {
  const [a] = converse(['beach destinations from Miami in first class next month']);
  assert.equal(a.explore, true);
  assert.ok(a.query.destinations.includes('CUN'));
});

test('suggestion chips parse into the intended refinements', () => {
  const base = 'business from NYC to Tokyo in March';
  const cases: [string, (q: PreparedQuery) => void][] = [
    ['Nonstop only', (q) => assert.equal(q.query.directOnly, true)],
    ['Make it round trip', (q) => assert.ok(q.query.roundTrip)],
    ['Swap direction', (q) => assert.deepEqual(q.query.destinations, ['JFK', 'EWR', 'LGA'])],
    ['Any cabin', (q) => assert.equal(q.query.cabins, undefined)],
    ['What about first?', (q) => assert.deepEqual(q.query.cabins, ['first'])],
    ['Solo directos', (q) => assert.equal(q.query.directOnly, true)],
    ['Hazlo ida y vuelta', (q) => assert.ok(q.query.roundTrip)],
    ['Al revés', (q) => assert.deepEqual(q.query.origins, ['HND', 'NRT'])],
    ['Cualquier cabina', (q) => assert.equal(q.query.cabins, undefined)],
    ['¿Y en primera?', (q) => assert.deepEqual(q.query.cabins, ['first'])],
    ['Next 6 months', (q) => assert.equal(q.query.startDate, TODAY)],
  ];
  for (const [chip, check] of cases) {
    const [, q] = converse([base, chip]);
    assert.doesNotThrow(() => check(q), chip);
  }
  const [, , q] = converse([base, 'under 60k', 'Any price']);
  assert.equal(q.query.maxMiles, undefined);
  const [, , q2] = converse([base, 'Nonstop only', 'Allow connections']);
  assert.ok(!q2.query.directOnly);
});
