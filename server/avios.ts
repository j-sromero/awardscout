// Avios award-chart calculator: prices a route on every Avios airline's distance chart and
// annotates seats.aero results with the chart's off-peak / peak price for comparison.
import { getAirport, distanceMiles, resolvePlace } from './airports.ts';
import { MAJOR_HUBS } from './reference/airportHubs.ts';
import { directRoutes } from './directRoutes.ts';
import type { Cabin } from './reference/programs.ts';
import { AVIOS_CHARTS, AVIOS_DATA_AS_OF, PEAK_CALENDARS, NETWORKS } from './reference/avios.ts';
import { ROUTES, ROUTES_AS_OF, ROUTES_SOURCE } from './reference/routes.ts';
import { bandFor, seasonOn, type AviosBand, type AviosChart, type CabinPrice, type Season } from './reference/avios-types.ts';
import { db } from './db.ts';
import qatarFees from '../data/qatar-award-fees.json' with { type: 'json' };
import type { FlightRow } from './search.ts';

export const CHART_BY_ID = new Map(AVIOS_CHARTS.map((c) => [c.id, c]));
const CAL_BY_ID = new Map(PEAK_CALENDARS.map((c) => [c.id, c]));
const NETWORK_SETS = new Map(Object.entries(NETWORKS).map(([prog, hubs]) => [prog, new Map(Object.entries(hubs).map(([h, list]) => [h, new Set(list)]))]));

export interface QuoteSector { from: string; to: string; distance: number; band: string; free?: boolean; served: boolean | null; estimated?: boolean }

export interface QuoteOption {
  chart: string; program: string; source?: string; name: string; shortName: string; partner: boolean; color: string;
  basis: AviosChart['basis'];
  route: string[]; sectors: QuoteSector[];
  /** Distance used to pick the band (total for journey charts, longest priced sector otherwise). */
  pricedDistance: number;
  distance: number; band: string;
  nonstop: boolean; served: boolean | null; detour: boolean; estimated: boolean;
  /** One-way price per passenger. */
  oneWay: Partial<Record<Cabin, CabinPrice>>;
  /** Whole booking (return × passengers − companion), off-peak and peak, plus what is due on the chosen dates. */
  total: Partial<Record<Cabin, { off: number; peak?: number; due?: number; upgradedFrom?: Cabin }>>;
  season: { out: Season | null; ret: Season | null; calendar: boolean };
  edge?: { band: string; over: number; saves?: Partial<Record<Cabin, number>> };
  /** One-way price per passenger in the chart's second fare family (Iberia Comfort). */
  fare?: { label: string; base: string; oneWay: Partial<Record<Cabin, CabinPrice>> };
  /** Avios to upgrade a paid ticket on this routing, one-way per passenger: target cabin → options by booked cabin. */
  upgrades?: Partial<Record<Cabin, { from: Cabin; off: number; peak?: number }[]>>;
  alternatives?: { route: string[]; price: number }[];
  notes: string[];
}

export interface NearbyTip { chart: string; shortName: string; side: 'from' | 'to'; airport: string; city: string; away: number; route: string[]; price: number; saves: number; cabin: Cabin }

export interface QuoteInput {
  from: string; to: string; date?: string; returnDate?: string; roundTrip?: boolean; passengers?: number; cabin?: Cabin;
  companion?: boolean; upgrade?: boolean; balance?: number; partners?: boolean;
}

export interface QuoteResult {
  from: { label: string; airports: string[] }; to: { label: string; airports: string[] };
  distance: number | null; cabin: Cabin; passengers: number; roundTrip: boolean; date?: string; returnDate?: string;
  options: QuoteOption[]; nearby: NearbyTip[]; companion: boolean; upgrade: boolean; balance?: number; warnings: string[];
}

const country = (code: string) => getAirport(code)?.country;

function served(chart: AviosChart, a: string, b: string): boolean | null {
  const net = NETWORK_SETS.get(chart.partner ? '' : chart.program);
  if (!net) return null;
  const fromA = net.get(a), fromB = net.get(b);
  // seats.aero only shows part of each network, so an unseen route is unknown rather than unserved.
  return fromA?.has(b) || fromB?.has(a) ? true : null;
}

const routeKey = (a: string, b: string) => (a < b ? `${a}-${b}` : `${b}-${a}`);

/** Band for one nonstop flight, honouring fixed-price routes and airport overrides before distance. */
export function sectorBand(chart: AviosChart, a: string, b: string, miles: number): (AviosBand & { exception?: boolean }) | undefined {
  const fixed = chart.routes?.[routeKey(a, b)];
  if (fixed) {
    const byDist = bandFor(chart, miles);
    // Fixed routes may list only some cabins; the rest come from the distance band.
    return {
      label: fixed.label, min: miles, max: miles, prices: { ...byDist?.prices, ...fixed.prices },
      // A fixed route sells a single fare, so its price stands in for the second fare too; no upgrade prices are published for it.
      ...(byDist?.alt ? { alt: Object.fromEntries(Object.keys(byDist.alt).map((c) => [c, fixed.prices[c as Cabin] ?? byDist.alt![c as Cabin]])) } : {}),
      exception: true,
    };
  }
  const ov = chart.overrides;
  if (ov) {
    const hubA = chart.hubs.includes(a), hubB = chart.hubs.includes(b);
    const lab = hubA && !hubB ? ov[b] : hubB && !hubA ? ov[a] : undefined;
    const band = lab ? chart.bands.find((x) => x.label === lab) : undefined;
    if (band) return { ...band, exception: true };
  }
  return bandFor(chart, miles);
}

