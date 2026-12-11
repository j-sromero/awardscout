import { db, parseJson } from './db.ts';
import { getSettings } from './settings.ts';
import { getQuota } from './seatsClient.ts';
import { filterRows, searchFlights, searchHotels, type FlightQuery, type HotelQuery, type FlightRow } from './search.ts';
import { uid, fmtMiles } from './util.ts';
import { programName, CABIN_LABEL } from './reference/programs.ts';
import { summarizeAirports } from './reference/places.ts';
import { queueAlertEmail, processEmailQueue } from './email.ts';
import { getPurchaseOffers } from './purchaseOffers.ts';
import { bestWatchImprovement, flightWatchCost, validateFlightWatchRules, watchTaxesKnown, type FlightWatchRules } from './watchRules.ts';
import { nonstopRow } from './nonstopRows.ts';
import { collectLiveRows, type LiveCollectOptions, type LiveCollectSummary } from './liveEnrichment.ts';

let liveCollector = collectLiveRows;
export function setWatchLiveCollector(value?: typeof collectLiveRows) { liveCollector = value ?? collectLiveRows; }

const liveIdentity = (row: FlightRow) => JSON.stringify([row.date, row.origin, row.destination, row.source, row.cabin]);

// Live rows replace older observations of the same award but keep their match key so later cached-only runs don't re-alert.
export function mergeWatchLiveRows(rows: FlightRow[], live: FlightRow[]): FlightRow[] {
  const merged = new Map(rows.map((row) => [liveIdentity(row), row]));
  for (const row of live) {
    const id = liveIdentity(row);
    const previous = merged.get(id);
    if (!previous) merged.set(id, row);
    else if (Date.parse(row.updatedAt) >= Date.parse(previous.updatedAt)) merged.set(id, { ...row, key: previous.key, availabilityId: previous.availabilityId });
  }
  return [...merged.values()];
}

export type WatchSpec =
  | { kind: 'flight'; query: FlightQuery; label?: string; rules?: FlightWatchRules; liveEnrichment?: boolean }
  | { kind: 'hotel'; query: HotelQuery; label?: string };

function specConditionsKey(spec: WatchSpec): string {
  if (spec.kind !== 'flight') return JSON.stringify(spec);
  const { liveEnrichment: _live, ...rest } = spec;
  return JSON.stringify(rest);
}

export interface WatchBest { miles: number; cabin?: string; source?: string; date?: string; origin?: string; destination?: string; taxesUsd?: number; name?: string; totalUsd?: number; nonstopAtFare?: boolean }
export interface WatchMatch { key: string; title: string; miles: number; date: string; source: string; cabin?: string; route?: string; seats?: number; taxesUsd?: number; url?: string; totalUsd?: number; existingAvios?: number; unknownSeats?: boolean; unknownCost?: boolean; nonstopAtFare?: boolean }
export interface WatchLiveSummary extends LiveCollectSummary { betterFlights: number }

export interface Watch {
  id: string; name: string; spec: WatchSpec; intervalMinutes: number; active: boolean; createdAt: number;
  lastRunAt: number | null; nextRunAt: number | null; lastError: string | null; matchCount: number; best: WatchBest | null;
  lastMatches: WatchMatch[]; lastLive?: WatchLiveSummary;
}

export interface Notification { id: number; createdAt: number; watchId: string | null; title: string; body: string; data: unknown; read: boolean }

interface WatchRow {
  id: string; name: string; query: string; interval_minutes: number; active: number; created_at: number; last_run_at: number | null;
  next_run_at: number | null; last_result: string | null; last_error: string | null; match_count: number; best: string | null;
}

const listeners = new Set<(n: Notification) => void>();
export function onNotification(fn: (n: Notification) => void) { listeners.add(fn); return () => listeners.delete(fn); }

