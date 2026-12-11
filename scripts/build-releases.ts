import { readFile, writeFile, rename } from 'node:fs/promises';
import { parseReleaseRows, type CarrierRelease } from '../server/reference/releaseSchema.ts';

const sources = [
  'aeromexico', 'aeroplan', 'flyingblue', 'alaska', 'american', 'lifemiles', 'azul', 'british', 'asiamiles',
  'delta', 'emirates', 'ethiopian', 'etihad', 'finnair', 'frontier', 'smiles', 'iberia', 'jal', 'jetblue',
  'livelo', 'lufthansa', 'porter', 'qantas', 'qatar', 'eurobonus', 'saudia', 'turkish', 'united',
  'virginatlantic', 'velocity',
];
const programs: Record<string, CarrierRelease[]> = {};
const input = process.argv[2];
const imported: unknown = input ? JSON.parse(await readFile(input, 'utf8')) : undefined;
if (input && (!imported || typeof imported !== 'object' || !('programs' in imported)
  || !imported.programs || typeof imported.programs !== 'object'
  || !('capturedAt' in imported) || typeof imported.capturedAt !== 'string'
  || !Number.isFinite(Date.parse(imported.capturedAt)))) {
  throw new Error('Invalid browser export: expected programs and capturedAt.');
}
for (const source of sources) {
  if (imported && typeof imported === 'object' && 'programs' in imported && imported.programs && typeof imported.programs === 'object') {
    programs[source] = parseReleaseRows({ rows: Reflect.get(imported.programs, source) });
  } else {
    const response = await fetch(`https://seats.aero/_api/tools/releases?source=${source}`, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`Release data for ${source}: HTTP ${response.status}. Stop here; alternatively import a saved export from the accessible public browser page.`);
    programs[source] = parseReleaseRows(await response.json());
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  console.log(`${source}: ${programs[source].length} carriers`);
}
const target = new URL('../server/reference/releases.json', import.meta.url);
const temporary = new URL('../server/reference/releases.json.tmp', import.meta.url);
await writeFile(temporary, JSON.stringify({
  source: 'https://seats.aero/tools/releases',
  capturedAt: imported && typeof imported === 'object' && 'capturedAt' in imported ? imported.capturedAt : new Date().toISOString(),
  programs,
}, null, 2) + '\n');
await rename(temporary, target);
console.log(`Saved ${sources.length} programs to ${target.pathname}`);
