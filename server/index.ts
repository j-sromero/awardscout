import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize as normPath } from 'node:path';
import { config } from './config.ts';
import { db, cacheClear, cacheStats, parseJson } from './db.ts';
import { enrichLiveSearch, planLiveEnrichment } from './liveEnrichment.ts';
import { searchHubAlternatives } from './hubAlternatives.ts';
import { flightSchedule } from './flightSchedules.ts';
import { searchCashFlights } from './cashFlights.ts';
import { getPurchaseOffers, savePurchaseOffer } from './purchaseOffers.ts';
import { getSettings, updateSettings, updateWallet, publicSettings, llmConfigured } from './settings.ts';
import { getQuota, listAlerts, ApiError } from './seatsClient.ts';
import { suggest, compactAirports, resolvePlace, COUNTRIES } from './airports.ts';
import {
  searchFlights, flightDetails, explore, routeHistory, topRoutes, searchHotels, hotelAvailability, hotelAvailabilityDetail, hotelDirectory, airportInfo,
  type FlightQuery, type ExploreQuery, type HotelQuery,
} from './search.ts';
import { PROGRAMS, CABINS, CABIN_LABEL, SEATS_REGIONS } from './reference/programs.ts';
import { AIRLINES } from './reference/airlines.ts';
import { REGIONS } from './reference/places.ts';
import {
  listWatches, getWatch, createWatch, updateWatch, deleteWatch, runWatch, listNotifications, markNotificationsRead, unreadCount, onNotification, startWatcher,
  describeSpec, type WatchSpec,
} from './watcher.ts';
import { chat, listConversations, getConversation, deleteConversation, renameConversation, chooseEngine } from './ai/agent.ts';
import { parseMessage } from './ai/parser.ts';
import { testLlm } from './ai/providers.ts';
import { THEMES } from './ai/parser.ts';
import { uid, todayIso } from './util.ts';
import { aviosQuote, aviosCharts, aviosMap, qatarDestinationOrigins } from './avios.ts';
import { fetchQatarCalculator, getQatarCalculator } from './qatarCalculator.ts';
import { directRoutes, directRoutesForAirports, resolveDirectMapEnd, routeConnections } from './directRoutes.ts';
import { baLiveCalendar, baLiveDayPrice, baStatus, type LiveProgramme } from './baLive.ts';
import { aviosAccounts, aviosBalance, browserProfiles, cancelLogin, loginJob, logout, startLogin, type LoginRequest } from './aviosAccounts.ts';
import { seatsLiveStatus, startConnect, finishConnect, disconnect, noteError, searchSeatsLive } from './seatsLive.ts';
import type { Cabin } from './reference/programs.ts';
import type { AgentEvent } from './ai/types.ts';
import { emailStatus, testAlertEmail } from './email.ts';
import { fetchQatarFees } from './qatarFees.ts';
import { findDeals } from './deals.ts';
import { searchAlaskaCalendar } from './alaskaLive.ts';

const VERSION = '1.0.0';

type Handler = (ctx: Ctx) => Promise<unknown> | unknown;
interface Ctx { req: IncomingMessage; res: ServerResponse; params: Record<string, string>; query: URLSearchParams; body: () => Promise<any> }
const routes: { method: string; re: RegExp; keys: string[]; handler: Handler }[] = [];
function route(method: string, path: string, handler: Handler) {
  const keys: string[] = [];
  const re = new RegExp(`^${path.replace(/:([a-zA-Z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}$`);
  routes.push({ method, re, keys, handler });
}

class HttpError extends Error {
  status: number; code?: string;
  constructor(status: number, message: string, code?: string) { super(message); this.status = status; this.code = code; }
}

function readBody(req: IncomingMessage, limit = 1_000_000): Promise<any> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'Body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new HttpError(400, 'Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

function send(res: ServerResponse, status: number, data: unknown) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

const sseClients = new Set<ServerResponse>();
function broadcast(event: string, data: unknown) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of sseClients) c.write(msg);
}
onNotification((n) => broadcast('notification', { notification: n, unread: unreadCount() }));