/** Candidate routings for one chart between two airports: nonstop when either end is a hub, otherwise via each hub. */
export function routings(chart: AviosChart, a: string, b: string): string[][] {
  if (a === b) return [];
  if (chart.basis === 'flat') return [[a, b]];
  const out: string[][] = [];
  const aHub = chart.hubs.includes(a), bHub = chart.hubs.includes(b);
  if (aHub && bHub) {
    // Hub-to-hub within the same metro (LHR–LCY) is not a real sector.
    if ((distanceMiles(a, b) ?? 0) > 100) out.push([a, b]);
    return out;
  }
  if (aHub || bHub || chart.partner) out.push([a, b]);
  else {
    if (served(chart, a, b)) out.push([a, b]);
    for (const h of chart.connectVia) if (h !== a && h !== b) out.push([a, h, b]);
  }
  return out;
}

type Prices = Partial<Record<Cabin, CabinPrice>>;
interface Priced {
  route: string[]; sectors: QuoteSector[]; pricedDistance: number; distance: number; band: string; oneWay: Prices; served: boolean | null; estimated: boolean; edge?: QuoteOption['edge'];
  alt?: Prices; upgrades?: QuoteOption['upgrades'];
}

const addPrice = (x: CabinPrice | undefined, y: CabinPrice | undefined): CabinPrice | undefined => {
  if (!x || !y) return undefined;
  const peak = x.peak !== undefined || y.peak !== undefined ? (x.peak ?? x.off) + (y.peak ?? y.off) : undefined;
  return peak === undefined ? { off: x.off + y.off } : { off: x.off + y.off, peak };
};

export function priceRoute(chart: AviosChart, route: string[]): Priced | null {
  const sectors: QuoteSector[] = [];
  for (let i = 0; i < route.length - 1; i++) {
    const d = distanceMiles(route[i], route[i + 1]);
    if (d == null) return null;
    sectors.push({ from: route[i], to: route[i + 1], distance: d, band: '', served: chart.partner ? null : served(chart, route[i], route[i + 1]) });
  }
  if (!sectors.length) return null;
  const fc = chart.freeConnection;
  if (fc && sectors.length === 2) {
    const dom = (s: QuoteSector) => fc.countries.includes(country(s.from) ?? '') && fc.countries.includes(country(s.to) ?? '');
    const [s1, s2] = sectors;
    if (dom(s1) && !dom(s2) && s2.distance >= fc.minLongHaulMiles) s1.free = true;
    else if (dom(s2) && !dom(s1) && s1.distance >= fc.minLongHaulMiles) s2.free = true;
  }
  const distance = sectors.reduce((s, x) => s + x.distance, 0);
  const anyUnserved = sectors.some((s) => s.served === false);
  const servedAll = anyUnserved ? false : sectors.every((s) => s.served === true) ? true : null;
  const oneWay: Partial<Record<Cabin, CabinPrice>> = {};
  let pricedDistance: number, bandLabel: string, edge: QuoteOption['edge'], alt: Prices | undefined, upgrades: QuoteOption['upgrades'];
  const edgeOf = (miles: number) => {
    const band = bandFor(chart, miles);
    if (!band || chart.basis === 'flat' || band.min <= 0) return undefined;
    const over = miles - band.min + 1;
    if (over > Math.max(60, band.min * 0.06)) return undefined;
    const prev = bandFor(chart, band.min - 1);
    return prev ? { band: prev.label, over } : undefined;
  };
  if (chart.basis === 'sector') {
    const bands = sectors.map((s) => (s.free ? undefined : sectorBand(chart, s.from, s.to, s.distance)));
    sectors.forEach((s, i) => { s.band = s.free ? 'free' : bands[i]?.label ?? '?'; if (bands[i]?.estimated) s.estimated = true; });
    const paid = sectors.filter((s) => !s.free);
    const sum = (pick: (b: AviosBand) => CabinPrice | undefined) => {
      let acc: CabinPrice | undefined = { off: 0 };
      sectors.forEach((s, i) => { if (!s.free) acc = addPrice(acc, bands[i] && pick(bands[i]!)); });
      return acc;
    };
    for (const cabin of chart.cabins) {
      const acc = sum((b) => b.prices[cabin]);
      if (acc) oneWay[cabin] = acc;
    }
    if (chart.altFare) {
      // Sectors without a second fare (e.g. the shuttle) count at their only price.
      alt = {};
      for (const cabin of chart.cabins) {
        if (!bands.some((b) => b?.alt?.[cabin])) continue;
        const acc = sum((b) => b.alt?.[cabin] ?? b.prices[cabin]);
        if (acc) alt[cabin] = acc;
      }
    }
    if (bands.some((b) => b?.upgrades)) {
      upgrades = {};
      for (const to of chart.cabins) for (const from of chart.cabins) {
        const acc = sum((b) => b.upgrades?.[to]?.[from]);
        if (acc) (upgrades[to] ??= []).push({ from, ...acc });
      }
    }
    pricedDistance = Math.max(...paid.map((s) => s.distance));
    bandLabel = paid.map((s) => s.band).join(' + ');
    const only = paid.length === 1 ? bands[sectors.indexOf(paid[0])] : undefined;
    if (only && !only.exception) edge = edgeOf(paid[0].distance);
  } else {
    pricedDistance = sectors.filter((s) => !s.free).reduce((s, x) => s + x.distance, 0);
    const band = sectors.length === 1 ? sectorBand(chart, sectors[0].from, sectors[0].to, pricedDistance) : bandFor(chart, pricedDistance);
    if (!band) return null;
    for (const s of sectors) { s.band = s.free ? 'free' : band.label; if (band.estimated) s.estimated = true; }
    for (const cabin of chart.cabins) if (band.prices[cabin]) oneWay[cabin] = { ...band.prices[cabin]! };
    bandLabel = band.label;
    if (!('exception' in band && band.exception)) edge = edgeOf(pricedDistance);
  }
  if (!Object.keys(oneWay).length) return null;
  if (edge) {
    const prev = chart.bands.find((b) => b.label === edge!.band);
    const cur = bandFor(chart, pricedDistance);
    const saves: Partial<Record<Cabin, number>> = {};
    for (const c of chart.cabins) if (prev?.prices[c] && cur?.prices[c]) saves[c] = cur.prices[c]!.off - prev.prices[c]!.off;
    edge.saves = saves;
  }
  const estimated = sectors.some((s) => s.estimated) || (chart.id === 'ay' && sectors.filter((s) => !s.free).length > 1);
  return { route, sectors, pricedDistance, distance, band: bandLabel, oneWay, served: servedAll, estimated, edge, alt, upgrades };
}

