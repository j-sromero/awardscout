import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, ChevronDown, ChevronRight, Clock, GitFork, Search, Users } from 'lucide-react';
import { post } from '../lib/api.ts';
import { useStore } from '../lib/store.tsx';
import {
  airlineName, cls, dayOffset, fmtDate, fmtDuration, fmtMiles, fmtMoney, fmtUsd, localDate, localTime, programShort, relTime,
} from '../lib/format.ts';
import { CabinBadge, CarrierIcon, ErrorBox, Field, Spinner } from './ui.tsx';
import { PROGRAM_HUBS } from '../../../server/reference/hubs.ts';
import { QATAR_FEE_SOURCE } from '../../../server/reference/qatarFees.ts';
import type { HubAlternative, HubAlternativesResult, HubLeg } from '../../../server/hubAlternatives.ts';
import type { FlightSearchResult } from '../lib/types.ts';

function legCarrierCode(leg: HubLeg): string {
  const fromCarriers = leg.trip.carriers[0];
  if (fromCarriers) return fromCarriers.toUpperCase();
  const fn = leg.trip.flightNumbers[0] ?? '';
  const m = fn.match(/^([A-Z0-9]{2})\d/i);
  return m ? m[1].toUpperCase() : '';
}

function HubAlternativeCard({
  alternative,
  maxTaxes,
  legLink,
}: {
  alternative: HubAlternative;
  maxTaxes?: number;
  legLink: (leg: HubLeg) => string;
}) {
  const { t, lang } = useStore();
  const [open, setOpen] = useState(false);
  const [first, second] = alternative.legs;
  const carriers = [...new Set(alternative.legs.map(legCarrierCode).filter(Boolean))];
  const exactTaxTitle = alternative.taxesUsd !== undefined
    ? `${alternative.taxesEstimated ? `${t('hub.estimated')} ` : '≈ '}${alternative.taxesUsd.toFixed(2)} USD`
    : t('hub.taxUnknown');

  const renderLeg = (leg: HubLeg, index: number) => {
    const carrier = legCarrierCode(leg);
    const plus = dayOffset(localDate(leg.trip.departsAt), localDate(leg.trip.arrivesAt));
    const taxTitle = leg.tax
      ? `${leg.tax.estimated ? `${t('hub.estimated')} ` : ''}${leg.tax.amount.toFixed(2)} ${leg.tax.currency}`
      : t('hub.taxUnknown');
    return (
      <div className="hub-leg" key={`${index}:${leg.trip.id}`}>
        <div className="hub-leg-airline" title={carrier ? airlineName(carrier) : undefined}>
          <CarrierIcon code={carrier} className="hub-carrier-icon" fallbackLabel={carrier || undefined} />
          <div className="hub-leg-flight">
            <span className="mono hub-flight-num">{leg.trip.flightNumbers.join(' · ')}</span>
            <span className="hub-leg-date muted">{fmtDate(leg.trip.departsAt, lang)}</span>
          </div>
        </div>
        <div className="hub-leg-schedule">
          <div className="hub-leg-times">
            <span className="hub-ap mono">{leg.origin}</span>
            <strong>{localTime(leg.trip.departsAt)}</strong>
            <ArrowRight size={13} className="hub-arrow" />
            <span className="hub-ap mono">{leg.destination}</span>
            <strong>{localTime(leg.trip.arrivesAt)}</strong>
            {plus > 0 && <sup className="plus-day">+{plus}</sup>}
          </div>
          <div className="hub-leg-sub muted">
            <span>{fmtDuration(leg.trip.durationMin)}</span>
            <span>·</span>
            <span>{t('hub.seen', { age: relTime(leg.updatedAt, lang) })}</span>
          </div>
        </div>
        <div className="hub-leg-cost">
          <span className="hub-leg-miles">{fmtMiles(leg.trip.miles)}</span>
          <span className={cls('hub-leg-tax', !leg.tax && 'unknown')} title={taxTitle}>
            {leg.tax
              ? leg.tax.estimated
                ? `~${fmtUsd(leg.tax.amount)} ${t('hub.estShort')}`
                : `+${fmtMoney(leg.tax.amount, leg.tax.currency)}`
              : t('hub.taxUnknown')}
          </span>
        </div>
        <div className="hub-leg-actions">
          <span className="seats-pill" title={t('hub.seats', { n: leg.trip.seats })}>{leg.trip.seats}</span>
          <a className="btn btn-xs btn-ghost hub-leg-link" href={legLink(leg)}>
            <Search size={12} />{t('hub.viewLeg')}
          </a>
        </div>
      </div>
    );
  };

  return (
    <div className={cls('hub-card', open && 'open')}>
      <button type="button" className="hub-card-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="hub-chevron">{open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</span>
        <CabinBadge cabin={first.trip.cabin} short />
        <span className="hub-carriers">
          {carriers.map((c) => (
            <CarrierIcon key={c} code={c} className="hub-carrier-icon" fallbackLabel={c} />
          ))}
        </span>
        <span className="hub-route mono">
          <span>{first.origin}</span>
          <ArrowRight size={12} className="hub-arrow" />
          <span className="hub-hub-pill">{alternative.hub}</span>
          <ArrowRight size={12} className="hub-arrow" />
          <span>{second.destination}</span>
        </span>
        <span className="hub-metrics">
          <span className="hub-metric"><Clock size={12} />{fmtDuration(alternative.durationMin)}</span>
          <span className="hub-layover-pill">{t('hub.layover', { time: fmtDuration(alternative.layoverMin) })}</span>
          <span className="hub-metric"><Users size={12} />{t('hub.seats', { n: alternative.seats })}</span>
        </span>
        <span className="hub-price">
          <span className="hub-miles">{fmtMiles(alternative.miles)}</span>
          <span className={cls('hub-tax', alternative.taxesUsd === undefined && 'unknown')} title={exactTaxTitle}>
            {alternative.taxesUsd === undefined
              ? t('hub.taxUnknown')
              : alternative.taxesEstimated
                ? `+ ~${fmtUsd(alternative.taxesUsd)} ${t('hub.estShort')}`
                : `+ ≈ ${fmtUsd(alternative.taxesUsd)}`}
          </span>
        </span>
      </button>
      {open && (
        <div className="hub-card-body">
          {alternative.taxesUsd === undefined && maxTaxes != null && (
            <div className="hub-inline-warn">
              <AlertTriangle size={13} />
              <span>{t('hub.taxLimitUnknown')}</span>
            </div>
          )}
          <div className="hub-legs">
            {renderLeg(first, 0)}
            <div className="hub-transfer">
              <span className="hub-transfer-line" />
              <span className="hub-transfer-pill">
                <AlertTriangle size={11} />
                {t('hub.layover', { time: fmtDuration(alternative.layoverMin) })} · <span className="mono">{alternative.hub}</span> · {t('hub.separate')}
              </span>
              <span className="hub-transfer-line" />
            </div>
            {renderLeg(second, 1)}
          </div>
        </div>
      )}
    </div>
  );
}

