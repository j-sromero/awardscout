import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMessage, type ParsedQuery } from '../server/ai/parser.ts';
import { TODAY } from './helpers.ts';

const keys = (l: { key: string }[]) => l.map((p) => p.key);
const parse = (s: string) => parseMessage(s, { today: TODAY });

interface Expect {
  intent: ParsedQuery['intent']; lang?: 'en' | 'es'; o?: string[]; d?: string[]; dates?: [string, string]; exact?: boolean; ret?: [string, string];
  cabins?: string[]; pax?: number; maxMiles?: number; direct?: boolean; rt?: boolean; src?: string[]; car?: string[]; any?: boolean;
  idx?: number; extra?: (p: ParsedQuery) => void;
}

const CASES: [string, Expect][] = [
  ['business class from Madrid to Tokyo in March', { intent: 'flight', lang: 'en', o: ['MAD'], d: ['TYO'], dates: ['2027-03-01', '2027-03-31'], cabins: ['business'] }],
  ['Vuelos en business de Madrid a Nueva York en marzo para 2 personas', { intent: 'flight', lang: 'es', o: ['MAD'], d: ['NYC'], dates: ['2027-03-01', '2027-03-31'], cabins: ['business'], pax: 2 }],
  ['JFK to LHR first class under 100k miles', { intent: 'flight', o: ['JFK'], d: ['LHR'], cabins: ['first'], maxMiles: 100000 }],
  ['MAD-NRT J 15 Apr', { intent: 'flight', o: ['MAD'], d: ['NRT'], dates: ['2027-04-15', '2027-04-15'], exact: true, cabins: ['business'] }],
  ['Find me Qsuites from Doha to anywhere in Europe', { intent: 'explore', o: ['DOH'], d: ['europe'], cabins: ['business'], car: ['QR'], any: true }],
  ['cheapest business to Japan from the US west coast next month using aeroplan', { intent: 'flight', o: ['us-west-coast'], d: ['japan'], dates: ['2026-12-01', '2026-12-31'], src: ['aeroplan'] }],
  ['Quiero ir a Tokio en primera clase con Iberia en abril, solo directos', { intent: 'flight', lang: 'es', o: [], d: ['TYO'], cabins: ['first'], direct: true, src: ['iberia'] }],
  ['round trip SFO to Paris, leaving May 3 returning May 17, 2 adults, economy', { intent: 'flight', o: ['SFO'], d: ['PAR'], dates: ['2027-05-03', '2027-05-03'], ret: ['2027-05-17', '2027-05-17'], rt: true, cabins: ['economy'], pax: 2 }],
  ['from Chicago or Detroit to Rome or Milan in June, nonstop', { intent: 'flight', o: ['CHI', 'DTW'], d: ['ROM', 'MIL'], direct: true }],
  ['Alert me when business opens up from Madrid to Bogota under 70k avios', { intent: 'watch', o: ['MAD'], d: ['BOG'], maxMiles: 70000 }],
  ['hotels in Paris for 3 nights in April with Hyatt', { intent: 'hotel', d: ['PAR'], extra: (p) => { assert.deepEqual(p.hotelBrands, ['hyatt']); assert.equal(p.nights?.min, 3); } }],
  ['what are the transfer partners of Chase?', { intent: 'program_info', extra: (p) => assert.deepEqual(p.banks, ['chase']) }],
  ['how much is aeroplan worth', { intent: 'program_info', extra: (p) => assert.deepEqual(p.programTopics, ['aeroplan']) }],
  ['details #3', { intent: 'details', idx: 3 }],
  ['show me option 2', { intent: 'details', idx: 2 }],
  ['the first one', { intent: 'details', idx: 1 }],
  ['Madrid a Cancún ida y vuelta del 10 al 20 de julio', { intent: 'flight', lang: 'es', o: ['MAD'], d: ['CUN'], dates: ['2027-07-10', '2027-07-10'], ret: ['2027-07-20', '2027-07-20'], rt: true }],
  ['Lima to Cusco tomorrow', { intent: 'flight', o: ['LIM'], d: ['CUZ'], dates: ['2026-11-27', '2026-11-27'] }],
  ['NYC to Tel Aviv on United Polaris in late January', { intent: 'flight', o: ['NYC'], d: ['TLV'], dates: ['2027-01-20', '2027-01-31'], cabins: ['business'], car: ['UA'] }],
  ['Barcelona to Buenos Aires business with taxes under 200 euros', { intent: 'flight', o: ['BCN'], d: ['BUE'], extra: (p) => assert.ok(p.maxTaxes! > 200 && p.maxTaxes! < 240, 'EUR converted to USD') }],
  ['flights to Nice from London', { intent: 'flight', o: ['LON'], d: ['NCE'] }],
  ['Is there any J availability to Male in the Maldives?', { intent: 'flight', d: ['MLE'], cabins: ['business'] }],
  ['premium economy from Toronto to London Heathrow on Air Canada metal', { intent: 'flight', o: ['YTO'], d: ['LHR'], cabins: ['premium'], car: ['AC'] }],
  ['Delta One from Atlanta to Johannesburg', { intent: 'flight', o: ['ATL'], d: ['JNB'], cabins: ['business'], car: ['DL'] }],
  ['between Seattle and Taipei on EVA', { intent: 'flight', o: ['SEA'], d: ['TPE'], car: ['BR'] }],
  ['quota', { intent: 'quota' }],
  ['hola', { intent: 'greeting', lang: 'es' }],
  ['ayuda', { intent: 'help', lang: 'es' }],
  ['my home airport is Madrid', { intent: 'set_home', o: ['MAD'] }],
  ['reverse it', { intent: 'flight', extra: (p) => assert.equal(p.swap, true) }],
  ['and in first?', { intent: 'flight', cabins: ['first'] }],
  ['what about July?', { intent: 'flight', dates: ['2027-07-01', '2027-07-31'] }],
  ['Paris, France to Dallas', { intent: 'flight', o: ['PAR'], d: ['DFW'] }],
  ['vuelos baratos a cualquier sitio desde Madrid en semana santa', { intent: 'explore', lang: 'es', o: ['MAD'], any: true, dates: ['2027-03-19', '2027-03-29'] }],
  ['business or first from LAX to Sydney on a A380 for 4 people, max 1 stop', { intent: 'flight', o: ['LAX'], d: ['SYD'], cabins: ['business', 'first'], pax: 4, extra: (p) => { assert.equal(p.maxStops, 1); assert.deepEqual(p.aircraft, ['A380']); } }],
  ['red-eye from SFO to Boston on JetBlue Mint', { intent: 'flight', o: ['SFO'], d: ['BOS'], cabins: ['business'], car: ['B6'], extra: (p) => { assert.equal(p.departAfter, 21); assert.equal(p.departBefore, 5); } }],
  ['London to Singapore in Singapore Suites using KrisFlyer', { intent: 'flight', o: ['LON'], d: ['SIN'], cabins: ['first'], src: ['singapore'] }],
  ['escapada de fin de semana desde Barcelona en noviembre', { intent: 'flight', lang: 'es', o: ['BCN'], rt: true, extra: (p) => assert.deepEqual(p.nights, { min: 2, max: 3 }) }],
  ['Flying Blue promo to Europe from New York in February', { intent: 'flight', o: ['NYC'], d: ['europe'], src: ['flyingblue'] }],
  ['Allow connections', { intent: 'flight', extra: (p) => assert.equal(p.allowConnections, true) }],
  ['Cualquier precio', { intent: 'flight', extra: (p) => assert.equal(p.anyPrice, true) }],
];