const pickCabin = (chart: AviosChart, cabin: Cabin): Cabin | undefined => (chart.cabins.includes(cabin) ? cabin : undefined);
const priceOf = (p: Partial<Record<Cabin, CabinPrice>>, cabin: Cabin) => p[cabin]?.off ?? Number.POSITIVE_INFINITY;

function bestRouting(chart: AviosChart, from: string[], to: string[], cabin: Cabin): { best: Priced; alts: Priced[] } | null {
  const all: Priced[] = [];
  for (const a of from) for (const b of to) for (const r of routings(chart, a, b)) {
    const p = priceRoute(chart, r);
    if (p && p.served !== false) all.push(p);
  }
  if (!all.length) return null;
  const c = pickCabin(chart, cabin) ?? chart.cabins[0];
  // Ties: prefer routes seen on live availability, fewer stops, then the main airport of each city (listed first).
  const rank = (p: Priced) => from.indexOf(p.route[0]) + to.indexOf(p.route[p.route.length - 1]);
  const srv = (p: Priced) => (p.served ? 0 : 1);
  all.sort((x, y) => priceOf(x.oneWay, c) - priceOf(y.oneWay, c) || srv(x) - srv(y) || x.route.length - y.route.length || rank(x) - rank(y) || x.distance - y.distance);
  const seen = new Set([all[0].route.join('-')]);
  const alts = all.slice(1).filter((p) => { const k = p.route.join('-'); if (seen.has(k)) return false; seen.add(k); return true; });
  return { best: all[0], alts };
}

function expand(text: string): { label: string; airports: string[] } | null {
  if (/^[A-Za-z]{3}(\s*,\s*[A-Za-z]{3})+$/.test(text.trim())) {
    const codes = [...new Set(text.split(',').map((c) => c.trim().toUpperCase()))].filter((c) => getAirport(c));
    return codes.length ? { label: codes.join(', '), airports: codes.slice(0, 8) } : null;
  }
  const p = resolvePlace(text);
  if (!p) return null;
  // Countries and regions are too broad to price; take the biggest airports only.
  return { label: p.label, airports: p.airports.slice(0, p.kind === 'airport' || p.kind === 'metro' || p.kind === 'city' ? 8 : 6) };
}

