// Approximate reference rates, not live exchange quotes.
export const FX_TO_USD: Record<string, number> = {
  USD: 1, EUR: 1.08, GBP: 1.27, CAD: 0.72, AUD: 0.65, NZD: 0.6, BRL: 0.18, MXN: 0.055, JPY: 0.0066, SGD: 0.74,
  HKD: 0.128, CHF: 1.12, SEK: 0.095, NOK: 0.093, DKK: 0.145, AED: 0.272, QAR: 0.275, SAR: 0.267, TRY: 0.03,
  INR: 0.012, KRW: 0.00072, CNY: 0.14, ZAR: 0.054, THB: 0.028, COP: 0.00025, ARS: 0.001, CLP: 0.00105, PEN: 0.27,
  TWD: 0.031, PHP: 0.017, MYR: 0.21, IDR: 0.000063, ILS: 0.27, PLN: 0.25, CZK: 0.043, HUF: 0.0027,
};
