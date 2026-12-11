import { config } from './config.ts';
import { cacheGet, cacheSet, kvGet, kvSet } from './db.ts';
import { getSettings } from './settings.ts';

export type Service = 'seats' | 'rooms';

export interface QuotaState { limit: number | null; remaining: number | null; resetAt: number | null; updatedAt: number | null; callsToday: number; cacheHitsToday: number; day: string }

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const today = () => new Date().toISOString().slice(0, 10);

function loadQuota(service: Service): QuotaState {
  const q = kvGet<QuotaState | null>(`quota:${service}`, null);
  if (!q || q.day !== today()) return { limit: q?.limit ?? 1000, remaining: q && q.resetAt && q.resetAt > Date.now() ? q.remaining : null, resetAt: q?.resetAt ?? null, updatedAt: q?.updatedAt ?? null, callsToday: 0, cacheHitsToday: 0, day: today() };
  return q;
}

const quota: Record<Service, QuotaState> = { seats: loadQuota('seats'), rooms: loadQuota('rooms') };

export function getQuota(service: Service = 'seats'): QuotaState {
  const q = quota[service];
  if (q.day !== today()) Object.assign(q, { callsToday: 0, cacheHitsToday: 0, day: today() });
  if (q.resetAt && q.resetAt < Date.now()) Object.assign(q, { remaining: q.limit, resetAt: null });
  return q;
}

function saveQuota(service: Service) {
  kvSet(`quota:${service}`, quota[service]);
}

// Small semaphore so bursts of tool calls don't hammer the API.
let active = 0;
const waiters: (() => void)[] = [];
async function acquire() {
  if (active < 4) { active++; return; }
  await new Promise<void>((r) => waiters.push(r));
  active++;
}
function release() {
  active--;
  waiters.shift()?.();
}

export interface RequestOptions { ttlMs?: number; force?: boolean; method?: 'GET' | 'POST' }
export interface ApiResult<T> { data: T; cached: boolean; fetchedAt: number }

function buildUrl(service: Service, path: string, params: Record<string, unknown> = {}): string {
  const base = service === 'seats' ? config.seatsBase : config.roomsBase;
  const url = new URL(base + path);
  for (const [k, v] of Object.entries(params).sort(([a], [b]) => a.localeCompare(b))) {
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)) continue;
    url.searchParams.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  return url.toString();
}

