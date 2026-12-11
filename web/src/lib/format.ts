import type { Cabin, Meta, Program } from './types.ts';

let META: Meta | null = null;
const PROGRAMS = new Map<string, Program>();
const AIRLINES = new Map<string, string>();
export function setMeta(m: Meta) {
  META = m;
  PROGRAMS.clear();
  for (const p of m.programs) PROGRAMS.set(p.code, p);
  for (const a of m.airlines) AIRLINES.set(a.code, a.name);
}
export const getMeta = () => META;
export const programOf = (code: string) => PROGRAMS.get(code);
export const programName = (code: string) => PROGRAMS.get(code)?.name ?? code;
const SHORT: Record<string, string> = {
  aeroplan: 'Aeroplan', united: 'United', american: 'AAdvantage', delta: 'Delta', alaska: 'Alaska', flyingblue: 'Flying Blue',
  virginatlantic: 'Virgin', velocity: 'Velocity', qantas: 'Qantas', emirates: 'Emirates', etihad: 'Etihad', qatar: 'Qatar',
  turkish: 'Turkish', singapore: 'KrisFlyer', ethiopian: 'Ethiopian', saudia: 'Saudia', finnair: 'Finnair', lufthansa: 'Miles&More',
  eurobonus: 'EuroBonus', aeromexico: 'Aeromexico', connectmiles: 'Copa', azul: 'Azul', smiles: 'Smiles', jetblue: 'JetBlue',
  frontier: 'Frontier', spirit: 'Spirit', iberia: 'Iberia', british: 'British Airways', lifemiles: 'LifeMiles', jal: 'JAL', asiamiles: 'Asia Miles',
};
export const programShort = (code: string) => SHORT[code] ?? PROGRAMS.get(code)?.name ?? code;
export const airlineName = (code: string) => AIRLINES.get(code) ?? code;
export const bankName = (code: string) => META?.banks.find((b) => b.code === code)?.short ?? code;

export const CABINS: Cabin[] = ['economy', 'premium', 'business', 'first'];
export const CABIN_LETTER: Record<Cabin, string> = { economy: 'Y', premium: 'W', business: 'J', first: 'F' };
export const CABIN_COLOR: Record<Cabin, string> = { economy: '#38bdf8', premium: '#a78bfa', business: '#f59e0b', first: '#f43f5e' };

export function fmtMiles(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—';
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${+(n / 1000).toFixed(1)}k`;
  if (n >= 1000) return `${+(n / 1000).toFixed(2)}k`;
  return String(Math.round(n));
}
export const fmtInt = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '—' : Math.round(n).toLocaleString('en-US'));

export function fmtMoney(n: number | null | undefined, currency = 'USD'): string {
  if (n == null || !Number.isFinite(n)) return '—';
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD', maximumFractionDigits: n >= 100 ? 0 : 2 }).format(n);
  } catch {
    return `${n.toFixed(0)} ${currency}`;
  }
}
export const fmtUsd = (n: number | null | undefined) => fmtMoney(n, 'USD');
export const fmtUsdExact = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
export function fmtTaxText(text: string): string {
  return text.replace(/(€\s*\d[\d.,]*)\s+EUR\b/gi, '$1');
}
export const fmtCpp = (n: number | null | undefined) => (n == null || !Number.isFinite(n) || n <= 0 ? '—' : `${n.toFixed(2)}¢`);

const dateCache = new Map<string, Intl.DateTimeFormat>();
function dtf(lang: string, opts: Intl.DateTimeFormatOptions) {
  const k = lang + JSON.stringify(opts);
  let f = dateCache.get(k);
  if (!f) dateCache.set(k, (f = new Intl.DateTimeFormat(lang === 'es' ? 'es-ES' : 'en-GB', { timeZone: 'UTC', ...opts })));
  return f;
}
const asDate = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`);

