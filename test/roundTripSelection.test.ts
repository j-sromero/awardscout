import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availableBookingUrl, compatibleStay, matchesLegFilters, prefilledBookingUrl } from '../web/src/lib/roundTripSelection.ts';

const out = { origin: 'LHR', destination: 'DOH', date: '2028-02-28', cabin: 'business' as const, source: 'qatar' };
const ret = { ...out, origin: 'DOH', destination: 'LHR', date: '2028-03-02' };

test('per-leg airport and inclusive date filters are independent and optional', () => {
  const blank = { origin: '', destination: '', startDate: '', endDate: '' };
  assert.equal(matchesLegFilters(out, blank), true);
  assert.equal(matchesLegFilters(ret, blank), true);
  const outbound = { origin: 'LHR', destination: 'DOH', startDate: '2028-02-28', endDate: '2028-02-28' };
  assert.equal(matchesLegFilters(out, outbound), true);
  assert.equal(matchesLegFilters(ret, outbound), false);
  assert.equal(matchesLegFilters({ ...out, origin: 'LGW' }, outbound), false);
  assert.equal(matchesLegFilters({ ...out, destination: 'DXB' }, outbound), false);
  assert.equal(matchesLegFilters({ ...out, date: '2028-02-27' }, outbound), false);
  assert.equal(matchesLegFilters({ ...out, date: '2028-02-29' }, outbound), false);
  assert.equal(matchesLegFilters(ret, { ...blank, startDate: '2028-03-02' }), true);
  assert.equal(matchesLegFilters(ret, { ...blank, endDate: '2028-03-02' }), true);
});

test('return compatibility uses calendar nights, exact reverse airports, cabin and stay bounds', () => {
  assert.equal(compatibleStay(out, ret, 3, 3), 3);
  assert.equal(compatibleStay(out, ret, 1, 2), undefined);
  assert.equal(compatibleStay(out, { ...ret, date: '2028-02-27' }, 1, 60), undefined);
  assert.equal(compatibleStay(out, { ...ret, date: '2028-02-30' }, 1, 60), undefined);
  assert.equal(compatibleStay(out, { ...ret, origin: 'DXB' }, 1, 60), undefined);
  assert.equal(compatibleStay(out, { ...ret, destination: 'LGW' }, 1, 60), undefined);
  assert.equal(compatibleStay(out, { ...ret, cabin: 'economy' }, 1, 60), undefined);
});

test('known programmes create separate prefilled award URLs', () => {
  assert.equal(new URL(prefilledBookingUrl(out, 2)!).searchParams.get('adults'), '2');
  assert.equal(new URL(prefilledBookingUrl(ret, 2)!).searchParams.get('fromStation'), 'DOH');
  assert.equal(new URL(prefilledBookingUrl({ ...out, source: 'british' })!).searchParams.get('departurePoint'), 'LHR');
  assert.equal(new URL(prefilledBookingUrl({ ...out, source: 'iberia' })!).searchParams.get('BEGIN_CITY_01'), 'LHR');
  const fin = new URL(prefilledBookingUrl({ ...out, source: 'finnair' })!);
  assert.equal(JSON.parse(fin.searchParams.get('json')!).flights[0].departureDate, out.date);
  assert.equal(prefilledBookingUrl({ ...out, source: 'finnair', date: '2028-02-30' }), undefined);
  assert.equal(prefilledBookingUrl({ ...out, source: 'qatar', cabin: 'premium' }), undefined);
  assert.equal(prefilledBookingUrl({ ...out, source: 'other' }), undefined);
});

test('fallback chooses a secure primary link or first secure alternative', () => {
  const links = [{ link: 'javascript:alert(1)', primary: true }, { link: 'http://example.com' }, { link: 'https://first.example' }, { link: 'https://primary.example', primary: true }];
  assert.equal(availableBookingUrl(links), 'https://primary.example');
  assert.equal(availableBookingUrl(links.slice(0, 3)), 'https://first.example');
  assert.equal(availableBookingUrl(links.slice(0, 2)), undefined);
});
