import { aviosQuote, aviosMap } from '../avios.ts';
import { resolvePlace, suggest, getAirport, type Place } from '../airports.ts';
import { PROGRAMS, PROGRAM_BY_CODE, BANKS, CABINS, programName, type Cabin } from '../reference/programs.ts';
import { AIRLINES, AIRLINE_BY_CODE, allianceCarriers } from '../reference/airlines.ts';
import { normalize } from '../airports.ts';
import { getSettings, updateSettings } from '../settings.ts';
import { quotaUsage } from '../quotaUsage.ts';
import { listWatches } from '../watcher.ts';
import { routeHistory } from '../search.ts';
import { THEMES, HOTEL_BRANDS } from './parser.ts';
import {
  runFlightSearch, runDetails, runHotelSearch, programCards, quotaWidget, createFlightWatch, describeSpec, L, runBaLive, baCode, liveMonth, finnairAwardUrl,
  type BaLiveOutcome,
} from './actions.ts';
import { BaLiveError, LIVE_NAME, isLiveProgramme, type BaBest, type LiveProgramme } from '../baLive.ts';
import { searchSeatsLive, SeatsLiveError } from '../seatsLive.ts';
import type { ToolDef } from './providers.ts';
import { criteriaChips } from './offlineAgent.ts';
import type { AgentState, BaLiveWidget, Criteria, CompactRow, Emit, Lang, Widget } from './types.ts';

const str = (description: string) => ({ type: 'string', description });
const strArr = (description: string) => ({ type: 'array', items: { type: 'string' }, description });
const num = (description: string) => ({ type: 'number', description });
const bool = (description: string) => ({ type: 'boolean', description });

const FLIGHT_PROPS = {
  origins: strArr('Where from. IATA airport or metro codes (JFK, NYC, LON), city names, countries ("Japan"), US states, or regions ("Europe", "US West Coast"). Empty = the user\'s home airports.'),
  destinations: strArr('Where to. Same formats as origins. Use ["anywhere"] to explore every destination, or a theme: "beach", "ski", "city", "safari".'),
  exact_date: str('Single departure date YYYY-MM-DD. The search automatically covers ±3 days and highlights this date.'),
  start_date: str('Start of the departure window YYYY-MM-DD (use with end_date for flexible dates).'),
  end_date: str('End of the departure window YYYY-MM-DD.'),
  round_trip: bool('Also search the return direction and pair outbound/return flights.'),
  return_date: str('Exact return date YYYY-MM-DD (±3 days searched). Implies round_trip.'),
  return_start_date: str('Start of the return window YYYY-MM-DD.'),
  return_end_date: str('End of the return window YYYY-MM-DD.'),
  min_nights: num('Minimum stay length for round trips.'),
  max_nights: num('Maximum stay length for round trips.'),
  cabins: { type: 'array', items: { type: 'string', enum: CABINS }, description: 'Cabins to include. Omit for all cabins.' },
  passengers: num('Number of seats needed (filters out flights with fewer seats when the program reports seat counts).'),
  max_miles: num('Maximum miles/points per person one-way.'),
  max_taxes_usd: num('Maximum taxes & fees in USD.'),
  direct_only: bool('Nonstop flights only.'),
  max_stops: num('Maximum number of connections.'),
  max_duration_hours: num('Maximum total travel time in hours.'),
  depart_after_hour: num('Earliest local departure hour 0-23.'),
  depart_before_hour: num('Latest local departure hour 0-23.'),
  aircraft: strArr('Aircraft types to require, e.g. "A380", "787", "777", "A350".'),
  programs: strArr('Mileage program codes (see list in the system prompt) to restrict to, e.g. ["aeroplan","united"].'),
  airlines: strArr('Operating airline IATA codes (e.g. "QR", "NH") or alliance names ("star", "oneworld", "skyteam").'),
  weekdays: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, description: 'Allowed departure weekdays, 0=Sunday … 6=Saturday.' },
  sort: { type: 'string', enum: ['miles', 'value', 'date', 'taxes', 'seats', 'duration'], description: 'Result ordering. "value" = miles × user valuation + taxes.' },
  view: { type: 'string', enum: ['list', 'calendar', 'map', 'programs'], description: 'Preferred visualisation for the user.' },
};

