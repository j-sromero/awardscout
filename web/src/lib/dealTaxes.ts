import { FX_TO_USD } from '../../../server/reference/exchangeRates.ts';
import { parseMcpTaxes } from '../../../server/reference/mcpTaxes.ts';

export function dealTaxesUsd(text: string | null | undefined): { amount: number; converted: boolean } | undefined {
  if (!text || !/^[^\d-]*\d+(?:,\d{3})*(?:\.\d+)?[^\d]*$/u.test(text.trim())) return undefined;
  const parsed = parseMcpTaxes(text);
  if (!parsed || parsed.amount <= 0 || !Number.isFinite(parsed.amount)) return undefined;
  const amount = parsed.amount * FX_TO_USD[parsed.currency];
  return Number.isFinite(amount) ? { amount, converted: parsed.currency !== 'USD' } : undefined;
}
