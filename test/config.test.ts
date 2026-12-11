import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from '../server/config.ts';
import { apiRequest, ApiError, getQuota } from '../server/seatsClient.ts';

function isolatedConfig(contents?: string, overrides: NodeJS.ProcessEnv = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'awardscout-config-'));
  try {
    mkdirSync(join(dir, 'server'));
    const file = join(dir, 'server/config.ts');
    copyFileSync(new URL('../server/config.ts', import.meta.url), file);
    if (contents !== undefined) writeFileSync(join(dir, '.env'), contents, { mode: 0o600 });
    const env = { ...process.env };
    for (const key of ['DB_PATH', 'SEATS_AERO_API_KEY', 'PORT', 'HOST', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY']) delete env[key];
    const result = execFileSync(process.execPath, ['--input-type=module', '--eval',
      `import { config } from ${JSON.stringify(pathToFileURL(file).href)};
       console.log(JSON.stringify({ key: config.seatsApiKey, port: config.port, host: config.host, llmKey: process.env.OPENAI_API_KEY }));`,
    ], { env: { ...env, ...overrides }, encoding: 'utf8' });
    return JSON.parse(result) as { key: string; port: number; host: string; llmKey?: string };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('clean installs do not contain a default API key', () => {
  assert.deepEqual(isolatedConfig(), { key: '', port: 8787, host: '127.0.0.1' });
});

test('local config loads server credentials and trims the Seats.aero key', () => {
  assert.deepEqual(isolatedConfig('SEATS_AERO_API_KEY=" local-test-key "\nPORT=9123\nOPENAI_API_KEY=local-llm-test-key\n'),
    { key: 'local-test-key', port: 9123, host: '127.0.0.1', llmKey: 'local-llm-test-key' });
});

test('environment variables override local config, including an explicitly empty key', () => {
  const file = 'SEATS_AERO_API_KEY=local-test-key\nPORT=9123\n';
  assert.equal(isolatedConfig(file, { SEATS_AERO_API_KEY: 'environment-test-key', PORT: '9234' }).key, 'environment-test-key');
  assert.equal(isolatedConfig(file, { PORT: '9234' }).port, 9234);
  assert.equal(isolatedConfig(file, { SEATS_AERO_API_KEY: '' }).key, '');
});

test('in-memory tests never load private local configuration', () => {
  assert.deepEqual(isolatedConfig('SEATS_AERO_API_KEY=local-test-key\nOPENAI_API_KEY=local-llm-test-key\nPORT=9123\n',
    { DB_PATH: ':memory:' }), { key: '', port: 8787, host: '127.0.0.1' });
});

test('missing Partner API credentials fail explicitly without network calls or quota usage', async () => {
  const previousKey = config.seatsApiKey;
  const previousFetch = globalThis.fetch;
  const callsBefore = getQuota().callsToday;
  let requests = 0;
  config.seatsApiKey = '';
  globalThis.fetch = async () => { requests++; throw new Error('Unexpected request'); };
  try {
    for (const service of ['seats', 'rooms'] as const) {
      await assert.rejects(apiRequest(service, '/search'), (error: unknown) =>
        error instanceof ApiError && error.status === 503 && error.code === 'api_key_not_configured' &&
        error.message.includes('SEATS_AERO_API_KEY'));
    }
    assert.equal(requests, 0);
    assert.equal(getQuota().callsToday, callsBefore);
  } finally {
    config.seatsApiKey = previousKey;
    globalThis.fetch = previousFetch;
  }
});