// ------------------------------------------------------------------ meta

route('GET', '/api/meta', () => ({
  name: 'AwardScout', version: VERSION, today: todayIso(), llmReady: llmConfigured(), engine: chooseEngine(),
  programs: PROGRAMS.map((p) => ({ ...p, transfers: [] })), banks: [], cabins: CABINS.map((c) => ({ code: c, label: CABIN_LABEL[c] })), seatsRegions: SEATS_REGIONS,
  regions: REGIONS.map((r) => ({ key: r.key, name: r.name, count: r.airports.length })), themes: THEMES.map((t) => ({ key: t.key, en: t.en, es: t.es })),
  airlines: AIRLINES.map((a) => ({ code: a.code, name: a.name, alliance: a.alliance })),
  quota: { seats: getQuota('seats'), rooms: getQuota('rooms') }, unread: unreadCount(),
}));
route('GET', '/api/quota', () => ({ seats: getQuota('seats'), rooms: getQuota('rooms'), cache: cacheStats() }));
route('GET', '/api/email/status', () => emailStatus());
route('POST', '/api/email/test', ({ req }) => { sameOrigin(req); return testAlertEmail(); });
route('POST', '/api/cache/clear', () => ({ cleared: cacheClear() }));

// ------------------------------------------------------------------ airports

route('GET', '/api/airports/suggest', ({ query }) => suggest(query.get('q') ?? '', Math.min(Number(query.get('limit') ?? 12), 30)));
route('GET', '/api/airports/all', ({ res }) => {
  res.setHeader('cache-control', 'public, max-age=86400');
  return { fields: ['iata', 'name', 'city', 'country', 'countryName', 'continent', 'lat', 'lon', 'rank', 'metro'], airports: compactAirports(), countries: COUNTRIES };
});
route('GET', '/api/airports/resolve', ({ query }) => resolvePlace(query.get('q') ?? '') ?? null);
route('GET', '/api/airports/:code', ({ params }) => {
  const a = airportInfo(params.code.toUpperCase());
  if (!a) throw new HttpError(404, 'Unknown airport');
  return a;
});

// ------------------------------------------------------------------ avios calculator

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
route('GET', '/api/avios/charts', ({ res }) => { res.setHeader('cache-control', 'public, max-age=3600'); return aviosCharts(); });
route('GET', '/api/avios/qatar-calculator', ({ query }) =>
  getQatarCalculator(query.get('from') ?? '', query.get('to') ?? ''));
route('POST', '/api/avios/qatar-fees', async ({ req, body }) => {
  sameOrigin(req);
  const input = await body();
  return fetchQatarFees(input?.from, input?.to);
});
route('GET', '/api/avios/qatar-origins', ({ query }) =>
  qatarDestinationOrigins(query.get('to') ?? '', query.get('home') || undefined));
route('POST', '/api/avios/qatar-calculator', async ({ req, body }) => {
  sameOrigin(req);
  const input = await body();
  return fetchQatarCalculator(input?.from, input?.to);
});
route('GET', '/api/avios/quote', ({ query }) => {
  const from = query.get('from')?.trim(), to = query.get('to')?.trim();
  if (!from || !to) throw new HttpError(400, 'from and to required');
  const date = query.get('date') || undefined, returnDate = query.get('return') || undefined;
  if ((date && !DATE_RE.test(date)) || (returnDate && !DATE_RE.test(returnDate))) throw new HttpError(400, 'dates must be YYYY-MM-DD');
  const cabin = query.get('cabin') as Cabin | null;
  if (cabin && !CABINS.includes(cabin)) throw new HttpError(400, 'unknown cabin');
  const num = (k: string) => { const v = query.get(k); return v && Number.isFinite(Number(v)) ? Number(v) : undefined; };
  const flag = (k: string) => query.get(k) === '1' || query.get(k) === 'true';
  try {
    return aviosQuote({
      from, to, date, returnDate, cabin: cabin ?? undefined, roundTrip: flag('return_trip'), passengers: num('pax'), balance: num('balance'),
      companion: flag('companion'), upgrade: flag('upgrade'), partners: flag('partners'),
    });
  } catch (e) {
    throw new HttpError((e as { status?: number }).status ?? 500, (e as Error).message);
  }
});

