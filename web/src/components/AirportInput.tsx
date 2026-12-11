import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MapPin, Globe2, Building2, Plane, X, Map as MapIcon } from 'lucide-react';
import { get } from '../lib/api.ts';
import { cls } from '../lib/format.ts';
import { airportCity } from '../lib/store.tsx';
import type { Place } from '../lib/types.ts';

export interface PlaceToken { label: string; codes: string[]; kind: string; key?: string }

const KIND_ICON: Record<string, React.ReactNode> = {
  airport: <Plane size={14} />, metro: <Building2 size={14} />, city: <Building2 size={14} />, country: <MapPin size={14} />, region: <Globe2 size={14} />, theme: <MapIcon size={14} />,
};

export function tokensToCodes(tokens: PlaceToken[]): string[] {
  return [...new Set(tokens.flatMap((t) => t.codes))];
}

/** Rebuild chips from a flat code list (e.g. a query coming from the assistant). */
export function codesToTokens(codes: string[] | undefined, label?: string): PlaceToken[] {
  if (!codes?.length) return [];
  if (codes.length > 6) return [{ label: label ?? `${codes.slice(0, 3).join(', ')} +${codes.length - 3}`, codes, kind: 'region' }];
  return codes.map((c) => ({ label: c, codes: [c], kind: 'airport' }));
}

export function AirportInput({ value, onChange, placeholder, autoFocus, single, label }: { value: PlaceToken[]; onChange: (v: PlaceToken[]) => void; placeholder?: string; autoFocus?: boolean; single?: boolean; label?: string }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<Place[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const chipsRef = useRef<HTMLDivElement>(null);
  const scrollAfterAdd = useRef(false);

  useLayoutEffect(() => {
    if (scrollAfterAdd.current && chipsRef.current) {
      chipsRef.current.scrollLeft = chipsRef.current.scrollWidth;
      scrollAfterAdd.current = false;
    }
  }, [value]);

  useEffect(() => {
    if (!q.trim()) { setItems([]); return; }
    const ctl = new AbortController();
    const id = setTimeout(() => {
      get<Place[]>(`/airports/suggest?q=${encodeURIComponent(q)}&limit=10`, ctl.signal).then((r) => { setItems(r); setActive(0); setOpen(true); }).catch(() => undefined);
    }, 120);
    return () => { clearTimeout(id); ctl.abort(); };
  }, [q]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => !wrapRef.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const add = (p: Place) => {
    const tok: PlaceToken = { label: p.kind === 'airport' ? p.key : p.label, codes: p.airports, kind: p.kind, key: p.key };
    const next = single ? [tok] : [...value.filter((v) => v.label !== tok.label), tok];
    scrollAfterAdd.current = true;
    onChange(next);
    setQ('');
    setItems([]);
    setOpen(false);
    inputRef.current?.focus();
  };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if ((e.key === 'Enter' || e.key === 'Tab' || e.key === ',') && items[active] && q) { e.preventDefault(); add(items[active]); }
    else if (e.key === 'Enter' && /^[A-Za-z]{3}$/.test(q)) { e.preventDefault(); add({ kind: 'airport', key: q.toUpperCase(), label: q.toUpperCase(), airports: [q.toUpperCase()] }); }
    else if (e.key === 'Backspace' && !q && value.length) onChange(value.slice(0, -1));
    else if (e.key === 'Escape') setOpen(false);
  };

  return (
    <div className="airport-input" ref={wrapRef} onClick={() => inputRef.current?.focus()}>
      <div className="ai-chips" ref={chipsRef}>
        {value.map((t) => (
          <span key={t.label} className={cls('ai-chip', `k-${t.kind}`)} title={t.codes.join(', ')}>
            {KIND_ICON[t.kind]}
            <span>{t.label}{t.kind === 'airport' && t.codes.length === 1 && airportCity(t.codes[0]) !== t.codes[0] ? <small> {airportCity(t.codes[0])}</small> : null}</span>
            {t.codes.length > 1 && <small className="ai-count">{t.codes.length}</small>}
            <button type="button" className="ai-x" onClick={(e) => { e.stopPropagation(); onChange(value.filter((v) => v !== t)); }}><X size={12} /></button>
          </span>
        ))}
        <input ref={inputRef} className="ai-input" value={q} autoFocus={autoFocus} placeholder={value.length ? '' : placeholder} aria-label={label}
          onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} onFocus={() => items.length && setOpen(true)} />
      </div>
      {open && items.length > 0 && (
        <div className="ai-pop">
          {items.map((p, i) => (
            <button type="button" key={`${p.kind}:${p.key}`} className={cls('ai-opt', i === active && 'active')} onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); add(p); }}>
              <span className="ai-opt-icon">{KIND_ICON[p.kind]}</span>
              <span className="ai-opt-main">
                <span className="ai-opt-label">{p.label}</span>
                <span className="ai-opt-sub">{p.kind === 'airport' ? `${airportCity(p.key)} · ${p.seatsRegion ?? ''}` : `${p.kind} · ${p.airports.slice(0, 6).join(' ')}${p.airports.length > 6 ? ` +${p.airports.length - 6}` : ''}`}</span>
              </span>
              <span className="ai-opt-code">{p.kind === 'airport' || p.kind === 'metro' ? p.key : p.airports.length}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
