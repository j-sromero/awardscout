import { addDays, isoDate, parseIso, todayIso, pad, daysBetween } from '../util.ts';

// Date understanding for the offline parser (English + Spanish).
// Works on "aligned" normalized text (same length as the original message) so every
// mention keeps a character position that the main parser can use and mask.

export const MASK = '\u0001';

export interface DateMention {
  start: string;
  end: string;
  pos: number;
  len: number;
  kind: 'day' | 'range' | 'month' | 'relative' | 'season' | 'holiday' | 'year' | 'weekday' | 'until' | 'after';
  flex?: number;
  isReturn?: boolean;
  isOutbound?: boolean;
  text?: string;
}

export interface DateParse {
  mentions: DateMention[];
  text: string;
  nights?: { min: number; max: number };
  weekdays?: number[];
  flex?: number;
  impliesRoundTrip?: boolean;
}

export interface DateOpts { today?: string; dateOrder?: 'DMY' | 'MDY' }

const MONTH: Record<string, number> = {
  january: 0, enero: 0, jan: 0, ene: 0, february: 1, febrero: 1, feb: 1, march: 2, marzo: 2, mar: 2, april: 3, abril: 3,
  apr: 3, abr: 3, may: 4, mayo: 4, june: 5, junio: 5, jun: 5, july: 6, julio: 6, jul: 6, august: 7, agosto: 7, aug: 7,
  ago: 7, september: 8, septiembre: 8, setiembre: 8, sep: 8, sept: 8, october: 9, octubre: 9, oct: 9, november: 10,
  noviembre: 10, nov: 10, december: 11, diciembre: 11, dec: 11, dic: 11,
};
const MF = '(january|enero|february|febrero|march|marzo|april|abril|mayo|may|june|junio|july|julio|august|agosto|september|septiembre|setiembre|october|octubre|november|noviembre|december|diciembre)(?![a-z])';
const MA = '(january|enero|february|febrero|march|marzo|april|abril|mayo|may|june|junio|july|julio|august|agosto|september|septiembre|setiembre|october|octubre|november|noviembre|december|diciembre|jan|ene|feb|mar|apr|abr|jun|jul|aug|ago|sept|sep|oct|nov|dec|dic)\\.?(?![a-z])';
const YEAR = '(?:,?\\s*(?:de\\s+|del\\s+|of\\s+)?(20\\d\\d)(?!\\d))?';
const ORD = '(?:st|nd|rd|th|ro|er)?';
const NOT_QTY = '(?!\\s*(?:k|mil|thousand|miles|millas|points|puntos|pts|avios|days?|dias?|nights?|noches?|weeks?|semanas?|months?|meses|hours?|hrs?|horas?|h|people|persons?|personas?|pax|passengers?|pasajeros?|adults?|adultos?|seats?|asientos?|plazas?|tickets?|billetes?|travell?ers?|stops?|escalas?|\\$|usd|eur|€)(?![a-z]))';

export const NUMWORDS: Record<string, number> = {
  one: 1, a: 1, an: 1, un: 1, una: 1, uno: 1, two: 2, dos: 2, couple: 2, 'a couple of': 2, 'un par de': 2, three: 3, tres: 3,
  four: 4, cuatro: 4, five: 5, cinco: 5, six: 6, seis: 6, seven: 7, siete: 7, eight: 8, ocho: 8, nine: 9, nueve: 9,
  ten: 10, diez: 10, eleven: 11, once: 11, twelve: 12, doce: 12, thirteen: 13, trece: 13, fourteen: 14, catorce: 14,
  fifteen: 15, quince: 15, twenty: 20, veinte: 20, thirty: 30, treinta: 30, few: 3, 'a few': 3, 'unos pocos': 3, 'unos cuantos': 3,
};
export const NUM = '(\\d+|a couple of|un par de|a few|unos pocos|unos cuantos|one|an|a|un|una|uno|two|dos|couple|three|tres|four|cuatro|five|cinco|six|seis|seven|siete|eight|ocho|nine|nueve|ten|diez|eleven|once|twelve|doce|thirteen|trece|fourteen|catorce|fifteen|quince|twenty|veinte|thirty|treinta|few)';
export const toNum = (s: string) => (/^\d+$/.test(s) ? Number(s) : NUMWORDS[s.trim()] ?? NaN);

