import type { Settings } from '../settings.ts';
import { LLM_DEFAULTS } from '../settings.ts';

/** Provider-neutral transcript, persisted per conversation. */
export type LlmMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[] }
  | { role: 'tool'; toolCallId: string; name: string; content: string };

export interface ToolCall { id: string; name: string; args: Record<string, unknown> }
export interface ToolDef { name: string; description: string; parameters: Record<string, unknown> }

export interface ChatRequest {
  system: string;
  messages: LlmMessage[];
  tools: ToolDef[];
  onText?: (delta: string) => void;
  signal?: AbortSignal;
  maxTokens?: number;
}
export interface ChatResponse { text: string; toolCalls: ToolCall[]; stopReason: string; usage?: { input?: number; output?: number } }

export class LlmError extends Error {
  status: number;
  constructor(message: string, status = 500) { super(message); this.status = status; }
}

async function* sseEvents(res: Response): AsyncGenerator<{ event?: string; data: string }> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let m: RegExpExecArray | null;
    while ((m = /\r?\n\r?\n/.exec(buf))) {
      const block = buf.slice(0, m.index);
      buf = buf.slice(m.index + m[0].length);
      let event: string | undefined;
      const data: string[] = [];
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (data.length) yield { event, data: data.join('\n') };
    }
  }
  if (buf.trim().startsWith('data:')) yield { data: buf.trim().slice(5).trim() };
}

async function errorText(res: Response): Promise<string> {
  const body = await res.text().catch(() => '');
  try {
    const j = JSON.parse(body);
    return j.error?.message ?? j.message ?? body.slice(0, 300);
  } catch {
    return body.slice(0, 300) || res.statusText;
  }
}

function safeJson(s: string): Record<string, unknown> {
  if (!s.trim()) return {};
  try { return JSON.parse(s); } catch { return { _raw: s }; }
}

// ---------------------------------------------------------------- Anthropic

async function anthropicChat(cfg: Settings['llm'], req: ChatRequest): Promise<ChatResponse> {
  const messages: { role: 'user' | 'assistant'; content: unknown[] }[] = [];
  for (const m of req.messages) {
    if (m.role === 'user') messages.push({ role: 'user', content: [{ type: 'text', text: m.content || ' ' }] });
    else if (m.role === 'assistant') {
      const content: unknown[] = [];
      if (m.content) content.push({ type: 'text', text: m.content });
      for (const t of m.toolCalls ?? []) content.push({ type: 'tool_use', id: t.id, name: t.name, input: t.args });
      if (!content.length) content.push({ type: 'text', text: '…' });
      messages.push({ role: 'assistant', content });
    } else {
      const block = { type: 'tool_result', tool_use_id: m.toolCallId, content: m.content };
      const last = messages[messages.length - 1];
      if (last?.role === 'user' && (last.content as { type: string }[]).every((b) => b.type === 'tool_result')) last.content.push(block);
      else messages.push({ role: 'user', content: [block] });
    }
  }
  const base = (cfg.baseUrl || LLM_DEFAULTS.anthropic.baseUrl).replace(/\/+$/, '').replace(/\/v1$/, '');
  const res = await fetch(`${base}/v1/messages`, {
    method: 'POST',
    signal: req.signal,
    headers: { 'content-type': 'application/json', 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: cfg.model || LLM_DEFAULTS.anthropic.model,
      max_tokens: req.maxTokens ?? 2048,
      temperature: cfg.temperature,
      system: req.system,
      messages,
      tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
      stream: true,
    }),
  });
  if (!res.ok) throw new LlmError(`Anthropic: ${await errorText(res)}`, res.status);

  let text = '', stopReason = 'end_turn';
  const blocks = new Map<number, { type: string; id?: string; name?: string; json: string }>();
  const usage: ChatResponse['usage'] = {};
  for await (const ev of sseEvents(res)) {
    const d = safeJson(ev.data) as Record<string, any>;
    switch (d.type) {
      case 'message_start': usage.input = d.message?.usage?.input_tokens; break;
      case 'content_block_start':
        blocks.set(d.index, { type: d.content_block.type, id: d.content_block.id, name: d.content_block.name, json: '' });
        break;
      case 'content_block_delta':
        if (d.delta.type === 'text_delta') { text += d.delta.text; req.onText?.(d.delta.text); }
        else if (d.delta.type === 'input_json_delta') { const b = blocks.get(d.index); if (b) b.json += d.delta.partial_json; }
        break;
      case 'message_delta':
        if (d.delta?.stop_reason) stopReason = d.delta.stop_reason;
        if (d.usage?.output_tokens) usage.output = d.usage.output_tokens;
        break;
      case 'error': throw new LlmError(`Anthropic: ${d.error?.message ?? 'stream error'}`, 502);
    }
  }
  const toolCalls = [...blocks.values()].filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id!, name: b.name!, args: safeJson(b.json) }));
  return { text, toolCalls, stopReason, usage };
}

