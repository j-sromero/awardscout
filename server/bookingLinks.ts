import type { Cabin } from './reference/programs.ts';

/** Shared by the assistant and UI; opens a one-way award search in the user's browser. */
export function finnairAwardUrl(origin: string, destination: string, date: string): string {
  const json = { flights: [{ origin, destination, departureDate: date }], cabin: 'MIXED', adults: 1, c15s: 0, children: 0, infants: 0, isAward: true };
  return `https://www.finnair.com/gb-en/booking/flight-selection?json=${encodeURIComponent(JSON.stringify(json))}`;
}

function awardLeg(origin: string, destination: string, date: string) {
  const from = origin.trim().toUpperCase(), to = destination.trim().toUpperCase();
  const parsedDate = new Date(`${date}T00:00:00Z`);
  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to) || from === to ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== date) return undefined;
  const [year, month, day] = date.split('-');
  return { from, to, year, month, day };
}

export function isValidAwardLeg(origin: string, destination: string, date: string): boolean {
  return awardLeg(origin, destination, date) !== undefined;
}

/** Opens BA's reward booking form for one selected leg and one adult. */
export function britishAirwaysAwardUrl(origin: string, destination: string, date: string): string | undefined {
  const leg = awardLeg(origin, destination, date);
  if (!leg) return undefined;
  const { from, to, year, month, day } = leg;
  const url = new URL('https://www.britishairways.com/travel/redeem/execclub/_gf/es_es');
  url.search = new URLSearchParams({
    eId: '100002', pageid: 'PLANREDEMPTIONJOURNEY', tab_selected: 'redeem', redemption_type: 'STD_RED',
    departurePoint: from, destinationPoint: to, departInputDate: `${day}/${month}/${year.slice(-2)}`,
    oneWay: 'true', NumberOfAdults: '1', aviosapp: 'true', CabinCode: 'M',
  }).toString();
  return url.toString();
}

/** Opens Iberia's award booking search for one selected leg and one adult. */
export function iberiaAwardUrl(origin: string, destination: string, date: string): string | undefined {
  const leg = awardLeg(origin, destination, date);
  if (!leg) return undefined;
  const { from, to, year, month, day } = leg;
  const url = new URL('https://www.iberia.com/flights/');
  url.search = new URLSearchParams({
    market: 'US', language: 'en', appliesOMB: 'false', splitEndCity: 'false', initializedOMB: 'true', flexible: 'false',
    TRIP_TYPE: '1', BEGIN_CITY_01: from, END_CITY_01: to, BEGIN_DAY_01: day, BEGIN_MONTH_01: `${year}${month}`, BEGIN_YEAR_01: year,
    END_DAY_01: '', END_MONTH_01: '', END_YEAR_01: '', FARE_TYPE: 'R', quadrigam: 'IBUPTS',
    ADT: '1', CHD: '0', INF: '0', residentCode: '', familianumerosa: '', pagoAvios: 'true',
  }).toString();
  url.hash = '!/availability';
  return url.toString();
}

type BookingLink = { label: string; link: string; primary?: boolean };
type BookingContext = { origin: string; destination: string; date: string; source: string; cabin?: Cabin; minSeats?: number };

export function qatarAwardUrl(origin: string, destination: string, date: string, cabin?: Cabin, adults = 1): string | undefined {
  const from = origin.trim().toUpperCase(), to = destination.trim().toUpperCase();
  const parsedDate = new Date(`${date}T00:00:00Z`);
  const classes: Partial<Record<Cabin, string>> = { economy: 'E', business: 'B', first: 'F' };
  const bookingClass = cabin ? classes[cabin] : 'E';
  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to) || from === to ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== date || !bookingClass ||
      !Number.isInteger(adults) || adults < 1 || adults > 9) return undefined;
  const url = new URL('https://www.qatarairways.com/app/booking/flight-selection');
  url.search = new URLSearchParams({
    widget: 'QR', searchType: 'F', addTaxToFare: 'Y', minPurTime: '0', selLang: 'en',
    tripType: 'O', fromStation: from, toStation: to, departing: date, bookingClass,
    adults: String(adults), children: '0', infants: '0', ofw: '0', teenager: '0',
    flexibleDate: 'off', qmilesFlow: 'true', allowRedemption: 'Y',
  }).toString();
  return url.toString();
}

export function bookingLinksForFlight(links: BookingLink[], row?: BookingContext): BookingLink[] {
  if (row?.source !== 'qatar') return links;
  const qatarUrl = qatarAwardUrl(row.origin, row.destination, row.date, row.cabin, row.minSeats);
  if (!qatarUrl) return links;
  return links.map((link) => {
    if (!URL.canParse(link.link)) return link;
    const url = new URL(link.link);
    return url.protocol === 'https:' && (url.hostname === 'qatarairways.com' || url.hostname.endsWith('.qatarairways.com'))
      ? { ...link, link: qatarUrl }
      : link;
  });
}
