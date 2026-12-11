import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { chat, getConversation } from '../server/ai/agent.ts';
import { updateSettings } from '../server/settings.ts';
import { cacheClear } from '../server/db.ts';
import type { AgentEvent } from '../server/ai/types.ts';
import { mockFetch, seatsRoute, sse, type FetchCall } from './helpers.ts';

const searchArgs = { origins: ['MAD'], destinations: ['Tokyo'], start_date: '2027-03-01', end_date: '2027-03-31', cabins: ['business'] };

function anthropicTurn(kind: 'tool' | 'text', payload: unknown) {
  const blocks = kind === 'tool'
    ? [
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Let me search that.' } },
      { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'search_flights', input: {} } },
      { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: JSON.stringify(payload).slice(0, 20) } },
      { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: JSON.stringify(payload).slice(20) } },
    ]
    : [
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: String(payload) } },
    ];
  return sse([
    { type: 'message_start', message: { usage: { input_tokens: 10 } } },
    ...blocks,
    { type: 'message_delta', delta: { stop_reason: kind === 'tool' ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 5 } },
    { type: 'message_stop' },
  ], 'anthropic');
}

beforeEach(() => cacheClear());

test('LLM agent (Anthropic): streams text, calls tools, persists the conversation', async () => {
  updateSettings({ engine: 'auto', llm: { provider: 'anthropic', apiKey: 'sk-ant-test', baseUrl: 'https://api.anthropic.test', model: 'claude-test', temperature: 0.3 } });
  let llmCalls = 0;
  const calls: FetchCall[] = mockFetch(seatsRoute(), (url) => {
    if (url.hostname !== 'api.anthropic.test') return undefined;
    llmCalls++;
    return llmCalls === 1 ? anthropicTurn('tool', searchArgs) : anthropicTurn('text', 'The cheapest is **#1**: Iberia nonstop for 70.5k.');
  });
  const events: AgentEvent[] = [];
  const { conversationId, reply } = await chat({ message: 'cheapest business Madrid to Tokyo in March?' }, (e) => events.push(e));

  assert.equal(reply.engine, 'llm');
  assert.equal(llmCalls, 2);
  assert.match(reply.text, /Let me search that\.\n\nThe cheapest is \*\*#1\*\*/);
  assert.ok(reply.widgets.some((w) => w.type === 'flights'));
  assert.ok(events.some((e) => e.type === 'tool' && e.name === 'search_flights'));
  assert.ok(events.some((e) => e.type === 'done'));

  const first = calls.find((c) => c.url.startsWith('https://api.anthropic.test'))!;
  assert.equal((first.init!.headers as Record<string, string>)['x-api-key'], 'sk-ant-test');
  assert.ok(first.body.tools.some((t: { name: string }) => t.name === 'search_flights'));
  const second = calls.filter((c) => c.url.startsWith('https://api.anthropic.test'))[1];
  const toolResult = second.body.messages.at(-1).content[0];
  assert.equal(toolResult.type, 'tool_result');
  assert.equal(toolResult.tool_use_id, 'toolu_1');
  assert.match(toolResult.content, /70500/);

  const conv = getConversation(conversationId)!;
  assert.equal(conv.messages.length, 2);
  assert.equal(conv.messages[1].role, 'assistant');
  assert.ok(conv.messages[1].widgets?.length);

  // Second turn reuses the stored transcript, including the tool exchange.
  llmCalls = 1;
  await chat({ conversationId, message: 'thanks' }, () => {});
  const third = calls.filter((c) => c.url.startsWith('https://api.anthropic.test')).at(-1)!;
  const roles = third.body.messages.map((m: { role: string }) => m.role);
  assert.deepEqual(roles, ['user', 'assistant', 'user', 'assistant', 'user']);
});

test('LLM agent (OpenAI-compatible): accumulates streamed tool-call deltas', async () => {
  updateSettings({ engine: 'auto', llm: { provider: 'openai', apiKey: 'sk-test', baseUrl: 'https://llm.local/v1', model: 'local-model', temperature: 0.3 } });
  let n = 0;
  mockFetch(seatsRoute(), (url) => {
    if (url.hostname !== 'llm.local') return undefined;
    n++;
    const args = JSON.stringify(searchArgs);
    return n === 1
      ? sse([
        { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'search_flights', arguments: args.slice(0, 15) } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(15) } }] } }] },
        { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
        '[DONE]',
      ], 'openai')
      : sse([{ choices: [{ delta: { content: 'Found it: 70.5k with Iberia.' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }, '[DONE]'], 'openai');
  });
  const { reply } = await chat({ message: 'business MAD to TYO march' }, () => {});
  assert.equal(n, 2);
  assert.equal(reply.engine, 'llm');
  assert.match(reply.text, /70\.5k with Iberia/);
  assert.ok(reply.widgets.some((w) => w.type === 'flights'));
});

test('LLM agent: falls back to the offline engine when the provider fails', async () => {
  updateSettings({ engine: 'auto', llm: { provider: 'anthropic', apiKey: 'sk-ant-test', baseUrl: 'https://api.anthropic.test', model: 'claude-test', temperature: 0.3 } });
  mockFetch(seatsRoute(), (url) => (url.hostname === 'api.anthropic.test' ? new Response('{"error":{"message":"overloaded"}}', { status: 529 }) : undefined));
  const { reply } = await chat({ message: 'business from Madrid to Tokyo in March' }, () => {});
  assert.ok(reply.widgets.some((w) => w.type === 'flights'), 'offline engine still searched');
  assert.match(reply.text, /LLM error/);
  assert.ok(reply.error);
});

test('engine preference: offline forces the built-in engine even with an LLM configured', async () => {
  updateSettings({ llm: { provider: 'anthropic', apiKey: 'sk-ant-test', baseUrl: 'https://api.anthropic.test', model: 'claude-test', temperature: 0.3 } });
  const calls = mockFetch(seatsRoute());
  const { reply } = await chat({ message: 'hola', engine: 'offline' }, () => {});
  assert.equal(reply.engine, 'offline');
  assert.equal(calls.length, 0);
});

test('testLlm refuses hosted providers without a key and makes no request', async () => {
  const { testLlm } = await import('../server/ai/providers.ts');
  const calls = mockFetch();
  const a = await testLlm({ provider: 'anthropic', apiKey: '', baseUrl: 'https://api.anthropic.com', model: 'm', temperature: 0.3 } as never);
  assert.equal(a.ok, false);
  assert.equal(a.code, 'no_key');
  const o = await testLlm({ provider: 'openai', apiKey: '', baseUrl: 'https://api.openai.com/v1', model: 'm', temperature: 0.3 } as never);
  assert.equal(o.code, 'no_key');
  assert.equal(calls.length, 0);
});