const WEEKDAY: Record<string, number> = {
  sunday: 0, domingo: 0, monday: 1, lunes: 1, tuesday: 2, martes: 2, wednesday: 3, miercoles: 3, thursday: 4, jueves: 4,
  friday: 5, viernes: 5, saturday: 6, sabado: 6,
};

const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const daysIn = (y: number, m: number) => new Date(y, m + 1, 0).getDate();
const unitDays = (u: string) => (/^(week|semana)/.test(u) ? 7 : /^(month|mes)/.test(u) ? 30 : 1);

export function easter(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(y, month - 1, day);
}

function nthWeekday(y: number, m: number, wd: number, n: number): string {
  const first = new Date(y, m, 1).getDay();
  return iso(y, m, 1 + ((wd - first + 7) % 7) + (n - 1) * 7);
}

function lastWeekday(y: number, m: number, wd: number): string {
  const last = daysIn(y, m);
  const lastWd = new Date(y, m, last).getDay();
  return iso(y, m, last - ((lastWd - wd + 7) % 7));
}

const LUNAR_NEW_YEAR: Record<number, string> = { 2026: '2026-02-17', 2027: '2027-02-06', 2028: '2028-01-26', 2029: '2029-02-13' };

export function parseDates(input: string, opts: DateOpts = {}): DateParse {
  const today = opts.today ?? todayIso();
  const T = parseIso(today);
  const ty = T.getFullYear(), tm = T.getMonth();
  let text = input;
  const mentions: DateMention[] = [];
  const res: DateParse = { mentions, text };

  const clampStart = (s: string) => (s < today ? today : s);

  // Pick the next occurrence of an annual window, trimming it to start no earlier than today.
  const annual = (fn: (y: number) => [string, string]): [string, string] => {
    for (const y of [ty - 1, ty, ty + 1, ty + 2]) {
      const [s, e] = fn(y);
      if (e >= today) return [clampStart(s), e];
    }
    return fn(ty + 1);
  };

  const dayDate = (m: number, d: number, y?: number): string | null => {
    let year = y ?? ty;
    if (d < 1 || d > 31 || m < 0 || m > 11) return null;
    if (!y && iso(year, m, Math.min(d, daysIn(year, m))) < today) year++;
    if (d > daysIn(year, m)) return null;
    return iso(year, m, d);
  };

  const monthRange = (m: number, y?: number, part?: string): [string, string] => {
    let year = y ?? ty;
    if (!y && (m < tm)) year++;
    const dim = daysIn(year, m);
    let a = 1, b = dim;
    if (part) {
      if (/^(early|beginning|start|principios|comienzos|primeros|inicios|first week|primera semana)/.test(part)) { a = 1; b = /week|semana/.test(part) ? 7 : 10; }
      else if (/^(first half|primera quincena)/.test(part)) { a = 1; b = 15; }
      else if (/^(mid|middle|mediados)/.test(part)) { a = 10; b = 20; }
      else if (/^(second half|segunda quincena)/.test(part)) { a = 16; b = dim; }
      else if (/^(second week|segunda semana)/.test(part)) { a = 8; b = 14; }
      else if (/^(third week|tercera semana)/.test(part)) { a = 15; b = 21; }
      else if (/^(last week|ultima semana)/.test(part)) { a = dim - 6; b = dim; }
      else if (/^(late|end|the end|finales|fin|fines|ultimos)/.test(part)) { a = 20; b = dim; }
    }
    let s = iso(year, m, a);
    const e = iso(year, m, b);
    if (e < today && !y) return monthRange(m, year + 1, part);
    if (s < today) s = today;
    return [s, e];
  };

  const take = (re: RegExp, fn: (m: RegExpExecArray) => Omit<DateMention, 'pos' | 'len'> | 'mask' | null) => {
    const spans: [number, number][] = [];
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      if (!m[0].length) { re.lastIndex++; continue; }
      const r = fn(m);
      if (r === null) continue;
      if (r !== 'mask') mentions.push({ ...r, pos: m.index, len: m[0].length });
      spans.push([m.index, m[0].length]);
    }
    for (const [p, l] of spans) text = text.slice(0, p) + MASK.repeat(l) + text.slice(p + l);
  };

  // ---- flexibility ----
  take(/(?:\+\s*\/?\s*-|±|plus or minus|give or take|mas o menos|more or less)\s*(\d+|a|one|una|un|two|dos|three|tres)\s*(days?|dias?|weeks?|semanas?)\b/g, (m) => {
    res.flex = toNum(m[1]) * unitDays(m[2]);
    return 'mask';
  });
  take(/\b(?:flexible\s+(?:by\s+|de\s+|por\s+)?(\d+)\s*(days?|dias?)|(\d+)\s*(days?|dias?)\s+(?:either side|of flex(?:ibility)?|de margen|de flexibilidad|before or after|antes o despues|arriba o abajo))\b/g, (m) => {
    res.flex = Number(m[1] ?? m[3]);
    return 'mask';
  });
  take(/\b(?:flexible dates?|fechas flexibles|i\s*a?m flexible|soy flexible|con flexibilidad|dates are flexible|flexible)\b/g, () => {
    res.flex ??= 3;
    return 'mask';
  });

  // ---- holidays & events ----
  const holiday = (re: RegExp, fn: (y: number) => [string, string]) => take(re, () => {
    const [start, end] = annual(fn);
    return { start, end, kind: 'holiday' };
  });
  holiday(/\b(?:christmas holidays?|christmas break|vacaciones de navidad|fiestas navidenas|winter holidays)\b/g, (y) => [iso(y, 11, 18), iso(y + 1, 0, 6)]);
  holiday(/\b(?:new year(?:\s?s)?(?: eve)?|nochevieja|ano nuevo|fin de ano|reveillon|hogmanay)\b(?!\s*chino)/g, (y) => [iso(y, 11, 28), iso(y + 1, 0, 2)]);
  holiday(/\b(?:christmas|xmas|navidad(?:es)?|nochebuena)\b/g, (y) => [iso(y, 11, 19), iso(y, 11, 27)]);
  holiday(/\b(?:reyes(?: magos)?|epiphany|three kings)\b/g, (y) => [iso(y, 0, 3), iso(y, 0, 7)]);
  holiday(/\b(?:easter(?: week| holidays?| break)?|semana santa|pascua|holy week)\b/g, (y) => { const e = easter(y); return [addDays(e, -9), addDays(e, 1)]; });
  holiday(/\b(?:carnival|carnaval)\b/g, (y) => { const e = easter(y); return [addDays(e, -52), addDays(e, -46)]; });
  holiday(/\b(?:thanksgiving|accion de gracias)\b/g, (y) => { const t = nthWeekday(y, 10, 4, 4); return [addDays(t, -3), addDays(t, 3)]; });
  holiday(/\b(?:(?:the\s+)?(?:4th|fourth) of july|july (?:4th|fourth)|independence day)\b/g, (y) => [iso(y, 6, 1), iso(y, 6, 7)]);
  holiday(/\blabou?r day\b/g, (y) => { const t = nthWeekday(y, 8, 1, 1); return [addDays(t, -3), addDays(t, 1)]; });
  holiday(/\bmemorial day\b/g, (y) => { const t = lastWeekday(y, 4, 1); return [addDays(t, -3), addDays(t, 1)]; });
  holiday(/\bspring break\b/g, (y) => [iso(y, 2, 7), iso(y, 2, 31)]);
  holiday(/\b(?:puente de (?:diciembre|la constitucion|la inmaculada))\b/g, (y) => [iso(y, 11, 4), iso(y, 11, 9)]);
  holiday(/\bpuente de mayo\b/g, (y) => [iso(y, 3, 29), iso(y, 4, 4)]);
  holiday(/\bgolden week\b/g, (y) => [iso(y, 3, 27), iso(y, 4, 7)]);
  holiday(/\b(?:chinese new year|lunar new year|ano nuevo chino)\b/g, (y) => { const d = LUNAR_NEW_YEAR[y] ?? iso(y, 1, 5); return [addDays(d, -3), addDays(d, 7)]; });
  holiday(/\b(?:cherry blossoms?|sakura|hanami)\b/g, (y) => [iso(y, 2, 20), iso(y, 3, 15)]);
  holiday(/\boktoberfest\b/g, (y) => [iso(y, 8, 17), iso(y, 9, 4)]);
  holiday(/\b(?:san fermin(?:es)?)\b/g, (y) => [iso(y, 6, 5), iso(y, 6, 14)]);
  holiday(/\b(?:summer (?:holidays?|vacation|break)|vacaciones de verano)\b/g, (y) => [iso(y, 6, 1), iso(y, 7, 31)]);

  // ---- seasons ----
  take(/\b(?:(this|next|el proximo|el|este|the|el siguiente)\s+)?(summer|verano|winter|invierno|spring|primavera|fall|autumn|otono)(?:\s+(que viene|proximo|of|de|del)?\s*(20\d\d))?(?:\s+que viene)?\b/g, (m) => {
    const season = m[2];
    const year = m[4] ? Number(m[4]) : undefined;
    const next = /next|proximo|siguiente/.test(m[1] ?? '') || /que viene|proximo/.test(m[0]);
    const def = (y: number): [string, string] => {
      if (/summer|verano/.test(season)) return [iso(y, 5, 1), iso(y, 7, 31)];
      if (/winter|invierno/.test(season)) return [iso(y, 11, 1), iso(y + 1, 1, daysIn(y + 1, 1))];
      if (/spring|primavera/.test(season)) return [iso(y, 2, 1), iso(y, 4, 31)];
      return [iso(y, 8, 1), iso(y, 10, 30)];
    };
    let range = year ? def(year) : annual(def);
    if (!year && next && range[0] <= today) {
      const y0 = parseIso(range[1]).getFullYear();
      range = def(/winter|invierno/.test(season) ? y0 : y0 + 1);
    }
    return { start: clampStart(range[0]), end: range[1], kind: 'season' };
  });

  // ---- relative expressions ----
  const rel = (re: RegExp, fn: (m: RegExpExecArray) => [string, string] | null, kind: DateMention['kind'] = 'relative') =>
    take(re, (m) => {
      const r = fn(m);
      return r ? { start: r[0], end: r[1], kind } : null;
    });
  const setNights = (min: number, max: number) => { if (min > 0 && max >= min && max <= 120) res.nights = { min, max }; };
  const wd = T.getDay();
  const comingFri = addDays(today, wd === 6 ? -1 : wd === 0 ? -2 : (5 - wd + 7) % 7);
  rel(/\b(?:this|este|the coming|el proximo|el siguiente|proximo|next|el)\s+(?:long\s+)?(?:weekend|fin de semana|finde)(?:\s+(?:que viene|largo))?\b/g, (m) => {
    const isNext = /next|proximo|siguiente|que viene/.test(m[0]);
    let fri = comingFri;
    if (isNext && (wd === 5 || wd === 6 || wd === 0)) fri = addDays(comingFri, 7);
    if (/long|largo/.test(m[0])) setNights(3, 4);
    return [clampStart(fri), addDays(fri, /long|largo/.test(m[0]) ? 3 : 2)];
  });
  rel(/\b(?:today|hoy|tonight|esta noche)\b/g, () => [today, today]);
  rel(/\b(?:pasado manana|day after tomorrow)\b/g, () => [addDays(today, 2), addDays(today, 2)]);
  rel(/\b(?<!(?:la|esta|de la|por la)\s)(?:tomorrow|manana)\b/g, () => [addDays(today, 1), addDays(today, 1)]);
  rel(/\b(?:this week|esta semana)\b/g, () => [today, addDays(today, (7 - wd) % 7)]);
  rel(/\b(?:next week|la semana que viene|la proxima semana|la semana proxima|proxima semana|semana que viene)\b/g, () => {
    const mon = addDays(today, ((8 - wd) % 7) || 7);
    return [mon, addDays(mon, 6)];
  });
  rel(/\b(?:this month|este mes)\b/g, () => [today, iso(ty, tm, daysIn(ty, tm))]);
  rel(/\b(?:next month|el mes que viene|el proximo mes|el mes proximo|proximo mes|mes que viene)\b/g, () => {
    const y = tm === 11 ? ty + 1 : ty, mm = (tm + 1) % 12;
    return [iso(y, mm, 1), iso(y, mm, daysIn(y, mm))];
  });
  rel(/\b(?:this year|este ano)\b/g, () => [today, iso(ty, 11, 31)]);
  rel(/\b(?:next year|el ano que viene|el proximo ano|el ano proximo|ano que viene)\b/g, () => [iso(ty + 1, 0, 1), iso(ty + 1, 11, 31)]);
  rel(/\b(?:asap|as soon as possible|lo antes posible|cuanto antes|lo mas pronto posible|right away|ya mismo|last minute|ultima hora|ultimo minuto)\b/g, () => [today, addDays(today, 21)]);
  rel(new RegExp(`\\b(?:(?:in|within|over|during|for)\\s+)?(?:the\\s+)?(?:next|coming|(?:los\\s+|en\\s+los\\s+|durante\\s+los\\s+)?proximos|(?:las\\s+|en\\s+las\\s+|durante\\s+las\\s+)?proximas)\\s+${NUM}?\\s*(days?|dias?|weeks?|semanas?|months?|mes(?:es)?)\\b`, 'g'), (m) => {
    const n = m[1] ? toNum(m[1]) : NaN;
    const days = (Number.isNaN(n) ? (/(day|dia)/.test(m[2]) ? 5 : /(week|semana)/.test(m[2]) ? 3 : 3) : n) * unitDays(m[2]);
    return [today, addDays(today, days)];
  });
  rel(new RegExp(`\\b(?:within|dentro de(?:\\s+los?)?|en menos de)\\s+${NUM}\\s*(days?|dias?|weeks?|semanas?|months?|mes(?:es)?)\\b`, 'g'), (m) => [today, addDays(today, toNum(m[1]) * unitDays(m[2]))]);
  rel(new RegExp(`\\b(?:in|en|dentro de)\\s+${NUM}\\s*(days?|dias?|weeks?|semanas?|months?|mes(?:es)?)(?:\\s+(?:from now|time|desde hoy))?\\b`, 'g'), (m) => {
    const n = toNum(m[1]);
    if (Number.isNaN(n)) return null;
    const u = unitDays(m[2]);
    const center = addDays(today, n * u);
    const f = u === 1 ? 1 : u === 7 ? 3 : 10;
    return [clampStart(addDays(center, -f)), addDays(center, f)];
  });

  // ---- explicit day ranges within one month ----
  take(new RegExp(`(?<![a-z])${MA}\\s+(\\d{1,2})${ORD}\\s*(?:-|–|—|to|until|till|through|thru|and|al|a|y|hasta)\\s*(?:the\\s+|el\\s+)?(\\d{1,2})${ORD}(?!\\d)${NOT_QTY}${YEAR}`, 'g'), (m) => {
    const month = MONTH[m[1].replace('.', '')];
    const y = m[4] ? Number(m[4]) : undefined;
    const a = dayDate(month, Number(m[2]), y), b0 = Number(m[3]);
    if (!a || b0 < Number(m[2])) return null;
    const b = iso(parseIso(a).getFullYear(), month, Math.min(b0, daysIn(parseIso(a).getFullYear(), month)));
    return { start: a, end: b, kind: 'range' };
  });
  take(new RegExp(`(?<![\\d/.:])(\\d{1,2})${ORD}\\s*(?:-|–|—|to|until|till|through|thru|and|al|a|y|hasta)\\s*(?:the\\s+|el\\s+)?(\\d{1,2})${ORD}\\s+(?:of\\s+|de\\s+)?${MA}${YEAR}`, 'g'), (m) => {
    const month = MONTH[m[3].replace('.', '')];
    const y = m[4] ? Number(m[4]) : undefined;
    if (Number(m[2]) < Number(m[1])) return null;
    const a = dayDate(month, Number(m[1]), y);
    if (!a) return null;
    const yr = parseIso(a).getFullYear();
    return { start: a, end: iso(yr, month, Math.min(Number(m[2]), daysIn(yr, month))), kind: 'range' };
  });

  // ---- single days ----
  take(/\b(20\d\d)-(\d{1,2})-(\d{1,2})\b/g, (m) => {
    const d = dayDate(Number(m[2]) - 1, Number(m[3]), Number(m[1]));
    return d ? { start: d, end: d, kind: 'day' } : null;
  });
  take(/(?<![\d.\/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d\/])|(?<![\d.\/])(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})(?![\d.])/g, (m) => {
    const a = Number(m[1] ?? m[4]), b = Number(m[2] ?? m[5]);
    const yRaw = m[3] ?? m[6];
    const y = yRaw ? (yRaw.length === 2 ? 2000 + Number(yRaw) : Number(yRaw)) : undefined;
    let day: number, month: number;
    if (a > 12 && b <= 12) { day = a; month = b; }
    else if (b > 12 && a <= 12) { day = b; month = a; }
    else if (opts.dateOrder === 'MDY') { month = a; day = b; }
    else { day = a; month = b; }
    const d = dayDate(month - 1, day, y);
    return d ? { start: d, end: d, kind: 'day' } : null;
  });
  take(new RegExp(`(?<![\\d/.:])(\\d{1,2})${ORD}\\s+(?:of\\s+|de\\s+)?${MA}${YEAR}`, 'g'), (m) => {
    const d = dayDate(MONTH[m[2].replace('.', '')], Number(m[1]), m[3] ? Number(m[3]) : undefined);
    return d ? { start: d, end: d, kind: 'day' } : null;
  });
  take(new RegExp(`(?<![a-z])${MA}\\s+(?:the\\s+)?(\\d{1,2})${ORD}(?![\\d:])${NOT_QTY}${YEAR}`, 'g'), (m) => {
    const d = dayDate(MONTH[m[1].replace('.', '')], Number(m[2]), m[3] ? Number(m[3]) : undefined);
    return d ? { start: d, end: d, kind: 'day' } : null;
  });

  // ---- months ----
  take(new RegExp(`\\b(early|beginning of|the beginning of|start of|the start of|first half of|the first half of|first week of|the first week of|second week of|the second week of|third week of|the third week of|last week of|the last week of|mid|middle of|the middle of|late|end of|the end of|second half of|the second half of|principios de|comienzos de|primeros de|inicios de|primera quincena de|primera semana de|segunda semana de|tercera semana de|ultima semana de|mediados de|finales de|fin de|fines de|ultimos de|segunda quincena de)\\s*-?\\s*${MF}${YEAR}`, 'g'), (m) => {
    const [start, end] = monthRange(MONTH[m[2]], m[3] ? Number(m[3]) : undefined, m[1].replace(/^the /, ''));
    return { start, end, kind: 'month' };
  });
  take(new RegExp(`\\b${MF}\\s*(?:-|–|—|to|until|till|through|thru|and|or|a|al|hasta|y|o)\\s*${MF}${YEAR}`, 'g'), (m) => {
    const y = m[3] ? Number(m[3]) : undefined;
    const m1 = MONTH[m[1]], m2 = MONTH[m[2]];
    const [s] = monthRange(m1, y && m2 < m1 ? y - 1 : y);
    const sy = parseIso(s).getFullYear();
    const ey = m2 < m1 ? sy + 1 : sy;
    return { start: s, end: iso(ey, m2, daysIn(ey, m2)), kind: 'month' };
  });
  take(new RegExp(`(?:\\b(in|en|de|for|during|durante|this|next|el proximo|este|until|hasta|of|around|para|by|through)\\s+)?\\b${MF}${YEAR}`, 'g'), (m) => {
    if (m[2] === 'may' && !m[1] && !m[3]) return null;
    const [start, end] = monthRange(MONTH[m[2]], m[3] ? Number(m[3]) : undefined);
    return { start, end, kind: 'month' };
  });

  rel(/\b(?:(?:in|en|for|durante|during)\s+)?(20\d\d)\b(?!\s*-\s*\d)/g, (m) => {
    const y = Number(m[1]);
    if (y < ty || y > ty + 2) return null;
    return [clampStart(iso(y, 0, 1)), iso(y, 11, 31)];
  }, 'year');

  // ---- weekdays ----
  take(/\b(?:long weekend|fin de semana largo|puente)\b/g, () => { setNights(3, 4); return 'mask'; });
  take(/\b(?:weekend (?:trip|getaway|break)|escapada de fin de semana|escapada)\b/g, () => { setNights(2, 3); return 'mask'; });
  const weekdays = new Set<number>();
  take(/\b(?:(?:on|every|only on|only|solo|los|todos los|solo los|cada)\s+)?(sundays|mondays|tuesdays|wednesdays|thursdays|fridays|saturdays)\b|\b(?:los|todos los|solo los|cada)\s+(lunes|martes|miercoles|jueves|viernes|sabados?|domingos?)\b/g, (m) => {
    const name = (m[1] ?? m[2]).replace(/s$/, '').replace(/^(lune|marte|miercole|jueve|vierne)$/, '$1s');
    const d = WEEKDAY[name] ?? WEEKDAY[name.replace(/s$/, '')];
    if (d !== undefined) weekdays.add(d);
    return 'mask';
  });
  take(/\b(?:weekends?|fines? de semana|findes?)\b/g, () => { weekdays.add(5); weekdays.add(6); return 'mask'; });
  take(/\b(?:weekdays|entre semana|dias laborables|midweek)\b/g, () => { [1, 2, 3, 4].forEach((d) => weekdays.add(d)); return 'mask'; });
  if (weekdays.size) res.weekdays = [...weekdays].sort();
  take(/\b(?:(next|this|coming|el proximo|el|este|proximo|on)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday|lunes|martes|miercoles|jueves|viernes|sabado|domingo)(?:\s+(?:que viene|proximo))?\b/g, (m) => {
    const target = WEEKDAY[m[2]];
    let delta = (target - wd + 7) % 7 || 7;
    if (/next|proximo|que viene/.test(m[0]) && delta < 3 && !/^(el|on)$/.test(m[1] ?? '')) delta += 7;
    const d = addDays(today, delta);
    return { start: d, end: d, kind: 'weekday' };
  });

  // ---- trip length (nights) ----
  take(/\b(?:a fortnight|fortnight|una quincena|quincena|quince dias)\b/g, () => { setNights(13, 15); return 'mask'; });
  take(new RegExp(`\\b(?:for\\s+|por\\s+|durante\\s+|de\\s+|stay(?:ing)?\\s+|trip of\\s+|viaje de\\s+|between\\s+|entre\\s+)?(\\d+|${NUM.slice(1, -1)})\\s*(?:-|–|to|or|a|o|and|y)\\s*(\\d+|${NUM.slice(1, -1)})\\s*(days?|dias?|nights?|noches?|weeks?|semanas?)\\b`, 'g'), (m) => {
    const a = toNum(m[1]), b = toNum(m[2]);
    if (Number.isNaN(a) || Number.isNaN(b)) return null;
    const u = /night|noche/.test(m[3]) ? 1 : unitDays(m[3]);
    setNights(Math.min(a, b) * u - (u === 1 && /day|dia/.test(m[3]) ? 1 : 0), Math.max(a, b) * u);
    return 'mask';
  });
  take(new RegExp(`(?<!\\b(?:in|en|within|dentro de|next|proximos|proximas|after|despues de|before|antes de|last|ultimos|ultimas|ago|hace)\\s)(?:\\b(for|por|durante|stay(?:ing)?|trip of|viaje de|de|a)\\s+)?\\b${NUM}[\\s-]*(days?|dias?|nights?|noches?|weeks?|semanas?|months?|mes(?:es)?)(?:\\s+(?:trip|viaje|stay|estancia|vacation|vacaciones|holiday|long))?\\b(?!\\s+(?:ago|before|after|later|antes|despues|out|in advance|de antelacion))`, 'g'), (m) => {
    const n = toNum(m[2]);
    if (Number.isNaN(n) || n <= 0) return null;
    if (/^(a|an|un|una|uno)$/.test(m[2]) && !m[1] && !/(week|semana)/.test(m[3])) return null;
    if (/(month|mes)/.test(m[3])) { setNights(n * 28, n * 31); return 'mask'; }
    if (/(week|semana)/.test(m[3])) setNights(n * 7 - 1, n * 7 + 1);
    else if (/(night|noche)/.test(m[3])) setNights(n, n);
    else setNights(Math.max(1, n - 1), n);
    return 'mask';
  });
  if (res.nights) res.impliesRoundTrip = true;

  // ---- "the 15th" / "el 15" relative to a previous day mention ----
  const sorted = () => mentions.sort((a, b) => a.pos - b.pos);
  sorted();
  take(/\b(?:the\s+(\d{1,2})(?:st|nd|rd|th)|el\s+(?:dia\s+)?(\d{1,2})(?!\s*(?:de|of|\d|k|mil|%)))\b/g, (m) => {
    const prev = [...mentions].reverse().find((x) => x.pos < m.index && (x.kind === 'day' || x.kind === 'range'));
    if (!prev) return null;
    const p = parseIso(prev.end);
    const day = Number(m[1] ?? m[2]);
    let y = p.getFullYear(), mo = p.getMonth();
    if (day <= p.getDate()) { mo++; if (mo > 11) { mo = 0; y++; } }
    if (day > daysIn(y, mo)) return null;
    const d = iso(y, mo, day);
    return { start: d, end: d, kind: 'day' };
  });
  sorted();

  // ---- link "X to Y" pairs into ranges, apply until/after/around modifiers ----
  const CONNECT = /^\s*(?:-|–|—|to|until|till|through|thru|and|al|hasta|a|y|or|o|or the|and the|y el|al dia)\s*(?:the\s+|el\s+|del\s+)?$/;
  for (let i = 0; i < mentions.length - 1; i++) {
    const a = mentions[i], b = mentions[i + 1];
    if (!['day', 'weekday', 'month'].includes(a.kind) || !['day', 'weekday', 'month'].includes(b.kind)) continue;
    const between = input.slice(a.pos + a.len, b.pos);
    if (!CONNECT.test(between) || b.end < a.start) continue;
    mentions.splice(i, 2, { start: a.start, end: b.end, pos: a.pos, len: b.pos + b.len - a.pos, kind: 'range' });
    i--;
  }
  for (const mtn of mentions) {
    const before = input.slice(Math.max(0, mtn.pos - 32), mtn.pos);
    if (RETURN_BEFORE.test(before)) mtn.isReturn = true;
    else if (OUTBOUND_BEFORE.test(before)) mtn.isOutbound = true;
    if (mtn.kind === 'day' || mtn.kind === 'weekday') {
      if (/\b(?:until|till|by|before|no later than|antes del?|hasta(?: el)?|como tarde el)\s*(?:the\s+|el\s+)?$/.test(before)) {
        mtn.kind = 'until';
        mtn.start = today;
      } else if (/\b(?:after|starting|from|beginning|a partir del?|desde el|despues del?|starting from|from the)\s*(?:the\s+|el\s+|dia\s+)?$/.test(before) && !mtn.isReturn) {
        mtn.kind = 'after';
        mtn.end = addDays(mtn.start, 60);
      } else if (/\b(?:around|about|approx\w*|aprox\w*|alrededor\s+del?|sobre\s+el|hacia\s+el|cerca\s+del?|circa|roughly)\s*(?:the\s+|el\s+|dia\s+)?$|~\s*$/.test(before)) {
        mtn.flex = 3;
      }
      const f = mtn.flex ?? res.flex;
      if (f && mtn.kind !== 'until' && mtn.kind !== 'after') {
        mtn.flex = f;
        mtn.start = clampStart(addDays(mtn.start, -f));
        mtn.end = addDays(mtn.end, f);
      }
    }
    mtn.text = input.slice(mtn.pos, mtn.pos + mtn.len).replaceAll(MASK, ' ').trim();
  }

  res.text = text;
  return res;
}

