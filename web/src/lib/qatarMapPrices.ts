import type { MapOption } from './types.ts';
import type { QatarCalculatorResult } from '../../../server/qatarCalculator.ts';

export function qatarMapOption(option: MapOption, quote: QatarCalculatorResult | undefined): MapOption | null {
  if (option.chart !== 'qr') return option;
  if (!quote || option.route[0] !== quote.origin || option.route.at(-1) !== quote.destination) return null;
  const prices: MapOption['prices'] = {};
  for (const cabin of ['economy', 'business', 'first'] as const) {
    const off = quote.samples.offPeak.prices[cabin], peak = quote.samples.peak.prices[cabin];
    if (off !== undefined) prices[cabin] = peak === undefined ? { off } : { off, peak };
  }
  return { ...option, prices, calculator: { offPeakDate: quote.samples.offPeak.date, peakDate: quote.samples.peak.date } };
}
