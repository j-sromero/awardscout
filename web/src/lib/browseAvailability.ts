import { BROWSE_PROGRAMS } from '../../../server/reference/browsePrograms.ts';
import { CABINS, addDaysIso } from './format.ts';
import type { Cabin, ExploreQuery, ExploreResult } from './types.ts';

const PROGRAM_CODES = new Set(BROWSE_PROGRAMS.map((p) => p.code));
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface BrowseFormState {
  source: string;
  cabin: Cabin;
  maxDataAgeHours: number;
  originRegion: string;
  destinationRegion: string;
  destinationRegionMode?: 'include' | 'exclude';
  excludedDestinationRegions?: string[];
  origins: string[] | null;
  destinations: string[];
  startDate: string;
  endDate: string;
}

export function browseDefaults(today: string, home: string) {
  return { sources: BROWSE_PROGRAMS.map((p) => p.code), origins: [home], startDate: today, endDate: addDaysIso(today, 365) };
}

function parseCodes(raw: string | null): string[] {
  if (!raw) return [];
  return [...new Set(raw.split(',').map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{3}$/.test(c)))];
}

export function parseBrowseUrlParams(params: URLSearchParams, today: string, home: string): BrowseFormState {
  const defaults = browseDefaults(today, home);
  const rawSource = params.get('program');
  const source = rawSource && (rawSource === 'all' || PROGRAM_CODES.has(rawSource)) ? rawSource : 'all';
  const rawCabin = params.get('cabin') as Cabin | null;
  const cabin: Cabin = rawCabin && CABINS.includes(rawCabin) ? rawCabin : 'business';
  const rawAge = Number(params.get('age'));
  const maxDataAgeHours = Number.isFinite(rawAge) && rawAge > 0 ? rawAge : 120;
  const rawStart = params.get('start');
  const startDate = rawStart && DATE_RE.test(rawStart) ? rawStart : defaults.startDate;
  const rawEnd = params.get('end');
  const endDate = rawEnd && DATE_RE.test(rawEnd) && rawEnd >= startDate ? rawEnd : defaults.endDate;
  return {
    source,
    cabin,
    maxDataAgeHours,
    originRegion: params.get('or') ?? '',
    destinationRegion: params.get('dr') ?? '',
    destinationRegionMode: params.get('drMode') === 'exclude' ? 'exclude' : 'include',
    ...(params.has('dx') ? { excludedDestinationRegions: params.get('dx')!.split(',').filter(Boolean) } : {}),
    origins: params.has('o') ? parseCodes(params.get('o')) : null,
    destinations: parseCodes(params.get('d')),
    startDate,
    endDate,
  };
}

export function browseUrlHash(state: Omit<BrowseFormState, 'origins'> & { origins: string[] }): string {
  const params = new URLSearchParams();
  params.set('mode', 'browse');
  params.set('program', state.source);
  params.set('cabin', state.cabin);
  params.set('age', String(state.maxDataAgeHours));
  params.set('start', state.startDate);
  params.set('end', state.endDate);
  if (state.originRegion) params.set('or', state.originRegion);
  if (state.destinationRegion) params.set('dr', state.destinationRegion);
  if (state.destinationRegionMode === 'exclude') params.set('drMode', 'exclude');
  if (state.excludedDestinationRegions?.length) params.set('dx', state.excludedDestinationRegions.join(','));
  params.set('o', state.origins.join(','));
  if (state.destinations.length) params.set('d', state.destinations.join(','));
  return `search?${params.toString()}`;
}

export function browseQueryKey(query: ExploreQuery) {
  const { page: _page, ...filters } = query;
  return JSON.stringify(filters);
}

export function browseRequests(query: ExploreQuery): ExploreQuery[] {
  return query.sources.map((source) => ({ ...query, sources: [source], page: undefined }));
}

export function nextBrowseRequest(result: Pick<ExploreResult, 'query'> & { meta: Pick<ExploreResult['meta'], 'next'> }): ExploreQuery | null {
  return result.meta.next ? { ...result.query, page: result.meta.next } : null;
}
