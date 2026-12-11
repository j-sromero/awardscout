import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cashKey, parseCashResult, searchCashFlights, validateCashQuery, type CashOffer, type CashQuery, type CashResult } from '../server/cashFlights.ts';
import { cacheSet } from '../server/db.ts';
import { cashDepartureHours, cashJourneyDuration, cashQueryKey, cashRowKey, comparisonValue, findCashComparison, findSeparateTicketComparison, hasCashTripDetails, matchCashFlight, mileValue, purchaseComparison, type CashFlightRow } from '../web/src/lib/cashComparison.ts';
import { DEFAULT_PURCHASE_OFFERS } from '../server/reference/purchaseOffers.ts';
import type { FlightRow, TripSummary } from '../server/search.ts';

const query = { origin: 'LHR', destination: 'MLE', date: '2027-05-25', cabin: 'business' as const, adults: 1 };
const trip: TripSummary = {
  id: 'award', cabin: 'business', miles: 65000, seats: 9, taxes: 0, taxesCurrency: 'USD',
  departsAt: '2027-05-25T09:30:00', arrivesAt: '2027-05-26T14:30:00', durationMin: 1500,
  stops: 1, connections: ['DOH'], flightNumbers: ['QR120', 'QR674'], carriers: ['QR'], aircraft: [], fareClasses: [],
};
const row: FlightRow = {
  key: 'row', availabilityId: 'award-id', ...query, source: 'qatar', miles: 65000, taxes: 0, taxesCurrency: 'USD', taxesUsd: 0,
  seats: 9, seatsKnown: true, airlines: ['QR'], direct: false, originRegion: 'EU', destinationRegion: 'AS', distance: 6000,
  updatedAt: '2026-12-05T10:00:00Z', ageHours: 1, valueUsd: 0, trips: [trip],
};
const offer: CashOffer = { priceUsd: 3183, airlines: ['Qatar Airways'], segments: [
  { origin: 'LHR', destination: 'DOH', departsAt: '2027-05-25T09:30', arrivesAt: '2027-05-25T18:50', flightNumber: 'QR120', durationMin: 440 },
  { origin: 'DOH', destination: 'MLE', departsAt: '2027-05-26T02:25', arrivesAt: '2027-05-26T08:25', flightNumber: 'QR676', durationMin: 240 },
] };
const result: CashResult = { query, observedAt: '2026-12-05T10:00:00Z', searchUrl: 'https://www.google.com/travel/flights', offers: [offer] };

test('separate-ticket fallback sums exact segments using each departure date and rejects partial or wrong flights', async () => {
  const segments = offer.segments.map((segment) => ({ ...segment, departsAt: `${segment.departsAt}:00`,
    arrivesAt: `${segment.arrivesAt}:00`, aircraft: '', aircraftCode: '', fareClass: '', distance: 0 }));
  const award = { ...trip, flightNumbers: segments.map((segment) => segment.flightNumber), segments };
  const calls: CashQuery[] = [];
  const search = async (q: CashQuery): Promise<CashResult> => {
    calls.push(q);
    const segment = offer.segments.find((segment) => segment.origin === q.origin)!;
    return { ...result, query: q, offers: [{ priceUsd: q.origin === 'LHR' ? 657 : 374, airlines: ['QR'], segments: [segment] }] };
  };
  const run = (tr: TripSummary, fetch = search) =>
    findSeparateTicketComparison(row, [tr], 1, undefined, undefined, fetch, () => false);
  const found = await run(award);
  assert.equal(found?.match.offer.priceUsd, 1031);
  assert.equal(found?.match.separateTickets.length, 2);
  assert.deepEqual(calls.map((q) => q.date), ['2027-05-25', '2027-05-26']);
  assert.equal(found?.match.separateTickets[0].searchUrl, result.searchUrl);
  assert.equal(await run({ ...award, segments: undefined }), undefined);
  assert.equal(await run({ ...award, segments: [{ ...segments[0], destination: 'AUH' }, segments[1]] }), undefined);
  assert.equal(await run(award, async (q) => ({ ...result, query: q, offers: [] })), undefined);
  assert.equal(await run(award, async (q) => ({ ...result, query: q, offers: [{
    ...offer, segments: [{ ...offer.segments[0], flightNumber: 'QR999' }],
  }] })), undefined);
  await assert.rejects(run(award, async () => { throw new Error('Google unavailable'); }), /Google unavailable/);
  assert.equal(await findSeparateTicketComparison(row, [award], 1, 0, undefined, search, () => false), undefined);
  assert.equal(await findSeparateTicketComparison(row, [award], 1, undefined, undefined, search, () => true), undefined);
});