route('GET', '/api/avios/map', ({ query }) => {
  const cabin = query.get('cabin') as Cabin | null;
  try {
    const exclude = (query.get('exclude') ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    return aviosMap({ from: query.get('from') ?? undefined, to: query.get('to') ?? undefined, cabin: cabin && ['economy', 'premium', 'business', 'first'].includes(cabin) ? cabin : undefined, exclude, qatarHubs: query.get('qatarHubs') === '1' });
  } catch (e) {
    throw new HttpError((e as { status?: number }).status ?? 500, (e as Error).message);
  }
});
route('GET', '/api/direct-routes', ({ query }) => directRoutes(query.get('from') ?? '', query.get('to') ?? ''));
route('POST', '/api/direct-routes/map', async ({ req, body }) => {
  sameOrigin(req);
  const input = await body();
  if (typeof input?.from !== 'string' || typeof input?.to !== 'string' || input.from.length + input.to.length > 50000) {
    throw new HttpError(400, 'Invalid places');
  }
  const from = resolveDirectMapEnd(input.from), to = resolveDirectMapEnd(input.to);
  return { ...directRoutesForAirports(from, to), from, to };
});
route('GET', '/api/route-connections', ({ query }) => routeConnections(query.get('from') ?? '', query.get('to') ?? ''));

// ------------------------------------------------------------------ live British Airways and Iberia (avios-cli)

route('POST', '/api/alaska/live', async ({ req, res, body }) => {
  sameOrigin(req);
  const input = await body();
  const controller = new AbortController();
  const cancel = () => { if (!res.writableEnded) controller.abort(); };
  res.once('close', cancel);
  try { return await searchAlaskaCalendar(input, controller.signal); }
  finally { res.off('close', cancel); }
});

route('GET', '/api/ba/status', () => baStatus());
route('GET', '/api/ba/live', ({ query }) => baLiveCalendar({
  origin: query.get('from') ?? '', destination: query.get('to') ?? '', month: query.get('month') ?? '',
  returnMonth: query.get('return') || undefined, refresh: query.get('refresh') === '1',
  programme: (query.get('programme') || 'ba').toLowerCase() as LiveProgramme,
}));
route('POST', '/api/ba/live/price-day', async ({ req, body }) => { sameOrigin(req); return baLiveDayPrice(await body()); });
route('GET', '/api/ba/accounts', () => aviosAccounts());
route('POST', '/api/ba/accounts/:programme/balance', ({ req, params }) => { sameOrigin(req); return aviosBalance(params.programme); });
route('GET', '/api/ba/profiles', () => browserProfiles());
route('GET', '/api/ba/login', () => loginJob());
// These open windows on this desktop or change saved logins: same-origin requests only.
route('POST', '/api/ba/login', async ({ req, body }) => { sameOrigin(req); return startLogin(((await body()) ?? {}) as LoginRequest); });
route('DELETE', '/api/ba/login', ({ req }) => { sameOrigin(req); return cancelLogin(); });
route('DELETE', '/api/ba/accounts/:programme', ({ req, params }) => { sameOrigin(req); return logout(params.programme); });

// ------------------------------------------------------------------ live seats.aero (MCP server, linked Pro account)

route('GET', '/api/seats/live/status', ({ query }) => seatsLiveStatus(query.get('check') === '1'));
route('POST', '/api/seats/live/search', async ({ req, body }) => { sameOrigin(req); return searchSeatsLive(await body()); });
route('POST', '/api/seats/deals', ({ req }) => { sameOrigin(req); return findDeals(); });
route('POST', '/api/seats/live/enrich', async ({ req, body }) => { sameOrigin(req); return enrichLiveSearch(await body()); });
route('POST', '/api/seats/live/plan', async ({ req, body }) => {
  sameOrigin(req);
  const input = await body();
  if (input && typeof input === 'object' && 'query' in input) {
    return planLiveEnrichment(input.query, { trackedOnly: input.trackedOnly, directoryBudget: input.directoryBudget });
  }
  return planLiveEnrichment(input);
});
route('POST', '/api/search/hubs', async ({ req, body }) => { sameOrigin(req); return searchHubAlternatives(await body()); });
route('POST', '/api/flights/schedule', async ({ req, body }) => { sameOrigin(req); return flightSchedule(await body()); });
route('POST', '/api/flights/cash', async ({ req, body }) => { sameOrigin(req); return searchCashFlights(await body()); });
route('POST', '/api/seats/connect', ({ req }) => { sameOrigin(req); return startConnect(req.socket.localPort ?? config.port); });
route('DELETE', '/api/seats/connect', ({ req }) => { sameOrigin(req); return disconnect(); });
// seats.aero redirects the browser here (a cross-site navigation), so the OAuth state is the CSRF check.
route('GET', '/api/seats/oauth/callback', async ({ res, query }) => {
  let ok = true, message = 'seats.aero is linked. Taking you back to AwardScout…';
  try { await finishConnect(query); } catch (e) { ok = false; message = (e as Error).message; noteError(e); }
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  res.writeHead(ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  res.end(`<!doctype html><meta charset="utf-8"><title>AwardScout · seats.aero</title>${ok ? '<meta http-equiv="refresh" content="1;url=/#/settings">' : ''}`
    + `<body style="font-family:system-ui;background:#0b1020;color:#e6e9f2;padding:3rem"><h1>${ok ? 'Connected' : 'Not connected'}</h1><p>${esc(message)}</p><p><a style="color:#8ab4ff" href="/#/settings">Back to AwardScout Settings</a></p></body>`);
  return STREAMING;
});

// ------------------------------------------------------------------ flights

route('POST', '/api/search', async ({ body }) => {
  const q = (await body()) as FlightQuery;
  if (!Array.isArray(q.origins) || !Array.isArray(q.destinations)) throw new HttpError(400, 'origins and destinations must be arrays');
  return searchFlights(q);
});
route('GET', '/api/trips/:id', async ({ params, query }) => flightDetails(params.id, {
  cabin: (query.get('cabin') as never) || undefined, includeFiltered: query.get('includeFiltered') !== 'false',
  mixedCabinPct: query.get('mixedCabinPct') ? Number(query.get('mixedCabinPct')) : undefined,
}));
route('POST', '/api/explore', async ({ body }) => {
  const q = (await body()) as ExploreQuery;
  if (!Array.isArray(q.sources) || !q.sources.length) throw new HttpError(400, 'Pick at least one program (bulk availability is per program).');
  if (q.sources.length > 6) throw new HttpError(400, 'Pick at most 6 programs per explore query to protect your API quota.');
  return explore(q);
});
route('GET', '/api/seats-alerts', async () => (await listAlerts()).data);
route('GET', '/api/price-history', ({ query }) => {
  const o = query.get('origin'), d = query.get('destination');
  if (!o || !d) throw new HttpError(400, 'origin and destination required');
  return routeHistory(o, d, (query.get('cabin') as never) || undefined);
});
route('GET', '/api/top-routes', ({ query }) => topRoutes(Number(query.get('limit') ?? 30)));

// ------------------------------------------------------------------ hotels

route('POST', '/api/hotels/search', async ({ body }) => {
  const q = (await body()) as HotelQuery;
  if (!q.location && !q.bbox) throw new HttpError(400, 'location or bbox required');
  return searchHotels(q);
});
route('GET', '/api/hotels/directory', ({ query }) => hotelDirectory(Object.fromEntries(query) as never));
route('GET', '/api/hotels/availability', ({ query }) => {
  const q = Object.fromEntries(query) as Record<string, string>;
  return hotelAvailability({ ...q, nights: q.nights ? Number(q.nights) : undefined, maxPoints: q.maxPoints ? Number(q.maxPoints) : undefined, take: q.take ? Number(q.take) : undefined, minCpp: q.minCpp ? Number(q.minCpp) : undefined });
});
route('GET', '/api/hotels/availability/:id', ({ params }) => hotelAvailabilityDetail(params.id));

// ------------------------------------------------------------------ watches & notifications

route('GET', '/api/watches', () => listWatches().map((w) => ({ ...w, description: describeSpec(w.spec) })));
route('POST', '/api/watches', async ({ body }) => {
  const b = (await body()) as { name?: string; spec: WatchSpec; intervalMinutes?: number; runNow?: boolean };
  if (!b.spec?.kind || !b.spec.query) throw new HttpError(400, 'spec required');
  const w = createWatch({ ...b, runNow: false });
  if (b.runNow !== false) await runWatch(w.id).catch(() => undefined);
  return getWatch(w.id);
});
route('GET', '/api/watches/:id', ({ params }) => getWatch(params.id) ?? (() => { throw new HttpError(404, 'Not found'); })());
route('PATCH', '/api/watches/:id', async ({ params, body }) => updateWatch(params.id, await body()) ?? (() => { throw new HttpError(404, 'Not found'); })());
route('DELETE', '/api/watches/:id', ({ params }) => ({ deleted: deleteWatch(params.id) }));
const liveWatchRuns = new Map<string, AbortController>();
route('POST', '/api/watches/:id/run', async ({ params, req, res, body }) => {
  const watch = getWatch(params.id);
  if (!watch) throw new HttpError(404, 'Not found');
  const input = await body() as { live?: unknown } | null;
  const wantLive = watch.spec.kind === 'flight' && (!!watch.spec.liveEnrichment || input?.live === true);
  if (!wantLive) {
    if (input?.live === true) throw new HttpError(400, 'Live checks are only available for flight watches.');
    return runWatch(params.id, { manual: true });
  }
  sameOrigin(req);
  if (liveWatchRuns.has(params.id)) throw new HttpError(409, 'A live check is already running for this watch.');
  const controller = new AbortController();
  liveWatchRuns.set(params.id, controller);
  const cancel = () => { if (!res.writableEnded) controller.abort(); };
  res.once('close', cancel);
  try {
    return await runWatch(params.id, { manual: true, live: {
      signal: controller.signal,
      onProgress: (progress) => broadcast('watch-live', { watchId: params.id, ...progress }),
    } });
  } finally {
    res.off('close', cancel);
    liveWatchRuns.delete(params.id);
  }
});
route('POST', '/api/watches/:id/live/stop', ({ params, req }) => {
  sameOrigin(req);
  const controller = liveWatchRuns.get(params.id);
  controller?.abort();
  return { stopping: !!controller };
});
route('GET', '/api/notifications', ({ query }) => ({ items: listNotifications(Number(query.get('limit') ?? 50)), unread: unreadCount() }));
route('POST', '/api/notifications/read', async ({ body }) => {
  const b = await body();
  markNotificationsRead(Array.isArray(b.ids) ? b.ids : undefined);
  return { unread: unreadCount() };
});
route('GET', '/api/events', ({ req, res }) => {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
  res.write(`event: hello\ndata: ${JSON.stringify({ unread: unreadCount(), quota: getQuota('seats') })}\n\n`);
  sseClients.add(res);
  const ping = setInterval(() => res.write(`event: quota\ndata: ${JSON.stringify({ seats: getQuota('seats'), rooms: getQuota('rooms') })}\n\n`), 25_000);
  req.on('close', () => { clearInterval(ping); sseClients.delete(res); });
  return STREAMING;
});

// ------------------------------------------------------------------ favorites & history

route('GET', '/api/favorites', () => (db.prepare('SELECT * FROM favorites ORDER BY created_at DESC').all() as { id: string; created_at: number; kind: string; data: string; note: string | null }[])
  .map((r) => ({ id: r.id, createdAt: r.created_at, kind: r.kind, data: parseJson(r.data, {}), note: r.note })));
route('POST', '/api/favorites', async ({ body }) => {
  const b = await body();
  if (!b.kind || !b.data) throw new HttpError(400, 'kind and data required');
  const id = b.id || uid();
  db.prepare('INSERT OR REPLACE INTO favorites (id, created_at, kind, data, note) VALUES (?, ?, ?, ?, ?)').run(id, Date.now(), String(b.kind), JSON.stringify(b.data), b.note ?? null);
  return { id };
});
route('DELETE', '/api/favorites/:id', ({ params }) => ({ deleted: Number(db.prepare('DELETE FROM favorites WHERE id = ?').run(params.id).changes) > 0 }));
route('GET', '/api/history', ({ query }) => (db.prepare('SELECT * FROM searches ORDER BY created_at DESC LIMIT ?').all(Math.min(Number(query.get('limit') ?? 100), 500)) as { id: number; created_at: number; kind: string; label: string; query: string; result_count: number; best: string | null }[])
  .map((r) => ({ id: r.id, createdAt: r.created_at, kind: r.kind, label: r.label, query: parseJson(r.query, {}), count: r.result_count, best: parseJson(r.best, null) })));
route('DELETE', '/api/history', () => ({ deleted: Number(db.prepare('DELETE FROM searches').run().changes) }));

// ------------------------------------------------------------------ settings

route('GET', '/api/settings', () => publicSettings());
route('GET', '/api/purchase-offers', () => getPurchaseOffers());
route('PUT', '/api/purchase-offers', async ({ req, body }) => { sameOrigin(req); return savePurchaseOffer(await body()); });
route('PUT', '/api/settings', async ({ body }) => publicSettings(updateSettings(await body())));
route('PATCH', '/api/wallet', async ({ req, body }) => {
  sameOrigin(req);
  const input: unknown = await body();
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'Invalid wallet update');
  const data = input as Record<string, unknown>;
  const keys = Object.keys(data);
  const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  const numbers = (record: Record<string, unknown>) => {
    const out: Record<string, number> = {};
    for (const [code, value] of Object.entries(record)) {
      if (typeof value !== 'number') throw new HttpError(400, 'Invalid programme balance');
      out[code] = value;
    }
    return out;
  };
  if (keys.length === 1 && typeof data.add === 'string') return publicSettings(updateWallet({ add: data.add }));
  if (keys.length === 1 && typeof data.remove === 'string') return publicSettings(updateWallet({ remove: data.remove }));
  if (isRecord(data.balances) && keys.every((k) => k === 'balances' || k === 'households')) {
    if (data.households !== undefined && !isRecord(data.households)) throw new HttpError(400, 'Invalid wallet update');
    return publicSettings(updateWallet({
      balances: numbers(data.balances), ...(data.households ? { households: numbers(data.households as Record<string, unknown>) } : {}),
    }));
  }
  throw new HttpError(400, 'Invalid wallet update');
});
route('POST', '/api/settings/test-llm', async ({ body }) => {
  const b = await body();
  const s = getSettings();
  const cfg = { ...s.llm, ...(b ?? {}) };
  if (!cfg.apiKey || String(cfg.apiKey).includes('…')) cfg.apiKey = s.llm.apiKey;
  return testLlm(cfg);
});

// ------------------------------------------------------------------ assistant

route('POST', '/api/chat', async ({ req, res, body }) => {
  const b = await body();
  const message = String(b.message ?? '').trim();
  if (!message) throw new HttpError(400, 'message required');
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableEnded) abort.abort(); });
  const write = (ev: AgentEvent | { type: 'conversation'; id: string }) => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(ev)}\n\n`); };
  const convId = String(b.conversationId || '') || uid();
  write({ type: 'conversation', id: convId });
  try {
    await chat({ conversationId: convId, message, engine: b.engine }, write, abort.signal);
  } catch (e) {
    write({ type: 'error', message: (e as Error).message });
    write({ type: 'done', engine: 'offline', state: {} });
  }
  res.end();
  broadcast('quota', { seats: getQuota('seats'), rooms: getQuota('rooms') });
  return STREAMING;
});
route('GET', '/api/conversations', () => listConversations());
route('GET', '/api/conversations/:id', ({ params }) => getConversation(params.id) ?? (() => { throw new HttpError(404, 'Not found'); })());
route('DELETE', '/api/conversations/:id', ({ params }) => ({ deleted: deleteConversation(params.id) }));
route('PATCH', '/api/conversations/:id', async ({ params, body }) => ({ ok: renameConversation(params.id, String((await body()).title ?? '')) }));
route('POST', '/api/parse', async ({ body }) => parseMessage(String((await body()).text ?? ''), { today: todayIso(), dateOrder: getSettings().dateOrder }));

// ------------------------------------------------------------------ static files

const STREAMING = Symbol('streaming');
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2',
};

async function serveStatic(pathname: string, res: ServerResponse) {
  const safe = normPath(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '');
  let file = join(config.webDist, safe);
  if (!file.startsWith(config.webDist)) { res.writeHead(403).end(); return; }
  let st = await stat(file).catch(() => null);
  if (!st || st.isDirectory()) { file = join(config.webDist, 'index.html'); st = await stat(file).catch(() => null); }
  if (!st) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><title>AwardScout</title><body style="font-family:system-ui;background:#0b1020;color:#e6e9f2;padding:3rem"><h1>AwardScout API is running</h1><p>The web UI is not built yet. Run <code>npm run build</code> (or <code>npm run dev</code> for development).</p></body>');
    return;
  }
  const ext = extname(file);
  res.writeHead(200, {
    'content-type': MIME[ext] ?? 'application/octet-stream',
    'cache-control': file.includes(`${join(config.webDist, 'assets')}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  res.end(await readFile(file));
}

