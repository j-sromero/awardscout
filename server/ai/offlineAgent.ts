import { parseMessage, cabinWord, type ParsedQuery } from './parser.ts';
import type { Cabin } from '../reference/programs.ts';
import { getSettings, updateSettings } from '../settings.ts';
import { listWatches } from '../watcher.ts';
import { getAirport, placeFromCode, type Place } from '../airports.ts';
import { programName, BANKS, ALLIANCE_LABEL, CABINS } from '../reference/programs.ts';
import { airlineName } from '../reference/airlines.ts';
import { fmtMiles, fmtDate, todayIso, daysBetween } from '../util.ts';
import { describeRange } from './dates.ts';
import { aviosQuote } from '../avios.ts';
import { ApiError } from '../seatsClient.ts';
import { quotaUsage } from '../quotaUsage.ts';
import { BaLiveError, LIVE_NAME, type LiveProgramme } from '../baLive.ts';
import { searchSeatsLive, SeatsLiveError, seatsLiveStatus } from '../seatsLive.ts';
import {
  L, runFlightSearch, runDetails, runHotelSearch, programCards, quotaWidget, createFlightWatch, sideLabel, cabinsLabel,
  placeShort, describeSpec, runBaLive, baCode, liveMonth, finnairAwardUrl, type FlightOutcome, type BaLiveOutcome, type BaLiveLeg,
} from './actions.ts';
import type { AgentState, AgentReply, Criteria, Emit, Lang, Widget, CompactRow } from './types.ts';