test('popup cash checks need only route and selected itinerary, not full search-row metadata', () => {
  const popup: CashFlightRow = { key: 'popup', availabilityId: 'award-id', origin: row.origin,
    destination: row.destination, date: row.date, source: row.source, cabin: trip.cabin,
    miles: trip.miles, trips: [trip] };
  assert.equal(hasCashTripDetails(popup), true);
  const match = matchCashFlight(popup, [trip], result, 1);
  assert.equal(match?.trip, trip);
  assert.equal(match?.offer, offer);
  assert.equal(matchCashFlight(popup, [trip], result, 1, 0), undefined);
  assert.notEqual(cashRowKey(popup, 1), cashRowKey({ ...popup, trips: [{ ...trip, id: 'other' }] }, 1));
  assert.ok(match && purchaseComparison(match, popup, DEFAULT_PURCHASE_OFFERS));
});

const flexibleQuery = { ...query, date: '2026-12-14' };
const flexibleTrip: TripSummary = { ...trip, miles: 108000, departsAt: '2026-12-14T20:00', carriers: ['EK'], connections: ['DXB'],
  flightNumbers: ['EK42', 'EK652'] };
const flexibleRow = { ...row, date: flexibleQuery.date, miles: 108000, source: 'qantas' };
const flexibleOffer: CashOffer = { priceUsd: 4000, airlines: ['Emirates'], segments: [
  { ...offer.segments[0], origin: 'STN', destination: 'DXB', departsAt: '2026-12-14T20:15', arrivesAt: '2026-12-15T07:10', flightNumber: 'EK68' },
  { ...offer.segments[1], origin: 'DXB', departsAt: '2026-12-15T09:40', arrivesAt: '2026-12-15T14:55', flightNumber: 'EK652' },
] };
const flexibleResult = { ...result, query: { ...flexibleQuery, origin: 'STN' }, offers: [flexibleOffer] };

test('same flight with different departure time is a labeled comparison, with a two-hour limit', async () => {
  const q = { ...query, origin: 'MAD', destination: 'NRT', date: '2027-08-12' };
  const award: TripSummary = { ...trip, miles: 103500, departsAt: '2027-08-12T21:20:00', arrivesAt: '2027-08-13T18:35:00',
    durationMin: 855, stops: 0, connections: [], carriers: ['IB'], flightNumbers: ['IB281'], segments: undefined };
  const r = { ...row, ...q, miles: award.miles, source: 'iberia' };
  const segment = { origin: 'MAD', destination: 'NRT', flightNumber: 'IB281', departsAt: '2027-08-12T20:10',
    arrivesAt: '2027-08-13T17:25', durationMin: 855 };
  const candidate: CashOffer = { priceUsd: 5199, airlines: ['Iberia'], segments: [segment] };
  const initial = { ...result, query: q, offers: [candidate] };
  assert.equal(matchCashFlight(r, [award], initial, 1), undefined);
  const match = matchCashFlight(r, [award], initial, 1, undefined, undefined, true);
  assert.equal(match?.scheduleMismatch, true);
  assert.equal(match?.identical, false);
  const at = (time: string, flightNumber = 'IB281') => ({ ...initial, offers: [{ ...candidate, segments: [{ ...segment, flightNumber, departsAt: `2027-08-12T${time}` }] }] });
  assert.ok(matchCashFlight(r, [award], at('19:20'), 1, undefined, undefined, true));
  assert.equal(matchCashFlight(r, [award], at('19:19'), 1, undefined, undefined, true), undefined);
  assert.equal(matchCashFlight(r, [award], at('20:10', 'IB283'), 1, undefined, undefined, true), undefined);
  assert.equal(matchCashFlight(r, [award], { ...initial, query: { ...q, date: '2027-08-13' } }, 1, undefined, undefined, true), undefined);
  assert.equal(matchCashFlight(r, [award], { ...initial, query: { ...q, cabin: 'economy' } }, 1, undefined, undefined, true), undefined);
  const otherRoute = { ...initial, query: { ...q, origin: 'BCN' }, offers: [{ ...candidate, segments: [{ ...segment, origin: 'BCN' }] }] };
  assert.equal(matchCashFlight(r, [award], otherRoute, 1, undefined, undefined, true), undefined);
  const calls: CashQuery[] = [];
  const found = await findCashComparison(r, [award], { ...initial, offers: [] }, 1, undefined, undefined, async (search) => {
    calls.push(search);
    return { ...initial, query: search, offers: search.departureEndHour === 24 ? [candidate] : [] };
  }, () => false);
  assert.equal(found.match?.offer, candidate);
  assert.equal(found.match?.scheduleMismatch, true);
  assert.ok(calls.some((call) => call.departureHour === 19 && call.departureEndHour === 24));
  const exact = { ...candidate, priceUsd: 7000, segments: [{ ...segment, departsAt: '2027-08-12T21:20' }] };
  assert.equal(matchCashFlight(r, [award], { ...initial, offers: [candidate, exact] }, 1, undefined, undefined, true)?.offer, exact);
});

