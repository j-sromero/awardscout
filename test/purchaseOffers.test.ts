import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getPurchaseOffers, savePurchaseOffer, validatePurchaseOffer } from '../server/purchaseOffers.ts';
import { cheapestAviosOffer, DEFAULT_PURCHASE_OFFERS, purchaseEstimate, purchaseEstimates } from '../server/reference/purchaseOffers.ts';
import { getSettings } from '../server/settings.ts';

test('all 16 supplied benchmarks are present with correct effective rates and caveats', () => {
  assert.equal(DEFAULT_PURCHASE_OFFERS.length, 16);
  const offers = getPurchaseOffers();
  assert.equal(cheapestAviosOffer(offers)?.program, 'iberia');
  assert.equal(cheapestAviosOffer(offers)?.cpm, 1.17);
  assert.equal(100 / offers.find((o) => o.program === 'british')!.cpm, 100 / 1.2);
  assert.equal(offers.find((o) => o.program === 'alaska')!.cpm, 1.74);
  assert.equal(offers.find((o) => o.program === 'alaska')!.promotion, '70% bonus (historical Mileage Plan)');
  assert.match(offers.find((o) => o.program === 'alaska')!.notes, /110% bonus at 1.79 USD cents/);
  assert.equal(offers.find((o) => o.program === 'american')!.cpm, 1.88);
  assert.match(offers.find((o) => o.program === 'american')!.notes, /2.26 USD cents/);
  assert.match(offers.find((o) => o.program === 'aeroplan')!.notes, /BEFORE TAXES/);
  assert.equal(offers.find((o) => o.program === 'aeroplan')!.cpm, 1.79 * 0.72);
  assert.match(offers.find((o) => o.program === 'aeroplan')!.notes, /1.79 CAD cents/);
  assert.match(offers.find((o) => o.program === 'finnair')!.notes, /200,000 Avios/);
  assert.match(offers.find((o) => o.program === 'british')!.notes, /eligible existing Avios/);
  assert.equal(offers.find((o) => o.program === 'qantas')!.cpm, 100 / 86.2);
  assert.equal(offers.find((o) => o.program === 'qantas')!.promotion, '50% bonus');
  assert.match(offers.find((o) => o.program === 'qantas')!.notes, /56.3 points\/AUD/);
  assert.equal(cheapestAviosOffer([]), undefined);
});
test('invalid programmes, prices, text and unsafe source URLs are rejected before saving', () => {
  const offer = DEFAULT_PURCHASE_OFFERS[0];
  for (const input of [null, [], {}, { ...offer, program: 'unknown' }, { ...offer, cpm: 0 }, { ...offer, cpm: -1 },
    { ...offer, cpm: NaN }, { ...offer, cpm: Infinity }, { ...offer, cpm: '1.09' }, { ...offer, promotion: ' ' },
    { ...offer, sources: ['javascript:alert(1)'] }, { ...offer, sources: ['not a URL'] }, { ...offer, sources: ['https://user:pass@example.com'] }]) {
    assert.throws(() => validatePurchaseOffer(input), (e: Error & { status?: number }) => e.status === 400);
  }
});
test('edits persist, preserve other programmes and do not modify redemption valuations', () => {
  const valuations = { ...getSettings().valuations };
  const offer = { ...DEFAULT_PURCHASE_OFFERS[0], cpm: 1.4, promotion: 'Edited benchmark', sources: ['https://example.com/offer'] };
  savePurchaseOffer(offer);
  assert.deepEqual(getPurchaseOffers().find((o) => o.program === 'finnair'), offer);
  assert.equal(cheapestAviosOffer(getPurchaseOffers())?.program, 'iberia');
  assert.equal(getPurchaseOffers().find((o) => o.program === 'qatar')!.cpm, 1.35);
  assert.deepEqual(getSettings().valuations, valuations);
  const extra = { ...offer, program: 'singapore', cpm: 2 };
  savePurchaseOffer(extra);
  assert.equal(getPurchaseOffers().length, 17);
  assert.equal(getPurchaseOffers().find((o) => o.program === 'singapore')!.cpm, 2);
});

