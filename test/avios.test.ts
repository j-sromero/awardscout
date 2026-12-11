import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aviosQuote, chartForRow, CHART_BY_ID, sectorBand, aviosCharts } from '../server/avios.ts';
import { parseMessage } from '../server/ai/parser.ts';
import { runOffline } from '../server/ai/offlineAgent.ts';
import type { AgentEvent, AgentState } from '../server/ai/types.ts';
import type { Cabin } from '../server/reference/programs.ts';

const opt = (from: string, to: string, chart: string, cabin: Cabin = 'economy', extra: Partial<Parameters<typeof aviosQuote>[0]> = {}) => {
  const q = aviosQuote({ from, to, cabin, partners: true, ...extra });
  const o = q.options.find((x) => x.chart === chart);
  assert.ok(o, `${chart} prices ${from}-${to}`);
  return o;
};

test('BA distance bands (London–New York, Tokyo)', () => {
  const ny = opt('LHR', 'JFK', 'ba');
  assert.deepEqual([ny.oneWay.economy?.off, ny.oneWay.economy?.peak], [27_500, 33_000]);
  assert.deepEqual([ny.oneWay.business?.off, ny.oneWay.business?.peak], [88_000, 99_000]);
  assert.equal(opt('LHR', 'HND', 'ba', 'business').oneWay.business?.off, 110_000);
  assert.equal(opt('LHR', 'SYD', 'ba', 'business').oneWay.business?.off, 159_500);
});

test('Iberia connects via Madrid and prices each sector', () => {
  const o = opt('LHR', 'HND', 'ib');
  assert.deepEqual(o.route, ['LHR', 'MAD', 'HND']);
  assert.equal(o.oneWay.economy?.off, 34_750);
  assert.equal(opt('MAD', 'BCN', 'ib').oneWay.economy?.off, 6_250);
});

test('Iberia matches the official Iberia Plus chart', () => {
  const ib = CHART_BY_ID.get('ib')!;
  const price = (band: string, cabin: Cabin) => ib.bands.find((b) => b.label === band)?.prices[cabin];
  assert.deepEqual(price('Band 4', 'economy'), { off: 10_500, peak: 12_000 });
  assert.deepEqual(price('Band 4', 'business'), { off: 23_000, peak: 31_000 });
  assert.deepEqual(price('Band 9', 'economy'), { off: 41_000, peak: 49_250 });
  assert.deepEqual(price('Band 9', 'premium'), { off: 71_000, peak: 97_000 });
  assert.deepEqual(price('Band 9', 'business'), { off: 97_000, peak: 140_000 });
  const jfk = opt('MAD', 'JFK', 'ib', 'business');
  assert.deepEqual(jfk.oneWay.business, { off: 40_500, peak: 59_000 });
  assert.deepEqual(jfk.upgrades?.business, [{ from: 'economy', off: 24_500, peak: 39_500 }, { from: 'premium', off: 11_000, peak: 18_750 }]);
  // Comfort is the second economy fare family.
  const lhr = opt('MAD', 'LHR', 'ib');
  assert.deepEqual(lhr.oneWay.economy, { off: 6_500, peak: 8_000 });
  assert.deepEqual(lhr.fare?.oneWay.economy, { off: 12_500, peak: 14_000 });
  assert.equal(lhr.fare?.label, 'Comfort');
  // The shuttle sells one fare and publishes no upgrade price.
  const bcn = opt('MAD', 'BCN', 'ib', 'business');
  assert.deepEqual(bcn.oneWay.business, { off: 13_500, peak: 13_500 });
  assert.equal(bcn.upgrades, undefined);
  // Band exceptions from Iberia's example destinations.
  for (const [dest, band] of [['ORY', 'Band 2'], ['SVO', 'Band 3'], ['GYE', 'Band 6'], ['SCL', 'Band 7'], ['PVG', 'Band 8'], ['NRT', 'Band 8'], ['TLV', 'Band 4'], ['ORD', 'Band 5']]) {
    assert.equal(opt('MAD', dest, 'ib').band, band, `MAD-${dest}`);
  }
  const row = { source: 'iberia', origin: 'MAD', destination: 'LHR', cabin: 'economy' as Cabin, date: '2027-02-02', airlines: ['IB'], direct: true };
  assert.equal(chartForRow({ ...row, miles: 6_500 })?.fare, undefined);
  const comfort = chartForRow({ ...row, miles: 12_500 });
  assert.deepEqual([comfort?.vs, comfort?.fare], ['at', 'Comfort']);
});