export const fmtDate = (iso: string | undefined, lang = 'en') => (iso ? dtf(lang, { weekday: 'short', day: 'numeric', month: 'short' }).format(asDate(iso)) : '—');
export const fmtDateLong = (iso: string | undefined, lang = 'en') => (iso ? dtf(lang, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(asDate(iso)) : '—');
export const fmtDay = (iso: string, lang = 'en') => dtf(lang, { day: 'numeric', month: 'short' }).format(asDate(iso));
export const fmtMonth = (iso: string, lang = 'en') => dtf(lang, { month: 'long', year: 'numeric' }).format(asDate(iso));
export const weekdayShort = (i: number, lang = 'en') => dtf(lang, { weekday: 'narrow' }).format(new Date(Date.UTC(2024, 0, 1 + i)));
export const weekdayOf = (iso: string) => (asDate(iso).getUTCDay() + 6) % 7; // Monday = 0

/** Trip timestamps are airport-local times with a fake Z, so never run them through Date. */
export const localTime = (ts: string | undefined) => (ts ? ts.slice(11, 16) : '');
export const localDate = (ts: string | undefined) => (ts ? ts.slice(0, 10) : '');
export function dayOffset(from: string, to: string): number {
  return Math.round((asDate(to).getTime() - asDate(from).getTime()) / 86_400_000);
}
export function minutesBetweenLocal(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 60_000);
}