test('screenshot best-ever USD rates and promotion details are preserved', () => {
  const expected = { flyingblue: 1.68, lifemiles: 1.22, british: 1.2, delta: 2.41, emirates: 2,
    etihad: 1.33, finnair: 1.3, qatar: 1.35, united: 1.88, virginatlantic: 1.47 };
  for (const [program, cpm] of Object.entries(expected)) {
    const offer = DEFAULT_PURCHASE_OFFERS.find((o) => o.program === program);
    assert.equal(offer?.cpm, cpm, program);
    assert.match(offer!.notes, program === 'british' ? /Boost x3 benchmark/ : /screenshot benchmark/);
    assert.doesNotThrow(() => validatePurchaseOffer(offer));
  }
  assert.equal(DEFAULT_PURCHASE_OFFERS.find((o) => o.program === 'lifemiles')?.promotion, '170% bonus');
  const united = DEFAULT_PURCHASE_OFFERS.find((o) => o.program === 'united')!;
  assert.equal(united.promotion, '100% bonus or 50% discount');
  assert.match(united.notes, /90% bonus at 1\.98 USD cents/);
  assert.match(united.notes, /December 31, 2026/);
});

test('Avios purchase estimates use the British Boost x3 rate and require eligible existing Avios', () => {
  for (const source of ['british', 'iberia', 'qatar', 'finnair']) {
    const estimate = purchaseEstimate(source, 60000, DEFAULT_PURCHASE_OFFERS)!;
    assert.equal(estimate.offer.promotion, 'Balance Boost x3');
    assert.equal(estimate.existingPoints, 15000);
    assert.equal(estimate.purchasedPoints, 45000);
    assert.equal(estimate.pointsUsd, 540);
  }
  const rounded = purchaseEstimate('qatar', 60001, DEFAULT_PURCHASE_OFFERS)!;
  assert.equal(rounded.existingPoints, 15001);
  assert.equal(rounded.purchasedPoints, 45003);
  assert.equal(rounded.pointsUsd, 45003 * 1.2 / 100);
  const united = purchaseEstimate('united', 60000, DEFAULT_PURCHASE_OFFERS)!;
  assert.equal(united.existingPoints, 0);
  assert.equal(united.purchasedPoints, 60000);
  assert.equal(united.pointsUsd, 1128);
  assert.equal(purchaseEstimate('british', 60000, DEFAULT_PURCHASE_OFFERS.filter((o) => o.program !== 'british')), undefined);
});

test('round-trip estimates group shared currencies, apply each rate and report missing offers', () => {
  const alaska = purchaseEstimates([{ source: 'alaska', miles: 55000 }, { source: 'alaska', miles: 55000 }], DEFAULT_PURCHASE_OFFERS);
  assert.equal(alaska.groups.length, 1);
  assert.equal(alaska.totalUsd, 1914);
  const mixed = purchaseEstimates([{ source: 'alaska', miles: 55000 }, { source: 'united', miles: 50000 }], DEFAULT_PURCHASE_OFFERS);
  assert.equal(mixed.groups.length, 2);
  assert.equal(mixed.totalUsd, 957 + 940);
  const avios = purchaseEstimates([{ source: 'qatar', miles: 30001 }, { source: 'british', miles: 30000 }], DEFAULT_PURCHASE_OFFERS);
  assert.equal(avios.groups.length, 1);
  assert.equal(avios.groups[0].estimate!.existingPoints, 15001);
  assert.equal(avios.groups[0].estimate!.purchasedPoints, 45003);
  const missing = purchaseEstimates([{ source: 'alaska', miles: 55000 }, { source: 'singapore', miles: 50000 }], DEFAULT_PURCHASE_OFFERS);
  assert.equal(missing.totalUsd, undefined);
  assert.equal(missing.groups[1].estimate, undefined);
});
