import { getAirport, distanceMiles } from './airports.ts';
import type { TripSegment } from './search.ts';
import { addDays, daysBetween, todayIso } from './util.ts';

export interface ScheduleRequest {
  origin: string; destination: string; departsAt: string; arrivesAt: string;
  durationMin: number; flightNumbers: string[];
}
export interface ScheduleResult {
  status: 'scheduled' | 'approximate' | 'unavailable'; segments: TripSegment[]; sources: string[];
  durationCheck?: { flightMinutes: number; layoverMinutes: number; totalMinutes: number; awardMinutes: number; differenceMinutes: number };
}
interface ScheduledLeg extends TripSegment { departsAtUtc: string; arrivesAtUtc: string; sourceUrl: string }
type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {};
const localMinute = (value: string) => value.replace(' ', 'T').slice(0, 16);
const stamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;
const cache = new Map<string, { expires: number; value: Promise<ScheduledLeg | null> }>();

const IATA_TO_ICAO: Record<string, string> = {
  A3: 'AEE', AA: 'AAL', AC: 'ACA', AD: 'AZU', AF: 'AFR', AI: 'AIC', AM: 'AMX', AR: 'ARG', AS: 'ASA', AT: 'RAM',
  AV: 'AVA', AY: 'FIN', AZ: 'ITY', B6: 'JBU', BA: 'BAW', BR: 'EVA', CA: 'CCA', CI: 'CAL', CM: 'CMP', CX: 'CPA',
  CZ: 'CSN', DE: 'CFG', DL: 'DAL', DY: 'NOZ', EI: 'EIN', EK: 'UAE', ET: 'ETH', EW: 'EWG', EY: 'ETD', F9: 'FFT',
  FI: 'ICE', FJ: 'FJI', FM: 'CSH', FR: 'RYR', G3: 'GLO', GA: 'GIA', GF: 'GFA', HA: 'HAL', HO: 'DKH', HU: 'CHH',
  HX: 'CRK', I2: 'IBS', IB: 'IBE', JL: 'JAL', JQ: 'JST', KE: 'KAL', KL: 'KLM', KQ: 'KQA', KU: 'KAC', LA: 'LAN',
  LH: 'DLH', LO: 'LOT', LX: 'SWR', LY: 'ELY', ME: 'MEA', MF: 'CXA', MH: 'MAS', MS: 'MSR', MU: 'CES', NH: 'ANA',
  NK: 'NKS', NZ: 'ANZ', OS: 'AUA', OU: 'CTN', OZ: 'AAR', PD: 'POE', PG: 'BKP', PR: 'PAL', QF: 'QFA', QR: 'QTR',
  RJ: 'RJA', RO: 'ROT', SA: 'SAA', SK: 'SAS', SN: 'BEL', SQ: 'SIA', SV: 'SVA', TG: 'THA', TK: 'THY', TN: 'THT',
  TP: 'TAP', TR: 'TGW', U2: 'EZY', UA: 'UAL', UL: 'ALK', UX: 'AEA', VA: 'VOZ', VN: 'HVN', VS: 'VIR', VY: 'VLG',
  W6: 'WZZ', WN: 'SWA', WS: 'WJA', WY: 'OMA', YW: 'ANE', ZH: 'CSZ', '3U': 'CSC',
};

function normalizeFlightNumber(flight: string): string {
  return flight.replace(/^([A-Z0-9]{2})0+(?=\d)/, '$1');
}

export function flightAwareUrl(flight: string): string | null {
  const match = /^([A-Z0-9]{2})(\d{1,4}[A-Z]?)$/.exec(normalizeFlightNumber(flight));
  if (!match) return null;
  const icao = IATA_TO_ICAO[match[1]];
  return icao ? `https://www.flightaware.com/live/flight/${icao}${match[2]}` : null;
}

function formatLocalInTimeZone(epochSeconds: number, rawTz: unknown): string | null {
  if (typeof rawTz !== 'string' || !rawTz) return null;
  const timeZone = rawTz.replace(/^:/, '');
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(epochSeconds * 1000));
    const get = (type: string) => parts.find((p) => p.type === type)?.value;
    const y = get('year'), m = get('month'), d = get('day'), h = get('hour'), min = get('minute'), s = get('second');
    return y && m && d && h && min && s ? `${y}-${m}-${d}T${h}:${min}:${s}` : null;
  } catch {
    return null;
  }
}

