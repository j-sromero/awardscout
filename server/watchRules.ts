import { rowTaxesUnknown } from './awardTaxes.ts';
import { FX_TO_USD } from './reference/exchangeRates.ts';
import { purchaseEstimate, type PurchaseOffer } from './reference/purchaseOffers.ts';
import type { FlightRow } from './search.ts';

export interface FlightWatchRules {
  maxPurchaseUsd?: number;
  notifyMode?: 'new' | 'best';
}

export interface WatchCost {
  totalUsd?: number;
  existingAvios?: number;
  unknownSeats?: boolean;
  unknownCost?: boolean;
}

export function watchTaxesKnown(row: FlightRow): boolean {
  return !rowTaxesUnknown(row) && !!FX_TO_USD[row.taxesCurrency?.toUpperCase()]
    && Number.isFinite(row.taxesUsd) && row.taxesUsd >= 0;
}

export function validateFlightWatchRules(rules: unknown): asserts rules is FlightWatchRules | undefined {
  if (rules === undefined) return;
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) throw Object.assign(new Error('Invalid flight watch conditions.'), { status: 400 });
  const value = rules as Record<string, unknown>;
  if (Object.keys(value).some((key) => key !== 'maxPurchaseUsd' && key !== 'notifyMode')
    || (value.maxPurchaseUsd !== undefined && (typeof value.maxPurchaseUsd !== 'number' || !Number.isFinite(value.maxPurchaseUsd) || value.maxPurchaseUsd <= 0))
    || (value.notifyMode !== undefined && value.notifyMode !== 'new' && value.notifyMode !== 'best')) {
    throw Object.assign(new Error('Invalid flight watch conditions.'), { status: 400 });
  }
}

export function flightWatchCost(row: FlightRow, minSeats: number | undefined, offers: PurchaseOffer[]): WatchCost {
  const estimate = purchaseEstimate(row.source, row.miles, offers);
  const totalUsd = estimate && watchTaxesKnown(row) ? Math.round((estimate.pointsUsd + row.taxesUsd) * 100) / 100 : undefined;
  return {
    ...(totalUsd === undefined ? { unknownCost: true } : { totalUsd }),
    ...(estimate?.existingPoints ? { existingAvios: estimate.existingPoints } : {}),
    ...(minSeats && minSeats > 1 && !row.seatsKnown ? { unknownSeats: true } : {}),
  };
}

export function bestWatchImprovement<T extends { totalUsd?: number }>(current: T[], previous: T[]): T[] {
  const best = current.filter((match) => match.totalUsd !== undefined)
    .sort((a, b) => a.totalUsd! - b.totalUsd!)[0];
  const prior = previous.reduce<number | undefined>((lowest, match) =>
    match.totalUsd !== undefined && (lowest === undefined || match.totalUsd < lowest) ? match.totalUsd : lowest, undefined);
  return best && prior !== undefined && best.totalUsd! < prior ? [best] : [];
}
