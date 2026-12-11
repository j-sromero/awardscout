import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bookingLinksForFlight, britishAirwaysAwardUrl, finnairAwardUrl, iberiaAwardUrl, qatarAwardUrl } from '../server/bookingLinks.ts';

test('Finnair award URL carries the selected route and date for one adult', () => {
  const url = new URL(finnairAwardUrl('HEL', 'JFK', '2027-04-12'));
  assert.equal(url.origin + url.pathname, 'https://www.finnair.com/gb-en/booking/flight-selection');
  assert.deepEqual(JSON.parse(url.searchParams.get('json')!), {
    flights: [{ origin: 'HEL', destination: 'JFK', departureDate: '2027-04-12' }],
    cabin: 'MIXED', adults: 1, c15s: 0, children: 0, infants: 0, isAward: true,
  });
  const back = new URL(finnairAwardUrl('JFK', 'HEL', '2027-04-20'));
  assert.deepEqual(JSON.parse(back.searchParams.get('json')!).flights, [{ origin: 'JFK', destination: 'HEL', departureDate: '2027-04-20' }]);
});

test('BA reward form carries the selected route and date as a one-way award search', () => {
  const url = new URL(britishAirwaysAwardUrl(' lhr ', 'mad', '2027-04-12')!);
  assert.equal(url.origin + url.pathname, 'https://www.britishairways.com/travel/redeem/execclub/_gf/es_es');
  for (const [key, value] of Object.entries({
    departurePoint: 'LHR', destinationPoint: 'MAD', departInputDate: '12/04/27',
    oneWay: 'true', NumberOfAdults: '1', aviosapp: 'true', redemption_type: 'STD_RED', CabinCode: 'M',
  })) assert.equal(url.searchParams.get(key), value, key);
  const inbound = new URL(britishAirwaysAwardUrl('MAD', 'LHR', '2027-05-01')!);
  assert.equal(inbound.searchParams.get('departurePoint'), 'MAD');
  assert.equal(inbound.searchParams.get('destinationPoint'), 'LHR');
  assert.equal(inbound.searchParams.get('departInputDate'), '01/05/27');
});

test('invalid route and date do not produce a BA booking URL', () => {
  for (const [from, to, date] of [
    ['', 'MAD', '2027-04-12'], ['LHR', 'LHR', '2027-04-12'], ['LH&', 'MAD', '2027-04-12'],
    ['LHR', 'MAD', '2027-02-29'], ['LHR', 'MAD', ''], ['LHR', 'MAD', '2027-4-12'],
  ]) assert.equal(britishAirwaysAwardUrl(from, to, date), undefined);
});

test('Iberia reward URL carries the selected route, date and award mode for one adult', () => {
  const url = new URL(iberiaAwardUrl(' mad ', 'jfk', '2027-04-12')!);
  assert.equal(url.origin + url.pathname, 'https://www.iberia.com/flights/');
  assert.equal(url.hash, '#!/availability');
  for (const [key, value] of Object.entries({
    market: 'US', language: 'en', TRIP_TYPE: '1', BEGIN_CITY_01: 'MAD', END_CITY_01: 'JFK',
    BEGIN_DAY_01: '12', BEGIN_MONTH_01: '202704', BEGIN_YEAR_01: '2027',
    END_DAY_01: '', END_MONTH_01: '', END_YEAR_01: '', FARE_TYPE: 'R', pagoAvios: 'true',
    ADT: '1', CHD: '0', INF: '0',
  })) assert.equal(url.searchParams.get(key), value, key);
  const back = new URL(iberiaAwardUrl('JFK', 'MAD', '2027-05-01')!);
  assert.equal(back.searchParams.get('BEGIN_CITY_01'), 'JFK');
  assert.equal(back.searchParams.get('END_CITY_01'), 'MAD');
  assert.equal(back.searchParams.get('BEGIN_DAY_01'), '01');
  assert.equal(back.searchParams.get('BEGIN_MONTH_01'), '202705');
});

