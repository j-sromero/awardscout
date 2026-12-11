import { randomUUID } from 'node:crypto';
import { FX_TO_USD } from './reference/exchangeRates.ts';
export { FX_TO_USD } from './reference/exchangeRates.ts';

export const pad = (n: number) => String(n).padStart(2, '0');

export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseIso(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(s: string, days: number): string {
  const d = parseIso(s);
  d.setDate(d.getDate() + days);
  return isoDate(d);
}

export function daysBetween(a: string, b: string): number {
  return Math.round((parseIso(b).getTime() - parseIso(a).getTime()) / 86_400_000);
}

export function todayIso(now = new Date()): string {
  return isoDate(now);
}

export function weekday(s: string): number {
  return parseIso(s).getDay();
}

export function fmtDate(s: string, lang: 'en' | 'es' = 'en'): string {
  return parseIso(s).toLocaleDateString(lang === 'es' ? 'es-ES' : 'en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

export function fmtNum(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

export function fmtMiles(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}k`;
  return String(n);
}

// Rough FX to USD so taxes in other currencies can be compared. Shown as approximate in the UI.

export function toUsd(amount: number, currency: string | undefined): number {
  return amount * (FX_TO_USD[(currency || 'USD').toUpperCase()] ?? 1);
}

export const uid = () => randomUUID().replace(/-/g, '').slice(0, 16);

export function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
