import type { Cabin } from './programs.ts';

export type Season = 'off' | 'peak';
export type AviosAirline = 'british' | 'iberia' | 'qatar' | 'finnair' | 'aerlingus' | 'loganair';

/** One-way price for a cabin; `peak` is omitted when the chart has no peak pricing. */
export interface CabinPrice { off: number; peak?: number }

export interface AviosBand {
  /** Human label shown in tables ("Band 3", "Zone 2"…). */
  label: string;
  /** Inclusive lower and upper distance bounds in miles; `max: null` means "and above". */
  min: number;
  max: number | null;
  prices: Partial<Record<Cabin, CabinPrice>>;
  /** Extrapolated rather than observed/published. */
  estimated?: boolean;
  /** Prices of the chart's second fare family (`AviosChart.altFare`, e.g. Iberia Comfort) for the same seat. */
  alt?: Partial<Record<Cabin, CabinPrice>>;
  /** Avios to upgrade a paid ticket on one flight, keyed by target cabin then by the cabin booked. */
  upgrades?: Partial<Record<Cabin, Partial<Record<Cabin, CabinPrice>>>>;
}

export interface FixedRoute { label: string; prices: Partial<Record<Cabin, CabinPrice>> }

export interface AviosChart {
  id: string;
  /** Program whose Avios are spent (also the seats.aero source key where one exists). */
  program: AviosAirline;
  /** seats.aero source this chart prices, when the program is searchable there. */
  source?: string;
  name: string;
  shortName: string;
  /** Operating carriers this chart applies to (partner charts list `partner: true`). */
  carriers: string[];
  partner?: boolean;
  /** Airports a nonstop sector must touch, and the hub used for connections. */
  hubs: string[];
  connectVia: string[];
  /**
   * sector  – every flight is priced on its own distance and the sectors are added up (BA, Iberia).
   * journey – the band comes from the total flown distance of the whole one-way trip (Qatar, Finnair…).
   * flat    – a single price regardless of distance (Loganair).
   */
  basis: 'sector' | 'journey' | 'flat';
  cabins: Cabin[];
  bands: AviosBand[];
  /** Airport → band label, for destinations priced in a different band than their distance (zone exceptions). */
  overrides?: Record<string, string>;
  /** Nonstop routes with their own price, keyed by the two airport codes sorted alphabetically ("BCN-MAD"). */
  routes?: Record<string, FixedRoute>;
  /** Second fare family priced in `AviosBand.alt`; `base` names the fare in `prices` (Iberia: Basic vs Comfort). */
  altFare?: { label: string; base: string };
  /** Calendar id in PEAK_CALENDARS; charts with peak prices but no calendar infer the season from the price. */
  calendar?: string;
  /** Connecting domestic flight priced at zero when paired with a long-haul sector. */
  freeConnection?: { countries: string[]; minLongHaulMiles: number };
  /** Price of a sector touching one of these airports (e.g. London City) can differ; documented in notes only. */
  notes: string[];
  currency: string;
  website?: string;
  /** Short codes used for the chart's own carrier on the results table. */
  color: string;
}

export interface PeakCalendar {
  id: string;
  name: string;
  /** Inclusive date span covered by the published calendar; outside of it the season is unknown. */
  covers: [string, string];
  /** Inclusive peak ranges (YYYY-MM-DD). */
  peak: [string, string][];
  source?: string;
}

export function bandFor(chart: AviosChart, miles: number): AviosBand | undefined {
  if (chart.basis === 'flat') return chart.bands[0];
  return chart.bands.find((b) => miles >= b.min && (b.max === null || miles <= b.max));
}

export function seasonOn(cal: PeakCalendar | undefined, date: string | undefined): Season | null {
  if (!cal || !date || date < cal.covers[0] || date > cal.covers[1]) return null;
  return cal.peak.some(([a, b]) => date >= a && date <= b) ? 'peak' : 'off';
}