export function fmtDuration(min: number | undefined): string {
  if (!min || min <= 0) return '—';
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h}h${m ? ` ${String(m).padStart(2, '0')}m` : ''}` : `${m}m`;
}

export function relTime(ts: number | string | null | undefined, lang = 'en'): string {
  if (ts == null) return '—';
  const t = typeof ts === 'number' ? ts : Date.parse(ts);
  if (!Number.isFinite(t)) return '—';
  const s = Math.round((Date.now() - t) / 1000);
  const fut = s < 0, a = Math.abs(s);
  const [v, u] = a < 60 ? [a, 's'] : a < 3600 ? [Math.round(a / 60), 'm'] : a < 86_400 ? [Math.round(a / 3600), 'h'] : [Math.round(a / 86_400), 'd'];
  if (a < 30) return lang === 'es' ? 'ahora' : 'just now';
  if (lang === 'es') return fut ? `en ${v}${u}` : `hace ${v}${u}`;
  return fut ? `in ${v}${u}` : `${v}${u} ago`;
}

export const ageLabel = (hours: number) => (hours < 1 ? '<1h' : hours < 48 ? `${Math.round(hours)}h` : `${Math.round(hours / 24)}d`);

export function addDaysIso(iso: string, n: number): string {
  const d = asDate(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const todayIso = () => new Date().toISOString().slice(0, 10);

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    const s = v == null ? '' : Array.isArray(v) ? v.join(' ') : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
}

/** Scale a value between min and max to a 0..1 heat ratio (lower = cheaper = closer to 0). */
export function heat(v: number, min: number, max: number) {
  return max > min ? (v - min) / (max - min) : 0;
}
export function heatColor(r: number, alpha = 1): string {
  // green → amber → red
  const hue = 140 - 140 * Math.min(1, Math.max(0, r));
  return `hsla(${hue.toFixed(0)}, 75%, 48%, ${alpha})`;
}

export const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' ');

const HOTEL_BRANDS: Record<string, string> = {
  hyatt: 'Hyatt', park_hyatt: 'Park Hyatt', grand_hyatt: 'Grand Hyatt', regency: 'Hyatt Regency', hyatt_regency: 'Hyatt Regency', centric: 'Hyatt Centric',
  hyatt_centric: 'Hyatt Centric', place: 'Hyatt Place', hyatt_place: 'Hyatt Place', house: 'Hyatt House', hyatt_house: 'Hyatt House', andaz: 'Andaz', alila: 'Alila',
  thompson: 'Thompson', unbound: 'The Unbound Collection', destination: 'Destination by Hyatt', jdv: 'JdV by Hyatt', caption: 'Caption by Hyatt',
  mr_mrs_smith: 'Mr & Mrs Smith', slh: 'Small Luxury Hotels', miraval: 'Miraval', dreamland: 'Dream Hotels', ziva: 'Hyatt Ziva', zilara: 'Hyatt Zilara', vivid: 'Hyatt Vivid',
  waldorf: 'Waldorf Astoria', waldorf_astoria: 'Waldorf Astoria', conrad: 'Conrad', lxr: 'LXR', signia: 'Signia by Hilton', curio: 'Curio Collection',
  tapestry: 'Tapestry Collection', doubletree: 'DoubleTree', embassy: 'Embassy Suites', embassy_suites: 'Embassy Suites', hampton: 'Hampton', canopy: 'Canopy',
  motto: 'Motto', tempo: 'Tempo', spark: 'Spark', home2: 'Home2 Suites', homewood: 'Homewood Suites', garden_inn: 'Hilton Garden Inn', hilton: 'Hilton',
  ritz_carlton: 'The Ritz-Carlton', st_regis: 'St. Regis', edition: 'EDITION', jw: 'JW Marriott', jw_marriott: 'JW Marriott', w: 'W Hotels', w_hotels: 'W Hotels',
  luxury_collection: 'The Luxury Collection', sheraton: 'Sheraton', westin: 'Westin', le_meridien: 'Le Méridien', autograph: 'Autograph Collection',
  autograph_collection: 'Autograph Collection', renaissance: 'Renaissance', courtyard: 'Courtyard', marriott: 'Marriott', aloft: 'Aloft', moxy: 'Moxy',
  intercontinental: 'InterContinental', kimpton: 'Kimpton', regent: 'Regent', six_senses: 'Six Senses', vignette: 'Vignette Collection', crowne_plaza: 'Crowne Plaza',
  indigo: 'Hotel Indigo', holiday_inn: 'Holiday Inn', ihg: 'IHG', ascend: 'Ascend Collection', cambria: 'Cambria', wyndham: 'Wyndham', choice: 'Choice',
  grand: 'Grand Hyatt', park: 'Park Hyatt', lx: 'SLH',
  // Marriott brand codes
  xf: 'Four Points Flex', fp: 'Four Points', ox: 'Moxy', si: 'Sheraton', al: 'Aloft', cy: 'Courtyard', mc: 'Marriott', ar: 'AC Hotels', ak: 'Autograph Collection',
  wi: 'Westin', lc: 'The Luxury Collection', eb: 'EDITION', rz: 'The Ritz-Carlton', wh: 'W Hotels', xr: 'St. Regis', br: 'Renaissance', md: 'Le Méridien',
  tx: 'Tribute Portfolio', el: 'Element', fi: 'Fairfield', sh: 'SpringHill Suites', ri: 'Residence Inn', ts: 'TownePlace Suites', de: 'Delta Hotels', bg: 'Bulgari',
  ge: 'Gaylord', ds: 'Design Hotels',
  // Hilton brand codes
  hi: 'Hilton', dt: 'DoubleTree', ch: 'Conrad', wa: 'Waldorf Astoria', es: 'Embassy Suites', gi: 'Hilton Garden Inn', hp: 'Hampton', hw: 'Homewood Suites',
  ht: 'Home2 Suites', ru: 'Tru', qq: 'Curio Collection', up: 'Tapestry Collection', py: 'Canopy', po: 'Motto', ol: 'LXR', sa: 'Signia by Hilton',
};

/** IHG sends 4-letter codes whose first two letters are the brand (ICON, ICAN, HIAN, INDG, KIKI…). */
const IHG_PREFIX: Record<string, string> = {
  ic: 'InterContinental', hi: 'Holiday Inn', ex: 'Holiday Inn Express', cp: 'Crowne Plaza', in: 'Hotel Indigo', ki: 'Kimpton', vn: 'Vignette Collection',
  sx: 'Six Senses', rg: 'Regent', ev: 'EVEN', sb: 'Staybridge Suites', cw: 'Candlewood Suites', vo: 'voco',
};

/** Human label for a rooms.aero brand code, e.g. "mr_mrs_smith" → "Mr & Mrs Smith". */
export function hotelBrandName(code: string | null | undefined): string {
  if (!code) return '';
  const k = code.trim().toLowerCase();
  if (HOTEL_BRANDS[k]) return HOTEL_BRANDS[k];
  if (/^[a-z]{4}$/.test(k) && IHG_PREFIX[k.slice(0, 2)]) return IHG_PREFIX[k.slice(0, 2)];
  // Unknown short codes read better as codes ("XY") than as words ("Xy").
  if (/^[a-z]{2,4}$/.test(k) && !/[aeiou]/.test(k.slice(1)) ) return k.toUpperCase();
  return k.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

const REGION_ES: Record<string, string> = {
  'North America': 'Norteamérica', 'South America': 'Sudamérica', Africa: 'África', Asia: 'Asia', Europe: 'Europa', Oceania: 'Oceanía', 'Middle East': 'Oriente Medio',
};
/** seats.aero region names are API values; only the label is localized. */
export const regionLabel = (r: string, lang: string) => (lang === 'es' ? REGION_ES[r] ?? r : r);