function toWatch(r: WatchRow): Watch {
  const last = parseJson<{ matches?: WatchMatch[]; live?: WatchLiveSummary }>(r.last_result, {});
  return {
    id: r.id, name: r.name, spec: parseJson<WatchSpec>(r.query, { kind: 'flight', query: { origins: [], destinations: [] } }), intervalMinutes: r.interval_minutes,
    active: !!r.active, createdAt: r.created_at, lastRunAt: r.last_run_at, nextRunAt: r.next_run_at, lastError: r.last_error,
    matchCount: r.match_count ?? 0, best: parseJson<WatchBest | null>(r.best, null), lastMatches: last.matches ?? [],
    ...(last.live ? { lastLive: last.live } : {}),
  };
}

export function describeSpec(spec: WatchSpec): string {
  if (spec.kind === 'hotel') return `${spec.query.location ?? 'Hotels'}${spec.query.sources?.length ? ` · ${spec.query.sources.join('/')}` : ''}${spec.query.maxPoints ? ` · ≤ ${fmtMiles(spec.query.maxPoints)}` : ''}`;
  const q = spec.query;
  const parts = [`${summarizeAirports(q.origins).label} → ${summarizeAirports(q.destinations).label}`];
  if (q.cabins?.length) parts.push(q.cabins.map((c) => CABIN_LABEL[c]).join('/'));
  if (q.startDate) parts.push(q.endDate && q.endDate !== q.startDate ? `${q.startDate} – ${q.endDate}` : q.startDate);
  if (q.maxMiles) parts.push(`≤ ${fmtMiles(q.maxMiles)}`);
  if (q.directOnly) parts.push('nonstop');
  if (q.sources?.length) parts.push(q.sources.map(programName).join('/'));
  if (q.minSeats && q.minSeats > 1) parts.push(`${q.minSeats} seats`);
  if (spec.rules?.maxPurchaseUsd) parts.push(`≤ $${spec.rules.maxPurchaseUsd} estimated`);
  if (spec.rules?.notifyMode === 'best') parts.push('best cost improves');
  return parts.join(' · ');
}

export function listWatches(): Watch[] {
  return (db.prepare('SELECT * FROM watches ORDER BY created_at DESC').all() as unknown as WatchRow[]).map(toWatch);
}

export function getWatch(id: string): Watch | null {
  const r = db.prepare('SELECT * FROM watches WHERE id = ?').get(id) as unknown as WatchRow | undefined;
  return r ? toWatch(r) : null;
}

export function createWatch(input: { name?: string; spec: WatchSpec; intervalMinutes?: number; runNow?: boolean }): Watch {
  if (input.spec.kind === 'flight') validateFlightWatchRules(input.spec.rules);
  const id = uid();
  const interval = Math.max(30, Math.round(input.intervalMinutes ?? getSettings().defaultWatchIntervalMinutes));
  const name = input.name?.trim() || input.spec.label || describeSpec(input.spec);
  const now = Date.now();
  db.prepare('INSERT INTO watches (id, name, query, interval_minutes, active, created_at, next_run_at, match_count) VALUES (?, ?, ?, ?, 1, ?, ?, 0)')
    .run(id, name, JSON.stringify(input.spec), interval, now, input.runNow === false ? now + interval * 60_000 : now);
  return getWatch(id)!;
}

export function updateWatch(id: string, patch: { name?: string; spec?: WatchSpec; intervalMinutes?: number; active?: boolean }): Watch | null {
  const w = getWatch(id);
  if (!w) return null;
  if (patch.spec?.kind === 'flight') validateFlightWatchRules(patch.spec.rules);
  const interval = patch.intervalMinutes ? Math.max(30, Math.round(patch.intervalMinutes)) : w.intervalMinutes;
  const active = patch.active ?? w.active;
  db.prepare('UPDATE watches SET name = ?, query = ?, interval_minutes = ?, active = ?, next_run_at = ? WHERE id = ?').run(
    patch.name ?? w.name, JSON.stringify(patch.spec ?? w.spec), interval, active ? 1 : 0,
    active && !w.active ? Date.now() : w.nextRunAt ?? Date.now(), id,
  );
  if (patch.spec && specConditionsKey(patch.spec) !== specConditionsKey(w.spec)) {
    db.prepare('UPDATE watches SET last_run_at = NULL, last_result = NULL, match_count = 0, best = NULL, last_error = NULL WHERE id = ?').run(id);
  }
  return getWatch(id);
}

