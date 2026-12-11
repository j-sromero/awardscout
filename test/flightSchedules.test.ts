import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flightSchedule, parseScheduledLeg, parseFlightAwareLeg, flightAwareUrl, scheduleUrl, isScheduleRequest } from '../server/flightSchedules.ts';

function page(flight: string, origin: string, destination: string, departsAt: string, arrivesAt: string, departsAtUtc: string, arrivesAtUtc: string) {
  const data = { props: {
    initialProps: { pageProps: { isOutOfDateRange: false } },
    initialState: { flightTracker: { flight: {
      ticketHeader: { carrier: { fs: flight.slice(0, 2) }, flightNumber: flight.slice(2) },
      schedule: { scheduledDeparture: departsAt, scheduledArrival: arrivesAt, scheduledDepartureUTC: departsAtUtc, scheduledArrivalUTC: arrivesAtUtc },
      departureAirport: { iata: origin }, arrivalAirport: { iata: destination },
      additionalFlightInfo: { equipment: { iata: '359', name: 'Airbus A350-900' } },
    } } },
  } };
  return `<script>__NEXT_DATA__ = ${JSON.stringify(data)};__NEXT_LOADED_PAGES__=[];</script>`;
}
const first = page('KE864', 'PEK', 'ICN', '2027-05-27T01:30:00.000', '2027-05-27T04:40:00.000', '2027-05-26T17:30:00.000Z', '2027-05-26T19:40:00.000Z');
const second = page('KE913', 'ICN', 'MAD', '2027-05-27T09:55:00.000', '2027-05-27T18:00:00.000', '2027-05-27T00:55:00.000Z', '2027-05-27T16:00:00.000Z');
const request = {
  origin: 'PEK', destination: 'MAD', departsAt: '2027-05-27T01:30', arrivesAt: '2027-05-27T18:00',
  durationMin: 1350, flightNumbers: ['KE864', 'KE913'],
};
const unavailablePage = '<script>__NEXT_DATA__ = {"props":{"initialProps":{"pageProps":{"isOutOfDateRange":true}}}};__NEXT_LOADED_PAGES__=[];</script>';

test('parses exact-date scheduled times, aircraft and UTC segment duration', () => {
  const url = scheduleUrl('KE864', '2027-05-27');
  const leg = parseScheduledLeg(first, 'KE864', '2027-05-27', url)!;
  assert.equal(leg.origin, 'PEK');
  assert.equal(leg.destination, 'ICN');
  assert.equal(leg.durationMin, 130);
  assert.equal(leg.aircraft, 'Airbus A350-900');
  assert.equal(leg.sourceUrl, url);
});

test('rejects nearby-date and wrong-flight schedules rather than inferring them', () => {
  assert.equal(parseScheduledLeg(first, 'KE864', '2027-05-28', ''), null);
  assert.equal(parseScheduledLeg(first, 'KE913', '2027-05-27', ''), null);
  assert.equal(parseScheduledLeg(unavailablePage, 'KE864', '2027-05-27', ''), null);
});

test('zero-padded flight numbers use the same lookup and match unpadded source headers', () => {
  assert.equal(scheduleUrl('AF0201', '2027-05-27'), scheduleUrl('AF201', '2027-05-27'));
  assert.ok(parseScheduledLeg(first, 'KE0864', '2027-05-27', ''));
});

test('page format changes are explicit errors, never executed JavaScript', () => {
  assert.throws(() => parseScheduledLeg('<html>changed</html>', 'KE864', '2027-05-27', ''), /changed its response format/);
  assert.throws(() => parseScheduledLeg('<script>__NEXT_DATA__ = {invalid};__NEXT_LOADED_PAGES__=[];</script>', 'KE864', '2027-05-27', ''), SyntaxError);
});

test('validates input dates and flight identifiers before accessing the network', async () => {
  assert.ok(isScheduleRequest(request));
  for (const change of [{ flightNumbers: ['https://example.com'] }, { departsAt: '2027-02-30T01:30' }, { origin: 'ZZZ' }, { durationMin: -1 }]) {
    assert.equal(isScheduleRequest({ ...request, ...change }), false);
    await assert.rejects(flightSchedule({ ...request, ...change }), /Valid flight numbers/);
  }
});

