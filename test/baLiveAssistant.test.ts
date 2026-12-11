// The assistant's live BA tool (LLM) and intent (offline engine), with a fake avios-cli bridge.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { BA_LIVE, setBaRunner, type BaRunner } from '../server/baLive.ts';
import { executeTool, type ToolContext } from '../server/ai/tools.ts';
import { runOffline } from '../server/ai/offlineAgent.ts';
import { parseMessage } from '../server/ai/parser.ts';
import { placeFromCode } from '../server/airports.ts';
import type { AgentEvent, AgentState, Widget } from '../server/ai/types.ts';
import { fixture, TODAY } from './helpers.ts';

const monthAhead = (n = 1) => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
const monthWord = (m: string, lang: 'en' | 'es' = 'en') => new Date(`${m}-01T12:00:00Z`).toLocaleDateString(lang === 'es' ? 'es-ES' : 'en-US', { month: 'long', timeZone: 'UTC' });
/** The recorded January fixture moved to whichever month was asked for, so tests don't depend on today's date. */
const calendarFor = (month: string) => JSON.parse(JSON.stringify({ ok: true, version: '0.6.1', fetchedAt: new Date().toISOString(), ...fixture('ba-calendar.json') }).replaceAll('2027-01', month));

function fakeBridge(reply: (args: string[]) => unknown = (a) => calendarFor(a[3])) {
  const calls: string[][] = [];
  setBaRunner((async (args) => { calls.push(args); return reply(args); }) as BaRunner);
  return calls;
}
const ctx = (): ToolContext => ({ state: {}, lang: 'en', emit: () => {}, widgets: [] });
const offline = async (text: string, state: AgentState = {}) => {
  const events: AgentEvent[] = [];
  const reply = await runOffline(text, state, (e) => events.push(e));
  return { reply, events, card: reply.widgets.find((w): w is Extract<Widget, { type: 'ba_live' }> => w.type === 'ba_live') };
};

beforeEach(() => {
  Object.assign(BA_LIVE, { cooldownMs: 0, blockedPauseMs: 60_000, cacheMs: 60_000, maxQueue: 2 });
  setBaRunner(async () => { throw new Error('test did not set a bridge runner'); });
});

test('ba_live_availability: resolves city names to BA codes, summarizes every cabin and pushes a compact card', async () => {
  const calls = fakeBridge();
  const month = monthAhead();
  const c = ctx();
  const r = await executeTool('ba_live_availability', { origin: 'London', destination: 'Madrid', month }, c) as Record<string, any>;
  assert.deepEqual(calls, [['calendar', 'LON', 'MAD', month]]);
  assert.equal(r.route, 'LON-MAD');
  assert.equal(r.best_by_cabin.economy.avios, 13000);
  assert.equal(r.best_by_cabin.business.date, `${month}-02`);
  assert.equal(r.best_by_cabin.business.peak, true);
  assert.deepEqual(r.days_with_seats, { economy: 2, business: 1 });
  assert.deepEqual(r.days.map((d: { date: string }) => d.date), [`${month}-02`, `${month}-05`]);
  assert.match(r.note, /before taxes/);

  assert.equal(c.widgets.length, 1);
  const w = c.widgets[0];
  assert.ok(w.type === 'ba_live');
  assert.deepEqual([w.origin, w.destination, w.month, w.cabin], ['LON', 'MAD', month, 'economy']);
  assert.equal(w.days.length, 2, 'only days with seats are stored');
  assert.equal(w.flights, undefined, 'no flight list without a date');
  assert.ok(!JSON.stringify(w).includes('segments'), 'full journeys stay out of conversation storage');
});

