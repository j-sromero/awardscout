import { useEffect, useRef, useState } from 'react';
import { DollarSign, Loader2 } from 'lucide-react';
import { get, post } from '../lib/api.ts';
import { useStore } from '../lib/store.tsx';
import { cashQueryKey, cashRowKey, findCashComparison, findSeparateTicketComparison, hasCashTripDetails, comparisonValue, type CashMatch, type CashFlightRow } from '../lib/cashComparison.ts';
import type { CashQuery, CashResult } from '../../../server/cashFlights.ts';
import type { TripDetailsResponse } from '../lib/types.ts';
import { CashPurchaseTooltip } from './CashPurchaseTooltip.tsx';

export interface Comparison { result?: CashResult; match?: CashMatch; error?: string; warning?: string }
export function useCashComparisons(rows: CashFlightRow[], minSeats: number, maxStops?: number, minCabinPct?: number) {
  const [comparisons, setComparisons] = useState<Record<string, Comparison>>({});
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [loadingKeys, setLoadingKeys] = useState<string[]>([]);
  const stop = useRef(false);
  const running = useRef(false);
  const rowSignature = rows.map((r) => cashRowKey(r, minSeats, maxStops, minCabinPct)).join('|');
  useEffect(() => () => { stop.current = true; }, []);
  useEffect(() => { stop.current = true; }, [rowSignature]);
  const queryFor = (r: CashFlightRow): CashQuery => ({ origin: r.origin, destination: r.destination, date: r.date, cabin: r.cabin, adults: 1 });
  const run = async (snapshot: { rows: CashFlightRow[]; minSeats: number; maxStops?: number; minCabinPct?: number }) => {
    if (!snapshot || running.current) return;
    running.current = true;
    stop.current = false;
    setLoadingKeys(snapshot.rows.map((row) => cashRowKey(row, snapshot.minSeats, snapshot.maxStops, snapshot.minCabinPct)));
    const groups = new Map<string, CashFlightRow[]>();
    for (const row of snapshot.rows) {
      const key = cashQueryKey(queryFor(row));
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    setProgress({ done: 0, total: groups.size });
    let done = 0;
    try {
      for (const group of groups.values()) {
        if (stop.current) break;
        let result: CashResult | undefined;
        let searchError: string | undefined;
        try { result = await post<CashResult>('/flights/cash', queryFor(group[0])); }
        catch (error) {
          searchError = (error as Error).message;
        }
        for (const row of group) {
          if (stop.current) break;
          try {
            const trips = hasCashTripDetails(row) ? row.trips! : row.liveObservation ? row.trips ?? [] :
              (await get<TripDetailsResponse>(`/trips/${encodeURIComponent(row.availabilityId)}?cabin=${row.cabin}${snapshot.minCabinPct == null ? '' : `&mixedCabinPct=${snapshot.minCabinPct}`}`)).trips;
            let comparison: Comparison = { result, error: searchError };
            if (result) {
              try {
                comparison = await findCashComparison(row, trips, result, snapshot.minSeats, snapshot.maxStops, snapshot.minCabinPct,
                  (query) => post<CashResult>('/flights/cash', query), () => stop.current);
              } catch (error) { comparison = { result, error: (error as Error).message }; }
            }
            if (!comparison.match && !stop.current) {
              try {
                const separate = await findSeparateTicketComparison(row, trips, snapshot.minSeats, snapshot.maxStops, snapshot.minCabinPct,
                  (query) => post<CashResult>('/flights/cash', query), () => stop.current);
                if (separate) comparison = { ...separate, warning: comparison.error };
              } catch (error) {
                comparison = { ...comparison, error: [comparison.error, (error as Error).message].filter(Boolean).join(' · ') };
              }
            }
            if (!stop.current) setComparisons((current) => ({ ...current, [cashRowKey(row, snapshot.minSeats, snapshot.maxStops, snapshot.minCabinPct)]: comparison }));
          } catch (error) {
            setComparisons((current) => ({ ...current, [cashRowKey(row, snapshot.minSeats, snapshot.maxStops, snapshot.minCabinPct)]: { error: (error as Error).message } }));
          }
        }
        setProgress({ done: ++done, total: groups.size });
      }
    } finally { running.current = false; setProgress(null); setLoadingKeys([]); }
  };
  return { comparisons, progress, loadingKeys,
    checkRow: (row: CashFlightRow) => run({ rows: [row], minSeats, maxStops, minCabinPct }) };
}

export function CashPrice({ comparison, row, onCheck, loading, disabled }: {
  comparison?: Comparison; row: CashFlightRow; onCheck: () => void; loading: boolean; disabled: boolean;
}) {
  const { t, lang } = useStore();
  const label = t(loading ? 'cash.checking' : 'cash.checkRow', { origin: row.origin, destination: row.destination, date: row.date });
  if (loading || !comparison?.match || !comparison.result) return <div className="cash-check-cell">
    <button type="button" className="icon-btn cash-check-btn" onClick={onCheck} disabled={disabled || loading}
      title={label} aria-label={label} aria-busy={loading}>
      {loading ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <DollarSign size={14} aria-hidden="true" />}
    </button>
    {!loading && comparison && (comparison.error
      ? <details className="cash-error"><summary className="warn-text small">{t('cash.error')}</summary><span className="warn-text small" role="alert">{comparison.error}</span></details>
      : <span className="muted small">{t('cash.noMatch')}</span>)}
  </div>;
  const { match, result } = comparison;
  const value = comparisonValue(match, row);
  const number = new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }).format(value.usdPerMile * 100);
  const valuationHint = `${t(value.gross ? 'cash.gross' : 'cash.net')}${value.estimatedTaxes ? ` · ${t('cash.estimated')}` : ''}${value.approximateFx ? ' ≈ FX' : ''}`;
  return <CashPurchaseTooltip row={row} match={match} warning={comparison.warning}>
    <a href={result.searchUrl} target="_blank" rel="noopener noreferrer">{!match.identical ? '≈ ' : ''}$ {new Intl.NumberFormat(lang, { maximumFractionDigits: 0 }).format(match.offer.priceUsd)}</a>
    <span title={valuationHint}>({number} {t('cash.perMile')})</span>
  </CashPurchaseTooltip>;
}
