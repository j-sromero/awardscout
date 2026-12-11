import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { del, get, patch, post, put } from './api.ts';
import { setMeta } from './format.ts';
import { detectLang, translate, type I18nKey, type Lang } from './i18n.ts';
import type { Meta, Notification, PublicSettings, QuotaState, Settings } from './types.ts';
import type { WalletChange } from '../../../server/settings.ts';

export interface Toast { id: number; kind: 'info' | 'success' | 'error'; text: string; action?: { label: string; run: () => void } }
export interface Route { path: string[]; params: URLSearchParams; raw: string }

interface Store {
  meta: Meta | null;
  settings: PublicSettings | null;
  lang: Lang;
  t: (key: I18nKey, vars?: Record<string, string | number>) => string;
  quota: { seats: QuotaState | null; rooms: QuotaState | null };
  unread: number;
  notifications: Notification[];
  loadNotifications: () => Promise<void>;
  markRead: (ids?: number[]) => Promise<void>;
  toasts: Toast[];
  toast: (text: string, kind?: Toast['kind'], action?: Toast['action']) => void;
  dismissToast: (id: number) => void;
  route: Route;
  navigate: (hash: string, replace?: boolean) => void;
  saveSettings: (patch: Partial<Settings> & { llm?: Partial<Settings['llm']> }) => Promise<PublicSettings>;
  updateWallet: (change: WalletChange) => Promise<PublicSettings>;
  refreshMeta: () => Promise<void>;
  refreshQuota: () => Promise<void>;
  pendingAsk: string | null;
  ask: (text: string) => void;
  consumeAsk: () => string | null;
  bump: number; // incremented when server-side lists (watches, favorites) change
  invalidate: () => void;
}

const Ctx = createContext<Store | null>(null);

