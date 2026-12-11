import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aviosMap } from '../server/avios.ts';
import { getAirport } from '../server/airports.ts';
import { ROUTES } from '../server/reference/routes.ts';
import { executeTool, type ToolContext } from '../server/ai/tools.ts';

const dest = (from: string, code: string) => aviosMap(from).places.find((d) => d.code === code);
const option = (from: string, code: string, chart: string) => dest(from, code)?.options.find((o) => o.chart === chart);

test('every mapped route endpoint is a known airport', () => {
  for (const [chart, pairs] of Object.entries(ROUTES)) {
    for (const pair of pairs) {
      const [a, b] = pair.split('-');
      assert.ok(getAirport(a) && getAirport(b), `${chart} ${pair}`);
    }
  }
});

test('map from Madrid lists every chart airline with off-peak and peak prices', () => {
  const m = aviosMap('MAD');
  assert.equal(m.mode, 'from');
  assert.deepEqual(m.anchors.map((o) => o.code), ['MAD']);
  assert.ok(m.places.length > 200);
  for (const id of ['ba', 'ib', 'qr', 'ay']) assert.ok((m.charts.find((c) => c.id === id)?.places ?? 0) > 20, id);

  const ib = option('MAD', 'LHR', 'ib');
  assert.ok(ib?.nonstop);
  assert.equal(ib.band, 'Band 2');
  assert.deepEqual(ib.prices.economy, { off: 6500, peak: 8000 });
  assert.ok(option('MAD', 'LHR', 'ba')?.nonstop, 'BA also flies MAD-LHR');

  const nrt = option('MAD', 'NRT', 'ib');
  assert.equal(nrt?.band, 'Band 8');
  assert.deepEqual(nrt?.prices.business, { off: 70500, peak: 103500 });
  assert.deepEqual(nrt?.fare?.economy, { off: 42750, peak: 54000 }, 'Comfort fare');
});

test('map connects through each airline hub and skips backtracking', () => {
  assert.deepEqual(option('MAD', 'HND', 'ba')?.route, ['MAD', 'LHR', 'HND']);
  assert.deepEqual(option('MAD', 'HND', 'qr')?.route, ['MAD', 'DOH', 'HND']);
  assert.equal(option('MAD', 'BCN', 'qr'), undefined, 'no MAD-DOH-BCN');
  assert.equal(option('MAD', 'LHR', 'qr'), undefined, 'no MAD-DOH-LHR');
  assert.ok(dest('MAD', 'BCN')?.options.every((o) => o.nonstop));
});

test('map flags airlines that do not fly from the origin and suggests the nearest airport', () => {
  const m = aviosMap('BIO');
  const qr = m.charts.find((c) => c.id === 'qr');
  assert.equal(qr?.places, 0);
  assert.equal(qr?.serves, false);
  assert.equal(qr?.nearest?.code, 'MAD');
  assert.ok((m.charts.find((c) => c.id === 'ib')?.places ?? 0) > 0);
});

test('map expands city codes and rejects unknown origins', () => {
  const lon = aviosMap('LON');
  assert.ok(lon.anchors.length >= 3);
  assert.ok(lon.places.every((d) => d.options.every((o) => o.route[0] !== d.code)));
  assert.ok(lon.places.every((d) => d.options.every((o) => !o.route.slice(1, -1).some((h) => lon.from!.airports.includes(h)))), 'no connection via another origin');
  assert.throws(() => aviosMap('XXQ'), /Unknown origin/);
});

test('assistant tool lists the cheapest Avios destinations within a budget and region', async () => {
  const ctx = { state: { messages: [] }, lang: 'en', emit: () => {}, widgets: [] } as unknown as ToolContext;
  const r = await executeTool('avios_destinations', { origin: 'MAD', cabin: 'business', destination: 'Asia', max_avios: 80000, limit: 40 }, ctx) as {
    destinations: { code: string; options: { airline: string; off_peak: number; peak: number | null }[] }[]; map_link: string;
  };
  assert.ok(r.destinations.length > 3);
  assert.ok(r.destinations.every((d) => d.options.every((o) => o.off_peak <= 80000)));
  const offs = r.destinations.map((d) => d.options[0].off_peak);
  assert.deepEqual(offs, [...offs].sort((a, b) => a - b));
  const nrt = r.destinations.find((d) => d.code === 'NRT');
  assert.deepEqual(nrt?.options.find((o) => o.airline === 'Iberia'), { airline: 'Iberia', route: 'MAD-NRT', band: 'Band 8', nonstop: true, off_peak: 70500, peak: 103500, on_seats_aero: true, estimated: undefined });
  assert.equal(r.map_link, '#/explore?view=charts&from=MAD&cabin=business');
  const bad = await executeTool('avios_destinations', { origin: 'XXQ' }, ctx) as { error?: string };
  assert.match(bad.error ?? '', /Unknown origin/);
});

const best = (m: ReturnType<typeof aviosMap>, code: string, chart: string) => m.places.find((p) => p.code === code)?.options.find((o) => o.chart === chart);

test('network view needs no origin and ranks airports by how far they reach', () => {
  const m = aviosMap({});
  assert.equal(m.mode, 'network');
  assert.equal(m.anchors.length, 0);
  assert.ok(m.places.length > 300);
  for (const code of ['LHR', 'MAD', 'DOH', 'HEL']) {
    const p = m.places.find((x) => x.code === code);
    assert.ok((p?.network?.reach ?? 0) > 200, code);
    assert.deepEqual(p?.options, []);
  }
  assert.ok((m.places.find((x) => x.code === 'MAD')?.network?.charts.ib ?? 0) > 50, 'Iberia nonstops from MAD');
  const reach = m.places.map((p) => p.network!.reach);
  assert.deepEqual(reach, [...reach].sort((a, b) => b - a));
  assert.ok(m.charts.every((c) => c.places > 0 && c.serves));
  const ibOnly = aviosMap({ exclude: ['ba', 'qr', 'ay'] });
  assert.ok(ibOnly.places.every((p) => Object.keys(p.network!.charts).join() === 'ib'));
  assert.equal(ibOnly.charts.length, m.charts.length, 'every airline still listed for the filter');
  assert.ok(ibOnly.places.find((p) => p.code === 'LHR')!.network!.reach < m.places.find((p) => p.code === 'LHR')!.network!.reach);
});