test('ba_live_availability: a date lists that day’s flights; the focused cabin narrows the per-day list', async () => {
  fakeBridge();
  const month = monthAhead(2);
  const c = ctx();
  const r = await executeTool('ba_live_availability', { origin: 'LON', destination: 'MAD', date: `${month}-05`, cabin: 'economy' }, c) as Record<string, any>;
  assert.equal(r.month, month, 'the month comes from the date');
  assert.ok(r.days.every((d: Record<string, unknown>) => d.economy && !d.business));
  assert.equal(r.flights_on_date.length, 2);
  const w = c.widgets[0];
  assert.ok(w.type === 'ba_live' && w.date === `${month}-05` && w.flights?.length === 2);
  assert.equal(w.flights![0].cabins.business?.voucherOnly, true);
  assert.equal(w.flights![1].cabins.economy?.estimate, true, 'the Iberia flight is a partner-chart estimate');
  assert.deepEqual(w.flights![1].operators, ['IB']);
});

test('ba_live_availability: bridge errors come back as codes with a hint, and nothing is shown', async () => {
  fakeBridge(() => ({ ok: false, error: { code: 'not_logged_in', message: 'Not logged in to BA' } }));
  const c = ctx();
  const r = await executeTool('ba_live_availability', { origin: 'LON', destination: 'MAD' }, c) as Record<string, any>;
  assert.equal(r.error, 'not_logged_in');
  assert.match(r.hint, /npm run avios-login ba/);
  assert.equal(c.widgets.length, 0);
});

test('ba_live_availability: regions are rejected before any search, and only two live searches run per message', async () => {
  const calls = fakeBridge();
  const c = ctx();
  const bad = await executeTool('ba_live_availability', { origin: 'Europe', destination: 'MAD' }, c) as Record<string, any>;
  assert.equal(bad.error, 'invalid');
  assert.equal(calls.length, 0);
  for (const n of [1, 2]) assert.equal((await executeTool('ba_live_availability', { origin: 'LON', destination: 'MAD', month: monthAhead(n) }, c) as Record<string, unknown>).error, undefined);
  const third = await executeTool('ba_live_availability', { origin: 'LON', destination: 'MAD', month: monthAhead(3) }, c) as Record<string, any>;
  assert.equal(third.error, 'limit');
  assert.equal(calls.length, 2);
});

test('parser: live BA intent only on explicit asks (EN/ES), without breaking "I live in…"', () => {
  const p = (s: string) => parseMessage(s, { today: TODAY });
  for (const s of [
    'live BA seats London to Madrid in December',
    'check British Airways live LHR to MAD on 12 December in business',
    'real-time availability London Madrid on BA',
    'check ba.com for London to Madrid in January',
    'disponibilidad en tiempo real de BA de Madrid a Londres en enero',
    'mira en vivo en British de Londres a Madrid',
    'check that live on BA',
  ]) assert.equal(p(s).intent, 'ba_live', s);
  const es = p('mira en vivo en British de Londres a Madrid');
  assert.deepEqual([es.origins.map((x) => x.key), es.destinations.map((x) => x.key)], [['LON'], ['MAD']], '"en vivo en" is not "I live in"');
  assert.equal(p('I live in Madrid').intent, 'set_home');
  assert.equal(p('vivo en Madrid').intent, 'set_home');
  assert.notEqual(p('is this data live?').intent, 'ba_live');
  assert.notEqual(p('live music in London').intent, 'ba_live');
  assert.equal(p('business from London to Madrid in December').intent, 'flight', 'plain searches stay on seats.aero');
});

test('offline assistant: "live BA seats…" runs one live month and describes it', async () => {
  const month = monthAhead();
  const calls = fakeBridge();
  const { reply, card, events } = await offline(`live BA seats London to Madrid in ${monthWord(month)}`);
  assert.deepEqual(calls, [['calendar', 'LON', 'MAD', month]]);
  assert.ok(card && card.month === month);
  assert.match(reply.text, /Live on British Airways/);
  assert.match(reply.text, /Economy\*\*: from \*\*13,000\*\* Avios/);
  assert.match(reply.text, /Business\*\*: from \*\*24,500\*\* Avios.*peak/);
  assert.doesNotMatch(reply.text, /Iberia flights are estimates/, 'both bests are BA-operated, so no estimate note');
  assert.ok(events.some((e) => e.type === 'status' && /British Airways live/.test(e.text)));
  assert.equal(parseMessage(reply.suggestions[0], { today: TODAY }).intent, 'ba_live', 'the next-month suggestion stays live');
  assert.equal(reply.state.criteria?.destinations[0].key, 'MAD', 'follow-ups keep the route');
});

