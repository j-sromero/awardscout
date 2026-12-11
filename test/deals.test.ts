import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { AIRPORTS } from '../server/airports.ts';
import { DEAL_ORIGINS, findDeals } from '../server/deals.ts';

const deal = {
  origin: 'LHR', destination: 'EWR', cabin: 'business', miles_price: 80000,
  mileage_program: 'lifemiles', departs_at: '2027-03-02 15:10', stops: 0,
  taxes: '$241.49 USD', flight_numbers: 'UA15', remaining_seats: 3,
};

test('deal discovery requests all known airports in the six countries in one call', async () => {
  const calls: unknown[] = [];
  const result = await findDeals(async (name, args) => {
    calls.push({ name, args });
    return { data: { deals: [deal], has_more: true }, text: '', isError: false };
  });
  assert.deepEqual(calls, [{ name: 'find_deals', args: { origins: DEAL_ORIGINS } }]);
  const countries = new Set(['ES', 'IT', 'PT', 'FR', 'DE', 'GB']);
  assert.deepEqual(new Set(DEAL_ORIGINS), new Set(AIRPORTS.filter((a) => countries.has(a.country)).map((a) => a.iata)));
  for (const airport of ['MAD', 'FCO', 'LIS', 'CDG', 'FRA', 'LHR']) assert.ok(DEAL_ORIGINS.includes(airport));
  assert.deepEqual(result, { deals: [deal], has_more: true });
});

test('deal discovery discards out-of-country results returned by the upstream tool', async () => {
  const result = await findDeals(async () => ({
    data: { deals: [deal, { ...deal, origin: 'SYD' }, { ...deal, origin: 'SFO' }], has_more: true }, text: '', isError: false,
  }));
  assert.deepEqual(result.deals, [deal]);
});

test('empty samples and missing optional information are preserved', async () => {
  const result = await findDeals(async () => ({
    data: { deals: [{ ...deal, taxes: null, remaining_seats: null }], has_more: false }, text: '', isError: false,
  }));
  assert.equal(result.deals[0].taxes, null);
  assert.deepEqual(await findDeals(async () => ({ data: { deals: [], has_more: false }, text: '', isError: false })),
    { deals: [], has_more: false });
});

test('deal discovery reports upstream errors and malformed results', async () => {
  await assert.rejects(findDeals(async () => ({ data: null, text: 'Not available', isError: true })), /Not available/);
  await assert.rejects(findDeals(async () => ({ data: { deals: [{ ...deal, miles_price: '80k' }], has_more: false }, text: '', isError: false })), /invalid deals response/);
  await assert.rejects(findDeals(async () => ({ data: { deals: [] }, text: '', isError: false })), /invalid deals response/);
});