test('PEK Emirates alternative accepts 35-minute departure shift and different onward flight', async () => {
  const q = { ...query, origin: 'PEK', destination: 'MAD', date: '2027-01-24' };
  const award = { ...trip, miles: 83000, durationMin: 2165, departsAt: '2027-01-24T07:25:00',
    arrivesAt: '2027-01-25T13:30:00', stops: 1, connections: ['DXB'], carriers: ['EK'], flightNumbers: ['EK309', 'EK141'] };
  const r = { ...row, ...q, miles: 83000, source: 'emirates' };
  const alternative: CashOffer = { priceUsd: 1926, airlines: ['Emirates'], segments: [
    { origin: 'PEK', destination: 'DXB', flightNumber: 'EK309', departsAt: '2027-01-24T06:50', arrivesAt: '2027-01-24T11:40', durationMin: 530 },
    { origin: 'DXB', destination: 'MAD', flightNumber: 'EK143', departsAt: '2027-01-24T14:45', arrivesAt: '2027-01-24T19:55', durationMin: 490 },
  ] };
  const initial = { ...result, query: q, offers: [alternative] };
  const match = matchCashFlight(r, [award], initial, 1, undefined, undefined, true);
  assert.equal(match?.offer, alternative);
  assert.equal(match?.flexible, true);
  assert.equal(match?.identical, false);
  assert.equal(cashJourneyDuration(alternative), 1205);
  const missingConnection = { ...award, connections: [] };
  assert.equal(matchCashFlight(r, [missingConnection], initial, 1), undefined);
  assert.equal(matchCashFlight(r, [missingConnection], initial, 1, undefined, undefined, true)?.connectionUnverified, true);
  assert.equal(matchCashFlight(r, [{ ...missingConnection, flightNumbers: ['EK307', 'EK141'] }], initial, 1, undefined, undefined, true), undefined);
  assert.equal(matchCashFlight(r, [{ ...award, connections: ['AUH'] }], initial, 1, undefined, undefined, true), undefined);
  const partial = await findCashComparison(r, [award], initial, 1, undefined, undefined, async () => { throw new Error('Temporary search failure'); }, () => false);
  assert.equal(partial.match?.offer, alternative);
  assert.equal('warning' in partial ? partial.warning : undefined, 'Temporary search failure');
});