export function deleteWatch(id: string): boolean {
  db.prepare('DELETE FROM email_deliveries WHERE notification_id IN (SELECT id FROM notifications WHERE watch_id = ?)').run(id);
  db.prepare('DELETE FROM notifications WHERE watch_id = ?').run(id);
  return Number(db.prepare('DELETE FROM watches WHERE id = ?').run(id).changes) > 0;
}

export function nonstopAtWatchFare(r: FlightRow, minSeats?: number): boolean {
  const direct = r.nonstop;
  if (!r.direct || !direct || direct.miles !== r.miles || direct.taxes !== r.taxes
    || direct.taxesCurrency !== r.taxesCurrency
    || (minSeats !== undefined && minSeats > 1 && (!direct.seatsKnown || direct.seats < minSeats))) return false;
  return !r.trips?.length || r.trips.some((trip) => trip.stops === 0 && trip.miles === r.miles
    && trip.taxes === r.taxes && trip.taxesCurrency === r.taxesCurrency);
}

function flightMatch(r: FlightRow, minSeats?: number): WatchMatch {
  return {
    key: `${r.availabilityId}|${r.cabin}`, title: `${r.origin}→${r.destination} ${CABIN_LABEL[r.cabin]} ${r.date}`, miles: r.miles, date: r.date,
    source: r.source, cabin: r.cabin, route: `${r.origin}-${r.destination}`, seats: r.seatsKnown ? r.seats : undefined, taxesUsd: watchTaxesKnown(r) ? r.taxesUsd : undefined,
    ...(nonstopAtWatchFare(r, minSeats) ? { nonstopAtFare: true } : {}),
  };
}

function nonstopWatchRow(row: FlightRow, query: FlightQuery, start: string, end: string): FlightRow | undefined {
  const direct = nonstopRow(row);
  if (!direct || (direct.miles === row.miles && direct.taxes === row.taxes
    && direct.taxesCurrency === row.taxesCurrency)) return undefined;
  if (row.trips?.length && !direct.trips?.some((trip) => trip.miles === direct.miles
    && trip.taxes === direct.taxes && trip.taxesCurrency === direct.taxesCurrency)) return undefined;
  return filterRows([direct], { ...query, directOnly: true }, start, end)[0];
}