export const TOOLS: ToolDef[] = [
  {
    name: 'search_flights',
    description: 'Fetch fresh award observations from the Seats.aero Partner API across mileage programs. Search requests bypass AwardScout’s local response cache, and results older than five days are excluded. The Partner API can still lag behind the website, and results are not live airline availability. Handles single routes, multi-airport/region searches, "anywhere" exploration, themes and round trips. Results are shown to the user as interactive cards; you receive a compact summary with #refs.',
    parameters: { type: 'object', properties: { ...FLIGHT_PROPS, refine_previous: bool('Start from the previous search criteria and only override the fields you pass (for follow-ups like "only nonstop" or "what about first?").') } },
  },
  {
    name: 'get_flight_details',
    description: 'Fetch itinerary details (segments, times, aircraft, fare class, exact taxes) and booking links for one result. Use the #ref number from the last search.',
    parameters: { type: 'object', properties: { ref: { type: 'integer', description: 'The #ref of the option from the latest search results.' } }, required: ['ref'] },
  },
  {
    name: 'search_hotels',
    description: 'Search award hotel availability (rooms.aero: Hyatt, Hilton, Marriott, IHG, Choice, Wyndham, I Prefer).',
    parameters: {
      type: 'object', required: ['location'],
      properties: {
        location: str('City or area name, e.g. "Tokyo", "Maui", "Paris".'),
        start_date: str('Check-in window start YYYY-MM-DD.'),
        end_date: str('Check-in window end YYYY-MM-DD.'),
        nights: num('Consecutive nights needed (1-5).'),
        brands: { type: 'array', items: { type: 'string', enum: Object.keys(HOTEL_BRANDS) }, description: 'Hotel programs to include.' },
        max_points: num('Maximum points per night.'),
      },
    },
  },
  {
    name: 'create_watch',
    description: 'Create a background alert that re-runs a flight search periodically and notifies the user of new or cheaper award space.',
    parameters: { type: 'object', properties: { ...FLIGHT_PROPS, use_previous: bool('Base the alert on the last search (overrides apply on top).'), name: str('Short label for the alert.'), interval_hours: num('Check frequency in hours (min 0.5, default 6).') } },
  },
  { name: 'list_watches', description: 'List the user\'s active alerts with their best current match.', parameters: { type: 'object', properties: {} } },
  {
    name: 'get_programs',
    description: 'Mileage program information, including alliance and the user’s balance.',
    parameters: { type: 'object', properties: { programs: strArr('Program codes or names.') } },
  },
  {
    name: 'avios_quote',
    description: 'Award-chart price in Avios (off-peak and peak) for a route on British Airways, Iberia, Qatar and Finnair, with routings, bands and the season of given dates. No API quota used. Use for "how many Avios…" questions; then search_flights to find actual seats.',
    parameters: {
      type: 'object', required: ['origin', 'destination'], properties: {
        origin: str('City, airport code or comma-separated codes'), destination: str('City, airport code or comma-separated codes'),
        cabin: { type: 'string', enum: CABINS }, date: str('Outbound date YYYY-MM-DD (optional, for peak/off-peak)'), return_date: str('Return date YYYY-MM-DD (optional)'),
        round_trip: { type: 'boolean' }, passengers: num('Number of travellers'), companion_voucher: { type: 'boolean', description: 'BA companion voucher (2-for-1 Avios on BA).' },
        upgrade_voucher: { type: 'boolean', description: 'BA upgrade voucher (pay the cabin below, return trips).' }, partners: { type: 'boolean', description: 'Include partner-airline charts.' },
      },
    },
  },
  {
    name: 'avios_destinations',
    description: 'Every destination reachable from an origin on a fixed Avios award chart (British Airways, Iberia, Qatar, Finnair), cheapest first, with each airline\'s off-peak and peak price, routing and band. No API quota used. Use for "where can I go with N Avios", "cheapest Avios destinations from X", "which airlines fly from X to Y on Avios". Then search_flights to find actual seats.',
    parameters: {
      type: 'object', properties: {
        origin: str('City, airport code or comma-separated codes. Empty = the user\'s first home airport.'), cabin: { type: 'string', enum: CABINS },
        destination: str('Optional filter: city, country or region ("Asia", "Japan", "Caribbean").'), max_avios: num('Optional one-way budget per traveller.'),
        season: { type: 'string', enum: ['off', 'peak'], description: 'Price used for sorting and the budget (default off).' },
        airlines: strArr('Optional chart ids: ba, ib, qr, ay.'), nonstop: { type: 'boolean' }, limit: num('Max destinations to return (default 15, max 40).'),
      },
    },
  },
  {
    name: 'avios_start_points',
    description: 'Reverse of avios_destinations: the cheapest airports to START a trip to a destination on a fixed Avios award chart (British Airways, Iberia, Qatar, Finnair), cheapest first, with each airline\'s off-peak and peak price and routing. Connections through a hub that is itself a start point are omitted (start at the hub instead). No API quota used. Use for "where should I fly from to get to X cheaply with Avios", "cheapest place to start for Tokyo", "is it cheaper to go to Y from Madrid or London".',
    parameters: {
      type: 'object', required: ['destination'], properties: {
        destination: str('City, airport code, country or region to fly to.'), cabin: { type: 'string', enum: CABINS },
        origin: str('Optional filter on the starting points: city, country or region ("Europe", "Spain", "LON").'), max_avios: num('Optional one-way budget per traveller.'),
        season: { type: 'string', enum: ['off', 'peak'], description: 'Price used for sorting and the budget (default off).' },
        airlines: strArr('Optional chart ids: ba, ib, qr, ay.'), nonstop: { type: 'boolean' }, limit: num('Max start points to return (default 15, max 40).'),
      },
    },
  },
  {
    name: 'price_history',
    description: 'Historical lowest prices observed by this app for a route (helps judge whether a price is good).',
    parameters: { type: 'object', required: ['origin', 'destination'], properties: { origin: str('IATA code'), destination: str('IATA code'), cabin: { type: 'string', enum: CABINS } } },
  },
  { name: 'lookup_place', description: 'Resolve an ambiguous place name to airports (e.g. "Portland", "San Jose").', parameters: { type: 'object', required: ['query'], properties: { query: str('Place name or code') } } },
  { name: 'get_quota', description: 'Account-wide API calls used in the current quota period and cache stats. Remaining calls are also provided if explicitly requested.', parameters: { type: 'object', properties: {} } },
  { name: 'set_home_airports', description: 'Save the user\'s default departure airports.', parameters: { type: 'object', required: ['airports'], properties: { airports: strArr('IATA codes or city names') } } },
  {
    name: 'seats_live_search',
    description: 'Check one specific route, date and mileage program via seats.aero MCP. Uses live-search and API allowances; observations may be reused for hours. Only call when the user explicitly requests a live check, never automatically. Not all programs are supported. Ask for exact airports, date and programme rather than guessing; never retry automatically.',
    parameters: { type: 'object', required: ['origin', 'destination', 'date', 'program'], properties: {
      origin: str('Specific origin airport IATA code'), destination: str('Specific destination airport IATA code'),
      date: str('Exact departure date YYYY-MM-DD'), program: str('One mileage program code'),
      min_seats: num('Number of passengers needing seats, 1–9'), max_stops: num('Maximum stops, 0 for nonstop'),
    } },
  },
  {
    name: 'ba_live_availability',
    description: 'LIVE reward seats from the airline\'s own reward finder on avios.com for ONE route and ONE month, with chart Avios per day. programme "ba" (default) is British Airways\' finder (BA flights plus the Iberia flights BA sells); "iberia" is Iberia\'s finder (Iberia Group flights plus the BA/oneworld flights Iberia sells, priced on Iberia\'s charts). "finnair" cannot be searched live and only returns a link to Finnair\'s own award search. Set return_month for a round trip: the way back is searched in the same call (about 1 min instead of 30 s) and you also get the cheapest outbound + return pair. Fresher than seats.aero\'s cache but slow and rate-limited. Call it ONLY when the user explicitly asks for live / real-time availability, to check the airline\'s own site, or to verify a result there. One call per month the user asks about; never loop over months, routes or programmes. The user sees the result as live calendar cards.',
    parameters: {
      type: 'object', required: ['origin', 'destination'], properties: {
        origin: str('One airport or city code (LHR, LON, MAD, NYC) or city name. Not a country or region.'),
        destination: str('One airport or city code or city name.'),
        month: str('Month YYYY-MM, from this month to 12 months ahead. Default: the month of date, else next month.'),
        date: str('Optional day YYYY-MM-DD: also lists that day\'s flights.'),
        return_month: str('Round trips only: month YYYY-MM to search the way back (destination → origin), not before month. Default: the month of return_date.'),
        return_date: str('Round trips only: return day YYYY-MM-DD; also lists that day\'s return flights.'),
        cabin: { type: 'string', enum: CABINS, description: 'Cabin to focus on. The summary always covers every cabin.' },
        refresh: bool('Skip the 10-minute cache. Only when the user asks to check again.'),
        programme: { type: 'string', enum: ['ba', 'iberia', 'finnair'], description: 'Whose finder: ba (default) unless the user names Iberia or Finnair.' },
      },
    },
  },
];