export function parseFlightAwareLeg(html: string, flight: string, sourceUrl: string): ScheduledLeg | null {
  const match = html.match(/(?:var\s+)?trackpollBootstrap\s*=\s*(\{[^\n]+\})\s*;/);
  if (!match) return null;
  let data: RecordValue;
  try { data = record(JSON.parse(match[1])); } catch { return null; }
  const flights = record(data.flights);
  for (const entry of Object.values(flights)) {
    const item = record(entry);
    if (item.unknown) continue;
    const origin = record(item.origin), destination = record(item.destination);
    if (typeof origin.iata !== 'string' || typeof destination.iata !== 'string'
      || !getAirport(origin.iata) || !getAirport(destination.iata)) continue;
    const gateDep = record(item.gateDepartureTimes), gateArr = record(item.gateArrivalTimes);
    const takeoff = record(item.takeoffTimes), landing = record(item.landingTimes);
    const depSec = [gateDep.scheduled, gateDep.estimated, gateDep.actual, takeoff.scheduled, takeoff.actual]
      .find((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
    const arrSec = [gateArr.scheduled, gateArr.estimated, gateArr.actual, landing.scheduled, landing.actual]
      .find((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
    if (!depSec || !arrSec || arrSec <= depSec) continue;
    const departsAt = formatLocalInTimeZone(depSec, origin.TZ);
    const arrivesAt = formatLocalInTimeZone(arrSec, destination.TZ);
    if (!departsAt || !arrivesAt) continue;
    const durationMin = Math.round((arrSec - depSec) / 60);
    if (durationMin <= 0) continue;
    const ac = record(item.aircraft);
    const details = record(ac.typeDetails);
    const aircraft = typeof details.manufacturer === 'string' && typeof details.model === 'string'
      ? `${details.manufacturer} ${details.model}`
      : typeof ac.friendlyType === 'string' ? ac.friendlyType.replace(/\s*\([^)]*\)\s*$/, '') : '';
    return {
      flightNumber: normalizeFlightNumber(flight), origin: origin.iata, destination: destination.iata,
      departsAt, arrivesAt,
      departsAtUtc: new Date(depSec * 1000).toISOString(), arrivesAtUtc: new Date(arrSec * 1000).toISOString(),
      durationMin, aircraft, aircraftCode: typeof ac.type === 'string' ? ac.type : '', fareClass: '',
      distance: distanceMiles(origin.iata, destination.iata) ?? 0, sourceUrl,
    };
  }
  return null;
}

async function lookupFlightAware(flight: string): Promise<ScheduledLeg | null> {
  const url = flightAwareUrl(flight);
  if (!url) return null;
  const saved = cache.get(url);
  if (saved && saved.expires > Date.now()) return saved.value;
  const value = (async () => {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'AwardScout/1.0 (public schedule lookup)' } });
      if (!response.ok) return null;
      return parseFlightAwareLeg(await response.text(), flight, url);
    } catch {
      return null;
    }
  })();
  if (cache.size >= 500) cache.delete(cache.keys().next().value!);
  cache.set(url, { expires: Date.now() + 30 * 60000, value });
  return value;
}

function sameMetro(a: string, b: string): boolean {
  if (a === b) return true;
  const dist = distanceMiles(a, b);
  return dist !== null && dist <= 60;
}

function timeOfDayMin(localIso: string): number {
  const [h, m] = localIso.slice(11, 16).split(':').map(Number);
  return h * 60 + m;
}

