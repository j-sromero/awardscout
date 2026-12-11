import type { Cabin } from './programs.ts';

export const QATAR_FEE_SOURCE = 'https://www.awardsplanner.com/qatar-award-fee-checker';
export const QATAR_FEE_YEAR = 2027;
export interface QatarFeeEstimate {
  routing: string; cabin: Exclude<Cabin, 'premium'>; amount: number; currency: 'USD';
  source: string; travelYear: number; retrievedAt: string;
}
export interface QatarFeesResult { origin: string; destination: string; fees: QatarFeeEstimate[] }
