import { useState } from 'react';
import { ExternalLink, Copy, Star, Eye, LineChart, ChevronDown, ChevronRight, Plane, Clock } from 'lucide-react';
import { get, post } from '../lib/api.ts';
import { useAsync, useStore, airportCity } from '../lib/store.tsx';
import {
  fmtDateLong, fmtDuration, fmtMiles, fmtMoney, fmtUsd, fmtUsdExact, fmtTaxText, localTime, localDate, dayOffset, airlineName, programName, cls,
} from '../lib/format.ts';
import { Modal, Spinner, ErrorBox, CabinBadge, ProgramBadge, Empty, copyText } from './ui.tsx';
import type { Cabin, FlightRow, TripDetailsResponse, TripSummary, TripSegment } from '../lib/types.ts';
import type { ScheduleResult } from '../../../server/flightSchedules.ts';
import { ChartDetail } from './AviosChart.tsx';
import { BaLiveButton, BA_LIVE_SOURCES, FinnairAwardLink } from './BaLive.tsx';
import { AlaskaLiveButton } from './AlaskaLive.tsx';
import { bookingLinksForFlight } from '../../../server/bookingLinks.ts';
import { SeatsLiveButton } from './SeatsLive.tsx';
import { selectDetailTrips } from '../lib/tripSelection.ts';
import { layoverDuration } from '../lib/flightDuration.ts';
import { awardTax } from '../lib/awardTaxes.ts';
import { useQatarFees } from '../lib/qatarFees.ts';
import { QATAR_FEE_SOURCE } from '../../../server/reference/qatarFees.ts';
import { CashPrice, useCashComparisons } from './CashComparison.tsx';
import { cashRowKey, type CashFlightRow } from '../lib/cashComparison.ts';

export interface DetailsTarget {
  availabilityId: string; cabin?: Cabin; minSeats?: number; maxStops?: number; minCabinPct?: number; row?: Partial<FlightRow> & { origin: string; destination: string; date: string; source: string };
}

export function TripDetailsModal({ target, onClose, onWatch }: { target: DetailsTarget | null; onClose: () => void; onWatch?: (row: DetailsTarget['row']) => void }) {
  return (
    <Modal open={!!target} onClose={onClose} wide title={target?.row ? <RouteTitle row={target.row} /> : 'Flight details'}>
      {target && <TripDetailsBody target={target} onWatch={onWatch} onClose={onClose} />}
    </Modal>
  );
}

function RouteTitle({ row }: { row: NonNullable<DetailsTarget['row']> }) {
  const { lang } = useStore();
  return (
    <span className="route-title">
      <strong>{row.origin}</strong> <Plane size={14} /> <strong>{row.destination}</strong>
      <span className="muted"> · {fmtDateLong(row.date, lang)}</span>
    </span>
  );
}