test('invalid route or date does not produce an Iberia booking URL', () => {
  for (const [from, to, date] of [
    ['', 'JFK', '2027-04-12'], ['MAD', 'MAD', '2027-04-12'], ['M&D', 'JFK', '2027-04-12'],
    ['MAD', 'JFK', '2027-02-29'], ['MAD', 'JFK', ''], ['MAD', 'JFK', '2027-4-12'],
  ]) assert.equal(iberiaAwardUrl(from, to, date), undefined);
});

test('Qatar award URL carries route, date, one-way, cabin and Avios mode', () => {
  const url = new URL(qatarAwardUrl(' lhr ', 'doh', '2027-03-15', 'business')!);
  assert.equal(url.origin + url.pathname, 'https://www.qatarairways.com/app/booking/flight-selection');
  for (const [key, value] of Object.entries({
    fromStation: 'LHR', toStation: 'DOH', departing: '2027-03-15', tripType: 'O',
    bookingClass: 'B', adults: '1', children: '0', infants: '0',
    flexibleDate: 'off', qmilesFlow: 'true', allowRedemption: 'Y',
  })) assert.equal(url.searchParams.get(key), value, key);
  assert.equal(new URL(qatarAwardUrl('LHR', 'DOH', '2027-03-15', 'first')!).searchParams.get('bookingClass'), 'F');
  assert.equal(new URL(qatarAwardUrl('LHR', 'DOH', '2027-03-15')!).searchParams.get('bookingClass'), 'E');
  assert.equal(new URL(qatarAwardUrl('LHR', 'MLE', '2027-04-12', 'business', 2)!).searchParams.get('adults'), '2');
});

test('invalid route, date and unsupported cabin do not produce a Qatar URL', () => {
  for (const [from, to, date] of [
    ['', 'DOH', '2027-03-15'], ['LHR', 'LHR', '2027-03-15'], ['LH&', 'DOH', '2027-03-15'],
    ['LHR', 'DOH', '2027-02-29'], ['LHR', 'DOH', ''], ['LHR', 'DOH', '2027-3-15'],
  ]) assert.equal(qatarAwardUrl(from, to, date), undefined);
  assert.equal(qatarAwardUrl('LHR', 'DOH', '2027-03-15', 'premium'), undefined);
  for (const adults of [0, -1, 1.5, 10, NaN]) assert.equal(qatarAwardUrl('LHR', 'DOH', '2027-03-15', 'business', adults), undefined);
});

test('only Qatar programme links on Qatar domains are enriched; original links remain for missing context', () => {
  const links = [
    { label: 'Qatar', link: 'https://www.qatarairways.com/en/homepage.html?utm_source=seatsaero', primary: true },
    { label: 'Other', link: 'https://example.com/book' },
    { label: 'Lookalike', link: 'https://qatarairways.com.example.com/' },
    { label: 'Malformed', link: 'not a URL' },
  ];
  const row = { source: 'qatar', origin: 'LHR', destination: 'DOH', date: '2027-03-15', cabin: 'business' as const };
  const result = bookingLinksForFlight(links, row);
  assert.equal(new URL(result[0].link).searchParams.get('fromStation'), 'LHR');
  assert.equal(result[0].label, links[0].label);
  assert.equal(result[0].primary, true);
  assert.equal(new URL(bookingLinksForFlight(links, { ...row, minSeats: 2 })[0].link).searchParams.get('adults'), '2');
  assert.deepEqual(result.slice(1), links.slice(1));
  assert.deepEqual(bookingLinksForFlight(links, { ...row, source: 'british' }), links);
  assert.deepEqual(bookingLinksForFlight(links), links);
  assert.deepEqual(bookingLinksForFlight(links, { ...row, date: '' }), links);
  assert.deepEqual(bookingLinksForFlight(links, { ...row, cabin: 'premium' }), links);
  assert.deepEqual(bookingLinksForFlight(links, { ...row, minSeats: 10 }), links);
  assert.deepEqual(links[0].link, 'https://www.qatarairways.com/en/homepage.html?utm_source=seatsaero');
});