/** Live searches are slow and avios.com blocks frequent ones, so the model gets a couple per message. */
export const BA_LIVE_PER_TURN = 2;

export interface ToolContext { state: AgentState; lang: Lang; emit: Emit; widgets: Widget[]; baLiveCalls?: number; seatsLiveCalls?: number }

function pushWidget(ctx: ToolContext, w: Widget) { ctx.widgets.push(w); ctx.emit({ type: 'widget', widget: w }); }

function resolvePlaces(list: unknown, errors: string[]): { places: Place[]; anywhere: boolean; theme?: string } {
  const out: Place[] = [];
  let anywhere = false, theme: string | undefined;
  for (const raw of Array.isArray(list) ? list : typeof list === 'string' ? [list] : []) {
    const s = String(raw).trim();
    if (!s) continue;
    if (/^(anywhere|everywhere|any|cualquier(?: sitio| lugar| destino)?)$/i.test(s)) { anywhere = true; continue; }
    const th = THEMES.find((t) => t.key === s.toLowerCase() || normalize(t.en) === normalize(s));
    if (th) { theme = th.key; anywhere = true; out.push({ kind: 'region', key: `theme-${th.key}`, label: th.en, airports: th.airports, seatsRegion: null }); continue; }
    const p = resolvePlace(s);
    if (p) out.push(p); else errors.push(`Unknown place "${s}"`);
  }
  return { places: out, anywhere, theme };
}

function resolveProgram(s: string): string | undefined {
  const n = normalize(s);
  if (PROGRAM_BY_CODE[n]) return n;
  return PROGRAMS.find((p) => normalize(p.name) === n || p.aliases.some((a) => normalize(a) === n))?.code;
}
function resolveBank(s: string): string | undefined {
  const n = normalize(s);
  return BANKS.find((b) => b.code === n || normalize(b.short) === n || normalize(b.name) === n || b.aliases.some((a) => normalize(a) === n))?.code;
}
function resolveCarriers(list: string[]): { carriers: string[]; alliance?: string } {
  const carriers: string[] = [];
  let alliance: string | undefined;
  for (const s of list) {
    const n = normalize(s).replace(/\s+alliance$/, '');
    if (['star', 'oneworld', 'skyteam', 'one world', 'sky team'].includes(n)) {
      alliance = n.replace(' ', '');
      carriers.push(...allianceCarriers(alliance as 'star'));
      continue;
    }
    const up = s.trim().toUpperCase();
    if (AIRLINE_BY_CODE[up]) { carriers.push(up); continue; }
    const a = AIRLINES.find((x) => normalize(x.name) === n || x.aliases.some((al) => normalize(al) === n));
    if (a) carriers.push(a.code);
  }
  return { carriers: [...new Set(carriers)], alliance };
}

const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const asDate = (v: unknown) => (typeof v === 'string' && dateRe.test(v) ? v : undefined);
const asNum = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);
const asStrArr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).filter(Boolean) : typeof v === 'string' && v ? v.split(',').map((x) => x.trim()) : []);

