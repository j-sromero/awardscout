import { FX_TO_USD } from './exchangeRates.ts';

export function parseMcpTaxes(text: string | null | undefined): { amount: number; currency: string } | undefined {
  if (!text) return undefined;
  const currency = text.match(/\b[A-Z]{3}\b/)?.[0] ?? (text.includes('€') ? 'EUR' : text.includes('£') ? 'GBP' : undefined);
  const amount = text.replace(/,/g, '').match(/\d+(?:\.\d+)?/);
  if (!currency || FX_TO_USD[currency] === undefined || !amount) return undefined;
  return { amount: Number(amount[0]), currency };
}
