import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browseDefaults, browseQueryKey, browseRequests, browseUrlHash, nextBrowseRequest, parseBrowseUrlParams } from '../web/src/lib/browseAvailability.ts';
import type { ExploreQuery } from '../web/src/lib/types.ts';

test('browse defaults to home, a full rolling year and all 30 distinct programs', () => {
  const defaults = browseDefaults('2026-12-07', 'MAD');
  assert.equal(defaults.startDate, '2026-12-07');
  assert.equal(defaults.endDate, '2027-12-07');
  assert.deepEqual(defaults.origins, ['MAD']);
  assert.equal(new Set(defaults.sources).size, 30);
});

test('all-program browse splits into single-program requests preserving airport and year filters', () => {
  const query: ExploreQuery = { ...browseDefaults('2026-12-07', 'LHR'), browse: true, cabin: 'business' };
  const requests = browseRequests(query);
  assert.equal(requests.length, 30);
  assert.deepEqual(requests.flatMap((r) => r.sources), query.sources);
  for (const request of requests) {
    assert.equal(request.sources.length, 1);
    assert.deepEqual(request.origins, ['LHR']);
    assert.equal(request.endDate, '2027-12-07');
  }
});

test('each program keeps its own continuation and completed programs are not reloaded', () => {
  const query: ExploreQuery = { sources: ['qatar'], browse: true, maxDataAgeHours: 336 };
  const result = { query, meta: { next: { cursor: 123, skip: 1000 } } };
  assert.deepEqual(nextBrowseRequest(result), { ...query, page: { cursor: 123, skip: 1000 } });
  assert.equal(browseQueryKey(nextBrowseRequest(result)!), browseQueryKey(query));
  assert.equal(nextBrowseRequest({ ...result, meta: { ...result.meta, next: undefined } }), null);
  assert.notEqual(browseQueryKey(query), browseQueryKey({ ...query, maxDataAgeHours: 120 }));
});

test('browse URL params round-trip all filters including empty origins and reject invalid values', () => {
  const hash = browseUrlHash({
    source: 'qatar', cabin: 'first', maxDataAgeHours: 720, originRegion: 'Europe', destinationRegion: 'Oceania',
    origins: ['BCN'], destinations: ['SYD', 'PER'], startDate: '2026-12-09', endDate: '2027-06-01',
  });
  const params = new URLSearchParams(hash.split('?')[1]);
  assert.equal(params.get('mode'), 'browse');
  assert.deepEqual(parseBrowseUrlParams(params, '2026-12-08', 'MAD'), {
    source: 'qatar', cabin: 'first', maxDataAgeHours: 720, originRegion: 'Europe', destinationRegion: 'Oceania',
    destinationRegionMode: 'include',
    origins: ['BCN'], destinations: ['SYD', 'PER'], startDate: '2026-12-09', endDate: '2027-06-01',
  });
  const emptyOriginsHash = browseUrlHash({
    source: 'all', cabin: 'business', maxDataAgeHours: 120, originRegion: '', destinationRegion: '',
    origins: [], destinations: [], startDate: '2026-12-08', endDate: '2027-12-08',
  });
  assert.deepEqual(parseBrowseUrlParams(new URLSearchParams(emptyOriginsHash.split('?')[1]), '2026-12-08', 'MAD').origins, []);
  const invalid = parseBrowseUrlParams(new URLSearchParams('mode=browse&program=bad&cabin=nope&age=-5&start=bad&end=2020-01-01'), '2026-12-08', 'MAD');
  assert.equal(invalid.source, 'all');
  assert.equal(invalid.cabin, 'business');
  assert.equal(invalid.maxDataAgeHours, 120);
  assert.equal(invalid.startDate, '2026-12-08');
  assert.equal(invalid.endDate, '2027-12-08');
  assert.equal(invalid.origins, null);
  assert.equal(invalid.destinationRegionMode, 'include');
});

test('destination region exclusions survive URLs, program splitting and pagination', () => {
  const state = parseBrowseUrlParams(new URLSearchParams('dr=Europe&drMode=exclude'), '2026-12-08', 'MAD');
  const hash = browseUrlHash({ ...state, origins: ['MAD'] });
  assert.equal(parseBrowseUrlParams(new URLSearchParams(hash.split('?')[1]), '2026-12-08', 'MAD').destinationRegionMode, 'exclude');
  const query: ExploreQuery = { sources: ['qatar', 'aeroplan'], browse: true, destinationRegion: 'Europe', destinationRegionMode: 'exclude' };
  for (const request of browseRequests(query)) {
    assert.equal(request.destinationRegionMode, 'exclude');
    assert.equal(nextBrowseRequest({ query: request, meta: { next: { skip: 1000 } } })?.destinationRegionMode, 'exclude');
  }
  assert.notEqual(browseQueryKey(query), browseQueryKey({ ...query, destinationRegionMode: 'include' }));
});

test('multiple destination regions round-trip through the Browse URL', () => {
  const state = parseBrowseUrlParams(new URLSearchParams('dr=Europe,Asia&drMode=exclude'), '2026-12-08', 'MAD');
  const hash = browseUrlHash({ ...state, origins: ['MAD'] });
  const restored = parseBrowseUrlParams(new URLSearchParams(hash.split('?')[1]), '2026-12-08', 'MAD');
  assert.equal(restored.destinationRegion, 'Europe,Asia');
  assert.equal(restored.destinationRegionMode, 'exclude');
});

test('independent include and exclude regions persist through links and continuation', () => {
  const state = parseBrowseUrlParams(new URLSearchParams('dr=Europe,Asia&dx=Europe,Oceania'), '2026-12-08', 'MAD');
  const restored = parseBrowseUrlParams(new URLSearchParams(browseUrlHash({ ...state, origins: ['MAD'] }).split('?')[1]), '2026-12-08', 'MAD');
  assert.equal(restored.destinationRegion, 'Europe,Asia');
  assert.deepEqual(restored.excludedDestinationRegions, ['Europe', 'Oceania']);
  const query: ExploreQuery = { sources: ['qatar'], destinationRegions: ['Europe', 'Asia'], excludedDestinationRegions: ['Europe'], browse: true };
  assert.deepEqual(nextBrowseRequest({ query, meta: { next: { skip: 1000 } } })?.excludedDestinationRegions, ['Europe']);
});
