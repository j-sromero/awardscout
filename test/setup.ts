// Preloaded by `npm test` (node --import): isolate tests from the real database, LLM keys and network.
process.env.DB_PATH = ':memory:';
process.env.SEATS_AERO_API_KEY = 'test-seats-key-not-a-real-credential';
process.env.TZ = 'UTC';
for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'LLM_MODEL']) delete process.env[k];
// Never drive the real British Airways site from tests.
process.env.AVIOS_PYTHON = '/nonexistent/avios-cli/python';
process.env.CASH_FLIGHTS_PYTHON = '/nonexistent/cash-flights/python';
process.env.QATAR_FEES_PYTHON = '/nonexistent/qatar-fees/python';
for (const key of ['ALERT_EMAIL_ENABLED', 'GMAIL_USER', 'GMAIL_APP_PASSWORD', 'ALERT_EMAIL_TO']) delete process.env[key];

globalThis.fetch = (async (input: string | URL | Request) => {
  throw new Error(`Unmocked network call in tests: ${String(input instanceof Request ? input.url : input)}`);
}) as typeof fetch;
