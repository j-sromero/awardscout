import { searchFlights, explore, flightDetails, searchHotels, type FlightQuery, type FlightRow, type FlightSearchResult } from '../search.ts';
import { getSettings } from '../settings.ts';
import { getAirport, placeFromCode, type Place } from '../airports.ts';
import { getQuota } from '../seatsClient.ts';
import { cacheStats } from '../db.ts';
import { PROGRAMS, PROGRAM_BY_CODE, BANKS, programsForBank, programName, transferRatio, CABIN_LABEL, CABINS, type Cabin } from '../reference/programs.ts';
import { addDays, todayIso, fmtMiles } from '../util.ts';
import { createWatch, runWatch, describeSpec, type Watch } from '../watcher.ts';
import { baLiveCalendar, cheapestRoundTrip, type BaCalendar, type BaJourney, type BaLegError, type BaRoundTrip, type LiveProgramme } from '../baLive.ts';
import { ANYWHERE } from './parser.ts';
import type { Criteria, CompactRow, FlightsWidget, ExploreWidget, HotelsWidget, DetailsWidget, ProgramCard, BankCard, BaLiveWidget, BaLiveFlight, Widget, Emit, Lang } from './types.ts';

export const FLEX_DAYS = 3;
const MAX_ORIGINS = 15;
const MAX_PAIRS = 360;
const MAX_DESTS = 160;
const WIDGET_ROWS = 100;

export const L = (lang: Lang, en: string, es: string) => (lang === 'es' ? es : en);

export function placeShort(p: Place): string {
  const base = p.label.replace(/\s*\([^)]*\)\s*$/, '');
  if ((p.kind === 'airport' || p.kind === 'city' || p.kind === 'metro') && /^[A-Z]{3}$/.test(p.key)) return `${base} (${p.key})`;
  return base;
}

export function sideLabel(list: Place[], lang: Lang): string {
  if (!list.length) return L(lang, 'anywhere', 'cualquier destino');
  const names = list.slice(0, 3).map(placeShort);
  return list.length > 3 ? `${names.join(', ')} +${list.length - 3}` : names.join(lang === 'es' ? ' o ' : ' or ');
}

export function cabinsLabel(cabins: Cabin[] | undefined, lang: Lang): string {
  if (!cabins?.length) return L(lang, 'all cabins', 'todas las cabinas');
  const es: Record<Cabin, string> = { economy: 'Turista', premium: 'Turista Premium', business: 'Business', first: 'Primera' };
  return cabins.map((c) => (lang === 'es' ? es[c] : CABIN_LABEL[c])).join(lang === 'es' ? ' o ' : ' or ');
}

function homePlaces(): Place[] {
  return getSettings().homeAirports.map((c) => placeFromCode(c)).filter((p): p is Place => !!p);
}

export interface PreparedQuery {
  query: FlightQuery;
  origins: Place[];
  destinations: Place[];
  usedHome: boolean;
  highlightDate?: string;
  highlightReturn?: string;
  explore: boolean;
  missing?: 'origin' | 'destination';
  truncated: boolean;
}