export async function apiRequest<T>(service: Service, path: string, params: Record<string, unknown> = {}, opts: RequestOptions = {}): Promise<ApiResult<T>> {
  if (!config.seatsApiKey) {
    throw new ApiError(503, 'api_key_not_configured', 'Set SEATS_AERO_API_KEY in .env or your environment, then restart AwardScout.');
  }
  const url = buildUrl(service, path, params);
  const method = opts.method ?? 'GET';
  const ttl = opts.ttlMs ?? getSettings().cacheTtlMinutes * 60_000;
  const cacheKey = `${method} ${url}`;
  if (!opts.force && method === 'GET' && ttl > 0) {
    const hit = cacheGet(cacheKey) as { data: T; fetchedAt: number } | undefined;
    if (hit) {
      getQuota(service).cacheHitsToday++;
      return { data: hit.data, cached: true, fetchedAt: hit.fetchedAt };
    }
  }
  const q = getQuota(service);
  if (q.remaining !== null && q.remaining <= 0 && q.resetAt && q.resetAt > Date.now()) {
    throw new ApiError(429, 'user_rate_limit_exceeded', `Daily ${service}.aero API quota exhausted. It resets in ${Math.ceil((q.resetAt - Date.now()) / 3_600_000)}h.`);
  }
  await acquire();
  try {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(url, {
          method,
          headers: { 'Partner-Authorization': config.seatsApiKey, Accept: 'application/json', 'User-Agent': 'AwardScout/1.0' },
          signal: AbortSignal.timeout(45_000),
        });
        q.callsToday++;
        const limit = res.headers.get('x-ratelimit-limit');
        const remaining = res.headers.get('x-ratelimit-remaining');
        const reset = res.headers.get('x-ratelimit-reset');
        if (limit) q.limit = Number(limit);
        if (remaining) q.remaining = Number(remaining);
        if (reset) q.resetAt = Date.now() + Number(reset) * 1000;
        q.updatedAt = Date.now();
        saveQuota(service);
        const text = await res.text();
        let body: unknown = text;
        try { body = JSON.parse(text); } catch { /* plain-text error bodies */ }
        if (!res.ok || (body && typeof body === 'object' && (body as { error?: boolean }).error === true)) {
          const b = body as { message?: string; code?: string } | string;
          const code = typeof b === 'string' ? b.trim() : b?.code ?? `http_${res.status}`;
          const message = typeof b === 'string' ? b.trim() || res.statusText : b?.message ?? res.statusText;
          if (res.status >= 500 && attempt === 0) { lastErr = new ApiError(res.status, code, message); continue; }
          throw new ApiError(res.status, code, explain(res.status, code, message));
        }
        const fetchedAt = Date.now();
        if (method === 'GET' && ttl > 0) cacheSet(cacheKey, { data: body, fetchedAt }, ttl);
        return { data: body as T, cached: false, fetchedAt };
      } catch (err) {
        if (err instanceof ApiError) throw err;
        lastErr = err;
        if (attempt === 0) await new Promise((r) => setTimeout(r, 600));
      }
    }
    if (lastErr instanceof ApiError) throw lastErr;
    throw new ApiError(502, 'network_error', `Could not reach ${service}.aero: ${(lastErr as Error)?.message ?? lastErr}`);
  } finally {
    release();
  }
}

function explain(status: number, code: string, message: string): string {
  const map: Record<string, string> = {
    missing_partner_key: 'No API key configured.',
    bad_partner_key: 'The seats.aero API key is invalid or not allowed for this endpoint.',
    user_subscription_expired: 'The seats.aero Pro subscription for this key has expired.',
    user_rate_limit_exceeded: 'The daily seats.aero API quota (1,000 calls) has been used up.',
    invalid_source: 'Unknown mileage program.',
  };
  return map[code] ?? `${message} (HTTP ${status}${code && !code.startsWith('http_') ? `, ${code}` : ''})`;
}

// ---------- seats.aero ----------

export interface RawAvailability {
  ID: string;
  RouteID: string;
  Route: { ID: string; OriginAirport: string; OriginRegion: string; DestinationAirport: string; DestinationRegion: string; Distance: number; Source: string; NumDaysOut?: number };
  Date: string;
  Source: string;
  UpdatedAt: string;
  CreatedAt: string;
  TaxesCurrency?: string;
  AvailabilityTrips?: RawTrip[] | null;
  [key: string]: unknown;
}

export interface RawSegment {
  FlightNumber: string; Distance: number; Duration?: number; FareClass: string; AircraftName: string; AircraftCode: string;
  OriginAirport: string; DestinationAirport: string; DepartsAt: string; ArrivesAt: string; Cabin?: string; Order: number;
}

export interface RawTrip {
  ID: string; AvailabilityID: string; TotalDuration: number; Stops: number; Carriers: string; RemainingSeats: number;
  MileageCost: number; TotalTaxes: number; TaxesCurrency: string; TaxesCurrencySymbol?: string; TotalSegmentDistance?: number;
  OriginAirport?: string; DestinationAirport?: string; Connections?: string[]; Aircraft?: string[]; FareClasses?: string[];
  FlightNumbers: string; DepartsAt: string; ArrivesAt: string; Cabin: string; Source: string; UpdatedAt: string;
  MixedCabinPct?: number; AvailabilitySegments?: RawSegment[];
}

interface Page<T> { data: T[] | null; count: number; hasMore: boolean; cursor: number; moreURL?: string }