test('flexible cash matching allows same-city airports and different first flight within exactly 60 minutes', () => {
  assert.equal(matchCashFlight(flexibleRow, [flexibleTrip], flexibleResult, 1), undefined);
  assert.equal(matchCashFlight(flexibleRow, [flexibleTrip], flexibleResult, 1, undefined, undefined, true)?.flexible, true);
  for (const time of ['19:00', '21:00']) {
    const changed = { ...flexibleResult, offers: [{ ...flexibleOffer, segments: [{ ...flexibleOffer.segments[0], departsAt: `2026-12-14T${time}` }, flexibleOffer.segments[1]] }] };
    assert.ok(matchCashFlight(flexibleRow, [flexibleTrip], changed, 1, undefined, undefined, true));
  }
  for (const departsAt of ['2026-12-14T18:59', '2026-12-14T21:01', '2026-12-15T20:15', 'invalid']) {
    const changed = { ...flexibleResult, offers: [{ ...flexibleOffer, segments: [{ ...flexibleOffer.segments[0], departsAt }, flexibleOffer.segments[1]] }] };
    assert.equal(matchCashFlight(flexibleRow, [flexibleTrip], changed, 1, undefined, undefined, true), undefined);
  }
  const wrongCity = { ...flexibleResult, query: { ...flexibleResult.query, origin: 'MAN' },
    offers: [{ ...flexibleOffer, segments: [{ ...flexibleOffer.segments[0], origin: 'MAN' }, flexibleOffer.segments[1]] }] };
  assert.equal(matchCashFlight(flexibleRow, [flexibleTrip], wrongCity, 1, undefined, undefined, true), undefined);
  const otherAirline = { ...flexibleResult, offers: [{ ...flexibleOffer, segments: [flexibleOffer.segments[0], { ...flexibleOffer.segments[1], flightNumber: 'FZ1025' }] }] };
  assert.equal(matchCashFlight(flexibleRow, [flexibleTrip], otherAirline, 1, undefined, undefined, true), undefined);
  assert.equal(matchCashFlight(flexibleRow, [{ ...flexibleTrip, connections: ['DOH'] }], flexibleResult, 1, undefined, undefined, true), undefined);
  assert.equal(matchCashFlight(flexibleRow, [{ ...flexibleTrip, miles: 99000 }], flexibleResult, 1, undefined, undefined, true), undefined);
  assert.equal(matchCashFlight(flexibleRow, [flexibleTrip], flexibleResult, 10, undefined, undefined, true), undefined);
  assert.equal(matchCashFlight(flexibleRow, [flexibleTrip], flexibleResult, 1, 0, undefined, true), undefined);
  assert.equal(matchCashFlight(flexibleRow, [{ ...flexibleTrip, mixedCabinPct: 60 }], flexibleResult, 1, 2, 80, true), undefined);
});
test('strict comparable departures outrank cheaper flexible alternatives', () => {
  const strict = { ...flexibleOffer, priceUsd: 5000, segments: [{ ...flexibleOffer.segments[0], origin: 'LHR', flightNumber: 'EK42', departsAt: flexibleTrip.departsAt }, flexibleOffer.segments[1]] };
  const alternative = { ...flexibleOffer, priceUsd: 3000, segments: [{ ...flexibleOffer.segments[0], origin: 'LHR' }, flexibleOffer.segments[1]] };
  const matched = matchCashFlight(flexibleRow, [flexibleTrip], { ...result, query: flexibleQuery, offers: [alternative, strict] }, 1, undefined, undefined, true)!;
  assert.equal(matched.offer, strict);
  assert.equal(matched.flexible, undefined);
});
test('cash fallback searches metro airports only after strict retry, choosing cheapest eligible alternative', async () => {
  const calls: CashQuery[] = [];
  const initial = { ...result, query: flexibleQuery, offers: [] };
  const matched = await findCashComparison(flexibleRow, [flexibleTrip], initial, 1, undefined, undefined, async (q) => {
    calls.push(q);
    return { ...flexibleResult, query: q, offers: q.origin === 'STN' ? [flexibleOffer] : [] };
  }, () => false);
  assert.equal(calls[0].origin, 'LHR');
  assert.equal(calls[0].departureHour, 20);
  assert.ok(calls.some((q) => q.origin === 'STN' && q.departureHour === 19 && q.departureEndHour === 22));
  assert.equal(matched.match?.flexible, true);
  assert.equal(matched.match?.offer, flexibleOffer);
  assert.equal(matched.result.query.origin, 'STN');
  let searched = false;
  const stopped = await findCashComparison(flexibleRow, [flexibleTrip], initial, 1, undefined, undefined,
    async () => { searched = true; return initial; }, () => true);
  assert.equal(searched, false);
  assert.equal(stopped.match, undefined);
  await assert.rejects(findCashComparison(flexibleRow, [flexibleTrip], initial, 1, undefined, undefined,
    async () => { throw new Error('Google search failed'); }, () => false), /Google search failed/);
});