/** Turns conversational criteria into a concrete Seats.aero Partner API search query. */
export function prepareQuery(c: Criteria): PreparedQuery {
  const today = todayIso();
  let origins = c.origins;
  let usedHome = false;
  if (!origins.length) { origins = homePlaces(); usedHome = origins.length > 0; }
  let destinations = c.destinations;
  const exploreMode = !!c.anywhere || !!c.theme || destinations.some((d) => d.kind === 'region') || (!destinations.length && origins.length > 0);
  if (!destinations.length && exploreMode) destinations = [ANYWHERE];
  const missing = !origins.length ? 'origin' : !destinations.length ? 'destination' : undefined;

  let oCodes = [...new Set(origins.flatMap((p) => p.airports))];
  let truncated = false;
  if (oCodes.length > MAX_ORIGINS) { oCodes = oCodes.slice(0, MAX_ORIGINS); truncated = true; }
  let dCodes = [...new Set(destinations.flatMap((p) => p.airports))].filter((x) => !oCodes.includes(x) || destinations.length > 1);
  const dCap = Math.min(MAX_DESTS, Math.max(8, Math.floor(MAX_PAIRS / Math.max(1, oCodes.length))));
  if (dCodes.length > dCap) { dCodes = dCodes.slice(0, dCap); truncated = true; }

  const q: FlightQuery = {
    origins: oCodes, destinations: dCodes, cabins: c.cabins?.length ? c.cabins : undefined, sources: c.sources, banks: c.banks, carriers: c.carriers,
    directOnly: c.directOnly, maxStops: c.directOnly ? undefined : c.maxStops, maxDurationHours: c.maxDurationHours, departAfter: c.departAfter,
    departBefore: c.departBefore, aircraft: c.aircraft, weekdays: c.weekdays, minSeats: c.passengers && c.passengers > 1 ? c.passengers : undefined,
    maxMiles: c.maxMiles, maxTaxes: c.maxTaxes, sort: c.sort, includeTrips: exploreMode ? undefined : true,
  };
  let highlightDate: string | undefined, highlightReturn: string | undefined;
  if (c.dates) {
    if (c.dates.exactDay) {
      highlightDate = c.dates.start;
      q.startDate = addDays(c.dates.start, -FLEX_DAYS) < today ? today : addDays(c.dates.start, -FLEX_DAYS);
      q.endDate = addDays(c.dates.end, FLEX_DAYS);
    } else {
      q.startDate = c.dates.start < today ? today : c.dates.start;
      q.endDate = c.dates.end;
    }
  }
  if (c.roundTrip && !exploreMode) {
    const rt: NonNullable<FlightQuery['roundTrip']> = {};
    if (c.returnDates) {
      if (c.returnDates.exactDay) {
        highlightReturn = c.returnDates.start;
        rt.startDate = addDays(c.returnDates.start, -FLEX_DAYS);
        rt.endDate = addDays(c.returnDates.end, FLEX_DAYS);
      } else { rt.startDate = c.returnDates.start; rt.endDate = c.returnDates.end; }
      if (q.startDate && rt.startDate < q.startDate) rt.startDate = q.startDate;
    }
    rt.minNights = c.nights?.min ?? (c.returnDates ? 1 : 2);
    rt.maxNights = c.nights?.max ?? (c.returnDates ? 60 : 30);
    q.roundTrip = rt;
    q.includeTrips = true;
  }
  return { query: q, origins, destinations, usedHome, highlightDate, highlightReturn, explore: exploreMode, missing, truncated };
}

function trimRow(r: FlightRow): FlightRow {
  return r.trips && r.trips.length > 3 ? { ...r, trips: r.trips.slice(0, 3) } : r;
}

export function compactRows(rows: FlightRow[], leg: 'out' | 'ret' = 'out', offset = 0, minSeats?: number): CompactRow[] {
  return rows.map((r, i) => ({ i: offset + i + 1, key: r.key, availabilityId: r.availabilityId, cabin: r.cabin, origin: r.origin, destination: r.destination, date: r.date, source: r.source, miles: r.miles, taxesUsd: r.taxesUsd, leg, minSeats }));
}

export interface FlightOutcome {
  prepared: PreparedQuery;
  result?: FlightSearchResult;
  widgets: Widget[];
  compact: CompactRow[];
  title: string;
}

function orderForHighlight(rows: FlightRow[], date?: string): FlightRow[] {
  if (!date) return rows;
  return [...rows.filter((r) => r.date === date), ...rows.filter((r) => r.date !== date)];
}

