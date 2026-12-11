import { useEffect, useRef, useState } from 'react';
import { BedDouble, Search as SearchIcon } from 'lucide-react';
import { post } from '../lib/api.ts';
import { useStore, useLocalStorage } from '../lib/store.tsx';
import { addDaysIso, todayIso, fmtDate } from '../lib/format.ts';
import { HotelResults, hotelProgramLabel } from '../components/HotelResults.tsx';
import { Field, NumberInput, PillSelect, Spinner, ErrorBox, Empty } from '../components/ui.tsx';
import type { HotelResult } from '../lib/types.ts';

const SOURCES = ['hyatt', 'hilton', 'marriott', 'ihg', 'choice', 'wyndham', 'iprefer'];

interface HForm { location: string; startDate: string; endDate: string; nights?: number; sources: string[]; maxPoints?: number; minCpp?: number }
interface HRes { results: HotelResult[]; resolved: { startDate: string; endDate: string; nights?: number }; count: number; hasMore: boolean; cached: boolean; query: HForm }

export function HotelsPage() {
  const { t, lang, refreshQuota, route } = useStore();
  const [saved, setSaved] = useLocalStorage<HForm | null>('hotels.form', null);
  const [f, setF] = useState<HForm>(() => saved ?? { location: '', startDate: addDaysIso(todayIso(), 30), endDate: addDaysIso(todayIso(), 34), sources: [] });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [res, setRes] = useState<HRes | null>(null);
  const handled = useRef<string | null>(null);
  const set = (p: Partial<HForm>) => setF((x) => ({ ...x, ...p }));

  const run = async (form = f) => {
    if (!form.location.trim()) return;
    setBusy(true);
    setErr(null);
    setSaved(form);
    try {
      setRes(await post<HRes>('/hotels/search', { ...form, sources: form.sources.length ? form.sources : undefined }));
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
      refreshQuota().catch(() => undefined);
    }
  };

  // Deep links from history / chat: #/hotels?q=<json>&run=1
  useEffect(() => {
    const q = route.params.get('q');
    if (!q || handled.current === route.raw) return;
    handled.current = route.raw;
    try {
      const p = JSON.parse(q) as Partial<HForm>;
      const form: HForm = { ...f, ...p, location: p.location ?? f.location, sources: p.sources ?? [] };
      setF(form);
      if (route.params.get('run') === '1') run(form);
    } catch { /* ignore malformed links */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.raw]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1><BedDouble size={22} /> {t('hotels.title')}</h1>
          <p className="muted">{t('hotels.sub')}</p>
        </div>
      </div>
      <div className="card search-form">
        <div className="sf-row">
          <Field label={t('hotels.location')} className="sf-grow">
            <input className="input" value={f.location} placeholder="Paris, Tokyo, Maldives, Bali…" autoFocus onChange={(e) => set({ location: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && run()} />
          </Field>
          <Field label={t('common.start')}><input className="input" type="date" value={f.startDate} min={todayIso()} onChange={(e) => set({ startDate: e.target.value, endDate: f.endDate < e.target.value ? addDaysIso(e.target.value, 3) : f.endDate })} /></Field>
          <Field label={t('common.end')}><input className="input" type="date" value={f.endDate} min={f.startDate} onChange={(e) => set({ endDate: e.target.value })} /></Field>
          <Field label={t('common.nights')}><NumberInput className="w-xs" value={f.nights} onChange={(v) => set({ nights: v })} placeholder="1" min={1} max={5} /></Field>
        </div>
        <div className="sf-row">
          <Field label={t('hotels.brands')}>
            <PillSelect value={f.sources} onChange={(v) => set({ sources: v })} options={SOURCES.map((s) => ({ value: s, label: hotelProgramLabel(s) }))} />
          </Field>
          <Field label={t('hotels.maxPoints')}><NumberInput className="w-num" value={f.maxPoints} onChange={(v) => set({ maxPoints: v })} placeholder={t('common.any')} step={5000} /></Field>
          <Field label={t('hotels.minCpp')}><NumberInput className="w-xs" value={f.minCpp} onChange={(v) => set({ minCpp: v })} placeholder="—" step={0.1} /></Field>
          <div className="spacer" />
          <button className="btn btn-primary btn-lg" disabled={busy || !f.location.trim()} onClick={() => run()}>{busy ? <Spinner size={16} /> : <SearchIcon size={16} />}{t('common.search')}</button>
        </div>
      </div>
      {err && <ErrorBox error={err} onRetry={() => run()} />}
      {busy && !res && <div className="card pad"><Spinner label={t('common.loading')} /></div>}
      {res && (
        <div className={busy ? 'card loading-dim' : 'card'}>
          <div className="results-head">
            <div>
              <div className="results-title">{res.query.location}</div>
              <div className="results-sub">{fmtDate(res.resolved.startDate, lang)} – {fmtDate(res.resolved.endDate, lang)} · {res.count} {t(res.count === 1 ? 'common.result' : 'common.results')}{res.cached ? ` · ${t('common.cached')}` : ''}</div>
            </div>
          </div>
          <HotelResults key={JSON.stringify(res.query)} results={res.results} location={res.query.location} dateRange={[res.resolved.startDate, res.resolved.endDate]} nights={res.resolved.nights} />
        </div>
      )}
      {!res && !busy && !err && <Empty icon={<BedDouble />} title={t('hotels.title')}>{t('hotels.sub')}</Empty>}
    </div>
  );
}
