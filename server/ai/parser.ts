import { alignedNormalize, detectLanguage } from './text.ts';
import { parseDates, MASK, NUM, toNum, type DateMention } from './dates.ts';
import { lookupPhrase, placeFromCode, isKnownCode, getAirport, normalize, MAX_PHRASE_WORDS, AIRPORT_BY_CODE, type Place } from '../airports.ts';
import { REGIONS } from '../reference/places.ts';
import { PROGRAMS, BANKS, AVIOS_PROGRAMS, CABINS, type Cabin, type Alliance } from '../reference/programs.ts';
import { AIRLINES, AIRLINE_BY_CODE, AIRCRAFT_PATTERNS, allianceCarriers } from '../reference/airlines.ts';
import { toUsd } from '../util.ts';
import type { SortKey } from '../search.ts';

export type Intent =
  | 'flight' | 'explore' | 'hotel' | 'details' | 'watch' | 'list_watches' | 'quota' | 'help' | 'program_info'
  | 'greeting' | 'thanks' | 'set_home' | 'reset' | 'avios' | 'ba_live' | 'unknown';

export interface PlaceMention { place: Place; text: string; pos: number; len: number; role: 'origin' | 'destination' | 'unknown'; explicit: boolean }

export interface ParsedQuery {
  intent: Intent;
  lang: 'en' | 'es';
  text: string;
  places: PlaceMention[];
  origins: Place[];
  destinations: Place[];
  anywhere: boolean;
  dates?: { start: string; end: string; text?: string; exactDay?: boolean };
  returnDates?: { start: string; end: string; text?: string; exactDay?: boolean };
  roundTrip?: boolean;
  oneWay?: boolean;
  nights?: { min: number; max: number };
  weekdays?: number[];
  cabins?: Cabin[];
  allCabins?: boolean;
  passengers?: number;
  maxMiles?: number;
  maxTaxes?: number;
  directOnly?: boolean;
  allowConnections?: boolean;
  anyPrice?: boolean;
  maxStops?: number;
  maxDurationHours?: number;
  departAfter?: number;
  departBefore?: number;
  aircraft?: string[];
  sources?: string[];
  banks?: string[];
  carriers?: string[];
  alliance?: Alliance;
  sort?: SortKey;
  view?: 'calendar' | 'map' | 'programs' | 'list';
  hotelBrands?: string[];
  detailsIndex?: number;
  programTopics?: string[];
  bankTopics?: string[];
  swap?: boolean;
  clearFilters?: boolean;
  watch?: boolean;
  theme?: string;
  /** ba_live: the finder the user named (British Airways when unset). */
  liveProgramme?: 'iberia' | 'finnair';
  understood: string[];
  unknownWords: string[];
}

export interface ParseOptions {
  today?: string; dateOrder?: 'DMY' | 'MDY';
  /** The conversation is about hotels, so ambiguous names like "Marriott" mean the hotel brand rather than the transfer bank. */
  preferHotel?: boolean;
}

// ---------------------------------------------------------------- entity index

type EntityType = 'program' | 'airline' | 'bank' | 'alliance' | 'avios' | 'hotel';
interface Entity { type: EntityType; code: string }

const ENTITY = new Map<string, Entity[]>();
let maxEntityWords = 1;
function addEntity(alias: string, e: Entity) {
  const key = normalize(alias);
  if (!key) return;
  const list = ENTITY.get(key) ?? [];
  if (!list.some((x) => x.type === e.type && x.code === e.code)) list.push(e);
  ENTITY.set(key, list);
  maxEntityWords = Math.max(maxEntityWords, key.split(' ').length);
}
for (const p of PROGRAMS) for (const a of p.aliases) addEntity(a, { type: 'program', code: p.code });
for (const a of AIRLINES) {
  addEntity(a.name, { type: 'airline', code: a.code });
  for (const al of a.aliases) addEntity(al, { type: 'airline', code: a.code });
}
for (const b of BANKS) for (const a of b.aliases) addEntity(a, { type: 'bank', code: b.code });
for (const [alias, code] of [['star alliance', 'star'], ['oneworld', 'oneworld'], ['one world', 'oneworld'], ['skyteam', 'skyteam'], ['sky team', 'skyteam']] as const) addEntity(alias, { type: 'alliance', code });
addEntity('avios', { type: 'avios', code: 'avios' });

export const HOTEL_BRANDS: Record<string, string[]> = {
  hyatt: ['hyatt', 'world of hyatt', 'park hyatt', 'grand hyatt', 'andaz', 'alila', 'thompson hotels'],
  hilton: ['hilton', 'hilton honors', 'conrad', 'waldorf', 'waldorf astoria', 'lxr', 'doubletree', 'hampton inn'],
  marriott: ['marriott bonvoy', 'ritz carlton', 'ritz-carlton', 'st regis', 'st. regis', 'sheraton', 'westin', 'w hotel', 'w hotels', 'edition hotel', 'jw marriott', 'le meridien', 'autograph collection', 'luxury collection'],
  ihg: ['ihg', 'ihg one rewards', 'intercontinental', 'kimpton', 'holiday inn', 'crowne plaza', 'regent', 'six senses', 'hotel indigo', 'vignette'],
  choice: ['choice hotels', 'choice privileges', 'comfort inn', 'cambria'],
  wyndham: ['wyndham', 'wyndham rewards', 'ramada', 'la quinta'],
  iprefer: ['i prefer', 'iprefer', 'preferred hotels'],
};
for (const [code, aliases] of Object.entries(HOTEL_BRANDS)) for (const a of aliases) addEntity(a, { type: 'hotel', code });
const MAX_ENTITY_WORDS = maxEntityWords;

// Single words that are also everyday words: only accepted with context or capitalisation.
const AMBIGUOUS_ENTITY = new Set([
  'ana', 'sas', 'lot', 'tap', 'ita', 'eva', 'gol', 'azul', 'copa', 'spirit', 'frontier', 'delta', 'united', 'american', 'british',
  'porter', 'indigo', 'peach', 'jazz', 'scoot', 'condor', 'smiles', 'velocity', 'atmos', 'saudi', 'hawaiian', 'korean', 'thai',
  'swiss', 'flair', 'breeze', 'republic', 'envoy', 'horizon', 'rex', 'alliance', 'citi', 'chase', 'wells', 'sia', 'saa', 'mea',
  'regent', 'conrad', 'westin', 'choice', 'alaska', 'qatar', 'emirates', 'mint', 'c1', 'marriott', 'hilton', 'hyatt',
]);

const PROGRAM_PRE = /\b(?:with|using|use|via|through|redeem(?:ing)?|book(?:ing)? (?:with|through)|con|usando|canjeando|mediante|my|mis|mi|from my|de mis|transfer(?:ring)?|transferir|pay with|pagar con|miles of|points of|millas de|puntos de)\s*$/;
const PROGRAM_POST = /^\s*(?:miles|mile|millas|points|puntos|pts|avios|awards?|program|programa|club|account|cuenta|balance|saldo|partners?|transfer\w*|ur|mr|currency|rewards?)\b/;
const CARRIER_PRE = /\b(?:on|aboard|flying|fly|operated by|metal|en|volando(?: con| en)?|vuela|volar con|vuelos de|operado por|aerolinea|airline|in)\s*$/;
const CARRIER_POST = /^\s*(?:airlines?|airways|air lines|flights?|vuelos?|metal|planes?|aircraft|aviones?|business|first|economy|premium|class|clase|suites?|q ?suites?|polaris|mint|operated|operado)\b/;
const PLACE_PRE = /(?:^|\s)(?:to|from|a|al|de|desde|hacia|para|in|en|into|visit|visiting|visitar|between|entre|out of|towards?|-|>|and|or|y|o)\s*(?:the\s+|el\s+|la\s+)?$/;
// Capitalised at the very start of a message these are usually just words or names.
const WEAK_AT_START = new Set(['lot', 'jazz', 'peach', 'spirit', 'frontier', 'porter', 'horizon', 'republic', 'envoy', 'alliance', 'choice', 'mint', 'regent', 'ana', 'eva', 'wells', 'conrad', 'rex', 'breeze', 'flair', 'indigo', 'scoot']);
// "United or Aeroplan": an ambiguous alias followed by a list of clear entities.
function entityKeyAfter(after: string): string | undefined {
  const words = after.replace(/^\s*(?:or|and|o|y|\/|,)\s+/, '').split(/\s+/).slice(0, 3);
  for (let l = words.length; l >= 1; l--) {
    const k = normalize(words.slice(0, l).join(' '));
    if (ENTITY.has(k) && !AMBIGUOUS_ENTITY.has(k)) return k;
  }
  return undefined;
}

// ---------------------------------------------------------------- place helpers

