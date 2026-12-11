export interface PurchaseOffer {
  program: string;
  cpm: number;
  promotion: string;
  notes: string;
  sources: string[];
}
export const AVIOS_PURCHASE_PROGRAMS = ['finnair', 'british', 'qatar', 'iberia'];
export const DEFAULT_PURCHASE_OFFERS: PurchaseOffer[] = [
  { program: 'finnair', cpm: 1.3, promotion: '40% discount / 50% bonus', notes: 'User-supplied screenshot benchmark: best-ever 1.30 USD cents per Avios; regular 2.17 USD cents. Regular sales. Annual limit: 200,000 Avios per calendar year, excluding bonus. Historical reference, not a current quote; purchase tiers and eligibility apply.', sources: [] },
  { program: 'british', cpm: 1.2, promotion: 'Balance Boost x3', notes: 'User-supplied Boost x3 benchmark: 1.20 USD cents per purchased Avios, approximately 83.33 Avios per USD. Requires eligible existing Avios: three are purchased for each existing Avios. Their acquisition cost is excluded. Historical reference, not a current quote; eligibility, transaction age, limits, tiers and fees apply. Screenshot also listed 40% bonus or 200–500% Balance Boost, with a regular price of 2.30 USD cents.', sources: [] },
  { program: 'qatar', cpm: 1.35, promotion: '20–50% tiered bonus', notes: 'User-supplied screenshot benchmark: best-ever 1.35 USD cents per Avios; regular 2.30 USD cents. Regular sales. Annual limit: 250,000 Avios per calendar year before bonus. Historical reference, not a current quote; tiers and eligibility apply.', sources: [] },
  { program: 'iberia', cpm: 1.17, promotion: 'Direct buy-Avios promotions', notes: 'User-reported range 1.17–1.83 USD CPM (approximately 55–85 Avios/USD). Lower endpoint saved as benchmark; exact promotion and qualifying tier not supplied.', sources: ['https://awardwallet.com/airlines/buy-iberia-avios/'] },
  { program: 'aeroplan', cpm: 1.79 * 0.72, promotion: 'Up to 110% bonus', notes: 'User-supplied CAD promotion history: best listed 1.79 CAD cents per point with up to 110% bonus, July 16–19 and July 20–August 12, 2026. Saved USD benchmark: 1.2888 cents per point, using the app reference conversion of 1 CAD = 0.72 USD, BEFORE TAXES. Latest listed offer: up to 100% bonus at 1.88 CAD cents, November 19–December 10, 2026; other listed rates: 90% bonus 1.97 CAD cents, 85% bonus 2.03 CAD cents, 30% off 2.63 CAD cents. Historical reference, not a current quote; final cost depends on FX, purchase tiers, eligibility and applicable taxes.', sources: [] },
  { program: 'alaska', cpm: 1.74, promotion: '70% bonus (historical Mileage Plan)', notes: 'User-supplied Atmos / Alaska promotion history: best listed 1.74 USD cents per mile with a 70% bonus, June 11–26, 2025, under the former Mileage Plan programme. Later points offers: 110% bonus at 1.79 USD cents, September 15–October 10, 2025; recurring 100% bonus at 1.88 USD cents in 2026, most recently October 2–19; 90% bonus at 1.98 USD cents, March 5–18, 2026. Other historical miles offers: 60% bonus at 1.85 USD cents and 50% bonus at 1.97 USD cents. Best historical benchmark across the supplied list, not a current purchase quote; programme changes, purchase tiers, limits, fees and eligibility must be checked.', sources: [] },
  { program: 'flyingblue', cpm: 1.68, promotion: '35–45% discount', notes: 'User-supplied screenshot benchmark: best-ever 1.68 USD cents per mile; regular 3.05 USD cents. Regular sales. Annual limit: 100,000 miles, unlimited for elites. Historical reference, not a current quote; tiers and eligibility apply.', sources: [] },
  { program: 'american', cpm: 1.88, promotion: '50% discount (peak sales)', notes: 'User-supplied reference: tiered standing discounts can bring purchased miles to 2.26 USD cents; 50% peak sales reach 1.88 USD cents. Saved benchmark uses the peak-sale rate, not a current purchase quote. Supplied guidance discourages speculative stockpiling and suggests RBC Avion transfers for long-term earning; transfer availability and eligibility are not verified here. Previously supplied benchmark includes 7.5% federal excise tax; confirm final fees, purchase tiers and limits.', sources: [] },
  { program: 'lifemiles', cpm: 1.22, promotion: '170% bonus', notes: 'User-supplied promotion-history screenshot benchmark: lowest rate shown is 1.22 USD cents per LifeMile with a 170% bonus, promotion ended November 18, 2025. Other visible entries include 160% bonus at 1.27 cents, 155% at 1.29, 150% at 1.32, 145% at 1.35, 130% at 1.43 and 125% at 1.47. Replaces the earlier 1.10-cent benchmark whose corresponding bonus was unverified. Historical reference, not a current quote or proof of the all-time lowest rate; tiers, limits, fees and eligibility must be checked.', sources: [] },
  { program: 'united', cpm: 1.88, promotion: '100% bonus or 50% discount', notes: 'User-supplied screenshot benchmark: lowest rate shown is 1.88 USD cents per mile with a 100% bonus or 50% discount, recurring in 2025 and 2026; the latest listed 100% bonus ended October 31, 2026. A 90% bonus at 1.98 USD cents is listed with an end date of December 31, 2026; its start date and current eligibility were not supplied. Other listed rates include 95% bonus at 1.93 cents, 85% bonus at 2.03 cents, 70% bonus at 2.21 cents and 30% discount at 2.63 cents. Previous user-supplied reference: regular 3.50 USD cents, annual limit 200,000 miles, with 50,000 per 90 days. Historical benchmark, not a current quote; tiers, limits, fees and eligibility must be checked.', sources: [] },
  { program: 'delta', cpm: 2.41, promotion: '0–50% bonus', notes: 'User-supplied screenshot benchmark: best-ever 2.41 USD cents per point; regular 3.76 USD cents. Rare sales. Annual limit: 60,000 points, or 120,000 during sales. Historical reference, not a current quote; tiers, fees and eligibility must be checked.', sources: [] },
  { program: 'etihad', cpm: 1.33, promotion: '30–50% bonus', notes: 'User-supplied screenshot benchmark: best-ever 1.33 USD cents per point; regular 2.00 USD cents. Regular sales. Annual limit: 200,000 points, or 300,000 for Platinum. Historical reference, not a current quote; tiers and eligibility apply.', sources: [] },
  { program: 'emirates', cpm: 2, promotion: '25–50% bonus', notes: 'User-supplied screenshot benchmark: best-ever 2.00 USD cents per point; regular 3.00 USD cents. Infrequent sales. Annual limit: 100,000–200,000 points. Historical reference, not a current quote; tiers and eligibility apply.', sources: [] },
  { program: 'virginatlantic', cpm: 1.47, promotion: '40–70% bonus', notes: 'User-supplied screenshot benchmark: best-ever 1.47 USD cents per point; regular 2.50 USD cents. Infrequent sales. Annual limit: 100,000 points, or 300,000 during sales. Historical reference, not a current quote; tiers and eligibility apply.', sources: [] },
  { program: 'turkish', cpm: 1.5, promotion: '100% bonus', notes: 'Approximately 66.7 miles/USD. User reports a promotion through December 10, 2026; current availability and purchase conditions not verified.', sources: [] },
  { program: 'qantas', cpm: 100 / 86.2, promotion: '50% bonus', notes: 'User-reported recurring top promotion seen in June and September 2026: 56.3 points/AUD, approximately 86.2 points/USD. USD benchmark uses the supplied approximate conversion, not the app reference FX table. Purchase tiers, limits, eligibility and any additional fees must be checked; current availability not verified.', sources: [] },
];
export function cheapestAviosOffer(offers: PurchaseOffer[]): PurchaseOffer | undefined {
  return offers.filter((offer) => AVIOS_PURCHASE_PROGRAMS.includes(offer.program))
    .sort((a, b) => a.cpm - b.cpm)[0];
}

export function purchaseEstimate(source: string, miles: number, offers: PurchaseOffer[]) {
  const boost = AVIOS_PURCHASE_PROGRAMS.includes(source);
  const offer = offers.find((item) => item.program === (boost ? 'british' : source));
  if (!offer) return undefined;
  const existingPoints = boost ? Math.ceil(miles / 4) : 0;
  const purchasedPoints = boost ? existingPoints * 3 : miles;
  return { offer, existingPoints, purchasedPoints, pointsUsd: purchasedPoints * offer.cpm / 100 };
}

export function purchaseEstimates(parts: { source: string; miles: number }[], offers: PurchaseOffer[]) {
  const grouped = new Map<string, number>();
  for (const part of parts) {
    const source = AVIOS_PURCHASE_PROGRAMS.includes(part.source) ? 'british' : part.source;
    grouped.set(source, (grouped.get(source) ?? 0) + part.miles);
  }
  const groups = [...grouped].map(([source, miles]) => ({ source, miles, estimate: purchaseEstimate(source, miles, offers) }));
  const totalUsd = groups.every((group) => group.estimate !== undefined)
    ? groups.reduce((sum, group) => sum + group.estimate!.pointsUsd, 0) : undefined;
  return { groups, totalUsd };
}
