import { useEffect, useState } from 'react';
import { ArrowRight, Clock, Plane, Info } from 'lucide-react';
import { get } from '../lib/api.ts';
import { useAsync, useStore } from '../lib/store.tsx';
import { dayOffset, fmtDate, fmtDuration, fmtMiles, fmtMoney, fmtUsdExact, localDate, localTime } from '../lib/format.ts';
import { layoverDuration } from '../lib/flightDuration.ts';
import { selectDetailTrips } from '../lib/tripSelection.ts';
import { cashRowKey } from '../lib/cashComparison.ts';
import { awardTax, type AwardTax } from '../lib/awardTaxes.ts';
import type { FlightRow, TripDetailsResponse, TripSummary } from '../lib/types.ts';
import { CashPrice, useCashComparisons } from './CashComparison.tsx';
import { ErrorBox, ProgramBadge, Spinner } from './ui.tsx';
import { useQatarFees } from '../lib/qatarFees.ts';
import { QATAR_FEE_SOURCE } from '../../../server/reference/qatarFees.ts';

interface LegProps { row: FlightRow; minSeats: number; maxStops?: number; minCabinPct?: number; onTax?: (tax: AwardTax | undefined) => void }

export function RoundTripDetails({ out, ret, onTaxes, ...filters }: Omit<LegProps, 'row' | 'onTax'> & { out: FlightRow; ret: FlightRow; onTaxes?: (leg: 'out' | 'ret', tax: AwardTax | undefined) => void }) {
  const { t, lang } = useStore();
  return <div className="combo-details">
    <div className="combo-details-legs">
      {([['res.outbound', out, 'out'], ['res.return', ret, 'ret']] as const).map(([label, row, leg]) =>
        <section className="combo-leg-card" aria-label={t(label)} key={label}>
          <header className="combo-leg-header"><span className="combo-leg-label"><Plane size={14} />{t(label)}<span>{fmtDate(row.date, lang)}</span></span><ProgramBadge code={row.source} /></header>
          <LegDetails row={row} {...filters} onTax={(tax) => onTaxes?.(leg, tax)} />
        </section>)}
    </div>
    <p className="combo-details-note"><Info size={13} /><span>{t('res.comboCashHint')}</span></p>
  </div>;
}

function LegDetails({ row, minSeats, maxStops, minCabinPct, onTax }: LegProps) {
  const { t } = useStore();
  const [selected, setSelected] = useState('');
  const { data, error, loading, reload } = useAsync(
    () => (row.trips?.length && row.trips.every((trip) => trip.segments?.length)) || row.liveObservation
      ? Promise.resolve({ trips: row.trips ?? [] })
      : get<TripDetailsResponse>(`/trips/${encodeURIComponent(row.availabilityId)}?cabin=${row.cabin}${minCabinPct == null ? '' : `&mixedCabinPct=${minCabinPct}`}`),
    [row],
  );
  const candidates = selectDetailTrips(data?.trips ?? [], row.cabin, minSeats).trips.filter((trip) =>
    trip.miles === row.miles && (maxStops == null || trip.stops <= maxStops)
    && (minCabinPct == null || trip.mixedCabinPct == null || trip.mixedCabinPct >= minCabinPct));
  const fees = useQatarFees(row, candidates);
  const trips = fees.trips;
  const trip = trips.find((candidate) => candidate.id === selected) ?? trips[0];
  const taxes = trip ? awardTax(row, trip) : undefined;
  useEffect(() => { if (!loading) onTax?.(taxes); }, [loading, taxes?.amount, taxes?.currency, taxes?.estimated, onTax]);
  return <>
    {loading && <Spinner size={13} label={t('res.loadingTrips')} />}
    {error && <ErrorBox error={error} onRetry={reload} />}
    {fees.loading && <Spinner size={13} label={t('qfees.loading')} />}
    {fees.error && <ErrorBox error={fees.error} onRetry={fees.reload} />}
    {(fees.unavailable || trips.some((trip) => trip.qatarFee)) && <p className="muted small">
      {t(fees.unavailable ? 'qfees.unavailable' : 'qfees.note')} {' '}
      <a href={QATAR_FEE_SOURCE} target="_blank" rel="noopener noreferrer">AwardsPlanner</a>
    </p>}
    {!loading && !error && <>
      {!trip ? <p className="muted small">{t('res.noTrips')}</p> : <>
        {trips.length > 1 && <select className="input" aria-label={`${row.origin} → ${row.destination} · ${t('common.details')}`}
          value={trip.id} onChange={(e) => setSelected(e.target.value)}>
          {trips.map((candidate) => <option key={candidate.id} value={candidate.id}>
            {localTime(candidate.departsAt)} · {candidate.flightNumbers.join(' / ')} · {fmtDuration(candidate.durationMin)}
          </option>)}
        </select>}
        <ItineraryDetails key={trip.id} row={row} trip={trip} minSeats={minSeats} maxStops={maxStops} minCabinPct={minCabinPct} />
      </>}
    </>}
  </>;
}