const FOLLOW_UP = /^\s*[¿¡]?\s*(?:and|what about|how about|y|que tal|qué tal|instead|en vez|en lugar|ahora|now|also|tambien|también|but|pero|then|entonces|try|prueba|same|lo mismo|mismo|what if|y si|and if|or|o|maybe|quizas|quizás|ok|vale|let'?s try|make it|hazlo|change|cambia)\b/i;

export function homePlaces(): Place[] {
  return getSettings().homeAirports.map((c) => placeFromCode(c)).filter((p): p is Place => !!p);
}

export function resolveLang(text: string, parsed: ParsedQuery, state: AgentState): Lang {
  const s = getSettings();
  if (s.language === 'en' || s.language === 'es') return s.language;
  if (parsed.lang === 'es') return 'es';
  // Short messages ("#2", "business", "JFK") carry no language signal: keep the conversation's language.
  if (state.lang && text.trim().split(/\s+/).length <= 3) return state.lang;
  return parsed.lang;
}

/** Merges a freshly parsed message into the running criteria (follow-ups refine, complete queries start over). */
export function mergeCriteria(prev: Criteria | undefined, p: ParsedQuery, pending: AgentState['pending']): Criteria {
  const s = getSettings();
  const unknown = p.places.filter((m) => m.role === 'unknown').map((m) => m.place);
  let origins = p.origins, destinations = p.destinations;
  if (unknown.length) {
    if (pending === 'origin' && !origins.length) origins = unknown;
    else if (pending === 'destination' && !destinations.length) destinations = unknown;
    else if (origins.length && !destinations.length) destinations = unknown;
    else if (destinations.length && !origins.length) origins = unknown;
    else if (!origins.length && !destinations.length) destinations = unknown;
  }
  const followUp = FOLLOW_UP.test(p.text);
  const fresh = !prev || (!pending && !followUp && origins.length > 0 && (destinations.length > 0 || p.intent === 'explore' || p.anywhere));

  let c: Criteria;
  if (fresh) {
    c = { origins: [], destinations: [] };
    if (s.defaultCabins.length) c.cabins = [...s.defaultCabins];
    if (s.defaultPassengers > 1) c.passengers = s.defaultPassengers;
  } else if (p.clearFilters) {
    c = { origins: prev!.origins, destinations: prev!.destinations, anywhere: prev!.anywhere, theme: prev!.theme, dates: prev!.dates, returnDates: prev!.returnDates, roundTrip: prev!.roundTrip, nights: prev!.nights, passengers: prev!.passengers };
  } else {
    c = structuredClone(prev!);
  }

  if (origins.length) c.origins = origins;
  if (destinations.length) { c.destinations = destinations; c.anywhere = p.anywhere || undefined; c.theme = p.theme; }
  else if (p.anywhere || p.intent === 'explore') { c.destinations = []; c.anywhere = true; c.theme = undefined; }
  if (p.swap) {
    const o = c.origins.length ? c.origins : homePlaces();
    if (c.destinations.length && o.length) { c.origins = c.destinations; c.destinations = o; c.anywhere = undefined; c.theme = undefined; }
  }

  if (p.dates) { c.dates = p.dates; c.returnDates = p.returnDates; if (p.returnDates) c.roundTrip = true; }
  else if (p.returnDates) { c.returnDates = p.returnDates; c.roundTrip = true; }
  if (p.roundTrip) c.roundTrip = true;
  if (p.nights) { c.nights = p.nights; c.roundTrip = true; }
  if (p.oneWay) { c.roundTrip = false; c.returnDates = undefined; c.nights = undefined; }
  if (p.weekdays) c.weekdays = p.weekdays;

  if (p.cabins?.length) c.cabins = p.cabins;
  if (p.allCabins) c.cabins = undefined;
  if (p.passengers) c.passengers = p.passengers;
  if (p.maxMiles) c.maxMiles = p.maxMiles;
  if (p.anyPrice) c.maxMiles = undefined;
  if (p.maxTaxes !== undefined) c.maxTaxes = p.maxTaxes;
  if (p.directOnly) { c.directOnly = true; c.maxStops = undefined; }
  if (p.allowConnections) { c.directOnly = false; c.maxStops = undefined; }
  if (p.maxStops !== undefined) { c.maxStops = p.maxStops; c.directOnly = p.maxStops === 0 || undefined; }
  if (p.maxDurationHours) c.maxDurationHours = p.maxDurationHours;
  if (p.departAfter !== undefined) c.departAfter = p.departAfter;
  if (p.departBefore !== undefined) c.departBefore = p.departBefore;
  if (p.aircraft?.length) c.aircraft = p.aircraft;
  if (p.sources?.length) { c.sources = p.sources; if (!p.banks?.length) c.banks = undefined; }
  if (p.banks?.length) { c.banks = p.banks; if (!p.sources?.length) c.sources = undefined; }
  if (p.carriers?.length) c.carriers = p.carriers;
  if (p.alliance) c.alliance = p.alliance;
  if (p.sort) c.sort = p.sort;
  return c;
}

export function criteriaChips(c: Criteria, lang: Lang): string[] {
  const chips: string[] = [];
  const o = c.origins.length ? c.origins : homePlaces();
  if (o.length) chips.push(`${L(lang, 'From', 'Desde')} ${sideLabel(o, lang)}`);
  if (c.destinations.length) chips.push(`${L(lang, 'To', 'A')} ${sideLabel(c.destinations, lang)}`);
  else if (c.anywhere || o.length) chips.push(L(lang, 'To anywhere', 'A cualquier destino'));
  if (c.dates) chips.push(c.dates.exactDay ? `${fmtDate(c.dates.start, lang)} ±3` : describeRange(c.dates.start, c.dates.end, lang));
  if (c.roundTrip) {
    if (c.returnDates) chips.push(`${L(lang, 'Return', 'Vuelta')} ${c.returnDates.exactDay ? `${fmtDate(c.returnDates.start, lang)} ±3` : describeRange(c.returnDates.start, c.returnDates.end, lang)}`);
    else chips.push(L(lang, 'Round trip', 'Ida y vuelta'));
  }
  if (c.nights) chips.push(L(lang, `${c.nights.min === c.nights.max ? c.nights.min : `${c.nights.min}–${c.nights.max}`} nights`, `${c.nights.min === c.nights.max ? c.nights.min : `${c.nights.min}–${c.nights.max}`} noches`));
  if (c.cabins?.length) chips.push(cabinsLabel(c.cabins, lang));
  if (c.passengers && c.passengers > 1) chips.push(L(lang, `${c.passengers} passengers`, `${c.passengers} pasajeros`));
  if (c.directOnly) chips.push(L(lang, 'Nonstop', 'Directo'));
  else if (c.maxStops !== undefined) chips.push(L(lang, `≤ ${c.maxStops} stop${c.maxStops === 1 ? '' : 's'}`, `≤ ${c.maxStops} escala${c.maxStops === 1 ? '' : 's'}`));
  if (c.maxMiles) chips.push(`≤ ${fmtMiles(c.maxMiles)} ${L(lang, 'miles', 'millas')}`);
  if (c.maxTaxes !== undefined) chips.push(`${L(lang, 'Taxes', 'Tasas')} ≤ $${c.maxTaxes}`);
  if (c.maxDurationHours) chips.push(`≤ ${c.maxDurationHours}h`);
  if (c.departAfter !== undefined) chips.push(`${L(lang, 'After', 'Después de')} ${c.departAfter}:00`);
  if (c.departBefore !== undefined) chips.push(`${L(lang, 'Before', 'Antes de')} ${c.departBefore}:00`);
  if (c.aircraft?.length) chips.push(c.aircraft.join(', '));
  if (c.sources?.length) chips.push(c.sources.map(programName).join(' / '));
  if (c.banks?.length) chips.push(c.banks.map((b) => BANKS.find((x) => x.code === b)?.short ?? b).join(' / '));
  if (c.alliance) chips.push(ALLIANCE_LABEL[c.alliance as keyof typeof ALLIANCE_LABEL] ?? c.alliance);
  else if (c.carriers?.length) chips.push(c.carriers.map(airlineName).join(' / '));
  if (c.weekdays?.length) {
    const names = lang === 'es' ? ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    chips.push(c.weekdays.map((d) => names[d]).join(', '));
  }
  if (c.sort && c.sort !== 'miles') chips.push(`${L(lang, 'Sort', 'Orden')}: ${c.sort}`);
  return chips;
}

function examples(lang: Lang): { label: string; text: string }[] {
  return lang === 'es'
    ? [
        { label: 'Ruta + cabina + mes', text: 'Business de Madrid a Tokio en marzo' },
        { label: 'Ida y vuelta', text: 'Ida y vuelta de Barcelona a Nueva York en junio, 7 noches, 2 personas' },
        { label: 'Explorar', text: '¿A dónde puedo volar desde Madrid en business con Avios?' },
        { label: 'Producto concreto', text: 'Qsuites a Doha por menos de 80k' },
        { label: 'Temático', text: 'Playas desde Miami en primera el mes que viene' },
        { label: 'Hoteles', text: 'Hoteles Hyatt en Tokio en abril' },
        { label: 'Alertas', text: 'Avísame si sale business a Sídney por menos de 100k' },
        { label: 'En vivo en BA', text: 'Plazas en vivo en BA de Londres a Madrid en diciembre' },
        { label: 'En vivo en Iberia', text: 'Plazas en vivo en Iberia de Madrid a Nueva York en diciembre' },
        { label: 'Puntos', text: '¿A qué programas transfiere Amex?' },
        { label: 'Cuota', text: '¿Cuántas llamadas me quedan?' },
      ]
    : [
        { label: 'Route + cabin + month', text: 'Business class from New York to Tokyo in March' },
        { label: 'Round trip', text: 'JFK to London round trip in June, 7 nights, for 2 people' },
        { label: 'Explore', text: 'Where can I fly from SFO in business with Alaska miles?' },
        { label: 'Specific product', text: 'Qsuites to Doha under 80k' },
        { label: 'Themed', text: 'Beach destinations from Miami in first class next month' },
        { label: 'Hotels', text: 'Hyatt hotels in Tokyo in April' },
        { label: 'Alerts', text: 'Alert me when business to Sydney opens under 100k' },
        { label: 'Live on BA', text: 'Live BA seats London to Madrid in December' },
        { label: 'Live on Iberia', text: 'Live Iberia seats Madrid to New York in December' },
        { label: 'Programs', text: 'Tell me about Flying Blue' },
        { label: 'Quota', text: 'How many API calls do I have left?' },
      ];
}

function intro(lang: Lang): string {
  return L(lang,
    "Hi! I'm your award-flight assistant, powered by seats.aero. Tell me where and when you'd like to fly and I'll search every mileage program at once. You can say things like *\"business from NYC to Tokyo in March\"*, *\"where can I go from Madrid with Avios?\"* or *\"alert me when Qsuites to Doha drop under 80k\"*.\n\nAfter a search, refine it naturally: *\"only nonstop\"*, *\"what about first?\"*, *\"make it round trip\"*, *\"show me #2\"*.",
    '¡Hola! Soy tu asistente de vuelos con millas, conectado a seats.aero. Dime a dónde y cuándo quieres volar y buscaré en todos los programas a la vez. Puedes decir cosas como *"business de Madrid a Tokio en marzo"*, *"¿a dónde puedo ir desde Barcelona con Avios?"* o *"avísame si las Qsuites a Doha bajan de 80k"*.\n\nDespués puedes refinar: *"solo directos"*, *"¿y en primera?"*, *"ida y vuelta"*, *"enséñame el #2"*.');
}

function flightSuggestions(c: Criteria, out: FlightOutcome, lang: Lang): string[] {
  const s: string[] = [];
  const n = out.compact.length;
  const exploring = out.widgets.some((w) => w.type === 'destinations');
  if (n) s.push(L(lang, 'Details for #1', 'Detalles del #1'));
  if (!n) {
    if (c.cabins?.length) s.push(L(lang, 'Any cabin', 'Cualquier cabina'));
    if (c.directOnly) s.push(L(lang, 'Allow connections', 'Con escalas'));
    if (c.maxMiles) s.push(L(lang, 'Any price', 'Cualquier precio'));
    if (c.dates) s.push(L(lang, 'Next 6 months', 'Próximos 6 meses'));
  } else {
    if (!c.cabins?.length) s.push(L(lang, 'Business only', 'Solo business'));
    else if (!c.cabins.includes('first') && c.cabins.length === 1 && c.cabins[0] === 'business') s.push(L(lang, 'What about first?', '¿Y en primera?'));
    else if (!c.cabins.includes('business')) s.push(L(lang, 'What about business?', '¿Y en business?'));
    if (!c.directOnly && !exploring) s.push(L(lang, 'Nonstop only', 'Solo directos'));
    if (!c.roundTrip && !exploring) s.push(L(lang, 'Make it round trip', 'Ida y vuelta'));
    if (!exploring) s.push(L(lang, 'Show calendar', 'Ver calendario'));
  }
  if (!exploring && c.destinations.length) s.push(L(lang, 'Swap direction', 'Al revés'));
  s.push(L(lang, 'Watch this route', 'Vigila esta ruta'));
  return s.slice(0, 6);
}

function rowLine(r: CompactRow, lang: Lang, extra = ''): string {
  return `**#${r.i}** ${r.origin}→${r.destination} · ${fmtDate(r.date, lang)} · ${cabinsLabel([r.cabin], lang)} · **${fmtMiles(r.miles)}**${r.taxesUsd ? ` + $${Math.round(r.taxesUsd)}` : ''} · ${programName(r.source)}${extra}`;
}

function describeFlights(out: FlightOutcome, c: Criteria, lang: Lang): string {
  const res = out.result!;
  const prep = out.prepared;
  const route = `**${sideLabel(prep.origins, lang)}** → **${prep.destinations[0]?.key === 'anywhere' ? L(lang, 'anywhere', 'cualquier destino') : sideLabel(prep.destinations, lang)}**`;
  const when = describeRange(res.resolved.startDate, res.resolved.endDate, lang);
  const lines: string[] = [];
  if (prep.usedHome) lines.push(L(lang, `_Using your home airport${prep.origins.length > 1 ? 's' : ''}: ${sideLabel(prep.origins, lang)}._`, `_Usando tu aeropuerto de origen: ${sideLabel(prep.origins, lang)}._`));

  const explore = out.widgets.find((w) => w.type === 'destinations');
  if (explore && explore.type === 'destinations') {
    lines.push(L(lang,
      `Found award space to **${explore.items.length} destinations** from ${route.split(' → ')[0]} (${when}, ${cabinsLabel(c.cabins, lang)}). Cheapest picks:`,
      `He encontrado plazas a **${explore.items.length} destinos** desde ${route.split(' → ')[0]} (${when}, ${cabinsLabel(c.cabins, lang)}). Las más baratas:`));
    for (const r of out.compact.slice(0, 6)) {
      const a = getAirport(r.destination);
      lines.push(`- ${rowLine(r, lang, a ? ` — ${a.city}, ${a.countryName}` : '')}`);
    }
    lines.push(L(lang, '\nAsk for *details on #n* or pick a destination to drill in.', '\nPide *detalles del #n* o elige un destino para ver más.'));
    return lines.join('\n');
  }

  if (!res.totalRows) {
    lines.push(L(lang,
      `I couldn't find award space for ${route} (${when}, ${cabinsLabel(c.cabins, lang)}).`,
      `No he encontrado plazas con millas para ${route} (${when}, ${cabinsLabel(c.cabins, lang)}).`));
    const tips: string[] = [];
    if (c.cabins?.length) tips.push(L(lang, 'try another cabin', 'probar otra cabina'));
    if (c.directOnly) tips.push(L(lang, 'allow connections', 'permitir escalas'));
    if (c.maxMiles) tips.push(L(lang, 'raise the miles cap', 'subir el límite de millas'));
    if (c.dates) tips.push(L(lang, 'widen the dates', 'ampliar las fechas'));
    tips.push(L(lang, 'add nearby airports', 'añadir aeropuertos cercanos'));
    lines.push(L(lang, `You could ${tips.join(', ')}, or let me **watch** it and notify you when space opens.`, `Puedes ${tips.join(', ')}, o puedo **vigilarla** y avisarte cuando salga disponibilidad.`));
    return lines.join('\n');
  }

  const sum = res.summary;
  lines.push(L(lang,
    `Found **${res.totalRows}** award option${res.totalRows === 1 ? '' : 's'} for ${route} · ${when} · ${cabinsLabel(c.cabins, lang)}.`,
    `He encontrado **${res.totalRows}** ${res.totalRows === 1 ? 'opción' : 'opciones'} para ${route} · ${when} · ${cabinsLabel(c.cabins, lang)}.`));
  const outC = out.compact.filter((r) => r.leg === 'out');
  if (prep.highlightDate) {
    const exact = outC.filter((r) => r.date === prep.highlightDate);
    if (exact.length) lines.push(L(lang, `On **${fmtDate(prep.highlightDate, lang)}** exactly: ${exact.length} option${exact.length === 1 ? '' : 's'}, from **${fmtMiles(Math.min(...exact.map((r) => r.miles)))}**.`, `El **${fmtDate(prep.highlightDate, lang)}** exactamente: ${exact.length} ${exact.length === 1 ? 'opción' : 'opciones'}, desde **${fmtMiles(Math.min(...exact.map((r) => r.miles)))}**.`));
    else lines.push(L(lang, `Nothing on ${fmtDate(prep.highlightDate, lang)} itself, so here are the nearby days (±3).`, `Nada justo el ${fmtDate(prep.highlightDate, lang)}; te muestro los días cercanos (±3).`));
  }
  const cheapest = sum.cheapest;
  if (cheapest) {
    const ci = out.compact.find((r) => r.key === cheapest.key);
    lines.push(`- ${L(lang, 'Cheapest', 'Más barato')}: ${ci ? rowLine(ci, lang) : `**${fmtMiles(cheapest.miles)}** · ${fmtDate(cheapest.date, lang)} · ${programName(cheapest.source)}`}${cheapest.direct ? L(lang, ' · nonstop', ' · directo') : ''}`);
  }
  const bv = sum.bestValue;
  if (bv && bv.key !== cheapest?.key) {
    const bi = out.compact.find((r) => r.key === bv.key);
    lines.push(`- ${L(lang, 'Best value (miles × your valuation + taxes)', 'Mejor valor (millas × tu valoración + tasas)')}: ${bi ? rowLine(bi, lang) : `${fmtMiles(bv.miles)} · ${programName(bv.source)}`}`);
  }
  const cabinsFound = Object.entries(sum.byCabin) as [string, { count: number; minMiles: number }][];
  if (cabinsFound.length > 1) lines.push(`- ${L(lang, 'By cabin', 'Por cabina')}: ${cabinsFound.map(([cab, v]) => `${cabinsLabel([cab as never], lang)} ${fmtMiles(v.minMiles)} (${v.count})`).join(' · ')}`);
  if (sum.byProgram.length) lines.push(`- ${L(lang, 'Programs', 'Programas')}: ${sum.byProgram.slice(0, 5).map((p) => `${programName(p.source)} ${fmtMiles(p.minMiles)}`).join(' · ')}${sum.byProgram.length > 5 ? ` +${sum.byProgram.length - 5}` : ''}`);
  if (sum.directCount && !c.directOnly) lines.push(`- ${L(lang, 'Nonstop options', 'Opciones directas')}: ${sum.directCount}`);
  const affordable = res.rows.filter((r) => r.affordable?.length).length;
  if (affordable) lines.push(`- 💳 ${L(lang, `${affordable} are bookable with your current balances`, `${affordable} se pueden reservar con tus saldos actuales`)}`);

  if (res.roundTrip) {
    const combo = res.roundTrip.combos[0];
    if (combo) {
      const o = res.rows.find((r) => r.key === combo.outKey), b = res.roundTrip.returnRows.find((r) => r.key === combo.retKey);
      lines.push(L(lang,
        `\n**Best round trip:** ${fmtMiles(combo.totalMiles)} total + $${Math.round(combo.totalTaxesUsd)} · ${o ? fmtDate(o.date, lang) : ''} → ${b ? fmtDate(b.date, lang) : ''} (${combo.nights} nights) · ${cabinsLabel([combo.cabin], lang)}${o && b ? ` · ${programName(o.source)}${b.source !== o.source ? ` / ${programName(b.source)}` : ''}` : ''}`,
        `\n**Mejor ida y vuelta:** ${fmtMiles(combo.totalMiles)} en total + $${Math.round(combo.totalTaxesUsd)} · ${o ? fmtDate(o.date, lang) : ''} → ${b ? fmtDate(b.date, lang) : ''} (${combo.nights} noches) · ${cabinsLabel([combo.cabin], lang)}${o && b ? ` · ${programName(o.source)}${b.source !== o.source ? ` / ${programName(b.source)}` : ''}` : ''}`));
    } else if (res.roundTrip.returnRows.length) {
      lines.push(L(lang, `\nReturn flights exist (${res.roundTrip.returnRows.length}) but none pair up within your stay length.`, `\nHay vuelos de vuelta (${res.roundTrip.returnRows.length}) pero ninguno encaja con la duración de tu estancia.`));
    } else lines.push(L(lang, '\n⚠️ No return space found in that window.', '\n⚠️ No hay plazas de vuelta en esas fechas.'));
  }
  if (res.meta.warnings.length) lines.push(`\n_${res.meta.warnings.join(' ')}_`);
  return lines.join('\n');
}

const FLIGHT_WORDS = /\b(?:flights?|fly|flying|airfare|vuelos?|volar|vuela)\b/i;

function locationOf(p: Place): string {
  if (p.kind === 'airport') return getAirport(p.key)?.city ?? p.label;
  return p.label.replace(/\s*\([^)]*\)\s*$/, '');
}