test('offline assistant: an exact day with no seats in the cabin points to the nearest day', async () => {
  const month = monthAhead();
  fakeBridge();
  const { reply, card } = await offline(`live BA seats London to Madrid on ${monthWord(month)} 5 in business`);
  assert.ok(card?.date === `${month}-05` && card.flights?.length === 2);
  assert.match(reply.text, /No Business reward seats on \*\*[^*]+\*\*\. Nearest: \*\*[^*]+\*\* from 24,500 Avios/);
});

test('offline assistant: Spanish, follow-ups on the previous route, and friendly errors', async () => {
  const month = monthAhead();
  fakeBridge();
  const es = await offline(`plazas en vivo en BA de Londres a Madrid en ${monthWord(month, 'es')}`);
  assert.match(es.reply.text, /En vivo en British Airways/);
  assert.ok(es.card);

  const calls = fakeBridge();
  const prev: AgentState = { criteria: { origins: [placeFromCode('LHR')!], destinations: [placeFromCode('BCN')!] } };
  const follow = await offline('check that live on BA', prev);
  assert.deepEqual(calls[0].slice(1, 3), ['LHR', 'BCN']);
  assert.ok(follow.card);

  fakeBridge(() => ({ ok: false, error: { code: 'not_installed', message: 'avios-cli not found' } }));
  const err = await offline('live BA seats London to Madrid');
  assert.equal(err.card, undefined);
  assert.match(err.reply.text, /pipx install avios-cli/);

  const none = await offline('live BA seats', {});
  assert.match(none.reply.text, /Which route/);
});

/** The fixture flown the other way (destination → origin), as the bridge's return leg. */
const reversedFor = (month: string) => {
  const c = calendarFor(month);
  return { ...c, origin: c.destination, destination: c.origin, originCity: c.destinationCity, destinationCity: c.originCity };
};
/** Calendar replies for one-way (`calendar O D M`) and return (`calendar O D M RM`) searches. */
const tripReply = (inbound: (month: string) => unknown = reversedFor) => (a: string[]) => (a[4] ? { ...calendarFor(a[3]), return: inbound(a[4]) } : calendarFor(a[3]));

test('ba_live_availability: return_month searches both ways in one run and prices the cheapest round trip', async () => {
  const calls = fakeBridge(tripReply());
  const [month, back] = [monthAhead(1), monthAhead(2)];
  const c = ctx();
  const r = await executeTool('ba_live_availability', { origin: 'London', destination: 'Madrid', month, return_month: back }, c) as Record<string, any>;
  assert.deepEqual(calls, [['calendar', 'LON', 'MAD', month, back]]);
  assert.equal(r.return.route, 'MAD-LON');
  assert.equal(r.return.month, back);
  assert.deepEqual(r.cheapest_round_trip_by_cabin.economy, { avios: 26000, out: `${month}-05`, back: `${back}-05`, out_flight: 'BA0456', back_flight: 'BA0456' });
  assert.equal(r.cheapest_round_trip_by_cabin.business.avios, 49000);
  assert.match(r.note, /two live calendar cards/);

  assert.equal(c.widgets.length, 2);
  const [out, ret] = c.widgets;
  assert.ok(out.type === 'ba_live' && ret.type === 'ba_live');
  assert.deepEqual([out.origin, out.returnMonth, out.leg, out.roundTrip?.economy?.avios], ['LON', back, undefined, 26000]);
  assert.deepEqual([ret.origin, ret.destination, ret.month, ret.leg, ret.outboundMonth], ['MAD', 'LON', back, 'return', month]);

  const early = await executeTool('ba_live_availability', { origin: 'LON', destination: 'MAD', month: back, return_month: month }, ctx()) as Record<string, any>;
  assert.equal(early.error, 'invalid', 'a return month before the outbound is refused');
});

