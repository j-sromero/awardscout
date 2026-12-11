// Live seats.aero searches through the seats.aero MCP server.
// The Partner API's /live endpoint needs a commercial agreement, but a Pro account linked to a local MCP client
// (OAuth authorization code + PKCE, loopback callback) gets live searches from its own live-search allowance.
// Tokens stay in the local database and are never returned by the API.
import { createHash, randomBytes } from 'node:crypto';
import { config } from './config.ts';
import { kvGet, kvSet, db, cacheGet, cacheSet } from './db.ts';
import { getSettings } from './settings.ts';
import { directConnectionKnownAbsent } from './directRoutes.ts';
import { getAirport } from './airports.ts';
import type { SeatsLiveFlight, SeatsLiveResult } from './seatsLiveSearchTypes.ts';

const ORIGIN = (process.env.SEATS_MCP_ORIGIN || 'https://seats.aero').replace(/\/$/, '');
export const MCP_URL = `${ORIGIN}/mcp`;
const ISSUER = 'https://seats.aero';
const RESOURCE = 'https://seats.aero/mcp';
const OAUTH = { register: `${ORIGIN}/mcp/oauth/register`, authorize: `${ORIGIN}/mcp/oauth/authorize`, token: `${ORIGIN}/mcp/oauth/token`, revoke: `${ORIGIN}/mcp/oauth/revoke` };
export const SEATS_SCOPES = ['seats.profile.read', 'seats.reference.read', 'seats.awards.read', 'seats.awards.live'];
const PROTOCOL = '2025-06-18';
const CLIENT_KEY = 'seatsLive:client';
const TOKEN_KEY = 'seatsLive:tokens';
const PENDING_TTL = 15 * 60_000;
const UNSUPPORTED_ROUTE_TTL = 30 * 24 * 60 * 60_000;
const LEGACY_UNSUPPORTED_ROUTE_TTL = 7 * 24 * 60 * 60_000;

export function migrateUnsupportedRouteExpiry(now = Date.now()) {
  db.prepare(`UPDATE cache SET expires_at = created_at + ?
    WHERE key LIKE 'seatsLive:unsupported:%' AND expires_at >= ?
      AND expires_at = created_at + ?`)
    .run(UNSUPPORTED_ROUTE_TTL, now, LEGACY_UNSUPPORTED_ROUTE_TTL);
}
migrateUnsupportedRouteExpiry();

export type SeatsLiveCode = 'not_connected' | 'reauth' | 'no_live' | 'rate_limited' | 'busy' | 'invalid' | 'timeout' | 'upstream' | 'oauth' | 'unsupported_route';

export class SeatsLiveError extends Error {
  status: number; code: SeatsLiveCode; retryAfter?: number;
  constructor(status: number, code: SeatsLiveCode, message: string, retryAfter?: number) {
    super(message); this.status = status; this.code = code; if (retryAfter !== undefined) this.retryAfter = retryAfter;
  }
}

interface ClientReg { clientId: string; redirectUri: string; scope: string; registeredAt: number }
interface Tokens { access: string; accessExpires: number; refresh: string | null; scope: string; connectedAt: number; refreshedAt: number }
export interface Capabilities { live_search?: boolean; cached_search?: boolean; max_advance_days?: number; max_results?: number; scope?: string; [k: string]: unknown }

const pending = new Map<string, { verifier: string; redirectUri: string; clientId: string; at: number }>();
let caps: { at: number; value: Capabilities } | null = null;
let programs: { at: number; value: string[] } | null = null;
let lastError: { at: number; code: string; message: string } | null = null;
const liveInflight = new Map<string, Promise<SeatsLiveResult>>();

export function redirectUri(port = config.port) {
  return `http://127.0.0.1:${port}/api/seats/oauth/callback`;
}

const b64url = (b: Buffer) => b.toString('base64url');
const loadTokens = () => kvGet<Tokens | null>(TOKEN_KEY, null);
const saveTokens = (t: Tokens | null) => (t ? kvSet(TOKEN_KEY, t) : db.prepare('DELETE FROM kv WHERE key = ?').run(TOKEN_KEY));

