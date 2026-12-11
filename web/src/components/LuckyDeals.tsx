import { useRef, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import type { DealsResult } from '../../../server/deals.ts';
import { post } from '../lib/api.ts';
import { CABIN_COLOR, fmtDate, fmtUsd } from '../lib/format.ts';
import { MilesWithChart } from './AviosChart.tsx';
import { dealTaxesUsd } from '../lib/dealTaxes.ts';
import { airportCity, useAirports, useStore } from '../lib/store.tsx';
import { encodeQuery } from './FlightResults.tsx';
import { ErrorBox, ProgramBadge, Spinner } from './ui.tsx';

export function LuckyDeals() {
  const { t, lang, navigate, refreshQuota } = useStore();
  useAirports();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DealsResult | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const active = useRef(false);

  const run = async () => {
    if (active.current) return;
    active.current = true;
    setOpen(true); setBusy(true); setError(null); setResult(null);
    try {
      setResult(await post<DealsResult>('/seats/deals'));
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)));
    } finally {
      active.current = false;
      setBusy(false);
      refreshQuota().catch((e: unknown) => console.error('Could not refresh quota', e));
    }
  };

  return <>
    <button type="button" className="btn lucky-button" onClick={() => void run()} disabled={busy} title={t('lucky.cost')}>
      <Sparkles size={15} /> {t('lucky.button')}
    </button>
    {open && <section className="card lucky-results" aria-live="polite">
      <div className="lucky-heading">
        <div><strong>{t('lucky.title')}</strong><p className="muted small">{t('lucky.hint')}</p></div>
        <button type="button" className="icon-btn" aria-label={t('common.close')} onClick={() => setOpen(false)}><X size={16} /></button>
      </div>
      {busy && <Spinner label={t('common.loading')} />}
      {error && <ErrorBox error={error} />}
      {result && (result.deals.length === 0 ? <p className="muted">{t('lucky.empty')}</p> :
        <div className="table-wrap">
          <table className="table flights-table grouped-flights-table">
            <thead><tr>
              <th>{t('common.date')}</th><th>{t('common.route')}</th><th>{t('common.program')}</th>
              <th className="num">{t('common.cabin')} / {t('common.miles')}</th>
              <th className="num">{t('res.duration')}</th><th className="num">{t('common.taxes')}</th>
              <th className="num hide-sm">{t('common.seats')}</th><th className="hide-md">{t('common.airlines')}</th>
              <th className="num">{t('cash.price')}</th><th className="num hide-sm">{t('res.age')}</th><th className="actions" />
            </tr></thead>
            <tbody>{result.deals.map((deal, index) => {
          const date = deal.departs_at.slice(0, 10);
          const taxes = dealTaxesUsd(deal.taxes);
          const destCity = airportCity(deal.destination);
          const q = { origins: [deal.origin], destinations: [deal.destination], startDate: date, endDate: date,
            cabins: [deal.cabin], sources: [deal.mileage_program], includeTrips: true };
          return <tr key={`${deal.origin}-${deal.destination}-${date}-${index}`}>
            <td className="nowrap">{fmtDate(date, lang)}</td>
            <td className="nowrap route-cell" title={destCity || undefined}>
              <span className="route-wrap">
                <span className="route-codes"><span className="mono">{deal.origin}</span><span className="arrow">→</span><span className="mono">{deal.destination}</span></span>
                {destCity && <span className="route-city muted small">{destCity}</span>}
              </span>
            </td>
            <td><ProgramBadge code={deal.mileage_program} /></td>
            <td className="num cabins-cell"><span className="grouped-cabin-pill lucky-cabin" style={{ '--c': CABIN_COLOR[deal.cabin] } as React.CSSProperties}>{t(`cabin.${deal.cabin}`)} <MilesWithChart miles={deal.miles_price} source={deal.mileage_program} /></span></td>
            <td className="num small duration-cell"><div className="duration-stack"><span className="dim" title={t('res.notProvided')}>—</span>{deal.stops === 0 && <span className="duration-nonstop">{t('common.nonstop')}</span>}</div></td>
            <td className="num muted">{taxes ? <span title={taxes.converted ? t('lucky.convertedTaxes', { amount: deal.taxes ?? '' }) : undefined}>{fmtUsd(taxes.amount)}</span> : <span className="dim" title={deal.taxes ? t('lucky.unconvertedTaxes', { amount: deal.taxes }) : t('lucky.unknownTaxes')}>—</span>}</td>
            <td className="num hide-sm">{deal.remaining_seats ? deal.remaining_seats : <span className="dim" title={t('lucky.unknownSeats')}>—</span>}</td>
            <td className="hide-md airlines-cell"><span className="mono small" title={deal.flight_numbers || undefined}>{deal.carriers || '—'}</span></td>
            <td className="num dim" title={t('res.notProvided')}>—</td>
            <td className="num muted small hide-sm" title={t('res.notProvided')}>—</td>
            <td className="actions"><button type="button" className="btn btn-sm" onClick={() => navigate(`/search?q=${encodeQuery(q)}&run=1`)}>{t('lucky.search')}</button></td>
          </tr>;
        })}</tbody>
          </table>
        </div>)}
    </section>}
  </>;
}
