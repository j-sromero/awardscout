import { kvGet, kvSet } from './db.ts';
import { PROGRAMS } from './reference/programs.ts';
import { DEFAULT_PURCHASE_OFFERS, type PurchaseOffer } from './reference/purchaseOffers.ts';

export function getPurchaseOffers(): PurchaseOffer[] {
  const overrides = kvGet<Record<string, PurchaseOffer>>('purchase-offers', {});
  const offers = new Map(DEFAULT_PURCHASE_OFFERS.map((offer) => [offer.program, offer]));
  for (const offer of Object.values(overrides)) offers.set(offer.program, offer);
  return [...offers.values()];
}
export function validatePurchaseOffer(input: unknown): PurchaseOffer {
  const invalid = (): never => { throw Object.assign(new Error('Invalid purchase offer: choose a programme, positive USD CPM, promotion, notes and HTTP(S) source URLs.'), { status: 400 }); };
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid();
  const value = input as Record<string, unknown>;
  if (typeof value.program !== 'string' || !PROGRAMS.some((p) => p.code === value.program)
    || typeof value.cpm !== 'number' || !Number.isFinite(value.cpm) || value.cpm <= 0 || value.cpm > 100
    || typeof value.promotion !== 'string' || !value.promotion.trim() || value.promotion.length > 300
    || typeof value.notes !== 'string' || value.notes.length > 10000
    || !Array.isArray(value.sources) || value.sources.length > 20) return invalid();
  const sources: string[] = [];
  for (const source of value.sources) {
    if (typeof source !== 'string' || source.length > 2000 || !URL.canParse(source)) return invalid();
    const url = new URL(source);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return invalid();
    sources.push(source);
  }
  return { program: value.program, cpm: value.cpm, promotion: value.promotion.trim(), notes: value.notes, sources };
}
export function savePurchaseOffer(input: unknown): PurchaseOffer[] {
  const offer = validatePurchaseOffer(input);
  const overrides = kvGet<Record<string, PurchaseOffer>>('purchase-offers', {});
  kvSet('purchase-offers', { ...overrides, [offer.program]: offer });
  return getPurchaseOffers();
}