function ItineraryDetails({ row, trip, minSeats, maxStops, minCabinPct }: LegProps & { trip: TripSummary }) {
  const { t } = useStore();
  const cashRow = { ...row, trips: [trip] };
  const cash = useCashComparisons([cashRow], minSeats, maxStops, minCabinPct);
  const key = cashRowKey(cashRow, minSeats, maxStops, minCabinPct);
  const arrivalOffset = dayOffset(localDate(trip.departsAt), localDate(trip.arrivesAt));
  const taxes = awardTax(row, trip);
  return <div className="combo-itinerary">
    <div className="combo-journey">
      <div className="combo-endpoint"><strong>{row.origin}</strong><span>{localTime(trip.departsAt)}</span></div>
      <div className="combo-journey-duration"><span><Clock size={12} />{fmtDuration(trip.durationMin)}</span><div className="combo-route-line"><ArrowRight size={14} /></div><small>{trip.stops === 0 ? t('common.nonstop') : trip.connections.join(' · ')}</small></div>
      <div className="combo-endpoint"><strong>{row.destination}</strong><span title={localDate(trip.arrivesAt)}>{localTime(trip.arrivesAt)}{arrivalOffset !== 0 && <sup className="plus-day">{arrivalOffset > 0 ? '+' : ''}{arrivalOffset}</sup>}</span></div>
    </div>
    {trip.segments?.length ? <ol>
      {trip.segments.map((segment, i, segments) => {
        const next = segments[i + 1];
        const layover = next ? layoverDuration(segment, next) : undefined;
        return <li key={`${segment.flightNumber}:${i}`}>
          <div className="combo-segment"><span className="mono">{segment.flightNumber}</span><span>{segment.origin} <ArrowRight size={11} /> {segment.destination}</span><span>{fmtDuration(segment.durationMin)}</span></div>
          {next && <span className="combo-layover"><Clock size={11} />{t('res.layover')} · {segment.destination}<strong>{layover == null ? t('res.notProvided') : fmtDuration(layover)}</strong></span>}
        </li>;
      })}
    </ol> : <span className="muted small">{trip.flightNumbers.join(' / ')} · {t('res.segmentTimesUnknown')}</span>}
    <div className="combo-cash">
      <div className="combo-award-price"><strong>{fmtMiles(trip.miles)} {t('common.miles').toLowerCase()}</strong>
        <span className="muted">+ {taxes ? `${taxes.estimated ? `(${t('cash.estimated')}) ` : ''}${taxes.currency === 'USD' && taxes.estimated ? fmtUsdExact(taxes.amount) : fmtMoney(taxes.amount, taxes.currency)}` : t('sl.taxesUnknown')}</span>
      </div>
      <div className="combo-cash-price"><span>{t('cash.price')}</span><CashPrice row={cashRow} comparison={cash.comparisons[key]}
        onCheck={() => cash.checkRow(cashRow)} loading={cash.loadingKeys.includes(key)} disabled={!!cash.progress} /></div>
    </div>
  </div>;
}
