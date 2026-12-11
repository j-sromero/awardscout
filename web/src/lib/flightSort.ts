import { CABINS, programShort } from './format.ts';
import { itineraryDurationRange } from './flightDuration.ts';
import type { FlightRow, RoundTripCombo, SortKey } from './types.ts';
import { qatarSummaryTax, rowTaxesUnknown } from './awardTaxes.ts';
import type { AwardTax } from './awardTaxes.ts';
import { FX_TO_USD } from '../../../server/reference/exchangeRates.ts';

export type ResultSortKey = SortKey | 'program' | 'cabin';
export type ComboSortKey = 'outbound' | 'return' | 'nights' | 'cabin' | 'programs' | 'total' | 'taxes';
export type ResolvedCombo = RoundTripCombo & { out: FlightRow; ret: FlightRow };
export type SelectedComboTaxes = Partial<Record<'out' | 'ret', AwardTax | null>>;

export function withSelectedComboTaxes(combo: ResolvedCombo, selected?: SelectedComboTaxes): ResolvedCombo {
  const selectedRow = (row: FlightRow, tax: AwardTax | null | undefined): FlightRow => {
    if (tax === undefined) {
      const estimate = qatarSummaryTax(row);
      return estimate ? { ...row, taxesUsd: estimate.amount, taxesEstimated: true, taxesRouteEstimated: true } : row;
    }
    const rate = tax ? FX_TO_USD[tax.currency.toUpperCase()] : undefined;
    if (!tax || rate === undefined) return { ...row, taxesEstimated: false, liveObservation: { taxesKnown: false, warnings: [] } };
    return { ...row, taxesUsd: tax.usd ?? tax.amount * rate, taxesEstimated: tax.estimated, taxesRouteEstimated: false,
      liveObservation: row.liveObservation ? { ...row.liveObservation, taxesKnown: true } : undefined };
  };
  const out = selectedRow(combo.out, selected?.out);
  const ret = selectedRow(combo.ret, selected?.ret);
  return { ...combo, out, ret, totalTaxesUsd: out.taxesUsd + ret.taxesUsd };
}

export function compareRoundTripCombos(a: ResolvedCombo, b: ResolvedCombo, sort: ComboSortKey, dir: 1 | -1): number {
  if (sort === 'taxes') {
    const aUnknown = rowTaxesUnknown(a.out) || rowTaxesUnknown(a.ret);
    const bUnknown = rowTaxesUnknown(b.out) || rowTaxesUnknown(b.ret);
    if (aUnknown !== bUnknown) return aUnknown ? 1 : -1;
  }
  const legCompare = (x: FlightRow, y: FlightRow) => x.date.localeCompare(y.date)
    || x.origin.localeCompare(y.origin) || x.destination.localeCompare(y.destination);
  const programs = (c: ResolvedCombo) => [...new Set([c.out.source, c.ret.source])].map(programShort).join(' + ');
  const compare: Record<ComboSortKey, () => number> = {
    outbound: () => legCompare(a.out, b.out),
    return: () => legCompare(a.ret, b.ret),
    nights: () => a.nights - b.nights,
    cabin: () => CABINS.indexOf(a.cabin) - CABINS.indexOf(b.cabin),
    programs: () => programs(a).localeCompare(programs(b)),
    total: () => a.totalMiles - b.totalMiles,
    taxes: () => a.totalTaxesUsd - b.totalTaxesUsd,
  };
  return (compare[sort]() || a.totalMiles - b.totalMiles || a.totalTaxesUsd - b.totalTaxesUsd
    || a.outKey.localeCompare(b.outKey) || a.retKey.localeCompare(b.retKey)) * dir;
}

export function compareFlightRows(a: FlightRow, b: FlightRow, sort: ResultSortKey, dir: 1 | -1, directOnly: boolean): number {
  if (sort === 'taxes' || sort === 'value') {
    const aUnknown = rowTaxesUnknown(a);
    const bUnknown = rowTaxesUnknown(b);
    if (aUnknown !== bUnknown) return aUnknown ? 1 : -1;
  }
  if (sort === 'duration') {
    const ad = itineraryDurationRange(a.trips, directOnly)?.min;
    const bd = itineraryDurationRange(b.trips, directOnly)?.min;
    if (ad === undefined || bd === undefined) return ad === bd ? 0 : ad === undefined ? 1 : -1;
    return (ad - bd) * dir;
  }
  const compare: Record<Exclude<ResultSortKey, 'duration'>, () => number> = {
    miles: () => a.miles - b.miles || a.taxesUsd - b.taxesUsd,
    value: () => a.valueUsd - b.valueUsd,
    date: () => a.date.localeCompare(b.date) || a.miles - b.miles,
    taxes: () => a.taxesUsd - b.taxesUsd || a.miles - b.miles,
    seats: () => b.seats - a.seats || a.miles - b.miles,
    updated: () => a.ageHours - b.ageHours,
    program: () => programShort(a.source).localeCompare(programShort(b.source)),
    cabin: () => CABINS.indexOf(a.cabin) - CABINS.indexOf(b.cabin),
  };
  return compare[sort]() * dir;
}
