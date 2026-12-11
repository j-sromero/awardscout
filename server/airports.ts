import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { METROS, CITY_ALIASES, AIRPORT_ALIASES, REGIONS, COUNTRY_ALIASES, STATE_NAMES } from './reference/places.ts';
import { MAJOR_HUBS } from './reference/airportHubs.ts';
import { greatCircleMiles } from './distance.ts';
import type { SeatsRegion } from './reference/programs.ts';

export interface Airport {
  iata: string; name: string; city: string; country: string; countryName: string;
  region: string; continent: string; lat: number; lon: number; rank: number;
}

export type PlaceKind = 'airport' | 'metro' | 'city' | 'country' | 'region' | 'state';

export interface Place {
  kind: PlaceKind;
  key: string;
  label: string;
  airports: string[];
  seatsRegion?: SeatsRegion | null;
  alternatives?: Place[];
}

const CONTINENT_TO_SEATS: Record<string, SeatsRegion> = {
  EU: 'Europe', AS: 'Asia', NA: 'North America', SA: 'South America', AF: 'Africa', OC: 'Oceania',
};

export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, ' ')
    .replace(/[^a-z0-9&$€£+\-<>./:\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanCity(city: string): string {
  return normalize(city.replace(/\(.*?\)/g, '').split(/[,/]/)[0]);
}

interface Raw { fields: string[]; countries: Record<string, { name: string; continent: string }>; airports: (string | number)[][] }

const raw: Raw = JSON.parse(readFileSync(resolve(import.meta.dirname, '../data/airports.json'), 'utf8'));

export const COUNTRIES = raw.countries;
export const AIRPORTS: Airport[] = raw.airports.map((r) => ({
  iata: r[0] as string, name: r[1] as string, city: (r[2] as string) || (r[1] as string), country: r[3] as string,
  countryName: raw.countries[r[3] as string]?.name ?? (r[3] as string), region: r[4] as string, continent: r[5] as string,
  lat: r[6] as number, lon: r[7] as number, rank: r[8] as number,
}));
export const AIRPORT_BY_CODE = new Map(AIRPORTS.map((a) => [a.iata, a]));
const METRO_BY_CODE = new Map(METROS.map((m) => [m.code, m]));

export function getAirport(code: string): Airport | undefined {
  return AIRPORT_BY_CODE.get(code.toUpperCase());
}

export function seatsRegionOf(code: string): SeatsRegion | null {
  const a = getAirport(code);
  return a ? CONTINENT_TO_SEATS[a.continent] ?? null : null;
}

export function airportLabel(code: string): string {
  const a = getAirport(code);
  return a ? `${a.city} (${a.iata})` : code;
}

const HUB_METRO_AIRPORTS = new Set(METROS.filter((m) => m.airports.some((code) => MAJOR_HUBS.has(code))).flatMap((m) => m.airports));

function topAirports(filter: (a: Airport) => boolean, limit: number): string[] {
  const priority = (a: Airport) => MAJOR_HUBS.has(a.iata) ? 2 : HUB_METRO_AIRPORTS.has(a.iata) ? 1 : 0;
  return AIRPORTS.filter((a) => filter(a) && a.rank >= 2)
    .sort((a, b) => priority(b) - priority(a) || b.rank - a.rank || a.iata.localeCompare(b.iata))
    .slice(0, limit).map((a) => a.iata);
}

// ---------- phrase index used by the natural-language parser ----------

const phraseIndex = new Map<string, Place>();
let maxPhraseWords = 1;

function addPhrase(phrase: string, place: Place, override = false) {
  const key = normalize(phrase);
  if (!key) return;
  for (const k of new Set([key, key.replace(/\./g, '').replace(/\s+/g, ' ').trim()])) {
    if (!k || (!override && phraseIndex.has(k))) continue;
    phraseIndex.set(k, place);
    maxPhraseWords = Math.max(maxPhraseWords, k.split(' ').length);
  }
}

function cityPlace(code: string, label?: string): Place {
  const a = getAirport(code);
  return { kind: 'city', key: code, label: label ?? (a ? `${a.city.split(/[,(]/)[0].trim()} (${code})` : code), airports: [code], seatsRegion: seatsRegionOf(code) };
}

function buildIndex() {
  for (const r of REGIONS) {
    const place: Place = { kind: r.key === 'japan' || r.key === 'usa' || r.key === 'australia' || r.key === 'spain' ? 'country' : 'region', key: r.key, label: r.name, airports: r.airports, seatsRegion: r.seats };
    for (const alias of r.aliases) addPhrase(alias, place, true);
  }
  for (const m of METROS) {
    const place: Place = { kind: 'metro', key: m.code, label: `${m.name} (${m.airports.join(', ')})`, airports: m.airports, seatsRegion: seatsRegionOf(m.airports[0]) };
    for (const alias of m.aliases) addPhrase(alias, place, true);
  }
  for (const [alias, code] of Object.entries(AIRPORT_ALIASES)) addPhrase(alias, cityPlace(code, `${alias.replace(/\b\w/g, (c) => c.toUpperCase())} (${code})`));
  for (const [alias, code] of Object.entries(CITY_ALIASES)) addPhrase(alias, cityPlace(code));

  // Cities from the dataset; when names collide keep the most important one and remember the rest.
  const groups = new Map<string, Airport[]>();
  for (const a of AIRPORTS) {
    if (a.rank < 2) continue;
    const key = cleanCity(a.city);
    if (key.length < 3) continue;
    const list = groups.get(key) ?? [];
    list.push(a);
    groups.set(key, list);
  }
  for (const [key, list] of groups) {
    const byCountry = new Map<string, Airport[]>();
    for (const a of list) {
      const k = `${a.country}|${a.region}`;
      byCountry.set(k, [...(byCountry.get(k) ?? []), a]);
    }
    const options = [...byCountry.values()]
      .map((as) => as.sort((x, y) => y.rank - x.rank))
      .sort((x, y) => y[0].rank - x[0].rank || y.length - x.length);
    const mk = (as: Airport[]): Place => ({
      kind: 'city', key: as[0].iata, label: `${as[0].city.split(/[,(]/)[0].trim()}${options.length > 1 ? `, ${as[0].region.startsWith('US-') || as[0].region.startsWith('CA-') ? as[0].region.slice(3) : as[0].countryName}` : ''} (${as.map((a) => a.iata).join(', ')})`,
      airports: as.filter((a) => a.rank >= as[0].rank - 1).slice(0, 3).map((a) => a.iata), seatsRegion: CONTINENT_TO_SEATS[as[0].continent] ?? null,
    });
    const primary = mk(options[0]);
    if (options.length > 1) primary.alternatives = options.slice(1, 4).map(mk);
    // Curated aliases (e.g. "portland" → PDX) win, but still learn the other same-named cities.
    const existing = phraseIndex.get(key);
    if (existing && (existing.kind === 'city' || existing.kind === 'metro') && !existing.alternatives) {
      const alts = options.map(mk).filter((p) => !p.airports.some((c) => existing.airports.includes(c))).slice(0, 4);
      if (alts.length) existing.alternatives = alts;
    }
    addPhrase(key, primary);
  }

  for (const [iso, c] of Object.entries(COUNTRIES)) {
    addPhrase(c.name, { kind: 'country', key: iso, label: c.name, airports: topAirports((a) => a.country === iso, 12), seatsRegion: CONTINENT_TO_SEATS[c.continent] ?? null });
  }
  for (const [alias, iso] of Object.entries(COUNTRY_ALIASES)) {
    const c = COUNTRIES[iso];
    if (!c) continue;
    addPhrase(alias, { kind: 'country', key: iso, label: c.name, airports: topAirports((a) => a.country === iso, 12), seatsRegion: CONTINENT_TO_SEATS[c.continent] ?? null });
  }
  for (const [name, region] of Object.entries(STATE_NAMES)) {
    addPhrase(name, { kind: 'state', key: region, label: name.replace(/\b\w/g, (c) => c.toUpperCase()), airports: topAirports((a) => a.region === region, 10), seatsRegion: region.startsWith('US') || region.startsWith('CA') ? 'North America' : null });
  }
}
buildIndex();

export const MAX_PHRASE_WORDS = maxPhraseWords;

// Short aliases (LA, DC, SF, DF) are only accepted when written in capitals to avoid matching Spanish articles.
const CASE_SENSITIVE_SHORT = new Set(['la', 'dc', 'sf', 'df', 'l.a.']);

export function lookupPhrase(normalized: string, original?: string): Place | undefined {
  if (CASE_SENSITIVE_SHORT.has(normalized) && original && original !== original.toUpperCase()) return undefined;
  return phraseIndex.get(normalized);
}

export function placeFromCode(code: string): Place | undefined {
  const up = code.toUpperCase();
  const metro = METRO_BY_CODE.get(up);
  if (metro && !AIRPORT_BY_CODE.has(up)) return { kind: 'metro', key: metro.code, label: `${metro.name} (${metro.airports.join(', ')})`, airports: metro.airports, seatsRegion: seatsRegionOf(metro.airports[0]) };
  if (metro && ['NYC', 'LON', 'PAR', 'TYO', 'CHI', 'WAS', 'MIL', 'ROM', 'BUE', 'SAO', 'SEL', 'BJS', 'OSA', 'STO', 'MOW', 'RIO', 'YTO'].includes(up)) {
    return { kind: 'metro', key: metro.code, label: `${metro.name} (${metro.airports.join(', ')})`, airports: metro.airports, seatsRegion: seatsRegionOf(metro.airports[0]) };
  }
  const a = AIRPORT_BY_CODE.get(up);
  if (a) return { kind: 'airport', key: a.iata, label: `${a.city.split(/[,(]/)[0].trim()} (${a.iata})`, airports: [a.iata], seatsRegion: CONTINENT_TO_SEATS[a.continent] ?? null };
  return undefined;
}

export function isKnownCode(code: string): boolean {
  const up = code.toUpperCase();
  return AIRPORT_BY_CODE.has(up) || METRO_BY_CODE.has(up);
}

export function regionPlace(key: string): Place | undefined {
  const r = REGIONS.find((x) => x.key === key || normalize(x.name) === normalize(key));
  return r ? { kind: 'region', key: r.key, label: r.name, airports: r.airports, seatsRegion: r.seats } : undefined;
}

// Resolve free text (code, city, country, region) into a place; used by API + LLM tools.
export function resolvePlace(text: string): Place | undefined {
  const t = text.trim();
  if (/^[A-Za-z]{3}$/.test(t)) {
    const p = placeFromCode(t);
    if (p) return p;
  }
  const n = normalize(t);
  return lookupPhrase(n, t) ?? regionPlace(n) ?? suggest(t, 1).map((s) => s)[0];
}

export function expandCodes(list: string[]): string[] {
  const out: string[] = [];
  for (const item of list) {
    const p = resolvePlace(item);
    for (const code of p ? p.airports : [item.toUpperCase()]) if (!out.includes(code)) out.push(code);
  }
  return out;
}

// ---------- autocomplete ----------

export function suggest(query: string, limit = 12): Place[] {
  const q = normalize(query);
  if (!q) return [];
  const out: Place[] = [];
  const seen = new Set<string>();
  const push = (p: Place | undefined) => {
    if (!p) return;
    const id = `${p.kind}:${p.key}`;
    if (seen.has(id) || out.length >= limit) return;
    seen.add(id);
    out.push(p);
  };
  if (q.length === 3) push(placeFromCode(q));
  for (const m of METROS) if (m.code.toLowerCase() === q || m.aliases.some((a) => a.startsWith(q) && a.length > 2)) push(placeFromCode(m.code) ?? undefined);
  const exact = lookupPhrase(q, query);
  if (exact && exact.kind !== 'city') push(exact);
  const scored: [number, Airport][] = [];
  for (const a of AIRPORTS) {
    const city = cleanCity(a.city);
    const name = normalize(a.name);
    let score = 0;
    if (a.iata.toLowerCase() === q) score = 100;
    else if (a.iata.toLowerCase().startsWith(q)) score = 60;
    else if (city === q) score = 80;
    else if (city.startsWith(q)) score = 50;
    else if (name.includes(q)) score = 30;
    else if (normalize(a.countryName) === q) score = 10;
    if (score) scored.push([score + a.rank * 5, a]);
  }
  scored.sort((x, y) => y[0] - x[0]);
  for (const [, a] of scored.slice(0, limit * 2)) push({ kind: 'airport', key: a.iata, label: `${a.name}`, airports: [a.iata], seatsRegion: CONTINENT_TO_SEATS[a.continent] ?? null });
  if (exact) push(exact);
  for (const [phrase, p] of phraseIndex) if ((p.kind === 'country' || p.kind === 'region') && phrase.startsWith(q)) push(p);
  return out.slice(0, limit);
}

// ---------- geo ----------

export function distanceMiles(a: string, b: string): number | null {
  const x = getAirport(a), y = getAirport(b);
  if (!x || !y) return null;
  return Math.round(greatCircleMiles(x, y));
}

const METRO_OF = new Map(METROS.flatMap((m) => m.airports.map((code) => [code, m.name] as const)));

export function compactAirports() {
  return AIRPORTS.map((a) => [a.iata, a.name, a.city, a.country, a.countryName, a.continent, a.lat, a.lon, a.rank, METRO_OF.get(a.iata) ?? null]);
}