function parseRoute(): Route {
  const raw = location.hash.replace(/^#\/?/, '');
  const [p, qs] = raw.split('?');
  return { path: p ? p.split('/').filter(Boolean).map(decodeURIComponent) : [], params: new URLSearchParams(qs ?? ''), raw };
}

let toastSeq = 0;

export function StoreProvider({ children }: { children: ReactNode }) {
  const [meta, setMetaState] = useState<Meta | null>(null);
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [quota, setQuota] = useState<Store['quota']>({ seats: null, rooms: null });
  const [unread, setUnread] = useState(0);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [route, setRoute] = useState<Route>(parseRoute);
  const [pendingAsk, setPendingAsk] = useState<string | null>(null);
  const [bump, setBump] = useState(0);
  const pendingRef = useRef<string | null>(null);

  const lang = detectLang(settings?.language);
  const t = useCallback((key: I18nKey, vars?: Record<string, string | number>) => translate(lang, key, vars), [lang]);

  const dismissToast = useCallback((id: number) => setToasts((ts) => ts.filter((x) => x.id !== id)), []);
  const toast = useCallback((text: string, kind: Toast['kind'] = 'info', action?: Toast['action']) => {
    const id = ++toastSeq;
    setToasts((ts) => [...ts.slice(-4), { id, kind, text, action }]);
    setTimeout(() => dismissToast(id), kind === 'error' ? 8000 : 4500);
  }, [dismissToast]);

  const refreshMeta = useCallback(async () => {
    const m = await get<Meta>('/meta');
    setMeta(m);
    setMetaState(m);
    setQuota((q) => ({ ...q, seats: m.quota.seats, rooms: m.quota.rooms }));
    setUnread(m.unread);
  }, []);
  const refreshQuota = useCallback(async () => {
    const q = await get<{ seats: QuotaState; rooms: QuotaState }>('/quota');
    setQuota({ seats: q.seats, rooms: q.rooms });
  }, []);

  useEffect(() => {
    refreshMeta().catch((e) => toast(t('common.serverDown', { err: (e as Error).message }), 'error'));
    get<PublicSettings>('/settings').then(setSettings).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshMeta, toast]);

  useEffect(() => {
    const onHash = () => setRoute(parseRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = settings?.theme ?? 'dark';
    document.documentElement.lang = lang;
  }, [settings?.theme, lang]);

  // Live notifications + quota from the server.
  useEffect(() => {
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      es = new EventSource('/api/events');
      es.addEventListener('hello', (e) => setUnread(JSON.parse((e as MessageEvent).data).unread ?? 0));
      es.addEventListener('quota', (e) => {
        const d = JSON.parse((e as MessageEvent).data);
        setQuota({ seats: d.seats, rooms: d.rooms });
      });
      es.addEventListener('notification', (e) => {
        const d = JSON.parse((e as MessageEvent).data) as { notification: Notification; unread: number };
        setUnread(d.unread);
        setNotifications((ns) => [d.notification, ...ns.filter((n) => n.id !== d.notification.id)].slice(0, 100));
        setBump((b) => b + 1);
        toast(`🔔 ${d.notification.title}`, 'success', { label: 'View', run: () => { location.hash = '#/watches'; } });
        if (document.hidden && 'Notification' in window && window.Notification.permission === 'granted') {
          new window.Notification(d.notification.title, { body: d.notification.body, icon: '/favicon.svg' });
        }
      });
      es.onerror = () => {
        es?.close();
        retry = setTimeout(connect, 5000);
      };
    };
    connect();
    return () => { es?.close(); clearTimeout(retry); };
  }, [toast]);

  const loadNotifications = useCallback(async () => {
    const r = await get<{ items: Notification[]; unread: number }>('/notifications?limit=100');
    setNotifications(r.items);
    setUnread(r.unread);
  }, []);
  const markRead = useCallback(async (ids?: number[]) => {
    const r = await post<{ unread: number }>('/notifications/read', ids ? { ids } : {});
    setUnread(r.unread);
    setNotifications((ns) => ns.map((n) => (!ids || ids.includes(n.id) ? { ...n, read: true } : n)));
  }, []);

  const navigate = useCallback((hash: string, replace = false) => {
    const h = hash.startsWith('#') ? hash : `#${hash.startsWith('/') ? '' : '/'}${hash}`;
    if (replace) {
      history.replaceState(null, '', h);
      setRoute(parseRoute());
    } else {
      location.hash = h;
    }
  }, []);

  const saveSettings = useCallback(async (patch: Partial<Settings> & { llm?: Partial<Settings['llm']> }) => {
    const s = await put<PublicSettings>('/settings', patch);
    setSettings(s);
    setMetaState((m) => (m ? { ...m, llmReady: s.llmReady } : m));
    return s;
  }, []);
  const updateWallet = useCallback(async (change: WalletChange) => {
    const s = await patch<PublicSettings>('/wallet', change);
    setSettings(s);
    return s;
  }, []);

  const ask = useCallback((text: string) => {
    pendingRef.current = text;
    setPendingAsk(text);
    if (route.path[0] && route.path[0] !== 'chat') location.hash = '#/';
  }, [route.path]);
  const consumeAsk = useCallback(() => {
    const v = pendingRef.current;
    pendingRef.current = null;
    setPendingAsk(null);
    return v;
  }, []);

  const invalidate = useCallback(() => setBump((b) => b + 1), []);

  const value = useMemo<Store>(() => ({
    meta, settings, lang, t, quota, unread, notifications, loadNotifications, markRead, toasts, toast, dismissToast, route, navigate,
    saveSettings, updateWallet, refreshMeta, refreshQuota, pendingAsk, ask, consumeAsk, bump, invalidate,
  }), [meta, settings, lang, t, quota, unread, notifications, loadNotifications, markRead, toasts, toast, dismissToast, route, navigate, saveSettings, updateWallet, refreshMeta, refreshQuota, pendingAsk, ask, consumeAsk, bump, invalidate]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore outside provider');
  return s;
}

/** Saved-item ids for star toggles; refreshes whenever lists are invalidated so every view stays in sync. */
export function useFavorites() {
  const { bump, invalidate } = useStore();
  const [ids, setIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    let alive = true;
    get<{ id: string }[]>('/favorites').then((l) => { if (alive) setIds(new Set(l.map((f) => f.id))); }).catch(() => undefined);
    return () => { alive = false; };
  }, [bump]);
  const toggle = useCallback(async (id: string, kind: string, data: unknown): Promise<boolean> => {
    const was = ids.has(id);
    setIds((s) => { const n = new Set(s); if (was) n.delete(id); else n.add(id); return n; });
    try {
      if (was) await del(`/favorites/${encodeURIComponent(id)}`);
      else await post('/favorites', { id, kind, data });
    } finally { invalidate(); }
    return !was;
  }, [ids, invalidate]);
  return { has: (id: string) => ids.has(id), toggle };
}

// ---------------------------------------------------------------- airports registry (for maps)

export interface AirportLite { iata: string; name: string; city: string; country: string; countryName: string; continent: string; lat: number; lon: number; rank: number; metro?: string }
let airportsPromise: Promise<Map<string, AirportLite>> | null = null;
let airportsCache: Map<string, AirportLite> | null = null;

export function loadAirports(): Promise<Map<string, AirportLite>> {
  airportsPromise ??= get<{ airports: unknown[][] }>('/airports/all?v=2').then((r) => {
    const m = new Map<string, AirportLite>();
    for (const a of r.airports) {
      m.set(a[0] as string, { iata: a[0] as string, name: a[1] as string, city: a[2] as string, country: a[3] as string, countryName: a[4] as string, continent: a[5] as string, lat: a[6] as number, lon: a[7] as number, rank: a[8] as number, metro: (a[9] as string | null) ?? undefined });
    }
    airportsCache = m;
    return m;
  });
  return airportsPromise;
}
export const airportCity = (code: string) => airportsCache?.get(code)?.city ?? code;

export function useAirports(): Map<string, AirportLite> | null {
  const [m, setM] = useState<Map<string, AirportLite> | null>(airportsCache);
  useEffect(() => {
    if (!m) loadAirports().then(setM).catch(() => undefined);
  }, [m]);
  return m;
}

// ---------------------------------------------------------------- small shared hooks

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | undefined; error: Error | null; loading: boolean; reload: () => void } {
  const [state, setState] = useState<{ data: T | undefined; error: Error | null; loading: boolean }>({ data: undefined, error: null, loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn().then((data) => alive && setState({ data, error: null, loading: false }), (error) => alive && setState((s) => ({ ...s, error, loading: false })));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { ...state, reload: () => setN((x) => x + 1) };
}

export function useLocalStorage<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const s = localStorage.getItem(key);
      return s ? (JSON.parse(s) as T) : initial;
    } catch {
      return initial;
    }
  });
  const set = useCallback((x: T) => {
    setV(x);
    try { localStorage.setItem(key, JSON.stringify(x)); } catch { /* quota */ }
  }, [key]);
  return [v, set];
}