for (const [text, e] of CASES) {
  test(`parse: ${text}`, () => {
    const p = parse(text);
    assert.equal(p.intent, e.intent, 'intent');
    if (e.lang) assert.equal(p.lang, e.lang, 'lang');
    if (e.o) assert.deepEqual(keys(p.origins), e.o, 'origins');
    if (e.d) assert.deepEqual(keys(p.destinations), e.d, 'destinations');
    if (e.dates) assert.deepEqual([p.dates?.start, p.dates?.end], e.dates, 'dates');
    if (e.exact !== undefined) assert.equal(!!p.dates?.exactDay, e.exact, 'exactDay');
    if (e.ret) assert.deepEqual([p.returnDates?.start, p.returnDates?.end], e.ret, 'returnDates');
    if (e.cabins) assert.deepEqual(p.cabins, e.cabins, 'cabins');
    if (e.pax) assert.equal(p.passengers, e.pax, 'passengers');
    if (e.maxMiles) assert.equal(p.maxMiles, e.maxMiles, 'maxMiles');
    if (e.direct !== undefined) assert.equal(!!p.directOnly, e.direct, 'directOnly');
    if (e.rt !== undefined) assert.equal(!!p.roundTrip, e.rt, 'roundTrip');
    if (e.src) assert.deepEqual(p.sources, e.src, 'sources');
    if (e.car) for (const c of e.car) assert.ok(p.carriers?.includes(c), `carrier ${c}`);
    if (e.any !== undefined) assert.equal(p.anywhere, e.any, 'anywhere');
    if (e.idx !== undefined) assert.equal(p.detailsIndex, e.idx, 'detailsIndex');
    e.extra?.(p);
  });
}

test('parse: Marriott is a bank by default but a hotel brand in a hotel conversation', () => {
  assert.equal(parse('Solo Marriott').intent, 'program_info');
  const h = parseMessage('Solo Marriott', { today: TODAY, preferHotel: true });
  assert.equal(h.intent, 'hotel');
  assert.deepEqual(h.hotelBrands, ['marriott']);
});

test('parse: never throws on junk input', () => {
  for (const s of ['', '   ', '???', '🛫🛫🛫', 'x'.repeat(5000), 'from to from to', '#', '12345', 'DROP TABLE users;']) {
    assert.doesNotThrow(() => parse(s), s.slice(0, 20));
  }
});
