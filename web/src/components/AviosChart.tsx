import { useStore } from '../lib/store.tsx';
import { fmtInt, fmtMiles, cls, programShort } from '../lib/format.ts';
import { get } from '../lib/api.ts';
import { ProgramIcon } from './ui.tsx';
import { purchaseEstimate, purchaseEstimates, type PurchaseOffer } from '../../../server/reference/purchaseOffers.ts';
import type { RowChart, Season } from '../lib/types.ts';

export function SeasonTag({ season, inferred, small }: { season: Season | null | undefined; inferred?: boolean; small?: boolean }) {
  const { t } = useStore();
  if (!season) return null;
  const label = season === 'peak' ? 'av.peak' : 'av.offPeak';
  const shortLabel = season === 'peak' ? 'av.peakShort' : 'av.offShort';
  return (
    <span className={cls('tag', season === 'peak' ? 'season-peak' : 'season-off', small && 'tag-xs')} title={inferred ? t('av.seasonInferred') : small ? t(label) : undefined}>
      {t(small ? shortLabel : label)}{inferred ? '*' : ''}
    </span>
  );
}

export function ChartVsBadge({ chart }: { chart: RowChart }) {
  const { t } = useStore();
  if (chart.vs === 'below') return <span className="tag chart-below" title={t('av.belowHint', { n: fmtInt(-chart.diff) })}>{t('av.belowChart')}</span>;
  if (chart.vs === 'above') return <span className="tag chart-above" title={t('av.aboveHint', { n: fmtInt(chart.diff) })}>{t('av.aboveChart')}</span>;
  return null;
}