export const RETURN_BEFORE = /\b(?:return(?:ing)?|back|regres\w*|vuelta|volv\w*|vuelvo|retorno|home|inbound)\b(?:\s+(?:on|el|en|the|a|around|about|sobre|hacia|por|at|in|del|de|dia|date|fecha|flight|vuelo|leg|trip|from \w+))*\s*[:,-]?\s*$/;
export const OUTBOUND_BEFORE = /\b(?:leav\w*|depart\w*|outbound|salgo|saliendo|salida|salir|ida|going|out)\b(?:\s+(?:on|el|en|the|a|around|about|sobre|hacia|por|at|in|del|de|dia|date|fecha|flight|vuelo|leg))*\s*[:,-]?\s*$/;

export function describeRange(start: string, end: string, lang: 'en' | 'es' = 'en'): string {
  const loc = lang === 'es' ? 'es-ES' : 'en-US';
  const s = parseIso(start), e = parseIso(end);
  const fmt = (d: Date, withYear: boolean) => d.toLocaleDateString(loc, { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}) });
  if (start === end) return fmt(s, s.getFullYear() !== new Date().getFullYear());
  const showYear = s.getFullYear() !== e.getFullYear() || s.getFullYear() !== new Date().getFullYear();
  return `${fmt(s, showYear && s.getFullYear() !== e.getFullYear())} – ${fmt(e, showYear)}`;
}

export function spanDays(start: string, end: string) {
  return daysBetween(start, end) + 1;
}

export { isoDate };
