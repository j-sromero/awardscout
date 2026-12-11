import { kvGet, kvSet } from './db.ts';
import { BANKS, PROGRAMS, type Cabin } from './reference/programs.ts';

export type LlmProvider = 'none' | 'anthropic' | 'openai';

export interface Settings {
  llm: { provider: LlmProvider; baseUrl: string; model: string; apiKey: string; temperature: number };
  engine: 'auto' | 'offline' | 'llm';
  homeAirports: string[];
  valuations: Record<string, number>;
  defaultCabins: Cabin[];
  defaultPassengers: number;
  dateOrder: 'DMY' | 'MDY';
  language: 'auto' | 'en' | 'es';
  cacheTtlMinutes: number;
  maxPagesPerSearch: number;
  defaultWindowDays: number;
  watchQuotaReserve: number;
  defaultWatchIntervalMinutes: number;
  balances: Record<string, number>;
  /** Avios accounts in a household: both figures as fetched. `balances` holds the household total, which searches use. */
  householdBalances?: Record<string, { personal: number; household: number }>;
  walletPrograms?: string[];
  theme: 'dark' | 'light';
}

export const DEFAULT_SETTINGS: Settings = {
  llm: { provider: 'none', baseUrl: '', model: '', apiKey: '', temperature: 0.3 },
  engine: 'auto',
  homeAirports: [],
  valuations: Object.fromEntries(PROGRAMS.map((p) => [p.code, p.cpp])),
  defaultCabins: [],
  defaultPassengers: 1,
  dateOrder: 'DMY',
  language: 'auto',
  cacheTtlMinutes: 30,
  maxPagesPerSearch: 3,
  defaultWindowDays: 180,
  watchQuotaReserve: 150,
  defaultWatchIntervalMinutes: 360,
  balances: {},
  theme: 'dark',
};

export const LLM_DEFAULTS: Record<Exclude<LlmProvider, 'none'>, { baseUrl: string; model: string }> = {
  anthropic: { baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-4-5' },
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini' },
};

function envLlm(): Settings['llm'] | null {
  if (process.env.ANTHROPIC_API_KEY) {
    return { provider: 'anthropic', apiKey: process.env.ANTHROPIC_API_KEY, baseUrl: process.env.ANTHROPIC_BASE_URL || LLM_DEFAULTS.anthropic.baseUrl, model: process.env.LLM_MODEL || LLM_DEFAULTS.anthropic.model, temperature: 0.3 };
  }
  if (process.env.OPENAI_API_KEY || process.env.OPENAI_BASE_URL) {
    return { provider: 'openai', apiKey: process.env.OPENAI_API_KEY || '', baseUrl: process.env.OPENAI_BASE_URL || LLM_DEFAULTS.openai.baseUrl, model: process.env.LLM_MODEL || LLM_DEFAULTS.openai.model, temperature: 0.3 };
  }
  return null;
}

export function getSettings(): Settings {
  const stored = kvGet<Partial<Settings>>('settings', {});
  const s: Settings = { ...DEFAULT_SETTINGS, ...stored, llm: { ...DEFAULT_SETTINGS.llm, ...(stored.llm ?? {}) }, valuations: { ...DEFAULT_SETTINGS.valuations, ...(stored.valuations ?? {}) } };
  s.walletPrograms ??= PROGRAMS.filter((p) => (s.balances[p.code] ?? 0) > 0).map((p) => p.code);
  // A balance saved some other way (e.g. PUT /api/settings) supersedes its household breakdown.
  if (s.householdBalances) {
    s.householdBalances = Object.fromEntries(Object.entries(s.householdBalances)
      .filter(([code, h]) => !!h && s.balances[code] === h.household));
  }
  if (s.llm.provider === 'none') {
    const env = envLlm();
    if (env) s.llm = env;
  }
  return s;
}

/** `balances` are personal balances; `households` adds an account's household total where it has one. */
export type WalletChange = { add: string } | { remove: string } | { balances: Record<string, number>; households?: Record<string, number> };

export function updateWallet(change: WalletChange): Settings {
  const current = getSettings();
  const selected = new Set(current.walletPrograms);
  const balances = { ...current.balances };
  const householdBalances = { ...current.householdBalances };
  const validProgram = (code: string) => PROGRAMS.some((p) => p.code === code);
  const validBalance = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  const invalid = (message: string): never => { throw Object.assign(new Error(message), { status: 400, code: 'invalid_wallet_update' }); };
  if ('add' in change) {
    if (!validProgram(change.add)) invalid('Unknown mileage programme.');
    selected.add(change.add);
  } else if ('remove' in change) {
    if (!validProgram(change.remove)) invalid('Unknown mileage programme.');
    selected.delete(change.remove);
    delete balances[change.remove];
    delete householdBalances[change.remove];
  } else {
    const households = change.households ?? {};
    for (const [code, household] of Object.entries(households)) {
      if (!Object.hasOwn(change.balances, code)) invalid('Household balance has no matching personal balance.');
      if (!validBalance(household)) invalid('Invalid household balance.');
    }
    for (const [code, balance] of Object.entries(change.balances)) {
      if (!validProgram(code) || !selected.has(code)) invalid('Balance programme is not in the wallet.');
      if (!validBalance(balance)) invalid('Invalid programme balance.');
      const household = Object.hasOwn(households, code) ? households[code] : 0;
      balances[code] = household > 0 ? household : balance;
      if (household > 0) householdBalances[code] = { personal: balance, household };
      else delete householdBalances[code];
    }
  }
  return updateSettings({ walletPrograms: [...selected], balances, householdBalances });
}

export function llmConfigured(s = getSettings()): boolean {
  if (s.llm.provider === 'none') return false;
  if (s.llm.provider === 'anthropic') return !!s.llm.apiKey;
  return !!(s.llm.apiKey || (s.llm.baseUrl && !s.llm.baseUrl.includes('api.openai.com')));
}

export function publicSettings(s = getSettings()) {
  const key = s.llm.apiKey;
  return { ...s, llm: { ...s.llm, apiKey: key ? `${key.slice(0, 6)}…${key.slice(-4)}` : '', hasKey: !!key }, llmReady: llmConfigured(s) };
}

export function updateSettings(patch: Partial<Settings> & { llm?: Partial<Settings['llm']> }): Settings {
  const current = kvGet<Partial<Settings>>('settings', {});
  const next: Partial<Settings> = { ...current, ...patch } as Partial<Settings>;
  if (patch.llm) {
    const llm = { ...DEFAULT_SETTINGS.llm, ...(current.llm ?? {}), ...patch.llm };
    // A masked key coming back from the UI means "unchanged".
    if (patch.llm.apiKey !== undefined && patch.llm.apiKey.includes('…')) llm.apiKey = current.llm?.apiKey ?? '';
    next.llm = llm;
  }
  if (patch.valuations) next.valuations = { ...(current.valuations ?? {}), ...patch.valuations };
  if (patch.balances) {
    next.balances = { ...patch.balances };
    for (const bank of BANKS) {
      if (current.balances && Object.hasOwn(current.balances, bank.code)) next.balances[bank.code] = current.balances[bank.code];
    }
  }
  if (patch.homeAirports) next.homeAirports = patch.homeAirports.map((c) => c.toUpperCase()).filter((c) => /^[A-Z]{3,4}$/.test(c));
  kvSet('settings', next);
  return getSettings();
}