export async function runWatch(id: string, opts: { manual?: boolean; live?: LiveCollectOptions } = {}): Promise<{ watch: Watch; newMatches: WatchMatch[]; skipped?: string; live?: WatchLiveSummary; liveError?: string }> {
  const w = getWatch(id);
  if (!w) throw Object.assign(new Error('Watch not found'), { status: 404 });
  const settings = getSettings();
  const now = Date.now();
  const service = w.spec.kind === 'hotel' ? 'rooms' : 'seats';
  const q = getQuota(service);
  if (!opts.manual && q.remaining !== null && q.remaining < settings.watchQuotaReserve) {
    const msg = `Skipped to preserve API quota (${q.remaining} calls left, reserve is ${settings.watchQuotaReserve}).`;
    db.prepare('UPDATE watches SET last_error = ?, next_run_at = ? WHERE id = ?').run(msg, now + Math.min(w.intervalMinutes, 120) * 60_000, id);
    return { watch: getWatch(id)!, newMatches: [], skipped: msg };
  }
  let live: WatchLiveSummary | undefined, liveError: string | undefined;
  try {
    let matches: WatchMatch[] = [];
    if (w.spec.kind === 'flight') {
      const res = await searchFlights({ ...w.spec.query, roundTrip: null, force: true, limit: w.spec.rules ? Number.MAX_SAFE_INTEGER : 200, noHistory: true });
      const { rules, query } = w.spec;
      let rows = res.rows;
      let liveRows: FlightRow[] = [];
      if (w.spec.liveEnrichment || opts.live) {
        try {
          const collected = await liveCollector({ ...query, roundTrip: null, startDate: res.resolved.startDate, endDate: res.resolved.endDate }, opts.live ?? {});
          live = { ...collected.summary, betterFlights: 0 };
          liveRows = collected.rows;
          rows = mergeWatchLiveRows(rows, collected.rows);
        } catch (e) { liveError = e instanceof Error ? e.message : String(e); }
      }
      const toMatches = (input: FlightRow[]): WatchMatch[] => {
        const candidates = input.flatMap((row) => {
          const direct = query.directOnly ? undefined : nonstopWatchRow(row, query, res.resolved.startDate, res.resolved.endDate);
          return [{ row, separate: false }, ...(direct ? [{ row: direct, separate: true }] : [])];
        });
        if (rules) {
          const offers = getPurchaseOffers();
          return candidates.map(({ row, separate }) => ({ ...flightMatch(row, query.minSeats),
            ...(separate ? { key: `${row.availabilityId}|${row.cabin}|nonstop`, nonstopAtFare: true } : {}),
            ...flightWatchCost(row, query.minSeats, offers) }))
            .filter((match) => rules.maxPurchaseUsd === undefined || match.totalUsd === undefined || match.totalUsd <= rules.maxPurchaseUsd);
        } else return candidates.map(({ row, separate }) => ({ ...flightMatch(row, query.minSeats),
          ...(separate ? { key: `${row.availabilityId}|${row.cabin}|nonstop`, nonstopAtFare: true } : {}) }));
      };
      matches = toMatches(rows);
      if (live) {
        const cached = new Map(toMatches(res.rows).map((match) => [match.key, match]));
        const liveIdentities = new Set(liveRows.map(liveIdentity));
        const liveKeys = new Set(toMatches(rows.filter((row) => liveIdentities.has(liveIdentity(row)))).map((match) => match.key));
        live.betterFlights = matches.filter((match) => {
          if (!liveKeys.has(match.key)) return false;
          const previous = cached.get(match.key);
          if (!previous) return true;
          return rules?.notifyMode === 'best'
            ? match.totalUsd !== undefined && previous.totalUsd !== undefined && match.totalUsd < previous.totalUsd
            : match.miles < previous.miles;
        }).length;
      }
    } else {
      const hq = w.spec.query;
      const res = await searchHotels({ ...hq, force: true, noHistory: true });
      matches = res.results
        .filter((h) => (h.standardPoints || h.suitePoints) && (!hq.maxPoints || (h.standardPoints || h.suitePoints) <= hq.maxPoints))
        .map((h) => ({ key: `${h.hotel.id}|${h.standardDate || h.suiteDate}`, title: h.hotel.name, miles: h.standardPoints || h.suitePoints, date: h.standardDate || h.suiteDate, source: h.hotel.source, url: h.hotel.url }));
    }
    const bestMode = w.spec.kind === 'flight' && w.spec.rules?.notifyMode === 'best';
    const current = getWatch(id);
    if (!current || specConditionsKey(current.spec) !== specConditionsKey(w.spec)) {
      if (!current) throw Object.assign(new Error('Watch was deleted while the check was running.'), { status: 404 });
      return { watch: current, newMatches: [], skipped: 'Watch conditions changed during the check; discarded outdated results.' };
    }
    matches.sort(bestMode ? (a, b) => (a.totalUsd ?? Infinity) - (b.totalUsd ?? Infinity) || a.miles - b.miles : (a, b) => a.miles - b.miles);
    const prev = new Map(w.lastMatches.map((m) => [m.key, m]));
    const fresh = w.lastRunAt === null
      ? []
      : bestMode ? bestWatchImprovement(matches, w.lastMatches)
        : matches.filter((m) => !prev.has(m.key) || m.miles < prev.get(m.key)!.miles);
    const best = matches[0];
    const liveNote = liveError
      ? `Live check failed: ${liveError}`
      : live?.notice === 'tooMany'
        ? `Live check skipped: ${live.planned} checks exceed the ${live.limit} limit.`
        : null;
    db.prepare('UPDATE watches SET last_run_at = ?, next_run_at = ?, last_result = ?, last_error = ?, match_count = ?, best = ? WHERE id = ?').run(
      now, now + current.intervalMinutes * 60_000, JSON.stringify({ matches: w.spec.kind === 'flight' && w.spec.rules ? matches : matches.slice(0, 300), ...(live ? { live } : {}) }), liveNote, matches.length,
      best ? JSON.stringify({ miles: best.miles, cabin: best.cabin, source: best.source, date: best.date, name: best.title, taxesUsd: best.taxesUsd, totalUsd: best.totalUsd,
        nonstopAtFare: best.nonstopAtFare } satisfies WatchBest) : null, id,
    );
    if (fresh.length) notify(w, fresh);
    else if (!bestMode && w.lastRunAt === null && matches.length) notify(w, matches, true);
    return { watch: getWatch(id)!, newMatches: fresh, ...(live ? { live } : {}), ...(liveError ? { liveError } : {}) };
  } catch (err) {
    const msg = (err as Error).message;
    const current = getWatch(id);
    if (current && specConditionsKey(current.spec) === specConditionsKey(w.spec)) {
      db.prepare('UPDATE watches SET next_run_at = ?, last_error = ? WHERE id = ?').run(now + Math.min(current.intervalMinutes, 60) * 60_000, msg, id);
    }
    throw err;
  }
}

