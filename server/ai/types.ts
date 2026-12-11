import type { QuoteResult } from '../avios.ts';
import type { Place } from '../airports.ts';
import type { FlightQuery, FlightRow, FlightSummary, RoundTripResult, HotelResult, TripSummary, SortKey } from '../search.ts';
import type { Cabin } from '../reference/programs.ts';
import type { QuotaState } from '../seatsClient.ts';
import type { Watch } from '../watcher.ts';
import type { BaBest, LiveProgramme } from '../baLive.ts';

export type Lang = 'en' | 'es';

/** Everything the assistant remembers about the current search, merged across turns. */
export interface Criteria {
  origins: Place[];
  destinations: Place[];
  anywhere?: boolean;
  theme?: string;
  dates?: { start: string; end: string; text?: string; exactDay?: boolean };
  returnDates?: { start: string; end: string; text?: string; exactDay?: boolean };
  roundTrip?: boolean;
  nights?: { min: number; max: number };
  weekdays?: number[];
  cabins?: Cabin[];
  passengers?: number;
  maxMiles?: number;
  maxTaxes?: number;
  directOnly?: boolean;
  maxStops?: number;
  maxDurationHours?: number;
  departAfter?: number;
  departBefore?: number;
  aircraft?: string[];
  sources?: string[];
  banks?: string[];
  carriers?: string[];
  alliance?: string;
  sort?: SortKey;
  hotelBrands?: string[];
}

export interface CompactRow { i: number; key: string; availabilityId: string; cabin: Cabin; origin: string; destination: string; date: string; source: string; miles: number; taxesUsd: number; leg?: 'out' | 'ret'; minSeats?: number }

export interface AgentState {
  lang?: Lang;
  criteria?: Criteria;
  lastKind?: 'flight' | 'explore' | 'hotel';
  lastRows?: CompactRow[];
  pending?: 'origin' | 'destination' | null;
  turns?: number;
  hotel?: { place: Place; dates?: Criteria['dates']; brands?: string[]; nights?: number; maxPoints?: number };
}

export interface FlightsWidget {
  type: 'flights';
  title: string;
  subtitle?: string;
  query: FlightQuery;
  rows: FlightRow[];
  total: number;
  summary: FlightSummary;
  highlightDate?: string;
  roundTrip?: RoundTripResult;
  dateRange: [string, string];
  view?: 'list' | 'calendar' | 'map' | 'programs';
  warnings: string[];
  meta: { calls: number; cached: number; tookMs: number; staleResults?: number };
}

export interface ExploreWidget {
  type: 'destinations';
  title: string;
  subtitle?: string;
  origin: string[];
  items: { code: string; city: string; country: string; lat: number; lon: number; minMiles: number; cabin: Cabin; date: string; source: string; count: number; key: string; taxesUsd: number; deal?: string }[];
  rows: FlightRow[];
  query: FlightQuery;
  warnings: string[];
}

export interface HotelsWidget {
  type: 'hotels';
  title: string;
  subtitle?: string;
  results: HotelResult[];
  location: string;
  dateRange: [string, string];
  nights?: number;
}

export interface DetailsWidget {
  type: 'details';
  title: string;
  row?: CompactRow;
  trips: TripSummary[];
  bookingLinks: { label: string; link: string; primary?: boolean }[];
  availabilityId: string;
}

export interface ProgramCard {
  code: string; name: string; airline: string; alliance: string; currency: string; cpp: number; transfers: { code: string; name: string }[];
  website: string; notes?: string; seatCount: boolean; cabins: Cabin[]; balance?: number;
}
export interface BankCard { code: string; name: string; programs: { code: string; name: string; cpp: number; ratio?: string }[]; otherPartners?: string[]; balance?: number }

export interface BaLiveFlight {
  flights: string[]; route: string[]; depart: string; arrive: string; duration: number; direct: boolean; operators: string[];
  cabins: Partial<Record<Cabin, { seats: number; avios?: number; peak?: boolean; estimate?: boolean; voucherOnly?: boolean }>>;
}

/** A live BA or Iberia month kept small for conversation storage; the dialog re-reads the full month from the server cache. */
export interface BaLiveWidget {
  type: 'ba_live';
  /** Whose finder; missing on cards saved before Iberia live search (British Airways). */
  programme?: LiveProgramme;
  origin: string; destination: string; originCity?: string | null; destinationCity?: string | null;
  month: string; cabin: Cabin; date?: string; fetchedAt: string;
  best: Partial<Record<Cabin, BaBest>>; daysWithSeats: Partial<Record<Cabin, number>>;
  /** Only days with at least one bookable seat. */
  days: { date: string; best: Partial<Record<Cabin, BaBest>> }[];
  /** Flights on `date`, when a day was asked for. */
  flights?: BaLiveFlight[];
  /** Outbound card of a return search: the return month and the cheapest pair per cabin. */
  returnMonth?: string; returnDate?: string;
  roundTrip?: Partial<Record<Cabin, { avios: number; out: string; back: string }>>;
  /** Return card of a return search (origin/destination are the way back). */
  leg?: 'return'; outboundMonth?: string; outboundDate?: string;
}

export type Widget =
  | FlightsWidget
  | ExploreWidget
  | HotelsWidget
  | DetailsWidget
  | { type: 'programs'; programs: ProgramCard[]; banks: BankCard[] }
  | { type: 'watch'; watch: Watch }
  | { type: 'watches'; watches: Watch[] }
  | { type: 'quota'; seats: QuotaState; rooms: QuotaState; cache: { entries: number; bytes: number } }
  | { type: 'help'; examples: { label: string; text: string }[] }
  | { type: 'criteria'; chips: string[] }
  | { type: 'avios'; quote: QuoteResult }
  | BaLiveWidget;

export type AgentEvent =
  | { type: 'status'; text: string }
  | { type: 'text'; delta: string }
  | { type: 'widget'; widget: Widget }
  | { type: 'tool'; name: string; args: unknown; ok?: boolean }
  | { type: 'suggestions'; items: string[] }
  | { type: 'error'; message: string }
  | { type: 'done'; engine: 'offline' | 'llm'; state: AgentState };

export interface AgentReply {
  text: string;
  widgets: Widget[];
  suggestions: string[];
  state: AgentState;
  engine: 'offline' | 'llm';
  error?: string;
}

export type Emit = (ev: AgentEvent) => void;
