// avios-cli logins for the Avios programmes (server/ba/bridge.py): status, a login window on this desktop,
// importing an existing session from a browser profile, and logout. Live reward search uses the BA and Iberia logins.
import { randomUUID } from 'node:crypto';
import {
  BaLiveError, HTTP_STATUS, LIVE_NAME, baSearchesPending, callBaBridge, invalidateBaStatus, isLiveProgramme, setBaLoginActive,
} from './baLive.ts';

export const PROGRAMMES = ['ba', 'iberia', 'aerlingus', 'finnair'] as const;
export type Programme = (typeof PROGRAMMES)[number];
export const BROWSERS = ['chrome', 'chromium', 'brave', 'edge', 'firefox', 'safari'] as const;

export const AVIOS_LOGIN = {
  /** BA waits up to 5 min for the avios.com sign-in and 5 more for the reward-finder one. */
  windowTimeoutMs: 11 * 60_000,
  importTimeoutMs: 90_000,
  profilesCacheMs: 60_000,
};

export interface AviosAccount {
  programme: Programme; name: string; loggedIn: boolean; liveSearch: boolean; sessionExpires?: string | null; expired?: boolean;
}
export interface AviosAccounts { installed: boolean; version?: string; canOpenWindow: boolean; accounts: AviosAccount[]; login?: LoginJob; error?: { code: string; message: string } }
export interface LoginJob {
  id: string; programme: Programme; method: 'window' | 'browser'; browser?: string; profile?: string;
  state: 'running' | 'done' | 'failed' | 'cancelled'; startedAt: string; finishedAt?: string;
  account?: AviosAccount; saved?: string; verified?: boolean; warning?: string; error?: { code: string; message: string };
}
export interface BrowserProfiles { browsers: { id: string; name: string; profiles: { id: string; name: string }[] }[] }
export interface LoginRequest { programme?: string; method?: string; browser?: string; profile?: string }
export type BalanceProgramme = 'ba' | 'iberia' | 'finnair';

let job: LoginJob | undefined;
let controller: AbortController | undefined;
let profilesCache: { at: number; data: BrowserProfiles } | undefined;

/** Tests: forget the current job and caches (call after swapping the bridge runner). */
export function resetAviosAccounts() { controller?.abort(); job = undefined; controller = undefined; profilesCache = undefined; }

const fail = (code: string, message: string) => new BaLiveError(HTTP_STATUS[code] ?? 502, code, message);
const isProgramme = (p: string): p is Programme => (PROGRAMMES as readonly string[]).includes(p);

export interface AviosBalance { programme: BalanceProgramme; balance: number; household?: number }

export async function aviosBalance(programme: string): Promise<AviosBalance> {
  const p = programme.toLowerCase();
  if (p !== 'ba' && p !== 'iberia' && p !== 'finnair') throw fail('invalid', 'programme must be ba, iberia or finnair');
  if (job?.state === 'running' && job.programme === p) throw fail('login_in_progress', 'That programme is logging in right now.');
  const reply = await callBaBridge(['balance', p], { timeoutMs: 45_000 });
  if (!reply.ok) throw fail(reply.error.code, reply.error.message);
  const validBalance = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  const household = reply.household ?? undefined;
  if (reply.programme !== p || !validBalance(reply.balance) || (household !== undefined && !validBalance(household))) {
    throw fail('protocol', 'The Avios account returned an invalid balance.');
  }
  // avios.com reports household 0 (or nothing) for accounts outside a household.
  return { programme: p, balance: reply.balance, ...(household ? { household } : {}) };
}

export async function aviosAccounts(): Promise<AviosAccounts> {
  const reply = await callBaBridge(['accounts'], { timeoutMs: 20_000 });
  const login = job ? { ...job } : undefined;
  if (!reply.ok) {
    return { installed: reply.error.code !== 'not_installed', canOpenWindow: false, accounts: [], error: reply.error, ...(login ? { login } : {}) };
  }
  return {
    installed: true, version: reply.version as string, canOpenWindow: !!reply.canOpenWindow,
    accounts: reply.accounts as AviosAccount[], ...(login ? { login } : {}),
  };
}

export async function browserProfiles(): Promise<BrowserProfiles> {
  if (profilesCache && Date.now() - profilesCache.at < AVIOS_LOGIN.profilesCacheMs) return profilesCache.data;
  const reply = await callBaBridge(['profiles'], { timeoutMs: 20_000 });
  if (!reply.ok) throw fail(reply.error.code, reply.error.message);
  const data = { browsers: reply.browsers as BrowserProfiles['browsers'] };
  profilesCache = { at: Date.now(), data };
  return data;
}