function notify(w: Watch, matches: WatchMatch[], initial = false) {
  const top = matches.slice(0, 5);
  const b = top[0];
  const bestMode = w.spec.kind === 'flight' && w.spec.rules?.notifyMode === 'best';
  const title = bestMode ? `${w.name}: best estimated cost improved`
    : initial
    ? `${w.name}: ${matches.length} award${matches.length === 1 ? '' : 's'} available now`
    : `${w.name}: ${matches.length} new award${matches.length === 1 ? '' : 's'}`;
  const body = `${b.title} · ${fmtMiles(b.miles)} ${programName(b.source)}${b.totalUsd !== undefined ? ` · estimated $${b.totalUsd.toFixed(2)}` : ''}${b.unknownSeats ? ' · seat count unknown' : ''}${b.unknownCost ? ' · estimated cost unknown' : ''}${matches.length > 1 ? ` (+${matches.length - 1} more)` : ''}`;
  const r = db.prepare('INSERT INTO notifications (created_at, watch_id, title, body, data, read) VALUES (?, ?, ?, ?, ?, 0)')
    .run(Date.now(), w.id, title, body, JSON.stringify({ matches: top, initial }));
  const n: Notification = { id: Number(r.lastInsertRowid), createdAt: Date.now(), watchId: w.id, title, body, data: { matches: top, initial }, read: false };
  queueAlertEmail(n.id);
  for (const fn of listeners) { try { fn(n); } catch { /* listener errors are ignored */ } }
}

export function listNotifications(limit = 50): Notification[] {
  return (db.prepare('SELECT * FROM notifications ORDER BY id DESC LIMIT ?').all(limit) as { id: number; created_at: number; watch_id: string | null; title: string; body: string; data: string; read: number }[])
    .map((r) => ({ id: r.id, createdAt: r.created_at, watchId: r.watch_id, title: r.title, body: r.body, data: parseJson(r.data, null), read: !!r.read }));
}

export function markNotificationsRead(ids?: number[]) {
  if (ids?.length) for (const id of ids) db.prepare('UPDATE notifications SET read = 1 WHERE id = ?').run(id);
  else db.prepare('UPDATE notifications SET read = 1').run();
}

export function unreadCount(): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE read = 0').get() as { n: number }).n;
}

let timer: NodeJS.Timeout | null = null;
let running = false;

export function startWatcher(tickMs = 60_000) {
  if (timer) return;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const due = db.prepare('SELECT id FROM watches WHERE active = 1 AND (next_run_at IS NULL OR next_run_at <= ?) ORDER BY next_run_at LIMIT 5').all(Date.now()) as { id: string }[];
      for (const { id } of due) {
        try { await runWatch(id); } catch (e) { console.warn(`[watcher] ${id}: ${(e as Error).message}`); }
      }
      await processEmailQueue();
    } finally {
      running = false;
    }
  };
  timer = setInterval(tick, tickMs);
  timer.unref();
  setTimeout(tick, 5_000).unref();
}

export function stopWatcher() {
  if (timer) clearInterval(timer);
  timer = null;
}