function alignApproximateLegs(legs: ScheduledLeg[], awardDurationMin: number): ScheduleResult {
  const aligned: TripSegment[] = [];
  let totalLayover = 0;
  let currentArrDate = '';
  let currentArrMin = 0;
  const flightMinutes = legs.reduce((sum, leg) => sum + (leg.durationMin ?? 0), 0);

  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i];
    const legSpanDays = Math.max(0, daysBetween(leg.departsAt.slice(0, 10), leg.arrivesAt.slice(0, 10)));
    if (i === 0) {
      aligned.push({
        flightNumber: leg.flightNumber, origin: leg.origin, destination: leg.destination,
        departsAt: leg.departsAt, arrivesAt: leg.arrivesAt, durationMin: leg.durationMin,
        aircraft: leg.aircraft, aircraftCode: leg.aircraftCode, fareClass: leg.fareClass, distance: leg.distance,
      });
      currentArrDate = leg.arrivesAt.slice(0, 10);
      currentArrMin = timeOfDayMin(leg.arrivesAt);
    } else {
      const depMin = timeOfDayMin(leg.departsAt);
      const baseLayover = (depMin - currentArrMin + 1440) % 1440;
      const baseExtraDay = depMin < currentArrMin ? 1 : 0;
      let chosenLayover = baseLayover;
      let extraDay = baseExtraDay;
      if (legs.length === 2 && baseLayover + 1440 <= 48 * 60
        && Math.abs(flightMinutes + baseLayover + 1440 - awardDurationMin) < Math.abs(flightMinutes + baseLayover - awardDurationMin)) {
        chosenLayover = baseLayover + 1440;
        extraDay = baseExtraDay + 1;
      }
      totalLayover += chosenLayover;
      const depDate = addDays(currentArrDate, extraDay);
      const arrDate = addDays(depDate, legSpanDays);
      const departsAt = `${depDate}T${leg.departsAt.slice(11, 19)}`;
      const arrivesAt = `${arrDate}T${leg.arrivesAt.slice(11, 19)}`;
      aligned.push({
        flightNumber: leg.flightNumber, origin: leg.origin, destination: leg.destination,
        departsAt, arrivesAt, durationMin: leg.durationMin,
        aircraft: leg.aircraft, aircraftCode: leg.aircraftCode, fareClass: leg.fareClass, distance: leg.distance,
      });
      currentArrDate = arrDate;
      currentArrMin = timeOfDayMin(arrivesAt);
    }
  }
  const totalMinutes = flightMinutes + totalLayover;
  return {
    status: 'approximate', segments: aligned, sources: legs.map((leg) => leg.sourceUrl),
    durationCheck: { flightMinutes, layoverMinutes: totalLayover, totalMinutes, awardMinutes: awardDurationMin, differenceMinutes: totalMinutes - awardDurationMin },
  };
}

export function scheduleUrl(flight: string, date: string): string {
  const match = /^([A-Z0-9]{2})(\d{1,4}[A-Z]?)$/.exec(normalizeFlightNumber(flight));
  if (!match) throw Object.assign(new Error('Invalid flight number.'), { status: 400 });
  const [year, month, day] = date.split('-').map(Number);
  return `https://www.flightstats.com/v2/flight-tracker/${match[1]}/${match[2]}?year=${year}&month=${month}&date=${day}`;
}

export function parseScheduledLeg(html: string, flight: string, date: string, sourceUrl: string): ScheduledLeg | null {
  const json = html.match(/__NEXT_DATA__\s*=\s*(\{.*?\});\s*__NEXT_LOADED_PAGES__/s)?.[1];
  if (!json) throw new Error('Public schedule source changed its response format.');
  const data = record(JSON.parse(json));
  const props = record(data.props);
  const page = record(record(props.initialProps).pageProps);
  if (page.isOutOfDateRange === true) return null;
  const tracker = record(record(props.initialState).flightTracker);
  if (!('flight' in tracker)) throw new Error('Public schedule source changed its response format.');
  const item = record(tracker.flight);
  if (!Object.keys(item).length) return null;
  const header = record(item.ticketHeader);
  const carrier = record(header.carrier);
  if (normalizeFlightNumber(`${carrier.fs}${header.flightNumber}`) !== normalizeFlightNumber(flight)) return null;
  const schedule = record(item.schedule);
  const { scheduledDeparture: departsAt, scheduledArrival: arrivesAt,
    scheduledDepartureUTC: departsAtUtc, scheduledArrivalUTC: arrivesAtUtc } = schedule;
  if (typeof departsAt !== 'string' || typeof arrivesAt !== 'string' || typeof departsAtUtc !== 'string' || typeof arrivesAtUtc !== 'string'
      || !stamp.test(departsAt) || !stamp.test(arrivesAt) || !departsAtUtc.endsWith('Z') || !arrivesAtUtc.endsWith('Z')
      || !Number.isFinite(Date.parse(departsAtUtc)) || !Number.isFinite(Date.parse(arrivesAtUtc))) {
    throw new Error('Public schedule source did not provide valid scheduled timestamps.');
  }
  if (departsAt.slice(0, 10) !== date) return null;
  const departure = record(item.departureAirport), arrival = record(item.arrivalAirport);
  if (typeof departure.iata !== 'string' || typeof arrival.iata !== 'string' || !getAirport(departure.iata) || !getAirport(arrival.iata)) {
    throw new Error('Public schedule source did not provide valid airports.');
  }
  const durationMin = (Date.parse(arrivesAtUtc) - Date.parse(departsAtUtc)) / 60000;
  if (durationMin <= 0) throw new Error('Public schedule source returned invalid segment duration.');
  const equipment = record(record(item.additionalFlightInfo).equipment);
  return {
    flightNumber: flight, origin: departure.iata, destination: arrival.iata, departsAt, arrivesAt, departsAtUtc, arrivesAtUtc,
    durationMin, aircraft: typeof equipment.name === 'string' ? equipment.name : '',
    aircraftCode: typeof equipment.iata === 'string' ? equipment.iata : '', fareClass: '',
    distance: distanceMiles(departure.iata, arrival.iata) ?? 0, sourceUrl,
  };
}