export function MilesWithChart({ miles, chart: suppliedChart, source, parts }: {
  miles: number; chart?: RowChart; source?: string; parts?: { source: string; miles: number }[];
}) {
  const { t, lang } = useStore();
  const [offers, setOffers] = useState<PurchaseOffer[] | null>(null);
  const [error, setError] = useState('');
  const chart = suppliedChart && !suppliedChart.partner ? suppliedChart : undefined;
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const trigger = useRef<HTMLSpanElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();
  const show = () => {
    if (timer.current) clearTimeout(timer.current);
    setOpen(true);
  };
  const hide = () => { timer.current = setTimeout(() => setOpen(false), 120); };

  useLayoutEffect(() => {
    if (!open || !trigger.current || !card.current) return;
    const anchor = trigger.current.getBoundingClientRect();
    const box = card.current.getBoundingClientRect();
    setPosition({
      left: Math.max(12, Math.min(anchor.right - box.width, window.innerWidth - box.width - 12)),
      top: Math.max(12, anchor.bottom + box.height + 8 <= window.innerHeight - 12
        ? anchor.bottom + 8 : anchor.top - box.height - 8),
    });
  }, [open, chart, offers, error, t]);

  useEffect(() => {
    if (!open || (!source && !parts)) return;
    let active = true;
    setOffers(null); setError('');
    void get<PurchaseOffer[]>('/purchase-offers').then(
      (next) => { if (active) setOffers(next); },
      (e: Error) => { if (active) setError(e.message); },
    );
    return () => { active = false; };
  }, [open, source, !!parts]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  if (!chart && !source && !parts) return <span className="miles">{fmtInt(miles)}</span>;
  const seasonal = chart?.peak !== undefined && chart.peak !== chart.off;
  const estimate = offers && source ? purchaseEstimate(source, miles, offers) : undefined;
  const combined = offers && parts ? purchaseEstimates(parts, offers) : undefined;
  const money = (value: number) => new Intl.NumberFormat(lang, { style: 'currency', currency: 'USD' }).format(value);
  return (
    <>
      <span ref={trigger} className="miles miles-chart-trigger" tabIndex={0} aria-describedby={open ? id : undefined}
        onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={() => setOpen(false)}>
        {parts ? fmtMiles(miles) : fmtInt(miles)}
      </span>
      {open && createPortal(
        <div ref={card} id={id} role="tooltip" className="avios-hover-card" style={position}
          onMouseEnter={show} onMouseLeave={hide}>
          {source && <div>
            <div className="avios-hover-comparison"><span>{t('offers.buyMiles', { n: fmtInt(estimate?.purchasedPoints ?? miles) })}</span>
              {estimate && <b>{money(estimate.pointsUsd)}</b>}</div>
            {error ? <p className="warn-text" role="alert">{error}</p> : !offers ? <p>{t('common.loading')}</p>
              : !estimate ? <p>{t('cash.noPurchaseOffer')}</p> : <>
                <p className="small">{estimate.offer.promotion} · {estimate.offer.cpm.toLocaleString(lang, { maximumFractionDigits: 2 })} {t('offers.usdCpm')}</p>
                {estimate.existingPoints > 0 && <p className="small">{t('cash.shortBoost', { amount: fmtInt(estimate.existingPoints) })}</p>}
              </>}
          </div>}
          {parts && <div className="purchase-summary">
            <div className="purchase-summary-total"><span>{t('offers.purchaseTotal')}</span>
              {combined && <strong>{combined.totalUsd !== undefined ? money(combined.totalUsd) : '—'}</strong>}</div>
            {error ? <p className="warn-text" role="alert">{error}</p> : !combined ? <p>{t('common.loading')}</p> : <>
              {combined.groups.map(({ source: program, miles: amount, estimate: group }) => <div className="purchase-summary-group" key={program}>
                <div className="purchase-summary-program">
                  <ProgramIcon code={program} />
                  <span>{program === 'british' ? 'Avios' : programShort(program)}{combined.groups.length > 1 ? ` · ${fmtInt(amount)}` : ''}</span>
                  {combined.groups.length > 1 && group && <strong>{money(group.pointsUsd)}</strong>}
                </div>
                {group ? <>
                  <p className="purchase-summary-detail">{group.offer.promotion} · {t('offers.shortRate', { rate: group.offer.cpm.toLocaleString(lang, { maximumFractionDigits: 2 }) })}</p>
                  {group.existingPoints > 0 && <p className="purchase-summary-detail">{t('offers.buyAvios', { n: fmtInt(group.purchasedPoints) })}</p>}
                  {group.existingPoints > 0 && <p className="purchase-summary-detail">{t('cash.shortBoost', { amount: fmtInt(group.existingPoints) })}</p>}
                </> : <p className="purchase-summary-detail warn-text">{t('cash.noPurchaseOffer')}</p>}
              </div>)}
            </>}
          </div>}
          {chart && <>
          <div className="avios-hover-heading"><BookOpen size={16} /><span>{chart.shortName}<small>{t('res.awardChart')}</small></span><SeasonTag season={chart.season} inferred={chart.seasonFrom === 'price'} small /></div>
          <div className="avios-hover-route"><span>{chart.route.join(' → ')}</span><small>{chart.band} · {fmtInt(chart.distance)} mi</small></div>
          <div className="avios-hover-rates">
            <div className={cls('avios-hover-rate', (!seasonal || chart.season === 'off') && 'active')}>
              <span>{t(seasonal ? 'av.offPeak' : 'res.fixedPrice')}</span><strong>{fmtInt(chart.off)}</strong><small>Avios</small>
            </div>
            {seasonal && <div className={cls('avios-hover-rate', chart.season === 'peak' && 'active')}>
              <span>{t('av.peak')}</span><strong>{fmtInt(chart.peak!)}</strong><small>Avios</small>
            </div>}
          </div>
          {chart.fare && <span className="tag muted">{chart.fare}</span>}
          <div className="avios-hover-comparison"><ArrowRight size={14} /><span>{t('av.searchPrice')}</span><b>{fmtInt(miles)} Avios</b></div>
          <div className="avios-hover-note"><Info size={13} /><span>{t('av.chartReferenceOnly')}</span></div>
          </>}
        </div>, document.body,
      )}
    </>
  );
}

/** Aligned reference prices, separate from the fare returned by the search. */
export function ChartRates({ chart }: { chart: RowChart }) {
  const { t } = useStore();
  const seasonal = chart.peak !== undefined && chart.peak !== chart.off;
  const title = t('av.chartTip', {
    chart: chart.shortName, band: chart.band, dist: fmtInt(chart.distance), route: chart.route.join(' → '),
    off: fmtInt(chart.off), peak: chart.peak !== undefined ? fmtInt(chart.peak) : '—',
  });
  return (
    <div className="chart-rates" title={title}>
      <div className={cls('chart-rate', (!seasonal || chart.season === 'off') && 'cur')}>
        <span>{t(seasonal ? 'av.offShort' : 'res.fixedPrice')}</span><b>{fmtInt(chart.off)}</b>
      </div>
      {seasonal && <div className={cls('chart-rate', chart.season === 'peak' && 'cur')}>
        <span>{t('av.peakShort')}</span><b>{fmtInt(chart.peak!)}</b>
      </div>}
      {chart.fare && <span className="chart-fare">{chart.fare}</span>}
    </div>
  );
}

/** Full sentence used in the trip-details header. */
export function ChartDetail({ chart }: { chart: RowChart }) {
  const { t, navigate } = useStore();
  if (chart.partner) return null;
  return (
    <div className="chart-detail">
      <span className="muted small">
        {t('av.chartDetail', { chart: chart.shortName, route: chart.route.join(' → '), dist: fmtInt(chart.distance), band: chart.band })}
      </span>
      {chart.fare && <span className="tag muted">{chart.fare}</span>}
      <span className="chart-price cur-off">{t('av.offPeak')} <b>{fmtInt(chart.off)}</b></span>
      {chart.peak !== undefined && chart.peak !== chart.off && <span className="chart-price">{t('av.peak')} <b>{fmtInt(chart.peak)}</b></span>}
      <SeasonTag season={chart.season} inferred={chart.seasonFrom === 'price'} />
      <ChartVsBadge chart={chart} />
      <button className="btn btn-sm btn-ghost" onClick={() => navigate(`/avios?from=${chart.route[0]}&to=${chart.route[chart.route.length - 1]}`)}>{t('av.openCalc')}</button>
    </div>
  );
}
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, BookOpen, Info } from 'lucide-react';
