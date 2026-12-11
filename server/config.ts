import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const envFile = resolve(root, '.env');
if (process.env.DB_PATH !== ':memory:' && existsSync(envFile)) process.loadEnvFile(envFile);

export const config = {
  seatsApiKey: process.env.SEATS_AERO_API_KEY?.trim() || '',
  seatsBase: process.env.SEATS_AERO_BASE || 'https://seats.aero/partnerapi',
  roomsBase: process.env.ROOMS_AERO_BASE || 'https://rooms.aero/partnerapi',
  port: Number(process.env.PORT || 8787),
  // Bound to localhost by default so the API key proxy is not exposed to the network.
  host: process.env.HOST || '127.0.0.1',
  dbPath: process.env.DB_PATH || resolve(root, 'data/app.db'),
  webDist: resolve(root, 'web/dist'),
  root,
};