test('hour-targeted search recovers EK8 → EK656 without substituting wrong first flights or flydubai', () => {
  const ekQuery = { ...query, date: '2026-12-10', departureHour: 9 };
  const segments = [
    { ...offer.segments[0], destination: 'DXB', departsAt: '2026-12-10T09:10', arrivesAt: '2026-12-10T20:00', flightNumber: 'EK8' },
    { ...offer.segments[1], origin: 'DXB', departsAt: '2026-12-11T02:25', arrivesAt: '2026-12-11T07:35', flightNumber: 'EK656' },
  ];
  const ekTrip = { ...trip, miles: 108000, departsAt: segments[0].departsAt, carriers: ['EK'], connections: ['DXB'],
    flightNumbers: ['EK8', 'EK656'], segments: segments.map((s) => ({ ...s, aircraft: '', aircraftCode: '', fareClass: '', distance: 0 })) };
  const ekRow = { ...row, date: ekQuery.date, source: 'qantas', miles: 108000 };
  assert.deepEqual(cashDepartureHours(ekRow, [ekTrip, ekTrip, { ...ekTrip, miles: 99000 }, { ...ekTrip, departsAt: '' }], 1), [9]);
  assert.deepEqual(cashDepartureHours(ekRow, [ekTrip], 1, 0), []);
  const exact = { priceUsd: 3364, airlines: ['Emirates'], segments };
  const wrong = { ...exact, segments: [{ ...segments[0], flightNumber: 'EK30', departsAt: '2026-12-10T15:50' }, segments[1]] };
  assert.equal(matchCashFlight(ekRow, [ekTrip], { ...result, query: ekQuery, offers: [wrong] }, 1), undefined);
  const flydubai = { ...exact, priceUsd: 3000, segments: [segments[0], { ...segments[1], flightNumber: 'FZ1025' }] };
  const matched = matchCashFlight(ekRow, [ekTrip], { ...result, query: ekQuery, offers: [wrong, flydubai, exact] }, 1)!;
  assert.equal(matched.offer, exact);
  assert.equal(matched.identical, true);
});

