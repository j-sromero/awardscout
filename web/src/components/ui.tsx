import { Children, isValidElement, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { X, Loader2, ChevronDown, Check } from 'lucide-react';
import { CABIN_COLOR, CABIN_LETTER, cls, programShort, programName, programOf } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import type { Cabin } from '../lib/types.ts';

marked.setOptions({ gfm: true, breaks: true });

const carrierIcons = import.meta.glob<string>('../assets/carriers/*/*.png', { eager: true, query: '?no-inline', import: 'default' });

export function Markdown({ text, className }: { text: string; className?: string }) {
  const html = useMemo(() => {
    const raw = marked.parse(text, { async: false }) as string;
    return DOMPurify.sanitize(raw, { ADD_ATTR: ['target'] }).replace(/<a /g, '<a target="_blank" rel="noopener noreferrer" ');
  }, [text]);
  return <div className={cls('md', className)} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function Spinner({ size = 16, label }: { size?: number; label?: string }) {
  return <span className="spinner-wrap"><Loader2 size={size} className="spin" />{label && <span>{label}</span>}</span>;
}

export function Modal({ open, onClose, title, children, wide, footer }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; wide?: boolean | 'full'; footer?: ReactNode }) {
  const { t } = useStore();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.classList.add('modal-open');
    return () => { window.removeEventListener('keydown', onKey); document.body.classList.remove('modal-open'); };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cls('modal', wide === true && 'modal-wide', wide === 'full' && 'modal-full')} role="dialog" aria-modal="true">
        <div className="modal-head">
          <div className="modal-title">{title}</div>
          <button className="icon-btn" onClick={onClose} aria-label={t('common.close')}><X size={18} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, items, small }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode; icon?: ReactNode; badge?: ReactNode; hidden?: boolean }[]; small?: boolean }) {
  return (
    <div className={cls('tabs', small && 'tabs-sm')} role="tablist">
      {items.filter((i) => !i.hidden).map((i) => (
        <button key={i.value} role="tab" aria-selected={value === i.value} className={cls('tab', value === i.value && 'active')} onClick={() => onChange(i.value)}>
          {i.icon}{i.label}{i.badge != null && <span className="tab-badge">{i.badge}</span>}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string | number>({ value, onChange, items, size }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode; title?: string; disabled?: boolean }[]; size?: 'sm' }) {
  return (
    <div className={cls('segmented', size === 'sm' && 'segmented-sm')}>
      {items.map((i) => (
        <button key={String(i.value)} type="button" title={i.title} disabled={i.disabled} className={cls(value === i.value && 'active')} onClick={() => onChange(i.value)}>{i.label}</button>
      ))}
    </div>
  );
}

export function CabinBadge({ cabin, short }: { cabin: Cabin; short?: boolean }) {
  const { t } = useStore();
  return (
    <span className="cabin-badge" style={{ '--c': CABIN_COLOR[cabin] } as React.CSSProperties} title={t(`cabin.${cabin}`)}>
      {short ? CABIN_LETTER[cabin] : t(`cabin.${cabin}`)}
    </span>
  );
}

export function ProgramIcon({ code, className }: { code: string; className?: string }) {
  const p = programOf(code);
  return <CarrierIcon code={p?.airline ?? ''} className={className} />;
}

export function CarrierIcon({ code, className, fallbackLabel }: { code: string; className?: string; fallbackLabel?: string }) {
  const { settings } = useStore();
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = carrierIcons[`../assets/carriers/${settings?.theme ?? 'dark'}/${code}.png`];
  return src && failedSrc !== src
    ? <img className={className ?? 'program-icon'} src={src} alt="" onError={() => { console.warn(`Could not load carrier icon for ${code}`); setFailedSrc(src); }} />
    : fallbackLabel ? <span className="carrier-icon-fallback" aria-hidden="true">{fallbackLabel}</span> : <span className="program-dot" aria-hidden="true" />;
}

export function ProgramBadge({ code, full }: { code: string; full?: boolean }) {
  const p = programOf(code);
  return (
    <span className={cls('program-badge', p && `al-${p.alliance}`)} title={programName(code)}>
      <ProgramIcon code={code} />
      {full ? programName(code) : programShort(code)}
    </span>
  );
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title?: ReactNode; children?: ReactNode }) {
  return (
    <div className="empty">
      {icon && <div className="empty-icon">{icon}</div>}
      {title && <div className="empty-title">{title}</div>}
      {children && <div className="empty-body">{children}</div>}
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: Error | string; onRetry?: () => void }) {
  const { t } = useStore();
  return (
    <div className="error-box">
      <strong>{t('common.error')}:</strong> {typeof error === 'string' ? error : error.message}
      {onRetry && <button className="btn btn-sm" onClick={onRetry}>{t('common.retry')}</button>}
    </div>
  );
}

const NATIVE_CONTROLS = new Set(['input', 'select', 'textarea']);

// A <label> wrapper only for a single native control; composite widgets (pills, chips, pickers) get a
// labelled group instead, so clicking the caption never activates the first button inside.
export function Field({ label, hint, children, className }: { label?: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  const id = useId();
  const kids = Children.toArray(children);
  const only = kids.length === 1 && isValidElement(kids[0]) ? kids[0] : null;
  const native = !!only && (only.type === NumberInput || (typeof only.type === 'string' && NATIVE_CONTROLS.has(only.type)));
  if (native) {
    return (
      <label className={cls('field', className)}>
        {label && <span className="field-label">{label}</span>}
        {children}
        {hint && <span className="field-hint">{hint}</span>}
      </label>
    );
  }
  return (
    <div className={cls('field', className)} role="group" aria-labelledby={label ? id : undefined}>
      {label && <span className="field-label" id={id}>{label}</span>}
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </div>
  );
}

export function Toggle({ checked, onChange, label, title, disabled, className }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; title?: string; disabled?: boolean; className?: string }) {
  return (
    <label className={cls('toggle', disabled && 'disabled', className)} title={title}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle-track"><span className="toggle-thumb" /></span>
      {label && <span>{label}</span>}
    </label>
  );
}

export function NumberInput({ value, onChange, placeholder, min, max, step, className, 'aria-label': ariaLabel }: { value: number | undefined; onChange: (v: number | undefined) => void; placeholder?: string; min?: number; max?: number; step?: number; className?: string; 'aria-label'?: string }) {
  return (
    <input className={cls('input', className)} type="number" inputMode="numeric" value={value ?? ''} placeholder={placeholder} min={min} max={max} step={step} aria-label={ariaLabel}
      onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} />
  );
}

/** Pill-style multi select for small option sets (cabins, weekdays…). */
export function PillSelect<T extends string | number>({ value, onChange, options, single }: { value: T[]; onChange: (v: T[]) => void; options: { value: T; label: ReactNode; color?: string; title?: string }[]; single?: boolean }) {
  return (
    <div className="pills">
      {options.map((o) => {
        const on = value.includes(o.value);
        return (
          <button key={String(o.value)} type="button" title={o.title} className={cls('pill', on && 'on')} style={o.color ? ({ '--c': o.color } as React.CSSProperties) : undefined}
            onClick={() => onChange(single ? (on ? [] : [o.value]) : on ? value.filter((x) => x !== o.value) : [...value, o.value])}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Searchable dropdown multi-select for long lists (programs, airlines). */
export function MultiSelect({ value, onChange, options, placeholder, max, header, ariaLabel, displayValue }: { value: string[]; onChange: (v: string[]) => void; options: { value: string; label: string; group?: string; hint?: string }[]; placeholder?: string; max?: number; header?: ReactNode; ariaLabel?: string; displayValue?: string }) {
  const { t } = useStore();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);
  const filtered = options.filter((o) => !q || o.label.toLowerCase().includes(q.toLowerCase()) || o.value.includes(q.toLowerCase()));
  const groups = [...new Set(filtered.map((o) => o.group ?? ''))];
  const label = displayValue ?? (value.length === 0 ? placeholder : value.length <= 2 ? value.map((v) => options.find((o) => o.value === v)?.label ?? v).join(', ') : t('common.nSelected', { n: value.length }));
  return (
    <div className="multiselect" ref={ref} onKeyDown={(e) => { if (e.key === 'Escape') { setOpen(false); ref.current?.querySelector<HTMLButtonElement>('.ms-trigger')?.focus(); } }}>
      <button type="button" aria-label={ariaLabel} className={cls('input ms-trigger', value.length === 0 && 'placeholder', value.length > 0 && 'has-clear')} onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="ms-label">{label}</span>
        <ChevronDown size={14} />
      </button>
      {value.length > 0 && <button type="button" className="ms-clear" aria-label={t('common.clear')} title={t('common.clear')} onClick={() => onChange([])}><X size={14} /></button>}
      {open && (
        <div className="ms-pop">
          {header}
          <input className="input input-sm" autoFocus placeholder={`${t('common.filter')}…`} value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="ms-list">
            {groups.map((g) => (
              <div key={g}>
                {g && <div className="ms-group">{g}</div>}
                {filtered.filter((o) => (o.group ?? '') === g).map((o) => {
                  const on = value.includes(o.value);
                  const disabled = !on && max != null && value.length >= max;
                  return (
                    <button key={o.value} type="button" disabled={disabled} className={cls('ms-opt', on && 'on')} onClick={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])}>
                      <span className="ms-check">{on && <Check size={12} />}</span>
                      <span>{o.label}</span>
                      {o.hint && <span className="ms-hint">{o.hint}</span>}
                    </button>
                  );
                })}
              </div>
            ))}
            {!filtered.length && <div className="ms-empty">—</div>}
          </div>
        </div>
      )}
    </div>
  );
}

export function useProgramOptions() {
  const { meta } = useStore();
  return useMemo(() => {
    const alliance: Record<string, string> = { star: 'Star Alliance', oneworld: 'oneworld', skyteam: 'SkyTeam', none: 'Other' };
    return (meta?.programs ?? []).map((p) => ({ value: p.code, label: p.name, group: alliance[p.alliance] ?? 'Other', hint: p.airline }))
      .sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label));
  }, [meta]);
}

export function Stat({ label, value, sub, accent }: { label: ReactNode; value: ReactNode; sub?: ReactNode; accent?: string }) {
  return (
    <div className="stat" style={accent ? ({ '--c': accent } as React.CSSProperties) : undefined}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

export function Toasts() {
  const { toasts, dismissToast } = useStore();
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={cls('toast', `toast-${t.kind}`)}>
          <span>{t.text}</span>
          {t.action && <button className="btn btn-sm btn-ghost" onClick={() => { t.action!.run(); dismissToast(t.id); }}>{t.action.label}</button>}
          <button className="icon-btn" onClick={() => dismissToast(t.id)}><X size={14} /></button>
        </div>
      ))}
    </div>
  );
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}
