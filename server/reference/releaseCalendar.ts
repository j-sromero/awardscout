export function horizonDate(today: string, daysOut: number): string {
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + daysOut);
  return date.toISOString().slice(0, 10);
}

export function releaseMonth(today: string, offset = 0): Date {
  const center = new Date(`${horizonDate(today, 330)}T00:00:00Z`);
  return new Date(Date.UTC(center.getUTCFullYear(), center.getUTCMonth() - 1 + offset, 1));
}

export function monthCells(month: Date): (string | null)[] {
  const year = month.getUTCFullYear(), index = month.getUTCMonth();
  const start = (month.getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(year, index + 1, 0)).getUTCDate();
  return Array.from({ length: 42 }, (_, day) => day < start || day >= start + length
    ? null : new Date(Date.UTC(year, index, day - start + 1)).toISOString().slice(0, 10));
}
import type { CarrierRelease } from './releaseSchema.ts';

export function combinedReleases(programs: Record<string, CarrierRelease[]>): CarrierRelease[] {
  const carriers = new Map<string, CarrierRelease>();
  for (const rows of Object.values(programs)) {
    for (const row of rows) {
      const previous = carriers.get(row.carrier);
      if (!previous || row.daysOut > previous.daysOut
        || (row.daysOut === previous.daysOut && row.latestDate > previous.latestDate)) {
        carriers.set(row.carrier, { ...row });
      }
    }
  }
  return [...carriers.values()].sort((a, b) => b.daysOut - a.daysOut || a.name.localeCompare(b.name));
}
