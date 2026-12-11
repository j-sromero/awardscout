import { db, parseJson } from '../db.ts';
import { getSettings, llmConfigured } from '../settings.ts';
import { uid } from '../util.ts';
import { runOffline } from './offlineAgent.ts';
import { runLlm } from './llmAgent.ts';
import { parseMessage } from './parser.ts';
import type { LlmMessage } from './providers.ts';
import type { AgentReply, AgentState, Emit, Widget } from './types.ts';

export interface DisplayMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  widgets?: Widget[];
  suggestions?: string[];
  engine?: 'offline' | 'llm';
  at: number;
  error?: string;
}

export interface Conversation {
  id: string; createdAt: number; updatedAt: number; title: string; state: AgentState; messages: DisplayMessage[];
}

interface ConvRow { id: string; created_at: number; updated_at: number; title: string | null; state: string | null; llm_messages: string | null; display: string | null }

export type EnginePref = 'auto' | 'offline' | 'llm';

export function chooseEngine(pref?: EnginePref): 'offline' | 'llm' {
  const s = getSettings();
  const p = pref && pref !== 'auto' ? pref : s.engine;
  if (p === 'offline') return 'offline';
  return llmConfigured(s) ? 'llm' : 'offline';
}

export function listConversations(limit = 50): { id: string; title: string; updatedAt: number; createdAt: number; count: number }[] {
  const rows = db.prepare('SELECT id, title, created_at, updated_at, display FROM conversations ORDER BY updated_at DESC LIMIT ?').all(limit) as unknown as ConvRow[];
  return rows.map((r) => ({ id: r.id, title: r.title ?? 'Conversation', createdAt: r.created_at, updatedAt: r.updated_at, count: parseJson<unknown[]>(r.display, []).length }));
}

export function getConversation(id: string): Conversation | null {
  const r = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as ConvRow | undefined;
  if (!r) return null;
  return { id: r.id, createdAt: r.created_at, updatedAt: r.updated_at, title: r.title ?? 'Conversation', state: parseJson<AgentState>(r.state, {}), messages: parseJson<DisplayMessage[]>(r.display, []) };
}

export function deleteConversation(id: string): boolean {
  return Number(db.prepare('DELETE FROM conversations WHERE id = ?').run(id).changes) > 0;
}

export function renameConversation(id: string, title: string): boolean {
  return Number(db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(title.slice(0, 120), id).changes) > 0;
}

function titleFrom(message: string): string {
  const t = message.replace(/\s+/g, ' ').trim();
  return t.length > 60 ? `${t.slice(0, 57)}…` : t;
}

/** Runs one chat turn: loads the conversation, picks the engine, streams events, persists everything. */
export async function chat(input: { conversationId?: string | null; message: string; engine?: EnginePref }, emit: Emit, signal?: AbortSignal): Promise<{ conversationId: string; reply: AgentReply }> {
  const message = input.message.trim().slice(0, 4000);
  let id = input.conversationId || '';
  let row = id ? (db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as ConvRow | undefined) : undefined;
  const now = Date.now();
  if (!row) {
    id = id || uid();
    db.prepare('INSERT INTO conversations (id, created_at, updated_at, title, state, llm_messages, display) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, now, now, titleFrom(message), '{}', '[]', '[]');
    row = { id, created_at: now, updated_at: now, title: titleFrom(message), state: '{}', llm_messages: '[]', display: '[]' };
  }
  const state = parseJson<AgentState>(row.state, {});
  const history = parseJson<LlmMessage[]>(row.llm_messages, []);
  const display = parseJson<DisplayMessage[]>(row.display, []);
  display.push({ id: uid(), role: 'user', text: message, at: now });

  const parsed = parseMessage(message, { dateOrder: getSettings().dateOrder, preferHotel: state.lastKind === 'hotel' });
  const engine = parsed.banks?.length || parsed.bankTopics?.length ? 'offline' : chooseEngine(input.engine);
  let reply: AgentReply;
  let newHistory = history;
  if (engine === 'llm') {
    const r = await runLlm(message, state, history, emit, signal);
    reply = r.reply; newHistory = r.history;
  } else {
    reply = await runOffline(message, state, emit);
    // Keep a plain transcript so switching to the LLM later preserves context.
    newHistory = [...history, { role: 'user', content: message }, { role: 'assistant', content: reply.text }];
  }
  display.push({ id: uid(), role: 'assistant', text: reply.text, widgets: reply.widgets, suggestions: reply.suggestions, engine: reply.engine, at: Date.now(), error: reply.error });
  db.prepare('UPDATE conversations SET updated_at = ?, state = ?, llm_messages = ?, display = ? WHERE id = ?')
    .run(Date.now(), JSON.stringify(reply.state), JSON.stringify(newHistory.slice(-80)), JSON.stringify(display.slice(-120)), id);
  emit({ type: 'done', engine: reply.engine, state: reply.state });
  return { conversationId: id, reply };
}