export function aviosQuote(input: QuoteInput): QuoteResult {
  const from = expand(input.from), to = expand(input.to);
  if (!from || !to) throw Object.assign(new Error(`Unknown ${!from ? 'origin' : 'destination'}: ${!from ? input.from : input.to}`), { status: 400 });
  const cabin: Cabin = input.cabin ?? 'economy';
  const pax = Math.min(Math.max(Math.round(input.passengers ?? 1), 1), 9);
  const roundTrip = !!input.roundTrip || !!input.returnDate;
  const warnings: string[] = [];
  const options: QuoteOption[] = [];
  const gc = distanceMiles(from.airports[0], to.airports[0]);
  for (const chart of AVIOS_CHARTS) {
    if (chart.partner && !input.partners) continue;
    const found = bestRouting(chart, from.airports, to.airports, cabin);
    if (!found) continue;
    const { best, alts } = found;
    const cal = chart.calendar ? CAL_BY_ID.get(chart.calendar) : undefined;
    const sOut = seasonOn(cal, input.date), sRet = roundTrip ? seasonOn(cal, input.returnDate) : null;
    const own = chart.program === 'british' && !chart.partner;
    const upgrade = !!input.upgrade && own;
    const companion = !!input.companion && own && pax >= 2 && !upgrade;
    const payers = companion ? pax - 1 : pax;
    const legs = roundTrip ? 2 : 1;
    const total: QuoteOption['total'] = {};
    const ORDER: Cabin[] = ['economy', 'premium', 'business', 'first'];
    for (const [c, full] of Object.entries(best.oneWay) as [Cabin, CabinPrice][]) {
      // Upgrade voucher: up to two travellers pay the cabin below's Avios (needs a return on BA metal).
      const lower = upgrade && roundTrip ? ORDER.slice(0, ORDER.indexOf(c)).reverse().find((x) => best.oneWay[x]) : undefined;
      const low = lower ? best.oneWay[lower]! : undefined;
      const upPax = low ? Math.min(payers, 2) : 0;
      const sum = (pick: (p: CabinPrice) => number) => (pick(full) * (payers - upPax) + (low ? pick(low) * upPax : 0));
      const at = (s: Season | null) => (p: CabinPrice) => (s === 'peak' ? p.peak ?? p.off : p.off);
      const due = sOut && (!roundTrip || sRet) ? sum(at(sOut)) + (roundTrip ? sum(at(sRet)) : 0) : undefined;
      const hasPeak = full.peak !== undefined;
      total[c] = {
        off: sum((p) => p.off) * legs, ...(hasPeak ? { peak: sum((p) => p.peak ?? p.off) * legs } : {}),
        ...(due !== undefined ? { due } : {}), ...(lower ? { upgradedFrom: lower } : {}),
      };
    }
    const notes = [...chart.notes];
    if (companion) notes.unshift(`Companion voucher: ${pax} travellers pay the Avios of ${payers}.`);
    if (upgrade && !roundTrip) notes.unshift('Upgrade vouchers need a return booking.');
    else if (upgrade) notes.unshift('Upgrade voucher: up to 2 travellers pay the Avios of the cabin below.');
    if (input.companion && input.upgrade && own) notes.unshift('Companion and upgrade vouchers cannot be combined; the upgrade is applied.');
    const nonstop = best.route.length === 2;
    const detour = !nonstop && gc != null && gc > 400 && best.distance > gc * 1.6;
    const c = pickCabin(chart, cabin);
    options.push({
      chart: chart.id, program: chart.program, source: chart.source, name: chart.name, shortName: chart.shortName, partner: !!chart.partner, color: chart.color,
      basis: chart.basis, route: best.route, sectors: best.sectors, pricedDistance: best.pricedDistance, distance: best.distance, band: best.band,
      nonstop, served: best.served, detour, estimated: best.estimated, oneWay: best.oneWay, total, season: { out: sOut, ret: sRet, calendar: !!cal }, edge: best.edge,
      ...(chart.altFare && best.alt && Object.keys(best.alt).length ? { fare: { ...chart.altFare, oneWay: best.alt } } : {}),
      ...(best.upgrades && Object.keys(best.upgrades).length ? { upgrades: best.upgrades } : {}),
      alternatives: c ? alts.slice(0, 3).filter((x) => x.oneWay[c]).map((x) => ({ route: x.route, price: x.oneWay[c]!.off })) : undefined,
      notes,
    });
  }
  options.sort((x, y) => {
    const px = x.oneWay[cabin]?.off, py = y.oneWay[cabin]?.off;
    if (px === undefined || py === undefined) return px === undefined ? (py === undefined ? 0 : 1) : -1;
    return Number(x.detour) - Number(y.detour) || Number(x.partner) - Number(y.partner) || px - py || x.distance - y.distance;
  });
  if (!options.length) warnings.push('No Avios airline prices this route on its own network.');
  return {
    from, to, distance: gc, cabin, passengers: pax, roundTrip, date: input.date, returnDate: roundTrip ? input.returnDate : undefined,
    options, nearby: nearbyTips(from.airports, to.airports, cabin, options), companion: !!input.companion, upgrade: !!input.upgrade,
    balance: input.balance, warnings,
  };
}