function apiErrorText(e: unknown, lang: Lang): string {
  if (e instanceof ApiError) {
    if (e.status === 429) return L(lang, 'seats.aero rate limit reached for today. Cached results still work; new searches will resume after the reset.', 'Se ha alcanzado el límite diario de seats.aero. Los resultados en caché siguen funcionando; las nuevas búsquedas volverán tras el reinicio.');
    if (e.status === 401 || e.status === 403) return L(lang, 'seats.aero rejected the API key.', 'seats.aero ha rechazado la clave de API.');
    return L(lang, `seats.aero returned an error (${e.status}): ${e.message}`, `seats.aero devolvió un error (${e.status}): ${e.message}`);
  }
  console.error('[assistant]', e);
  return L(lang, `Something went wrong: ${(e as Error).message}`, `Algo ha fallado: ${(e as Error).message}`);
}

const monthName = (m: string, lang: Lang, year = true) =>
  new Date(`${m}-01T12:00:00Z`).toLocaleDateString(lang === 'es' ? 'es-ES' : 'en-US', { month: 'long', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
const shiftMonth = (m: string, n: number) => { const d = new Date(`${m}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
const flightNo = (f: string) => f.split('+').map((x) => x.replace(/^([A-Z0-9]{2})0+(?=\d)/, '$1')).join('+');
const seatsWord = (n: number, lang: Lang) => (n === 1 ? L(lang, '1 seat', '1 plaza') : L(lang, `${n} seats`, `${n} plazas`));

function baLiveErrorText(e: BaLiveError, lang: Lang, prog: LiveProgramme = 'ba'): string {
  const mins = Math.max(1, Math.round((e.retryAfter ?? 60) / 60));
  const who = LIVE_NAME[prog], short = prog === 'ba' ? 'BA' : who;
  switch (e.code) {
    case 'not_installed': return L(lang, `Live ${who} search isn't set up on this server. Install avios-cli (\`pipx install avios-cli\`) then log in under **Settings → Avios logins**.`, `La búsqueda en vivo de ${who} no está configurada en este servidor. Instala avios-cli (\`pipx install avios-cli\`) e inicia sesión en **Ajustes → Cuentas de Avios**.`);
    case 'not_logged_in': case 'expired': case 'login_required':
      return L(lang, `The ${who} login is missing or has expired. Log in under **Settings → Avios logins** (or run \`npm run avios-login ${prog}\` on the server), then ask me again.`, `Falta la sesión de ${who} o ha caducado. Inicia sesión en **Ajustes → Cuentas de Avios** (o ejecuta \`npm run avios-login ${prog}\` en el servidor) y vuelve a preguntarme.`);
    case 'login_in_progress': return L(lang, `A ${who} login is in progress in Settings. Finish it, then ask me again.`, `Hay un inicio de sesión de ${who} en curso en Ajustes. Termínalo y vuelve a preguntarme.`);
    case 'wrong_programme': return L(lang, `avios-cli is logged in to another Avios programme. Log in to ${who} under **Settings → Avios logins**.`, `avios-cli tiene sesión en otro programa de Avios. Inicia sesión en ${who} en **Ajustes → Cuentas de Avios**.`);
    case 'busy': return L(lang, `Another live search is running. Try again in about ${e.retryAfter ?? 30} s.`, `Hay otra búsqueda en vivo en curso. Inténtalo de nuevo en unos ${e.retryAfter ?? 30} s.`);
    case 'blocked': return L(lang, `${who} is blocking live searches from this connection, so they're paused for about ${mins} min. seats.aero searches still work.`, `${who} está bloqueando las búsquedas en vivo desde esta conexión, así que se pausan unos ${mins} min. Las búsquedas en seats.aero siguen funcionando.`);
    case 'timeout': return L(lang, `${who} took too long to answer. Try again in a minute.`, `${who} tardó demasiado en responder. Inténtalo de nuevo en un minuto.`);
    case 'out_of_range': return L(lang, `${short} sells reward seats from this month to about 12 months ahead. Pick a month in that window.`, `${short} vende plazas de premio desde este mes hasta unos 12 meses vista. Elige un mes dentro de ese plazo.`);
    default: return L(lang, `The live ${who} search failed: ${e.message}`, `La búsqueda en vivo en ${who} ha fallado: ${e.message}`);
  }
}

/** Finnair can't be searched live: say why and link its own award search. */
function finnairLiveText(origin: string | undefined, destination: string | undefined, date: string | undefined, lang: Lang): string {
  const why = L(lang,
    "I can't search Finnair live here: avios-cli has no Finnair reward search, and Finnair blocked our automated requests.",
    'No puedo buscar en vivo en Finnair desde aquí: avios-cli no tiene búsqueda de premios de Finnair y Finnair bloqueó nuestras solicitudes automatizadas.');
  if (!origin || !destination) return `${why} ${L(lang, 'Tell me the route and I will give you a prefilled Finnair award search, or ask for it live on Iberia or BA.', 'Dime la ruta y te doy una búsqueda con Avios de Finnair ya rellenada, o pídemela en vivo en Iberia o BA.')}`;
  const url = finnairAwardUrl(origin, destination, date ?? new Date().toISOString().slice(0, 10));
  return `${why}\n\n${L(lang, `[Open the ${origin}–${destination} award search on finnair.com](${url}) (one way; it uses the Finnair login in your browser). BA and Iberia live searches check their own programmes' availability and prices, not Finnair Plus.`, `[Abre la búsqueda con Avios ${origin}–${destination} en finnair.com](${url}) (solo ida; usa la sesión de Finnair de tu navegador). Las búsquedas en vivo de BA e Iberia consultan las plazas y precios de sus propios programas, no los de Finnair Plus.`)}`;
}

/** The outbound month, then (for return searches) the cheapest pair per cabin and the return month. */
function describeBaLiveTrip(out: BaLiveOutcome, lang: Lang, notes: string[]): string {
  if (!out.inbound && !out.inboundError) return describeBaLive(out, lang, notes);
  const num = (n: number) => n.toLocaleString(lang === 'es' ? 'es-ES' : 'en-US');
  const parts = [describeBaLive(out, lang, [], 'out')];
  if (out.inbound) {
    const pairs = CABINS.filter((c) => out.roundTrip?.[c]).map((c) => {
      const r = out.roundTrip![c]!;
      return `- **${cabinWord(c, lang)}**: **${num(r.avios)}** Avios (${L(lang, 'out', 'ida')} ${fmtDate(r.out.date, lang)} ${flightNo(r.out.flight)}, ${L(lang, 'back', 'vuelta')} ${fmtDate(r.back.date, lang)} ${flightNo(r.back.flight)})`;
    });
    parts.push(pairs.length
      ? `${L(lang, '**Cheapest round trip** (outbound + return, chart Avios before taxes):', '**Ida y vuelta más barata** (ida + vuelta, Avios de la tabla sin tasas):')}\n${pairs.join('\n')}`
      : L(lang, 'No cabin has reward seats both ways in these months.', 'Ninguna cabina tiene plazas de premio en ambos sentidos en estos meses.'));
    parts.push(describeBaLive({ ...out.inbound, cabin: out.cabin }, lang, [], 'return'));
  } else if (out.inboundError) {
    parts.push(L(lang, `**Return** couldn't be checked: `, `**Vuelta**: no se pudo consultar: `) + baLiveErrorText(new BaLiveError(0, out.inboundError.code, out.inboundError.message, out.inboundError.retryAfter), lang, out.cal.programme));
  }
  if (notes.length) parts.push(notes.join(' '));
  const estimate = [out.widget, out.inbound?.widget].some((w) => w && CABINS.some((c) => w.best[c]?.estimate));
  parts.push(baLiveFooter(estimate, lang, out.cal.programme));
  return parts.join('\n\n');
}

function baLiveFooter(estimate: boolean, lang: Lang, prog: LiveProgramme = 'ba') {
  if (prog === 'iberia') return L(lang,
    `_Seats are live from Iberia; Avios come from Iberia's award chart (one way, per adult, before taxes; Economy is the Basic fare)${estimate ? ', and flights by other airlines are estimates from the oneworld chart' : ''}. Click a day on the card for its flights._`,
    `_Las plazas son en vivo de Iberia; los Avios salen de la tabla de Iberia (solo ida, por adulto, sin tasas; Turista es la tarifa Basic)${estimate ? ', y los vuelos de otras aerolíneas son estimados con la tabla oneworld' : ''}. Pulsa un día en la tarjeta para ver sus vuelos._`);
  return L(lang,
    `_Seats are live from BA; Avios come from the award chart (one way, per adult, before taxes)${estimate ? ', and Iberia flights are estimates' : ''}. Click a day on the card for its flights._`,
    `_Las plazas son en vivo de BA; los Avios salen de la tabla de premios (solo ida, por adulto, sin tasas)${estimate ? ', y los vuelos de Iberia son estimados' : ''}. Pulsa un día en la tarjeta para ver sus vuelos._`);
}

/** One live month. `out`/`return` are the legs of a round trip, which share a single footer. */
function describeBaLive({ widget: w, cal, cabin, date }: BaLiveLeg & { cabin: Cabin }, lang: Lang, notes: string[], leg: 'single' | 'out' | 'return' = 'single'): string {
  const isReturn = leg === 'return';
  const num = (n: number) => n.toLocaleString(lang === 'es' ? 'es-ES' : 'en-US');
  const side = (code: string, city?: string | null) => (city ? `${city} (${code})` : code);
  const route = `**${side(w.origin, w.originCity)} → ${side(w.destination, w.destinationCity)}**`;
  const month = monthName(w.month, lang);
  const prog = cal.programme ?? 'ba', who = LIVE_NAME[prog], short = prog === 'ba' ? 'BA' : who;
  const head = (isReturn ? L(lang, `**Return** · ${route}, ${month}`, `**Vuelta** · ${route}, ${month}`) : L(lang, `Live on ${who} · ${route}, ${month}`, `En vivo en ${who} · ${route}, ${month}`))
    + (cal.cached ? L(lang, ` _(search from ${Math.max(1, Math.round(cal.ageSeconds / 60))} min ago)_`, ` _(búsqueda de hace ${Math.max(1, Math.round(cal.ageSeconds / 60))} min)_`) : '');
  const cabins = CABINS.filter((c) => w.best[c]);
  if (!cabins.length) return `${head}\n\n${L(lang, `${short} shows **no reward seats** on this route this month.`, `${short} **no tiene plazas de premio** en esta ruta este mes.`)}${notes.length ? `\n\n${notes.join(' ')}` : ''}`;
  const tags = (b: { peak?: boolean; estimate?: boolean }) => `${b.peak ? L(lang, ' · peak', ' · temporada alta') : ''}${b.estimate ? L(lang, ' · estimate', ' · estimado') : ''}`;
  const lines = cabins.map((c) => {
    const b = w.best[c]!, n = w.daysWithSeats[c] ?? 0;
    const price = b.avios ? L(lang, `from **${num(b.avios)}** Avios`, `desde **${num(b.avios)}** Avios`) : L(lang, 'seats (price unknown)', 'plazas (precio desconocido)');
    return `- **${cabinWord(c, lang)}**: ${price} ${L(lang, 'on', 'el')} ${fmtDate(b.date, lang)} (${flightNo(b.flight)}, ${seatsWord(b.seats, lang)}${tags(b)}) · ${L(lang, `${n} day${n === 1 ? '' : 's'} with seats`, `${n} día${n === 1 ? '' : 's'} con plazas`)}`;
  });
  const parts = [head, lines.join('\n')];
  if (date) {
    const cab = cabinWord(cabin, lang);
    const b = w.days.find((d) => d.date === date)?.best[cabin];
    if (b) parts.push(L(lang, `On **${fmtDate(date, lang)}**: ${cab} from **${b.avios ? num(b.avios) : '?'}** Avios (${flightNo(b.flight)}, ${seatsWord(b.seats, lang)}${tags(b)}), ${w.flights!.length} flight${w.flights!.length === 1 ? '' : 's'} with reward seats that day.`, `El **${fmtDate(date, lang)}**: ${cab} desde **${b.avios ? num(b.avios) : '?'}** Avios (${flightNo(b.flight)}, ${seatsWord(b.seats, lang)}${tags(b)}), ${w.flights!.length} vuelo${w.flights!.length === 1 ? '' : 's'} con plazas ese día.`));
    else {
      const near = w.days.filter((d) => d.best[cabin]).sort((x, y) => Math.abs(daysBetween(x.date, date)) - Math.abs(daysBetween(y.date, date)))[0];
      const alt = near ? L(lang, ` Nearest: **${fmtDate(near.date, lang)}** from ${near.best[cabin]!.avios ? num(near.best[cabin]!.avios!) : '?'} Avios.`, ` Lo más cercano: **${fmtDate(near.date, lang)}** desde ${near.best[cabin]!.avios ? num(near.best[cabin]!.avios!) : '?'} Avios.`) : '';
      parts.push(L(lang, `No ${cab} reward seats on **${fmtDate(date, lang)}**.${alt}`, `No hay plazas de premio en ${cab} el **${fmtDate(date, lang)}**.${alt}`));
    }
  }
  if (notes.length) parts.push(notes.join(' '));
  if (leg === 'single') parts.push(baLiveFooter(cabins.some((c) => w.best[c]!.estimate), lang, prog));
  return parts.join('\n\n');
}

export async function runOffline(message: string, state: AgentState, emit: Emit): Promise<AgentReply> {
  const settings = getSettings();
  const parsed = parseMessage(message, { today: todayIso(), dateOrder: settings.dateOrder, preferHotel: state.lastKind === 'hotel' });
  const lang = resolveLang(message, parsed, state);
  const next: AgentState = { ...state, lang, turns: (state.turns ?? 0) + 1 };
  const widgets: Widget[] = [];
  const push = (w: Widget) => { widgets.push(w); emit({ type: 'widget', widget: w }); };
  const finish = (text: string, suggestions: string[] = []): AgentReply => {
    emit({ type: 'text', delta: text });
    if (suggestions.length) emit({ type: 'suggestions', items: suggestions });
    return { text, widgets, suggestions, state: next, engine: 'offline' };
  };
  if (parsed.banks?.length || parsed.bankTopics?.length) return finish(L(lang,
    'Bank transfer filters and partner lookups are no longer supported. Choose an airline mileage programme instead.',
    'Los filtros y consultas de socios de transferencia bancaria ya no están disponibles. Elige un programa de aerolínea.'));

  let intent = parsed.intent;
  if (intent === 'unknown' && parsed.places.length) intent = state.pending === 'origin' || !state.criteria ? 'flight' : state.lastKind === 'hotel' ? 'hotel' : 'flight';
  // After a hotel search, bare refinements ("next month", "only Hyatt", "under 20k", "3 nights") stay on hotels.
  if (state.lastKind === 'hotel' && state.hotel && (intent === 'flight' || intent === 'unknown') && !FLIGHT_WORDS.test(parsed.text)
    && !parsed.origins.length && !parsed.cabins && !parsed.roundTrip && !parsed.directOnly && !parsed.sources && !parsed.carriers
    && (parsed.dates || parsed.nights || parsed.maxMiles || parsed.anyPrice || parsed.places.length)) intent = 'hotel';

  try {
    switch (intent) {
      case 'reset':
        next.criteria = undefined; next.lastRows = undefined; next.pending = null; next.lastKind = undefined; next.hotel = undefined;
        return finish(L(lang, 'Fresh start! Where would you like to go?', '¡Empezamos de cero! ¿A dónde quieres ir?'), examples(lang).slice(0, 4).map((e) => e.text));
      case 'greeting':
        return finish(intro(lang), examples(lang).slice(0, 4).map((e) => e.text));
      case 'thanks':
        return finish(
          state.criteria ? L(lang, 'Anytime! Want me to keep an eye on this route and alert you about new space?', '¡Un placer! ¿Quieres que vigile esta ruta y te avise si aparece disponibilidad?') : L(lang, 'Anytime! ✈️', '¡Un placer! ✈️'),
          state.criteria ? [L(lang, 'Watch this route', 'Vigila esta ruta'), L(lang, 'Start over', 'Empezar de nuevo')] : [],
        );
      case 'help':
        push({ type: 'help', examples: examples(lang) });
        return finish(intro(lang), examples(lang).slice(0, 4).map((e) => e.text));
      case 'quota': {
        const w = quotaWidget();
        push(w);
        const q = w.type === 'quota' ? w.seats : null;
        const usage = quotaUsage(q);
        return finish(usage && q
          ? L(lang, `**${usage.used} of ${usage.limit}** seats.aero API calls have been used in the current quota period. This app made ${q.callsToday} calls today and served ${q.cacheHitsToday} responses from cache. Flight searches always make a fresh Partner API request and use quota.`, `Se han utilizado **${usage.used} de ${usage.limit}** llamadas a la API de seats.aero en el período actual. Esta aplicación ha hecho ${q.callsToday} llamadas hoy y ha servido ${q.cacheHitsToday} respuestas desde caché. Cada búsqueda de vuelos hace una nueva solicitud a la API Partner y consume cuota.`)
          : L(lang, 'Account-wide API usage is not yet available from seats.aero.', 'El uso de la API de toda la cuenta aún no está disponible en seats.aero.'));
      }
      case 'list_watches': {
        const watches = listWatches();
        push({ type: 'watches', watches });
        if (!watches.length) return finish(L(lang, "You're not watching anything yet. Run a search and say *\"watch this route\"*.", 'Aún no vigilas nada. Haz una búsqueda y di *"vigila esta ruta"*.'));
        return finish(L(lang, `You have **${watches.length}** watch${watches.length === 1 ? '' : 'es'}:`, `Tienes **${watches.length}** alerta${watches.length === 1 ? '' : 's'}:`) + '\n' + watches.slice(0, 10).map((w) => `- ${w.active ? '🟢' : '⏸️'} **${w.name}** · ${w.best ? `${L(lang, 'best', 'mejor')} ${fmtMiles(w.best.miles)}` : L(lang, 'no matches yet', 'sin resultados aún')}`).join('\n'));
      }
      case 'details': {
        const rows = state.lastRows ?? [];
        if (!rows.length) return finish(L(lang, "There are no results to open yet. Search for a route first.", 'Todavía no hay resultados que abrir. Primero busca una ruta.'));
        const idx = parsed.detailsIndex === -1 ? rows.length : parsed.detailsIndex ?? 1;
        const row = rows.find((r) => r.i === idx);
        if (!row) return finish(L(lang, `I only have options #1–#${rows.length} from the last search.`, `Solo tengo las opciones #1–#${rows.length} de la última búsqueda.`));
        const d = await runDetails(row, lang, emit);
        push(d.widget);
        const next = idx + 1 <= rows.length ? [L(lang, `Details for #${idx + 1}`, `Detalles del #${idx + 1}`)] : [];
        return finish(d.text, [...next, L(lang, 'Watch this route', 'Vigila esta ruta'), L(lang, 'Show calendar', 'Ver calendario')]);
      }
      case 'ba_live': {
        // Follow-ups like "check that live on BA" reuse the route of the previous search.
        const c = mergeCriteria(state.criteria, parsed, state.pending);
        const fromP = c.origins.length ? c.origins : homePlaces();
        const explicitSource = parsed.sources?.filter((s) => s !== 'british' && s !== 'iberia' && s !== 'finnair') ?? [];
        if (/\bqatar\b/i.test(message) && !explicitSource.includes('qatar')) explicitSource.push('qatar');
        if (explicitSource.length) {
          if (explicitSource.length !== 1) return finish(L(lang, 'Choose one programme for a seats.aero live search.', 'Elige un programa para la búsqueda en vivo de seats.aero.'));
          const liveStatus = await seatsLiveStatus();
          if (liveStatus.livePrograms && !liveStatus.livePrograms.includes(explicitSource[0])) {
            return finish(L(lang, `seats.aero does not currently offer live searches for ${programName(explicitSource[0])}. Cached results and airline booking links are still available.`, `seats.aero no ofrece búsquedas en vivo para ${programName(explicitSource[0])} actualmente. Los resultados en caché y los enlaces de reserva siguen disponibles.`));
          }
          const origin = fromP[0], destination = c.destinations[0];
          if (fromP.length !== 1 || c.destinations.length !== 1 || origin?.kind !== 'airport' || destination?.kind !== 'airport' || !c.dates?.exactDay) {
            return finish(L(lang, 'A seats.aero live search needs one specific origin airport, destination airport and exact date. It uses live-search quota.', 'Una búsqueda en vivo de seats.aero necesita un aeropuerto de origen, uno de destino y una fecha exacta. Consume cuota de búsquedas en vivo.'));
          }
          emit({ type: 'status', text: L(lang, 'Checking seats.aero live availability…', 'Consultando disponibilidad en vivo en seats.aero…') });
          try {
            const result = await searchSeatsLive({ origin: origin.key, destination: destination.key, date: c.dates.start, program: explicitSource[0], minSeats: c.passengers ?? 1, ...(c.directOnly ? { maxStops: 0 } : c.maxStops !== undefined ? { maxStops: c.maxStops } : {}) });
            next.criteria = c;
            const lines = result.flights.slice(0, 10).map((f) =>
              `- ${f.flights || '—'} · ${f.cabin} · ${f.departs_at} → ${f.arrives_at} (${L(lang, 'local times', 'hora local')}) · ${fmtMiles(f.miles_price)} ${L(lang, 'miles per passenger', 'millas por pasajero')} · ${f.taxes || L(lang, 'taxes unknown', 'tasas desconocidas')} · ${f.stops} ${L(lang, 'stops', 'escalas')} · ${f.duration_minutes} min · ${f.remaining_seats !== undefined ? `${f.remaining_seats} ${L(lang, 'seats', 'plazas')}` : L(lang, 'seat count unknown', 'plazas desconocidas')} · ${f.minutes_old} min ${L(lang, 'old', 'de antigüedad')}${f.mixed_cabin_pct ? ` · ${f.mixed_cabin_pct}% ${L(lang, 'lower cabin', 'cabina inferior')}` : ''}${f.warnings?.length ? ` · ${f.warnings.join('; ')}` : ''}`);
            return finish([L(lang, `**seats.aero live search: ${origin.key} → ${destination.key}, ${c.dates.start}, ${programName(explicitSource[0])}.**`, `**Búsqueda en vivo de seats.aero: ${origin.key} → ${destination.key}, ${c.dates.start}, ${programName(explicitSource[0])}.**`), result.warnings ?? '', ...lines, result.flights.length > 10 || result.truncated_by ? L(lang, 'Additional itineraries may not be shown.', 'Puede haber más itinerarios que no se muestran.') : '', !result.flights.length ? L(lang, 'No itineraries returned.', 'No se recibieron itinerarios.') : '', L(lang, 'Observations may be reused for several hours. Confirm availability and prices with the airline before booking.', 'Las observaciones pueden reutilizarse durante horas. Confirma la disponibilidad y los precios con la aerolínea antes de reservar.')].filter(Boolean).join('\n'));
          } catch (e) {
            if (e instanceof SeatsLiveError) return finish(L(lang, `seats.aero live search failed: ${e.message}`, `La búsqueda en vivo de seats.aero falló: ${e.message}`));
            throw e;
          }
        }
        if (parsed.liveProgramme === 'finnair') {
          const o = fromP[0] && baCode(fromP[0]), d = c.destinations[0] && baCode(c.destinations[0]);
          if (o && d) next.criteria = c;
          return finish(finnairLiveText(o || undefined, d || undefined, c.dates?.start, lang),
            o && d ? [L(lang, `Live Iberia seats ${o} to ${d}`, `Plazas en vivo en Iberia de ${o} a ${d}`), L(lang, `Search ${o} to ${d} on seats.aero`, `Busca ${o} a ${d} en seats.aero`)] : []);
        }
        const prog: LiveProgramme = parsed.liveProgramme ?? 'ba';
        const who = LIVE_NAME[prog], short = prog === 'ba' ? 'BA' : who;
        if (!fromP.length || !c.destinations.length) {
          return finish(prog === 'ba'
            ? L(lang, 'Which route should I check live on British Airways? For example: *"live BA seats London to Madrid in December"*.', '¿Qué ruta miro en vivo en British Airways? Por ejemplo: *"plazas en vivo en BA de Londres a Madrid en diciembre"*.')
            : L(lang, `Which route should I check live on ${who}? For example: *"live ${who} seats Madrid to New York in December"*.`, `¿Qué ruta miro en vivo en ${who}? Por ejemplo: *"plazas en vivo en ${who} de Madrid a Nueva York en diciembre"*.`));
        }
        const origin = baCode(fromP[0]), destination = baCode(c.destinations[0]);
        if (!origin || !destination) {
          const bad = placeShort(origin ? c.destinations[0] : fromP[0]);
          return finish(L(lang, `${short}'s live finder needs one airport or city on each side (like LON or MAD), not **${bad}**.`, `El buscador en vivo de ${short} necesita un aeropuerto o ciudad en cada lado (como LON o MAD), no **${bad}**.`));
        }
        next.criteria = c;
        const month = liveMonth(c.dates?.start);
        // Round trips search the way back too: in the return dates' month, else the outbound month.
        const returnMonth = c.roundTrip ? (c.returnDates ? liveMonth(c.returnDates.start) : month) : undefined;
        const notes: string[] = [];
        if (fromP.length > 1 || c.destinations.length > 1) notes.push(L(lang, `I checked ${origin}–${destination} only: ${short}'s live finder takes one route at a time.`, `Solo he mirado ${origin}–${destination}: el buscador en vivo de ${short} va de una ruta en una.`));
        if (c.dates && c.dates.end.slice(0, 7) !== month) notes.push(L(lang, `${short} shows one month per live search; use the arrows on the card for the next months.`, `${short} muestra un mes por búsqueda en vivo; usa las flechas de la tarjeta para los meses siguientes.`));
        emit({ type: 'status', text: returnMonth
          ? L(lang, `Checking ${who} live, both ways (about 1 min)…`, `Consultando ${who} en vivo, ida y vuelta (cerca de 1 min)…`)
          : L(lang, `Checking ${who} live (about 30 s)…`, `Consultando ${who} en vivo (unos 30 s)…`) });
        let out: BaLiveOutcome;
        try {
          out = await runBaLive({
            origin, destination, month, cabin: c.cabins?.[0], date: c.dates?.exactDay ? c.dates.start : undefined, programme: prog,
            ...(returnMonth ? { returnMonth: returnMonth < month ? month : returnMonth, returnDate: c.returnDates?.exactDay ? c.returnDates.start : undefined } : {}),
          });
        } catch (e) {
          if (!(e instanceof BaLiveError)) throw e;
          return finish(baLiveErrorText(e, lang, prog), [L(lang, `Search ${origin} to ${destination} on seats.aero`, `Busca ${origin} a ${destination} en seats.aero`)]);
        }
        push(out.widget);
        if (out.inbound) push(out.inbound.widget);
        const cab = cabinWord(out.cabin, lang);
        const nextM = monthName(shiftMonth(out.widget.month, 1), lang, false);
        return finish(describeBaLiveTrip(out, lang, notes), [
          L(lang, `Live ${short} seats ${origin} to ${destination} in ${nextM}`, `Plazas en vivo en ${short} de ${origin} a ${destination} en ${nextM}`),
          L(lang, `How many Avios from ${origin} to ${destination} in ${cab}?`, `¿Cuántos avios de ${origin} a ${destination} en ${cab}?`),
          L(lang, `${cab} from ${origin} to ${destination} in ${monthName(out.widget.month, lang, false)}`, `${cab} de ${origin} a ${destination} en ${monthName(out.widget.month, lang, false)}`),
        ]);
      }
      case 'avios': {
        const fromP = parsed.origins.length ? parsed.origins : homePlaces();
        if (!fromP.length || !parsed.destinations.length) {
          return finish(L(lang, 'Tell me both ends of the trip, e.g. "how many Avios London to Tokyo in business?"', 'Dime origen y destino, por ejemplo: "¿cuántos avios de Madrid a Nueva York en business?"'));
        }
        const codes = (ps: Place[]) => [...new Set(ps.flatMap((p) => p.airports.slice(0, 6)))].slice(0, 8).join(',');
        const cabin = parsed.cabins?.[0] ?? 'economy';
        const exact = parsed.dates?.exactDay ? parsed.dates.start : undefined;
        let quote;
        try {
          quote = aviosQuote({
            from: codes(fromP), to: codes(parsed.destinations), cabin, passengers: parsed.passengers, roundTrip: !!parsed.roundTrip || !!parsed.returnDates,
            date: exact, returnDate: parsed.returnDates?.exactDay ? parsed.returnDates.start : undefined, partners: false,
          });
        } catch (e) {
          return finish((e as Error).message);
        }
        quote.from.label = fromP.map((p) => p.label).join(' / ');
        quote.to.label = parsed.destinations.map((p) => p.label).join(' / ');
        push({ type: 'avios', quote });
        const opts = quote.options.filter((o) => o.oneWay[cabin] && !o.detour);
        const cab = cabinWord(cabin, lang);
        const route = `${sideLabel(fromP, lang)} → ${sideLabel(parsed.destinations, lang)}`;
        if (!opts.length) return finish(L(lang, `No Avios airline chart prices **${route}** in ${cab}.`, `Ninguna tabla de Avios tarifica **${route}** en ${cab}.`));
        const unit = quote.roundTrip ? L(lang, 'return', 'ida y vuelta') : L(lang, 'one-way', 'solo ida');
        const line = (o: (typeof opts)[number]) => {
          const t = o.total[cabin]!;
          const peak = t.peak !== undefined && t.peak !== t.off ? L(lang, ` / ${fmtMiles(t.peak)} peak`, ` / ${fmtMiles(t.peak)} en alta`) : '';
          const due = t.due !== undefined && exact ? L(lang, ` → **${fmtMiles(t.due)}** on your date`, ` → **${fmtMiles(t.due)}** en tu fecha`) : '';
          return `- **${o.shortName}** ${o.route.join('–')} (${o.band}): ${fmtMiles(t.off)}${L(lang, ' off-peak', ' en baja')}${peak}${due}${o.estimated ? L(lang, ' _(estimate)_', ' _(estimado)_') : ''}`;
        };
        const best = opts[0];
        const text = L(lang,
          `Avios needed for **${route}** in ${cab} (${unit}${quote.passengers > 1 ? `, ${quote.passengers} travellers` : ''}), ${quote.distance ? `${quote.distance.toLocaleString('en-US')} mi` : ''}:\n\n${opts.slice(0, 5).map(line).join('\n')}\n\nCheapest is **${best.shortName}**${best.nonstop ? ' nonstop' : ` via ${best.route.slice(1, -1).join(', ')}`}.`,
          `Avios para **${route}** en ${cab} (${unit}${quote.passengers > 1 ? `, ${quote.passengers} viajeros` : ''}), ${quote.distance ? `${quote.distance.toLocaleString('en-US')} mi` : ''}:\n\n${opts.slice(0, 5).map(line).join('\n')}\n\nLo más barato es **${best.shortName}**${best.nonstop ? ' directo' : ` vía ${best.route.slice(1, -1).join(', ')}`}.`);
        const dest = sideLabel(parsed.destinations, lang);
        return finish(text, [
          L(lang, `Find ${cab} seats to ${dest} with ${best.shortName} Avios`, `Busca plazas en ${cab} a ${dest} con Avios de ${best.shortName}`),
          ((other: Cabin) => L(lang, `How many Avios from ${sideLabel(fromP, lang)} to ${dest} in ${cabinWord(other, lang)}?`, `¿Cuántos avios de ${sideLabel(fromP, lang)} a ${dest} en ${cabinWord(other, lang)}?`))(cabin === 'business' ? 'economy' : 'business'),
        ]);
      }
      case 'program_info': {
        const progs = parsed.programTopics ?? [];
        const pc = programCards(progs.length ? progs : undefined);
        push({ type: 'programs', programs: pc, banks: [] });
        const lines: string[] = [];
        if (progs.length) for (const p of pc) {
          lines.push(L(lang,
            `**${p.name}** (${p.airline}${p.alliance !== 'none' ? `, ${ALLIANCE_LABEL[p.alliance as keyof typeof ALLIANCE_LABEL]}` : ''}) · valued ~${p.cpp}¢/mile${p.balance ? ` · your balance: ${fmtMiles(p.balance)}` : ''}${p.notes ? `\n  _${p.notes}_` : ''}`,
            `**${p.name}** (${p.airline}${p.alliance !== 'none' ? `, ${ALLIANCE_LABEL[p.alliance as keyof typeof ALLIANCE_LABEL]}` : ''}) · valorado en ~${p.cpp}¢/milla${p.balance ? ` · tu saldo: ${fmtMiles(p.balance)}` : ''}${p.notes ? `\n  _${p.notes}_` : ''}`));
        }
        if (!lines.length) lines.push(L(lang, `I search **${pc.length} mileage programs** on seats.aero.`, `Busco en **${pc.length} programas de millas** de seats.aero.`));
        const sugg = progs.length ? [L(lang, `Where can I fly with ${programName(progs[0])}?`, `¿A dónde puedo volar con ${programName(progs[0])}?`)] : [];
        return finish(lines.join('\n\n'), sugg);
      }
      case 'set_home': {
        const codes = [...new Set(parsed.origins.flatMap((p) => (p.airports.length <= 4 ? p.airports : p.airports.slice(0, 4))))];
        if (!codes.length) return finish(L(lang, "I couldn't find that airport.", 'No he encontrado ese aeropuerto.'));
        updateSettings({ homeAirports: codes });
        const label = sideLabel(parsed.origins, lang);
        if (state.pending === 'origin' && state.criteria) {
          next.pending = null;
          return await flightTurn({ ...state.criteria, origins: parsed.origins }, lang, next, push, finish, emit, parsed, L(lang, `Saved **${label}** as your home. `, `He guardado **${label}** como tu origen habitual. `));
        }
        return finish(L(lang, `Got it, I'll search from **${label}** (${codes.join(', ')}) when you don't say otherwise.`, `Entendido, buscaré desde **${label}** (${codes.join(', ')}) cuando no indiques otro origen.`), [L(lang, 'Where can I go in business next month?', '¿A dónde puedo ir en business el mes que viene?')]);
      }
      case 'hotel': {
        const prevH = state.lastKind === 'hotel' ? state.hotel : undefined;
        const place = parsed.destinations[0] ?? parsed.places[0]?.place ?? prevH?.place ?? state.criteria?.destinations[0];
        if (!place) return finish(L(lang, 'Which city should I search hotels in?', '¿En qué ciudad busco hoteles?'), ['Tokyo', 'Paris', 'New York']);
        const dates = parsed.dates ?? prevH?.dates ?? state.criteria?.dates;
        const brands = parsed.hotelBrands ?? prevH?.brands;
        const nights = parsed.nights?.min ?? prevH?.nights;
        const maxPoints = parsed.anyPrice ? undefined : parsed.maxMiles ?? prevH?.maxPoints;
        const location = locationOf(place);
        const h = await runHotelSearch({
          location, startDate: dates?.start, endDate: dates?.exactDay ? undefined : dates?.end, nights, sources: brands, maxPoints,
        }, lang, emit);
        push(h.widget);
        next.lastKind = 'hotel';
        next.hotel = { place, dates, brands, nights, maxPoints };
        const best = h.widget.results[0];
        const text = h.count
          ? L(lang,
            `Found **${h.count}** hotels with award nights in **${location}** (${describeRange(h.widget.dateRange[0], h.widget.dateRange[1], lang)}).${best ? ` Lowest: **${best.hotel.name}** from **${fmtMiles(best.standardPoints || best.suitePoints)}** ${programName(best.hotel.source)} points${best.standardDate ? ` on ${fmtDate(best.standardDate, lang)}` : ''}.` : ''}`,
            `He encontrado **${h.count}** hoteles con noches canjeables en **${location}** (${describeRange(h.widget.dateRange[0], h.widget.dateRange[1], lang)}).${best ? ` El más barato: **${best.hotel.name}** desde **${fmtMiles(best.standardPoints || best.suitePoints)}** puntos ${programName(best.hotel.source)}${best.standardDate ? ` el ${fmtDate(best.standardDate, lang)}` : ''}.` : ''}`)
          : L(lang, `No award hotel availability found in **${location}** for those dates.`, `No hay disponibilidad de hoteles con puntos en **${location}** para esas fechas.`);
        const chips = [L(lang, `Flights to ${location}`, `Vuelos a ${location}`)];
        if (!brands?.length) chips.push(L(lang, 'Only Hyatt', 'Solo Hyatt'), L(lang, 'Only Marriott', 'Solo Marriott'));
        chips.push(L(lang, 'Next month', 'El mes que viene'));
        return finish(text, chips);
      }
      case 'watch': {
        const hasRoute = parsed.origins.length || parsed.destinations.length || parsed.places.length;
        if (!hasRoute && !state.criteria) return finish(L(lang, 'What route should I watch? E.g. *"watch business from JFK to Tokyo in March"*.', '¿Qué ruta vigilo? Por ejemplo: *"vigila business de Madrid a Tokio en marzo"*.'));
        const c = hasRoute || parsed.cabins || parsed.maxMiles || parsed.dates ? mergeCriteria(state.criteria, parsed, state.pending) : state.criteria!;
        emit({ type: 'status', text: L(lang, 'Creating watch…', 'Creando alerta…') });
        const r = await createFlightWatch(c, { intervalMinutes: settings.defaultWatchIntervalMinutes });
        if (r.prepared.missing) {
          next.criteria = c; next.pending = r.prepared.missing;
          return finish(r.prepared.missing === 'origin' ? L(lang, 'Where should the watched route start?', '¿Desde dónde empieza la ruta a vigilar?') : L(lang, 'Where should the watched route go?', '¿A dónde va la ruta a vigilar?'));
        }
        next.criteria = c;
        push({ type: 'watch', watch: r.watch });
        const hours = Math.round(r.watch.intervalMinutes / 60);
        return finish(L(lang,
          `🔔 Watching **${describeSpec(r.watch.spec)}**. I'll re-check every ${hours}h and notify you when new space appears or prices drop.${r.error ? ` (First check failed: ${r.error})` : r.initialMatches ? `${r.initialMatches === 1 ? ' Right now there is **1** match' : ` Right now there are **${r.initialMatches}** matches`}${r.watch.best ? `, best **${fmtMiles(r.watch.best.miles)}**${r.watch.best.date ? ` on ${fmtDate(r.watch.best.date, lang)}` : ''}` : ''}.` : ' Nothing matches yet.'}`,
          `🔔 Vigilando **${describeSpec(r.watch.spec)}**. Lo revisaré cada ${hours}h y te avisaré cuando aparezcan plazas nuevas o bajen los precios.${r.error ? ` (La primera comprobación falló: ${r.error})` : r.initialMatches ? ` Ahora mismo hay **${r.initialMatches}** resultado${r.initialMatches === 1 ? '' : 's'}${r.watch.best ? `, el mejor **${fmtMiles(r.watch.best.miles)}**${r.watch.best.date ? ` el ${fmtDate(r.watch.best.date, lang)}` : ''}` : ''}.` : ' De momento no hay nada.'}`),
          [L(lang, 'Show my alerts', 'Ver mis alertas')]);
      }
      case 'flight':
      case 'explore': {
        // "Flights there" right after a hotel search: fly in around check-in and back around check-out.
        const stay = state.lastKind === 'hotel' ? state.hotel?.dates : undefined;
        if (stay && !parsed.dates && intent === 'flight') {
          parsed.dates = { start: stay.start, end: stay.start, text: stay.text, exactDay: true };
          if (stay.end > stay.start && parsed.roundTrip !== false && !parsed.oneWay) {
            parsed.roundTrip = true;
            parsed.returnDates = { start: stay.end, end: stay.end, text: stay.text, exactDay: true };
          }
          if (!parsed.destinations.length && !parsed.anywhere) parsed.destinations = [state.hotel!.place];
        }
        const c = mergeCriteria(state.criteria, parsed, state.pending);
        next.pending = null;
        return await flightTurn(c, lang, next, push, finish, emit, parsed);
      }
      default: {
        if (state.criteria && parsed.unknownWords.length === 0) return finish(L(lang, 'Could you rephrase that? You can change dates, cabin, airports or filters.', '¿Puedes reformularlo? Puedes cambiar fechas, cabina, aeropuertos o filtros.'), flightSuggestionsFallback(lang));
        const words = parsed.unknownWords.slice(0, 4);
        return finish(
          L(lang,
            `Sorry, I didn't catch that${words.length ? ` (I don't know *${words.join('*, *')}*)` : ''}. Try something like *"business from Chicago to Rome in May"*, or say **help** for more examples.`,
            `Perdona, no lo he entendido${words.length ? ` (no reconozco *${words.join('*, *')}*)` : ''}. Prueba algo como *"business de Madrid a Roma en mayo"*, o escribe **ayuda** para ver ejemplos.`),
          examples(lang).slice(0, 3).map((e) => e.text));
      }
    }
  } catch (e) {
    const text = apiErrorText(e, lang);
    emit({ type: 'error', message: text });
    return { text, widgets, suggestions: [], state: next, engine: 'offline', error: text };
  }
}

function flightSuggestionsFallback(lang: Lang): string[] {
  return [L(lang, 'Business only', 'Solo business'), L(lang, 'Next month', 'El mes que viene'), L(lang, 'Start over', 'Empezar de nuevo')];
}

async function flightTurn(
  c: Criteria, lang: Lang, next: AgentState, push: (w: Widget) => void, finish: (text: string, s?: string[]) => AgentReply, emit: Emit, parsed: ParsedQuery, prefix = '',
): Promise<AgentReply> {
  next.criteria = c;
  const out = await runFlightSearch(c, lang, emit, parsed.view);
  if (out.prepared.missing) {
    next.pending = out.prepared.missing;
    if (out.prepared.missing === 'origin') {
      const dest = c.destinations.length ? ` ${L(lang, 'to', 'a')} **${sideLabel(c.destinations, lang)}**` : '';
      return finish(prefix + L(lang,
        `Where are you flying from${dest}? You can name a city, airport or region, or set a home airport (e.g. *"my home airport is JFK"*).`,
        `¿Desde dónde vuelas${dest}? Dime una ciudad, aeropuerto o región, o guarda tu aeropuerto habitual (p. ej. *"mi aeropuerto es MAD"*).`),
        lang === 'es' ? ['Desde Madrid', 'Desde Barcelona', 'Desde Nueva York', 'Desde Londres'] : ['From New York', 'From Los Angeles', 'From London', 'From San Francisco']);
    }
    return finish(prefix + L(lang, 'Where would you like to go?', '¿A dónde quieres ir?'), lang === 'es' ? ['A Tokio', 'A Nueva York', 'A cualquier sitio'] : ['To Tokyo', 'To London', 'Anywhere']);
  }
  push({ type: 'criteria', chips: criteriaChips(c, lang) });
  for (const w of out.widgets) push(w);
  next.lastRows = out.compact;
  next.lastKind = out.widgets.some((w) => w.type === 'destinations') ? 'explore' : 'flight';
  return finish(prefix + describeFlights(out, c, lang), flightSuggestions(c, out, lang));
}

export { placeShort };