test('Qatar prices the whole journey via Doha', () => {
  assert.equal(opt('LHR', 'DXB', 'qr', 'business').oneWay.business?.off, 45_000);
  const bkk = opt('LHR', 'BKK', 'qr', 'business');
  assert.deepEqual(bkk.route, ['LHR', 'DOH', 'BKK']);
  assert.equal(bkk.oneWay.business?.off, 75_000);
  assert.equal(bkk.oneWay.economy?.off, 37_500);
});

test('Finnair uses destination zones', () => {
  assert.equal(opt('HEL', 'TFS', 'ay').oneWay.economy?.off, 15_000);
});

test('band exceptions override distance', () => {
  const ba = CHART_BY_ID.get('ba')!;
  assert.equal(sectorBand(ba, 'LHR', 'CAI', 2_190)?.label, 'Band 3');
});

test('return, upgrade voucher and companion voucher totals', () => {
  assert.equal(opt('LHR', 'JFK', 'ba', 'business', { roundTrip: true }).total.business?.off, 176_000);
  const up = opt('LHR', 'JFK', 'ba', 'business', { roundTrip: true, upgrade: true }).total.business!;
  assert.equal(up.off, 93_500);
  assert.equal(up.upgradedFrom, 'premium');
  assert.equal(opt('LHR', 'JFK', 'ba', 'business', { roundTrip: true, passengers: 2, companion: true }).total.business?.off, 176_000);
});

test('BA peak calendar decides the season', () => {
  assert.equal(opt('LHR', 'JFK', 'ba', 'economy', { date: '2027-08-01' }).season.out, 'peak');
  assert.equal(opt('LHR', 'JFK', 'ba', 'economy', { date: '2027-02-01' }).season.out, 'off');
});

test('chartForRow flags results at and below the chart', () => {
  const row = { source: 'british', origin: 'LHR', destination: 'JFK', cabin: 'business' as Cabin, date: '2027-02-01', airlines: ['BA'], direct: true };
  const at = chartForRow({ ...row, miles: 88_000 });
  assert.equal(at?.vs, 'at');
  assert.equal(at?.peak, 99_000);
  const below = chartForRow({ ...row, miles: 60_000 });
  assert.equal(below?.vs, 'below');
  assert.equal(below?.diff, -28_000);
  assert.equal(chartForRow({ ...row, source: 'united', miles: 60_000 }), undefined);
  assert.equal(chartForRow({ ...row, airlines: ['AA', 'BA'], miles: 68_500 }), undefined);
  assert.equal(chartForRow({ ...row, airlines: ['AA', 'BA'], miles: 88_000 }), undefined);
  assert.equal(chartForRow({ ...row, airlines: [], miles: 88_000 }), undefined);
  const iberiaOnAa = chartForRow({
    ...row, source: 'iberia', origin: 'MAD', destination: 'JFK', airlines: ['AA'], miles: 68_500,
  });
  assert.equal(iberiaOnAa, undefined);
  assert.equal(chartForRow({
    ...row, source: 'iberia', origin: 'MAD', destination: 'JFK', airlines: ['IB', 'AA'], miles: 40_500,
  }), undefined);
  assert.equal(chartForRow({
    ...row, source: 'iberia', origin: 'MAD', destination: 'JFK', airlines: ['IB'], miles: 40_500,
  })?.chart, 'ib');
});

test('aviosCharts lists every chart with a data date', () => {
  const r = aviosCharts();
  assert.match(r.asOf, /^\d{4}-\d{2}-\d{2}$/);
  for (const id of ['ba', 'ib', 'qr', 'ay']) assert.ok(r.charts.some((c: { id: string }) => c.id === id));
});

test('parser recognises Avios questions in English and Spanish', () => {
  assert.equal(parseMessage('How many Avios from London to Tokyo in business?', {} as never).intent, 'avios');
  assert.equal(parseMessage('cuántos avios de Madrid a Nueva York', {} as never).intent, 'avios');
  assert.equal(parseMessage('business to Tokyo with avios in March', {} as never).intent, 'flight');
});

test('offline assistant answers with an Avios widget', async () => {
  const events: AgentEvent[] = [];
  const reply = await runOffline('How many avios from London to New York in business?', { messages: [] } as unknown as AgentState, (e) => events.push(e));
  const w = reply.widgets.find((x) => x.type === 'avios');
  assert.ok(w && w.type === 'avios');
  assert.equal(w.quote.cabin, 'business');
  assert.match(reply.text, /BA\*\* LHR–\w+ \(Band 5\): 88k/);
});
