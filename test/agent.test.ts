import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { runOffline } from '../server/ai/offlineAgent.ts';
import { prepareQuery } from '../server/ai/actions.ts';
import { placeFromCode } from '../server/airports.ts';
import { cacheClear } from '../server/db.ts';
import { listWatches, deleteWatch } from '../server/watcher.ts';
import { updateSettings } from '../server/settings.ts';
import type { AgentEvent, AgentState, Widget } from '../server/ai/types.ts';
import { fixture, json, mockFetch, seatsRoute } from './helpers.ts';

async function say(message: string, state: AgentState) {
  const events: AgentEvent[] = [];
  const reply = await runOffline(message, state, (e) => events.push(e));
  return { reply, events, widget: <T extends Widget['type']>(t: T) => reply.widgets.find((w) => w.type === t) as Extract<Widget, { type: T }> | undefined };
}

beforeEach(() => {
  cacheClear();
  for (const w of listWatches()) deleteWatch(w.id);
  updateSettings({ homeAirports: [] });
});

test('assistant requests itinerary details for route-specific searches', () => {
  const criteria = { origins: [placeFromCode('MAD')!], destinations: [placeFromCode('JFK')!] };
  assert.equal(prepareQuery({ ...criteria, roundTrip: true }).query.includeTrips, true);
  assert.equal(prepareQuery(criteria).query.includeTrips, true);
});

test('offline agent: search, refresh on refinement, details, watch, reset', async () => {
  const calls = mockFetch(seatsRoute());
  let state: AgentState = {};

  const t1 = await say('business from Madrid to Tokyo in March', state);
  state = t1.reply.state;
  const fw = t1.widget('flights');
  assert.ok(fw, 'flights widget');
  assert.ok(fw.rows.length >= 3);
  assert.ok(fw.rows.every((r) => r.cabin === 'business'));
  assert.equal(fw.rows[0].miles, 70500);
  assert.match(t1.reply.text, /70\.5k/);
  assert.ok(t1.reply.suggestions.includes('Nonstop only'));
  assert.equal(calls.length, 1, 'one API call for MAD→HND,NRT');
  assert.ok(t1.events.some((e) => e.type === 'status'));

  const t2 = await say('Nonstop only', state);
  state = t2.reply.state;
  const fw2 = t2.widget('flights')!;
  assert.ok(fw2.rows.length >= 1 && fw2.rows.every((r) => r.direct));
  assert.equal(calls.length, 2, 'refinement re-queries current availability');

  const t3 = await say('what about economy?', state);
  state = t3.reply.state;
  assert.ok(t3.widget('flights')!.rows.every((r) => r.cabin === 'economy' && r.direct));
  assert.equal(calls.length, 3, 'cabin change re-queries current availability');

  const t4 = await say('Details for #1', state);
  state = t4.reply.state;
  const dw = t4.widget('details');
  assert.ok(dw, 'details widget');
  assert.ok(dw.trips.length >= 1);
  assert.match(t4.reply.text, /IB281/);
  assert.match(t4.reply.text, /iberia\.com/);
  assert.ok(calls.some((c) => c.url.includes('/trips/')));

  const t5 = await say('Watch this route', state);
  state = t5.reply.state;
  assert.equal(listWatches().length, 1);
  assert.ok(t5.widget('watch'));

  const t6 = await say('start over', state);
  assert.equal(t6.reply.state.criteria, undefined);
});

test('offline agent retains the requested seat count in flight details', async () => {
  mockFetch(seatsRoute());
  const search = await say('economy from Madrid to Tokyo in March for 2 passengers', {});
  assert.ok(search.reply.state.lastRows?.length);
  assert.equal(search.reply.state.lastRows[0].minSeats, 2);
  const details = await say('Details for #1', search.reply.state);
  assert.equal(details.widget('details')?.row?.minSeats, 2);
});

test('offline agent: asks for the origin, then remembers the home airport', async () => {
  mockFetch(seatsRoute());
  const t1 = await say('business to Tokyo in March', {});
  assert.equal(t1.reply.state.pending, 'origin');
  assert.equal(t1.widget('flights'), undefined);
  const t2 = await say('my home airport is Madrid', t1.reply.state);
  assert.ok(t2.widget('flights'), 'pending search continues after setting home');
  assert.match(t2.reply.text, /Madrid/);
  const t3 = await say('business to Tokyo in March', {});
  assert.ok(t3.widget('flights'), 'home airport is used for new conversations');
});

test('offline agent: search summaries stay factual even when a fare is far below the median', async () => {
  const sample = fixture<{ data: Record<string, unknown>[] }>('search-mad-tyo.json').data.find((r) => r.JMileageCostRaw === 70500);
  assert.ok(sample);
  const data = Array.from({ length: 6 }, (_, i) => {
    const miles = i === 0 ? 70500 : 200000;
    return {
      ...sample, ID: `factual-${i}`, Date: `2027-03-${String(i + 1).padStart(2, '0')}`,
      UpdatedAt: new Date().toISOString(),
      JMileageCost: String(miles), JMileageCostRaw: miles, JDirectMileageCost: miles, JDirectMileageCostRaw: miles,
    };
  });
  mockFetch((url) => url.hostname === 'seats.aero' && url.pathname.endsWith('/search')
    ? json({ data, count: data.length, hasMore: false, cursor: 1 }) : undefined);

  for (const message of ['business from Madrid to Tokyo in March', 'business de Madrid a Tokio en marzo']) {
    const result = await say(message, {});
    const rows = result.widget('flights')!.rows;
    assert.ok(rows.some((r) => r.deal === 'great'), 'exercise a fare previously given a promotional label');
    assert.match(result.reply.text, /70\.5k/);
    assert.doesNotMatch(result.reply.text, /great deals?|good deals?|chollos?|🔥/i);
    assert.equal(rows[0].chart?.off, 70500);
    assert.equal(rows[0].chart?.peak, 103500);
  }
});

test('offline agent: answers in Spanish and handles no-results gracefully', async () => {
  mockFetch(seatsRoute());
  const r = await say('primera de Madrid a Tokio en marzo solo directos', {});
  assert.equal(r.reply.state.lang, 'es');
  assert.match(r.reply.text, /No he encontrado/);
  assert.ok(r.reply.suggestions.includes('Vigila esta ruta'));
});

test('offline agent: info intents need no API calls', async () => {
  const calls = mockFetch();
  for (const m of ['hola', 'help', 'what are the transfer partners of Chase?', 'how much is aeroplan worth', 'quota', 'show my alerts']) {
    const r = await say(m, {});
    assert.ok(r.reply.text.length > 10, m);
  }
  assert.equal(calls.length, 0);
});

test('assistant reports removed bank features without searching', async () => {
  const calls = mockFetch();
  for (const message of ['business from Madrid to Tokyo with Amex points', 'what are the transfer partners of Chase?']) {
    const r = await say(message, {});
    assert.match(r.reply.text, /no longer supported/);
    assert.equal(r.reply.widgets.length, 0);
  }
  assert.equal(calls.length, 0);
});

test('offline agent: API errors become friendly messages', async () => {
  mockFetch(() => new Response(JSON.stringify({ message: 'nope' }), { status: 401 }));
  const r = await say('business from Madrid to Tokyo in March', {});
  assert.match(r.reply.text, /rejected the API key/);
});