async function lookup(flight: string, date: string): Promise<ScheduledLeg | null> {
  const url = scheduleUrl(flight, date);
  const saved = cache.get(url);
  if (saved && saved.expires > Date.now()) return saved.value;
  const value = (async () => {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'AwardScout/1.0 (public schedule lookup)' } });
    if (!response.ok) throw new Error(`Public schedule lookup failed (HTTP ${response.status}).`);
    return parseScheduledLeg(await response.text(), flight, date, url);
  })();
  if (cache.size >= 500) cache.delete(cache.keys().next().value!);
  cache.set(url, { expires: Date.now() + 30 * 60000, value });
  try { return await value; }
  catch (error) { cache.delete(url); throw error; }
}

export function isScheduleRequest(value: unknown): value is ScheduleRequest {
  const v = record(value);
  return typeof v.origin === 'string' && !!getAirport(v.origin) && typeof v.destination === 'string' && !!getAirport(v.destination)
    && typeof v.departsAt === 'string' && stamp.test(v.departsAt.replace(' ', 'T'))
    && typeof v.arrivesAt === 'string' && stamp.test(v.arrivesAt.replace(' ', 'T'))
    && [v.departsAt, v.arrivesAt].every((date) => {
      const local = String(date).replace(' ', 'T');
      const parsed = new Date(`${local}Z`);
      return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 16) === local.slice(0, 16);
    })
    && typeof v.durationMin === 'number' && Number.isFinite(v.durationMin) && v.durationMin > 0
    && Array.isArray(v.flightNumbers) && v.flightNumbers.length > 0 && v.flightNumbers.length <= 6
    && v.flightNumbers.every((flight) => typeof flight === 'string' && /^[A-Z0-9]{2}\d{1,4}[A-Z]?$/.test(flight));
}

