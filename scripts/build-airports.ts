// Builds data/airports.json from the public-domain OurAirports dataset.
// Usage: node scripts/build-airports.ts [airports.csv] [countries.csv]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = 'https://davidmegginson.github.io/ourairports-data';

async function load(path: string | undefined, name: string): Promise<string> {
  if (path && existsSync(path)) return readFileSync(path, 'utf8');
  const res = await fetch(`${BASE}/${name}`);
  if (!res.ok) throw new Error(`Failed to download ${name}: ${res.status}`);
  return res.text();
}

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const header = rows.shift() ?? [];
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

const TYPE_RANK: Record<string, number> = { large_airport: 3, medium_airport: 2, small_airport: 1 };

const airportsCsv = parseCsv(await load(process.argv[2], 'airports.csv'));
const countriesCsv = parseCsv(await load(process.argv[3], 'countries.csv'));

const countries: Record<string, { name: string; continent: string }> = {};
for (const c of countriesCsv) countries[c.code] = { name: c.name, continent: c.continent };

const seen = new Map<string, unknown[]>();
for (const a of airportsCsv) {
  const iata = a.iata_code?.trim().toUpperCase();
  if (!iata || !/^[A-Z]{3}$/.test(iata)) continue;
  const rank = TYPE_RANK[a.type];
  if (!rank) continue;
  if (a.scheduled_service !== 'yes' && rank < 3) continue;
  const name = a.name.replace(/\s+/g, ' ').trim();
  if (/\b(air ?base|air force|military|naval|army|heliport)\b/i.test(name) && rank < 3) continue;
  const entry = [
    iata,
    name,
    a.municipality.trim(),
    a.iso_country,
    a.iso_region,
    a.continent,
    Math.round(Number(a.latitude_deg) * 10000) / 10000,
    Math.round(Number(a.longitude_deg) * 10000) / 10000,
    rank,
    a.keywords.trim().slice(0, 120),
  ];
  const prev = seen.get(iata);
  if (!prev || (prev[8] as number) < rank) seen.set(iata, entry);
}

const out = {
  source: 'OurAirports (public domain) https://ourairports.com/data/',
  fields: ['iata', 'name', 'city', 'country', 'region', 'continent', 'lat', 'lon', 'rank', 'keywords'],
  countries,
  airports: [...seen.values()].sort((a, b) => (b[8] as number) - (a[8] as number) || String(a[0]).localeCompare(String(b[0]))),
};
const target = resolve(import.meta.dirname, '../data/airports.json');
writeFileSync(target, JSON.stringify(out));
console.log(`Wrote ${out.airports.length} airports and ${Object.keys(countries).length} countries to ${target}`);