export async function runFlightSearch(c: Criteria, lang: Lang, emit?: Emit, view?: FlightsWidget['view']): Promise<FlightOutcome> {
  const prepared = prepareQuery(c);
  const title = `${sideLabel(prepared.origins, lang)} → ${prepared.destinations[0]?.key === 'anywhere' ? L(lang, 'Anywhere', 'Cualquier destino') : sideLabel(prepared.destinations, lang)}`;
  if (prepared.missing) return { prepared, widgets: [], compact: [], title };
  const pairs = prepared.query.origins.length * prepared.query.destinations.length;
  emit?.({ type: 'status', text: L(lang, `Searching ${pairs > 1 ? `${pairs} routes` : 'seats.aero'}${c.roundTrip ? ' (both directions)' : ''}…`, `Buscando ${pairs > 1 ? `${pairs} rutas` : 'en seats.aero'}${c.roundTrip ? ' (ida y vuelta)' : ''}…`) });

  const useBulk = !!c.sources?.length && c.sources.length <= 3 && prepared.origins.some((p) => p.kind === 'region' || (p.kind === 'country' && p.airports.length > 10)) && prepared.explore;
  let result: FlightSearchResult;
  if (useBulk) {
    const ex = await explore({
      sources: c.sources!, cabin: c.cabins?.length === 1 ? c.cabins[0] : undefined,
      originRegion: prepared.origins[0].seatsRegion ?? undefined, destinationRegion: prepared.destinations[0]?.key !== 'anywhere' ? prepared.destinations[0]?.seatsRegion ?? undefined : undefined,
      startDate: prepared.query.startDate, endDate: prepared.query.endDate, maxMiles: c.maxMiles, directOnly: c.directOnly, minSeats: prepared.query.minSeats,
    });
    const rows = c.cabins?.length ? ex.rows.filter((r) => c.cabins!.includes(r.cabin)) : ex.rows;
    result = {
      query: prepared.query, resolved: { origins: [], destinations: [], startDate: ex.resolved.startDate, endDate: ex.resolved.endDate }, rows, totalRows: ex.totalRows,
      summary: ex.summary, meta: { calls: ex.meta.calls, cached: ex.meta.cached, pages: 0, hasMore: ex.meta.hasMore, fetchedAt: Date.now(), tookMs: ex.meta.tookMs, warnings: ex.meta.warnings, staleResults: ex.meta.staleResults },
    };
  } else {
    result = await searchFlights({ ...prepared.query, limit: prepared.explore ? 20_000 : 400 });
  }
  if (prepared.truncated) result.meta.warnings.push(L(lang, 'The area is large, so I searched its main airports only.', 'La zona es muy amplia: he buscado solo sus aeropuertos principales.'));

  const widgets: Widget[] = [];
  const dateRange: [string, string] = [result.resolved.startDate, result.resolved.endDate];
  const subtitle = [cabinsLabel(c.cabins, lang), c.passengers && c.passengers > 1 ? L(lang, `${c.passengers} seats`, `${c.passengers} plazas`) : '', c.directOnly ? L(lang, 'nonstop', 'directo') : '']
    .filter(Boolean).join(' · ');

  const distinctDest = new Set(result.rows.map((r) => r.destination));
  if (prepared.explore && distinctDest.size > 1) {
    // Explore mode: one entry per destination; "#n" refers to the best flight of the n-th destination.
    const byDest = new Map<string, FlightRow[]>();
    for (const r of result.rows) {
      const l = byDest.get(r.destination) ?? [];
      if (l.length < 3) { l.push(trimRow(r)); byDest.set(r.destination, l); }
    }
    const dests = result.summary.byDestination.filter((d) => byDest.has(d.code)).slice(0, 80);
    const bestRows = dests.map((d) => result.rows.find((r) => r.key === d.key) ?? byDest.get(d.code)![0]);
    const ew: ExploreWidget = {
      type: 'destinations', title, subtitle, origin: prepared.query.origins, query: prepared.query,
      warnings: [...result.meta.warnings, ...(result.meta.staleResults ? [L(lang,
        `Hidden ${result.meta.staleResults} availability record(s) older than the maximum data age or with an invalid timestamp. The Partner API can still lag behind the website.`,
        `Se ocultaron ${result.meta.staleResults} resultados que superan la antigüedad máxima o sin fecha válida. La API Partner aún puede ir retrasada respecto a la web.`,
      )] : [])],
      items: dests.map((d, i) => {
        const a = getAirport(d.code);
        const best = bestRows[i];
        return { code: d.code, city: a?.city ?? d.code, country: a?.countryName ?? '', lat: a?.lat ?? 0, lon: a?.lon ?? 0, minMiles: d.minMiles, cabin: d.cabin, date: d.date, source: d.source, count: d.count, key: d.key, taxesUsd: best?.taxesUsd ?? 0, deal: best?.deal };
      }),
      rows: dests.flatMap((d) => byDest.get(d.code) ?? []),
    };
    widgets.push(ew);
    return { prepared, result, widgets, compact: compactRows(bestRows, 'out', 0, prepared.query.minSeats), title };
  }

  const outRows = orderForHighlight(result.rows, prepared.highlightDate).slice(0, WIDGET_ROWS).map(trimRow);
  const retRows = result.roundTrip ? orderForHighlight(result.roundTrip.returnRows, prepared.highlightReturn).slice(0, 60).map(trimRow) : [];
  const compact = [...compactRows(outRows, 'out', 0, prepared.query.minSeats), ...compactRows(retRows, 'ret', outRows.length, prepared.query.minSeats)];
  const fw: FlightsWidget = {
    type: 'flights', title, subtitle, query: prepared.query, rows: outRows, total: result.totalRows, summary: result.summary, highlightDate: prepared.highlightDate,
    roundTrip: result.roundTrip ? { ...result.roundTrip, returnRows: retRows } : undefined, dateRange, view, warnings: result.meta.warnings,
    meta: { calls: result.meta.calls, cached: result.meta.cached, tookMs: result.meta.tookMs, staleResults: result.meta.staleResults },
  };
  widgets.push(fw);
  return { prepared, result, widgets, compact, title };
}