test('to view ranks every place to start from, cheapest first', () => {
  const m = aviosMap({ to: 'NRT', cabin: 'business' });
  assert.equal(m.mode, 'to');
  assert.deepEqual(m.anchors.map((a) => a.code), ['NRT']);
  assert.ok(!m.places.some((p) => p.code === 'NRT'));
  // From anywhere, every connection is just a positioning flight onto a hub that is listed itself.
  assert.deepEqual(m.places.map((p) => p.code).sort(), ['DOH', 'HEL', 'MAD']);
  assert.ok(m.places.every((p) => p.options.every((o) => o.nonstop)));
  const mad = best(m, 'MAD', 'ib');
  assert.deepEqual(mad?.route, ['MAD', 'NRT']);
  assert.deepEqual(mad?.prices.business, { off: 70500, peak: 103500 });
  assert.deepEqual(best(m, 'HEL', 'ay')?.route, ['HEL', 'NRT']);
  const cheapest = m.places.map((p) => Math.min(...p.options.map((o) => o.prices.business?.off ?? 1e9)));
  assert.deepEqual(cheapest, [...cheapest].sort((a, b) => a - b));
  const ba = m.charts.find((c) => c.id === 'ba');
  assert.equal(ba?.serves, false, 'BA flies to HND, not NRT');
  assert.equal(ba?.nearest?.code, 'HND');
});

test('to view can be limited to starting points in a region', () => {
  const m = aviosMap({ to: 'NRT', from: 'Europe' });
  assert.equal(m.mode, 'to');
  assert.ok(m.places.length > 20);
  assert.ok(m.places.every((p) => getAirport(p.code)?.continent === 'EU'), 'only European origins');
  assert.throws(() => aviosMap({ to: 'XXQ' }), /Unknown destination/);
});

test('to view leaves out connections through another start point', () => {
  for (const q of [{ to: 'Tokyo', from: 'Europe' }, { to: 'NRT', from: 'Spain' }, { to: 'HND', from: 'United Kingdom' }]) {
    const m = aviosMap({ ...q, cabin: 'business' });
    const starts = new Set(m.from!.airports);
    for (const p of m.places) for (const o of p.options) assert.ok(!o.route.slice(1, -1).some((h) => starts.has(h)), `${o.chart} ${o.route.join('-')}`);
  }
  // ARN–HEL–HND is HEL–HND plus a flight to Helsinki; Doha isn't in Europe, so Qatar via Doha stays.
  const eu = aviosMap({ to: 'Tokyo', from: 'Europe', cabin: 'business' });
  assert.equal(best(eu, 'ARN', 'ay'), undefined);
  assert.deepEqual(best(eu, 'ARN', 'qr')?.route, ['ARN', 'DOH', 'HND']);
  assert.equal(eu.places[0].code, 'HEL');
  // BCN–MAD–NRT is dropped, but Spain doesn't contain Helsinki.
  const es = aviosMap({ to: 'NRT', from: 'Spain', cabin: 'business' });
  assert.equal(best(es, 'BCN', 'ib'), undefined);
  assert.deepEqual(best(es, 'BCN', 'ay')?.route, ['BCN', 'HEL', 'NRT']);
  // A free UK connection only ties London, so Edinburgh keeps just its other airlines.
  const uk = aviosMap({ to: 'HND', from: 'United Kingdom', cabin: 'business' });
  assert.equal(best(uk, 'EDI', 'ba'), undefined);
  assert.deepEqual(best(uk, 'LHR', 'ba')?.route, ['LHR', 'HND']);
});

test('continents cover every network airport, not just the big ones', () => {
  const m = aviosMap({ from: 'Europe' });
  assert.ok(m.from!.airports.length > 100);
  assert.ok(m.from!.airports.includes('BIO') && m.from!.airports.includes('INV'));
  assert.equal(m.anchors.length, 0, 'too many origins to pin');
});

test('assistant tool finds the cheapest places to start a trip', async () => {
  const ctx = { state: { messages: [] }, lang: 'en', emit: () => {}, widgets: [] } as unknown as ToolContext;
  const r = await executeTool('avios_start_points', { destination: 'Tokyo', origin: 'Europe', cabin: 'business', limit: 40 }, ctx) as {
    to: string; start_points: { code: string; options: { airline: string; route: string; off_peak: number }[] }[]; map_link: string; airlines_not_flying_to_destination: unknown[];
  };
  assert.ok(r.start_points.length > 10);
  const offs = r.start_points.map((d) => d.options[0].off_peak);
  assert.deepEqual(offs, [...offs].sort((a, b) => a - b));
  assert.ok(r.start_points.every((p) => getAirport(p.code)?.continent === 'EU'));
  assert.ok(r.start_points.find((p) => p.code === 'MAD')?.options.some((o) => o.airline === 'Iberia' && o.off_peak === 70500));
  assert.equal(r.map_link, '#/explore?view=charts&from=Europe&to=Tokyo&cabin=business');
  assert.deepEqual(r.airlines_not_flying_to_destination, []);
  const bad = await executeTool('avios_start_points', {}, ctx) as { error?: string };
  assert.match(bad.error ?? '', /destination is required/);
});