// ------------------------------------------------------------------ server

const LOCAL_HOSTS = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d+)?$/i;

/** Refuse requests a foreign page made the browser send (CSRF): they come with a cross-site Fetch-Metadata or Origin. */
function sameOrigin(req: IncomingMessage) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') throw new HttpError(403, 'Cross-site request refused');
  const origin = req.headers.origin;
  if (origin === undefined) return;
  let host = '';
  try { host = new URL(origin).host; } catch { /* "null" or malformed */ }
  if (!host || host !== req.headers.host) throw new HttpError(403, 'Cross-site request refused');
}

export const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://local');
  // The server holds the API key: refuse foreign Host headers (DNS rebinding) unless explicitly exposed.
  if (config.host === '127.0.0.1' && req.headers.host && !LOCAL_HOSTS.test(req.headers.host)) {
    send(res, 403, { error: 'Forbidden host' });
    return;
  }
  if (!url.pathname.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { send(res, 405, { error: 'Method not allowed' }); return; }
    await serveStatic(url.pathname, res).catch((e) => send(res, 500, { error: (e as Error).message }));
    return;
  }
  const match = routes.find((r) => r.method === req.method && r.re.test(url.pathname));
  if (!match) { send(res, 404, { error: 'Not found' }); return; }
  const m = match.re.exec(url.pathname)!;
  const params = Object.fromEntries(match.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
  let bodyPromise: Promise<any> | null = null;
  const ctx: Ctx = { req, res, params, query: url.searchParams, body: () => (bodyPromise ??= readBody(req)) };
  try {
    const out = await match.handler(ctx);
    if (out === STREAMING) return;
    send(res, 200, out ?? null);
  } catch (e) {
    const err = e as Error & { status?: number; code?: string; body?: unknown; retryAfter?: number };
    const status = err instanceof HttpError || err instanceof ApiError ? err.status : err.status ?? 500;
    if (status >= 500) console.error(`[${req.method} ${url.pathname}]`, err);
    if (res.headersSent) { res.end(); return; }
    if (typeof err.retryAfter === 'number') res.setHeader('retry-after', String(err.retryAfter));
    send(res, status, { error: err.message, code: err.code, ...(typeof err.retryAfter === 'number' ? { retryAfter: err.retryAfter } : {}) });
  }
});

if (import.meta.main ?? process.argv[1]?.endsWith('index.ts')) {
  server.listen(config.port, config.host, () => {
    console.log(`✈️  AwardScout running at http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`);
    console.log(`   Assistant engine: ${chooseEngine()}${llmConfigured() ? ` (${getSettings().llm.provider} · ${getSettings().llm.model})` : ' (configure an LLM in Settings for the full AI agent)'}`);
  });
  startWatcher();
}
