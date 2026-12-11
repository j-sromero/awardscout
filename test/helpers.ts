import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const TODAY = '2026-11-26';

export function fixture<T = any>(name: string): T {
  return JSON.parse(readFileSync(resolve(import.meta.dirname, 'fixtures', name), 'utf8')) as T;
}

export interface FetchCall { url: string; init?: RequestInit; body?: any }
type Route = (url: URL, init: RequestInit | undefined, call: FetchCall) => Response | Promise<Response> | undefined;

/** Replace global fetch with a router; returns the recorded calls. Unmatched URLs fail the test loudly. */
export function mockFetch(...routes: Route[]): FetchCall[] {
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const call: FetchCall = { url: url.toString(), init, body: typeof init?.body === 'string' ? safeJson(init.body) : undefined };
    calls.push(call);
    for (const r of routes) {
      const res = await r(url, init, call);
      if (res) return res;
    }
    throw new Error(`Unmocked network call in tests: ${url}`);
  }) as typeof fetch;
  return calls;
}

function safeJson(s: string) { try { return JSON.parse(s); } catch { return s; } }

export function json(data: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'content-type': 'application/json', 'x-ratelimit-limit': '1000', 'x-ratelimit-remaining': '900', 'x-ratelimit-reset': '3600', ...headers },
  });
}

export function sse(events: unknown[], format: 'anthropic' | 'openai'): Response {
  const body = events.map((e) => (format === 'anthropic' ? `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n` : `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`)).join('');
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

/** seats.aero mock: /search answers with the MAD→TYO fixture filtered to the requested route/date window; /trips with the trip fixture. */
export function seatsRoute(): Route {
  const source = fixture<{ data: any[]; count: number; hasMore: boolean; cursor: number }>('search-mad-tyo.json');
  const search = { ...source, data: source.data.map((item) => ({ ...item, UpdatedAt: new Date().toISOString() })) };
  const trip = fixture('trip-mad-nrt.json');
  return (url) => {
    if (url.hostname !== 'seats.aero') return undefined;
    if (url.pathname.endsWith('/search')) {
      const o = (url.searchParams.get('origin_airport') ?? '').split(',');
      const d = (url.searchParams.get('destination_airport') ?? '').split(',');
      const s = url.searchParams.get('start_date') ?? '0000', e = url.searchParams.get('end_date') ?? '9999';
      const data = search.data.filter((a) => o.includes(a.Route.OriginAirport) && d.includes(a.Route.DestinationAirport) && a.Date >= s && a.Date <= e);
      return json({ data, count: data.length, hasMore: false, cursor: 1 });
    }
    if (url.pathname.includes('/trips/')) return json(trip);
    return undefined;
  };
}
