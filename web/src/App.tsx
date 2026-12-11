import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Sparkles, Plane, Compass, BedDouble, Eye, Star, Wallet, LineChart, Calculator, Settings as SettingsIcon, Bell, Sun, Moon, Gauge, Command, Menu, X, Bot, CornerDownLeft, CheckCheck,
} from 'lucide-react';
import { useStore } from './lib/store.tsx';
import { get } from './lib/api.ts';
import type { Place } from './lib/types.ts';
import type { PlaceToken } from './components/AirportInput.tsx';
import { relTime, cls, fmtInt } from './lib/format.ts';
import type { I18nKey } from './lib/i18n.ts';
import { Toasts } from './components/ui.tsx';
import { BaLiveHost } from './components/BaLive.tsx';
import { AlaskaLiveHost } from './components/AlaskaLive.tsx';
import { QuotaBars } from './components/WatchCard.tsx';
import { quotaUsage } from '../../server/quotaUsage.ts';
import { AssistantPage } from './pages/Assistant.tsx';
import { SearchPage } from './pages/Search.tsx';
import { ExplorePage } from './pages/Explore.tsx';
import { HotelsPage } from './pages/Hotels.tsx';
import { WatchesPage } from './pages/Watches.tsx';
import { SavedPage } from './pages/Saved.tsx';
import { ProgramsPage } from './pages/Programs.tsx';
import { InsightsPage } from './pages/Insights.tsx';
import { AviosPage } from './pages/Avios.tsx';
import { SettingsPage } from './pages/Settings.tsx';

interface NavItem { path: string; key: I18nKey; icon: ReactNode; section: 'find' | 'track' | 'know'; page: () => ReactNode; kbd?: string }

const NAV: NavItem[] = [
  { path: '', key: 'nav.assistant', icon: <Sparkles size={18} />, section: 'find', page: () => <AssistantPage />, kbd: '1' },
  { path: 'search', key: 'nav.search', icon: <Plane size={18} />, section: 'find', page: () => <SearchPage />, kbd: '2' },
  { path: 'explore', key: 'nav.explore', icon: <Compass size={18} />, section: 'find', page: () => <ExplorePage />, kbd: '3' },
  { path: 'hotels', key: 'nav.hotels', icon: <BedDouble size={18} />, section: 'find', page: () => <HotelsPage />, kbd: '4' },
  { path: 'watches', key: 'nav.watches', icon: <Eye size={18} />, section: 'track', page: () => <WatchesPage />, kbd: '5' },
  { path: 'saved', key: 'nav.saved', icon: <Star size={18} />, section: 'track', page: () => <SavedPage />, kbd: '6' },
  { path: 'programs', key: 'nav.programs', icon: <Wallet size={18} />, section: 'know', page: () => <ProgramsPage />, kbd: '7' },
  { path: 'avios', key: 'nav.avios', icon: <Calculator size={18} />, section: 'know', page: () => <AviosPage />, kbd: '0' },
  { path: 'insights', key: 'nav.insights', icon: <LineChart size={18} />, section: 'know', page: () => <InsightsPage />, kbd: '8' },
  { path: 'settings', key: 'nav.settings', icon: <SettingsIcon size={18} />, section: 'know', page: () => <SettingsPage />, kbd: '9' },
];

const isTyping = (e: KeyboardEvent) => {
  const el = e.target as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};

