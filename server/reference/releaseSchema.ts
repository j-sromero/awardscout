export interface CarrierRelease {
  carrier: string;
  name: string;
  daysOut: number;
  latestDate: string;
}

export function parseReleaseRows(value: unknown): CarrierRelease[] {
  if (!value || typeof value !== 'object' || !('rows' in value) || !Array.isArray(value.rows)) {
    throw new Error('Invalid release response: expected rows array.');
  }
  const seen = new Set<string>();
  return value.rows.map((row: unknown) => {
    if (!row || typeof row !== 'object' || !('carrier_iata' in row) || typeof row.carrier_iata !== 'string'
      || !/^[A-Z0-9]{2}$/.test(row.carrier_iata) || !('carrier_name' in row) || typeof row.carrier_name !== 'string'
      || !row.carrier_name.trim() || !('days_out' in row) || typeof row.days_out !== 'number'
      || !Number.isInteger(row.days_out) || row.days_out < 0 || row.days_out > 730
      || !('latest_date' in row) || typeof row.latest_date !== 'string'
      || !/^\d{4}-\d{2}-\d{2}$/.test(row.latest_date)
      || !Number.isFinite(Date.parse(row.latest_date))
      || new Date(row.latest_date).toISOString().slice(0, 10) !== row.latest_date) {
      throw new Error('Invalid carrier release row.');
    }
    if (seen.has(row.carrier_iata)) throw new Error(`Duplicate release carrier: ${row.carrier_iata}`);
    seen.add(row.carrier_iata);
    return { carrier: row.carrier_iata, name: row.carrier_name.trim(), daysOut: row.days_out, latestDate: row.latest_date };
  });
}