export interface AvailabilityPage { cursor?: number; skip: number }
export interface MultiPage<T> { items: T[]; pages: number; calls: number; cached: number; hasMore: boolean; fetchedAt: number; next?: AvailabilityPage }

async function paginate<T extends { ID: string }>(path: string, params: Record<string, unknown>, maxPages: number, opts: RequestOptions): Promise<MultiPage<T>> {
  const items: T[] = [];
  const seen = new Set<string>();
  let cursor = typeof params.cursor === 'number' ? params.cursor : undefined;
  let skip = typeof params.skip === 'number' ? params.skip : 0;
  let pages = 0, calls = 0, cached = 0, hasMore = false, fetchedAt = Date.now();
  while (pages < maxPages) {
    const res = await apiRequest<Page<T>>('seats', path, { ...params, cursor, skip: skip || undefined }, opts);
    pages++;
    if (res.cached) cached++; else calls++;
    if (pages === 1) fetchedAt = res.fetchedAt;
    const data = res.data.data ?? [];
    for (const item of data) if (!seen.has(item.ID)) { seen.add(item.ID); items.push(item); }
    hasMore = res.data.hasMore;
    if (!hasMore || data.length === 0) break;
    cursor = res.data.cursor;
    skip += data.length;
  }
  return { items, pages, calls, cached, hasMore, fetchedAt, ...(hasMore ? { next: { cursor, skip } } : {}) };
}

export interface CachedSearchParams {
  origin_airport: string; destination_airport: string; start_date?: string; end_date?: string; cabins?: string;
  sources?: string; carriers?: string; only_direct_flights?: boolean; include_trips?: boolean; minify_trips?: boolean;
  include_filtered?: boolean; order_by?: 'lowest_mileage'; min_cabin_pct?: number; take?: number;
}

export function cachedSearch(params: CachedSearchParams, maxPages = 3, opts: RequestOptions = {}) {
  return paginate<RawAvailability>('/search', { take: 1000, ...params }, maxPages, opts);
}

export interface BulkParams {
  source: string; cabin?: string; start_date?: string; end_date?: string; origin_region?: string; destination_region?: string;
  include_filtered?: boolean; min_cabin_pct?: number; take?: number; cursor?: number; skip?: number;
}

export const BULK_AVAILABILITY_TTL_MS = 24 * 60 * 60_000;
const pendingBulk = new Map<string, ReturnType<typeof paginate<RawAvailability>>>();

export function bulkAvailability(params: BulkParams, maxPages = 2, opts: RequestOptions = {}) {
  const force = opts.force === true;
  const key = JSON.stringify([Object.entries(params).sort(([a], [b]) => a.localeCompare(b)), maxPages, force]);
  const existing = pendingBulk.get(key);
  if (existing) return existing.then((result) => ({ ...result, cached: result.cached + result.calls, calls: 0 }));
  const work = paginate<RawAvailability>('/availability', { take: 1000, ...params }, maxPages,
    { ...opts, ttlMs: BULK_AVAILABILITY_TTL_MS, force }).finally(() => pendingBulk.delete(key));
  pendingBulk.set(key, work);
  return work;
}

export interface TripsResponse {
  data: RawTrip[];
  origin_coordinates?: { Lat: number; Lon: number };
  destination_coordinates?: { Lat: number; Lon: number };
  booking_links?: { label: string; link: string; primary: boolean }[];
  carriers?: Record<string, string>;
}

export function getTrips(id: string, params: { include_filtered?: boolean; min_cabin_pct?: number } = {}) {
  return apiRequest<TripsResponse>('seats', `/trips/${encodeURIComponent(id)}`, params, { ttlMs: 60 * 60_000 });
}

export function listAlerts() {
  return apiRequest<{ data: unknown[] }>('seats', '/alerts', {}, { ttlMs: 5 * 60_000 });
}

// ---------- rooms.aero ----------

export function roomsRequest<T>(path: string, params: Record<string, unknown>, opts: RequestOptions = {}) {
  return apiRequest<T>('rooms', path, params, opts);
}