/** Converts tool arguments into criteria, optionally layered over the previous search. */
export function argsToCriteria(a: Record<string, unknown>, base: Criteria | undefined, errors: string[]): Criteria {
  const c: Criteria = base ? structuredClone(base) : { origins: [], destinations: [] };
  if (a.origins !== undefined) {
    const r = resolvePlaces(a.origins, errors);
    c.origins = r.places;
  }
  if (a.destinations !== undefined) {
    const r = resolvePlaces(a.destinations, errors);
    c.destinations = r.places; c.anywhere = r.anywhere || undefined; c.theme = r.theme;
  }
  const exact = asDate(a.exact_date), s = asDate(a.start_date), e = asDate(a.end_date);
  if (exact) c.dates = { start: exact, end: exact, exactDay: true };
  else if (s || e) c.dates = { start: s ?? e!, end: e ?? s! };
  const rExact = asDate(a.return_date), rs = asDate(a.return_start_date), re = asDate(a.return_end_date);
  if (rExact) { c.returnDates = { start: rExact, end: rExact, exactDay: true }; c.roundTrip = true; }
  else if (rs || re) { c.returnDates = { start: rs ?? re!, end: re ?? rs! }; c.roundTrip = true; }
  if (typeof a.round_trip === 'boolean') { c.roundTrip = a.round_trip; if (!a.round_trip) { c.returnDates = undefined; c.nights = undefined; } }
  const minN = asNum(a.min_nights), maxN = asNum(a.max_nights);
  if (minN !== undefined || maxN !== undefined) { c.nights = { min: minN ?? 1, max: maxN ?? Math.max(minN ?? 1, 30) }; c.roundTrip = true; }
  if (a.cabins !== undefined) { const cab = asStrArr(a.cabins).filter((x): x is Cabin => (CABINS as string[]).includes(x)); c.cabins = cab.length ? cab : undefined; }
  if (a.passengers !== undefined) c.passengers = asNum(a.passengers);
  if (a.max_miles !== undefined) c.maxMiles = asNum(a.max_miles) || undefined;
  if (a.max_taxes_usd !== undefined) c.maxTaxes = asNum(a.max_taxes_usd);
  if (typeof a.direct_only === 'boolean') c.directOnly = a.direct_only || undefined;
  if (a.max_stops !== undefined) { c.maxStops = asNum(a.max_stops); if (c.maxStops === 0) c.directOnly = true; }
  if (a.max_duration_hours !== undefined) c.maxDurationHours = asNum(a.max_duration_hours);
  if (a.depart_after_hour !== undefined) c.departAfter = asNum(a.depart_after_hour);
  if (a.depart_before_hour !== undefined) c.departBefore = asNum(a.depart_before_hour);
  if (a.aircraft !== undefined) { const ac = asStrArr(a.aircraft); c.aircraft = ac.length ? ac : undefined; }
  if (a.programs !== undefined) {
    const list = asStrArr(a.programs);
    const codes = list.map((x) => resolveProgram(x)).filter((x): x is string => !!x);
    for (const x of list) if (!resolveProgram(x)) errors.push(`Unknown program "${x}"`);
    c.sources = codes.length ? codes : undefined;
  }
  if (a.banks !== undefined) { const b = asStrArr(a.banks).map(resolveBank).filter((x): x is string => !!x); c.banks = b.length ? b : undefined; }
  if (a.airlines !== undefined) {
    const r = resolveCarriers(asStrArr(a.airlines));
    c.carriers = r.carriers.length ? r.carriers : undefined; c.alliance = r.alliance;
  }
  if (a.weekdays !== undefined) { const w = (Array.isArray(a.weekdays) ? a.weekdays : []).map(Number).filter((x) => x >= 0 && x <= 6); c.weekdays = w.length ? w : undefined; }
  if (typeof a.sort === 'string') c.sort = a.sort as Criteria['sort'];
  return c;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

function rowForLlm(r: CompactRow, full?: { direct: boolean; seats: number; seatsKnown: boolean; airlines: string[]; deal?: string; affordable?: unknown[] }) {
  return {
    ref: r.i, leg: r.leg === 'ret' ? 'return' : undefined, date: r.date, from: r.origin, to: r.destination, cabin: r.cabin, miles: r.miles, taxes_usd: r2(r.taxesUsd),
    program: r.source, nonstop: full?.direct, seats: full?.seatsKnown ? full.seats : undefined, airlines: full?.airlines?.slice(0, 4), deal: full?.deal,
    bookable_with_balance: full?.affordable?.length ? true : undefined,
  };
}

export async function executeTool(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<unknown> {
  if (Array.isArray(args.banks) && args.banks.length) return { error: 'Bank transfer filters and partner lookups are no longer supported.' };
  const { lang, emit } = ctx;
  const errors: string[] = [];
  switch (name) {
    case 'search_flights': {
      const c = argsToCriteria(args, args.refine_previous ? ctx.state.criteria : undefined, errors);
      if (!c.origins.length && !getSettings().homeAirports.length) return { error: 'missing_origin', message: 'No origin given and the user has no home airport. Ask where they are flying from.', unresolved: errors };
      if (!c.destinations.length && !c.anywhere && !c.origins.length) return { error: 'missing_destination', unresolved: errors };
      const out = await runFlightSearch(c, lang, emit, args.view as never);
      ctx.state.criteria = c;
      if (out.prepared.missing) return { error: `missing_${out.prepared.missing}`, unresolved: errors };
      pushWidget(ctx, { type: 'criteria', chips: criteriaChips(c, lang) });
      for (const w of out.widgets) pushWidget(ctx, w);
      ctx.state.lastRows = out.compact;
      ctx.state.lastKind = out.widgets.some((w) => w.type === 'destinations') ? 'explore' : 'flight';
      const res = out.result!;
      const byKey = new Map([...res.rows, ...(res.roundTrip?.returnRows ?? [])].map((r) => [r.key, r]));
      const explore = out.widgets.find((w) => w.type === 'destinations');
      const summary: Record<string, unknown> = {
        searched: {
          from: out.prepared.query.origins, to: out.prepared.query.destinations.length > 15 ? `${out.prepared.query.destinations.length} airports` : out.prepared.query.destinations,
          dates: [res.resolved.startDate, res.resolved.endDate], exact_date: out.prepared.highlightDate, cabins: c.cabins ?? 'all', used_home_airports: out.prepared.usedHome || undefined,
          round_trip: c.roundTrip && !explore ? true : undefined,
        },
        total_options: res.totalRows,
        unresolved: errors.length ? errors : undefined,
        warnings: res.meta.warnings.length ? res.meta.warnings : undefined,
        note: 'The user already sees all results as interactive cards. Summarize highlights in 3-6 lines and refer to options as #ref.',
      };
      if (explore && explore.type === 'destinations') {
        summary.destinations = out.compact.slice(0, 30).map((r) => {
          const a = getAirport(r.destination);
          return { ...rowForLlm(r, byKey.get(r.key)), city: a?.city, country: a?.countryName };
        });
        summary.destination_count = explore.items.length;
      } else {
        summary.options = out.compact.filter((r) => r.leg === 'out').slice(0, 20).map((r) => rowForLlm(r, byKey.get(r.key)));
        summary.by_program = res.summary.byProgram.slice(0, 10).map((p) => ({ program: p.source, count: p.count, min_miles: p.minMiles }));
        summary.by_cabin = Object.fromEntries(Object.entries(res.summary.byCabin).map(([k, v]) => [k, { count: v!.count, min_miles: v!.minMiles }]));
        if (res.roundTrip) {
          summary.return_options = out.compact.filter((r) => r.leg === 'ret').slice(0, 12).map((r) => rowForLlm(r, byKey.get(r.key)));
          const refOf = (k: string) => out.compact.find((r) => r.key === k)?.i;
          summary.best_round_trips = res.roundTrip.combos.slice(0, 6).map((x) => ({ out_ref: refOf(x.outKey), return_ref: refOf(x.retKey), nights: x.nights, cabin: x.cabin, total_miles: x.totalMiles, total_taxes_usd: x.totalTaxesUsd }));
        }
      }
      return summary;
    }
    case 'get_flight_details': {
      const ref = asNum(args.ref) ?? 1;
      const row = ctx.state.lastRows?.find((r) => r.i === ref);
      if (!row) return { error: `No option #${ref} in the latest results (have 1-${ctx.state.lastRows?.length ?? 0}).` };
      const d = await runDetails(row, lang, emit);
      pushWidget(ctx, d.widget);
      return {
        option: rowForLlm(row),
        itineraries: d.widget.trips.slice(0, 6).map((t) => ({
          departs: t.departsAt, arrives: t.arrivesAt, duration_min: t.durationMin, stops: t.stops, via: t.connections, flights: t.flightNumbers,
          aircraft: t.aircraft, fare_classes: t.fareClasses, miles: t.miles, taxes: t.taxes, currency: t.taxesCurrency, seats: t.seats || undefined,
        })),
        booking_links: d.widget.bookingLinks.slice(0, 3),
        note: 'Details and booking links are already displayed to the user.',
      };
    }
    case 'search_hotels': {
      const location = String(args.location ?? '').trim();
      if (!location) return { error: 'location required' };
      const h = await runHotelSearch({ location, startDate: asDate(args.start_date), endDate: asDate(args.end_date), nights: asNum(args.nights), sources: asStrArr(args.brands).map((b) => b.toLowerCase()), maxPoints: asNum(args.max_points) }, lang, emit);
      pushWidget(ctx, h.widget);
      ctx.state.lastKind = 'hotel';
      return {
        count: h.count, dates: h.widget.dateRange,
        hotels: h.widget.results.slice(0, 15).map((r) => ({
          name: r.hotel.name, program: r.hotel.source, brand: r.hotel.brand, category: r.hotel.awardCategory || undefined, city: r.hotel.city,
          points: r.standardPoints || undefined, suite_points: r.suitePoints || undefined, date: r.standardDate || r.suiteDate, cash: r.standardCash ? `${r.standardCash} ${r.currency}` : undefined, cpp: r.cpp || undefined,
        })),
        note: 'Hotels are displayed to the user as cards.',
      };
    }
    case 'create_watch': {
      const c = argsToCriteria(args, args.use_previous ? ctx.state.criteria : undefined, errors);
      const hours = asNum(args.interval_hours);
      const r = await createFlightWatch(c, { name: typeof args.name === 'string' ? args.name : undefined, intervalMinutes: hours ? Math.round(hours * 60) : getSettings().defaultWatchIntervalMinutes });
      if (r.prepared.missing) return { error: `missing_${r.prepared.missing}`, unresolved: errors };
      pushWidget(ctx, { type: 'watch', watch: r.watch });
      return { created: true, name: r.watch.name, spec: describeSpec(r.watch.spec), interval_hours: r.watch.intervalMinutes / 60, current_matches: r.initialMatches, best: r.watch.best, error: r.error };
    }
    case 'list_watches': {
      const watches = listWatches();
      pushWidget(ctx, { type: 'watches', watches });
      return watches.map((w) => ({ name: w.name, spec: describeSpec(w.spec), active: w.active, best: w.best, matches: w.matchCount, last_run: w.lastRunAt ? new Date(w.lastRunAt).toISOString() : null, error: w.lastError }));
    }
    case 'get_programs': {
      const progs = asStrArr(args.programs).map(resolveProgram).filter((x): x is string => !!x);
      const pc = programCards(progs.length ? progs : undefined);
      pushWidget(ctx, { type: 'programs', programs: pc, banks: [] });
      return {
        programs: pc.map((p) => ({ code: p.code, name: p.name, airline: p.airline, alliance: p.alliance, cpp: p.cpp, balance: p.balance, notes: p.notes })),
      };
    }
    case 'avios_quote': {
      const d = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
      const cabin = typeof args.cabin === 'string' && (CABINS as string[]).includes(args.cabin) ? (args.cabin as Cabin) : 'economy';
      const q = aviosQuote({
        from: String(args.origin ?? ''), to: String(args.destination ?? ''), cabin, date: d(args.date), returnDate: d(args.return_date), roundTrip: !!args.round_trip,
        passengers: typeof args.passengers === 'number' ? args.passengers : undefined, companion: !!args.companion_voucher, upgrade: !!args.upgrade_voucher, partners: !!args.partners,
        balance: Object.entries(getSettings().balances).filter(([k]) => ['british', 'iberia', 'qatar', 'finnair'].includes(k)).reduce((s, [, v]) => s + v, 0) || undefined,
      });
      pushWidget(ctx, { type: 'avios', quote: q });
      return {
        from: q.from, to: q.to, distance_miles: q.distance, cabin: q.cabin, round_trip: q.roundTrip, passengers: q.passengers,
        options: q.options.slice(0, 6).map((o) => ({
          airline: o.name, seats_aero_program: o.source, route: o.route.join('-'), band: o.band, nonstop: o.nonstop, detour: o.detour, estimated: o.estimated,
          one_way_per_person: o.oneWay[cabin], total: o.total[cabin], season: o.season,
          ...(o.fare?.oneWay[cabin] ? { [`${o.fare.label.toLowerCase()}_fare_one_way`]: o.fare.oneWay[cabin], fare_note: `Price shown is the ${o.fare.base} fare` } : {}),
          ...(o.upgrades?.[cabin] ? { upgrade_paid_ticket_one_way: o.upgrades[cabin] } : {}),
        })),
        nearby_cheaper: q.nearby, warnings: q.warnings,
      };
    }
    case 'avios_destinations':
    case 'avios_start_points': {
      const reverse = name === 'avios_start_points';
      const origin = String(args.origin ?? '').trim();
      const dest = String(args.destination ?? '').trim();
      const from = reverse ? origin : origin || getSettings().homeAirports[0];
      if (!reverse && !from) return { error: 'No origin given and no home airport saved.' };
      if (reverse && !dest) return { error: 'A destination is required.' };
      const cabin = typeof args.cabin === 'string' && (CABINS as string[]).includes(args.cabin) ? (args.cabin as Cabin) : 'economy';
      const season = args.season === 'peak' ? 'peak' : 'off';
      const only = asStrArr(args.airlines).map((a) => a.toLowerCase());
      const max = typeof args.max_avios === 'number' && args.max_avios > 0 ? args.max_avios : undefined;
      const limit = Math.min(40, Math.max(1, typeof args.limit === 'number' ? Math.round(args.limit) : 15));
      let within: Set<string> | undefined;
      if (!reverse && dest) {
        const pl = resolvePlace(dest);
        if (!pl) return { error: `Unknown destination: ${dest}` };
        within = new Set(pl.airports);
      }
      let m;
      try { m = aviosMap(reverse ? { to: dest, from: from || undefined, cabin } : { from, cabin }); } catch (e) { return { error: (e as Error).message }; }
      const price = (o: (typeof m.places)[number]['options'][number]) => { const p = o.prices[cabin]; return p ? (season === 'peak' ? p.peak ?? p.off : p.off) : undefined; };
      const rows = m.places
        .filter((d) => !within || within.has(d.code))
        .map((d) => ({ d, opts: d.options.filter((o) => (!only.length || only.includes(o.chart)) && (!args.nonstop || o.nonstop) && price(o) !== undefined && (!max || price(o)! <= max)).sort((a, b) => price(a)! - price(b)!) }))
        .filter((r) => r.opts.length)
        .sort((a, b) => price(a.opts[0])! - price(b.opts[0])!);
      const chartName = new Map(m.charts.map((c) => [c.id, c.shortName]));
      const link = new URLSearchParams({ view: 'charts' });
      if (from) link.set('from', from);
      if (reverse) link.set('to', dest);
      link.set('cabin', cabin);
      const list = rows.slice(0, limit).map(({ d, opts }) => ({
        code: d.code, city: d.city, country: d.country,
        options: opts.slice(0, 4).map((o) => ({ airline: chartName.get(o.chart), route: o.route.join('-'), band: o.band, nonstop: o.nonstop, off_peak: o.prices[cabin]!.off, peak: o.prices[cabin]!.peak ?? null, on_seats_aero: o.seen, estimated: o.estimated || undefined })),
      }));
      const missing = m.charts.filter((c) => !c.serves).map((c) => ({ airline: c.shortName, nearest: c.nearest }));
      const note = 'One-way per traveller, fixed award-chart prices; taxes and positioning flights not included. Peak null = the chart has no peak price.';
      if (reverse) {
        return {
          to: m.to?.label, origin_filter: m.from?.label, cabin, season, matching_start_points: rows.length,
          map_link: `#/explore?${link}`, start_points: list, airlines_not_flying_to_destination: missing, note,
        };
      }
      return {
        from: m.from?.label, cabin, season, matching_destinations: rows.length,
        map_link: `#/explore?${link}`, destinations: list, airlines_not_flying_from_origin: missing, note,
      };
    }
    case 'price_history': {
      const o = String(args.origin ?? '').toUpperCase(), d = String(args.destination ?? '').toUpperCase();
      const h = routeHistory(o, d, typeof args.cabin === 'string' ? (args.cabin as Cabin) : undefined);
      return { route: `${o}-${d}`, stats: h.stats, recent_observations: (h.byObserved as unknown[]).slice(-20), note: h.stats.length ? undefined : 'No history yet; it builds up as searches run.' };
    }
    case 'lookup_place': {
      const q = String(args.query ?? '');
      const exact = resolvePlace(q);
      const alts = suggest(q, 8);
      return { best: exact ? { kind: exact.kind, code: exact.key, label: exact.label, airports: exact.airports.slice(0, 12), alternatives: exact.alternatives?.map((a) => ({ code: a.key, label: a.label })) } : null, candidates: alts.map((p) => ({ kind: p.kind, code: p.key, label: p.label })) };
    }
    case 'get_quota': {
      const w = quotaWidget();
      pushWidget(ctx, w);
      return w.type === 'quota' ? { seats_used: quotaUsage(w.seats)?.used ?? null, seats_remaining: w.seats.remaining, seats_limit: w.seats.limit, calls_today: w.seats.callsToday, cache_hits_today: w.seats.cacheHitsToday, rooms_used: quotaUsage(w.rooms)?.used ?? null, rooms_remaining: w.rooms.remaining, cache_entries: w.cache.entries } : {};
    }
    case 'set_home_airports': {
      const codes = [...new Set(asStrArr(args.airports).flatMap((s) => resolvePlace(s)?.airports.slice(0, 4) ?? []))];
      if (!codes.length) return { error: 'Could not resolve any airport.' };
      updateSettings({ homeAirports: codes });
      return { saved: codes };
    }
    case 'seats_live_search': {
      ctx.seatsLiveCalls = (ctx.seatsLiveCalls ?? 0) + 1;
      if (ctx.seatsLiveCalls > 1) return { error: 'limit', message: 'Only one seats.aero live search per message. Ask again for another leg or date; do not retry automatically.' };
      try {
        return await searchSeatsLive({
          origin: args.origin, destination: args.destination, date: args.date, program: args.program,
          minSeats: args.min_seats, maxStops: args.max_stops,
        });
      } catch (e) {
        if (e instanceof SeatsLiveError) return { error: e.code, message: e.message, retry_after_seconds: e.retryAfter };
        throw e;
      }
    }
    case 'ba_live_availability': {
      const code = (v: unknown) => { const p = typeof v === 'string' && v.trim() ? resolvePlace(v) : undefined; return p && baCode(p); };
      const origin = code(args.origin), destination = code(args.destination);
      const asked = typeof args.programme === 'string' ? args.programme.toLowerCase() : 'ba';
      if (!origin || !destination) {
        return { error: 'invalid', message: `Could not turn the ${origin ? 'destination' : 'origin'} into one airport or city code. The live finder needs a single airport or city, not a country or region; use lookup_place if unsure.` };
      }
      const date = asDate(args.date);
      if (asked === 'finnair') {
        const month = args.month ?? liveMonth(date);
        if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
          return { error: 'invalid', message: 'month must be YYYY-MM with a month from 01 to 12.' };
        }
        return {
          error: 'unsupported', programme: 'finnair',
          message: 'Finnair cannot be searched live here: avios-cli has no Finnair reward search, and Finnair blocked our automated requests.',
          finnair_award_search_url: finnairAwardUrl(origin, destination, date ?? `${month}-01`),
          hint: 'Explain this in one line and give the user the finnair_award_search_url as a Markdown link (it opens Finnair\'s award search in their browser, one way). BA and Iberia live searches check their own programmes, not Finnair Plus availability or prices. Do not call the tool again for Finnair.',
        };
      }
      if (!isLiveProgramme(asked)) return { error: 'invalid', message: `programme must be ba, iberia or finnair, not "${asked}".` };
      const programme: LiveProgramme = asked;
      const month = typeof args.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(args.month) ? args.month : liveMonth(date);
      const cabin = typeof args.cabin === 'string' && (CABINS as string[]).includes(args.cabin) ? (args.cabin as Cabin) : undefined;
      const returnDate = asDate(args.return_date);
      const returnMonth = typeof args.return_month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(args.return_month) ? args.return_month : returnDate?.slice(0, 7);
      ctx.baLiveCalls = (ctx.baLiveCalls ?? 0) + 1;
      if (ctx.baLiveCalls > BA_LIVE_PER_TURN) {
        return { error: 'limit', message: `Only ${BA_LIVE_PER_TURN} live searches per message: they are slow and avios.com blocks frequent searches. Tell the user to use the month arrows on the live card, or ask again.` };
      }
      let out: BaLiveOutcome;
      try {
        out = await runBaLive({ origin, destination, month, cabin, date, returnMonth, returnDate, refresh: args.refresh === true, programme });
      } catch (e) {
        if (e instanceof BaLiveError) return baLiveErrorForLlm(e, programme);
        throw e;
      }
      pushWidget(ctx, out.widget);
      if (out.inbound) pushWidget(ctx, out.inbound.widget);
      return baLiveForLlm(out, cabin);
    }
    default:
      return { error: `Unknown tool ${name}` };
  }
}

/** What the model should do about each bridge error; {p} is the programme name, {slug} its avios-cli name. */
const BA_LIVE_HINTS: Record<string, string> = {
  not_installed: 'Live search is not set up on this server (avios-cli is missing). Point the user to Settings → Avios logins. Do not retry.',
  not_logged_in: 'The {p} login is missing. The user must log in under Settings → Avios logins (or run `npm run avios-login {slug}` on the server; avios-cli’s own `avios login iberia` is broken). Do not retry.',
  expired: 'The {p} login has expired. The user must log in again under Settings → Avios logins. Do not retry.',
  login_required: '{p} asked to log in again. The user must use Log in under Settings → Avios logins. Do not retry.',
  wrong_programme: 'avios-cli is logged in to the wrong programme. The user must log in to {p} under Settings → Avios logins. Do not retry.',
  busy: 'Another live search is running. Do not retry in this message; suggest trying again in about retry_after_seconds.',
  blocked: 'avios.com is temporarily blocking live searches from this connection; live search is paused. Do not retry; offer a seats.aero search_flights instead.',
  timeout: '{p} did not answer in time. Do not retry in this message.',
  out_of_range: '{p} sells reward seats from the current month to about 12 months ahead. Ask for a month in that window.',
  invalid: 'Fix the arguments: one airport or city code each side, month YYYY-MM, return_month not before month.',
  login_in_progress: 'The user is logging in to {p} in Settings right now. Ask them to finish the login, then try again. Do not retry.',
};

function baLiveHint(code: string, programme: LiveProgramme) {
  return (BA_LIVE_HINTS[code] ?? 'Do not retry in this message.').replaceAll('{p}', LIVE_NAME[programme]).replaceAll('{slug}', programme);
}

function baLiveErrorForLlm(e: BaLiveError, programme: LiveProgramme) {
  return { error: e.code, message: e.message, retry_after_seconds: e.retryAfter, hint: baLiveHint(e.code, programme) };
}

function baLiveLegForLlm(w: BaLiveWidget, cabin?: Cabin) {
  const best = (b: BaBest) => ({ avios: b.avios ?? null, date: b.date, flight: b.flight, seats: b.seats, peak: b.peak || undefined, estimate: b.estimate || undefined });
  const scope = cabin ? [cabin] : CABINS.filter((c) => w.best[c]);
  return {
    route: `${w.origin}-${w.destination}`, month: w.month,
    best_by_cabin: Object.fromEntries(CABINS.filter((c) => w.best[c]).map((c) => [c, best(w.best[c]!)])),
    days_with_seats: w.daysWithSeats,
    days: w.days.filter((d) => scope.some((c) => d.best[c])).map((d) => ({
      date: d.date, ...Object.fromEntries(scope.filter((c) => d.best[c]).map((c) => [c, { avios: d.best[c]!.avios ?? null, seats: d.best[c]!.seats, peak: d.best[c]!.peak || undefined }])),
    })),
    ...(w.date ? {
      date: w.date,
      flights_on_date: w.flights!.map((f) => ({ flights: f.flights.join('+'), route: f.route.join('-'), depart: f.depart, arrive: f.arrive, operators: f.operators, cabins: f.cabins })),
    } : {}),
  };
}

function baLiveForLlm({ widget: w, cal, inbound, inboundError, roundTrip }: BaLiveOutcome, cabin?: Cabin) {
  const prog = cal.programme ?? 'ba', who = prog === 'ba' ? 'BA' : LIVE_NAME[prog];
  return {
    source: `${LIVE_NAME[prog]} reward flight finder (live)`, programme: prog, ...baLiveLegForLlm(w, cabin),
    fetched_at: w.fetchedAt, from_cache: cal.cached || undefined,
    ...(inbound ? {
      return: baLiveLegForLlm(inbound.widget, cabin),
      cheapest_round_trip_by_cabin: Object.fromEntries(Object.entries(roundTrip ?? {}).map(([c, r]) => [c, { avios: r.avios, out: r.out.date, back: r.back.date, out_flight: r.out.flight, back_flight: r.back.flight }])),
    } : {}),
    ...(inboundError ? { return_error: { code: inboundError.code, message: inboundError.message, hint: baLiveHint(inboundError.code, prog) } } : {}),
    note: [
      w.days.length ? '' : `${who} shows no reward seats on this route this month. `,
      inbound && !inbound.widget.days.length ? `${who} shows no reward seats on the way back that month. ` : '',
      `The user already sees ${inbound ? 'two live calendar cards (outbound and return)' : 'a live calendar card'} (click a day for its flights, arrows for other months); summarize in 2-4 lines. `,
      `Avios are one way per adult from the published award chart for each flight's season, before taxes and fees; a round trip is outbound + return; ${who}'s checkout is final. `,
      prog === 'iberia'
        ? 'Economy is Iberia\'s Basic fare. estimate = a flight not operated by the Iberia Group (e.g. BA, Finnair), priced on Iberia\'s oneworld chart. Live seats can go quickly; book on avios.com (Iberia) or iberia.com.'
        : 'estimate = Iberia/partner flight priced on BA\'s partner chart. Live seats can go quickly; book on avios.com.',
    ].join(''),
  };
}

export function toolStatus(name: string, lang: Lang): string {
  const m: Record<string, [string, string]> = {
    search_flights: ['Searching award space…', 'Buscando disponibilidad…'],
    get_flight_details: ['Loading itinerary…', 'Cargando itinerario…'],
    search_hotels: ['Searching hotels…', 'Buscando hoteles…'],
    create_watch: ['Creating alert…', 'Creando alerta…'],
    list_watches: ['Loading alerts…', 'Cargando alertas…'],
    get_programs: ['Checking programs…', 'Consultando programas…'],
    avios_quote: ['Checking the Avios charts…', 'Consultando las tablas de Avios…'],
    avios_destinations: ['Mapping Avios destinations…', 'Buscando destinos con Avios…'],
    avios_start_points: ['Finding the cheapest places to start…', 'Buscando desde dónde salir más barato…'],
    ba_live_availability: ['Checking live reward seats (about 30 s)…', 'Consultando plazas en vivo (unos 30 s)…'],
    seats_live_search: ['Checking seats.aero live availability…', 'Consultando disponibilidad en vivo en seats.aero…'],
    price_history: ['Checking price history…', 'Consultando historial…'],
    lookup_place: ['Looking up airports…', 'Buscando aeropuertos…'],
    get_quota: ['Checking quota…', 'Consultando cuota…'],
    set_home_airports: ['Saving home airports…', 'Guardando aeropuertos…'],
  };
  const [en, es] = m[name] ?? ['Working…', 'Trabajando…'];
  return L(lang, en, es);
}

export function programListForPrompt(): string {
  return PROGRAMS.map((p) => `${p.code}=${p.name}`).join('; ');
}

export { programName };