test('purchase comparison uses Boost x3 with existing Avios, edited rates and known matched-trip taxes', () => {
  const match = { offer: { ...offer, priceUsd: 1000 }, trip: { ...trip, miles: 5000, taxes: 50, taxesKnown: true }, identical: false };
  const offers = DEFAULT_PURCHASE_OFFERS.map((o) => o.program === 'british' ? { ...o, cpm: 1 } : o);
  const estimate = purchaseComparison(match, row, offers)!;
  assert.equal(estimate.offer.program, 'british');
  assert.equal(estimate.existingPoints, 1250);
  assert.equal(estimate.purchasedPoints, 3750);
  assert.equal(estimate.pointsUsd, 37.5);
  assert.equal(estimate.taxesUsd, 50);
  assert.equal(estimate.totalUsd, 87.5);
  assert.equal(estimate.savingsPct, 91.25);
  for (const source of ['finnair', 'british', 'qatar', 'iberia']) {
    const boost = purchaseComparison(match, { ...row, source }, DEFAULT_PURCHASE_OFFERS)!;
    assert.equal(boost.offer.program, 'british');
    assert.equal(boost.pointsUsd, 45);
  }
  const other = purchaseComparison(match, { ...row, source: 'united' }, offers)!;
  assert.equal(other.offer.program, 'united');
  assert.equal(other.purchasedPoints, 5000);
  assert.equal(other.existingPoints, 0);
  assert.equal(other.pointsUsd, 94);
  assert.equal(purchaseComparison(match, row, offers.filter((o) => o.program !== 'british')), undefined);
  const qantas = purchaseComparison(match, { ...row, source: 'qantas' }, offers)!;
  assert.equal(qantas.offer.cpm, 100 / 86.2);
  assert.equal(qantas.purchasedPoints, 5000);
  assert.equal(qantas.existingPoints, 0);
  assert.equal(qantas.pointsUsd, 5000 * (100 / 86.2) / 100);
  assert.equal(purchaseComparison(match, { ...row, source: 'singapore' }, offers), undefined);
  assert.equal(purchaseComparison(match, row, []) , undefined);
});
test('Boost x3 rounds up whole eligible Avios blocks to cover the award', () => {
  const estimate = purchaseComparison({ offer, trip: { ...trip, miles: 5001 }, identical: false }, row, DEFAULT_PURCHASE_OFFERS)!;
  assert.equal(estimate.existingPoints, 1251);
  assert.equal(estimate.purchasedPoints, 3753);
  assert.ok(estimate.existingPoints + estimate.purchasedPoints >= 5001);
});
test('purchase totals and savings stay unknown for unknown fees or FX; explicit zero fees and negative savings work', () => {
  const match = { offer: { ...offer, priceUsd: 100 }, trip, identical: false };
  const nonQatarRow = { ...row, source: 'british' };
  for (const changed of [{ taxes: 0 }, { taxes: 50, taxesKnown: false }, { taxes: 50, taxesKnown: true, taxesCurrency: 'XYZ' }]) {
    const estimate = purchaseComparison({ ...match, trip: { ...trip, ...changed } }, nonQatarRow, DEFAULT_PURCHASE_OFFERS)!;
    assert.equal(estimate.taxesUsd, undefined);
    assert.equal(estimate.totalUsd, undefined);
    assert.equal(estimate.savingsPct, undefined);
  }
  const zero = purchaseComparison({ ...match, trip: { ...trip, taxesKnown: true } }, nonQatarRow, DEFAULT_PURCHASE_OFFERS)!;
  assert.equal(zero.taxesUsd, 0);
  assert.ok(zero.savingsPct! < 0);
  const fx = purchaseComparison({ ...match, trip: { ...trip, taxes: 100, taxesKnown: true, taxesCurrency: 'EUR' } }, nonQatarRow, DEFAULT_PURCHASE_OFFERS)!;
  assert.equal(fx.taxesUsd, 108);
  assert.equal(fx.approximateFx, true);
});

test('cash match uses 09:30 first flight, not a cheaper wrong departure; shorter onward layover is comparable', () => {
  const wrong = { ...offer, priceUsd: 1000, segments: [{ ...offer.segments[0], departsAt: '2027-05-25T15:00', flightNumber: 'QR008' }, offer.segments[1]] };
  const match = matchCashFlight(row, [trip], { ...result, offers: [wrong, offer] }, 1);
  assert.equal(match?.offer, offer);
  assert.equal(match?.identical, false);
  assert.equal(comparisonValue(match!, { ...row, source: 'british' }).usdPerMile, 3183 / 65000);
  assert.equal(comparisonValue(match!, { ...row, source: 'british' }).gross, true);
});

test('matching rejects wrong airline, route, date, cabin, first flight, connecting city and missing identifiers', () => {
  for (const changed of [{ cabin: 'economy' as const }, { date: '2027-05-26' }, { origin: 'MAD' }]) {
    assert.equal(matchCashFlight(row, [trip], { ...result, query: { ...query, ...changed } }, 1), undefined);
  }
  for (const changed of [{ carriers: ['BA'] }, { connections: ['DXB'] }, { flightNumbers: [] }, { flightNumbers: ['QR119', 'QR674'] }, { departsAt: '' }]) {
    assert.equal(matchCashFlight(row, [{ ...trip, ...changed }], result, 1), undefined);
  }
  assert.equal(matchCashFlight(row, [trip], { ...result, offers: [{ ...offer, segments: [{ ...offer.segments[0], flightNumber: '' }, offer.segments[1]] }] }, 1), undefined);
});