export async function runDetails(row: CompactRow, lang: Lang, emit?: Emit): Promise<{ widget: DetailsWidget; text: string }> {
  emit?.({ type: 'status', text: L(lang, 'Loading flight details…', 'Cargando detalles del vuelo…') });
  const d = await flightDetails(row.availabilityId, { cabin: row.cabin });
  const trips = d.trips.length ? d.trips : (await flightDetails(row.availabilityId)).trips;
  const widget: DetailsWidget = {
    type: 'details', title: `${row.origin} → ${row.destination} · ${row.date} · ${cabinsLabel([row.cabin], lang)} · ${programName(row.source)}`,
    row, trips: trips.slice(0, 12), bookingLinks: d.bookingLinks, availabilityId: row.availabilityId,
  };
  const t = trips[0];
  let text = '';
  if (!t) text = L(lang, 'seats.aero has no itinerary details cached for this one. Try the booking link to check live.', 'seats.aero no tiene detalles del itinerario para esta opción. Prueba el enlace de reserva para comprobarlo en vivo.');
  else {
    const dur = `${Math.floor(t.durationMin / 60)}h${String(t.durationMin % 60).padStart(2, '0')}`;
    const segs = (t.segments ?? []).map((s) => `${s.flightNumber} ${s.origin}→${s.destination} ${s.departsAt.slice(11, 16)}–${s.arrivesAt.slice(11, 16)}${s.aircraft ? ` (${s.aircraft})` : ''}`).join(' · ');
    text = L(lang,
      `**${row.origin} → ${row.destination}** on ${row.date} in ${cabinsLabel([row.cabin], lang)} with **${programName(row.source)}**: ${trips.length} itinerar${trips.length === 1 ? 'y' : 'ies'}.\n\nBest: **${fmtMiles(t.miles)}** + ${t.taxes ? `${t.taxes} ${t.taxesCurrency}` : 'taxes n/a'} · ${t.stops === 0 ? 'nonstop' : `${t.stops} stop${t.stops > 1 ? 's' : ''} via ${t.connections.join(', ')}`} · ${dur}${segs ? `\n\n${segs}` : ''}`,
      `**${row.origin} → ${row.destination}** el ${row.date} en ${cabinsLabel([row.cabin], lang)} con **${programName(row.source)}**: ${trips.length} itinerario${trips.length === 1 ? '' : 's'}.\n\nMejor: **${fmtMiles(t.miles)}** + ${t.taxes ? `${t.taxes} ${t.taxesCurrency}` : 'tasas n/d'} · ${t.stops === 0 ? 'directo' : `${t.stops} escala${t.stops > 1 ? 's' : ''} vía ${t.connections.join(', ')}`} · ${dur}${segs ? `\n\n${segs}` : ''}`);
  }
  if (d.bookingLinks.length) text += L(lang, `\n\nBook it: ${d.bookingLinks.slice(0, 2).map((b) => `[${b.label}](${b.link})`).join(' · ')}`, `\n\nReserva: ${d.bookingLinks.slice(0, 2).map((b) => `[${b.label}](${b.link})`).join(' · ')}`);
  return { widget, text };
}