const STOP3 = new Set(('the and for you are can any all one two six ten new may get see fly via out how who why per our its his her has had was not but now use off top low max min mid end day eve sun sat fri mon tue wed thu jan feb mar apr jun jul aug sep oct nov dec ' +
  'por con los las del una uno dos mas que sin hay son sus muy ser ver voy ida sol mes dia ano par sea den mia san add air big tap ita lot eva sas gol ace art bar bay bed car cat dog far fun hot ice job key lab law man men net oil pay pet ' +
  'put red run say set sit son tax tea tip try war way win yes yet zoo bus cab eco eur usd gbp cpp avg est etc pts mil pls ese esa eso mis tus nos les mio tal fin hoy vez van soy era fue han has tus bad old few lie flat big art bit box buy cut ' +
  'did dry due ear eat egg end eye fan fat fit fix fox gas god got gun guy hat hit ill lay leg let lip lot mad mom mud nor odd pan pin pop pot raw row sad sex shy sky spa sum tag tie toe ton too toy two use van war wet wow aug ' +
  'pre pro sur oro mar rio kim jet aer tui gay sim bye ago lax').split(' '));
STOP3.delete('mad');
STOP3.delete('lax');
STOP3.delete('rio');

const COMMON_PLACE_WORDS = new Set(['nice', 'split', 'mobile', 'page', 'reading', 'bath', 'hope', 'orange', 'sale', 'mount', 'deal', 'best', 'eagle',
  'bend', 'gold', 'cork', 'male', 'como', 'mar', 'sur', 'paz', 'santa', 'san', 'salt', 'sol', 'dos', 'tres', 'cruz', 'juan', 'paso', 'victoria',
  'alliance', 'star', 'fort', 'port', 'lake', 'city', 'island', 'beach', 'palm', 'white', 'red', 'green', 'camp', 'valley', 'summer', 'winter',
  'spring', 'fall', 'delta', 'grand', 'mesa', 'marathon', 'union', 'independence', 'liberty', 'concord', 'florence', 'mission', 'plenty',
  'one', 'two', 'first', 'business', 'premium', 'economy', 'miles', 'points', 'hotel', 'avion', 'flight', 'fly', 'cheap', 'direct', 'trip',
  'nights', 'noches', 'america', 'bonito', 'linda', 'esperanza', 'leon', 'cancel', 'dayton', 'hilo', 'dawson', 'kingman', 'eureka', 'billings',
  'normal', 'enterprise', 'ogden', 'aurora', 'jackson', 'lincoln', 'columbus', 'charlotte', 'jacksonville', 'madison', 'monroe']);
const CITY_COUNTRY_SKIP = new Set(['charlotte', 'jackson', 'lincoln', 'columbus', 'madison', 'monroe', 'aurora', 'victoria', 'florence', 'billings']);

const ORIGIN_MARK = /(?:^|\s)(?:from|desde|de|del|leaving|departing|depart|out of|outta|saliendo de|salida de|salir de|sale de|salgo de|salimos de|origin|origen|starting (?:in|from)|start in)\s*(?:the\s+|el\s+|la\s+|los\s+|las\s+)?(?:airport of\s+|aeropuerto de\s+|city of\s+|ciudad de\s+)?$/;
const DEST_MARK = /(?:^|\s)(?:to|a|al|hacia|para|into|towards?|destination|destino|going to|arriving(?: in| at)?|arrive (?:in|at)|llegando a|llegada a|con destino a|rumbo a|in|en|visit|visiting|visitar|conocer|-|>|=>|->|2)\s*(?:the\s+|el\s+|la\s+|los\s+|las\s+)?(?:airport of\s+|aeropuerto de\s+|city of\s+|ciudad de\s+)?$/;
const BETWEEN_MARK = /(?:^|\s)(?:between|entre)\s*(?:the\s+|el\s+|la\s+)?$/;
const LIST_MARK = /^\s*(?:or|o|u|and|y|e|&|\+|\/|,|or maybe|o tal vez|maybe|quizas)?\s*(?:the\s+|el\s+|la\s+)?$/;

const ANYWHERE: Place = (() => {
  const airports = [...new Set(['europe', 'asia', 'north-america', 'south-america', 'africa', 'oceania', 'middle-east', 'caribbean']
    .flatMap((k) => REGIONS.find((r) => r.key === k)?.airports ?? []))];
  return { kind: 'region', key: 'anywhere', label: 'Anywhere', airports, seatsRegion: null };
})();
export { ANYWHERE };

// Themed "inspire me" destinations.
export const THEMES: { key: string; en: string; es: string; re: RegExp; airports: string[] }[] = [
  { key: 'beach', en: 'Beach & sun', es: 'Playa y sol', re: /\b(?:beach(?:es)?|playas?|warm|warmer|sunny|calor|caliente|calido|tropical|tropics|tropico|paradise|paraiso)\b/g,
    airports: ['CUN', 'PUJ', 'SJU', 'MBJ', 'NAS', 'AUA', 'HNL', 'OGG', 'DPS', 'HKT', 'MLE', 'SEZ', 'MRU', 'PPT', 'NAN', 'LPA', 'TFS', 'PMI', 'IBZ', 'JMK', 'JTR', 'HER', 'SJD', 'PVR', 'ZNZ', 'CEB', 'USM', 'OKA', 'CNS', 'MIA'] },
  { key: 'ski', en: 'Ski & snow', es: 'Esquí y nieve', re: /\b(?:ski(?:ing)?|esqui(?:ar)?|snow(?:board(?:ing)?)?|nieve|slopes|pistas)\b/g,
    airports: ['DEN', 'SLC', 'EGE', 'ASE', 'HDN', 'JAC', 'BZN', 'RNO', 'YVR', 'YYC', 'ZRH', 'GVA', 'INN', 'SZG', 'MUC', 'TRN', 'LYS', 'CTS', 'SCL', 'ZQN'] },
  { key: 'city', en: 'City break', es: 'Escapada urbana', re: /\b(?:city break|escapada urbana|big city|gran ciudad)\b/g,
    airports: ['LHR', 'CDG', 'FCO', 'BCN', 'AMS', 'BER', 'VIE', 'PRG', 'LIS', 'JFK', 'HND', 'ICN', 'SIN', 'HKG', 'DXB', 'IST', 'BUE', 'MEX', 'CPH', 'BUD'] },
  { key: 'safari', en: 'Safari & wildlife', es: 'Safari', re: /\b(?:safari|wildlife|fauna salvaje)\b/g, airports: ['JNB', 'CPT', 'NBO', 'JRO', 'DAR', 'WDH', 'KGL', 'EBB', 'LUN', 'VFA'] },
];

function placeContains(container: Place, inner: Place): boolean {
  if (container.airports.some((a) => inner.airports.includes(a))) return true;
  const a = getAirport(inner.airports[0] ?? '');
  if (!a) return false;
  if (container.kind === 'country') return a.country === container.key;
  if (container.kind === 'state') return a.region === container.key;
  return false;
}

// ---------------------------------------------------------------- the parser

const AMOUNT = '(\\d{1,3}(?:[.,]\\d{3})+|\\d+(?:[.,]\\d+)?)';
const KILO = '(k|K|mil|thousand|miles de|thousands?)';
const MILE_UNIT = '(miles|mile|millas|points|puntos|pts|avios|mi)';
const CUR = '(\\$|usd|us\\$|dollars?|dolares|€|eur|euros?|£|gbp|pounds?|libras|cad|aud)';

function amountToNumber(raw: string, kilo?: string): number {
  let s = raw;
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) s = s.replace(/[.,]/g, '');
  else s = s.replace(',', '.');
  let n = Number(s);
  if (kilo && /^(k|mil|thousand|miles de|thousands)$/i.test(kilo)) n *= 1000;
  return Math.round(n);
}

function currencyCode(c?: string): string {
  if (!c) return 'USD';
  if (/€|eur/.test(c)) return 'EUR';
  if (/£|gbp|pound|libra/.test(c)) return 'GBP';
  if (/cad/.test(c)) return 'CAD';
  if (/aud/.test(c)) return 'AUD';
  return 'USD';
}

