import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildDirectRoutes, type DirectRouteData, type RawRouteAirport } from '../server/directRoutes.ts';

const repo = 'Jonty/airline-route-data';
const commits = await fetch(`https://api.github.com/repos/${repo}/commits?path=airline_routes.json&per_page=1`);
if (!commits.ok) throw new Error(`Could not determine route snapshot: ${commits.status}`);
const history = await commits.json() as { sha: string; commit: { committer: { date: string } } }[];
const commit = history[0];
if (!commit?.sha || !/^\d{4}-\d{2}-\d{2}/.test(commit.commit.committer.date)) throw new Error('Invalid route snapshot metadata');
const response = await fetch(`https://raw.githubusercontent.com/${repo}/${commit.sha}/airline_routes.json`);
if (!response.ok) throw new Error(`Could not download route snapshot: ${response.status}`);
const raw = await response.json() as Record<string, RawRouteAirport>;
const { routes, skipped } = buildDirectRoutes(raw);
if (!routes.length) throw new Error('No routes found in snapshot');
const data: DirectRouteData = {
  asOf: commit.commit.committer.date.slice(0, 10),
  source: { name: 'airline-route-data (flightsfrom.com)', url: `https://github.com/${repo}` },
  routes,
};
const target = resolve(import.meta.dirname, '../data/direct-routes.json');
writeFileSync(target, JSON.stringify(data));
console.log(`Wrote ${routes.length} directional routes to ${target}; ${skipped} routes skipped because endpoints were unknown or identical. Snapshot ${data.asOf} (${commit.sha}).`);