test('award price, seats, direct-only and mixed-cabin thresholds must be eligible', () => {
  assert.equal(matchCashFlight(row, [{ ...trip, miles: 70000 }], result, 1), undefined);
  assert.equal(matchCashFlight(row, [{ ...trip, seats: 2 }], result, 3), undefined);
  assert.ok(matchCashFlight(row, [{ ...trip, seats: 0 }], result, 3));
  assert.equal(matchCashFlight(row, [trip], result, 1, 0), undefined);
  assert.equal(matchCashFlight(row, [{ ...trip, mixedCabinPct: 60 }], result, 1, 2, 80), undefined);
});

test('identical requires complete segment flight numbers and schedules, and takes precedence over comparable fare', () => {
  const exactTrip: TripSummary = { ...trip, flightNumbers: ['QR0120', 'QR676'], segments: offer.segments.map((s) => ({ ...s, aircraft: '', aircraftCode: '', fareClass: '', distance: 0 })) };
  const cheaper = { ...offer, priceUsd: 2000, segments: [offer.segments[0], { ...offer.segments[1], flightNumber: 'QR670' }] };
  const match = matchCashFlight(row, [exactTrip], { ...result, offers: [cheaper, offer] }, 1);
  assert.equal(match?.identical, true);
  assert.equal(match?.offer, offer);
});

test('valuation subtracts known taxes, guards unknown currency and flags approximate FX', () => {
  assert.deepEqual(mileValue(1000, 1000, 100, 'USD', true), { usdPerMile: .9, gross: false, approximateFx: false });
  assert.deepEqual(mileValue(1000, 1000, 100, 'XYZ', true), { usdPerMile: 1, gross: true, approximateFx: false });
  assert.equal(mileValue(1000, 1000, 100, 'EUR', true).usdPerMile, .892);
  assert.equal(mileValue(1000, 1000, 100, 'EUR', true).approximateFx, true);
  assert.equal(mileValue(1000, 1000, 108, 'USD', false).usdPerMile, 1);
  assert.equal(mileValue(100, 1000, 200, 'USD', true).usdPerMile, -.1);
  assert.throws(() => mileValue(1000, 0, 0, 'EUR', true));
  assert.equal(comparisonValue({ offer, trip: { ...trip, taxesKnown: true } , identical: false }, row).gross, false);
});

test('comparison keys invalidate on award observations, cabin, passenger filters and stop/cabin thresholds', () => {
  const key = cashRowKey(row, 1, 2, 80);
  for (const changed of [{ miles: 70000 }, { updatedAt: 'new' }, { cabin: 'first' as const }, { trips: [{ ...trip, taxes: 500 }] }]) {
    assert.notEqual(cashRowKey({ ...row, ...changed }, 1, 2, 80), key);
  }
  assert.notEqual(cashRowKey(row, 2, 2, 80), key);
  assert.notEqual(cashRowKey(row, 1, 0, 80), key);
  assert.notEqual(cashRowKey(row, 1, 2, 100), key);
});
test('minified trips require details and never match missing departure times or segment schedules', () => {
  assert.equal(hasCashTripDetails(row), true);
  const minified = { ...trip };
  Reflect.deleteProperty(minified, 'departsAt');
  const incompleteRow = { ...row, trips: [minified] };
  assert.equal(hasCashTripDetails(incompleteRow), false);
  assert.equal(matchCashFlight(incompleteRow, incompleteRow.trips!, result, 1), undefined);
  const partialSegments = offer.segments.map((s) => {
    const segment = { ...s, aircraft: '', aircraftCode: '', fareClass: '', distance: 0 };
    Reflect.deleteProperty(segment, 'departsAt');
    Reflect.deleteProperty(segment, 'arrivesAt');
    return segment;
  });
  const partial = { ...trip, flightNumbers: ['QR120', 'QR676'], segments: partialSegments };
  assert.equal(matchCashFlight(row, [partial], result, 1)?.identical, false);
});

