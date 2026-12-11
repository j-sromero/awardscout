export interface SeatsLiveFlight {
  origin: string; destination: string; cabin: string; departs_at: string; arrives_at: string;
  stops: number; flights: string; miles_price: number; mileage_program: string;
  operating_carriers: string[]; duration_minutes: number; minutes_old: number;
  taxes?: string; remaining_seats?: number; mixed_cabin_pct?: number; warnings?: string[];
  base_miles_price?: number; discount_label?: string; discount_key?: string;
}

export interface SeatsLiveResult {
  origin: string; destination: string; date: string; program: string; live: boolean;
  trip_count: number; flights: SeatsLiveFlight[]; warnings?: string; truncated_by?: number; min_seats?: number;
}

export interface SeatsLiveSearchRequest {
  origin: string; destination: string; date: string; program: string;
  minSeats?: number; maxStops?: number; minCabinPct?: number;
  force?: boolean;
}