export const loginJob = (): LoginJob | null => (job ? { ...job } : null);

/** Start a login in the background; poll {@link loginJob} for the outcome. One login runs at a time. */
export function startLogin(req: LoginRequest): LoginJob {
  const programme = String(req.programme ?? '').toLowerCase();
  const method = req.method === 'browser' ? 'browser' : req.method === 'window' || req.method === undefined ? 'window' : null;
  if (!isProgramme(programme)) throw fail('invalid', `programme must be one of ${PROGRAMMES.join(', ')}`);
  if (!method) throw fail('invalid', 'method must be "window" or "browser"');
  const browser = String(req.browser ?? 'chrome').toLowerCase();
  const profile = req.profile ? String(req.profile) : undefined;
  if (method === 'browser') {
    if (programme === 'finnair') throw fail('invalid', 'Finnair signs in with an OAuth token, not browser cookies. Use the login window instead.');
    if (!(BROWSERS as readonly string[]).includes(browser)) throw fail('invalid', `browser must be one of ${BROWSERS.join(', ')}`);
    if (profile !== undefined && !/^[\w .()-]{1,64}$/.test(profile)) throw fail('invalid', 'invalid browser profile name');
  }
  if (job?.state === 'running') throw fail('login_in_progress', `A ${job.programme} login is already in progress.`);
  const live = isLiveProgramme(programme) ? programme : null;
  if (live && baSearchesPending(live)) throw fail('busy', `A live ${LIVE_NAME[live]} search is running. Log in once it finishes.`);

  const current: LoginJob = {
    id: randomUUID(), programme, method, ...(method === 'browser' ? { browser, ...(profile ? { profile } : {}) } : {}),
    state: 'running', startedAt: new Date().toISOString(),
  };
  const ctrl = new AbortController();
  job = current; controller = ctrl;
  if (live) setBaLoginActive(true, live);
  const args = method === 'window' ? ['login', programme] : ['import', programme, browser, ...(profile ? [profile] : [])];
  const timeoutMs = method === 'window' ? AVIOS_LOGIN.windowTimeoutMs : AVIOS_LOGIN.importTimeoutMs;

  void callBaBridge(args, { timeoutMs, signal: ctrl.signal })
    .catch((e: Error) => ({ ok: false as const, error: { code: 'error', message: e.message } }))
    .then((reply) => {
      if (job !== current) return;
      const finished = { finishedAt: new Date().toISOString() };
      if (reply.ok) {
        const { ok: _ok, saved, verified, warning, ...account } = reply;
        job = {
          ...current, ...finished, state: 'done', account: account as unknown as AviosAccount,
          ...(typeof saved === 'string' ? { saved } : {}), ...(typeof verified === 'boolean' ? { verified } : {}),
          ...(typeof warning === 'string' ? { warning } : {}),
        };
      } else if (reply.error.code === 'cancelled' || ctrl.signal.aborted) {
        job = { ...current, ...finished, state: 'cancelled' };
      } else {
        job = { ...current, ...finished, state: 'failed', error: reply.error };
      }
    })
    .finally(() => {
      if (live) { setBaLoginActive(false, live); invalidateBaStatus(); }
      if (controller === ctrl) controller = undefined;
    });
  return { ...current };
}

/** Stop the running login: closes its window, nothing is saved. */
export function cancelLogin(): LoginJob | null {
  if (job?.state === 'running') controller?.abort();
  return loginJob();
}

export async function logout(programme: string): Promise<AviosAccount & { removed: boolean }> {
  const p = programme.toLowerCase();
  if (!isProgramme(p)) throw fail('invalid', `programme must be one of ${PROGRAMMES.join(', ')}`);
  if (job?.state === 'running' && job.programme === p) throw fail('login_in_progress', 'That programme is logging in right now. Cancel the login first.');
  const reply = await callBaBridge(['logout', p], { timeoutMs: 20_000 });
  if (isLiveProgramme(p)) invalidateBaStatus();
  if (!reply.ok) throw fail(reply.error.code, reply.error.message);
  const { ok: _ok, ...rest } = reply;
  return rest as unknown as AviosAccount & { removed: boolean };
}