/** Airports within ~200 miles of either end that land in a cheaper band on the same airline. */
function nearbyTips(from: string[], to: string[], cabin: Cabin, options: QuoteOption[]): NearbyTip[] {
  const tips: NearbyTip[] = [];
  for (const opt of options) {
    const chart = CHART_BY_ID.get(opt.chart);
    const net = chart && !chart.partner ? NETWORK_SETS.get(chart.program) : undefined;
    const cur = opt.oneWay[cabin]?.off;
    if (!chart || !net || cur === undefined || opt.detour) continue;
    const pool = new Set<string>();
    for (const list of net.values()) for (const c of list) pool.add(c);
    for (const h of net.keys()) pool.add(h);
    for (const side of ['from', 'to'] as const) {
      const ends = side === 'from' ? from : to;
      for (const code of pool) {
        if (ends.includes(code) || (side === 'from' ? to : from).includes(code)) continue;
        const away = Math.min(...ends.map((e) => distanceMiles(e, code) ?? Infinity));
        if (away > 200 || away < 15) continue;
        const r = bestRouting(chart, side === 'from' ? [code] : from, side === 'to' ? [code] : to, cabin);
        const p = r?.best.oneWay[cabin]?.off;
        if (!r || p === undefined || p >= cur) continue;
        if (r.best.served !== true) continue;
        tips.push({ chart: chart.id, shortName: chart.shortName, side, airport: code, city: getAirport(code)?.city ?? code, away, route: r.best.route, price: p, saves: cur - p, cabin });
      }
    }
  }
  tips.sort((a, b) => b.saves - a.saves || a.away - b.away);
  const seen = new Set<string>();
  return tips.filter((t) => { const k = `${t.chart}:${t.side}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 5);
}

// ---------- seats.aero result annotation ----------

export interface RowChart {
  chart: string; shortName: string; partner: boolean; route: string[]; band: string; distance: number;
  off: number; peak?: number; season: Season | null; seasonFrom: 'calendar' | 'price' | null; estimated?: boolean;
  /** Set when the row matches the chart's second fare family (e.g. Iberia Comfort) rather than the base fare. */
  fare?: string;
  expected: number; vs: 'below' | 'at' | 'above'; diff: number;
}

const CHARTS_BY_SOURCE = new Map<string, AviosChart[]>();
for (const c of AVIOS_CHARTS) if (c.source) CHARTS_BY_SOURCE.set(c.source, [...(CHARTS_BY_SOURCE.get(c.source) ?? []), c]);

type RowLike = Pick<FlightRow, 'source' | 'origin' | 'destination' | 'cabin' | 'miles' | 'date' | 'airlines' | 'direct'>;

function rowChartFor(chart: AviosChart, route: string[], row: RowLike): RowChart | undefined {
  const p = priceRoute(chart, route);
  const base = p?.oneWay[row.cabin];
  if (!p || !base) return undefined;
  const near = (x: number) => Math.abs(row.miles - x) <= x * 0.01;
  const nearAny = (c: CabinPrice) => near(c.off) || (c.peak !== undefined && near(c.peak));
  // Rows priced at the second fare (Iberia Comfort, e.g. when Basic isn't sold) are compared with that fare.
  const altP = chart.altFare ? p.alt?.[row.cabin] : undefined;
  const useAlt = !!altP && altP.off !== base.off && !nearAny(base) && nearAny(altP);
  const price = useAlt ? altP! : base;
  const cal = chart.calendar ? CAL_BY_ID.get(chart.calendar) : undefined;
  let season = seasonOn(cal, row.date);
  let seasonFrom: RowChart['seasonFrom'] = season ? 'calendar' : null;
  if (!season && price.peak !== undefined && price.peak !== price.off) {
    season = near(price.peak) ? 'peak' : near(price.off) ? 'off' : null;
    seasonFrom = season ? 'price' : null;
  }
  const expected = season === 'peak' ? price.peak ?? price.off : price.off;
  const diff = row.miles - expected;
  const vs = Math.abs(diff) <= expected * 0.01 ? 'at' : diff < 0 ? 'below' : 'above';
  return {
    chart: chart.id, shortName: chart.shortName, partner: !!chart.partner, route, band: p.band, distance: p.pricedDistance,
    off: price.off, ...(price.peak !== undefined ? { peak: price.peak } : {}), season, seasonFrom, expected, vs, diff,
    ...(p.estimated ? { estimated: true } : {}), ...(useAlt ? { fare: chart.altFare!.label } : {}),
  };
}

export function chartForRow(row: RowLike): RowChart | undefined {
  const charts = CHARTS_BY_SOURCE.get(row.source);
  if (!charts || !row.miles) return undefined;
  const own = charts.find((c) => !c.partner);
  // Daily observations can merge own-metal and partner fares; don't infer the operator from the price.
  if (!own || !row.airlines.length || !row.airlines.every((a) => own.carriers.includes(a))) return undefined;
  let route: string[] | undefined = row.direct ? [row.origin, row.destination] : undefined;
  if (!route) {
    const priced = routings(own, row.origin, row.destination).map((r) => priceRoute(own, r)).filter((p): p is Priced => !!p && !!p.oneWay[row.cabin]);
    priced.sort((x, y) => priceOf(x.oneWay, row.cabin) - priceOf(y.oneWay, row.cabin));
    route = priced[0]?.route;
  }
  return route ? rowChartFor(own, route, row) : undefined;
}

export function annotateAviosChart(rows: FlightRow[]) {
  for (const r of rows) {
    const c = chartForRow(r);
    if (c) r.chart = c;
    else delete r.chart;
  }
}

export function aviosCharts() {
  return {
    charts: AVIOS_CHARTS,
    calendars: PEAK_CALENDARS,
    asOf: AVIOS_DATA_AS_OF,
    networks: Object.fromEntries(Object.entries(NETWORKS).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([h, l]) => [h, l.length]))])),
  };
}

// ---------- award-chart map ----------
// Three views over the same route graph:
//   from:    every destination the Avios airlines fly to from an origin (city, country, region or airports)
//   to:      every airport you could start from to reach a destination, cheapest first ("where should I start?")
//   network: every airport they fly from, when neither end is chosen

export interface MapOption {
  chart: string; route: string[]; band: string; distance: number; nonstop: boolean;
  sectors: { from: string; to: string; distance: number; band: string; free?: boolean }[];
  /** Every flight of the routing appears in seats.aero availability, so it can be searched there. */
  seen: boolean; estimated: boolean;
  /** One-way price per passenger. */
  prices: Partial<Record<Cabin, CabinPrice>>;
  /** Known one-way taxes/fees in USD per passenger (observed or estimated). */
  fees?: Partial<Record<Cabin, { amount: number; estimated?: boolean }>>;
  /** Same seat in the chart's second fare family (Iberia Comfort). */
  fare?: Partial<Record<Cabin, CabinPrice>>;
  calculator?: { offPeakDate: string; peakDate: string };
}
export interface MapPlace {
  code: string; name: string; city: string; country: string; lat: number; lon: number;
  /** Best routing per airline between this place and the chosen end (empty in the network view). */
  options: MapOption[];
  /** Network view: nonstop routes per airline, airports reachable nonstop, and with at most one connection. */
  network?: { charts: Record<string, number>; nonstop: number; reach: number };
}
export interface MapChart {
  id: string; source?: string; name: string; shortName: string; color: string; cabins: Cabin[]; calendar: boolean; altFare?: { label: string; base: string };
  places: number; nonstop: number;
  /** Whether the airline flies to/from the chosen end at all. */
  serves: boolean;
  /** Closest airport this airline serves, when it doesn't serve the chosen end. */
  nearest?: { code: string; city: string; away: number };
}
export type MapMode = 'from' | 'to' | 'network';
export interface AviosMapResult {
  mode: MapMode; cabin: Cabin;
  from?: { label: string; airports: string[] }; to?: { label: string; airports: string[] };
  /** The fixed end shown as black markers (origins in the from view, destinations in the to view). */
  anchors: { code: string; city: string; lat: number; lon: number }[];
  charts: MapChart[]; places: MapPlace[];
  asOf: { charts: string; routes: string }; routesSource: { name: string; url: string };
}
export interface MapQuery {
  from?: string; to?: string; cabin?: Cabin;
  qatarHubs?: boolean;
  /** Network view only: airlines left out of the reach count. */
  exclude?: string[];
}

// Undirected route graph per own-metal chart: the schedule scrape plus routes seen on seats.aero.
const ADJ = new Map<string, Map<string, Set<string>>>();
for (const chart of AVIOS_CHARTS) {
  if (chart.partner) continue;
  const adj = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (a === b || !getAirport(a) || !getAirport(b)) return;
    for (const [x, y] of [[a, b], [b, a]]) { let set = adj.get(x); if (!set) adj.set(x, (set = new Set())); set.add(y); }
  };
  for (const pair of ROUTES[chart.id] ?? []) { const [a, b] = pair.split('-'); link(a, b); }
  for (const [hub, list] of Object.entries(NETWORKS[chart.program] ?? {})) for (const d of list) link(hub, d);
  if (adj.size) ADJ.set(chart.id, adj);
}
const NET_AIRPORTS = new Set([...ADJ.values()].flatMap((adj) => [...adj.keys()]));
const MAP_CHARTS = AVIOS_CHARTS.filter((c) => ADJ.has(c.id));

export function qatarDestinationOrigins(destination: string, home?: string): string[] {
  const adj = ADJ.get('qr'), served = adj?.get('DOH');
  if (!getAirport(destination) || (home && !getAirport(home))) {
    throw Object.assign(new Error('Choose valid airports'), { status: 400 });
  }
  if (!served || (destination !== 'DOH' && !served.has(destination))) return [];
  const connected = new Set(directRoutes('', destination).routes.map((r) => r.from));
  const origins = [...served].filter((code) => code !== destination && MAJOR_HUBS.has(code) && connected.has(code));
  if (destination !== 'DOH' && connected.has('DOH')) origins.push('DOH');
  if (home && home !== destination && (home === 'DOH' || served.has(home))) origins.push(home);
  const unique = [...new Set(origins)];
  return [...(unique.includes('DOH') ? ['DOH'] : []), ...(home && home !== 'DOH' && unique.includes(home) ? [home] : []),
    ...unique.filter((code) => code !== 'DOH' && code !== home).sort()];
}

/** Resolves a map end. Unlike quotes, countries and regions keep every airport the airlines serve. */
function mapEnd(text: string): { label: string; airports: string[] } | null {
  const t = text.trim();
  if (/^[A-Za-z]{3}(\s*,\s*[A-Za-z]{3})*$/.test(t)) {
    const codes = [...new Set(t.split(',').map((c) => c.trim().toUpperCase()))].filter((c) => getAirport(c));
    if (!codes.length) return resolvePlaceEnd(t);
    // Long lists come from region chips; only the airports in the network matter.
    const airports = codes.length > 12 ? codes.filter((c) => NET_AIRPORTS.has(c)) : codes;
    return { label: codes.length > 4 ? `${codes.slice(0, 3).join(', ')} +${codes.length - 3}` : codes.join(', '), airports };
  }
  return resolvePlaceEnd(t);
}
const CONTINENT: Record<string, string> = { europe: 'EU', asia: 'AS', 'north-america': 'NA', 'south-america': 'SA', africa: 'AF', oceania: 'OC' };
function resolvePlaceEnd(t: string) {
  const p = resolvePlace(t);
  if (!p) return null;
  // Region definitions list the big airports only; a continent here means every airport on it.
  const continent = p.kind === 'region' ? CONTINENT[p.key] : undefined;
  if (continent) return { label: p.label, airports: [...NET_AIRPORTS].filter((c) => getAirport(c)?.continent === continent).sort() };
  const broad = !(p.kind === 'airport' || p.kind === 'metro' || p.kind === 'city');
  return { label: p.label, airports: broad ? p.airports.filter((c) => NET_AIRPORTS.has(c)) : p.airports };
}

const detour = (o: string, h: string, d: string) => {
  // Skip backtracking connections (MAD–DOH–LHR): bookable, but nobody would fly them.
  const gc = distanceMiles(o, d) ?? 0;
  return (distanceMiles(o, h) ?? 0) + (distanceMiles(h, d) ?? 0) > Math.max(gc * 1.6, gc + 250);
};

/** Candidate routings (nonstop, or one connection through the airline's hub) between the two ends. */
function mapRoutings(chart: AviosChart, adj: Map<string, Set<string>>, from: Set<string> | null, to: Set<string> | null, visit: (route: string[]) => void, qatarHubs = false) {
  if (to) {
    for (const t of to) {
      const inbound = adj.get(t);
      if (!inbound) continue;
      for (const o of inbound) if (!to.has(o) && (!from || from.has(o))) visit([o, t]);
      for (const h of chart.connectVia) {
        if (to.has(h) || !inbound.has(h)) continue;
        for (const o of adj.get(h) ?? []) {
          if (o === t || to.has(o) || (from && !from.has(o)) || (!(chart.id === 'qr' && qatarHubs && MAJOR_HUBS.has(o)) && detour(o, h, t))) continue;
          visit([o, h, t]);
        }
      }
    }
    return;
  }
  for (const o of from ?? []) {
    const out = adj.get(o);
    if (!out) continue;
    for (const d of out) visit([o, d]);
    for (const h of chart.connectVia) {
      // Flying from the hub itself is always at least as cheap (LON: LGW–LHR–HND).
      if (from!.has(h) || !out.has(h)) continue;
      for (const d of adj.get(h) ?? []) if (d !== o && !detour(o, h, d)) visit([o, h, d]);
    }
  }
}

const anchorsOf = (codes: string[]) => (codes.length > 12 ? [] : codes.map((c) => getAirport(c)).filter((a) => !!a).map((a) => ({ code: a.iata, city: a.city, lat: a.lat, lon: a.lon })));
const chartInfo = (chart: AviosChart) => ({
  id: chart.id, source: chart.source, name: chart.name, shortName: chart.shortName, color: chart.color, cabins: chart.cabins, calendar: !!chart.calendar,
  ...(chart.altFare ? { altFare: chart.altFare } : {}),
});
const placeOf = (code: string, options: MapOption[]): MapPlace | null => {
  const a = getAirport(code);
  return a ? { code, name: a.name, city: a.city, country: a.countryName, lat: a.lat, lon: a.lon, options } : null;
};
const meta = () => ({ asOf: { charts: AVIOS_DATA_AS_OF, routes: ROUTES_AS_OF }, routesSource: ROUTES_SOURCE });

const NETWORK = new Map<string, AviosMapResult>();
function aviosNetwork(exclude: string[] = []): AviosMapResult {
  const use = MAP_CHARTS.filter((c) => !exclude.includes(c.id));
  const key = use.map((c) => c.id).join(',');
  const hit = NETWORK.get(key);
  if (hit) return hit;
  const places: MapPlace[] = [];
  for (const code of NET_AIRPORTS) {
    const charts: Record<string, number> = {};
    const reach = new Set<string>(), direct = new Set<string>();
    for (const chart of use) {
      const adj = ADJ.get(chart.id)!, out = adj.get(code);
      if (!out) continue;
      charts[chart.id] = out.size;
      for (const d of out) { reach.add(d); direct.add(d); }
      for (const h of chart.connectVia) if (out.has(h)) for (const d of adj.get(h) ?? []) reach.add(d);
    }
    reach.delete(code);
    if (!Object.keys(charts).length) continue;
    const p = placeOf(code, []);
    if (p) places.push({ ...p, network: { charts, nonstop: direct.size, reach: reach.size } });
  }
  places.sort((a, b) => b.network!.reach - a.network!.reach || a.code.localeCompare(b.code));
  const charts = MAP_CHARTS.map((chart) => {
    const adj = ADJ.get(chart.id)!;
    return { ...chartInfo(chart), places: adj.size, nonstop: [...adj.values()].reduce((s, x) => s + x.size, 0) / 2, serves: true };
  });
  const result: AviosMapResult = { mode: 'network', cabin: 'economy', anchors: [], charts, places, ...meta() };
  NETWORK.set(key, result);
  return result;
}

const MAP_CACHE = new Map<string, AviosMapResult>();

const AVIOS_FEE_SOURCES = [...new Set(AVIOS_CHARTS.map((c) => c.source).filter((s): s is string => !!s))];

function loadMapFeeIndex() {
  const qatarByRouting = new Map<string, Partial<Record<Cabin, { amount: number; estimated: true }>>>();
  for (const r of qatarFees.routes as { origin: string; destination: string; via: string[]; fees: Partial<Record<Cabin, number>> }[]) {
    const routing = [r.origin, ...r.via, r.destination].join('-');
    const entry: Partial<Record<Cabin, { amount: number; estimated: true }>> = {};
    for (const [cab, amount] of Object.entries(r.fees)) {
      if (typeof amount === 'number' && Number.isFinite(amount) && amount > 0) entry[cab as Cabin] = { amount, estimated: true };
    }
    if (Object.keys(entry).length) qatarByRouting.set(routing, entry);
  }
  try {
    const kvRows = db.prepare("SELECT value FROM kv WHERE key LIKE 'qatar_fees:%'").all() as { value: string }[];
    for (const row of kvRows) {
      try {
        const parsed = JSON.parse(row.value) as { fees?: { routing?: string; cabin?: Cabin; amount?: number }[] };
        for (const f of parsed.fees ?? []) {
          if (!f.routing || !f.cabin || typeof f.amount !== 'number' || !Number.isFinite(f.amount) || f.amount <= 0) continue;
          const entry = qatarByRouting.get(f.routing) ?? {};
          entry[f.cabin] = { amount: f.amount, estimated: true };
          qatarByRouting.set(f.routing, entry);
        }
      } catch { /* ignore malformed kv */ }
    }
  } catch { /* best-effort */ }

  const observed = new Map<string, Partial<Record<Cabin, { amount: number }>>>();
  try {
    const placeholders = AVIOS_FEE_SOURCES.map(() => '?').join(',');
    const rows = db.prepare(`
      SELECT o.source, o.origin, o.destination, o.cabin, o.taxes
      FROM observations o
      JOIN (
        SELECT source, origin, destination, cabin, MAX(observed_at) AS max_t
        FROM observations
        WHERE taxes > 0 AND source IN (${placeholders})
        GROUP BY source, origin, destination, cabin
      ) latest
      ON o.source = latest.source AND o.origin = latest.origin
      AND o.destination = latest.destination AND o.cabin = latest.cabin
      AND o.observed_at = latest.max_t
      WHERE o.taxes > 0
    `).all(...AVIOS_FEE_SOURCES) as { source: string; origin: string; destination: string; cabin: Cabin; taxes: number }[];
    for (const r of rows) {
      if (!Number.isFinite(r.taxes) || r.taxes <= 0) continue;
      const k = `${r.source}|${r.origin}|${r.destination}`;
      const entry = observed.get(k) ?? {};
      if (!entry[r.cabin]) entry[r.cabin] = { amount: r.taxes };
      observed.set(k, entry);
    }
  } catch { /* best-effort */ }
  return { qatarByRouting, observed };
}

function attachMapFees(result: AviosMapResult): AviosMapResult {
  if (result.mode === 'network' || !result.places.length) return result;
  const { qatarByRouting, observed } = loadMapFeeIndex();
  const sourceByChart = new Map(AVIOS_CHARTS.map((c) => [c.id, c.source]));
  for (const p of result.places) {
    for (const o of p.options) {
      const origin = o.route[0], dest = o.route[o.route.length - 1];
      const source = sourceByChart.get(o.chart);
      const obs = source ? observed.get(`${source}|${origin}|${dest}`) : undefined;
      const qr = o.chart === 'qr' ? qatarByRouting.get(o.route.join('-')) : undefined;
      const fees = qr || obs ? { ...qr, ...obs } : undefined;
      if (fees) o.fees = fees;
      else delete o.fees;
    }
  }
  return result;
}

export function aviosMap(q: MapQuery | string): AviosMapResult {
  const query = typeof q === 'string' ? { from: q } : q;
  const cabin: Cabin = query.cabin ?? 'economy';
  const fromText = query.from?.trim(), toText = query.to?.trim();
  if (!fromText && !toText) return aviosNetwork(query.exclude);
  const from = fromText ? mapEnd(fromText) : undefined, to = toText ? mapEnd(toText) : undefined;
  if (from === null) throw Object.assign(new Error(`Unknown origin: ${fromText}`), { status: 400 });
  if (to === null) throw Object.assign(new Error(`Unknown destination: ${toText}`), { status: 400 });
  const mode: MapMode = to ? 'to' : 'from';
  const key = `${mode}|${from?.airports.join(',') ?? ''}|${to?.airports.join(',') ?? ''}|${cabin}|${!!query.qatarHubs}`;
  const hit = MAP_CACHE.get(key);
  if (hit) return attachMapFees(hit);

  const fromSet = from ? new Set(from.airports) : null, toSet = to ? new Set(to.airports) : null;
  const anchorCodes = (mode === 'to' ? to : from)!.airports;
  const byPlace = new Map<string, MapOption[]>();
  const charts: MapChart[] = [];
  for (const chart of MAP_CHARTS) {
    const adj = ADJ.get(chart.id)!;
    // Pick each place's best routing for the cabin being looked at; fall back to the chart's first cabin.
    const lead = (p: Priced) => p.oneWay[cabin]?.off ?? 1e7 + (chart.cabins.map((c) => p.oneWay[c]?.off).find((x) => x !== undefined) ?? 1e7);
    const better = (p: Priced, r: Priced) => lead(p) - lead(r) || p.route.length - r.route.length || Number(r.served === true) - Number(p.served === true) || p.distance - r.distance;
    const best = new Map<string, Priced>();
    mapRoutings(chart, adj, fromSet, toSet, (route) => {
      const place = mode === 'to' ? route[0] : route[route.length - 1];
      const p = priceRoute(chart, route);
      if (!p) return;
      if (!(chart.id === 'qr' && query.qatarHubs && MAJOR_HUBS.has(route[0])) && mode === 'to' && route.length > 2 && (!fromSet || fromSet.has(route[1]))) {
        // The hub is a start point itself, so this is only a positioning flight onto its cheaper or equal fare (ARN–HEL–HND).
        const fromHub = priceRoute(chart, route.slice(1));
        if (fromHub && lead(p) >= lead(fromHub)) return;
      }
      const cur = best.get(place);
      if (!cur || better(p, cur) < 0) best.set(place, p);
    }, query.qatarHubs);
    let nonstop = 0;
    for (const [place, p] of best) {
      if (p.route.length === 2) nonstop++;
      const opt: MapOption = {
        chart: chart.id, route: p.route, band: p.band, distance: p.distance, nonstop: p.route.length === 2,
        sectors: p.sectors.map((s) => ({ from: s.from, to: s.to, distance: s.distance, band: s.band, ...(s.free ? { free: true } : {}) })),
        seen: p.served === true, estimated: p.estimated, prices: p.oneWay,
        ...(chart.altFare && p.alt && Object.keys(p.alt).length ? { fare: p.alt } : {}),
      };
      byPlace.set(place, [...(byPlace.get(place) ?? []), opt]);
    }
    const serves = anchorCodes.some((c) => adj.has(c));
    let nearest: MapChart['nearest'];
    if (anchorCodes.length <= 12 && !serves) {
      for (const code of adj.keys()) {
        const away = Math.min(...anchorCodes.map((o) => distanceMiles(o, code) ?? Infinity));
        if (away <= 400 && (!nearest || away < nearest.away)) nearest = { code, city: getAirport(code)?.city ?? code, away };
      }
    }
    charts.push({ ...chartInfo(chart), places: best.size, nonstop, serves, ...(nearest ? { nearest } : {}) });
  }
  const cheapest = (d: MapPlace) => Math.min(...d.options.map((o) => o.prices[cabin]?.off ?? Object.values(o.prices)[0]?.off ?? Infinity));
  const places = [...byPlace].map(([code, options]) => placeOf(code, options)).filter((p) => !!p);
  places.sort((x, y) => cheapest(x) - cheapest(y) || x.code.localeCompare(y.code));
  const result: AviosMapResult = { mode, cabin, ...(from ? { from } : {}), ...(to ? { to } : {}), anchors: anchorsOf(anchorCodes), charts, places, ...meta() };
  if (MAP_CACHE.size > 50) MAP_CACHE.delete(MAP_CACHE.keys().next().value!);
  MAP_CACHE.set(key, result);
  return attachMapFees(result);
}
