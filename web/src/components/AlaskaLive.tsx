import { useEffect, useRef, useState } from 'react';
import { CalendarDays, ExternalLink, Radar, Search } from 'lucide-react';
import { post } from '../lib/api.ts';
import { fmtDateLong, fmtInt, fmtMiles, fmtUsdExact } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import type { AlaskaCalendar, AlaskaLiveRequest } from '../../../server/alaskaLive.ts';
import { CalendarHeatmap, type DayCell } from './CalendarHeatmap.tsx';
import { ErrorBox, Modal, Spinner } from './ui.tsx';

type Target = { origin: string; destination: string; date: string; adults?: number };
let opener: ((target: Target) => void) | null = null;
const dateForMonth = (month: string, preferred: string) => {
  if (preferred.startsWith(`${month}-`)) return preferred;
  const today = new Date();
  const localToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return localToday.startsWith(`${month}-`) ? localToday : `${month}-01`;
};

export function AlaskaLiveHost() {
  const [target, setTarget] = useState<Target | null>(null);
  useEffect(() => { opener = setTarget; return () => { opener = null; }; }, []);
  return target ? <AlaskaLiveDialog key={`${target.origin}-${target.destination}-${target.date}`} target={target} onClose={() => setTarget(null)} /> : null;
}

export function AlaskaLiveButton({ target, icon = false, onOpen }: { target: Target; icon?: boolean; onOpen?: () => void }) {
  const { t } = useStore();
  return <button type="button" className={icon ? 'icon-btn' : 'btn btn-sm'} title={t('alaska.checkHint')} aria-label={t('alaska.check')}
    onClick={(event) => { event.stopPropagation(); onOpen?.(); opener?.(target); }}>
    <Radar size={14} />{!icon && t('alaska.check')}
  </button>;
}