export function TripDetailsBody({ target, onWatch, onClose, inline, preload }: { target: DetailsTarget; onWatch?: (row: DetailsTarget['row']) => void; onClose?: () => void; inline?: boolean; preload?: Pick<TripDetailsResponse, 'trips' | 'bookingLinks'> }) {
  const { t, toast, navigate, invalidate } = useStore();
  const { data, error, loading, reload } = useAsync(
    () => (preload ? Promise.resolve(preload) : target.row?.liveObservation
      ? Promise.resolve({ trips: target.row.trips ?? [], bookingLinks: [] })
      : get<TripDetailsResponse>(`/trips/${encodeURIComponent(target.availabilityId)}${target.cabin ? `?cabin=${target.cabin}` : ''}`)),
    [target.availabilityId, target.cabin, preload, target.row],
  );
  const selected = data ? selectDetailTrips(data.trips, target.cabin ?? target.row?.cabin, target.minSeats, target.maxStops) : undefined;
  const fees = useQatarFees(target.row, selected?.trips ?? []);
  const selection = data ? selectDetailTrips(fees.trips, target.cabin ?? target.row?.cabin, target.minSeats, target.maxStops) : undefined;
  const best = selection?.cheapest;
  const row = target.row && best ? {
    ...target.row, miles: best.miles, taxes: best.taxes, taxesCurrency: best.taxesCurrency,
    taxesUsd: undefined,
    seats: best.seats,
    liveObservation: target.row.liveObservation ? {
      ...target.row.liveObservation,
      taxes: best.taxesKnown === false ? undefined : `+ ${fmtMoney(best.taxes, best.taxesCurrency)}`,
    } : undefined,
  } : target.row;
  const showSummaryPrice = !!best;
  const bestTaxes = best && target.row ? awardTax(target.row, best) : undefined;
  const bookingLinks = data ? bookingLinksForFlight(data.bookingLinks, row && { ...row, cabin: target.cabin ?? row.cabin, minSeats: target.minSeats }) : [];

  const saveFav = async () => {
    await post('/favorites', { id: `flight:${row?.key ?? target.availabilityId}:${target.cabin ?? ''}`, kind: 'flight', data: { ...row, availabilityId: target.availabilityId, cabin: target.cabin ?? row?.cabin, bookingMinSeats: target.minSeats } });
    invalidate();
    toast(t('common.saved'), 'success');
  };

  return (
    <div className={cls('details', inline && 'details-inline')}>
      {row && (
        <div className="details-hero">
          <div className="details-hero-main">
            <div className="details-hero-program">
              <ProgramBadge code={row.source} full />
              {(target.cabin ?? row.cabin) && <CabinBadge cabin={(target.cabin ?? row.cabin)!} />}
            </div>
            {showSummaryPrice && (
              <div className="details-hero-price">
                {row.miles != null && <span className="big-miles">{fmtMiles(row.miles)} <small>{t('common.miles').toLowerCase()}</small></span>}
                <span className="muted">{best
                  ? bestTaxes ? `+ ${bestTaxes.estimated ? `(${t('cash.estimated')}) ` : ''}${bestTaxes.estimated ? fmtUsdExact(bestTaxes.amount) : fmtMoney(bestTaxes.amount, bestTaxes.currency)}` : t('sl.taxesUnknown')
                  : row.liveObservation ? row.liveObservation.taxes != null ? fmtTaxText(row.liveObservation.taxes) : t('sl.taxesUnknown') : row.taxesUsd != null ? `+ ${fmtUsd(row.taxesUsd)}` : ''}</span>
                {row.seats ? <span className="muted">· {row.seats} {t(row.seats === 1 ? 'common.seat' : 'common.seats').toLowerCase()}</span> : null}
              </div>
            )}
          </div>
          <div className="details-hero-actions">
            <button className="btn btn-sm" onClick={saveFav}><Star size={14} />{t('common.favorite')}</button>
            {onWatch && <button className="btn btn-sm" onClick={() => onWatch(row)}><Eye size={14} />{t('common.watch')}</button>}
            {BA_LIVE_SOURCES.has(row.source) && (
              <BaLiveButton onOpen={onClose} target={{ origin: row.origin, destination: row.destination, date: row.date, cabin: target.cabin ?? row.cabin, ...(row.miles != null ? { seen: { miles: row.miles, date: row.date, program: row.source } } : {}) }} />
            )}
            {row.source === 'alaska' && <AlaskaLiveButton onOpen={onClose} target={{ origin: row.origin, destination: row.destination, date: row.date, adults: target.minSeats }} />}
            {row.source === 'finnair' && <FinnairAwardLink origin={row.origin} destination={row.destination} date={row.date} />}
            <SeatsLiveButton row={row} cabins={target.cabin ? [target.cabin] : undefined} minSeats={target.minSeats} maxStops={target.maxStops} minCabinPct={target.minCabinPct} />
            <button className="btn btn-sm" onClick={() => { onClose?.(); navigate(`/insights?o=${row.origin}&d=${row.destination}${row.cabin ? `&c=${row.cabin}` : ''}`); }}><LineChart size={14} />{t('res.priceHistory')}</button>
          </div>
        </div>
      )}
      {row?.chart && <ChartDetail chart={row.chart} />}
      {loading && <Spinner label={t('res.loadingTrips')} />}
      {error && <ErrorBox error={error} onRetry={reload} />}
      {fees.loading && <Spinner size={13} label={t('qfees.loading')} />}
      {fees.error && <ErrorBox error={fees.error} onRetry={fees.reload} />}
      {(fees.unavailable || fees.trips.some((trip) => trip.qatarFee)) && <p className="details-note">
        {t(fees.unavailable ? 'qfees.unavailable' : 'qfees.note')} {' '}
        <a href={QATAR_FEE_SOURCE} target="_blank" rel="noopener noreferrer">AwardsPlanner</a>
      </p>}
      {data && (
        <>
          {bookingLinks.length > 0 && (
            <div className="booking-links">
              {bookingLinks.map((b) => (
                <a key={b.link} className={cls('btn', b.primary ? 'btn-primary' : 'btn-ghost')} href={b.link} target="_blank" rel="noopener noreferrer">
                  <ExternalLink size={14} />{b.label}
                </a>
              ))}
              {row && <a className="btn btn-ghost" href={`https://seats.aero/search?origins=${row.origin}&destinations=${row.destination}&date=${row.date}`} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} />seats.aero</a>}
            </div>
          )}
          {selection?.trips.length === 0 ? <Empty title={t('res.noTrips')} /> : (
            <div className="trips">
              {selection?.trips.map((tr, i) => <TripCard key={tr.id} trip={tr} defaultOpen={i === 0} target={target} />)}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function TripCard({ trip, defaultOpen, target }: { trip: TripSummary; defaultOpen?: boolean; target: DetailsTarget }) {
  const { t, toast } = useStore();
  const [open, setOpen] = useState(!!defaultOpen);
  const row = target.row;
  const { source, origin, destination } = row ?? {};
  const taxes = row ? awardTax(row, trip) : undefined;
  const plus = dayOffset(localDate(trip.departsAt), localDate(trip.arrivesAt));
  const segs = trip.segments ?? [];
  return (
    <div className={cls('trip', open && 'open')}>
      <div className="trip-head">
      <button className="trip-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        <span className="trip-times">
          <strong>{localTime(trip.departsAt)}</strong> → <strong>{localTime(trip.arrivesAt)}</strong>{plus > 0 && <sup className="plus-day">+{plus}</sup>}
        </span>
        <span className="trip-dur"><Clock size={13} />{fmtDuration(trip.durationMin)}</span>
        <span className={cls('trip-stops', trip.stops === 0 && 'nonstop')}>
          {trip.stops === 0 ? t('common.nonstop') : `${trip.stops} ${trip.stops === 1 ? t('common.stop') : t('common.stops')} · ${trip.connections.join(', ')}`}
        </span>
        <span className="trip-flights mono">{trip.flightNumbers.join(' · ')}</span>
        <span className="spacer" />
        <CabinBadge cabin={trip.cabin} short />
        {trip.mixedCabinPct != null && trip.mixedCabinPct < 100 && <span className="tag warn" title={t('res.mixedCabin')}>{trip.mixedCabinPct}%</span>}
        <span className="trip-miles">{fmtMiles(trip.miles)}</span>
        <span className="muted">{taxes ? `+${taxes.estimated ? `(${t('cash.estimated')}) ` : ''}${taxes.estimated ? fmtUsdExact(taxes.amount) : fmtMoney(taxes.amount, taxes.currency)}` : t('sl.taxesUnknown')}</span>
        {trip.seats > 0 && <span className="seats-pill">{trip.seats}</span>}
      </button>
      {row && <TripCashPrice row={{ ...row, key: row.key ?? target.availabilityId,
        availabilityId: target.availabilityId, cabin: trip.cabin, miles: trip.miles,
        taxes: trip.taxes, taxesCurrency: trip.taxesCurrency, trips: [trip] }}
        minSeats={target.minSeats ?? 1} maxStops={target.maxStops} minCabinPct={target.minCabinPct} />}
      </div>
      {open && (
        <div className="trip-body">
          <div className="trip-meta">
            <span>{trip.carriers.map(airlineName).join(', ')}</span>
            {trip.aircraft.some(Boolean) && <span>· {[...new Set(trip.aircraft.filter(Boolean))].join(', ')}</span>}
            {trip.fareClasses.some(Boolean) && <span className="mono" title={t('trip.fareClasses')}>· {[...new Set(trip.fareClasses.filter(Boolean))].join('/')}</span>}
            {source && <span>· {programName(source)}</span>}
            <button className="btn btn-xs btn-ghost" onClick={async () => { await copyText(trip.flightNumbers.join(', ')); toast(t('common.copied'), 'success'); }}><Copy size={12} />{t('res.copyFlights')}</button>
          </div>
          {segs.length > 0 ? <SegmentTimeline segments={segs} departsAt={trip.departsAt} />
            : origin && destination ? <ScheduleDetails trip={trip} origin={origin} destination={destination} />
              : <p className="muted small">{t('trip.scheduleUnavailable')}</p>}
        </div>
      )}
    </div>
  );
}

function TripCashPrice({ row, minSeats, maxStops, minCabinPct }: {
  row: CashFlightRow; minSeats: number; maxStops?: number; minCabinPct?: number;
}) {
  const { t } = useStore();
  const cash = useCashComparisons([row], minSeats, maxStops, minCabinPct);
  const key = cashRowKey(row, minSeats, maxStops, minCabinPct);
  return <div className="trip-cash-price">
    <span className="muted small">{t('cash.price')}</span>
    <CashPrice row={row} comparison={cash.comparisons[key]} onCheck={() => cash.checkRow(row)}
      loading={cash.loadingKeys.includes(key)} disabled={!!cash.progress} />
  </div>;
}

function ScheduleDetails({ trip, origin, destination }: { trip: TripSummary; origin: string; destination: string }) {
  const { t } = useStore();
  const { data, error, loading, reload } = useAsync(
    () => post<ScheduleResult>('/flights/schedule', {
      origin, destination,
      departsAt: trip.departsAt, arrivesAt: trip.arrivesAt, durationMin: trip.durationMin, flightNumbers: trip.flightNumbers,
    }),
    [trip.id, origin, destination],
  );
  return <div>
    {loading && <span className="muted small"><Spinner size={13} /> {t('trip.scheduleLoading')}</span>}
    {error && <ErrorBox error={error} onRetry={reload} />}
    {data && <>
      <p className={cls('small', data.status === 'approximate' ? 'warn-text' : 'muted')}>
        {t(data.status === 'scheduled' ? 'trip.scheduled' : data.status === 'approximate' ? 'trip.scheduleApproximate' : 'trip.scheduleUnavailable')}
      </p>
      {data.status !== 'unavailable' && <SegmentTimeline segments={data.segments}
        departsAt={data.status === 'approximate' ? data.segments[0].departsAt : trip.departsAt} />}
    </>}
  </div>;
}

function SegmentTimeline({ segments: segs, departsAt }: { segments: TripSegment[]; departsAt: string }) {
  const { t, lang } = useStore();
  return <ol className="timeline">
              {segs.map((s, i) => {
                const next = segs[i + 1];
                const lay = next ? layoverDuration(s, next) : undefined;
                const segPlus = dayOffset(localDate(departsAt), localDate(s.arrivesAt));
                return (
                  <li key={`${s.flightNumber}-${i}`}>
                    <div className="tl-seg">
                      <div className="tl-point"><span className="tl-time">{localTime(s.departsAt)}</span><span className="tl-code">{s.origin}</span><span className="tl-city">{airportCity(s.origin)}</span></div>
                      <div className="tl-flight">
                        <Plane size={13} /> <span className="mono">{s.flightNumber}</span> · {airlineName(s.flightNumber.slice(0, 2))} · {s.aircraft || s.aircraftCode}
                        {s.fareClass && <> · <span className="mono">{s.fareClass}</span></>}{s.durationMin ? <> · {fmtDuration(s.durationMin)}</> : null}
                        {s.distance ? <span className="muted"> · {s.distance.toLocaleString()} mi</span> : null}
                      </div>
                      <div className="tl-point"><span className="tl-time">{localTime(s.arrivesAt)}{segPlus > 0 && <sup className="plus-day">+{segPlus}</sup>}</span><span className="tl-code">{s.destination}</span><span className="tl-city">{airportCity(s.destination)}</span></div>
                    </div>
                    {next && lay != null && lay > 0 && <div className={cls('tl-layover', lay > 6 * 60 && 'long')}>{t('res.layover')} {fmtDuration(lay)} · {s.destination}{lay > 12 * 60 ? ` · ${fmtDateLong(localDate(next.departsAt), lang)}` : ''}</div>}
                  </li>
                );
              })}
            </ol>;
}
