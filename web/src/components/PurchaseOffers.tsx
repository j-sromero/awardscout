import { useEffect, useState } from 'react';
import { Pencil, Tag } from 'lucide-react';
import { get, put } from '../lib/api.ts';
import { useStore } from '../lib/store.tsx';
import { cls } from '../lib/format.ts';
import { ProgramIcon } from './ui.tsx';
import type { PurchaseOffer } from '../../../server/reference/purchaseOffers.ts';

type OfferDraft = { cpm: string; promotion: string; notes: string; sources: string };

export function PurchaseOffers() {
  const { meta, t, lang, toast } = useStore();
  const [offers, setOffers] = useState<PurchaseOffer[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, OfferDraft> | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setError('');
    try { setOffers(await get<PurchaseOffer[]>('/purchase-offers')); setLoaded(true); }
    catch (e) { setError((e as Error).message); }
  };
  useEffect(() => { void load(); }, []);
  const offerByProgram = new Map(offers.map((o) => [o.program, o]));
  const allPrograms = [...(meta?.programs ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const registeredPrograms = allPrograms
    .filter((p) => offerByProgram.has(p.code))
    .sort((a, b) => (offerByProgram.get(a.code)!.cpm - offerByProgram.get(b.code)!.cpm) || a.name.localeCompare(b.name));
  const programs = drafts || showAll || !registeredPrograms.length ? allPrograms : registeredPrograms;
  const number = (value: number) => new Intl.NumberFormat(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
  const edit = () => setDrafts(Object.fromEntries(allPrograms.map((program) => {
    const offer = offerByProgram.get(program.code);
    return [program.code, { cpm: offer ? String(offer.cpm) : '', promotion: offer?.promotion ?? '',
      notes: offer?.notes ?? '', sources: offer?.sources.join('\n') ?? '' }];
  })));
  const change = (program: string, field: keyof OfferDraft, value: string) => {
    setDrafts((current) => current && { ...current, [program]: { ...current[program], [field]: value } });
  };
  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!drafts) return;
    setBusy(true);
    let savingProgram = '';
    try {
      for (const program of allPrograms) {
        const draft = drafts[program.code];
        if (!draft || !Object.values(draft).some((value) => value.trim())) continue;
        const next: PurchaseOffer = { program: program.code, cpm: Number(draft.cpm), promotion: draft.promotion.trim(),
          notes: draft.notes, sources: draft.sources.split('\n').map((s) => s.trim()).filter(Boolean) };
        const existing = offerByProgram.get(program.code);
        if (existing && existing.cpm === next.cpm && existing.promotion === next.promotion
          && existing.notes === next.notes && JSON.stringify(existing.sources) === JSON.stringify(next.sources)) continue;
        savingProgram = program.name;
        setOffers(await put<PurchaseOffer[]>('/purchase-offers', next));
      }
      setDrafts(null);
      toast(t('offers.savedAll'), 'success');
    } catch (e) { toast(`${savingProgram}: ${(e as Error).message}`, 'error'); }
    finally { setBusy(false); }
  };
  return <section className="card purchase-offers">
    <form onSubmit={save}>
    <div className="purchase-offers-heading">
      <span className="purchase-offers-icon"><Tag size={19} /></span>
      <div className="purchase-offers-copy">
        <h2>{t('offers.title')}</h2>
        <p>{t('offers.hint')}</p>
      </div>
      <div className="purchase-offers-actions">
        {!drafts && registeredPrograms.length > 0 && (
          <div className="segmented segmented-sm">
            <button type="button" className={cls(!showAll && 'active')} onClick={() => setShowAll(false)}>
              {t('offers.registered')} ({registeredPrograms.length})
            </button>
            <button type="button" className={cls(showAll && 'active')} onClick={() => setShowAll(true)}>
              {t('common.all')} ({allPrograms.length})
            </button>
          </div>
        )}
        {drafts ? <>
          <button className="btn btn-primary btn-sm" disabled={busy}>{t('offers.saveAll')}</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setDrafts(null)}>{t('common.cancel')}</button>
        </> : (
          <button type="button" className="btn btn-sm btn-ghost" title={t('offers.editAll')} aria-label={t('offers.editAll')}
            disabled={!loaded || busy} onClick={edit}><Pencil size={13} />{t('offers.edit')}</button>
        )}
      </div>
    </div>
    {error && <div role="alert" className="warn-text purchase-offers-msg">{error} <button type="button" className="btn btn-sm" onClick={() => void load()}>{t('offers.retry')}</button></div>}
    {!loaded && !error && <p className="muted purchase-offers-msg">{t('common.loading')}</p>}
    {loaded && <div className="table-wrap"><table className="table purchase-offers-table">
      <thead><tr><th>{t('offers.program')}</th><th className="num">{t('offers.cpm')}</th><th className="num">{t('offers.pointsPerDollar')}</th><th>{t('offers.promotion')}</th></tr></thead>
      <tbody>{programs.map((program) => {
        const offer = offerByProgram.get(program.code);
        const draft = drafts?.[program.code];
        const required = !!draft && (!!offer || Object.values(draft).some((value) => value.trim() !== ''));
        return <tr key={program.code} className={!offer && !draft ? 'dim' : undefined}>
          <td><span className="purchase-program"><ProgramIcon code={program.code} /><strong>{program.name}</strong></span></td>
          <td className="num nowrap">{draft ? <input className="input purchase-rate-input" type="number" min="0.000001" max="100" step="any"
            aria-label={`${program.name}: ${t('offers.cpm')}`} required={required} disabled={busy} value={draft.cpm}
            onChange={(e) => change(program.code, 'cpm', e.target.value)} /> : offer ? <span className="purchase-cpm-pill">{number(offer.cpm)}¢</span> : '—'}</td>
          <td className="num nowrap">{draft ? <input className="input purchase-rate-input" type="number" min="1" step="any"
            aria-label={`${program.name}: ${t('offers.pointsPerDollar')}`} disabled={busy}
            value={Number(draft.cpm) > 0 ? String(100 / Number(draft.cpm)) : ''}
            onChange={(e) => change(program.code, 'cpm', Number(e.target.value) > 0 ? String(100 / Number(e.target.value)) : '')} />
            : offer ? <span className="mono small">{number(100 / offer.cpm)}</span> : '—'}</td>
          <td>{draft ? <div className="purchase-offer-fields">
            <input className="input" aria-label={`${program.name}: ${t('offers.promotion')}`} maxLength={300} required={required}
              disabled={busy} value={draft.promotion} onChange={(e) => change(program.code, 'promotion', e.target.value)} />
            <label>{t('offers.notes')}<textarea className="input" rows={3} maxLength={10000} disabled={busy}
              value={draft.notes} onChange={(e) => change(program.code, 'notes', e.target.value)} /></label>
            <label>{t('offers.sources')}<textarea className="input" rows={2} disabled={busy}
              value={draft.sources} onChange={(e) => change(program.code, 'sources', e.target.value)} /></label>
          </div> : <span className={offer ? undefined : 'muted'}>{offer?.promotion ?? t('offers.unknown')}</span>}</td>
        </tr>;
      })}</tbody>
    </table></div>}
    </form>
  </section>;
}