export async function runHotelSearch(p: { location: string; startDate?: string; endDate?: string; nights?: number; sources?: string[]; maxPoints?: number }, lang: Lang, emit?: Emit): Promise<{ widget: HotelsWidget; count: number }> {
  emit?.({ type: 'status', text: L(lang, `Searching hotels in ${p.location}…`, `Buscando hoteles en ${p.location}…`) });
  const res = await searchHotels({ location: p.location, startDate: p.startDate, endDate: p.endDate, nights: p.nights, sources: p.sources, maxPoints: p.maxPoints, take: 100 });
  const results = p.maxPoints ? res.results.filter((r) => (r.standardPoints || r.suitePoints) <= p.maxPoints!) : res.results;
  return {
    widget: {
      type: 'hotels', title: L(lang, `Award hotels · ${p.location}`, `Hoteles con puntos · ${p.location}`), location: p.location,
      subtitle: p.sources?.length ? p.sources.join(', ') : undefined, results, dateRange: [res.resolved.startDate, res.resolved.endDate], nights: res.resolved.nights,
    },
    count: results.length,
  };
}

export function programCards(codes?: string[]): ProgramCard[] {
  const s = getSettings();
  const list = codes?.length ? codes.map((c) => PROGRAM_BY_CODE[c]).filter(Boolean) : PROGRAMS;
  return list.map((p) => ({
    code: p.code, name: p.name, airline: p.airline, alliance: p.alliance, currency: p.currency, cpp: s.valuations[p.code] ?? p.cpp,
    transfers: [], website: p.website, notes: p.notes,
    seatCount: p.seatCount, cabins: p.cabins, balance: s.balances[p.code],
  }));
}

export function bankCards(codes: string[]): BankCard[] {
  const s = getSettings();
  return codes.map((code) => {
    const b = BANKS.find((x) => x.code === code);
    return {
      code, name: b?.name ?? code, balance: s.balances[code],
      ...(b?.otherPartners ? { otherPartners: b.otherPartners } : {}),
      programs: programsForBank(code).map((p) => {
        const ratio = transferRatio(code, p);
        return { code: p, name: programName(p), cpp: s.valuations[p] ?? PROGRAM_BY_CODE[p]?.cpp ?? 1, ratio: `${ratio.from}:${ratio.to}` };
      }).sort((x, y) => y.cpp - x.cpp),
    };
  });
}

export function quotaWidget(): Widget {
  return { type: 'quota', seats: { ...getQuota('seats') }, rooms: { ...getQuota('rooms') }, cache: cacheStats() };
}

export async function createFlightWatch(c: Criteria, opts: { name?: string; intervalMinutes?: number } = {}): Promise<{ watch: Watch; prepared: PreparedQuery; initialMatches: number; error?: string }> {
  const prepared = prepareQuery({ ...c, roundTrip: false });
  if (prepared.missing) return { watch: null as unknown as Watch, prepared, initialMatches: 0 };
  const watch = createWatch({ name: opts.name, spec: { kind: 'flight', query: { ...prepared.query, roundTrip: null } }, intervalMinutes: opts.intervalMinutes, runNow: false });
  try {
    const r = await runWatch(watch.id);
    return { watch: r.watch, prepared, initialMatches: r.watch.matchCount };
  } catch (e) {
    return { watch, prepared, initialMatches: 0, error: (e as Error).message };
  }
}

export { describeSpec };

// ---------- live British Airways / Iberia ----------

/** The code the avios.com finder takes for a place: an airport or a city code such as LON or NYC (not countries or regions). */
export function baCode(p: Place): string | undefined {
  if ((p.kind === 'airport' || p.kind === 'city' || p.kind === 'metro') && /^[A-Z]{3}$/.test(p.key)) return p.key;
  return p.airports.length === 1 ? p.airports[0] : undefined;
}

/** Month to check live: the given date's month, otherwise next month. */
export function liveMonth(date?: string): string {
  if (date) return date.slice(0, 7);
  const d = new Date();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 7);
}