export async function flightSchedule(value: unknown, now = new Date()): Promise<ScheduleResult> {
  if (!isScheduleRequest(value)) throw Object.assign(new Error('Valid flight numbers, route and local itinerary timestamps are required.'), { status: 400 });
  const input = { ...value, flightNumbers: value.flightNumbers.map(normalizeFlightNumber) };
  const exact = await exactSchedule(input);
  if (exact.status === 'scheduled') return exact;
  const today = todayIso(now);
  const difference = (path: ScheduledLeg[]) => Math.abs(
    (Date.parse(path[path.length - 1].arrivesAtUtc) - Date.parse(path[0].departsAtUtc)) / 60000 - input.durationMin);
  const closer = (best: ScheduledLeg[] | null, candidate: ScheduledLeg[] | null) =>
    candidate && (!best || difference(candidate) < difference(best)) ? candidate : best;
  const findConnection = async (path: ScheduledLeg[]): Promise<ScheduledLeg[] | null> => {
    const previous = path[path.length - 1];
    if (path.length === input.flightNumbers.length) return previous.destination === input.destination ? path : null;
    const flight = input.flightNumbers[path.length];
    let best: ScheduledLeg[] | null = null;
    for (let offset = 0; offset <= 2; offset++) {
      const date = addDays(previous.arrivesAt.slice(0, 10), offset);
      if (Math.abs(daysBetween(today, date)) > 3) continue;
      const leg = await lookup(flight, date);
      if (!leg || leg.origin !== previous.destination) continue;
      const layover = (Date.parse(leg.departsAtUtc) - Date.parse(previous.arrivesAtUtc)) / 60000;
      if (layover < 0 || layover > 48 * 60) continue;
      const match = await findConnection([...path, leg]);
      best = closer(best, match);
      if (best && difference(best) === 0) break;
    }
    return best;
  };
  let best: ScheduledLeg[] | null = null;
  for (const offset of [0, 1, -1, 2, -2]) {
    const first = await lookup(input.flightNumbers[0], addDays(today, offset));
    if (!first || first.origin !== input.origin) continue;
    const path = await findConnection([first]);
    best = closer(best, path);
    if (best && difference(best) === 0) break;
  }
  if (best) {
    const flightMinutes = best.reduce((sum, leg) => sum + leg.durationMin!, 0);
    const layoverMinutes = best.slice(1).reduce((sum, leg, index) =>
      sum + (Date.parse(leg.departsAtUtc) - Date.parse(best[index].arrivesAtUtc)) / 60000, 0);
    const totalMinutes = flightMinutes + layoverMinutes;
    return {
      status: 'approximate', segments: best, sources: best.map((leg) => leg.sourceUrl),
      durationCheck: { flightMinutes, layoverMinutes, totalMinutes, awardMinutes: input.durationMin, differenceMinutes: totalMinutes - input.durationMin },
    };
  }
  const historical: ScheduledLeg[] = [];
  for (const flight of input.flightNumbers) {
    let leg: ScheduledLeg | null = null;
    for (const offset of [0, 1, -1]) {
      const candidate = await lookup(flight, addDays(today, offset));
      if (candidate) { leg = candidate; break; }
    }
    if (!leg) leg = await lookupFlightAware(flight);
    if (!leg) return exact;
    if (historical.length === 0 && leg.origin !== input.origin) return exact;
    if (historical.length > 0 && !sameMetro(historical[historical.length - 1].destination, leg.origin)) return exact;
    historical.push(leg);
  }
  if (historical.length === input.flightNumbers.length && historical[historical.length - 1].destination === input.destination) {
    return alignApproximateLegs(historical, input.durationMin);
  }
  return exact;
}

async function exactSchedule(input: ScheduleRequest): Promise<ScheduleResult> {
  const start = input.departsAt.slice(0, 10);
  const end = input.arrivesAt.slice(0, 10);
  const days = daysBetween(start, end);
  if (days < -1 || days > 7) throw Object.assign(new Error('Public schedule lookup supports itineraries spanning at most seven days.'), { status: 400 });
  const sources: string[] = [];
  const unavailable = (): ScheduleResult => ({ status: 'unavailable', segments: [], sources });
  const firstUrl = scheduleUrl(input.flightNumbers[0], start);
  sources.push(firstUrl);
  const first = await lookup(input.flightNumbers[0], start);
  if (!first || first.origin !== input.origin || localMinute(first.departsAt) !== localMinute(input.departsAt)) return unavailable();
  let paths: ScheduledLeg[][] = [[first]];
  for (const flight of input.flightNumbers.slice(1)) {
    const candidates: ScheduledLeg[] = [];
    for (let day = -1; day <= days + 1; day++) {
      const date = addDays(start, day);
      sources.push(scheduleUrl(flight, date));
      const candidate = await lookup(flight, date);
      if (candidate) candidates.push(candidate);
    }
    paths = paths.flatMap((path) => candidates.filter((candidate) => {
      const previous = path[path.length - 1];
      return previous.destination === candidate.origin && Date.parse(candidate.departsAtUtc) >= Date.parse(previous.arrivesAtUtc);
    }).map((candidate) => [...path, candidate]));
    if (!paths.length) return unavailable();
  }
  const matches = paths.filter((path) => {
    const last = path[path.length - 1];
    return last.destination === input.destination && localMinute(last.arrivesAt) === localMinute(input.arrivesAt)
      && Math.abs((Date.parse(last.arrivesAtUtc) - Date.parse(first.departsAtUtc)) / 60000 - input.durationMin) < 1;
  });
  if (matches.length !== 1) return unavailable();
  return { status: 'scheduled', segments: matches[0], sources: matches[0].map((leg) => leg.sourceUrl) };
}