function AlaskaLiveDialog({ target, onClose }: { target: Target; onClose: () => void }) {
  const { t, lang } = useStore();
  const [month, setMonth] = useState(target.date.slice(0, 7));
  const [adults, setAdults] = useState(() => Math.min(8, Math.max(1, target.adults ?? 1)));
  const [day, setDay] = useState<string | null>(target.date);
  const [result, setResult] = useState<AlaskaCalendar | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(false);
  const controller = useRef<AbortController | null>(null);

  const run = (date: string, count: number) => {
    controller.current?.abort();
    const c = new AbortController();
    controller.current = c;
    setError(null); setResult(null); setLoading(true);
    const request: AlaskaLiveRequest = { origin: target.origin, destination: target.destination, date, adults: count };
    void post<AlaskaCalendar>('/alaska/live', request, c.signal).then((data) => {
      if (!c.signal.aborted) setResult(data);
    }).catch((e: unknown) => {
      if (!c.signal.aborted) setError(e instanceof Error ? e : new Error(String(e)));
    }).finally(() => { if (!c.signal.aborted) setLoading(false); });
  };
  useEffect(() => {
    const timer = window.setTimeout(() => run(target.date, Math.min(8, Math.max(1, target.adults ?? 1))), 0);
    return () => { window.clearTimeout(timer); controller.current?.abort(); };
  }, []);

  const data: Record<string, DayCell> = {};
  for (const item of result?.days ?? []) {
    if (item.available && item.pointsPerPerson !== undefined && item.usdTaxesPerPerson !== undefined) {
      data[item.date] = {
        value: item.pointsPerPerson, label: fmtMiles(item.pointsPerPerson),
        title: `${fmtDateLong(item.date, lang)} · ${fmtInt(item.pointsPerPerson)} ${t('common.points').toLowerCase()} + ${fmtUsdExact(item.usdTaxesPerPerson)} · ${t('alaska.perPerson')}`,
      };
    }
  }
  const selected = result?.days.find((d) => d.date === day && d.available);
  const fares = (result?.days ?? []).filter((d) => d.available && d.pointsPerPerson !== undefined);
  const best = fares.reduce<typeof fares[number] | undefined>((lowest, current) =>
    !lowest || current.pointsPerPerson! < lowest.pointsPerPerson! ? current : lowest, undefined);
  const bookingUrl = result ? new URL(result.source) : null;
  if (bookingUrl && day) bookingUrl.searchParams.set('OD', day);
  const resultCurrent = result?.month === month && result.adults === adults;
  return <Modal open onClose={onClose} wide title={<span className="route-title"><Radar size={16} /> {t('alaska.title')} · <strong>{target.origin}</strong> → <strong>{target.destination}</strong></span>}
    footer={<><span className="muted small">{t('alaska.disclaimer')}</span><div className="spacer" />
      {bookingUrl && resultCurrent && <a className="btn btn-sm" href={bookingUrl.href} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} />{t('alaska.open')}</a>}</>}>
    <div className="ba-live alaska-live">
      <div className="alaska-toolbar">
        <label className="field alaska-month-field"><span className="field-label">{t('alaska.month')}</span><input className="input" type="month" value={month} disabled={loading} onChange={(e) => { setMonth(e.target.value); setDay(null); }} /></label>
        <label className="field alaska-adults-field"><span className="field-label">{t('alaska.adults')}</span><select className="input" value={adults} disabled={loading} onChange={(e) => setAdults(Number(e.target.value))}>
          {Array.from({ length: 8 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
        </select></label>
        <div className="field alaska-cabin-field"><span className="field-label">{t('common.cabin')}</span><span className="alaska-cabin">{t('cabin.business')}</span></div>
        <button className="btn alaska-search" disabled={loading || !/^\d{4}-\d{2}$/.test(month)} onClick={() => {
          const date = dateForMonth(month, target.date);
          setDay(date); run(date, adults);
        }}><Search size={15} />{t('common.search')}</button>
      </div>
      {loading && <><Spinner label={t('alaska.searching')} /><p className="muted small">{t('alaska.challenge')}</p></>}
      {error && <ErrorBox error={error} onRetry={() => run(dateForMonth(month, target.date), adults)} />}
      {result && resultCurrent && <>
        <div className="alaska-summary">
          <div>
            <span className="alaska-eyebrow">{t('alaska.monthLowest')}</span>
            {best?.pointsPerPerson !== undefined
              ? <div className="alaska-summary-price">{fmtInt(best.pointsPerPerson)} <span>{t('common.points').toLowerCase()}</span></div>
              : <div className="alaska-summary-empty">{t('alaska.noFares')}</div>}
            <span className="muted small">{t('alaska.daysWithFares', { n: fares.length, total: result.days.length })}</span>
          </div>
          <span className="alaska-fetched">{t('alaska.fetched', { date: new Date(result.retrievedAt).toLocaleString(lang === 'es' ? 'es-ES' : 'en-US') })}</span>
        </div>
        <div className="alaska-layout">
          <div className="ba-calendar-panel alaska-calendar">
            <CalendarHeatmap data={data} start={`${month}-01`} end={result.days[result.days.length - 1].date}
              selected={day} onPick={setDay} maxMonths={1} showLegend={false} />
            <p className="alaska-calendar-hint">{t('alaska.calendarHint')}</p>
          </div>
          <div className="alaska-day-panel">
            {selected && selected.pointsPerPerson !== undefined && selected.usdTaxesPerPerson !== undefined ? <>
              <span className="alaska-eyebrow">{t('alaska.selectedFare')}</span>
              <h3>{fmtDateLong(selected.date, lang)}</h3>
              <div className="alaska-selected-price">{fmtInt(selected.pointsPerPerson)} <span>{t('common.points').toLowerCase()}</span></div>
              <div className="alaska-tax">+ {fmtUsdExact(selected.usdTaxesPerPerson)} <span>{t('common.taxes').toLowerCase()}</span></div>
              <span className="muted small">{t('alaska.perPerson')}</span>
              <div className="alaska-day-note">{t('alaska.dayNote')}</div>
            </> : <div className="alaska-placeholder"><CalendarDays size={28} /><strong>{t('alaska.pickDay')}</strong><span>{fares.length ? t('alaska.pickDayHint') : t('alaska.empty')}</span></div>}
          </div>
        </div>
      </>}
      {result && !resultCurrent && <p className="muted small">{t('alaska.changed')}</p>}
    </div>
  </Modal>;
}
