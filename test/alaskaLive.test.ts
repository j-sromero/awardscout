import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAlaskaCalendar, searchAlaskaCalendar, setAlaskaRunner, validateAlaskaRequest, type AlaskaLiveRequest } from '../server/alaskaLive.ts';

const request: AlaskaLiveRequest = { origin: 'MAD', destination: 'JFK', date: '2027-02-05', adults: 2 };
const result = () => ({
  origin: request.origin, destination: request.destination, month: '2027-02', adults: 2, cabin: 'business',
  source: 'https://www.alaskaair.com/search/calendar?O=MAD&D=JFK&OD=2027-02-05&A=2&RT=false&ShoppingMethod=onlineaward&CM=2027-02&FareType=Business',
  retrievedAt: '2026-12-11T12:00:00Z', fareBasis: 'per person, one way',
  days: Array.from({ length: 28 }, (_, i) => ({ date: `2027-02-${String(i + 1).padStart(2, '0')}`, available: false })),
});

afterEach(() => setAlaskaRunner());

test('validates route, real date and passenger count before running', () => {
  assert.deepEqual(validateAlaskaRequest(request), request);
  for (const patch of [{ origin: 'ZZZ' }, { destination: 'MAD' }, { date: '2027-02-30' }, { adults: 0 }, { adults: 9 }, { adults: 1.5 }]) {
    assert.throws(() => validateAlaskaRequest({ ...request, ...patch }), { status: 400 });
  }
});

test('accepts a complete matching calendar and rejects wrong provenance and malformed days', () => {
  const good = result();
  good.days[4] = { date: '2027-02-05', available: true, pointsPerPerson: 55000, usdTaxesPerPerson: 67.25 } as typeof good.days[number];
  const parsed = parseAlaskaCalendar(good, request);
  assert.deepEqual(parsed.days[4], { date: '2027-02-05', available: true, pointsPerPerson: 55000, usdTaxesPerPerson: 67.25 });
  assert.throws(() => parseAlaskaCalendar({ ...good, source: good.source.replace('A=2', 'A=1') }, request), /source/);
  assert.throws(() => parseAlaskaCalendar({ ...good, source: good.source.replace('https://', 'https://user@') }, request), /source/);
  assert.throws(() => parseAlaskaCalendar({ ...good, adults: 1 }, request), /match/);
  assert.throws(() => parseAlaskaCalendar({ ...good, days: good.days.slice(0, -1) }, request), /incomplete/);
  assert.throws(() => parseAlaskaCalendar({ ...good, days: good.days.map(() => good.days[0]) }, request), /date/);
  assert.throws(() => parseAlaskaCalendar({ ...good, days: good.days.map((d, i) => i === 4 ? { ...d, usdTaxesPerPerson: -1 } : d) }, request), /fare/);
});

test('allows one live search at a time and releases the slot after success or failure', async () => {
  let release: ((value: unknown) => void) | undefined;
  setAlaskaRunner(() => new Promise((resolve) => { release = resolve; }));
  const first = searchAlaskaCalendar(request, new AbortController().signal);
  await assert.rejects(searchAlaskaCalendar(request, new AbortController().signal), { status: 409 });
  release!(result());
  assert.equal((await first).days.length, 28);
  setAlaskaRunner(async () => { throw new Error('browser failed'); });
  await assert.rejects(searchAlaskaCalendar(request, new AbortController().signal), /browser failed/);
  setAlaskaRunner(async () => result());
  assert.equal((await searchAlaskaCalendar(request, new AbortController().signal)).month, '2027-02');
});

test('does not start an already cancelled search', async () => {
  let called = false;
  setAlaskaRunner(async () => { called = true; return result(); });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(searchAlaskaCalendar(request, controller.signal), { status: 499 });
  assert.equal(called, false);
});

test('passes cancellation to the active browser runner and releases the slot', async () => {
  setAlaskaRunner((_q, signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
  }));
  const controller = new AbortController();
  const pending = searchAlaskaCalendar(request, controller.signal);
  controller.abort();
  await assert.rejects(pending, /cancelled/);
  setAlaskaRunner(async () => result());
  assert.equal((await searchAlaskaCalendar(request, new AbortController().signal)).days.length, 28);
});