function liveFlight(j: BaJourney): BaLiveFlight {
  const cabins: BaLiveFlight['cabins'] = {};
  for (const c of CABINS) {
    const s = j.cabins[c];
    if (!s) continue;
    cabins[c] = {
      seats: s.seats,
      ...(s.price ? { avios: s.price.avios, ...(s.price.season === 'peak' ? { peak: true } : {}), ...(s.price.estimate ? { estimate: true } : {}) } : {}),
      ...(s.voucherOnly ? { voucherOnly: true } : {}),
    };
  }
  const segs = j.segments;
  return {
    flights: segs.map((s) => s.flight), route: [segs[0].from, ...segs.map((s) => s.to)], depart: segs[0].depart, arrive: segs[segs.length - 1].arrive,
    duration: j.duration, direct: j.direct, operators: [...new Set(segs.map((s) => s.operator || s.carrier))], cabins,
  };
}

export interface BaLiveLeg { widget: BaLiveWidget; cal: BaCalendar; date?: string }
export interface BaLiveOutcome extends BaLiveLeg {
  cabin: Cabin;
  /** The way back, when a return month was asked for (or why it failed). */
  inbound?: BaLiveLeg; inboundError?: BaLegError;
  /** Cheapest outbound + return pair per cabin. */
  roundTrip?: Partial<Record<Cabin, BaRoundTrip>>;
}

function liveWidget(cal: BaCalendar, cabin: Cabin, date: string | undefined, extra: Partial<BaLiveWidget> = {}): BaLiveWidget {
  const day = date ? cal.days.find((d) => d.date === date) : undefined;
  return {
    type: 'ba_live', programme: cal.programme, origin: cal.origin, destination: cal.destination, originCity: cal.originCity ?? null, destinationCity: cal.destinationCity ?? null,
    month: cal.month, cabin, ...(date ? { date } : {}), fetchedAt: cal.fetchedAt, best: cal.best, daysWithSeats: cal.daysWithSeats,
    days: cal.days.filter((d) => Object.keys(d.best).length).map((d) => ({ date: d.date, best: d.best })),
    ...(date ? { flights: (day?.journeys ?? []).map(liveFlight).sort((a, b) => a.depart.localeCompare(b.depart)) } : {}),
    ...extra,
  };
}

/** Live months (BA or Iberia) as chat cards: the outbound month, plus the way back when returnMonth is set. Throws BaLiveError when the search can't run. */
export async function runBaLive(p: {
  origin: string; destination: string; month: string; cabin?: Cabin; date?: string; returnMonth?: string; returnDate?: string; refresh?: boolean; programme?: LiveProgramme;
}): Promise<BaLiveOutcome> {
  const { inbound: back, inboundError, ...cal } = await baLiveCalendar({
    origin: p.origin, destination: p.destination, month: p.month, returnMonth: p.returnMonth, refresh: p.refresh, ...(p.programme ? { programme: p.programme } : {}),
  });
  const date = p.date?.startsWith(cal.month) ? p.date : undefined;
  const cabin = p.cabin ?? CABINS.find((c) => cal.best[c]) ?? CABINS.find((c) => back?.best[c]) ?? 'economy';
  if (!back) {
    return { widget: liveWidget(cal, cabin, date, p.returnMonth ? { returnMonth: p.returnMonth } : {}), cal, cabin, date, ...(inboundError ? { inboundError } : {}) };
  }
  const backDate = p.returnDate?.startsWith(back.month) ? p.returnDate : undefined;
  const roundTrip: Partial<Record<Cabin, BaRoundTrip>> = {};
  for (const c of CABINS) { const r = cheapestRoundTrip(cal, back, c); if (r) roundTrip[c] = r; }
  const pairs = Object.fromEntries(Object.entries(roundTrip).map(([c, r]) => [c, { avios: r.avios, out: r.out.date, back: r.back.date }]));
  return {
    widget: liveWidget(cal, cabin, date, { returnMonth: back.month, ...(backDate ? { returnDate: backDate } : {}), roundTrip: pairs }),
    cal, cabin, date,
    inbound: { widget: liveWidget(back, cabin, backDate, { leg: 'return', outboundMonth: cal.month, ...(date ? { outboundDate: date } : {}) }), cal: back, date: backDate },
    roundTrip,
  };
}

export { finnairAwardUrl } from '../bookingLinks.ts';
