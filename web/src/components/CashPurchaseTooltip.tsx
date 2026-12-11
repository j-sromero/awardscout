import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { get } from '../lib/api.ts';
import { useStore } from '../lib/store.tsx';
import { cashJourneyDuration, purchaseComparison, type CashMatch, type CashFlightRow } from '../lib/cashComparison.ts';
import { fmtDuration } from '../lib/format.ts';
import { AVIOS_PURCHASE_PROGRAMS, type PurchaseOffer } from '../../../server/reference/purchaseOffers.ts';

export function CashPurchaseTooltip({ row, match, warning, children }: { row: CashFlightRow; match: CashMatch; warning?: string; children: React.ReactNode }) {
  const { t, lang, meta } = useStore();
  const [open, setOpen] = useState(false);
  const [offers, setOffers] = useState<PurchaseOffer[] | null>(null);
  const [error, setError] = useState('');
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const trigger = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();
  const show = () => { if (timer.current) clearTimeout(timer.current); setOpen(true); };
  const hide = () => { timer.current = setTimeout(() => setOpen(false), 120); };
  useEffect(() => {
    if (!open) return;
    let active = true;
    setOffers(null); setError('');
    void get<PurchaseOffer[]>('/purchase-offers').then((next) => { if (active) setOffers(next); },
      (e: Error) => { if (active) setError(e.message); });
    const close = () => setOpen(false);
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      active = false;
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  useLayoutEffect(() => {
    if (!open || !trigger.current || !card.current) return;
    const anchor = trigger.current.getBoundingClientRect();
    const box = card.current.getBoundingClientRect();
    setPosition({
      left: Math.max(12, Math.min(anchor.right - box.width, window.innerWidth - box.width - 12)),
      top: Math.max(12, anchor.bottom + box.height + 8 <= window.innerHeight - 12
        ? anchor.bottom + 8 : anchor.top - box.height - 8),
    });
  }, [open, offers, error, lang]);
  const estimate = offers ? purchaseComparison(match, row, offers) : undefined;
  const money = (value: number) => new Intl.NumberFormat(lang, { style: 'currency', currency: 'USD' }).format(value);
  const number = (value: number, digits = 0) => new Intl.NumberFormat(lang, { maximumFractionDigits: digits }).format(value);
  const currency = AVIOS_PURCHASE_PROGRAMS.includes(row.source) ? 'Avios'
    : meta?.programs.find((p) => p.code === row.source)?.currency ?? t('cash.points');
  return <div ref={trigger} className="cash-price" onMouseEnter={show} onMouseLeave={hide}
    onFocus={show} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    aria-describedby={open ? id : undefined}>
    {children}
    {open && createPortal(<div ref={card} id={id} role="tooltip" className="cash-purchase-tooltip" style={position}
      onMouseEnter={show} onMouseLeave={hide}>
      {match.separateTickets && <>
        <p>{t('cash.separateTickets')}</p>
        {match.separateTickets.map((ticket, i) => <div className="cash-purchase-row" key={`${ticket.flightNumber}:${i}`}>
          <a href={ticket.searchUrl} target="_blank" rel="noopener noreferrer">{ticket.flightNumber}</a>
          <strong>{money(ticket.priceUsd)}</strong>
        </div>)}
      </>}
      {!match.identical && <div className="cash-match-summary">
        <p>{t(match.scheduleMismatch ? 'cash.shortSchedule' : 'cash.shortAlternative', { origin: match.offer.segments[0].origin,
        destination: match.offer.segments.at(-1)!.destination, time: match.offer.segments[0].departsAt.slice(11, 16),
        flights: match.offer.segments.map((segment) => segment.flightNumber).join(' → '),
        awardTime: match.trip.departsAt.slice(11, 16), cashTime: match.offer.segments[0].departsAt.slice(11, 16),
        })}</p>
        {!match.scheduleMismatch && <p>{t('cash.shortDurations', { awardFlights: match.trip.flightNumbers.join(' → '),
          awardDuration: fmtDuration(match.trip.durationMin), cashDuration: fmtDuration(cashJourneyDuration(match.offer)) })}</p>}
        {match.connectionUnverified && <p>{t('cash.shortConnection')}</p>}
      </div>}
      {warning && (match.separateTickets
        ? <details className="warn-text small"><summary>{t('cash.throughUnavailable')}</summary>{warning}</details>
        : <p className="warn-text small">{t('cash.partialSearch', { error: warning })}</p>)}
      {error ? <p role="alert" className="warn-text">{error}</p> : !offers ? <p>{t('common.loading')}</p>
        : !estimate ? <p>{t('cash.noPurchaseOffer')}</p> : <>
          <div className="cash-purchase-row"><span>{t('cash.buying', { amount: number(estimate.purchasedPoints), currency, rate: number(100 / estimate.offer.cpm, 2) })}</span><strong>{money(estimate.pointsUsd)}</strong></div>
          <div className="cash-purchase-row"><span>{t('cash.purchaseTaxes')}{estimate.estimatedTaxes ? ` (${t('cash.estimated')})` : ''}</span><strong>{estimate.taxesUsd === undefined ? t('cash.unknown') : `${estimate.approximateFx ? '≈ ' : ''}${money(estimate.taxesUsd)}`}</strong></div>
          <div className="cash-purchase-total"><span>{t('cash.purchaseTotal')}</span><strong>{estimate.totalUsd === undefined ? t('cash.unknown') : money(estimate.totalUsd)}</strong>
            <span className={`tag ${estimate.savingsPct !== undefined && estimate.savingsPct >= 0 ? 'cash-purchase-saving' : ''}`}>
              {estimate.savingsPct === undefined ? t('cash.savingsUnknown') : estimate.savingsPct >= 0
                ? t('cash.purchaseDiscount', { percent: number(estimate.savingsPct, 1) })
                : t('cash.purchaseMore', { percent: number(-estimate.savingsPct, 1) })}</span></div>
          <p className="cash-purchase-note">{estimate.offer.promotion}{estimate.existingPoints > 0
            ? ` · ${t('cash.shortBoost', { amount: number(estimate.existingPoints) })}` : ''}</p>
          <p className="cash-purchase-note">{t('cash.shortEstimate')}{!match.identical ? ` ${t('cash.shortAlternativeFees')}` : ''}</p>
        </>}
    </div>, document.body)}
  </div>;
}