test('cash input validation rejects malformed searches and unverified multi-adult price basis', () => {
  assert.deepEqual(validateCashQuery(query), query);
  for (const value of [null, [], {}, { ...query, origin: 'LHR;echo' }, { ...query, destination: 'LHR' }, { ...query, date: '2027-02-30' }, { ...query, cabin: 'invalid' }, { ...query, adults: 2 }]) {
    assert.throws(() => validateCashQuery(value), (error: Error & { status?: number }) => error.status === 400);
  }
  for (const departureHour of [-1, 24, 9.5, '9', null, NaN]) {
    assert.throws(() => validateCashQuery({ ...query, departureHour }));
  }
  for (const departureHour of [0, 9, 23]) {
    const targeted = { ...query, departureHour };
    assert.deepEqual(validateCashQuery(targeted), targeted);
    assert.notEqual(cashKey(targeted), cashKey(query));
    assert.notEqual(cashQueryKey(targeted), cashQueryKey(query));
  }
  const window = { ...query, departureHour: 19, departureEndHour: 22 };
  assert.deepEqual(validateCashQuery(window), window);
  assert.notEqual(cashKey(window), cashKey({ ...query, departureHour: 19 }));
  assert.notEqual(cashQueryKey(window), cashQueryKey({ ...query, departureHour: 19 }));
  for (const changed of [{ departureEndHour: 22 }, { departureHour: 19, departureEndHour: 19 },
    { departureHour: 19, departureEndHour: 25 }, { departureHour: 19, departureEndHour: '22' }]) {
    assert.throws(() => validateCashQuery({ ...query, ...changed }));
  }
});

function payload() {
  return { query: { ...query, currency: 'USD' }, observedAt: result.observedAt, searchUrl: result.searchUrl,
    itineraries: [{ price: offer.priceUsd, airlines: offer.airlines, flightNumbers: ['QR120', 'QR676'],
      flights: offer.segments.map((s) => ({
        from_airport: { code: s.origin }, to_airport: { code: s.destination }, duration: s.durationMin,
        departure: { date: s.departsAt.slice(0, 10).split('-').map(Number), time: s.departsAt.slice(11).split(':').map(Number) },
        arrival: { date: s.arrivesAt.slice(0, 10).split('-').map(Number), time: s.arrivesAt.slice(11).split(':').map(Number) },
      })) }] };
}
test('cash parser produces expected normalized fare and segment shape, and fails explicitly on corrupt data', () => {
  assert.deepEqual(parseCashResult(payload(), query), result);
  assert.throws(() => parseCashResult({ ...payload(), observedAt: null }, query));
  assert.throws(() => parseCashResult({ ...payload(), searchUrl: 'https://example.com' }, query));
  assert.throws(() => parseCashResult(payload(), { ...query, origin: 'MAD' }));
  assert.throws(() => parseCashResult({ ...payload(), query: { ...query, currency: 'EUR' } }, query));
  const bad = payload(); bad.itineraries[0].flights[0].departure.date = [2027, 2, 30];
  assert.throws(() => parseCashResult(bad, query));
  const targeted = { ...query, departureHour: 9 };
  assert.throws(() => parseCashResult(payload(), targeted));
  const targetedPayload = { ...payload(), query: { ...payload().query, departure_hour: 9 } };
  assert.deepEqual(parseCashResult(targetedPayload, targeted).query, targeted);
  assert.throws(() => parseCashResult(targetedPayload, query));
  const window = { ...query, departureHour: 19, departureEndHour: 22 };
  const windowPayload = { ...payload(), query: { ...payload().query, departure_hour: 19, departure_end_hour: 22 } };
  assert.deepEqual(parseCashResult(windowPayload, window).query, window);
  assert.throws(() => parseCashResult(windowPayload, { ...query, departureHour: 19 }));
});
test('duplicate requests share one failing process; failure does not poison later requests; successful cache is reused', async () => {
  const p1 = searchCashFlights(query), p2 = searchCashFlights(query);
  assert.equal(p1, p2);
  await assert.rejects(p1, /ENOENT/);
  await assert.rejects(searchCashFlights(query), /ENOENT/);
  cacheSet(`cash-flights:v2:USD:${cashKey(query)}`, result, 60000);
  assert.deepEqual(await searchCashFlights(query), result);
});