test('looks up each segment and verifies full itinerary and elapsed duration', async (t) => {
  const urls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = new URL(String(input)); urls.push(url.href);
    return new Response(url.pathname.endsWith('/864') ? first : url.searchParams.get('date') === '27' ? second : unavailablePage);
  });
  const result = await flightSchedule(request);
  assert.equal(result.status, 'scheduled');
  assert.equal(result.segments.length, 2);
  assert.equal(result.segments[0].destination, 'ICN');
  assert.equal((Date.parse(result.segments[1].departsAtUtc!) - Date.parse(result.segments[0].arrivesAtUtc!)) / 60000, 315);
  assert.equal(result.sources.length, 2);
  assert.ok(urls.length > 0);
  const calls = urls.length;
  assert.deepEqual(await flightSchedule(request), result);
  assert.equal(urls.length, calls);
  assert.equal((await flightSchedule({ ...request, durationMin: 1340 })).status, 'unavailable');
  assert.equal((await flightSchedule({ ...request, destination: 'LHR' })).status, 'unavailable');
  assert.equal((await flightSchedule({ ...request, departsAt: '2027-05-27T01:31' })).status, 'unavailable');
});

test('returns unavailable when neither travel-date nor recent schedules exist', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return new Response(unavailablePage); });
  const result = await flightSchedule({ ...request, flightNumbers: ['EY889', 'EY103'] });
  assert.equal(result.status, 'unavailable');
  assert.deepEqual(result.segments, []);
  assert.equal(calls, 7);
});

test('falls back to a connected recent schedule without changing source dates or award summary times', async (t) => {
  const recentFirst = page('MS956', 'PEK', 'CAI', '2026-11-10T00:30:00.000', '2026-11-10T05:30:00.000', '2026-11-09T16:30:00.000Z', '2026-11-10T03:30:00.000Z');
  const recentSecond = page('MS753', 'CAI', 'MAD', '2026-11-10T09:30:00.000', '2026-11-10T13:30:00.000', '2026-11-10T07:30:00.000Z', '2026-11-10T12:30:00.000Z');
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.searchParams.get('year') !== '2026' || url.searchParams.get('month') !== '11' || url.searchParams.get('date') !== '10') return new Response(unavailablePage);
    return new Response(url.pathname.endsWith('/956') ? recentFirst : recentSecond);
  });
  const q = { ...request, flightNumbers: ['MS956', 'MS753'] };
  const result = await flightSchedule(q, new Date('2026-11-10T12:00:00Z'));
  assert.equal(result.status, 'approximate');
  assert.equal(result.segments.length, 2);
  assert.equal(result.segments[0].destination, 'CAI');
  assert.equal(result.segments[0].departsAt, '2026-11-10T00:30:00.000');
  assert.equal(q.departsAt, request.departsAt);
  assert.ok(result.sources.every((url) => url.includes('year=2026&month=11&date=10')));
  assert.equal((await flightSchedule({ ...q, destination: 'LHR' }, new Date('2026-11-10T12:00:00Z'))).status, 'unavailable');
  assert.equal((await flightSchedule({ ...q, origin: 'PKX' }, new Date('2026-11-10T12:00:00Z'))).status, 'unavailable');
});

test('network failures are explicit and retryable, not cached as unavailable', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return new Response('Rate limit', { status: 429 }); });
  const q = { ...request, flightNumbers: ['AF201', 'AF1000'] };
  await assert.rejects(flightSchedule(q), /HTTP 429/);
  await assert.rejects(flightSchedule(q), /HTTP 429/);
  assert.equal(calls, 2);
});

test('ranks recent connections by flights plus layovers instead of accepting the first overnight option', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.searchParams.get('year') !== '2026' || url.searchParams.get('month') !== '9') return new Response(unavailablePage);
    const day = url.searchParams.get('date');
    if (url.pathname.endsWith('/345') && (day === '10' || day === '11')) {
      return new Response(page('CX345', 'PEK', 'HKG', `2026-09-${day}T07:30:00.000`, `2026-09-${day}T11:10:00.000`,
        `2026-09-${day === '10' ? '09' : '10'}T23:30:00.000Z`, `2026-09-${day}T03:10:00.000Z`));
    }
    if (url.pathname.endsWith('/297') && day === '11') {
      return new Response(page('CX297', 'HKG', 'MAD', '2026-09-11T12:40:00.000', '2026-09-11T21:30:00.000',
        '2026-09-11T04:40:00.000Z', '2026-09-11T19:30:00.000Z'));
    }
    return new Response(unavailablePage);
  });
  const q = { ...request, flightNumbers: ['CX345', 'CX297'], durationMin: 1200 };
  const now = new Date('2026-09-10T12:00:00Z');
  const result = await flightSchedule(q, now);
  assert.equal(result.status, 'approximate');
  assert.equal(result.segments[0].departsAt.slice(0, 10), '2026-09-11');
  assert.deepEqual(result.durationCheck, {
    flightMinutes: 1110, layoverMinutes: 90, totalMinutes: 1200, awardMinutes: 1200, differenceMinutes: 0,
  });
  const mismatch = await flightSchedule({ ...q, durationMin: 1230 }, now);
  assert.equal(mismatch.durationCheck?.totalMinutes, 1200);
  assert.equal(mismatch.durationCheck?.differenceMinutes, -30);
});