test('offline assistant: round trips search the way back (EN/ES), and a failed return keeps the outbound', async () => {
  const [month, back] = [monthAhead(1), monthAhead(2)];
  let calls = fakeBridge(tripReply());
  const en = await offline(`live BA seats London to Madrid in ${monthWord(month)}, returning in ${monthWord(back)}`);
  assert.deepEqual(calls, [['calendar', 'LON', 'MAD', month, back]]);
  assert.equal(en.reply.widgets.filter((w) => w.type === 'ba_live').length, 2);
  assert.match(en.reply.text, /Cheapest round trip/);
  assert.match(en.reply.text, /Economy\*\*: \*\*26,000\*\* Avios/);
  assert.match(en.reply.text, /\*\*Return\*\* · \*\*Madrid \(MAD\) → London \(LON\)\*\*/);
  assert.equal(en.reply.text.match(/Seats are live from BA/g)?.length, 1, 'one footer for both legs');
  assert.ok(en.events.some((e) => e.type === 'status' && /both ways/.test(e.text)));

  calls = fakeBridge(tripReply());
  const es = await offline(`plazas en vivo en BA de Londres a Madrid ida y vuelta en ${monthWord(month, 'es')}`);
  assert.deepEqual(calls, [['calendar', 'LON', 'MAD', month, month]], 'a round trip with no return month comes back the same month');
  assert.match(es.reply.text, /Ida y vuelta más barata/);
  assert.match(es.reply.text, /\*\*Vuelta\*\* · /);

  fakeBridge(tripReply(() => ({ ok: false, error: { code: 'timeout', message: 'avios-cli took longer than 150 s' } })));
  const half = await offline(`live BA seats London to Madrid in ${monthWord(month)}, returning in ${monthWord(back)}`);
  assert.equal(half.reply.widgets.filter((w) => w.type === 'ba_live').length, 1);
  assert.match(half.reply.text, /Live on British Airways/);
  assert.match(half.reply.text, /\*\*Return\*\* couldn't be checked/);
});

/** Bridge replies for both commands: `calendar O D M [RM]` (BA) and `live PROGRAMME O D M [RM]`. */
const anyLiveReply = (a: string[]) => calendarFor(a[0] === 'live' ? a[4] : a[3]);

test('parser: a live ask that names only Iberia or Finnair goes to that programme', () => {
  const p = (s: string) => parseMessage(s, { today: TODAY });
  for (const [s, prog] of [
    ['live Iberia seats Madrid to New York in December', 'iberia'],
    ['plazas en vivo en Iberia de Madrid a Nueva York en diciembre', 'iberia'],
    ['check iberia.com for Madrid to London in January', 'iberia'],
    ['live Finnair seats Helsinki to Tokyo', 'finnair'],
    ['live BA seats London to Madrid on Iberia flights', undefined],
    ['live BA seats London to Madrid', undefined],
  ] as const) {
    const q = p(s);
    assert.deepEqual([q.intent, q.liveProgramme], ['ba_live', prog], s);
  }
});

test('offline assistant: "live Iberia seats…" searches Iberia’s finder and says so', async () => {
  const month = monthAhead();
  const calls = fakeBridge(anyLiveReply);
  const { reply, card, events } = await offline(`live Iberia seats London to Madrid in ${monthWord(month)}`);
  assert.deepEqual(calls, [['live', 'iberia', 'LON', 'MAD', month]]);
  assert.equal(card?.programme, 'iberia');
  assert.match(reply.text, /Live on Iberia/);
  assert.match(reply.text, /Economy is the Basic fare/);
  assert.doesNotMatch(reply.text, /British Airways|\bBA\b/);
  assert.ok(events.some((e) => e.type === 'status' && /Checking Iberia live/.test(e.text)));
  assert.equal(parseMessage(reply.suggestions[0], { today: TODAY }).liveProgramme, 'iberia', 'the next-month suggestion stays on Iberia');

  fakeBridge(() => ({ ok: false, error: { code: 'not_logged_in', message: 'No Iberia login saved.' } }));
  const es = await offline('plazas en vivo en Iberia de Madrid a Londres');
  assert.match(es.reply.text, /Falta la sesión de Iberia/);
  assert.match(es.reply.text, /npm run avios-login iberia/);
});

test('offline assistant: Finnair is explained, with a prefilled finnair.com award search and no live run', async () => {
  const calls = fakeBridge(anyLiveReply);
  const { reply, card } = await offline('live Finnair seats Helsinki to London on 12 December');
  assert.equal(calls.length, 0);
  assert.equal(card, undefined);
  assert.match(reply.text, /can't search Finnair live/);
  assert.match(reply.text, /avios-cli has no Finnair reward search/);
  assert.match(reply.text, /one way/);
  const url = /\((https:\/\/www\.finnair\.com\/[^)]+)\)/.exec(reply.text)?.[1];
  assert.ok(url, reply.text);
  const json = JSON.parse(new URL(url).searchParams.get('json')!);
  assert.equal(json.flights.length, 1);
  assert.deepEqual([json.flights[0].origin, json.flights[0].destination], ['HEL', 'LON']);
  assert.match(json.flights[0].departureDate, /^\d{4}-12-12$/);
  assert.equal(json.isAward, true);
  assert.match(reply.suggestions[0], /Live Iberia seats HEL to LON/);
});

test('ba_live_availability: programme iberia searches Iberia; finnair returns a link and runs nothing', async () => {
  const month = monthAhead();
  const calls = fakeBridge(anyLiveReply);
  const c = ctx();
  const r = await executeTool('ba_live_availability', { origin: 'London', destination: 'Madrid', month, programme: 'iberia' }, c) as Record<string, any>;
  assert.deepEqual(calls, [['live', 'iberia', 'LON', 'MAD', month]]);
  assert.deepEqual([r.programme, r.source], ['iberia', 'Iberia reward flight finder (live)']);
  assert.match(r.note, /Basic fare/);
  assert.equal(c.widgets[0].type === 'ba_live' && c.widgets[0].programme, 'iberia');

  const fin = await executeTool('ba_live_availability', { origin: 'HEL', destination: 'LON', date: `${month}-03`, programme: 'finnair' }, c) as Record<string, any>;
  assert.equal(fin.error, 'unsupported');
  assert.match(fin.finnair_award_search_url, /^https:\/\/www\.finnair\.com\/gb-en\/booking\/flight-selection\?json=/);
  assert.deepEqual(JSON.parse(new URL(fin.finnair_award_search_url).searchParams.get('json')!), {
    flights: [{ origin: 'HEL', destination: 'LON', departureDate: `${month}-03` }],
    cabin: 'MIXED', adults: 1, c15s: 0, children: 0, infants: 0, isAward: true,
  });
  assert.match(fin.hint, /not Finnair Plus/);
  assert.equal(calls.length, 1);
  assert.equal(c.widgets.length, 1);

  const invalidMonth = await executeTool('ba_live_availability', { origin: 'HEL', destination: 'LON', month: '2027-13', programme: 'finnair' }, c) as Record<string, unknown>;
  assert.equal(invalidMonth.error, 'invalid');
  assert.equal(invalidMonth.finnair_award_search_url, undefined);
  assert.equal(calls.length, 1);

  assert.equal((await executeTool('ba_live_availability', { origin: 'LON', destination: 'MAD', programme: 'qantas' }, c) as Record<string, any>).error, 'invalid');

  fakeBridge(() => ({ ok: false, error: { code: 'not_logged_in', message: 'No Iberia login saved.' } }));
  const err = await executeTool('ba_live_availability', { origin: 'MAD', destination: 'LON', programme: 'iberia' }, ctx()) as Record<string, any>;
  assert.equal(err.error, 'not_logged_in');
  assert.match(err.hint, /The Iberia login is missing.*npm run avios-login iberia/);
});