async function oauthPost(url: string, body: Record<string, string>, form = true): Promise<any> {
  const res = await fetch(url, {
    method: 'POST',
    headers: form ? { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' } : { 'content-type': 'application/json', accept: 'application/json' },
    body: form ? new URLSearchParams(body).toString() : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* non-JSON error */ }
  if (!res.ok) {
    const code = String(data?.error ?? `http_${res.status}`);
    const e = new SeatsLiveError(res.status === 429 ? 429 : 502, 'oauth', `seats.aero sign-in failed: ${data?.error_description ?? code}`);
    (e as SeatsLiveError & { oauthCode?: string }).oauthCode = code;
    throw e;
  }
  return data;
}

async function ensureClient(uri: string): Promise<ClientReg> {
  const scope = SEATS_SCOPES.join(' ');
  const have = kvGet<ClientReg | null>(CLIENT_KEY, null);
  if (have && have.redirectUri === uri && have.scope === scope) return have;
  const r = await oauthPost(OAUTH.register, {
    client_name: 'AwardScout (local)', redirect_uris: [uri], token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope,
  } as never, false);
  if (!r?.client_id) throw new SeatsLiveError(502, 'oauth', 'seats.aero did not return a client id');
  const reg: ClientReg = { clientId: String(r.client_id), redirectUri: uri, scope, registeredAt: Date.now() };
  kvSet(CLIENT_KEY, reg);
  return reg;
}

/** Start linking a seats.aero Pro account: returns the seats.aero consent URL to open in the browser. */
export async function startConnect(port = config.port): Promise<{ url: string }> {
  const uri = redirectUri(port);
  const reg = await ensureClient(uri);
  const now = Date.now();
  for (const [k, v] of pending) if (now - v.at > PENDING_TTL) pending.delete(k);
  while (pending.size >= 5) pending.delete(pending.keys().next().value!);
  const verifier = b64url(randomBytes(48));
  const state = b64url(randomBytes(24));
  pending.set(state, { verifier, redirectUri: uri, clientId: reg.clientId, at: now });
  const url = new URL(OAUTH.authorize);
  url.search = new URLSearchParams({
    response_type: 'code', client_id: reg.clientId, redirect_uri: uri, scope: SEATS_SCOPES.join(' '), resource: RESOURCE, state,
    code_challenge: b64url(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
  }).toString();
  return { url: url.toString() };
}

function storeTokenResponse(r: any, prev: Tokens | null): Tokens {
  if (!r?.access_token) throw new SeatsLiveError(502, 'oauth', 'seats.aero did not return an access token');
  const t: Tokens = {
    access: String(r.access_token),
    accessExpires: Date.now() + Math.max(30, Number(r.expires_in) || 600) * 1000 - 30_000,
    refresh: r.refresh_token ? String(r.refresh_token) : prev?.refresh ?? null,
    scope: String(r.scope ?? prev?.scope ?? SEATS_SCOPES.join(' ')),
    connectedAt: prev?.connectedAt ?? Date.now(),
    refreshedAt: Date.now(),
  };
  saveTokens(t);
  return t;
}

/** OAuth redirect target: checks state and issuer, then trades the code for tokens. */
export async function finishConnect(q: URLSearchParams): Promise<void> {
  const state = q.get('state') ?? '';
  const p = pending.get(state);
  if (!p || Date.now() - p.at > PENDING_TTL) throw new SeatsLiveError(400, 'oauth', 'This sign-in link expired or was not started here. Start again from AwardScout Settings.');
  pending.delete(state);
  if (q.get('error')) throw new SeatsLiveError(400, 'oauth', `seats.aero sign-in was not completed: ${q.get('error_description') ?? q.get('error')}`);
  const iss = q.get('iss');
  if (iss && iss.replace(/\/$/, '') !== ISSUER) throw new SeatsLiveError(400, 'oauth', 'Unexpected authorization server');
  const code = q.get('code');
  if (!code) throw new SeatsLiveError(400, 'oauth', 'seats.aero did not return an authorization code');
  const r = await oauthPost(OAUTH.token, { grant_type: 'authorization_code', code, redirect_uri: p.redirectUri, client_id: p.clientId, code_verifier: p.verifier, resource: RESOURCE });
  storeTokenResponse(r, null);
  caps = null; programs = null; lastError = null; initialized = false; sessionId = null;
}

let refreshing: Promise<Tokens> | null = null;
async function accessToken(force = false): Promise<string> {
  const t = loadTokens();
  if (!t) throw new SeatsLiveError(409, 'not_connected', 'Link your seats.aero Pro account in Settings to run live searches.');
  if (!force && t.access && t.accessExpires > Date.now()) return t.access;
  if (!t.refresh) { saveTokens(null); throw new SeatsLiveError(401, 'reauth', 'The seats.aero session ended. Link your account again in Settings.'); }
  // Refresh tokens rotate, so concurrent callers share one refresh.
  refreshing ??= (async () => {
    const reg = kvGet<ClientReg | null>(CLIENT_KEY, null);
    if (!reg) throw new SeatsLiveError(401, 'reauth', 'The seats.aero session ended. Link your account again in Settings.');
    try {
      return storeTokenResponse(await oauthPost(OAUTH.token, { grant_type: 'refresh_token', refresh_token: t.refresh!, client_id: reg.clientId, resource: RESOURCE }), t);
    } catch (e) {
      if ((e as { oauthCode?: string }).oauthCode === 'invalid_grant' || (e as { oauthCode?: string }).oauthCode === 'invalid_client') {
        saveTokens(null);
        throw new SeatsLiveError(401, 'reauth', 'seats.aero ended this connection. Link your account again in Settings.');
      }
      throw e;
    }
  })().finally(() => { refreshing = null; });
  return (await refreshing).access;
}

// ------------------------------------------------------------------ MCP (JSON-RPC over Streamable HTTP)

let rpcId = 0;
let initialized = false;
let sessionId: string | null = null;

function parseRpc(text: string, contentType: string, id: number): any {
  if (contentType.includes('text/event-stream')) {
    for (const chunk of text.split(/\r?\n\r?\n/)) {
      const data = chunk.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
      if (!data) continue;
      try { const m = JSON.parse(data); if (m?.id === id) return m; } catch { /* keep scanning */ }
    }
    return null;
  }
  try { return JSON.parse(text); } catch { return null; }
}

async function rpc(method: string, params: unknown, timeoutMs = 60_000, retried = false): Promise<any> {
  const token = await accessToken();
  const notify = method.startsWith('notifications/');
  const id = ++rpcId;
  let res: Response;
  try {
    res = await fetch(MCP_URL, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream',
        'mcp-protocol-version': PROTOCOL, ...(sessionId ? { 'mcp-session-id': sessionId } : {}), 'user-agent': 'AwardScout/1.0',
      },
      body: JSON.stringify(notify ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', id, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const name = (e as Error).name;
    throw new SeatsLiveError(504, 'timeout', name === 'TimeoutError' || name === 'AbortError' ? 'seats.aero took too long to answer. Try again in a minute.' : `Could not reach seats.aero: ${(e as Error).message}`);
  }
  const sid = res.headers.get('mcp-session-id');
  if (sid) sessionId = sid;
  if (res.status === 401 && !retried) { await accessToken(true); return rpc(method, params, timeoutMs, true); }
  if (res.status === 404 && sessionId && !retried) { sessionId = null; initialized = false; await ensureInit(); return rpc(method, params, timeoutMs, true); }
  if (notify) return null;
  const text = await res.text();
  if (res.status === 401) { saveTokens(null); throw new SeatsLiveError(401, 'reauth', 'seats.aero refused the saved session. Link your account again in Settings.'); }
  if (res.status === 429) throw new SeatsLiveError(429, 'rate_limited', 'seats.aero rate limit reached. Try again later.', Number(res.headers.get('retry-after')) || undefined);
  const msg = parseRpc(text, res.headers.get('content-type') ?? '', id);
  if (!res.ok && !msg) throw new SeatsLiveError(502, 'upstream', `seats.aero answered HTTP ${res.status}`);
  if (msg?.error) throw new SeatsLiveError(502, 'upstream', `seats.aero: ${msg.error.message ?? 'request failed'}`);
  return msg?.result ?? null;
}

async function ensureInit() {
  if (initialized) return;
  await rpc('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'AwardScout', version: '1.0.0' } });
  initialized = true;
  await rpc('notifications/initialized', {}).catch(() => undefined);
}

export interface ToolResult { data: any; text: string; isError: boolean }

export const ROUTE_DIRECTORY_TTL = 30 * 24 * 60 * 60_000;
const routeDirectoryInflight = new Map<string, Promise<ToolResult>>();

export interface RouteDirectoryPage {
  routes: { origin_airport: string; destination_airport: string; mileage_program: string }[];
  total_routes: number; offset: number; limit: number; has_more: boolean; next_offset: number | null;
}

export function routeDirectoryCacheKey(args: Record<string, unknown>): string | undefined {
  if (Object.keys(args).some((key) => !['origin', 'destination', 'mileage_program', 'limit', 'offset'].includes(key))) return;
  const filters = [args.origin, args.destination, args.mileage_program];
  if (filters.filter((value) => value !== undefined && value !== null).length !== 2 ||
    filters.some((value) => value !== undefined && value !== null && (typeof value !== 'string' || !value))) return;
  const limit = args.limit === undefined || args.limit === null || args.limit === 0 ? 25 : args.limit;
  const offset = args.offset ?? 0;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 100 ||
    typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0) return;
  return `seatsLive:routes:v1:${JSON.stringify([args.origin ?? null, args.destination ?? null, args.mileage_program ?? null, limit, offset])}`;
}

function validRoutePage(value: unknown): value is RouteDirectoryPage {
  if (typeof value !== 'object' || value === null) return false;
  const page = value as Record<string, unknown>;
  if (!Array.isArray(page.routes) || typeof page.total_routes !== 'number' || !Number.isInteger(page.total_routes) ||
    page.total_routes < 0 || typeof page.offset !== 'number' || !Number.isInteger(page.offset) || page.offset < 0 ||
    typeof page.limit !== 'number' || !Number.isInteger(page.limit) || page.limit < 1 || page.limit > 100 ||
    page.routes.length > page.limit || page.routes.length + page.offset > page.total_routes && page.routes.length > 0 ||
    typeof page.has_more !== 'boolean') return false;
  if (page.has_more ? typeof page.next_offset !== 'number' || !Number.isInteger(page.next_offset) || page.next_offset <= page.offset
    : page.next_offset !== null) return false;
  return page.routes.every((route: unknown) => {
    if (typeof route !== 'object' || route === null) return false;
    const r = route as Record<string, unknown>;
    return typeof r.origin_airport === 'string' && typeof r.destination_airport === 'string' && typeof r.mileage_program === 'string';
  });
}

export function cachedRouteDirectoryPage(origin: string, destination: string, offset: number): RouteDirectoryPage | undefined {
  const key = routeDirectoryCacheKey({ origin, destination, limit: 100, offset });
  if (!key) throw new SeatsLiveError(400, 'invalid', 'Invalid route directory filters.');
  const result = cacheGet(key) as ToolResult | undefined;
  if (!result) return undefined;
  if (result.isError || !validRoutePage(result.data) || result.data.offset !== offset || result.data.limit !== 100 ||
    result.data.routes.some((route) => route.origin_airport !== origin || route.destination_airport !== destination)) {
    throw new SeatsLiveError(502, 'upstream', 'Cached route directory response does not match the requested route.');
  }
  return result.data;
}

/** Call an MCP tool; returns its structured content (or parsed text) and the raw text. */
export async function callTool(name: string, args: Record<string, unknown>, timeoutMs = 60_000): Promise<ToolResult> {
  const key = name === 'list_routes' ? routeDirectoryCacheKey(args) : undefined;
  if (!key) return callToolUncached(name, args, timeoutMs);
  const cached = cacheGet(key) as ToolResult | undefined;
  if (cached) return cached;
  const pending = routeDirectoryInflight.get(key);
  if (pending) return structuredClone(await pending);
  const request = callToolUncached(name, args, timeoutMs).then((result) => {
    if (!result.isError) {
      if (!validRoutePage(result.data)) throw new SeatsLiveError(502, 'upstream', 'Seats.aero returned an invalid route directory response.');
      const expectedOffset = args.offset ?? 0;
      const expectedLimit = args.limit === undefined || args.limit === null || args.limit === 0 ? 25 : args.limit;
      if (result.data.offset !== expectedOffset || result.data.limit !== expectedLimit ||
        result.data.routes.some((route) =>
          (args.origin != null && route.origin_airport !== args.origin) ||
          (args.destination != null && route.destination_airport !== args.destination) ||
          (args.mileage_program != null && route.mileage_program !== args.mileage_program))) {
        throw new SeatsLiveError(502, 'upstream', 'Seats.aero returned a route directory page for different filters.');
      }
      cacheSet(key, result, ROUTE_DIRECTORY_TTL);
    }
    return result;
  });
  routeDirectoryInflight.set(key, request);
  try { return structuredClone(await request); }
  finally { routeDirectoryInflight.delete(key); }
}

async function callToolUncached(name: string, args: Record<string, unknown>, timeoutMs: number): Promise<ToolResult> {
  await ensureInit();
  const r = await rpc('tools/call', { name, arguments: args }, timeoutMs);
  const text = (Array.isArray(r?.content) ? r.content : []).filter((c: any) => c?.type === 'text').map((c: any) => String(c.text ?? '')).join('\n');
  let data = r?.structuredContent;
  if (data === undefined) { try { data = JSON.parse(text); } catch { data = undefined; } }
  return { data, text, isError: !!r?.isError };
}

export async function listTools(): Promise<{ name: string; description?: string; inputSchema?: any; _meta?: any; annotations?: any }[]> {
  await ensureInit();
  return (await rpc('tools/list', {}))?.tools ?? [];
}

async function capabilities(force = false): Promise<Capabilities | null> {
  if (!force && caps && Date.now() - caps.at < 10 * 60_000) return caps.value;
  const r = await callTool('get_capabilities', {});
  if (r.isError || !r.data || typeof r.data !== 'object') throw new SeatsLiveError(502, 'upstream', r.text || 'seats.aero did not report the account capabilities');
  caps = { at: Date.now(), value: r.data as Capabilities };
  return caps.value;
}

async function livePrograms(force = false): Promise<string[]> {
  if (!force && programs && Date.now() - programs.at < 10 * 60_000) return programs.value;
  const tool = (await listTools()).find((t) => t.name === 'live_search');
  const values: unknown = tool?.inputSchema?.properties?.program?.enum;
  if (!Array.isArray(values) || !values.length || !values.every((v) => typeof v === 'string')) {
    throw new SeatsLiveError(502, 'upstream', 'seats.aero did not provide the supported live-search programs.');
  }
  programs = { at: Date.now(), value: values };
  return values;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isLiveFlight(value: unknown): value is SeatsLiveFlight {
  if (!isRecord(value)) return false;
  const strings = ['origin', 'destination', 'cabin', 'departs_at', 'arrives_at', 'flights', 'mileage_program'];
  const numbers = ['stops', 'miles_price', 'duration_minutes', 'minutes_old'];
  const optionalNumbers = ['remaining_seats', 'mixed_cabin_pct', 'base_miles_price'];
  const optionalStrings = ['taxes', 'discount_label', 'discount_key'];
  return strings.every((key) => typeof value[key] === 'string')
    && numbers.every((key) => typeof value[key] === 'number' && Number.isFinite(value[key]) && value[key] >= 0)
    && optionalNumbers.every((key) => value[key] === undefined || (typeof value[key] === 'number' && Number.isFinite(value[key]) && value[key] >= 0))
    && optionalStrings.every((key) => value[key] === undefined || typeof value[key] === 'string')
    && Array.isArray(value.operating_carriers) && value.operating_carriers.every((v) => typeof v === 'string')
    && (value.warnings === undefined || (Array.isArray(value.warnings) && value.warnings.every((v) => typeof v === 'string')));
}

export function liveRouteSkipReason(origin: string, destination: string, program: string, directOnly: boolean): 'direct' | 'unsupported' | undefined {
  if (directOnly && directConnectionKnownAbsent(origin, destination)) return 'direct';
  const key = `seatsLive:unsupported:${JSON.stringify([loadTokens()?.connectedAt, program, origin, destination])}`;
  if (cacheGet(key)) return 'unsupported';
}

export async function searchSeatsLive(input: unknown): Promise<SeatsLiveResult> {
  if (!isRecord(input)) throw new SeatsLiveError(400, 'invalid', 'A route, date and program are required.');
  const { origin, destination, date, program, minSeats, maxStops, minCabinPct, force } = input;
  const dateValue = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : new Date(NaN);
  if (typeof origin !== 'string' || typeof destination !== 'string' || !/^[A-Z]{3}$/.test(origin) || !/^[A-Z]{3}$/.test(destination)
      || origin === destination || !getAirport(origin) || !getAirport(destination)
      || !Number.isFinite(dateValue.getTime()) || dateValue.toISOString().slice(0, 10) !== date || dateValue.toISOString().slice(0, 10) < new Date().toISOString().slice(0, 10)
      || typeof program !== 'string') {
    throw new SeatsLiveError(400, 'invalid', 'Provide two different specific airports, today or a future date, and a program.');
  }
  const integerIn = (v: unknown, min: number, max: number) => v === undefined || (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max);
  if (!integerIn(minSeats, 1, 9) || !integerIn(maxStops, 0, 10) || !integerIn(minCabinPct, 1, 100) || (force !== undefined && typeof force !== 'boolean')) {
    throw new SeatsLiveError(400, 'invalid', 'Invalid passenger count, stops or mixed-cabin percentage.');
  }
  const status = await seatsLiveStatus();
  if (!status.connected) throw new SeatsLiveError(409, 'not_connected', 'Link your seats.aero Pro account in Settings to run live searches.');
  if (status.live !== true) throw new SeatsLiveError(409, 'no_live', 'Live search is not available on this seats.aero connection.');
  if (!(await livePrograms()).includes(program)) throw new SeatsLiveError(400, 'invalid', `seats.aero does not support live search for ${program}.`);
  if (maxStops === 0 && directConnectionKnownAbsent(origin, destination)) {
    return {
      origin, destination, date, program, live: true, trip_count: 0, flights: [],
      warnings: 'Live search skipped: no direct connection is listed in the bundled route snapshot. No live call was made. Seasonal and newly added routes may differ; connecting searches are unaffected.',
    };
  }
  const routeKey = `seatsLive:unsupported:${JSON.stringify([loadTokens()?.connectedAt, program, origin, destination])}`;
  const unsupported = !force ? cacheGet(routeKey) as { message: string } | undefined : undefined;
  if (unsupported) {
    throw new SeatsLiveError(422, 'unsupported_route', `Skipped live search: Seats.aero previously reported this program and route as unsupported. No live call was made. ${unsupported.message}`);
  }
  const args: Record<string, unknown> = { origin, destination, date, program, max_results: 50 };
  if (minSeats !== undefined) args.min_seats = minSeats;
  if (maxStops !== undefined) args.max_stops = maxStops;
  if (minCabinPct !== undefined) args.min_cabin_pct = minCabinPct;
  const key = `seatsLive:search:${JSON.stringify([loadTokens()?.connectedAt, origin, destination, date, program, minSeats ?? 1, maxStops ?? null, minCabinPct ?? null])}`;
  const ttl = getSettings().cacheTtlMinutes * 60_000;
  const cached = !force && ttl > 0 ? cacheGet(key) as { result: SeatsLiveResult; fetchedAt: number } | undefined : undefined;
  if (cached && Date.now() - cached.fetchedAt < ttl) {
    const elapsed = Math.max(0, Date.now() - cached.fetchedAt) / 60_000;
    return { ...cached.result, flights: cached.result.flights.map((flight) => ({ ...flight, minutes_old: flight.minutes_old + elapsed })) };
  }
  const pendingSearch = liveInflight.get(key);
  if (pendingSearch) return structuredClone(await pendingSearch);
  const search = async (): Promise<SeatsLiveResult> => {
    const result = await callTool('live_search', args, 180_000);
    if (result.isError) {
      const message = result.text || 'seats.aero live search failed.';
      if (/\bERROR_LIVE_SEARCH_UNSUPPORTED_ROUTE\b/.test(message) ||
        (isRecord(result.data) && result.data.code === 'ERROR_LIVE_SEARCH_UNSUPPORTED_ROUTE')) {
        cacheSet(routeKey, { message }, UNSUPPORTED_ROUTE_TTL);
        throw new SeatsLiveError(422, 'unsupported_route', message);
      }
      throw new SeatsLiveError(502, 'upstream', message);
    }
    const value: unknown = result.data;
    if (!isRecord(value) || value.origin !== origin || value.destination !== destination || value.date !== date || value.program !== program
        || value.live !== true || typeof value.trip_count !== 'number' || !Number.isInteger(value.trip_count) || value.trip_count < 0
        || !Array.isArray(value.flights) || !value.flights.every(isLiveFlight)
        || (value.warnings !== undefined && typeof value.warnings !== 'string')
        || (value.truncated_by !== undefined && (typeof value.truncated_by !== 'number' || !Number.isFinite(value.truncated_by)))
        || (value.min_seats !== undefined && (typeof value.min_seats !== 'number' || !Number.isFinite(value.min_seats)))) {
      throw new SeatsLiveError(502, 'upstream', 'seats.aero returned an unexpected live-search response.');
    }
    db.prepare('DELETE FROM cache WHERE key = ?').run(routeKey);
    return {
      origin, destination, date: dateValue.toISOString().slice(0, 10), program, live: true,
      trip_count: value.trip_count, flights: value.flights,
      ...(typeof value.warnings === 'string' ? { warnings: value.warnings } : {}),
      ...(typeof value.truncated_by === 'number' ? { truncated_by: value.truncated_by } : {}),
      ...(typeof value.min_seats === 'number' ? { min_seats: value.min_seats } : {}),
    };
  };
  const pendingSearchResult = search().then((result) => {
    if (ttl > 0) cacheSet(key, { result, fetchedAt: Date.now() }, ttl);
    return result;
  });
  liveInflight.set(key, pendingSearchResult);
  try { return structuredClone(await pendingSearchResult); }
  finally { liveInflight.delete(key); }
}

export function noteError(e: unknown) {
  const err = e as SeatsLiveError;
  lastError = { at: Date.now(), code: err.code ?? 'upstream', message: err.message };
}

export interface SeatsLiveStatus {
  connected: boolean; connectedAt: number | null; live: boolean | null; scopes: string[]; capabilities: Capabilities | null;
  pending: boolean; callback: string; lastError: { at: number; code: string; message: string } | null;
  livePrograms: string[] | null;
}

/** Connection state for Settings. `check` asks seats.aero for the account's capabilities (one Pro API call, cached 10 min). */
export async function seatsLiveStatus(check = false): Promise<SeatsLiveStatus> {
  const t = loadTokens();
  let value: Capabilities | null = caps?.value ?? null;
  let supported = programs?.value ?? null;
  if (t && (check || !caps)) {
    try { value = await capabilities(check); } catch (e) { noteError(e); }
  }
  if (t && value?.live_search === true && (check || !programs)) {
    try { supported = await livePrograms(check); } catch (e) { noteError(e); }
  }
  const tok = loadTokens();
  const now = Date.now();
  return {
    connected: !!tok,
    connectedAt: tok?.connectedAt ?? null,
    live: tok ? (value ? value.live_search === true : null) : false,
    scopes: tok ? tok.scope.split(/\s+/).filter(Boolean) : [],
    capabilities: tok ? value : null,
    pending: [...pending.values()].some((p) => now - p.at < PENDING_TTL),
    callback: redirectUri(), livePrograms: tok ? supported : null,
    lastError,
  };
}

/** Revoke the refresh token at seats.aero and forget the local tokens. */
export async function disconnect(): Promise<{ disconnected: boolean }> {
  const t = loadTokens();
  const reg = kvGet<ClientReg | null>(CLIENT_KEY, null);
  saveTokens(null);
  caps = null; programs = null; lastError = null; initialized = false; sessionId = null;
  if (t?.refresh && reg) await oauthPost(OAUTH.revoke, { token: t.refresh, token_type_hint: 'refresh_token', client_id: reg.clientId }).catch(() => undefined);
  return { disconnected: !!t };
}

/** Tests only. */
export function _resetSeatsLive() {
  liveInflight.clear();
  routeDirectoryInflight.clear();
  db.prepare("DELETE FROM cache WHERE key LIKE 'seatsLive:search:%'").run();
  db.prepare("DELETE FROM cache WHERE key LIKE 'seatsLive:unsupported:%'").run();
  pending.clear(); caps = null; programs = null; lastError = null; initialized = false; sessionId = null; refreshing = null;
  saveTokens(null);
  db.prepare('DELETE FROM kv WHERE key = ?').run(CLIENT_KEY);
}