test('parses FlightAware trackpollBootstrap and aligns seasonal legs with recent legs', async (t) => {
  assert.equal(flightAwareUrl('AF0201'), 'https://www.flightaware.com/live/flight/AFR201');
  const faHtml = (origin: string, originTz: string, dest: string, destTz: string, dep: number, arr: number) =>
    `<script>var trackpollBootstrap = ${JSON.stringify({
      flights: {
        'id-1': {
          origin: { iata: origin, TZ: `:${originTz}` },
          destination: { iata: dest, TZ: `:${destTz}` },
          gateDepartureTimes: { scheduled: dep },
          gateArrivalTimes: { scheduled: arr },
          aircraft: { type: 'B789', typeDetails: { manufacturer: 'Boeing', model: '787-9 Dreamliner' } },
        },
      },
    })};</script>`;
  // 2026-10-24T23:55 Asia/Shanghai -> 2026-10-25T05:40 Europe/Paris (12h 45m = 765m)
  const af201Html = faHtml('PEK', 'Asia/Shanghai', 'CDG', 'Europe/Paris', 1792857300, 1792903200);
  const parsed = parseFlightAwareLeg(af201Html, 'AF0201', 'https://www.flightaware.com/live/flight/AFR201')!;
  assert.equal(parsed.origin, 'PEK');
  assert.equal(parsed.destination, 'CDG');
  assert.equal(parsed.departsAt, '2026-10-24T23:55:00');
  assert.equal(parsed.arrivesAt, '2026-10-25T05:40:00');
  assert.equal(parsed.durationMin, 765);
  assert.equal(parsed.aircraft, 'Boeing 787-9 Dreamliner');

  // AF1000 recent on 2026-12-02: 07:00 CDG -> 09:10 MAD (2h 10m = 130m)
  const af1000Fs = page('AF1000', 'CDG', 'MAD', '2026-12-02T07:00:00.000', '2026-12-02T09:10:00.000', '2026-12-02T06:00:00.000Z', '2026-12-02T08:10:00.000Z');
  // UX1028 recent on 2026-12-02: 10:35 ORY -> 12:40 MAD (airport change CDG -> ORY)
  const ux1028Fs = page('UX1028', 'ORY', 'MAD', '2026-12-02T10:35:00.000', '2026-12-02T12:40:00.000', '2026-12-02T09:35:00.000Z', '2026-12-02T11:40:00.000Z');
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('flightaware.com/live/flight/AFR201')) return new Response(af201Html);
    if (url.includes('/AF/1000') && url.includes('year=2026&month=12&date=2')) return new Response(af1000Fs);
    if (url.includes('/UX/1028') && url.includes('year=2026&month=12&date=2')) return new Response(ux1028Fs);
    return new Response(unavailablePage);
  });
  const now = new Date('2026-12-02T12:00:00Z');
  const combined = await flightSchedule({
    origin: 'PEK', destination: 'MAD', departsAt: '2027-05-27T23:05', arrivesAt: '2027-05-28T09:10',
    durationMin: 965, flightNumbers: ['AF0201', 'AF1000'],
  }, now);
  assert.equal(combined.status, 'approximate');
  assert.equal(combined.segments.length, 2);
  assert.equal(combined.segments[0].destination, 'CDG');
  assert.equal(combined.segments[1].departsAt, '2026-10-25T07:00:00');
  assert.equal(combined.durationCheck?.layoverMinutes, 80);

  const airportChange = await flightSchedule({
    origin: 'PEK', destination: 'MAD', departsAt: '2027-05-27T23:05', arrivesAt: '2027-05-28T12:55',
    durationMin: 1190, flightNumbers: ['AF201', 'UX1028'],
  }, now);
  assert.equal(airportChange.status, 'approximate');
  assert.equal(airportChange.segments[0].destination, 'CDG');
  assert.equal(airportChange.segments[1].origin, 'ORY');
});