// ---------------------------------------------------------------- OpenAI-compatible

async function openaiChat(cfg: Settings['llm'], req: ChatRequest, withTemperature = true): Promise<ChatResponse> {
  const messages: unknown[] = [{ role: 'system', content: req.system }];
  for (const m of req.messages) {
    if (m.role === 'user') messages.push({ role: 'user', content: m.content });
    else if (m.role === 'assistant') {
      messages.push({
        role: 'assistant', content: m.content || null,
        ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((t) => ({ id: t.id, type: 'function', function: { name: t.name, arguments: JSON.stringify(t.args) } })) } : {}),
      });
    } else messages.push({ role: 'tool', tool_call_id: m.toolCallId, content: m.content });
  }
  const base = (cfg.baseUrl || LLM_DEFAULTS.openai.baseUrl).replace(/\/+$/, '');
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
  const body: Record<string, unknown> = {
    model: cfg.model || LLM_DEFAULTS.openai.model,
    messages,
    tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })),
    stream: true,
  };
  if (withTemperature) body.temperature = cfg.temperature;
  const res = await fetch(`${base}/chat/completions`, { method: 'POST', signal: req.signal, headers, body: JSON.stringify(body) });
  if (!res.ok) {
    const msg = await errorText(res);
    // Some reasoning models reject a custom temperature; retry once without it.
    if (withTemperature && res.status === 400 && /temperature/i.test(msg)) return openaiChat(cfg, req, false);
    throw new LlmError(`LLM: ${msg}`, res.status);
  }
  let text = '', stopReason = 'stop';
  const calls = new Map<number, { id: string; name: string; args: string }>();
  for await (const ev of sseEvents(res)) {
    if (ev.data === '[DONE]') break;
    const d = safeJson(ev.data) as Record<string, any>;
    if (d.error) throw new LlmError(`LLM: ${d.error.message ?? 'stream error'}`, 502);
    const choice = d.choices?.[0];
    if (!choice) continue;
    const delta = choice.delta ?? {};
    if (typeof delta.content === 'string' && delta.content) { text += delta.content; req.onText?.(delta.content); }
    for (const tc of delta.tool_calls ?? []) {
      const i = tc.index ?? 0;
      const cur = calls.get(i) ?? { id: '', name: '', args: '' };
      if (tc.id) cur.id = tc.id;
      if (tc.function?.name) cur.name += tc.function.name;
      if (tc.function?.arguments) cur.args += tc.function.arguments;
      calls.set(i, cur);
    }
    if (choice.finish_reason) stopReason = choice.finish_reason;
  }
  const toolCalls = [...calls.values()].filter((c) => c.name).map((c, i) => ({ id: c.id || `call_${Date.now()}_${i}`, name: c.name, args: safeJson(c.args) }));
  return { text, toolCalls, stopReason };
}

export function chatCompletion(cfg: Settings['llm'], req: ChatRequest): Promise<ChatResponse> {
  if (cfg.provider === 'anthropic') return anthropicChat(cfg, req);
  if (cfg.provider === 'openai') return openaiChat(cfg, req);
  throw new LlmError('No LLM provider configured', 400);
}

/** Minimal round-trip used by the Settings "Test connection" button. */
export async function testLlm(cfg: Settings['llm']): Promise<{ ok: boolean; model: string; reply?: string; error?: string; code?: string; ms: number }> {
  const t0 = Date.now();
  // Local OpenAI-compatible servers (Ollama, LM Studio…) often need no key; hosted APIs always do.
  if (!cfg.apiKey && (cfg.provider === 'anthropic' || /(^|\.)api\.openai\.com/.test(new URL(cfg.baseUrl || 'https://api.openai.com').hostname))) {
    return { ok: false, model: cfg.model, error: 'Enter an API key first.', code: 'no_key', ms: 0 };
  }
  try {
    const r = await chatCompletion(cfg, {
      system: 'You are a connectivity check. Reply with the single word: pong',
      messages: [{ role: 'user', content: 'ping' }],
      tools: [{ name: 'noop', description: 'Unused.', parameters: { type: 'object', properties: {} } }],
      maxTokens: 16,
    });
    return { ok: true, model: cfg.model, reply: r.text.trim() || (r.toolCalls.length ? '(tool call)' : ''), ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, model: cfg.model, error: (e as Error).message, ms: Date.now() - t0 };
  }
}