export function App() {
  const { t, route, navigate, meta } = useStore();
  const [palette, setPalette] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const top = route.path[0] ?? '';
  const current = NAV.find((n) => n.path === (top === 'chat' ? '' : top)) ?? NAV[0];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p); return; }
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'g') { (window as unknown as { __g?: number }).__g = Date.now(); return; }
      const g = (window as unknown as { __g?: number }).__g ?? 0;
      if (Date.now() - g < 900) {
        const n = NAV.find((x) => x.kbd === e.key);
        if (n) { navigate(`/${n.path}`); (window as unknown as { __g?: number }).__g = 0; }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);

  useEffect(() => { setNavOpen(false); }, [route.raw]);
  useEffect(() => { document.title = `${t(current.key)} · ${meta?.name ?? 'AwardScout'}`; }, [current, t, meta?.name]);

  return (
    <div className={cls('app', navOpen && 'nav-open')}>
      <aside className="sidebar">
        <a className="brand" href="#/">
          <img src="/favicon.svg" alt="" width={28} height={28} />
          <span>Award<b>Scout</b></span>
        </a>
        <button className="palette-btn" onClick={() => setPalette(true)}>
          <Command size={14} /><span>{t('header.palette')}</span><kbd>⌘K</kbd>
        </button>
        <nav>
          {(['find', 'track', 'know'] as const).map((sec) => (
            <div key={sec} className="nav-section">
              <div className="nav-title">{t(`nav.section.${sec}`)}</div>
              {NAV.filter((n) => n.section === sec).map((n) => (
                <a key={n.path} href={`#/${n.path}`} className={cls('nav-item', n === current && 'active')}>
                  {n.icon}<span>{t(n.key)}</span>{n.path === 'watches' && <UnreadDot />}
                </a>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <SidebarQuota />
          <div className="muted tiny">seats.aero Pro API · v{meta?.version ?? '—'}</div>
        </div>
      </aside>
      <div className="scrim" onClick={() => setNavOpen(false)} />
      <div className="main">
        <header className="topbar">
          <button className="icon-btn show-sm" onClick={() => setNavOpen(true)} aria-label={t('common.menu')}><Menu size={20} /></button>
          <div className="topbar-title">{current.icon}<span>{t(current.key)}</span></div>
          <div className="spacer" />
          <LlmPill />
          <QuotaMeter />
          <NotificationsBell />
          <LangToggle />
          <ThemeToggle />
        </header>
        <main className={cls('content', current.path === '' && 'content-chat')}>
          {current.page()}
        </main>
      </div>
      {palette && <Palette onClose={() => setPalette(false)} />}
      <BaLiveHost />
      <AlaskaLiveHost />
      <Toasts />
    </div>
  );
}

function UnreadDot() {
  const { unread } = useStore();
  return unread ? <span className="nav-badge">{unread > 99 ? '99+' : unread}</span> : null;
}

function SidebarQuota() {
  const { quota, t } = useStore();
  const q = quota.seats;
  if (!q) return null;
  const usage = quotaUsage(q);
  return (
    <div className="side-quota" title={t('header.quota')}>
      <div className="side-quota-row"><Gauge size={13} /><span>{usage ? fmtInt(usage.used) : '—'}</span><span className="muted">/ {q.limit != null && Number.isFinite(q.limit) && q.limit > 0 ? fmtInt(q.limit) : '—'}</span></div>
      <div className="quota-bar"><div className={cls('quota-fill', usage && (usage.percent > 85 ? 'low' : usage.percent > 60 ? 'mid' : 'ok'))} style={{ width: `${usage?.percent ?? 0}%` }} /></div>
    </div>
  );
}

function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return { open, setOpen, ref };
}

function LlmPill() {
  const { meta, settings, t } = useStore();
  const on = meta?.llmReady;
  const label = on ? (settings?.llm.model || settings?.llm.provider || 'LLM') : t('chat.engine.offline');
  return (
    <a href="#/settings" className={cls('status-pill hide-sm', on ? 'on' : 'off')} title={on ? t('header.llmOn') : t('header.llmOff')}>
      <Bot size={14} /><span>{label}</span>
    </a>
  );
}

function QuotaMeter() {
  const { quota, t, refreshQuota } = useStore();
  const pop = usePopover();
  const q = quota.seats;
  const usage = quotaUsage(q);
  return (
    <div className="popover-wrap topbar-quota" ref={pop.ref}>
      <button className={cls('chip-btn', usage && (usage.percent > 85 ? 'low' : usage.percent > 60 ? 'mid' : 'ok'))} title={t('header.quota')} onClick={() => { pop.setOpen(!pop.open); refreshQuota().catch(() => undefined); }}>
        <Gauge size={15} /><span>{usage ? fmtInt(usage.used) : '—'}</span>
      </button>
      {pop.open && <div className="popover popover-right"><QuotaBars seats={quota.seats} rooms={quota.rooms} /></div>}
    </div>
  );
}

function NotificationsBell() {
  const { t, lang, unread, notifications, loadNotifications, markRead, navigate } = useStore();
  const pop = usePopover();
  useEffect(() => { if (pop.open) loadNotifications().catch(() => undefined); }, [pop.open, loadNotifications]);
  return (
    <div className="popover-wrap" ref={pop.ref}>
      <button className="icon-btn bell" title={t('header.notifications')} onClick={() => pop.setOpen(!pop.open)}>
        <Bell size={18} />{unread > 0 && <span className="bell-badge">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {pop.open && (
        <div className="popover popover-right notif-pop">
          <div className="popover-head">
            <strong>{t('header.notifications')}</strong>
            <div className="spacer" />
            <button className="btn btn-sm btn-ghost" disabled={!unread} onClick={() => markRead()}><CheckCheck size={14} />{t('header.markAll')}</button>
          </div>
          {!notifications.length ? <div className="muted small pad">{t('header.noNotifications')}</div> : (
            <ul className="notif-list">
              {notifications.slice(0, 12).map((n) => (
                <li key={n.id} className={n.read ? 'notif' : 'notif unread'} onClick={() => { if (!n.read) markRead([n.id]); navigate('/watches'); pop.setOpen(false); }}>
                  <div className="notif-dot" />
                  <div className="notif-body">
                    <div className="notif-title">{n.title}</div>
                    <div className="notif-text">{n.body}</div>
                    <div className="muted tiny">{relTime(n.createdAt, lang)}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function ThemeToggle() {
  const { settings, saveSettings, t } = useStore();
  const dark = (settings?.theme ?? 'dark') === 'dark';
  return (
    <button className="icon-btn" title={t('header.theme')} onClick={() => saveSettings({ theme: dark ? 'light' : 'dark' })}>
      {dark ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );
}

function LangToggle() {
  const { lang, saveSettings, t } = useStore();
  return (
    <button className="icon-btn lang-btn" title={t('header.lang')} onClick={() => saveSettings({ language: lang === 'es' ? 'en' : 'es' })}>
      {lang === 'es' ? 'ES' : 'EN'}
    </button>
  );
}

interface PaletteItem { id: string; label: string; hint?: string; icon: ReactNode; run: () => void }

function Palette({ onClose }: { onClose: () => void }) {
  const { t, lang, navigate, ask } = useStore();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { inputRef.current?.focus(); }, []);

  const examples = lang === 'es'
    ? ['Business de Madrid a Tokio en marzo', '¿Adónde puedo volar en business desde Europa con Aeroplan?', 'Hoteles Hyatt en París en abril', 'El día más barato a Nueva York en mayo']
    : ['Business from Madrid to Tokyo in March', 'Where can I fly in business from Europe with Aeroplan?', 'Hyatt hotels in Paris in April', 'Cheapest day to New York in May'];

  const [places, setPlaces] = useState<Place[]>([]);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2 || term.split(/\s+/).length > 3) { setPlaces([]); return; }
    const ctl = new AbortController();
    const h = setTimeout(() => {
      get<Place[]>(`/airports/suggest?q=${encodeURIComponent(term)}&limit=2`, ctl.signal).then(setPlaces).catch(() => undefined);
    }, 120);
    return () => { clearTimeout(h); ctl.abort(); };
  }, [q]);

  const items: PaletteItem[] = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const savedOrigins = (() => {
      try { return ((JSON.parse(localStorage.getItem('search.form') ?? 'null') as { origins?: PlaceToken[] } | null)?.origins ?? []); } catch { return []; }
    })();
    const fromLabel = savedOrigins.map((o) => o.label.replace(/\s*\(.*\)$/, '')).join(', ');
    const placeItems: PaletteItem[] = places.flatMap((p) => {
      const tok: PlaceToken = { label: p.kind === 'airport' ? p.key : p.label, codes: p.airports, kind: p.kind };
      const city = p.label.replace(/\s*\(.*\)$/, '');
      const dest = p.kind === 'airport' ? `${p.key} · ${p.label}` : p.label;
      const out: PaletteItem[] = [{
        id: `fly:${p.kind}:${p.key}`, icon: <Plane size={18} />,
        label: fromLabel ? `${fromLabel} → ${dest}` : t('pal.flightsTo', { place: dest }),
        hint: t('pal.search'),
        run: () => navigate(`/search?dest=${encodeURIComponent(JSON.stringify(tok))}&run=1`),
      }];
      if (p.kind === 'metro' || p.kind === 'city') {
        out.push({ id: `htl:${p.key}`, icon: <BedDouble size={18} />, label: t('pal.hotelsIn', { place: city }), hint: t('pal.hotels'), run: () => navigate(`/hotels?q=${encodeURIComponent(JSON.stringify({ location: city }))}&run=1`) });
      }
      return out;
    });
    const pages = NAV.map((n) => ({ id: `go:${n.path}`, label: t(n.key), hint: `${t('pal.go')} · g ${n.kbd}`, icon: n.icon, run: () => navigate(`/${n.path}`) }))
      .filter((p) => !needle || p.label.toLowerCase().includes(needle));
    const asks: PaletteItem[] = needle
      ? [{ id: 'ask', label: q.trim(), hint: t('pal.ask'), icon: <Sparkles size={18} />, run: () => ask(q.trim()) }]
      : examples.map((e, i) => ({ id: `ex:${i}`, label: e, hint: t('pal.ask'), icon: <Sparkles size={18} />, run: () => ask(e) }));
    // Longer input reads as a question, so asking the assistant goes first.
    if (needle.split(/\s+/).length > 1) return [...asks, ...placeItems, ...pages];
    return pages.length || placeItems.length ? [...pages, ...placeItems, ...asks] : asks;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, places, t, lang, navigate, ask]);

  useEffect(() => setSel(0), [q]);

  const runItem = (it: PaletteItem | undefined) => { if (!it) return; onClose(); it.run(); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') onClose();
    else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); runItem(items[sel]); }
  };

  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-label={t('header.palette')}>
        <div className="palette-input">
          <Command size={16} />
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder={t('pal.hint')} />
          <button className="icon-btn" onClick={onClose}><X size={16} /></button>
        </div>
        <ul className="palette-list">
          {items.map((it, i) => (
            <li key={it.id} className={cls('palette-item', i === sel && 'sel')} onMouseEnter={() => setSel(i)} onClick={() => runItem(it)}>
              {it.icon}<span className="palette-label">{it.label}</span><span className="palette-hint">{it.hint}</span>
              {i === sel && <CornerDownLeft size={14} className="muted" />}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