export function parseMessage(original: string, opts: ParseOptions = {}): ParsedQuery {
  const n = alignedNormalize(original);
  const lang = detectLanguage(original);
  const out: ParsedQuery = { intent: 'unknown', lang, text: original, places: [], origins: [], destinations: [], anywhere: false, understood: [], unknownWords: [] };
  const trimmed = n.trim().replace(/\s+/g, ' ');

  // ----- whole-message intents -----
  if (/^(?:reset|start over|new search|clear(?: all)?|nueva busqueda|empezar de nuevo|empecemos de nuevo|borra(?:r)? todo|olvida(?:lo)?(?: todo)?|reinicia(?:r)?|limpia(?:r)?(?: todo)?)[\s.!]*$/.test(trimmed)) return { ...out, intent: 'reset' };
  if (/^(?:hi|hello|hey|hola|buenas|buenos dias|buenas tardes|buenas noches|good (?:morning|afternoon|evening)|yo|que tal|saludos|hiya|howdy|hey there|hello there|hola que tal)[\s!.,?]*(?:there|amigo|bot)?[\s!.,?]*$/.test(trimmed)) return { ...out, intent: 'greeting' };
  if (/^(?:thanks?(?: you)?(?: so much| a lot)?|thx|ty|gracias|muchas gracias|mil gracias|genial|perfect|perfecto|great|cool|awesome|nice|ok|okay|vale|guay|de acuerdo|entendido|got it)[\s!.,]*$/.test(trimmed)) return { ...out, intent: 'thanks' };
  if (/^(?:help|ayuda|\?|what can you do|que puedes hacer|que sabes hacer|how does (?:this|it) work|como funciona(?: esto)?|examples?|ejemplos?|commands|comandos|instructions|instrucciones|menu)\b/.test(trimmed) || /\b(?:what can you do|que puedes hacer|que sabes hacer)\b/.test(trimmed)) return { ...out, intent: 'help' };
  if (/\b(?:quota|rate limit|api (?:calls|usage|limit|quota)|calls? (?:left|remaining)|requests? (?:left|remaining)|how many (?:calls|requests|searches)|cuota|limite de (?:la )?api|llamadas (?:restantes|que quedan|disponibles)|cuantas (?:llamadas|busquedas)|uso de (?:la )?api)\b/.test(trimmed)) return { ...out, intent: 'quota' };
  if (/\b(?:my (?:alerts|watches|watchlist|watch list|tracked routes)|list (?:my |the )?(?:alerts|watches)|show (?:me )?(?:my |the )?(?:alerts|watches|watchlist)|what am i (?:watching|tracking)|what are you (?:watching|tracking)|mis alertas|ver (?:mis )?alertas|lista de alertas|que alertas tengo|que estoy vigilando|alertas activas|active alerts)\b/.test(trimmed)) return { ...out, intent: 'list_watches' };

  let work = n;
  const consume = (re: RegExp, fn: (m: RegExpExecArray) => boolean | void) => {
    re.lastIndex = 0;
    const spans: [number, number][] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(work))) {
      if (!m[0].length) { re.lastIndex++; continue; }
      if (fn(m) === false) continue;
      spans.push([m.index, m[0].length]);
      if (!re.global) break;
    }
    for (const [p, l] of spans) work = work.slice(0, p) + MASK.repeat(l) + work.slice(p + l);
    return spans.length > 0;
  };
  const note = (s: string) => { if (!out.understood.includes(s)) out.understood.push(s); };
  const es = lang === 'es';

  // ----- details of a previous result -----
  const detailsTrigger = /\b(?:details?|detalles?|more (?:info|information|about)|mas (?:info|informacion|detalles|sobre)|tell me (?:more )?about|show (?:me )?(?:the )?(?:flights?|segments?|itinerar(?:y|ies)|trips?)(?: for| of)?|booking links?|how (?:do i|to|can i) book|book(?:ing)?|reservar?|enlaces?|links?|cuentame|ver vuelos|itinerario|expand|open|abre|abrir|ver|see|show)\b/;
  {
    // '#' is dropped by the normalizer, so restore it from the (index-aligned) original.
    const withHash = [...n].map((c, i) => (original[i] === '#' ? '#' : c)).join('');
    const idxRe = /(?:#\s*(\d{1,3})\b|\b(?:option|opcion|result|resultado|number|numero|no\.|row|fila|item|n\.?o)\s*#?\s*(\d{1,3})\b|\b(?:the|el|la)\s+(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa]|quint[oa]|last|ultim[oa])(\s+(?:one|option|result|flight|uno|una|opcion|resultado|vuelo))?\b|\b(?:the|el|la)\s+(cheapest|mas barat[oa])\s+(?:one|option|flight|uno|una|opcion|vuelo)\b)/;
    const m = idxRe.exec(withHash);
    const words = trimmed.split(' ').length;
    const accept = m && (m[1] || m[2] || m[5] || (m[3] && (m[4] || words <= 3 || detailsTrigger.test(trimmed))));
    if (m && accept && !(m[3] && !m[4] && /^\s*(?:week|weekend|half|days?|of|semana|quincena|fin de semana)\b/.test(withHash.slice(m.index + m[0].length)))) {
      const ord: Record<string, number> = { first: 1, '1st': 1, primero: 1, primer: 1, primera: 1, second: 2, '2nd': 2, segundo: 2, segunda: 2, third: 3, '3rd': 3, tercero: 3, tercer: 3, tercera: 3, fourth: 4, '4th': 4, cuarto: 4, cuarta: 4, fifth: 5, '5th': 5, quinto: 5, quinta: 5, last: -1, ultimo: -1, ultima: -1 };
      out.detailsIndex = m[1] ?? m[2] ? Number(m[1] ?? m[2]) : m[3] ? ord[m[3]] : 1;
      out.intent = 'details';
      return out;
    }
    if (/^\s*#?\s*(\d{1,3})\s*$/.test(withHash.trim())) {
      out.detailsIndex = Number(withHash.trim().replace('#', ''));
      out.intent = 'details';
      return out;
    }
  }

  // ----- trip shape (before dates, so "ida y vuelta del 10 al 20" isn't read as a return date) -----
  if (consume(/\b(?:one[- ]?way|oneway|solo ida|only ida|just one way|only one way|ida sola|ida solamente|single trip|1 way)\b/g, () => {})) { out.oneWay = true; note(es ? 'Solo ida' : 'One way'); }
  if (consume(/\b(?:round[- ]?trips?|roundtrip|returns? (?:flights?|trips?|tickets?)|return journey|ida y vuelta|ida\/vuelta|i\/v|and back|y vuelta|y regreso|both ways|ambos sentidos|there and back|r\/t)\b/g, () => {})) out.roundTrip = true;

  // ----- dates (they mask their own spans) -----
  const dp = parseDates(work, { today: opts.today, dateOrder: opts.dateOrder });
  work = dp.text;

  // ----- cabin products -----
  const PRODUCTS: [RegExp, Cabin, string][] = [
    [/\bq\s?suites?\b/g, 'business', 'QR'], [/\bpolaris\b/g, 'business', 'UA'], [/\bclub (?:world|suite)\b/g, 'business', 'BA'],
    [/\bupper class\b/g, 'business', 'VS'], [/\bdelta one\b/g, 'business', 'DL'], [/\bflagship first\b/g, 'first', 'AA'],
    [/\bflagship business\b/g, 'business', 'AA'], [/\bla premiere\b/g, 'first', 'AF'], [/\bthe residence\b/g, 'first', 'EY'],
    [/\bfirst apartment\b/g, 'first', 'EY'], [/\bjetblue mint\b|\bmint\b(?=.*\b(?:jetblue|b6|flight|vuelo|seat)\b)/g, 'business', 'B6'],
    [/\b(?:singapore|sq|sia) suites\b|\bsuites class\b/g, 'first', 'SQ'], [/\ballegris\b/g, 'business', 'LH'],
    [/\bcathay first\b/g, 'first', 'CX'], [/\bemirates first\b/g, 'first', 'EK'], [/\blufthansa first\b/g, 'first', 'LH'],
  ];
  for (const [re, cabin, carrier] of PRODUCTS) consume(re, () => {
    out.cabins = [...new Set([...(out.cabins ?? []), cabin])];
    out.carriers = [...new Set([...(out.carriers ?? []), carrier])];
  });

  if (/\b(?:con (?:la )?vuelta|con regreso|y volver|rt)\b/.test(work)) out.roundTrip = true;

  // ----- details-free cabins -----
  const addCabins = (...c: Cabin[]) => { out.cabins = [...new Set([...(out.cabins ?? []), ...c])]; };
  consume(/\b(?:any (?:cabin|class)|all (?:cabins|classes)|cualquier (?:clase|cabina)|todas las (?:clases|cabinas)|every cabin)\b/g, () => { out.allCabins = true; });
  consume(/\b(premium economy|premium eco(?:nomy|nomica)?|turista premium|premium plus|premium select|prem(?:ium)? econ|business|first|economy|turista)\s+(?:or (?:better|higher|above)|o superior|o mejor|y superior|and up|\+)/g, (m) => {
    const order: Cabin[] = ['economy', 'premium', 'business', 'first'];
    const start = /first/.test(m[1]) ? 3 : /business/.test(m[1]) ? 2 : /prem/.test(m[1]) ? 1 : 0;
    addCabins(...order.slice(start));
  });
  consume(/\b(?:premium cabins?|cabinas? premium|lie[- ]?flats?|flat[- ]?beds?|asientos? cama|cama plana|business (?:or|o|and|y|\/) first|first (?:or|o|and|y|\/) business|business (?:o|y) primera|primera (?:o|y) business|j (?:or|o|\/) f|f (?:or|o|\/) j)\b/g, () => addCabins('business', 'first'));
  consume(/\b(?:premium economy|premium eco(?:nomy|nomica)?|turista premium|premium plus|premium select|prem(?:ium)? econ|economy premium|premium(?! cabins?)(?! class))\b/g, () => addCabins('premium'));
  consume(/\b(?:business(?: class)?|bussiness|buisness|busines|biz(?: class)?|clase (?:business|ejecutiva|preferente|negocios)|ejecutiva|preferente|negocios|j class|clase j)\b/g, () => addCabins('business'));
  consume(/\b(?:first[- ]class|1st class|primera clase|clase primera|en primera|in first|fly first|flying first|first cabin|f class)\b/g, () => addCabins('first'));
  consume(/\bfirst\b(?!\s+(?:week|weekend|half|days?|of|time|available|flight|thing|one|leg|segment|result|option|stop|date|semana|quincena|vez|opcion|resultado|vuelo|class))/g, (m) => {
    const before = work.slice(Math.max(0, m.index - 8), m.index);
    if (/\b(?:the|my|el|la|mi)\s*$/.test(before)) return false;
    addCabins('first');
  });
  consume(/\bprimera\b(?!\s+(?:semana|quincena|vez|hora|opcion|disponible|fecha|escala|parte|mitad|del mes|de (?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)))/g, (m) => {
    const before = work.slice(Math.max(0, m.index - 8), m.index);
    if (/\b(?:la|mi|una|esa|esta)\s*$/.test(before)) return false;
    addCabins('first');
  });
  consume(/\b(?:economy(?: class)?|econ|eco|coach|economica|clase turista|turista|main cabin|basic economy|clase economica|economy plus)\b/g, () => addCabins('economy'));
  // Single-letter cabin codes, only when written in capitals in the original text.
  consume(/(?<![a-z0-9])(j|f|w)(?![a-z0-9])/g, (m) => {
    const o = original[m.index];
    if (o !== o.toUpperCase()) return false;
    addCabins(({ j: 'business', f: 'first', w: 'premium' } as const)[m[1] as 'j' | 'f' | 'w']);
  });
  if (out.allCabins) out.cabins = undefined;

  // ----- duration / stops / direct -----
  consume(/\b(?:under|less than|max(?:imum)?|at most|no more than|shorter than|within|menos de|maximo|como maximo|no mas de|inferior a|<=?|up to|hasta)\s*(\d{1,2})\s*(?:h|hrs?|hours?|horas?)\b(?:\s*(?:of\s+|de\s+)?(?:flying|travel(?:ling)?|total|flight time|journey|de vuelo|de viaje|en total|travel time))?/g, (m) => { out.maxDurationHours = Number(m[1]); });
  consume(/\b(\d{1,2})\s*(?:h|hrs?|hours?|horas?)\s*(?:max(?:imum)?|or less|o menos|como maximo|tops)\b/g, (m) => { out.maxDurationHours = Number(m[1]); });
  consume(/\b(?:max(?:imum)?|at most|up to|no more than|maximo|como maximo|a lo sumo|hasta|max\.?)\s*(\d|one|two|una|un|dos)\s*(?:stops?|connections?|layovers?|escalas?|conexiones?|transbordos?)\b/g, (m) => { out.maxStops = toNum(m[1]); });
  consume(/\b(?:less than|fewer than|menos de)\s*(\d|two|three|dos|tres)\s*(?:stops?|connections?|layovers?|escalas?|conexiones?)\b/g, (m) => { out.maxStops = Math.max(0, toNum(m[1]) - 1); });
  consume(/\b(\d|one|two|una|un|dos)\s*(?:stops?|connections?|layovers?|escalas?|conexiones?)\s*(?:max(?:imum)?|or less|or fewer|o menos|como maximo|at most|tops|ok|okay|vale|is fine|esta bien)\b|\b(?:one|1|una)[- ](?:stop|escala)\b|\bsolo una escala\b|\bjust one stop\b/g, (m) => { out.maxStops = m[1] ? toNum(m[1]) : 1; });
  if (consume(/\b(?:direct(?:s| flights?| only)?|directos?|directas?|non[- ]?stops?|nonstops?|sin escalas?|without (?:stops|layovers|connections)|no (?:stops|layovers|connections)|vuelos? directos?|only direct|solo directos?|nada de escalas)\b/g, () => {})) { out.directOnly = true; out.maxStops = undefined; }
  if (consume(/\b(?:(?:with|allow(?:ing)?|accept(?:ing)?|include|including|ok with|fine with) (?:connections|stops|layovers|connecting flights)|connections? (?:are |is )?(?:ok|okay|fine)|stops? (?:are |is )?(?:ok|okay|fine)|layovers? (?:are |is )?(?:ok|okay|fine)|con escalas?|escalas? (?:permitidas|vale|ok)|(?:permite|permitir|acepta|aceptar|incluye|incluir) escalas|any (?:number of )?stops|not (?:just |only )?direct|no (?:solo )?directos?|indirect)\b/g, () => {})) out.allowConnections = true;

  // ----- time of day -----
  const hourOf = (h: string, mm?: string, ap?: string) => {
    let v = Number(h) + (mm ? Number(mm) / 60 : 0);
    if (ap && /pm|p\.m/.test(ap) && v < 12) v += 12;
    if (ap && /am|a\.m/.test(ap) && v >= 12) v -= 12;
    return v;
  };
  consume(/\b(?:after|later than|despues de las?|a partir de las?|from|desde las?)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|h|hrs)?\b/g, (m) => {
    if (!m[2] && !m[3] && !/las?\s*$/.test(m[0].slice(0, m[0].indexOf(m[1])))) return false;
    out.departAfter = hourOf(m[1], m[2], m[3]);
  });
  consume(/\b(?:before|earlier than|no later than|antes de las?|by)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|h|hrs)?\b/g, (m) => {
    if (!m[2] && !m[3] && !/las?\s*$/.test(m[0].slice(0, m[0].indexOf(m[1])))) return false;
    out.departBefore = hourOf(m[1], m[2], m[3]);
  });
  consume(/\b(?:red[- ]?eyes?|overnight flights?|vuelos? nocturnos?|nocturno|overnight)\b/g, () => { out.departAfter = 21; out.departBefore = 5; });
  consume(/\b(?:morning(?: flights?| departures?)?|in the morning|early (?:flights?|departures?)|por la manana|de manana|a primera hora|matutinos?)\b/g, () => { out.departAfter = 5; out.departBefore = 12; });
  consume(/\b(?:afternoon(?: flights?)?|in the afternoon|por la tarde|de tarde|midday|mediodia)\b/g, () => { out.departAfter = 12; out.departBefore = 18; });
  consume(/\b(?:evening(?: flights?)?|in the evening|por la noche|de noche|night flights?)\b/g, () => { out.departAfter = 17; out.departBefore = 23.99; });

  // ----- aircraft -----
  for (const ac of AIRCRAFT_PATTERNS) {
    const re = new RegExp(ac.phrase.source, 'gi');
    consume(re, () => { out.aircraft = [...new Set([...(out.aircraft ?? []), ac.label])]; });
  }

  // ----- passengers -----
  consume(new RegExp(`\\b${NUM}\\s*(?:people|persons?|personas?|pax|passengers?|pasajeros?|adults?|adultos?|travell?ers?|viajeros?|seats?|asientos?|plazas?|tickets?|billetes?|of us|de nosotros)\\b`, 'g'), (m) => {
    const v = toNum(m[1]);
    if (Number.isNaN(v) || v < 1 || v > 9) return false;
    out.passengers = v;
  });
  consume(/\b(?:for|para)\s+(\d|two|three|four|five|six|seven|eight|nine|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)\b(?!\s*(?:k|mil|thousand|miles|millas|points|puntos|pts|avios|hours?|horas?|h|am|pm|stops?|escalas?|\$|€|usd|eur|[.,]\d))/g, (m) => {
    out.passengers = toNum(m[1]);
  });
  consume(/\b(?:me and my (?:wife|husband|partner|girlfriend|boyfriend|friend|mom|dad|mother|father|son|daughter|brother|sister)|my (?:wife|husband|partner|girlfriend|boyfriend) and (?:i|me)|with my (?:wife|husband|partner|girlfriend|boyfriend|fiance|fiancee)|con mi (?:mujer|esposa|marido|esposo|pareja|novia|novio|amigo|amiga|madre|padre|hijo|hija|hermano|hermana)|mi (?:mujer|esposa|marido|esposo|pareja|novia|novio) y yo|for (?:a )?couple|en pareja|two of us|both of us|los dos|las dos|nosotros dos)\b/g, () => { out.passengers = Math.max(out.passengers ?? 0, 2); });
  consume(new RegExp(`\\b(?:family of|familia de|group of|grupo de)\\s+${NUM}\\b`, 'g'), (m) => { const v = toNum(m[1]); if (v > 0 && v < 10) out.passengers = v; });
  consume(new RegExp(`\\b(?:me and|yo y)\\s+${NUM}\\s+(?:friends|amigos|amigas|others|mas)\\b`, 'g'), (m) => { const v = toNum(m[1]); if (v > 0 && v < 9) out.passengers = v + 1; });
  consume(/(?:^|\s)[a-z]{2,12} (?:and i|and me|y yo)\b/g, (m) => { if (/\b(?:me|you|we|it|this|that)\s+and/.test(m[0])) return false; out.passengers = Math.max(out.passengers ?? 0, 2); });
  consume(/\b(?:just me|only me|solo yo|yo solo|yo sola|alone|by myself|1 person|una persona|one person|1 adult)\b/g, () => { out.passengers = 1; });

  // ----- taxes -----
  consume(new RegExp(`\\b(?:taxes|tax|fees|surcharges|tasas|impuestos|recargos|cargos|yq)\\s*(?:of\\s+|de\\s+)?(?:under|below|less than|max(?:imum)?|at most|up to|<=?|menos de|por debajo de|maximo|hasta|no mas de|inferior a|no more than)?\\s*${CUR}?\\s*${AMOUNT}\\s*${CUR}?`, 'g'), (m) => {
    const v = amountToNumber(m[2]);
    out.maxTaxes = Math.round(toUsd(v, currencyCode(m[1] ?? m[3])));
  });
  consume(new RegExp(`\\b(?:under|below|less than|max(?:imum)?|at most|up to|menos de|por debajo de|maximo|hasta|no mas de)\\s*${CUR}\\s*${AMOUNT}\\s*(?:in\\s+|en\\s+|de\\s+|of\\s+)?(?:taxes|fees|surcharges|tasas|impuestos|recargos)`, 'g'), (m) => {
    out.maxTaxes = Math.round(toUsd(amountToNumber(m[2]), currencyCode(m[1])));
  });
  consume(new RegExp(`\\b(?:under|below|less than|max(?:imum)?|at most|up to|menos de|por debajo de|maximo|hasta|no mas de)\\s*${AMOUNT}\\s*${CUR}\\s*(?:in\\s+|en\\s+|de\\s+|of\\s+)?(?:taxes|fees|surcharges|tasas|impuestos|recargos)`, 'g'), (m) => {
    out.maxTaxes = Math.round(toUsd(amountToNumber(m[1]), currencyCode(m[2])));
  });
  consume(/\b(?:low|lower|minimal|cheap|reasonable|no|without|bajas?|pocas|sin|minimas|reducidas|menos)\s+(?:fuel\s+)?(?:taxes|fees|surcharges|tasas|impuestos|recargos|yq|carrier[- ]imposed (?:fees|surcharges))\b|\b(?:no|sin)\s+(?:fuel\s+)?(?:surcharges|recargos)\b/g, () => { out.maxTaxes ??= 150; });

  // ----- miles budget -----
  const setMiles = (v: number) => { if (v >= 1000 && v <= 2_000_000) out.maxMiles = v; };
  consume(new RegExp(`\\b(?:under|below|less than|fewer than|max(?:imum)?|at most|up to|no more than|not more than|cheaper than|budget(?: of)?|within|menos de|por debajo de|maximo|como maximo|a lo sumo|hasta|no mas de|mas barato que|inferior a|presupuesto(?: de)?|<=?|≤)\\s*(?:of\\s+|de\\s+)?${AMOUNT}\\s*${KILO}?\\s*${MILE_UNIT}?(?![a-z])`, 'g'), (m) => {
    if (!m[2] && !m[3] && amountToNumber(m[1]) < 1000) return false;
    setMiles(amountToNumber(m[1], m[2]));
  });
  consume(new RegExp(`\\b${AMOUNT}\\s*${KILO}?\\s*${MILE_UNIT}(?![a-z])(?:\\s*(?:or less|or under|max(?:imum)?|tops|o menos|como maximo|maximo|each|per person|por persona|cada uno|one way|por trayecto))?`, 'g'), (m) => {
    if (!m[2] && amountToNumber(m[1]) < 1000) return false;
    setMiles(amountToNumber(m[1], m[2]));
  });
  consume(/\b(\d{2,3}(?:[.,]\d)?)\s*k\b/g, (m) => { setMiles(amountToNumber(m[1], 'k')); });
  if (consume(/\b(?:any (?:price|amount|mileage|number of (?:miles|points))|no (?:price |miles? |mileage )?(?:limit|cap|max(?:imum)?)|price doesn'?t matter|whatever it costs|remove (?:the )?(?:price|miles?|mileage) (?:limit|cap|filter)|cualquier (?:precio|cantidad|importe)|sin (?:limite|tope|maximo)(?: de (?:millas|puntos|precio))?|da igual el precio|quita (?:el )?(?:limite|tope) de (?:millas|puntos|precio))\b/g, () => {})) out.anyPrice = true;

  // ----- sort / view -----
  if (/\b(?:earliest|soonest|first available|next available|lo antes posible|cuanto antes|lo mas pronto|primera disponible|mas pronto|by date|por fecha|chronological|cronologic\w*|asap)\b/.test(n)) out.sort = 'date';
  if (/\b(?:best value|best deals?|mejor valor|mejor relacion|best redemptions?|mejor canje|sweet spots?|highest cpp|mejor(?:es)? ofertas?|best bang|value for money|calidad precio|chollos?|gangas?)\b/.test(n)) out.sort = 'value';
  if (/\b(?:cheapest|lowest(?: miles| price| cost)?|fewest miles|least miles|mas barat[oa]s?|menos millas|menor precio|lo mas barato|lowest mileage)\b/.test(n)) out.sort ??= 'miles';
  if (/\b(?:lowest (?:taxes|fees)|least taxes|menos tasas|menores tasas|menos impuestos)\b/.test(n)) out.sort = 'taxes';
  if (/\b(?:most seats|mas asientos|mas plazas|more seats)\b/.test(n)) out.sort = 'seats';
  if (/\b(?:fastest|shortest|quickest|mas rapid[oa]s?|mas cort[oa]s?|menos horas|less travel time|menos duracion)\b/.test(n)) out.sort = 'duration';
  if (/\b(?:freshest|most recent(?:ly updated)?|recently updated|mas recientes?|actualizad[oa]s? recientemente)\b/.test(n)) out.sort = 'updated';
  {
    const sm = /\b(?:sort(?:ed)?|order(?:ed)?|rank(?:ed)?|ordena(?:r|dos?|las?|los?)?|ordename)\s+(?:them\s+|it\s+|results\s+|los resultados\s+)?(?:by|por)\s+(?:the\s+|el\s+|la\s+)?(\w+)(?:\s+(\w+))?/.exec(n);
    if (sm) {
      const w = `${sm[1]} ${sm[2] ?? ''}`;
      const map: [RegExp, SortKey][] = [[/^(?:value|valor|cpp|deal|best)/, 'value'], [/^(?:miles|millas|points|puntos|price|precio|cost|coste|mileage|cheap)/, 'miles'],
        [/^(?:date|fecha|day|dia|departure|salida|soonest)/, 'date'], [/^(?:tax|taxes|fees|tasas|impuestos)/, 'taxes'], [/^(?:seats?|asientos|plazas)/, 'seats'],
        [/^(?:duration|duracion|time|tiempo|length|hours|horas|fastest)/, 'duration'], [/^(?:updated|fresh|recent|actualiz)/, 'updated']];
      for (const [re, k] of map) if (re.test(w)) { out.sort = k; break; }
      consume(/\b(?:sort(?:ed)?|order(?:ed)?|rank(?:ed)?|ordena(?:r|dos?|las?|los?)?|ordename)\s+(?:them\s+|it\s+|results\s+|los resultados\s+)?(?:by|por)\s+(?:the\s+|el\s+|la\s+)?\w+/g, () => {});
    }
  }
  consume(/\b(?:cheapest|lowest|fewest|least|earliest|soonest|fastest|shortest|quickest|best value|best deals?|mejor(?:es)?|mas barat[oa]s?|mas rapid[oa]s?|mas cort[oa]s?|barat[oa]s?|cheap)\b/g, () => {});
  if (/\b(?:calendar|calendario|which days|que dias|by day|por dia|heat ?map|cheapest days?|dias mas baratos|day by day|dia a dia)\b/.test(n)) out.view = 'calendar';
  else if (/\b(?:map|mapa)\b/.test(n)) out.view = 'map';
  else if (/\b(?:compare|comparar|compara|comparison|comparativa|by program|por programa|which program|que programa|cual programa|what program|programs? comparison)\b/.test(n)) out.view = 'programs';

  // ----- misc flags -----
  if (/\b(?:reverse|the other way(?: around)?|opposite direction|swap|switch (?:it|directions?|origin and destination)|al reves|en sentido contrario|invierte|inviertelo|cambia (?:el )?sentido|sentido inverso)\b/.test(n)) out.swap = true;
  if (/\b(?:clear (?:the |all )?filters|remove (?:all |the )?filters|reset filters|no filters|without filters|quita(?:r)? (?:los |todos los )?filtros|sin filtros|borra(?:r)? (?:los )?filtros)\b/.test(n)) out.clearFilters = true;
  const anywhereRe = /\b(?:anywhere|any ?where|wherever|somewhere|any destinations?|any city|everywhere|all destinations|where (?:can|could|should) (?:i|we) (?:go|fly|travel)|a cualquier (?:sitio|lugar|parte|destino)|cualquier (?:destino|sitio|lugar)|a donde sea|adonde sea|donde sea|a donde (?:puedo|podemos) (?:ir|volar|viajar)|donde (?:puedo|podemos) (?:ir|volar|viajar)|a algun sitio|algun lugar|a cualquier lado|inspire me|inspirame|sorprendeme|surprise me|explore|explorar|todos los destinos)\b/g;
  if (consume(anywhereRe, () => {})) out.anywhere = true;
  const watchRe = /\b(?:alert me|notify me|let me know|keep (?:an )?eye|watch(?: for| this| it)?|track(?: this| it)?|monitor(?: this| it)?|set (?:up )?(?:an? )?alert|create (?:an? )?(?:alert|watch)|add (?:an? )?(?:alert|watch)|tell me when|ping me|avisame|avisarme|me avisas|notificame|alertame|crea(?:r)? (?:una )?alerta|pon(?:er|me)? (?:una )?alerta|anade (?:una )?alerta|vigila(?:r|me)?|rastrea(?:r)?|monitoriza(?:r)?|dime cuando|cuando haya|en cuanto haya|si aparece|if (?:it|something|anything|availability) (?:opens|appears|shows up|drops)|when (?:it|availability|space) (?:opens|appears|drops))\b/g;
  if (consume(watchRe, () => {})) out.watch = true;
  const hotelRe = /\b(?:hotels?|hoteles|stays?|rooms?|habitacion(?:es)?|alojamientos?|accommodations?|lodging|resorts?|noches de hotel|hospedaje|donde dormir|where to stay|free night|noche gratis)\b/g;
  const hotelWords = consume(hotelRe, () => {});
  const homeRe = /\b(?:my home (?:airport|city|base) is|home airport(?: is)?|set (?:my )?home(?: airport)?(?: to)?|i (?:live|am based|m based|reside) in|i fly out of|i usually fly (?:from|out of)|(?<!\ben )vivo en|mi aeropuerto (?:base |habitual |de origen |de casa )?es|mi ciudad es|soy de|resido en|mi base es|aeropuerto de casa)\b/g;
  const homeHit = consume(homeRe, () => {});
  const infoRe = /\b(?:transfer partners?|transfers? (?:to|from)|transferable|transfer|transferir|transfiere|socios de transferencia|partners?|how (?:much|many) (?:is|are)\b.*\bworth|worth|value of|valor de|cuanto vale|valuations?|valoracion(?:es)?|cpp|cents per point|tell me about|info(?:rmation|rmacion)? (?:on|about|de|sobre)|what is|que es|which programs?|que programas?|how (?:do i|to) (?:book|use)|como (?:reservo|reservar|uso|usar)|sweet spots?|explain|explica)\b/;
  const infoHit = infoRe.test(n);
  // "how many Avios is London to Tokyo", "cuántos avios cuesta Madrid–Nueva York", "avios chart LHR JFK"
  const aviosHit = /\bavios\b/.test(n) && /\b(?:how (?:many|much)|cuant[oa]s?|cuesta[n]?|costaria|cost(?:s|ing)?|price[sd]?|precios?|charts?|tablas?|calculat\w*|calcula\w*|bands?|bandas?|peak|off ?peak|temporada (?:alta|baja))\b/.test(n);
  // Live search (avios-cli) only when asked for explicitly: "live BA seats…", "real-time…", "check ba.com…", "en vivo", "en tiempo real".
  const liveHit = consume(/\b(?:(?<!\b(?:i|we|they|you|who|people) )live|real[ -]?time|en vivo|(?:en )?tiempo real|(?:on|in|en) (?:the )?(?:ba|british(?: airways)?|avios|iberia|finnair) (?:site|website|web|finder|buscador)|(?:la )?web de (?:ba|british(?: airways)?|avios|iberia|finnair)|(?:ba|britishairways|avios|iberia|finnair)[. ]com)\b/g, () => {});
  const liveAsk = liveHit && /\b(?:ba|british|avios|iberia|finnair|check|verify|look|search|show|see|seats?|availability|busca\w*|comprueba\w*|mira|consulta\w*|verifica\w*|plazas?|disponibilidad|asientos?)\b/.test(n);
  // Whose finder: BA's unless only Iberia (or Finnair, which can't be searched live) is named.
  const namesBa = /\b(?:ba|british)\b/.test(n);
  const liveProgramme = namesBa ? undefined : /\bfinnair\b/.test(n) ? 'finnair' as const : /\biberia\b/.test(n) ? 'iberia' as const : undefined;

  // ----- entities & places (single longest-match pass) -----
  interface Tok { s: number; e: number }
  const toks: Tok[] = [];
  for (const m of work.matchAll(/[a-z0-9]+(?:['.][a-z0-9]+)*\.?/g)) toks.push({ s: m.index!, e: m.index! + m[0].length });
  const used = new Set<number>();
  const places: PlaceMention[] = [];
  const entities: { e: Entity[]; key: string; s: number; e2: number }[] = [];
  const isCap = (s: number, e: number) => /^[A-Z]/.test(original.slice(s, e));
  const origUpper = (s: number, e: number) => { const o = original.slice(s, e); return o === o.toUpperCase() && /[A-Z]/.test(o); };

  const span = (i: number, len: number) => {
    const s = toks[i].s, e = toks[i + len - 1].e;
    const gap = work.slice(s, e);
    if (gap.includes(MASK) || /[<>]/.test(gap)) return null;
    return { s, e, raw: n.slice(s, e) };
  };

  const placeAt = (i: number): { place: Place; len: number; s: number; e: number } | null => {
    for (let len = Math.min(MAX_PHRASE_WORDS, 6, toks.length - i); len >= 1; len--) {
      const sp = span(i, len);
      if (!sp) continue;
      const key = normalize(sp.raw);
      const keys = [key, key.replace(/\.$/, ''), key.replace(/\./g, '')];
      if (len === 1 && /^[a-z]{3}$/.test(key)) {
        const upper = origUpper(sp.s, sp.e);
        if (upper && isKnownCode(key)) { const p = placeFromCode(key); if (p) return { place: p, len, ...sp }; }
        const phrase = lookupPhrase(key, original.slice(sp.s, sp.e));
        if (phrase && !COMMON_PLACE_WORDS.has(key)) return { place: phrase, len, ...sp };
        if (!upper && isKnownCode(key) && !STOP3.has(key)) {
          const a = AIRPORT_BY_CODE.get(key.toUpperCase());
          if (!a || a.rank >= 2) { const p = placeFromCode(key); if (p) return { place: p, len, ...sp }; }
        }
        continue;
      }
      for (const k of keys) {
        const p = lookupPhrase(k, original.slice(sp.s, sp.e));
        if (!p) continue;
        if (len === 1 && COMMON_PLACE_WORDS.has(k)) {
          const before = n.slice(Math.max(0, sp.s - 16), sp.s);
          if (!(isCap(sp.s, sp.e) && sp.s > 0) && !PLACE_PRE.test(before)) continue;
          if (CITY_COUNTRY_SKIP.has(k) && !isCap(sp.s, sp.e)) continue;
        }
        return { place: p, len, ...sp };
      }
    }
    return null;
  };

  const entityAt = (i: number): { e: Entity[]; len: number; s: number; e2: number; key: string } | null => {
    for (let len = Math.min(MAX_ENTITY_WORDS, toks.length - i); len >= 1; len--) {
      const sp = span(i, len);
      if (!sp) continue;
      const key = normalize(sp.raw).replace(/\.$/, '');
      let list = ENTITY.get(key);
      if (!list && len === 1 && /^[a-z0-9]{2}$/.test(key) && origUpper(sp.s, sp.e) && AIRLINE_BY_CODE[key.toUpperCase()]) {
        const code = key.toUpperCase();
        list = [{ type: 'airline', code }, ...PROGRAMS.filter((p) => p.airline === code).slice(0, 1).map((p): Entity => ({ type: 'program', code: p.code }))];
        return { e: list, len, s: sp.s, e2: sp.e, key };
      }
      if (!list) continue;
      if (len === 1 && (AMBIGUOUS_ENTITY.has(key) || key.length <= 3)) {
        const before = n.slice(Math.max(0, sp.s - 24), sp.s);
        const after = n.slice(sp.e, sp.e + 24);
        const ctx = PROGRAM_PRE.test(before) || PROGRAM_POST.test(after) || CARRIER_PRE.test(before) || CARRIER_POST.test(after);
        const cap = isCap(sp.s, sp.e) && (sp.s > 0 ? !/[.!?]\s*$/.test(original.slice(0, sp.s)) : !WEAK_AT_START.has(key));
        const listed = /^\s*(?:or|and|o|y|\/|,)\s+[a-z]/.test(after) && !!entityKeyAfter(after);
        if (!ctx && !cap && !listed && !(key.length <= 3 && origUpper(sp.s, sp.e) && !isKnownCode(key))) continue;
      }
      return { e: list, len, s: sp.s, e2: sp.e, key };
    }
    return null;
  };

  for (let i = 0; i < toks.length; i++) {
    if (used.has(i)) continue;
    const p = placeAt(i);
    const en = entityAt(i);
    let pick: 'place' | 'entity' | null = null;
    if (p && en) {
      if (en.len > p.len) pick = 'entity';
      else if (p.len > en.len) pick = 'place';
      else {
        const before = n.slice(Math.max(0, p.s - 24), p.s), after = n.slice(p.e, p.e + 24);
        if (PROGRAM_POST.test(after) || CARRIER_POST.test(after) || PROGRAM_PRE.test(before) || /\b(?:on|aboard|flying|volando)\s*$/.test(before)) pick = 'entity';
        else pick = 'place';
      }
    } else if (p) pick = 'place';
    else if (en) pick = 'entity';
    if (pick === 'place' && p) {
      places.push({ place: p.place, text: original.slice(p.s, p.e), pos: p.s, len: p.e - p.s, role: 'unknown', explicit: false });
      for (let k = 0; k < p.len; k++) used.add(i + k);
      i += p.len - 1;
    } else if (pick === 'entity' && en) {
      entities.push({ e: en.e, key: en.key, s: en.s, e2: en.e2 });
      for (let k = 0; k < en.len; k++) used.add(i + k);
      i += en.len - 1;
    }
  }

  // ----- themes ("somewhere warm", "ski trip") from words not used by places -----
  {
    const leftover = toks.map((t, i) => (used.has(i) ? '_' : work.slice(t.s, t.e))).join(' ');
    for (const t of THEMES) { t.re.lastIndex = 0; if (t.re.test(leftover)) { out.theme = t.key; break; } }
  }

  // ----- resolve entities into programs / carriers / banks / hotels -----
  const sources = new Set<string>(), carriers = new Set<string>(out.carriers ?? []), banks = new Set<string>(), brands = new Set<string>();
  const programTopics = new Set<string>();
  let avios = false;
  for (const ent of entities) {
    const before = n.slice(Math.max(0, ent.s - 24), ent.s), after = n.slice(ent.e2, ent.e2 + 24);
    const hotel = ent.e.find((x) => x.type === 'hotel');
    const bank = ent.e.find((x) => x.type === 'bank');
    const program = ent.e.find((x) => x.type === 'program');
    const airline = ent.e.find((x) => x.type === 'airline');
    const alliance = ent.e.find((x) => x.type === 'alliance');
    if (hotel && (hotelWords || !program && !airline && !bank)) { brands.add(hotel.code); continue; }
    if (bank && ent.key === 'marriott' && (hotelWords || (opts.preferHotel && !/\b(?:transfer\w*|transfiere\w*|bonvoy points?|puntos bonvoy)\b/.test(n)))) { brands.add('marriott'); continue; }
    if (alliance) { out.alliance = alliance.code as Alliance; continue; }
    if (ent.e.some((x) => x.type === 'avios')) { avios = true; continue; }
    if (bank) { banks.add(bank.code); continue; }
    const carrierCtx = CARRIER_PRE.test(before) || CARRIER_POST.test(after) || /\b(?:airlines?|airways|air lines)\b/.test(ent.key);
    const programCtx = PROGRAM_PRE.test(before) || PROGRAM_POST.test(after);
    if (program && airline) {
      if (carrierCtx && !programCtx) carriers.add(airline.code);
      else sources.add(program.code);
      programTopics.add(program.code);
    } else if (program) { sources.add(program.code); programTopics.add(program.code); }
    else if (airline) carriers.add(airline.code);
  }
  if (avios) {
    const aviosSources = [...sources].filter((s) => AVIOS_PROGRAMS.includes(s));
    if (!aviosSources.length) AVIOS_PROGRAMS.forEach((s) => sources.add(s));
  }
  if (sources.size) out.sources = [...sources];
  if (carriers.size) out.carriers = [...carriers];
  if (out.alliance) out.carriers = [...new Set([...(out.carriers ?? []), ...allianceCarriers(out.alliance)])];
  if (banks.size) out.banks = [...banks];
  if (brands.size) out.hotelBrands = [...brands];
  if (programTopics.size) out.programTopics = [...programTopics];
  if (banks.size) out.bankTopics = [...banks];

  // ----- place roles -----
  places.sort((a, b) => a.pos - b.pos);
  // Merge qualifiers: "Paris, France", "Male in the Maldives", "London Heathrow", "Portland, Maine".
  for (let i = places.length - 1; i > 0; i--) {
    const a = places[i - 1], b = places[i];
    const between = n.slice(a.pos + a.len, b.pos);
    const tight = /^[\s,]*$/.test(between);
    if (!tight && !/^[\s,]*(?:in|en)\s+(?:the\s+|el\s+|la\s+|los\s+|las\s+)?$/.test(between)) continue;
    const merge = (keep: Place) => { a.place = keep; a.len = b.pos + b.len - a.pos; a.text = original.slice(a.pos, a.pos + a.len); places.splice(i, 1); };
    // "Atlanta, Georgia" is the US state, not the country.
    if (normalize(b.text) === 'georgia') {
      const inGa = [a.place, ...(a.place.alternatives ?? [])].find((x) => getAirport(x.airports[0] ?? '')?.region === 'US-GA');
      if (inGa) { merge(inGa); continue; }
    }
    if (['country', 'state', 'region', 'metro'].includes(b.place.kind)) {
      const alt = a.place.alternatives?.find((x) => placeContains(b.place, x));
      if (alt && !placeContains(b.place, a.place)) { merge(alt); continue; }
      if (placeContains(b.place, a.place) && a.place.airports.length <= b.place.airports.length) { merge(a.place); continue; }
    }
    if (tight && b.place.airports.length < a.place.airports.length && b.place.airports.every((x) => a.place.airports.includes(x))) merge(b.place);
  }
  let betweenPending = false;
  for (let i = 0; i < places.length; i++) {
    const pm = places[i];
    const before = n.slice(0, pm.pos).replace(new RegExp(MASK, 'g'), ' ');
    const prev = places[i - 1];
    const sincePrev = prev ? n.slice(prev.pos + prev.len, pm.pos) : null;
    if (BETWEEN_MARK.test(before)) { pm.role = 'origin'; pm.explicit = true; betweenPending = true; continue; }
    if (betweenPending && prev && /^\s*(?:and|y|e|&)\s*(?:the\s+|el\s+|la\s+)?$/.test(sincePrev ?? '')) { pm.role = 'destination'; pm.explicit = true; betweenPending = false; continue; }
    if (prev && sincePrev !== null && /^\s*(?:-|>|=>|->|to|a|al|hacia|2)\s*$/.test(sincePrev) && prev.role !== 'destination') {
      if (prev.role === 'unknown') { prev.role = 'origin'; prev.explicit = true; }
      pm.role = 'destination'; pm.explicit = true; continue;
    }
    if (ORIGIN_MARK.test(before)) { pm.role = 'origin'; pm.explicit = true; continue; }
    if (DEST_MARK.test(before)) { pm.role = 'destination'; pm.explicit = true; continue; }
    if (prev && sincePrev !== null && LIST_MARK.test(sincePrev) && /\S/.test(sincePrev) && prev.role !== 'unknown') { pm.role = prev.role; pm.explicit = prev.explicit; continue; }
  }
  const hasO = places.some((p) => p.role === 'origin'), hasD = places.some((p) => p.role === 'destination');
  const unknown = places.filter((p) => p.role === 'unknown');
  if (unknown.length) {
    if (hasD && !hasO) unknown.forEach((p) => (p.role = 'origin'));
    else if (hasO && !hasD) unknown.forEach((p) => (p.role = 'destination'));
    else if (!hasO && !hasD && unknown.length >= 2) {
      unknown[0].role = 'origin';
      for (let k = 1; k < unknown.length; k++) {
        const between = n.slice(unknown[k - 1].pos + unknown[k - 1].len, unknown[k].pos);
        unknown[k].role = k > 1 || !LIST_MARK.test(between) || !/\S/.test(between) ? 'destination' : 'origin';
      }
      if (!unknown.some((p) => p.role === 'destination')) unknown[unknown.length - 1].role = 'destination';
    } else if (hasO && hasD) unknown.forEach((p) => (p.role = 'destination'));
  }
  // "X to Y and Y to X" means a round trip.
  const oList = places.filter((p) => p.role === 'origin'), dList = places.filter((p) => p.role === 'destination');
  const dedupe = (list: PlaceMention[]) => {
    const seen = new Set<string>();
    return list.filter((p) => { const k = `${p.place.kind}:${p.place.key}`; if (seen.has(k)) return false; seen.add(k); return true; });
  };
  if (oList.length >= 2 && dList.length >= 2 && oList[1].place.key === dList[0].place.key && dList[1].place.key === oList[0].place.key) {
    out.roundTrip = true;
    out.origins = [oList[0].place];
    out.destinations = [dList[0].place];
  } else {
    out.origins = dedupe(oList).map((p) => p.place);
    out.destinations = dedupe(dList).map((p) => p.place);
  }
  out.places = places;
  if (out.theme && !out.destinations.length) {
    const t = THEMES.find((x) => x.key === out.theme)!;
    out.destinations = [{ kind: 'region', key: `theme-${t.key}`, label: lang === 'es' ? t.es : t.en, airports: t.airports, seatsRegion: null }];
    out.anywhere = true;
  }
  if (out.anywhere) {
    const regionDest = out.destinations.find((p) => p.kind === 'region' || p.kind === 'country');
    if (!regionDest) out.destinations = [];
  }

  // ----- dates assignment -----
  const exact = (m: DateMention) => (m.kind === 'day' || m.kind === 'weekday') && m.start === m.end;
  const ms = dp.mentions;
  const rets = ms.filter((m) => m.isReturn);
  const outs = ms.filter((m) => !m.isReturn);
  if (rets.length) out.roundTrip = true;
  if (dp.impliesRoundTrip && !out.oneWay) out.roundTrip = true;
  if (dp.nights) out.nights = dp.nights;
  if (dp.weekdays) out.weekdays = dp.weekdays;
  const toRange = (m: DateMention) => ({ start: m.start, end: m.end, text: m.text, exactDay: exact(m) });
  const union = (list: DateMention[]) => ({
    start: list.reduce((a, m) => (m.start < a ? m.start : a), list[0].start),
    end: list.reduce((a, m) => (m.end > a ? m.end : a), list[0].end),
    text: list.map((m) => m.text).join(' / '), exactDay: list.length === 1 && exact(list[0]),
  });
  if (out.roundTrip && !out.oneWay) {
    if (rets.length && outs.length) { out.dates = union(outs); out.returnDates = union(rets); }
    else if (rets.length) out.returnDates = union(rets);
    else if (outs.length >= 2) { out.dates = toRange(outs[0]); out.returnDates = union(outs.slice(1)); }
    else if (outs.length === 1 && outs[0].kind === 'range' && !out.nights) {
      const r = outs[0];
      out.dates = { start: r.start, end: r.start, text: r.text, exactDay: true };
      out.returnDates = { start: r.end, end: r.end, text: r.text, exactDay: true };
    } else if (outs.length === 1) out.dates = toRange(outs[0]);
  } else if (outs.length) {
    out.dates = union(outs);
    if (rets.length) out.returnDates = union(rets);
  }
  if (out.oneWay) { out.roundTrip = false; out.returnDates = undefined; }

  // ----- intent -----
  const hasPlaces = out.origins.length > 0 || out.destinations.length > 0;
  const searchy = hasPlaces || !!out.dates || !!out.cabins || out.anywhere || out.directOnly || !!out.maxMiles || !!out.sources || !!out.carriers || out.roundTrip || out.oneWay || !!out.sort;
  if (homeHit && places.length) {
    out.intent = 'set_home';
    out.origins = places.map((p) => p.place);
    out.destinations = [];
  } else if (hotelWords || (out.hotelBrands?.length && !out.cabins && !out.sources && !out.carriers)) {
    out.intent = 'hotel';
  } else if (out.watch && (hasPlaces || out.maxMiles || out.cabins)) {
    out.intent = 'watch';
  } else if (out.watch) {
    out.intent = 'watch';
  } else if (liveAsk || (liveHit && out.origins.length && out.destinations.length)) {
    out.intent = 'ba_live';
    if (liveProgramme) out.liveProgramme = liveProgramme;
    const who = liveProgramme === 'iberia' ? 'Iberia' : liveProgramme === 'finnair' ? 'Finnair' : 'British Airways';
    note(es ? `En vivo en ${who}` : `Live on ${who}`);
  } else if (aviosHit && hasPlaces) {
    out.intent = 'avios';
  } else if (!hasPlaces && !out.dates && infoHit && (out.programTopics?.length || out.bankTopics?.length || /\b(?:programs?|programas?|transfer|valuations?|valoracion|cpp)\b/.test(n))) {
    out.intent = 'program_info';
  } else if (!hasPlaces && !out.dates && !out.cabins && (out.programTopics?.length || out.bankTopics?.length) && trimmed.split(' ').length <= 4) {
    out.intent = 'program_info';
  } else if (out.anywhere || (out.origins.length && !out.destinations.length && /\b(?:where|donde|adonde)\b/.test(n))) {
    out.intent = 'explore';
  } else if (searchy || out.swap || out.clearFilters || out.allCabins || out.passengers || out.maxStops !== undefined || out.maxTaxes !== undefined || out.departAfter !== undefined || out.departBefore !== undefined || out.maxDurationHours || out.aircraft || out.alliance || out.view || out.nights || out.weekdays || out.banks || out.allowConnections || out.anyPrice) {
    out.intent = 'flight';
  }

  // ----- chips describing what was understood -----
  if (out.cabins?.length) note(out.cabins.map((c) => cabinWord(c, lang)).join(es ? ' o ' : ' or '));
  if (out.directOnly) note(es ? 'Solo directos' : 'Nonstop only');
  if (out.maxStops !== undefined) note(es ? `Máx. ${out.maxStops} escala(s)` : `Max ${out.maxStops} stop(s)`);
  if (out.passengers && out.passengers > 1) note(es ? `${out.passengers} pasajeros` : `${out.passengers} passengers`);
  if (out.maxMiles) note(es ? `≤ ${(out.maxMiles / 1000).toFixed(out.maxMiles % 1000 ? 1 : 0)}k millas` : `≤ ${(out.maxMiles / 1000).toFixed(out.maxMiles % 1000 ? 1 : 0)}k miles`);
  if (out.maxTaxes !== undefined) note(es ? `Tasas ≤ $${out.maxTaxes}` : `Taxes ≤ $${out.maxTaxes}`);
  if (out.maxDurationHours) note(es ? `≤ ${out.maxDurationHours} h` : `≤ ${out.maxDurationHours}h travel`);
  if (out.aircraft?.length) note(out.aircraft.join(', '));
  if (out.alliance) note(out.alliance === 'star' ? 'Star Alliance' : out.alliance === 'oneworld' ? 'oneworld' : 'SkyTeam');
  if (out.nights) note(es ? `${out.nights.min === out.nights.max ? out.nights.min : `${out.nights.min}-${out.nights.max}`} noches` : `${out.nights.min === out.nights.max ? out.nights.min : `${out.nights.min}-${out.nights.max}`} nights`);
  if (out.roundTrip) note(es ? 'Ida y vuelta' : 'Round trip');

  // ----- leftover words (for "I didn't understand X") -----
  const FILLER = new Set(('i me my we us you a an the to from in on at of for with and or is are be can could would should will want wanna need looking look find search show give get see tell please pls flight flights fly flying trip trips travel ticket tickets award awards seat seats availability available any some there what which where when how much many cost costs price prices deal deals option options also just only now then too very really like love go going want find me some que el la los las un una unos unas de del a al en con por para y o u quiero queria quisiera busco buscar buscame encuentra encuentrame dame muestrame ensename hay tienes puedes vuelo vuelos volar viajar viaje billete billetes canje canjes disponibilidad disponible asiento asientos plaza plazas me mi mis nos algo algun alguna cual cuales donde cuando como cuanto cuantos cuesta precio precios oferta ofertas tambien solo ahora hola favor gracias ir es son esta estan hacer ver un hi hey ok vale miles millas points puntos class clase cabin cabina using with via my mis than more less least most new other another next this that these those it its it s im i m lets let s results result resultados options flights mean wait so but if not no yes si out up about around between entre desde hasta hacia time times date dates fecha fechas day days dia dias leaving returning return returns depart departing departure arrive arriving back ida vuelta regreso volver salida salir llegada opens open opening when whenever metal promo promos suites worth partner partners transfer transfers reverse swap switch way around maybe perhaps instead lugar cambio make hazlo pon change cambia add anade quita remove keep mant mantener same mismo misma also tambien again otra otro vez quizas tal vez porfa thanks thank sure think something anything thing things nice good great cool fine wish would gustaria encantaria podria podrias got have has had tengo tenemos wanted wants book booking reservar reserva solamente unicamente haz busca mira mirame check comprobar revisa plan planning planeando pensando thinking holiday holidays vacation vacations vacaciones honeymoon luna miel anniversary aniversario birthday cumpleanos family familia friends amigos work trabajo route routes ruta rutas').split(' '));
  for (const t of work.matchAll(/[a-z][a-z0-9']+/g)) {
    const w = t[0];
    const idx = toks.findIndex((x) => x.s <= t.index! && x.e > t.index!);
    if (idx >= 0 && used.has(idx)) continue;
    if (THEMES.some((th) => { th.re.lastIndex = 0; return th.re.test(w); })) continue;
    if (!FILLER.has(w) && w.length > 2 && !out.unknownWords.includes(w)) out.unknownWords.push(w);
  }
  return out;
}

export function cabinWord(c: Cabin, lang: 'en' | 'es' = 'en'): string {
  const en: Record<Cabin, string> = { economy: 'Economy', premium: 'Premium Economy', business: 'Business', first: 'First' };
  const es: Record<Cabin, string> = { economy: 'Turista', premium: 'Turista Premium', business: 'Business', first: 'Primera' };
  return (lang === 'es' ? es : en)[c];
}

export const ALL_CABINS = CABINS;