export function HubAlternatives({ result, disabled }: { result: FlightSearchResult; disabled: boolean }) {
  const { t, refreshQuota } = useStore();
  const q = result.query;
  const programs = PROGRAM_HUBS.filter((entry) => (!q.sources?.length || q.sources.includes(entry.program)) && !q.excludeSources?.includes(entry.program));
  const [program, setProgram] = useState<string>(programs[0]?.program ?? '');
  const [date, setDate] = useState(result.resolved.startDate);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [data, setData] = useState<HubAlternativesResult | null>(null);
  const running = useRef(false), mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  if (q.roundTrip || q.directOnly || q.maxStops === 0 || !programs.length) return null;

  const run = async () => {
    if (running.current || disabled || !program || !date) return;
    running.current = true; setBusy(true); setError(null); setData(null);
    try {
      const response = await post<HubAlternativesResult>('/search/hubs', {
        query: { ...q, startDate: date, endDate: date }, program,
      });
      if (mounted.current) setData(response);
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e : new Error(String(e)));
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
      try { await refreshQuota(); }
      catch (e) { if (mounted.current) setError(e instanceof Error ? e : new Error(String(e))); }
    }
  };
  const legLink = (leg: HubLeg) => `#/search?q=${encodeURIComponent(JSON.stringify({
    origins: [leg.origin], destinations: [leg.destination], sources: [program],
    startDate: leg.trip.departsAt.slice(0, 10), endDate: leg.trip.departsAt.slice(0, 10),
    cabins: [leg.trip.cabin], minSeats: q.minSeats ?? 1, directOnly: true, maxDataAgeHours: q.maxDataAgeHours,
  }))}&run=1`;

  const hasEstimated = !!data?.alternatives.some((a) => a.taxesEstimated);

  return (
    <section className="hub-alternatives">
      <div className="hub-head">
        <div className="hub-head-info">
          <div className="hub-title-row">
            <GitFork size={16} className="hub-icon" />
            <h3>{t('hub.title')}</h3>
            <span className="tag warn">{t('hub.separate')}</span>
          </div>
          <p className="hub-hint muted small">{t('hub.hint')}</p>
        </div>
        <div className="hub-controls">
          <Field label={t('hub.program')}>
            <select className="input" value={program} disabled={busy || disabled} onChange={(e) => { setProgram(e.target.value); setData(null); setError(null); }}>
              {programs.map((entry) => <option key={entry.program} value={entry.program}>{programShort(entry.program)} · {entry.hubs.map((hub) => hub.code).join(' / ')}</option>)}
            </select>
          </Field>
          <Field label={t('hub.departure')}>
            <input className="input" type="date" min={result.resolved.startDate} max={result.resolved.endDate} value={date} disabled={busy || disabled}
              onChange={(e) => { setDate(e.target.value); setData(null); setError(null); }} />
          </Field>
          <button
            type="button"
            className="btn btn-primary btn-sm hub-run-btn"
            disabled={busy || disabled || !date || date < result.resolved.startDate || date > result.resolved.endDate}
            onClick={() => void run()}
          >
            {busy ? <Spinner size={13} /> : <Search size={13} />}
            {t('hub.search')}
          </button>
        </div>
      </div>

      <div className="hub-notice">
        <AlertTriangle size={14} className="hub-notice-icon" />
        <span>{t('hub.warning')}</span>
      </div>

      {error && <ErrorBox error={error} />}

      {data && (
        <div role="status" className="hub-status">
          <span className="hub-status-main">{t('hub.summary', { n: data.alternatives.length, total: data.total, calls: data.calls })}</span>
          {!!data.skippedTrips && <span className="hub-status-skipped muted">{t('hub.skipped', { n: data.skippedTrips })}</span>}
        </div>
      )}

      {data?.incomplete && (
        <div className="hub-inline-warn">
          <AlertTriangle size={13} />
          <span>{t('hub.incomplete')}</span>
        </div>
      )}

      {!!data?.feeErrors?.length && (
        <div className="hub-inline-warn" role="alert">
          <AlertTriangle size={13} />
          <span>{t('hub.feeErrors')} {data.feeErrors.map((err) => `${err.route}: ${err.message}`).join(' · ')}</span>
        </div>
      )}

      {data && !data.alternatives.length && (
        <div className="hub-empty muted small">{t('hub.empty')}</div>
      )}

      {!!data?.alternatives.length && (
        <>
          <div className="hub-list">
            {data.alternatives.map((alternative) => (
              <HubAlternativeCard
                key={alternative.key}
                alternative={alternative}
                maxTaxes={q.maxTaxes}
                legLink={legLink}
              />
            ))}
          </div>
          <div className="hub-footnotes muted small">
            <span>{t('hub.perPassenger')}</span>
            {hasEstimated && (
              <span>
                {t('hub.feeEstimate')}{' '}
                <a href={QATAR_FEE_SOURCE} target="_blank" rel="noopener noreferrer">AwardsPlanner</a>.
              </span>
            )}
          </div>
        </>
      )}
    </section>
  );
}
