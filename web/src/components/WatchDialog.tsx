import { useState } from 'react';
import { BellPlus } from 'lucide-react';
import { post, patch } from '../lib/api.ts';
import { useStore } from '../lib/store.tsx';
import { Modal, Field, NumberInput, Toggle, Segmented, CabinBadge } from './ui.tsx';
import type { FlightQuery, HotelQuery, Watch } from '../lib/types.ts';
import { summarizeAirports } from '../../../server/reference/places.ts';

export type WatchDraft = { kind: 'flight'; query: FlightQuery; name: string } | { kind: 'hotel'; query: HotelQuery; name: string };

const INTERVALS = [30, 60, 180, 360, 720, 1440];

export function WatchDialog({ draft, watch, onClose, onCreated }: { draft: WatchDraft | null; watch?: Watch; onClose: () => void; onCreated?: (w: Watch) => void }) {
  return (
    <Modal open={!!draft} onClose={onClose} title={<span className="row-gap"><BellPlus size={18} /> {draft?.name}</span>}>
      {draft && <WatchForm key={watch?.id ?? draft.name} draft={draft} watch={watch} onClose={onClose} onCreated={onCreated} />}
    </Modal>
  );
}

function WatchForm({ draft, watch, onClose, onCreated }: { draft: WatchDraft; watch?: Watch; onClose: () => void; onCreated?: (w: Watch) => void }) {
  const { t, toast, settings, invalidate, refreshQuota } = useStore();
  const [name, setName] = useState(draft.name);
  const [interval, setIntervalMin] = useState(watch?.intervalMinutes ?? settings?.defaultWatchIntervalMinutes ?? 360);
  const [maxMiles, setMaxMiles] = useState<number | undefined>(draft.kind === 'flight' ? draft.query.maxMiles : draft.query.maxPoints);
  const [runNow, setRunNow] = useState(true);
  const [directOnly, setDirectOnly] = useState(draft.kind === 'flight' && !!draft.query.directOnly);
  const [minSeats, setMinSeats] = useState(draft.kind === 'flight' ? draft.query.minSeats : undefined);
  const [maxPurchaseUsd, setMaxPurchaseUsd] = useState(watch?.spec.kind === 'flight' ? watch.spec.rules?.maxPurchaseUsd : undefined);
  const [bestOnly, setBestOnly] = useState(watch?.spec.kind === 'flight' && watch.spec.rules?.notifyMode === 'best');
  const [liveEnrichment, setLiveEnrichment] = useState(watch?.spec.kind === 'flight' && !!watch.spec.liveEnrichment);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      const spec = draft.kind === 'flight'
        ? { kind: 'flight' as const, query: { ...draft.query, maxMiles, directOnly, minSeats, includeTrips: false, force: undefined },
          rules: { maxPurchaseUsd, notifyMode: bestOnly ? 'best' as const : 'new' as const },
          ...(liveEnrichment ? { liveEnrichment: true } : {}) }
        : { kind: 'hotel' as const, query: { ...draft.query, maxPoints: maxMiles, force: undefined } };
      const w = watch ? await patch<Watch>(`/watches/${watch.id}`, { name, spec, intervalMinutes: interval })
        : await post<Watch>('/watches', { name, spec, intervalMinutes: interval, runNow });
      toast(`${t(watch ? 'watch.updated' : 'watch.created')}: ${w.name}${w.matchCount ? ` · ${w.matchCount} ${t('watch.matches')}` : ''}`, 'success', { label: t('nav.watches'), run: () => { location.hash = '#/watches'; } });
      invalidate();
      refreshQuota().catch(() => undefined);
      if (!watch && 'Notification' in window && window.Notification.permission === 'default') window.Notification.requestPermission().catch(() => undefined);
      onCreated?.(w);
      onClose();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const q = draft.query as FlightQuery & HotelQuery;
  return (
    <div className="form-grid">
      <Field label={t('common.name')} className="span-2"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <div className="span-2 watch-summary muted row-gap">
        {draft.kind === 'flight'
          ? <>
            <span className="mono">{summarizeAirports(q.origins).label} → {summarizeAirports(q.destinations).label}</span>
            {q.cabins?.length ? q.cabins.map((c) => <CabinBadge key={c} cabin={c} short />) : null}
            <span>· {q.startDate ?? '…'} → {q.endDate ?? '…'}{q.sources?.length ? ` · ${q.sources.join(', ')}` : ''}</span>
          </>
          : <>{q.location} · {q.startDate ?? '…'} → {q.endDate ?? '…'}{q.sources?.length ? ` · ${q.sources.join(', ')}` : ''}</>}
      </div>
      <Field label={t('watch.interval')} className="span-2">
        <Segmented value={interval} onChange={setIntervalMin} items={INTERVALS.map((m) => ({ value: m, label: m < 60 ? `${m}${t('watch.minutes')}` : `${m / 60}${t('watch.hours')}` }))} />
      </Field>
      <Field label={draft.kind === 'flight' ? t('watch.alertBelow') : t('hotels.maxPoints')}>
        <NumberInput value={maxMiles} onChange={setMaxMiles} placeholder={t('common.any')} min={1} step={5000} />
      </Field>
      {draft.kind === 'flight' && <>
        <Field label={t('watch.minimumSeats')}><NumberInput value={minSeats} onChange={setMinSeats} min={1} step={1} placeholder={t('common.any')} /></Field>
        <Field label={t('watch.maximumCost')}><NumberInput value={maxPurchaseUsd} onChange={setMaxPurchaseUsd} min={0.01} step={1} placeholder={t('common.any')} /></Field>
        <Field label=" "><Toggle checked={directOnly} onChange={setDirectOnly} label={t('watch.nonstop')} /></Field>
        <Field className="span-2" label=" " hint={t('watch.bestHint')}><Toggle checked={bestOnly} onChange={setBestOnly} label={t('watch.bestOnly')} /></Field>
        <Field className="span-2" label=" " hint={t('watch.live.hint')}><Toggle checked={liveEnrichment} onChange={setLiveEnrichment} label={t('watch.live.include')} /></Field>
        <p className="span-2 muted small">{t('watch.unknownHint')}</p>
        {watch && <p className="span-2 muted small">{t('watch.editBaseline')}</p>}
      </>}
      {!watch && <Field label=" "><Toggle checked={runNow} onChange={setRunNow} label={t('watch.runNow')} /></Field>}
      <div className="span-2 form-actions">
        <button className="btn btn-ghost" onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn btn-primary" disabled={busy || !name.trim() || (maxMiles !== undefined && (!Number.isFinite(maxMiles) || maxMiles <= 0))
          || (minSeats !== undefined && (!Number.isInteger(minSeats) || minSeats < 1))
          || (maxPurchaseUsd !== undefined && (!Number.isFinite(maxPurchaseUsd) || maxPurchaseUsd <= 0))} onClick={save}><BellPlus size={15} />{t(watch ? 'common.save' : 'watch.save')}</button>
      </div>
    </div>
  );
}
