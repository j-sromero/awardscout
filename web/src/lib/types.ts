// Shared contracts come straight from the server so the UI can never drift from the API.
export type {
  Widget, AgentEvent, AgentState, Criteria, CompactRow, FlightsWidget, ExploreWidget, HotelsWidget, DetailsWidget, ProgramCard, BankCard, BaLiveWidget, BaLiveFlight,
} from '../../../server/ai/types.ts';
export type {
  FlightRow, FlightSummary, FlightQuery, FlightSearchResult, RoundTripResult, RoundTripCombo, TripSummary, TripSegment, HotelResult, HotelInfo,
  HotelQuery, ExploreQuery, SortKey,
} from '../../../server/search.ts';
export type { Watch, WatchSpec, WatchMatch, Notification } from '../../../server/watcher.ts';
export type { QuotaState } from '../../../server/seatsClient.ts';
export type { Place } from '../../../server/airports.ts';
export type { Program, Bank, Cabin } from '../../../server/reference/programs.ts';
export type { DisplayMessage, Conversation } from '../../../server/ai/agent.ts';
export type { Settings } from '../../../server/settings.ts';
export type { QuoteResult, QuoteOption, NearbyTip, RowChart, AviosMapResult, MapPlace, MapOption, MapChart, MapMode } from '../../../server/avios.ts';
export type { AviosChart, AviosBand, PeakCalendar, Season, CabinPrice } from '../../../server/reference/avios-types.ts';
export type { BaCalendar, BaDay, BaJourney, BaSegment, BaBest, BaStatus, BaTrip, BaLegError, LivePrice, LiveLogin, LiveProgramme } from '../../../server/baLive.ts';
export type { SeatsLiveStatus } from '../../../server/seatsLive.ts';
export type { AviosAccount, AviosAccounts, BrowserProfiles, LoginJob } from '../../../server/aviosAccounts.ts';

export interface AviosChartsResponse {
  charts: import('../../../server/reference/avios-types.ts').AviosChart[];
  calendars: import('../../../server/reference/avios-types.ts').PeakCalendar[];
  networks: Record<string, Record<string, number>>;
  asOf: string;
}

import type { Program, Bank, Cabin } from '../../../server/reference/programs.ts';
import type { QuotaState } from '../../../server/seatsClient.ts';
import type { Settings } from '../../../server/settings.ts';
import type { FlightRow, ExploreQuery, FlightSummary } from '../../../server/search.ts';

export interface Meta {
  name: string; version: string; today: string; llmReady: boolean; engine: 'offline' | 'llm';
  programs: Program[]; banks: Bank[]; cabins: { code: Cabin; label: string }[]; seatsRegions: string[];
  regions: { key: string; name: string; count: number }[]; themes: { key: string; en: string; es: string }[];
  airlines: { code: string; name: string; alliance: string }[];
  quota: { seats: QuotaState; rooms: QuotaState }; unread: number;
}

export type PublicSettings = Omit<Settings, 'llm'> & { llm: Settings['llm'] & { hasKey: boolean }; llmReady: boolean };

export interface TripDetailsResponse {
  availabilityId: string; trips: import('../../../server/search.ts').TripSummary[];
  bookingLinks: { label: string; link: string; primary?: boolean }[]; carriers: Record<string, string>; cached: boolean;
}

export interface ExploreResult {
  query: ExploreQuery;
  resolved: { startDate: string; endDate: string; originRegion?: string; destinationRegion?: string };
  routes: { origin: string; destination: string; cabin: Cabin; count: number; best: FlightRow; dates: string[] }[];
  rows: FlightRow[]; totalRows: number; summary: FlightSummary;
  meta: { calls: number; cached: number; hasMore: boolean; tookMs: number; warnings: string[]; staleResults: number; next?: { cursor?: number; skip: number } };
}

export interface ConversationSummary { id: string; title: string; updatedAt: number; createdAt: number; count: number }
export interface HistoryItem { id: number; createdAt: number; kind: string; label: string; query: any; count: number; best: any }
export interface Favorite { id: string; createdAt: number; kind: string; data: any; note: string | null }
export interface RouteHistory {
  origin: string; destination: string; cabin?: Cabin;
  byObserved: { t: number; cabin: Cabin; source: string; miles: number; n: number }[];
  byDate: { date: string; cabin: Cabin; source: string; miles: number }[];
  stats: { cabin: Cabin; source: string; min: number; avg: number; n: number }[];
}
